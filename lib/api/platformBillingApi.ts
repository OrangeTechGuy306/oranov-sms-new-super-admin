/**
 * Phase SA-07: Subscriptions, Billing & Non-Gateway Financial Operations API Client.
 *
 * Architectural guarantees:
 * - Exclusively uses the shared `platformApiClient` (zero duplicate HTTP client,
 *   zero separate auth/CSRF storage).
 * - Keeps Phase 87U/V/W strictly read-only `billingApi.ts` & `billingContracts.ts`
 *   completely intact.
 * - Online payment gateways (Paystack, Flutterwave, Stripe) are STRICTLY forbidden
 *   by Zod `.strict()` schemas in this module.
 * - Every financial write enforces `retries: 0` and `retryOnAuthRefresh: false` so
 *   mutations are never retried blindly or replayed after automatic 401 refresh.
 * - Idempotency-Key headers are validated and transmitted on every supported
 *   financial mutation; replay status is surfaced via `meta.idempotencyReplayed`.
 * - Response schemas use `.strip()` to drop unexpected credential/secret/raw fields.
 */

import { z } from "zod";
import {
  platformApiClient,
  IDEMPOTENCY_KEY_REGEX,
  type PlatformRequestOptions,
  type PlatformResponseMeta,
} from "./platformApiClient";
import type { PlatformApiResponse } from "./contracts";
import {
  NON_GATEWAY_PAYMENT_PROVIDERS,
  SA07_ADJUSTMENT_TYPES,
  SA07_BILLING_CYCLES,
  SA07_DISCOUNT_TYPES,
  SA07_NOTIFICATION_STATUSES,
  SA07_NOTIFICATION_TYPES,
  SA07_PRORATION_POLICIES,
  SA07_REFUND_EVIDENCE_SOURCES,
  SA07_SUBSCRIPTION_STATUSES,
  SA07_TAX_MODES,
  normalizeManualBankReference,
  scrubMetadataForDisplay,
} from "@/lib/billing/billingManagement";

export const PLATFORM_BILLING_ENDPOINTS = {
  subscriptions: "/subscriptions",
  subscriptionChangePlan: (tenantId: string) =>
    `/subscriptions/${encodeURIComponent(tenantId)}/change-plan`,
  subscriptionRenew: (tenantId: string) =>
    `/subscriptions/${encodeURIComponent(tenantId)}/renew`,
  subscriptionCancel: (tenantId: string) =>
    `/subscriptions/${encodeURIComponent(tenantId)}/cancel`,
  subscriptionSuspend: (tenantId: string) =>
    `/subscriptions/${encodeURIComponent(tenantId)}/suspend`,
  subscriptionReactivate: (tenantId: string) =>
    `/subscriptions/${encodeURIComponent(tenantId)}/reactivate`,
  subscriptionGracePeriod: (tenantId: string) =>
    `/subscriptions/${encodeURIComponent(tenantId)}/grace-period`,
  subscriptionAddons: (tenantId: string) =>
    `/subscriptions/${encodeURIComponent(tenantId)}/addons`,
  subscriptionAddonByAddonId: (tenantId: string, addonId: string) =>
    `/subscriptions/${encodeURIComponent(tenantId)}/addons/${encodeURIComponent(addonId)}`,
  subscriptionUsage: (tenantId: string) =>
    `/subscriptions/${encodeURIComponent(tenantId)}/usage`,
  taxes: "/billing/taxes",
  discounts: "/billing/discounts",
  invoices: "/billing/invoices",
  invoiceVoid: (invoiceId: string) =>
    `/billing/invoices/${encodeURIComponent(invoiceId)}/void`,
  paymentsCheckout: "/billing/payments/checkout",
  paymentReconcile: (paymentId: string) =>
    `/billing/payments/${encodeURIComponent(paymentId)}/reconcile`,
  paymentsFailed: "/billing/payments/failed",
  adjustments: "/billing/adjustments",
  adjustmentDecide: (adjustmentId: string) =>
    `/billing/adjustments/${encodeURIComponent(adjustmentId)}/decide`,
  refunds: "/billing/refunds",
  refundDecide: (refundId: string) =>
    `/billing/refunds/${encodeURIComponent(refundId)}/decide`,
  refundManualResolution: (refundId: string) =>
    `/billing/refunds/${encodeURIComponent(refundId)}/manual-resolution`,
  refundManualResolutionDecide: (refundId: string) =>
    `/billing/refunds/${encodeURIComponent(refundId)}/manual-resolution/decide`,
  creditNotes: "/billing/credit-notes",
  notificationsOutbox: "/billing/notifications/outbox",
  notificationRequeue: (notificationId: string) =>
    `/billing/notifications/outbox/${encodeURIComponent(notificationId)}/requeue`,
} as const;

export interface BillingMutationResult<T> {
  data: T;
  meta: PlatformResponseMeta;
  idempotentReplay: boolean;
}

const uuidSchema = z.uuid("Expected a valid UUID.");
const isoDateTimeSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Expected valid ISO timestamp.");
const isoDateTimeNullableSchema = isoDateTimeSchema.nullable();
const currencyCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, "Currency must be a 3-letter ISO-4217 code.")
  .transform((v) => v.toUpperCase());

const hasNoControlChars = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return true;
};

const safeText = (max: number, min = 0) =>
  z
    .string()
    .trim()
    .refine(hasNoControlChars, "Control characters are not allowed.")
    .pipe(z.string().min(min).max(max));

const nonNegSafeInt = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const posSafeInt = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

const idempotencyKeySchema = z
  .string()
  .regex(
    IDEMPOTENCY_KEY_REGEX,
    "Idempotency-Key must be 8-128 characters matching [A-Za-z0-9._:-]."
  );

const planIdSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid plan identifier.");

const safeRecordSchema = z
  .record(z.string(), z.unknown())
  .transform((rec) => scrubMetadataForDisplay(rec));

const hasDuplicates = (items: readonly string[]): boolean => {
  const seen = new Set<string>();
  for (const item of items) {
    const norm = item.trim();
    if (seen.has(norm)) return true;
    seen.add(norm);
  }
  return false;
};

function mutationOptions(
  options?: PlatformRequestOptions,
  idempotencyKey?: string
): PlatformRequestOptions {
  return {
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
    requestId: options?.requestId,
    correlationId: options?.correlationId,
    suppressForbiddenHandler: options?.suppressForbiddenHandler,
    headers: options?.headers,
    ...(idempotencyKey ? { idempotencyKey } : {}),
    retries: 0,
    retryOnAuthRefresh: false,
  };
}

function validateInput<T>(schema: z.ZodType<T>, raw: unknown, label: string): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(
      `Invalid ${label}: ${issue?.path.join(".") || "input"} ${issue?.message || "validation failed"}`
    );
  }
  return parsed.data;
}

function validateData<T>(schema: z.ZodType<T>, raw: unknown, label: string): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(
      `Invalid ${label} response: ${issue?.path.join(".") || "root"} ${issue?.message || "schema mismatch"}.`
    );
  }
  return parsed.data;
}

// ─── Response Schemas (.strip() drops any unexpected secret/raw fields) ──────

export const billingTaxConfigDtoSchema = z
  .object({
    id: uuidSchema,
    code: z.string(),
    name: z.string(),
    country: z.string().nullable(),
    region: z.string().nullable(),
    taxMode: z.enum(SA07_TAX_MODES),
    rateBasisPoints: z.number().int().min(0).max(10_000),
    isDefault: z.boolean(),
    isActive: z.boolean(),
    createdBy: uuidSchema.nullable().optional(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();
export type BillingTaxConfigDto = z.infer<typeof billingTaxConfigDtoSchema>;

export const billingDiscountCodeMutationDtoSchema = z
  .object({
    id: uuidSchema,
    code: z.string(),
    name: z.string(),
    discountType: z.enum(SA07_DISCOUNT_TYPES),
    amount: z.number().int(),
    currency: currencyCodeSchema.nullable(),
    applicablePlanIds: z.array(z.string()),
    maxRedemptions: z.number().int().nullable(),
    redemptionsCount: z.number().int().min(0),
    validFrom: isoDateTimeNullableSchema,
    validUntil: isoDateTimeNullableSchema,
    isActive: z.boolean(),
    createdBy: uuidSchema.nullable().optional(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export const billingInvoiceMutationDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema,
    invoiceNumber: z.string(),
    billingCycle: z.enum(SA07_BILLING_CYCLES),
    periodStart: isoDateTimeSchema,
    periodEnd: isoDateTimeSchema,
    dueAt: isoDateTimeSchema,
    currency: currencyCodeSchema,
    subtotalMinor: z.number().int(),
    discountTotalMinor: z.number().int(),
    taxTotalMinor: z.number().int(),
    adjustmentTotalMinor: z.number().int(),
    totalMinor: z.number().int(),
    amountPaidMinor: z.number().int(),
    amountRefundedMinor: z.number().int(),
    creditAppliedMinor: z.number().int(),
    balanceDueMinor: z.number().int(),
    status: z.string(),
    discountCodeId: uuidSchema.nullable(),
    taxConfigId: uuidSchema.nullable(),
    notes: z.string().nullable(),
    issuedAt: isoDateTimeNullableSchema,
    paidAt: isoDateTimeNullableSchema,
    voidedAt: isoDateTimeNullableSchema,
    voidReason: z.string().nullable(),
    createdBy: uuidSchema.nullable().optional(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();
export type BillingInvoiceMutationDto = z.infer<
  typeof billingInvoiceMutationDtoSchema
>;

export const billingInvoiceLineItemMutationDtoSchema = z
  .object({
    id: uuidSchema,
    invoiceId: uuidSchema,
    tenantId: uuidSchema,
    lineType: z.string(),
    description: z.string(),
    referenceKey: z.string().nullable(),
    quantity: z.number().int(),
    unitAmountMinor: z.number().int(),
    lineTotalMinor: z.number().int(),
    taxMinor: z.number().int(),
    metadata: safeRecordSchema,
    createdAt: isoDateTimeSchema,
  })
  .strip();

export const generateInvoiceMutationResponseSchema = z
  .object({
    invoice: billingInvoiceMutationDtoSchema,
    lineItems: z.array(billingInvoiceLineItemMutationDtoSchema),
    idempotentReplay: z.boolean(),
  })
  .strip();
export type GenerateInvoiceMutationResponse = z.infer<
  typeof generateInvoiceMutationResponseSchema
>;

export const publicNonGatewayPaymentDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema,
    invoiceId: uuidSchema,
    provider: z.string(),
    providerReference: z.string(),
    providerTransactionId: z.string().nullable(),
    checkoutUrl: z.string().nullable(),
    currency: currencyCodeSchema,
    amountMinor: z.number().int(),
    status: z.string(),
    failureCode: z.string().nullable(),
    failureReason: z.string().nullable(),
    verifiedByWebhook: z.boolean(),
    verifiedAt: isoDateTimeNullableSchema,
    reconciledAt: isoDateTimeNullableSchema,
    reconciledBy: uuidSchema.nullable(),
    createdBy: uuidSchema.nullable().optional(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();
export type PublicNonGatewayPaymentDto = z.infer<
  typeof publicNonGatewayPaymentDtoSchema
>;

export const nonGatewayPaymentCreatedResponseSchema = z
  .object({
    payment: publicNonGatewayPaymentDtoSchema,
    idempotentReplay: z.boolean(),
  })
  .strip();

export const sanitizedDunningAttemptMutationDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema,
    invoiceId: uuidSchema,
    attemptNumber: z.number().int().min(1),
    status: z.string(),
    channel: z.string(),
    scheduledAt: isoDateTimeSchema,
    executedAt: isoDateTimeNullableSchema,
    nextRetryAt: isoDateTimeNullableSchema,
    outcomeMessage: z.string().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export const recordFailedPaymentMutationResponseSchema = z
  .object({
    failedPayment: z
      .object({
        id: uuidSchema,
        tenantId: uuidSchema,
        invoiceId: uuidSchema,
        provider: z.string(),
        providerReference: z.string(),
        currency: currencyCodeSchema,
        amountMinor: z.number().int(),
        status: z.string(),
        failureCode: z.string().nullable(),
        failureReason: z.string().nullable(),
        createdAt: isoDateTimeSchema,
        updatedAt: isoDateTimeSchema,
      })
      .strip(),
    dunning: sanitizedDunningAttemptMutationDtoSchema.nullable(),
    tenantId: uuidSchema,
  })
  .strip();

export const billingAdjustmentMutationDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema,
    invoiceId: uuidSchema,
    adjustmentType: z.enum(SA07_ADJUSTMENT_TYPES),
    currency: currencyCodeSchema,
    amountMinor: z.number().int(),
    reason: z.string(),
    approvalId: uuidSchema.nullable(),
    status: z.string(),
    requestedBy: uuidSchema,
    approvedBy: uuidSchema.nullable(),
    appliedAt: isoDateTimeNullableSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export const billingRefundMutationDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema,
    paymentId: uuidSchema,
    invoiceId: uuidSchema,
    currency: currencyCodeSchema,
    amountMinor: z.number().int(),
    reason: z.string(),
    status: z.string(),
    providerRefundId: z.string().nullable(),
    approvalId: uuidSchema.nullable(),
    requestedBy: uuidSchema,
    approvedBy: uuidSchema.nullable(),
    processedAt: isoDateTimeNullableSchema,
    failureReason: z.string().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export const billingCreditNoteMutationDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema,
    invoiceId: uuidSchema.nullable(),
    refundId: uuidSchema.nullable(),
    creditNoteNumber: z.string(),
    currency: currencyCodeSchema,
    amountMinor: z.number().int(),
    remainingMinor: z.number().int(),
    reason: z.string(),
    status: z.string(),
    issuedBy: uuidSchema,
    issuedAt: isoDateTimeSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export const decideRefundMutationResponseSchema = z
  .object({
    refund: billingRefundMutationDtoSchema,
    creditNote: billingCreditNoteMutationDtoSchema.nullable(),
  })
  .strip();

export const refundApprovalSummarySchema = z
  .object({
    id: uuidSchema,
    category: z.string(),
    status: z.string(),
    tenantId: uuidSchema.nullable(),
    resourceType: z.string(),
    resourceId: z.string(),
    title: z.string(),
    summary: z.string(),
    payload: safeRecordSchema,
    requiresDualApproval: z.boolean(),
    requiredApprovalsCount: z.number().int().min(1),
    approvalsCount: z.number().int().min(0),
    requestedBy: uuidSchema,
    resolvedAt: isoDateTimeNullableSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export const decideRefundManualResolutionResponseSchema = z
  .object({
    refund: billingRefundMutationDtoSchema,
    creditNote: billingCreditNoteMutationDtoSchema.nullable(),
    approval: refundApprovalSummarySchema,
  })
  .strip();

export const subscriptionProfileMutationDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema,
    planId: z.string(),
    planVersion: z.number().int(),
    billingCycle: z.enum(SA07_BILLING_CYCLES),
    currency: currencyCodeSchema,
    unitPriceMinor: z.number().int(),
    autoRenew: z.boolean(),
    cancelAtPeriodEnd: z.boolean(),
    usageCounters: z.record(z.string(), z.number()),
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export const createSubscriptionMutationResponseSchema = z
  .object({
    tenantId: uuidSchema,
    organization: z
      .object({
        id: uuidSchema,
        name: z.string(),
        slug: z.string(),
        lifecycleStatus: z.string(),
      })
      .strip(),
    subscriptionState: z
      .object({
        id: uuidSchema,
        tenantId: uuidSchema,
        planId: z.string(),
        status: z.enum(SA07_SUBSCRIPTION_STATUSES),
        version: z.number().int(),
      })
      .strip()
      .nullable(),
    commercialProfile: subscriptionProfileMutationDtoSchema.nullable(),
    initialInvoice: generateInvoiceMutationResponseSchema.nullable(),
    idempotentReplay: z.boolean(),
  })
  .strip();

export const changeSubscriptionPlanMutationResponseSchema = z
  .object({
    epoch: z.number().int(),
    eventType: z.enum(["UPGRADED", "DOWNGRADED"]),
    proration: z
      .object({
        remainingRatio: z.number(),
        oldPlanCreditMinor: z.number().int(),
        newPlanChargeMinor: z.number().int(),
        netAmountMinor: z.number().int(),
      })
      .strip(),
    prorationInvoice: billingInvoiceMutationDtoSchema.nullable(),
    prorationCreditNote: billingCreditNoteMutationDtoSchema.nullable(),
    idempotentReplay: z.boolean(),
  })
  .strip();

export const renewSubscriptionMutationResponseSchema = z
  .object({
    epoch: z.number().int(),
    periodStart: isoDateTimeSchema,
    periodEnd: isoDateTimeSchema,
    invoice: generateInvoiceMutationResponseSchema.nullable(),
    idempotentReplay: z.boolean(),
  })
  .strip();

export const cancelSubscriptionMutationResponseSchema = z
  .object({
    epoch: z.number().int(),
    mode: z.enum(["IMMEDIATE", "END_OF_CYCLE"]),
  })
  .strip();

export const subscriptionStatusTransitionMutationResponseSchema = z
  .object({
    epoch: z.number().int(),
    previousStatus: z.enum(SA07_SUBSCRIPTION_STATUSES),
    newStatus: z.enum(["GRACE_PERIOD", "SUSPENDED", "ACTIVE"]),
  })
  .strip();

export const tenantAddonAssignmentMutationDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema,
    addonId: uuidSchema,
    quantity: z.number().int(),
    unitPriceMinor: z.number().int(),
    currency: currencyCodeSchema,
    status: z.string(),
    activatedAt: isoDateTimeSchema,
    expiresAt: isoDateTimeNullableSchema,
    cancelledAt: isoDateTimeNullableSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export const billingNotificationOutboxDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema,
    invoiceId: uuidSchema.nullable(),
    dunningAttemptId: uuidSchema.nullable(),
    notificationType: z.enum(SA07_NOTIFICATION_TYPES),
    channel: z.literal("EMAIL"),
    recipientMasked: z.string().nullable(),
    subject: z.string(),
    bodyTemplateKey: z.string(),
    status: z.enum(SA07_NOTIFICATION_STATUSES),
    attemptCount: z.number().int().min(0),
    maxAttempts: z.number().int().min(1).max(20),
    nextAttemptAt: isoDateTimeSchema,
    providerName: z.string().nullable(),
    providerMessageId: z.string().nullable(),
    lastErrorCode: z.string().nullable(),
    lastErrorMessage: z.string().nullable(),
    correlationId: z.string().nullable(),
    sentAt: isoDateTimeNullableSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();
export type BillingNotificationOutboxDto = z.infer<
  typeof billingNotificationOutboxDtoSchema
>;

export const billingNotificationOutboxListResponseSchema = z
  .object({
    items: z.array(billingNotificationOutboxDtoSchema),
    meta: z
      .object({
        total: z.number().int().min(0),
        page: z.number().int().min(1),
        limit: z.number().int().min(1).max(100),
        totalPages: z.number().int().min(1),
        hasNextPage: z.boolean(),
        hasPreviousPage: z.boolean(),
      })
      .strip(),
  })
  .strip();
export type BillingNotificationOutboxListResponse = z.infer<
  typeof billingNotificationOutboxListResponseSchema
>;

export const requeueNotificationMutationResponseSchema = z
  .object({
    notification: billingNotificationOutboxDtoSchema,
    idempotentReplay: z.boolean(),
  })
  .strip();

// ─── Strict Request Schemas (Online Gateways Explicitly Disallowed) ──────────

export const createSubscriptionRequestSchema = z
  .object({
    tenantId: uuidSchema,
    planId: planIdSchema,
    billingCycle: z.enum(SA07_BILLING_CYCLES).default("MONTHLY"),
    activateAs: z.enum(["TRIALING", "ACTIVE"]).default("TRIALING"),
    currency: currencyCodeSchema.optional(),
    trialDaysOverride: z.number().int().min(0).max(365).optional(),
    billingEmail: z.email().max(255).optional(),
    taxConfigId: uuidSchema.optional(),
    taxExempt: z.boolean().default(false),
    autoRenew: z.boolean().default(true),
    generateInitialInvoice: z.boolean().default(false),
    reason: safeText(500, 3),
  })
  .strict();
export type CreateSubscriptionRequest = z.input<
  typeof createSubscriptionRequestSchema
>;

export const changeSubscriptionPlanRequestSchema = z
  .object({
    newPlanId: planIdSchema,
    billingCycle: z.enum(SA07_BILLING_CYCLES).optional(),
    prorationPolicy: z.enum(SA07_PRORATION_POLICIES).optional(),
    issueProrationInvoice: z.boolean().default(true),
    reason: safeText(500, 3),
  })
  .strict();
export type ChangeSubscriptionPlanRequest = z.input<
  typeof changeSubscriptionPlanRequestSchema
>;

export const renewSubscriptionRequestSchema = z
  .object({
    reason: safeText(500, 3),
    issueRenewalInvoice: z.boolean().default(true),
  })
  .strict();

export const cancelSubscriptionRequestSchema = z
  .object({
    mode: z.enum(["IMMEDIATE", "END_OF_CYCLE"]),
    reason: safeText(500, 3),
  })
  .strict();

export const subscriptionReasonRequestSchema = z
  .object({
    reason: safeText(500, 3),
  })
  .strict();

export const enterGracePeriodRequestSchema = z
  .object({
    reason: safeText(500, 3),
    graceDays: z.number().int().min(1).max(60).optional(),
  })
  .strict();

export const assignAddonRequestSchema = z
  .object({
    addonId: uuidSchema,
    quantity: z.number().int().min(1).max(100_000).default(1),
    expiresAt: z.iso.datetime().nullable().optional(),
    reason: safeText(500, 3).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.expiresAt && Date.parse(v.expiresAt) <= Date.now()) {
      ctx.addIssue({
        code: "custom",
        path: ["expiresAt"],
        message: "Expiry must be in the future.",
      });
    }
  });

export const updateUsageCountersRequestSchema = z
  .object({
    usageCounters: z.record(safeText(80, 1), nonNegSafeInt),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (Object.keys(v.usageCounters).length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["usageCounters"],
        message: "Provide at least one usage counter.",
      });
    }
  });

export const createTaxConfigRequestSchema = z
  .object({
    code: safeText(48, 2).transform((v) => v.toUpperCase()),
    name: safeText(120, 2),
    country: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/, "Use a 2-letter ISO-3166 country code.")
      .transform((v) => v.toUpperCase())
      .optional(),
    region: safeText(80).optional(),
    taxMode: z.enum(SA07_TAX_MODES).default("EXCLUSIVE"),
    rateBasisPoints: z.number().int().min(0).max(10_000),
    isDefault: z.boolean().default(false),
  })
  .strict();
export type CreateTaxConfigRequest = z.input<typeof createTaxConfigRequestSchema>;

export const createDiscountCodeRequestSchema = z
  .object({
    code: safeText(64, 3),
    name: safeText(120, 2),
    discountType: z.enum(SA07_DISCOUNT_TYPES),
    amount: posSafeInt,
    currency: currencyCodeSchema.optional(),
    applicablePlanIds: z.array(planIdSchema).default([]),
    maxRedemptions: posSafeInt.nullable().optional(),
    validFrom: z.iso.datetime().optional(),
    validUntil: z.iso.datetime().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.discountType === "PERCENTAGE" && v.amount > 10_000) {
      ctx.addIssue({
        code: "custom",
        path: ["amount"],
        message: "Percentage discount cannot exceed 10,000 basis points (100%).",
      });
    }
    if (v.discountType === "FIXED_MINOR" && !v.currency) {
      ctx.addIssue({
        code: "custom",
        path: ["currency"],
        message: "Fixed-amount discounts require an ISO-4217 currency code.",
      });
    }
    if (hasDuplicates(v.applicablePlanIds)) {
      ctx.addIssue({
        code: "custom",
        path: ["applicablePlanIds"],
        message: "Duplicate plan IDs are not allowed.",
      });
    }
    if (v.validFrom && v.validUntil && Date.parse(v.validUntil) < Date.parse(v.validFrom)) {
      ctx.addIssue({
        code: "custom",
        path: ["validUntil"],
        message: "validUntil must be on or after validFrom.",
      });
    }
  });
export type CreateDiscountCodeRequest = z.input<
  typeof createDiscountCodeRequestSchema
>;

export const generateInvoiceRequestSchema = z
  .object({
    tenantId: uuidSchema,
    billingCycle: z.enum(SA07_BILLING_CYCLES).optional(),
    periodStart: z.iso.datetime().optional(),
    periodEnd: z.iso.datetime().optional(),
    dueInDays: z.number().int().min(0).max(180).default(14),
    discountCode: safeText(64, 1).optional(),
    taxConfigId: uuidSchema.optional(),
    includeUsageCharges: z
      .array(
        z
          .object({
            description: safeText(200, 2),
            referenceKey: safeText(120, 1).optional(),
            quantity: posSafeInt.default(1),
            unitAmountMinor: posSafeInt,
          })
          .strict()
      )
      .default([]),
    notes: safeText(1000).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.periodStart && v.periodEnd && Date.parse(v.periodEnd) <= Date.parse(v.periodStart)) {
      ctx.addIssue({
        code: "custom",
        path: ["periodEnd"],
        message: "Period end must be after period start.",
      });
    }
  });
export type GenerateInvoiceRequest = z.input<typeof generateInvoiceRequestSchema>;

export const voidInvoiceRequestSchema = z
  .object({
    reason: safeText(500, 3),
  })
  .strict();

/**
 * Strictly restricts payment initiation to NON-GATEWAY providers only.
 * PAYSTACK, FLUTTERWAVE, STRIPE, and `callbackUrl` are rejected client-side.
 */
export const initiateNonGatewayPaymentRequestSchema = z
  .object({
    invoiceId: uuidSchema,
    provider: z.enum(NON_GATEWAY_PAYMENT_PROVIDERS),
  })
  .strict();
export type InitiateNonGatewayPaymentRequest = z.input<
  typeof initiateNonGatewayPaymentRequestSchema
>;

export const reconcileManualPaymentRequestSchema = z
  .object({
    bankReference: z
      .string()
      .refine(hasNoControlChars, "Control characters are not allowed.")
      .transform(normalizeManualBankReference)
      .refine(
        (v) => v.length >= 3 && v.length <= 160,
        "Bank reference must be between 3 and 160 characters."
      ),
    amountMinor: posSafeInt,
    currency: currencyCodeSchema,
    notes: safeText(500, 5),
    reason: safeText(200, 3).optional(),
  })
  .strict();
export type ReconcileManualPaymentRequest = z.input<
  typeof reconcileManualPaymentRequestSchema
>;

export const recordFailedNonGatewayPaymentRequestSchema = z
  .object({
    invoiceId: uuidSchema,
    provider: z.enum(NON_GATEWAY_PAYMENT_PROVIDERS),
    failureCode: safeText(80, 2),
    failureReason: safeText(500, 3),
    scheduleDunning: z.boolean().default(true),
  })
  .strict();
export type RecordFailedNonGatewayPaymentRequest = z.input<
  typeof recordFailedNonGatewayPaymentRequestSchema
>;

export const createBillingAdjustmentRequestSchema = z
  .object({
    invoiceId: uuidSchema,
    adjustmentType: z.enum(SA07_ADJUSTMENT_TYPES),
    amountMinor: posSafeInt,
    reason: safeText(500, 3),
    autoRequestApproval: z.literal(true).default(true),
  })
  .strict();
export type CreateBillingAdjustmentRequest = z.input<
  typeof createBillingAdjustmentRequestSchema
>;

export const decideBillingAdjustmentRequestSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    comment: safeText(500, 3).optional(),
  })
  .strict();

export const requestRefundRequestSchema = z
  .object({
    paymentId: uuidSchema,
    amountMinor: posSafeInt,
    reason: safeText(500, 5),
    currency: currencyCodeSchema.optional(),
    issueCreditNote: z.literal(true).default(true),
  })
  .strict();
export type RequestRefundRequest = z.input<typeof requestRefundRequestSchema>;

export const decideRefundRequestSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    comment: safeText(500, 3),
  })
  .strict();

export const requestRefundManualResolutionRequestSchema = z
  .object({
    resolution: z.enum(["COMPLETE", "FAIL"]),
    evidenceReference: safeText(160, 3),
    evidenceSource: z.enum(SA07_REFUND_EVIDENCE_SOURCES),
    reason: safeText(500, 10),
  })
  .strict();
export type RequestRefundManualResolutionRequest = z.input<
  typeof requestRefundManualResolutionRequestSchema
>;

export const decideRefundManualResolutionRequestSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    comment: safeText(500, 5),
  })
  .strict();

export const createCreditNoteRequestSchema = z
  .object({
    tenantId: uuidSchema,
    invoiceId: uuidSchema.optional(),
    currency: currencyCodeSchema.optional(),
    amountMinor: posSafeInt,
    reason: safeText(500, 3),
    applyToInvoice: z.boolean().default(true),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.applyToInvoice && !v.invoiceId) {
      ctx.addIssue({
        code: "custom",
        path: ["invoiceId"],
        message: "Select an invoice when applying the credit note immediately.",
      });
    }
  });
export type CreateCreditNoteRequest = z.input<
  typeof createCreditNoteRequestSchema
>;

export const listBillingNotificationsQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    tenantId: uuidSchema.optional(),
    invoiceId: uuidSchema.optional(),
    dunningAttemptId: uuidSchema.optional(),
    status: z.enum(SA07_NOTIFICATION_STATUSES).optional(),
    notificationType: z.enum(SA07_NOTIFICATION_TYPES).optional(),
  })
  .strict();

export const requeueNotificationRequestSchema = z
  .object({
    reason: safeText(500, 5),
    confirmDuplicateRisk: z.boolean().default(false),
    overrideRecipientEmail: z.email().max(255).optional(),
  })
  .strict();
export type RequeueNotificationRequest = z.input<
  typeof requeueNotificationRequestSchema
>;

// ─── API Client Methods ──────────────────────────────────────────────────────

async function postIdempotent<T>(
  endpoint: string,
  body: unknown,
  idempotencyKey: string,
  responseSchema: z.ZodType<T>,
  label: string,
  options?: PlatformRequestOptions
): Promise<BillingMutationResult<T>> {
  const validKey = validateInput(
    idempotencyKeySchema,
    idempotencyKey,
    "Idempotency-Key"
  );
  const { response, meta } = await platformApiClient.postWithMeta<unknown>(
    endpoint,
    body,
    mutationOptions(options, validKey)
  );
  const parsed = validateData(responseSchema, response.data, label);
  const bodyReplay =
    typeof parsed === "object" &&
    parsed !== null &&
    "idempotentReplay" in parsed &&
    (parsed as { idempotentReplay?: unknown }).idempotentReplay === true;
  return {
    data: parsed,
    meta,
    idempotentReplay: meta.idempotencyReplayed || bodyReplay,
  };
}

export const platformBillingApi = {
  // ── Tax Configurations ─────────────────────────────────────────────────────
  async listTaxConfigs(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: BillingTaxConfigDto[] }>> {
    const response = await platformApiClient.get<unknown>(
      PLATFORM_BILLING_ENDPOINTS.taxes,
      {
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
        suppressForbiddenHandler: options?.suppressForbiddenHandler,
      }
    );
    const data = validateData(
      z.object({ items: z.array(billingTaxConfigDtoSchema) }).strip(),
      response.data,
      "billing taxes"
    );
    return { ...response, data };
  },

  async createTaxConfig(
    input: CreateTaxConfigRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<BillingMutationResult<BillingTaxConfigDto>> {
    const body = validateInput(
      createTaxConfigRequestSchema,
      input,
      "tax configuration"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.taxes,
      body,
      idempotencyKey,
      billingTaxConfigDtoSchema,
      "createTaxConfig",
      options
    );
  },

  // ── Discount Codes ─────────────────────────────────────────────────────────
  async createDiscountCode(
    input: CreateDiscountCodeRequest,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<z.infer<typeof billingDiscountCodeMutationDtoSchema>>
  > {
    const body = validateInput(
      createDiscountCodeRequestSchema,
      input,
      "discount code"
    );
    const { response, meta } = await platformApiClient.postWithMeta<unknown>(
      PLATFORM_BILLING_ENDPOINTS.discounts,
      body,
      mutationOptions(options)
    );
    const data = validateData(
      billingDiscountCodeMutationDtoSchema,
      response.data,
      "createDiscountCode"
    );
    return { data, meta, idempotentReplay: false };
  },

  // ── Subscriptions Lifecycle, Add-Ons & Usage ───────────────────────────────
  async createSubscription(
    input: CreateSubscriptionRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof createSubscriptionMutationResponseSchema>
    >
  > {
    const body = validateInput(
      createSubscriptionRequestSchema,
      input,
      "subscription creation"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.subscriptions,
      body,
      idempotencyKey,
      createSubscriptionMutationResponseSchema,
      "createSubscription",
      options
    );
  },

  async changeSubscriptionPlan(
    tenantId: string,
    input: ChangeSubscriptionPlanRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof changeSubscriptionPlanMutationResponseSchema>
    >
  > {
    const validTenantId = validateInput(uuidSchema, tenantId, "tenantId");
    const body = validateInput(
      changeSubscriptionPlanRequestSchema,
      input,
      "plan change"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.subscriptionChangePlan(validTenantId),
      body,
      idempotencyKey,
      changeSubscriptionPlanMutationResponseSchema,
      "changeSubscriptionPlan",
      options
    );
  },

  async renewSubscription(
    tenantId: string,
    input: z.input<typeof renewSubscriptionRequestSchema>,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof renewSubscriptionMutationResponseSchema>
    >
  > {
    const validTenantId = validateInput(uuidSchema, tenantId, "tenantId");
    const body = validateInput(
      renewSubscriptionRequestSchema,
      input,
      "subscription renewal"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.subscriptionRenew(validTenantId),
      body,
      idempotencyKey,
      renewSubscriptionMutationResponseSchema,
      "renewSubscription",
      options
    );
  },

  async cancelSubscription(
    tenantId: string,
    input: z.input<typeof cancelSubscriptionRequestSchema>,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof cancelSubscriptionMutationResponseSchema>
    >
  > {
    const validTenantId = validateInput(uuidSchema, tenantId, "tenantId");
    const body = validateInput(
      cancelSubscriptionRequestSchema,
      input,
      "subscription cancellation"
    );
    const { response, meta } = await platformApiClient.postWithMeta<unknown>(
      PLATFORM_BILLING_ENDPOINTS.subscriptionCancel(validTenantId),
      body,
      mutationOptions(options)
    );
    const data = validateData(
      cancelSubscriptionMutationResponseSchema,
      response.data,
      "cancelSubscription"
    );
    return { data, meta, idempotentReplay: false };
  },

  async suspendSubscription(
    tenantId: string,
    reason: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof subscriptionStatusTransitionMutationResponseSchema>
    >
  > {
    const validTenantId = validateInput(uuidSchema, tenantId, "tenantId");
    const body = validateInput(
      subscriptionReasonRequestSchema,
      { reason },
      "suspend subscription"
    );
    const { response, meta } = await platformApiClient.postWithMeta<unknown>(
      PLATFORM_BILLING_ENDPOINTS.subscriptionSuspend(validTenantId),
      body,
      mutationOptions(options)
    );
    const data = validateData(
      subscriptionStatusTransitionMutationResponseSchema,
      response.data,
      "suspendSubscription"
    );
    return { data, meta, idempotentReplay: false };
  },

  async reactivateSubscription(
    tenantId: string,
    reason: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof subscriptionStatusTransitionMutationResponseSchema>
    >
  > {
    const validTenantId = validateInput(uuidSchema, tenantId, "tenantId");
    const body = validateInput(
      subscriptionReasonRequestSchema,
      { reason },
      "reactivate subscription"
    );
    const { response, meta } = await platformApiClient.postWithMeta<unknown>(
      PLATFORM_BILLING_ENDPOINTS.subscriptionReactivate(validTenantId),
      body,
      mutationOptions(options)
    );
    const data = validateData(
      subscriptionStatusTransitionMutationResponseSchema,
      response.data,
      "reactivateSubscription"
    );
    return { data, meta, idempotentReplay: false };
  },

  async enterGracePeriod(
    tenantId: string,
    input: z.input<typeof enterGracePeriodRequestSchema>,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof subscriptionStatusTransitionMutationResponseSchema>
    >
  > {
    const validTenantId = validateInput(uuidSchema, tenantId, "tenantId");
    const body = validateInput(
      enterGracePeriodRequestSchema,
      input,
      "grace period"
    );
    const { response, meta } = await platformApiClient.postWithMeta<unknown>(
      PLATFORM_BILLING_ENDPOINTS.subscriptionGracePeriod(validTenantId),
      body,
      mutationOptions(options)
    );
    const data = validateData(
      subscriptionStatusTransitionMutationResponseSchema,
      response.data,
      "enterGracePeriod"
    );
    return { data, meta, idempotentReplay: false };
  },

  async assignTenantAddon(
    tenantId: string,
    input: z.input<typeof assignAddonRequestSchema>,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof tenantAddonAssignmentMutationDtoSchema>
    >
  > {
    const validTenantId = validateInput(uuidSchema, tenantId, "tenantId");
    const body = validateInput(assignAddonRequestSchema, input, "assign add-on");
    const { response, meta } = await platformApiClient.postWithMeta<unknown>(
      PLATFORM_BILLING_ENDPOINTS.subscriptionAddons(validTenantId),
      body,
      mutationOptions(options)
    );
    const data = validateData(
      tenantAddonAssignmentMutationDtoSchema,
      response.data,
      "assignTenantAddon"
    );
    return { data, meta, idempotentReplay: false };
  },

  /**
   * Note (TD-SA07-001): Backend matches `platform_tenant_subscription_addons.addon_id`,
   * NOT the assignment row primary key `id`. Always pass `assignment.addonId`.
   */
  async removeTenantAddon(
    tenantId: string,
    addonId: string,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<z.infer<typeof tenantAddonAssignmentMutationDtoSchema>>
  > {
    const validTenantId = validateInput(uuidSchema, tenantId, "tenantId");
    const validAddonId = validateInput(uuidSchema, addonId, "addonId");
    const response = await platformApiClient.delete<unknown>(
      PLATFORM_BILLING_ENDPOINTS.subscriptionAddonByAddonId(
        validTenantId,
        validAddonId
      ),
      mutationOptions(options)
    );
    const data = validateData(
      tenantAddonAssignmentMutationDtoSchema,
      response.data,
      "removeTenantAddon"
    );
    return { ...response, data };
  },

  async updateUsageCounters(
    tenantId: string,
    usageCounters: Record<string, number>,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<z.infer<typeof subscriptionProfileMutationDtoSchema>>
  > {
    const validTenantId = validateInput(uuidSchema, tenantId, "tenantId");
    const body = validateInput(
      updateUsageCountersRequestSchema,
      { usageCounters },
      "usage counters"
    );
    const response = await platformApiClient.patch<unknown>(
      PLATFORM_BILLING_ENDPOINTS.subscriptionUsage(validTenantId),
      body,
      mutationOptions(options)
    );
    const data = validateData(
      subscriptionProfileMutationDtoSchema,
      response.data,
      "updateUsageCounters"
    );
    return { ...response, data };
  },

  // ── Invoices ───────────────────────────────────────────────────────────────
  async generateInvoice(
    input: GenerateInvoiceRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<BillingMutationResult<GenerateInvoiceMutationResponse>> {
    const body = validateInput(
      generateInvoiceRequestSchema,
      input,
      "invoice generation"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.invoices,
      body,
      idempotencyKey,
      generateInvoiceMutationResponseSchema,
      "generateInvoice",
      options
    );
  },

  async voidInvoice(
    invoiceId: string,
    reason: string,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<BillingMutationResult<BillingInvoiceMutationDto>> {
    const validInvoiceId = validateInput(uuidSchema, invoiceId, "invoiceId");
    const body = validateInput(
      voidInvoiceRequestSchema,
      { reason },
      "void invoice"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.invoiceVoid(validInvoiceId),
      body,
      idempotencyKey,
      billingInvoiceMutationDtoSchema,
      "voidInvoice",
      options
    );
  },

  // ── Non-Gateway Payments ONLY (BANK_TRANSFER | MANUAL_RECONCILED) ──────────
  async initiateNonGatewayPayment(
    input: InitiateNonGatewayPaymentRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof nonGatewayPaymentCreatedResponseSchema>
    >
  > {
    const body = validateInput(
      initiateNonGatewayPaymentRequestSchema,
      input,
      "non-gateway payment record"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.paymentsCheckout,
      body,
      idempotencyKey,
      nonGatewayPaymentCreatedResponseSchema,
      "initiateNonGatewayPayment",
      options
    );
  },

  async reconcileManualPayment(
    paymentId: string,
    input: ReconcileManualPaymentRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<BillingMutationResult<PublicNonGatewayPaymentDto>> {
    const validPaymentId = validateInput(uuidSchema, paymentId, "paymentId");
    const body = validateInput(
      reconcileManualPaymentRequestSchema,
      input,
      "manual payment reconciliation"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.paymentReconcile(validPaymentId),
      body,
      idempotencyKey,
      publicNonGatewayPaymentDtoSchema,
      "reconcileManualPayment",
      options
    );
  },

  async recordFailedNonGatewayPayment(
    input: RecordFailedNonGatewayPaymentRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof recordFailedPaymentMutationResponseSchema>
    >
  > {
    const body = validateInput(
      recordFailedNonGatewayPaymentRequestSchema,
      input,
      "failed non-gateway payment"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.paymentsFailed,
      body,
      idempotencyKey,
      recordFailedPaymentMutationResponseSchema,
      "recordFailedNonGatewayPayment",
      options
    );
  },

  // ── Billing Adjustments (Maker-Checker) ────────────────────────────────────
  async createAdjustment(
    input: CreateBillingAdjustmentRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<z.infer<typeof billingAdjustmentMutationDtoSchema>>
  > {
    const body = validateInput(
      createBillingAdjustmentRequestSchema,
      input,
      "billing adjustment"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.adjustments,
      body,
      idempotencyKey,
      billingAdjustmentMutationDtoSchema,
      "createAdjustment",
      options
    );
  },

  async decideAdjustment(
    adjustmentId: string,
    input: z.input<typeof decideBillingAdjustmentRequestSchema>,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<z.infer<typeof billingAdjustmentMutationDtoSchema>>
  > {
    const validId = validateInput(uuidSchema, adjustmentId, "adjustmentId");
    const body = validateInput(
      decideBillingAdjustmentRequestSchema,
      input,
      "adjustment decision"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.adjustmentDecide(validId),
      body,
      idempotencyKey,
      billingAdjustmentMutationDtoSchema,
      "decideAdjustment",
      options
    );
  },

  // ── Refunds (Dual Approval + Mandatory Credit Note) ────────────────────────
  async requestRefund(
    input: RequestRefundRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<z.infer<typeof billingRefundMutationDtoSchema>>
  > {
    const body = validateInput(
      requestRefundRequestSchema,
      input,
      "refund request"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.refunds,
      body,
      idempotencyKey,
      billingRefundMutationDtoSchema,
      "requestRefund",
      options
    );
  },

  async decideRefund(
    refundId: string,
    input: z.input<typeof decideRefundRequestSchema>,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<z.infer<typeof decideRefundMutationResponseSchema>>
  > {
    const validId = validateInput(uuidSchema, refundId, "refundId");
    const body = validateInput(
      decideRefundRequestSchema,
      input,
      "refund decision"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.refundDecide(validId),
      body,
      idempotencyKey,
      decideRefundMutationResponseSchema,
      "decideRefund",
      options
    );
  },

  async requestRefundManualResolution(
    refundId: string,
    input: RequestRefundManualResolutionRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<z.infer<typeof refundApprovalSummarySchema>>
  > {
    const validId = validateInput(uuidSchema, refundId, "refundId");
    const body = validateInput(
      requestRefundManualResolutionRequestSchema,
      input,
      "manual refund resolution request"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.refundManualResolution(validId),
      body,
      idempotencyKey,
      refundApprovalSummarySchema,
      "requestRefundManualResolution",
      options
    );
  },

  async decideRefundManualResolution(
    refundId: string,
    input: z.input<typeof decideRefundManualResolutionRequestSchema>,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof decideRefundManualResolutionResponseSchema>
    >
  > {
    const validId = validateInput(uuidSchema, refundId, "refundId");
    const body = validateInput(
      decideRefundManualResolutionRequestSchema,
      input,
      "manual refund resolution decision"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.refundManualResolutionDecide(validId),
      body,
      idempotencyKey,
      decideRefundManualResolutionResponseSchema,
      "decideRefundManualResolution",
      options
    );
  },

  // ── Credit Notes ───────────────────────────────────────────────────────────
  async createCreditNote(
    input: CreateCreditNoteRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<z.infer<typeof billingCreditNoteMutationDtoSchema>>
  > {
    const body = validateInput(
      createCreditNoteRequestSchema,
      input,
      "credit note"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.creditNotes,
      body,
      idempotencyKey,
      billingCreditNoteMutationDtoSchema,
      "createCreditNote",
      options
    );
  },

  // ── Billing Notification Outbox ────────────────────────────────────────────
  async listBillingNotificationOutbox(
    query?: z.input<typeof listBillingNotificationsQuerySchema>,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingNotificationOutboxListResponse>> {
    const validated = validateInput(
      listBillingNotificationsQuerySchema,
      query ?? {},
      "notification outbox query"
    );
    const params: Record<string, string | number> = {
      page: validated.page ?? 1,
      limit: validated.limit ?? 25,
    };
    if (validated.tenantId) params.tenantId = validated.tenantId;
    if (validated.invoiceId) params.invoiceId = validated.invoiceId;
    if (validated.dunningAttemptId) {
      params.dunningAttemptId = validated.dunningAttemptId;
    }
    if (validated.status) params.status = validated.status;
    if (validated.notificationType) {
      params.notificationType = validated.notificationType;
    }

    const response = await platformApiClient.get<unknown>(
      PLATFORM_BILLING_ENDPOINTS.notificationsOutbox,
      {
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
        suppressForbiddenHandler: options?.suppressForbiddenHandler,
        params,
      }
    );
    const data = validateData(
      billingNotificationOutboxListResponseSchema,
      response.data,
      "billing notifications outbox"
    );
    return { ...response, data };
  },

  async requeueBillingNotification(
    notificationId: string,
    input: RequeueNotificationRequest,
    idempotencyKey: string,
    options?: PlatformRequestOptions
  ): Promise<
    BillingMutationResult<
      z.infer<typeof requeueNotificationMutationResponseSchema>
    >
  > {
    const validId = validateInput(uuidSchema, notificationId, "notificationId");
    const body = validateInput(
      requeueNotificationRequestSchema,
      input,
      "requeue notification"
    );
    return postIdempotent(
      PLATFORM_BILLING_ENDPOINTS.notificationRequeue(validId),
      body,
      idempotencyKey,
      requeueNotificationMutationResponseSchema,
      "requeueBillingNotification",
      options
    );
  },
} as const;
