/**
 * Phase SA-10: Pure domain helpers, strict validation, safe-field projection,
 * PII/secret redaction, loaded-page client filtering/sorting, redacted CSV
 * export generation, and sanitized error classification for Platform Audit Logs.
 *
 * SECURITY BOUNDARIES:
 * - Mirrors the verified backend contract (`backend/src/modules/platform/` and
 *   `backend/src/modules/rbac/`) verbatim — zero invented endpoints, params,
 *   totals, actor names, or tenant names.
 * - Drops `ipAddress`, `userAgent`, raw request/response bodies, credentials,
 *   tokens, session IDs, and PII before rendering or exporting.
 * - Read-only: exposes ZERO edit, delete, replay, restore, or triage helpers.
 * - Uses canonical IAM permission keys from SA-05 (`lib/iam/canonicalCatalog.ts`).
 */

import { z } from "zod";
import {
  PlatformApiError,
  extractPlatformCsrfReasonCode,
  isPlatformCsrfErrorCode,
} from "@/lib/api/dataSource";
import { generateCsvContent } from "@/lib/utils/csv-export";

// ─── Canonical Permissions & Constants ───────────────────────────────────────

export const AUDIT_PERMISSIONS = {
  read: "audit.logs.read",
  export: "audit.logs.export",
  governanceManage: "audit.governance.manage",
  organizationsRead: "organizations.read",
  iamUsersRead: "iam.users.read",
} as const;

export const PLATFORM_AUDIT_SCOPES = ["PLATFORM", "TENANT"] as const;
export type PlatformAuditScope = (typeof PLATFORM_AUDIT_SCOPES)[number];

export const PLATFORM_AUDIT_VISIBILITIES = [
  "PLATFORM_ONLY",
  "TENANT_VISIBLE",
] as const;
export type PlatformAuditVisibility =
  (typeof PLATFORM_AUDIT_VISIBILITIES)[number];

export const PLATFORM_AUDIT_ACTOR_TYPES = [
  "PLATFORM_USER",
  "TENANT_USER",
  "SYSTEM",
  "API_CLIENT",
  "WEBHOOK",
] as const;
export type PlatformAuditActorType =
  (typeof PLATFORM_AUDIT_ACTOR_TYPES)[number];

export const PLATFORM_AUDIT_OUTCOMES = [
  "SUCCESS",
  "FAILURE",
  "DENIED",
] as const;
export type PlatformAuditOutcome = (typeof PLATFORM_AUDIT_OUTCOMES)[number];

export const RBAC_AUDIT_ACTIONS = [
  "PERMISSION_SYNCED",
  "ROLE_CREATED",
  "ROLE_UPDATED",
  "ROLE_DUPLICATED",
  "ROLE_ACTIVATED",
  "ROLE_DEACTIVATED",
  "ROLE_DELETED",
  "ROLE_PERMISSIONS_UPDATED",
  "ROLE_SCOPE_UPDATED",
  "ROLE_ASSIGNED",
  "ROLE_ASSIGNMENT_UPDATED",
  "ROLE_REVOKED",
  "ROLE_ASSIGNMENT_EXPIRED",
  "OVERRIDE_GRANTED",
  "OVERRIDE_DENIED_CREATED",
  "OVERRIDE_REVOKED",
  "OVERRIDE_EXPIRED",
  "SUPPORT_ACCESS_REQUESTED",
  "SUPPORT_ACCESS_APPROVED",
  "SUPPORT_ACCESS_REJECTED",
  "SUPPORT_ACCESS_REVOKED",
  "SUPPORT_ACCESS_EXPIRED",
  "SUPPORT_ACCESS_USED",
  "ENTITLEMENT_UPDATED",
  "ACCESS_DENIED",
] as const;
export type RbacAuditAction = (typeof RBAC_AUDIT_ACTIONS)[number];

export const PLATFORM_AUDIT_PAGE_SIZES = [25, 50, 100, 200] as const;
export type PlatformAuditPageSize = (typeof PLATFORM_AUDIT_PAGE_SIZES)[number];

/** Default row cap applied by backend audit exports (`auditExportFiltersSchema`). */
export const SERVER_AUDIT_EXPORT_DEFAULT_ROWS = 200;

/** Hard cap enforced by backend audit exports (`GET /audit/export` & `POST /audit/exports`, SA-15 / TD-SA10-001). */
export const SERVER_AUDIT_EXPORT_MAX_ROWS = 5000;

/** Supported export row-limit presets for the export modal. */
export const SERVER_AUDIT_EXPORT_LIMIT_OPTIONS = [200, 500, 1000, 2000, 5000] as const;

/** Hard cap enforced by backend `listAuditExports` (`.limit(50)` — TD-SA10-005). */
export const SERVER_AUDIT_EXPORT_RECEIPTS_LIMIT = 50;

/** Hard cap enforced by backend `listPlatformPermissionAuditLogs` (`.limit(200)`). */
export const RBAC_AUDIT_MAX_LIMIT = 200;

/**
 * Verified backend `resourceType` values observed across `backend/src/modules/platform/`.
 * Custom free-text exact-match values are still allowed (backend accepts string <= 120 chars).
 */
export const KNOWN_PLATFORM_AUDIT_RESOURCE_TYPES = [
  "campus",
  "organization",
  "platform_addon",
  "platform_analytics",
  "platform_api_client",
  "platform_approval",
  "platform_audit_export",
  "platform_billing_adjustment",
  "platform_billing_notification",
  "platform_billing_webhook_event",
  "platform_break_glass",
  "platform_catalog",
  "platform_control_plane_sweep",
  "platform_credit_note",
  "platform_discount_code",
  "platform_dunning_attempt",
  "platform_external_refund",
  "platform_feature",
  "platform_governance",
  "platform_incident",
  "platform_invoice",
  "platform_module",
  "platform_notice",
  "platform_operational_exception",
  "platform_operator_invitation",
  "platform_oversight",
  "platform_payment",
  "platform_plan",
  "platform_provisioning_job",
  "platform_refund",
  "platform_role",
  "platform_setting",
  "platform_subscription",
  "platform_subscription_addon",
  "platform_support_access_grant",
  "platform_support_sla_policy",
  "platform_support_ticket",
  "platform_tax_config",
  "platform_tenant_integration",
  "platform_user",
  "platform_webhook",
  "tenant_entitlement_override",
  "tenant_registration_review",
  "tenant_role",
  "tenant_subscription",
] as const;

/**
 * Curated exact-match `action` suggestions drawn verbatim from backend platform repositories.
 * Users may enter any exact action string (max 120 chars).
 */
export const KNOWN_PLATFORM_AUDIT_ACTION_PRESETS = [
  "platform.audit.exported",
  "platform.audit.export_denied",
  "platform.organization.updated",
  "platform.tenant.campus_created",
  "platform.provisioning.completed",
  "platform.operator.created",
  "platform.operator.updated",
  "platform.operator.invitation_created",
  "platform.operator.invitation_resent",
  "platform.operator.invitation_revoked",
  "platform.operator.sessions_revoked",
  "platform.break_glass.requested",
  "platform.break_glass.activated",
  "platform.break_glass.rejected",
  "platform.break_glass.revoked",
  "platform.catalog.synced",
  "platform.feature.registered",
  "platform.feature.updated",
  "platform.plan.created",
  "platform.plan.updated",
  "platform.plan.features_updated",
  "platform.entitlement_override.created",
  "platform.entitlement_override.approval_requested",
  "platform.entitlement_override.revoked",
  "platform.subscription.activated",
  "platform.subscription.renewed",
  "platform.subscription.cancellation_executed",
  "platform.subscription.grace_expired_suspended",
  "platform.subscription.addon_assigned",
  "platform.subscription.addon_removed",
  "platform.invoice.generated",
  "platform.invoice.voided",
  "platform.payment.checkout_initiated",
  "platform.payment.verified_settled",
  "platform.payment.failed_recorded",
  "platform.refund.requested",
  "platform.refund.approved_completed",
  "platform.refund.rejected",
  "platform.credit_note.issued",
  "platform.billing_adjustment.requested",
  "platform.billing_adjustment.approved",
  "platform.billing_notification.requeued",
  "platform.approval.submitted",
  "platform.approval.execution_succeeded",
  "platform.approval.execution_failed",
  "platform.approval.decide_denied",
  "platform.exception.created",
  "platform.exception.updated",
  "platform.support_ticket.created",
  "platform.support_ticket.updated",
  "platform.support_sla_policy.upserted",
  "platform.support_access.approve_denied",
  "platform.incident.created",
  "platform.incident.updated",
  "platform.setting.updated",
  "platform.notice.created",
  "platform.notice.published",
] as const;

export const AUDIT_LOADED_SORT_OPTIONS = [
  "occurred_desc",
  "occurred_asc",
  "action_asc",
  "action_desc",
  "outcome_asc",
] as const;
export type AuditLoadedSortOption = (typeof AUDIT_LOADED_SORT_OPTIONS)[number];

export const AUDIT_TABS = [
  "explorer",
  "rbac",
  "exports",
  "unavailable",
] as const;
export type AuditTabId = (typeof AUDIT_TABS)[number];

export const AUDIT_TD_SA09_002_NOTICE =
  "Critical backend security defect TD-SA09-002 remains OPEN: GET /support/tickets/:id/inspect does not independently verify that the active support access grant matches the inspected ticket reference or linked supportAccessGrantId. Support-access audit history resides in permission_audit_logs (not audit_events) and lacks tenant/grant server filters (TD-SA09-007). Complete support-access audit coverage cannot be claimed.";

export const AUDIT_IMMUTABILITY_NOTICE =
  "Audit logs are immutable append-only backend records. Editing, deleting, replaying, restoring, or rewriting audit events is strictly prohibited and unsupported.";

// ─── Strict Validation Schemas ───────────────────────────────────────────────

const uuidSchema = z.uuid("Must be a valid UUID.");

const isoDateTimeSchema = z.string().trim().refine(
  (val) => !Number.isNaN(Date.parse(val)),
  "Must be a valid ISO timestamp."
);

/**
 * Mirrors backend `queryAuditLogsQuerySchema` (`.strict()`).
 * Rejects unsupported `search`, `status`, `category`, `severity`, `actorId`,
 * `resourceId`, `campusId`, `scope`, `visibility`, `correlationId`, and `sortBy`.
 */
export const platformAuditQueryInputSchema = z
  .object({
    page: z.number().int().min(1).max(10_000).default(1),
    limit: z.number().int().min(1).max(200).default(25),
    tenantId: uuidSchema.optional(),
    action: z.string().trim().min(1).max(120).optional(),
    resourceType: z.string().trim().min(1).max(120).optional(),
    actorType: z.enum(PLATFORM_AUDIT_ACTOR_TYPES).optional(),
    outcome: z.enum(PLATFORM_AUDIT_OUTCOMES).optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.from && v.to && Date.parse(v.from) > Date.parse(v.to)) {
      ctx.addIssue({
        code: "custom",
        path: ["from"],
        message: "Start date/time must be earlier than or equal to end date/time.",
      });
    }
  });

export type PlatformAuditQueryInput = z.infer<
  typeof platformAuditQueryInputSchema
>;

/**
 * Strictly mirrors SA-15 backend `auditExportFiltersSchema`
 * (`backend/src/modules/platform/platform.schemas.ts:3972-3993`).
 * Enforced for both `POST /api/platform/v1/audit/exports` (JSON body) and
 * read-only `GET /api/platform/v1/audit/export` (query parameters).
 */
export const platformAuditServerExportQuerySchema = z
  .object({
    tenantId: uuidSchema.optional(),
    action: z.string().trim().min(1).max(120).optional(),
    resourceType: z.string().trim().min(1).max(120).optional(),
    actorType: z.enum(PLATFORM_AUDIT_ACTOR_TYPES).optional(),
    outcome: z.enum(PLATFORM_AUDIT_OUTCOMES).optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
    format: z.literal("CSV").optional(),
    limit: z
      .number()
      .int("Export limit must be a whole number.")
      .min(1, "Export limit must be at least 1.")
      .max(SERVER_AUDIT_EXPORT_MAX_ROWS, `Export limit cannot exceed ${SERVER_AUDIT_EXPORT_MAX_ROWS}.`)
      .optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.from && v.to && Date.parse(v.from) > Date.parse(v.to)) {
      ctx.addIssue({
        code: "custom",
        path: ["from"],
        message: "Start date/time must be earlier than or equal to end date/time.",
      });
    }
  });

export type PlatformAuditServerExportQuery = z.infer<
  typeof platformAuditServerExportQuerySchema
>;

/** Strict request payload schema for `POST /api/platform/v1/audit/exports`. */
export const createAuditExportRequestSchema = platformAuditServerExportQuerySchema;

export type CreateAuditExportRequestInput = z.infer<
  typeof createAuditExportRequestSchema
>;

export const auditExportTruncationSchema = z
  .object({
    limit: z.number().int().min(1),
    exportedCount: z.number().int().min(0),
    totalMatched: z.number().int().min(0),
    truncated: z.boolean(),
  })
  .strip();

export type AuditExportTruncation = z.infer<typeof auditExportTruncationSchema>;

export const rbacAuditQueryInputSchema = z
  .object({
    action: z.enum(RBAC_AUDIT_ACTIONS).optional(),
    targetUserId: uuidSchema.optional(),
    targetRoleId: uuidSchema.optional(),
    limit: z.number().int().min(1).max(RBAC_AUDIT_MAX_LIMIT).default(50),
  })
  .strict();

export type RbacAuditQueryInput = z.infer<typeof rbacAuditQueryInputSchema>;

// ─── Safe Redaction & Field-Allowlist Projection ─────────────────────────────

export const AUDIT_REDACTED_PLACEHOLDER = "[REDACTED]";
export const AUDIT_OMITTED_PAYLOAD_PLACEHOLDER = "[OMITTED — raw payload blocked]";

const MAX_DISPLAY_STRING_LENGTH = 240;
const MAX_METADATA_ENTRIES = 25;
const MAX_METADATA_DEPTH = 2;

const BLOCKED_CONTAINER_KEYS = new Set([
  "requestbody",
  "responsebody",
  "rawbody",
  "body",
  "headers",
  "rawheaders",
  "reqheaders",
  "resheaders",
  "cookie",
  "cookies",
  "setcookie",
  "payload",
  "rawrequest",
  "rawresponse",
  "raw",
  "credentials",
  "credential",
  "secrets",
  "auth",
  "previousstate",
  "newstate",
]);

const SENSITIVE_KEY_EXACT_TOKENS = new Set([
  "dob",
  "ssn",
  "nin",
  "bvn",
  "pan",
  "cvv",
  "cvc",
  "iban",
]);

const SENSITIVE_KEY_FRAGMENTS = [
  "password",
  "passwd",
  "secret",
  "token",
  "apikey",
  "apisecret",
  "clientsecret",
  "accesskey",
  "privatekey",
  "signingkey",
  "encryptionkey",
  "sessionkey",
  "sessionid",
  "authorization",
  "cookie",
  "csrf",
  "credential",
  "signature",
  "webhookhash",
  "webhooksecret",
  "webhooksignature",
  "paystacksignature",
  "stripesignature",
  "verifhash",
  "connectionstring",
  "databaseurl",
  "redisurl",
  "recoverycode",
  "backupcode",
  "totp",
  "otpauth",
  "manualentrykey",
  "passcode",
  "mfacode",
  "pepper",
  "hash",
  "idempotencykey",
  "otelheaders",
  "otlpheaders",
  "email",
  "phone",
  "mobile",
  "address",
  "dateofbirth",
  "nationalid",
  "passport",
  "driverslicense",
  "taxid",
  "bankaccount",
  "accountnumber",
  "routingnumber",
  "sortcode",
  "cardnumber",
  "cardpan",
  "primaryaccountnumber",
  "salary",
  "netpay",
  "grosspay",
  "payroll",
  "diagnosis",
  "medical",
  "clinical",
  "allergy",
  "allergies",
  "safeguarding",
  "childprotection",
  "counselling",
  "ipaddress",
  "useragent",
  "remoteaddr",
] as const;

const NON_SECRET_BOOLEAN_KEYS = new Set(["mustchangepassword"]);
const NON_SECRET_NUMERIC_KEYS = new Set([
  "attemptsremaining",
  "revokedtokencount",
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function splitKeyTokens(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function isBlockedContainerKey(key: string): boolean {
  return BLOCKED_CONTAINER_KEYS.has(normalizeKey(key));
}

function isSensitiveAuditKey(key: string, value: unknown): boolean {
  const norm = normalizeKey(key);
  if (NON_SECRET_BOOLEAN_KEYS.has(norm) && typeof value === "boolean") {
    return false;
  }
  if (
    NON_SECRET_NUMERIC_KEYS.has(norm) &&
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    return false;
  }
  const tokens = splitKeyTokens(key);
  if (tokens.some((tok) => SENSITIVE_KEY_EXACT_TOKENS.has(tok))) {
    return true;
  }
  return SENSITIVE_KEY_FRAGMENTS.some((frag) => norm.includes(frag));
}

/** Strips unsafe control characters from displayed text. */
export function sanitizeAuditText(
  value: string | null | undefined,
  maxLength = MAX_DISPLAY_STRING_LENGTH
): string {
  if (typeof value !== "string") return "";
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      out += " ";
    } else {
      out += value[i];
    }
  }
  const collapsed = out.trim();
  if (collapsed.length > maxLength) {
    return `${collapsed.slice(0, maxLength - 1)}…`;
  }
  return collapsed;
}

/** Redacts inline credentials, bearer tokens, JWTs, DB URIs, and emails in free text. */
export function redactInlineSensitiveText(raw: string): string {
  let out = raw;
  // Bearer / Basic auth tokens
  out = out.replace(
    /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi,
    `$1 ${AUDIT_REDACTED_PLACEHOLDER}`
  );
  // JWT-shaped strings (3 dot-separated base64url segments)
  out = out.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    AUDIT_REDACTED_PLACEHOLDER
  );
  // Connection strings
  out = out.replace(
    /\b(?:postgres(?:ql)?|rediss?|mongodb(?:\+srv)?|mysql|amqp):\/\/[^\s"'<>]+/gi,
    AUDIT_REDACTED_PLACEHOLDER
  );
  // Common secret/API key prefixes
  out = out.replace(
    /\b(?:sk_live|sk_test|pk_live|whsec|ghp|gho|xoxb|xoxp|AKIA)[A-Za-z0-9_-]{10,}\b/g,
    AUDIT_REDACTED_PLACEHOLDER
  );
  // Email addresses inside free-text values
  out = out.replace(
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    AUDIT_REDACTED_PLACEHOLDER
  );
  return out;
}

export interface SafeMetadataEntry {
  readonly key: string;
  readonly value: string;
  readonly redacted: boolean;
}

export interface SafeMetadataSummary {
  readonly entries: SafeMetadataEntry[];
  readonly omittedCount: number;
}

/**
 * Produces flat, secret- and PII-redacted scalar entries from raw backend
 * `audit_events.metadata` or `platform_audit_exports.filters`.
 * Never dumps raw JSON payloads, headers, request/response bodies, or secrets.
 */
export function sanitizeAuditMetadata(
  raw: Record<string, unknown> | null | undefined,
  maxEntries = MAX_METADATA_ENTRIES
): SafeMetadataSummary {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { entries: [], omittedCount: 0 };
  }

  const entries: SafeMetadataEntry[] = [];
  let omittedCount = 0;

  const visit = (
    obj: Record<string, unknown>,
    prefix: string,
    depth: number
  ): void => {
    for (const [rawKey, value] of Object.entries(obj)) {
      if (entries.length >= maxEntries) {
        omittedCount += 1;
        continue;
      }

      const safeKey = sanitizeAuditText(rawKey, 64);
      if (!safeKey) continue;
      const fullKey = prefix ? `${prefix}.${safeKey}` : safeKey;

      if (isBlockedContainerKey(rawKey)) {
        entries.push({
          key: fullKey,
          value: AUDIT_OMITTED_PAYLOAD_PLACEHOLDER,
          redacted: true,
        });
        continue;
      }

      if (isSensitiveAuditKey(rawKey, value)) {
        entries.push({
          key: fullKey,
          value: AUDIT_REDACTED_PLACEHOLDER,
          redacted: true,
        });
        continue;
      }

      if (value === null || value === undefined) {
        entries.push({ key: fullKey, value: "null", redacted: false });
        continue;
      }

      if (typeof value === "boolean") {
        entries.push({
          key: fullKey,
          value: value ? "true" : "false",
          redacted: false,
        });
        continue;
      }

      if (typeof value === "number") {
        entries.push({
          key: fullKey,
          value: Number.isFinite(value) ? String(value) : "null",
          redacted: false,
        });
        continue;
      }

      if (typeof value === "string") {
        const cleaned = sanitizeAuditText(value, MAX_DISPLAY_STRING_LENGTH);
        const redactedText = redactInlineSensitiveText(cleaned);
        entries.push({
          key: fullKey,
          value: redactedText,
          redacted: redactedText !== cleaned,
        });
        continue;
      }

      if (Array.isArray(value)) {
        if (value.length === 0) {
          entries.push({ key: fullKey, value: "[]", redacted: false });
          continue;
        }
        const scalars = value.slice(0, 6).every(
          (item) =>
            item === null ||
            typeof item === "string" ||
            typeof item === "number" ||
            typeof item === "boolean"
        );
        if (scalars && value.length <= 6) {
          const rendered = value
            .map((item) =>
              typeof item === "string"
                ? redactInlineSensitiveText(sanitizeAuditText(item, 48))
                : String(item)
            )
            .join(", ");
          entries.push({
            key: fullKey,
            value: `[${rendered}]`,
            redacted: rendered.includes(AUDIT_REDACTED_PLACEHOLDER),
          });
        } else {
          entries.push({
            key: fullKey,
            value: `[${value.length} items omitted]`,
            redacted: true,
          });
        }
        continue;
      }

      if (typeof value === "object") {
        if (depth >= MAX_METADATA_DEPTH) {
          omittedCount += 1;
          continue;
        }
        visit(value as Record<string, unknown>, fullKey, depth + 1);
      }
    }
  };

  visit(raw, "", 0);
  return { entries, omittedCount };
}

/**
 * Explicit allowlist schema for `audit_events` rows returned by `GET /audit/logs`.
 * Uses `.strip()` so `ipAddress`, `userAgent`, and any unexpected/internal fields
 * are discarded immediately and never enter React state or exports.
 */
const safeRawAuditEventSchema = z
  .object({
    id: z.string().trim().min(1),
    occurredAt: isoDateTimeSchema,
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
    createdAt: isoDateTimeSchema.optional(),
  })
  .strip();

export interface SafePlatformAuditEvent {
  readonly id: string;
  readonly occurredAt: string;
  readonly scope: string;
  readonly visibility: string;
  readonly tenantId: string | null;
  readonly campusId: string | null;
  readonly actorType: string;
  readonly actorId: string | null;
  readonly action: string;
  readonly outcome: string;
  readonly resourceType: string;
  readonly resourceId: string | null;
  readonly requestId: string | null;
  readonly correlationId: string | null;
  readonly createdAt: string | null;
  readonly safeMetadata: SafeMetadataSummary;
  readonly isUnknownOutcome: boolean;
  readonly isUnknownActorType: boolean;
}

const KNOWN_OUTCOMES_SET = new Set<string>(PLATFORM_AUDIT_OUTCOMES);
const KNOWN_ACTOR_TYPES_SET = new Set<string>(PLATFORM_AUDIT_ACTOR_TYPES);

/**
 * Strictly validates, strips unsafe top-level fields (`ipAddress`, `userAgent`, etc.),
 * and redacts `metadata` on a single backend audit event DTO.
 */
export function projectSafeAuditEvent(raw: unknown): SafePlatformAuditEvent {
  const parsed = safeRawAuditEventSchema.parse(raw);
  const outcomeUpper = parsed.outcome.toUpperCase();
  const actorTypeUpper = parsed.actorType.toUpperCase();

  return {
    id: sanitizeAuditText(parsed.id, 128),
    occurredAt: parsed.occurredAt,
    scope: sanitizeAuditText(parsed.scope.toUpperCase(), 32),
    visibility: sanitizeAuditText(parsed.visibility.toUpperCase(), 32),
    tenantId: parsed.tenantId ? sanitizeAuditText(parsed.tenantId, 128) : null,
    campusId: parsed.campusId ? sanitizeAuditText(parsed.campusId, 128) : null,
    actorType: sanitizeAuditText(actorTypeUpper, 48),
    actorId: parsed.actorId ? sanitizeAuditText(parsed.actorId, 128) : null,
    action: sanitizeAuditText(parsed.action, 160),
    outcome: sanitizeAuditText(outcomeUpper, 32),
    resourceType: sanitizeAuditText(parsed.resourceType, 120),
    resourceId: parsed.resourceId
      ? sanitizeAuditText(parsed.resourceId, 160)
      : null,
    requestId: parsed.requestId
      ? sanitizeAuditText(parsed.requestId, 160)
      : null,
    correlationId: parsed.correlationId
      ? sanitizeAuditText(parsed.correlationId, 160)
      : null,
    createdAt: parsed.createdAt ?? null,
    safeMetadata: sanitizeAuditMetadata(parsed.metadata),
    isUnknownOutcome: !KNOWN_OUTCOMES_SET.has(outcomeUpper),
    isUnknownActorType: !KNOWN_ACTOR_TYPES_SET.has(actorTypeUpper),
  };
}

/** Projects an array of raw audit events while failing strictly on malformed envelopes. */
export function projectSafeAuditEventList(
  items: readonly unknown[]
): SafePlatformAuditEvent[] {
  return items.map(projectSafeAuditEvent);
}

const safeRawExportReceiptSchema = z
  .object({
    id: z.string().trim().min(1),
    exportedBy: z.string().trim().min(1),
    format: z.string().trim().min(1),
    filters: z.record(z.string(), z.unknown()).optional(),
    rowCount: z.number().int().min(0),
    sha256Digest: z.string().trim().min(1),
    createdAt: isoDateTimeSchema,
  })
  .strip();

export interface SafeAuditExportReceipt {
  readonly id: string;
  readonly exportedBy: string;
  readonly format: string;
  readonly safeFilters: SafeMetadataSummary;
  readonly rowCount: number;
  readonly sha256Digest: string;
  readonly createdAt: string;
}

export function projectSafeExportReceipt(raw: unknown): SafeAuditExportReceipt {
  const parsed = safeRawExportReceiptSchema.parse(raw);
  return {
    id: sanitizeAuditText(parsed.id, 128),
    exportedBy: sanitizeAuditText(parsed.exportedBy, 128),
    format: sanitizeAuditText(parsed.format.toUpperCase(), 32),
    safeFilters: sanitizeAuditMetadata(parsed.filters, 12),
    rowCount: parsed.rowCount,
    sha256Digest: sanitizeAuditText(parsed.sha256Digest, 128),
    createdAt: parsed.createdAt,
  };
}

/**
 * Strict `.strip()` response schema for `POST /api/platform/v1/audit/exports`.
 * Sanitizes receipt filters via `projectSafeExportReceipt` so raw metadata,
 * IP addresses, and user agents never leak into UI state.
 */
export const createAuditExportResponseSchema = z
  .object({
    exportReceipt: safeRawExportReceiptSchema,
    csv: z.string(),
    truncation: auditExportTruncationSchema,
    idempotentReplay: z.boolean().default(false),
  })
  .strip()
  .transform((payload) => ({
    exportReceipt: projectSafeExportReceipt(payload.exportReceipt),
    csv: payload.csv,
    truncation: payload.truncation,
    idempotentReplay: payload.idempotentReplay,
  }));

export type CreateAuditExportResponseDto = z.infer<
  typeof createAuditExportResponseSchema
>;

/**
 * Truthful audit export lifecycle states supported by the synchronous SA-15 backend.
 * Note: The backend does NOT return async `queued` or `processing` job statuses;
 * `POST /audit/exports` returns the committed receipt synchronously or fails.
 */
export type AuditExportUiStatus =
  | "idle"
  | "request_accepted_submitting"
  | "completed"
  | "replayed"
  | "failed"
  | "uncertain";

export function isUncertainAuditExportError(err: unknown): boolean {
  if (!(err instanceof PlatformApiError)) return true;
  if (err.retrySkipped) return true;
  if (err.code === "NETWORK_ERROR" || err.code === "REQUEST_TIMEOUT") {
    return true;
  }
  if (err.statusCode === 0 || err.statusCode === 408 || err.statusCode >= 500) {
    // Explicit 503 RATE_LIMITER_UNAVAILABLE fails closed BEFORE any DB write.
    const detailsObj =
      err.details && typeof err.details === "object"
        ? (err.details as Record<string, unknown>)
        : null;
    if (
      err.statusCode === 503 &&
      detailsObj?.reasonCode === "RATE_LIMITER_UNAVAILABLE"
    ) {
      return false;
    }
    return true;
  }
  return false;
}

// ─── Date Boundary Helpers ───────────────────────────────────────────────────

/**
 * Converts a `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` / ISO string into a strict UTC
 * ISO datetime string accepted by backend `z.iso.datetime()`.
 * Returns `null` when empty or invalid.
 */
export function toAuditIsoBoundary(
  raw: string | undefined | null,
  boundary: "start" | "end"
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let candidate: string;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    candidate =
      boundary === "start"
        ? `${trimmed}T00:00:00.000Z`
        : `${trimmed}T23:59:59.999Z`;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    candidate =
      boundary === "start" ? `${trimmed}:00.000Z` : `${trimmed}:59.999Z`;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    candidate =
      boundary === "start" ? `${trimmed}.000Z` : `${trimmed}.999Z`;
  } else {
    candidate = trimmed;
  }

  const ms = Date.parse(candidate);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

export interface ServerFilterDraft {
  tenantId: string;
  action: string;
  resourceType: string;
  actorType: string;
  outcome: string;
  from: string;
  to: string;
}

export interface BuildServerQueryResult {
  query?: PlatformAuditQueryInput;
  errors: Record<string, string>;
}

/**
 * Validates and builds strictly supported server query params for `GET /audit/logs`.
 * Never includes unsupported params (`search`, `status`, `category`, `severity`,
 * `actorId`, `resourceId`, `sortBy`).
 */
export function buildPlatformAuditServerQuery(
  draft: ServerFilterDraft,
  page: number,
  limit: number
): BuildServerQueryResult {
  const errors: Record<string, string> = {};
  const payload: Record<string, unknown> = { page, limit };

  const tenantId = draft.tenantId.trim();
  if (tenantId) {
    if (!uuidSchema.safeParse(tenantId).success) {
      errors.tenantId = "Tenant ID must be a valid UUID.";
    } else {
      payload.tenantId = tenantId;
    }
  }

  const action = draft.action.trim();
  if (action) {
    if (action.length > 120) {
      errors.action = "Action must be 120 characters or fewer.";
    } else {
      payload.action = action;
    }
  }

  const resourceType = draft.resourceType.trim();
  if (resourceType) {
    if (resourceType.length > 120) {
      errors.resourceType = "Resource type must be 120 characters or fewer.";
    } else {
      payload.resourceType = resourceType;
    }
  }

  const actorType = draft.actorType.trim().toUpperCase();
  if (actorType && actorType !== "ALL") {
    if (!KNOWN_ACTOR_TYPES_SET.has(actorType)) {
      errors.actorType = "Unsupported actor type.";
    } else {
      payload.actorType = actorType;
    }
  }

  const outcome = draft.outcome.trim().toUpperCase();
  if (outcome && outcome !== "ALL") {
    if (!KNOWN_OUTCOMES_SET.has(outcome)) {
      errors.outcome = "Unsupported outcome.";
    } else {
      payload.outcome = outcome;
    }
  }

  const rawFrom = draft.from.trim();
  if (rawFrom) {
    const iso = toAuditIsoBoundary(rawFrom, "start");
    if (!iso) {
      errors.from = "Invalid start date/time.";
    } else {
      payload.from = iso;
    }
  }

  const rawTo = draft.to.trim();
  if (rawTo) {
    const iso = toAuditIsoBoundary(rawTo, "end");
    if (!iso) {
      errors.to = "Invalid end date/time.";
    } else {
      payload.to = iso;
    }
  }

  if (Object.keys(errors).length > 0) {
    return { errors };
  }

  const parsed = platformAuditQueryInputSchema.safeParse(payload);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "query");
      if (!errors[key]) errors[key] = issue.message;
    }
    return { errors };
  }

  return { query: parsed.data, errors: {} };
}

/**
 * Builds the strictly aligned server-side export payload for SA-15
 * `POST /api/platform/v1/audit/exports` and read-only `GET /api/platform/v1/audit/export`.
 * SA-15 fixed SQL filtering so `actorType` and `outcome` are now honored verbatim.
 */
export function buildServerAuditExportQuery(
  serverQuery: PlatformAuditQueryInput,
  limit?: number
): {
  exportQuery: PlatformAuditServerExportQuery;
  ignoredFilters: Array<"actorType" | "outcome">;
} {
  const candidate: Record<string, unknown> = {};
  if (serverQuery.tenantId) candidate.tenantId = serverQuery.tenantId;
  if (serverQuery.action) candidate.action = serverQuery.action;
  if (serverQuery.resourceType) candidate.resourceType = serverQuery.resourceType;
  if (serverQuery.actorType) candidate.actorType = serverQuery.actorType;
  if (serverQuery.outcome) candidate.outcome = serverQuery.outcome;
  if (serverQuery.from) candidate.from = serverQuery.from;
  if (serverQuery.to) candidate.to = serverQuery.to;
  if (limit !== undefined) candidate.limit = limit;

  return {
    exportQuery: platformAuditServerExportQuerySchema.parse(candidate),
    ignoredFilters: [],
  };
}

// ─── Loaded-Page-Only Client Filtering & Sorting ─────────────────────────────

export interface LoadedPageClientFilter {
  searchText: string;
  actorId: string;
  resourceId: string;
  scope: string;
  visibility: string;
  sortBy: AuditLoadedSortOption;
}

export const EMPTY_LOADED_PAGE_FILTER: LoadedPageClientFilter = {
  searchText: "",
  actorId: "",
  resourceId: "",
  scope: "ALL",
  visibility: "ALL",
  sortBy: "occurred_desc",
};

/**
 * Filters and sorts ONLY the currently loaded page of audit events.
 * Callers MUST label this explicitly as "Filter loaded records only."
 */
export function filterAndSortLoadedAuditEvents(
  events: readonly SafePlatformAuditEvent[],
  filter: LoadedPageClientFilter
): SafePlatformAuditEvent[] {
  const q = filter.searchText.trim().toLowerCase();
  const actorNeedle = filter.actorId.trim().toLowerCase();
  const resourceNeedle = filter.resourceId.trim().toLowerCase();
  const scopeFilter = filter.scope.trim().toUpperCase();
  const visFilter = filter.visibility.trim().toUpperCase();

  const filtered = events.filter((ev) => {
    if (scopeFilter && scopeFilter !== "ALL" && ev.scope !== scopeFilter) {
      return false;
    }
    if (visFilter && visFilter !== "ALL" && ev.visibility !== visFilter) {
      return false;
    }
    if (
      actorNeedle &&
      !(ev.actorId ?? "").toLowerCase().includes(actorNeedle)
    ) {
      return false;
    }
    if (
      resourceNeedle &&
      !(ev.resourceId ?? "").toLowerCase().includes(resourceNeedle)
    ) {
      return false;
    }
    if (q) {
      const haystack = [
        ev.id,
        ev.action,
        ev.resourceType,
        ev.resourceId ?? "",
        ev.actorType,
        ev.actorId ?? "",
        ev.tenantId ?? "",
        ev.campusId ?? "",
        ev.outcome,
        ev.requestId ?? "",
        ev.correlationId ?? "",
        ...ev.safeMetadata.entries.map((m) => `${m.key} ${m.value}`),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (filter.sortBy) {
      case "occurred_asc": {
        const diff = Date.parse(a.occurredAt) - Date.parse(b.occurredAt);
        return diff !== 0 ? diff : a.id.localeCompare(b.id);
      }
      case "action_asc": {
        const diff = a.action.localeCompare(b.action);
        return diff !== 0 ? diff : Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
      }
      case "action_desc": {
        const diff = b.action.localeCompare(a.action);
        return diff !== 0 ? diff : Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
      }
      case "outcome_asc": {
        const diff = a.outcome.localeCompare(b.outcome);
        return diff !== 0 ? diff : Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
      }
      case "occurred_desc":
      default: {
        const diff = Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      }
    }
  });

  return sorted;
}

/** Counts summary stats strictly over the currently loaded page (never platform-wide). */
export interface LoadedPageAuditSummary {
  readonly loadedCount: number;
  readonly successCount: number;
  readonly failureCount: number;
  readonly deniedCount: number;
  readonly uniqueTenantCount: number;
}

export function computeLoadedPageSummary(
  events: readonly SafePlatformAuditEvent[]
): LoadedPageAuditSummary {
  let successCount = 0;
  let failureCount = 0;
  let deniedCount = 0;
  const tenants = new Set<string>();

  for (const ev of events) {
    if (ev.outcome === "SUCCESS") successCount += 1;
    else if (ev.outcome === "FAILURE") failureCount += 1;
    else if (ev.outcome === "DENIED") deniedCount += 1;
    if (ev.tenantId) tenants.add(ev.tenantId);
  }

  return {
    loadedCount: events.length,
    successCount,
    failureCount,
    deniedCount,
    uniqueTenantCount: tenants.size,
  };
}

// ─── Formula-Safe Redacted CSV Export (Loaded Page Only) ─────────────────────

/**
 * Generates an RFC 4180 formula-safe CSV strictly from already-loaded,
 * already-projected safe audit records. Omits `ipAddress`, `userAgent`,
 * and raw `metadata` entirely.
 */
export function buildLoadedAuditPageCsv(
  events: readonly SafePlatformAuditEvent[],
  context: {
    page: number;
    limit: number;
    clientRefined: boolean;
    generatedAt?: string;
  }
): string {
  const generatedAt = context.generatedAt ?? new Date().toISOString();
  const headers = [
    "Event ID",
    "Occurred At (UTC)",
    "Scope",
    "Visibility",
    "Actor Type",
    "Actor ID",
    "Action",
    "Outcome",
    "Resource Type",
    "Resource ID",
    "Tenant ID",
    "Campus ID",
    "Request ID",
    "Correlation ID",
  ];

  const rows = events.map((ev) => [
    ev.id,
    ev.occurredAt,
    ev.scope,
    ev.visibility,
    ev.actorType,
    ev.actorId ?? "",
    ev.action,
    ev.outcome,
    ev.resourceType,
    ev.resourceId ?? "",
    ev.tenantId ?? "",
    ev.campusId ?? "",
    ev.requestId ?? "",
    ev.correlationId ?? "",
  ]);

  const commentLines = [
    "# PLATFORM AUDIT LOGS — LOADED PAGE CLIENT EXPORT ONLY",
    `# Generated At: ${generatedAt}`,
    `# Scope: ${events.length} currently loaded record(s) from page ${context.page} (page size ${context.limit})${context.clientRefined ? " after loaded-page client refinement" : ""}. NOT a complete platform-wide audit export.`,
    "# Backend omits total count (TD-SA10-002). Unfetched pages are NOT included.",
    "# Excluded fields: ipAddress, userAgent, raw metadata, credentials, tokens, session IDs, raw payloads, and PII.",
    "",
  ];

  return commentLines.join("\n") + generateCsvContent(headers, rows);
}

// ─── Safe Deep-Link Parsing & Building ───────────────────────────────────────

export interface ParsedAuditDeepLink {
  tab: AuditTabId;
  serverDraft: ServerFilterDraft;
  loadedFilter: LoadedPageClientFilter;
  rbacAction: string;
  rbacGrantId: string;
  ignoredUnsupportedParams: string[];
}

const AUDIT_TAB_SET = new Set<string>(AUDIT_TABS);
const RBAC_ACTION_SET = new Set<string>(RBAC_AUDIT_ACTIONS);

/**
 * Maps inbound URL query params cleanly onto supported server filters vs
 * loaded-page-only client filters, without ever forwarding unsupported params
 * (`category`, `search`, `searchQuery`, `severity`, `status`) to `/audit/logs`.
 */
export function parseAuditDeepLinkParams(params: {
  get(name: string): string | null;
}): ParsedAuditDeepLink {
  const ignoredUnsupportedParams: string[] = [];

  const rawTab = (params.get("tab") ?? "").trim().toLowerCase();
  const tab: AuditTabId = AUDIT_TAB_SET.has(rawTab)
    ? (rawTab as AuditTabId)
    : "explorer";

  const rawTenantId = (
    params.get("tenantId") ??
    params.get("organizationId") ??
    ""
  ).trim();
  const rawAction = (params.get("action") ?? "").trim();
  const rawResourceType = (params.get("resourceType") ?? "").trim();
  const rawActorType = (params.get("actorType") ?? "").trim().toUpperCase();
  const rawOutcome = (params.get("outcome") ?? "").trim().toUpperCase();
  const rawFrom = (params.get("from") ?? "").trim();
  const rawTo = (params.get("to") ?? "").trim();

  // Legacy inbound search/category params cannot be sent to GET /audit/logs (422).
  const legacySearch = (
    params.get("searchQuery") ??
    params.get("search") ??
    ""
  ).trim();
  const rawCategory = (params.get("category") ?? "").trim();
  const rawStatus = (params.get("status") ?? "").trim();
  const rawSeverity = (params.get("severity") ?? "").trim();

  if (rawCategory) ignoredUnsupportedParams.push(`category=${rawCategory}`);
  if (rawStatus) ignoredUnsupportedParams.push(`status=${rawStatus}`);
  if (rawSeverity) ignoredUnsupportedParams.push(`severity=${rawSeverity}`);

  const rawRbacAction = (params.get("rbacAction") ?? "").trim().toUpperCase();
  const rbacAction = RBAC_ACTION_SET.has(rawRbacAction) ? rawRbacAction : "ALL";
  const rbacGrantId = (params.get("grantId") ?? "").trim();

  return {
    tab,
    serverDraft: {
      tenantId: uuidSchema.safeParse(rawTenantId).success ? rawTenantId : "",
      action: rawAction.slice(0, 120),
      resourceType: rawResourceType.slice(0, 120),
      actorType: KNOWN_ACTOR_TYPES_SET.has(rawActorType) ? rawActorType : "ALL",
      outcome: KNOWN_OUTCOMES_SET.has(rawOutcome) ? rawOutcome : "ALL",
      from: rawFrom,
      to: rawTo,
    },
    loadedFilter: {
      searchText: legacySearch.slice(0, 120),
      actorId: (params.get("actorId") ?? "").trim().slice(0, 128),
      resourceId: (params.get("resourceId") ?? "").trim().slice(0, 128),
      scope: "ALL",
      visibility: "ALL",
      sortBy: "occurred_desc",
    },
    rbacAction,
    rbacGrantId: rbacGrantId.slice(0, 128),
    ignoredUnsupportedParams,
  };
}

/** Builds grounded internal deep-links to `/audit-logs` using supported params only. */
export function buildAuditLogsHref(params?: {
  tab?: AuditTabId;
  tenantId?: string | null;
  resourceType?: string | null;
  action?: string | null;
  actorType?: PlatformAuditActorType | null;
  outcome?: PlatformAuditOutcome | null;
  rbacAction?: RbacAuditAction | null;
  grantId?: string | null;
}): string {
  if (!params) return "/audit-logs";
  const sp = new URLSearchParams();
  if (params.tab && params.tab !== "explorer") sp.set("tab", params.tab);
  if (params.tenantId && uuidSchema.safeParse(params.tenantId).success) {
    sp.set("tenantId", params.tenantId);
  }
  if (params.resourceType?.trim()) {
    sp.set("resourceType", params.resourceType.trim());
  }
  if (params.action?.trim()) {
    sp.set("action", params.action.trim());
  }
  if (params.actorType) sp.set("actorType", params.actorType);
  if (params.outcome) sp.set("outcome", params.outcome);
  if (params.rbacAction) sp.set("rbacAction", params.rbacAction);
  if (params.grantId?.trim()) sp.set("grantId", params.grantId.trim());
  const qs = sp.toString();
  return qs ? `/audit-logs?${qs}` : "/audit-logs";
}

// ─── Display Formatting Helpers ──────────────────────────────────────────────

export function shortAuditId(id: string | null | undefined, length = 8): string {
  if (!id) return "—";
  const clean = sanitizeAuditText(id, 128);
  return clean.length > length ? `${clean.slice(0, length)}…` : clean;
}

export function formatAuditResourceTypeLabel(value: string): string {
  return sanitizeAuditText(value, 120).replace(/_/g, " ");
}

export function isValidAuditUuid(value: string): boolean {
  return uuidSchema.safeParse(value.trim()).success;
}

// ─── Sanitized Error Classification ──────────────────────────────────────────

export interface SanitizedAuditError {
  readonly title: string;
  readonly message: string;
  readonly statusCode: number;
  readonly code: string;
  readonly reasonCode: string | null;
  readonly requestId: string | null;
  readonly correlationId: string | null;
  readonly isAuthExpired: boolean;
  readonly isPermissionDenied: boolean;
  readonly isValidationError: boolean;
  readonly isRateLimited: boolean;
  readonly isServiceUnavailable: boolean;
  readonly isCsrfError: boolean;
  readonly retryAfterSeconds: number | null;
  readonly fieldErrors: Record<string, string[]>;
}

export function sanitizeAuditError(
  err: unknown,
  fallbackMessage = "Unable to load audit log data."
): SanitizedAuditError {
  if (err instanceof PlatformApiError) {
    const detailsObj =
      err.details && typeof err.details === "object"
        ? (err.details as Record<string, unknown>)
        : null;
    const rawReason =
      typeof detailsObj?.reasonCode === "string"
        ? detailsObj.reasonCode
        : null;
    const csrfCode = extractPlatformCsrfReasonCode(err.code, err.details);
    const isCsrfError = Boolean(csrfCode) || isPlatformCsrfErrorCode(err.code);
    const isAuthExpired =
      err.statusCode === 401 ||
      err.code === "AUTHENTICATION_REQUIRED" ||
      err.code === "SESSION_EXPIRED";
    const isPermissionDenied =
      !isCsrfError &&
      (err.statusCode === 403 ||
        err.code === "INSUFFICIENT_PERMISSION" ||
        err.code === "FORBIDDEN");
    const isValidationError =
      err.statusCode === 422 ||
      err.statusCode === 400 ||
      err.code === "VALIDATION_ERROR";
    const isRateLimited =
      err.statusCode === 429 || err.code === "RATE_LIMITED";
    const isServiceUnavailable =
      err.statusCode === 503 || err.code === "SERVICE_UNAVAILABLE";
    const isProtectionUnavailable =
      isServiceUnavailable && rawReason === "RATE_LIMITER_UNAVAILABLE";

    const title = isAuthExpired
      ? "Authentication Required"
      : isCsrfError
        ? "Security Token Rejected"
        : isPermissionDenied
          ? "Permission Denied"
          : isRateLimited
            ? "Rate Limited"
            : isProtectionUnavailable
              ? "Service Protection Unavailable"
              : isServiceUnavailable
                ? "Audit Service Temporarily Unavailable"
                : isValidationError
                  ? "Invalid Filter Parameters"
                  : err.statusCode >= 500
                    ? "Audit Service Unavailable"
                    : "Audit Request Failed";

    const message = redactInlineSensitiveText(
      sanitizeAuditText(err.message || fallbackMessage, 400)
    );

    const fieldErrors: Record<string, string[]> = {};
    if (err.errors && typeof err.errors === "object") {
      for (const [k, v] of Object.entries(err.errors)) {
        if (Array.isArray(v)) {
          fieldErrors[sanitizeAuditText(k, 64)] = v
            .slice(0, 3)
            .map((m) => redactInlineSensitiveText(sanitizeAuditText(String(m), 180)));
        }
      }
    }

    return {
      title,
      message,
      statusCode: err.statusCode,
      code: sanitizeAuditText(String(err.code || "API_ERROR"), 64),
      reasonCode: rawReason ? sanitizeAuditText(rawReason, 64) : csrfCode ?? null,
      requestId: err.requestId ? sanitizeAuditText(err.requestId, 128) : null,
      correlationId: err.correlationId
        ? sanitizeAuditText(err.correlationId, 128)
        : null,
      isAuthExpired,
      isPermissionDenied,
      isValidationError,
      isRateLimited,
      isServiceUnavailable,
      isCsrfError,
      retryAfterSeconds: err.retryAfterSeconds ?? null,
      fieldErrors,
    };
  }

  return {
    title: "Unexpected Audit Error",
    message: fallbackMessage,
    statusCode: 0,
    code: "UNKNOWN_ERROR",
    reasonCode: null,
    requestId: null,
    correlationId: null,
    isAuthExpired: false,
    isPermissionDenied: false,
    isValidationError: false,
    isRateLimited: false,
    isServiceUnavailable: false,
    isCsrfError: false,
    retryAfterSeconds: null,
    fieldErrors: {},
  };
}
