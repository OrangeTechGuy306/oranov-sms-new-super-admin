import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it, beforeEach, afterEach } from "node:test";
import { platformApiClient } from "@/lib/api/platformApiClient";
import { PlatformApiError } from "@/lib/api/dataSource";
import {
  platformBillingApi,
  createSubscriptionRequestSchema,
  generateInvoiceRequestSchema,
  initiateNonGatewayPaymentRequestSchema,
  recordFailedNonGatewayPaymentRequestSchema,
  reconcileManualPaymentRequestSchema,
  requestRefundRequestSchema,
  createBillingAdjustmentRequestSchema,
  createCreditNoteRequestSchema,
  createDiscountCodeRequestSchema,
} from "@/lib/api/platformBillingApi";
import {
  ALLOWED_SUBSCRIPTION_TRANSITIONS,
  BILLING_MUTATION_PERMISSIONS,
  assertSameCurrencyCode,
  canRequeueNotificationStatus,
  evaluateAdjustmentDecisionUiEligibility,
  evaluateRefundDecisionUiEligibility,
  evaluateRefundManualResolutionUiEligibility,
  formatBasisPointsAsPercent,
  formatMinorToMajorInput,
  getCurrencyDecimals,
  getSubscriptionAvailableActions,
  isNonGatewayProvider,
  isOnlineGatewayProvider,
  isValidSubscriptionLifecycleTransition,
  normalizeManualBankReference,
  parseMajorToMinorUnits,
  parsePercentToBasisPoints,
  parsePositiveMajorToMinorUnits,
  resolveLogicalIdempotencyKey,
  sanitizeBillingMutationError,
} from "@/lib/billing/billingManagement";
import { ACTIVE_CANONICAL_PERMISSION_KEYS } from "@/lib/iam/canonicalCatalog";

const TENANT_ID = "0193a1b2-c3d4-7000-8000-000000000001";
const INVOICE_ID = "0193a1b2-c3d4-7000-8000-000000000002";
const PAYMENT_ID = "0193a1b2-c3d4-7000-8000-000000000003";
const REFUND_ID = "0193a1b2-c3d4-7000-8000-000000000004";
const ADJUSTMENT_ID = "0193a1b2-c3d4-7000-8000-000000000005";
const ADDON_ID = "0193a1b2-c3d4-7000-8000-000000000006";
const NOTIF_ID = "0193a1b2-c3d4-7000-8000-000000000007";
const USER_A = "0193a1b2-c3d4-7000-8000-0000000000aa";
const USER_B = "0193a1b2-c3d4-7000-8000-0000000000bb";
const NOW_ISO = "2026-12-30T18:00:00.000Z";

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...headers,
    },
  });
}

function envelope(data: unknown) {
  return {
    success: true,
    data,
    timestamp: NOW_ISO,
  };
}

function makeInvoiceDto(overrides: Record<string, unknown> = {}) {
  return {
    id: INVOICE_ID,
    tenantId: TENANT_ID,
    invoiceNumber: "INV-2026-0001",
    billingCycle: "MONTHLY",
    periodStart: NOW_ISO,
    periodEnd: "2027-01-30T18:00:00.000Z",
    dueAt: "2027-01-13T18:00:00.000Z",
    currency: "NGN",
    subtotalMinor: 1000000,
    discountTotalMinor: 0,
    taxTotalMinor: 75000,
    adjustmentTotalMinor: 0,
    totalMinor: 1075000,
    amountPaidMinor: 0,
    amountRefundedMinor: 0,
    creditAppliedMinor: 0,
    balanceDueMinor: 1075000,
    status: "ISSUED",
    discountCodeId: null,
    taxConfigId: null,
    notes: null,
    issuedAt: NOW_ISO,
    paidAt: null,
    voidedAt: null,
    voidReason: null,
    createdBy: USER_A,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

function makePaymentDto(overrides: Record<string, unknown> = {}) {
  return {
    id: PAYMENT_ID,
    tenantId: TENANT_ID,
    invoiceId: INVOICE_ID,
    provider: "BANK_TRANSFER",
    providerReference: "PLAT-BANK_TRANSFER-001",
    providerTransactionId: null,
    checkoutUrl: null,
    currency: "NGN",
    amountMinor: 1075000,
    status: "PENDING",
    failureCode: null,
    failureReason: null,
    verifiedByWebhook: false,
    verifiedAt: null,
    reconciledAt: null,
    reconciledBy: null,
    createdBy: USER_A,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

function makeRefundDto(overrides: Record<string, unknown> = {}) {
  return {
    id: REFUND_ID,
    tenantId: TENANT_ID,
    paymentId: PAYMENT_ID,
    invoiceId: INVOICE_ID,
    currency: "NGN",
    amountMinor: 250000,
    reason: "Duplicate bank transfer overpayment",
    status: "PENDING_APPROVAL",
    providerRefundId: null,
    approvalId: "0193a1b2-c3d4-7000-8000-000000000099",
    requestedBy: USER_A,
    approvedBy: null,
    processedAt: null,
    failureReason: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

describe("Phase SA-07 — Subscriptions, Billing & Non-Gateway Financial Operations", () => {
  const originalFetch = globalThis.fetch;
  const originalDocument = (globalThis as { document?: unknown }).document;
  let capturedCalls: Array<{
    url: string;
    method: string;
    headers: Record<string, string>;
    body: unknown;
  }> = [];

  beforeEach(() => {
    capturedCalls = [];
    platformApiClient.resetAuthState();
    platformApiClient.setAccessToken(null);
    platformApiClient.configureAuthHandlers({});
    (globalThis as { document?: { cookie: string } }).document = {
      cookie: "sms_platform_csrf=test_csrf_token_sa07_abcdef",
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
  });

  function installMockFetch(
    handler: (
      url: string,
      init: RequestInit,
      callIndex: number
    ) => Response | Promise<Response>
  ) {
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      const headers: Record<string, string> = {};
      if (init?.headers) {
        const h = new Headers(init.headers);
        h.forEach((v, k) => {
          headers[k.toLowerCase()] = v;
        });
      }
      let parsedBody: unknown = undefined;
      if (typeof init?.body === "string" && init.body) {
        parsedBody = JSON.parse(init.body);
      }
      const idx = capturedCalls.length;
      capturedCalls.push({ url, method, headers, body: parsedBody });
      return handler(url, init ?? {}, idx);
    }) as typeof fetch;
  }

  describe("1. Monetary Precision, Currency Separation & Basis Points", () => {
    it("parses and round-trips 0, 2, and 3 decimal ISO-4217 currencies without float drift", () => {
      assert.equal(getCurrencyDecimals("JPY"), 0);
      assert.equal(getCurrencyDecimals("NGN"), 2);
      assert.equal(getCurrencyDecimals("KWD"), 3);

      const ngn = parsePositiveMajorToMinorUnits("10750.99", "NGN");
      assert.deepEqual(ngn, { ok: true, minor: 1075099 });
      assert.equal(formatMinorToMajorInput(1075099, "NGN"), "10750.99");

      const jpy = parseMajorToMinorUnits("1500", "JPY");
      assert.deepEqual(jpy, { ok: true, minor: 1500 });
      assert.equal(formatMinorToMajorInput(1500, "JPY"), "1500");

      const kwd = parseMajorToMinorUnits("12.345", "KWD");
      assert.deepEqual(kwd, { ok: true, minor: 12345 });
      assert.equal(formatMinorToMajorInput(12345, "KWD"), "12.345");
    });

    it("rejects zero, negative, extra-decimal, non-numeric, and overflow amounts", () => {
      assert.equal(parsePositiveMajorToMinorUnits("0", "NGN").ok, false);
      assert.equal(parsePositiveMajorToMinorUnits("-10", "NGN").ok, false);
      assert.equal(parseMajorToMinorUnits("10.123", "NGN").ok, false);
      assert.equal(parseMajorToMinorUnits("10.5", "JPY").ok, false);
      assert.equal(parseMajorToMinorUnits("abc", "USD").ok, false);
      assert.equal(parseMajorToMinorUnits("99999999999999999", "NGN").ok, false);
    });

    it("handles basis points accurately and checks currency equality strictly", () => {
      assert.deepEqual(parsePercentToBasisPoints("7.5"), {
        ok: true,
        basisPoints: 750,
      });
      assert.deepEqual(parsePercentToBasisPoints("100"), {
        ok: true,
        basisPoints: 10000,
      });
      assert.equal(parsePercentToBasisPoints("100.01").ok, false);
      assert.equal(parsePercentToBasisPoints("-5").ok, false);
      assert.equal(formatBasisPointsAsPercent(750), "7.50%");
      assert.equal(formatBasisPointsAsPercent(1000), "10%");
      assert.equal(assertSameCurrencyCode("ngn", "NGN"), true);
      assert.equal(assertSameCurrencyCode("NGN", "GBP"), false);
      assert.equal(assertSameCurrencyCode(null, "NGN"), false);
    });
  });

  describe("2. Subscription Lifecycle Rules & Strict Schema Guards", () => {
    it("mirrors backend ALLOWED_SUBSCRIPTION_TRANSITIONS and treats CANCELLED as terminal", () => {
      assert.deepEqual(ALLOWED_SUBSCRIPTION_TRANSITIONS.CANCELLED, []);
      assert.equal(isValidSubscriptionLifecycleTransition("ACTIVE", "SUSPENDED"), true);
      assert.equal(isValidSubscriptionLifecycleTransition("SUSPENDED", "ACTIVE"), true);
      assert.equal(isValidSubscriptionLifecycleTransition("CANCELLED", "ACTIVE"), false);
      assert.equal(isValidSubscriptionLifecycleTransition("TRIALING", "SUSPENDED"), false);

      const cancelled = getSubscriptionAvailableActions("CANCELLED");
      assert.equal(cancelled.isTerminalCancelled, true);
      assert.equal(cancelled.canReactivate, false);
      assert.equal(cancelled.canRenew, false);
      assert.equal(cancelled.canChangePlan, false);
      assert.equal(cancelled.canAssignAddon, false);

      const activeEoc = getSubscriptionAvailableActions("ACTIVE", true);
      assert.equal(activeEoc.canCancelEndOfCycle, false);
      assert.equal(activeEoc.canCancelImmediate, true);
      assert.equal(activeEoc.canSuspend, true);
    });

    it("strictly blocks online gateways, callbackUrl, bypass flags, and invalid financial inputs", () => {
      for (const gw of ["PAYSTACK", "FLUTTERWAVE", "STRIPE"]) {
        assert.equal(isOnlineGatewayProvider(gw), true);
        assert.equal(isNonGatewayProvider(gw), false);
        assert.equal(
          initiateNonGatewayPaymentRequestSchema.safeParse({
            invoiceId: INVOICE_ID,
            provider: gw,
          }).success,
          false
        );
        assert.equal(
          recordFailedNonGatewayPaymentRequestSchema.safeParse({
            invoiceId: INVOICE_ID,
            provider: gw,
            failureCode: "ERR",
            failureReason: "Testing rejection",
          }).success,
          false
        );
      }

      // callbackUrl strictly rejected
      assert.equal(
        initiateNonGatewayPaymentRequestSchema.safeParse({
          invoiceId: INVOICE_ID,
          provider: "BANK_TRANSFER",
          callbackUrl: "https://example.test/cb",
        }).success,
        false
      );

      // issueCreditNote: false rejected
      assert.equal(
        requestRefundRequestSchema.safeParse({
          paymentId: PAYMENT_ID,
          amountMinor: 1000,
          reason: "Valid refund reason",
          issueCreditNote: false,
        }).success,
        false
      );

      // autoRequestApproval: false rejected
      assert.equal(
        createBillingAdjustmentRequestSchema.safeParse({
          invoiceId: INVOICE_ID,
          adjustmentType: "CREDIT",
          amountMinor: 1000,
          reason: "Adjustment reason",
          autoRequestApproval: false,
        }).success,
        false
      );

      // applyToInvoice: true requires invoiceId
      assert.equal(
        createCreditNoteRequestSchema.safeParse({
          tenantId: TENANT_ID,
          amountMinor: 1000,
          reason: "Missing invoice link",
          applyToInvoice: true,
        }).success,
        false
      );

      // FIXED_MINOR discount requires currency; PERCENTAGE capped at 10000
      assert.equal(
        createDiscountCodeRequestSchema.safeParse({
          code: "FIX100",
          name: "Fixed discount",
          discountType: "FIXED_MINOR",
          amount: 10000,
        }).success,
        false
      );
      assert.equal(
        createDiscountCodeRequestSchema.safeParse({
          code: "PCT200",
          name: "Too large percent",
          discountType: "PERCENTAGE",
          amount: 10001,
        }).success,
        false
      );

      // Extra unknown fields rejected (.strict())
      assert.equal(
        createSubscriptionRequestSchema.safeParse({
          tenantId: TENANT_ID,
          planId: "plan_starter",
          reason: "Initial setup",
          bypassValidation: true,
        }).success,
        false
      );

      // Inverted invoice service period rejected
      assert.equal(
        generateInvoiceRequestSchema.safeParse({
          tenantId: TENANT_ID,
          periodStart: "2027-02-01T00:00:00.000Z",
          periodEnd: "2027-01-01T00:00:00.000Z",
        }).success,
        false
      );

      // Manual bank reference normalization matches backend
      const recon = reconcileManualPaymentRequestSchema.parse({
        bankReference: "  nibss   nip-2026-01  ",
        amountMinor: 1075000,
        currency: "ngn",
        notes: "Confirmed on bank statement 2026-12-30.",
      });
      assert.equal(recon.bankReference, "NIBSS NIP-2026-01");
      assert.equal(recon.currency, "NGN");
      assert.equal(normalizeManualBankReference("  abc   def "), "ABC DEF");
    });
  });

  describe("3. Separation of Duties, Idempotency Drafts & Error Sanitization", () => {
    it("enforces SoD checks and blocks online gateway refund approval in UI helpers", () => {
      assert.equal(
        evaluateRefundDecisionUiEligibility({
          status: "PENDING_APPROVAL",
          provider: "BANK_TRANSFER",
          requestedBy: USER_A,
          actorUserId: USER_A,
          canApprove: true,
        }).allowed,
        false
      );
      assert.equal(
        evaluateRefundDecisionUiEligibility({
          status: "PENDING_APPROVAL",
          provider: "PAYSTACK",
          requestedBy: USER_A,
          actorUserId: USER_B,
          canApprove: true,
        }).allowed,
        false
      );
      assert.equal(
        evaluateRefundDecisionUiEligibility({
          status: "PENDING_APPROVAL",
          provider: "BANK_TRANSFER",
          requestedBy: USER_A,
          actorUserId: USER_B,
          canApprove: true,
        }).allowed,
        true
      );
      assert.equal(
        evaluateRefundManualResolutionUiEligibility({
          status: "PENDING_APPROVAL",
          canRequest: true,
        }).allowed,
        false
      );
      assert.equal(
        evaluateRefundManualResolutionUiEligibility({
          status: "PROCESSING",
          canRequest: true,
        }).allowed,
        true
      );
      assert.equal(
        evaluateAdjustmentDecisionUiEligibility({
          status: "PENDING_APPROVAL",
          requestedBy: USER_A,
          actorUserId: USER_A,
          canApprove: true,
        }).allowed,
        false
      );
      assert.equal(canRequeueNotificationStatus("SENT"), false);
      assert.equal(canRequeueNotificationStatus("QUARANTINED"), true);
      assert.equal(canRequeueNotificationStatus("AMBIGUOUS_OUTCOME"), true);
      assert.equal(canRequeueNotificationStatus("PERMANENT_FAILED"), true);
    });

    it("reuses Idempotency-Key for identical logical retries and rotates on payload changes", () => {
      const first = resolveLogicalIdempotencyKey(null, '{"amount":100}', "sa07-inv");
      const retry = resolveLogicalIdempotencyKey(first, '{"amount":100}', "sa07-inv");
      const changed = resolveLogicalIdempotencyKey(first, '{"amount":200}', "sa07-inv");
      assert.equal(retry.key, first.key);
      assert.notEqual(changed.key, first.key);
    });

    it("distinguishes CSRF 403, SoD 403, Idempotency 409, retrySkipped 401, and scrubs secrets", () => {
      const csrfErr = sanitizeBillingMutationError(
        new PlatformApiError("CSRF mismatch", 403, "FORBIDDEN", undefined, {
          reasonCode: "CSRF_TOKEN_MISMATCH",
        })
      );
      assert.equal(csrfErr.isCsrfError, true);
      assert.equal(csrfErr.isPermissionDenied, false);

      const sodErr = sanitizeBillingMutationError(
        new PlatformApiError(
          "Separation of duties violation: requester cannot approve their own refund.",
          403,
          "FORBIDDEN"
        )
      );
      assert.equal(sodErr.isSodViolation, true);

      const idemErr = sanitizeBillingMutationError(
        new PlatformApiError(
          "Idempotency-Key cannot be reused with a different payload.",
          409,
          "IDEMPOTENCY_KEY_CONFLICT"
        )
      );
      assert.equal(idemErr.isIdempotencyConflict, true);

      const skippedErr = sanitizeBillingMutationError(
        new PlatformApiError("Session refreshed", 401, "SESSION_EXPIRED", undefined, undefined, {
          retrySkipped: true,
        })
      );
      assert.equal(skippedErr.isRefreshRetrySkipped, true);
      assert.equal(skippedErr.isUncertainOutcome, true);

      const leakedErr = sanitizeBillingMutationError(
        new Error(
          "DB fail postgres://admin:supersecret@localhost/db Bearer tok12345 $argon2id$v=19$secret"
        )
      );
      assert.equal(leakedErr.message.includes("supersecret"), false);
      assert.equal(leakedErr.message.includes("tok12345"), false);
      assert.equal(leakedErr.message.includes("argon2id"), false);
    });
  });

  describe("4. Integration Tests: Headers, Replay, Zero Auto-Retry & No Post-Refresh Replay", () => {
    it("sends X-CSRF-Token + Idempotency-Key and surfaces Idempotency-Replayed header", async () => {
      installMockFetch((_url, _init, idx) =>
        jsonResponse(
          envelope({
            invoice: makeInvoiceDto(),
            lineItems: [],
            idempotentReplay: idx === 1,
          }),
          idx === 0 ? 201 : 200,
          idx === 1 ? { "idempotency-replayed": "true" } : {}
        )
      );

      const first = await platformBillingApi.generateInvoice(
        { tenantId: TENANT_ID, dueInDays: 14 },
        "sa07-inv-key-0001"
      );
      const second = await platformBillingApi.generateInvoice(
        { tenantId: TENANT_ID, dueInDays: 14 },
        "sa07-inv-key-0001"
      );

      assert.equal(first.idempotentReplay, false);
      assert.equal(second.idempotentReplay, true);
      assert.equal(capturedCalls[0]?.method, "POST");
      assert.equal(capturedCalls[0]?.headers["x-csrf-token"], "test_csrf_token_sa07_abcdef");
      assert.equal(capturedCalls[0]?.headers["idempotency-key"], "sa07-inv-key-0001");
      assert.ok(capturedCalls[0]?.url.endsWith("/billing/invoices"));
    });

    it("strips unexpected credential/secret fields from payment and refund responses", async () => {
      installMockFetch((url) => {
        if (url.includes("/payments/checkout")) {
          return jsonResponse(
            envelope({
              payment: {
                ...makePaymentDto(),
                idempotencyKey: "SECRET_IDEM_LEAK",
                rawProviderResponse: { secret: "sk_live_leak" },
              },
              idempotentReplay: false,
            }),
            201
          );
        }
        if (url.includes("/payments/") && url.endsWith("/reconcile")) {
          return jsonResponse(
            envelope({
              ...makePaymentDto({
                status: "SUCCEEDED",
                providerTransactionId: "NIBSS-001",
                reconciledAt: NOW_ISO,
                reconciledBy: USER_B,
              }),
              rawProviderResponse: { bankDump: "secret" },
            })
          );
        }
        return jsonResponse(envelope(makeRefundDto()), 201);
      });

      const created = await platformBillingApi.initiateNonGatewayPayment(
        { invoiceId: INVOICE_ID, provider: "BANK_TRANSFER" },
        "sa07-pay-key-0001"
      );
      assert.equal("idempotencyKey" in created.data.payment, false);
      assert.equal("rawProviderResponse" in created.data.payment, false);
      assert.equal(created.data.payment.verifiedByWebhook, false);

      const reconciled = await platformBillingApi.reconcileManualPayment(
        PAYMENT_ID,
        {
          bankReference: "  nibss-001 ",
          amountMinor: 1075000,
          currency: "NGN",
          notes: "Bank transfer matched statement.",
        },
        "sa07-recon-key-0001"
      );
      assert.equal("rawProviderResponse" in reconciled.data, false);
      assert.equal(reconciled.data.status, "SUCCEEDED");
      assert.equal(reconciled.data.verifiedByWebhook, false);
    });

    it("routes DELETE add-on using addonId and never retries financial writes on 503 or 401 refresh", async () => {
      installMockFetch((url) => {
        if (url.includes("/addons/")) {
          return jsonResponse(
            envelope({
              id: "0193a1b2-c3d4-7000-8000-000000000077",
              tenantId: TENANT_ID,
              addonId: ADDON_ID,
              quantity: 1,
              unitPriceMinor: 50000,
              currency: "NGN",
              status: "CANCELLED",
              activatedAt: NOW_ISO,
              expiresAt: null,
              cancelledAt: NOW_ISO,
              updatedAt: NOW_ISO,
            })
          );
        }
        return jsonResponse({ message: "Service unavailable", code: "SERVICE_UNAVAILABLE" }, 503);
      });

      await platformBillingApi.removeTenantAddon(TENANT_ID, ADDON_ID);
      assert.ok(capturedCalls[0]?.url.endsWith(`/subscriptions/${TENANT_ID}/addons/${ADDON_ID}`));
      assert.equal(capturedCalls[0]?.method, "DELETE");

      capturedCalls = [];
      await assert.rejects(() =>
        platformBillingApi.voidInvoice(INVOICE_ID, "Void duplicate", "sa07-void-key-0001")
      );
      // Strictly 1 attempt — zero automatic retry on 503
      assert.equal(capturedCalls.length, 1);

      // Zero automatic replay after 401 refresh
      let refreshCount = 0;
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          return true;
        },
      });
      installMockFetch(() =>
        jsonResponse({ message: "Unauthorized", code: "AUTHENTICATION_REQUIRED" }, 401)
      );
      capturedCalls = [];
      await assert.rejects(
        () =>
          platformBillingApi.requestRefund(
            {
              paymentId: PAYMENT_ID,
              amountMinor: 10000,
              reason: "Testing no post-refresh replay",
            },
            "sa07-ref-key-0001"
          ),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 401 &&
          err.retrySkipped === true
      );
      assert.equal(refreshCount, 1);
      assert.equal(capturedCalls.length, 1);
    });

    it("handles dual-approval 202 refund decision, adjustment decision, credit note, and outbox requeue", async () => {
      installMockFetch((url) => {
        if (url.endsWith(`/refunds/${REFUND_ID}/decide`)) {
          return jsonResponse(
            envelope({ refund: makeRefundDto(), creditNote: null }),
            202
          );
        }
        if (url.endsWith(`/adjustments/${ADJUSTMENT_ID}/decide`)) {
          return jsonResponse(
            envelope({
              id: ADJUSTMENT_ID,
              tenantId: TENANT_ID,
              invoiceId: INVOICE_ID,
              adjustmentType: "CREDIT",
              currency: "NGN",
              amountMinor: 50000,
              reason: "Service credit",
              approvalId: null,
              status: "APPLIED",
              requestedBy: USER_A,
              approvedBy: USER_B,
              appliedAt: NOW_ISO,
              createdAt: NOW_ISO,
              updatedAt: NOW_ISO,
            })
          );
        }
        if (url.endsWith("/notifications/outbox/" + NOTIF_ID + "/requeue")) {
          return jsonResponse(
            envelope({
              notification: {
                id: NOTIF_ID,
                tenantId: TENANT_ID,
                invoiceId: INVOICE_ID,
                dunningAttemptId: null,
                notificationType: "DUNNING_PAYMENT_FAILED",
                channel: "EMAIL",
                recipientMasked: "bi***@school.test",
                subject: "Payment failed",
                bodyTemplateKey: "dunning_failed",
                status: "PENDING",
                attemptCount: 1,
                maxAttempts: 5,
                nextAttemptAt: NOW_ISO,
                providerName: null,
                providerMessageId: null,
                lastErrorCode: null,
                lastErrorMessage: null,
                correlationId: null,
                sentAt: null,
                createdAt: NOW_ISO,
                updatedAt: NOW_ISO,
              },
              idempotentReplay: false,
            })
          );
        }
        return jsonResponse(envelope({}));
      });

      const firstApprove = await platformBillingApi.decideRefund(
        REFUND_ID,
        { decision: "APPROVE", comment: "First independent review approved" },
        "sa07-refdec-0001"
      );
      assert.equal(firstApprove.meta.status, 202);
      assert.equal(firstApprove.data.refund.status, "PENDING_APPROVAL");

      const adj = await platformBillingApi.decideAdjustment(
        ADJUSTMENT_ID,
        { decision: "APPROVE", comment: "Verified invoice discount" },
        "sa07-adjdec-0001"
      );
      assert.equal(adj.data.status, "APPLIED");

      const req = await platformBillingApi.requeueBillingNotification(
        NOTIF_ID,
        { reason: "Retry after mailbox fix", confirmDuplicateRisk: true },
        "sa07-requeue-0001"
      );
      assert.equal(req.data.notification.status, "PENDING");
    });
  });

  describe("5. Static Boundary, Dynamic Routing & Canonical IAM Audits", () => {
    it("confirms all SA-07 permissions exist as active canonical IAM keys", () => {
      for (const perm of Object.values(BILLING_MUTATION_PERMISSIONS)) {
        assert.equal(
          ACTIVE_CANONICAL_PERMISSION_KEYS.has(perm),
          true,
          `Permission "${perm}" must exist in canonicalCatalog.ts`
        );
      }
    });

    it("removes fixture generateStaticParams from subscription dynamic routes", () => {
      const subDetailPage = fs.readFileSync(
        path.join(process.cwd(), "app/subscriptions/[subscriptionId]/page.tsx"),
        "utf8"
      );
      const orgSubPage = fs.readFileSync(
        path.join(
          process.cwd(),
          "app/organizations/[organizationId]/subscription/page.tsx"
        ),
        "utf8"
      );
      for (const [name, content] of [
        ["app/subscriptions/[subscriptionId]/page.tsx", subDetailPage],
        ["app/organizations/[organizationId]/subscription/page.tsx", orgSubPage],
      ] as const) {
        const codeOnly = content.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
        assert.equal(
          codeOnly.includes("generateStaticParams"),
          false,
          `${name} must not export generateStaticParams`
        );
        assert.equal(content.includes("INITIAL_SUBSCRIPTIONS"), false);
        assert.equal(content.includes("INITIAL_ORGANIZATIONS"), false);
        assert.equal(content.includes("EXTENDED_P05_ORGANIZATIONS"), false);
        assert.equal(content.includes("<Suspense"), true);
      }
    });

    it("verifies zero browser storage, zero mock store, zero direct fetch, and zero any across SA-07 files", () => {
      const files = [
        "lib/billing/billingManagement.ts",
        "lib/api/platformBillingApi.ts",
        "components/billing/actions/BillingActionErrorBanner.tsx",
        "components/billing/actions/SubscriptionActionsPanels.tsx",
        "components/billing/actions/InvoiceAndTaxActionsPanels.tsx",
        "components/billing/actions/NonGatewayPaymentActionsPanels.tsx",
        "components/billing/actions/RefundAdjustmentCreditActionsPanels.tsx",
        "components/billing/actions/BillingOutboxAndAuditPanels.tsx",
      ];
      for (const rel of files) {
        const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
        const codeOnly = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
        assert.equal(codeOnly.includes("localStorage"), false, `${rel} must not use localStorage`);
        assert.equal(codeOnly.includes("sessionStorage"), false, `${rel} must not use sessionStorage`);
        assert.equal(codeOnly.includes("usePlatformStore"), false, `${rel} must not use PlatformStore`);
        assert.equal(codeOnly.includes("initial-data"), false, `${rel} must not import fixtures`);
        assert.equal(codeOnly.includes("dangerouslySetInnerHTML"), false, `${rel} must not use raw HTML`);
        assert.equal(/\bfetch\s*\(/.test(codeOnly), false, `${rel} must use platformApiClient only`);
        assert.equal(/(:\s*any\b|\bas\s+any\b|<\s*any\s*>)/.test(codeOnly), false, `${rel} must not use any`);
        assert.equal(codeOnly.includes(".passthrough("), false, `${rel} must not use .passthrough()`);
      }
    });
  });
});
