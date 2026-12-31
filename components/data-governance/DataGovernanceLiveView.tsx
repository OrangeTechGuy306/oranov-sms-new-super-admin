'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ShieldCheck,
  RefreshCw,
  Building2,
  Scale,
  FileText,
  Server,
  AlertTriangle,
  EyeOff,
  History,
  Plus,
  Edit3,
  ExternalLink,
  X,
  ClipboardCheck,
  Lock,
  Info,
  ChevronLeft,
  ChevronRight,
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
import { platformDataGovernanceApi } from '@/lib/api/platformDataGovernanceApi';
import {
  ACTION_ITEM_PRIORITIES,
  ACTION_ITEM_STATUSES,
  COMPLIANCE_REVIEW_STATUSES,
  DATA_GOVERNANCE_PERMISSIONS,
  DATA_PROCESSOR_STATUSES,
  DATA_PROCESSOR_TYPES,
  PRIVACY_FRAMEWORK_TYPES,
  PRIVACY_NON_CERTIFYING_DISCLAIMER,
  PRIVACY_RULE_NATURES,
  classifyOversightPlanDisplay,
  getAllowedPrivacyEscalationNextStatuses,
  isValidUuidString,
  parseCsvTokenList,
  validateJurisdictionConfigJson,
  type ComplianceReviewDto,
  type DataProcessorStatus,
  type DataProcessorType,
  type OversightAcademicsResponseDto,
  type OversightExaminationsResponseDto,
  type OversightStudentsResponseDto,
  type OversightTenantsResponseDto,
  type PlatformProcessorDto,
  type PolicyTemplateDto,
  type PrivacyAuditLogDto,
  type PrivacyEscalationDto,
  type PrivacyFrameworkType,
  type PrivacyIncidentStatus,
  type PrivacyJurisdictionDto,
  type PrivacyPaginationMeta,
  type PrivacyRuleNature,
  type TenantPostureSummaryDto,
} from '@/lib/data-governance/dataGovernanceManagement';

type GovernanceTabId =
  | 'posture'
  | 'jurisdictions'
  | 'templates'
  | 'processors'
  | 'escalations'
  | 'oversight'
  | 'audit';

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

function processorStatusVariant(
  status: DataProcessorStatus
): 'success' | 'warning' | 'error' | 'neutral' {
  switch (status) {
    case 'APPROVED':
      return 'success';
    case 'PENDING_REVIEW':
    case 'RESTRICTED':
      return 'warning';
    case 'SUSPENDED':
    case 'TERMINATED':
      return 'error';
  }
}

function severityVariant(
  severity: string
): 'error' | 'warning' | 'info' | 'neutral' {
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

const UNAVAILABLE_PLATFORM_MODULES = [
  {
    area: 'Platform-Wide Data Inventory & Classification',
    status: 'Tenant-Scoped Only',
    detail:
      'Data classification tables live under tenant /api/v1/privacy/classifications with no platform-wide control-plane endpoint.',
  },
  {
    area: 'Retention Policy Engine & Scheduled Deletion',
    status: 'Tenant-Scoped Only',
    detail:
      'No platform-wide retention-policy execution, archival timer, or automated purge API exists. Configured defaultRetentionDays on frameworks is reference metadata only and does NOT delete records.',
  },
  {
    area: 'Data Deletion & Anonymisation Execution',
    status: 'Tenant-Scoped Only',
    detail:
      'DSAR erasure/anonymisation runs exist solely inside tenant /api/v1/privacy/dsars/* — no platform-wide execution API exists.',
  },
  {
    area: 'Legal Holds (Creation, Release & Enforcement)',
    status: 'Unavailable',
    detail:
      'No platform-wide legal-hold API exists. Legal-hold preservation checks are evaluated only inside tenant erasure workflows.',
  },
  {
    area: 'Data Export & Portability Bundles',
    status: 'Unavailable',
    detail:
      'No platform-wide personal-data export bundle API exists. Only platform audit CSV export (max 200 rows, TD-SA10-001) exists on /audit-logs.',
  },
  {
    area: 'Ad-hoc Support-Grant Tenant Privacy Inspection',
    status: 'Withheld',
    detail:
      'GET /privacy/tenants/:tenantId/support-inspect consumes an active support access grant outside the ticket-linked flow (TD-SA09-002 remains OPEN). Use /support for ticket-scoped workflows.',
  },
] as const;

export function DataGovernanceLiveView() {
  const { can } = usePlatformAuth();
  const canView = can(DATA_GOVERNANCE_PERMISSIONS.view);
  const canManage = can(DATA_GOVERNANCE_PERMISSIONS.manage);
  const canReview = can(DATA_GOVERNANCE_PERMISSIONS.complianceReview);
  const canManageIncidents = can(DATA_GOVERNANCE_PERMISSIONS.incidentsManage);
  const canReadOrgs = can(DATA_GOVERNANCE_PERMISSIONS.organizationsRead);
  const canReadStudentOversight = can(DATA_GOVERNANCE_PERMISSIONS.oversightStudentsRead);
  const canReadAcademicOversight = can(DATA_GOVERNANCE_PERMISSIONS.oversightAcademicsRead);
  const canReadExamOversight = can(DATA_GOVERNANCE_PERMISSIONS.governanceExamsRead);
  const canReadAudit = can(DATA_GOVERNANCE_PERMISSIONS.auditRead);

  const [activeTab, setActiveTab] = useState<GovernanceTabId>('posture');
  const [liveConnected, setLiveConnected] = useState(false);
  const [actionBanner, setActionBanner] = useState<{
    variant: 'info' | 'warning';
    message: string;
  } | null>(null);

  // Posture state
  const [postureItems, setPostureItems] = useState<TenantPostureSummaryDto[]>([]);
  const [postureMeta, setPostureMeta] = useState<PrivacyPaginationMeta | null>(null);
  const [posturePage, setPosturePage] = useState(1);
  const [postureLoading, setPostureLoading] = useState(false);
  const [postureError, setPostureError] = useState<SanitizedAuditError | null>(null);
  const postureAbortRef = useRef<AbortController | null>(null);
  const postureSeqRef = useRef(0);

  // Jurisdictions state
  const [jurisdictions, setJurisdictions] = useState<PrivacyJurisdictionDto[]>([]);
  const [jurLoading, setJurLoading] = useState(false);
  const [jurError, setJurError] = useState<SanitizedAuditError | null>(null);
  const [jurModalOpen, setJurModalOpen] = useState(false);
  const [editingJur, setEditingJur] = useState<PrivacyJurisdictionDto | null>(null);

  // Policy templates state
  const [templates, setTemplates] = useState<PolicyTemplateDto[]>([]);
  const [tplLoading, setTplLoading] = useState(false);
  const [tplError, setTplError] = useState<SanitizedAuditError | null>(null);
  const [tplModalOpen, setTplModalOpen] = useState(false);
  const [inspectTpl, setInspectTpl] = useState<PolicyTemplateDto | null>(null);

  // Processors state
  const [processors, setProcessors] = useState<PlatformProcessorDto[]>([]);
  const [procLoading, setProcLoading] = useState(false);
  const [procError, setProcError] = useState<SanitizedAuditError | null>(null);
  const [procModalOpen, setProcModalOpen] = useState(false);
  const [editingProc, setEditingProc] = useState<PlatformProcessorDto | null>(null);

  // Compliance review drawer/modal state
  const [reviewTenant, setReviewTenant] = useState<TenantPostureSummaryDto | null>(null);
  const [reviews, setReviews] = useState<ComplianceReviewDto[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [reviewsError, setReviewsError] = useState<SanitizedAuditError | null>(null);

  // Escalations state (lazy-loaded on tab open due to TD-SA12-001 GET sync side effect)
  const [escalations, setEscalations] = useState<PrivacyEscalationDto[]>([]);
  const [escMeta, setEscMeta] = useState<PrivacyPaginationMeta | null>(null);
  const [escPage, setEscPage] = useState(1);
  const [escLoadedOnce, setEscLoadedOnce] = useState(false);
  const [escLoading, setEscLoading] = useState(false);
  const [escError, setEscError] = useState<SanitizedAuditError | null>(null);
  const [editingEsc, setEditingEsc] = useState<PrivacyEscalationDto | null>(null);

  // Privacy audit logs state
  const [auditItems, setAuditItems] = useState<PrivacyAuditLogDto[]>([]);
  const [auditMeta, setAuditMeta] = useState<PrivacyPaginationMeta | null>(null);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTenantFilter, setAuditTenantFilter] = useState('');
  const [auditFilterError, setAuditFilterError] = useState<string | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<SanitizedAuditError | null>(null);

  // Zero-PII oversight state (lazy-loaded on tab open)
  const [oversightLoadedOnce, setOversightLoadedOnce] = useState(false);
  const [oversightLoading, setOversightLoading] = useState(false);
  const [oversightError, setOversightError] = useState<SanitizedAuditError | null>(null);
  const [ovTenants, setOvTenants] = useState<OversightTenantsResponseDto | null>(null);
  const [ovStudents, setOvStudents] = useState<OversightStudentsResponseDto | null>(null);
  const [ovAcademics, setOvAcademics] = useState<OversightAcademicsResponseDto | null>(null);
  const [ovExams, setOvExams] = useState<OversightExaminationsResponseDto | null>(null);

  const loadPosture = useCallback(async (page: number) => {
    postureAbortRef.current?.abort();
    const controller = new AbortController();
    postureAbortRef.current = controller;
    const seq = ++postureSeqRef.current;
    setPostureLoading(true);
    setPostureError(null);
    try {
      const res = await platformDataGovernanceApi.listTenantPostureSummaries(
        { page, limit: 20 },
        { signal: controller.signal }
      );
      if (seq !== postureSeqRef.current) return;
      setPostureItems(res.items);
      setPostureMeta(res.meta);
      setLiveConnected(true);
    } catch (err) {
      if (isAbortError(err) || seq !== postureSeqRef.current) return;
      setPostureError(
        toError(err, 'Posture Load Failed', 'Unable to load Zero-PII tenant compliance posture.')
      );
    } finally {
      if (seq === postureSeqRef.current) {
        setPostureLoading(false);
      }
    }
  }, []);

  const loadJurisdictions = useCallback(async () => {
    setJurLoading(true);
    setJurError(null);
    try {
      const res = await platformDataGovernanceApi.listJurisdictions();
      setJurisdictions(res.data);
      setLiveConnected(true);
    } catch (err) {
      if (isAbortError(err)) return;
      setJurError(
        toError(err, 'Jurisdictions Load Failed', 'Unable to load privacy frameworks.')
      );
    } finally {
      setJurLoading(false);
    }
  }, []);

  const loadTemplates = useCallback(async () => {
    setTplLoading(true);
    setTplError(null);
    try {
      const res = await platformDataGovernanceApi.listPolicyTemplates();
      setTemplates(res.data);
      setLiveConnected(true);
    } catch (err) {
      if (isAbortError(err)) return;
      setTplError(
        toError(err, 'Policy Templates Load Failed', 'Unable to load policy templates.')
      );
    } finally {
      setTplLoading(false);
    }
  }, []);

  const loadProcessors = useCallback(async () => {
    setProcLoading(true);
    setProcError(null);
    try {
      const res = await platformDataGovernanceApi.listProcessors();
      setProcessors(res.data);
      setLiveConnected(true);
    } catch (err) {
      if (isAbortError(err)) return;
      setProcError(
        toError(err, 'Processors Load Failed', 'Unable to load platform data processors.')
      );
    } finally {
      setProcLoading(false);
    }
  }, []);

  const loadEscalations = useCallback(async (page: number) => {
    setEscLoading(true);
    setEscError(null);
    try {
      const res = await platformDataGovernanceApi.listEscalations({ page, limit: 20 });
      setEscalations(res.items);
      setEscMeta(res.meta);
      setEscLoadedOnce(true);
      setLiveConnected(true);
    } catch (err) {
      if (isAbortError(err)) return;
      setEscError(
        toError(err, 'Escalations Load Failed', 'Unable to load privacy escalations.')
      );
    } finally {
      setEscLoading(false);
    }
  }, []);

  const loadAuditLogs = useCallback(async (page: number, tenantId: string) => {
    const clean = tenantId.trim();
    if (clean && !isValidUuidString(clean)) {
      setAuditFilterError('Target tenant ID must be a valid UUID.');
      return;
    }
    setAuditFilterError(null);
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await platformDataGovernanceApi.listPrivacyAuditLogs({
        page,
        limit: 20,
        targetTenantId: clean || undefined,
      });
      setAuditItems(res.items);
      setAuditMeta(res.meta);
      setLiveConnected(true);
    } catch (err) {
      if (isAbortError(err)) return;
      setAuditError(
        toError(err, 'Privacy Audit Load Failed', 'Unable to load privacy audit logs.')
      );
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const loadOversight = useCallback(async () => {
    setOversightLoading(true);
    setOversightError(null);
    const errors: unknown[] = [];
    const tasks: Array<Promise<void>> = [];
    if (canReadOrgs) {
      tasks.push(
        platformDataGovernanceApi
          .getOversightTenants({ page: 1, limit: 50 })
          .then((r) => setOvTenants(r.data))
          .catch((e) => {
            errors.push(e);
          })
      );
    }
    if (canReadStudentOversight) {
      tasks.push(
        platformDataGovernanceApi
          .getOversightStudents({ page: 1, limit: 50 })
          .then((r) => setOvStudents(r.data))
          .catch((e) => {
            errors.push(e);
          })
      );
    }
    if (canReadAcademicOversight) {
      tasks.push(
        platformDataGovernanceApi
          .getOversightAcademics({ page: 1, limit: 50 })
          .then((r) => setOvAcademics(r.data))
          .catch((e) => {
            errors.push(e);
          })
      );
    }
    if (canReadExamOversight) {
      tasks.push(
        platformDataGovernanceApi
          .getOversightExaminations({ page: 1, limit: 50 })
          .then((r) => setOvExams(r.data))
          .catch((e) => {
            errors.push(e);
          })
      );
    }
    await Promise.all(tasks);
    setOversightLoadedOnce(true);
    if (errors.length > 0) {
      setOversightError(
        toError(
          errors[0],
          'Partial Oversight Error',
          'One or more Zero-PII oversight aggregate endpoints failed.'
        )
      );
    }
    setOversightLoading(false);
  }, [canReadAcademicOversight, canReadExamOversight, canReadOrgs, canReadStudentOversight]);

  const loadTenantReviews = useCallback(async (tenantId: string) => {
    setReviewsLoading(true);
    setReviewsError(null);
    try {
      const res = await platformDataGovernanceApi.listComplianceReviews(tenantId);
      setReviews(res.data);
    } catch (err) {
      setReviewsError(
        toError(err, 'Reviews Load Failed', 'Unable to load tenant compliance reviews.')
      );
    } finally {
      setReviewsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!canView) return;
    let active = true;
    queueMicrotask(() => {
      if (active) void loadPosture(posturePage);
    });
    return () => {
      active = false;
      postureAbortRef.current?.abort();
    };
  }, [canView, loadPosture, posturePage]);

  useEffect(() => {
    if (!canView) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      void loadJurisdictions();
      void loadTemplates();
      void loadProcessors();
    });
    return () => {
      active = false;
    };
  }, [canView, loadJurisdictions, loadProcessors, loadTemplates]);

  useEffect(() => {
    if (!canView || activeTab !== 'audit') return;
    let active = true;
    queueMicrotask(() => {
      if (active) void loadAuditLogs(auditPage, auditTenantFilter);
    });
    return () => {
      active = false;
    };
  }, [activeTab, auditPage, auditTenantFilter, canView, loadAuditLogs]);

  useEffect(() => {
    if (!canView || activeTab !== 'oversight' || oversightLoadedOnce) return;
    let active = true;
    queueMicrotask(() => {
      if (active) void loadOversight();
    });
    return () => {
      active = false;
    };
  }, [activeTab, canView, loadOversight, oversightLoadedOnce]);

  if (!canView) {
    return (
      <div className="space-y-6 max-w-5xl mx-auto">
        <PageHeader
          title="Data Governance & Privacy"
          description="Platform-plane privacy frameworks, Zero-PII compliance posture, processors, and escalations."
        />
        <AlertBanner variant="error" title="Permission Denied">
          Access to platform data governance requires the canonical permission{' '}
          <code className="font-mono font-semibold">{DATA_GOVERNANCE_PERMISSIONS.view}</code>.
          No privileged data has been requested.
        </AlertBanner>
      </div>
    );
  }

  const tabs: TabItem[] = [
    {
      id: 'posture',
      label: 'Overview & Posture',
      icon: <Building2 className="w-3.5 h-3.5" />,
      count: postureMeta ? postureMeta.total : undefined,
    },
    {
      id: 'jurisdictions',
      label: 'Frameworks & Jurisdictions',
      icon: <Scale className="w-3.5 h-3.5" />,
      count: jurisdictions.length || undefined,
    },
    {
      id: 'templates',
      label: 'Policy Templates',
      icon: <FileText className="w-3.5 h-3.5" />,
      count: templates.length || undefined,
    },
    {
      id: 'processors',
      label: 'Data Processors',
      icon: <Server className="w-3.5 h-3.5" />,
      count: processors.length || undefined,
    },
    {
      id: 'escalations',
      label: 'Privacy Escalations',
      icon: <AlertTriangle className="w-3.5 h-3.5" />,
      count: escMeta ? escMeta.total : undefined,
    },
    {
      id: 'oversight',
      label: 'Zero-PII Oversight',
      icon: <EyeOff className="w-3.5 h-3.5" />,
    },
    {
      id: 'audit',
      label: 'Privacy Audit & Unavailable',
      icon: <History className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <PageHeader
        title="Data Governance & Privacy"
        description="Platform-plane privacy frameworks, shared sub-processors, Zero-PII tenant compliance posture, escalations, and governance audit trail."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {liveConnected ? (
              <Badge variant="success" dot>
                Live Backend Connected
              </Badge>
            ) : (
              <Badge variant="neutral" dot>
                Awaiting Live Response
              </Badge>
            )}
            {canReadAudit && (
              <Link
                href={buildAuditLogsHref({ resourceType: 'platform_privacy_jurisdiction' })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold text-foreground hover:bg-muted transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 text-primary" />
                Central Audit Logs
              </Link>
            )}
          </div>
        }
      />

      <AlertBanner variant="notice" title="Non-Certifying Governance & Zero-PII Boundary">
        <div className="space-y-1 text-xs">
          <p>{PRIVACY_NON_CERTIFYING_DISCLAIMER}</p>
          <p className="opacity-90">
            Platform oversight views expose institutional aggregates and metadata only — zero student,
            guardian, or staff personal data is queried or rendered.
          </p>
        </div>
      </AlertBanner>

      {actionBanner && (
        <AlertBanner
          variant={actionBanner.variant}
          dismissible
          title={actionBanner.variant === 'info' ? 'Action Confirmed' : 'Notice'}
        >
          {actionBanner.message}
        </AlertBanner>
      )}

      <Tabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={(next) => setActiveTab(next as GovernanceTabId)}
      />

      {/* TAB 1: OVERVIEW & ZERO-PII POSTURE */}
      {activeTab === 'posture' && (
        <div className="space-y-4">
          <AuditErrorBanner
            error={postureError}
            onRetry={() => void loadPosture(posturePage)}
            requiredPermission={DATA_GOVERNANCE_PERMISSIONS.view}
          />

          <AlertBanner variant="warning" title="Known Backend Defaults & Read Behavior">
            <ul className="list-disc pl-4 space-y-0.5 text-xs">
              <li>
                <strong>Default jurisdiction fallback (TD-SA12-003):</strong> Tenants without a
                configured <code className="font-mono">privacy_settings</code> row are returned as{' '}
                <code className="font-mono">NDPA_NG</code> by the backend rather than{' '}
                <code className="font-mono">UNCONFIGURED</code>.
              </li>
              <li>
                <strong>Audit write on read (TD-SA12-001):</strong> Loading posture records emits a{' '}
                <code className="font-mono">privacy.platform.posture_viewed</code> audit entry.
              </li>
            </ul>
          </AlertBanner>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <SummaryCard
              label="Organizations (Total)"
              value={postureMeta ? String(postureMeta.total) : '—'}
              sourceTag="Stored Count"
            />
            <SummaryCard
              label="Loaded Page Open DSARs"
              value={postureLoading ? '…' : String(postureItems.reduce((a, b) => a + b.openDsarCount, 0))}
              sourceTag="Loaded Page Only"
            />
            <SummaryCard
              label="Loaded Page Overdue DSARs"
              value={postureLoading ? '…' : String(postureItems.reduce((a, b) => a + b.overdueDsarCount, 0))}
              sourceTag="Loaded Page Only"
            />
            <SummaryCard
              label="Loaded Page Open Incidents"
              value={postureLoading ? '…' : String(postureItems.reduce((a, b) => a + b.openIncidentsCount, 0))}
              sourceTag="Loaded Page Only"
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              {postureMeta
                ? `Page ${postureMeta.page} of ${Math.max(1, postureMeta.totalPages)} • Showing ${postureItems.length} of ${postureMeta.total} organizations (Zero-PII)`
                : 'No posture data loaded.'}
            </p>
            <button
              type="button"
              onClick={() => void loadPosture(posturePage)}
              disabled={postureLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${postureLoading ? 'animate-spin' : ''}`} />
              Refresh Posture
            </button>
          </div>

          <div className="rounded-xl border border-border bg-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Organization</th>
                  <th className="py-2.5 px-3 font-semibold">Jurisdiction / Framework*</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Published Policies</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Open / Overdue DSARs</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Open Incidents</th>
                  <th className="py-2.5 px-3 font-semibold">Latest Review</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {postureLoading && postureItems.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-muted-foreground">
                      Loading Zero-PII tenant compliance posture...
                    </td>
                  </tr>
                )}
                {!postureLoading && postureItems.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-muted-foreground">
                      No tenant organizations found in backend posture summary.
                    </td>
                  </tr>
                )}
                {postureItems.map((row) => (
                  <tr key={row.tenantId} className="hover:bg-muted/30">
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-foreground">{row.organizationName}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {row.tenantId.slice(0, 8)}…
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <Badge variant="neutral" size="sm">
                        {row.primaryJurisdictionCode}
                      </Badge>
                      <span className="ml-1.5 text-[11px] text-muted-foreground">
                        {row.activeFrameworkType}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      {row.publishedPoliciesCount}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      {row.openDsarCount} /{' '}
                      <span className={row.overdueDsarCount > 0 ? 'text-rose-600 font-semibold' : ''}>
                        {row.overdueDsarCount}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">{row.openIncidentsCount}</td>
                    <td className="py-2.5 px-3">
                      {row.latestComplianceReviewScore !== null ? (
                        <div>
                          <span className="font-semibold">{row.latestComplianceReviewScore}%</span>
                          <div className="text-[11px] text-muted-foreground">
                            {row.latestComplianceReviewedAt
                              ? formatDate(row.latestComplianceReviewedAt, false)
                              : '—'}
                          </div>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">Not reviewed</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setReviewTenant(row);
                          void loadTenantReviews(row.tenantId);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border bg-card hover:bg-muted font-semibold cursor-pointer"
                      >
                        <ClipboardCheck className="w-3 h-3" />
                        Reviews
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {postureMeta && (
            <PaginationFooter
              meta={postureMeta}
              loading={postureLoading}
              onPrev={() => setPosturePage((p) => Math.max(1, p - 1))}
              onNext={() => setPosturePage((p) => p + 1)}
            />
          )}
        </div>
      )}

      {/* TAB 2: FRAMEWORKS & JURISDICTIONS */}
      {activeTab === 'jurisdictions' && (
        <div className="space-y-4">
          <AuditErrorBanner
            error={jurError}
            onRetry={() => void loadJurisdictions()}
            requiredPermission={DATA_GOVERNANCE_PERMISSIONS.view}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Loaded {jurisdictions.length} framework record(s) (unpaginated endpoint).{' '}
              <span className="font-medium">
                Reference parameters only — not proof of automated deletion or legal compliance.
              </span>
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadJurisdictions()}
                disabled={jurLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${jurLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingJur(null);
                    setJurModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add / Upsert Framework
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Code / Name</th>
                  <th className="py-2.5 px-3 font-semibold">Framework / Region</th>
                  <th className="py-2.5 px-3 font-semibold">SLAs (DSAR / Breach)</th>
                  <th className="py-2.5 px-3 font-semibold">Minor Age / Ref Retention</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  {canManage && <th className="py-2.5 px-3 font-semibold text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {!jurLoading && jurisdictions.length === 0 && (
                  <tr>
                    <td colSpan={canManage ? 6 : 5} className="py-8 text-center text-muted-foreground">
                      No platform privacy jurisdictions configured in backend.
                    </td>
                  </tr>
                )}
                {jurisdictions.map((j) => (
                  <tr key={j.id} className="hover:bg-muted/30">
                    <td className="py-2.5 px-3">
                      <div className="font-mono font-semibold text-foreground">{j.code}</div>
                      <div className="text-muted-foreground">{j.name}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium">{j.frameworkType}</div>
                      <div className="text-[11px] text-muted-foreground">{j.regionLabel}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono">
                      {j.dsarResponseDays}d / {j.breachNotificationHours}h
                    </td>
                    <td className="py-2.5 px-3 font-mono">
                      Age {j.minorConsentAgeThreshold} / {j.defaultRetentionDays}d*
                    </td>
                    <td className="py-2.5 px-3">
                      <Badge variant={j.isActive ? 'info' : 'neutral'} size="sm">
                        {j.isActive ? 'Configured' : 'Inactive'}
                      </Badge>
                    </td>
                    {canManage && (
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingJur(j);
                            setJurModalOpen(true);
                          }}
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
          <p className="text-[11px] text-muted-foreground">
            * <code className="font-mono">defaultRetentionDays</code> is reference metadata only; it does not schedule deletion or anonymisation. Upserts overwrite matching codes without <code className="font-mono">If-Match</code> concurrency control (<code className="font-mono">TD-SA12-004</code>).
          </p>
        </div>
      )}

      {/* TAB 3: POLICY TEMPLATES */}
      {activeTab === 'templates' && (
        <div className="space-y-4">
          <AuditErrorBanner
            error={tplError}
            onRetry={() => void loadTemplates()}
            requiredPermission={DATA_GOVERNANCE_PERMISSIONS.view}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Loaded {templates.length} policy template version(s) (unpaginated; rendered strictly as escaped plain text).
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadTemplates()}
                disabled={tplLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${tplLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              {canManage && (
                <button
                  type="button"
                  onClick={() => setTplModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Template Version
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Code / Version</th>
                  <th className="py-2.5 px-3 font-semibold">Title</th>
                  <th className="py-2.5 px-3 font-semibold">Jurisdiction</th>
                  <th className="py-2.5 px-3 font-semibold">Nature</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {!tplLoading && templates.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-muted-foreground">
                      No platform privacy policy templates exist yet.
                    </td>
                  </tr>
                )}
                {templates.map((t) => (
                  <tr key={t.id} className="hover:bg-muted/30">
                    <td className="py-2.5 px-3 font-mono font-semibold">
                      {t.code} <span className="text-muted-foreground">v{t.versionNumber}</span>
                    </td>
                    <td className="py-2.5 px-3">{t.title}</td>
                    <td className="py-2.5 px-3 font-mono">{t.jurisdictionCode}</td>
                    <td className="py-2.5 px-3">{t.ruleNature}</td>
                    <td className="py-2.5 px-3">
                      <Badge variant={t.isActive ? 'info' : 'neutral'} size="sm">
                        {t.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => setInspectTpl(t)}
                        className="px-2.5 py-1 rounded-md border border-border bg-card hover:bg-muted font-semibold cursor-pointer"
                      >
                        View Text
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: SHARED DATA PROCESSORS */}
      {activeTab === 'processors' && (
        <div className="space-y-4">
          <AuditErrorBanner
            error={procError}
            onRetry={() => void loadProcessors()}
            requiredPermission={DATA_GOVERNANCE_PERMISSIONS.view}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Loaded {processors.length} shared sub-processor record(s) (unpaginated; metadata registry only, does not prove external DPA verification).
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadProcessors()}
                disabled={procLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${procLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingProc(null);
                    setProcModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add / Upsert Processor
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Code / Name</th>
                  <th className="py-2.5 px-3 font-semibold">Type</th>
                  <th className="py-2.5 px-3 font-semibold">Location</th>
                  <th className="py-2.5 px-3 font-semibold">DPA Reference</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  {canManage && <th className="py-2.5 px-3 font-semibold text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {!procLoading && processors.length === 0 && (
                  <tr>
                    <td colSpan={canManage ? 6 : 5} className="py-8 text-center text-muted-foreground">
                      No platform sub-processors registered.
                    </td>
                  </tr>
                )}
                {processors.map((p) => (
                  <tr key={p.id} className="hover:bg-muted/30">
                    <td className="py-2.5 px-3">
                      <div className="font-mono font-semibold text-foreground">{p.code}</div>
                      <div className="text-muted-foreground">{p.name}</div>
                    </td>
                    <td className="py-2.5 px-3">{p.processorType}</td>
                    <td className="py-2.5 px-3">
                      {p.processingLocation}
                      {p.countryCode ? ` (${p.countryCode})` : ''}
                    </td>
                    <td className="py-2.5 px-3 font-mono">{p.dpaReference || '—'}</td>
                    <td className="py-2.5 px-3">
                      <Badge variant={processorStatusVariant(p.status)} size="sm">
                        {p.status}
                      </Badge>
                    </td>
                    {canManage && (
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingProc(p);
                            setProcModalOpen(true);
                          }}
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

      {/* TAB 5: PRIVACY ESCALATIONS (LAZY LOAD — TD-SA12-001) */}
      {activeTab === 'escalations' && (
        <div className="space-y-4">
          <AlertBanner variant="warning" title="GET Write Side Effect & Field Limitation">
            <ul className="list-disc pl-4 space-y-0.5 text-xs">
              <li>
                <strong>TD-SA12-001:</strong> Calling{' '}
                <code className="font-mono">GET /privacy/escalations</code> executes{' '}
                <code className="font-mono">syncEscalationsFromTenantIncidentsTx()</code> and may
                insert up to 100 rows on read. This tab never auto-loads or auto-polls.
              </li>
              <li>
                <strong>TD-SA12-002:</strong> Backend silently drops{' '}
                <code className="font-mono">containmentActions</code> on update, so that field is
                withheld from the update dialog.
              </li>
            </ul>
          </AlertBanner>

          <AuditErrorBanner
            error={escError}
            onRetry={() => void loadEscalations(escPage)}
            requiredPermission={DATA_GOVERNANCE_PERMISSIONS.view}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {escMeta
                ? `Page ${escMeta.page} of ${Math.max(1, escMeta.totalPages)} • ${escMeta.total} escalation record(s)`
                : 'Click "Load / Sync Escalations" to fetch escalated privacy incidents.'}
            </p>
            <button
              type="button"
              onClick={() => void loadEscalations(escPage)}
              disabled={escLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${escLoading ? 'animate-spin' : ''}`} />
              {escLoadedOnce ? 'Refresh Escalations' : 'Load / Sync Escalations'}
            </button>
          </div>

          {escLoadedOnce && (
            <>
              <div className="rounded-xl border border-border bg-card overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-muted/50 border-b border-border text-muted-foreground">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Escalation # / Title</th>
                      <th className="py-2.5 px-3 font-semibold">Severity</th>
                      <th className="py-2.5 px-3 font-semibold">Status</th>
                      <th className="py-2.5 px-3 font-semibold">Categories (Zero-PII)</th>
                      <th className="py-2.5 px-3 font-semibold">Escalated</th>
                      {canManageIncidents && (
                        <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {escalations.length === 0 && (
                      <tr>
                        <td
                          colSpan={canManageIncidents ? 6 : 5}
                          className="py-8 text-center text-muted-foreground"
                        >
                          No escalated privacy incidents recorded.
                        </td>
                      </tr>
                    )}
                    {escalations.map((e) => (
                      <tr key={e.id} className="hover:bg-muted/30">
                        <td className="py-2.5 px-3">
                          <div className="font-mono font-semibold text-foreground">
                            {e.escalationNumber}
                          </div>
                          <div className="text-muted-foreground">{e.title}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <Badge variant={severityVariant(e.severity)} size="sm">
                            {e.severity}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-3 font-mono">{e.status}</td>
                        <td className="py-2.5 px-3">
                          {e.affectedCategoriesSummary.length > 0
                            ? e.affectedCategoriesSummary.join(', ')
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {formatDate(e.escalatedAt, true)}
                        </td>
                        {canManageIncidents && (
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => setEditingEsc(e)}
                              className="px-2.5 py-1 rounded-md border border-border bg-card hover:bg-muted font-semibold cursor-pointer"
                            >
                              Update
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {escMeta && (
                <PaginationFooter
                  meta={escMeta}
                  loading={escLoading}
                  onPrev={() => {
                    const next = Math.max(1, escPage - 1);
                    setEscPage(next);
                    void loadEscalations(next);
                  }}
                  onNext={() => {
                    const next = escPage + 1;
                    setEscPage(next);
                    void loadEscalations(next);
                  }}
                />
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 6: ZERO-PII CROSS-TENANT OVERSIGHT */}
      {activeTab === 'oversight' && (
        <div className="space-y-4">
          <AlertBanner variant="warning" title="Snapshot Freshness & Legacy Gap Disclosure">
            <ul className="list-disc pl-4 space-y-0.5 text-xs">
              <li>
                <strong>TD-SA12-008:</strong> Backend{' '}
                <code className="font-mono">refreshTenantUsageSnapshot()</code> has zero scheduled
                callers — snapshot counts default to <code className="font-mono">0</code> unless
                populated externally.
              </li>
              <li>
                <strong>SA-GAP-005 / SA14-CONTRACT-001 (Open Backend Bug):</strong> Backend{' '}
                <code className="font-mono">mapOversightResponseWithCompat()</code> checks
                mismatched field names and still emits{' '}
                <code className="font-mono">isReporting: false</code>. Reporting classification is
                derived on the client from canonical count fields only.
              </li>
              <li>
                <strong>SA-GAP-006 (Open Backend Bug):</strong> <code className="font-mono">/oversight/tenants</code>{' '}
                still falls back to <code className="font-mono">plan_starter</code> when an organization
                has no subscription profile. Null/missing plan values are displayed as{' '}
                <em>Unavailable / Not assigned</em> — never defaulted to starter on the client.
              </li>
            </ul>
          </AlertBanner>

          <AuditErrorBanner error={oversightError} onRetry={() => void loadOversight()} />

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void loadOversight()}
              disabled={oversightLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${oversightLoading ? 'animate-spin' : ''}`} />
              Refresh Aggregates
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <SummaryCard
              label="Students (Aggregate)"
              value={
                !canReadStudentOversight
                  ? 'No Perm'
                  : ovStudents && typeof ovStudents.totals.totalStudents === 'number'
                    ? String(ovStudents.totals.totalStudents)
                    : 'Unavailable'
              }
              sourceTag="Snapshot (Unscheduled)"
            />
            <SummaryCard
              label="Admissions (Aggregate)"
              value={
                !canReadStudentOversight
                  ? 'No Perm'
                  : ovStudents && typeof ovStudents.totals.totalAdmissions === 'number'
                    ? String(ovStudents.totals.totalAdmissions)
                    : 'Unavailable'
              }
              sourceTag="Snapshot (Unscheduled)"
            />
            <SummaryCard
              label="Academic Sessions / Classes"
              value={
                !canReadAcademicOversight
                  ? 'No Perm'
                  : ovAcademics &&
                      typeof ovAcademics.totals.totalSessions === 'number' &&
                      typeof ovAcademics.totals.totalClasses === 'number'
                    ? `${ovAcademics.totals.totalSessions} / ${ovAcademics.totals.totalClasses}`
                    : 'Unavailable'
              }
              sourceTag="Snapshot (Unscheduled)"
            />
            <SummaryCard
              label="Assessments (Aggregate)"
              value={
                !canReadExamOversight
                  ? 'No Perm'
                  : ovExams && typeof ovExams.totals.totalAssessments === 'number'
                    ? String(ovExams.totals.totalAssessments)
                    : 'Unavailable'
              }
              sourceTag="Snapshot (Unscheduled)"
            />
          </div>

          {canReadOrgs && ovTenants && (
            <div className="rounded-xl border border-border bg-card overflow-x-auto">
              <div className="px-3 py-2 border-b border-border bg-muted/30 flex items-center justify-between text-xs">
                <span className="font-semibold">
                  Tenant Oversight Summary (first {ovTenants.items.length} loaded, limit 50)
                </span>
                <Badge variant="neutral" size="sm">
                  zeroPii: true
                </Badge>
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-muted/50 border-b border-border text-muted-foreground">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Organization</th>
                    <th className="py-2.5 px-3 font-semibold">Lifecycle</th>
                    <th className="py-2.5 px-3 font-semibold">Type</th>
                    <th className="py-2.5 px-3 font-semibold">Plan ID (see SA-GAP-006)</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Campuses</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {ovTenants.items.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-muted-foreground">
                        No organizations returned.
                      </td>
                    </tr>
                  )}
                  {ovTenants.items.map((t) => {
                    const planDisplay = classifyOversightPlanDisplay(t.planId);
                    return (
                      <tr key={t.tenantId}>
                        <td className="py-2 px-3 font-semibold">{t.name}</td>
                        <td className="py-2 px-3">{t.lifecycleStatus}</td>
                        <td className="py-2 px-3">{t.institutionType || '—'}</td>
                        <td className="py-2 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={
                                planDisplay.isMissing
                                  ? 'text-muted-foreground italic'
                                  : 'font-mono'
                              }
                            >
                              {planDisplay.displayLabel}
                            </span>
                            {planDisplay.isPotentialBackendFallback && (
                              <Badge variant="warning" size="sm">
                                Verify (SA-GAP-006)
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right font-mono">{t.campusCount}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-[11px] text-muted-foreground">
            Note: Standalone routes <code className="font-mono">/student-oversight</code>,{' '}
            <code className="font-mono">/academic-oversight</code>, and{' '}
            <code className="font-mono">/examination-governance</code> still track legacy{' '}
            <code className="font-mono">SA-GAP-003</code> outside SA-12 scope.
          </p>
        </div>
      )}

      {/* TAB 7: PRIVACY AUDIT & UNAVAILABLE CAPABILITIES */}
      {activeTab === 'audit' && (
        <div className="space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Platform Privacy Audit Trail
                </h3>
                <p className="text-xs text-muted-foreground">
                  Backed by <code className="font-mono">platform_privacy_audit_logs</code> (separate
                  from <code className="font-mono">audit_events</code> and{' '}
                  <code className="font-mono">permission_audit_logs</code> —{' '}
                  <code className="font-mono">TD-SA10-005</code>). Client-redacted metadata only (
                  <code className="font-mono">TD-SA10-004</code> remains open server-side).
                </p>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setAuditPage(1);
                  void loadAuditLogs(1, auditTenantFilter);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={auditTenantFilter}
                  onChange={(e) => setAuditTenantFilter(e.target.value)}
                  placeholder="Filter tenant UUID..."
                  aria-label="Filter privacy audit logs by tenant UUID"
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs font-mono w-56"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted cursor-pointer"
                >
                  Apply
                </button>
              </form>
            </div>

            {auditFilterError && (
              <p className="text-xs text-rose-600 font-medium">{auditFilterError}</p>
            )}

            <AuditErrorBanner
              error={auditError}
              onRetry={() => void loadAuditLogs(auditPage, auditTenantFilter)}
              requiredPermission={DATA_GOVERNANCE_PERMISSIONS.view}
            />

            <div className="rounded-xl border border-border bg-card overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-muted/50 border-b border-border text-muted-foreground">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Timestamp</th>
                    <th className="py-2.5 px-3 font-semibold">Action / Resource</th>
                    <th className="py-2.5 px-3 font-semibold">Actor</th>
                    <th className="py-2.5 px-3 font-semibold">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {auditLoading && auditItems.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-muted-foreground">
                        Loading privacy audit events...
                      </td>
                    </tr>
                  )}
                  {!auditLoading && auditItems.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-muted-foreground">
                        No privacy audit events matched.
                      </td>
                    </tr>
                  )}
                  {auditItems.map((log) => (
                    <tr key={log.id} className="hover:bg-muted/30">
                      <td className="py-2 px-3 whitespace-nowrap font-mono">
                        {formatDate(log.createdAt, true)}
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-mono font-semibold">{log.action}</div>
                        <div className="text-[11px] text-muted-foreground">{log.resourceType}</div>
                      </td>
                      <td className="py-2 px-3 font-mono">{log.actorShort}</td>
                      <td className="py-2 px-3">{log.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {auditMeta && (
              <PaginationFooter
                meta={auditMeta}
                loading={auditLoading}
                onPrev={() => setAuditPage((p) => Math.max(1, p - 1))}
                onNext={() => setAuditPage((p) => p + 1)}
              />
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-600" />
              <h3 className="text-sm font-semibold">
                Unsupported & Withheld Platform Governance Capabilities
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {UNAVAILABLE_PLATFORM_MODULES.map((item) => (
                <div
                  key={item.area}
                  className="rounded-lg border border-border/80 bg-muted/20 p-3 space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{item.area}</span>
                    <Badge variant="warning" size="sm">
                      {item.status}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground leading-relaxed">{item.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODALS */}
      {jurModalOpen && (
        <JurisdictionUpsertModal
          initial={editingJur}
          onClose={() => {
            setJurModalOpen(false);
            setEditingJur(null);
          }}
          onSaved={async (savedCode) => {
            setJurModalOpen(false);
            setEditingJur(null);
            setActionBanner({
              variant: 'info',
              message: `Saved platform privacy framework "${savedCode}".`,
            });
            await loadJurisdictions();
          }}
        />
      )}

      {tplModalOpen && (
        <CreatePolicyTemplateModal
          onClose={() => setTplModalOpen(false)}
          onCreated={async (label) => {
            setTplModalOpen(false);
            setActionBanner({
              variant: 'info',
              message: `Created policy template ${label}.`,
            });
            await loadTemplates();
          }}
        />
      )}

      {inspectTpl && (
        <PolicyTemplateTextModal template={inspectTpl} onClose={() => setInspectTpl(null)} />
      )}

      {procModalOpen && (
        <ProcessorUpsertModal
          initial={editingProc}
          onClose={() => {
            setProcModalOpen(false);
            setEditingProc(null);
          }}
          onSaved={async (code) => {
            setProcModalOpen(false);
            setEditingProc(null);
            setActionBanner({
              variant: 'info',
              message: `Saved platform data processor "${code}".`,
            });
            await loadProcessors();
          }}
        />
      )}

      {reviewTenant && (
        <TenantReviewsModal
          tenant={reviewTenant}
          reviews={reviews}
          loading={reviewsLoading}
          error={reviewsError}
          canRecord={canReview}
          onClose={() => {
            setReviewTenant(null);
            setReviews([]);
            setReviewsError(null);
          }}
          onRecorded={async () => {
            await loadTenantReviews(reviewTenant.tenantId);
            await loadPosture(posturePage);
            setActionBanner({
              variant: 'info',
              message: `Recorded compliance review for ${reviewTenant.organizationName}.`,
            });
          }}
        />
      )}

      {editingEsc && (
        <UpdateEscalationModal
          escalation={editingEsc}
          onClose={() => setEditingEsc(null)}
          onUpdated={async (num, status) => {
            setEditingEsc(null);
            setActionBanner({
              variant: 'info',
              message: `Updated escalation ${num} to ${status}.`,
            });
            await loadEscalations(escPage);
          }}
        />
      )}
    </div>
  );
}

// ─── Shared Small Sub-Components ─────────────────────────────────────────────

function SummaryCard({
  label,
  value,
  sourceTag,
}: {
  label: string;
  value: string;
  sourceTag: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-3.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
        <Badge variant="neutral" size="sm">
          {sourceTag}
        </Badge>
      </div>
      <div className="text-xl font-bold font-mono text-foreground">{value}</div>
    </div>
  );
}

function PaginationFooter({
  meta,
  loading,
  onPrev,
  onNext,
}: {
  meta: PrivacyPaginationMeta;
  loading: boolean;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div className="flex items-center justify-between text-xs text-muted-foreground">
      <span>
        Page {meta.page} of {Math.max(1, meta.totalPages)} • Total: {meta.total}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onPrev}
          disabled={loading || !meta.hasPrevPage}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border bg-card hover:bg-muted disabled:opacity-40 cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Prev
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={loading || !meta.hasNextPage}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border bg-card hover:bg-muted disabled:opacity-40 cursor-pointer"
        >
          Next
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

function JurisdictionUpsertModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: PrivacyJurisdictionDto | null;
  onClose: () => void;
  onSaved: (code: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  useDialogA11y(true, onClose, ref);

  const [code, setCode] = useState(initial?.code ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [frameworkType, setFrameworkType] = useState<PrivacyFrameworkType>(
    initial?.frameworkType ?? 'NDPA_NG'
  );
  const [regionLabel, setRegionLabel] = useState(initial?.regionLabel ?? '');
  const [countryCodes, setCountryCodes] = useState(initial?.countryCodes.join(', ') ?? '');
  const [dsarResponseDays, setDsarResponseDays] = useState(String(initial?.dsarResponseDays ?? 30));
  const [breachHours, setBreachHours] = useState(String(initial?.breachNotificationHours ?? 72));
  const [minorAge, setMinorAge] = useState(String(initial?.minorConsentAgeThreshold ?? 18));
  const [retentionDays, setRetentionDays] = useState(String(initial?.defaultRetentionDays ?? 2555));
  const [ruleNature, setRuleNature] = useState<PrivacyRuleNature>(
    initial?.ruleNature ?? 'LEGAL_REQUIREMENT'
  );
  const [requiresDpia, setRequiresDpia] = useState(initial?.requiresDpiaForSensitiveData ?? true);
  const [requiresGuardian, setRequiresGuardian] = useState(
    initial?.requiresGuardianAuthorityCheck ?? true
  );
  const [guidanceSummary, setGuidanceSummary] = useState(initial?.guidanceSummary ?? '');
  const [configJsonText, setConfigJsonText] = useState('{}');
  const [isActive, setIsActive] = useState(initial?.isActive ?? true);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedAuditError | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || !confirmed) return;
    const cfgCheck = validateJurisdictionConfigJson(configJsonText);
    if (!cfgCheck.ok) {
      setLocalError(cfgCheck.error);
      return;
    }
    setLocalError(null);
    setError(null);
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformDataGovernanceApi.upsertJurisdiction({
        code,
        name,
        frameworkType,
        countryCodes: parseCsvTokenList(countryCodes, 50, 8).map((c) => c.toUpperCase()),
        regionLabel,
        dsarResponseDays: Number(dsarResponseDays),
        breachNotificationHours: Number(breachHours),
        minorConsentAgeThreshold: Number(minorAge),
        defaultRetentionDays: Number(retentionDays),
        requiresDpiaForSensitiveData: requiresDpia,
        requiresGuardianAuthorityCheck: requiresGuardian,
        ruleNature,
        guidanceSummary,
        configJson: cfgCheck.value,
        isActive,
      });
      await onSaved(res.data.code);
    } catch (err) {
      setError(toError(err, 'Save Framework Failed', 'Unable to save privacy jurisdiction.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sa12-jur-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
    >
      <div
        ref={ref}
        tabIndex={-1}
        className="w-full max-w-xl rounded-xl border border-border bg-card p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h3 id="sa12-jur-modal-title" className="text-sm font-bold">
            {initial ? `Update Framework: ${initial.code}` : 'Add / Upsert Privacy Framework'}
          </h3>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-1 rounded hover:bg-muted cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <AlertBanner variant="warning" title="Overwrite & Non-Secret Notice (TD-SA12-004)">
          Matching codes are overwritten directly without optimistic concurrency checks. Never enter
          secrets, keys, passwords, or connection URIs in <code className="font-mono">configJson</code>.
        </AlertBanner>

        <AuditErrorBanner error={error} requiredPermission={DATA_GOVERNANCE_PERMISSIONS.manage} />
        {localError && <p className="text-xs text-rose-600 font-medium">{localError}</p>}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-semibold">Code</span>
              <input required value={code} onChange={(e) => setCode(e.target.value)} readOnly={Boolean(initial)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Name</span>
              <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Framework Type</span>
              <select value={frameworkType} onChange={(e) => setFrameworkType(e.target.value as PrivacyFrameworkType)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background">
                {PRIVACY_FRAMEWORK_TYPES.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Rule Nature</span>
              <select value={ruleNature} onChange={(e) => setRuleNature(e.target.value as PrivacyRuleNature)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background">
                {PRIVACY_RULE_NATURES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Region Label</span>
              <input required value={regionLabel} onChange={(e) => setRegionLabel(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Country Codes (CSV)</span>
              <input value={countryCodes} onChange={(e) => setCountryCodes(e.target.value)} placeholder="NG, GH" className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">DSAR SLA (Days)</span>
              <input type="number" min={1} max={365} required value={dsarResponseDays} onChange={(e) => setDsarResponseDays(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Breach SLA (Hours)</span>
              <input type="number" min={1} max={720} required value={breachHours} onChange={(e) => setBreachHours(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Minor Consent Age</span>
              <input type="number" min={10} max={21} required value={minorAge} onChange={(e) => setMinorAge(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Ref Retention (Days)</span>
              <input type="number" min={30} max={36500} required value={retentionDays} onChange={(e) => setRetentionDays(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-semibold">Guidance Summary</span>
            <textarea rows={2} value={guidanceSummary} onChange={(e) => setGuidanceSummary(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" />
          </label>
          <label className="block space-y-1">
            <span className="font-semibold">Non-Secret configJson (Object)</span>
            <textarea rows={2} value={configJsonText} onChange={(e) => setConfigJsonText(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" />
          </label>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={requiresDpia} onChange={(e) => setRequiresDpia(e.target.checked)} />
              Requires DPIA
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={requiresGuardian} onChange={(e) => setRequiresGuardian(e.target.checked)} />
              Requires Guardian Check
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
              Active
            </label>
          </div>
          <label className="flex items-start gap-2 rounded-lg border border-amber-300/60 bg-amber-50/40 dark:bg-amber-950/20 p-2.5">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
            <span>
              I confirm this framework update contains zero secrets and does not represent automated
              legal certification or automated record deletion.
            </span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted font-semibold cursor-pointer">
              Cancel
            </button>
            <button type="submit" disabled={submitting || !confirmed} className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold disabled:opacity-50 cursor-pointer">
              {submitting ? 'Saving...' : 'Save Framework'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CreatePolicyTemplateModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (label: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  useDialogA11y(true, onClose, ref);

  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [jurisdictionCode, setJurisdictionCode] = useState('NDPA_NG');
  const [ruleNature, setRuleNature] = useState<PrivacyRuleNature>('INSTITUTIONAL_POLICY');
  const [schoolTypes, setSchoolTypes] = useState('ALL');
  const [versionNumber, setVersionNumber] = useState('1');
  const [summary, setSummary] = useState('');
  const [contentMarkdown, setContentMarkdown] = useState('');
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
      const res = await platformDataGovernanceApi.createPolicyTemplate({
        code,
        title,
        jurisdictionCode,
        ruleNature,
        applicableSchoolTypes: parseCsvTokenList(schoolTypes, 20, 48).length > 0
          ? parseCsvTokenList(schoolTypes, 20, 48)
          : ['ALL'],
        versionNumber: Number(versionNumber),
        summary,
        contentMarkdown,
        isActive: true,
      });
      await onCreated(`${res.data.code} v${res.data.versionNumber}`);
    } catch (err) {
      setError(toError(err, 'Create Template Failed', 'Unable to create policy template.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="sa12-tpl-modal-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
      <div ref={ref} tabIndex={-1} className="w-full max-w-xl rounded-xl border border-border bg-card p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 id="sa12-tpl-modal-title" className="text-sm font-bold">Create Policy Template Version</h3>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-1 rounded hover:bg-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <AuditErrorBanner error={error} requiredPermission={DATA_GOVERNANCE_PERMISSIONS.manage} />
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1"><span className="font-semibold">Code</span><input required value={code} onChange={(e) => setCode(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
            <label className="space-y-1"><span className="font-semibold">Version #</span><input type="number" min={1} required value={versionNumber} onChange={(e) => setVersionNumber(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
            <label className="space-y-1 sm:col-span-2"><span className="font-semibold">Title</span><input required value={title} onChange={(e) => setTitle(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" /></label>
            <label className="space-y-1"><span className="font-semibold">Jurisdiction Code</span><input required value={jurisdictionCode} onChange={(e) => setJurisdictionCode(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
            <label className="space-y-1">
              <span className="font-semibold">Rule Nature</span>
              <select value={ruleNature} onChange={(e) => setRuleNature(e.target.value as PrivacyRuleNature)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background">
                {PRIVACY_RULE_NATURES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
          </div>
          <label className="block space-y-1"><span className="font-semibold">School Types (CSV)</span><input value={schoolTypes} onChange={(e) => setSchoolTypes(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
          <label className="block space-y-1"><span className="font-semibold">Summary</span><input value={summary} onChange={(e) => setSummary(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" /></label>
          <label className="block space-y-1"><span className="font-semibold">Template Content (plain text / markdown, min 10 chars)</span><textarea required rows={5} value={contentMarkdown} onChange={(e) => setContentMarkdown(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
          <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
            <span>I confirm this template version contains no personal data or legal-certification claims.</span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted font-semibold cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting || !confirmed} className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold disabled:opacity-50 cursor-pointer">{submitting ? 'Creating...' : 'Create Template'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function PolicyTemplateTextModal({
  template,
  onClose,
}: {
  template: PolicyTemplateDto;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogA11y(true, onClose, ref);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="sa12-tpl-view-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
      <div ref={ref} tabIndex={-1} className="w-full max-w-2xl rounded-xl border border-border bg-card p-5 shadow-xl space-y-3 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h3 id="sa12-tpl-view-title" className="text-sm font-bold">{template.title}</h3>
            <p className="text-[11px] font-mono text-muted-foreground">{template.code} v{template.versionNumber} • {template.jurisdictionCode}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-1 rounded hover:bg-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <p className="text-[11px] text-muted-foreground flex items-center gap-1">
          <Info className="w-3.5 h-3.5" /> Rendered strictly as escaped plain text (HTML/scripts are never executed).
        </p>
        <pre className="whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/30 p-3 text-xs font-mono leading-relaxed">
          {template.contentPlainText}
        </pre>
      </div>
    </div>
  );
}

function ProcessorUpsertModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: PlatformProcessorDto | null;
  onClose: () => void;
  onSaved: (code: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  useDialogA11y(true, onClose, ref);

  const [code, setCode] = useState(initial?.code ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [processorType, setProcessorType] = useState<DataProcessorType>(
    initial?.processorType ?? 'CLOUD_STORAGE'
  );
  const [serviceDescription, setServiceDescription] = useState(initial?.serviceDescription ?? '');
  const [processingLocation, setProcessingLocation] = useState(initial?.processingLocation ?? '');
  const [countryCode, setCountryCode] = useState(initial?.countryCode ?? '');
  const [dataCategories, setDataCategories] = useState(initial?.dataCategoriesShared.join(', ') ?? '');
  const [dpaReference, setDpaReference] = useState(initial?.dpaReference ?? '');
  const [certs, setCerts] = useState(initial?.securityCertifications.join(', ') ?? '');
  const [status, setStatus] = useState<DataProcessorStatus>(initial?.status ?? 'PENDING_REVIEW');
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
      const res = await platformDataGovernanceApi.upsertProcessor({
        code,
        name,
        processorType,
        serviceDescription,
        processingLocation,
        countryCode: countryCode.trim() || null,
        dataCategoriesShared: parseCsvTokenList(dataCategories, 30, 120),
        dpaReference: dpaReference.trim() || null,
        securityCertifications: parseCsvTokenList(certs, 20, 80),
        status,
        isPlatformDefault: true,
        isActive: status !== 'TERMINATED',
      });
      await onSaved(res.data.code);
    } catch (err) {
      setError(toError(err, 'Save Processor Failed', 'Unable to save platform data processor.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="sa12-proc-modal-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
      <div ref={ref} tabIndex={-1} className="w-full max-w-xl rounded-xl border border-border bg-card p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 id="sa12-proc-modal-title" className="text-sm font-bold">
            {initial ? `Update Processor: ${initial.code}` : 'Add / Upsert Shared Data Processor'}
          </h3>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-1 rounded hover:bg-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <AlertBanner variant="warning" title="Metadata Only (TD-SA12-004)">
          Matching processor codes are overwritten directly without optimistic concurrency checks.
          Recording a processor does not verify external DPA signatures or credentials.
        </AlertBanner>
        <AuditErrorBanner error={error} requiredPermission={DATA_GOVERNANCE_PERMISSIONS.manage} />
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1"><span className="font-semibold">Code</span><input required readOnly={Boolean(initial)} value={code} onChange={(e) => setCode(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
            <label className="space-y-1"><span className="font-semibold">Name</span><input required value={name} onChange={(e) => setName(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" /></label>
            <label className="space-y-1">
              <span className="font-semibold">Processor Type</span>
              <select value={processorType} onChange={(e) => setProcessorType(e.target.value as DataProcessorType)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background">
                {DATA_PROCESSOR_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Status</span>
              <select value={status} onChange={(e) => setStatus(e.target.value as DataProcessorStatus)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background">
                {DATA_PROCESSOR_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label className="space-y-1"><span className="font-semibold">Processing Location</span><input required value={processingLocation} onChange={(e) => setProcessingLocation(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" /></label>
            <label className="space-y-1"><span className="font-semibold">Country Code</span><input value={countryCode} onChange={(e) => setCountryCode(e.target.value)} placeholder="NG / EU / US" className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
            <label className="space-y-1"><span className="font-semibold">DPA Reference</span><input value={dpaReference} onChange={(e) => setDpaReference(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
            <label className="space-y-1"><span className="font-semibold">Security Certifications (CSV)</span><input value={certs} onChange={(e) => setCerts(e.target.value)} placeholder="ISO27001, SOC2" className="w-full px-2.5 py-1.5 rounded border border-border bg-background" /></label>
          </div>
          <label className="block space-y-1"><span className="font-semibold">Service Description</span><textarea required rows={2} value={serviceDescription} onChange={(e) => setServiceDescription(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" /></label>
          <label className="block space-y-1"><span className="font-semibold">Data Categories Shared (CSV)</span><input value={dataCategories} onChange={(e) => setDataCategories(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" /></label>
          <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
            <span>I confirm no API credentials or secret URLs are included in this processor record.</span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted font-semibold cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting || !confirmed} className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold disabled:opacity-50 cursor-pointer">{submitting ? 'Saving...' : 'Save Processor'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function TenantReviewsModal({
  tenant,
  reviews,
  loading,
  error,
  canRecord,
  onClose,
  onRecorded,
}: {
  tenant: TenantPostureSummaryDto;
  reviews: ComplianceReviewDto[];
  loading: boolean;
  error: SanitizedAuditError | null;
  canRecord: boolean;
  onClose: () => void;
  onRecorded: () => Promise<void>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  useDialogA11y(true, onClose, ref);

  const [jurisdictionCode, setJurisdictionCode] = useState(tenant.primaryJurisdictionCode);
  const [reviewStatus, setReviewStatus] = useState<(typeof COMPLIANCE_REVIEW_STATUSES)[number]>('COMPLETED');
  const [score, setScore] = useState('75');
  const [findings, setFindings] = useState('');
  const [actionTitle, setActionTitle] = useState('');
  const [actionPriority, setActionPriority] = useState<(typeof ACTION_ITEM_PRIORITIES)[number]>('MEDIUM');
  const [actionStatus, setActionStatus] = useState<(typeof ACTION_ITEM_STATUSES)[number]>('OPEN');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<SanitizedAuditError | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || !confirmed) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await platformDataGovernanceApi.recordComplianceReview(tenant.tenantId, {
        jurisdictionCode,
        reviewStatus,
        completenessScore: Math.max(0, Math.min(100, Number(score))),
        findingsSummary: findings,
        actionItemsJson: actionTitle.trim()
          ? [{ title: actionTitle.trim(), priority: actionPriority, status: actionStatus }]
          : [],
      });
      setFindings('');
      setActionTitle('');
      setConfirmed(false);
      await onRecorded();
    } catch (err) {
      setSubmitError(toError(err, 'Record Review Failed', 'Unable to record compliance review.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="sa12-rev-modal-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
      <div ref={ref} tabIndex={-1} className="w-full max-w-2xl rounded-xl border border-border bg-card p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h3 id="sa12-rev-modal-title" className="text-sm font-bold">Compliance Reviews — {tenant.organizationName}</h3>
            <p className="text-[11px] font-mono text-muted-foreground">{tenant.tenantId}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-1 rounded hover:bg-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>

        <AuditErrorBanner error={error} requiredPermission={DATA_GOVERNANCE_PERMISSIONS.view} />

        <div className="space-y-2">
          <h4 className="text-xs font-semibold">Recorded Reviews ({reviews.length}, unpaginated)</h4>
          {loading && <p className="text-xs text-muted-foreground">Loading reviews...</p>}
          {!loading && reviews.length === 0 && (
            <p className="text-xs text-muted-foreground">No compliance reviews recorded yet.</p>
          )}
          {reviews.map((r) => (
            <div key={r.id} className="rounded-lg border border-border p-3 text-xs space-y-1 bg-muted/20">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{r.reviewStatus} — {r.completenessScore}% ({r.jurisdictionCode})</span>
                <span className="text-[11px] font-mono text-muted-foreground">{formatDate(r.reviewedAt, true)}</span>
              </div>
              <p className="text-muted-foreground">{r.findingsSummary}</p>
              {r.actionItems.length > 0 && (
                <ul className="list-disc pl-4 text-[11px]">
                  {r.actionItems.map((a, idx) => (
                    <li key={`${r.id}-${idx}`}>[{a.priority}/{a.status}] {a.title}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>

        {canRecord && (
          <form onSubmit={handleSubmit} className="space-y-3 text-xs border-t border-border pt-4">
            <h4 className="font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-primary" /> Record New Non-Certifying Review
            </h4>
            <AuditErrorBanner error={submitError} requiredPermission={DATA_GOVERNANCE_PERMISSIONS.complianceReview} />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1"><span className="font-semibold">Jurisdiction</span><input required value={jurisdictionCode} onChange={(e) => setJurisdictionCode(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
              <label className="space-y-1">
                <span className="font-semibold">Status</span>
                <select value={reviewStatus} onChange={(e) => setReviewStatus(e.target.value as (typeof COMPLIANCE_REVIEW_STATUSES)[number])} className="w-full px-2.5 py-1.5 rounded border border-border bg-background">
                  {COMPLIANCE_REVIEW_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label className="space-y-1"><span className="font-semibold">Score (0-100, manual)</span><input type="number" min={0} max={100} required value={score} onChange={(e) => setScore(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono" /></label>
            </div>
            <label className="block space-y-1"><span className="font-semibold">Findings Summary (Zero-PII)</span><textarea required rows={3} value={findings} onChange={(e) => setFindings(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" /></label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input value={actionTitle} onChange={(e) => setActionTitle(e.target.value)} placeholder="Optional action item title" className="px-2.5 py-1.5 rounded border border-border bg-background sm:col-span-1" />
              <select value={actionPriority} onChange={(e) => setActionPriority(e.target.value as (typeof ACTION_ITEM_PRIORITIES)[number])} className="px-2.5 py-1.5 rounded border border-border bg-background">
                {ACTION_ITEM_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <select value={actionStatus} onChange={(e) => setActionStatus(e.target.value as (typeof ACTION_ITEM_STATUSES)[number])} className="px-2.5 py-1.5 rounded border border-border bg-background">
                {ACTION_ITEM_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-2">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
              <span>I confirm this review contains zero PII and is an operational assessment, not legal certification.</span>
            </label>
            <div className="flex justify-end">
              <button type="submit" disabled={submitting || !confirmed} className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold disabled:opacity-50 cursor-pointer">
                {submitting ? 'Recording...' : 'Record Review'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function UpdateEscalationModal({
  escalation,
  onClose,
  onUpdated,
}: {
  escalation: PrivacyEscalationDto;
  onClose: () => void;
  onUpdated: (num: string, status: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  useDialogA11y(true, onClose, ref);

  const allowedNext = getAllowedPrivacyEscalationNextStatuses(escalation.status);
  const statusOptions: PrivacyIncidentStatus[] = Array.from(
    new Set([escalation.status, ...allowedNext])
  );

  const [status, setStatus] = useState<PrivacyIncidentStatus>(escalation.status);
  const [resolutionSummary, setResolutionSummary] = useState(escalation.resolutionSummary ?? '');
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
      await platformDataGovernanceApi.updateEscalation(escalation.id, {
        status,
        resolutionSummary: resolutionSummary.trim() || undefined,
      });
      await onUpdated(escalation.escalationNumber, status);
    } catch (err) {
      setError(toError(err, 'Update Escalation Failed', 'Unable to update privacy escalation.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="sa12-esc-modal-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div ref={ref} tabIndex={-1} className="w-full max-w-lg rounded-xl border border-border bg-card p-5 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 id="sa12-esc-modal-title" className="text-sm font-bold">Update Escalation {escalation.escalationNumber}</h3>
            <p className="text-xs text-muted-foreground">{escalation.title}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-1 rounded hover:bg-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <AlertBanner variant="warning" title="TD-SA12-002 Field Note">
          <code className="font-mono">containmentActions</code> is intentionally omitted because the
          backend silently ignores it. Backend also lacks transition enforcement and{' '}
          <code className="font-mono">If-Match</code> locking.
        </AlertBanner>
        <AuditErrorBanner error={error} requiredPermission={DATA_GOVERNANCE_PERMISSIONS.incidentsManage} />
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold">Next Status (UI-guided)</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as PrivacyIncidentStatus)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background font-mono">
              {statusOptions.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-semibold">Resolution Summary (Zero-PII)</span>
            <textarea rows={3} value={resolutionSummary} onChange={(e) => setResolutionSummary(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-border bg-background" />
          </label>
          <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
            <span>I confirm this escalation status update and summary contain zero PII.</span>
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
