/**
 * Phase SA-07: Pure Domain Helpers for Subscriptions, Billing & Non-Gateway
 * Financial Operations.
 *
 * Design guarantees:
 * - Reuses SA-06 integer-safe monetary helpers from `lib/catalog/catalogManagement.ts`
 *   and `generateIdempotencyKey` from `lib/api/platformApiClient.ts` (zero duplicate
 *   money utility or HTTP client).
 * - Mirrors verified backend invariants from `backend/src/modules/platform/platform.rules.ts`.
 * - Online payment gateways (Paystack, Flutterwave, Stripe) are explicitly excluded.
 * - Backend remains the sole authoritative boundary for authorization, financial
 *   calculations, idempotency durability, concurrency locks, and separation of duties.
 */

import { PlatformApiError } from "@/lib/api/dataSource";
import {
  generateIdempotencyKey,
  IDEMPOTENCY_KEY_REGEX,
} from "@/lib/api/platformApiClient";
import {
  formatMinorToMajorInput,
  getCurrencyDecimals,
  parseMajorToMinorUnits,
  scrubCatalogErrorText,
  scrubMetadataForDisplay,
} from "@/lib/catalog/catalogManagement";

export {
  formatMinorToMajorInput,
  generateIdempotencyKey,
  getCurrencyDecimals,
  parseMajorToMinorUnits,
  scrubMetadataForDisplay,
};

// ─── Canonical Billing Permissions (Verified in lib/iam/canonicalCatalog.ts) ─

export const BILLING_MUTATION_PERMISSIONS = {
  subscriptionsRead: "billing.subscriptions.read",
  subscriptionsManage: "billing.subscriptions.manage",
  invoicesManage: "billing.invoices.manage",
  paymentsManage: "billing.payments.manage",
  discountsManage: "billing.discounts.manage",
  refundsManage: "billing.refunds.manage",
  refundsApprove: "billing.refunds.approve",
  auditRead: "audit.logs.read",
} as const;

// ─── Subscription Lifecycle Rules (Exact Mirror of platform.rules.ts:489-519) ─

export const SA07_SUBSCRIPTION_STATUSES = [
  "TRIALING",
  "ACTIVE",
  "PAST_DUE",
  "GRACE_PERIOD",
  "SUSPENDED",
  "CANCELLED",
] as const;
export type Sa07SubscriptionStatus = (typeof SA07_SUBSCRIPTION_STATUSES)[number];

export const ALLOWED_SUBSCRIPTION_TRANSITIONS: Readonly<
  Record<Sa07SubscriptionStatus, readonly Sa07SubscriptionStatus[]>
> = {
  TRIALING: ["ACTIVE", "PAST_DUE", "GRACE_PERIOD", "CANCELLED"],
  ACTIVE: ["PAST_DUE", "GRACE_PERIOD", "SUSPENDED", "CANCELLED"],
  PAST_DUE: ["ACTIVE", "GRACE_PERIOD", "SUSPENDED", "CANCELLED"],
  GRACE_PERIOD: ["ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED"],
  SUSPENDED: ["ACTIVE", "CANCELLED"],
  CANCELLED: [],
};

export const SUBSCRIPTION_STATUSES_ALLOWING_PLAN_CHANGE: ReadonlySet<string> =
  new Set(["TRIALING", "ACTIVE", "PAST_DUE", "GRACE_PERIOD"]);

export const SUBSCRIPTION_STATUSES_ALLOWING_RENEWAL: ReadonlySet<string> =
  new Set(["TRIALING", "ACTIVE", "PAST_DUE", "GRACE_PERIOD"]);

export const SUBSCRIPTION_STATUSES_ALLOWING_ADDON_ASSIGN: ReadonlySet<string> =
  new Set(["TRIALING", "ACTIVE", "PAST_DUE", "GRACE_PERIOD"]);

export const SUBSCRIPTION_STATUSES_ALLOWING_END_OF_CYCLE_CANCEL: ReadonlySet<string> =
  new Set(["TRIALING", "ACTIVE", "PAST_DUE", "GRACE_PERIOD", "SUSPENDED"]);

export function isValidSubscriptionLifecycleTransition(
  from: Sa07SubscriptionStatus,
  to: Sa07SubscriptionStatus
): boolean {
  return (ALLOWED_SUBSCRIPTION_TRANSITIONS[from] ?? []).includes(to);
}

export interface SubscriptionAvailableActions {
  canChangePlan: boolean;
  canRenew: boolean;
  canEnterGrace: boolean;
  canSuspend: boolean;
  canReactivate: boolean;
  canCancelEndOfCycle: boolean;
  canCancelImmediate: boolean;
  canAssignAddon: boolean;
  isTerminalCancelled: boolean;
}

export function getSubscriptionAvailableActions(
  status: string | null | undefined,
  cancelAtPeriodEnd = false
): SubscriptionAvailableActions {
  if (!status) {
    return {
      canChangePlan: false,
      canRenew: false,
      canEnterGrace: false,
      canSuspend: false,
      canReactivate: false,
      canCancelEndOfCycle: false,
      canCancelImmediate: false,
      canAssignAddon: false,
      isTerminalCancelled: false,
    };
  }
  const normalized = status.trim().toUpperCase() as Sa07SubscriptionStatus;
  if (normalized === "CANCELLED") {
    return {
      canChangePlan: false,
      canRenew: false,
      canEnterGrace: false,
      canSuspend: false,
      canReactivate: false,
      canCancelEndOfCycle: false,
      canCancelImmediate: false,
      canAssignAddon: false,
      isTerminalCancelled: true,
    };
  }
  const allowedTargets = ALLOWED_SUBSCRIPTION_TRANSITIONS[normalized] ?? [];
  return {
    canChangePlan: SUBSCRIPTION_STATUSES_ALLOWING_PLAN_CHANGE.has(normalized),
    canRenew: SUBSCRIPTION_STATUSES_ALLOWING_RENEWAL.has(normalized),
    canEnterGrace: allowedTargets.includes("GRACE_PERIOD"),
    canSuspend: allowedTargets.includes("SUSPENDED"),
    canReactivate: allowedTargets.includes("ACTIVE"),
    canCancelEndOfCycle:
      SUBSCRIPTION_STATUSES_ALLOWING_END_OF_CYCLE_CANCEL.has(normalized) &&
      !cancelAtPeriodEnd,
    canCancelImmediate: allowedTargets.includes("CANCELLED"),
    canAssignAddon: SUBSCRIPTION_STATUSES_ALLOWING_ADDON_ASSIGN.has(normalized),
    isTerminalCancelled: false,
  };
}

// ─── Non-Gateway Payment Provider Policy ─────────────────────────────────────

/**
 * Only offline / administratively reconciled providers are permitted in SA-07.
 * Online gateways (PAYSTACK, FLUTTERWAVE, STRIPE) are strictly deferred and disabled.
 */
export const NON_GATEWAY_PAYMENT_PROVIDERS = [
  "BANK_TRANSFER",
  "MANUAL_RECONCILED",
] as const;
export type NonGatewayPaymentProvider =
  (typeof NON_GATEWAY_PAYMENT_PROVIDERS)[number];

export const ONLINE_GATEWAY_PROVIDERS = [
  "PAYSTACK",
  "FLUTTERWAVE",
  "STRIPE",
] as const;

export function isNonGatewayProvider(
  provider: string | null | undefined
): provider is NonGatewayPaymentProvider {
  if (!provider) return false;
  const upper = provider.trim().toUpperCase();
  return (
    upper === "BANK_TRANSFER" || upper === "MANUAL_RECONCILED"
  );
}

export function isOnlineGatewayProvider(
  provider: string | null | undefined
): boolean {
  if (!provider) return false;
  const upper = provider.trim().toUpperCase();
  return (
    upper === "PAYSTACK" || upper === "FLUTTERWAVE" || upper === "STRIPE"
  );
}

/** Exact mirror of backend `normalizeManualBankReference` (`platform.rules.ts`). */
export function normalizeManualBankReference(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toUpperCase();
}

// ─── Billing Domain Constants ────────────────────────────────────────────────

export const SA07_BILLING_CYCLES = [
  "MONTHLY",
  "QUARTERLY",
  "TERMLY",
  "ANNUAL",
  "CUSTOM",
] as const;
export type Sa07BillingCycle = (typeof SA07_BILLING_CYCLES)[number];

export const SA07_PRORATION_POLICIES = [
  "IMMEDIATE_PRORATED",
  "NEXT_CYCLE",
  "FULL_PERIOD",
] as const;
export type Sa07ProrationPolicy = (typeof SA07_PRORATION_POLICIES)[number];

export const SA07_TAX_MODES = ["EXCLUSIVE", "INCLUSIVE", "EXEMPT"] as const;
export type Sa07TaxMode = (typeof SA07_TAX_MODES)[number];

export const SA07_DISCOUNT_TYPES = ["PERCENTAGE", "FIXED_MINOR"] as const;
export type Sa07DiscountType = (typeof SA07_DISCOUNT_TYPES)[number];

export const SA07_ADJUSTMENT_TYPES = [
  "CREDIT",
  "DEBIT",
  "DISCOUNT",
  "WRITE_OFF",
  "WAIVER",
] as const;
export type Sa07AdjustmentType = (typeof SA07_ADJUSTMENT_TYPES)[number];

export const SA07_REFUND_EVIDENCE_SOURCES = [
  "PROVIDER_DASHBOARD",
  "BANK_STATEMENT",
  "PROVIDER_SUPPORT_CASE",
  "PAYMENT_LEDGER_AUDIT",
] as const;
export type Sa07RefundEvidenceSource =
  (typeof SA07_REFUND_EVIDENCE_SOURCES)[number];

export const SA07_NOTIFICATION_TYPES = [
  "DUNNING_PAYMENT_FAILED",
  "TRIAL_EXPIRED_GRACE_PERIOD",
  "GRACE_PERIOD_EXPIRED_SUSPENDED",
  "SUBSCRIPTION_CANCELLED_END_OF_CYCLE",
] as const;

export const SA07_NOTIFICATION_STATUSES = [
  "PENDING",
  "PROCESSING",
  "SENT",
  "RETRYABLE_FAILED",
  "PERMANENT_FAILED",
  "AMBIGUOUS_OUTCOME",
  "QUARANTINED",
  "CANCELLED",
] as const;

export const REQUEUEABLE_NOTIFICATION_STATUSES: ReadonlySet<string> = new Set([
  "QUARANTINED",
  "AMBIGUOUS_OUTCOME",
  "PERMANENT_FAILED",
]);

export function canRequeueNotificationStatus(
  status: string | null | undefined
): boolean {
  if (!status) return false;
  return REQUEUEABLE_NOTIFICATION_STATUSES.has(status.trim().toUpperCase());
}

// ─── Integer-Safe Percentage / Basis Points Helpers ──────────────────────────

/**
 * Formats integer basis points (e.g. 750 -> "7.50%", 1000 -> "10%", 0 -> "0%")
 * without floating-point rounding drift.
 */
export function formatBasisPointsAsPercent(bps: number): string {
  if (!Number.isSafeInteger(bps) || bps < 0) return "—";
  const whole = Math.floor(bps / 100);
  const rem = bps % 100;
  if (rem === 0) return `${whole}%`;
  return `${whole}.${String(rem).padStart(2, "0")}%`;
}

/**
 * Parses a percentage string with up to 2 decimal places (e.g. "7.5" -> 750 bps)
 * into exact integer basis points [0..10000].
 */
export function parsePercentToBasisPoints(
  rawValue: string
): { ok: true; basisPoints: number } | { ok: false; error: string } {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { ok: false, error: "Percentage value is required." };
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) {
    return {
      ok: false,
      error: "Enter a non-negative percentage with up to 2 decimal places.",
    };
  }
  const [wholePart, fracPart = ""] = trimmed.split(".");
  const combined = BigInt(`${wholePart}${fracPart.padEnd(2, "0")}`);
  if (combined > BigInt(10_000)) {
    return { ok: false, error: "Percentage cannot exceed 100% (10,000 bps)." };
  }
  return { ok: true, basisPoints: Number(combined) };
}

// ─── Positive Monetary Input Validation (Reusing SA-06 Parser) ───────────────

export function parsePositiveMajorToMinorUnits(
  rawValue: string,
  currency: string
): { ok: true; minor: number } | { ok: false; error: string } {
  const parsed = parseMajorToMinorUnits(rawValue, currency);
  if (!parsed.ok) return parsed;
  if (parsed.minor <= 0) {
    return { ok: false, error: "Amount must be greater than zero." };
  }
  return parsed;
}

export function assertSameCurrencyCode(
  left: string | null | undefined,
  right: string | null | undefined
): boolean {
  if (!left || !right) return false;
  return left.trim().toUpperCase() === right.trim().toUpperCase();
}

// ─── Separation-of-Duties Helpers (UI Gating Only — Backend Authoritative) ────

export interface FinancialApprovalUiEligibility {
  allowed: boolean;
  blockedReason: string | null;
}

export function evaluateRefundDecisionUiEligibility(params: {
  status: string;
  provider: string;
  requestedBy: string;
  actorUserId: string | null | undefined;
  canApprove: boolean;
}): FinancialApprovalUiEligibility {
  const { status, provider, requestedBy, actorUserId, canApprove } = params;
  if (!canApprove) {
    return {
      allowed: false,
      blockedReason: "Requires billing.refunds.approve permission.",
    };
  }
  if (status !== "PENDING_APPROVAL") {
    return {
      allowed: false,
      blockedReason: `Refund is already in status ${status}.`,
    };
  }
  if (
    actorUserId &&
    actorUserId.trim().toLowerCase() === requestedBy.trim().toLowerCase()
  ) {
    return {
      allowed: false,
      blockedReason:
        "Separation of duties: requester cannot approve or reject their own refund.",
    };
  }
  if (isOnlineGatewayProvider(provider)) {
    return {
      allowed: false,
      blockedReason:
        "Online gateway refund execution is disabled in SA-07 (no gateway credentials configured). Reject only or wait for gateway enablement phase.",
    };
  }
  return { allowed: true, blockedReason: null };
}

export function evaluateRefundManualResolutionUiEligibility(params: {
  status: string;
  canRequest: boolean;
}): FinancialApprovalUiEligibility {
  if (!params.canRequest) {
    return {
      allowed: false,
      blockedReason: "Requires billing.refunds.manage permission.",
    };
  }
  if (params.status !== "PROCESSING") {
    return {
      allowed: false,
      blockedReason:
        "Manual resolution is available only for refunds stuck in PROCESSING state.",
    };
  }
  return { allowed: true, blockedReason: null };
}

export function evaluateAdjustmentDecisionUiEligibility(params: {
  status: string;
  requestedBy: string;
  actorUserId: string | null | undefined;
  canApprove: boolean;
}): FinancialApprovalUiEligibility {
  if (!params.canApprove) {
    return {
      allowed: false,
      blockedReason: "Requires billing.refunds.approve permission.",
    };
  }
  if (params.status !== "PENDING_APPROVAL") {
    return {
      allowed: false,
      blockedReason: `Adjustment is already in status ${params.status}.`,
    };
  }
  if (
    params.actorUserId &&
    params.actorUserId.trim().toLowerCase() ===
      params.requestedBy.trim().toLowerCase()
  ) {
    return {
      allowed: false,
      blockedReason:
        "Separation of duties: requester cannot approve or reject their own adjustment.",
    };
  }
  return { allowed: true, blockedReason: null };
}

// ─── Idempotency Key Reuse / Draft Fingerprint Helper ────────────────────────

export interface IdempotencyDraftState {
  key: string;
  fingerprint: string;
}

/**
 * Ensures the same Idempotency-Key is reused strictly when retrying the exact
 * same logical financial payload, and rotated whenever the operator edits the
 * logical payload to perform a different operation.
 */
export function resolveLogicalIdempotencyKey(
  current: IdempotencyDraftState | null,
  fingerprint: string,
  prefix = "sa07"
): IdempotencyDraftState {
  if (
    current &&
    current.fingerprint === fingerprint &&
    IDEMPOTENCY_KEY_REGEX.test(current.key)
  ) {
    return current;
  }
  return {
    key: generateIdempotencyKey(prefix),
    fingerprint,
  };
}

// ─── Sanitized Billing Error Mapping ─────────────────────────────────────────

export interface SanitizedBillingMutationError {
  title: string;
  message: string;
  statusCode: number;
  code: string;
  reasonCode: string | null;
  isCsrfError: boolean;
  isAuthExpired: boolean;
  isRefreshRetrySkipped: boolean;
  isPermissionDenied: boolean;
  isSodViolation: boolean;
  isIdempotencyConflict: boolean;
  isConflict: boolean;
  isNotFound: boolean;
  isValidationError: boolean;
  isRateLimited: boolean;
  isServiceUnavailable: boolean;
  isUncertainOutcome: boolean;
  retryAfterSeconds: number | null;
  fieldErrors: Record<string, string[]>;
}

function extractReasonCode(details: unknown): string | null {
  if (!details || typeof details !== "object") return null;
  const rec = details as Record<string, unknown>;
  if (typeof rec.reasonCode === "string" && rec.reasonCode.trim().length > 0) {
    return rec.reasonCode.trim();
  }
  if (typeof rec.reason === "string" && rec.reason.trim().length > 0) {
    return rec.reason.trim();
  }
  return null;
}

export function sanitizeBillingMutationError(
  error: unknown,
  fallbackMessage = "The financial operation could not be completed."
): SanitizedBillingMutationError {
  if (error instanceof PlatformApiError) {
    const reasonCode = extractReasonCode(error.details);
    const isCsrf =
      error.isCsrfError() ||
      (reasonCode !== null && reasonCode.startsWith("CSRF_"));
    const isAuthExpired = error.statusCode === 401;
    const isRefreshRetrySkipped = Boolean(error.retrySkipped);
    const isPermissionDenied = !isCsrf && error.statusCode === 403;
    const upperCode = String(error.code || "").toUpperCase();
    const lowerMsg = error.message.toLowerCase();
    const isSodViolation =
      isPermissionDenied &&
      (lowerMsg.includes("separation of duties") ||
        lowerMsg.includes("dual-approval") ||
        reasonCode === "SELF_APPROVAL_FORBIDDEN" ||
        reasonCode === "SOD_DISALLOWED_ACTOR" ||
        reasonCode === "DUAL_APPROVAL_DUPLICATE_ACTOR");
    const isIdempotencyConflict =
      error.statusCode === 409 &&
      (upperCode.includes("IDEMPOTENCY") ||
        lowerMsg.includes("idempotency-key") ||
        lowerMsg.includes("idempotency"));
    const isConflict = error.statusCode === 409;
    const isNotFound = error.statusCode === 404;
    const isValidationError =
      error.statusCode === 400 || error.statusCode === 422;
    const isRateLimited = error.statusCode === 429;
    const isServiceUnavailable = error.statusCode === 503;
    const isProtectionUnavailable =
      isServiceUnavailable && reasonCode === "RATE_LIMITER_UNAVAILABLE";
    const isUncertainOutcome =
      !isProtectionUnavailable &&
      (isRefreshRetrySkipped ||
        error.code === "NETWORK_ERROR" ||
        error.code === "REQUEST_TIMEOUT" ||
        error.code === "TIMEOUT" ||
        error.statusCode === 0 ||
        error.statusCode === 408 ||
        error.statusCode >= 500);

    let title = "Financial Operation Rejected";
    if (isCsrf) {
      title = "Security Token Expired or Missing";
    } else if (isRefreshRetrySkipped) {
      title = "Session Refreshed — Action Not Replayed";
    } else if (isAuthExpired) {
      title = "Authentication Required";
    } else if (isSodViolation) {
      title = "Separation-of-Duties Denial";
    } else if (isPermissionDenied) {
      title = "Permission Denied";
    } else if (isIdempotencyConflict) {
      title = "Idempotency Conflict";
    } else if (isConflict) {
      title = "Conflict With Authoritative Server State";
    } else if (isNotFound) {
      title = "Record Not Found";
    } else if (isRateLimited) {
      title = "Rate Limit Reached";
    } else if (isProtectionUnavailable) {
      title = "Backend Protection Unavailable";
    } else if (isValidationError) {
      title = "Validation / Business Rule Failed";
    } else if (isUncertainOutcome) {
      title = "Outcome Uncertain — Verify Before Retrying";
    }

    const message = isCsrf
      ? "CSRF security verification failed. Refresh the page to obtain a fresh security token before submitting again. No automatic replay occurred."
      : isRefreshRetrySkipped
      ? "Your session was refreshed automatically, so this financial write was intentionally NOT replayed. Review server state, then retry manually if needed."
      : scrubCatalogErrorText(error.message, fallbackMessage);

    return {
      title,
      message,
      statusCode: error.statusCode,
      code: error.code,
      reasonCode,
      isCsrfError: isCsrf,
      isAuthExpired,
      isRefreshRetrySkipped,
      isPermissionDenied,
      isSodViolation,
      isIdempotencyConflict,
      isConflict,
      isNotFound,
      isValidationError,
      isRateLimited,
      isServiceUnavailable,
      isUncertainOutcome,
      retryAfterSeconds:
        typeof error.retryAfterSeconds === "number" &&
        Number.isFinite(error.retryAfterSeconds) &&
        error.retryAfterSeconds > 0
          ? Math.ceil(error.retryAfterSeconds)
          : null,
      fieldErrors: error.errors ?? {},
    };
  }

  return {
    title: "Unexpected Error",
    message: scrubCatalogErrorText(
      error instanceof Error ? error.message : String(error),
      fallbackMessage
    ),
    statusCode: 0,
    code: "UNKNOWN_ERROR",
    reasonCode: null,
    isCsrfError: false,
    isAuthExpired: false,
    isRefreshRetrySkipped: false,
    isPermissionDenied: false,
    isSodViolation: false,
    isIdempotencyConflict: false,
    isConflict: false,
    isNotFound: false,
    isValidationError: false,
    isRateLimited: false,
    isServiceUnavailable: false,
    isUncertainOutcome: true,
    retryAfterSeconds: null,
    fieldErrors: {},
  };
}
