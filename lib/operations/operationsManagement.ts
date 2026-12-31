/**
 * Phase SA-08: Pure Domain Helpers for Central Approvals, Operational
 * Exceptions & Operations Queue Workflows.
 *
 * Reuses existing verified constants/helpers from SA-06 (`catalogManagement.ts`)
 * and Phase 87V (`billingContracts.ts`) with zero duplication. The backend remains
 * the single authoritative boundary for RBAC, rank, oversight, SoD, and transitions.
 */

import {
  FEATURE_OVERRIDE_OVERSIGHT_ROLES,
  MAX_APPROVAL_EXECUTION_ATTEMPTS,
  PLATFORM_APPROVAL_ACTIONS,
  PLATFORM_APPROVAL_EXECUTION_STATUSES,
  PLATFORM_APPROVAL_STATUSES,
  evaluateFeatureOverrideUiEligibility,
  scrubCatalogErrorText,
  scrubMetadataForDisplay,
  type FeatureOverrideApprovalSnapshot,
  type FeatureOverrideDecisionSnapshot,
  type PlatformApprovalAction,
  type PlatformApprovalExecutionStatus,
  type PlatformApprovalStatus,
} from "@/lib/catalog/catalogManagement";
import {
  BILLING_EXCEPTION_SEVERITIES,
  BILLING_EXCEPTION_SORT_FIELDS,
  BILLING_EXCEPTION_STATUSES,
  BILLING_PAYMENT_SEARCH_REGEX,
  BILLING_SEARCH_REGEX,
  BILLING_SOURCE_RESOURCE_TYPE_REGEX,
  BILLING_UPPER_CODE_REGEX,
} from "@/lib/api/billingContracts";
import { PlatformApiError } from "@/lib/api/dataSource";
import { generateIdempotencyKey } from "@/lib/api/platformApiClient";

export {
  FEATURE_OVERRIDE_OVERSIGHT_ROLES,
  MAX_APPROVAL_EXECUTION_ATTEMPTS,
  PLATFORM_APPROVAL_ACTIONS,
  PLATFORM_APPROVAL_EXECUTION_STATUSES,
  PLATFORM_APPROVAL_STATUSES,
  type PlatformApprovalAction,
  type PlatformApprovalExecutionStatus,
  type PlatformApprovalStatus,
};

// ─── Canonical Backend Enums & Governance Sets ───────────────────────────────

export const OPERATIONS_PERMISSIONS = {
  approvalsRead: "operations.approvals.read",
  approvalsManage: "operations.approvals.manage",
  tasksManage: "operations.tasks.manage",
  exceptionsRead: "operations.exceptions.read",
  exceptionsManage: "operations.exceptions.manage",
  organizationsRead: "organizations.read",
  iamUsersRead: "iam.users.read",
  systemOperationsRead: "system.operations.read",
} as const;

export const PLATFORM_APPROVAL_CATEGORIES = [
  "TENANT_REGISTRATION",
  "TENANT_ACTIVATION",
  "SUBSCRIPTION_CHANGE",
  "BILLING_ADJUSTMENT",
  "REFUND",
  "FEATURE_OVERRIDE",
  "TENANT_SUSPENSION",
  "TENANT_REACTIVATION",
  "TENANT_CANCELLATION",
  "TENANT_CLOSURE",
  "SUPPORT_ACCESS",
  "BREAK_GLASS_ACCESS",
  "EXCEPTIONAL_OPERATION",
] as const;
export type PlatformApprovalCategory =
  (typeof PLATFORM_APPROVAL_CATEGORIES)[number];

/** Categories owned exclusively by SA-07 canonical billing endpoints. */
export const GENERIC_APPROVAL_DEDICATED_BILLING_CATEGORIES: ReadonlySet<string> =
  new Set<string>(["REFUND", "BILLING_ADJUSTMENT", "SUBSCRIPTION_CHANGE"]);

/** Categories accepted by `POST /api/platform/v1/approvals` and `/decide`. */
export const GENERIC_APPROVAL_SUBMITTABLE_CATEGORIES = [
  "TENANT_REGISTRATION",
  "TENANT_ACTIVATION",
  "TENANT_SUSPENSION",
  "TENANT_REACTIVATION",
  "TENANT_CANCELLATION",
  "TENANT_CLOSURE",
  "FEATURE_OVERRIDE",
  "SUPPORT_ACCESS",
  "BREAK_GLASS_ACCESS",
  "EXCEPTIONAL_OPERATION",
] as const;
export type GenericApprovalSubmittableCategory =
  (typeof GENERIC_APPROVAL_SUBMITTABLE_CATEGORIES)[number];

export const DUAL_APPROVAL_REQUIRED_CATEGORIES: ReadonlySet<string> =
  new Set<string>([
    "REFUND",
    "TENANT_CLOSURE",
    "BREAK_GLASS_ACCESS",
    "FEATURE_OVERRIDE",
  ]);

export const TENANT_SCOPED_APPROVAL_CATEGORIES: ReadonlySet<string> =
  new Set<string>([
    "FEATURE_OVERRIDE",
    "TENANT_REGISTRATION",
    "TENANT_ACTIVATION",
    "TENANT_SUSPENSION",
    "TENANT_REACTIVATION",
    "TENANT_CANCELLATION",
    "TENANT_CLOSURE",
    "SUPPORT_ACCESS",
  ]);

export const AUTO_EXECUTED_APPROVAL_CATEGORIES: ReadonlySet<string> =
  new Set<string>(["FEATURE_OVERRIDE"]);

export const FINALIZED_APPROVAL_STATUSES: ReadonlySet<string> =
  new Set<string>(["APPROVED", "REJECTED", "CANCELLED", "EXPIRED"]);

export const OPEN_APPROVAL_STATUS_SET: ReadonlySet<string> = new Set<string>([
  "PENDING",
  "IN_REVIEW",
  "INFO_REQUESTED",
  "ESCALATED",
]);

export const PLATFORM_EXCEPTION_SEVERITIES = BILLING_EXCEPTION_SEVERITIES;
export type PlatformExceptionSeverity =
  (typeof PLATFORM_EXCEPTION_SEVERITIES)[number];

export const PLATFORM_EXCEPTION_STATUSES = BILLING_EXCEPTION_STATUSES;
export type PlatformExceptionStatus =
  (typeof PLATFORM_EXCEPTION_STATUSES)[number];

export const PLATFORM_EXCEPTION_SORT_FIELDS = BILLING_EXCEPTION_SORT_FIELDS;
export type PlatformExceptionSortField =
  (typeof PLATFORM_EXCEPTION_SORT_FIELDS)[number];

export const OPEN_EXCEPTION_STATUS_SET: ReadonlySet<string> = new Set<string>([
  "OPEN",
  "TRIAGED",
  "IN_PROGRESS",
  "ESCALATED",
]);

/** Categories observed across backend repositories for quick filter presets. */
export const KNOWN_EXCEPTION_CATEGORY_PRESETS = [
  "PROVISIONING",
  "BILLING_ANOMALY",
  "SAAS_BILLING_DUNNING",
  "SECURITY",
  "TENANT_LIFECYCLE",
  "OPERATIONS",
] as const;

/** Status changes requiring a minimum 5-character governance rationale in the UI. */
export const EXCEPTION_NOTE_REQUIRED_STATUSES: ReadonlySet<string> =
  new Set<string>(["ESCALATED", "RESOLVED", "DISMISSED"]);

export function isGenericApprovalDedicatedBillingCategory(
  category: string
): boolean {
  return GENERIC_APPROVAL_DEDICATED_BILLING_CATEGORIES.has(
    category.trim().toUpperCase()
  );
}

export function isExceptionOpenStatus(status: string): boolean {
  return OPEN_EXCEPTION_STATUS_SET.has(status.trim().toUpperCase());
}

export function getApprovalCategoryRouteHint(
  category: string
): { href: string; label: string; dedicatedNote: string } | null {
  switch (category.trim().toUpperCase()) {
    case "REFUND":
      return {
        href: "/subscriptions/refunds",
        label: "Open Refunds Workspace",
        dedicatedNote:
          "REFUND approvals are managed exclusively in SA-07 Billing Refunds (dual approval with mandatory credit note).",
      };
    case "BILLING_ADJUSTMENT":
      return {
        href: "/subscriptions/adjustments",
        label: "Open Adjustments Workspace",
        dedicatedNote:
          "BILLING_ADJUSTMENT approvals are managed exclusively in SA-07 Billing Adjustments.",
      };
    case "SUBSCRIPTION_CHANGE":
      return {
        href: "/subscriptions",
        label: "Open Subscriptions Hub",
        dedicatedNote:
          "SUBSCRIPTION_CHANGE workflows are managed in SA-07 Subscriptions.",
      };
    case "FEATURE_OVERRIDE":
      return {
        href: "/features",
        label: "Open Feature Entitlements",
        dedicatedNote:
          "FEATURE_OVERRIDE approvals auto-execute upon dual approval with platform_owner/super_admin oversight.",
      };
    case "BREAK_GLASS_ACCESS":
      return {
        href: "/platform-users",
        label: "Open Platform IAM Break-Glass",
        dedicatedNote:
          "Generic BREAK_GLASS_ACCESS approvals are WORKFLOW_ONLY audit records (no automatic privilege elevation — see TD-SA05-003).",
      };
    case "TENANT_REGISTRATION":
    case "TENANT_ACTIVATION":
    case "TENANT_SUSPENSION":
    case "TENANT_REACTIVATION":
    case "TENANT_CANCELLATION":
    case "TENANT_CLOSURE":
      return null;
    default:
      return null;
  }
}

// ─── Unified Approval Action Eligibility (All Generic Categories) ────────────

export interface GenericApprovalEligibility {
  isDedicatedBillingCategory: boolean;
  isFeatureOverride: boolean;
  isWorkflowOnly: boolean;
  isFinalized: boolean;
  isExpired: boolean;
  isRequester: boolean;
  hasAlreadyApproved: boolean;
  requiresDualApproval: boolean;
  requiredApprovalsCount: number;
  remainingApprovalsNeeded: number;
  needsOversightRole: boolean;
  canApprove: boolean;
  approveBlockedReason: string | null;
  canReject: boolean;
  rejectBlockedReason: string | null;
  canCancel: boolean;
  cancelBlockedReason: string | null;
  canRequestInfo: boolean;
  requestInfoBlockedReason: string | null;
  canProvideInfo: boolean;
  provideInfoBlockedReason: string | null;
  canDelegate: boolean;
  delegateBlockedReason: string | null;
  canEscalate: boolean;
  escalateBlockedReason: string | null;
  canRetryExecution: boolean;
  retryBlockedReason: string | null;
}

/**
 * Computes strictly UX-level action availability for any central approval record.
 * Mirrors backend SoD, dual-approval, oversight, delegation, escalation, and expiry rules.
 * Never bypasses or replaces backend authorization enforcement.
 */
export function evaluateGenericApprovalUiEligibility(params: {
  approval: FeatureOverrideApprovalSnapshot;
  decisions?: readonly FeatureOverrideDecisionSnapshot[];
  actorUserId: string | null | undefined;
  canDecidePermission: boolean;
  nowMs?: number;
}): GenericApprovalEligibility {
  const { approval, decisions = [], actorUserId, canDecidePermission } = params;
  const nowMs = params.nowMs ?? Date.now();
  const category = approval.category.trim().toUpperCase();
  const isDedicatedBillingCategory =
    isGenericApprovalDedicatedBillingCategory(category);
  const isFeatureOverride = category === "FEATURE_OVERRIDE";
  const isWorkflowOnly = !AUTO_EXECUTED_APPROVAL_CATEGORIES.has(category);

  const normalizedActor = actorUserId?.trim().toLowerCase() ?? "";
  const normalizedRequester = approval.requestedBy.trim().toLowerCase();
  const isRequester = Boolean(
    normalizedActor && normalizedActor === normalizedRequester
  );

  const expiresMs = approval.expiresAt ? Date.parse(approval.expiresAt) : NaN;
  const isExpiredByClock = Number.isFinite(expiresMs) && expiresMs <= nowMs;
  const isExpired =
    approval.status === "EXPIRED" ||
    (isExpiredByClock && !FINALIZED_APPROVAL_STATUSES.has(approval.status));
  const isFinalized =
    FINALIZED_APPROVAL_STATUSES.has(approval.status) || isExpired;

  const hasAlreadyApproved = Boolean(
    normalizedActor &&
      decisions.some(
        (d) =>
          d.action === "APPROVE" &&
          d.actorId.trim().toLowerCase() === normalizedActor
      )
  );

  const requiredApprovalsCount = DUAL_APPROVAL_REQUIRED_CATEGORIES.has(category)
    ? Math.max(2, approval.requiredApprovalsCount || 2)
    : Math.max(1, approval.requiredApprovalsCount || 1);
  const requiresDualApproval =
    approval.requiresDualApproval ||
    DUAL_APPROVAL_REQUIRED_CATEGORIES.has(category) ||
    requiredApprovalsCount >= 2;
  const remainingApprovalsNeeded = Math.max(
    0,
    requiredApprovalsCount - approval.approvalsCount
  );

  if (isDedicatedBillingCategory) {
    const dedicatedMsg =
      "Managed strictly by its dedicated SA-07 billing endpoint (generic decisions blocked).";
    return {
      isDedicatedBillingCategory: true,
      isFeatureOverride: false,
      isWorkflowOnly: false,
      isFinalized,
      isExpired,
      isRequester,
      hasAlreadyApproved,
      requiresDualApproval,
      requiredApprovalsCount,
      remainingApprovalsNeeded,
      needsOversightRole: false,
      canApprove: false,
      approveBlockedReason: dedicatedMsg,
      canReject: false,
      rejectBlockedReason: dedicatedMsg,
      canCancel: false,
      cancelBlockedReason: dedicatedMsg,
      canRequestInfo: false,
      requestInfoBlockedReason: dedicatedMsg,
      canProvideInfo: false,
      provideInfoBlockedReason: dedicatedMsg,
      canDelegate: false,
      delegateBlockedReason: dedicatedMsg,
      canEscalate: false,
      escalateBlockedReason: dedicatedMsg,
      canRetryExecution: false,
      retryBlockedReason: dedicatedMsg,
    };
  }

  // Reuse SA-06's authoritative helper for FEATURE_OVERRIDE so logic never diverges.
  const base = evaluateFeatureOverrideUiEligibility({
    approval,
    decisions,
    actorUserId,
    canDecidePermission,
    nowMs,
  });

  let requestInfoBlockedReason: string | null = null;
  if (!canDecidePermission) {
    requestInfoBlockedReason = "Requires operations.approvals.manage permission.";
  } else if (isExpired) {
    requestInfoBlockedReason = "Request has expired.";
  } else if (isFinalized) {
    requestInfoBlockedReason = `Request is already finalized (${approval.status}).`;
  } else if (approval.status === "INFO_REQUESTED") {
    requestInfoBlockedReason = "Approval is already awaiting additional information.";
  }

  let provideInfoBlockedReason: string | null = null;
  if (!canDecidePermission) {
    provideInfoBlockedReason = "Requires operations.approvals.manage permission.";
  } else if (isExpired) {
    provideInfoBlockedReason = "Request has expired.";
  } else if (isFinalized) {
    provideInfoBlockedReason = `Request is already finalized (${approval.status}).`;
  } else if (approval.status !== "INFO_REQUESTED") {
    provideInfoBlockedReason = "PROVIDE_INFO is only allowed when status is INFO_REQUESTED.";
  }

  let delegateBlockedReason: string | null = null;
  if (!canDecidePermission) {
    delegateBlockedReason = "Requires operations.approvals.manage permission.";
  } else if (isExpired) {
    delegateBlockedReason = "Request has expired.";
  } else if (isFinalized) {
    delegateBlockedReason = `Request is already finalized (${approval.status}).`;
  } else if (isRequester) {
    delegateBlockedReason = "Requesters cannot delegate approval authority.";
  }

  let escalateBlockedReason: string | null = null;
  if (!canDecidePermission) {
    escalateBlockedReason = "Requires operations.approvals.manage permission.";
  } else if (isExpired) {
    escalateBlockedReason = "Request has expired.";
  } else if (isFinalized) {
    escalateBlockedReason = `Request is already finalized (${approval.status}).`;
  }

  return {
    isDedicatedBillingCategory: false,
    isFeatureOverride,
    isWorkflowOnly,
    isFinalized,
    isExpired,
    isRequester,
    hasAlreadyApproved,
    requiresDualApproval,
    requiredApprovalsCount,
    remainingApprovalsNeeded,
    needsOversightRole: isFeatureOverride && !approval.oversightSatisfied,
    canApprove: base.canApprove,
    approveBlockedReason: base.approveBlockedReason,
    canReject: base.canReject,
    rejectBlockedReason: base.rejectBlockedReason,
    canCancel: base.canCancel,
    cancelBlockedReason: base.cancelBlockedReason,
    canRequestInfo: requestInfoBlockedReason === null,
    requestInfoBlockedReason,
    canProvideInfo: provideInfoBlockedReason === null,
    provideInfoBlockedReason,
    canDelegate: delegateBlockedReason === null,
    delegateBlockedReason,
    canEscalate: escalateBlockedReason === null,
    escalateBlockedReason,
    canRetryExecution: isFeatureOverride ? base.canRetryExecution : false,
    retryBlockedReason: isFeatureOverride
      ? base.retryBlockedReason
      : "Only FEATURE_OVERRIDE approvals support execution retry.",
  };
}

// ─── Idempotency Key Reuse / Rotation (Logical Retry Safety) ─────────────────

export interface LogicalIdempotencySlot {
  fingerprint: string;
  key: string;
}

export function resolveApprovalDecisionIdempotencyKey(
  previous: LogicalIdempotencySlot | null,
  fingerprint: string,
  prefix = "sa08-apr"
): LogicalIdempotencySlot {
  if (previous && previous.fingerprint === fingerprint) {
    return previous;
  }
  return {
    fingerprint,
    key: generateIdempotencyKey(prefix),
  };
}

// ─── Exception Query Validation & Context Sanitization ───────────────────────

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidOperationsUuid(value: string | null | undefined): boolean {
  if (!value) return false;
  return UUID_REGEX.test(value.trim());
}

export function validateExceptionFilterInputs(input: {
  search?: string;
  exceptionCode?: string;
  category?: string;
  tenantId?: string;
  sourceResourceType?: string;
  sourceResourceId?: string;
  fromDate?: string;
  toDate?: string;
}): string | null {
  const search = input.search?.trim() ?? "";
  if (search) {
    if (search.length > 160) {
      return "Search term must not exceed 160 characters.";
    }
    if (!BILLING_SEARCH_REGEX.test(search)) {
      return "Search term contains unsupported characters.";
    }
  }
  const code = input.exceptionCode?.trim() ?? "";
  if (code) {
    if (code.length > 64 || !BILLING_UPPER_CODE_REGEX.test(code)) {
      return "Exception code may contain letters, numbers, underscores, dots, and hyphens only.";
    }
  }
  const category = input.category?.trim() ?? "";
  if (category && category !== "all") {
    if (category.length > 64 || !BILLING_UPPER_CODE_REGEX.test(category)) {
      return "Category filter may contain letters, numbers, underscores, dots, and hyphens only.";
    }
  }
  const tenantId = input.tenantId?.trim() ?? "";
  if (tenantId && !isValidOperationsUuid(tenantId)) {
    return "Tenant ID filter must be a valid UUID.";
  }
  const resType = input.sourceResourceType?.trim() ?? "";
  if (resType) {
    if (resType.length > 80 || !BILLING_SOURCE_RESOURCE_TYPE_REGEX.test(resType)) {
      return "Source resource type contains unsupported characters.";
    }
  }
  const resId = input.sourceResourceId?.trim() ?? "";
  if (resId) {
    if (resId.length > 160 || !BILLING_PAYMENT_SEARCH_REGEX.test(resId)) {
      return "Source resource ID contains unsupported characters.";
    }
  }
  if (input.fromDate && input.toDate && input.fromDate > input.toDate) {
    return "From date must be earlier than or equal to To date.";
  }
  return null;
}

const EXCEPTION_SENSITIVE_KEY_PATTERN =
  /(secret|token|password|credential|hash|apikey|api_key|privatekey|private_key|authorization|cookie|dsn|database_url|redis_url|rawprovider|raw_provider|rawpayload|raw_payload|webhook|signature|verif|email|phone|ssn|nin|bvn|address|dob|birth|card|cvv|pan|iban|accountnumber|account_number|studentname|guardianname|payload)/i;

/** Allowlisted diagnostic keys safe for operator triage display. */
export const SAFE_EXCEPTION_CONTEXT_KEYS = new Set<string>([
  "provider",
  "errorKind",
  "errorCode",
  "errorCategory",
  "failureCode",
  "eventStatus",
  "attemptCount",
  "recoveryAttemptCount",
  "stageNumber",
  "stageKey",
  "retryable",
  "httpStatus",
  "statusCode",
  "requestId",
  "correlationId",
  "jobId",
  "operation",
  "reasonCode",
]);

export interface SafeExceptionDiagnosticTag {
  key: string;
  label: string;
  value: string;
}

/**
 * Extracts strictly allowlisted scalar diagnostics from an operational exception's
 * `context` object. Never exposes raw unfiltered JSON, credentials, webhook payloads,
 * or unnecessary personal data.
 */
export function extractSafeExceptionTags(
  rawContext: Record<string, unknown> | null | undefined
): SafeExceptionDiagnosticTag[] {
  if (!rawContext || typeof rawContext !== "object" || Array.isArray(rawContext)) {
    return [];
  }
  const tags: SafeExceptionDiagnosticTag[] = [];
  for (const [key, rawValue] of Object.entries(rawContext)) {
    if (EXCEPTION_SENSITIVE_KEY_PATTERN.test(key)) continue;
    if (!SAFE_EXCEPTION_CONTEXT_KEYS.has(key)) continue;
    if (rawValue === null || rawValue === undefined) continue;
    if (typeof rawValue === "boolean" || typeof rawValue === "number") {
      if (typeof rawValue === "number" && !Number.isFinite(rawValue)) continue;
      tags.push({
        key,
        label: formatOperationsEnumLabel(key),
        value: String(rawValue),
      });
    } else if (typeof rawValue === "string") {
      const scrubbed = scrubCatalogErrorText(rawValue, "");
      if (!scrubbed) continue;
      tags.push({
        key,
        label: formatOperationsEnumLabel(key),
        value: scrubbed.length > 80 ? `${scrubbed.slice(0, 77)}...` : scrubbed,
      });
    }
  }
  return tags;
}

export function sanitizeExceptionContextForDisplay(
  rawContext: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  const scrubbed = scrubMetadataForDisplay(rawContext);
  const safe: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(scrubbed)) {
    if (EXCEPTION_SENSITIVE_KEY_PATTERN.test(key)) {
      safe[key] = "[REDACTED]";
      continue;
    }
    if (SAFE_EXCEPTION_CONTEXT_KEYS.has(key)) {
      safe[key] = val;
    }
  }
  return safe;
}

/** Rejects secret-looking keys in user-authored exception context before POST. */
export function hasForbiddenExceptionContextKey(
  record: Record<string, unknown>
): string | null {
  for (const key of Object.keys(record)) {
    if (EXCEPTION_SENSITIVE_KEY_PATTERN.test(key)) {
      return key;
    }
  }
  return null;
}

// ─── Sanitized Error Classification ──────────────────────────────────────────

export interface SanitizedOperationsError {
  title: string;
  message: string;
  statusCode: number;
  code: string;
  reasonCode: string | null;
  requestId: string | null;
  correlationId: string | null;
  isCsrfError: boolean;
  isAuthExpired: boolean;
  isPermissionDenied: boolean;
  isSodViolation: boolean;
  isConflict: boolean;
  isNotFound: boolean;
  isValidationError: boolean;
  isRateLimited: boolean;
  isUncertainOutcome: boolean;
  retrySkippedAfterRefresh: boolean;
  retryAfterSeconds: number | null;
}

const SOD_REASON_CODES = new Set<string>([
  "SELF_APPROVAL_FORBIDDEN",
  "SOD_DISALLOWED_ACTOR",
  "DUAL_APPROVAL_DUPLICATE_ACTOR",
  "SOD_VIOLATION",
  "SELF_REJECT_FORBIDDEN",
  "REQUESTER_DELEGATE_FORBIDDEN",
  "SELF_DELEGATE_FORBIDDEN",
  "NON_REQUESTER_CANCEL_FORBIDDEN",
  "APPROVAL_DELEGATED_TO_OTHER",
  "APPROVAL_ESCALATED_TO_OTHER",
  "APPROVAL_OVERSIGHT_REQUIRED",
  "APPROVAL_OVERSIGHT_REVOKED",
  "APPROVAL_AUTHORITY_REVOKED",
  "REAPPROVAL_REQUIRED",
]);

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

export function sanitizeOperationsError(
  error: unknown,
  fallbackMessage = "The requested operation could not be completed."
): SanitizedOperationsError {
  if (error instanceof PlatformApiError) {
    const reasonCode = extractReasonCode(error.details);
    const isCsrfError =
      error.isCsrfError() ||
      (reasonCode !== null && reasonCode.startsWith("CSRF_"));
    const isAuthExpired = error.statusCode === 401;
    const isSodViolation =
      (reasonCode !== null && SOD_REASON_CODES.has(reasonCode)) ||
      /separation of duties|dual-approval violation|cannot approve their own|already approved this request|delegated to another|escalated approval/i.test(
        error.message
      );
    const isPermissionDenied = !isCsrfError && error.statusCode === 403;
    const isConflict = error.statusCode === 409;
    const isNotFound = error.statusCode === 404;
    const isValidationError =
      error.statusCode === 400 || error.statusCode === 422;
    const isRateLimited = error.statusCode === 429;
    const isUncertainOutcome =
      error.code === "NETWORK_ERROR" ||
      error.code === "REQUEST_TIMEOUT" ||
      error.code === "TIMEOUT" ||
      error.statusCode === 0 ||
      error.statusCode >= 500;
    const retrySkippedAfterRefresh = Boolean(error.retrySkipped);

    let title = "Operation Failed";
    if (isCsrfError) {
      title = "Security Token Expired or Missing";
    } else if (retrySkippedAfterRefresh) {
      title = "Session Refreshed — Retry Required";
    } else if (isAuthExpired) {
      title = "Session Expired";
    } else if (isSodViolation) {
      title = "Separation-of-Duties Policy Denied";
    } else if (isPermissionDenied) {
      title = "Permission Denied";
    } else if (isConflict) {
      title =
        reasonCode === "IDEMPOTENCY_KEY_CONFLICT"
          ? "Idempotency Key Conflict"
          : reasonCode === "REAPPROVAL_REQUIRED"
          ? "Reapproval Required"
          : "Conflict With Server State";
    } else if (isNotFound) {
      title = "Record Not Found";
    } else if (isRateLimited) {
      title = "Rate Limit Reached";
    } else if (isValidationError) {
      title = "Validation Error";
    } else if (isUncertainOutcome) {
      title = "Outcome Uncertain — Refresh Before Retrying";
    }

    const message = isCsrfError
      ? "CSRF security verification failed. Refresh the page to obtain a fresh security token before submitting again."
      : retrySkippedAfterRefresh
      ? "Your session was refreshed automatically, but this mutation was intentionally not replayed. Verify current server state before retrying."
      : scrubCatalogErrorText(error.message, fallbackMessage);

    return {
      title,
      message,
      statusCode: error.statusCode,
      code: error.code,
      reasonCode,
      requestId: error.requestId ?? null,
      correlationId: error.correlationId ?? null,
      isCsrfError,
      isAuthExpired,
      isPermissionDenied,
      isSodViolation,
      isConflict,
      isNotFound,
      isValidationError,
      isRateLimited,
      isUncertainOutcome,
      retrySkippedAfterRefresh,
      retryAfterSeconds:
        typeof error.retryAfterSeconds === "number" &&
        Number.isFinite(error.retryAfterSeconds) &&
        error.retryAfterSeconds > 0
          ? Math.ceil(error.retryAfterSeconds)
          : null,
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
    requestId: null,
    correlationId: null,
    isCsrfError: false,
    isAuthExpired: false,
    isPermissionDenied: false,
    isSodViolation: false,
    isConflict: false,
    isNotFound: false,
    isValidationError: false,
    isRateLimited: false,
    isUncertainOutcome: true,
    retrySkippedAfterRefresh: false,
    retryAfterSeconds: null,
  };
}

// ─── Formatting Helpers ──────────────────────────────────────────────────────

export function formatOperationsEnumLabel(
  raw: string | null | undefined
): string {
  if (!raw) return "—";
  const withSpaces = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_.-]+/g, " ")
    .trim();
  if (!withSpaces) return "—";
  return withSpaces
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function shortOperatorId(id: string | null | undefined): string {
  if (!id) return "—";
  const trimmed = id.trim();
  if (!trimmed) return "—";
  return trimmed.length > 8 ? `${trimmed.slice(0, 8)}…` : trimmed;
}

export function resolveOperatorDisplay(
  userId: string | null | undefined,
  directoryById: ReadonlyMap<string, { label: string; email?: string }>
): string {
  if (!userId) return "Unassigned";
  const hit = directoryById.get(userId.toLowerCase());
  if (hit?.label) return hit.label;
  return `Operator ${shortOperatorId(userId)}`;
}

export function toExceptionIsoBoundary(
  dateStr: string,
  edge: "start" | "end"
): string | undefined {
  const trimmed = dateStr.trim();
  if (!trimmed) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return undefined;
  return edge === "start"
    ? `${trimmed}T00:00:00.000Z`
    : `${trimmed}T23:59:59.999Z`;
}
