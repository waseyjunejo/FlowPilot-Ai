import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Save } from 'lucide-react';
import {
  PLAN_CATALOG,
  updateOrgSettings,
  updateUserPreferences,
} from '../lib/orgService';
import type {
  OrganizationRecord,
  OrgRole,
  OrgUsageRecord,
  PlanTier,
  UserProfileRecord,
} from '../types/automation';

interface SettingsViewProps {
  user: User;
  profile: UserProfileRecord;
  org: OrganizationRecord;
  role: OrgRole;
  usage: OrgUsageRecord;
  theme: 'light' | 'dark';
  onSetTheme: (theme: 'light' | 'dark') => void;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  profile,
  org,
  role,
  usage,
  theme,
  onSetTheme,
  onRefresh,
  onToast,
}) => {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [emailNotifications, setEmailNotifications] = useState(profile.emailNotifications);

  const [orgName, setOrgName] = useState(org.name);
  const [notificationsEmail, setNotificationsEmail] = useState(org.notificationsEmail || '');
  const [alertOnFailure, setAlertOnFailure] = useState(org.alertOnFailure);
  const [selectedPlan, setSelectedPlan] = useState<PlanTier>(org.plan);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingOrg, setSavingOrg] = useState(false);

  const canEditOrg = role === 'owner' || role === 'admin';

  useEffect(() => {
    setDisplayName(profile.displayName);
    setEmailNotifications(profile.emailNotifications);
  }, [profile.uid, profile.displayName, profile.emailNotifications]);

  useEffect(() => {
    setOrgName(org.name);
    setNotificationsEmail(org.notificationsEmail || '');
    setAlertOnFailure(org.alertOnFailure);
    setSelectedPlan(org.plan);
  }, [org.id, org.name, org.notificationsEmail, org.alertOnFailure, org.plan]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await updateUserPreferences(user.uid, {
        displayName: displayName.trim() || profile.displayName,
        emailNotifications,
        theme,
      });
      await onRefresh();
      onToast('success', 'Profile preferences updated.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditOrg) return;
    setSavingOrg(true);
    try {
      await updateOrgSettings(user.uid, org.id, role, {
        name: orgName,
        notificationsEmail,
        alertOnFailure,
        plan: role === 'owner' ? selectedPlan : undefined,
      });
      await onRefresh();
      onToast('success', 'Organization settings updated.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save org settings.');
    } finally {
      setSavingOrg(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold font-display text-slate-900 dark:text-white">
          Workspace Settings &amp; Usage Limits
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Configure personal preferences, organization alerts, and monthly execution limits.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* User Profile */}
        <form
          onSubmit={handleSaveProfile}
          className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <h2 className="text-base font-semibold font-display text-slate-900 dark:text-white">
            Personal Profile
          </h2>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Display Name
            </label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Account Email
            </label>
            <input
              type="email"
              disabled
              value={profile.email}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Appearance Theme
            </label>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
              {(['light', 'dark'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onSetTheme(t)}
                  className={`px-3 py-1 text-xs font-medium rounded-md capitalize ${
                    theme === t
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 pt-1">
            <input
              type="checkbox"
              checked={emailNotifications}
              onChange={(e) => setEmailNotifications(e.target.checked)}
              className="rounded border-slate-300"
            />
            Receive workflow digest notifications
          </label>

          <div className="pt-2">
            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {savingProfile ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>

        {/* Organization Settings */}
        <form
          onSubmit={handleSaveOrg}
          className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold font-display text-slate-900 dark:text-white">
              Organization Configuration
            </h2>
            <span className="text-xs font-mono text-slate-400">{org.id}</span>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Organization Name
            </label>
            <input
              type="text"
              required
              disabled={!canEditOrg}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Failure Alert Email
            </label>
            <input
              type="email"
              disabled={!canEditOrg}
              value={notificationsEmail}
              onChange={(e) => setNotificationsEmail(e.target.value)}
              placeholder="alerts@company.com"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 pt-1">
            <input
              type="checkbox"
              disabled={!canEditOrg}
              checked={alertOnFailure}
              onChange={(e) => setAlertOnFailure(e.target.checked)}
              className="rounded border-slate-300"
            />
            Notify organization contacts when a workflow run fails
          </label>

          {canEditOrg && (
            <div className="pt-2">
              <button
                type="submit"
                disabled={savingOrg}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingOrg ? 'Saving...' : 'Save Organization'}
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Upgrade-Ready Subscription Structure */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold font-display text-slate-900 dark:text-white">
              Subscription Tiers &amp; Execution Limits
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Current usage ({usage.period}): {usage.executionsCount} / {org.monthlyExecutionLimit} monthly executions
            </p>
          </div>
          {role === 'owner' && selectedPlan !== org.plan && (
            <button
              type="button"
              onClick={handleSaveOrg}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
            >
              Apply {PLAN_CATALOG[selectedPlan].label} Tier
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(['starter', 'growth', 'enterprise'] as PlanTier[]).map((tier) => {
            const spec = PLAN_CATALOG[tier];
            const isCurrent = org.plan === tier;
            const isSelected = selectedPlan === tier;
            return (
              <div
                key={tier}
                className={`rounded-xl border p-5 space-y-4 ${
                  isSelected
                    ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/20'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="space-y-1">
                  <div className="text-xs text-slate-500 dark:text-slate-400">{spec.audience}</div>
                  <div className="flex items-baseline justify-between">
                    <h3 className="text-base font-bold font-display text-slate-900 dark:text-white">
                      {spec.label}
                    </h3>
                    <span className="text-sm font-mono font-semibold text-slate-900 dark:text-white">
                      {spec.priceMonthly}
                    </span>
                  </div>
                </div>

                <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 pt-3">
                  <div className="flex justify-between">
                    <span>Monthly Executions</span>
                    <span className="font-mono tabular-nums font-medium">
                      {spec.monthlyExecutionLimit.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Gemini AI Node Calls</span>
                    <span className="font-mono tabular-nums font-medium">
                      {spec.aiNodesLimit.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Webhook Triggers</span>
                    <span className="font-mono tabular-nums font-medium">
                      {spec.webhookTriggerLimit.toLocaleString()}
                    </span>
                  </div>
                </div>

                {role === 'owner' ? (
                  <button
                    type="button"
                    onClick={() => setSelectedPlan(tier)}
                    className={`w-full py-2 px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
                      isCurrent
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                        : 'border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {isCurrent && <Check className="w-3.5 h-3.5" />}
                    {isCurrent ? 'Active Tier' : isSelected ? 'Selected (Click Apply Above)' : `Select ${spec.label}`}
                  </button>
                ) : (
                  <div className="text-xs text-slate-400 text-center">
                    {isCurrent ? 'Active Organization Plan' : 'Owner required to switch'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
