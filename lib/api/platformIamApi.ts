/**
 * Phase SA-05: Platform Users, Canonical RBAC, Invitations & Break-Glass API Service
 *
 * Uses the shared `platformApiClient` exclusively (no duplicate HTTP client).
 * - Safe GET requests permit standard auth-refresh semantics.
 * - All privileged/unsafe mutations enforce `retries: 0`, `retryOnAuthRefresh: false`,
 *   CSRF double-submit protection (`sms_platform_csrf` -> `X-CSRF-Token`), and strict Zod checks.
 * - Never calls deprecated legacy RBAC provisioning or 410 Gone bypass routes.
 * - Strips unexpected credential/secret fields from every response.
 */

import { z } from "zod";
import { PlatformApiError } from "./dataSource";
import { platformApiClient, type PlatformRequestOptions } from "./platformApiClient";
import {
  platformUserSummarySchema,
  type PlatformApiResponse,
  type PlatformUserSummaryDto,
} from "./contracts";

const uuidSchema = z.uuid("Must be a valid UUID.");
const isoDateTimeNullableSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Expected valid ISO timestamp")
  .nullable();

const isoDateTimeSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Expected valid ISO timestamp");

const operatorStatusSchema = z.enum([
  "ACTIVE",
  "SUSPENDED",
  "PENDING_INVITE",
  "PENDING_VERIFICATION",
  "LOCKED",
  "DEACTIVATED",
]);

const invitationStatusSchema = z.enum(["PENDING", "ACCEPTED", "REVOKED", "EXPIRED"]);

const breakGlassStatusSchema = z.enum([
  "REQUESTED",
  "ACTIVE",
  "REJECTED",
  "REVOKED",
  "EXPIRED",
]);

const roleKeySchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[a-z][a-z0-9_]*$/, "Role key must be lowercase snake_case starting with a letter.");

const permissionKeySchema = z
  .string()
  .trim()
  .min(3)
  .max(160)
  .regex(/^[a-z0-9_]+(\.[a-z0-9_]+)+$/, "Permission key must follow <domain>.<action> syntax.");

// ─── Response Schemas (strip secret/unexpected fields) ──────────────────────

export const operatorProfileSummarySchema = z
  .object({
    preferredName: z.string().nullable().optional(),
    jobTitle: z.string().nullable().optional(),
    locale: z.string().optional(),
    timezone: z.string().optional(),
    preferencesJson: z.record(z.string(), z.unknown()).optional(),
  })
  .strip();

export const operatorRoleAssignmentRowSchema = z
  .object({
    assignment: z
      .object({
        id: z.string().trim().min(1),
        platformUserId: z.string().trim().min(1),
        roleId: z.string().trim().min(1),
        status: z.string().trim().min(1),
        isTemporary: z.boolean(),
        startsAt: isoDateTimeSchema,
        expiresAt: isoDateTimeNullableSchema.optional(),
        reason: z.string().nullable().optional(),
        assignedBy: z.string().nullable().optional(),
        revokedBy: z.string().nullable().optional(),
        revokedAt: isoDateTimeNullableSchema.optional(),
        revocationReason: z.string().nullable().optional(),
        createdAt: isoDateTimeSchema.optional(),
      })
      .strip(),
    roleKey: z.string().trim().min(1),
    roleName: z.string().trim().min(1),
  })
  .strip();

export const operatorPermissionOverrideRowSchema = z
  .object({
    id: z.string().trim().min(1),
    platformUserId: z.string().trim().min(1),
    permissionKey: z.string().trim().min(1),
    effect: z.enum(["ALLOW", "DENY"]),
    status: z.string().trim().min(1),
    reason: z.string().nullable().optional(),
    grantedBy: z.string().nullable().optional(),
    startsAt: isoDateTimeSchema,
    expiresAt: isoDateTimeNullableSchema.optional(),
    revokedBy: z.string().nullable().optional(),
    revokedAt: isoDateTimeNullableSchema.optional(),
    revocationReason: z.string().nullable().optional(),
    createdAt: isoDateTimeSchema.optional(),
  })
  .strip();

export const operatorActiveSessionRowSchema = z
  .object({
    id: z.string().trim().min(1),
    status: z.string().trim().min(1),
    mfaVerified: z.boolean(),
    ipAddress: z.string().nullable().optional(),
    deviceLabel: z.string().nullable().optional(),
    lastActivityAt: isoDateTimeNullableSchema.optional(),
    expiresAt: isoDateTimeSchema,
  })
  .strip();

export const operatorInvitationSummarySchema = z
  .object({
    id: z.string().trim().min(1),
    platformUserId: z.string().trim().min(1).optional(),
    invitedEmail: z.string().trim().min(1).optional(),
    invitedName: z.string().nullable().optional(),
    department: z.string().nullable().optional(),
    roleId: z.string().trim().min(1).optional(),
    roleKey: z.string().trim().min(1),
    roleNameSnapshot: z.string().trim().min(1),
    status: invitationStatusSchema,
    requireMfa: z.boolean().optional(),
    invitedByUserId: z.string().nullable().optional(),
    invitedAt: isoDateTimeSchema.optional(),
    expiresAt: isoDateTimeSchema,
    lastSentAt: isoDateTimeNullableSchema.optional(),
    resendCount: z.number().int().min(0),
    acceptedAt: isoDateTimeNullableSchema.optional(),
    revokedAt: isoDateTimeNullableSchema.optional(),
    revocationReason: z.string().nullable().optional(),
  })
  .strip();

export const operatorDetailSchema = z
  .object({
    user: platformUserSummarySchema.extend({
      statusReason: z.string().nullable().optional(),
      emailVerifiedAt: isoDateTimeNullableSchema.optional(),
      authzVersion: z.number().int().min(0).optional(),
      updatedAt: isoDateTimeNullableSchema.optional(),
    }),
    profile: operatorProfileSummarySchema.nullable().optional(),
    mfa: z
      .object({
        isEnabled: z.boolean(),
        lastVerifiedAt: isoDateTimeNullableSchema.optional(),
      })
      .strip(),
    roleAssignments: z.array(operatorRoleAssignmentRowSchema),
    permissionOverrides: z.array(operatorPermissionOverrideRowSchema),
    activeSessions: z.array(operatorActiveSessionRowSchema),
    latestInvitation: operatorInvitationSummarySchema.nullable().optional(),
  })
  .strip();

export const operatorUpdatedRowSchema = z
  .object({
    id: z.string().trim().min(1),
    email: z.string().trim().min(1),
    displayName: z.string().trim().min(1),
    firstName: z.string().nullable().optional(),
    lastName: z.string().nullable().optional(),
    department: z.string().nullable().optional(),
    primaryRoleKey: z.string().trim().min(1),
    status: operatorStatusSchema,
    mfaEnabled: z.boolean().optional(),
    updatedAt: isoDateTimeNullableSchema.optional(),
  })
  .strip();

export const revokeOperatorSessionsResponseSchema = z
  .object({
    userId: z.string().trim().min(1),
    revokedCount: z.number().int().min(0),
  })
  .strip();

export const operatorSecurityHistorySchema = z
  .object({
    loginAttempts: z.array(
      z
        .object({
          id: z.string().trim().min(1),
          outcome: z.string().trim().min(1),
          failureReason: z.string().nullable().optional(),
          ipAddress: z.string().nullable().optional(),
          attemptedAt: isoDateTimeSchema,
        })
        .strip()
    ),
    securityEvents: z.array(
      z
        .object({
          id: z.string().trim().min(1),
          eventType: z.string().trim().min(1),
          severity: z.string().trim().min(1),
          summary: z.string(),
          ipAddress: z.string().nullable().optional(),
          occurredAt: isoDateTimeSchema,
        })
        .strip()
    ),
    operatorActivity: z.array(
      z
        .object({
          id: z.string().trim().min(1),
          action: z.string().trim().min(1),
          outcome: z.string().trim().min(1),
          resourceType: z.string().trim().min(1),
          resourceId: z.string().nullable().optional(),
          occurredAt: isoDateTimeSchema,
        })
        .strip()
    ),
  })
  .strip();

export const breakGlassSessionSchema = z
  .object({
    id: z.string().trim().min(1),
    operatorUserId: z.string().trim().min(1),
    targetTenantId: z.string().nullable().optional(),
    justification: z.string(),
    scope: z.string(),
    requestedDurationMinutes: z.number().int().min(1),
    status: breakGlassStatusSchema,
    approvedBy: z.string().nullable().optional(),
    secondApprovedBy: z.string().nullable().optional(),
    activatedAt: isoDateTimeNullableSchema.optional(),
    expiresAt: isoDateTimeNullableSchema.optional(),
    revokedAt: isoDateTimeNullableSchema.optional(),
    revokedBy: z.string().nullable().optional(),
    revokeReason: z.string().nullable().optional(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema.optional(),
  })
  .strip();

export const rbacPermissionCatalogItemSchema = z
  .object({
    key: z.string().trim().min(1),
    name: z.string().trim().min(1),
    description: z.string(),
    pool: z.enum(["TENANT", "PLATFORM"]),
    moduleId: z.string().trim().min(1),
    featureId: z.string().nullable().optional(),
    resource: z.string().trim().min(1),
    action: z.string().trim().min(1),
    scope: z.string().trim().min(1),
    sensitivity: z.enum(["standard", "elevated", "privileged", "critical"]),
    isSystemDefined: z.boolean(),
    isAssignable: z.boolean(),
    isDeprecated: z.boolean().optional(),
  })
  .strip();

export const rbacRoleSummarySchema = z
  .object({
    id: z.string().trim().min(1),
    key: z.string().trim().min(1),
    name: z.string().trim().min(1),
    description: z.string(),
    parentRoleId: z.string().nullable().optional(),
    parentRoleKey: z.string().nullable().optional(),
    isSystem: z.boolean(),
    isSystemCritical: z.boolean(),
    isActive: z.boolean(),
    directPermissions: z.array(z.string()),
    inheritedPermissions: z.array(z.string()),
    effectivePermissions: z.array(z.string()),
    assignedUserCount: z.number().int().min(0),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip();

export const rbacAuditLogRowSchema = z
  .object({
    id: z.string().trim().min(1),
    tenantId: z.string().nullable().optional(),
    campusId: z.string().nullable().optional(),
    actorUserId: z.string().nullable().optional(),
    targetUserId: z.string().nullable().optional(),
    targetRoleId: z.string().nullable().optional(),
    targetAssignmentId: z.string().nullable().optional(),
    targetOverrideId: z.string().nullable().optional(),
    targetSupportGrantId: z.string().nullable().optional(),
    action: z.string().trim().min(1),
    permissionKey: z.string().nullable().optional(),
    scope: z.string().nullable().optional(),
    reason: z.string().nullable().optional(),
    correlationId: z.string().nullable().optional(),
    createdAt: isoDateTimeSchema,
  })
  .strip();

// ─── Request Input Schemas ──────────────────────────────────────────────────

export const createOperatorInputSchema = z
  .object({
    email: z.email("Enter a valid email address.").max(255),
    firstName: z.string().trim().min(1, "First name is required.").max(80),
    lastName: z.string().trim().min(1, "Last name is required.").max(80),
    department: z.string().trim().min(1).max(120).optional(),
    roleKey: roleKeySchema,
    requireMfa: z.boolean(),
    sendInviteEmail: z.boolean(),
    expiresInHours: z.number().int().min(1).max(336),
  })
  .strict();

export const updateOperatorInputSchema = z
  .object({
    firstName: z.string().trim().min(1).max(80).optional(),
    lastName: z.string().trim().min(1).max(80).optional(),
    displayName: z.string().trim().min(1).max(160).optional(),
    jobTitle: z.string().trim().max(120).optional(),
    department: z.string().trim().max(120).optional(),
  })
  .strict()
  .refine(
    (d) =>
      d.firstName !== undefined ||
      d.lastName !== undefined ||
      d.displayName !== undefined ||
      d.jobTitle !== undefined ||
      d.department !== undefined,
    "At least one profile field must be provided."
  );

export const operatorReasonInputSchema = z
  .object({
    reason: z.string().trim().min(3, "Reason must be at least 3 characters.").max(500),
  })
  .strict();

export const resendInvitationInputSchema = z
  .object({
    expiresInHours: z.number().int().min(1).max(336).default(72),
  })
  .strict();

export const requestBreakGlassInputSchema = z
  .object({
    targetTenantId: uuidSchema.optional(),
    justification: z
      .string()
      .trim()
      .min(10, "Justification must be at least 10 characters.")
      .max(1000),
    scope: z.string().trim().min(3, "Scope must be at least 3 characters.").max(120),
    requestedDurationMinutes: z.number().int().min(5).max(240),
  })
  .strict();

export const decideBreakGlassInputSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT", "REVOKE"]),
    reason: z.string().trim().min(3, "Reason must be at least 3 characters.").max(500),
  })
  .strict();

export const createPlatformRoleInputSchema = z
  .object({
    key: roleKeySchema,
    name: z.string().trim().min(2, "Role name must be at least 2 characters.").max(120),
    description: z.string().trim().max(500).default(""),
    parentRoleId: uuidSchema.nullable().optional(),
    permissionKeys: z.array(permissionKeySchema).min(1, "Select at least one permission.").max(120),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const setPlatformRolePermissionsInputSchema = z
  .object({
    permissionKeys: z.array(permissionKeySchema).max(450),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const assignPlatformRoleInputSchema = z
  .object({
    platformUserId: uuidSchema,
    roleId: uuidSchema,
    isTemporary: z.boolean().default(false),
    startsAt: isoDateTimeSchema.optional(),
    expiresAt: isoDateTimeNullableSchema.optional(),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const createPlatformOverrideInputSchema = z
  .object({
    platformUserId: uuidSchema,
    permissionKey: permissionKeySchema,
    effect: z.enum(["ALLOW", "DENY"]),
    startsAt: isoDateTimeSchema.optional(),
    expiresAt: isoDateTimeNullableSchema.optional(),
    reason: z.string().trim().min(3, "Reason must be at least 3 characters.").max(500),
  })
  .strict();

// ─── Exported Types ─────────────────────────────────────────────────────────

export type OperatorSummaryDto = PlatformUserSummaryDto;
export type OperatorDetailDto = z.infer<typeof operatorDetailSchema>;
export type OperatorRoleAssignmentRowDto = z.infer<typeof operatorRoleAssignmentRowSchema>;
export type OperatorPermissionOverrideRowDto = z.infer<typeof operatorPermissionOverrideRowSchema>;
export type OperatorInvitationDto = z.infer<typeof operatorInvitationSummarySchema>;
export type OperatorSecurityHistoryDto = z.infer<typeof operatorSecurityHistorySchema>;
export type BreakGlassSessionDto = z.infer<typeof breakGlassSessionSchema>;
export type BreakGlassStatus = z.infer<typeof breakGlassStatusSchema>;
export type RbacPermissionCatalogItemDto = z.infer<typeof rbacPermissionCatalogItemSchema>;
export type RbacRoleSummaryDto = z.infer<typeof rbacRoleSummarySchema>;
export type RbacAuditLogRowDto = z.infer<typeof rbacAuditLogRowSchema>;

// ─── Validation Helpers ─────────────────────────────────────────────────────

function parseEnvelope<T>(
  schema: z.ZodType<T>,
  response: PlatformApiResponse<unknown>,
  endpointLabel: string
): PlatformApiResponse<T> {
  if (!response || response.success !== true || response.data === undefined) {
    throw new PlatformApiError(
      `Malformed response received from ${endpointLabel}.`,
      502,
      "INVALID_RESPONSE"
    );
  }
  const parsed = schema.safeParse(response.data);
  if (!parsed.success) {
    throw new PlatformApiError(
      `Unexpected response schema from ${endpointLabel}.`,
      502,
      "INVALID_RESPONSE"
    );
  }
  return { ...response, data: parsed.data };
}

function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new PlatformApiError(
      first?.message || "Invalid request input.",
      400,
      "VALIDATION_ERROR"
    );
  }
  return parsed.data;
}

const UNSAFE_PRIVILEGED_MUTATION_OPTS = {
  retries: 0,
  retryOnAuthRefresh: false,
} as const;

// ─── Service Methods ────────────────────────────────────────────────────────

export const platformIamApi = {
  // ── Platform Operators ────────────────────────────────────────────────────
  async listOperators(
    query?: { page?: number; limit?: number; search?: string; status?: string },
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: OperatorSummaryDto[] }>> {
    const response = await platformApiClient.get<unknown>("/users", {
      ...options,
      params: {
        page: query?.page ?? 1,
        limit: query?.limit ?? 25,
        ...(query?.search?.trim() ? { search: query.search.trim() } : {}),
        ...(query?.status && query.status !== "all" ? { status: query.status } : {}),
        ...options?.params,
      },
    });
    return parseEnvelope(
      z.object({ items: z.array(platformUserSummarySchema) }),
      response,
      "GET /users"
    );
  },

  async getOperatorDetail(
    userId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<OperatorDetailDto>> {
    const validId = parseInput(uuidSchema, userId.trim());
    const response = await platformApiClient.get<unknown>(
      `/users/${encodeURIComponent(validId)}`,
      options
    );
    return parseEnvelope(operatorDetailSchema, response, "GET /users/:userId");
  },

  async createOperator(
    input: z.input<typeof createOperatorInputSchema>,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<OperatorDetailDto>> {
    const body = parseInput(createOperatorInputSchema, input);
    const response = await platformApiClient.post<unknown>("/users", body, {
      ...options,
      ...UNSAFE_PRIVILEGED_MUTATION_OPTS,
    });
    return parseEnvelope(operatorDetailSchema, response, "POST /users");
  },

  async updateOperator(
    userId: string,
    input: z.input<typeof updateOperatorInputSchema>,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<z.infer<typeof operatorUpdatedRowSchema>>> {
    const validId = parseInput(uuidSchema, userId.trim());
    const body = parseInput(updateOperatorInputSchema, input);
    const response = await platformApiClient.patch<unknown>(
      `/users/${encodeURIComponent(validId)}`,
      body,
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(operatorUpdatedRowSchema, response, "PATCH /users/:userId");
  },

  async suspendOperator(
    userId: string,
    reason: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<OperatorDetailDto>> {
    const validId = parseInput(uuidSchema, userId.trim());
    const body = parseInput(operatorReasonInputSchema, { reason });
    const response = await platformApiClient.post<unknown>(
      `/users/${encodeURIComponent(validId)}/suspend`,
      body,
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(operatorDetailSchema, response, "POST /users/:userId/suspend");
  },

  async reactivateOperator(
    userId: string,
    reason: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<OperatorDetailDto>> {
    const validId = parseInput(uuidSchema, userId.trim());
    const body = parseInput(operatorReasonInputSchema, { reason });
    const response = await platformApiClient.post<unknown>(
      `/users/${encodeURIComponent(validId)}/reactivate`,
      body,
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(operatorDetailSchema, response, "POST /users/:userId/reactivate");
  },

  async revokeOperatorSessions(
    userId: string,
    reason: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<z.infer<typeof revokeOperatorSessionsResponseSchema>>> {
    const validId = parseInput(uuidSchema, userId.trim());
    const body = parseInput(operatorReasonInputSchema, { reason });
    const response = await platformApiClient.post<unknown>(
      `/users/${encodeURIComponent(validId)}/sessions/revoke`,
      body,
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(
      revokeOperatorSessionsResponseSchema,
      response,
      "POST /users/:userId/sessions/revoke"
    );
  },

  async getOperatorSecurityHistory(
    userId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<OperatorSecurityHistoryDto>> {
    const validId = parseInput(uuidSchema, userId.trim());
    const response = await platformApiClient.get<unknown>(
      `/users/${encodeURIComponent(validId)}/security-history`,
      options
    );
    return parseEnvelope(
      operatorSecurityHistorySchema,
      response,
      "GET /users/:userId/security-history"
    );
  },

  // ── Operator Invitations ──────────────────────────────────────────────────
  async listInvitations(
    query?: {
      page?: number;
      limit?: number;
      status?: "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";
      search?: string;
    },
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: OperatorInvitationDto[] }>> {
    const response = await platformApiClient.get<unknown>("/iam/invitations", {
      ...options,
      params: {
        page: query?.page ?? 1,
        limit: query?.limit ?? 25,
        ...(query?.status ? { status: query.status } : {}),
        ...(query?.search?.trim() ? { search: query.search.trim() } : {}),
        ...options?.params,
      },
    });
    return parseEnvelope(
      z.object({ items: z.array(operatorInvitationSummarySchema) }),
      response,
      "GET /iam/invitations"
    );
  },

  async resendInvitation(
    invitationId: string,
    expiresInHours = 72,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<z.infer<typeof operatorInvitationSummarySchema>>> {
    const validId = parseInput(uuidSchema, invitationId.trim());
    const body = parseInput(resendInvitationInputSchema, { expiresInHours });
    const response = await platformApiClient.post<unknown>(
      `/iam/invitations/${encodeURIComponent(validId)}/resend`,
      body,
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(
      operatorInvitationSummarySchema,
      response,
      "POST /iam/invitations/:id/resend"
    );
  },

  async revokeInvitation(
    invitationId: string,
    reason: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<z.infer<typeof operatorInvitationSummarySchema>>> {
    const validId = parseInput(uuidSchema, invitationId.trim());
    const body = parseInput(operatorReasonInputSchema, { reason });
    const response = await platformApiClient.post<unknown>(
      `/iam/invitations/${encodeURIComponent(validId)}/revoke`,
      body,
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(
      operatorInvitationSummarySchema.partial({
        roleKey: true,
        roleNameSnapshot: true,
        expiresAt: true,
        resendCount: true,
      }),
      response,
      "POST /iam/invitations/:id/revoke"
    ) as PlatformApiResponse<z.infer<typeof operatorInvitationSummarySchema>>;
  },

  // ── Break-Glass Privileged Sessions ───────────────────────────────────────
  async listBreakGlassSessions(
    query?: { status?: string },
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: BreakGlassSessionDto[] }>> {
    const response = await platformApiClient.get<unknown>("/iam/break-glass", {
      ...options,
      params: {
        ...(query?.status && query.status !== "all" ? { status: query.status } : {}),
        ...options?.params,
      },
    });
    return parseEnvelope(
      z.object({ items: z.array(breakGlassSessionSchema) }),
      response,
      "GET /iam/break-glass"
    );
  },

  async requestBreakGlass(
    input: z.input<typeof requestBreakGlassInputSchema>,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BreakGlassSessionDto>> {
    const body = parseInput(requestBreakGlassInputSchema, input);
    const response = await platformApiClient.post<unknown>("/iam/break-glass", body, {
      ...options,
      ...UNSAFE_PRIVILEGED_MUTATION_OPTS,
    });
    return parseEnvelope(breakGlassSessionSchema, response, "POST /iam/break-glass");
  },

  async decideBreakGlass(
    sessionId: string,
    input: z.input<typeof decideBreakGlassInputSchema>,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BreakGlassSessionDto>> {
    const validId = parseInput(uuidSchema, sessionId.trim());
    const body = parseInput(decideBreakGlassInputSchema, input);
    const response = await platformApiClient.post<unknown>(
      `/iam/break-glass/${encodeURIComponent(validId)}/decide`,
      body,
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(breakGlassSessionSchema, response, "POST /iam/break-glass/:id/decide");
  },

  // ── Platform RBAC Roles, Permissions, Assignments & Overrides ─────────────
  async listPermissions(
    query?: {
      pool?: "PLATFORM" | "TENANT";
      moduleId?: string;
      sensitivity?: string;
      assignableOnly?: boolean;
      search?: string;
    },
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ permissions: RbacPermissionCatalogItemDto[]; total: number }>> {
    const response = await platformApiClient.get<unknown>("/rbac/permissions", {
      ...options,
      params: {
        pool: query?.pool ?? "PLATFORM",
        ...(query?.moduleId ? { moduleId: query.moduleId } : {}),
        ...(query?.sensitivity ? { sensitivity: query.sensitivity } : {}),
        ...(query?.assignableOnly !== undefined ? { assignableOnly: query.assignableOnly } : {}),
        ...(query?.search?.trim() ? { search: query.search.trim() } : {}),
        ...options?.params,
      },
    });
    return parseEnvelope(
      z.object({
        permissions: z.array(rbacPermissionCatalogItemSchema),
        total: z.number().int().min(0),
      }),
      response,
      "GET /rbac/permissions"
    );
  },

  async syncPermissionCatalog(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ count: number; reconciledRolesCount: number }>> {
    const response = await platformApiClient.post<unknown>(
      "/rbac/permissions/sync",
      {},
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(
      z.object({
        count: z.number().int().min(0),
        reconciledRolesCount: z.number().int().min(0),
      }),
      response,
      "POST /rbac/permissions/sync"
    );
  },

  async listRoles(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ roles: RbacRoleSummaryDto[]; total: number }>> {
    const response = await platformApiClient.get<unknown>("/rbac/roles", options);
    return parseEnvelope(
      z.object({
        roles: z.array(rbacRoleSummarySchema),
        total: z.number().int().min(0),
      }),
      response,
      "GET /rbac/roles"
    );
  },

  async createRole(
    input: z.input<typeof createPlatformRoleInputSchema>,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ role: RbacRoleSummaryDto }>> {
    const body = parseInput(createPlatformRoleInputSchema, input);
    const response = await platformApiClient.post<unknown>("/rbac/roles", body, {
      ...options,
      ...UNSAFE_PRIVILEGED_MUTATION_OPTS,
    });
    return parseEnvelope(z.object({ role: rbacRoleSummarySchema }), response, "POST /rbac/roles");
  },

  async setRolePermissions(
    roleId: string,
    input: z.input<typeof setPlatformRolePermissionsInputSchema>,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ role: RbacRoleSummaryDto }>> {
    const validId = parseInput(uuidSchema, roleId.trim());
    const body = parseInput(setPlatformRolePermissionsInputSchema, input);
    const response = await platformApiClient.put<unknown>(
      `/rbac/roles/${encodeURIComponent(validId)}/permissions`,
      body,
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(
      z.object({ role: rbacRoleSummarySchema }),
      response,
      "PUT /rbac/roles/:roleId/permissions"
    );
  },

  async deleteRole(
    roleId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ deletedRoleId: string }>> {
    const validId = parseInput(uuidSchema, roleId.trim());
    const response = await platformApiClient.delete<unknown>(
      `/rbac/roles/${encodeURIComponent(validId)}`,
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(
      z.object({ deletedRoleId: z.string().trim().min(1) }),
      response,
      "DELETE /rbac/roles/:roleId"
    );
  },

  async assignRole(
    input: z.input<typeof assignPlatformRoleInputSchema>,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ assignmentId: string }>> {
    const body = parseInput(assignPlatformRoleInputSchema, input);
    const response = await platformApiClient.post<unknown>("/rbac/assignments", body, {
      ...options,
      ...UNSAFE_PRIVILEGED_MUTATION_OPTS,
    });
    return parseEnvelope(
      z.object({ assignmentId: z.string().trim().min(1) }),
      response,
      "POST /rbac/assignments"
    );
  },

  async revokeRoleAssignment(
    assignmentId: string,
    reason: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ revoked: true; assignmentId: string }>> {
    const validId = parseInput(uuidSchema, assignmentId.trim());
    const body = parseInput(operatorReasonInputSchema, { reason });
    const response = await platformApiClient.post<unknown>(
      `/rbac/assignments/${encodeURIComponent(validId)}/revoke`,
      body,
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(
      z.object({ revoked: z.literal(true), assignmentId: z.string().trim().min(1) }),
      response,
      "POST /rbac/assignments/:assignmentId/revoke"
    );
  },

  async createPermissionOverride(
    input: z.input<typeof createPlatformOverrideInputSchema>,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ overrideId: string }>> {
    const body = parseInput(createPlatformOverrideInputSchema, input);
    const response = await platformApiClient.post<unknown>("/rbac/overrides", body, {
      ...options,
      ...UNSAFE_PRIVILEGED_MUTATION_OPTS,
    });
    return parseEnvelope(
      z.object({ overrideId: z.string().trim().min(1) }),
      response,
      "POST /rbac/overrides"
    );
  },

  async revokePermissionOverride(
    overrideId: string,
    reason: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ revoked: true; overrideId: string }>> {
    const validId = parseInput(uuidSchema, overrideId.trim());
    const body = parseInput(operatorReasonInputSchema, { reason });
    const response = await platformApiClient.post<unknown>(
      `/rbac/overrides/${encodeURIComponent(validId)}/revoke`,
      body,
      { ...options, ...UNSAFE_PRIVILEGED_MUTATION_OPTS }
    );
    return parseEnvelope(
      z.object({ revoked: z.literal(true), overrideId: z.string().trim().min(1) }),
      response,
      "POST /rbac/overrides/:overrideId/revoke"
    );
  },

  async listRbacAuditLogs(
    query?: { targetUserId?: string; targetRoleId?: string; action?: string; limit?: number },
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ logs: RbacAuditLogRowDto[]; total: number }>> {
    const response = await platformApiClient.get<unknown>("/rbac/audit-logs", {
      ...options,
      params: {
        limit: query?.limit ?? 50,
        ...(query?.targetUserId ? { targetUserId: query.targetUserId } : {}),
        ...(query?.targetRoleId ? { targetRoleId: query.targetRoleId } : {}),
        ...(query?.action ? { action: query.action } : {}),
        ...options?.params,
      },
    });
    return parseEnvelope(
      z.object({
        logs: z.array(rbacAuditLogRowSchema),
        total: z.number().int().min(0),
      }),
      response,
      "GET /rbac/audit-logs"
    );
  },
};
