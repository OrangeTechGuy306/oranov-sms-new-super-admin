/**
 * Phase SA-09: Pure Domain Helpers for Support Desk, SLA Visibility &
 * Time-Bound Support Access Grants.
 *
 * Architectural guarantees:
 * - Zero React/DOM dependencies (safe in SSR, Node unit tests, and client).
 * - Zero mock/fixture data or fallback records.
 * - Backend remains the sole authoritative source for RBAC, grant validity,
 *   expiry, revocation, ticket status transitions, and SLA breaches.
 * - Client-clock calculations (SLA due timers, grant remaining time) are
 *   strictly labeled informational and are NEVER used as security enforcement.
 */

import { scrubCatalogErrorText } from "@/lib/catalog/catalogManagement";
import { PlatformApiError } from "@/lib/api/dataSource";

// ─── Canonical Backend Permission Keys (verified against canonicalCatalog.ts) ─

export const SUPPORT_PERMISSIONS = {
  ticketsRead: "support.tickets.read",
  ticketsManage: "support.tickets.manage",
  ticketsEscalate: "support.tickets.escalate",
  internalNotesManage: "support.internal_notes.manage",
  tenantAccessRequest: "support.tenant_access.request",
  tenantAccessApprove: "support.tenant_access.approve",
  tenantAccessUse: "support.tenant_access.use",
  auditGovernanceManage: "audit.governance.manage",
  settingsUpdate: "platform.settings.update",
  auditLogsRead: "audit.logs.read",
  iamPermissionsView: "iam.permissions.view",
  organizationsRead: "organizations.read",
  iamUsersRead: "iam.users.read",
} as const;

// ─── Canonical Backend Enums (verified against platform-control & rbac enums) ─

export const SUPPORT_TICKET_CATEGORIES = [
  "BILLING",
  "PROVISIONING",
  "BUG",
  "FEATURE_REQUEST",
  "SECURITY",
  "INTEGRATION",
  "DATA_ACCESS",
  "GENERAL",
] as const;
export type PlatformSupportTicketCategory =
  (typeof SUPPORT_TICKET_CATEGORIES)[number];

export const SUPPORT_TICKET_PRIORITIES = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "URGENT",
  "CRITICAL",
] as const;
export type PlatformSupportTicketPriority =
  (typeof SUPPORT_TICKET_PRIORITIES)[number];

export const SUPPORT_TICKET_SEVERITIES = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "CRITICAL",
] as const;
export type PlatformSupportTicketSeverity =
  (typeof SUPPORT_TICKET_SEVERITIES)[number];

export const SUPPORT_TICKET_STATUSES = [
  "OPEN",
  "IN_PROGRESS",
  "WAITING_ON_TENANT",
  "ESCALATED",
  "RESOLVED",
  "CLOSED",
  "REOPENED",
] as const;
export type PlatformSupportTicketStatus =
  (typeof SUPPORT_TICKET_STATUSES)[number];

export const SUPPORT_OPEN_TICKET_STATUS_SET: ReadonlySet<string> =
  new Set<string>([
    "OPEN",
    "IN_PROGRESS",
    "WAITING_ON_TENANT",
    "ESCALATED",
    "REOPENED",
  ]);

export const SUPPORT_CONSEQUENTIAL_STATUS_SET: ReadonlySet<string> =
  new Set<string>(["ESCALATED", "RESOLVED", "CLOSED", "REOPENED"]);

export const SUPPORT_MESSAGE_VISIBILITIES = [
  "TENANT_VISIBLE",
  "INTERNAL_NOTE",
] as const;
export type PlatformSupportMessageVisibility =
  (typeof SUPPORT_MESSAGE_VISIBILITIES)[number];

export const SUPPORT_ACCESS_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "ACTIVE",
  "REJECTED",
  "REVOKED",
  "EXPIRED",
] as const;
export type PlatformSupportAccessStatus =
  (typeof SUPPORT_ACCESS_STATUSES)[number];

export const SUPPORT_ACCESS_SCOPES = ["TENANT", "CAMPUS"] as const;
export type PlatformSupportAccessScope =
  (typeof SUPPORT_ACCESS_SCOPES)[number];

export const SUPPORT_ACCESS_AUDIT_ACTIONS = [
  "SUPPORT_ACCESS_REQUESTED",
  "SUPPORT_ACCESS_APPROVED",
  "SUPPORT_ACCESS_REJECTED",
  "SUPPORT_ACCESS_REVOKED",
  "SUPPORT_ACCESS_USED",
] as const;
export type SupportAccessAuditAction =
  (typeof SUPPORT_ACCESS_AUDIT_ACTIONS)[number];

/** Mirrors backend `SENSITIVE_SUPPORT_PERMISSION_PREFIXES` (`platform.rules.ts:452`). */
export const SENSITIVE_SUPPORT_PERMISSION_PREFIXES = [
  "health.",
  "safeguarding.",
  "hr.payroll.",
  "finance.",
  "communication.moderation.",
  "privacy.dsar.",
] as const;

export const MIN_SUPPORT_GRANT_DURATION_MINUTES = 5;
export const MAX_SUPPORT_GRANT_DURATION_MINUTES = 1440;
export const DEFAULT_SUPPORT_GRANT_DURATION_MINUTES = 60;
export const MAX_SUPPORT_GRANT_PERMISSIONS = 50;

/**
 * Curated real TENANT permission keys verified directly against backend
 * `TENANT_PERMISSION_BY_KEY` (1,588 registered keys).
 *
 * NOTE (`TD-SA09-001`): Backend controller defaults omitted `?permission=` on
 * `GET /support/tickets/:id/inspect` to unregistered `"organizations.view"`.
 * Always pass an explicit registered singular key such as `"organization.view"`.
 */
export interface VerifiedTenantPermissionOption {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly sensitivity: "standard" | "sensitive";
}

export const VERIFIED_TENANT_PERMISSION_PRESETS: readonly VerifiedTenantPermissionOption[] =
  [
    {
      key: "organization.view",
      label: "Organization Summary",
      description: "Read-only tenant organization overview (default inspection key).",
      sensitivity: "standard",
    },
    {
      key: "organization.profile.view",
      label: "Organization Profile",
      description: "Read-only institution profile attributes.",
      sensitivity: "standard",
    },
    {
      key: "organization.settings.view",
      label: "Organization Settings",
      description: "Read-only tenant configuration settings.",
      sensitivity: "standard",
    },
    {
      key: "organization.administrators.view",
      label: "Organization Administrators",
      description: "Read-only administrator directory scope.",
      sensitivity: "standard",
    },
    {
      key: "campuses.view",
      label: "Campuses",
      description: "Read-only campus registry visibility.",
      sensitivity: "standard",
    },
    {
      key: "campuses.view_all",
      label: "All Campuses",
      description: "Cross-campus read-only visibility within target tenant.",
      sensitivity: "standard",
    },
    {
      key: "roles.view",
      label: "Tenant Roles",
      description: "Read-only tenant RBAC roles (required for /rbac/tenants/:id/support-inspect).",
      sensitivity: "standard",
    },
    {
      key: "permissions.view",
      label: "Tenant Permissions",
      description: "Read-only tenant permission definitions.",
      sensitivity: "standard",
    },
    {
      key: "settings.view",
      label: "Settings",
      description: "Read-only school settings scope.",
      sensitivity: "standard",
    },
    {
      key: "academics.view",
      label: "Academics",
      description: "Read-only academic configuration scope.",
      sensitivity: "standard",
    },
    {
      key: "students.view",
      label: "Students",
      description: "Read-only student record scope (use only when justified on ticket).",
      sensitivity: "standard",
    },
    {
      key: "attendance.students.view",
      label: "Student Attendance",
      description: "Read-only student attendance scope.",
      sensitivity: "standard",
    },
  ] as const;

export const SUPPORT_NO_EMAIL_DISPATCH_NOTICE =
  "Public replies are stored in the ticket conversation for the tenant portal only. The backend does not dispatch outbound email, SMS, or push notifications on reply creation.";

export const SUPPORT_TICKET_SORT_LIMITATION_NOTE =
  "Backend returns tickets ordered by last updated descending without pagination totals or server-side search/priority/category/assignee/date filters. Extra filters apply strictly to the loaded page.";

export const SUPPORT_UNAVAILABLE_MODULES = [
  {
    id: "cs_accounts",
    title: "Customer Success Accounts & Health",
    reason: "No backend API endpoint exists for customer success account scoring or health tiers.",
  },
  {
    id: "cs_tasks",
    title: "Customer Success Follow-Up Tasks",
    reason: "No backend API endpoint exists for `csTasks` (also disclosed in Phase SA-08).",
  },
  {
    id: "knowledge_base",
    title: "Knowledge Base Articles",
    reason: "No backend API endpoint exists for platform knowledge base authoring or publishing.",
  },
  {
    id: "csat_management",
    title: "CSAT Review Queue & Survey Dispatch",
    reason: "CSAT ratings are submitted by tenants only. Existing ticket `csatScore` / `csatComment` fields display read-only inside ticket details.",
  },
] as const;

// ─── Validation & Classification Helpers ─────────────────────────────────────

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PERMISSION_KEY_SYNTAX_REGEX = /^[a-z0-9_]+(\.[a-z0-9_]+)+$/;

export function isValidUuid(value: string | null | undefined): boolean {
  if (typeof value !== "string") return false;
  return UUID_REGEX.test(value.trim());
}

export function isSensitiveSupportPermission(permissionKey: string): boolean {
  const normalized = permissionKey.trim().toLowerCase();
  return SENSITIVE_SUPPORT_PERMISSION_PREFIXES.some((prefix) =>
    normalized.startsWith(prefix)
  );
}

/** Rejects wildcards, malformed syntax, and known backend-rejected unregistered keys. */
export function validateGrantPermissionKey(key: string): string | null {
  const trimmed = key.trim().toLowerCase();
  if (!trimmed) {
    return "Permission key is required.";
  }
  if (trimmed === "*" || trimmed.includes("*")) {
    return "Wildcard permissions are strictly forbidden on support access grants.";
  }
  if (trimmed === "organizations.view") {
    return 'Use singular "organization.view" (backend rejects unregistered "organizations.view").';
  }
  if (!PERMISSION_KEY_SYNTAX_REGEX.test(trimmed)) {
    return "Permission key must follow lowercase <domain>.<action> syntax.";
  }
  return null;
}

export function shortSupportId(id: string | null | undefined): string {
  if (!id) return "—";
  const trimmed = id.trim();
  if (trimmed.length <= 12) return trimmed;
  return `${trimmed.slice(0, 8)}…`;
}

export function humanizeSupportEnum(value: string | null | undefined): string {
  if (!value) return "—";
  return value
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

// ─── Safe Display & Redaction Helpers ────────────────────────────────────────

const SENSITIVE_KEY_FRAGMENTS = [
  "password",
  "secret",
  "token",
  "apikey",
  "api_key",
  "privatekey",
  "private_key",
  "hash",
  "authorization",
  "cookie",
  "csrf",
  "credential",
  "signature",
  "webhook",
  "nin",
  "bvn",
  "ssn",
  "passcode",
  "totp",
  "mfa",
];

function isSensitiveKeyName(key: string): boolean {
  const lower = key.toLowerCase();
  const compact = lower.replace(/[^a-z0-9]/g, "");
  return SENSITIVE_KEY_FRAGMENTS.some(
    (frag) => lower.includes(frag) || compact.includes(frag.replace(/[^a-z0-9]/g, ""))
  );
}

/** Strips unsafe control characters while optionally preserving newlines/tabs. */
export function sanitizeSupportText(
  value: string | null | undefined,
  options?: { preserveNewlines?: boolean }
): string {
  if (typeof value !== "string") return "";
  const preserve = options?.preserveNewlines ?? false;
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (preserve && (code === 0x0a || code === 0x0d || code === 0x09)) {
      out += value[i];
      continue;
    }
    if (code <= 0x1f || code === 0x7f) {
      out += " ";
      continue;
    }
    out += value[i];
  }
  return out;
}

export interface SafeScalarEntry {
  readonly key: string;
  readonly value: string;
}

/**
 * Produces flat, secret-redacted scalar entries from ticket event `details` or
 * `metadata` objects. Rejects nested payloads, secrets, and raw blobs.
 */
export function extractSafeSupportDetailEntries(
  record: Record<string, unknown> | null | undefined,
  maxEntries = 10
): SafeScalarEntry[] {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return [];
  }
  const entries: SafeScalarEntry[] = [];
  for (const [rawKey, rawVal] of Object.entries(record)) {
    if (entries.length >= maxEntries) break;
    const key = sanitizeSupportText(rawKey).trim();
    if (!key) continue;
    if (isSensitiveKeyName(key)) {
      entries.push({ key, value: "[REDACTED]" });
      continue;
    }
    if (rawVal === null || rawVal === undefined) continue;
    if (typeof rawVal === "boolean" || typeof rawVal === "number") {
      entries.push({ key, value: String(rawVal) });
      continue;
    }
    if (typeof rawVal === "string") {
      const cleaned = scrubCatalogErrorText(sanitizeSupportText(rawVal).trim());
      entries.push({
        key,
        value: cleaned.length > 160 ? `${cleaned.slice(0, 157)}…` : cleaned,
      });
    }
  }
  return entries;
}

// ─── Informational SLA & Grant Helpers (NEVER authoritative enforcement) ─────

export type InformationalSlaState =
  | "met"
  | "overdue_informational"
  | "pending_informational"
  | "not_applicable"
  | "unknown";

export interface InformationalSlaEvaluation {
  readonly source: "client_clock_informational";
  readonly firstResponseState: InformationalSlaState;
  readonly resolutionState: InformationalSlaState;
  readonly firstResponseDueAt: string | null;
  readonly firstRespondedAt: string | null;
  readonly resolutionDueAt: string | null;
  readonly resolvedAt: string | null;
  readonly label: string;
}

function parseMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Computes an informational comparison from backend-supplied SLA due dates.
 * Backend ticket endpoints do NOT return an authoritative SLA breach enum
 * (`TD-SA09-006`). Callers must always label this output as informational.
 */
export function evaluateInformationalSlaTimestamps(
  ticket: {
    status: string;
    firstResponseDueAt?: string | null;
    firstRespondedAt?: string | null;
    resolutionDueAt?: string | null;
    resolvedAt?: string | null;
    closedAt?: string | null;
  },
  nowMs: number = Date.now()
): InformationalSlaEvaluation {
  const firstDueMs = parseMs(ticket.firstResponseDueAt);
  const firstDoneMs = parseMs(ticket.firstRespondedAt);
  const resDueMs = parseMs(ticket.resolutionDueAt);
  const resDoneMs = parseMs(ticket.resolvedAt);
  const upperStatus = ticket.status.toUpperCase();
  const isTerminal = upperStatus === "RESOLVED" || upperStatus === "CLOSED";

  let firstResponseState: InformationalSlaState = "unknown";
  if (firstDoneMs !== null && firstDueMs !== null) {
    firstResponseState = firstDoneMs <= firstDueMs ? "met" : "overdue_informational";
  } else if (firstDueMs !== null) {
    firstResponseState =
      nowMs > firstDueMs ? "overdue_informational" : "pending_informational";
  }

  let resolutionState: InformationalSlaState = "unknown";
  if (resDoneMs !== null && resDueMs !== null) {
    resolutionState = resDoneMs <= resDueMs ? "met" : "overdue_informational";
  } else if (isTerminal && resDueMs !== null) {
    resolutionState = "not_applicable";
  } else if (resDueMs !== null) {
    resolutionState =
      nowMs > resDueMs ? "overdue_informational" : "pending_informational";
  }

  let label = "SLA timestamps unavailable";
  if (resolutionState === "overdue_informational") {
    label = "Past resolution due (informational)";
  } else if (firstResponseState === "overdue_informational" && firstDoneMs === null) {
    label = "Past first-response due (informational)";
  } else if (resolutionState === "met") {
    label = "Resolved within due date (informational)";
  } else if (resolutionState === "not_applicable") {
    label = "Closed (resolvedAt unset)";
  } else if (resolutionState === "pending_informational") {
    label = "Before due date (informational)";
  }

  return {
    source: "client_clock_informational",
    firstResponseState,
    resolutionState,
    firstResponseDueAt: ticket.firstResponseDueAt ?? null,
    firstRespondedAt: ticket.firstRespondedAt ?? null,
    resolutionDueAt: ticket.resolutionDueAt ?? null,
    resolvedAt: ticket.resolvedAt ?? null,
    label,
  };
}

export interface SupportGrantDisplayEvaluation {
  readonly source: "client_display_only";
  readonly displayStatus: PlatformSupportAccessStatus;
  readonly isPastExpiryByClientClock: boolean;
  readonly remainingMinutesInformational: number | null;
  readonly canOfferApprove: boolean;
  readonly canOfferReject: boolean;
  readonly canOfferRevoke: boolean;
  readonly approveBlockedReason: string | null;
}

/**
 * Evaluates UI button visibility for support access grants.
 * Strictly advisory for display — the backend enforces RBAC, dual-control,
 * expiry, and revocation on every request.
 */
export function evaluateSupportGrantDisplayState(params: {
  grant: {
    status: string;
    supportUserId: string;
    requestedBy: string;
    expiresAt: string;
  };
  actorUserId: string | null | undefined;
  canApprove: boolean;
  canRevoke: boolean;
  nowMs?: number;
}): SupportGrantDisplayEvaluation {
  const { grant, actorUserId, canApprove, canRevoke } = params;
  const nowMs = params.nowMs ?? Date.now();
  const expiresMs = parseMs(grant.expiresAt);
  const isPastExpiryByClientClock = expiresMs !== null && expiresMs <= nowMs;
  const remainingMinutesInformational =
    expiresMs !== null
      ? Math.max(0, Math.ceil((expiresMs - nowMs) / 60_000))
      : null;

  const upperStatus = grant.status.toUpperCase() as PlatformSupportAccessStatus;
  const normalizedActor = actorUserId?.trim().toLowerCase() ?? "";
  const isSelfGrantOrRequester =
    normalizedActor.length > 0 &&
    (normalizedActor === grant.supportUserId.toLowerCase() ||
      normalizedActor === grant.requestedBy.toLowerCase());

  let approveBlockedReason: string | null = null;
  if (upperStatus !== "REQUESTED") {
    approveBlockedReason = `Grant status is ${upperStatus}.`;
  } else if (!canApprove) {
    approveBlockedReason = "Requires support.tenant_access.approve.";
  } else if (isSelfGrantOrRequester) {
    approveBlockedReason =
      "Dual control blocks approving your own request or target grant.";
  } else if (isPastExpiryByClientClock) {
    approveBlockedReason = "Grant window has elapsed (backend will reject approval).";
  }

  // Keep Revoke offered on ACTIVE/APPROVED even if client clock disagrees with server clock
  // so an operator can always force explicit server-side revocation (fail-safe).
  const canOfferRevoke =
    canRevoke && (upperStatus === "ACTIVE" || upperStatus === "APPROVED");

  return {
    source: "client_display_only",
    displayStatus: upperStatus,
    isPastExpiryByClientClock,
    remainingMinutesInformational,
    canOfferApprove: approveBlockedReason === null,
    canOfferReject: canApprove && upperStatus === "REQUESTED",
    canOfferRevoke,
    approveBlockedReason,
  };
}

export interface GrantBindingCheckResult {
  readonly matchesLinkedGrant: boolean;
  readonly matchesTicketReference: boolean;
  readonly mismatchWarning: string | null;
}

/**
 * Checks whether the grant consumed by `GET /support/tickets/:id/inspect`
 * matches the ticket's linked grant or ticket reference (`TD-SA09-002`).
 */
export function resolveGrantBindingStatus(params: {
  ticketNumber: string;
  linkedGrantId: string | null | undefined;
  inspectedGrantId: string;
  grants: ReadonlyArray<{ id: string; ticketReference: string }>;
}): GrantBindingCheckResult {
  const { ticketNumber, linkedGrantId, inspectedGrantId, grants } = params;
  const matchesLinkedGrant =
    Boolean(linkedGrantId) && linkedGrantId === inspectedGrantId;
  const matchedGrant = grants.find((g) => g.id === inspectedGrantId);
  const matchesTicketReference =
    Boolean(matchedGrant) &&
    matchedGrant!.ticketReference.trim().toLowerCase() ===
      ticketNumber.trim().toLowerCase();

  let mismatchWarning: string | null = null;
  if (!matchesLinkedGrant && !matchesTicketReference) {
    mismatchWarning = matchedGrant
      ? `Note (TD-SA09-002): Backend consumed active grant ${shortSupportId(inspectedGrantId)} referencing "${matchedGrant.ticketReference}" rather than ticket "${ticketNumber}". Backend matches any active grant for your operator account on this tenant.`
      : `Note (TD-SA09-002): Backend consumed active grant ${shortSupportId(inspectedGrantId)}. Confirm its ticket reference in Support Access Grants.`;
  }

  return { matchesLinkedGrant, matchesTicketReference, mismatchWarning };
}

export function formatDurationMinutes(minutes: number | null | undefined): string {
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes < 0) {
    return "—";
  }
  if (minutes < 60) return `${minutes}m`;
  const hrs = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (rem === 0) return `${hrs}h`;
  return `${hrs}h ${rem}m`;
}

// ─── Safe Error Sanitization ─────────────────────────────────────────────────

export interface SanitizedSupportError {
  readonly title: string;
  readonly message: string;
  readonly statusCode: number;
  readonly reasonCode: string | null;
  readonly requestId: string | null;
  readonly correlationId: string | null;
  readonly retryAfterSeconds: number | null;
  readonly isCsrfError: boolean;
  readonly isPermissionDenied: boolean;
  readonly isSupportGrantRequired: boolean;
  readonly isConflict: boolean;
  readonly retrySkippedAfterRefresh: boolean;
}

export function sanitizeSupportError(
  error: unknown,
  fallbackMessage = "The support operation could not be completed."
): SanitizedSupportError {
  if (error instanceof PlatformApiError) {
    const detailsObj =
      error.details && typeof error.details === "object"
        ? (error.details as Record<string, unknown>)
        : null;
    const rawReason =
      detailsObj && typeof detailsObj.reasonCode === "string"
        ? detailsObj.reasonCode.trim()
        : null;
    const reasonCode =
      rawReason ||
      (typeof error.code === "string" && error.code.trim()
        ? error.code.trim()
        : null);
    const isCsrfError =
      error.isCsrfError() ||
      (error.statusCode === 403 &&
        (reasonCode?.toUpperCase().includes("CSRF") === true ||
          error.message.toLowerCase().includes("csrf")));
    const isSupportGrantRequired =
      error.statusCode === 403 &&
      (reasonCode === "SUPPORT_ACCESS_REQUIRED" ||
        error.message.toLowerCase().includes("support access grant"));
    const isPermissionDenied =
      error.statusCode === 403 && !isCsrfError && !isSupportGrantRequired;
    const isConflict = error.statusCode === 409;
    const retrySkippedAfterRefresh = Boolean(error.retrySkipped);

    let title = "Request Failed";
    let message = scrubCatalogErrorText(error.message || fallbackMessage);

    if (isCsrfError) {
      title = "CSRF Verification Failed";
      message =
        "Security token check failed. Refresh the page to obtain a valid CSRF token and retry.";
    } else if (isSupportGrantRequired) {
      title = "Valid Support Access Grant Required";
      message =
        message ||
        "An active, approved, non-expired support access grant covering this tenant and permission is required.";
    } else if (isPermissionDenied) {
      title = "Permission Denied";
      message =
        message || "Your account lacks the required permission for this action.";
    } else if (error.statusCode === 401) {
      title = "Authentication Required";
      message = retrySkippedAfterRefresh
        ? "Your session was refreshed, but this mutation was not replayed automatically to prevent duplicate changes. Reload the latest state and submit again if needed."
        : "Your platform session is invalid or expired. Please sign in again.";
    } else if (error.statusCode === 404) {
      title = "Record Not Found";
    } else if (isConflict) {
      title = "State Conflict";
    } else if (error.statusCode === 422 || error.statusCode === 400) {
      title = "Validation Rejected";
    } else if (error.statusCode === 429) {
      title = "Rate Limit Reached";
    } else if (error.statusCode >= 500) {
      title = "Server Error";
      message =
        "The backend encountered an unexpected error. Refresh state before retrying any mutation.";
    } else if (error.statusCode === 0) {
      title = "Network Error";
      message =
        "Unable to confirm whether the request reached the backend. Refresh the workspace before submitting again.";
    }

    return {
      title,
      message,
      statusCode: error.statusCode,
      reasonCode,
      requestId: typeof error.requestId === "string" ? error.requestId : null,
      correlationId:
        typeof error.correlationId === "string" ? error.correlationId : null,
      retryAfterSeconds:
        typeof error.retryAfterSeconds === "number"
          ? error.retryAfterSeconds
          : null,
      isCsrfError,
      isPermissionDenied,
      isSupportGrantRequired,
      isConflict,
      retrySkippedAfterRefresh,
    };
  }

  const rawMsg =
    error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return {
    title: "Request Failed",
    message: scrubCatalogErrorText(rawMsg) || fallbackMessage,
    statusCode: 0,
    reasonCode: null,
    requestId: null,
    correlationId: null,
    retryAfterSeconds: null,
    isCsrfError: false,
    isPermissionDenied: false,
    isSupportGrantRequired: false,
    isConflict: false,
    retrySkippedAfterRefresh: false,
  };
}
