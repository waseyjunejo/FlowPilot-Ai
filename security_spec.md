# FlowPilot AI — Firestore Security Specification

## 1. Data Invariants
1. **Strict Multi-Tenant Isolation**: Every organization document, workflow, AI agent, integration metadata record, execution log, step trace, invitation, and usage counter under `/orgs/{orgId}/...` is strictly readable and writable ONLY by verified members present in `/orgs/{orgId}/members/{request.auth.uid}`.
2. **RBAC Role Hierarchy**:
   - `owner`: Full control over organization settings, plan/limits, member role promotions/removals, workflows, agents, integrations, and executions.
   - `admin`: Can manage workflows, agents, integrations, invitations, and non-owner members; cannot delete the organization or demote the `owner`.
   - `member`: Can view all org workflows, agents, integrations, and executions, create/update/execute workflows and agents, and read team roster; cannot delete the organization, modify org billing/limits, or manage member roles/invitations.
3. **PII Isolation**: `/users/{userId}` contains user email and personal settings and is strictly limited to `request.auth.uid == userId`.
4. **No Raw Secrets in Firestore**: Integration records in `/orgs/{orgId}/integrations/{integrationId}` store only masked `secretPreview` strings (max 64 chars); actual API keys and webhook tokens live exclusively in the server-side encrypted vault.
5. **Atomicity & Immutability**: Creating an organization atomically initializes `/orgs/{orgId}`, `/orgs/{orgId}/members/{uid}`, and `/users/{uid}/memberships/{orgId}`. Immutable fields (`id`, `orgId`, `ownerId`, `createdAt`, `createdBy`) cannot be altered after creation, and `createdAt`/`updatedAt` must equal `request.time`.
6. **Terminal Execution Locking**: Completed or failed execution records cannot be retroactively mutated to alter results (`status == 'running'` transitions to `'completed'` or `'failed'` once, after which status is locked).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read/Write**: Member of `org_alpha` tries `get` or `list` on `/orgs/org_beta/workflows`. -> `PERMISSION_DENIED`.
2. **Self-Role Escalation**: `member` in `org_alpha` tries `update` on `/orgs/org_alpha/members/{ownUid}` changing `role` from `'member'` to `'owner'`. -> `PERMISSION_DENIED`.
3. **Shadow / Ghost Field Injection**: User creates a workflow with extra field `isAdminApproved: true` not in `hasOnly(...)`. -> `PERMISSION_DENIED`.
4. **Unverified Email Spoofing**: Authenticated user with `email_verified: false` tries to create a workflow or accept an invitation. -> `PERMISSION_DENIED`.
5. **ID Poisoning**: Attacker passes a 500-char or slash-containing `workflowId` (`../../admins/hacker`). -> `PERMISSION_DENIED` via `isValidId()`.
6. **Orphaned Execution Write**: Attacker tries to create `/orgs/org_alpha/executions/ex_1` referencing a non-existent `workflowId` or mismatched `orgId`. -> `PERMISSION_DENIED`.
7. **Timestamp Forgery**: Client submits `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()`. -> `PERMISSION_DENIED` (`== request.time`).
8. **Terminal Execution Tampering**: User tries to update an `ExecutionRecord` whose `status` is already `'completed'` to overwrite `outputPreview` or `status`. -> `PERMISSION_DENIED`.
9. **Member Quota Manipulation**: A `'member'` tries to update `/orgs/{orgId}` to increase `monthlyExecutionLimit` to `9999999`. -> `PERMISSION_DENIED`.
10. **PII Cross-User Read**: User A tries to `get` `/users/userB`. -> `PERMISSION_DENIED`.
11. **Array Exhaustion / Denial of Wallet**: Attacker submits a workflow with 500 nodes or a 100KB `systemPrompt` on an AI Agent. -> `PERMISSION_DENIED` (enforced `size()` bounds).
12. **Invitation Hijack**: User with email `bob@example.com` tries to accept an invitation addressed to `alice@example.com`. -> `PERMISSION_DENIED`.
