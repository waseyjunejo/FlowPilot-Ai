# FlowPilot AI — Multi-Tenant Workflow Automation SaaS

FlowPilot AI is a full-stack, multi-tenant workflow automation platform built with React, TypeScript, Tailwind CSS, React Flow, Node.js/Express, Firebase Authentication, Cloud Firestore, and the Gemini API (`@google/genai`).

## Architecture Overview

- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 (`@xyflow/react` visual builder, dual Light/Dark mode, dark navy sidebar).
- **Backend Server (`server.ts`)**: Express server hosting the server-side workflow execution engine (`server/engine.ts`), Gemini AI adapter (`server/gemini.ts`), and AES-256-GCM encrypted secret vault (`server/vault.ts`).
- **Database & Auth**: Firebase Authentication (Google Sign-In + Email/Password) and Cloud Firestore (`firebase-applet-config.json`).
- **Tenant Isolation**:
  - Every organization stores data strictly under `/orgs/{orgId}/...` and verifies membership via `/orgs/{orgId}/members/{uid}`.
  - Backend endpoints verify caller Firebase ID tokens (`firebase-admin/auth`) and confirm active organization membership directly against Firestore security rules.
  - Integration credentials and webhook secrets never leave the server after configuration.

## Environment Variables

Configure secrets via your host's environment/Secrets panel (see `.env.example`):

| Variable | Required | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes | Server-side Gemini API key used by `@google/genai` for AI Generate, Summarize, Classify, and Agent Sandbox tasks. |
| `APP_URL` | Yes | Public URL where the application is hosted (used for webhook documentation and callbacks). |
| `FLOWPILOT_VAULT_SECRET` | Optional | 32+ character key for encrypting server-side integration secrets in `.flowpilot-data/vault.json`. Auto-generated locally if omitted. |

## Firebase Setup & Database Structure

Client configuration lives in `firebase-applet-config.json`. Schema definitions are documented in `firebase-blueprint.json` and enforced by `firestore.rules`:

- `/users/{userId}` — Private user profile & preferences (strictly owner-only).
- `/users/{userId}/memberships/{orgId}` — Index of organizations the user belongs to.
- `/orgs/{orgId}` — Organization root document, plan tier, and monthly execution limits.
- `/orgs/{orgId}/members/{memberId}` — Role assignments (`owner`, `admin`, `member`).
- `/orgs/{orgId}/invitations/{inviteId}` — Pending/accepted/revoked email invitations.
- `/orgs/{orgId}/workflows/{workflowId}` — React Flow node graphs, edges, trigger mode, and status.
- `/orgs/{orgId}/agents/{agentId}` — Reusable Gemini AI system instructions and model profiles.
- `/orgs/{orgId}/integrations/{integrationId}` — Non-secret adapter metadata & masked previews.
- `/orgs/{orgId}/executions/{executionId}` — Execution summary logs (`status`, `durationMs`, `aiTokensUsed`).
- `/orgs/{orgId}/executions/{executionId}/steps/{stepId}` — Step-by-step execution trace logs.
- `/orgs/{orgId}/usage/{periodId}` — Monthly quota counters (`YYYY-MM`).

## Security Rules & Verification

- Rules are defined in `firestore.rules` and linted with `@firebase/eslint-plugin-security-rules`:
  ```bash
  npm run lint:rules
  ```
- Adversarial payload assertions are documented in `security_spec.md` and `firestore.rules.test.ts`.
- Note: Email/Password sign-in requires enabling the Email/Password provider in Firebase Console &rarr; Authentication &rarr; Sign-in method. Google Sign-In works immediately out of the box.

## Local Development & Deployment

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Start development server (port 3000)**:
   ```bash
   npm run dev
   ```
3. **Typecheck & production build**:
   ```bash
   npm run lint && npm run build
   ```
4. **Run production server**:
   ```bash
   NODE_ENV=production npm start
   ```

## Quick Demo Onboarding

1. Click **Continue with Google** on the sign-in screen.
2. FlowPilot AI automatically provisions your isolated organization workspace (`owner` role) and seeds 3 runnable workflows clearly marked **Example** plus 3 reusable Gemini AI Agents.
3. Open **Workflow Builder**, inspect or drag nodes, click **Run Workflow**, and inspect live step-by-step execution logs.
4. For authenticated incoming webhooks, click **Webhook** in the builder toolbar, generate a token, set the workflow to **Active**, and click **Send Live Test Event**.
