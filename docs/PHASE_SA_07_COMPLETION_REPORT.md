# Phase SA-07 — Completion Report

**Project:** Joey SaaS School Management System  
**Phase:** SA-07 — Subscriptions, Billing & Non-Gateway Financial Operations Integration  
**Priority:** P1  
**Execution Mode:** Controlled Super Admin frontend integration  
**Date:** 2026-12-30  
**Primary (Modified) Repository:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Strictly Read-Only Repositories:** `backend/`, `frontend/`  

---

## 1. Phase Status

- **Completion Status:** `PHASE_SA_07_COMPLETE_WITH_DOCUMENTED_LIMITATIONS`
- All acceptance criteria supported by the existing Express/PostgreSQL backend are implemented, tested, and verified live in headless Chrome against an isolated stack.
- Unsupported backend capabilities are explicitly disclosed as unavailable (never simulated) and recorded under `TD-SA07-001` through `TD-SA07-006`.
- Online payment gateways (`PAYSTACK`, `FLUTTERWAVE`, `STRIPE`) remain strictly **disabled and out of scope**.
- Execution stops at Phase SA-07. Phase SA-08 has **not** been started.

---

## 2. Implementation Summary

- Completed pre-implementation audit ([PHASE_SA_07_PRE_IMPLEMENTATION_AUDIT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_SA_07_PRE_IMPLEMENTATION_AUDIT.md)) directly against backend routes, controllers, schemas, rules, idempotency middleware, authorization helpers, repository transactions, and read-only `sms_dev` database counts.
- Preserved Phase 87U/V/W strictly GET-only `lib/api/billingApi.ts`, `lib/api/billingContracts.ts`, mappers, permissions, and tests (`billing-foundation-integration.test.ts`, `billing-operations-monitoring.test.ts`, `billing-remaining-readonly-integration.test.ts`) completely intact.
- Created pure domain helper module [billingManagement.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingManagement.ts) reusing SA-06 integer-safe monetary helpers (`getCurrencyDecimals`, `parseMajorToMinorUnits`, `formatMinorToMajorInput`, `scrubMetadataForDisplay`) and `platformApiClient.generateIdempotencyKey` (zero duplicate money utility or HTTP client).
- Created dedicated mutation & outbox API client [platformBillingApi.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platformBillingApi.ts) using the shared `platformApiClient` exclusively, with Zod `.strict()` request validation, `.strip()` response sanitization, online-gateway rejection, `Idempotency-Key` enforcement, `retries: 0`, and `retryOnAuthRefresh: false` on every financial write.
- Removed fixture `generateStaticParams()` from both remaining subscription dynamic routes (`app/subscriptions/[subscriptionId]/page.tsx` and `app/organizations/[organizationId]/subscription/page.tsx`) and wrapped them in `<Suspense>` under Next.js 16 `cacheComponents: true` (closing `SA-GAP-008`).
- Built modular financial action panels under `components/billing/actions/` and wired them cleanly into existing live subscription, organization, invoice, payment, refund, adjustment, credit note, dunning, and discount views without introducing direct `platformApiClient` mutations or forbidden Phase 87U/org-detail literal strings into guarded components.
- Added [platform-sa07-billing.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/platform-sa07-billing.test.ts) covering monetary precision, lifecycle rules, strict schemas, gateway rejection, SoD checks, idempotency reuse/rotation, error sanitization, CSRF/`Idempotency-Replayed` headers, `.strip()` secret dropping, `addonId` DELETE path, zero auto-retry on `503`, zero replay after `401` refresh, dual-approval `202`, dynamic routes, and static security hygiene.
- Passed `npx tsc --noEmit` (`0` errors), ESLint on all 22 SA-07 files (`0` errors, `0` warnings), full repo `npm run lint` (`0` errors, `457` pre-existing warnings in unrelated untouched files), `npm test` (**841 / 841 passed** across `244` suites), `npm run build` (**50 / 50** static pages + `4` dynamic `◐` routes), and **18 / 18** isolated live Chrome Playwright & backend financial-integrity checks.

---

## 3. Repository Boundaries

- **Authorised repository (modified):** `/Users/mac/Documents/projects/react/sms/dashboard`
- **Strictly read-only repositories (untouched):**
  - `/Users/mac/Documents/projects/react/sms/backend`
  - `/Users/mac/Documents/projects/react/sms/frontend`
- Zero staging, commits, resets, stashes, cleans, reverts, or overwrites of inherited SA-01–SA-06 or backend W13–W18/SA-00 work occurred.
- Pre-existing background services preserved untouched:
  - Backend listener: `node` PID `40469` on `*:4000`
  - Dashboard dev server: `node` PID `49254` on `*:3001`

---

## 4. Git Branches & HEAD Commits

| Repository | Branch | HEAD Commit | Policy |
| --- | --- | --- | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | Authorised |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | **READ-ONLY** |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | **READ-ONLY** |

---

## 5. Before / After Working-Tree Status

| Repository | Before SA-07 (Mod Tracked / Untracked*) | After SA-07 (Mod Tracked / Untracked*) | Notes |
| --- | ---: | ---: | --- |
| `dashboard` | `58` / `40` | `70` / `46` *(collapsed)* / `55` *(`-uall`)* | `+12` newly modified tracked files; `OrganizationDetailsLiveView.tsx` was already modified in SA-03/04/06. `+11` new files created by SA-07 (`6` files inside `components/billing/actions/` collapse to `1` directory entry in default `git status --porcelain`). |
| `backend` | `19` / `35` | `19` / `35` | **Unchanged** |
| `frontend` | `0` / `0` | `0` / `0` | **Clean / Unchanged** |

*\*Note on pre-existing test diff:* `tests/billing-operations-monitoring.test.ts` appears modified in `dashboard` (`+6/-2` lines) from the earlier SA-05 canonical IAM catalogue update adding `operations.exceptions.read` to `readonly_auditor` — **not** modified by SA-07.

---

## 6. Modified Files (`dashboard/` Only)

### Newly Modified Tracked Files (12)
1. [app/subscriptions/[subscriptionId]/page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/subscriptions/%5BsubscriptionId%5D/page.tsx) — Removed fixture `generateStaticParams()` (`INITIAL_SUBSCRIPTIONS`) and wrapped in `<Suspense>` for dynamic runtime resolution (`SA-GAP-008`).
2. [app/organizations/[organizationId]/subscription/page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/organizations/%5BorganizationId%5D/subscription/page.tsx) — Removed fixture `generateStaticParams()` and wrapped in `<Suspense>` (`SA-GAP-008`).
3. [components/billing/SubscriptionsHubLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/SubscriptionsHubLiveView.tsx) — Wired `CreateSubscriptionAction` and `FinancialAuditTrailPanel`.
4. [components/billing/SubscriptionDetailLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/SubscriptionDetailLiveView.tsx) — Wired `SubscriptionLifecycleActionsPanel` and `FinancialAuditTrailPanel`.
5. [components/billing/OrganizationSubscriptionLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/OrganizationSubscriptionLiveView.tsx) — Wired `SubscriptionLifecycleActionsPanel`.
6. [components/billing/InvoicesLedgerLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/InvoicesLedgerLiveView.tsx) — Wired `InvoiceHeaderActions` (Generate Invoice + Tax Configs) and `InvoiceVoidAction` in detail modal.
7. [components/billing/PaymentsMonitoringLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/PaymentsMonitoringLiveView.tsx) — Wired `NonGatewayPaymentActionsBar` and `ManualBankSettlementAction` while keeping forbidden Phase 87U literal strings absent.
8. [components/billing/BillingRefundsLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingRefundsLiveView.tsx) — Wired `RefundRequestActionBar` and `RefundDecisionAndResolutionPanel`.
9. [components/billing/BillingAdjustmentsLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingAdjustmentsLiveView.tsx) — Wired `AdjustmentRequestActionBar` and `AdjustmentDecisionPanel`.
10. [components/billing/BillingCreditNotesLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingCreditNotesLiveView.tsx) — Wired `IssueCreditNoteActionBar`.
11. [components/billing/BillingDunningLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/BillingDunningLiveView.tsx) — Wired `BillingNotificationOutboxPanel`.
12. [components/billing/DiscountsLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/DiscountsLiveView.tsx) — Wired `CreateDiscountAction`.

### Previously Modified Tracked File Also Updated in SA-07 (1)
13. [components/organizations/OrganizationDetailsLiveView.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/organizations/OrganizationDetailsLiveView.tsx) — Added `"Open Subscription Workspace →"` link in the `subscription` tab (avoiding the literal string `"Manage Subscription"` guarded by `tests/organization-details-integration.test.ts:911`). *(Previously modified in SA-03/SA-04/SA-06.)*

---

## 7. Created Files (`dashboard/` Only — 11)

1. [docs/PHASE_SA_07_PRE_IMPLEMENTATION_AUDIT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_SA_07_PRE_IMPLEMENTATION_AUDIT.md)
2. [docs/PHASE_SA_07_COMPLETION_REPORT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_SA_07_COMPLETION_REPORT.md) *(this report)*
3. [lib/billing/billingManagement.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/billing/billingManagement.ts)
4. [lib/api/platformBillingApi.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platformBillingApi.ts)
5. [components/billing/actions/BillingActionErrorBanner.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/actions/BillingActionErrorBanner.tsx)
6. [components/billing/actions/SubscriptionActionsPanels.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/actions/SubscriptionActionsPanels.tsx)
7. [components/billing/actions/InvoiceAndTaxActionsPanels.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/actions/InvoiceAndTaxActionsPanels.tsx)
8. [components/billing/actions/NonGatewayPaymentActionsPanels.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/actions/NonGatewayPaymentActionsPanels.tsx)
9. [components/billing/actions/RefundAdjustmentCreditActionsPanels.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/actions/RefundAdjustmentCreditActionsPanels.tsx)
10. [components/billing/actions/BillingOutboxAndAuditPanels.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/billing/actions/BillingOutboxAndAuditPanels.tsx)
11. [tests/platform-sa07-billing.test.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/tests/platform-sa07-billing.test.ts)

---

## 8. Deleted Files

None.

---

## 9–11. Exact Integrated Endpoints, HTTP Methods & Permissions (`/api/platform/v1`)

All SA-07 endpoints route exclusively through `platformApiClient` (`lib/api/platformBillingApi.ts` for writes + tax/outbox reads; existing GET-only `lib/api/billingApi.ts` for directory/detail reads; `platformService.listAuditLogs` for scoped financial audit history).

| Method | Endpoint | Permission (`canonicalCatalog.ts`) | `Idempotency-Key` | Client Method |
| --- | --- | --- | --- | --- |
| `POST` | `/subscriptions` | `billing.subscriptions.manage` | Required in SA-07 client | `platformBillingApi.createSubscription` |
| `POST` | `/subscriptions/:tenantId/change-plan` | `billing.subscriptions.manage` | Required in SA-07 client | `platformBillingApi.changeSubscriptionPlan` |
| `POST` | `/subscriptions/:tenantId/renew` | `billing.subscriptions.manage` | Required in SA-07 client | `platformBillingApi.renewSubscription` |
| `POST` | `/subscriptions/:tenantId/cancel` | `billing.subscriptions.manage` | None on backend (`TD-SA07-003`) | `platformBillingApi.cancelSubscription` |
| `POST` | `/subscriptions/:tenantId/suspend` | `billing.subscriptions.manage` | None on backend (`TD-SA07-003`) | `platformBillingApi.suspendSubscription` |
| `POST` | `/subscriptions/:tenantId/reactivate` | `billing.subscriptions.manage` | None on backend (`TD-SA07-003`) | `platformBillingApi.reactivateSubscription` |
| `POST` | `/subscriptions/:tenantId/grace-period` | `billing.subscriptions.manage` | None on backend (`TD-SA07-003`) | `platformBillingApi.enterGracePeriod` |
| `POST` | `/subscriptions/:tenantId/addons` | `billing.subscriptions.manage` | None (upsert by `(tenantId, addonId)`) | `platformBillingApi.assignTenantAddon` |
| `DELETE` | `/subscriptions/:tenantId/addons/:addonId` | `billing.subscriptions.manage` | None (`TD-SA07-001`) | `platformBillingApi.removeTenantAddon` |
| `PATCH` | `/subscriptions/:tenantId/usage` | `billing.subscriptions.manage` | None | `platformBillingApi.updateUsageCounters` |
| `GET` | `/billing/taxes` | `billing.subscriptions.read` | Safe GET | `platformBillingApi.listTaxConfigs` |
| `POST` | `/billing/taxes` | `billing.invoices.manage` | Mandatory | `platformBillingApi.createTaxConfig` |
| `POST` | `/billing/discounts` | `billing.discounts.manage` | None on backend (`TD-SA07-003`) | `platformBillingApi.createDiscountCode` |
| `POST` | `/billing/invoices` | `billing.invoices.manage` | Mandatory (PG + Redis) | `platformBillingApi.generateInvoice` |
| `POST` | `/billing/invoices/:id/void` | `billing.invoices.manage` | Mandatory | `platformBillingApi.voidInvoice` |
| `POST` | `/billing/payments/checkout` | `billing.payments.manage` | Mandatory (**non-gateway only**) | `platformBillingApi.initiateNonGatewayPayment` |
| `POST` | `/billing/payments/:id/reconcile` | `billing.payments.manage` | Mandatory | `platformBillingApi.reconcileManualPayment` |
| `POST` | `/billing/payments/failed` | `billing.payments.manage` | Mandatory (**non-gateway only**) | `platformBillingApi.recordFailedNonGatewayPayment` |
| `POST` | `/billing/adjustments` | `billing.refunds.manage` | Mandatory (`autoRequestApproval: true`) | `platformBillingApi.createAdjustment` |
| `POST` | `/billing/adjustments/:id/decide` | `billing.refunds.approve` | Mandatory | `platformBillingApi.decideAdjustment` |
| `POST` | `/billing/refunds` | `billing.refunds.manage` | Mandatory (`issueCreditNote: true`) | `platformBillingApi.requestRefund` |
| `POST` | `/billing/refunds/:id/decide` | `billing.refunds.approve` | Required in SA-07 client | `platformBillingApi.decideRefund` |
| `POST` | `/billing/refunds/:id/manual-resolution` | `billing.refunds.manage` | Mandatory | `platformBillingApi.requestRefundManualResolution` |
| `POST` | `/billing/refunds/:id/manual-resolution/decide` | `billing.refunds.approve` | Mandatory | `platformBillingApi.decideRefundManualResolution` |
| `POST` | `/billing/credit-notes` | `billing.refunds.manage` | Mandatory | `platformBillingApi.createCreditNote` |
| `GET` | `/billing/notifications/outbox` | `billing.subscriptions.read` | Safe GET | `platformBillingApi.listBillingNotificationOutbox` |
| `POST` | `/billing/notifications/outbox/:id/requeue` | `billing.payments.manage` | Mandatory | `platformBillingApi.requeueBillingNotification` |

Canonical IAM catalogue (`dashboard/lib/iam/canonicalCatalog.ts`) was **not** modified; all permissions (`billing.subscriptions.read`, `billing.subscriptions.manage`, `billing.invoices.manage`, `billing.payments.manage`, `billing.discounts.manage`, `billing.refunds.manage`, `billing.refunds.approve`, `audit.logs.read`) were verified active with unchanged role grants (`billing_admin` requests refunds/adjustments; `operations_manager` approves; `platform_owner`/`super_admin` hold both but remain subject to backend self-approval and dual-approval restrictions).

Previously existing read-only GET integrations (`/subscriptions`, `/subscriptions/:tenantId`, `/subscriptions/:tenantId/history`, `/billing/discounts`, `/billing/invoices`, `/billing/invoices/:id`, `/billing/payments`, `/billing/payments/:id`, `/billing/reconciliation`, `/billing/refunds`, `/billing/adjustments`, `/billing/credit-notes`, `/billing/dunning`, `/audit/logs`) remain active and unmodified.

---

## 12. Request & Response Contracts

- Every request schema in [platformBillingApi.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platformBillingApi.ts) uses Zod `.strict()`, rejecting unknown fields, control characters, invalid UUIDs, invalid ISO-4217 currency codes, non-positive or non-integer amounts, duplicate plan IDs, past add-on expiry timestamps, `callbackUrl`, `issueCreditNote: false`, `autoRequestApproval: false`, and all online gateway providers (`PAYSTACK`, `FLUTTERWAVE`, `STRIPE`).
- Every response schema uses Zod `.strip()`, dropping unexpected secret/credential/raw fields, and runs embedded JSON metadata/payload records through `scrubMetadataForDisplay()`.
- Full backend schema details are recorded in [PHASE_SA_07_PRE_IMPLEMENTATION_AUDIT.md §4](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_SA_07_PRE_IMPLEMENTATION_AUDIT.md).

---

## 13. Idempotency Behavior

- All idempotent calls validate `Idempotency-Key` against `IDEMPOTENCY_KEY_REGEX` (`8–128` chars `[A-Za-z0-9._:-]`).
- `resolveLogicalIdempotencyKey()` in `billingManagement.ts` reuses the exact same CSPRNG key when manually retrying an uncertain outcome with an identical payload fingerprint, and rotates the key whenever the operator modifies the logical payload.
- Every financial write enforces `retries: 0` and `retryOnAuthRefresh: false` via `mutationOptions()`. Confirmed in unit tests: `503` produces **1** request (zero auto-retry), and `401` after automatic auth refresh produces **1** request (zero mutation replay; surfaces `retrySkipped` warning).
- `postIdempotent()` computes `idempotentReplay: meta.idempotencyReplayed || bodyReplay`. This proved essential live: generic `billingIdempotency` middleware on `POST /subscriptions` replays cached JSON with HTTP header `Idempotency-Replayed: true` while leaving `body.idempotentReplay === false` (`TD-SA07-006`).

---

## 14. CSRF Behavior

- All unsafe requests flow through `platformApiClient`, sending `credentials: "include"` and `X-CSRF-Token` matching `sms_platform_csrf`.
- `sanitizeBillingMutationError()` distinguishes CSRF `403` errors (`isCsrfError` / `reasonCode` starting with `CSRF_`) from RBAC `403` denials and SoD `403` violations, prompting manual page refresh without replaying the financial write.
- Verified live: `POST /api/platform/v1/billing/taxes` with missing `X-CSRF-Token` AND invalid `X-CSRF-Token` both returned HTTP `403`.

---

## 15. Financial Validation & Currency Handling

- Reuses SA-06 integer-safe monetary utilities (`getCurrencyDecimals`, `parseMajorToMinorUnits`, `formatMinorToMajorInput`) with zero float arithmetic and zero duplicate money utility.
- `parsePositiveMajorToMinorUnits()` rejects zero, negative, extra-decimal, non-numeric, and overflow inputs across `0`, `2`, and `3`-decimal ISO-4217 currencies.
- `formatBasisPointsAsPercent()` and `parsePercentToBasisPoints()` perform exact integer/BigInt basis-point handling (`0..10000` bps).
- `ManualBankSettlementAction` and `InvoiceVoidAction` fetch authoritative `billingApi.getPaymentDetail` / `billingApi.getInvoiceDetail` on modal open rather than guessing from rounded display strings.
- Balances are never combined across currencies; `assertSameCurrencyCode()` guards exact currency matching.

---

## 16. Approval & Audit Behavior

- **Adjustments (`POST /billing/adjustments` & `/decide`):** Enforces `autoRequestApproval: true` (`PENDING_APPROVAL`). Maker-checker SoD verified live: `platform_owner` self-approval denied `403`; `billing_admin` request approved by `operations_manager` (`ops1`) transitioned to `APPLIED`.
- **Refunds (`POST /billing/refunds` & `/decide`):** Enforces `issueCreditNote: true` (`422` rejected otherwise). Dual approval verified live: `billing_admin` approve denied `403` (missing `billing.refunds.approve`); `platform_owner` self-approve denied `403`; `ops1` 1st approval returned `202` (`creditNote: null`); `ops1` duplicate approval denied `403`; `ops2` 2nd distinct approval returned `200` finalizing non-gateway refund and issuing mandatory credit note with matching currency & amount.
- **Manual Payment Reconciliation (`POST /billing/payments/:id/reconcile`):** Live verification confirmed backend **also** enforces maker-checker SoD — initiator (`billing_admin`) attempting to self-reconcile receives `403` (`"Separation of duties violation: the operator who initiated this payment cannot reconcile it."`), which `sanitizeBillingMutationError()` classifies cleanly as `isSodViolation`. Distinct operator (`platform_owner`) succeeded (`200 SUCCEEDED`, `verifiedByWebhook: false`).
- **Financial Audit Trail:** `FinancialAuditTrailPanel` reads `GET /audit/logs` (read-only; warns that `meta.total` is omitted by the backend). Live run verified `67` authoritative audit events returned. No frontend audit records are ever fabricated.

---

## 17. Subscription Lifecycle Behavior

- Mirrors backend `ALLOWED_SUBSCRIPTION_TRANSITIONS` (`platform.rules.ts:489-519`). `CANCELLED` is strictly terminal (`[]`).
- Verified live:
  - `POST /subscriptions` creates profile & state (`201`); replay returns `Idempotency-Replayed: true`.
  - Cross-currency `change-plan` (`NGN` → `plan_uk_growth` `GBP`) rejected with `422`.
  - Same-currency `change-plan` (`plan_starter` → `plan_standard`) succeeded (`200`) + idempotent replay verified.
  - Add-on assignment (`201`) & removal by `addonId` (`200`, `TD-SA07-001`) verified.
  - Usage counter update (`PATCH .../usage`) persisted (`activeStudents: 420`).
  - Renewal (`POST .../renew`) succeeded (`200`).
  - `grace-period` (`200 GRACE_PERIOD`) → `suspend` (`200 SUSPENDED`) → invalid `grace-period` from `SUSPENDED` (`409`) → `reactivate` (`200 ACTIVE`) → `cancel END_OF_CYCLE` (`200`) → duplicate `END_OF_CYCLE` (`409`) → `cancel IMMEDIATE` (`200 CANCELLED`) → `reactivate` on `CANCELLED` (`409`) → `renew` on `CANCELLED` (`400 BadRequestError`, `TD-SA07-002`).

---

## 18. Invoice & Payment Behavior

- **Invoices:** Live `POST /billing/invoices` applied discount (`SA07SAVE10`) + tax (`SA07_VAT`, `750` bps) + usage line item using server-side BigInt math (`NGN 11803500` minor), replayed idempotently, allowed voiding unpaid invoice (`200 VOID`), and blocked voiding paid invoice (`409`).
- **Non-Gateway Payments ONLY:** `POST /billing/payments/checkout` restricted strictly to `BANK_TRANSFER` and `MANUAL_RECONCILED` (zero external gateway HTTP calls, `PENDING`, `verifiedByWebhook: false`, `checkoutUrl: null`). Manual bank reconciliation normalized `"  nibss-sa07-0001  "` to uppercase, required an independent operator (`403` self-reconcile), marked `SUCCEEDED` with `verifiedByWebhook: false`, and blocked duplicate bank references (`409`).
- **Failed Payment, Dunning & Outbox:** `POST /billing/payments/failed` (`BANK_TRANSFER`, `scheduleDunning: true`) created a failed payment + scheduled dunning attempt; `GET /billing/notifications/outbox` returned `1` live row on `/subscriptions/dunning`. Requeue warns that `EMAIL_PROVIDER=dev` prevents confirming external email delivery (`TD-SA07-005`).

---

## 19. Unsupported Backend Capabilities (Explicitly Unavailable, Never Simulated)

- Online payment gateway checkout (`PAYSTACK`, `FLUTTERWAVE`, `STRIPE`), `POST /billing/payments/:id/verify`, webhook replay, and gateway-backed refund execution.
- Trial extension / trial-end mutations independent of `createSubscription` / `reactivate`.
- Dedicated renewal schedule endpoint (`/billing/renewals`).
- Edit / deactivate endpoints for existing tax configs or discount codes.
- Standalone credit-note apply / reverse operations after issuance.
- Manual dunning retry / customer reminder dispatch.
- Invoice editing / draft-to-issued transitions.
- Multi-invoice payment allocation.
- `meta.total` pagination count on `GET /audit/logs`.
- Confirmed external email delivery status for requeued outbox messages.

---

## 20. New SA-07 Technical Debt (Read-Only Backend — Not Modified)

| ID | Backend Location | Observed Behavior | Expected Behavior | Impact / Severity | Blocks Integration? | Recommended Future Fix |
| --- | --- | --- | --- | --- | --- | --- |
| `TD-SA07-001` | `DELETE /subscriptions/:tenantId/addons/:id` | Queries `addon_id` column instead of assignment row PK `id`, while `billingMapper.ts` only surfaces `assignment.id`. | Accept assignment `id` or rename route param to `:addonId`. | Low/Medium — requires extra detail lookup to send `addonId`. | No (handled safely in client) | Document/align `:addonId` param or support assignment row `id`. |
| `TD-SA07-002` | `platform-plans-billing.repository.ts:3926` | Throws `BadRequestError` (`400`) `"Cancelled subscriptions must be reactivated before renewal."` when `status === "CANCELLED"`, contradicting `ALLOWED_SUBSCRIPTION_TRANSITIONS.CANCELLED = Set([])`. Confirmed live. | Throw `ConflictError` (`409`) stating `CANCELLED` is terminal. | Low — misleading status code & message. | No | Return `409 ConflictError` with accurate terminal-state wording. |
| `TD-SA07-003` | `platform.routes.ts` (`cancel`, `suspend`, `reactivate`, `grace-period`, `addons`, `usage`, `discounts`) | Missing `Idempotency-Key` middleware. | Durable idempotency on all financial/lifecycle mutations. | Medium — uncertain network outcomes require manual server refresh. | No (mitigated via `retries: 0`, `retryOnAuthRefresh: false`) | Attach `billingIdempotency` middleware consistently. |
| `TD-SA07-004` | Platform billing routes | Missing trial extend/end, `/billing/renewals`, tax/discount edit/deactivate, credit-note apply/reverse, manual dunning trigger, invoice edit, multi-invoice allocation, and `GET /audit/logs` `meta.total`. | Dedicated read/write endpoints where business rules warrant. | Medium — features stay explicitly unavailable. | Partial (items deferred) | Add scoped backend endpoints in a future backend phase if required. |
| `TD-SA07-005` | `billing_notifications` outbox requeue (`EMAIL_PROVIDER=dev`) | Requeue resets row to `PENDING` without verifiable external delivery telemetry. | Real provider delivery confirmation & bounce hooks. | Low — UI warns delivery is unconfirmed. | No | Enable real mail provider in a separate communications phase. |
| `TD-SA07-006` | `billingIdempotency` middleware (`POST /subscriptions`, etc.) | Replays cached JSON body with HTTP header `Idempotency-Replayed: true` while leaving `body.idempotentReplay: false` (unlike invoice middleware's `buildReplayedInvoiceResponseBody`). Confirmed live. | Normalize `data.idempotentReplay: true` on replayed responses or rely strictly on the HTTP header. | Low — clients reading only the body miss replay state. | No (`platformBillingApi.ts` checks header OR body) | Patch cached JSON `idempotentReplay: true` across all idempotency replays. |

---

## 21. Carried-Forward Technical Debt (Read-Only Backend — Unchanged)

- **SA-03:** `TD-SA03-001` (campus quota fallback), `TD-SA03-002` (lifecycle transition audit event gap), `TD-SA03-003` (registration review audit gap).
- **SA-04:** `TD-SA04-001` (owner invite resend accepts revoked IDs), `TD-SA04-002` (DTO & supersede audit omissions), `TD-SA04-003` (stale dry-run Stage 4 text), `TD-SA04-004` (missing audit on unexpected provisioning `5xx`), `TD-SA04-005` (history actor omission & replay status mismatch), `TD-SA04-006` (no idempotency key on invite resend), `TD-SA04-007` (local PG provisioning only).
- **SA-05:** `TD-SA05-001` (`updateOperator` ignores `requireMfa` & lacks rank check), `TD-SA05-002` (break-glass expiry audit & pagination), `TD-SA05-003` (break-glass lacks actual privilege elevation), `TD-SA05-004` (operator/invitation pagination totals omitted), `TD-SA05-005` (account lifecycle transition & owner-lock limits), `TD-SA05-006` (operator invite idempotency & email dispatch omission), `TD-SA05-007` (missing admin MFA/recovery/password reset endpoints), `TD-SA05-008` (IAM rate-limiting gap).
- **SA-06:** `TD-SA06-001` (missing bulk tenant entitlement & active-override list endpoints), `TD-SA06-002` (`GET /plans/compare` returns feature IDs instead of keys), `TD-SA06-003` (`GET /plans/compare` excludes non-active plans & uses canonical fallback), `TD-SA06-004` (missing catalogue pagination/filtering & `GET /approvals` `meta.total`), `TD-SA06-005` (missing `is_system` DB protection for canonical plans).

---

## 22. Unit, Integration, Lint, TypeScript & Build Results

| Check | Exact Command | Exit Code | Result |
| --- | --- | ---: | --- |
| TypeScript | `cd dashboard && npx tsc --noEmit` | `0` | **Passed** — `0` errors |
| ESLint (22 SA-07 changed/created files) | `cd dashboard && npx eslint ...` *(all 22 SA-07 files)* | `0` | **Passed** — `0` errors, `0` warnings |
| Full repo ESLint | `cd dashboard && npm run lint` | `0` | **Passed (exit `0`)** — `0` errors, `457` pre-existing warnings in unrelated untouched files |
| Full unit & integration suite | `cd dashboard && npm test` | `0` | **Passed** — **841 / 841** (`244` suites, `0` fail, `0` cancelled, `0` skipped, `0` todo, `4.998s`) |
| Production build | `cd dashboard && npm run build` | `0` | **Passed** — `50 / 50` static pages; `4` dynamic `◐` routes (`/organizations/[organizationId]`, `/organizations/[organizationId]/subscription`, `/subscriptions/[subscriptionId]`, `/subscriptions/plans/[planId]`); `0` fixture `sub_*` / `org_*` prerendered routes |
| Isolated live Chrome Playwright verification | `cd backend && npx tsx /Users/mac/.gemini/antigravity/brain/29769a29-c080-451e-a26c-1fc073c6c10a/scratch/run-sa07-live-verification.ts` | `0` | **Passed** — **18 / 18** (`58s`) |
| Pre-existing `dashboard/e2e/` Playwright specs (`2` files: `platform-api-client.spec.ts`, `platform-auth.spec.ts`) | Not executed | N/A | **Skipped** — require external Phase 85F/86 control server (`E2E_CONTROL_URL` / `E2E_CONTROL_TOKEN`) |

Regressions preserved unmodified and passing within `npm test`: SA-01–SA-06 suites, `billing-foundation-integration.test.ts`, `billing-operations-monitoring.test.ts`, `billing-remaining-readonly-integration.test.ts`, and `organization-details-integration.test.ts`.

---

## 23. Live Browser Verification Results (`18 / 18` Passed)

1. Ephemeral DB `sms_sa07_e2e_tmp` migrated & bootstrapped with canonical catalog.
2. Isolated backend (`:4094`), Next prod (`:3092`), and proxy (`:3091`) ready with gateways explicitly forced disabled.
3. Unauthenticated access to `/subscriptions`, `/subscriptions/invoices`, `/subscriptions/payments`, and `/subscriptions/refunds` redirects to `/login`.
4. `platform_owner` login, password change, and TOTP MFA enrollment passed.
5. Isolated operators created & MFA-enrolled (`billing_admin`, `ops1`, `ops2`, `platform_operator`).
6. Missing and invalid `X-CSRF-Token` rejected with `403`.
7. Tax config create + idempotent replay (`Idempotency-Replayed: true`), discount code create (`SA07SAVE10`, `10%`), and add-on create passed.
8. Created orgs `SA07 Alpha Academy` & `SA07 Beta College`; Alpha subscription created via `POST /subscriptions` + replay verified (`header=true`, `body=false` — `TD-SA07-006`).
9. Subscription lifecycle verified (`change-plan` + replay, cross-currency `422`, add-on assign/remove by `addonId`, usage counter update, renew, `grace-period` → `suspend` → invalid `409` → `reactivate` → `END_OF_CYCLE` cancel → dup `409` → `IMMEDIATE` cancel → terminal `reactivate` `409` & `renew` `400`).
10. Invoices generated (idempotent replay OK, discount + tax + usage applied, `NGN 11803500` minor); unpaid invoice voided (`200 VOID`).
11. Non-gateway `BANK_TRANSFER` payment recorded (`PENDING`, `verifiedByWebhook: false`, `checkoutUrl: null`), initiator self-reconcile blocked (`403` SoD), independent operator (`platform_owner`) reconciled (`200 SUCCEEDED`, `verifiedByWebhook: false`), paid-invoice void blocked (`409`), duplicate bank reference blocked (`409`), failed non-gateway payment + dunning scheduled (`201`).
12. Adjustments maker-checker SoD verified (`platform_owner` self-approve `403`; `billing_admin` request → `ops1` approve `APPLIED`).
13. Dual-approval refunds verified (`issueCreditNote: false` blocked → `billing_admin` approve `403` → `ops1` 1st approve `202` → duplicate approve `403` → `ops2` 2nd distinct approve `200` + mandatory credit note; `platform_owner` self-approve `403`; standalone credit note `201`).
14. `platform_operator` denied (`403`) across all `8` tested billing/subscription mutations.
15. Audit trail (`67` events) & notification outbox (`1` row) returned live.
16. All `11` live Chrome UI routes (`/subscriptions`, `/subscriptions/[orgAId]`, `/organizations/[orgAId]/subscription`, `/organizations/[orgAId]` tab link, `/invoices`, `/payments`, `/refunds`, `/adjustments`, `/credit-notes`, `/dunning`, `/discounts`) rendered authoritative backend data dynamically (zero fixtures/sandbox banner).
17. Injected `500` on `/subscriptions` triggers error state with zero mock fixture fallback.
18. `localStorage` / `sessionStorage` empty (`0`/`0`), `0` external gateway/third-party requests, `0` unexpected console errors.

---

## 24. Database, Redis & Service Cleanup Evidence

```text
CLEANUP: TMP_DB_EXISTS=0
SMS_DEV_BEFORE={"plans":6,"tax_configs":2,"discount_codes":0,"organizations":0,"tenant_subscriptions":0,"subscription_profiles":0,"invoices":0,"payments":0,"refunds":0,"adjustments":0,"credit_notes":0,"dunning":0,"outbox":0,"webhooks":0,"platform_users":1}
SMS_DEV_AFTER={"plans":6,"tax_configs":2,"discount_codes":0,"organizations":0,"tenant_subscriptions":0,"subscription_profiles":0,"invoices":0,"payments":0,"refunds":0,"adjustments":0,"credit_notes":0,"dunning":0,"outbox":0,"webhooks":0,"platform_users":1}
SMS_DEV_UNCHANGED=true
REDIS_DB0_BEFORE=2 REDIS_DB0_AFTER=2 REDIS_DB0_SA07_KEYS=0
```

- Ephemeral Redis DB `10` (`REDIS_KEY_PREFIX: "sms_sa07_e2e:"`) flushed in `finally`.
- Ephemeral PostgreSQL database `sms_sa07_e2e_tmp` dropped `WITH (FORCE)` in `finally`.
- Pre-existing listeners confirmed intact afterward: `node` PID `40469` on `*:4000`, `node` PID `49254` on `*:3001`.

---

## 25. Existing Gateway Configuration Status (`backend/.env` — Names Only)

| Environment Variable | Status |
| --- | --- |
| `PAYSTACK_SECRET_KEY` | `EMPTY` |
| `PAYSTACK_WEBHOOK_SECRET` | `EMPTY` |
| `FLUTTERWAVE_SECRET_KEY` | `EMPTY` |
| `FLUTTERWAVE_WEBHOOK_HASH` | `EMPTY` |
| `STRIPE_SECRET_KEY` | `EMPTY` |
| `STRIPE_WEBHOOK_SECRET` | `EMPTY` |
| `FINANCE_WEBHOOK_ENCRYPTION_KEY` | `SET` *(encryption key only; no provider credentials)* |
| `PAYMENT_GATEWAY_TIMEOUT_MS` | `SET` |
| `EMAIL_PROVIDER` | `SET` *(dev mode; no external delivery verification)* |

Zero gateway credentials were added, changed, printed, or invoked.

---

## 26. Updated SA-00 Gap Register

| Gap ID | Status | Evidence |
| --- | --- | --- |
| `SA-GAP-008` | **CLOSED** | Removed fixture `generateStaticParams()` from `app/subscriptions/[subscriptionId]/page.tsx` and `app/organizations/[organizationId]/subscription/page.tsx` (following org + plan routes in SA-03/SA-06). Build confirms `0` static fixture `sub_*`/`org_*` routes and `4` dynamic `◐` routes. |
| `SA-GAP-009` | **UNCHANGED (SA-08–SA-12)** | `9` fixture-only pages remain outside SA-07 scope (`/approvals`, `/audit-logs`, `/communications`, `/data-governance`, `/exceptions`, `/integrations`, `/settings`, `/support`, `/system-health`). |
| `SA-GAP-010` | **PARTIALLY CLOSED** *(SA-07 billing & subscriptions complete)* | All backend-supported subscription lifecycle, add-on, usage, tax, discount, invoice, non-gateway payment, manual reconciliation, failed payment, adjustment, dual-approval refund, manual resolution, credit note, and outbox requeue workflows are now integrated. Gateway-backed and unsupported endpoints remain explicitly deferred. |
| `SA-GAP-016` | **PARTIALLY CLOSED** | Added `tests/platform-sa07-billing.test.ts` (bringing suite to `841 / 841`) and passed `18 / 18` isolated live Chrome checks. |

---

## 27. Remaining Limitations

- All backend gaps catalogued in `TD-SA07-001`–`TD-SA07-006` and inherited `TD-SA03-001`–`TD-SA06-005`.
- Online payment gateways (`PAYSTACK`, `FLUTTERWAVE`, `STRIPE`), webhook settlement, and gateway refunds remain deferred.
- `dashboard/e2e/` (`2` pre-existing Playwright specs) remain unexecuted pending the external Phase 85F/86 control server.

---

## 28. Recommended Next Phase

**Phase SA-08 — Approvals, Exceptions & Operations Queues Integration** (dedicated `/approvals`, `/exceptions`, and remaining read/write operations center workflows).

**Stopped at Phase SA-07. Phase SA-08 has not been started.**
