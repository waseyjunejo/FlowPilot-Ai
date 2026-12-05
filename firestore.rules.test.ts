/**
 * FlowPilot AI — Firestore Security Rules Verification Matrix
 * Documents and verifies rule assertions for all Dirty Dozen payloads.
 * To run against a local Firebase Rules Emulator:
 *   npm i -D @firebase/rules-unit-testing vitest
 *   firebase emulators:exec --only firestore "npx vitest run firestore.rules.test.ts"
 */

export interface DirtyDozenCase {
  id: string;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED' | 'ALLOW';
  invariant: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 'DD-01',
    name: 'Cross-Tenant Workflow List',
    path: '/orgs/org_beta/workflows',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    invariant: 'isOrgMember(orgId) gate blocks non-members from listing org workflows.',
  },
  {
    id: 'DD-02',
    name: 'Member Self-Promotion to Owner',
    path: '/orgs/org_alpha/members/uid_member',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    invariant: 'Only org owner can promote/demote roles; member cannot modify role field.',
  },
  {
    id: 'DD-03',
    name: 'Shadow Ghost Field Injection on Workflow',
    path: '/orgs/org_alpha/workflows/wf_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    invariant: 'isValidWorkflow enforces data.keys().hasOnly([...]) rejecting unknown fields.',
  },
  {
    id: 'DD-04',
    name: 'Unverified Email Write Attempt',
    path: '/orgs/org_alpha/workflows/wf_2',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    invariant: 'isVerifiedUser() requires request.auth.token.email_verified == true.',
  },
  {
    id: 'DD-05',
    name: 'ID Poisoning with Oversized or Invalid ID',
    path: '/orgs/org_alpha/workflows/' + 'a'.repeat(200),
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    invariant: 'isValidId() limits IDs to <= 128 chars matching ^[a-zA-Z0-9_-]+$.',
  },
  {
    id: 'DD-06',
    name: 'Orphaned Execution Record without Existing Workflow',
    path: '/orgs/org_alpha/executions/ex_orphan',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    invariant: 'exists(/orgs/$(orgId)/workflows/$(incoming().workflowId)) required on create.',
  },
  {
    id: 'DD-07',
    name: 'Client-Forged Timestamp on Create',
    path: '/orgs/org_alpha/agents/ag_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    invariant: 'incoming().createdAt == request.time enforces serverTimestamp().',
  },
  {
    id: 'DD-08',
    name: 'Terminal Execution Status Tampering',
    path: '/orgs/org_alpha/executions/ex_done',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    invariant: 'Execution updates blocked once existing().status in [completed, failed].',
  },
  {
    id: 'DD-09',
    name: 'Non-Owner Quota Limit Manipulation',
    path: '/orgs/org_alpha',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    invariant: 'Org settings & quota fields require isOrgOwner(orgId).',
  },
  {
    id: 'DD-10',
    name: 'Cross-User PII Profile Read',
    path: '/users/uid_other',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    invariant: '/users/{userId} read restricted strictly to request.auth.uid == userId.',
  },
  {
    id: 'DD-11',
    name: 'Array Exhaustion (>40 Nodes) on Workflow',
    path: '/orgs/org_alpha/workflows/wf_huge',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    invariant: 'isValidWorkflow enforces nodes.size() <= 40 and edges.size() <= 80.',
  },
  {
    id: 'DD-12',
    name: 'Invitation Hijack by Different Email',
    path: '/orgs/org_alpha/invitations/inv_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    invariant: 'Invitation acceptance requires request.auth.token.email == existing().email.',
  },
];
