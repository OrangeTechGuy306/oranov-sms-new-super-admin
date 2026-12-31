# Phase SA-04 — Pre-Implementation Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-04 — Tenant Lifecycle, Onboarding & Local Provisioning Integration  
**Date:** 2026-12-30  
**Primary Repository (Authorized):** `/Users/mac/Documents/projects/react/sms/dashboard` (`main` @ `4b1c514610864b18339d40f3fc77a8db91c92633`)  
**Read-Only Repositories:**
- `/Users/mac/Documents/projects/react/sms/backend` (`main` @ `6d9a12481bb0726f15ccf8a2af2531c0ad3133df`)
- `/Users/mac/Documents/projects/react/sms/frontend` (`main` @ `6b49e341582f0e877db0b8bcc57ea1c8201de8e7`)

---

## 1. Starting Repository State

| Repository | Branch | HEAD | Working Tree Summary |
| --- | --- | --- | --- |
| `dashboard/` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | 33 modified tracked files, 18 untracked entries (preserved SA-01, SA-02, SA-03 work) |
| `backend/` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | 19 modified tracked files, 35 untracked entries (pre-existing W13–W18 / SA-00 docs & code; strictly read-only) |
| `frontend/` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | Clean (`0` modified, `0` untracked; strictly untouched) |

---

## 2. Existing Implementation Inventory (`dashboard/`)

### Already Integrated & Preserved (SA-01, SA-02, SA-03, Phase 87I, Phase 87K)
- **Authentication, MFA, Refresh & CSRF (SA-01):** `lib/api/platformApiClient.ts` (`sms_platform_csrf` → `X-CSRF-Token`, single-flight 401 refresh, `retryOnAuthRefresh: false` support, CSRF token error redaction), `lib/api/dataSource.ts` (`PlatformApiError.isCsrfError()`, `getPlatformDataSourceMode()` hard-locked to `'api'` in production).
- **Organizations Directory & Management (SA-03):**
  - `app/organizations/page.tsx` (`OrganizationsDirectoryLiveView`, `OrganizationRegistrationReviewsPanel`)
  - `app/organizations/new/page.tsx` (`OrganizationCreationLiveView` with `Idempotency-Key` + replay)
  - `app/organizations/[organizationId]/page.tsx` (runtime `<Suspense>` dynamic route, fixture `generateStaticParams()` removed)
  - `app/organizations/[organizationId]/OrganizationDetailsClient.tsx` (routes `api`/prod to `OrganizationDetailsLiveView`, explicit non-prod mock mode to `OrganizationDetailsMockView`)
  - `components/organizations/OrganizationProfileEditCard.tsx` (`PATCH /tenants/:tenantId`)
  - `components/organizations/OrganizationLifecycleModal.tsx` (`POST /organizations/:organizationId/lifecycle/transition` with exact 12-state backend transition matrix)
  - `components/organizations/CreateCampusModal.tsx` (`POST /tenants/:tenantId/campuses`)
  - `components/organizations/RegistrationReviewModal.tsx` (`POST /registrations`, `POST /registrations/:tenantId/decide`)
- **Existing Provisioning Modules (Phase 87I / 87K — already real API-backed):**
  - `components/organizations/ProvisioningDryRunPanel.tsx` + `hooks/useProvisioningDryRun.ts` + `lib/organizations/provisioningDryRunMapper.ts`
  - `components/organizations/ProvisioningExecutionPanel.tsx` + `hooks/useProvisioningExecution.ts` + `lib/organizations/provisioningExecutionMapper.ts` + `lib/organizations/provisioningExecutionIdempotency.ts`
  - `hooks/usePlatformOrganizationDetails.ts` (loads org detail, subscription, plans, invoices, provisioning history, lifecycle events, owner invitations, registration review, support tickets, exceptions, approvals, audit logs)
  - `lib/organizations/organizationDetailsMapper.ts`

### Gaps Remaining for SA-04
1. **Owner invitations are read-only:** `platformService` has `listOrganizationOwnerInvitations()` only. `resend` and `revoke` endpoints are not wired; `OrganizationDetailsLiveView.tsx` Tab 4 (`profile`) displays *"Resend and revoke actions are excluded in this phase."*
2. **Owner invitation status mapping & visibility on Onboarding tab:** `getStatusBadgeVariant()` in `lib/utils/formatters.ts` lacks explicit mappings for `accepted`, `revoked`, `compensating`, and `compensated`. Tab 8 (`onboarding`) does not summarize owner invitation status or provisioning completion distinctly from tenant activation, and does not link directly to the relevant sections/actions.
3. **CSRF `403` misclassification in provisioning hooks:** `classifyProvisioningDryRunError()` and `classifyProvisioningExecutionError()` treat every HTTP `403` as permanent RBAC `permission_denied` and lock `backendDenied: true` instead of checking `error.isCsrfError()` first with safe page-refresh recovery and zero blind replay.
4. **Provisioning dry-run staleness detection across local org mutations:** When an operator edits metadata, adds a campus, approves registration, transitions lifecycle, or resends/revokes an owner invitation after running a dry-run on the same page, `OrganizationDetailsLiveView` does not mark the earlier dry-run preview stale or prompt revalidation.
5. **Provisioning history pagination & identifiers:** `mapProvisioningHistoryDto()` drops `dto.pagination` returned by `GET /tenants/:tenantId/provisioning`. `usePlatformOrganizationDetails` has no `page` state for provisioning history. `OrganizationDetailsLiveView` truncates job IDs to `job.id.slice(0, 8)`, omits a dedicated Refresh button in the history card, omits pagination controls, and omits stage-log truncation disclosure.
6. **Local vs external provisioning boundary & backend dry-run copy drift:** `ProvisioningExecutionPanel` / `ProvisioningDryRunPanel` should explicitly clarify that provisioning is **local transactional PostgreSQL application setup** (not cloud K8s/DNS/TLS/storage/payment-gateway/external email infra), and note that real provisioning Stage 4 enforces `commercialSubscriptionCreated: false` despite outdated warning/assumption text in backend `provisioning-dry-run.service.ts`.
7. **Defense-in-depth simulator guard in `PlatformStore` / `PlatformStoreContext`:** `platformStore.runSimulatedProvisioning()`, `resetSimulatedProvisioning()`, and `getSimulatedEvents()` (and context wrappers) currently do not short-circuit when `getPlatformDataSourceMode() === 'api'`.

---

## 3. Verified Backend API Contract Inventory

All routes verified directly from Express routers, controllers, schemas, services, and repositories in `backend/src/` (not from OpenAPI alone).

### 3.1 Owner Invitations (`backend/src/modules/organization/`)
Mounted at `/api/platform/v1/organizations` (`backend/src/routes/platform.routes.ts:75`).

| Method & Route | Authz Permission | Request Schema | Response Schema | Error Codes & Behavior | Audit & Idempotency |
| --- | --- | --- | --- | --- | --- |
| `GET /api/platform/v1/organizations/:organizationId/owner-invitations` | `organizations.read` | Path UUID `organizationId` | `{ items: OrganizationOwnerInvitationDto[] }` (`id`, `tenantId`, `tenantUserId`, `membershipId`, `invitedEmail`, `status` [`PENDING`\|`ACCEPTED`\|`REVOKED`\|`EXPIRED`], `expiresAt`, `lastSentAt`, `resendCount`, `acceptedAt`, `revokedAt`, `revocationReason`, `createdAt`). `EXPIRED` is computed dynamically when DB `status='PENDING'` and `expiresAt <= now`. **Omits** `emailDispatchStatus`, `dispatchAttemptCount`, `dispatchLastErrorCode`, `dispatchedAt`. | `401`, `403`, `404 TENANT_NOT_FOUND`, `422` | Read-only. |
| `POST /api/platform/v1/organizations/:organizationId/owner-invitations/resend` | `organizations.lifecycle.manage` (middleware + TX `FOR SHARE`) | Strict body `{ invitationId?: uuid }` | `200 OK` returning newly created `OrganizationOwnerInvitationDto` (`status: 'PENDING'`, new token hash, `resendCount + 1`, new `expiresAt`). Does **not** expose token, URL, or `emailDispatchStatus`. | `401`, `403` (RBAC or CSRF), `404` (org, target user, or no eligible owner), `409` (`ACCEPTED` invite or `SUSPENDED`/`DEACTIVATED`/`LOCKED` owner user), `422`, `429`, `500`. | **Not idempotent** (no `Idempotency-Key` middleware). Supersedes/revokes all `PENDING` rows for that user, inserts new row with new token hash, triggers best-effort post-commit `dispatchOwnerInviteEmail()` (swallows errors — delivery is **not** confirmed). Audits `platform.organization.owner_invitation_resent` (and `..._denied` on authz denial). |
| `POST /api/platform/v1/organizations/:organizationId/owner-invitations/:invitationId/revoke` | `organizations.lifecycle.manage` (middleware + TX `FOR SHARE`) | Strict body `{ reason?: string (3..500, default "Revoked by platform administrator") }` | `200 OK` returning `OrganizationOwnerInvitationDto` (`status: 'REVOKED'`). | `401`, `403` (RBAC or CSRF), `404` (invitation not found for org), `409` (`ACCEPTED` invitation cannot be revoked), `422`, `500`. | DB mutation is idempotent if already `REVOKED` (returns existing row `200 OK` without extra audit row). Otherwise cancels email dispatch (`CANCELLED`) and audits `platform.organization.owner_invitation_revoked` (`..._denied` on authz denial). |

*Note:* Public tenant endpoints `GET /owner-invitations/verify` and `POST /owner-invitations/accept` are tenant-facing and NOT called by Super Admin Dashboard.

### 3.2 Provisioning (`backend/src/modules/platform/`)
Mounted at `/api/platform/v1` (`platform.routes.ts:919-946`, always wired via `platform.module.ts:159,167`).

| Method & Route | Authz Permission | Request Schema | Response Schema | Semantics, Side Effects & Errors | Idempotency & Audit |
| --- | --- | --- | --- | --- | --- |
| `POST /api/platform/v1/tenants/:tenantId/provisioning/dry-run` | `tenants.provisioning.dry_run` | Strict body `{ planIdOverride?: string }` (dashboard sends `{}`) | Strict `ProvisioningDryRunResponse` (`simulationId`, `tenantId`, `organizationName`, `evaluatedAt`, `simulationStatus` [`CLEAR_TO_PROCEED`\|`PROCEED_WITH_WARNINGS`\|`BLOCKED`], `overallReadiness`, `canProceed`, `blockers[]`, `warnings[]`, `recommendedActions[]`, `stages[8]`, `assumptions[]`, `sideEffects: false`) | **Strictly read-only**: executes inside `platformDal.read()` and asserts `current_setting('transaction_read_only') === 'on'`. No locks, no temp rows, no audit events, no Redis writes. Errors: `400`, `401`, `403` (RBAC/CSRF), `404 TENANT_NOT_FOUND`, `422`, `500`. | None (no idempotency middleware). |
| `POST /api/platform/v1/tenants/:tenantId/provisioning` | `tenants.provisioning.execute` (middleware + TX `FOR SHARE`) | Strict body `{ planId?: string, primaryCampusName?: string }` (dashboard sends `{}`). Mandatory header `Idempotency-Key` (`8..128`, `[A-Za-z0-9._:-]`). | `201` (initial commit) or `200`/`201` (replay, `Idempotency-Replayed: true`): `{ job, stageLogs[], idempotentReplay, commercialSubscriptionCreated: false, hasCommercialSubscription, subscriptionSetupStatus, baselineSubscriptionStatus, planId, readiness: { scorePercent, isReadyForActivation, canAutoActivate: false, missingRequiredItems }, ownerInvitationDispatch: { action, dispatchStatus } }` | **Single atomic PostgreSQL transaction** with `pg_try_advisory_xact_lock`. Local application provisioning only (onboarding row, settings row, fallback MAIN campus if none exist, baseline `tenant_subscriptions` row if missing — **never** commercial profile/invoice/payment, tenant RBAC roles/epoch, numbering policy check, owner invite dispatch scheduling, onboarding completeness update, job + 8 stage logs). Post-commit: best-effort Redis RBAC cache invalidation & invite dispatch. Does **not** auto-activate tenant. Errors: `400`, `401`, `403` (RBAC/CSRF), `404`, `409` (`IDEMPOTENCY_IN_PROGRESS`, `IDEMPOTENCY_KEY_CONFLICT`, terminal lifecycle, `SUSPENDED`/`CANCELLED` subscription, plan mismatch), `422`, `500`. | Durable PG ledger (`platform_idempotency_records`, 24h TTL) + Redis fast-path. Audits `platform.provisioning.completed` and `platform.provisioning.start_denied`. **Unexpected 5xx** writes `FAILED` job + stage log + `platform_operational_exceptions` (no `audit_logs` row). |
| `GET /api/platform/v1/tenants/:tenantId/provisioning` | `organizations.read` | Strict query `{ page: 1.. (default 1), limit: 1..100 (default 25), stageLogsLimit: 1..500 (default 200) }` | `{ jobs[], stageLogs[], pagination: { page, limit, stageLogsLimit, totalJobs, totalStageLogs, totalPages, hasMore } }`. Status enum: `PENDING`, `IN_PROGRESS`, `COMPLETED`, `FAILED`, `COMPENSATING`, `COMPENSATED`. `SAFE_JOB_SELECT` omits `initiatedBy` (actor), `idempotencyKey`, and `requestedPayload`. | `401`, `403`, `404`, `422`, `500`. | Read-only. |
| `GET /api/platform/v1/tenants/:tenantId/readiness` | `tenants.readiness.evaluate` | Path UUID `tenantId` | `tenantReadinessResponseSchema` (`completeness`, `simulationStatus`, `canProceed`, `subscriptionSetupStatus`, `latestProvisioningJob`) | Read-only (`platformDal.read`), returns summarized view of same evaluator as dry-run. Dashboard continues to rely on core `GET /organizations/:id` readiness + full 8-stage `POST .../dry-run` (preserves Phase 87I invariant tested in `organization-details-integration.test.ts`). | Read-only. |

### 3.3 Already-Integrated Lifecycle & Onboarding Endpoints (SA-03)
- `POST /api/platform/v1/organizations/:organizationId/lifecycle/transition` (`organizations.lifecycle.manage`)
- `GET /api/platform/v1/tenants/:tenantId/lifecycle-events` (`organizations.read`)
- `GET /api/platform/v1/registrations`, `POST /api/platform/v1/registrations`, `POST /api/platform/v1/registrations/:tenantId/decide`

---

## 4. Provisioning Simulator Dependency Map

| File | Category | Classification & Action |
| --- | --- | --- |
| `dashboard/lib/provisioning/simulator.ts` | Mock/demo simulation engine | **Explicit mock/demo mode** — preserve untouched. |
| `dashboard/components/readiness/ReadinessAndProvisioningPanel.tsx` | Mock UI component | **Explicit mock/demo mode** — only rendered inside `OrganizationDetailsMockView` when `NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`. Preserve untouched. |
| `dashboard/app/organizations/[organizationId]/OrganizationDetailsClient.tsx` | Mode switch | Gates live vs mock via `NODE_ENV === 'production' || getPlatformDataSourceMode() === 'api'`. Already clean. |
| `dashboard/lib/data/platform-store.ts` | Mock store | Imports `simulator.ts` for `runSimulatedProvisioning`, `resetSimulatedProvisioning`, `getSimulatedEvents`. **Action:** add explicit `getPlatformDataSourceMode() === 'api'` fail-closed guards so API mode can never read or write simulated provisioning state through the store. |
| `dashboard/components/providers/PlatformStoreContext.tsx` | Store context | Type-imports `SimulatedProvisioningEvent` and wraps the 3 store methods. **Action:** add explicit `getPlatformDataSourceMode() === 'api'` fail-closed guards on `getSimulatedEvents`, `runSimulatedProvisioning`, `resetSimulatedProvisioning`. |
| `dashboard/components/organizations/OrganizationDetailsLiveView.tsx` | Live API view | **Zero** simulator imports or references. Verified clean. |
| `dashboard/components/organizations/ProvisioningDryRunPanel.tsx`, `hooks/useProvisioningDryRun.ts`, `lib/organizations/provisioningDryRunMapper.ts` | Live API dry-run | **Zero** simulator imports or references. Verified clean. |
| `dashboard/components/organizations/ProvisioningExecutionPanel.tsx`, `hooks/useProvisioningExecution.ts`, `lib/organizations/provisioningExecutionMapper.ts`, `lib/organizations/provisioningExecutionIdempotency.ts` | Live API execution | **Zero** simulator imports or references. Verified clean. |
| `dashboard/tests/p05TenantLifecycleOnboardingProvisioning.test.ts`, `dashboard/tests/tenant-lifecycle.test.ts` | Mock-mode tests | Legitimate unit tests for simulator in mock mode. Preserve untouched. |
| `dashboard/tests/provisioning-dry-run-integration.test.ts` | Isolation test | Asserts live dry-run files contain zero `simulator` or `ReadinessAndProvisioningPanel` references. |

---

## 5. Technical Debt Identified (Read-Only — Do Not Modify Backend)

### Carried Forward from SA-03
- **TD-SA03-001:** `POST /tenants/:tenantId/campuses` reads `platform_tenant_subscription_profiles.plan_id ?? "plan_starter"`, ignoring baseline `tenant_subscriptions.plan_id` when no commercial profile exists, and throws HTTP `403` on quota exhaustion.
- **TD-SA03-002:** `POST /organizations/:organizationId/lifecycle/transition` writes `audit_logs` but does not insert into `platform_tenant_lifecycle_events`.
- **TD-SA03-003:** `POST /registrations` (`upsertRegistrationReview`) does not emit a platform audit event.

### Newly Discovered in SA-04 Audit
- **TD-SA04-001 — `resendOwnerInvitationPlatform` accepts `REVOKED` explicit `invitationId`:** `organization.repository.ts:4789-4800` only throws `409` when `targetInvite.status === 'ACCEPTED'`. If an explicit `invitationId` pointing to a `REVOKED` row is sent, it silently issues a replacement `PENDING` invitation reusing that user/email instead of rejecting the revoked row with `409`. Frontend restricts row-level `Resend` to `PENDING` and `EXPIRED` rows.
- **TD-SA04-002 — Owner invitation resend audit & DTO omissions:** (a) `mapOwnerInvitation` omits `emailDispatchStatus`, `dispatchAttemptCount`, `dispatchLastErrorCode`, and `dispatchedAt`, and `resendOwnerInvitationPlatform` discards the return value of `dispatchOwnerInviteEmail()` — so the API cannot report whether email dispatch succeeded, failed, or was skipped. (b) Auto-superseded `PENDING` invitations updated to `REVOKED` inside `resendOwnerInvitationPlatform` do not emit individual `owner_invitation_revoked` audit events (only `owner_invitation_resent` is logged for the replacement row).
- **TD-SA04-003 — Backend dry-run Stage 4 stale warning/assumption text:** `provisioning-dry-run.service.ts:834-836, 949, 1656-1658` states *"the existing real provisioning workflow Stage 4 would insert a MONTHLY commercial profile and set tenant_subscriptions.status='ACTIVE'"*. Actual `startOrRetryProvisioning` (`platform-provisioning-approvals-exceptions.repository.ts:1330-1357`) enforces Phase 87F commercial separation (`commercialSubscriptionCreated: false`) and never creates a commercial profile.
- **TD-SA04-004 — Missing `audit_logs` row on unexpected provisioning failure (5xx):** `recordSanitizedFailureObservability()` writes `platform_provisioning_jobs` (`FAILED`), `platform_provisioning_stage_logs` (`FAILED`), and `platform_operational_exceptions` (`TENANT_PROVISIONING_FAILED`), but does not call `auditService.recordPlatformEvent()`.
- **TD-SA04-005 — Provisioning history omits actor (`initiatedBy`) & replay status inconsistency:** `SAFE_JOB_SELECT` intentionally omits `initiatedBy`, so the dashboard cannot display the responsible operator for historical jobs. Also, active-ledger idempotency replay returns stored `201` while expired-ledger DB-job replay returns `200` (both set `Idempotency-Replayed: true`).
- **TD-SA04-006 — No idempotency protection on owner invitation resend:** `POST /organizations/:organizationId/owner-invitations/resend` has no `Idempotency-Key` middleware, so a network timeout leaves an uncertain outcome that must be reconciled via `GET /owner-invitations`.
- **TD-SA04-007 — Local/platform provisioning scope boundary:** Provisioning is strictly transactional PostgreSQL application setup. External cloud infrastructure provisioning (Kubernetes, cloud DBs, DNS, TLS certificates, storage buckets, external email provider accounts, payment gateways) does not exist in backend.

---

## 6. Implementation Plan

Files planned to modify:
1. `dashboard/lib/utils/formatters.ts` — Add explicit badge variant cases for `accepted`, `revoked`, `compensating`, `compensated`.
2. `dashboard/lib/api/platformService.ts` — Add `resendOrganizationOwnerInvitation()` and `revokeOrganizationOwnerInvitation()` (`retries: 0`, `retryOnAuthRefresh: false`, strict Zod schemas, query invalidation).
3. `dashboard/lib/api/contracts.ts` — Add `resendOwnerInvitationRequestSchema` and `revokeOwnerInvitationRequestSchema` matching backend `.strict()` schemas.
4. `dashboard/lib/organizations/organizationManagement.ts` — Add `resend_owner_invitation` and `revoke_owner_invitation` error contexts (plus `429` rate-limit and uncertain-outcome guidance), and `validateRevokeOwnerInvitationForm()`.
5. `dashboard/lib/organizations/organizationDetailsMapper.ts` — Preserve `dto.pagination` in `mapProvisioningHistoryDto()`, preserve unknown invitation statuses safely, expose `isActionable` flags.
6. `dashboard/lib/organizations/provisioningDryRunMapper.ts` — Handle `error.isCsrfError()` explicitly before generic `403` RBAC denial.
7. `dashboard/lib/organizations/provisioningExecutionMapper.ts` — Handle `error.isCsrfError()` explicitly before generic `403` RBAC denial.
8. `dashboard/hooks/useProvisioningDryRun.ts` — Do not lock `backendDenied: true` on CSRF `403` errors; expose `isCsrf` cleanly.
9. `dashboard/hooks/useProvisioningExecution.ts` — Do not lock `backendDenied: true` on CSRF `403` errors; keep zero blind replay.
10. `dashboard/hooks/usePlatformOrganizationDetails.ts` — Add provisioning history pagination (`provisioningPage`, `setProvisioningPage`, preserving `latestJob` from page 1) and load `ownerInvitations` when visiting `profile` OR `onboarding` tab.
11. `dashboard/components/organizations/ProvisioningDryRunPanel.tsx` — Add CSRF refresh recovery button, stale-preview warning when org changed after preview, local-vs-external provisioning boundary note, and Stage 4 commercial-separation clarification against stale backend dry-run text.
12. `dashboard/components/organizations/ProvisioningExecutionPanel.tsx` — Add CSRF refresh recovery button, explicit local-vs-external provisioning boundary bullet in confirmation dialog, and stale-preview notice when org changed after preview.
13. `dashboard/components/organizations/OrganizationDetailsLiveView.tsx` — Wire `OwnerInvitationActionModal` into Tab 4 (`profile`), show full job UUIDs + Refresh + pagination controls + stage-log truncation notice + actor disclosure in Tab 3 (`readiness`), track local `previewStaleReason` on mutations / `org.timestamps.updatedAt` change, and enrich Tab 8 (`onboarding`) to display distinct backend statuses (`Lifecycle`, `Registration Review`, `Provisioning`, `Owner Invitation`, `Onboarding Completeness`) with direct links to existing sections.
14. `dashboard/lib/data/platform-store.ts` & `dashboard/components/providers/PlatformStoreContext.tsx` — Add fail-closed `getPlatformDataSourceMode() === 'api'` guards on `getSimulatedEvents`, `runSimulatedProvisioning`, and `resetSimulatedProvisioning`.

Files planned to create:
1. `dashboard/components/organizations/OwnerInvitationActionModal.tsx` — Reusable `Modal`-based confirmation dialog for both **Resend / Issue** and **Revoke** owner invitation (explicit target invitation ID/email/expiry/status, consequence explanation, reason input for revoke, `useRef` submit lock, no optimistic updates, stays open on error, uncertain-outcome refresh guidance, honest non-delivery confirmation copy, CSRF refresh action).
2. `dashboard/tests/platform-sa04-lifecycle-provisioning.test.ts` — Comprehensive SA-04 test suite covering invitations (resend/revoke, permissions, CSRF, expired/accepted/revoked, duplicate prevention, timeout/uncertain outcome, no false delivery confirmation), dry-run (CSRF vs RBAC, stale detection, local boundary, no simulator), execution (CSRF vs RBAC, local boundary, idempotency, conflict/uncertain outcome, no fabricated progress), provisioning history (populated/empty/pagination/sanitized errors/actor honesty), onboarding lifecycle distinction, and API-mode simulator isolation guards.
3. `dashboard/docs/PHASE_SA_04_COMPLETION_REPORT.md` — Created upon completion of checks and live verification.

---

## 7. Testing & Verification Strategy

- Run `npx tsc --noEmit`.
- Run `npm test` (full suite including SA-01, SA-02, SA-03, Phase 87I, Phase 87K, and new SA-04 tests).
- Run ESLint across every modified and created file.
- Run `npm run build` (verify dynamic UUID routes remain runtime-dynamic).
- Run isolated real-Chrome Playwright verification against an ephemeral PostgreSQL 17 database (`sms_sa04_e2e_tmp`), isolated Redis DB (`12`), isolated backend (`127.0.0.1:4096`), compiled production Next.js server (`127.0.0.1:3095`), and same-origin proxy (`http://localhost:3096`), verifying auth/MFA/CSRF, owner-invitation resend/revoke (including no false email delivery claim), provisioning dry-run (prerequisites + blockers + zero writes), provisioning execution (real transactional 8-stage + idempotent replay + history pagination + non-activation), failed/timeout safety, zero simulator execution, empty `localStorage`/`sessionStorage`, and clean `finally` teardown.
- Do not touch `sms_dev`, Redis DB `0`, or pre-existing processes on ports `3001`, `4000`, `6379`.

---

## 8. Known Risks & Mitigations

- **Legacy source-string assertions:** `tests/organization-details-integration.test.ts` asserts `ConfirmDialog` is absent from `OrganizationDetailsLiveView.tsx` and `/readiness` is absent from `usePlatformOrganizationDetails.ts`. We use `Modal` (never `ConfirmDialog`) and keep `/readiness` bypassed.
- **Dry-run & execution contract tests:** `tests/provisioning-dry-run-integration.test.ts` and `tests/provisioning-execution-integration.test.ts` assert strict wording (e.g., `persistent provisioning records`, `separate workflows`, `Auto-Activate: false`, zero `localStorage`/`sessionStorage`/`console.*`, zero `simulator`). We preserve every required guarantee and wording.
- **Non-idempotent resend timeout:** If `POST .../owner-invitations/resend` times out, the backend may already have revoked the previous invitation and issued a replacement. The modal never retries automatically and instructs the operator to click Refresh Invitations to inspect the authoritative list.
