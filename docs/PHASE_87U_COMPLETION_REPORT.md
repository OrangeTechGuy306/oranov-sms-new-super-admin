# Phase 87U — Completion Report

**Project:** Joey SaaS School Management System  
**Phase:** 87U — Super Admin Dashboard Billing Foundation and Read-Only Integration  
**Mode:** Strictly Super Admin Dashboard (`dashboard/`) only  
**Baseline:** Post-Phase 87T.1 backend and existing Super Admin Dashboard integration groundwork  
**Date:** 2026-12-27  
**Final Status:** **`PHASE_87U_COMPLETE_WITH_DOCUMENTED_LIMITATIONS`**

---

## 1. Initial Git Baseline and Working-Tree State

`/Users/mac/Documents/projects/react/sms` is not a Git repository; `backend/`, `dashboard/`, and `frontend/` are independent Git repositories.

- **`backend/`:** branch `main`, HEAD `9449e182d9bb0ca36f5954ab681689ad7572e836`.
  - Pre-existing unstaged Phase 87T / 87T.1 changes (preserved untouched):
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
  - Pre-existing untracked Phase 87T / 87T.1 files (preserved untouched):
    - `?? docs/PHASE_87T1_COMPLETION_REPORT.md`
    - `?? docs/PHASE_87T_COMPLETION_REPORT.md`
    - `?? tests/e2e/phase87t1-response-sanitization.e2e.test.ts`
    - `?? tests/integration/phase87t1-financial-concurrency-and-sanitization.integration.test.ts`
    - `?? tests/unit/phase87t-openapi-billing-contracts.unit.test.ts`
    - `?? tests/unit/phase87t1-sanitization.unit.test.ts`
- **`dashboard/`:** branch `main`, HEAD `04886e84484126e03d9a06fdb4630ed2a7287e5b` — clean (`0` modified, `0` untracked).
- **`frontend/`:** branch `main`, HEAD `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` — clean (`0` modified, `0` untracked).

No destructive Git operations were performed.

---

## 2. Read-Only Dashboard and Backend Contract Audit Findings

### Dashboard groundwork inspected and reused
- **Auth & session architecture:** `PlatformAuthProvider`, `PlatformProtectedRoute`, `proxy.ts` (Next.js 16.4.6), HttpOnly cookie auth (`sms_platform_session` / `sms_platform_refresh` / `sms_platform_session_active` hint), single-flight 401 refresh and session-expiry handling inside `platformApiClient.ts`.
- **Server-state conventions:** Zero React Query dependency; hooks use `useState`/`useEffect` with `scopeKey` (`userId` + permissions + query fingerprint), `AbortController`, monotonic `epochRef` race protection, `suppressForbiddenHandler: true` on inline calls, and `platformQueryInvalidator`.
- **Existing shared UI:** `PageHeader`, `Badge`, `AlertBanner`, `DataTable` (with server pagination support), `SearchFilterBar`, `Modal`, `EmptyState`, `LoadingSkeleton`/`CardSkeleton`/`TableSkeleton`, and `SubscriptionNavTabs`.
- **Baseline test status:** `733/733` tests passing (`201` suites) via `tsx --test tests/**/*.test.ts`.
- **Key gaps & mismatches discovered before coding:**
  1. Legacy `platformOverviewMetricsSchema` in `dashboard/lib/api/contracts.ts` required non-null scalar `currency` and monetary totals and omitted `isMultiCurrency`, `currencies`, `currencyBreakdown`, `netCollectedRevenueMinor`, and `pendingPaymentsMinor` (would fail `502 INVALID_RESPONSE` on multi-currency or empty responses).
  2. Existing `platformService.listSubscriptions` and `platformService.listBillingInvoices` validated with `platformItemsEnvelopeSchema(...)`, discarding pagination `meta`.
  3. No dashboard API methods or Zod schemas existed for `GET /api/platform/v1/billing/payments`, `GET /api/platform/v1/billing/payments/:id`, or `GET /api/platform/v1/billing/invoices/:id`.
  4. `dashboard/lib/iam/rbac.ts` allowed management-only permissions without read permission on `/subscriptions` (`billing.subscriptions.manage`), `/subscriptions/[subscriptionId]` (`billing.subscriptions.manage`), `/subscriptions/invoices` (`billing.invoices.manage`), and `/subscriptions/payments` (`billing.payments.manage` or `billing.subscriptions.manage`, and lacked `billing.subscriptions.read`).
  5. `dashboard/app/subscriptions/` pages (`page.tsx`, `[subscriptionId]/SubscriptionDetailClient.tsx`, `invoices/page.tsx`, `payments/page.tsx`) rendered `usePlatformStore()` mock data with simulated mutation buttons unconditionally.

### Backend contract audit (`platform.routes.ts`, `platform.schemas.ts`, `platform-billing-reads.ts`, `platform-payment-monitoring.ts`, `platform-plans-billing.repository.ts`, `openapi.json`)
- Verified all 6 required endpoints plus the existing read-only invoice detail endpoint `GET /api/platform/v1/billing/invoices/:id`.
- Confirmed exact permission requirements (`platform.overview.read` for `/overview`; `billing.subscriptions.read` for subscriptions, invoices, and payments reads).
- Confirmed multi-currency `financialSummary.currencyBreakdown` structure and nullable top-level legacy scalars when multiple currencies exist.
- Confirmed pagination max limits (`200` for subscriptions and invoices; `100` for payments).
- Confirmed strict allowlisted payment DTOs (omitting `idempotencyKey`, `rawProviderResponse`, `checkoutUrl`, `requestSnapshot`, recovery lease tokens/IDs).
- Confirmed subscription `profile.metadata` sanitization in `listSubscriptions` and `getTenantSubscriptionDetailTx`, and `effectiveStatus: null` when no `tenant_subscriptions` row exists.
- Confirmed `GET /api/platform/v1/billing/invoices/:id` exists and returns `{ invoice, lineItems, payments, adjustments }`.
- Confirmed `backend/src/modules/rbac/role-templates.ts` assigns `billing.subscriptions.read` to `super_admin`, `platform_owner`, `platform_operator`, `operations_manager`, `support_lead`, `billing_admin`, and `readonly_auditor` (via `READONLY_PLATFORM_KEYS`), while `compliance_auditor` and `technical_operator` do not carry `billing.*`. (Discrepancy with `dashboard/lib/iam/fixtures.ts`, where `compliance_auditor` includes `billing.subscriptions.read`, is documented below; neither backend nor fixture role templates were altered.)

---

## 3. Exact Files Changed

### Created files (`dashboard/`)

| File | Purpose |
|---|---|
| [billingContracts.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/billingContracts.ts) | Strict Zod v4 DTO and query schemas (zero `.passthrough()`, zero `any`) for overview, subscriptions, invoices (list + detail), payments (list + detail), and pagination metadata. |
| [billingApi.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/billingApi.ts) | Centralized, strictly read-only billing API client reusing `platformApiClient.get()` and `validateApiResponse()` with `BILLING_ENDPOINTS`. |
| [billingPermissions.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingPermissions.ts) | Exact backend permission constants and fail-closed read-permission helper functions. |
| [billingMapper.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingMapper.ts) | Pure ISO-4217 formatter (no default currency, `null` → `—`), multi-currency overview mapper, `UNCONFIGURED` subscription mapper, invoice status/detail mappers, uncertain payment classifier (`OUTCOME_UNKNOWN` and stale `INITIATING`), metadata/field omission, query validators, and error sanitizer. |
| [useBillingData.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/hooks/useBillingData.ts) | Seven auth-aware, permission-gated, `scopeKey`-isolated, `AbortController`-safe read-only hooks with debounced search and `platformQueryInvalidator` subscription. |
| [BillingShared.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingShared.tsx) | Shared read-only billing UI components (`BillingCurrencyAmount`, `BillingStatusBadge`, `BillingReadOnlyNotice`, `BillingTenantIdentity`, `BillingErrorState`, `BillingAccessRestricted`, `BillingSafeMetricCard`). |
| [BillingOverviewLiveSection.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingOverviewLiveSection.tsx) | Multi-currency billing overview backed by `GET /api/platform/v1/overview`, separating actual cash/ledger totals from projected MRR/ARR with single-currency comparison bars. |
| [SubscriptionsHubLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/SubscriptionsHubLiveView.tsx) | Live read-only `/subscriptions` hub combining `BillingOverviewLiveSection` and paginated subscription directory. |
| [SubscriptionDetailLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/SubscriptionDetailLiveView.tsx) | Live read-only `/subscriptions/[subscriptionId]` detail view backed by `GET /api/platform/v1/subscriptions/:tenantId`. |
| [InvoicesLedgerLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/InvoicesLedgerLiveView.tsx) | Live read-only `/subscriptions/invoices` directory and verified detail modal backed by `GET /api/platform/v1/billing/invoices` and `/:id`. |
| [PaymentsMonitoringLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/PaymentsMonitoringLiveView.tsx) | Live read-only `/subscriptions/payments` directory and sanitized detail modal with uncertain-outcome safety banners and zero mutation actions. |
| [billing-foundation-integration.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/billing-foundation-integration.test.ts) | 11 Phase 87U integration, contract, RBAC, multi-currency, uncertain-state, rendering, mock-isolation, and mutation-safety tests. |
| [PHASE_87U_COMPLETION_REPORT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_87U_COMPLETION_REPORT.md) | This completion report. |

### Modified files (`dashboard/`)

| File | Purpose |
|---|---|
| [queryUtils.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/queryUtils.ts) | Added `platformQueryKeys.billing` (`overview`, `invoices`, `payments`) namespace; existing keys unchanged. |
| [rbac.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/iam/rbac.ts) | Tightened `/subscriptions`, `/subscriptions/[subscriptionId]`, `/subscriptions/invoices` to `['billing.subscriptions.read']` and `/subscriptions/payments` to `requiredPermissions: ['billing.subscriptions.read', 'billing.payments.manage']`. |
| [Sidebar.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/layout/Sidebar.tsx) | Suppressed mock `trial` count badge on `/subscriptions` when `getPlatformDataSourceMode() === 'api'`. |
| [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/page.tsx) | Renders `SubscriptionsHubLiveView` unconditionally in production and API mode; isolates legacy mock view to explicit non-production mock mode. |
| [SubscriptionDetailClient.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/[subscriptionId]/SubscriptionDetailClient.tsx) | Renders `SubscriptionDetailLiveView` unconditionally in production and API mode; isolates legacy mock view to explicit non-production mock mode. |
| [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/invoices/page.tsx) | Renders `InvoicesLedgerLiveView` unconditionally in production and API mode; isolates legacy mock view to explicit non-production mock mode. |
| [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/payments/page.tsx) | Renders `PaymentsMonitoringLiveView` unconditionally in production and API mode; isolates legacy mock view to explicit non-production mock mode. |

---

## 4. API Endpoints Integrated and Verified Contracts

| Endpoint | Method | OpenAPI `operationId` | Backend Permission | Max `limit` | Dashboard Method & Schema |
|---|---|---|---|---:|---|
| `/api/platform/v1/overview` | `GET` | `platformGetOverview` | `platform.overview.read` | N/A | `billingApi.getOverview` (`billingOverviewResponseSchema`, `.strict()`) |
| `/api/platform/v1/subscriptions` | `GET` | `platformListSubscriptions` | `billing.subscriptions.read` | `200` | `billingApi.listSubscriptions` (`billingListSubscriptionsResponseSchema`, `.strict()`) |
| `/api/platform/v1/subscriptions/:tenantId` | `GET` | `platformGetTenantSubscription` | `billing.subscriptions.read` | N/A | `billingApi.getSubscriptionDetail` (`billingTenantSubscriptionDetailResponseSchema`, `.strict()`) |
| `/api/platform/v1/billing/invoices` | `GET` | `platformListInvoices` | `billing.subscriptions.read` | `200` | `billingApi.listInvoices` (`billingListInvoicesResponseSchema`, `.strict()`) |
| `/api/platform/v1/billing/invoices/:id` | `GET` | `platformGetInvoiceById` | `billing.subscriptions.read` | N/A | `billingApi.getInvoiceDetail` (`billingInvoiceDetailResponseSchema`, `.strict()`) |
| `/api/platform/v1/billing/payments` | `GET` | `platformListPayments` | `billing.subscriptions.read` | `100` | `billingApi.listPayments` (`billingListPaymentsResponseSchema`, `.strict()`) |
| `/api/platform/v1/billing/payments/:id` | `GET` | `platformGetPaymentById` | `billing.subscriptions.read` | N/A | `billingApi.getPaymentDetail` (`billingPaymentDetailResponseSchema`, `.strict()`) |

All endpoints reuse `platformApiClient` (`credentials: "include"`, `Authorization` header when configured, single-flight `401` refresh, `X-Tenant-ID`/`X-Organization-ID` blocking, timeout, and `AbortSignal` support). Query serialization strips empty/`all` values, uppercases ISO-4217 currency filters, validates date ranges (`from <= to`), validates UUID path/filter parameters, and preserves backend pagination `meta`.

---

## 5. Authentication and RBAC Integration Details

- **Authentication:** Reuses `usePlatformAuth()` and `platformApiClient` exclusively. No second auth implementation was created. Forced-password-change and MFA-enrollment gates in `PlatformProtectedRoute` / `resolvePlatformAuthGate` remain untouched.
- **Session isolation:** Every billing hook keys local state by `scopeKey` (operator user ID + permission flag + query fingerprint), aborts superseded requests on unmount/change, and clears stale data when `scopeKey` changes or on `401`/`403`/`502`.
- **Fail-closed route policies (`dashboard/lib/iam/rbac.ts`):**
  - `/subscriptions` → `anyPermissions: ['billing.subscriptions.read']` (removed `billing.subscriptions.manage`).
  - `/subscriptions/[subscriptionId]` → `anyPermissions: ['billing.subscriptions.read']` (removed `billing.subscriptions.manage`).
  - `/subscriptions/invoices` → `anyPermissions: ['billing.subscriptions.read']` (removed `billing.invoices.manage`).
  - `/subscriptions/payments` → `requiredPermissions: ['billing.subscriptions.read', 'billing.payments.manage']` (removed `billing.subscriptions.manage` and eliminated manage-only bypass without read).
- **Independent data-fetch gating:** `useBillingOverview` checks `platform.overview.read`; `useBillingSubscriptions`, `useBillingSubscriptionDetail`, `useBillingInvoices`, and `useBillingInvoiceDetail` check `billing.subscriptions.read`; `useBillingPayments` and `useBillingPaymentDetail` check `billing.subscriptions.read && billing.payments.manage`.
- **Navigation consistency:** `Sidebar.tsx` and `SubscriptionNavTabs.tsx` both filter via `evaluatePlatformRouteAccess` / `canAccessRoute`, matching the updated route policies.
- **Documented RBAC discrepancies:**
  1. Backend `GET /billing/payments` and `GET /billing/payments/:id` require only `billing.subscriptions.read`. Existing dashboard RBAC (`platformRbacMatrix.test.ts`) restricts `/subscriptions/payments` away from `platform_operator` and `support_lead` (who lack `billing.payments.manage`). Phase 87U preserves that restriction (`requiredPermissions: ['billing.subscriptions.read', 'billing.payments.manage']`) rather than silently broadening access.
  2. `dashboard/lib/iam/fixtures.ts` grants `billing.subscriptions.read` to `compliance_auditor`, whereas `backend/src/modules/rbac/role-templates.ts` does not. No role templates were modified.

---

## 6. Billing Overview Implementation

- `BillingOverviewLiveSection` on `/subscriptions` fetches live data from `GET /api/platform/v1/overview` via `useBillingOverview()`.
- Displays gross settled collections, net collections, pending payments, total invoiced, paid invoice amount, outstanding balance, overdue balance, completed refunds (plus pending refunds), credit notes total (plus remaining unapplied), projected MRR, and projected ARR per currency.
- Explicitly displays cross-currency **counts only** (currency count, invoice status counts, failed payment count, active add-on count), never combined monetary totals.
- Includes loading skeleton, explicit empty state (0 currencies), forbidden state naming `platform.overview.read`, error state with retry, backend `asOf` timestamp, last fetched timestamp, backend `disclaimer`, and single-currency horizontal comparison bars.
- Zero invented growth percentages, trends, or historical comparisons.

---

## 7. Multi-Currency Presentation Behavior

- `financialSummary.currencyBreakdown` is the sole authoritative data source.
- Each ISO-4217 currency renders in its own dedicated panel and comparison bar chart; currencies are never summed or mixed on a shared axis.
- `formatBillingAmountParts` uses `Intl.NumberFormat` with `currencyDisplay: "code"` and respects each currency's actual minor-unit digits (e.g., `JPY` 0, `NGN`/`USD`/`GBP` 2, `KWD` 3).
- Never infers currency from locale and never defaults to `NGN` or `USD`.
- `null` amounts and missing/invalid currency codes render as `—` (never `0`).
- When `isMultiCurrency` is `true` (legacy top-level scalars are `null`), displays an explicit "Multi-Currency Isolation Active" notice.
- Projected MRR/ARR carry an explicit `"Projected — Not Collected Cash"` badge, visually separated from collected cash and ledger metrics.

---

## 8. Subscription Integration

- **`/subscriptions` (`SubscriptionsHubLiveView`):** Connected to `GET /api/platform/v1/subscriptions` with search, `status` (6 canonical statuses), `billingCycle`, `planId`, `currency`, `sortBy`, `sortOrder`, and server pagination (`10`/`25`/`50`/`100`/`200`).
- **`/subscriptions/[subscriptionId]` (`SubscriptionDetailLiveView`):** Connected to `GET /api/platform/v1/subscriptions/:tenantId` with client-side UUID validation, explicit `invalid_id`, `not_found`, `forbidden`, loading, error, and retry states.
- `effectiveStatus: null` displays explicitly as **`Unconfigured`** (never `Active`).
- `profileState` distinguishes `ACTIVE_RECORD`, `STATE_ONLY`, `PROFILE_ONLY`, and `UNCONFIGURED` with explicit warning banners when incomplete.
- Omits `profile.metadata`, `updatedBy`, `createdBy`, `taxConfigId`, `correlationId`, `actorId`, and raw feature/module maps from the mapped view models.
- Zero subscription mutation controls exist in live mode.

---

## 9. Invoice Integration

- **`/subscriptions/invoices` (`InvoicesLedgerLiveView`):** Connected to `GET /api/platform/v1/billing/invoices` with search, status (all 7: `DRAFT`, `ISSUED`, `PARTIALLY_PAID`, `PAID`, `PAST_DUE`, `VOID`, `CREDITED`), `billingCycle`, `currency`, `from`/`to` date range, `sortBy`, `sortOrder`, and server pagination (`10`/`25`/`50`/`100`/`200`).
- Verified read-only detail endpoint `GET /api/platform/v1/billing/invoices/:id` is wired to a lazy on-demand `InvoiceDetailModal` displaying lifecycle dates, complete monetary breakdown, line items, linked sanitized payments (with uncertain-outcome badges), and adjustments.
- Omits line-item `metadata`, invoice `createdBy`/`discountCodeId`/`taxConfigId`, and adjustment operator UUIDs.
- No page-level cross-currency totals are computed.
- Zero invoice mutation controls exist in live mode.

---

## 10. Payment Integration

- **`/subscriptions/payments` (`PaymentsMonitoringLiveView`):** Connected to `GET /api/platform/v1/billing/payments` with search, `provider`, `status`, `outcomeClassification`, `initState`, `currency`, `from`/`to` date range, `outcomeUnknownOnly`, `staleOnly`, `hasOpenException`, `sortBy`, `sortOrder`, and server pagination (`10`/`25`/`50`/`100`).
- Detail inspection uses `GET /api/platform/v1/billing/payments/:id` inside a lazy on-demand `PaymentDetailModal`.
- `OUTCOME_UNKNOWN` and stale `INITIATING` states are always classified and rendered as **uncertain states** (`warning` badge + safe explanation banner), never as confirmed failures (`error`).
- Omits `hasActiveRecoveryLease`, `recoveryAttemptCount`, `recoveryLease*`, `rawProviderResponse`, `checkoutUrl`, `idempotencyKey`, `requestSnapshot`, raw exception `summary`, and raw audit `summary`/`actorId` from UI view models.
- Zero retry, verify, reconcile, checkout, refund, approve-refund, or reject-refund actions exist in live mode.

---

## 11. Mock Data Removed and Intentionally Retained

- **Live/production mode removal:** All 4 Phase 87U views (`/subscriptions`, `/subscriptions/[subscriptionId]`, `/subscriptions/invoices`, `/subscriptions/payments`) execute zero `usePlatformStore()` calls, import zero fixture files, and never fall back to mock records on API error. `Sidebar.tsx` suppresses the mock `trial` badge on `/subscriptions` in API mode.
- **Intentionally retained (strictly isolated / out of scope):**
  - Legacy `*MockView` components remain strictly gated behind `process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'` inside the 4 entry files to maintain backwards compatibility with existing source-inspection regression tests (`tests/p08SuperAdminCompletion.test.ts`, `tests/p010AuditRemediation.test.ts`), matching the exact Phase 87B–87E pattern.
  - Other billing pages not in Phase 87U scope remain mock-backed until later authorized phases: `/subscriptions/plans`, `/subscriptions/plans/new`, `/subscriptions/plans/[planId]`, `/subscriptions/renewals`, `/subscriptions/analytics`, `/subscriptions/discounts`, and `/organizations/[organizationId]/subscription`.
  - Unrelated dashboard chrome (`Sidebar.tsx`, `TopBar.tsx`, `AppShell.tsx` simulation banner) and non-billing mock modules remain untouched.
  - All Phase 87U test fixtures live strictly inside `dashboard/tests/billing-foundation-integration.test.ts`.

---

## 12. Confirmation That No Billing Mutation Functionality Was Added

Confirmed:
- `dashboard/lib/api/billingApi.ts` exposes `GET` calls only (zero `post`, `put`, `patch`, `delete`, or `download` calls).
- Zero mutation buttons, forms, dialogs, or endpoint references exist across `components/billing/*`, `hooks/useBillingData.ts`, `lib/billing/*`, and `lib/api/billingApi.ts` (enforced by automated static assertions in `tests/billing-foundation-integration.test.ts`).
- No payment retry, verify, reconcile, checkout, refund, adjustment, invoice creation/void, or subscription mutation actions exist in Phase 87U live views.

---

## 13. Test Commands and Exact Results

| Command | Exit Code | Result |
|---|---:|---|
| `cd dashboard && npm test` | `0` | **`744/744` PASS** (`206` suites, `0` failed, `0` cancelled, `0` skipped; includes `11/11` new tests in `tests/billing-foundation-integration.test.ts`) |

Test coverage includes API authentication/headers/paths/serialization/pagination/error normalization/401 single-flight refresh/session expiry/strict runtime `502` rejection, RBAC matrix & manage-only denial & navigation parity, ISO-4217 multi-currency formatting & overview separation & `null` honesty, `UNCONFIGURED` subscriptions & metadata stripping, invoice statuses & detail sanitization, payment `OUTCOME_UNKNOWN`/stale `INITIATING` safety & recovery-lease stripping, `renderToStaticMarkup` UI states (loading/empty/forbidden/error+retry/multi-currency), and static mutation-safety / mock-isolation assertions.

---

## 14. Typecheck, Lint, Formatting, and Production Build Results

| Command | Exit Code | Result |
|---|---:|---|
| `cd dashboard && npx tsc --noEmit` | `0` | **PASS** (`0` errors) |
| `cd dashboard && npx eslint` (18 created/modified Phase 87U files) | `0` | **PASS** (`0` errors, `0` warnings) |
| `cd dashboard && npm run lint` | `0` | **PASS** (`0` errors, `458` pre-existing warnings; `0` new warnings) |
| `cd dashboard && npx --no-install prettier --version` | N/A | **Not executed — Prettier is not installed in `dashboard/package.json`** |
| `cd dashboard && npm run build` | `0` | **PASS** (Next.js 16.4.6 production build succeeded; `/subscriptions`, `/subscriptions/[subscriptionId]` (`◐` Partial Prerender), `/subscriptions/invoices`, and `/subscriptions/payments` compiled cleanly) |

*(Note: During verification, `tests/billing-foundation-integration.test.ts` initially had 1 comment-matching assertion failure and 9 literal-type fixture errors, and `hooks/useBillingData.ts` had 1 `react-hooks/set-state-in-effect` error + 3 `useMemo` warnings; all were fixed and re-verified cleanly.)*

---

## 15. Repository Change Confirmation

- **`dashboard/`:** Modified/created only the Phase 87U files listed in Section 3.
- **`backend/`:** **Zero changes made in Phase 87U** (pre-existing Phase 87T / 87T.1 working-tree changes preserved untouched).
- **`frontend/`:** **Zero changes** (`git -C frontend status --short` is clean).

---

## 16. Remaining Limitations and Deferred Work

1. **Prettier not installed:** `dashboard/package.json` does not include Prettier; formatting verification could not be executed without adding a dependency.
2. **Live authenticated browser E2E not executed:** No running backend instance or operator session credentials were used in this phase; interactive E2E verification against live backend + PostgreSQL remains pending before release certification.
3. **Phase 87B `/` overview schema unchanged:** `platformOverviewMetricsSchema` in `dashboard/lib/api/contracts.ts` (consumed by `app/page.tsx`) was kept untouched to preserve scope isolation and existing Phase 87B tests; migrating `/` to the multi-currency `billingOverviewResponseSchema` should occur in a dedicated follow-up.
4. **`/subscriptions/payments` RBAC policy discrepancy:** Preserved the stricter `billing.subscriptions.read && billing.payments.manage` gate (backend only requires `billing.subscriptions.read`) pending explicit RBAC authorization review.
5. **Fixture vs backend role discrepancy:** `dashboard/lib/iam/fixtures.ts` includes `billing.subscriptions.read` on `compliance_auditor`, unlike `backend/src/modules/rbac/role-templates.ts`.
6. **Deferred billing pages:** Plan catalogue (`/subscriptions/plans*`), renewals (`/subscriptions/renewals`), monetization analytics (`/subscriptions/analytics`), discount policies (`/subscriptions/discounts`), organization subscription tab (`/organizations/[organizationId]/subscription`), and all billing read/monitoring pages for refunds, adjustments, credit notes, dunning, webhooks, and reconciliation remain outside Phase 87U.

---

## 17. Phase Boundary Statement

**Phase 87V and Phase 87W have NOT been started.** No payment monitoring actions, operational recovery workflows, refund/adjustment approvals, or remaining billing module integrations were implemented. Awaiting explicit review and authorization before proceeding.
