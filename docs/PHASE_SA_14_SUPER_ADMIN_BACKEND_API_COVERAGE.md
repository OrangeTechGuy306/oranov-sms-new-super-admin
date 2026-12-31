# Phase SA-14 — Super Admin Backend API Endpoint Coverage & Unused Services Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-14 — Super Admin Orphaned Pages, API Endpoint Coverage & 100% Integration Gap Audit  
**Execution Mode:** Audit Only — Zero Application Code Changes  
**Audit Date:** 2026-12-31  
**Verified Sources:** Express route files directly (never OpenAPI alone) + `dashboard/lib/api/*.ts` consumer tracing

---

## 1. Executive Summary & Express-Verb Cross-Check

Every platform-relevant Express route was parsed directly from backend router source files and cross-checked 1:1 against raw Express HTTP verb registrations (`.get`, `.post`, `.put`, `.patch`, `.delete`, `.all`, `.route`):

| Backend Router File | Router / Mount | Raw Verbs | Parsed |
| --- | --- | ---: | ---: |
| `backend/src/routes/platform.routes.ts` | `GET /api/platform/v1/system/status` | 1 | 1 |
| `backend/src/modules/auth/auth.routes.ts` | `createPlatformAuthRouter` → `/api/platform/v1/auth` | 29 | 29 |
| `backend/src/modules/rbac/rbac.routes.ts` | `createPlatformRbacRouter` → `/api/platform/v1/rbac` | 21 | 21 |
| `backend/src/modules/organization/organization.routes.ts` | `createPlatformOrganizationRouter` → `/api/platform/v1/organizations` | 7 | 7 |
| `backend/src/modules/privacy/privacy.routes.ts` | `platformPrivacyRouter` → `/api/platform/v1/privacy` | 13 | 13 |
| `backend/src/modules/platform/platform.routes.ts` | `platformRouter` → `/api/platform/v1` | 136 | 136 |
| `backend/src/modules/platform/platform.routes.ts` | `publicBillingWebhookRouter` → `/api/v1/public/platform-billing/webhooks` | 1 | 1 |
| **Total Super Admin / Platform-Relevant Endpoints** | **`207` `/api/platform/v1/*` + `1` public billing webhook** | **208** | **208** |

Out-of-scope adjacent routes verified separately (not counted in the 208 SA denominator):
- **Infrastructure probes (`2`):** `GET /healthz`, `GET /readyz` (`src/health/health.routes.ts`).
- **Tenant-facing platform-control endpoints (`11`):** `/api/v1/support/tickets*` (`6`), `/api/v1/platform-notices*` (`2`), `/api/v1/platform/notices*` (`2` compat aliases), `/api/v1/entitlements` (`1`) — owned by Tenant Dashboard (`frontend/`).

*(Note on `platform.openapi.ts`: contains `107` `operationId:` definitions / `113` template-literal `${API_NAMESPACES.PLATFORM}` matches, and all 136 `platformRouter` path tails appear in the file, though schema/behavior omissions remain open under `TD-SA09-008`, `TD-SA10-007`, and `TD-SA11-008`. OpenAPI was never treated as proof of correctness.)*

---

## 2. Classification Roll-Up (All 208 Endpoints)

| Integration Classification | Count | % of 208 |
| --- | ---: | ---: |
| **Connected & fully used** *(incl. backend-limited reads/writes with caveats noted below)* | **189** | **90.9%** |
| **Connected but partially used** *(subset of pools/providers exposed)* | **6** | **2.9%** |
| **Available on backend, NOT connected in UI/API** *(missing UI or wrapper)* | **4** | **1.9%** |
| **External-gateway-only, not connected** *(gateways disabled locally)* | **1** | **0.5%** |
| **Intentionally withheld in UI** *(security / cross-domain side-effect risk)* | **3** | **1.4%** |
| **Superseded / defective legacy endpoint** *(replaced by `dry-run`)* | **1** | **0.5%** |
| **Deprecated / Disabled (`410 Gone`)** | **3** | **1.4%** |
| **Not applicable to SA UI** *(server-to-server webhook receiver)* | **1** | **0.5%** |
| **TOTAL** | **208** | **100.0%** |

> **Critical security caveat:** All `207` `/api/platform/v1/*` routes sit behind `createPlatformCsrfMiddleware` (cookie-auth mutations), **but non-auth endpoints lack general Redis-backed rate limiting (`TD-SA05-008` / `SA-GAP-017`)**. In addition, `platformRouter` enforces `requirePlatformAuth` + `loadPlatformAuthorization`, whereas `GET /api/platform/v1/system/status` has **no** `requirePlatformAuth` (`SA14-SEC-002`).

---

## 3. Complete Endpoint-by-Endpoint Inventory (208 Endpoints)

### 3.1 System Status (`1`)
| Method | Route | Handler (`src/...`) | Permission | Dashboard Page / Wrapper | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/api/platform/v1/system/status` | inline (`routes/platform.routes.ts:46`) | **None** (`platformContext` only) | `/system-health` → `platformSystemHealthApi.getStaticSystemStatus` | **Connected** | `SA14-SEC-002`: unauthenticated static metadata response. |

### 3.2 Auth & Account Lifecycle (`29` — `src/modules/auth/auth.routes.ts`)
*(RL = auth rate limiter enabled; CSRF = platform double-submit CSRF on non-safe cookie requests.)*

| Method | Route | Handler | Perm / Guard | RL | Wrapper (`platformAuthApi`) / Page | Status | Notes |
| --- | --- | --- | --- | :---: | --- | --- | --- |
| `POST` | `/auth/login` | `platformLogin` | Public | RL | `login` → `/login` | Connected | Sets HttpOnly cookies + CSRF cookie. |
| `POST` | `/auth/login/2fa` | `completeTwoFactor("platform")` | Public (challenge) | RL | `verifyLoginMfa` → `/2fa` | Connected | `rememberMe` propagated (SA-01). |
| `POST` | `/auth/login/2fa/resend` | `resendTwoFactor("platform")` | Public (challenge) | RL | `resendLoginMfa` → `/2fa` | Connected | — |
| `POST` | `/auth/refresh` | `refresh("platform")` | Refresh cookie | RL | `refreshSession` → `platformApiClient` | Connected | Single-flight refresh. |
| `POST` | `/auth/forgot-password` | `forgotPassword("platform")` | Public | RL | `requestPasswordReset` → `/forgot-password` | Connected | `EMAIL_PROVIDER=dev`. |
| `GET` | `/auth/reset-password/verify` | `verifyResetToken("platform")` | Public | RL | `verifyPasswordResetToken` → `/reset-password` | Connected | — |
| `POST` | `/auth/reset-password` | `resetPassword("platform")` | Public | RL | `resetPassword` → `/reset-password` | Connected | — |
| `GET` | `/auth/invitations/verify` | `verifyPlatformInvitation` | Public | RL | `verifyInvitation` → `/accept-invitation` | Connected | — |
| `POST` | `/auth/invitations/accept` | `acceptPlatformInvitation` | Public | RL | `acceptInvitation` → `/accept-invitation` | Connected | — |
| `POST` | `/auth/verify-email` | `verifyEmailPost("platform")` | Public | RL | **None** | **Not connected** | **`SA14-AUTH-002`**: missing `/verify-email` page & wrapper. |
| `GET` | `/auth/verify-email` | `verifyEmailGet("platform")` | Public | RL | **None** | **Not connected** | **`SA14-AUTH-002`**. |
| `POST` | `/auth/resend-verification` | `resendVerification("platform")` | Public | RL | **None** | **Not connected** | **`SA14-AUTH-002`**. |
| `POST` | `/auth/logout` | `logout("platform")` | `requirePlatformAuth` | — | `logout` → `TopBar`, `/403` | Connected | — |
| `POST` | `/auth/logout-all` | `logoutAll("platform")` | `requirePlatformAuth` | — | `logoutAll` → `/security/sessions` | Connected | — |
| `GET` | `/auth/me` | `getPlatformMe` | `requirePlatformAuth` | — | `getMe` → `PlatformAuthContext` | Connected | — |
| `GET` | `/auth/session` | `getPlatformMe` | `requirePlatformAuth` | — | `getSession` → `platformAuthService` | Connected | Alias of `/auth/me`. |
| `GET` | `/auth/sessions` | `listSessions("platform")` | `requirePlatformAuth` | — | `listSessions` → `/security/sessions` | Connected | — |
| `POST` | `/auth/sessions/revoke-others` | `revokeOtherSessions("platform")` | `requirePlatformAuth` | RL | `revokeOtherSessions` → `/security/sessions` | Connected | — |
| `DELETE` | `/auth/sessions/:sessionId` | `revokeSession("platform")` | `requirePlatformAuth` | RL | `revokeSession` → `/security/sessions` | Connected | — |
| `POST` | `/auth/change-password` | `changePassword("platform")` | `requirePlatformAuth` | RL | `changePassword` → `/change-password` | Connected | — |
| `POST` | `/auth/mfa/enroll` | `enrollMfa("platform")` | `requirePlatformAuth` | RL | `initiateMfaEnrollment` → `/mfa-enroll` | Connected | — |
| `POST` | `/auth/mfa/verify` | `confirmMfa("platform")` | `requirePlatformAuth` | RL | `confirmMfaEnrollment` → `/mfa-enroll` | Connected | — |
| `POST` | `/auth/mfa/disable` | `disableMfa("platform")` | `requirePlatformAuth` | RL | **None** | **Not connected** | **`SA14-AUTH-002`**: blocked for 6 MFA-mandatory roles; absent for 3 optional roles. |
| `POST` | `/auth/mfa/recovery-codes/regenerate` | `regenerateRecoveryCodes("platform")` | `requirePlatformAuth` | RL | `regenerateMfaRecoveryCodes` → `/security/sessions` | Connected | — |
| `POST` | `/auth/accounts/:pool/:userId/activate` | `accountLifecycleAction("ACTIVATE")` | `iam.users.suspend` | — | `transitionPlatformAccountLifecycle` → `/platform-users` | **Partially connected** | **`SA14-AUTH-001`**: hardcoded `pool=platform`; `pool=tenant` unexposed. `TD-SA05-005`. |
| `POST` | `/auth/accounts/:pool/:userId/suspend` | `accountLifecycleAction("SUSPEND")` | `iam.users.suspend` | — | Same | **Partially connected** | Same (`SA14-AUTH-001`, `TD-SA05-005`). |
| `POST` | `/auth/accounts/:pool/:userId/reactivate` | `accountLifecycleAction("REACTIVATE")` | `iam.users.suspend` | — | Same | **Partially connected** | Same (`SA14-AUTH-001`, `TD-SA05-005`). |
| `POST` | `/auth/accounts/:pool/:userId/disable` | `accountLifecycleAction("DISABLE")` | `iam.users.suspend` | — | Same | **Partially connected** | Same (`SA14-AUTH-001`, `TD-SA05-005`). |
| `POST` | `/auth/accounts/:pool/:userId/unlock` | `accountLifecycleAction("UNLOCK")` | `iam.users.suspend` | — | Same | **Partially connected** | Same (`SA14-AUTH-001`, `TD-SA05-005`). |

### 3.3 RBAC & Support Access (`21` — `src/modules/rbac/rbac.routes.ts`)
| Method | Route | Handler | Permission | Wrapper / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/rbac/me` | `getPlatformMyAuthorization` | Auth-only | `platformAuthApi.getMyAuthorization` | Connected | Exact 69/9/6 parity. |
| `GET` | `/rbac/permissions` | `listPlatformPermissions` | `iam.permissions.view` | `platformIamApi.listPermissions` + **`platformSupportApi.listTenantPermissionCatalog`** (`?pool=TENANT`) | Connected | Duplicate wrapper (different pool param). |
| `POST` | `/rbac/permissions/sync` | `syncPlatformPermissionCatalog` | `iam.roles.manage` | `platformIamApi.syncPermissionCatalog` → `/platform-users` | Connected | — |
| `GET` | `/rbac/roles` | `listPlatformRoles` | `iam.roles.read` | `platformIamApi.listRoles` → `/platform-users` | Connected | — |
| `POST` | `/rbac/roles` | `createPlatformRole` | `iam.roles.create` | `platformIamApi.createRole` → `/platform-users` | Connected | — |
| `PUT` | `/rbac/roles/:roleId/permissions` | `setPlatformRolePermissions` | `iam.roles.manage` | `platformIamApi.setRolePermissions` → `/platform-users` | Connected | — |
| `DELETE` | `/rbac/roles/:roleId` | `deletePlatformRole` | `iam.roles.manage` | `platformIamApi.deleteRole` → `/platform-users` | Connected | — |
| `POST` | `/rbac/assignments` | `assignPlatformRole` | `iam.users.roles.assign` | `platformIamApi.assignRole` → `/platform-users` | Connected | — |
| `POST` | `/rbac/assignments/:assignmentId/revoke` | `revokePlatformRoleAssignment` | `iam.users.roles.assign` | `platformIamApi.revokeRoleAssignment` → `/platform-users` | Connected | — |
| `POST` | `/rbac/overrides` | `createPlatformOverride` | `iam.users.roles.assign` | `platformIamApi.createPermissionOverride` → `/platform-users` | Connected | — |
| `POST` | `/rbac/overrides/:overrideId/revoke` | `revokePlatformOverride` | `iam.users.roles.assign` | `platformIamApi.revokePermissionOverride` → `/platform-users` | Connected | — |
| `POST` | `/rbac/tenants/:tenantId/provision` | `provisionTenantRbac` | `tenants.provisioning.execute` | **None** | **Deprecated** | Phase 87N; superseded by `POST /tenants/:tenantId/provisioning`. |
| `PUT` | `/rbac/tenants/:tenantId/subscription` | `updateTenantSubscription` | `billing.subscriptions.manage` | **None** | **Disabled (`410 Gone`)** | Phase 87X.1R / FIN-008 bypass guard. |
| `POST` | `/rbac/tenants/:tenantId/entitlement-overrides` | `createEntitlementOverride` | `modules.registry.manage` | **None** | **Disabled (`410 Gone`)** | Phase 87X.1R / FIN-008 bypass guard. |
| `GET` | `/rbac/support-access` | `listSupportAccessGrants` | Any of `support.tickets.read`, `support.tenant_access.request`, `approve`, `audit.logs.read` | `platformSupportApi.listSupportAccessGrants` → `/support` | Connected | Unpaginated `.limit(100)` (`TD-SA09-004`). |
| `POST` | `/rbac/support-access` | `requestSupportAccessGrant` | `support.tenant_access.request` | `platformSupportApi.requestSupportAccessGrant` → `/support` | Connected | — |
| `POST` | `/rbac/support-access/:grantId/approve` | `approveSupportAccessGrant` | `support.tenant_access.approve` | `platformSupportApi.approveSupportAccessGrant` → `/support` | Connected | — |
| `POST` | `/rbac/support-access/:grantId/reject` | `rejectSupportAccessGrant` | `support.tenant_access.approve` | `platformSupportApi.rejectSupportAccessGrant` → `/support` | Connected | Missing terminal-status guard (`TD-SA09-004`). |
| `POST` | `/rbac/support-access/:grantId/revoke` | `revokeSupportAccessGrant` | `support.tenant_access.approve` \| `audit.governance.manage` | `platformSupportApi.revokeSupportAccessGrant` → `/support` | Connected | Missing terminal-status guard (`TD-SA09-004`). |
| `GET` | `/rbac/tenants/:tenantId/support-inspect` | `inspectTenantViaSupportGrant` | `SUPPORT_ACCESS: roles.view` | `platformSupportApi.inspectTenantViaSupportGrant` → `/support` | Connected | Separate from ticket-linked endpoint; grant-scoped. |
| `GET` | `/rbac/audit-logs` | `listPlatformAuditLogs` | `audit.logs.read` | `platformIamApi.listRbacAuditLogs` + `platformSupportApi.listSupportAccessAuditLogs` | Connected | Capped 200, missing filters/redaction (`TD-SA10-005`). |

### 3.4 Organizations, Registration & Provisioning (`17`)
*(7 in `organization.routes.ts` + 10 in `platform.routes.ts`.)*

| Method | Route | Handler | Permission | Idemp | Wrapper (`platformService`) / Page | Status | Notes |
| --- | --- | --- | --- | :---: | --- | --- | --- |
| `GET` | `/organizations` | `listOrganizationsPlatform` | `organizations.read` | — | `listOrganizationsPaginated` → `/organizations`, `TopBar` | Connected | Duplicate test-only `listOrganizations`. |
| `POST` | `/organizations` | `createPlatformOrganization` | `organizations.create` | **YES** | `createOrganization` → `/organizations/new` | Connected | PG+Redis durable idempotency. |
| `GET` | `/organizations/:organizationId` | `getOrganizationPlatformDetails` | `organizations.read` | — | `getOrganizationDetail` → `/organizations/[id]` | Connected | — |
| `POST` | `/organizations/:organizationId/lifecycle/transition` | `transitionOrganizationLifecycle` | `organizations.lifecycle.manage` | — | `transitionOrganizationLifecycle` → `/organizations/[id]` | Connected | Missing `platform_tenant_lifecycle_events` row (`TD-SA03-002`). |
| `GET` | `/organizations/:organizationId/owner-invitations` | `listOwnerInvitationsPlatform` | `organizations.read` | — | `listOrganizationOwnerInvitations` → `/organizations/[id]` | Connected | Omits email dispatch status (`TD-SA04-002`). |
| `POST` | `/organizations/:organizationId/owner-invitations/resend` | `resendOwnerInvitationPlatform` | `organizations.lifecycle.manage` | — | `resendOrganizationOwnerInvitation` → `/organizations/[id]` | Connected | `TD-SA04-001` (`REVOKED` reissue), `TD-SA04-006` (no idemp). |
| `POST` | `/organizations/:organizationId/owner-invitations/:invitationId/revoke` | `revokeOwnerInvitationPlatform` | `organizations.lifecycle.manage` | — | `revokeOrganizationOwnerInvitation` → `/organizations/[id]` | Connected | — |
| `GET` | `/registrations` | `listRegistrationReviews` | `organizations.read` | — | `listRegistrationReviews` → `/organizations`, `/approvals`, `/organizations/[id]` | Connected | Strict query (rejects `page`/`limit`). |
| `POST` | `/registrations` | `upsertRegistrationReview` | `organizations.create` | — | `upsertRegistrationReview` → `/organizations` | Connected | Missing audit event (`TD-SA03-003`). |
| `POST` | `/registrations/:tenantId/decide` | `decideRegistrationReview` | `organizations.lifecycle.manage` | — | `decideRegistrationReview` → `/organizations`, `/approvals` | Connected | — |
| `POST` | `/tenants/:tenantId/provisioning/dry-run` | `provisioningDryRunController.simulate` | `tenants.provisioning.dry_run` | — | `previewTenantProvisioningDryRun` → `/organizations/[id]` | Connected | Stale warning copy (`TD-SA04-003`). |
| `POST` | `/tenants/:tenantId/provisioning` | `startProvisioning` | `tenants.provisioning.execute` | **YES** | `executeTenantProvisioning` → `/organizations/[id]` | Connected | Local DB only (`TD-SA04-007`); 5xx audit gap (`TD-SA04-004`). |
| `GET` | `/tenants/:tenantId/provisioning` | `getProvisioningHistory` | `organizations.read` | — | `getTenantProvisioningHistory` → `/organizations/[id]` | Connected | Omits `initiatedBy` (`TD-SA04-005`). |
| `GET` | `/tenants/:tenantId/readiness` | `getTenantReadiness` | `tenants.readiness.evaluate` | — | **None** | **Superseded** | Intentionally bypassed in favor of `provisioning/dry-run`. |
| `PATCH` | `/tenants/:tenantId` | `updatePlatformOrganization` | `organizations.update` | — | `updateOrganizationMetadata` → `/organizations/[id]` | Connected | — |
| `POST` | `/tenants/:tenantId/campuses` | `createPlatformCampus` | `tenants.campuses.manage` | — | `createTenantCampus` → `/organizations/[id]` | Connected | `plan_starter` fallback (`TD-SA03-001`). |
| `GET` | `/tenants/:tenantId/lifecycle-events` | `listLifecycleEvents` | `organizations.read` | — | `listTenantLifecycleEvents` → `/organizations/[id]` | Connected | — |

### 3.5 Overview & Analytics (`2` — `platform.routes.ts`)
| Method | Route | Handler | Permission | Wrapper / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/overview` | `getOverview` | `platform.overview.read` | `billingApi.getOverview` + `platformService.getOverviewMetrics` → `/`, `/subscriptions`, `/subscriptions/analytics` | Connected | Duplicate wrapper. |
| `GET` | `/analytics` | `getPlatformAnalytics` | `platform.overview.read` | `billingApi.getAnalytics` + `platformService.getPlatformAnalytics` → `/`, `/analytics`, `/subscriptions/analytics` | Connected | Duplicate wrapper; BI domains limited; stricter UI policy (`SA-GAP-011`). |

### 3.6 Plans, Modules, Features & Entitlements (`21` — `platform.routes.ts`)
| Method | Route | Handler | Permission | Wrapper / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/plans` | `listPlans` | `billing.subscriptions.read` | `billingApi.listPlans` + `platformService.listPlansNormalized` (+ test-only `listPlans`) | Connected | 3 wrappers! Unpaginated (`TD-SA06-004`). |
| `GET` | `/plans/compare` | `comparePlans` | `billing.subscriptions.read` | `billingApi.comparePlans` + `platformCatalogApi.listPlansCompare` | Connected | Duplicate; `TD-SA06-002`/`003`. |
| `POST` | `/plans` | `createPlan` | `billing.subscriptions.manage` | `platformCatalogApi.createPlan` → `/subscriptions/plans/new` | Connected | — |
| `PATCH` | `/plans/:planId` | `updatePlan` | `billing.subscriptions.manage` | `platformCatalogApi.updatePlan` → `/subscriptions/plans/[planId]` | Connected | No DB `is_system` (`TD-SA06-005`). |
| `GET` | `/plans/:planId/versions` | `listPlanVersions` | `billing.subscriptions.read` | `billingApi.listPlanVersions` → `/subscriptions/plans/[planId]` | Connected | — |
| `PUT` | `/plans/:planId/features` | `setPlanFeatures` | `billing.subscriptions.manage` | `platformCatalogApi.setPlanFeatures` → `/subscriptions/plans/[planId]` | Connected | — |
| `GET` | `/addons` | `listAddons` | `billing.subscriptions.read` | `billingApi.listAddons` + `platformCatalogApi.listAddons` | Connected | Duplicate; unpaginated. |
| `POST` | `/addons` | `createAddon` | `billing.subscriptions.manage` | `platformCatalogApi.createAddon` → `/subscriptions/plans` | Connected | — |
| `PATCH` | `/addons/:id` | `updateAddon` | `billing.subscriptions.manage` | `platformCatalogApi.updateAddon` → `/subscriptions/plans` | Connected | — |
| `POST` | `/subscriptions/:tenantId/addons` | `assignTenantAddon` | `billing.subscriptions.manage` | `platformBillingApi.assignTenantAddon` → sub detail | Connected | No idemp (`TD-SA07-003`). |
| `DELETE` | `/subscriptions/:tenantId/addons/:id` | `removeTenantAddon` | `billing.subscriptions.manage` | `platformBillingApi.removeTenantAddon` → sub detail | Connected | Queries `addon_id` not PK (`TD-SA07-001`). |
| `POST` | `/features/sync-canonical` | `syncCatalog` | `modules.registry.manage` | `platformCatalogApi.syncCanonical` → `/features` | Connected | — |
| `GET` | `/modules` | `listModules` | `modules.registry.read` | `billingApi.listModules` + `platformCatalogApi.listModules` | Connected | Duplicate; unpaginated (`TD-SA06-004`). |
| `PATCH` | `/modules/:moduleId/status` | `toggleModule` | `system.features.toggle` | `platformCatalogApi.toggleModule` → `/features` | Connected | — |
| `GET` | `/features` | `listFeatures` | `modules.registry.read` | `billingApi.listFeatures` + `platformCatalogApi.listFeatures` | Connected | Duplicate; ignores `status` query (`TD-SA06-004`). |
| `POST` | `/features` | `registerFeature` | `modules.registry.manage` | `platformCatalogApi.registerFeature` → `/features` | Connected | — |
| `PATCH` | `/features/:featureId` | `updateFeature` | `system.features.toggle` | `platformCatalogApi.updateFeature` → `/features` | Connected | — |
| `POST` | `/tenants/:tenantId/entitlements/overrides` | `upsertTenantOverride` | `modules.registry.manage` | `platformCatalogApi.upsertTenantOverride` → `/features`, org detail | Connected | Dual-approval (`FEATURE_OVERRIDE`). |
| `DELETE` | `/tenants/:tenantId/entitlements/overrides/:id` | `revokeTenantOverride` | `modules.registry.manage` | `platformCatalogApi.revokeTenantOverride` → `/features` | Connected | Needs override UUID (`TD-SA06-001`). |
| `POST` | `/tenants/:tenantId/entitlements/evaluate` | `evaluateTenantEntitlement` | `modules.registry.read` | `platformCatalogApi.evaluateTenantEntitlement` → `/features`, org detail | Connected | No bulk GET (`TD-SA06-001`). |
| `GET` | `/entitlements/audit` | `listEntitlementAudit` | `audit.logs.read` | `platformCatalogApi.listEntitlementAudit` → `/features` | Connected | — |

### 3.7 Subscriptions, Billing & Public Webhook (`41`)
*(40 in `platformRouter` + 1 in `publicBillingWebhookRouter`.)*

| Method | Route | Handler | Permission | Idemp / RL | Wrapper / Page | Status | Notes |
| --- | --- | --- | --- | :---: | --- | --- | --- |
| `GET` | `/subscriptions` | `listSubscriptions` | `billing.subscriptions.read` | — | `billingApi.listSubscriptions` + `platformService.listSubscriptions` | Connected | Duplicate. |
| `POST` | `/subscriptions` | `createSubscription` | `billing.subscriptions.manage` | **IDEM** | `platformBillingApi.createSubscription` → `/subscriptions` | Connected | Header/body replay mismatch (`TD-SA07-006`). |
| `GET` | `/subscriptions/:tenantId` | `getTenantSubscription` | `billing.subscriptions.read` | — | `billingApi.getSubscriptionDetail` + `platformService.getTenantSubscriptionDetail` | Connected | Duplicate. |
| `POST` | `/subscriptions/:tenantId/change-plan` | `changeSubscriptionPlan` | `billing.subscriptions.manage` | **IDEM** | `platformBillingApi.changeSubscriptionPlan` | Connected | — |
| `POST` | `/subscriptions/:tenantId/renew` | `renewSubscription` | `billing.subscriptions.manage` | **IDEM** | `platformBillingApi.renewSubscription` | Connected | `CANCELLED` error message (`TD-SA07-002`). |
| `POST` | `/subscriptions/:tenantId/cancel` | `cancelSubscription` | `billing.subscriptions.manage` | — | `platformBillingApi.cancelSubscription` | Connected | No idemp (`TD-SA07-003`). |
| `POST` | `/subscriptions/:tenantId/suspend` | `suspendSubscription` | `billing.subscriptions.manage` | — | `platformBillingApi.suspendSubscription` | Connected | No idemp (`TD-SA07-003`). |
| `POST` | `/subscriptions/:tenantId/reactivate` | `reactivateSubscription` | `billing.subscriptions.manage` | — | `platformBillingApi.reactivateSubscription` | Connected | No idemp (`TD-SA07-003`). |
| `POST` | `/subscriptions/:tenantId/grace-period` | `enterSubscriptionGrace` | `billing.subscriptions.manage` | — | `platformBillingApi.enterGracePeriod` | Connected | No idemp (`TD-SA07-003`). |
| `PATCH` | `/subscriptions/:tenantId/usage` | `updateTenantUsageCounters` | `billing.subscriptions.manage` | — | `platformBillingApi.updateUsageCounters` | Connected | No idemp (`TD-SA07-003`). |
| `GET` | `/subscriptions/:tenantId/history` | `listSubscriptionHistory` | `billing.subscriptions.read` | — | `billingApi.listSubscriptionHistory` | Connected | — |
| `GET` | `/billing/taxes` | `listTaxConfigs` | `billing.subscriptions.read` | — | `platformBillingApi.listTaxConfigs` → `/subscriptions/invoices` | Connected | — |
| `POST` | `/billing/taxes` | `createTaxConfig` | `billing.invoices.manage` | — | `platformBillingApi.createTaxConfig` → `/subscriptions/invoices` | Connected | No edit/deactivate (`TD-SA07-004`). |
| `GET` | `/billing/discounts` | `listDiscountCodes` | `billing.subscriptions.read` | — | `billingApi.listDiscounts` → `/subscriptions/discounts` | Connected | Stricter UI policy (`SA-GAP-011`). |
| `POST` | `/billing/discounts` | `createDiscountCode` | `billing.discounts.manage` | — | `platformBillingApi.createDiscountCode` → `/subscriptions/discounts` | Connected | No edit/deactivate (`TD-SA07-004`), no idemp (`TD-SA07-003`). |
| `GET` | `/billing/invoices` | `listInvoices` | `billing.subscriptions.read` | — | `billingApi.listInvoices` + `platformService.listBillingInvoices` | Connected | Duplicate. |
| `POST` | `/billing/invoices` | `generateInvoice` | `billing.invoices.manage` | **IDEM** | `platformBillingApi.generateInvoice` (+ test-only `platformService.generateInvoice`) | Connected | PG+Redis durable idemp. |
| `GET` | `/billing/invoices/:id` | `getInvoice` | `billing.subscriptions.read` | — | `billingApi.getInvoiceDetail` | Connected | — |
| `POST` | `/billing/invoices/:id/void` | `voidInvoice` | `billing.invoices.manage` | — | `platformBillingApi.voidInvoice` | Connected | — |
| `GET` | `/billing/payments` | `listPayments` | `billing.subscriptions.read` | — | `billingApi.listPayments` → `/subscriptions/payments` | Connected | Stricter UI policy (`SA-GAP-011`). |
| `GET` | `/billing/payments/:id` | `getPayment` | `billing.subscriptions.read` | — | `billingApi.getPaymentDetail` | Connected | — |
| `POST` | `/billing/payments/checkout` | `initiateCheckout` | `billing.payments.manage` | **IDEM** | `platformBillingApi.initiateNonGatewayPayment` | **Partially connected** | Non-gateway only (`BANK_TRANSFER`/`MANUAL_RECONCILED`); online gateways disabled. |
| `POST` | `/billing/payments/:id/verify` | `verifyPayment` | `billing.payments.manage` | — | **None** | **Not connected (gateway-only)** | Gateways disabled in backend env; rejects manual payments with `422`. |
| `POST` | `/billing/payments/:id/reconcile` | `reconcilePayment` | `billing.payments.manage` | — | `platformBillingApi.reconcileManualPayment` | Connected | — |
| `POST` | `/billing/payments/failed` | `recordFailedPayment` | `billing.payments.manage` | — | `platformBillingApi.recordFailedNonGatewayPayment` | Connected | — |
| `GET` | `/billing/adjustments` | `listAdjustments` | `billing.subscriptions.read` | — | `billingApi.listAdjustments` | Connected | — |
| `POST` | `/billing/adjustments` | `createBillingAdjustment` | `billing.refunds.manage` | — | `platformBillingApi.createAdjustment` | Connected | — |
| `POST` | `/billing/adjustments/:id/decide` | `decideBillingAdjustment` | `billing.refunds.approve` | — | `platformBillingApi.decideAdjustment` | Connected | SoD enforced. |
| `GET` | `/billing/refunds` | `listRefunds` | `billing.subscriptions.read` | — | `billingApi.listRefunds` | Connected | — |
| `POST` | `/billing/refunds` | `requestRefund` | `billing.refunds.manage` | **IDEM** | `platformBillingApi.requestRefund` | Connected | Non-gateway scope. |
| `POST` | `/billing/refunds/:id/decide` | `decideRefund` | `billing.refunds.approve` | — | `platformBillingApi.decideRefund` | Connected | SoD enforced. |
| `POST` | `/billing/refunds/:id/manual-resolution` | `requestRefundManualResolution` | `billing.refunds.manage` | — | `platformBillingApi.requestRefundManualResolution` | Connected | — |
| `POST` | `/billing/refunds/:id/manual-resolution/decide` | `decideRefundManualResolution` | `billing.refunds.approve` | — | `platformBillingApi.decideRefundManualResolution` | Connected | — |
| `GET` | `/billing/credit-notes` | `listCreditNotes` | `billing.subscriptions.read` | — | `billingApi.listCreditNotes` | Connected | — |
| `POST` | `/billing/credit-notes` | `createCreditNote` | `billing.refunds.manage` | **IDEM** | `platformBillingApi.createCreditNote` | Connected | No apply/reverse (`TD-SA07-004`). |
| `GET` | `/billing/dunning` | `listDunning` | `billing.subscriptions.read` | — | `billingApi.listDunning` | Connected | — |
| `GET` | `/billing/notifications/outbox` | `listBillingNotifications` | `billing.subscriptions.read` | — | `platformBillingApi.listBillingNotifications` | Connected | Reused in `/communications`. |
| `POST` | `/billing/notifications/outbox/:id/requeue` | `requeueBillingNotification` | `billing.payments.manage` | — | `platformBillingApi.requeueBillingNotification` | Connected | `EMAIL_PROVIDER=dev` (`TD-SA07-005`). |
| `GET` | `/billing/webhooks` | `listBillingWebhooks` | `billing.subscriptions.read` | — | `billingApi.listWebhooks` | Connected | Read-only ledger. |
| `GET` | `/billing/reconciliation` | `getReconciliation` | `billing.subscriptions.read` | — | `billingApi.getReconciliation` | Connected | — |
| `POST` | `/api/v1/public/platform-billing/webhooks/:provider` | `handleBillingWebhook` | Signed webhook | **RL** | **N/A (S2S)** | **N/A (S2S)** | External gateway callback receiver. |

### 3.8 Platform Users & IAM (`14` — `platform.routes.ts`)
| Method | Route | Handler | Permission | Wrapper (`platformIamApi`) / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/users` | `listOperators` | `iam.users.read` | `listOperators` + `platformService.listPlatformUsers` | Connected | Duplicate; no pagination `meta` (`TD-SA05-004`). |
| `POST` | `/users` | `createOperator` | `iam.users.create` | `createOperator` → `/platform-users` | Connected | No idemp/email status (`TD-SA05-006`). |
| `GET` | `/users/:userId` | `getOperatorDetail` | `iam.users.read` | `getOperatorDetail` → `/platform-users` | Connected | — |
| `PATCH` | `/users/:userId` | `updateOperator` | `iam.users.update` | `updateOperator` → `/platform-users` | Connected | Ignores `requireMfa`; no rank check (`TD-SA05-001`). |
| `POST` | `/users/:userId/suspend` | `suspendOperator` | `iam.users.suspend` | `suspendOperator` → `/platform-users` | Connected | — |
| `POST` | `/users/:userId/reactivate` | `reactivateOperator` | `iam.users.suspend` | `reactivateOperator` → `/platform-users` | Connected | — |
| `POST` | `/users/:userId/sessions/revoke` | `revokeOperatorSessions` | `iam.sessions.revoke` | `revokeOperatorSessions` → `/platform-users` | Connected | — |
| `GET` | `/users/:userId/security-history` | `getOperatorSecurityHistory` | `audit.logs.read` | `getOperatorSecurityHistory` → `/platform-users` | Connected | — |
| `GET` | `/iam/break-glass` | `listBreakGlass` | `audit.logs.read` | `listBreakGlass` → `/platform-users` | Connected | Unpaginated (`TD-SA05-002`); **gov-only (`TD-SA05-003`)**. |
| `POST` | `/iam/break-glass` | `requestBreakGlass` | `iam.break_glass.request` | `requestBreakGlass` → `/platform-users` | Connected | Gov-only (`TD-SA05-003`). |
| `POST` | `/iam/break-glass/:id/decide` | `decideBreakGlass` | `iam.break_glass.approve` | `decideBreakGlass` → `/platform-users` | Connected | Gov-only (`TD-SA05-003`). |
| `GET` | `/iam/invitations` | `listOperatorInvitations` | `iam.invitations.read` | `listInvitations` → `/platform-users` | Connected | No pagination `meta` (`TD-SA05-004`). |
| `POST` | `/iam/invitations/:id/resend` | `resendOperatorInvitation` | `iam.invitations.manage` | `resendInvitation` → `/platform-users` | Connected | — |
| `POST` | `/iam/invitations/:id/revoke` | `revokeOperatorInvitation` | `iam.invitations.manage` | `revokeInvitation` → `/platform-users` | Connected | — |

### 3.9 Approvals & Exceptions (`8` — `platform.routes.ts`)
| Method | Route | Handler | Permission | Wrapper / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/approvals` | `listApprovals` | `operations.approvals.read` | `platformCatalogApi.listApprovals`, `platformOperationsApi.listApprovals` (delegates), `platformService.listApprovals` | Connected | Duplicate; rejects `category`/`search` (`TD-SA08-001`). |
| `POST` | `/approvals` | `submitApproval` | `operations.tasks.manage` | `platformOperationsApi.submitApproval` → `/approvals` | Connected | No idemp (`TD-SA08-003`). |
| `GET` | `/approvals/:id` | `getApprovalDetail` | `operations.approvals.read` | `platformCatalogApi.getApprovalDetail`, `platformOperationsApi.getApprovalDetail` (delegates) | Connected | — |
| `POST` | `/approvals/:id/decide` | `decideApproval` | `operations.approvals.manage` | `platformCatalogApi.decideApproval`, `platformOperationsApi.decideApproval` (delegates) | Connected | — |
| `POST` | `/approvals/:id/retry-execution` | `retryApprovalExecution` | `operations.approvals.manage` | `platformCatalogApi.retryApprovalExecution`, `platformOperationsApi.retryApprovalExecution` (delegates) | Connected | — |
| `GET` | `/exceptions` | `listExceptions` | `operations.exceptions.read` | `billingApi.listExceptions`, `platformOperationsApi.listExceptions`, `platformService.listExceptions` | Connected | 3 wrappers! |
| `POST` | `/exceptions` | `createException` | `operations.exceptions.manage` | `platformOperationsApi.createException` → `/exceptions` | Connected | No idemp (`TD-SA08-003`). |
| `PATCH` | `/exceptions/:id` | `updateException` | `operations.exceptions.manage` | `platformOperationsApi.updateException` → `/exceptions` | Connected | No state machine / `If-Match` / retry (`TD-SA08-003`/`004`). |

### 3.10 Support Desk (`8` — `platform.routes.ts`)
| Method | Route | Handler | Permission | Wrapper (`platformSupportApi`) / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/support/sla-policies` | `listSlaPolicies` | `support.tickets.read` | `listSlaPolicies` → `/support` | Connected | — |
| `PUT` | `/support/sla-policies` | `upsertSlaPolicy` | `platform.settings.update` | `upsertSlaPolicy` → `/support` | Connected | Missing `resolution >= firstResponse` (`TD-SA09-006`). |
| `GET` | `/support/tickets` | `listSupportTicketsPlatform` | `support.tickets.read` | `listTickets` + `platformService.listSupportTickets` | Connected | Duplicate; no `meta.total`/`search` (`TD-SA09-003`). |
| `POST` | `/support/tickets` | `createSupportTicketPlatform` | `support.tickets.manage` | `createTicket` → `/support` | Connected | Ignores `sla.isActive` (`TD-SA09-006`). |
| `GET` | `/support/tickets/:id` | `getSupportTicketPlatform` | `support.tickets.read` | `getTicketDetail` → `/support` | Connected | — |
| `POST` | `/support/tickets/:id/messages` | `replySupportTicketPlatform` | `support.tickets.manage` | `addTicketMessage` → `/support` | Connected | No email dispatch (`TD-SA09-007`). |
| `PATCH` | `/support/tickets/:id` | `updateSupportTicketPlatform` | `support.tickets.manage` | `updateTicket` → `/support` | Connected | Missing transition matrix / `escalate` perm check (`TD-SA09-005`). |
| `GET` | `/support/tickets/:id/inspect` | `inspectTenantViaTicketGrant` | `support.tenant_access.use` | `inspectTenantViaTicketGrant` → `/support` | Connected *(unsafe backend!)* | **CRITICAL `TD-SA09-002` (HARD BLOCKER)** + `TD-SA09-001` default `"organizations.view"`. |

### 3.11 Communications & Notices (`5` — `platform.routes.ts`)
| Method | Route | Handler | Permission | Wrapper (`platformCommunicationsApi`) / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/notices` | `listNoticesPlatform` | `communications.notices.read` | `listNotices` → `/communications` | Connected | Unpaginated (`TD-SA11-002`). |
| `POST` | `/notices` | `createNoticePlatform` | `communications.notices.manage` | `createNotice` → `/communications` | Connected | No update/archive/delete (`TD-SA11-002`). |
| `POST` | `/notices/:id/publish` | `publishNoticePlatform` | `communications.notices.manage` | `publishNotice` → `/communications` | Connected | Permits republish; false `DELIVERED` (`TD-SA11-001`/`002`). |
| `GET` | `/notices/:id/deliveries` | `getNoticeDeliveries` | `communications.notices.read` | `getNoticeDeliveries` → `/communications` | Connected | `.limit(50)`; raw emails (`TD-SA11-001`/`008`). |
| `POST` | `/notices/:id/acknowledge` | `acknowledgeNoticePlatform` | **`communications.notices.read`** *(read perm on POST!)* | `acknowledgeNotice` → `/communications` | Connected | **`SA14-SEC-001`**: mutation gated by read key. |

### 3.12 Integrations Hub (`14` — `platform.routes.ts`)
| Method | Route | Handler | Permission | Wrapper (`platformIntegrationsApi`) / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/integrations/catalog` | `listIntegrationCatalog` | `integrations.hub.read` | `listCatalog` → `/integrations` | Connected | — |
| `GET` | `/integrations/tenants` | `listTenantIntegrations` | `integrations.hub.read` | `listTenantIntegrations` → `/integrations` | Connected | Gateways filtered out in UI. |
| `PUT` | `/integrations/tenants` | `upsertTenantIntegration` | `integrations.hub.manage` | `upsertTenantIntegration` → `/integrations` | Connected | Backend allows status forging (`TD-SA11-005`). |
| `POST` | `/integrations/tenants/:id/health-check` | `checkIntegrationHealth` | `integrations.hub.manage` | `runLocalStoredStatusCheck` → `/integrations` | Connected | Stored DB only; `latencyMs: 5` (`TD-SA11-004`). |
| `POST` | `/integrations/tenants/:id/reconnect` | `reconnectIntegration` | `integrations.hub.manage` | **None (withheld)** | **Withheld** | **`TD-SA11-005`**: forges `CONNECTED`/`AUTHORIZED`/`HEALTHY`. |
| `GET` | `/integrations/logs` | `listIntegrationLogs` | `integrations.hub.read` | `listLogs` → `/integrations` | Connected | OpenAPI drift (`TD-SA11-008`). |
| `GET` | `/integrations/api-clients` | `listApiClients` | `integrations.hub.read` | `listApiClients` → `/integrations` | Connected | 0 runtime auth consumers (`TD-SA11-006`). |
| `POST` | `/integrations/api-clients` | `createApiClient` | `integrations.hub.manage` | `createApiClient` → `/integrations` | Connected | Registry-only; no key rotation. |
| `POST` | `/integrations/api-clients/:id/revoke` | `revokeApiClient` | `integrations.hub.manage` | `revokeApiClient` → `/integrations` | Connected | — |
| `GET` | `/integrations/webhooks` | `listWebhooks` | `integrations.hub.read` | `listWebhooks` → `/integrations` | Connected | — |
| `POST` | `/integrations/webhooks` | `createWebhook` | `integrations.hub.manage` | `createWebhook` → `/integrations` | Connected | — |
| `PATCH` | `/integrations/webhooks/:id` | `updateWebhook` | `integrations.hub.manage` | `updateWebhook` → `/integrations` | Connected | No delete/rotate/fan-out worker (`TD-SA11-007`). |
| `POST` | `/integrations/webhooks/:id/test` | `testDispatchWebhook` | `integrations.hub.manage` | `testDispatchWebhook` → `/integrations` | Connected | Double-hashed HMAC; sync POST (`TD-SA11-007`). |
| `GET` | `/integrations/webhooks/:id/deliveries` | `listWebhookDeliveries` | `integrations.hub.read` | `listWebhookDeliveries` → `/integrations` | Connected | — |

### 3.13 Audit & Exports (`3` — `platform.routes.ts`)
| Method | Route | Handler | Permission | Wrapper (`platformService`) / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/audit/logs` | `queryAuditLogs` | `audit.logs.read` | `listAuditLogs` → `/audit-logs`, `/`, org detail, billing audit | Connected | No `meta.total`; partial redaction (`TD-SA10-002`/`004`). |
| `GET` | `/audit/export` | `exportAuditLogs` | `audit.logs.export` | `exportAuditLogsCsv` → `/audit-logs` | Connected | Inserts DB row on GET; drops `actorType`/`outcome`; `.limit(200)` (`TD-SA10-001`). |
| `GET` | `/audit/exports` | `listAuditExports` | `audit.logs.read` | `listAuditExports` → `/audit-logs` | Connected | `.limit(50)` unpaginated (`TD-SA10-005`). |

### 3.14 Monitoring & Incidents (`5` — `platform.routes.ts`)
| Method | Route | Handler | Permission | Wrapper (`platformSystemHealthApi`) / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/monitoring/health` | `getSystemMonitoring` | `system.operations.read` | `getMonitoringOverview` + `platformService.getSystemMonitoring` | Connected | Duplicate; blocking Redis `KEYS` & scope bug (`TD-SA12-005`); omits `INFO_REQUESTED` (`TD-SA08-002`). |
| `POST` | `/monitoring/sweep` | `runSweepNow` | `system.workers.manage` + **3 hidden billing perms** | **None (withheld)** | **Withheld** | **`TD-SA12-007`**: cross-domain financial/email side effects. |
| `GET` | `/monitoring/incidents` | `listIncidents` | `system.operations.read` | `listIncidents` → `/system-health` | Connected | Unpaginated (`TD-SA12-006`). |
| `POST` | `/monitoring/incidents` | `createIncident` | `system.workers.manage` | `createIncident` → `/system-health` | Connected | No idemp (`TD-SA12-006`). |
| `PATCH` | `/monitoring/incidents/:id` | `updateIncident` | `system.workers.manage` | `updateIncident` → `/system-health` | Connected | No state machine / `If-Match` / stale `resolvedAt` (`TD-SA12-006`). |

### 3.15 Platform Settings (`2` — `platform.routes.ts`)
| Method | Route | Handler | Permission | Wrapper (`platformService`) / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/settings` | `listSettings` | `platform.settings.read` | `listSettings` → `/settings` | Connected | — |
| `PUT` | `/settings/:key` | `updateSetting` | `platform.settings.update` | `updateSetting` → `/settings` | Connected | Arbitrary keys / unvalidated JSON / marker risk (`TD-SA11-003`). |

### 3.16 Data Governance & Privacy (`13` — `src/modules/privacy/privacy.routes.ts`)
| Method | Route | Handler | Permission | Wrapper (`platformDataGovernanceApi`) / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/privacy/jurisdictions` | `listPlatformJurisdictions` | `privacy.platform.view` | `listJurisdictions` → `/data-governance` | Connected | — |
| `POST` | `/privacy/jurisdictions` | `upsertPlatformJurisdiction` | `privacy.platform.manage` | `upsertJurisdiction` → `/data-governance` | Connected | No `If-Match` / `configJson` check (`TD-SA12-004`). |
| `GET` | `/privacy/policy-templates` | `listPlatformPolicyTemplates` | `privacy.platform.view` | `listPolicyTemplates` → `/data-governance` | Connected | — |
| `POST` | `/privacy/policy-templates` | `createPlatformPolicyTemplate` | `privacy.platform.manage` | `createPolicyTemplate` → `/data-governance` | Connected | — |
| `GET` | `/privacy/processors` | `listPlatformProcessors` | `privacy.platform.view` | `listProcessors` → `/data-governance` | Connected | — |
| `POST` | `/privacy/processors` | `upsertPlatformProcessor` | `privacy.platform.manage` | `upsertProcessor` → `/data-governance` | Connected | No `If-Match` (`TD-SA12-004`). |
| `GET` | `/privacy/tenants/posture` | `listTenantPostureSummaries` | `privacy.platform.view` | `listTenantPostureSummaries` → `/data-governance` | Connected | Inserts audit row on GET (`TD-SA12-001`); defaults `"NDPA_NG"` (`TD-SA12-003`). |
| `GET` | `/privacy/tenants/:tenantId/reviews` | `listComplianceReviews` | `privacy.platform.view` | `listComplianceReviews` → `/data-governance` | Connected | Unpaginated. |
| `POST` | `/privacy/tenants/:tenantId/reviews` | `recordTenantComplianceReview` | `privacy.platform.compliance.review` | `recordComplianceReview` → `/data-governance` | Connected | — |
| `GET` | `/privacy/tenants/:tenantId/support-inspect` | `inspectTenantWithSupportGrant` | `SUPPORT_ACCESS: privacy.report.view` | **None (withheld)** | **Withheld** | Avoids consuming support grant from Privacy tab. |
| `GET` | `/privacy/escalations` | `listPlatformEscalations` | `privacy.platform.view` | `listEscalations` → `/data-governance` | Connected | Lazy-loaded; inserts up to 100 rows on GET (`TD-SA12-001`). |
| `PATCH` | `/privacy/escalations/:id` | `updatePlatformEscalation` | `privacy.platform.incidents.manage` | `updateEscalation` → `/data-governance` | Connected | Drops `containmentActions`; no state machine (`TD-SA12-002`). |
| `GET` | `/privacy/audit-logs` | `listPlatformAuditLogs` | `privacy.platform.view` | `listPrivacyAuditLogs` → `/data-governance` | Connected | — |

### 3.17 Zero-PII Oversight (`4` — `platform.routes.ts`)
| Method | Route | Handler | Permission | Wrapper / Page | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/oversight/tenants` | `getTenantOversight` | `organizations.read` | `platformDataGovernanceApi.getOversightTenants` → `/data-governance` | Connected | Fabricated `"plan_starter"` fallback (`SA-GAP-006`). |
| `GET` | `/oversight/students` | `getStudentsOversight` | `oversight.students.read` | `platformDataGovernanceApi.getOversightStudents` (+ mock/test/dead duplicates) | Connected | `isReporting` mismatch (`SA-GAP-005`/`SA14-CONTRACT-001`), unscheduled snapshots (`TD-SA12-008`). |
| `GET` | `/oversight/academics` | `getAcademicsOversight` | `oversight.academics.read` | `platformDataGovernanceApi.getOversightAcademics` (+ mock/dead duplicates) | Connected | Same (`SA-GAP-005`, `TD-SA12-008`). |
| `GET` | `/oversight/examinations` | `getExaminationsOversight` | `governance.examinations.read` | `platformDataGovernanceApi.getOversightExaminations` (+ mock/dead duplicates) | Connected | Same (`SA-GAP-005`, `TD-SA12-008`). |

---

## 4. Unused, Test-Only, Mock-Only & Duplicate Dashboard API Services (`SA14-API-001`)

### 4.1 Callable Wrapper Method Audit (12 Modules in `dashboard/lib/api/`)
- **Single HTTP client confirmed:** Exactly **`1`** raw `fetch()` site (`lib/api/platformApiClient.ts:550`). Zero `axios`, `got`, `ky`, `superagent`, `undici`, or `XMLHttpRequest`.
- **Total callable wrapper methods:** **`222`** (`213` active API-mode + `3` mock-only legacy + `4` test-only + `2` completely dead).

| API Module | Total | Active API Prod | Mock-Only | Test-Only | Dead | Notes |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `lib/api/platform-auth-api.ts` | 22 | 22 | 0 | 0 | 0 | 2 internal helpers exported (`normalizePlatformAuthError`, `mapBackendUserToPlatformUser`). |
| `lib/api/platformService.ts` | 41 | 32 | 3 | 4 | **2** | See §4.2 below. |
| `lib/api/billingApi.ts` | 23 | 23 | 0 | 0 | 0 | Read-only billing client. |
| `lib/api/platformBillingApi.ts` | 27 | 27 | 0 | 0 | 0 | Non-gateway billing mutations & outbox. |
| `lib/api/platformCatalogApi.ts` | 21 | 21 | 0 | 0 | 0 | Plans, modules, features, overrides, approvals. |
| `lib/api/platformIamApi.ts` | 25 | 25 | 0 | 0 | 0 | Users, invitations, roles, perms, break-glass, RBAC audit. |
| `lib/api/platformOperationsApi.ts` | 8 | 8 | 0 | 0 | 0 | 4 approval methods delegate cleanly to `platformCatalogApi`. |
| `lib/api/platformSupportApi.ts` | 16 | 16 | 0 | 0 | 0 | Support desk, SLA, grants, inspection. |
| `lib/api/platformCommunicationsApi.ts` | 5 | 5 | 0 | 0 | 0 | Notices & deliveries. |
| `lib/api/platformIntegrationsApi.ts` | 13 | 13 | 0 | 0 | 0 | Catalog, tenants, local health check, API clients, webhooks. |
| `lib/api/platformDataGovernanceApi.ts` | 16 | 16 | 0 | 0 | 0 | 12 privacy + 4 oversight. |
| `lib/api/platformSystemHealthApi.ts` | 5 | 5 | 0 | 0 | 0 | Static status, health, incidents. |
| **Total** | **222** | **213** | **3** | **4** | **2** | **`0` unmatched endpoints.** |

*(Helper modules also audited: `contracts.ts` has 3 internal-only exported helpers; `tenantContractAdapter.ts` has 4 of 5 helpers used in tests only; `dataSource.ts` has 3 test-only fault/mode helpers; `queryUtils.ts` has 1 test-only helper; `platformApiClient.ts` has 1 test-only CSRF reader.)*

### 4.2 Orphaned / Dead / Test-Only / Mock-Only Wrapper Methods
- **DEAD (`0` prod, `0` test):**
  1. `platformService.getAcademicsOversightAggregate` (`lib/api/platformService.ts:1116`) — duplicated by `platformDataGovernanceApi.getOversightAcademics`.
  2. `platformService.getExaminationsGovernanceAggregate` (`lib/api/platformService.ts:1136`) — duplicated by `platformDataGovernanceApi.getOversightExaminations`.
- **TEST-ONLY (`0` prod, `1` test each):**
  3. `platformService.listOrganizations` (`tests/p03PlatformContractsAndFixtures.test.ts`)
  4. `platformService.listPlans` (`tests/p03PlatformContractsAndFixtures.test.ts`)
  5. `platformService.getStudentsOversightAggregate` (`tests/platform-api-client.test.ts`)
  6. `platformService.generateInvoice` (`tests/platform-api-client.test.ts`) — superseded by `platformBillingApi.generateInvoice`.
- **MOCK-ONLY PROD (`3` — unreachable in API/production mode):**
  7. `platformService.getStudentOversight` (`app/student-oversight/page.tsx:68,80`)
  8. `platformService.getAcademicOversight` (`app/academic-oversight/page.tsx:70,82`)
  9. `platformService.getExaminationGovernance` (`app/examination-governance/page.tsx:72,84`)

### 4.3 Duplicate Wrappers (`20` Backend Endpoints Targeted by `2+` Methods)
| Backend Endpoint | Overlapping Wrapper Methods |
| --- | --- |
| `GET /rbac/permissions` | `platformIamApi.listPermissions`, `platformSupportApi.listTenantPermissionCatalog` *(different `pool` param — intentional)* |
| `GET /rbac/audit-logs` | `platformIamApi.listRbacAuditLogs`, `platformSupportApi.listSupportAccessAuditLogs` |
| `GET /organizations` | `platformService.listOrganizations` (test-only), `platformService.listOrganizationsPaginated` |
| `GET /overview` | `billingApi.getOverview`, `platformService.getOverviewMetrics` |
| `GET /analytics` | `billingApi.getAnalytics`, `platformService.getPlatformAnalytics` |
| `GET /plans` | `billingApi.listPlans`, `platformService.listPlans` (test-only), `platformService.listPlansNormalized` |
| `GET /plans/compare` | `billingApi.comparePlans`, `platformCatalogApi.listPlansCompare` |
| `GET /addons` | `billingApi.listAddons`, `platformCatalogApi.listAddons` |
| `GET /subscriptions` | `billingApi.listSubscriptions`, `platformService.listSubscriptions` |
| `GET /billing/invoices` | `billingApi.listInvoices`, `platformService.listBillingInvoices` |
| `GET /modules` | `billingApi.listModules`, `platformCatalogApi.listModules` |
| `GET /features` | `billingApi.listFeatures`, `platformCatalogApi.listFeatures` |
| `GET /users` | `platformIamApi.listOperators`, `platformService.listPlatformUsers` |
| `GET /approvals` | `platformCatalogApi.listApprovals`, `platformService.listApprovals` *(plus delegating `platformOperationsApi.listApprovals`)* |
| `GET /exceptions` | `billingApi.listExceptions`, `platformOperationsApi.listExceptions`, `platformService.listExceptions` |
| `GET /support/tickets` | `platformService.listSupportTickets`, `platformSupportApi.listTickets` |
| `GET /monitoring/health` | `platformService.getSystemMonitoring`, `platformSystemHealthApi.getMonitoringOverview` |
| `GET /oversight/students` | `platformDataGovernanceApi.getOversightStudents`, `platformService.getStudentOversight` (mock), `platformService.getStudentsOversightAggregate` (test) |
| `GET /oversight/academics` | `platformDataGovernanceApi.getOversightAcademics`, `platformService.getAcademicOversight` (mock), `platformService.getAcademicsOversightAggregate` (dead) |
| `GET /oversight/examinations` | `platformDataGovernanceApi.getOversightExaminations`, `platformService.getExaminationGovernance` (mock), `platformService.getExaminationsGovernanceAggregate` (dead) |
