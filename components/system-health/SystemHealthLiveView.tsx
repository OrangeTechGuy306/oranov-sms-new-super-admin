'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Cpu,
  ShieldAlert,
  Lock,
  RefreshCw,
  Plus,
  Edit3,
  ExternalLink,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Tabs, type TabItem } from '@/components/ui/Tabs';
import { Badge } from '@/components/ui/Badge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { AuditErrorBanner } from '@/components/audit/AuditErrorBanner';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import { formatDate } from '@/lib/utils/formatters';
import {
  buildAuditLogsHref,
  type SanitizedAuditError,
} from '@/lib/audit/auditManagement';
import { sanitizePlatformModuleError } from '@/lib/communications/communicationsManagement';
import { platformSystemHealthApi } from '@/lib/api/platformSystemHealthApi';
import {
  MANUAL_SWEEP_REQUIRED_PERMISSIONS,
  PLATFORM_EXCEPTION_SEVERITIES,
  SYSTEM_HEALTH_PERMISSIONS,
  TELEMETRY_SOURCE_LABELS,
  classifyDependencyHealth,
  computeSnapshotCoverage,
  evaluateSnapshotFreshness,
  filterLoadedIncidents,
  getAllowedIncidentNextStatuses,
  getSweepPermissionStatus,
  parseServiceTagsInput,
  type BackendPlatformExceptionSeverity,
  type BackendPlatformIncidentStatus,
  type PlatformIncidentDto,
  type PlatformSystemStatusDto,
  type SystemMonitoringOverviewDto,
  type TelemetrySourceKind,
} from '@/lib/system-health/systemHealthManagement';

type HealthTabId = 'overview' | 'incidents' | 'queues' | 'controls' | 'unavailable';

function toError(err: unknown, title: string, fallback: string): SanitizedAuditError {
  return sanitizePlatformModuleError(err, title, fallback);
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (typeof err === 'object' && err !== null) {
    const rec = err as { name?: string; code?: string };
    if (rec.name === 'AbortError' || rec.code === 'REQUEST_CANCELLED') return true;
  }
  return false;
}

function severityBadgeVariant(severity: string): 'error' | 'warning' | 'info' | 'neutral' {
  switch (severity.toUpperCase()) {
    case 'CRITICAL':
    case 'HIGH':
      return 'error';
    case 'MEDIUM':
      return 'warning';
    case 'LOW':
      return 'info';
    default:
      return 'neutral';
  }
}

function incidentStatusBadgeVariant(
  status: BackendPlatformIncidentStatus
): 'error' | 'warning' | 'info' | 'success' {
  switch (status) {
    case 'INVESTIGATING':
      return 'error';
    case 'IDENTIFIED':
      return 'warning';
    case 'MONITORING':
      return 'info';
    case 'RESOLVED':
      return 'success';
  }
}

const UNAVAILABLE_TELEMETRY_ITEMS = [
  {
    name: 'Prometheus / OpenTelemetry HTTP Metrics',
    reason:
      'In-process counters/histograms exist in backend/src/infrastructure/observability/metrics.ts, but no HTTP /metrics or platform telemetry query endpoint is exposed.',
  },
  {
    name: 'API Latency, Request Rate & Error Rate Series',
    reason: 'No time-series metrics store or query API exists on /api/platform/v1/*.',
  },
  {
    name: 'CPU, Memory, Disk & DB Pool Saturation',
    reason: 'Infrastructure host/container resource telemetry is not exposed via backend API.',
  },
  {
    name: 'BullMQ Queue Job Payloads, Retry & Purge',
    reason:
      'Only ephemeral Redis heartbeat count and scheduler DLQ list length are exposed. Queue contents, individual jobs, retries, and purges are unavailable (prevents PII payload leaks).',
  },
  {
    name: 'Release & Deployment History',
    reason: 'No deployment history API exists in the backend.',
  },
  {
    name: 'Maintenance Window Scheduler',
    reason:
      'No maintenance window scheduling API exists. Single maintenance_mode toggle lives on /settings.',
  },
  {
    name: 'Backup & Disaster Recovery Readiness API',
    reason: 'Backups/PITR are managed by CLI ops scripts only — no live API endpoint exists.',
  },
  {
    name: 'Alert Rules & Notification Policies',
    reason: 'No alert-rule CRUD or firing-alert engine API exists in the backend.',
  },
  {
    name: 'Per-Tenant Live Health Readiness Matrix',
    reason: 'No aggregated live per-tenant health probe endpoint exists.',
  },
] as const;

export function SystemHealthLiveView() {
  const { can } = usePlatformAuth();
  const canRead = can(SYSTEM_HEALTH_PERMISSIONS.read);
  const canManageWorkers = can(SYSTEM_HEALTH_PERMISSIONS.workersManage);
  const canReadAudit = can(SYSTEM_HEALTH_PERMISSIONS.auditRead);
  const canReadIntegrations = can(SYSTEM_HEALTH_PERMISSIONS.integrationsRead);
  const canReadSettings = can(SYSTEM_HEALTH_PERMISSIONS.settingsRead);
  const sweepPerms = getSweepPermissionStatus(can);

  const [activeTab, setActiveTab] = useState<HealthTabId>('overview');
  const [showLegend, setShowLegend] = useState(false);

  const [overview, setOverview] = useState<SystemMonitoringOverviewDto | null>(null);
  const [overviewError, setOverviewError] = useState<SanitizedAuditError | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);

  const [staticStatus, setStaticStatus] = useState<PlatformSystemStatusDto | null>(null);
  const [staticStatusError, setStaticStatusError] = useState<SanitizedAuditError | null>(null);

  const [incidents, setIncidents] = useState<PlatformIncidentDto[]>([]);
  const [incidentsError, setIncidentsError] = useState<SanitizedAuditError | null>(null);
  const [incidentsLoading, setIncidentsLoading] = useState(false);

  const [incSearch, setIncSearch] = useState('');
  const [incStatusFilter, setIncStatusFilter] = useState('ALL');
  const [incSeverityFilter, setIncSeverityFilter] = useState('ALL');

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [editingIncident, setEditingIncident] = useState<PlatformIncidentDto | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const loadAll = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;

    setOverviewLoading(true);
    setIncidentsLoading(true);
    setOverviewError(null);
    setIncidentsError(null);
    setStaticStatusError(null);

    const [ovRes, incRes, stRes] = await Promise.allSettled([
      platformSystemHealthApi.getMonitoringOverview({ signal: controller.signal }),
      platformSystemHealthApi.listIncidents({ signal: controller.signal }),
      platformSystemHealthApi.getStaticSystemStatus({ signal: controller.signal }),
    ]);

    if (seq !== seqRef.current) return;

    if (ovRes.status === 'fulfilled') {
      setOverview(ovRes.value.data);
    } else if (!isAbortError(ovRes.reason)) {
      setOverviewError(
        toError(
          ovRes.reason,
          'Monitoring Probe Failed',
          'Unable to load GET /monitoring/health.'
        )
      );
    }

    if (incRes.status === 'fulfilled') {
      setIncidents(incRes.value.data.items);
    } else if (!isAbortError(incRes.reason)) {
      setIncidentsError(
        toError(
          incRes.reason,
          'Incidents Load Failed',
          'Unable to load GET /monitoring/incidents.'
        )
      );
    }

    if (stRes.status === 'fulfilled') {
      setStaticStatus(stRes.value.data);
    } else if (!isAbortError(stRes.reason)) {
      setStaticStatusError(
        toError(
          stRes.reason,
          'Static Metadata Unavailable',
          'Unable to load GET /system/status.'
        )
      );
    }

    setOverviewLoading(false);
    setIncidentsLoading(false);
  }, []);

  useEffect(() => {
    if (!canRead) return;
    let active = true;
    queueMicrotask(() => {
      if (active) void loadAll();
    });
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, [canRead, loadAll]);

  const filteredIncidents = useMemo(
    () =>
      filterLoadedIncidents(incidents, {
        search: incSearch,
        status: incStatusFilter,
        severity: incSeverityFilter,
      }),
    [incSearch, incSeverityFilter, incStatusFilter, incidents]
  );

  if (!canRead) {
    return (
      <div className="space-y-6 max-w-5xl mx-auto">
        <PageHeader
          title="System Health & Monitoring"
          description="Live dependency probes, operational queue counts, and platform incidents."
        />
        <AlertBanner variant="error" title="Permission Denied">
          Access to platform system health requires the canonical permission{' '}
          <code className="font-mono font-semibold">{SYSTEM_HEALTH_PERMISSIONS.read}</code>.
          No monitoring requests were sent.
        </AlertBanner>
      </div>
    );
  }

  const pgHealth = overview
    ? classifyDependencyHealth(
        overview.infrastructure.postgresql.status,
        overview.infrastructure.postgresql.latencyMs
      )
    : null;
  const redisHealth = overview
    ? classifyDependencyHealth(
        overview.infrastructure.redis.status,
        overview.infrastructure.redis.latencyMs
      )
    : null;
  const freshness = evaluateSnapshotFreshness(overview?.timestamp);
  const coverage = computeSnapshotCoverage(overview);
  const overallStatusBadge: { label: string; variant: 'success' | 'warning' | 'error' | 'neutral' } =
    !overview
      ? { label: overviewLoading ? 'Loading Probe...' : 'Probe Unavailable', variant: 'neutral' }
      : overview.overallStatus === 'unhealthy'
        ? { label: 'Overall: Unhealthy', variant: 'error' }
        : overview.overallStatus === 'degraded'
          ? { label: 'Overall: Degraded', variant: 'warning' }
          : freshness.isStale
            ? { label: 'Snapshot Stale', variant: 'warning' }
            : { label: overview.overallStatus === 'healthy' ? 'Overall: Healthy' : 'Live Backend Connected', variant: 'success' };

  const tabs: TabItem[] = [
    {
      id: 'overview',
      label: 'Health Overview',
      icon: <Activity className="w-3.5 h-3.5" />,
    },
    {
      id: 'incidents',
      label: 'Incidents & Triage',
      icon: <AlertTriangle className="w-3.5 h-3.5" />,
      count: overview ? overview.operationalQueues.openIncidents : incidents.length || undefined,
    },
    {
      id: 'queues',
      label: 'Queues & Jobs',
      icon: <Cpu className="w-3.5 h-3.5" />,
    },
    {
      id: 'controls',
      label: 'Controls & Boundaries',
      icon: <ShieldAlert className="w-3.5 h-3.5" />,
    },
    {
      id: 'unavailable',
      label: 'Unavailable Telemetry',
      icon: <Lock className="w-3.5 h-3.5" />,
      count: UNAVAILABLE_TELEMETRY_ITEMS.length,
    },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <PageHeader
        title="System Health & Monitoring"
        description="Honest operational visibility sourced directly from live backend probes, control-plane table counts, and platform incident records."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={overallStatusBadge.variant} dot>
              {overallStatusBadge.label}
            </Badge>
            {canReadAudit && (
              <Link
                href={buildAuditLogsHref({ resourceType: 'platform_incident' })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 text-primary" />
                Incident Audit Logs
              </Link>
            )}
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={overviewLoading || incidentsLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-primary ${overviewLoading || incidentsLoading ? 'animate-spin' : ''}`}
              />
              Refresh Health
            </button>
          </div>
        }
      />

      <AlertBanner variant="notice" title="Source Classification Transparency">
        <div className="space-y-1.5 text-xs">
          <p>
            Every indicator below displays its verified backend source category. Unavailable,
            unscheduled, or static configuration values are <strong>never</strong> presented as
            healthy live probes. No auto-polling or expensive background diagnostics run on page
            load.
          </p>
          <button
            type="button"
            onClick={() => setShowLegend((v) => !v)}
            className="inline-flex items-center gap-1 text-primary font-semibold hover:underline cursor-pointer"
          >
            {showLegend ? 'Hide Source Legend' : 'View Source Classification Legend'}
            {showLegend ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </AlertBanner>

      {showLegend && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 rounded-xl border border-border bg-card p-4 text-xs">
          {(Object.keys(TELEMETRY_SOURCE_LABELS) as TelemetrySourceKind[]).map((key) => {
            const meta = TELEMETRY_SOURCE_LABELS[key];
            return (
              <div key={key} className="space-y-1 rounded-lg border border-border/60 p-2.5 bg-muted/20">
                <Badge variant={meta.badgeVariant} size="sm">
                  {meta.label}
                </Badge>
                <p className="text-[11px] text-muted-foreground">{meta.description}</p>
              </div>
            );
          })}
        </div>
      )}

      {bannerMsg && (
        <AlertBanner variant="info" dismissible title="Updated">
          {bannerMsg}
        </AlertBanner>
      )}

      <AuditErrorBanner
        error={overviewError}
        onRetry={() => void loadAll()}
        requiredPermission={SYSTEM_HEALTH_PERMISSIONS.read}
      />

      <Tabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={(next) => setActiveTab(next as HealthTabId)}
      />

      {/* TAB 1: HEALTH OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              Observed:{' '}
              <span className="font-mono font-semibold text-foreground">
                {overview ? formatDate(overview.timestamp, true) : 'Unavailable'}
              </span>{' '}
              ({freshness.label})
            </span>
            <span className="text-[11px]">Manual refresh only — no background polling</span>
          </div>

          {/* Live Infrastructure Probes */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-border bg-card p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">PostgreSQL Connectivity</h3>
                <Badge variant="info" size="sm">
                  Live Probe
                </Badge>
              </div>
              {pgHealth ? (
                <>
                  <div className="flex items-center gap-2">
                    <Badge variant={pgHealth.badgeVariant} dot>
                      {pgHealth.label}
                    </Badge>
                    <span className="font-mono text-xs text-muted-foreground">
                      Latency: {pgHealth.latencyDisplay}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{pgHealth.caveat}</p>
                </>
              ) : (
                <Badge variant="error">Unavailable (no successful probe)</Badge>
              )}
              <p className="text-[11px] text-muted-foreground">
                SA-15: PostgreSQL outages return degraded HTTP 200 with{' '}
                <code className="font-mono">overallStatus: &quot;unhealthy&quot;</code> and{' '}
                <code className="font-mono">status: &quot;down&quot;</code> without leaking DB error details.
              </p>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Redis Connectivity</h3>
                <Badge variant="info" size="sm">
                  Live Probe
                </Badge>
              </div>
              {redisHealth ? (
                <>
                  <div className="flex items-center gap-2">
                    <Badge variant={redisHealth.badgeVariant} dot>
                      {redisHealth.label}
                    </Badge>
                    <span className="font-mono text-xs text-muted-foreground">
                      Latency: {redisHealth.latencyDisplay}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{redisHealth.caveat}</p>
                </>
              ) : (
                <Badge variant="error">Unavailable (no successful probe)</Badge>
              )}
              <p className="text-[11px] text-muted-foreground">
                Worker heartbeat enumeration uses bounded cursor-based Redis{' '}
                <code className="font-mono">SCAN</code> (SA-15).
                {(overview?.infrastructure.redis.workerHeartbeatsScanTruncated ||
                  overview?.queuesAndWorkers.workerHeartbeatsScanTruncated) && (
                  <strong className="text-amber-700 dark:text-amber-300">
                    {' '}
                    Scan was truncated — heartbeat count is a lower bound.
                  </strong>
                )}
              </p>
            </div>
          </div>

          {/* Operational Queue Counts */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <MetricCard
              label="Pending Approvals"
              value={overview ? String(overview.operationalQueues.pendingApprovals) : '—'}
              source="stored_count"
            />
            <MetricCard
              label="Open Exceptions"
              value={overview ? String(overview.operationalQueues.openExceptions) : '—'}
              source="stored_count"
            />
            <MetricCard
              label="Open Support Tickets"
              value={overview ? String(overview.operationalQueues.openSupportTickets) : '—'}
              source="stored_count"
            />
            <MetricCard
              label="Open Incidents"
              value={overview ? String(overview.operationalQueues.openIncidents) : '—'}
              source="stored_count"
            />
            <MetricCard
              label="Active Operators"
              value={overview ? String(overview.operationalQueues.activePlatformOperators) : '—'}
              source="stored_count"
            />
          </div>

          {/* Notifications Snapshot Coverage & Caveat */}
          <div className="rounded-xl border border-amber-300/70 bg-amber-50/40 dark:bg-amber-950/20 p-4 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                Tenant Notification Delivery Snapshot (Zero-PII)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant={coverage.badgeVariant} size="sm">
                  {coverage.state === 'complete'
                    ? 'All Active Tenants Recorded'
                    : coverage.state === 'partial'
                      ? 'Partial Snapshot Coverage'
                      : coverage.state === 'no_active_tenants'
                        ? '0 Active Tenants'
                        : coverage.state === 'monitoring_unavailable'
                          ? 'Monitoring Unavailable'
                          : 'Coverage Metadata Missing'}
                </Badge>
                <Badge variant="warning" size="sm">
                  Snapshot (Unscheduled)
                </Badge>
              </div>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/60 p-2.5 space-y-0.5">
              <div className="font-semibold text-foreground">{coverage.headline}</div>
              <p className="text-[11px] text-muted-foreground">{coverage.detail}</p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
              <div>
                <div className="text-[11px] text-muted-foreground font-sans">
                  Active Tenants
                </div>
                <div className="text-base font-bold">
                  {coverage.totalActiveTenantsCount !== null
                    ? coverage.totalActiveTenantsCount
                    : 'Unavailable'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground font-sans">
                  Tenants With Snapshots
                </div>
                <div className="text-base font-bold">
                  {coverage.tenantsWithSnapshotsCount !== null
                    ? coverage.tenantsWithSnapshotsCount
                    : 'Unavailable'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground font-sans">
                  deliveredCount (global sum)
                </div>
                <div className="text-base font-bold">
                  {overview && overview.infrastructure.postgresql.status.toLowerCase() !== 'down'
                    ? overview.notificationsSummary.deliveredCount
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground font-sans">
                  failedCount (global sum)
                </div>
                <div className="text-base font-bold">
                  {overview && overview.infrastructure.postgresql.status.toLowerCase() !== 'down'
                    ? overview.notificationsSummary.failedCount
                    : '—'}
                </div>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Scope:{' '}
              <code className="font-mono">
                {coverage.aggregationScope ?? 'unknown'}
              </code>
              {coverage.isSampled === false ? ' (not sampled)' : ''}.{' '}
              <strong>TD-SA12-008:</strong>{' '}
              <code className="font-mono">refreshTenantUsageSnapshot()</code> has zero
              scheduled callers, so snapshot existence does not guarantee counts are
              current, and <code className="font-mono">0</code> does not prove
              notifications are flowing.
            </p>
          </div>

          {/* Static Namespace Metadata */}
          <div className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                Platform API Metadata (<code className="font-mono">GET /system/status</code>)
              </span>
              <Badge variant="neutral" size="sm">
                Static Metadata
              </Badge>
            </div>
            {staticStatus ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-[11px]">
                <div><span className="text-muted-foreground block font-sans">Service</span>{staticStatus.service}</div>
                <div><span className="text-muted-foreground block font-sans">Version</span>{staticStatus.version}</div>
                <div><span className="text-muted-foreground block font-sans">Scope</span>{staticStatus.contextScope}</div>
                <div><span className="text-muted-foreground block font-sans">Static Label</span>{staticStatus.staticLabel}</div>
              </div>
            ) : staticStatusError ? (
              <p className="text-muted-foreground">{staticStatusError.message}</p>
            ) : (
              <p className="text-muted-foreground">Not loaded.</p>
            )}
            <p className="text-[11px] text-muted-foreground">
              This public endpoint returns static metadata and is <strong>not</strong> a live
              readiness or dependency probe.
            </p>
          </div>
        </div>
      )}

      {/* TAB 2: INCIDENTS & TRIAGE */}
      {activeTab === 'incidents' && (
        <div className="space-y-4">
          <AuditErrorBanner
            error={incidentsError}
            onRetry={() => void loadAll()}
            requiredPermission={SYSTEM_HEALTH_PERMISSIONS.read}
          />

          <AlertBanner variant="info" title="Incident Contract Note (TD-SA12-006)">
            <code className="font-mono">GET /monitoring/incidents</code> is unpaginated. Filters
            below apply to the <strong>currently loaded records only</strong>. Backend lacks
            status-transition enforcement, <code className="font-mono">If-Match</code> concurrency
            control, and clears no stale <code className="font-mono">resolvedAt</code> if reopened.
          </AlertBanner>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                value={incSearch}
                onChange={(e) => setIncSearch(e.target.value)}
                placeholder="Filter loaded incidents..."
                aria-label="Filter loaded incidents"
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background w-52"
              />
              <select
                value={incStatusFilter}
                onChange={(e) => setIncStatusFilter(e.target.value)}
                aria-label="Filter loaded incidents by status"
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
              >
                <option value="ALL">All Statuses (Loaded)</option>
                <option value="INVESTIGATING">INVESTIGATING</option>
                <option value="IDENTIFIED">IDENTIFIED</option>
                <option value="MONITORING">MONITORING</option>
                <option value="RESOLVED">RESOLVED</option>
              </select>
              <select
                value={incSeverityFilter}
                onChange={(e) => setIncSeverityFilter(e.target.value)}
                aria-label="Filter loaded incidents by severity"
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
              >
                <option value="ALL">All Severities (Loaded)</option>
                {PLATFORM_EXCEPTION_SEVERITIES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <span className="text-muted-foreground">
                Showing {filteredIncidents.length} of {incidents.length} loaded
              </span>
            </div>
            {canManageWorkers && (
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Open Incident
              </button>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Incident</th>
                  <th className="py-2.5 px-3 font-semibold">Severity</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold">Affected Services</th>
                  <th className="py-2.5 px-3 font-semibold">Started / Resolved</th>
                  {canManageWorkers && <th className="py-2.5 px-3 font-semibold text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {incidentsLoading && incidents.length === 0 && (
                  <tr>
                    <td colSpan={canManageWorkers ? 6 : 5} className="py-8 text-center text-muted-foreground">
                      Loading platform incidents...
                    </td>
                  </tr>
                )}
                {!incidentsLoading && filteredIncidents.length === 0 && (
                  <tr>
                    <td colSpan={canManageWorkers ? 6 : 5} className="py-8 text-center text-muted-foreground">
                      No platform incidents matched the current filter.
                    </td>
                  </tr>
                )}
                {filteredIncidents.map((inc) => (
                  <tr key={inc.id} className="hover:bg-muted/30">
                    <td className="py-2.5 px-3 max-w-sm">
                      <div className="font-semibold text-foreground">{inc.title}</div>
                      <div className="text-[11px] text-muted-foreground line-clamp-2">{inc.summary}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <Badge variant={severityBadgeVariant(inc.severity)} size="sm">{inc.severity}</Badge>
                    </td>
                    <td className="py-2.5 px-3">
                      <Badge variant={incidentStatusBadgeVariant(inc.status)} size="sm">{inc.status}</Badge>
                    </td>
                    <td className="py-2.5 px-3">
                      {inc.affectedServices.length > 0 ? inc.affectedServices.join(', ') : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                      <div>{formatDate(inc.startedAt, true)}</div>
                      {inc.resolvedAt && (
                        <div className="text-muted-foreground">Res: {formatDate(inc.resolvedAt, true)}</div>
                      )}
                    </td>
                    {canManageWorkers && (
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => setEditingIncident(inc)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border bg-card hover:bg-muted font-semibold cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          Update
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: QUEUES & JOBS */}
      {activeTab === 'queues' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricCard
              label="Active Worker Heartbeats"
              value={overview ? String(overview.queuesAndWorkers.activeWorkerHeartbeats) : '—'}
              source="ephemeral_redis"
            />
            <MetricCard
              label="Scheduler DLQ Jobs"
              value={overview ? String(overview.queuesAndWorkers.schedulerDlqJobs) : '—'}
              source="ephemeral_redis"
            />
            <MetricCard
              label="Provisioning Active"
              value={overview ? String(overview.queuesAndWorkers.provisioningInProgress) : '—'}
              source="stored_count"
            />
            <MetricCard
              label="Provisioning Failed"
              value={overview ? String(overview.queuesAndWorkers.provisioningFailed) : '—'}
              source="stored_count"
            />
          </div>

          <AlertBanner variant="warning" title="Queue Visibility & Zero-PII Constraints">
            <ul className="list-disc pl-4 space-y-0.5 text-xs">
              <li>
                No BullMQ queue payload inspector, per-queue breakdown, retry, or purge API exists —
                job payloads are never queried or exposed (Zero-PII protection).
              </li>
              <li>
                A worker heartbeat count of <code className="font-mono">0</code> reflects no active
                worker publishing TTL keys in Redis; it does not distinguish intentionally disabled
                local workers from crashed workers.
              </li>
              <li>
                External integration checks on <code className="font-mono">/integrations</code> are
                local DB column inspections only (<code className="font-mono">TD-SA11-004</code>),
                and email runs with <code className="font-mono">EMAIL_PROVIDER=dev</code> locally (
                <code className="font-mono">TD-SA11-001</code>).
              </li>
            </ul>
          </AlertBanner>

          <div className="flex flex-wrap gap-2 text-xs">
            <Link href="/approvals" className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted font-semibold">Open Approvals Queue</Link>
            <Link href="/exceptions" className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted font-semibold">Open Exceptions Queue</Link>
            <Link href="/support" className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted font-semibold">Open Support Desk</Link>
            {canReadIntegrations && (
              <Link href="/integrations" className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted font-semibold">Open Integrations Hub</Link>
            )}
            {canReadSettings && (
              <Link href="/settings" className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted font-semibold">Open Maintenance Mode Setting</Link>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: CONTROLS & BOUNDARIES */}
      {activeTab === 'controls' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-300/80 bg-amber-50/40 dark:bg-amber-950/20 p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-foreground">
                Withheld Control: Manual Control-Plane Sweep (<code className="font-mono">POST /monitoring/sweep</code>)
              </h3>
              <Badge variant="warning">Withheld (TD-SA12-007)</Badge>
            </div>
            <p className="text-muted-foreground leading-relaxed">
              This endpoint is intentionally <strong>not exposed as an executable button</strong> on
              the monitoring page because it triggers cross-domain financial and external
              communication side effects: billing dunning, trial expiry, grace-period suspension,
              scheduled cancellations, stale checkout recovery, stuck refund recovery, scheduled
              notice publishing, owner invitation dispatch, and idempotency pruning.
            </p>
            <div className="space-y-1">
              <div className="font-semibold">
                Required canonical permissions (all 4 enforced server-side):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {MANUAL_SWEEP_REQUIRED_PERMISSIONS.map((perm) => (
                  <Badge key={perm} variant={can(perm) ? 'info' : 'neutral'} size="sm">
                    {perm}: {can(perm) ? 'granted' : 'missing'}
                  </Badge>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Current caller holds all 4 permissions: <strong>{sweepPerms.allowed ? 'Yes (still withheld in SA-12 UI)' : 'No'}</strong>.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
            <h3 className="text-sm font-semibold">Infrastructure Probes Outside Proxy Scope</h3>
            <p className="text-muted-foreground">
              Backend root endpoints <code className="font-mono">GET /healthz</code> and{' '}
              <code className="font-mono">GET /readyz</code> (which evaluate strict role-security
              and migration baselines in production or when{' '}
              <code className="font-mono">READINESS_CHECK_ROLE_SECURITY=true</code>) are intentionally
              mounted outside <code className="font-mono">/api/platform/v1/*</code> and are not
              proxied by the dashboard Next.js rewrite.
            </p>
          </div>
        </div>
      )}

      {/* TAB 5: UNAVAILABLE TELEMETRY */}
      {activeTab === 'unavailable' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {UNAVAILABLE_TELEMETRY_ITEMS.map((item) => (
            <div key={item.name} className="rounded-xl border border-border bg-card p-4 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">{item.name}</span>
                <Badge variant="error" size="sm">
                  Unavailable
                </Badge>
              </div>
              <p className="text-muted-foreground leading-relaxed">{item.reason}</p>
            </div>
          ))}
        </div>
      )}

      {createModalOpen && (
        <CreateIncidentModal
          onClose={() => setCreateModalOpen(false)}
          onCreated={async (title) => {
            setCreateModalOpen(false);
            setBannerMsg(`Opened platform incident "${title}".`);
            await loadAll();
          }}
        />
      )}

      {editingIncident && (
        <UpdateIncidentModal
          incident={editingIncident}
          onClose={() => setEditingIncident(null)}
          onUpdated={async (title, status) => {
            setEditingIncident(null);
            setBannerMsg(`Updated platform incident "${title}" to ${status}.`);
            await loadAll();
          }}
        />
      )}
    </div>
  );
}

function MetricCard({
  label,
  value,
  source,
}: {
  label: string;
  value: string;
  source: TelemetrySourceKind;
}) {
  const meta = TELEMETRY_SOURCE_LABELS[source];
  return (
    <div className="rounded-xl border border-border bg-card p-3.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
        <Badge variant={meta.badgeVariant} size="sm">
          {meta.label}
        </Badge>
      </div>
      <div className="text-xl font-bold font-mono text-foreground">{value}</div>
    </div>
  );
}

function CreateIncidentModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (title: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  useDialogA11y(true, onClose, ref);

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState<BackendPlatformExceptionSeverity>('MEDIUM');
  const [services, setServices] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedAuditError | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || !confirmed) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const res = await platformSystemHealthApi.createIncident({
        title,
        summary,
        severity,
        affectedServices: parseServiceTagsInput(services),
      });
      await onCreated(res.data.title);
    } catch (err) {
      setError(toError(err, 'Open Incident Failed', 'Unable to create platform incident.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="sa12-inc-create-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div ref={ref} tabIndex={-1} className="w-full max-w-lg rounded-xl border border-border bg-card p-5 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 id="sa12-inc-create-title" className="text-sm font-bold">Open Platform Incident</h3>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-1 rounded hover:bg-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <AuditErrorBanner error={error} requiredPermission={SYSTEM_HEALTH_PERMISSIONS.workersManage} />
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <label className="block space-y-1"><span className="font-semibold">Title</span><input required value={title} onChange={(e) => setTitle(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" /></label>
          <label className="block space-y-1">
            <span className="font-semibold">Severity</span>
            <select value={severity} onChange={(e) => setSeverity(e.target.value as BackendPlatformExceptionSeverity)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono">
              {PLATFORM_EXCEPTION_SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="block space-y-1"><span className="font-semibold">Affected Services (CSV)</span><input value={services} onChange={(e) => setServices(e.target.value)} placeholder="api, redis, workers" className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
          <label className="block space-y-1"><span className="font-semibold">Summary (Zero-PII)</span><textarea required rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" /></label>
          <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
            <span>I confirm this incident description contains zero personal data or secrets.</span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted font-semibold cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting || !confirmed} className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold disabled:opacity-50 cursor-pointer">{submitting ? 'Creating...' : 'Create Incident'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function UpdateIncidentModal({
  incident,
  onClose,
  onUpdated,
}: {
  incident: PlatformIncidentDto;
  onClose: () => void;
  onUpdated: (title: string, status: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  useDialogA11y(true, onClose, ref);

  const allowed = getAllowedIncidentNextStatuses(incident.status);
  const [status, setStatus] = useState<BackendPlatformIncidentStatus>(incident.status);
  const [severity, setSeverity] = useState<BackendPlatformExceptionSeverity>(incident.severity);
  const [summary, setSummary] = useState(incident.summary);
  const [services, setServices] = useState(incident.affectedServices.join(', '));
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedAuditError | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || !confirmed) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const res = await platformSystemHealthApi.updateIncident(incident.id, {
        status,
        severity,
        summary,
        affectedServices: parseServiceTagsInput(services),
      });
      await onUpdated(res.data.title, res.data.status);
    } catch (err) {
      setError(toError(err, 'Update Incident Failed', 'Unable to update platform incident.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="sa12-inc-edit-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div ref={ref} tabIndex={-1} className="w-full max-w-lg rounded-xl border border-border bg-card p-5 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 id="sa12-inc-edit-title" className="text-sm font-bold">Update Incident</h3>
            <p className="text-xs text-muted-foreground">{incident.title}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-1 rounded hover:bg-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <AlertBanner variant="warning" title="TD-SA12-006 Concurrency Note">
          Backend does not enforce <code className="font-mono">If-Match</code> or clear{' '}
          <code className="font-mono">resolvedAt</code> if reopened from <code className="font-mono">RESOLVED</code>.
        </AlertBanner>
        <AuditErrorBanner error={error} requiredPermission={SYSTEM_HEALTH_PERMISSIONS.workersManage} />
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-semibold">Status</span>
              <select value={status} onChange={(e) => setStatus(e.target.value as BackendPlatformIncidentStatus)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono">
                {allowed.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Severity</span>
              <select value={severity} onChange={(e) => setSeverity(e.target.value as BackendPlatformExceptionSeverity)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono">
                {PLATFORM_EXCEPTION_SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>
          <label className="block space-y-1"><span className="font-semibold">Affected Services (CSV)</span><input value={services} onChange={(e) => setServices(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
          <label className="block space-y-1"><span className="font-semibold">Summary (Zero-PII)</span><textarea required rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" /></label>
          <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
            <span>
              {status === 'RESOLVED'
                ? 'I confirm this platform incident is verified resolved and the summary contains zero PII.'
                : 'I confirm this incident update contains zero PII or secrets.'}
            </span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted font-semibold cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting || !confirmed} className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold disabled:opacity-50 cursor-pointer">{submitting ? 'Updating...' : 'Save Update'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
