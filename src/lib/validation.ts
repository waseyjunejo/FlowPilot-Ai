import type { SerializedEdge, SerializedNode } from '../types/automation';

export const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
export const SLUG_PATTERN = /^[a-z0-9-]{2,80}$/;

export const LIMITS = {
  ORG_NAME_MAX: 120,
  WORKFLOW_NAME_MAX: 160,
  WORKFLOW_DESC_MAX: 600,
  WORKFLOW_MAX_NODES: 40,
  WORKFLOW_MAX_EDGES: 80,
  AGENT_NAME_MAX: 120,
  AGENT_DESC_MAX: 500,
  AGENT_PROMPT_MAX: 4000,
  INTEGRATION_NAME_MAX: 120,
} as const;

export function makeId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${randomPart}`;
}

export function slugify(input: string): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned.length >= 2 ? cleaned : `org-${Math.random().toString(36).slice(2, 6)}`;
}

export interface FlowValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateWorkflowGraph(
  nodes: SerializedNode[],
  edges: SerializedEdge[]
): FlowValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (nodes.length === 0) {
    errors.push('Workflow must contain at least one trigger node.');
    return { valid: false, errors, warnings };
  }
  if (nodes.length > LIMITS.WORKFLOW_MAX_NODES) {
    errors.push(`Workflow exceeds maximum limit of ${LIMITS.WORKFLOW_MAX_NODES} nodes.`);
  }
  if (edges.length > LIMITS.WORKFLOW_MAX_EDGES) {
    errors.push(`Workflow exceeds maximum limit of ${LIMITS.WORKFLOW_MAX_EDGES} connections.`);
  }

  const triggers = nodes.filter(
    (n) => n.data.kind === 'trigger_manual' || n.data.kind === 'trigger_webhook'
  );
  if (triggers.length === 0) {
    errors.push('Add a Manual Trigger or Webhook Trigger node as the starting point.');
  } else if (triggers.length > 1) {
    warnings.push('Multiple trigger nodes found; execution starts from the first trigger.');
  }

  const connectedNodes = new Set<string>();
  for (const edge of edges) {
    connectedNodes.add(edge.source);
    connectedNodes.add(edge.target);
  }

  if (nodes.length > 1) {
    for (const node of nodes) {
      if (!connectedNodes.has(node.id)) {
        warnings.push(`Node "${node.data.label}" is disconnected and will not run.`);
      }
    }
  }

  for (const node of nodes) {
    const cfg = node.data.config || {};
    if (node.data.kind === 'http_request' && !cfg.url?.trim()) {
      errors.push(`HTTP Request node "${node.data.label}" requires a valid URL.`);
    }
    if (node.data.kind === 'action_email' && (!cfg.integrationId || !cfg.emailTo?.trim())) {
      errors.push(`Email Action "${node.data.label}" requires a connected email integration and recipient.`);
    }
    if (node.data.kind === 'action_webhook' && !cfg.integrationId && !cfg.url?.trim()) {
      errors.push(`Webhook Action "${node.data.label}" requires an integration or webhook URL.`);
    }
    if (node.data.kind === 'condition' && !cfg.conditionValue?.trim() && cfg.conditionOperator !== 'exists') {
      warnings.push(`Condition node "${node.data.label}" has an empty comparison value.`);
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}
