# Phase SA-13 — Consolidated Technical-Debt Register (SA-03 Through SA-12)

**Project:** Joey SaaS School Management System  
**Phase:** SA-13 — Final Super Admin Integration Acceptance & End-to-End Verification  
**Audit Date:** 2026-12-31  
**Total Debt Items Preserved:** **66** (`TD-SA03-001` through `TD-SA12-008`)  
**Policy:** Zero unresolved backend defects are marked fixed. Original debt IDs are preserved verbatim. Frontend mitigations never substitute for backend security or data-integrity remediation.

---

## Summary by Phase & Production-Blocker Classification

| Phase | Debt IDs | Count | High / Critical | Production Blockers |
| --- | --- | ---: | ---: | ---: |
| SA-03 | `TD-SA03-001` – `TD-SA03-003` | 3 | 0 | 0 |
| SA-04 | `TD-SA04-001` – `TD-SA04-007` | 7 | 0 | 0 *(external infra notes)* |
| SA-05 | `TD-SA05-001` – `TD-SA05-008` | 8 | 0 *(2 governance/ops blockers)* | 2 (`TD-SA05-003`, `TD-SA05-008`) |
| SA-06 | `TD-SA06-001` – `TD-SA06-005` | 5 | 0 | 0 |
| SA-07 | `TD-SA07-001` – `TD-SA07-006` | 6 | 0 | 1 (`TD-SA07-005` real email for live billing) |
| SA-08 | `TD-SA08-001` – `TD-SA08-005` | 5 | 0 | 0 |
| SA-09 | `TD-SA09-001` – `TD-SA09-008` | 8 | 2 (`TD-SA09-001`, **`TD-SA09-002`**) | 1 (**`TD-SA09-002` HARD BLOCKER**) |
| SA-10 | `TD-SA10-001` – `TD-SA10-007` | 7 | 2 (`TD-SA10-001`, `TD-SA10-006`) | 2 (`TD-SA10-001`, `TD-SA10-004` privacy/audit) |
| SA-11 | `TD-SA11-001` – `TD-SA11-009` | 9 | 2 (`TD-SA11-001`, `TD-SA11-005`) | 3 (`TD-SA11-001`, `TD-SA11-003`, `TD-SA11-005`) |
| SA-12 | `TD-SA12-001` – `TD-SA12-008` | 8 | 2 (`TD-SA12-002`, `TD-SA12-005`) | 2 (`TD-SA12-005`, `TD-SA12-007` hygiene/DoS) |
| **Total** | **SA-03 – SA-12** | **66** | **8** *(plus SA-05-003/008)* | **11 items block unrestricted production** *(see §11)* |

*(Note: Phases SA-01 and SA-02 tracked work directly under `SA-GAP-*` IDs and did not mint `TD-SA01-*` / `TD-SA02-*` IDs.)*

---

## 1. Phase SA-03 — Organizations & Registration

| Debt ID | Description | Severity | Affected Component | Current Status | Backend Correction Required? | Dashboard-Only Mitigation? | Blocks Production Use? |
| --- | --- | --- | --- | --- | :---: | --- | :---: |
| `TD-SA03-001` | `POST /api/platform/v1/tenants/:tenantId/campuses` reads `platform_tenant_subscription_profiles.plan_id ?? "plan_starter"`, ignoring baseline `tenant_subscriptions.plan_id` when no commercial profile exists, and throws HTTP `403` on quota exhaustion. | Medium | `backend/src/modules/platform/platform-provisioning-approvals-exceptions.repository.ts:2131` | **OPEN** (verified live & in source during SA-13) | **Yes** | Partial — UI classifies quota `403` cleanly as `Plan Campus Limit Reached` rather than RBAC denial. | No *(workaround: assign commercial subscription profile)* |
| `TD-SA03-002` | `POST /organizations/:organizationId/lifecycle/transition` updates `organizations.lifecycleStatus` and writes `audit_logs`, but does not insert into `platform_tenant_lifecycle_events`. | Low/Medium | `backend/src/modules/organization/organization.repository.ts:5454-5470` | **OPEN** | **Yes** | Partial — UI directs operators to `Activity History → Platform Audit Trail`. | No |
| `TD-SA03-003` | `POST /registrations` (`upsertRegistrationReview`) does not emit a platform audit event; only `decideRegistrationReview()` emits one. | Medium | `backend/src/modules/platform/platform-provisioning-approvals-exceptions.repository.ts:501-582` | **OPEN** | **Yes** | No — audit trail gap cannot be corrected client-side. | No *(recommended pre-GA)* |

---

## 2. Phase SA-04 — Tenant Lifecycle, Onboarding & Local Provisioning

| Debt ID | Description | Severity | Affected Component | Current Status | Backend Correction Required? | Dashboard-Only Mitigation? | Blocks Production Use? |
| --- | --- | --- | --- | --- | :---: | --- | :---: |
| `TD-SA04-001` | Owner invitation resend (`POST /organizations/:id/owner-invitations/resend`) only rejects `ACCEPTED` with `409`; passing an explicit `REVOKED` invitation ID creates a replacement `PENDING` invite reusing that user/email. | Medium | `backend/src/modules/organization/organization.repository.ts:4789-4800` | **OPEN** | **Yes** | Partial — UI restricts row-level `Resend` to `PENDING` and `EXPIRED` invitations only (does not block direct API access). | No |
| `TD-SA04-002` | `mapOwnerInvitation` omits `emailDispatchStatus`, `dispatchAttemptCount`, `dispatchLastErrorCode`, and `dispatchedAt`, and auto-superseded `PENDING` rows marked `REVOKED` during resend emit no separate revoke audit event. | Low/Medium | `backend/src/modules/organization/organization.repository.ts` (`resendOwnerInvitationPlatform`, `mapOwnerInvitation`) | **OPEN** | **Yes** | Partial — UI displays non-delivery honesty copy. | No |
| `TD-SA04-003` | Stale Stage 4 warning/assumption text in `provisioning-dry-run.service.ts:834-836, 949, 1656-1658` claims real provisioning inserts a `MONTHLY` commercial profile; actual `startOrRetryProvisioning` enforces `commercialSubscriptionCreated: false`. | Low | `backend/src/modules/platform/provisioning-dry-run.service.ts` | **OPEN** | **Yes** | Yes (UX only) — UI discloses the actual Phase 87F commercial-separation contract alongside the dry-run output. | No |
| `TD-SA04-004` | Unexpected provisioning failures (`5xx`) write `platform_provisioning_jobs`, stage logs, and exceptions via `recordSanitizedFailureObservability()`, without emitting `platform.provisioning.failed` to `audit_logs`. | Low/Medium | `backend/src/modules/platform/` provisioning repository | **OPEN** | **Yes** | No — missing audit log row requires backend change. | No |
| `TD-SA04-005` | Provisioning history `SAFE_JOB_SELECT` omits `initiatedBy` actor ID; active-ledger idempotency replay returns `201` while expired-ledger DB-job replay returns `200`. | Low | `backend/src/modules/platform/` provisioning history/controller | **OPEN** | **Yes** | Partial — UI states explicitly that responsible operator ID is omitted by backend. | No |
| `TD-SA04-006` | `POST /organizations/:id/owner-invitations/resend` lacks `Idempotency-Key` middleware. | Medium | `backend/src/modules/platform/platform.routes.ts` | **OPEN** | **Yes** | Partial — UI sets `retries: 0`, `retryOnAuthRefresh: false`, and requires manual refresh on uncertain outcome. | No |
| `TD-SA04-007` | Provisioning implements local transactional PostgreSQL application provisioning only; cloud infrastructure (Kubernetes, per-tenant DBs, DNS, TLS, buckets, external email accounts, payment gateways) is unsupported. | Info / Architectural | Platform provisioning subsystem | **OPEN** *(accepted architectural boundary)* | Only if cloud-infra automation is required | Yes (disclosure) — UI clearly labels provisioning as local DB-only. | No *(unless multi-cluster automation is mandated)* |

---

## 3. Phase SA-05 — Platform Users, Canonical RBAC & Break-Glass

| Debt ID | Description | Severity | Affected Component | Current Status | Backend Correction Required? | Dashboard-Only Mitigation? | Blocks Production Use? |
| --- | --- | --- | --- | --- | :---: | --- | :---: |
| `TD-SA05-001` | `PlatformUsersIamRepository.updateOperator` ignores `patch.requireMfa` (omits `preferencesJson`) and lacks an actor-vs-target rank check on profile edits. | Medium | `backend/src/modules/platform/platform-users-iam.repository.ts:909-959` | **OPEN** | **Yes** | Partial — UI omits `requireMfa` from edit payload; rank bypass remains possible via direct API. | No *(recommended pre-GA)* |
| `TD-SA05-002` | `expireStaleBreakGlassSessions` marks expired rows without emitting `platform.break_glass.expired` audit events; `controller.listBreakGlass` ignores parsed `page`/`limit`. | Low/Medium | `backend/src/modules/platform/platform-users-iam.repository.ts:1691-1706` | **OPEN** | **Yes** | No — missing audit event and unpaginated list require backend change. | No |
| `TD-SA05-003` | Break-glass sessions are audited governance records **only**: zero runtime auth/RBAC middleware reads active break-glass rows to grant temporary privilege elevation or credentials; `secondApprovedBy` column is unused. | Medium/High | `backend/src/modules/platform/platform-users-iam.repository.ts` & auth/RBAC middleware (verified 0 consumers in SA-13) | **OPEN** | **Yes** *(if real break-glass elevation is required)* | Yes (honest labeling) — UI discloses governance-only semantics and never implies privilege elevation. | **Yes — if emergency privilege-elevation workflow is required for production ops** |
| `TD-SA05-004` | `GET /users` (`listOperators`) and `GET /iam/invitations` (`listOperatorInvitations`) omit pagination `meta` / total counts. | Low | `backend/src/modules/platform/platform-users-iam.repository.ts` | **OPEN** | **Yes** | Partial — UI avoids fabricating totals. | No |
| `TD-SA05-005` | `AuthRepository.transitionAccountStatus` lacks strict source-to-target status transition checks and an explicit `platform-owner-guard` advisory lock. | Medium | `backend/src/modules/auth/auth.repository.ts:4458-4605` | **OPEN** | **Yes** | Partial — UI shows only valid contextual lifecycle actions per current state. | No *(recommended pre-GA)* |
| `TD-SA05-006` | `createOrInviteOperator` lacks `Idempotency-Key` support and omits `emailDispatchStatus`. | Low/Medium | `backend/src/modules/platform/platform-users-iam.repository.ts` | **OPEN** | **Yes** | Partial — UI sets `retries: 0` and discloses non-delivery. | No |
| `TD-SA05-007` | No backend endpoints exist for admin-initiated MFA reset, admin recovery-code regeneration, or admin forced password reset for another operator. | Medium | `backend/src/modules/auth/` & `platform/` (verified absent in SA-13) | **OPEN** *(accepted limitation until built)* | **Yes** | Yes (honest omission) — UI never simulates admin MFA resets. | No *(operational runbook risk if operator loses MFA + recovery codes)* |
| `TD-SA05-008` | Non-auth IAM and platform API endpoints (`/users`, `/iam/*`, `/rbac/*`, `/audit/export`, `/monitoring/sweep`, mutations) lack general Redis-backed rate limiting (`SA-GAP-017`). | Medium | `backend/src/modules/platform/platform.routes.ts` | **OPEN** | **Yes** | No — API abuse protection requires backend/gateway rate limiting. | **Yes — for public-facing production deployment without WAF/gateway limits** |

---

## 4. Phase SA-06 — Plans, Modules, Features & Entitlements

| Debt ID | Description | Severity | Affected Component | Current Status | Backend Correction Required? | Dashboard-Only Mitigation? | Blocks Production Use? |
| --- | --- | --- | --- | --- | :---: | --- | :---: |
| `TD-SA06-001` | Missing Super Admin bulk `GET /tenants/:tenantId/entitlements` read endpoint and active-override UUID listing (`evaluate` is a CSRF-protected `POST` returning overrides without `id`/`startsAt`/`expiresAt`/`reason`). | Medium | `backend/src/modules/platform/platform.routes.ts` | **OPEN** | **Yes** | Partial — UI shows `subscriptionState`, single-target `evaluate`, and scoped entitlement audit; revocation requires override UUID. | No |
| `TD-SA06-002` | `GET /plans/compare` populates `includedFeatureKeys` with `feature_id` values (`feat_sis`) instead of canonical feature keys (`sisCore`). | Low/Medium | `backend/src/modules/platform/` plans comparison query | **OPEN** | **Yes** | Yes — UI resolves display labels carefully using live catalog IDs. | No |
| `TD-SA06-003` | `GET /plans/compare` omits non-`ACTIVE` plans and falls back to canonical snapshot arrays when persisted DB arrays are empty. | Low | `backend/src/modules/platform/` plans comparison query | **OPEN** | **Yes** | Partial — UI displays `ACTIVE`-only scope note. | No |
| `TD-SA06-004` | `GET /modules`, `/features`, `/addons`, `/plans` omit server-side pagination (`GET /features` ignores `status` query); `GET /approvals` omits `meta.total` and rejects `category`/`search` (`422`). | Low/Medium | `backend/src/modules/platform/platform.controller.ts` & schemas | **OPEN** | **Yes** | Partial — UI clearly labels loaded-page filtering and omits fake totals. | No |
| `TD-SA06-005` | `platform_plans` lacks an `is_system` DB column protecting canonical plan rows from edits/transitions at the database/service layer. | Low/Medium | `backend/src/infrastructure/database/schema/` & plans repository | **OPEN** | **Yes** | Partial — `PlanEditModal` displays an explicit warning banner when editing any of the 6 canonical plans. | No |

---

## 5. Phase SA-07 — Subscriptions, Billing & Non-Gateway Financial Operations

| Debt ID | Description | Severity | Affected Component | Current Status | Backend Correction Required? | Dashboard-Only Mitigation? | Blocks Production Use? |
| --- | --- | --- | --- | --- | :---: | --- | :---: |
| `TD-SA07-001` | `DELETE /subscriptions/:tenantId/addons/:id` queries `addon_id` instead of assignment row PK `id`, while `billingMapper.ts` only surfaces `assignment.id`. | Low/Medium | `backend/src/modules/platform/` subscriptions repository & mapper | **OPEN** | **Yes** | Yes — `platformBillingApi.removeTenantAddon` looks up and passes `addonId`. | No |
| `TD-SA07-002` | `POST /subscriptions/:tenantId/renew` throws `400 BadRequestError` (`"Cancelled subscriptions must be reactivated before renewal."`) on `CANCELLED` rows, contradicting `ALLOWED_SUBSCRIPTION_TRANSITIONS.CANCELLED = Set([])`. | Low | `backend/src/modules/platform/platform-plans-billing.repository.ts:3926` | **OPEN** | **Yes** | Partial — UI disables renewal on `CANCELLED` subscriptions. | No |
| `TD-SA07-003` | `cancel`, `suspend`, `reactivate`, `grace-period`, `addons`, `usage`, and `discounts` mutations lack `Idempotency-Key` middleware. | Medium | `backend/src/modules/platform/platform.routes.ts` | **OPEN** | **Yes** | Partial — UI enforces `retries: 0`, `retryOnAuthRefresh: false`, and manual refresh on uncertain outcome. | No |
| `TD-SA07-004` | Missing trial extend/end mutations, `/billing/renewals`, tax/discount edit/deactivate, credit-note apply/reverse, manual dunning trigger, invoice edit, multi-invoice allocation, and `GET /audit/logs` `meta.total`. | Medium | Platform billing API | **OPEN** | **Yes** | Yes (honest omission) — features stay unavailable, never simulated. | No *(unless required by commercial launch)* |
| `TD-SA07-005` | Billing notification outbox requeue resets rows to `PENDING` under `EMAIL_PROVIDER=dev` with no verifiable external delivery or bounce telemetry. | Medium | `backend/src/modules/platform/` billing notifications & env config | **OPEN** | **Yes** (+ real SMTP/provider env) | Partial — UI discloses unconfirmed delivery semantics. | **Yes — for live automated billing communications** *(plus empty payment gateways if online collection is required)* |
| `TD-SA07-006` | `billingIdempotency` middleware replays cached JSON with HTTP header `Idempotency-Replayed: true` while leaving `body.idempotentReplay: false` on `POST /subscriptions` (unlike invoice replay middleware). | Low | `backend/src/modules/platform/` idempotency middleware | **OPEN** | **Yes** | Yes — `platformBillingApi.ts` checks `meta.idempotencyReplayed \|\| bodyReplay`. | No |

---

## 6. Phase SA-08 — Approvals, Exceptions & Operations Queues

| Debt ID | Description | Severity | Affected Component | Current Status | Backend Correction Required? | Dashboard-Only Mitigation? | Blocks Production Use? |
| --- | --- | --- | --- | --- | :---: | --- | :---: |
| `TD-SA08-001` | `listApprovalsQuerySchema` rejects `category` & `search` (`422`) and controller omits `meta.total`, even though the repository supports `category`. *(Extends `TD-SA06-004`.)* | Medium | `backend/src/modules/platform/platform.schemas.ts:3521`, `platform.controller.ts:1322` | **OPEN** | **Yes** | Partial — UI labels `category`/`search` as loaded-page-only and omits fake totals. | No |
| `TD-SA08-002` | `monitoring/health` counts `pendingApprovals` via `IN ('PENDING', 'IN_REVIEW', 'ESCALATED')`, omitting `'INFO_REQUESTED'`. | Low/Medium | `backend/src/modules/platform/platform-oversight-monitoring-audit.repository.ts:245` | **OPEN** | **Yes** | Partial — `platformOverviewMapper.ts` adds a `sourceNote` disclosing when `INFO_REQUESTED` rows exist. | No |
| `TD-SA08-003` | `POST /approvals`, `POST /exceptions`, and `PATCH /exceptions/:id` lack `Idempotency-Key` middleware, and `PATCH /exceptions/:id` lacks `If-Match`/ETag optimistic concurrency checks. | Medium | `backend/src/modules/platform/platform.routes.ts` | **OPEN** | **Yes** | Partial — UI sets `retries: 0`, `retryOnAuthRefresh: false`, and requires manual refresh. | No |
| `TD-SA08-004` | `updateException` has no server-side status transition state machine, no mandatory `resolutionNotes`, and no exception retry/remediation endpoint. | Medium | `backend/src/modules/platform/platform-provisioning-approvals-exceptions.repository.ts` | **OPEN** | **Yes** | Partial — UI enforces rationale + confirmation for `ESCALATED`/`RESOLVED`/`DISMISSED` and omits fake Retry buttons. | No |
| `TD-SA08-005` | Approval and exception DTOs return raw actor UUIDs without safe display projections; no backend API exists for Customer Success / Operational Follow-Up Tasks (`csTasks`). | Low | Platform approvals/exceptions DTOs | **OPEN** | **Yes** | Partial — UI resolves operator names only when caller holds `iam.users.read`; tasks tab stays Unavailable. | No |

---

## 7. Phase SA-09 — Support Desk & Support Access Grants

| Debt ID | Description | Severity | Affected Component | Current Status | Backend Correction Required? | Dashboard-Only Mitigation? | Blocks Production Use? |
| --- | --- | --- | --- | --- | :---: | --- | :---: |
| `TD-SA09-001` | Omitted `?permission=` on `GET /support/tickets/:id/inspect` defaults to unregistered `"organizations.view"` instead of `"organization.view"`, causing `403 SUPPORT_ACCESS_REQUIRED`. | **High** | `backend/src/modules/platform/platform.controller.ts:1458` (verified in SA-13) | **OPEN** | **Yes** | Partial — UI always passes explicit valid `?permission=organization.view` (does not fix direct API callers). | No *(workaround active in UI; direct API callers still fail)* |
| **`TD-SA09-002`** | **CRITICAL SECURITY DEFECT:** `inspectTenantUnderTicketGrant()` accepts **any** active support grant for `(actor.userId, ticket.tenantId)` covering `requiredPermission` + `campusId` without independently verifying `grant.ticketReference === ticket.ticketNumber` or `grant.id === ticket.supportAccessGrantId`. | **High / Critical** | `backend/src/modules/platform/platform-support.repository.ts:624-649` (verified in SA-13) | **OPEN — UNRESOLVED** | **YES — Mandatory** | **No** — UI warning/context check does **not** protect against direct API access or crafted requests. | **YES — HARD PRODUCTION BLOCKER** |
| `TD-SA09-003` | `GET /support/tickets` omits `meta.total`, ignores `search`, and does not forward `priority`, `category`, `assignee`, `date`, or `sort`. | Medium | `backend/src/modules/platform/platform.controller.ts:1404` | **OPEN** | **Yes** | Partial — UI labels extra filters as `"Loaded Page Only"` and omits fake totals. | No |
| `TD-SA09-004` | `rejectOrRevokeSupportAccessGrant` lacks a current-status guard for terminal states (`REJECTED`/`REVOKED`/`EXPIRED`); `GET /rbac/support-access` caps at 100 unpaginated without UUID query validation. | Medium | `backend/src/modules/rbac/rbac.repository.ts:3924`, `rbac.controller.ts:583` | **OPEN** | **Yes** | Partial — UI gates status transitions on loaded state. | No *(recommended pre-GA)* |
| `TD-SA09-005` | `updateTicketPlatform` / `addTicketMessagePlatform` lack status transition matrix, backend `support.tickets.escalate` check (checks `support.tickets.manage` only), `Idempotency-Key`, `If-Match`, `FOR UPDATE`, `category`/`severity` edits, and grant-tenant validation. | Medium | `backend/src/modules/platform/platform-support.repository.ts` | **OPEN** | **Yes** | Partial — UI gates escalation on `support.tickets.escalate` and reloads after writes. | No *(recommended pre-GA)* |
| `TD-SA09-006` | `createTicketPlatform` ignores `sla.isActive`; `upsertSlaPolicy` lacks `resolutionMinutes >= firstResponseMinutes` check; no business-hours calendar, pause/resume, or authoritative computed ticket breach field. | Low/Medium | `backend/src/modules/platform/platform-support.repository.ts` | **OPEN** | **Yes** | Partial — UI enforces ordering and labels browser-clock SLA comparisons `"Informational"`. | No |
| `TD-SA09-007` | Zero outbound email/outbox dispatch on ticket replies; `GET /rbac/audit-logs` lacks `targetSupportGrantId`/`targetTenantId` filters; zero APIs for CS accounts/tasks/KB/admin CSAT; raw actor/org UUIDs. | Low/Medium | `platform-support.repository.ts`, `rbac.repository.ts` | **OPEN** | **Yes** | Partial — honest UI disclosures and Unavailable Modules tab. | No |
| `TD-SA09-008` | OpenAPI omits `/support/tickets/:id/inspect` and `/rbac/support-access` query/approve schemas; `campusId` not UUID-validated in controller. | Low | `platform.openapi.ts`, `docs/openapi.ts`, `platform.controller.ts:1458` | **OPEN** | **Yes** | Partial — client validates UUIDs before sending. | No |

---

## 8. Phase SA-10 — Audit Logs & Export Receipts

| Debt ID | Description | Severity | Affected Component | Current Status | Backend Correction Required? | Dashboard-Only Mitigation? | Blocks Production Use? |
| --- | --- | --- | --- | --- | :---: | --- | :---: |
| `TD-SA10-001` | `GET /audit/export` silently ignores `actorType` and `outcome` in SQL while saving them in `platform_audit_exports.filters`, caps rows at `.limit(200)` with no truncation header, uses non-strict query schema without `from <= to`, and inserts DB rows on `GET`. | **Medium/High** | `backend/src/modules/platform/platform.controller.ts:1700-1709`, `platform-oversight-monitoring-audit.repository.ts:102-151` (verified in SA-13) | **OPEN** | **Yes** | Partial — UI excludes ignored filters, warns on GET write side effect and 200-row cap, disables retries. | **Yes — for regulatory/compliance export completeness** |
| `TD-SA10-002` | `GET /audit/logs` omits `meta.total`, enforces exact `eq` match on `action`/`resourceType`, rejects `search`/`status`/`category`/`severity`/`sortBy` (`422`), hardcodes sort order, and omits display names. | Medium | `platform.schemas.ts:3637`, `platform-oversight-monitoring-audit.repository.ts:57-99` | **OPEN** | **Yes** | Partial — UI separates server vs loaded-page filters and avoids fake totals. | No |
| `TD-SA10-003` | No `GET /audit/logs/:id` single-event detail endpoint. | Low/Medium | `backend/src/modules/platform/platform.routes.ts` | **OPEN** | **Yes** | Yes — UI inspects safe projected loaded-row snapshot. | No |
| `TD-SA10-004` | `redactSensitiveValue()` omits PII/session/raw-container keys (`email`, `phone`, `address`, `dob`, `sessionid`, `requestbody`, `responsebody`, `headers`, `credential`), and `GET /audit/logs` returns raw `ipAddress` and `userAgent`. | **Medium** *(Privacy/Compliance)* | `backend/src/common/utils/redaction.ts:180-254`, `platform-oversight-monitoring-audit.repository.ts:86-97` (verified in SA-13) | **OPEN** | **Yes** | Partial — dashboard applies strict `.strip()` projection and deep metadata redaction; **raw backend HTTP response still leaks fields to API callers**. | **Yes — for strict GDPR/NDPA data-minimization compliance** |
| `TD-SA10-005` | Disjoint audit tables (`audit_events` vs `permission_audit_logs` vs `platform_entitlement_audit_logs` vs `platform_audit_exports`); `GET /audit/exports` caps at 50 unpaginated; `GET /rbac/audit-logs` caps at 200 unpaginated, lacks `tenantId`/`targetSupportGrantId` filters, omits explicit `redactSensitiveValue()`, and relies on DB RLS without explicit `eq(pool, "PLATFORM")`. | Medium | `rbac.repository.ts:4369-4393`, `platform-oversight-monitoring-audit.repository.ts:224-232` | **OPEN** | **Yes** | Partial — separate tabs + client-side redaction + disclosure. | No |
| `TD-SA10-006` | Upstream audit coverage gaps (`TD-SA03-002/003`, `TD-SA04-002/004`, `TD-SA05-002`) and critical `TD-SA09-002` defect remain unresolved. | **High** *(inherits `TD-SA09-002`)* | Upstream platform repositories | **OPEN** | **Yes** | No — audit completeness requires upstream backend emitters. | **Yes — inherits `TD-SA09-002`** |
| `TD-SA10-007` | OpenAPI omits `GET /audit/export` `.limit(200)` & ignored-filter behavior; no backend APIs for platform-wide security-event triage, compliance controls inventory, evidence remediation, or retention/legal holds. | Low/Medium | `platform.openapi.ts:439-470, 1745` | **OPEN** | **Yes** | Yes (honest omission) — `Unavailable Modules` tab. | No |

---

## 9. Phase SA-11 — Communications, Platform Settings & Integrations

| Debt ID | Description | Severity | Affected Component | Current Status | Backend Correction Required? | Dashboard-Only Mitigation? | Blocks Production Use? |
| --- | --- | --- | --- | --- | :---: | --- | :---: |
| `TD-SA11-001` | `dispatchNoticeDeliveries()` calls `sendGenericNotificationEmail()` instead of receipt-aware variant, falsely marking `EMAIL` and immediate `IN_APP` rows as `DELIVERED` (even under `EMAIL_PROVIDER=dev`), and stores raw `contactEmail` in `recipient`. | **High** | `backend/src/modules/platform/platform-notices-integrations.repository.ts:282-320` | **OPEN** | **Yes** | Partial — UI relabels statuses honestly (`Recorded (In-App Row)` / `Unconfirmed Email Dispatch`) and masks emails. | **Yes — for reliable production notice delivery & email privacy** |
| `TD-SA11-002` | `publishNotice()` permits republishing already-`PUBLISHED` notices (duplicate rows/emails); `PLATFORM_OPERATORS` emits 0 delivery rows; `updateNoticeSchema` has no route; no archive/delete/pagination/idempotency. | Medium | `platform-notices-integrations.repository.ts:212-264`, `platform.schemas.ts:3331`, `platform.routes.ts:1122-1143` | **OPEN** | **Yes** | Partial — UI restricts publish action to `DRAFT`/`SCHEDULED`. | No |
| `TD-SA11-003` | `PUT /settings/:key` accepts arbitrary keys and unvalidated JSON values without per-key schema validation, internal migration-marker (`0162`) protection, `If-Match`, or audit diff payload; mandatory MFA for 6 roles enforced statically outside `security_session_policy`. | **Medium/High** | `platform-oversight-monitoring-audit.repository.ts:545-620`, `platform.schemas.ts:85,3375` | **OPEN** | **Yes** | Partial — UI provides typed forms for 4 known keys, locks migration markers read-only, and blocks secret keys/URIs. | **Yes — direct API callers can corrupt arbitrary settings or markers** |
| `TD-SA11-004` | `runIntegrationHealthCheck()` checks stored DB columns only and hardcodes `latencyMs: 5` (no external probe). | Medium | `platform-notices-integrations.repository.ts:854-926` | **OPEN** | **Yes** | Yes (honest labeling) — UI labels action `Evaluate Stored Status (Local Only)`. | No |
| `TD-SA11-005` | `reconnectIntegration()` overwrites DB status to `CONNECTED`/`AUTHORIZED`/`HEALTHY` without OAuth or external check; `upsertTenantIntegration()` allows forging `CONNECTED`/`AUTHORIZED`; `publishSafeTenantProviderStates()` has zero runtime callers. | **High** | `platform-notices-integrations.repository.ts:723-1020` | **OPEN** | **Yes** | Partial — UI **withholds `reconnect`**, excludes payment gateways, and blocks forging `CONNECTED`/`AUTHORIZED` (direct API still vulnerable). | **Yes — for production third-party integration integrity** |
| `TD-SA11-006` | `platform_api_clients` has zero runtime auth middleware consumers in `backend/src/`; no key rotation or pagination. | Medium | `platform-notices-integrations.repository.ts:1091-1255` | **OPEN** | **Yes** | Yes (disclosure) — registry-only disclosure shown in UI. | No *(unless external API-key access is required)* |
| `TD-SA11-007` | `testDispatchWebhook()` double-hashes HMAC-SHA256 with SHA-256, omits timestamp/replay header, falls back to `""` on null decrypt, triggers synchronous outbound HTTPS POST; no fan-out worker, rotation, delete, or retry API. | **Medium/High** | `platform-notices-integrations.repository.ts:1544-1645` | **OPEN** | **Yes** | Partial — explicit confirmation modal and signature caveat. | No *(blocks real production webhook subscribers until fixed)* |
| `TD-SA11-008` | OpenAPI DTO drift vs repository shapes on integration logs, health check, and webhook test; list routes ignore `healthStatus`/`page`/`limit`/`search`; deliveries capped at `.limit(50)`. | Low/Medium | `platform.openapi.ts:1214-1735` | **OPEN** | **Yes** | Yes — `.strip()` schemas match runtime shapes. | No |
| `TD-SA11-009` | Backend `maskSecretFields` has limited coverage; client applies defense-in-depth redaction across settings, integration metadata, logs, webhook payloads/errors, and notice emails. | Low/Medium | `platform-notices-integrations.repository.ts` | **OPEN** | **Yes** | Partial — UI redaction active. | No |

---

## 10. Phase SA-12 — Data Governance, Privacy, System Health & Monitoring

| Debt ID | Description | Severity | Affected Component | Current Status | Backend Correction Required? | Dashboard-Only Mitigation? | Blocks Production Use? |
| --- | --- | --- | --- | --- | :---: | --- | :---: |
| `TD-SA12-001` | `GET /privacy/escalations` runs `syncEscalationsFromTenantIncidentsTx()` inserting up to 100 rows on `GET`; posture and oversight `GET`s insert audit rows. | Medium | `backend/src/modules/privacy/privacy-platform.repository.ts:738, 794` (verified in SA-13) | **OPEN** | **Yes** | Partial — Escalations tab lazy-loads on explicit click only; zero auto-polling; notice banner. | No *(operational side-effect caveat)* |
| `TD-SA12-002` | `updateEscalation` accepts `containmentActions` in schema but silently drops it in `.set()`; lacks status transition state machine, `If-Match`, and clears/retains stale `resolvedAt` improperly. | **Medium/High** | `privacy-platform.repository.ts`, `privacy.schemas.ts:723` | **OPEN** | **Yes** | Partial — `containmentActions` omitted from client schema & UI; transition guidance & confirmation. | No *(recommended pre-GA for incident governance)* |
| `TD-SA12-003` | Missing tenant `privacy_settings` silently defaults to `"NDPA_NG"` / `30` days / `72` hours instead of null/unconfigured. | Medium | `privacy-platform.repository.ts:496-497, 899-903` | **OPEN** | **Yes** | Partial — explicit fallback warning banner on Posture tab. | No |
| `TD-SA12-004` | `upsertJurisdiction` and `upsertPlatformProcessor` overwrite by `ilike(code)` without `If-Match`; `configJson` is unvalidated server-side. | Medium | `privacy-platform.repository.ts` | **OPEN** | **Yes** | Partial — overwrite confirmation + client secret-key/URI rejection. | No |
| `TD-SA12-005` | `monitoring/health` performs a blocking Redis `KEYS` scan; `notificationsSummary` samples 25 tenants yet sums snapshots globally; PG failure throws `500` instead of returning degraded health status. | **Medium/High** | `platform-oversight-monitoring-audit.repository.ts:307-357` | **OPEN** | **Yes** | Partial — explicit scope-mismatch caveat; manual refresh only (zero polling). | **Yes — blocking Redis `KEYS` degrades production Redis under scale** |
| `TD-SA12-006` | `monitoring/incidents` is unpaginated, lacks status transition state machine, `If-Match`, idempotency, notes/ack API, and leaves stale `resolvedAt` on reopen. | Medium | `platform-oversight-monitoring-audit.repository.ts:401-543` | **OPEN** | **Yes** | Partial — loaded-count label, guided transitions, confirmation, `retries: 0`. | No |
| `TD-SA12-007` | `POST /monitoring/sweep` hides 3 extra billing permissions (`billing.subscriptions.manage`, `billing.payments.manage`, `billing.refunds.approve`) inside service layer beyond route's `system.workers.manage`, and executes cross-domain financial/dunning/refund/email recovery tasks under `/monitoring/`. | **Medium** *(High UX/auth risk if exposed)* | `platform.routes.ts:1241`, `platform.service.ts:1100` (verified in SA-13) | **OPEN** | **Yes** | **Yes (withheld)** — UI never invokes `POST /monitoring/sweep` and displays a 4-permission readout under Controls tab. | **Yes — direct misuse triggers financial/email side effects; refactor before exposing** |
| `TD-SA12-008` | `refreshTenantUsageSnapshot()` has **zero runtime callers** anywhere in `backend/src/`, so snapshot-derived oversight and notification counts stay `0` unless refreshed externally. | Medium | `platform-oversight-monitoring-audit.repository.ts:656-733` (verified 0 callers in SA-13) | **OPEN** | **Yes** | Partial — marked `Snapshot (Unscheduled)` across `/system-health`, `/data-governance`, and all 3 standalone oversight pages. | No *(operational telemetry incomplete)* |

---

## 11. Consolidated Production-Blocker Priorities (Recommended Backend Remediation Order)

1. **P0 Security Blocker:** Fix **`TD-SA09-002`** (enforce ticket-to-grant binding inside `inspectTenantUnderTicketGrant`) + **`TD-SA09-001`** (fix default `"organizations.view"` → `"organization.view"`).
2. **P0/P1 Auth & Abuse Hardening:** Implement **`TD-SA05-008` / `SA-GAP-017`** (Redis-backed rate limiting on non-auth `/api/platform/v1/*` routes) and resolve **`TD-SA11-005`** (remove/guard fake `reconnect` and `CONNECTED`/`AUTHORIZED` forging on `upsertTenantIntegration`).
3. **P1 Privacy & Audit Integrity:** Fix **`TD-SA10-004`** (audit metadata redaction & raw IP/UA minimization), **`TD-SA10-001`** (`GET /audit/export` ignored filters, 200-row cap, and GET write semantics), and **`TD-SA11-003`** (per-key settings schema validation & migration-marker protection).
4. **P1 Operational Reliability & Delivery:** Fix **`TD-SA12-005`** (replace blocking Redis `KEYS` with `SCAN`/counters; fix `notificationsSummary` scope & degraded health return), **`TD-SA12-007`** (decouple/refactor `POST /monitoring/sweep`), **`TD-SA11-001`** / **`TD-SA07-005`** (real email provider + receipt-aware notice delivery), and **`TD-SA12-008`** (schedule `refreshTenantUsageSnapshot()`).
5. **P1 Conditional Capability Decisions:** **`TD-SA05-003`** (decide whether break-glass stays governance-only or needs real elevation), **`TD-SA05-007`** (admin MFA-reset runbook/endpoint), and real payment gateway credentials/webhooks if online billing collection is required.
6. **P2 Hygiene & Contract Fixes:** `SA-GAP-005` (`isReporting` mapper), `SA-GAP-006` (`plan_starter` fallback), `TD-SA03-001`–`003`, `TD-SA04-001`–`006`, `TD-SA05-001`/`002`/`004`/`005`/`006`, `TD-SA06-001`–`005`, `TD-SA07-001`–`004`/`006`, `TD-SA08-001`–`005`, `TD-SA09-003`–`008`, `TD-SA10-002`/`003`/`005`/`007`, `TD-SA11-002`/`004`/`006`–`009`, `TD-SA12-001`–`004`/`006`.
