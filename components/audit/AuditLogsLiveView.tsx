'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Filter,
  History,
  Info,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { PageHeader } from '@/components/layout/PageHeader';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { Modal } from '@/components/ui/Modal';
import { Tabs, type TabItem } from '@/components/ui/Tabs';
import { AuditErrorBanner } from '@/components/audit/AuditErrorBanner';
import { AuditEventDetailLiveModal } from '@/components/audit/AuditEventDetailLiveModal';
import {
  generateIdempotencyKey,
} from '@/lib/api/platformApiClient';
import { platformService } from '@/lib/api/platformService';
import {
  platformIamApi,
  type RbacAuditLogRowDto,
} from '@/lib/api/platformIamApi';
import {
  AUDIT_IMMUTABILITY_NOTICE,
  AUDIT_LOADED_SORT_OPTIONS,
  AUDIT_PERMISSIONS,
  AUDIT_TD_SA09_002_NOTICE,
  EMPTY_LOADED_PAGE_FILTER,
  KNOWN_PLATFORM_AUDIT_ACTION_PRESETS,
  KNOWN_PLATFORM_AUDIT_RESOURCE_TYPES,
  PLATFORM_AUDIT_ACTOR_TYPES,
  PLATFORM_AUDIT_OUTCOMES,
  PLATFORM_AUDIT_PAGE_SIZES,
  PLATFORM_AUDIT_SCOPES,
  PLATFORM_AUDIT_VISIBILITIES,
  RBAC_AUDIT_ACTIONS,
  SERVER_AUDIT_EXPORT_DEFAULT_ROWS,
  SERVER_AUDIT_EXPORT_LIMIT_OPTIONS,
  SERVER_AUDIT_EXPORT_MAX_ROWS,
  SERVER_AUDIT_EXPORT_RECEIPTS_LIMIT,
  buildLoadedAuditPageCsv,
  buildPlatformAuditServerQuery,
  buildServerAuditExportQuery,
  computeLoadedPageSummary,
  filterAndSortLoadedAuditEvents,
  isUncertainAuditExportError,
  isValidAuditUuid,
  parseAuditDeepLinkParams,
  projectSafeAuditEventList,
  projectSafeExportReceipt,
  redactInlineSensitiveText,
  sanitizeAuditError,
  sanitizeAuditText,
  shortAuditId,
  type AuditExportTruncation,
  type AuditExportUiStatus,
  type AuditLoadedSortOption,
  type AuditTabId,
  type LoadedPageClientFilter,
  type PlatformAuditQueryInput,
  type SafeAuditExportReceipt,
  type SafePlatformAuditEvent,
  type SanitizedAuditError,
  type ServerFilterDraft,
} from '@/lib/audit/auditManagement';
import { downloadCsvFile } from '@/lib/utils/csv-export';
import { formatDate } from '@/lib/utils/formatters';

const SORT_LABELS: Record<AuditLoadedSortOption, string> = {
  occurred_desc: 'Occurred: Newest First (Loaded Page)',
  occurred_asc: 'Occurred: Oldest First (Loaded Page)',
  action_asc: 'Action: A–Z (Loaded Page)',
  action_desc: 'Action: Z–A (Loaded Page)',
  outcome_asc: 'Outcome: A–Z (Loaded Page)',
};

const EMPTY_SERVER_DRAFT: ServerFilterDraft = {
  tenantId: '',
  action: '',
  resourceType: '',
  actorType: 'ALL',
  outcome: 'ALL',
  from: '',
  to: '',
};

function outcomeVariant(
  outcome: string
): 'success' | 'error' | 'warning' | 'neutral' {
  switch (outcome.toUpperCase()) {
    case 'SUCCESS':
      return 'success';
    case 'DENIED':
      return 'warning';
    case 'FAILURE':
      return 'error';
    default:
      return 'neutral';
  }
}

export function AuditLogsLiveView() {
  const { user, can, isAuthenticated } = usePlatformAuth();
  const searchParams = useSearchParams();

  const canReadAudit = isAuthenticated && can(AUDIT_PERMISSIONS.read);
  const canExportAudit = isAuthenticated && can(AUDIT_PERMISSIONS.export);
  const canReadOrgs = isAuthenticated && can(AUDIT_PERMISSIONS.organizationsRead);
  const canReadOperators = isAuthenticated && can(AUDIT_PERMISSIONS.iamUsersRead);

  // Parse deep-link parameters once at mount
  const initialDeepLink = useMemo(
    () => parseAuditDeepLinkParams(searchParams),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [activeTab, setActiveTab] = useState<AuditTabId>(initialDeepLink.tab);

  // ─── Optional Safe Directory Lookups (never fabricated) ───────────────────
  const [orgNameMap, setOrgNameMap] = useState<Map<string, string>>(
    () => new Map()
  );
  const [orgOptions, setOrgOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [actorLabelMap, setActorLabelMap] = useState<Map<string, string>>(
    () => new Map()
  );

  useEffect(() => {
    if (!canReadAudit) return;
    let active = true;
    if (canReadOrgs) {
      platformService
        .listOrganizationsPaginated(
          { page: 1, limit: 100 },
          { suppressForbiddenHandler: true }
        )
        .then((res) => {
          if (!active) return;
          const map = new Map<string, string>();
          const opts: Array<{ id: string; name: string }> = [];
          for (const org of res.data) {
            const safeName = sanitizeAuditText(org.name, 120);
            map.set(org.id, safeName);
            opts.push({ id: org.id, name: safeName });
          }
          setOrgNameMap(map);
          setOrgOptions(opts);
        })
        .catch(() => {
          // Graceful degradation to safe UUID identifiers.
        });
    }
    if (canReadOperators) {
      platformService
        .listPlatformUsers(
          { page: 1, limit: 100 },
          { suppressForbiddenHandler: true }
        )
        .then((res) => {
          if (!active) return;
          const map = new Map<string, string>();
          for (const op of res.data.items) {
            const label =
              sanitizeAuditText(op.displayName, 80) ||
              shortAuditId(op.id);
            map.set(op.id, label);
          }
          setActorLabelMap(map);
        })
        .catch(() => {
          // Graceful degradation to safe UUID identifiers.
        });
    }
    return () => {
      active = false;
    };
  }, [canReadAudit, canReadOrgs, canReadOperators]);

  // ─── Tab 1: Platform Audit Trail (`GET /audit/logs`) ──────────────────────
  const [serverDraft, setServerDraft] = useState<ServerFilterDraft>(
    initialDeepLink.serverDraft
  );
  const [appliedServerDraft, setAppliedServerDraft] = useState<ServerFilterDraft>(
    initialDeepLink.serverDraft
  );
  const [serverFilterErrors, setServerFilterErrors] = useState<
    Record<string, string>
  >({});
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);

  const [loadedEvents, setLoadedEvents] = useState<SafePlatformAuditEvent[]>([]);
  const [explorerLoading, setExplorerLoading] = useState<boolean>(false);
  const [explorerError, setExplorerError] = useState<SanitizedAuditError | null>(
    null
  );
  const [hasLoadedExplorer, setHasLoadedExplorer] = useState<boolean>(false);

  const [loadedFilter, setLoadedFilter] = useState<LoadedPageClientFilter>(
    initialDeepLink.loadedFilter
  );
  const [inspectEvent, setInspectEvent] =
    useState<SafePlatformAuditEvent | null>(null);

  // Server export state (SA-15: `POST /audit/exports` receipt creation + read-only `GET /audit/export`)
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportConfirmed, setExportConfirmed] = useState(false);
  const [exportLimit, setExportLimit] = useState<number>(SERVER_AUDIT_EXPORT_DEFAULT_ROWS);
  const [exportMode, setExportMode] = useState<'receipt' | 'readonly'>('receipt');
  const [exportSubmitting, setExportSubmitting] = useState(false);
  const [exportUiStatus, setExportUiStatus] = useState<AuditExportUiStatus>('idle');
  const [exportIdempotencyKey, setExportIdempotencyKey] = useState<string>('');
  const [exportError, setExportError] = useState<SanitizedAuditError | null>(
    null
  );
  const [exportReceiptBanner, setExportReceiptBanner] = useState<{
    status: 'completed' | 'replayed' | 'readonly';
    receiptCreated: boolean;
    id: string | null;
    sha256: string | null;
    rowCount: number;
    truncation: AuditExportTruncation | null;
  } | null>(null);
  const exportLockRef = useRef(false);

  const explorerAbortRef = useRef<AbortController | null>(null);
  const explorerSeqRef = useRef(0);

  const fetchAuditLogs = useCallback(
    async (
      targetDraft: ServerFilterDraft,
      targetPage: number,
      targetLimit: number
    ) => {
      if (!canReadAudit) return;

      const built = buildPlatformAuditServerQuery(
        targetDraft,
        targetPage,
        targetLimit
      );
      if (!built.query) {
        setServerFilterErrors(built.errors);
        return;
      }
      setServerFilterErrors({});

      explorerAbortRef.current?.abort();
      const controller = new AbortController();
      explorerAbortRef.current = controller;
      const reqSeq = ++explorerSeqRef.current;

      setExplorerLoading(true);
      setExplorerError(null);

      try {
        const res = await platformService.listAuditLogs(built.query, {
          signal: controller.signal,
          suppressForbiddenHandler: true,
        });
        if (controller.signal.aborted || reqSeq !== explorerSeqRef.current) {
          return;
        }
        const safeItems = projectSafeAuditEventList(res.data.items);
        setLoadedEvents(safeItems);
        setHasLoadedExplorer(true);
      } catch (err) {
        if (
          controller.signal.aborted ||
          reqSeq !== explorerSeqRef.current ||
          (err instanceof Error &&
            (err as { code?: string }).code === 'REQUEST_CANCELLED')
        ) {
          return;
        }
        setLoadedEvents([]);
        setExplorerError(
          sanitizeAuditError(err, 'Unable to load platform audit logs.')
        );
        setHasLoadedExplorer(true);
      } finally {
        if (reqSeq === explorerSeqRef.current) {
          setExplorerLoading(false);
        }
      }
    },
    [canReadAudit]
  );

  useEffect(() => {
    if (!canReadAudit || activeTab !== 'explorer') return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void fetchAuditLogs(appliedServerDraft, page, limit);
      }
    });
    return () => {
      cancelled = true;
      explorerAbortRef.current?.abort();
    };
  }, [canReadAudit, activeTab, appliedServerDraft, page, limit, fetchAuditLogs]);

  const appliedServerQuery: PlatformAuditQueryInput | null = useMemo(() => {
    const built = buildPlatformAuditServerQuery(appliedServerDraft, page, limit);
    return built.query ?? null;
  }, [appliedServerDraft, page, limit]);

  const displayedEvents = useMemo(
    () => filterAndSortLoadedAuditEvents(loadedEvents, loadedFilter),
    [loadedEvents, loadedFilter]
  );

  const loadedSummary = useMemo(
    () => computeLoadedPageSummary(loadedEvents),
    [loadedEvents]
  );

  const isClientRefined =
    loadedFilter.searchText.trim() !== '' ||
    loadedFilter.actorId.trim() !== '' ||
    loadedFilter.resourceId.trim() !== '' ||
    loadedFilter.scope !== 'ALL' ||
    loadedFilter.visibility !== 'ALL';

  const handleApplyServerFilters = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const built = buildPlatformAuditServerQuery(serverDraft, 1, limit);
    if (!built.query) {
      setServerFilterErrors(built.errors);
      return;
    }
    setServerFilterErrors({});
    setPage(1);
    setAppliedServerDraft({ ...serverDraft });
  };

  const handleResetAllFilters = () => {
    setServerDraft({ ...EMPTY_SERVER_DRAFT });
    setAppliedServerDraft({ ...EMPTY_SERVER_DRAFT });
    setServerFilterErrors({});
    setLoadedFilter({ ...EMPTY_LOADED_PAGE_FILTER });
    setPage(1);
  };

  const handleDownloadLoadedCsv = () => {
    if (!canReadAudit || displayedEvents.length === 0) return;
    const csv = buildLoadedAuditPageCsv(displayedEvents, {
      page,
      limit,
      clientRefined: isClientRefined,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsvFile(`audit-logs-loaded-page-${page}-${stamp}.csv`, csv);
  };

  const serverExportPreview = useMemo(() => {
    if (!appliedServerQuery) return null;
    return buildServerAuditExportQuery(appliedServerQuery, exportLimit);
  }, [appliedServerQuery, exportLimit]);

  const openExportModal = () => {
    setExportError(null);
    setExportConfirmed(false);
    setExportMode('receipt');
    setExportUiStatus('idle');
    setExportIdempotencyKey(generateIdempotencyKey('sa-audit-exp'));
    setIsExportModalOpen(true);
  };

  const closeExportModal = () => {
    if (exportSubmitting) return;
    setIsExportModalOpen(false);
    setExportError(null);
    setExportUiStatus('idle');
    setExportConfirmed(false);
  };

  const handleExecuteServerExport = async () => {
    if (
      !canExportAudit ||
      !serverExportPreview ||
      !exportConfirmed ||
      exportLockRef.current
    ) {
      return;
    }
    exportLockRef.current = true;
    setExportSubmitting(true);
    setExportUiStatus('request_accepted_submitting');
    setExportError(null);
    try {
      if (exportMode === 'readonly') {
        const result = await platformService.exportAuditLogsCsv(
          serverExportPreview.exportQuery,
          {
            responseType: 'text',
            retries: 0,
            retryOnAuthRefresh: false,
            suppressForbiddenHandler: true,
          }
        );
        const csvText = result.text ?? '';
        const lineCount = csvText
          .split(/\r?\n/)
          .filter((l) => l.trim().length > 0).length;
        const exportedCount =
          result.auditExportRowCount ?? Math.max(0, lineCount - 1);
        const truncation: AuditExportTruncation | null =
          result.auditExportLimit !== undefined &&
          result.auditExportTotalMatched !== undefined &&
          result.auditExportTruncated !== undefined
            ? {
                limit: result.auditExportLimit,
                exportedCount,
                totalMatched: result.auditExportTotalMatched,
                truncated: result.auditExportTruncated,
              }
            : null;
        const filename =
          result.filename ||
          `audit-logs-readonly-${new Date().toISOString().slice(0, 10)}.csv`;
        downloadCsvFile(filename, csvText);
        setExportReceiptBanner({
          status: 'readonly',
          receiptCreated: false,
          id: null,
          sha256: result.auditExportSha256 ?? null,
          rowCount: exportedCount,
          truncation,
        });
        setExportUiStatus('completed');
        setIsExportModalOpen(false);
        setExportConfirmed(false);
        return;
      }

      const activeKey =
        exportIdempotencyKey || generateIdempotencyKey('sa-audit-exp');
      if (!exportIdempotencyKey) {
        setExportIdempotencyKey(activeKey);
      }

      const result = await platformService.createAuditExport(
        serverExportPreview.exportQuery,
        {
          idempotencyKey: activeKey,
          suppressForbiddenHandler: true,
        }
      );
      const { exportReceipt, csv, truncation } = result.data;
      const filename = `audit-logs-export-${exportReceipt.id.slice(0, 8)}-${new Date().toISOString().slice(0, 10)}.csv`;
      downloadCsvFile(filename, csv);
      setExportReceiptBanner({
        status: result.idempotencyReplayed ? 'replayed' : 'completed',
        receiptCreated: true,
        id: exportReceipt.id,
        sha256: exportReceipt.sha256Digest,
        rowCount: truncation.exportedCount,
        truncation,
      });
      setExportUiStatus(result.idempotencyReplayed ? 'replayed' : 'completed');
      setIsExportModalOpen(false);
      setExportConfirmed(false);
      setExportIdempotencyKey('');
      if (hasLoadedReceipts) {
        void fetchExportReceipts();
      }
    } catch (err) {
      const uncertain = exportMode === 'receipt' && isUncertainAuditExportError(err);
      setExportUiStatus(uncertain ? 'uncertain' : 'failed');
      setExportError(
        sanitizeAuditError(
          err,
          exportMode === 'readonly'
            ? 'Read-only CSV export failed.'
            : uncertain
              ? 'Export request outcome is uncertain. Inspect Export Receipts before retrying.'
              : 'Audit export receipt creation failed.'
        )
      );
    } finally {
      exportLockRef.current = false;
      setExportSubmitting(false);
    }
  };

  // ─── Tab 2: RBAC & Support Access Logs (`GET /rbac/audit-logs`) ───────────
  const [rbacActionFilter, setRbacActionFilter] = useState<string>(
    initialDeepLink.rbacAction
  );
  const [rbacTargetUserId, setRbacTargetUserId] = useState<string>('');
  const [rbacTargetRoleId, setRbacTargetRoleId] = useState<string>('');
  const [rbacLimit, setRbacLimit] = useState<number>(50);
  const [rbacGrantIdFilter, setRbacGrantIdFilter] = useState<string>(
    initialDeepLink.rbacGrantId
  );
  const [rbacLogs, setRbacLogs] = useState<RbacAuditLogRowDto[]>([]);
  const [rbacLoading, setRbacLoading] = useState<boolean>(false);
  const [rbacError, setRbacError] = useState<SanitizedAuditError | null>(null);
  const [rbacValidationError, setRbacValidationError] = useState<string | null>(
    null
  );
  const rbacAbortRef = useRef<AbortController | null>(null);
  const rbacSeqRef = useRef(0);

  const fetchRbacLogs = useCallback(async () => {
    if (!canReadAudit) return;
    const cleanUserId = rbacTargetUserId.trim();
    const cleanRoleId = rbacTargetRoleId.trim();
    if (cleanUserId && !isValidAuditUuid(cleanUserId)) {
      setRbacValidationError('Target User ID must be a valid UUID.');
      return;
    }
    if (cleanRoleId && !isValidAuditUuid(cleanRoleId)) {
      setRbacValidationError('Target Role ID must be a valid UUID.');
      return;
    }
    setRbacValidationError(null);

    rbacAbortRef.current?.abort();
    const controller = new AbortController();
    rbacAbortRef.current = controller;
    const reqSeq = ++rbacSeqRef.current;

    setRbacLoading(true);
    setRbacError(null);

    try {
      const res = await platformIamApi.listRbacAuditLogs(
        {
          limit: rbacLimit,
          ...(rbacActionFilter !== 'ALL' ? { action: rbacActionFilter } : {}),
          ...(cleanUserId ? { targetUserId: cleanUserId } : {}),
          ...(cleanRoleId ? { targetRoleId: cleanRoleId } : {}),
        },
        { signal: controller.signal, suppressForbiddenHandler: true }
      );
      if (controller.signal.aborted || reqSeq !== rbacSeqRef.current) return;
      setRbacLogs(res.data.logs);
    } catch (err) {
      if (
        controller.signal.aborted ||
        reqSeq !== rbacSeqRef.current ||
        (err instanceof Error &&
          (err as { code?: string }).code === 'REQUEST_CANCELLED')
      ) {
        return;
      }
      setRbacLogs([]);
      setRbacError(
        sanitizeAuditError(err, 'Unable to load RBAC and support-access audit logs.')
      );
    } finally {
      if (reqSeq === rbacSeqRef.current) {
        setRbacLoading(false);
      }
    }
  }, [
    canReadAudit,
    rbacLimit,
    rbacActionFilter,
    rbacTargetUserId,
    rbacTargetRoleId,
  ]);

  useEffect(() => {
    if (!canReadAudit || activeTab !== 'rbac') return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void fetchRbacLogs();
      }
    });
    return () => {
      cancelled = true;
      rbacAbortRef.current?.abort();
    };
  }, [canReadAudit, activeTab, fetchRbacLogs]);

  const filteredRbacLogs = useMemo(() => {
    const needle = rbacGrantIdFilter.trim().toLowerCase();
    if (!needle) return rbacLogs;
    return rbacLogs.filter((row) =>
      (row.targetSupportGrantId ?? '').toLowerCase().includes(needle)
    );
  }, [rbacLogs, rbacGrantIdFilter]);

  // ─── Tab 3: Immutable Export Receipts (`GET /audit/exports`) ──────────────
  const [exportReceipts, setExportReceipts] = useState<
    SafeAuditExportReceipt[]
  >([]);
  const [receiptsLoading, setReceiptsLoading] = useState<boolean>(false);
  const [receiptsError, setReceiptsError] =
    useState<SanitizedAuditError | null>(null);
  const [hasLoadedReceipts, setHasLoadedReceipts] = useState<boolean>(false);
  const receiptsAbortRef = useRef<AbortController | null>(null);
  const receiptsSeqRef = useRef(0);

  const fetchExportReceipts = useCallback(async () => {
    if (!canReadAudit) return;
    receiptsAbortRef.current?.abort();
    const controller = new AbortController();
    receiptsAbortRef.current = controller;
    const reqSeq = ++receiptsSeqRef.current;

    setReceiptsLoading(true);
    setReceiptsError(null);
    try {
      const res = await platformService.listAuditExports({
        signal: controller.signal,
        suppressForbiddenHandler: true,
      });
      if (controller.signal.aborted || reqSeq !== receiptsSeqRef.current) return;
      setExportReceipts(res.data.items.map(projectSafeExportReceipt));
      setHasLoadedReceipts(true);
    } catch (err) {
      if (
        controller.signal.aborted ||
        reqSeq !== receiptsSeqRef.current ||
        (err instanceof Error &&
          (err as { code?: string }).code === 'REQUEST_CANCELLED')
      ) {
        return;
      }
      setExportReceipts([]);
      setReceiptsError(
        sanitizeAuditError(err, 'Unable to load audit export receipts.')
      );
      setHasLoadedReceipts(true);
    } finally {
      if (reqSeq === receiptsSeqRef.current) {
        setReceiptsLoading(false);
      }
    }
  }, [canReadAudit]);

  useEffect(() => {
    if (!canReadAudit || activeTab !== 'exports') return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void fetchExportReceipts();
      }
    });
    return () => {
      cancelled = true;
      receiptsAbortRef.current?.abort();
    };
  }, [canReadAudit, activeTab, fetchExportReceipts]);

  // ─── Fail-Closed Permission Gate ──────────────────────────────────────────
  if (!isAuthenticated || !user) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Platform Audit Logs"
          description="Immutable read-only audit trail backed by live platform APIs."
        />
        <AlertBanner variant="warning" title="Authentication Required">
          Sign in with an authorized platform operator session to view audit logs.
        </AlertBanner>
      </div>
    );
  }

  if (!canReadAudit) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Platform Audit Logs"
          description="Immutable read-only audit trail backed by live platform APIs."
        />
        <div
          role="alert"
          className="p-6 bg-card border border-border rounded-xl flex items-start gap-3 text-sm"
        >
          <Lock
            className="w-5 h-5 text-rose-500 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <h2 className="font-bold text-foreground">
              Access Denied — Insufficient Permission
            </h2>
            <p className="text-xs text-muted-foreground">
              Viewing platform audit trails requires canonical permission{' '}
              <code className="font-mono font-semibold text-foreground">
                {AUDIT_PERMISSIONS.read}
              </code>
              . No audit records were requested or loaded.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const tabs: TabItem[] = [
    {
      id: 'explorer',
      label: 'Platform Audit Trail',
      icon: <FileText className="w-3.5 h-3.5" aria-hidden="true" />,
      count: hasLoadedExplorer ? displayedEvents.length : undefined,
    },
    {
      id: 'rbac',
      label: 'RBAC & Support Access Logs',
      icon: <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    {
      id: 'exports',
      label: 'Export Receipts',
      icon: <Archive className="w-3.5 h-3.5" aria-hidden="true" />,
      count: hasLoadedReceipts ? exportReceipts.length : undefined,
    },
    {
      id: 'unavailable',
      label: 'Unavailable Modules',
      icon: <Info className="w-3.5 h-3.5" aria-hidden="true" />,
    },
  ];

  const hasPotentialNextPage = loadedEvents.length === limit;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Audit Logs"
        description="Read-only, immutable Super Admin viewer for live platform audit_events, separate permission_audit_logs (incl. SUPPORT_ACCESS_*), and SHA-256 export receipts."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'explorer' && (
              <button
                type="button"
                onClick={handleDownloadLoadedCsv}
                disabled={displayedEvents.length === 0 || explorerLoading}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-card border border-border text-foreground font-semibold text-xs rounded-lg hover:bg-muted disabled:opacity-45 transition-colors cursor-pointer"
              >
                <FileSpreadsheet
                  className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
                <span>
                  Export Loaded Page CSV ({displayedEvents.length})
                </span>
              </button>
            )}
            {canExportAudit && activeTab === 'explorer' && (
              <button
                type="button"
                onClick={openExportModal}
                disabled={!serverExportPreview || explorerLoading || exportSubmitting}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-primary text-primary-foreground font-semibold text-xs rounded-lg hover:bg-primary/90 disabled:opacity-45 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Server CSV Export (Max {SERVER_AUDIT_EXPORT_MAX_ROWS})</span>
              </button>
            )}
          </div>
        }
      />

      {/* Live Connected & Immutability Notice */}
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 flex flex-wrap items-start justify-between gap-3 text-xs">
        <div className="flex items-start gap-2.5">
          <ShieldCheck
            className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-foreground">
                Live Backend Connected
              </span>
              <Badge variant="success" size="sm">
                Read-Only Immutable
              </Badge>
            </div>
            <p className="text-muted-foreground">{AUDIT_IMMUTABILITY_NOTICE}</p>
          </div>
        </div>
        <span className="font-mono text-[10px] text-muted-foreground shrink-0">
          audit_events • no total count (TD-SA10-002)
        </span>
      </div>

      {/* Legacy Deep-Link Unsupported Params Warning */}
      {initialDeepLink.ignoredUnsupportedParams.length > 0 && (
        <AlertBanner variant="warning" title="Unsupported Legacy Filter Parameters Ignored">
          The inbound URL included parameter(s) not accepted by{' '}
          <code className="font-mono">GET /api/platform/v1/audit/logs</code>:{' '}
          <code className="font-mono">
            {initialDeepLink.ignoredUnsupportedParams.join(', ')}
          </code>
          . They were not forwarded to the backend.
        </AlertBanner>
      )}

      {/* Server Export Receipt Confirmation Banner */}
      {exportReceiptBanner && (
        <div
          role="status"
          aria-live="polite"
          className={`p-3.5 rounded-xl border text-xs flex flex-wrap items-start justify-between gap-3 ${
            exportReceiptBanner.truncation?.truncated
              ? 'border-amber-500/40 bg-amber-500/10'
              : 'border-emerald-500/35 bg-emerald-500/10'
          }`}
        >
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 font-bold text-foreground">
              {exportReceiptBanner.truncation?.truncated ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              )}
              <span>
                {exportReceiptBanner.status === 'readonly'
                  ? `Read-Only CSV Downloaded (${exportReceiptBanner.rowCount} row(s) — No Receipt Created)`
                  : exportReceiptBanner.status === 'replayed'
                    ? `Audit Export Receipt Replayed (${exportReceiptBanner.rowCount} row(s))`
                    : `Audit Export Completed (${exportReceiptBanner.rowCount} row(s))`}
              </span>
              <Badge
                variant={
                  exportReceiptBanner.status === 'readonly'
                    ? 'neutral'
                    : exportReceiptBanner.status === 'replayed'
                      ? 'info'
                      : 'success'
                }
                size="sm"
              >
                {exportReceiptBanner.status === 'readonly'
                  ? 'No Receipt (GET)'
                  : exportReceiptBanner.status === 'replayed'
                    ? 'Idempotent Replay'
                    : 'Completed (Receipt Saved)'}
              </Badge>
              {exportReceiptBanner.truncation?.truncated && (
                <Badge variant="warning" size="sm">
                  Truncated
                </Badge>
              )}
            </div>
            <div className="font-mono text-[11px] text-foreground space-y-0.5">
              {exportReceiptBanner.id && (
                <div>Receipt ID: {exportReceiptBanner.id}</div>
              )}
              {exportReceiptBanner.sha256 && (
                <div className="break-all">
                  SHA-256: {exportReceiptBanner.sha256}
                </div>
              )}
            </div>
            {exportReceiptBanner.truncation ? (
              <p
                className={`text-[11px] ${
                  exportReceiptBanner.truncation.truncated
                    ? 'text-amber-900 dark:text-amber-200 font-semibold'
                    : 'text-muted-foreground'
                }`}
              >
                Exported {exportReceiptBanner.truncation.exportedCount} of{' '}
                {exportReceiptBanner.truncation.totalMatched} matching record(s)
                (limit {exportReceiptBanner.truncation.limit})
                {exportReceiptBanner.truncation.truncated
                  ? ' — TRUNCATED. Narrow filters or increase the export limit to retrieve remaining records.'
                  : ' — complete match.'}
              </p>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                Truncation metadata was not returned by the server for this download.
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {exportReceiptBanner.receiptCreated && (
              <button
                type="button"
                onClick={() => setActiveTab('exports')}
                className="px-2.5 py-1 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted cursor-pointer"
              >
                View Receipts
              </button>
            )}
            <button
              type="button"
              onClick={() => setExportReceiptBanner(null)}
              className="px-2.5 py-1 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <Tabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as AuditTabId)}
      />

      {/* ── TAB 1: PLATFORM AUDIT TRAIL ── */}
      {activeTab === 'explorer' && (
        <div className="space-y-4">
          {/* Honest Loaded-Page-Only Summary Strip */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-card border border-border rounded-xl p-3 space-y-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Loaded on Page {page}
              </span>
              <div className="text-xl font-black text-foreground">
                {loadedSummary.loadedCount}
              </div>
              <span className="text-[10px] text-muted-foreground">
                Page size {limit} • total omitted
              </span>
            </div>
            <div className="bg-card border border-border rounded-xl p-3 space-y-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Success (Loaded)
              </span>
              <div className="text-xl font-black text-emerald-600 dark:text-emerald-400">
                {loadedSummary.successCount}
              </div>
              <span className="text-[10px] text-muted-foreground">
                Current page only
              </span>
            </div>
            <div className="bg-card border border-border rounded-xl p-3 space-y-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Failure (Loaded)
              </span>
              <div className="text-xl font-black text-rose-600 dark:text-rose-400">
                {loadedSummary.failureCount}
              </div>
              <span className="text-[10px] text-muted-foreground">
                Current page only
              </span>
            </div>
            <div className="bg-card border border-border rounded-xl p-3 space-y-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Denied (Loaded)
              </span>
              <div className="text-xl font-black text-amber-600 dark:text-amber-400">
                {loadedSummary.deniedCount}
              </div>
              <span className="text-[10px] text-muted-foreground">
                Current page only
              </span>
            </div>
            <div className="bg-card border border-border rounded-xl p-3 space-y-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Tenants (Loaded)
              </span>
              <div className="text-xl font-black text-foreground">
                {loadedSummary.uniqueTenantCount}
              </div>
              <span className="text-[10px] text-muted-foreground">
                Distinct IDs on page
              </span>
            </div>
          </div>

          {/* Server-Side Filter Form */}
          <form
            onSubmit={handleApplyServerFilters}
            className="bg-card border border-border rounded-xl p-4 space-y-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Filter className="w-4 h-4 text-primary" aria-hidden="true" />
                <span className="font-bold text-foreground">
                  Server-Side Filters
                </span>
                <Badge variant="info" size="sm">
                  Executed by PostgreSQL
                </Badge>
              </div>
              <span className="text-[11px] text-muted-foreground">
                <code className="font-mono">action</code> and{' '}
                <code className="font-mono">resourceType</code> require exact matches.
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  Tenant / Organization UUID
                </span>
                <input
                  type="text"
                  list="sa10-tenant-options"
                  value={serverDraft.tenantId}
                  onChange={(e) =>
                    setServerDraft((prev) => ({
                      ...prev,
                      tenantId: e.target.value,
                    }))
                  }
                  placeholder="Optional tenant UUID"
                  aria-label="Server filter tenant UUID"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                />
                {orgOptions.length > 0 && (
                  <datalist id="sa10-tenant-options">
                    {orgOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </datalist>
                )}
                {serverFilterErrors.tenantId && (
                  <span className="text-[11px] text-rose-600 dark:text-rose-400">
                    {serverFilterErrors.tenantId}
                  </span>
                )}
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  Action (Exact Match)
                </span>
                <input
                  type="text"
                  list="sa10-action-options"
                  value={serverDraft.action}
                  onChange={(e) =>
                    setServerDraft((prev) => ({
                      ...prev,
                      action: e.target.value,
                    }))
                  }
                  placeholder="e.g. platform.audit.exported"
                  aria-label="Server filter exact action"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                />
                <datalist id="sa10-action-options">
                  {KNOWN_PLATFORM_AUDIT_ACTION_PRESETS.map((act) => (
                    <option key={act} value={act} />
                  ))}
                </datalist>
                {serverFilterErrors.action && (
                  <span className="text-[11px] text-rose-600 dark:text-rose-400">
                    {serverFilterErrors.action}
                  </span>
                )}
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  Resource Type (Exact Match)
                </span>
                <input
                  type="text"
                  list="sa10-resource-options"
                  value={serverDraft.resourceType}
                  onChange={(e) =>
                    setServerDraft((prev) => ({
                      ...prev,
                      resourceType: e.target.value,
                    }))
                  }
                  placeholder="e.g. platform_approval"
                  aria-label="Server filter exact resource type"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                />
                <datalist id="sa10-resource-options">
                  {KNOWN_PLATFORM_AUDIT_RESOURCE_TYPES.map((rt) => (
                    <option key={rt} value={rt} />
                  ))}
                </datalist>
                {serverFilterErrors.resourceType && (
                  <span className="text-[11px] text-rose-600 dark:text-rose-400">
                    {serverFilterErrors.resourceType}
                  </span>
                )}
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  Actor Type
                </span>
                <select
                  value={serverDraft.actorType}
                  onChange={(e) =>
                    setServerDraft((prev) => ({
                      ...prev,
                      actorType: e.target.value,
                    }))
                  }
                  aria-label="Server filter actor type"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                >
                  <option value="ALL">All actor types</option>
                  {PLATFORM_AUDIT_ACTOR_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  Outcome
                </span>
                <select
                  value={serverDraft.outcome}
                  onChange={(e) =>
                    setServerDraft((prev) => ({
                      ...prev,
                      outcome: e.target.value,
                    }))
                  }
                  aria-label="Server filter outcome"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                >
                  <option value="ALL">All outcomes</option>
                  {PLATFORM_AUDIT_OUTCOMES.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  From (UTC Date)
                </span>
                <input
                  type="date"
                  value={serverDraft.from.slice(0, 10)}
                  onChange={(e) =>
                    setServerDraft((prev) => ({
                      ...prev,
                      from: e.target.value,
                    }))
                  }
                  aria-label="Server filter start date"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                />
                {serverFilterErrors.from && (
                  <span className="text-[11px] text-rose-600 dark:text-rose-400">
                    {serverFilterErrors.from}
                  </span>
                )}
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  To (UTC Date)
                </span>
                <input
                  type="date"
                  value={serverDraft.to.slice(0, 10)}
                  onChange={(e) =>
                    setServerDraft((prev) => ({
                      ...prev,
                      to: e.target.value,
                    }))
                  }
                  aria-label="Server filter end date"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                />
                {serverFilterErrors.to && (
                  <span className="text-[11px] text-rose-600 dark:text-rose-400">
                    {serverFilterErrors.to}
                  </span>
                )}
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  Page Size
                </span>
                <select
                  value={limit}
                  onChange={(e) => {
                    setLimit(Number(e.target.value));
                    setPage(1);
                  }}
                  aria-label="Server page size"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                >
                  {PLATFORM_AUDIT_PAGE_SIZES.map((sz) => (
                    <option key={sz} value={sz}>
                      {sz} rows / page
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={handleResetAllFilters}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background text-foreground font-semibold hover:bg-muted cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset All
              </button>
              <button
                type="button"
                onClick={() => void fetchAuditLogs(appliedServerDraft, page, limit)}
                disabled={explorerLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background text-foreground font-semibold hover:bg-muted disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${explorerLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Refresh
              </button>
              <button
                type="submit"
                disabled={explorerLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
              >
                Apply Server Filters
              </button>
            </div>
          </form>

          {/* Clearly Scoped Loaded-Page-Only Client Refinements */}
          <div className="bg-muted/25 border border-dashed border-border rounded-xl p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-foreground">
                  Filter Loaded Records Only
                </span>
                <Badge variant="warning" size="sm">
                  Loaded Page Only ({loadedEvents.length} rows)
                </Badge>
              </div>
              <span className="text-[11px] text-muted-foreground">
                Does <strong>not</strong> search or sort the full platform audit history.
                Backend order is fixed: <code className="font-mono">occurredAt DESC, id DESC</code>.
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <label className="space-y-1">
                <span className="text-muted-foreground">
                  Search Loaded Records
                </span>
                <input
                  type="text"
                  value={loadedFilter.searchText}
                  onChange={(e) =>
                    setLoadedFilter((prev) => ({
                      ...prev,
                      searchText: e.target.value,
                    }))
                  }
                  placeholder="ID, action, trace, metadata..."
                  aria-label="Search loaded audit records only"
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-foreground text-xs"
                />
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground">
                  Actor ID (Loaded Only)
                </span>
                <input
                  type="text"
                  value={loadedFilter.actorId}
                  onChange={(e) =>
                    setLoadedFilter((prev) => ({
                      ...prev,
                      actorId: e.target.value,
                    }))
                  }
                  placeholder="UUID prefix"
                  aria-label="Filter loaded records by actor ID"
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                />
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground">
                  Resource ID (Loaded Only)
                </span>
                <input
                  type="text"
                  value={loadedFilter.resourceId}
                  onChange={(e) =>
                    setLoadedFilter((prev) => ({
                      ...prev,
                      resourceId: e.target.value,
                    }))
                  }
                  placeholder="Resource ID prefix"
                  aria-label="Filter loaded records by resource ID"
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                />
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground">
                  Scope / Visibility (Loaded)
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={loadedFilter.scope}
                    onChange={(e) =>
                      setLoadedFilter((prev) => ({
                        ...prev,
                        scope: e.target.value,
                      }))
                    }
                    aria-label="Filter loaded records by scope"
                    className="w-full px-2 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono text-[11px]"
                  >
                    <option value="ALL">All scopes</option>
                    {PLATFORM_AUDIT_SCOPES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <select
                    value={loadedFilter.visibility}
                    onChange={(e) =>
                      setLoadedFilter((prev) => ({
                        ...prev,
                        visibility: e.target.value,
                      }))
                    }
                    aria-label="Filter loaded records by visibility"
                    className="w-full px-2 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono text-[11px]"
                  >
                    <option value="ALL">All vis.</option>
                    {PLATFORM_AUDIT_VISIBILITIES.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground">
                  Sort Loaded Page Only
                </span>
                <select
                  value={loadedFilter.sortBy}
                  onChange={(e) =>
                    setLoadedFilter((prev) => ({
                      ...prev,
                      sortBy: e.target.value as AuditLoadedSortOption,
                    }))
                  }
                  aria-label="Sort loaded audit records only"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground text-xs"
                >
                  {AUDIT_LOADED_SORT_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {SORT_LABELS[opt]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* Error Banner */}
          <AuditErrorBanner
            error={explorerError}
            requiredPermission={AUDIT_PERMISSIONS.read}
            onRetry={() => void fetchAuditLogs(appliedServerDraft, page, limit)}
          />

          {/* Audit Events Table */}
          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-2xs">
            {explorerLoading ? (
              <div className="p-5 space-y-3">
                <LoadingSkeleton className="h-9 w-full" />
                <LoadingSkeleton className="h-9 w-full" />
                <LoadingSkeleton className="h-9 w-full" />
                <LoadingSkeleton className="h-9 w-full" />
              </div>
            ) : displayedEvents.length === 0 && !explorerError ? (
              <div className="p-8">
                <EmptyState
                  icon={<FileText className="w-8 h-8 text-muted-foreground" />}
                  title={
                    loadedEvents.length > 0
                      ? 'No Loaded Records Match Client Refinement'
                      : 'No Audit Events Returned'
                  }
                  description={
                    loadedEvents.length > 0
                      ? `${loadedEvents.length} record(s) were loaded from the server on page ${page}, but none match the loaded-page-only filters above.`
                      : `No records matched the active server filters on page ${page}.`
                  }
                />
              </div>
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-label="Platform audit events table"
                className="overflow-x-auto"
              >
                <table className="w-full text-xs border-collapse min-w-[900px]">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border text-left text-muted-foreground">
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Occurred (UTC)
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Event ID
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Action
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Outcome
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Actor
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Resource
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Tenant
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Scope
                      </th>
                      <th
                        scope="col"
                        className="px-3.5 py-2.5 font-semibold text-right"
                      >
                        Details
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {displayedEvents.map((ev) => {
                      const actorLabel = ev.actorId
                        ? actorLabelMap.get(ev.actorId)
                        : null;
                      const tenantLabel = ev.tenantId
                        ? orgNameMap.get(ev.tenantId)
                        : null;
                      return (
                        <tr
                          key={ev.id}
                          className="hover:bg-muted/20 transition-colors"
                        >
                          <td className="px-3.5 py-2.5 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                            {formatDate(ev.occurredAt, true)}
                          </td>
                          <td
                            className="px-3.5 py-2.5 font-mono text-[11px] text-muted-foreground whitespace-nowrap"
                            title={ev.id}
                          >
                            {shortAuditId(ev.id)}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono font-semibold text-foreground break-all max-w-[260px]">
                            {ev.action}
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <Badge variant={outcomeVariant(ev.outcome)} size="sm">
                              {ev.outcome}
                            </Badge>
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <div className="font-mono text-[11px] text-foreground">
                              {ev.actorType}
                            </div>
                            <div
                              className="text-[10px] text-muted-foreground font-mono"
                              title={ev.actorId ?? undefined}
                            >
                              {actorLabel
                                ? actorLabel
                                : shortAuditId(ev.actorId)}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="font-mono text-[11px] text-foreground">
                              {ev.resourceType}
                            </div>
                            <div
                              className="text-[10px] text-muted-foreground font-mono"
                              title={ev.resourceId ?? undefined}
                            >
                              {shortAuditId(ev.resourceId)}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            {ev.tenantId ? (
                              <span
                                className="text-[11px] text-foreground"
                                title={ev.tenantId}
                              >
                                {tenantLabel ? (
                                  <span>
                                    {tenantLabel}{' '}
                                    <code className="font-mono text-[10px] text-muted-foreground">
                                      ({shortAuditId(ev.tenantId, 6)})
                                    </code>
                                  </span>
                                ) : (
                                  <code className="font-mono text-muted-foreground">
                                    {shortAuditId(ev.tenantId)}
                                  </code>
                                )}
                              </span>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">
                                Platform
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <div className="font-mono text-[10px] text-foreground">
                              {ev.scope}
                            </div>
                            <div className="font-mono text-[10px] text-muted-foreground">
                              {ev.visibility}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setInspectEvent(ev)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted text-foreground font-semibold text-[11px] cursor-pointer"
                            >
                              <Eye className="w-3 h-3" aria-hidden="true" />
                              Inspect
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Honest Pagination Footer (no fabricated total count) */}
            <div className="px-4 py-3 border-t border-border bg-muted/20 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <div>
                <span className="font-semibold text-foreground">Page {page}</span>{' '}
                • Showing {displayedEvents.length} of {loadedEvents.length} loaded
                record(s) (limit {limit}). Total platform count is omitted by backend
                to avoid full-partition scans (
                <code className="font-mono">TD-SA10-002</code>).
                {hasPotentialNextPage
                  ? ' Full page returned — more records may exist.'
                  : ' End of matching results reached for this page.'}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1 || explorerLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card text-foreground font-semibold hover:bg-muted disabled:opacity-45 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  Previous
                </button>
                <button
                  type="button"
                  disabled={!hasPotentialNextPage || explorerLoading}
                  onClick={() => setPage((p) => p + 1)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card text-foreground font-semibold hover:bg-muted disabled:opacity-45 cursor-pointer"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB 2: RBAC & SUPPORT ACCESS LOGS (`permission_audit_logs`) ── */}
      {activeTab === 'rbac' && (
        <div className="space-y-4">
          <AlertBanner
            variant="warning"
            title="Separate Audit Store & Open Security Debt (TD-SA09-002)"
          >
            <div className="space-y-1 text-xs">
              <p>
                <code className="font-mono">SUPPORT_ACCESS_*</code> and RBAC role/override
                events are stored in <code className="font-mono">permission_audit_logs</code>{' '}
                (<code className="font-mono">GET /api/platform/v1/rbac/audit-logs</code>),{' '}
                <strong>not</strong> in <code className="font-mono">audit_events</code> (
                <code className="font-mono">TD-SA10-005</code>).
              </p>
              <p>{AUDIT_TD_SA09_002_NOTICE}</p>
            </div>
          </AlertBanner>

          <div className="bg-card border border-border rounded-xl p-4 space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  RBAC Action (Server)
                </span>
                <select
                  value={rbacActionFilter}
                  onChange={(e) => setRbacActionFilter(e.target.value)}
                  aria-label="RBAC audit action server filter"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                >
                  <option value="ALL">All RBAC / Support Actions</option>
                  {RBAC_AUDIT_ACTIONS.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  Target User UUID (Server)
                </span>
                <input
                  type="text"
                  value={rbacTargetUserId}
                  onChange={(e) => setRbacTargetUserId(e.target.value)}
                  placeholder="Optional user UUID"
                  aria-label="RBAC target user UUID filter"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                />
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  Target Role UUID (Server)
                </span>
                <input
                  type="text"
                  value={rbacTargetRoleId}
                  onChange={(e) => setRbacTargetRoleId(e.target.value)}
                  placeholder="Optional role UUID"
                  aria-label="RBAC target role UUID filter"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                />
              </label>

              <label className="space-y-1">
                <span className="text-muted-foreground font-medium">
                  Row Cap (Max 200)
                </span>
                <select
                  value={rbacLimit}
                  onChange={(e) => setRbacLimit(Number(e.target.value))}
                  aria-label="RBAC audit log row cap"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                >
                  <option value={25}>Latest 25</option>
                  <option value={50}>Latest 50</option>
                  <option value={100}>Latest 100</option>
                  <option value={200}>Latest 200</option>
                </select>
              </label>
            </div>

            <div className="pt-2 border-t border-border/60 flex flex-wrap items-end justify-between gap-3">
              <label className="space-y-1 flex-1 min-w-[240px]">
                <span className="text-muted-foreground font-medium flex items-center gap-1.5">
                  <span>Grant ID Filter</span>
                  <Badge variant="warning" size="sm">
                    Filter Loaded Records Only (TD-SA09-007)
                  </Badge>
                </span>
                <input
                  type="text"
                  value={rbacGrantIdFilter}
                  onChange={(e) => setRbacGrantIdFilter(e.target.value)}
                  placeholder="Optional support grant UUID prefix"
                  aria-label="Filter loaded RBAC audit records by grant ID"
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono text-xs"
                />
              </label>

              <button
                type="button"
                onClick={() => void fetchRbacLogs()}
                disabled={rbacLoading}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-background hover:bg-muted font-semibold cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${rbacLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Refresh
              </button>
            </div>

            {rbacValidationError && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400">
                {rbacValidationError}
              </p>
            )}
          </div>

          <AuditErrorBanner
            error={rbacError}
            requiredPermission={AUDIT_PERMISSIONS.read}
            onRetry={() => void fetchRbacLogs()}
          />

          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-2xs">
            {rbacLoading ? (
              <div className="p-5 space-y-3">
                <LoadingSkeleton className="h-9 w-full" />
                <LoadingSkeleton className="h-9 w-full" />
                <LoadingSkeleton className="h-9 w-full" />
              </div>
            ) : filteredRbacLogs.length === 0 && !rbacError ? (
              <div className="p-8">
                <EmptyState
                  icon={<History className="w-8 h-8 text-muted-foreground" />}
                  title="No RBAC or Support-Access Audit Logs"
                  description="No permission_audit_logs entries match the active filters."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse min-w-[820px]">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border text-left text-muted-foreground">
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Created (UTC)
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Action
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Permission / Scope
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Actor / Target IDs
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Grant / Tenant ID
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Sanitized Reason
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredRbacLogs.map((row) => (
                      <tr key={row.id} className="hover:bg-muted/20">
                        <td className="px-3.5 py-2.5 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                          {formatDate(row.createdAt, true)}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono font-semibold text-foreground whitespace-nowrap">
                          {row.action}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="font-mono text-[11px] text-foreground">
                            {row.permissionKey ?? '—'}
                          </div>
                          {row.scope && (
                            <div className="font-mono text-[10px] text-muted-foreground">
                              {row.scope}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-[10px] text-muted-foreground space-y-0.5">
                          <div title={row.actorUserId ?? undefined}>
                            actor: {shortAuditId(row.actorUserId)}
                          </div>
                          {row.targetUserId && (
                            <div title={row.targetUserId}>
                              user: {shortAuditId(row.targetUserId)}
                            </div>
                          )}
                          {row.targetRoleId && (
                            <div title={row.targetRoleId}>
                              role: {shortAuditId(row.targetRoleId)}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-[10px] text-muted-foreground space-y-0.5">
                          {row.targetSupportGrantId ? (
                            <div title={row.targetSupportGrantId}>
                              grant: {shortAuditId(row.targetSupportGrantId)}
                            </div>
                          ) : (
                            <div>grant: —</div>
                          )}
                          {row.tenantId && (
                            <div title={row.tenantId}>
                              tenant: {shortAuditId(row.tenantId)}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-muted-foreground max-w-[260px] break-words">
                          {row.reason
                            ? redactInlineSensitiveText(
                                sanitizeAuditText(row.reason, 180)
                              )
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="px-4 py-2.5 border-t border-border bg-muted/20 text-[11px] text-muted-foreground">
              Showing {filteredRbacLogs.length} of {rbacLogs.length} loaded{' '}
              <code className="font-mono">permission_audit_logs</code> row(s)
              (backend caps at 200 without pagination or total count). Raw{' '}
              <code className="font-mono">previousState</code>,{' '}
              <code className="font-mono">newState</code>,{' '}
              <code className="font-mono">ipAddress</code>, and{' '}
              <code className="font-mono">userAgent</code> are excluded client-side.
            </div>
          </div>
        </div>
      )}

      {/* ── TAB 3: IMMUTABLE EXPORT RECEIPTS (`platform_audit_exports`) ── */}
      {activeTab === 'exports' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-card border border-border rounded-xl p-4 text-xs">
            <div className="space-y-0.5">
              <h2 className="font-bold text-foreground">
                Immutable Server Export Receipts
              </h2>
              <p className="text-muted-foreground">
                Backed by <code className="font-mono">GET /api/platform/v1/audit/exports</code>{' '}
                (capped at {SERVER_AUDIT_EXPORT_RECEIPTS_LIMIT} recent receipts, no pagination —{' '}
                <code className="font-mono">TD-SA10-005</code>).
              </p>
            </div>
            <button
              type="button"
              onClick={() => void fetchExportReceipts()}
              disabled={receiptsLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-semibold cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${receiptsLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          </div>

          <AuditErrorBanner
            error={receiptsError}
            requiredPermission={AUDIT_PERMISSIONS.read}
            onRetry={() => void fetchExportReceipts()}
          />

          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-2xs">
            {receiptsLoading ? (
              <div className="p-5 space-y-3">
                <LoadingSkeleton className="h-9 w-full" />
                <LoadingSkeleton className="h-9 w-full" />
              </div>
            ) : exportReceipts.length === 0 && !receiptsError ? (
              <div className="p-8">
                <EmptyState
                  icon={<Archive className="w-8 h-8 text-muted-foreground" />}
                  title="No Server Export Receipts"
                  description="No CSV audit exports have been recorded in platform_audit_exports yet."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse min-w-[820px]">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border text-left text-muted-foreground">
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Created (UTC)
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Receipt ID
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Exported By
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Format / Rows
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        Sanitized Filters
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-semibold">
                        SHA-256 Digest
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {exportReceipts.map((rec) => {
                      const exporterLabel = actorLabelMap.get(rec.exportedBy);
                      return (
                        <tr key={rec.id} className="hover:bg-muted/20">
                          <td className="px-3.5 py-2.5 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                            {formatDate(rec.createdAt, true)}
                          </td>
                          <td
                            className="px-3.5 py-2.5 font-mono text-[11px] text-foreground whitespace-nowrap"
                            title={rec.id}
                          >
                            {shortAuditId(rec.id)}
                          </td>
                          <td
                            className="px-3.5 py-2.5 text-[11px] text-foreground whitespace-nowrap"
                            title={rec.exportedBy}
                          >
                            {exporterLabel
                              ? exporterLabel
                              : shortAuditId(rec.exportedBy)}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-[11px] whitespace-nowrap">
                            {rec.format} • {rec.rowCount} row(s)
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-[10px] text-muted-foreground max-w-[240px] break-all">
                            {rec.safeFilters.entries.length === 0
                              ? 'None'
                              : rec.safeFilters.entries
                                  .map((f) => `${f.key}=${f.value}`)
                                  .join(', ')}
                          </td>
                          <td
                            className="px-3.5 py-2.5 font-mono text-[10px] text-muted-foreground break-all max-w-[240px]"
                            title={rec.sha256Digest}
                          >
                            {rec.sha256Digest}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB 4: UNAVAILABLE GOVERNANCE MODULES ── */}
      {activeTab === 'unavailable' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {[
            {
              title: 'Platform-Wide Security Events & Triage',
              desc: 'No central security-events list or triage mutation API exists in the backend. Per-operator security events and login attempts are available inside Operator Detail on /platform-users (GET /users/:userId/security-history, max 50 rows).',
            },
            {
              title: 'Compliance Control Inventory & Remediation',
              desc: 'No backend API exists to store, query, or update SOC 2 / ISO 27001 / GDPR / FERPA compliance control inventories.',
            },
            {
              title: 'Governance Evidence & Verification',
              desc: 'No backend API exists to manage compliance evidence artifacts or verification workflows.',
            },
            {
              title: 'Data Retention Policies & Legal Holds',
              desc: 'No backend API exists to configure statutory retention durations or legal holds in SA-10. Scheduled platform data governance workflows remain separate roadmap scope.',
            },
          ].map((mod) => (
            <div
              key={mod.title}
              className="p-4 rounded-xl border border-dashed border-border bg-card space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-foreground">{mod.title}</h3>
                <Badge variant="neutral" size="sm">
                  Unavailable
                </Badge>
              </div>
              <p className="text-muted-foreground leading-relaxed">{mod.desc}</p>
            </div>
          ))}
        </div>
      )}

      {/* Event Detail Modal (safe projected fields only) */}
      <AuditEventDetailLiveModal
        event={inspectEvent}
        onClose={() => setInspectEvent(null)}
        resolvedActorLabel={
          inspectEvent?.actorId
            ? actorLabelMap.get(inspectEvent.actorId) ?? null
            : null
        }
        resolvedTenantName={
          inspectEvent?.tenantId
            ? orgNameMap.get(inspectEvent.tenantId) ?? null
            : null
        }
      />

      {/* Server-Side CSV Export Confirmation Modal */}
      {isExportModalOpen && serverExportPreview && (
        <Modal
          isOpen={true}
          onClose={closeExportModal}
          title="Server-Side Audit CSV Export"
          size="md"
        >
          <div className="space-y-4 py-1 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={exportSubmitting || exportUiStatus === 'uncertain'}
                onClick={() => {
                  setExportMode('receipt');
                  setExportError(null);
                  setExportConfirmed(false);
                }}
                className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                  exportMode === 'receipt'
                    ? 'border-primary bg-primary/5'
                    : 'border-border bg-card hover:bg-muted/40'
                }`}
              >
                <div className="font-semibold text-foreground">
                  Audited Export Receipt (POST)
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Persists an immutable receipt via{' '}
                  <code className="font-mono">POST /audit/exports</code> with{' '}
                  <code className="font-mono">Idempotency-Key</code> deduplication.
                </p>
              </button>
              <button
                type="button"
                disabled={exportSubmitting || exportUiStatus === 'uncertain'}
                onClick={() => {
                  setExportMode('readonly');
                  setExportError(null);
                  setExportConfirmed(false);
                }}
                className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                  exportMode === 'readonly'
                    ? 'border-primary bg-primary/5'
                    : 'border-border bg-card hover:bg-muted/40'
                }`}
              >
                <div className="font-semibold text-foreground">
                  Read-Only Download (GET)
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Uses deprecated read-only{' '}
                  <code className="font-mono">GET /audit/export</code>. Creates zero
                  receipt or audit records.
                </p>
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <label htmlFor="audit-export-limit" className="font-semibold text-foreground">
                Row Limit (1–{SERVER_AUDIT_EXPORT_MAX_ROWS})
              </label>
              <select
                id="audit-export-limit"
                value={exportLimit}
                disabled={exportSubmitting || exportUiStatus === 'uncertain'}
                onChange={(e) => {
                  setExportLimit(Number(e.target.value));
                  if (exportMode === 'receipt' && exportUiStatus !== 'uncertain') {
                    setExportIdempotencyKey(generateIdempotencyKey('sa-audit-exp'));
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono text-xs disabled:opacity-50"
              >
                {SERVER_AUDIT_EXPORT_LIMIT_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt} rows
                  </option>
                ))}
              </select>
            </div>

            <AlertBanner
              variant={exportMode === 'receipt' ? 'info' : 'warning'}
              title={
                exportMode === 'receipt'
                  ? 'Durable Export Receipt (SA-15 Contract)'
                  : 'Read-Only Download (No Receipt Persisted)'
              }
            >
              <ul className="list-disc pl-4 space-y-1">
                <li>
                  <strong>Filters honored in SQL:</strong> All active server filters
                  including <code className="font-mono">actorType</code> and{' '}
                  <code className="font-mono">outcome</code> are enforced.
                </li>
                <li>
                  <strong>Explicit truncation:</strong> The backend returns exact{' '}
                  <code className="font-mono">exportedCount</code> vs{' '}
                  <code className="font-mono">totalMatched</code> and flags truncation.
                </li>
                {exportMode === 'receipt' ? (
                  <li>
                    <strong>Synchronous receipt creation:</strong> Commits an
                    immutable row in <code className="font-mono">platform_audit_exports</code>{' '}
                    and a <code className="font-mono">platform.audit.exported</code> event
                    (rate-limited; no automatic retries).
                  </li>
                ) : (
                  <li>
                    <strong>Zero DB writes:</strong>{' '}
                    <code className="font-mono">GET /audit/export</code> creates no
                    export receipt and emits a deprecation header.
                  </li>
                )}
              </ul>
            </AlertBanner>

            <div className="p-3 rounded-lg border border-border bg-muted/30 space-y-1.5">
              <div className="font-semibold text-foreground">
                Filters Sent to {exportMode === 'receipt' ? 'POST /audit/exports' : 'GET /audit/export'}
              </div>
              <div className="font-mono text-[11px] text-muted-foreground break-all">
                {Object.entries(serverExportPreview.exportQuery)
                  .map(([k, v]) => `${k}=${v}`)
                  .join(' • ')}
              </div>
              {exportMode === 'receipt' && exportIdempotencyKey && (
                <div className="text-[10px] font-mono text-muted-foreground pt-1 border-t border-border/50 break-all">
                  Idempotency-Key: {exportIdempotencyKey}
                </div>
              )}
              <div className="text-[11px] text-muted-foreground pt-1 border-t border-border/50">
                Server-redacted CSV (allowlist metadata only; raw{' '}
                <code className="font-mono">ipAddress</code> and{' '}
                <code className="font-mono">userAgent</code> omitted by backend).
              </div>
            </div>

            {isClientRefined && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200 text-[11px]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Loaded-page-only client filters are <strong>not</strong> sent to
                  the server export.
                </span>
              </div>
            )}

            {exportUiStatus === 'request_accepted_submitting' && (
              <AlertBanner variant="info" title="Request Submitted — Waiting for Server Confirmation">
                Do not close this dialog or submit a duplicate export. The server has
                not yet confirmed receipt creation.
              </AlertBanner>
            )}

            {exportUiStatus === 'uncertain' && (
              <AlertBanner variant="warning" title="Export Outcome Uncertain — Do Not Assume Completed">
                The network or server interrupted the response before receipt
                confirmation arrived. Inspect existing receipts before retrying, or
                retry using the <strong>same</strong> preserved{' '}
                <code className="font-mono">Idempotency-Key</code> so the backend
                deduplicates any committed export.
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsExportModalOpen(false);
                      setActiveTab('exports');
                      void fetchExportReceipts();
                    }}
                    className="px-2.5 py-1 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted cursor-pointer"
                  >
                    Inspect Existing Receipts
                  </button>
                </div>
              </AlertBanner>
            )}

            <AuditErrorBanner
              error={exportError}
              requiredPermission={AUDIT_PERMISSIONS.export}
            />

            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={exportConfirmed}
                disabled={exportSubmitting}
                onChange={(e) => setExportConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span className="text-foreground">
                {exportMode === 'receipt'
                  ? `I understand this creates an immutable export receipt attributed to my account (limit ${exportLimit} rows; truncated exports are reported explicitly).`
                  : `I understand this read-only download creates no export receipt (limit ${exportLimit} rows).`}
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                disabled={exportSubmitting}
                onClick={closeExportModal}
                className="px-3 py-1.5 rounded-lg border border-border bg-background text-foreground font-semibold hover:bg-muted cursor-pointer disabled:opacity-45"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!exportConfirmed || exportSubmitting}
                onClick={() => void handleExecuteServerExport()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold hover:bg-primary/90 disabled:opacity-45 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                {exportSubmitting
                  ? 'Submitting Export…'
                  : exportUiStatus === 'uncertain'
                    ? 'Retry With Same Idempotency Key'
                    : exportMode === 'receipt'
                      ? 'Create Receipt & Download CSV'
                      : 'Download Read-Only CSV'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
