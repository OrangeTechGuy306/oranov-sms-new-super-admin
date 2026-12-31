/**
 * Phase SA-08: Central Approvals & Operational Exceptions API Wrapper.
 *
 * Architectural guarantees:
 * - Routes ALL HTTP requests exclusively through the shared `platformApiClient`.
 * - Reuses SA-06 `platformCatalogApi.{listApprovals,getApprovalDetail,decideApproval,retryApprovalExecution}`
 *   with zero duplicate approval decision/retry HTTP implementations.
 * - Reuses Phase 87V exception enums & regexes strictly (without modifying
 *   read-only `billingApi.ts` / `billingContracts.ts`).
 * - Enforces `retries: 0` and `retryOnAuthRefresh: false` on every mutation.
 * - Never sends `category` or `search` to `GET /approvals` (rejected 422 server-side).
 * - Never calls generic approval endpoints for dedicated SA-07 financial categories.
 */

import { z } from "zod";
import { platformApiClient, type PlatformRequestOptions } from "./platformApiClient";
import {
  catalogApprovalItemSchema,
  platformCatalogApi,
  type CatalogApprovalDecision,
  type CatalogApprovalDetailResponse,
  type CatalogApprovalItem,
  type CatalogDecideApprovalResponse,
  type DecideApprovalRequest,
} from "./platformCatalogApi";
import type { PlatformApiResponse } from "./contracts";
import {
  BILLING_PAYMENT_SEARCH_REGEX,
  BILLING_SEARCH_REGEX,
  BILLING_SOURCE_RESOURCE_TYPE_REGEX,
  BILLING_UPPER_CODE_REGEX,
} from "./billingContracts";
import { platformQueryInvalidator, platformQueryKeys } from "./queryUtils";
import {
  GENERIC_APPROVAL_DEDICATED_BILLING_CATEGORIES,
  GENERIC_APPROVAL_SUBMITTABLE_CATEGORIES,
  PLATFORM_APPROVAL_STATUSES,
  PLATFORM_EXCEPTION_SEVERITIES,
  PLATFORM_EXCEPTION_SORT_FIELDS,
  PLATFORM_EXCEPTION_STATUSES,
  TENANT_SCOPED_APPROVAL_CATEGORIES,
  hasForbiddenExceptionContextKey,
  sanitizeExceptionContextForDisplay,
  type PlatformExceptionSeverity,
  type PlatformExceptionSortField,
  type PlatformExceptionStatus,
} from "@/lib/operations/operationsManagement";

export type {
  CatalogApprovalDecision,
  CatalogApprovalDetailResponse,
  CatalogApprovalItem,
  CatalogDecideApprovalResponse,
  DecideApprovalRequest,
};

export const OPERATIONS_ENDPOINTS = {
  approvals: "/approvals",
  approvalById: (id: string) => `/approvals/${encodeURIComponent(id)}`,
  approvalDecide: (id: string) => `/approvals/${encodeURIComponent(id)}/decide`,
  approvalRetryExecution: (id: string) =>
    `/approvals/${encodeURIComponent(id)}/retry-execution`,
  exceptions: "/exceptions",
  exceptionById: (id: string) => `/exceptions/${encodeURIComponent(id)}`,
} as const;

const uuidSchema = z.uuid("Expected a valid UUID.");
const isoDateTimeSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Expected valid ISO timestamp.");
const isoDateTimeNullableSchema = isoDateTimeSchema.nullable();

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

const safeMutationOptions = (
  options?: PlatformRequestOptions
): PlatformRequestOptions => ({
  signal: options?.signal,
  timeoutMs: options?.timeoutMs,
  requestId: options?.requestId,
  correlationId: options?.correlationId,
  headers: options?.headers,
  suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
  retries: 0,
  retryOnAuthRefresh: false,
});

function parseEnvelope<T>(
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

// ─── Strict Approval Submit Request Schemas (mirrors platform.schemas.ts) ────

export const featureOverrideApprovalPayloadSchema = z
  .object({
    tenantId: uuidSchema.optional(),
    targetType: z.enum(["MODULE", "FEATURE"]),
    targetKey: safeText(120, 2),
    effect: z.enum(["ALLOW", "DENY"]),
    startsAt: z.iso.datetime().nullable().optional(),
    expiresAt: z.iso.datetime().nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.startsAt && v.expiresAt && Date.parse(v.expiresAt) <= Date.parse(v.startsAt)) {
      ctx.addIssue({
        code: "custom",
        path: ["expiresAt"],
        message: "Expiry must be later than start time.",
      });
    }
  });

export const tenantLifecycleApprovalPayloadSchema = z
  .object({
    reason: safeText(500, 3).optional(),
    effectiveAt: z.iso.datetime().optional(),
    ticketId: uuidSchema.optional(),
    notes: safeText(1000).optional(),
  })
  .strict();

export const accessApprovalPayloadSchema = z
  .object({
    justification: safeText(500, 5),
    ticketId: uuidSchema.optional(),
    requestedDurationMinutes: z.number().int().min(5).max(480).optional(),
    requestedPermissions: z.array(safeText(120, 2)).max(50).optional(),
    notes: safeText(1000).optional(),
  })
  .strict();

export const exceptionalOperationPayloadSchema = z
  .object({
    operationCode: safeText(80, 2),
    justification: safeText(500, 5),
    ticketId: uuidSchema.optional(),
    notes: safeText(1000).optional(),
  })
  .strict();

export const submitApprovalRequestSchema = z
  .object({
    category: z.enum(GENERIC_APPROVAL_SUBMITTABLE_CATEGORIES),
    priority: z.enum(PLATFORM_EXCEPTION_SEVERITIES).default("MEDIUM"),
    tenantId: uuidSchema.optional(),
    resourceType: safeText(80, 2),
    resourceId: safeText(120, 1),
    title: safeText(200, 3),
    summary: safeText(2000, 3),
    payload: z.record(z.string(), z.unknown()).default({}),
    requiresDualApproval: z.boolean().optional(),
    assignedTo: uuidSchema.optional(),
    slaHours: z.number().int().min(1).max(720).default(24),
    expiresHours: z.number().int().min(1).max(2160).default(168),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (GENERIC_APPROVAL_DEDICATED_BILLING_CATEGORIES.has(val.category)) {
      ctx.addIssue({
        code: "custom",
        path: ["category"],
        message:
          "Billing approval categories must be submitted through their dedicated SA-07 workspace.",
      });
      return;
    }
    if (TENANT_SCOPED_APPROVAL_CATEGORIES.has(val.category) && !val.tenantId) {
      ctx.addIssue({
        code: "custom",
        path: ["tenantId"],
        message: `A target organization UUID is required for ${val.category}.`,
      });
    }
    let check:
      | ReturnType<typeof featureOverrideApprovalPayloadSchema.safeParse>
      | ReturnType<typeof tenantLifecycleApprovalPayloadSchema.safeParse>
      | ReturnType<typeof accessApprovalPayloadSchema.safeParse>
      | ReturnType<typeof exceptionalOperationPayloadSchema.safeParse>;

    switch (val.category) {
      case "FEATURE_OVERRIDE":
        check = featureOverrideApprovalPayloadSchema.safeParse(val.payload);
        if (
          check.success &&
          check.data.tenantId &&
          val.tenantId &&
          check.data.tenantId.toLowerCase() !== val.tenantId.toLowerCase()
        ) {
          ctx.addIssue({
            code: "custom",
            path: ["payload", "tenantId"],
            message: "payload.tenantId must match top-level tenantId.",
          });
        }
        break;
      case "TENANT_REGISTRATION":
      case "TENANT_ACTIVATION":
      case "TENANT_SUSPENSION":
      case "TENANT_REACTIVATION":
      case "TENANT_CANCELLATION":
      case "TENANT_CLOSURE":
        check = tenantLifecycleApprovalPayloadSchema.safeParse(val.payload);
        break;
      case "SUPPORT_ACCESS":
      case "BREAK_GLASS_ACCESS":
        check = accessApprovalPayloadSchema.safeParse(val.payload);
        break;
      case "EXCEPTIONAL_OPERATION":
        check = exceptionalOperationPayloadSchema.safeParse(val.payload);
        break;
    }
    if (!check.success) {
      const first = check.error.issues[0];
      ctx.addIssue({
        code: "custom",
        path: ["payload", ...(first?.path ?? [])],
        message: first?.message || `Invalid payload for ${val.category}.`,
      });
    }
  });

export type SubmitApprovalRequest = z.input<typeof submitApprovalRequestSchema>;

// ─── Strict Operational Exception Schemas (mirrors platform.schemas.ts) ─────

export const listExceptionsQuerySchema = z
  .object({
    page: z.number().int().min(1).max(10_000).default(1),
    limit: z.number().int().min(1).max(200).default(25),
    sortBy: z.enum(PLATFORM_EXCEPTION_SORT_FIELDS).default("createdAt"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
    status: z.enum(PLATFORM_EXCEPTION_STATUSES).optional(),
    severity: z.enum(PLATFORM_EXCEPTION_SEVERITIES).optional(),
    tenantId: uuidSchema.optional(),
    category: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(BILLING_UPPER_CODE_REGEX, "Invalid category code.")
      .transform((v) => v.toUpperCase())
      .optional(),
    exceptionCode: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(BILLING_UPPER_CODE_REGEX, "Invalid exception code.")
      .transform((v) => v.toUpperCase())
      .optional(),
    sourceResourceType: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(BILLING_SOURCE_RESOURCE_TYPE_REGEX, "Invalid resource type.")
      .optional(),
    sourceResourceId: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_PAYMENT_SEARCH_REGEX, "Invalid resource ID.")
      .optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(BILLING_SEARCH_REGEX, "Search contains unsupported characters.")
      .optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.from && val.to && Date.parse(val.from) > Date.parse(val.to)) {
      ctx.addIssue({
        code: "custom",
        path: ["from"],
        message: "from must be earlier than or equal to to.",
      });
    }
  });

export type ListExceptionsQueryInput = z.input<typeof listExceptionsQuerySchema>;

export const operationsPaginationMetaSchema = z
  .object({
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(200),
    totalPages: z.number().int().min(1),
    hasNextPage: z.boolean(),
    hasPreviousPage: z.boolean(),
  })
  .strip();

export type OperationsPaginationMeta = z.infer<
  typeof operationsPaginationMetaSchema
>;

export const operationalExceptionDtoSchema = z
  .object({
    id: uuidSchema,
    exceptionCode: z.string(),
    category: z.string(),
    severity: z.enum(PLATFORM_EXCEPTION_SEVERITIES),
    status: z.enum(PLATFORM_EXCEPTION_STATUSES),
    tenantId: uuidSchema.nullable(),
    sourceResourceType: z.string().nullable(),
    sourceResourceId: z.string().nullable(),
    title: z.string(),
    description: z.string(),
    context: z
      .record(z.string(), z.unknown())
      .default({})
      .transform((rec) => sanitizeExceptionContextForDisplay(rec)),
    assignedTo: uuidSchema.nullable(),
    slaDueAt: isoDateTimeNullableSchema,
    resolvedBy: uuidSchema.nullable(),
    resolvedAt: isoDateTimeNullableSchema,
    resolutionNotes: z.string().nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export type OperationalExceptionDto = z.infer<
  typeof operationalExceptionDtoSchema
>;

export const listExceptionsResponseSchema = z
  .object({
    items: z.array(operationalExceptionDtoSchema),
    meta: operationsPaginationMetaSchema,
  })
  .strip();

export type ListExceptionsResponse = z.infer<typeof listExceptionsResponseSchema>;

export const createExceptionRequestSchema = z
  .object({
    exceptionCode: safeText(64, 2),
    category: safeText(64, 2),
    severity: z.enum(PLATFORM_EXCEPTION_SEVERITIES).default("MEDIUM"),
    tenantId: uuidSchema.optional(),
    sourceResourceType: safeText(80, 1).optional(),
    sourceResourceId: safeText(120, 1).optional(),
    title: safeText(200, 3),
    description: safeText(2000, 3),
    context: z.record(z.string(), z.unknown()).default({}),
    assignedTo: uuidSchema.optional(),
    slaHours: z.number().int().min(1).max(720).default(24),
  })
  .strict()
  .superRefine((v, ctx) => {
    const forbiddenKey = hasForbiddenExceptionContextKey(v.context);
    if (forbiddenKey) {
      ctx.addIssue({
        code: "custom",
        path: ["context", forbiddenKey],
        message: `Context must not include sensitive key "${forbiddenKey}".`,
      });
    }
  });

export type CreateExceptionRequest = z.input<typeof createExceptionRequestSchema>;

export const updateExceptionRequestSchema = z
  .object({
    status: z.enum(PLATFORM_EXCEPTION_STATUSES).optional(),
    severity: z.enum(PLATFORM_EXCEPTION_SEVERITIES).optional(),
    assignedTo: uuidSchema.nullable().optional(),
    resolutionNotes: safeText(2000).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      v.status === undefined &&
      v.severity === undefined &&
      v.assignedTo === undefined &&
      v.resolutionNotes === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: "Provide at least one field to update.",
      });
    }
  });

export type UpdateExceptionRequest = z.input<typeof updateExceptionRequestSchema>;

// ─── API Client Methods ──────────────────────────────────────────────────────

export const platformOperationsApi = {
  // ── Approvals (reuses SA-06 platformCatalogApi wherever already defined) ──
  async listApprovals(
    query: {
      page?: number;
      limit?: number;
      status?: string;
      tenantId?: string;
    } = {},
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: CatalogApprovalItem[] }>> {
    const statusParam =
      query.status && query.status !== "all"
        ? z.enum(PLATFORM_APPROVAL_STATUSES).parse(query.status)
        : undefined;
    return platformCatalogApi.listApprovals(
      {
        page: query.page,
        limit: query.limit,
        status: statusParam,
        tenantId: query.tenantId,
      },
      options
    );
  },

  async getApprovalDetail(
    approvalId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogApprovalDetailResponse>> {
    return platformCatalogApi.getApprovalDetail(approvalId, options);
  },

  /**
   * POST /api/platform/v1/approvals
   * Note (TD-SA08-003): Backend lacks Idempotency-Key support on submission.
   * Enforces retries: 0 and retryOnAuthRefresh: false.
   */
  async submitApproval(
    payload: SubmitApprovalRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CatalogApprovalItem>> {
    const validBody = submitApprovalRequestSchema.parse(payload);
    const response = await platformApiClient.post<unknown>(
      OPERATIONS_ENDPOINTS.approvals,
      validBody,
      safeMutationOptions(options)
    );
    const validated = parseEnvelope(
      catalogApprovalItemSchema,
      response,
      "platformOperationsApi.submitApproval"
    );
    platformQueryInvalidator.invalidate(platformQueryKeys.overview());
    platformQueryInvalidator.invalidate(platformQueryKeys.audit.all);
    return validated;
  },

  async decideApproval(
    approvalId: string,
    payload: DecideApprovalRequest,
    options?: { idempotencyKey?: string; signal?: AbortSignal }
  ) {
    const result = await platformCatalogApi.decideApproval(
      approvalId,
      payload,
      options
    );
    platformQueryInvalidator.invalidate(platformQueryKeys.overview());
    platformQueryInvalidator.invalidate(platformQueryKeys.audit.all);
    return result;
  },

  async retryApprovalExecution(
    approvalId: string,
    options?: PlatformRequestOptions
  ) {
    const result = await platformCatalogApi.retryApprovalExecution(
      approvalId,
      options
    );
    platformQueryInvalidator.invalidate(platformQueryKeys.overview());
    platformQueryInvalidator.invalidate(platformQueryKeys.audit.all);
    return result;
  },

  // ── Operational Exceptions ─────────────────────────────────────────────────
  async listExceptions(
    query: ListExceptionsQueryInput = {},
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<ListExceptionsResponse>> {
    const validQuery = listExceptionsQuerySchema.parse(query);
    const params: Record<string, string | number> = {
      page: validQuery.page,
      limit: validQuery.limit,
      sortBy: validQuery.sortBy,
      sortOrder: validQuery.sortOrder,
    };
    if (validQuery.status) params.status = validQuery.status;
    if (validQuery.severity) params.severity = validQuery.severity;
    if (validQuery.tenantId) params.tenantId = validQuery.tenantId.toLowerCase();
    if (validQuery.category) params.category = validQuery.category;
    if (validQuery.exceptionCode) params.exceptionCode = validQuery.exceptionCode;
    if (validQuery.sourceResourceType) {
      params.sourceResourceType = validQuery.sourceResourceType;
    }
    if (validQuery.sourceResourceId) {
      params.sourceResourceId = validQuery.sourceResourceId;
    }
    if (validQuery.search) params.search = validQuery.search;
    if (validQuery.from) params.from = validQuery.from;
    if (validQuery.to) params.to = validQuery.to;

    const response = await platformApiClient.get<unknown>(
      OPERATIONS_ENDPOINTS.exceptions,
      {
        ...options,
        params: { ...params, ...options?.params },
      }
    );
    return parseEnvelope(
      listExceptionsResponseSchema,
      response,
      "platformOperationsApi.listExceptions"
    );
  },

  /**
   * POST /api/platform/v1/exceptions
   * Note (TD-SA08-003): Backend lacks Idempotency-Key support on creation.
   */
  async createException(
    payload: CreateExceptionRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<OperationalExceptionDto>> {
    const validBody = createExceptionRequestSchema.parse(payload);
    const response = await platformApiClient.post<unknown>(
      OPERATIONS_ENDPOINTS.exceptions,
      validBody,
      safeMutationOptions(options)
    );
    const validated = parseEnvelope(
      operationalExceptionDtoSchema,
      response,
      "platformOperationsApi.createException"
    );
    platformQueryInvalidator.invalidate(platformQueryKeys.overview());
    platformQueryInvalidator.invalidate(platformQueryKeys.audit.all);
    return validated;
  },

  /**
   * PATCH /api/platform/v1/exceptions/:id
   * Row-locked update on backend (`FOR UPDATE`). No `If-Match` or `Idempotency-Key`.
   */
  async updateException(
    exceptionId: string,
    payload: UpdateExceptionRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<OperationalExceptionDto>> {
    const validId = uuidSchema.parse(exceptionId.trim()).toLowerCase();
    const validBody = updateExceptionRequestSchema.parse(payload);
    const response = await platformApiClient.patch<unknown>(
      OPERATIONS_ENDPOINTS.exceptionById(validId),
      validBody,
      safeMutationOptions(options)
    );
    const validated = parseEnvelope(
      operationalExceptionDtoSchema,
      response,
      "platformOperationsApi.updateException"
    );
    platformQueryInvalidator.invalidate(platformQueryKeys.overview());
    platformQueryInvalidator.invalidate(platformQueryKeys.audit.all);
    return validated;
  },
} as const;

export type {
  PlatformExceptionSeverity,
  PlatformExceptionSortField,
  PlatformExceptionStatus,
};
