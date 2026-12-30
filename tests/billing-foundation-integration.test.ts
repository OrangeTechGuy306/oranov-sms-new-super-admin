import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { billingApi, BILLING_ENDPOINTS } from "@/lib/api/billingApi";
import {
  billingListInvoicesResponseSchema,
  billingListPaymentsResponseSchema,
  billingListSubscriptionsResponseSchema,
  billingOverviewResponseSchema,
  billingPaymentDetailResponseSchema,
  type BillingInvoiceDto,
  type BillingSanitizedPaymentDto,
  type BillingSubscriptionProfileDto,
} from "@/lib/api/billingContracts";
import {
  PlatformApiError,
  withPlatformDataSourceMode,
} from "@/lib/api/dataSource";
import { platformApiClient } from "@/lib/api/platformApiClient";
import {
  formatBillingAmount,
  formatBillingAmountParts,
  mapBillingOverviewViewModel,
  mapInvoiceDetail,
  mapInvoiceListItem,
  mapPaymentDetail,
  mapPaymentDirectoryItem,
  mapSubscriptionDetail,
  mapSubscriptionListItem,
  sanitizeBillingError,
  validateBillingCurrencyInput,
  validateBillingSearchInput,
} from "@/lib/billing/billingMapper";
import {
  canReadBillingInvoices,
  canReadBillingOverview,
  canReadBillingPayments,
  canReadBillingSubscriptions,
} from "@/lib/billing/billingPermissions";
import {
  evaluatePlatformRouteAccess,
  getAccessiblePlatformNavigation,
} from "@/lib/iam/rbac";
import { INITIAL_PLATFORM_ROLES } from "@/lib/iam/fixtures";
import { BillingOverviewLiveSection } from "@/components/billing/BillingOverviewLiveSection";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingStatusBadge,
} from "@/components/billing/BillingShared";

const TENANT_ID = "01950000-0000-7000-8000-000000000001";
const INVOICE_ID = "01950000-0000-7000-8000-000000000002";
const PAYMENT_ID = "01950000-0000-7000-8000-000000000003";
const PROFILE_ID = "01950000-0000-7000-8000-000000000004";
const SUB_STATE_ID = "01950000-0000-7000-8000-000000000005";
const ACTOR_ID = "01950000-0000-7000-8000-000000000006";
const LINE_ID = "01950000-0000-7000-8000-000000000007";
const EXC_ID = "01950000-0000-7000-8000-000000000008";
const AUDIT_ID = "01950000-0000-7000-8000-000000000009";
const NOW_ISO = "2026-12-27T12:00:00.000Z";

function jsonResp(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function envelope(data: unknown) {
  return {
    success: true,
    data,
    timestamp: NOW_ISO,
  };
}

const MULTI_CURRENCY_OVERVIEW = {
  asOf: NOW_ISO,
  tenants: {
    totalRegistered: 12,
    active: 8,
    trial: 2,
    suspended: 1,
    cancelled: 0,
    pendingOnboarding: 1,
  },
  subscriptionDistribution: [
    { planId: "plan_standard", status: "ACTIVE", count: 5 },
    { planId: "plan_pro", status: "PAST_DUE", count: 3 },
  ],
  financialSummary: {
    currency: null,
    isMultiCurrency: true,
    currencies: ["GBP", "NGN", "USD"],
    currencyBreakdown: [
      {
        currency: "GBP",
        actualCollectedRevenueMinor: 120050,
        netCollectedRevenueMinor: 110050,
        pendingPaymentsMinor: 5000,
        totalInvoicedMinor: 150000,
        invoicePaidMinor: 120050,
        outstandingBalanceMinor: 29950,
        overdueBalanceMinor: 10000,
        totalRefundedMinor: 10000,
        invoiceRefundedMinor: 10000,
        pendingRefundsMinor: 0,
        totalCreditNotesMinor: 2500,
        remainingCreditNotesMinor: 2500,
        projectedMrrMinor: 80000,
        projectedArrMinor: 960000,
        counts: {
          invoicesPaid: 2,
          invoicesOpen: 1,
          invoicesPastDue: 1,
          invoicesVoid: 0,
          paymentsSucceeded: 2,
          paymentsPending: 1,
          paymentsFailed: 0,
          refundsCompleted: 1,
          activeSubscriptions: 2,
        },
      },
      {
        currency: "NGN",
        actualCollectedRevenueMinor: 45000000,
        netCollectedRevenueMinor: 44000000,
        pendingPaymentsMinor: 2000000,
        totalInvoicedMinor: 60000000,
        invoicePaidMinor: 45000000,
        outstandingBalanceMinor: 15000000,
        overdueBalanceMinor: 5000000,
        totalRefundedMinor: 1000000,
        invoiceRefundedMinor: 1000000,
        pendingRefundsMinor: 500000,
        totalCreditNotesMinor: 250000,
        remainingCreditNotesMinor: 100000,
        projectedMrrMinor: 30000000,
        projectedArrMinor: 360000000,
        counts: {
          invoicesPaid: 5,
          invoicesOpen: 2,
          invoicesPastDue: 1,
          invoicesVoid: 1,
          paymentsSucceeded: 5,
          paymentsPending: 1,
          paymentsFailed: 1,
          refundsCompleted: 1,
          activeSubscriptions: 5,
        },
      },
      {
        currency: "USD",
        actualCollectedRevenueMinor: 500000,
        netCollectedRevenueMinor: 500000,
        pendingPaymentsMinor: 0,
        totalInvoicedMinor: 750000,
        invoicePaidMinor: 500000,
        outstandingBalanceMinor: 250000,
        overdueBalanceMinor: 0,
        totalRefundedMinor: 0,
        invoiceRefundedMinor: 0,
        pendingRefundsMinor: 0,
        totalCreditNotesMinor: 0,
        remainingCreditNotesMinor: 0,
        projectedMrrMinor: 250000,
        projectedArrMinor: 3000000,
        counts: {
          invoicesPaid: 1,
          invoicesOpen: 1,
          invoicesPastDue: 0,
          invoicesVoid: 0,
          paymentsSucceeded: 1,
          paymentsPending: 0,
          paymentsFailed: 0,
          refundsCompleted: 0,
          activeSubscriptions: 1,
        },
      },
    ],
    actualCollectedRevenueMinor: null,
    netCollectedRevenueMinor: null,
    pendingPaymentsMinor: null,
    totalInvoicedMinor: null,
    outstandingBalanceMinor: null,
    overdueBalanceMinor: null,
    totalRefundedMinor: null,
    totalCreditNotesMinor: null,
    projectedMrrMinor: null,
    projectedArrMinor: null,
    disclaimer:
      "All monetary metrics are strictly separated by ISO-4217 currency in minor units.",
  },
  invoicesBreakdown: {
    paidCount: 8,
    openCount: 4,
    pastDueCount: 2,
    voidCount: 1,
  },
  failedPaymentsCount: 1,
  activeAddonsCount: 3,
};

const EMPTY_OVERVIEW = {
  ...MULTI_CURRENCY_OVERVIEW,
  financialSummary: {
    currency: null,
    isMultiCurrency: false,
    currencies: [],
    currencyBreakdown: [],
    actualCollectedRevenueMinor: 0,
    netCollectedRevenueMinor: 0,
    pendingPaymentsMinor: 0,
    totalInvoicedMinor: 0,
    outstandingBalanceMinor: 0,
    overdueBalanceMinor: 0,
    totalRefundedMinor: 0,
    totalCreditNotesMinor: 0,
    projectedMrrMinor: 0,
    projectedArrMinor: 0,
    disclaimer: "No records yet.",
  },
};

const SAMPLE_SUB_PROFILE: BillingSubscriptionProfileDto = {
  id: PROFILE_ID,
  tenantId: TENANT_ID,
  planId: "plan_standard",
  planVersion: 2,
  billingCycle: "ANNUAL",
  currency: "NGN",
  unitPriceMinor: 5000000,
  billingEmail: "billing@school.edu.ng",
  taxConfigId: null,
  taxExempt: false,
  trialEndsAt: null,
  currentPeriodStart: NOW_ISO,
  currentPeriodEnd: "2027-12-27T12:00:00.000Z",
  graceEndsAt: null,
  cancelAtPeriodEnd: false,
  cancellationRequestedAt: null,
  cancellationReason: null,
  cancelledAt: null,
  suspendedAt: null,
  autoRenew: true,
  paymentFailureCount: 0,
  lastPaymentFailedAt: null,
  lastInvoicedPeriodEnd: NOW_ISO,
  billingAnchorDay: 1,
  usageCounters: { students: 420 },
  metadata: { internalNote: "should-never-render", secretTag: "hidden-tag" },
  updatedBy: ACTOR_ID,
  createdAt: NOW_ISO,
  updatedAt: NOW_ISO,
};

const SAMPLE_INVOICE: BillingInvoiceDto = {
  id: INVOICE_ID,
  tenantId: TENANT_ID,
  invoiceNumber: "INV-2026-0001",
  billingCycle: "MONTHLY",
  periodStart: NOW_ISO,
  periodEnd: "2027-01-27T12:00:00.000Z",
  dueAt: "2027-01-10T12:00:00.000Z",
  currency: "USD",
  subtotalMinor: 100000,
  discountTotalMinor: 10000,
  taxTotalMinor: 7500,
  adjustmentTotalMinor: 0,
  totalMinor: 97500,
  amountPaidMinor: 40000,
  amountRefundedMinor: 0,
  creditAppliedMinor: 0,
  balanceDueMinor: 57500,
  status: "PARTIALLY_PAID",
  discountCodeId: null,
  taxConfigId: null,
  notes: "Term invoice",
  issuedAt: NOW_ISO,
  paidAt: null,
  voidedAt: null,
  voidReason: null,
  createdBy: ACTOR_ID,
  createdAt: NOW_ISO,
  updatedAt: NOW_ISO,
};

function makeSanitizedPayment(
  overrides: Partial<BillingSanitizedPaymentDto> = {}
): BillingSanitizedPaymentDto {
  return {
    id: PAYMENT_ID,
    tenantId: TENANT_ID,
    invoiceId: INVOICE_ID,
    provider: "STRIPE",
    providerReference: "pay_ref_87u_001",
    providerTransactionId: "pi_87u_001",
    currency: "USD",
    amountMinor: 97500,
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
      recoveryAttemptCount: 2,
      lastAttemptAt: NOW_ISO,
      lastRecoveryAttemptAt: NOW_ISO,
      lastErrorKind: "TIMEOUT",
      lastErrorCode: "GATEWAY_TIMEOUT",
      outcomeClassification: "OUTCOME_UNKNOWN",
      hasActiveRecoveryLease: true,
      hasCheckoutUrl: false,
      isStale: true,
    },
    ...overrides,
  };
}

function actorForRole(roleId: string, overrides: Record<string, unknown> = {}) {
  const role = INITIAL_PLATFORM_ROLES.find((r) => r.id === roleId);
  assert.ok(role, `Missing role ${roleId}`);
  return {
    user: {
      id: `user-${roleId}`,
      name: role.name,
      role: role.id,
      status: "active",
      ...overrides,
    },
    primaryRole: role.id,
    permissions: [...role.permissions],
  };
}

describe("Phase 87U — Billing Foundation & Read-Only Integration", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    platformApiClient.resetAuthState();
    platformApiClient.setAccessToken(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    platformApiClient.resetAuthState();
    platformApiClient.setAccessToken(null);
    platformApiClient.configureAuthHandlers({});
  });

  describe("1. API Client, Query Serialization, Pagination & Strict Runtime Validation", () => {
    it("sends authenticated GET requests to exact paths and preserves pagination metadata", async () => {
      const seen: Array<{ url: string; method: string; credentials?: RequestCredentials; auth?: string }> = [];

      platformApiClient.setAccessToken("test-token-87u");
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seen.push({
          url,
          method: init?.method ?? "GET",
          credentials: init?.credentials,
          auth: headers.Authorization,
        });

        if (url.includes("/billing/payments/")) {
          return jsonResp(
            envelope({
              payment: {
                ...makeSanitizedPayment(),
                openExceptionCount: 1,
                hasOpenException: true,
              },
              organization: {
                id: TENANT_ID,
                name: "Apex Academy",
                slug: "apex-academy",
                lifecycleStatus: "ACTIVE",
              },
              invoice: {
                id: INVOICE_ID,
                invoiceNumber: "INV-2026-0001",
                billingCycle: "MONTHLY",
                status: "PARTIALLY_PAID",
                currency: "USD",
                subtotalMinor: 100000,
                discountTotalMinor: 10000,
                taxTotalMinor: 7500,
                adjustmentTotalMinor: 0,
                totalMinor: 97500,
                amountPaidMinor: 40000,
                amountRefundedMinor: 0,
                creditAppliedMinor: 0,
                balanceDueMinor: 57500,
                dueAt: "2027-01-10T12:00:00.000Z",
                issuedAt: NOW_ISO,
                paidAt: null,
                voidedAt: null,
              },
              lifecycleSummary: makeSanitizedPayment().lifecycleSummary,
              relatedExceptions: {
                items: [
                  {
                    id: EXC_ID,
                    exceptionCode: "SAAS_PAY_UNKNOWN",
                    category: "BILLING",
                    severity: "HIGH",
                    status: "OPEN",
                    title: "Unknown Checkout Outcome",
                    description: "Provider call timed out.",
                    sourceResourceType: "payment",
                    sourceResourceId: PAYMENT_ID,
                    slaDueAt: null,
                    resolvedAt: null,
                    createdAt: NOW_ISO,
                    updatedAt: NOW_ISO,
                    summary: { internalTokenHint: "must-omit-in-ui" },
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
                    id: AUDIT_ID,
                    occurredAt: NOW_ISO,
                    action: "platform.billing.payment.checkout",
                    outcome: "FAILURE",
                    actorType: "PLATFORM_USER",
                    actorId: ACTOR_ID,
                    resourceType: "platform_payment",
                    resourceId: PAYMENT_ID,
                    summary: { secretHint: "must-omit-in-ui" },
                  },
                ],
                returnedCount: 1,
                limit: 50,
                truncated: false,
              },
            })
          );
        }

        if (url.includes("/billing/payments")) {
          return jsonResp(
            envelope({
              items: [
                {
                  ...makeSanitizedPayment(),
                  organization: {
                    id: TENANT_ID,
                    name: "Apex Academy",
                    slug: "apex-academy",
                  },
                  invoice: {
                    id: INVOICE_ID,
                    invoiceNumber: "INV-2026-0001",
                    status: "PARTIALLY_PAID",
                    currency: "USD",
                    totalMinor: 97500,
                    balanceDueMinor: 57500,
                  },
                  openExceptionCount: 1,
                  hasOpenException: true,
                },
              ],
              meta: {
                total: 120,
                page: 2,
                limit: 100,
                totalPages: 2,
                hasNextPage: false,
                hasPreviousPage: true,
              },
            })
          );
        }

        if (url.includes("/billing/invoices/")) {
          return jsonResp(
            envelope({
              invoice: SAMPLE_INVOICE,
              lineItems: [
                {
                  id: LINE_ID,
                  invoiceId: INVOICE_ID,
                  tenantId: TENANT_ID,
                  lineType: "SUBSCRIPTION",
                  description: "Standard Plan Monthly",
                  referenceKey: "plan_standard",
                  quantity: 1,
                  unitAmountMinor: 100000,
                  lineTotalMinor: 100000,
                  taxMinor: 7500,
                  metadata: { internalKey: "should-be-omitted" },
                  createdAt: NOW_ISO,
                },
              ],
              payments: [makeSanitizedPayment()],
              adjustments: [],
            })
          );
        }

        if (url.includes("/billing/invoices")) {
          return jsonResp(
            envelope({
              items: [{ invoice: SAMPLE_INVOICE, organizationName: "Apex Academy" }],
              meta: {
                total: 250,
                page: 1,
                limit: 200,
                totalPages: 2,
                hasNextPage: true,
                hasPreviousPage: false,
              },
            })
          );
        }

        if (url.includes("/subscriptions/")) {
          return jsonResp(
            envelope({
              tenantId: TENANT_ID,
              organization: {
                id: TENANT_ID,
                name: "Apex Academy",
                slug: "apex-academy",
                lifecycleStatus: "ACTIVE",
              },
              subscriptionState: null,
              commercialProfile: SAMPLE_SUB_PROFILE,
              addons: [],
              recentHistory: [],
            })
          );
        }

        if (url.includes("/subscriptions")) {
          return jsonResp(
            envelope({
              items: [
                {
                  profile: SAMPLE_SUB_PROFILE,
                  organizationName: "Apex Academy",
                  organizationSlug: "apex-academy",
                  organizationLifecycleStatus: "ACTIVE",
                  effectiveStatus: null,
                },
              ],
              meta: {
                total: 1,
                page: 1,
                limit: 200,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            })
          );
        }

        if (url.endsWith("/overview")) {
          return jsonResp(envelope(MULTI_CURRENCY_OVERVIEW));
        }

        return jsonResp({ success: false, message: "unexpected" }, 500);
      }) as typeof fetch;

      await withPlatformDataSourceMode("api", async () => {
        const overview = await billingApi.getOverview();
        assert.equal(overview.data.financialSummary.isMultiCurrency, true);
        assert.equal(overview.data.financialSummary.currency, null);
        assert.equal(overview.data.financialSummary.actualCollectedRevenueMinor, null);

        const subs = await billingApi.listSubscriptions({
          page: 1,
          limit: 200,
          status: "ACTIVE",
          currency: "ngn",
          search: "all" === "all" ? "Apex" : "",
          billingCycle: "ALL" as unknown as undefined,
          sortBy: "currentPeriodEnd",
          sortOrder: "asc",
        });
        assert.equal(subs.data.meta.limit, 200);
        assert.equal(subs.data.items[0].effectiveStatus, null);

        const subDetail = await billingApi.getSubscriptionDetail(TENANT_ID.toUpperCase());
        assert.equal(subDetail.data.subscriptionState, null);

        const invoices = await billingApi.listInvoices({
          page: 1,
          limit: 200,
          status: "PARTIALLY_PAID",
          currency: "usd",
        });
        assert.equal(invoices.data.meta.total, 250);
        assert.equal(invoices.data.meta.hasNextPage, true);

        const invoiceDetail = await billingApi.getInvoiceDetail(INVOICE_ID);
        assert.equal(invoiceDetail.data.lineItems.length, 1);

        const payments = await billingApi.listPayments({
          page: 2,
          limit: 100,
          provider: "STRIPE",
          outcomeUnknownOnly: true,
          staleOnly: true,
          hasOpenException: true,
          currency: "usd",
        });
        assert.equal(payments.data.meta.page, 2);
        assert.equal(payments.data.meta.hasPreviousPage, true);

        const paymentDetail = await billingApi.getPaymentDetail(PAYMENT_ID);
        assert.equal(
          paymentDetail.data.lifecycleSummary.outcomeClassification,
          "OUTCOME_UNKNOWN"
        );
      });

      assert.equal(seen.length, 7);
      for (const req of seen) {
        assert.equal(req.method, "GET");
        assert.equal(req.credentials, "include");
        assert.equal(req.auth, "Bearer test-token-87u");
      }
      assert.ok(seen[0].url.endsWith(BILLING_ENDPOINTS.overview));
      assert.ok(seen[1].url.includes("currency=NGN"));
      assert.ok(seen[1].url.includes("limit=200"));
      assert.ok(seen[1].url.includes("sortBy=currentPeriodEnd"));
      assert.ok(!seen[1].url.includes("billingCycle="));
      assert.ok(seen[2].url.endsWith(`/subscriptions/${TENANT_ID}`));
      assert.ok(seen[3].url.includes("status=PARTIALLY_PAID"));
      assert.ok(seen[4].url.endsWith(`/billing/invoices/${INVOICE_ID}`));
      assert.ok(seen[5].url.includes("outcomeUnknownOnly=true"));
      assert.ok(seen[5].url.includes("staleOnly=true"));
      assert.ok(seen[5].url.includes("hasOpenException=true"));
      assert.ok(seen[5].url.includes("limit=100"));
      assert.ok(seen[6].url.endsWith(`/billing/payments/${PAYMENT_ID}`));
    });

    it("rejects forbidden tenant headers, invalid UUIDs, out-of-range limits, and unsafe search strings", async () => {
      await assert.rejects(
        () =>
          billingApi.getOverview({
            headers: { "X-Tenant-ID": TENANT_ID },
          }),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 403 &&
          err.code === "PLATFORM_CONTEXT_FORBIDDEN"
      );

      await assert.rejects(
        () => billingApi.getSubscriptionDetail("not-a-uuid"),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 422
      );

      await assert.rejects(
        () => billingApi.getPaymentDetail("../evil"),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 422
      );

      await assert.rejects(
        () => billingApi.listPayments({ limit: 150 }),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 422
      );

      await assert.rejects(
        () => billingApi.listSubscriptions({ limit: 250 }),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 422
      );

      await assert.rejects(
        () =>
          billingApi.listInvoices({
            from: "2026-12-28T00:00:00.000Z",
            to: "2026-12-01T00:00:00.000Z",
          }),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 422
      );

      assert.ok(validateBillingSearchInput("valid; drop table", "general"));
      assert.ok(validateBillingSearchInput("has space", "payment"));
      assert.equal(validateBillingSearchInput("pay_ref-123", "payment"), null);
      assert.ok(validateBillingCurrencyInput("NG"));
      assert.equal(validateBillingCurrencyInput("ngn"), null);
    });

    it("fails closed with 502 INVALID_RESPONSE on unexpected/forbidden fields (no .passthrough())", async () => {
      // Confirm strict rejection directly on schemas
      assert.equal(
        billingOverviewResponseSchema.safeParse({
          ...MULTI_CURRENCY_OVERVIEW,
          unexpectedExtraField: 123,
        }).success,
        false
      );
      assert.equal(
        billingListSubscriptionsResponseSchema.safeParse({
          items: [
            {
              profile: SAMPLE_SUB_PROFILE,
              organizationName: "Apex",
              organizationSlug: "apex",
              organizationLifecycleStatus: "ACTIVE",
              effectiveStatus: "ACTIVE",
              leakedField: "nope",
            },
          ],
          meta: {
            total: 1,
            page: 1,
            limit: 25,
            totalPages: 1,
            hasNextPage: false,
            hasPreviousPage: false,
          },
        }).success,
        false
      );
      assert.equal(
        billingListInvoicesResponseSchema.safeParse({
          items: [
            {
              invoice: { ...SAMPLE_INVOICE, idempotencyKey: "secret-key" },
              organizationName: "Apex",
            },
          ],
          meta: {
            total: 1,
            page: 1,
            limit: 25,
            totalPages: 1,
            hasNextPage: false,
            hasPreviousPage: false,
          },
        }).success,
        false
      );
      assert.equal(
        billingListPaymentsResponseSchema.safeParse({
          items: [
            {
              ...makeSanitizedPayment(),
              rawProviderResponse: { secret: 1 },
              organization: { id: TENANT_ID, name: "Apex", slug: "apex" },
              invoice: {
                id: INVOICE_ID,
                invoiceNumber: "INV-1",
                status: "PAID",
                currency: "USD",
                totalMinor: 100,
                balanceDueMinor: 0,
              },
              openExceptionCount: 0,
              hasOpenException: false,
            },
          ],
          meta: {
            total: 1,
            page: 1,
            limit: 25,
            totalPages: 1,
            hasNextPage: false,
            hasPreviousPage: false,
          },
        }).success,
        false
      );
      assert.equal(
        billingPaymentDetailResponseSchema.safeParse({
          payment: {
            ...makeSanitizedPayment(),
            idempotencyKey: "[REDACTED]",
            openExceptionCount: 0,
            hasOpenException: false,
          },
        }).success,
        false
      );

      // End-to-end 502 INVALID_RESPONSE via billingApi
      globalThis.fetch = (async () =>
        jsonResp(
          envelope({
            ...MULTI_CURRENCY_OVERVIEW,
            financialSummary: {
              ...MULTI_CURRENCY_OVERVIEW.financialSummary,
              currencyBreakdown: [
                {
                  ...MULTI_CURRENCY_OVERVIEW.financialSummary.currencyBreakdown[0],
                  unexpectedSecret: "boom",
                },
              ],
            },
          })
        )) as typeof fetch;

      await assert.rejects(
        () => billingApi.getOverview(),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 502 &&
          err.code === "INVALID_RESPONSE"
      );
    });

    it("normalizes 403, 500 SQL leaks, and performs single-flight 401 refresh + session-expired callback", async () => {
      // 1. 403 Forbidden
      let forbiddenCalled = 0;
      platformApiClient.configureAuthHandlers({
        onForbidden: () => {
          forbiddenCalled += 1;
        },
      });
      globalThis.fetch = (async () =>
        jsonResp(
          { success: false, code: "FORBIDDEN", message: "Denied" },
          403
        )) as typeof fetch;

      await assert.rejects(
        () => billingApi.listInvoices(),
        (err: unknown) =>
          err instanceof PlatformApiError && err.statusCode === 403
      );
      assert.equal(forbiddenCalled, 1);

      // 2. 500 SQL leak sanitization
      const leaked = new PlatformApiError(
        "SELECT * FROM platform_payments WHERE password_pepper = 'x'",
        500,
        "INTERNAL_SERVER_ERROR"
      );
      const sanitized = sanitizeBillingError(leaked);
      assert.equal(sanitized.message.includes("SELECT"), false);
      assert.equal(sanitized.message.includes("password_pepper"), false);
      assert.equal(sanitized.retryable, true);

      // 3. Single-flight 401 refresh & replay success
      let refreshCount = 0;
      let attempts = 0;
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          return true;
        },
      });
      globalThis.fetch = (async () => {
        attempts += 1;
        if (attempts === 1) {
          return jsonResp({ success: false, code: "SESSION_EXPIRED", message: "Expired" }, 401);
        }
        return jsonResp(envelope(MULTI_CURRENCY_OVERVIEW));
      }) as typeof fetch;

      const recovered = await billingApi.getOverview();
      assert.equal(refreshCount, 1);
      assert.equal(attempts, 2);
      assert.equal(recovered.data.financialSummary.currencies.length, 3);

      // 4. Failed refresh triggers onUnauthorized session-expired callback
      let expiredNotified = 0;
      platformApiClient.resetAuthState();
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => ({ ok: false, errorCode: "SESSION_EXPIRED" }),
        onUnauthorized: () => {
          expiredNotified += 1;
        },
      });
      globalThis.fetch = (async () =>
        jsonResp({ success: false, code: "AUTHENTICATION_REQUIRED", message: "Expired" }, 401)) as typeof fetch;

      await assert.rejects(
        () => billingApi.getOverview(),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 401
      );
      assert.equal(expiredNotified, 1);
    });
  });

  describe("2. RBAC & Navigation Enforcement", () => {
    it("enforces exact read permissions and blocks management-only permissions without read", () => {
      const manageOnlySubs = {
        user: { id: "u1", name: "Mgr", role: "custom", status: "active" },
        primaryRole: "custom",
        permissions: ["billing.subscriptions.manage"],
      };
      assert.equal(evaluatePlatformRouteAccess(manageOnlySubs, "/subscriptions").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(manageOnlySubs, `/subscriptions/${TENANT_ID}`).allowed, false);
      assert.equal(evaluatePlatformRouteAccess(manageOnlySubs, "/subscriptions/invoices").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(manageOnlySubs, "/subscriptions/payments").allowed, false);

      const manageOnlyInvoices = {
        user: { id: "u2", name: "InvMgr", role: "custom", status: "active" },
        primaryRole: "custom",
        permissions: ["billing.invoices.manage"],
      };
      assert.equal(evaluatePlatformRouteAccess(manageOnlyInvoices, "/subscriptions/invoices").allowed, false);

      const manageOnlyPayments = {
        user: { id: "u3", name: "PayMgr", role: "custom", status: "active" },
        primaryRole: "custom",
        permissions: ["billing.payments.manage"],
      };
      assert.equal(evaluatePlatformRouteAccess(manageOnlyPayments, "/subscriptions/payments").allowed, false);

      const refundOnly = {
        user: { id: "u4", name: "RefMgr", role: "custom", status: "active" },
        primaryRole: "custom",
        permissions: ["billing.refunds.manage", "billing.refunds.approve"],
      };
      assert.equal(evaluatePlatformRouteAccess(refundOnly, "/subscriptions").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(refundOnly, "/subscriptions/payments").allowed, false);
      assert.equal(canReadBillingOverview((p) => refundOnly.permissions.includes(p)), false);
      assert.equal(canReadBillingSubscriptions((p) => refundOnly.permissions.includes(p)), false);
      assert.equal(canReadBillingInvoices((p) => refundOnly.permissions.includes(p)), false);
      assert.equal(canReadBillingPayments((p) => refundOnly.permissions.includes(p)), false);

      const readOnlyBilling = {
        user: { id: "u5", name: "Reader", role: "custom", status: "active" },
        primaryRole: "custom",
        permissions: ["billing.subscriptions.read"],
      };
      assert.equal(evaluatePlatformRouteAccess(readOnlyBilling, "/subscriptions").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(readOnlyBilling, `/subscriptions/${TENANT_ID}`).allowed, true);
      assert.equal(evaluatePlatformRouteAccess(readOnlyBilling, "/subscriptions/invoices").allowed, true);
      // Discrepancy preserved: /subscriptions/payments stays restricted without billing.payments.manage
      assert.equal(evaluatePlatformRouteAccess(readOnlyBilling, "/subscriptions/payments").allowed, false);
      assert.equal(canReadBillingOverview((p) => readOnlyBilling.permissions.includes(p)), false);
      assert.equal(canReadBillingSubscriptions((p) => readOnlyBilling.permissions.includes(p)), true);
      assert.equal(canReadBillingInvoices((p) => readOnlyBilling.permissions.includes(p)), true);
      assert.equal(canReadBillingPayments((p) => readOnlyBilling.permissions.includes(p)), false);

      const billingAdmin = actorForRole("billing_admin");
      assert.equal(evaluatePlatformRouteAccess(billingAdmin, "/subscriptions").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(billingAdmin, "/subscriptions/invoices").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(billingAdmin, "/subscriptions/payments").allowed, true);
      assert.equal(canReadBillingOverview((p) => billingAdmin.permissions.includes(p)), true);
      assert.equal(canReadBillingPayments((p) => billingAdmin.permissions.includes(p)), true);

      const nav = getAccessiblePlatformNavigation(readOnlyBilling, [
        {
          title: "Billing",
          items: [
            { href: "/subscriptions", label: "Hub" },
            { href: "/subscriptions/invoices", label: "Invoices" },
            { href: "/subscriptions/payments", label: "Payments" },
          ],
        },
      ]);
      assert.deepEqual(
        nav[0].items.map((i) => i.href),
        ["/subscriptions", "/subscriptions/invoices"]
      );

      // Fail-closed checks
      assert.equal(evaluatePlatformRouteAccess(null, "/subscriptions").allowed, false);
      assert.equal(
        evaluatePlatformRouteAccess(
          actorForRole("super_admin", { status: "suspended" }),
          "/subscriptions"
        ).allowed,
        false
      );
    });
  });

  describe("3. Multi-Currency Formatting, Mapper Safety & Component Rendering", () => {
    it("formats ISO-4217 currencies explicitly without defaults or null->0 coercion", () => {
      assert.equal(formatBillingAmount(null, "NGN"), "—");
      assert.equal(formatBillingAmount(undefined, "USD"), "—");
      assert.equal(formatBillingAmount(1000, null), "—");
      assert.equal(formatBillingAmount(1000, "INVALID"), "—");
      assert.equal(formatBillingAmountParts(null, "NGN").isAvailable, false);

      assert.ok(formatBillingAmount(150050, "NGN").includes("NGN"));
      assert.ok(formatBillingAmount(150050, "NGN").includes("1,500.50"));
      assert.ok(formatBillingAmount(120050, "GBP").includes("GBP"));
      assert.ok(formatBillingAmount(120050, "GBP").includes("1,200.50"));
      assert.ok(formatBillingAmount(500000, "USD").includes("USD"));
      assert.ok(formatBillingAmount(500000, "USD").includes("5,000.00"));
      // 0-decimal currency (JPY)
      assert.ok(formatBillingAmount(1500, "JPY").includes("1,500"));
      assert.ok(!formatBillingAmount(1500, "JPY").includes("15.00"));
      // 3-decimal currency (KWD)
      assert.ok(formatBillingAmount(12345, "KWD").includes("12.345"));
    });

    it("keeps multi-currency overview separated, distinguishes MRR/ARR from cash, and renders null scalars honestly", () => {
      const parsed = billingOverviewResponseSchema.parse(MULTI_CURRENCY_OVERVIEW);
      const vm = mapBillingOverviewViewModel(parsed);
      assert.equal(vm.currencyMode, "multi_currency");
      assert.equal(vm.hasNullLegacyScalars, true);
      assert.deepEqual(vm.currencies, ["GBP", "NGN", "USD"]);

      const html = renderToStaticMarkup(
        React.createElement(BillingOverviewLiveSection, {
          status: "success",
          data: vm,
          error: null,
          lastUpdatedAt: NOW_ISO,
          onRetry: () => {},
        })
      );
      assert.ok(html.includes("GBP Financial Summary"));
      assert.ok(html.includes("NGN Financial Summary"));
      assert.ok(html.includes("USD Financial Summary"));
      assert.ok(html.includes("Multi-Currency Isolation Active"));
      assert.ok(html.includes("Projected — Not Collected Cash"));
      // Ensure currencies were never summed together (450000+5000+1200.50 = 456200.50)
      assert.equal(html.includes("456,200"), false);

      // Empty state
      const emptyVm = mapBillingOverviewViewModel(
        billingOverviewResponseSchema.parse(EMPTY_OVERVIEW)
      );
      const emptyHtml = renderToStaticMarkup(
        React.createElement(BillingOverviewLiveSection, {
          status: "empty",
          data: emptyVm,
          error: null,
          lastUpdatedAt: NOW_ISO,
          onRetry: () => {},
        })
      );
      assert.ok(emptyHtml.includes("No Currency Financial Records Yet"));

      // Loading, forbidden, and error states never show mock figures
      const loadingHtml = renderToStaticMarkup(
        React.createElement(BillingOverviewLiveSection, {
          status: "loading",
          data: null,
          error: null,
          lastUpdatedAt: null,
          onRetry: () => {},
        })
      );
      assert.ok(loadingHtml.includes("Loading billing overview"));

      const forbiddenHtml = renderToStaticMarkup(
        React.createElement(BillingOverviewLiveSection, {
          status: "forbidden",
          data: null,
          error: null,
          lastUpdatedAt: null,
          onRetry: () => {},
        })
      );
      assert.ok(forbiddenHtml.includes("platform.overview.read"));

      const errorHtml = renderToStaticMarkup(
        React.createElement(BillingOverviewLiveSection, {
          status: "error",
          data: null,
          error: sanitizeBillingError(new PlatformApiError("Down", 503, "NETWORK_ERROR")),
          lastUpdatedAt: null,
          onRetry: () => {},
        })
      );
      assert.ok(errorHtml.includes("Retry"));
      assert.equal(errorHtml.includes("NGN"), false);
      assert.equal(errorHtml.includes("450,000"), false);
    });

    it("handles UNCONFIGURED subscriptions and strips sensitive metadata from detail models", () => {
      const listRow = mapSubscriptionListItem({
        profile: SAMPLE_SUB_PROFILE,
        organizationName: "Apex Academy",
        organizationSlug: "apex-academy",
        organizationLifecycleStatus: "ACTIVE",
        effectiveStatus: null,
      });
      assert.equal(listRow.statusDisplay.code, "UNCONFIGURED");
      assert.equal(listRow.statusDisplay.isConfigured, false);
      assert.notEqual(listRow.statusDisplay.code, "ACTIVE");

      const detail = mapSubscriptionDetail({
        tenantId: TENANT_ID,
        organization: {
          id: TENANT_ID,
          name: "Apex Academy",
          slug: "apex-academy",
          lifecycleStatus: "ACTIVE",
        },
        subscriptionState: null,
        commercialProfile: SAMPLE_SUB_PROFILE,
        addons: [],
        recentHistory: [
          {
            id: AUDIT_ID,
            tenantId: TENANT_ID,
            eventType: "CREATED",
            previousPlanId: null,
            newPlanId: "plan_standard",
            previousStatus: null,
            newStatus: null,
            prorationCreditMinor: 0,
            prorationChargeMinor: 0,
            reason: "Initial setup",
            actorType: "PLATFORM_USER",
            actorId: ACTOR_ID,
            correlationId: "corr-secret",
            metadata: { secretMeta: "hidden" },
            createdAt: NOW_ISO,
          },
        ],
      });
      assert.equal(detail.profileState, "PROFILE_ONLY");
      assert.equal(detail.statusDisplay.code, "UNCONFIGURED");

      const activeDetail = mapSubscriptionDetail({
        tenantId: TENANT_ID,
        organization: {
          id: TENANT_ID,
          name: "Apex Academy",
          slug: "apex-academy",
          lifecycleStatus: "ACTIVE",
        },
        subscriptionState: {
          id: SUB_STATE_ID,
          tenantId: TENANT_ID,
          planId: "plan_standard",
          status: "ACTIVE",
          enabledModules: { core: true },
          disabledModules: {},
          featureFlags: {},
          trialEndsAt: null,
          currentPeriodEnd: "2027-12-27T12:00:00.000Z",
          updatedBy: ACTOR_ID,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          version: 1,
        },
        commercialProfile: SAMPLE_SUB_PROFILE,
        addons: [],
        recentHistory: [],
      });
      assert.equal(activeDetail.profileState, "ACTIVE_RECORD");
      assert.equal(activeDetail.statusDisplay.code, "ACTIVE");
      assert.equal(JSON.stringify(activeDetail).includes(ACTOR_ID), false);
      const serialized = JSON.stringify(detail);
      assert.equal(serialized.includes("hidden-tag"), false);
      assert.equal(serialized.includes("should-never-render"), false);
      assert.equal(serialized.includes("corr-secret"), false);
      assert.equal(serialized.includes("secretMeta"), false);
      assert.equal(serialized.includes(ACTOR_ID), false);
    });

    it("distinguishes invoice statuses cleanly and omits internal metadata from invoice detail", () => {
      const row = mapInvoiceListItem({
        invoice: SAMPLE_INVOICE,
        organizationName: "Apex Academy",
      });
      assert.equal(row.statusDisplay.code, "PARTIALLY_PAID");
      assert.equal(row.statusDisplay.variant, "warning");
      assert.equal(row.hasRemainingBalance, true);
      assert.ok(row.balanceDue.formatted.includes("USD"));

      const detail = mapInvoiceDetail({
        invoice: SAMPLE_INVOICE,
        lineItems: [
          {
            id: LINE_ID,
            invoiceId: INVOICE_ID,
            tenantId: TENANT_ID,
            lineType: "SUBSCRIPTION",
            description: "Plan charge",
            referenceKey: "plan_standard",
            quantity: 1,
            unitAmountMinor: 100000,
            lineTotalMinor: 100000,
            taxMinor: 7500,
            metadata: { privateLineMeta: "must-strip" },
            createdAt: NOW_ISO,
          },
        ],
        payments: [makeSanitizedPayment()],
        adjustments: [],
      });
      const serialized = JSON.stringify(detail);
      assert.equal(serialized.includes("privateLineMeta"), false);
      assert.equal(serialized.includes("must-strip"), false);
      assert.equal(serialized.includes(ACTOR_ID), false);
      assert.equal(detail.payments[0].displayState.isUncertain, true);
      assert.equal(detail.payments[0].displayState.isFailure, false);
    });

    it("treats OUTCOME_UNKNOWN and stale INITIATING as uncertain (never failed) and strips recovery leases", () => {
      const unknownRow = mapPaymentDirectoryItem({
        ...makeSanitizedPayment(),
        organization: { id: TENANT_ID, name: "Apex", slug: "apex" },
        invoice: {
          id: INVOICE_ID,
          invoiceNumber: "INV-1",
          status: "PARTIALLY_PAID",
          currency: "USD",
          totalMinor: 97500,
          balanceDueMinor: 57500,
        },
        openExceptionCount: 1,
        hasOpenException: true,
      });
      assert.equal(unknownRow.displayState.code, "OUTCOME_UNKNOWN");
      assert.equal(unknownRow.displayState.isUncertain, true);
      assert.equal(unknownRow.displayState.isFailure, false);
      assert.notEqual(unknownRow.displayState.variant, "error");

      const staleInitPayment = makeSanitizedPayment({
        lifecycleSummary: {
          initState: "INITIATING",
          attemptCount: 1,
          recoveryAttemptCount: 1,
          lastAttemptAt: NOW_ISO,
          lastRecoveryAttemptAt: NOW_ISO,
          lastErrorKind: "PENDING",
          lastErrorCode: null,
          outcomeClassification: "AWAITING_VERIFICATION",
          hasActiveRecoveryLease: true,
          hasCheckoutUrl: false,
          isStale: true,
        },
      });
      const detail = mapPaymentDetail({
        payment: {
          ...staleInitPayment,
          openExceptionCount: 0,
          hasOpenException: false,
        },
        organization: {
          id: TENANT_ID,
          name: "Apex",
          slug: "apex",
          lifecycleStatus: "ACTIVE",
        },
        invoice: {
          id: INVOICE_ID,
          invoiceNumber: "INV-1",
          billingCycle: "MONTHLY",
          status: "PARTIALLY_PAID",
          currency: "USD",
          subtotalMinor: 100000,
          discountTotalMinor: 10000,
          taxTotalMinor: 7500,
          adjustmentTotalMinor: 0,
          totalMinor: 97500,
          amountPaidMinor: 40000,
          amountRefundedMinor: 0,
          creditAppliedMinor: 0,
          balanceDueMinor: 57500,
          dueAt: NOW_ISO,
          issuedAt: NOW_ISO,
          paidAt: null,
          voidedAt: null,
        },
        lifecycleSummary: staleInitPayment.lifecycleSummary,
        relatedExceptions: {
          items: [
            {
              id: EXC_ID,
              exceptionCode: "SAAS_PAY_STALE",
              category: "BILLING",
              severity: "MEDIUM",
              status: "OPEN",
              title: "Stale Init",
              description: "Still unconfirmed",
              sourceResourceType: "payment",
              sourceResourceId: PAYMENT_ID,
              slaDueAt: null,
              resolvedAt: null,
              createdAt: NOW_ISO,
              updatedAt: NOW_ISO,
              summary: { sensitiveSummaryKey: "never-show" },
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
              id: AUDIT_ID,
              occurredAt: NOW_ISO,
              action: "platform.billing.payment.checkout",
              outcome: "PENDING",
              actorType: "PLATFORM_USER",
              actorId: ACTOR_ID,
              resourceType: "platform_payment",
              resourceId: PAYMENT_ID,
              summary: { auditSecretKey: "never-show" },
            },
          ],
          returnedCount: 1,
          limit: 50,
          truncated: false,
        },
      });
      assert.equal(detail.payment.displayState.code, "STALE_INITIATING");
      assert.equal(detail.payment.displayState.isUncertain, true);
      assert.equal(detail.payment.displayState.isFailure, false);

      const serialized = JSON.stringify(detail);
      assert.equal(serialized.includes("hasActiveRecoveryLease"), false);
      assert.equal(serialized.includes("recoveryAttemptCount"), false);
      assert.equal(serialized.includes("sensitiveSummaryKey"), false);
      assert.equal(serialized.includes("auditSecretKey"), false);
      assert.equal(serialized.includes("never-show"), false);
      assert.equal(serialized.includes(ACTOR_ID), false);

      const badgeHtml = renderToStaticMarkup(
        React.createElement(BillingStatusBadge, {
          display: unknownRow.displayState,
        })
      );
      assert.ok(badgeHtml.includes("Outcome Unknown (Uncertain)"));

      const amtHtml = renderToStaticMarkup(
        React.createElement(BillingCurrencyAmount, {
          amount: formatBillingAmountParts(null, "USD"),
        })
      );
      assert.ok(amtHtml.includes("—"));
      assert.equal(amtHtml.includes("0.00"), false);

      const deniedHtml = renderToStaticMarkup(
        React.createElement(BillingAccessRestricted, {
          requiredPermissions: ["billing.subscriptions.read"],
        })
      );
      assert.ok(deniedHtml.includes("billing.subscriptions.read"));

      const errHtml = renderToStaticMarkup(
        React.createElement(BillingErrorState, {
          error: sanitizeBillingError(new PlatformApiError("Oops", 500)),
          onRetry: () => {},
        })
      );
      assert.ok(errHtml.includes("Retry"));
    });
  });

  describe("4. Mutation Safety & Mock Isolation Checks", () => {
    it("contains zero mutation calls, zero .passthrough(), zero mocks, and zero Math.random in Phase 87U files", () => {
      const scopedFiles = [
        "lib/api/billingContracts.ts",
        "lib/api/billingApi.ts",
        "lib/billing/billingPermissions.ts",
        "lib/billing/billingMapper.ts",
        "hooks/useBillingData.ts",
        "components/billing/BillingShared.tsx",
        "components/billing/BillingOverviewLiveSection.tsx",
        "components/billing/SubscriptionsHubLiveView.tsx",
        "components/billing/SubscriptionDetailLiveView.tsx",
        "components/billing/InvoicesLedgerLiveView.tsx",
        "components/billing/PaymentsMonitoringLiveView.tsx",
      ];

      for (const rel of scopedFiles) {
        const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
        const codeOnly = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
        assert.equal(src.includes("usePlatformStore"), false, `${rel} must not use mock store`);
        assert.equal(src.includes("initial-data"), false, `${rel} must not import initial-data`);
        assert.equal(src.includes("monetization/fixtures"), false, `${rel} must not import monetization fixtures`);
        assert.equal(codeOnly.includes("Math.random"), false, `${rel} must not use Math.random`);
        assert.equal(codeOnly.includes(".passthrough("), false, `${rel} must not use .passthrough()`);
        assert.equal(
          /(:\s*any\b|\bas\s+any\b|<\s*any\s*>)/.test(codeOnly),
          false,
          `${rel} must not contain TypeScript any`
        );
        assert.equal(/platformApiClient\.(post|put|patch|delete|download)\s*\(/.test(codeOnly), false, `${rel} must be read-only GET`);
        assert.equal(/\b(?:window\.)?(confirm|prompt|alert)\s*\(/.test(codeOnly), false, `${rel} must not use native dialogs`);
      }

      const paymentsViewSrc = fs.readFileSync(
        path.join(process.cwd(), "components/billing/PaymentsMonitoringLiveView.tsx"),
        "utf8"
      );
      for (const forbidden of [
        "Retry Payment",
        "Simulate Retry",
        "Verify Payment",
        "Reconcile Payment",
        "Retry Checkout",
        "Refund Payment",
        "Approve Refund",
        "Reject Refund",
      ]) {
        assert.equal(
          paymentsViewSrc.includes(forbidden),
          false,
          `PaymentsMonitoringLiveView must not contain mutation button "${forbidden}"`
        );
      }

      // Ensure entry pages gate live mode unconditionally in production
      for (const entry of [
        "app/subscriptions/page.tsx",
        "app/subscriptions/[subscriptionId]/SubscriptionDetailClient.tsx",
        "app/subscriptions/invoices/page.tsx",
        "app/subscriptions/payments/page.tsx",
      ]) {
        const src = fs.readFileSync(path.join(process.cwd(), entry), "utf8");
        assert.ok(src.includes("process.env.NODE_ENV === 'production'"), `${entry} must force live mode in production`);
        assert.ok(src.includes("getPlatformDataSourceMode() === 'api'"), `${entry} must render live view in api mode`);
      }

      // Ensure payment detail schema preserves strict allowlist check (no checkoutUrl/idempotencyKey/rawProviderResponse)
      const detailShapeKeys = Object.keys(billingPaymentDetailResponseSchema.shape.payment.shape);
      assert.equal(detailShapeKeys.includes("idempotencyKey"), false);
      assert.equal(detailShapeKeys.includes("rawProviderResponse"), false);
      assert.equal(detailShapeKeys.includes("checkoutUrl"), false);
      assert.equal(detailShapeKeys.includes("requestSnapshot"), false);
      assert.equal(detailShapeKeys.includes("recoveryLeaseToken"), false);
      assert.ok(
        billingPaymentDetailResponseSchema.safeParse({
          payment: makeSanitizedPayment(),
        }).success === false
      );
      assert.equal(typeof billingListPaymentsResponseSchema, "object");
    });
  });
});
