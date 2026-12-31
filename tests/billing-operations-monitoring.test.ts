import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { billingApi, BILLING_ENDPOINTS } from "@/lib/api/billingApi";
import {
  billingListExceptionsResponseSchema,
  billingListRefundsResponseSchema,
  billingListWebhooksResponseSchema,
  billingReconciliationResponseSchema,
  billingSanitizedPaymentDtoSchema,
  type BillingAdjustmentItemDto,
  type BillingCreditNoteItemDto,
  type BillingDunningListItemDto,
  type BillingExceptionListItemDto,
  type BillingPaymentDirectoryItemDto,
  type BillingReconciliationResponseDto,
  type BillingRefundItemDto,
  type BillingWebhookEventItemDto,
} from "@/lib/api/billingContracts";
import {
  PlatformApiError,
  withPlatformDataSourceMode,
} from "@/lib/api/dataSource";
import { platformApiClient } from "@/lib/api/platformApiClient";
import {
  classifyPaymentDisplayState,
  mapPaymentDetail,
  mapPaymentDirectoryItem,
  summarizePaymentsPageCounts,
} from "@/lib/billing/billingMapper";
import {
  BILLING_RECONCILIATION_DISCLAIMER,
  PAYSTACK_FLUTTERWAVE_REFUND_WARNING,
  classifyAdjustmentStatus,
  classifyCreditNoteStatus,
  classifyDunningStatus,
  classifyExceptionSeverity,
  classifyExceptionStatus,
  classifyRefundStatus,
  classifyWebhookProcessingState,
  mapAdjustmentItem,
  mapBillingExceptionItem,
  mapCreditNoteItem,
  mapDunningItem,
  mapReconciliationViewModel,
  mapRefundItem,
  mapWebhookEventItem,
  validateBillingChannelInput,
  validateBillingRefTokenInput,
  validateBillingSourceResourceTypeInput,
  validateBillingUpperCodeInput,
} from "@/lib/billing/billingOperationsMapper";
import {
  canReadBillingAdjustments,
  canReadBillingCreditNotes,
  canReadBillingDunning,
  canReadBillingExceptions,
  canReadBillingPayments,
  canReadBillingReconciliation,
  canReadBillingRefunds,
  canReadBillingWebhooks,
} from "@/lib/billing/billingPermissions";
import { INITIAL_PLATFORM_ROLES } from "@/lib/iam/fixtures";
import {
  evaluatePlatformRouteAccess,
  getAccessiblePlatformNavigation,
} from "@/lib/iam/rbac";
import {
  BillingCountStatCard,
  BillingReconciliationDisclaimer,
  BillingStatusBreakdownChips,
  BillingUncertainWarning,
} from "@/components/billing/BillingOperationsShared";
import { BillingReconciliationCurrencyCard } from "@/components/billing/BillingReconciliationLiveView";
import { BillingStatusBadge } from "@/components/billing/BillingShared";

const TENANT_ID = "01950000-0000-7000-8000-000000000101";
const INVOICE_ID = "01950000-0000-7000-8000-000000000102";
const PAYMENT_ID = "01950000-0000-7000-8000-000000000103";
const REFUND_ID = "01950000-0000-7000-8000-000000000104";
const ADJ_ID = "01950000-0000-7000-8000-000000000105";
const CN_ID = "01950000-0000-7000-8000-000000000106";
const DUNNING_ID = "01950000-0000-7000-8000-000000000107";
const WEBHOOK_ID = "01950000-0000-7000-8000-000000000108";
const EXC_ID = "01950000-0000-7000-8000-000000000109";
const ACTOR_A = "01950000-0000-7000-8000-000000000110";
const ACTOR_B = "01950000-0000-7000-8000-000000000111";
const NOW_ISO = "2026-12-27T14:00:00.000Z";

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function envelope(data: unknown) {
  return { success: true, data, timestamp: NOW_ISO };
}

function makePaginationMeta(overrides: Partial<{
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}> = {}) {
  return {
    total: 1,
    page: 1,
    limit: 25,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false,
    ...overrides,
  };
}

function makeWebhookDto(
  overrides: Partial<BillingWebhookEventItemDto> = {}
): BillingWebhookEventItemDto {
  return {
    id: WEBHOOK_ID,
    provider: "PAYSTACK",
    externalEventId: "evt_paystack_001",
    eventType: "charge.success",
    providerReference: "REF-87V-001",
    signatureValid: true,
    processingStatus: "PROCESSED",
    processingOutcome: "PROCESSED",
    errorMessage: null,
    receivedAt: NOW_ISO,
    processedAt: NOW_ISO,
    relatedPayment: {
      id: PAYMENT_ID,
      tenantId: TENANT_ID,
      invoiceId: INVOICE_ID,
      providerReference: "REF-87V-001",
      status: "SUCCEEDED",
      currency: "NGN",
      amountMinor: 250000,
    },
    ...overrides,
  };
}

function makeRefundDto(
  overrides: Partial<BillingRefundItemDto> = {}
): BillingRefundItemDto {
  return {
    id: REFUND_ID,
    tenantId: TENANT_ID,
    paymentId: PAYMENT_ID,
    invoiceId: INVOICE_ID,
    currency: "NGN",
    amountMinor: 50000,
    reason: "Duplicate billing adjustment",
    status: "PROCESSING",
    providerRefundId: null,
    processedAt: null,
    failureReason: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    organization: {
      id: TENANT_ID,
      name: "Unity College",
      slug: "unity-college",
    },
    payment: {
      id: PAYMENT_ID,
      provider: "PAYSTACK",
      providerReference: "REF-87V-001",
      status: "SUCCEEDED",
      currency: "NGN",
      amountMinor: 250000,
    },
    invoice: {
      id: INVOICE_ID,
      invoiceNumber: "INV-2026-0001",
      status: "PAID",
      currency: "NGN",
      totalMinor: 250000,
    },
    approvalSummary: {
      hasApproval: true,
      approvalId: "01950000-0000-7000-8000-000000000120",
      status: "PROCESSING",
      requestedBy: ACTOR_A,
      approvedBy: ACTOR_B,
    },
    ...overrides,
  };
}

function makeAdjustmentDto(
  overrides: Partial<BillingAdjustmentItemDto> = {}
): BillingAdjustmentItemDto {
  return {
    id: ADJ_ID,
    tenantId: TENANT_ID,
    invoiceId: INVOICE_ID,
    adjustmentType: "CREDIT",
    currency: "USD",
    amountMinor: 12000,
    reason: "Goodwill SLA credit",
    status: "APPLIED",
    appliedAt: NOW_ISO,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    organization: {
      id: TENANT_ID,
      name: "Unity College",
      slug: "unity-college",
    },
    invoice: {
      id: INVOICE_ID,
      invoiceNumber: "INV-2026-0002",
      status: "ISSUED",
      currency: "USD",
      totalMinor: 100000,
    },
    approvalSummary: {
      hasApproval: true,
      approvalId: "01950000-0000-7000-8000-000000000121",
      status: "APPLIED",
      requestedBy: ACTOR_A,
      approvedBy: ACTOR_B,
      appliedAt: NOW_ISO,
    },
    ...overrides,
  };
}

function makeCreditNoteDto(
  overrides: Partial<BillingCreditNoteItemDto> = {}
): BillingCreditNoteItemDto {
  return {
    id: CN_ID,
    tenantId: TENANT_ID,
    invoiceId: INVOICE_ID,
    refundId: REFUND_ID,
    creditNoteNumber: "CN-2026-0001",
    currency: "GBP",
    amountMinor: 15000,
    remainingMinor: 5000,
    reason: "Partial refund credit note",
    status: "ISSUED",
    issuedBy: ACTOR_B,
    issuedAt: NOW_ISO,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    organization: {
      id: TENANT_ID,
      name: "Unity College",
      slug: "unity-college",
    },
    invoice: {
      id: INVOICE_ID,
      invoiceNumber: "INV-2026-0003",
      status: "PARTIALLY_PAID",
      currency: "GBP",
      totalMinor: 30000,
    },
    refund: {
      id: REFUND_ID,
      paymentId: PAYMENT_ID,
      status: "COMPLETED",
      currency: "GBP",
      amountMinor: 15000,
    },
    relatedInvoiceAdjustments: [],
    ...overrides,
  };
}

function makeDunningDto(
  overrides: Partial<BillingDunningListItemDto> = {}
): BillingDunningListItemDto {
  return {
    id: DUNNING_ID,
    tenantId: TENANT_ID,
    invoiceId: INVOICE_ID,
    attemptNumber: 2,
    status: "RETRYING",
    channel: "EMAIL",
    scheduledAt: NOW_ISO,
    executedAt: NOW_ISO,
    nextRetryAt: "2026-12-29T14:00:00.000Z",
    lastAttemptAt: NOW_ISO,
    nextScheduledAttemptAt: "2026-12-29T14:00:00.000Z",
    outcomeClassification: "RETRY_SCHEDULED",
    outcomeMessage: "Reminder email queued",
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    organization: {
      id: TENANT_ID,
      name: "Unity College",
      slug: "unity-college",
    },
    invoice: {
      id: INVOICE_ID,
      invoiceNumber: "INV-2026-0004",
      status: "PAST_DUE",
      currency: "USD",
      totalMinor: 80000,
      balanceDueMinor: 80000,
    },
    ...overrides,
  };
}

function makeReconciliationDto(
  overrides: Partial<BillingReconciliationResponseDto> = {}
): BillingReconciliationResponseDto {
  return {
    asOf: NOW_ISO,
    currency: null,
    isMultiCurrency: true,
    currencies: ["NGN", "USD"],
    byCurrency: [
      {
        currency: "NGN",
        settledPaymentsTotalMinor: 500000,
        matchedPaymentsTotalMinor: 450000,
        unmatchedPaymentsTotalMinor: 100000,
        failedPaymentsTotalMinor: 20000,
        invoicePaidSumMinor: 480000,
        invoiceRefundedSumMinor: 30000,
        outstandingInvoiceTotalMinor: 120000,
        completedRefundsMinor: 50000,
        pendingRefundsMinor: 25000,
        netCollectedCashMinor: 450000,
        discrepancyMinor: 20000,
        refundDiscrepancyMinor: 20000,
        matchedPaymentsCount: 4,
        unmatchedPaymentsCount: 1,
        pendingPaymentsCount: 2,
        failedPaymentsCount: 1,
        initiatingPaymentsCount: 1,
        outcomeUnknownPaymentsCount: 1,
        stalePendingPaymentsCount: 1,
        openPaymentExceptionsCount: 2,
      },
      {
        currency: "USD",
        settledPaymentsTotalMinor: 100000,
        matchedPaymentsTotalMinor: 100000,
        unmatchedPaymentsTotalMinor: 0,
        failedPaymentsTotalMinor: 0,
        invoicePaidSumMinor: 100000,
        invoiceRefundedSumMinor: 0,
        outstandingInvoiceTotalMinor: 0,
        completedRefundsMinor: 0,
        pendingRefundsMinor: 10000,
        netCollectedCashMinor: 100000,
        discrepancyMinor: 0,
        refundDiscrepancyMinor: 0,
        matchedPaymentsCount: 2,
        unmatchedPaymentsCount: 0,
        pendingPaymentsCount: 0,
        failedPaymentsCount: 0,
        initiatingPaymentsCount: 0,
        outcomeUnknownPaymentsCount: 0,
        stalePendingPaymentsCount: 0,
        openPaymentExceptionsCount: 0,
      },
    ],
    byCurrencyAndProvider: [
      {
        currency: "NGN",
        provider: "PAYSTACK",
        settledPaymentsTotalMinor: 500000,
        matchedPaymentsTotalMinor: 450000,
        unmatchedPaymentsTotalMinor: 100000,
        failedPaymentsTotalMinor: 20000,
        completedRefundsMinor: 50000,
        pendingRefundsMinor: 25000,
        netCollectedCashMinor: 450000,
        settledPaymentsCount: 5,
        matchedPaymentsCount: 4,
        unmatchedPaymentsCount: 1,
        pendingPaymentsCount: 2,
        failedPaymentsCount: 1,
        initiatingPaymentsCount: 1,
        outcomeUnknownPaymentsCount: 1,
        stalePendingPaymentsCount: 1,
        completedRefundsCount: 1,
        openPaymentExceptionsCount: 2,
      },
      {
        currency: "USD",
        provider: "STRIPE",
        settledPaymentsTotalMinor: 100000,
        matchedPaymentsTotalMinor: 100000,
        unmatchedPaymentsTotalMinor: 0,
        failedPaymentsTotalMinor: 0,
        completedRefundsMinor: 0,
        pendingRefundsMinor: 10000,
        netCollectedCashMinor: 100000,
        settledPaymentsCount: 2,
        matchedPaymentsCount: 2,
        unmatchedPaymentsCount: 0,
        pendingPaymentsCount: 0,
        failedPaymentsCount: 0,
        initiatingPaymentsCount: 0,
        outcomeUnknownPaymentsCount: 0,
        stalePendingPaymentsCount: 0,
        completedRefundsCount: 0,
        openPaymentExceptionsCount: 0,
      },
    ],
    unknownReferenceWebhooksByProvider: [{ provider: "PAYSTACK", count: 2 }],
    settledPaymentsTotalMinor: null,
    invoicePaidSumMinor: null,
    completedRefundsMinor: null,
    netCollectedCashMinor: null,
    discrepancyMinor: null,
    pendingPaymentsCount: 2,
    failedPaymentsCount: 1,
    initiatingPaymentsCount: 1,
    outcomeUnknownPaymentsCount: 1,
    stalePendingPaymentsCount: 1,
    matchedPaymentsCount: 6,
    unmatchedPaymentsCount: 1,
    openPaymentExceptionsCount: 2,
    unknownReferenceWebhooksCount: 2,
    recentWebhookEvents: [makeWebhookDto()],
    webhookEvents: {
      items: [makeWebhookDto()],
      meta: makePaginationMeta({
        total: 12,
        page: 1,
        limit: 10,
        totalPages: 2,
        hasNextPage: true,
        hasPreviousPage: false,
      }),
    },
    ...overrides,
  };
}

function makeExceptionDto(
  overrides: Partial<BillingExceptionListItemDto> = {}
): BillingExceptionListItemDto {
  return {
    id: EXC_ID,
    exceptionCode: "SAAS_REFUND_OUTCOME_UNKNOWN",
    category: "BILLING_ANOMALY",
    severity: "CRITICAL",
    status: "OPEN",
    tenantId: TENANT_ID,
    sourceResourceType: "platform_refund",
    sourceResourceId: REFUND_ID,
    title: "Refund outcome uncertain",
    description: "Gateway timed out while submitting refund.",
    context: {
      provider: "PAYSTACK",
      errorKind: "TIMEOUT",
      failureCode: "GATEWAY_TIMEOUT",
      attemptCount: 1,
      rawSecretContext: "SUPER_SECRET_NEVER_DISPLAY",
      nestedPayload: { token: "tok_never_display" },
    },
    assignedTo: ACTOR_A,
    slaDueAt: "2026-12-28T14:00:00.000Z",
    resolvedBy: null,
    resolvedAt: null,
    resolutionNotes: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

function makePaymentDirectoryItem(
  overrides: Partial<BillingPaymentDirectoryItemDto> = {}
): BillingPaymentDirectoryItemDto {
  return {
    id: PAYMENT_ID,
    tenantId: TENANT_ID,
    invoiceId: INVOICE_ID,
    provider: "PAYSTACK",
    providerReference: "REF-87V-001",
    providerTransactionId: "tx_001",
    currency: "NGN",
    amountMinor: 250000,
    status: "PENDING",
    failureCode: null,
    failureReason: null,
    verifiedByWebhook: false,
    verifiedAt: null,
    reconciledAt: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    lifecycleSummary: {
      initState: "OUTCOME_UNKNOWN",
      attemptCount: 1,
      recoveryAttemptCount: 0,
      lastAttemptAt: NOW_ISO,
      lastRecoveryAttemptAt: null,
      lastErrorKind: "TIMEOUT",
      lastErrorCode: "GATEWAY_TIMEOUT",
      outcomeClassification: "OUTCOME_UNKNOWN",
      hasActiveRecoveryLease: true,
      hasCheckoutUrl: false,
      isStale: true,
    },
    organization: {
      id: TENANT_ID,
      name: "Unity College",
      slug: "unity-college",
    },
    invoice: {
      id: INVOICE_ID,
      invoiceNumber: "INV-2026-0001",
      status: "ISSUED",
      currency: "NGN",
      totalMinor: 250000,
      balanceDueMinor: 250000,
    },
    openExceptionCount: 1,
    hasOpenException: true,
    ...overrides,
  };
}

describe("Phase 87V — Super Admin Payment Monitoring & Operational Visibility", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    platformApiClient.resetAuthState();
    platformApiClient.setAccessToken(null);
    platformApiClient.configureAuthHandlers({});
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    platformApiClient.resetAuthState();
    platformApiClient.setAccessToken(null);
    platformApiClient.configureAuthHandlers({});
  });

  describe("1. API Contracts, GET-Only Methods, Query Serialization & Strict Runtime Validation", () => {
    it("calls all 7 Phase 87V GET endpoints with exact paths, serialized booleans, and zero tenant headers", async () => {
      const seen: Array<{ method: string; url: string; headers: Headers }> = [];
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const headers = new Headers(init?.headers);
        seen.push({ method, url, headers });

        if (url.includes(BILLING_ENDPOINTS.refunds)) {
          return jsonResp(
            envelope({ items: [makeRefundDto()], meta: makePaginationMeta() })
          );
        }
        if (url.includes(BILLING_ENDPOINTS.adjustments)) {
          return jsonResp(
            envelope({
              items: [makeAdjustmentDto()],
              meta: makePaginationMeta(),
            })
          );
        }
        if (url.includes(BILLING_ENDPOINTS.creditNotes)) {
          return jsonResp(
            envelope({
              items: [makeCreditNoteDto()],
              meta: makePaginationMeta(),
            })
          );
        }
        if (url.includes(BILLING_ENDPOINTS.dunning)) {
          return jsonResp(
            envelope({ items: [makeDunningDto()], meta: makePaginationMeta() })
          );
        }
        if (url.includes(BILLING_ENDPOINTS.webhooks)) {
          return jsonResp(
            envelope({ items: [makeWebhookDto()], meta: makePaginationMeta() })
          );
        }
        if (url.includes(BILLING_ENDPOINTS.reconciliation)) {
          return jsonResp(envelope(makeReconciliationDto()));
        }
        if (url.includes(BILLING_ENDPOINTS.exceptions)) {
          return jsonResp(
            envelope({
              items: [makeExceptionDto()],
              meta: makePaginationMeta(),
            })
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      };

      await withPlatformDataSourceMode("api", async () => {
        await billingApi.listRefunds({
          page: 2,
          limit: 50,
          provider: "PAYSTACK",
          status: "PROCESSING",
          currency: "ngn",
        });
        await billingApi.listAdjustments({
          adjustmentType: "CREDIT",
          status: "APPLIED",
          currency: "usd",
        });
        await billingApi.listCreditNotes({
          status: "ISSUED",
          currency: "gbp",
        });
        await billingApi.listDunning({
          status: "RETRYING",
          channel: "email",
        });
        await billingApi.listWebhooks({
          provider: "PAYSTACK",
          signatureValid: false,
          processingStatus: "SIGNATURE_REJECTED",
        });
        await billingApi.getReconciliation({
          page: 2,
          limit: 10,
          provider: "STRIPE",
          currency: "usd",
        });
        await billingApi.listExceptions({
          page: 1,
          limit: 200,
          category: "billing_anomaly",
          severity: "CRITICAL",
          status: "OPEN",
        });
      });

      assert.equal(seen.length, 7);
      for (const req of seen) {
        assert.equal(req.method, "GET");
        assert.equal(req.headers.get("x-tenant-id"), null);
        assert.equal(req.headers.get("x-organization-id"), null);
      }
      assert.ok(seen[0].url.includes("/billing/refunds?"));
      assert.ok(seen[0].url.includes("currency=NGN"));
      assert.ok(seen[0].url.includes("status=PROCESSING"));
      assert.ok(seen[1].url.includes("/billing/adjustments?"));
      assert.ok(seen[1].url.includes("adjustmentType=CREDIT"));
      assert.ok(seen[2].url.includes("/billing/credit-notes?"));
      assert.ok(seen[3].url.includes("/billing/dunning?"));
      assert.ok(seen[3].url.includes("channel=EMAIL"));
      assert.ok(seen[4].url.includes("/billing/webhooks?"));
      assert.ok(seen[4].url.includes("signatureValid=false"));
      assert.ok(seen[5].url.includes("/billing/reconciliation?"));
      assert.ok(seen[5].url.includes("provider=STRIPE"));
      assert.ok(seen[6].url.includes("/exceptions?"));
      assert.ok(seen[6].url.includes("limit=200"));
      assert.ok(seen[6].url.includes("category=BILLING_ANOMALY"));
    });

    it("rejects forbidden webhook payloads, checkoutUrl on payment reads, and limit > max with strict validation", async () => {
      // Forbidden webhook payload/hash/signature headers rejected by .strict()
      assert.equal(
        billingListWebhooksResponseSchema.safeParse({
          items: [
            {
              ...makeWebhookDto(),
              payload: { raw: true },
              payloadHash: "abc123",
              xPaystackSignature: "sig_secret",
            },
          ],
          meta: makePaginationMeta(),
        }).success,
        false
      );

      // checkoutUrl rejected on GET payment read DTO
      assert.equal(
        billingSanitizedPaymentDtoSchema.safeParse({
          id: PAYMENT_ID,
          tenantId: TENANT_ID,
          invoiceId: INVOICE_ID,
          provider: "PAYSTACK",
          providerReference: "REF-1",
          providerTransactionId: null,
          checkoutUrl: "https://checkout.example.com/pay/123",
          currency: "NGN",
          amountMinor: 1000,
          status: "PENDING",
          failureCode: null,
          failureReason: null,
          verifiedByWebhook: false,
          verifiedAt: null,
          reconciledAt: null,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          lifecycleSummary: makePaymentDirectoryItem().lifecycleSummary,
        }).success,
        false
      );

      // Max limit enforcement: 101 rejected for refunds; 201 rejected for exceptions
      await assert.rejects(
        () => billingApi.listRefunds({ limit: 101 }),
        (err: unknown) => err instanceof PlatformApiError && err.isValidationError()
      );
      await assert.rejects(
        () => billingApi.listExceptions({ limit: 201 }),
        (err: unknown) => err instanceof PlatformApiError && err.isValidationError()
      );

      // Runtime 502 INVALID_RESPONSE when backend leaks forbidden field
      globalThis.fetch = async () =>
        jsonResp(
          envelope({
            items: [{ ...makeRefundDto(), rawProviderResponse: { secret: 1 } }],
            meta: makePaginationMeta(),
          })
        );
      await withPlatformDataSourceMode("api", async () => {
        await assert.rejects(
          () => billingApi.listRefunds(),
          (err: unknown) =>
            err instanceof PlatformApiError &&
            err.statusCode === 502 &&
            err.code === "INVALID_RESPONSE"
        );
      });

      // 403 error surfaced cleanly without leaking secrets
      globalThis.fetch = async () =>
        jsonResp({ success: false, error: "Forbidden" }, 403);
      await withPlatformDataSourceMode("api", async () => {
        await assert.rejects(
          () => billingApi.listWebhooks(),
          (err: unknown) => err instanceof PlatformApiError && err.statusCode === 403
        );
      });

      assert.equal(typeof billingListRefundsResponseSchema, "object");
      assert.equal(typeof billingListExceptionsResponseSchema, "object");
    });

    it("validates filter tokens matching backend regex constraints", () => {
      assert.equal(validateBillingRefTokenInput("REF-123_ok/1"), null);
      assert.ok(validateBillingRefTokenInput("has spaces") !== null);
      assert.equal(validateBillingUpperCodeInput("BILLING_ANOMALY"), null);
      assert.ok(validateBillingUpperCodeInput("bad code!") !== null);
      assert.equal(validateBillingChannelInput("EMAIL_SMS"), null);
      assert.ok(validateBillingChannelInput("bad-channel") !== null);
      assert.equal(validateBillingSourceResourceTypeInput("platform_payment"), null);
      assert.ok(validateBillingSourceResourceTypeInput("bad/type") !== null);
    });
  });

  describe("2. Payment Lifecycle, Uncertain States & Detail Sanitization", () => {
    it("classifies uncertain states safely, handles unknown future statuses, and computes count-only page breakdown", () => {
      const unknownOutcome = classifyPaymentDisplayState({
        status: "PENDING",
        lifecycleSummary: {
          ...makePaymentDirectoryItem().lifecycleSummary,
          initState: "OUTCOME_UNKNOWN",
          outcomeClassification: "OUTCOME_UNKNOWN",
        },
      });
      assert.equal(unknownOutcome.isUncertain, true);
      assert.equal(unknownOutcome.isFailure, false);
      assert.equal(unknownOutcome.variant, "warning");

      const staleInit = classifyPaymentDisplayState({
        status: "PENDING",
        lifecycleSummary: {
          ...makePaymentDirectoryItem().lifecycleSummary,
          initState: "INITIATING",
          outcomeClassification: "AWAITING_VERIFICATION",
          isStale: true,
        },
      });
      assert.equal(staleInit.code, "STALE_INITIATING");
      assert.equal(staleInit.isUncertain, true);
      assert.equal(staleInit.isFailure, false);

      // Unrecognized status never invents success/failure meaning
      const futureStatus = classifyPaymentDisplayState({
        status: "CUSTOM_FUTURE_STATE" as BillingPaymentDirectoryItemDto["status"],
        lifecycleSummary: {
          ...makePaymentDirectoryItem().lifecycleSummary,
          initState: null,
          outcomeClassification: "AWAITING_VERIFICATION",
          isStale: false,
        },
      });
      assert.equal(futureStatus.variant, "neutral");
      assert.equal(futureStatus.isFailure, false);
      assert.equal(futureStatus.isUncertain, true);

      const pageRows = [
        mapPaymentDirectoryItem(makePaymentDirectoryItem()),
        mapPaymentDirectoryItem(
          makePaymentDirectoryItem({
            id: "01950000-0000-7000-8000-000000000199",
            provider: "STRIPE",
            currency: "USD",
            status: "FAILED",
            hasOpenException: false,
            openExceptionCount: 0,
            lifecycleSummary: {
              ...makePaymentDirectoryItem().lifecycleSummary,
              initState: "FAILED",
              outcomeClassification: "DEFINITIVE_REJECTION",
              isStale: false,
            },
          })
        ),
      ];
      const breakdown = summarizePaymentsPageCounts(pageRows);
      assert.equal(breakdown.pageCount, 2);
      assert.equal(breakdown.failedCount, 1);
      assert.equal(breakdown.pendingCount, 1);
      assert.equal(breakdown.uncertainCount, 1);
      assert.equal(breakdown.openExceptionRowsCount, 1);
      // Confirm no monetary totals exist on page breakdown object
      assert.equal("totalAmount" in breakdown, false);

      // Detail mapper omits recovery lease, raw summary, actorId, checkoutUrl
      const mappedDetail = mapPaymentDetail({
        payment: {
          id: PAYMENT_ID,
          tenantId: TENANT_ID,
          invoiceId: INVOICE_ID,
          provider: "PAYSTACK",
          providerReference: "REF-87V-001",
          providerTransactionId: null,
          currency: "NGN",
          amountMinor: 250000,
          status: "PENDING",
          failureCode: "GATEWAY_TIMEOUT",
          failureReason: "Timeout awaiting response",
          verifiedByWebhook: false,
          verifiedAt: null,
          reconciledAt: null,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          lifecycleSummary: makePaymentDirectoryItem().lifecycleSummary,
          openExceptionCount: 1,
          hasOpenException: true,
        },
        organization: {
          id: TENANT_ID,
          name: "Unity College",
          slug: "unity-college",
          lifecycleStatus: "ACTIVE",
        },
        invoice: {
          id: INVOICE_ID,
          invoiceNumber: "INV-2026-0001",
          billingCycle: "ANNUAL",
          status: "ISSUED",
          currency: "NGN",
          subtotalMinor: 250000,
          discountTotalMinor: 0,
          taxTotalMinor: 0,
          adjustmentTotalMinor: 0,
          totalMinor: 250000,
          amountPaidMinor: 0,
          amountRefundedMinor: 0,
          creditAppliedMinor: 0,
          balanceDueMinor: 250000,
          dueAt: NOW_ISO,
          issuedAt: NOW_ISO,
          paidAt: null,
          voidedAt: null,
        },
        lifecycleSummary: makePaymentDirectoryItem().lifecycleSummary,
        relatedExceptions: {
          items: [
            {
              id: EXC_ID,
              exceptionCode: "SAAS_CHECKOUT_OUTCOME_UNKNOWN",
              category: "BILLING_ANOMALY",
              severity: "HIGH",
              status: "OPEN",
              title: "Checkout outcome unknown",
              description: "Gateway timed out.",
              sourceResourceType: "platform_payment",
              sourceResourceId: PAYMENT_ID,
              slaDueAt: null,
              resolvedAt: null,
              createdAt: NOW_ISO,
              updatedAt: NOW_ISO,
              summary: { internalKey: "never_show" },
            },
          ],
          openCount: 1,
          returnedCount: 1,
          limit: 20,
          truncated: false,
        },
        auditHistory: {
          items: [
            {
              id: "01950000-0000-7000-8000-000000000150",
              occurredAt: NOW_ISO,
              action: "platform.payment.checkout_timeout",
              outcome: "FAILURE",
              actorType: "PLATFORM_USER",
              actorId: ACTOR_A,
              resourceType: "platform_payment",
              resourceId: PAYMENT_ID,
              summary: { sessionId: "cs_never_show" },
            },
          ],
          returnedCount: 1,
          limit: 50,
          truncated: false,
        },
      });
      const serialized = JSON.stringify(mappedDetail);
      assert.equal(serialized.includes("checkoutUrl"), false);
      assert.equal(serialized.includes("hasActiveRecoveryLease"), false);
      assert.equal(serialized.includes("never_show"), false);
      assert.equal(serialized.includes(ACTOR_A), false);
      // Uncertain payment must not display failureCode as confirmed failure
      assert.equal(mappedDetail.payment.failureCode, null);
    });
  });

  describe("3. Webhooks & Reconciliation Integrity", () => {
    it("never classifies duplicate webhooks with omitted processingStatus as failures and strips stack traces", () => {
      const duplicateNoStatus = classifyWebhookProcessingState({
        processingStatus: undefined,
        duplicate: true,
      });
      assert.equal(duplicateNoStatus.isFailure, false);
      assert.equal(duplicateNoStatus.code, "DUPLICATE_STATUS_OMITTED");
      assert.equal(duplicateNoStatus.variant, "info");

      const absentNoDuplicate = classifyWebhookProcessingState({
        processingStatus: null,
      });
      assert.equal(absentNoDuplicate.isFailure, false);
      assert.equal(absentNoDuplicate.code, "STATUS_UNAVAILABLE");

      const mapped = mapWebhookEventItem(
        makeWebhookDto({
          processingStatus: "PROCESSED",
          errorMessage:
            "Error: bad state\n    at Object.process (/srv/app.ts:42:10)",
        })
      );
      assert.equal(mapped.safeErrorMessage?.includes("/srv/app.ts"), false);

      const sigRejected = mapWebhookEventItem(
        makeWebhookDto({
          processingStatus: "SIGNATURE_REJECTED",
          processingOutcome: "SIGNATURE_REJECTED",
          signatureValid: false,
        })
      );
      assert.equal(sigRejected.statusDisplay.isFailure, true);
      assert.equal(
        sigRejected.errorClassification?.code,
        "SIGNATURE_VERIFICATION_FAILED"
      );

      const stackInFirstLine = mapWebhookEventItem(
        makeWebhookDto({
          errorMessage: "at processWebhook (/srv/webhooks.ts:99:13)",
        })
      );
      assert.equal(
        stackInFirstLine.safeErrorMessage,
        "Operational error recorded (internal trace omitted)."
      );
    });

    it("keeps reconciliation currencies isolated, preserves internal disclaimer, and keeps pagination independent", () => {
      const dto = makeReconciliationDto();
      assert.equal(billingReconciliationResponseSchema.safeParse(dto).success, true);

      const vm = mapReconciliationViewModel(dto);
      assert.equal(vm.isMultiCurrency, true);
      assert.equal(vm.hasNullLegacyScalars, true);
      assert.equal(vm.disclaimer, BILLING_RECONCILIATION_DISCLAIMER);
      assert.equal(vm.byCurrency.length, 2);
      assert.equal(vm.byCurrency[0].currency, "NGN");
      const norm = (s: string) => s.replace(/\u00a0/g, " ");
      assert.equal(vm.byCurrency[0].completedRefunds.formatted.replace(/\u00a0/g, " "), "NGN 500.00");
      assert.equal(vm.byCurrency[0].pendingRefunds.formatted.replace(/\u00a0/g, " "), "NGN 250.00");
      assert.equal(vm.byCurrency[0].hasDiscrepancy, true);
      assert.equal(vm.byCurrency[0].hasRefundDiscrepancy, true);
      assert.equal(vm.byCurrency[1].currency, "USD");
      assert.equal(vm.byCurrency[1].hasDiscrepancy, false);
      assert.equal(vm.webhookMeta.total, 12);
      assert.equal(vm.webhookMeta.totalPages, 2);

      const html = norm(
        renderToStaticMarkup(
          React.createElement(
            "div",
            null,
            React.createElement(BillingReconciliationDisclaimer, {
              disclaimer: vm.disclaimer,
            }),
            React.createElement(BillingReconciliationCurrencyCard, {
              bucket: vm.byCurrency[0],
            }),
            React.createElement(BillingReconciliationCurrencyCard, {
              bucket: vm.byCurrency[1],
            })
          )
        )
      );
      assert.ok(html.includes("NOT independent payment-provider settlement"));
      assert.ok(html.includes("NGN 5,000.00"));
      assert.ok(html.includes("USD 1,000.00"));
      assert.ok(html.includes("Pending Refunds (Unsettled)"));
      assert.ok(html.includes("Discrepancy Detected"));
      assert.ok(html.includes("Ledger Balanced"));
    });
  });

  describe("4. Refunds, Adjustments, Credit Notes, Dunning & Operational Exceptions", () => {
    it("marks PROCESSING refunds as unresolved and flags Paystack/Flutterwave for manual verification", () => {
      const paystackProcessing = mapRefundItem(makeRefundDto());
      assert.equal(paystackProcessing.statusDisplay.isFailure, false);
      assert.equal(paystackProcessing.statusDisplay.isUncertain, true);
      assert.equal(paystackProcessing.requiresManualProviderCheck, true);
      assert.equal(
        paystackProcessing.manualCheckWarning,
        PAYSTACK_FLUTTERWAVE_REFUND_WARNING
      );

      const flutterwaveProcessing = mapRefundItem(
        makeRefundDto({
          payment: {
            ...makeRefundDto().payment,
            provider: "FLUTTERWAVE",
          },
        })
      );
      assert.equal(flutterwaveProcessing.requiresManualProviderCheck, true);

      const stripeProcessing = mapRefundItem(
        makeRefundDto({
          payment: {
            ...makeRefundDto().payment,
            provider: "STRIPE",
          },
        })
      );
      assert.equal(stripeProcessing.requiresManualProviderCheck, false);
      assert.equal(stripeProcessing.isUnresolved, true);

      assert.equal(classifyRefundStatus("COMPLETED").variant, "success");
      assert.equal(classifyRefundStatus("FAILED").isFailure, true);
      assert.equal(classifyRefundStatus("FUTURE_STATUS").variant, "neutral");
    });

    it("maps adjustments, credit notes (applied/remaining + no fake expiry), and dunning statuses accurately", () => {
      const norm = (s: string) => s.replace(/\u00a0/g, " ");
      const adj = mapAdjustmentItem(makeAdjustmentDto());
      assert.equal(norm(adj.amount.formatted), "USD 120.00");
      assert.equal(classifyAdjustmentStatus("PENDING_APPROVAL").variant, "warning");
      assert.equal(classifyAdjustmentStatus("APPLIED").variant, "success");

      const cn = mapCreditNoteItem(makeCreditNoteDto());
      assert.equal(norm(cn.amount.formatted), "GBP 150.00");
      assert.equal(norm(cn.appliedAmount.formatted), "GBP 100.00");
      assert.equal(norm(cn.remainingBalance.formatted), "GBP 50.00");
      assert.equal(cn.expirationDate, null);
      assert.equal(classifyCreditNoteStatus("VOID").variant, "neutral");

      // Invalid remaining > amount renders unavailable instead of negative
      const invalidCn = mapCreditNoteItem(
        makeCreditNoteDto({ amountMinor: 1000, remainingMinor: 2000 })
      );
      assert.equal(invalidCn.appliedAmount.isAvailable, false);
      assert.equal(invalidCn.appliedAmount.formatted, "—");

      const dunning = mapDunningItem(makeDunningDto());
      assert.equal(norm(dunning.invoiceBalanceDue.formatted), "USD 800.00");
      assert.equal(classifyDunningStatus("SCHEDULED").variant, "info");
      assert.equal(classifyDunningStatus("RETRYING").variant, "warning");
      assert.equal(classifyDunningStatus("RECOVERED").variant, "success");
      assert.equal(classifyDunningStatus("EXHAUSTED").isFailure, true);
      assert.equal(classifyDunningStatus("CANCELLED").variant, "neutral");
      assert.equal(classifyDunningStatus("NEW_STATE").variant, "neutral");
    });

    it("strips raw context JSON from operational exceptions and preserves only allowlisted diagnostic tags", () => {
      const mapped = mapBillingExceptionItem(makeExceptionDto());
      assert.equal(classifyExceptionSeverity("CRITICAL").variant, "error");
      assert.equal(classifyExceptionStatus("ESCALATED").variant, "purple");
      const serialized = JSON.stringify(mapped);
      assert.equal(serialized.includes("SUPER_SECRET_NEVER_DISPLAY"), false);
      assert.equal(serialized.includes("tok_never_display"), false);
      assert.equal(serialized.includes("rawSecretContext"), false);
      assert.ok(mapped.safeTags.some((t) => t.key === "provider" && t.value === "PAYSTACK"));
      assert.ok(mapped.safeTags.some((t) => t.key === "failureCode" && t.value === "GATEWAY_TIMEOUT"));
      assert.ok(mapped.safeTags.some((t) => t.key === "attemptCount" && t.value === "1"));
    });
  });

  describe("5. Fail-Closed RBAC & Navigation Enforcement", () => {
    it("enforces exact backend permissions independently and preserves stricter /subscriptions/payments gate", () => {
      const makeActor = (permissions: string[]) => ({
        user: { id: "u-test", role: "custom", status: "active" },
        primaryRole: "custom",
        permissions,
      });

      const subReadOnly = makeActor(["billing.subscriptions.read"]);
      assert.equal(evaluatePlatformRouteAccess(subReadOnly, "/subscriptions/webhooks").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(subReadOnly, "/subscriptions/reconciliation").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(subReadOnly, "/subscriptions/refunds").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(subReadOnly, "/subscriptions/adjustments").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(subReadOnly, "/subscriptions/credit-notes").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(subReadOnly, "/subscriptions/dunning").allowed, true);
      // Preserved stricter restriction on /subscriptions/payments
      assert.equal(evaluatePlatformRouteAccess(subReadOnly, "/subscriptions/payments").allowed, false);
      // /subscriptions/exceptions requires operations.exceptions.read
      assert.equal(evaluatePlatformRouteAccess(subReadOnly, "/subscriptions/exceptions").allowed, false);

      // Management-only permissions NEVER grant read access
      const manageOnly = makeActor([
        "billing.payments.manage",
        "billing.subscriptions.manage",
        "billing.invoices.manage",
        "operations.exceptions.manage",
      ]);
      assert.equal(evaluatePlatformRouteAccess(manageOnly, "/subscriptions/payments").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(manageOnly, "/subscriptions/webhooks").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(manageOnly, "/subscriptions/reconciliation").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(manageOnly, "/subscriptions/refunds").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(manageOnly, "/subscriptions/adjustments").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(manageOnly, "/subscriptions/credit-notes").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(manageOnly, "/subscriptions/dunning").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(manageOnly, "/subscriptions/exceptions").allowed, false);

      // Hook-level permission helpers
      const can = (list: string[]) => (perm: string) => list.includes(perm);
      assert.equal(canReadBillingWebhooks(can(["billing.subscriptions.read"])), true);
      assert.equal(canReadBillingReconciliation(can(["billing.subscriptions.read"])), true);
      assert.equal(canReadBillingRefunds(can(["billing.subscriptions.read"])), true);
      assert.equal(canReadBillingAdjustments(can(["billing.subscriptions.read"])), true);
      assert.equal(canReadBillingCreditNotes(can(["billing.subscriptions.read"])), true);
      assert.equal(canReadBillingDunning(can(["billing.subscriptions.read"])), true);
      assert.equal(canReadBillingPayments(can(["billing.subscriptions.read"])), false);
      assert.equal(canReadBillingExceptions(can(["operations.exceptions.manage"])), false);
      assert.equal(canReadBillingExceptions(can(["operations.exceptions.read"])), true);

      // Nav filtering parity for readonly_auditor (has billing.subscriptions.read & operations.exceptions.read, lacks billing.payments.manage)
      const readonly = INITIAL_PLATFORM_ROLES.find((r) => r.id === "readonly_auditor")!;
      const nav = getAccessiblePlatformNavigation(makeActor(readonly.permissions), [
        {
          title: "Billing",
          items: [
            { href: "/subscriptions/payments", label: "Payments" },
            { href: "/subscriptions/webhooks", label: "Webhooks" },
            { href: "/subscriptions/reconciliation", label: "Reconciliation" },
            { href: "/subscriptions/exceptions", label: "Billing Exceptions" },
          ],
        },
      ]);
      assert.deepEqual(
        nav[0].items.map((i) => i.href),
        [
          "/subscriptions/webhooks",
          "/subscriptions/reconciliation",
          "/subscriptions/exceptions",
        ]
      );
    });
  });

  describe("6. Static Mutation Safety, Mock Isolation & Shared UI Rendering", () => {
    it("renders shared operational UI components safely without fake metrics", () => {
      const html = renderToStaticMarkup(
        React.createElement(
          "div",
          null,
          React.createElement(BillingCountStatCard, {
            label: "Outcome Unknown",
            value: null,
          }),
          React.createElement(BillingUncertainWarning, {
            title: "Manual Verification",
            message: PAYSTACK_FLUTTERWAVE_REFUND_WARNING,
          }),
          React.createElement(BillingStatusBreakdownChips, {
            title: "By Status",
            items: [{ key: "PENDING", label: "Pending", count: 3 }],
          }),
          React.createElement(BillingStatusBadge, {
            display: classifyRefundStatus("PROCESSING"),
          })
        )
      );
      assert.ok(html.includes("—"));
      assert.ok(html.includes("Paystack and Flutterwave"));
      assert.ok(html.includes("Processing (Unresolved)"));
      assert.ok(html.includes("By Status"));
    });

    it("guarantees zero financial mutations, zero mock imports, zero any, and zero .passthrough() in all Phase 87V files", () => {
      const files = [
        "lib/api/billingContracts.ts",
        "lib/api/billingApi.ts",
        "lib/billing/billingPermissions.ts",
        "lib/billing/billingMapper.ts",
        "lib/billing/billingOperationsMapper.ts",
        "hooks/useBillingData.ts",
        "components/billing/BillingOperationsShared.tsx",
        "components/billing/PaymentsMonitoringLiveView.tsx",
        "components/billing/BillingWebhooksLiveView.tsx",
        "components/billing/BillingReconciliationLiveView.tsx",
        "components/billing/BillingRefundsLiveView.tsx",
        "components/billing/BillingAdjustmentsLiveView.tsx",
        "components/billing/BillingCreditNotesLiveView.tsx",
        "components/billing/BillingDunningLiveView.tsx",
        "components/billing/BillingExceptionsLiveView.tsx",
        "app/subscriptions/webhooks/page.tsx",
        "app/subscriptions/reconciliation/page.tsx",
        "app/subscriptions/refunds/page.tsx",
        "app/subscriptions/adjustments/page.tsx",
        "app/subscriptions/credit-notes/page.tsx",
        "app/subscriptions/dunning/page.tsx",
        "app/subscriptions/exceptions/page.tsx",
      ];

      const forbiddenButtonLabels = [
        "Retry Payment",
        "Simulate Retry",
        "Verify Payment",
        "Reconcile Payment",
        "Run Reconciliation",
        "Approve Refund",
        "Reject Refund",
        "Retry Refund",
        "Cancel Refund",
        "Approve Adjustment",
        "Reject Adjustment",
        "Create Credit Note",
        "Apply Credit Note",
        "Cancel Credit Note",
        "Retry Dunning",
        "Pause Dunning",
        "Resume Dunning",
        "Acknowledge Exception",
        "Assign Exception",
        "Resolve Exception",
        "Dismiss Exception",
      ];

      for (const rel of files) {
        const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
        const codeOnly = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
        assert.equal(src.includes("usePlatformStore"), false, `${rel} must not use mock store`);
        assert.equal(src.includes("initial-data"), false, `${rel} must not import fixtures`);
        assert.equal(src.includes("monetization/fixtures"), false, `${rel} must not import monetization fixtures`);
        assert.equal(codeOnly.includes("Math.random"), false, `${rel} must not use Math.random`);
        assert.equal(codeOnly.includes(".passthrough("), false, `${rel} must not use .passthrough()`);
        assert.equal(/(:\s*any\b|\bas\s+any\b|<\s*any\s*>)/.test(codeOnly), false, `${rel} must not use any`);
        assert.equal(/platformApiClient\.(post|put|patch|delete|download)\s*\(/.test(codeOnly), false, `${rel} must be GET-only`);
        assert.equal(/\b(?:window\.)?(confirm|prompt|alert)\s*\(/.test(codeOnly), false, `${rel} must not use native dialogs`);

        for (const label of forbiddenButtonLabels) {
          assert.equal(
            src.includes(label),
            false,
            `${rel} must not contain mutation action "${label}"`
          );
        }
      }
    });
  });
});
