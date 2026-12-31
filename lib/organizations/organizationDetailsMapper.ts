/**
 * Pure validators, privacy-hardened DTO mappers, and error helpers for the
 * Super Admin Organization Details read-only view.
 *
 * Security & data integrity rules:
 * - Strictly validates organization identifiers as RFC UUIDs before API calls.
 * - Zero fabricated fields, fake readiness scores, placeholder domains, or mock fallbacks.
 * - Explicitly omits sensitive fields (`taxIdentificationNumber`, raw `metadata`,
 *   `context`, internal file IDs, `createdBy`/`updatedBy`, `requestId`, `correlationId`,
 *   support ticket `requesterEmail` & private `description`, raw audit metadata).
 * - Validates external URLs to `http:` / `https:` only (blocks `javascript:` / `data:`).
 * - Defensively scrubs SQL, stack traces, connection URIs, and secrets from errors.
 */

import type {
  PlatformApprovalItemDto,
  PlatformAuditLogItemDto,
  PlatformBillingInvoiceListItemDto,
  PlatformOperationalExceptionItemDto,
  PlatformOrganizationDetailDto,
  PlatformOrganizationOwnerInvitationDto,
  PlatformPlanDto,
  PlatformProvisioningHistoryDto,
  PlatformRegistrationReviewItemDto,
  PlatformSupportTicketListItemDto,
  PlatformTenantLifecycleEventDto,
  PlatformTenantSubscriptionDetailDto,
} from '@/lib/api/contracts';
import { PlatformApiError } from '@/lib/api/dataSource';
import { normalizeTenantLifecycleStatus } from '@/lib/lifecycle/canonical-lifecycle';
import { formatInstitutionTypeLabel } from '@/lib/organizations/organizationsDirectoryMapper';
import {
  containsInternalErrorLeak,
  formatMinorCurrency,
  sanitizeOverviewError,
  type SanitizedOverviewError,
} from '@/lib/overview/platformOverviewMapper';

export const DETAIL_RELATED_LIST_LIMIT = 25;

export const ALLOWED_ORG_DETAIL_TABS = [
  'overview',
  'campuses',
  'readiness',
  'profile',
  'subscription',
  'entitlements',
  'technical',
  'onboarding',
  'support_ops',
  'tasks_approvals',
  'activity',
] as const;

export type OrganizationDetailTabId = (typeof ALLOWED_ORG_DETAIL_TABS)[number];

const ALLOWED_ORG_DETAIL_TAB_SET = new Set<string>(ALLOWED_ORG_DETAIL_TABS);

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SanitizedOrganizationDetailError extends SanitizedOverviewError {
  isNotFound: boolean;
}

export interface OrganizationDetailCampusItem {
  id: string;
  name: string;
  code: string;
  typeLabel: string | null;
  status: string;
  description: string | null;
  isMainCampus: boolean;
  isSatellite: boolean;
  addressLabel: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  timezone: string | null;
  currencyCode: string | null;
  capacity: number | null;
  openingDate: string | null;
  educationalLevels: string[];
  statusReason: string | null;
  closureType: string | null;
  effectiveClosureDate: string | null;
  activatedAt: string | null;
  suspendedAt: string | null;
  deactivatedAt: string | null;
  archivedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface OrganizationDetailAdminItem {
  id: string;
  roleType: string;
  roleLabel: string;
  status: string;
  isPrimary: boolean;
  title: string | null;
  displayName: string | null;
  email: string | null;
  campusName: string | null;
  unitName: string | null;
  startDate: string | null;
  endDate: string | null;
  assignedAt: string | null;
}

export interface OrganizationDetailViewModel {
  id: string;
  name: string;
  legalName: string | null;
  displayName: string | null;
  code: string;
  slug: string;
  subdomain: string | null;
  customDomain: string | null;
  institutionTypeRaw: string | null;
  institutionTypeLabel: string | null;
  ownershipTypeLabel: string | null;
  institutionCategories: string[];
  lifecycleStatus: string;
  lifecycleReason: string | null;
  onboardingStatus: string | null;
  planId: string | null;
  educationalLevelCount: number | null;
  primaryCampusId: string | null;
  contact: {
    email: string | null;
    secondaryEmail: string | null;
    phone: string | null;
    alternativePhone: string | null;
    websiteUrl: string | null;
    officialContactName: string | null;
    officialContactTitle: string | null;
    officialContactEmail: string | null;
    officialContactPhone: string | null;
    publicSupportEmail: string | null;
    publicSupportPhone: string | null;
  };
  location: {
    addressLine1: string | null;
    addressLine2: string | null;
    district: string | null;
    city: string | null;
    stateOrProvince: string | null;
    postalCode: string | null;
    country: string | null;
    formattedAddress: string | null;
  };
  profile: {
    hasExtendedProfile: boolean;
    registrationStatusLabel: string | null;
    educationSystemCode: string | null;
    curriculumFramework: string | null;
    establishedYear: number | null;
    description: string | null;
    accreditationBody: string | null;
    accreditationNumber: string | null;
    registrationNumber: string | null;
    accreditationValidUntil: string | null;
    officialLanguage: string | null;
    additionalLanguages: string[];
    officialMotto: string | null;
    publicTagline: string | null;
    primaryBrandColor: string | null;
    secondaryBrandColor: string | null;
    isPublicProfileEnabled: boolean | null;
    profileCompletedAt: string | null;
    updatedAt: string | null;
  };
  technical: {
    subdomain: string | null;
    slug: string;
    customDomain: string | null;
    timezone: string | null;
    currency: string | null;
    locale: string | null;
    country: string | null;
    maxCampuses: number | null;
    storageQuotaBytes: number | null;
    storageQuotaLabel: string | null;
  };
  timestamps: {
    createdAt: string | null;
    updatedAt: string | null;
    activatedAt: string | null;
    suspendedAt: string | null;
    cancellationRequestedAt: string | null;
    cancellationEffectiveAt: string | null;
    cancelledAt: string | null;
    archivedAt: string | null;
    closedAt: string | null;
  };
  campuses: OrganizationDetailCampusItem[];
  mainCampus: OrganizationDetailCampusItem | null;
  admins: OrganizationDetailAdminItem[];
  primaryAdmin: OrganizationDetailAdminItem | null;
  onboarding: {
    hasRecord: boolean;
    currentStepKey: string | null;
    completedSteps: string[];
    skippedSteps: string[];
    completionPercent: number | null;
    isReadyForActivation: boolean | null;
    submittedForActivationAt: string | null;
    submissionNotes: string | null;
    lastReviewedAt: string | null;
    updatedAt: string | null;
  };
  readiness: {
    available: boolean;
    completionPercent: number | null;
    isReadyForActivation: boolean | null;
    missingRequiredItems: string[];
  };
}

export interface OrganizationOwnerInvitationItem {
  id: string;
  invitedEmail: string;
  status: string;
  isKnownStatus: boolean;
  isExpiredByTime: boolean;
  canResend: boolean;
  canRevoke: boolean;
  expiresAt: string;
  lastSentAt: string;
  resendCount: number;
  acceptedAt: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
  createdAt: string;
}

export interface OrganizationLifecycleEventItem {
  id: string;
  fromStatus: string;
  toStatus: string;
  reason: string;
  hasApprovalReference: boolean;
  actorShortId: string | null;
  createdAt: string;
}

export interface OrganizationProvisioningViewModel {
  latestJob: {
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
    compensatedAt: string | null;
    createdAt: string;
  } | null;
  jobs: Array<{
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
    compensatedAt: string | null;
    createdAt: string;
  }>;
  stageLogs: Array<{
    id: string;
    jobId: string;
    stageNumber: number;
    stageKey: string;
    stageLabel: string;
    attemptNumber: number;
    status: string;
    compensationStatus: string | null;
    errorMessage: string | null;
    executedAt: string;
  }>;
  pagination: {
    page: number;
    limit: number;
    stageLogsLimit: number;
    totalJobs: number;
    totalStageLogs: number;
    totalPages: number;
    hasMore: boolean;
  } | null;
}

export interface OrganizationRegistrationReviewItem {
  id: string;
  status: string;
  checklistEntries: Array<{ key: string; label: string; checked: boolean }>;
  reviewNotes: string | null;
  rejectionReason: string | null;
  reviewedAt: string | null;
  updatedAt: string;
}

export interface OrganizationSubscriptionViewModel {
  hasSubscriptionRecord: boolean;
  hasCommercialProfile: boolean;
  planId: string | null;
  planName: string | null;
  planVersion: number | null;
  isPlanNameResolved: boolean;
  effectiveStatus: string | null;
  billingCycleLabel: string | null;
  currency: string | null;
  unitPriceFormatted: string | null;
  billingEmail: string | null;
  taxExempt: boolean | null;
  autoRenew: boolean | null;
  cancelAtPeriodEnd: boolean | null;
  paymentFailureCount: number | null;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  cancellationRequestedAt: string | null;
  cancellationReason: string | null;
  cancelledAt: string | null;
  suspendedAt: string | null;
  lastPaymentFailedAt: string | null;
  planLimits: {
    maxStudents: number | null;
    maxUsers: number | null;
    maxCampuses: number | null;
    maxStorageGb: number | null;
  } | null;
  addons: Array<{
    id: string;
    name: string;
    code: string;
    status: string;
    quantity: number;
    priceFormatted: string;
    billingCycleLabel: string | null;
    expiresAt: string | null;
  }>;
  recentHistory: Array<{
    id: string;
    eventLabel: string;
    previousPlanId: string | null;
    newPlanId: string | null;
    previousStatus: string | null;
    newStatus: string | null;
    reason: string | null;
    createdAt: string;
  }>;
}

export interface OrganizationInvoiceItem {
  id: string;
  invoiceNumber: string;
  billingCycleLabel: string;
  periodStart: string;
  periodEnd: string;
  dueAt: string;
  currency: string;
  totalFormatted: string;
  amountPaidFormatted: string;
  balanceDueFormatted: string;
  balanceDueMinor: number;
  status: string;
  issuedAt: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface OrganizationSupportTicketItem {
  id: string;
  ticketNumber: string;
  categoryLabel: string;
  subject: string;
  priority: string;
  severity: string;
  status: string;
  assignedShortId: string | null;
  escalatedShortId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationExceptionItem {
  id: string;
  exceptionCode: string;
  categoryLabel: string;
  severity: string;
  status: string;
  title: string;
  description: string;
  slaDueAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationApprovalItem {
  id: string;
  categoryLabel: string;
  status: string;
  priority: string;
  title: string;
  summary: string;
  requiresDualApproval: boolean;
  approvalsCount: number;
  requiredApprovalsCount: number;
  requestedByShortId: string | null;
  assignedShortId: string | null;
  slaDueAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface OrganizationAuditActivityItem {
  id: string;
  actionLabel: string;
  outcome: string;
  outcomeVariant: 'success' | 'warning' | 'error' | 'neutral';
  resourceLabel: string;
  actorLabel: string;
  occurredAt: string;
}

function cleanString(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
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

function shortId(id: string | null | undefined): string | null {
  const cleaned = cleanString(id);
  if (!cleaned) return null;
  return cleaned.length > 8 ? cleaned.slice(0, 8) : cleaned;
}

function scrubOptionalMessage(value: string | null | undefined): string | null {
  const cleaned = cleanString(value);
  if (!cleaned) return null;
  if (containsInternalErrorLeak(cleaned)) {
    return 'Internal diagnostic details were redacted for security.';
  }
  return cleaned;
}

export function normalizeOrganizationId(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return raw.trim();
}

export function isValidOrganizationUuid(raw: string | null | undefined): boolean {
  const normalized = normalizeOrganizationId(raw);
  return UUID_REGEX.test(normalized);
}

export function resolveInitialDetailTab(
  rawTab: string | null | undefined
): OrganizationDetailTabId {
  const normalized = (rawTab ?? '').trim().toLowerCase();
  if (ALLOWED_ORG_DETAIL_TAB_SET.has(normalized)) {
    return normalized as OrganizationDetailTabId;
  }
  return 'overview';
}

export function safeExternalHttpUrl(raw: string | null | undefined): string | null {
  const cleaned = cleanString(raw);
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

const HEX_COLOR_REGEX = /^#[0-9a-f]{6}$/i;

export function safeHexColor(raw: string | null | undefined): string | null {
  const cleaned = cleanString(raw);
  if (!cleaned) return null;
  return HEX_COLOR_REGEX.test(cleaned) ? cleaned.toUpperCase() : null;
}

export function formatStorageBytes(bytes: number | null | undefined): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return null;
  }
  if (bytes === 0) return '0 B';
  const gb = 1024 ** 3;
  const mb = 1024 ** 2;
  if (bytes >= gb) {
    const val = bytes / gb;
    return `${Number.isInteger(val) ? val : val.toFixed(1)} GB`;
  }
  if (bytes >= mb) {
    const val = bytes / mb;
    return `${Number.isInteger(val) ? val : val.toFixed(1)} MB`;
  }
  return `${Math.round(bytes / 1024)} KB`;
}

export function sanitizeOrganizationDetailError(
  error: unknown
): SanitizedOrganizationDetailError {
  if (error instanceof PlatformApiError) {
    const base = sanitizeOverviewError(error);
    const isNotFound = error.isNotFound();
    return {
      ...base,
      title: isNotFound ? 'Organization Not Found' : base.title,
      message: isNotFound
        ? 'No organization record exists with this identifier, or it is unavailable.'
        : base.message,
      isNotFound,
    };
  }
  return {
    title: 'Unexpected Error',
    message:
      'An unexpected error occurred while loading organization details.',
    retryable: true,
    isForbidden: false,
    isUnauthorized: false,
    isInvalidResponse: false,
    isNotFound: false,
  };
}

export function mapOrganizationDetailDto(
  dto: PlatformOrganizationDetailDto
): OrganizationDetailViewModel {
  const { org, profile, campuses, admins, onboarding, educationalLevelCount, readiness } =
    dto;

  const rawLifecycle = cleanString(org.lifecycleStatus) || cleanString(org.status) || '';
  const normalizedLifecycle = normalizeTenantLifecycleStatus(rawLifecycle);
  const lifecycleStatus =
    normalizedLifecycle !== 'unknown'
      ? normalizedLifecycle
      : rawLifecycle
        ? rawLifecycle.toLowerCase()
        : 'unknown';

  const typeInfo = formatInstitutionTypeLabel(
    org.institutionType,
    org.classification
  );

  const ownershipRaw = cleanString(org.ownershipType);
  const legalNameRaw = cleanString(org.legalName);
  const legalName =
    legalNameRaw && legalNameRaw.toLowerCase() !== org.name.trim().toLowerCase()
      ? legalNameRaw
      : null;

  const subdomain = cleanString(org.subdomain) ?? cleanString(org.slug);
  const customDomain = cleanString(org.customDomain);

  const addressLine1 =
    cleanString(profile?.streetAddress) ?? cleanString(org.addressLine1);
  const addressLine2 =
    cleanString(profile?.streetAddressLine2) ?? cleanString(org.addressLine2);
  const district = cleanString(profile?.localGovernmentOrDistrict);
  const city = cleanString(profile?.city) ?? cleanString(org.city);
  const stateOrProvince =
    cleanString(profile?.stateOrProvince) ?? cleanString(org.stateOrProvince);
  const postalCode =
    cleanString(profile?.postalCode) ?? cleanString(org.postalCode);
  const countryRaw = cleanString(profile?.country) ?? cleanString(org.country);
  const country = countryRaw ? countryRaw.toUpperCase() : null;

  const formattedAddressParts = [
    addressLine1,
    addressLine2,
    district,
    city,
    stateOrProvince,
    postalCode,
    country,
  ].filter(Boolean);

  const mappedCampuses: OrganizationDetailCampusItem[] = (campuses ?? []).map((c) => {
    const cCountry = cleanString(c.country)?.toUpperCase() ?? null;
    const addrParts = [
      cleanString(c.addressLine1),
      cleanString(c.addressLine2),
      cleanString(c.district),
      cleanString(c.city),
      cleanString(c.stateOrProvince),
      cleanString(c.postalCode),
      cCountry,
    ].filter(Boolean);

    return {
      id: c.id,
      name: c.name,
      code: c.code,
      typeLabel: cleanString(c.type) ? formatEnumLabel(c.type!) : null,
      status: c.status.toLowerCase(),
      description: cleanString(c.description),
      isMainCampus: c.isMainCampus,
      isSatellite: Boolean(c.isSatellite),
      addressLabel: addrParts.length > 0 ? addrParts.join(', ') : null,
      contactEmail: cleanString(c.contactEmail),
      contactPhone: cleanString(c.contactPhone),
      timezone: cleanString(c.timezone),
      currencyCode: cleanString(c.currencyCode)?.toUpperCase() ?? null,
      capacity: typeof c.capacity === 'number' ? c.capacity : null,
      openingDate: cleanString(c.openingDate),
      educationalLevels: Array.isArray(c.educationalLevels)
        ? c.educationalLevels.filter((v) => typeof v === 'string' && v.trim().length > 0)
        : [],
      statusReason: cleanString(c.statusReason),
      closureType: cleanString(c.closureType),
      effectiveClosureDate: cleanString(c.effectiveClosureDate),
      activatedAt: cleanString(c.activatedAt),
      suspendedAt: cleanString(c.suspendedAt),
      deactivatedAt: cleanString(c.deactivatedAt),
      archivedAt: cleanString(c.archivedAt),
      createdAt: cleanString(c.createdAt),
      updatedAt: cleanString(c.updatedAt),
    };
  });

  const mainCampus =
    mappedCampuses.find((c) => c.isMainCampus) ??
    (org.primaryCampusId
      ? mappedCampuses.find((c) => c.id === org.primaryCampusId) ?? null
      : null);

  const mappedAdmins: OrganizationDetailAdminItem[] = (admins ?? []).map((a) => ({
    id: a.id,
    roleType: a.roleType,
    roleLabel: formatEnumLabel(a.roleType),
    status: a.status.toLowerCase(),
    isPrimary: Boolean(a.isPrimary),
    title: cleanString(a.title),
    displayName: cleanString(a.userDisplayName),
    email: cleanString(a.userEmail),
    campusName: cleanString(a.campusName),
    unitName: cleanString(a.unitName),
    startDate: cleanString(a.startDate),
    endDate: cleanString(a.endDate),
    assignedAt: cleanString(a.assignedAt),
  }));

  const primaryAdmin =
    mappedAdmins.find((a) => a.roleType === 'OWNER' && a.status === 'active') ??
    mappedAdmins.find(
      (a) => a.roleType === 'PRIMARY_ADMIN' && a.status === 'active'
    ) ??
    mappedAdmins.find((a) => a.isPrimary) ??
    mappedAdmins[0] ??
    null;

  const planId = cleanString(dto.planId) ?? cleanString(org.planId) ?? null;
  const storageQuotaBytes =
    typeof org.storageQuotaBytes === 'number' && Number.isFinite(org.storageQuotaBytes)
      ? org.storageQuotaBytes
      : null;

  return {
    id: org.id,
    name: org.name,
    legalName,
    displayName: cleanString(profile?.displayName),
    code: org.code,
    slug: org.slug,
    subdomain,
    customDomain,
    institutionTypeRaw: typeInfo.raw,
    institutionTypeLabel: typeInfo.label,
    ownershipTypeLabel: ownershipRaw ? formatEnumLabel(ownershipRaw) : null,
    institutionCategories: Array.isArray(org.institutionCategories)
      ? org.institutionCategories.filter((c) => typeof c === 'string' && c.trim().length > 0)
      : [],
    lifecycleStatus,
    lifecycleReason: cleanString(org.lifecycleReason),
    onboardingStatus: cleanString(org.onboardingStatus),
    planId,
    educationalLevelCount:
      typeof educationalLevelCount === 'number' ? educationalLevelCount : null,
    primaryCampusId: cleanString(org.primaryCampusId),
    contact: {
      email: cleanString(profile?.primaryEmail) ?? cleanString(org.contactEmail),
      secondaryEmail: cleanString(profile?.secondaryEmail),
      phone: cleanString(profile?.primaryTelephone) ?? cleanString(org.contactPhone),
      alternativePhone: cleanString(profile?.alternativeTelephone),
      websiteUrl:
        safeExternalHttpUrl(profile?.publicWebsiteUrl) ??
        safeExternalHttpUrl(org.website),
      officialContactName: cleanString(profile?.officialContactPersonName),
      officialContactTitle: cleanString(profile?.officialContactPersonTitle),
      officialContactEmail: cleanString(profile?.officialContactPersonEmail),
      officialContactPhone: cleanString(profile?.officialContactPersonPhone),
      publicSupportEmail: cleanString(profile?.publicSupportEmail),
      publicSupportPhone: cleanString(profile?.publicSupportPhone),
    },
    location: {
      addressLine1,
      addressLine2,
      district,
      city,
      stateOrProvince,
      postalCode,
      country,
      formattedAddress:
        formattedAddressParts.length > 0
          ? formattedAddressParts.join(', ')
          : null,
    },
    profile: {
      hasExtendedProfile: Boolean(profile),
      registrationStatusLabel: cleanString(profile?.registrationStatus)
        ? formatEnumLabel(profile!.registrationStatus!)
        : null,
      educationSystemCode: cleanString(profile?.educationSystemCode),
      curriculumFramework: cleanString(profile?.curriculumFramework),
      establishedYear:
        typeof profile?.establishedYear === 'number'
          ? profile.establishedYear
          : null,
      description: cleanString(profile?.description),
      accreditationBody: cleanString(profile?.accreditationBody),
      accreditationNumber: cleanString(profile?.accreditationNumber),
      registrationNumber: cleanString(profile?.registrationNumber),
      accreditationValidUntil: cleanString(profile?.accreditationValidUntil),
      officialLanguage: cleanString(profile?.officialLanguage),
      additionalLanguages: Array.isArray(profile?.additionalLanguages)
        ? profile!.additionalLanguages.filter(
            (l) => typeof l === 'string' && l.trim().length > 0
          )
        : [],
      officialMotto: cleanString(profile?.officialMotto),
      publicTagline: cleanString(profile?.publicTagline),
      primaryBrandColor: safeHexColor(profile?.primaryBrandColor),
      secondaryBrandColor: safeHexColor(profile?.secondaryBrandColor),
      isPublicProfileEnabled:
        typeof profile?.isPublicProfileEnabled === 'boolean'
          ? profile.isPublicProfileEnabled
          : null,
      profileCompletedAt: cleanString(profile?.profileCompletedAt),
      updatedAt: cleanString(profile?.updatedAt),
    },
    technical: {
      subdomain,
      slug: org.slug,
      customDomain,
      timezone: cleanString(profile?.timezone) ?? cleanString(org.timezone),
      currency: cleanString(org.currency)?.toUpperCase() ?? null,
      locale: cleanString(org.locale),
      country,
      maxCampuses:
        typeof org.maxCampuses === 'number' && Number.isFinite(org.maxCampuses)
          ? org.maxCampuses
          : null,
      storageQuotaBytes,
      storageQuotaLabel: formatStorageBytes(storageQuotaBytes),
    },
    timestamps: {
      createdAt: cleanString(org.createdAt),
      updatedAt: cleanString(org.updatedAt),
      activatedAt: cleanString(org.activatedAt),
      suspendedAt: cleanString(org.suspendedAt),
      cancellationRequestedAt: cleanString(org.cancellationRequestedAt),
      cancellationEffectiveAt: cleanString(org.cancellationEffectiveAt),
      cancelledAt: cleanString(org.cancelledAt),
      archivedAt: cleanString(org.archivedAt),
      closedAt: cleanString(org.closedAt),
    },
    campuses: mappedCampuses,
    mainCampus,
    admins: mappedAdmins,
    primaryAdmin,
    onboarding: {
      hasRecord: Boolean(onboarding),
      currentStepKey: cleanString(onboarding?.currentStepKey),
      completedSteps: Array.isArray(onboarding?.completedSteps)
        ? onboarding!.completedSteps.filter((s) => typeof s === 'string')
        : [],
      skippedSteps: Array.isArray(onboarding?.skippedSteps)
        ? onboarding!.skippedSteps.filter((s) => typeof s === 'string')
        : [],
      completionPercent:
        typeof onboarding?.completionPercent === 'number'
          ? onboarding.completionPercent
          : null,
      isReadyForActivation:
        typeof onboarding?.isReadyForActivation === 'boolean'
          ? onboarding.isReadyForActivation
          : null,
      submittedForActivationAt: cleanString(onboarding?.submittedForActivationAt),
      submissionNotes: cleanString(onboarding?.submissionNotes),
      lastReviewedAt: cleanString(onboarding?.lastReviewedAt),
      updatedAt: cleanString(onboarding?.updatedAt),
    },
    readiness: {
      available: Boolean(readiness),
      completionPercent:
        typeof readiness?.completionPercent === 'number'
          ? readiness.completionPercent
          : null,
      isReadyForActivation:
        typeof readiness?.isReadyForActivation === 'boolean'
          ? readiness.isReadyForActivation
          : null,
      missingRequiredItems: Array.isArray(readiness?.missingRequiredItems)
        ? readiness.missingRequiredItems.filter(
            (i) => typeof i === 'string' && i.trim().length > 0
          )
        : [],
    },
  };
}

const KNOWN_OWNER_INVITATION_STATUSES = new Set([
  'pending',
  'sent',
  'accepted',
  'expired',
  'revoked',
  'failed',
]);

export function mapOwnerInvitationDto(
  dto: PlatformOrganizationOwnerInvitationDto
): OrganizationOwnerInvitationItem {
  const normalizedStatus = dto.status.trim().toLowerCase();
  const isKnownStatus = KNOWN_OWNER_INVITATION_STATUSES.has(normalizedStatus);
  const expiresMs = Date.parse(dto.expiresAt);
  const isExpiredByTime =
    normalizedStatus === 'pending' &&
    !Number.isNaN(expiresMs) &&
    expiresMs <= Date.now();
  // Preserve backend status verbatim (lowercased for Badge styling); never
  // rewrite an unknown status to another state.
  return {
    id: dto.id,
    invitedEmail: dto.invitedEmail,
    status: normalizedStatus,
    isKnownStatus,
    isExpiredByTime,
    canResend: normalizedStatus === 'pending' || normalizedStatus === 'expired',
    canRevoke: normalizedStatus === 'pending' || normalizedStatus === 'expired',
    expiresAt: dto.expiresAt,
    lastSentAt: dto.lastSentAt,
    resendCount: dto.resendCount,
    acceptedAt: cleanString(dto.acceptedAt),
    revokedAt: cleanString(dto.revokedAt),
    revocationReason: cleanString(dto.revocationReason),
    createdAt: dto.createdAt,
  };
}

export function mapLifecycleEventDto(
  dto: PlatformTenantLifecycleEventDto
): OrganizationLifecycleEventItem {
  return {
    id: dto.id,
    fromStatus: dto.fromStatus.toLowerCase(),
    toStatus: dto.toStatus.toLowerCase(),
    reason: dto.reason,
    hasApprovalReference: Boolean(cleanString(dto.approvalId)),
    actorShortId: shortId(dto.actorId),
    createdAt: dto.createdAt,
  };
}

export function mapProvisioningHistoryDto(
  dto: PlatformProvisioningHistoryDto
): OrganizationProvisioningViewModel {
  const jobs = dto.jobs.map((job) => ({
    id: job.id,
    status: job.status.toLowerCase(),
    currentStage: job.currentStage,
    totalStages: job.totalStages,
    attemptCount: job.attemptCount,
    requestedPlanId: cleanString(job.requestedPlanId),
    lastErrorCode: cleanString(job.lastErrorCode),
    lastErrorMessage: scrubOptionalMessage(job.lastErrorMessage),
    startedAt: cleanString(job.startedAt),
    completedAt: cleanString(job.completedAt),
    compensatedAt: cleanString(job.compensatedAt),
    createdAt: job.createdAt,
  }));

  const latestRaw = dto.jobs[0] ?? null;
  const latestJob = latestRaw
    ? {
        id: latestRaw.id,
        status: latestRaw.status.toLowerCase(),
        currentStage: latestRaw.currentStage,
        totalStages: latestRaw.totalStages,
        attemptCount: latestRaw.attemptCount,
        requestedPlanId: cleanString(latestRaw.requestedPlanId),
        lastErrorCode: cleanString(latestRaw.lastErrorCode),
        lastErrorMessage: scrubOptionalMessage(latestRaw.lastErrorMessage),
        startedAt: cleanString(latestRaw.startedAt),
        completedAt: cleanString(latestRaw.completedAt),
        compensatedAt: cleanString(latestRaw.compensatedAt),
        createdAt: latestRaw.createdAt,
      }
    : null;

  const stageLogs = dto.stageLogs.map((log) => ({
    id: log.id,
    jobId: log.jobId,
    stageNumber: log.stageNumber,
    stageKey: log.stageKey,
    stageLabel: formatEnumLabel(log.stageKey),
    attemptNumber: log.attemptNumber,
    status: log.status.toLowerCase(),
    compensationStatus: cleanString(log.compensationStatus),
    errorMessage: scrubOptionalMessage(log.errorMessage),
    executedAt: log.executedAt,
  }));

  return {
    latestJob,
    jobs,
    stageLogs,
    pagination: dto.pagination ? { ...dto.pagination } : null,
  };
}

export function mapRegistrationReviewDto(
  dto: PlatformRegistrationReviewItemDto
): OrganizationRegistrationReviewItem {
  const checklist = dto.review.checklist ?? {};
  const checklistEntries = Object.entries(checklist).map(([key, checked]) => ({
    key,
    label: formatEnumLabel(key),
    checked: Boolean(checked),
  }));

  return {
    id: dto.review.id,
    status: dto.review.status.toLowerCase(),
    checklistEntries,
    reviewNotes: cleanString(dto.review.reviewNotes),
    rejectionReason: cleanString(dto.review.rejectionReason),
    reviewedAt: cleanString(dto.review.reviewedAt),
    updatedAt: dto.review.updatedAt,
  };
}

export function mapSubscriptionDetailDto(
  dto: PlatformTenantSubscriptionDetailDto,
  plansById?: ReadonlyMap<string, PlatformPlanDto> | null
): OrganizationSubscriptionViewModel {
  const sub = dto.subscriptionState;
  const profile = dto.commercialProfile;
  const planId = cleanString(profile?.planId) ?? cleanString(sub?.planId) ?? null;
  const plan = planId ? plansById?.get(planId) ?? null : null;

  const currency = cleanString(profile?.currency)?.toUpperCase() ?? plan?.currency?.toUpperCase() ?? null;
  const unitPriceFormatted =
    profile && typeof profile.unitPriceMinor === 'number' && currency
      ? formatMinorCurrency(profile.unitPriceMinor, currency)
      : null;

  const planLimits = plan
    ? {
        maxStudents:
          typeof plan.limits?.maxStudents === 'number'
            ? plan.limits.maxStudents
            : typeof plan.maxStudents === 'number' && plan.maxStudents > 0
              ? plan.maxStudents
              : null,
        maxUsers:
          typeof plan.limits?.maxUsers === 'number'
            ? plan.limits.maxUsers
            : typeof plan.maxStaff === 'number' && plan.maxStaff > 0
              ? plan.maxStaff
              : null,
        maxCampuses:
          typeof plan.limits?.maxCampuses === 'number'
            ? plan.limits.maxCampuses
            : typeof plan.maxCampuses === 'number' && plan.maxCampuses > 0
              ? plan.maxCampuses
              : null,
        maxStorageGb:
          typeof plan.limits?.maxStorageGb === 'number'
            ? plan.limits.maxStorageGb
            : null,
      }
    : null;

  const addons = (dto.addons ?? []).map(({ assignment, addon }) => ({
    id: assignment.id,
    name: addon.name,
    code: addon.code,
    status: assignment.status.toLowerCase(),
    quantity: assignment.quantity,
    priceFormatted: formatMinorCurrency(
      assignment.unitPriceMinor,
      assignment.currency
    ),
    billingCycleLabel: cleanString(addon.billingCycle)
      ? formatEnumLabel(addon.billingCycle!)
      : null,
    expiresAt: cleanString(assignment.expiresAt),
  }));

  const recentHistory = (dto.recentHistory ?? []).map((h) => ({
    id: h.id,
    eventLabel: formatEnumLabel(h.eventType),
    previousPlanId: cleanString(h.previousPlanId),
    newPlanId: cleanString(h.newPlanId),
    previousStatus: cleanString(h.previousStatus)?.toLowerCase() ?? null,
    newStatus: cleanString(h.newStatus)?.toLowerCase() ?? null,
    reason: cleanString(h.reason),
    createdAt: h.createdAt,
  }));

  return {
    hasSubscriptionRecord: Boolean(sub),
    hasCommercialProfile: Boolean(profile),
    planId,
    planName: plan?.name ?? null,
    planVersion:
      typeof profile?.planVersion === 'number' ? profile.planVersion : null,
    isPlanNameResolved: Boolean(plan?.name),
    effectiveStatus: cleanString(sub?.status)?.toLowerCase() ?? null,
    billingCycleLabel: cleanString(profile?.billingCycle)
      ? formatEnumLabel(profile!.billingCycle)
      : null,
    currency,
    unitPriceFormatted,
    billingEmail: cleanString(profile?.billingEmail),
    taxExempt: typeof profile?.taxExempt === 'boolean' ? profile.taxExempt : null,
    autoRenew: typeof profile?.autoRenew === 'boolean' ? profile.autoRenew : null,
    cancelAtPeriodEnd:
      typeof profile?.cancelAtPeriodEnd === 'boolean'
        ? profile.cancelAtPeriodEnd
        : null,
    paymentFailureCount:
      typeof profile?.paymentFailureCount === 'number'
        ? profile.paymentFailureCount
        : null,
    trialEndsAt:
      cleanString(profile?.trialEndsAt) ?? cleanString(sub?.trialEndsAt),
    currentPeriodStart: cleanString(profile?.currentPeriodStart),
    currentPeriodEnd:
      cleanString(profile?.currentPeriodEnd) ??
      cleanString(sub?.currentPeriodEnd),
    graceEndsAt: cleanString(profile?.graceEndsAt),
    cancellationRequestedAt: cleanString(profile?.cancellationRequestedAt),
    cancellationReason: cleanString(profile?.cancellationReason),
    cancelledAt: cleanString(profile?.cancelledAt),
    suspendedAt: cleanString(profile?.suspendedAt),
    lastPaymentFailedAt: cleanString(profile?.lastPaymentFailedAt),
    planLimits,
    addons,
    recentHistory,
  };
}

export function mapInvoiceListItemDto(
  dto: PlatformBillingInvoiceListItemDto
): OrganizationInvoiceItem {
  const inv = dto.invoice;
  return {
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    billingCycleLabel: formatEnumLabel(inv.billingCycle),
    periodStart: inv.periodStart,
    periodEnd: inv.periodEnd,
    dueAt: inv.dueAt,
    currency: inv.currency.toUpperCase(),
    totalFormatted: formatMinorCurrency(inv.totalMinor, inv.currency),
    amountPaidFormatted: formatMinorCurrency(inv.amountPaidMinor, inv.currency),
    balanceDueFormatted: formatMinorCurrency(inv.balanceDueMinor, inv.currency),
    balanceDueMinor: inv.balanceDueMinor,
    status: inv.status.toLowerCase(),
    issuedAt: cleanString(inv.issuedAt),
    paidAt: cleanString(inv.paidAt),
    createdAt: inv.createdAt,
  };
}

export function mapSupportTicketSummaryDto(
  dto: PlatformSupportTicketListItemDto
): OrganizationSupportTicketItem {
  const t = dto.ticket;
  return {
    id: t.id,
    ticketNumber: t.ticketNumber,
    categoryLabel: formatEnumLabel(t.category),
    subject: t.subject,
    priority: t.priority.toLowerCase(),
    severity: t.severity.toLowerCase(),
    status: t.status.toLowerCase(),
    assignedShortId: shortId(t.assignedTo),
    escalatedShortId: shortId(t.escalatedTo),
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

export function mapExceptionSummaryDto(
  dto: PlatformOperationalExceptionItemDto
): OrganizationExceptionItem {
  return {
    id: dto.id,
    exceptionCode: dto.exceptionCode,
    categoryLabel: formatEnumLabel(dto.category),
    severity: dto.severity.toLowerCase(),
    status: dto.status.toLowerCase(),
    title: dto.title,
    description: scrubOptionalMessage(dto.description) ?? '',
    slaDueAt: cleanString(dto.slaDueAt),
    resolvedAt: cleanString(dto.resolvedAt),
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

export function mapApprovalSummaryDto(
  dto: PlatformApprovalItemDto
): OrganizationApprovalItem {
  return {
    id: dto.id,
    categoryLabel: formatEnumLabel(dto.category),
    status: dto.status.toLowerCase(),
    priority: dto.priority.toLowerCase(),
    title: dto.title,
    summary: scrubOptionalMessage(dto.summary) ?? '',
    requiresDualApproval: Boolean(dto.requiresDualApproval),
    approvalsCount:
      typeof dto.approvalsCount === 'number' ? dto.approvalsCount : 0,
    requiredApprovalsCount:
      typeof dto.requiredApprovalsCount === 'number'
        ? dto.requiredApprovalsCount
        : 1,
    requestedByShortId: shortId(dto.requestedBy),
    assignedShortId: shortId(dto.assignedTo),
    slaDueAt: cleanString(dto.slaDueAt),
    resolvedAt: cleanString(dto.resolvedAt),
    createdAt: dto.createdAt,
  };
}

export function mapAuditActivityDto(
  dto: PlatformAuditLogItemDto
): OrganizationAuditActivityItem {
  const upperOutcome = dto.outcome.toUpperCase();
  const outcomeVariant: OrganizationAuditActivityItem['outcomeVariant'] =
    upperOutcome === 'SUCCESS'
      ? 'success'
      : upperOutcome === 'FAILURE' || upperOutcome === 'DENIED'
        ? 'error'
        : upperOutcome === 'PARTIAL'
          ? 'warning'
          : 'neutral';

  const resShort = shortId(dto.resourceId);
  const resourceLabel = resShort
    ? `${formatEnumLabel(dto.resourceType)} (${resShort})`
    : formatEnumLabel(dto.resourceType);

  const actorTypeLabel = dto.actorType.replace(/_/g, ' ').toLowerCase();
  const actorShort = shortId(dto.actorId);
  const actorLabel = actorShort
    ? `${actorTypeLabel} (${actorShort})`
    : actorTypeLabel;

  return {
    id: dto.id,
    actionLabel: formatEnumLabel(dto.action),
    outcome: upperOutcome,
    outcomeVariant,
    resourceLabel,
    actorLabel,
    occurredAt: dto.occurredAt,
  };
}
