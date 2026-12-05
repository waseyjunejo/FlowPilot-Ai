import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addEdge,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  GitBranch,
  Globe,
  KeyRound,
  Mail,
  Play,
  Plus,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Tags,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import {
  deleteWorkflow,
  executeWorkflowAndPersist,
  getAuthHeaders,
  saveWorkflow,
} from '../lib/orgService';
import { makeId, validateWorkflowGraph } from '../lib/validation';
import type {
  AIAgentRecord,
  ExecutionStepResult,
  IntegrationRecord,
  NodeKind,
  OrganizationRecord,
  OrgRole,
  OrgUsageRecord,
  SerializedEdge,
  SerializedNode,
  WorkflowNodeData,
  WorkflowRecord,
} from '../types/automation';
import { FlowNodeCard } from './FlowNodeCard';

interface WorkflowBuilderViewProps {
  user: User;
  org: OrganizationRecord;
  role: OrgRole;
  usage: OrgUsageRecord;
  workflows: WorkflowRecord[];
  agents: AIAgentRecord[];
  integrations: IntegrationRecord[];
  selectedWorkflowId: string | null;
  onSelectWorkflow: (id: string | null) => void;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

const NODE_PALETTE: Array<{
  kind: NodeKind;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { kind: 'trigger_manual', label: 'Manual Trigger', description: 'Run on demand with JSON', icon: Play },
  { kind: 'trigger_webhook', label: 'Webhook Trigger', description: 'Authenticated HTTP intake', icon: Webhook },
  { kind: 'ai_generate', label: 'Gemini Generate', description: 'Prompt or AI Agent step', icon: Sparkles },
  { kind: 'ai_summarize', label: 'Gemini Summarize', description: 'Executive or bullet digest', icon: Bot },
  { kind: 'ai_classify', label: 'Gemini Classify', description: 'Structured JSON routing', icon: Tags },
  { kind: 'http_request', label: 'HTTP Request', description: 'External REST API call', icon: Globe },
  { kind: 'condition', label: 'Condition Branch', description: 'True / False flow split', icon: GitBranch },
  { kind: 'transform', label: 'Data Transform', description: 'Template or pick JSON keys', icon: Code2 },
  { kind: 'delay', label: 'Delay Step', description: 'Timed pause before action', icon: Clock },
  { kind: 'action_email', label: 'Send Email', description: 'Via Resend / email adapter', icon: Mail },
  { kind: 'action_webhook', label: 'Outbound Webhook', description: 'Signed Slack or HTTP POST', icon: Send },
];

const nodeTypes = { flowNode: FlowNodeCard };

function BuilderInner({
  user,
  org,
  role,
  usage,
  workflows,
  agents,
  integrations,
  selectedWorkflowId,
  onSelectWorkflow,
  onRefresh,
  onToast,
}: WorkflowBuilderViewProps) {
  const reactFlowWrapper = useRef<HTMLDivElement | null>(null);
  const { screenToFlowPosition } = useReactFlow();

  const activeWorkflow = useMemo(
    () => workflows.find((w) => w.id === selectedWorkflowId) || workflows[0] || null,
    [workflows, selectedWorkflowId]
  );

  const [wfMeta, setWfMeta] = useState<{
    id: string;
    name: string;
    description: string;
    status: 'draft' | 'active' | 'paused';
    triggerType: 'manual' | 'webhook';
    isExample: boolean;
    webhookConfigured: boolean;
    webhookSecretPreview?: string;
  } | null>(null);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [validationMsg, setValidationMsg] = useState<{ valid: boolean; errors: string[]; warnings: string[] } | null>(
    null
  );

  // Run modal & live trace
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [runInputJson, setRunInputJson] = useState('{\n  "message": "Enterprise demo request"\n}');
  const [running, setRunning] = useState(false);
  const [lastRunTrace, setLastRunTrace] = useState<{
    status: string;
    durationMs: number;
    errorMessage?: string;
    steps: ExecutionStepResult[];
  } | null>(null);

  // Webhook modal
  const [webhookModalOpen, setWebhookModalOpen] = useState(false);
  const [plainWebhookToken, setPlainWebhookToken] = useState<string | null>(null);
  const [generatingToken, setGeneratingToken] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);

  // Load selected workflow into editor state only when switching workflows or orgs
  const prevWorkflowIdRef = useRef<string | null>(null);
  const prevOrgIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeWorkflow) {
      prevWorkflowIdRef.current = null;
      prevOrgIdRef.current = org.id;
      setWfMeta(null);
      setNodes([]);
      setEdges([]);
      setSelectedNodeId(null);
      setValidationMsg(null);
      setLastRunTrace(null);
      setPlainWebhookToken(null);
      return;
    }

    const switchedWorkflow =
      prevWorkflowIdRef.current !== activeWorkflow.id || prevOrgIdRef.current !== org.id;

    setWfMeta({
      id: activeWorkflow.id,
      name: activeWorkflow.name,
      description: activeWorkflow.description,
      status: activeWorkflow.status,
      triggerType: activeWorkflow.triggerType,
      isExample: activeWorkflow.isExample,
      webhookConfigured: activeWorkflow.webhookConfigured,
      webhookSecretPreview: activeWorkflow.webhookSecretPreview,
    });

    if (switchedWorkflow) {
      prevWorkflowIdRef.current = activeWorkflow.id;
      prevOrgIdRef.current = org.id;
      setNodes(
        activeWorkflow.nodes.map((n) => ({
          id: n.id,
          type: 'flowNode',
          position: n.position,
          data: n.data,
        }))
      );
      setEdges(
        activeWorkflow.edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle ?? undefined,
          targetHandle: e.targetHandle ?? undefined,
          label: e.label,
          animated: true,
        }))
      );
      setSelectedNodeId(activeWorkflow.nodes[0]?.id || null);
      setValidationMsg(null);
      setLastRunTrace(null);
      setPlainWebhookToken(null);
      const triggerNode = activeWorkflow.nodes.find(
        (n) => n.data.kind === 'trigger_manual' || n.data.kind === 'trigger_webhook'
      );
      if (triggerNode?.data.config.samplePayload) {
        setRunInputJson(triggerNode.data.config.samplePayload);
      } else {
        setRunInputJson('{\n  "message": "Enterprise demo request"\n}');
      }
    }
  }, [activeWorkflow, org.id, setNodes, setEdges]);

  const serializedNodes: SerializedNode[] = useMemo(
    () =>
      nodes.map((n) => ({
        id: n.id,
        type: 'flowNode',
        position: n.position,
        data: n.data as unknown as WorkflowNodeData,
      })),
    [nodes]
  );

  const serializedEdges: SerializedEdge[] = useMemo(
    () =>
      edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? null,
        targetHandle: e.targetHandle ?? null,
        ...(e.label ? { label: String(e.label) } : {}),
      })),
    [edges]
  );

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );

  const onConnect = useCallback(
    (params: Connection) => {
      setEdges((eds) =>
        addEdge(
          {
            ...params,
            id: makeId('edge'),
            animated: true,
            label: params.sourceHandle === 'true' || params.sourceHandle === 'false' ? params.sourceHandle : undefined,
          },
          eds
        )
      );
    },
    [setEdges]
  );

  const addNodeAtPosition = useCallback(
    (kind: NodeKind, position: { x: number; y: number }) => {
      const paletteItem = NODE_PALETTE.find((p) => p.kind === kind)!;
      const newId = makeId('node');
      const newNode: Node = {
        id: newId,
        type: 'flowNode',
        position,
        data: {
          label: paletteItem.label,
          kind,
          description: paletteItem.description,
          config: {
            model: 'gemini-4-hydrogen',
            maxRetries: 1,
            onError: 'stop',
            ...(kind === 'trigger_manual' || kind === 'trigger_webhook'
              ? { samplePayload: '{\n  "event": "test",\n  "text": "Sample automation input"\n}' }
              : {}),
            ...(kind === 'condition'
              ? { conditionField: 'prev', conditionOperator: 'contains', conditionValue: 'urgent' }
              : {}),
            ...(kind === 'delay' ? { delayMs: 500 } : {}),
            ...(kind === 'http_request' ? { method: 'GET', url: 'https://www.githubstatus.com/api/v2/status.json' } : {}),
          },
        } satisfies WorkflowNodeData,
      };
      setNodes((nds) => [...nds, newNode]);
      setSelectedNodeId(newId);
    },
    [setNodes]
  );

  const onDragStart = (event: React.DragEvent, kind: NodeKind) => {
    event.dataTransfer.setData('application/flowpilot-node', kind);
    event.dataTransfer.effectAllowed = 'move';
  };

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const kind = event.dataTransfer.getData('application/flowpilot-node') as NodeKind;
      if (!kind) return;
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      addNodeAtPosition(kind, position);
    },
    [screenToFlowPosition, addNodeAtPosition]
  );

  const updateSelectedNodeData = (patch: Partial<WorkflowNodeData>) => {
    if (!selectedNodeId) return;
    setNodes((nds) =>
      nds.map((n) => {
        if (n.id !== selectedNodeId) return n;
        const current = n.data as unknown as WorkflowNodeData;
        return {
          ...n,
          data: {
            ...current,
            ...patch,
            config: {
              ...current.config,
              ...(patch.config || {}),
            },
          },
        };
      })
    );
  };

  const removeSelectedNode = () => {
    if (!selectedNodeId) return;
    setNodes((nds) => nds.filter((n) => n.id !== selectedNodeId));
    setEdges((eds) => eds.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId));
    setSelectedNodeId(null);
  };

  const handleCreateBlank = async () => {
    const newId = makeId('wf');
    const triggerNode: SerializedNode = {
      id: makeId('node'),
      type: 'flowNode',
      position: { x: 80, y: 160 },
      data: {
        label: 'Manual Trigger',
        kind: 'trigger_manual',
        description: 'Starts workflow with JSON input',
        config: { samplePayload: '{\n  "company": "Acme Corp",\n  "request": "Automate weekly reporting"\n}' },
      },
    };
    const aiNode: SerializedNode = {
      id: makeId('node'),
      type: 'flowNode',
      position: { x: 380, y: 160 },
      data: {
        label: 'Gemini Generate',
        kind: 'ai_generate',
        description: 'Processes trigger payload',
        config: {
          model: 'gemini-4-hydrogen',
          promptTemplate: 'Analyze this request and provide a structured 3-step action plan:\n{{input}}',
          maxRetries: 1,
          onError: 'stop',
        },
      },
    };
    try {
      const saved = await saveWorkflow(
        user,
        org.id,
        {
          id: newId,
          name: 'Untitled Automation Workflow',
          description: 'Custom workflow created in visual builder.',
          status: 'draft',
          triggerType: 'manual',
          isExample: false,
          nodes: [triggerNode, aiNode],
          edges: [{ id: makeId('edge'), source: triggerNode.id, target: aiNode.id }],
          webhookConfigured: false,
          executionCount: 0,
          lastRunStatus: 'never',
        },
        agents
      );
      await onRefresh();
      onSelectWorkflow(saved.id);
      onToast('success', 'Created new workflow.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to create workflow.');
    }
  };

  const handleSave = async (): Promise<WorkflowRecord | null> => {
    if (!wfMeta) return null;
    const validation = validateWorkflowGraph(serializedNodes, serializedEdges);
    setValidationMsg(validation);
    if (!validation.valid) {
      onToast('error', validation.errors[0]);
      return null;
    }

    const hasWebhookTrigger = serializedNodes.some((n) => n.data.kind === 'trigger_webhook');
    setSaving(true);
    try {
      const saved = await saveWorkflow(
        user,
        org.id,
        {
          id: wfMeta.id,
          name: wfMeta.name,
          description: wfMeta.description,
          status: wfMeta.status,
          triggerType: hasWebhookTrigger ? 'webhook' : 'manual',
          isExample: wfMeta.isExample,
          nodes: serializedNodes,
          edges: serializedEdges,
          webhookConfigured: wfMeta.webhookConfigured,
          webhookSecretPreview: wfMeta.webhookSecretPreview,
          executionCount: activeWorkflow?.executionCount ?? 0,
          lastRunStatus: activeWorkflow?.lastRunStatus ?? 'never',
        },
        agents
      );
      await onRefresh();
      onToast('success', 'Workflow saved.');
      return saved;
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCurrent = async () => {
    if (!wfMeta) return;
    try {
      await deleteWorkflow(org.id, wfMeta.id);
      onSelectWorkflow(null);
      await onRefresh();
      onToast('info', 'Workflow deleted.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete workflow.');
    }
  };

  const openRunModal = () => {
    const validation = validateWorkflowGraph(serializedNodes, serializedEdges);
    setValidationMsg(validation);
    if (!validation.valid) {
      onToast('error', validation.errors[0]);
      return;
    }
    const trigger = serializedNodes.find(
      (n) => n.data.kind === 'trigger_manual' || n.data.kind === 'trigger_webhook'
    );
    if (trigger?.data.config.samplePayload) {
      setRunInputJson(trigger.data.config.samplePayload);
    }
    setRunModalOpen(true);
  };

  const handleRunExecute = async () => {
    const saved = await handleSave();
    if (!saved) return;
    let parsedInput: unknown = runInputJson;
    try {
      parsedInput = JSON.parse(runInputJson);
    } catch {
      parsedInput = { rawText: runInputJson };
    }
    setRunning(true);
    setLastRunTrace(null);
    try {
      const { execution, steps } = await executeWorkflowAndPersist({
        user,
        org,
        usage,
        workflow: saved,
        agents,
        inputPayload: parsedInput,
        triggerType: 'manual',
      });
      setLastRunTrace({
        status: execution.status,
        durationMs: execution.durationMs,
        errorMessage: execution.errorMessage,
        steps,
      });
      await onRefresh();
      onToast(
        execution.status === 'completed' ? 'success' : 'error',
        execution.status === 'completed'
          ? `Workflow completed in ${execution.durationMs}ms.`
          : `Workflow failed: ${execution.errorMessage || 'Check step logs'}`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Execution failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleGenerateWebhookToken = async () => {
    const saved = await handleSave();
    if (!saved) return;
    setGeneratingToken(true);
    try {
      const headers = await getAuthHeaders(user);
      const resp = await fetch(
        `/api/webhooks/${encodeURIComponent(org.id)}/${encodeURIComponent(saved.id)}/token`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ workflow: saved, agents }),
        }
      );
      const data = (await resp.json()) as { plainToken?: string; secretPreview?: string; error?: string };
      if (!resp.ok || !data.plainToken) {
        throw new Error(data.error || 'Failed to generate webhook token.');
      }
      setPlainWebhookToken(data.plainToken);
      const updatedMeta = {
        ...wfMeta!,
        webhookConfigured: true,
        webhookSecretPreview: data.secretPreview,
        status: 'active' as const,
        triggerType: 'webhook' as const,
      };
      setWfMeta(updatedMeta);
      await saveWorkflow(
        user,
        org.id,
        {
          ...updatedMeta,
          nodes: serializedNodes,
          edges: serializedEdges,
          executionCount: saved.executionCount,
          lastRunStatus: saved.lastRunStatus,
        },
        agents
      );
      await onRefresh();
      onToast('success', 'Webhook token generated and workflow activated.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Token generation failed.');
    } finally {
      setGeneratingToken(false);
    }
  };

  const handleTestLiveWebhook = async () => {
    if (!wfMeta || !plainWebhookToken) return;
    setTestingWebhook(true);
    let bodyPayload: string;
    try {
      const parsed = JSON.parse(runInputJson);
      bodyPayload = JSON.stringify(parsed);
    } catch {
      bodyPayload = JSON.stringify({ rawText: runInputJson });
    }
    try {
      const resp = await fetch(
        `/api/webhooks/${encodeURIComponent(org.id)}/${encodeURIComponent(wfMeta.id)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${plainWebhookToken}`,
          },
          body: bodyPayload,
        }
      );
      const data = (await resp.json()) as { status?: string; durationMs?: number; error?: string };
      if (!resp.ok) {
        throw new Error(data.error || `Webhook returned HTTP ${resp.status}`);
      }
      await onRefresh();
      onToast('success', `Authenticated webhook executed (${data.status}, ${data.durationMs}ms).`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Webhook test failed.');
    } finally {
      setTestingWebhook(false);
    }
  };

  const webhookEndpoint = wfMeta
    ? `${window.location.origin}/api/webhooks/${org.id}/${wfMeta.id}`
    : '';

  return (
    <div className="space-y-4">
      {/* Builder Top Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 min-w-0 flex-1">
          <select
            value={wfMeta?.id || ''}
            onChange={(e) => onSelectWorkflow(e.target.value)}
            aria-label="Select workflow"
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 max-w-[220px]"
          >
            {workflows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>

          {wfMeta && (
            <>
              <input
                type="text"
                value={wfMeta.name}
                maxLength={160}
                onChange={(e) => setWfMeta({ ...wfMeta, name: e.target.value })}
                aria-label="Workflow name"
                className="px-3 py-1.5 text-sm font-semibold font-display rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 min-w-[200px] flex-1 max-w-sm"
              />
              <select
                value={wfMeta.status}
                onChange={(e) =>
                  setWfMeta({ ...wfMeta, status: e.target.value as 'draft' | 'active' | 'paused' })
                }
                aria-label="Workflow status"
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="draft">Draft</option>
                <option value="active">Active</option>
                <option value="paused">Paused</option>
              </select>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCreateBlank}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New
          </button>

          {wfMeta && (
            <>
              <button
                type="button"
                onClick={() => {
                  const res = validateWorkflowGraph(serializedNodes, serializedEdges);
                  setValidationMsg(res);
                  onToast(res.valid ? 'success' : 'error', res.valid ? 'Flow validation passed.' : res.errors[0]);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Validate
              </button>

              <button
                type="button"
                onClick={() => setWebhookModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Webhook className="w-3.5 h-3.5" />
                Webhook
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save'}
              </button>

              <button
                type="button"
                onClick={openRunModal}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Run Workflow
              </button>

              {(role === 'owner' || role === 'admin' || activeWorkflow?.createdBy === user.uid) && (
                <button
                  type="button"
                  onClick={handleDeleteCurrent}
                  aria-label="Delete workflow"
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {validationMsg && (validationMsg.errors.length > 0 || validationMsg.warnings.length > 0) && (
        <div
          className={`p-3 rounded-xl border text-xs space-y-1 ${
            validationMsg.errors.length > 0
              ? 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
              : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
          }`}
        >
          {validationMsg.errors.map((e, i) => (
            <div key={i} className="flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{e}</span>
            </div>
          ))}
          {validationMsg.warnings.map((w, i) => (
            <div key={i} className="flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>Warning: {w}</span>
            </div>
          ))}
        </div>
      )}

      {!wfMeta ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            No workflow selected. Create a blank workflow or pick one from Templates.
          </p>
          <button
            type="button"
            onClick={handleCreateBlank}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
          >
            <Plus className="w-4 h-4" />
            Create Workflow
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Left Node Palette */}
          <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2 max-h-[640px] overflow-y-auto">
            <div className="px-1 text-xs font-semibold font-display text-slate-700 dark:text-slate-200">
              Node Palette
            </div>
            <p className="px-1 text-[11px] text-slate-400">
              Drag onto canvas or click to add
            </p>
            <div className="space-y-1.5 pt-1">
              {NODE_PALETTE.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.kind}
                    type="button"
                    draggable
                    onDragStart={(e) => onDragStart(e, item.kind)}
                    onClick={() =>
                      addNodeAtPosition(item.kind, {
                        x: 180 + (nodes.length % 4) * 70,
                        y: 120 + (nodes.length % 3) * 90,
                      })
                    }
                    className="w-full text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 bg-slate-50/50 dark:bg-slate-950/50 transition-colors flex items-center gap-2"
                  >
                    <Icon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                        {item.label}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Center React Flow Canvas */}
          <div
            ref={reactFlowWrapper}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
            }}
            onDrop={onDrop}
            className="lg:col-span-7 h-[580px] lg:h-[640px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
          >
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeClick={(_e, node) => setSelectedNodeId(node.id)}
              fitView
              deleteKeyCode={['Backspace', 'Delete']}
            >
              <Background gap={20} size={1} />
              <Controls />
              <MiniMap zoomable pannable />
            </ReactFlow>
          </div>

          {/* Right Node Inspector */}
          <div className="lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 max-h-[640px] overflow-y-auto">
            {!selectedNode ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                Click any node on the canvas to configure its parameters, AI agent, credentials, and retry policy.
              </div>
            ) : (
              (() => {
                const nd = selectedNode.data as unknown as WorkflowNodeData;
                const cfg = nd.config || {};
                const isAI = nd.kind === 'ai_generate' || nd.kind === 'ai_summarize' || nd.kind === 'ai_classify';

                return (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
                      <div>
                        <div className="text-[11px] font-mono text-slate-400">{nd.kind}</div>
                        <h3 className="text-sm font-semibold font-display text-slate-900 dark:text-white">
                          Node Inspector
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={removeSelectedNode}
                        aria-label="Remove node"
                        className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Step Label
                      </label>
                      <input
                        type="text"
                        value={nd.label}
                        onChange={(e) => updateSelectedNodeData({ label: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Description
                      </label>
                      <input
                        type="text"
                        value={nd.description || ''}
                        onChange={(e) => updateSelectedNodeData({ description: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>

                    {(nd.kind === 'trigger_manual' || nd.kind === 'trigger_webhook') && (
                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Sample Input Payload (JSON)
                        </label>
                        <textarea
                          rows={5}
                          value={cfg.samplePayload || ''}
                          onChange={(e) =>
                            updateSelectedNodeData({ config: { samplePayload: e.target.value } })
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                        />
                      </div>
                    )}

                    {isAI && (
                      <>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Connected AI Agent
                          </label>
                          <select
                            value={cfg.agentId || ''}
                            onChange={(e) =>
                              updateSelectedNodeData({ config: { agentId: e.target.value || undefined } })
                            }
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="">Inline Gemini Prompt (No Agent)</option>
                            {agents.map((ag) => (
                              <option key={ag.id} value={ag.id}>
                                {ag.name} ({ag.model})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Model Override
                          </label>
                          <select
                            value={cfg.model || 'gemini-4-hydrogen'}
                            onChange={(e) =>
                              updateSelectedNodeData({
                                config: { model: e.target.value as 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite' },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                            <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                          </select>
                        </div>

                        {nd.kind === 'ai_summarize' && (
                          <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              Summary Format
                            </label>
                            <select
                              value={cfg.summaryStyle || 'bullet_points'}
                              onChange={(e) =>
                                updateSelectedNodeData({
                                  config: {
                                    summaryStyle: e.target.value as 'bullet_points' | 'executive_brief' | 'one_paragraph',
                                  },
                                })
                              }
                              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              <option value="bullet_points">Bullet Points</option>
                              <option value="executive_brief">Executive Brief</option>
                              <option value="one_paragraph">One Paragraph</option>
                            </select>
                          </div>
                        )}

                        {nd.kind === 'ai_classify' && (
                          <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              Categories (comma-separated)
                            </label>
                            <input
                              type="text"
                              value={cfg.categories || ''}
                              onChange={(e) =>
                                updateSelectedNodeData({ config: { categories: e.target.value } })
                              }
                              placeholder="enterprise, mid_market, self_serve"
                              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                        )}

                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Prompt Template (supports &#123;&#123;input&#125;&#125;, &#123;&#123;prev&#125;&#125;)
                          </label>
                          <textarea
                            rows={4}
                            value={cfg.promptTemplate || ''}
                            onChange={(e) =>
                              updateSelectedNodeData({ config: { promptTemplate: e.target.value } })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                          />
                        </div>
                      </>
                    )}

                    {nd.kind === 'http_request' && (
                      <>
                        <div className="grid grid-cols-3 gap-2">
                          <select
                            value={cfg.method || 'GET'}
                            onChange={(e) =>
                              updateSelectedNodeData({
                                config: { method: e.target.value as 'GET' | 'POST' | 'PUT' | 'PATCH' },
                              })
                            }
                            className="col-span-1 px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="GET">GET</option>
                            <option value="POST">POST</option>
                            <option value="PUT">PUT</option>
                            <option value="PATCH">PATCH</option>
                          </select>
                          <input
                            type="url"
                            value={cfg.url || ''}
                            onChange={(e) => updateSelectedNodeData({ config: { url: e.target.value } })}
                            placeholder="https://api.example.com"
                            className="col-span-2 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Optional Bearer Credential
                          </label>
                          <select
                            value={cfg.integrationId || ''}
                            onChange={(e) =>
                              updateSelectedNodeData({
                                config: { integrationId: e.target.value || undefined },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="">None (Public Endpoint)</option>
                            {integrations
                              .filter((i) => i.provider === 'http_bearer')
                              .map((i) => (
                                <option key={i.id} value={i.id}>
                                  {i.name} ({i.secretPreview})
                                </option>
                              ))}
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Headers JSON (Optional)
                          </label>
                          <textarea
                            rows={2}
                            value={cfg.headersJson || ''}
                            onChange={(e) =>
                              updateSelectedNodeData({ config: { headersJson: e.target.value } })
                            }
                            placeholder='{"X-Custom": "value"}'
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                          />
                        </div>
                        {(cfg.method || 'GET') !== 'GET' && (
                          <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              JSON Body Template
                            </label>
                            <textarea
                              rows={3}
                              value={cfg.bodyTemplate || ''}
                              onChange={(e) =>
                                updateSelectedNodeData({ config: { bodyTemplate: e.target.value } })
                              }
                              placeholder='{"payload": {{prev}}}'
                              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                            />
                          </div>
                        )}
                      </>
                    )}

                    {nd.kind === 'condition' && (
                      <>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Field Path (e.g., category or prev)
                          </label>
                          <input
                            type="text"
                            value={cfg.conditionField || 'prev'}
                            onChange={(e) =>
                              updateSelectedNodeData({ config: { conditionField: e.target.value } })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Operator
                          </label>
                          <select
                            value={cfg.conditionOperator || 'contains'}
                            onChange={(e) =>
                              updateSelectedNodeData({
                                config: {
                                  conditionOperator: e.target.value as
                                    | 'contains'
                                    | 'equals'
                                    | 'not_equals'
                                    | 'greater_than'
                                    | 'exists',
                                },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="contains">Contains</option>
                            <option value="equals">Equals</option>
                            <option value="not_equals">Not Equals</option>
                            <option value="greater_than">Greater Than</option>
                            <option value="exists">Exists (Non-empty)</option>
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Expected Value
                          </label>
                          <input
                            type="text"
                            value={cfg.conditionValue || ''}
                            onChange={(e) =>
                              updateSelectedNodeData({ config: { conditionValue: e.target.value } })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                      </>
                    )}

                    {nd.kind === 'transform' && (
                      <>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Transform Mode
                          </label>
                          <select
                            value={cfg.transformMode || 'template'}
                            onChange={(e) =>
                              updateSelectedNodeData({
                                config: {
                                  transformMode: e.target.value as 'template' | 'pick_fields' | 'json_wrap',
                                },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="template">Text Template</option>
                            <option value="pick_fields">Pick JSON Keys</option>
                            <option value="json_wrap">JSON Object Builder</option>
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Expression / Keys
                          </label>
                          <textarea
                            rows={4}
                            value={cfg.transformExpression || ''}
                            onChange={(e) =>
                              updateSelectedNodeData({ config: { transformExpression: e.target.value } })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                          />
                        </div>
                      </>
                    )}

                    {nd.kind === 'delay' && (
                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Delay Duration (ms, max 10000)
                        </label>
                        <input
                          type="number"
                          min={50}
                          max={10000}
                          value={cfg.delayMs ?? 500}
                          onChange={(e) =>
                            updateSelectedNodeData({ config: { delayMs: Number(e.target.value) } })
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </div>
                    )}

                    {nd.kind === 'action_email' && (
                      <>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Connected Email Integration
                          </label>
                          <select
                            value={cfg.integrationId || ''}
                            onChange={(e) =>
                              updateSelectedNodeData({
                                config: { integrationId: e.target.value || undefined },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="">Select Email Integration...</option>
                            {integrations
                              .filter((i) => i.provider === 'resend_email' || i.provider === 'smtp_email')
                              .map((i) => (
                                <option key={i.id} value={i.id}>
                                  {i.name}
                                </option>
                              ))}
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Recipient Email
                          </label>
                          <input
                            type="text"
                            value={cfg.emailTo || ''}
                            onChange={(e) => updateSelectedNodeData({ config: { emailTo: e.target.value } })}
                            placeholder="ops@company.com or {{input.email}}"
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Subject
                          </label>
                          <input
                            type="text"
                            value={cfg.emailSubject || ''}
                            onChange={(e) =>
                              updateSelectedNodeData({ config: { emailSubject: e.target.value } })
                            }
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Email Body Template (supports &#123;&#123;prev&#125;&#125;)
                          </label>
                          <textarea
                            rows={3}
                            value={cfg.emailBodyTemplate || ''}
                            onChange={(e) =>
                              updateSelectedNodeData({ config: { emailBodyTemplate: e.target.value } })
                            }
                            placeholder="{{prev}}"
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                          />
                        </div>
                      </>
                    )}

                    {nd.kind === 'action_webhook' && (
                      <>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Webhook Integration
                          </label>
                          <select
                            value={cfg.integrationId || ''}
                            onChange={(e) =>
                              updateSelectedNodeData({
                                config: { integrationId: e.target.value || undefined },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="">Custom Destination URL</option>
                            {integrations
                              .filter((i) => i.provider === 'webhook_outbound' || i.provider === 'slack_webhook')
                              .map((i) => (
                                <option key={i.id} value={i.id}>
                                  {i.name}
                                </option>
                              ))}
                          </select>
                        </div>
                        {!cfg.integrationId && (
                          <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              Destination URL (HTTPS)
                            </label>
                            <input
                              type="url"
                              value={cfg.url || ''}
                              onChange={(e) => updateSelectedNodeData({ config: { url: e.target.value } })}
                              placeholder="https://hooks.slack.com/services/..."
                              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                        )}
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            JSON Body Template (Optional)
                          </label>
                          <textarea
                            rows={3}
                            value={cfg.bodyTemplate || ''}
                            onChange={(e) =>
                              updateSelectedNodeData({ config: { bodyTemplate: e.target.value } })
                            }
                            placeholder='{"text": "{{prev}}"}'
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                          />
                        </div>
                      </>
                    )}

                    {nd.kind !== 'trigger_manual' && nd.kind !== 'trigger_webhook' && (
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-slate-500">
                            Retries
                          </label>
                          <select
                            value={cfg.maxRetries ?? 1}
                            onChange={(e) =>
                              updateSelectedNodeData({ config: { maxRetries: Number(e.target.value) } })
                            }
                            className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value={0}>0 retries</option>
                            <option value={1}>1 retry</option>
                            <option value={2}>2 retries</option>
                            <option value={3}>3 retries</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-slate-500">
                            On Error
                          </label>
                          <select
                            value={cfg.onError || 'stop'}
                            onChange={(e) =>
                              updateSelectedNodeData({
                                config: { onError: e.target.value as 'stop' | 'continue' },
                              })
                            }
                            className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="stop">Stop Flow</option>
                            <option value="continue">Continue</option>
                          </select>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* Manual Run & Live Step Trace Modal */}
      {runModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="max-w-2xl w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold font-display text-slate-900 dark:text-white">
                Execute Workflow Server-Side
              </h3>
              <button
                type="button"
                onClick={() => setRunModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Trigger JSON Input
              </label>
              <textarea
                rows={5}
                value={runInputJson}
                onChange={(e) => setRunInputJson(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRunModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                Close
              </button>
              <button
                type="button"
                disabled={running}
                onClick={handleRunExecute}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                {running ? 'Executing Server-Side...' : 'Start Execution'}
              </button>
            </div>

            {lastRunTrace && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold flex items-center gap-1.5">
                    {lastRunTrace.status === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-red-600" />
                    )}
                    Status: {lastRunTrace.status}
                  </span>
                  <span className="font-mono tabular-nums text-slate-500">
                    Total duration: {lastRunTrace.durationMs}ms
                  </span>
                </div>

                {lastRunTrace.errorMessage && (
                  <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                    {lastRunTrace.errorMessage}
                  </div>
                )}

                <div className="space-y-2">
                  {lastRunTrace.steps.map((step) => (
                    <div
                      key={step.id}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-900 dark:text-white">
                          {step.order}. {step.nodeLabel} ({step.nodeType})
                        </span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {step.status} · {step.attempts} try · {step.durationMs}ms
                        </span>
                      </div>
                      {step.error ? (
                        <div className="text-xs text-red-600 dark:text-red-400 font-mono">
                          {step.error}
                        </div>
                      ) : (
                        <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                          {step.outputSummary}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Authenticated Webhook Configuration Modal */}
      {webhookModalOpen && wfMeta && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="max-w-xl w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold font-display text-slate-900 dark:text-white">
                Authenticated Incoming Webhook
              </h3>
              <button
                type="button"
                onClick={() => setWebhookModalOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Generate a server-hashed Bearer token for this workflow. Only requests with a valid token while the workflow is set to <strong>Active</strong> will execute.
            </p>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Webhook Endpoint URL
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={webhookEndpoint}
                  className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(webhookEndpoint);
                    onToast('info', 'Webhook URL copied.');
                  }}
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  aria-label="Copy webhook URL"
                >
                  <Copy className="w-4 h-4" />
                </button>
              </div>
            </div>

            {wfMeta.webhookSecretPreview && (
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                Active token preview: {wfMeta.webhookSecretPreview}
              </div>
            )}

            {plainWebhookToken && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-2">
                <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                  Copy your webhook secret now (shown once):
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-xs font-mono break-all text-emerald-900 dark:text-emerald-200">
                    {plainWebhookToken}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(plainWebhookToken);
                      onToast('info', 'Webhook token copied.');
                    }}
                    className="p-1.5 rounded border border-emerald-300 dark:border-emerald-800"
                    aria-label="Copy secret"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                disabled={generatingToken}
                onClick={handleGenerateWebhookToken}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {generatingToken
                  ? 'Generating...'
                  : wfMeta.webhookConfigured
                    ? 'Rotate Webhook Token'
                    : 'Generate Webhook Token'}
              </button>

              {plainWebhookToken && (
                <button
                  type="button"
                  disabled={testingWebhook}
                  onClick={handleTestLiveWebhook}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-blue-600 text-blue-600 dark:text-blue-400 text-xs font-medium hover:bg-blue-50 dark:hover:bg-blue-950/30 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {testingWebhook ? 'Sending...' : 'Send Live Test Event'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export const WorkflowBuilderView: React.FC<WorkflowBuilderViewProps> = (props) => (
  <ReactFlowProvider>
    <BuilderInner {...props} />
  </ReactFlowProvider>
);
