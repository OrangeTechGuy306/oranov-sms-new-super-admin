# Phase SA-09 — Pre-Implementation Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-09 — Support Desk & Time-Bound Support Access Grants Integration  
**Date:** 2026-12-30  
**Authorised Repository:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Strictly Read-Only Repositories:** `backend/`, `frontend/`  

---

## Baseline Git, Services & Database Snapshot

| Repository | Branch | HEAD Commit | Modified Tracked | Untracked (`-uall` / collapsed) | Policy |
| --- | --- | --- | ---: | ---: | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `74` | `63` / `54` | Authorised |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `19` | `35` / `35` | **READ-ONLY** |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `0` | `0` / `0` | **READ-ONLY** |

- **Pre-existing active listeners preserved untouched:** `node` PID `40469` on `*:4000`, `node` PID `49254` on `*:3001`.
- **Read-only `sms_dev` baseline counts:**
  ```json
  {"organizations":0,"platform_users":1,"support_tickets":0,"support_messages":0,"support_events":0,"support_sla_policies":5,"support_access_grants":0,"exceptions":0}
  ```
- **Redis DB `0` baseline:** `3098` keys (untouched; live verification will use an isolated Redis DB index + prefix).

---

## 1. Existing Support Dashboard Routes, Components & Fixture Dependencies

| Route / File | Current Data Source | Current Mode | SA-09 Plan |
| --- | --- | --- | --- |
| `/support` (`app/support/page.tsx`) | `usePlatformStore()` (`localStorage` fixtures) | 100% fixture/mock | Replace in `api`/production mode with live `SupportDeskLiveView` inside `<Suspense>`. Preserve legacy fixture workspace strictly behind `process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`. |
| `components/support/SupportOperationsOverviewPanel.tsx`, `TicketRegistryPanel.tsx`, `TicketDetailDrawer.tsx`, `CreateTicketModal.tsx`, `AssignTicketModal.tsx`, `EscalateTicketModal.tsx`, `SlaPolicyManagementPanel.tsx`, `SupportAnalyticsPanel.tsx`, `SupportNotice.tsx` | `usePlatformStore()` + `lib/support/{fixtures,evaluator,validator,exporter}.ts` | 100% fixture/mock | Keep untouched for isolated non-production mock mode and existing `tests/support-desk-governance.test.ts` / `tests/p06PlatformOperationsSupportAudit.test.ts`. Build dedicated live components in `components/support/*Live*.tsx`. |
| `CustomerSuccessAccountsPanel`, `CustomerSuccessTasksPanel`, `KnowledgeBasePanel`, `CustomerSatisfactionPanel` | `usePlatformStore()` fixtures | 100% fixture/mock | No backend endpoints exist for CS accounts/health, CS tasks, or Knowledge Base articles. Render honest **Unavailable** states in API mode (zero fixture fallback). CSAT fields (`csatScore`, `csatComment`) exist read-only on ticket detail rows where supplied by backend. |
| `lib/api/platformService.ts:1018` (`listSupportTickets`) | `GET /api/platform/v1/support/tickets` | Live read (SA-02) | Preserve untouched; reuse or wrap cleanly via `platformSupportApi.ts` with extended safe SLA/grant/requester schema fields. |
| `components/operations/PlatformOperationsQueues.tsx` & `lib/overview/platformOverviewMapper.ts:753` (`unresolved_support_cases`) | `GET /api/platform/v1/support/tickets` (`limit=200`) | Live read (SA-02/SA-08) | Preserve untouched layout & read-only behavior. Confirm existing deep-link `/support?ticket=<ticketId>` works directly inside live `SupportDeskLiveView`, and add safe `?tenantId=<tenantId>` & `?status=<status>` query-param support on `/support`. |
| `components/organizations/OrganizationDetailsLiveView.tsx:3138` | `GET /api/platform/v1/support/tickets?tenantId=...` | Live read-only (SA-03) | Preserve intact (no regressions); add safe link only if non-disruptive (keep existing read-only summary behavior). |
| `lib/api/platformIamApi.ts` | `/users`, `/roles`, `/iam/break-glass`, etc. | Live (SA-05) | Zero `support-access` methods exist today; no duplication. Break-glass records remain strictly separated from support access grants. |

---

## 2. Backend Support & Access Grant Endpoints (`/api/platform/v1`)

Inspected directly in `backend/src/modules/platform/platform.routes.ts`, `platform.controller.ts`, `platform.schemas.ts`, `platform.rules.ts`, `platform-support.repository.ts`, `platform.openapi.ts`, `backend/src/modules/rbac/rbac.routes.ts`, `rbac.controller.ts`, `rbac.schemas.ts`, `rbac.service.ts`, `rbac.repository.ts`, and `backend/src/common/middleware/rbac.middleware.ts`.

### 2.1 Support Tickets & SLA (`/api/platform/v1/support/*`)

| Method | Exact Path | Permission | Query / Body Schema | Response Shape | Idempotency / Concurrency | CSRF |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/support/sla-policies` | `support.tickets.read` | None | `{ items: SlaPolicy[] }` | Safe GET | Safe GET |
| `PUT` | `/support/sla-policies` | `platform.settings.update` *(NOT `support.tickets.manage`!)* | `updateSlaPolicySchema`: `priority` (`LOW\|MEDIUM\|HIGH\|URGENT\|CRITICAL`), `firstResponseMinutes` (1..10080), `resolutionMinutes` (5..43200), `escalationAfterMinutes` (5..43200), `isActive` (def `true`) | Upserted `SlaPolicy` (`200`) | `onConflictDoUpdate` on `priority` | Required |
| `GET` | `/support/tickets` | `support.tickets.read` | `paginationQuerySchema`: `page` (1..∞, def 1), `limit` (1..200, def 25), `status?`, `tenantId?`, `search?` *(ignored by repo!)* | `{ items: [{ ticket, organizationName }] }` — **NO `meta.total`**, strictly `updatedAt DESC` | Safe GET | Safe GET |
| `POST` | `/support/tickets` | `support.tickets.manage` | `createSupportTicketSchema` + controller requires `tenantId` UUID: `tenantId`, `category` (`BILLING\|PROVISIONING\|BUG\|FEATURE_REQUEST\|SECURITY\|INTEGRATION\|DATA_ACCESS\|GENERAL`), `subject` (3..240), `description` (5..5000), `priority`, `severity` (`LOW\|MEDIUM\|HIGH\|CRITICAL`), `supportAccessGrantId?` | Created `ticket` (`201`, status `OPEN`, sequence `TKT-PLAT-XXXXXX`) | **None** | Required |
| `GET` | `/support/tickets/:id` | `support.tickets.read` | `uuidParamSchema` | `{ ticket, messages[], events[] }` (`createdAt ASC`) | Safe GET | Safe GET |
| `POST` | `/support/tickets/:id/messages` | `support.tickets.manage` (+ `support.internal_notes.manage` for `INTERNAL_NOTE`) | `replySupportTicketSchema`: `visibility` (`TENANT_VISIBLE\|INTERNAL_NOTE`, def `TENANT_VISIBLE`), `body` (1..5000) | Created `message` (`201`) | **None** | Required |
| `PATCH` | `/support/tickets/:id` | `support.tickets.manage` | `updateSupportTicketSchema`: `status?`, `priority?`, `assignedTo?` (`uuid\|null`), `escalatedTo?` (`uuid\|null`), `supportAccessGrantId?` (`uuid\|null`), `reason?` (max 500) | Updated `ticket` (`200`) | **None** (no `FOR UPDATE`, no `If-Match`) | Required |
| `GET` | `/support/tickets/:id/inspect` | `support.tenant_access.use` + active grant | Query: `permission?` *(**BUG:** defaults to unregistered `"organizations.view"`!)*, `campusId?` | `{ ticketId, ticketNumber, grantId, grantExpiresAt, sensitivePermissionVerified, tenant, subscription }` | Single-shot audited read (increments `useCount` & writes `SUPPORT_ACCESS_USED` + `JIT_SUPPORT_INSPECTION`) | Safe GET |

### 2.2 Time-Bound Support Access Grants (`/api/platform/v1/rbac/*`)

| Method | Exact Path | Permission | Query / Body Schema | Response Shape | Idempotency / Concurrency | CSRF |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/rbac/support-access` | ANY of `support.tickets.read`, `support.tenant_access.request`, `support.tenant_access.approve`, `audit.logs.read` | Query: `targetTenantId?`, `supportUserId?` *(not Zod-validated!)* | `{ grants: SupportAccessGrantView[], total }` (`limit(100)`, `createdAt DESC`) | Safe GET | Safe GET |
| `POST` | `/rbac/support-access` | `support.tenant_access.request` | `requestSupportAccessSchema`: `supportUserId`, `targetTenantId`, `ticketReference` (3..120), `reason` (5..500), `allowedPermissions` (1..50 real `TENANT` keys; rejects `*` & non-tenant keys), `scope` (`TENANT\|CAMPUS`, def `TENANT`), `campusId?` (required iff `CAMPUS`), `durationMinutes` (5..1440, def 60), `requiresApproval` (def `true`) | `{ grant }` (`201`) | **None** | Required |
| `POST` | `/rbac/support-access/:grantId/approve` | `support.tenant_access.approve` (+ dual control: actor ≠ `supportUserId` AND ≠ `requestedBy`) | Optional `{ reason?: string }` | `{ grant }` (`200`, `status: "ACTIVE"`) | Row status check (`REQUESTED` only) + version increment | Required |
| `POST` | `/rbac/support-access/:grantId/reject` | `support.tenant_access.approve` | `revokeRbacRecordSchema`: `{ reason }` (3..500) | `{ grant }` (`200`, `status: "REJECTED"`) | **No status guard on backend!** | Required |
| `POST` | `/rbac/support-access/:grantId/revoke` | ANY of `support.tenant_access.approve`, `audit.governance.manage` | `revokeRbacRecordSchema`: `{ reason }` (3..500) | `{ grant }` (`200`, `status: "REVOKED"`) | **No status guard on backend!** | Required |
| `GET` | `/rbac/tenants/:tenantId/support-inspect` | `support.tenant_access.use` + active grant covering `roles.view` | Query: `campusId?` | `{ supportGrant: { id, ticketReference, expiresAt, scope, campusId, useCount }, tenantRoleCount }` | Single-shot audited read (increments `useCount`) | Safe GET |
| `GET` | `/rbac/audit-logs` | `audit.logs.read` | `targetUserId?`, `targetRoleId?`, `action?`, `limit?` (max 200) | `{ logs[], total }` | Safe GET (used narrowly for `SUPPORT_ACCESS_*` audit visibility) | Safe GET |
| `GET` | `/rbac/permissions` | `iam.permissions.view` | `pool=TENANT`, `search?`, `sensitivity?`, `scope?` | `{ permissions[], total }` | Safe GET (optional permission key picker for operators holding `iam.permissions.view`) | Safe GET |

### 2.3 OpenAPI vs Registered Routes Parity

- `/support/tickets` OpenAPI explicitly documents that `search` is ignored by `listTicketsPlatform` and `priority` is not forwarded from HTTP query params, and no `meta` pagination envelope is returned.
- `/support/tickets/:id/inspect` route is registered in `platform.routes.ts:1115`, omitted from `platform.openapi.ts` documented list (and controller defaults `?permission=` to unregistered `"organizations.view"`).
- `/rbac/support-access` routes are documented in `backend/src/docs/openapi.ts:2059-2165`, omitting query parameter documentation (`targetTenantId`, `supportUserId`) and request body schema for `/approve` (`{ reason? }`).

---

## 3. Exact Permission Matrix (`dashboard/lib/iam/canonicalCatalog.ts` — Preserved Unchanged)

All keys below are verified active in both `dashboard/lib/iam/canonicalCatalog.ts` and `backend/src/modules/rbac/permission-registry.ts`:

| Permission Key | Active Roles in Canonical Catalogue |
| --- | --- |
| `support.tickets.read` | `platform_owner`, `super_admin`, `platform_operator`, `operations_manager`, `support_lead`, `technical_operator`, `compliance_auditor`, `readonly_auditor` |
| `support.tickets.manage` | `platform_owner`, `super_admin`, `platform_operator`, `operations_manager`, `support_lead` |
| `support.tickets.escalate` | `platform_owner`, `super_admin`, `operations_manager`, `support_lead` *(UI enforces this on Escalate, even though backend checks only `support.tickets.manage`)* |
| `support.internal_notes.manage` | `platform_owner`, `super_admin`, `operations_manager`, `support_lead` |
| `support.tenant_access.request` | `platform_owner`, `super_admin`, `platform_operator`, `operations_manager`, `support_lead`, `technical_operator` |
| `support.tenant_access.approve` | `platform_owner`, `super_admin`, `operations_manager` |
| `support.tenant_access.use` | `platform_owner`, `super_admin`, `support_lead`, `technical_operator` *(strict SoD: `operations_manager` has `approve`, NOT `use`)* |
| `audit.governance.manage` | `platform_owner`, `super_admin`, `compliance_auditor` *(can revoke grants without `approve`)* |
| `platform.settings.update` | `platform_owner`, `super_admin` *(required for `PUT /support/sla-policies`)* |
| `audit.logs.read` | `platform_owner`, `super_admin`, `platform_operator`, `operations_manager`, `billing_admin`, `technical_operator`, `compliance_auditor`, `readonly_auditor` |
| `iam.permissions.view` | `platform_owner`, `super_admin`, `compliance_auditor`, `readonly_auditor` |

`lib/iam/canonicalCatalog.ts` requires **zero** modifications.

---

## 4. Lifecycle, Replies, SLA & Security Controls Analysis

### 4.1 Ticket Lifecycle & Management
- **Supported statuses (7):** `OPEN`, `IN_PROGRESS`, `WAITING_ON_TENANT`, `ESCALATED`, `RESOLVED`, `CLOSED`, `REOPENED`.
- **Supported priorities (5):** `LOW`, `MEDIUM`, `HIGH`, `URGENT`, `CRITICAL`.
- **Supported severities (create only, 4):** `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`.
- **Supported categories (create only, 8):** `BILLING`, `PROVISIONING`, `BUG`, `FEATURE_REQUEST`, `SECURITY`, `INTEGRATION`, `DATA_ACCESS`, `GENERAL`.
- **Unsupported mutations:** Updating `category`, `severity`, `subject`, or `description` is **not** supported by `updateSupportTicketSchema`!
- **Backend transition rules:** No server-side state machine restricts status jumps (`OPEN` → `CLOSED`, `CLOSED` → `IN_PROGRESS`, etc. are accepted). `resolvedAt` is set on `RESOLVED`, `closedAt` on `CLOSED`, `reopenedCount` increments on entering `REOPENED` from non-`REOPENED`. UI uses explicit confirmation dialogs and rationale requirements for consequential actions (`ESCALATED`, `RESOLVED`, `CLOSED`, `REOPENED`, assignment/escalation, grant linking) without pretending a frontend state machine replaces backend authority.
- **Assignment / reassignment:** `assignedTo` and `escalatedTo` accept `uuid | null` (no active-user check beyond DB FK). UI populates pickers only when caller holds `iam.users.read`; otherwise shows safe UUID input / short-ID fallback.

### 4.2 Public Replies & Internal Notes
- Same endpoint `POST /support/tickets/:id/messages`, distinguished strictly by `visibility`:
  - `TENANT_VISIBLE`: requires `support.tickets.manage`. Sets `firstRespondedAt` (if null) and auto-transitions `OPEN` → `WAITING_ON_TENANT`. Visible in tenant portal.
  - `INTERNAL_NOTE`: requires BOTH `support.tickets.manage` AND `support.internal_notes.manage` (checked fail-closed before ticket lookup). Never updates `firstRespondedAt` or `status`. Never returned to tenant portal (filtered + RLS-enforced).
- **Email / Outbox limitation:** Zero outbound email/SMS/push delivery is performed on reply creation. UI must explicitly state that public replies are saved to the ticket conversation for the tenant portal and **no outbound email is dispatched**.
- **Separate UI composers:** Public Reply and Internal Note use strictly separated tabs/forms and distinct visual badges (`TENANT VISIBLE` vs `INTERNAL ONLY`) so an internal note can never be accidentally posted as a public reply.

### 4.3 SLA Policies & Monitoring
- `platform_support_sla_policies` stores per-priority `firstResponseMinutes`, `resolutionMinutes`, `escalationAfterMinutes`, `isActive`, `updatedBy`, `updatedAt` (5 rows seeded in `sms_dev`).
- **Limitations:**
  1. No business-hour configuration, pause/resume endpoint, or per-plan/per-category SLA policies.
  2. `createTicketPlatform` uses a stored policy row even when `isActive === false`!
  3. `escalationAfterMinutes` is persisted but not auto-enforced outside manual/scheduled `evaluateSlaBreaches()` inside `POST /monitoring/sweep` (SA-12).
  4. `PUT /support/sla-policies` does not validate `resolutionMinutes >= firstResponseMinutes` server-side (UI validates this client-side).
  5. Ticket list/detail DTOs supply timestamps (`firstResponseDueAt`, `firstRespondedAt`, `resolutionDueAt`, `resolvedAt`, `closedAt`) with **no** authoritative SLA breach enum. UI renders timestamps directly and labels any overdue/elapsed visual cue strictly as **`Informational (browser clock)`**.

### 4.4 Time-Bound Support Access Grants & `inspectTenantViaTicketGrant`
- **Grant statuses (6):** `REQUESTED`, `APPROVED`, `ACTIVE`, `REJECTED`, `REVOKED`, `EXPIRED`.
- **Scopes (2):** `TENANT` (`campusId: null`) or `CAMPUS` (`campusId: uuid`, FK-validated against target tenant).
- **Duration:** `durationMinutes` integer `5..1440` (default `60`). Starts immediately at request time (`startsAt = now`, `expiresAt = now + durationMinutes`).
- **Allowed permissions:** `1..50` real registered `TENANT` permission keys (`TENANT_PERMISSION_BY_KEY`, 1,588 keys). Wildcard `*` and platform keys rejected (`403 PRIVILEGE_ESCALATION_DENIED`).
- **Sensitive permission prefixes (`platform.rules.ts:452`):** `health.`, `safeguarding.`, `hr.payroll.`, `finance.`, `communication.moderation.`, `privacy.dsar.` — flagged prominently in UI and explicitly checked on `inspectTenantUnderTicketGrant`.
- **Auto-activation safeguard:** Backend allows `requiresApproval: false` to auto-activate ONLY when actor holds `support.tenant_access.approve` AND `actorId !== supportUserId`. UI **always** sets `requiresApproval: true` (dual control) — never offering silent single-actor auto-activation or wildcard/unrestricted access.
- **Dual control on approve:** Backend enforces `grant.supportUserId !== actorId && grant.requestedBy !== actorId` and DB check `approved_by <> support_user_id`.
- **Expiry & Revocation:** `validateAndConsumeSupportAccessGrant` lazily flips expired `ACTIVE` grants to `EXPIRED` and rejects expired/revoked grants with `403 SUPPORT_ACCESS_REQUIRED`. Note: `rejectOrRevokeSupportAccessGrant` lacks a current-status guard on backend (`TD-SA09-004`), so UI restricts `Approve`/`Reject` to non-expired `REQUESTED` rows and `Revoke` to `ACTIVE`/`APPROVED` rows.
- **`inspectTenantViaTicketGrant` security findings:**
  1. **Default permission bug (`TD-SA09-001`):** Controller defaults omitted `?permission=` to `"organizations.view"`, which is **NOT** in `TENANT_PERMISSION_BY_KEY` (the registered key is `"organization.view"` singular). UI **always** sends an explicit valid `?permission=<key>`.
  2. **Grant-to-ticket binding gap (`TD-SA09-002`):** Repository verifies any active grant for `(actor.userId, ticket.tenantId)` covering `requiredPermission` + `campusId`, without checking `grant.ticketReference === ticket.ticketNumber` or `grant.id === ticket.supportAccessGrantId`. UI highlights whether the returned `grantId` matches the ticket's linked grant or ticket reference.
  3. **Stateless read, not a server session:** Returns a single-shot safe inspection snapshot (`ticketId`, `ticketNumber`, `grantId`, `grantExpiresAt`, `sensitivePermissionVerified`, `tenant`, `subscription`) and increments `useCount`. There is **no** "end inspection session" backend endpoint; closing the inspection banner/panel in UI only clears the in-memory view (never claiming a server session ended).
  4. **Never confuse records:** Break-glass (`platform_break_glass_sessions`) and `platform_approvals` (`SUPPORT_ACCESS`, `WORKFLOW_ONLY`) are strictly distinct from `platform_support_access_grants`.

### 4.5 Audit Coverage
- Support tickets: `platform.support_ticket.{created,create_denied,updated,update_denied,reply_added,internal_note_added,message_denied,internal_note_denied}` in `audit_logs`, plus `platform_support_ticket_events` (`TICKET_CREATED`, `TICKET_UPDATED`, `PUBLIC_REPLY_ADDED`, `INTERNAL_NOTE_ADDED`, `JIT_SUPPORT_INSPECTION`).
- SLA policies: `platform.support_sla_policy.{upserted,upsert_denied}` in `audit_logs`.
- Support access grants: `SUPPORT_ACCESS_REQUESTED`, `SUPPORT_ACCESS_APPROVED`, `SUPPORT_ACCESS_REJECTED`, `SUPPORT_ACCESS_REVOKED`, `SUPPORT_ACCESS_USED`, `ACCESS_DENIED` in `permission_audit_logs`, plus `platform.support_access.{approve,reject,revoke}_denied` in `audit_logs`.
- `GET /rbac/audit-logs` filters only by `targetUserId`, `targetRoleId`, `action`, `limit` (no `targetSupportGrantId` or `targetTenantId` filter — `TD-SA09-007`).

---

## 5. Technical Debt Identified During Pre-Implementation Audit (Read-Only Backend)

- `TD-SA09-001` (High): `platform.controller.ts:1458` defaults `?permission=` on `GET /support/tickets/:id/inspect` to unregistered `"organizations.view"` instead of `"organization.view"`, causing `403 SUPPORT_ACCESS_REQUIRED` whenever omitted.
- `TD-SA09-002` (High): `platform-support.repository.ts:624` (`inspectTenantUnderTicketGrant`) does not assert that the consumed grant's `ticketReference` matches `ticket.ticketNumber` or `grant.id === ticket.supportAccessGrantId`.
- `TD-SA09-003` (Medium): `platform.controller.ts:1404` uses `paginationQuerySchema`, omitting `priority` forwarding, ignoring `search`, omitting `meta.total`, and allowing no server sorting/category/assignee/date filters on `GET /support/tickets`.
- `TD-SA09-004` (Medium): `rbac.repository.ts:3924` (`rejectOrRevokeSupportAccessGrant`) does not guard current `grant.status` (e.g., revoking/rejecting already `EXPIRED`/`REJECTED`/`REVOKED` rows), and `GET /rbac/support-access` omits UUID validation and pagination (capped at `100`).
- `TD-SA09-005` (Medium): `updateTicketPlatform` & `addTicketMessagePlatform` lack status transition guards, `support.tickets.escalate` enforcement on escalation, `Idempotency-Key`, `If-Match`/ETag concurrency, `FOR UPDATE` row locks, `category`/`severity` edit support, and validation that `supportAccessGrantId` belongs to `ticket.tenantId`.
- `TD-SA09-006` (Low/Medium): `createTicketPlatform` ignores `sla.isActive`; `PUT /support/sla-policies` does not enforce `resolutionMinutes >= firstResponseMinutes`; SLA has no business hours, pause/resume, or authoritative computed breach field on ticket DTOs; `evaluateSlaBreaches()` only runs in manual/scheduled sweep (SA-12).
- `TD-SA09-007` (Low/Medium): Public replies dispatch zero outbound email/outbox rows; `GET /rbac/audit-logs` cannot filter by `targetSupportGrantId` or `targetTenantId`; CS Accounts/Health, CS Tasks, Knowledge Base, and CSAT submission have zero platform admin backend APIs; `platform_support_tickets` DTO omits joined operator/org names in detail response (`getTicketDetailPlatform`).
- `TD-SA09-008` (Low): `GET /support/tickets/:id/inspect` is omitted from `platform.openapi.ts` and `GET /rbac/support-access` OpenAPI omits query/approve-body schemas; `platform.controller.ts:1458` passes raw `campusId` query param without UUID validation.

*(Carried forward unchanged: `TD-SA03-001..003`, `TD-SA04-001..007`, `TD-SA05-001..008`, `TD-SA06-001..005`, `TD-SA07-001..006`, `TD-SA08-001..005`.)*

---

## 6. Precise SA-09 Implementation Plan

1. **Domain Helpers (`dashboard/lib/support/supportManagement.ts`):**
   - Exact backend enums (`SUPPORT_TICKET_CATEGORIES`, `SUPPORT_TICKET_PRIORITIES`, `SUPPORT_TICKET_SEVERITIES`, `SUPPORT_TICKET_STATUSES`, `SUPPORT_MESSAGE_VISIBILITIES`, `SUPPORT_ACCESS_STATUSES`, `SUPPORT_ACCESS_SCOPES`, `SUPPORT_ACCESS_AUDIT_ACTIONS`, `SENSITIVE_SUPPORT_PERMISSION_PREFIXES`).
   - Curated real verified `TENANT` permission options (verified against `TENANT_PERMISSION_BY_KEY`, including `organization.view`, `campuses.view`, `roles.view`, `permissions.view`, `students.view`, `attendance.students.view`, `academics.view`, `settings.view`, plus explicit sensitive-key warning detection).
   - Safe error sanitizer (`sanitizeSupportError`), display sanitizers (plain text only, no HTML rendering, secret-masked metadata tags), grant expiry/status helpers (strictly informational), SLA timestamp informational helper (clearly labeled browser-clock informational), ticket reference validation, and query-param builders.
2. **API Client (`dashboard/lib/api/platformSupportApi.ts`):**
   - Uses shared `platformApiClient` exclusively (zero direct `fetch()`, zero duplicate client).
   - Strict Zod request & `.strip()` response schemas (never exposing unexpected fields or tokens).
   - `retries: 0` & `retryOnAuthRefresh: false` on every mutation.
   - Methods: `listTickets`, `getTicketDetail`, `createTicket`, `updateTicket`, `addTicketMessage`, `listSlaPolicies`, `upsertSlaPolicy`, `listSupportAccessGrants`, `requestSupportAccessGrant`, `approveSupportAccessGrant`, `rejectSupportAccessGrant`, `revokeSupportAccessGrant`, `inspectTenantViaTicketGrant` (always requiring explicit valid `permission`), `inspectTenantViaSupportGrant` (optional RBAC `roles.view` check), `listSupportAccessAuditLogs` (`GET /rbac/audit-logs?action=...`), `listTenantPermissionCatalog` (`GET /rbac/permissions?pool=TENANT` when caller has `iam.permissions.view`).
3. **UI Components (`dashboard/components/support/`):**
   - `SupportErrorBanner.tsx`: Safe actionable error display (HTTP code, reasonCode, correlationId, CSRF refresh prompt, permission denial styling).
   - `SupportDeskLiveView.tsx`: Full live `/support` workspace with tabs:
     - **Support Tickets**: Server-side `page`/`limit`/`status`/`tenantId` controls (no fabricated totals), explicitly labeled `"Loaded page only"` search/priority/category/assignee/date/SLA-informational filters, Create Ticket modal, click-to-open Detail modal/drawer.
     - **Support Access Grants**: Grant directory filtered by `targetTenantId` / `supportUserId` / client status, Request Grant modal (always `requiresApproval: true`, ticket-linked, duration 5–1440m, TENANT/CAMPUS scope, explicit verified tenant permission picker + sensitive-domain warning + confirmation), Approve / Reject / Revoke modals with dual-control & rationale checks, Grant Audit History sub-panel (`GET /rbac/audit-logs`).
     - **SLA Policies**: Live table from `GET /support/sla-policies`, edit modal gated strictly by `platform.settings.update` (`PUT /support/sla-policies`), explicit disclosure of `isActive` / business-hours / pause-resume / sweep limitations.
     - **Unavailable Modules (Honest Disclosure)**: Clear notice explaining Customer Success Accounts/Health, Follow-Up Tasks, and Knowledge Base have no backend API in this phase (zero fixture fallback).
   - `SupportTicketDetailModal.tsx`: Ticket metadata, CSAT read-only display, informational SLA timestamps panel, strictly separated Public Reply (`TENANT_VISIBLE`) vs Internal Note (`INTERNAL_NOTE`) composers & message feeds, Lifecycle/Priority/Assignment/Escalation/Grant-Link controls with confirmations & rationales, Event timeline (incl. `JIT_SUPPORT_INSPECTION`), and **Controlled Tenant Inspection** panel calling `inspectTenantViaTicketGrant` with explicit valid permission + visible active inspection context banner (tenant, ticket, grant ref, scope, expiry, useCount, Clear Snapshot button honestly disclosing single-shot stateless read + Revoke Grant shortcut when permitted).
4. **Route & Queue Integration:**
   - Update `dashboard/app/support/page.tsx` to render `<SupportDeskLiveView />` inside `<Suspense>` in API/production mode (isolating legacy fixture workspace strictly to non-production mock mode), supporting `?ticket=`, `?tenantId=`, `?organizationId=`, `?status=`, and `?tab=`.
   - Enhance `PlatformOperationsQueues.tsx` / `platformOverviewMapper.ts` only if needed to preserve SA-02/SA-08 queues and ensure safe deep-links (`unresolved_support_cases` already links to `/support?ticket=<id>`).
5. **Tests & Live Verification:**
   - `dashboard/tests/platform-sa09-support.test.ts`: Thorough tests covering API schemas, endpoint selection, permissions, CSRF/retry hygiene, public/internal separation, SLA informational honesty, grant lifecycle/dual-control/expiry/revocation/inspection, fixture/storage isolation, and zero direct `fetch()`.
   - Run `npx tsc --noEmit`, targeted `npx eslint`, `npm run lint`, `npm test`, `npm run build`.
   - Execute isolated ephemeral PostgreSQL + Redis + backend + Next prod + proxy + headless Google Chrome Playwright live verification script, verifying every workflow end-to-end and cleaning up completely in `finally`.
6. **Completion Report:** `dashboard/docs/PHASE_SA_09_COMPLETION_REPORT.md` with exact evidence, gap register updates, and stop before SA-10.
