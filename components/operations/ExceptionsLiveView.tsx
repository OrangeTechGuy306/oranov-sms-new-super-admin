'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertOctagon,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { PageHeader } from '@/components/layout/PageHeader';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { Modal } from '@/components/ui/Modal';
import { OperationsErrorBanner } from '@/components/operations/OperationsErrorBanner';
import {
  platformOperationsApi,
  type OperationalExceptionDto,
  type OperationsPaginationMeta,
} from '@/lib/api/platformOperationsApi';
import { platformService } from '@/lib/api/platformService';
import type {
  PlatformOrganizationSummaryDto,
  PlatformUserSummaryDto,
} from '@/lib/api/contracts';
import {
  EXCEPTION_NOTE_REQUIRED_STATUSES,
  KNOWN_EXCEPTION_CATEGORY_PRESETS,
  OPERATIONS_PERMISSIONS,
  PLATFORM_EXCEPTION_SEVERITIES,
  PLATFORM_EXCEPTION_SORT_FIELDS,
  PLATFORM_EXCEPTION_STATUSES,
  extractSafeExceptionTags,
  formatOperationsEnumLabel,
  hasForbiddenExceptionContextKey,
  isExceptionOpenStatus,
  isValidOperationsUuid,
  resolveOperatorDisplay,
  sanitizeOperationsError,
  shortOperatorId,
  toExceptionIsoBoundary,
  validateExceptionFilterInputs,
  type PlatformExceptionSeverity,
  type PlatformExceptionSortField,
  type PlatformExceptionStatus,
  type SanitizedOperationsError,
} from '@/lib/operations/operationsManagement';
import { formatDate } from '@/lib/utils/formatters';
import {
  AUDIT_PERMISSIONS,
  buildAuditLogsHref,
} from '@/lib/audit/auditManagement';

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

function statusVariant(
  status: string
): 'success' | 'warning' | 'error' | 'info' | 'neutral' | 'purple' {
  switch (status.toUpperCase()) {
    case 'RESOLVED':
      return 'success';
    case 'DISMISSED':
      return 'neutral';
    case 'ESCALATED':
      return 'error';
    case 'IN_PROGRESS':
      return 'info';
    case 'TRIAGED':
      return 'purple';
    case 'OPEN':
    default:
      return 'warning';
  }
}

function severityBadgeVariant(
  severity: string
): 'error' | 'warning' | 'info' | 'neutral' {
  switch (severity.toUpperCase()) {
    case 'CRITICAL':
      return 'error';
    case 'HIGH':
      return 'warning';
    case 'MEDIUM':
      return 'info';
    default:
      return 'neutral';
  }
}

function getSourceLink(
  sourceResourceType: string | null,
  sourceResourceId: string | null
): { href: string; label: string } | null {
  if (!sourceResourceType) return null;
  const type = sourceResourceType.toLowerCase();
  if (type.includes('payment')) {
    return {
      href: sourceResourceId
        ? `/subscriptions/payments?search=${encodeURIComponent(sourceResourceId)}`
        : '/subscriptions/payments',
      label: 'Inspect Payments Workspace',
    };
  }
  if (type.includes('invoice')) {
    return {
      href: '/subscriptions/invoices',
      label: 'Inspect Invoices Workspace',
    };
  }
  if (type.includes('refund')) {
    return {
      href: '/subscriptions/refunds',
      label: 'Inspect Refunds Workspace',
    };
  }
  if (type.includes('approval') && sourceResourceId && isValidOperationsUuid(sourceResourceId)) {
    return {
      href: `/approvals?request=${encodeURIComponent(sourceResourceId)}`,
      label: 'Inspect Linked Approval',
    };
  }
  return null;
}

export function ExceptionsLiveView() {
  const searchParams = useSearchParams();
  const initialSearch =
    searchParams.get('exceptionId')?.trim() || searchParams.get('search')?.trim() || '';
  const initialCategory = searchParams.get('category')?.trim().toUpperCase() || 'all';
  const initialTenant = searchParams.get('tenantId')?.trim() || '';

  const { can } = usePlatformAuth();
  const canReadExceptions = can(OPERATIONS_PERMISSIONS.exceptionsRead);
  const canManageExceptions = can(OPERATIONS_PERMISSIONS.exceptionsManage);
  const canReadOrgs = can(OPERATIONS_PERMISSIONS.organizationsRead);
  const canReadUsers = can(OPERATIONS_PERMISSIONS.iamUsersRead);
  const canReadAudit = can(AUDIT_PERMISSIONS.read);

  // Server-side filters & pagination
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [sortBy, setSortBy] = useState<PlatformExceptionSortField>('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [search, setSearch] = useState(initialSearch);
  const [categoryFilter, setCategoryFilter] = useState(initialCategory);
  const [exceptionCode, setExceptionCode] = useState('');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [tenantIdFilter, setTenantIdFilter] = useState(initialTenant);
  const [sourceResourceType, setSourceResourceType] = useState('');
  const [sourceResourceId, setSourceResourceId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [items, setItems] = useState<OperationalExceptionDto[]>([]);
  const [meta, setMeta] = useState<OperationsPaginationMeta | null>(null);
  const [summaryCounts, setSummaryCounts] = useState<{
    openTotal: number | null;
    criticalOpenTotal: number | null;
    escalatedTotal: number | null;
  }>({ openTotal: null, criticalOpenTotal: null, escalatedTotal: null });

  const [loading, setLoading] = useState<boolean>(canReadExceptions);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<SanitizedOperationsError | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const epochRef = useRef(0);

  // Optional lookups
  const [orgs, setOrgs] = useState<PlatformOrganizationSummaryDto[]>([]);
  const [operators, setOperators] = useState<PlatformUserSummaryDto[]>([]);

  // Detail & Triage modal
  const [selected, setSelected] = useState<OperationalExceptionDto | null>(null);
  const [triageStatus, setTriageStatus] = useState<PlatformExceptionStatus>('OPEN');
  const [triageSeverity, setTriageSeverity] = useState<PlatformExceptionSeverity>('MEDIUM');
  const [triageAssignee, setTriageAssignee] = useState<string>('');
  const [triageNotes, setTriageNotes] = useState<string>('');
  const [triageConfirmed, setTriageConfirmed] = useState(false);
  const [triageSubmitting, setTriageSubmitting] = useState(false);
  const [triageError, setTriageError] = useState<SanitizedOperationsError | null>(null);
  const [triageValidationError, setTriageValidationError] = useState<string | null>(null);
  const triageLockRef = useRef(false);

  // Create Exception modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [createCode, setCreateCode] = useState('');
  const [createCategory, setCreateCategory] = useState('OPERATIONS');
  const [createSeverity, setCreateSeverity] = useState<PlatformExceptionSeverity>('MEDIUM');
  const [createTenantId, setCreateTenantId] = useState('');
  const [createSourceType, setCreateSourceType] = useState('');
  const [createSourceId, setCreateSourceId] = useState('');
  const [createTitle, setCreateTitle] = useState('');
  const [createDescription, setCreateDescription] = useState('');
  const [createSlaHours, setCreateSlaHours] = useState('24');
  const [createContextJson, setCreateContextJson] = useState('');
  const [createConfirmed, setCreateConfirmed] = useState(false);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState<SanitizedOperationsError | null>(null);
  const [createValidationError, setCreateValidationError] = useState<string | null>(null);
  const createLockRef = useRef(false);

  const orgById = useMemo(() => {
    const map = new Map<string, PlatformOrganizationSummaryDto>();
    for (const o of orgs) map.set(o.id.toLowerCase(), o);
    return map;
  }, [orgs]);

  const operatorDir = useMemo(() => {
    const map = new Map<string, { label: string; email?: string }>();
    for (const op of operators) {
      map.set(op.id.toLowerCase(), {
        label:
          op.displayName?.trim() ||
          [op.firstName, op.lastName].filter(Boolean).join(' ').trim() ||
          op.email,
        email: op.email,
      });
    }
    return map;
  }, [operators]);

  useEffect(() => {
    const controller = new AbortController();
    if (canReadOrgs) {
      platformService
        .listOrganizationsPaginated(
          { page: 1, limit: 100 },
          { signal: controller.signal, suppressForbiddenHandler: true }
        )
        .then((res) => setOrgs(res.data))
        .catch(() => {
          /* optional directory lookup */
        });
    }
    if (canReadUsers) {
      platformService
        .listPlatformUsers(
          { page: 1, limit: 100 },
          { signal: controller.signal, suppressForbiddenHandler: true }
        )
        .then((res) => setOperators(res.data.items))
        .catch(() => {
          /* optional directory lookup */
        });
    }
    return () => controller.abort();
  }, [canReadOrgs, canReadUsers]);

  const filterValidationError = useMemo(
    () =>
      validateExceptionFilterInputs({
        search,
        exceptionCode,
        category: categoryFilter,
        tenantId: tenantIdFilter,
        sourceResourceType,
        sourceResourceId,
        fromDate,
        toDate,
      }),
    [
      search,
      exceptionCode,
      categoryFilter,
      tenantIdFilter,
      sourceResourceType,
      sourceResourceId,
      fromDate,
      toDate,
    ]
  );

  const [refreshTick, setRefreshTick] = useState(0);
  const [summaryRefreshTick, setSummaryRefreshTick] = useState(0);

  const reloadExceptions = useCallback((isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    setRefreshTick((t) => t + 1);
  }, []);

  const reloadSummaryCounts = useCallback(() => {
    setSummaryRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!canReadExceptions) return;
    let active = true;
    void Promise.all([
      platformOperationsApi.listExceptions(
        { page: 1, limit: 1, status: 'OPEN' },
        { suppressForbiddenHandler: true }
      ),
      platformOperationsApi.listExceptions(
        { page: 1, limit: 1, status: 'OPEN', severity: 'CRITICAL' },
        { suppressForbiddenHandler: true }
      ),
      platformOperationsApi.listExceptions(
        { page: 1, limit: 1, status: 'ESCALATED' },
        { suppressForbiddenHandler: true }
      ),
    ])
      .then(([openRes, critRes, escRes]) => {
        if (!active) return;
        setSummaryCounts({
          openTotal: openRes.data.meta.total,
          criticalOpenTotal: critRes.data.meta.total,
          escalatedTotal: escRes.data.meta.total,
        });
      })
      .catch(() => {
        if (!active) return;
        setSummaryCounts({
          openTotal: null,
          criticalOpenTotal: null,
          escalatedTotal: null,
        });
      });

    return () => {
      active = false;
    };
  }, [canReadExceptions, summaryRefreshTick]);

  useEffect(() => {
    if (!canReadExceptions || filterValidationError) {
      return;
    }
    const epoch = ++epochRef.current;
    const controller = new AbortController();

    void platformOperationsApi
      .listExceptions(
        {
          page,
          limit,
          sortBy,
          sortOrder,
          search: search.trim() || undefined,
          category: categoryFilter !== 'all' ? categoryFilter : undefined,
          exceptionCode: exceptionCode.trim().toUpperCase() || undefined,
          severity:
            severityFilter !== 'all'
              ? (severityFilter as PlatformExceptionSeverity)
              : undefined,
          status:
            statusFilter !== 'all'
              ? (statusFilter as PlatformExceptionStatus)
              : undefined,
          tenantId: tenantIdFilter.trim().toLowerCase() || undefined,
          sourceResourceType: sourceResourceType.trim() || undefined,
          sourceResourceId: sourceResourceId.trim() || undefined,
          from: toExceptionIsoBoundary(fromDate, 'start'),
          to: toExceptionIsoBoundary(toDate, 'end'),
        },
        { signal: controller.signal, suppressForbiddenHandler: true }
      )
      .then((res) => {
        if (epoch !== epochRef.current || controller.signal.aborted) return;
        setItems(res.data.items);
        setMeta(res.data.meta);
        setLoadError(null);
        setLastUpdatedAt(new Date().toISOString());
      })
      .catch((err) => {
        if (epoch !== epochRef.current || controller.signal.aborted) return;
        setLoadError(
          sanitizeOperationsError(err, 'Unable to load operational exceptions.')
        );
        setItems([]);
        setMeta(null);
      })
      .finally(() => {
        if (epoch === epochRef.current && !controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      });

    return () => controller.abort();
  }, [
    canReadExceptions,
    filterValidationError,
    page,
    limit,
    sortBy,
    sortOrder,
    search,
    categoryFilter,
    exceptionCode,
    severityFilter,
    statusFilter,
    tenantIdFilter,
    sourceResourceType,
    sourceResourceId,
    fromDate,
    toDate,
    refreshTick,
  ]);

  const openTriageModal = (exc: OperationalExceptionDto) => {
    setSelected(exc);
    setTriageStatus(exc.status);
    setTriageSeverity(exc.severity);
    setTriageAssignee(exc.assignedTo ?? '');
    setTriageNotes('');
    setTriageConfirmed(false);
    setTriageError(null);
    setTriageValidationError(null);
  };

  const resetFilters = () => {
    setSearch('');
    setCategoryFilter('all');
    setExceptionCode('');
    setSeverityFilter('all');
    setStatusFilter('all');
    setTenantIdFilter('');
    setSourceResourceType('');
    setSourceResourceId('');
    setFromDate('');
    setToDate('');
    setSortBy('createdAt');
    setSortOrder('desc');
    setPage(1);
  };

  const handleSaveTriage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || triageLockRef.current) return;
    setTriageError(null);
    setTriageValidationError(null);

    const trimmedNotes = triageNotes.trim();
    const requiresNote = EXCEPTION_NOTE_REQUIRED_STATUSES.has(triageStatus);
    if (requiresNote && trimmedNotes.length < 5) {
      setTriageValidationError(
        `Provide at least 5 characters of resolution/escalation notes when setting status to ${triageStatus}.`
      );
      return;
    }

    const cleanAssignee = triageAssignee.trim().toLowerCase();
    if (cleanAssignee && !isValidOperationsUuid(cleanAssignee)) {
      setTriageValidationError('Assignee must be a valid operator UUID or left empty to unassign.');
      return;
    }

    const patch: {
      status?: PlatformExceptionStatus;
      severity?: PlatformExceptionSeverity;
      assignedTo?: string | null;
      resolutionNotes?: string;
    } = {};
    if (triageStatus !== selected.status) patch.status = triageStatus;
    if (triageSeverity !== selected.severity) patch.severity = triageSeverity;
    const prevAssignee = selected.assignedTo?.toLowerCase() ?? '';
    if (cleanAssignee !== prevAssignee) {
      patch.assignedTo = cleanAssignee || null;
    }
    if (trimmedNotes) patch.resolutionNotes = trimmedNotes;

    if (Object.keys(patch).length === 0) {
      setTriageValidationError('No changes detected to save.');
      return;
    }

    if (requiresNote && !triageConfirmed) {
      setTriageValidationError(
        `Confirm the status change to ${triageStatus} before saving.`
      );
      return;
    }

    triageLockRef.current = true;
    setTriageSubmitting(true);
    try {
      const updated = await platformOperationsApi.updateException(selected.id, patch);
      setBannerSuccess(
        `Updated exception ${updated.data.exceptionCode} to ${updated.data.status}.`
      );
      setSelected(null);
      reloadExceptions(true);
      reloadSummaryCounts();
    } catch (err) {
      setTriageError(
        sanitizeOperationsError(err, 'Unable to update operational exception.')
      );
    } finally {
      triageLockRef.current = false;
      setTriageSubmitting(false);
    }
  };

  const handleCreateException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createLockRef.current) return;
    setCreateError(null);
    setCreateValidationError(null);

    const cleanTenant = createTenantId.trim().toLowerCase();
    if (cleanTenant && !isValidOperationsUuid(cleanTenant)) {
      setCreateValidationError('Tenant ID must be a valid UUID.');
      return;
    }
    const slaHours = Number(createSlaHours);
    if (!Number.isInteger(slaHours) || slaHours < 1 || slaHours > 720) {
      setCreateValidationError('SLA hours must be a whole number between 1 and 720.');
      return;
    }
    let parsedContext: Record<string, unknown> = {};
    if (createContextJson.trim()) {
      try {
        const raw = JSON.parse(createContextJson) as unknown;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          setCreateValidationError('Diagnostic context must be a JSON object.');
          return;
        }
        parsedContext = raw as Record<string, unknown>;
      } catch {
        setCreateValidationError('Diagnostic context is not valid JSON.');
        return;
      }
      const forbidden = hasForbiddenExceptionContextKey(parsedContext);
      if (forbidden) {
        setCreateValidationError(
          `Diagnostic context must not contain sensitive key "${forbidden}".`
        );
        return;
      }
    }
    if (!createConfirmed) {
      setCreateValidationError(
        'Confirm this operational exception contains no secrets or sensitive tenant data.'
      );
      return;
    }

    createLockRef.current = true;
    setCreateSubmitting(true);
    try {
      const created = await platformOperationsApi.createException({
        exceptionCode: createCode.trim().toUpperCase(),
        category: createCategory.trim().toUpperCase(),
        severity: createSeverity,
        ...(cleanTenant ? { tenantId: cleanTenant } : {}),
        ...(createSourceType.trim() ? { sourceResourceType: createSourceType.trim() } : {}),
        ...(createSourceId.trim() ? { sourceResourceId: createSourceId.trim() } : {}),
        title: createTitle.trim(),
        description: createDescription.trim(),
        context: parsedContext,
        slaHours,
      });
      setIsCreateOpen(false);
      setCreateCode('');
      setCreateTitle('');
      setCreateDescription('');
      setCreateSourceType('');
      setCreateSourceId('');
      setCreateContextJson('');
      setCreateConfirmed(false);
      setBannerSuccess(
        `Created operational exception ${created.data.exceptionCode} (${shortOperatorId(created.data.id)}).`
      );
      setPage(1);
      reloadExceptions(true);
      reloadSummaryCounts();
    } catch (err) {
      setCreateError(
        sanitizeOperationsError(err, 'Unable to create operational exception.')
      );
    } finally {
      createLockRef.current = false;
      setCreateSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      <PageHeader
        title="Operational Exceptions & Escalation Queue"
        description="Authoritative backend operational exceptions with sanitized diagnostics, server-side filtering, and row-locked triage actions."
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {canReadAudit && (
              <Link
                href={buildAuditLogsHref({
                  resourceType: 'platform_operational_exception',
                })}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-card text-primary text-xs font-semibold hover:bg-muted"
              >
                Exception Audit Logs
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            )}
            {canReadExceptions && (
              <button
                type="button"
                onClick={() => {
                  reloadExceptions(true);
                  reloadSummaryCounts();
                }}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {refreshing ? 'Refreshing…' : 'Refresh'}
              </button>
            )}
            {canManageExceptions && (
              <button
                type="button"
                onClick={() => {
                  setCreateError(null);
                  setCreateValidationError(null);
                  setCreateConfirmed(false);
                  setIsCreateOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 shadow-xs"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Log Exception
              </button>
            )}
          </div>
        }
      />

      <AlertBanner
        variant="info"
        title="Sanitized Diagnostics & Backend Capability Disclosure"
      >
        Backed by <code className="font-mono">GET/POST /api/platform/v1/exceptions</code> and{' '}
        <code className="font-mono">PATCH /api/platform/v1/exceptions/:id</code>. Raw unfiltered exception payloads, credentials, tokens, and personal data are never displayed.{' '}
        <strong>Retry action is unavailable</strong> because the backend does not expose an exception retry/remediation endpoint.
        Note (TD-SA08-004): backend triage updates do not enforce a transition state machine; this UI mandates audit notes for <code className="font-mono">ESCALATED</code>, <code className="font-mono">RESOLVED</code>, and <code className="font-mono">DISMISSED</code>.
      </AlertBanner>

      {bannerSuccess && (
        <div
          role="status"
          className="p-3 rounded-xl border border-emerald-300/70 bg-emerald-50/70 dark:bg-emerald-950/30 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2"
        >
          <span className="font-medium">{bannerSuccess}</span>
          <button
            type="button"
            onClick={() => setBannerSuccess(null)}
            className="underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {!canReadExceptions ? (
        <div className="bg-card rounded-xl border border-border p-10 text-center space-y-2">
          <Lock className="w-7 h-7 mx-auto text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-semibold text-foreground">
            Operational Exceptions Access Restricted
          </p>
          <p className="text-xs text-muted-foreground">
            Requires the <code className="font-mono">operations.exceptions.read</code> permission.
          </p>
        </div>
      ) : (
        <>
          {/* Server-Backed Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-4 rounded-xl border border-border bg-card">
              <span className="text-muted-foreground font-medium">Matching Query Total</span>
              <p className="text-2xl font-bold text-foreground mt-1">
                {meta ? meta.total : loading ? '…' : '—'}
              </p>
            </div>
            <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/5">
              <span className="text-amber-800 dark:text-amber-300 font-medium">
                OPEN (Global)
              </span>
              <p className="text-2xl font-bold text-amber-700 dark:text-amber-400 mt-1">
                {summaryCounts.openTotal ?? '—'}
              </p>
            </div>
            <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/5">
              <span className="text-rose-800 dark:text-rose-300 font-medium">
                CRITICAL &amp; OPEN
              </span>
              <p className="text-2xl font-bold text-rose-700 dark:text-rose-400 mt-1">
                {summaryCounts.criticalOpenTotal ?? '—'}
              </p>
            </div>
            <div className="p-4 rounded-xl border border-purple-500/30 bg-purple-500/5">
              <span className="text-purple-800 dark:text-purple-300 font-medium">
                ESCALATED (Global)
              </span>
              <p className="text-2xl font-bold text-purple-700 dark:text-purple-400 mt-1">
                {summaryCounts.escalatedTotal ?? '—'}
              </p>
            </div>
          </div>

          {/* Server-Side Filter Bar */}
          <div className="bg-card p-4 rounded-xl border border-border space-y-3 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
              <div className="relative md:col-span-2">
                <Search
                  className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={search}
                  maxLength={160}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Prefix search code/title/ref, or exact UUID..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-border bg-background text-foreground"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter exceptions by status"
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              >
                <option value="all">All Statuses</option>
                {PLATFORM_EXCEPTION_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {formatOperationsEnumLabel(st)}
                  </option>
                ))}
              </select>

              <select
                value={severityFilter}
                onChange={(e) => {
                  setSeverityFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter exceptions by severity"
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              >
                <option value="all">All Severities</option>
                {PLATFORM_EXCEPTION_SEVERITIES.map((sev) => (
                  <option key={sev} value={sev}>
                    {sev}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 pt-2 border-t border-border/50">
              <div>
                <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                  Category
                </label>
                <select
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter exceptions by category"
                  className="w-full px-2 py-1.5 rounded-lg border border-border bg-background text-foreground"
                >
                  <option value="all">All Categories</option>
                  {KNOWN_EXCEPTION_CATEGORY_PRESETS.map((cat) => (
                    <option key={cat} value={cat}>
                      {formatOperationsEnumLabel(cat)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                  Exception Code
                </label>
                <input
                  type="text"
                  value={exceptionCode}
                  onChange={(e) => {
                    setExceptionCode(e.target.value.toUpperCase());
                    setPage(1);
                  }}
                  placeholder="Exact code"
                  className="w-full px-2 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono uppercase"
                />
              </div>
              <div>
                <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                  Tenant UUID
                </label>
                <input
                  type="text"
                  value={tenantIdFilter}
                  onChange={(e) => {
                    setTenantIdFilter(e.target.value);
                    setPage(1);
                  }}
                  placeholder="UUID"
                  className="w-full px-2 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                  Source Type
                </label>
                <input
                  type="text"
                  value={sourceResourceType}
                  onChange={(e) => {
                    setSourceResourceType(e.target.value);
                    setPage(1);
                  }}
                  placeholder="platform_payment"
                  className="w-full px-2 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                  Sort By
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => {
                    setSortBy(e.target.value as PlatformExceptionSortField);
                    setPage(1);
                  }}
                  aria-label="Sort exceptions by"
                  className="w-full px-2 py-1.5 rounded-lg border border-border bg-background text-foreground"
                >
                  {PLATFORM_EXCEPTION_SORT_FIELDS.map((f) => (
                    <option key={f} value={f}>
                      {formatOperationsEnumLabel(f)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end gap-1.5">
                <select
                  value={sortOrder}
                  onChange={(e) => {
                    setSortOrder(e.target.value as 'asc' | 'desc');
                    setPage(1);
                  }}
                  aria-label="Sort order"
                  className="flex-1 px-2 py-1.5 rounded-lg border border-border bg-background text-foreground"
                >
                  <option value="desc">Desc</option>
                  <option value="asc">Asc</option>
                </select>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-semibold text-foreground"
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={sourceResourceId}
                onChange={(e) => {
                  setSourceResourceId(e.target.value);
                  setPage(1);
                }}
                placeholder="Optional source resource ID"
                aria-label="Filter exceptions by source resource ID"
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
              />
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setPage(1);
                }}
                aria-label="Exceptions from date"
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setPage(1);
                }}
                aria-label="Exceptions to date"
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>

            {filterValidationError && (
              <p className="text-rose-600 dark:text-rose-400 font-medium">
                {filterValidationError}
              </p>
            )}
          </div>

          {loadError && (
            <OperationsErrorBanner
              error={loadError}
              onRetry={() => reloadExceptions(true)}
            />
          )}

          {loading ? (
            <div className="space-y-3">
              <LoadingSkeleton className="h-24 w-full rounded-xl" />
              <LoadingSkeleton className="h-24 w-full rounded-xl" />
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={<AlertOctagon className="w-8 h-8 text-muted-foreground" />}
              title="No matching operational exceptions"
              description="No exception records matched your query on the backend server."
            />
          ) : (
            <div className="space-y-3">
              {items.map((exc) => {
                const org = exc.tenantId
                  ? orgById.get(exc.tenantId.toLowerCase())
                  : undefined;
                const safeTags = extractSafeExceptionTags(exc.context);
                const sourceLink = getSourceLink(
                  exc.sourceResourceType,
                  exc.sourceResourceId
                );

                return (
                  <div
                    key={exc.id}
                    className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-2xs space-y-2.5"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-muted text-foreground border border-border">
                            {exc.exceptionCode}
                          </span>
                          <Badge variant={statusVariant(exc.status)} size="sm">
                            {formatOperationsEnumLabel(exc.status)}
                          </Badge>
                          <Badge variant={severityBadgeVariant(exc.severity)} size="sm">
                            {exc.severity}
                          </Badge>
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-muted/70 text-muted-foreground">
                            {formatOperationsEnumLabel(exc.category)}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-foreground break-words">
                          {exc.title}
                        </h3>
                        <p className="text-xs text-muted-foreground break-words">
                          {exc.description}
                        </p>

                        {safeTags.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {safeTags.map((tag) => (
                              <span
                                key={tag.key}
                                className="px-2 py-0.5 rounded bg-muted text-[10px] font-mono text-foreground border border-border"
                              >
                                {tag.label}: {tag.value}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground pt-1">
                          {exc.tenantId && (
                            <Link
                              href={`/organizations/${exc.tenantId}`}
                              className="inline-flex items-center gap-0.5 text-primary hover:underline font-medium"
                            >
                              {org?.name || `Tenant ${shortOperatorId(exc.tenantId)}`}
                              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                            </Link>
                          )}
                          {sourceLink && (
                            <Link
                              href={sourceLink.href}
                              className="text-primary hover:underline font-medium"
                            >
                              {sourceLink.label} →
                            </Link>
                          )}
                          <span>
                            Owner:{' '}
                            <strong className="text-foreground">
                              {resolveOperatorDisplay(exc.assignedTo, operatorDir)}
                            </strong>
                          </span>
                          <span>Created {formatDate(exc.createdAt, true)}</span>
                          {exc.slaDueAt && (
                            <span>SLA {formatDate(exc.slaDueAt, true)}</span>
                          )}
                          {exc.resolvedAt && (
                            <span>
                              Resolved {formatDate(exc.resolvedAt, true)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openTriageModal(exc)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-foreground text-xs font-semibold"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          {canManageExceptions && isExceptionOpenStatus(exc.status)
                            ? 'Inspect & Triage'
                            : 'Inspect'}
                        </button>
                      </div>
                    </div>

                    {exc.resolutionNotes && (
                      <div className="p-2.5 rounded-lg bg-muted/40 border border-border/60 text-xs text-muted-foreground">
                        <strong className="text-foreground">Resolution Notes:</strong>{' '}
                        {exc.resolutionNotes}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Server-Side Pagination Footer */}
          {meta && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-muted-foreground">
              <div className="flex items-center gap-2">
                <span>
                  Page {meta.page} of {meta.totalPages} • {meta.total} total exception(s)
                  {lastUpdatedAt ? ` • Synced ${formatDate(lastUpdatedAt, true)}` : ''}
                </span>
                <select
                  value={limit}
                  onChange={(e) => {
                    setLimit(Number(e.target.value));
                    setPage(1);
                  }}
                  aria-label="Exceptions page size"
                  className="px-2 py-1 rounded border border-border bg-card text-foreground"
                >
                  {PAGE_SIZE_OPTIONS.map((sz) => (
                    <option key={sz} value={sz}>
                      {sz} / page
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!meta.hasPreviousPage || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-card text-foreground hover:bg-muted disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  Prev
                </button>
                <button
                  type="button"
                  disabled={!meta.hasNextPage || loading}
                  onClick={() => setPage((p) => p + 1)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-card text-foreground hover:bg-muted disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Detail & Triage Modal */}
      {selected && (
        <Modal
          isOpen
          onClose={() => !triageSubmitting && setSelected(null)}
          size="lg"
          title={`${selected.exceptionCode}: ${selected.title}`}
          description={`ID: ${selected.id}`}
        >
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={statusVariant(selected.status)} size="sm">
                  {formatOperationsEnumLabel(selected.status)}
                </Badge>
                <Badge variant={severityBadgeVariant(selected.severity)} size="sm">
                  {selected.severity}
                </Badge>
                <span className="font-mono text-[11px]">{selected.category}</span>
              </div>
              <p className="text-foreground">{selected.description}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-muted-foreground pt-2 border-t border-border/50">
                <div>
                  Tenant:{' '}
                  {selected.tenantId ? (
                    <Link
                      href={`/organizations/${selected.tenantId}`}
                      className="text-primary hover:underline font-mono"
                    >
                      {orgById.get(selected.tenantId.toLowerCase())?.name ||
                        selected.tenantId}
                    </Link>
                  ) : (
                    'Global Platform'
                  )}
                </div>
                <div>
                  Source:{' '}
                  <span className="font-mono">
                    {selected.sourceResourceType
                      ? `${selected.sourceResourceType}${
                          selected.sourceResourceId ? `:${selected.sourceResourceId}` : ''
                        }`
                      : '—'}
                  </span>
                </div>
                <div>
                  Assigned:{' '}
                  <strong>{resolveOperatorDisplay(selected.assignedTo, operatorDir)}</strong>
                </div>
                <div>
                  Resolved By:{' '}
                  {selected.resolvedBy
                    ? resolveOperatorDisplay(selected.resolvedBy, operatorDir)
                    : '—'}
                </div>
                <div>Created: {formatDate(selected.createdAt, true)}</div>
                <div>Updated: {formatDate(selected.updatedAt, true)}</div>
                <div>SLA Due: {selected.slaDueAt ? formatDate(selected.slaDueAt, true) : '—'}</div>
                <div>
                  Resolved At:{' '}
                  {selected.resolvedAt ? formatDate(selected.resolvedAt, true) : '—'}
                </div>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-border bg-card space-y-2">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Allowlisted Diagnostic Tags (Raw Context Omitted)
              </h4>
              {extractSafeExceptionTags(selected.context).length === 0 ? (
                <p className="text-muted-foreground">
                  No allowlisted scalar diagnostics present. Raw JSON context is hidden to avoid leaking sensitive payloads.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {extractSafeExceptionTags(selected.context).map((tag) => (
                    <span
                      key={tag.key}
                      className="px-2.5 py-1 rounded-lg border border-border bg-muted/40 font-mono text-[11px]"
                    >
                      <span className="text-muted-foreground">{tag.label}:</span>{' '}
                      <span className="font-semibold text-foreground">{tag.value}</span>
                    </span>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-muted-foreground pt-1 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Automated retry/remediation is unavailable: no backend retry endpoint exists for operational exceptions.
              </p>
            </div>

            {canManageExceptions ? (
              <form
                onSubmit={(e) => void handleSaveTriage(e)}
                className="p-4 rounded-xl border border-border bg-muted/20 space-y-3"
              >
                <h4 className="font-bold text-foreground">Triage &amp; Update Status</h4>
                {triageValidationError && (
                  <div className="p-2.5 rounded-lg border border-rose-300 bg-rose-50/70 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 font-medium">
                    {triageValidationError}
                  </div>
                )}
                {triageError && <OperationsErrorBanner error={triageError} />}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="font-semibold text-foreground block mb-1">
                      Next Status
                    </label>
                    <select
                      value={triageStatus}
                      onChange={(e) => {
                        setTriageStatus(e.target.value as PlatformExceptionStatus);
                        setTriageConfirmed(false);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                    >
                      {PLATFORM_EXCEPTION_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {formatOperationsEnumLabel(st)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold text-foreground block mb-1">
                      Severity
                    </label>
                    <select
                      value={triageSeverity}
                      onChange={(e) =>
                        setTriageSeverity(e.target.value as PlatformExceptionSeverity)
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                    >
                      {PLATFORM_EXCEPTION_SEVERITIES.map((sev) => (
                        <option key={sev} value={sev}>
                          {sev}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold text-foreground block mb-1">
                      Assigned Owner
                    </label>
                    {operators.length > 0 ? (
                      <select
                        value={triageAssignee}
                        onChange={(e) => setTriageAssignee(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                      >
                        <option value="">Unassigned</option>
                        {operators.map((op) => (
                          <option key={op.id} value={op.id}>
                            {op.displayName || op.email} ({op.primaryRoleKey})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={triageAssignee}
                        onChange={(e) => setTriageAssignee(e.target.value)}
                        placeholder="Operator UUID (empty = unassign)"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
                      />
                    )}
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-foreground block mb-1">
                    Resolution / Triage Notes{' '}
                    {EXCEPTION_NOTE_REQUIRED_STATUSES.has(triageStatus) && (
                      <span className="text-rose-500">*</span>
                    )}
                  </label>
                  <textarea
                    rows={3}
                    maxLength={2000}
                    required={EXCEPTION_NOTE_REQUIRED_STATUSES.has(triageStatus)}
                    value={triageNotes}
                    onChange={(e) => setTriageNotes(e.target.value)}
                    placeholder="Document remediation verification, escalation handoff, or dismissal rationale (no secrets or PII)..."
                    className="w-full p-2.5 rounded-lg border border-border bg-background text-foreground"
                  />
                </div>

                {EXCEPTION_NOTE_REQUIRED_STATUSES.has(triageStatus) && (
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={triageConfirmed}
                      onChange={(e) => setTriageConfirmed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span className="text-[11px] text-muted-foreground">
                      I confirm updating this exception to <strong>{triageStatus}</strong> with the documented audit rationale.
                    </span>
                  </label>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-border">
                  <button
                    type="button"
                    disabled={triageSubmitting}
                    onClick={() => setSelected(null)}
                    className="px-3 py-1.5 rounded-lg border border-border"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={
                      triageSubmitting ||
                      (EXCEPTION_NOTE_REQUIRED_STATUSES.has(triageStatus) &&
                        !triageConfirmed)
                    }
                    className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold hover:bg-primary/90 disabled:opacity-50"
                  >
                    {triageSubmitting ? 'Saving…' : 'Save Triage Update'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="p-3.5 rounded-xl border border-border bg-muted/30 text-muted-foreground flex items-center gap-2">
                <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Updating exceptions requires{' '}
                  <code className="font-mono">operations.exceptions.manage</code>.
                </span>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Create Operational Exception Modal */}
      {isCreateOpen && (
        <Modal
          isOpen
          onClose={() => !createSubmitting && setIsCreateOpen(false)}
          size="lg"
          title="Log Operational Exception"
          description="Creates an OPEN exception via POST /api/platform/v1/exceptions."
        >
          <form onSubmit={(e) => void handleCreateException(e)} className="space-y-3 text-xs">
            <AlertBanner variant="warning" title="No Backend Idempotency Key (TD-SA08-003)">
              Verify the exceptions list before resubmitting after a network failure to avoid duplicate records.
            </AlertBanner>
            {createValidationError && (
              <div className="p-2.5 rounded-lg border border-rose-300 bg-rose-50/70 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 font-medium">
                {createValidationError}
              </div>
            )}
            {createError && <OperationsErrorBanner error={createError} />}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="font-semibold text-foreground block mb-1">
                  Exception Code *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={64}
                  value={createCode}
                  onChange={(e) => setCreateCode(e.target.value.toUpperCase())}
                  placeholder="OPS_SYNC_HOLD"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono uppercase"
                />
              </div>
              <div>
                <label className="font-semibold text-foreground block mb-1">Category *</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={64}
                  value={createCategory}
                  onChange={(e) => setCreateCategory(e.target.value.toUpperCase())}
                  placeholder="OPERATIONS"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono uppercase"
                />
              </div>
              <div>
                <label className="font-semibold text-foreground block mb-1">Severity *</label>
                <select
                  value={createSeverity}
                  onChange={(e) =>
                    setCreateSeverity(e.target.value as PlatformExceptionSeverity)
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                >
                  {PLATFORM_EXCEPTION_SEVERITIES.map((sev) => (
                    <option key={sev} value={sev}>
                      {sev}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-foreground block mb-1">
                  Tenant (Optional)
                </label>
                {orgs.length > 0 ? (
                  <select
                    value={createTenantId}
                    onChange={(e) => setCreateTenantId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                  >
                    <option value="">Global Platform</option>
                    {orgs.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} ({o.code})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={createTenantId}
                    onChange={(e) => setCreateTenantId(e.target.value)}
                    placeholder="Optional tenant UUID"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
                  />
                )}
              </div>
              <div>
                <label className="font-semibold text-foreground block mb-1">SLA Hours</label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={createSlaHours}
                  onChange={(e) => setCreateSlaHours(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={createSourceType}
                onChange={(e) => setCreateSourceType(e.target.value)}
                placeholder="Optional source resource type"
                aria-label="Source resource type"
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
              />
              <input
                type="text"
                value={createSourceId}
                onChange={(e) => setCreateSourceId(e.target.value)}
                placeholder="Optional source resource ID"
                aria-label="Source resource ID"
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
              />
            </div>

            <div>
              <label className="font-semibold text-foreground block mb-1">Title *</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={200}
                value={createTitle}
                onChange={(e) => setCreateTitle(e.target.value)}
                placeholder="Concise summary of the operational exception"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>

            <div>
              <label className="font-semibold text-foreground block mb-1">Description *</label>
              <textarea
                rows={3}
                required
                minLength={3}
                maxLength={2000}
                value={createDescription}
                onChange={(e) => setCreateDescription(e.target.value)}
                placeholder="Observed issue and safe remediation context (no secrets or PII)"
                className="w-full p-2.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>

            <div>
              <label className="font-semibold text-foreground block mb-1">
                Optional Safe Diagnostic Context JSON
              </label>
              <textarea
                rows={2}
                value={createContextJson}
                onChange={(e) => setCreateContextJson(e.target.value)}
                placeholder='{"errorCode":"TIMEOUT","retryable":false}'
                className="w-full p-2.5 rounded-lg border border-border bg-background text-foreground font-mono"
              />
            </div>

            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={createConfirmed}
                onChange={(e) => setCreateConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span className="text-[11px] text-muted-foreground">
                I confirm this record contains no secrets, credentials, tokens, or unnecessary personal data.
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                disabled={createSubmitting}
                onClick={() => setIsCreateOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-border"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createSubmitting || !createConfirmed}
                className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold hover:bg-primary/90 disabled:opacity-50"
              >
                {createSubmitting ? 'Creating…' : 'Create Exception'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
