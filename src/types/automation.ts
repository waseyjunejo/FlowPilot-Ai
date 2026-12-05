export type OrgRole = 'owner' | 'admin' | 'member';
export type PlanTier = 'starter' | 'growth' | 'enterprise';

export type NodeKind =
  | 'trigger_manual'
  | 'trigger_webhook'
  | 'ai_generate'
  | 'ai_summarize'
  | 'ai_classify'
  | 'http_request'
  | 'condition'
  | 'transform'
  | 'delay'
  | 'action_email'
  | 'action_webhook';

export interface WorkflowNodeConfig {
  // Trigger
  samplePayload?: string;
  // AI Nodes
  agentId?: string;
  model?: 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';
  promptTemplate?: string;
  summaryStyle?: 'bullet_points' | 'executive_brief' | 'one_paragraph';
  categories?: string;
  // HTTP / Webhook / Email
  integrationId?: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH';
  url?: string;
  headersJson?: string;
  bodyTemplate?: string;
  emailTo?: string;
  emailSubject?: string;
  emailBodyTemplate?: string;
  // Condition
  conditionField?: string;
  conditionOperator?: 'contains' | 'equals' | 'not_equals' | 'greater_than' | 'exists';
  conditionValue?: string;
  // Transform
  transformMode?: 'template' | 'pick_fields' | 'json_wrap';
  transformExpression?: string;
  // Delay
  delayMs?: number;
  // Reliability
  maxRetries?: number;
  onError?: 'stop' | 'continue';
}

export interface WorkflowNodeData {
  [key: string]: unknown;
  label: string;
  kind: NodeKind;
  description?: string;
  config: WorkflowNodeConfig;
}

export interface SerializedNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: WorkflowNodeData;
}

export interface SerializedEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  label?: string;
}

export interface WorkflowRecord {
  id: string;
  orgId: string;
  name: string;
  description: string;
  status: 'draft' | 'active' | 'paused';
  triggerType: 'manual' | 'webhook';
  isExample: boolean;
  nodes: SerializedNode[];
  edges: SerializedEdge[];
  webhookConfigured: boolean;
  webhookSecretPreview?: string;
  executionCount: number;
  lastRunStatus: 'never' | 'running' | 'completed' | 'failed';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AIAgentRecord {
  id: string;
  orgId: string;
  name: string;
  description: string;
  taskType: 'generation' | 'summarization' | 'classification' | 'extraction' | 'routing';
  model: 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';
  systemPrompt: string;
  outputFormat: 'text' | 'json';
  isExample: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type IntegrationProvider =
  | 'http_bearer'
  | 'webhook_outbound'
  | 'slack_webhook'
  | 'resend_email'
  | 'smtp_email'
  | 'inbound_webhook';

export interface IntegrationRecord {
  id: string;
  orgId: string;
  provider: IntegrationProvider;
  name: string;
  status: 'connected' | 'unconfigured' | 'error';
  secretPreview: string;
  endpointPreview: string;
  lastTestedAt?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExecutionStepResult {
  id: string;
  orgId: string;
  executionId: string;
  nodeId: string;
  nodeLabel: string;
  nodeType: string;
  order: number;
  status: 'completed' | 'failed' | 'skipped';
  attempts: number;
  durationMs: number;
  inputSummary: string;
  outputSummary: string;
  error?: string;
  createdAt?: unknown;
}

export interface ExecutionRecord {
  id: string;
  orgId: string;
  workflowId: string;
  workflowName: string;
  triggerType: 'manual' | 'webhook' | 'retry';
  status: 'running' | 'completed' | 'failed';
  durationMs: number;
  aiTokensUsed: number;
  stepsCount: number;
  errorMessage?: string;
  inputPreview: string;
  outputPreview: string;
  triggeredBy: string;
  retriedFromId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  plan: PlanTier;
  monthlyExecutionLimit: number;
  aiNodesLimit: number;
  webhookTriggerLimit: number;
  notificationsEmail?: string;
  alertOnFailure: boolean;
  seededExamples: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrgMemberRecord {
  uid: string;
  orgId: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: OrgRole;
  inviteId?: string;
  joinedAt?: unknown;
  updatedAt?: unknown;
}

export interface OrgInvitationRecord {
  id: string;
  orgId: string;
  orgName: string;
  email: string;
  role: 'admin' | 'member';
  status: 'pending' | 'accepted' | 'revoked';
  invitedBy: string;
  invitedByEmail: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrgUsageRecord {
  orgId: string;
  period: string;
  executionsCount: number;
  successCount: number;
  failureCount: number;
  aiCallsCount: number;
  aiTokensUsed: number;
  webhookCallsCount: number;
  updatedAt?: unknown;
}

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  activeOrgId?: string;
  theme: 'light' | 'dark';
  emailNotifications: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserMembershipRecord {
  orgId: string;
  orgName: string;
  role: OrgRole;
  joinedAt?: unknown;
}

export interface ServerExecutionResponse {
  executionId: string;
  status: 'completed' | 'failed';
  durationMs: number;
  aiCallsCount: number;
  aiTokensUsed: number;
  errorMessage?: string;
  inputPreview: string;
  outputPreview: string;
  steps: ExecutionStepResult[];
}
