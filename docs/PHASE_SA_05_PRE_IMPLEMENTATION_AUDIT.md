# Phase SA-05 — Pre-Implementation Audit: Platform Users, Canonical RBAC & Break-Glass Integration

**Project:** Joey SaaS School Management System  
**Phase:** SA-05 — Platform Users, Canonical RBAC & Break-Glass Integration  
**Date:** 2026-12-30  
**Authorized Repository:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Read-Only Repositories:** `backend/`, `frontend/`  

---

## 1. Repository Baseline Snapshot (Pre-SA-05)

| Repository | Branch | HEAD Commit | Tracked Modified | Untracked | Notes |
| --- | --- | --- | ---: | ---: | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | 39 | 22 | Preserved SA-01 through SA-04 work |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | 19 | 35 | Pre-existing W13–W18 and SA-00 docs; READ-ONLY |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | 0 | 0 | Clean; READ-ONLY |

---

## 2. Dashboard IAM Baseline Audit

### 2.1 Existing Dashboard IAM Files Inspected
- `lib/iam/fixtures.ts` (`52` permissions, `6` system roles + `1` fake custom role `custom_operations_intern`, `7` demo users `ENHANCED_PLATFORM_USERS`).
- `lib/iam/rbac.ts` (`KNOWN_PLATFORM_PERMISSION_IDS` derived from the stale 52-key fixture list; `resolveEffectivePlatformPermissions()` and `hasPlatformPermission()` silently strip all 17 backend-only permission keys!).
- `lib/iam/evaluator.ts` (`isSuperAdmin` checks only `super_admin` — misses `platform_owner`; last-admin safeguard checks only `super_admin` — misses `platform_owner`).
- `lib/types/iam.ts` and `lib/types/platform-users.ts` (missing `platform_owner`, `operations_manager`, `technical_operator`, rank, MFA requirement, deprecation flags, and `PLATFORM_PERMISSION_DOMAIN` values for `iam.invitations`, `privacy.platform`, `integrations.hub`, `iam.sessions`, `iam.break_glass`, `system.workers`, `billing.refunds`).
- `app/platform-users/page.tsx` (100% `usePlatformStore()` fixture-backed; zero live API calls; no invitations tab; no break-glass tab; no account recovery/unlock/disable controls; no session revocation; no permission overrides; hardcoded simulated event badge).
- `components/iam/*` (`IamSummaryCards.tsx`, `PlatformBoundaryNotice.tsx`, `PlatformVsTenantSeparationCard.tsx`, `UserDetailModal.tsx`, `CreateUserModal.tsx`, `RoleDetailModal.tsx`, `CreateRoleModal.tsx`, `RolePermissionMatrix.tsx`).
- `lib/api/platform-auth-api.ts` (already wraps `GET /rbac/me` cleanly; `buildPlatformSessionFromBackend()` passes `permissionIds: [...params.authz.effectivePermissions]`, though downstream `hasPlatformPermission()` / `resolveEffectivePlatformPermissions()` currently strip the 17 missing keys!).
- `lib/api/platformService.ts` (contains only `listPlatformUsers()` at `L1076-L1093`; zero other `/users`, `/iam`, or `/rbac` methods).
- `lib/billing/billingPermissions.ts` (read/route extra gates documented for SA-07 — left untouched in SA-05 per scope).
- `components/providers/PlatformStoreContext.tsx:1295` and `components/readiness/ReadinessAndProvisioningPanel.tsx:48` (mock-only simulator references still check deprecated `tenants.provisioning.simulate`).
- `lib/data/initial-data.ts:1506` (fixture user references `custom_operations_intern`).
- `lib/auth/platformDemoAccounts.ts` and `lib/auth/platformAuthFlowService.ts` (mock-auth only, gated behind `isPlatformMockAuthEnabled()`).

### 2.2 Stale Role & Permission Test Assertions Found
- `tests/platformRbacMatrix.test.ts`: asserts `INITIAL_PLATFORM_PERMISSIONS.length === 52`, `custom_operations_intern`, and old over-granted `platform_operator`/`support_lead`/`billing_admin` + under-granted `compliance_auditor`/`readonly_auditor` permissions.
- `tests/platform-active-sessions.test.ts:450`: asserts `INITIAL_PLATFORM_PERMISSIONS.length === 52`.
- `tests/iam-governance.test.ts`: references `custom_operations_intern` and old role/user fixture assumptions.
- `tests/provisioning-dry-run-integration.test.ts:761`: references `custom_operations_intern`.
- `tests/p06PlatformOperationsSupportAudit.test.ts` and `tests/p07CrossAppIntegrationAndReadiness.test.ts`: use `ENHANCED_PLATFORM_USERS` and `INITIAL_PLATFORM_ROLES` (`usr_support_03`, `usr_audit_05`).

---

## 3. Canonical Backend IAM Reconciliation Audit

Verified directly by executing `tsx` against `backend/src/modules/rbac/permission-registry.ts` and `backend/src/modules/rbac/role-templates.ts`.

### 3.1 Totals
- **Backend permissions:** **69** (`68` active assignable + `1` deprecated non-assignable: `tenants.provisioning.simulate`).
- **Dashboard permissions (pre-SA-05):** **52** (`0` extra, **17 missing**).
- **Backend canonical roles:** **9** (`6` MFA-required in staging/production).
- **Dashboard roles (pre-SA-05):** **6** system + `1` fake custom role (`custom_operations_intern`). Missing **3** canonical roles: `platform_owner`, `operations_manager`, `technical_operator`.

### 3.2 Canonical Backend Role Hierarchy (`role-templates.ts:83-105`)

| Role Key | Display Name | Rank | MFA Mandatory | System Critical | Backend Perms | Pre-SA-05 Dashboard |
| --- | --- | ---: | :---: | :---: | ---: | --- |
| `platform_owner` | Platform Owner | 100 | Yes | Yes | 68 | **Missing** |
| `super_admin` | Platform Super Admin | 90 | Yes | Yes | 68 | 52 (+1 deprecated, -17 missing) |
| `operations_manager` | Operations Manager | 60 | Yes | No | 38 | **Missing** |
| `platform_operator` | Platform Administrator | 40 | Yes | No | 26 | 33 (+15 over-grants, -8 missing) |
| `technical_operator` | Platform Technical Operator | 40 | Yes | No | 18 | **Missing** |
| `support_lead` | Support Agent / Lead | 30 | No | No | 13 | 24 (+13 over-grants, -2 missing) |
| `billing_admin` | Platform Finance Administrator | 30 | Yes | No | 11 | 14 (+4 over-grants, -1 missing) |
| `compliance_auditor` | Platform Compliance Officer | 20 | No | No | 18 | 17 (+6 over-grants, -7 missing) |
| `readonly_auditor` | Platform Read-Only Auditor | 10 | No | No | 21 | 9 (+0 over-grants, -12 missing) |

Unknown role defaults (`role-templates.ts:107-109`): `PLATFORM_UNKNOWN_ACTOR_ROLE_RANK = 20`, `PLATFORM_UNKNOWN_TARGET_ROLE_RANK = 50`, `PLATFORM_SYSTEM_CRITICAL_UNKNOWN_ROLE_RANK = 70`.

Canonical aliases (`role-templates.ts:69-77`): `platform_admin` / `platform_administrator` → `platform_operator`, `support_agent` → `support_lead`, `finance_admin` / `finance_administrator` → `billing_admin`, `compliance_officer` → `compliance_auditor`, `read_only_auditor` → `readonly_auditor`.

### 3.3 The 17 Missing Backend Permission Keys
1. `iam.invitations.read`
2. `iam.invitations.manage`
3. `support.tenant_access.request`
4. `support.tenant_access.approve`
5. `support.tenant_access.use`
6. `privacy.platform.view`
7. `privacy.platform.manage`
8. `privacy.platform.compliance.review`
9. `privacy.platform.incidents.manage`
10. `billing.refunds.manage`
11. `billing.refunds.approve`
12. `iam.sessions.revoke`
13. `iam.break_glass.request`
14. `iam.break_glass.approve`
15. `integrations.hub.read`
16. `integrations.hub.manage`
17. `system.workers.manage`

### 3.4 Deprecated Permission
- `tenants.provisioning.simulate` — `isDeprecated: true`, `isAssignable: false`. Retained strictly for historical/deprecated display metadata; excluded from active role grants and fail-closed in active authorization checks.

---

## 4. Complete Backend Endpoint Verification

All platform endpoints require `requirePlatformAuth` + `loadPlatformAuthorization`, HttpOnly cookies, and `X-CSRF-Token` on unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`).

### 4.1 Platform Users & Operator Administration (`platform.routes.ts:965-1003`)

| Method | Route (`/api/platform/v1/...`) | Permission | Request Schema | Response Shape | Notes / Risks |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/users` | `iam.users.read` | `page`, `limit` (`1..200`), `search?`, `status?` | `{ items: OperatorRow[] }` *(no `meta`/total count)* | Excludes deleted; no sorting |
| `POST` | `/users` | `iam.users.create` | `createPlatformOperatorSchema` (`email`, `firstName`, `lastName`, `department?`, `roleKey`, `requireMfa`, `sendInviteEmail`, `expiresInHours` `1..336`, `temporaryPassword?`) | `201` `{ user, profile, mfa, roleAssignments, permissionOverrides, activeSessions, latestInvitation }` | Invitation-based default (no password exposed); checks actor rank & assignable perms; rate-limit none |
| `GET` | `/users/:userId` | `iam.users.read` | UUID `userId` | `{ user, profile, mfa, roleAssignments, permissionOverrides, activeSessions, latestInvitation }` | No password hash, MFA secret, recovery codes, or tokens returned |
| `PATCH` | `/users/:userId` | `iam.users.update` | `firstName?`, `lastName?`, `displayName?`, `jobTitle?`, `department?`, `requireMfa?` | Updated `platform_users` row | **Defect `TD-SA05-001`**: ignores `patch.requireMfa` & lacks rank check on profile update |
| `POST` | `/users/:userId/suspend` | `iam.users.suspend` | `{ reason: 3..500 }` | Operator detail | Self forbidden; rank `< actor` (unless none); admin targets require `iam.users.roles.assign`/`iam.roles.manage`/`platform_owner`/`super_admin`; revokes sessions |
| `POST` | `/users/:userId/reactivate` | `iam.users.suspend` | `{ reason: 3..500 }` | Operator detail | Same self/rank guards; sets `ACTIVE` and clears lockout counters |
| `POST` | `/users/:userId/sessions/revoke` | `iam.sessions.revoke` | `{ reason: 3..500 }` | `{ userId, revokedCount }` | Rank hierarchy (`< 100` cannot revoke peer/higher); explicit DENY override blocks even self; clears cookies on self |
| `GET` | `/users/:userId/security-history` | `audit.logs.read` | UUID `userId` | `{ loginAttempts, securityEvents, operatorActivity }` (limit 50 each) | Redact metadata/IPs responsibly in UI |

### 4.2 Operator Invitations (`platform.routes.ts:1019-1033`)

| Method | Route (`/api/platform/v1/...`) | Permission | Request Schema | Response Shape | Notes |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/iam/invitations` | `iam.invitations.read` | `page`, `limit` (`1..100`), `status?`, `search?` | `{ items: Invitation[] }` *(no `meta`/total)* | Never returns `tokenHash` or raw token |
| `POST` | `/iam/invitations/:id/resend` | `iam.invitations.manage` | `{ expiresInHours?: 1..336 }` | Updated invitation snapshot | Rejects `ACCEPTED`/`REVOKED` with `409`; checks actor role rank & assignable perms; non-idempotent |
| `POST` | `/iam/invitations/:id/revoke` | `iam.invitations.manage` | `{ reason?: 3..500 }` | Revoked invitation snapshot | Rejects `ACCEPTED`/`REVOKED` with `409` |

### 4.3 Break-Glass Sessions (`platform.routes.ts:1004-1018`)

| Method | Route (`/api/platform/v1/...`) | Permission | Request Schema | Response Shape | Notes |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/iam/break-glass` | `audit.logs.read` | `status?` *(ignores `page`/`limit` in repo)* | `{ items: BreakGlassSession[] }` | Auto-expires stale `ACTIVE` rows (`TD-SA05-002`: no `platform.break_glass.expired` audit row on bulk sweep) |
| `POST` | `/iam/break-glass` | `iam.break_glass.request` | `{ targetTenantId?, justification (10..1000), scope (3..120), requestedDurationMinutes (5..240) }` | `201` BreakGlassSession (`REQUESTED`) | Records audit `platform.break_glass.requested` |
| `POST` | `/iam/break-glass/:id/decide` | `iam.break_glass.approve` | `{ decision: "APPROVE" \| "REJECT" \| "REVOKE", reason (3..500) }` | Updated BreakGlassSession | `APPROVE` immediately transitions `REQUESTED` → `ACTIVE` with `expiresAt = now + requestedDurationMinutes`; **no separate `/activate` endpoint**; `APPROVE`/`REJECT` enforce SoD (`operatorUserId !== actorUserId`); `REVOKE` permits self-containment; **Defect `TD-SA05-003`**: DB record only — does not issue temporary elevation tokens or alter live RBAC enforcement |

### 4.4 Platform RBAC Management (`rbac.routes.ts:283-341, 406-410`)

| Method | Route (`/api/platform/v1/rbac/...`) | Permission | Request Schema | Response Shape | Notes |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/me` | Authenticated | — | `PlatformAuthorizationSnapshot` | Effective permissions & roles |
| `GET` | `/permissions` | `iam.permissions.view` | `pool?`, `moduleId?`, `featureId?`, `resource?`, `scope?`, `sensitivity?`, `assignableOnly?`, `search?` | `{ permissions, total }` | Filter `pool=PLATFORM` for platform IAM |
| `POST` | `/permissions/sync` | `iam.roles.manage` | `{}` | `{ count, reconciledRolesCount }` | Syncs canonical catalog into DB |
| `GET` | `/roles` | `iam.roles.read` | — | `{ roles, total }` | Includes `isSystem`, `isSystemCritical`, `directPermissions`, `inheritedPermissions`, `effectivePermissions`, `assignedUserCount` |
| `POST` | `/roles` | `iam.roles.create` | `{ key, name, description?, parentRoleId?, permissionKeys (1..120), reason? }` | `201` `{ role }` | **Custom platform roles ARE supported**; rejects deprecated/unknown/unheld permissions & higher parent perms |
| `PUT` | `/roles/:roleId/permissions` | `iam.roles.manage` | `{ permissionKeys (max 450), reason? }` | `{ role }` | Rejects `isSystem \|\| isSystemCritical` (`403 SYSTEM_ROLE_PROTECTED`); rejects deprecated/unknown/unheld perms |
| `DELETE` | `/roles/:roleId` | `iam.roles.manage` | — | `{ deletedRoleId }` | Rejects system/critical roles (`403`), in-use roles (`409 ROLE_IN_USE`), parent roles (`409`), higher-ranked roles (`403`) |
| `POST` | `/assignments` | `iam.users.roles.assign` | `{ platformUserId, roleId, isTemporary?, startsAt?, expiresAt?, reason? }` | `201` `{ assignmentId }` | Blocks self-assignment, higher-ranked role, unheld perms |
| `POST` | `/assignments/:assignmentId/revoke` | `iam.users.roles.assign` | `{ reason (3..500) }` | `{ revoked: true, assignmentId }` | Advisory-lock `platform-owner-guard` blocks revoking last `platform_owner`/`super_admin` (`409`); blocks higher-ranked role |
| `POST` | `/overrides` | `iam.users.roles.assign` | `{ platformUserId, permissionKey, effect: "ALLOW" \| "DENY", startsAt?, expiresAt?, reason }` | `201` `{ overrideId }` | Blocks self-`ALLOW`, deprecated/unknown/non-platform perm, higher-ranked target, unheld `ALLOW` perm |
| `POST` | `/overrides/:overrideId/revoke` | `iam.users.roles.assign` | `{ reason (3..500) }` | `{ revoked: true, overrideId }` | Blocks higher-ranked target |
| `GET` | `/audit-logs` | `audit.logs.read` | `targetUserId?`, `targetRoleId?`, `action?`, `limit` (`1..200`) | `{ logs, total }` | Immutable `permission_audit_logs` |

*Legacy routes NOT called:* `POST /rbac/tenants/:tenantId/provision` (deprecated), `PUT /rbac/tenants/:tenantId/subscription` (`410 Gone`), `POST /rbac/tenants/:tenantId/entitlement-overrides` (`410 Gone`).

### 4.5 Deferred SA-01 Account Lifecycle Endpoints (`auth.routes.ts:237-267`)

| Method | Route (`/api/platform/v1/auth/...`) | Permission | Request Schema | Response Shape | Notes |
| --- | --- | --- | --- | --- | --- |
| `POST` | `/accounts/:pool/:userId/activate` | `iam.users.suspend` | `{ reason?: 3..500 }` | `{ userId, pool, previousStatus, newStatus, revokedSessionCount, actorRank?, targetRank? }` | UI restricts to `platform` pool & `PENDING_INVITE`/`PENDING_VERIFICATION` |
| `POST` | `/accounts/:pool/:userId/suspend` | `iam.users.suspend` | `{ reason?: 3..500 }` | Same | Revokes active sessions; self & peer/higher rank blocked |
| `POST` | `/accounts/:pool/:userId/reactivate` | `iam.users.suspend` | `{ reason?: 3..500 }` | Same | Clears lockout; self & peer/higher rank blocked |
| `POST` | `/accounts/:pool/:userId/disable` | `iam.users.suspend` | `{ reason?: 3..500 }` | Same | Sets `DEACTIVATED`, revokes active sessions; self & peer/higher rank blocked |
| `POST` | `/accounts/:pool/:userId/unlock` | `iam.users.suspend` | `{ reason?: 3..500 }` | Same | Clears `failedLoginAttempts`/`lockedUntil`/`lockedAt` and sets `ACTIVE`; UI restricts to `LOCKED` |

*Unsupported Admin Account Operations (do NOT fabricate or simulate):*
- Admin-initiated MFA reset for another operator (no endpoint; only self-service `POST /auth/mfa/disable` exists, blocked for mandatory roles).
- Admin-initiated recovery-code regeneration for another operator (no endpoint; SA-01 self-service regeneration preserved).
- Admin-initiated forced password reset for another operator (no endpoint; self-service `/forgot-password` exists).
- Admin-viewing another operator's MFA secrets or recovery-code values (prohibited & no endpoint).
- Separate `/iam/break-glass/:id/activate` or `/expire` endpoints (approval activates immediately; `GET /iam/break-glass` auto-expires).
- Backend-backed `secondApprovedBy` two-person break-glass approval (column exists in schema, not implemented in `decideBreakGlass`).

---

## 5. Newly Discovered Backend Technical Debt (Read-Only — Not Modified)

- **`TD-SA05-001`** — `PlatformUsersIamRepository.updateOperator` (`platform-users-iam.repository.ts:909-959`) accepts `requireMfa` in schema and enters the `if` branch, yet omits `preferencesJson` from the DB `.set(...)` call, silently ignoring `requireMfa` updates. It also omits actor-vs-target role-rank hierarchy validation on profile edits.
- **`TD-SA05-002`** — `PlatformUsersIamRepository.expireStaleBreakGlassSessions` (`platform-users-iam.repository.ts:1691-1706`) marks expired `ACTIVE` break-glass sessions `EXPIRED` without emitting `platform.break_glass.expired` audit events (unlike `decideBreakGlass`). Additionally, `controller.listBreakGlass` drops parsed `page`/`limit` query parameters and returns all matching rows.
- **`TD-SA05-003`** — Break-glass sessions (`platform_break_glass_sessions`) are audited governance records only: no backend middleware reads active break-glass rows to grant time-bound elevation, and the schema column `secondApprovedBy` is unused (`decideBreakGlass` enforces single independent approver SoD on `APPROVE`/`REJECT`).
- **`TD-SA05-004`** — `PlatformUsersIamRepository.listOperators` and `listOperatorInvitations` return `{ items }` without pagination `meta`/total counts.
- **`TD-SA05-005`** — `AuthRepository.transitionAccountStatus` (`auth.repository.ts:4458-4605`) does not validate source-to-target status transitions (e.g., `UNLOCK` on a `DEACTIVATED` account would set it `ACTIVE`) and lacks an explicit `platform-owner-guard` advisory lock (relying indirectly on `targetMaxRank >= actorMaxRank` peer rejection).
- **`TD-SA05-006`** — `PlatformUsersIamRepository.createOrInviteOperator` does not enforce idempotency keys and omits `emailDispatchStatus` from its response (cannot confirm inbox delivery when `EMAIL_PROVIDER=dev`).
- **`TD-SA05-007`** — No backend endpoints exist for admin-initiated MFA reset, admin-initiated recovery-code regeneration, or admin-forced password reset for another platform operator.
- **`TD-SA05-008`** — Non-auth IAM endpoints (`/users`, `/iam/*`, `/rbac/*`) lack rate limiting (`SA-GAP-017`).

---

## 6. SA-05 Implementation Plan (Dashboard Only)

1. Create `lib/iam/canonicalCatalog.ts` holding the exact 69 backend permissions, 9 canonical roles, ranks, MFA-required set, aliases, and fail-closed classification helpers.
2. Update `lib/types/iam.ts` and `lib/types/platform-users.ts` to cover all canonical roles, domains, actions, ranks, MFA flags, and deprecation metadata.
3. Reconcile `lib/iam/fixtures.ts`, `lib/iam/rbac.ts`, `lib/iam/evaluator.ts`, and `lib/data/initial-data.ts` (zero silent stripping of live backend keys, fail-closed on deprecated & unknown permissions, remove `custom_operations_intern`, preserve unknown keys in normalized session snapshots, protect last active `platform_owner`/`super_admin`, align `/platform-users` route policy).
4. Extend `lib/api/platform-auth-api.ts` (preserve raw/unknown/deprecated permission keys from `/rbac/me` + add `transitionPlatformAccountLifecycle()` for `/auth/accounts/platform/:userId/*`) and `lib/types/auth.ts`.
5. Create `lib/api/platformIamApi.ts` (using shared `platformApiClient` — NO duplicate client!) and `lib/iam/iamManagement.ts` covering all verified `/users/*`, `/iam/invitations*`, `/iam/break-glass*`, and `/rbac/*` endpoints with strict Zod validation, `retries: 0`, `retryOnAuthRefresh: false` on unsafe privileged mutations, and secret/error sanitization.
6. Build `components/iam/PlatformUsersLiveView.tsx` + focused modals (`OperatorDetailLiveModal.tsx`, `CreateOperatorLiveModal.tsx`, `BreakGlassModals.tsx`, `RbacRoleModals.tsx`, `AccountLifecycleActionModal.tsx`, `RevokeOperatorSessionsModal.tsx`, `OperatorInvitationActionModal.tsx`, `PermissionOverrideModal.tsx`) wired cleanly into `app/platform-users/page.tsx` when `getPlatformDataSourceMode() === 'api'`, while keeping `PlatformUsersMockView` strictly isolated to explicit mock/demo mode.
7. Update existing IAM/RBAC unit tests affected by the canonical reconciliation and add comprehensive `tests/platform-sa05-iam.test.ts`.
8. Run `tsc --noEmit`, `npm test`, ESLint on every changed/created file, `npm run build`, security/storage audits, and isolated real-Chrome Playwright verification against an ephemeral PostgreSQL 17 DB + Redis DB `11`.
9. Create `docs/PHASE_SA_05_COMPLETION_REPORT.md` and stop for review.
