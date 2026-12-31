/**
 * Phase SA-11: Pure domain helpers, strict validation, honest delivery-state
 * interpretation, email masking, and sanitized error classification for the
 * Super Admin Communications workspace (`/communications`).
 *
 * SECURITY & HONESTY BOUNDARIES:
 * - Mirrors verified backend `/api/platform/v1/notices*` contracts verbatim.
 * - Never reports a platform notice row or EMAIL_PROVIDER=dev dispatch as
 *   confirmed external delivery (`TD-SA11-001`).
 * - Blocks UI republish of already-PUBLISHED/EXPIRED/ARCHIVED notices
 *   (`TD-SA11-002`: backend lacks republish guard).
 * - Masks email addresses returned in `platform_notice_deliveries.recipient`.
 * - Reuses SA-10 text/metadata redaction helpers from `lib/audit/auditManagement.ts`.
 */

import { z } from "zod";
import {
  PlatformApiError,
  extractPlatformCsrfReasonCode,
  isPlatformCsrfErrorCode,
} from "@/lib/api/dataSource";
import {
  redactInlineSensitiveText,
  sanitizeAuditText,
} from "@/lib/audit/auditManagement";

// ─── Canonical Permissions (Verified in lib/iam/canonicalCatalog.ts) ─────────

export const COMMUNICATIONS_PERMISSIONS = {
  noticesRead: "communications.notices.read",
  noticesManage: "communications.notices.manage",
  billingRead: "billing.subscriptions.read",
  billingPaymentsManage: "billing.payments.manage",
  auditRead: "audit.logs.read",
  organizationsRead: "organizations.read",
  plansRead: "billing.subscriptions.read",
} as const;

/**
 * Mirrors SA-15 backend enforcement (`SA14-SEC-001`):
 * `POST /api/platform/v1/notices/:id/acknowledge` requires canonical write
 * permission `communications.notices.manage`. Read-only notice access does
 * NOT grant acknowledgement capability.
 */
export function canAcknowledgeNotice(can: (permission: string) => boolean): boolean {
  return can(COMMUNICATIONS_PERMISSIONS.noticesManage);
}

// ─── Verified Backend Enums (platform-control.enums.ts) ──────────────────────

export const PLATFORM_NOTICE_CATEGORIES = [
  "MAINTENANCE",
  "SECURITY",
  "BILLING",
  "PRODUCT_UPDATE",
  "POLICY",
  "INCIDENT",
  "GENERAL",
] as const;
export type PlatformNoticeCategory =
  (typeof PLATFORM_NOTICE_CATEGORIES)[number];

export const PLATFORM_NOTICE_STATUSES = [
  "DRAFT",
  "SCHEDULED",
  "PUBLISHED",
  "EXPIRED",
  "ARCHIVED",
] as const;
export type PlatformNoticeStatus = (typeof PLATFORM_NOTICE_STATUSES)[number];

export const PLATFORM_NOTICE_TARGET_TYPES = [
  "GLOBAL",
  "TENANTS",
  "PLANS",
  "PLATFORM_OPERATORS",
] as const;
export type PlatformNoticeTargetType =
  (typeof PLATFORM_NOTICE_TARGET_TYPES)[number];

export const PLATFORM_NOTICE_SEVERITIES = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "CRITICAL",
] as const;
export type PlatformNoticeSeverity =
  (typeof PLATFORM_NOTICE_SEVERITIES)[number];

// ─── Helpers ─────────────────────────────────────────────────────────────────

const uuidSchema = z.uuid("Must be a valid UUID.");
const isoDateTimeSchema = z
  .string()
  .trim()
  .refine(
    (v) => !Number.isNaN(Date.parse(v)),
    "Must be a valid ISO-8601 timestamp."
  );

function hasDisallowedControlChars(
  value: string,
  allowNewlines = false
): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (allowNewlines && (code === 0x0a || code === 0x0d || code === 0x09)) {
      continue;
    }
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function sanitizeMultilineText(value: string, maxLength: number): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0x0a || code === 0x0d || code === 0x09) {
      out += value[i];
    } else if (code <= 0x1f || code === 0x7f) {
      out += " ";
    } else {
      out += value[i];
    }
  }
  const trimmed = out.trim();
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength - 1)}…` : trimmed;
}

/**
 * Masks raw email addresses before rendering in notice delivery logs
 * (`TD-SA11-001`: backend persists raw `contactEmail` in `recipient`).
 */
export function maskEmailForDisplay(raw: string | null | undefined): string {
  if (!raw) return "—";
  const cleaned = sanitizeAuditText(raw, 255).trim();
  if (!cleaned) return "—";
  const atIndex = cleaned.indexOf("@");
  if (atIndex <= 0 || atIndex === cleaned.length - 1) {
    return "***";
  }
  const local = cleaned.slice(0, atIndex);
  const domain = cleaned.slice(atIndex + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

// ─── Request Validation Schemas (`.strict()`) ────────────────────────────────

export const listNoticesQueryInputSchema = z
  .object({
    status: z.enum(PLATFORM_NOTICE_STATUSES).optional(),
  })
  .strict();

export type ListNoticesQueryInput = z.infer<typeof listNoticesQueryInputSchema>;

export const createNoticeInputSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, "Title must be at least 3 characters.")
      .max(240, "Title must be at most 240 characters.")
      .refine(
        (v) => !hasDisallowedControlChars(v, false),
        "Title cannot contain control characters."
      ),
    body: z
      .string()
      .trim()
      .min(3, "Body must be at least 3 characters.")
      .max(10_000, "Body must be at most 10,000 characters.")
      .refine(
        (v) => !hasDisallowedControlChars(v, true),
        "Body cannot contain unsupported control characters."
      ),
    category: z.enum(PLATFORM_NOTICE_CATEGORIES).default("GENERAL"),
    severity: z.enum(PLATFORM_NOTICE_SEVERITIES).default("LOW"),
    targetType: z.enum(PLATFORM_NOTICE_TARGET_TYPES).default("GLOBAL"),
    targetPlanIds: z.array(z.string().trim().min(2).max(80)).max(100).default([]),
    targetTenantIds: z.array(uuidSchema).max(200).default([]),
    requiresAcknowledgement: z.boolean().default(false),
    deliverViaEmail: z.boolean().default(false),
    deliverInApp: z.boolean().default(true),
    publishImmediately: z.boolean().default(false),
    scheduledPublishAt: isoDateTimeSchema.nullable().optional(),
    expiresAt: isoDateTimeSchema.nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.deliverInApp && !v.deliverViaEmail) {
      ctx.addIssue({
        code: "custom",
        path: ["deliverInApp"],
        message: "Select at least one channel (in-app or email).",
      });
    }
    if (v.targetType === "TENANTS" && v.targetTenantIds.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["targetTenantIds"],
        message: "Select at least one target organization for TENANTS scope.",
      });
    }
    if (v.targetType === "PLANS" && v.targetPlanIds.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["targetPlanIds"],
        message: "Select at least one target plan ID for PLANS scope.",
      });
    }
    if (v.publishImmediately && v.scheduledPublishAt) {
      ctx.addIssue({
        code: "custom",
        path: ["scheduledPublishAt"],
        message: "Cannot combine immediate publish with a scheduled publish time.",
      });
    }
    if (v.scheduledPublishAt && v.expiresAt) {
      if (Date.parse(v.expiresAt) <= Date.parse(v.scheduledPublishAt)) {
        ctx.addIssue({
          code: "custom",
          path: ["expiresAt"],
          message: "Expiration must be later than the scheduled publish time.",
        });
      }
    }
  });

export type CreateNoticeInput = z.infer<typeof createNoticeInputSchema>;

// ─── Response Validation Schemas (`.strip()`) ────────────────────────────────

export const platformNoticeDtoSchema = z
  .object({
    id: uuidSchema,
    title: z.string(),
    body: z.string(),
    category: z.enum(PLATFORM_NOTICE_CATEGORIES),
    severity: z.enum(PLATFORM_NOTICE_SEVERITIES),
    status: z.enum(PLATFORM_NOTICE_STATUSES),
    targetType: z.enum(PLATFORM_NOTICE_TARGET_TYPES),
    targetPlanIds: z.array(z.string()).default([]),
    targetTenantIds: z.array(z.string()).default([]),
    requiresAcknowledgement: z.boolean().default(false),
    deliverViaEmail: z.boolean().default(false),
    deliverInApp: z.boolean().default(true),
    scheduledPublishAt: isoDateTimeSchema.nullable().optional(),
    publishedAt: isoDateTimeSchema.nullable().optional(),
    expiresAt: isoDateTimeSchema.nullable().optional(),
    createdBy: z.string(),
    updatedBy: z.string().nullable().optional(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strip()
  .transform((row) => ({
    ...row,
    title: sanitizeAuditText(row.title, 240),
    body: sanitizeMultilineText(row.body, 10_000),
    scheduledPublishAt: row.scheduledPublishAt ?? null,
    publishedAt: row.publishedAt ?? null,
    expiresAt: row.expiresAt ?? null,
    updatedBy: row.updatedBy ?? null,
  }));

export type PlatformNoticeDto = z.infer<typeof platformNoticeDtoSchema>;

export const platformNoticeDeliveryDtoSchema = z
  .object({
    id: uuidSchema,
    noticeId: uuidSchema,
    tenantId: uuidSchema.nullable().optional(),
    operatorUserId: uuidSchema.nullable().optional(),
    channel: z.string(),
    status: z.string(),
    recipient: z.string().nullable().optional(),
    errorMessage: z.string().nullable().optional(),
    deliveredAt: isoDateTimeSchema.nullable().optional(),
    createdAt: isoDateTimeSchema,
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    noticeId: row.noticeId,
    tenantId: row.tenantId ?? null,
    operatorUserId: row.operatorUserId ?? null,
    channel: sanitizeAuditText(row.channel, 32).toUpperCase(),
    rawStatus: sanitizeAuditText(row.status, 32).toUpperCase(),
    recipientMasked: maskEmailForDisplay(row.recipient),
    errorMessage: row.errorMessage
      ? redactInlineSensitiveText(sanitizeAuditText(row.errorMessage, 300))
      : null,
    recordedAt: row.deliveredAt ?? null,
    createdAt: row.createdAt,
  }));

export type PlatformNoticeDeliveryDto = z.infer<
  typeof platformNoticeDeliveryDtoSchema
>;

export const platformNoticeAcknowledgementDtoSchema = z
  .object({
    id: uuidSchema,
    noticeId: uuidSchema,
    tenantId: uuidSchema.nullable().optional(),
    actorPool: z.string(),
    actorUserId: uuidSchema,
    acknowledgedAt: isoDateTimeSchema,
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    noticeId: row.noticeId,
    tenantId: row.tenantId ?? null,
    actorPool: sanitizeAuditText(row.actorPool, 16).toUpperCase(),
    actorUserId: row.actorUserId,
    acknowledgedAt: row.acknowledgedAt,
  }));

export type PlatformNoticeAcknowledgementDto = z.infer<
  typeof platformNoticeAcknowledgementDtoSchema
>;

export const noticeDeliveryDetailDtoSchema = z
  .object({
    notice: platformNoticeDtoSchema,
    deliveries: z.array(platformNoticeDeliveryDtoSchema),
    acknowledgements: z.array(platformNoticeAcknowledgementDtoSchema),
  })
  .strip();

export type NoticeDeliveryDetailDto = z.infer<
  typeof noticeDeliveryDetailDtoSchema
>;

export const acknowledgeNoticeResponseDtoSchema = z
  .object({
    id: uuidSchema.optional(),
    noticeId: uuidSchema,
    acknowledged: z.boolean().optional(),
    acknowledgedAt: isoDateTimeSchema.optional(),
  })
  .strip();

export type AcknowledgeNoticeResponseDto = z.infer<
  typeof acknowledgeNoticeResponseDtoSchema
>;

// ─── Honest Delivery Semantics (Never False "Delivered" Claims) ──────────────

export type HonestDeliveryTone =
  | "info"
  | "warning"
  | "error"
  | "neutral"
  | "success";

export interface InterpretedDeliveryStatus {
  readonly label: string;
  readonly tone: HonestDeliveryTone;
  readonly isConfirmedExternalDelivery: boolean;
  readonly explanation: string;
}

/**
 * Interprets backend `platform_notice_deliveries` channel + status honestly.
 *
 * CRITICAL (`TD-SA11-001`):
 * - `IN_APP` rows are marked `DELIVERED` immediately on DB insert, NOT on read.
 * - `EMAIL` rows call `sendGenericNotificationEmail()` without delivery receipts;
 *   under `EMAIL_PROVIDER=dev`, the adapter resolves cleanly without sending any
 *   external email, yet the backend persists `status: "DELIVERED"`.
 */
export function interpretNoticeDeliveryStatus(
  channel: string,
  rawStatus: string
): InterpretedDeliveryStatus {
  const ch = channel.trim().toUpperCase();
  const st = rawStatus.trim().toUpperCase();

  if (st === "QUEUED" || st === "PENDING") {
    return {
      label: "Queued",
      tone: "neutral",
      isConfirmedExternalDelivery: false,
      explanation: "Queued for processing; not yet accepted or delivered.",
    };
  }
  if (st === "PROCESSING") {
    return {
      label: "Processing",
      tone: "info",
      isConfirmedExternalDelivery: false,
      explanation: "Currently being processed by a dispatcher.",
    };
  }
  if (st === "REQUEUED") {
    return {
      label: "Requeued",
      tone: "warning",
      isConfirmedExternalDelivery: false,
      explanation:
        "Returned to queue. Requeueing is NOT proof of external delivery.",
    };
  }
  if (st === "ACCEPTED") {
    return {
      label: "Accepted by Provider",
      tone: "info",
      isConfirmedExternalDelivery: false,
      explanation:
        "Accepted for relay, without confirmed inbox/handset delivery receipt.",
    };
  }
  if (st === "FAILED") {
    return {
      label: "Failed",
      tone: "error",
      isConfirmedExternalDelivery: false,
      explanation: "Backend recorded a dispatch failure.",
    };
  }
  if (st === "DELIVERED") {
    if (ch === "IN_APP") {
      return {
        label: "Recorded (In-App Row)",
        tone: "info",
        isConfirmedExternalDelivery: false,
        explanation:
          "Inserted into platform_notice_deliveries for tenant in-app visibility. Does not prove a tenant user read the notice (TD-SA11-001).",
      };
    }
    if (ch === "EMAIL") {
      return {
        label: "Unconfirmed Email Dispatch",
        tone: "warning",
        isConfirmedExternalDelivery: false,
        explanation:
          "Backend marked EMAIL row DELIVERED without a delivery receipt. Under EMAIL_PROVIDER=dev, no external email leaves the server (TD-SA11-001).",
      };
    }
    return {
      label: "Unconfirmed (Backend Recorded)",
      tone: "warning",
      isConfirmedExternalDelivery: false,
      explanation:
        "No external delivery receipt telemetry is verified for this channel.",
    };
  }

  return {
    label: st ? `Unknown (${st})` : "Unknown",
    tone: "neutral",
    isConfirmedExternalDelivery: false,
    explanation: "Unrecognized delivery state; external delivery is unknown.",
  };
}

/**
 * Only `DRAFT` and `SCHEDULED` notices may be published from the UI.
 * Protects against `TD-SA11-002` (backend `publishNotice()` does not block
 * republishing an already-`PUBLISHED` notice, which duplicates delivery rows).
 */
export function canPublishNoticeStatus(status: PlatformNoticeStatus): boolean {
  return status === "DRAFT" || status === "SCHEDULED";
}

// ─── Client-Side Loaded-Record Filtering ─────────────────────────────────────

export interface LoadedNoticeFilter {
  search: string;
  category: string;
  targetType: string;
  severity: string;
}

export function filterLoadedNotices(
  items: readonly PlatformNoticeDto[],
  filter: LoadedNoticeFilter
): PlatformNoticeDto[] {
  const q = filter.search.trim().toLowerCase();
  return items.filter((item) => {
    if (filter.category !== "ALL" && item.category !== filter.category) {
      return false;
    }
    if (filter.targetType !== "ALL" && item.targetType !== filter.targetType) {
      return false;
    }
    if (filter.severity !== "ALL" && item.severity !== filter.severity) {
      return false;
    }
    if (q) {
      const hay = [item.id, item.title, item.body, item.category, item.targetType]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

// ─── Sanitized Error Classification ──────────────────────────────────────────

export interface SanitizedModuleError {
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

export function sanitizePlatformModuleError(
  err: unknown,
  fallbackTitle: string,
  fallbackMessage: string
): SanitizedModuleError {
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
            ? "Rate Limit Reached"
            : isProtectionUnavailable
              ? "Service Protection Unavailable"
              : isServiceUnavailable
                ? `${fallbackTitle} Temporarily Unavailable`
                : isValidationError
                  ? "Validation Error"
                  : err.statusCode >= 500
                    ? `${fallbackTitle} Unavailable`
                    : fallbackTitle;

    const fieldErrors: Record<string, string[]> = {};
    if (err.errors && typeof err.errors === "object") {
      for (const [k, v] of Object.entries(err.errors)) {
        if (Array.isArray(v)) {
          fieldErrors[sanitizeAuditText(k, 64)] = v
            .slice(0, 3)
            .map((m) =>
              redactInlineSensitiveText(sanitizeAuditText(String(m), 180))
            );
        }
      }
    }

    return {
      title,
      message: redactInlineSensitiveText(
        sanitizeAuditText(err.message || fallbackMessage, 400)
      ),
      statusCode: err.statusCode,
      code: sanitizeAuditText(String(err.code || "API_ERROR"), 64),
      reasonCode: rawReason
        ? sanitizeAuditText(rawReason, 64)
        : (csrfCode ?? null),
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
    title: fallbackTitle,
    message:
      err instanceof Error
        ? redactInlineSensitiveText(sanitizeAuditText(err.message, 300))
        : fallbackMessage,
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
