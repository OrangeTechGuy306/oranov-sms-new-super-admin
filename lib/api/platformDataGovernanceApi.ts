/**
 * Phase SA-12: Platform Data Governance, Privacy & Zero-PII Oversight API Client.
 *
 * - Routes ALL HTTP requests exclusively through the shared `platformApiClient`.
 * - Enforces strict `.strip()` Zod response validation.
 * - Disables automatic retries and post-401 replays on all mutations (`retries: 0`,
 *   `retryOnAuthRefresh: false`).
 * - Deliberately WITHHOLDS `GET /privacy/tenants/:tenantId/support-inspect`
 *   (consumes active support grant outside ticket flow; see `TD-SA09-002`).
 * - Never falls back to fixtures in API mode.
 */

import { z } from "zod";
import {
  platformApiClient,
  type PlatformRequestOptions,
} from "./platformApiClient";
import {
  PlatformApiError,
} from "./dataSource";
import {
  validateApiResponse,
  validateRequestPayload,
  type PlatformApiResponse,
} from "./contracts";
import {
  complianceReviewDtoSchema,
  createComplianceReviewInputSchema,
  createPolicyTemplateInputSchema,
  oversightAcademicsResponseSchema,
  oversightExaminationsResponseSchema,
  oversightStudentsResponseSchema,
  oversightTenantsResponseSchema,
  platformProcessorDtoSchema,
  policyTemplateDtoSchema,
  privacyAuditLogDtoSchema,
  privacyEscalationDtoSchema,
  privacyJurisdictionDtoSchema,
  privacyPaginationMetaSchema,
  tenantPostureSummaryDtoSchema,
  updateEscalationInputSchema,
  upsertJurisdictionInputSchema,
  upsertProcessorInputSchema,
  type ComplianceReviewDto,
  type CreateComplianceReviewInput,
  type CreatePolicyTemplateInput,
  type OversightAcademicsResponseDto,
  type OversightExaminationsResponseDto,
  type OversightStudentsResponseDto,
  type OversightTenantsResponseDto,
  type PlatformProcessorDto,
  type PolicyTemplateDto,
  type PrivacyAuditLogDto,
  type PrivacyEscalationDto,
  type PrivacyJurisdictionDto,
  type PrivacyPaginationMeta,
  type TenantPostureSummaryDto,
  type UpdateEscalationInput,
  type UpsertJurisdictionInput,
  type UpsertProcessorInput,
} from "@/lib/data-governance/dataGovernanceManagement";

export const DATA_GOVERNANCE_API_ENDPOINTS = {
  jurisdictions: "/privacy/jurisdictions",
  policyTemplates: "/privacy/policy-templates",
  processors: "/privacy/processors",
  tenantsPosture: "/privacy/tenants/posture",
  tenantReviews: (tenantId: string) =>
    `/privacy/tenants/${encodeURIComponent(tenantId)}/reviews`,
  escalations: "/privacy/escalations",
  escalationById: (id: string) =>
    `/privacy/escalations/${encodeURIComponent(id)}`,
  privacyAuditLogs: "/privacy/audit-logs",
  oversightTenants: "/oversight/tenants",
  oversightStudents: "/oversight/students",
  oversightAcademics: "/oversight/academics",
  oversightExaminations: "/oversight/examinations",
  // Intentionally withheld from SA-12 UI (links to /support; TD-SA09-002 context):
  withheldSupportInspect: (tenantId: string) =>
    `/privacy/tenants/${encodeURIComponent(tenantId)}/support-inspect`,
} as const;

const uuidSchema = z.uuid("Identifier must be a valid UUID.");

function readOptions(
  options?: PlatformRequestOptions,
  params?: Record<string, string | number | boolean | undefined>
): PlatformRequestOptions {
  return {
    ...options,
    params: { ...params, ...options?.params },
    suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
  };
}

function mutationOptions(
  options?: PlatformRequestOptions
): PlatformRequestOptions {
  return {
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
    requestId: options?.requestId,
    correlationId: options?.correlationId,
    headers: options?.headers,
    suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
    retries: 0,
    retryOnAuthRefresh: false,
  };
}

function validatePaginatedPrivacy<T>(
  itemSchema: z.ZodType<T>,
  rawResponse: unknown,
  operation: string
): { items: T[]; meta: PrivacyPaginationMeta } {
  const envelope = rawResponse as { data?: unknown; meta?: unknown } | undefined;
  if (!envelope || !Array.isArray(envelope.data)) {
    throw new PlatformApiError(
      `Malformed paginated response received for ${operation}.`,
      502,
      "INVALID_RESPONSE"
    );
  }
  const itemsParsed = z.array(itemSchema).safeParse(envelope.data);
  if (!itemsParsed.success) {
    throw new PlatformApiError(
      `Unexpected item shape received for ${operation}.`,
      502,
      "INVALID_RESPONSE"
    );
  }
  const metaParsed = privacyPaginationMetaSchema.safeParse(envelope.meta);
  if (!metaParsed.success) {
    throw new PlatformApiError(
      `Missing or invalid pagination metadata received for ${operation}.`,
      502,
      "INVALID_RESPONSE"
    );
  }
  return { items: itemsParsed.data, meta: metaParsed.data };
}

export const platformDataGovernanceApi = {
  async listJurisdictions(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PrivacyJurisdictionDto[]>> {
    const response = await platformApiClient.get<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.jurisdictions,
      readOptions(options)
    );
    return validateApiResponse(
      z.array(privacyJurisdictionDtoSchema),
      response,
      "platformDataGovernanceApi.listJurisdictions"
    );
  },

  async upsertJurisdiction(
    input: UpsertJurisdictionInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PrivacyJurisdictionDto>> {
    const valid = validateRequestPayload(
      upsertJurisdictionInputSchema,
      input,
      "upsert privacy jurisdiction request"
    );
    const response = await platformApiClient.post<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.jurisdictions,
      valid,
      mutationOptions(options)
    );
    return validateApiResponse(
      privacyJurisdictionDtoSchema,
      response,
      "platformDataGovernanceApi.upsertJurisdiction"
    );
  },

  async listPolicyTemplates(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PolicyTemplateDto[]>> {
    const response = await platformApiClient.get<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.policyTemplates,
      readOptions(options)
    );
    return validateApiResponse(
      z.array(policyTemplateDtoSchema),
      response,
      "platformDataGovernanceApi.listPolicyTemplates"
    );
  },

  async createPolicyTemplate(
    input: CreatePolicyTemplateInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PolicyTemplateDto>> {
    const valid = validateRequestPayload(
      createPolicyTemplateInputSchema,
      input,
      "create policy template request"
    );
    const response = await platformApiClient.post<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.policyTemplates,
      valid,
      mutationOptions(options)
    );
    return validateApiResponse(
      policyTemplateDtoSchema,
      response,
      "platformDataGovernanceApi.createPolicyTemplate"
    );
  },

  async listProcessors(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformProcessorDto[]>> {
    const response = await platformApiClient.get<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.processors,
      readOptions(options)
    );
    return validateApiResponse(
      z.array(platformProcessorDtoSchema),
      response,
      "platformDataGovernanceApi.listProcessors"
    );
  },

  async upsertProcessor(
    input: UpsertProcessorInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformProcessorDto>> {
    const valid = validateRequestPayload(
      upsertProcessorInputSchema,
      input,
      "upsert data processor request"
    );
    const response = await platformApiClient.post<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.processors,
      valid,
      mutationOptions(options)
    );
    return validateApiResponse(
      platformProcessorDtoSchema,
      response,
      "platformDataGovernanceApi.upsertProcessor"
    );
  },

  async listTenantPostureSummaries(
    query: { page?: number; limit?: number } = {},
    options?: PlatformRequestOptions
  ): Promise<{ items: TenantPostureSummaryDto[]; meta: PrivacyPaginationMeta }> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 20)));
    const response = await platformApiClient.getPaginated<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.tenantsPosture,
      readOptions(options, { page, limit })
    );
    return validatePaginatedPrivacy(
      tenantPostureSummaryDtoSchema,
      response,
      "platformDataGovernanceApi.listTenantPostureSummaries"
    );
  },

  async listComplianceReviews(
    tenantId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<ComplianceReviewDto[]>> {
    const validTenantId = validateRequestPayload(
      uuidSchema,
      tenantId.trim(),
      "compliance reviews tenantId"
    ).toLowerCase();
    const response = await platformApiClient.get<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.tenantReviews(validTenantId),
      readOptions(options)
    );
    return validateApiResponse(
      z.array(complianceReviewDtoSchema),
      response,
      "platformDataGovernanceApi.listComplianceReviews"
    );
  },

  async recordComplianceReview(
    tenantId: string,
    input: CreateComplianceReviewInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<ComplianceReviewDto>> {
    const validTenantId = validateRequestPayload(
      uuidSchema,
      tenantId.trim(),
      "record compliance review tenantId"
    ).toLowerCase();
    const validBody = validateRequestPayload(
      createComplianceReviewInputSchema,
      input,
      "record compliance review request"
    );
    const response = await platformApiClient.post<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.tenantReviews(validTenantId),
      validBody,
      mutationOptions(options)
    );
    return validateApiResponse(
      complianceReviewDtoSchema,
      response,
      "platformDataGovernanceApi.recordComplianceReview"
    );
  },

  /**
   * GET /api/platform/v1/privacy/escalations
   * Note: Backend runs `syncEscalationsFromTenantIncidentsTx()` on GET (`TD-SA12-001`).
   */
  async listEscalations(
    query: { page?: number; limit?: number } = {},
    options?: PlatformRequestOptions
  ): Promise<{ items: PrivacyEscalationDto[]; meta: PrivacyPaginationMeta }> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 20)));
    const response = await platformApiClient.getPaginated<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.escalations,
      readOptions(options, { page, limit })
    );
    return validatePaginatedPrivacy(
      privacyEscalationDtoSchema,
      response,
      "platformDataGovernanceApi.listEscalations"
    );
  },

  async updateEscalation(
    escalationId: string,
    input: UpdateEscalationInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PrivacyEscalationDto>> {
    const id = validateRequestPayload(
      uuidSchema,
      escalationId.trim(),
      "escalation ID"
    ).toLowerCase();
    const validBody = validateRequestPayload(
      updateEscalationInputSchema,
      input,
      "update privacy escalation request"
    );
    const response = await platformApiClient.patch<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.escalationById(id),
      validBody,
      mutationOptions(options)
    );
    return validateApiResponse(
      privacyEscalationDtoSchema,
      response,
      "platformDataGovernanceApi.updateEscalation"
    );
  },

  async listPrivacyAuditLogs(
    query: { page?: number; limit?: number; targetTenantId?: string } = {},
    options?: PlatformRequestOptions
  ): Promise<{ items: PrivacyAuditLogDto[]; meta: PrivacyPaginationMeta }> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 20)));
    const params: Record<string, string | number> = { page, limit };
    if (query.targetTenantId && query.targetTenantId.trim()) {
      params.targetTenantId = validateRequestPayload(
        uuidSchema,
        query.targetTenantId.trim(),
        "privacy audit targetTenantId"
      ).toLowerCase();
    }
    const response = await platformApiClient.getPaginated<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.privacyAuditLogs,
      readOptions(options, params)
    );
    return validatePaginatedPrivacy(
      privacyAuditLogDtoSchema,
      response,
      "platformDataGovernanceApi.listPrivacyAuditLogs"
    );
  },

  // ─── Zero-PII Cross-Tenant Oversight Aggregates ────────────────────────────

  async getOversightTenants(
    query: { page?: number; limit?: number } = {},
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<OversightTenantsResponseDto>> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(200, Math.max(1, Math.floor(query.limit ?? 50)));
    const response = await platformApiClient.get<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.oversightTenants,
      readOptions(options, { page, limit })
    );
    return validateApiResponse(
      oversightTenantsResponseSchema,
      response,
      "platformDataGovernanceApi.getOversightTenants"
    );
  },

  async getOversightStudents(
    query: { page?: number; limit?: number } = {},
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<OversightStudentsResponseDto>> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(200, Math.max(1, Math.floor(query.limit ?? 50)));
    const response = await platformApiClient.get<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.oversightStudents,
      readOptions(options, { page, limit })
    );
    return validateApiResponse(
      oversightStudentsResponseSchema,
      response,
      "platformDataGovernanceApi.getOversightStudents"
    );
  },

  async getOversightAcademics(
    query: { page?: number; limit?: number } = {},
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<OversightAcademicsResponseDto>> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(200, Math.max(1, Math.floor(query.limit ?? 50)));
    const response = await platformApiClient.get<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.oversightAcademics,
      readOptions(options, { page, limit })
    );
    return validateApiResponse(
      oversightAcademicsResponseSchema,
      response,
      "platformDataGovernanceApi.getOversightAcademics"
    );
  },

  async getOversightExaminations(
    query: { page?: number; limit?: number } = {},
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<OversightExaminationsResponseDto>> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(200, Math.max(1, Math.floor(query.limit ?? 50)));
    const response = await platformApiClient.get<unknown>(
      DATA_GOVERNANCE_API_ENDPOINTS.oversightExaminations,
      readOptions(options, { page, limit })
    );
    return validateApiResponse(
      oversightExaminationsResponseSchema,
      response,
      "platformDataGovernanceApi.getOversightExaminations"
    );
  },
};
