/**
 * Phase 87V: Pure Operational Billing Mappers & Safety Classifiers
 *
 * Strictly allowlisted read-only view models for:
 * - Webhooks (`GET /api/platform/v1/billing/webhooks`)
 * - Reconciliation (`GET /api/platform/v1/billing/reconciliation`)
 * - Refunds (`GET /api/platform/v1/billing/refunds`)
 * - Adjustments (`GET /api/platform/v1/billing/adjustments`)
 * - Credit Notes (`GET /api/platform/v1/billing/credit-notes`)
 * - Dunning (`GET /api/platform/v1/billing/dunning`)
 * - Billing Exceptions (`GET /api/platform/v1/exceptions`)
 *
 * Guarantees:
 * - Zero `any`, zero mock fallbacks, zero `Math.random()`.
 * - Never sums monetary amounts across ISO-4217 currencies.
 * - Never represents internal DB settled/matched totals as independent
 *   provider-reported settlement certifications.
 * - Never classifies duplicate webhooks with missing `processingStatus` as failures.
 * - Never classifies `PROCESSING` refunds as success or failure.
 * - Never exposes raw webhook payloads, payload hashes, signing headers,
 *   signatures, stack traces, or raw exception context JSON.
 */

import {
  BILLING_CHANNEL_REGEX,
  BILLING_PAYMENT_SEARCH_REGEX,
  BILLING_SOURCE_RESOURCE_TYPE_REGEX,
  BILLING_UPPER_CODE_REGEX,
  type BillingAdjustmentItemDto,
  type BillingCreditNoteItemDto,
  type BillingCurrencyProviderReconciliationSummaryDto,
  type BillingCurrencyReconciliationSummaryDto,
  type BillingDunningListItemDto,
  type BillingDunningOutcomeClassification,
  type BillingExceptionListItemDto,
  type BillingReconciliationResponseDto,
  type BillingRefundItemDto,
  type BillingWebhookEventItemDto,
  type BillingWebhookProcessingOutcome,
} from "@/lib/api/billingContracts";
import {
  formatBillingAmountParts,
  formatEnumLabel,
  sanitizeDiagnosticText,
  type BillingStatusDisplay,
  type FormattedBillingAmount,
} from "./billingMapper";

export const BILLING_RECONCILIATION_DISCLAIMER =
  "Internally derived ledger totals only: settled and matched amounts are aggregated from internal database payment records (SUCCEEDED, PARTIALLY_REFUNDED, REFUNDED, and webhook/API/manual verification flags). These figures are NOT independent payment-provider settlement confirmations or payout certifications.";

export const PAYSTACK_FLUTTERWAVE_REFUND_WARNING =
  "Paystack and Flutterwave refund requests do not carry outbound idempotency keys. A PROCESSING refund may represent an ambiguous gateway outcome and requires manual provider dashboard verification before any resolution.";

const ALLOWED_SAFE_EXCEPTION_CONTEXT_KEYS = [
  "provider",
  "errorKind",
  "failureCode",
  "eventStatus",
  "attemptCount",
  "recoveryAttemptCount",
] as const;

const SAFE_DIAGNOSTIC_TOKEN_REGEX = /^[A-Z0-9_.:-]{1,64}$/i;

const AMBIGUOUS_IDEMPOTENCY_PROVIDERS = new Set(["PAYSTACK", "FLUTTERWAVE"]);

// ─── Shared Input Validators (1:1 with backend `platform.schemas.ts`) ───────

export function validateBillingRefTokenInput(
  raw: string,
  fieldLabel = "Filter value"
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 160) {
    return `${fieldLabel} must not exceed 160 characters.`;
  }
  if (!BILLING_PAYMENT_SEARCH_REGEX.test(trimmed)) {
    return `${fieldLabel} may contain letters, numbers, and ._:/%- characters only (no spaces).`;
  }
  return null;
}

export function validateBillingUpperCodeInput(
  raw: string,
  fieldLabel = "Code filter"
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 64) {
    return `${fieldLabel} must not exceed 64 characters.`;
  }
  if (!BILLING_UPPER_CODE_REGEX.test(trimmed)) {
    return `${fieldLabel} may contain letters, numbers, underscores, dots, and hyphens only.`;
  }
  return null;
}

export function validateBillingChannelInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 32 || !BILLING_CHANNEL_REGEX.test(trimmed)) {
    return "Channel filter may contain letters, numbers, and underscores only (max 32 characters).";
  }
  return null;
}

export function validateBillingSourceResourceTypeInput(
  raw: string
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 80 || !BILLING_SOURCE_RESOURCE_TYPE_REGEX.test(trimmed)) {
    return "Resource type may contain letters, numbers, underscores, dots, and hyphens only.";
  }
  return null;
}

function classifyUnknownStatusFallback(raw: string): BillingStatusDisplay {
  const code = raw.trim().toUpperCase() || "UNKNOWN";
  return {
    code,
    label: formatEnumLabel(code),
    variant: "neutral",
    isUncertain: true,
    isFailure: false,
    description:
      "Unrecognized backend status returned. Displayed verbatim without inferring success or failure.",
  };
}

// ─── Workstream C: Webhook Monitoring View Models ────────────────────────────

export function formatWebhookOutcomeLabel(
  outcome: BillingWebhookProcessingOutcome | undefined | null
): string {
  switch (outcome) {
    case "PROCESSED":
      return "Processed";
    case "ALREADY_SETTLED":
      return "Already Settled";
    case "SIGNATURE_REJECTED":
      return "Signature Rejected";
    case "UNKNOWN_REFERENCE":
      return "Unknown Reference";
    case "MISMATCH":
      return "Verification Mismatch";
    case "IGNORED":
      return "Ignored";
    case "OTHER":
      return "Other Outcome";
    default:
      return "Unavailable";
  }
}

export function classifyWebhookProcessingState(params: {
  processingStatus?: string | null;
  processingOutcome?: BillingWebhookProcessingOutcome | null;
  duplicate?: boolean;
}): BillingStatusDisplay {
  const rawStatus =
    typeof params.processingStatus === "string"
      ? params.processingStatus.trim().toUpperCase()
      : "";

  // Explicit handling for duplicate webhook contract limitation where
  // `processingStatus` may be omitted on duplicate responses. Never classify
  // an omitted status on a duplicate event as a failure.
  if (!rawStatus) {
    if (params.duplicate === true) {
      return {
        code: "DUPLICATE_STATUS_OMITTED",
        label: "Duplicate (Status Omitted)",
        variant: "info",
        isUncertain: false,
        isFailure: false,
        description:
          "Duplicate webhook delivery recognized without a processingStatus field. Not a failed webhook event.",
      };
    }
    return {
      code: "STATUS_UNAVAILABLE",
      label: "Status Unavailable",
      variant: "neutral",
      isUncertain: true,
      isFailure: false,
      description:
        "No processingStatus value was returned for this webhook event. Not classified as a failure.",
    };
  }

  switch (rawStatus) {
    case "PROCESSED":
      return {
        code: "PROCESSED",
        label: "Processed",
        variant: "success",
        isUncertain: false,
        isFailure: false,
        description: "Webhook event verified and processed against internal records.",
      };
    case "PROCESSED_EXPIRED":
      return {
        code: "PROCESSED_EXPIRED",
        label: "Processed (Expired)",
        variant: "neutral",
        isUncertain: false,
        isFailure: false,
        description: "Webhook event recorded checkout expiration.",
      };
    case "ALREADY_SETTLED":
      return {
        code: "ALREADY_SETTLED",
        label: "Already Settled",
        variant: "info",
        isUncertain: false,
        isFailure: false,
        description: "Associated payment was already settled prior to this event.",
      };
    case "SIGNATURE_REJECTED":
      return {
        code: "SIGNATURE_REJECTED",
        label: "Signature Rejected",
        variant: "error",
        isUncertain: false,
        isFailure: true,
        description: "Inbound webhook failed cryptographic signature verification.",
      };
    case "PROVIDER_MISMATCH":
    case "AMOUNT_MISMATCH":
    case "CURRENCY_MISMATCH":
    case "TENANT_MISMATCH":
      return {
        code: rawStatus,
        label: formatEnumLabel(rawStatus),
        variant: "error",
        isUncertain: false,
        isFailure: true,
        description:
          "Webhook attributes did not match the internal payment record. Requires investigation.",
      };
    case "IGNORED_UNKNOWN_REFERENCE":
      return {
        code: rawStatus,
        label: "Unknown Reference",
        variant: "warning",
        isUncertain: true,
        isFailure: false,
        description:
          "Webhook provider reference did not match an internal payment record.",
      };
    case "IGNORED_INVALID_INVOICE":
    case "IGNORED_INELIGIBLE_STATE":
    case "IGNORED_TERMINAL_STATE":
    case "IGNORED_NON_SETTLING_EVENT":
      return {
        code: rawStatus,
        label: formatEnumLabel(rawStatus),
        variant: "neutral",
        isUncertain: false,
        isFailure: false,
        description: "Webhook event was safely ignored without mutating settlement state.",
      };
    default:
      return classifyUnknownStatusFallback(rawStatus);
  }
}

export interface WebhookErrorClassification {
  code: string;
  label: string;
  variant: "error" | "warning" | "neutral";
}

function deriveSafeWebhookErrorClassification(
  processingStatus: string | null | undefined,
  signatureValid: boolean,
  hasErrorMessage: boolean
): WebhookErrorClassification | null {
  const status = (processingStatus ?? "").trim().toUpperCase();
  if (!signatureValid || status === "SIGNATURE_REJECTED") {
    return {
      code: "SIGNATURE_VERIFICATION_FAILED",
      label: "Signature invalid",
      variant: "error",
    };
  }
  if (
    status === "PROVIDER_MISMATCH" ||
    status === "AMOUNT_MISMATCH" ||
    status === "CURRENCY_MISMATCH" ||
    status === "TENANT_MISMATCH"
  ) {
    return {
      code: status,
      label: formatEnumLabel(status),
      variant: "error",
    };
  }
  if (status === "IGNORED_UNKNOWN_REFERENCE") {
    return {
      code: "UNKNOWN_REFERENCE",
      label: "Unmatched reference",
      variant: "warning",
    };
  }
  if (hasErrorMessage) {
    return {
      code: "PROCESSING_NOTE",
      label: "Diagnostic message",
      variant: "neutral",
    };
  }
  return null;
}

export interface WebhookEventRowViewModel {
  id: string;
  provider: string;
  externalEventId: string;
  eventType: string;
  providerReference: string | null;
  signatureValid: boolean;
  processingStatus: string | null;
  statusDisplay: BillingStatusDisplay;
  outcomeLabel: string;
  errorClassification: WebhookErrorClassification | null;
  safeErrorMessage: string | null;
  receivedAt: string;
  processedAt: string | null;
  relatedPayment: {
    id: string;
    tenantId: string;
    invoiceId: string;
    providerReference: string;
    status: string;
    amount: FormattedBillingAmount;
  } | null;
}

/**
 * Delegates to the shared defense-in-depth `sanitizeDiagnosticText` helper so
 * stack traces, tokens, URIs, secret key/value pairs, and control characters
 * are stripped consistently across all operational billing surfaces.
 */
function sanitizeOperationalSummaryText(
  raw: string | null | undefined,
  maxLength = 300
): string | null {
  return sanitizeDiagnosticText(raw, maxLength, { singleLine: true });
}

/**
 * Explicitly selects allowlisted webhook monitoring fields.
 * Never includes raw `payload`, `payloadHash`, signing headers, signatures,
 * or stack traces. `retryCount` and `duplicate` are not stored on the
 * `platform_billing_webhook_events` read endpoint.
 */
export function mapWebhookEventItem(
  dto: BillingWebhookEventItemDto
): WebhookEventRowViewModel {
  const statusDisplay = classifyWebhookProcessingState({
    processingStatus: dto.processingStatus,
    processingOutcome: dto.processingOutcome,
  });
  const safeErrorMessage = sanitizeOperationalSummaryText(dto.errorMessage, 280);
  return {
    id: dto.id,
    provider: dto.provider,
    externalEventId: dto.externalEventId,
    eventType: dto.eventType,
    providerReference: dto.providerReference,
    signatureValid: dto.signatureValid,
    processingStatus: dto.processingStatus ?? null,
    statusDisplay,
    outcomeLabel: formatWebhookOutcomeLabel(dto.processingOutcome),
    errorClassification: deriveSafeWebhookErrorClassification(
      dto.processingStatus,
      dto.signatureValid,
      Boolean(safeErrorMessage)
    ),
    safeErrorMessage,
    receivedAt: dto.receivedAt,
    processedAt: dto.processedAt,
    relatedPayment: dto.relatedPayment
      ? {
          id: dto.relatedPayment.id,
          tenantId: dto.relatedPayment.tenantId,
          invoiceId: dto.relatedPayment.invoiceId,
          providerReference: dto.relatedPayment.providerReference,
          status: dto.relatedPayment.status,
          amount: formatBillingAmountParts(
            dto.relatedPayment.amountMinor,
            dto.relatedPayment.currency
          ),
        }
      : null,
  };
}

// ─── Workstream D: Reconciliation Monitoring View Models ─────────────────────

export interface ReconciliationCurrencyViewModel {
  currency: string;
  settledPaymentsTotal: FormattedBillingAmount;
  matchedPaymentsTotal: FormattedBillingAmount;
  unmatchedPaymentsTotal: FormattedBillingAmount;
  failedPaymentsTotal: FormattedBillingAmount;
  invoicePaidSum: FormattedBillingAmount;
  invoiceRefundedSum: FormattedBillingAmount;
  outstandingInvoiceTotal: FormattedBillingAmount;
  completedRefunds: FormattedBillingAmount;
  pendingRefunds: FormattedBillingAmount;
  netCollectedCash: FormattedBillingAmount;
  discrepancy: FormattedBillingAmount;
  hasDiscrepancy: boolean;
  refundDiscrepancy: FormattedBillingAmount;
  hasRefundDiscrepancy: boolean;
  counts: {
    matchedPayments: number;
    unmatchedPayments: number;
    pendingPayments: number;
    failedPayments: number;
    initiatingPayments: number;
    outcomeUnknownPayments: number;
    stalePendingPayments: number;
    openPaymentExceptions: number;
  };
}

export interface ReconciliationProviderRowViewModel {
  key: string;
  currency: string;
  provider: string;
  settledPaymentsTotal: FormattedBillingAmount;
  matchedPaymentsTotal: FormattedBillingAmount;
  unmatchedPaymentsTotal: FormattedBillingAmount;
  failedPaymentsTotal: FormattedBillingAmount;
  completedRefunds: FormattedBillingAmount;
  pendingRefunds: FormattedBillingAmount;
  netCollectedCash: FormattedBillingAmount;
  counts: {
    settledPayments: number;
    matchedPayments: number;
    unmatchedPayments: number;
    pendingPayments: number;
    failedPayments: number;
    initiatingPayments: number;
    outcomeUnknownPayments: number;
    stalePendingPayments: number;
    completedRefunds: number;
    openPaymentExceptions: number;
  };
}

export interface ReconciliationViewModel {
  asOf: string;
  isMultiCurrency: boolean;
  currencies: string[];
  disclaimer: string;
  hasNullLegacyScalars: boolean;
  byCurrency: ReconciliationCurrencyViewModel[];
  byCurrencyAndProvider: ReconciliationProviderRowViewModel[];
  unknownReferenceWebhooksByProvider: Array<{
    provider: string;
    count: number;
  }>;
  counts: {
    pendingPayments: number;
    failedPayments: number;
    initiatingPayments: number;
    outcomeUnknownPayments: number;
    stalePendingPayments: number;
    matchedPayments: number;
    unmatchedPayments: number;
    openPaymentExceptions: number;
    unknownReferenceWebhooks: number;
  };
  webhookEvents: WebhookEventRowViewModel[];
  webhookMeta: BillingReconciliationResponseDto["webhookEvents"]["meta"];
}

function mapReconciliationCurrencyRow(
  row: BillingCurrencyReconciliationSummaryDto
): ReconciliationCurrencyViewModel {
  return {
    currency: row.currency,
    settledPaymentsTotal: formatBillingAmountParts(
      row.settledPaymentsTotalMinor,
      row.currency
    ),
    matchedPaymentsTotal: formatBillingAmountParts(
      row.matchedPaymentsTotalMinor,
      row.currency
    ),
    unmatchedPaymentsTotal: formatBillingAmountParts(
      row.unmatchedPaymentsTotalMinor,
      row.currency
    ),
    failedPaymentsTotal: formatBillingAmountParts(
      row.failedPaymentsTotalMinor,
      row.currency
    ),
    invoicePaidSum: formatBillingAmountParts(
      row.invoicePaidSumMinor,
      row.currency
    ),
    invoiceRefundedSum: formatBillingAmountParts(
      row.invoiceRefundedSumMinor,
      row.currency
    ),
    outstandingInvoiceTotal: formatBillingAmountParts(
      row.outstandingInvoiceTotalMinor,
      row.currency
    ),
    completedRefunds: formatBillingAmountParts(
      row.completedRefundsMinor,
      row.currency
    ),
    pendingRefunds: formatBillingAmountParts(
      row.pendingRefundsMinor,
      row.currency
    ),
    netCollectedCash: formatBillingAmountParts(
      row.netCollectedCashMinor,
      row.currency
    ),
    discrepancy: formatBillingAmountParts(row.discrepancyMinor, row.currency),
    hasDiscrepancy: row.discrepancyMinor !== 0,
    refundDiscrepancy: formatBillingAmountParts(
      row.refundDiscrepancyMinor,
      row.currency
    ),
    hasRefundDiscrepancy: row.refundDiscrepancyMinor !== 0,
    counts: {
      matchedPayments: row.matchedPaymentsCount,
      unmatchedPayments: row.unmatchedPaymentsCount,
      pendingPayments: row.pendingPaymentsCount,
      failedPayments: row.failedPaymentsCount,
      initiatingPayments: row.initiatingPaymentsCount,
      outcomeUnknownPayments: row.outcomeUnknownPaymentsCount,
      stalePendingPayments: row.stalePendingPaymentsCount,
      openPaymentExceptions: row.openPaymentExceptionsCount,
    },
  };
}

function mapReconciliationProviderRow(
  row: BillingCurrencyProviderReconciliationSummaryDto
): ReconciliationProviderRowViewModel {
  return {
    key: `${row.currency}:${row.provider}`,
    currency: row.currency,
    provider: row.provider,
    settledPaymentsTotal: formatBillingAmountParts(
      row.settledPaymentsTotalMinor,
      row.currency
    ),
    matchedPaymentsTotal: formatBillingAmountParts(
      row.matchedPaymentsTotalMinor,
      row.currency
    ),
    unmatchedPaymentsTotal: formatBillingAmountParts(
      row.unmatchedPaymentsTotalMinor,
      row.currency
    ),
    failedPaymentsTotal: formatBillingAmountParts(
      row.failedPaymentsTotalMinor,
      row.currency
    ),
    completedRefunds: formatBillingAmountParts(
      row.completedRefundsMinor,
      row.currency
    ),
    pendingRefunds: formatBillingAmountParts(
      row.pendingRefundsMinor,
      row.currency
    ),
    netCollectedCash: formatBillingAmountParts(
      row.netCollectedCashMinor,
      row.currency
    ),
    counts: {
      settledPayments: row.settledPaymentsCount,
      matchedPayments: row.matchedPaymentsCount,
      unmatchedPayments: row.unmatchedPaymentsCount,
      pendingPayments: row.pendingPaymentsCount,
      failedPayments: row.failedPaymentsCount,
      initiatingPayments: row.initiatingPaymentsCount,
      outcomeUnknownPayments: row.outcomeUnknownPaymentsCount,
      stalePendingPayments: row.stalePendingPaymentsCount,
      completedRefunds: row.completedRefundsCount,
      openPaymentExceptions: row.openPaymentExceptionsCount,
    },
  };
}

export function mapReconciliationViewModel(
  dto: BillingReconciliationResponseDto
): ReconciliationViewModel {
  const hasNullLegacyScalars =
    dto.currency === null ||
    dto.settledPaymentsTotalMinor === null ||
    dto.invoicePaidSumMinor === null ||
    dto.completedRefundsMinor === null ||
    dto.netCollectedCashMinor === null ||
    dto.discrepancyMinor === null;

  return {
    asOf: dto.asOf,
    isMultiCurrency: dto.isMultiCurrency,
    currencies: [...dto.currencies],
    disclaimer: BILLING_RECONCILIATION_DISCLAIMER,
    hasNullLegacyScalars,
    byCurrency: dto.byCurrency.map(mapReconciliationCurrencyRow),
    byCurrencyAndProvider: dto.byCurrencyAndProvider.map(
      mapReconciliationProviderRow
    ),
    unknownReferenceWebhooksByProvider: dto.unknownReferenceWebhooksByProvider.map(
      (item) => ({
        provider: item.provider,
        count: item.count,
      })
    ),
    counts: {
      pendingPayments: dto.pendingPaymentsCount,
      failedPayments: dto.failedPaymentsCount,
      initiatingPayments: dto.initiatingPaymentsCount,
      outcomeUnknownPayments: dto.outcomeUnknownPaymentsCount,
      stalePendingPayments: dto.stalePendingPaymentsCount,
      matchedPayments: dto.matchedPaymentsCount,
      unmatchedPayments: dto.unmatchedPaymentsCount,
      openPaymentExceptions: dto.openPaymentExceptionsCount,
      unknownReferenceWebhooks: dto.unknownReferenceWebhooksCount,
    },
    webhookEvents: dto.webhookEvents.items.map(mapWebhookEventItem),
    webhookMeta: dto.webhookEvents.meta,
  };
}

// ─── Workstream E: Refund & Adjustment Read-Only View Models ─────────────────

export function classifyRefundStatus(status: string): BillingStatusDisplay {
  const normalized = status.trim().toUpperCase();
  switch (normalized) {
    case "PENDING_APPROVAL":
      return {
        code: "PENDING_APPROVAL",
        label: "Pending Approval",
        variant: "info",
        isUncertain: false,
        isFailure: false,
        description: "Refund request is awaiting approval decision.",
      };
    case "APPROVED":
      return {
        code: "APPROVED",
        label: "Approved",
        variant: "info",
        isUncertain: false,
        isFailure: false,
        description: "Refund request approved and awaiting processing completion.",
      };
    case "PROCESSING":
      return {
        code: "PROCESSING",
        label: "Processing (Unresolved)",
        variant: "warning",
        isUncertain: true,
        isFailure: false,
        description:
          "Refund is in an unresolved operational state. Do not interpret as completed or failed until verified.",
      };
    case "COMPLETED":
      return {
        code: "COMPLETED",
        label: "Completed",
        variant: "success",
        isUncertain: false,
        isFailure: false,
        description: "Refund completed and recorded in the ledger.",
      };
    case "FAILED":
      return {
        code: "FAILED",
        label: "Failed",
        variant: "error",
        isUncertain: false,
        isFailure: true,
        description: "Refund failed definitively at pre-flight or provider rejection.",
      };
    case "REJECTED":
      return {
        code: "REJECTED",
        label: "Rejected",
        variant: "neutral",
        isUncertain: false,
        isFailure: false,
        description: "Refund request was rejected during review.",
      };
    default:
      return classifyUnknownStatusFallback(normalized);
  }
}

export interface RefundRowViewModel {
  id: string;
  tenantId: string;
  organizationName: string;
  organizationSlug: string;
  paymentId: string;
  provider: string;
  providerReference: string;
  invoiceId: string;
  invoiceNumber: string;
  currency: string;
  amount: FormattedBillingAmount;
  status: string;
  statusDisplay: BillingStatusDisplay;
  providerRefundId: string | null;
  reason: string;
  safeFailureReason: string | null;
  requestedBy: string;
  approvedBy: string | null;
  requiresManualProviderCheck: boolean;
  manualCheckWarning: string | null;
  isUnresolved: boolean;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function mapRefundItem(dto: BillingRefundItemDto): RefundRowViewModel {
  const statusDisplay = classifyRefundStatus(dto.status);
  const providerUpper = dto.payment.provider.toUpperCase();
  const isProcessing = dto.status === "PROCESSING";
  const requiresManualProviderCheck =
    isProcessing && AMBIGUOUS_IDEMPOTENCY_PROVIDERS.has(providerUpper);

  return {
    id: dto.id,
    tenantId: dto.tenantId,
    organizationName: dto.organization.name,
    organizationSlug: dto.organization.slug,
    paymentId: dto.paymentId,
    provider: dto.payment.provider,
    providerReference: dto.payment.providerReference,
    invoiceId: dto.invoiceId,
    invoiceNumber: dto.invoice.invoiceNumber,
    currency: dto.currency,
    amount: formatBillingAmountParts(dto.amountMinor, dto.currency),
    status: dto.status,
    statusDisplay,
    providerRefundId: dto.providerRefundId,
    reason: sanitizeOperationalSummaryText(dto.reason, 400) ?? "",
    safeFailureReason: sanitizeOperationalSummaryText(dto.failureReason, 300),
    requestedBy: dto.approvalSummary.requestedBy,
    approvedBy: dto.approvalSummary.approvedBy,
    requiresManualProviderCheck,
    manualCheckWarning: requiresManualProviderCheck
      ? PAYSTACK_FLUTTERWAVE_REFUND_WARNING
      : isProcessing
      ? "This refund remains PROCESSING. Treat as unresolved until confirmed."
      : null,
    isUnresolved: isProcessing || dto.status === "APPROVED",
    processedAt: dto.processedAt,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

export function classifyAdjustmentStatus(status: string): BillingStatusDisplay {
  const normalized = status.trim().toUpperCase();
  switch (normalized) {
    case "PENDING_APPROVAL":
      return {
        code: "PENDING_APPROVAL",
        label: "Pending Approval",
        variant: "warning",
        isUncertain: false,
        isFailure: false,
        description: "Adjustment request is awaiting approval decision.",
      };
    case "APPLIED":
      return {
        code: "APPLIED",
        label: "Applied",
        variant: "success",
        isUncertain: false,
        isFailure: false,
        description: "Adjustment has been approved and applied to the invoice.",
      };
    case "REJECTED":
      return {
        code: "REJECTED",
        label: "Rejected",
        variant: "neutral",
        isUncertain: false,
        isFailure: false,
        description: "Adjustment request was rejected and not applied.",
      };
    default:
      return classifyUnknownStatusFallback(normalized);
  }
}

export interface AdjustmentRowViewModel {
  id: string;
  tenantId: string;
  organizationName: string;
  organizationSlug: string;
  invoiceId: string;
  invoiceNumber: string;
  adjustmentType: string;
  adjustmentTypeLabel: string;
  currency: string;
  amount: FormattedBillingAmount;
  status: string;
  statusDisplay: BillingStatusDisplay;
  requestedBy: string;
  approvedBy: string | null;
  reason: string;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function mapAdjustmentItem(
  dto: BillingAdjustmentItemDto
): AdjustmentRowViewModel {
  return {
    id: dto.id,
    tenantId: dto.tenantId,
    organizationName: dto.organization.name,
    organizationSlug: dto.organization.slug,
    invoiceId: dto.invoiceId,
    invoiceNumber: dto.invoice.invoiceNumber,
    adjustmentType: dto.adjustmentType,
    adjustmentTypeLabel: formatEnumLabel(dto.adjustmentType),
    currency: dto.currency,
    amount: formatBillingAmountParts(dto.amountMinor, dto.currency),
    status: dto.status,
    statusDisplay: classifyAdjustmentStatus(dto.status),
    requestedBy: dto.approvalSummary.requestedBy,
    approvedBy: dto.approvalSummary.approvedBy,
    reason: sanitizeOperationalSummaryText(dto.reason, 400) ?? "",
    appliedAt: dto.appliedAt ?? dto.approvalSummary.appliedAt,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

// ─── Workstream F: Credit Notes & Dunning View Models ────────────────────────

export function classifyCreditNoteStatus(status: string): BillingStatusDisplay {
  const normalized = status.trim().toUpperCase();
  switch (normalized) {
    case "DRAFT":
      return {
        code: "DRAFT",
        label: "Draft",
        variant: "neutral",
        isUncertain: false,
        isFailure: false,
        description: "Draft credit note not yet issued.",
      };
    case "ISSUED":
      return {
        code: "ISSUED",
        label: "Issued",
        variant: "info",
        isUncertain: false,
        isFailure: false,
        description: "Credit note issued and available for balance offset.",
      };
    case "APPLIED":
      return {
        code: "APPLIED",
        label: "Applied",
        variant: "success",
        isUncertain: false,
        isFailure: false,
        description: "Credit note balance has been applied.",
      };
    case "VOID":
      return {
        code: "VOID",
        label: "Void",
        variant: "neutral",
        isUncertain: false,
        isFailure: false,
        description: "Credit note has been voided.",
      };
    default:
      return classifyUnknownStatusFallback(normalized);
  }
}

export interface CreditNoteRowViewModel {
  id: string;
  creditNoteNumber: string;
  tenantId: string;
  organizationName: string;
  organizationSlug: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  refundId: string | null;
  currency: string;
  amount: FormattedBillingAmount;
  appliedAmount: FormattedBillingAmount;
  remainingBalance: FormattedBillingAmount;
  status: string;
  statusDisplay: BillingStatusDisplay;
  reason: string;
  issuedAt: string;
  expirationDate: null;
  relatedAdjustmentsCount: number;
  createdAt: string;
  updatedAt: string;
}

export function mapCreditNoteItem(
  dto: BillingCreditNoteItemDto
): CreditNoteRowViewModel {
  const appliedMinor =
    Number.isSafeInteger(dto.amountMinor) &&
    Number.isSafeInteger(dto.remainingMinor) &&
    dto.remainingMinor >= 0 &&
    dto.remainingMinor <= dto.amountMinor
      ? dto.amountMinor - dto.remainingMinor
      : null;

  return {
    id: dto.id,
    creditNoteNumber: dto.creditNoteNumber,
    tenantId: dto.tenantId,
    organizationName: dto.organization.name,
    organizationSlug: dto.organization.slug,
    invoiceId: dto.invoiceId,
    invoiceNumber: dto.invoice?.invoiceNumber ?? null,
    refundId: dto.refundId,
    currency: dto.currency,
    amount: formatBillingAmountParts(dto.amountMinor, dto.currency),
    appliedAmount: formatBillingAmountParts(appliedMinor, dto.currency),
    remainingBalance: formatBillingAmountParts(dto.remainingMinor, dto.currency),
    status: dto.status,
    statusDisplay: classifyCreditNoteStatus(dto.status),
    reason: sanitizeOperationalSummaryText(dto.reason, 400) ?? "",
    issuedAt: dto.issuedAt,
    expirationDate: null,
    relatedAdjustmentsCount: dto.relatedInvoiceAdjustments.length,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

export function classifyDunningStatus(status: string): BillingStatusDisplay {
  const normalized = status.trim().toUpperCase();
  switch (normalized) {
    case "SCHEDULED":
      return {
        code: "SCHEDULED",
        label: "Scheduled",
        variant: "info",
        isUncertain: false,
        isFailure: false,
        description: "Dunning notification/attempt is scheduled.",
      };
    case "SENT":
      return {
        code: "SENT",
        label: "Attempt Sent",
        variant: "info",
        isUncertain: false,
        isFailure: false,
        description: "Dunning notice has been dispatched.",
      };
    case "RETRYING":
      return {
        code: "RETRYING",
        label: "Retrying",
        variant: "warning",
        isUncertain: false,
        isFailure: false,
        description: "Collection retry cycle is active per backend record.",
      };
    case "RECOVERED":
      return {
        code: "RECOVERED",
        label: "Recovered",
        variant: "success",
        isUncertain: false,
        isFailure: false,
        description: "Invoice payment was recovered during dunning.",
      };
    case "EXHAUSTED":
      return {
        code: "EXHAUSTED",
        label: "Exhausted",
        variant: "error",
        isUncertain: false,
        isFailure: true,
        description: "Configured dunning attempts have been exhausted.",
      };
    case "CANCELLED":
      return {
        code: "CANCELLED",
        label: "Cancelled",
        variant: "neutral",
        isUncertain: false,
        isFailure: false,
        description: "Dunning attempt was cancelled.",
      };
    default:
      return classifyUnknownStatusFallback(normalized);
  }
}

export function formatDunningOutcomeLabel(
  outcome: BillingDunningOutcomeClassification
): string {
  switch (outcome) {
    case "PENDING_ATTEMPT":
      return "Pending Attempt";
    case "ATTEMPT_SENT":
      return "Attempt Sent";
    case "RETRY_SCHEDULED":
      return "Retry Scheduled";
    case "RECOVERED":
      return "Recovered";
    case "EXHAUSTED":
      return "Exhausted";
    case "CANCELLED":
      return "Cancelled";
  }
}

export interface DunningRowViewModel {
  id: string;
  tenantId: string;
  organizationName: string;
  organizationSlug: string;
  invoiceId: string;
  invoiceNumber: string;
  invoiceStatus: string;
  currency: string;
  invoiceTotal: FormattedBillingAmount;
  invoiceBalanceDue: FormattedBillingAmount;
  attemptNumber: number;
  status: string;
  statusDisplay: BillingStatusDisplay;
  outcomeLabel: string;
  channel: string;
  scheduledAt: string;
  lastAttemptAt: string | null;
  nextScheduledAttemptAt: string | null;
  safeOutcomeMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export function mapDunningItem(
  dto: BillingDunningListItemDto
): DunningRowViewModel {
  return {
    id: dto.id,
    tenantId: dto.tenantId,
    organizationName: dto.organization.name,
    organizationSlug: dto.organization.slug,
    invoiceId: dto.invoiceId,
    invoiceNumber: dto.invoice.invoiceNumber,
    invoiceStatus: dto.invoice.status,
    currency: dto.invoice.currency,
    invoiceTotal: formatBillingAmountParts(
      dto.invoice.totalMinor,
      dto.invoice.currency
    ),
    invoiceBalanceDue: formatBillingAmountParts(
      dto.invoice.balanceDueMinor,
      dto.invoice.currency
    ),
    attemptNumber: dto.attemptNumber,
    status: dto.status,
    statusDisplay: classifyDunningStatus(dto.status),
    outcomeLabel: formatDunningOutcomeLabel(dto.outcomeClassification),
    channel: dto.channel,
    scheduledAt: dto.scheduledAt,
    lastAttemptAt: dto.lastAttemptAt,
    nextScheduledAttemptAt: dto.nextScheduledAttemptAt,
    safeOutcomeMessage: sanitizeOperationalSummaryText(dto.outcomeMessage, 300),
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

// ─── Workstream G: Billing Operational Exceptions View Models ────────────────

export function classifyExceptionSeverity(
  severity: string
): BillingStatusDisplay {
  const normalized = severity.trim().toUpperCase();
  switch (normalized) {
    case "CRITICAL":
      return {
        code: "CRITICAL",
        label: "Critical",
        variant: "error",
        description: "Critical severity requiring immediate operator review.",
      };
    case "HIGH":
      return {
        code: "HIGH",
        label: "High",
        variant: "error",
        description: "High severity operational anomaly.",
      };
    case "MEDIUM":
      return {
        code: "MEDIUM",
        label: "Medium",
        variant: "warning",
        description: "Medium severity operational anomaly.",
      };
    case "LOW":
      return {
        code: "LOW",
        label: "Low",
        variant: "info",
        description: "Low severity informational exception.",
      };
    default:
      return classifyUnknownStatusFallback(normalized);
  }
}

export function classifyExceptionStatus(status: string): BillingStatusDisplay {
  const normalized = status.trim().toUpperCase();
  switch (normalized) {
    case "OPEN":
      return {
        code: "OPEN",
        label: "Open",
        variant: "error",
        description: "Unresolved operational exception.",
      };
    case "TRIAGED":
      return {
        code: "TRIAGED",
        label: "Triaged",
        variant: "warning",
        description: "Exception has been triaged for review.",
      };
    case "IN_PROGRESS":
      return {
        code: "IN_PROGRESS",
        label: "In Progress",
        variant: "info",
        description: "Exception investigation is active.",
      };
    case "ESCALATED":
      return {
        code: "ESCALATED",
        label: "Escalated",
        variant: "purple",
        description: "Exception escalated for higher-tier review.",
      };
    case "RESOLVED":
      return {
        code: "RESOLVED",
        label: "Resolved",
        variant: "success",
        description: "Exception marked resolved.",
      };
    case "DISMISSED":
      return {
        code: "DISMISSED",
        label: "Dismissed",
        variant: "neutral",
        description: "Exception dismissed.",
      };
    default:
      return classifyUnknownStatusFallback(normalized);
  }
}

export interface SafeExceptionDiagnosticTag {
  key: string;
  label: string;
  value: string;
}

/**
 * Extracts strictly allowlisted scalar diagnostics from exception `context`.
 * Never dumps raw JSON, nested objects, payloads, tokens, or stack traces.
 */
function extractSafeExceptionTags(
  context: Record<string, unknown> | undefined | null
): SafeExceptionDiagnosticTag[] {
  if (!context || typeof context !== "object" || Array.isArray(context)) {
    return [];
  }
  const tags: SafeExceptionDiagnosticTag[] = [];
  for (const key of ALLOWED_SAFE_EXCEPTION_CONTEXT_KEYS) {
    if (!Object.hasOwn(context, key)) continue;
    const val = context[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      tags.push({ key, label: formatEnumLabel(key), value: String(val) });
    } else if (
      typeof val === "string" &&
      SAFE_DIAGNOSTIC_TOKEN_REGEX.test(val.trim())
    ) {
      tags.push({
        key,
        label: formatEnumLabel(key),
        value: val.trim().toUpperCase(),
      });
    }
  }
  return tags;
}

export interface BillingExceptionRowViewModel {
  id: string;
  exceptionCode: string;
  category: string;
  categoryLabel: string;
  severity: string;
  severityDisplay: BillingStatusDisplay;
  status: string;
  statusDisplay: BillingStatusDisplay;
  tenantId: string | null;
  sourceResourceType: string | null;
  sourceResourceId: string | null;
  title: string;
  safeSummary: string;
  safeTags: SafeExceptionDiagnosticTag[];
  assignedTo: string | null;
  slaDueAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function mapBillingExceptionItem(
  dto: BillingExceptionListItemDto
): BillingExceptionRowViewModel {
  return {
    id: dto.id,
    exceptionCode: dto.exceptionCode,
    category: dto.category,
    categoryLabel: formatEnumLabel(dto.category),
    severity: dto.severity,
    severityDisplay: classifyExceptionSeverity(dto.severity),
    status: dto.status,
    statusDisplay: classifyExceptionStatus(dto.status),
    tenantId: dto.tenantId,
    sourceResourceType: dto.sourceResourceType,
    sourceResourceId: dto.sourceResourceId,
    title: sanitizeOperationalSummaryText(dto.title, 200) ?? dto.exceptionCode,
    safeSummary: sanitizeOperationalSummaryText(dto.description, 400) ?? "",
    safeTags: extractSafeExceptionTags(dto.context),
    assignedTo: dto.assignedTo,
    slaDueAt: dto.slaDueAt,
    resolvedAt: dto.resolvedAt,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}
