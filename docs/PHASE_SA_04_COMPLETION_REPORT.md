# Phase SA-04 — Completion Report

**Project:** Joey SaaS School Management System  
**Phase:** SA-04 — Tenant Lifecycle, Onboarding & Local Provisioning Integration  
**Priority:** P1  
**Execution Mode:** Controlled Super Admin frontend integration  
**Date:** 2026-12-30  
**Repository Modified:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Read-Only Repositories:** `backend/`, `frontend/`  

---

## A. Phase Summary

- **Phase Name:** SA-04 — Tenant Lifecycle, Onboarding & Local Provisioning Integration
- **Completion Status:** `PHASE_SA_04_COMPLETE_WITH_DOCUMENTED_LIMITATIONS`
- **Implementation Summary:**
  - Produced [PHASE_SA_04_PRE_IMPLEMENTATION_AUDIT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_SA_04_PRE_IMPLEMENTATION_AUDIT.md) after inspecting all SA-01/SA-02/SA-03 dashboard code, Phase 87I/87K provisioning modules, simulator callers, and actual backend routes, controllers, schemas, services, and repositories.
  - Integrated **owner invitation resend** (`POST /api/platform/v1/organizations/:organizationId/owner-invitations/resend`) and **owner invitation revocation** (`POST /api/platform/v1/organizations/:organizationId/owner-invitations/:invitationId/revoke`) through the shared `platformApiClient` / `platformService` architecture with SA-01 `X-CSRF-Token` double-submit protection, `retries: 0`, `retryOnAuthRefresh: false`, strict `.strict()` Zod schemas, permission gating (`organizations.lifecycle.manage`), `Modal`-based confirmation (`OwnerInvitationActionModal.tsx`), synchronous `useRef` submission locks, zero optimistic updates, error dialogs remaining open on failure, uncertain-outcome refresh guidance (since resend is non-idempotent), unknown-status safety, and honest non-delivery copy (never claiming inbox delivery).
  - Verified and hardened the existing **provisioning dry-run** (`POST /api/platform/v1/tenants/:tenantId/provisioning/dry-run`) and **provisioning execution** (`POST /api/platform/v1/tenants/:tenantId/provisioning`) workflows:
    - Fixed CSRF HTTP `403` misclassification in both `provisioningDryRunMapper.ts` and `provisioningExecutionMapper.ts` so expired/missing CSRF cookies render a safe `Refresh Page` recovery banner instead of permanently locking `backendDenied: true` as an RBAC denial.
    - Added stale-preview detection across local mutations (profile edit, campus creation, registration review, lifecycle transition, invitation resend/revoke) and newer `org.timestamps.updatedAt` timestamps, prompting operators to re-run the dry-run preview.
    - Disclosed the **local transactional PostgreSQL provisioning boundary** explicitly in both panels and the execution confirmation dialog (clarifying no Kubernetes clusters, cloud databases, DNS, TLS certificates, storage buckets, external email provider accounts, or payment gateways are provisioned).
    - Disclosed the real Stage 4 commercial-separation contract (`commercialSubscriptionCreated: false`) against stale warning/assumption text discovered in backend `provisioning-dry-run.service.ts` (`TD-SA04-003`).
  - Enhanced **provisioning history** (`GET /api/platform/v1/tenants/:tenantId/provisioning`): preserved `dto.pagination`, wired server-side `page` / `limit` / `stageLogsLimit` parameters with `Previous` / `Next` controls, cached page-1 `latestJob` so the Overview status badge remains accurate across pages, displayed full job UUIDs (not truncated), added a dedicated `Refresh` button, added stage-log truncation notice, and noted honestly that the backend omits the responsible operator ID (`initiatedBy`).
  - Added explicit `Badge` status mappings (`accepted`, `revoked`, `compensating`, `compensated`) in `lib/utils/formatters.ts` while preserving unknown backend statuses safely.
  - Enhanced the **Onboarding Checklist** tab (`OrganizationDetailsLiveView.tsx`) with a **Tenant Onboarding & Activation Status Breakdown** card distinguishing **Tenant Lifecycle**, **Registration Review**, **Local Provisioning**, and **Owner Invitation** (zero frontend-derived state machine) plus direct navigation to existing provisioning and invitation sections.
  - Added fail-closed `getPlatformDataSourceMode() === 'api'` defense-in-depth guards to `platformStore.getSimulatedEvents()`, `runSimulatedProvisioning()`, and `resetSimulatedProvisioning()` (and `PlatformStoreContext` wrappers), confirming zero simulator usage in live API mode while preserving explicit mock/demo mode.
  - Added [platform-sa04-lifecycle-provisioning.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/platform-sa04-lifecycle-provisioning.test.ts) (9 tests) and verified all **811 / 811** tests, `tsc --noEmit`, ESLint, `npm run build`, and a **15 / 15** real-Chrome Playwright live verification suite against isolated PostgreSQL 17 (`sms_sa04_e2e_tmp`) and Redis DB `12`.
- **Exact Completed Scope:** Owner invitation resend/revoke, provisioning dry-run verification & CSRF/staleness/boundary refinement, provisioning execution verification & CSRF/boundary refinement, provisioning history pagination & honest actor/error display, onboarding status separation, simulator API-mode guards, unit tests, typecheck, ESLint, production build, and isolated live verification.
- **Outstanding Limitations:** Documented transparently in Sections I & J (backend dry-run Stage 4 copy drift, non-idempotent resend, missing `emailDispatchStatus` on owner-invitation DTO, missing `initiatedBy` on provisioning jobs, missing `audit_logs` row on unexpected provisioning `5xx`, three carried-forward SA-03 backend items, and external-harness `dashboard/e2e/` specs remaining skipped).

---

## B. Repository Integrity

### Git Roots, Branches, and HEAD Commits

| Repository | Git Root | Starting Branch | Ending Branch | Starting HEAD | Ending HEAD |
| --- | --- | --- | --- | --- | --- |
| `dashboard` | `/Users/mac/Documents/projects/react/sms/dashboard` | `main` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `4b1c514610864b18339d40f3fc77a8db91c92633` |
| `backend` | `/Users/mac/Documents/projects/react/sms/backend` | `main` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` |
| `frontend` | `/Users/mac/Documents/projects/react/sms/frontend` | `main` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` |

### Working Tree Status (Starting vs Ending)

- `dashboard/`: Started with **33** modified tracked files and **18** untracked entries (preserved SA-01, SA-02, SA-03 work). Ended with **39** modified tracked files (`33 + 6` newly modified tracked files) and **22** untracked entries (`18 + 4` new SA-04 files including this report).
- `backend/`: Started with **19** modified tracked files and **35** untracked entries. Ended with **19** modified tracked files and **35** untracked entries — **strictly unchanged / READ-ONLY**.
- `frontend/`: Started clean (**0** modified, **0** untracked). Ended clean (**0** modified, **0** untracked) — **strictly untouched / READ-ONLY**.

### Modified Files in `dashboard/` (SA-04)

Newly modified tracked files (6):
1. `components/organizations/ProvisioningDryRunPanel.tsx`
2. `components/organizations/ProvisioningExecutionPanel.tsx`
3. `lib/organizations/organizationDetailsMapper.ts`
4. `lib/organizations/provisioningDryRunMapper.ts`
5. `lib/organizations/provisioningExecutionMapper.ts`
6. `lib/utils/formatters.ts`

Previously modified tracked files extended in SA-04 (6):
7. `components/organizations/OrganizationDetailsLiveView.tsx`
8. `components/providers/PlatformStoreContext.tsx`
9. `hooks/usePlatformOrganizationDetails.ts`
10. `lib/api/contracts.ts`
11. `lib/api/platformService.ts`
12. `lib/data/platform-store.ts`

Pre-existing SA-03 untracked files updated for `SanitizedOrganizationMutationError` compatibility (2):
13. `components/organizations/OrganizationProfileEditCard.tsx`
14. `lib/organizations/organizationManagement.ts`

### Created Files in `dashboard/` (SA-04)
1. `components/organizations/OwnerInvitationActionModal.tsx`
2. `tests/platform-sa04-lifecycle-provisioning.test.ts`
3. `docs/PHASE_SA_04_PRE_IMPLEMENTATION_AUDIT.md`
4. `docs/PHASE_SA_04_COMPLETION_REPORT.md`

### Deleted Files
- None (`0` files deleted in any repository).

### Boundary & Database Confirmation
- No `git reset --hard`, `git clean`, `git checkout --`, `git restore`, `git stash`, staging, or commit was executed.
- All SA-01, SA-02, and SA-03 implementations were preserved.
- `backend/` and `frontend/` remained untouched.
- `sms_dev` PostgreSQL database (`platform_users=1->1`, `organizations=0->0`) and Redis DB `0` were untouched.

---

## C. Backend API Contract Inventory

| Method | Exact Route | Permission | Request Params / Body | Response Fields | Error Codes | CSRF | Idempotency | Audit Behavior |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/api/platform/v1/organizations/:organizationId/owner-invitations` | `organizations.read` | Path UUID `organizationId` | `items[]`: `id`, `tenantId`, `tenantUserId`, `membershipId`, `invitedEmail`, `status` (`PENDING`/`ACCEPTED`/`REVOKED`/`EXPIRED`), `expiresAt`, `lastSentAt`, `resendCount`, `acceptedAt`, `revokedAt`, `revocationReason`, `createdAt` (omits `emailDispatchStatus` & tokens) | `401`, `403`, `404`, `422` | Safe GET | N/A | Read-only |
| `POST` | `/api/platform/v1/organizations/:organizationId/owner-invitations/resend` | `organizations.lifecycle.manage` | Strict body `{ invitationId?: uuid }` | `OrganizationOwnerInvitationDto` (newly created `PENDING` replacement row; no token, URL, or `emailDispatchStatus`) | `401`, `403` (RBAC/CSRF), `404`, `409` (`ACCEPTED` or restricted user), `422`, `429`, `500` | `X-CSRF-Token` | **None** (`retries: 0`, `retryOnAuthRefresh: false`) | `platform.organization.owner_invitation_resent` (`..._denied` on authz denial); auto-superseded rows do not emit separate revoke audit rows |
| `POST` | `/api/platform/v1/organizations/:organizationId/owner-invitations/:invitationId/revoke` | `organizations.lifecycle.manage` | Path UUIDs `organizationId`, `invitationId`; strict body `{ reason: string (3..500) }` | `OrganizationOwnerInvitationDto` (`status: 'REVOKED'`) | `401`, `403` (RBAC/CSRF), `404`, `409` (`ACCEPTED`), `422`, `500` | `X-CSRF-Token` | DB status idempotent on already-`REVOKED` (`200 OK`); client sets `retries: 0`, `retryOnAuthRefresh: false` | `platform.organization.owner_invitation_revoked` (`..._denied` on authz denial) |
| `POST` | `/api/platform/v1/tenants/:tenantId/provisioning/dry-run` | `tenants.provisioning.dry_run` | Strict body `{}` (backend also allows optional `planIdOverride`, unused by UI) | Strict `ProvisioningDryRunResponse` (`simulationId`, `tenantId`, `organizationName`, `evaluatedAt`, `simulationStatus`, `overallReadiness`, `canProceed`, `blockers[]`, `warnings[]`, `recommendedActions[]`, `stages[8]`, `assumptions[]`, `sideEffects: false`) | `400`, `401`, `403` (RBAC/CSRF), `404`, `422`, `429`, `500` | `X-CSRF-Token` | None (read-only PG `READ ONLY` TX; no writes, locks, or Redis state) | None (zero side effects) |
| `POST` | `/api/platform/v1/tenants/:tenantId/provisioning` | `tenants.provisioning.execute` | Path UUID `tenantId`; strict body `{}` (backend optionally accepts `planId`/`primaryCampusName`, omitted by UI); mandatory header `Idempotency-Key` | `201` (commit) / `200` or `201` (replay): `job`, `stageLogs[]`, `idempotentReplay`, `commercialSubscriptionCreated: false`, `hasCommercialSubscription`, `subscriptionSetupStatus`, `baselineSubscriptionStatus`, `planId`, `readiness`, `ownerInvitationDispatch` | `400`, `401`, `403` (RBAC/CSRF), `404`, `409` (`IDEMPOTENCY_IN_PROGRESS`, `IDEMPOTENCY_KEY_CONFLICT`, terminal/subscription/plan conflict), `422`, `429`, `500` | `X-CSRF-Token` | Durable PG `platform_idempotency_records` (24h TTL) + `pg_try_advisory_xact_lock` + Redis fast-path (`retries: 0`, `retryOnAuthRefresh: false`) | `platform.provisioning.completed`, `platform.provisioning.start_denied` (unexpected 5xx records `FAILED` job + exception without `audit_logs` row) |
| `GET` | `/api/platform/v1/tenants/:tenantId/provisioning` | `organizations.read` | Path UUID `tenantId`; strict query `page`, `limit` (`1..100`), `stageLogsLimit` (`1..500`) | `jobs[]`, `stageLogs[]`, `pagination` (`page`, `limit`, `stageLogsLimit`, `totalJobs`, `totalStageLogs`, `totalPages`, `hasMore`). Omits `initiatedBy`, `idempotencyKey`, `requestedPayload`. | `401`, `403`, `404`, `422`, `500` | Safe GET | N/A | Read-only |
| `GET` | `/api/platform/v1/tenants/:tenantId/readiness` | `tenants.readiness.evaluate` | Path UUID `tenantId` | `tenantReadinessResponseSchema` (verified read-only; dashboard preserves Phase 87I design using core org readiness + 8-stage dry-run) | `401`, `403`, `404`, `500` | Safe GET | N/A | Read-only |

---

## D. Owner Invitation Workflows

- **Display & Mapping:** Owner Invitations table in Tab 4 (`profile`) displays full `Invitation ID`, `Invited Email`, `Status` (with `Badge` styling for `pending`, `sent`, `accepted`, `expired`, `revoked`, `failed`, and safe neutral rendering of unrecognized values without coercion), `Resends`, `Last Sent`, `Expires` (plus `Past expiry timestamp` indicator if DB returned `pending` past `expiresAt`), and `Outcome` (`Accepted ...` / `Revoked ...` + reason). Zero tokens or activation URLs are ever shown.
- **Resend / Issue Workflow:** Row-level **Resend** appears exclusively on `pending` and `expired` rows when `permissions.canManageLifecycle` is true; header-level **Issue Owner Invitation** appears when no `accepted` or `pending` invitation exists. Confirmation modal (`OwnerInvitationActionModal.tsx`) discloses that a replacement token supersedes existing pending links and explicitly states email dispatch is asynchronous and delivery cannot be confirmed from the response.
- **Revoke Workflow:** Row-level **Revoke** appears exclusively on `pending` and `expired` rows when `permissions.canManageLifecycle` is true. Requires explicit target ID/email display, mandatory revocation reason (`3–500` chars), and confirmation checkbox. States records are retained for audit history rather than deleted.
- **Error & Timeout Safety:** Handles `401` (no auto-replay), `403` RBAC, CSRF `403` (precedence with `Refresh Page`), `404`, `409`, `422`, `429` (`Retry-After`), `500`/`502`, and network timeouts. Dialog stays open on failure. Uncertain outcomes display `Outcome Uncertain — Refresh Required` with a `Refresh Invitations` button and never retry blindly.
- **Live Verification:** Confirmed end-to-end against real PG17 (`resend` superseded original invite to `REVOKED` and created replacement `PENDING` with `resendCount=1`; `revoke` persisted reason; timeout route-abort produced 1 request only and kept modal open).

---

## E. Provisioning Workflows

- **Dry-Run (`POST .../provisioning/dry-run`):** Verified strictly read-only (`transaction_read_only = 'on'`, zero writes, zero audit events, `sideEffects: false`). Renders all 8 ordered stages, blockers vs warnings separately, recommended actions, readiness score, subscription setup status, `Local provisioning scope` disclosure, Stage 4 commercial-separation note, CSRF `Refresh Page` recovery (non-RBAC), and stale-preview warning after mutations or org updates. Verified live: revoked invitation yielded `BLOCKED` (`OWNER_INVITATION_EXPIRED_OR_REVOKED`), disabled `Execute Provisioning`, and wrote **0** DB rows.
- **Execution (`POST .../provisioning`):** Local transactional 8-stage PostgreSQL application provisioning only (explicitly disavows Kubernetes, cloud DBs, DNS, TLS, storage buckets, external email provider accounts, and payment gateways in both the confirmation dialog and safety footnote). Requires `tenants.provisioning.execute`, prior dry-run review with `canProceed === true` (deliberate UI safeguard), native `<dialog>` confirmation, empty `{}` body, and in-memory CSPRNG `Idempotency-Key` header. Verified live: committed 1 `COMPLETED` job with `Idempotency-Key` + `X-CSRF-Token`, displayed `PENDING_COMMERCIAL_SETUP`, `commercialSubscriptionCreated: false`, `Auto-Activate: false`, and did **not** auto-activate the organization.
- **Status & History (`GET .../provisioning`):** Displays full job UUIDs, status (`PENDING`, `IN_PROGRESS`, `COMPLETED`, `FAILED`, `COMPENSATING`, `COMPENSATED`), stages/attempts, plan ID, `createdAt`/`startedAt`/`completedAt`/`compensatedAt`, sanitized errors (`scrubOptionalMessage`), dedicated `Refresh` button, pagination (`Previous`/`Next`, `Page X of Y • N total jobs`), stage-log truncation notice, and explicit notice that responsible operator ID is not returned by the backend. Overview status badge preserves page-1 `latestJob` across pagination.
- **Uncertain Outcome Handling:** Timeouts, network failures, `500`, `401` (`retrySkipped`), `409 IDEMPOTENCY_IN_PROGRESS`, and `409 IDEMPOTENCY_KEY_CONFLICT` block new executions and require explicit **Verify Provisioning History** reconciliation before proceeding. Manual same-key retry is enabled only where safe (timeout/network/`401` refresh skipped).

---

## F. Simulator Isolation

| File | Classification | Live API Mode Guarantee |
| --- | --- | --- |
| `lib/provisioning/simulator.ts` | Explicit mock/demo engine | Never imported by any live API module. Preserved for mock/demo mode and mock unit tests. |
| `components/readiness/ReadinessAndProvisioningPanel.tsx` | Explicit mock/demo UI | Only rendered inside `OrganizationDetailsMockView` (`OrganizationDetailsClient.tsx`) when `NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`. |
| `lib/data/platform-store.ts` | Mock store | `getSimulatedEvents()` returns `[]`, `runSimulatedProvisioning()` fails closed, `resetSimulatedProvisioning()` returns `{ success: false }` whenever `getPlatformDataSourceMode() === 'api'`. |
| `components/providers/PlatformStoreContext.tsx` | Store context | Wrappers for all 3 simulator methods enforce the same `getPlatformDataSourceMode() === 'api'` fail-closed guards. |
| `OrganizationDetailsLiveView.tsx`, `OwnerInvitationActionModal.tsx`, `ProvisioningDryRunPanel.tsx`, `ProvisioningExecutionPanel.tsx`, `usePlatformOrganizationDetails.ts`, `useProvisioningDryRun.ts`, `useProvisioningExecution.ts`, `provisioningDryRunMapper.ts`, `provisioningExecutionMapper.ts`, `provisioningExecutionIdempotency.ts` | Live API mode | Zero imports or references to `simulator.ts` or `ReadinessAndProvisioningPanel` (verified by grep audit & automated tests). |
| `tests/p05TenantLifecycleOnboardingProvisioning.test.ts`, `tests/tenant-lifecycle.test.ts` | Mock-mode tests | Preserved untouched; continue passing in explicit mock mode. |

---

## G. Security and Data Integrity

- **Auth & CSRF:** All SA-01 mechanics preserved (`sms_platform_csrf` → `X-CSRF-Token`, HttpOnly auth cookies, MFA, single-flight refresh). CSRF `403` errors take precedence over RBAC `403` on invitations, dry-run, and execution, displaying safe page-refresh recovery without blind replay or permanently locking permissions.
- **Authorization:** Exact backend permissions enforced in UI (`organizations.read`, `organizations.lifecycle.manage`, `tenants.provisioning.dry_run`, `tenants.provisioning.execute`); backend transactional `FOR SHARE` checks remain authoritative.
- **Mutation Safety:** All mutations use `platformApiClient`, `retries: 0`, `retryOnAuthRefresh: false`, synchronous `useRef` submit locks, `Modal` / native `<dialog>` confirmation (never auto-closing `ConfirmDialog`), zero optimistic updates, and authoritative backend refresh after confirmation.
- **Client Storage Hygiene:** Verified `localStorage` = `[]` and `sessionStorage` = `[]` in real Chrome across the entire live workflow. Zero invitation tokens, activation URLs, idempotency keys, SQL, or stack traces exposed.
- **Auditability:** Backend emits `platform.organization.owner_invitation_resent`, `platform.organization.owner_invitation_revoked`, `platform.provisioning.completed`, and denial events; missing backend audit events are documented honestly in Section J rather than fabricated client-side.

---

## H. Testing and Verification Results

| Check | Exact Command | Exit Code | Result |
| --- | --- | ---: | --- |
| TypeScript check | `cd dashboard && npx tsc --noEmit` | `0` | **Passed** — 0 errors |
| Full dashboard test suite (53 files, incl. 9 new SA-04 tests) | `cd dashboard && npm test` | `0` | **Passed** — **811 / 811 passed** (232 suites, 0 failed, 0 skipped, `4.77s`) |
| ESLint (14 SA-04 source & test files) | `cd dashboard && npx eslint lib/utils/formatters.ts lib/api/contracts.ts lib/api/platformService.ts lib/organizations/organizationManagement.ts lib/organizations/organizationDetailsMapper.ts lib/organizations/provisioningDryRunMapper.ts lib/organizations/provisioningExecutionMapper.ts hooks/usePlatformOrganizationDetails.ts components/organizations/OrganizationProfileEditCard.tsx components/organizations/OwnerInvitationActionModal.tsx components/organizations/ProvisioningDryRunPanel.tsx components/organizations/ProvisioningExecutionPanel.tsx components/organizations/OrganizationDetailsLiveView.tsx tests/platform-sa04-lifecycle-provisioning.test.ts` | `0` | **Passed** — 0 errors, 0 warnings |
| ESLint (2 pre-existing store files also guarded in SA-04, initial run) | `PlatformStoreContext.tsx` & `lib/data/platform-store.ts` (included in task-180 ESLint command) | `0` | **Passed with pre-existing warnings** — 0 errors, 32 pre-existing warnings (`no-explicit-any` / unused imports; 0 warnings added by SA-04) |
| Production build | `cd dashboard && npm run build` | `0` | **Passed** — **85 / 85** pages generated; `/organizations/[organizationId]` compiled as `◐ Partial Prerender` |
| Isolated live Chrome Playwright verification (`sms_sa04_e2e_tmp` + Redis DB `12` + `:4096`/`:3095`/`:3096`) | `cd backend && npx tsx <artifact-scratch>/run-sa04-live-verification.ts` | `0` | **Passed** — **15 / 15 checks passed** (`37s`): isolated startup, unauth redirect, login/password-change/TOTP MFA, CSRF `403` missing token on resend, org create w/ initial invite, profile tab live invite load, UI resend (`REVOKED` superseded → replacement `PENDING`, `resendCount=1`, `X-CSRF-Token`, non-delivery copy), UI revoke (reason validation + persistence + `X-CSRF-Token`), Onboarding tab distinct status breakdown, dry-run `BLOCKED` (`OWNER_INVITATION_EXPIRED_OR_REVOKED`) + Execute disabled + 0 DB jobs, issue fresh invite → dry-run `PROCEED_WITH_WARNINGS` + local scope disclosure, real 8-stage provisioning execution (Job committed + `Idempotency-Key` + `X-CSRF-Token` + full job ID + actor honesty + NOT auto-activated), dry-run CSRF `403` recovery (not RBAC lock), resend timeout uncertain outcome w/ 1 hit (zero blind retry), empty `localStorage`/`sessionStorage` & zero simulator text; `sms_sa04_e2e_tmp` dropped, Redis DB `12` flushed, `sms_dev` verified unchanged |
| Pre-existing `dashboard/e2e/` Playwright specs (11 tests) | Not executed | N/A | **Skipped** — require external Phase 85F/86 control server (`E2E_CONTROL_URL` / `E2E_CONTROL_TOKEN`) not checked into repository |

---

## I. SA-00 Gap Register Update

| Gap ID | Status | Evidence |
| --- | --- | --- |
| `SA-GAP-008` | **PARTIALLY CLOSED** | Organization detail route (`app/organizations/[organizationId]/page.tsx`) remains runtime-dynamic (`◐ Partial Prerender`) and verified live in SA-04; sibling subscription/plan dynamic routes remain open for SA-06/SA-07. |
| `SA-GAP-009` | **PARTIALLY CLOSED** | Unchanged from SA-03 (`/analytics` closed in SA-02; org routes live; remaining 12 fixture-only pages remain assigned to SA-05–SA-12). |
| `SA-GAP-010` | **PARTIALLY CLOSED** | Owner invitation resend/revoke, provisioning dry-run, provisioning execution, and provisioning history pagination are now integrated and verified live. Plans/addons/features/subscriptions/billing mutations remain open for SA-06/SA-07. |
| `SA-GAP-016` | **PARTIALLY CLOSED** | Added `tests/platform-sa04-lifecycle-provisioning.test.ts` (9/9) and 15/15 isolated live Chrome Playwright checks covering invitations, dry-run, execution, history, CSRF `403` recovery, resend timeout safety, and simulator isolation. Remaining module suites remain open for SA-05–SA-13. |

---

## J. Technical Debt Register

### Carried Forward from SA-03 (Unchanged — Read-Only Backend)
- **TD-SA03-001 — Campus quota plan lookup:** `POST /tenants/:tenantId/campuses` reads `platform_tenant_subscription_profiles.plan_id ?? "plan_starter"` instead of baseline `tenant_subscriptions.plan_id`, throwing HTTP `403` on quota exhaustion.
- **TD-SA03-002 — Lifecycle event history inconsistency:** `POST /organizations/:organizationId/lifecycle/transition` writes `audit_logs` but not `platform_tenant_lifecycle_events`.
- **TD-SA03-003 — Registration review audit gap:** `POST /registrations` (`upsertRegistrationReview`) does not emit a platform audit event.

### Newly Discovered in SA-04 (Read-Only Backend — Not Modified)
- **TD-SA04-001 — Resend accepts explicit `REVOKED` `invitationId`:** `organization.repository.ts:4789-4800` only rejects `ACCEPTED` with `409`; passing an explicit `REVOKED` invitation ID creates a replacement `PENDING` invitation reusing that user/email. UI restricts row-level `Resend` to `PENDING` and `EXPIRED` invitations.
- **TD-SA04-002 — Owner invitation DTO & supersede audit omissions:** `mapOwnerInvitation` omits `emailDispatchStatus`, `dispatchAttemptCount`, `dispatchLastErrorCode`, and `dispatchedAt`, and `resendOwnerInvitationPlatform` discards the return value of `dispatchOwnerInviteEmail()`. Auto-superseded `PENDING` rows marked `REVOKED` during resend do not emit individual `owner_invitation_revoked` audit events.
- **TD-SA04-003 — Stale dry-run Stage 4 warning/assumption text:** `provisioning-dry-run.service.ts:834-836, 949, 1656-1658` claims real provisioning Stage 4 would insert a `MONTHLY` commercial profile; actual `startOrRetryProvisioning` enforces Phase 87F commercial separation (`commercialSubscriptionCreated: false`). Clarified transparently in the UI disclosure.
- **TD-SA04-004 — Missing `audit_logs` row on unexpected provisioning failure (5xx):** `recordSanitizedFailureObservability()` writes `platform_provisioning_jobs`, `platform_provisioning_stage_logs`, and `platform_operational_exceptions`, without emitting `platform.provisioning.failed` to `audit_logs`.
- **TD-SA04-005 — Provisioning history omits actor (`initiatedBy`) & replay HTTP status mismatch:** `SAFE_JOB_SELECT` intentionally omits `initiatedBy`, so historical jobs cannot show the responsible operator. Active-ledger idempotency replay returns stored `201` while expired-ledger DB-job replay returns `200`.
- **TD-SA04-006 — No idempotency key on owner invitation resend:** `POST /organizations/:organizationId/owner-invitations/resend` has no `Idempotency-Key` middleware; network timeouts require manual history refresh rather than automatic replay.
- **TD-SA04-007 — Local provisioning boundary:** Backend implements local transactional PostgreSQL application provisioning only; external cloud infrastructure (Kubernetes, cloud DBs, DNS, TLS, storage buckets, external email provider accounts, payment gateways) is unsupported.

---

## K. Next Phase Recommendation

All SA-04 acceptance criteria are satisfied (with documented non-blocking backend limitations noted in Section J). Per `backend/docs/PHASE_SA_00_SUPER_ADMIN_INTEGRATION_ROADMAP.md`, the recommended next phase is:

**Phase SA-05 — Platform Users, Canonical RBAC & Break-Glass** (`SA-GAP-004`, `/platform-users`, `lib/iam/*` reconciliation to all 9 canonical roles and 69 permissions, operator/invitation/break-glass/role-assignment endpoints).

**Stopped at SA-04 per instruction. SA-05 has not been started.**
