import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import { Copy, MailPlus, Shield, Trash2, UserCheck, Users } from 'lucide-react';
import {
  acceptOrgInvitation,
  inviteOrgMember,
  removeOrgMember,
  revokeOrgInvitation,
  updateOrgMemberRole,
} from '../lib/orgService';
import type {
  OrganizationRecord,
  OrgInvitationRecord,
  OrgMemberRecord,
  OrgRole,
} from '../types/automation';

interface TeamViewProps {
  user: User;
  org: OrganizationRecord;
  role: OrgRole;
  members: OrgMemberRecord[];
  invitations: OrgInvitationRecord[];
  onRefresh: () => Promise<void>;
  onSwitchOrg: (orgId: string) => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const TeamView: React.FC<TeamViewProps> = ({
  user,
  org,
  role,
  members,
  invitations,
  onRefresh,
  onSwitchOrg,
  onToast,
}) => {
  const canManage = role === 'owner' || role === 'admin';
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'member'>('member');
  const [inviting, setInviting] = useState(false);

  const [joinOrgId, setJoinOrgId] = useState('');
  const [joinInviteId, setJoinInviteId] = useState('');
  const [joining, setJoining] = useState(false);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setInviting(true);
    try {
      const inv = await inviteOrgMember(user, org, inviteEmail, inviteRole);
      setInviteEmail('');
      await onRefresh();
      const link = `${window.location.origin}/?invite=${org.id}:${inv.id}`;
      void navigator.clipboard.writeText(link).catch(() => {});
      onToast('success', `Invitation created for ${inv.email}. Invite link copied to clipboard.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to create invitation.');
    } finally {
      setInviting(false);
    }
  };

  const handleJoinWithCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoining(true);
    try {
      await acceptOrgInvitation(user, joinOrgId.trim(), joinInviteId.trim());
      onToast('success', 'Invitation accepted. Switched to invited organization.');
      await onSwitchOrg(joinOrgId.trim());
      setJoinOrgId('');
      setJoinInviteId('');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to accept invitation.');
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold font-display text-slate-900 dark:text-white">
          Team &amp; Access Control
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Manage members, RBAC permissions (Owner, Admin, Member), and organization invitations for {org.name}.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-6">
          {/* Active Roster */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-500" />
                <h2 className="text-sm font-semibold font-display text-slate-900 dark:text-white">
                  Organization Members
                </h2>
              </div>
              <span className="text-xs text-slate-500 tabular-nums">{members.length} members</span>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {members.map((m) => (
                <div key={m.uid} className="px-6 py-4 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      {m.displayName} {m.uid === user.uid ? '(You)' : ''}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                      <span className="truncate">{m.email}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize font-medium text-blue-600 dark:text-blue-400">
                        {m.role}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {role === 'owner' && m.uid !== user.uid && (
                      <select
                        value={m.role}
                        onChange={async (e) => {
                          try {
                            await updateOrgMemberRole(org.id, m.uid, e.target.value as 'admin' | 'member');
                            await onRefresh();
                            onToast('success', 'Member role updated.');
                          } catch (err) {
                            onToast('error', err instanceof Error ? err.message : 'Role update failed.');
                          }
                        }}
                        className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="admin">Admin</option>
                        <option value="member">Member</option>
                      </select>
                    )}

                    {((role === 'owner' && m.uid !== user.uid) ||
                      (role === 'admin' && m.role === 'member')) && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await removeOrgMember(org.id, m.uid);
                            await onRefresh();
                            onToast('info', 'Member removed from organization.');
                          } catch (err) {
                            onToast('error', err instanceof Error ? err.message : 'Removal failed.');
                          }
                        }}
                        aria-label="Remove member"
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Pending & Past Invitations */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold font-display text-slate-900 dark:text-white">
                Invitations
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">{invitations.length} total</span>
            </div>

            {invitations.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No invitations sent yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {invitations.map((inv) => (
                  <div key={inv.id} className="px-6 py-3.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {inv.email}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 font-mono">
                        <span className="capitalize">{inv.role}</span>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{inv.status}</span>
                        <span aria-hidden="true">·</span>
                        <span>{inv.id}</span>
                      </div>
                    </div>

                    {inv.status === 'pending' && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const link = `${window.location.origin}/?invite=${org.id}:${inv.id}`;
                            void navigator.clipboard.writeText(link);
                            onToast('info', 'Invite link copied.');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                        >
                          <Copy className="w-3 h-3" />
                          Copy Link
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await revokeOrgInvitation(org.id, inv.id);
                                await onRefresh();
                                onToast('info', 'Invitation revoked.');
                              } catch (err) {
                                onToast('error', err instanceof Error ? err.message : 'Revoke failed.');
                              }
                            }}
                            className="text-xs text-red-600 dark:text-red-400 hover:underline"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-6">
          {/* Invite Teammate */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <MailPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-semibold font-display text-slate-900 dark:text-white">
                Invite Team Member
              </h2>
            </div>

            {!canManage ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Only organization owners and admins can send team invitations.
              </p>
            ) : (
              <form onSubmit={handleInvite} className="space-y-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Teammate Email
                  </label>
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="colleague@company.com"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Role
                  </label>
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'admin' | 'member')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="member">Member (Create &amp; Run Workflows)</option>
                    <option value="admin">Admin (Manage Integrations &amp; Team)</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={inviting}
                  className="w-full py-2 px-4 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
                >
                  {inviting ? 'Creating Invitation...' : 'Create Invitation Link'}
                </button>
              </form>
            )}
          </div>

          {/* Join Another Organization via Invite Code */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-sm font-semibold font-display text-slate-900 dark:text-white">
                Accept Organization Invite
              </h2>
            </div>
            <form onSubmit={handleJoinWithCode} className="space-y-3">
              <input
                type="text"
                required
                value={joinOrgId}
                onChange={(e) => setJoinOrgId(e.target.value)}
                placeholder="Organization ID (org_...)"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                type="text"
                required
                value={joinInviteId}
                onChange={(e) => setJoinInviteId(e.target.value)}
                placeholder="Invitation ID (inv_...)"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="submit"
                disabled={joining}
                className="w-full py-2 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                {joining ? 'Joining...' : 'Accept & Switch Organization'}
              </button>
            </form>
          </div>

          {/* Role Permission Matrix */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-slate-500" />
              <h3 className="text-sm font-semibold font-display text-slate-900 dark:text-white">
                Role Permissions
              </h3>
            </div>
            <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
              <li>
                <strong>Owner:</strong> Full org control, plan limits, member promotion, and deletion.
              </li>
              <li>
                <strong>Admin:</strong> Manage integrations, team invites, and all org workflows.
              </li>
              <li>
                <strong>Member:</strong> Build, edit, and execute org workflows &amp; AI agents.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
