# Phase 87V — Completion Report

**Project:** Joey SaaS School Management System  
**Phase:** 87V — Super Admin Payment Monitoring and Operational Visibility  
**Mode:** Strictly Super Admin Dashboard (`dashboard/`) only  
**Baseline:** Post-Phase 87U dashboard and post-Phase 87T.1 backend  
**Date:** 2026-12-27  
**Final Status:** **`PHASE_87V_COMPLETE_WITH_DOCUMENTED_LIMITATIONS`**

---

## 1. Initial Git Baseline and Working-Tree State

`/Users/mac/Documents/projects/react/sms` is not a Git repository; `backend/`, `dashboard/`, and `frontend/` are independent Git repositories.

- **`backend/`:** branch `main`, HEAD `9449e182d9bb0ca36f5954ab681689ad7572e836`
  - Pre-existing unstaged Phase 87T / 87T.1 files (preserved untouched):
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
- **`dashboard/`:** branch `main`, HEAD `04886e84484126e03d9a06fdb4630ed2a7287e5b`
  - Pre-existing unstaged Phase 87U files (preserved and extended where needed):
    - `M app/subscriptions/[subscriptionId]/SubscriptionDetailClient.tsx`
    - `M app/subscriptions/invoices/page.tsx`
    - `M app/subscriptions/page.tsx`
    - `M app/subscriptions/payments/page.tsx`
    - `M components/layout/Sidebar.tsx`
    - `M lib/api/queryUtils.ts`
    - `M lib/iam/rbac.ts`
  - Pre-existing untracked Phase 87U files (preserved and extended where needed):
    - `?? components/billing/`
    - `?? docs/PHASE_87U_COMPLETION_REPORT.md`
    - `?? hooks/useBillingData.ts`
    - `?? lib/api/billingApi.ts`
    - `?? lib/api/billingContracts.ts`
    - `?? lib/billing/`
    - `?? tests/billing-foundation-integration.test.ts`
- **`frontend/`:** branch `main`, HEAD `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` — clean (`0` modified, `0` untracked).

No destructive Git operations were performed.

---

## 2. Dashboard and Backend Contract Audit Findings

### Dashboard groundwork audited and reused
- Reused existing Phase 87U foundation: `billingApi`, `billingContracts`, `billingMapper`, `billingPermissions`, `useBillingData`, `BillingShared`, `PaymentsMonitoringLiveView`, `platformApiClient`, `usePlatformAuth`, `SubscriptionNavTabs`, `DataTable`, `SearchFilterBar`, `Modal`, `AlertBanner`, `Badge`, `EmptyState`, and `CardSkeleton`/`TableSkeleton`.
- Existing `/exceptions` page (`components/operations/ExceptionsWorkspace.tsx`) is a legacy P0-6 mock workspace with mutation controls; it was left untouched, and a dedicated read-only `/subscriptions/exceptions` route was added for billing operational exceptions.
- Existing `tests/navigation.test.ts` tests a static list of 28 routes and was unaffected; `tests/platformRbacMatrix.test.ts` walks `app/` dynamically and validates every non-auth route has a policy in `PLATFORM_ROUTE_POLICIES`.

### Verified backend contracts (`platform.routes.ts`, `platform.schemas.ts`, `platform-billing-reads.ts`, `platform-payment-monitoring.ts`, `platform-plans-billing.repository.ts`, `platform-provisioning-approvals-exceptions.repository.ts`, `openapi.json`)

| Endpoint | Method | OpenAPI `operationId` | Backend Permission | Max `limit` | Key Contract Notes |
|---|---|---|---|---:|---|
| `/api/platform/v1/billing/payments` | `GET` | `platformListPayments` | `billing.subscriptions.read` | `100` | `{ items, meta }`; omits `checkoutUrl`; strict allowlist via `toSanitizedPaymentDto`; `lifecycleSummary.hasCheckoutUrl` boolean only. |
| `/api/platform/v1/billing/payments/:id` | `GET` | `platformGetPaymentById` | `billing.subscriptions.read` | N/A | Bounded `relatedExceptions` (max 20) and `auditHistory` (max 50) with `truncated` flags. Omits `checkoutUrl`, `idempotencyKey`, `rawProviderResponse`, `requestSnapshot`, recovery lease IDs/tokens. |
| `/api/platform/v1/billing/refunds` | `GET` | `platformListRefunds` | `billing.subscriptions.read` | `100` | Returns `{ items, meta }`; statuses `PENDING_APPROVAL`, `APPROVED`, `PROCESSING`, `COMPLETED`, `FAILED`, `REJECTED`. Includes `payment.provider`, `approvalSummary.requestedBy`/`approvedBy`. |
| `/api/platform/v1/billing/adjustments` | `GET` | `platformListBillingAdjustments` | `billing.subscriptions.read` | `100` | Returns `{ items, meta }`; types `CREDIT`, `DEBIT`, `DISCOUNT`, `WRITE_OFF`, `WAIVER`; statuses `PENDING_APPROVAL`, `APPLIED`, `REJECTED`. |
| `/api/platform/v1/billing/credit-notes` | `GET` | `platformListCreditNotes` | `billing.subscriptions.read` | `100` | Returns `{ items, meta }`; statuses `DRAFT`, `ISSUED`, `APPLIED`, `VOID`. No expiration date column (`expiresAt`) exists on `platform_credit_notes`. |
| `/api/platform/v1/billing/dunning` | `GET` | `platformListDunningAttempts` | `billing.subscriptions.read` | `100` | Returns `{ items, meta }`; statuses `SCHEDULED`, `SENT`, `RETRYING`, `RECOVERED`, `EXHAUSTED`, `CANCELLED`. Includes `lastAttemptAt`, `nextScheduledAttemptAt`, `outcomeClassification`, `invoice.totalMinor`/`balanceDueMinor`. Gateway `provider` is **not** returned. |
| `/api/platform/v1/billing/webhooks` | `GET` | `platformListBillingWebhookEvents` | `billing.subscriptions.read` | `100` | Explicit column projection excluding `payload` and `payloadHash`. Supports `provider`, `processingStatus`, `eventType`, `signatureValid`, `eventId`, `providerReference`, `search`, `from`, `to`, `sortBy`, `sortOrder`. Does **not** expose `retryCount` or `duplicate` columns/filters. |
| `/api/platform/v1/billing/reconciliation` | `GET` | `platformGetBillingReconciliation` | `billing.subscriptions.read` | `100` | Snapshot (`asOf`) with `byCurrency`, `byCurrencyAndProvider`, `unknownReferenceWebhooksByProvider`, non-monetary counts, nullable multi-currency top-level scalars, and separately paginated `webhookEvents`. Supports `currency`, `provider`, `page`, `limit` only (no date-range filter). |
| `/api/platform/v1/exceptions` | `GET` | `platformListExceptions` | `operations.exceptions.read` | `200` | Returns `{ items, meta }`; accepts single `category` string (exact uppercase match), `exceptionCode`, `severity`, `status`, `tenantId`, `sourceResourceType`, `sourceResourceId`, `search`, `from`, `to`, `sortBy`, `sortOrder`. Known billing categories written by backend: `BILLING_ANOMALY`, `SAAS_BILLING_DUNNING`. Known codes: `SAAS_CHECKOUT_OUTCOME_UNKNOWN`, `SAAS_REFUND_OUTCOME_UNKNOWN`, `SAAS_PAYMENT_FAILED`, `SAAS_WEBHOOK_UNKNOWN_REFERENCE`. |

---

## 3. Resolution / Carry-Forward Disposition for All Phase 87U Issues

### A. Payment `checkoutUrl` discrepancy — **RESOLVED**
- Post-Phase 87T.1 backend uses **two separate payment DTOs**:
  - `toPublicGatewayPaymentDto` (`platform-payment-monitoring.ts`) — used by **mutation** endpoints (`POST /billing/payments/checkout`, `POST /billing/payments/:id/verify`, `POST /billing/payments/:id/reconcile`) — returns 19 allowlisted keys **including `checkoutUrl`**.
  - `toSanitizedPaymentDto` (`platform-payment-monitoring.ts`) — used by **read** endpoints (`GET /billing/payments`, `GET /billing/payments/:id`, embedded invoice payments) — **omits `checkoutUrl`** and exposes only `lifecycleSummary.hasCheckoutUrl: boolean`.
- Dashboard enforces `.strict()` on `billingSanitizedPaymentDtoSchema` without `checkoutUrl`, rejecting any unexpected `checkoutUrl` on reads with `502 INVALID_RESPONSE`, and never renders checkout URLs as actions or links.

### B. Payment RBAC discrepancy — **PRESERVED FAIL-CLOSED & DOCUMENTED**
- Backend `GET /api/platform/v1/billing/payments` and `GET /api/platform/v1/billing/payments/:id` require only `billing.subscriptions.read`.
- Dashboard preserves Phase 87U's stricter gate on `/subscriptions/payments` (`requiredPermissions: ['billing.subscriptions.read', 'billing.payments.manage']`) to avoid silently broadening access and to remain consistent with `tests/platformRbacMatrix.test.ts`.
- **Impact:** Operators holding `billing.subscriptions.read` without `billing.payments.manage` (`platform_operator`, `support_lead`, `readonly_auditor`, and `compliance_auditor` in fixture mode) cannot open `/subscriptions/payments` in the dashboard even though the backend API would authorize them.
- **Additional Phase 87V observation:** The 6 new backend read endpoints (`/billing/webhooks`, `/billing/reconciliation`, `/billing/refunds`, `/billing/adjustments`, `/billing/credit-notes`, `/billing/dunning`) also share `billing.subscriptions.read`. Dashboard route policies match the verified backend permission (`billing.subscriptions.read` on those 6 routes, `operations.exceptions.read` on `/subscriptions/exceptions`). Consider splitting fine-grained read permissions (e.g., `billing.webhooks.read`, `billing.reconciliation.read`, `billing.refunds.read`) in a future backend RBAC review.

### C. Compliance auditor fixture mismatch — **DOCUMENTED (not modified)**
- `dashboard/lib/iam/fixtures.ts` grants `billing.subscriptions.read` to `compliance_auditor`, whereas `backend/src/modules/rbac/role-templates.ts` omits all `billing.*` permissions from `compliance_auditor`.
- Additional fixture drift observed: `fixtures.ts` contains 7 roles (omitting backend's `platform_owner`, `operations_manager`, `technical_operator`), lacks `billing.refunds.manage` / `billing.refunds.approve`, and grants `operations.exceptions.read` to `platform_operator`, `support_lead`, and `billing_admin` (whereas backend assigns it to `operations_manager` via inheritance, `compliance_auditor`, `technical_operator`, `readonly_auditor` via `READONLY_PLATFORM_KEYS`, `super_admin`, and `platform_owner`).
- Neither backend role templates nor `fixtures.ts` were altered because backend authorization is authoritative at runtime and altering `fixtures.ts` would exceed Phase 87V scope and alter existing RBAC fixture tests.

### D. Root overview schema — **CARRIED FORWARD (unchanged)**
- `dashboard/app/page.tsx` and `platformOverviewMetricsSchema` in `dashboard/lib/api/contracts.ts` were not modified in Phase 87V and remain a separately scoped follow-up.

---

## 4. Exact Files Changed (`dashboard/` only)

### Created files

| File | Purpose |
|---|---|
| [billingOperationsMapper.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingOperationsMapper.ts) | Pure, strictly allowlisted read-only mappers, status classifiers, token validators, webhook duplicate-status omission handler, Paystack/Flutterwave refund warning, reconciliation disclaimer, and exception context tag allowlister. |
| [BillingOperationsShared.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingOperationsShared.tsx) | Shared operational UI components (`BillingCountStatCard`, `BillingReconciliationDisclaimer`, `BillingUncertainWarning`, `BillingDetailRow`, `BillingStatusBreakdownChips`). |
| [BillingWebhooksLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingWebhooksLiveView.tsx) | Live read-only billing webhook monitoring table, supported backend filters, and sanitized detail modal. |
| [BillingReconciliationLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingReconciliationLiveView.tsx) | Multi-currency isolated reconciliation summary cards, `(currency, provider)` breakdown table, unknown-reference webhook counts, internal settlement disclaimer, and independently paginated webhook log. |
| [BillingRefundsLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingRefundsLiveView.tsx) | Read-only refund monitoring view treating `PROCESSING` as unresolved with explicit Paystack/Flutterwave manual provider verification warnings and zero mutation actions. |
| [BillingAdjustmentsLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingAdjustmentsLiveView.tsx) | Read-only adjustment ledger view and sanitized detail modal with zero mutation actions. |
| [BillingCreditNotesLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingCreditNotesLiveView.tsx) | Read-only credit notes ledger displaying issued/applied/remaining amounts strictly per currency without expiration fabrication or mutation actions. |
| [BillingDunningLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingDunningLiveView.tsx) | Read-only dunning attempt monitoring view distinguishing all 6 backend statuses without inferring schedules or exposing mutation controls. |
| [BillingExceptionsLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingExceptionsLiveView.tsx) | Read-only billing operational exceptions view over `GET /api/platform/v1/exceptions` with URL filter seeding, single-category selector, allowlisted diagnostic tags only, and zero mutation controls. |
| [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/webhooks/page.tsx) | Pure live route wrapper for `/subscriptions/webhooks`. |
| [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/reconciliation/page.tsx) | Pure live route wrapper for `/subscriptions/reconciliation`. |
| [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/refunds/page.tsx) | Pure live route wrapper for `/subscriptions/refunds`. |
| [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/adjustments/page.tsx) | Pure live route wrapper for `/subscriptions/adjustments`. |
| [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/credit-notes/page.tsx) | Pure live route wrapper for `/subscriptions/credit-notes`. |
| [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/dunning/page.tsx) | Pure live route wrapper for `/subscriptions/dunning`. |
| [page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/exceptions/page.tsx) | Pure live route wrapper for `/subscriptions/exceptions` (wrapped in `<Suspense>` for `useSearchParams`). |
| [billing-operations-monitoring.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/billing-operations-monitoring.test.ts) | 12 comprehensive Phase 87V tests covering contracts, payments, webhooks, reconciliation, refunds, adjustments, credit notes, dunning, exceptions, RBAC, rendering, mock isolation, and mutation safety. |
| [PHASE_87V_COMPLETION_REPORT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_87V_COMPLETION_REPORT.md) | This completion report. |

### Modified files

| File | Purpose |
|---|---|
| [queryUtils.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/queryUtils.ts) | Added `platformQueryKeys.billing.{refunds,adjustments,creditNotes,dunning,webhooks,reconciliation,exceptions}`. |
| [billingContracts.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/billingContracts.ts) | Added verified enums, regex constants, and strict Zod v4 response/query schemas (zero `.passthrough()`, zero `any`) for all 7 Phase 87V read endpoints. |
| [billingApi.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/billingApi.ts) | Added 7 `GET`-only methods (`listRefunds`, `listAdjustments`, `listCreditNotes`, `listDunning`, `listWebhooks`, `getReconciliation`, `listExceptions`) reusing `platformApiClient`. |
| [billingPermissions.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingPermissions.ts) | Added exact permission constants and fail-closed helper functions for all 7 new monitoring resources while preserving `/subscriptions/payments` strict gating. |
| [billingMapper.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingMapper.ts) | Added defensive `PROCESSING`/`INITIATING`/unknown-status fallback handling in `classifyPaymentDisplayState` and count-only `summarizePaymentsPageCounts`. |
| [useBillingData.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/hooks/useBillingData.ts) | Added `useScopedBillingList` helper and 7 permission-gated, `scopeKey`-isolated, `AbortController`-safe read-only hooks (`useBillingWebhooks`, `useBillingReconciliation`, `useBillingRefunds`, `useBillingAdjustments`, `useBillingCreditNotes`, `useBillingDunning`, `useBillingExceptions`). |
| [PaymentsMonitoringLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/PaymentsMonitoringLiveView.tsx) | Enhanced with backend reconciliation count cards, currency-isolated backend payment breakdown, disclaimer, page-scoped count chips, verification/reconciliation table columns, expanded investigation modal details, and safe read-only link to related `/subscriptions/exceptions`. |
| [rbac.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/iam/rbac.ts) | Registered route policies for all 7 new `/subscriptions/*` routes while preserving existing policies. |
| [SubscriptionNavTabs.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/monetization/SubscriptionNavTabs.tsx) | Added permission-filtered tabs for Webhooks, Reconciliation, Refunds, Adjustments, Credit Notes, Dunning, and Billing Exceptions. |
| [Sidebar.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/layout/Sidebar.tsx) | Added matching links under `Subscriptions & Billing` (filtered via `getAccessiblePlatformNavigation`). |
| [TopBar.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/layout/TopBar.tsx) | Added readable breadcrumb labels for the 7 new monitoring routes (including contextual `Billing Exceptions` for `/subscriptions/exceptions`). |

---

## 5. Payment Operations Enhancements (`/subscriptions/payments`)

- Extended existing `PaymentsMonitoringLiveView.tsx` (zero duplicated payment list/detail code).
- Displays `meta.total` (total payments matching active filters), plus authoritative backend operational counts sourced from `GET /api/platform/v1/billing/reconciliation` scoped to active `provider` and `currency`: Failed, Pending, Initiating, Outcome Unknown, and Stale Initiating counts.
- Displays backend currency-specific payment totals (`Settled (DB)`, `Unmatched`, `Failed`) strictly separated per ISO-4217 currency with the internal settlement disclaimer; degrades gracefully if reconciliation summary fails independently so payment records remain usable.
- Displays page-scoped count breakdown chips (`By Status`, `By Provider`) explicitly labeled as counts only — never sums filtered-page monetary amounts or mixes currencies.
- Shows `verifiedAt`, `reconciledAt`, `verifiedByWebhook`, `openExceptionCount`, and `OUTCOME_UNKNOWN`/stale `INITIATING` warnings directly in rows.
- Defensive `classifyPaymentDisplayState` displays `OUTCOME_UNKNOWN`, stale `INITIATING`, `PROCESSING`, and unrecognized future statuses safely without presenting them as confirmed failures.
- Enhanced `PaymentDetailModal` exposes payment ID, tenant identity link, invoice breakdown (`total`, `paid`, `refunded`, `creditApplied`, `balanceDue`, dates), lifecycle summary (`initState`, `isStale`, `attemptCount`, `lastAttemptAt`, `lastErrorKind`, `lastErrorCode`), verification/reconciliation timestamps, bounded related exceptions, safe read-only link to `/subscriptions/exceptions?sourceResourceType=platform_payment&sourceResourceId=<id>`, and sanitized audit history (`action`, `outcome`, `actorType`, `occurredAt`) while omitting `idempotencyKey`, `checkoutRequestHash`, `gatewayIdempotencyKeyHash`, `requestSnapshot`, `rawProviderResponse`, signing headers, recovery lease tokens/flags, `actorId`, raw `summary` objects, and `checkoutUrl`.

---

## 6. Webhook Monitoring Implementation (`/subscriptions/webhooks`)

- Connected `GET /api/platform/v1/billing/webhooks` via `billingApi.listWebhooks` and `useBillingWebhooks`.
- Displays event ID, provider, `externalEventId`, `eventType`, `processingStatus`, `processingOutcome`, `signatureValid`, safe error classification, safe single-line/stack-stripped diagnostic message, `receivedAt`, `processedAt`, and associated payment reference/amount.
- Filters strictly match backend support: `provider`, `processingStatus`, `eventType`, `signatureValid` (`true`/`false`), `from`/`to` date range, `search`, `sortBy`, `sortOrder`, and server-side pagination (`10`/`25`/`50`/`100`).
- Explicitly handles missing `processingStatus` (including duplicate webhook responses where `processingStatus` may be omitted on the public ingestion endpoint) as non-failure (`Duplicate (Status Omitted)` / `Status Unavailable`).
- Transparently documents that `retryCount` and `duplicate` columns/filters are not exposed by `platform_billing_webhook_events` and does not fabricate or derive them from payloads.
- Strict Zod schema rejects `payload`, `payloadHash`, signing headers, and unexpected keys with `502 INVALID_RESPONSE`.

---

## 7. Reconciliation Monitoring Implementation (`/subscriptions/reconciliation`)

- Connected `GET /api/platform/v1/billing/reconciliation` via `billingApi.getReconciliation` and `useBillingReconciliation`.
- Displays `asOf` snapshot timestamp (noting the endpoint has no period/date-range filter), currency filter, and provider filter.
- Renders dedicated ISO-4217 currency cards separating `settledPaymentsTotal`, `matchedPaymentsTotal`, `unmatchedPaymentsTotal`, `failedPaymentsTotal`, `invoicePaidSum`, `invoiceRefundedSum`, `outstandingInvoiceTotal`, `completedRefunds`, `pendingRefunds`, `netCollectedCash`, `discrepancy`, `refundDiscrepancy`, and currency-specific counts.
- Renders `(currency, provider)` breakdown table and `unknownReferenceWebhooksByProvider` counts.
- Preserves backend multi-currency isolation (`null` top-level scalars when multiple currencies exist; unavailable amounts render `—`, never `0`).
- Prominently displays the internal-derived settlement disclaimer clarifying totals are not independent provider settlement confirmations.
- Keeps `webhookEvents` pagination explicitly independent of summary totals.
- Strictly informational with zero execution, matching, settlement, or correction actions.

---

## 8. Refund and Adjustment Visibility

- **Refunds (`/subscriptions/refunds`):** Connected `GET /api/platform/v1/billing/refunds` with provider, status, currency, date-range, search, sort, and pagination (`max 100`). Displays refund ID, tenant, payment/invoice associations, provider, currency-isolated amount, status, requester/approver refs, timestamps, reason, and safe failure/diagnostic note. Treats `PROCESSING` as an unresolved operational warning state and displays an explicit Paystack/Flutterwave manual provider verification warning when applicable.
- **Adjustments (`/subscriptions/adjustments`):** Connected `GET /api/platform/v1/billing/adjustments` with type, status, currency, date-range, search, sort, and pagination (`max 100`). Displays adjustment ID, tenant, invoice, type, currency-isolated amount, status, requester, decision actor, creation/applied/updated timestamps, and safe reason.
- Zero request, approve, reject, cancel, or retry controls or API methods.

---

## 9. Credit-Note and Dunning Visibility

- **Credit Notes (`/subscriptions/credit-notes`):** Connected `GET /api/platform/v1/billing/credit-notes` with status, currency, date-range, search, sort, and pagination (`max 100`). Displays credit note number/ID, tenant, invoice association, status, related invoice adjustments count, issued amount, applied amount (computed strictly within a single currency when valid; otherwise `—`), remaining balance, and issued date. Explicitly labels expiration date as `"Not provided"` because `platform_credit_notes` has no expiration column.
- **Dunning (`/subscriptions/dunning`):** Connected `GET /api/platform/v1/billing/dunning` with status, channel, date-range, search, sort, and pagination (`max 100`). Distinguishes `SCHEDULED`, `SENT`, `RETRYING`, `RECOVERED`, `EXHAUSTED`, `CANCELLED` (and unknown future states safely), displays attempt number, channel, `lastAttemptAt`, `nextScheduledAttemptAt`, invoice balance due/total, and safe outcome note. Explicitly notes that gateway `provider` is not returned and never infers retry schedules.
- Zero create, apply, edit, cancel, retry, pause, resume, or manual collection controls.

---

## 10. Operational Exception Integration (`/subscriptions/exceptions`)

- Connected `GET /api/platform/v1/exceptions` via `billingApi.listExceptions` and `useBillingExceptions` (max page size `200`).
- Supports `category` (single-value filter per backend contract; defaults to `BILLING_ANOMALY`, selectable with `SAAS_BILLING_DUNNING`, `PROVISIONING_FAILURE`, or `All Categories`), `severity`, `status`, `exceptionCode`, `tenantId`, `sourceResourceType`, `sourceResourceId`, `search`, `from`/`to` date range, `sortBy`, `sortOrder`, and server-side pagination.
- Supports URL query seeding for safe drill-down from `PaymentDetailModal`.
- Never displays raw `context` JSON — extracts only strictly allowlisted scalar tags (`provider`, `errorKind`, `failureCode`, `eventStatus`, `attemptCount`, `recoveryAttemptCount`) plus safe summary text.
- Zero acknowledge, assign, escalate, resolve, dismiss, or retry controls.

---

## 11. RBAC and Navigation Changes

- Registered all 7 new routes in `dashboard/lib/iam/rbac.ts`, `SubscriptionNavTabs.tsx`, `Sidebar.tsx`, and `TopBar.tsx` breadcrumbs:
  - `/subscriptions/webhooks` → `anyPermissions: ['billing.subscriptions.read']`
  - `/subscriptions/reconciliation` → `anyPermissions: ['billing.subscriptions.read']`
  - `/subscriptions/refunds` → `anyPermissions: ['billing.subscriptions.read']`
  - `/subscriptions/adjustments` → `anyPermissions: ['billing.subscriptions.read']`
  - `/subscriptions/credit-notes` → `anyPermissions: ['billing.subscriptions.read']`
  - `/subscriptions/dunning` → `anyPermissions: ['billing.subscriptions.read']`
  - `/subscriptions/exceptions` → `anyPermissions: ['operations.exceptions.read']`
- Preserved fail-closed stricter gate on `/subscriptions/payments`: `requiredPermissions: ['billing.subscriptions.read', 'billing.payments.manage']`.
- All hooks independently check exact permission helpers and never treat `*.manage` or `*.approve` permissions as substitutes for read permissions.

---

## 12. Mock Data Removed and Mock Data Retained

- **Zero mock data in Phase 87V views:** All 7 new `/subscriptions/*` routes and the enhanced `PaymentsMonitoringLiveView` render live API views exclusively with zero `usePlatformStore()` calls, zero fixture imports, and zero mock error fallbacks.
- **Retained out-of-scope / legacy:**
  - Existing Phase 87U non-production `*MockView` guards inside `app/subscriptions/{page,invoices,payments,[subscriptionId]}` remain intact (live mode forced unconditionally in production and API mode).
  - Existing `/exceptions` (`components/operations/ExceptionsWorkspace.tsx`), `/subscriptions/plans*`, `/subscriptions/renewals`, `/subscriptions/analytics`, `/subscriptions/discounts`, `/organizations/[organizationId]/subscription`, and unrelated dashboard modules remain untouched.
  - All Phase 87V test fixtures live strictly inside `dashboard/tests/billing-operations-monitoring.test.ts`.

---

## 13. Confirmation That No Financial Mutation Functionality Was Introduced

Confirmed:
- `dashboard/lib/api/billingApi.ts` exposes strictly read-only `GET` calls (zero `post`, `put`, `patch`, `delete`, or `download` calls).
- Zero payment retries, verification calls, reconciliation execution, refund/adjustment approvals or rejections, credit-note mutations, dunning execution controls, or exception resolution actions exist in any Phase 87V file.
- Automated static assertions in `tests/billing-operations-monitoring.test.ts` verify absence of mutation methods, mutation button labels, native dialogs, `Math.random`, `.passthrough()`, `any`, and mock imports across all 22 Phase 87V source files.

---

## 14. Test Commands and Exact Results

| Command | Exit Code | Result |
|---|---:|---|
| `cd dashboard && npm test` | `0` | **`756/756` PASS** (`213` suites, `0` failed, `0` cancelled, `0` skipped; includes `12/12` new tests in `tests/billing-operations-monitoring.test.ts`) |

*(Note: The first run failed due to `platformApiClient.setAuthHandlers` not matching `configureAuthHandlers` and 3 minor assertion expectations — `422` validation status via `isValidationError()` and `Intl.NumberFormat` `\u00A0` non-breaking space; all were corrected and re-verified cleanly.)*

---

## 15. Typecheck, Lint, Formatting, and Production Build Results

| Command | Exit Code | Result |
|---|---:|---|
| `cd dashboard && npx tsc --noEmit` | `0` | **PASS** (`0` errors) |
| `cd dashboard && npx eslint` (27 Phase 87V touched/created files) | `0` | **PASS** (`0` errors, `1` pre-existing warning on `Sidebar.tsx:303` `react-hooks/exhaustive-deps`) |
| `cd dashboard && npm run lint` | `0` | **PASS** (`0` errors, `458` pre-existing warnings; `0` new warnings compared to Phase 87U baseline) |
| `cd dashboard && npx --no-install prettier --version` | N/A | **Not executed — Prettier is not installed in `dashboard/package.json`** |
| `cd dashboard && npm run build` | `0` | **PASS** (Next.js 16.4.6 Turbopack; `105/105` static pages generated; compiled in `2.8s`, TypeScript finished in `12.3s`; all 8 Phase 87V routes compiled cleanly) |

---

## 16. Repository Change Confirmation

- **`dashboard/`:** Modified/created only the Phase 87V files listed in Section 4 (on top of pre-existing Phase 87U files preserved untouched except where extended).
- **`backend/`:** **Zero changes made in Phase 87V** (pre-existing Phase 87T / 87T.1 working tree unchanged).
- **`frontend/`:** **Zero changes** (`git -C frontend status --short` is clean).

---

## 17. Remaining Limitations and Risks

1. **Webhook fields not exposed by backend:** `platform_billing_webhook_events` / `GET /api/platform/v1/billing/webhooks` do not expose `retryCount` or `duplicate` columns or filters.
2. **Reconciliation period filter unavailable:** `GET /api/platform/v1/billing/reconciliation` returns a point-in-time `asOf` snapshot without `from`/`to` date-range parameters.
3. **Credit-note expiration unavailable:** `platform_credit_notes` does not carry an expiration date field.
4. **Dunning gateway provider unavailable:** `GET /api/platform/v1/billing/dunning` does not include payment gateway `provider`.
5. **Single-category exception filtering:** `GET /api/platform/v1/exceptions` accepts only one `category` value per request; operators switch between `BILLING_ANOMALY`, `SAAS_BILLING_DUNNING`, or `All Categories`.
6. **Shared `billing.subscriptions.read` permission scope:** Backend exposes payments, webhooks, reconciliation, refunds, adjustments, credit notes, and dunning under `billing.subscriptions.read`; dashboard preserves the stricter `billing.payments.manage` extra gate on `/subscriptions/payments` pending explicit authorization policy review.
7. **Compliance auditor / RBAC fixture drift:** Documented in Section 3C; backend templates and `fixtures.ts` remain untouched.
8. **Root overview schema:** Multi-currency migration for `/` (`app/page.tsx`) remains carried forward.
9. **Prettier not installed** and **live authenticated browser E2E against a running backend + PostgreSQL** was not executed in this phase.

---

## 18. Phase Boundary Statement

**Phase 87W and Phase 87X have NOT been started.** No payment retries/verifications, reconciliation executions, refund/adjustment approvals, dunning executions, credit-note mutations, exception resolutions, or remaining billing analytics/plan/discount integrations were implemented. Awaiting explicit review and authorization before proceeding.
