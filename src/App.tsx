import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, sendEmailVerification, signOut, type User } from 'firebase/auth';
import {
  Activity,
  Bot,
  Building2,
  KeyRound,
  LayoutDashboard,
  LayoutTemplate,
  LogOut,
  Menu,
  Moon,
  Plus,
  Settings,
  Sun,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { AgentsView } from './components/AgentsView';
import { AuthScreen } from './components/AuthScreen';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExecutionsView } from './components/ExecutionsView';
import { IntegrationsView } from './components/IntegrationsView';
import { SettingsView } from './components/SettingsView';
import { TeamView } from './components/TeamView';
import { TemplatesView } from './components/TemplatesView';
import { ToastContainer, type ToastItem } from './components/ToastContainer';
import { WorkflowBuilderView } from './components/WorkflowBuilderView';
import type { WorkflowTemplate } from './data/templates';
import { auth } from './lib/firebase';
import {
  acceptOrgInvitation,
  bootstrapWorkspace,
  createOrganization,
  executeWorkflowAndPersist,
  fetchOrgBundle,
  listUserMemberships,
  saveWorkflow,
  syncMembershipMetadata,
  syncPendingWebhookRuns,
  updateUserPreferences,
} from './lib/orgService';
import { makeId } from './lib/validation';
import type {
  AIAgentRecord,
  ExecutionRecord,
  IntegrationRecord,
  OrganizationRecord,
  OrgInvitationRecord,
  OrgMemberRecord,
  OrgRole,
  OrgUsageRecord,
  UserMembershipRecord,
  UserProfileRecord,
  WorkflowRecord,
} from './types/automation';

type NavTab =
  | 'dashboard'
  | 'workflows'
  | 'executions'
  | 'agents'
  | 'templates'
  | 'integrations'
  | 'team'
  | 'settings';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'workflows', label: 'Workflow Builder', icon: Workflow },
  { id: 'executions', label: 'Execution Logs', icon: Activity },
  { id: 'agents', label: 'AI Agents', icon: Bot },
  { id: 'templates', label: 'Templates', icon: LayoutTemplate },
  { id: 'integrations', label: 'Integrations', icon: KeyRound },
  { id: 'team', label: 'Team & Roles', icon: Users },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function parseInviteQuery(): { orgId: string; inviteId: string } | null {
  try {
    const raw = new URLSearchParams(window.location.search).get('invite');
    if (!raw || !raw.includes(':')) return null;
    const [orgId, inviteId] = raw.split(':');
    if (orgId && inviteId) return { orgId, inviteId };
    return null;
  } catch {
    return null;
  }
}

function FlowPilotWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  const [tab, setTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [memberships, setMemberships] = useState<UserMembershipRecord[]>([]);
  const [org, setOrg] = useState<OrganizationRecord | null>(null);
  const [members, setMembers] = useState<OrgMemberRecord[]>([]);
  const [invitations, setInvitations] = useState<OrgInvitationRecord[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowRecord[]>([]);
  const [agents, setAgents] = useState<AIAgentRecord[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationRecord[]>([]);
  const [executions, setExecutions] = useState<ExecutionRecord[]>([]);
  const [usage, setUsage] = useState<OrgUsageRecord | null>(null);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);

  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState('');
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [inviteHint] = useState(() => parseInviteQuery());

  const addToast = useCallback((type: ToastItem['type'], message: string) => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  const loadOrgData = useCallback(
    async (currentUser: User, targetOrgId: string) => {
      try {
        await syncPendingWebhookRuns(currentUser, targetOrgId).catch(() => 0);
        const [bundle, latestMemberships] = await Promise.all([
          fetchOrgBundle(targetOrgId),
          listUserMemberships(currentUser.uid),
        ]);

        const activeMembership = latestMemberships.find((m) => m.orgId === bundle.org.id);
        const activeMember = bundle.members.find((m) => m.uid === currentUser.uid);
        let syncedMemberships = latestMemberships;
        if (
          activeMembership &&
          activeMember &&
          (activeMembership.orgName !== bundle.org.name || activeMembership.role !== activeMember.role)
        ) {
          await syncMembershipMetadata(currentUser.uid, bundle.org.id, bundle.org.name, activeMember.role);
          syncedMemberships = latestMemberships.map((m) =>
            m.orgId === bundle.org.id
              ? { ...m, orgName: bundle.org.name, role: activeMember.role }
              : m
          );
        }

        setOrg(bundle.org);
        setMembers(bundle.members);
        setInvitations(bundle.invitations);
        setWorkflows(bundle.workflows);
        setAgents(bundle.agents);
        setIntegrations(bundle.integrations);
        setExecutions(bundle.executions);
        setUsage(bundle.usage);
        setMemberships(syncedMemberships);
      } catch (err) {
        addToast('error', err instanceof Error ? err.message : 'Failed to load organization workspace.');
      }
    },
    [addToast]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setProfile(null);
        setOrg(null);
        return;
      }
      if (!nextUser.emailVerified) {
        return;
      }

      setLoadingWorkspace(true);
      try {
        if (inviteHint) {
          try {
            await acceptOrgInvitation(nextUser, inviteHint.orgId, inviteHint.inviteId);
            window.history.replaceState({}, '', window.location.pathname);
            addToast('success', 'Organization invitation accepted.');
          } catch {
            // ignore if already accepted or for another email
          }
        }
        const boot = await bootstrapWorkspace(nextUser);
        setProfile(boot.profile);
        setMemberships(boot.memberships);
        if (boot.profile.theme === 'dark') {
          setTheme('dark');
        }
        await loadOrgData(nextUser, boot.activeOrgId);
      } catch (err) {
        addToast('error', err instanceof Error ? err.message : 'Failed to initialize workspace.');
      } finally {
        setLoadingWorkspace(false);
      }
    });
    return unsubscribe;
  }, [addToast, inviteHint, loadOrgData]);

  const handleToggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (user && profile) {
      void updateUserPreferences(user.uid, { theme: next }).catch(() => {});
    }
  };

  const handleSwitchOrg = async (nextOrgId: string) => {
    if (!user) return;
    setLoadingWorkspace(true);
    try {
      await updateUserPreferences(user.uid, { activeOrgId: nextOrgId });
      setSelectedWorkflowId(null);
      await loadOrgData(user, nextOrgId);
      addToast('info', 'Switched organization workspace.');
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to switch organization.');
    } finally {
      setLoadingWorkspace(false);
    }
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newOrgName.trim()) return;
    setCreatingOrg(true);
    try {
      const created = await createOrganization(user, newOrgName.trim(), true);
      setCreateOrgOpen(false);
      setNewOrgName('');
      await loadOrgData(user, created.id);
      addToast('success', `Created organization "${created.name}".`);
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to create organization.');
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleQuickRunWorkflow = async (wf: WorkflowRecord) => {
    if (!user || !org || !usage) return;
    const trigger = wf.nodes.find(
      (n) => n.data.kind === 'trigger_manual' || n.data.kind === 'trigger_webhook'
    );
    let payload: unknown = { triggeredFrom: 'dashboard' };
    if (trigger?.data.config.samplePayload) {
      try {
        payload = JSON.parse(trigger.data.config.samplePayload);
      } catch {
        payload = { rawText: trigger.data.config.samplePayload };
      }
    }
    addToast('info', `Running "${wf.name}" server-side...`);
    try {
      const { execution } = await executeWorkflowAndPersist({
        user,
        org,
        usage,
        workflow: wf,
        agents,
        inputPayload: payload,
        triggerType: 'manual',
      });
      await loadOrgData(user, org.id);
      addToast(
        execution.status === 'completed' ? 'success' : 'error',
        execution.status === 'completed'
          ? `Completed "${wf.name}" in ${execution.durationMs}ms.`
          : `Failed "${wf.name}": ${execution.errorMessage || 'Inspect logs'}`
      );
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Run failed.');
    }
  };

  const handleUseTemplate = async (tpl: WorkflowTemplate) => {
    if (!user || !org) return;
    try {
      const saved = await saveWorkflow(
        user,
        org.id,
        {
          id: makeId('wf'),
          name: tpl.name,
          description: tpl.description,
          status: 'draft',
          triggerType: tpl.triggerType,
          isExample: false,
          nodes: tpl.nodes,
          edges: tpl.edges,
          webhookConfigured: false,
          executionCount: 0,
          lastRunStatus: 'never',
        },
        agents
      );
      await loadOrgData(user, org.id);
      setSelectedWorkflowId(saved.id);
      setTab('workflows');
      addToast('success', `Template "${tpl.name}" added to ${org.name}.`);
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to install template.');
    }
  };

  const handleCreateBlankWorkflow = async () => {
    if (!user || !org) return;
    const triggerId = makeId('node');
    const aiId = makeId('node');
    try {
      const saved = await saveWorkflow(
        user,
        org.id,
        {
          id: makeId('wf'),
          name: 'Untitled Automation Workflow',
          description: 'Custom workflow created from dashboard.',
          status: 'draft',
          triggerType: 'manual',
          isExample: false,
          nodes: [
            {
              id: triggerId,
              type: 'flowNode',
              position: { x: 80, y: 160 },
              data: {
                label: 'Manual Trigger',
                kind: 'trigger_manual',
                description: 'Starts workflow with JSON input',
                config: { samplePayload: '{\n  "company": "Acme Corp",\n  "request": "Automate weekly reporting"\n}' },
              },
            },
            {
              id: aiId,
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
            },
          ],
          edges: [{ id: makeId('edge'), source: triggerId, target: aiId }],
          webhookConfigured: false,
          executionCount: 0,
          lastRunStatus: 'never',
        },
        agents
      );
      await loadOrgData(user, org.id);
      setSelectedWorkflowId(saved.id);
      setTab('workflows');
      addToast('success', 'Created new workflow.');
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to create workflow.');
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
        Initializing FlowPilot AI...
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthScreen theme={theme} onToggleTheme={handleToggleTheme} inviteHint={inviteHint} />
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  if (!user.emailVerified) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-lg font-bold font-display text-slate-900 dark:text-white">
            Verify your email address
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            We sent a verification link to <strong>{user.email}</strong>. Click the link in your inbox, then reload this page to unlock your workspace.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                await sendEmailVerification(user);
                addToast('info', 'Verification email resent.');
              }}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
            >
              Resend Email
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              I Verified My Email
            </button>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="px-4 py-2 rounded-lg text-xs text-slate-500 hover:text-slate-800"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const currentMember = members.find((m) => m.uid === user.uid);
  const currentRole: OrgRole = currentMember?.role || 'member';
  const activeNavLabel = NAV_ITEMS.find((n) => n.id === tab)?.label || 'Dashboard';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090E1A] text-slate-900 dark:text-slate-100 flex">
      {/* Dark Navy Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-[#0B1221] text-slate-200 border-r border-slate-800/80 flex flex-col transition-transform lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between">
          <div className="flex items-center gap-2.5 whitespace-nowrap">
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center">
              <Workflow className="w-4 h-4 text-blue-400" />
            </div>
            <span className="text-base font-bold font-display text-white tracking-tight">
              FlowPilot AI
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden text-slate-400 hover:text-white"
            aria-label="Close sidebar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Organization Switcher */}
        <div className="p-4 border-b border-slate-800/80 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
            <span className="flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5" />
              Organization
            </span>
            <button
              type="button"
              onClick={() => setCreateOrgOpen(true)}
              className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-0.5"
            >
              <Plus className="w-3 h-3" />
              New
            </button>
          </div>
          <select
            value={org?.id || ''}
            onChange={(e) => void handleSwitchOrg(e.target.value)}
            aria-label="Switch organization"
            className="w-full px-2.5 py-2 text-xs font-medium rounded-lg bg-slate-900 border border-slate-800 text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {memberships.map((m) => (
              <option key={m.orgId} value={m.orgId}>
                {m.orgName} ({m.role})
              </option>
            ))}
          </select>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* User Footer */}
        <div className="p-4 border-t border-slate-800/80 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-white truncate">
              {profile?.displayName || user.displayName || 'Workspace User'}
            </div>
            <div className="text-[11px] text-slate-400 truncate">{user.email}</div>
          </div>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            aria-label="Sign out"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-sm text-slate-500 dark:text-slate-400 flex items-center gap-2 truncate">
              <span className="font-medium text-slate-900 dark:text-white truncate">
                {org?.name || 'Workspace'}
              </span>
              <span aria-hidden="true">/</span>
              <span className="truncate">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label="Toggle theme"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('workflows')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Build Flow
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {loadingWorkspace || !org || !usage || !profile ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
                />
              ))}
            </div>
          ) : (
            <>
              {tab === 'dashboard' && (
                <DashboardView
                  org={org}
                  workflows={workflows}
                  executions={executions}
                  usage={usage}
                  onCreateWorkflow={() => void handleCreateBlankWorkflow()}
                  onOpenWorkflow={(id) => {
                    setSelectedWorkflowId(id);
                    setTab('workflows');
                  }}
                  onRunWorkflow={handleQuickRunWorkflow}
                  onOpenExecutions={() => setTab('executions')}
                  onOpenSettings={() => setTab('settings')}
                />
              )}

              {tab === 'workflows' && (
                <WorkflowBuilderView
                  user={user}
                  org={org}
                  role={currentRole}
                  usage={usage}
                  workflows={workflows}
                  agents={agents}
                  integrations={integrations}
                  selectedWorkflowId={selectedWorkflowId}
                  onSelectWorkflow={setSelectedWorkflowId}
                  onRefresh={() => loadOrgData(user, org.id)}
                  onToast={addToast}
                />
              )}

              {tab === 'executions' && (
                <ExecutionsView
                  user={user}
                  org={org}
                  usage={usage}
                  workflows={workflows}
                  agents={agents}
                  executions={executions}
                  onRefresh={() => loadOrgData(user, org.id)}
                  onToast={addToast}
                />
              )}

              {tab === 'agents' && (
                <AgentsView
                  user={user}
                  orgId={org.id}
                  agents={agents}
                  onRefresh={() => loadOrgData(user, org.id)}
                  onToast={addToast}
                />
              )}

              {tab === 'templates' && <TemplatesView onUseTemplate={handleUseTemplate} />}

              {tab === 'integrations' && (
                <IntegrationsView
                  user={user}
                  orgId={org.id}
                  role={currentRole}
                  integrations={integrations}
                  onRefresh={() => loadOrgData(user, org.id)}
                  onToast={addToast}
                />
              )}

              {tab === 'team' && (
                <TeamView
                  user={user}
                  org={org}
                  role={currentRole}
                  members={members}
                  invitations={invitations}
                  onRefresh={() => loadOrgData(user, org.id)}
                  onSwitchOrg={handleSwitchOrg}
                  onToast={addToast}
                />
              )}

              {tab === 'settings' && (
                <SettingsView
                  user={user}
                  profile={profile}
                  org={org}
                  role={currentRole}
                  usage={usage}
                  theme={theme}
                  onSetTheme={(next) => {
                    setTheme(next);
                    void updateUserPreferences(user.uid, { theme: next }).catch(() => {});
                  }}
                  onRefresh={() => loadOrgData(user, org.id)}
                  onToast={addToast}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Create Organization Modal */}
      {createOrgOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateOrg}
            className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <h3 className="text-base font-semibold font-display text-slate-900 dark:text-white">
              Create Isolated Organization
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Each organization maintains completely separate workflows, AI agents, server credentials, team roles, and execution logs.
            </p>
            <input
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={newOrgName}
              onChange={(e) => setNewOrgName(e.target.value)}
              placeholder="Acme Client Operations"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateOrgOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingOrg}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
              >
                {creatingOrg ? 'Creating...' : 'Create Organization'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FlowPilotWorkspace />
    </ErrorBoundary>
  );
}
