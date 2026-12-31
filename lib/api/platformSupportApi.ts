/**
 * Phase SA-09: Support Desk, SLA Policies & Time-Bound Support Access Grants API Client.
 *
 * Architectural guarantees:
 * - Routes ALL HTTP requests exclusively through the shared `platformApiClient`.
 * - Zero direct global HTTP calls, zero duplicate HTTP/auth/CSRF clients.
 * - Strict Zod request validation (rejecting unsupported/extra keys and invalid values).
 * - `.strip()` response schemas so unexpected secrets or credential fields are dropped.
 * - Enforces `retries: 0` and `retryOnAuthRefresh: false` on every mutation.
 * - Always requires an explicit valid tenant permission key on
 *   `inspectTenantViaTicketGrant` (workaround for backend default bug `TD-SA09-001`).
 * - Never sends unsupported `priority` or ignored `search` query params to
 *   `GET /support/tickets`.
 */

import { z } from "zod";
import { platformApiClient, type PlatformRequestOptions } from "./platformApiClient";
import type { PlatformApiResponse } from "./contracts";
import {
  MAX_SUPPORT_GRANT_DURATION_MINUTES,
  MAX_SUPPORT_GRANT_PERMISSIONS,
  MIN_SUPPORT_GRANT_DURATION_MINUTES,
  SUPPORT_ACCESS_AUDIT_ACTIONS,
  SUPPORT_ACCESS_SCOPES,
  SUPPORT_ACCESS_STATUSES,
  SUPPORT_MESSAGE_VISIBILITIES,
  SUPPORT_TICKET_CATEGORIES,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_SEVERITIES,
  SUPPORT_TICKET_STATUSES,
  validateGrantPermissionKey,
} from "@/lib/support/supportManagement";

export const SUPPORT_API_ENDPOINTS = {
  slaPolicies: "/support/sla-policies",
  tickets: "/support/tickets",
  ticketById: (id: string) => `/support/tickets/${encodeURIComponent(id)}`,
  ticketMessages: (id: string) =>
    `/support/tickets/${encodeURIComponent(id)}/messages`,
  ticketInspect: (id: string) =>
    `/support/tickets/${encodeURIComponent(id)}/inspect`,
  supportAccess: "/rbac/support-access",
  supportAccessApprove: (grantId: string) =>
    `/rbac/support-access/${encodeURIComponent(grantId)}/approve`,
  supportAccessReject: (grantId: string) =>
    `/rbac/support-access/${encodeURIComponent(grantId)}/reject`,
  supportAccessRevoke: (grantId: string) =>
    `/rbac/support-access/${encodeURIComponent(grantId)}/revoke`,
  rbacTenantSupportInspect: (tenantId: string) =>
    `/rbac/tenants/${encodeURIComponent(tenantId)}/support-inspect`,
  rbacAuditLogs: "/rbac/audit-logs",
  rbacPermissions: "/rbac/permissions",
} as const;

// ─── Shared Validation Helpers ───────────────────────────────────────────────

const uuidSchema = z.uuid("Expected a valid UUID.");
const isoDateTimeSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Expected valid ISO timestamp.");
const isoDateTimeNullableSchema = isoDateTimeSchema.nullable();

const hasNoDisallowedControlChars = (value: string, allowNewlines = false): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (allowNewlines && (code === 0x0a || code === 0x0d || code === 0x09)) {
      continue;
    }
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return true;
};

const singleLineText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .refine(
      (v) => hasNoDisallowedControlChars(v, false),
      "Control characters are not allowed."
    )
    .pipe(z.string().min(min).max(max));

const multiLineText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .refine(
      (v) => hasNoDisallowedControlChars(v, true),
      "Unsupported control characters are not allowed."
    )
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

function parseRequest<T>(schema: z.ZodType<T>, input: unknown, label: string): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(
      `Invalid ${label} request: ${first?.path.join(".") || "input"} ${first?.message || "validation failed"}.`
    );
  }
  return parsed.data;
}

function parseResponse<T>(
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

// ─── Response Schemas (.strip() drops unexpected fields) ─────────────────────

export const platformSlaPolicySchema = z
  .object({
    id: z.string().min(1),
    priority: z.enum(SUPPORT_TICKET_PRIORITIES),
    firstResponseMinutes: z.number().int().min(1),
    resolutionMinutes: z.number().int().min(1),
    escalationAfterMinutes: z.number().int().min(1),
    isActive: z.boolean(),
    updatedBy: z.string().nullable().optional(),
    createdAt: isoDateTimeSchema.optional(),
    updatedAt: isoDateTimeSchema.optional(),
  })
  .strip();

export type PlatformSlaPolicyDto = z.infer<typeof platformSlaPolicySchema>;

export const platformSupportTicketRecordSchema = z
  .object({
    id: z.string().min(1),
    ticketNumber: z.string().min(1),
    tenantId: z.string().min(1),
    createdByPool: z.string().optional(),
    createdByUserId: z.string().optional(),
    requesterEmail: z.string().nullable().optional(),
    category: z.string().min(1),
    subject: z.string().min(1),
    description: z.string().optional(),
    priority: z.string().min(1),
    severity: z.string().min(1),
    status: z.string().min(1),
    assignedTo: z.string().nullable().optional(),
    escalatedTo: z.string().nullable().optional(),
    supportAccessGrantId: z.string().nullable().optional(),
    firstResponseDueAt: isoDateTimeSchema.optional(),
    firstRespondedAt: isoDateTimeNullableSchema.optional(),
    resolutionDueAt: isoDateTimeSchema.optional(),
    resolvedAt: isoDateTimeNullableSchema.optional(),
    closedAt: isoDateTimeNullableSchema.optional(),
    reopenedCount: z.number().int().min(0).optional(),
    csatScore: z.number().int().min(1).max(5).nullable().optional(),
    csatComment: z.string().nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export type PlatformSupportTicketRecordDto = z.infer<
  typeof platformSupportTicketRecordSchema
>;

export const platformSupportTicketDirectoryItemSchema = z
  .object({
    ticket: platformSupportTicketRecordSchema,
    organizationName: z.string().min(1),
  })
  .strip();

export type PlatformSupportTicketDirectoryItemDto = z.infer<
  typeof platformSupportTicketDirectoryItemSchema
>;

export const platformSupportTicketMessageSchema = z
  .object({
    id: z.string().min(1),
    ticketId: z.string().min(1),
    tenantId: z.string().min(1),
    senderPool: z.string().min(1),
    senderUserId: z.string().min(1),
    visibility: z.enum(SUPPORT_MESSAGE_VISIBILITIES),
    body: z.string(),
    createdAt: isoDateTimeSchema,
  })
  .strip();

export type PlatformSupportTicketMessageDto = z.infer<
  typeof platformSupportTicketMessageSchema
>;

export const platformSupportTicketEventSchema = z
  .object({
    id: z.string().min(1),
    ticketId: z.string().min(1),
    tenantId: z.string().min(1),
    actorPool: z.string().min(1),
    actorUserId: z.string().min(1),
    eventType: z.string().min(1),
    details: z.record(z.string(), z.unknown()).default({}),
    createdAt: isoDateTimeSchema,
  })
  .strip();

export type PlatformSupportTicketEventDto = z.infer<
  typeof platformSupportTicketEventSchema
>;

export const platformSupportTicketDetailSchema = z
  .object({
    ticket: platformSupportTicketRecordSchema,
    messages: z.array(platformSupportTicketMessageSchema),
    events: z.array(platformSupportTicketEventSchema),
  })
  .strip();

export type PlatformSupportTicketDetailDto = z.infer<
  typeof platformSupportTicketDetailSchema
>;

export const supportAccessGrantSchema = z
  .object({
    id: z.string().min(1),
    supportUserId: z.string().min(1),
    targetTenantId: z.string().min(1),
    ticketReference: z.string().min(1),
    reason: z.string(),
    allowedPermissions: z.array(z.string()),
    scope: z.enum(SUPPORT_ACCESS_SCOPES),
    campusId: z.string().nullable().optional(),
    status: z.enum(SUPPORT_ACCESS_STATUSES),
    requiresApproval: z.boolean(),
    requestedBy: z.string().min(1),
    approvedBy: z.string().nullable().optional(),
    approvedAt: isoDateTimeNullableSchema.optional(),
    rejectedBy: z.string().nullable().optional(),
    rejectedAt: isoDateTimeNullableSchema.optional(),
    rejectionReason: z.string().nullable().optional(),
    startsAt: isoDateTimeSchema,
    expiresAt: isoDateTimeSchema,
    revokedBy: z.string().nullable().optional(),
    revokedAt: isoDateTimeNullableSchema.optional(),
    revocationReason: z.string().nullable().optional(),
    lastUsedAt: isoDateTimeNullableSchema.optional(),
    useCount: z.number().int().min(0),
    createdAt: isoDateTimeSchema,
  })
  .strip();

export type SupportAccessGrantDto = z.infer<typeof supportAccessGrantSchema>;

export const supportAccessGrantListSchema = z
  .object({
    grants: z.array(supportAccessGrantSchema),
    total: z.number().int().min(0),
  })
  .strip();

export const supportAccessGrantEnvelopeSchema = z
  .object({
    grant: supportAccessGrantSchema,
  })
  .strip();

export const tenantInspectionViaTicketSchema = z
  .object({
    ticketId: z.string().min(1),
    ticketNumber: z.string().min(1),
    grantId: z.string().min(1),
    grantExpiresAt: isoDateTimeSchema,
    sensitivePermissionVerified: z.boolean(),
    tenant: z
      .object({
        id: z.string().min(1),
        name: z.string().min(1),
        slug: z.string().min(1),
        lifecycleStatus: z.string().min(1),
        institutionType: z.string().nullable().optional(),
      })
      .strip()
      .nullable(),
    subscription: z
      .object({
        planId: z.string().min(1),
        billingCycle: z.string().min(1),
        trialEndsAt: isoDateTimeNullableSchema.optional(),
        graceEndsAt: isoDateTimeNullableSchema.optional(),
      })
      .strip()
      .nullable(),
  })
  .strip();

export type TenantInspectionViaTicketDto = z.infer<
  typeof tenantInspectionViaTicketSchema
>;

export const tenantInspectionViaRbacSchema = z
  .object({
    supportGrant: z
      .object({
        id: z.string().min(1),
        ticketReference: z.string().min(1),
        expiresAt: isoDateTimeSchema,
        scope: z.enum(SUPPORT_ACCESS_SCOPES),
        campusId: z.string().nullable().optional(),
        useCount: z.number().int().min(0),
      })
      .strip(),
    tenantRoleCount: z.number().int().min(0),
  })
  .strip();

export type TenantInspectionViaRbacDto = z.infer<
  typeof tenantInspectionViaRbacSchema
>;

export const supportAccessAuditLogEntrySchema = z
  .object({
    id: z.string().min(1),
    tenantId: z.string().nullable().optional(),
    campusId: z.string().nullable().optional(),
    actorUserId: z.string().nullable().optional(),
    targetUserId: z.string().nullable().optional(),
    targetSupportGrantId: z.string().nullable().optional(),
    action: z.string().min(1),
    permissionKey: z.string().nullable().optional(),
    scope: z.string().nullable().optional(),
    reason: z.string().nullable().optional(),
    correlationId: z.string().nullable().optional(),
    previousState: z.record(z.string(), z.unknown()).nullable().optional(),
    newState: z.record(z.string(), z.unknown()).nullable().optional(),
    createdAt: isoDateTimeSchema,
  })
  .strip();

export type SupportAccessAuditLogEntryDto = z.infer<
  typeof supportAccessAuditLogEntrySchema
>;

export const rbacPermissionCatalogItemSchema = z
  .object({
    key: z.string().min(1),
    name: z.string().optional(),
    description: z.string().optional(),
    pool: z.string().optional(),
    scope: z.string().optional(),
    sensitivity: z.string().optional(),
  })
  .strip();

export type RbacPermissionCatalogItemDto = z.infer<
  typeof rbacPermissionCatalogItemSchema
>;

// ─── Strict Request Schemas (mirror backend Zod schemas 1:1) ───────────────

export const listSupportTicketsRequestSchema = z
  .object({
    page: z.number().int().min(1).max(10000).default(1),
    limit: z.number().int().min(1).max(200).default(25),
    status: z.enum(SUPPORT_TICKET_STATUSES).optional(),
    tenantId: uuidSchema.optional(),
  })
  .strict();

export type ListSupportTicketsRequest = z.input<
  typeof listSupportTicketsRequestSchema
>;

export const createSupportTicketRequestSchema = z
  .object({
    tenantId: uuidSchema,
    category: z.enum(SUPPORT_TICKET_CATEGORIES).default("GENERAL"),
    subject: singleLineText(3, 240),
    description: multiLineText(5, 5000),
    priority: z.enum(SUPPORT_TICKET_PRIORITIES).default("MEDIUM"),
    severity: z.enum(SUPPORT_TICKET_SEVERITIES).default("MEDIUM"),
    supportAccessGrantId: uuidSchema.optional(),
  })
  .strict();

export type CreateSupportTicketRequest = z.input<
  typeof createSupportTicketRequestSchema
>;

export const updateSupportTicketRequestSchema = z
  .object({
    status: z.enum(SUPPORT_TICKET_STATUSES).optional(),
    priority: z.enum(SUPPORT_TICKET_PRIORITIES).optional(),
    assignedTo: uuidSchema.nullable().optional(),
    escalatedTo: uuidSchema.nullable().optional(),
    supportAccessGrantId: uuidSchema.nullable().optional(),
    reason: singleLineText(0, 500).optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.status !== undefined ||
      v.priority !== undefined ||
      v.assignedTo !== undefined ||
      v.escalatedTo !== undefined ||
      v.supportAccessGrantId !== undefined ||
      v.reason !== undefined,
    "At least one updatable ticket field is required."
  );

export type UpdateSupportTicketRequest = z.input<
  typeof updateSupportTicketRequestSchema
>;

export const replySupportTicketRequestSchema = z
  .object({
    visibility: z.enum(SUPPORT_MESSAGE_VISIBILITIES),
    body: multiLineText(1, 5000),
  })
  .strict();

export type ReplySupportTicketRequest = z.input<
  typeof replySupportTicketRequestSchema
>;

export const upsertSlaPolicyRequestSchema = z
  .object({
    priority: z.enum(SUPPORT_TICKET_PRIORITIES),
    firstResponseMinutes: z.number().int().min(1).max(10080),
    resolutionMinutes: z.number().int().min(5).max(43200),
    escalationAfterMinutes: z.number().int().min(5).max(43200),
    isActive: z.boolean().default(true),
  })
  .strict()
  .refine(
    (v) => v.resolutionMinutes >= v.firstResponseMinutes,
    {
      path: ["resolutionMinutes"],
      message: "resolutionMinutes must be greater than or equal to firstResponseMinutes.",
    }
  );

export type UpsertSlaPolicyRequest = z.input<typeof upsertSlaPolicyRequestSchema>;

export const listSupportAccessGrantsRequestSchema = z
  .object({
    targetTenantId: uuidSchema.optional(),
    supportUserId: uuidSchema.optional(),
  })
  .strict();

export type ListSupportAccessGrantsRequest = z.input<
  typeof listSupportAccessGrantsRequestSchema
>;

export const requestSupportAccessRequestSchema = z
  .object({
    supportUserId: uuidSchema,
    targetTenantId: uuidSchema,
    ticketReference: singleLineText(3, 120),
    reason: multiLineText(5, 500),
    allowedPermissions: z
      .array(z.string().trim().toLowerCase())
      .min(1, "Select at least one explicit tenant permission.")
      .max(MAX_SUPPORT_GRANT_PERMISSIONS)
      .superRefine((keys, ctx) => {
        const seen = new Set<string>();
        keys.forEach((k, idx) => {
          const err = validateGrantPermissionKey(k);
          if (err) {
            ctx.addIssue({ code: "custom", path: [idx], message: err });
          }
          if (seen.has(k)) {
            ctx.addIssue({
              code: "custom",
              path: [idx],
              message: `Duplicate permission key "${k}".`,
            });
          }
          seen.add(k);
        });
      }),
    scope: z.enum(SUPPORT_ACCESS_SCOPES).default("TENANT"),
    campusId: uuidSchema.nullable().optional(),
    durationMinutes: z
      .number()
      .int()
      .min(MIN_SUPPORT_GRANT_DURATION_MINUTES)
      .max(MAX_SUPPORT_GRANT_DURATION_MINUTES)
      .default(60),
    requiresApproval: z.literal(true).default(true),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.scope === "CAMPUS" && !val.campusId) {
      ctx.addIssue({
        code: "custom",
        path: ["campusId"],
        message: "campusId is required when scope is CAMPUS.",
      });
    }
    if (val.scope === "TENANT" && val.campusId) {
      ctx.addIssue({
        code: "custom",
        path: ["campusId"],
        message: "campusId must not be supplied for TENANT scope.",
      });
    }
  });

export type RequestSupportAccessRequest = z.input<
  typeof requestSupportAccessRequestSchema
>;

export const approveSupportAccessRequestSchema = z
  .object({
    reason: singleLineText(0, 500).optional(),
  })
  .strict();

export const rejectOrRevokeSupportAccessRequestSchema = z
  .object({
    reason: multiLineText(3, 500),
  })
  .strict();

export const inspectTicketGrantParamsSchema = z
  .object({
    permission: z
      .string()
      .trim()
      .toLowerCase()
      .superRefine((val, ctx) => {
        const err = validateGrantPermissionKey(val);
        if (err) {
          ctx.addIssue({ code: "custom", message: err });
        }
      }),
    campusId: uuidSchema.optional(),
  })
  .strict();

export type InspectTicketGrantParams = z.input<
  typeof inspectTicketGrantParamsSchema
>;

// ─── API Client Methods ──────────────────────────────────────────────────────

export const platformSupportApi = {
  async listTickets(
    query?: ListSupportTicketsRequest,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<{ items: PlatformSupportTicketDirectoryItemDto[] }>
  > {
    const validated = parseRequest(
      listSupportTicketsRequestSchema,
      query ?? {},
      "listSupportTickets"
    );
    const params: Record<string, string | number> = {
      page: validated.page,
      limit: validated.limit,
    };
    if (validated.status) params.status = validated.status;
    if (validated.tenantId) params.tenantId = validated.tenantId;

    const response = await platformApiClient.get<unknown>(
      SUPPORT_API_ENDPOINTS.tickets,
      {
        ...options,
        suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
        params,
      }
    );
    return parseResponse(
      z
        .object({ items: z.array(platformSupportTicketDirectoryItemSchema) })
        .strip(),
      response,
      "listSupportTickets"
    );
  },

  async getTicketDetail(
    ticketId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformSupportTicketDetailDto>> {
    const id = parseRequest(uuidSchema, ticketId, "ticketId");
    const response = await platformApiClient.get<unknown>(
      SUPPORT_API_ENDPOINTS.ticketById(id),
      {
        ...options,
        suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
      }
    );
    return parseResponse(
      platformSupportTicketDetailSchema,
      response,
      "getTicketDetail"
    );
  },

  async createTicket(
    input: CreateSupportTicketRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformSupportTicketRecordDto>> {
    const payload = parseRequest(
      createSupportTicketRequestSchema,
      input,
      "createTicket"
    );
    const response = await platformApiClient.post<unknown>(
      SUPPORT_API_ENDPOINTS.tickets,
      payload,
      safeMutationOptions(options)
    );
    return parseResponse(
      platformSupportTicketRecordSchema,
      response,
      "createTicket"
    );
  },

  async updateTicket(
    ticketId: string,
    patch: UpdateSupportTicketRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformSupportTicketRecordDto>> {
    const id = parseRequest(uuidSchema, ticketId, "ticketId");
    const payload = parseRequest(
      updateSupportTicketRequestSchema,
      patch,
      "updateTicket"
    );
    const response = await platformApiClient.patch<unknown>(
      SUPPORT_API_ENDPOINTS.ticketById(id),
      payload,
      safeMutationOptions(options)
    );
    return parseResponse(
      platformSupportTicketRecordSchema,
      response,
      "updateTicket"
    );
  },

  async addTicketMessage(
    ticketId: string,
    input: ReplySupportTicketRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformSupportTicketMessageDto>> {
    const id = parseRequest(uuidSchema, ticketId, "ticketId");
    const payload = parseRequest(
      replySupportTicketRequestSchema,
      input,
      "addTicketMessage"
    );
    const response = await platformApiClient.post<unknown>(
      SUPPORT_API_ENDPOINTS.ticketMessages(id),
      payload,
      safeMutationOptions(options)
    );
    return parseResponse(
      platformSupportTicketMessageSchema,
      response,
      "addTicketMessage"
    );
  },

  async listSlaPolicies(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: PlatformSlaPolicyDto[] }>> {
    const response = await platformApiClient.get<unknown>(
      SUPPORT_API_ENDPOINTS.slaPolicies,
      {
        ...options,
        suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
      }
    );
    return parseResponse(
      z.object({ items: z.array(platformSlaPolicySchema) }).strip(),
      response,
      "listSlaPolicies"
    );
  },

  async upsertSlaPolicy(
    input: UpsertSlaPolicyRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformSlaPolicyDto>> {
    const payload = parseRequest(
      upsertSlaPolicyRequestSchema,
      input,
      "upsertSlaPolicy"
    );
    const response = await platformApiClient.put<unknown>(
      SUPPORT_API_ENDPOINTS.slaPolicies,
      payload,
      safeMutationOptions(options)
    );
    return parseResponse(platformSlaPolicySchema, response, "upsertSlaPolicy");
  },

  async listSupportAccessGrants(
    filters?: ListSupportAccessGrantsRequest,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<{ grants: SupportAccessGrantDto[]; total: number }>
  > {
    const validated = parseRequest(
      listSupportAccessGrantsRequestSchema,
      filters ?? {},
      "listSupportAccessGrants"
    );
    const params: Record<string, string> = {};
    if (validated.targetTenantId) params.targetTenantId = validated.targetTenantId;
    if (validated.supportUserId) params.supportUserId = validated.supportUserId;

    const response = await platformApiClient.get<unknown>(
      SUPPORT_API_ENDPOINTS.supportAccess,
      {
        ...options,
        suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
        params,
      }
    );
    return parseResponse(
      supportAccessGrantListSchema,
      response,
      "listSupportAccessGrants"
    );
  },

  async requestSupportAccessGrant(
    input: RequestSupportAccessRequest,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ grant: SupportAccessGrantDto }>> {
    const payload = parseRequest(
      requestSupportAccessRequestSchema,
      input,
      "requestSupportAccessGrant"
    );
    const response = await platformApiClient.post<unknown>(
      SUPPORT_API_ENDPOINTS.supportAccess,
      payload,
      safeMutationOptions(options)
    );
    return parseResponse(
      supportAccessGrantEnvelopeSchema,
      response,
      "requestSupportAccessGrant"
    );
  },

  async approveSupportAccessGrant(
    grantId: string,
    reason?: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ grant: SupportAccessGrantDto }>> {
    const id = parseRequest(uuidSchema, grantId, "grantId");
    const payload = parseRequest(
      approveSupportAccessRequestSchema,
      reason && reason.trim().length > 0 ? { reason } : {},
      "approveSupportAccessGrant"
    );
    const response = await platformApiClient.post<unknown>(
      SUPPORT_API_ENDPOINTS.supportAccessApprove(id),
      payload,
      safeMutationOptions(options)
    );
    return parseResponse(
      supportAccessGrantEnvelopeSchema,
      response,
      "approveSupportAccessGrant"
    );
  },

  async rejectSupportAccessGrant(
    grantId: string,
    reason: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ grant: SupportAccessGrantDto }>> {
    const id = parseRequest(uuidSchema, grantId, "grantId");
    const payload = parseRequest(
      rejectOrRevokeSupportAccessRequestSchema,
      { reason },
      "rejectSupportAccessGrant"
    );
    const response = await platformApiClient.post<unknown>(
      SUPPORT_API_ENDPOINTS.supportAccessReject(id),
      payload,
      safeMutationOptions(options)
    );
    return parseResponse(
      supportAccessGrantEnvelopeSchema,
      response,
      "rejectSupportAccessGrant"
    );
  },

  async revokeSupportAccessGrant(
    grantId: string,
    reason: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ grant: SupportAccessGrantDto }>> {
    const id = parseRequest(uuidSchema, grantId, "grantId");
    const payload = parseRequest(
      rejectOrRevokeSupportAccessRequestSchema,
      { reason },
      "revokeSupportAccessGrant"
    );
    const response = await platformApiClient.post<unknown>(
      SUPPORT_API_ENDPOINTS.supportAccessRevoke(id),
      payload,
      safeMutationOptions(options)
    );
    return parseResponse(
      supportAccessGrantEnvelopeSchema,
      response,
      "revokeSupportAccessGrant"
    );
  },

  /**
   * Exercises an active time-bound support grant linked to a ticket's tenant.
   * Always sends an explicit registered tenant permission key (workaround for
   * `TD-SA09-001` where backend defaults omitted `?permission=` to unregistered
   * `"organizations.view"`).
   * Single-shot audited read — NOT a persistent server session.
   */
  async inspectTenantViaTicketGrant(
    ticketId: string,
    params: InspectTicketGrantParams,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<TenantInspectionViaTicketDto>> {
    const id = parseRequest(uuidSchema, ticketId, "ticketId");
    const query = parseRequest(
      inspectTicketGrantParamsSchema,
      params,
      "inspectTenantViaTicketGrant"
    );
    const requestParams: Record<string, string> = {
      permission: query.permission,
    };
    if (query.campusId) {
      requestParams.campusId = query.campusId;
    }

    const response = await platformApiClient.get<unknown>(
      SUPPORT_API_ENDPOINTS.ticketInspect(id),
      {
        ...options,
        suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
        retries: 0,
        retryOnAuthRefresh: false,
        params: requestParams,
      }
    );
    return parseResponse(
      tenantInspectionViaTicketSchema,
      response,
      "inspectTenantViaTicketGrant"
    );
  },

  /** Optional RBAC-level grant check covering `roles.view`. */
  async inspectTenantViaSupportGrant(
    tenantId: string,
    campusId?: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<TenantInspectionViaRbacDto>> {
    const id = parseRequest(uuidSchema, tenantId, "tenantId");
    const requestParams: Record<string, string> = {};
    if (campusId !== undefined && campusId.trim().length > 0) {
      requestParams.campusId = parseRequest(uuidSchema, campusId, "campusId");
    }
    const response = await platformApiClient.get<unknown>(
      SUPPORT_API_ENDPOINTS.rbacTenantSupportInspect(id),
      {
        ...options,
        suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
        retries: 0,
        retryOnAuthRefresh: false,
        params: requestParams,
      }
    );
    return parseResponse(
      tenantInspectionViaRbacSchema,
      response,
      "inspectTenantViaSupportGrant"
    );
  },

  async listSupportAccessAuditLogs(
    params: {
      action: (typeof SUPPORT_ACCESS_AUDIT_ACTIONS)[number];
      targetUserId?: string;
      limit?: number;
    },
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<{ logs: SupportAccessAuditLogEntryDto[]; total: number }>
  > {
    const validated = parseRequest(
      z
        .object({
          action: z.enum(SUPPORT_ACCESS_AUDIT_ACTIONS),
          targetUserId: uuidSchema.optional(),
          limit: z.number().int().min(1).max(200).default(50),
        })
        .strict(),
      params,
      "listSupportAccessAuditLogs"
    );
    const requestParams: Record<string, string | number> = {
      action: validated.action,
      limit: validated.limit,
    };
    if (validated.targetUserId) {
      requestParams.targetUserId = validated.targetUserId;
    }

    const response = await platformApiClient.get<unknown>(
      SUPPORT_API_ENDPOINTS.rbacAuditLogs,
      {
        ...options,
        suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
        params: requestParams,
      }
    );
    return parseResponse(
      z
        .object({
          logs: z.array(supportAccessAuditLogEntrySchema),
          total: z.number().int().min(0),
        })
        .strip(),
      response,
      "listSupportAccessAuditLogs"
    );
  },

  async listTenantPermissionCatalog(
    search?: string,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<{
      permissions: RbacPermissionCatalogItemDto[];
      total: number;
    }>
  > {
    const requestParams: Record<string, string> = { pool: "TENANT" };
    if (search && search.trim().length > 0) {
      requestParams.search = search.trim().slice(0, 120);
    }
    const response = await platformApiClient.get<unknown>(
      SUPPORT_API_ENDPOINTS.rbacPermissions,
      {
        ...options,
        suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
        params: requestParams,
      }
    );
    return parseResponse(
      z
        .object({
          permissions: z.array(rbacPermissionCatalogItemSchema),
          total: z.number().int().min(0),
        })
        .strip(),
      response,
      "listTenantPermissionCatalog"
    );
  },
};
