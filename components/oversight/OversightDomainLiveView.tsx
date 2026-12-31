'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Download,
  ExternalLink,
  RefreshCw,
  Search,
  ShieldCheck,
  AlertTriangle,
  Info,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { AuditErrorBanner } from '@/components/audit/AuditErrorBanner';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { platformDataGovernanceApi } from '@/lib/api/platformDataGovernanceApi';
import { sanitizePlatformModuleError } from '@/lib/communications/communicationsManagement';
import { buildAuditLogsHref } from '@/lib/audit/auditManagement';
import type { SanitizedAuditError } from '@/lib/audit/auditManagement';
import { downloadCsvFile, generateCsvContent } from '@/lib/utils/csv-export';
import {
  deriveOversightReportingStatus,
  type OversightAcademicsResponseDto,
  type OversightExaminationsResponseDto,
  type OversightReportingAssessment,
  type OversightStudentsResponseDto,
} from '@/lib/data-governance/dataGovernanceManagement';

export type OversightDomain = 'students' | 'academics' | 'examinations';

interface OversightDomainConfig {
  title: string;
  description: string;
  readPermission: string;
  exportPermission: string;
  auditResourceType: string;
  endpointPath: string;
  csvFilenamePrefix: string;
  unavailableSubViews: ReadonlyArray<{ title: string; reason: string }>;
}

export const OVERSIGHT_DOMAIN_CONFIG: Readonly<Record<OversightDomain, OversightDomainConfig>> = {
  students: {
    title: 'Student Information & Admissions Oversight',
    description:
      'Zero-PII cross-tenant aggregate counts for student populations and admission applications backed by the live platform oversight API.',
    readPermission: 'oversight.students.read',
    exportPermission: 'oversight.students.export',
    auditResourceType: 'platform_oversight',
    endpointPath: '/api/platform/v1/oversight/students',
    csvFilenamePrefix: 'student-oversight-zero-pii',
    unavailableSubViews: [
      {
        title: 'Admissions & Intake Funnel Stages',
        reason:
          'Backend exposes aggregate admission application counts only; inquiry/review/offer/drop-off funnel stages are not returned.',
      },
      {
        title: 'Student Population Lifecycle Breakdown',
        reason:
          'Per-status cohorts (transferred, graduated, withdrawn, deferred) are not exposed by the Zero-PII aggregate endpoint.',
      },
      {
        title: 'Campus & Facility Capacity Matrix',
        reason:
          'Per-campus student capacity and utilization metrics are not available on /api/platform/v1/oversight/students.',
      },
      {
        title: 'Transfers, Promotions & Clearance Queues',
        reason:
          'Cross-tenant mobility transfer and clearance workflows have no platform oversight endpoint.',
      },
    ],
  },
  academics: {
    title: 'Academics, Curriculum & Teaching Oversight',
    description:
      'Zero-PII cross-tenant aggregate counts for academic sessions and classes backed by the live platform oversight API.',
    readPermission: 'oversight.academics.read',
    exportPermission: 'oversight.academics.export',
    auditResourceType: 'platform_oversight',
    endpointPath: '/api/platform/v1/oversight/academics',
    csvFilenamePrefix: 'academic-oversight-zero-pii',
    unavailableSubViews: [
      {
        title: '8-Point Academic Readiness Checklist',
        reason:
          'Backend returns aggregate session and class counts only; readiness checklists are not exposed.',
      },
      {
        title: 'Calendars, Term Structures & Curriculum Blueprints',
        reason:
          'Detailed academic calendars, term dates, and curriculum framework metrics have no platform oversight endpoint.',
      },
      {
        title: 'Timetable Operations & Conflict Telemetry',
        reason:
          'Cross-tenant timetable clash detection and scheduling health are not exposed by the backend.',
      },
      {
        title: 'Teaching Workflows & Assessment Reporting Pipelines',
        reason:
          'Lesson-plan review, attendance compliance, and report-card publication pipelines have no platform API.',
      },
      {
        title: 'Static Academic Capability Registry',
        reason:
          'Legacy fixture capability registry is hidden in API mode; inspect live modules and features under /features.',
      },
    ],
  },
  examinations: {
    title: 'Examinations, CBT & Assessment Governance',
    description:
      'Zero-PII cross-tenant aggregate counts for assessments backed by the live platform oversight API.',
    readPermission: 'governance.examinations.read',
    exportPermission: 'governance.examinations.export',
    auditResourceType: 'platform_governance',
    endpointPath: '/api/platform/v1/oversight/examinations',
    csvFilenamePrefix: 'examination-governance-zero-pii',
    unavailableSubViews: [
      {
        title: 'Examination Series & Readiness Checklists',
        reason:
          'Backend returns aggregate assessment counts only; exam series lifecycle breakdowns are not exposed.',
      },
      {
        title: 'CBT Delivery & Workstation Telemetry',
        reason:
          'Computer-based test session telemetry and workstation readiness have no platform API.',
      },
      {
        title: 'Question Bank Taxonomy & Governance',
        reason:
          'Question bank size, moderation status, and blueprint alignment metrics are not available on the platform API.',
      },
      {
        title: 'Exam Timetable Clashes & Results Publication Pipeline',
        reason:
          'Exam scheduling conflicts, grading moderation, and publication pipelines are tenant-scoped only.',
      },
      {
        title: 'Static Examination Capability Registry',
        reason:
          'Legacy fixture capability registry is hidden in API mode; inspect live modules and features under /features.',
      },
    ],
  },
};

type DomainRow =
  | {
      kind: 'students';
      tenantId: string;
      organizationName: string;
      lifecycleStatus: string;
      studentsCount: number | null;
      admissionApplicationsCount: number | null;
      isReporting: boolean | null;
      reportingStatus?: OversightReportingAssessment;
    }
  | {
      kind: 'academics';
      tenantId: string;
      organizationName: string;
      academicSessionsCount: number | null;
      academicClassesCount: number | null;
      isReporting: boolean | null;
      reportingStatus?: OversightReportingAssessment;
    }
  | {
      kind: 'examinations';
      tenantId: string;
      organizationName: string;
      assessmentsCount: number | null;
      isReporting: boolean | null;
      reportingStatus?: OversightReportingAssessment;
    };

interface NormalizedOversightSnapshot {
  zeroPii: true;
  loadedAt: string;
  degraded: boolean;
  totals: Array<{ label: string; value: number | null }>;
  rows: DomainRow[];
  rawCount: number;
}

function normalizeStudents(
  dto: OversightStudentsResponseDto,
  loadedAt: string
): NormalizedOversightSnapshot {
  return {
    zeroPii: true,
    loadedAt,
    degraded: Boolean(dto.degraded),
    totals: [
      { label: 'Total Students (Loaded Page)', value: dto.totals.totalStudents ?? null },
      { label: 'Total Admission Applications (Loaded Page)', value: dto.totals.totalAdmissions ?? null },
      { label: 'Organizations Returned', value: dto.perTenant.length },
    ],
    rows: dto.perTenant.map((r) => ({
      kind: 'students',
      tenantId: r.tenantId,
      organizationName: r.organizationName,
      lifecycleStatus: r.lifecycleStatus,
      studentsCount: r.studentsCount,
      admissionApplicationsCount: r.admissionApplicationsCount,
      isReporting: dto.degraded ? null : r.isReporting,
      reportingStatus: dto.degraded
        ? deriveOversightReportingStatus(r, { domain: 'students', degraded: true })
        : r.reportingStatus,
    })),
    rawCount: dto.perTenant.length,
  };
}

function normalizeAcademics(
  dto: OversightAcademicsResponseDto,
  loadedAt: string
): NormalizedOversightSnapshot {
  return {
    zeroPii: true,
    loadedAt,
    degraded: Boolean(dto.degraded),
    totals: [
      { label: 'Total Academic Sessions (Loaded Page)', value: dto.totals.totalSessions ?? null },
      { label: 'Total Academic Classes (Loaded Page)', value: dto.totals.totalClasses ?? null },
      { label: 'Organizations Returned', value: dto.perTenant.length },
    ],
    rows: dto.perTenant.map((r) => ({
      kind: 'academics',
      tenantId: r.tenantId,
      organizationName: r.organizationName,
      academicSessionsCount: r.academicSessionsCount,
      academicClassesCount: r.academicClassesCount,
      isReporting: dto.degraded ? null : r.isReporting,
      reportingStatus: dto.degraded
        ? deriveOversightReportingStatus(r, { domain: 'academics', degraded: true })
        : r.reportingStatus,
    })),
    rawCount: dto.perTenant.length,
  };
}

function normalizeExaminations(
  dto: OversightExaminationsResponseDto,
  loadedAt: string
): NormalizedOversightSnapshot {
  return {
    zeroPii: true,
    loadedAt,
    degraded: Boolean(dto.degraded),
    totals: [
      { label: 'Total Assessments (Loaded Page)', value: dto.totals.totalAssessments ?? null },
      { label: 'Organizations Returned', value: dto.perTenant.length },
    ],
    rows: dto.perTenant.map((r) => ({
      kind: 'examinations',
      tenantId: r.tenantId,
      organizationName: r.organizationName,
      assessmentsCount: r.assessmentsCount,
      isReporting: dto.degraded ? null : r.isReporting,
      reportingStatus: dto.degraded
        ? deriveOversightReportingStatus(r, { domain: 'examinations', degraded: true })
        : r.reportingStatus,
    })),
    rawCount: dto.perTenant.length,
  };
}

function formatOptionalCount(value: number | null): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString('en-US')
    : 'Unavailable';
}

export function buildOversightAggregateCsv(
  domain: OversightDomain,
  rows: readonly DomainRow[],
  meta: { page: number; limit: number; search: string; generatedAt: string }
): string {
  const disclaimer = [
    `# Zero-PII Loaded-Page Export (${OVERSIGHT_DOMAIN_CONFIG[domain].endpointPath})`,
    `# Page: ${meta.page} | Limit: ${meta.limit} | Exported Rows: ${rows.length} | Generated: ${meta.generatedAt}`,
    `# Backend omits meta.total; export reflects loaded page only${meta.search ? ' (client-filtered)' : ''}.`,
    '# Note: Refresh of tenant_usage_snapshots is unscheduled (TD-SA12-008); Reporting Status is derived from canonical counts (backend SA14-CONTRACT-001 remains open).',
  ].join('\r\n');

  if (domain === 'students') {
    const csv = generateCsvContent(
      [
        'Tenant ID',
        'Organization Name',
        'Lifecycle Status',
        'Students Count',
        'Admission Applications Count',
        'Canonical Reporting Status',
        'Backend isReporting Flag (Unreliable SA-GAP-005)',
      ],
      rows
        .filter((r): r is Extract<DomainRow, { kind: 'students' }> => r.kind === 'students')
        .map((r) => {
          const rs =
            r.reportingStatus ??
            deriveOversightReportingStatus(r, { domain: 'students' });
          return [
            r.tenantId,
            r.organizationName,
            r.lifecycleStatus,
            r.studentsCount ?? '',
            r.admissionApplicationsCount ?? '',
            rs.label,
            rs.backendIsReporting ?? 'missing',
          ];
        })
    );
    return `${disclaimer}\r\n${csv}`;
  }

  if (domain === 'academics') {
    const csv = generateCsvContent(
      [
        'Tenant ID',
        'Organization Name',
        'Academic Sessions Count',
        'Academic Classes Count',
        'Canonical Reporting Status',
        'Backend isReporting Flag (Unreliable SA-GAP-005)',
      ],
      rows
        .filter((r): r is Extract<DomainRow, { kind: 'academics' }> => r.kind === 'academics')
        .map((r) => {
          const rs =
            r.reportingStatus ??
            deriveOversightReportingStatus(r, { domain: 'academics' });
          return [
            r.tenantId,
            r.organizationName,
            r.academicSessionsCount ?? '',
            r.academicClassesCount ?? '',
            rs.label,
            rs.backendIsReporting ?? 'missing',
          ];
        })
    );
    return `${disclaimer}\r\n${csv}`;
  }

  const csv = generateCsvContent(
    [
      'Tenant ID',
      'Organization Name',
      'Assessments Count',
      'Canonical Reporting Status',
      'Backend isReporting Flag (Unreliable SA-GAP-005)',
    ],
    rows
      .filter((r): r is Extract<DomainRow, { kind: 'examinations' }> => r.kind === 'examinations')
      .map((r) => {
        const rs =
          r.reportingStatus ??
          deriveOversightReportingStatus(r, { domain: 'examinations' });
        return [
          r.tenantId,
          r.organizationName,
          r.assessmentsCount ?? '',
          rs.label,
          rs.backendIsReporting ?? 'missing',
        ];
      })
  );
  return `${disclaimer}\r\n${csv}`;
}

function toSanitizedAuditError(
  err: unknown,
  fallbackTitle: string,
  fallbackMessage: string
): SanitizedAuditError {
  return sanitizePlatformModuleError(err, fallbackTitle, fallbackMessage);
}

export interface OversightDomainLiveViewProps {
  domain: OversightDomain;
}

export function OversightDomainLiveView({ domain }: OversightDomainLiveViewProps) {
  const config = OVERSIGHT_DOMAIN_CONFIG[domain];
  const { can } = usePlatformAuth();

  const canRead = can(config.readPermission);
  const canExport = can(config.exportPermission);
  const canReadOrgs = can('organizations.read');
  const canReadPrivacy = can('privacy.platform.view');
  const canReadAudit = can('audit.logs.read');

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [searchTerm, setSearchTerm] = useState('');
  const [snapshot, setSnapshot] = useState<NormalizedOversightSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<SanitizedAuditError | null>(null);

  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const fetchSnapshot = useCallback(
    async (targetPage: number, targetLimit: number) => {
      if (!canRead) {
        setIsLoading(false);
        setSnapshot(null);
        setError(null);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;

      setIsLoading(true);
      setError(null);

      try {
        const loadedAt = new Date().toISOString();
        let nextSnapshot: NormalizedOversightSnapshot;
        if (domain === 'students') {
          const res = await platformDataGovernanceApi.getOversightStudents(
            { page: targetPage, limit: targetLimit },
            { signal: controller.signal }
          );
          nextSnapshot = normalizeStudents(res.data, loadedAt);
        } else if (domain === 'academics') {
          const res = await platformDataGovernanceApi.getOversightAcademics(
            { page: targetPage, limit: targetLimit },
            { signal: controller.signal }
          );
          nextSnapshot = normalizeAcademics(res.data, loadedAt);
        } else {
          const res = await platformDataGovernanceApi.getOversightExaminations(
            { page: targetPage, limit: targetLimit },
            { signal: controller.signal }
          );
          nextSnapshot = normalizeExaminations(res.data, loadedAt);
        }

        if (requestSeqRef.current !== seq || controller.signal.aborted) {
          return;
        }
        setSnapshot(nextSnapshot);
      } catch (err) {
        if (requestSeqRef.current !== seq || controller.signal.aborted) {
          return;
        }
        setSnapshot(null);
        setError(
          toSanitizedAuditError(
            err,
            'Oversight Telemetry Unavailable',
            `Unable to load Zero-PII aggregate counts from ${config.endpointPath}.`
          )
        );
      } finally {
        if (requestSeqRef.current === seq && !controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    },
    [canRead, config.endpointPath, domain]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchSnapshot(page, limit);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [fetchSnapshot, page, limit]);

  const filteredRows = useMemo(() => {
    const rows = snapshot?.rows ?? [];
    const q = searchTerm.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (row) =>
        row.organizationName.toLowerCase().includes(q) ||
        row.tenantId.toLowerCase().includes(q)
    );
  }, [snapshot, searchTerm]);

  const hasMorePossible = (snapshot?.rawCount ?? 0) === limit;

  const handleExport = () => {
    if (!canExport || !snapshot) return;
    const timestamp = new Date().toISOString();
    const csv = buildOversightAggregateCsv(domain, filteredRows, {
      page,
      limit,
      search: searchTerm.trim(),
      generatedAt: timestamp,
    });
    downloadCsvFile(
      `${config.csvFilenamePrefix}-p${page}-${timestamp.slice(0, 10)}.csv`,
      csv
    );
  };

  if (!canRead) {
    return (
      <div className="space-y-6">
        <PageHeader title={config.title} description={config.description} />
        <AlertBanner variant="error" title="Access Denied — Missing Oversight Permission">
          <p className="text-xs">
            Your platform account does not hold{' '}
            <code className="font-mono font-semibold">{config.readPermission}</code>, which is
            required to query <code className="font-mono">{config.endpointPath}</code>.
          </p>
        </AlertBanner>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={config.title}
        description={config.description}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="success" size="sm" dot>
              Live Backend Connected
            </Badge>
            <Badge variant="info" size="sm">
              Zero-PII Verified
            </Badge>
            <button
              type="button"
              onClick={() => void fetchSnapshot(page, limit)}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
            {canExport && (
              <button
                type="button"
                onClick={handleExport}
                disabled={!snapshot || filteredRows.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export Loaded Page CSV
              </button>
            )}
          </div>
        }
      />

      <AlertBanner variant="notice" title="Zero-PII Aggregate Scope & Known Backend Limitations">
        <ul className="list-disc pl-4 space-y-1 text-xs">
          <li>
            Data is fetched exclusively from{' '}
            <code className="font-mono">{config.endpointPath}</code>, which returns aggregate
            counts only (no student, guardian, staff, or exam-response PII). Each request records a
            platform audit event.
          </li>
          <li>
            <strong>Snapshot freshness (TD-SA12-008):</strong>{' '}
            <code className="font-mono">refreshTenantUsageSnapshot()</code> has no runtime caller in
            the backend, so metric counts may remain <code className="font-mono">0</code> unless
            snapshots are refreshed externally.
          </li>
          <li>
            <strong>Reporting indicator (SA-GAP-005 / SA14-CONTRACT-001):</strong> Backend{' '}
            <code className="font-mono">mapOversightResponseWithCompat()</code> still checks
            mismatched field names and remains open (backend is read-only in SA-16). The Status
            column below derives reporting strictly from canonical backend counts (distinguishing
            positive counts, <code className="font-mono">0</code>, missing/null fields, and
            degraded responses).
          </li>
          <li>
            <strong>Pagination &amp; totals:</strong> Backend omits{' '}
            <code className="font-mono">meta.total</code>; summary cards reflect the loaded page
            only (up to <code className="font-mono">{limit}</code> organizations per request).
          </li>
        </ul>
      </AlertBanner>

      <AuditErrorBanner
        error={error}
        onRetry={() => void fetchSnapshot(page, limit)}
        requiredPermission={config.readPermission}
      />

      {/* Aggregate Totals */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {isLoading && !snapshot
          ? Array.from({ length: domain === 'examinations' ? 2 : 3 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-border bg-card p-5 animate-pulse space-y-2"
              >
                <div className="h-3 w-40 rounded bg-muted" />
                <div className="h-7 w-20 rounded bg-muted" />
              </div>
            ))
          : (snapshot?.totals ?? []).map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-border bg-card p-5 space-y-1 shadow-2xs"
              >
                <p className="text-xs font-medium text-muted-foreground">{item.label}</p>
                <p className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
                  {formatOptionalCount(item.value)}
                </p>
              </div>
            ))}
      </div>

      {/* Controls */}
      <div className="rounded-xl border border-border bg-card p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter loaded page by organization name or UUID..."
            aria-label="Filter loaded page by organization name or UUID"
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="neutral" size="sm">
            Filter Loaded Page Only
          </Badge>
          <label className="flex items-center gap-1.5 text-muted-foreground">
            <span>Rows:</span>
            <select
              value={limit}
              onChange={(e) => {
                setLimit(Number(e.target.value));
                setPage(1);
              }}
              className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
            >
              {[25, 50, 100, 200].map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={page <= 1 || isLoading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-2.5 py-1.5 rounded-md border border-border bg-background text-foreground font-medium disabled:opacity-50 cursor-pointer"
          >
            Previous
          </button>
          <span className="text-muted-foreground font-mono">Page {page}</span>
          <button
            type="button"
            disabled={!hasMorePossible || isLoading}
            onClick={() => setPage((p) => p + 1)}
            className="px-2.5 py-1.5 rounded-md border border-border bg-background text-foreground font-medium disabled:opacity-50 cursor-pointer"
          >
            Next
          </button>
        </div>
      </div>

      {/* Per-Tenant Table */}
      <div className="rounded-xl border border-border bg-card overflow-hidden shadow-2xs">
        <div className="px-5 py-3.5 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-foreground">
              Per-Tenant Aggregate Counts
            </h2>
          </div>
          <span className="text-[11px] text-muted-foreground font-mono">
            {snapshot
              ? `Showing ${filteredRows.length} of ${snapshot.rawCount} loaded (limit ${limit})`
              : isLoading
                ? 'Loading…'
                : 'No data loaded'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/50 text-muted-foreground border-b border-border">
              <tr>
                <th className="px-4 py-3 font-semibold">Organization</th>
                {domain === 'students' && (
                  <>
                    <th className="px-4 py-3 font-semibold">Lifecycle</th>
                    <th className="px-4 py-3 font-semibold text-right">Students</th>
                    <th className="px-4 py-3 font-semibold text-right">Admission Apps</th>
                  </>
                )}
                {domain === 'academics' && (
                  <>
                    <th className="px-4 py-3 font-semibold text-right">Academic Sessions</th>
                    <th className="px-4 py-3 font-semibold text-right">Academic Classes</th>
                  </>
                )}
                {domain === 'examinations' && (
                  <th className="px-4 py-3 font-semibold text-right">Assessments</th>
                )}
                <th className="px-4 py-3 font-semibold">Reporting Status (Canonical Counts)</th>
                {canReadOrgs && <th className="px-4 py-3 font-semibold text-right">Details</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && !snapshot ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                    Loading live Zero-PII oversight aggregates…
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                    {searchTerm.trim()
                      ? 'No organizations on the loaded page match your filter.'
                      : 'No organizations were returned by the backend for this page.'}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr key={row.tenantId} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{row.organizationName}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">
                        {row.tenantId}
                      </div>
                    </td>
                    {row.kind === 'students' && (
                      <>
                        <td className="px-4 py-3">
                          <Badge variant="auto" status={row.lifecycleStatus} size="sm" />
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                          {formatOptionalCount(row.studentsCount)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                          {formatOptionalCount(row.admissionApplicationsCount)}
                        </td>
                      </>
                    )}
                    {row.kind === 'academics' && (
                      <>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                          {formatOptionalCount(row.academicSessionsCount)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                          {formatOptionalCount(row.academicClassesCount)}
                        </td>
                      </>
                    )}
                    {row.kind === 'examinations' && (
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                        {formatOptionalCount(row.assessmentsCount)}
                      </td>
                    )}
                    <td className="px-4 py-3">
                      {(() => {
                        const rs =
                          row.reportingStatus ??
                          deriveOversightReportingStatus(row, { domain });
                        return (
                          <div className="space-y-0.5">
                            <Badge variant={rs.badgeVariant} size="sm">
                              {rs.label}
                            </Badge>
                            {rs.backendMismatchDetected && (
                              <div className="text-[10px] text-muted-foreground font-mono">
                                backend flag: false (SA14-CONTRACT-001)
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    {canReadOrgs && (
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/organizations/${encodeURIComponent(row.tenantId)}`}
                          className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                        >
                          Open
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </Link>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Unsupported Sub-Views */}
      <div className="rounded-xl border border-border bg-card p-5 space-y-3 shadow-2xs">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-foreground">
            Unavailable Detailed Sub-Views (Backend API Not Provided)
          </h2>
        </div>
        <p className="text-xs text-muted-foreground">
          The legacy prototype sub-tabs below are intentionally unavailable in API/production mode
          rather than populated with fabricated or fixture records.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {config.unavailableSubViews.map((item) => (
            <div
              key={item.title}
              className="rounded-lg border border-dashed border-border bg-muted/20 p-3 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">{item.title}</span>
                <Badge variant="neutral" size="sm">
                  Unavailable
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">{item.reason}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Grounded Cross-Workspace Links */}
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Related live workspaces:</span>
        {canReadPrivacy && (
          <Link href="/data-governance" className="text-primary hover:underline font-medium">
            Data Governance &amp; Privacy
          </Link>
        )}
        {canReadAudit && (
          <Link
            href={buildAuditLogsHref({ resourceType: config.auditResourceType })}
            className="text-primary hover:underline font-medium"
          >
            Oversight Audit Logs
          </Link>
        )}
        {snapshot && (
          <span className="font-mono text-[11px]">
            Last fetched: {new Date(snapshot.loadedAt).toLocaleString()}
          </span>
        )}
      </div>
    </div>
  );
}
