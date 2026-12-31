/**
 * Phase SA-06: Pure Domain Helpers for Plans, Modules, Features,
 * Entitlements & Dual-Approval Governance.
 *
 * Mirrors verified backend rules strictly for client-side UX & validation.
 * The backend remains authoritative for authorization, plan transitions,
 * dependency checks, currency locks, and dual-approval separation of duties.
 */

import { PlatformApiError } from "@/lib/api/dataSource";

// ─── Canonical Plan Metadata & Lifecycle Transitions ─────────────────────────

export const PLATFORM_PLAN_STATUSES = [
  "DRAFT",
  "ACTIVE",
  "RETIRED",
  "ARCHIVED",
] as const;
export type PlatformPlanStatus = (typeof PLATFORM_PLAN_STATUSES)[number];

export const PLATFORM_PRORATION_POLICIES = [
  "IMMEDIATE_PRORATED",
  "NEXT_CYCLE",
  "FULL_PERIOD",
] as const;
export type PlatformProrationPolicy = (typeof PLATFORM_PRORATION_POLICIES)[number];

export const PLATFORM_ADDON_PRICING_MODELS = [
  "FLAT",
  "PER_STUDENT",
  "PER_CAMPUS",
  "PER_STAFF",
  "PER_GB",
  "TIERED",
] as const;
export type PlatformAddonPricingModel = (typeof PLATFORM_ADDON_PRICING_MODELS)[number];

export const PLATFORM_BILLING_CYCLES = [
  "MONTHLY",
  "QUARTERLY",
  "TERMLY",
  "ANNUAL",
  "CUSTOM",
] as const;
export type PlatformBillingCycle = (typeof PLATFORM_BILLING_CYCLES)[number];

export const PLATFORM_FEATURE_STATUSES = [
  "ACTIVE",
  "BETA",
  "DEPRECATED",
  "INACTIVE",
] as const;
export type PlatformFeatureStatus = (typeof PLATFORM_FEATURE_STATUSES)[number];

export const PLATFORM_APPROVAL_STATUSES = [
  "PENDING",
  "IN_REVIEW",
  "INFO_REQUESTED",
  "APPROVED",
  "REJECTED",
  "ESCALATED",
  "EXPIRED",
  "CANCELLED",
] as const;
export type PlatformApprovalStatus = (typeof PLATFORM_APPROVAL_STATUSES)[number];

export const PLATFORM_APPROVAL_EXECUTION_STATUSES = [
  "NOT_EXECUTED",
  "PENDING_EXECUTION",
  "EXECUTED",
  "FAILED_RETRYABLE",
  "FAILED",
  "WORKFLOW_ONLY",
] as const;
export type PlatformApprovalExecutionStatus =
  (typeof PLATFORM_APPROVAL_EXECUTION_STATUSES)[number];

export const PLATFORM_APPROVAL_ACTIONS = [
  "APPROVE",
  "REJECT",
  "REQUEST_INFO",
  "PROVIDE_INFO",
  "ESCALATE",
  "DELEGATE",
  "CANCEL",
] as const;
export type PlatformApprovalAction = (typeof PLATFORM_APPROVAL_ACTIONS)[number];

/** Canonical plan identifiers preserved from backend Migrations 0081 & 0147. */
export const CANONICAL_PLATFORM_PLAN_IDS = [
  "plan_starter",
  "plan_standard",
  "plan_pro",
  "plan_enterprise",
  "plan_uk_growth",
  "plan_custom",
] as const;

export const DEPRECATED_PLATFORM_PLAN_ALIASES: Readonly<Record<string, string>> = {
  plan_growth: "plan_standard",
  plan_custom_pilot: "plan_custom",
};

/** Exact mirror of backend `ALLOWED_PLAN_TRANSITIONS` (`platform.rules.ts:499-507`). */
export const ALLOWED_PLAN_TRANSITIONS: Readonly<
  Record<PlatformPlanStatus, readonly PlatformPlanStatus[]>
> = {
  DRAFT: ["ACTIVE", "ARCHIVED"],
  ACTIVE: ["RETIRED", "ARCHIVED"],
  RETIRED: ["ACTIVE", "ARCHIVED"],
  ARCHIVED: [],
};

export function getAllowedNextPlanStatuses(
  currentStatus: PlatformPlanStatus
): readonly PlatformPlanStatus[] {
  return [currentStatus, ...(ALLOWED_PLAN_TRANSITIONS[currentStatus] ?? [])];
}

export function isValidPlanStatusTransition(
  from: PlatformPlanStatus,
  to: PlatformPlanStatus
): boolean {
  if (from === to) return true;
  return (ALLOWED_PLAN_TRANSITIONS[from] ?? []).includes(to);
}

export function isDeprecatedPlanAliasId(planId: string): boolean {
  return Object.prototype.hasOwnProperty.call(
    DEPRECATED_PLATFORM_PLAN_ALIASES,
    planId.trim().toLowerCase()
  );
}

export function isCanonicalPlanId(planId: string): boolean {
  return (CANONICAL_PLATFORM_PLAN_IDS as readonly string[]).includes(
    planId.trim().toLowerCase()
  );
}

// ─── Currency Minor/Major Unit Helpers (Integer-Safe) ────────────────────────

const ZERO_DECIMAL_CURRENCIES = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "JPY",
  "KMF",
  "KRW",
  "MGA",
  "PYG",
  "RWF",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);

const THREE_DECIMAL_CURRENCIES = new Set([
  "BHD",
  "IQD",
  "JOD",
  "KWD",
  "LYD",
  "OMR",
  "TND",
]);

export function getCurrencyDecimals(currency: string): number {
  const code = currency.trim().toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 0;
  if (THREE_DECIMAL_CURRENCIES.has(code)) return 3;
  return 2;
}

/**
 * Parses a decimal major-unit string (e.g. "399.50") into an exact safe integer
 * in minor units without floating-point rounding drift.
 */
export function parseMajorToMinorUnits(
  rawValue: string,
  currency: string
): { ok: true; minor: number } | { ok: false; error: string } {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { ok: false, error: "Amount is required." };
  }
  const decimals = getCurrencyDecimals(currency);
  const pattern =
    decimals === 0 ? /^\d+$/ : new RegExp(`^\\d+(?:\\.\\d{1,${decimals}})?$`);
  if (!pattern.test(trimmed)) {
    return {
      ok: false,
      error:
        decimals === 0
          ? `Enter a whole number for ${currency.toUpperCase()}.`
          : `Enter a non-negative amount with up to ${decimals} decimal place(s).`,
    };
  }
  const [wholePart, fracPart = ""] = trimmed.split(".");
  const paddedFrac = fracPart.padEnd(decimals, "0");
  const combined = `${wholePart}${paddedFrac}`;
  const asBigInt = BigInt(combined);
  if (asBigInt > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, error: "Amount exceeds the safe integer ceiling." };
  }
  return { ok: true, minor: Number(asBigInt) };
}

export function formatMinorToMajorInput(minor: number, currency: string): string {
  if (!Number.isSafeInteger(minor) || minor < 0) return "0";
  const decimals = getCurrencyDecimals(currency);
  if (decimals === 0) return String(minor);
  const factor = 10 ** decimals;
  const whole = Math.floor(minor / factor);
  const frac = String(minor % factor).padStart(decimals, "0");
  return `${whole}.${frac}`;
}

export function generateCatalogIdempotencyKey(prefix = "sa06"): string {
  const raw =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${performance.now().toString(36).replace(".", "")}`;
  return `${prefix}-${raw}`.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 96);
}

// ─── Feature Override Dual-Approval State & Action Eligibility ───────────────

export const FEATURE_OVERRIDE_OVERSIGHT_ROLES = [
  "platform_owner",
  "super_admin",
] as const;

export const MAX_APPROVAL_EXECUTION_ATTEMPTS = 5;

const FINALIZED_APPROVAL_STATUSES = new Set<string>([
  "APPROVED",
  "REJECTED",
  "CANCELLED",
  "EXPIRED",
]);

export interface FeatureOverrideApprovalSnapshot {
  id: string;
  category: string;
  status: string;
  requestedBy: string;
  requiresDualApproval: boolean;
  requiredApprovalsCount: number;
  approvalsCount: number;
  oversightSatisfied: boolean;
  delegatedTo: string | null;
  escalatedTo: string | null;
  expiresAt: string | null;
  executionStatus: string;
  executionAttempts: number;
  executionNextAttemptAt: string | null;
}

export interface FeatureOverrideDecisionSnapshot {
  actorId: string;
  action: string;
}

export interface FeatureOverrideEligibility {
  isFinalized: boolean;
  isExpired: boolean;
  isRequester: boolean;
  hasAlreadyApproved: boolean;
  canApprove: boolean;
  approveBlockedReason: string | null;
  canReject: boolean;
  rejectBlockedReason: string | null;
  canCancel: boolean;
  cancelBlockedReason: string | null;
  canRequestInfo: boolean;
  canProvideInfo: boolean;
  canRetryExecution: boolean;
  retryBlockedReason: string | null;
  remainingApprovalsNeeded: number;
  needsOversightRole: boolean;
  effectiveDisplayState:
    | "REQUESTED"
    | "IN_REVIEW"
    | "INFO_REQUESTED"
    | "ESCALATED"
    | "APPROVED_PENDING_EXECUTION"
    | "ACTIVE_EXECUTED"
    | "EXECUTION_FAILED_RETRYABLE"
    | "EXECUTION_FAILED"
    | "REJECTED"
    | "CANCELLED"
    | "EXPIRED";
}

export function evaluateFeatureOverrideUiEligibility(params: {
  approval: FeatureOverrideApprovalSnapshot;
  decisions?: readonly FeatureOverrideDecisionSnapshot[];
  actorUserId: string | null | undefined;
  canDecidePermission: boolean;
  nowMs?: number;
}): FeatureOverrideEligibility {
  const { approval, decisions = [], actorUserId, canDecidePermission } = params;
  const nowMs = params.nowMs ?? Date.now();
  const normalizedActor = actorUserId?.trim().toLowerCase() ?? "";
  const normalizedRequester = approval.requestedBy.trim().toLowerCase();
  const isRequester = Boolean(normalizedActor && normalizedActor === normalizedRequester);

  const expiresMs = approval.expiresAt ? Date.parse(approval.expiresAt) : NaN;
  const isExpiredByClock = Number.isFinite(expiresMs) && expiresMs <= nowMs;
  const isExpired = approval.status === "EXPIRED" || (isExpiredByClock && !FINALIZED_APPROVAL_STATUSES.has(approval.status));
  const isFinalized = FINALIZED_APPROVAL_STATUSES.has(approval.status) || isExpired;

  const hasAlreadyApproved = Boolean(
    normalizedActor &&
      decisions.some(
        (d) => d.action === "APPROVE" && d.actorId.trim().toLowerCase() === normalizedActor
      )
  );

  const requiredCount = Math.max(
    approval.category === "FEATURE_OVERRIDE" ? 2 : 1,
    approval.requiredApprovalsCount || 1
  );
  const remainingApprovalsNeeded = Math.max(0, requiredCount - approval.approvalsCount);
  const needsOversightRole =
    approval.category === "FEATURE_OVERRIDE" && !approval.oversightSatisfied;

  let effectiveDisplayState: FeatureOverrideEligibility["effectiveDisplayState"];
  if (isExpired) {
    effectiveDisplayState = "EXPIRED";
  } else if (approval.status === "REJECTED") {
    effectiveDisplayState = "REJECTED";
  } else if (approval.status === "CANCELLED") {
    effectiveDisplayState = "CANCELLED";
  } else if (approval.status === "APPROVED") {
    if (approval.executionStatus === "EXECUTED") {
      effectiveDisplayState = "ACTIVE_EXECUTED";
    } else if (approval.executionStatus === "FAILED_RETRYABLE") {
      effectiveDisplayState = "EXECUTION_FAILED_RETRYABLE";
    } else if (approval.executionStatus === "FAILED") {
      effectiveDisplayState = "EXECUTION_FAILED";
    } else {
      effectiveDisplayState = "APPROVED_PENDING_EXECUTION";
    }
  } else if (approval.status === "INFO_REQUESTED") {
    effectiveDisplayState = "INFO_REQUESTED";
  } else if (approval.status === "ESCALATED") {
    effectiveDisplayState = "ESCALATED";
  } else if (approval.status === "IN_REVIEW") {
    effectiveDisplayState = "IN_REVIEW";
  } else {
    effectiveDisplayState = "REQUESTED";
  }

  let approveBlockedReason: string | null = null;
  if (!canDecidePermission) {
    approveBlockedReason = "Requires operations.approvals.manage permission.";
  } else if (isExpired) {
    approveBlockedReason = "Request has expired and cannot be approved.";
  } else if (isFinalized) {
    approveBlockedReason = `Request is already finalized (${approval.status}).`;
  } else if (approval.status === "INFO_REQUESTED") {
    approveBlockedReason = "Awaiting requested information before approval.";
  } else if (isRequester) {
    approveBlockedReason = "Separation of duties: requester cannot approve their own request.";
  } else if (hasAlreadyApproved) {
    approveBlockedReason = "You have already recorded an approval; a second distinct approver is required.";
  } else if (
    approval.delegatedTo &&
    approval.delegatedTo.trim().toLowerCase() !== normalizedActor
  ) {
    approveBlockedReason = "This approval slot is delegated to another operator.";
  } else if (
    approval.escalatedTo &&
    approval.escalatedTo.trim().toLowerCase() !== normalizedActor
  ) {
    approveBlockedReason = "This escalated request awaits the designated oversight operator.";
  }

  let rejectBlockedReason: string | null = null;
  if (!canDecidePermission) {
    rejectBlockedReason = "Requires operations.approvals.manage permission.";
  } else if (isExpired) {
    rejectBlockedReason = "Request has expired.";
  } else if (isFinalized) {
    rejectBlockedReason = `Request is already finalized (${approval.status}).`;
  } else if (isRequester) {
    rejectBlockedReason = "Requesters cannot reject their own request; use Cancel instead.";
  }

  let cancelBlockedReason: string | null = null;
  if (!canDecidePermission) {
    cancelBlockedReason = "Requires operations.approvals.manage permission.";
  } else if (isExpired) {
    cancelBlockedReason = "Request has expired.";
  } else if (isFinalized) {
    cancelBlockedReason = `Request is already finalized (${approval.status}).`;
  } else if (!isRequester) {
    cancelBlockedReason = "Only the original requester may cancel this approval request.";
  }

  let retryBlockedReason: string | null = null;
  if (!canDecidePermission) {
    retryBlockedReason = "Requires operations.approvals.manage permission.";
  } else if (approval.category !== "FEATURE_OVERRIDE") {
    retryBlockedReason = "Only FEATURE_OVERRIDE approvals support execution retry.";
  } else if (approval.status !== "APPROVED") {
    retryBlockedReason = "Approval must be APPROVED before retrying execution.";
  } else if (approval.executionStatus === "EXECUTED") {
    retryBlockedReason = "Override has already been executed.";
  } else if (isExpiredByClock) {
    retryBlockedReason = "Approval expired; reapproval is required before execution.";
  } else if (approval.executionStatus === "FAILED") {
    retryBlockedReason = "Terminal execution failure; remediation and a new approval request are required.";
  } else if (
    approval.executionStatus !== "PENDING_EXECUTION" &&
    approval.executionStatus !== "FAILED_RETRYABLE"
  ) {
    retryBlockedReason = `Execution state ${approval.executionStatus} is not retryable.`;
  } else if (approval.executionAttempts >= MAX_APPROVAL_EXECUTION_ATTEMPTS) {
    retryBlockedReason = `Maximum execution attempts (${MAX_APPROVAL_EXECUTION_ATTEMPTS}) exhausted.`;
  } else if (
    approval.executionNextAttemptAt &&
    Date.parse(approval.executionNextAttemptAt) > nowMs
  ) {
    retryBlockedReason = `Retry backoff active until ${approval.executionNextAttemptAt}.`;
  }

  const canRequestInfo =
    canDecidePermission && !isFinalized && approval.status !== "INFO_REQUESTED";
  const canProvideInfo =
    canDecidePermission && !isFinalized && approval.status === "INFO_REQUESTED";

  return {
    isFinalized,
    isExpired,
    isRequester,
    hasAlreadyApproved,
    canApprove: approveBlockedReason === null,
    approveBlockedReason,
    canReject: rejectBlockedReason === null,
    rejectBlockedReason,
    canCancel: cancelBlockedReason === null,
    cancelBlockedReason,
    canRequestInfo,
    canProvideInfo,
    canRetryExecution: retryBlockedReason === null,
    retryBlockedReason,
    remainingApprovalsNeeded,
    needsOversightRole,
    effectiveDisplayState,
  };
}

// ─── Sanitized Error Handling ────────────────────────────────────────────────

export interface SanitizedCatalogError {
  title: string;
  message: string;
  statusCode: number;
  code: string;
  reasonCode: string | null;
  isCsrfError: boolean;
  isAuthExpired: boolean;
  isPermissionDenied: boolean;
  isConflict: boolean;
  isNotFound: boolean;
  isValidationError: boolean;
  isRateLimited: boolean;
  isUncertainOutcome: boolean;
  retryAfterSeconds: number | null;
}

const SECRET_SCRUB_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, "[REDACTED_DATABASE_URL]"],
  [/redis(?:s)?:\/\/[^\s"'<>]+/gi, "[REDACTED_REDIS_URL]"],
  [/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]"],
  [/sms_platform_(?:csrf|access|refresh)[^\s"'<>]*/gi, "[REDACTED_COOKIE]"],
  [/X-CSRF-Token\s*[:=]\s*[^\s"'<>]+/gi, "X-CSRF-Token=[REDACTED]"],
  [/\b(?:SELECT|INSERT|UPDATE|DELETE|ALTER|DROP)\s+[\s\S]{10,}/i, "[REDACTED_SQL_QUERY]"],
  [/\$argon2[a-z0-9$,.=+/-]+/gi, "[REDACTED_HASH]"],
];

export function scrubCatalogErrorText(
  raw: string | null | undefined,
  fallback = "The requested catalogue operation could not be completed."
): string {
  if (!raw || typeof raw !== "string") return fallback;
  let cleaned = raw.trim();
  if (!cleaned) return fallback;
  if (/\n\s+at\s+\S+\s*\(/.test(cleaned)) {
    return fallback;
  }
  for (const [pattern, replacement] of SECRET_SCRUB_PATTERNS) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  return cleaned.length > 420 ? `${cleaned.slice(0, 417)}...` : cleaned;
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

function extractRetryAfterSeconds(error: PlatformApiError): number | null {
  if (
    typeof error.retryAfterSeconds === "number" &&
    Number.isFinite(error.retryAfterSeconds) &&
    error.retryAfterSeconds > 0
  ) {
    return Math.ceil(error.retryAfterSeconds);
  }
  if (error.details && typeof error.details === "object") {
    const raw = (error.details as Record<string, unknown>).retryAfterSeconds;
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
      return Math.ceil(raw);
    }
  }
  return null;
}

export function sanitizeCatalogError(
  error: unknown,
  fallbackMessage = "The requested catalogue operation could not be completed."
): SanitizedCatalogError {
  if (error instanceof PlatformApiError) {
    const reasonCode = extractReasonCode(error.details);
    const isCsrf =
      error.isCsrfError() ||
      (reasonCode !== null && reasonCode.startsWith("CSRF_"));
    const isAuthExpired = error.statusCode === 401;
    const isPermissionDenied = !isCsrf && error.statusCode === 403;
    const isConflict = error.statusCode === 409;
    const isNotFound = error.statusCode === 404;
    const isValidationError =
      error.statusCode === 400 || error.statusCode === 422;
    const isRateLimited = error.statusCode === 429;
    const isUncertainOutcome =
      error.code === "NETWORK_ERROR" ||
      error.code === "TIMEOUT" ||
      error.statusCode === 0 ||
      error.statusCode >= 500;

    let title = "Request Rejected";
    if (isCsrf) {
      title = "Security Token Expired or Missing";
    } else if (isAuthExpired) {
      title = "Session Expired";
    } else if (isPermissionDenied) {
      if (reasonCode === "APPROVAL_BYPASS_FORBIDDEN") {
        title = "Approval Bypass Blocked";
      } else if (
        reasonCode === "SOD_VIOLATION" ||
        reasonCode === "SELF_REJECT_FORBIDDEN" ||
        reasonCode === "REQUESTER_DELEGATE_FORBIDDEN" ||
        reasonCode === "SELF_DELEGATE_FORBIDDEN"
      ) {
        title = "Separation-of-Duties Denial";
      } else {
        title = "Permission Denied";
      }
    } else if (isConflict) {
      if (reasonCode === "REAPPROVAL_REQUIRED") {
        title = "Reapproval Required";
      } else if (reasonCode === "APPROVAL_EXPIRED") {
        title = "Approval Expired";
      } else {
        title = "Conflict With Server State";
      }
    } else if (isNotFound) {
      title = "Resource Not Found";
    } else if (isRateLimited) {
      title = "Rate Limit Reached";
    } else if (isValidationError) {
      title = "Validation Failed";
    } else if (isUncertainOutcome) {
      title = "Outcome Uncertain — Refresh Required";
    }

    return {
      title,
      message: isCsrf
        ? "CSRF security verification failed. Refresh the page to obtain a fresh security token before retrying."
        : scrubCatalogErrorText(error.message, fallbackMessage),
      statusCode: error.statusCode,
      code: error.code,
      reasonCode,
      isCsrfError: isCsrf,
      isAuthExpired,
      isPermissionDenied,
      isConflict,
      isNotFound,
      isValidationError,
      isRateLimited,
      isUncertainOutcome,
      retryAfterSeconds: extractRetryAfterSeconds(error),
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
    isPermissionDenied: false,
    isConflict: false,
    isNotFound: false,
    isValidationError: false,
    isRateLimited: false,
    isUncertainOutcome: true,
    retryAfterSeconds: null,
  };
}

export function scrubMetadataForDisplay(
  raw: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return {};
  const redactedKey =
    /(secret|token|password|credential|hash|apikey|api_key|privatekey|private_key|authorization|cookie|dsn|database_url|redis_url)/i;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (redactedKey.test(key)) {
      out[key] = "[REDACTED]";
      continue;
    }
    if (typeof val === "string") {
      out[key] = scrubCatalogErrorText(val, "[REDACTED]");
    } else if (
      typeof val === "number" ||
      typeof val === "boolean" ||
      val === null
    ) {
      out[key] = val;
    } else if (Array.isArray(val)) {
      out[key] = val.slice(0, 50).map((item) => {
        if (typeof item === "string") return scrubCatalogErrorText(item, "[REDACTED]");
        if (typeof item === "number" || typeof item === "boolean" || item === null) {
          return item;
        }
        return "[OBJECT]";
      });
    } else if (typeof val === "object") {
      out[key] = scrubMetadataForDisplay(val as Record<string, unknown>);
    }
  }
  return out;
}

export function validatePlanIdInput(raw: string): string | null {
  const value = raw.trim();
  if (value.length < 3 || value.length > 80) {
    return "Plan ID must be between 3 and 80 characters.";
  }
  if (!/^[a-z0-9_]+$/.test(value)) {
    return "Plan ID must contain only lowercase letters, numbers, and underscores.";
  }
  return null;
}

export function validateFeatureIdInput(raw: string): string | null {
  const value = raw.trim();
  if (value.length < 3 || value.length > 80) {
    return "Feature ID must be between 3 and 80 characters.";
  }
  if (!/^[a-z0-9_]+$/.test(value)) {
    return "Feature ID must contain only lowercase letters, numbers, and underscores.";
  }
  return null;
}

export function formatEnumTitle(raw: string | null | undefined): string {
  if (!raw) return "—";
  return raw
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}
