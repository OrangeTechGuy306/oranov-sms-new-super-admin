/**
 * Phase SA-12: Pure domain helpers, strict `.strip()` Zod schemas, source
 * classification, stale-data evaluation, and safe incident triage helpers for
 * the Super Admin System Health workspace (`/system-health`).
 *
 * SECURITY & HONESTY BOUNDARIES:
 * - Every metric/indicator is explicitly tagged by its true source category:
 *   `live_probe`, `stored_count`, `snapshot_unscheduled`, `static_metadata`,
 *   or `unavailable`.
 * - NEVER renders green/healthy for `unavailable`, `unknown`, or static metadata.
 * - Reuses SA-10 redaction helpers (`sanitizeAuditText`, `redactInlineSensitiveText`)
 *   and SA-11 `sanitizePlatformModuleError`.
 * - `POST /monitoring/sweep` is intentionally withheld from UI execution because
 *   it triggers financial billing, dunning, checkout/refund recovery, emails,
 *   and owner invitation dispatches (`TD-SA12-007`).
 */

import { z } from "zod";
import {
  redactInlineSensitiveText,
  sanitizeAuditText,
} from "@/lib/audit/auditManagement";

// ─── Canonical Permissions (Verified in lib/iam/canonicalCatalog.ts) ─────────

export const SYSTEM_HEALTH_PERMISSIONS = {
  read: "system.operations.read",
  workersManage: "system.workers.manage",
  billingSubscriptionsManage: "billing.subscriptions.manage",
  billingPaymentsManage: "billing.payments.manage",
  billingRefundsApprove: "billing.refunds.approve",
  auditRead: "audit.logs.read",
  organizationsRead: "organizations.read",
  integrationsRead: "integrations.hub.read",
  settingsRead: "platform.settings.read",
} as const;

export const MANUAL_SWEEP_REQUIRED_PERMISSIONS = [
  SYSTEM_HEALTH_PERMISSIONS.workersManage,
  SYSTEM_HEALTH_PERMISSIONS.billingSubscriptionsManage,
  SYSTEM_HEALTH_PERMISSIONS.billingPaymentsManage,
  SYSTEM_HEALTH_PERMISSIONS.billingRefundsApprove,
] as const;

// ─── Exact Backend Enums ─────────────────────────────────────────────────────

export const PLATFORM_INCIDENT_STATUSES = [
  "INVESTIGATING",
  "IDENTIFIED",
  "MONITORING",
  "RESOLVED",
] as const;

export type BackendPlatformIncidentStatus =
  (typeof PLATFORM_INCIDENT_STATUSES)[number];

export const PLATFORM_EXCEPTION_SEVERITIES = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "CRITICAL",
] as const;

export type BackendPlatformExceptionSeverity =
  (typeof PLATFORM_EXCEPTION_SEVERITIES)[number];

export type TelemetrySourceKind =
  | "live_probe"
  | "stored_count"
  | "ephemeral_redis"
  | "snapshot_unscheduled"
  | "static_metadata"
  | "unavailable";

export const TELEMETRY_SOURCE_LABELS: Readonly<
  Record<
    TelemetrySourceKind,
    { label: string; description: string; badgeVariant: "info" | "neutral" | "warning" | "purple" | "error" }
  >
> = {
  live_probe: {
    label: "Live Probe",
    description:
      "Direct connectivity check executed during the GET /monitoring/health request.",
    badgeVariant: "info",
  },
  stored_count: {
    label: "Stored Count",
    description:
      "Aggregate row count queried directly from PostgreSQL control-plane tables.",
    badgeVariant: "neutral",
  },
  ephemeral_redis: {
    label: "Ephemeral Redis",
    description:
      "Volatile Redis heartbeat keys or DLQ list length; does not prove business jobs succeeded.",
    badgeVariant: "purple",
  },
  snapshot_unscheduled: {
    label: "Snapshot (Unscheduled)",
    description:
      "Global SQL aggregates from platform_tenant_usage_snapshots; refreshTenantUsageSnapshot() has zero runtime callers (TD-SA12-008). Coverage counts reflect tenantsWithSnapshotsCount of totalActiveTenantsCount and do not guarantee snapshot freshness.",
    badgeVariant: "warning",
  },
  static_metadata: {
    label: "Static Metadata",
    description:
      "Compile-time or env metadata returned by GET /system/status; NOT a live health probe.",
    badgeVariant: "neutral",
  },
  unavailable: {
    label: "Unavailable",
    description: "No backend API exposes this telemetry or capability.",
    badgeVariant: "error",
  },
};

// ─── Strict Schemas & Sanitizers (`.strip()` Only) ───────────────────────────

const uuidSchema = z.uuid("ID must be a valid UUID.");
const isoDateTimeSchema = z.string().refine(
  (v) => !Number.isNaN(Date.parse(v)),
  "Expected valid ISO-8601 timestamp."
);

export const platformSystemStatusDtoSchema = z
  .object({
    namespace: z.string().max(64),
    basePath: z.string().max(128),
    service: z.string().max(128),
    version: z.string().max(64),
    status: z.string().max(64),
    contextScope: z.string().max(64),
  })
  .strip()
  .transform((row) => ({
    namespace: sanitizeAuditText(row.namespace, 64),
    basePath: sanitizeAuditText(row.basePath, 128),
    service: sanitizeAuditText(row.service, 128),
    version: sanitizeAuditText(row.version, 64),
    staticLabel: sanitizeAuditText(row.status, 64),
    contextScope: sanitizeAuditText(row.contextScope, 64),
  }));

export type PlatformSystemStatusDto = z.infer<
  typeof platformSystemStatusDtoSchema
>;

export const systemMonitoringOverviewDtoSchema = z
  .object({
    timestamp: isoDateTimeSchema,
    overallStatus: z.enum(["healthy", "degraded", "unhealthy"]).optional(),
    infrastructure: z
      .object({
        postgresql: z
          .object({
            status: z.string().trim().min(1).max(32),
            latencyMs: z.number().finite().min(0).optional(),
          })
          .strip(),
        redis: z
          .object({
            status: z.string().trim().min(1).max(32),
            latencyMs: z.number().finite().min(0).optional(),
            workerHeartbeatsCount: z.number().int().min(0),
            workerHeartbeatsScanTruncated: z.boolean().optional(),
            dlqCount: z.number().int().min(0),
          })
          .strip(),
      })
      .strip(),
    queuesAndWorkers: z
      .object({
        activeWorkerHeartbeats: z.number().int().min(0),
        workerHeartbeatsScanTruncated: z.boolean().optional(),
        schedulerDlqJobs: z.number().int().min(0),
        provisioningInProgress: z.number().int().min(0),
        provisioningFailed: z.number().int().min(0),
      })
      .strip(),
    operationalQueues: z
      .object({
        pendingApprovals: z.number().int().min(0),
        openExceptions: z.number().int().min(0),
        openSupportTickets: z.number().int().min(0),
        openIncidents: z.number().int().min(0),
        activePlatformOperators: z.number().int().min(0),
      })
      .strip(),
    notificationsSummary: z
      .object({
        sampledTenantsCount: z.number().int().min(0),
        tenantsWithSnapshotsCount: z.number().int().min(0).optional(),
        totalActiveTenantsCount: z.number().int().min(0).optional(),
        aggregationScope: z.enum(["GLOBAL_SNAPSHOTS"]).optional(),
        isSampled: z.boolean().optional(),
        coverageComplete: z.boolean().optional(),
        deliveredCount: z.number().int().min(0),
        failedCount: z.number().int().min(0),
      })
      .strip(),
  })
  .strip();

export type SystemMonitoringOverviewDto = z.infer<
  typeof systemMonitoringOverviewDtoSchema
>;

export type SnapshotCoverageState =
  | "complete"
  | "partial"
  | "no_active_tenants"
  | "metadata_unavailable"
  | "monitoring_unavailable";

export interface SnapshotCoverageSummary {
  readonly state: SnapshotCoverageState;
  readonly tenantsWithSnapshotsCount: number | null;
  readonly totalActiveTenantsCount: number | null;
  readonly missingSnapshotsCount: number | null;
  readonly coveragePercent: number | null;
  readonly isSampled: boolean | null;
  readonly aggregationScope: string | null;
  readonly headline: string;
  readonly detail: string;
  readonly badgeVariant: "success" | "warning" | "neutral" | "error";
}

/**
 * Computes honest snapshot coverage strictly from SA-15 backend coverage metadata.
 * - Never invents tenant counts or treats missing metadata as 100% coverage.
 * - Handles zero active tenants without division-by-zero.
 * - Distinguishes missing snapshots from unavailable monitoring.
 * - Never implies snapshot existence proves data freshness (`TD-SA12-008`).
 */
export function computeSnapshotCoverage(
  overview: SystemMonitoringOverviewDto | null | undefined
): SnapshotCoverageSummary {
  if (!overview) {
    return {
      state: "monitoring_unavailable",
      tenantsWithSnapshotsCount: null,
      totalActiveTenantsCount: null,
      missingSnapshotsCount: null,
      coveragePercent: null,
      isSampled: null,
      aggregationScope: null,
      headline: "Snapshot coverage unavailable (monitoring response not loaded)",
      detail:
        "No monitoring payload was returned; missing data must not be interpreted as zero tenants or complete coverage.",
      badgeVariant: "error",
    };
  }

  const pgDown = overview.infrastructure.postgresql.status.trim().toLowerCase() === "down";
  if (pgDown) {
    return {
      state: "monitoring_unavailable",
      tenantsWithSnapshotsCount: null,
      totalActiveTenantsCount: null,
      missingSnapshotsCount: null,
      coveragePercent: null,
      isSampled: null,
      aggregationScope: null,
      headline: "Snapshot coverage unavailable (PostgreSQL down)",
      detail:
        "Monitoring degraded because PostgreSQL could not be queried; tenant snapshot counts were not evaluated.",
      badgeVariant: "error",
    };
  }

  const ns = overview.notificationsSummary;
  const withSnapshots = ns.tenantsWithSnapshotsCount;
  const totalActive = ns.totalActiveTenantsCount;

  if (withSnapshots === undefined || totalActive === undefined) {
    return {
      state: "metadata_unavailable",
      tenantsWithSnapshotsCount: withSnapshots ?? null,
      totalActiveTenantsCount: totalActive ?? null,
      missingSnapshotsCount: null,
      coveragePercent: null,
      isSampled: ns.isSampled ?? null,
      aggregationScope: ns.aggregationScope ?? null,
      headline: "Authoritative coverage metadata not supplied by backend",
      detail: `Backend returned sampledTenantsCount=${ns.sampledTenantsCount} without totalActiveTenantsCount / tenantsWithSnapshotsCount; global coverage percentage cannot be calculated.`,
      badgeVariant: "neutral",
    };
  }

  if (totalActive === 0) {
    return {
      state: "no_active_tenants",
      tenantsWithSnapshotsCount: withSnapshots,
      totalActiveTenantsCount: 0,
      missingSnapshotsCount: 0,
      coveragePercent: null,
      isSampled: ns.isSampled ?? false,
      aggregationScope: ns.aggregationScope ?? "GLOBAL_SNAPSHOTS",
      headline: "Snapshot coverage: 0 active tenants",
      detail:
        "There are currently 0 active tenants; coverage percentage is not applicable (no division performed).",
      badgeVariant: "neutral",
    };
  }

  const missingCount = Math.max(0, totalActive - withSnapshots);
  const pct = Math.min(100, Math.round((withSnapshots / totalActive) * 100));
  const isComplete =
    ns.coverageComplete === true ? missingCount === 0 : withSnapshots >= totalActive;

  if (isComplete) {
    return {
      state: "complete",
      tenantsWithSnapshotsCount: withSnapshots,
      totalActiveTenantsCount: totalActive,
      missingSnapshotsCount: 0,
      coveragePercent: pct,
      isSampled: ns.isSampled ?? false,
      aggregationScope: ns.aggregationScope ?? "GLOBAL_SNAPSHOTS",
      headline: `Snapshot coverage: ${withSnapshots} of ${totalActive} active tenants (${pct}%)`,
      detail:
        "Every active tenant has at least one recorded snapshot row (presence does not guarantee snapshot currency — TD-SA12-008).",
      badgeVariant: "warning",
    };
  }

  return {
    state: "partial",
    tenantsWithSnapshotsCount: withSnapshots,
    totalActiveTenantsCount: totalActive,
    missingSnapshotsCount: missingCount,
    coveragePercent: pct,
    isSampled: ns.isSampled ?? false,
    aggregationScope: ns.aggregationScope ?? "GLOBAL_SNAPSHOTS",
    headline: `Snapshot coverage: ${withSnapshots} of ${totalActive} active tenants (${pct}%)`,
    detail: `${missingCount} active tenant${missingCount === 1 ? " has" : "s have"} no recorded snapshot. Recorded snapshots may still be stale (TD-SA12-008).`,
    badgeVariant: "warning",
  };
}

export const platformIncidentDtoSchema = z
  .object({
    id: uuidSchema,
    title: z.string(),
    summary: z.string(),
    severity: z.enum(PLATFORM_EXCEPTION_SEVERITIES),
    status: z.enum(PLATFORM_INCIDENT_STATUSES),
    affectedServices: z.array(z.string()).default([]),
    startedAt: isoDateTimeSchema,
    resolvedAt: isoDateTimeSchema.nullable().optional(),
    createdBy: z.string().nullable().optional(),
    updatedBy: z.string().nullable().optional(),
    createdAt: isoDateTimeSchema.optional(),
    updatedAt: isoDateTimeSchema.optional(),
  })
  .strip()
  .transform((row) => ({
    id: row.id,
    title: redactInlineSensitiveText(sanitizeAuditText(row.title, 200)),
    summary: redactInlineSensitiveText(sanitizeAuditText(row.summary, 2000)),
    severity: row.severity,
    status: row.status,
    affectedServices: row.affectedServices
      .slice(0, 30)
      .map((s) => redactInlineSensitiveText(sanitizeAuditText(s, 80))),
    startedAt: row.startedAt,
    resolvedAt: row.resolvedAt ?? null,
    updatedAt: row.updatedAt ?? row.startedAt,
    hasCreatorId: Boolean(row.createdBy),
    hasUpdaterId: Boolean(row.updatedBy),
  }));

export type PlatformIncidentDto = z.infer<typeof platformIncidentDtoSchema>;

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

export const createIncidentInputSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, "Title must be at least 3 characters.")
      .max(200, "Title must be 200 characters or fewer.")
      .refine(
        (v) => !hasDisallowedSingleLineControlChars(v),
        "Control characters are not allowed in title."
      ),
    summary: z
      .string()
      .trim()
      .min(3, "Summary must be at least 3 characters.")
      .max(5000, "Summary must be 5000 characters or fewer.")
      .refine(
        (v) => !hasDisallowedMultilineControlChars(v),
        "Disallowed control characters in summary."
      ),
    severity: z.enum(PLATFORM_EXCEPTION_SEVERITIES),
    affectedServices: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(80)
          .refine(
            (v) => !hasDisallowedSingleLineControlChars(v),
            "Control characters are not allowed in service names."
          )
      )
      .max(30)
      .default([]),
  })
  .strict();

export type CreateIncidentInput = z.infer<typeof createIncidentInputSchema>;

export const updateIncidentInputSchema = z
  .object({
    status: z.enum(PLATFORM_INCIDENT_STATUSES).optional(),
    severity: z.enum(PLATFORM_EXCEPTION_SEVERITIES).optional(),
    summary: z
      .string()
      .trim()
      .min(3, "Summary must be at least 3 characters.")
      .max(5000, "Summary must be 5000 characters or fewer.")
      .refine(
        (v) => !hasDisallowedMultilineControlChars(v),
        "Disallowed control characters in summary."
      )
      .optional(),
    affectedServices: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(80)
          .refine(
            (v) => !hasDisallowedSingleLineControlChars(v),
            "Control characters are not allowed in service names."
          )
      )
      .max(30)
      .optional(),
  })
  .strict()
  .refine(
    (obj) =>
      obj.status !== undefined ||
      obj.severity !== undefined ||
      obj.summary !== undefined ||
      obj.affectedServices !== undefined,
    "At least one field must be updated."
  );

export type UpdateIncidentInput = z.infer<typeof updateIncidentInputSchema>;

// ─── Honest Dependency Health & Freshness Interpreters ─────────────────────

export type DependencyHealthTone =
  | "healthy"
  | "degraded"
  | "unavailable"
  | "unknown";

export interface InterpretedDependencyHealth {
  readonly normalizedStatus: string;
  readonly label: string;
  readonly tone: DependencyHealthTone;
  readonly badgeVariant: "success" | "warning" | "error" | "neutral";
  readonly latencyDisplay: string;
  readonly caveat: string;
}

/**
 * Classifies live probe dependency status honestly.
 * Never reports `unavailable` or `unknown` as healthy/green.
 */
export function classifyDependencyHealth(
  rawStatus: string | null | undefined,
  latencyMs?: number | null
): InterpretedDependencyHealth {
  const norm = (rawStatus ?? "").trim().toLowerCase();
  const hasLatency =
    typeof latencyMs === "number" && Number.isFinite(latencyMs) && latencyMs >= 0;
  const latencyDisplay = hasLatency ? `${Math.round(latencyMs)} ms` : "Unavailable";

  if (norm === "up") {
    return {
      normalizedStatus: "up",
      label: "Reachable (Live Probe)",
      tone: "healthy",
      badgeVariant: "success",
      latencyDisplay,
      caveat: "Connectivity probe succeeded at snapshot time; does not guarantee downstream job completion.",
    };
  }
  if (norm === "degraded") {
    return {
      normalizedStatus: "degraded",
      label: "Degraded",
      tone: "degraded",
      badgeVariant: "warning",
      latencyDisplay,
      caveat: "Dependency responded to ping, but secondary key/DLQ inspection failed.",
    };
  }
  if (norm === "unavailable" || norm === "down") {
    return {
      normalizedStatus: norm,
      label: "Unavailable",
      tone: "unavailable",
      badgeVariant: "error",
      latencyDisplay: "Unavailable",
      caveat: "Dependency probe did not succeed or client is unconfigured.",
    };
  }
  return {
    normalizedStatus: "unknown",
    label: "Unknown",
    tone: "unknown",
    badgeVariant: "neutral",
    latencyDisplay: "Unknown",
    caveat: "Unrecognized status returned by backend.",
  };
}

export const SNAPSHOT_STALE_THRESHOLD_MS = 60_000;

export interface SnapshotFreshness {
  readonly isStale: boolean;
  readonly ageSeconds: number | null;
  readonly label: string;
}

export function evaluateSnapshotFreshness(
  timestampIso: string | null | undefined,
  nowMs: number = Date.now(),
  thresholdMs: number = SNAPSHOT_STALE_THRESHOLD_MS
): SnapshotFreshness {
  if (!timestampIso) {
    return { isStale: true, ageSeconds: null, label: "No observation loaded" };
  }
  const parsed = Date.parse(timestampIso);
  if (Number.isNaN(parsed)) {
    return { isStale: true, ageSeconds: null, label: "Invalid timestamp" };
  }
  const ageMs = Math.max(0, nowMs - parsed);
  const ageSeconds = Math.floor(ageMs / 1000);
  if (ageMs > thresholdMs) {
    return {
      isStale: true,
      ageSeconds,
      label: `Stale (${ageSeconds}s old — refresh manually)`,
    };
  }
  return {
    isStale: false,
    ageSeconds,
    label: `Observed ${ageSeconds}s ago`,
  };
}

/**
 * Safe client-side UI transition guidance for platform incidents.
 * Backend `PATCH /monitoring/incidents/:id` does NOT enforce state transitions
 * (`TD-SA12-006`).
 */
export function getAllowedIncidentNextStatuses(
  current: BackendPlatformIncidentStatus
): readonly BackendPlatformIncidentStatus[] {
  switch (current) {
    case "INVESTIGATING":
      return ["INVESTIGATING", "IDENTIFIED", "MONITORING", "RESOLVED"];
    case "IDENTIFIED":
      return ["IDENTIFIED", "MONITORING", "INVESTIGATING", "RESOLVED"];
    case "MONITORING":
      return ["MONITORING", "IDENTIFIED", "INVESTIGATING", "RESOLVED"];
    case "RESOLVED":
      return ["RESOLVED", "INVESTIGATING"];
  }
}

export function filterLoadedIncidents(
  incidents: readonly PlatformIncidentDto[],
  filters: {
    search?: string;
    status?: string;
    severity?: string;
  }
): PlatformIncidentDto[] {
  const q = (filters.search ?? "").trim().toLowerCase();
  const status = (filters.status ?? "").trim().toUpperCase();
  const severity = (filters.severity ?? "").trim().toUpperCase();

  return incidents.filter((inc) => {
    if (status && status !== "ALL" && inc.status !== status) return false;
    if (severity && severity !== "ALL" && inc.severity !== severity) return false;
    if (q) {
      const hay = `${inc.title} ${inc.summary} ${inc.affectedServices.join(" ")} ${inc.id}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function parseServiceTagsInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const clean = part.trim().slice(0, 80);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 30) break;
  }
  return out;
}

export function getSweepPermissionStatus(can: (perm: string) => boolean): {
  allowed: boolean;
  missingPermissions: readonly string[];
} {
  const missing = MANUAL_SWEEP_REQUIRED_PERMISSIONS.filter((p) => !can(p));
  return {
    allowed: missing.length === 0,
    missingPermissions: missing,
  };
}
