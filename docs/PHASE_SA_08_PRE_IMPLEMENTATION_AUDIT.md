# Phase SA-08 — Pre-Implementation Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-08 — Approvals, Exceptions & Operations Queues Integration  
**Date:** 2026-12-30  
**Authorised Repository:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Strictly Read-Only Repositories:** `backend/`, `frontend/`  

---

## Baseline Git & Database Snapshot

| Repository | Branch | HEAD Commit | Modified Tracked | Untracked (`-uall`) | Policy |
| --- | --- | --- | ---: | ---: | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `70` | `55` *(46 collapsed)* | Authorised |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `19` | `35` | **READ-ONLY** |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `0` | `0` | **READ-ONLY** |

- **Pre-existing active listeners preserved untouched:** `node` PID `40469` on `*:4000`, `node` PID `49254` on `*:3001`.
- **Read-only `sms_dev` baseline counts (queried via `DATABASE_MIGRATION_URL`):**
  ```json
  {"approvals":0,"approval_decisions":0,"exceptions":0,"registrations":0,"provisioning_jobs":0,"organizations":0,"platform_users":1,"support_tickets":0}
  ```
- **Redis DB `0` baseline:** `3098` keys (untouched; live verification will use an isolated Redis DB index).

---

## 1. Existing Approval & Exception UIs

| Route / Component | Current Data Source | Current Mode | SA-08 Plan |
| --- | --- | --- | --- |
| `/approvals` (`app/approvals/page.tsx` → `components/operations/ApprovalsWorkspace.tsx`) | `usePlatformStore()` (`localStorage` fixtures) | 100% fixture/mock | Replace in `api`/production mode with live `ApprovalsLiveView` (preserve `ApprovalsWorkspace` strictly in non-production mock mode). |
| Tab `tasks` inside `ApprovalsWorkspace` (`components/support/CustomerSuccessTasksPanel.tsx`) | `usePlatformStore()` (`csTasks` fixtures) | 100% fixture/mock | No backend endpoint exists. Render honest **Unavailable** state in `api` mode (zero fixture fallback). |
| `/exceptions` (`app/exceptions/page.tsx` → `components/operations/ExceptionsWorkspace.tsx`) | `usePlatformStore()` + `deriveOperationalExceptions()` | 100% fixture/mock | Replace in `api`/production mode with live `ExceptionsLiveView` (preserve `ExceptionsWorkspace` strictly in non-production mock mode). |
| `/subscriptions/exceptions` (`components/billing/BillingExceptionsLiveView.tsx`) | `GET /api/platform/v1/exceptions` via `billingApi.listExceptions` | Live, strictly read-only (Phase 87V) | **Preserve untouched** (`tests/billing-operations-monitoring.test.ts` enforces strict read-only button prohibitions). |
| `/features` → `FEATURE_OVERRIDE` Approvals tab (`components/catalog/FeaturesCatalogLiveView.tsx`) | `platformCatalogApi.{listApprovals,getApprovalDetail,decideApproval,retryApprovalExecution}` | Live (SA-06) | **Preserve untouched**; SA-08 reuses `platformCatalogApi` decision/retry/detail methods directly with zero duplication. |
| `/organizations/[organizationId]` → Registration Reviews (`OrganizationRegistrationReviewsPanel.tsx`) | `GET/POST /registrations`, `POST /registrations/:tenantId/decide` | Live (SA-03) | **Preserve untouched**; central `/approvals` displays a read-only summary tab linking to `/organizations/[tenantId]`. |
| `/organizations/[organizationId]` → `exceptions` & `tasks_approvals` tabs (`OrganizationDetailsLiveView.tsx`) | Live read-only `GET /exceptions?tenantId=...` & `GET /approvals?tenantId=...` | Live read-only (SA-03/Phase 87D) | **Preserve untouched** (existing tests cover this layout). |
| `/subscriptions/refunds`, `/subscriptions/adjustments` (`components/billing/actions/*`) | Dedicated canonical SA-07 endpoints | Live (SA-07) | **Preserve untouched**; `/approvals` blocks generic decisions on `REFUND`, `BILLING_ADJUSTMENT`, `SUBSCRIPTION_CHANGE` and links directly to their dedicated workspaces. |
| `/platform-users` → Break-Glass (`components/iam/BreakGlassLiveModals.tsx`) | `GET/POST /iam/break-glass`, `POST /iam/break-glass/:id/decide` | Live (SA-05) | **Preserve untouched**; clarify in `/approvals` that `BREAK_GLASS_ACCESS` generic approval rows are `WORKFLOW_ONLY` governance records (`TD-SA05-003`). |

---

## 2. Operations Centre & Queues Data Sources

`components/operations/PlatformOperationsQueues.tsx` renders 10 specialized operational queues on `/` (`app/page.tsx`):

| Queue ID | API-Mode Data Source (`usePlatformOverview.ts`) | Live Status | Permission | Mutations? | SA-08 Scope |
| --- | --- | --- | --- | --- | --- |
| `new_registrations` | `GET /organizations` (`limit=100`, filtered client-side by `draft`/`registration_pending`) | Live (SA-02) | `organizations.read` | Link to `/organizations/:id` | Preserve; add `lastUpdatedAt` & item detail modal. |
| `pending_reviews` | `GET /organizations` (`limit=100`, filtered by `registration_pending`/`awaiting_configuration`) | Live (SA-02) | `organizations.read` | Link to `/organizations/:id?tab=readiness` | Preserve; note global `GET /registrations` link in `/approvals`. |
| `incomplete_onboarding` | `GET /organizations` (`limit=100`) | Live (SA-02) | `organizations.read` | Link to `/organizations/:id?tab=onboarding` | Preserve. |
| `awaiting_activation` | `GET /organizations` (`limit=100`) | Live (SA-02) | `organizations.read` | Link to `/organizations/:id?tab=onboarding` | Preserve. |
| `provisioning_exceptions` | `GET /exceptions` (`limit=200`, open + category includes `PROVISION`) + `monitoring.queuesAndWorkers.provisioningFailed` note | Live (SA-02) | `operations.exceptions.read` | Triage on `/exceptions` | Deep-link to `/exceptions?search=<exceptionCode>`. |
| `subscription_exceptions` | `GET /subscriptions` (`limit=200`, `PAST_DUE`/`GRACE_PERIOD`/`SUSPENDED`/`EXPIRED`) | Live (SA-02) | `billing.subscriptions.read` | Managed in SA-07 | Preserve. |
| `suspended_organizations` | `GET /organizations` (`limit=100`, `suspended`) | Live (SA-02) | `organizations.read` | Link to `/organizations/:id` | Preserve. |
| `cancellation_requests` | `GET /organizations` (`limit=100`, `cancellation_pending`) | Live (SA-02) | `organizations.read` | Link to `/organizations/:id` | Preserve. |
| `unresolved_support_cases` | `GET /support/tickets` (`limit=200`, open statuses) | Live (SA-02) | `support.tickets.read` | Deferred to **SA-09** | Preserve read-only; no ticket mutations. |
| `administrative_approvals` | `GET /approvals` (`limit=200`, `PENDING`/`IN_REVIEW`/`INFO_REQUESTED`/`ESCALATED`) | Live (SA-02) | `operations.approvals.read` | Deep-link to `/approvals?request=<id>` | Now lands in live `ApprovalsLiveView` detail modal! Add `INFO_REQUESTED` discrepancy note (`TD-SA08-002`). |

**Note on `monitoring/health`:** Already integrated read-only in SA-02 (`queuesAndWorkers.activeWorkerHeartbeats`, `schedulerDlqJobs`, `provisioningInProgress`, `provisioningFailed`, `operationalQueues.*`). `POST /monitoring/sweep` (`system.workers.manage`) is explicitly deferred to **SA-12** per prompt §6 and §13.

---

## 3. Existing Fixture-Only Workflows Replaced/Isolated

1. `ApprovalsWorkspace` (`platformApprovals` create/approve/reject/cancel stored in `localStorage`) — replaced by `ApprovalsLiveView` in API mode.
2. `CustomerSuccessTasksPanel` (`csTasks` create/complete/delete stored in `localStorage`) — replaced by explicit **Unavailable** notice in API mode (no backend endpoint).
3. `ExceptionsWorkspace` (`operationalExceptions` + `deriveOperationalExceptions` stored in `localStorage`) — replaced by `ExceptionsLiveView` in API mode.
4. Note: Mock/demo mode remains isolated strictly behind `process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`.

---

## 4. Backend-Supported Read & Mutation Endpoints (`/api/platform/v1`)

All inspected directly in `backend/src/modules/platform/platform.routes.ts`, `platform.controller.ts`, `platform.schemas.ts`, `platform.rules.ts`, `platform-approval-governance.ts`, `platform-billing-idempotency.ts`, `platform-billing-reads.ts`, `platform-provisioning-approvals-exceptions.repository.ts`, and `platform-oversight-monitoring-audit.repository.ts`.

| Method | Exact Path | Permission | Query / Body Schema | Response Shape | Idempotency | CSRF |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/approvals` | `operations.approvals.read` | `listApprovalsQuerySchema` `.strict()`: `page` (1..10000, def 1), `limit` (1..200, def 25), `status?`, `tenantId?` *(rejects `category` & `search` with `422`!)* | `{ items: PlatformApproval[] }` (**no `meta` total!**) | Safe GET | Safe GET |
| `GET` | `/approvals/:id` | `operations.approvals.read` | `uuidParamSchema` | `{ approval, decisions }` (sanitized; `payload` secret-masked; `actorRoleKeys` included) | Safe GET | Safe GET |
| `POST` | `/approvals` | `operations.tasks.manage` | `submitApprovalSchema` `.strict()` + per-category payload validation; **rejects** `REFUND`, `BILLING_ADJUSTMENT`, `SUBSCRIPTION_CHANGE` (`422`) | Created `approval` (`201`) | **None on backend** (`TD-SA08-003`) | Required (`X-CSRF-Token`) |
| `POST` | `/approvals/:id/decide` | `operations.approvals.manage` | `decideApprovalSchema` `.strict()`: `action`, `comment` (3..1000 chars required on ALL actions incl. `CANCEL`), `delegatedTo?` (only `DELEGATE`), `escalatedTo?` (only `ESCALATE`) | `{ approval, decision, idempotentReplay, executionStatus, overrideId?, executionError? }` (`200`; `Idempotency-Replayed: true` on replay) | Optional header-only `Idempotency-Key` (PG-authoritative, `allowBodyKey: false`, `8-128 [A-Za-z0-9._:-]`) | Required |
| `POST` | `/approvals/:id/retry-execution` | `operations.approvals.manage` | Empty body `{}` | `{ approval, executionStatus, overrideId, idempotentReplay }` (`200`; `FEATURE_OVERRIDE` only) | Internally idempotent once `EXECUTED` | Required |
| `GET` | `/exceptions` | `operations.exceptions.read` | `listExceptionsQuerySchema` `.strict()`: `page`, `limit` (1..200, def 25), `sortBy` (`createdAt\|updatedAt\|slaDueAt\|severity\|status`), `sortOrder` (`asc\|desc`), `status?`, `severity?`, `tenantId?`, `category?`, `exceptionCode?`, `sourceResourceType?`, `sourceResourceId?`, `search?`, `from?`, `to?` | `{ items, meta }` (`meta`: `total`, `page`, `limit`, `totalPages`, `hasNextPage`, `hasPreviousPage`) | Safe GET | Safe GET |
| `POST` | `/exceptions` | `operations.exceptions.manage` | `createExceptionSchema` `.strict()`: `exceptionCode` (2..64), `category` (2..64), `severity` (def `MEDIUM`), `tenantId?`, `sourceResourceType?`, `sourceResourceId?`, `title` (3..200), `description` (3..2000), `context` (def `{}`), `assignedTo?`, `slaHours` (1..720, def 24) | Created `SanitizedExceptionItemDto` (`201`, status `OPEN`) | **None on backend** (`TD-SA08-003`) | Required |
| `PATCH` | `/exceptions/:id` | `operations.exceptions.manage` | `updateExceptionSchema` `.strict()`: `status?`, `severity?`, `assignedTo?` (`uuid \| null`), `resolutionNotes?` (0..2000, no control chars) | Updated `SanitizedExceptionItemDto` (`200`) | **None on backend** (`FOR UPDATE` row lock only; no `If-Match`) | Required |
| `GET` | `/registrations` | `organizations.read` | `status?`, `tenantId?` (no pagination) | `{ items }` | Safe GET | Safe GET |
| `GET` | `/monitoring/health` | `system.operations.read` | None | `{ timestamp, infrastructure, queuesAndWorkers, operationalQueues, notificationsSummary }` | Safe GET | Safe GET |
| `GET` | `/users` *(optional lookup)* | `iam.users.read` | `page`, `limit` | `{ items }` (used solely for operator name/UUID pickers when permitted) | Safe GET | Safe GET |
| `GET` | `/organizations` *(optional lookup)* | `organizations.read` | `page`, `limit` | `{ data, meta }` (used solely for org filter/picker when permitted) | Safe GET | Safe GET |

---

## 5. Exact Endpoint Permissions & Active Canonical Catalogue Verification

All required permissions exist and are **active** (`isDeprecated: false, isAssignable: true`) in `dashboard/lib/iam/canonicalCatalog.ts` (zero changes required to `canonicalCatalog.ts`):

- `operations.approvals.read`: `platform_owner`, `super_admin`, `operations_manager`, `compliance_auditor`, `readonly_auditor` (5 roles)
- `operations.approvals.manage`: `platform_owner`, `super_admin`, `operations_manager` (3 roles)
- `operations.tasks.manage`: `platform_owner`, `super_admin`, `operations_manager`, `platform_operator` (4 roles)
- `operations.exceptions.read`: `platform_owner`, `super_admin`, `operations_manager`, `technical_operator`, `compliance_auditor`, `readonly_auditor` (6 roles)
- `operations.exceptions.manage`: `platform_owner`, `super_admin`, `operations_manager`, `technical_operator` (4 roles)
- Auxiliary read-only lookups: `organizations.read`, `iam.users.read`, `system.operations.read`, `audit.logs.read`, `support.tickets.read`, `billing.subscriptions.read`

**Backend-enforced role/oversight constraint beyond permission key:**
- `FEATURE_OVERRIDE` dual approval & `ESCALATE` action require target/oversight actor to hold canonical `platform_owner` or `super_admin` AND active `operations.approvals.manage` (verified in-transaction via `resolveAuthoritativePlatformApproverInTx`, never trusting `primary_role_key` or Redis cache).
- `platform_operator` holds `operations.tasks.manage` (can submit generic approvals) but lacks `operations.approvals.read` and `operations.approvals.manage` (cannot read queue or decide approvals!). UI must handle `403` and submit-only operators cleanly without inferring permissions from role names.

---

## 6. Actual State Machines & Permitted Transitions

### Generic Approvals (`platform_approval_status` — 8 states)
`PENDING`, `IN_REVIEW`, `INFO_REQUESTED`, `APPROVED`, `REJECTED`, `ESCALATED`, `EXPIRED`, `CANCELLED`

- **Finalized (terminal):** `APPROVED`, `REJECTED`, `CANCELLED`, `EXPIRED` — further decisions return `400`.
- **Clock expiry:** When `expiresAt <= now` on a non-finalized row, `decideApproval` transitions it to `EXPIRED` (and `FEATURE_OVERRIDE` sets `executionStatus: 'FAILED'`, `executionLastErrorCode: 'APPROVAL_EXPIRED'`) and returns `400`.
- **`APPROVE`:** Allowed from `PENDING`, `IN_REVIEW`, `ESCALATED`. Blocked from `INFO_REQUESTED` (`409` — must `PROVIDE_INFO` first). Transitions to `IN_REVIEW` if approvals < `requiredApprovalsCount` (or `FEATURE_OVERRIDE` lacks oversight role), otherwise `APPROVED`.
- **`REJECT`:** Single non-requester approver immediately transitions to `REJECTED` (terminal). Requester gets `403 SELF_REJECT_FORBIDDEN`.
- **`REQUEST_INFO`:** Allowed on non-finalized except already `INFO_REQUESTED` (`409`). Transitions to `INFO_REQUESTED`.
- **`PROVIDE_INFO`:** Only allowed from `INFO_REQUESTED` (`409` otherwise). Transitions to `IN_REVIEW`.
- **`DELEGATE`:** Keeps status unchanged; sets `delegatedTo`. Blocks `APPROVE` by anyone other than `delegatedTo` until cleared by their approval.
- **`ESCALATE`:** Transitions to `ESCALATED`, sets `escalatedTo`, increments `escalationLevel`. Blocks `APPROVE` by anyone other than `escalatedTo`.
- **`CANCEL`:** Requester ONLY (`403 NON_REQUESTER_CANCEL_FORBIDDEN`). Transitions to `CANCELLED`.
- **`executionStatus` (6 values):** `NOT_EXECUTED`, `PENDING_EXECUTION`, `EXECUTED`, `FAILED_RETRYABLE`, `FAILED`, `WORKFLOW_ONLY`. Only `FEATURE_OVERRIDE` auto-executes (`GENERIC_APPROVAL_AUTO_EXECUTED_CATEGORIES`). All other 9 generic categories are strictly `WORKFLOW_ONLY`.
- **`retry-execution`:** Only `FEATURE_OVERRIDE` + `status === 'APPROVED'` + `executionStatus` in `['PENDING_EXECUTION', 'FAILED_RETRYABLE']` + not expired + `executionAttempts < 5` + backoff elapsed.

### Operational Exceptions (`platform_exception_status` — 6 states)
`OPEN`, `TRIAGED`, `IN_PROGRESS`, `ESCALATED`, `RESOLVED`, `DISMISSED`  
Severities: `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`.

- Backend `updateException` acquires `FOR UPDATE` row lock and updates `status`, `severity`, `assignedTo`, `resolutionNotes` (sets `resolvedBy`/`resolvedAt` when moving to `RESOLVED`/`DISMISSED`).
- **Important finding (`TD-SA08-004`):** Backend does **not** enforce a status transition state machine (e.g. `RESOLVED` can be moved back to `OPEN`) and does **not** mandate non-empty `resolutionNotes`. SA-08 UI enforces >= 5-char `resolutionNotes` for `RESOLVED`, `DISMISSED`, and `ESCALATED` and requires confirmation, while honestly disclosing server behavior.

---

## 7. Separation of Duties & Dual-Approval Requirements

- **Dual approval required (`DUAL_APPROVAL_REQUIRED_CATEGORIES`):** `REFUND` (dedicated SA-07 route only), `TENANT_CLOSURE`, `BREAK_GLASS_ACCESS`, `FEATURE_OVERRIDE`.
- **`FEATURE_OVERRIDE` (`feature_override_v1`):** `requiredApprovalsCount >= 2` (`STRICTER_WINS`), distinct active approvers with `operations.approvals.manage`, **at least one** holding `platform_owner` or `super_admin` (`oversightSatisfied: true`), permanent invalidation if prior approver loses authority (`REAPPROVAL_REQUIRED`).
- **Requester restrictions:** Cannot `APPROVE` (`403`), cannot `REJECT` (`403 SELF_REJECT_FORBIDDEN`), cannot `DELEGATE` (`403`), cannot be target of `DELEGATE` or `ESCALATE` (`403`). Only requester may `CANCEL` (`403 NON_REQUESTER_CANCEL_FORBIDDEN`).
- **Duplicate approval prevention:** DB partial unique index `platform_approval_decisions_approve_actor_uq` + repository `assertApprovalSeparationOfDuties` (`403`).
- **No frontend-only dual-approval bypass or simulation.**

---

## 8. Idempotency & CSRF Requirements

- All unsafe requests flow exclusively through `platformApiClient` (`credentials: "include"`, `X-CSRF-Token` from `sms_platform_csrf`, `retries: 0`, `retryOnAuthRefresh: false`).
- `POST /approvals/:id/decide`: header-only `Idempotency-Key` (validated against `IDEMPOTENCY_KEY_REGEX`), PG-authoritative replay (`Idempotency-Replayed: true` + `idempotentReplay: true`), `409 IDEMPOTENCY_KEY_CONFLICT` on mismatched payload reuse.
- `POST /approvals`, `POST /exceptions`, `PATCH /exceptions/:id`: no backend `Idempotency-Key` support (`TD-SA08-003`). UI disables retries, prevents double submits via `useRef` lock, and instructs operator to refresh/reconcile on uncertain network/`5xx` outcomes.

---

## 9. Pagination, Filtering, Sorting & Response Envelopes

- `GET /approvals`: `{ items }` (NO `meta.total`!). Only `page`, `limit` (<=200), `status`, `tenantId`. `category` & `search` rejected with `422` (`TD-SA06-004`). UI separates server-side filters from explicitly labeled `"loaded page only"` client filters, and never fabricates total counts.
- `GET /exceptions`: Full `{ items, meta }`, `limit` (<=200), `sortBy`, `sortOrder`, `status`, `severity`, `tenantId`, `category`, `exceptionCode`, `sourceResourceType`, `sourceResourceId`, `search` (prefix `LIKE` or exact UUID), `from`, `to`.
- `GET /registrations`: `{ items }` (no pagination).

---

## 10. Audit Logging & Actor Attribution

- Backend logs immutable audit events for:
  - `platform.approval.submitted`, `platform.approval.submit_denied`
  - `platform.approval.{approve|reject|request_info|provide_info|escalate|delegate|cancel}`, `platform.approval.decide_denied`
  - `platform.approval.retry_execution_denied`, `platform.approval.execution_blocked`
  - `platform.exception.created`, `platform.exception.create_denied`
  - `platform.exception.updated`, `platform.exception.update_denied`
- **Actor attribution gap (`TD-SA08-005`):** Approval & exception DTOs return raw UUIDs (`requestedBy`, `assignedTo`, `delegatedTo`, `escalatedTo`, `actorId`, `resolvedBy`) with no joined display name or email. When the signed-in operator holds `iam.users.read`, UI optionally resolves labels from `GET /users`; otherwise displays honest short UUIDs (never fabricating names).

---

## 11. Unsupported Capabilities (Explicitly Unavailable, Never Simulated)

- Server-side `category` and `search` filters or `meta.total` pagination on `GET /approvals`.
- Generic approval execution for `REFUND`, `BILLING_ADJUSTMENT`, `SUBSCRIPTION_CHANGE` (dedicated SA-07 endpoints only).
- Auto-execution for `TENANT_REGISTRATION`, `TENANT_ACTIVATION`, `TENANT_SUSPENSION`, `TENANT_REACTIVATION`, `TENANT_CANCELLATION`, `TENANT_CLOSURE`, `SUPPORT_ACCESS`, `BREAK_GLASS_ACCESS`, `EXCEPTIONAL_OPERATION` (`WORKFLOW_ONLY`).
- Exception retry / automated remediation / dismissal reason requirement / transition guard endpoints.
- Customer Success / Operational Follow-Up Tasks (`csTasks` — zero backend endpoints).
- `If-Match` / ETag optimistic concurrency on `PATCH /exceptions/:id`.
- Idempotency keys on `POST /approvals`, `POST /exceptions`, `PATCH /exceptions/:id`.
- Internal worker controls / `POST /monitoring/sweep` (deferred to SA-12).
- Support ticket management (deferred to SA-09), full audit log module (SA-10), communications/integrations/settings (SA-11), health/privacy governance (SA-12).

---

## 12. Existing Tests & Integration Gaps

- `tests/platform-overview-integration.test.ts` — verifies SA-02 live overview & queue mapping (must keep passing).
- `tests/platform-sa02-overview-analytics-chrome.test.ts` — verifies chrome & `PlatformOperationsQueues` hygiene (must keep passing).
- `tests/billing-operations-monitoring.test.ts` — verifies Phase 87V strictly read-only `BillingExceptionsLiveView` (must keep untouched & passing).
- `tests/platform-sa06-catalog.test.ts` — verifies `platformCatalogApi.{listApprovals,getApprovalDetail,decideApproval,retryApprovalExecution}` (must keep passing).
- `tests/p06PlatformOperationsSupportAudit.test.ts` — verifies mock-mode P0-6 logic (must keep passing).
- **Gap closed in SA-08:** Dedicated `tests/platform-sa08-operations.test.ts` covering central approvals (all categories, SoD, dual approval, oversight, delegation/escalation, `INFO_REQUESTED`→`PROVIDE_INFO`, cancel, retry, expiry, financial-category exclusion, stale/conflict, CSRF, zero retry, no replay on 401), exceptions (server filtering/pagination, create/triage, secret redaction, no retry button, permission denial), operations queues (live mapping, `lastUpdatedAt`, unavailable actions, zero fixture fallback), and localStorage/sessionStorage hygiene.
