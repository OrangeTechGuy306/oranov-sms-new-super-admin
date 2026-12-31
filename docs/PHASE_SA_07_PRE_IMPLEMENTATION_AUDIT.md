# Phase SA-07 — Pre-Implementation Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-07 — Subscriptions, Billing & Non-Gateway Financial Operations Integration  
**Priority:** P1  
**Execution Mode:** Controlled Super Admin frontend integration (audit written **prior to** any application code modifications)  
**Audit Date:** 2026-12-30  
**Primary (Authorised) Repository:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Strictly Read-Only Repositories:** `backend/`, `frontend/`  

---

## 1. Repository Branch, HEAD & Working-Tree Baselines

| Repository | Branch | HEAD Commit | Modified Tracked | Untracked | Policy |
| --- | --- | --- | ---: | ---: | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `58` *(SA-01–SA-06 preserved)* | `40` *(SA-01–SA-06 preserved)* | Authorised |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `19` *(W13–W18 preserved)* | `35` *(W13–W18 & SA-00 preserved)* | **READ-ONLY** |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `0` (clean) | `0` (clean) | **READ-ONLY** |

Existing local processes preserved untouched:
- Backend listener on port `4000` (`node` PID `40469`).
- Dashboard dev server on port `3001` (`node` PID `49254`).

**Read-only `sms_dev` baseline counts (inspected via `DATABASE_MIGRATION_URL`):**
`plans: 6`, `tax_configs: 2`, `discount_codes: 0`, `organizations: 0`, `tenant_subscriptions: 0`, `subscription_profiles: 0`, `invoices: 0`, `payments: 0`, `refunds: 0`, `adjustments: 0`, `credit_notes: 0`, `dunning: 0`, `outbox: 0`, `webhooks: 0`, `platform_users: 1`.

**Payment gateway environment key status (`backend/.env`, values never printed):**
- `PAYSTACK_SECRET_KEY`: `EMPTY`
- `PAYSTACK_WEBHOOK_SECRET`: `EMPTY`
- `FLUTTERWAVE_SECRET_KEY`: `EMPTY`
- `FLUTTERWAVE_WEBHOOK_HASH`: `EMPTY`
- `STRIPE_SECRET_KEY`: `EMPTY`
- `STRIPE_WEBHOOK_SECRET`: `EMPTY`
- `FINANCE_WEBHOOK_ENCRYPTION_KEY`: `SET` (encryption key only; no provider creds)
- `PAYMENT_GATEWAY_TIMEOUT_MS`: `SET`

All online payment gateways remain **disabled and out of scope**.

---

## 2. Existing Dashboard Subscription & Billing Inventory

| Route / Module | Current Status in `api` / `production` Mode | Key Findings |
| --- | --- | --- |
| `/subscriptions` (`SubscriptionsHubLiveView.tsx`) | Live **read-only** (`GET /overview`, `GET /subscriptions`) | Multi-currency overview & paginated subscription directory already live. Missing **Create/Activate Subscription** workflow (`POST /subscriptions`) and scoped **Financial Audit Trail** visibility. |
| `/subscriptions/[subscriptionId]` (`page.tsx` + `SubscriptionDetailClient.tsx` + `SubscriptionDetailLiveView.tsx`) | Live **read-only** — **dynamic route broken** | `page.tsx` still exports fixture `generateStaticParams()` using `INITIAL_SUBSCRIPTIONS` (`SA-GAP-008`). Missing lifecycle actions (`change-plan`, `renew`, `cancel`, `suspend`, `reactivate`, `grace-period`), add-on assign/remove, usage counter updates, and financial audit trail. |
| `/organizations/[organizationId]/subscription` (`page.tsx` + `OrganizationSubscriptionClient.tsx` + `OrganizationSubscriptionLiveView.tsx`) | Live **read-only** — **dynamic route broken** | `page.tsx` still exports fixture `generateStaticParams()` using `INITIAL_ORGANIZATIONS` + `EXTENDED_P05_ORGANIZATIONS` (`SA-GAP-008`). Missing subscription creation / lifecycle action triggers (or link to shared action panels). |
| `/organizations/[organizationId]` `subscription` tab (`OrganizationDetailsLiveView.tsx`) | Live **read-only** | Displays `subscription` & `invoices` tabs from `usePlatformOrganizationDetails`. Contains read-only note; should link cleanly to `/organizations/[organizationId]/subscription` & `/subscriptions/[tenantId]` without duplicating subscription data. |
| `/subscriptions/invoices` (`InvoicesLedgerLiveView.tsx`) | Live **read-only** (`GET /billing/invoices`, `GET /billing/invoices/:id`) | Missing **Generate Invoice** (`POST /billing/invoices`), **Void Invoice** (`POST /billing/invoices/:id/void`), **Tax Configs** management (`GET/POST /billing/taxes`), and non-gateway payment/adjustment/credit-note triggers from invoice detail. |
| `/subscriptions/payments` (`PaymentsMonitoringLiveView.tsx`) | Live **read-only** (`GET /billing/payments`, `GET /billing/payments/:id`, `GET /billing/reconciliation`) | Protected by `billing.subscriptions.read && billing.payments.manage`. Missing non-gateway **`BANK_TRANSFER` / `MANUAL_RECONCILED`** payment creation (`POST /billing/payments/checkout` restricted strictly to non-gateway providers), **manual bank reconciliation** (`POST /billing/payments/:id/reconcile`), and **record failed non-gateway payment** (`POST /billing/payments/failed`). |
| `/subscriptions/refunds` (`BillingRefundsLiveView.tsx`) | Live **read-only** (`GET /billing/refunds`) | Missing **Request Refund** (`POST /billing/refunds`), **Dual-Approval Decide** (`POST /billing/refunds/:id/decide`), and **Manual Resolution Request/Decide** (`POST /billing/refunds/:id/manual-resolution` & `/decide`) for stuck `PROCESSING` refunds. Online gateway refunds remain disabled/warned. |
| `/subscriptions/adjustments` (`BillingAdjustmentsLiveView.tsx`) | Live **read-only** (`GET /billing/adjustments`) | Missing **Request Adjustment** (`POST /billing/adjustments`) and **Maker-Checker Decide** (`POST /billing/adjustments/:id/decide`). |
| `/subscriptions/credit-notes` (`BillingCreditNotesLiveView.tsx`) | Live **read-only** (`GET /billing/credit-notes`) | Missing **Issue Credit Note** (`POST /billing/credit-notes`). |
| `/subscriptions/dunning` (`BillingDunningLiveView.tsx`) | Live **read-only** (`GET /billing/dunning`) | Missing **Billing Notification Outbox** (`GET /billing/notifications/outbox`) and **Requeue Quarantined/Failed Notification** (`POST /billing/notifications/outbox/:id/requeue`). |
| `/subscriptions/discounts` (`DiscountsLiveView.tsx`) | Live **read-only** (`GET /billing/discounts`) | Protected by `billing.subscriptions.read && billing.discounts.manage` in hook (`billing.discounts.manage` on route). Missing **Create Discount Code** (`POST /billing/discounts`). |
| `/subscriptions/renewals` (`RenewalsMonitoringLiveView.tsx`) | Live **read-only** (`GET /subscriptions`, `GET /billing/dunning`) | Backend lacks dedicated `/billing/renewals` schedule endpoint; shows stored dates & renewal statuses. Can link cleanly to Subscription Detail lifecycle actions without faking scheduled renewal jobs. |
| `/subscriptions/reconciliation`, `/webhooks`, `/analytics`, `/exceptions` | Live **read-only** | Preserved as read-only monitoring views (webhooks/gateway reconciliation remain deferred; exceptions management belongs to SA-08). |
| `lib/api/billingApi.ts`, `lib/api/billingContracts.ts`, `lib/billing/*` | Strictly **GET-only** | **Guarded by** `tests/billing-foundation-integration.test.ts`, `tests/billing-operations-monitoring.test.ts`, and `tests/billing-remaining-readonly-integration.test.ts` (assert zero `platformApiClient.(post|put|patch|delete|download)(` calls and forbid literal mutation button strings like `"Reconcile Payment"`, `"Retry Payment"`, `"Approve Refund"` inside `PaymentsMonitoringLiveView.tsx`). **MUST remain strictly GET-only.** All SA-07 mutations belong in a new `lib/api/platformBillingApi.ts` and dedicated components under `components/billing/actions/`. |

---

## 3. Classification: Live Read-Only, Fixture-Only, Partially Integrated & Broken

- **Broken in Next.js 16 production dynamic routing (`SA-GAP-008`):**
  1. `app/subscriptions/[subscriptionId]/page.tsx` — fixture `generateStaticParams()` from `INITIAL_SUBSCRIPTIONS`.
  2. `app/organizations/[organizationId]/subscription/page.tsx` — fixture `generateStaticParams()` from `INITIAL_ORGANIZATIONS` + `EXTENDED_P05_ORGANIZATIONS`.
- **Partially integrated (live GET reads present, verified backend mutations unwired — `SA-GAP-010`):** All 9 areas listed in Section 2 (`/subscriptions`, `/subscriptions/[subscriptionId]`, `/organizations/[organizationId]/subscription`, `/invoices`, `/payments`, `/refunds`, `/adjustments`, `/credit-notes`, `/dunning`, `/discounts`).
- **Strictly read-only / intentionally kept read-only:** `/subscriptions/webhooks`, `/subscriptions/reconciliation`, `/subscriptions/analytics`, `/subscriptions/exceptions`, `/subscriptions/renewals`, and all Phase 87U/V/W client/mapper files.
- **Fixture-only in `api` mode:** Zero billing/subscription pages are fixture-only in `api` mode; mock views remain isolated behind `process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`.

---

## 4. Exact Verified Backend API Contract Inventory (`/api/platform/v1`)

All endpoints verified directly from `platform.routes.ts`, `platform.controller.ts`, `platform.schemas.ts`, `platform.rules.ts`, `platform-billing-idempotency.ts`, `platform-billing-authz.ts`, and `platform-plans-billing.repository.ts`.

All unsafe methods (`POST`, `PATCH`, `DELETE`) require:
- Authenticated platform session cookie + `X-CSRF-Token` matching `sms_platform_csrf`.
- Client-side `retries: 0` and `retryOnAuthRefresh: false` (zero unsafe automatic retry or post-refresh replay).

### 4.1 Subscriptions Lifecycle, Add-Ons & Usage

| Method | Endpoint | Permission | Idempotency | Request Schema (Strict) | Response & Status | Key Invariants / Errors |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/subscriptions` | `billing.subscriptions.read` | N/A | `page`, `limit` (1–200), `sortBy`, `sortOrder`, `tenantId`, `status`, `planId`, `billingCycle`, `currency`, `search`, `from`, `to` | `200` `{ items, meta }` | Existing `billingApi.listSubscriptions`. |
| `GET` | `/subscriptions/:tenantId` | `billing.subscriptions.read` | N/A | UUID `tenantId` | `200` `{ tenantId, organization, subscriptionState, commercialProfile, addons, recentHistory }` | Existing `billingApi.getSubscriptionDetail`. `addons[i].assignment.addonId` is the key required for `DELETE .../addons/:id`. |
| `GET` | `/subscriptions/:tenantId/history` | `billing.subscriptions.read` | N/A | UUID `tenantId` | `200` `{ items }` | Existing `billingApi.listSubscriptionHistory`. |
| `POST` | `/subscriptions` | `billing.subscriptions.manage` | Optional middleware (`billingIdempotency`) — **always send `Idempotency-Key`** | `{ tenantId, planId, billingCycle, activateAs: "TRIALING"\|"ACTIVE", currency?, trialDaysOverride?, billingEmail?, taxConfigId?, taxExempt, autoRenew, generateInitialInvoice, reason }` | `201` fresh / `200` replay (`Idempotency-Replayed: true`) `createSubscriptionResponseSchema` | Rejects existing profile (`409`), `CANCELLED`/`SUSPENDED` baseline (`409`), non-`ACTIVE` plan (`422`), currency mismatch vs plan (`422`), inactive/missing `taxConfigId` (`404`/`422`). |
| `POST` | `/subscriptions/:tenantId/change-plan` | `billing.subscriptions.manage` | Optional middleware (`billingIdempotency`) — **always send `Idempotency-Key`** | `{ newPlanId, billingCycle?, prorationPolicy?, issueProrationInvoice, reason }` | `200` `{ epoch, eventType, proration, prorationInvoice, prorationCreditNote, idempotentReplay }` | Allowed only in `TRIALING`, `ACTIVE`, `PAST_DUE`, `GRACE_PERIOD` (`409` otherwise). Cross-currency change rejected (`422`). Non-`ACTIVE` target plan rejected (`422`). |
| `POST` | `/subscriptions/:tenantId/renew` | `billing.subscriptions.manage` | Optional middleware (`billingIdempotency`) — **always send `Idempotency-Key`** | `{ reason, issueRenewalInvoice }` | `200` `{ epoch, periodStart, periodEnd, invoice, idempotentReplay }` | Allowed only in `TRIALING`, `ACTIVE`, `PAST_DUE`, `GRACE_PERIOD`. Blocks `PAST_DUE`/`GRACE_PERIOD` with overdue unpaid invoices (`409`) and non-`ACTIVE` plan (`409`). Note backend message discrepancy on `CANCELLED` (`TD-SA07-002`). |
| `POST` | `/subscriptions/:tenantId/cancel` | `billing.subscriptions.manage` | **None on backend** (`TD-SA07-003`) | `{ mode: "IMMEDIATE"\|"END_OF_CYCLE", reason }` | `200` `{ epoch, mode }` | Blocks already-`CANCELLED` (`409`) and duplicate `END_OF_CYCLE` (`409`). `IMMEDIATE` cancels pending dunning/outbox rows. |
| `POST` | `/subscriptions/:tenantId/suspend` | `billing.subscriptions.manage` | **None on backend** (`TD-SA07-003`) | `{ reason }` | `200` `{ epoch, previousStatus, newStatus: "SUSPENDED" }` | Allowed from `ACTIVE`, `PAST_DUE`, `GRACE_PERIOD` (`409` otherwise). |
| `POST` | `/subscriptions/:tenantId/reactivate` | `billing.subscriptions.manage` | **None on backend** (`TD-SA07-003`) | `{ reason }` | `200` `{ epoch, previousStatus, newStatus: "ACTIVE" }` | Allowed from `TRIALING`, `PAST_DUE`, `GRACE_PERIOD`, `SUSPENDED` (**NOT** `CANCELLED`). Blocks non-`ACTIVE` plan (`409`) and open overdue invoices (`409`). |
| `POST` | `/subscriptions/:tenantId/grace-period` | `billing.subscriptions.manage` | **None on backend** (`TD-SA07-003`) | `{ reason, graceDays?: 1..60 }` | `200` `{ epoch, previousStatus, newStatus: "GRACE_PERIOD" }` | Allowed from `TRIALING`, `ACTIVE`, `PAST_DUE` (`409` otherwise). |
| `POST` | `/subscriptions/:tenantId/addons` | `billing.subscriptions.manage` | **None** (upserts active row by `(tenantId, addonId)`) | `{ addonId, quantity: 1..100000, expiresAt?, reason? }` | `201` `tenantSubscriptionAddonDtoSchema` | Blocks `SUSPENDED`/`CANCELLED` (`409`), ineligible plan (`422`), currency mismatch (`422`), inactive/missing add-on (`404`). |
| `DELETE` | `/subscriptions/:tenantId/addons/:id` | `billing.subscriptions.manage` | **None** | Path `:id` = **`addonId`** (NOT `assignment.id`!) (`TD-SA07-001`) | `200` `tenantSubscriptionAddonDtoSchema` | Sets status `CANCELLED`, bumps authz epoch, records `ADDON_REMOVED` history & audit event. |
| `PATCH` | `/subscriptions/:tenantId/usage` | `billing.subscriptions.manage` | **None** | `{ usageCounters: Record<string, nonNegInt> }` | `200` `platformSubscriptionProfileDtoSchema` | Merges counters under `FOR UPDATE` lock and emits `platform.subscription.usage_updated`. |

### 4.2 Taxes, Discounts, Invoices & Non-Gateway Payments

| Method | Endpoint | Permission | Idempotency | Request Schema (Strict) | Response & Status | Key Invariants / Errors |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/billing/taxes` | `billing.subscriptions.read` | N/A | None | `200` `{ items: platformTaxConfigDtoSchema[] }` | No pagination. |
| `POST` | `/billing/taxes` | `billing.invoices.manage` | **Mandatory `Idempotency-Key` header** | `{ code, name, country?, region?, taxMode, rateBasisPoints: 0..10000, isDefault }` | `201` / `200` replay `platformTaxConfigDtoSchema` | Unique `code` & single `isDefault=true`. |
| `GET` | `/billing/discounts` | `billing.subscriptions.read` | N/A | None | `200` `{ items }` | Existing `billingApi.listDiscounts`. |
| `POST` | `/billing/discounts` | `billing.discounts.manage` | **None on backend** (`TD-SA07-003`; unique `code` index) | `{ code, name, discountType, amount, currency?, applicablePlanIds, maxRedemptions?, validFrom?, validUntil? }` | `201` `platformDiscountCodeDtoSchema` | `PERCENTAGE` `1..10000` bps; `FIXED_MINOR` requires explicit ISO-4217 currency. |
| `GET` | `/billing/invoices` | `billing.subscriptions.read` | N/A | Server-side paginated filters | `200` `{ items, meta }` | Existing `billingApi.listInvoices`. |
| `GET` | `/billing/invoices/:id` | `billing.subscriptions.read` | N/A | UUID `id` | `200` `{ invoice, lineItems, payments, adjustments }` | Existing `billingApi.getInvoiceDetail`. |
| `POST` | `/billing/invoices` | `billing.invoices.manage` | Durable PG + Redis — **always send `Idempotency-Key` header** | `{ tenantId, billingCycle?, periodStart?, periodEnd?, dueInDays, discountCode?, taxConfigId?, includeUsageCharges[], notes? }` | `201` / `200` replay `{ invoice, lineItems, idempotentReplay }` | Atomic sequence numbering, server-side BigInt HALF_UP math. |
| `POST` | `/billing/invoices/:id/void` | `billing.invoices.manage` | **Mandatory `Idempotency-Key` header** | `{ reason: 3..500 }` | `200` `platformInvoiceDtoSchema` | Blocks already-`VOID`, `amountPaidMinor > 0`, `creditAppliedMinor > 0`, and blocking payments/refunds/adjustments (`409`). |
| `POST` | `/billing/payments/checkout` | `billing.payments.manage` | **Always send `Idempotency-Key` header** | **SA-07 restricts `provider` strictly to `"BANK_TRANSFER" \| "MANUAL_RECONCILED"`** (`{ invoiceId, provider }`, no `callbackUrl`) | `201` / `200` replay `{ payment, idempotentReplay }` | Zero external HTTP call when `provider` is non-gateway (`gwProvider === null`). Online gateways rejected client-side. |
| `POST` | `/billing/payments/:id/reconcile` | `billing.payments.manage` | **Mandatory `Idempotency-Key` header** | `{ bankReference, amountMinor, currency, notes, reason? }` | `200` `publicGatewayPaymentDtoSchema` | Normalized unique `bankReference`; exact amount/currency match; marks `SUCCEEDED` with `verifiedByWebhook: false`. |
| `POST` | `/billing/payments/failed` | `billing.payments.manage` | **Mandatory `Idempotency-Key` header** | **SA-07 restricts `provider` strictly to `"BANK_TRANSFER" \| "MANUAL_RECONCILED"`** (`{ invoiceId, provider, failureCode, failureReason, scheduleDunning }`) | `201` / `200` replay `{ failedPayment, dunning, tenantId }` | Blocks `PAID`/`VOID`/`CREDITED`/zero-balance invoices and ambiguous `OUTCOME_UNKNOWN` payments. |

### 4.3 Refunds, Adjustments, Credit Notes, Outbox & Audit

| Method | Endpoint | Permission | Idempotency | Request Schema (Strict) | Response & Status | Key Invariants / Errors |
| --- | --- | --- | --- | --- | --- | --- |
| `POST` | `/billing/refunds` | `billing.refunds.manage` | **Mandatory `Idempotency-Key` header** | `{ paymentId, amountMinor, reason: 5..500, currency?, issueCreditNote: true }` | `201` / `200` replay `platformRefundDtoSchema` | `issueCreditNote: false` rejected (`422` fresh / `409` conflict). Only `SUCCEEDED`/`PARTIALLY_REFUNDED` payments; reserves capacity atomically. |
| `POST` | `/billing/refunds/:id/decide` | `billing.refunds.approve` | Optional on backend — **always send `Idempotency-Key` header** | `{ decision: "APPROVE"\|"REJECT", comment: 3..500 }` | `202` (awaiting 2nd approval / `PROCESSING`) or `200` (rejected / completed / replay) `{ refund, creditNote }` | **Dual approval required (2 distinct approvers)**; requester cannot approve/reject; non-gateway payments finalize immediately on 2nd approval + emit mandatory credit note! Gateway-backed refund execution blocked in SA-07 UI. |
| `POST` | `/billing/refunds/:id/manual-resolution` | `billing.refunds.manage` | **Mandatory `Idempotency-Key` header** | `{ resolution: "COMPLETE"\|"FAIL", evidenceReference, evidenceSource, reason: 10..500 }` | `201` / `200` replay `approval` | Only for stuck `PROCESSING` refunds. |
| `POST` | `/billing/refunds/:id/manual-resolution/decide` | `billing.refunds.approve` | **Mandatory `Idempotency-Key` header** | `{ decision: "APPROVE"\|"REJECT", comment: 5..500 }` | `202` (`IN_REVIEW`) or `200` `{ refund, creditNote, approval }` | Dual approval distinct from **both** refund requester and manual-resolution requester. Zero provider API calls. |
| `POST` | `/billing/adjustments` | `billing.refunds.manage` | **Mandatory `Idempotency-Key` header** | `{ invoiceId, adjustmentType, amountMinor, reason, autoRequestApproval: true }` | `201` / `200` replay `platformBillingAdjustmentDtoSchema` | Always `PENDING_APPROVAL`. Blocks `VOID` invoice; `CREDIT` requires positive remaining unpaid balance (`amountMinor <= unpaid`). |
| `POST` | `/billing/adjustments/:id/decide` | `billing.refunds.approve` | **Mandatory `Idempotency-Key` header** | `{ decision: "APPROVE"\|"REJECT", comment?: 3..500 }` | `200` `platformBillingAdjustmentDtoSchema` | **Maker-checker SoD**: requester cannot approve or reject own adjustment (`403`). |
| `POST` | `/billing/credit-notes` | `billing.refunds.manage` | **Mandatory `Idempotency-Key` header** | `{ tenantId, invoiceId?, currency?, amountMinor, reason, applyToInvoice }` | `201` / `200` replay `platformCreditNoteDtoSchema` | `applyToInvoice: true` requires `invoiceId`. |
| `GET` | `/billing/notifications/outbox` | `billing.subscriptions.read` | N/A | `page`, `limit` (1–100), `tenantId?`, `invoiceId?`, `dunningAttemptId?`, `status?`, `notificationType?` | `200` `{ items, meta }` | Returns masked recipient email (`recipientMasked`). |
| `POST` | `/billing/notifications/outbox/:id/requeue` | `billing.payments.manage` | **Mandatory `Idempotency-Key` header** | `{ reason: 5..500, confirmDuplicateRisk, overrideRecipientEmail? }` | `200` `{ notification, idempotentReplay }` | Only `QUARANTINED`, `AMBIGUOUS_OUTCOME` (requires `confirmDuplicateRisk: true`), or `PERMANENT_FAILED` rows. Does **not** confirm email delivery! |
| `GET` | `/audit/logs` | `audit.logs.read` | N/A | `page`, `limit` (1–200), `tenantId?`, `action?`, `resourceType?`, `actorType?`, `outcome?`, `from?`, `to?` | `200` `{ items }` (no `meta` total) | Reuses existing `platformService.listAuditLogs` for scoped financial audit history. |

---

## 5. Canonical IAM Permission Matrix (SA-07 Permissions)

All 9 permissions verified directly in `dashboard/lib/iam/canonicalCatalog.ts` (zero catalogue edits needed):

| Permission Key | Authorised Canonical Roles |
| --- | --- |
| `billing.subscriptions.read` | `platform_owner`, `super_admin`, `operations_manager`, `platform_operator`, `support_lead`, `billing_admin`, `readonly_auditor` |
| `billing.subscriptions.manage` | `platform_owner`, `super_admin`, `billing_admin` |
| `billing.invoices.manage` | `platform_owner`, `super_admin`, `billing_admin` |
| `billing.payments.manage` | `platform_owner`, `super_admin`, `billing_admin` |
| `billing.discounts.manage` | `platform_owner`, `super_admin`, `billing_admin` |
| `billing.refunds.manage` | `platform_owner`, `super_admin`, `billing_admin` |
| `billing.refunds.approve` | `platform_owner`, `super_admin`, `operations_manager` |
| `operations.exceptions.read` | `platform_owner`, `super_admin`, `operations_manager`, `technical_operator`, `compliance_auditor`, `readonly_auditor` |
| `audit.logs.read` | `platform_owner`, `super_admin`, `platform_operator`, `operations_manager`, `billing_admin`, `technical_operator`, `compliance_auditor`, `readonly_auditor` |

Note on separation of duties: `billing_admin` holds `billing.refunds.manage` (can **request** refunds/adjustments/credit notes) while `operations_manager` holds `billing.refunds.approve` (can **approve/reject**). `platform_owner` and `super_admin` hold both, yet the backend blocks self-approval and requires two distinct approvers for `REFUND` and manual refund resolutions.

---

## 6. Financial Business Rules, Invariants & Idempotency Policy

1. **Integer minor units only:** Reuse SA-06 `getCurrencyDecimals`, `parseMajorToMinorUnits`, `formatMinorToMajorInput` from `lib/catalog/catalogManagement.ts` and `formatBillingAmountParts` / `formatBillingAmount` from `lib/billing/billingMapper.ts`. Never use float arithmetic or combine amounts across ISO-4217 currencies.
2. **Idempotency lifecycle:**
   - Generate a CSPRNG key (`generateIdempotencyKey("sa07-...")`) **once per logical action draft**.
   - **Reuse the same key** when the operator manually retries an uncertain outcome (network/timeout/`5xx`/`401` refresh skipped) with the **exact same payload**.
   - Reset the key whenever the payload changes or the dialog closes after confirmed success.
   - Surface `Idempotency-Replayed: true` distinctly from a freshly executed write.
   - Never automatically retry or replay after `401` refresh (`retries: 0`, `retryOnAuthRefresh: false`).
3. **Server-authoritative state:** Never optimistically mutate balances, invoice statuses, refund statuses, or subscription statuses. Always invalidate query keys and refresh server data after confirmed mutations.
4. **Allowed subscription state matrix (`platform.rules.ts:489-519`):**
   - `TRIALING` → `ACTIVE`, `PAST_DUE`, `GRACE_PERIOD`, `CANCELLED`
   - `ACTIVE` → `PAST_DUE`, `GRACE_PERIOD`, `SUSPENDED`, `CANCELLED`
   - `PAST_DUE` → `ACTIVE`, `GRACE_PERIOD`, `SUSPENDED`, `CANCELLED`
   - `GRACE_PERIOD` → `ACTIVE`, `PAST_DUE`, `SUSPENDED`, `CANCELLED`
   - `SUSPENDED` → `ACTIVE`, `CANCELLED`
   - `CANCELLED` → *(terminal — empty set)*
   - Plan change & renewal & add-on assign allowed only in `TRIALING`, `ACTIVE`, `PAST_DUE`, `GRACE_PERIOD`.
5. **Online gateways disabled:** `PAYSTACK`, `FLUTTERWAVE`, `STRIPE` checkout initiation, `POST /billing/payments/:id/verify`, webhook replay, and gateway-backed refund execution are strictly blocked/unavailable in SA-07.

---

## 7. Unsupported or Incomplete Backend Capabilities & New Technical Debt (`TD-SA07-*`)

- **`TD-SA07-001`** — `DELETE /subscriptions/:tenantId/addons/:id` queries `platform_tenant_subscription_addons.addon_id` (not the assignment row `id`), while `mapSubscriptionDetail` only exposes `assignment.id`. Dashboard must fetch `addonId` from raw `billingApi.getSubscriptionDetail()` (severity: Low/Medium; non-blocking).
- **`TD-SA07-002`** — `renewSubscription` (`platform-plans-billing.repository.ts:3922`) throws `"Cancelled subscriptions must be reactivated before renewal."` when `status === "CANCELLED"`, contradicting `ALLOWED_SUBSCRIPTION_TRANSITIONS.CANCELLED = Set([])` which forbids reactivation (severity: Low; misleading error message).
- **`TD-SA07-003`** — Several subscription/billing mutations lack backend `Idempotency-Key` middleware (`cancel`, `suspend`, `reactivate`, `grace-period`, `addons` assign/remove, `usage`, `discounts` create), requiring strict `retries: 0`, `retryOnAuthRefresh: false`, and manual refresh on uncertain outcomes (severity: Medium; non-blocking).
- **`TD-SA07-004`** — No dedicated backend endpoints exist for: (a) trial extension / trial-end mutation independent of `createSubscription` / `reactivate`, (b) renewal schedule listing (`/billing/renewals`), (c) editing/deactivating existing discount codes or tax configs, (d) standalone credit-note application or reversal, (e) manual dunning trigger / reminder send, (f) invoice edit/draft issuance transition, (g) generic payment allocations across multiple invoices, (h) bulk financial audit pagination total (`GET /audit/logs` omits `meta.total`) (severity: Medium; documented as unavailable, never simulated).
- **`TD-SA07-005`** — `billing_notifications` outbox requeue (`POST /billing/notifications/outbox/:id/requeue`) only sets the DB row back to `PENDING`; backend `EMAIL_PROVIDER=dev` prevents external email delivery verification (severity: Low; UI explicitly warns delivery is not confirmed).

---

## 8. Inherited Technical Debt (Read-Only Backend — Carried Forward)

- **SA-03:** `TD-SA03-001`, `TD-SA03-002`, `TD-SA03-003`
- **SA-04:** `TD-SA04-001` – `TD-SA04-007`
- **SA-05:** `TD-SA05-001` – `TD-SA05-008`
- **SA-06:** `TD-SA06-001` – `TD-SA06-005`

---

## 9. Proposed SA-07 Implementation Scope (Strictly `dashboard/`)

1. Create `lib/billing/billingManagement.ts` (reusing SA-06 money helpers + `platformApiClient.generateIdempotencyKey` — zero duplicate money utility; subscription transition rules, non-gateway provider guards, refund/adjustment SoD helpers, idempotency draft manager, sanitized error mapping).
2. Create `lib/api/platformBillingApi.ts` (strict `.strict()` request & `.strip()` response Zod schemas, shared `platformApiClient` exclusively, zero gateway providers allowed, mandatory `Idempotency-Key`, `retries: 0`, `retryOnAuthRefresh: false`).
3. Fix both remaining dynamic route `generateStaticParams()` files (`SA-GAP-008`):
   - `app/subscriptions/[subscriptionId]/page.tsx`
   - `app/organizations/[organizationId]/subscription/page.tsx`
4. Create modular action & panel components under `components/billing/actions/`:
   - `BillingActionErrorBanner.tsx` (CSRF precedence, `Idempotency-Replayed` badge, uncertain-outcome refresh guidance, rate-limit countdown)
   - `SubscriptionActionsPanels.tsx` (Create/Activate Subscription modal + lifecycle transition/change-plan/renew/cancel/suspend/reactivate/grace-period/assign-addon/remove-addon/update-usage panel & modals)
   - `InvoiceAndTaxActionsPanels.tsx` (Tax configs viewer/creator modal + Generate Invoice modal + Void Invoice modal + Invoice action launcher)
   - `NonGatewayPaymentActionsPanels.tsx` (Record `BANK_TRANSFER`/`MANUAL_RECONCILED` pending payment + Manual Bank Reconciliation + Record Failed Non-Gateway Payment — zero online gateway options!)
   - `RefundAdjustmentCreditActionsPanels.tsx` (Request Refund + Dual-Approval Decide Refund + Manual Resolution Request/Decide + Request/Decide Adjustment + Issue Credit Note + Create Discount Code)
   - `BillingOutboxAndAuditPanels.tsx` (Billing Notification Outbox table + Requeue modal + Scoped Read-Only Financial Audit Trail panel)
5. Wire cleanly into existing live views **without** adding direct `platformApiClient.(post|put|patch|delete)` calls or forbidden literals into the guarded Phase 87U/V/W files:
   - `SubscriptionsHubLiveView.tsx` (Create Subscription trigger + Financial Audit tab/section + Tax Configs drawer link)
   - `SubscriptionDetailLiveView.tsx` (Subscription lifecycle/addon/usage actions panel + Financial Audit section)
   - `OrganizationSubscriptionLiveView.tsx` (Links/launcher to Subscription creation or management panel)
   - `OrganizationDetailsLiveView.tsx` (Clean link in `subscription` tab to full subscription management page)
   - `InvoicesLedgerLiveView.tsx` (Generate Invoice, Manage Tax Configs, Void/Non-Gateway Payment/Adjustment/Credit-Note actions)
   - `PaymentsMonitoringLiveView.tsx` (Render `<PaymentNonGatewayActions />` clearly labeled for `BANK_TRANSFER` / `MANUAL_RECONCILED` only, keeping forbidden strings absent so `billing-foundation-integration.test.ts` stays 100% intact)
   - `BillingRefundsLiveView.tsx` (Render `<RefundActionsBar />` & per-row Decide / Manual Resolution modals)
   - `BillingAdjustmentsLiveView.tsx` (Render `<AdjustmentActionsBar />` & per-row Decide modal)
   - `BillingCreditNotesLiveView.tsx` (Render `<IssueCreditNoteAction />`)
   - `BillingDunningLiveView.tsx` (Render `<BillingNotificationOutboxPanel />`)
   - `DiscountsLiveView.tsx` (Render `<CreateDiscountAction />`)
6. Add comprehensive unit, contract, and financial-integrity test suite `tests/platform-sa07-billing.test.ts`.
7. Execute `npx tsc --noEmit`, `npm test`, ESLint across all changed/created files, `npm run build`, and isolated live Chrome Playwright verification (`sms_sa07_e2e_tmp`, Redis DB `10`, isolated ports, strict cleanup).
8. Write `docs/PHASE_SA_07_COMPLETION_REPORT.md` and stop before SA-08.

**Explicitly Deferred:** Online payment gateways (`PAYSTACK`, `FLUTTERWAVE`, `STRIPE`), gateway verification/refunds/webhooks, checkout URLs, bank APIs, Tenant Dashboard, backend edits, database migrations, SA-08 approvals/exceptions dedicated pages, communications, support, general audit-logs module, system health, integrations, settings.
