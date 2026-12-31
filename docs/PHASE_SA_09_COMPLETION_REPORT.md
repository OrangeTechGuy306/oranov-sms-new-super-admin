# Phase SA-09 — Completion Report

**Project:** Joey SaaS School Management System  
**Phase:** SA-09 — Support Desk & Time-Bound Support Access Grants Integration  
**Priority:** P1  
**Execution Mode:** Controlled Super Admin Frontend Integration  
**Date:** 2026-12-30  
**Primary (Modified) Repository:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Strictly Read-Only Repositories:** `backend/`, `frontend/`  

---

## 1. Phase Status

- **Completion Status:** `PHASE_SA_09_COMPLETE_WITH_DOCUMENTED_LIMITATIONS`
- All backend-supported support ticket, message/internal-note, SLA policy, time-bound support access grant, grant revocation/expiry/audit, and `inspectTenantViaTicketGrant` workflows are integrated, unit-tested, built cleanly, and verified live against an isolated backend and headless Google Chrome.
- Confirmed backend defects and unsupported capabilities are disclosed honestly under `TD-SA09-001` through `TD-SA09-008` alongside carried-forward `TD-SA03-001` through `TD-SA08-005` (none silently modified in `backend/`).
- All previous phases (SA-01 through SA-08), Phase 87V read-only billing exceptions, SA-05 `lib/iam/canonicalCatalog.ts`, and `platformApiClient` remain intact.
- Execution stops at Phase SA-09. Phase SA-10 has **not** been started.

---

## 2. Scope Completed

- **Pre-Implementation Audit:** Saved [PHASE_SA_09_PRE_IMPLEMENTATION_AUDIT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_SA_09_PRE_IMPLEMENTATION_AUDIT.md) establishing exact backend contracts, RBAC permissions, access-grant controls, OpenAPI parity gaps, and `TD-SA09-001..008`.
- **Scope A — Support Desk Workspace (`/support`):** Replaced fixture-only `SupportDeskGovernancePage` in API/production mode with live [SupportDeskLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/support/SupportDeskLiveView.tsx) wrapped in `<Suspense>`, supporting `?ticket=`, `?tenantId=`, `?organizationId=`, `?status=`, and `?tab=`. Server pagination/filtering (`page`, `limit`, `status`, `tenantId`) with zero fabricated totals; client-side search, priority, category, assignee, date-range, and informational SLA filters explicitly labeled `"Loaded Page Only"`.
- **Scope B — Ticket Lifecycle & Management:** Integrated live creation (`POST /support/tickets`) and updates (`PATCH /support/tickets/:id`) for status (7 values), priority (5 values), assignee, escalation target, and grant linking inside [SupportTicketDetailModal.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/support/SupportTicketDetailModal.tsx) with confirmations, rationales for consequential actions, synchronous `useRef` submit locks, zero optimistic state changes, and authoritative reload after mutation. `category`/`severity` remain read-only after creation (not in backend update schema).
- **Scope C — Replies & Internal Notes:** Integrated `POST /support/tickets/:id/messages` with strictly separated Public Reply (`TENANT_VISIBLE`) and Internal Note (`INTERNAL_NOTE`) feeds and composers, enforcing `support.internal_notes.manage` on internal notes and explicitly disclosing zero outbound email/SMS dispatch.
- **Scope D — SLA Policies & Visibility:** Integrated `GET /support/sla-policies` and `platform.settings.update`-gated `PUT /support/sla-policies`. Ticket SLA due dates display authoritatively; browser-clock comparisons are strictly labeled `"Informational"` with zero fabricated backend breach states.
- **Scope E — Time-Bound Support Access Grants & Tenant Inspection:** Integrated `/api/platform/v1/rbac/support-access` (list, request with forced `requiresApproval: true`, dual-control approve, reject, revoke), narrowly scoped `SUPPORT_ACCESS_*` audit history (`GET /rbac/audit-logs`), optional RBAC role inspection (`GET /rbac/tenants/:tenantId/support-inspect`), and `GET /support/tickets/:id/inspect` (`inspectTenantViaTicketGrant`) with an explicit valid `?permission=` parameter (mitigating `TD-SA09-001`), sensitive-permission warnings, high-visibility active inspection context banner, `TD-SA09-002` grant-binding check, honest single-shot snapshot clearing, and revoke shortcut.
- **Scope F — Support Operations Queue Integration:** Preserved SA-02/SA-08 `PlatformOperationsQueues.tsx` read-only `unresolved_support_cases` queue (`Open Ticket Desk` → `/support?ticket=<id>`) and added a safe `Tenant Cases` deep-link (`/support?tenantId=<tenantId>`) inside its detail modal.
- **Unavailable Modules:** Honestly disclosed Customer Success Accounts/Health, CS Follow-Up Tasks, Knowledge Base, and CSAT Review Queue as unavailable in API mode (zero fixture fallback).

---

## 3. Pre-Implementation Audit Findings

- Backend support ticket APIs live under `/api/platform/v1/support/*`, while time-bound support access grants live under `/api/platform/v1/rbac/support-access`.
- **`TD-SA09-001` (High):** `platform.controller.ts:1458` defaults omitted `?permission=` on `GET /support/tickets/:id/inspect` to unregistered `"organizations.view"` (registered tenant key in `TENANT_PERMISSION_BY_KEY` is singular `"organization.view"`), causing `403 SUPPORT_ACCESS_REQUIRED` whenever omitted (confirmed live in verification Check 8).
- **`TD-SA09-002` (High):** `inspectTenantUnderTicketGrant` (`platform-support.repository.ts:624`) matches any active grant for `(actor.userId, ticket.tenantId)` covering `requiredPermission` + `campusId`, without checking `grant.ticketReference === ticket.ticketNumber` or `grant.id === ticket.supportAccessGrantId`.
- `GET /support/tickets` omits `meta.total`, ignores `search`, and does not forward `priority` from HTTP query params; `updateSupportTicketSchema` does not allow editing `category`/`severity`/`subject`/`description`.
- `rejectOrRevokeSupportAccessGrant` lacks a current-status guard on backend (`TD-SA09-004`).
- `inspectTenantViaTicketGrant` is a stateless single-shot audited read (no server session established, no exit endpoint).

---

## 4. Repository Boundaries

- **Authorised repository (modified):** `/Users/mac/Documents/projects/react/sms/dashboard`
- **Strictly read-only repositories (untouched):**
  - `/Users/mac/Documents/projects/react/sms/backend`
  - `/Users/mac/Documents/projects/react/sms/frontend`
- Pre-existing background services preserved untouched:
  - Backend listener: `node` PID `40469` on `*:4000`
  - Dashboard dev server: `node` PID `49254` on `*:3001`

---

## 5. Git Branch & HEAD Information

| Repository | Branch | HEAD Commit | Policy |
| --- | --- | --- | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | Authorised |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | **READ-ONLY** |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | **READ-ONLY** |

---

## 6. Before / After Working-Tree Status

| Repository | Before SA-09 (Mod Tracked / Untracked `-uall` / collapsed) | After SA-09 (Mod Tracked / Untracked `-uall` / collapsed) | Notes |
| --- | ---: | ---: | --- |
| `dashboard` | `74` / `63` / `54` | `75` / `71` / `62` | `+1` newly modified tracked file (`app/support/page.tsx`; `PlatformOperationsQueues.tsx` was already modified in SA-02/SA-08); `+8` new files created by SA-09 (incl. this report). |
| `backend` | `19` / `35` / `35` | `19` / `35` / `35` | **Unchanged** |
| `frontend` | `0` / `0` / `0` | `0` / `0` / `0` | **Clean / Unchanged** |

---

## 7. Modified Files (`dashboard/` Only — 2)

1. [app/support/page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/support/page.tsx) — Renders `<Suspense><SupportDeskLiveView /></Suspense>` in API/production mode; hard-gates legacy mock workspace behind `process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`. *(Newly modified tracked file.)*
2. [components/operations/PlatformOperationsQueues.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/operations/PlatformOperationsQueues.tsx) — Added safe `Tenant Cases` deep-link (`/support?tenantId=<organizationId>`) inside the read-only detail modal for `unresolved_support_cases`. *(Previously modified in SA-02/SA-08.)*

---

## 8. Created Files (`dashboard/` Only — 8)

1. [docs/PHASE_SA_09_PRE_IMPLEMENTATION_AUDIT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_SA_09_PRE_IMPLEMENTATION_AUDIT.md)
2. [docs/PHASE_SA_09_COMPLETION_REPORT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_SA_09_COMPLETION_REPORT.md) *(this report)*
3. [lib/support/supportManagement.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/support/supportManagement.ts)
4. [lib/api/platformSupportApi.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platformSupportApi.ts)
5. [components/support/SupportErrorBanner.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/support/SupportErrorBanner.tsx)
6. [components/support/SupportTicketDetailModal.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/support/SupportTicketDetailModal.tsx)
7. [components/support/SupportDeskLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/support/SupportDeskLiveView.tsx)
8. [tests/platform-sa09-support.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/platform-sa09-support.test.ts)

---

## 9. Deleted Files

None.

---

## 10. Exact Backend Endpoints & HTTP Methods Integrated (`/api/platform/v1`)

All requests flow exclusively through shared `platformApiClient` (`retries: 0`, `retryOnAuthRefresh: false`, `suppressForbiddenHandler: true` on all mutations and inspections).

| Method | Path | Permission | Client Method |
| --- | --- | --- | --- |
| `GET` | `/support/tickets` | `support.tickets.read` | `platformSupportApi.listTickets` |
| `POST` | `/support/tickets` | `support.tickets.manage` | `platformSupportApi.createTicket` |
| `GET` | `/support/tickets/:id` | `support.tickets.read` | `platformSupportApi.getTicketDetail` |
| `PATCH` | `/support/tickets/:id` | `support.tickets.manage` | `platformSupportApi.updateTicket` |
| `POST` | `/support/tickets/:id/messages` | `support.tickets.manage` (+ `support.internal_notes.manage` for `INTERNAL_NOTE`) | `platformSupportApi.addTicketMessage` |
| `GET` | `/support/sla-policies` | `support.tickets.read` | `platformSupportApi.listSlaPolicies` |
| `PUT` | `/support/sla-policies` | `platform.settings.update` | `platformSupportApi.upsertSlaPolicy` |
| `GET` | `/support/tickets/:id/inspect` | `support.tenant_access.use` + active grant | `platformSupportApi.inspectTenantViaTicketGrant` |
| `GET` | `/rbac/support-access` | Any of `support.tickets.read`, `support.tenant_access.request`, `support.tenant_access.approve`, `audit.logs.read` | `platformSupportApi.listSupportAccessGrants` |
| `POST` | `/rbac/support-access` | `support.tenant_access.request` | `platformSupportApi.requestSupportAccessGrant` |
| `POST` | `/rbac/support-access/:grantId/approve` | `support.tenant_access.approve` (dual control) | `platformSupportApi.approveSupportAccessGrant` |
| `POST` | `/rbac/support-access/:grantId/reject` | `support.tenant_access.approve` | `platformSupportApi.rejectSupportAccessGrant` |
| `POST` | `/rbac/support-access/:grantId/revoke` | Any of `support.tenant_access.approve`, `audit.governance.manage` | `platformSupportApi.revokeSupportAccessGrant` |
| `GET` | `/rbac/tenants/:tenantId/support-inspect` | `support.tenant_access.use` + active grant (`roles.view`) | `platformSupportApi.inspectTenantViaSupportGrant` |
| `GET` | `/rbac/audit-logs` *(narrowly scoped to `SUPPORT_ACCESS_*`)* | `audit.logs.read` | `platformSupportApi.listSupportAccessAuditLogs` |
| `GET` | `/rbac/permissions` *(`pool=TENANT` optional picker)* | `iam.permissions.view` | `platformSupportApi.listTenantPermissionCatalog` |

---

## 11. Exact Permission Requirements

`dashboard/lib/iam/canonicalCatalog.ts` was **not** modified. All required permissions (`support.tickets.read`, `support.tickets.manage`, `support.tickets.escalate`, `support.internal_notes.manage`, `support.tenant_access.request`, `support.tenant_access.approve`, `support.tenant_access.use`, `audit.governance.manage`, `platform.settings.update`, `audit.logs.read`, `iam.permissions.view`, `organizations.read`, `iam.users.read`) are verified active in both frontend and backend registries. UI fails closed when permissions are missing and never substitutes generic role-name checks for endpoint permissions.

---

## 12. Request & Response Contract Details

- **Strict request validation:** Zod `.strict()` on every request schema; rejects unsupported `priority`/`search` on `GET /support/tickets`, rejects unsupported `category`/`severity` on `PATCH /support/tickets/:id`, rejects wildcards (`*`) and unregistered `"organizations.view"` on grants/inspection, enforces `resolutionMinutes >= firstResponseMinutes` on SLA updates, and enforces `CAMPUS` ↔ `campusId` exclusivity and duration `5..1440`.
- **Response stripping & redaction:** All responses parsed with `.strip()` (dropping unexpected fields such as `passwordHash`). Event details and ticket metadata pass through `extractSafeSupportDetailEntries`, masking sensitive keys with `[REDACTED]`.

---

## 13. Ticket Lifecycle Behaviour

- Supports backend statuses (`OPEN`, `IN_PROGRESS`, `WAITING_ON_TENANT`, `ESCALATED`, `RESOLVED`, `CLOSED`, `REOPENED`), priorities (`LOW`, `MEDIUM`, `HIGH`, `URGENT`, `CRITICAL`), assignee/escalation updates, and grant linking.
- Consequential actions (`ESCALATED`, `RESOLVED`, `CLOSED`, `REOPENED`, reassignment, escalation, grant-link changes) require >= 3-char rationale and explicit confirmation checkbox.
- UI gates escalation actions on `support.tickets.escalate` (tighter least-privilege safeguard; backend checks only `support.tickets.manage` — `TD-SA09-005`).
- Backend enforces no transition state machine or optimistic concurrency (`If-Match`) lock (`TD-SA09-005`); UI reloads authoritative ticket details after every mutation.

---

## 14. Reply & Internal-Note Behaviour

- Public replies (`TENANT_VISIBLE`) and internal notes (`INTERNAL_NOTE`) use strictly separated feeds, badges, and composers.
- Public replies set `firstRespondedAt` and auto-transition `OPEN` → `WAITING_ON_TENANT` on backend.
- Internal notes require both `support.tickets.manage` and `support.internal_notes.manage`, never modify `firstRespondedAt` or status, and never leak to tenant APIs.
- Zero outbound email/SMS dispatch occurs; UI states this explicitly (`SUPPORT_NO_EMAIL_DISPATCH_NOTICE`).

---

## 15. SLA Functionality & Limitations

- Displays all 5 priority-keyed rows from `GET /support/sla-policies`; editing requires `platform.settings.update`.
- Ticket SLA due dates (`firstResponseDueAt`, `firstRespondedAt`, `resolutionDueAt`, `resolvedAt`, `closedAt`) render authoritatively with browser-clock comparisons clearly tagged `"Informational"` (no fabricated authoritative breach state).
- Limitations documented in `TD-SA09-006`: no business-hours calendar, no pause/resume endpoints, `isActive: false` ignored during ticket creation, `escalationAfterMinutes` evaluated only in control-plane sweeps (SA-12).

---

## 16. Support Access-Grant Lifecycle

- Request form requires ticket reference, target tenant, target support operator, `TENANT`/`CAMPUS` scope, explicit verified tenant permissions (no wildcards), duration (`5..1440` min), business justification (5–500 chars), confirmation, and hardcodes `requiresApproval: true` (no silent single-actor auto-activation).
- Dual-control approval enforced both in UI advisory state and authoritatively on backend (`approvedBy !== supportUserId && approvedBy !== requestedBy`).
- Reject limited to `REQUESTED`; Revoke offered on `ACTIVE`/`APPROVED` (even if client clock shows past expiry, preserving server-authoritative revocation).
- Audit history panel queries `GET /rbac/audit-logs` scoped strictly to `SUPPORT_ACCESS_*` actions (client-side grant UUID filter explicitly disclosed — `TD-SA09-007`).

---

## 17. `inspectTenantViaTicketGrant` Implementation & Security Evidence

- UI always sends an explicit registered tenant permission key (default `"organization.view"`, never omitting `?permission=`) to bypass backend default defect `TD-SA09-001`.
- Sensitive-domain prefixes (`health.`, `safeguarding.`, `hr.payroll.`, `finance.`, `communication.moderation.`, `privacy.dsar.`) display explicit warning banners and require grant-level authorization.
- Live backend verification confirmed:
  - Missing grant → `403 SUPPORT_ACCESS_REQUIRED`.
  - Unapproved (`REQUESTED`) grant → `403 SUPPORT_ACCESS_REQUIRED`.
  - Omitted `?permission=` → `403` (confirms `TD-SA09-001`).
  - Explicit `?permission=organization.view` with active grant → `200`, scoped tenant + subscription summary returned, `useCount` incremented, `SUPPORT_ACCESS_USED` audit entry written.
  - Cross-tenant ticket (`Beta School` ticket under `Alpha Academy` grant) → `403 SUPPORT_ACCESS_REQUIRED`.
  - Ungranted sensitive permission (`health.view`) → `403`.
- Displays a prominent Active Inspection Context Banner with tenant, ticket ref, grant ID, scope, expiry, and `Clear Snapshot` button honestly disclosing stateless single-shot read semantics (plus `Revoke Grant` shortcut when permitted).

---

## 18. Grant Expiry & Revocation Verification

- Revocation by `compliance_auditor` (`audit.governance.manage`) returned `200 REVOKED`; subsequent `inspectTenantViaTicketGrant` returned `403 SUPPORT_ACCESS_REQUIRED`.
- Expiry test shifted `starts_at` (`-30m`) and `expires_at` (`-2m`) in ephemeral DB `sms_sa09_e2e_tmp` (respecting `chk_psag_time_bound`); subsequent `inspectTenantViaTicketGrant` returned `403 SUPPORT_ACCESS_REQUIRED` and lazily flipped the DB row to `EXPIRED`.
- Zero client-side timers (`setInterval`/`setTimeout`) are used as access-grant security enforcement.

---

## 19. RBAC & Separation-of-Duties Behaviour

- Verified live: `operations_manager` (`approve` without `use`) approved grant (`200`) and was denied inspection (`403`); `support_lead` (`request`/`use` without `approve`) was denied self-approval (`403`) and SLA edits (`403`); `readonly_auditor` could read tickets/SLA/grants (`200`) and was denied all mutations (`403`); `compliance_auditor` revoked active grant (`200`) via `audit.governance.manage`.

---

## 20. Fixture Isolation Evidence

- `app/support/page.tsx` gates `SupportDeskMockWorkspace` strictly behind `process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`.
- Automated hygiene test in [platform-sa09-support.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/platform-sa09-support.test.ts) verified zero `usePlatformStore`, `localStorage`, `sessionStorage`, direct global HTTP calls, `INITIAL_SUPPORT_*`, `INITIAL_SLA_*`, `setInterval`, `setTimeout`, or `dangerouslySetInnerHTML` across all SA-09 modules.
- Live Chrome verified injected HTTP `500` on `/api/platform/v1/support/tickets` renders `HTTP 500` error banner with zero `TCK-1001` fixture fallback.

---

## 21. Security & Privacy Evidence

- Missing and invalid `X-CSRF-Token` headers rejected with `403` on ticket creation.
- Wildcard `["*"]` rejected (`422` Zod schema); unregistered `"organizations.view"` rejected (`403` service registry).
- Live Chrome verified `localStorage` length = `0` and `sessionStorage` length = `0` (zero tokens/secrets/tickets stored).
- Pure escaped React text rendering (zero HTML injection); `sanitizeSupportText` strips control chars; `extractSafeSupportDetailEntries` redacts sensitive keys.

---

## 22. New SA-09 Technical Debt (Read-Only Backend — Not Modified)

| ID | Backend Location | Observed Behaviour | Expected Behaviour | Severity | Impact | Blocks? | Recommended Remediation |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `TD-SA09-001` | `platform.controller.ts:1458` | Omitted `?permission=` defaults to unregistered `"organizations.view"`. | Default to registered `"organization.view"`. | High | Bare `/inspect` calls fail `403`. | No (UI always passes explicit key) | Change default to `"organization.view"` and validate against `TENANT_PERMISSION_BY_KEY`. |
| `TD-SA09-002` | `platform-support.repository.ts:624` | `inspectTenantUnderTicketGrant` accepts any active grant for `(actor, tenant)` without binding to ticket ref / `supportAccessGrantId`. | Verify grant matches ticket's reference or linked grant ID. | High | Different active grant for same tenant can be consumed. | No (UI flags mismatch) | Enforce `grant.ticketReference === ticket.ticketNumber` or `grant.id === ticket.supportAccessGrantId`. |
| `TD-SA09-003` | `platform.controller.ts:1404` | `GET /support/tickets` uses `paginationQuerySchema`: no `priority` forwarding, `search` ignored, no `meta.total`, no sort/category/assignee/date filters. | Full server filtering, sorting, and `buildPaginationMeta()`. | Medium | Extra filters apply to loaded page only; no total count. | No | Add strict support ticket query schema + pagination `meta`. |
| `TD-SA09-004` | `rbac.repository.ts:3924` & `rbac.controller.ts:583` | `rejectOrRevokeSupportAccessGrant` lacks current-status guard; `GET /rbac/support-access` caps at 100 with no pagination or UUID query validation. | Guard terminal states (`REJECTED`/`REVOKED`/`EXPIRED`) and add validated pagination. | Medium | Terminal rows could be rewritten via direct API; >100 grants truncated. | No (UI gates status transitions) | Add `FOR UPDATE` + status checks and strict query schema with `meta`. |
| `TD-SA09-005` | `platform-support.repository.ts` (`updateTicketPlatform`, `addTicketMessagePlatform`) | Missing status transition matrix, `support.tickets.escalate` check, `Idempotency-Key`, `If-Match`, `FOR UPDATE`, `category`/`severity` updates, and grant-tenant validation. | Enforce lifecycle guards, escalation permission, concurrency, and grant ownership check. | Medium | Concurrent writes can overwrite; escalation RBAC enforced UI-side only. | No | Add transition matrix, `support.tickets.escalate` check, row lock/versioning, and tenant grant check. |
| `TD-SA09-006` | `platform-support.repository.ts` (`createTicketPlatform`, `upsertSlaPolicy`) | Ignores `sla.isActive`; missing `resolutionMinutes >= firstResponseMinutes` check; no business-hours/pause-resume; no authoritative ticket SLA breach field. | Respect `isActive`, validate ordering, and supply authoritative SLA state. | Low/Medium | Client clock cues are strictly informational. | No | Validate ordering, honor `isActive`, and compute authoritative SLA status server-side. |
| `TD-SA09-007` | `platform-support.repository.ts`, `rbac.repository.ts` | Zero outbound email/outbox dispatch on replies; `GET /rbac/audit-logs` lacks `targetSupportGrantId`/`targetTenantId` filters; zero APIs for CS accounts/tasks/KB/admin CSAT; detail omits joined actor/org names. | Outbox notification tracking, grant-filtered audit query, optional CS APIs, safe display joins. | Low/Medium | Honest UI disclosures & Unavailable Modules tab. | No | Add outbox integration, grant/tenant audit filters, and safe actor display projections. |
| `TD-SA09-008` | `platform.openapi.ts`, `docs/openapi.ts`, `platform.controller.ts:1458` | `/support/tickets/:id/inspect` omitted from OpenAPI; `/rbac/support-access` OpenAPI omits query/approve body schemas; `campusId` not UUID-validated in controller. | Complete OpenAPI parity and UUID validation on `campusId`. | Low | Minor spec drift. | No | Register complete schemas in OpenAPI and validate `campusId` via Zod. |

---

## 23. Carried-Forward Technical Debt (Read-Only Backend — Unchanged)

- **SA-03:** `TD-SA03-001` through `TD-SA03-003`.
- **SA-04:** `TD-SA04-001` through `TD-SA04-007`.
- **SA-05:** `TD-SA05-001` through `TD-SA05-008` *(incl. `TD-SA05-003`: break-glass remains governance-only, distinct from support access grants)*.
- **SA-06:** `TD-SA06-001` through `TD-SA06-005`.
- **SA-07:** `TD-SA07-001` through `TD-SA07-006`.
- **SA-08:** `TD-SA08-001` through `TD-SA08-005`.

---

## 24. Verification Commands & Results

| Check | Exact Command | Exit Code | Result |
| --- | --- | ---: | --- |
| TypeScript | `cd dashboard && npx tsc --noEmit` | `0` | **Passed** — `0` errors |
| Targeted ESLint (8 SA-09 files) | `cd dashboard && npx eslint lib/support/supportManagement.ts lib/api/platformSupportApi.ts components/support/SupportErrorBanner.tsx components/support/SupportTicketDetailModal.tsx components/support/SupportDeskLiveView.tsx components/operations/PlatformOperationsQueues.tsx app/support/page.tsx tests/platform-sa09-support.test.ts` | `0` | **Passed** — `0` errors, `0` warnings |
| Full repo ESLint | `cd dashboard && npm run lint` | `0` | **Passed** — `0` errors, `450` pre-existing warnings *(down from `454`)* |
| Full unit & integration suite | `cd dashboard && npm test` | `0` | **Passed** — **865 / 865** (`250` suites, `0` fail, `0` cancelled, `0` skipped, `0` todo, `11.06s`) |
| Production build | `cd dashboard && npm run build` | `0` | **Passed** — `47` routes (`4` dynamic `◐` routes preserved) |
| Pre-existing `dashboard/e2e/` specs | Not executed | N/A | **Skipped** — require external Phase 85F/86 control server (`E2E_CONTROL_URL` / `E2E_CONTROL_TOKEN`) |

Regressions preserved passing in `npm test`: SA-01 through SA-08 suites, `tests/billing-operations-monitoring.test.ts` (Phase 87V read-only), `tests/support-desk-governance.test.ts`, and `tests/p06PlatformOperationsSupportAudit.test.ts`.

---

## 25. Live Browser & Backend Verification Results

Executed via `cd backend && npx tsx /Users/mac/.gemini/antigravity/brain/cf9291d0-db88-492a-8042-fa0c83b54c3b/scratch/run-sa09-live-verification.ts` against ephemeral PostgreSQL `sms_sa09_e2e_tmp`, Redis DB `10` (`sms_sa09_e2e:`), backend `:4095` (`NODE_ENV=development APP_ENV=development`, gateways blank, workers disabled), Next.js production server `:3096`, proxy `:3095`, and headless Google Chrome:

- **CHECK 1 PASSED:** Ephemeral DB `sms_sa09_e2e_tmp` migrated.
- **CHECK 2 PASSED:** Isolated backend (`:4095`), Next prod (`:3096`), proxy (`:3095`) ready.
- **CHECK 3 PASSED:** Unauthenticated `/support` redirects to `/login`.
- **CHECK 4 PASSED:** `platform_owner` authenticated with password change + TOTP MFA enrollment.
- **CHECK 5 PASSED:** Created 2 isolated orgs (`SA09 Alpha Academy`, `SA09 Beta School`) and 4 role-isolated operators (`support_lead`, `operations_manager`, `compliance_auditor`, `readonly_auditor`).
- **CHECK 6 PASSED:** Missing and invalid `X-CSRF-Token` rejected with `403`.
- **CHECK 7 PASSED:** Ticket CRUD, public reply (`OPEN` → `WAITING_ON_TENANT`, `firstRespondedAt` set), internal note, lifecycle update (`IN_PROGRESS`), SLA read/edit RBAC (`support_lead` `403`, `platform_owner` `200`), and `readonly_auditor` denials (`403`).
- **CHECK 8 PASSED:** Missing grant `403`, wildcard `422`, unregistered `"organizations.view"` `403`, dual-control request/approve/self-approve `403`, SoD (`operations_manager` inspect `403`), `TD-SA09-001` omitted-param `403`, explicit `?permission=organization.view` `200`, cross-tenant `Beta School` `403`, sensitive ungranted `health.view` `403`, `compliance_auditor` revoke `200` + post-revoke `403`, expiry lazy flip to `EXPIRED` + `403`, and `SUPPORT_ACCESS_USED` audit entry confirmed.
- **CHECK 9 (Chrome UI assertions) PASSED:** Live `/support` workspace (`Live Backend Connected`, zero mock/fixture text), ticket detail modal (`TENANT VISIBLE` vs `INTERNAL ONLY`, informational SLA cue, `Run Audited Inspection` → Active Inspection Context Banner → `Clear Snapshot`), Grants tab (`ACTIVE`/`REVOKED`/`EXPIRED` rendered table badges), SLA tab (`CRITICAL`, read-only gating), Unavailable Modules tab, `/` `Unresolved Support` queue `Tenant Cases` (`/support?tenantId=...`) deep-link, empty `localStorage`/`sessionStorage` (`0`/`0`), and injected HTTP `500` error banner with zero fixture fallback.
- **Exit-code disclosure:** The final script assertion (`consoleErrors.length === 0`) returned exit code `1` solely due to the **1 expected pre-login** `Failed to load resource: the server responded with a status of 401 (Unauthorized)` emitted during the initial unauthenticated `/login` session probe (`/api/platform/v1/auth/me`). Zero JS runtime errors, zero page errors, and zero unexpected `403`/`500` errors occurred.

---

## 26. Database, Redis & Service Cleanup Evidence

```text
CLEANUP: TMP_DB_EXISTS=0
SMS_DEV_BEFORE={"organizations":0,"platform_users":1,"support_tickets":0,"support_messages":0,"support_events":0,"support_sla_policies":5,"support_access_grants":0,"exceptions":0}
SMS_DEV_AFTER={"organizations":0,"platform_users":1,"support_tickets":0,"support_messages":0,"support_events":0,"support_sla_policies":5,"support_access_grants":0,"exceptions":0}
SMS_DEV_UNCHANGED=true
REDIS_DB0_BEFORE=1 REDIS_DB0_AFTER=1 REDIS_DB0_SA09_KEYS=0
```

Pre-existing listeners confirmed intact afterward: `node` PID `40469` on `*:4000`, `node` PID `49254` on `*:3001`. Ephemeral ports `3095`, `3096`, `4095` released.

---

## 27. Unsupported Capabilities

- Server-side search, priority, category, assignee, date-range, SLA filtering, sorting, and `meta.total` pagination on `GET /support/tickets`.
- Post-creation editing of ticket `category`, `severity`, `subject`, or `description`.
- Backend-enforced ticket status transition matrix, `If-Match` optimistic locking, and `Idempotency-Key` on ticket/message/grant creates & updates.
- Outbound email/SMS/push notifications on public replies.
- SLA business-hours configuration, pause/resume endpoints, and authoritative computed ticket breach status.
- Persistent server-side tenant inspection session with explicit end-session API.
- Customer Success Accounts/Health, Follow-Up Tasks (`csTasks`), Knowledge Base, and platform-admin CSAT review/survey endpoints.
- Grant-ID / tenant-ID filtered `GET /rbac/audit-logs` and paginated `GET /rbac/support-access`.

---

## 28. Updated SA-00 Gap Register

| Gap ID | Status | Evidence |
| --- | --- | --- |
| `SA-GAP-009` | **PARTIALLY CLOSED** *(`/support` integrated)* | `6` fixture-only pages remain for SA-10–SA-12: `/audit-logs`, `/communications`, `/data-governance`, `/integrations`, `/settings`, `/system-health`. |
| `SA-GAP-010` | **PARTIALLY CLOSED** *(SA-09 support tickets, replies/notes, SLA & support access grants integrated)* | Audit logs, notices/settings/integrations, monitoring/privacy/Zero-PII remain for SA-10–SA-12. |
| `SA-GAP-016` | **PARTIALLY CLOSED** | Added `tests/platform-sa09-support.test.ts` (suite now `865 / 865`) and verified all 9 live backend + Chrome checks against isolated infrastructure. |

---

## 29. Recommended Next Phase

**Phase SA-10 — Audit Logs Integration** (`/audit-logs`).

**Stopped at Phase SA-09. Phase SA-10 has not been started.**
