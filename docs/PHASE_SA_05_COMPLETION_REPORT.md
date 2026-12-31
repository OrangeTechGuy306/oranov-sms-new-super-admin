# Phase SA-05 — Completion Report

**Project:** Joey SaaS School Management System  
**Phase:** SA-05 — Platform Users, Canonical RBAC & Break-Glass Integration  
**Priority:** P1  
**Execution Mode:** Controlled Super Admin frontend integration  
**Date:** 2026-12-30  
**Primary (Modified) Repository:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Read-Only Repositories:** `backend/`, `frontend/`  

---

## A. Phase Summary

- **Completion Status:** `PHASE_SA_05_COMPLETE_WITH_DOCUMENTED_LIMITATIONS`
- **Implementation Scope Completed:**
  - Completed pre-implementation audit ([PHASE_SA_05_PRE_IMPLEMENTATION_AUDIT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_SA_05_PRE_IMPLEMENTATION_AUDIT.md)) directly against backend source (`permission-registry.ts`, `role-templates.ts`, `rbac.routes.ts`, `rbac.controller.ts`, `rbac.service.ts`, `rbac.repository.ts`, `platform.routes.ts`, `platform.controller.ts`, `platform.schemas.ts`, `platform-users-iam.repository.ts`, `auth.routes.ts`, `auth.controller.ts`, `auth.service.ts`, `auth.repository.ts`, `platform-session-revocation-policy.ts`).
  - Built canonical single-source-of-truth IAM catalog ([canonicalCatalog.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/iam/canonicalCatalog.ts)) mirroring all **69** backend platform permissions (`68` active assignable + `1` deprecated `tenants.provisioning.simulate`), all **9** canonical roles, exact ranks (`100` down to `10`), all **6** MFA-mandatory roles, and canonical role aliases.
  - Eliminated stale 52-key permission stripping in `lib/iam/rbac.ts`, reconciled `lib/iam/fixtures.ts` (zero over-grants, zero `custom_operations_intern`, zero deprecated grants), updated `lib/iam/evaluator.ts` (`platform_owner` super-admin & last-owner/admin continuity checks, deprecated separation), and updated `lib/api/platform-auth-api.ts` so `/rbac/me` preserves unknown/deprecated keys for diagnostics while active authorization checks fail closed.
  - Added `platformIamApi` ([platformIamApi.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platformIamApi.ts)) using the shared `platformApiClient` exclusively (no duplicate client) covering all verified `/users/*`, `/iam/invitations*`, `/iam/break-glass*`, and `/rbac/*` endpoints, plus `platformAuthApi.transitionPlatformAccountLifecycle()` covering deferred SA-01 `/auth/accounts/platform/:userId/{activate,suspend,reactivate,disable,unlock}` endpoints.
  - Built live API Workspace ([PlatformUsersLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/iam/PlatformUsersLiveView.tsx)) and focused confirmation/mutation modals (`OperatorModals.tsx`, `OperatorDetailLiveModal.tsx`, `RbacLiveModals.tsx`, `BreakGlassLiveModals.tsx`, `IamErrorBanner.tsx`) wired into `app/platform-users/page.tsx` strictly in `api` mode while keeping mock/demo mode isolated.
  - Updated obsolete assertions in 5 pre-existing tests affected by canonical reconciliation (documented verbatim in Section I) and added [platform-sa05-iam.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/platform-sa05-iam.test.ts).
  - Passed `npx tsc --noEmit`, `npm test` (**819 / 819**), ESLint (**0 errors, 0 warnings** across all 24 SA-05 source/test files), `npm run build` (**85 / 85** pages), static security audits, and **16 / 16** live Chrome Playwright verification checks against isolated PostgreSQL `17.12` (`sms_sa05_e2e_tmp`) and Redis DB `11`.
- **Outstanding Limitations:** Listed honestly in Sections F, G, I, and K (backend break-glass is an audited governance record only without temporary elevation tokens; backend omits admin MFA reset / admin recovery-code regeneration / admin forced password reset; `updateOperator` ignores `requireMfa`; `listOperators`/`listOperatorInvitations` omit pagination totals; `dashboard/e2e/` external-harness specs remain skipped).

---

## B. Repository Integrity

| Repository | Git Root | Starting Branch | Ending Branch | Starting HEAD | Ending HEAD |
| --- | --- | --- | --- | --- | --- |
| `dashboard` | `/Users/mac/Documents/projects/react/sms/dashboard` | `main` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `4b1c514610864b18339d40f3fc77a8db91c92633` |
| `backend` | `/Users/mac/Documents/projects/react/sms/backend` | `main` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` |
| `frontend` | `/Users/mac/Documents/projects/react/sms/frontend` | `main` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` |

- **Starting Working Tree Counts:**
  - `dashboard/`: `39` modified tracked, `22` untracked (SA-01 through SA-04 preserved).
  - `backend/`: `19` modified tracked, `35` untracked (W13–W18 & SA-00 artifacts preserved).
  - `frontend/`: `0` modified tracked, `0` untracked (clean).
- **Ending Working Tree Counts:**
  - `dashboard/`: `53` modified tracked (`39 + 14` newly modified tracked), `34` untracked (`22 + 11` new SA-05 source/test/audit files + this report).
  - `backend/`: `19` modified tracked, `35` untracked — **strictly unchanged / READ-ONLY**.
  - `frontend/`: `0` modified tracked, `0` untracked — **strictly untouched / READ-ONLY**.
- **Destructive Git / Staging / Commit Confirmation:** Zero commits, staging, `reset --hard`, `clean`, `checkout --`, `restore`, or `stash` executed in any repository.

### Modified Tracked Files in `dashboard/` (SA-05)
1. `app/platform-users/page.tsx`
2. `components/iam/PlatformBoundaryNotice.tsx`
3. `components/providers/PlatformStoreContext.tsx` *(changed deprecated `tenants.provisioning.simulate` mock reset check → `tenants.provisioning.dry_run`)*
4. `components/readiness/ReadinessAndProvisioningPanel.tsx` *(changed deprecated `tenants.provisioning.simulate` mock toggle check → `tenants.provisioning.dry_run`)*
5. `lib/api/platform-auth-api.ts` *(extended from SA-01: preserve unknown/deprecated `/rbac/me` keys + add `transitionPlatformAccountLifecycle()`)*
6. `lib/data/initial-data.ts` *(removed `custom_operations_intern` from fixture user `usr_temp_07`)*
7. `lib/iam/evaluator.ts`
8. `lib/iam/fixtures.ts`
9. `lib/iam/rbac.ts`
10. `lib/types/auth.ts` *(extended from SA-01)*
11. `lib/types/iam.ts`
12. `lib/types/platform-users.ts`
13. `tests/billing-operations-monitoring.test.ts`
14. `tests/iam-governance.test.ts`
15. `tests/platform-active-sessions.test.ts`
16. `tests/platformRbacMatrix.test.ts`
17. `tests/provisioning-dry-run-integration.test.ts`

*(Note: `lib/api/platform-auth-api.ts`, `lib/types/auth.ts`, and `components/providers/PlatformStoreContext.tsx` were already in the pre-SA-05 modified set of 39 tracked files, accounting for `39 + 14 = 53` total tracked modified entries.)*

### Created Files in `dashboard/` (SA-05)
1. `docs/PHASE_SA_05_PRE_IMPLEMENTATION_AUDIT.md`
2. `docs/PHASE_SA_05_COMPLETION_REPORT.md`
3. `lib/iam/canonicalCatalog.ts`
4. `lib/iam/iamManagement.ts`
5. `lib/api/platformIamApi.ts`
6. `components/iam/IamErrorBanner.tsx`
7. `components/iam/OperatorModals.tsx`
8. `components/iam/OperatorDetailLiveModal.tsx`
9. `components/iam/RbacLiveModals.tsx`
10. `components/iam/BreakGlassLiveModals.tsx`
11. `components/iam/PlatformUsersLiveView.tsx`
12. `tests/platform-sa05-iam.test.ts`

### Database Integrity Check
- `sms_dev` `platform_users`: `1` before → `1` after (**untouched**).
- Ephemeral `sms_sa05_e2e_tmp`: verified dropped (`TMP_DB_EXISTS=0`).
- Redis DB `11`: flushed in `finally`; Redis DB `0` untouched.

---

## C. Canonical IAM Reconciliation

- **Backend Permission Count:** **69** (`68` active assignable + `1` deprecated non-assignable).
- **Backend Canonical Role Count:** **9** (`6` MFA-mandatory in staging/production).
- **Exact Canonical Roles, Ranks & Permission Counts:**

| Role Key | Canonical Name | Rank | MFA Mandatory | System Critical | Active Perms | Change vs Pre-SA-05 Dashboard |
| --- | --- | ---: | :---: | :---: | ---: | --- |
| `platform_owner` | Platform Owner | 100 | Yes | Yes | 68 | Added (was missing) |
| `super_admin` | Platform Super Admin | 90 | Yes | Yes | 68 | +17 missing, -1 deprecated (`tenants.provisioning.simulate`) |
| `operations_manager` | Operations Manager | 60 | Yes | No | 38 | Added (was missing) |
| `platform_operator` | Platform Administrator | 40 | Yes | No | 26 | -15 over-grants, +8 missing |
| `technical_operator` | Platform Technical Operator | 40 | Yes | No | 18 | Added (was missing) |
| `support_lead` | Support Agent / Lead | 30 | No | No | 13 | -13 over-grants, +2 missing |
| `billing_admin` | Platform Finance Administrator | 30 | Yes | No | 11 | -4 over-grants, +1 missing |
| `compliance_auditor` | Platform Compliance Officer | 20 | No | No | 18 | -6 over-grants, +7 missing |
| `readonly_auditor` | Platform Read-Only Auditor | 10 | No | No | 21 | +12 missing |

- **17 Previously Missing Permissions Added:** `iam.invitations.read`, `iam.invitations.manage`, `support.tenant_access.request`, `support.tenant_access.approve`, `support.tenant_access.use`, `privacy.platform.view`, `privacy.platform.manage`, `privacy.platform.compliance.review`, `privacy.platform.incidents.manage`, `billing.refunds.manage`, `billing.refunds.approve`, `iam.sessions.revoke`, `iam.break_glass.request`, `iam.break_glass.approve`, `integrations.hub.read`, `integrations.hub.manage`, `system.workers.manage`.
- **Deprecated Permission:** `tenants.provisioning.simulate` — retained solely as `isDeprecated: true`, `isAssignable: false`, `status: 'deprecated'` inside `canonicalCatalog.ts` for historical/audit display. Excluded from all 9 roles and rejected by `hasPlatformPermission()`, `isKnownPlatformPermission()`, and `resolveEffectivePlatformPermissions()`.
- **Unknown Permission Behavior (Fail-Closed):** Unknown keys returned by `/rbac/me` or `/rbac/roles` are **preserved** (never silently discarded) in `PlatformSession.permissionIds`, `PlatformSession.unknownPermissionIds`, `effectivePermissions.invalidPermissionReferences`, and live Permissions/Roles UI badges (`Unknown (Fail-Closed)`), trigger a visible fail-closed warning banner, and return `false` from every active authorization check. Wildcards (`*`, `iam.*`), whitespace-padded strings, and control characters are rejected as `invalid`.
- **Old Dashboard Definitions Removed:** `custom_operations_intern` removed from `INITIAL_PLATFORM_ROLES` and `lib/data/initial-data.ts`. Stale 52-key `KNOWN_PLATFORM_PERMISSION_IDS` replaced by `ACTIVE_CANONICAL_PERMISSION_KEYS` (68 active keys).
- **IAM Route Policy Adjustment:** `/platform-users` updated in `lib/iam/rbac.ts` to allow `iam.users.read | iam.roles.read | iam.permissions.view | iam.invitations.read | iam.break_glass.request | iam.break_glass.approve` so `technical_operator` can submit break-glass requests without viewing restricted tabs. Non-IAM route policies (`/subscriptions/payments`, `/subscriptions/discounts`, `/integrations`, `/data-governance`, `/support`, `/communications`) remain deferred to SA-07–SA-12 per scope.

---

## D. Platform-User Integration

| Method | Endpoint (`/api/platform/v1/...`) | Permission | Client Method | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/users` | `iam.users.read` | `platformIamApi.listOperators` | Search, status filter, `page`/`limit`; backend omits total count |
| `POST` | `/users` | `iam.users.create` | `platformIamApi.createOperator` | Invitation-based only in UI (no `temporaryPassword` sent); `retries: 0`, `retryOnAuthRefresh: false`, `X-CSRF-Token`, non-delivery disclosure |
| `GET` | `/users/:userId` | `iam.users.read` | `platformIamApi.getOperatorDetail` | `.strip()` schemas drop any unexpected secret fields |
| `PATCH` | `/users/:userId` | `iam.users.update` | `platformIamApi.updateOperator` | Omits `requireMfa` (`TD-SA05-001`) |
| `POST` | `/users/:userId/suspend` | `iam.users.suspend` | `platformIamApi.suspendOperator` | Mandatory reason `3..500`, confirmation modal, self/rank guarded |
| `POST` | `/users/:userId/reactivate` | `iam.users.suspend` | `platformIamApi.reactivateOperator` | Mandatory reason `3..500`, confirmation modal, clears lockout |
| `POST` | `/users/:userId/sessions/revoke` | `iam.sessions.revoke` | `platformIamApi.revokeOperatorSessions` | Rank hierarchy & DENY override enforced by backend; self allowed |
| `GET` | `/users/:userId/security-history` | `audit.logs.read` | `platformIamApi.getOperatorSecurityHistory` | `loginAttempts`, `securityEvents`, `operatorActivity` (limit 50 each) |
| `GET` | `/iam/invitations` | `iam.invitations.read` | `platformIamApi.listInvitations` | Never returns `tokenHash` or raw token |
| `POST` | `/iam/invitations/:id/resend` | `iam.invitations.manage` | `platformIamApi.resendInvitation` | Restricted to `PENDING`/`EXPIRED`; non-delivery disclosed; `retries: 0` |
| `POST` | `/iam/invitations/:id/revoke` | `iam.invitations.manage` | `platformIamApi.revokeInvitation` | Mandatory reason, confirmation modal, `retries: 0` |

*Unsupported:* Password-based creation in UI (invitation-first enforced), server-side sorting, pagination total counts on `/users` & `/iam/invitations`, email-delivery confirmation.

---

## E. Role & Permission Management

- **Listing & Details:** Live `GET /rbac/roles` and `GET /rbac/permissions?pool=PLATFORM` display canonical rank, MFA-required flag, system-managed/system-critical status, assigned-user count, direct/inherited/effective permissions, deprecated badges, unknown badges, and backend-vs-dashboard catalog reconciliation warnings.
- **Catalog Sync:** `POST /rbac/permissions/sync` (`iam.roles.manage`) wired with `X-CSRF-Token`, `retries: 0`, and `retryOnAuthRefresh: false`.
- **Custom Roles:** Verified backend supports custom platform roles (`POST /rbac/roles`, `PUT /rbac/roles/:roleId/permissions`, `DELETE /rbac/roles/:roleId`). Fake fixture `custom_operations_intern` removed; UI allows authoring/editing/deleting **non-system** roles only, filtering selectable permissions strictly to active assignable permissions held by the actor. Protected system roles display `SYSTEM_ROLE_PROTECTED` notice and disable edit/delete.
- **Assignments & Overrides:** `POST /rbac/assignments`, `POST /rbac/assignments/:assignmentId/revoke`, `POST /rbac/overrides`, `POST /rbac/overrides/:overrideId/revoke` integrated inside `OperatorDetailLiveModal` with delegation checks (`canActorDelegateRole`), high-rank confirmation checkboxes, self-assignment & self-`ALLOW` blocks, last-owner (`platform_owner`/`super_admin`) protection warning, mandatory revocation reasons, and authoritative server refresh after every mutation.
- **Legacy Bypass Routes Excluded:** Never calls deprecated RBAC provisioning or `410 Gone` subscription/entitlement bypass routes.

---

## F. Break-Glass

- **Verified Backend Lifecycle:**
  - `GET /api/platform/v1/iam/break-glass` (`audit.logs.read`) — returns `{ items }` and auto-expires stale `ACTIVE` records.
  - `POST /api/platform/v1/iam/break-glass` (`iam.break_glass.request`) — creates `REQUESTED` record (`scope`, optional `targetTenantId`, `justification` `10..1000`, `requestedDurationMinutes` `5..240`).
  - `POST /api/platform/v1/iam/break-glass/:id/decide` (`iam.break_glass.approve`) — accepts `APPROVE` (immediately transitions `REQUESTED` → `ACTIVE` with `expiresAt`), `REJECT`, or `REVOKE` with mandatory `reason` (`3..500`).
- **Separation of Duties:** `APPROVE` and `REJECT` reject self-decisions (`403 SOD_SELF_DECISION` verified live and reflected via `Self-Approval Blocked` badge in UI). `REVOKE` allows authorized `iam.break_glass.approve` holders (including self-containment revoke).
- **Expiration & Revocation:** `ACTIVE` sessions show `expiresAt`; expired/rejected/revoked records allow zero further decisions.
- **Backend Limitations Disclosed Prominently:** No separate `/activate` endpoint exists (`APPROVE` activates immediately); `secondApprovedBy` column is unused by backend; **no middleware reads active break-glass rows to issue temporary credentials or bypass RBAC checks** (`TD-SA05-003`); bulk expiry sweep omits audit rows (`TD-SA05-002`); history requires `audit.logs.read` (requesters without it see their newly created request ID/state without faking history).

---

## G. Account Security Administration (Deferred SA-01 Endpoints)

- **Integrated Deferred Endpoints (`platform` pool):**
  - `POST /api/platform/v1/auth/accounts/platform/:userId/activate` (offered on `PENDING_INVITE` / `PENDING_VERIFICATION`)
  - `POST /api/platform/v1/auth/accounts/platform/:userId/suspend` (via `/users/:userId/suspend`, offered on `ACTIVE` / `LOCKED`)
  - `POST /api/platform/v1/auth/accounts/platform/:userId/reactivate` (via `/users/:userId/reactivate`, offered on `SUSPENDED` / `DEACTIVATED`)
  - `POST /api/platform/v1/auth/accounts/platform/:userId/disable` (offered on `ACTIVE` / `PENDING_INVITE` / `PENDING_VERIFICATION` / `LOCKED` / `SUSPENDED`)
  - `POST /api/platform/v1/auth/accounts/platform/:userId/unlock` (offered strictly on `LOCKED`)
- **Preserved SA-01 Self-Service Flows:** `/security/sessions` session listing/revocation, `logout-all`, and MFA recovery-code regeneration remain completely intact.
- **Not Supported by Backend (Explicitly Unavailable, Not Simulated):** Admin-initiated MFA reset for another operator, admin-initiated recovery-code regeneration for another operator, admin-forced password reset for another operator, and viewing MFA secrets or recovery-code values.

---

## H. Security Review

- **Authentication & MFA:** HttpOnly cookies, MFA mandatory roles (`6` roles incl. `technical_operator`), single-flight refresh rotation, and SA-01 `rememberMe=true` behavior preserved unchanged.
- **CSRF Protection:** All unsafe IAM/RBAC/break-glass/invitation/account-lifecycle mutations go through `platformApiClient` attaching `X-CSRF-Token` from `sms_platform_csrf`. CSRF `403` errors take precedence over generic RBAC `403` denials, surfacing a `Refresh Page` recovery button with zero blind replay.
- **Privileged Mutation Safety:** Every unsafe IAM mutation enforces `retries: 0`, `retryOnAuthRefresh: false`, synchronous `useRef` submit locks, `Modal` confirmation dialogs (never auto-closing `ConfirmDialog`), zero optimistic mutations, and authoritative reload after success.
- **Authorization:** Backend remains authoritative; client-side guards mirror backend rules strictly as least-privilege UX. Zero role-name or wildcard privilege escalation.
- **Data Protection & Browser Storage:** Zod `.strip()` schemas drop unexpected credential fields (`passwordHash`, `tokenHash`, `mfaSecret`, `recoveryCodes`, `refreshToken`). Error messages scrub Postgres/Redis URIs, bearer tokens, SQL, hashes, and stack traces. Static audit confirmed **0** `localStorage`/`sessionStorage` references in SA-05 modules, and live Chrome verification confirmed empty `localStorage` and `sessionStorage` (`0`/`0`).

---

## I. Testing and Verification

| Check | Exact Command | Exit Code | Result |
| --- | --- | ---: | --- |
| TypeScript | `cd dashboard && npx tsc --noEmit` | `0` | **Passed** — 0 errors |
| Full unit/integration suite (54 files, incl. 8 new SA-05 tests) | `cd dashboard && npm test` | `0` | **Passed** — **819 / 819 passed** (`237` suites, `0` failed, `0` skipped, `5.22s`) |
| ESLint (24 SA-05 source/test files) | `cd dashboard && npx eslint lib/iam/*.ts lib/types/{iam,platform-users,auth}.ts lib/api/{platform-auth-api,platformIamApi}.ts components/iam/{IamErrorBanner,OperatorModals,OperatorDetailLiveModal,RbacLiveModals,BreakGlassLiveModals,PlatformUsersLiveView,PlatformBoundaryNotice}.tsx app/platform-users/page.tsx tests/{platform-sa05-iam,platformRbacMatrix,iam-governance,platform-active-sessions,billing-operations-monitoring,provisioning-dry-run-integration}.test.ts` | `0` | **Passed** — **0 errors, 0 warnings** |
| ESLint (3 minor-touched files) | `cd dashboard && npx eslint lib/data/initial-data.ts components/readiness/ReadinessAndProvisioningPanel.tsx components/providers/PlatformStoreContext.tsx` | `0` | **Passed with pre-existing warnings** — 0 errors, 18 pre-existing warnings in `PlatformStoreContext.tsx` |
| Production build | `cd dashboard && npm run build` | `0` | **Passed** — **85 / 85** pages generated |
| Static security & boundary audits | Grep audits for `tenants.provisioning.simulate`, `custom_operations_intern`, `localStorage`/`sessionStorage`, `/rbac/tenants/` | `0` | **Passed** — 0 active violations |
| Isolated live Chrome Playwright (`sms_sa05_e2e_tmp`, Redis DB `11`, `:4095`/`:3093`/`:3094`) | `cd backend && npx tsx <artifact-scratch>/run-sa05-live-verification.ts` | `0` | **Passed** — **16 / 16 checks passed** (`39s`): isolated migration/bootstrap, proxy readiness, unauth redirect, MFA enrollment (`platform_owner`), live `/platform-users` (0 banners/fixtures), 9 canonical roles, 69 permissions incl. deprecated badge, CSRF `403 CSRF_TOKEN_MISSING`, catalog sync, UI invite operator (`POST /users` w/ CSRF), profile `PATCH` + invite resend (`resendCount=1`) + revoke, deferred SA-01 lifecycle (`ACTIVATE`/`SUSPEND`/`REACTIVATE`/`DISABLE`/`UNLOCK`), custom role CRUD + protected-role `403` + assignment + override + self-assign `403`, break-glass request → self-approve `403 SOD_SELF_DECISION` → independent `operations_manager` approve `ACTIVE` → revoke `REVOKED`, unknown permission fail-closed banner, empty `localStorage`/`sessionStorage` |
| Pre-existing `dashboard/e2e/` Playwright specs (11 tests) | Not executed | N/A | **Skipped** — require external Phase 85F/86 control server (`E2E_CONTROL_URL` / `E2E_CONTROL_TOKEN`) not checked into repository |

**Legacy Test Assertions Updated (5 files — aligned strictly to canonical backend IAM):**
1. `tests/platform-active-sessions.test.ts:450` — `52` → `69` canonical permissions.
2. `tests/platformRbacMatrix.test.ts` — reconciled across all 9 canonical roles, 68 active permissions, deprecated `tenants.provisioning.simulate` denied, removed `custom_operations_intern`, verified `platform_operator`/`operations_manager`/`technical_operator`/`compliance_auditor`/`readonly_auditor` exact backend access.
3. `tests/iam-governance.test.ts` — `68` active super-admin permissions, `Platform Owner / Super-Admin` safeguard message, `9` system / `0` custom initial roles, tests create their own custom role instead of relying on deleted fake `custom_operations_intern`.
4. `tests/provisioning-dry-run-integration.test.ts` — added `platform_owner`, `operations_manager`, `technical_operator` as authorized dry-run roles; removed `custom_operations_intern`.
5. `tests/billing-operations-monitoring.test.ts` — `readonly_auditor` canonically holds `operations.exceptions.read`, so `/subscriptions/exceptions` appears in its filtered nav.

---

## J. SA-00 Gap Register Update

| Gap ID | Status | Evidence |
| --- | --- | --- |
| `SA-GAP-004` | **CLOSED** | `lib/iam/canonicalCatalog.ts` mirrors all 69 backend permissions (68 active + 1 deprecated), 9 canonical roles, exact ranks, 6 MFA-mandatory roles; `lib/iam/rbac.ts` no longer strips the 17 live keys; unknown/deprecated keys are preserved for diagnostics and fail closed; fake `custom_operations_intern` removed. Verified by `platform-sa05-iam.test.ts`, `platformRbacMatrix.test.ts`, and live Chrome check #6, #7, #15. |
| `SA-GAP-009` | **PARTIALLY CLOSED** | `/platform-users` is now live API-backed (with `/analytics` closed in SA-02 and org routes already live). The remaining 11 fixture-only pages (`/approvals`, `/audit-logs`, `/communications`, `/data-governance`, `/exceptions`, `/features`, `/integrations`, `/settings`, `/subscriptions/plans/new`, `/support`, `/system-health`) stay open for SA-06–SA-12. |
| `SA-GAP-010` | **PARTIALLY CLOSED** | All IAM, invitation, break-glass, role/assignment/override, and account-lifecycle mutations integrated in SA-05 alongside SA-03/SA-04 org/provisioning mutations. Plans/addons/features/subscriptions/billing mutations remain open for SA-06/SA-07. |
| `SA-GAP-012` | **CLOSED (SA-05 Platform Scope)** | Deferred `/auth/accounts/platform/:userId/{activate,suspend,reactivate,disable,unlock}` integrated in `platformAuthApi.transitionPlatformAccountLifecycle()` and verified live (check #12). *(Note: self-service `verify-email`/`resend-verification`/`mfa/disable` remain intentionally unwrapped where unneeded or blocked for mandatory-MFA roles; tenant pool admin is out of Super Admin IAM scope.)* |
| `SA-GAP-016` | **PARTIALLY CLOSED** | Added `tests/platform-sa05-iam.test.ts` (8/8) and 16/16 isolated live Chrome Playwright checks covering IAM, RBAC, lifecycle, CSRF, SoD break-glass, unknown-permission fail-closed, and storage hygiene. Remaining modules' test suites stay open for SA-06–SA-13. |

---

## K. Technical Debt

### Carried Forward from SA-03 (Read-Only Backend — Unchanged)
- **`TD-SA03-001`** — Campus quota plan lookup reads `platform_tenant_subscription_profiles.plan_id ?? "plan_starter"`.
- **`TD-SA03-002`** — Lifecycle transition writes `audit_logs` but not `platform_tenant_lifecycle_events`.
- **`TD-SA03-003`** — `upsertRegistrationReview` omits `recordPlatformEvent()`.

### Carried Forward from SA-04 (Read-Only Backend — Unchanged)
- **`TD-SA04-001`** — Owner invitation resend accepts explicit `REVOKED` invitation IDs.
- **`TD-SA04-002`** — Owner invitation DTO omits email dispatch status; auto-superseded rows omit separate revoke audit events.
- **`TD-SA04-003`** — Stale provisioning dry-run Stage 4 warning/assumption text regarding `MONTHLY` commercial profile.
- **`TD-SA04-004`** — Missing `audit_logs` row on unexpected provisioning failure (`5xx`).
- **`TD-SA04-005`** — Provisioning history omits actor (`initiatedBy`) and replay HTTP status mismatch (`201` vs `200`).
- **`TD-SA04-006`** — No idempotency key on owner invitation resend.
- **`TD-SA04-007`** — Local transactional PostgreSQL provisioning only; external cloud infrastructure unsupported.

### Newly Discovered in SA-05 (Read-Only Backend — Not Modified)
- **`TD-SA05-001`** — `PlatformUsersIamRepository.updateOperator` (`platform-users-iam.repository.ts:909-959`) ignores `patch.requireMfa` (omits `preferencesJson`) and lacks actor-vs-target rank check on profile edits.
- **`TD-SA05-002`** — `expireStaleBreakGlassSessions` (`platform-users-iam.repository.ts:1691-1706`) marks expired rows without emitting `platform.break_glass.expired` audit events; `controller.listBreakGlass` ignores parsed `page`/`limit`.
- **`TD-SA05-003`** — Break-glass sessions are audited governance records only: no middleware enforces active break-glass rows for temporary elevation, and schema column `secondApprovedBy` is unused.
- **`TD-SA05-004`** — `listOperators` and `listOperatorInvitations` omit pagination `meta`/total counts.
- **`TD-SA05-005`** — `AuthRepository.transitionAccountStatus` (`auth.repository.ts:4458-4605`) lacks source-to-target status transition checks and an explicit `platform-owner-guard` advisory lock.
- **`TD-SA05-006`** — `createOrInviteOperator` lacks idempotency keys and omits `emailDispatchStatus`.
- **`TD-SA05-007`** — No backend endpoints for admin-initiated MFA reset, admin recovery-code regeneration, or admin forced password reset for another operator.
- **`TD-SA05-008`** — Non-auth IAM endpoints (`/users`, `/iam/*`, `/rbac/*`) lack rate limiting (`SA-GAP-017`).

---

## L. Next Phase Recommendation

All SA-05 acceptance criteria are satisfied (with documented non-blocking backend limitations noted in Section K). Per `backend/docs/PHASE_SA_00_SUPER_ADMIN_INTEGRATION_ROADMAP.md`, the recommended next phase is:

**Phase SA-06 — Plans, Modules, Features & Entitlements** (`/features`, `/subscriptions/plans`, `/subscriptions/plans/new`, `/subscriptions/plans/[planId]`, `SA-GAP-008` plan route, `SA-GAP-009` `/features` & `/subscriptions/plans/new`, `SA-GAP-010` plans/addons/features subset, and dual-approval `FEATURE_OVERRIDE` handling).

**Stopped at SA-05 per instruction. SA-06 has not been started.**
