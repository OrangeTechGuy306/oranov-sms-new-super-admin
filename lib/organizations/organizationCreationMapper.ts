/**
 * Pure schemas, payload builders, DTO mappers, and error sanitizers for the
 * Super Admin Organization Creation live backend integration (Phase 87E).
 *
 * Strictly aligned with:
 *   POST /api/platform/v1/organizations
 *   (`backend/src/modules/organization/organization.schemas.ts`)
 *
 * Security & data integrity rules:
 * - Zero unsupported fields in emitted payloads (backend uses `.strict()`).
 * - Empty optional strings are omitted cleanly (never sent as `""`).
 * - Plan selector sends `plan.id` (`plan_starter`, `plan_standard`, etc.),
 *   NOT `plan.code` (`STARTER`), matching backend `organization.repository.ts`.
 * - Never includes or exposes invitation tokens, token hashes, or raw metadata.
 * - Never persists personal contact/owner form data to `localStorage`.
 * - Reuses `sanitizeOverviewError` and `containsInternalErrorLeak` so SQL,
 *   stack traces, connection URIs, and secrets never surface in UI messages.
 */

import {
  BACKEND_ORG_INITIAL_LIFECYCLE_STATUSES,
  BACKEND_ORG_INSTITUTION_TYPES,
  BACKEND_ORG_OWNERSHIP_TYPES,
  createPlatformOrganizationRequestSchema,
  type BackendOrgSubscriptionSetupStatus,
  type CreatePlatformOrganizationRequest,
  type CreatePlatformOrganizationResponseDto,
  type PlatformOrganizationSummaryDto,
  type PlatformPlanDto,
} from '@/lib/api/contracts';
import { PlatformApiError } from '@/lib/api/dataSource';
import {
  containsInternalErrorLeak,
  sanitizeOverviewError,
  type SanitizedOverviewError,
} from '@/lib/overview/platformOverviewMapper';
import { scrubIdempotencyKeyLeak } from '@/lib/organizations/organizationCreationIdempotency';

export type BackendInstitutionTypeValue =
  (typeof BACKEND_ORG_INSTITUTION_TYPES)[number];
export type BackendOwnershipTypeValue =
  (typeof BACKEND_ORG_OWNERSHIP_TYPES)[number];
export type BackendInitialLifecycleStatusValue =
  (typeof BACKEND_ORG_INITIAL_LIFECYCLE_STATUSES)[number];

export const CREATION_STEPS = [
  { id: 1, title: 'Identity', subtitle: 'Name, Code & Status' },
  { id: 2, title: 'Classification', subtitle: 'Type & Education' },
  { id: 3, title: 'Contact', subtitle: 'Email, Phone & Address' },
  { id: 4, title: 'Regional & Campus', subtitle: 'Defaults & Main Campus' },
  { id: 5, title: 'Owner & Plan', subtitle: 'Invite & Baseline Tier' },
  { id: 6, title: 'Review & Create', subtitle: 'Verify & Submit' },
] as const;

export const INSTITUTION_TYPE_OPTIONS: ReadonlyArray<{
  value: BackendInstitutionTypeValue;
  label: string;
  description: string;
}> = [
  { value: 'NURSERY', label: 'Nursery', description: 'Early childhood & pre-primary' },
  { value: 'PRIMARY', label: 'Primary', description: 'Elementary / primary schooling' },
  {
    value: 'NURSERY_PRIMARY',
    label: 'Nursery / Primary',
    description: 'Combined early years and primary school',
  },
  { value: 'SECONDARY', label: 'Secondary', description: 'Junior / senior secondary or high school' },
  { value: 'COMBINED', label: 'Combined', description: 'All-through nursery to secondary' },
  { value: 'COLLEGE', label: 'College', description: 'Tertiary or polytechnic college' },
  { value: 'VOCATIONAL', label: 'Vocational', description: 'Technical & trade training institute' },
  { value: 'INTERNATIONAL', label: 'International', description: 'IB / international curriculum school' },
];

export const OWNERSHIP_TYPE_OPTIONS: ReadonlyArray<{
  value: BackendOwnershipTypeValue;
  label: string;
}> = [
  { value: 'PRIVATE', label: 'Private' },
  { value: 'PUBLIC', label: 'Public' },
  { value: 'FAITH_BASED', label: 'Faith-Based' },
  { value: 'NON_PROFIT', label: 'Non-Profit' },
  { value: 'CORPORATE', label: 'Corporate' },
  { value: 'NETWORK', label: 'Network / Group' },
  { value: 'GOVERNMENT', label: 'Government' },
];

export const INITIAL_LIFECYCLE_STATUS_OPTIONS: ReadonlyArray<{
  value: BackendInitialLifecycleStatusValue;
  label: string;
  description: string;
}> = [
  {
    value: 'ONBOARDING_IN_PROGRESS',
    label: 'Onboarding In Progress (Default)',
    description: 'Ready for guided setup and owner activation.',
  },
  {
    value: 'DRAFT',
    label: 'Draft',
    description: 'Staged internal record prior to review or onboarding.',
  },
  {
    value: 'REGISTRATION_PENDING',
    label: 'Registration Pending',
    description: 'Awaiting registration review and approval.',
  },
];

export const INSTITUTION_CATEGORY_OPTIONS: ReadonlyArray<{
  value: string;
  label: string;
}> = [
  { value: 'nursery', label: 'Nursery / Early Years' },
  { value: 'primary', label: 'Primary / Elementary' },
  { value: 'secondary', label: 'Secondary / High School' },
  { value: 'combined', label: 'Combined (All-Through)' },
  { value: 'college', label: 'College / Tertiary' },
  { value: 'vocational', label: 'Vocational & Trade' },
  { value: 'international', label: 'International Curriculum' },
];

export interface CountryPreset {
  code: string;
  name: string;
  defaultCurrency: string;
  defaultTimezone: string;
  defaultLocale: string;
  defaultEducationSystem: string;
  defaultPhonePrefix: string;
}

/**
 * Mirrors `COUNTRY_DIRECTORY` from `backend/src/modules/organization/reference-data.ts`.
 * Operators may still enter any valid 2-letter ISO 3166-1 alpha-2 country code.
 */
export const COUNTRY_PRESETS: ReadonlyArray<CountryPreset> = [
  {
    code: 'NG',
    name: 'Nigeria',
    defaultCurrency: 'NGN',
    defaultTimezone: 'Africa/Lagos',
    defaultLocale: 'en-NG',
    defaultEducationSystem: 'NIGERIA_6_3_3_4',
    defaultPhonePrefix: '+234',
  },
  {
    code: 'GH',
    name: 'Ghana',
    defaultCurrency: 'GHS',
    defaultTimezone: 'Africa/Accra',
    defaultLocale: 'en-GH',
    defaultEducationSystem: 'WEST_AFRICA_BASIC_SHS',
    defaultPhonePrefix: '+233',
  },
  {
    code: 'KE',
    name: 'Kenya',
    defaultCurrency: 'KES',
    defaultTimezone: 'Africa/Nairobi',
    defaultLocale: 'en-KE',
    defaultEducationSystem: 'KENYA_CBC',
    defaultPhonePrefix: '+254',
  },
  {
    code: 'ZA',
    name: 'South Africa',
    defaultCurrency: 'ZAR',
    defaultTimezone: 'Africa/Johannesburg',
    defaultLocale: 'en-ZA',
    defaultEducationSystem: 'COMMONWEALTH_PRIMARY_SECONDARY',
    defaultPhonePrefix: '+27',
  },
  {
    code: 'GB',
    name: 'United Kingdom',
    defaultCurrency: 'GBP',
    defaultTimezone: 'Europe/London',
    defaultLocale: 'en-GB',
    defaultEducationSystem: 'UK_NATIONAL',
    defaultPhonePrefix: '+44',
  },
  {
    code: 'US',
    name: 'United States',
    defaultCurrency: 'USD',
    defaultTimezone: 'America/New_York',
    defaultLocale: 'en-US',
    defaultEducationSystem: 'US_K12',
    defaultPhonePrefix: '+1',
  },
  {
    code: 'CA',
    name: 'Canada',
    defaultCurrency: 'CAD',
    defaultTimezone: 'America/Toronto',
    defaultLocale: 'en-CA',
    defaultEducationSystem: 'US_K12',
    defaultPhonePrefix: '+1',
  },
  {
    code: 'AE',
    name: 'United Arab Emirates',
    defaultCurrency: 'AED',
    defaultTimezone: 'Asia/Dubai',
    defaultLocale: 'en-AE',
    defaultEducationSystem: 'IB_CONTINUUM',
    defaultPhonePrefix: '+971',
  },
  {
    code: 'IN',
    name: 'India',
    defaultCurrency: 'INR',
    defaultTimezone: 'Asia/Kolkata',
    defaultLocale: 'en-IN',
    defaultEducationSystem: 'COMMONWEALTH_PRIMARY_SECONDARY',
    defaultPhonePrefix: '+91',
  },
];

/**
 * Mirrors `EDUCATION_SYSTEM_TEMPLATES` from
 * `backend/src/modules/organization/reference-data.ts`.
 */
export const EDUCATION_SYSTEM_PRESETS: ReadonlyArray<{
  code: string;
  name: string;
  regionHint: string;
}> = [
  {
    code: 'NIGERIA_6_3_3_4',
    name: 'Nigeria Early Years & 6-3-3-4 Structure',
    regionHint: 'NG',
  },
  {
    code: 'UK_NATIONAL',
    name: 'British / UK National Curriculum',
    regionHint: 'GB',
  },
  {
    code: 'US_K12',
    name: 'US K-12 & International American Curriculum',
    regionHint: 'US',
  },
  {
    code: 'IB_CONTINUUM',
    name: 'International Baccalaureate (IB) Continuum',
    regionHint: 'INTL',
  },
  {
    code: 'COLLEGE_TVET',
    name: 'College, Polytechnic & Vocational Training',
    regionHint: 'INTL',
  },
];

export interface OrganizationCreationFormState {
  // Step 1: Identity
  name: string;
  legalName: string;
  code: string;
  slug: string;
  ownershipType: BackendOwnershipTypeValue;
  initialLifecycleStatus: BackendInitialLifecycleStatusValue;

  // Step 2: Classification & Education
  institutionType: BackendInstitutionTypeValue;
  institutionCategories: string[];
  educationSystemCode: string;

  // Step 3: Contact & Location
  contactEmail: string;
  contactPhone: string;
  website: string;
  country: string;
  stateOrProvince: string;
  city: string;
  addressLine1: string;
  addressLine2: string;
  postalCode: string;

  // Step 4: Regional Defaults & Main Campus
  currency: string;
  timezone: string;
  locale: string;
  maxCampuses: string;
  mainCampusName: string;
  mainCampusCode: string;
  mainCampusCity: string;
  mainCampusStateOrProvince: string;
  mainCampusTimezone: string;

  // Step 5: Initial Owner & Baseline Plan
  includeOwner: boolean;
  ownerFirstName: string;
  ownerLastName: string;
  ownerEmail: string;
  ownerPhone: string;
  planCode: string;
}

export const INITIAL_CREATION_FORM_STATE: OrganizationCreationFormState = {
  name: '',
  legalName: '',
  code: '',
  slug: '',
  ownershipType: 'PRIVATE',
  initialLifecycleStatus: 'ONBOARDING_IN_PROGRESS',

  institutionType: 'COMBINED',
  institutionCategories: ['combined'],
  educationSystemCode: '',

  contactEmail: '',
  contactPhone: '',
  website: '',
  country: 'NG',
  stateOrProvince: '',
  city: '',
  addressLine1: '',
  addressLine2: '',
  postalCode: '',

  currency: 'NGN',
  timezone: 'Africa/Lagos',
  locale: 'en-NG',
  maxCampuses: '',
  mainCampusName: '',
  mainCampusCode: 'MAIN',
  mainCampusCity: '',
  mainCampusStateOrProvince: '',
  mainCampusTimezone: '',

  includeOwner: true,
  ownerFirstName: '',
  ownerLastName: '',
  ownerEmail: '',
  ownerPhone: '',
  planCode: '',
};

export interface SubscriptionSetupPresentation {
  state: 'pending_setup' | 'commercial_active' | 'trialing' | 'unconfirmed';
  setupStatusKey: BackendOrgSubscriptionSetupStatus | 'UNCONFIRMED';
  statusLabel: string;
  commercialRecordLabel: string;
  baselineRecordLabel: string;
  badgeVariant: 'warning' | 'success' | 'info' | 'neutral';
  commercialBadgeVariant: 'warning' | 'success' | 'info' | 'neutral';
  isCommerciallyActivated: boolean;
  isTrialing: boolean;
  isPendingCommercialSetup: boolean;
  explanation: string;
}

export interface CreatedOrganizationResultView {
  id: string;
  name: string;
  legalName: string | null;
  code: string;
  slug: string;
  subdomain: string | null;
  institutionType: string;
  ownershipType: string | null;
  lifecycleStatus: string;
  country: string;
  currency: string;
  timezone: string;
  locale: string | null;
  maxCampuses: number | null;
  createdAt: string | null;
  mainCampus: {
    id: string;
    name: string;
    code: string;
    status: string;
    isMainCampus: boolean;
    city: string | null;
    stateOrProvince: string | null;
    timezone: string | null;
  };
  ownerUserId: string | null;
  rbacProvisioned: boolean;
  planId: string;
  commercialSubscriptionCreated: boolean;
  subscriptionSetupStatus: BackendOrgSubscriptionSetupStatus | string;
  subscriptionSetup: SubscriptionSetupPresentation;
  idempotencyReplayed: boolean;
  ownerInvitation: {
    id: string;
    invitedEmail: string;
    status: string;
    expiresAt: string;
    resendCount: number;
  } | null;
}

export interface SanitizedCreationError extends SanitizedOverviewError {
  fieldErrors: Record<string, string>;
  isConflict: boolean;
  isIdempotencyKeyConflict: boolean;
  isIdempotencyInProgress: boolean;
  isValidation: boolean;
  /**
   * True when the POST request may have committed on the backend before the
   * failure occurred (network drop, timeout, 5xx, malformed 502 response, or
   * IDEMPOTENCY_IN_PROGRESS). UI must block blind resubmission until verified.
   */
  isUncertainOutcome: boolean;
  retrySkipped: boolean;
}

export interface CreationPlanOption {
  id: string;
  name: string;
  code: string | null;
  tier: string;
  currency: string;
  maxCampuses: number | null;
  maxStudents: number | null;
  priceMonthly: number;
  priceAnnual: number;
}

const BACKEND_TO_FORM_FIELD_MAP: Readonly<Record<string, string>> = {
  name: 'name',
  legalName: 'legalName',
  code: 'code',
  slug: 'slug',
  ownershipType: 'ownershipType',
  initialLifecycleStatus: 'initialLifecycleStatus',
  institutionType: 'institutionType',
  institutionCategories: 'institutionCategories',
  educationSystemCode: 'educationSystemCode',
  contactEmail: 'contactEmail',
  contactPhone: 'contactPhone',
  website: 'website',
  country: 'country',
  stateOrProvince: 'stateOrProvince',
  city: 'city',
  addressLine1: 'addressLine1',
  addressLine2: 'addressLine2',
  postalCode: 'postalCode',
  currency: 'currency',
  timezone: 'timezone',
  locale: 'locale',
  maxCampuses: 'maxCampuses',
  planCode: 'planCode',
  'mainCampus.name': 'mainCampusName',
  'mainCampus.code': 'mainCampusCode',
  'mainCampus.city': 'mainCampusCity',
  'mainCampus.stateOrProvince': 'mainCampusStateOrProvince',
  'mainCampus.timezone': 'mainCampusTimezone',
  'ownerUser.firstName': 'ownerFirstName',
  'ownerUser.lastName': 'ownerLastName',
  'ownerUser.email': 'ownerEmail',
  'ownerUser.phone': 'ownerPhone',
};

const FORM_FIELD_TO_STEP_MAP: Readonly<Record<string, number>> = {
  name: 1,
  legalName: 1,
  code: 1,
  slug: 1,
  ownershipType: 1,
  initialLifecycleStatus: 1,
  institutionType: 2,
  institutionCategories: 2,
  educationSystemCode: 2,
  contactEmail: 3,
  contactPhone: 3,
  website: 3,
  country: 3,
  stateOrProvince: 3,
  city: 3,
  addressLine1: 3,
  addressLine2: 3,
  postalCode: 3,
  currency: 4,
  timezone: 4,
  locale: 4,
  maxCampuses: 4,
  mainCampusName: 4,
  mainCampusCode: 4,
  mainCampusCity: 4,
  mainCampusStateOrProvince: 4,
  mainCampusTimezone: 4,
  ownerFirstName: 5,
  ownerLastName: 5,
  ownerEmail: 5,
  ownerPhone: 5,
  planCode: 5,
};

export function findCountryPreset(code: string): CountryPreset | undefined {
  const clean = code.trim().toUpperCase();
  return COUNTRY_PRESETS.find((preset) => preset.code === clean);
}

export function deriveSlugFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function defaultCategoriesForInstitutionType(
  institutionType: BackendInstitutionTypeValue
): string[] {
  if (institutionType === 'NURSERY_PRIMARY') {
    return ['nursery', 'primary'];
  }
  return [institutionType.toLowerCase()];
}

export function mapPlanDtosToCreationOptions(
  plans: readonly PlatformPlanDto[]
): CreationPlanOption[] {
  return plans
    .filter((plan) => {
      const backendStatus = (plan.backendStatus || '').toUpperCase();
      if (backendStatus) {
        return backendStatus === 'ACTIVE';
      }
      return plan.status === 'published' && plan.isActive;
    })
    .map((plan) => ({
      id: plan.id,
      name: plan.name,
      code: plan.code ?? null,
      tier: plan.backendTier || plan.tier,
      currency: plan.currency,
      maxCampuses: plan.limits?.maxCampuses ?? (plan.maxCampuses > 0 ? plan.maxCampuses : null),
      maxStudents: plan.limits?.maxStudents ?? (plan.maxStudents > 0 ? plan.maxStudents : null),
      priceMonthly: plan.priceMonthly,
      priceAnnual: plan.priceAnnual,
    }));
}

function optionalTrimmed(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Builds the exact `.strict()`-compliant request payload for
 * `POST /api/platform/v1/organizations`.
 *
 * Returns raw field strings for optional fields when populated (never empty strings),
 * and validates them through `createPlatformOrganizationRequestSchema`.
 */
export function buildCreateOrganizationPayload(
  form: OrganizationCreationFormState
): {
  rawPayload: Record<string, unknown>;
  parsed: ReturnType<typeof createPlatformOrganizationRequestSchema.safeParse>;
  fieldErrors: Record<string, string>;
} {
  const rawPayload: Record<string, unknown> = {
    name: form.name.trim(),
    slug: form.slug.trim().toLowerCase(),
    code: form.code.trim().toUpperCase(),
    institutionType: form.institutionType,
    ownershipType: form.ownershipType,
    initialLifecycleStatus: form.initialLifecycleStatus,
    country: form.country.trim().toUpperCase(),
    contactEmail: form.contactEmail.trim().toLowerCase(),
  };

  const legalName = optionalTrimmed(form.legalName);
  if (legalName !== undefined) rawPayload.legalName = legalName;

  const categories = form.institutionCategories
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  if (categories.length > 0) {
    rawPayload.institutionCategories = Array.from(new Set(categories));
  }

  const educationSystemCode = optionalTrimmed(form.educationSystemCode);
  if (educationSystemCode !== undefined) {
    rawPayload.educationSystemCode = educationSystemCode;
  }

  const contactPhone = optionalTrimmed(form.contactPhone);
  if (contactPhone !== undefined) rawPayload.contactPhone = contactPhone;

  const website = optionalTrimmed(form.website);
  if (website !== undefined) rawPayload.website = website;

  const addressLine1 = optionalTrimmed(form.addressLine1);
  if (addressLine1 !== undefined) rawPayload.addressLine1 = addressLine1;

  const addressLine2 = optionalTrimmed(form.addressLine2);
  if (addressLine2 !== undefined) rawPayload.addressLine2 = addressLine2;

  const city = optionalTrimmed(form.city);
  if (city !== undefined) rawPayload.city = city;

  const stateOrProvince = optionalTrimmed(form.stateOrProvince);
  if (stateOrProvince !== undefined) {
    rawPayload.stateOrProvince = stateOrProvince;
  }

  const postalCode = optionalTrimmed(form.postalCode);
  if (postalCode !== undefined) rawPayload.postalCode = postalCode;

  const currency = optionalTrimmed(form.currency);
  if (currency !== undefined) rawPayload.currency = currency.toUpperCase();

  const timezone = optionalTrimmed(form.timezone);
  if (timezone !== undefined) rawPayload.timezone = timezone;

  const locale = optionalTrimmed(form.locale);
  if (locale !== undefined) rawPayload.locale = locale;

  const planCode = optionalTrimmed(form.planCode);
  if (planCode !== undefined) rawPayload.planCode = planCode;

  const maxCampusesTrimmed = optionalTrimmed(form.maxCampuses);
  if (maxCampusesTrimmed !== undefined) {
    const parsedMax = Number(maxCampusesTrimmed);
    rawPayload.maxCampuses = Number.isFinite(parsedMax) ? parsedMax : NaN;
  }

  const mainCampus: Record<string, unknown> = {};
  const mcName = optionalTrimmed(form.mainCampusName);
  if (mcName !== undefined) mainCampus.name = mcName;
  const mcCode = optionalTrimmed(form.mainCampusCode);
  if (mcCode !== undefined) mainCampus.code = mcCode.toUpperCase();
  const mcCity = optionalTrimmed(form.mainCampusCity);
  if (mcCity !== undefined) mainCampus.city = mcCity;
  const mcState = optionalTrimmed(form.mainCampusStateOrProvince);
  if (mcState !== undefined) mainCampus.stateOrProvince = mcState;
  const mcTz = optionalTrimmed(form.mainCampusTimezone);
  if (mcTz !== undefined) mainCampus.timezone = mcTz;
  if (Object.keys(mainCampus).length > 0) {
    rawPayload.mainCampus = mainCampus;
  }

  if (form.includeOwner) {
    const ownerUser: Record<string, unknown> = {
      email: form.ownerEmail.trim().toLowerCase(),
      firstName: form.ownerFirstName.trim(),
      lastName: form.ownerLastName.trim(),
    };
    const ownerPhone = optionalTrimmed(form.ownerPhone);
    if (ownerPhone !== undefined) {
      ownerUser.phone = ownerPhone;
    }
    rawPayload.ownerUser = ownerUser;
  }

  const parsed = createPlatformOrganizationRequestSchema.safeParse(rawPayload);
  const fieldErrors: Record<string, string> = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const pathKey = issue.path.join('.');
      const mapped = BACKEND_TO_FORM_FIELD_MAP[pathKey] ?? pathKey;
      if (!fieldErrors[mapped]) {
        fieldErrors[mapped] =
          mapped === 'maxCampuses' &&
          issue.message.toLowerCase().includes('expected number')
            ? 'Max campuses must be a whole number between 1 and 500.'
            : issue.message;
      }
    }
  }

  return { rawPayload, parsed, fieldErrors };
}

export function validateCreationStep(
  step: number,
  form: OrganizationCreationFormState
): Record<string, string> {
  const { fieldErrors } = buildCreateOrganizationPayload(form);
  const stepErrors: Record<string, string> = {};
  for (const [key, msg] of Object.entries(fieldErrors)) {
    if (FORM_FIELD_TO_STEP_MAP[key] === step) {
      stepErrors[key] = msg;
    }
  }

  // Cross-field guard: if user enables owner invitation, double-check all required owner fields.
  if (step === 5 && form.includeOwner) {
    if (!form.ownerFirstName.trim() && !stepErrors.ownerFirstName) {
      stepErrors.ownerFirstName = 'Owner first name is required when inviting an owner.';
    }
    if (!form.ownerLastName.trim() && !stepErrors.ownerLastName) {
      stepErrors.ownerLastName = 'Owner last name is required when inviting an owner.';
    }
    if (!form.ownerEmail.trim() && !stepErrors.ownerEmail) {
      stepErrors.ownerEmail = 'Owner email is required when inviting an owner.';
    }
  }

  return stepErrors;
}

export function validateAllCreationSteps(form: OrganizationCreationFormState): {
  isValid: boolean;
  payload: CreatePlatformOrganizationRequest | null;
  fieldErrors: Record<string, string>;
  firstErrorStep: number | null;
} {
  const { parsed, fieldErrors } = buildCreateOrganizationPayload(form);
  if (parsed.success) {
    return {
      isValid: true,
      payload: parsed.data,
      fieldErrors: {},
      firstErrorStep: null,
    };
  }

  let firstErrorStep: number | null = null;
  for (const key of Object.keys(fieldErrors)) {
    const step = FORM_FIELD_TO_STEP_MAP[key] ?? 6;
    if (firstErrorStep === null || step < firstErrorStep) {
      firstErrorStep = step;
    }
  }

  return {
    isValid: false,
    payload: null,
    fieldErrors,
    firstErrorStep,
  };
}

export function getFirstStepForFieldErrors(
  fieldErrors: Record<string, string>
): number | null {
  let minStep: number | null = null;
  for (const key of Object.keys(fieldErrors)) {
    const step = FORM_FIELD_TO_STEP_MAP[key];
    if (step !== undefined && (minStep === null || step < minStep)) {
      minStep = step;
    }
  }
  return minStep;
}

/**
 * Derives an honest, fail-closed UI presentation for commercial subscription
 * setup strictly from backend `commercialSubscriptionCreated`,
 * `subscriptionSetupStatus`, and `planId` response fields.
 *
 * Never infers commercial activation from `tenant_subscriptions.status = ACTIVE`
 * and never treats unknown or contradictory values as paid/subscribed/trialing/active.
 */
export function deriveSubscriptionSetupPresentation(input: {
  commercialSubscriptionCreated: unknown;
  subscriptionSetupStatus: unknown;
  planId: string;
}): SubscriptionSetupPresentation {
  const created = input.commercialSubscriptionCreated;
  const rawStatus =
    typeof input.subscriptionSetupStatus === 'string'
      ? input.subscriptionSetupStatus.trim().toUpperCase()
      : '';
  const planId = input.planId.trim();
  const planDisplay = planId || 'Unassigned (plan metadata missing)';

  if (created === false && rawStatus === 'PENDING_COMMERCIAL_SETUP') {
    return {
      state: 'pending_setup',
      setupStatusKey: 'PENDING_COMMERCIAL_SETUP',
      statusLabel: 'Pending Commercial Setup',
      commercialRecordLabel: 'Not Created',
      baselineRecordLabel: 'Baseline Created (RBAC & Entitlements Only)',
      badgeVariant: 'warning',
      commercialBadgeVariant: 'warning',
      isCommerciallyActivated: false,
      isTrialing: false,
      isPendingCommercialSetup: true,
      explanation: `The organization was created with baseline provisioning plan ID (${planDisplay}) for platform entitlement and RBAC purposes only. No commercial subscription record, billing cycle, trial, or invoice was created — commercial subscription setup remains outstanding.`,
    };
  }

  if (created === true && rawStatus === 'COMMERCIAL_ACTIVE') {
    return {
      state: 'commercial_active',
      setupStatusKey: 'COMMERCIAL_ACTIVE',
      statusLabel: 'Commercial Active',
      commercialRecordLabel: 'Created',
      baselineRecordLabel: 'Baseline Created (RBAC & Entitlements)',
      badgeVariant: 'success',
      commercialBadgeVariant: 'success',
      isCommerciallyActivated: true,
      isTrialing: false,
      isPendingCommercialSetup: false,
      explanation: `The backend confirmed that a commercial subscription record was created and marked commercially active for plan ID (${planDisplay}).`,
    };
  }

  if (created === true && rawStatus === 'TRIALING') {
    return {
      state: 'trialing',
      setupStatusKey: 'TRIALING',
      statusLabel: 'Trialing',
      commercialRecordLabel: 'Created (Trial)',
      baselineRecordLabel: 'Baseline Created (RBAC & Entitlements)',
      badgeVariant: 'info',
      commercialBadgeVariant: 'info',
      isCommerciallyActivated: false,
      isTrialing: true,
      isPendingCommercialSetup: false,
      explanation: `The backend confirmed that a commercial subscription record was created in trialing state for plan ID (${planDisplay}). Paid commercial activation has not occurred yet.`,
    };
  }

  if (created === true && rawStatus === 'PENDING_COMMERCIAL_SETUP') {
    return {
      state: 'unconfirmed',
      setupStatusKey: 'PENDING_COMMERCIAL_SETUP',
      statusLabel: 'Pending Commercial Setup',
      commercialRecordLabel: 'Record Reported (Setup Pending)',
      baselineRecordLabel: 'Baseline Created (RBAC & Entitlements Only)',
      badgeVariant: 'warning',
      commercialBadgeVariant: 'warning',
      isCommerciallyActivated: false,
      isTrialing: false,
      isPendingCommercialSetup: true,
      explanation: `The backend reported a commercial subscription record with setup still pending for plan ID (${planDisplay}). Do not treat this organization as paid, trialing, billing-active, or commercially activated until verified in Subscriptions.`,
    };
  }

  return {
    state: 'unconfirmed',
    setupStatusKey: 'UNCONFIRMED',
    statusLabel: 'Unconfirmed (Needs Review)',
    commercialRecordLabel: 'Not Confirmed',
    baselineRecordLabel: 'Baseline Provisioning Only (Verify Plan)',
    badgeVariant: 'warning',
    commercialBadgeVariant: 'warning',
    isCommerciallyActivated: false,
    isTrialing: false,
    isPendingCommercialSetup: false,
    explanation: `The backend returned an unconfirmed or unexpected commercial subscription setup state for plan ID (${planDisplay}). Do not treat this organization as paid, subscribed, trialing, billing-active, or commercially activated — verify commercial setup in Subscriptions.`,
  };
}

/**
 * Projects a validated `CreatePlatformOrganizationResponseDto` into a safe UI
 * view model. Explicitly allowlists fields so raw JSONB `metadata`, invitation
 * tokens, or `tokenHash` can never leak into UI state.
 */
export function mapCreatedOrganizationResult(
  dto: CreatePlatformOrganizationResponseDto,
  options?: { idempotencyReplayed?: boolean }
): CreatedOrganizationResultView {
  const org = dto.organization;
  const campus = dto.mainCampus;
  const invite = dto.ownerInvitation;
  const subscriptionSetup = deriveSubscriptionSetupPresentation({
    commercialSubscriptionCreated: dto.commercialSubscriptionCreated,
    subscriptionSetupStatus: dto.subscriptionSetupStatus,
    planId: dto.planId,
  });

  return {
    id: org.id,
    name: org.name,
    legalName: org.legalName ?? null,
    code: org.code,
    slug: org.slug,
    subdomain: org.subdomain ?? org.slug,
    institutionType: org.institutionType,
    ownershipType: org.ownershipType ?? null,
    lifecycleStatus: org.lifecycleStatus,
    country: org.country,
    currency: org.currency,
    timezone: org.timezone,
    locale: org.locale ?? null,
    maxCampuses: typeof org.maxCampuses === 'number' ? org.maxCampuses : null,
    createdAt: org.createdAt ?? null,
    mainCampus: {
      id: campus.id,
      name: campus.name,
      code: campus.code,
      status: campus.status,
      isMainCampus: campus.isMainCampus,
      city: campus.city ?? null,
      stateOrProvince: campus.stateOrProvince ?? null,
      timezone: campus.timezone ?? null,
    },
    ownerUserId: dto.ownerUserId,
    rbacProvisioned: dto.rbacProvisioned,
    planId: dto.planId,
    commercialSubscriptionCreated: dto.commercialSubscriptionCreated === true,
    subscriptionSetupStatus: dto.subscriptionSetupStatus,
    subscriptionSetup,
    idempotencyReplayed: Boolean(options?.idempotencyReplayed),
    ownerInvitation: invite
      ? {
          id: invite.id,
          invitedEmail: invite.invitedEmail,
          status: invite.status,
          expiresAt: invite.expiresAt,
          resendCount: invite.resendCount,
        }
      : null,
  };
}

function scrubMessageText(
  raw: string,
  fallback: string,
  activeIdempotencyKey?: string | null
): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (containsInternalErrorLeak(trimmed)) {
    return fallback;
  }
  return scrubIdempotencyKeyLeak(trimmed, activeIdempotencyKey).slice(0, 320);
}

/**
 * Classifies and sanitizes creation errors safely.
 *
 * Key distinction:
 * - 400 / 401 / 403 / business 409 / 422 / IDEMPOTENCY_KEY_CONFLICT are
 *   **deterministic** (the attempted request was rejected prior to commit).
 * - Network drop / timeout (408) / 5xx / 502 INVALID_RESPONSE /
 *   IDEMPOTENCY_IN_PROGRESS are **uncertain outcomes** where the server may
 *   already have created or still be creating the organization.
 *
 * Always scrubs any active or generated `Idempotency-Key` values from error text.
 */
export function sanitizeCreationError(
  error: unknown,
  options?: { activeIdempotencyKey?: string | null }
): SanitizedCreationError {
  const activeKey = options?.activeIdempotencyKey ?? null;

  if (error instanceof PlatformApiError) {
    const base = sanitizeOverviewError(error);
    const sanitizedBase: SanitizedOverviewError = {
      ...base,
      title: scrubIdempotencyKeyLeak(base.title, activeKey),
      message: scrubIdempotencyKeyLeak(base.message, activeKey),
    };
    const fieldErrors: Record<string, string> = {};

    if (error.errors && typeof error.errors === 'object') {
      for (const [rawKey, messages] of Object.entries(error.errors)) {
        const mappedKey = BACKEND_TO_FORM_FIELD_MAP[rawKey] ?? rawKey;
        const firstMsg = Array.isArray(messages)
          ? messages.find((m) => typeof m === 'string' && m.trim().length > 0)
          : undefined;
        if (firstMsg && !fieldErrors[mappedKey]) {
          fieldErrors[mappedKey] = scrubMessageText(
            firstMsg,
            'This field failed server validation.',
            activeKey
          );
        }
      }
    }

    const upperCode = String(error.code || '').toUpperCase();
    const isIdempotencyKeyConflict = upperCode === 'IDEMPOTENCY_KEY_CONFLICT';
    const isIdempotencyInProgress = upperCode === 'IDEMPOTENCY_IN_PROGRESS';
    const isConflict = error.isConflict();
    const isValidation = error.isValidationError();
    const retrySkipped = Boolean(error.retrySkipped);

    if (isIdempotencyKeyConflict) {
      return {
        ...sanitizedBase,
        title: 'Submission Payload Conflict',
        message:
          'This request conflicted with an earlier creation attempt that used different details. Check the Organizations Directory before starting a fresh submission.',
        retryable: false,
        isConflict: true,
        isIdempotencyKeyConflict: true,
        isIdempotencyInProgress: false,
        isValidation: false,
        isUncertainOutcome: false,
        retrySkipped,
        fieldErrors,
      };
    }

    if (isIdempotencyInProgress) {
      return {
        ...sanitizedBase,
        title: 'Creation Request Still Processing',
        message:
          'A request for this creation attempt is still being processed on the server. Wait a moment and verify in the Organizations Directory before retrying.',
        retryable: false,
        isConflict: true,
        isIdempotencyKeyConflict: false,
        isIdempotencyInProgress: true,
        isValidation: false,
        isUncertainOutcome: true,
        retrySkipped,
        fieldErrors,
      };
    }

    if (isConflict) {
      const safeConflictMsg = scrubMessageText(
        error.message,
        'An organization with this slug, code, or owner account already exists or conflicts with an existing record.',
        activeKey
      );
      if (/\bowner\b|\bsuspended\b|\bdeactivated\b|\blocked\b/i.test(safeConflictMsg)) {
        fieldErrors.ownerEmail = safeConflictMsg;
      } else {
        if (/\bslug\b|\bsubdomain\b/i.test(safeConflictMsg)) {
          fieldErrors.slug = safeConflictMsg;
        }
        if (/\bcode\b/i.test(safeConflictMsg)) {
          fieldErrors.code = safeConflictMsg;
        }
      }

      return {
        ...sanitizedBase,
        title: 'Duplicate or Conflicting Organization',
        message: safeConflictMsg,
        retryable: false,
        isConflict: true,
        isIdempotencyKeyConflict: false,
        isIdempotencyInProgress: false,
        isValidation: false,
        isUncertainOutcome: false,
        retrySkipped,
        fieldErrors,
      };
    }

    if (isValidation) {
      return {
        ...sanitizedBase,
        title: 'Validation Failed',
        message: scrubMessageText(
          error.message,
          'Please review the highlighted fields and correct any validation errors.',
          activeKey
        ),
        retryable: false,
        isConflict: false,
        isIdempotencyKeyConflict: false,
        isIdempotencyInProgress: false,
        isValidation: true,
        isUncertainOutcome: false,
        retrySkipped,
        fieldErrors,
      };
    }

    if (error.isAuthError()) {
      return {
        ...sanitizedBase,
        title: retrySkipped
          ? 'Session Refreshed — Please Confirm Submission'
          : 'Authentication Required',
        message: retrySkipped
          ? 'Your session was refreshed before this request ran. Nothing was automatically resubmitted. Review the form and submit again to continue the same protected attempt.'
          : sanitizedBase.message,
        retryable: retrySkipped,
        isConflict: false,
        isIdempotencyKeyConflict: false,
        isIdempotencyInProgress: false,
        isValidation: false,
        isUncertainOutcome: false,
        retrySkipped,
        fieldErrors,
      };
    }

    if (error.isAuthorizationError()) {
      return {
        ...sanitizedBase,
        title: 'Permission Denied',
        message:
          'Your platform account does not have permission to create organizations (requires organizations.create).',
        retryable: false,
        isConflict: false,
        isIdempotencyKeyConflict: false,
        isIdempotencyInProgress: false,
        isValidation: false,
        isUncertainOutcome: false,
        retrySkipped,
        fieldErrors,
      };
    }

    const isUncertainOutcome =
      error.isNetworkError() ||
      error.isTimeout() ||
      error.isCancelled() ||
      error.isInvalidResponse() ||
      error.isServerError() ||
      error.code === 'NETWORK_ERROR';

    if (isUncertainOutcome) {
      return {
        ...sanitizedBase,
        title: error.isInvalidResponse()
          ? 'Unverified Server Response'
          : error.isTimeout()
            ? 'Request Timed Out — Outcome Uncertain'
            : error.isCancelled()
              ? 'Request Interrupted — Outcome Uncertain'
              : 'Connection Interrupted — Outcome Uncertain',
        message: error.isInvalidResponse()
          ? 'The server responded with an unexpected or incomplete payload. The organization may have been created—verify in the Organizations Directory before retrying or starting a new attempt.'
          : 'The request may have reached the server and created the organization. Do not start a new attempt with modified details until this attempt is reconciled in the Organizations Directory.',
        retryable: false,
        isConflict: false,
        isIdempotencyKeyConflict: false,
        isIdempotencyInProgress: false,
        isValidation: false,
        isUncertainOutcome: true,
        retrySkipped,
        fieldErrors,
      };
    }

    return {
      ...sanitizedBase,
      isConflict: false,
      isIdempotencyKeyConflict: false,
      isIdempotencyInProgress: false,
      isValidation: false,
      isUncertainOutcome: false,
      retrySkipped,
      fieldErrors,
    };
  }

  return {
    title: 'Unexpected Error',
    message:
      'An unexpected error occurred while submitting the organization. Verify whether it appears in the Organizations Directory before retrying.',
    retryable: false,
    isForbidden: false,
    isUnauthorized: false,
    isInvalidResponse: false,
    isConflict: false,
    isIdempotencyKeyConflict: false,
    isIdempotencyInProgress: false,
    isValidation: false,
    isUncertainOutcome: true,
    retrySkipped: false,
    fieldErrors: {},
  };
}

/**
 * Matches a possibly created organization in directory search results by
 * exact case-insensitive slug or code.
 */
export function matchCreatedOrganizationInDirectory(
  items: readonly PlatformOrganizationSummaryDto[],
  attemptedSlug: string,
  attemptedCode: string
): PlatformOrganizationSummaryDto | null {
  const slugLower = attemptedSlug.trim().toLowerCase();
  const codeLower = attemptedCode.trim().toLowerCase();
  if (!slugLower && !codeLower) return null;

  return (
    items.find(
      (item) =>
        (slugLower && item.slug.trim().toLowerCase() === slugLower) ||
        (codeLower && item.code.trim().toLowerCase() === codeLower)
    ) ?? null
  );
}
