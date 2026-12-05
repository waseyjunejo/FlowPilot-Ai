import crypto from 'crypto';
import 'dotenv/config';
import express from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import type { AIAgentRecord, IntegrationProvider, WorkflowRecord } from './src/types/automation.ts';
import { assertSafeExternalUrl, executeWorkflowServerSide } from './server/engine.ts';
import { runGeminiTextTask } from './server/gemini.ts';
import {
  deleteOrgIntegrationSecret,
  drainPendingWebhookExecutions,
  enqueueWebhookExecution,
  getDecryptedIntegrationSecret,
  listOrgSecretStatuses,
  rotateWorkflowWebhookToken,
  saveOrgIntegrationSecret,
  syncWorkflowSnapshotToVault,
  verifyAndGetWebhookWorkflow,
} from './server/vault.ts';

const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
  projectId: string;
  firestoreDatabaseId: string;
};

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

interface VerifiedCaller {
  uid: string;
  email: string;
  idToken: string;
}

async function verifyCaller(req: express.Request): Promise<VerifiedCaller> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw Object.assign(new Error('Missing Authorization Bearer token.'), { status: 401 });
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    throw Object.assign(new Error('Empty Authorization Bearer token.'), { status: 401 });
  }
  const decoded = await adminAuth.verifyIdToken(idToken);
  if (!decoded.email_verified) {
    throw Object.assign(new Error('Verified email required.'), { status: 403 });
  }
  return {
    uid: decoded.uid,
    email: decoded.email || '',
    idToken,
  };
}

/**
 * Verifies organization membership & role directly via Firestore REST API
 * using the caller's own Firebase ID token, so Firestore security rules
 * enforce tenant isolation without requiring Admin SDK IAM privileges.
 */
async function verifyOrgMembership(
  caller: VerifiedCaller,
  orgId: string,
  requiredRoles?: Array<'owner' | 'admin' | 'member'>
): Promise<'owner' | 'admin' | 'member'> {
  if (!VALID_ID_RE.test(orgId)) {
    throw Object.assign(new Error('Invalid organization ID format.'), { status: 400 });
  }
  const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(caller.uid)}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${caller.idToken}` },
  });
  if (!resp.ok) {
    throw Object.assign(new Error('Access denied: not an active member of this organization.'), { status: 403 });
  }
  const docJson = (await resp.json()) as { fields?: { role?: { stringValue?: string } } };
  const role = docJson.fields?.role?.stringValue as 'owner' | 'admin' | 'member' | undefined;
  if (!role) {
    throw Object.assign(new Error('Membership role missing.'), { status: 403 });
  }
  if (requiredRoles && !requiredRoles.includes(role)) {
    throw Object.assign(new Error('Insufficient organization role for this operation.'), { status: 403 });
  }
  return role;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    return next(err);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'flowpilot-ai' });
  });

  // -------------------------------------------------------------------------
  // Server-Side Workflow Execution & Retry
  // -------------------------------------------------------------------------
  app.post('/api/executions/run', async (req, res) => {
    try {
      const caller = await verifyCaller(req);
      const { orgId, executionId, workflow, agents, inputPayload } = req.body as {
        orgId: string;
        executionId: string;
        workflow: WorkflowRecord;
        agents: AIAgentRecord[];
        inputPayload: unknown;
      };
      await verifyOrgMembership(caller, orgId);
      if (!VALID_ID_RE.test(executionId) || !workflow || workflow.orgId !== orgId) {
        return res.status(400).json({ error: 'Invalid workflow or execution payload.' });
      }
      const result = await executeWorkflowServerSide({
        orgId,
        executionId,
        workflow,
        agents: Array.isArray(agents) ? agents : [],
        inputPayload: inputPayload ?? {},
      });
      res.json(result);
    } catch (err) {
      const status = (err as { status?: number }).status || 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Execution failed.' });
    }
  });

  // -------------------------------------------------------------------------
  // Direct AI Agent Playground Test (Server-Side Gemini API)
  // -------------------------------------------------------------------------
  app.post('/api/agents/test', async (req, res) => {
    try {
      const caller = await verifyCaller(req);
      const { orgId, model, systemPrompt, inputText } = req.body as {
        orgId: string;
        model: string;
        systemPrompt: string;
        inputText: string;
      };
      await verifyOrgMembership(caller, orgId);
      if (!inputText || typeof inputText !== 'string') {
        return res.status(400).json({ error: 'Test input text is required.' });
      }
      const result = await runGeminiTextTask({
        model,
        systemInstruction: systemPrompt,
        prompt: inputText,
      });
      res.json(result);
    } catch (err) {
      const status = (err as { status?: number }).status || 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'AI agent test failed.' });
    }
  });

  // -------------------------------------------------------------------------
  // Integration Secrets (Encrypted Server-Side Vault — Never Exposed to Client)
  // -------------------------------------------------------------------------
  app.get('/api/integrations/:orgId/status', async (req, res) => {
    try {
      const caller = await verifyCaller(req);
      await verifyOrgMembership(caller, req.params.orgId);
      res.json({ secrets: listOrgSecretStatuses(req.params.orgId) });
    } catch (err) {
      const status = (err as { status?: number }).status || 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to inspect integration status.' });
    }
  });

  app.post('/api/integrations/:orgId/secret', async (req, res) => {
    try {
      const caller = await verifyCaller(req);
      const { orgId } = req.params;
      await verifyOrgMembership(caller, orgId, ['owner', 'admin']);
      const { integrationId, provider, name, apiKey, endpointUrl, fromEmail } = req.body as {
        integrationId: string;
        provider: IntegrationProvider;
        name: string;
        apiKey?: string;
        endpointUrl?: string;
        fromEmail?: string;
      };
      if (!VALID_ID_RE.test(integrationId) || !name) {
        return res.status(400).json({ error: 'Invalid integration ID or name.' });
      }
      if (endpointUrl && endpointUrl.trim()) {
        assertSafeExternalUrl(endpointUrl.trim());
      }
      const previews = saveOrgIntegrationSecret(orgId, integrationId, provider, name, {
        apiKey,
        endpointUrl,
        fromEmail,
      });
      res.json({ configured: true, ...previews });
    } catch (err) {
      const status = (err as { status?: number }).status || 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to save integration secret.' });
    }
  });

  app.post('/api/integrations/:orgId/test/:integrationId', async (req, res) => {
    try {
      const caller = await verifyCaller(req);
      const { orgId, integrationId } = req.params;
      await verifyOrgMembership(caller, orgId, ['owner', 'admin']);
      const secret = getDecryptedIntegrationSecret(orgId, integrationId);
      if (!secret) {
        return res.status(404).json({ error: 'Integration secret not configured on server.' });
      }
      if (secret.provider === 'resend_email') {
        const resp = await fetch('https://api.resend.com/domains', {
          headers: { Authorization: `Bearer ${secret.apiKey}` },
        });
        if (!resp.ok) {
          return res.status(400).json({ ok: false, message: `Resend verification returned HTTP ${resp.status}.` });
        }
        return res.json({ ok: true, message: 'Resend API credential verified.' });
      }
      if (secret.endpointUrl) {
        const safeUrl = assertSafeExternalUrl(secret.endpointUrl);
        const resp = await fetch(safeUrl.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(secret.apiKey ? { Authorization: `Bearer ${secret.apiKey}` } : {}),
          },
          body: JSON.stringify({ event: 'flowpilot.integration.test', timestamp: new Date().toISOString() }),
        });
        if (!resp.ok) {
          return res.status(400).json({ ok: false, message: `Endpoint returned HTTP ${resp.status}.` });
        }
        return res.json({ ok: true, message: `Endpoint responded with HTTP ${resp.status}.` });
      }
      res.json({ ok: true, message: 'Credential stored and encrypted on server.' });
    } catch (err) {
      const status = (err as { status?: number }).status || 500;
      res.status(status).json({ ok: false, error: err instanceof Error ? err.message : 'Integration test failed.' });
    }
  });

  app.delete('/api/integrations/:orgId/secret/:integrationId', async (req, res) => {
    try {
      const caller = await verifyCaller(req);
      const { orgId, integrationId } = req.params;
      await verifyOrgMembership(caller, orgId, ['owner', 'admin']);
      deleteOrgIntegrationSecret(orgId, integrationId);
      res.json({ deleted: true });
    } catch (err) {
      const status = (err as { status?: number }).status || 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to delete secret.' });
    }
  });

  // -------------------------------------------------------------------------
  // Authenticated Incoming Webhooks
  // -------------------------------------------------------------------------
  app.post('/api/webhooks/:orgId/:workflowId/token', async (req, res) => {
    try {
      const caller = await verifyCaller(req);
      const { orgId, workflowId } = req.params;
      await verifyOrgMembership(caller, orgId, ['owner', 'admin', 'member']);
      const { workflow, agents } = req.body as { workflow: WorkflowRecord; agents: AIAgentRecord[] };
      if (!VALID_ID_RE.test(workflowId) || !workflow || workflow.id !== workflowId || workflow.orgId !== orgId) {
        return res.status(400).json({ error: 'Invalid workflow payload.' });
      }
      const { plainToken, secretPreview } = rotateWorkflowWebhookToken(orgId, workflow, agents || []);
      res.json({ plainToken, secretPreview });
    } catch (err) {
      const status = (err as { status?: number }).status || 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to generate webhook token.' });
    }
  });

  app.post('/api/webhooks/:orgId/:workflowId/sync', async (req, res) => {
    try {
      const caller = await verifyCaller(req);
      const { orgId, workflowId } = req.params;
      await verifyOrgMembership(caller, orgId);
      const { workflow, agents } = req.body as { workflow: WorkflowRecord; agents: AIAgentRecord[] };
      if (!workflow || workflow.id !== workflowId || workflow.orgId !== orgId) {
        return res.status(400).json({ error: 'Invalid workflow payload.' });
      }
      syncWorkflowSnapshotToVault(orgId, workflow, agents || []);
      res.json({ synced: true });
    } catch (err) {
      const status = (err as { status?: number }).status || 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Sync failed.' });
    }
  });

  app.get('/api/webhooks/:orgId/pending', async (req, res) => {
    try {
      const caller = await verifyCaller(req);
      const { orgId } = req.params;
      await verifyOrgMembership(caller, orgId);
      const pending = drainPendingWebhookExecutions(orgId);
      res.json({ pending });
    } catch (err) {
      const status = (err as { status?: number }).status || 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to read pending webhook runs.' });
    }
  });

  // Public Authenticated Webhook Receiver
  app.post('/api/webhooks/:orgId/:workflowId', async (req, res) => {
    try {
      const { orgId, workflowId } = req.params;
      if (!VALID_ID_RE.test(orgId) || !VALID_ID_RE.test(workflowId)) {
        return res.status(400).json({ error: 'Invalid webhook path.' });
      }
      const headerAuth = req.headers.authorization || '';
      const headerSecret = (req.headers['x-flowpilot-webhook-secret'] as string) || '';
      const token = headerAuth.startsWith('Bearer ') ? headerAuth.slice(7).trim() : headerSecret.trim();

      const stored = verifyAndGetWebhookWorkflow(orgId, workflowId, token);
      if (!stored) {
        return res.status(401).json({ error: 'Unauthorized webhook token.' });
      }
      if (stored.workflow.status !== 'active') {
        return res.status(409).json({ error: 'Workflow is not active. Activate the workflow before sending webhook events.' });
      }

      const executionId = `ex_${crypto.randomBytes(8).toString('hex')}`;
      const result = await executeWorkflowServerSide({
        orgId,
        executionId,
        workflow: stored.workflow,
        agents: stored.agents,
        inputPayload: req.body ?? {},
      });

      enqueueWebhookExecution(orgId, {
        workflowId: stored.workflow.id,
        workflowName: stored.workflow.name,
        result,
        receivedAt: new Date().toISOString(),
      });

      res.status(result.status === 'completed' ? 200 : 502).json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Webhook execution failed.' });
    }
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // -------------------------------------------------------------------------
  // Vite Dev Middleware / Static Production Assets
  // -------------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`FlowPilot AI server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FlowPilot AI server:', err);
  process.exit(1);
});
