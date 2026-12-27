/**
 * Pure query builders, DTO mappers, and error helpers translating verified
 * `GET /api/platform/v1/organizations` responses into view models for the
 * Super Admin Organizations Directory.
 *
 * Data integrity & security rules:
 * - Zero fabricated fields (no fake readiness scores, campus counts, admin names,
 *   provisioning states, or placeholder domains).
 * - Only backend-supported query parameters (`page`, `limit`, `lifecycleStatus`,
 *   `institutionType`, `country`, `search`) are constructed and sent.
 * - `lifecycleStatus` is strictly allowlisted against the 12 canonical PostgreSQL
 *   enum values before dispatch (prevents invalid enum casts server-side).
 * - Reuses `sanitizeOverviewError` so SQL, stack traces, and secrets never leak.
 */

import type { PlatformOrganizationSummaryDto } from '@/lib/api/contracts';
import type { ListPlatformOrganizationsQuery } from '@/lib/api/platformService';
import { PlatformApiError } from '@/lib/api/dataSource';
import {
  CANONICAL_TENANT_LIFECYCLE_STATUSES,
  normalizeTenantLifecycleStatus,
} from '@/lib/lifecycle/canonical-lifecycle';
import {
  sanitizeOverviewError,
  type SanitizedOverviewError,
} from '@/lib/overview/platformOverviewMapper';

export type SanitizedDirectoryError = SanitizedOverviewError;

export const DEFAULT_DIRECTORY_PAGE_SIZE = 25;
export const MAX_DIRECTORY_PAGE_SIZE = 100;
export const DIRECTORY_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export const DIRECTORY_SEARCH_DEBOUNCE_MS = 300;
export const DIRECTORY_MAX_SEARCH_LENGTH = 120;

export const BACKEND_INSTITUTION_TYPES = [
  'NURSERY',
  'PRIMARY',
  'NURSERY_PRIMARY',
  'SECONDARY',
  'COMBINED',
  'COLLEGE',
  'VOCATIONAL',
  'INTERNATIONAL',
] as const;

export type BackendInstitutionType = (typeof BACKEND_INSTITUTION_TYPES)[number];

const BACKEND_INSTITUTION_TYPE_SET = new Set<string>(BACKEND_INSTITUTION_TYPES);

const BACKEND_LIFECYCLE_STATUS_UPPER = CANONICAL_TENANT_LIFECYCLE_STATUSES.map(
  (status) => status.toUpperCase()
);
const BACKEND_LIFECYCLE_STATUS_SET = new Set<string>(
  BACKEND_LIFECYCLE_STATUS_UPPER
);

const INSTITUTION_TYPE_LABELS: Readonly<Record<string, string>> = {
  NURSERY: 'Nursery',
  PRIMARY: 'Primary',
  NURSERY_PRIMARY: 'Nursery / Primary',
  SECONDARY: 'Secondary',
  COMBINED: 'Combined',
  COLLEGE: 'College',
  VOCATIONAL: 'Vocational',
  INTERNATIONAL: 'International',
  K12: 'K-12',
  HIGHER_EDUCATION: 'Higher Education',
};

const LIFECYCLE_LABELS: Readonly<Record<string, string>> = {
  DRAFT: 'Draft',
  REGISTRATION_PENDING: 'Registration Pending',
  ONBOARDING_IN_PROGRESS: 'Onboarding In Progress',
  AWAITING_CONFIGURATION: 'Awaiting Configuration',
  AWAITING_ACTIVATION: 'Awaiting Activation',
  TRIAL: 'Trial',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  CANCELLATION_PENDING: 'Cancellation Pending',
  CANCELLED: 'Cancelled',
  ARCHIVED: 'Archived',
  CLOSED: 'Closed',
};

export const BACKEND_LIFECYCLE_FILTER_OPTIONS = [
  { label: 'All Lifecycle Statuses', value: 'all' },
  ...BACKEND_LIFECYCLE_STATUS_UPPER.map((value) => ({
    label: LIFECYCLE_LABELS[value] ?? value.replace(/_/g, ' '),
    value,
  })),
];

export const BACKEND_INSTITUTION_TYPE_FILTER_OPTIONS = [
  { label: 'All Institution Types', value: 'all' },
  ...BACKEND_INSTITUTION_TYPES.map((value) => ({
    label: INSTITUTION_TYPE_LABELS[value] ?? value.replace(/_/g, ' '),
    value,
  })),
];

const ISO2_COUNTRY_REGEX = /^[A-Z]{2}$/;

export interface OrganizationsDirectoryFilterState {
  search: string;
  lifecycleStatus: string;
  institutionType: string;
  country: string;
}

export interface OrganizationsDirectoryQueryInput
  extends OrganizationsDirectoryFilterState {
  page: number;
  limit: number;
}

export interface OrganizationDirectoryItem {
  id: string;
  name: string;
  legalName: string | null;
  code: string;
  slug: string;
  subdomain: string;
  customDomain: string | null;
  institutionTypeRaw: string | null;
  institutionTypeLabel: string | null;
  institutionTypeSource: 'institutionType' | 'classification' | null;
  ownershipTypeLabel: string | null;
  lifecycleStatus: string;
  onboardingStatus: string | null;
  planId: string | null;
  planLabel: string | null;
  isPlanNameResolved: boolean;
  country: string | null;
  locationLabel: string | null;
  currency: string | null;
  timezone: string | null;
  contactEmail: string | null;
  maxCampuses: number | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export type DirectoryEmptyStateKind =
  | 'empty_directory'
  | 'no_search_results'
  | 'no_filter_results'
  | 'no_search_and_filter_results';

function formatEnumLabel(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function normalizeCountryFilterInput(raw: string): string {
  return raw.trim().toUpperCase();
}

export function getCountryFilterValidationError(raw: string): string | null {
  const normalized = normalizeCountryFilterInput(raw);
  if (!normalized) return null;
  if (!ISO2_COUNTRY_REGEX.test(normalized)) {
    return 'Use a 2-letter ISO country code (e.g. NG, GH, GB, US).';
  }
  return null;
}

/**
 * Builds the exact query payload supported by `GET /api/platform/v1/organizations`.
 * Unsupported filters (plan, campus count, provisioning status, sorting) are excluded.
 */
export function buildOrganizationsDirectoryQuery(
  input: OrganizationsDirectoryQueryInput
): ListPlatformOrganizationsQuery {
  const page =
    Number.isInteger(input.page) && input.page >= 1 ? input.page : 1;
  const rawLimit = Number.isInteger(input.limit)
    ? input.limit
    : DEFAULT_DIRECTORY_PAGE_SIZE;
  const limit = Math.min(Math.max(rawLimit, 1), MAX_DIRECTORY_PAGE_SIZE);

  const query: ListPlatformOrganizationsQuery = { page, limit };

  const trimmedSearch = input.search.trim().slice(0, DIRECTORY_MAX_SEARCH_LENGTH);
  if (trimmedSearch.length > 0) {
    query.search = trimmedSearch;
  }

  const normalizedLifecycle = input.lifecycleStatus.trim().toUpperCase();
  if (
    normalizedLifecycle &&
    normalizedLifecycle !== 'ALL' &&
    BACKEND_LIFECYCLE_STATUS_SET.has(normalizedLifecycle)
  ) {
    query.lifecycleStatus = normalizedLifecycle;
  }

  const normalizedInstitutionType = input.institutionType.trim().toUpperCase();
  if (
    normalizedInstitutionType &&
    normalizedInstitutionType !== 'ALL' &&
    BACKEND_INSTITUTION_TYPE_SET.has(normalizedInstitutionType)
  ) {
    query.institutionType = normalizedInstitutionType;
  }

  const normalizedCountry = normalizeCountryFilterInput(input.country);
  if (normalizedCountry && ISO2_COUNTRY_REGEX.test(normalizedCountry)) {
    query.country = normalizedCountry;
  }

  return query;
}

export function hasActiveDirectoryFilters(
  filters: OrganizationsDirectoryFilterState
): boolean {
  const hasSearch = filters.search.trim().length > 0;
  const hasLifecycle =
    filters.lifecycleStatus.trim() !== '' &&
    filters.lifecycleStatus.trim().toLowerCase() !== 'all';
  const hasInstitutionType =
    filters.institutionType.trim() !== '' &&
    filters.institutionType.trim().toLowerCase() !== 'all';
  const hasCountry = normalizeCountryFilterInput(filters.country).length > 0;
  return hasSearch || hasLifecycle || hasInstitutionType || hasCountry;
}

export function classifyDirectoryEmptyState(
  filters: OrganizationsDirectoryFilterState
): DirectoryEmptyStateKind {
  const hasSearch = filters.search.trim().length > 0;
  const hasFilter =
    (filters.lifecycleStatus.trim() !== '' &&
      filters.lifecycleStatus.trim().toLowerCase() !== 'all') ||
    (filters.institutionType.trim() !== '' &&
      filters.institutionType.trim().toLowerCase() !== 'all') ||
    ISO2_COUNTRY_REGEX.test(normalizeCountryFilterInput(filters.country));

  if (hasSearch && hasFilter) return 'no_search_and_filter_results';
  if (hasSearch) return 'no_search_results';
  if (hasFilter) return 'no_filter_results';
  return 'empty_directory';
}

export function formatInstitutionTypeLabel(
  institutionType: string | null | undefined,
  classification?: string | null | undefined
): {
  raw: string | null;
  label: string | null;
  source: 'institutionType' | 'classification' | null;
} {
  const cleanInst = institutionType?.trim();
  if (cleanInst) {
    const upper = cleanInst.toUpperCase();
    return {
      raw: upper,
      label: INSTITUTION_TYPE_LABELS[upper] ?? formatEnumLabel(cleanInst),
      source: 'institutionType',
    };
  }

  const cleanClass = classification?.trim();
  if (cleanClass) {
    const upper = cleanClass.toUpperCase();
    return {
      raw: upper,
      label: INSTITUTION_TYPE_LABELS[upper] ?? formatEnumLabel(cleanClass),
      source: 'classification',
    };
  }

  return { raw: null, label: null, source: null };
}

export function mapOrganizationDtoToDirectoryItem(
  dto: PlatformOrganizationSummaryDto,
  planNameById?: ReadonlyMap<string, string> | null
): OrganizationDirectoryItem {
  const rawLifecycle = (dto.lifecycleStatus || dto.status || '').trim();
  const normalizedLifecycle = normalizeTenantLifecycleStatus(rawLifecycle);
  const lifecycleStatus =
    normalizedLifecycle !== 'unknown'
      ? normalizedLifecycle
      : rawLifecycle
        ? rawLifecycle.toLowerCase()
        : 'unknown';

  const typeInfo = formatInstitutionTypeLabel(
    dto.institutionType,
    dto.classification
  );

  const planId =
    typeof dto.planId === 'string' && dto.planId.trim().length > 0
      ? dto.planId.trim()
      : null;
  const resolvedPlanName = planId ? planNameById?.get(planId) ?? null : null;

  const country =
    typeof dto.country === 'string' && dto.country.trim().length > 0
      ? dto.country.trim().toUpperCase()
      : null;
  const city =
    typeof dto.city === 'string' && dto.city.trim().length > 0
      ? dto.city.trim()
      : null;
  const stateOrProvince =
    typeof dto.stateOrProvince === 'string' && dto.stateOrProvince.trim().length > 0
      ? dto.stateOrProvince.trim()
      : null;
  const locationParts = [city, stateOrProvince, country].filter(Boolean);

  const legalNameRaw =
    typeof dto.legalName === 'string' && dto.legalName.trim().length > 0
      ? dto.legalName.trim()
      : null;
  const legalName =
    legalNameRaw && legalNameRaw.toLowerCase() !== dto.name.trim().toLowerCase()
      ? legalNameRaw
      : null;

  const ownershipTypeRaw =
    typeof dto.ownershipType === 'string' && dto.ownershipType.trim().length > 0
      ? dto.ownershipType.trim()
      : null;

  const customDomain =
    typeof dto.customDomain === 'string' && dto.customDomain.trim().length > 0
      ? dto.customDomain.trim()
      : null;

  const contactEmail =
    typeof dto.contactEmail === 'string' && dto.contactEmail.trim().length > 0
      ? dto.contactEmail.trim()
      : null;

  return {
    id: dto.id,
    name: dto.name,
    legalName,
    code: dto.code,
    slug: dto.slug,
    subdomain: dto.subdomain || dto.slug,
    customDomain,
    institutionTypeRaw: typeInfo.raw,
    institutionTypeLabel: typeInfo.label,
    institutionTypeSource: typeInfo.source,
    ownershipTypeLabel: ownershipTypeRaw
      ? formatEnumLabel(ownershipTypeRaw)
      : null,
    lifecycleStatus,
    onboardingStatus: dto.onboardingStatus ?? null,
    planId,
    planLabel: planId ? resolvedPlanName || planId : null,
    isPlanNameResolved: Boolean(resolvedPlanName),
    country,
    locationLabel: locationParts.length > 0 ? locationParts.join(', ') : null,
    currency:
      typeof dto.currency === 'string' && dto.currency.trim().length > 0
        ? dto.currency.trim().toUpperCase()
        : null,
    timezone:
      typeof dto.timezone === 'string' && dto.timezone.trim().length > 0
        ? dto.timezone.trim()
        : null,
    contactEmail,
    maxCampuses:
      typeof dto.maxCampuses === 'number' && Number.isFinite(dto.maxCampuses)
        ? dto.maxCampuses
        : null,
    createdAt: dto.createdAt ?? null,
    updatedAt: dto.updatedAt ?? null,
  };
}

export function sanitizeDirectoryError(error: unknown): SanitizedDirectoryError {
  if (error instanceof PlatformApiError) {
    return sanitizeOverviewError(error);
  }
  return {
    title: 'Unexpected Error',
    message:
      'An unexpected error occurred while loading the organizations directory.',
    retryable: true,
    isForbidden: false,
    isUnauthorized: false,
    isInvalidResponse: false,
  };
}
