import crypto from 'crypto';
import net from 'net';
import type {
  AIAgentRecord,
  ExecutionStepResult,
  SerializedEdge,
  SerializedNode,
  ServerExecutionResponse,
  WorkflowRecord,
} from '../src/types/automation.ts';
import { runGeminiClassifyTask, runGeminiTextTask } from './gemini.ts';
import { getDecryptedIntegrationSecret } from './vault.ts';

function isPrivateIpOrHost(hostname: string): boolean {
  let lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice(7);
    if (net.isIPv4(mapped)) {
      lower = mapped;
    } else {
      const parts = mapped.split(':');
      if (parts.length === 2) {
        const hi = parseInt(parts[0], 16);
        const lo = parseInt(parts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          lower = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        } else {
          return true;
        }
      } else {
        return true;
      }
    }
  }
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '::' ||
    lower === '0:0:0:0:0:0:0:1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }
  if (net.isIPv6(lower)) {
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

export function assertSafeExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL scheme "${parsed.protocol}". Only http and https are allowed.`);
  }
  if (isPrivateIpOrHost(parsed.hostname)) {
    throw new Error(`Blocked restricted host "${parsed.hostname}". Private and loopback addresses are disallowed.`);
  }
  return parsed;
}

async function fetchWithSafeRedirects(
  initialUrl: URL,
  init: RequestInit,
  maxRedirects = 3
): Promise<Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const resp = await fetch(currentUrl.toString(), { ...init, redirect: 'manual' });
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) return resp;
      const nextUrl = assertSafeExternalUrl(new URL(location, currentUrl).toString());
      currentUrl = nextUrl;
      continue;
    }
    return resp;
  }
  throw new Error('Too many HTTP redirects.');
}

function getByPath(obj: unknown, pathExpr: string): unknown {
  if (!pathExpr) return obj;
  const segments = pathExpr.split('.').filter(Boolean);
  let cur: unknown = obj;
  for (const seg of segments) {
    if (cur && typeof cur === 'object' && seg in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[seg];
    } else {
      return undefined;
    }
  }
  return cur;
}

function resolveTemplate(template: string, context: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.\-]+)\s*\}\}/g, (_match, expr: string) => {
    const val = getByPath(context, expr);
    if (val === undefined || val === null) return '';
    if (typeof val === 'object') return JSON.stringify(val);
    return String(val);
  });
}

function summarize(value: unknown, maxLen: number): string {
  const raw = typeof value === 'string' ? value : JSON.stringify(value);
  if (!raw) return '';
  return raw.length > maxLen ? `${raw.slice(0, maxLen - 3)}...` : raw;
}

function parseJsonSafe(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function createStepId(order: number): string {
  return `step_${order}_${crypto.randomBytes(4).toString('hex')}`;
}

async function runNodeLogic(
  orgId: string,
  node: SerializedNode,
  context: Record<string, unknown>,
  agentsMap: Map<string, AIAgentRecord>
): Promise<{ output: unknown; aiCalls: number; aiTokens: number; branch?: 'true' | 'false' }> {
  const cfg = node.data.config || {};
  const kind = node.data.kind;

  switch (kind) {
    case 'trigger_manual':
    case 'trigger_webhook': {
      return { output: context.input, aiCalls: 0, aiTokens: 0 };
    }

    case 'ai_generate': {
      const agent = cfg.agentId ? agentsMap.get(cfg.agentId) : undefined;
      const prompt = resolveTemplate(
        cfg.promptTemplate || 'Process the following automation payload concisely:\n{{prev}}',
        context
      );
      const res = await runGeminiTextTask({
        model: agent?.model || cfg.model || 'gemini-4-hydrogen',
        systemInstruction: agent?.systemPrompt || 'You are an enterprise automation assistant in FlowPilot AI. Produce clear, accurate, actionable output.',
        prompt,
      });
      return {
        output: agent?.outputFormat === 'json' ? parseJsonSafe(res.text) : res.text,
        aiCalls: 1,
        aiTokens: res.tokensUsed,
      };
    }

    case 'ai_summarize': {
      const agent = cfg.agentId ? agentsMap.get(cfg.agentId) : undefined;
      const styleMap: Record<string, string> = {
        bullet_points: 'Summarize into 3-5 concise bullet points highlighting key decisions and next steps.',
        executive_brief: 'Write a 2-sentence executive brief summarizing the core signal and urgency.',
        one_paragraph: 'Summarize in one crisp paragraph.',
      };
      const styleGuide = styleMap[cfg.summaryStyle || 'bullet_points'] || styleMap.bullet_points;
      const prompt = resolveTemplate(
        cfg.promptTemplate || `${styleGuide}\n\nSource data:\n{{prev}}`,
        context
      );
      const res = await runGeminiTextTask({
        model: agent?.model || cfg.model || 'gemini-4-hydrogen',
        systemInstruction: agent?.systemPrompt || 'You are an executive summarization engine.',
        prompt,
      });
      return { output: res.text, aiCalls: 1, aiTokens: res.tokensUsed };
    }

    case 'ai_classify': {
      const agent = cfg.agentId ? agentsMap.get(cfg.agentId) : undefined;
      const categories = (cfg.categories || 'high_priority, standard, spam')
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      const prompt = resolveTemplate(cfg.promptTemplate || '{{prev}}', context);
      const res = await runGeminiClassifyTask({
        model: agent?.model || cfg.model || 'gemini-4-hydrogen',
        systemInstruction: agent?.systemPrompt,
        prompt,
        categories,
      });
      return {
        output: parseJsonSafe(res.text),
        aiCalls: 1,
        aiTokens: res.tokensUsed,
      };
    }

    case 'http_request': {
      const targetUrl = resolveTemplate(cfg.url || '', context);
      if (!targetUrl) {
        throw new Error('HTTP Request node requires a destination URL.');
      }
      const parsed = assertSafeExternalUrl(targetUrl);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (cfg.headersJson) {
        try {
          const extra = JSON.parse(cfg.headersJson) as Record<string, string>;
          for (const [k, v] of Object.entries(extra)) {
            if (typeof v === 'string') headers[k] = resolveTemplate(v, context);
          }
        } catch {
          throw new Error('Invalid JSON in HTTP Request headers configuration.');
        }
      }
      if (cfg.integrationId) {
        const secret = getDecryptedIntegrationSecret(orgId, cfg.integrationId);
        if (!secret || !secret.apiKey) {
          throw new Error('Referenced HTTP integration credential is not configured on the server.');
        }
        headers['Authorization'] = `Bearer ${secret.apiKey}`;
      }
      const method = cfg.method || 'POST';
      const bodyStr = method !== 'GET' && cfg.bodyTemplate ? resolveTemplate(cfg.bodyTemplate, context) : undefined;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const resp = await fetchWithSafeRedirects(parsed, {
          method,
          headers,
          body: bodyStr,
          signal: controller.signal,
        });
        const text = await resp.text();
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} ${resp.statusText}: ${text.slice(0, 200)}`);
        }
        return {
          output: { status: resp.status, body: parseJsonSafe(text) },
          aiCalls: 0,
          aiTokens: 0,
        };
      } finally {
        clearTimeout(timer);
      }
    }

    case 'condition': {
      const fieldPath = cfg.conditionField || 'prev';
      const actualVal = fieldPath === 'prev' ? context.prev : getByPath(context.prev, fieldPath) ?? getByPath(context, fieldPath);
      const actualStr = actualVal === undefined || actualVal === null ? '' : typeof actualVal === 'object' ? JSON.stringify(actualVal) : String(actualVal);
      const targetStr = cfg.conditionValue || '';
      const op = cfg.conditionOperator || 'contains';

      let passed = false;
      if (op === 'exists') {
        passed = actualVal !== undefined && actualVal !== null && actualStr.trim() !== '';
      } else if (op === 'equals') {
        passed = actualStr.toLowerCase() === targetStr.toLowerCase();
      } else if (op === 'not_equals') {
        passed = actualStr.toLowerCase() !== targetStr.toLowerCase();
      } else if (op === 'greater_than') {
        passed = Number(actualStr) > Number(targetStr);
      } else {
        passed = actualStr.toLowerCase().includes(targetStr.toLowerCase());
      }

      return {
        output: { matched: passed, evaluatedValue: actualVal ?? null, operator: op, expected: targetStr },
        aiCalls: 0,
        aiTokens: 0,
        branch: passed ? 'true' : 'false',
      };
    }

    case 'transform': {
      const mode = cfg.transformMode || 'template';
      const expr = cfg.transformExpression || '{{prev}}';
      if (mode === 'pick_fields') {
        const keys = expr.split(',').map((k) => k.trim()).filter(Boolean);
        const picked: Record<string, unknown> = {};
        for (const k of keys) {
          picked[k] = getByPath(context.prev, k);
        }
        return { output: picked, aiCalls: 0, aiTokens: 0 };
      }
      if (mode === 'json_wrap') {
        const rendered = resolveTemplate(expr, context);
        return { output: parseJsonSafe(rendered), aiCalls: 0, aiTokens: 0 };
      }
      return { output: resolveTemplate(expr, context), aiCalls: 0, aiTokens: 0 };
    }

    case 'delay': {
      const ms = Math.min(Math.max(Number(cfg.delayMs ?? 500), 50), 10000);
      await new Promise((resolve) => setTimeout(resolve, ms));
      return {
        output: { delayedMs: ms, resumedAt: new Date().toISOString(), passthrough: context.prev },
        aiCalls: 0,
        aiTokens: 0,
      };
    }

    case 'action_email': {
      if (!cfg.integrationId) {
        throw new Error('Email Action requires a connected Resend or Email integration.');
      }
      const secret = getDecryptedIntegrationSecret(orgId, cfg.integrationId);
      if (!secret || !secret.apiKey) {
        throw new Error('Selected Email integration is not configured on the server.');
      }
      const to = resolveTemplate(cfg.emailTo || '', context);
      const subject = resolveTemplate(cfg.emailSubject || 'FlowPilot AI Notification', context);
      const textBody = resolveTemplate(cfg.emailBodyTemplate || '{{prev}}', context);
      if (!to) {
        throw new Error('Email Action requires a recipient email address.');
      }
      if (secret.provider === 'resend_email') {
        const from = secret.fromEmail || 'FlowPilot AI <onboarding@resend.dev>';
        const resp = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${secret.apiKey}`,
          },
          body: JSON.stringify({ from, to: [to], subject, text: textBody }),
        });
        const bodyText = await resp.text();
        if (!resp.ok) {
          throw new Error(`Email delivery failed (${resp.status}): ${bodyText.slice(0, 200)}`);
        }
        return { output: { delivered: true, provider: 'resend', to, response: parseJsonSafe(bodyText) }, aiCalls: 0, aiTokens: 0 };
      }
      if (secret.endpointUrl) {
        const safeUrl = assertSafeExternalUrl(secret.endpointUrl);
        const resp = await fetch(safeUrl.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret.apiKey}` },
          body: JSON.stringify({ to, subject, text: textBody }),
        });
        if (!resp.ok) {
          throw new Error(`Email relay HTTP ${resp.status}`);
        }
        return { output: { delivered: true, provider: secret.provider, to }, aiCalls: 0, aiTokens: 0 };
      }
      throw new Error('Email integration missing endpoint or supported provider adapter.');
    }

    case 'action_webhook': {
      let targetUrl = cfg.url ? resolveTemplate(cfg.url, context) : '';
      let authHeader: string | undefined;
      let signingKey: string | undefined;
      if (cfg.integrationId) {
        const secret = getDecryptedIntegrationSecret(orgId, cfg.integrationId);
        if (!secret) {
          throw new Error('Selected Outbound Webhook integration is not configured on the server.');
        }
        if (secret.endpointUrl) targetUrl = secret.endpointUrl;
        if (secret.apiKey) {
          authHeader = `Bearer ${secret.apiKey}`;
          signingKey = secret.apiKey;
        }
      }
      if (!targetUrl) {
        throw new Error('Webhook Action requires a configured integration or destination URL.');
      }
      const parsed = assertSafeExternalUrl(targetUrl);
      const bodyStr = cfg.bodyTemplate
        ? resolveTemplate(cfg.bodyTemplate, context)
        : JSON.stringify({ event: 'flowpilot.workflow.action', payload: context.prev });
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authHeader) headers['Authorization'] = authHeader;
      if (signingKey) {
        headers['X-FlowPilot-Signature'] = crypto.createHmac('sha256', signingKey).update(bodyStr).digest('hex');
      }
      const resp = await fetchWithSafeRedirects(parsed, {
        method: 'POST',
        headers,
        body: bodyStr,
      });
      const respText = await resp.text();
      if (!resp.ok) {
        throw new Error(`Outbound webhook returned HTTP ${resp.status}: ${respText.slice(0, 200)}`);
      }
      return { output: { status: resp.status, response: parseJsonSafe(respText) }, aiCalls: 0, aiTokens: 0 };
    }

    default:
      throw new Error(`Unsupported node kind: ${String(kind)}`);
  }
}

export async function executeWorkflowServerSide(params: {
  orgId: string;
  executionId: string;
  workflow: WorkflowRecord;
  agents: AIAgentRecord[];
  inputPayload: unknown;
}): Promise<ServerExecutionResponse> {
  const startedAt = Date.now();
  const { orgId, executionId, workflow, agents, inputPayload } = params;
  const agentsMap = new Map(agents.map((a) => [a.id, a]));

  const nodesMap = new Map<string, SerializedNode>(workflow.nodes.map((n) => [n.id, n]));
  const outgoingMap = new Map<string, SerializedEdge[]>();
  for (const edge of workflow.edges) {
    const list = outgoingMap.get(edge.source) || [];
    list.push(edge);
    outgoingMap.set(edge.source, list);
  }

  const triggerNode =
    workflow.nodes.find((n) => n.data.kind === 'trigger_manual' || n.data.kind === 'trigger_webhook') ||
    workflow.nodes[0];

  if (!triggerNode) {
    throw new Error('Workflow has no nodes to execute.');
  }

  const context: Record<string, unknown> = {
    input: inputPayload,
    prev: inputPayload,
    steps: {},
  };

  const steps: ExecutionStepResult[] = [];
  const visited = new Set<string>();
  const skippedCandidates: Array<{ nodeId: string; branch: string }> = [];
  const queue: string[] = [triggerNode.id];
  let totalAiCalls = 0;
  let totalAiTokens = 0;
  let overallStatus: 'completed' | 'failed' = 'completed';
  let failureMessage: string | undefined;

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    visited.add(currentId);

    const node = nodesMap.get(currentId);
    if (!node) continue;

    const stepOrder = steps.length + 1;
    const stepStarted = Date.now();
    const maxRetries = Math.min(Math.max(Number(node.data.config?.maxRetries ?? 1), 0), 3);
    const onError = node.data.config?.onError || 'stop';

    let attempts = 0;
    let succeeded = false;
    let lastError = '';
    let nodeResult: { output: unknown; aiCalls: number; aiTokens: number; branch?: 'true' | 'false' } | null = null;

    while (attempts <= maxRetries && !succeeded) {
      attempts += 1;
      try {
        nodeResult = await runNodeLogic(orgId, node, context, agentsMap);
        succeeded = true;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        if (attempts <= maxRetries) {
          await new Promise((r) => setTimeout(r, 250 * attempts));
        }
      }
    }

    const stepDuration = Date.now() - stepStarted;

    if (succeeded && nodeResult) {
      totalAiCalls += nodeResult.aiCalls;
      totalAiTokens += nodeResult.aiTokens;
      (context.steps as Record<string, unknown>)[node.id] = { output: nodeResult.output };
      if (node.data.kind !== 'condition') {
        context.prev = nodeResult.output;
      }

      steps.push({
        id: createStepId(stepOrder),
        orgId,
        executionId,
        nodeId: node.id,
        nodeLabel: node.data.label,
        nodeType: node.data.kind,
        order: stepOrder,
        status: 'completed',
        attempts,
        durationMs: stepDuration,
        inputSummary: summarize(context.input, 1800),
        outputSummary: summarize(nodeResult.output, 3600),
      });

      const edges = outgoingMap.get(node.id) || [];
      for (const edge of edges) {
        if (node.data.kind === 'condition' && nodeResult.branch) {
          const handle = (edge.sourceHandle || edge.label || '').toString().toLowerCase();
          if (handle && handle !== nodeResult.branch) {
            skippedCandidates.push({ nodeId: edge.target, branch: nodeResult.branch });
            continue;
          }
        }
        queue.push(edge.target);
      }
    } else {
      steps.push({
        id: createStepId(stepOrder),
        orgId,
        executionId,
        nodeId: node.id,
        nodeLabel: node.data.label,
        nodeType: node.data.kind,
        order: stepOrder,
        status: 'failed',
        attempts,
        durationMs: stepDuration,
        inputSummary: summarize(context.prev, 1800),
        outputSummary: '',
        error: summarize(lastError, 900),
      });

      if (onError === 'continue') {
        const edges = outgoingMap.get(node.id) || [];
        for (const edge of edges) queue.push(edge.target);
      } else {
        overallStatus = 'failed';
        failureMessage = `${node.data.label}: ${lastError}`;
        break;
      }
    }
  }

  for (const skipped of skippedCandidates) {
    if (visited.has(skipped.nodeId)) continue;
    visited.add(skipped.nodeId);
    const skippedNode = nodesMap.get(skipped.nodeId);
    if (!skippedNode) continue;
    const order = steps.length + 1;
    steps.push({
      id: createStepId(order),
      orgId,
      executionId,
      nodeId: skippedNode.id,
      nodeLabel: skippedNode.data.label,
      nodeType: skippedNode.data.kind,
      order,
      status: 'skipped',
      attempts: 1,
      durationMs: 0,
      inputSummary: 'Condition branch not matched',
      outputSummary: `Skipped (branch=${skipped.branch})`,
    });
  }

  return {
    executionId,
    status: overallStatus,
    durationMs: Date.now() - startedAt,
    aiCallsCount: totalAiCalls,
    aiTokensUsed: totalAiTokens,
    errorMessage: failureMessage ? summarize(failureMessage, 950) : undefined,
    inputPreview: summarize(inputPayload, 1800),
    outputPreview: summarize(context.prev, 3600),
    steps,
  };
}
