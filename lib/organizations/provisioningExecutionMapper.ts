/**
 * Pure RBAC resolution, gating, error classification, DTO mapping, and
 * provisioning-history verification helpers for Super Admin real tenant
 * provisioning execution (Phase 87K).
 *
 * Security & data integrity rules:
 * - Strictly requires `tenants.provisioning.execute` from the authenticated
 *   permission snapshot. Never infers permission from role names and never
 *   accepts `tenants.provisioning.dry_run` or deprecated `tenants.provisioning.simulate`.
 * - Scrubs SQL, stack traces, secrets, tokens, emails, and active/generated
 *   `Idempotency-Key` values from all rendered text.
 * - Never fabricates completed stages, subscription status, or active org status.
 * - Never exposes raw idempotency keys, requested payloads, actor identifiers,
 *   invitation tokens, dispatch claim tokens, or arbitrary stage-log JSON.
 */

import {
  PROVISIONING_EXECUTE_PERMISSION,
  type PlatformProvisioningHistoryDto,
  type ProvisioningExecutionResponseDto,
  type ProvisioningExecutionSubscriptionSetupStatus,
  type ProvisioningOwnerInvitationDispatchAction,
  type ProvisioningOwnerInvitationDispatchStatus,
} from '@/lib/api/contracts';
import { PlatformApiError } from '@/lib/api/dataSource';
import { hasPlatformPermission } from '@/lib/iam/rbac';
import {
  sanitizeDryRunText,
  type DryRunBadgeVariant,
  type ProvisioningDryRunViewModel,
} from '@/lib/organizations/provisioningDryRunMapper';
import {
  scrubProvisioningIdempotencyKeyLeak,
  type ProvisioningHistoryBaselineSnapshot,
} from '@/lib/organizations/provisioningExecutionIdempotency';
import type { PlatformAuthState } from '@/lib/types/auth';

export { PROVISIONING_EXECUTE_PERMISSION };

export type ExecutePermissionStatus =
  | 'loading'
  | 'unavailable'
  | 'auth_expired'
  | 'denied'
  | 'granted'
  | 'api_mode_required';

export interface ExecutePermissionResolution {
  status: ExecutePermissionStatus;
  canExecute: boolean;
  title: string | null;
  message: string | null;
}

export type ExecutionErrorKind =
  | 'aborted'
  | 'bad_request'
  | 'auth_expired'
  | 'session_refreshed_retry'
  | 'session_refresh_failed'
  | 'csrf_error'
  | 'permission_denied'
  | 'not_found'
  | 'idempotency_in_progress'
  | 'idempotency_key_conflict'
  | 'conflict'
  | 'validation_error'
  | 'rate_limited'
  | 'server_error'
  | 'network_uncertain'
  | 'invalid_response_uncertain';

export interface ProvisioningExecutionErrorState {
  kind: ExecutionErrorKind;
  title: string;
  message: string;
  statusCode?: number;
  code?: string;
  isUncertainOutcome: boolean;
  isConflictBlocked: boolean;
  requiresHistoryVerification: boolean;
  /** True only when the exact in-memory `Idempotency-Key` can be reused safely via explicit manual retry. */
  canRetrySameKey: boolean;
  /** True only when the backend definitively rejected prior to commit (safe to start a fresh attempt later). */
  isDeterministicFailure: boolean;
  fieldErrors: Array<{ field: string; message: string }>;
}

export interface ExecutionStageDetailItem {
  label: string;
  value: string;
  mono?: boolean;
}

export interface ExecutionStageLogViewModel {
  id: string;
  stageNumber: number;
  stageKey: string;
  stageLabel: string;
  attemptNumber: number;
  status: string;
  statusBadgeVariant: DryRunBadgeVariant;
  compensationStatus: string;
  details: ExecutionStageDetailItem[];
  errorMessage: string | null;
  executedAt: string;
}

export interface ProvisioningExecutionViewModel {
  jobId: string;
  tenantId: string;
  status: string;
  statusLabel: string;
  statusBadgeVariant: DryRunBadgeVariant;
  currentStage: number;
  totalStages: number;
  attemptCount: number;
  planId: string;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  httpStatus: number;
  idempotentReplay: boolean;
  commercialSubscriptionCreated: false;
  hasCommercialSubscription: boolean;
  subscriptionSetupStatus: ProvisioningExecutionSubscriptionSetupStatus;
  subscriptionSetupLabel: string;
  subscriptionSetupBadgeVariant: DryRunBadgeVariant;
  subscriptionSetupDescription: string;
  baselineSubscriptionStatus: string | null;
  readiness: {
    scorePercent: number;
    isReadyForActivation: boolean;
    canAutoActivate: false;
    missingRequiredItems: string[];
  };
  ownerInvitationDispatch: {
    action: ProvisioningOwnerInvitationDispatchAction;
    actionLabel: string;
    dispatchStatus: ProvisioningOwnerInvitationDispatchStatus | null;
    dispatchStatusLabel: string;
  };
  stages: ExecutionStageLogViewModel[];
}

export type HistoryVerificationStatus =
  | 'verified_completed'
  | 'verified_failed'
  | 'still_in_progress'
  | 'inconclusive'
  | 'verification_failed';

export interface ProvisioningHistoryVerificationResult {
  status: HistoryVerificationStatus;
  title: string;
  message: string;
  verifiedAt: string;
  matchedJob: {
    id: string;
    status: string;
    currentStage: number;
    totalStages: number;
    attemptCount: number;
    requestedPlanId: string | null;
    lastErrorCode: string | null;
    lastErrorMessage: string | null;
    startedAt: string | null;
    completedAt: string | null;
    createdAt: string;
  } | null;
}

export interface ExecuteReadinessGate {
  allowed: boolean;
  reasonCode:
    | 'allowed'
    | 'api_mode_required'
    | 'permission_blocked'
    | 'backend_denied'
    | 'invalid_org_id'
    | 'executing'
    | 'unresolved_outcome'
    | 'conflict_blocked'
    | 'preview_required'
    | 'preview_blocked';
  message: string | null;
}

function formatEnumLabel(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .split(/[_\s.]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/**
 * Scrubs active/generated idempotency keys plus SQL, stack traces, secrets,
 * tokens, credentials, and unmasked email addresses.
 */
export function sanitizeExecutionText(
  value: string,
  activeIdempotencyKey?: string | null
): string {
  const keyScrubbed = scrubProvisioningIdempotencyKeyLeak(
    value,
    activeIdempotencyKey
  );
  return sanitizeDryRunText(keyScrubbed);
}

/**
 * Resolves real provisioning execution permission strictly from the
 * authenticated platform permission snapshot.
 *
 * - Never infers authorization from role names (`super_admin`, `platform_owner`, etc.).
 * - Never accepts `tenants.provisioning.dry_run` or deprecated `tenants.provisioning.simulate`.
 * - Fails closed when auth is loading, expired, or permission snapshot is missing.
 */
export function resolveExecutePermissionState(params: {
  isApiMode: boolean;
  authState: PlatformAuthState;
  hasSession: boolean;
  permissionIds: readonly string[] | null | undefined;
}): ExecutePermissionResolution {
  if (!params.isApiMode) {
    return {
      status: 'api_mode_required',
      canExecute: false,
      title: 'Live API Mode Required',
      message:
        'Real tenant provisioning only runs against the live platform backend API. Mock execution results are never produced.',
    };
  }

  if (params.authState === 'INITIALIZING') {
    return {
      status: 'loading',
      canExecute: false,
      title: 'Authorization Loading',
      message:
        'Platform permission snapshot is still loading. Real provisioning stays unavailable until permissions are verified.',
    };
  }

  if (params.authState === 'SESSION_EXPIRED') {
    return {
      status: 'auth_expired',
      canExecute: false,
      title: 'Authentication Expired',
      message:
        'Your platform session has expired. Sign in again to check authorization for real tenant provisioning.',
    };
  }

  if (
    params.authState !== 'AUTHENTICATED' ||
    !params.hasSession ||
    !Array.isArray(params.permissionIds)
  ) {
    return {
      status: 'unavailable',
      canExecute: false,
      title: 'Permissions Unavailable',
      message:
        'Your platform permission snapshot is currently unavailable. Refresh the page or sign in again.',
    };
  }

  const allowed = hasPlatformPermission(
    params.permissionIds,
    PROVISIONING_EXECUTE_PERMISSION
  );

  if (!allowed) {
    return {
      status: 'denied',
      canExecute: false,
      title: 'Execution Not Authorized',
      message: `Your platform account does not include the ${PROVISIONING_EXECUTE_PERMISSION} permission required to execute real tenant provisioning.`,
    };
  }

  return {
    status: 'granted',
    canExecute: true,
    title: null,
    message: null,
  };
}

/**
 * Evaluates whether the operator may open the real provisioning confirmation
 * dialog based strictly on backend-returned preview readiness (`canProceed`)
 * and current execution/conflict state. Never invents a custom score threshold.
 */
export function evaluateExecuteReadinessGate(params: {
  isApiMode: boolean;
  isValidId: boolean;
  permission: ExecutePermissionResolution;
  backendDenied: boolean;
  isExecuting: boolean;
  hasUnresolvedOutcome: boolean;
  isConflictBlocked: boolean;
  previewResult: ProvisioningDryRunViewModel | null;
}): ExecuteReadinessGate {
  if (!params.isApiMode) {
    return {
      allowed: false,
      reasonCode: 'api_mode_required',
      message: 'Real tenant provisioning requires live API mode.',
    };
  }
  if (!params.isValidId) {
    return {
      allowed: false,
      reasonCode: 'invalid_org_id',
      message: 'A valid canonical organization UUID is required.',
    };
  }
  if (!params.permission.canExecute) {
    return {
      allowed: false,
      reasonCode: 'permission_blocked',
      message:
        params.permission.message ||
        `Requires ${PROVISIONING_EXECUTE_PERMISSION}.`,
    };
  }
  if (params.backendDenied) {
    return {
      allowed: false,
      reasonCode: 'backend_denied',
      message:
        'The backend rejected execution authorization (HTTP 403) for this session.',
    };
  }
  if (params.isConflictBlocked) {
    return {
      allowed: false,
      reasonCode: 'conflict_blocked',
      message:
        'An idempotency key conflict occurred. Verify provisioning history before any further execution.',
    };
  }
  if (params.hasUnresolvedOutcome) {
    return {
      allowed: false,
      reasonCode: 'unresolved_outcome',
      message:
        'The previous provisioning attempt has an unresolved outcome. Verify provisioning history before starting a new execution.',
    };
  }
  if (params.isExecuting) {
    return {
      allowed: false,
      reasonCode: 'executing',
      message: 'Real provisioning execution is currently in progress.',
    };
  }
  if (!params.previewResult) {
    return {
      allowed: false,
      reasonCode: 'preview_required',
      message:
        'Run the read-only Preview Provisioning Readiness check first so blockers and warnings are reviewed before confirming real provisioning.',
    };
  }
  if (!params.previewResult.canProceed) {
    return {
      allowed: false,
      reasonCode: 'preview_blocked',
      message:
        'The readiness preview reports blocking issues (canProceed is false). Resolve all blockers and re-run the preview before executing provisioning.',
    };
  }

  return { allowed: true, reasonCode: 'allowed', message: null };
}

/**
 * Classifies every Phase 87J execution error safely without exposing raw SQL,
 * stack traces, tokens, internal details, or idempotency keys.
 */
export function classifyProvisioningExecutionError(
  error: unknown,
  options?: {
    activeIdempotencyKey?: string | null;
    authState?: PlatformAuthState;
  }
): ProvisioningExecutionErrorState {
  const activeKey = options?.activeIdempotencyKey ?? null;
  const authState = options?.authState;

  if (error instanceof PlatformApiError) {
    const upperCode = String(error.code || '').toUpperCase();
    const fieldErrors: Array<{ field: string; message: string }> = [];
    if (error.errors && typeof error.errors === 'object') {
      for (const [field, messages] of Object.entries(error.errors)) {
        const first = Array.isArray(messages)
          ? messages.find((m) => typeof m === 'string' && m.trim().length > 0)
          : undefined;
        if (first) {
          fieldErrors.push({
            field: sanitizeExecutionText(field, activeKey),
            message: sanitizeExecutionText(first, activeKey),
          });
        }
      }
    }

    if (error.isCancelled()) {
      return {
        kind: 'aborted',
        title: 'Request Cancelled',
        message:
          'The provisioning request was cancelled locally before completing.',
        statusCode: 499,
        code: error.code,
        isUncertainOutcome: false,
        isConflictBlocked: false,
        requiresHistoryVerification: false,
        canRetrySameKey: false,
        isDeterministicFailure: false,
        fieldErrors: [],
      };
    }

    if (error.statusCode === 400) {
      return {
        kind: 'bad_request',
        title: 'Request Rejected (HTTP 400)',
        message:
          sanitizeExecutionText(error.message, activeKey) ||
          'The provisioning request could not be processed due to an invalid request format.',
        statusCode: 400,
        code: error.code,
        isUncertainOutcome: false,
        isConflictBlocked: false,
        requiresHistoryVerification: false,
        canRetrySameKey: false,
        isDeterministicFailure: true,
        fieldErrors,
      };
    }

    if (error.statusCode === 401) {
      if (error.retrySkipped) {
        return {
          kind: 'session_refreshed_retry',
          title: 'Session Refreshed — Action Required',
          message:
            'Your platform session was refreshed, and the provisioning POST was not replayed automatically. Verify provisioning history or manually retry with the same attempt key.',
          statusCode: 401,
          code: error.code,
          isUncertainOutcome: true,
          isConflictBlocked: false,
          requiresHistoryVerification: true,
          canRetrySameKey: true,
          isDeterministicFailure: false,
          fieldErrors: [],
        };
      }
      if (authState === 'AUTHENTICATED') {
        return {
          kind: 'session_refresh_failed',
          title: 'Session Refresh Failed',
          message:
            'Unable to refresh your platform session. Verify provisioning history before retrying after re-authenticating.',
          statusCode: 401,
          code: error.code,
          isUncertainOutcome: true,
          isConflictBlocked: false,
          requiresHistoryVerification: true,
          canRetrySameKey: false,
          isDeterministicFailure: false,
          fieldErrors: [],
        };
      }
      return {
        kind: 'auth_expired',
        title: 'Authentication Expired',
        message:
          'Your platform session expired. Sign in again and check provisioning history before attempting execution.',
        statusCode: 401,
        code: error.code,
        isUncertainOutcome: false,
        isConflictBlocked: false,
        requiresHistoryVerification: false,
        canRetrySameKey: false,
        isDeterministicFailure: true,
        fieldErrors: [],
      };
    }

    if (error.statusCode === 403 && error.isCsrfError()) {
      return {
        kind: 'csrf_error',
        title: 'Security Verification Failed (CSRF)',
        message:
          'Your CSRF security token was missing, expired, or invalid. No provisioning request was executed and no automatic replay occurred. Refresh the page to renew your security cookie.',
        statusCode: 403,
        code: error.getCsrfReasonCode() ?? error.code,
        isUncertainOutcome: false,
        isConflictBlocked: false,
        requiresHistoryVerification: false,
        canRetrySameKey: false,
        isDeterministicFailure: true,
        fieldErrors: [],
      };
    }

    if (error.statusCode === 403) {
      return {
        kind: 'permission_denied',
        title: 'Not Authorized (HTTP 403)',
        message: `You are not authorized to execute real tenant provisioning. The backend strictly requires ${PROVISIONING_EXECUTE_PERMISSION}.`,
        statusCode: 403,
        code: error.code,
        isUncertainOutcome: false,
        isConflictBlocked: false,
        requiresHistoryVerification: false,
        canRetrySameKey: false,
        isDeterministicFailure: true,
        fieldErrors: [],
      };
    }

    if (error.statusCode === 404) {
      return {
        kind: 'not_found',
        title: 'Organization Not Found (HTTP 404)',
        message:
          'The target organization or tenant could not be found, or it is no longer accessible.',
        statusCode: 404,
        code: error.code,
        isUncertainOutcome: false,
        isConflictBlocked: false,
        requiresHistoryVerification: false,
        canRetrySameKey: false,
        isDeterministicFailure: true,
        fieldErrors: [],
      };
    }

    if (error.statusCode === 409 && upperCode === 'IDEMPOTENCY_IN_PROGRESS') {
      return {
        kind: 'idempotency_in_progress',
        title: 'Execution Already In Progress',
        message:
          'Another provisioning execution for this organization or attempt key is still being processed by the backend. Do not submit a new request — wait a moment and verify provisioning history.',
        statusCode: 409,
        code: upperCode,
        isUncertainOutcome: true,
        isConflictBlocked: false,
        requiresHistoryVerification: true,
        canRetrySameKey: false,
        isDeterministicFailure: false,
        fieldErrors: [],
      };
    }

    if (error.statusCode === 409 && upperCode === 'IDEMPOTENCY_KEY_CONFLICT') {
      return {
        kind: 'idempotency_key_conflict',
        title: 'Idempotency Key Conflict — Execution Blocked',
        message:
          'The backend reported that this attempt key conflicts with a different request payload. Further execution is blocked until provisioning history and organization state are verified.',
        statusCode: 409,
        code: upperCode,
        isUncertainOutcome: true,
        isConflictBlocked: true,
        requiresHistoryVerification: true,
        canRetrySameKey: false,
        isDeterministicFailure: false,
        fieldErrors: [],
      };
    }

    if (error.statusCode === 409) {
      return {
        kind: 'conflict',
        title: 'Provisioning Conflict (HTTP 409)',
        message:
          sanitizeExecutionText(error.message, activeKey) ||
          'The organization state conflicts with this provisioning request. Review the organization status and subscription before trying again.',
        statusCode: 409,
        code: error.code,
        isUncertainOutcome: false,
        isConflictBlocked: false,
        requiresHistoryVerification: false,
        canRetrySameKey: false,
        isDeterministicFailure: true,
        fieldErrors,
      };
    }

    if (error.statusCode === 422 || upperCode === 'VALIDATION_ERROR') {
      return {
        kind: 'validation_error',
        title: 'Validation Failed (HTTP 422)',
        message:
          sanitizeExecutionText(error.message, activeKey) ||
          'The backend rejected the provisioning request due to validation or domain constraints.',
        statusCode: error.statusCode,
        code: error.code,
        isUncertainOutcome: false,
        isConflictBlocked: false,
        requiresHistoryVerification: false,
        canRetrySameKey: false,
        isDeterministicFailure: true,
        fieldErrors,
      };
    }

    if (error.statusCode === 429) {
      return {
        kind: 'rate_limited',
        title: 'Rate Limit Reached (HTTP 429)',
        message: error.retryAfterSeconds
          ? `Too many requests. Wait ${error.retryAfterSeconds} seconds before trying again.`
          : 'Too many requests. Please wait a moment before trying again.',
        statusCode: 429,
        code: error.code,
        isUncertainOutcome: false,
        isConflictBlocked: false,
        requiresHistoryVerification: false,
        canRetrySameKey: false,
        isDeterministicFailure: true,
        fieldErrors: [],
      };
    }

    if (error.isInvalidResponse()) {
      return {
        kind: 'invalid_response_uncertain',
        title: 'Unknown — Verification Required (Invalid Response)',
        message:
          'The backend response failed strict execution contract validation. Provisioning may already have committed — do not assume failure or rollback. Verify provisioning history before any new attempt.',
        statusCode: 502,
        code: 'INVALID_RESPONSE',
        isUncertainOutcome: true,
        isConflictBlocked: false,
        requiresHistoryVerification: true,
        canRetrySameKey: false,
        isDeterministicFailure: false,
        fieldErrors: [],
      };
    }

    if (error.isTimeout() || error.isNetworkError()) {
      return {
        kind: 'network_uncertain',
        title: 'Unknown — Verification Required',
        message: error.isTimeout()
          ? 'The request timed out before a confirmation response arrived. Do not assume rollback — provisioning may still have completed. Verify provisioning history first, or retry only with the same attempt key.'
          : 'A network interruption prevented receiving the backend response. Do not assume failure or rollback — verify provisioning history first, or retry only with the same attempt key.',
        statusCode: error.statusCode,
        code: error.code,
        isUncertainOutcome: true,
        isConflictBlocked: false,
        requiresHistoryVerification: true,
        canRetrySameKey: true,
        isDeterministicFailure: false,
        fieldErrors: [],
      };
    }

    if (error.isServerError()) {
      return {
        kind: 'server_error',
        title: 'Provisioning Server Error (HTTP 500)',
        message:
          'The server reported an internal error while executing provisioning. Check provisioning history to verify the recorded outcome before attempting any new execution.',
        statusCode: error.statusCode,
        code: error.code,
        isUncertainOutcome: true,
        isConflictBlocked: false,
        requiresHistoryVerification: true,
        canRetrySameKey: false,
        isDeterministicFailure: false,
        fieldErrors: [],
      };
    }
  }

  return {
    kind: 'network_uncertain',
    title: 'Unknown — Verification Required',
    message:
      'An unexpected error interrupted provisioning confirmation. Do not assume failure or rollback — verify provisioning history before starting another attempt.',
    isUncertainOutcome: true,
    isConflictBlocked: false,
    requiresHistoryVerification: true,
    canRetrySameKey: false,
    isDeterministicFailure: false,
    fieldErrors: [],
  };
}

function getJobStatusBadgeVariant(status: string): DryRunBadgeVariant {
  switch (status.toUpperCase()) {
    case 'COMPLETED':
      return 'success';
    case 'IN_PROGRESS':
    case 'PENDING':
      return 'info';
    case 'COMPENSATING':
    case 'COMPENSATED':
      return 'warning';
    case 'FAILED':
      return 'error';
    default:
      return 'neutral';
  }
}

function getSubscriptionSetupMeta(
  status: ProvisioningExecutionSubscriptionSetupStatus
): {
  label: string;
  badgeVariant: DryRunBadgeVariant;
  description: string;
} {
  if (status === 'COMMERCIAL_CONFIGURED') {
    return {
      label: 'Commercial Configured',
      badgeVariant: 'success',
      description:
        'An existing commercial subscription profile was preserved without modification. Provisioning did not create a new subscription, invoice, or payment.',
    };
  }
  return {
    label: 'Pending Commercial Setup',
    badgeVariant: 'warning',
    description:
      'Only the baseline entitlement subscription row is configured. Commercial subscription creation, invoicing, and payment processing are separate workflows.',
  };
}

function formatDispatchActionLabel(
  action: ProvisioningOwnerInvitationDispatchAction
): string {
  switch (action) {
    case 'SCHEDULED':
      return 'Scheduled for post-commit email dispatch';
    case 'RECOVERY_ELIGIBLE':
      return 'Eligible for post-commit dispatch recovery';
    case 'ALREADY_SENT':
      return 'Pending invitation already dispatched';
    case 'IN_FLIGHT':
      return 'Dispatch currently in flight';
    case 'ACCEPTED':
      return 'Owner invitation already accepted';
    case 'MISSING':
      return 'No invitation record present';
    case 'MAX_RETRIES_EXCEEDED':
      return 'Dispatch max retries exceeded';
    case 'EXPIRED_OR_REVOKED':
      return 'Existing invitation expired or revoked';
  }
}

function pushDetail(
  details: ExecutionStageDetailItem[],
  label: string,
  value: string | null,
  mono = false
) {
  if (value !== null && value !== '') {
    details.push({ label, value, mono });
  }
}

function buildExecutionStageDetails(
  detailsObj: ProvisioningExecutionResponseDto['stageLogs'][number]['details']
): ExecutionStageDetailItem[] {
  const details: ExecutionStageDetailItem[] = [];
  if (detailsObj.lifecycleStatus) {
    pushDetail(details, 'Lifecycle Status', detailsObj.lifecycleStatus, true);
  }
  if (typeof detailsObj.onboardingRowCreated === 'boolean') {
    pushDetail(
      details,
      'Onboarding Record Created',
      detailsObj.onboardingRowCreated ? 'Yes' : 'No'
    );
  }
  if (typeof detailsObj.settingsRowCreated === 'boolean') {
    pushDetail(
      details,
      'Settings Record Created',
      detailsObj.settingsRowCreated ? 'Yes' : 'No'
    );
  }
  if (typeof detailsObj.campusesCount === 'number') {
    pushDetail(details, 'Campuses', String(detailsObj.campusesCount), true);
  }
  if (detailsObj.createdCampusId) {
    pushDetail(details, 'Created Campus ID', detailsObj.createdCampusId, true);
  }
  if (detailsObj.planId) {
    pushDetail(details, 'Plan ID', detailsObj.planId, true);
  }
  if (detailsObj.baselineSubscriptionStatus) {
    pushDetail(
      details,
      'Baseline Subscription Status',
      detailsObj.baselineSubscriptionStatus,
      true
    );
  }
  if (typeof detailsObj.baselineSubscriptionCreated === 'boolean') {
    pushDetail(
      details,
      'Baseline Subscription Created',
      detailsObj.baselineSubscriptionCreated ? 'Yes' : 'No'
    );
  }
  if (typeof detailsObj.commercialSubscriptionCreated === 'boolean') {
    pushDetail(
      details,
      'Commercial Subscription Created',
      detailsObj.commercialSubscriptionCreated ? 'Yes' : 'No'
    );
  }
  if (typeof detailsObj.hasCommercialSubscription === 'boolean') {
    pushDetail(
      details,
      'Commercial Subscription Exists',
      detailsObj.hasCommercialSubscription ? 'Yes' : 'No'
    );
  }
  if (detailsObj.subscriptionSetupStatus) {
    pushDetail(
      details,
      'Subscription Setup Status',
      detailsObj.subscriptionSetupStatus,
      true
    );
  }
  if (typeof detailsObj.provisionedRoleCount === 'number') {
    pushDetail(
      details,
      'Provisioned Roles',
      String(detailsObj.provisionedRoleCount),
      true
    );
  }
  if (typeof detailsObj.authzEpoch === 'number') {
    pushDetail(details, 'Authz Epoch', String(detailsObj.authzEpoch), true);
  }
  if (typeof detailsObj.studentConfigTenantDefaultExists === 'boolean') {
    pushDetail(
      details,
      'Student Numbering Policy',
      detailsObj.studentConfigTenantDefaultExists ? 'Present' : 'Missing'
    );
  }
  if (typeof detailsObj.staffConfigTenantDefaultExists === 'boolean') {
    pushDetail(
      details,
      'Staff Numbering Policy',
      detailsObj.staffConfigTenantDefaultExists ? 'Present' : 'Missing'
    );
  }
  if (typeof detailsObj.ownerInvitationsCount === 'number') {
    pushDetail(
      details,
      'Owner Invitations Count',
      String(detailsObj.ownerInvitationsCount),
      true
    );
  }
  if (detailsObj.ownerInvitationDispatchAction) {
    pushDetail(
      details,
      'Invitation Dispatch Action',
      detailsObj.ownerInvitationDispatchAction,
      true
    );
  }
  if (detailsObj.ownerInvitationDispatchStatus) {
    pushDetail(
      details,
      'Invitation Dispatch Status',
      detailsObj.ownerInvitationDispatchStatus,
      true
    );
  }
  if (typeof detailsObj.completenessScore === 'number') {
    pushDetail(
      details,
      'Readiness Score',
      `${detailsObj.completenessScore}%`,
      true
    );
  }
  if (typeof detailsObj.readyForActivation === 'boolean') {
    pushDetail(
      details,
      'Ready For Activation',
      detailsObj.readyForActivation ? 'Yes' : 'No'
    );
  }
  if (typeof detailsObj.missingRequiredCount === 'number') {
    pushDetail(
      details,
      'Missing Required Items',
      String(detailsObj.missingRequiredCount),
      true
    );
  }
  return details;
}

/**
 * Maps a strictly validated Phase 87J execution DTO into an honest UI view model.
 * Never fabricates missing stages, subscription states, or active organization state.
 */
export function mapProvisioningExecutionDto(
  dto: ProvisioningExecutionResponseDto,
  meta: { httpStatus: number; headerReplayed: boolean }
): ProvisioningExecutionViewModel {
  const subMeta = getSubscriptionSetupMeta(dto.subscriptionSetupStatus);
  const stages: ExecutionStageLogViewModel[] = dto.stageLogs.map((log) => ({
    id: log.id,
    stageNumber: log.stageNumber,
    stageKey: log.stageKey,
    stageLabel: formatEnumLabel(log.stageKey),
    attemptNumber: log.attemptNumber,
    status: log.status,
    statusBadgeVariant: getJobStatusBadgeVariant(log.status),
    compensationStatus: log.compensationStatus,
    details: buildExecutionStageDetails(log.details),
    errorMessage: log.errorMessage ? sanitizeExecutionText(log.errorMessage) : null,
    executedAt: log.executedAt,
  }));

  return {
    jobId: dto.job.id,
    tenantId: dto.job.tenantId,
    status: dto.job.status,
    statusLabel: formatEnumLabel(dto.job.status),
    statusBadgeVariant: getJobStatusBadgeVariant(dto.job.status),
    currentStage: dto.job.currentStage,
    totalStages: dto.job.totalStages,
    attemptCount: dto.job.attemptCount,
    planId: dto.planId,
    startedAt: dto.job.startedAt,
    completedAt: dto.job.completedAt,
    createdAt: dto.job.createdAt,
    httpStatus: meta.httpStatus,
    idempotentReplay: Boolean(dto.idempotentReplay || meta.headerReplayed),
    commercialSubscriptionCreated: false,
    hasCommercialSubscription: dto.hasCommercialSubscription,
    subscriptionSetupStatus: dto.subscriptionSetupStatus,
    subscriptionSetupLabel: subMeta.label,
    subscriptionSetupBadgeVariant: subMeta.badgeVariant,
    subscriptionSetupDescription: subMeta.description,
    baselineSubscriptionStatus: dto.baselineSubscriptionStatus,
    readiness: {
      scorePercent: dto.readiness.scorePercent,
      isReadyForActivation: dto.readiness.isReadyForActivation,
      canAutoActivate: false,
      missingRequiredItems: dto.readiness.missingRequiredItems.map((item) =>
        sanitizeExecutionText(item)
      ),
    },
    ownerInvitationDispatch: {
      action: dto.ownerInvitationDispatch.action,
      actionLabel: formatDispatchActionLabel(dto.ownerInvitationDispatch.action),
      dispatchStatus: dto.ownerInvitationDispatch.dispatchStatus,
      dispatchStatusLabel: dto.ownerInvitationDispatch.dispatchStatus
        ? formatEnumLabel(dto.ownerInvitationDispatch.dispatchStatus)
        : 'None',
    },
    stages,
  };
}

/**
 * Evaluates sanitized provisioning history to verify an uncertain execution
 * attempt honestly. Never fabricates certainty when history cannot establish
 * a definitive completed or failed job for the current attempt.
 */
export function evaluateProvisioningHistoryVerification(params: {
  history: PlatformProvisioningHistoryDto;
  snapshot: ProvisioningHistoryBaselineSnapshot | null;
  expectedTenantId: string;
  verifiedAt?: string;
}): ProvisioningHistoryVerificationResult {
  const verifiedAt = params.verifiedAt ?? new Date().toISOString();
  const normalizedExpected = params.expectedTenantId.trim().toLowerCase();
  const tenantJobs = params.history.jobs.filter(
    (job) => job.tenantId.toLowerCase() === normalizedExpected
  );

  const knownIds = new Set(
    params.snapshot?.baselineLoaded ? params.snapshot.knownJobIds : []
  );
  const submittedAtMs = params.snapshot?.submittedAtMs ?? null;
  const clockSkewMs = 5_000;

  const isCandidateForAttempt = (
    job: PlatformProvisioningHistoryDto['jobs'][number]
  ): boolean => {
    if (params.snapshot?.baselineLoaded && !knownIds.has(job.id)) {
      return true;
    }
    if (
      params.snapshot?.baselineLoaded &&
      job.id === params.snapshot.latestJobId &&
      params.snapshot.latestJobAttemptCount !== null &&
      job.attemptCount > params.snapshot.latestJobAttemptCount
    ) {
      return true;
    }
    if (submittedAtMs !== null) {
      const timestamps = [job.completedAt, job.updatedAt, job.startedAt, job.createdAt]
        .filter((v): v is string => typeof v === 'string' && v.length > 0)
        .map((v) => Date.parse(v))
        .filter((ms) => !Number.isNaN(ms));
      if (timestamps.some((ms) => ms >= submittedAtMs - clockSkewMs)) {
        return true;
      }
    }
    return false;
  };

  const toMatchedJob = (job: PlatformProvisioningHistoryDto['jobs'][number]) => ({
    id: job.id,
    status: job.status.toUpperCase(),
    currentStage: job.currentStage,
    totalStages: job.totalStages,
    attemptCount: job.attemptCount,
    requestedPlanId: job.requestedPlanId ?? null,
    lastErrorCode: job.lastErrorCode ?? null,
    lastErrorMessage: job.lastErrorMessage
      ? sanitizeExecutionText(job.lastErrorMessage)
      : null,
    startedAt: job.startedAt ?? null,
    completedAt: job.completedAt ?? null,
    createdAt: job.createdAt,
  });

  const inProgressJob = tenantJobs.find(
    (job) => job.status.toUpperCase() === 'IN_PROGRESS'
  );
  if (inProgressJob) {
    return {
      status: 'still_in_progress',
      title: 'Execution Still In Progress',
      message:
        'Provisioning history shows an active IN_PROGRESS job for this organization. Keep execution blocked, wait a moment, and verify history again.',
      verifiedAt,
      matchedJob: toMatchedJob(inProgressJob),
    };
  }

  const candidateCompleted = tenantJobs.find(
    (job) =>
      job.status.toUpperCase() === 'COMPLETED' && isCandidateForAttempt(job)
  );
  if (candidateCompleted) {
    return {
      status: 'verified_completed',
      title: 'Provisioning Completion Verified in History',
      message:
        'Provisioning history confirms a completed provisioning job for this organization. Organization details, readiness, and history have been refreshed. Provisioning completion does not automatically activate the organization.',
      verifiedAt,
      matchedJob: toMatchedJob(candidateCompleted),
    };
  }

  const candidateFailed = tenantJobs.find(
    (job) => job.status.toUpperCase() === 'FAILED' && isCandidateForAttempt(job)
  );
  if (candidateFailed) {
    return {
      status: 'verified_failed',
      title: 'Provisioning Failure Verified in History',
      message:
        'Provisioning history shows a sanitized FAILED job record for this attempt. Review the recorded error and organization state before starting a new intentional attempt.',
      verifiedAt,
      matchedJob: toMatchedJob(candidateFailed),
    };
  }

  return {
    status: 'inconclusive',
    title: 'Outcome Still Unconfirmed',
    message:
      'Provisioning history did not conclusively confirm completion or failure for this attempt. Execution remains blocked until the organization state can be verified safely.',
    verifiedAt,
    matchedJob: tenantJobs[0] ? toMatchedJob(tenantJobs[0]) : null,
  };
}
