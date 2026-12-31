/**
 * Phase SA-11: Pure domain helpers, strict validation, internal-marker locking,
 * sensitive-key blocking, and safe redaction for Platform Settings (`/settings`).
 *
 * SECURITY BOUNDARIES:
 * - Reuses existing `platformService.listSettings` / `updateSetting` (no duplicate client).
 * - Only the 4 known backend `platform_settings` keys receive editable forms.
 * - Migration markers (e.g., `0162`) and unknown keys are locked READ-ONLY (`TD-SA11-003`).
 * - Rejects secret/credential/token/password keys from ever being submitted.
 * - Redacts unexpected sensitive values returned by `GET /settings` using SA-10 helpers.
 */

import { z } from "zod";
import {
  sanitizeAuditMetadata,
  sanitizeAuditText,
} from "@/lib/audit/auditManagement";

// ─── Canonical Permissions (Verified in lib/iam/canonicalCatalog.ts) ─────────

export const SETTINGS_PERMISSIONS = {
  read: "platform.settings.read",
  update: "platform.settings.update",
  auditRead: "audit.logs.read",
  modulesRead: "modules.registry.read",
  approvalsRead: "operations.approvals.read",
  supportRead: "support.tickets.read",
} as const;

// ─── Known Backend Settings Keys & Strict Schemas ────────────────────────────

export const KNOWN_PLATFORM_SETTING_KEYS = [
  "maintenance_mode",
  "registration_policy",
  "billing_dunning_policy",
  "security_session_policy",
] as const;

export type KnownPlatformSettingKey =
  (typeof KNOWN_PLATFORM_SETTING_KEYS)[number];

export type SettingKeyClassification =
  | "editable_known"
  | "internal_system_marker"
  | "unknown_readonly";

function hasDisallowedControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export const maintenanceModeSettingSchema = z
  .object({
    enabled: z.boolean(),
    readOnlyTenants: z.boolean(),
    message: z
      .string()
      .trim()
      .max(500, "Maintenance message must be 500 characters or fewer.")
      .refine(
        (v) => !hasDisallowedControlChars(v),
        "Control characters are not allowed."
      )
      .nullable()
      .transform((v) => (v === "" ? null : v)),
  })
  .strict();

export const registrationPolicySettingSchema = z
  .object({
    autoApproveTrial: z.boolean(),
    requireEmailVerification: z.boolean(),
    defaultTrialDays: z
      .number()
      .int("Trial days must be a whole number.")
      .min(0, "Trial days cannot be negative.")
      .max(365, "Trial days cannot exceed 365."),
  })
  .strict();

export const billingDunningPolicySettingSchema = z
  .object({
    graceDays: z
      .number()
      .int("Grace days must be a whole number.")
      .min(0, "Grace days cannot be negative.")
      .max(365, "Grace days cannot exceed 365."),
    maxRetryAttempts: z
      .number()
      .int("Max retry attempts must be a whole number.")
      .min(0, "Max retry attempts cannot be negative.")
      .max(20, "Max retry attempts cannot exceed 20."),
    suspendAfterExhausted: z.boolean(),
  })
  .strict();

export const securitySessionPolicySettingSchema = z
  .object({
    requireMfaForPlatformAdmins: z.boolean(),
    maxBreakGlassMinutes: z
      .number()
      .int("Break-glass max duration must be a whole number.")
      .min(5, "Break-glass max duration must be at least 5 minutes.")
      .max(1440, "Break-glass max duration cannot exceed 1440 minutes (24h)."),
    maxSupportGrantMinutes: z
      .number()
      .int("Support grant max duration must be a whole number.")
      .min(5, "Support grant max duration must be at least 5 minutes.")
      .max(1440, "Support grant max duration cannot exceed 1440 minutes (24h)."),
  })
  .strict();

export const KNOWN_SETTING_SCHEMAS: Readonly<
  Record<KnownPlatformSettingKey, z.ZodType<Record<string, unknown>>>
> = {
  maintenance_mode: maintenanceModeSettingSchema,
  registration_policy: registrationPolicySettingSchema,
  billing_dunning_policy: billingDunningPolicySettingSchema,
  security_session_policy: securitySessionPolicySettingSchema,
};

export interface KnownSettingMetadata {
  readonly key: KnownPlatformSettingKey;
  readonly label: string;
  readonly category: string;
  readonly summary: string;
  readonly runtimeCaveat: string;
}

export const KNOWN_SETTING_METADATA: Readonly<
  Record<KnownPlatformSettingKey, KnownSettingMetadata>
> = {
  maintenance_mode: {
    key: "maintenance_mode",
    label: "Platform Maintenance Mode",
    category: "Operational Configuration",
    summary:
      "Stores global maintenance mode flags and optional operator banner message in platform_settings.",
    runtimeCaveat:
      "Stored configuration only — verify live enforcement in backend deployment/middleware before assuming tenant traffic is blocked.",
  },
  registration_policy: {
    key: "registration_policy",
    label: "Tenant Registration Policy",
    category: "General & Onboarding",
    summary:
      "Default trial duration, email verification expectation, and auto-approval flag for new tenant registrations.",
    runtimeCaveat:
      "Does not alter existing active organizations or bypass operator approval workflows.",
  },
  billing_dunning_policy: {
    key: "billing_dunning_policy",
    label: "Billing Dunning Policy",
    category: "Operational Configuration",
    summary:
      "Global grace period, retry attempt ceiling, and post-exhaustion suspension defaults for dunning sweeps.",
    runtimeCaveat:
      "Subscription plans define individual graceDays used by backend billing sweeps. Changing this does not activate payment gateways.",
  },
  security_session_policy: {
    key: "security_session_policy",
    label: "Security & Privileged Access Policy",
    category: "Security Governance",
    summary:
      "Platform operator MFA flag and maximum break-glass / support grant durations stored in PostgreSQL.",
    runtimeCaveat:
      "Does NOT control session TTL, cookie flags, CSRF tokens, password rules, or rate limits (enforced via backend env/middleware). Six canonical roles remain statically MFA-mandatory via PLATFORM_MFA_REQUIRED_ROLES even if requireMfaForPlatformAdmins is toggled.",
  },
};

const KNOWN_KEY_SET = new Set<string>(KNOWN_PLATFORM_SETTING_KEYS);

const INTERNAL_MARKER_PATTERNS = [
  /migration/i,
  /phase[_-]?87/i,
  /alias[_-]?correction/i,
  /idempotency/i,
  /bootstrap/i,
  /^sys_/i,
  /^_/,
];

export function classifyPlatformSettingKey(
  key: string
): SettingKeyClassification {
  const clean = key.trim();
  if (KNOWN_KEY_SET.has(clean)) return "editable_known";
  if (INTERNAL_MARKER_PATTERNS.some((rx) => rx.test(clean))) {
    return "internal_system_marker";
  }
  return "unknown_readonly";
}

// ─── Sensitive Key Rejection Guard (Zero-Secret Safety) ──────────────────────

const SENSITIVE_SETTING_KEY_PATTERN =
  /(secret|password|passwd|apikey|api_key|private[_-]?key|access[_-]?token|refresh[_-]?token|bearer|signing[_-]?key|webhook[_-]?secret|client[_-]?secret|encryption[_-]?key|master[_-]?key|database[_-]?url|redis[_-]?url|connection[_-]?string|smtp[_-]?pass|credential|cookie|csrf|dsn|auth[_-]?token)/i;

const SENSITIVE_VALUE_PATTERNS = [
  /^(?:sk_live_|sk_test_|pk_live_|pk_test_|whsec_|ghp_|gho_|AKIA[0-9A-Z]{16})/,
  /^(?:postgres(?:ql)?|redis(?:s)?|mongodb(?:\+srv)?):\/\//i,
  /^Bearer\s+[A-Za-z0-9._~+/=-]{12,}/i,
  /^-----BEGIN\s+[A-Z ]*PRIVATE KEY-----/,
];

/**
 * Recursively scans a proposed setting payload and blocks secret keys or
 * obvious secret/connection-string values from being persisted in `platform_settings`.
 */
export function findSensitiveSettingViolation(
  value: unknown,
  path = "value",
  depth = 0
): string | null {
  if (depth > 8 || value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (SENSITIVE_VALUE_PATTERNS.some((rx) => rx.test(trimmed))) {
      return `Field "${path}" appears to contain a secret credential or connection URI and cannot be stored in platform_settings.`;
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = findSensitiveSettingViolation(value[i], `${path}[${i}]`, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_SETTING_KEY_PATTERN.test(k)) {
        return `Key "${path}.${k}" is a sensitive credential field and is prohibited in platform_settings.`;
      }
      const hit = findSensitiveSettingViolation(v, `${path}.${k}`, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * Sanitizes any setting JSON value returned from `GET /settings` before rendering.
 * Masks unexpected secret/PII keys via SA-10 `sanitizeAuditMetadata`.
 */
export function sanitizeSettingValueEntries(
  value: Record<string, unknown>
): Array<{ key: string; value: string; redacted: boolean }> {
  return sanitizeAuditMetadata(value, 30).entries;
}

export interface SettingDiffRow {
  readonly field: string;
  readonly previousValue: string;
  readonly nextValue: string;
}

function formatDiffScalar(val: unknown): string {
  if (val === null || val === undefined) return "null";
  if (typeof val === "boolean") return val ? "true" : "false";
  if (typeof val === "number") return String(val);
  if (typeof val === "string") return sanitizeAuditText(val, 240) || '""';
  return "[structured]";
}

export function computeSettingDiff(
  previousValue: Record<string, unknown>,
  nextValue: Record<string, unknown>,
  previousDescription?: string | null,
  nextDescription?: string
): SettingDiffRow[] {
  const rows: SettingDiffRow[] = [];
  const keys = new Set([...Object.keys(previousValue), ...Object.keys(nextValue)]);
  for (const k of keys) {
    const prev = previousValue[k];
    const next = nextValue[k];
    if (prev !== next) {
      rows.push({
        field: sanitizeAuditText(k, 80),
        previousValue: formatDiffScalar(prev),
        nextValue: formatDiffScalar(next),
      });
    }
  }
  if (
    nextDescription !== undefined &&
    (previousDescription ?? "") !== nextDescription
  ) {
    rows.push({
      field: "description",
      previousValue: formatDiffScalar(previousDescription ?? null),
      nextValue: formatDiffScalar(nextDescription),
    });
  }
  return rows;
}
