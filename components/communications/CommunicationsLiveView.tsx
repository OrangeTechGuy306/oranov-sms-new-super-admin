'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  CheckCircle2,
  Eye,
  Info,
  MailWarning,
  Megaphone,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { PageHeader } from '@/components/layout/PageHeader';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { Modal } from '@/components/ui/Modal';
import { Tabs, type TabItem } from '@/components/ui/Tabs';
import { AuditErrorBanner } from '@/components/audit/AuditErrorBanner';
import { BillingNotificationOutboxPanel } from '@/components/billing/actions/BillingOutboxAndAuditPanels';
import { platformCommunicationsApi } from '@/lib/api/platformCommunicationsApi';
import { platformService } from '@/lib/api/platformService';
import { buildAuditLogsHref, sanitizeAuditText } from '@/lib/audit/auditManagement';
import {
  COMMUNICATIONS_PERMISSIONS,
  PLATFORM_NOTICE_CATEGORIES,
  PLATFORM_NOTICE_SEVERITIES,
  PLATFORM_NOTICE_STATUSES,
  PLATFORM_NOTICE_TARGET_TYPES,
  canAcknowledgeNotice,
  canPublishNoticeStatus,
  createNoticeInputSchema,
  filterLoadedNotices,
  interpretNoticeDeliveryStatus,
  sanitizePlatformModuleError,
  type CreateNoticeInput,
  type NoticeDeliveryDetailDto,
  type PlatformNoticeCategory,
  type PlatformNoticeDto,
  type PlatformNoticeSeverity,
  type PlatformNoticeStatus,
  type PlatformNoticeTargetType,
  type SanitizedModuleError,
} from '@/lib/communications/communicationsManagement';
import { formatDate } from '@/lib/utils/formatters';

type CommsTabId = 'notices' | 'outbox' | 'channels' | 'unavailable';

function noticeStatusVariant(
  status: PlatformNoticeStatus
): 'success' | 'warning' | 'error' | 'neutral' | 'info' {
  switch (status) {
    case 'PUBLISHED':
      return 'success';
    case 'SCHEDULED':
      return 'info';
    case 'DRAFT':
      return 'neutral';
    case 'EXPIRED':
      return 'warning';
    case 'ARCHIVED':
    default:
      return 'neutral';
  }
}

function severityVariant(
  severity: PlatformNoticeSeverity
): 'error' | 'warning' | 'info' | 'neutral' {
  switch (severity) {
    case 'CRITICAL':
      return 'error';
    case 'HIGH':
      return 'warning';
    case 'MEDIUM':
      return 'info';
    case 'LOW':
    default:
      return 'neutral';
  }
}

export function CommunicationsLiveView() {
  const { isAuthenticated, can } = usePlatformAuth();

  const canReadNotices =
    isAuthenticated && can(COMMUNICATIONS_PERMISSIONS.noticesRead);
  const canManageNotices =
    isAuthenticated && can(COMMUNICATIONS_PERMISSIONS.noticesManage);
  const canReadBillingOutbox =
    isAuthenticated && can(COMMUNICATIONS_PERMISSIONS.billingRead);
  const canReadAudit =
    isAuthenticated && can(COMMUNICATIONS_PERMISSIONS.auditRead);
  const canReadOrgs =
    isAuthenticated && can(COMMUNICATIONS_PERMISSIONS.organizationsRead);

  const [activeTab, setActiveTab] = useState<CommsTabId>('notices');

  // Optional org directory for tenant target picker (never fabricated)
  const [orgOptions, setOrgOptions] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    if (!canReadNotices || !canReadOrgs) return;
    let active = true;
    platformService
      .listOrganizationsPaginated(
        { page: 1, limit: 100 },
        { suppressForbiddenHandler: true }
      )
      .then((res) => {
        if (!active) return;
        setOrgOptions(
          res.data.map((o) => ({
            id: o.id,
            name: sanitizeAuditText(o.name, 120),
          }))
        );
      })
      .catch(() => {
        // Optional lookup; degrade gracefully to manual UUID entry.
      });
    return () => {
      active = false;
    };
  }, [canReadNotices, canReadOrgs]);

  // ─── Platform Notices State ────────────────────────────────────────────────
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [loadedSearch, setLoadedSearch] = useState('');
  const [loadedCategory, setLoadedCategory] = useState('ALL');
  const [loadedTarget, setLoadedTarget] = useState('ALL');
  const [loadedSeverity, setLoadedSeverity] = useState('ALL');

  const [notices, setNotices] = useState<PlatformNoticeDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<SanitizedModuleError | null>(null);
  const [actionError, setActionError] = useState<SanitizedModuleError | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const listSeqRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);

  const fetchNotices = useCallback(async () => {
    if (!canReadNotices) return;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    const seq = ++listSeqRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await platformCommunicationsApi.listNotices(
        statusFilter !== 'ALL'
          ? { status: statusFilter as PlatformNoticeStatus }
          : undefined,
        { signal: controller.signal, suppressForbiddenHandler: true }
      );
      if (seq !== listSeqRef.current || controller.signal.aborted) return;
      setNotices(res.data.items);
    } catch (err) {
      if (seq !== listSeqRef.current || controller.signal.aborted) return;
      setLoadError(
        sanitizePlatformModuleError(
          err,
          'Notices Load Error',
          'Unable to load platform notices from backend.'
        )
      );
      setNotices([]);
    } finally {
      if (seq === listSeqRef.current) {
        setLoading(false);
      }
    }
  }, [canReadNotices, statusFilter]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void fetchNotices();
    });
    return () => {
      active = false;
      listAbortRef.current?.abort();
    };
  }, [fetchNotices]);

  const filteredNotices = useMemo(
    () =>
      filterLoadedNotices(notices, {
        search: loadedSearch,
        category: loadedCategory,
        targetType: loadedTarget,
        severity: loadedSeverity,
      }),
    [notices, loadedSearch, loadedCategory, loadedTarget, loadedSeverity]
  );

  // ─── Create Notice Modal ───────────────────────────────────────────────────
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<PlatformNoticeCategory>('GENERAL');
  const [severity, setSeverity] = useState<PlatformNoticeSeverity>('LOW');
  const [targetType, setTargetType] = useState<PlatformNoticeTargetType>('GLOBAL');
  const [selectedTenantIds, setSelectedTenantIds] = useState<string[]>([]);
  const [targetPlanIdsText, setTargetPlanIdsText] = useState('');
  const [requiresAcknowledgement, setRequiresAcknowledgement] = useState(false);
  const [deliverInApp, setDeliverInApp] = useState(true);
  const [deliverViaEmail, setDeliverViaEmail] = useState(false);
  const [publishMode, setPublishMode] = useState<'DRAFT' | 'SCHEDULED' | 'IMMEDIATE'>('DRAFT');
  const [scheduledPublishAt, setScheduledPublishAt] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [createConfirm, setCreateConfirm] = useState(false);
  const [createValidationError, setCreateValidationError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const createLockRef = useRef(false);

  const resetCreateForm = () => {
    setTitle('');
    setBody('');
    setCategory('GENERAL');
    setSeverity('LOW');
    setTargetType('GLOBAL');
    setSelectedTenantIds([]);
    setTargetPlanIdsText('');
    setRequiresAcknowledgement(false);
    setDeliverInApp(true);
    setDeliverViaEmail(false);
    setPublishMode('DRAFT');
    setScheduledPublishAt('');
    setExpiresAt('');
    setCreateConfirm(false);
    setCreateValidationError(null);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageNotices || createLockRef.current) return;

    const payload: CreateNoticeInput = {
      title,
      body,
      category,
      severity,
      targetType,
      targetTenantIds: targetType === 'TENANTS' ? selectedTenantIds : [],
      targetPlanIds:
        targetType === 'PLANS'
          ? targetPlanIdsText
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
      requiresAcknowledgement,
      deliverInApp,
      deliverViaEmail,
      publishImmediately: publishMode === 'IMMEDIATE',
      scheduledPublishAt:
        publishMode === 'SCHEDULED' && scheduledPublishAt
          ? new Date(scheduledPublishAt).toISOString()
          : null,
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
    };

    const parsed = createNoticeInputSchema.safeParse(payload);
    if (!parsed.success) {
      setCreateValidationError(
        parsed.error.issues[0]?.message ?? 'Invalid notice payload.'
      );
      return;
    }

    if (publishMode === 'IMMEDIATE' && !createConfirm) {
      setCreateValidationError(
        'Confirm immediate publish before submitting. Email dispatch is unconfirmed under EMAIL_PROVIDER=dev.'
      );
      return;
    }

    createLockRef.current = true;
    setCreating(true);
    setCreateValidationError(null);
    setActionError(null);
    setActionSuccess(null);

    try {
      const res = await platformCommunicationsApi.createNotice(parsed.data, {
        suppressForbiddenHandler: true,
      });
      setIsCreateOpen(false);
      resetCreateForm();
      setActionSuccess(
        res.data.status === 'PUBLISHED'
          ? `Notice "${res.data.title}" persisted as PUBLISHED in PostgreSQL. In-app rows are recorded locally; external email delivery is unconfirmed under EMAIL_PROVIDER=dev.`
          : `Notice "${res.data.title}" saved with status ${res.data.status}.`
      );
      await fetchNotices();
    } catch (err) {
      setActionError(
        sanitizePlatformModuleError(
          err,
          'Notice Creation Failed',
          'Unable to create platform notice.'
        )
      );
    } finally {
      createLockRef.current = false;
      setCreating(false);
    }
  };

  // ─── Publish Notice Confirm Modal ──────────────────────────────────────────
  const [publishTarget, setPublishTarget] = useState<PlatformNoticeDto | null>(null);
  const [publishConfirm, setPublishConfirm] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const publishLockRef = useRef(false);

  const handleConfirmPublish = async () => {
    if (!publishTarget || !canManageNotices || publishLockRef.current) return;
    if (!canPublishNoticeStatus(publishTarget.status) || !publishConfirm) return;

    publishLockRef.current = true;
    setPublishing(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const res = await platformCommunicationsApi.publishNotice(publishTarget.id, {
        suppressForbiddenHandler: true,
      });
      setPublishTarget(null);
      setPublishConfirm(false);
      setActionSuccess(
        `Notice "${res.data.title}" transitioned to PUBLISHED. External email delivery is unconfirmed under EMAIL_PROVIDER=dev (TD-SA11-001).`
      );
      await fetchNotices();
    } catch (err) {
      setActionError(
        sanitizePlatformModuleError(
          err,
          'Notice Publish Failed',
          'Unable to publish platform notice.'
        )
      );
    } finally {
      publishLockRef.current = false;
      setPublishing(false);
    }
  };

  // ─── Acknowledge Notice ────────────────────────────────────────────────────
  const ackLockRef = useRef(false);
  const [ackingId, setAckingId] = useState<string | null>(null);

  const canAcknowledge = isAuthenticated && canAcknowledgeNotice(can);

  const handleAcknowledge = async (notice: PlatformNoticeDto) => {
    if (!canAcknowledge || ackLockRef.current) return;
    ackLockRef.current = true;
    setAckingId(notice.id);
    setActionError(null);
    setActionSuccess(null);
    try {
      await platformCommunicationsApi.acknowledgeNotice(notice.id, {
        suppressForbiddenHandler: true,
      });
      setActionSuccess(`Acknowledgement recorded for notice "${notice.title}".`);
      if (inspectDetail?.notice.id === notice.id) {
        void openDeliveriesModal(notice);
      }
    } catch (err) {
      setActionError(
        sanitizePlatformModuleError(
          err,
          'Acknowledgement Failed',
          'Unable to record acknowledgement.'
        )
      );
    } finally {
      ackLockRef.current = false;
      setAckingId(null);
    }
  };

  // ─── Deliveries & Acknowledgements Modal ───────────────────────────────────
  const [inspectNotice, setInspectNotice] = useState<PlatformNoticeDto | null>(null);
  const [inspectDetail, setInspectDetail] = useState<NoticeDeliveryDetailDto | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<SanitizedModuleError | null>(null);
  const inspectSeqRef = useRef(0);
  const inspectAbortRef = useRef<AbortController | null>(null);

  const openDeliveriesModal = async (notice: PlatformNoticeDto) => {
    inspectAbortRef.current?.abort();
    const controller = new AbortController();
    inspectAbortRef.current = controller;
    const seq = ++inspectSeqRef.current;

    setInspectNotice(notice);
    setInspectDetail(null);
    setInspectError(null);
    setInspectLoading(true);
    try {
      const res = await platformCommunicationsApi.getNoticeDeliveries(notice.id, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      });
      if (seq !== inspectSeqRef.current || controller.signal.aborted) return;
      setInspectDetail(res.data);
    } catch (err) {
      if (seq !== inspectSeqRef.current || controller.signal.aborted) return;
      setInspectError(
        sanitizePlatformModuleError(
          err,
          'Delivery Records Error',
          'Unable to load notice delivery records.'
        )
      );
    } finally {
      if (seq === inspectSeqRef.current) {
        setInspectLoading(false);
      }
    }
  };

  const tabs: TabItem[] = [
    {
      id: 'notices',
      label: 'Platform Notices',
      icon: <Megaphone className="w-3.5 h-3.5" aria-hidden="true" />,
      count: notices.length > 0 ? notices.length : undefined,
    },
    ...(canReadBillingOutbox
      ? [
          {
            id: 'outbox',
            label: 'Billing Notification Outbox',
            icon: <MailWarning className="w-3.5 h-3.5" aria-hidden="true" />,
          } satisfies TabItem,
        ]
      : []),
    {
      id: 'channels',
      label: 'Channels & Delivery Reality',
      icon: <Info className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    {
      id: 'unavailable',
      label: 'Unavailable Modules',
      icon: <Ban className="w-3.5 h-3.5" aria-hidden="true" />,
    },
  ];

  if (!canReadNotices) {
    return (
      <div className="space-y-6 max-w-7xl mx-auto pb-12">
        <PageHeader
          title="Platform Communications & Notices"
          description="Live platform notice management and honest delivery telemetry."
        />
        <AlertBanner variant="error" title="Permission Denied">
          You lack the required canonical permission{' '}
          <code className="font-mono font-semibold">
            {COMMUNICATIONS_PERMISSIONS.noticesRead}
          </code>{' '}
          to view platform notices.
        </AlertBanner>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <PageHeader
        title="Platform Communications & Notices"
        description="Author, publish, and inspect backend-persisted platform notices and monitor the durable billing email outbox. Unsupported template, SMS, and campaign modules are explicitly disclosed."
        badge={
          <Badge variant="success" size="sm">
            Live Backend Connected
          </Badge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canReadAudit && (
              <Link
                href={buildAuditLogsHref({ resourceType: 'platform_notice' })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-border text-foreground hover:bg-muted transition-colors"
              >
                Notice Audit Logs
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            )}
            {canManageNotices && activeTab === 'notices' && (
              <button
                type="button"
                onClick={() => {
                  resetCreateForm();
                  setIsCreateOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-primary text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                New Platform Notice
              </button>
            )}
          </div>
        }
      />

      <AlertBanner
        variant="warning"
        title="Delivery Telemetry Limitation — EMAIL_PROVIDER=dev (TD-SA11-001)"
      >
        <p className="text-xs leading-relaxed">
          External email delivery is <strong>not confirmed</strong> in this environment.
          Backend notice dispatch inserts <code className="font-mono">IN_APP</code> rows as{' '}
          <code className="font-mono">DELIVERED</code> immediately on insert and calls{' '}
          <code className="font-mono">sendGenericNotificationEmail()</code> without delivery
          receipts (marking <code className="font-mono">EMAIL</code> rows{' '}
          <code className="font-mono">DELIVERED</code> even when{' '}
          <code className="font-mono">EMAIL_PROVIDER=dev</code> sends nothing). SMS, push,
          WhatsApp, and template registries have no platform backend APIs.
        </p>
      </AlertBanner>

      {actionError && (
        <AuditErrorBanner
          error={actionError}
          requiredPermission={COMMUNICATIONS_PERMISSIONS.noticesManage}
        />
      )}
      {actionSuccess && (
        <AlertBanner variant="notice" title="Operation Recorded">
          {actionSuccess}
        </AlertBanner>
      )}

      <Tabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as CommsTabId)}
      />

      {activeTab === 'notices' && (
        <div className="space-y-4">
          <div className="bg-card border border-border rounded-xl p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block font-semibold text-foreground mb-1">
                  Status (Server Filter)
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                >
                  <option value="ALL">All Statuses</option>
                  {PLATFORM_NOTICE_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex-1 min-w-[200px]">
                <label className="block font-semibold text-foreground mb-1">
                  Search (Loaded Records Only)
                </label>
                <input
                  type="text"
                  value={loadedSearch}
                  onChange={(e) => setLoadedSearch(e.target.value)}
                  placeholder="Filter loaded notices by title, body, or ID..."
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                />
              </div>
              <div>
                <label className="block font-semibold text-foreground mb-1">
                  Category (Loaded Only)
                </label>
                <select
                  value={loadedCategory}
                  onChange={(e) => setLoadedCategory(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                >
                  <option value="ALL">All</option>
                  {PLATFORM_NOTICE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-foreground mb-1">
                  Target (Loaded Only)
                </label>
                <select
                  value={loadedTarget}
                  onChange={(e) => setLoadedTarget(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                >
                  <option value="ALL">All</option>
                  {PLATFORM_NOTICE_TARGET_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-foreground mb-1">
                  Severity (Loaded Only)
                </label>
                <select
                  value={loadedSeverity}
                  onChange={(e) => setLoadedSeverity(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                >
                  <option value="ALL">All</option>
                  {PLATFORM_NOTICE_SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => void fetchNotices()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border hover:bg-muted text-foreground font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Refresh
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Backend <code className="font-mono">GET /notices</code> forwards only{' '}
              <code className="font-mono">status</code> and returns unpaginated{' '}
              <code className="font-mono">{'{ items }'}</code> without total metadata (TD-SA11-002).
              Showing {filteredNotices.length} of {notices.length} loaded notice(s).
            </p>
          </div>

          {loadError && (
            <AuditErrorBanner
              error={loadError}
              onRetry={() => void fetchNotices()}
              requiredPermission={COMMUNICATIONS_PERMISSIONS.noticesRead}
            />
          )}

          {loading ? (
            <TableSkeleton rows={4} cols={4} />
          ) : !loadError && filteredNotices.length === 0 ? (
            <EmptyState
              icon={<Megaphone className="w-8 h-8 text-muted-foreground" aria-hidden="true" />}
              title="No Platform Notices Found"
              description="No persisted notices match the active server status and loaded-record filters."
            />
          ) : (
            <div className="space-y-3">
              {filteredNotices.map((notice) => {
                const canPublish =
                  canManageNotices && canPublishNoticeStatus(notice.status);
                return (
                  <div
                    key={notice.id}
                    className="bg-card border border-border rounded-xl p-4 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 max-w-3xl">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-foreground">
                            {notice.title}
                          </h3>
                          <Badge variant={noticeStatusVariant(notice.status)} size="sm">
                            {notice.status}
                          </Badge>
                          <Badge variant={severityVariant(notice.severity)} size="sm">
                            {notice.severity}
                          </Badge>
                          <Badge variant="neutral" size="sm">
                            {notice.category}
                          </Badge>
                          <Badge variant="neutral" size="sm">
                            Target: {notice.targetType}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground whitespace-pre-wrap leading-relaxed">
                          {notice.body}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void openDeliveriesModal(notice)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border hover:bg-muted font-medium cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          Deliveries & Acks
                        </button>
                        <button
                          type="button"
                          disabled={!canAcknowledge || ackingId === notice.id}
                          title={
                            canAcknowledge
                              ? 'Record operator acknowledgement'
                              : `Requires ${COMMUNICATIONS_PERMISSIONS.noticesManage} permission (SA14-SEC-001)`
                          }
                          onClick={() => void handleAcknowledge(notice)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border hover:bg-muted font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          {ackingId === notice.id
                            ? 'Recording...'
                            : canAcknowledge
                              ? 'Acknowledge'
                              : 'Acknowledge (Manage Required)'}
                        </button>
                        {canPublish && (
                          <button
                            type="button"
                            onClick={() => {
                              setPublishTarget(notice);
                              setPublishConfirm(false);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" aria-hidden="true" />
                            Publish
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground font-mono border-t border-border pt-2">
                      <span>ID: {notice.id}</span>
                      <span>
                        Channels: {[
                          notice.deliverInApp ? 'IN_APP' : null,
                          notice.deliverViaEmail ? 'EMAIL (unconfirmed)' : null,
                        ]
                          .filter(Boolean)
                          .join(', ') || 'None'}
                      </span>
                      <span>Ack Required: {notice.requiresAcknowledgement ? 'Yes' : 'No'}</span>
                      <span>Created: {formatDate(notice.createdAt)}</span>
                      {notice.publishedAt && (
                        <span>Published: {formatDate(notice.publishedAt)}</span>
                      )}
                      {notice.scheduledPublishAt && (
                        <span>Scheduled: {formatDate(notice.scheduledPublishAt)}</span>
                      )}
                      {notice.expiresAt && (
                        <span>Expires: {formatDate(notice.expiresAt)}</span>
                      )}
                      {notice.targetType === 'PLATFORM_OPERATORS' && (
                        <span className="text-amber-600 dark:text-amber-400">
                          Note: PLATFORM_OPERATORS emits 0 delivery rows (TD-SA11-002)
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'outbox' && canReadBillingOutbox && (
        <div className="space-y-3">
          <AlertBanner
            variant="info"
            title="Reused SA-07 Billing Notification Outbox"
          >
            Displays real <code className="font-mono">platform_billing_notification_outbox</code>{' '}
            records. Requeuing resets eligible failed rows to{' '}
            <code className="font-mono">PENDING</code> — it is <strong>not</strong> proof of
            external email delivery (<code className="font-mono">TD-SA07-005</code>).
          </AlertBanner>
          <BillingNotificationOutboxPanel />
        </div>
      )}

      {activeTab === 'channels' && (
        <div className="bg-card border border-border rounded-xl overflow-hidden text-xs">
          <div className="p-4 border-b border-border">
            <h2 className="text-sm font-semibold text-foreground">
              Platform Communication Channels — Actual Backend Status
            </h2>
            <p className="text-muted-foreground mt-0.5">
              Reflects verified runtime backend capabilities on{' '}
              <code className="font-mono">/api/platform/v1/*</code>.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Channel / Capability</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Backend Status</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Delivery Telemetry Reality</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                <tr>
                  <td className="px-4 py-3 font-medium">In-App Platform Notices</td>
                  <td className="px-4 py-3"><Badge variant="success" size="sm">Supported</Badge></td>
                  <td className="px-4 py-3 text-muted-foreground">
                    Persisted in PostgreSQL (<code className="font-mono">platform_notices</code>).
                    Delivery rows record <code className="font-mono">DELIVERED</code> immediately on insert —
                    does not confirm tenant user read status.
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium">Platform Notice Email</td>
                  <td className="px-4 py-3"><Badge variant="warning" size="sm">Dev No-Op / Unconfirmed</Badge></td>
                  <td className="px-4 py-3 text-muted-foreground">
                    Uses <code className="font-mono">EMAIL_PROVIDER=dev</code> locally (no SMTP host).
                    Calls <code className="font-mono">sendGenericNotificationEmail()</code> without receipts
                    and marks rows <code className="font-mono">DELIVERED</code> (<code className="font-mono">TD-SA11-001</code>).
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium">Billing Email Outbox</td>
                  <td className="px-4 py-3"><Badge variant="warning" size="sm">Durable Queue / Unconfirmed</Badge></td>
                  <td className="px-4 py-3 text-muted-foreground">
                    Tracked in <code className="font-mono">platform_billing_notification_outbox</code> (SA-07).
                    No external delivery receipt telemetry under <code className="font-mono">EMAIL_PROVIDER=dev</code> (<code className="font-mono">TD-SA07-005</code>).
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium">Scheduled Notices Sweep</td>
                  <td className="px-4 py-3"><Badge variant="info" size="sm">Worker-Managed</Badge></td>
                  <td className="px-4 py-3 text-muted-foreground">
                    Executed by <code className="font-mono">worker-runtime.ts</code>{' '}
                    to publish due scheduled notices and expire past-due notices (manual HTTP{' '}
                    <code className="font-mono">POST /monitoring/sweep</code> is disabled in SA-15).
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium">SMS / Push / WhatsApp</td>
                  <td className="px-4 py-3"><Badge variant="neutral" size="sm">Not Supported</Badge></td>
                  <td className="px-4 py-3 text-muted-foreground">
                    No platform-level dispatch endpoints exist. Tenant messaging resides solely under tenant-context <code className="font-mono">/api/v1/*</code>.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'unavailable' && (
        <div className="bg-card border border-border rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-foreground font-semibold text-sm">
            <ShieldAlert className="w-4 h-4 text-amber-500" aria-hidden="true" />
            Communication Modules Unavailable in Backend API
          </div>
          <p className="text-muted-foreground leading-relaxed">
            The following prototype features exist only in development mock mode and have no{' '}
            <code className="font-mono">/api/platform/v1/*</code> backend endpoints. They are
            deliberately withheld in API/production mode rather than simulated:
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-muted-foreground">
            <li>Notification, email, and SMS template registries, versioning, and live preview APIs.</li>
            <li>Notification policies, quiet-hours engines, and rate-limit rules.</li>
            <li>Platform-level email/SMS/push/WhatsApp provider credential vaults.</li>
            <li>Broadcast campaign planner and audience estimation drafts.</li>
            <li>Tenant communication configuration inspection and recipient suppression lists.</li>
            <li>Notice editing (<code className="font-mono">updateNoticeSchema</code> exists in backend schemas with zero route), archiving, cancellation, and deletion (<code className="font-mono">TD-SA11-002</code>).</li>
            <li>Generic communication package export/import.</li>
          </ul>
        </div>
      )}

      {/* Create Notice Modal */}
      {isCreateOpen && (
        <Modal
          isOpen={isCreateOpen}
          onClose={() => {
            if (!creating) setIsCreateOpen(false);
          }}
          title="Create Platform Notice"
        >
          <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-4 text-xs">
            {createValidationError && (
              <AlertBanner variant="error" title="Validation Error">
                {createValidationError}
              </AlertBanner>
            )}

            <div>
              <label className="block font-semibold text-foreground mb-1">
                Title <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={240}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
                placeholder="e.g., Scheduled Maintenance Window"
              />
            </div>

            <div>
              <label className="block font-semibold text-foreground mb-1">
                Body <span className="text-rose-500">*</span>
              </label>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={4}
                maxLength={10000}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
                placeholder="Clear operational notice message..."
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-foreground mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as PlatformNoticeCategory)}
                  className="w-full px-2.5 py-2 rounded-lg border border-border bg-background text-foreground"
                >
                  {PLATFORM_NOTICE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-foreground mb-1">Severity</label>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as PlatformNoticeSeverity)}
                  className="w-full px-2.5 py-2 rounded-lg border border-border bg-background text-foreground"
                >
                  {PLATFORM_NOTICE_SEVERITIES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-foreground mb-1">Target Scope</label>
                <select
                  value={targetType}
                  onChange={(e) => setTargetType(e.target.value as PlatformNoticeTargetType)}
                  className="w-full px-2.5 py-2 rounded-lg border border-border bg-background text-foreground"
                >
                  {PLATFORM_NOTICE_TARGET_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
            </div>

            {targetType === 'TENANTS' && (
              <div className="space-y-1.5">
                <label className="block font-semibold text-foreground">
                  Target Organizations ({selectedTenantIds.length} selected)
                </label>
                {orgOptions.length > 0 ? (
                  <div className="max-h-36 overflow-y-auto border border-border rounded-lg p-2 space-y-1">
                    {orgOptions.map((org) => {
                      const checked = selectedTenantIds.includes(org.id);
                      return (
                        <label
                          key={org.id}
                          className="flex items-center gap-2 cursor-pointer py-0.5"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedTenantIds((prev) =>
                                e.target.checked
                                  ? [...prev, org.id]
                                  : prev.filter((id) => id !== org.id)
                              );
                            }}
                          />
                          <span>{org.name}</span>
                          <span className="text-[10px] text-muted-foreground font-mono">
                            ({org.id.slice(0, 8)}…)
                          </span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <input
                    type="text"
                    placeholder="Comma-separated tenant UUIDs"
                    onChange={(e) =>
                      setSelectedTenantIds(
                        e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean)
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
                  />
                )}
              </div>
            )}

            {targetType === 'PLANS' && (
              <div>
                <label className="block font-semibold text-foreground mb-1">
                  Target Plan IDs (comma-separated)
                </label>
                <input
                  type="text"
                  value={targetPlanIdsText}
                  onChange={(e) => setTargetPlanIdsText(e.target.value)}
                  placeholder="plan_starter, plan_growth"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
                />
              </div>
            )}

            {targetType === 'PLATFORM_OPERATORS' && (
              <AlertBanner variant="warning" title="Known Backend Limitation (TD-SA11-002)">
                Backend <code className="font-mono">dispatchNoticeDeliveries()</code> generates{' '}
                <strong>0</strong> delivery rows for <code className="font-mono">PLATFORM_OPERATORS</code>.
              </AlertBanner>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deliverInApp}
                  onChange={(e) => setDeliverInApp(e.target.checked)}
                />
                <span>Record In-App</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deliverViaEmail}
                  onChange={(e) => setDeliverViaEmail(e.target.checked)}
                />
                <span>Email (unconfirmed dev)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requiresAcknowledgement}
                  onChange={(e) => setRequiresAcknowledgement(e.target.checked)}
                />
                <span>Require Ack</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-foreground mb-1">Lifecycle Action</label>
                <select
                  value={publishMode}
                  onChange={(e) =>
                    setPublishMode(e.target.value as 'DRAFT' | 'SCHEDULED' | 'IMMEDIATE')
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-border bg-background text-foreground"
                >
                  <option value="DRAFT">Save as DRAFT</option>
                  <option value="SCHEDULED">Schedule Publish</option>
                  <option value="IMMEDIATE">Publish Immediately</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-foreground mb-1">
                  Expires At (Optional)
                </label>
                <input
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-border bg-background text-foreground"
                />
              </div>
            </div>

            {publishMode === 'SCHEDULED' && (
              <div>
                <label className="block font-semibold text-foreground mb-1">
                  Scheduled Publish Time (UTC/Local)
                </label>
                <input
                  type="datetime-local"
                  value={scheduledPublishAt}
                  onChange={(e) => setScheduledPublishAt(e.target.value)}
                  required
                  className="w-full px-2.5 py-2 rounded-lg border border-border bg-background text-foreground"
                />
              </div>
            )}

            {publishMode === 'IMMEDIATE' && (
              <label className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={createConfirm}
                  onChange={(e) => setCreateConfirm(e.target.checked)}
                />
                <span>
                  I confirm this notice should be persisted as{' '}
                  <code className="font-mono font-semibold">PUBLISHED</code> immediately. Notices
                  cannot be edited or archived via API once created (<code className="font-mono">TD-SA11-002</code>).
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                disabled={creating}
                onClick={() => setIsCreateOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer disabled:opacity-50"
              >
                {creating ? 'Submitting...' : 'Create Notice'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Publish Confirmation Modal */}
      {publishTarget && (
        <Modal
          isOpen={Boolean(publishTarget)}
          onClose={() => {
            if (!publishing) {
              setPublishTarget(null);
              setPublishConfirm(false);
            }
          }}
          title="Confirm Publish Notice"
        >
          <div className="space-y-4 text-xs">
            <p className="text-foreground">
              Publish notice <strong>{publishTarget.title}</strong> (current status:{' '}
              <code className="font-mono">{publishTarget.status}</code>) to scope{' '}
              <code className="font-mono">{publishTarget.targetType}</code>?
            </p>
            <AlertBanner variant="warning" title="Important Delivery Notice">
              External email delivery is unconfirmed under{' '}
              <code className="font-mono">EMAIL_PROVIDER=dev</code> (<code className="font-mono">TD-SA11-001</code>).
              This UI blocks republishing already-published notices to prevent duplicate rows (<code className="font-mono">TD-SA11-002</code>).
            </AlertBanner>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={publishConfirm}
                onChange={(e) => setPublishConfirm(e.target.checked)}
              />
              <span>I confirm publishing this notice to the configured target audience.</span>
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                disabled={publishing}
                onClick={() => {
                  setPublishTarget(null);
                  setPublishConfirm(false);
                }}
                className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={publishing || !publishConfirm}
                onClick={() => void handleConfirmPublish()}
                className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer disabled:opacity-50"
              >
                {publishing ? 'Publishing...' : 'Confirm Publish'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Deliveries & Acknowledgements Inspection Modal */}
      {inspectNotice && (
        <Modal
          isOpen={Boolean(inspectNotice)}
          onClose={() => {
            inspectAbortRef.current?.abort();
            setInspectNotice(null);
            setInspectDetail(null);
          }}
          title={`Deliveries & Acknowledgements — ${inspectNotice.title}`}
        >
          <div className="space-y-4 text-xs max-h-[70vh] overflow-y-auto pr-1">
            {inspectError && (
              <AuditErrorBanner
                error={inspectError}
                onRetry={() => void openDeliveriesModal(inspectNotice)}
              />
            )}
            {inspectLoading ? (
              <TableSkeleton rows={3} cols={3} />
            ) : inspectDetail ? (
              <>
                <AlertBanner variant="warning" title="Honest Delivery Interpretation">
                  Raw <code className="font-mono">DELIVERED</code> rows from backend{' '}
                  <code className="font-mono">platform_notice_deliveries</code> are relabeled below
                  because no external delivery receipt telemetry exists (<code className="font-mono">TD-SA11-001</code>).
                  Email recipient addresses are masked client-side.
                </AlertBanner>

                <div className="space-y-2">
                  <h3 className="font-semibold text-foreground">
                    Delivery Records ({inspectDetail.deliveries.length})
                  </h3>
                  {inspectDetail.deliveries.length === 0 ? (
                    <p className="text-muted-foreground">No delivery rows recorded for this notice.</p>
                  ) : (
                    <div className="divide-y divide-border border border-border rounded-lg">
                      {inspectDetail.deliveries.map((d) => {
                        const interp = interpretNoticeDeliveryStatus(d.channel, d.rawStatus);
                        return (
                          <div key={d.id} className="p-3 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <Badge variant="neutral" size="sm">{d.channel}</Badge>
                                <Badge
                                  variant={
                                    interp.tone === 'error'
                                      ? 'error'
                                      : interp.tone === 'warning'
                                        ? 'warning'
                                        : interp.tone === 'info'
                                          ? 'info'
                                          : 'neutral'
                                  }
                                  size="sm"
                                >
                                  {interp.label}
                                </Badge>
                              </div>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {formatDate(d.createdAt)}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground">{interp.explanation}</p>
                            <div className="flex flex-wrap gap-x-4 text-[11px] font-mono text-muted-foreground">
                              <span>Recipient: {d.recipientMasked}</span>
                              {d.tenantId && <span>Tenant: {d.tenantId.slice(0, 8)}…</span>}
                              <span>Backend Raw: {d.rawStatus}</span>
                            </div>
                            {d.errorMessage && (
                              <p className="text-[11px] text-rose-600 dark:text-rose-400">
                                <AlertTriangle className="w-3 h-3 inline mr-1" aria-hidden="true" />
                                {d.errorMessage}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <h3 className="font-semibold text-foreground">
                    Acknowledgements ({inspectDetail.acknowledgements.length})
                  </h3>
                  {inspectDetail.acknowledgements.length === 0 ? (
                    <p className="text-muted-foreground">No acknowledgements recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-border border border-border rounded-lg">
                      {inspectDetail.acknowledgements.map((ack) => (
                        <div key={ack.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                          <span>
                            {ack.actorPool} • Actor {ack.actorUserId.slice(0, 8)}…
                            {ack.tenantId ? ` • Tenant ${ack.tenantId.slice(0, 8)}…` : ''}
                          </span>
                          <span className="text-muted-foreground">
                            {formatDate(ack.acknowledgedAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </Modal>
      )}
    </div>
  );
}
