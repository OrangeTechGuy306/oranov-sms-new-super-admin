/**
 * Phase 87U: Strict Read-Only Billing API Contracts
 *
 * Strictly aligned with post-Phase 87T.1 backend DTO schemas in:
 * - `backend/src/modules/platform/platform.schemas.ts`
 * - `backend/src/modules/platform/platform-billing-reads.ts`
 * - `backend/src/modules/platform/platform-payment-monitoring.ts`
 * - `backend/openapi.json`
 *
 * Guarantees:
 * - Zero `any`.
 * - Zero `.passthrough()` on financial/billing response schemas.
 * - Nullable legacy scalar totals preserved (`null` when multi-currency).
 * - Strict separation between ISO-4217 currency buckets.
 * - Payment DTOs exclude `idempotencyKey`, `rawProviderResponse`, `checkoutUrl`,
 *   `requestSnapshot`, and recovery lease tokens/IDs.
 */

import { z } from "zod";

export const BILLING_READ_DEFAULT_PAGE_SIZE = 25;
export const BILLING_LEGACY_LIST_MAX_PAGE_SIZE = 200;
export const BILLING_PAYMENTS_MAX_PAGE_SIZE = 100;

export const BILLING_CYCLES = [
  "MONTHLY",
  "QUARTERLY",
  "TERMLY",
  "ANNUAL",
  "CUSTOM",
] as const;

export const BILLING_SUBSCRIPTION_STATUSES = [
  "TRIALING",
  "ACTIVE",
  "PAST_DUE",
  "GRACE_PERIOD",
  "SUSPENDED",
  "CANCELLED",
] as const;

export const BILLING_INVOICE_STATUSES = [
  "DRAFT",
  "ISSUED",
  "PARTIALLY_PAID",
  "PAID",
  "PAST_DUE",
  "VOID",
  "CREDITED",
] as const;

export const BILLING_INVOICE_LINE_TYPES = [
  "SUBSCRIPTION",
  "ADDON",
  "USAGE",
  "PRORATION",
  "ADJUSTMENT",
  "TAX",
  "DISCOUNT",
] as const;

export const BILLING_PAYMENT_STATUSES = [
  "PENDING",
  "AUTHORIZED",
  "SUCCEEDED",
  "FAILED",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
  "CANCELLED",
] as const;

export const BILLING_PAYMENT_PROVIDERS = [
  "PAYSTACK",
  "FLUTTERWAVE",
  "STRIPE",
  "BANK_TRANSFER",
  "MANUAL_RECONCILED",
] as const;

export const BILLING_CHECKOUT_INIT_STATES = [
  "INITIATING",
  "OUTCOME_UNKNOWN",
  "INITIALIZED",
  "FAILED",
  "EXPIRED",
] as const;

export const BILLING_PAYMENT_ERROR_KINDS = [
  "TIMEOUT",
  "NETWORK_ERROR",
  "HTTP_5XX",
  "HTTP_429",
  "IDEMPOTENCY_CONFLICT",
  "DUPLICATE_REFERENCE",
  "NOT_FOUND",
  "PROVIDER_REJECTED",
  "INVALID_RESPONSE",
  "PENDING",
  "UNKNOWN",
] as const;

export const BILLING_PAYMENT_OUTCOME_CLASSIFICATIONS = [
  "SETTLED",
  "INITIALIZED_AWAITING_PAYMENT",
  "AWAITING_VERIFICATION",
  "OUTCOME_UNKNOWN",
  "DEFINITIVE_REJECTION",
  "EXPIRED",
  "MANUAL_PENDING",
] as const;

export const BILLING_PAYMENT_RECOVERY_STATES = [
  "ACTIVE_LEASE",
  "RECOVERED_ATTEMPTED",
  "NO_RECOVERY_ATTEMPT",
  "STALE",
  "OUTCOME_UNKNOWN",
] as const;

export const BILLING_ADJUSTMENT_TYPES = [
  "CREDIT",
  "DEBIT",
  "DISCOUNT",
  "WRITE_OFF",
  "WAIVER",
] as const;

export const BILLING_ADJUSTMENT_STATUSES = [
  "PENDING_APPROVAL",
  "APPLIED",
  "REJECTED",
] as const;

export const BILLING_EXCEPTION_SEVERITIES = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "CRITICAL",
] as const;

export const BILLING_EXCEPTION_STATUSES = [
  "OPEN",
  "TRIAGED",
  "IN_PROGRESS",
  "ESCALATED",
  "RESOLVED",
  "DISMISSED",
] as const;

export const BILLING_REFUND_STATUSES = [
  "PENDING_APPROVAL",
  "APPROVED",
  "PROCESSING",
  "COMPLETED",
  "FAILED",
  "REJECTED",
] as const;

export const BILLING_CREDIT_NOTE_STATUSES = [
  "DRAFT",
  "ISSUED",
  "APPLIED",
  "VOID",
] as const;

export const BILLING_DUNNING_STATUSES = [
  "SCHEDULED",
  "SENT",
  "RETRYING",
  "RECOVERED",
  "EXHAUSTED",
  "CANCELLED",
] as const;

export const BILLING_DUNNING_OUTCOME_CLASSIFICATIONS = [
  "PENDING_ATTEMPT",
  "ATTEMPT_SENT",
  "RETRY_SCHEDULED",
  "RECOVERED",
  "EXHAUSTED",
  "CANCELLED",
] as const;

export const BILLING_WEBHOOK_PROCESSING_STATUSES = [
  "PROCESSED",
  "PROCESSED_EXPIRED",
  "ALREADY_SETTLED",
  "SIGNATURE_REJECTED",
  "IGNORED_UNKNOWN_REFERENCE",
  "IGNORED_INVALID_INVOICE",
  "IGNORED_INELIGIBLE_STATE",
  "IGNORED_TERMINAL_STATE",
  "IGNORED_NON_SETTLING_EVENT",
  "PROVIDER_MISMATCH",
  "AMOUNT_MISMATCH",
  "CURRENCY_MISMATCH",
  "TENANT_MISMATCH",
] as const;

export const BILLING_WEBHOOK_PROCESSING_OUTCOMES = [
  "PROCESSED",
  "ALREADY_SETTLED",
  "SIGNATURE_REJECTED",
  "UNKNOWN_REFERENCE",
  "MISMATCH",
  "IGNORED",
  "OTHER",
] as const;

export const BILLING_REFUND_SORT_FIELDS = [
  "createdAt",
  "updatedAt",
  "amountMinor",
  "status",
] as const;

export const BILLING_ADJUSTMENT_SORT_FIELDS = [
  "createdAt",
  "updatedAt",
  "amountMinor",
  "status",
  "adjustmentType",
] as const;

export const BILLING_CREDIT_NOTE_SORT_FIELDS = [
  "createdAt",
  "updatedAt",
  "issuedAt",
  "amountMinor",
  "remainingMinor",
  "status",
] as const;

export const BILLING_DUNNING_SORT_FIELDS = [
  "createdAt",
  "updatedAt",
  "scheduledAt",
  "executedAt",
  "nextRetryAt",
  "attemptNumber",
  "status",
] as const;

export const BILLING_WEBHOOK_SORT_FIELDS = [
  "receivedAt",
  "processedAt",
  "provider",
  "eventType",
  "processingStatus",
] as const;

export const BILLING_EXCEPTION_SORT_FIELDS = [
  "createdAt",
  "updatedAt",
  "slaDueAt",
  "severity",
  "status",
] as const;

export const BILLING_KNOWN_EXCEPTION_CATEGORIES = [
  "BILLING_ANOMALY",
  "SAAS_BILLING_DUNNING",
  "PROVISIONING_FAILURE",
] as const;

export const BILLING_CHANNEL_REGEX = /^[A-Za-z0-9_]+$/;
export const BILLING_UPPER_CODE_REGEX = /^[A-Za-z0-9_.-]+$/;
export const BILLING_SOURCE_RESOURCE_TYPE_REGEX = /^[A-Za-z0-9_.-]+$/;

export const BILLING_PLAN_STATUSES = [
  "ACTIVE",
  "DRAFT",
  "RETIRED",
  "ARCHIVED",
] as const;

export const BILLING_PRORATION_POLICIES = [
  "IMMEDIATE_PRORATED",
  "NEXT_CYCLE",
  "FULL_PERIOD",
] as const;

export const BILLING_DISCOUNT_TYPES = [
  "PERCENTAGE",
  "FIXED_MINOR",
] as const;

export const BILLING_FEATURE_STATUSES = [
  "ACTIVE",
  "BETA",
  "DEPRECATED",
  "INACTIVE",
] as const;

export const BILLING_ANALYTICS_GRANULARITIES = [
  "day",
  "week",
  "month",
] as const;

export const BILLING_TIMEZONE_REGEX = /^[A-Za-z0-9_/+:-]+$/;

export const BILLING_ADDON_PRICING_MODELS = [
  "FLAT",
  "PER_STUDENT",
  "PER_CAMPUS",
  "PER_STAFF",
  "PER_GB",
  "TIERED",
] as const;

export const BILLING_SUBSCRIPTION_SORT_FIELDS = [
  "updatedAt",
  "createdAt",
  "currentPeriodEnd",
  "unitPriceMinor",
] as const;

export const BILLING_INVOICE_SORT_FIELDS = [
  "createdAt",
  "updatedAt",
  "dueAt",
  "issuedAt",
  "totalMinor",
  "balanceDueMinor",
  "status",
] as const;

export const BILLING_PAYMENT_SORT_FIELDS = [
  "createdAt",
  "updatedAt",
  "amountMinor",
  "status",
] as const;

export const BILLING_SORT_ORDERS = ["asc", "desc"] as const;

export const BILLING_SEARCH_REGEX = /^[A-Za-z0-9 .:_/\\%-]+$/;
export const BILLING_PAYMENT_SEARCH_REGEX = /^[A-Za-z0-9._:/%\\-]+$/;
export const BILLING_PLAN_ID_REGEX = /^[A-Za-z0-9_-]+$/;
export const BILLING_CURRENCY_REGEX = /^[A-Za-z]{3}$/;
export const BILLING_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isoDateTimeSchema = z.iso.datetime({ offset: true });
const nullableIsoDateTimeSchema = isoDateTimeSchema.nullable();
const isoCurrencySchema = z
  .string()
  .regex(/^[A-Za-z]{3}$/, "Expected 3-letter ISO-4217 currency code.")
  .transform((code) => code.toUpperCase());

const safeJsonRecordSchema = z.record(z.string(), z.unknown());

const summaryScalarRecordSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()])
);

function validateDateRange(
  val: { from?: string; to?: string },
  ctx: z.RefinementCtx
): void {
  if (val.from && val.to && Date.parse(val.from) > Date.parse(val.to)) {
    ctx.addIssue({
      code: "custom",
      path: ["from"],
      message: "Start date must be earlier than or equal to end date.",
    });
  }
}

// ─── Shared Pagination & Organization Summaries ─────────────────────────────

export const billingPaginationMetaSchema = z
  .object({
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(BILLING_LEGACY_LIST_MAX_PAGE_SIZE),
    totalPages: z.number().int().min(1),
    hasNextPage: z.boolean(),
    hasPreviousPage: z.boolean(),
  })
  .strict();

export const billingPaymentsPaginationMetaSchema = z
  .object({
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(BILLING_PAYMENTS_MAX_PAGE_SIZE),
    totalPages: z.number().int().min(1),
    hasNextPage: z.boolean(),
    hasPreviousPage: z.boolean(),
  })
  .strict();

export const billingOrganizationSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
  })
  .strict();

// ─── GET /api/platform/v1/overview (Multi-Currency) ──────────────────────────

export const billingCurrencyFinancialSummarySchema = z
  .object({
    currency: isoCurrencySchema,
    actualCollectedRevenueMinor: z.number().int(),
    netCollectedRevenueMinor: z.number().int(),
    pendingPaymentsMinor: z.number().int(),
    totalInvoicedMinor: z.number().int(),
    invoicePaidMinor: z.number().int(),
    outstandingBalanceMinor: z.number().int(),
    overdueBalanceMinor: z.number().int(),
    totalRefundedMinor: z.number().int(),
    invoiceRefundedMinor: z.number().int(),
    pendingRefundsMinor: z.number().int(),
    totalCreditNotesMinor: z.number().int(),
    remainingCreditNotesMinor: z.number().int(),
    projectedMrrMinor: z.number().int(),
    projectedArrMinor: z.number().int(),
    counts: z
      .object({
        invoicesPaid: z.number().int().min(0),
        invoicesOpen: z.number().int().min(0),
        invoicesPastDue: z.number().int().min(0),
        invoicesVoid: z.number().int().min(0),
        paymentsSucceeded: z.number().int().min(0),
        paymentsPending: z.number().int().min(0),
        paymentsFailed: z.number().int().min(0),
        refundsCompleted: z.number().int().min(0),
        activeSubscriptions: z.number().int().min(0),
      })
      .strict(),
  })
  .strict();

export const billingOverviewResponseSchema = z
  .object({
    asOf: isoDateTimeSchema,
    tenants: z
      .object({
        totalRegistered: z.number().int().min(0),
        active: z.number().int().min(0),
        trial: z.number().int().min(0),
        suspended: z.number().int().min(0),
        cancelled: z.number().int().min(0),
        pendingOnboarding: z.number().int().min(0),
      })
      .strict(),
    subscriptionDistribution: z.array(
      z
        .object({
          planId: z.string(),
          status: z.string(),
          count: z.number().int().min(0),
        })
        .strict()
    ),
    financialSummary: z
      .object({
        currency: isoCurrencySchema.nullable(),
        isMultiCurrency: z.boolean(),
        currencies: z.array(isoCurrencySchema),
        currencyBreakdown: z.array(billingCurrencyFinancialSummarySchema),
        actualCollectedRevenueMinor: z.number().int().nullable(),
        netCollectedRevenueMinor: z.number().int().nullable(),
        pendingPaymentsMinor: z.number().int().nullable(),
        totalInvoicedMinor: z.number().int().nullable(),
        outstandingBalanceMinor: z.number().int().nullable(),
        overdueBalanceMinor: z.number().int().nullable(),
        totalRefundedMinor: z.number().int().nullable(),
        totalCreditNotesMinor: z.number().int().nullable(),
        projectedMrrMinor: z.number().int().nullable(),
        projectedArrMinor: z.number().int().nullable(),
        disclaimer: z.string(),
      })
      .strict(),
    invoicesBreakdown: z
      .object({
        paidCount: z.number().int().min(0),
        openCount: z.number().int().min(0),
        pastDueCount: z.number().int().min(0),
        voidCount: z.number().int().min(0),
      })
      .strict(),
    failedPaymentsCount: z.number().int().min(0),
    activeAddonsCount: z.number().int().min(0),
  })
  .strict();

// ─── GET /api/platform/v1/subscriptions & /:tenantId ─────────────────────────

export const billingSubscriptionProfileDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    planId: z.string(),
    planVersion: z.number().int(),
    billingCycle: z.enum(BILLING_CYCLES),
    currency: isoCurrencySchema,
    unitPriceMinor: z.number().int(),
    billingEmail: z.string().nullable(),
    taxConfigId: z.uuid().nullable(),
    taxExempt: z.boolean(),
    trialEndsAt: nullableIsoDateTimeSchema,
    currentPeriodStart: nullableIsoDateTimeSchema,
    currentPeriodEnd: nullableIsoDateTimeSchema,
    graceEndsAt: nullableIsoDateTimeSchema,
    cancelAtPeriodEnd: z.boolean(),
    cancellationRequestedAt: nullableIsoDateTimeSchema,
    cancellationReason: z.string().nullable(),
    cancelledAt: nullableIsoDateTimeSchema,
    suspendedAt: nullableIsoDateTimeSchema,
    autoRenew: z.boolean(),
    paymentFailureCount: z.number().int(),
    lastPaymentFailedAt: nullableIsoDateTimeSchema,
    lastInvoicedPeriodEnd: nullableIsoDateTimeSchema,
    billingAnchorDay: z.number().int(),
    usageCounters: z.record(z.string(), z.number()),
    metadata: safeJsonRecordSchema,
    updatedBy: z.uuid().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const billingSubscriptionStateDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    planId: z.string(),
    status: z.enum(BILLING_SUBSCRIPTION_STATUSES),
    enabledModules: z.record(z.string(), z.boolean()),
    disabledModules: z.record(z.string(), z.boolean()),
    featureFlags: z.record(z.string(), z.boolean()),
    trialEndsAt: nullableIsoDateTimeSchema,
    currentPeriodEnd: nullableIsoDateTimeSchema,
    updatedBy: z.uuid().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
    version: z.number().int(),
  })
  .strict();

export const billingAddonDtoSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    pricingModel: z.enum(BILLING_ADDON_PRICING_MODELS),
    currency: isoCurrencySchema,
    unitPriceMinor: z.number().int(),
    billingCycle: z.enum(BILLING_CYCLES),
    linkedModuleIds: z.array(z.string()),
    linkedFeatureKeys: z.array(z.string()),
    usageLimitDelta: z.record(z.string(), z.number()),
    eligiblePlanIds: z.array(z.string()),
    isActive: z.boolean(),
    createdBy: z.uuid().nullable(),
    updatedBy: z.uuid().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const billingTenantAddonAssignmentDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    addonId: z.uuid(),
    quantity: z.number().int(),
    unitPriceMinor: z.number().int(),
    currency: isoCurrencySchema,
    status: z.string(),
    activatedAt: isoDateTimeSchema,
    expiresAt: nullableIsoDateTimeSchema,
    cancelledAt: nullableIsoDateTimeSchema,
    createdBy: z.uuid().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const billingSubscriptionHistoryEntryDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    eventType: z.string(),
    previousPlanId: z.string().nullable(),
    newPlanId: z.string().nullable(),
    previousStatus: z.string().nullable(),
    newStatus: z.string().nullable(),
    prorationCreditMinor: z.number().int(),
    prorationChargeMinor: z.number().int(),
    reason: z.string().nullable(),
    actorType: z.string(),
    actorId: z.uuid().nullable(),
    correlationId: z.string().nullable(),
    metadata: safeJsonRecordSchema,
    createdAt: isoDateTimeSchema,
  })
  .strict();

export const billingSubscriptionListItemDtoSchema = z
  .object({
    profile: billingSubscriptionProfileDtoSchema,
    organizationName: z.string(),
    organizationSlug: z.string(),
    organizationLifecycleStatus: z.string(),
    effectiveStatus: z.enum(BILLING_SUBSCRIPTION_STATUSES).nullable(),
  })
  .strict();

export const billingListSubscriptionsResponseSchema = z
  .object({
    items: z.array(billingSubscriptionListItemDtoSchema),
    meta: billingPaginationMetaSchema,
  })
  .strict();

export const billingTenantSubscriptionDetailResponseSchema = z
  .object({
    tenantId: z.uuid(),
    organization: billingOrganizationSummarySchema
      .extend({
        lifecycleStatus: z.string(),
      })
      .strict(),
    subscriptionState: billingSubscriptionStateDtoSchema.nullable(),
    commercialProfile: billingSubscriptionProfileDtoSchema.nullable(),
    addons: z.array(
      z
        .object({
          assignment: billingTenantAddonAssignmentDtoSchema,
          addon: billingAddonDtoSchema,
        })
        .strict()
    ),
    recentHistory: z.array(billingSubscriptionHistoryEntryDtoSchema),
  })
  .strict();

// ─── GET /api/platform/v1/billing/payments & /:id ────────────────────────────

export const billingPaymentLifecycleSummaryDtoSchema = z
  .object({
    initState: z.enum(BILLING_CHECKOUT_INIT_STATES).nullable(),
    attemptCount: z.number().int().min(0),
    recoveryAttemptCount: z.number().int().min(0),
    lastAttemptAt: nullableIsoDateTimeSchema,
    lastRecoveryAttemptAt: nullableIsoDateTimeSchema,
    lastErrorKind: z.enum(BILLING_PAYMENT_ERROR_KINDS).nullable(),
    lastErrorCode: z
      .string()
      .regex(/^[A-Z0-9_]{1,64}$/)
      .nullable(),
    outcomeClassification: z.enum(BILLING_PAYMENT_OUTCOME_CLASSIFICATIONS),
    hasActiveRecoveryLease: z.boolean(),
    hasCheckoutUrl: z.boolean(),
    isStale: z.boolean(),
  })
  .strict();

export const billingSanitizedPaymentDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    invoiceId: z.uuid(),
    provider: z.enum(BILLING_PAYMENT_PROVIDERS),
    providerReference: z.string(),
    providerTransactionId: z.string().nullable(),
    currency: isoCurrencySchema,
    amountMinor: z.number().int(),
    status: z.enum(BILLING_PAYMENT_STATUSES),
    failureCode: z.string().nullable(),
    failureReason: z.string().nullable(),
    verifiedByWebhook: z.boolean(),
    verifiedAt: nullableIsoDateTimeSchema,
    reconciledAt: nullableIsoDateTimeSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
    lifecycleSummary: billingPaymentLifecycleSummaryDtoSchema,
  })
  .strict();

export const billingPaymentInvoiceSummaryDtoSchema = z
  .object({
    id: z.uuid(),
    invoiceNumber: z.string(),
    status: z.enum(BILLING_INVOICE_STATUSES),
    currency: isoCurrencySchema,
    totalMinor: z.number().int(),
    balanceDueMinor: z.number().int(),
  })
  .strict();

export const billingPaymentDirectoryItemDtoSchema =
  billingSanitizedPaymentDtoSchema
    .extend({
      organization: billingOrganizationSummarySchema,
      invoice: billingPaymentInvoiceSummaryDtoSchema,
      openExceptionCount: z.number().int().min(0),
      hasOpenException: z.boolean(),
    })
    .strict();

export const billingListPaymentsResponseSchema = z
  .object({
    items: z.array(billingPaymentDirectoryItemDtoSchema),
    meta: billingPaymentsPaginationMetaSchema,
  })
  .strict();

export const billingPaymentExceptionSummaryDtoSchema = z
  .object({
    id: z.uuid(),
    exceptionCode: z.string(),
    category: z.string(),
    severity: z.enum(BILLING_EXCEPTION_SEVERITIES),
    status: z.enum(BILLING_EXCEPTION_STATUSES),
    title: z.string(),
    description: z.string(),
    sourceResourceType: z.string().nullable(),
    sourceResourceId: z.string().nullable(),
    slaDueAt: nullableIsoDateTimeSchema,
    resolvedAt: nullableIsoDateTimeSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
    summary: summaryScalarRecordSchema,
  })
  .strict();

export const billingPaymentAuditEventSummaryDtoSchema = z
  .object({
    id: z.uuid(),
    occurredAt: isoDateTimeSchema,
    action: z.string(),
    outcome: z.string(),
    actorType: z.string(),
    actorId: z.uuid().nullable(),
    resourceType: z.string(),
    resourceId: z.string().nullable(),
    summary: summaryScalarRecordSchema,
  })
  .strict();

export const billingPaymentDetailResponseSchema = z
  .object({
    payment: billingSanitizedPaymentDtoSchema
      .extend({
        openExceptionCount: z.number().int().min(0),
        hasOpenException: z.boolean(),
      })
      .strict(),
    organization: billingOrganizationSummarySchema
      .extend({
        lifecycleStatus: z.string(),
      })
      .strict(),
    invoice: z
      .object({
        id: z.uuid(),
        invoiceNumber: z.string(),
        billingCycle: z.enum(BILLING_CYCLES),
        status: z.enum(BILLING_INVOICE_STATUSES),
        currency: isoCurrencySchema,
        subtotalMinor: z.number().int(),
        discountTotalMinor: z.number().int(),
        taxTotalMinor: z.number().int(),
        adjustmentTotalMinor: z.number().int(),
        totalMinor: z.number().int(),
        amountPaidMinor: z.number().int(),
        amountRefundedMinor: z.number().int(),
        creditAppliedMinor: z.number().int(),
        balanceDueMinor: z.number().int(),
        dueAt: isoDateTimeSchema,
        issuedAt: nullableIsoDateTimeSchema,
        paidAt: nullableIsoDateTimeSchema,
        voidedAt: nullableIsoDateTimeSchema,
      })
      .strict(),
    lifecycleSummary: billingPaymentLifecycleSummaryDtoSchema,
    relatedExceptions: z
      .object({
        items: z.array(billingPaymentExceptionSummaryDtoSchema),
        openCount: z.number().int().min(0),
        returnedCount: z.number().int().min(0),
        limit: z.number().int().min(1),
        truncated: z.boolean(),
      })
      .strict(),
    auditHistory: z
      .object({
        items: z.array(billingPaymentAuditEventSummaryDtoSchema),
        returnedCount: z.number().int().min(0),
        limit: z.number().int().min(1),
        truncated: z.boolean(),
      })
      .strict(),
  })
  .strict();

// ─── GET /api/platform/v1/billing/invoices & /:id ────────────────────────────

export const billingInvoiceDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    invoiceNumber: z.string(),
    billingCycle: z.enum(BILLING_CYCLES),
    periodStart: isoDateTimeSchema,
    periodEnd: isoDateTimeSchema,
    dueAt: isoDateTimeSchema,
    currency: isoCurrencySchema,
    subtotalMinor: z.number().int(),
    discountTotalMinor: z.number().int(),
    taxTotalMinor: z.number().int(),
    adjustmentTotalMinor: z.number().int(),
    totalMinor: z.number().int(),
    amountPaidMinor: z.number().int(),
    amountRefundedMinor: z.number().int(),
    creditAppliedMinor: z.number().int(),
    balanceDueMinor: z.number().int(),
    status: z.enum(BILLING_INVOICE_STATUSES),
    discountCodeId: z.uuid().nullable(),
    taxConfigId: z.uuid().nullable(),
    notes: z.string().nullable(),
    issuedAt: nullableIsoDateTimeSchema,
    paidAt: nullableIsoDateTimeSchema,
    voidedAt: nullableIsoDateTimeSchema,
    voidReason: z.string().nullable(),
    createdBy: z.uuid().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const billingInvoiceListItemDtoSchema = z
  .object({
    invoice: billingInvoiceDtoSchema,
    organizationName: z.string(),
  })
  .strict();

export const billingListInvoicesResponseSchema = z
  .object({
    items: z.array(billingInvoiceListItemDtoSchema),
    meta: billingPaginationMetaSchema,
  })
  .strict();

export const billingInvoiceLineItemDtoSchema = z
  .object({
    id: z.uuid(),
    invoiceId: z.uuid(),
    tenantId: z.uuid(),
    lineType: z.enum(BILLING_INVOICE_LINE_TYPES),
    description: z.string(),
    referenceKey: z.string().nullable(),
    quantity: z.number().int(),
    unitAmountMinor: z.number().int(),
    lineTotalMinor: z.number().int(),
    taxMinor: z.number().int(),
    metadata: safeJsonRecordSchema,
    createdAt: isoDateTimeSchema,
  })
  .strict();

export const billingAdjustmentDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    invoiceId: z.uuid(),
    adjustmentType: z.enum(BILLING_ADJUSTMENT_TYPES),
    currency: isoCurrencySchema,
    amountMinor: z.number().int(),
    reason: z.string(),
    approvalId: z.uuid().nullable(),
    status: z.enum(BILLING_ADJUSTMENT_STATUSES),
    requestedBy: z.uuid(),
    approvedBy: z.uuid().nullable(),
    appliedAt: nullableIsoDateTimeSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const billingInvoiceDetailResponseSchema = z
  .object({
    invoice: billingInvoiceDtoSchema,
    lineItems: z.array(billingInvoiceLineItemDtoSchema),
    payments: z.array(billingSanitizedPaymentDtoSchema),
    adjustments: z.array(billingAdjustmentDtoSchema),
  })
  .strict();

// ─── Request Query Parameter Schemas ─────────────────────────────────────────

export const billingListSubscriptionsQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(BILLING_LEGACY_LIST_MAX_PAGE_SIZE).optional(),
    sortBy: z.enum(BILLING_SUBSCRIPTION_SORT_FIELDS).optional(),
    sortOrder: z.enum(BILLING_SORT_ORDERS).optional(),
    tenantId: z.uuid().optional(),
    status: z.enum(BILLING_SUBSCRIPTION_STATUSES).optional(),
    planId: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(BILLING_PLAN_ID_REGEX)
      .optional(),
    billingCycle: z.enum(BILLING_CYCLES).optional(),
    currency: isoCurrencySchema.optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_SEARCH_REGEX)
      .optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .strict()
  .superRefine(validateDateRange);

export const billingListInvoicesQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(BILLING_LEGACY_LIST_MAX_PAGE_SIZE).optional(),
    sortBy: z.enum(BILLING_INVOICE_SORT_FIELDS).optional(),
    sortOrder: z.enum(BILLING_SORT_ORDERS).optional(),
    invoiceId: z.uuid().optional(),
    tenantId: z.uuid().optional(),
    status: z.enum(BILLING_INVOICE_STATUSES).optional(),
    billingCycle: z.enum(BILLING_CYCLES).optional(),
    currency: isoCurrencySchema.optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_SEARCH_REGEX)
      .optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .strict()
  .superRefine(validateDateRange);

export const billingListPaymentsQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(BILLING_PAYMENTS_MAX_PAGE_SIZE).optional(),
    sortBy: z.enum(BILLING_PAYMENT_SORT_FIELDS).optional(),
    sortOrder: z.enum(BILLING_SORT_ORDERS).optional(),
    paymentId: z.uuid().optional(),
    invoiceId: z.uuid().optional(),
    tenantId: z.uuid().optional(),
    providerReference: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    provider: z.enum(BILLING_PAYMENT_PROVIDERS).optional(),
    status: z.enum(BILLING_PAYMENT_STATUSES).optional(),
    currency: isoCurrencySchema.optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
    initState: z.enum(BILLING_CHECKOUT_INIT_STATES).optional(),
    outcomeClassification: z
      .enum(BILLING_PAYMENT_OUTCOME_CLASSIFICATIONS)
      .optional(),
    recoveryState: z.enum(BILLING_PAYMENT_RECOVERY_STATES).optional(),
    outcomeUnknownOnly: z.boolean().optional(),
    staleOnly: z.boolean().optional(),
    hasOpenException: z.boolean().optional(),
    hasActiveRecoveryLease: z.boolean().optional(),
  })
  .strict()
  .superRefine(validateDateRange);

// ─── Phase 87V: Secondary Billing & Operational Read Contracts ──────────────

const billingRefSummaryInvoiceSchema = z
  .object({
    id: z.uuid(),
    invoiceNumber: z.string(),
    status: z.enum(BILLING_INVOICE_STATUSES),
    currency: isoCurrencySchema,
    totalMinor: z.number().int(),
  })
  .strict();

// ─── GET /api/platform/v1/billing/refunds ────────────────────────────────────

export const billingRefundItemDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    paymentId: z.uuid(),
    invoiceId: z.uuid(),
    currency: isoCurrencySchema,
    amountMinor: z.number().int().min(0),
    reason: z.string(),
    status: z.enum(BILLING_REFUND_STATUSES),
    providerRefundId: z.string().nullable(),
    processedAt: nullableIsoDateTimeSchema,
    failureReason: z.string().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
    organization: billingOrganizationSummarySchema,
    payment: z
      .object({
        id: z.uuid(),
        provider: z.enum(BILLING_PAYMENT_PROVIDERS),
        providerReference: z.string(),
        status: z.enum(BILLING_PAYMENT_STATUSES),
        currency: isoCurrencySchema,
        amountMinor: z.number().int(),
      })
      .strict(),
    invoice: billingRefSummaryInvoiceSchema,
    approvalSummary: z
      .object({
        hasApproval: z.boolean(),
        approvalId: z.uuid().nullable(),
        status: z.enum(BILLING_REFUND_STATUSES),
        requestedBy: z.uuid(),
        approvedBy: z.uuid().nullable(),
      })
      .strict(),
  })
  .strict();

export const billingListRefundsResponseSchema = z
  .object({
    items: z.array(billingRefundItemDtoSchema),
    meta: billingPaymentsPaginationMetaSchema,
  })
  .strict();

export const billingListRefundsQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(BILLING_PAYMENTS_MAX_PAGE_SIZE).optional(),
    sortBy: z.enum(BILLING_REFUND_SORT_FIELDS).optional(),
    sortOrder: z.enum(BILLING_SORT_ORDERS).optional(),
    refundId: z.uuid().optional(),
    paymentId: z.uuid().optional(),
    invoiceId: z.uuid().optional(),
    tenantId: z.uuid().optional(),
    provider: z.enum(BILLING_PAYMENT_PROVIDERS).optional(),
    status: z.enum(BILLING_REFUND_STATUSES).optional(),
    currency: isoCurrencySchema.optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .strict()
  .superRefine(validateDateRange);

// ─── GET /api/platform/v1/billing/adjustments ────────────────────────────────

export const billingAdjustmentItemDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    invoiceId: z.uuid(),
    adjustmentType: z.enum(BILLING_ADJUSTMENT_TYPES),
    currency: isoCurrencySchema,
    amountMinor: z.number().int().min(0),
    reason: z.string(),
    status: z.string(),
    appliedAt: nullableIsoDateTimeSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
    organization: billingOrganizationSummarySchema,
    invoice: billingRefSummaryInvoiceSchema,
    approvalSummary: z
      .object({
        hasApproval: z.boolean(),
        approvalId: z.uuid().nullable(),
        status: z.string(),
        requestedBy: z.uuid(),
        approvedBy: z.uuid().nullable(),
        appliedAt: nullableIsoDateTimeSchema,
      })
      .strict(),
  })
  .strict();

export const billingListAdjustmentsResponseSchema = z
  .object({
    items: z.array(billingAdjustmentItemDtoSchema),
    meta: billingPaymentsPaginationMetaSchema,
  })
  .strict();

export const billingListAdjustmentsQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(BILLING_PAYMENTS_MAX_PAGE_SIZE).optional(),
    sortBy: z.enum(BILLING_ADJUSTMENT_SORT_FIELDS).optional(),
    sortOrder: z.enum(BILLING_SORT_ORDERS).optional(),
    adjustmentId: z.uuid().optional(),
    invoiceId: z.uuid().optional(),
    tenantId: z.uuid().optional(),
    adjustmentType: z.enum(BILLING_ADJUSTMENT_TYPES).optional(),
    status: z.enum(BILLING_ADJUSTMENT_STATUSES).optional(),
    currency: isoCurrencySchema.optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .strict()
  .superRefine(validateDateRange);

// ─── GET /api/platform/v1/billing/credit-notes ───────────────────────────────

export const billingCreditNoteItemDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    invoiceId: z.uuid().nullable(),
    refundId: z.uuid().nullable(),
    creditNoteNumber: z.string(),
    currency: isoCurrencySchema,
    amountMinor: z.number().int().min(0),
    remainingMinor: z.number().int().min(0),
    reason: z.string(),
    status: z.enum(BILLING_CREDIT_NOTE_STATUSES),
    issuedBy: z.uuid(),
    issuedAt: isoDateTimeSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
    organization: billingOrganizationSummarySchema,
    invoice: billingRefSummaryInvoiceSchema.nullable(),
    refund: z
      .object({
        id: z.uuid(),
        paymentId: z.uuid(),
        status: z.enum(BILLING_REFUND_STATUSES),
        currency: isoCurrencySchema,
        amountMinor: z.number().int(),
      })
      .strict()
      .nullable(),
    relatedInvoiceAdjustments: z.array(
      z
        .object({
          id: z.uuid(),
          adjustmentType: z.enum(BILLING_ADJUSTMENT_TYPES),
          status: z.string(),
          currency: isoCurrencySchema,
          amountMinor: z.number().int(),
          appliedAt: nullableIsoDateTimeSchema,
        })
        .strict()
    ),
  })
  .strict();

export const billingListCreditNotesResponseSchema = z
  .object({
    items: z.array(billingCreditNoteItemDtoSchema),
    meta: billingPaymentsPaginationMetaSchema,
  })
  .strict();

export const billingListCreditNotesQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(BILLING_PAYMENTS_MAX_PAGE_SIZE).optional(),
    sortBy: z.enum(BILLING_CREDIT_NOTE_SORT_FIELDS).optional(),
    sortOrder: z.enum(BILLING_SORT_ORDERS).optional(),
    creditNoteId: z.uuid().optional(),
    creditNoteNumber: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    invoiceId: z.uuid().optional(),
    refundId: z.uuid().optional(),
    tenantId: z.uuid().optional(),
    currency: isoCurrencySchema.optional(),
    status: z.enum(BILLING_CREDIT_NOTE_STATUSES).optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .strict()
  .superRefine(validateDateRange);

// ─── GET /api/platform/v1/billing/dunning ────────────────────────────────────

export const billingDunningListItemDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    invoiceId: z.uuid(),
    attemptNumber: z.number().int().min(1),
    status: z.enum(BILLING_DUNNING_STATUSES),
    channel: z.string(),
    scheduledAt: isoDateTimeSchema,
    executedAt: nullableIsoDateTimeSchema,
    nextRetryAt: nullableIsoDateTimeSchema,
    lastAttemptAt: nullableIsoDateTimeSchema,
    nextScheduledAttemptAt: nullableIsoDateTimeSchema,
    outcomeClassification: z.enum(BILLING_DUNNING_OUTCOME_CLASSIFICATIONS),
    outcomeMessage: z.string().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
    organization: billingOrganizationSummarySchema,
    invoice: billingRefSummaryInvoiceSchema
      .extend({
        balanceDueMinor: z.number().int(),
      })
      .strict(),
  })
  .strict();

export const billingListDunningResponseSchema = z
  .object({
    items: z.array(billingDunningListItemDtoSchema),
    meta: billingPaymentsPaginationMetaSchema,
  })
  .strict();

export const billingListDunningQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(BILLING_PAYMENTS_MAX_PAGE_SIZE).optional(),
    sortBy: z.enum(BILLING_DUNNING_SORT_FIELDS).optional(),
    sortOrder: z.enum(BILLING_SORT_ORDERS).optional(),
    dunningId: z.uuid().optional(),
    invoiceId: z.uuid().optional(),
    tenantId: z.uuid().optional(),
    status: z.enum(BILLING_DUNNING_STATUSES).optional(),
    channel: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(BILLING_CHANNEL_REGEX)
      .transform((value) => value.toUpperCase())
      .optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .strict()
  .superRefine(validateDateRange);

// ─── GET /api/platform/v1/billing/webhooks ───────────────────────────────────

/**
 * Strictly excludes `payload`, `payloadHash`, signing headers, signatures,
 * and stack traces. `processingStatus` accepts omission defensively to handle
 * duplicate webhook payloads where the status may be absent.
 */
export const billingWebhookEventItemDtoSchema = z
  .object({
    id: z.uuid(),
    provider: z.enum(BILLING_PAYMENT_PROVIDERS),
    externalEventId: z.string(),
    eventType: z.string(),
    providerReference: z.string().nullable(),
    signatureValid: z.boolean(),
    processingStatus: z.string().nullable().optional(),
    processingOutcome: z.enum(BILLING_WEBHOOK_PROCESSING_OUTCOMES).optional(),
    errorMessage: z.string().nullable(),
    receivedAt: isoDateTimeSchema,
    processedAt: nullableIsoDateTimeSchema,
    relatedPayment: z
      .object({
        id: z.uuid(),
        tenantId: z.uuid(),
        invoiceId: z.uuid(),
        providerReference: z.string(),
        status: z.enum(BILLING_PAYMENT_STATUSES),
        currency: isoCurrencySchema,
        amountMinor: z.number().int(),
      })
      .strict()
      .nullable(),
  })
  .strict();

export const billingListWebhooksResponseSchema = z
  .object({
    items: z.array(billingWebhookEventItemDtoSchema),
    meta: billingPaymentsPaginationMetaSchema,
  })
  .strict();

export const billingListWebhooksQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(BILLING_PAYMENTS_MAX_PAGE_SIZE).optional(),
    sortBy: z.enum(BILLING_WEBHOOK_SORT_FIELDS).optional(),
    sortOrder: z.enum(BILLING_SORT_ORDERS).optional(),
    eventId: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    provider: z.enum(BILLING_PAYMENT_PROVIDERS).optional(),
    eventType: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    processingStatus: z.enum(BILLING_WEBHOOK_PROCESSING_STATUSES).optional(),
    providerReference: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    signatureValid: z.boolean().optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .strict()
  .superRefine(validateDateRange);

// ─── GET /api/platform/v1/billing/reconciliation ─────────────────────────────

export const billingCurrencyReconciliationSummarySchema = z
  .object({
    currency: isoCurrencySchema,
    settledPaymentsTotalMinor: z.number().int(),
    matchedPaymentsTotalMinor: z.number().int(),
    unmatchedPaymentsTotalMinor: z.number().int(),
    failedPaymentsTotalMinor: z.number().int(),
    invoicePaidSumMinor: z.number().int(),
    invoiceRefundedSumMinor: z.number().int(),
    outstandingInvoiceTotalMinor: z.number().int(),
    completedRefundsMinor: z.number().int(),
    pendingRefundsMinor: z.number().int(),
    netCollectedCashMinor: z.number().int(),
    discrepancyMinor: z.number().int(),
    refundDiscrepancyMinor: z.number().int(),
    matchedPaymentsCount: z.number().int().min(0),
    unmatchedPaymentsCount: z.number().int().min(0),
    pendingPaymentsCount: z.number().int().min(0),
    failedPaymentsCount: z.number().int().min(0),
    initiatingPaymentsCount: z.number().int().min(0),
    outcomeUnknownPaymentsCount: z.number().int().min(0),
    stalePendingPaymentsCount: z.number().int().min(0),
    openPaymentExceptionsCount: z.number().int().min(0),
  })
  .strict();

export const billingCurrencyProviderReconciliationSummarySchema = z
  .object({
    currency: isoCurrencySchema,
    provider: z.enum(BILLING_PAYMENT_PROVIDERS),
    settledPaymentsTotalMinor: z.number().int(),
    matchedPaymentsTotalMinor: z.number().int(),
    unmatchedPaymentsTotalMinor: z.number().int(),
    failedPaymentsTotalMinor: z.number().int(),
    completedRefundsMinor: z.number().int(),
    pendingRefundsMinor: z.number().int(),
    netCollectedCashMinor: z.number().int(),
    settledPaymentsCount: z.number().int().min(0),
    matchedPaymentsCount: z.number().int().min(0),
    unmatchedPaymentsCount: z.number().int().min(0),
    pendingPaymentsCount: z.number().int().min(0),
    failedPaymentsCount: z.number().int().min(0),
    initiatingPaymentsCount: z.number().int().min(0),
    outcomeUnknownPaymentsCount: z.number().int().min(0),
    stalePendingPaymentsCount: z.number().int().min(0),
    completedRefundsCount: z.number().int().min(0),
    openPaymentExceptionsCount: z.number().int().min(0),
  })
  .strict();

export const billingReconciliationResponseSchema = z
  .object({
    asOf: isoDateTimeSchema,
    currency: isoCurrencySchema.nullable(),
    isMultiCurrency: z.boolean(),
    currencies: z.array(isoCurrencySchema),
    byCurrency: z.array(billingCurrencyReconciliationSummarySchema),
    byCurrencyAndProvider: z.array(
      billingCurrencyProviderReconciliationSummarySchema
    ),
    unknownReferenceWebhooksByProvider: z.array(
      z
        .object({
          provider: z.enum(BILLING_PAYMENT_PROVIDERS),
          count: z.number().int().min(0),
        })
        .strict()
    ),
    settledPaymentsTotalMinor: z.number().int().nullable(),
    invoicePaidSumMinor: z.number().int().nullable(),
    completedRefundsMinor: z.number().int().nullable(),
    netCollectedCashMinor: z.number().int().nullable(),
    discrepancyMinor: z.number().int().nullable(),
    pendingPaymentsCount: z.number().int().min(0),
    failedPaymentsCount: z.number().int().min(0),
    initiatingPaymentsCount: z.number().int().min(0),
    outcomeUnknownPaymentsCount: z.number().int().min(0),
    stalePendingPaymentsCount: z.number().int().min(0),
    matchedPaymentsCount: z.number().int().min(0),
    unmatchedPaymentsCount: z.number().int().min(0),
    openPaymentExceptionsCount: z.number().int().min(0),
    unknownReferenceWebhooksCount: z.number().int().min(0),
    recentWebhookEvents: z.array(billingWebhookEventItemDtoSchema),
    webhookEvents: z
      .object({
        items: z.array(billingWebhookEventItemDtoSchema),
        meta: billingPaymentsPaginationMetaSchema,
      })
      .strict(),
  })
  .strict();

export const billingReconciliationQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(BILLING_PAYMENTS_MAX_PAGE_SIZE).optional(),
    currency: isoCurrencySchema.optional(),
    provider: z.enum(BILLING_PAYMENT_PROVIDERS).optional(),
  })
  .strict();

// ─── GET /api/platform/v1/exceptions ─────────────────────────────────────────

export const billingExceptionListItemDtoSchema = z
  .object({
    id: z.uuid(),
    exceptionCode: z.string(),
    category: z.string(),
    severity: z.enum(BILLING_EXCEPTION_SEVERITIES),
    status: z.enum(BILLING_EXCEPTION_STATUSES),
    tenantId: z.uuid().nullable(),
    sourceResourceType: z.string().nullable(),
    sourceResourceId: z.string().nullable(),
    title: z.string(),
    description: z.string(),
    context: safeJsonRecordSchema,
    assignedTo: z.uuid().nullable(),
    slaDueAt: nullableIsoDateTimeSchema,
    resolvedBy: z.uuid().nullable(),
    resolvedAt: nullableIsoDateTimeSchema,
    resolutionNotes: z.string().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const billingListExceptionsResponseSchema = z
  .object({
    items: z.array(billingExceptionListItemDtoSchema),
    meta: billingPaginationMetaSchema,
  })
  .strict();

export const billingListExceptionsQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(BILLING_LEGACY_LIST_MAX_PAGE_SIZE).optional(),
    sortBy: z.enum(BILLING_EXCEPTION_SORT_FIELDS).optional(),
    sortOrder: z.enum(BILLING_SORT_ORDERS).optional(),
    status: z.enum(BILLING_EXCEPTION_STATUSES).optional(),
    severity: z.enum(BILLING_EXCEPTION_SEVERITIES).optional(),
    tenantId: z.uuid().optional(),
    category: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(BILLING_UPPER_CODE_REGEX)
      .transform((value) => value.toUpperCase())
      .optional(),
    exceptionCode: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(BILLING_UPPER_CODE_REGEX)
      .transform((value) => value.toUpperCase())
      .optional(),
    sourceResourceType: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(BILLING_SOURCE_RESOURCE_TYPE_REGEX)
      .optional(),
    sourceResourceId: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX)
      .optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_SEARCH_REGEX)
      .optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .strict()
  .superRefine(validateDateRange);

export type BillingCycle = (typeof BILLING_CYCLES)[number];
export type BillingSubscriptionStatus = (typeof BILLING_SUBSCRIPTION_STATUSES)[number];
export type BillingInvoiceStatus = (typeof BILLING_INVOICE_STATUSES)[number];
export type BillingInvoiceLineType = (typeof BILLING_INVOICE_LINE_TYPES)[number];
export type BillingPaymentStatus = (typeof BILLING_PAYMENT_STATUSES)[number];
export type BillingPaymentProvider = (typeof BILLING_PAYMENT_PROVIDERS)[number];
export type BillingCheckoutInitState = (typeof BILLING_CHECKOUT_INIT_STATES)[number];
export type BillingPaymentErrorKind = (typeof BILLING_PAYMENT_ERROR_KINDS)[number];
export type BillingPaymentOutcomeClassification =
  (typeof BILLING_PAYMENT_OUTCOME_CLASSIFICATIONS)[number];
export type BillingPaymentRecoveryState =
  (typeof BILLING_PAYMENT_RECOVERY_STATES)[number];
export type BillingSubscriptionSortField =
  (typeof BILLING_SUBSCRIPTION_SORT_FIELDS)[number];
export type BillingInvoiceSortField = (typeof BILLING_INVOICE_SORT_FIELDS)[number];
export type BillingPaymentSortField = (typeof BILLING_PAYMENT_SORT_FIELDS)[number];
export type BillingSortOrder = (typeof BILLING_SORT_ORDERS)[number];

export type BillingPaginationMetaDto = z.infer<typeof billingPaginationMetaSchema>;
export type BillingPaymentsPaginationMetaDto = z.infer<
  typeof billingPaymentsPaginationMetaSchema
>;
export type BillingCurrencyFinancialSummaryDto = z.infer<
  typeof billingCurrencyFinancialSummarySchema
>;
export type BillingOverviewResponseDto = z.infer<
  typeof billingOverviewResponseSchema
>;
export type BillingSubscriptionProfileDto = z.infer<
  typeof billingSubscriptionProfileDtoSchema
>;
export type BillingSubscriptionListItemDto = z.infer<
  typeof billingSubscriptionListItemDtoSchema
>;
export type BillingListSubscriptionsResponseDto = z.infer<
  typeof billingListSubscriptionsResponseSchema
>;
export type BillingTenantSubscriptionDetailResponseDto = z.infer<
  typeof billingTenantSubscriptionDetailResponseSchema
>;
export type BillingInvoiceDto = z.infer<typeof billingInvoiceDtoSchema>;
export type BillingInvoiceListItemDto = z.infer<
  typeof billingInvoiceListItemDtoSchema
>;
export type BillingListInvoicesResponseDto = z.infer<
  typeof billingListInvoicesResponseSchema
>;
export type BillingInvoiceLineItemDto = z.infer<
  typeof billingInvoiceLineItemDtoSchema
>;
export type BillingAdjustmentDto = z.infer<typeof billingAdjustmentDtoSchema>;
export type BillingInvoiceDetailResponseDto = z.infer<
  typeof billingInvoiceDetailResponseSchema
>;
export type BillingPaymentLifecycleSummaryDto = z.infer<
  typeof billingPaymentLifecycleSummaryDtoSchema
>;
export type BillingSanitizedPaymentDto = z.infer<
  typeof billingSanitizedPaymentDtoSchema
>;
export type BillingPaymentDirectoryItemDto = z.infer<
  typeof billingPaymentDirectoryItemDtoSchema
>;
export type BillingListPaymentsResponseDto = z.infer<
  typeof billingListPaymentsResponseSchema
>;
export type BillingPaymentExceptionSummaryDto = z.infer<
  typeof billingPaymentExceptionSummaryDtoSchema
>;
export type BillingPaymentAuditEventSummaryDto = z.infer<
  typeof billingPaymentAuditEventSummaryDtoSchema
>;
export type BillingPaymentDetailResponseDto = z.infer<
  typeof billingPaymentDetailResponseSchema
>;

export type BillingListSubscriptionsQuery = z.input<
  typeof billingListSubscriptionsQuerySchema
>;
export type BillingListInvoicesQuery = z.input<
  typeof billingListInvoicesQuerySchema
>;
export type BillingListPaymentsQuery = z.input<
  typeof billingListPaymentsQuerySchema
>;

export type BillingRefundStatus = (typeof BILLING_REFUND_STATUSES)[number];
export type BillingCreditNoteStatus = (typeof BILLING_CREDIT_NOTE_STATUSES)[number];
export type BillingDunningStatus = (typeof BILLING_DUNNING_STATUSES)[number];
export type BillingDunningOutcomeClassification =
  (typeof BILLING_DUNNING_OUTCOME_CLASSIFICATIONS)[number];
export type BillingWebhookProcessingStatus =
  (typeof BILLING_WEBHOOK_PROCESSING_STATUSES)[number];
export type BillingWebhookProcessingOutcome =
  (typeof BILLING_WEBHOOK_PROCESSING_OUTCOMES)[number];
export type BillingExceptionSeverity = (typeof BILLING_EXCEPTION_SEVERITIES)[number];
export type BillingExceptionStatus = (typeof BILLING_EXCEPTION_STATUSES)[number];
export type BillingAdjustmentType = (typeof BILLING_ADJUSTMENT_TYPES)[number];
export type BillingAdjustmentStatus = (typeof BILLING_ADJUSTMENT_STATUSES)[number];
export type BillingRefundSortField = (typeof BILLING_REFUND_SORT_FIELDS)[number];
export type BillingAdjustmentSortField = (typeof BILLING_ADJUSTMENT_SORT_FIELDS)[number];
export type BillingCreditNoteSortField = (typeof BILLING_CREDIT_NOTE_SORT_FIELDS)[number];
export type BillingDunningSortField = (typeof BILLING_DUNNING_SORT_FIELDS)[number];
export type BillingWebhookSortField = (typeof BILLING_WEBHOOK_SORT_FIELDS)[number];
export type BillingExceptionSortField = (typeof BILLING_EXCEPTION_SORT_FIELDS)[number];

export type BillingRefundItemDto = z.infer<typeof billingRefundItemDtoSchema>;
export type BillingListRefundsResponseDto = z.infer<
  typeof billingListRefundsResponseSchema
>;
export type BillingAdjustmentItemDto = z.infer<typeof billingAdjustmentItemDtoSchema>;
export type BillingListAdjustmentsResponseDto = z.infer<
  typeof billingListAdjustmentsResponseSchema
>;
export type BillingCreditNoteItemDto = z.infer<typeof billingCreditNoteItemDtoSchema>;
export type BillingListCreditNotesResponseDto = z.infer<
  typeof billingListCreditNotesResponseSchema
>;
export type BillingDunningListItemDto = z.infer<typeof billingDunningListItemDtoSchema>;
export type BillingListDunningResponseDto = z.infer<
  typeof billingListDunningResponseSchema
>;
export type BillingWebhookEventItemDto = z.infer<
  typeof billingWebhookEventItemDtoSchema
>;
export type BillingListWebhooksResponseDto = z.infer<
  typeof billingListWebhooksResponseSchema
>;
export type BillingCurrencyReconciliationSummaryDto = z.infer<
  typeof billingCurrencyReconciliationSummarySchema
>;
export type BillingCurrencyProviderReconciliationSummaryDto = z.infer<
  typeof billingCurrencyProviderReconciliationSummarySchema
>;
export type BillingReconciliationResponseDto = z.infer<
  typeof billingReconciliationResponseSchema
>;
export type BillingExceptionListItemDto = z.infer<
  typeof billingExceptionListItemDtoSchema
>;
export type BillingListExceptionsResponseDto = z.infer<
  typeof billingListExceptionsResponseSchema
>;

export type BillingListRefundsQuery = z.input<typeof billingListRefundsQuerySchema>;
export type BillingListAdjustmentsQuery = z.input<
  typeof billingListAdjustmentsQuerySchema
>;
export type BillingListCreditNotesQuery = z.input<
  typeof billingListCreditNotesQuerySchema
>;
export type BillingListDunningQuery = z.input<typeof billingListDunningQuerySchema>;
export type BillingListWebhooksQuery = z.input<typeof billingListWebhooksQuerySchema>;
export type BillingReconciliationQuery = z.input<
  typeof billingReconciliationQuerySchema
>;
export type BillingListExceptionsQuery = z.input<
  typeof billingListExceptionsQuerySchema
>;

// ─── Phase 87W: Analytics, Plans, Catalog, Discounts & History Contracts ────

const pgSafeBigintSchema = z
  .union([
    z.number().int().refine(Number.isSafeInteger, {
      message: "Financial integer exceeded safe precision.",
    }),
    z
      .string()
      .trim()
      .regex(/^-?\d+$/, "Expected integer string for bigint aggregate.")
      .transform((raw, ctx) => {
        const big = BigInt(raw);
        if (
          big > BigInt(Number.MAX_SAFE_INTEGER) ||
          big < BigInt(Number.MIN_SAFE_INTEGER)
        ) {
          ctx.addIssue({
            code: "custom",
            message: "Financial bigint exceeded safe JS integer range.",
          });
          return z.NEVER;
        }
        return Number(big);
      }),
  ]);

export const billingAnalyticsQuerySchema = z
  .object({
    from: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}/, "Start date must be an ISO date string.")
      .optional(),
    to: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}/, "End date must be an ISO date string.")
      .optional(),
    granularity: z.enum(BILLING_ANALYTICS_GRANULARITIES).optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(BILLING_TIMEZONE_REGEX, "Unsupported timezone identifier.")
      .optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.from && val.to) {
      const fromMs = Date.parse(val.from);
      const toMs = Date.parse(val.to);
      if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
        ctx.addIssue({
          code: "custom",
          path: ["from"],
          message: "Invalid date range provided for analytics.",
        });
        return;
      }
      if (fromMs > toMs) {
        ctx.addIssue({
          code: "custom",
          path: ["from"],
          message: "Start date must be earlier than or equal to end date.",
        });
      }
      const maxSpanMs = 366 * 24 * 60 * 60 * 1000;
      if (toMs - fromMs > maxSpanMs) {
        ctx.addIssue({
          code: "custom",
          path: ["to"],
          message: "Date range cannot exceed 366 days.",
        });
      }
    }
  });

export const billingAnalyticsResponseSchema = z
  .object({
    zeroPii: z.literal(true),
    reportingPeriod: z
      .object({
        from: isoDateTimeSchema,
        to: isoDateTimeSchema,
        granularity: z.enum(BILLING_ANALYTICS_GRANULARITIES),
        timezone: z.string(),
      })
      .strict(),
    institutions: z
      .object({
        totalRegistered: z.number().int().min(0),
        active: z.number().int().min(0),
        trial: z.number().int().min(0),
        suspended: z.number().int().min(0),
        cancelled: z.number().int().min(0),
        newRegistrationsInPeriod: z.number().int().min(0),
        lifecycleDistribution: z.array(
          z
            .object({
              status: z.string(),
              count: z.number().int().min(0),
            })
            .strict()
        ),
      })
      .strict(),
    subscriptions: z
      .object({
        byStatus: z.array(
          z
            .object({
              status: z.enum(BILLING_SUBSCRIPTION_STATUSES),
              count: z.number().int().min(0),
            })
            .strict()
        ),
        byPlan: z.array(
          z
            .object({
              planId: z.string(),
              planName: z.string(),
              planCode: z.string(),
              count: z.number().int().min(0),
            })
            .strict()
        ),
        commercialCoverage: z
          .object({
            totalProvisioned: z.number().int().min(0),
            withCommercialProfile: z.number().int().min(0),
            baselineProvisioningOnly: z.number().int().min(0),
          })
          .strict(),
      })
      .strict(),
    billing: z
      .object({
        revenueByCurrency: z.array(
          z
            .object({
              currency: isoCurrencySchema,
              collectedMinor: pgSafeBigintSchema,
              paymentCount: z.number().int().min(0),
            })
            .strict()
        ),
        invoiceSummary: z.array(
          z
            .object({
              currency: isoCurrencySchema,
              status: z.enum(BILLING_INVOICE_STATUSES),
              count: z.number().int().min(0),
              totalMinor: pgSafeBigintSchema,
              outstandingMinor: pgSafeBigintSchema,
            })
            .strict()
        ),
      })
      .strict(),
    moduleAdoption: z.array(
      z
        .object({
          moduleId: z.string(),
          enabledCount: z.number().int().min(0),
        })
        .strict()
    ),
    operations: z
      .object({
        openSupportTickets: z.number().int().min(0),
        activeIncidents: z.number().int().min(0),
        openExceptions: z.number().int().min(0),
        failedProvisioningJobs: z.number().int().min(0),
      })
      .strict(),
    timeseries: z
      .object({
        registrations: z.array(
          z
            .object({
              bucket: z.string(),
              registrations: z.number().int().min(0),
            })
            .strict()
        ),
        revenue: z.array(
          z
            .object({
              bucket: z.string(),
              currency: isoCurrencySchema,
              collectedMinor: pgSafeBigintSchema,
              paymentCount: z.number().int().min(0),
            })
            .strict()
        ),
      })
      .strict(),
    generatedAt: isoDateTimeSchema,
  })
  .strict();

export const billingListPlansQuerySchema = z
  .object({
    status: z.enum(BILLING_PLAN_STATUSES).optional(),
  })
  .strict();

export const billingDashboardPlanDtoSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    tier: z.enum(["starter", "growth", "enterprise", "custom"]),
    backendTier: z.string(),
    isLegacyTierProjection: z.boolean(),
    description: z.string().nullable(),
    status: z.enum(["published", "draft", "deprecated", "archived"]),
    backendStatus: z.string(),
    currentVersion: z.number().int(),
    currency: isoCurrencySchema,
    monthlyPriceMinor: z.number().int(),
    quarterlyPriceMinor: z.number().int(),
    termlyPriceMinor: z.number().int(),
    annualPriceMinor: z.number().int(),
    priceMonthly: z.number(),
    priceAnnual: z.number(),
    trialDays: z.number().int(),
    graceDays: z.number().int(),
    prorationPolicy: z.enum(BILLING_PRORATION_POLICIES),
    maxUsers: z.number().int().nullable(),
    maxStudents: z.number().int().nullable(),
    maxStaff: z.number().int(),
    maxCampuses: z.number().int().nullable(),
    maxStorageGb: z.number().int().nullable(),
    limits: z
      .object({
        maxStudents: z.number().int().nullable(),
        maxUsers: z.number().int().nullable(),
        maxCampuses: z.number().int().nullable(),
        maxStorageGb: z.number().int().nullable(),
      })
      .strict(),
    usageLimits: z.record(z.string(), z.number()),
    includedModuleIds: z.array(z.string()),
    optionalAddOnModuleIds: z.array(z.string()),
    comparisonHighlights: safeJsonRecordSchema,
    isPublic: z.boolean(),
    isActive: z.boolean(),
    sortOrder: z.number().int(),
    createdBy: z.uuid().nullable(),
    updatedBy: z.uuid().nullable(),
    retiredAt: nullableIsoDateTimeSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const billingListPlansResponseSchema = z.array(
  billingDashboardPlanDtoSchema
);

export const billingPlanComparisonEntryDtoSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    tier: z.string(),
    status: z.enum(BILLING_PLAN_STATUSES),
    currentVersion: z.number().int(),
    currency: isoCurrencySchema,
    monthlyPriceMinor: z.number().int(),
    quarterlyPriceMinor: z.number().int(),
    termlyPriceMinor: z.number().int(),
    annualPriceMinor: z.number().int(),
    trialDays: z.number().int(),
    graceDays: z.number().int(),
    prorationPolicy: z.enum(BILLING_PRORATION_POLICIES),
    limits: z
      .object({
        maxUsers: z.number().int().nullable(),
        maxStudents: z.number().int().nullable(),
        maxCampuses: z.number().int().nullable(),
        maxStorageGb: z.number().int().nullable(),
        usageLimits: z.record(z.string(), z.number()),
      })
      .strict(),
    includedModuleIds: z.array(z.string()),
    includedFeatureKeys: z.array(z.string()),
    optionalAddOnModuleIds: z.array(z.string()),
    comparisonHighlights: safeJsonRecordSchema,
  })
  .strict();

export const billingPlanComparisonResponseSchema = z
  .object({
    plans: z.array(billingPlanComparisonEntryDtoSchema),
  })
  .strict();

export const billingPlanVersionDtoSchema = z
  .object({
    id: z.uuid(),
    planId: z.string(),
    version: z.number().int(),
    currency: isoCurrencySchema,
    monthlyPriceMinor: z.number().int(),
    quarterlyPriceMinor: z.number().int(),
    termlyPriceMinor: z.number().int(),
    annualPriceMinor: z.number().int(),
    trialDays: z.number().int(),
    graceDays: z.number().int(),
    maxUsers: z.number().int().nullable(),
    maxStudents: z.number().int().nullable(),
    maxCampuses: z.number().int().nullable(),
    maxStorageGb: z.number().int().nullable(),
    usageLimits: z.record(z.string(), z.number()),
    includedModuleIds: z.array(z.string()),
    includedFeatureIds: z.array(z.string()),
    snapshotMetadata: safeJsonRecordSchema,
    effectiveFrom: isoDateTimeSchema,
    createdBy: z.uuid().nullable(),
    createdAt: isoDateTimeSchema,
  })
  .strict();

export const billingPlanVersionsResponseSchema = z
  .object({
    items: z.array(billingPlanVersionDtoSchema),
  })
  .strict();

export const billingAddonsResponseSchema = z
  .object({
    items: z.array(billingAddonDtoSchema),
  })
  .strict();

/**
 * Matches DB `platform_modules` rows returned by `GET /api/platform/v1/modules`
 * as well as the canonical fallback shape when `platform_modules` is empty.
 */
export const billingModuleCatalogItemSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  category: z.string(),
  description: z.string().nullable().optional(),
  isCore: z.boolean().optional(),
  isActive: z.boolean().optional(),
  isGloballyEnabled: z.boolean().optional(),
  dependsOnModuleIds: z.array(z.string()).optional(),
});

export const billingModulesResponseSchema = z
  .object({
    items: z.array(billingModuleCatalogItemSchema),
  })
  .strict();

/**
 * Matches DB `platform_features` rows returned by `GET /api/platform/v1/features`
 * as well as the canonical fallback shape when `platform_features` is empty.
 */
export const billingFeatureCatalogItemSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  moduleId: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  status: z.string(),
  requiresApprovalForOverride: z.boolean().optional(),
  dependsOnFeatureKeys: z.array(z.string()).optional(),
  defaultUsageLimit: z.number().int().nullable().optional(),
  effectiveFrom: nullableIsoDateTimeSchema.optional(),
});

export const billingFeaturesResponseSchema = z
  .object({
    items: z.array(billingFeatureCatalogItemSchema),
  })
  .strict();

export const billingDiscountCodeDtoSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    discountType: z.enum(BILLING_DISCOUNT_TYPES),
    amount: z.number().int(),
    currency: isoCurrencySchema.nullable(),
    applicablePlanIds: z.array(z.string()),
    maxRedemptions: z.number().int().nullable(),
    redemptionsCount: z.number().int().min(0),
    validFrom: nullableIsoDateTimeSchema,
    validUntil: nullableIsoDateTimeSchema,
    isActive: z.boolean(),
    createdBy: z.uuid().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const billingListDiscountsResponseSchema = z
  .object({
    items: z.array(billingDiscountCodeDtoSchema),
  })
  .strict();

export const billingSubscriptionHistoryResponseSchema = z
  .object({
    items: z.array(billingSubscriptionHistoryEntryDtoSchema),
  })
  .strict();

export type BillingPlanStatus = (typeof BILLING_PLAN_STATUSES)[number];
export type BillingProrationPolicy = (typeof BILLING_PRORATION_POLICIES)[number];
export type BillingDiscountType = (typeof BILLING_DISCOUNT_TYPES)[number];
export type BillingFeatureStatus = (typeof BILLING_FEATURE_STATUSES)[number];
export type BillingAnalyticsGranularity =
  (typeof BILLING_ANALYTICS_GRANULARITIES)[number];

export type BillingAnalyticsQuery = z.input<typeof billingAnalyticsQuerySchema>;
export type BillingAnalyticsResponseDto = z.infer<
  typeof billingAnalyticsResponseSchema
>;
export type BillingListPlansQuery = z.input<typeof billingListPlansQuerySchema>;
export type BillingDashboardPlanDto = z.infer<
  typeof billingDashboardPlanDtoSchema
>;
export type BillingPlanComparisonEntryDto = z.infer<
  typeof billingPlanComparisonEntryDtoSchema
>;
export type BillingPlanComparisonResponseDto = z.infer<
  typeof billingPlanComparisonResponseSchema
>;
export type BillingPlanVersionDto = z.infer<typeof billingPlanVersionDtoSchema>;
export type BillingPlanVersionsResponseDto = z.infer<
  typeof billingPlanVersionsResponseSchema
>;
export type BillingAddonDto = z.infer<typeof billingAddonDtoSchema>;
export type BillingAddonsResponseDto = z.infer<
  typeof billingAddonsResponseSchema
>;
export type BillingModuleCatalogItemDto = z.infer<
  typeof billingModuleCatalogItemSchema
>;
export type BillingFeatureCatalogItemDto = z.infer<
  typeof billingFeatureCatalogItemSchema
>;
export type BillingDiscountCodeDto = z.infer<
  typeof billingDiscountCodeDtoSchema
>;
export type BillingListDiscountsResponseDto = z.infer<
  typeof billingListDiscountsResponseSchema
>;
export type BillingSubscriptionHistoryEntryDto = z.infer<
  typeof billingSubscriptionHistoryEntryDtoSchema
>;
export type BillingSubscriptionHistoryResponseDto = z.infer<
  typeof billingSubscriptionHistoryResponseSchema
>;
