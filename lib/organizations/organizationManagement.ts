/**
 * Pure lifecycle rules, metadata patch builders, registration helpers, and
 * privacy-safe error sanitizers for Phase SA-03 Organization Management.
 *
 * Strictly aligned with verified backend source:
 * - `backend/src/modules/organization/organization.service.ts` (`ALLOWED_LIFECYCLE_TRANSITIONS`)
 * - `backend/src/modules/organization/organization.schemas.ts` (`platformTransitionLifecycleSchema`)
 * - `backend/src/modules/platform/platform.schemas.ts`:
 *     - `updatePlatformOrganizationSchema`
 *     - `createPlatformCampusSchema`
 *     - `createRegistrationReviewSchema`
 *     - `decideRegistrationReviewSchema`
 * - `backend/src/modules/platform/platform-provisioning-approvals-exceptions.repository.ts`:
 *     - Campus quota enforcement throws HTTP `403` (`ForbiddenError`).
 *     - Registration review `APPROVED`/`REJECTED` transitions `DRAFT`/`REGISTRATION_PENDING`.
 */

import {
  BACKEND_ORG_LIFECYCLE_STATUSES_UPPER,
  createPlatformCampusRequestSchema,
  decideRegistrationReviewRequestSchema,
  revokeOwnerInvitationRequestSchema,
  transitionOrganizationLifecycleRequestSchema,
  updatePlatformOrganizationMetadataRequestSchema,
  upsertRegistrationReviewRequestSchema,
  type BackendOrgLifecycleStatusUpper,
  type BackendRegistrationReviewDecision,
  type CreatePlatformCampusRequest,
  type DecideRegistrationReviewRequest,
  type RevokeOwnerInvitationRequest,
  type TransitionOrganizationLifecycleRequest,
  type UpdatePlatformOrganizationMetadataRequest,
  type UpsertRegistrationReviewRequest,
} from '@/lib/api/contracts';
import { PlatformApiError } from '@/lib/api/dataSource';
import type { OrganizationDetailViewModel } from '@/lib/organizations/organizationDetailsMapper';
import {
  containsInternalErrorLeak,
  sanitizeOverviewError,
  type SanitizedOverviewError,
} from '@/lib/overview/platformOverviewMapper';

/**
 * Exact mirror of `ALLOWED_LIFECYCLE_TRANSITIONS` from
 * `backend/src/modules/organization/organization.service.ts:79-103`.
 * Backend remains authoritative; this table only drives valid UI options.
 */
export const ALLOWED_ORGANIZATION_LIFECYCLE_TRANSITIONS: Readonly<
  Record<BackendOrgLifecycleStatusUpper, readonly BackendOrgLifecycleStatusUpper[]>
> = {
  DRAFT: ['REGISTRATION_PENDING', 'ONBOARDING_IN_PROGRESS', 'CANCELLED'],
  REGISTRATION_PENDING: ['ONBOARDING_IN_PROGRESS', 'DRAFT', 'CANCELLED'],
  ONBOARDING_IN_PROGRESS: [
    'AWAITING_CONFIGURATION',
    'AWAITING_ACTIVATION',
    'TRIAL',
    'ACTIVE',
    'CANCELLED',
  ],
  AWAITING_CONFIGURATION: [
    'AWAITING_ACTIVATION',
    'ONBOARDING_IN_PROGRESS',
    'TRIAL',
    'ACTIVE',
    'CANCELLED',
  ],
  AWAITING_ACTIVATION: ['TRIAL', 'ACTIVE', 'AWAITING_CONFIGURATION', 'CANCELLED'],
  TRIAL: ['ACTIVE', 'SUSPENDED', 'CANCELLATION_PENDING', 'CANCELLED'],
  ACTIVE: ['SUSPENDED', 'CANCELLATION_PENDING', 'ARCHIVED'],
  SUSPENDED: ['ACTIVE', 'TRIAL', 'CANCELLATION_PENDING', 'CANCELLED', 'ARCHIVED'],
  CANCELLATION_PENDING: ['ACTIVE', 'CANCELLED'],
  CANCELLED: ['ARCHIVED', 'CLOSED'],
  ARCHIVED: ['ACTIVE', 'CLOSED'],
  CLOSED: [],
};

const LIFECYCLE_UPPER_SET = new Set<string>(BACKEND_ORG_LIFECYCLE_STATUSES_UPPER);

export interface LifecycleTransitionOptionMeta {
  targetStatus: BackendOrgLifecycleStatusUpper;
  label: string;
  actionLabel: string;
  description: string;
  impactWarning: string | null;
  variant: 'primary' | 'warning' | 'danger';
  requiresConfirmationCheck: boolean;
  supportsEffectiveAt: boolean;
  requiresMainCampusFromPreActivation: boolean;
}

const LIFECYCLE_TRANSITION_META: Readonly<
  Record<BackendOrgLifecycleStatusUpper, Omit<LifecycleTransitionOptionMeta, 'targetStatus'>>
> = {
  DRAFT: {
    label: 'Draft',
    actionLabel: 'Return to Draft',
    description: 'Stages the organization as an internal draft prior to review or onboarding.',
    impactWarning: null,
    variant: 'primary',
    requiresConfirmationCheck: false,
    supportsEffectiveAt: false,
    requiresMainCampusFromPreActivation: false,
  },
  REGISTRATION_PENDING: {
    label: 'Registration Pending',
    actionLabel: 'Submit for Registration Review',
    description: 'Marks the organization as pending platform registration review.',
    impactWarning: null,
    variant: 'primary',
    requiresConfirmationCheck: false,
    supportsEffectiveAt: false,
    requiresMainCampusFromPreActivation: false,
  },
  ONBOARDING_IN_PROGRESS: {
    label: 'Onboarding In Progress',
    actionLabel: 'Move to Onboarding',
    description: 'Allows guided institutional onboarding and setup steps to proceed.',
    impactWarning: null,
    variant: 'primary',
    requiresConfirmationCheck: false,
    supportsEffectiveAt: false,
    requiresMainCampusFromPreActivation: false,
  },
  AWAITING_CONFIGURATION: {
    label: 'Awaiting Configuration',
    actionLabel: 'Mark Awaiting Configuration',
    description: 'Indicates core setup awaits tenant configuration prior to activation.',
    impactWarning: null,
    variant: 'primary',
    requiresConfirmationCheck: false,
    supportsEffectiveAt: false,
    requiresMainCampusFromPreActivation: false,
  },
  AWAITING_ACTIVATION: {
    label: 'Awaiting Activation',
    actionLabel: 'Mark Awaiting Activation',
    description: 'Places the organization in the final review queue prior to live access.',
    impactWarning: null,
    variant: 'primary',
    requiresConfirmationCheck: false,
    supportsEffectiveAt: false,
    requiresMainCampusFromPreActivation: false,
  },
  TRIAL: {
    label: 'Trial',
    actionLabel: 'Start / Restore Trial',
    description: 'Enables tenant portal access under trial lifecycle status.',
    impactWarning: 'From pre-activation states, backend requires at least one non-archived main campus.',
    variant: 'primary',
    requiresConfirmationCheck: false,
    supportsEffectiveAt: false,
    requiresMainCampusFromPreActivation: true,
  },
  ACTIVE: {
    label: 'Active',
    actionLabel: 'Activate / Restore',
    description: 'Grants full operational access for authorized tenant users.',
    impactWarning: 'From pre-activation states, backend requires at least one non-archived main campus.',
    variant: 'primary',
    requiresConfirmationCheck: false,
    supportsEffectiveAt: false,
    requiresMainCampusFromPreActivation: true,
  },
  SUSPENDED: {
    label: 'Suspended',
    actionLabel: 'Suspend Organization',
    description: 'Restricts operational tenant access until an authorized administrator restores it.',
    impactWarning: 'High impact: active staff, student, and parent sessions will lose operational access immediately.',
    variant: 'danger',
    requiresConfirmationCheck: true,
    supportsEffectiveAt: false,
    requiresMainCampusFromPreActivation: false,
  },
  CANCELLATION_PENDING: {
    label: 'Cancellation Pending',
    actionLabel: 'Schedule Cancellation',
    description: 'Transitions the organization into wind-down mode before cancellation takes effect.',
    impactWarning: 'Tenants remain restricted to wind-down access until cancelled or restored to active.',
    variant: 'warning',
    requiresConfirmationCheck: true,
    supportsEffectiveAt: true,
    requiresMainCampusFromPreActivation: false,
  },
  CANCELLED: {
    label: 'Cancelled',
    actionLabel: 'Cancel Organization',
    description: 'Cancels the organization and locks standard tenant portal access.',
    impactWarning: 'High impact: cancelled organizations cannot return directly to active; only Archived or Closed transitions remain.',
    variant: 'danger',
    requiresConfirmationCheck: true,
    supportsEffectiveAt: false,
    requiresMainCampusFromPreActivation: false,
  },
  ARCHIVED: {
    label: 'Archived',
    actionLabel: 'Archive Organization',
    description: 'Places the organization in read-only archival mode.',
    impactWarning: 'Operational writes for tenant users are disabled while archived.',
    variant: 'warning',
    requiresConfirmationCheck: true,
    supportsEffectiveAt: false,
    requiresMainCampusFromPreActivation: false,
  },
  CLOSED: {
    label: 'Closed',
    actionLabel: 'Permanently Close',
    description: 'Terminal lifecycle state. No further lifecycle transitions are permitted.',
    impactWarning: 'IRREVERSIBLE: closed organizations cannot be reopened or transitioned to any other status.',
    variant: 'danger',
    requiresConfirmationCheck: true,
    supportsEffectiveAt: false,
    requiresMainCampusFromPreActivation: false,
  },
};

export function normalizeLifecycleStatusUpper(
  raw: string | null | undefined
): BackendOrgLifecycleStatusUpper | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  return LIFECYCLE_UPPER_SET.has(upper) ? (upper as BackendOrgLifecycleStatusUpper) : null;
}

export function getAllowedLifecycleTransitions(
  currentStatus: string | null | undefined
): LifecycleTransitionOptionMeta[] {
  const normalized = normalizeLifecycleStatusUpper(currentStatus);
  if (!normalized) return [];
  return ALLOWED_ORGANIZATION_LIFECYCLE_TRANSITIONS[normalized].map((targetStatus) => ({
    targetStatus,
    ...LIFECYCLE_TRANSITION_META[targetStatus],
  }));
}

export function isPreActivationLifecycleStatus(status: string | null | undefined): boolean {
  const normalized = normalizeLifecycleStatusUpper(status);
  return (
    normalized === 'DRAFT' ||
    normalized === 'REGISTRATION_PENDING' ||
    normalized === 'ONBOARDING_IN_PROGRESS' ||
    normalized === 'AWAITING_CONFIGURATION' ||
    normalized === 'AWAITING_ACTIVATION'
  );
}

export function validateLifecycleTransitionForm(input: {
  targetStatus: string;
  reason: string;
  effectiveAtLocal?: string;
}): {
  payload: TransitionOrganizationLifecycleRequest | null;
  fieldErrors: Record<string, string>;
} {
  const candidate: Record<string, unknown> = {
    targetStatus: input.targetStatus.trim().toUpperCase(),
    reason: input.reason.trim(),
  };

  const trimmedEffective = (input.effectiveAtLocal ?? '').trim();
  if (trimmedEffective.length > 0) {
    const parsedDate = new Date(trimmedEffective);
    if (Number.isNaN(parsedDate.getTime())) {
      return {
        payload: null,
        fieldErrors: { effectiveAt: 'Enter a valid effective date and time.' },
      };
    }
    candidate.effectiveAt = parsedDate.toISOString();
  }

  const parsed = transitionOrganizationLifecycleRequestSchema.safeParse(candidate);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { payload: null, fieldErrors };
  }

  return { payload: parsed.data, fieldErrors: {} };
}

// ---------------------------------------------------------------------------
// Organization Metadata Update (`PATCH /api/platform/v1/tenants/:tenantId`)
// ---------------------------------------------------------------------------

export interface OrganizationMetadataEditForm {
  name: string;
  institutionType: string;
  country: string;
  currency: string;
  timezone: string;
  contactEmail: string;
  contactPhone: string;
  website: string;
}

export function buildInitialOrganizationEditForm(
  org: OrganizationDetailViewModel
): OrganizationMetadataEditForm {
  return {
    name: org.name,
    institutionType: org.institutionTypeRaw ?? 'COMBINED',
    country: org.technical.country ?? org.location.country ?? '',
    currency: org.technical.currency ?? '',
    timezone: org.technical.timezone ?? '',
    contactEmail: org.contact.email ?? '',
    contactPhone: org.contact.phone ?? '',
    website: org.contact.websiteUrl ?? '',
  };
}

/**
 * Computes a minimal `.strict()`-compliant partial patch containing only changed
 * editable fields, preserving untouched backend fields and converting cleared
 * optional nullable fields (`contactPhone`, `website`) to `null`.
 */
export function buildOrganizationMetadataPatch(
  initial: OrganizationMetadataEditForm,
  current: OrganizationMetadataEditForm
): {
  patch: UpdatePlatformOrganizationMetadataRequest | null;
  changedKeys: string[];
  fieldErrors: Record<string, string>;
} {
  const candidate: Record<string, unknown> = {};

  if (current.name.trim() !== initial.name.trim()) {
    candidate.name = current.name.trim();
  }
  if (current.institutionType.trim().toUpperCase() !== initial.institutionType.trim().toUpperCase()) {
    candidate.institutionType = current.institutionType.trim().toUpperCase();
  }
  if (current.country.trim().toUpperCase() !== initial.country.trim().toUpperCase()) {
    candidate.country = current.country.trim().toUpperCase();
  }
  if (current.currency.trim().toUpperCase() !== initial.currency.trim().toUpperCase()) {
    candidate.currency = current.currency.trim().toUpperCase();
  }
  if (current.timezone.trim() !== initial.timezone.trim()) {
    candidate.timezone = current.timezone.trim();
  }
  if (current.contactEmail.trim().toLowerCase() !== initial.contactEmail.trim().toLowerCase()) {
    candidate.contactEmail = current.contactEmail.trim();
  }
  if (current.contactPhone.trim() !== initial.contactPhone.trim()) {
    candidate.contactPhone = current.contactPhone.trim() === '' ? null : current.contactPhone.trim();
  }
  if (current.website.trim() !== initial.website.trim()) {
    candidate.website = current.website.trim() === '' ? null : current.website.trim();
  }

  const changedKeys = Object.keys(candidate);
  if (changedKeys.length === 0) {
    return { patch: null, changedKeys: [], fieldErrors: {} };
  }

  const parsed = updatePlatformOrganizationMetadataRequestSchema.safeParse(candidate);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { patch: null, changedKeys, fieldErrors };
  }

  return { patch: parsed.data, changedKeys, fieldErrors: {} };
}

// ---------------------------------------------------------------------------
// Campus Creation (`POST /api/platform/v1/tenants/:tenantId/campuses`)
// ---------------------------------------------------------------------------

export interface CreateCampusFormState {
  name: string;
  code: string;
  isPrimary: boolean;
  timezone: string;
  email: string;
  phone: string;
  addressLine1: string;
  city: string;
  country: string;
}

export function buildCreateCampusPayload(
  form: CreateCampusFormState
): {
  payload: CreatePlatformCampusRequest | null;
  fieldErrors: Record<string, string>;
} {
  const candidate: Record<string, unknown> = {
    name: form.name.trim(),
    code: form.code.trim().toUpperCase(),
    isPrimary: Boolean(form.isPrimary),
  };

  if (form.timezone.trim()) candidate.timezone = form.timezone.trim();
  if (form.email.trim()) candidate.email = form.email.trim();
  if (form.phone.trim()) candidate.phone = form.phone.trim();
  if (form.addressLine1.trim()) candidate.addressLine1 = form.addressLine1.trim();
  if (form.city.trim()) candidate.city = form.city.trim();
  if (form.country.trim()) candidate.country = form.country.trim().toUpperCase();

  const parsed = createPlatformCampusRequestSchema.safeParse(candidate);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { payload: null, fieldErrors };
  }

  return { payload: parsed.data, fieldErrors: {} };
}

// ---------------------------------------------------------------------------
// Registration Review (`POST /registrations`, `POST /registrations/:tenantId/decide`)
// ---------------------------------------------------------------------------

export const DEFAULT_REGISTRATION_CHECKLIST_ITEMS: ReadonlyArray<{
  key: string;
  label: string;
}> = [
  { key: 'identity_verified', label: 'Legal identity & school name verified' },
  { key: 'contact_verified', label: 'Official contact email & phone verified' },
  { key: 'location_verified', label: 'Address & country details verified' },
  { key: 'main_campus_confirmed', label: 'Main campus details confirmed' },
  { key: 'owner_verified', label: 'Primary administrator / owner reviewed' },
];

export const REGISTRATION_STATUS_FILTER_OPTIONS: ReadonlyArray<{
  label: string;
  value: string;
}> = [
  { label: 'All Review Statuses', value: 'all' },
  { label: 'Pending', value: 'PENDING' },
  { label: 'Under Review', value: 'UNDER_REVIEW' },
  { label: 'Info Requested', value: 'INFO_REQUESTED' },
  { label: 'Approved', value: 'APPROVED' },
  { label: 'Rejected', value: 'REJECTED' },
];

export const REGISTRATION_DECISION_OPTIONS: ReadonlyArray<{
  value: BackendRegistrationReviewDecision;
  label: string;
  description: string;
  impactWarning: string | null;
  requiresRejectionReason: boolean;
  requiresConfirmationCheck: boolean;
}> = [
  {
    value: 'UNDER_REVIEW',
    label: 'Mark Under Review',
    description: 'Records active review without changing organization lifecycle status.',
    impactWarning: null,
    requiresRejectionReason: false,
    requiresConfirmationCheck: false,
  },
  {
    value: 'INFO_REQUESTED',
    label: 'Request Additional Information',
    description: 'Requests follow-up details from the applicant without cancelling registration.',
    impactWarning: null,
    requiresRejectionReason: false,
    requiresConfirmationCheck: false,
  },
  {
    value: 'APPROVED',
    label: 'Approve Registration',
    description: 'Approves registration review for onboarding.',
    impactWarning:
      'If the organization is currently Draft or Registration Pending, the backend automatically transitions it to Onboarding In Progress.',
    requiresRejectionReason: false,
    requiresConfirmationCheck: false,
  },
  {
    value: 'REJECTED',
    label: 'Reject Registration',
    description: 'Records rejection with a documented justification.',
    impactWarning:
      'High impact: if the organization is currently Draft or Registration Pending, the backend automatically transitions it to Cancelled.',
    requiresRejectionReason: true,
    requiresConfirmationCheck: true,
  },
];

export function buildRegistrationReviewUpsertPayload(input: {
  tenantId: string;
  submittedByEmail?: string;
  checklist: Record<string, boolean>;
  reviewNotes?: string;
}): {
  payload: UpsertRegistrationReviewRequest | null;
  fieldErrors: Record<string, string>;
} {
  const candidate: Record<string, unknown> = {
    tenantId: input.tenantId.trim(),
    checklist: input.checklist,
  };
  if (input.submittedByEmail && input.submittedByEmail.trim()) {
    candidate.submittedByEmail = input.submittedByEmail.trim();
  }
  if (input.reviewNotes && input.reviewNotes.trim()) {
    candidate.reviewNotes = input.reviewNotes.trim();
  }

  const parsed = upsertRegistrationReviewRequestSchema.safeParse(candidate);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { payload: null, fieldErrors };
  }

  return { payload: parsed.data, fieldErrors: {} };
}

export function buildRegistrationDecisionPayload(input: {
  decision: BackendRegistrationReviewDecision;
  checklist?: Record<string, boolean>;
  reviewNotes?: string;
  rejectionReason?: string;
}): {
  payload: DecideRegistrationReviewRequest | null;
  fieldErrors: Record<string, string>;
} {
  if (
    input.decision === 'REJECTED' &&
    (!input.rejectionReason || input.rejectionReason.trim().length < 3)
  ) {
    return {
      payload: null,
      fieldErrors: {
        rejectionReason: 'Provide a rejection reason of at least 3 characters.',
      },
    };
  }

  const candidate: Record<string, unknown> = {
    decision: input.decision,
  };
  if (input.checklist && Object.keys(input.checklist).length > 0) {
    candidate.checklist = input.checklist;
  }
  if (input.reviewNotes && input.reviewNotes.trim()) {
    candidate.reviewNotes = input.reviewNotes.trim();
  }
  if (input.rejectionReason && input.rejectionReason.trim()) {
    candidate.rejectionReason = input.rejectionReason.trim();
  }

  const parsed = decideRegistrationReviewRequestSchema.safeParse(candidate);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { payload: null, fieldErrors };
  }

  return { payload: parsed.data, fieldErrors: {} };
}

export function validateRevokeOwnerInvitationForm(reason: string): {
  payload: RevokeOwnerInvitationRequest | null;
  fieldErrors: Record<string, string>;
} {
  const parsed = revokeOwnerInvitationRequestSchema.safeParse({
    reason: reason.trim(),
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'reason');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { payload: null, fieldErrors };
  }
  return { payload: parsed.data, fieldErrors: {} };
}

// ---------------------------------------------------------------------------
// Privacy-Safe Mutation Error Normalization
// ---------------------------------------------------------------------------

export type OrganizationMutationContext =
  | 'update_profile'
  | 'transition_lifecycle'
  | 'create_campus'
  | 'upsert_registration'
  | 'decide_registration'
  | 'resend_owner_invitation'
  | 'revoke_owner_invitation';

const CONTEXT_PERMISSION_LABELS: Readonly<Record<OrganizationMutationContext, string>> = {
  update_profile: 'organizations.update',
  transition_lifecycle: 'organizations.lifecycle.manage',
  create_campus: 'tenants.campuses.manage',
  upsert_registration: 'organizations.create',
  decide_registration: 'organizations.lifecycle.manage',
  resend_owner_invitation: 'organizations.lifecycle.manage',
  revoke_owner_invitation: 'organizations.lifecycle.manage',
};

export interface SanitizedOrganizationMutationError extends SanitizedOverviewError {
  isNotFound: boolean;
  isConflict: boolean;
  isValidation: boolean;
  isCsrf: boolean;
  isRateLimited: boolean;
  isUncertainOutcome: boolean;
  isQuotaExceeded: boolean;
  fieldErrors: Record<string, string>;
}

function extractFieldErrors(details: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    return out;
  }
  const rec = details as Record<string, unknown>;
  const fieldContainer =
    rec.fieldErrors && typeof rec.fieldErrors === 'object' && !Array.isArray(rec.fieldErrors)
      ? (rec.fieldErrors as Record<string, unknown>)
      : rec;

  for (const [key, value] of Object.entries(fieldContainer)) {
    if (key === 'reasonCode' || key === 'currentStatus' || key === 'targetStatus' || key === 'allowedTargets' || key === 'blockers') {
      continue;
    }
    if (Array.isArray(value) && typeof value[0] === 'string' && !containsInternalErrorLeak(value[0])) {
      out[key] = value[0];
    } else if (typeof value === 'string' && !containsInternalErrorLeak(value)) {
      out[key] = value;
    }
  }
  return out;
}

function safeMessage(raw: string | undefined, fallback: string): string {
  if (!raw || !raw.trim() || containsInternalErrorLeak(raw)) {
    return fallback;
  }
  return raw.trim();
}

export function sanitizeOrganizationMutationError(
  error: unknown,
  context: OrganizationMutationContext
): SanitizedOrganizationMutationError {
  const requiredPermission = CONTEXT_PERMISSION_LABELS[context];

  if (error instanceof PlatformApiError) {
    const base = sanitizeOverviewError(error);
    const fieldErrors = {
      ...extractFieldErrors(error.details),
      ...extractFieldErrors(error.errors),
    };

    if (error.isCsrfError()) {
      return {
        ...base,
        isNotFound: false,
        isConflict: false,
        isValidation: false,
        isCsrf: true,
        isRateLimited: false,
        isUncertainOutcome: false,
        isQuotaExceeded: false,
        fieldErrors: {},
      };
    }

    if (error.isNotFound()) {
      const notFoundTitle =
        context === 'revoke_owner_invitation'
          ? 'Invitation Not Found'
          : context === 'resend_owner_invitation'
            ? 'Organization or Owner Not Found'
            : 'Organization Not Found';
      const notFoundMsg =
        context === 'revoke_owner_invitation'
          ? 'This owner invitation could not be found for the organization. Refresh the list to view current invitations.'
          : context === 'resend_owner_invitation'
            ? 'No eligible organization owner or pending invitation was found. Refresh the organization record before retrying.'
            : 'The target organization no longer exists or is unavailable. Refresh to check the latest state.';
      return {
        ...base,
        title: notFoundTitle,
        message: notFoundMsg,
        retryable: false,
        isNotFound: true,
        isConflict: false,
        isValidation: false,
        isCsrf: false,
        isRateLimited: false,
        isUncertainOutcome: false,
        isQuotaExceeded: false,
        fieldErrors: {},
      };
    }

    // Backend throws HTTP 403 ForbiddenError when tenant reaches plan campus quota.
    if (
      context === 'create_campus' &&
      error.statusCode === 403 &&
      /campus limit|plan campus/i.test(error.message)
    ) {
      return {
        ...base,
        title: 'Plan Campus Limit Reached',
        message: safeMessage(
          error.message,
          'This organization has reached its subscription plan campus limit. Upgrade the plan before adding more campuses.'
        ),
        retryable: false,
        isForbidden: false,
        isNotFound: false,
        isConflict: false,
        isValidation: false,
        isCsrf: false,
        isRateLimited: false,
        isUncertainOutcome: false,
        isQuotaExceeded: true,
        fieldErrors: {},
      };
    }

    if (error.isAuthorizationError()) {
      return {
        ...base,
        title: 'Permission Denied',
        message: `Your platform account does not have the ${requiredPermission} permission required for this action.`,
        retryable: false,
        isNotFound: false,
        isConflict: false,
        isValidation: false,
        isCsrf: false,
        isRateLimited: false,
        isUncertainOutcome: false,
        isQuotaExceeded: false,
        fieldErrors: {},
      };
    }

    if (error.statusCode === 409) {
      const fallback =
        context === 'transition_lifecycle'
          ? 'This lifecycle transition conflicts with the current organization state. Refresh and try again.'
          : context === 'create_campus'
            ? 'A campus with this code already exists for the organization.'
            : context === 'resend_owner_invitation'
              ? 'This owner invitation cannot be resent in its current state (for example, it was already accepted or the owner account is restricted).'
              : context === 'revoke_owner_invitation'
                ? 'This owner invitation cannot be revoked in its current state (accepted invitations cannot be revoked).'
                : 'The operation conflicted with the current backend state. Refresh and review before retrying.';
      return {
        ...base,
        title: 'Action Conflicted With Current State',
        message: safeMessage(error.message, fallback),
        retryable: false,
        isNotFound: false,
        isConflict: true,
        isValidation: false,
        isCsrf: false,
        isRateLimited: false,
        isUncertainOutcome: false,
        isQuotaExceeded: false,
        fieldErrors,
      };
    }

    if (error.statusCode === 422 || error.statusCode === 400 || error.code === 'VALIDATION_ERROR') {
      return {
        ...base,
        title: 'Validation Failed',
        message: safeMessage(error.message, 'Please review the highlighted fields and try again.'),
        retryable: false,
        isNotFound: false,
        isConflict: false,
        isValidation: true,
        isCsrf: false,
        isRateLimited: false,
        isUncertainOutcome: false,
        isQuotaExceeded: false,
        fieldErrors,
      };
    }

    if (error.statusCode === 429) {
      return {
        ...base,
        title: 'Rate Limit Reached',
        message: error.retryAfterSeconds
          ? `Too many requests. Wait ${error.retryAfterSeconds} seconds before trying again.`
          : 'Too many requests. Wait a moment before trying again.',
        retryable: false,
        isNotFound: false,
        isConflict: false,
        isValidation: false,
        isCsrf: false,
        isRateLimited: true,
        isUncertainOutcome: false,
        isQuotaExceeded: false,
        fieldErrors: {},
      };
    }

    const isUncertain = Boolean(
      error.isNetworkError() ||
      error.isTimeout() ||
      error.isServerError() ||
      error.isInvalidResponse() ||
      (error.statusCode === 401 && error.retrySkipped)
    );
    return {
      ...base,
      title:
        isUncertain && (context === 'resend_owner_invitation' || context === 'revoke_owner_invitation')
          ? 'Outcome Uncertain — Refresh Required'
          : base.title,
      message: isUncertain
        ? context === 'resend_owner_invitation'
          ? `${base.message} The backend may already have superseded the previous invitation and created a replacement. Refresh the invitation list to verify before submitting again.`
          : context === 'revoke_owner_invitation'
            ? `${base.message} Refresh the invitation list to confirm whether the invitation was revoked before retrying.`
            : `${base.message} Refresh the organization record to verify whether the change was applied before submitting again.`
        : base.message,
      isNotFound: false,
      isConflict: false,
      isValidation: false,
      isCsrf: false,
      isRateLimited: false,
      isUncertainOutcome: isUncertain,
      isQuotaExceeded: false,
      fieldErrors,
    };
  }

  return {
    title: 'Unexpected Error',
    message: 'An unexpected error occurred. Refresh the organization record to verify the current state before retrying.',
    retryable: true,
    isForbidden: false,
    isUnauthorized: false,
    isInvalidResponse: false,
    isNotFound: false,
    isConflict: false,
    isValidation: false,
    isCsrf: false,
    isRateLimited: false,
    isUncertainOutcome: true,
    isQuotaExceeded: false,
    fieldErrors: {},
  };
}
