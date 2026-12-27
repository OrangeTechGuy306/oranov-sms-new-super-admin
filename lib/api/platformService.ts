import { z } from "zod";
import { platformStore } from "@/lib/data/platform-store";
import { INITIAL_STUDENT_OVERSIGHT_DATA } from "@/lib/data/student-oversight-fixtures";
import { INITIAL_ACADEMIC_OVERSIGHT_DATA } from "@/lib/data/academic-oversight-fixtures";
import { INITIAL_EXAM_GOVERNANCE_DATA } from "@/lib/data/examination-governance-fixtures";
import type { Organization } from "@/lib/types/organizations";
import type { SubscriptionPlan } from "@/lib/types/subscriptions";
import type { OrganizationStudentOversight } from "@/lib/types/student-oversight";
import type { OrganizationAcademicOversight } from "@/lib/types/academic-oversight";
import type { OrganizationExamGovernance } from "@/lib/types/examination-governance";
import {
  academicOversightRecordSchema,
  createPlatformOrganizationRequestSchema,
  createPlatformOrganizationResponseSchema,
  examGovernanceRecordSchema,
  generateInvoiceInputSchema,
  organizationSchema,
  platformAnalyticsSchema,
  platformApprovalItemSchema,
  platformAuditExportReceiptSchema,
  platformAuditLogItemSchema,
  platformBillingInvoiceListItemSchema,
  platformItemsEnvelopeSchema,
  platformOperationalExceptionItemSchema,
  platformOrganizationDetailSchema,
  platformOrganizationOwnerInvitationSchema,
  platformOrganizationSummarySchema,
  platformOverviewMetricsSchema,
  platformOversightAcademicsAggregateSchema,
  platformOversightExaminationsAggregateSchema,
  platformOversightStudentsAggregateSchema,
  platformPlanDtoSchema,
  platformProvisioningHistorySchema,
  provisioningDryRunRequestSchema,
  executeTenantProvisioningRequestSchema,
  platformRegistrationReviewItemSchema,
  platformSettingSchema,
  platformSubscriptionListItemSchema,
  platformSupportTicketListItemSchema,
  platformSystemMonitoringSchema,
  platformTenantLifecycleEventSchema,
  platformTenantSubscriptionDetailSchema,
  platformUserSummarySchema,
  studentOversightRecordSchema,
  subscriptionPlanSchema,
  validateApiResponse,
  validateProvisioningDryRunResponse,
  validateProvisioningExecutionResponse,
  validateRequestPayload,
  type CreatePlatformOrganizationRequest,
  type CreatePlatformOrganizationResponseDto,
  type GenerateInvoiceInput,
  type PlatformAnalyticsDto,
  type PlatformApiResponse,
  type PlatformApprovalItemDto,
  type PlatformAuditExportReceiptDto,
  type PlatformAuditLogItemDto,
  type PlatformBillingInvoiceListItemDto,
  type PlatformOperationalExceptionItemDto,
  type PlatformOrganizationDetailDto,
  type PlatformOrganizationOwnerInvitationDto,
  type PlatformOrganizationSummaryDto,
  type PlatformOverviewMetricsDto,
  type PlatformOversightAcademicsAggregateDto,
  type PlatformOversightExaminationsAggregateDto,
  type PlatformOversightStudentsAggregateDto,
  type PlatformPaginatedResponse,
  type PlatformPlanDto,
  type PlatformProvisioningHistoryDto,
  type ProvisioningDryRunResponseDto,
  type ProvisioningExecutionResponseDto,
  type PlatformRegistrationReviewItemDto,
  type PlatformSettingDto,
  type PlatformSubscriptionListItemDto,
  type PlatformSupportTicketListItemDto,
  type PlatformSystemMonitoringDto,
  type PlatformTenantLifecycleEventDto,
  type PlatformTenantSubscriptionDetailDto,
  type PlatformUserSummaryDto,
} from "./contracts";
import {
  executePlatformAdapter,
  executePlatformPaginatedAdapter,
} from "./dataSource";
import {
  IDEMPOTENCY_KEY_REGEX,
  generateIdempotencyKey,
  platformApiClient,
  type PlatformDownloadOptions,
  type PlatformFileDownloadResult,
  type PlatformRequestOptions,
} from "./platformApiClient";
import { PlatformApiError } from "./dataSource";
import {
  buildPlatformListQuery,
  platformQueryInvalidator,
  platformQueryKeys,
  type PlatformListQueryInput,
} from "./queryUtils";

export interface ListPlatformOrganizationsQuery extends PlatformListQueryInput {
  lifecycleStatus?: string;
  institutionType?: string;
  country?: string;
}

export interface ListPlatformSubscriptionsQuery extends PlatformListQueryInput {
  tenantId?: string;
}

export interface ListPlatformAuditLogsQuery extends PlatformListQueryInput {
  tenantId?: string;
  action?: string;
  resourceType?: string;
  actorType?: string;
  outcome?: string;
  from?: string;
  to?: string;
}

export interface PlatformAnalyticsQuery {
  from?: string;
  to?: string;
  granularity?: "day" | "week" | "month";
  timezone?: string;
}

export interface ListPlatformApprovalsQuery extends PlatformListQueryInput {
  tenantId?: string;
  category?: string;
}

export interface ListPlatformExceptionsQuery extends PlatformListQueryInput {
  tenantId?: string;
  severity?: string;
}

export interface ListPlatformSupportTicketsQuery extends PlatformListQueryInput {
  tenantId?: string;
  priority?: string;
}

export interface ListPlatformInvoicesQuery extends PlatformListQueryInput {
  tenantId?: string;
}

export interface ListPlatformRegistrationsQuery extends PlatformListQueryInput {
  tenantId?: string;
}

export const platformService = {
  // -------------------------------------------------------------------------
  // Backwards-compatible methods (preserved for existing P0-3 tests & callers)
  // NOTE: `getStudentOversight`, `getAcademicOversight`, and
  // `getExaminationGovernance` still validate legacy rich fixture shapes in
  // mock mode and fail closed in API mode rather than silently casting the
  // backend's Zero-PII `{ zeroPii, totals, perTenant }` aggregate payload.
  // Use the `*Aggregate` methods below for live Zero-PII backend responses.
  // -------------------------------------------------------------------------
  async listOrganizations(): Promise<PlatformApiResponse<Organization[]>> {
    return executePlatformAdapter({
      operation: "platformService.listOrganizations",
      remote: () => platformApiClient.get<Organization[]>("/organizations"),
      mock: () => platformStore.getOrganizations(),
      responseSchema: z.array(organizationSchema) as unknown as z.ZodType<Organization[]>,
    });
  },

  async listPlans(): Promise<PlatformApiResponse<SubscriptionPlan[]>> {
    return executePlatformAdapter({
      operation: "platformService.listPlans",
      remote: () => platformApiClient.get<SubscriptionPlan[]>("/plans"),
      mock: () => platformStore.getPlans(),
      responseSchema: z.array(subscriptionPlanSchema) as unknown as z.ZodType<SubscriptionPlan[]>,
    });
  },

  async getStudentOversight(): Promise<
    PlatformApiResponse<OrganizationStudentOversight[]>
  > {
    return executePlatformAdapter({
      operation: "platformService.getStudentOversight",
      remote: () =>
        platformApiClient.get<OrganizationStudentOversight[]>(
          "/oversight/students"
        ),
      mock: () => INITIAL_STUDENT_OVERSIGHT_DATA,
      responseSchema: z.array(studentOversightRecordSchema) as unknown as z.ZodType<
        OrganizationStudentOversight[]
      >,
    });
  },

  async getAcademicOversight(): Promise<
    PlatformApiResponse<OrganizationAcademicOversight[]>
  > {
    return executePlatformAdapter({
      operation: "platformService.getAcademicOversight",
      remote: () =>
        platformApiClient.get<OrganizationAcademicOversight[]>(
          "/oversight/academics"
        ),
      mock: () => INITIAL_ACADEMIC_OVERSIGHT_DATA,
      responseSchema: z.array(academicOversightRecordSchema) as unknown as z.ZodType<
        OrganizationAcademicOversight[]
      >,
    });
  },

  async getExaminationGovernance(): Promise<
    PlatformApiResponse<OrganizationExamGovernance[]>
  > {
    return executePlatformAdapter({
      operation: "platformService.getExaminationGovernance",
      remote: () =>
        platformApiClient.get<OrganizationExamGovernance[]>(
          "/oversight/examinations"
        ),
      mock: () => INITIAL_EXAM_GOVERNANCE_DATA,
      responseSchema: z.array(examGovernanceRecordSchema) as unknown as z.ZodType<
        OrganizationExamGovernance[]
      >,
    });
  },

  // -------------------------------------------------------------------------
  // Standardized Live Backend-Aligned Operations (Phase 86B/86C/86D)
  // -------------------------------------------------------------------------

  async listOrganizationsPaginated(
    query?: ListPlatformOrganizationsQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformPaginatedResponse<PlatformOrganizationSummaryDto>> {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 25,
      maxLimit: 100,
    });
    return executePlatformPaginatedAdapter({
      operation: "platformService.listOrganizationsPaginated",
      remote: () =>
        platformApiClient.getPaginated<PlatformOrganizationSummaryDto>(
          "/organizations",
          {
            ...options,
            params: { ...params, ...options?.params },
          }
        ),
      mock: () => {
        const all = platformStore.getOrganizations();
        const page = Number(params.page ?? 1);
        const limit = Number(params.limit ?? 25);
        const start = (page - 1) * limit;
        const slice = all.slice(start, start + limit).map((o) => ({
          ...o,
          slug: o.subdomain,
        }));
        const total = all.length;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        return {
          success: true,
          data: slice as unknown as PlatformOrganizationSummaryDto[],
          meta: {
            page,
            limit,
            total,
            totalPages,
            hasNextPage: page < totalPages,
            hasPrevPage: page > 1,
            hasPreviousPage: page > 1,
          },
          timestamp: new Date().toISOString(),
        };
      },
      itemSchema: platformOrganizationSummarySchema,
    });
  },

  async getOrganizationDetail(
    organizationId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformOrganizationDetailDto>> {
    const cleanId = organizationId.trim();
    const response = await platformApiClient.get<unknown>(
      `/organizations/${encodeURIComponent(cleanId)}`,
      options
    );
    return validateApiResponse(
      platformOrganizationDetailSchema,
      response,
      "platformService.getOrganizationDetail"
    );
  },

  /**
   * Creates a new tenant organization via `POST /api/platform/v1/organizations`.
   *
   * Phase 87F / 87F.1 backend provides durable transactional PostgreSQL + Redis
   * idempotency keyed by `(actor, endpoint, Idempotency-Key)`.
   * - Sends the caller-supplied `options.idempotencyKey` verbatim (so retries of
   *   the same logical attempt preserve the original key), or generates a fresh
   *   `sa-org-*` key when omitted.
   * - Keeps `retries: 0` and `retryOnAuthRefresh: false` so uncertain network
   *   outcomes and 401 session refreshes never bypass explicit operator
   *   reconciliation/confirmation.
   * - Exposes `idempotencyReplayed` derived from the `Idempotency-Replayed`
   *   response header without exposing the idempotency key.
   */
  async createOrganization(
    payload: CreatePlatformOrganizationRequest,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<CreatePlatformOrganizationResponseDto> & {
      idempotencyReplayed: boolean;
    }
  > {
    const validPayload = validateRequestPayload(
      createPlatformOrganizationRequestSchema,
      payload,
      "platform organization creation request"
    );
    const idempotencyKey =
      options?.idempotencyKey !== undefined
        ? options.idempotencyKey
        : generateIdempotencyKey("sa-org");
    const { response, meta } = await platformApiClient.postWithMeta<unknown>(
      "/organizations",
      validPayload,
      {
        ...options,
        idempotencyKey,
        retries: 0,
        retryOnAuthRefresh: false,
      }
    );
    const validated = validateApiResponse(
      createPlatformOrganizationResponseSchema,
      response,
      "platformService.createOrganization"
    );
    platformQueryInvalidator.invalidate(platformQueryKeys.organizations.all);
    platformQueryInvalidator.invalidate(platformQueryKeys.overview());
    return {
      ...validated,
      idempotencyReplayed: meta.idempotencyReplayed,
    };
  },

  async listOrganizationOwnerInvitations(
    organizationId: string,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<{ items: PlatformOrganizationOwnerInvitationDto[] }>
  > {
    const cleanId = organizationId.trim();
    const response = await platformApiClient.get<unknown>(
      `/organizations/${encodeURIComponent(cleanId)}/owner-invitations`,
      options
    );
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformOrganizationOwnerInvitationSchema),
      response,
      "platformService.listOrganizationOwnerInvitations"
    );
  },

  async getTenantSubscriptionDetail(
    tenantId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformTenantSubscriptionDetailDto>> {
    const cleanId = tenantId.trim();
    const response = await platformApiClient.get<unknown>(
      `/subscriptions/${encodeURIComponent(cleanId)}`,
      options
    );
    return validateApiResponse(
      platformTenantSubscriptionDetailSchema,
      response,
      "platformService.getTenantSubscriptionDetail"
    );
  },

  async listBillingInvoices(
    query?: ListPlatformInvoicesQuery,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<{ items: PlatformBillingInvoiceListItemDto[] }>
  > {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 25,
      maxLimit: 200,
    });
    const response = await platformApiClient.get<unknown>("/billing/invoices", {
      ...options,
      params: { ...params, ...options?.params },
    });
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformBillingInvoiceListItemSchema),
      response,
      "platformService.listBillingInvoices"
    );
  },

  async getTenantProvisioningHistory(
    tenantId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformProvisioningHistoryDto>> {
    const cleanId = tenantId.trim();
    const response = await platformApiClient.get<unknown>(
      `/tenants/${encodeURIComponent(cleanId)}/provisioning`,
      options
    );
    return validateApiResponse(
      platformProvisioningHistorySchema,
      response,
      "platformService.getTenantProvisioningHistory"
    );
  },

  /**
   * Read-only, zero-side-effect 8-stage provisioning readiness preview via
   * `POST /api/platform/v1/tenants/:tenantId/provisioning/dry-run`.
   *
   * - Requires platform permission `tenants.provisioning.dry_run` (enforced server-side).
   * - Sends an empty strict JSON body `{}` (no `planIdOverride` or unsupported fields).
   * - Never sends `Idempotency-Key`.
   * - Never retries automatically (`retries: 0`, `retryOnAuthRefresh: false`).
   * - Never falls back to mocks or calls real provisioning or defective `/readiness`.
   */
  async previewTenantProvisioningDryRun(
    tenantId: string,
    options?: Pick<
      PlatformRequestOptions,
      | "signal"
      | "timeoutMs"
      | "requestId"
      | "correlationId"
      | "suppressForbiddenHandler"
    >
  ): Promise<PlatformApiResponse<ProvisioningDryRunResponseDto>> {
    const cleanId = tenantId.trim();
    const validTenantId = validateRequestPayload(
      z.uuid("Organization identifier must be a valid UUID."),
      cleanId,
      "provisioning dry-run tenantId"
    ).toLowerCase();
    const validPayload = validateRequestPayload(
      provisioningDryRunRequestSchema,
      {},
      "provisioning dry-run request"
    );
    const response = await platformApiClient.post<unknown>(
      `/tenants/${encodeURIComponent(validTenantId)}/provisioning/dry-run`,
      validPayload,
      {
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
        requestId: options?.requestId,
        correlationId: options?.correlationId,
        retries: 0,
        retryOnAuthRefresh: false,
        suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
      }
    );
    return validateProvisioningDryRunResponse(response, validTenantId);
  },

  /**
   * Executes hardened transactional 8-stage real tenant provisioning via
   * `POST /api/platform/v1/tenants/:tenantId/provisioning` (Phase 87J / 87K).
   *
   * - Requires platform permission `tenants.provisioning.execute` (enforced server-side).
   * - Strictly rejects `tenants.provisioning.dry_run` and deprecated `simulate` server-side.
   * - Sends an empty strict JSON body `{}` using the organization's persisted plan and
   *   campus configuration (no `planId`, `primaryCampusName`, `idempotencyKey`,
   *   `failAtStageForTest`, invitation details, or secrets in body).
   * - Transmits caller-supplied `Idempotency-Key` strictly via HTTP header. Never logs
   *   or stores it, and never silently generates a replacement key.
   * - Disables automatic retries and post-401 replays (`retries: 0`, `retryOnAuthRefresh: false`).
   * - Never calls the legacy `/rbac/tenants/:tenantId/provision` or `/dry-run` endpoints.
   */
  async executeTenantProvisioning(
    tenantId: string,
    options: Pick<
      PlatformRequestOptions,
      | "signal"
      | "timeoutMs"
      | "requestId"
      | "correlationId"
      | "suppressForbiddenHandler"
    > & {
      idempotencyKey: string;
    }
  ): Promise<
    PlatformApiResponse<ProvisioningExecutionResponseDto> & {
      idempotencyReplayed: boolean;
      httpStatus: number;
    }
  > {
    const cleanId = tenantId.trim();
    const validTenantId = validateRequestPayload(
      z.uuid("Organization identifier must be a valid UUID."),
      cleanId,
      "provisioning execution tenantId"
    ).toLowerCase();

    const trimmedKey =
      typeof options?.idempotencyKey === "string"
        ? options.idempotencyKey.trim()
        : "";
    if (!IDEMPOTENCY_KEY_REGEX.test(trimmedKey)) {
      throw new PlatformApiError(
        "A valid Idempotency-Key header value is required to execute provisioning.",
        422,
        "VALIDATION_ERROR"
      );
    }

    const validPayload = validateRequestPayload(
      executeTenantProvisioningRequestSchema,
      {},
      "provisioning execution request"
    );

    const { response, meta } = await platformApiClient.postWithMeta<unknown>(
      `/tenants/${encodeURIComponent(validTenantId)}/provisioning`,
      validPayload,
      {
        idempotencyKey: trimmedKey,
        signal: options.signal,
        timeoutMs: options.timeoutMs,
        requestId: options.requestId,
        correlationId: options.correlationId,
        retries: 0,
        retryOnAuthRefresh: false,
        suppressForbiddenHandler: options.suppressForbiddenHandler ?? true,
      }
    );

    const validated = validateProvisioningExecutionResponse(
      response,
      validTenantId
    );

    platformQueryInvalidator.invalidate(
      platformQueryKeys.organizations.detail(validTenantId)
    );
    platformQueryInvalidator.invalidate(platformQueryKeys.overview());
    platformQueryInvalidator.invalidate(platformQueryKeys.subscriptions.all);
    platformQueryInvalidator.invalidate(platformQueryKeys.audit.all);

    return {
      ...validated,
      idempotencyReplayed:
        meta.idempotencyReplayed || validated.data.idempotentReplay,
      httpStatus: meta.status,
    };
  },

  async listTenantLifecycleEvents(
    tenantId: string,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<{ items: PlatformTenantLifecycleEventDto[] }>
  > {
    const cleanId = tenantId.trim();
    const response = await platformApiClient.get<unknown>(
      `/tenants/${encodeURIComponent(cleanId)}/lifecycle-events`,
      options
    );
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformTenantLifecycleEventSchema),
      response,
      "platformService.listTenantLifecycleEvents"
    );
  },

  async listRegistrationReviews(
    query?: ListPlatformRegistrationsQuery,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<{ items: PlatformRegistrationReviewItemDto[] }>
  > {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 25,
      maxLimit: 200,
    });
    const response = await platformApiClient.get<unknown>("/registrations", {
      ...options,
      params: { ...params, ...options?.params },
    });
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformRegistrationReviewItemSchema),
      response,
      "platformService.listRegistrationReviews"
    );
  },

  async getOverviewMetrics(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformOverviewMetricsDto>> {
    const response = await platformApiClient.get<unknown>("/overview", options);
    return validateApiResponse(
      platformOverviewMetricsSchema,
      response,
      "platformService.getOverviewMetrics"
    );
  },

  async getPlatformAnalytics(
    query?: PlatformAnalyticsQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformAnalyticsDto>> {
    const response = await platformApiClient.get<unknown>("/analytics", {
      ...options,
      params: {
        granularity: query?.granularity ?? "month",
        timezone: query?.timezone ?? "UTC",
        ...(query?.from ? { from: query.from } : {}),
        ...(query?.to ? { to: query.to } : {}),
        ...options?.params,
      },
    });
    return validateApiResponse(
      platformAnalyticsSchema,
      response,
      "platformService.getPlatformAnalytics"
    );
  },

  async getSystemMonitoring(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformSystemMonitoringDto>> {
    const response = await platformApiClient.get<unknown>(
      "/monitoring/health",
      options
    );
    return validateApiResponse(
      platformSystemMonitoringSchema,
      response,
      "platformService.getSystemMonitoring"
    );
  },

  async listAuditLogs(
    query?: ListPlatformAuditLogsQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: PlatformAuditLogItemDto[] }>> {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 25,
      maxLimit: 200,
    });
    const response = await platformApiClient.get<unknown>("/audit/logs", {
      ...options,
      params: { ...params, ...options?.params },
    });
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformAuditLogItemSchema),
      response,
      "platformService.listAuditLogs"
    );
  },

  async listApprovals(
    query?: ListPlatformApprovalsQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: PlatformApprovalItemDto[] }>> {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 25,
      maxLimit: 200,
    });
    const response = await platformApiClient.get<unknown>("/approvals", {
      ...options,
      params: { ...params, ...options?.params },
    });
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformApprovalItemSchema),
      response,
      "platformService.listApprovals"
    );
  },

  async listExceptions(
    query?: ListPlatformExceptionsQuery,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<{ items: PlatformOperationalExceptionItemDto[] }>
  > {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 25,
      maxLimit: 200,
    });
    const response = await platformApiClient.get<unknown>("/exceptions", {
      ...options,
      params: { ...params, ...options?.params },
    });
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformOperationalExceptionItemSchema),
      response,
      "platformService.listExceptions"
    );
  },

  async listSupportTickets(
    query?: ListPlatformSupportTicketsQuery,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<{ items: PlatformSupportTicketListItemDto[] }>
  > {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 25,
      maxLimit: 200,
    });
    const response = await platformApiClient.get<unknown>("/support/tickets", {
      ...options,
      params: { ...params, ...options?.params },
    });
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformSupportTicketListItemSchema),
      response,
      "platformService.listSupportTickets"
    );
  },

  async listPlansNormalized(
    query?: Pick<PlatformListQueryInput, "status">,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformPlanDto[]>> {
    const params = buildPlatformListQuery(query);
    const response = await platformApiClient.get<unknown>("/plans", {
      ...options,
      params: { ...params, ...options?.params },
    });
    return validateApiResponse(
      z.array(platformPlanDtoSchema),
      response,
      "platformService.listPlansNormalized"
    );
  },

  async listSubscriptions(
    query?: ListPlatformSubscriptionsQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: PlatformSubscriptionListItemDto[] }>> {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 25,
      maxLimit: 200,
    });
    const response = await platformApiClient.get<unknown>("/subscriptions", {
      ...options,
      params: { ...params, ...options?.params },
    });
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformSubscriptionListItemSchema),
      response,
      "platformService.listSubscriptions"
    );
  },

  async listPlatformUsers(
    query?: PlatformListQueryInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: PlatformUserSummaryDto[] }>> {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 25,
      maxLimit: 200,
    });
    const response = await platformApiClient.get<unknown>("/users", {
      ...options,
      params: { ...params, ...options?.params },
    });
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformUserSummarySchema),
      response,
      "platformService.listPlatformUsers"
    );
  },

  async getStudentsOversightAggregate(
    query?: Pick<PlatformListQueryInput, "page" | "limit">,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformOversightStudentsAggregateDto>> {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 50,
      maxLimit: 200,
    });
    const response = await platformApiClient.get<unknown>("/oversight/students", {
      ...options,
      params: { ...params, ...options?.params },
    });
    return validateApiResponse(
      platformOversightStudentsAggregateSchema,
      response,
      "platformService.getStudentsOversightAggregate"
    );
  },

  async getAcademicsOversightAggregate(
    query?: Pick<PlatformListQueryInput, "page" | "limit">,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformOversightAcademicsAggregateDto>> {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 50,
      maxLimit: 200,
    });
    const response = await platformApiClient.get<unknown>("/oversight/academics", {
      ...options,
      params: { ...params, ...options?.params },
    });
    return validateApiResponse(
      platformOversightAcademicsAggregateSchema,
      response,
      "platformService.getAcademicsOversightAggregate"
    );
  },

  async getExaminationsGovernanceAggregate(
    query?: Pick<PlatformListQueryInput, "page" | "limit">,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformOversightExaminationsAggregateDto>> {
    const params = buildPlatformListQuery(query, {
      defaultPage: 1,
      defaultLimit: 50,
      maxLimit: 200,
    });
    const response = await platformApiClient.get<unknown>(
      "/oversight/examinations",
      {
        ...options,
        params: { ...params, ...options?.params },
      }
    );
    return validateApiResponse(
      platformOversightExaminationsAggregateSchema,
      response,
      "platformService.getExaminationsGovernanceAggregate"
    );
  },

  async listSettings(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: PlatformSettingDto[] }>> {
    const response = await platformApiClient.get<unknown>("/settings", options);
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformSettingSchema),
      response,
      "platformService.listSettings"
    );
  },

  async updateSetting(
    key: string,
    payload: { value: Record<string, unknown>; description?: string },
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformSettingDto>> {
    const cleanKey = key.trim();
    const response = await platformApiClient.put<unknown>(
      `/settings/${encodeURIComponent(cleanKey)}`,
      payload,
      options
    );
    const validated = validateApiResponse(
      platformSettingSchema,
      response,
      "platformService.updateSetting"
    );
    platformQueryInvalidator.invalidate(platformQueryKeys.settings.all);
    return validated;
  },

  async generateInvoice(
    payload: GenerateInvoiceInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<Record<string, unknown>>> {
    const validPayload = validateRequestPayload(
      generateInvoiceInputSchema,
      payload,
      "platform invoice generation request"
    );
    const idempotencyKey =
      options?.idempotencyKey ?? generateIdempotencyKey("sa-inv");
    const response = await platformApiClient.post<unknown>(
      "/billing/invoices",
      validPayload,
      {
        ...options,
        idempotencyKey,
      }
    );
    const validated = validateApiResponse(
      z.record(z.string(), z.unknown()),
      response,
      "platformService.generateInvoice"
    );
    platformQueryInvalidator.invalidate(platformQueryKeys.overview());
    platformQueryInvalidator.invalidate(platformQueryKeys.subscriptions.all);
    return validated;
  },

  async exportAuditLogsCsv(
    query?: Omit<ListPlatformAuditLogsQuery, "page" | "limit">,
    options?: PlatformDownloadOptions
  ): Promise<PlatformFileDownloadResult> {
    const params = buildPlatformListQuery(query);
    const result = await platformApiClient.download("/audit/export", {
      ...options,
      responseType: options?.responseType ?? "text",
      params: { ...params, ...options?.params },
    });
    platformQueryInvalidator.invalidate(platformQueryKeys.audit.exports());
    return result;
  },

  async listAuditExports(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: PlatformAuditExportReceiptDto[] }>> {
    const response = await platformApiClient.get<unknown>("/audit/exports", options);
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformAuditExportReceiptSchema),
      response,
      "platformService.listAuditExports"
    );
  },
};
