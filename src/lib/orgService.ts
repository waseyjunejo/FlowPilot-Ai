import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { EXAMPLE_AGENT_SEEDS, WORKFLOW_TEMPLATES } from '../data/templates';
import type {
  AIAgentRecord,
  ExecutionRecord,
  ExecutionStepResult,
  IntegrationProvider,
  IntegrationRecord,
  OrganizationRecord,
  OrgInvitationRecord,
  OrgMemberRecord,
  OrgRole,
  OrgUsageRecord,
  PlanTier,
  ServerExecutionResponse,
  UserMembershipRecord,
  UserProfileRecord,
  WorkflowRecord,
} from '../types/automation';
import { db, handleFirestoreError, OperationType } from './firebase';
import { LIMITS, makeId, slugify } from './validation';

export function currentPeriodKey(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export const PLAN_CATALOG: Record<
  PlanTier,
  {
    label: string;
    audience: string;
    priceMonthly: string;
    monthlyExecutionLimit: number;
    aiNodesLimit: number;
    webhookTriggerLimit: number;
  }
> = {
  starter: {
    label: 'Starter',
    audience: 'For early-stage teams',
    priceMonthly: '$0 / month',
    monthlyExecutionLimit: 250,
    aiNodesLimit: 150,
    webhookTriggerLimit: 100,
  },
  growth: {
    label: 'Growth',
    audience: 'For scaling operations',
    priceMonthly: '$49 / month',
    monthlyExecutionLimit: 5000,
    aiNodesLimit: 3000,
    webhookTriggerLimit: 2500,
  },
  enterprise: {
    label: 'Enterprise',
    audience: 'For multi-org agencies',
    priceMonthly: '$199 / month',
    monthlyExecutionLimit: 50000,
    aiNodesLimit: 30000,
    webhookTriggerLimit: 25000,
  },
};

export async function getAuthHeaders(user: User): Promise<Record<string, string>> {
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function ensureUserProfile(user: User): Promise<UserProfileRecord> {
  const userRef = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      return snap.data() as UserProfileRecord;
    }
    const profile: UserProfileRecord = {
      uid: user.uid,
      email: (user.email || 'user@flowpilot.ai').slice(0, 256),
      displayName: (user.displayName || user.email?.split('@')[0] || 'Workspace User').slice(0, 120),
      ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 512) } : {}),
      theme: 'light',
      emailNotifications: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(userRef, profile);
    return profile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function listUserMemberships(uid: string): Promise<UserMembershipRecord[]> {
  const path = `users/${uid}/memberships`;
  try {
    const q = query(collection(db, 'users', uid, 'memberships'), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserMembershipRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function seedExampleAssetsForOrg(user: User, orgId: string): Promise<void> {
  const orgRef = doc(db, 'orgs', orgId);
  try {
    const orgSnap = await getDoc(orgRef);
    if (!orgSnap.exists()) return;
    const orgData = orgSnap.data() as OrganizationRecord;
    if (orgData.seededExamples) return;

    const batch = writeBatch(db);

    for (const agentSeed of EXAMPLE_AGENT_SEEDS) {
      const agentId = makeId('ag');
      batch.set(doc(db, 'orgs', orgId, 'agents', agentId), {
        id: agentId,
        orgId,
        name: agentSeed.name.slice(0, LIMITS.AGENT_NAME_MAX),
        description: agentSeed.description.slice(0, LIMITS.AGENT_DESC_MAX),
        taskType: agentSeed.taskType,
        model: agentSeed.model,
        systemPrompt: agentSeed.systemPrompt.slice(0, LIMITS.AGENT_PROMPT_MAX),
        outputFormat: agentSeed.outputFormat,
        isExample: true,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const tpl of WORKFLOW_TEMPLATES.slice(0, 3)) {
      const wfId = makeId('wf');
      batch.set(doc(db, 'orgs', orgId, 'workflows', wfId), {
        id: wfId,
        orgId,
        name: `Example: ${tpl.name}`.slice(0, LIMITS.WORKFLOW_NAME_MAX),
        description: tpl.description.slice(0, LIMITS.WORKFLOW_DESC_MAX),
        status: 'draft',
        triggerType: tpl.triggerType,
        isExample: true,
        nodes: tpl.nodes,
        edges: tpl.edges,
        webhookConfigured: false,
        executionCount: 0,
        lastRunStatus: 'never',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const period = currentPeriodKey();
    batch.set(doc(db, 'orgs', orgId, 'usage', period), {
      orgId,
      period,
      executionsCount: 0,
      successCount: 0,
      failureCount: 0,
      aiCallsCount: 0,
      aiTokensUsed: 0,
      webhookCallsCount: 0,
      updatedAt: serverTimestamp(),
    });

    batch.update(orgRef, {
      seededExamples: true,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orgs/${orgId}`);
  }
}

export async function createOrganization(
  user: User,
  name: string,
  seedExamples = true
): Promise<OrganizationRecord> {
  const orgId = makeId('org');
  const trimmedName = name.trim().slice(0, LIMITS.ORG_NAME_MAX) || 'My Automation Org';
  const plan = PLAN_CATALOG.starter;
  const orgDoc: OrganizationRecord = {
    id: orgId,
    name: trimmedName,
    slug: `${slugify(trimmedName)}-${orgId.slice(-4)}`.slice(0, 80),
    ownerId: user.uid,
    plan: 'starter',
    monthlyExecutionLimit: plan.monthlyExecutionLimit,
    aiNodesLimit: plan.aiNodesLimit,
    webhookTriggerLimit: plan.webhookTriggerLimit,
    notificationsEmail: (user.email || '').slice(0, 256),
    alertOnFailure: true,
    seededExamples: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'orgs', orgId), orgDoc);
    batch.set(doc(db, 'orgs', orgId, 'members', user.uid), {
      uid: user.uid,
      orgId,
      email: (user.email || 'user@flowpilot.ai').slice(0, 256),
      displayName: (user.displayName || user.email?.split('@')[0] || 'Owner').slice(0, 120),
      ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 512) } : {}),
      role: 'owner',
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', user.uid, 'memberships', orgId), {
      orgId,
      orgName: trimmedName,
      role: 'owner',
      joinedAt: serverTimestamp(),
    });
    await batch.commit();

    await updateDoc(doc(db, 'users', user.uid), {
      activeOrgId: orgId,
      updatedAt: serverTimestamp(),
    });

    if (seedExamples) {
      await seedExampleAssetsForOrg(user, orgId);
    }

    const createdSnap = await getDoc(doc(db, 'orgs', orgId));
    return createdSnap.data() as OrganizationRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `orgs/${orgId}`);
  }
}

export async function bootstrapWorkspace(user: User): Promise<{
  profile: UserProfileRecord;
  memberships: UserMembershipRecord[];
  activeOrgId: string;
}> {
  const profile = await ensureUserProfile(user);
  let memberships = await listUserMemberships(user.uid);
  const candidateId =
    profile.activeOrgId && memberships.some((m) => m.orgId === profile.activeOrgId)
      ? profile.activeOrgId
      : memberships[0]?.orgId;

  if (candidateId) {
    try {
      const memberSnap = await getDoc(doc(db, 'orgs', candidateId, 'members', user.uid));
      if (memberSnap.exists()) {
        return { profile, memberships, activeOrgId: candidateId };
      }
    } catch {
      // fall through to check remaining memberships or provision a clean org
    }
    for (const m of memberships) {
      if (m.orgId === candidateId) continue;
      try {
        const snap = await getDoc(doc(db, 'orgs', m.orgId, 'members', user.uid));
        if (snap.exists()) {
          return { profile: { ...profile, activeOrgId: m.orgId }, memberships, activeOrgId: m.orgId };
        }
      } catch {
        // continue checking
      }
    }
  }

  const baseName = user.displayName ? `${user.displayName.split(' ')[0]}'s Workspace` : 'Acme Automation Studio';
  const org = await createOrganization(user, baseName, true);
  memberships = await listUserMemberships(user.uid);
  return { profile: { ...profile, activeOrgId: org.id }, memberships, activeOrgId: org.id };
}

async function runScopedRead<T>(op: OperationType, path: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    handleFirestoreError(error, op, path);
  }
}

export async function fetchOrgBundle(orgId: string): Promise<{
  org: OrganizationRecord;
  members: OrgMemberRecord[];
  invitations: OrgInvitationRecord[];
  workflows: WorkflowRecord[];
  agents: AIAgentRecord[];
  integrations: IntegrationRecord[];
  executions: ExecutionRecord[];
  usage: OrgUsageRecord;
}> {
  const period = currentPeriodKey();
  const [orgSnap, membersSnap, invitesSnap, workflowsSnap, agentsSnap, integrationsSnap, executionsSnap, usageSnap] =
    await Promise.all([
      runScopedRead(OperationType.GET, `orgs/${orgId}`, () => getDoc(doc(db, 'orgs', orgId))),
      runScopedRead(OperationType.LIST, `orgs/${orgId}/members`, () =>
        getDocs(query(collection(db, 'orgs', orgId, 'members'), limit(50)))
      ),
      runScopedRead(OperationType.LIST, `orgs/${orgId}/invitations`, () =>
        getDocs(query(collection(db, 'orgs', orgId, 'invitations'), limit(50)))
      ),
      runScopedRead(OperationType.LIST, `orgs/${orgId}/workflows`, () =>
        getDocs(query(collection(db, 'orgs', orgId, 'workflows'), orderBy('updatedAt', 'desc'), limit(50)))
      ),
      runScopedRead(OperationType.LIST, `orgs/${orgId}/agents`, () =>
        getDocs(query(collection(db, 'orgs', orgId, 'agents'), orderBy('updatedAt', 'desc'), limit(50)))
      ),
      runScopedRead(OperationType.LIST, `orgs/${orgId}/integrations`, () =>
        getDocs(query(collection(db, 'orgs', orgId, 'integrations'), orderBy('updatedAt', 'desc'), limit(50)))
      ),
      runScopedRead(OperationType.LIST, `orgs/${orgId}/executions`, () =>
        getDocs(query(collection(db, 'orgs', orgId, 'executions'), orderBy('createdAt', 'desc'), limit(50)))
      ),
      runScopedRead(OperationType.GET, `orgs/${orgId}/usage/${period}`, () =>
        getDoc(doc(db, 'orgs', orgId, 'usage', period))
      ),
    ]);

  if (!orgSnap.exists()) {
    throw new Error(`Organization ${orgId} not found.`);
  }

  const usage: OrgUsageRecord = usageSnap.exists()
    ? (usageSnap.data() as OrgUsageRecord)
    : {
        orgId,
        period,
        executionsCount: 0,
        successCount: 0,
        failureCount: 0,
        aiCallsCount: 0,
        aiTokensUsed: 0,
        webhookCallsCount: 0,
      };

  return {
    org: orgSnap.data() as OrganizationRecord,
    members: membersSnap.docs.map((d) => d.data() as OrgMemberRecord),
    invitations: invitesSnap.docs.map((d) => d.data() as OrgInvitationRecord),
    workflows: workflowsSnap.docs.map((d) => d.data() as WorkflowRecord),
    agents: agentsSnap.docs.map((d) => d.data() as AIAgentRecord),
    integrations: integrationsSnap.docs.map((d) => d.data() as IntegrationRecord),
    executions: executionsSnap.docs.map((d) => d.data() as ExecutionRecord),
    usage,
  };
}

export async function saveWorkflow(
  user: User,
  orgId: string,
  workflow: Omit<WorkflowRecord, 'createdBy' | 'createdAt' | 'updatedAt' | 'orgId'>,
  agents: AIAgentRecord[]
): Promise<WorkflowRecord> {
  const wfRef = doc(db, 'orgs', orgId, 'workflows', workflow.id);
  let saved: WorkflowRecord;
  try {
    const existing = await getDoc(wfRef);
    if (existing.exists()) {
      await updateDoc(wfRef, {
        name: workflow.name.trim().slice(0, LIMITS.WORKFLOW_NAME_MAX),
        description: workflow.description.trim().slice(0, LIMITS.WORKFLOW_DESC_MAX),
        status: workflow.status,
        triggerType: workflow.triggerType,
        nodes: workflow.nodes.slice(0, LIMITS.WORKFLOW_MAX_NODES),
        edges: workflow.edges.slice(0, LIMITS.WORKFLOW_MAX_EDGES),
        webhookConfigured: workflow.webhookConfigured,
        ...(workflow.webhookSecretPreview !== undefined
          ? { webhookSecretPreview: workflow.webhookSecretPreview.slice(0, 64) }
          : {}),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(wfRef, {
        id: workflow.id,
        orgId,
        name: workflow.name.trim().slice(0, LIMITS.WORKFLOW_NAME_MAX),
        description: workflow.description.trim().slice(0, LIMITS.WORKFLOW_DESC_MAX),
        status: workflow.status,
        triggerType: workflow.triggerType,
        isExample: workflow.isExample,
        nodes: workflow.nodes.slice(0, LIMITS.WORKFLOW_MAX_NODES),
        edges: workflow.edges.slice(0, LIMITS.WORKFLOW_MAX_EDGES),
        webhookConfigured: workflow.webhookConfigured,
        ...(workflow.webhookSecretPreview ? { webhookSecretPreview: workflow.webhookSecretPreview.slice(0, 64) } : {}),
        executionCount: 0,
        lastRunStatus: 'never',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const updatedSnap = await getDoc(wfRef);
    saved = updatedSnap.data() as WorkflowRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orgs/${orgId}/workflows/${workflow.id}`);
  }

  if (saved.webhookConfigured) {
    const headers = await getAuthHeaders(user);
    const resp = await fetch(`/api/webhooks/${encodeURIComponent(orgId)}/${encodeURIComponent(saved.id)}/sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ workflow: saved, agents }),
    });
    if (!resp.ok) {
      const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || 'Workflow saved, but failed to sync webhook configuration to server.');
    }
  }

  return saved;
}

export async function deleteWorkflow(orgId: string, workflowId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'orgs', orgId, 'workflows', workflowId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `orgs/${orgId}/workflows/${workflowId}`);
  }
}

export async function saveAgent(
  user: User,
  orgId: string,
  agent: Omit<AIAgentRecord, 'orgId' | 'createdBy' | 'createdAt' | 'updatedAt'>
): Promise<AIAgentRecord> {
  const ref = doc(db, 'orgs', orgId, 'agents', agent.id);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        name: agent.name.trim().slice(0, LIMITS.AGENT_NAME_MAX),
        description: agent.description.trim().slice(0, LIMITS.AGENT_DESC_MAX),
        taskType: agent.taskType,
        model: agent.model,
        systemPrompt: agent.systemPrompt.trim().slice(0, LIMITS.AGENT_PROMPT_MAX),
        outputFormat: agent.outputFormat,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: agent.id,
        orgId,
        name: agent.name.trim().slice(0, LIMITS.AGENT_NAME_MAX),
        description: agent.description.trim().slice(0, LIMITS.AGENT_DESC_MAX),
        taskType: agent.taskType,
        model: agent.model,
        systemPrompt: agent.systemPrompt.trim().slice(0, LIMITS.AGENT_PROMPT_MAX),
        outputFormat: agent.outputFormat,
        isExample: agent.isExample,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const snap = await getDoc(ref);
    return snap.data() as AIAgentRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orgs/${orgId}/agents/${agent.id}`);
  }
}

export async function deleteAgent(orgId: string, agentId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'orgs', orgId, 'agents', agentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `orgs/${orgId}/agents/${agentId}`);
  }
}

export async function saveIntegrationWithSecret(
  user: User,
  orgId: string,
  params: {
    id: string;
    provider: IntegrationProvider;
    name: string;
    apiKey?: string;
    endpointUrl?: string;
    fromEmail?: string;
  }
): Promise<IntegrationRecord> {
  const headers = await getAuthHeaders(user);
  const resp = await fetch(`/api/integrations/${encodeURIComponent(orgId)}/secret`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      integrationId: params.id,
      provider: params.provider,
      name: params.name,
      apiKey: params.apiKey,
      endpointUrl: params.endpointUrl,
      fromEmail: params.fromEmail,
    }),
  });
  const secretData = (await resp.json()) as {
    configured?: boolean;
    secretPreview?: string;
    endpointPreview?: string;
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(secretData.error || 'Failed to store credential securely on server.');
  }

  const ref = doc(db, 'orgs', orgId, 'integrations', params.id);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        name: params.name.trim().slice(0, LIMITS.INTEGRATION_NAME_MAX),
        status: 'connected',
        secretPreview: (secretData.secretPreview || 'Configured').slice(0, 64),
        endpointPreview: (secretData.endpointPreview || 'Server Vault').slice(0, 256),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: params.id,
        orgId,
        provider: params.provider,
        name: params.name.trim().slice(0, LIMITS.INTEGRATION_NAME_MAX),
        status: 'connected',
        secretPreview: (secretData.secretPreview || 'Configured').slice(0, 64),
        endpointPreview: (secretData.endpointPreview || 'Server Vault').slice(0, 256),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const snap = await getDoc(ref);
    return snap.data() as IntegrationRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orgs/${orgId}/integrations/${params.id}`);
  }
}

export async function deleteIntegrationAndSecret(
  user: User,
  orgId: string,
  integrationId: string
): Promise<void> {
  const headers = await getAuthHeaders(user);
  const resp = await fetch(
    `/api/integrations/${encodeURIComponent(orgId)}/secret/${encodeURIComponent(integrationId)}`,
    { method: 'DELETE', headers }
  );
  if (!resp.ok && resp.status !== 404) {
    const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Failed to delete integration secret from server vault.');
  }
  try {
    await deleteDoc(doc(db, 'orgs', orgId, 'integrations', integrationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `orgs/${orgId}/integrations/${integrationId}`);
  }
}

export async function executeWorkflowAndPersist(params: {
  user: User;
  org: OrganizationRecord;
  usage: OrgUsageRecord;
  workflow: WorkflowRecord;
  agents: AIAgentRecord[];
  inputPayload: unknown;
  triggerType: 'manual' | 'webhook' | 'retry';
  retriedFromId?: string;
}): Promise<{ execution: ExecutionRecord; steps: ExecutionStepResult[] }> {
  const { user, org, usage, workflow, agents, inputPayload, triggerType, retriedFromId } = params;

  if (usage.executionsCount >= org.monthlyExecutionLimit) {
    throw new Error(
      `Monthly execution limit reached (${usage.executionsCount}/${org.monthlyExecutionLimit}). Upgrade your organization plan in Settings to continue running workflows.`
    );
  }
  const hasAiNode = workflow.nodes.some(
    (n) => n.data.kind === 'ai_generate' || n.data.kind === 'ai_summarize' || n.data.kind === 'ai_classify'
  );
  if (hasAiNode && usage.aiCallsCount >= org.aiNodesLimit) {
    throw new Error(
      `Monthly Gemini AI node call limit reached (${usage.aiCallsCount}/${org.aiNodesLimit}). Upgrade your organization plan in Settings to continue.`
    );
  }

  const executionId = makeId('ex');
  const execRef = doc(db, 'orgs', org.id, 'executions', executionId);
  const wfRef = doc(db, 'orgs', org.id, 'workflows', workflow.id);
  const period = currentPeriodKey();
  const usageRef = doc(db, 'orgs', org.id, 'usage', period);

  const inputPreview =
    typeof inputPayload === 'string'
      ? inputPayload.slice(0, 1800)
      : JSON.stringify(inputPayload ?? {}).slice(0, 1800);

  try {
    await setDoc(execRef, {
      id: executionId,
      orgId: org.id,
      workflowId: workflow.id,
      workflowName: workflow.name.slice(0, 160),
      triggerType,
      status: 'running',
      durationMs: 0,
      aiTokensUsed: 0,
      stepsCount: 0,
      inputPreview,
      outputPreview: '',
      triggeredBy: user.uid,
      ...(retriedFromId ? { retriedFromId } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `orgs/${org.id}/executions/${executionId}`);
  }

  const headers = await getAuthHeaders(user);
  const resp = await fetch('/api/executions/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      orgId: org.id,
      executionId,
      workflow,
      agents,
      inputPayload,
    }),
  });

  if (!resp.ok) {
    const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
    const message = (errBody.error || `Server execution failed (${resp.status})`).slice(0, 950);
    await updateDoc(execRef, {
      status: 'failed',
      durationMs: 0,
      aiTokensUsed: 0,
      stepsCount: 0,
      errorMessage: message,
      outputPreview: '',
      updatedAt: serverTimestamp(),
    });
    throw new Error(message);
  }

  const result = (await resp.json()) as ServerExecutionResponse;

  try {
    const batch = writeBatch(db);
    for (const step of result.steps) {
      batch.set(doc(db, 'orgs', org.id, 'executions', executionId, 'steps', step.id), {
        id: step.id,
        orgId: org.id,
        executionId,
        nodeId: step.nodeId,
        nodeLabel: step.nodeLabel.slice(0, 120),
        nodeType: step.nodeType.slice(0, 64),
        order: step.order,
        status: step.status,
        attempts: step.attempts,
        durationMs: step.durationMs,
        inputSummary: step.inputSummary.slice(0, 2000),
        outputSummary: step.outputSummary.slice(0, 4000),
        ...(step.error ? { error: step.error.slice(0, 1000) } : {}),
        createdAt: serverTimestamp(),
      });
    }

    batch.update(execRef, {
      status: result.status,
      durationMs: Math.max(0, Math.round(result.durationMs)),
      aiTokensUsed: Math.max(0, Math.round(result.aiTokensUsed)),
      stepsCount: result.steps.length,
      ...(result.errorMessage ? { errorMessage: result.errorMessage.slice(0, 1000) } : {}),
      outputPreview: result.outputPreview.slice(0, 4000),
      updatedAt: serverTimestamp(),
    });

    batch.update(wfRef, {
      executionCount: increment(1),
      lastRunStatus: result.status,
      updatedAt: serverTimestamp(),
    });

    const usageSnap = await getDoc(usageRef);
    if (usageSnap.exists()) {
      batch.update(usageRef, {
        executionsCount: increment(1),
        successCount: increment(result.status === 'completed' ? 1 : 0),
        failureCount: increment(result.status === 'failed' ? 1 : 0),
        aiCallsCount: increment(result.aiCallsCount),
        aiTokensUsed: increment(result.aiTokensUsed),
        webhookCallsCount: increment(triggerType === 'webhook' ? 1 : 0),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(usageRef, {
        orgId: org.id,
        period,
        executionsCount: 1,
        successCount: result.status === 'completed' ? 1 : 0,
        failureCount: result.status === 'failed' ? 1 : 0,
        aiCallsCount: result.aiCallsCount,
        aiTokensUsed: result.aiTokensUsed,
        webhookCallsCount: triggerType === 'webhook' ? 1 : 0,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    const savedExec = await getDoc(execRef);
    return {
      execution: savedExec.data() as ExecutionRecord,
      steps: result.steps,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orgs/${org.id}/executions/${executionId}`);
  }
}

export async function syncPendingWebhookRuns(user: User, orgId: string): Promise<number> {
  const headers = await getAuthHeaders(user);
  const resp = await fetch(`/api/webhooks/${encodeURIComponent(orgId)}/pending`, { headers });
  if (!resp.ok) return 0;
  const data = (await resp.json()) as {
    pending?: Array<{
      workflowId: string;
      workflowName: string;
      result: ServerExecutionResponse;
    }>;
  };
  const items = data.pending || [];
  if (items.length === 0) return 0;

  const period = currentPeriodKey();
  const usageRef = doc(db, 'orgs', orgId, 'usage', period);
  let committed = 0;

  for (const item of items) {
    const r = item.result;
    const execRef = doc(db, 'orgs', orgId, 'executions', r.executionId);
    const wfRef = doc(db, 'orgs', orgId, 'workflows', item.workflowId);
    try {
      const wfSnap = await getDoc(wfRef);
      if (!wfSnap.exists()) continue;

      const batch = writeBatch(db);
      batch.set(execRef, {
        id: r.executionId,
        orgId,
        workflowId: item.workflowId,
        workflowName: item.workflowName.slice(0, 160),
        triggerType: 'webhook',
        status: r.status,
        durationMs: Math.max(0, Math.round(r.durationMs)),
        aiTokensUsed: Math.max(0, Math.round(r.aiTokensUsed)),
        stepsCount: r.steps.length,
        ...(r.errorMessage ? { errorMessage: r.errorMessage.slice(0, 1000) } : {}),
        inputPreview: r.inputPreview.slice(0, 2000),
        outputPreview: r.outputPreview.slice(0, 4000),
        triggeredBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      for (const step of r.steps) {
        batch.set(doc(db, 'orgs', orgId, 'executions', r.executionId, 'steps', step.id), {
          id: step.id,
          orgId,
          executionId: r.executionId,
          nodeId: step.nodeId,
          nodeLabel: step.nodeLabel.slice(0, 120),
          nodeType: step.nodeType.slice(0, 64),
          order: step.order,
          status: step.status,
          attempts: step.attempts,
          durationMs: step.durationMs,
          inputSummary: step.inputSummary.slice(0, 2000),
          outputSummary: step.outputSummary.slice(0, 4000),
          ...(step.error ? { error: step.error.slice(0, 1000) } : {}),
          createdAt: serverTimestamp(),
        });
      }
      batch.update(wfRef, {
        executionCount: increment(1),
        lastRunStatus: r.status,
        updatedAt: serverTimestamp(),
      });
      const usageSnap = await getDoc(usageRef);
      if (usageSnap.exists()) {
        batch.update(usageRef, {
          executionsCount: increment(1),
          successCount: increment(r.status === 'completed' ? 1 : 0),
          failureCount: increment(r.status === 'failed' ? 1 : 0),
          aiCallsCount: increment(r.aiCallsCount),
          aiTokensUsed: increment(r.aiTokensUsed),
          webhookCallsCount: increment(1),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(usageRef, {
          orgId,
          period,
          executionsCount: 1,
          successCount: r.status === 'completed' ? 1 : 0,
          failureCount: r.status === 'failed' ? 1 : 0,
          aiCallsCount: r.aiCallsCount,
          aiTokensUsed: r.aiTokensUsed,
          webhookCallsCount: 1,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      committed += 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `orgs/${orgId}/executions/${r.executionId}`);
    }
  }
  return committed;
}

export async function loadExecutionSteps(orgId: string, executionId: string): Promise<ExecutionStepResult[]> {
  try {
    const q = query(
      collection(db, 'orgs', orgId, 'executions', executionId, 'steps'),
      orderBy('order', 'asc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ExecutionStepResult);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `orgs/${orgId}/executions/${executionId}/steps`);
  }
}

export async function inviteOrgMember(
  user: User,
  org: OrganizationRecord,
  email: string,
  role: 'admin' | 'member'
): Promise<OrgInvitationRecord> {
  const inviteId = makeId('inv');
  const invRef = doc(db, 'orgs', org.id, 'invitations', inviteId);
  try {
    await setDoc(invRef, {
      id: inviteId,
      orgId: org.id,
      orgName: org.name,
      email: email.trim().toLowerCase().slice(0, 256),
      role,
      status: 'pending',
      invitedBy: user.uid,
      invitedByEmail: (user.email || '').slice(0, 256),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const snap = await getDoc(invRef);
    return snap.data() as OrgInvitationRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `orgs/${org.id}/invitations/${inviteId}`);
  }
}

export async function revokeOrgInvitation(orgId: string, inviteId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'orgs', orgId, 'invitations', inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orgs/${orgId}/invitations/${inviteId}`);
  }
}

export async function acceptOrgInvitation(
  user: User,
  orgId: string,
  inviteId: string
): Promise<void> {
  const invRef = doc(db, 'orgs', orgId, 'invitations', inviteId);
  try {
    const snap = await getDoc(invRef);
    if (!snap.exists()) {
      throw new Error('Invitation not found.');
    }
    const invite = snap.data() as OrgInvitationRecord;
    if (invite.status !== 'pending') {
      throw new Error(`Invitation is already ${invite.status}.`);
    }
    if ((user.email || '').toLowerCase() !== invite.email.toLowerCase()) {
      throw new Error(`This invitation was issued for ${invite.email}. Sign in with that account to accept.`);
    }

    const batch = writeBatch(db);
    batch.update(invRef, {
      status: 'accepted',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'orgs', orgId, 'members', user.uid), {
      uid: user.uid,
      orgId,
      email: (user.email || invite.email).slice(0, 256),
      displayName: (user.displayName || invite.email.split('@')[0]).slice(0, 120),
      ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 512) } : {}),
      role: invite.role,
      inviteId,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', user.uid, 'memberships', orgId), {
      orgId,
      orgName: invite.orgName,
      role: invite.role,
      joinedAt: serverTimestamp(),
    });
    await batch.commit();

    await updateDoc(doc(db, 'users', user.uid), {
      activeOrgId: orgId,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orgs/${orgId}/invitations/${inviteId}`);
  }
}

export async function updateOrgMemberRole(
  orgId: string,
  memberId: string,
  role: 'admin' | 'member'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'orgs', orgId, 'members', memberId), {
      role,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orgs/${orgId}/members/${memberId}`);
  }
}

export async function removeOrgMember(orgId: string, memberId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'orgs', orgId, 'members', memberId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `orgs/${orgId}/members/${memberId}`);
  }
}

export async function updateOrgSettings(
  uid: string,
  orgId: string,
  role: OrgRole,
  updates: {
    name: string;
    notificationsEmail?: string;
    alertOnFailure: boolean;
    plan?: PlanTier;
  }
): Promise<void> {
  const trimmedName = updates.name.trim().slice(0, LIMITS.ORG_NAME_MAX);
  try {
    const payload: Record<string, unknown> = {
      name: trimmedName,
      notificationsEmail: (updates.notificationsEmail || '').trim().slice(0, 256),
      alertOnFailure: updates.alertOnFailure,
      updatedAt: serverTimestamp(),
    };
    if (role === 'owner' && updates.plan) {
      const planSpec = PLAN_CATALOG[updates.plan];
      payload.plan = updates.plan;
      payload.monthlyExecutionLimit = planSpec.monthlyExecutionLimit;
      payload.aiNodesLimit = planSpec.aiNodesLimit;
      payload.webhookTriggerLimit = planSpec.webhookTriggerLimit;
    }
    await updateDoc(doc(db, 'orgs', orgId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orgs/${orgId}`);
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'memberships', orgId), {
      orgName: trimmedName,
    });
  } catch {
    // non-fatal if membership doc isn't present
  }
}

export async function syncMembershipMetadata(
  uid: string,
  orgId: string,
  orgName: string,
  role: OrgRole
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'memberships', orgId), {
      orgName: orgName.trim().slice(0, LIMITS.ORG_NAME_MAX),
      role,
    });
  } catch {
    // ignore if unavailable
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: {
    displayName?: string;
    activeOrgId?: string;
    theme?: 'light' | 'dark';
    emailNotifications?: boolean;
  }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}
