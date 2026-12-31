import { z } from "zod";
import { billingOverviewResponseSchema } from "./billingContracts";
import type { ApiErrorCode } from "./dataSource";
import { PlatformApiError } from "./dataSource";

export const nonEmptyIdSchema = z.string().trim().min(1, "ID is required");

export const isoDateOrDateTimeSchema = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: "Expected valid ISO date/datetime string",
  });

export const nullableIsoDateTimeSchema = isoDateOrDateTimeSchema.nullable();

export const sortOrderSchema = z.enum(["asc", "desc"]);

export const basePlatformQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
    search: z.string().trim().optional(),
    sortBy: z.string().trim().optional(),
    sortOrder: sortOrderSchema.optional(),
    status: z.string().trim().optional(),
    startDate: isoDateOrDateTimeSchema.optional(),
    endDate: isoDateOrDateTimeSchema.optional(),
  })
  .strict();

/**
 * Accepts both backend pagination conventions (`hasPrevPage` from organization/auth
 * endpoints and `hasPreviousPage` from `common/utils/tenant-http.ts` `sendPaginated`)
 * and normalizes both keys so callers never see undefined or inconsistent flags.
 */
export const apiPaginationMetaSchema = z
  .object({
    page: z.number().int().min(1),
    limit: z.number().int().min(1),
    total: z.number().int().min(0),
    totalPages: z.number().int().min(0),
    hasNextPage: z.boolean().optional(),
    hasPrevPage: z.boolean().optional(),
    hasPreviousPage: z.boolean().optional(),
  })
  .transform((meta) => {
    const prevFlag =
      meta.hasPrevPage ??
      meta.hasPreviousPage ??
      (meta.page > 1 && meta.total > 0);
    const nextFlag = meta.hasNextPage ?? meta.page < meta.totalPages;
    return {
      page: meta.page,
      limit: meta.limit,
      total: meta.total,
      totalPages: meta.totalPages,
      hasNextPage: nextFlag,
      hasPrevPage: prevFlag,
      hasPreviousPage: prevFlag,
    };
  });

export type PlatformPaginationMeta = z.infer<typeof apiPaginationMetaSchema>;

export function normalizePaginationMeta(raw: unknown): PlatformPaginationMeta {
  return apiPaginationMetaSchema.parse(raw);
}

/**
 * Matches backend `ApiErrorResponse` (`backend/src/common/types/api.ts`).
 */
export const platformApiErrorResponseSchema = z.object({
  success: z.literal(false),
  statusCode: z.number().int().min(400).max(599),
  error: z.string(),
  code: z.string(),
  message: z.string(),
  requestId: z.string().optional(),
  correlationId: z.string().optional(),
  timestamp: isoDateOrDateTimeSchema,
  details: z.unknown().optional(),
  errors: z.record(z.string(), z.array(z.string())).optional(),
});

export type PlatformApiErrorDto = z.infer<typeof platformApiErrorResponseSchema>;

export interface PlatformApiResponse<T = unknown> {
  success: boolean;
  data: T;
  message?: string;
  error?: { code: ApiErrorCode | string; message: string; details?: unknown } | string;
  requestId?: string;
  timestamp: string;
}

export interface PlatformPaginatedResponse<T = unknown> {
  success: boolean;
  data: T[];
  meta: PlatformPaginationMeta;
  message?: string;
  requestId?: string;
  timestamp: string;
}

export interface PlatformItemsPayload<T = unknown> {
  items: T[];
}

export function platformApiResponseSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    success: z.literal(true),
    data: dataSchema,
    message: z.string().optional(),
    requestId: z.string().optional(),
    timestamp: z.string(),
  });
}

export function platformPaginatedResponseSchema<T extends z.ZodTypeAny>(
  itemSchema: T
) {
  return z.object({
    success: z.boolean(),
    data: z.array(itemSchema),
    meta: apiPaginationMetaSchema,
    message: z.string().optional(),
    requestId: z.string().optional(),
    timestamp: z.string(),
  });
}

export function platformItemsEnvelopeSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema),
  });
}

// ---------------------------------------------------------------------------
// Canonical Platform Plan Reconciliation (mirrored from Phase 84 backend truth)
// ---------------------------------------------------------------------------

export const CANONICAL_PLATFORM_PLAN_IDS = [
  "plan_starter",
  "plan_standard",
  "plan_pro",
  "plan_enterprise",
  "plan_uk_growth",
  "plan_custom",
] as const;

export type CanonicalPlatformPlanId = (typeof CANONICAL_PLATFORM_PLAN_IDS)[number];

export const DEPRECATED_PLAN_ID_ALIASES: Readonly<Record<string, CanonicalPlatformPlanId>> = {
  plan_growth: "plan_standard",
  plan_custom_pilot: "plan_custom",
};

export interface PlanIdResolution {
  requestedPlanId: string;
  canonicalPlanId: string;
  isDeprecatedAlias: boolean;
  deprecationNote?: string;
}

export function resolveCanonicalPlatformPlanId(planId: string): PlanIdResolution {
  const normalized = planId.trim();
  const aliasTarget = DEPRECATED_PLAN_ID_ALIASES[normalized];
  if (aliasTarget) {
    return {
      requestedPlanId: normalized,
      canonicalPlanId: aliasTarget,
      isDeprecatedAlias: true,
      deprecationNote:
        normalized === "plan_growth"
          ? "Deprecated alias mapped to plan_standard (backend migration 0147)."
          : "Deprecated alias mapped to plan_custom (backend migration 0147).",
    };
  }
  return {
    requestedPlanId: normalized,
    canonicalPlanId: normalized,
    isDeprecatedAlias: false,
  };
}

export const platformPlanTierSchema = z.enum([
  "starter",
  "standard",
  "growth",
  "pro",
  "enterprise",
  "custom",
]);

export type PlatformPlanTierCompat = z.infer<typeof platformPlanTierSchema>;

export const platformBillingCycleSchema = z.enum([
  "MONTHLY",
  "QUARTERLY",
  "TERMLY",
  "ANNUAL",
  "monthly",
  "quarterly",
  "termly",
  "annual",
]);

// ---------------------------------------------------------------------------
// Legacy / Fixture-Compatible Schemas (preserved for existing P0-3..P0-7 tests)
// ---------------------------------------------------------------------------

export const organizationStatusSchema = z.enum([
  "draft",
  "registration_pending",
  "onboarding_in_progress",
  "awaiting_configuration",
  "awaiting_activation",
  "trial",
  "active",
  "suspended",
  "cancellation_pending",
  "cancelled",
  "archived",
  "closed",
  // Legacy aliases retained for migration compatibility
  "pending",
  "inactive",
]);

export const organizationClassificationSchema = z.enum([
  "nursery",
  "primary",
  "secondary",
  "combined",
  "college",
  "vocational",
  "international",
  // Legacy aliases
  "k12",
  "higher_education",
]);

export const organizationSchema = z
  .object({
    id: nonEmptyIdSchema,
    name: z.string().trim().min(1),
    code: z.string().trim().min(1),
    subdomain: z.string().trim().min(1),
    /** Backend omits `planId` honestly when an organization has no subscription yet. */
    planId: nonEmptyIdSchema.nullable().optional(),
    status: organizationStatusSchema,
    classification: organizationClassificationSchema,
    onboardingStatus: z
      .enum(["not_started", "in_progress", "verification_pending", "completed"])
      .optional(),
    studentCountEstimate: z.number().int().min(0).optional(),
    staffCountEstimate: z.number().int().min(0).optional(),
    technicalConfig: z
      .object({
        subdomain: z.string().trim().min(1),
        customDomain: z.string().optional(),
        maxCampuses: z.number().int().min(0),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const campusSchema = z
  .object({
    id: nonEmptyIdSchema,
    organizationId: nonEmptyIdSchema,
    name: z.string().trim().min(1),
    code: z.string().trim().min(1),
    status: z.enum([
      "active",
      "inactive",
      "planned",
      "under_maintenance",
      "suspended",
      "archived",
      "under_review",
    ]),
    isMainCampus: z.boolean(),
  })
  .passthrough();

export const subscriptionPlanSchema = z
  .object({
    id: nonEmptyIdSchema,
    name: z.string().trim().min(1),
    tier: platformPlanTierSchema,
    backendTier: z.string().trim().min(1).optional(),
    isLegacyTierProjection: z.boolean().optional(),
    status: z.enum(["published", "draft", "deprecated", "archived"]),
    backendStatus: z.string().trim().min(1).optional(),
    priceMonthly: z.number().min(0),
    priceAnnual: z.number().min(0),
    currency: z.string().trim().min(3),
    maxStudents: z.number().int().min(0),
    maxStaff: z.number().int().min(0),
    maxCampuses: z.number().int().min(0),
    limits: z
      .object({
        maxStudents: z.number().int().min(0).nullable(),
        maxUsers: z.number().int().min(0).nullable(),
        maxCampuses: z.number().int().min(0).nullable(),
        maxStorageGb: z.number().int().min(0).nullable(),
      })
      .optional(),
    includedModuleIds: z.array(nonEmptyIdSchema),
    isActive: z.boolean(),
  })
  .passthrough();

export const organizationSubscriptionSchema = z
  .object({
    id: nonEmptyIdSchema,
    organizationId: nonEmptyIdSchema,
    planId: nonEmptyIdSchema,
    billingCycle: z.enum(["monthly", "annual", "quarterly"]),
    status: z.enum([
      "active",
      "trialing",
      "past_due",
      "grace_period",
      "canceled",
      "cancelled",
      "expired",
      "suspended",
      "pending_payment",
      "draft",
    ]),
  })
  .passthrough();

export const studentOversightRecordSchema = z
  .object({
    organizationId: nonEmptyIdSchema,
    organizationName: z.string().trim().min(1),
    organizationCode: z.string().trim().min(1),
    isReporting: z.boolean(),
  })
  .passthrough();

export const academicOversightRecordSchema = z
  .object({
    organizationId: nonEmptyIdSchema,
    organizationName: z.string().trim().min(1),
    organizationCode: z.string().trim().min(1),
    isReporting: z.boolean(),
  })
  .passthrough();

export const examGovernanceRecordSchema = z
  .object({
    organizationId: nonEmptyIdSchema,
    organizationName: z.string().trim().min(1),
    organizationCode: z.string().trim().min(1),
  })
  .passthrough();

// ---------------------------------------------------------------------------
// Authoritative Live Backend DTO Schemas (Phase 86B)
// ---------------------------------------------------------------------------

export const platformOrganizationSummarySchema = organizationSchema
  .extend({
    slug: z.string().trim().min(1),
    legalName: z.string().trim().nullable().optional(),
    customDomain: z.string().trim().nullable().optional(),
    ownershipType: z.string().trim().nullable().optional(),
    institutionCategories: z.array(z.string()).optional(),
    lifecycleStatus: z.string().trim().min(1).optional(),
    institutionType: z.string().trim().min(1).optional(),
    country: z.string().trim().min(2).nullable().optional(),
    currency: z.string().trim().min(3).nullable().optional(),
    timezone: z.string().trim().min(1).nullable().optional(),
    contactEmail: z.string().trim().nullable().optional(),
    city: z.string().trim().nullable().optional(),
    stateOrProvince: z.string().trim().nullable().optional(),
    maxCampuses: z.number().int().min(0).nullable().optional(),
    createdAt: isoDateOrDateTimeSchema.optional(),
    updatedAt: isoDateOrDateTimeSchema.optional(),
  })
  .passthrough();

export type PlatformOrganizationSummaryDto = z.infer<
  typeof platformOrganizationSummarySchema
>;

export const platformOrganizationDetailOrgSchema =
  platformOrganizationSummarySchema
    .extend({
      lifecycleReason: z.string().nullable().optional(),
      locale: z.string().trim().min(1).nullable().optional(),
      contactPhone: z.string().trim().nullable().optional(),
      website: z.string().trim().nullable().optional(),
      addressLine1: z.string().trim().nullable().optional(),
      addressLine2: z.string().trim().nullable().optional(),
      postalCode: z.string().trim().nullable().optional(),
      primaryCampusId: nonEmptyIdSchema.nullable().optional(),
      storageQuotaBytes: z.number().finite().min(0).nullable().optional(),
      activatedAt: nullableIsoDateTimeSchema.optional(),
      suspendedAt: nullableIsoDateTimeSchema.optional(),
      cancellationRequestedAt: nullableIsoDateTimeSchema.optional(),
      cancellationEffectiveAt: nullableIsoDateTimeSchema.optional(),
      cancelledAt: nullableIsoDateTimeSchema.optional(),
      archivedAt: nullableIsoDateTimeSchema.optional(),
      closedAt: nullableIsoDateTimeSchema.optional(),
    })
    .passthrough();

export type PlatformOrganizationDetailOrgDto = z.infer<
  typeof platformOrganizationDetailOrgSchema
>;

export const platformOrganizationProfileDetailSchema = z
  .object({
    id: nonEmptyIdSchema.optional(),
    displayName: z.string().nullable().optional(),
    institutionName: z.string().nullable().optional(),
    registrationStatus: z.string().nullable().optional(),
    educationSystemCode: z.string().nullable().optional(),
    curriculumFramework: z.string().nullable().optional(),
    primaryEmail: z.string().nullable().optional(),
    secondaryEmail: z.string().nullable().optional(),
    primaryTelephone: z.string().nullable().optional(),
    alternativeTelephone: z.string().nullable().optional(),
    officialContactPersonName: z.string().nullable().optional(),
    officialContactPersonTitle: z.string().nullable().optional(),
    officialContactPersonEmail: z.string().nullable().optional(),
    officialContactPersonPhone: z.string().nullable().optional(),
    country: z.string().nullable().optional(),
    stateOrProvince: z.string().nullable().optional(),
    localGovernmentOrDistrict: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    streetAddress: z.string().nullable().optional(),
    streetAddressLine2: z.string().nullable().optional(),
    postalCode: z.string().nullable().optional(),
    timezone: z.string().nullable().optional(),
    establishedYear: z.number().int().nullable().optional(),
    description: z.string().nullable().optional(),
    accreditationBody: z.string().nullable().optional(),
    accreditationNumber: z.string().nullable().optional(),
    registrationNumber: z.string().nullable().optional(),
    accreditationValidUntil: z.string().nullable().optional(),
    accreditationNotes: z.string().nullable().optional(),
    officialLanguage: z.string().nullable().optional(),
    additionalLanguages: z.array(z.string()).optional(),
    logoUrl: z.string().nullable().optional(),
    primaryBrandColor: z.string().nullable().optional(),
    secondaryBrandColor: z.string().nullable().optional(),
    accentBrandColor: z.string().nullable().optional(),
    officialMotto: z.string().nullable().optional(),
    publicTagline: z.string().nullable().optional(),
    publicWebsiteUrl: z.string().nullable().optional(),
    publicSupportEmail: z.string().nullable().optional(),
    publicSupportPhone: z.string().nullable().optional(),
    letterheadStyle: z.string().nullable().optional(),
    isPublicProfileEnabled: z.boolean().optional(),
    profileCompletedAt: nullableIsoDateTimeSchema.optional(),
    updatedAt: nullableIsoDateTimeSchema.optional(),
  })
  .passthrough();

export const platformOrganizationCampusDetailSchema = z
  .object({
    id: nonEmptyIdSchema,
    name: z.string().trim().min(1),
    code: z.string().trim().min(1),
    type: z.string().trim().min(1).optional(),
    status: z.string().trim().min(1),
    description: z.string().nullable().optional(),
    isMainCampus: z.boolean(),
    isSatellite: z.boolean().optional(),
    parentCampusId: nonEmptyIdSchema.nullable().optional(),
    addressLine1: z.string().nullable().optional(),
    addressLine2: z.string().nullable().optional(),
    district: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    stateOrProvince: z.string().nullable().optional(),
    country: z.string().nullable().optional(),
    postalCode: z.string().nullable().optional(),
    contactEmail: z.string().nullable().optional(),
    contactPhone: z.string().nullable().optional(),
    timezone: z.string().nullable().optional(),
    currencyCode: z.string().nullable().optional(),
    capacity: z.number().int().min(0).nullable().optional(),
    openingDate: z.string().nullable().optional(),
    educationalLevels: z.array(z.string()).optional(),
    statusReason: z.string().nullable().optional(),
    closureType: z.string().nullable().optional(),
    effectiveClosureDate: z.string().nullable().optional(),
    activatedAt: nullableIsoDateTimeSchema.optional(),
    suspendedAt: nullableIsoDateTimeSchema.optional(),
    deactivatedAt: nullableIsoDateTimeSchema.optional(),
    archivedAt: nullableIsoDateTimeSchema.optional(),
    createdAt: nullableIsoDateTimeSchema.optional(),
    updatedAt: nullableIsoDateTimeSchema.optional(),
  })
  .passthrough();

export const platformOrganizationAdminDetailSchema = z
  .object({
    id: nonEmptyIdSchema,
    roleType: z.string().trim().min(1),
    status: z.string().trim().min(1),
    isPrimary: z.boolean().optional(),
    title: z.string().nullable().optional(),
    campusName: z.string().nullable().optional(),
    unitName: z.string().nullable().optional(),
    userDisplayName: z.string().nullable().optional(),
    userEmail: z.string().nullable().optional(),
    startDate: z.string().nullable().optional(),
    endDate: z.string().nullable().optional(),
    assignedAt: nullableIsoDateTimeSchema.optional(),
  })
  .passthrough();

export const platformOrganizationOnboardingDetailSchema = z
  .object({
    id: nonEmptyIdSchema.optional(),
    currentStepKey: z.string().nullable().optional(),
    completedSteps: z.array(z.string()).optional(),
    skippedSteps: z.array(z.string()).optional(),
    completionPercent: z.number().min(0).max(100).optional(),
    isReadyForActivation: z.boolean().optional(),
    submittedForActivationAt: nullableIsoDateTimeSchema.optional(),
    submissionNotes: z.string().nullable().optional(),
    lastReviewedAt: nullableIsoDateTimeSchema.optional(),
    updatedAt: nullableIsoDateTimeSchema.optional(),
  })
  .passthrough();

export const platformOrganizationDetailSchema = z
  .object({
    org: platformOrganizationDetailOrgSchema,
    profile: platformOrganizationProfileDetailSchema.nullable().optional(),
    campuses: z.array(platformOrganizationCampusDetailSchema).optional(),
    admins: z.array(platformOrganizationAdminDetailSchema).optional(),
    onboarding: platformOrganizationOnboardingDetailSchema.nullable().optional(),
    educationalLevelCount: z.number().int().min(0).optional(),
    planId: nonEmptyIdSchema.nullable().optional(),
    readiness: z
      .object({
        completionPercent: z.number().min(0).max(100),
        isReadyForActivation: z.boolean(),
        missingRequiredItems: z.array(z.string()),
      })
      .optional(),
  })
  .passthrough();

export type PlatformOrganizationDetailDto = z.infer<
  typeof platformOrganizationDetailSchema
>;

// ---------------------------------------------------------------------------
// Platform Organization Creation Contracts (Phase 87E)
// Strictly aligned with backend `createPlatformOrganizationSchema` in
// `backend/src/modules/organization/organization.schemas.ts` (POST /api/platform/v1/organizations).
// ---------------------------------------------------------------------------

export const BACKEND_ORG_INSTITUTION_TYPES = [
  "NURSERY",
  "PRIMARY",
  "NURSERY_PRIMARY",
  "SECONDARY",
  "COMBINED",
  "COLLEGE",
  "VOCATIONAL",
  "INTERNATIONAL",
] as const;

export const BACKEND_ORG_OWNERSHIP_TYPES = [
  "PRIVATE",
  "PUBLIC",
  "FAITH_BASED",
  "NON_PROFIT",
  "CORPORATE",
  "NETWORK",
  "GOVERNMENT",
] as const;

export const BACKEND_ORG_INITIAL_LIFECYCLE_STATUSES = [
  "DRAFT",
  "REGISTRATION_PENDING",
  "ONBOARDING_IN_PROGRESS",
] as const;

export const ORG_PHONE_REGEX = /^[+0-9()\-\s.]{5,64}$/;
export const ORG_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ORG_CODE_REGEX = /^[A-Za-z0-9_-]+$/;

function checkValidIsoCurrency(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try {
    const intl = Intl as typeof Intl & {
      supportedValuesOf?: (key: string) => string[];
    };
    if (typeof intl.supportedValuesOf === "function") {
      const supported = intl.supportedValuesOf("currency");
      if (supported.length > 0) {
        return supported.includes(code);
      }
    }
  } catch {
    // Fallback to ISO-3 regex if runtime lacks Intl.supportedValuesOf
  }
  return true;
}

function checkValidIanaTimezone(timezone: string): boolean {
  const trimmed = timezone.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

function checkValidBcp47Locale(tag: string): boolean {
  const trimmed = tag.trim();
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(trimmed)) return false;
  try {
    new Intl.Locale(trimmed);
    return true;
  } catch {
    return false;
  }
}

const orgPhoneRequestSchema = z
  .string()
  .trim()
  .min(5, "Telephone number must be at least 5 characters.")
  .max(64, "Telephone number must not exceed 64 characters.")
  .regex(ORG_PHONE_REGEX, "Telephone number contains unsupported characters.");

const orgHttpUrlRequestSchema = z
  .string()
  .trim()
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "Website URL must be a valid http:// or https:// URL." }
  );

const orgTimezoneRequestSchema = z
  .string()
  .trim()
  .min(2, "Timezone is required.")
  .max(64, "Timezone must not exceed 64 characters.")
  .refine(checkValidIanaTimezone, {
    message: "Timezone must be a valid IANA identifier (e.g. Africa/Lagos, Europe/London).",
  });

const orgLocaleRequestSchema = z
  .string()
  .trim()
  .min(2, "Locale must be at least 2 characters.")
  .max(32, "Locale must not exceed 32 characters.")
  .refine(checkValidBcp47Locale, {
    message: "Locale must be a valid BCP-47 tag (e.g. en-NG, en-GB, en-US).",
  });

export const createPlatformOrganizationRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Organization name must be at least 2 characters.")
      .max(200, "Organization name must not exceed 200 characters."),
    legalName: z
      .string()
      .trim()
      .min(2, "Legal name must be at least 2 characters when provided.")
      .max(255, "Legal name must not exceed 255 characters.")
      .nullable()
      .optional(),
    slug: z
      .string()
      .trim()
      .min(3, "Slug must be at least 3 characters.")
      .max(64, "Slug must not exceed 64 characters.")
      .regex(
        ORG_SLUG_REGEX,
        "Slug must be lowercase alphanumeric words separated by hyphens."
      ),
    code: z
      .string()
      .trim()
      .min(2, "Code must be at least 2 characters.")
      .max(32, "Code must not exceed 32 characters.")
      .regex(
        ORG_CODE_REGEX,
        "Code may contain letters, numbers, underscores, and hyphens only."
      )
      .transform((v) => v.toUpperCase()),
    institutionType: z.enum(BACKEND_ORG_INSTITUTION_TYPES),
    ownershipType: z.enum(BACKEND_ORG_OWNERSHIP_TYPES).default("PRIVATE"),
    institutionCategories: z
      .array(z.string().trim().min(1).max(64))
      .max(20)
      .optional(),
    country: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => /^[A-Z]{2}$/.test(v), {
        message: "Country must be a valid 2-letter ISO 3166-1 alpha-2 code (e.g. NG, GB, US).",
      }),
    currency: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine(checkValidIsoCurrency, {
        message: "Currency must be a valid 3-letter ISO 4217 code (e.g. NGN, GBP, USD).",
      })
      .optional(),
    timezone: orgTimezoneRequestSchema.optional(),
    locale: orgLocaleRequestSchema.optional(),
    contactEmail: z
      .email("Enter a valid official contact email address.")
      .max(255, "Contact email must not exceed 255 characters."),
    contactPhone: orgPhoneRequestSchema.nullable().optional(),
    website: orgHttpUrlRequestSchema.nullable().optional(),
    addressLine1: z
      .string()
      .trim()
      .min(1, "Street address cannot be empty when provided.")
      .max(255, "Street address must not exceed 255 characters.")
      .nullable()
      .optional(),
    addressLine2: z
      .string()
      .trim()
      .min(1, "Address line 2 cannot be empty when provided.")
      .max(255, "Address line 2 must not exceed 255 characters.")
      .nullable()
      .optional(),
    city: z
      .string()
      .trim()
      .min(1, "City cannot be empty when provided.")
      .max(120, "City must not exceed 120 characters.")
      .nullable()
      .optional(),
    stateOrProvince: z
      .string()
      .trim()
      .min(1, "State or province cannot be empty when provided.")
      .max(120, "State or province must not exceed 120 characters.")
      .nullable()
      .optional(),
    postalCode: z
      .string()
      .trim()
      .min(1, "Postal code cannot be empty when provided.")
      .max(32, "Postal code must not exceed 32 characters.")
      .nullable()
      .optional(),
    planCode: z
      .string()
      .trim()
      .min(2, "Plan ID must be at least 2 characters.")
      .max(64, "Plan ID must not exceed 64 characters.")
      .optional(),
    maxCampuses: z
      .number()
      .int("Max campuses must be a whole number.")
      .min(1, "Max campuses must be at least 1.")
      .max(500, "Max campuses cannot exceed 500.")
      .optional(),
    initialLifecycleStatus: z
      .enum(BACKEND_ORG_INITIAL_LIFECYCLE_STATUSES)
      .default("ONBOARDING_IN_PROGRESS"),
    educationSystemCode: z
      .string()
      .trim()
      .min(2, "Education system code must be at least 2 characters.")
      .max(64, "Education system code must not exceed 64 characters.")
      .nullable()
      .optional(),
    mainCampus: z
      .object({
        name: z
          .string()
          .trim()
          .min(2, "Main campus name must be at least 2 characters.")
          .max(160, "Main campus name must not exceed 160 characters.")
          .optional(),
        code: z
          .string()
          .trim()
          .min(2, "Main campus code must be at least 2 characters.")
          .max(32, "Main campus code must not exceed 32 characters.")
          .regex(
            ORG_CODE_REGEX,
            "Main campus code may contain letters, numbers, underscores, and hyphens only."
          )
          .transform((v) => v.toUpperCase())
          .optional(),
        timezone: orgTimezoneRequestSchema.optional(),
        city: z.string().trim().max(120).nullable().optional(),
        stateOrProvince: z.string().trim().max(120).nullable().optional(),
      })
      .strict()
      .optional(),
    ownerUser: z
      .object({
        email: z
          .email("Enter a valid initial owner email address.")
          .max(255, "Owner email must not exceed 255 characters."),
        firstName: z
          .string()
          .trim()
          .min(1, "Owner first name is required.")
          .max(100, "Owner first name must not exceed 100 characters."),
        lastName: z
          .string()
          .trim()
          .min(1, "Owner last name is required.")
          .max(100, "Owner last name must not exceed 100 characters."),
        phone: orgPhoneRequestSchema.nullable().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type CreatePlatformOrganizationRequest = z.infer<
  typeof createPlatformOrganizationRequestSchema
>;

export const createdPlatformOrganizationRecordSchema = z
  .object({
    id: z.uuid("Created organization ID must be a valid UUID."),
    name: z.string().trim().min(1),
    legalName: z.string().nullable().optional(),
    slug: z.string().trim().min(1),
    code: z.string().trim().min(1),
    subdomain: z.string().nullable().optional(),
    institutionType: z.string().trim().min(1),
    ownershipType: z.string().trim().min(1).optional(),
    institutionCategories: z.array(z.string()).optional(),
    lifecycleStatus: z.string().trim().min(1),
    country: z.string().trim().min(2),
    currency: z.string().trim().min(3),
    timezone: z.string().trim().min(1),
    locale: z.string().trim().min(1).optional(),
    contactEmail: z.string().trim().min(1).optional(),
    contactPhone: z.string().nullable().optional(),
    website: z.string().nullable().optional(),
    addressLine1: z.string().nullable().optional(),
    addressLine2: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    stateOrProvince: z.string().nullable().optional(),
    postalCode: z.string().nullable().optional(),
    primaryCampusId: z.string().nullable().optional(),
    maxCampuses: z.number().int().min(1).optional(),
    createdAt: isoDateOrDateTimeSchema.optional(),
    updatedAt: isoDateOrDateTimeSchema.optional(),
  })
  .passthrough();

export const createdPlatformMainCampusSchema = z
  .object({
    id: z.uuid("Created main campus ID must be a valid UUID."),
    tenantId: z.uuid("Main campus tenantId must be a valid UUID."),
    name: z.string().trim().min(1),
    code: z.string().trim().min(1),
    type: z.string().trim().min(1).optional(),
    status: z.string().trim().min(1),
    isMainCampus: z.boolean(),
    isSatellite: z.boolean().optional(),
    city: z.string().nullable().optional(),
    stateOrProvince: z.string().nullable().optional(),
    country: z.string().nullable().optional(),
    timezone: z.string().nullable().optional(),
    currencyCode: z.string().nullable().optional(),
    activatedAt: nullableIsoDateTimeSchema.optional(),
    createdAt: isoDateOrDateTimeSchema.optional(),
  })
  .passthrough();

export const platformOrganizationOwnerInvitationSchema = z
  .object({
    id: nonEmptyIdSchema,
    tenantId: nonEmptyIdSchema,
    invitedEmail: z.string().trim().min(1),
    status: z.string().trim().min(1),
    expiresAt: isoDateOrDateTimeSchema,
    lastSentAt: isoDateOrDateTimeSchema,
    resendCount: z.number().int().min(0),
    acceptedAt: nullableIsoDateTimeSchema.optional(),
    revokedAt: nullableIsoDateTimeSchema.optional(),
    revocationReason: z.string().nullable().optional(),
    createdAt: isoDateOrDateTimeSchema,
  })
  .passthrough();

export type PlatformOrganizationOwnerInvitationDto = z.infer<
  typeof platformOrganizationOwnerInvitationSchema
>;

export const resendOwnerInvitationRequestSchema = z
  .object({
    invitationId: z
      .uuid("Invitation identifier must be a valid UUID.")
      .optional(),
  })
  .strict();

export type ResendOwnerInvitationRequest = z.infer<
  typeof resendOwnerInvitationRequestSchema
>;

export const revokeOwnerInvitationRequestSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, "Provide a revocation reason of at least 3 characters.")
      .max(500, "Revocation reason must be 500 characters or fewer."),
  })
  .strict();

export type RevokeOwnerInvitationRequest = z.infer<
  typeof revokeOwnerInvitationRequestSchema
>;

export const BACKEND_ORG_SUBSCRIPTION_SETUP_STATUSES = [
  "PENDING_COMMERCIAL_SETUP",
  "COMMERCIAL_ACTIVE",
  "TRIALING",
] as const;

export type BackendOrgSubscriptionSetupStatus =
  (typeof BACKEND_ORG_SUBSCRIPTION_SETUP_STATUSES)[number];

export const createPlatformOrganizationResponseSchema = z
  .object({
    organization: createdPlatformOrganizationRecordSchema,
    mainCampus: createdPlatformMainCampusSchema,
    ownerUserId: z.string().trim().min(1).nullable(),
    rbacProvisioned: z.boolean(),
    planId: nonEmptyIdSchema,
    ownerInvitation: platformOrganizationOwnerInvitationSchema.nullable(),
    commercialSubscriptionCreated: z.boolean(),
    subscriptionSetupStatus: z.enum(BACKEND_ORG_SUBSCRIPTION_SETUP_STATUSES),
    ownerInvitationDispatchStatus: z.string().trim().min(1).nullable().optional(),
  })
  .passthrough()
  .refine(
    (data) =>
      data.mainCampus.tenantId.toLowerCase() ===
      data.organization.id.toLowerCase(),
    {
      message: "Main campus tenantId does not match created organization ID.",
      path: ["mainCampus", "tenantId"],
    }
  )
  .refine(
    (data) =>
      data.ownerInvitation === null ||
      data.ownerInvitation.tenantId.toLowerCase() ===
        data.organization.id.toLowerCase(),
    {
      message:
        "Owner invitation tenantId does not match created organization ID.",
      path: ["ownerInvitation", "tenantId"],
    }
  )
  .refine(
    (data) =>
      data.commercialSubscriptionCreated === true ||
      data.subscriptionSetupStatus === "PENDING_COMMERCIAL_SETUP",
    {
      message:
        "Subscription setup status cannot claim commercial activation when commercialSubscriptionCreated is false.",
      path: ["subscriptionSetupStatus"],
    }
  );

export type CreatePlatformOrganizationResponseDto = z.infer<
  typeof createPlatformOrganizationResponseSchema
>;

export const platformTenantLifecycleEventSchema = z
  .object({
    id: nonEmptyIdSchema,
    tenantId: nonEmptyIdSchema,
    fromStatus: z.string().trim().min(1),
    toStatus: z.string().trim().min(1),
    reason: z.string(),
    approvalId: z.string().nullable().optional(),
    actorId: z.string().nullable().optional(),
    createdAt: isoDateOrDateTimeSchema,
  })
  .passthrough();

export type PlatformTenantLifecycleEventDto = z.infer<
  typeof platformTenantLifecycleEventSchema
>;

export const platformProvisioningJobSchema = z
  .object({
    id: nonEmptyIdSchema,
    tenantId: nonEmptyIdSchema,
    status: z.string().trim().min(1),
    currentStage: z.number().int().min(0),
    totalStages: z.number().int().min(1),
    attemptCount: z.number().int().min(0),
    requestedPlanId: z.string().nullable().optional(),
    lastErrorCode: z.string().nullable().optional(),
    lastErrorMessage: z.string().nullable().optional(),
    startedAt: nullableIsoDateTimeSchema.optional(),
    completedAt: nullableIsoDateTimeSchema.optional(),
    compensatedAt: nullableIsoDateTimeSchema.optional(),
    createdAt: isoDateOrDateTimeSchema,
    updatedAt: isoDateOrDateTimeSchema.optional(),
  })
  .passthrough();

export const platformProvisioningStageLogSchema = z
  .object({
    id: nonEmptyIdSchema,
    jobId: nonEmptyIdSchema,
    tenantId: nonEmptyIdSchema,
    stageNumber: z.number().int().min(0),
    stageKey: z.string().trim().min(1),
    attemptNumber: z.number().int().min(1),
    status: z.string().trim().min(1),
    compensationStatus: z.string().optional(),
    errorMessage: z.string().nullable().optional(),
    executedAt: isoDateOrDateTimeSchema,
  })
  .passthrough();

export const platformProvisioningHistoryPaginationSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1).max(100),
  stageLogsLimit: z.number().int().min(1).max(500),
  totalJobs: z.number().int().min(0),
  totalStageLogs: z.number().int().min(0),
  totalPages: z.number().int().min(0),
  hasMore: z.boolean(),
});

export const platformProvisioningHistorySchema = z.object({
  jobs: z.array(platformProvisioningJobSchema),
  stageLogs: z.array(platformProvisioningStageLogSchema),
  pagination: platformProvisioningHistoryPaginationSchema.optional(),
});

export type PlatformProvisioningHistoryDto = z.infer<
  typeof platformProvisioningHistorySchema
>;

// ---------------------------------------------------------------------------
// Provisioning Dry-Run Contracts (Phase 87H / 87I)
// Strictly aligned with backend `provisioning-dry-run.schemas.ts` and
// `POST /api/platform/v1/tenants/:tenantId/provisioning/dry-run`.
// Zero side effects; never invokes real provisioning or defective /readiness.
// ---------------------------------------------------------------------------

export const PROVISIONING_DRY_RUN_PERMISSION = "tenants.provisioning.dry_run" as const;

export const PROVISIONING_DRY_RUN_STAGE_KEYS = [
  "ORG_RECORD",
  "ONBOARDING_STATE",
  "CAMPUSES_AND_SETTINGS",
  "SUBSCRIPTION_AND_ENTITLEMENTS",
  "RBAC_ROLES_AND_POLICIES",
  "NUMBERING_AND_BASELINE",
  "OWNER_INVITATION",
  "READINESS_VERIFICATION",
] as const;

export const PROVISIONING_DRY_RUN_STAGE_STATUSES = [
  "READY",
  "READY_WITH_WARNINGS",
  "BLOCKED",
  "NOT_APPLICABLE",
] as const;

export const PROVISIONING_DRY_RUN_OVERALL_STATUSES = [
  "CLEAR_TO_PROCEED",
  "PROCEED_WITH_WARNINGS",
  "BLOCKED",
] as const;

export const PROVISIONING_DRY_RUN_SUBSCRIPTION_SETUP_STATUSES = [
  "COMMERCIAL_CONFIGURED",
  "PENDING_COMMERCIAL_SETUP",
  "BASELINE_MISSING",
  "INVALID_PLAN",
] as const;

export const PROVISIONING_DRY_RUN_ACTION_PRIORITIES = [
  "REQUIRED",
  "RECOMMENDED",
  "INFORMATIONAL",
] as const;

/**
 * Initial dashboard UI always previews against the persisted organization plan.
 * Rejects `planIdOverride` and all legacy/unsupported fields at the client boundary.
 */
export const provisioningDryRunRequestSchema = z.object({}).strict();

export type ProvisioningDryRunRequestDto = z.infer<
  typeof provisioningDryRunRequestSchema
>;

export const provisioningDryRunStageKeySchema = z.enum(
  PROVISIONING_DRY_RUN_STAGE_KEYS
);

export const provisioningDryRunStageStatusSchema = z.enum(
  PROVISIONING_DRY_RUN_STAGE_STATUSES
);

export const provisioningDryRunOverallStatusSchema = z.enum(
  PROVISIONING_DRY_RUN_OVERALL_STATUSES
);

export const provisioningDryRunSubscriptionSetupStatusSchema = z.enum(
  PROVISIONING_DRY_RUN_SUBSCRIPTION_SETUP_STATUSES
);

export const provisioningDryRunActionPrioritySchema = z.enum(
  PROVISIONING_DRY_RUN_ACTION_PRIORITIES
);

export const provisioningDryRunFindingSchema = z
  .object({
    code: z.string().min(1).max(80),
    stageKey: provisioningDryRunStageKeySchema,
    message: z.string().min(1).max(600),
  })
  .strict();

export const provisioningDryRunActionSchema = z
  .object({
    code: z.string().min(1).max(80),
    stageKey: provisioningDryRunStageKeySchema,
    action: z.string().min(1).max(600),
    priority: provisioningDryRunActionPrioritySchema,
  })
  .strict();

export const provisioningDryRunStageResultSchema = z
  .object({
    stageNumber: z.number().int().min(1).max(8),
    stageKey: provisioningDryRunStageKeySchema,
    displayName: z.string().min(1).max(120),
    evaluationStatus: provisioningDryRunStageStatusSchema,
    summary: z.string().min(1).max(600),
    existingState: z.record(z.string(), z.unknown()),
    predictedOutcome: z.string().min(1).max(800),
    blockers: z.array(provisioningDryRunFindingSchema),
    warnings: z.array(provisioningDryRunFindingSchema),
    recommendedActions: z.array(provisioningDryRunActionSchema),
  })
  .strict();

export const provisioningDryRunOverallReadinessSchema = z
  .object({
    scorePercent: z.number().int().min(0).max(100),
    isReadyForActivation: z.boolean(),
    missingRequiredItems: z.array(z.string()),
    subscriptionSetupStatus: provisioningDryRunSubscriptionSetupStatusSchema,
    stageSummary: z
      .object({
        readyCount: z.number().int().min(0).max(8),
        readyWithWarningsCount: z.number().int().min(0).max(8),
        blockedCount: z.number().int().min(0).max(8),
        notApplicableCount: z.number().int().min(0).max(8),
      })
      .strict(),
  })
  .strict();

export const provisioningDryRunResponseSchema = z
  .object({
    simulationId: z.uuid("Dry-run simulationId must be a valid UUID."),
    tenantId: z.uuid("Dry-run tenantId must be a valid UUID."),
    organizationName: z.string().min(1).max(200),
    evaluatedAt: z.iso.datetime("Dry-run evaluatedAt must be an ISO-8601 datetime."),
    simulationStatus: provisioningDryRunOverallStatusSchema,
    overallReadiness: provisioningDryRunOverallReadinessSchema,
    canProceed: z.boolean(),
    blockers: z.array(provisioningDryRunFindingSchema),
    warnings: z.array(provisioningDryRunFindingSchema),
    recommendedActions: z.array(provisioningDryRunActionSchema),
    stages: z.array(provisioningDryRunStageResultSchema).length(8),
    assumptions: z.array(z.string().min(1).max(600)),
    sideEffects: z.literal(false),
  })
  .strict()
  .superRefine((data, ctx) => {
    let readyCount = 0;
    let readyWithWarningsCount = 0;
    let blockedCount = 0;
    let notApplicableCount = 0;

    for (let i = 0; i < PROVISIONING_DRY_RUN_STAGE_KEYS.length; i += 1) {
      const stage = data.stages[i];
      const expectedKey = PROVISIONING_DRY_RUN_STAGE_KEYS[i];
      const expectedNumber = i + 1;

      if (!stage) {
        ctx.addIssue({
          code: "custom",
          path: ["stages", i],
          message: `Missing required provisioning stage ${expectedNumber} (${expectedKey}).`,
        });
        continue;
      }

      if (stage.stageNumber !== expectedNumber) {
        ctx.addIssue({
          code: "custom",
          path: ["stages", i, "stageNumber"],
          message: `Expected stageNumber ${expectedNumber} at index ${i}.`,
        });
      }

      if (stage.stageKey !== expectedKey) {
        ctx.addIssue({
          code: "custom",
          path: ["stages", i, "stageKey"],
          message: `Expected stageKey ${expectedKey} at index ${i}.`,
        });
      }

      for (let b = 0; b < stage.blockers.length; b += 1) {
        if (stage.blockers[b].stageKey !== stage.stageKey) {
          ctx.addIssue({
            code: "custom",
            path: ["stages", i, "blockers", b, "stageKey"],
            message: `Blocker stageKey must match parent stage ${stage.stageKey}.`,
          });
        }
      }

      for (let w = 0; w < stage.warnings.length; w += 1) {
        if (stage.warnings[w].stageKey !== stage.stageKey) {
          ctx.addIssue({
            code: "custom",
            path: ["stages", i, "warnings", w, "stageKey"],
            message: `Warning stageKey must match parent stage ${stage.stageKey}.`,
          });
        }
      }

      for (let a = 0; a < stage.recommendedActions.length; a += 1) {
        if (stage.recommendedActions[a].stageKey !== stage.stageKey) {
          ctx.addIssue({
            code: "custom",
            path: ["stages", i, "recommendedActions", a, "stageKey"],
            message: `Action stageKey must match parent stage ${stage.stageKey}.`,
          });
        }
      }

      if (stage.evaluationStatus === "READY") readyCount += 1;
      else if (stage.evaluationStatus === "READY_WITH_WARNINGS") readyWithWarningsCount += 1;
      else if (stage.evaluationStatus === "BLOCKED") blockedCount += 1;
      else if (stage.evaluationStatus === "NOT_APPLICABLE") notApplicableCount += 1;
    }

    const summary = data.overallReadiness.stageSummary;
    if (
      summary.readyCount !== readyCount ||
      summary.readyWithWarningsCount !== readyWithWarningsCount ||
      summary.blockedCount !== blockedCount ||
      summary.notApplicableCount !== notApplicableCount ||
      readyCount + readyWithWarningsCount + blockedCount + notApplicableCount !== 8
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["overallReadiness", "stageSummary"],
        message: "stageSummary counts must match the 8 evaluated stages.",
      });
    }

    const expectedCanProceed = data.blockers.length === 0;
    if (data.canProceed !== expectedCanProceed) {
      ctx.addIssue({
        code: "custom",
        path: ["canProceed"],
        message: "canProceed must be true if and only if blockers is empty.",
      });
    }

    const expectedOverallStatus = !expectedCanProceed
      ? "BLOCKED"
      : data.warnings.length > 0
        ? "PROCEED_WITH_WARNINGS"
        : "CLEAR_TO_PROCEED";

    if (data.simulationStatus !== expectedOverallStatus) {
      ctx.addIssue({
        code: "custom",
        path: ["simulationStatus"],
        message: `simulationStatus must be ${expectedOverallStatus} for the returned blockers and warnings.`,
      });
    }
  });

export const provisioningDryRunEnvelopeSchema = z
  .object({
    success: z.literal(true),
    data: provisioningDryRunResponseSchema,
    message: z.string().optional(),
    requestId: z.string().trim().min(1),
    timestamp: z.iso.datetime(),
  })
  .strict();

export type ProvisioningDryRunStageKey = z.infer<
  typeof provisioningDryRunStageKeySchema
>;
export type ProvisioningDryRunStageStatus = z.infer<
  typeof provisioningDryRunStageStatusSchema
>;
export type ProvisioningDryRunOverallStatus = z.infer<
  typeof provisioningDryRunOverallStatusSchema
>;
export type ProvisioningDryRunSubscriptionSetupStatus = z.infer<
  typeof provisioningDryRunSubscriptionSetupStatusSchema
>;
export type ProvisioningDryRunActionPriority = z.infer<
  typeof provisioningDryRunActionPrioritySchema
>;
export type ProvisioningDryRunFindingDto = z.infer<
  typeof provisioningDryRunFindingSchema
>;
export type ProvisioningDryRunActionDto = z.infer<
  typeof provisioningDryRunActionSchema
>;
export type ProvisioningDryRunStageResultDto = z.infer<
  typeof provisioningDryRunStageResultSchema
>;
export type ProvisioningDryRunOverallReadinessDto = z.infer<
  typeof provisioningDryRunOverallReadinessSchema
>;
export type ProvisioningDryRunResponseDto = z.infer<
  typeof provisioningDryRunResponseSchema
>;

export function validateProvisioningDryRunResponse(
  envelope: unknown,
  expectedTenantId: string
): PlatformApiResponse<ProvisioningDryRunResponseDto> {
  const parsed = provisioningDryRunEnvelopeSchema.safeParse(envelope);
  if (!parsed.success) {
    throw new PlatformApiError(
      "Unexpected provisioning dry-run response shape received from backend.",
      502,
      "INVALID_RESPONSE",
      formatZodIssues(parsed.error)
    );
  }
  const normalizedExpected = expectedTenantId.trim().toLowerCase();
  if (parsed.data.data.tenantId.toLowerCase() !== normalizedExpected) {
    throw new PlatformApiError(
      "Provisioning dry-run response tenantId did not match the requested organization.",
      502,
      "INVALID_RESPONSE",
      { "data.tenantId": ["Response tenantId does not match requested organization."] }
    );
  }
  return parsed.data;
}

// ---------------------------------------------------------------------------
// Real Tenant Provisioning Execution Contracts (Phase 87J / 87K)
// Strictly aligned with backend `platform.schemas.ts` and
// `POST /api/platform/v1/tenants/:tenantId/provisioning`.
// Completely separate from Phase 87H/87I read-only dry-run preview and
// legacy deprecated `POST /api/platform/v1/rbac/tenants/:tenantId/provision`.
// ---------------------------------------------------------------------------

export const PROVISIONING_EXECUTE_PERMISSION = "tenants.provisioning.execute" as const;

export const PLATFORM_PROVISIONING_STATUSES = [
  "PENDING",
  "IN_PROGRESS",
  "COMPLETED",
  "FAILED",
  "COMPENSATING",
  "COMPENSATED",
] as const;

export const PROVISIONING_EXECUTION_SUBSCRIPTION_SETUP_STATUSES = [
  "COMMERCIAL_CONFIGURED",
  "PENDING_COMMERCIAL_SETUP",
] as const;

export const PROVISIONING_OWNER_INVITATION_DISPATCH_ACTIONS = [
  "SCHEDULED",
  "RECOVERY_ELIGIBLE",
  "ALREADY_SENT",
  "IN_FLIGHT",
  "ACCEPTED",
  "MISSING",
  "MAX_RETRIES_EXCEEDED",
  "EXPIRED_OR_REVOKED",
] as const;

export const PROVISIONING_OWNER_INVITATION_DISPATCH_STATUSES = [
  "PENDING",
  "PROCESSING",
  "SENT",
  "FAILED",
  "SKIPPED",
  "CANCELLED",
] as const;

/**
 * Dashboard always executes real provisioning against the organization's
 * persisted plan and existing campus configuration. Rejects `planId`,
 * `primaryCampusName`, `idempotencyKey`, `failAtStageForTest`, invitation
 * details, passwords, tokens, secrets, and all unsupported fields.
 */
export const executeTenantProvisioningRequestSchema = z.object({}).strict();

export type ExecuteTenantProvisioningRequestDto = z.infer<
  typeof executeTenantProvisioningRequestSchema
>;

export const provisioningJobDtoSchema = z
  .object({
    id: z.uuid("Provisioning job id must be a valid UUID."),
    tenantId: z.uuid("Provisioning job tenantId must be a valid UUID."),
    status: z.enum(PLATFORM_PROVISIONING_STATUSES),
    currentStage: z.number().int().min(0).max(8),
    totalStages: z.number().int().min(1).max(8),
    attemptCount: z.number().int().min(0),
    requestedPlanId: z.string().nullable(),
    lastErrorCode: z.string().nullable(),
    lastErrorMessage: z.string().nullable(),
    startedAt: z.iso.datetime().nullable(),
    completedAt: z.iso.datetime().nullable(),
    compensatedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .strict();

export const provisioningStageLogDetailsSchema = z
  .object({
    stageKey: z.string().max(64).optional(),
    lifecycleStatus: z.string().max(48).optional(),
    onboardingRowCreated: z.boolean().optional(),
    settingsRowCreated: z.boolean().optional(),
    createdCampusId: z.uuid().optional(),
    campusesCount: z.number().int().min(0).optional(),
    planId: z.string().max(80).optional(),
    baselineSubscriptionStatus: z.string().max(32).optional(),
    baselineSubscriptionCreated: z.boolean().optional(),
    commercialSubscriptionCreated: z.literal(false).optional(),
    hasCommercialSubscription: z.boolean().optional(),
    subscriptionSetupStatus: z
      .enum(PROVISIONING_EXECUTION_SUBSCRIPTION_SETUP_STATUSES)
      .optional(),
    provisionedRoleCount: z.number().int().min(0).optional(),
    authzEpoch: z.number().int().min(0).optional(),
    studentConfigTenantDefaultExists: z.boolean().optional(),
    staffConfigTenantDefaultExists: z.boolean().optional(),
    ownerInvitationsCount: z.number().int().min(0).optional(),
    ownerInvitationDispatchAction: z
      .enum(PROVISIONING_OWNER_INVITATION_DISPATCH_ACTIONS)
      .optional(),
    ownerInvitationDispatchStatus: z
      .enum(PROVISIONING_OWNER_INVITATION_DISPATCH_STATUSES)
      .nullable()
      .optional(),
    completenessScore: z.number().int().min(0).max(100).optional(),
    readyForActivation: z.boolean().optional(),
    missingRequiredCount: z.number().int().min(0).optional(),
    errorCategory: z.string().max(64).optional(),
    retryable: z.boolean().optional(),
    requestId: z.string().max(128).optional(),
  })
  .strict();

export const provisioningStageLogDtoSchema = z
  .object({
    id: z.uuid("Provisioning stage log id must be a valid UUID."),
    jobId: z.uuid("Provisioning stage log jobId must be a valid UUID."),
    tenantId: z.uuid("Provisioning stage log tenantId must be a valid UUID."),
    stageNumber: z.number().int().min(1).max(8),
    stageKey: z.string().min(1).max(64),
    attemptNumber: z.number().int().min(1),
    status: z.enum(PLATFORM_PROVISIONING_STATUSES),
    compensationStatus: z.string().min(1).max(32),
    details: provisioningStageLogDetailsSchema,
    errorMessage: z.string().nullable(),
    executedAt: z.iso.datetime(),
  })
  .strict();

export const provisioningExecutionResponseSchema = z
  .object({
    job: provisioningJobDtoSchema,
    stageLogs: z.array(provisioningStageLogDtoSchema),
    idempotentReplay: z.boolean(),
    commercialSubscriptionCreated: z.literal(false),
    hasCommercialSubscription: z.boolean(),
    subscriptionSetupStatus: z.enum(
      PROVISIONING_EXECUTION_SUBSCRIPTION_SETUP_STATUSES
    ),
    baselineSubscriptionStatus: z.string().nullable(),
    planId: z.string().min(1),
    readiness: z
      .object({
        scorePercent: z.number().int().min(0).max(100),
        isReadyForActivation: z.boolean(),
        canAutoActivate: z.literal(false),
        missingRequiredItems: z.array(z.string()),
      })
      .strict(),
    ownerInvitationDispatch: z
      .object({
        action: z.enum(PROVISIONING_OWNER_INVITATION_DISPATCH_ACTIONS),
        dispatchStatus: z
          .enum(PROVISIONING_OWNER_INVITATION_DISPATCH_STATUSES)
          .nullable(),
      })
      .strict(),
  })
  .strict();

export const provisioningExecutionEnvelopeSchema = z
  .object({
    success: z.literal(true),
    data: provisioningExecutionResponseSchema,
    message: z.string().optional(),
    requestId: z.string(),
    timestamp: z.iso.datetime(),
  })
  .strict();

export type PlatformProvisioningStatus =
  (typeof PLATFORM_PROVISIONING_STATUSES)[number];
export type ProvisioningExecutionSubscriptionSetupStatus =
  (typeof PROVISIONING_EXECUTION_SUBSCRIPTION_SETUP_STATUSES)[number];
export type ProvisioningOwnerInvitationDispatchAction =
  (typeof PROVISIONING_OWNER_INVITATION_DISPATCH_ACTIONS)[number];
export type ProvisioningOwnerInvitationDispatchStatus =
  (typeof PROVISIONING_OWNER_INVITATION_DISPATCH_STATUSES)[number];
export type ProvisioningJobDto = z.infer<typeof provisioningJobDtoSchema>;
export type ProvisioningStageLogDto = z.infer<
  typeof provisioningStageLogDtoSchema
>;
export type ProvisioningExecutionResponseDto = z.infer<
  typeof provisioningExecutionResponseSchema
>;

export function validateProvisioningExecutionResponse(
  envelope: unknown,
  expectedTenantId: string
): PlatformApiResponse<ProvisioningExecutionResponseDto> {
  const parsed = provisioningExecutionEnvelopeSchema.safeParse(envelope);
  if (!parsed.success) {
    throw new PlatformApiError(
      "Unexpected provisioning execution response shape received from backend.",
      502,
      "INVALID_RESPONSE",
      formatZodIssues(parsed.error)
    );
  }
  const normalizedExpected = expectedTenantId.trim().toLowerCase();
  if (parsed.data.data.job.tenantId.toLowerCase() !== normalizedExpected) {
    throw new PlatformApiError(
      "Provisioning execution response tenantId did not match the requested organization.",
      502,
      "INVALID_RESPONSE",
      { "data.job.tenantId": ["Response tenantId does not match requested organization."] }
    );
  }
  for (let i = 0; i < parsed.data.data.stageLogs.length; i += 1) {
    const log = parsed.data.data.stageLogs[i];
    if (log.tenantId.toLowerCase() !== normalizedExpected) {
      throw new PlatformApiError(
        "Provisioning execution stage log tenantId did not match the requested organization.",
        502,
        "INVALID_RESPONSE",
        { [`data.stageLogs.${i}.tenantId`]: ["Stage log tenantId mismatch."] }
      );
    }
  }
  return parsed.data;
}

export const platformRegistrationReviewItemSchema = z
  .object({
    review: z
      .object({
        id: nonEmptyIdSchema,
        tenantId: nonEmptyIdSchema,
        status: z.string().trim().min(1),
        checklist: z.record(z.string(), z.boolean()).optional(),
        reviewNotes: z.string().nullable().optional(),
        rejectionReason: z.string().nullable().optional(),
        reviewedAt: nullableIsoDateTimeSchema.optional(),
        createdAt: isoDateOrDateTimeSchema,
        updatedAt: isoDateOrDateTimeSchema,
      })
      .passthrough(),
    organizationName: z.string().trim().min(1),
    organizationSlug: z.string().trim().min(1),
    lifecycleStatus: z.string().trim().min(1),
  })
  .passthrough();

export type PlatformRegistrationReviewItemDto = z.infer<
  typeof platformRegistrationReviewItemSchema
>;

// ---------------------------------------------------------------------------
// Platform Organization Management Mutation Contracts (Phase SA-03)
// Strictly aligned with verified backend schemas:
// - `backend/src/modules/platform/platform.schemas.ts`
// - `backend/src/modules/organization/organization.schemas.ts`
// ---------------------------------------------------------------------------

export const BACKEND_ORG_LIFECYCLE_STATUSES_UPPER = [
  "DRAFT",
  "REGISTRATION_PENDING",
  "ONBOARDING_IN_PROGRESS",
  "AWAITING_CONFIGURATION",
  "AWAITING_ACTIVATION",
  "TRIAL",
  "ACTIVE",
  "SUSPENDED",
  "CANCELLATION_PENDING",
  "CANCELLED",
  "ARCHIVED",
  "CLOSED",
] as const;

export type BackendOrgLifecycleStatusUpper =
  (typeof BACKEND_ORG_LIFECYCLE_STATUSES_UPPER)[number];

export const BACKEND_REGISTRATION_REVIEW_STATUSES = [
  "PENDING",
  "UNDER_REVIEW",
  "INFO_REQUESTED",
  "APPROVED",
  "REJECTED",
] as const;

export type BackendRegistrationReviewStatus =
  (typeof BACKEND_REGISTRATION_REVIEW_STATUSES)[number];

export const BACKEND_REGISTRATION_REVIEW_DECISIONS = [
  "UNDER_REVIEW",
  "INFO_REQUESTED",
  "APPROVED",
  "REJECTED",
] as const;

export type BackendRegistrationReviewDecision =
  (typeof BACKEND_REGISTRATION_REVIEW_DECISIONS)[number];

const NO_CONTROL_CHARS_REGEX = /^[^\x00-\x1F\x7F]+$/;

const httpOrHttpsUrlSchema = z
  .url("Enter a valid URL (e.g. https://school.example.edu).")
  .trim()
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "Website URL must start with http:// or https://." }
  );

export const updatePlatformOrganizationMetadataRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Organization name must be at least 2 characters.")
      .max(200, "Organization name must not exceed 200 characters.")
      .regex(NO_CONTROL_CHARS_REGEX, "Organization name contains invalid characters.")
      .optional(),
    institutionType: z.enum(BACKEND_ORG_INSTITUTION_TYPES).optional(),
    country: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/, "Country must be a 2-letter ISO-3166 alpha-2 code.")
      .transform((v) => v.toUpperCase())
      .optional(),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{3}$/, "Currency must be a 3-letter ISO-4217 code.")
      .transform((v) => v.toUpperCase())
      .optional(),
    timezone: z
      .string()
      .trim()
      .min(3, "Timezone must be at least 3 characters.")
      .max(80, "Timezone must not exceed 80 characters.")
      .regex(NO_CONTROL_CHARS_REGEX, "Timezone contains invalid characters.")
      .optional(),
    contactEmail: z
      .email("Enter a valid contact email address.")
      .max(255, "Email must not exceed 255 characters.")
      .optional(),
    contactPhone: z
      .string()
      .trim()
      .max(40, "Phone number must not exceed 40 characters.")
      .regex(/^[+0-9()\-\s.]{0,40}$/, "Phone number contains unsupported characters.")
      .nullable()
      .optional(),
    website: httpOrHttpsUrlSchema.nullable().optional(),
  })
  .strict();

export type UpdatePlatformOrganizationMetadataRequest = z.infer<
  typeof updatePlatformOrganizationMetadataRequestSchema
>;

export const transitionOrganizationLifecycleRequestSchema = z
  .object({
    targetStatus: z.enum(BACKEND_ORG_LIFECYCLE_STATUSES_UPPER),
    reason: z
      .string()
      .trim()
      .min(3, "Provide a reason of at least 3 characters.")
      .max(500, "Reason must not exceed 500 characters."),
    effectiveAt: z.iso.datetime("Effective timestamp must be a valid ISO datetime.").optional(),
  })
  .strict();

export type TransitionOrganizationLifecycleRequest = z.infer<
  typeof transitionOrganizationLifecycleRequestSchema
>;

export const createPlatformCampusRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Campus name must be at least 2 characters.")
      .max(160, "Campus name must not exceed 160 characters."),
    code: z
      .string()
      .trim()
      .min(2, "Campus code must be at least 2 characters.")
      .max(32, "Campus code must not exceed 32 characters.")
      .transform((v) => v.toUpperCase()),
    isPrimary: z.boolean().default(false),
    timezone: z
      .string()
      .trim()
      .min(3, "Timezone must be at least 3 characters.")
      .max(80, "Timezone must not exceed 80 characters.")
      .optional(),
    email: z.email("Enter a valid campus email address.").max(255).optional(),
    phone: z
      .string()
      .trim()
      .max(40, "Phone number must not exceed 40 characters.")
      .optional(),
    addressLine1: z.string().trim().max(240, "Address must not exceed 240 characters.").optional(),
    city: z.string().trim().max(100, "City must not exceed 100 characters.").optional(),
    country: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/, "Country must be a 2-letter ISO-3166 alpha-2 code.")
      .transform((v) => v.toUpperCase())
      .optional(),
  })
  .strict();

export type CreatePlatformCampusRequest = z.infer<
  typeof createPlatformCampusRequestSchema
>;

export const upsertRegistrationReviewRequestSchema = z
  .object({
    tenantId: z.uuid("Organization ID must be a valid UUID."),
    submittedByEmail: z.email("Enter a valid email address.").max(255).optional(),
    checklist: z.record(z.string(), z.boolean()).default({}),
    reviewNotes: z.string().trim().max(1000, "Review notes must not exceed 1000 characters.").optional(),
  })
  .strict();

export type UpsertRegistrationReviewRequest = z.infer<
  typeof upsertRegistrationReviewRequestSchema
>;

export const decideRegistrationReviewRequestSchema = z
  .object({
    decision: z.enum(BACKEND_REGISTRATION_REVIEW_DECISIONS),
    checklist: z.record(z.string(), z.boolean()).optional(),
    reviewNotes: z.string().trim().max(1000, "Review notes must not exceed 1000 characters.").optional(),
    rejectionReason: z
      .string()
      .trim()
      .min(3, "Rejection reason must be at least 3 characters.")
      .max(500, "Rejection reason must not exceed 500 characters.")
      .optional(),
  })
  .strict();

export type DecideRegistrationReviewRequest = z.infer<
  typeof decideRegistrationReviewRequestSchema
>;

export const platformOrganizationRecordSchema = z
  .object({
    id: z.uuid("Organization ID must be a valid UUID."),
    name: z.string().trim().min(1),
    code: z.string().trim().min(1),
    slug: z.string().trim().min(1),
    lifecycleStatus: z.string().trim().min(1),
    lifecycleReason: z.string().nullable().optional(),
    institutionType: z.string().trim().min(1).optional(),
    country: z.string().trim().min(2).nullable().optional(),
    currency: z.string().trim().min(3).nullable().optional(),
    timezone: z.string().trim().min(1).nullable().optional(),
    contactEmail: z.string().trim().nullable().optional(),
    contactPhone: z.string().trim().nullable().optional(),
    website: z.string().trim().nullable().optional(),
    updatedAt: isoDateOrDateTimeSchema.optional(),
  })
  .passthrough();

export type PlatformOrganizationRecordDto = z.infer<
  typeof platformOrganizationRecordSchema
>;

export const platformCampusRecordSchema = z
  .object({
    id: z.uuid("Campus ID must be a valid UUID."),
    tenantId: z.uuid("Tenant ID must be a valid UUID."),
    name: z.string().trim().min(1),
    code: z.string().trim().min(1),
    status: z.string().trim().min(1),
    isMainCampus: z.boolean(),
    type: z.string().trim().min(1).optional(),
    createdAt: isoDateOrDateTimeSchema.optional(),
  })
  .passthrough();

export type PlatformCampusRecordDto = z.infer<
  typeof platformCampusRecordSchema
>;

export const platformRegistrationReviewRecordSchema = z
  .object({
    id: z.uuid("Registration review ID must be a valid UUID."),
    tenantId: z.uuid("Tenant ID must be a valid UUID."),
    status: z.string().trim().min(1),
    submittedByEmail: z.string().nullable().optional(),
    checklist: z.record(z.string(), z.boolean()).optional(),
    reviewNotes: z.string().nullable().optional(),
    rejectionReason: z.string().nullable().optional(),
    reviewedAt: nullableIsoDateTimeSchema.optional(),
    createdAt: isoDateOrDateTimeSchema,
    updatedAt: isoDateOrDateTimeSchema,
  })
  .passthrough();

export type PlatformRegistrationReviewRecordDto = z.infer<
  typeof platformRegistrationReviewRecordSchema
>;

export const platformTenantSubscriptionDetailSchema = z
  .object({
    tenantId: nonEmptyIdSchema,
    organization: z
      .object({
        id: nonEmptyIdSchema,
        name: z.string().trim().min(1),
        slug: z.string().trim().min(1),
        lifecycleStatus: z.string().trim().min(1),
      })
      .passthrough(),
    subscriptionState: z
      .object({
        id: nonEmptyIdSchema.optional(),
        planId: nonEmptyIdSchema,
        status: z.string().trim().min(1),
        trialEndsAt: nullableIsoDateTimeSchema.optional(),
        currentPeriodEnd: nullableIsoDateTimeSchema.optional(),
        updatedAt: nullableIsoDateTimeSchema.optional(),
      })
      .passthrough()
      .nullable(),
    commercialProfile: z
      .object({
        id: nonEmptyIdSchema.optional(),
        planId: nonEmptyIdSchema,
        planVersion: z.number().int().min(1).optional(),
        billingCycle: z.string().trim().min(1),
        currency: z.string().trim().min(3),
        unitPriceMinor: z.number().finite().min(0),
        billingEmail: z.string().nullable().optional(),
        taxExempt: z.boolean().optional(),
        trialEndsAt: nullableIsoDateTimeSchema.optional(),
        currentPeriodStart: nullableIsoDateTimeSchema.optional(),
        currentPeriodEnd: nullableIsoDateTimeSchema.optional(),
        graceEndsAt: nullableIsoDateTimeSchema.optional(),
        cancelAtPeriodEnd: z.boolean().optional(),
        cancellationRequestedAt: nullableIsoDateTimeSchema.optional(),
        cancellationReason: z.string().nullable().optional(),
        cancelledAt: nullableIsoDateTimeSchema.optional(),
        suspendedAt: nullableIsoDateTimeSchema.optional(),
        autoRenew: z.boolean().optional(),
        paymentFailureCount: z.number().int().min(0).optional(),
        lastPaymentFailedAt: nullableIsoDateTimeSchema.optional(),
        usageCounters: z.record(z.string(), z.number().finite()).optional(),
        updatedAt: nullableIsoDateTimeSchema.optional(),
      })
      .passthrough()
      .nullable(),
    addons: z
      .array(
        z
          .object({
            assignment: z
              .object({
                id: nonEmptyIdSchema,
                quantity: z.number().int().min(1),
                unitPriceMinor: z.number().finite().min(0),
                currency: z.string().trim().min(3),
                status: z.string().trim().min(1),
                activatedAt: nullableIsoDateTimeSchema.optional(),
                expiresAt: nullableIsoDateTimeSchema.optional(),
              })
              .passthrough(),
            addon: z
              .object({
                id: nonEmptyIdSchema,
                code: z.string().trim().min(1),
                name: z.string().trim().min(1),
                pricingModel: z.string().optional(),
                billingCycle: z.string().optional(),
              })
              .passthrough(),
          })
          .passthrough()
      )
      .optional(),
    recentHistory: z
      .array(
        z
          .object({
            id: nonEmptyIdSchema,
            eventType: z.string().trim().min(1),
            previousPlanId: z.string().nullable().optional(),
            newPlanId: z.string().nullable().optional(),
            previousStatus: z.string().nullable().optional(),
            newStatus: z.string().nullable().optional(),
            reason: z.string().nullable().optional(),
            actorType: z.string().optional(),
            createdAt: isoDateOrDateTimeSchema,
          })
          .passthrough()
      )
      .optional(),
  })
  .passthrough();

export type PlatformTenantSubscriptionDetailDto = z.infer<
  typeof platformTenantSubscriptionDetailSchema
>;

export const platformBillingInvoiceListItemSchema = z
  .object({
    invoice: z
      .object({
        id: nonEmptyIdSchema,
        tenantId: nonEmptyIdSchema,
        invoiceNumber: z.string().trim().min(1),
        billingCycle: z.string().trim().min(1),
        periodStart: isoDateOrDateTimeSchema,
        periodEnd: isoDateOrDateTimeSchema,
        dueAt: isoDateOrDateTimeSchema,
        currency: z.string().trim().min(3),
        subtotalMinor: z.number().finite(),
        discountTotalMinor: z.number().finite().optional(),
        taxTotalMinor: z.number().finite().optional(),
        totalMinor: z.number().finite(),
        amountPaidMinor: z.number().finite(),
        amountRefundedMinor: z.number().finite().optional(),
        creditAppliedMinor: z.number().finite().optional(),
        balanceDueMinor: z.number().finite(),
        status: z.string().trim().min(1),
        issuedAt: nullableIsoDateTimeSchema.optional(),
        paidAt: nullableIsoDateTimeSchema.optional(),
        voidedAt: nullableIsoDateTimeSchema.optional(),
        createdAt: isoDateOrDateTimeSchema,
      })
      .passthrough(),
    organizationName: z.string().trim().min(1),
  })
  .passthrough();

export type PlatformBillingInvoiceListItemDto = z.infer<
  typeof platformBillingInvoiceListItemSchema
>;

export const platformOverviewMetricsSchema = billingOverviewResponseSchema;

export type PlatformOverviewMetricsDto = z.infer<
  typeof platformOverviewMetricsSchema
>;

/**
 * PostgreSQL `bigint` aggregations serialize as decimal strings via node-postgres,
 * while numeric expressions may serialize as JSON numbers. Accept only finite
 * numbers or strict decimal numeric strings (reject empty strings, booleans, NaN).
 */
const numericOrNumericStringSchema = z.union([
  z.number().finite(),
  z
    .string()
    .trim()
    .regex(/^-?\d+(?:\.\d+)?$/, "Expected numeric value")
    .transform((value) => Number(value)),
]);

export const platformAnalyticsSchema = z.object({
  zeroPii: z.literal(true),
  reportingPeriod: z.object({
    from: isoDateOrDateTimeSchema,
    to: isoDateOrDateTimeSchema,
    granularity: z.enum(["day", "week", "month"]),
    timezone: z.string().trim().min(1),
  }),
  institutions: z.object({
    totalRegistered: z.number().int().min(0),
    active: z.number().int().min(0),
    trial: z.number().int().min(0),
    suspended: z.number().int().min(0),
    cancelled: z.number().int().min(0),
    newRegistrationsInPeriod: z.number().int().min(0),
    lifecycleDistribution: z.array(
      z.object({
        status: z.string().trim().min(1),
        count: z.number().int().min(0),
      })
    ),
  }),
  subscriptions: z.object({
    byStatus: z.array(
      z.object({
        status: z.string().trim().min(1),
        count: z.number().int().min(0),
      })
    ),
    byPlan: z.array(
      z.object({
        planId: z.string().trim().min(1),
        planName: z.string().trim().min(1),
        planCode: z.string().trim().min(1),
        count: z.number().int().min(0),
      })
    ),
    commercialCoverage: z
      .object({
        totalProvisioned: z.number().int().min(0),
        withCommercialProfile: z.number().int().min(0),
        baselineProvisioningOnly: z.number().int().min(0),
      })
      .optional(),
  }),
  billing: z.object({
    revenueByCurrency: z.array(
      z.object({
        currency: z.string().trim().min(3),
        collectedMinor: numericOrNumericStringSchema,
        paymentCount: z.number().int().min(0),
      })
    ),
    invoiceSummary: z.array(
      z.object({
        currency: z.string().trim().min(3),
        status: z.string().trim().min(1),
        count: z.number().int().min(0),
        totalMinor: numericOrNumericStringSchema,
        outstandingMinor: numericOrNumericStringSchema,
      })
    ),
  }),
  moduleAdoption: z.array(
    z.object({
      moduleId: z.string().trim().min(1),
      enabledCount: z.number().int().min(0),
    })
  ),
  operations: z.object({
    openSupportTickets: z.number().int().min(0),
    activeIncidents: z.number().int().min(0),
    openExceptions: z.number().int().min(0),
    failedProvisioningJobs: z.number().int().min(0),
  }),
  timeseries: z.object({
    registrations: z.array(
      z.object({
        bucket: z.string().trim().min(1),
        registrations: z.number().int().min(0),
      })
    ),
    revenue: z.array(
      z.object({
        bucket: z.string().trim().min(1),
        currency: z.string().trim().min(3),
        collectedMinor: numericOrNumericStringSchema,
        paymentCount: z.number().int().min(0),
      })
    ),
  }),
  generatedAt: isoDateOrDateTimeSchema,
});

export type PlatformAnalyticsDto = z.infer<typeof platformAnalyticsSchema>;

export const platformSystemMonitoringSchema = z.object({
  timestamp: isoDateOrDateTimeSchema,
  overallStatus: z.enum(["healthy", "degraded", "unhealthy"]).optional(),
  infrastructure: z.object({
    postgresql: z.object({
      status: z.string().trim().min(1),
      latencyMs: z.number().min(0).optional(),
    }),
    redis: z.object({
      status: z.string().trim().min(1),
      latencyMs: z.number().min(0).optional(),
      workerHeartbeatsCount: z.number().int().min(0),
      workerHeartbeatsScanTruncated: z.boolean().optional(),
      dlqCount: z.number().int().min(0),
    }),
  }),
  queuesAndWorkers: z.object({
    activeWorkerHeartbeats: z.number().int().min(0),
    workerHeartbeatsScanTruncated: z.boolean().optional(),
    schedulerDlqJobs: z.number().int().min(0),
    provisioningInProgress: z.number().int().min(0),
    provisioningFailed: z.number().int().min(0),
  }),
  operationalQueues: z.object({
    pendingApprovals: z.number().int().min(0),
    openExceptions: z.number().int().min(0),
    openSupportTickets: z.number().int().min(0),
    openIncidents: z.number().int().min(0),
    activePlatformOperators: z.number().int().min(0),
  }),
  notificationsSummary: z.object({
    sampledTenantsCount: z.number().int().min(0),
    tenantsWithSnapshotsCount: z.number().int().min(0).optional(),
    totalActiveTenantsCount: z.number().int().min(0).optional(),
    aggregationScope: z.string().trim().min(1).optional(),
    isSampled: z.boolean().optional(),
    coverageComplete: z.boolean().optional(),
    deliveredCount: z.number().int().min(0),
    failedCount: z.number().int().min(0),
  }),
});

export type PlatformSystemMonitoringDto = z.infer<
  typeof platformSystemMonitoringSchema
>;

export const platformAuditLogItemSchema = z
  .object({
    id: nonEmptyIdSchema,
    occurredAt: isoDateOrDateTimeSchema,
    scope: z.string().trim().min(1),
    visibility: z.string().trim().min(1),
    tenantId: z.string().nullable().optional(),
    campusId: z.string().nullable().optional(),
    actorType: z.string().trim().min(1),
    actorId: z.string().nullable().optional(),
    action: z.string().trim().min(1),
    outcome: z.string().trim().min(1),
    resourceType: z.string().trim().min(1),
    resourceId: z.string().nullable().optional(),
    requestId: z.string().nullable().optional(),
    correlationId: z.string().nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    createdAt: isoDateOrDateTimeSchema.optional(),
  })
  .passthrough();

export type PlatformAuditLogItemDto = z.infer<
  typeof platformAuditLogItemSchema
>;

export const platformApprovalItemSchema = z
  .object({
    id: nonEmptyIdSchema,
    category: z.string().trim().min(1),
    status: z.string().trim().min(1),
    priority: z.string().trim().min(1),
    tenantId: z.string().nullable().optional(),
    resourceType: z.string().trim().min(1),
    resourceId: z.string().trim().min(1),
    title: z.string().trim().min(1),
    summary: z.string(),
    requiresDualApproval: z.boolean().optional(),
    requiredApprovalsCount: z.number().int().min(1).optional(),
    approvalsCount: z.number().int().min(0).optional(),
    requestedBy: z.string().trim().min(1),
    assignedTo: z.string().nullable().optional(),
    slaDueAt: isoDateOrDateTimeSchema.optional(),
    resolvedAt: nullableIsoDateTimeSchema.optional(),
    createdAt: isoDateOrDateTimeSchema,
    updatedAt: isoDateOrDateTimeSchema,
  })
  .passthrough();

export type PlatformApprovalItemDto = z.infer<
  typeof platformApprovalItemSchema
>;

export const platformOperationalExceptionItemSchema = z
  .object({
    id: nonEmptyIdSchema,
    exceptionCode: z.string().trim().min(1),
    category: z.string().trim().min(1),
    severity: z.string().trim().min(1),
    status: z.string().trim().min(1),
    tenantId: z.string().nullable().optional(),
    sourceResourceType: z.string().nullable().optional(),
    sourceResourceId: z.string().nullable().optional(),
    title: z.string().trim().min(1),
    description: z.string(),
    assignedTo: z.string().nullable().optional(),
    slaDueAt: nullableIsoDateTimeSchema.optional(),
    resolvedAt: nullableIsoDateTimeSchema.optional(),
    createdAt: isoDateOrDateTimeSchema,
    updatedAt: isoDateOrDateTimeSchema,
  })
  .passthrough();

export type PlatformOperationalExceptionItemDto = z.infer<
  typeof platformOperationalExceptionItemSchema
>;

export const platformSupportTicketListItemSchema = z
  .object({
    ticket: z
      .object({
        id: nonEmptyIdSchema,
        ticketNumber: z.string().trim().min(1),
        tenantId: nonEmptyIdSchema,
        category: z.string().trim().min(1),
        subject: z.string().trim().min(1),
        description: z.string().optional(),
        priority: z.string().trim().min(1),
        severity: z.string().trim().min(1),
        status: z.string().trim().min(1),
        assignedTo: z.string().nullable().optional(),
        escalatedTo: z.string().nullable().optional(),
        createdAt: isoDateOrDateTimeSchema,
        updatedAt: isoDateOrDateTimeSchema,
      })
      .passthrough(),
    organizationName: z.string().trim().min(1),
  })
  .passthrough();

export type PlatformSupportTicketListItemDto = z.infer<
  typeof platformSupportTicketListItemSchema
>;

export const platformPlanDtoSchema = subscriptionPlanSchema.extend({
  code: z.string().trim().min(1).optional(),
  monthlyPriceMinor: z.number().int().min(0).optional(),
  quarterlyPriceMinor: z.number().int().min(0).optional(),
  termlyPriceMinor: z.number().int().min(0).optional(),
  annualPriceMinor: z.number().int().min(0).optional(),
  trialDays: z.number().int().min(0).optional(),
  graceDays: z.number().int().min(0).optional(),
  isPublic: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export type PlatformPlanDto = z.infer<typeof platformPlanDtoSchema>;

export const platformSubscriptionListItemSchema = z
  .object({
    profile: z
      .object({
        tenantId: nonEmptyIdSchema,
        planId: nonEmptyIdSchema,
        billingCycle: z.string().trim().min(1),
        currency: z.string().trim().min(3).optional(),
        unitPriceMinor: z.number().optional(),
        autoRenew: z.boolean().optional(),
        updatedAt: isoDateOrDateTimeSchema.optional(),
      })
      .passthrough(),
    organizationName: z.string().trim().min(1),
    organizationSlug: z.string().trim().min(1),
    organizationLifecycleStatus: z.string().trim().min(1),
    effectiveStatus: z.string().trim().min(1).nullable(),
  })
  .passthrough();

export type PlatformSubscriptionListItemDto = z.infer<
  typeof platformSubscriptionListItemSchema
>;

export const platformUserSummarySchema = z
  .object({
    id: nonEmptyIdSchema,
    email: z.string().trim().min(1),
    displayName: z.string().trim().min(1),
    firstName: z.string().nullable().optional(),
    lastName: z.string().nullable().optional(),
    department: z.string().nullable().optional(),
    primaryRoleKey: z.string().trim().min(1),
    status: z.enum([
      "ACTIVE",
      "SUSPENDED",
      "PENDING_INVITE",
      "PENDING_VERIFICATION",
      "LOCKED",
      "DEACTIVATED",
    ]),
    mfaEnabled: z.boolean(),
    lastLoginAt: nullableIsoDateTimeSchema.optional(),
    suspendedAt: nullableIsoDateTimeSchema.optional(),
    createdAt: isoDateOrDateTimeSchema,
  })
  .passthrough();

export type PlatformUserSummaryDto = z.infer<typeof platformUserSummarySchema>;

export const platformSettingSchema = z
  .object({
    key: nonEmptyIdSchema,
    value: z.record(z.string(), z.unknown()),
    description: z.string().nullable().optional(),
    updatedBy: z.string().nullable().optional(),
    updatedAt: isoDateOrDateTimeSchema.optional(),
  })
  .passthrough();

export type PlatformSettingDto = z.infer<typeof platformSettingSchema>;

export const platformAuditExportReceiptSchema = z
  .object({
    id: nonEmptyIdSchema,
    exportedBy: z.string().trim().min(1),
    format: z.string().trim().min(1),
    filters: z.record(z.string(), z.unknown()).optional(),
    rowCount: z.number().int().min(0),
    sha256Digest: z.string().regex(/^[a-f0-9]{64}$/i),
    createdAt: isoDateOrDateTimeSchema,
  })
  .strip();

export type PlatformAuditExportReceiptDto = z.infer<
  typeof platformAuditExportReceiptSchema
>;

export const platformOversightStudentsTenantRowSchema = z
  .object({
    tenantId: nonEmptyIdSchema,
    organizationId: nonEmptyIdSchema,
    organizationName: z.string().trim().min(1),
    organizationCode: z.string().trim().min(1),
    lifecycleStatus: z.string().trim().min(1).optional(),
    studentsCount: z.number().int().min(0),
    admissionApplicationsCount: z.number().int().min(0),
    isReporting: z.boolean(),
  })
  .passthrough();

export const platformOversightStudentsAggregateSchema = z.object({
  zeroPii: z.literal(true),
  totals: z.object({
    totalStudents: z.number().int().min(0),
    totalAdmissions: z.number().int().min(0),
  }),
  perTenant: z.array(platformOversightStudentsTenantRowSchema),
});

export type PlatformOversightStudentsAggregateDto = z.infer<
  typeof platformOversightStudentsAggregateSchema
>;

export const platformOversightAcademicsTenantRowSchema = z
  .object({
    tenantId: nonEmptyIdSchema,
    organizationId: nonEmptyIdSchema,
    organizationName: z.string().trim().min(1),
    organizationCode: z.string().trim().min(1),
    academicSessionsCount: z.number().int().min(0),
    academicClassesCount: z.number().int().min(0),
    isReporting: z.boolean(),
  })
  .passthrough();

export const platformOversightAcademicsAggregateSchema = z.object({
  zeroPii: z.literal(true),
  totals: z.object({
    totalSessions: z.number().int().min(0),
    totalClasses: z.number().int().min(0),
  }),
  perTenant: z.array(platformOversightAcademicsTenantRowSchema),
});

export type PlatformOversightAcademicsAggregateDto = z.infer<
  typeof platformOversightAcademicsAggregateSchema
>;

export const platformOversightExaminationsTenantRowSchema = z
  .object({
    tenantId: nonEmptyIdSchema,
    organizationId: nonEmptyIdSchema,
    organizationName: z.string().trim().min(1),
    organizationCode: z.string().trim().min(1),
    assessmentsCount: z.number().int().min(0),
    isReporting: z.boolean(),
  })
  .passthrough();

export const platformOversightExaminationsAggregateSchema = z.object({
  zeroPii: z.literal(true),
  totals: z.object({
    totalAssessments: z.number().int().min(0),
  }),
  perTenant: z.array(platformOversightExaminationsTenantRowSchema),
});

export type PlatformOversightExaminationsAggregateDto = z.infer<
  typeof platformOversightExaminationsAggregateSchema
>;

/**
 * Strictly aligned with backend `generateInvoiceSchema` (`backend/src/modules/platform/platform.schemas.ts`).
 */
export const generateInvoiceInputSchema = z.object({
  tenantId: z.uuid("tenantId must be a valid UUID"),
  billingCycle: z.enum(["MONTHLY", "QUARTERLY", "TERMLY", "ANNUAL"]).optional(),
  periodStart: isoDateOrDateTimeSchema.optional(),
  periodEnd: isoDateOrDateTimeSchema.optional(),
  dueInDays: z.number().int().min(0).max(180).optional(),
  discountCode: z.string().trim().min(1).max(64).optional(),
  taxConfigId: z.uuid("taxConfigId must be a valid UUID").optional(),
  includeUsageCharges: z
    .array(
      z.object({
        description: z.string().trim().min(2).max(200),
        referenceKey: z.string().trim().max(120).optional(),
        quantity: z.number().int().positive().optional(),
        unitAmountMinor: z.number().int().positive(),
      })
    )
    .optional(),
  notes: z.string().trim().max(1000).optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export type GenerateInvoiceInput = z.infer<typeof generateInvoiceInputSchema>;

// ---------------------------------------------------------------------------
// Runtime Boundary Validators
// ---------------------------------------------------------------------------

function formatZodIssues(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_root";
    if (!out[key]) out[key] = [];
    out[key].push(issue.message);
  }
  return out;
}

export function validateRequestPayload<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  payload: unknown,
  context = "platform request payload"
): z.infer<TSchema> {
  const result = schema.safeParse(payload);
  if (!result.success) {
    throw new PlatformApiError(
      `Invalid ${context}. Please review the submitted fields.`,
      422,
      "VALIDATION_ERROR",
      formatZodIssues(result.error)
    );
  }
  return result.data;
}

export function validateApiResponse<TData>(
  dataSchema: z.ZodType<TData>,
  envelope: PlatformApiResponse<unknown>,
  operation = "Platform API response"
): PlatformApiResponse<TData> {
  const parsed = platformApiResponseSchema(dataSchema).safeParse(envelope);
  if (!parsed.success) {
    throw new PlatformApiError(
      `Unexpected ${operation} response shape received from backend.`,
      502,
      "INVALID_RESPONSE",
      formatZodIssues(parsed.error)
    );
  }
  return parsed.data as PlatformApiResponse<TData>;
}

export function validatePaginatedResponse<TItem>(
  itemSchema: z.ZodType<TItem>,
  envelope: PlatformPaginatedResponse<unknown>,
  operation = "Platform paginated API response"
): PlatformPaginatedResponse<TItem> {
  const parsed = platformPaginatedResponseSchema(itemSchema).safeParse(envelope);
  if (!parsed.success) {
    throw new PlatformApiError(
      `Unexpected ${operation} paginated payload received from backend.`,
      502,
      "INVALID_RESPONSE",
      formatZodIssues(parsed.error)
    );
  }
  return parsed.data as PlatformPaginatedResponse<TItem>;
}
