import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { AIAgentRecord, IntegrationProvider, ServerExecutionResponse, WorkflowRecord } from '../src/types/automation.ts';

interface StoredSecret {
  integrationId: string;
  provider: IntegrationProvider;
  name: string;
  secretCipher: string; // encrypted JSON: { apiKey, endpointUrl, fromEmail, extraHeader }
  secretPreview: string;
  endpointPreview: string;
  updatedAt: string;
}

interface StoredWebhookWorkflow {
  workflowId: string;
  orgId: string;
  tokenHash: string;
  secretPreview: string;
  workflow: WorkflowRecord;
  agents: AIAgentRecord[];
  updatedAt: string;
}

export interface PendingWebhookExecution {
  workflowId: string;
  workflowName: string;
  result: ServerExecutionResponse;
  receivedAt: string;
}

interface OrgVaultBucket {
  secrets: Record<string, StoredSecret>;
  webhooks: Record<string, StoredWebhookWorkflow>;
  pendingExecutions: PendingWebhookExecution[];
}

interface VaultDiskShape {
  orgs: Record<string, OrgVaultBucket>;
}

const DATA_DIR = path.resolve(process.cwd(), '.flowpilot-data');
const KEY_PATH = path.join(DATA_DIR, '.vault.key');
const VAULT_PATH = path.join(DATA_DIR, 'vault.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function getMasterKey(): Buffer {
  const envSecret = process.env.FLOWPILOT_VAULT_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  ensureDataDir();
  if (fs.existsSync(KEY_PATH)) {
    const hex = fs.readFileSync(KEY_PATH, 'utf8').trim();
    if (hex.length === 64) {
      return Buffer.from(hex, 'hex');
    }
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(KEY_PATH, generated.toString('hex'), { mode: 0o600 });
  return generated;
}

function encryptString(plaintext: string): string {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptString(payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(':');
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error('Corrupted encrypted secret payload.');
  }
  const key = getMasterKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

function readVault(): VaultDiskShape {
  ensureDataDir();
  if (!fs.existsSync(VAULT_PATH)) {
    return { orgs: {} };
  }
  try {
    const raw = fs.readFileSync(VAULT_PATH, 'utf8');
    const parsed = JSON.parse(raw) as VaultDiskShape;
    return parsed?.orgs ? parsed : { orgs: {} };
  } catch {
    return { orgs: {} };
  }
}

function writeVault(vault: VaultDiskShape) {
  ensureDataDir();
  fs.writeFileSync(VAULT_PATH, JSON.stringify(vault, null, 2), { mode: 0o600 });
}

function ensureOrgBucket(vault: VaultDiskShape, orgId: string): OrgVaultBucket {
  if (!vault.orgs[orgId]) {
    vault.orgs[orgId] = { secrets: {}, webhooks: {}, pendingExecutions: [] };
  }
  return vault.orgs[orgId];
}

export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return 'Configured';
  if (trimmed.length <= 6) return '••••••';
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
}

export interface SecretPayloadInput {
  apiKey?: string;
  endpointUrl?: string;
  fromEmail?: string;
}

export function saveOrgIntegrationSecret(
  orgId: string,
  integrationId: string,
  provider: IntegrationProvider,
  name: string,
  payload: SecretPayloadInput
): { secretPreview: string; endpointPreview: string } {
  const vault = readVault();
  const bucket = ensureOrgBucket(vault, orgId);
  const existing = bucket.secrets[integrationId];
  let merged: SecretPayloadInput = {};
  if (existing) {
    try {
      merged = JSON.parse(decryptString(existing.secretCipher)) as SecretPayloadInput;
    } catch {
      merged = {};
    }
  }
  const nextPayload: SecretPayloadInput = {
    apiKey: payload.apiKey !== undefined && payload.apiKey.trim() !== '' ? payload.apiKey.trim() : merged.apiKey,
    endpointUrl: payload.endpointUrl !== undefined ? payload.endpointUrl.trim() : merged.endpointUrl,
    fromEmail: payload.fromEmail !== undefined ? payload.fromEmail.trim() : merged.fromEmail,
  };

  const secretPreview = nextPayload.apiKey ? maskSecret(nextPayload.apiKey) : (nextPayload.endpointUrl ? 'Signed Endpoint' : 'Configured');
  const endpointPreview = nextPayload.endpointUrl
    ? nextPayload.endpointUrl.replace(/^(https?:\/\/[^/]+).*$/, '$1/•••')
    : nextPayload.fromEmail || 'Server Vault';

  bucket.secrets[integrationId] = {
    integrationId,
    provider,
    name,
    secretCipher: encryptString(JSON.stringify(nextPayload)),
    secretPreview,
    endpointPreview,
    updatedAt: new Date().toISOString(),
  };
  writeVault(vault);
  return { secretPreview, endpointPreview };
}

export function getDecryptedIntegrationSecret(orgId: string, integrationId: string): (SecretPayloadInput & { provider: IntegrationProvider; name: string }) | null {
  const vault = readVault();
  const item = vault.orgs[orgId]?.secrets[integrationId];
  if (!item) return null;
  const decoded = JSON.parse(decryptString(item.secretCipher)) as SecretPayloadInput;
  return { ...decoded, provider: item.provider, name: item.name };
}

export function deleteOrgIntegrationSecret(orgId: string, integrationId: string): void {
  const vault = readVault();
  if (vault.orgs[orgId]?.secrets[integrationId]) {
    delete vault.orgs[orgId].secrets[integrationId];
    writeVault(vault);
  }
}

export function listOrgSecretStatuses(orgId: string): Record<string, { configured: boolean; secretPreview: string; endpointPreview: string }> {
  const vault = readVault();
  const secrets = vault.orgs[orgId]?.secrets ?? {};
  const result: Record<string, { configured: boolean; secretPreview: string; endpointPreview: string }> = {};
  for (const [id, s] of Object.entries(secrets)) {
    result[id] = { configured: true, secretPreview: s.secretPreview, endpointPreview: s.endpointPreview };
  }
  return result;
}

export function rotateWorkflowWebhookToken(
  orgId: string,
  workflow: WorkflowRecord,
  agents: AIAgentRecord[]
): { plainToken: string; secretPreview: string } {
  const vault = readVault();
  const bucket = ensureOrgBucket(vault, orgId);
  const plainToken = `fp_wh_${crypto.randomBytes(24).toString('hex')}`;
  const tokenHash = crypto.createHash('sha256').update(plainToken).digest('hex');
  const secretPreview = maskSecret(plainToken);

  bucket.webhooks[workflow.id] = {
    workflowId: workflow.id,
    orgId,
    tokenHash,
    secretPreview,
    workflow,
    agents,
    updatedAt: new Date().toISOString(),
  };
  writeVault(vault);
  return { plainToken, secretPreview };
}

export function syncWorkflowSnapshotToVault(
  orgId: string,
  workflow: WorkflowRecord,
  agents: AIAgentRecord[]
): void {
  const vault = readVault();
  const bucket = ensureOrgBucket(vault, orgId);
  const existing = bucket.webhooks[workflow.id];
  if (!existing) return;
  existing.workflow = workflow;
  existing.agents = agents;
  existing.updatedAt = new Date().toISOString();
  writeVault(vault);
}

export function verifyAndGetWebhookWorkflow(
  orgId: string,
  workflowId: string,
  presentedToken: string
): StoredWebhookWorkflow | null {
  const vault = readVault();
  const record = vault.orgs[orgId]?.webhooks[workflowId];
  if (!record || !presentedToken) return null;
  const presentedHash = crypto.createHash('sha256').update(presentedToken.trim()).digest('hex');
  const a = Buffer.from(presentedHash, 'hex');
  const b = Buffer.from(record.tokenHash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return record;
}

export function enqueueWebhookExecution(orgId: string, item: PendingWebhookExecution): void {
  const vault = readVault();
  const bucket = ensureOrgBucket(vault, orgId);
  bucket.pendingExecutions.push(item);
  if (bucket.pendingExecutions.length > 50) {
    bucket.pendingExecutions = bucket.pendingExecutions.slice(-50);
  }
  writeVault(vault);
}

export function drainPendingWebhookExecutions(orgId: string): PendingWebhookExecution[] {
  const vault = readVault();
  const bucket = vault.orgs[orgId];
  if (!bucket || bucket.pendingExecutions.length === 0) return [];
  const items = [...bucket.pendingExecutions];
  bucket.pendingExecutions = [];
  writeVault(vault);
  return items;
}
