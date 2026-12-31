/**
 * Pure permission, redaction, error classification, and DTO mapping utilities
 * for the Super Admin Provisioning Dry-Run Preview integration (Phase 87I).
 *
 * Security & data integrity rules:
 * - Strictly read-only preview — never mutates state or persists results.
 * - Never infers authorization from role names or legacy `tenants.provisioning.simulate`.
 * - Defensively scrubs SQL, stack traces, secrets, tokens, credentials, and unmasked
 *   email addresses while preserving already-masked invitation emails (`ab***@domain.tld`).
 * - Curates allowlisted safe `existingState` facts per stage — never dumps raw blobs.
 * - Never fabricates missing stage outcomes, defaults, or mock fallbacks.
 */

import {
  PROVISIONING_DRY_RUN_PERMISSION,
  type ProvisioningDryRunActionPriority,
  type ProvisioningDryRunOverallStatus,
  type ProvisioningDryRunResponseDto,
  type ProvisioningDryRunStageKey,
  type ProvisioningDryRunStageStatus,
  type ProvisioningDryRunSubscriptionSetupStatus,
} from '@/lib/api/contracts';
import { PlatformApiError } from '@/lib/api/dataSource';
import { hasPlatformPermission } from '@/lib/iam/rbac';
import { containsInternalErrorLeak } from '@/lib/overview/platformOverviewMapper';
import type { PlatformAuthState } from '@/lib/types/auth';

export { PROVISIONING_DRY_RUN_PERMISSION };

export const DRY_RUN_SAFETY_NOTICE_PRIMARY =
  'This is a read-only readiness preview. It does not create campuses, update onboarding, provision roles, create subscriptions, send invitations, or execute provisioning.';

export const DRY_RUN_SAFETY_NOTICE_SECONDARY =
  'Previewing readiness does not guarantee that a later provisioning operation will succeed. The actual operation must be separately authorized.';

export type DryRunPermissionStatus =
  | 'loading'
  | 'unavailable'
  | 'auth_expired'
  | 'denied'
  | 'granted'
  | 'api_mode_required';

export interface DryRunPermissionResolution {
  status: DryRunPermissionStatus;
  canExecute: boolean;
  title: string | null;
  message: string | null;
}

export type DryRunErrorKind =
  | 'aborted'
  | 'bad_request'
  | 'auth_expired'
  | 'session_refreshed_retry'
  | 'session_refresh_failed'
  | 'csrf_error'
  | 'permission_denied'
  | 'not_found'
  | 'validation_error'
  | 'rate_limited'
  | 'invalid_response'
  | 'network_error'
  | 'server_error';

export interface ProvisioningDryRunErrorState {
  kind: DryRunErrorKind;
  title: string;
  message: string;
  statusCode?: number;
  code?: string;
  canManuallyRetry: boolean;
}

export type DryRunBadgeVariant =
  | 'success'
  | 'warning'
  | 'error'
  | 'info'
  | 'neutral';

export interface DryRunFindingViewModel {
  code: string;
  stageKey: ProvisioningDryRunStageKey;
  stageDisplayName: string;
  message: string;
}

export interface DryRunActionViewModel {
  code: string;
  stageKey: ProvisioningDryRunStageKey;
  stageDisplayName: string;
  action: string;
  priority: ProvisioningDryRunActionPriority;
  priorityBadgeVariant: DryRunBadgeVariant;
}

export interface DryRunDetailItem {
  label: string;
  value: string;
  mono?: boolean;
}

export interface DryRunStageViewModel {
  stageNumber: number;
  stageKey: ProvisioningDryRunStageKey;
  displayName: string;
  evaluationStatus: ProvisioningDryRunStageStatus;
  statusLabel: string;
  statusBadgeVariant: DryRunBadgeVariant;
  summary: string;
  predictedOutcome: string;
  details: DryRunDetailItem[];
  blockers: DryRunFindingViewModel[];
  warnings: DryRunFindingViewModel[];
  recommendedActions: DryRunActionViewModel[];
}

export interface ProvisioningDryRunViewModel {
  simulationId: string;
  tenantId: string;
  organizationName: string;
  evaluatedAt: string;
  simulationStatus: ProvisioningDryRunOverallStatus;
  simulationStatusLabel: string;
  simulationStatusBadgeVariant: DryRunBadgeVariant;
  simulationStatusDescription: string;
  scorePercent: number;
  isReadyForActivation: boolean;
  missingRequiredItems: string[];
  canProceed: boolean;
  canProceedLabel: string;
  blockerCount: number;
  warningCount: number;
  subscriptionSetupStatus: ProvisioningDryRunSubscriptionSetupStatus;
  subscriptionSetupLabel: string;
  subscriptionSetupBadgeVariant: DryRunBadgeVariant;
  subscriptionSetupDescription: string;
  stageSummary: {
    readyCount: number;
    readyWithWarningsCount: number;
    blockedCount: number;
    notApplicableCount: number;
  };
  stages: DryRunStageViewModel[];
  blockers: DryRunFindingViewModel[];
  warnings: DryRunFindingViewModel[];
  recommendedActions: DryRunActionViewModel[];
  assumptions: string[];
  sideEffects: false;
}

const SECRET_OR_CREDENTIAL_PATTERNS = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\b(tokenHash|token_hash|dispatchClaimToken|dispatch_claim_token|passwordHash|password_hash|password|smtp_pass|smtp_user|smtp_host|api_key|apikey|secret|idempotencyKey|idempotency_key)\s*[:=]\s*[^\s,;)]+/gi,
];

const EMAIL_TOKEN_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const MASKED_LOCAL_REGEX = /^[^@]{0,2}\*{2,}$/;

export function maskEmailForDisplay(rawEmail: string): string {
  const trimmed = rawEmail.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex === trimmed.length - 1) {
    return '***';
  }
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (MASKED_LOCAL_REGEX.test(local)) {
    return `${local}@${domain}`;
  }
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

export function formatSafeMaskedEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed === '***') return '***';
  if (!trimmed.includes('@')) return null;
  return maskEmailForDisplay(trimmed);
}

/**
 * Scrubs internal leaks, SQL, stack traces, secrets, tokens, and unmasked emails
 * from dry-run text while preserving already-masked emails (`ab***@domain.tld`).
 */
export function sanitizeDryRunText(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (containsInternalErrorLeak(trimmed)) {
    return 'Internal diagnostic details were redacted for security.';
  }
  let sanitized = trimmed;
  for (const pattern of SECRET_OR_CREDENTIAL_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[REDACTED]');
  }
  sanitized = sanitized.replace(EMAIL_TOKEN_REGEX, (match) =>
    maskEmailForDisplay(match)
  );
  return sanitized;
}

/**
 * Resolves dry-run authorization strictly from the authenticated platform
 * permission snapshot. Never infers permission from role names and never
 * accepts legacy `tenants.provisioning.simulate` as a substitute.
 */
export function resolveDryRunPermissionState(params: {
  isApiMode: boolean;
  authState: PlatformAuthState;
  hasSession: boolean;
  permissionIds: readonly string[] | null | undefined;
}): DryRunPermissionResolution {
  if (!params.isApiMode) {
    return {
      status: 'api_mode_required',
      canExecute: false,
      title: 'Live API Mode Required',
      message:
        'Provisioning dry-run previews only run against the live platform backend API. Mock simulation data is never substituted.',
    };
  }

  if (params.authState === 'INITIALIZING') {
    return {
      status: 'loading',
      canExecute: false,
      title: 'Authorization Loading',
      message:
        'Platform permission snapshot is still loading. Please wait before running a readiness preview.',
    };
  }

  if (params.authState === 'SESSION_EXPIRED') {
    return {
      status: 'auth_expired',
      canExecute: false,
      title: 'Authentication Expired',
      message:
        'Your platform session has expired. Sign in again to run a provisioning readiness preview.',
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
    PROVISIONING_DRY_RUN_PERMISSION
  );

  if (!allowed) {
    return {
      status: 'denied',
      canExecute: false,
      title: 'Permission Denied',
      message: `Your platform account does not include the ${PROVISIONING_DRY_RUN_PERMISSION} permission required to preview provisioning readiness.`,
    };
  }

  return {
    status: 'granted',
    canExecute: true,
    title: null,
    message: null,
  };
}

export function classifyProvisioningDryRunError(
  error: unknown,
  authState?: PlatformAuthState
): ProvisioningDryRunErrorState {
  if (error instanceof PlatformApiError) {
    if (error.isCancelled()) {
      return {
        kind: 'aborted',
        title: 'Preview Cancelled',
        message: 'The readiness preview request was cancelled before completing.',
        statusCode: 499,
        code: error.code,
        canManuallyRetry: false,
      };
    }

    if (error.statusCode === 401) {
      if (error.retrySkipped) {
        return {
          kind: 'session_refreshed_retry',
          title: 'Session Refreshed — Retry Preview',
          message:
            'Your platform session was refreshed. Because preview POST requests are never retried automatically, click Preview Provisioning Readiness again to run a new check.',
          statusCode: 401,
          code: error.code,
          canManuallyRetry: true,
        };
      }
      if (authState === 'AUTHENTICATED') {
        return {
          kind: 'session_refresh_failed',
          title: 'Session Refresh Failed',
          message:
            'Unable to refresh your platform session while running the readiness preview. Please retry or sign in again.',
          statusCode: 401,
          code: error.code,
          canManuallyRetry: true,
        };
      }
      return {
        kind: 'auth_expired',
        title: 'Authentication Expired',
        message:
          'Your platform session is missing or has expired. Sign in again to preview provisioning readiness.',
        statusCode: 401,
        code: error.code,
        canManuallyRetry: false,
      };
    }

    if (error.statusCode === 403 && error.isCsrfError()) {
      return {
        kind: 'csrf_error',
        title: 'Security Verification Failed (CSRF)',
        message:
          'Your CSRF security token was missing, expired, or invalid. Refresh the page to renew your security cookie before running the preview again. No automatic replay was attempted.',
        statusCode: 403,
        code: error.getCsrfReasonCode() ?? error.code,
        canManuallyRetry: false,
      };
    }

    if (error.statusCode === 403) {
      return {
        kind: 'permission_denied',
        title: 'Permission Denied',
        message: `The backend denied access to this readiness preview (HTTP 403). Confirm your platform account holds ${PROVISIONING_DRY_RUN_PERMISSION}.`,
        statusCode: 403,
        code: error.code,
        canManuallyRetry: false,
      };
    }

    if (error.statusCode === 404) {
      return {
        kind: 'not_found',
        title: 'Organization Not Found',
        message:
          'No organization record was found for this identifier, or it is no longer available.',
        statusCode: 404,
        code: error.code,
        canManuallyRetry: false,
      };
    }

    if (error.statusCode === 400) {
      return {
        kind: 'bad_request',
        title: 'Malformed Request',
        message:
          'The readiness preview request was rejected as malformed. Please retry or contact a platform administrator.',
        statusCode: 400,
        code: error.code,
        canManuallyRetry: true,
      };
    }

    if (error.statusCode === 422 || error.code === 'VALIDATION_ERROR') {
      return {
        kind: 'validation_error',
        title: 'Validation Error',
        message:
          'The backend could not validate the readiness preview request parameters.',
        statusCode: error.statusCode,
        code: error.code,
        canManuallyRetry: false,
      };
    }

    if (error.statusCode === 429) {
      return {
        kind: 'rate_limited',
        title: 'Rate Limit Reached',
        message: error.retryAfterSeconds
          ? `Too many preview requests. Wait ${error.retryAfterSeconds} seconds before trying again.`
          : 'Too many preview requests. Please wait a moment and try again.',
        statusCode: 429,
        code: error.code,
        canManuallyRetry: true,
      };
    }

    if (error.isInvalidResponse()) {
      return {
        kind: 'invalid_response',
        title: 'Invalid Preview Response',
        message:
          'The backend response failed strict dry-run contract validation and was rejected for safety.',
        statusCode: 502,
        code: error.code,
        canManuallyRetry: true,
      };
    }

    if (error.isTimeout()) {
      return {
        kind: 'network_error',
        title: 'Preview Request Timed Out',
        message:
          'The readiness preview took too long to respond. Click Retry Preview to run a new read-only check.',
        statusCode: 408,
        code: error.code,
        canManuallyRetry: true,
      };
    }

    if (error.isNetworkError()) {
      return {
        kind: 'network_error',
        title: 'Network or Service Unavailable',
        message:
          'Unable to reach the platform service for this readiness preview. Check connectivity and try again.',
        statusCode: error.statusCode,
        code: error.code,
        canManuallyRetry: true,
      };
    }

    if (error.isServerError()) {
      return {
        kind: 'server_error',
        title: 'Server Failure',
        message:
          'The platform server encountered an error while evaluating provisioning readiness. No changes were made.',
        statusCode: error.statusCode,
        code: error.code,
        canManuallyRetry: true,
      };
    }
  }

  return {
    kind: 'server_error',
    title: 'Preview Failed',
    message:
      'An unexpected error occurred while running the provisioning readiness preview. No changes were made.',
    canManuallyRetry: true,
  };
}

export function getOverallStatusMeta(status: ProvisioningDryRunOverallStatus): {
  label: string;
  badgeVariant: DryRunBadgeVariant;
  description: string;
} {
  switch (status) {
    case 'CLEAR_TO_PROCEED':
      return {
        label: 'Clear to Proceed',
        badgeVariant: 'success',
        description:
          'All eight stages reported zero blockers and zero warnings against the current persisted state.',
      };
    case 'PROCEED_WITH_WARNINGS':
      return {
        label: 'Proceed with Warnings',
        badgeVariant: 'warning',
        description:
          'Zero blocking issues were found, but non-blocking warnings or follow-up actions should be reviewed before any separately authorized operation.',
      };
    case 'BLOCKED':
      return {
        label: 'Blocked',
        badgeVariant: 'error',
        description:
          'One or more blocking conditions prevent safe execution. Resolve all blockers before considering real provisioning.',
      };
  }
}

export function getStageStatusMeta(status: ProvisioningDryRunStageStatus): {
  label: string;
  badgeVariant: DryRunBadgeVariant;
} {
  switch (status) {
    case 'READY':
      return { label: 'Ready', badgeVariant: 'success' };
    case 'READY_WITH_WARNINGS':
      return { label: 'Ready with Warnings', badgeVariant: 'warning' };
    case 'BLOCKED':
      return { label: 'Blocked', badgeVariant: 'error' };
    case 'NOT_APPLICABLE':
      return { label: 'Not Applicable', badgeVariant: 'neutral' };
  }
}

export function getSubscriptionSetupStatusMeta(
  status: ProvisioningDryRunSubscriptionSetupStatus
): {
  label: string;
  badgeVariant: DryRunBadgeVariant;
  description: string;
} {
  switch (status) {
    case 'COMMERCIAL_CONFIGURED':
      return {
        label: 'Commercial Configured',
        badgeVariant: 'success',
        description:
          'An active plan and commercial subscription profile exist.',
      };
    case 'PENDING_COMMERCIAL_SETUP':
      return {
        label: 'Pending Commercial Setup',
        badgeVariant: 'warning',
        description:
          'Baseline subscription exists for RBAC/entitlements, but no commercial billing profile has been created.',
      };
    case 'BASELINE_MISSING':
      return {
        label: 'Baseline Missing',
        badgeVariant: 'warning',
        description:
          'No baseline tenant subscription record or commercial profile exists yet.',
      };
    case 'INVALID_PLAN':
      return {
        label: 'Invalid Plan',
        badgeVariant: 'error',
        description:
          'The referenced subscription plan is missing, unrecognized, or not active.',
      };
  }
}

function getActionPriorityVariant(
  priority: ProvisioningDryRunActionPriority
): DryRunBadgeVariant {
  switch (priority) {
    case 'REQUIRED':
      return 'error';
    case 'RECOMMENDED':
      return 'warning';
    case 'INFORMATIONAL':
      return 'info';
  }
}

function asBoolLabel(value: unknown): string | null {
  if (typeof value !== 'boolean') return null;
  return value ? 'Yes' : 'No';
}

function asText(value: unknown): string | null {
  if (typeof value === 'string') {
    const clean = sanitizeDryRunText(value);
    return clean || null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function pushIfPresent(
  items: DryRunDetailItem[],
  label: string,
  value: string | null,
  mono = false
) {
  if (value !== null && value !== '') {
    items.push({ label, value, mono });
  }
}

/**
 * Curates strictly allowlisted, redacted display facts for each stage.
 * Never dumps raw `existingState` objects, emails, tokens, or secrets.
 */
function buildStageDetails(
  stageKey: ProvisioningDryRunStageKey,
  state: Record<string, unknown>
): DryRunDetailItem[] {
  const details: DryRunDetailItem[] = [];

  switch (stageKey) {
    case 'ORG_RECORD':
      pushIfPresent(details, 'Lifecycle Status', asText(state.lifecycleStatus), true);
      pushIfPresent(details, 'Institution Type', asText(state.institutionType), true);
      pushIfPresent(details, 'Profile Record', asBoolLabel(state.hasProfileRecord));
      pushIfPresent(details, 'Default Settings', asBoolLabel(state.hasDefaultSettingsRecord));
      pushIfPresent(details, 'Active Educational Levels', asText(state.activeEducationalLevelCount), true);
      pushIfPresent(details, 'Contact Email Present', asBoolLabel(state.hasContactEmail));
      pushIfPresent(details, 'Registration Review', asText(state.registrationReviewStatus), true);
      pushIfPresent(details, 'Latest Provisioning Job', asText(state.latestProvisioningJobStatus), true);
      pushIfPresent(details, 'Country / Currency', [asText(state.country), asText(state.currency)].filter(Boolean).join(' / ') || null, true);
      pushIfPresent(details, 'Timezone', asText(state.timezone), true);
      break;

    case 'ONBOARDING_STATE':
      pushIfPresent(details, 'Onboarding Record', asBoolLabel(state.onboardingStateExists));
      pushIfPresent(details, 'Current Step', asText(state.currentStepKey), true);
      pushIfPresent(
        details,
        'Stored Completion',
        typeof state.storedCompletionPercent === 'number'
          ? `${state.storedCompletionPercent}%`
          : null,
        true
      );
      pushIfPresent(
        details,
        'Computed Completion',
        typeof state.computedCompletionPercent === 'number'
          ? `${state.computedCompletionPercent}%`
          : null,
        true
      );
      pushIfPresent(details, 'Stored Ready Flag', asBoolLabel(state.storedIsReadyForActivation));
      pushIfPresent(details, 'Computed Ready Flag', asBoolLabel(state.computedIsReadyForActivation));
      break;

    case 'CAMPUSES_AND_SETTINGS':
      pushIfPresent(details, 'Total Campuses', asText(state.totalCampusCount), true);
      pushIfPresent(details, 'Active Campuses', asText(state.activeCampusCount), true);
      pushIfPresent(details, 'Main Campus Designated', asBoolLabel(state.hasMainCampus));
      pushIfPresent(details, 'Main Campus Code', asText(state.mainCampusCode), true);
      pushIfPresent(details, 'Main Campus Status', asText(state.mainCampusStatus), true);
      pushIfPresent(details, 'Org Campus Limit', asText(state.organizationMaxCampuses), true);
      pushIfPresent(details, 'Plan Campus Limit', asText(state.effectivePlanMaxCampuses), true);
      pushIfPresent(details, 'Localization Configured', asBoolLabel(state.localizationConfigured));
      pushIfPresent(details, 'Fallback Campus Needed', asBoolLabel(state.wouldCreateFallbackMainCampus));
      break;

    case 'SUBSCRIPTION_AND_ENTITLEMENTS':
      pushIfPresent(details, 'Canonical Plan', asText(state.canonicalPlanId), true);
      pushIfPresent(details, 'Catalog Plan Status', asText(state.planStatus), true);
      pushIfPresent(details, 'Setup Status', asText(state.subscriptionSetupStatus), true);
      pushIfPresent(details, 'Baseline Subscription', asBoolLabel(state.baselineSubscriptionExists));
      pushIfPresent(details, 'Baseline Status', asText(state.baselineSubscriptionStatus), true);
      pushIfPresent(details, 'Commercial Profile', asBoolLabel(state.commercialProfileExists));
      pushIfPresent(details, 'Deprecated Alias', asBoolLabel(state.isDeprecatedAlias));
      pushIfPresent(details, 'Active Add-ons', asText(state.activeAddonCount), true);
      pushIfPresent(
        details,
        'Mapped Plan Features',
        typeof state.mappedPlanFeatureCount === 'number' &&
          typeof state.expectedCanonicalFeatureCount === 'number'
          ? `${state.mappedPlanFeatureCount} / ${state.expectedCanonicalFeatureCount}`
          : null,
        true
      );
      pushIfPresent(details, 'Active Overrides', asText(state.activeEntitlementOverrideCount), true);
      break;

    case 'RBAC_ROLES_AND_POLICIES':
      pushIfPresent(details, 'Authz State Exists', asBoolLabel(state.authzStateExists));
      pushIfPresent(details, 'Authz Epoch', asText(state.authzEpoch), true);
      pushIfPresent(details, 'Existing Roles', asText(state.existingRoleCount), true);
      pushIfPresent(details, 'Active Roles', asText(state.activeRoleCount), true);
      pushIfPresent(
        details,
        'Canonical Roles Present',
        typeof state.presentCanonicalRoleCount === 'number' &&
          typeof state.expectedCanonicalRoleCount === 'number'
          ? `${state.presentCanonicalRoleCount} / ${state.expectedCanonicalRoleCount}`
          : null,
        true
      );
      pushIfPresent(details, 'Permission Drift Roles', asText(state.permissionDriftRoleCount), true);
      break;

    case 'NUMBERING_AND_BASELINE':
      pushIfPresent(details, 'Student Default Policy', asBoolLabel(state.studentConfigTenantDefaultExists));
      pushIfPresent(details, 'Student Sequences', asText(state.studentSequenceCount), true);
      pushIfPresent(details, 'Staff Default Policy', asBoolLabel(state.staffConfigTenantDefaultExists));
      pushIfPresent(details, 'Staff Sequences', asText(state.staffSequenceCount), true);
      pushIfPresent(details, 'Finance Sequences', asText(state.financeSequenceCount), true);
      pushIfPresent(details, 'Document Sequences', asText(state.documentSequenceCount), true);
      break;

    case 'OWNER_INVITATION': {
      pushIfPresent(details, 'Active Owner', asBoolLabel(state.hasActiveOwner));
      pushIfPresent(details, 'Active Primary Admin', asBoolLabel(state.hasActivePrimaryAdmin));
      pushIfPresent(details, 'Owner Active Membership', asBoolLabel(state.ownerHasActiveMembership));
      pushIfPresent(details, 'Owner RBAC Role', asBoolLabel(state.ownerHasActiveRbacRole));
      pushIfPresent(details, 'Invitations (Total)', asText(state.invitationsTotalCount), true);
      pushIfPresent(details, 'Pending Valid', asText(state.invitationsPendingValidCount), true);
      pushIfPresent(details, 'Accepted', asText(state.invitationsAcceptedCount), true);
      pushIfPresent(details, 'Expired / Revoked',
        typeof state.invitationsExpiredCount === 'number' &&
          typeof state.invitationsRevokedCount === 'number'
          ? `${state.invitationsExpiredCount} / ${state.invitationsRevokedCount}`
          : null,
        true
      );

      const latestInvite =
        state.latestInvitation &&
        typeof state.latestInvitation === 'object' &&
        !Array.isArray(state.latestInvitation)
          ? (state.latestInvitation as Record<string, unknown>)
          : null;
      if (latestInvite) {
        pushIfPresent(details, 'Latest Invite Status', asText(latestInvite.effectiveStatus), true);
        pushIfPresent(details, 'Latest Masked Recipient', formatSafeMaskedEmail(latestInvite.maskedEmail), true);
        pushIfPresent(details, 'Dispatch Status', asText(latestInvite.emailDispatchStatus), true);
        pushIfPresent(details, 'Dispatch Attempts', asText(latestInvite.dispatchAttemptCount), true);
        pushIfPresent(details, 'Dispatch Error Code', asText(latestInvite.dispatchLastErrorCode), true);
      }

      const emailProvider =
        state.emailProvider &&
        typeof state.emailProvider === 'object' &&
        !Array.isArray(state.emailProvider)
          ? (state.emailProvider as Record<string, unknown>)
          : null;
      if (emailProvider) {
        pushIfPresent(details, 'Email Provider Mode', asText(emailProvider.providerMode), true);
        if (typeof emailProvider.deliveryGuaranteed === 'boolean') {
          pushIfPresent(
            details,
            'Delivery Guaranteed',
            emailProvider.deliveryGuaranteed ? 'Yes' : 'No (informational only)'
          );
        }
      }
      break;
    }

    case 'READINESS_VERIFICATION':
      pushIfPresent(details, 'Read-Only Snapshot', asBoolLabel(state.usesReadOnlySnapshot));
      pushIfPresent(details, 'Auto-Activation Allowed', asBoolLabel(state.canAutoActivate));
      pushIfPresent(details, 'Organization Complete', asBoolLabel(state.organizationComplete));
      pushIfPresent(details, 'Campuses Ready', asBoolLabel(state.campusReady));
      pushIfPresent(details, 'Onboarding Ready', asBoolLabel(state.onboardingReady));
      pushIfPresent(details, 'Subscription Setup', asText(state.subscriptionSetupStatus), true);
      pushIfPresent(details, 'RBAC Ready', asBoolLabel(state.rbacReady));
      pushIfPresent(details, 'Numbering Ready', asBoolLabel(state.numberingReady));
      pushIfPresent(details, 'Owner Ready', asBoolLabel(state.ownerReady));
      break;
  }

  return details;
}

export function mapProvisioningDryRunDto(
  dto: ProvisioningDryRunResponseDto
): ProvisioningDryRunViewModel {
  const stageNameByKey = new Map<ProvisioningDryRunStageKey, string>(
    dto.stages.map((s) => [s.stageKey, s.displayName])
  );

  const mapFinding = (f: ProvisioningDryRunResponseDto['blockers'][number]): DryRunFindingViewModel => ({
    code: f.code,
    stageKey: f.stageKey,
    stageDisplayName: stageNameByKey.get(f.stageKey) ?? f.stageKey,
    message: sanitizeDryRunText(f.message),
  });

  const mapAction = (
    a: ProvisioningDryRunResponseDto['recommendedActions'][number]
  ): DryRunActionViewModel => ({
    code: a.code,
    stageKey: a.stageKey,
    stageDisplayName: stageNameByKey.get(a.stageKey) ?? a.stageKey,
    action: sanitizeDryRunText(a.action),
    priority: a.priority,
    priorityBadgeVariant: getActionPriorityVariant(a.priority),
  });

  const overallMeta = getOverallStatusMeta(dto.simulationStatus);
  const subSetupMeta = getSubscriptionSetupStatusMeta(
    dto.overallReadiness.subscriptionSetupStatus
  );

  return {
    simulationId: dto.simulationId,
    tenantId: dto.tenantId,
    organizationName: dto.organizationName,
    evaluatedAt: dto.evaluatedAt,
    simulationStatus: dto.simulationStatus,
    simulationStatusLabel: overallMeta.label,
    simulationStatusBadgeVariant: overallMeta.badgeVariant,
    simulationStatusDescription: overallMeta.description,
    scorePercent: dto.overallReadiness.scorePercent,
    isReadyForActivation: dto.overallReadiness.isReadyForActivation,
    missingRequiredItems: dto.overallReadiness.missingRequiredItems.map(
      sanitizeDryRunText
    ),
    canProceed: dto.canProceed,
    canProceedLabel: dto.canProceed ? 'Yes — No Blockers' : 'No — Blocked',
    blockerCount: dto.blockers.length,
    warningCount: dto.warnings.length,
    subscriptionSetupStatus: dto.overallReadiness.subscriptionSetupStatus,
    subscriptionSetupLabel: subSetupMeta.label,
    subscriptionSetupBadgeVariant: subSetupMeta.badgeVariant,
    subscriptionSetupDescription: subSetupMeta.description,
    stageSummary: { ...dto.overallReadiness.stageSummary },
    stages: dto.stages.map((stage) => {
      const stageMeta = getStageStatusMeta(stage.evaluationStatus);
      return {
        stageNumber: stage.stageNumber,
        stageKey: stage.stageKey,
        displayName: stage.displayName,
        evaluationStatus: stage.evaluationStatus,
        statusLabel: stageMeta.label,
        statusBadgeVariant: stageMeta.badgeVariant,
        summary: sanitizeDryRunText(stage.summary),
        predictedOutcome: sanitizeDryRunText(stage.predictedOutcome),
        details: buildStageDetails(stage.stageKey, stage.existingState),
        blockers: stage.blockers.map(mapFinding),
        warnings: stage.warnings.map(mapFinding),
        recommendedActions: stage.recommendedActions.map(mapAction),
      };
    }),
    blockers: dto.blockers.map(mapFinding),
    warnings: dto.warnings.map(mapFinding),
    recommendedActions: dto.recommendedActions.map(mapAction),
    assumptions: dto.assumptions.map(sanitizeDryRunText),
    sideEffects: false,
  };
}
