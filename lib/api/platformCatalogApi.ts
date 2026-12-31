/**
 * Phase SA-06: Plans, Add-Ons, Modules, Features, Tenant Entitlements &
 * FEATURE_OVERRIDE Dual-Approval API Service.
 *
 * Architectural guarantees:
 * - Uses the shared `platformApiClient` exclusively (no duplicate HTTP client).
 * - Keeps Phase 87W's strictly read-only `billingApi.ts` / `billingContracts.ts` intact.
 * - Never calls deprecated / `410 Gone` legacy RBAC entitlement bypass routes.
 * - All unsafe mutations (`POST`, `PUT`, `PATCH`, `DELETE`) enforce `retries: 0`,
 *   `retryOnAuthRefresh: false`, and double-submit `X-CSRF-Token` via `platformApiClient`.
 * - Strict Zod `.strict()` request validation & `.strip()` response schemas (drops
 *   unexpected credential or secret fields returned by backend APIs).
 */

import { z } from "zod";
import { platformApiClient, type PlatformRequestOptions } from "./platformApiClient";
import type { PlatformApiResponse } from "./contracts";
import {
  PLATFORM_ADDON_PRICING_MODELS,
  PLATFORM_APPROVAL_ACTIONS,
  PLATFORM_APPROVAL_EXECUTION_STATUSES,
  PLATFORM_APPROVAL_STATUSES,
  PLATFORM_BILLING_CYCLES,
  PLATFORM_FEATURE_STATUSES,
  PLATFORM_PLAN_STATUSES,
  PLATFORM_PRORATION_POLICIES,
  scrubMetadataForDisplay,
} from "@/lib/catalog/catalogManagement";

export const CATALOG_ENDPOINTS = {
  plans: "/plans",
  plansCompare: "/plans/compare",
  planById: (planId: string) => `/plans/${encodeURIComponent(planId)}`,
  planVersions: (planId: string) => `/plans/${encodeURIComponent(planId)}/versions`,
  planFeatures: (planId: string) => `/plans/${encodeURIComponent(planId)}/features`,
  addons: "/addons",
  addonById: (addonId: string) => `/addons/${encodeURIComponent(addonId)}`,
  modules: "/modules",
  moduleStatus: (moduleId: string) => `/modules/${encodeURIComponent(moduleId)}/status`,
  features: "/features",
  featuresSyncCanonical: "/features/sync-canonical",
  featureById: (featureId: string) => `/features/${encodeURIComponent(featureId)}`,
  tenantOverrides: (tenantId: string) =>
    `/tenants/${encodeURIComponent(tenantId)}/entitlements/overrides`,
  tenantOverrideById: (tenantId: string, overrideId: string) =>
    `/tenants/${encodeURIComponent(tenantId)}/entitlements/overrides/${encodeURIComponent(overrideId)}`,
  tenantEvaluate: (tenantId: string) =>
    `/tenants/${encodeURIComponent(tenantId)}/entitlements/evaluate`,
  entitlementsAudit: "/entitlements/audit",
  approvals: "/approvals",
  approvalById: (approvalId: string) => `/approvals/${encodeURIComponent(approvalId)}`,
  approvalDecide: (approvalId: string) =>
    `/approvals/${encodeURIComponent(approvalId)}/decide`,
  approvalRetryExecution: (approvalId: string) =>
    `/approvals/${encodeURIComponent(approvalId)}/retry-execution`,
} as const;

const uuidSchema = z.uuid("Expected a valid UUID.");
const isoDateTimeSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Expected valid ISO timestamp.");
const isoDateTimeNullableSchema = isoDateTimeSchema.nullable();
const currencyCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, "Currency must be a 3-letter ISO-4217 code.")
  .transform((v) => v.toUpperCase());

const safeRecordSchema = z
  .record(z.string(), z.unknown())
  .transform((rec) => scrubMetadataForDisplay(rec));

const hasNoControlChars = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return true;
};

const safeText = (max: number, min = 0) =>
  z
    .string()
    .trim()
    .refine(hasNoControlChars, "Control characters are not allowed.")
    .pipe(z.string().min(min).max(max));

const hasDuplicates = (items: readonly string[]): boolean => {
  const seen = new Set<string>();
  for (const item of items) {
    const norm = item.trim();
    if (seen.has(norm)) return true;
    seen.add(norm);
  }
  return false;
};

const nonNegSafeInt = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const posSafeInt = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

const planIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]+$/, "Plan ID must match lowercase [a-z0-9_]+.")
  .min(3)
  .max(80);

const existingPlanIdParamSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid plan identifier.")
  .min(2)
  .max(80);

const featureIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]+$/, "Feature ID must match lowercase [a-z0-9_]+.")
  .min(3)
  .max(80);

const safeMutationOptions = (
  options?: PlatformRequestOptions,
  idempotencyKey?: string
): PlatformRequestOptions => ({
  signal: options?.signal,
  timeoutMs: options?.timeoutMs,
  requestId: options?.requestId,
  correlationId: options?.correlationId,
  suppressForbiddenHandler: options?.suppressForbiddenHandler,
  headers: options?.headers,
  ...(idempotencyKey ? { idempotencyKey } : {}),
  retries: 0,
  retryOnAuthRefresh: false,
});

function parseEnvelopeData<T>(
  schema: z.ZodType<T>,
  response: PlatformApiResponse<unknown>,
  label: string
): PlatformApiResponse<T> {
  const parsed = schema.safeParse(response.data);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(
      `Invalid ${label} response: ${first?.path.join(".") || "root"} ${first?.message || "schema mismatch"}.`
    );
  }
  return { ...response, data: parsed.data };
}

// ─── Response Schemas (.strip() drops any unexpected secret/credential fields) ─

export const catalogPlanDtoSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    tier: z.string(),
    description: z.string().nullable(),
    status: z.enum(PLATFORM_PLAN_STATUSES),
    currentVersion: z.number().int(),
    currency: currencyCodeSchema,
    monthlyPriceMinor: z.number().int(),
    quarterlyPriceMinor: z.number().int(),
    termlyPriceMinor: z.number().int(),
    annualPriceMinor: z.number().int(),
    trialDays: z.number().int(),
    graceDays: z.number().int(),
    prorationPolicy: z.enum(PLATFORM_PRORATION_POLICIES),
    maxUsers: z.number().int().nullable(),
    maxStudents: z.number().int().nullable(),
    maxCampuses: z.number().int().nullable(),
    maxStorageGb: z.number().int().nullable(),
    usageLimits: z.record(z.string(), z.number()),
    includedModuleIds: z.array(z.string()),
    optionalAddOnModuleIds: z.array(z.string()),
    comparisonHighlights: safeRecordSchema,
    isPublic: z.boolean(),
    sortOrder: z.number().int(),
    createdBy: uuidSchema.nullable().optional(),
    updatedBy: uuidSchema.nullable().optional(),
    retiredAt: isoDateTimeNullableSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export type CatalogPlanDto = z.infer<typeof catalogPlanDtoSchema>;

export const catalogPlanCompareEntrySchema = z
  .object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    tier: z.string(),
    status: z.enum(PLATFORM_PLAN_STATUSES),
    currentVersion: z.number().int(),
    currency: currencyCodeSchema,
    monthlyPriceMinor: z.number().int(),
    quarterlyPriceMinor: z.number().int(),
    termlyPriceMinor: z.number().int(),
    annualPriceMinor: z.number().int(),
    trialDays: z.number().int(),
    graceDays: z.number().int(),
    prorationPolicy: z.enum(PLATFORM_PRORATION_POLICIES),
    limits: z
      .object({
        maxUsers: z.number().int().nullable(),
        maxStudents: z.number().int().nullable(),
        maxCampuses: z.number().int().nullable(),
        maxStorageGb: z.number().int().nullable(),
        usageLimits: z.record(z.string(), z.number()),
      })
      .strip(),
    includedModuleIds: z.array(z.string()),
    /** Note (TD-SA06-002): Backend currently populates `featureId` values here. */
    includedFeatureKeys: z.array(z.string()),
    optionalAddOnModuleIds: z.array(z.string()),
    comparisonHighlights: safeRecordSchema,
  })
  .strip();

export type CatalogPlanCompareEntry = z.infer<typeof catalogPlanCompareEntrySchema>;

export const catalogSetPlanFeaturesResultSchema = z
  .object({
    planId: z.string(),
    version: z.number().int(),
    mappedFeaturesCount: z.number().int().min(0),
    affectedTenants: z.array(z.string()),
  })
  .strip();

export type CatalogSetPlanFeaturesResult = z.infer<
  typeof catalogSetPlanFeaturesResultSchema
>;

export const catalogAddonDtoSchema = z
  .object({
    id: uuidSchema,
    code: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    pricingModel: z.enum(PLATFORM_ADDON_PRICING_MODELS),
    currency: currencyCodeSchema,
    unitPriceMinor: z.number().int(),
    billingCycle: z.enum(PLATFORM_BILLING_CYCLES),
    linkedModuleIds: z.array(z.string()),
    linkedFeatureKeys: z.array(z.string()),
    usageLimitDelta: z.record(z.string(), z.number()),
    eligiblePlanIds: z.array(z.string()),
    isActive: z.boolean(),
    createdBy: uuidSchema.nullable().optional(),
    updatedBy: uuidSchema.nullable().optional(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export type CatalogAddonDto = z.infer<typeof catalogAddonDtoSchema>;

export const catalogModuleDtoSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    category: z.string(),
    description: z.string().nullable(),
    isCore: z.boolean(),
    isActive: z.boolean(),
    dependsOnModuleIds: z.array(z.string()),
    metadata: safeRecordSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export type CatalogModuleDto = z.infer<typeof catalogModuleDtoSchema>;

export const catalogFeatureDtoSchema = z
  .object({
    id: z.string(),
    key: z.string(),
    name: z.string(),
    moduleId: z.string().nullable(),
    description: z.string().nullable(),
    status: z.enum(PLATFORM_FEATURE_STATUSES),
    requiresApprovalForOverride: z.boolean(),
    dependsOnFeatureKeys: z.array(z.string()),
    defaultUsageLimit: z.number().int().nullable(),
    effectiveFrom: isoDateTimeNullableSchema,
    createdBy: uuidSchema.nullable().optional(),
    updatedBy: uuidSchema.nullable().optional(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export type CatalogFeatureDto = z.infer<typeof catalogFeatureDtoSchema>;

export const canonicalCatalogSyncResultSchema = z
  .object({
    modulesSynced: z.number().int().min(0),
    modulesInserted: z.number().int().min(0),
    modulesSkippedExisting: z.number().int().min(0),
    featuresSynced: z.number().int().min(0),
    featuresInserted: z.number().int().min(0),
    featuresSkippedExisting: z.number().int().min(0),
    planMappingsEvaluated: z.number().int().min(0),
    planMappingsInserted: z.number().int().min(0),
    planMappingsSkippedExisting: z.number().int().min(0),
    activeCanonicalPlansCovered: z.array(z.string()),
    deprecatedPlanAliases: z.array(
      z
        .object({
          sourcePlanId: z.string(),
          targetPlanId: z.string(),
          note: z.string(),
        })
        .strip()
    ),
    unmappedCustomActivePlanIds: z.array(z.string()),
    planLimitMismatches: z.array(
      z
        .object({
          canonicalPlanId: z.string(),
          platformPlanId: z.string(),
          canonicalMaxCampuses: z.number().int(),
          dbMaxCampuses: z.number().int().nullable(),
        })
        .strip()
    ),
  })
  .strip();

export type CanonicalCatalogSyncResult = z.infer<
  typeof canonicalCatalogSyncResultSchema
>;

export const catalogApprovalItemSchema = z
  .object({
    id: uuidSchema,
    category: z.string(),
    status: z.enum(PLATFORM_APPROVAL_STATUSES),
    priority: z.string(),
    tenantId: uuidSchema.nullable(),
    resourceType: z.string(),
    resourceId: z.string(),
    title: z.string(),
    summary: z.string(),
    payload: safeRecordSchema,
    requiresDualApproval: z.boolean(),
    requiredApprovalsCount: z.number().int().min(1),
    approvalsCount: z.number().int().min(0),
    approvalPolicyVersion: z.string().nullable().optional(),
    requiredApproverRoles: z.array(z.string()).nullable().optional(),
    oversightSatisfied: z.boolean().optional().default(false),
    requestedBy: uuidSchema,
    assignedTo: uuidSchema.nullable(),
    delegatedTo: uuidSchema.nullable(),
    escalatedTo: uuidSchema.nullable(),
    slaDueAt: isoDateTimeSchema,
    expiresAt: isoDateTimeNullableSchema,
    resolvedAt: isoDateTimeNullableSchema,
    escalationLevel: z.number().int().min(0),
    executionStatus: z.enum(PLATFORM_APPROVAL_EXECUTION_STATUSES),
    executionAttempts: z.number().int().min(0),
    executedAt: isoDateTimeNullableSchema,
    executionOverrideId: uuidSchema.nullable(),
    executionLastErrorCode: z.string().nullable(),
    executionLastErrorMessage: z.string().nullable(),
    executionNextAttemptAt: isoDateTimeNullableSchema,
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export type CatalogApprovalItem = z.infer<typeof catalogApprovalItemSchema>;

export const catalogApprovalDecisionSchema = z
  .object({
    id: uuidSchema,
    approvalId: uuidSchema,
    actorId: uuidSchema,
    action: z.enum(PLATFORM_APPROVAL_ACTIONS),
    actorRoleKeys: z.array(z.string()).nullable().optional(),
    comment: z.string().nullable(),
    delegatedTo: uuidSchema.nullable(),
    escalatedTo: uuidSchema.nullable(),
    createdAt: isoDateTimeSchema,
  })
  .strip();

export type CatalogApprovalDecision = z.infer<typeof catalogApprovalDecisionSchema>;

export const catalogApprovalDetailResponseSchema = z
  .object({
    approval: catalogApprovalItemSchema,
    decisions: z.array(catalogApprovalDecisionSchema),
  })
  .strip();

export type CatalogApprovalDetailResponse = z.infer<
  typeof catalogApprovalDetailResponseSchema
>;

export const catalogUpsertOverrideResponseSchema = z
  .object({
    status: z.enum(["APPLIED", "PENDING_APPROVAL"]),
    overrideId: uuidSchema.nullable(),
    approval: catalogApprovalItemSchema.nullable(),
  })
  .strip();

export type CatalogUpsertOverrideResponse = z.infer<
  typeof catalogUpsertOverrideResponseSchema
>;

export const catalogDecideApprovalResponseSchema = z
  .object({
    approval: catalogApprovalItemSchema,
    decision: catalogApprovalDecisionSchema,
    idempotentReplay: z.boolean(),
    executionStatus: z.enum(PLATFORM_APPROVAL_EXECUTION_STATUSES),
    overrideId: uuidSchema.nullable(),
    executionError: z
      .object({
        code: z.string(),
        message: z.string(),
      })
      .strip()
      .optional(),
  })
  .strip();

export type CatalogDecideApprovalResponse = z.infer<
  typeof catalogDecideApprovalResponseSchema
>;

export const catalogRetryExecutionResponseSchema = z
  .object({
    approval: catalogApprovalItemSchema,
    executionStatus: z.enum(PLATFORM_APPROVAL_EXECUTION_STATUSES),
    overrideId: uuidSchema.nullable(),
    idempotentReplay: z.boolean(),
  })
  .strip();

export const catalogEvaluateEntitlementResponseSchema = z
  .object({
    tenantId: z.string(),
    planId: z.string().nullable(),
    subscriptionStatus: z.string(),
    allowed: z.boolean(),
    reasonCode: z.string(),
    explanation: z.string(),
    activeOverrides: z.array(
      z
        .object({
          targetType: z.enum(["MODULE", "FEATURE"]),
          targetKey: z.string(),
          effect: z.enum(["ALLOW", "DENY"]),
        })
        .strip()
    ),
  })
  .strip();

export type CatalogEvaluateEntitlementResponse = z.infer<
  typeof catalogEvaluateEntitlementResponseSchema
>;

export const catalogEntitlementAuditItemSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema.nullable(),
    action: z.string(),
    targetType: z.string(),
    targetKey: z.string(),
    previousValue: safeRecordSchema.nullable(),
    newValue: safeRecordSchema.nullable(),
    reason: z.string().nullable(),
    approvalId: uuidSchema.nullable(),
    actorId: uuidSchema.nullable(),
    effectiveFrom: isoDateTimeNullableSchema,
    effectiveUntil: isoDateTimeNullableSchema,
    createdAt: isoDateTimeSchema,
  })
  .strip();

export type CatalogEntitlementAuditItem = z.infer<
  typeof catalogEntitlementAuditItemSchema
>;

export const catalogPaginationMetaSchema = z
  .object({
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(200),
    totalPages: z.number().int().min(1),
    hasNextPage: z.boolean(),
    hasPreviousPage: z.boolean(),
  })
  .strip();

export const catalogEntitlementAuditResponseSchema = z
  .object({
    items: z.array(catalogEntitlementAuditItemSchema),
    meta: catalogPaginationMetaSchema,
  })
  .strip();

export type CatalogEntitlementAuditResponse = z.infer<
  typeof catalogEntitlementAuditResponseSchema
>;

// ─── Strict Request Schemas ──────────────────────────────────────────────────

export const createPlanRequestSchema = z
  .object({
    id: planIdSchema,
    code: safeText(64, 2),
    name: safeText(120, 2),
    tier: safeText(64, 2),
    description: safeText(1000).optional(),
    status: z.enum(PLATFORM_PLAN_STATUSES).default("DRAFT"),
    currency: currencyCodeSchema,
    monthlyPriceMinor: nonNegSafeInt,
    quarterlyPriceMinor: nonNegSafeInt.default(0),
    termlyPriceMinor: nonNegSafeInt.default(0),
    annualPriceMinor: nonNegSafeInt.default(0),
    trialDays: z.number().int().min(0).max(365).default(14),
    graceDays: z.number().int().min(0).max(90).default(7),
    prorationPolicy: z
      .enum(PLATFORM_PRORATION_POLICIES)
      .default("IMMEDIATE_PRORATED"),
    maxUsers: posSafeInt.nullable().optional(),
    maxStudents: posSafeInt.nullable().optional(),
    maxCampuses: posSafeInt.nullable().optional(),
    maxStorageGb: posSafeInt.nullable().optional(),
    usageLimits: z.record(safeText(80, 1), nonNegSafeInt).default({}),
    includedModuleIds: z.array(safeText(80, 2)).default([]),
    includedFeatureIds: z.array(safeText(80, 2)).default([]),
    optionalAddOnModuleIds: z.array(safeText(80, 2)).default([]),
    comparisonHighlights: z.record(z.string(), z.unknown()).default({}),
    isPublic: z.boolean().default(true),
    sortOrder: nonNegSafeInt.default(0),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (hasDuplicates(v.includedModuleIds)) {
      ctx.addIssue({
        code: "custom",
        path: ["includedModuleIds"],
        message: "Duplicate module IDs are not allowed.",
      });
    }
    if (hasDuplicates(v.includedFeatureIds)) {
      ctx.addIssue({
        code: "custom",
        path: ["includedFeatureIds"],
        message: "Duplicate feature IDs are not allowed.",
      });
    }
    if (hasDuplicates(v.optionalAddOnModuleIds)) {
      ctx.addIssue({
        code: "custom",
        path: ["optionalAddOnModuleIds"],
        message: "Duplicate add-on module IDs are not allowed.",
      });
    }
  });

export type CreatePlanRequest = z.input<typeof createPlanRequestSchema>;

export const updatePlanRequestSchema = z
  .object({
    name: safeText(120, 2).optional(),
    tier: safeText(64, 2).optional(),
    description: safeText(1000).nullable().optional(),
    status: z.enum(PLATFORM_PLAN_STATUSES).optional(),
    currency: currencyCodeSchema.optional(),
    monthlyPriceMinor: nonNegSafeInt.optional(),
    quarterlyPriceMinor: nonNegSafeInt.optional(),
    termlyPriceMinor: nonNegSafeInt.optional(),
    annualPriceMinor: nonNegSafeInt.optional(),
    trialDays: z.number().int().min(0).max(365).optional(),
    graceDays: z.number().int().min(0).max(90).optional(),
    prorationPolicy: z.enum(PLATFORM_PRORATION_POLICIES).optional(),
    maxUsers: posSafeInt.nullable().optional(),
    maxStudents: posSafeInt.nullable().optional(),
    maxCampuses: posSafeInt.nullable().optional(),
    maxStorageGb: posSafeInt.nullable().optional(),
    usageLimits: z.record(safeText(80, 1), nonNegSafeInt).optional(),
    includedModuleIds: z.array(safeText(80, 2)).optional(),
    includedFeatureIds: z.array(safeText(80, 2)).optional(),
    optionalAddOnModuleIds: z.array(safeText(80, 2)).optional(),
    comparisonHighlights: z.record(z.string(), z.unknown()).optional(),
    isPublic: z.boolean().optional(),
    sortOrder: nonNegSafeInt.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (Object.keys(v).length === 0) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: "At least one plan attribute must be changed.",
      });
    }
    if (v.includedModuleIds && hasDuplicates(v.includedModuleIds)) {
      ctx.addIssue({
        code: "custom",
        path: ["includedModuleIds"],
        message: "Duplicate module IDs are not allowed.",
      });
    }
    if (v.includedFeatureIds && hasDuplicates(v.includedFeatureIds)) {
      ctx.addIssue({
        code: "custom",
        path: ["includedFeatureIds"],
        message: "Duplicate feature IDs are not allowed.",
      });
    }
    if (v.optionalAddOnModuleIds && hasDuplicates(v.optionalAddOnModuleIds)) {
      ctx.addIssue({
        code: "custom",
        path: ["optionalAddOnModuleIds"],
        message: "Duplicate add-on module IDs are not allowed.",
      });
    }
  });

export type UpdatePlanRequest = z.input<typeof updatePlanRequestSchema>;

export const setPlanFeaturesRequestSchema = z
  .object({
    features: z.array(
      z
        .object({
          featureId: safeText(80, 2),
          isIncluded: z.boolean(),
          usageLimit: nonNegSafeInt.nullable().optional(),
        })
        .strict()
    ),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (hasDuplicates(v.features.map((f) => f.featureId))) {
      ctx.addIssue({
        code: "custom",
        path: ["features"],
        message: "Duplicate featureId entries are not allowed.",
      });
    }
  });

export type SetPlanFeaturesRequest = z.input<typeof setPlanFeaturesRequestSchema>;

export const createAddonRequestSchema = z
  .object({
    code: safeText(80, 2),
    name: safeText(160, 2),
    description: safeText(1000).optional(),
    pricingModel: z.enum(PLATFORM_ADDON_PRICING_MODELS).default("FLAT"),
    currency: currencyCodeSchema,
    unitPriceMinor: nonNegSafeInt,
    billingCycle: z.enum(PLATFORM_BILLING_CYCLES).default("MONTHLY"),
    linkedModuleIds: z.array(safeText(80, 2)).default([]),
    linkedFeatureKeys: z.array(safeText(120, 2)).default([]),
    usageLimitDelta: z.record(safeText(80, 1), nonNegSafeInt).default({}),
    eligiblePlanIds: z.array(safeText(80, 2)).default([]),
    isActive: z.boolean().default(true),
  })
  .strict();

export type CreateAddonRequest = z.input<typeof createAddonRequestSchema>;

export const updateAddonRequestSchema = z
  .object({
    name: safeText(160, 2).optional(),
    description: safeText(1000).optional(),
    pricingModel: z.enum(PLATFORM_ADDON_PRICING_MODELS).optional(),
    currency: currencyCodeSchema.optional(),
    unitPriceMinor: nonNegSafeInt.optional(),
    billingCycle: z.enum(PLATFORM_BILLING_CYCLES).optional(),
    linkedModuleIds: z.array(safeText(80, 2)).optional(),
    linkedFeatureKeys: z.array(safeText(120, 2)).optional(),
    usageLimitDelta: z.record(safeText(80, 1), nonNegSafeInt).optional(),
    eligiblePlanIds: z.array(safeText(80, 2)).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (Object.keys(v).length === 0) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: "At least one add-on field must be changed.",
      });
    }
  });

export type UpdateAddonRequest = z.input<typeof updateAddonRequestSchema>;

export const toggleModuleRequestSchema = z
  .object({
    isActive: z.boolean(),
    reason: safeText(500, 3).optional(),
  })
  .strict();

export const registerFeatureRequestSchema = z
  .object({
    id: featureIdSchema,
    key: safeText(120, 3),
    name: safeText(160, 2),
    moduleId: safeText(80, 2).optional(),
    description: safeText(1000).optional(),
    status: z.enum(PLATFORM_FEATURE_STATUSES).default("ACTIVE"),
    requiresApprovalForOverride: z.boolean().default(false),
    dependsOnFeatureKeys: z.array(safeText(120, 2)).default([]),
    defaultUsageLimit: posSafeInt.nullable().optional(),
    effectiveFrom: z.iso.datetime().nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (hasDuplicates(v.dependsOnFeatureKeys)) {
      ctx.addIssue({
        code: "custom",
        path: ["dependsOnFeatureKeys"],
        message: "Duplicate dependency keys are not allowed.",
      });
    }
    if (v.dependsOnFeatureKeys.includes(v.key)) {
      ctx.addIssue({
        code: "custom",
        path: ["dependsOnFeatureKeys"],
        message: "A feature cannot depend on itself.",
      });
    }
  });

export type RegisterFeatureRequest = z.input<typeof registerFeatureRequestSchema>;

export const updateFeatureRequestSchema = z
  .object({
    name: safeText(160, 2).optional(),
    moduleId: safeText(80, 2).nullable().optional(),
    description: safeText(1000).nullable().optional(),
    status: z.enum(PLATFORM_FEATURE_STATUSES).optional(),
    requiresApprovalForOverride: z.boolean().optional(),
    dependsOnFeatureKeys: z.array(safeText(120, 2)).optional(),
    defaultUsageLimit: posSafeInt.nullable().optional(),
    effectiveFrom: z.iso.datetime().nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (Object.keys(v).length === 0) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: "At least one feature field must be updated.",
      });
    }
    if (v.dependsOnFeatureKeys && hasDuplicates(v.dependsOnFeatureKeys)) {
      ctx.addIssue({
        code: "custom",
        path: ["dependsOnFeatureKeys"],
        message: "Duplicate dependency keys are not allowed.",
      });
    }
  });

export type UpdateFeatureRequest = z.input<typeof updateFeatureRequestSchema>;

export const upsertTenantOverrideRequestSchema = z
  .object({
    targetType: z.enum(["MODULE", "FEATURE"]),
    targetKey: safeText(120, 2),
    effect: z.enum(["ALLOW", "DENY"]),
    reason: safeText(500, 3),
    startsAt: z.iso.datetime().optional(),
    expiresAt: z.iso.datetime().nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.expiresAt) {
      const expiresMs = Date.parse(v.expiresAt);
      if (expiresMs <= Date.now()) {
        ctx.addIssue({
          code: "custom",
          path: ["expiresAt"],
          message: "Expiry must be in the future.",
        });
      }
      const startsMs = v.startsAt ? Date.parse(v.startsAt) : Date.now();
      if (expiresMs <= startsMs) {
        ctx.addIssue({
          code: "custom",
          path: ["expiresAt"],
          message: "Expiry must be later than start time.",
        });
      }
    }
  });

export type UpsertTenantOverrideRequest = z.input<
  typeof upsertTenantOverrideRequestSchema
>;

export const revokeTenantOverrideRequestSchema = z
  .object({
    reason: safeText(500, 3),
  })
  .strict();

export const evaluateEntitlementRequestSchema = z
  .object({
    moduleId: safeText(80, 2).optional(),
    featureId: safeText(80, 2).optional(),
    featureKey: safeText(120, 2).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.moduleId && !v.featureId && !v.featureKey) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: "Supply a moduleId, featureId, or featureKey to evaluate.",
      });
    }
  });

export type EvaluateEntitlementRequest = z.input<
  typeof evaluateEntitlementRequestSchema
>;

export const decideApprovalRequestSchema = z
  .object({
    action: z.enum(PLATFORM_APPROVAL_ACTIONS),
    comment: safeText(1000, 3),
    delegatedTo: uuidSchema.optional(),
    escalatedTo: uuidSchema.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.action === "DELEGATE" && !v.delegatedTo) {
      ctx.addIssue({
        code: "custom",
        path: ["delegatedTo"],
        message: "Target operator UUID is required for delegation.",
      });
    }
    if (v.action === "ESCALATE" && !v.escalatedTo) {
      ctx.addIssue({
        code: "custom",
        path: ["escalatedTo"],
        message: "Oversight operator UUID is required for escalation.",
      });
    }
    if (v.action !== "DELEGATE" && v.delegatedTo !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["delegatedTo"],
        message: "delegatedTo is only allowed on DELEGATE.",
      });
    }
    if (v.action !== "ESCALATE" && v.escalatedTo !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["escalatedTo"],
        message: "escalatedTo is only allowed on ESCALATE.",
      });
    }
  });

export type DecideApprovalRequest = z.input<typeof decideApprovalRequestSchema>;

// ─── API Client Methods ──────────────────────────────────────────────────────

export const platformCatalogApi = {
  // ── Reads ──────────────────────────────────────────────────────────────────
  async listModules(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: CatalogModuleDto[] }>> {
    const response = await platformApiClient.get<unknown>(CATALOG_ENDPOINTS.modules, options);
    return parseEnvelopeData(
      z.object({ items: z.array(catalogModuleDtoSchema) }).strip(),
      response,
      "platformCatalogApi.listModules"
    );
  },

  async listFeatures(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: CatalogFeatureDto[] }>> {
    const response = await platformApiClient.get<unknown>(CATALOG_ENDPOINTS.features, options);
    return parseEnvelopeData(
      z.object({ items: z.array(catalogFeatureDtoSchema) }).strip(),
      response,
      "platformCatalogApi.listFeatures"
    );
  },

  async listPlansCompare(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ plans: CatalogPlanCompareEntry[] }>> {
    const response = await platformApiClient.get<unknown>(CATALOG_ENDPOINTS.plansCompare, options);
    return parseEnvelopeData(
      z.object({ plans: z.array(catalogPlanCompareEntrySchema) }).strip(),
      response,
      "platformCatalogApi.listPlansCompare"
    );
  },

  async listAddons(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: CatalogAddonDto[] }>> {
    const response = await platformApiClient.get<unknown>(CATALOG_ENDPOINTS.addons, options);
    return parseEnvelopeData(
      z.object({ items: z.array(catalogAddonDtoSchema) }).strip(),
      response,
      "platformCatalogApi.listAddons"
    );
  },

  async listEntitlementAudit(
    query: { page?: number; limit?: number; tenantId?: string } = {},
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogEntitlementAuditResponse>> {
    const params: Record<string, string | number> = {
      page: Math.max(1, query.page ?? 1),
      limit: Math.min(200, Math.max(1, query.limit ?? 25)),
    };
    if (query.tenantId?.trim()) {
      params.tenantId = uuidSchema.parse(query.tenantId.trim()).toLowerCase();
    }
    const response = await platformApiClient.get<unknown>(
      CATALOG_ENDPOINTS.entitlementsAudit,
      { ...options, params: { ...params, ...options?.params } }
    );
    return parseEnvelopeData(
      catalogEntitlementAuditResponseSchema,
      response,
      "platformCatalogApi.listEntitlementAudit"
    );
  },

  /**
   * GET /api/platform/v1/approvals
   * Note (TD-SA06-004): Backend rejects `category` and `search` query params (422)
   * and omits total count `meta`. Callers must filter client-side honestly.
   */
  async listApprovals(
    query: { page?: number; limit?: number; status?: string; tenantId?: string } = {},
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: CatalogApprovalItem[] }>> {
    const params: Record<string, string | number> = {
      page: Math.max(1, query.page ?? 1),
      limit: Math.min(200, Math.max(1, query.limit ?? 50)),
    };
    if (query.status && query.status !== "all") {
      params.status = z.enum(PLATFORM_APPROVAL_STATUSES).parse(query.status);
    }
    if (query.tenantId?.trim()) {
      params.tenantId = uuidSchema.parse(query.tenantId.trim()).toLowerCase();
    }
    const response = await platformApiClient.get<unknown>(
      CATALOG_ENDPOINTS.approvals,
      { ...options, params: { ...params, ...options?.params } }
    );
    return parseEnvelopeData(
      z.object({ items: z.array(catalogApprovalItemSchema) }).strip(),
      response,
      "platformCatalogApi.listApprovals"
    );
  },

  async getApprovalDetail(
    approvalId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogApprovalDetailResponse>> {
    const validId = uuidSchema.parse(approvalId.trim()).toLowerCase();
    const response = await platformApiClient.get<unknown>(
      CATALOG_ENDPOINTS.approvalById(validId),
      options
    );
    return parseEnvelopeData(
      catalogApprovalDetailResponseSchema,
      response,
      "platformCatalogApi.getApprovalDetail"
    );
  },

  /**
   * POST /api/platform/v1/tenants/:tenantId/entitlements/evaluate
   * Read-only single-target evaluation executed over POST (requires X-CSRF-Token).
   */
  async evaluateTenantEntitlement(
    tenantId: string,
    payload: EvaluateEntitlementRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogEvaluateEntitlementResponse>> {
    const validTenantId = uuidSchema.parse(tenantId.trim()).toLowerCase();
    const validBody = evaluateEntitlementRequestSchema.parse(payload);
    const response = await platformApiClient.post<unknown>(
      CATALOG_ENDPOINTS.tenantEvaluate(validTenantId),
      validBody,
      safeMutationOptions(options)
    );
    return parseEnvelopeData(
      catalogEvaluateEntitlementResponseSchema,
      response,
      "platformCatalogApi.evaluateTenantEntitlement"
    );
  },

  // ── Plans & Add-Ons Mutations ──────────────────────────────────────────────
  async createPlan(
    payload: CreatePlanRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogPlanDto>> {
    const validBody = createPlanRequestSchema.parse(payload);
    const response = await platformApiClient.post<unknown>(
      CATALOG_ENDPOINTS.plans,
      validBody,
      safeMutationOptions(options)
    );
    return parseEnvelopeData(
      catalogPlanDtoSchema,
      response,
      "platformCatalogApi.createPlan"
    );
  },

  async updatePlan(
    planId: string,
    payload: UpdatePlanRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogPlanDto>> {
    const validPlanId = existingPlanIdParamSchema.parse(planId);
    const validBody = updatePlanRequestSchema.parse(payload);
    const response = await platformApiClient.patch<unknown>(
      CATALOG_ENDPOINTS.planById(validPlanId),
      validBody,
      safeMutationOptions(options)
    );
    return parseEnvelopeData(
      catalogPlanDtoSchema,
      response,
      "platformCatalogApi.updatePlan"
    );
  },

  async setPlanFeatures(
    planId: string,
    payload: SetPlanFeaturesRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogSetPlanFeaturesResult>> {
    const validPlanId = existingPlanIdParamSchema.parse(planId);
    const validBody = setPlanFeaturesRequestSchema.parse(payload);
    const response = await platformApiClient.put<unknown>(
      CATALOG_ENDPOINTS.planFeatures(validPlanId),
      validBody,
      safeMutationOptions(options)
    );
    return parseEnvelopeData(
      catalogSetPlanFeaturesResultSchema,
      response,
      "platformCatalogApi.setPlanFeatures"
    );
  },

  async createAddon(
    payload: CreateAddonRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogAddonDto>> {
    const validBody = createAddonRequestSchema.parse(payload);
    const response = await platformApiClient.post<unknown>(
      CATALOG_ENDPOINTS.addons,
      validBody,
      safeMutationOptions(options)
    );
    return parseEnvelopeData(
      catalogAddonDtoSchema,
      response,
      "platformCatalogApi.createAddon"
    );
  },

  async updateAddon(
    addonId: string,
    payload: UpdateAddonRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogAddonDto>> {
    const validId = uuidSchema.parse(addonId.trim()).toLowerCase();
    const validBody = updateAddonRequestSchema.parse(payload);
    const response = await platformApiClient.patch<unknown>(
      CATALOG_ENDPOINTS.addonById(validId),
      validBody,
      safeMutationOptions(options)
    );
    return parseEnvelopeData(
      catalogAddonDtoSchema,
      response,
      "platformCatalogApi.updateAddon"
    );
  },

  // ── Modules & Features Mutations ───────────────────────────────────────────
  async syncCanonicalCatalog(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CanonicalCatalogSyncResult>> {
    const response = await platformApiClient.post<unknown>(
      CATALOG_ENDPOINTS.featuresSyncCanonical,
      {},
      safeMutationOptions(options)
    );
    return parseEnvelopeData(
      canonicalCatalogSyncResultSchema,
      response,
      "platformCatalogApi.syncCanonicalCatalog"
    );
  },

  async toggleModuleStatus(
    moduleId: string,
    payload: { isActive: boolean; reason?: string },
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogModuleDto>> {
    const validModuleId = safeText(80, 2).parse(moduleId);
    const validBody = toggleModuleRequestSchema.parse(payload);
    const response = await platformApiClient.patch<unknown>(
      CATALOG_ENDPOINTS.moduleStatus(validModuleId),
      validBody,
      safeMutationOptions(options)
    );
    return parseEnvelopeData(
      catalogModuleDtoSchema,
      response,
      "platformCatalogApi.toggleModuleStatus"
    );
  },

  async registerFeature(
    payload: RegisterFeatureRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogFeatureDto>> {
    const validBody = registerFeatureRequestSchema.parse(payload);
    const response = await platformApiClient.post<unknown>(
      CATALOG_ENDPOINTS.features,
      validBody,
      safeMutationOptions(options)
    );
    return parseEnvelopeData(
      catalogFeatureDtoSchema,
      response,
      "platformCatalogApi.registerFeature"
    );
  },

  async updateFeature(
    featureId: string,
    payload: UpdateFeatureRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogFeatureDto>> {
    const validFeatureId = safeText(80, 2).parse(featureId);
    const validBody = updateFeatureRequestSchema.parse(payload);
    const response = await platformApiClient.patch<unknown>(
      CATALOG_ENDPOINTS.featureById(validFeatureId),
      validBody,
      safeMutationOptions(options)
    );
    return parseEnvelopeData(
      catalogFeatureDtoSchema,
      response,
      "platformCatalogApi.updateFeature"
    );
  },

  // ── Tenant Entitlement Overrides & Dual Approval ───────────────────────────
  async upsertTenantOverride(
    tenantId: string,
    payload: UpsertTenantOverrideRequest,
    options?: { idempotencyKey?: string; signal?: AbortSignal }
  ): Promise<{
    response: PlatformApiResponse<CatalogUpsertOverrideResponse>;
    httpStatus: number;
    idempotencyReplayed: boolean;
  }> {
    const validTenantId = uuidSchema.parse(tenantId.trim()).toLowerCase();
    const validBody = upsertTenantOverrideRequestSchema.parse(payload);
    const { response, meta } = await platformApiClient.postWithMeta<unknown>(
      CATALOG_ENDPOINTS.tenantOverrides(validTenantId),
      validBody,
      safeMutationOptions(
        { signal: options?.signal, suppressForbiddenHandler: true },
        options?.idempotencyKey
      )
    );
    return {
      response: parseEnvelopeData(
        catalogUpsertOverrideResponseSchema,
        response,
        "platformCatalogApi.upsertTenantOverride"
      ),
      httpStatus: meta.status,
      idempotencyReplayed: meta.idempotencyReplayed,
    };
  },

  async revokeTenantOverride(
    tenantId: string,
    overrideId: string,
    reason: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ revoked: boolean }>> {
    const validTenantId = uuidSchema.parse(tenantId.trim()).toLowerCase();
    const validOverrideId = uuidSchema.parse(overrideId.trim()).toLowerCase();
    const validBody = revokeTenantOverrideRequestSchema.parse({ reason });
    const response = await platformApiClient.deleteWithBody<unknown>(
      CATALOG_ENDPOINTS.tenantOverrideById(validTenantId, validOverrideId),
      validBody,
      safeMutationOptions({ ...options, suppressForbiddenHandler: true })
    );
    return parseEnvelopeData(
      z.object({ revoked: z.boolean() }).strip(),
      response,
      "platformCatalogApi.revokeTenantOverride"
    );
  },

  async decideApproval(
    approvalId: string,
    payload: DecideApprovalRequest,
    options?: { idempotencyKey?: string; signal?: AbortSignal }
  ): Promise<{
    response: PlatformApiResponse<CatalogDecideApprovalResponse>;
    httpStatus: number;
    idempotencyReplayed: boolean;
  }> {
    const validId = uuidSchema.parse(approvalId.trim()).toLowerCase();
    const validBody = decideApprovalRequestSchema.parse(payload);
    const { response, meta } = await platformApiClient.postWithMeta<unknown>(
      CATALOG_ENDPOINTS.approvalDecide(validId),
      validBody,
      safeMutationOptions(
        { signal: options?.signal, suppressForbiddenHandler: true },
        options?.idempotencyKey
      )
    );
    return {
      response: parseEnvelopeData(
        catalogDecideApprovalResponseSchema,
        response,
        "platformCatalogApi.decideApproval"
      ),
      httpStatus: meta.status,
      idempotencyReplayed: meta.idempotencyReplayed,
    };
  },

  async retryApprovalExecution(
    approvalId: string,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<z.infer<typeof catalogRetryExecutionResponseSchema>>
  > {
    const validId = uuidSchema.parse(approvalId.trim()).toLowerCase();
    const response = await platformApiClient.post<unknown>(
      CATALOG_ENDPOINTS.approvalRetryExecution(validId),
      {},
      safeMutationOptions({ ...options, suppressForbiddenHandler: true })
    );
    return parseEnvelopeData(
      catalogRetryExecutionResponseSchema,
      response,
      "platformCatalogApi.retryApprovalExecution"
    );
  },
} as const;
