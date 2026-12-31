/**
 * Phase SA-05: Pure IAM Management, Error Sanitization & Authorization Helpers
 *
 * Pure helpers shared by live IAM UI components and automated regression tests.
 * Never replaces backend authorization; strictly enforces fail-closed UI safeguards.
 */

import { PlatformApiError } from "@/lib/api/dataSource";
import { PlatformAuthApiError } from "@/lib/api/platform-auth-api";
import type {
  BreakGlassSessionDto,
  RbacRoleSummaryDto,
} from "@/lib/api/platformIamApi";
import type {
  PlatformAccountLifecycleAction,
  PlatformBackendUserStatus,
} from "@/lib/types/auth";
import {
  ACTIVE_CANONICAL_PERMISSION_KEYS,
  CANONICAL_ROLE_BY_KEY,
  PLATFORM_UNKNOWN_ACTOR_ROLE_RANK,
  PLATFORM_UNKNOWN_TARGET_ROLE_RANK,
  isDeprecatedPlatformPermission,
  isPlatformRoleMfaRequired,
  resolveCanonicalPlatformRoleRank,
} from "./canonicalCatalog";

export interface SanitizedIamMutationError {
  title: string;
  message: string;
  statusCode: number;
  code: string;
  isCsrfError: boolean;
  isUncertainOutcome: boolean;
  isPermissionDenied: boolean;
  isConflict: boolean;
  isRateLimited: boolean;
  isServiceUnavailable: boolean;
  retryAfterSeconds?: number;
}

const INTERNAL_LEAK_PATTERNS = [
  /postgres(ql)?:\/\//i,
  /redis(s)?:\/\//i,
  /Bearer\s+[A-Za-z0-9._-]+/i,
  /\bpasswordHash\b/i,
  /\btokenHash\b/i,
  /\bmfaSecret\b/i,
  /\brecoveryCodes?\b\s*[:=]/i,
  /\bat\s+\S+\s+\(\S+:\d+:\d+\)/,
  /SELECT\s+.+\s+FROM\s+/i,
  /INSERT\s+INTO\s+/i,
  /UPDATE\s+.+\s+SET\s+/i,
];

export function scrubIamErrorMessage(raw: string | undefined, fallback: string): string {
  const cleaned = typeof raw === "string" ? raw.trim() : "";
  if (!cleaned) return fallback;
  for (const pattern of INTERNAL_LEAK_PATTERNS) {
    if (pattern.test(cleaned)) return fallback;
  }
  return cleaned.length > 360 ? `${cleaned.slice(0, 357)}...` : cleaned;
}

export function sanitizeIamMutationError(
  error: unknown,
  fallbackMessage = "The requested IAM operation could not be completed."
): SanitizedIamMutationError {
  if (error instanceof PlatformAuthApiError) {
    const isCsrf = error.code.startsWith("CSRF_");
    const isUncertain =
      error.code === "NETWORK_ERROR" ||
      error.statusCode >= 500 ||
      error.statusCode === 0;
    return {
      title: isCsrf
        ? "Security Token Expired"
        : error.statusCode === 403
          ? "Access Denied"
          : error.statusCode === 409
            ? "Account State Conflict"
            : error.statusCode === 429
              ? "Rate Limit Reached"
              : isUncertain
                ? "Outcome Uncertain — Refresh Required"
                : "Request Rejected",
      message: scrubIamErrorMessage(error.message, fallbackMessage),
      statusCode: error.statusCode,
      code: error.code,
      isCsrfError: isCsrf,
      isUncertainOutcome: isUncertain,
      isPermissionDenied: !isCsrf && error.statusCode === 403,
      isConflict: error.statusCode === 409,
      isRateLimited: error.statusCode === 429,
      isServiceUnavailable: error.statusCode === 503,
      retryAfterSeconds: error.details.retryAfterSeconds,
    };
  }

  if (error instanceof PlatformApiError) {
    const isCsrf = error.isCsrfError();
    const isServiceUnavailable = error.statusCode === 503;
    const isProtectionUnavailable = error.isProtectionUnavailable();
    const isUncertain =
      !isProtectionUnavailable &&
      (error.code === "NETWORK_ERROR" ||
        error.code === "TIMEOUT" ||
        error.statusCode >= 500 ||
        error.statusCode === 0 ||
        error.retrySkipped === true);
    const rawRetryAfter =
      error.retryAfterSeconds ??
      (error.details &&
      typeof error.details === "object" &&
      "retryAfterSeconds" in error.details &&
      typeof (error.details as Record<string, unknown>).retryAfterSeconds === "number" &&
      Number.isFinite((error.details as Record<string, unknown>).retryAfterSeconds) &&
      ((error.details as Record<string, unknown>).retryAfterSeconds as number) > 0
        ? Math.ceil((error.details as Record<string, unknown>).retryAfterSeconds as number)
        : undefined);

    if (isCsrf) {
      return {
        title: "Security Token Expired",
        message:
          "Your CSRF security token is missing, invalid, or expired. Refresh the page to restore a valid token before retrying. This mutation was not replayed automatically.",
        statusCode: 403,
        code: error.getCsrfReasonCode() ?? "CSRF_TOKEN_INVALID",
        isCsrfError: true,
        isUncertainOutcome: false,
        isPermissionDenied: false,
        isConflict: false,
        isRateLimited: false,
        isServiceUnavailable: false,
      };
    }

    return {
      title:
        error.statusCode === 403
          ? "Action Not Authorized"
          : error.statusCode === 404
            ? "Record Not Found"
            : error.statusCode === 409
              ? "State or Policy Conflict"
              : error.statusCode === 429
                ? "Too Many Requests"
                : isProtectionUnavailable
                  ? "Backend Protection Unavailable"
                  : isUncertain
                    ? "Outcome Uncertain — Refresh Required"
                    : error.statusCode === 422 || error.statusCode === 400
                      ? "Validation Failed"
                      : "Operation Failed",
      message: isProtectionUnavailable
        ? `${scrubIamErrorMessage(error.message, fallbackMessage)} Privileged IAM actions fail closed until service protection recovers.`
        : isUncertain
          ? `${scrubIamErrorMessage(error.message, fallbackMessage)} Refresh authoritative server state before trying again — unsafe mutations are never retried automatically.`
          : scrubIamErrorMessage(error.message, fallbackMessage),
      statusCode: error.statusCode,
      code: typeof error.code === "string" ? error.code : "ERROR",
      isCsrfError: false,
      isUncertainOutcome: isUncertain,
      isPermissionDenied: error.statusCode === 403,
      isConflict: error.statusCode === 409,
      isRateLimited: error.statusCode === 429,
      isServiceUnavailable,
      retryAfterSeconds: rawRetryAfter,
    };
  }

  return {
    title: "Operation Failed",
    message: scrubIamErrorMessage(
      error instanceof Error ? error.message : undefined,
      fallbackMessage
    ),
    statusCode: 500,
    code: "UNKNOWN_ERROR",
    isCsrfError: false,
    isUncertainOutcome: true,
    isPermissionDenied: false,
    isConflict: false,
    isRateLimited: false,
    isServiceUnavailable: false,
  };
}

export function computeActorHighestRank(
  roles: readonly { id?: string; roleKey?: string; isSystemCritical?: boolean }[]
): number {
  let maxRank = 0;
  for (const r of roles) {
    const key = r.roleKey ?? r.id ?? "";
    if (!key) continue;
    const rank = resolveCanonicalPlatformRoleRank(key, {
      isSystemCritical: r.isSystemCritical,
      defaultRank: PLATFORM_UNKNOWN_ACTOR_ROLE_RANK,
    });
    if (rank > maxRank) maxRank = rank;
  }
  return maxRank;
}

export function computeTargetHighestRank(
  roleKeys: readonly { key: string; isSystemCritical?: boolean }[]
): number {
  let maxRank = 0;
  for (const r of roleKeys) {
    const rank = resolveCanonicalPlatformRoleRank(r.key, {
      isSystemCritical: r.isSystemCritical,
      defaultRank: PLATFORM_UNKNOWN_TARGET_ROLE_RANK,
    });
    if (rank > maxRank) maxRank = rank;
  }
  return maxRank;
}

export function canActorDelegateRole(params: {
  actorHighestRank: number;
  actorPermissions: ReadonlySet<string>;
  targetRole: Pick<RbacRoleSummaryDto, "key" | "isSystemCritical" | "effectivePermissions">;
}): { allowed: boolean; reason?: string } {
  const { actorHighestRank, actorPermissions, targetRole } = params;
  if (actorHighestRank === 0) {
    return { allowed: false, reason: "Actor has no active platform role rank." };
  }
  const targetRank = resolveCanonicalPlatformRoleRank(targetRole.key, {
    isSystemCritical: targetRole.isSystemCritical,
    defaultRank: PLATFORM_UNKNOWN_TARGET_ROLE_RANK,
  });
  if (actorHighestRank < 100 && targetRank > actorHighestRank) {
    return {
      allowed: false,
      reason: `Cannot delegate higher-ranked role "${targetRole.key}" (rank ${targetRank} > ${actorHighestRank}).`,
    };
  }
  const missing = targetRole.effectivePermissions.filter((key) => {
    if (isDeprecatedPlatformPermission(key)) return true;
    if (!ACTIVE_CANONICAL_PERMISSION_KEYS.has(key)) return true;
    return !actorPermissions.has(key);
  });
  if (missing.length > 0) {
    return {
      allowed: false,
      reason: `Cannot delegate permissions you do not actively hold (${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ` +${missing.length - 3} more` : ""}).`,
    };
  }
  return { allowed: true };
}

export function canActorModifyTargetAccount(params: {
  actorUserId: string | null | undefined;
  targetUserId: string;
  actorHighestRank: number;
  targetHighestRank: number;
  action: "lifecycle" | "revoke_sessions" | "assign_role";
}): { allowed: boolean; reason?: string } {
  const { actorUserId, targetUserId, actorHighestRank, targetHighestRank, action } = params;
  const isSelf = Boolean(actorUserId && actorUserId.toLowerCase() === targetUserId.toLowerCase());

  if (isSelf && (action === "lifecycle" || action === "assign_role")) {
    return {
      allowed: false,
      reason:
        action === "lifecycle"
          ? "Operators cannot change the lifecycle state of their own account."
          : "Operators cannot assign roles to themselves.",
    };
  }

  if (action === "revoke_sessions" && isSelf) {
    return { allowed: true };
  }

  if (actorHighestRank === 0) {
    return { allowed: false, reason: "Active platform role rank is required." };
  }

  if (action === "lifecycle" && targetHighestRank >= actorHighestRank) {
    return {
      allowed: false,
      reason: "Cannot modify lifecycle state of a peer or higher-ranked account.",
    };
  }

  if (action === "revoke_sessions" && actorHighestRank < 100 && targetHighestRank >= actorHighestRank) {
    return {
      allowed: false,
      reason: "Only a platform owner (rank 100) may revoke sessions for peer or higher-ranked operators.",
    };
  }

  return { allowed: true };
}

export function getAllowedLifecycleActionsForStatus(
  status: PlatformBackendUserStatus
): PlatformAccountLifecycleAction[] {
  switch (status) {
    case "ACTIVE":
      return ["SUSPEND", "DISABLE"];
    case "PENDING_INVITE":
    case "PENDING_VERIFICATION":
      return ["ACTIVATE", "DISABLE"];
    case "LOCKED":
      return ["UNLOCK", "SUSPEND", "DISABLE"];
    case "SUSPENDED":
      return ["REACTIVATE", "DISABLE"];
    case "DEACTIVATED":
      return ["REACTIVATE"];
    default:
      return [];
  }
}

export function getRoleDisplayMeta(roleKey: string): {
  label: string;
  rank: number | null;
  isKnown: boolean;
  mfaRequired: boolean;
} {
  const def = CANONICAL_ROLE_BY_KEY.get(roleKey.trim().toLowerCase());
  if (!def) {
    return {
      label: roleKey,
      rank: null,
      isKnown: false,
      mfaRequired: isPlatformRoleMfaRequired(roleKey),
    };
  }
  return {
    label: def.name,
    rank: def.rank,
    isKnown: true,
    mfaRequired: def.mfaRequired,
  };
}

export function evaluateBreakGlassActions(params: {
  session: BreakGlassSessionDto;
  actorUserId: string | null | undefined;
  canApprove: boolean;
}): { canApprove: boolean; canReject: boolean; canRevoke: boolean; sodBlocked: boolean } {
  const { session, actorUserId, canApprove } = params;
  if (!canApprove) {
    return { canApprove: false, canReject: false, canRevoke: false, sodBlocked: false };
  }
  const isSelf = Boolean(
    actorUserId && actorUserId.toLowerCase() === session.operatorUserId.toLowerCase()
  );
  const isRequested = session.status === "REQUESTED";
  const isActive = session.status === "ACTIVE";
  const isExpiredByClock =
    isActive &&
    Boolean(session.expiresAt) &&
    Date.parse(session.expiresAt as string) <= Date.now();

  return {
    canApprove: isRequested && !isSelf,
    canReject: isRequested && !isSelf,
    canRevoke: (isRequested || (isActive && !isExpiredByClock)),
    sodBlocked: isRequested && isSelf,
  };
}

export function isInvitationActionable(status: string): boolean {
  return status === "PENDING" || status === "EXPIRED";
}

export function isLastProtectedOwnerAssignment(params: {
  roleKey: string;
  assignedUserCount: number;
  isSystemCritical?: boolean;
}): boolean {
  return (
    (params.roleKey === "platform_owner" || params.roleKey === "super_admin") &&
    params.assignedUserCount <= 1
  );
}
