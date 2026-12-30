# Phase 87W — Completion Report

**Project:** Joey SaaS School Management System  
**Phase:** 87W — Super Admin Billing Analytics, Plans, Discounts and Remaining Read-Only Integration  
**Mode:** Strictly Super Admin Dashboard (`dashboard/`) only  
**Baseline:** Post-Phase 87U and 87V dashboard; post-Phase 87T.1 backend  
**Date:** 2026-12-27  
**Final Status:** **`PHASE_87W_COMPLETE_WITH_DOCUMENTED_LIMITATIONS`**

---

## 1. Git Baseline for All Three Repositories

`/Users/mac/Documents/projects/react/sms` is not a Git repository; `backend/`, `dashboard/`, and `frontend/` are independent Git repositories. All pre-existing work was preserved untouched (zero `reset`, `clean`, `stash`, `checkout`, or overwrites).

- **`backend/`:** branch `main`, HEAD `9449e182d9bb0ca36f5954ab681689ad7572e836`
  - Pre-existing unstaged Phase 87T / 87T.1 files (untouched):
    - `M openapi.json`
    - `M src/common/utils/redaction.ts`
    - `M src/modules/platform/platform-payment-monitoring.ts`
    - `M src/modules/platform/platform-plans-billing.repository.ts`
    - `M src/modules/platform/platform-provisioning-approvals-exceptions.repository.ts`
    - `M src/modules/platform/platform.controller.ts`
    - `M src/modules/platform/platform.openapi.ts`
    - `M src/modules/platform/platform.schemas.ts`
    - `M tests/e2e/phase87p4-checkout-recovery.e2e.test.ts`
    - `M tests/integration/phase87o-payment-settlement-and-isolation.integration.test.ts`
    - `M tests/integration/phase87p4-checkout-recovery.integration.test.ts`
  - Pre-existing untracked Phase 87T / 87T.1 files (untouched):
    - `?? docs/PHASE_87T1_COMPLETION_REPORT.md`
    - `?? docs/PHASE_87T_COMPLETION_REPORT.md`
    - `?? tests/e2e/phase87t1-response-sanitization.e2e.test.ts`
    - `?? tests/integration/phase87t1-financial-concurrency-and-sanitization.integration.test.ts`
    - `?? tests/unit/phase87t-openapi-billing-contracts.unit.test.ts`
    - `?? tests/unit/phase87t1-sanitization.unit.test.ts`
- **`dashboard/`:** branch `main`, HEAD `04886e84484126e03d9a06fdb4630ed2a7287e5b`
  - Pre-existing unstaged Phase 87U / 87V files (preserved and extended only where required):
    - `M app/subscriptions/[subscriptionId]/SubscriptionDetailClient.tsx`
    - `M app/subscriptions/invoices/page.tsx`
    - `M app/subscriptions/page.tsx`
    - `M app/subscriptions/payments/page.tsx`
    - `M components/layout/Sidebar.tsx`
    - `M components/layout/TopBar.tsx`
    - `M components/monetization/SubscriptionNavTabs.tsx`
    - `M lib/api/queryUtils.ts`
    - `M lib/iam/rbac.ts`
  - Pre-existing untracked Phase 87U / 87V files (preserved and extended only where required):
    - `?? app/subscriptions/adjustments/`
    - `?? app/subscriptions/credit-notes/`
    - `?? app/subscriptions/dunning/`
    - `?? app/subscriptions/exceptions/`
    - `?? app/subscriptions/reconciliation/`
    - `?? app/subscriptions/refunds/`
    - `?? app/subscriptions/webhooks/`
    - `?? components/billing/`
    - `?? docs/PHASE_87U_COMPLETION_REPORT.md`
    - `?? docs/PHASE_87V_COMPLETION_REPORT.md`
    - `?? hooks/useBillingData.ts`
    - `?? lib/api/billingApi.ts`
    - `?? lib/api/billingContracts.ts`
    - `?? lib/billing/`
    - `?? tests/billing-foundation-integration.test.ts`
    - `?? tests/billing-operations-monitoring.test.ts`
- **`frontend/`:** branch `main`, HEAD `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` — clean (`0` modified, `0` untracked).

---

## 2. Backend Contract Audit Findings

Inspected `backend/openapi.json`, `backend/src/modules/platform/platform.routes.ts`, `platform.controller.ts`, `platform.schemas.ts`, `platform.dto-mapper.ts`, `platform-oversight-monitoring-audit.repository.ts`, `platform-plans-billing.repository.ts`, `platform-features-entitlements.repository.ts`, `platform-billing-reads.ts`, `platform-payment-monitoring.ts`, `platform.rules.ts`, `backend/src/infrastructure/database/schema/platform/{billing,features-registry}.schema.ts`, `backend/src/infrastructure/database/schema/enums/platform-control.enums.ts`, `backend/src/common/errors/error-sanitizer.ts`, and `backend/src/modules/rbac/role-templates.ts`.

Key contract realities uncovered before implementation:
1. **`GET /api/platform/v1/plans`** returns a raw JSON array (not `{ items }`) processed through `mapPlatformPlanToDashboardDto`, which adds legacy coerced top-level fields (`maxStudents`, `maxStaff`, `maxCampuses`, `priceMonthly`, `priceAnnual`). Dashboard mappers read exclusively from canonical `limits.*` (nullable) and `*PriceMinor` + `currency` fields.
2. **`GET /api/platform/v1/plans/compare`** returns `{ plans }` for `ACTIVE` plans only and stores `platform_plan_features.feature_id` (where `isIncluded = true`) inside the property named `includedFeatureKeys`.
3. **`GET /api/platform/v1/modules` and `/features`** require `modules.registry.read` (separate from `billing.subscriptions.read`) and return DB rows when populated or canonical fallback definitions when empty.
4. **`GET /api/platform/v1/analytics`** (`platform.overview.read`):
   - `billing.revenueByCurrency` and `timeseries.revenue` filter `platform_payments.status = 'SUCCEEDED'` by `createdAt` in `[from, to]` (excluding `PARTIALLY_REFUNDED`/`REFUNDED` rows; not net of refunds).
   - `billing.invoiceSummary` is an **all-time snapshot** (not date-filtered) and computes `outstandingMinor = totalMinor - amountPaidMinor` without subtracting `creditAppliedMinor`.
   - PostgreSQL `bigint` fields serialize as decimal integer strings or integers.
   - `subscriptions.commercialCoverage` distinguishes commercial billing profiles from baseline `tenant_subscriptions` provisioning rows.
   - Does **not** return cancellations over time, growth rates, failed payment trends, payment success-rate denominators, dunning recovery counts, or provider breakdowns.
5. **`GET /api/platform/v1/billing/discounts`** **exists** (`billing.subscriptions.read`, unpaginated `{ items }`). `PERCENTAGE` `amount` is stored in basis points (`0..10000`, e.g., `1500` = `15%`), while `FIXED_MINOR` uses integer minor units with nullable `currency`. No max discount cap, eligibility rules beyond `applicablePlanIds`, or redemption history read endpoint exist.
6. **Renewals:** No dedicated `/billing/renewals` schedule or renewal-attempt-history read endpoint exists (only mutation `POST /subscriptions/:tenantId/renew`). Live renewal monitoring uses `GET /api/platform/v1/subscriptions` (backend-stored `currentPeriodEnd`, `trialEndsAt`, `graceEndsAt`, `autoRenew`, `cancelAtPeriodEnd`, `paymentFailureCount`, `lastPaymentFailedAt`) and `GET /api/platform/v1/billing/dunning`. `GET /subscriptions` also lacks a `cancelAtPeriodEnd` query filter.
7. **`GET /api/platform/v1/subscriptions/:tenantId`** returns `{ tenantId, organization, subscriptionState, commercialProfile, addons, recentHistory }` even when no subscription or commercial profile exists yet (allowing safe `UNCONFIGURED` handling on organization subscription views).
8. **Sensitive-field exclusions & backend sanitization gaps:** See Section 11.

---

## 3. Exact Endpoint and Permission Matrix (Phase 87W Additions & Reused Endpoints)

| Method & Path | OpenAPI `operationId` | Backend Permission | Dashboard Permission Check | Response Envelope | Pagination | Notes |
|---|---|---|---|---|---|---|
| `GET /api/platform/v1/overview` | `platformGetOverview` | `platform.overview.read` | `platform.overview.read` | `data: BillingOverviewResponseDto` | N/A | Multi-currency `currencyBreakdown`, nullable legacy scalars, `disclaimer`. |
| `GET /api/platform/v1/analytics` | `platformGetAnalytics` | `platform.overview.read` | Hook: `platform.overview.read`; route preserves `['billing.subscriptions.manage', 'platform.overview.export']` | `data: BillingAnalyticsResponseDto` | N/A | Max 366-day window; safe-integer bigint validation. |
| `GET /api/platform/v1/plans` | `platformListPlans` | `billing.subscriptions.read` | `billing.subscriptions.read` | `data: BillingDashboardPlanDto[]` (array) | None | Optional `status` query (`DRAFT`, `ACTIVE`, `RETIRED`, `ARCHIVED`). |
| `GET /api/platform/v1/plans/compare` | `platformComparePlans` | `billing.subscriptions.read` | `billing.subscriptions.read` | `data: { plans }` | None | `ACTIVE` plans only; includes `includedFeatureKeys` (`feature_id`). |
| `GET /api/platform/v1/plans/:planId/versions` | `platformListPlanVersions` | `billing.subscriptions.read` | `billing.subscriptions.read` | `data: { items }` | None | Historical snapshots with `effectiveFrom`. |
| `GET /api/platform/v1/addons` | `platformListAddons` | `billing.subscriptions.read` | `billing.subscriptions.read` | `data: { items }` | None | Eligible add-on catalog. |
| `GET /api/platform/v1/modules` | *(unnamed)* | `modules.registry.read` | `modules.registry.read` (optional enrichment) | `data: { items }` | None | DB rows or canonical fallback. |
| `GET /api/platform/v1/features` | *(unnamed)* | `modules.registry.read` | `modules.registry.read` (optional enrichment) | `data: { items }` | None | DB rows or canonical fallback. |
| `GET /api/platform/v1/billing/discounts` | `platformListDiscountCodes` | `billing.subscriptions.read` | Hook & route: `billing.subscriptions.read` + `billing.discounts.manage` (fail-closed) | `data: { items }` | None | Basis-point `PERCENTAGE` & nullable-currency `FIXED_MINOR`; omits `createdBy` in UI. |
| `GET /api/platform/v1/subscriptions` | `platformListSubscriptions` | `billing.subscriptions.read` | `billing.subscriptions.read` | `data: { items, meta }` | `page`, `limit` (max 200) | Reused for renewals monitoring (`sortBy: currentPeriodEnd`). |
| `GET /api/platform/v1/subscriptions/:tenantId` | `platformGetTenantSubscription` | `billing.subscriptions.read` | `billing.subscriptions.read` | `data: BillingTenantSubscriptionDetailResponseDto` | N/A | Tenant-boundary verified (`tenantId === organizationId`). |
| `GET /api/platform/v1/subscriptions/:tenantId/history` | `platformListSubscriptionHistory` | `billing.subscriptions.read` | `billing.subscriptions.read` | `data: { items }` | None | Omits `metadata`, `actorId`, `correlationId` in UI. |
| `GET /api/platform/v1/billing/invoices` | `platformListInvoices` | `billing.subscriptions.read` | `billing.subscriptions.read` | `data: { items, meta }` | `page`, `limit` (max 200) | Filtered by `tenantId` on org subscription view. |
| `GET /api/platform/v1/billing/payments` | `platformListPayments` | `billing.subscriptions.read` | `billing.subscriptions.read` + `billing.payments.manage` (fail-closed) | `data: { items, meta }` | `page`, `limit` (max 100) | Restricted gracefully when operator lacks `billing.payments.manage`. |
| `GET /api/platform/v1/billing/dunning` | `platformListDunningAttempts` | `billing.subscriptions.read` | `billing.subscriptions.read` | `data: { items, meta }` | `page`, `limit` (max 100) | Reused for collection/dunning attempts tab on `/subscriptions/renewals`. |

*(Also audited: `GET /api/platform/v1/billing/taxes` exists under `billing.subscriptions.read` but has no dedicated dashboard page in Phase 87W scope.)*

---

## 4. Root Overview Migration (Workstream A)

- Replaced the legacy scalar `platformOverviewMetricsSchema` in [contracts.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/contracts.ts) with the strict multi-currency `billingOverviewResponseSchema` (single source of truth).
- Removed the hardcoded `'NGN'` fallback (`financial?.currency || 'NGN'`) from [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/page.tsx).
- Updated the root dashboard financial `StatCard` (when `canReadBilling`) to render single-currency MRR (`Projected — Not Cash`), multi-currency count (`N Currencies`, never summing or picking the first currency), empty (`—`), or forbidden/unavailable honesty states.
- Reused `BillingOverviewLiveSection` directly inside `PlatformOverviewLiveView` (zero duplicate `/overview` fetches), presenting gross/net/pending payments, invoiced/paid/outstanding/overdue invoice totals, refunds, credit notes, separately labeled projected MRR/ARR, and cross-currency operational counts only.
- Preserved all unrelated root dashboard widgets (12-state lifecycle strip, 10 operational queues, plan distribution, highlights, recent audit preview, infrastructure readiness).
- Updated stale pre-multi-currency mock fixtures in [platform-overview-integration.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/platform-overview-integration.test.ts) and [platform-api-client.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/platform-api-client.test.ts).

---

## 5. Analytics Implementation (Workstream B)

- Added strict `billingAnalyticsQuerySchema` (max 366 days, `from <= to`, valid timezone pattern) and `billingAnalyticsResponseSchema` (`.strict()`, safe-integer `pgSafeBigintSchema` rejecting overflow past `Number.MAX_SAFE_INTEGER`) in [billingContracts.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/billingContracts.ts).
- Built [BillingAnalyticsLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingAnalyticsLiveView.tsx) backed by `useBillingAnalytics` (`GET /analytics` + optional snapshot enrichment from `GET /overview`).
- Clearly separates **Period** metrics (`SUCCEEDED` payments collected by `createdAt`, new organization registrations — explicitly labeled as organizations, not subscriptions) from **All-Time Snapshot** metrics (subscription status distribution, commercial coverage, plan distribution, invoice summary with exact `totalMinor - amountPaidMinor` disclosure, refunds, net collected cash, and separately labeled projected MRR/ARR).
- Explicitly lists missing backend metrics (cancellations over time, growth rates, failed-payment trends, payment success rates, dunning recovery counts, provider breakdowns in `/analytics`).
- Zero fabricated trends, percentages, or cross-currency totals.

---

## 6. Plans and Features Implementation (Workstream C)

- Added strict schemas for `/plans`, `/plans/compare`, `/plans/:planId/versions`, `/addons`, `/modules`, and `/features`.
- Built [PlanCatalogueLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/PlanCatalogueLiveView.tsx) (searchable, filterable by status/visibility, 4-interval toggle, live API counts rather than hardcoded 398/19/60/6) and [PlanDetailLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/PlanDetailLiveView.tsx).
- Uses canonical `limits.*` (displaying `null` as `Unlimited / Not capped`, never `0`) and `*PriceMinor` + `currency`.
- Resolves legacy plan aliases (`plan_growth` → `plan_standard`, `plan_custom_pilot` → `plan_custom`) via `resolveCanonicalPlatformPlanId` with an explicit notice without inventing additional plans.
- Distinguishes plan-feature and plan-module associations cleanly across `included`, `included_inactive`, `optional_addon`, `disabled_in_catalog`, `not_included`, and `uncatalogued` (handles unknown/future features safely).
- Displays associated subscription counts from `GET /overview` when permitted (`platform.overview.read`), never deriving totals from a single paginated page.
- Gracefully degrades when the operator lacks `modules.registry.read` (displays raw IDs with a clear note).
- `/subscriptions/plans/new` renders an explicit read-only disabled state in production and API mode.
- Zero create, edit, delete, activate/deactivate, pricing, feature-association, limit, publish, or reorder controls.

---

## 7. Discounts Implementation (Workstream D)

- Verified `GET /api/platform/v1/billing/discounts` **exists** and returns unpaginated discount codes (`PERCENTAGE` in basis points `0..10000`, `FIXED_MINOR` in integer minor units with nullable `currency`).
- Built [DiscountsLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/DiscountsLiveView.tsx) backed by `useBillingDiscounts`.
- Converts basis points accurately (`1500` → `15% off`, `1250` → `12.5% off`), isolates fixed-amount codes strictly by ISO-4217 currency (displaying `Currency missing` when `currency === null`), computes lifecycle states (`ACTIVE`, `SCHEDULED`, `EXPIRED`, `EXHAUSTED`, `INACTIVE`), displays plan applicability and redemption counts, omits `createdBy`, and transparently documents missing backend discount features (no pagination, no max discount cap on percentage codes, no eligibility rules beyond `applicablePlanIds`, no tenant-level redemption history endpoint).
- Zero create, edit, delete, activate/deactivate, code generation, redemption, or assignment controls.

---

## 8. Renewal Monitoring Implementation (Workstream E)

- Verified **no dedicated renewal-schedule or renewal-attempt-history read endpoint exists** in the backend.
- Built [RenewalsMonitoringLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/RenewalsMonitoringLiveView.tsx) using verified read APIs:
  - `GET /api/platform/v1/subscriptions` (`sortBy: currentPeriodEnd`, `sortOrder: asc`, status tabs `All`, `TRIALING`, `PAST_DUE`, `GRACE_PERIOD`, `CANCELLED`, currency & search filters, server pagination). Displays backend-stored `currentPeriodEnd`, `trialEndsAt`, `graceEndsAt`, `autoRenew`, `cancelAtPeriodEnd`, `paymentFailureCount`, and `lastPaymentFailedAt`.
  - `GET /api/platform/v1/billing/dunning` for the `Collection / Dunning Attempts` tab.
- Explicitly discloses missing backend capabilities (no dedicated renewals schedule endpoint, no `cancelAtPeriodEnd` query filter, no renewal-attempt-history endpoint separate from dunning).
- Never infers renewal schedules from plan intervals. Zero manual renewal, cancellation, retry, or collection controls.

---

## 9. Organization Subscription Integration (Workstream F)

- Built [OrganizationSubscriptionLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/OrganizationSubscriptionLiveView.tsx) backed by `useBillingOrganizationSubscription`.
- Integrates `GET /subscriptions/:tenantId`, `GET /subscriptions/:tenantId/history`, `GET /billing/invoices?tenantId=...`, `GET /billing/payments?tenantId=...` (only when `canReadBillingPayments(can)` is true), and `GET /plans` (capacity limits).
- Validates UUID format (`invalid_id` state), handles `not_found`, `forbidden`, `UNCONFIGURED`, `PROFILE_ONLY`, `STATE_ONLY`, loading, error, and retry states.
- Enforces fail-closed tenant boundary matching (`isTenantBoundaryMatch`) across subscription detail, history, invoices, and payments (discarding any mismatched tenant payload).
- Displays enabled vs explicitly disabled modules and feature flags from `tenant_subscriptions`, plus plan capacity limits alongside stored `usageCounters`.
- Zero organization subscription mutation controls.

---

## 10. RBAC and Fixture Review (Workstream G)

### Route policy updates (`dashboard/lib/iam/rbac.ts`)
Tightened manage-only bypasses to exact read permission:
- `/organizations/[organizationId]/subscription`: `['billing.subscriptions.read']` (removed `billing.subscriptions.manage`).
- `/subscriptions/plans`: `['billing.subscriptions.read']` (removed `billing.subscriptions.manage`).
- `/subscriptions/plans/[planId]`: `['billing.subscriptions.read']` (removed `billing.subscriptions.manage`).
- `/subscriptions/renewals`: `['billing.subscriptions.read']` (removed `billing.subscriptions.manage`).

### Preserved fail-closed discrepancies (documented for future authorization review; NOT broadened silently)
| Route / Endpoint | Backend Permission | Dashboard Route / Hook Gate | Recommendation |
|---|---|---|---|
| `/subscriptions/payments` (`GET /billing/payments`, `/:id`) | `billing.subscriptions.read` | `billing.subscriptions.read` **AND** `billing.payments.manage` | Confirm whether read-only monitoring roles (`platform_operator`, `support_lead`, `readonly_auditor`) should view payments or split backend permissions into `billing.payments.read`. |
| `/subscriptions/discounts` (`GET /billing/discounts`) | `billing.subscriptions.read` | `billing.discounts.manage` (hook additionally enforces `billing.subscriptions.read`) | Confirm whether read-only billing roles should view discount codes or split into `billing.discounts.read`. |
| `/subscriptions/analytics` (`GET /analytics`) | `platform.overview.read` | Route: `billing.subscriptions.manage` OR `platform.overview.export`; hook: `platform.overview.read` | Keep route restricted away from `custom_operations_intern` (`platform.overview.read` only) until product policy decides a dedicated `billing.analytics.read` permission. |
| Shared billing read scope (`/webhooks`, `/reconciliation`, `/refunds`, `/adjustments`, `/credit-notes`, `/dunning`) | `billing.subscriptions.read` | `billing.subscriptions.read` | Consider fine-grained read permissions in a future backend RBAC hardening phase. |

### Role fixture mismatch (`dashboard/lib/iam/fixtures.ts` vs `backend/src/modules/rbac/role-templates.ts`)
**`fixtures.ts` was NOT modified** because existing matrix tests (`tests/platformRbacMatrix.test.ts`) pin the 52-permission fixture catalog and role expectations. Exact differences documented for deferred alignment:
1. **Missing platform roles in `fixtures.ts`:** `platform_owner`, `operations_manager` (inherits `platform_operator` in backend), and `technical_operator`.
2. **Missing billing permissions in `fixtures.ts`:** `billing.refunds.manage` (backend grants to `billing_admin`, `super_admin`, `platform_owner`) and `billing.refunds.approve` (backend grants to `operations_manager`, `super_admin`, `platform_owner`).
3. **`compliance_auditor` mismatch:** `fixtures.ts` grants `billing.subscriptions.read`, `modules.registry.read`, `oversight.*`, and `governance.examinations.read`; backend `role-templates.ts` omits all `billing.*`, `modules.registry.*`, and `oversight.*` permissions on `compliance_auditor`.
4. **`operations.exceptions.read` mismatch:** `fixtures.ts` grants it to `platform_operator`, `support_lead`, and `billing_admin`; backend assigns it to `operations_manager` (inherited), `technical_operator`, `compliance_auditor`, `readonly_auditor` (via `READONLY_PLATFORM_KEYS`), `super_admin`, and `platform_owner`.
5. **`readonly_auditor` inheritance:** Backend dynamically derives `READONLY_PLATFORM_KEYS` (`action === "read" || "view"`); `fixtures.ts` lists a static subset (missing `iam.*.read`, `audit.logs.read`, `operations.*.read`).
6. **`support_lead` billing drift:** `fixtures.ts` grants `billing.invoices.manage` to `support_lead`; backend does not.

---

## 11. Sanitization Audit (Workstream H)

- Added shared defense-in-depth `sanitizeDiagnosticText` in [billingMapper.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingMapper.ts), stripping control characters, stack-trace frames, `Bearer` tokens, JWTs (`eyJ...`), provider secret keys (`sk_live_`/`pk_live_`/`rk_live_`/`sk_test_`/`pk_test_`), credentialed URIs (`postgres://`, `redis://`, `https://`, etc.), and inline `password=`/`secret=`/`token=`/`api_key=`/`signature=`/`verif_hash=`/`authorization=` pairs, while preserving meaningful failure classifications and enforcing bounded display lengths.
- Reused `sanitizeDiagnosticText` across `billingMapper.ts` (payments `failureReason`, invoices `notes`/`voidReason`, adjustments `reason`, subscription `cancellationReason`/`history.reason`, embedded exceptions), `billingOperationsMapper.ts` (webhooks `errorMessage`, exceptions `title`/`description`, refunds `reason`/`failureReason`, adjustments `reason`, credit notes `reason`, dunning `outcomeMessage`), and `billingCatalogMapper.ts` (plan `description`, addon `description`, discount `name`, renewal `cancellationReason`, org history `reason`).
- Verified zero `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`, `eval`, `new Function`, and zero browser `console.*` response-body logging across all audited billing and overview files.
- **Documented backend-only sanitization gaps (not modified in Phase 87W):**
  - `platform_plans.description`, `platform_subscription_history.reason`/`metadata`, `platform_tenant_subscription_profiles.cancellationReason`, `platform_invoice_line_items.description`, and `platform_discount_codes.name` are not passed through `sanitizeOptionalText` / `sanitizeBillingMetadataRecord` in backend read responses.
  - `backend/src/common/errors/error-sanitizer.ts` strips URIs, `Bearer` tokens, and inline `key=value` secrets, but does not yet strip `sk_live_`/`pk_live_` keys or raw JWT patterns.

---

## 12. Reconciliation-Count Presentation Changes (Workstream I)

Updated [PaymentsMonitoringLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/PaymentsMonitoringLiveView.tsx):
- Separated **"Filtered Payment Total"** (`payments.meta.total`, matching ALL active table filters) into its own distinct card on the left.
- Grouped the 5 reconciliation counts (`Failed`, `Pending`, `Initiating`, `Outcome Unknown`, `Stale Initiating`) inside a clearly bordered **"Reconciliation Snapshot Counts"** sub-panel with:
  - Always-visible `Snapshot • Provider & Currency Only` badge.
  - Always-visible `Snapshot as of <timestamp>` and active `provider / currency` scope (even when `byCurrency` is empty).
  - Conditional amber warning badge (`Does not reflect search/status/date filters`) whenever any non-snapshot filter is active (`search`, `status`, `outcome`, `initState`, `from`, `to`, `outcomeUnknownOnly`, `staleOnly`, `hasOpenExceptionOnly`).
- Retained page-scoped breakdown chips (`Current Page Breakdown (counts only...)`) explicitly separate from both snapshot totals and filtered totals.

---

## 13. Mock Data Removed and Intentionally Retained (Workstream J)

- **Live / production mode eliminated across all remaining billing routes:**
  - `/` (`app/page.tsx`) — Live multi-currency API (Phase 87W)
  - `/subscriptions`, `/subscriptions/[subscriptionId]`, `/subscriptions/invoices`, `/subscriptions/payments` — Live API (Phase 87U/87V + Workstream I)
  - `/subscriptions/{webhooks,reconciliation,refunds,adjustments,credit-notes,dunning,exceptions}` — Live API (Phase 87V)
  - `/subscriptions/analytics` — Live API (Phase 87W)
  - `/subscriptions/plans`, `/subscriptions/plans/[planId]` — Live API (Phase 87W)
  - `/subscriptions/plans/new` — Explicit read-only unavailable notice in production/API mode (Phase 87W)
  - `/subscriptions/discounts` — Live API (Phase 87W)
  - `/subscriptions/renewals` — Live API with honest missing-endpoint disclosures (Phase 87W)
  - `/organizations/[organizationId]/subscription` — Live API (Phase 87W)
- **Intentionally retained:**
  - Legacy `*MockView` / `*MockClient` components strictly gated behind `process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'` to maintain backwards compatibility with existing source-inspection regression tests (`tests/p08SuperAdminCompletion.test.ts`, `tests/p010AuditRemediation.test.ts`). Production builds always force `'api'` mode.
  - Out-of-scope general platform BI route `/analytics` (`dashboard/app/analytics/page.tsx`) and unrelated non-billing modules remain untouched.
  - Test fixtures reside exclusively in `dashboard/tests/`.

---

## 14. Exact Files Created and Modified in Phase 87W (`dashboard/` only)

### Created files
- [billingCatalogMapper.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingCatalogMapper.ts)
- [useBillingCatalogData.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/hooks/useBillingCatalogData.ts)
- [BillingAnalyticsLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingAnalyticsLiveView.tsx)
- [PlanCatalogueLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/PlanCatalogueLiveView.tsx)
- [PlanDetailLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/PlanDetailLiveView.tsx)
- [DiscountsLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/DiscountsLiveView.tsx)
- [RenewalsMonitoringLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/RenewalsMonitoringLiveView.tsx)
- [OrganizationSubscriptionLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/OrganizationSubscriptionLiveView.tsx)
- [billing-remaining-readonly-integration.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/billing-remaining-readonly-integration.test.ts)
- [PHASE_87W_COMPLETION_REPORT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_87W_COMPLETION_REPORT.md)

### Modified files
- [queryUtils.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/queryUtils.ts)
- [contracts.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/contracts.ts)
- [billingContracts.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/billingContracts.ts)
- [billingApi.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/billingApi.ts)
- [billingPermissions.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingPermissions.ts)
- [billingMapper.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingMapper.ts)
- [billingOperationsMapper.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingOperationsMapper.ts)
- [rbac.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/iam/rbac.ts)
- [PaymentsMonitoringLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/PaymentsMonitoringLiveView.tsx)
- [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/page.tsx)
- [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/analytics/page.tsx)
- [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/plans/page.tsx)
- [PlanDetailClient.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/plans/[planId]/PlanDetailClient.tsx)
- [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/plans/new/page.tsx)
- [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/discounts/page.tsx)
- [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/renewals/page.tsx)
- [OrganizationSubscriptionClient.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/organizations/[organizationId]/subscription/OrganizationSubscriptionClient.tsx)
- [platform-overview-integration.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/platform-overview-integration.test.ts)
- [platform-api-client.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/platform-api-client.test.ts)

*(Existing `Sidebar.tsx`, `SubscriptionNavTabs.tsx`, and `TopBar.tsx` already covered all 15 billing routes and inherit tightened `rbac.ts` filtering automatically without modification.)*

---

## 15. Test, Typecheck, Lint, Formatting, and Production Build Results

| Command | Exit Code | Result |
|---|---:|---|
| `cd dashboard && npm test` | `0` | **`764/764` PASS** (`220` suites, `0` failed, `0` cancelled, `0` skipped; includes `8` new test suites/tests in `tests/billing-remaining-readonly-integration.test.ts`) |
| `cd dashboard && npx tsc --noEmit` | `0` | **PASS** (`0` errors) |
| `cd dashboard && npx eslint` (27 Phase 87W created/modified files) | `0` | **PASS** (`0` errors, `0` warnings) |
| `cd dashboard && npm run lint` | `0` | **PASS** (`0` errors, `458` pre-existing warnings; `0` new warnings) |
| `cd dashboard && npx --no-install prettier --version` | N/A | **Not executed — Prettier is not installed in `dashboard/package.json`** |
| `cd dashboard && npm run build` | `0` | **PASS** (Next.js 16.4.6 Turbopack; `105/105` static pages generated; compiled in `393ms`, TypeScript finished in `9.7s`) |

*(Fixes resolved during verification: updated stale pre-multi-currency mock fixture in `tests/platform-api-client.test.ts` and removed unsupported `emptyIcon` prop + unused `Tag` import on `DataTable` in `DiscountsLiveView.tsx`, then re-ran `tsc --noEmit`, `eslint`, `npm run build`, and `npm test`.)*

---

## 16. Confirmation of No Financial Mutations

Confirmed:
- Zero `POST`, `PUT`, `PATCH`, or `DELETE` calls introduced in any Phase 87W code.
- `dashboard/lib/api/billingApi.ts` exposes strictly read-only `GET` methods only.
- Zero plan creation/editing, discount creation/editing/redemption, renewal execution, subscription modification, payment retry/verification, refund/adjustment decision, credit-note mutation, dunning execution, or exception resolution controls exist in any live view.
- Enforced by automated static assertions in [billing-remaining-readonly-integration.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/billing-remaining-readonly-integration.test.ts), [billing-foundation-integration.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/billing-foundation-integration.test.ts), and [billing-operations-monitoring.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/billing-operations-monitoring.test.ts).

---

## 17. Confirmation That Backend and Tenant Frontend Were Untouched

Confirmed via `git status --short`:
- **`backend/`:** Zero changes made in Phase 87W (pre-existing Phase 87T / 87T.1 working-tree changes preserved verbatim).
- **`frontend/`:** Zero changes (`git -C frontend status --short` is empty).

---

## 18. Remaining Limitations and Risks

1. **Missing dedicated backend renewals read APIs:** No `/billing/renewals` schedule, `cancelAtPeriodEnd` filter, or renewal-attempt-history endpoint exists outside `GET /subscriptions` and `GET /billing/dunning`.
2. **Incomplete backend analytics API:** `GET /analytics` lacks cancellations over time, growth rates, failed-payment trends, payment success-rate denominators, dunning recovery counts, and provider breakdowns; `invoiceSummary.outstandingMinor` omits credit-note offsets; `revenueByCurrency` covers `SUCCEEDED` payments only (not refunded/partially-refunded).
3. **Discount API gaps:** `GET /billing/discounts` is unpaginated and omits percentage max-discount caps, custom eligibility rules beyond `applicablePlanIds`, and per-tenant redemption history.
4. **RBAC discrepancies & fixture drift:** Documented in Section 10; requires explicit policy review before broadening dashboard read gates or updating `dashboard/lib/iam/fixtures.ts`.
5. **Backend sanitization gaps:** Documented in Section 11; dashboard applies defense-in-depth client-side scrubbing, but a future backend security phase should sanitize `platform_plans.description`, `platform_subscription_history.reason`/`metadata`, `cancellationReason`, `platform_invoice_line_items.description`, `platform_discount_codes.name`, and extend `error-sanitizer.ts`.
6. **Out-of-scope `/analytics` page:** General platform BI dashboard (`app/analytics/page.tsx`) remains outside Phase 87W billing integration scope.
7. **Prettier not installed** in `dashboard/package.json`.
8. **Live authenticated browser E2E against a running backend + PostgreSQL** was not executed in this phase.

---

## 19. Phase Boundary Statement

**Phase 87X has NOT been started.** All remaining read-only Super Admin billing integrations are complete within `dashboard/`. Awaiting explicit review and authorization before starting any financial mutation or Phase 87X work.
