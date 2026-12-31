'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Building2,
  Clock,
  ExternalLink,
  Eye,
  History,
  Info,
  KeyRound,
  Lock,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import {
  platformSupportApi,
  type PlatformSupportTicketDetailDto,
  type SupportAccessGrantDto,
  type TenantInspectionViaTicketDto,
} from '@/lib/api/platformSupportApi';
import {
  SUPPORT_CONSEQUENTIAL_STATUS_SET,
  SUPPORT_NO_EMAIL_DISPATCH_NOTICE,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  VERIFIED_TENANT_PERMISSION_PRESETS,
  evaluateInformationalSlaTimestamps,
  evaluateSupportGrantDisplayState,
  extractSafeSupportDetailEntries,
  humanizeSupportEnum,
  isSensitiveSupportPermission,
  isValidUuid,
  resolveGrantBindingStatus,
  sanitizeSupportError,
  sanitizeSupportText,
  shortSupportId,
  validateGrantPermissionKey,
  type PlatformSupportTicketPriority,
  type PlatformSupportTicketStatus,
  type SanitizedSupportError,
} from '@/lib/support/supportManagement';
import { formatDate } from '@/lib/utils/formatters';
import { SupportErrorBanner } from './SupportErrorBanner';

export interface SupportActorLookupItem {
  id: string;
  label: string;
  role?: string;
}

interface SupportTicketDetailModalProps {
  ticketId: string;
  organizationNameFallback?: string;
  grants: SupportAccessGrantDto[];
  operatorLookup: ReadonlyMap<string, SupportActorLookupItem>;
  operatorOptions: SupportActorLookupItem[];
  currentUserId: string;
  canManageTickets: boolean;
  canEscalateTickets: boolean;
  canManageInternalNotes: boolean;
  canRequestGrant: boolean;
  canApproveGrant: boolean;
  canRevokeGrant: boolean;
  canUseTenantAccess: boolean;
  onClose: () => void;
  onMutated: () => void;
  onRequestGrantForTicket: (params: {
    tenantId: string;
    ticketNumber: string;
  }) => void;
  onOpenRevokeGrant: (grant: SupportAccessGrantDto) => void;
}

function statusBadgeClass(status: string): string {
  switch (status.toUpperCase()) {
    case 'OPEN':
      return 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20';
    case 'IN_PROGRESS':
      return 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/20';
    case 'WAITING_ON_TENANT':
      return 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20';
    case 'ESCALATED':
      return 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20';
    case 'RESOLVED':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20';
    case 'CLOSED':
      return 'bg-muted text-muted-foreground border-border';
    case 'REOPENED':
      return 'bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/20';
    default:
      return 'bg-muted text-muted-foreground border-border';
  }
}

function priorityBadgeClass(priority: string): string {
  switch (priority.toUpperCase()) {
    case 'CRITICAL':
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
    case 'URGENT':
      return 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30';
    case 'HIGH':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
    case 'MEDIUM':
      return 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20';
    default:
      return 'bg-muted text-muted-foreground border-border';
  }
}

export function SupportTicketDetailModal({
  ticketId,
  organizationNameFallback,
  grants,
  operatorLookup,
  operatorOptions,
  currentUserId,
  canManageTickets,
  canEscalateTickets,
  canManageInternalNotes,
  canRequestGrant,
  canApproveGrant,
  canRevokeGrant,
  canUseTenantAccess,
  onClose,
  onMutated,
  onRequestGrantForTicket,
  onOpenRevokeGrant,
}: SupportTicketDetailModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y(true, onClose, dialogRef);

  const [detail, setDetail] = useState<PlatformSupportTicketDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<SanitizedSupportError | null>(null);
  const [actionError, setActionError] = useState<SanitizedSupportError | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Lifecycle edit state
  const [nextStatus, setNextStatus] = useState<PlatformSupportTicketStatus>('OPEN');
  const [nextPriority, setNextPriority] = useState<PlatformSupportTicketPriority>('MEDIUM');
  const [nextAssignedTo, setNextAssignedTo] = useState<string>('');
  const [nextEscalatedTo, setNextEscalatedTo] = useState<string>('');
  const [nextGrantId, setNextGrantId] = useState<string>('');
  const [updateReason, setUpdateReason] = useState<string>('');
  const [confirmUpdate, setConfirmUpdate] = useState(false);
  const [updating, setUpdating] = useState(false);
  const updateLockRef = useRef(false);

  // Strictly separated composers
  const [composerMode, setComposerMode] = useState<'TENANT_VISIBLE' | 'INTERNAL_NOTE'>(
    'TENANT_VISIBLE'
  );
  const [replyBody, setReplyBody] = useState('');
  const [internalNoteBody, setInternalNoteBody] = useState('');
  const [confirmMessage, setConfirmMessage] = useState(false);
  const [sendingMessage, setSendingMessage] = useState(false);
  const messageLockRef = useRef(false);

  // Controlled tenant inspection state (single-shot snapshot; never a persistent server session)
  const [inspectPermission, setInspectPermission] = useState<string>('organization.view');
  const [inspectCampusId, setInspectCampusId] = useState<string>('');
  const [inspecting, setInspecting] = useState(false);
  const inspectLockRef = useRef(false);
  const [inspectionSnapshot, setInspectionSnapshot] =
    useState<TenantInspectionViaTicketDto | null>(null);
  const [inspectionError, setInspectionError] = useState<SanitizedSupportError | null>(null);

  const [detailReloadKey, setDetailReloadKey] = useState(0);

  const loadDetail = useCallback(async () => {
    setDetailReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        const res = await platformSupportApi.getTicketDetail(ticketId);
        if (cancelled) return;
        setDetail(res.data);
        setLoadError(null);
        const t = res.data.ticket;
        setNextStatus(
          (SUPPORT_TICKET_STATUSES.includes(t.status as PlatformSupportTicketStatus)
            ? t.status
            : 'OPEN') as PlatformSupportTicketStatus
        );
        setNextPriority(
          (SUPPORT_TICKET_PRIORITIES.includes(t.priority as PlatformSupportTicketPriority)
            ? t.priority
            : 'MEDIUM') as PlatformSupportTicketPriority
        );
        setNextAssignedTo(t.assignedTo || '');
        setNextEscalatedTo(t.escalatedTo || '');
        setNextGrantId(t.supportAccessGrantId || '');
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            sanitizeSupportError(err, 'Failed to load support ticket details.')
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [ticketId, detailReloadKey]);

  const formatActor = useCallback(
    (id: string | null | undefined, pool?: string) => {
      if (!id) return 'Unassigned';
      if (pool === 'TENANT') return `Tenant User ${shortSupportId(id)}`;
      const found = operatorLookup.get(id);
      return found ? `${found.label} (${shortSupportId(id)})` : shortSupportId(id);
    },
    [operatorLookup]
  );

  const tenantGrants = useMemo(() => {
    if (!detail) return [];
    return grants.filter((g) => g.targetTenantId === detail.ticket.tenantId);
  }, [detail, grants]);

  const availableInspectPermissions = useMemo(() => {
    const keys = new Set<string>(VERIFIED_TENANT_PERMISSION_PRESETS.map((p) => p.key));
    for (const g of tenantGrants) {
      if (g.supportUserId.toLowerCase() === currentUserId.toLowerCase()) {
        for (const p of g.allowedPermissions) {
          keys.add(p);
        }
      }
    }
    return Array.from(keys).sort();
  }, [tenantGrants, currentUserId]);

  const publicMessages = useMemo(
    () => (detail?.messages ?? []).filter((m) => m.visibility === 'TENANT_VISIBLE'),
    [detail]
  );
  const internalMessages = useMemo(
    () => (detail?.messages ?? []).filter((m) => m.visibility === 'INTERNAL_NOTE'),
    [detail]
  );

  const metadataEntries = useMemo(
    () => extractSafeSupportDetailEntries(detail?.ticket.metadata, 10),
    [detail]
  );

  const slaInfo = useMemo(() => {
    if (!detail) return null;
    return evaluateInformationalSlaTimestamps(detail.ticket);
  }, [detail]);

  const inspectionBinding = useMemo(() => {
    if (!detail || !inspectionSnapshot) return null;
    return resolveGrantBindingStatus({
      ticketNumber: detail.ticket.ticketNumber,
      linkedGrantId: detail.ticket.supportAccessGrantId,
      inspectedGrantId: inspectionSnapshot.grantId,
      grants: tenantGrants,
    });
  }, [detail, inspectionSnapshot, tenantGrants]);

  const inspectedGrantRow = useMemo(() => {
    if (!inspectionSnapshot) return null;
    return tenantGrants.find((g) => g.id === inspectionSnapshot.grantId) ?? null;
  }, [inspectionSnapshot, tenantGrants]);

  const hasStatusChange = detail ? nextStatus !== detail.ticket.status : false;
  const hasEscalationChange = detail
    ? nextStatus === 'ESCALATED' && detail.ticket.status !== 'ESCALATED'
      ? true
      : (nextEscalatedTo || null) !== (detail.ticket.escalatedTo || null)
    : false;
  const hasUpdateChange = detail
    ? hasStatusChange ||
      nextPriority !== detail.ticket.priority ||
      (nextAssignedTo || null) !== (detail.ticket.assignedTo || null) ||
      (nextEscalatedTo || null) !== (detail.ticket.escalatedTo || null) ||
      (nextGrantId || null) !== (detail.ticket.supportAccessGrantId || null)
    : false;

  const isConsequentialUpdate =
    (hasStatusChange && SUPPORT_CONSEQUENTIAL_STATUS_SET.has(nextStatus)) ||
    hasEscalationChange ||
    (detail ? (nextAssignedTo || null) !== (detail.ticket.assignedTo || null) : false) ||
    (detail ? (nextGrantId || null) !== (detail.ticket.supportAccessGrantId || null) : false);

  const handleUpdateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !canManageTickets || updateLockRef.current) return;
    setActionError(null);
    setActionNotice(null);

    if (!hasUpdateChange) {
      setActionError(
        sanitizeSupportError('No changes detected on this support ticket.')
      );
      return;
    }
    if (hasEscalationChange && !canEscalateTickets) {
      setActionError(
        sanitizeSupportError(
          'Escalating tickets requires the support.tickets.escalate permission.'
        )
      );
      return;
    }
    const trimmedAssigned = nextAssignedTo.trim();
    if (trimmedAssigned && !isValidUuid(trimmedAssigned)) {
      setActionError(sanitizeSupportError('Assigned operator ID must be a valid UUID.'));
      return;
    }
    const trimmedEscalated = nextEscalatedTo.trim();
    if (trimmedEscalated && !isValidUuid(trimmedEscalated)) {
      setActionError(sanitizeSupportError('Escalated operator ID must be a valid UUID.'));
      return;
    }
    const trimmedGrant = nextGrantId.trim();
    if (trimmedGrant && !isValidUuid(trimmedGrant)) {
      setActionError(sanitizeSupportError('Linked grant ID must be a valid UUID.'));
      return;
    }
    const trimmedReason = updateReason.trim();
    if (isConsequentialUpdate && trimmedReason.length < 3) {
      setActionError(
        sanitizeSupportError(
          'Provide a rationale (at least 3 characters) for status escalation, resolution, closure, reopen, reassignment, or grant-link updates.'
        )
      );
      return;
    }
    if (!confirmUpdate) {
      setActionError(
        sanitizeSupportError('Confirm the update before applying ticket changes.')
      );
      return;
    }

    updateLockRef.current = true;
    setUpdating(true);
    try {
      const patch: Record<string, string | null | undefined> = {};
      if (nextStatus !== detail.ticket.status) patch.status = nextStatus;
      if (nextPriority !== detail.ticket.priority) patch.priority = nextPriority;
      if ((trimmedAssigned || null) !== (detail.ticket.assignedTo || null)) {
        patch.assignedTo = trimmedAssigned || null;
      }
      if ((trimmedEscalated || null) !== (detail.ticket.escalatedTo || null)) {
        patch.escalatedTo = trimmedEscalated || null;
      }
      if ((trimmedGrant || null) !== (detail.ticket.supportAccessGrantId || null)) {
        patch.supportAccessGrantId = trimmedGrant || null;
      }
      if (trimmedReason) {
        patch.reason = trimmedReason;
      }

      await platformSupportApi.updateTicket(detail.ticket.id, patch);
      setUpdateReason('');
      setConfirmUpdate(false);
      setActionNotice('Ticket updated and authoritative details reloaded.');
      await loadDetail();
      onMutated();
    } catch (err) {
      setActionError(sanitizeSupportError(err, 'Failed to update support ticket.'));
    } finally {
      updateLockRef.current = false;
      setUpdating(false);
    }
  };

  const handleSendMessage = async (
    visibility: 'TENANT_VISIBLE' | 'INTERNAL_NOTE',
    e: React.FormEvent
  ) => {
    e.preventDefault();
    if (!detail || messageLockRef.current) return;
    setActionError(null);
    setActionNotice(null);

    if (!canManageTickets) {
      setActionError(sanitizeSupportError('Requires support.tickets.manage.'));
      return;
    }
    if (visibility === 'INTERNAL_NOTE' && !canManageInternalNotes) {
      setActionError(
        sanitizeSupportError('Internal notes require support.internal_notes.manage.')
      );
      return;
    }
    const body = (visibility === 'INTERNAL_NOTE' ? internalNoteBody : replyBody).trim();
    if (!body) {
      setActionError(sanitizeSupportError('Message body cannot be empty.'));
      return;
    }
    if (!confirmMessage) {
      setActionError(
        sanitizeSupportError(
          visibility === 'INTERNAL_NOTE'
            ? 'Confirm that this entry is an internal-only note.'
            : 'Confirm that this reply is visible to the tenant portal.'
        )
      );
      return;
    }

    messageLockRef.current = true;
    setSendingMessage(true);
    try {
      await platformSupportApi.addTicketMessage(detail.ticket.id, {
        visibility,
        body,
      });
      if (visibility === 'INTERNAL_NOTE') {
        setInternalNoteBody('');
        setActionNotice('Internal support note recorded (never visible to tenant).');
      } else {
        setReplyBody('');
        setActionNotice(
          'Public reply recorded in the ticket conversation. No outbound email was dispatched.'
        );
      }
      setConfirmMessage(false);
      await loadDetail();
      onMutated();
    } catch (err) {
      setActionError(
        sanitizeSupportError(
          err,
          visibility === 'INTERNAL_NOTE'
            ? 'Failed to add internal note.'
            : 'Failed to submit public reply.'
        )
      );
    } finally {
      messageLockRef.current = false;
      setSendingMessage(false);
    }
  };

  const handleInspectTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !canUseTenantAccess || inspectLockRef.current) return;
    setInspectionError(null);

    const permKey = inspectPermission.trim().toLowerCase();
    const permErr = validateGrantPermissionKey(permKey);
    if (permErr) {
      setInspectionError(sanitizeSupportError(permErr));
      return;
    }
    const campusId = inspectCampusId.trim();
    if (campusId && !isValidUuid(campusId)) {
      setInspectionError(sanitizeSupportError('Campus ID must be a valid UUID.'));
      return;
    }

    inspectLockRef.current = true;
    setInspecting(true);
    try {
      const res = await platformSupportApi.inspectTenantViaTicketGrant(
        detail.ticket.id,
        campusId ? { permission: permKey, campusId } : { permission: permKey }
      );
      setInspectionSnapshot(res.data);
      await loadDetail();
      onMutated();
    } catch (err) {
      setInspectionSnapshot(null);
      setInspectionError(
        sanitizeSupportError(err, 'Controlled tenant inspection was denied.')
      );
    } finally {
      inspectLockRef.current = false;
      setInspecting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-background/80 backdrop-blur-xs overscroll-contain"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl border border-border bg-card shadow-2xl z-10 flex flex-col focus:outline-none overscroll-contain"
      >
        {/* Sticky Header */}
        <div className="sticky top-0 z-20 flex items-start justify-between gap-3 px-5 py-4 border-b border-border bg-card/95 backdrop-blur-xs">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id={titleId}
                className="text-base font-bold text-foreground font-mono"
              >
                {detail?.ticket.ticketNumber || 'Support Ticket'}
              </h2>
              {detail && (
                <>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClass(detail.ticket.status)}`}
                  >
                    {humanizeSupportEnum(detail.ticket.status)}
                  </span>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${priorityBadgeClass(detail.ticket.priority)}`}
                  >
                    Priority: {detail.ticket.priority}
                  </span>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border border-border bg-muted/60 text-muted-foreground">
                    Sev: {detail.ticket.severity}
                  </span>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border border-border bg-background text-muted-foreground">
                    {humanizeSupportEnum(detail.ticket.category)}
                  </span>
                </>
              )}
            </div>
            {detail && (
              <p className="text-sm font-semibold text-foreground break-words">
                {sanitizeSupportText(detail.ticket.subject)}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadDetail()}
              disabled={loading}
              aria-label="Refresh ticket details"
              className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close ticket details"
              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 text-xs">
          {loadError && (
            <SupportErrorBanner error={loadError} onRetry={() => void loadDetail()} />
          )}

          {actionError && <SupportErrorBanner error={actionError} />}

          {actionNotice && (
            <div
              role="status"
              className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 flex items-center gap-2"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{actionNotice}</span>
            </div>
          )}

          {/* Active Inspection Context Banner */}
          {inspectionSnapshot && detail && (
            <section
              aria-label="Active support inspection context"
              className="rounded-xl border-2 border-indigo-500/50 bg-indigo-50/70 dark:bg-indigo-950/30 p-4 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound
                    className="w-4 h-4 text-indigo-600 dark:text-indigo-400"
                    aria-hidden="true"
                  />
                  <span className="font-bold text-indigo-950 dark:text-indigo-100">
                    Support Grant Inspection Snapshot (Single-Shot Audited Read)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {inspectedGrantRow &&
                    evaluateSupportGrantDisplayState({
                      grant: inspectedGrantRow,
                      actorUserId: currentUserId,
                      canApprove: canApproveGrant,
                      canRevoke: canRevokeGrant,
                    }).canOfferRevoke && (
                      <button
                        type="button"
                        onClick={() => onOpenRevokeGrant(inspectedGrantRow)}
                        className="px-2.5 py-1 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-semibold hover:bg-rose-500/20 transition-colors"
                      >
                        Revoke Grant
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => setInspectionSnapshot(null)}
                    className="px-2.5 py-1 rounded-lg border border-indigo-500/40 bg-background text-indigo-900 dark:text-indigo-100 font-semibold hover:bg-muted transition-colors"
                  >
                    Clear Snapshot
                  </button>
                </div>
              </div>

              {inspectionBinding?.mismatchWarning && (
                <div className="p-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{inspectionBinding.mismatchWarning}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[11px]">
                <div className="p-2.5 rounded-lg bg-background/80 border border-border">
                  <span className="text-muted-foreground block">Target Tenant</span>
                  <span className="font-semibold text-foreground">
                    {inspectionSnapshot.tenant?.name || shortSupportId(detail.ticket.tenantId)}
                  </span>
                  {inspectionSnapshot.tenant && (
                    <span className="block font-mono text-[10px] text-muted-foreground">
                      {inspectionSnapshot.tenant.slug} •{' '}
                      {humanizeSupportEnum(inspectionSnapshot.tenant.lifecycleStatus)}
                    </span>
                  )}
                </div>
                <div className="p-2.5 rounded-lg bg-background/80 border border-border">
                  <span className="text-muted-foreground block">Ticket / Grant Ref</span>
                  <span className="font-mono font-semibold text-foreground">
                    {inspectionSnapshot.ticketNumber}
                  </span>
                  <span className="block font-mono text-[10px] text-muted-foreground">
                    Grant: {shortSupportId(inspectionSnapshot.grantId)}
                  </span>
                </div>
                <div className="p-2.5 rounded-lg bg-background/80 border border-border">
                  <span className="text-muted-foreground block">Grant Expiry & Sensitivity</span>
                  <span className="font-mono font-semibold text-foreground">
                    {formatDate(inspectionSnapshot.grantExpiresAt, true)}
                  </span>
                  <span className="block text-[10px] text-muted-foreground">
                    Scope: {inspectedGrantRow?.scope || 'TENANT'} • Sensitive:{' '}
                    {inspectionSnapshot.sensitivePermissionVerified ? 'Verified' : 'Standard'}
                  </span>
                </div>
                <div className="p-2.5 rounded-lg bg-background/80 border border-border sm:col-span-2 lg:col-span-3">
                  <span className="text-muted-foreground block">
                    Subscription Profile (Read-Only Summary)
                  </span>
                  {inspectionSnapshot.subscription ? (
                    <span className="font-mono text-foreground">
                      Plan: {inspectionSnapshot.subscription.planId} • Cycle:{' '}
                      {inspectionSnapshot.subscription.billingCycle}
                      {inspectionSnapshot.subscription.trialEndsAt
                        ? ` • Trial Ends: ${formatDate(inspectionSnapshot.subscription.trialEndsAt)}`
                        : ''}
                      {inspectionSnapshot.subscription.graceEndsAt
                        ? ` • Grace Ends: ${formatDate(inspectionSnapshot.subscription.graceEndsAt)}`
                        : ''}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">
                      No commercial subscription profile found.
                    </span>
                  )}
                </div>
              </div>

              <p className="text-[11px] text-muted-foreground">
                This backend endpoint performs a stateless, single-shot audited read (no persistent
                inspection session is opened on the server). Clearing this snapshot removes the
                data from your browser view only.
              </p>
            </section>
          )}

          {loading && !detail ? (
            <div className="py-12 text-center text-muted-foreground">
              Loading authoritative ticket record…
            </div>
          ) : detail ? (
            <>
              {/* Overview & Description */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 space-y-3">
                  <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-2">
                    <h3 className="font-semibold text-foreground">Description</h3>
                    <p className="whitespace-pre-wrap break-words leading-relaxed text-foreground/90">
                      {sanitizeSupportText(detail.ticket.description || '—', {
                        preserveNewlines: true,
                      })}
                    </p>
                  </div>

                  {/* Metadata & CSAT (read-only) */}
                  <div className="rounded-xl border border-border bg-background p-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-[11px]">
                    <div>
                      <span className="text-muted-foreground block">Organization</span>
                      <Link
                        href={`/organizations/${encodeURIComponent(detail.ticket.tenantId)}`}
                        className="font-semibold text-primary hover:underline inline-flex items-center gap-1"
                      >
                        <Building2 className="w-3 h-3" aria-hidden="true" />
                        {organizationNameFallback || shortSupportId(detail.ticket.tenantId)}
                        <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                      </Link>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">Requester</span>
                      <span className="font-medium text-foreground break-all">
                        {detail.ticket.requesterEmail
                          ? sanitizeSupportText(detail.ticket.requesterEmail)
                          : shortSupportId(detail.ticket.createdByUserId)}
                      </span>
                      {detail.ticket.createdByPool && (
                        <span className="block text-[10px] text-muted-foreground font-mono">
                          Pool: {detail.ticket.createdByPool}
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="text-muted-foreground block">Assigned Operator</span>
                      <span className="font-medium text-foreground">
                        {formatActor(detail.ticket.assignedTo, 'PLATFORM')}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">Escalated To</span>
                      <span className="font-medium text-foreground">
                        {detail.ticket.escalatedTo
                          ? formatActor(detail.ticket.escalatedTo, 'PLATFORM')
                          : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">Created / Updated</span>
                      <span className="font-mono text-foreground block">
                        {formatDate(detail.ticket.createdAt, true)}
                      </span>
                      <span className="font-mono text-muted-foreground block">
                        {formatDate(detail.ticket.updatedAt, true)}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">Reopened / Grant Link</span>
                      <span className="text-foreground block">
                        Reopened: {detail.ticket.reopenedCount ?? 0}
                      </span>
                      <span className="font-mono text-muted-foreground block">
                        Grant:{' '}
                        {detail.ticket.supportAccessGrantId
                          ? shortSupportId(detail.ticket.supportAccessGrantId)
                          : 'None'}
                      </span>
                    </div>
                  </div>

                  {detail.ticket.csatScore != null && (
                    <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 flex items-start gap-2.5 text-[11px]">
                      <Star
                        className="w-4 h-4 text-amber-500 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div>
                        <span className="font-semibold text-foreground">
                          Tenant CSAT Rating (Read-Only): {detail.ticket.csatScore} / 5
                        </span>
                        {detail.ticket.csatComment && (
                          <p className="text-muted-foreground mt-0.5 whitespace-pre-wrap break-words">
                            {sanitizeSupportText(detail.ticket.csatComment, {
                              preserveNewlines: true,
                            })}
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {metadataEntries.length > 0 && (
                    <div className="rounded-xl border border-border bg-muted/10 p-3 space-y-1.5">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Sanitized Ticket Metadata
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {metadataEntries.map((entry) => (
                          <span
                            key={entry.key}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-background border border-border font-mono text-[10px]"
                          >
                            <span className="text-muted-foreground">{entry.key}:</span>
                            <span className="text-foreground">{entry.value}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Right Column: Informational SLA Timestamps */}
                <div className="space-y-3">
                  <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-semibold text-foreground flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                        SLA Timestamps
                      </h3>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20">
                        Informational
                      </span>
                    </div>
                    {slaInfo && (
                      <>
                        <p className="text-[11px] font-medium text-foreground">{slaInfo.label}</p>
                        <dl className="space-y-1.5 text-[11px]">
                          <div className="flex justify-between gap-2">
                            <dt className="text-muted-foreground">First Response Due</dt>
                            <dd className="font-mono text-right">
                              {slaInfo.firstResponseDueAt
                                ? formatDate(slaInfo.firstResponseDueAt, true)
                                : '—'}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-2">
                            <dt className="text-muted-foreground">First Responded</dt>
                            <dd className="font-mono text-right">
                              {slaInfo.firstRespondedAt
                                ? formatDate(slaInfo.firstRespondedAt, true)
                                : 'Not yet'}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-2">
                            <dt className="text-muted-foreground">Resolution Due</dt>
                            <dd className="font-mono text-right">
                              {slaInfo.resolutionDueAt
                                ? formatDate(slaInfo.resolutionDueAt, true)
                                : '—'}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-2">
                            <dt className="text-muted-foreground">Resolved At</dt>
                            <dd className="font-mono text-right">
                              {slaInfo.resolvedAt
                                ? formatDate(slaInfo.resolvedAt, true)
                                : '—'}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-2">
                            <dt className="text-muted-foreground">Closed At</dt>
                            <dd className="font-mono text-right">
                              {detail.ticket.closedAt
                                ? formatDate(detail.ticket.closedAt, true)
                                : '—'}
                            </dd>
                          </div>
                        </dl>
                        <p className="text-[10px] text-muted-foreground leading-relaxed pt-1 border-t border-border/60">
                          Backend supplies due timestamps only — no authoritative SLA breach flag is
                          returned on ticket endpoints. Overdue cues compare against your browser
                          clock and are informational only.
                        </p>
                      </>
                    )}
                  </div>

                  {/* Quick Related Grants */}
                  <div className="rounded-xl border border-border bg-background p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-semibold text-foreground flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                        Tenant Grants ({tenantGrants.length})
                      </h3>
                      {canRequestGrant && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestGrantForTicket({
                              tenantId: detail.ticket.tenantId,
                              ticketNumber: detail.ticket.ticketNumber,
                            })
                          }
                          className="text-[10px] font-semibold text-primary hover:underline"
                        >
                          + Request Grant
                        </button>
                      )}
                    </div>
                    {tenantGrants.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground">
                        No support access grants loaded for this tenant.
                      </p>
                    ) : (
                      <ul className="space-y-1.5 text-[11px]">
                        {tenantGrants.slice(0, 5).map((g) => (
                          <li
                            key={g.id}
                            className="p-2 rounded-lg border border-border bg-muted/20 space-y-0.5"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono font-semibold">
                                {shortSupportId(g.id)}
                              </span>
                              <span className="text-[10px] font-semibold uppercase">
                                {g.status}
                              </span>
                            </div>
                            <p className="text-[10px] text-muted-foreground truncate">
                              Ref: {g.ticketReference} • {g.scope} • Uses: {g.useCount}
                            </p>
                            <p className="text-[10px] font-mono text-muted-foreground">
                              Exp: {formatDate(g.expiresAt, true)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>

              {/* Controlled Tenant Inspection (`inspectTenantViaTicketGrant`) */}
              <section className="rounded-xl border border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-950/15 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-foreground flex items-center gap-1.5">
                      <Eye className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                      Controlled Tenant Inspection
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Calls <code className="font-mono">GET /support/tickets/:id/inspect</code>{' '}
                      with an explicit registered tenant permission key. Requires an active,
                      approved, non-expired support access grant assigned to your account.
                    </p>
                  </div>
                  <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-background border border-border">
                    support.tenant_access.use
                  </span>
                </div>

                {inspectionError && <SupportErrorBanner error={inspectionError} />}

                {!canUseTenantAccess ? (
                  <div className="p-3 rounded-lg bg-muted/40 border border-border text-[11px] text-muted-foreground">
                    Your account does not hold <code className="font-mono">support.tenant_access.use</code>.
                    Under separation of duties, ticket viewing or grant approval does not confer
                    tenant inspection access.
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => void handleInspectTenant(e)}
                    className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
                  >
                    <label className="space-y-1">
                      <span className="font-medium text-foreground">
                        Required Tenant Permission
                      </span>
                      <select
                        value={inspectPermission}
                        onChange={(e) => setInspectPermission(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-mono"
                      >
                        {availableInspectPermissions.map((perm) => (
                          <option key={perm} value={perm}>
                            {perm}
                            {isSensitiveSupportPermission(perm) ? ' (sensitive)' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-foreground">
                        Campus ID (optional, required for CAMPUS grants)
                      </span>
                      <input
                        type="text"
                        value={inspectCampusId}
                        onChange={(e) => setInspectCampusId(e.target.value)}
                        placeholder="UUID for campus-scoped grant"
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-mono"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={inspecting}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                    >
                      <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                      {inspecting ? 'Verifying Grant…' : 'Run Audited Inspection'}
                    </button>
                  </form>
                )}

                {isSensitiveSupportPermission(inspectPermission) && (
                  <div className="p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200 text-[11px] flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Sensitive domain permission selected. The backend verifies that{' '}
                      <code className="font-mono">{inspectPermission}</code> is explicitly listed
                      on the active support access grant.
                    </span>
                  </div>
                )}

                <p className="text-[10px] text-muted-foreground">
                  Each inspection increments the grant&apos;s <code className="font-mono">useCount</code>{' '}
                  and logs <code className="font-mono">SUPPORT_ACCESS_USED</code> +{' '}
                  <code className="font-mono">JIT_SUPPORT_INSPECTION</code>. Explicit{' '}
                  <code className="font-mono">?permission=</code> is always sent to avoid backend
                  default bug <code className="font-mono">TD-SA09-001</code>.
                </p>
              </section>

              {/* Lifecycle & Management Form */}
              <section className="rounded-xl border border-border bg-background p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold text-foreground">
                    Ticket Lifecycle, Priority &amp; Assignment
                  </h3>
                  <span className="text-[10px] text-muted-foreground">
                    Category &amp; severity are immutable after creation (backend schema).
                  </span>
                </div>

                {!canManageTickets ? (
                  <p className="text-[11px] text-muted-foreground">
                    Read-only view — updating tickets requires{' '}
                    <code className="font-mono">support.tickets.manage</code>.
                  </p>
                ) : (
                  <form onSubmit={(e) => void handleUpdateTicket(e)} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <label className="space-y-1">
                        <span className="font-medium text-foreground">Status</span>
                        <select
                          value={nextStatus}
                          onChange={(e) =>
                            setNextStatus(e.target.value as PlatformSupportTicketStatus)
                          }
                          className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                        >
                          {SUPPORT_TICKET_STATUSES.map((st) => (
                            <option
                              key={st}
                              value={st}
                              disabled={
                                st === 'ESCALATED' &&
                                detail.ticket.status !== 'ESCALATED' &&
                                !canEscalateTickets
                              }
                            >
                              {humanizeSupportEnum(st)}
                              {st === 'ESCALATED' && !canEscalateTickets
                                ? ' (requires support.tickets.escalate)'
                                : ''}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="font-medium text-foreground">Priority</span>
                        <select
                          value={nextPriority}
                          onChange={(e) =>
                            setNextPriority(e.target.value as PlatformSupportTicketPriority)
                          }
                          className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                        >
                          {SUPPORT_TICKET_PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="font-medium text-foreground">Assigned Operator</span>
                        {operatorOptions.length > 0 ? (
                          <select
                            value={nextAssignedTo}
                            onChange={(e) => setNextAssignedTo(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                          >
                            <option value="">Unassigned</option>
                            {operatorOptions.map((op) => (
                              <option key={op.id} value={op.id}>
                                {op.label}
                                {op.role ? ` (${op.role})` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={nextAssignedTo}
                            onChange={(e) => setNextAssignedTo(e.target.value)}
                            placeholder="Operator UUID (or blank to unassign)"
                            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-mono"
                          />
                        )}
                      </label>

                      <label className="space-y-1">
                        <span className="font-medium text-foreground">
                          Escalated To Operator
                        </span>
                        {operatorOptions.length > 0 ? (
                          <select
                            value={nextEscalatedTo}
                            onChange={(e) => setNextEscalatedTo(e.target.value)}
                            disabled={!canEscalateTickets}
                            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs disabled:opacity-50"
                          >
                            <option value="">None</option>
                            {operatorOptions.map((op) => (
                              <option key={op.id} value={op.id}>
                                {op.label}
                                {op.role ? ` (${op.role})` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={nextEscalatedTo}
                            onChange={(e) => setNextEscalatedTo(e.target.value)}
                            disabled={!canEscalateTickets}
                            placeholder="Escalation target UUID"
                            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-mono disabled:opacity-50"
                          />
                        )}
                      </label>

                      <label className="space-y-1">
                        <span className="font-medium text-foreground">
                          Linked Support Access Grant
                        </span>
                        <select
                          value={nextGrantId}
                          onChange={(e) => setNextGrantId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-mono"
                        >
                          <option value="">None</option>
                          {tenantGrants.map((g) => (
                            <option key={g.id} value={g.id}>
                              {shortSupportId(g.id)} • {g.status} • {g.ticketReference}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="font-medium text-foreground">
                          Rationale{isConsequentialUpdate ? ' *' : ' (optional)'}
                        </span>
                        <input
                          type="text"
                          value={updateReason}
                          onChange={(e) => setUpdateReason(e.target.value)}
                          maxLength={500}
                          placeholder="Reason recorded on ticket event timeline"
                          className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                        />
                      </label>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-start gap-2 text-[11px] text-foreground">
                        <input
                          type="checkbox"
                          checked={confirmUpdate}
                          onChange={(e) => setConfirmUpdate(e.target.checked)}
                          className="mt-0.5 rounded border-border"
                        />
                        <span>
                          I confirm these updates are accurate. (No optimistic state change or
                          auto-retry; backend remains authoritative.)
                        </span>
                      </label>
                      <button
                        type="submit"
                        disabled={updating || !hasUpdateChange || !confirmUpdate}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity"
                      >
                        {updating ? 'Applying…' : 'Apply Ticket Changes'}
                      </button>
                    </div>
                  </form>
                )}
              </section>

              {/* Public Replies & Internal Notes (Strictly Separated) */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Public Replies Column */}
                <div className="rounded-xl border border-blue-500/30 bg-background p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold text-foreground flex items-center gap-1.5">
                      <MessageSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                      Public Replies ({publicMessages.length})
                    </h3>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20">
                      TENANT VISIBLE
                    </span>
                  </div>

                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {publicMessages.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground py-3">
                        No public replies recorded yet.
                      </p>
                    ) : (
                      publicMessages.map((msg) => (
                        <article
                          key={msg.id}
                          className="p-3 rounded-lg border border-blue-500/20 bg-blue-50/40 dark:bg-blue-950/15 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                            <span className="font-semibold text-foreground">
                              {formatActor(msg.senderUserId, msg.senderPool)}
                            </span>
                            <span className="font-mono">
                              {formatDate(msg.createdAt, true)}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap break-words text-foreground leading-relaxed">
                            {sanitizeSupportText(msg.body, { preserveNewlines: true })}
                          </p>
                        </article>
                      ))
                    )}
                  </div>
                </div>

                {/* Internal Notes Column */}
                <div className="rounded-xl border border-amber-500/40 bg-amber-50/30 dark:bg-amber-950/10 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold text-foreground flex items-center gap-1.5">
                      <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                      Internal Support Notes ({internalMessages.length})
                    </h3>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-500/30">
                      INTERNAL ONLY
                    </span>
                  </div>

                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {internalMessages.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground py-3">
                        No internal notes recorded yet.
                      </p>
                    ) : (
                      internalMessages.map((msg) => (
                        <article
                          key={msg.id}
                          className="p-3 rounded-lg border border-amber-500/30 bg-background space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                            <span className="font-semibold text-amber-900 dark:text-amber-200">
                              {formatActor(msg.senderUserId, msg.senderPool)}
                            </span>
                            <span className="font-mono">
                              {formatDate(msg.createdAt, true)}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap break-words text-foreground leading-relaxed">
                            {sanitizeSupportText(msg.body, { preserveNewlines: true })}
                          </p>
                        </article>
                      ))
                    )}
                  </div>
                </div>
              </section>

              {/* Strictly Separated Message Composer */}
              {canManageTickets && (
                <section className="rounded-xl border border-border bg-background p-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setComposerMode('TENANT_VISIBLE');
                        setConfirmMessage(false);
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        composerMode === 'TENANT_VISIBLE'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-background text-foreground border-border hover:bg-muted'
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                      Public Reply (Tenant Visible)
                    </button>
                    {canManageInternalNotes && (
                      <button
                        type="button"
                        onClick={() => {
                          setComposerMode('INTERNAL_NOTE');
                          setConfirmMessage(false);
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                          composerMode === 'INTERNAL_NOTE'
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-background text-foreground border-border hover:bg-muted'
                        }`}
                      >
                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        Internal Note (Operators Only)
                      </button>
                    )}
                  </div>

                  {composerMode === 'TENANT_VISIBLE' ? (
                    <form
                      onSubmit={(e) => void handleSendMessage('TENANT_VISIBLE', e)}
                      className="space-y-2.5"
                    >
                      <div className="p-2.5 rounded-lg border border-blue-500/20 bg-blue-500/5 text-[11px] text-blue-900 dark:text-blue-200 flex items-start gap-2">
                        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{SUPPORT_NO_EMAIL_DISPATCH_NOTICE}</span>
                      </div>
                      <label className="block space-y-1">
                        <span className="font-medium text-foreground">
                          Public Reply Message (visible to tenant)
                        </span>
                        <textarea
                          rows={3}
                          maxLength={5000}
                          value={replyBody}
                          onChange={(e) => setReplyBody(e.target.value)}
                          placeholder="Write a tenant-visible response. Do not include secrets or internal notes."
                          className="w-full px-3 py-2 rounded-lg border border-blue-500/40 bg-background text-foreground text-xs"
                        />
                      </label>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-[11px]">
                          <input
                            type="checkbox"
                            checked={confirmMessage}
                            onChange={(e) => setConfirmMessage(e.target.checked)}
                            className="rounded border-border"
                          />
                          <span>I confirm this reply is safe for the tenant portal.</span>
                        </label>
                        <button
                          type="submit"
                          disabled={sendingMessage || !replyBody.trim() || !confirmMessage}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
                        >
                          <Send className="w-3.5 h-3.5" aria-hidden="true" />
                          {sendingMessage ? 'Sending…' : 'Post Public Reply'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <form
                      onSubmit={(e) => void handleSendMessage('INTERNAL_NOTE', e)}
                      className="space-y-2.5"
                    >
                      <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-950 dark:text-amber-200 flex items-start gap-2">
                        <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          Internal notes are saved with <code className="font-mono">visibility: INTERNAL_NOTE</code>{' '}
                          and blocked from tenant APIs by query filtering and PostgreSQL RLS. They
                          do not change first-response timestamps or ticket status.
                        </span>
                      </div>
                      <label className="block space-y-1">
                        <span className="font-medium text-foreground">
                          Internal Support Note (never visible to tenant)
                        </span>
                        <textarea
                          rows={3}
                          maxLength={5000}
                          value={internalNoteBody}
                          onChange={(e) => setInternalNoteBody(e.target.value)}
                          placeholder="Internal investigation notes (do not paste credentials or tokens)."
                          className="w-full px-3 py-2 rounded-lg border border-amber-500/40 bg-background text-foreground text-xs"
                        />
                      </label>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-[11px]">
                          <input
                            type="checkbox"
                            checked={confirmMessage}
                            onChange={(e) => setConfirmMessage(e.target.checked)}
                            className="rounded border-border"
                          />
                          <span>I confirm this is an internal-only operator note.</span>
                        </label>
                        <button
                          type="submit"
                          disabled={
                            sendingMessage || !internalNoteBody.trim() || !confirmMessage
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 disabled:opacity-50 transition-colors"
                        >
                          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                          {sendingMessage ? 'Saving…' : 'Save Internal Note'}
                        </button>
                      </div>
                    </form>
                  )}
                </section>
              )}

              {/* Event / Audit Timeline */}
              <section className="rounded-xl border border-border bg-muted/15 p-4 space-y-2.5">
                <h3 className="font-semibold text-foreground flex items-center gap-1.5">
                  <History className="w-4 h-4 text-primary" aria-hidden="true" />
                  Ticket Event Timeline ({detail.events.length})
                </h3>
                {detail.events.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">No events recorded.</p>
                ) : (
                  <ol className="space-y-2">
                    {detail.events.map((ev) => {
                      const entries = extractSafeSupportDetailEntries(ev.details, 8);
                      return (
                        <li
                          key={ev.id}
                          className="p-2.5 rounded-lg border border-border bg-background space-y-1 text-[11px]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-foreground">
                              {ev.eventType}
                            </span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {formatDate(ev.createdAt, true)}
                            </span>
                          </div>
                          <p className="text-[10px] text-muted-foreground">
                            Actor: {formatActor(ev.actorUserId, ev.actorPool)}
                          </p>
                          {entries.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {entries.map((entry) => (
                                <span
                                  key={entry.key}
                                  className="px-1.5 py-0.5 rounded bg-muted font-mono text-[10px]"
                                >
                                  {entry.key}: {entry.value}
                                </span>
                              ))}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
