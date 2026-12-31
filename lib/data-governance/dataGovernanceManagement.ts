/**
 * Phase SA-12: Pure domain helpers, strict `.strip()` Zod schemas, Zero-PII
 * projection, and privacy/secret guards for the Super Admin Data Governance
 * workspace (`/data-governance`).
 *
 * SECURITY & HONESTY BOUNDARIES:
 * - Mirrors exact backend `/api/platform/v1/privacy/*` and `/oversight/*`
 *   runtime contracts using `.strip()` (never `.passthrough()`).
 * - Strips internal creator/actor UUIDs where unnecessary and sanitizes all
 *   JSONB/free-text fields using SA-10 `sanitizeAuditMetadata`, `sanitizeAuditText`,
 *   and `redactInlineSensitiveText`.
 * - Reuses SA-11 `findSensitiveSettingViolation()` to block secrets/URIs inside
 *   `jurisdiction.configJson`.
 * - Explicitly omits `containmentActions` from escalation updates because the
 *   backend silently drops it (`TD-SA12-002`).
 * - Software status indicators NEVER constitute legal certification.
 */

import { z } from "zod";
import {
  redactInlineSensitiveText,
  sanitizeAuditMetadata,
  sanitizeAuditText,
} from "@/lib/audit/auditManagement";
import { findSensitiveSettingViolation } from "@/lib/platform-config/settingsManagement";

// ─── Canonical Permissions (Verified in lib/iam/canonicalCatalog.ts) ─────────

export const DATA_GOVERNANCE_PERMISSIONS = {
  view: "privacy.platform.view",
  manage: "privacy.platform.manage",
  complianceReview: "privacy.platform.compliance.review",
  incidentsManage: "privacy.platform.incidents.manage",
  organizationsRead: "organizations.read",
  oversightStudentsRead: "oversight.students.read",
  oversightAcademicsRead: "oversight.academics.read",
  governanceExamsRead: "governance.examinations.read",
  auditRead: "audit.logs.read",
  supportAccessUse: "support.tenant_access.use",
} as const;

export const PRIVACY_NON_CERTIFYING_DISCLAIMER =
  "These configurable privacy, security, and governance tools assist institutional administration and documentation. Software configuration or status indicators do not constitute automated legal certification (GDPR, NDPA/NDPR, FERPA, POPIA) or formal legal advice.";

// ─── Exact Backend Enums ─────────────────────────────────────────────────────

export const PRIVACY_FRAMEWORK_TYPES = [
  "NDPA_NG",
  "GDPR_EU",
  "UK_GDPR",
  "FERPA_US",
  "KENYA_DPA",
  "SOUTH_AFRICA_POPIA",
  "CUSTOM",
] as const;

export type PrivacyFrameworkType = (typeof PRIVACY_FRAMEWORK_TYPES)[number];

export const PRIVACY_RULE_NATURES = [
  "LEGAL_REQUIREMENT",
  "INSTITUTIONAL_POLICY",
  "OPERATIONAL_PROCEDURE",
  "OPTIONAL_PREFERENCE",
] as const;

export type PrivacyRuleNature = (typeof PRIVACY_RULE_NATURES)[number];

export const DATA_PROCESSOR_TYPES = [
  "PAYMENT_PROCESSOR",
  "EMAIL_PROVIDER",
  "SMS_PROVIDER",
  "CLOUD_STORAGE",
  "VIDEO_CONFERENCING",
  "EDTECH_LMS",
  "ANALYTICS",
  "IDENTITY_VERIFICATION",
  "OTHER",
] as const;

export type DataProcessorType = (typeof DATA_PROCESSOR_TYPES)[number];

export const DATA_PROCESSOR_STATUSES = [
  "PENDING_REVIEW",
  "APPROVED",
  "RESTRICTED",
  "SUSPENDED",
  "TERMINATED",
] as const;

export type DataProcessorStatus = (typeof DATA_PROCESSOR_STATUSES)[number];

export const PRIVACY_INCIDENT_SEVERITIES = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "CRITICAL",
] as const;

export type PrivacyIncidentSeverity = (typeof PRIVACY_INCIDENT_SEVERITIES)[number];

export const PRIVACY_INCIDENT_STATUSES = [
  "REPORTED",
  "TRIAGED",
  "ASSIGNED",
  "INVESTIGATING",
  "CONTAINED",
  "ASSESSED",
  "ESCALATED",
  "NOTIFICATION_APPROVED",
  "REMEDIATED",
  "CLOSED",
  "LESSONS_LEARNED",
] as const;

export type PrivacyIncidentStatus = (typeof PRIVACY_INCIDENT_STATUSES)[number];

export const COMPLIANCE_REVIEW_STATUSES = [
  "COMPLETED",
  "NEEDS_ATTENTION",
  "FOLLOW_UP_SCHEDULED",
] as const;

export const ACTION_ITEM_PRIORITIES = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "CRITICAL",
] as const;

export const ACTION_ITEM_STATUSES = [
  "OPEN",
  "IN_PROGRESS",
  "RESOLVED",
] as const;

/**
 * Mirrors backend `INCIDENT_ALLOWED_TRANSITIONS` (`privacy.rules.ts:461-489`).
 * Enforced client-side as safe guidance because `updateEscalation()` does not
 * enforce transitions server-side (`TD-SA12-002`).
 */
export const PRIVACY_ESCALATION_ALLOWED_TRANSITIONS: Readonly<
  Record<PrivacyIncidentStatus, readonly PrivacyIncidentStatus[]>
> = {
  REPORTED: ["TRIAGED", "ASSIGNED", "INVESTIGATING", "CONTAINED", "CLOSED"],
  TRIAGED: [
    "ASSIGNED",
    "INVESTIGATING",
    "CONTAINED",
    "ASSESSED",
    "ESCALATED",
    "CLOSED",
  ],
  ASSIGNED: [
    "INVESTIGATING",
    "CONTAINED",
    "ASSESSED",
    "ESCALATED",
    "REMEDIATED",
    "CLOSED",
  ],
  INVESTIGATING: [
    "CONTAINED",
    "ASSESSED",
    "ESCALATED",
    "NOTIFICATION_APPROVED",
    "REMEDIATED",
    "CLOSED",
  ],
  CONTAINED: [
    "ASSESSED",
    "ESCALATED",
    "NOTIFICATION_APPROVED",
    "REMEDIATED",
    "CLOSED",
  ],
  ASSESSED: ["ESCALATED", "NOTIFICATION_APPROVED", "REMEDIATED", "CLOSED"],
  ESCALATED: [
    "INVESTIGATING",
    "CONTAINED",
    "ASSESSED",
    "NOTIFICATION_APPROVED",
    "REMEDIATED",
    "CLOSED",
  ],
  NOTIFICATION_APPROVED: ["REMEDIATED", "CLOSED"],
  REMEDIATED: ["CLOSED", "LESSONS_LEARNED"],
  CLOSED: ["LESSONS_LEARNED"],
  LESSONS_LEARNED: [],
};

export function getAllowedPrivacyEscalationNextStatuses(
  current: PrivacyIncidentStatus
): readonly PrivacyIncidentStatus[] {
  return PRIVACY_ESCALATION_ALLOWED_TRANSITIONS[current] ?? [];
}

// ─── Shared Validation Helpers ───────────────────────────────────────────────

const uuidSchema = z.uuid("Must be a valid UUID.");
const isoDateTimeSchema = z.string().refine(
  (v) => !Number.isNaN(Date.parse(v)),
  "Expected valid ISO-8601 timestamp."
);

function hasDisallowedSingleLineControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function hasDisallowedMultilineControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      (code <= 0x1f && code !== 0x0a && code !== 0x0d && code !== 0x09) ||
      code === 0x7f
    ) {
      return true;
    }
  }
  return false;
}

export function validateJurisdictionConfigJson(rawText: string):
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; error: string } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: true, value: {} };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: "configJson must be valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "configJson must be a JSON object." };
  }
  const secretHit = findSensitiveSettingViolation(parsed, "configJson");
  if (secretHit) {
    return { ok: false, error: secretHit };
  }
  return { ok: true, value: parsed as Record<string, unknown> };
}

export function parseCsvTokenList(
  raw: string,
  maxItems = 30,
  maxLen = 120
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const clean = part.trim().slice(0, maxLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

// ─── Strict `.strip()` DTO Schemas ──────────────────────────────────────────

export const privacyPaginationMetaSchema = z
  .object({
    page: z.number().int().min(1),
    limit: z.number().int().min(1),
    total: z.number().int().min(0),
    totalPages: z.number().int().min(0),
    hasNextPage: z.boolean().optional(),
    hasPrevPage: z.boolean().optional(),
    hasPreviousPage: z.boolean().optional(),
  })
  .strip()
  .transform((m) => ({
    page: m.page,
    limit: m.limit,
    total: m.total,
    totalPages: m.totalPages,
    hasNextPage: m.hasNextPage ?? m.page < m.totalPages,
    hasPrevPage: m.hasPrevPage ?? m.hasPreviousPage ?? m.page > 1,
  }));

export type PrivacyPaginationMeta = z.infer<typeof privacyPaginationMetaSchema>;

export const privacyJurisdictionDtoSchema = z
  .object({
    id: uuidSchema,
    code: z.string(),
    name: z.string(),
    frameworkType: z.enum(PRIVACY_FRAMEWORK_TYPES),
    countryCodes: z.array(z.string()).default([]),
    regionLabel: z.string(),
    dsarResponseDays: z.number().int().min(1).max(365),
    breachNotificationHours: z.number().int().min(1).max(720),
    minorConsentAgeThreshold: z.number().int().min(10).max(21),
    defaultRetentionDays: z.number().int().min(1).max(36500),
    requiresDpiaForSensitiveData: z.boolean(),
    requiresGuardianAuthorityCheck: z.boolean(),
    ruleNature: z.enum(PRIVACY_RULE_NATURES),
    guidanceSummary: z.string().default(""),
    legalDisclaimer: z.string().default(""),
    configJson: z.record(z.string(), z.unknown()).default({}),
    isSystemDefault: z.boolean().default(false),
    isActive: z.boolean().default(true),
    version: z.number().int().optional(),
    updatedAt: isoDateTimeSchema.optional(),
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    code: sanitizeAuditText(row.code, 48),
    name: redactInlineSensitiveText(sanitizeAuditText(row.name, 160)),
    frameworkType: row.frameworkType,
    countryCodes: row.countryCodes
      .slice(0, 50)
      .map((c) => sanitizeAuditText(c, 8).toUpperCase()),
    regionLabel: sanitizeAuditText(row.regionLabel, 120),
    dsarResponseDays: row.dsarResponseDays,
    breachNotificationHours: row.breachNotificationHours,
    minorConsentAgeThreshold: row.minorConsentAgeThreshold,
    defaultRetentionDays: row.defaultRetentionDays,
    requiresDpiaForSensitiveData: row.requiresDpiaForSensitiveData,
    requiresGuardianAuthorityCheck: row.requiresGuardianAuthorityCheck,
    ruleNature: row.ruleNature,
    guidanceSummary: redactInlineSensitiveText(
      sanitizeAuditText(row.guidanceSummary, 3000)
    ),
    legalDisclaimer: sanitizeAuditText(row.legalDisclaimer, 1500),
    configEntries: sanitizeAuditMetadata(row.configJson, 20).entries,
    isSystemDefault: row.isSystemDefault,
    isActive: row.isActive,
    version: row.version ?? 1,
    updatedAt: row.updatedAt ?? null,
  }));

export type PrivacyJurisdictionDto = z.infer<
  typeof privacyJurisdictionDtoSchema
>;

export const policyTemplateDtoSchema = z
  .object({
    id: uuidSchema,
    code: z.string(),
    title: z.string(),
    jurisdictionCode: z.string(),
    ruleNature: z.enum(PRIVACY_RULE_NATURES),
    applicableSchoolTypes: z.array(z.string()).default(["ALL"]),
    versionNumber: z.number().int().min(1),
    summary: z.string().default(""),
    contentMarkdown: z.string(),
    isActive: z.boolean().default(true),
    version: z.number().int().optional(),
    updatedAt: isoDateTimeSchema.optional(),
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    code: sanitizeAuditText(row.code, 64),
    title: redactInlineSensitiveText(sanitizeAuditText(row.title, 200)),
    jurisdictionCode: sanitizeAuditText(row.jurisdictionCode, 48),
    ruleNature: row.ruleNature,
    applicableSchoolTypes: row.applicableSchoolTypes
      .slice(0, 20)
      .map((s) => sanitizeAuditText(s, 48)),
    versionNumber: row.versionNumber,
    summary: redactInlineSensitiveText(sanitizeAuditText(row.summary, 2000)),
    contentPlainText: redactInlineSensitiveText(row.contentMarkdown.slice(0, 50_000)),
    isActive: row.isActive,
    updatedAt: row.updatedAt ?? null,
  }));

export type PolicyTemplateDto = z.infer<typeof policyTemplateDtoSchema>;

export const platformProcessorDtoSchema = z
  .object({
    id: uuidSchema,
    code: z.string(),
    name: z.string(),
    processorType: z.enum(DATA_PROCESSOR_TYPES),
    serviceDescription: z.string(),
    processingLocation: z.string(),
    countryCode: z.string().nullable().optional(),
    dataCategoriesShared: z.array(z.string()).default([]),
    dpaReference: z.string().nullable().optional(),
    securityCertifications: z.array(z.string()).default([]),
    status: z.enum(DATA_PROCESSOR_STATUSES),
    isPlatformDefault: z.boolean().default(true),
    isActive: z.boolean().default(true),
    reviewDate: isoDateTimeSchema.nullable().optional(),
    version: z.number().int().optional(),
    updatedAt: isoDateTimeSchema.optional(),
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    code: sanitizeAuditText(row.code, 64),
    name: redactInlineSensitiveText(sanitizeAuditText(row.name, 180)),
    processorType: row.processorType,
    serviceDescription: redactInlineSensitiveText(
      sanitizeAuditText(row.serviceDescription, 3000)
    ),
    processingLocation: sanitizeAuditText(row.processingLocation, 160),
    countryCode: row.countryCode ? sanitizeAuditText(row.countryCode, 8).toUpperCase() : null,
    dataCategoriesShared: row.dataCategoriesShared
      .slice(0, 30)
      .map((c) => sanitizeAuditText(c, 120)),
    dpaReference: row.dpaReference
      ? redactInlineSensitiveText(sanitizeAuditText(row.dpaReference, 160))
      : null,
    securityCertifications: row.securityCertifications
      .slice(0, 20)
      .map((s) => sanitizeAuditText(s, 80)),
    status: row.status,
    isPlatformDefault: row.isPlatformDefault,
    isActive: row.isActive,
    reviewDate: row.reviewDate ?? null,
    version: row.version ?? 1,
    updatedAt: row.updatedAt ?? null,
  }));

export type PlatformProcessorDto = z.infer<typeof platformProcessorDtoSchema>;

export const tenantPostureSummaryDtoSchema = z
  .object({
    tenantId: uuidSchema,
    organizationName: z.string(),
    primaryJurisdictionCode: z.string(),
    activeFrameworkType: z.enum(PRIVACY_FRAMEWORK_TYPES),
    publishedPoliciesCount: z.number().int().min(0),
    openDsarCount: z.number().int().min(0),
    overdueDsarCount: z.number().int().min(0),
    openIncidentsCount: z.number().int().min(0),
    latestComplianceReviewScore: z.number().int().min(0).max(100).nullable(),
    latestComplianceReviewedAt: isoDateTimeSchema.nullable(),
  })
  .strip()
  .transform((row) => ({
    ...row,
    organizationName: redactInlineSensitiveText(
      sanitizeAuditText(row.organizationName, 200)
    ),
    primaryJurisdictionCode: sanitizeAuditText(row.primaryJurisdictionCode, 48),
  }));

export type TenantPostureSummaryDto = z.infer<
  typeof tenantPostureSummaryDtoSchema
>;

export const complianceReviewDtoSchema = z
  .object({
    id: uuidSchema,
    targetTenantId: uuidSchema,
    jurisdictionCode: z.string(),
    reviewStatus: z.string(),
    completenessScore: z.number().int().min(0).max(100),
    postureSummaryJson: z.record(z.string(), z.unknown()).default({}),
    findingsSummary: z.string(),
    actionItemsJson: z
      .array(
        z
          .object({
            title: z.string(),
            priority: z.string(),
            status: z.string(),
          })
          .strip()
      )
      .default([]),
    disclaimerNote: z.string().default(""),
    reviewedByPlatformUserId: uuidSchema,
    reviewedAt: isoDateTimeSchema,
    nextReviewAt: isoDateTimeSchema.nullable().optional(),
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    targetTenantId: row.targetTenantId,
    jurisdictionCode: sanitizeAuditText(row.jurisdictionCode, 48),
    reviewStatus: sanitizeAuditText(row.reviewStatus, 32),
    completenessScore: row.completenessScore,
    postureSummaryEntries: sanitizeAuditMetadata(row.postureSummaryJson, 15).entries,
    findingsSummary: redactInlineSensitiveText(
      sanitizeAuditText(row.findingsSummary, 3000)
    ),
    actionItems: row.actionItemsJson.slice(0, 30).map((item) => ({
      title: redactInlineSensitiveText(sanitizeAuditText(item.title, 200)),
      priority: sanitizeAuditText(item.priority, 24),
      status: sanitizeAuditText(item.status, 24),
    })),
    disclaimerNote: sanitizeAuditText(row.disclaimerNote, 500),
    reviewedByShort: row.reviewedByPlatformUserId.slice(0, 8),
    reviewedAt: row.reviewedAt,
    nextReviewAt: row.nextReviewAt ?? null,
  }));

export type ComplianceReviewDto = z.infer<typeof complianceReviewDtoSchema>;

export const privacyEscalationDtoSchema = z
  .object({
    id: uuidSchema,
    escalationNumber: z.string(),
    sourceTenantId: uuidSchema.nullable().optional(),
    tenantIncidentId: uuidSchema.nullable().optional(),
    tenantIncidentNumber: z.string().nullable().optional(),
    title: z.string(),
    severity: z.enum(PRIVACY_INCIDENT_SEVERITIES),
    status: z.enum(PRIVACY_INCIDENT_STATUSES),
    affectedCategoriesSummary: z.array(z.string()).default([]),
    approxAffectedRecords: z.number().int().min(0).nullable().optional(),
    regulatoryDeadlineAt: isoDateTimeSchema.nullable().optional(),
    assignedPlatformUserId: uuidSchema.nullable().optional(),
    escalatedByActorType: z.string(),
    escalatedAt: isoDateTimeSchema,
    resolutionSummary: z.string().nullable().optional(),
    resolvedAt: isoDateTimeSchema.nullable().optional(),
    version: z.number().int().optional(),
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    escalationNumber: sanitizeAuditText(row.escalationNumber, 64),
    sourceTenantId: row.sourceTenantId ?? null,
    tenantIncidentNumber: row.tenantIncidentNumber
      ? sanitizeAuditText(row.tenantIncidentNumber, 64)
      : null,
    title: redactInlineSensitiveText(sanitizeAuditText(row.title, 220)),
    severity: row.severity,
    status: row.status,
    affectedCategoriesSummary: row.affectedCategoriesSummary
      .slice(0, 20)
      .map((c) => sanitizeAuditText(c, 80)),
    approxAffectedRecords: row.approxAffectedRecords ?? null,
    regulatoryDeadlineAt: row.regulatoryDeadlineAt ?? null,
    assignedPlatformUserId: row.assignedPlatformUserId ?? null,
    escalatedByActorType: sanitizeAuditText(row.escalatedByActorType, 32),
    escalatedAt: row.escalatedAt,
    resolutionSummary: row.resolutionSummary
      ? redactInlineSensitiveText(sanitizeAuditText(row.resolutionSummary, 2000))
      : null,
    resolvedAt: row.resolvedAt ?? null,
    version: row.version ?? 1,
  }));

export type PrivacyEscalationDto = z.infer<typeof privacyEscalationDtoSchema>;

export const privacyAuditLogDtoSchema = z
  .object({
    id: uuidSchema,
    actorPlatformUserId: uuidSchema.nullable().optional(),
    targetTenantId: uuidSchema.nullable().optional(),
    action: z.string(),
    resourceType: z.string(),
    resourceId: uuidSchema.nullable().optional(),
    summary: z.string(),
    reason: z.string().nullable().optional(),
    metadataJson: z.record(z.string(), z.unknown()).default({}),
    createdAt: isoDateTimeSchema,
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    actorShort: row.actorPlatformUserId
      ? row.actorPlatformUserId.slice(0, 8)
      : "system",
    targetTenantId: row.targetTenantId ?? null,
    action: sanitizeAuditText(row.action, 96),
    resourceType: sanitizeAuditText(row.resourceType, 64),
    resourceIdShort: row.resourceId ? row.resourceId.slice(0, 8) : null,
    summary: redactInlineSensitiveText(sanitizeAuditText(row.summary, 600)),
    reason: row.reason
      ? redactInlineSensitiveText(sanitizeAuditText(row.reason, 600))
      : null,
    metadataEntries: sanitizeAuditMetadata(row.metadataJson, 15).entries,
    createdAt: row.createdAt,
  }));

export type PrivacyAuditLogDto = z.infer<typeof privacyAuditLogDtoSchema>;

// ─── Strict `.strip()` Zero-PII Oversight Schemas ────────────────────────────

export type OversightReportingState =
  | "reporting"
  | "no_activity_or_snapshot"
  | "missing_fields"
  | "degraded";

export interface OversightReportingAssessment {
  readonly state: OversightReportingState;
  readonly isReporting: boolean | null;
  readonly backendIsReporting: boolean | null;
  readonly label: string;
  readonly detail: string;
  readonly badgeVariant: "success" | "warning" | "neutral" | "error";
  readonly hasPositiveCanonicalCount: boolean;
  readonly hasMissingCanonicalField: boolean;
  readonly backendMismatchDetected: boolean;
}

/**
 * Shared canonical oversight reporting mapper (`SA14-CONTRACT-001` / `SA-GAP-005`).
 *
 * NOTE: `backend/src/modules/platform/platform.dto-mapper.ts` (`mapOversightResponseWithCompat`)
 * remains strictly read-only in SA-16 and still checks legacy field names
 * (`totalStudents`, `totalClasses`, `examPeriodsCount`). This dashboard helper
 * derives honest reporting classification directly from the authoritative
 * canonical fields emitted by backend repositories:
 *   - Students: `studentsCount`, `admissionApplicationsCount`
 *   - Academics: `academicSessionsCount`, `academicClassesCount`
 *   - Examinations: `assessmentsCount`
 *
 * Rules:
 * - Never fabricates counts.
 * - Distinguishes numeric `0` from `null`/missing fields.
 * - Never marks a tenant as reporting solely because a response object arrived.
 * - Preserves raw `backendIsReporting` (`boolean | null`) for diagnostics.
 */
export function deriveOversightReportingStatus(
  entry: {
    studentsCount?: number | null;
    admissionApplicationsCount?: number | null;
    academicSessionsCount?: number | null;
    academicClassesCount?: number | null;
    assessmentsCount?: number | null;
    isReporting?: boolean | null;
  },
  options?: {
    domain?: "students" | "academics" | "examinations";
    degraded?: boolean;
  }
): OversightReportingAssessment {
  const backendIsReporting =
    typeof entry.isReporting === "boolean" ? entry.isReporting : null;

  if (options?.degraded) {
    return {
      state: "degraded",
      isReporting: null,
      backendIsReporting,
      label: "Unavailable (Degraded)",
      detail:
        "Backend returned a degraded or unavailable oversight response; reporting status cannot be determined.",
      badgeVariant: "error",
      hasPositiveCanonicalCount: false,
      hasMissingCanonicalField: false,
      backendMismatchDetected: false,
    };
  }

  const domainFields: ReadonlyArray<number | null | undefined> =
    options?.domain === "students"
      ? [entry.studentsCount, entry.admissionApplicationsCount]
      : options?.domain === "academics"
        ? [entry.academicSessionsCount, entry.academicClassesCount]
        : options?.domain === "examinations"
          ? [entry.assessmentsCount]
          : [
              entry.studentsCount,
              entry.admissionApplicationsCount,
              entry.academicSessionsCount,
              entry.academicClassesCount,
              entry.assessmentsCount,
            ].filter((v) => v !== undefined);

  const presentNumbers = domainFields.filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0
  );
  const hasMissingCanonicalField =
    domainFields.length === 0 || presentNumbers.length < domainFields.length;
  const hasPositiveCanonicalCount = presentNumbers.some((v) => v > 0);

  if (hasPositiveCanonicalCount) {
    const mismatch = backendIsReporting === false;
    return {
      state: "reporting",
      isReporting: true,
      backendIsReporting,
      label: mismatch
        ? "Reporting (Canonical Counts > 0)"
        : "Reporting",
      detail: mismatch
        ? "Canonical count is positive while backend mapOversightResponseWithCompat() emitted isReporting: false (open backend bug SA14-CONTRACT-001)."
        : "Tenant has positive canonical oversight count(s).",
      badgeVariant: "success",
      hasPositiveCanonicalCount: true,
      hasMissingCanonicalField,
      backendMismatchDetected: mismatch,
    };
  }

  if (hasMissingCanonicalField) {
    return {
      state: "missing_fields",
      isReporting: null,
      backendIsReporting,
      label: "Incomplete Snapshot",
      detail:
        "One or more canonical oversight count fields are missing or null; status is unknown rather than zero.",
      badgeVariant: "neutral",
      hasPositiveCanonicalCount: false,
      hasMissingCanonicalField: true,
      backendMismatchDetected: false,
    };
  }

  return {
    state: "no_activity_or_snapshot",
    isReporting: false,
    backendIsReporting,
    label: "No Snapshot / Zero",
    detail:
      "All supplied canonical counts are 0. Because refreshTenantUsageSnapshot() is unscheduled (TD-SA12-008), 0 may indicate no recorded snapshot rather than inactivity.",
    badgeVariant: "warning",
    hasPositiveCanonicalCount: false,
    hasMissingCanonicalField: false,
    backendMismatchDetected: false,
  };
}

export interface OversightPlanDisplay {
  readonly displayLabel: string;
  readonly isMissing: boolean;
  readonly isPotentialBackendFallback: boolean;
  readonly badgeVariant: "neutral" | "warning" | null;
  readonly note: string | null;
}

/**
 * Classifies `/oversight/tenants` `planId` honestly (`SA-GAP-006`).
 * Never fabricates `plan_starter` when plan metadata is null/missing, and flags
 * backend-returned `plan_starter` as potentially defaulted while backend fix
 * remains open (`platform-oversight-monitoring-audit.repository.ts:1271`).
 */
export function classifyOversightPlanDisplay(
  planId: string | null | undefined
): OversightPlanDisplay {
  const clean = typeof planId === "string" ? planId.trim() : "";
  if (!clean) {
    return {
      displayLabel: "Unavailable / Not assigned",
      isMissing: true,
      isPotentialBackendFallback: false,
      badgeVariant: "neutral",
      note: "Plan metadata is missing or null from the API. No starter fallback is assumed.",
    };
  }
  if (clean === "plan_starter") {
    return {
      displayLabel: "plan_starter",
      isMissing: false,
      isPotentialBackendFallback: true,
      badgeVariant: "warning",
      note: "Verify in Subscriptions: open backend gap SA-GAP-006 falls back to plan_starter when an organization has no subscription profile.",
    };
  }
  return {
    displayLabel: clean,
    isMissing: false,
    isPotentialBackendFallback: false,
    badgeVariant: null,
    note: null,
  };
}

export const oversightTenantsResponseSchema = z
  .object({
    zeroPii: z.literal(true),
    items: z.array(
      z
        .object({
          tenantId: uuidSchema,
          name: z.string(),
          slug: z.string(),
          lifecycleStatus: z.string(),
          institutionType: z.string().nullable().optional(),
          planId: z.string().nullable().optional(),
          campusCount: z.number().int().min(0),
        })
        .strip()
        .transform((r) => ({
          tenantId: r.tenantId,
          name: redactInlineSensitiveText(sanitizeAuditText(r.name, 200)),
          slug: sanitizeAuditText(r.slug, 120),
          lifecycleStatus: sanitizeAuditText(r.lifecycleStatus, 40),
          institutionType: r.institutionType
            ? sanitizeAuditText(r.institutionType, 64)
            : null,
          planId: r.planId ? sanitizeAuditText(r.planId, 80) : null,
          campusCount: r.campusCount,
        }))
    ),
  })
  .strip();

export type OversightTenantsResponseDto = z.infer<
  typeof oversightTenantsResponseSchema
>;

export const oversightStudentsResponseSchema = z
  .object({
    zeroPii: z.literal(true),
    degraded: z.boolean().optional(),
    totals: z
      .object({
        totalStudents: z.number().int().min(0).nullable().optional(),
        totalAdmissions: z.number().int().min(0).nullable().optional(),
      })
      .strip(),
    perTenant: z.array(
      z
        .object({
          tenantId: uuidSchema,
          organizationName: z.string(),
          lifecycleStatus: z.string().optional(),
          studentsCount: z.number().int().min(0).nullable().optional(),
          admissionApplicationsCount: z.number().int().min(0).nullable().optional(),
          isReporting: z.boolean().nullable().optional(),
        })
        .strip()
        .transform((r) => {
          const reporting = deriveOversightReportingStatus(r, { domain: "students" });
          return {
            tenantId: r.tenantId,
            organizationName: redactInlineSensitiveText(
              sanitizeAuditText(r.organizationName, 200)
            ),
            lifecycleStatus: r.lifecycleStatus
              ? sanitizeAuditText(r.lifecycleStatus, 40)
              : "UNKNOWN",
            studentsCount: r.studentsCount ?? null,
            admissionApplicationsCount: r.admissionApplicationsCount ?? null,
            backendIsReporting: reporting.backendIsReporting,
            reportingStatus: reporting,
            isReporting: reporting.isReporting,
          };
        })
    ),
  })
  .strip();

export type OversightStudentsResponseDto = z.infer<
  typeof oversightStudentsResponseSchema
>;

export const oversightAcademicsResponseSchema = z
  .object({
    zeroPii: z.literal(true),
    degraded: z.boolean().optional(),
    totals: z
      .object({
        totalSessions: z.number().int().min(0).nullable().optional(),
        totalClasses: z.number().int().min(0).nullable().optional(),
      })
      .strip(),
    perTenant: z.array(
      z
        .object({
          tenantId: uuidSchema,
          organizationName: z.string(),
          academicSessionsCount: z.number().int().min(0).nullable().optional(),
          academicClassesCount: z.number().int().min(0).nullable().optional(),
          isReporting: z.boolean().nullable().optional(),
        })
        .strip()
        .transform((r) => {
          const reporting = deriveOversightReportingStatus(r, { domain: "academics" });
          return {
            tenantId: r.tenantId,
            organizationName: redactInlineSensitiveText(
              sanitizeAuditText(r.organizationName, 200)
            ),
            academicSessionsCount: r.academicSessionsCount ?? null,
            academicClassesCount: r.academicClassesCount ?? null,
            backendIsReporting: reporting.backendIsReporting,
            reportingStatus: reporting,
            isReporting: reporting.isReporting,
          };
        })
    ),
  })
  .strip();

export type OversightAcademicsResponseDto = z.infer<
  typeof oversightAcademicsResponseSchema
>;

export const oversightExaminationsResponseSchema = z
  .object({
    zeroPii: z.literal(true),
    degraded: z.boolean().optional(),
    totals: z
      .object({
        totalAssessments: z.number().int().min(0).nullable().optional(),
      })
      .strip(),
    perTenant: z.array(
      z
        .object({
          tenantId: uuidSchema,
          organizationName: z.string(),
          assessmentsCount: z.number().int().min(0).nullable().optional(),
          isReporting: z.boolean().nullable().optional(),
        })
        .strip()
        .transform((r) => {
          const reporting = deriveOversightReportingStatus(r, { domain: "examinations" });
          return {
            tenantId: r.tenantId,
            organizationName: redactInlineSensitiveText(
              sanitizeAuditText(r.organizationName, 200)
            ),
            assessmentsCount: r.assessmentsCount ?? null,
            backendIsReporting: reporting.backendIsReporting,
            reportingStatus: reporting,
            isReporting: reporting.isReporting,
          };
        })
    ),
  })
  .strip();

export type OversightExaminationsResponseDto = z.infer<
  typeof oversightExaminationsResponseSchema
>;

// ─── Strict Input Schemas ───────────────────────────────────────────────────

export const upsertJurisdictionInputSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(48)
      .refine((v) => !hasDisallowedSingleLineControlChars(v), "Invalid chars."),
    name: z
      .string()
      .trim()
      .min(3)
      .max(160)
      .refine((v) => !hasDisallowedSingleLineControlChars(v), "Invalid chars."),
    frameworkType: z.enum(PRIVACY_FRAMEWORK_TYPES),
    countryCodes: z.array(z.string().trim().min(2).max(8)).max(50).default([]),
    regionLabel: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .refine((v) => !hasDisallowedSingleLineControlChars(v), "Invalid chars."),
    dsarResponseDays: z.number().int().min(1).max(365),
    breachNotificationHours: z.number().int().min(1).max(720),
    minorConsentAgeThreshold: z.number().int().min(10).max(21),
    defaultRetentionDays: z.number().int().min(30).max(36500),
    requiresDpiaForSensitiveData: z.boolean(),
    requiresGuardianAuthorityCheck: z.boolean(),
    ruleNature: z.enum(PRIVACY_RULE_NATURES),
    guidanceSummary: z
      .string()
      .trim()
      .max(3000)
      .refine((v) => !hasDisallowedMultilineControlChars(v), "Invalid chars.")
      .default(""),
    legalDisclaimer: z
      .string()
      .trim()
      .max(1500)
      .refine((v) => !hasDisallowedMultilineControlChars(v), "Invalid chars.")
      .optional(),
    configJson: z
      .record(z.string(), z.unknown())
      .default({})
      .superRefine((obj, ctx) => {
        const hit = findSensitiveSettingViolation(obj, "configJson");
        if (hit) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: hit });
        }
      }),
    isActive: z.boolean().default(true),
  })
  .strict();

export type UpsertJurisdictionInput = z.infer<
  typeof upsertJurisdictionInputSchema
>;

export const createPolicyTemplateInputSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .refine((v) => !hasDisallowedSingleLineControlChars(v), "Invalid chars."),
    title: z
      .string()
      .trim()
      .min(3)
      .max(200)
      .refine((v) => !hasDisallowedSingleLineControlChars(v), "Invalid chars."),
    jurisdictionCode: z.string().trim().min(2).max(48),
    ruleNature: z.enum(PRIVACY_RULE_NATURES),
    applicableSchoolTypes: z.array(z.string().trim().min(2).max(48)).min(1),
    versionNumber: z.number().int().min(1),
    summary: z
      .string()
      .trim()
      .max(2000)
      .refine((v) => !hasDisallowedMultilineControlChars(v), "Invalid chars.")
      .default(""),
    contentMarkdown: z
      .string()
      .trim()
      .min(10, "Template content must be at least 10 characters.")
      .max(50_000, "Template content cannot exceed 50,000 characters."),
    isActive: z.boolean().default(true),
  })
  .strict();

export type CreatePolicyTemplateInput = z.infer<
  typeof createPolicyTemplateInputSchema
>;

export const upsertProcessorInputSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .refine((v) => !hasDisallowedSingleLineControlChars(v), "Invalid chars."),
    name: z
      .string()
      .trim()
      .min(2)
      .max(180)
      .refine((v) => !hasDisallowedSingleLineControlChars(v), "Invalid chars."),
    processorType: z.enum(DATA_PROCESSOR_TYPES),
    serviceDescription: z
      .string()
      .trim()
      .min(5)
      .max(3000)
      .refine((v) => !hasDisallowedMultilineControlChars(v), "Invalid chars."),
    processingLocation: z.string().trim().min(2).max(160),
    countryCode: z.string().trim().max(8).nullable().optional(),
    dataCategoriesShared: z.array(z.string().trim().min(2).max(120)).default([]),
    dpaReference: z.string().trim().max(160).nullable().optional(),
    securityCertifications: z.array(z.string().trim().max(80)).default([]),
    status: z.enum(DATA_PROCESSOR_STATUSES),
    isPlatformDefault: z.boolean().default(true),
    isActive: z.boolean().default(true),
  })
  .strict();

export type UpsertProcessorInput = z.infer<typeof upsertProcessorInputSchema>;

export const createComplianceReviewInputSchema = z
  .object({
    jurisdictionCode: z.string().trim().min(2).max(48),
    reviewStatus: z.enum(COMPLIANCE_REVIEW_STATUSES),
    completenessScore: z.number().int().min(0).max(100),
    findingsSummary: z
      .string()
      .trim()
      .min(5, "Findings summary must be at least 5 characters.")
      .max(3000)
      .refine((v) => !hasDisallowedMultilineControlChars(v), "Invalid chars."),
    actionItemsJson: z
      .array(
        z.object({
          title: z.string().trim().min(2).max(200),
          priority: z.enum(ACTION_ITEM_PRIORITIES),
          status: z.enum(ACTION_ITEM_STATUSES),
        })
      )
      .max(30)
      .default([]),
    nextReviewAt: z.string().nullable().optional(),
  })
  .strict();

export type CreateComplianceReviewInput = z.infer<
  typeof createComplianceReviewInputSchema
>;

/**
 * Intentionally excludes `containmentActions` because backend `updateEscalation()`
 * silently ignores it (`TD-SA12-002`).
 */
export const updateEscalationInputSchema = z
  .object({
    status: z.enum(PRIVACY_INCIDENT_STATUSES),
    resolutionSummary: z
      .string()
      .trim()
      .max(4000)
      .refine((v) => !hasDisallowedMultilineControlChars(v), "Invalid chars.")
      .optional(),
    assignedPlatformUserId: uuidSchema.nullable().optional(),
  })
  .strict();

export type UpdateEscalationInput = z.infer<typeof updateEscalationInputSchema>;

export function isValidUuidString(value: string): boolean {
  return uuidSchema.safeParse(value.trim()).success;
}
