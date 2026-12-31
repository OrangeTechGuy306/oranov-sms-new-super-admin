/**
 * Phase SA-11: Pure domain helpers, strict validation, payment-gateway disable
 * guards, secret redaction, and safe one-time credential handling for the
 * Super Admin Integrations workspace (`/integrations`).
 *
 * SECURITY BOUNDARIES:
 * - Mirrors actual backend runtime repository shapes (`.strip()`), accounting
 *   for OpenAPI drift documented in `TD-SA11-008`.
 * - Enforces payment gateways (`paystack`, `flutterwave`, `stripe`) strictly
 *   DISABLED / read-only — never activates, configures, or calls them.
 * - Never fabricates `CONNECTED` or OAuth `AUTHORIZED` states (`TD-SA11-005`).
 * - Never stores API client keys or webhook signing secrets in `localStorage`,
 *   `sessionStorage`, URLs, logs, or CSV exports.
 * - Reuses SA-10 redaction helpers from `lib/audit/auditManagement.ts`.
 */

import { z } from "zod";
import {
  redactInlineSensitiveText,
  sanitizeAuditMetadata,
  sanitizeAuditText,
} from "@/lib/audit/auditManagement";

// ─── Canonical Permissions (Verified in lib/iam/canonicalCatalog.ts) ─────────

export const INTEGRATIONS_PERMISSIONS = {
  read: "integrations.hub.read",
  manage: "integrations.hub.manage",
  organizationsRead: "organizations.read",
  auditRead: "audit.logs.read",
  billingRead: "billing.subscriptions.read",
} as const;

// ─── Policy & Enum Constants ─────────────────────────────────────────────────

export const DISABLED_PAYMENT_CATALOG_KEYS: ReadonlySet<string> = new Set([
  "paystack",
  "flutterwave",
  "stripe",
]);

export const PLATFORM_INTEGRATION_HEALTH_STATUSES = [
  "HEALTHY",
  "DEGRADED",
  "UNHEALTHY",
  "UNKNOWN",
  "DISABLED",
] as const;

/**
 * Only non-forging connection statuses are permitted on UI upserts (`TD-SA11-005`).
 * `CONNECTED` is intentionally excluded because `PUT /integrations/tenants`
 * performs zero external provider verification.
 */
export const SAFE_UPSERT_CONNECTION_STATUSES = [
  "DISABLED",
  "DISCONNECTED",
  "REAUTH_REQUIRED",
  "ERROR",
] as const;

/**
 * `AUTHORIZED` is intentionally excluded because no platform OAuth flow exists
 * (`TD-SA11-005`).
 */
export const SAFE_UPSERT_OAUTH_STATUSES = [
  "NONE",
  "EXPIRED",
  "REVOKED",
] as const;

export const KNOWN_API_CLIENT_SCOPE_PRESETS = [
  "organizations:read",
  "tenants:status:read",
  "notices:read",
  "webhooks:read",
  "reports:zero_pii:read",
] as const;

export const KNOWN_WEBHOOK_EVENT_PRESETS = [
  "organization.created",
  "organization.lifecycle.updated",
  "tenant.provisioned",
  "subscription.updated",
  "platform.notice.published",
  "platform.webhook.ping",
] as const;

export function isPaymentGatewayCatalogEntry(
  category: string | null | undefined,
  catalogKey: string | null | undefined
): boolean {
  const normCategory = (category ?? "").trim().toUpperCase();
  const normKey = (catalogKey ?? "").trim().toLowerCase();
  return (
    normCategory === "PAYMENT" || DISABLED_PAYMENT_CATALOG_KEYS.has(normKey)
  );
}

// ─── Validation Helpers ──────────────────────────────────────────────────────

const uuidSchema = z.uuid("Must be a valid UUID.");
const isoDateTimeSchema = z
  .string()
  .trim()
  .refine(
    (v) => !Number.isNaN(Date.parse(v)),
    "Must be a valid ISO-8601 timestamp."
  );

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

const RAW_SECRET_PATTERNS = [
  /sk_live_/i,
  /sk_test_/i,
  /pk_live_/i,
  /pk_test_/i,
  /whsec_/i,
  /ghp_[A-Za-z0-9]{16,}/,
  /AKIA[0-9A-Z]{16}/,
  /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/i,
  /-----BEGIN\s+[A-Z ]*PRIVATE KEY-----/,
];

const SAFE_CREDENTIAL_REF_SCHEME = /^(?:vault|arn|secret|env-ref):\/\/|^(?:arn:aws:secretsmanager:)/i;

export function isSafeCredentialReference(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (hasControlChars(trimmed)) return false;
  if (RAW_SECRET_PATTERNS.some((rx) => rx.test(trimmed))) return false;
  return SAFE_CREDENTIAL_REF_SCHEME.test(trimmed);
}

const BLOCKED_HOST_LITERALS = new Set([
  "localhost",
  "localhost.localdomain",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "metadata.google.internal",
  "metadata.goog",
  "169.254.169.254",
]);

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (BLOCKED_HOST_LITERALS.has(host)) return true;
  if (
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
  if (/^127\./.test(host)) return true;
  return false;
}

/**
 * Client-side pre-validation matching backend SSRF intent (backend `validateOutboundUrl`
 * remains the authoritative enforcement boundary including DNS resolution).
 */
export const safeWebhookHttpsUrlSchema = z
  .string()
  .trim()
  .min(10, "Webhook URL is required.")
  .max(1000, "Webhook URL must be at most 1000 characters.")
  .refine((v) => !hasControlChars(v), "Control characters are not allowed.")
  .refine((v) => {
    try {
      const parsed = new URL(v);
      if (parsed.protocol !== "https:") return false;
      if (parsed.username || parsed.password) return false;
      if (!parsed.hostname.includes(".")) return false;
      if (isPrivateOrLocalHostname(parsed.hostname)) return false;
      return true;
    } catch {
      return false;
    }
  }, "Webhook URL must be a public HTTPS URL without embedded credentials or private/local hosts.");

// ─── Request Schemas (`.strict()`) ───────────────────────────────────────────

export const listTenantIntegrationsQuerySchema = z
  .object({
    tenantId: uuidSchema.optional(),
    catalogKey: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export const listIntegrationLogsQuerySchema = z
  .object({
    tenantId: uuidSchema.optional(),
    catalogKey: z.string().trim().min(1).max(80).optional(),
    limit: z.number().int().min(1).max(200).default(50),
  })
  .strict();

export const upsertTenantIntegrationInputSchema = z
  .object({
    tenantId: uuidSchema,
    catalogKey: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .refine(
        (k) => !DISABLED_PAYMENT_CATALOG_KEYS.has(k.toLowerCase()),
        "Payment gateways (paystack, flutterwave, stripe) are disabled by policy in SA-11."
      ),
    displayName: z
      .string()
      .trim()
      .min(2, "Display name must be at least 2 characters.")
      .max(160)
      .refine((v) => !hasControlChars(v), "Control characters are not allowed."),
    isEnabled: z.boolean().default(false),
    connectionStatus: z
      .enum(SAFE_UPSERT_CONNECTION_STATUSES)
      .default("DISABLED"),
    oauthStatus: z.enum(SAFE_UPSERT_OAUTH_STATUSES).default("NONE"),
    credentialRef: z
      .string()
      .trim()
      .max(160)
      .refine(
        isSafeCredentialReference,
        "credentialRef must be a non-secret vault reference (e.g. vault://..., secret://..., env-ref://...) and never a raw credential."
      )
      .optional(),
    scopes: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(120)
          .refine((v) => !hasControlChars(v), "Control characters are not allowed.")
      )
      .max(40)
      .default([]),
    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .strict()
  .superRefine((v, ctx) => {
    const scanned = sanitizeAuditMetadata(v.metadata, 25);
    const hasBlockedSecret = scanned.entries.some(
      (e) =>
        e.value === "[REDACTED]" ||
        e.value === "[OMITTED — raw payload blocked]"
    );
    if (hasBlockedSecret) {
      ctx.addIssue({
        code: "custom",
        path: ["metadata"],
        message:
          "Metadata cannot contain secret, credential, token, password, or raw payload keys.",
      });
    }
    if (v.isEnabled && v.connectionStatus === "DISABLED") {
      ctx.addIssue({
        code: "custom",
        path: ["isEnabled"],
        message: "Cannot mark integration enabled while connectionStatus is DISABLED.",
      });
    }
  });

export type UpsertTenantIntegrationInput = z.infer<
  typeof upsertTenantIntegrationInputSchema
>;

export const createApiClientInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Client name must be at least 2 characters.")
      .max(120)
      .refine((v) => !hasControlChars(v), "Control characters are not allowed."),
    tenantId: uuidSchema.nullable().optional(),
    scopes: z
      .array(
        z
          .string()
          .trim()
          .min(2)
          .max(120)
          .regex(
            /^[a-z0-9][a-z0-9._:-]*$/,
            "Scopes may only contain lowercase letters, digits, ., _, :, and -."
          )
      )
      .min(1, "Select at least one scope.")
      .max(40),
    expiresAt: isoDateTimeSchema.nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.expiresAt && Date.parse(v.expiresAt) <= Date.now()) {
      ctx.addIssue({
        code: "custom",
        path: ["expiresAt"],
        message: "Expiration date/time must be in the future.",
      });
    }
  });

export type CreateApiClientInput = z.infer<typeof createApiClientInputSchema>;

export const createWebhookInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Webhook name must be at least 2 characters.")
      .max(120)
      .refine((v) => !hasControlChars(v), "Control characters are not allowed."),
    tenantId: uuidSchema.nullable().optional(),
    targetUrl: safeWebhookHttpsUrlSchema,
    events: z
      .array(
        z
          .string()
          .trim()
          .min(2)
          .max(120)
          .regex(
            /^[a-z0-9][a-z0-9._-]*$/,
            "Event names may only contain lowercase letters, digits, ., _, and -."
          )
      )
      .min(1, "Select at least one event subscription.")
      .max(40),
  })
  .strict();

export type CreateWebhookInput = z.infer<typeof createWebhookInputSchema>;

export const updateWebhookInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .refine((v) => !hasControlChars(v), "Control characters are not allowed.")
      .optional(),
    targetUrl: safeWebhookHttpsUrlSchema.optional(),
    events: z
      .array(
        z
          .string()
          .trim()
          .min(2)
          .max(120)
          .regex(/^[a-z0-9][a-z0-9._-]*$/)
      )
      .min(1)
      .max(40)
      .optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.name !== undefined ||
      v.targetUrl !== undefined ||
      v.events !== undefined ||
      v.isActive !== undefined,
    { message: "At least one webhook field must be updated." }
  );

export type UpdateWebhookInput = z.infer<typeof updateWebhookInputSchema>;

// ─── Response Schemas (`.strip()`, Actual Repository Shapes — TD-SA11-008) ──

export const integrationCatalogItemDtoSchema = z
  .object({
    id: z.string(),
    key: z.string(),
    name: z.string(),
    category: z.string(),
    description: z.string().nullable().optional(),
    supportsOAuth: z.boolean().default(false),
    requiredScopes: z.array(z.string()).default([]),
    isEnabled: z.boolean().default(false),
    createdAt: isoDateTimeSchema.optional(),
    updatedAt: isoDateTimeSchema.optional(),
  })
  .strip()
  .transform((row) => ({
    id: sanitizeAuditText(row.id, 80),
    key: sanitizeAuditText(row.key, 80),
    name: sanitizeAuditText(row.name, 120),
    category: sanitizeAuditText(row.category, 64).toUpperCase(),
    description: row.description ? sanitizeAuditText(row.description, 400) : null,
    supportsOAuth: row.supportsOAuth,
    requiredScopes: row.requiredScopes.map((s) => sanitizeAuditText(s, 120)),
    isEnabled: row.isEnabled,
    isPaymentGatewayDisabledByPolicy: isPaymentGatewayCatalogEntry(
      row.category,
      row.key
    ),
  }));

export type IntegrationCatalogItemDto = z.infer<
  typeof integrationCatalogItemDtoSchema
>;

export const tenantIntegrationDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema,
    catalogKey: z.string(),
    sourceTable: z.string().nullable().optional(),
    sourceRecordId: z.string().nullable().optional(),
    displayName: z.string(),
    isEnabled: z.boolean(),
    connectionStatus: z.string(),
    oauthStatus: z.string(),
    credentialRef: z.string().nullable().optional(),
    scopes: z.array(z.string()).default([]),
    healthStatus: z.string(),
    lastHealthCheckAt: isoDateTimeSchema.nullable().optional(),
    lastErrorMessage: z.string().nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).default({}),
    organizationName: z.string().optional(),
    updatedAt: isoDateTimeSchema.optional(),
    createdAt: isoDateTimeSchema.optional(),
  })
  .strip()
  .transform((row) => {
    const safeCredRef =
      row.credentialRef && isSafeCredentialReference(row.credentialRef)
        ? sanitizeAuditText(row.credentialRef, 160)
        : row.credentialRef
          ? "[REDACTED — non-vault reference]"
          : null;
    return {
      id: row.id,
      tenantId: row.tenantId,
      catalogKey: sanitizeAuditText(row.catalogKey, 80),
      sourceTable: row.sourceTable ? sanitizeAuditText(row.sourceTable, 80) : null,
      displayName: sanitizeAuditText(row.displayName, 160),
      organizationName: row.organizationName
        ? sanitizeAuditText(row.organizationName, 160)
        : null,
      isEnabled: row.isEnabled,
      connectionStatus: sanitizeAuditText(row.connectionStatus, 32).toUpperCase(),
      oauthStatus: sanitizeAuditText(row.oauthStatus, 32).toUpperCase(),
      credentialStatus: safeCredRef ? "Configured (Reference)" : "Not Configured",
      credentialRefSafe: safeCredRef,
      scopes: row.scopes.map((s) => sanitizeAuditText(s, 120)),
      healthStatus: sanitizeAuditText(row.healthStatus, 32).toUpperCase(),
      lastHealthCheckAt: row.lastHealthCheckAt ?? null,
      lastErrorMessage: row.lastErrorMessage
        ? redactInlineSensitiveText(sanitizeAuditText(row.lastErrorMessage, 300))
        : null,
      safeMetadata: sanitizeAuditMetadata(row.metadata, 20),
      updatedAt: row.updatedAt ?? null,
      createdAt: row.createdAt ?? null,
      isPaymentGatewayDisabledByPolicy: isPaymentGatewayCatalogEntry(
        null,
        row.catalogKey
      ),
    };
  });

export type TenantIntegrationDto = z.infer<typeof tenantIntegrationDtoSchema>;

export const integrationLogDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema.nullable().optional(),
    catalogKey: z.string(),
    tenantIntegrationId: uuidSchema.nullable().optional(),
    eventType: z.string(),
    status: z.string(),
    latencyMs: z.number().int().nullable().optional(),
    message: z.string().nullable().optional(),
    details: z.record(z.string(), z.unknown()).default({}),
    actorId: uuidSchema.nullable().optional(),
    createdAt: isoDateTimeSchema,
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    tenantId: row.tenantId ?? null,
    catalogKey: sanitizeAuditText(row.catalogKey, 80),
    tenantIntegrationId: row.tenantIntegrationId ?? null,
    eventType: sanitizeAuditText(row.eventType, 64).toUpperCase(),
    status: sanitizeAuditText(row.status, 32).toUpperCase(),
    latencyMs: row.latencyMs ?? null,
    message: row.message
      ? redactInlineSensitiveText(sanitizeAuditText(row.message, 300))
      : null,
    safeDetails: sanitizeAuditMetadata(row.details, 15),
    actorId: row.actorId ?? null,
    createdAt: row.createdAt,
  }));

export type IntegrationLogDto = z.infer<typeof integrationLogDtoSchema>;

/** Strictly omits `keyHash` (backend never selects it, `.strip()` guarantees defense-in-depth). */
export const apiClientDtoSchema = z
  .object({
    id: uuidSchema,
    name: z.string(),
    tenantId: uuidSchema.nullable().optional(),
    keyPrefix: z.string(),
    scopes: z.array(z.string()).default([]),
    isActive: z.boolean(),
    lastUsedAt: isoDateTimeSchema.nullable().optional(),
    expiresAt: isoDateTimeSchema.nullable().optional(),
    revokedAt: isoDateTimeSchema.nullable().optional(),
    createdAt: isoDateTimeSchema,
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    name: sanitizeAuditText(row.name, 120),
    tenantId: row.tenantId ?? null,
    keyPrefix: sanitizeAuditText(row.keyPrefix, 24),
    scopes: row.scopes.map((s) => sanitizeAuditText(s, 120)),
    isActive: row.isActive,
    lastUsedAt: row.lastUsedAt ?? null,
    expiresAt: row.expiresAt ?? null,
    revokedAt: row.revokedAt ?? null,
    createdAt: row.createdAt,
  }));

export type ApiClientDto = z.infer<typeof apiClientDtoSchema>;

export const createApiClientResponseDtoSchema = z
  .object({
    client: apiClientDtoSchema,
    plaintextSecretKey: z.string().min(8),
  })
  .strip();

export type CreateApiClientResponseDto = z.infer<
  typeof createApiClientResponseDtoSchema
>;

export const revokeApiClientResponseDtoSchema = z
  .object({
    id: uuidSchema,
    isActive: z.boolean(),
    revokedAt: isoDateTimeSchema.nullable().optional(),
  })
  .strip();

/** Strictly omits `secretHash` and `secretEncrypted`. */
export const platformWebhookDtoSchema = z
  .object({
    id: uuidSchema,
    tenantId: uuidSchema.nullable().optional(),
    name: z.string(),
    targetUrl: z.string(),
    events: z.array(z.string()).default([]),
    isActive: z.boolean(),
    healthStatus: z.string(),
    failureCount: z.number().int().min(0),
    lastTriggeredAt: isoDateTimeSchema.nullable().optional(),
    hasSecret: z.boolean().default(true),
    createdAt: isoDateTimeSchema,
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    tenantId: row.tenantId ?? null,
    name: sanitizeAuditText(row.name, 120),
    targetUrl: redactInlineSensitiveText(sanitizeAuditText(row.targetUrl, 1000)),
    events: row.events.map((e) => sanitizeAuditText(e, 120)),
    isActive: row.isActive,
    healthStatus: sanitizeAuditText(row.healthStatus, 32).toUpperCase(),
    failureCount: row.failureCount,
    lastTriggeredAt: row.lastTriggeredAt ?? null,
    hasSecret: row.hasSecret,
    createdAt: row.createdAt,
  }));

export type PlatformWebhookDto = z.infer<typeof platformWebhookDtoSchema>;

export const createWebhookResponseDtoSchema = z
  .object({
    webhook: platformWebhookDtoSchema,
    initialSigningSecret: z.string().min(8),
  })
  .strip();

export type CreateWebhookResponseDto = z.infer<
  typeof createWebhookResponseDtoSchema
>;

export const webhookDeliveryDtoSchema = z
  .object({
    id: uuidSchema,
    webhookId: uuidSchema,
    eventType: z.string(),
    payload: z.record(z.string(), z.unknown()).default({}),
    responseStatus: z.number().int().nullable().optional(),
    latencyMs: z.number().int().nullable().optional(),
    status: z.string(),
    errorMessage: z.string().nullable().optional(),
    deliveredAt: isoDateTimeSchema.nullable().optional(),
    createdAt: isoDateTimeSchema,
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    webhookId: row.webhookId,
    eventType: sanitizeAuditText(row.eventType, 120),
    safePayload: sanitizeAuditMetadata(row.payload, 20),
    responseStatus: row.responseStatus ?? null,
    latencyMs: row.latencyMs ?? null,
    status: sanitizeAuditText(row.status, 32).toUpperCase(),
    errorMessage: row.errorMessage
      ? redactInlineSensitiveText(sanitizeAuditText(row.errorMessage, 300))
      : null,
    deliveredAt: row.deliveredAt ?? null,
    createdAt: row.createdAt,
  }));

export type WebhookDeliveryDto = z.infer<typeof webhookDeliveryDtoSchema>;

// ─── One-Time Secret Masking Helpers ─────────────────────────────────────────

export function maskOneTimeSecret(secret: string): string {
  if (!secret) return "••••••••";
  if (secret.length <= 12) return "••••••••";
  return `${secret.slice(0, 8)}••••••••••••••••${secret.slice(-4)}`;
}
