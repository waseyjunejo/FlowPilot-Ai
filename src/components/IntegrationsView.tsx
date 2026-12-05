import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { CheckCircle2, KeyRound, Plus, RefreshCw, Shield, Trash2, XCircle } from 'lucide-react';
import {
  deleteIntegrationAndSecret,
  getAuthHeaders,
  saveIntegrationWithSecret,
} from '../lib/orgService';
import { makeId } from '../lib/validation';
import type { IntegrationProvider, IntegrationRecord, OrgRole } from '../types/automation';

interface IntegrationsViewProps {
  user: User;
  orgId: string;
  role: OrgRole;
  integrations: IntegrationRecord[];
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

const ADAPTER_CATALOG: Array<{
  provider: IntegrationProvider;
  label: string;
  description: string;
  needsEndpoint: boolean;
  needsApiKey: boolean;
  needsFromEmail?: boolean;
}> = [
  {
    provider: 'webhook_outbound',
    label: 'Outbound Signed Webhook',
    description: 'Send HMAC-SHA256 signed POST notifications to your backend or automation endpoints.',
    needsEndpoint: true,
    needsApiKey: true,
  },
  {
    provider: 'slack_webhook',
    label: 'Slack Incoming Webhook',
    description: 'Post workflow summaries and incident alerts directly into a Slack channel.',
    needsEndpoint: true,
    needsApiKey: false,
  },
  {
    provider: 'http_bearer',
    label: 'HTTP Bearer API Credential',
    description: 'Store an encrypted Bearer token on the server for authenticated HTTP Request nodes.',
    needsEndpoint: false,
    needsApiKey: true,
  },
  {
    provider: 'resend_email',
    label: 'Resend Transactional Email',
    description: 'Send real workflow emails via Resend API using a server-vaulted API key.',
    needsEndpoint: false,
    needsApiKey: true,
    needsFromEmail: true,
  },
  {
    provider: 'smtp_email',
    label: 'Custom Email HTTP Relay',
    description: 'Deliver workflow emails through an authenticated HTTPS mail relay endpoint.',
    needsEndpoint: true,
    needsApiKey: true,
  },
];

export const IntegrationsView: React.FC<IntegrationsViewProps> = ({
  user,
  orgId,
  role,
  integrations,
  onRefresh,
  onToast,
}) => {
  const canManage = role === 'owner' || role === 'admin';
  const [serverStatuses, setServerStatuses] = useState<
    Record<string, { configured: boolean; secretPreview: string; endpointPreview: string }>
  >({});
  const [modalOpen, setModalOpen] = useState(false);
  const [provider, setProvider] = useState<IntegrationProvider>('webhook_outbound');
  const [name, setName] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const integrationsKey = integrations.map((i) => i.id).join(',');

  useEffect(() => {
    setServerStatuses({});
    setModalOpen(false);
  }, [orgId]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const headers = await getAuthHeaders(user);
        const resp = await fetch(`/api/integrations/${encodeURIComponent(orgId)}/status`, { headers });
        if (resp.ok && active) {
          const data = (await resp.json()) as {
            secrets: Record<string, { configured: boolean; secretPreview: string; endpointPreview: string }>;
          };
          setServerStatuses(data.secrets || {});
        }
      } catch {
        // ignore transient fetch errors
      }
    })();
    return () => {
      active = false;
    };
  }, [user, orgId, integrationsKey]);

  const activeSpec = ADAPTER_CATALOG.find((a) => a.provider === provider) || ADAPTER_CATALOG[0];

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setSaving(true);
    try {
      await saveIntegrationWithSecret(user, orgId, {
        id: makeId('int'),
        provider,
        name: name.trim() || activeSpec.label,
        apiKey: apiKey.trim() || undefined,
        endpointUrl: endpointUrl.trim() || undefined,
        fromEmail: fromEmail.trim() || undefined,
      });
      setModalOpen(false);
      setName('');
      setEndpointUrl('');
      setApiKey('');
      setFromEmail('');
      await onRefresh();
      onToast('success', 'Integration credential encrypted and stored on server.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save integration.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    try {
      const headers = await getAuthHeaders(user);
      const resp = await fetch(
        `/api/integrations/${encodeURIComponent(orgId)}/test/${encodeURIComponent(id)}`,
        { method: 'POST', headers }
      );
      const data = (await resp.json()) as { ok?: boolean; message?: string; error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.message || data.error || 'Connection check failed.');
      }
      onToast('success', data.message || 'Integration verified.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Integration test failed.');
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteIntegrationAndSecret(user, orgId, id);
      await onRefresh();
      onToast('info', 'Integration and server secret removed.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to remove integration.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold font-display text-slate-900 dark:text-white">
            Integrations &amp; Credentials
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Secrets are AES-256-GCM encrypted on the server and never returned to browser memory.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Connect Integration
          </button>
        )}
      </div>

      {/* Connected Integrations */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold font-display text-slate-900 dark:text-white">
            Configured Organization Connections
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {integrations.length} configured
          </span>
        </div>

        {integrations.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Shield className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm text-slate-600 dark:text-slate-300 font-medium">
              No external integrations connected yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Connections only show as active once real API credentials or webhook endpoints are stored in the server vault.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {integrations.map((intg) => {
              const vaultLive = Boolean(serverStatuses[intg.id]?.configured);
              return (
                <div
                  key={intg.id}
                  className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      {vaultLive ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      )}
                      <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {intg.name}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 pl-6 flex flex-wrap items-center gap-2 font-mono">
                      <span>{vaultLive ? 'Connected (Server Vault)' : 'Missing server secret'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{intg.secretPreview}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate max-w-xs">{intg.endpointPreview}</span>
                    </div>
                  </div>

                  {canManage && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={testingId === intg.id}
                        onClick={() => handleTest(intg.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${testingId === intg.id ? 'animate-spin' : ''}`} />
                        Test
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(intg.id)}
                        aria-label="Delete integration"
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Available Adapters Directory */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold font-display text-slate-900 dark:text-white">
          Supported Provider Adapters
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {ADAPTER_CATALOG.map((item) => (
            <div
              key={item.provider}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {item.label}
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {item.description}
                </p>
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    setProvider(item.provider);
                    setName(item.label);
                    setModalOpen(true);
                  }}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline text-left"
                >
                  Configure Adapter &rarr;
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Add Credential Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <h3 className="text-base font-semibold font-display text-slate-900 dark:text-white">
              Configure Integration Secret
            </h3>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Provider Adapter
              </label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as IntegrationProvider)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {ADAPTER_CATALOG.map((a) => (
                  <option key={a.provider} value={a.provider}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Connection Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={activeSpec.label}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            {activeSpec.needsEndpoint && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Endpoint URL (HTTPS)
                </label>
                <input
                  type="url"
                  required
                  value={endpointUrl}
                  onChange={(e) => setEndpointUrl(e.target.value)}
                  placeholder="https://hooks.example.com/events"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
            )}

            {activeSpec.needsApiKey && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  API Key / Bearer or Signing Secret
                </label>
                <input
                  type="password"
                  required
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Stored encrypted on server only"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
            )}

            {activeSpec.needsFromEmail && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Verified Sender Email
                </label>
                <input
                  type="text"
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                  placeholder="FlowPilot AI <alerts@yourdomain.com>"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? 'Encrypting...' : 'Save Securely'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
