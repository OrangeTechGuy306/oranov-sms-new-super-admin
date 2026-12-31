# Phase SA-06 — Pre-Implementation Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-06 — Plans, Modules, Features & Entitlements Integration  
**Priority:** P1  
**Execution Mode:** Controlled Super Admin frontend integration (audit written **prior to** any code modifications)  
**Audit Date:** 2026-12-30  
**Primary (Modifiable) Repository:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Strictly Read-Only Repositories:** `backend/`, `frontend/`  

---

## 1. Repository Baseline (Before SA-06 Modifications)

| Repository | Branch | HEAD Commit | Modified Tracked | Untracked | Policy |
| --- | --- | --- | ---: | ---: | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `53` *(SA-01–SA-05 preserved)* | `34` *(SA-01–SA-05 preserved)* | Allowed |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `19` *(W13–W18 preserved)* | `35` *(W13–W18 & SA-00 preserved)* | **READ-ONLY** |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `0` (clean) | `0` (clean) | **READ-ONLY** |

Existing backend listener on port `4000`: `node` PID `40469` (`*:4000`). Preserved untouched.

---

## 2. Re-Verified Canonical Catalogue Figures (`sms_dev` Read-Only Inspection)

Inspected strictly read-only via `DATABASE_MIGRATION_URL` (note: raw `psql` via `DATABASE_PLATFORM_URL` returned `0` due to PostgreSQL RLS scoping without session GUC `app.*` set, whereas `sms_dev` actually holds the full canonical rows):

| Metric | Reported Prior Baseline | Current `sms_dev` Verified | Backend Source |
| --- | ---: | ---: | --- |
| Active plans (`platform_plans`) | `6` | **`6`** (`6` total, all `ACTIVE`) | `plan_starter`, `plan_standard`, `plan_pro`, `plan_enterprise`, `plan_custom` (`is_public=false`), `plan_uk_growth` (`GBP`) |
| Modules (`platform_modules`) | `398` | **`398`** (`395` active, `3` inactive legacy redirects, `81` core) | `canonical-registry.json` (`398` modules) |
| Features (`platform_features`) | `19` | **`19`** (`16` `ACTIVE`, `3` `INACTIVE`, `7` `requires_approval_for_override=true`) | `canonical-registry.json` (`19` features) |
| Plan-feature links (`platform_plan_features`) | `60` | **`60`** (`60` with `is_included=true`) | `plan_starter: 4`, `plan_standard: 7`, `plan_pro: 13`, `plan_enterprise: 16`, `plan_uk_growth: 14`, `plan_custom: 6` |
| Add-ons (`platform_addons`) | — | **`0`** | Empty catalog in `sms_dev` |
| `FEATURE_OVERRIDE` approvals | — | **`0`** | `platform_approvals` |
| Tenant overrides (`tenant_entitlement_overrides`) | — | **`0`** | `tenant_entitlement_overrides` |
| Entitlement audit logs | — | **`0`** | `platform_entitlement_audit_logs` |
| Organizations | — | **`0`** | `organizations` |
| Platform users | `1` | **`1`** | `platform_owner` preserved |

**3 Inactive Modules (Legacy Redirects):** `mod_teachers`, `sub_teachers_directory`, `sub_teachers_new` (`is_active=false`, `is_core=false`).  
**3 Inactive Features (all approval-gated):** `feat_ai_grading_assistant` (`aiGradingAssistant`), `feat_custom_domain` (`customDomainSsl`), `feat_whatsapp_alerts` (`whatsappAlerts`).  
**7 Approval-Gated Features (`requires_approval_for_override=true`):** `feat_ai_grading_assistant`, `feat_bi_analytics`, `feat_custom_domain`, `feat_cbt_engine`, `feat_procurement`, `feat_safeguarding`, `feat_whatsapp_alerts`.

**Deprecated Plan Aliases (preserved — Migration `0147` / `canonical-registry.service.ts:285-353`):**
- `plan_growth` → canonical `plan_standard`
- `plan_custom_pilot` → canonical `plan_custom`

> **Note:** `platform_plans` has **no `is_system` column** in `backend/src/infrastructure/database/schema/platform/billing.schema.ts`. Canonical plans (`plan_starter`, `plan_standard`, `plan_pro`, `plan_enterprise`, `plan_uk_growth`, `plan_custom`) can be edited via `PATCH /plans/:planId` and `PUT /plans/:planId/features` subject to `billing.subscriptions.manage`, currency-lock conflict rules, and `ALLOWED_PLAN_TRANSITIONS`.

---

## 3. Existing Dashboard Implementation Audit

| Area / Route | Current State in `api` Mode | Identified Gaps |
| --- | --- | --- |
| `/features` (`app/features/page.tsx`) | **100% Fixture/Store-Only** (`usePlatformStore`) | Uses mock `INITIAL_*` modules/features/overrides/flags; zero live API calls (`SA-GAP-009`). |
| `/subscriptions/plans` (`PlanCatalogueLiveView.tsx`) | Live **read-only** (`billingApi.listPlans`, `comparePlans`, `listAddons`, `listModules`, `listFeatures`, `getOverview`) | No "Define New Plan" link or Add-ons management modal in `api` mode (`SA-GAP-010`). |
| `/subscriptions/plans/new` (`app/subscriptions/plans/new/page.tsx`) | Renders `CreatePlanReadOnlyUnavailable` stub in `api` mode | No live `POST /plans` creation flow (`SA-GAP-009`, `SA-GAP-010`). |
| `/subscriptions/plans/[planId]` (`page.tsx` + `PlanDetailLiveView.tsx`) | Live **read-only** (`PlanDetailLiveView.tsx`) | `page.tsx` still exports `generateStaticParams()` using `INITIAL_PLANS` under `cacheComponents: true` (`SA-GAP-008`). No live `PATCH /plans/:planId` or `PUT /plans/:planId/features` (`SA-GAP-010`). |
| `/organizations/[organizationId]` — `entitlements` tab (`OrganizationDetailsLiveView.tsx:2550-2578`) | Shows `"Endpoint Unavailable"` placeholder | Does not display `subscriptionState` (`enabledModules`/`disabledModules`/`featureFlags`), read-only `POST .../evaluate`, or tenant-scoped `GET /entitlements/audit`. |
| `/organizations/[organizationId]/subscription` (`OrganizationSubscriptionLiveView.tsx`) | Live **read-only** | Already renders `enabledModules`/`disabledModules`/`featureFlags` from `tenant_subscriptions` (when row exists). |
| `lib/api/billingApi.ts` & `lib/api/billingContracts.ts` | Strictly **GET-only** (`23` GET methods) | Guarded by `tests/billing-remaining-readonly-integration.test.ts:781-835` asserting zero `platformApiClient.(post\|put\|patch\|delete\|download)(` calls in Phase 87W files. **Must stay GET-only** — SA-06 mutations belong in a dedicated `lib/api/platformCatalogApi.ts`. |

---

## 4. Complete Verified Backend API Contract Inventory (SA-06 Scope)

All endpoints live under `/api/platform/v1` and require authenticated platform session cookies (`platform_cookie`) or bearer token (`platform_bearer`). Unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`) require `X-CSRF-Token` matching `sms_platform_csrf` cookie when cookie-authenticated.

### 4.1 Plans & Add-Ons (`platform.routes.ts`, `platform.controller.ts`, `platform.schemas.ts`, `platform-plans-billing.repository.ts`)

| Method | Endpoint | Permission | Read/Mutate | CSRF | Idempotency | Query / Request Schema | Response & Status | Errors / Rules |
| --- | --- | --- | :---: | :---: | :---: | --- | --- | --- |
| `GET` | `/plans` | `billing.subscriptions.read` | Read | No | N/A | `?status=DRAFT\|ACTIVE\|RETIRED\|ARCHIVED` (no pagination/search) | `200` flat array `platformDashboardPlanDtoSchema[]` (omits `includedFeatureIds`) | `403`, `422` |
| `GET` | `/plans/compare` | `billing.subscriptions.read` | Read | No | N/A | None | `200` `{ plans: PlanComparisonEntry[] }` (**`ACTIVE` plans only**; `includedFeatureKeys` actually holds `featureId`s — `TD-SA06-002`; falls back to canonical snapshot if DB arrays empty — `TD-SA06-003`) | `403` |
| `GET` | `/plans/:planId/versions` | `billing.subscriptions.read` | Read | No | N/A | Path `planId` (`^[A-Za-z0-9_-]+$`) | `200` `{ items: platformPlanVersionDtoSchema[] }` (ordered `version DESC`, includes `includedFeatureIds`) | `403`, `422` |
| `POST` | `/plans` | `billing.subscriptions.manage` | Mutate | **Yes** | None | `createPlanSchema`: `id` (`^[a-z0-9_]+$`, 3–80), `code`, `name`, `tier`, `description?`, `status` (default `ACTIVE`), `currency` (3-letter ISO), `monthly/quarterly/termly/annualPriceMinor`, `trialDays` (0–365), `graceDays` (0–90), `prorationPolicy`, nullable `maxUsers/Students/Campuses/StorageGb`, `usageLimits`, `includedModuleIds[]`, `includedFeatureIds[]`, `optionalAddOnModuleIds[]`, `comparisonHighlights`, `isPublic`, `sortOrder` | `201` `platformPlanDtoSchema` (atomic version `1` + `platform_plan_features` + `platform.plan.created` audit) | `403`, `404` (unknown feature ID), `409` (duplicate ID/code), `422` (inactive/deprecated feature, duplicates) |
| `PATCH` | `/plans/:planId` | `billing.subscriptions.manage` | Mutate | **Yes** | None | `updatePlanSchema` (at least 1 field): partial metadata, prices, quotas, `status`, `currency`, `includedModuleIds`, `includedFeatureIds`, `optionalAddOnModuleIds`, `comparisonHighlights`, `isPublic`, `sortOrder` | `200` `platformPlanDtoSchema` (bumps `currentVersion`, inserts version row, bumps subscriber authz epochs, audits `platform.plan.updated`) | `403`, `404`, `409` (currency change while referenced, invalid status transition per `ALLOWED_PLAN_TRANSITIONS`), `422` (adding newly inactive/deprecated feature) |
| `PUT` | `/plans/:planId/features` | `billing.subscriptions.manage` | Mutate | **Yes** | None | `setPlanFeaturesSchema`: `{ features: [{ featureId, isIncluded, usageLimit? }] }` (no duplicates) | `200` `{ planId, version, mappedFeaturesCount, affectedTenants }` (bumps version, logs `PLAN_FEATURES_UPDATED` + `platform.plan.features_updated`, invalidates subscriber caches) | `403`, `404`, `409` (`ARCHIVED` plan locked), `422` (newly adding inactive/deprecated feature) |
| `GET` | `/addons` | `billing.subscriptions.read` | Read | No | N/A | None | `200` `{ items: platformAddonDtoSchema[] }` | `403` |
| `POST` | `/addons` | `billing.subscriptions.manage` | Mutate | **Yes** | None | `createAddonSchema`: `code`, `name`, `description?`, `pricingModel`, `currency`, `unitPriceMinor`, `billingCycle`, `linkedModuleIds[]`, `linkedFeatureKeys[]`, `usageLimitDelta`, `eligiblePlanIds[]`, `isActive` | `201` `platformAddonDtoSchema` | `403`, `409` (duplicate code), `422` (unknown/currency-mismatched eligible plan) |
| `PATCH` | `/addons/:id` | `billing.subscriptions.manage` | Mutate | **Yes** | None | `updateAddonSchema` (path `id` UUID, ≥1 field) | `200` `platformAddonDtoSchema` | `403`, `404`, `409` (currency change while assigned/invoiced), `422` |

**`ALLOWED_PLAN_TRANSITIONS` (`platform.rules.ts:499-507`):**
- `DRAFT` → `ACTIVE`, `ARCHIVED`
- `ACTIVE` → `RETIRED`, `ARCHIVED`
- `RETIRED` → `ACTIVE`, `ARCHIVED`
- `ARCHIVED` → *(terminal — no transitions)*

### 4.2 Modules, Features & Entitlements (`platform-features-entitlements.repository.ts`)

| Method | Endpoint | Permission | Read/Mutate | CSRF | Idempotency | Query / Request Schema | Response & Status | Errors / Rules |
| --- | --- | --- | :---: | :---: | :---: | --- | --- | --- |
| `GET` | `/modules` | `modules.registry.read` | Read | No | N/A | None (no pagination/filter) | `200` `{ items: platformModuleDtoSchema[] }` (all persisted DB rows) | `403` |
| `PATCH` | `/modules/:moduleId/status` | `system.features.toggle` | Mutate | **Yes** | None | `{ isActive: boolean, reason?: string(3..500) }` | `200` updated module row (logs `MODULE_ACTIVATED`/`DEACTIVATED`, invalidates all active tenant caches) | `403`, `404`, `422` |
| `GET` | `/features` | `modules.registry.read` | Read | No | N/A | None (controller ignores query filters) | `200` `{ items: platformFeatureDtoSchema[] }` | `403` |
| `POST` | `/features` | `modules.registry.manage` | Mutate | **Yes** | None | `registerFeatureSchema`: `id` (`^[a-z0-9_]+$`), `key`, `name`, `moduleId?`, `description?`, `status`, `requiresApprovalForOverride`, `dependsOnFeatureKeys[]`, `defaultUsageLimit?`, `effectiveFrom?` | `201` created feature row (logs `FEATURE_REGISTERED` + `platform.feature.registered`) | `403`, `409` (duplicate ID), `422` (missing module, self-dep, duplicates) |
| `PATCH` | `/features/:featureId` | `system.features.toggle` | Mutate | **Yes** | None | `updateFeatureSchema` (≥1 field; `name`, `moduleId`, `description`, `status`, `requiresApprovalForOverride`, `dependsOnFeatureKeys`, `defaultUsageLimit`, `effectiveFrom`) | `200` updated feature row (logs `FEATURE_UPDATED` + `affectedPlanIds`, invalidates all active tenant caches) | `403`, `404`, `422` (cyclic self-dep, missing module) |
| `POST` | `/features/sync-canonical` | `modules.registry.manage` | Mutate | **Yes** | Idempotent (`onConflictDoNothing`) | Empty `{}` body | `200` `CanonicalCatalogSyncResult` (inserted/skipped counts, `activeCanonicalPlansCovered`, `deprecatedPlanAliases`, `unmappedCustomActivePlanIds`, `planLimitMismatches`) | `403`, `422` (missing canonical DB plans) |
| `POST` | `/tenants/:tenantId/entitlements/overrides` | `modules.registry.manage` | Mutate | **Yes** | Optional `Idempotency-Key` header | `upsertTenantOverrideSchema`: `{ targetType: "MODULE"\|"FEATURE", targetKey, effect: "ALLOW"\|"DENY", reason(3..500), startsAt?, expiresAt? }` (rejects `bypassApproval`/`approvalId` with `403 APPROVAL_BYPASS_FORBIDDEN`) | `201` `{ status: "APPLIED", overrideId, approval: null }` OR `202` `{ status: "PENDING_APPROVAL", overrideId: null, approval }` (for `FEATURE` with `requiresApprovalForOverride=true && effect="ALLOW"`) OR `200` (`Idempotency-Replayed: true`) | `403`, `404`, `409` (terminal tenant lifecycle, idempotency conflict), `422` (inactive target/parent/missing dependency, past `expiresAt`) |
| `DELETE` | `/tenants/:tenantId/entitlements/overrides/:id` | `modules.registry.manage` | Mutate | **Yes** | None | Body `{ reason(3..500) }` | `200` `{ revoked: true }` (logs `OVERRIDE_REVOKED`, bumps authz epoch) | `403`, `404`, `422` |
| `POST` | `/tenants/:tenantId/entitlements/evaluate` | `modules.registry.read` | Read *(via POST)* | **Yes** | N/A | `{ moduleId?, featureId?, featureKey? }` (≥1 required) | `200` `{ tenantId, planId, subscriptionStatus, allowed, reasonCode, explanation, activeOverrides: [{ targetType, targetKey, effect }] }` | `403`, `404`, `422` |
| `GET` | `/entitlements/audit` | `audit.logs.read` | Read | No | N/A | `?page&limit(1..200)&tenantId?` | `200` `{ items: platformEntitlementAuditLogDtoSchema[], meta: paginationMeta }` | `403`, `422` |

### 4.3 `FEATURE_OVERRIDE` Dual Approval (`platform.rules.ts`, `platform-approval-governance.ts`, `platform-provisioning-approvals-exceptions.repository.ts`)

| Method | Endpoint | Permission | Read/Mutate | CSRF | Idempotency | Query / Request Schema | Response & Status | Errors / Rules |
| --- | --- | --- | :---: | :---: | :---: | --- | --- | --- |
| `GET` | `/approvals` | `operations.approvals.read` | Read | No | N/A | `?page&limit(1..200)&status?&tenantId?` (`category`/`search` rejected `422`!) | `200` `{ items: platformApprovalListItemDtoSchema[] }` (**no `meta` total count**) | `403`, `422` |
| `GET` | `/approvals/:id` | `operations.approvals.read` | Read | No | N/A | Path `id` UUID | `200` `{ approval, decisions[] }` | `403`, `404` |
| `POST` | `/approvals` | `operations.tasks.manage` | Mutate | **Yes** | None | `submitApprovalSchema` (`category: "FEATURE_OVERRIDE"`, `tenantId` required, `payload: { tenantId?, targetType, targetKey, effect, startsAt?, expiresAt? }`, `requiresDualApproval` ignored if lowering) | `201` `{ approval }` (`requiresDualApproval: true`, `requiredApprovalsCount: 2`, `approvalPolicyVersion: "feature_override_v1"`, `requiredApproverRoles: ["platform_owner", "super_admin"]`) | `403`, `404`, `409` (terminal tenant), `422` (inactive target/parent, past expiry) |
| `POST` | `/approvals/:id/decide` | `operations.approvals.manage` | Mutate | **Yes** | Optional `Idempotency-Key` header | `decideApprovalSchema`: `{ action: "APPROVE"\|"REJECT"\|"REQUEST_INFO"\|"PROVIDE_INFO"\|"ESCALATE"\|"DELEGATE"\|"CANCEL", comment(3..1000), delegatedTo?, escalatedTo? }` | `200` `{ approval, decision, idempotentReplay, executionStatus, overrideId, executionError? }` | `400`/`409` (expired/finalized/backoff/`INFO_REQUESTED`), `403` (`SOD_VIOLATION`, `SELF_REJECT_FORBIDDEN`, `NON_REQUESTER_CANCEL_FORBIDDEN`, `APPROVAL_DELEGATED_TO_OTHER`, `APPROVAL_ESCALATED_TO_OTHER`, `REQUESTER_DELEGATE_FORBIDDEN`, `SELF_DELEGATE_FORBIDDEN`), `404` |
| `POST` | `/approvals/:id/retry-execution` | `operations.approvals.manage` | Mutate | **Yes** | None | Empty body | `200` `{ approval, executionStatus, overrideId, idempotentReplay }` | `403`, `404`, `409` (`APPROVAL_NOT_APPROVED`, `APPROVAL_RETRY_NOT_ALLOWED`, `APPROVAL_RETRY_EXHAUSTED`, `APPROVAL_RETRY_BACKOFF_ACTIVE`, `APPROVAL_EXPIRED`, `REAPPROVAL_REQUIRED`) |

**Verified Dual-Approval Security Guarantee (`feature_override_v1`):**
- Backend is **100% authoritative** and fails closed inside PostgreSQL transactions using `FOR SHARE` row locks on users, assignments, roles, and overrides.
- Requires **2 distinct eligible approvers** holding `operations.approvals.manage` (DB unique index `platform_approval_decisions_approve_actor_uq` prevents duplicate approvals by same actor).
- At least **1** distinct approver must hold canonical `platform_owner` or `super_admin` (`oversightSatisfied: true`).
- Requester **cannot** approve, reject (`SELF_REJECT_FORBIDDEN`), or delegate (`REQUESTER_DELEGATE_FORBIDDEN`); only the requester may `CANCEL`.
- Expired requests transition to `EXPIRED` and refuse execution (`APPROVAL_EXPIRED`).
- Prior approver authority revocation triggers permanent invalidation (`REAPPROVAL_REQUIRED`) recorded in `audit_events`.
- Legacy bypass endpoint `POST /rbac/tenants/:tenantId/entitlement-overrides` returns `410 Gone` and **must never be called**.

---

## 5. Canonical Role-Permission Matrix (SA-06 Permissions)

Verified directly from `dashboard/lib/iam/canonicalCatalog.ts` (SA-05 reconciled against backend `role-templates.ts`):

| Role Key | `billing.subscriptions.read` | `billing.subscriptions.manage` | `modules.registry.read` | `modules.registry.manage` | `system.features.toggle` | `audit.logs.read` | `operations.approvals.read` | `operations.approvals.manage` | `operations.tasks.manage` | `platform.overview.read` | `tenants.readiness.evaluate` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `platform_owner` | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| `super_admin` | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| `operations_manager` | Yes | — | Yes | — | — | Yes | Yes | Yes | Yes | Yes | Yes |
| `platform_operator` | Yes | — | Yes | — | — | Yes | — | — | Yes | Yes | Yes |
| `technical_operator` | — | — | Yes | — | — | Yes | — | — | — | Yes | Yes |
| `support_lead` | Yes | — | Yes | — | — | — | — | — | — | Yes | Yes |
| `billing_admin` | Yes | Yes | Yes | — | — | Yes | — | — | — | Yes | — |
| `compliance_auditor` | — | — | — | — | — | Yes | Yes | — | — | Yes | — |
| `readonly_auditor` | Yes | — | Yes | — | — | Yes | Yes | — | — | Yes | Yes |

*(Zero canonical catalogue changes needed in SA-06. All 11 required permissions are active in `canonicalCatalog.ts`.)*

---

## 6. Newly Identified Backend Technical Debt / Gaps (`TD-SA06-*`)

1. **`TD-SA06-001` — No Super Admin `GET` endpoint for bulk tenant effective entitlements or active override IDs:** Only tenant-plane `GET /api/v1/entitlements` exists. Super Admin has `POST /tenants/:tenantId/entitlements/evaluate` (single target, requires CSRF), `GET /subscriptions/:tenantId` (`subscriptionState` raw flag maps), and `GET /entitlements/audit` (contains `newValue.overrideId` on `OVERRIDE_CREATED`), while `evaluate` returns `activeOverrides` without `id`, `startsAt`, `expiresAt`, or `reason`.
2. **`TD-SA06-002` — `/plans/compare` field naming mismatch:** `includedFeatureKeys` actually returns `platform_plan_features.feature_id` values (e.g., `feat_sis`), not feature keys (`sisCore`).
3. **`TD-SA06-003` — `/plans/compare` omits non-`ACTIVE` plans and falls back to canonical arrays when DB arrays are empty:** Draft/Retired/Archived plans require falling back to `/plans/:planId/versions[0].includedFeatureIds` for feature associations; an `ACTIVE` plan intentionally configured with `0` modules/features shows canonical defaults in `/plans/compare`.
4. **`TD-SA06-004` — Missing server-side pagination/filtering on catalogue & approvals lists:** `GET /modules`, `GET /features`, `GET /addons`, and `GET /plans` return unpaginated arrays (`GET /features` controller ignores `status` query; `GET /plans` accepts only `status`). `GET /approvals` omits `meta` total count and rejects `category`/`search` query parameters (`422`).
5. **`TD-SA06-005` — No `is_system` column on `platform_plans`:** Canonical plan rows are not protected by a backend `isSystem` flag; any `billing.subscriptions.manage` operator can patch or transition them subject to `ALLOWED_PLAN_TRANSITIONS` and currency-lock rules.

---

## 7. Agreed SA-06 Implementation Plan (Strictly `dashboard/`)

1. Create `lib/api/platformCatalogApi.ts` (shared `platformApiClient`, strict Zod request `.strict()` and response `.strip()` schemas, `retries: 0` & `retryOnAuthRefresh: false` on all unsafe calls, zero changes to Phase 87W read-only `billingApi.ts`/`billingContracts.ts`).
2. Create `lib/catalog/catalogManagement.ts` (plan transitions, alias resolution, integer-safe major↔minor conversion, dual-approval eligibility helpers, error sanitization).
3. Create `components/catalog/CatalogErrorBanner.tsx`, `PlanManagementModals.tsx`, `PlanCreateLiveView.tsx`, `FeaturesCatalogLiveView.tsx`, `TenantEntitlementsLivePanel.tsx`.
4. Wire into `app/features/page.tsx`, `app/subscriptions/plans/new/page.tsx`, `app/subscriptions/plans/[planId]/page.tsx` (remove `generateStaticParams`), `components/billing/PlanCatalogueLiveView.tsx`, `components/billing/PlanDetailLiveView.tsx`, and `components/organizations/OrganizationDetailsLiveView.tsx` (`entitlements` tab).
5. Add comprehensive unit/contract tests in `tests/platform-sa06-catalog.test.ts` (preserving all existing tests untouched).
6. Run `npx tsc --noEmit`, `npm test`, ESLint on all changed files, `npm run build`, and isolated live Chrome Playwright verification against a temporary PostgreSQL database & dedicated Redis DB (leaving `sms_dev`, Redis DB 0, `platform_owner`, and port `4000` untouched).
7. Produce `docs/PHASE_SA_06_COMPLETION_REPORT.md` and stop before SA-07.

**Explicitly Out of Scope:** Payment gateways, checkout, invoices, payments, refunds, credit notes, billing adjustments, dunning, reconciliation, webhooks, discounts, subscription lifecycle mutations (`POST/change-plan/renew/cancel/suspend/reactivate`), support, audit-logs module, communications, monitoring, settings, Tenant Dashboard, and any `backend/` or `frontend/` edits.
