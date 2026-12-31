'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  History,
  Inbox,
  Info,
  KeyRound,
  LifeBuoy,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Timer,
  X,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Tabs } from '@/components/ui/Tabs';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import { platformService } from '@/lib/api/platformService';
import {
  platformSupportApi,
  type PlatformSlaPolicyDto,
  type PlatformSupportTicketDirectoryItemDto,
  type RbacPermissionCatalogItemDto,
  type SupportAccessAuditLogEntryDto,
  type SupportAccessGrantDto,
  type TenantInspectionViaRbacDto,
} from '@/lib/api/platformSupportApi';
import {
  DEFAULT_SUPPORT_GRANT_DURATION_MINUTES,
  MAX_SUPPORT_GRANT_DURATION_MINUTES,
  MIN_SUPPORT_GRANT_DURATION_MINUTES,
  SUPPORT_ACCESS_AUDIT_ACTIONS,
  SUPPORT_ACCESS_SCOPES,
  SUPPORT_ACCESS_STATUSES,
  SUPPORT_NO_EMAIL_DISPATCH_NOTICE,
  SUPPORT_PERMISSIONS,
  SUPPORT_TICKET_CATEGORIES,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_SEVERITIES,
  SUPPORT_TICKET_SORT_LIMITATION_NOTE,
  SUPPORT_TICKET_STATUSES,
  SUPPORT_UNAVAILABLE_MODULES,
  VERIFIED_TENANT_PERMISSION_PRESETS,
  evaluateInformationalSlaTimestamps,
  evaluateSupportGrantDisplayState,
  formatDurationMinutes,
  humanizeSupportEnum,
  isSensitiveSupportPermission,
  isValidUuid,
  sanitizeSupportError,
  sanitizeSupportText,
  shortSupportId,
  validateGrantPermissionKey,
  type PlatformSupportAccessScope,
  type PlatformSupportTicketCategory,
  type PlatformSupportTicketPriority,
  type PlatformSupportTicketSeverity,
  type PlatformSupportTicketStatus,
  type SanitizedSupportError,
  type SupportAccessAuditAction,
} from '@/lib/support/supportManagement';
import { formatDate } from '@/lib/utils/formatters';
import {
  buildAuditLogsHref,
  type RbacAuditAction,
} from '@/lib/audit/auditManagement';
import { SupportErrorBanner } from './SupportErrorBanner';
import {
  SupportTicketDetailModal,
  type SupportActorLookupItem,
} from './SupportTicketDetailModal';

interface OrganizationLookupOption {
  id: string;
  name: string;
  code?: string;
}

type SupportTabId = 'tickets' | 'grants' | 'sla' | 'unavailable';

function ticketStatusClass(status: string): string {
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

function grantStatusClass(status: string): string {
  switch (status.toUpperCase()) {
    case 'ACTIVE':
    case 'APPROVED':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25';
    case 'REQUESTED':
      return 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25';
    case 'REVOKED':
    case 'REJECTED':
      return 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25';
    case 'EXPIRED':
      return 'bg-muted text-muted-foreground border-border';
    default:
      return 'bg-muted text-muted-foreground border-border';
  }
}

function normalizeStatusParam(raw: string | null): PlatformSupportTicketStatus | '' {
  if (!raw) return '';
  const upper = raw.trim().toUpperCase();
  return (SUPPORT_TICKET_STATUSES as readonly string[]).includes(upper)
    ? (upper as PlatformSupportTicketStatus)
    : '';
}

function normalizeTabParam(raw: string | null): SupportTabId {
  if (raw === 'grants' || raw === 'sla' || raw === 'unavailable' || raw === 'tickets') {
    return raw;
  }
  return 'tickets';
}

export function SupportDeskLiveView() {
  const searchParams = useSearchParams();
  const { user, can } = usePlatformAuth();

  const currentUserId = user?.id || '';
  const canReadTickets = can(SUPPORT_PERMISSIONS.ticketsRead);
  const canManageTickets = can(SUPPORT_PERMISSIONS.ticketsManage);
  const canEscalateTickets = can(SUPPORT_PERMISSIONS.ticketsEscalate);
  const canManageInternalNotes = can(SUPPORT_PERMISSIONS.internalNotesManage);
  const canRequestGrant = can(SUPPORT_PERMISSIONS.tenantAccessRequest);
  const canApproveGrant = can(SUPPORT_PERMISSIONS.tenantAccessApprove);
  const canUseTenantAccess = can(SUPPORT_PERMISSIONS.tenantAccessUse);
  const canAuditGovernance = can(SUPPORT_PERMISSIONS.auditGovernanceManage);
  const canRevokeGrant = canApproveGrant || canAuditGovernance;
  const canUpdateSla = can(SUPPORT_PERMISSIONS.settingsUpdate);
  const canReadAuditLogs = can(SUPPORT_PERMISSIONS.auditLogsRead);
  const canReadOrgs = can(SUPPORT_PERMISSIONS.organizationsRead);
  const canReadUsers = can(SUPPORT_PERMISSIONS.iamUsersRead);
  const canViewPermissionsCatalog = can(SUPPORT_PERMISSIONS.iamPermissionsView);
  const canReadGrants =
    canReadTickets || canRequestGrant || canApproveGrant || canReadAuditLogs;

  const initialTicketParam = searchParams.get('ticket');
  const initialTenantParam =
    searchParams.get('tenantId') || searchParams.get('organizationId') || '';
  const initialStatusParam = normalizeStatusParam(searchParams.get('status'));
  const initialTabParam = normalizeTabParam(searchParams.get('tab'));

  const [activeTab, setActiveTab] = useState<string>(initialTabParam);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(
    initialTicketParam && isValidUuid(initialTicketParam) ? initialTicketParam : null
  );

  // Optional lookups (populated ONLY when caller holds read permission)
  const [orgOptions, setOrgOptions] = useState<OrganizationLookupOption[]>([]);
  const [operatorOptions, setOperatorOptions] = useState<SupportActorLookupItem[]>([]);

  // Tickets directory state (server pagination + status + tenantId; zero fabricated totals)
  const [tickets, setTickets] = useState<PlatformSupportTicketDirectoryItemDto[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [ticketsError, setTicketsError] = useState<SanitizedSupportError | null>(null);
  const [ticketPage, setTicketPage] = useState(1);
  const [ticketLimit, setTicketLimit] = useState(25);
  const [serverStatusFilter, setServerStatusFilter] = useState<string>(initialStatusParam);
  const [serverTenantFilter, setServerTenantFilter] = useState<string>(
    isValidUuid(initialTenantParam) ? initialTenantParam : ''
  );

  // Explicitly labeled "loaded page only" client-side filters
  const [pageSearch, setPageSearch] = useState('');
  const [pagePriorityFilter, setPagePriorityFilter] = useState('');
  const [pageCategoryFilter, setPageCategoryFilter] = useState('');
  const [pageAssigneeFilter, setPageAssigneeFilter] = useState('');
  const [pageDateFrom, setPageDateFrom] = useState('');
  const [pageDateTo, setPageDateTo] = useState('');
  const [pageSlaFilter, setPageSlaFilter] = useState('');

  // Support access grants state
  const [grants, setGrants] = useState<SupportAccessGrantDto[]>([]);
  const [grantsTotal, setGrantsTotal] = useState<number>(0);
  const [grantsLoading, setGrantsLoading] = useState(false);
  const [grantsError, setGrantsError] = useState<SanitizedSupportError | null>(null);
  const [grantTenantFilter, setGrantTenantFilter] = useState('');
  const [grantSupportUserFilter, setGrantSupportUserFilter] = useState('');
  const [grantStatusFilter, setGrantStatusFilter] = useState('');
  const [grantNotice, setGrantNotice] = useState<string | null>(null);

  // Grant audit history state (`GET /rbac/audit-logs`)
  const [auditActionFilter, setAuditActionFilter] = useState<SupportAccessAuditAction>(
    'SUPPORT_ACCESS_USED'
  );
  const [auditGrantIdFilter, setAuditGrantIdFilter] = useState('');
  const [auditLogs, setAuditLogs] = useState<SupportAccessAuditLogEntryDto[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<SanitizedSupportError | null>(null);

  // SLA policies state
  const [slaPolicies, setSlaPolicies] = useState<PlatformSlaPolicyDto[]>([]);
  const [slaLoading, setSlaLoading] = useState(false);
  const [slaError, setSlaError] = useState<SanitizedSupportError | null>(null);
  const [slaNotice, setSlaNotice] = useState<string | null>(null);

  // Optional RBAC inspection snapshot (`GET /rbac/tenants/:id/support-inspect`)
  const [rbacInspection, setRbacInspection] =
    useState<TenantInspectionViaRbacDto | null>(null);
  const [rbacInspectingId, setRbacInspectingId] = useState<string | null>(null);
  const rbacInspectLockRef = useRef(false);

  // Modals
  const [isCreateTicketOpen, setIsCreateTicketOpen] = useState(false);
  const [requestGrantSeed, setRequestGrantSeed] = useState<{
    tenantId?: string;
    ticketNumber?: string;
  } | null>(null);
  const [grantActionTarget, setGrantActionTarget] = useState<{
    mode: 'approve' | 'reject' | 'revoke';
    grant: SupportAccessGrantDto;
  } | null>(null);
  const [editingSla, setEditingSla] = useState<PlatformSlaPolicyDto | null>(null);

  // Optional tenant permission catalog lookup (when caller holds iam.permissions.view)
  const [catalogPerms, setCatalogPerms] = useState<RbacPermissionCatalogItemDto[]>([]);

  const orgNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of orgOptions) map.set(o.id, o.name);
    for (const row of tickets) map.set(row.ticket.tenantId, row.organizationName);
    return map;
  }, [orgOptions, tickets]);

  const operatorLookup = useMemo(() => {
    const map = new Map<string, SupportActorLookupItem>();
    for (const op of operatorOptions) map.set(op.id, op);
    return map;
  }, [operatorOptions]);

  // Load optional lookups
  useEffect(() => {
    let active = true;
    if (canReadOrgs) {
      platformService
        .listOrganizationsPaginated({ page: 1, limit: 100 })
        .then((res) => {
          if (!active) return;
          setOrgOptions(
            res.data.map((o) => ({
              id: o.id,
              name: o.name,
              code: o.code,
            }))
          );
        })
        .catch(() => {
          // Optional lookup only; UI gracefully falls back to UUID entry.
        });
    }
    if (canReadUsers) {
      platformService
        .listPlatformUsers({ page: 1, limit: 200 })
        .then((res) => {
          if (!active) return;
          setOperatorOptions(
            res.data.items.map((u) => ({
              id: u.id,
              label: u.displayName || u.email || shortSupportId(u.id),
              role: u.primaryRoleKey || undefined,
            }))
          );
        })
        .catch(() => {
          // Optional lookup only; UI gracefully falls back to UUID entry.
        });
    }
    if (canViewPermissionsCatalog && canRequestGrant) {
      platformSupportApi
        .listTenantPermissionCatalog()
        .then((res) => {
          if (!active) return;
          setCatalogPerms(res.data.permissions.slice(0, 250));
        })
        .catch(() => {
          // Optional catalog picker; curated verified keys remain available.
        });
    }
    return () => {
      active = false;
    };
  }, [canReadOrgs, canReadUsers, canViewPermissionsCatalog, canRequestGrant]);

  const [ticketsReloadKey, setTicketsReloadKey] = useState(0);
  const [grantsReloadKey, setGrantsReloadKey] = useState(0);
  const [slaReloadKey, setSlaReloadKey] = useState(0);
  const [auditReloadKey, setAuditReloadKey] = useState(0);

  const loadTickets = useCallback(async () => {
    setTicketsReloadKey((k) => k + 1);
  }, []);

  const loadGrants = useCallback(async () => {
    setGrantsReloadKey((k) => k + 1);
  }, []);

  const loadSlaPolicies = useCallback(async () => {
    setSlaReloadKey((k) => k + 1);
  }, []);

  const loadAuditLogs = useCallback(async () => {
    setAuditReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    if (!canReadTickets) return;
    let cancelled = false;
    const trimmedTenant = serverTenantFilter.trim();
    const run = async () => {
      if (trimmedTenant && !isValidUuid(trimmedTenant)) {
        if (!cancelled) {
          setTicketsError(
            sanitizeSupportError('Tenant filter must be a valid organization UUID.')
          );
          setTickets([]);
          setTicketsLoading(false);
        }
        return;
      }
      if (!cancelled) {
        setTicketsLoading(true);
        setTicketsError(null);
      }
      try {
        const res = await platformSupportApi.listTickets({
          page: ticketPage,
          limit: ticketLimit,
          status: serverStatusFilter
            ? (serverStatusFilter as PlatformSupportTicketStatus)
            : undefined,
          tenantId: trimmedTenant || undefined,
        });
        if (!cancelled) {
          setTickets(res.data.items);
        }
      } catch (err) {
        if (!cancelled) {
          setTickets([]);
          setTicketsError(
            sanitizeSupportError(err, 'Failed to load support tickets from backend.')
          );
        }
      } finally {
        if (!cancelled) {
          setTicketsLoading(false);
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [canReadTickets, ticketPage, ticketLimit, serverStatusFilter, serverTenantFilter, ticketsReloadKey]);

  useEffect(() => {
    if (!canReadGrants) return;
    let cancelled = false;
    const trimmedTenant = grantTenantFilter.trim();
    const trimmedUser = grantSupportUserFilter.trim();
    const run = async () => {
      if (trimmedTenant && !isValidUuid(trimmedTenant)) {
        if (!cancelled) {
          setGrantsError(
            sanitizeSupportError('Target tenant filter must be a valid UUID.')
          );
          setGrants([]);
          setGrantsTotal(0);
          setGrantsLoading(false);
        }
        return;
      }
      if (trimmedUser && !isValidUuid(trimmedUser)) {
        if (!cancelled) {
          setGrantsError(
            sanitizeSupportError('Support operator filter must be a valid UUID.')
          );
          setGrants([]);
          setGrantsTotal(0);
          setGrantsLoading(false);
        }
        return;
      }
      if (!cancelled) {
        setGrantsLoading(true);
        setGrantsError(null);
      }
      try {
        const res = await platformSupportApi.listSupportAccessGrants({
          targetTenantId: trimmedTenant || undefined,
          supportUserId: trimmedUser || undefined,
        });
        if (!cancelled) {
          setGrants(res.data.grants);
          setGrantsTotal(res.data.total);
        }
      } catch (err) {
        if (!cancelled) {
          setGrants([]);
          setGrantsTotal(0);
          setGrantsError(
            sanitizeSupportError(err, 'Failed to load support access grants.')
          );
        }
      } finally {
        if (!cancelled) {
          setGrantsLoading(false);
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [canReadGrants, grantTenantFilter, grantSupportUserFilter, grantsReloadKey]);

  useEffect(() => {
    if (activeTab !== 'sla' || !canReadTickets) return;
    let cancelled = false;
    const run = async () => {
      if (!cancelled) {
        setSlaLoading(true);
        setSlaError(null);
      }
      try {
        const res = await platformSupportApi.listSlaPolicies();
        if (!cancelled) {
          setSlaPolicies(res.data.items);
        }
      } catch (err) {
        if (!cancelled) {
          setSlaPolicies([]);
          setSlaError(sanitizeSupportError(err, 'Failed to load SLA policies.'));
        }
      } finally {
        if (!cancelled) {
          setSlaLoading(false);
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [activeTab, canReadTickets, slaReloadKey]);

  useEffect(() => {
    if (activeTab !== 'grants' || !canReadAuditLogs) return;
    let cancelled = false;
    const run = async () => {
      if (!cancelled) {
        setAuditLoading(true);
        setAuditError(null);
      }
      try {
        const res = await platformSupportApi.listSupportAccessAuditLogs({
          action: auditActionFilter,
          limit: 200,
        });
        if (!cancelled) {
          setAuditLogs(res.data.logs);
        }
      } catch (err) {
        if (!cancelled) {
          setAuditLogs([]);
          setAuditError(
            sanitizeSupportError(err, 'Failed to load support access audit logs.')
          );
        }
      } finally {
        if (!cancelled) {
          setAuditLoading(false);
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [activeTab, canReadAuditLogs, auditActionFilter, auditReloadKey]);

  const filteredLoadedTickets = useMemo(() => {
    const q = pageSearch.trim().toLowerCase();
    const fromMs = pageDateFrom ? Date.parse(`${pageDateFrom}T00:00:00.000Z`) : null;
    const toMs = pageDateTo ? Date.parse(`${pageDateTo}T23:59:59.999Z`) : null;

    return tickets.filter((row) => {
      const t = row.ticket;
      if (q) {
        const hay = [
          t.ticketNumber,
          t.subject,
          row.organizationName,
          t.requesterEmail || '',
          t.category,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (pagePriorityFilter && t.priority.toUpperCase() !== pagePriorityFilter) {
        return false;
      }
      if (pageCategoryFilter && t.category.toUpperCase() !== pageCategoryFilter) {
        return false;
      }
      if (pageAssigneeFilter === 'UNASSIGNED' && t.assignedTo) {
        return false;
      }
      if (
        pageAssigneeFilter &&
        pageAssigneeFilter !== 'UNASSIGNED' &&
        t.assignedTo !== pageAssigneeFilter
      ) {
        return false;
      }
      const createdMs = Date.parse(t.createdAt);
      if (fromMs !== null && Number.isFinite(fromMs) && createdMs < fromMs) {
        return false;
      }
      if (toMs !== null && Number.isFinite(toMs) && createdMs > toMs) {
        return false;
      }
      if (pageSlaFilter) {
        const sla = evaluateInformationalSlaTimestamps(t);
        if (pageSlaFilter === 'overdue_informational') {
          if (
            sla.resolutionState !== 'overdue_informational' &&
            sla.firstResponseState !== 'overdue_informational'
          ) {
            return false;
          }
        } else if (pageSlaFilter === 'pending_informational') {
          if (sla.resolutionState !== 'pending_informational') return false;
        }
      }
      return true;
    });
  }, [
    tickets,
    pageSearch,
    pagePriorityFilter,
    pageCategoryFilter,
    pageAssigneeFilter,
    pageDateFrom,
    pageDateTo,
    pageSlaFilter,
  ]);

  const filteredGrants = useMemo(() => {
    if (!grantStatusFilter) return grants;
    return grants.filter((g) => g.status === grantStatusFilter);
  }, [grants, grantStatusFilter]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditGrantIdFilter.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter((entry) =>
      (entry.targetSupportGrantId || '').toLowerCase().includes(q)
    );
  }, [auditLogs, auditGrantIdFilter]);

  const selectedTicketOrgFallback = useMemo(() => {
    if (!selectedTicketId) return undefined;
    const row = tickets.find((item) => item.ticket.id === selectedTicketId);
    return row?.organizationName;
  }, [selectedTicketId, tickets]);

  const handleRbacSupportInspect = async (grant: SupportAccessGrantDto) => {
    if (!canUseTenantAccess || rbacInspectLockRef.current) return;
    setGrantsError(null);
    setGrantNotice(null);
    rbacInspectLockRef.current = true;
    setRbacInspectingId(grant.id);
    try {
      const res = await platformSupportApi.inspectTenantViaSupportGrant(
        grant.targetTenantId,
        grant.scope === 'CAMPUS' && grant.campusId ? grant.campusId : undefined
      );
      setRbacInspection(res.data);
      await loadGrants();
    } catch (err) {
      setRbacInspection(null);
      setGrantsError(
        sanitizeSupportError(err, 'RBAC tenant support inspection was denied.')
      );
    } finally {
      rbacInspectLockRef.current = false;
      setRbacInspectingId(null);
    }
  };

  const hasLikelyNextPage = tickets.length === ticketLimit;

  const tabs = [
    {
      id: 'tickets',
      label: 'Support Tickets',
      icon: <Inbox className="w-3.5 h-3.5" aria-hidden="true" />,
      count: tickets.length,
    },
    {
      id: 'grants',
      label: 'Support Access Grants',
      icon: <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />,
      count: grants.length,
    },
    {
      id: 'sla',
      label: 'SLA Policies',
      icon: <Timer className="w-3.5 h-3.5" aria-hidden="true" />,
      count: slaPolicies.length,
    },
    {
      id: 'unavailable',
      label: 'Unavailable Modules',
      icon: <Info className="w-3.5 h-3.5" aria-hidden="true" />,
    },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      <PageHeader
        title="Support Desk & Time-Bound Access Grants"
        description="Live backend-connected tenant support desk, ticket lifecycle management, public/internal message separation, SLA policy targets, and ticket-linked time-bound support access grants."
        badge={
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            Live Backend Connected
          </span>
        }
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void loadTickets();
                void loadGrants();
                if (activeTab === 'sla') void loadSlaPolicies();
                if (activeTab === 'grants' && canReadAuditLogs) void loadAuditLogs();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-xs font-medium text-foreground transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Refresh
            </button>
            {canManageTickets && (
              <button
                type="button"
                onClick={() => setIsCreateTicketOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition-opacity"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                New Ticket
              </button>
            )}
          </div>
        }
      />

      {/* Security & Operational Disclosures */}
      <div className="rounded-xl border border-border bg-card p-4 text-xs grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="flex items-start gap-2">
          <KeyRound className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-muted-foreground leading-relaxed">
            <strong className="text-foreground">Zero Implicit Tenant Access:</strong> Viewing a
            ticket never grants tenant access. Controlled inspection requires an approved,
            time-bound, audited grant in <code className="font-mono">platform_support_access_grants</code>{' '}
            (distinct from break-glass governance records).
          </p>
        </div>
        <div className="flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-muted-foreground leading-relaxed">
            <strong className="text-foreground">Email Delivery Notice:</strong>{' '}
            {SUPPORT_NO_EMAIL_DISPATCH_NOTICE}
          </p>
        </div>
        <div className="flex items-start gap-2">
          <Lock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-muted-foreground leading-relaxed">
            <strong className="text-foreground">No Fixture Fallback:</strong> API mode renders live
            backend responses only. Missing backend features appear explicitly under Unavailable
            Modules with zero browser-simulated data.
          </p>
        </div>
      </div>

      <Tabs tabs={tabs} activeTab={activeTab} onChange={setActiveTab} />

      {/* ─── Tab 1: Support Tickets ─────────────────────────────────────────── */}
      {activeTab === 'tickets' && (
        <div className="space-y-4">
          {!canReadTickets ? (
            <div
              role="alert"
              className="p-6 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-3"
            >
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="font-bold">Permission Required</h2>
                <p className="mt-1">
                  Viewing the support ticket directory requires{' '}
                  <code className="font-mono">support.tickets.read</code>.
                </p>
              </div>
            </div>
          ) : (
            <>
              {ticketsError && (
                <SupportErrorBanner error={ticketsError} onRetry={() => void loadTickets()} />
              )}

              {/* Server-Side Filter Bar */}
              <section className="rounded-xl border border-border bg-card p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    Server-Side Query Parameters
                  </span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                    Ordered by updatedAt DESC • No backend meta.total
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="space-y-1">
                    <span className="text-muted-foreground font-medium">Status (Server)</span>
                    <select
                      value={serverStatusFilter}
                      onChange={(e) => {
                        setServerStatusFilter(e.target.value);
                        setTicketPage(1);
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                    >
                      <option value="">All Statuses</option>
                      {SUPPORT_TICKET_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {humanizeSupportEnum(st)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-muted-foreground font-medium">
                      Tenant / Organization (Server)
                    </span>
                    {orgOptions.length > 0 ? (
                      <select
                        value={serverTenantFilter}
                        onChange={(e) => {
                          setServerTenantFilter(e.target.value);
                          setTicketPage(1);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                      >
                        <option value="">All Tenants</option>
                        {orgOptions.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={serverTenantFilter}
                        onChange={(e) => {
                          setServerTenantFilter(e.target.value);
                          setTicketPage(1);
                        }}
                        placeholder="Tenant UUID"
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-mono"
                      />
                    )}
                  </label>

                  <label className="space-y-1">
                    <span className="text-muted-foreground font-medium">Rows Per Page</span>
                    <select
                      value={ticketLimit}
                      onChange={(e) => {
                        setTicketLimit(Number(e.target.value));
                        setTicketPage(1);
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                    >
                      {[25, 50, 100, 200].map((lim) => (
                        <option key={lim} value={lim}>
                          {lim}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex items-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setServerStatusFilter('');
                        setServerTenantFilter('');
                        setPageSearch('');
                        setPagePriorityFilter('');
                        setPageCategoryFilter('');
                        setPageAssigneeFilter('');
                        setPageDateFrom('');
                        setPageDateTo('');
                        setPageSlaFilter('');
                        setTicketPage(1);
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background hover:bg-muted font-medium transition-colors"
                    >
                      Reset All Filters
                    </button>
                  </div>
                </div>

                {/* Loaded-Page-Only Client Filters */}
                <div className="pt-3 border-t border-border/60 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      Additional Filters (Loaded Page Only)
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-500/10 text-amber-800 dark:text-amber-200 border border-amber-500/20">
                      Applies strictly to {tickets.length} loaded rows on page {ticketPage}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {SUPPORT_TICKET_SORT_LIMITATION_NOTE}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <label className="space-y-1">
                      <span className="text-muted-foreground">Search (Loaded Page)</span>
                      <input
                        type="search"
                        value={pageSearch}
                        onChange={(e) => setPageSearch(e.target.value)}
                        placeholder="Ref, subject, org…"
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">Priority (Loaded Page)</span>
                      <select
                        value={pagePriorityFilter}
                        onChange={(e) => setPagePriorityFilter(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                      >
                        <option value="">All Priorities</option>
                        {SUPPORT_TICKET_PRIORITIES.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">Category (Loaded Page)</span>
                      <select
                        value={pageCategoryFilter}
                        onChange={(e) => setPageCategoryFilter(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                      >
                        <option value="">All Categories</option>
                        {SUPPORT_TICKET_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {humanizeSupportEnum(c)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">Assignee (Loaded Page)</span>
                      <select
                        value={pageAssigneeFilter}
                        onChange={(e) => setPageAssigneeFilter(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                      >
                        <option value="">Anyone</option>
                        <option value="UNASSIGNED">Unassigned</option>
                        {operatorOptions.map((op) => (
                          <option key={op.id} value={op.id}>
                            {op.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">Created From (Loaded Page)</span>
                      <input
                        type="date"
                        value={pageDateFrom}
                        onChange={(e) => setPageDateFrom(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">Created To (Loaded Page)</span>
                      <input
                        type="date"
                        value={pageDateTo}
                        onChange={(e) => setPageDateTo(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                      />
                    </label>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="text-muted-foreground">
                        SLA Cue (Informational, Loaded Page)
                      </span>
                      <select
                        value={pageSlaFilter}
                        onChange={(e) => setPageSlaFilter(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                      >
                        <option value="">All</option>
                        <option value="overdue_informational">
                          Past due timestamp (informational)
                        </option>
                        <option value="pending_informational">
                          Before resolution due (informational)
                        </option>
                      </select>
                    </label>
                  </div>
                </div>
              </section>

              {/* Tickets Table */}
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Support tickets directory"
                  className="overflow-x-auto max-h-[65vh]"
                >
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-xs border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Ticket
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Subject &amp; Category
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Organization
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Priority
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Status
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Assignee
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          SLA (Informational)
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Updated
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold text-right">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {ticketsLoading ? (
                        <tr>
                          <td colSpan={9} className="px-4 py-10 text-center text-muted-foreground">
                            Loading live support tickets…
                          </td>
                        </tr>
                      ) : filteredLoadedTickets.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="px-4 py-10 text-center text-muted-foreground">
                            {tickets.length === 0
                              ? 'No support tickets returned by the backend for the active query.'
                              : 'No tickets on the loaded page match the client-side filters.'}
                          </td>
                        </tr>
                      ) : (
                        filteredLoadedTickets.map(({ ticket, organizationName }) => {
                          const sla = evaluateInformationalSlaTimestamps(ticket);
                          const assigneeLabel = ticket.assignedTo
                            ? operatorLookup.get(ticket.assignedTo)?.label ||
                              shortSupportId(ticket.assignedTo)
                            : 'Unassigned';
                          return (
                            <tr
                              key={ticket.id}
                              className="hover:bg-muted/30 transition-colors"
                            >
                              <th scope="row" className="px-4 py-3 font-mono font-bold text-foreground whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => setSelectedTicketId(ticket.id)}
                                  className="hover:text-primary hover:underline text-left"
                                >
                                  {ticket.ticketNumber}
                                </button>
                                {ticket.supportAccessGrantId && (
                                  <span
                                    className="block text-[10px] font-normal text-indigo-600 dark:text-indigo-400"
                                    title="Has linked support access grant reference"
                                  >
                                    Grant linked
                                  </span>
                                )}
                              </th>
                              <td className="px-4 py-3 max-w-xs">
                                <p className="font-semibold text-foreground truncate">
                                  {sanitizeSupportText(ticket.subject)}
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                  {humanizeSupportEnum(ticket.category)}
                                  {ticket.requesterEmail
                                    ? ` • ${sanitizeSupportText(ticket.requesterEmail)}`
                                    : ''}
                                </p>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <Link
                                  href={`/organizations/${encodeURIComponent(ticket.tenantId)}`}
                                  className="text-foreground hover:text-primary hover:underline inline-flex items-center gap-1"
                                >
                                  {sanitizeSupportText(organizationName)}
                                  <ExternalLink className="w-3 h-3 opacity-60" aria-hidden="true" />
                                </Link>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap font-semibold">
                                {ticket.priority}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${ticketStatusClass(ticket.status)}`}
                                >
                                  {humanizeSupportEnum(ticket.status)}
                                </span>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                                {assigneeLabel}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap text-[11px]">
                                <span
                                  className={
                                    sla.resolutionState === 'overdue_informational' ||
                                    (sla.firstResponseState === 'overdue_informational' &&
                                      !sla.firstRespondedAt)
                                      ? 'text-rose-700 dark:text-rose-300 font-semibold'
                                      : 'text-muted-foreground'
                                  }
                                >
                                  {sla.resolutionDueAt
                                    ? `Due ${formatDate(sla.resolutionDueAt, true)}`
                                    : '—'}
                                </span>
                                <span className="block text-[10px] text-muted-foreground">
                                  {sla.label}
                                </span>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                                {formatDate(ticket.updatedAt, true)}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap text-right">
                                <button
                                  type="button"
                                  onClick={() => setSelectedTicketId(ticket.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted font-semibold transition-colors"
                                >
                                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                  Open
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Honest Pagination Footer (no fabricated total count) */}
                <div className="px-4 py-3 border-t border-border bg-muted/20 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">
                    Page <strong className="text-foreground">{ticketPage}</strong> • Showing{' '}
                    <strong className="text-foreground">{filteredLoadedTickets.length}</strong> of{' '}
                    <strong className="text-foreground">{tickets.length}</strong> rows returned (total
                    count not supplied by backend)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={ticketPage <= 1 || ticketsLoading}
                      onClick={() => setTicketPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted disabled:opacity-40 transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={!hasLikelyNextPage || ticketsLoading}
                      onClick={() => setTicketPage((p) => p + 1)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted disabled:opacity-40 transition-colors"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ─── Tab 2: Support Access Grants ───────────────────────────────────── */}
      {activeTab === 'grants' && (
        <div className="space-y-4">
          {!canReadGrants ? (
            <div
              role="alert"
              className="p-6 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-3"
            >
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="font-bold">Permission Required</h2>
                <p className="mt-1">
                  Viewing support access grants requires one of:{' '}
                  <code className="font-mono">
                    support.tickets.read, support.tenant_access.request, support.tenant_access.approve, audit.logs.read
                  </code>
                  .
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-950/15 p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="font-bold text-foreground flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                    Time-Bound Cross-Tenant Support Access Grants
                  </h2>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Every grant is ticket-linked, tenant- or campus-scoped, duration-bounded (5 to
                    1440 minutes), explicitly permission-listed (no wildcards), dual-control
                    approved, revocable, and audited in <code className="font-mono">permission_audit_logs</code>.
                    Separate from <code className="font-mono">platform_break_glass_sessions</code>{' '}
                    and <code className="font-mono">WORKFLOW_ONLY</code> approval records.
                  </p>
                </div>
                {canRequestGrant && (
                  <button
                    type="button"
                    onClick={() => setRequestGrantSeed({})}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-700 shrink-0 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Request Support Access Grant
                  </button>
                )}
              </div>

              {grantsError && (
                <SupportErrorBanner error={grantsError} onRetry={() => void loadGrants()} />
              )}

              {grantNotice && (
                <div
                  role="status"
                  className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 text-xs flex items-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{grantNotice}</span>
                </div>
              )}

              {rbacInspection && (
                <section
                  aria-label="Active RBAC support inspection snapshot"
                  className="rounded-xl border-2 border-emerald-500/40 bg-emerald-50/60 dark:bg-emerald-950/20 p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="font-bold text-foreground">
                      RBAC Support Inspection Snapshot (roles.view)
                    </div>
                    <p className="font-mono text-[11px] text-foreground/90">
                      Grant: {shortSupportId(rbacInspection.supportGrant.id)} • Ticket:{' '}
                      {rbacInspection.supportGrant.ticketReference} • Scope:{' '}
                      {rbacInspection.supportGrant.scope} • Use Count:{' '}
                      {rbacInspection.supportGrant.useCount} • Tenant Role Count:{' '}
                      {rbacInspection.tenantRoleCount} • Expires:{' '}
                      {formatDate(rbacInspection.supportGrant.expiresAt, true)}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      Stateless single-shot read — no persistent inspection session created.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRbacInspection(null)}
                    className="px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted font-semibold shrink-0"
                  >
                    Clear Snapshot
                  </button>
                </section>
              )}

              {/* Grant Filters */}
              <div className="rounded-xl border border-border bg-card p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-muted-foreground font-medium">
                    Target Tenant (Server)
                  </span>
                  {orgOptions.length > 0 ? (
                    <select
                      value={grantTenantFilter}
                      onChange={(e) => setGrantTenantFilter(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                    >
                      <option value="">All Tenants</option>
                      {orgOptions.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={grantTenantFilter}
                      onChange={(e) => setGrantTenantFilter(e.target.value)}
                      placeholder="Target tenant UUID"
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-mono"
                    />
                  )}
                </label>

                <label className="space-y-1">
                  <span className="text-muted-foreground font-medium">
                    Support Operator (Server)
                  </span>
                  {operatorOptions.length > 0 ? (
                    <select
                      value={grantSupportUserFilter}
                      onChange={(e) => setGrantSupportUserFilter(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                    >
                      <option value="">All Operators</option>
                      {operatorOptions.map((op) => (
                        <option key={op.id} value={op.id}>
                          {op.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={grantSupportUserFilter}
                      onChange={(e) => setGrantSupportUserFilter(e.target.value)}
                      placeholder="Operator UUID"
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-mono"
                    />
                  )}
                </label>

                <label className="space-y-1">
                  <span className="text-muted-foreground font-medium">
                    Status (Loaded max 100)
                  </span>
                  <select
                    value={grantStatusFilter}
                    onChange={(e) => setGrantStatusFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs"
                  >
                    <option value="">All Statuses</option>
                    {SUPPORT_ACCESS_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => {
                      setGrantTenantFilter('');
                      setGrantSupportUserFilter('');
                      setGrantStatusFilter('');
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background hover:bg-muted font-medium"
                  >
                    Reset Filters
                  </button>
                </div>
              </div>

              {/* Grants Table */}
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Support access grants registry"
                  className="overflow-x-auto max-h-[60vh]"
                >
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="sticky top-0 z-10 bg-muted/95 border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Grant / Ticket
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Tenant &amp; Scope
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Operator
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Permissions
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Status
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Expiry (Info) &amp; Uses
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold text-right">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {grantsLoading ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                            Loading support access grants…
                          </td>
                        </tr>
                      ) : filteredGrants.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                            No support access grants matched the active filters.
                          </td>
                        </tr>
                      ) : (
                        filteredGrants.map((grant) => {
                          const evalState = evaluateSupportGrantDisplayState({
                            grant,
                            actorUserId: currentUserId,
                            canApprove: canApproveGrant,
                            canRevoke: canRevokeGrant,
                          });
                          const hasSensitive = grant.allowedPermissions.some((p) =>
                            isSensitiveSupportPermission(p)
                          );
                          const canRbacInspect =
                            canUseTenantAccess &&
                            grant.status === 'ACTIVE' &&
                            grant.supportUserId.toLowerCase() === currentUserId.toLowerCase() &&
                            grant.allowedPermissions.includes('roles.view');
                          return (
                            <tr key={grant.id} className="hover:bg-muted/25">
                              <th scope="row" className="px-4 py-3 font-mono whitespace-nowrap">
                                <span className="font-bold text-foreground block">
                                  {shortSupportId(grant.id)}
                                </span>
                                <span className="text-[11px] font-normal text-primary">
                                  {sanitizeSupportText(grant.ticketReference)}
                                </span>
                              </th>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <span className="font-semibold text-foreground block">
                                  {orgNameById.get(grant.targetTenantId) ||
                                    shortSupportId(grant.targetTenantId)}
                                </span>
                                <span className="text-[10px] font-mono text-muted-foreground">
                                  {grant.scope}
                                  {grant.campusId ? ` (${shortSupportId(grant.campusId)})` : ''}
                                </span>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap text-[11px]">
                                <span className="block text-foreground font-medium">
                                  Target:{' '}
                                  {operatorLookup.get(grant.supportUserId)?.label ||
                                    shortSupportId(grant.supportUserId)}
                                </span>
                                <span className="block text-muted-foreground">
                                  Req:{' '}
                                  {operatorLookup.get(grant.requestedBy)?.label ||
                                    shortSupportId(grant.requestedBy)}
                                </span>
                                {grant.approvedBy && (
                                  <span className="block text-muted-foreground">
                                    Appr:{' '}
                                    {operatorLookup.get(grant.approvedBy)?.label ||
                                      shortSupportId(grant.approvedBy)}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 max-w-xs">
                                <div className="flex flex-wrap gap-1">
                                  {grant.allowedPermissions.slice(0, 4).map((p) => (
                                    <span
                                      key={p}
                                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${
                                        isSensitiveSupportPermission(p)
                                          ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30'
                                          : 'bg-muted text-foreground border-border'
                                      }`}
                                    >
                                      {p}
                                    </span>
                                  ))}
                                  {grant.allowedPermissions.length > 4 && (
                                    <span className="text-[10px] text-muted-foreground">
                                      +{grant.allowedPermissions.length - 4} more
                                    </span>
                                  )}
                                </div>
                                {hasSensitive && (
                                  <span className="inline-block mt-1 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                                    Contains sensitive scope
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${grantStatusClass(grant.status)}`}
                                >
                                  {grant.status}
                                </span>
                                {evalState.isPastExpiryByClientClock &&
                                  grant.status === 'ACTIVE' && (
                                    <span className="block text-[10px] text-amber-700 dark:text-amber-300 mt-0.5">
                                      Past expiry (info)
                                    </span>
                                  )}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap text-[11px] font-mono">
                                <span className="block text-foreground">
                                  {formatDate(grant.expiresAt, true)}
                                </span>
                                <span className="block text-[10px] text-muted-foreground">
                                  Uses: {grant.useCount}
                                  {grant.status === 'ACTIVE' &&
                                  evalState.remainingMinutesInformational !== null
                                    ? ` • ~${evalState.remainingMinutesInformational}m left`
                                    : ''}
                                </span>
                                {grant.revocationReason && (
                                  <span className="block text-[10px] font-sans text-rose-700 dark:text-rose-300 max-w-[180px] truncate">
                                    Revoked: {sanitizeSupportText(grant.revocationReason)}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap text-right">
                                <div className="inline-flex flex-wrap justify-end gap-1.5">
                                  {evalState.canOfferApprove && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setGrantActionTarget({ mode: 'approve', grant })
                                      }
                                      className="px-2 py-1 rounded-md bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700"
                                    >
                                      Approve
                                    </button>
                                  )}
                                  {evalState.canOfferReject && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setGrantActionTarget({ mode: 'reject', grant })
                                      }
                                      className="px-2 py-1 rounded-md border border-rose-500/40 text-rose-700 dark:text-rose-300 text-[11px] font-semibold hover:bg-rose-500/10"
                                    >
                                      Reject
                                    </button>
                                  )}
                                  {evalState.canOfferRevoke && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setGrantActionTarget({ mode: 'revoke', grant })
                                      }
                                      className="px-2 py-1 rounded-md bg-rose-600 text-white text-[11px] font-semibold hover:bg-rose-700"
                                    >
                                      Revoke
                                    </button>
                                  )}
                                  {canRbacInspect && (
                                    <button
                                      type="button"
                                      disabled={rbacInspectingId === grant.id}
                                      onClick={() => void handleRbacSupportInspect(grant)}
                                      className="px-2 py-1 rounded-md border border-indigo-500/40 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold hover:bg-indigo-500/10 disabled:opacity-50"
                                    >
                                      {rbacInspectingId === grant.id
                                        ? 'Checking…'
                                        : 'Inspect Roles'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setAuditGrantIdFilter(grant.id)}
                                    className="px-2 py-1 rounded-md border border-border text-[11px] font-medium hover:bg-muted"
                                    title="Filter grant audit history below"
                                  >
                                    Audit
                                  </button>
                                </div>
                                {grant.status === 'REQUESTED' &&
                                  !evalState.canOfferApprove &&
                                  evalState.approveBlockedReason && (
                                    <span className="block text-[10px] text-muted-foreground mt-1 max-w-[200px] ml-auto whitespace-normal">
                                      {evalState.approveBlockedReason}
                                    </span>
                                  )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="px-4 py-2.5 border-t border-border bg-muted/20 text-[11px] text-muted-foreground">
                  Loaded {filteredGrants.length} of {grantsTotal} returned grants (backend caps
                  listing at 100 recent rows without pagination).
                </div>
              </div>

              {/* Grant Audit History Sub-Panel */}
              <section className="rounded-xl border border-border bg-card p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-foreground flex items-center gap-1.5">
                      <History className="w-4 h-4 text-primary" aria-hidden="true" />
                      Support Access Grant Audit History
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Scoped to <code className="font-mono">SUPPORT_ACCESS_*</code> entries in{' '}
                      <code className="font-mono">GET /rbac/audit-logs</code> (up to 200 recent
                      entries per action; grant ID filter applies client-side —{' '}
                      <code className="font-mono">TD-SA09-007</code>).
                    </p>
                  </div>
                  {canReadAuditLogs && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={buildAuditLogsHref({
                          tab: 'rbac',
                          rbacAction: auditActionFilter as RbacAuditAction,
                          grantId: auditGrantIdFilter.trim() || null,
                        })}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-medium text-primary"
                      >
                        Open in Audit Logs
                      </Link>
                      <button
                        type="button"
                        onClick={() => void loadAuditLogs()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-medium"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        Refresh Audit
                      </button>
                    </div>
                  )}
                </div>

                {!canReadAuditLogs ? (
                  <p className="text-[11px] text-muted-foreground">
                    Viewing RBAC grant audit logs requires{' '}
                    <code className="font-mono">audit.logs.read</code>.
                  </p>
                ) : (
                  <>
                    {auditError && (
                      <SupportErrorBanner error={auditError} onRetry={() => void loadAuditLogs()} />
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="space-y-1">
                        <span className="text-muted-foreground">Audit Action (Server)</span>
                        <select
                          value={auditActionFilter}
                          onChange={(e) =>
                            setAuditActionFilter(e.target.value as SupportAccessAuditAction)
                          }
                          className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-mono"
                        >
                          {SUPPORT_ACCESS_AUDIT_ACTIONS.map((a) => (
                            <option key={a} value={a}>
                              {a}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1 sm:col-span-2">
                        <span className="text-muted-foreground">
                          Filter by Grant ID (Loaded Recent Entries)
                        </span>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={auditGrantIdFilter}
                            onChange={(e) => setAuditGrantIdFilter(e.target.value)}
                            placeholder="Optional grant UUID prefix"
                            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-mono"
                          />
                          {auditGrantIdFilter && (
                            <button
                              type="button"
                              onClick={() => setAuditGrantIdFilter('')}
                              className="px-3 py-2 rounded-lg border border-border hover:bg-muted"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </label>
                    </div>

                    <div
                      tabIndex={0}
                      role="region"
                      aria-label="Support access audit history table"
                      className="overflow-x-auto max-h-64 rounded-lg border border-border"
                    >
                      <table className="w-full text-[11px] text-left border-collapse">
                        <thead className="sticky top-0 bg-muted/95 border-b border-border text-[10px] uppercase text-muted-foreground">
                          <tr>
                            <th scope="col" className="px-3 py-2">
                              Timestamp
                            </th>
                            <th scope="col" className="px-3 py-2">
                              Action
                            </th>
                            <th scope="col" className="px-3 py-2">
                              Grant
                            </th>
                            <th scope="col" className="px-3 py-2">
                              Actor / Target
                            </th>
                            <th scope="col" className="px-3 py-2">
                              Permission / Scope
                            </th>
                            <th scope="col" className="px-3 py-2">
                              Reason
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                          {auditLoading ? (
                            <tr>
                              <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                                Loading grant audit entries…
                              </td>
                            </tr>
                          ) : filteredAuditLogs.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                                No matching audit entries found.
                              </td>
                            </tr>
                          ) : (
                            filteredAuditLogs.map((entry) => (
                              <tr key={entry.id}>
                                <td className="px-3 py-2 font-mono whitespace-nowrap text-muted-foreground">
                                  {formatDate(entry.createdAt, true)}
                                </td>
                                <td className="px-3 py-2 font-mono font-semibold whitespace-nowrap">
                                  {entry.action}
                                </td>
                                <td className="px-3 py-2 font-mono whitespace-nowrap">
                                  {shortSupportId(entry.targetSupportGrantId)}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap font-mono text-[10px]">
                                  Actor: {shortSupportId(entry.actorUserId)} • Target:{' '}
                                  {shortSupportId(entry.targetUserId)}
                                </td>
                                <td className="px-3 py-2 font-mono whitespace-nowrap">
                                  {entry.permissionKey || '—'} ({entry.scope || '—'})
                                </td>
                                <td className="px-3 py-2 max-w-xs break-words">
                                  {sanitizeSupportText(entry.reason || '—')}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* ─── Tab 3: SLA Policies ────────────────────────────────────────────── */}
      {activeTab === 'sla' && (
        <div className="space-y-4">
          {!canReadTickets ? (
            <div
              role="alert"
              className="p-6 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-950 dark:text-amber-200"
            >
              Viewing SLA policies requires <code className="font-mono">support.tickets.read</code>.
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-amber-500/30 bg-amber-50/40 dark:bg-amber-950/15 p-4 text-xs space-y-1.5">
                <h2 className="font-bold text-foreground flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  SLA Policy Targets &amp; Backend Limitations
                </h2>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Editing policies requires <code className="font-mono">platform.settings.update</code>{' '}
                  (not <code className="font-mono">support.tickets.manage</code>). Backend stores
                  priority-keyed minute targets only — no business-hours calendar, no pause/resume
                  endpoints, and no automatic escalation timers. Note (<code className="font-mono">TD-SA09-006</code>):
                  ticket creation reads stored SLA rows even when <code className="font-mono">isActive</code>{' '}
                  is false, and <code className="font-mono">evaluateSlaBreaches()</code> runs only
                  during control-plane sweeps (SA-12).
                </p>
              </div>

              {slaError && (
                <SupportErrorBanner error={slaError} onRetry={() => void loadSlaPolicies()} />
              )}

              {slaNotice && (
                <div
                  role="status"
                  className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 text-xs"
                >
                  {slaNotice}
                </div>
              )}

              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="SLA policies table"
                  className="overflow-x-auto"
                >
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="bg-muted/80 border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Priority
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          First Response Target
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Resolution Target
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Escalation After
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Active Flag
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Last Updated
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold text-right">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {slaLoading ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                            Loading SLA policies…
                          </td>
                        </tr>
                      ) : slaPolicies.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                            No SLA policy records returned by the backend.
                          </td>
                        </tr>
                      ) : (
                        slaPolicies.map((pol) => (
                          <tr key={pol.id} className="hover:bg-muted/25">
                            <th scope="row" className="px-4 py-3 font-bold text-foreground">
                              {pol.priority}
                            </th>
                            <td className="px-4 py-3 font-mono">
                              {pol.firstResponseMinutes}m ({formatDurationMinutes(pol.firstResponseMinutes)})
                            </td>
                            <td className="px-4 py-3 font-mono">
                              {pol.resolutionMinutes}m ({formatDurationMinutes(pol.resolutionMinutes)})
                            </td>
                            <td className="px-4 py-3 font-mono">
                              {pol.escalationAfterMinutes}m ({formatDurationMinutes(pol.escalationAfterMinutes)})
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  pol.isActive
                                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20'
                                    : 'bg-muted text-muted-foreground border-border'
                                }`}
                              >
                                {pol.isActive ? 'ACTIVE' : 'INACTIVE'}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                              {pol.updatedAt ? formatDate(pol.updatedAt, true) : '—'}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {canUpdateSla ? (
                                <button
                                  type="button"
                                  onClick={() => setEditingSla(pol)}
                                  className="px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted font-semibold"
                                >
                                  Edit Policy
                                </button>
                              ) : (
                                <span className="text-[10px] text-muted-foreground">
                                  Read-only (platform.settings.update)
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ─── Tab 4: Unavailable Modules (Honest Disclosure) ─────────────────── */}
      {activeTab === 'unavailable' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {SUPPORT_UNAVAILABLE_MODULES.map((mod) => (
            <div
              key={mod.id}
              className="rounded-xl border border-border bg-card p-5 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-foreground flex items-center gap-2">
                  <LifeBuoy className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
                  {mod.title}
                </h2>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-muted text-muted-foreground border border-border">
                  Unavailable
                </span>
              </div>
              <p className="text-muted-foreground leading-relaxed">{mod.reason}</p>
            </div>
          ))}
        </div>
      )}

      {/* ─── Ticket Detail Modal ────────────────────────────────────────────── */}
      {selectedTicketId && (
        <SupportTicketDetailModal
          ticketId={selectedTicketId}
          organizationNameFallback={selectedTicketOrgFallback}
          grants={grants}
          operatorLookup={operatorLookup}
          operatorOptions={operatorOptions}
          currentUserId={currentUserId}
          canManageTickets={canManageTickets}
          canEscalateTickets={canEscalateTickets}
          canManageInternalNotes={canManageInternalNotes}
          canRequestGrant={canRequestGrant}
          canApproveGrant={canApproveGrant}
          canRevokeGrant={canRevokeGrant}
          canUseTenantAccess={canUseTenantAccess}
          onClose={() => setSelectedTicketId(null)}
          onMutated={() => {
            void loadTickets();
            void loadGrants();
          }}
          onRequestGrantForTicket={({ tenantId, ticketNumber }) => {
            setRequestGrantSeed({ tenantId, ticketNumber });
          }}
          onOpenRevokeGrant={(grant) => {
            setGrantActionTarget({ mode: 'revoke', grant });
          }}
        />
      )}

      {/* ─── Create Ticket Modal ────────────────────────────────────────────── */}
      {isCreateTicketOpen && (
        <CreateSupportTicketModal
          orgOptions={orgOptions}
          grants={grants}
          onClose={() => setIsCreateTicketOpen(false)}
          onCreated={async (ticketId) => {
            setIsCreateTicketOpen(false);
            await loadTickets();
            setSelectedTicketId(ticketId);
          }}
        />
      )}

      {/* ─── Request Support Access Grant Modal ─────────────────────────────── */}
      {requestGrantSeed && (
        <RequestSupportAccessGrantModal
          initialTenantId={requestGrantSeed.tenantId}
          initialTicketNumber={requestGrantSeed.ticketNumber}
          tickets={tickets}
          orgOptions={orgOptions}
          operatorOptions={operatorOptions}
          catalogPerms={catalogPerms}
          currentUserId={currentUserId}
          onClose={() => setRequestGrantSeed(null)}
          onCreated={async (grant) => {
            setRequestGrantSeed(null);
            setActiveTab('grants');
            setGrantNotice(
              `Support access grant ${shortSupportId(grant.id)} requested (${grant.status}). Expires at ${formatDate(grant.expiresAt, true)}. Dual-control approval is required before use.`
            );
            await loadGrants();
            if (canReadAuditLogs) await loadAuditLogs();
          }}
        />
      )}

      {/* ─── Approve / Reject / Revoke Grant Modal ──────────────────────────── */}
      {grantActionTarget && (
        <GrantActionConfirmModal
          mode={grantActionTarget.mode}
          grant={grantActionTarget.grant}
          onClose={() => setGrantActionTarget(null)}
          onCompleted={async (updatedGrant) => {
            const past =
              grantActionTarget.mode === 'approve'
                ? 'approved (ACTIVE)'
                : grantActionTarget.mode === 'reject'
                  ? 'rejected'
                  : 'revoked';
            setGrantActionTarget(null);
            setGrantNotice(
              `Support access grant ${shortSupportId(updatedGrant.id)} ${past} by backend.`
            );
            await loadGrants();
            if (canReadAuditLogs) await loadAuditLogs();
          }}
        />
      )}

      {/* ─── Edit SLA Policy Modal ──────────────────────────────────────────── */}
      {editingSla && (
        <EditSlaPolicyModal
          policy={editingSla}
          onClose={() => setEditingSla(null)}
          onSaved={async (updated) => {
            setEditingSla(null);
            setSlaNotice(`SLA policy for ${updated.priority} updated.`);
            await loadSlaPolicies();
          }}
        />
      )}
    </div>
  );
}

// ─── Sub-Modal: Create Support Ticket ────────────────────────────────────────

function CreateSupportTicketModal({
  orgOptions,
  grants,
  onClose,
  onCreated,
}: {
  orgOptions: OrganizationLookupOption[];
  grants: SupportAccessGrantDto[];
  onClose: () => void;
  onCreated: (ticketId: string) => Promise<void>;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useDialogA11y(true, onClose, ref);

  const [tenantId, setTenantId] = useState(orgOptions[0]?.id || '');
  const [category, setCategory] = useState<PlatformSupportTicketCategory>('GENERAL');
  const [priority, setPriority] = useState<PlatformSupportTicketPriority>('MEDIUM');
  const [severity, setSeverity] = useState<PlatformSupportTicketSeverity>('MEDIUM');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [supportAccessGrantId, setSupportAccessGrantId] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedSupportError | null>(null);
  const lockRef = useRef(false);

  const tenantGrants = useMemo(
    () => grants.filter((g) => g.targetTenantId === tenantId.trim()),
    [grants, tenantId]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockRef.current) return;
    setError(null);

    if (!isValidUuid(tenantId)) {
      setError(sanitizeSupportError('Valid tenant UUID is required.'));
      return;
    }
    if (subject.trim().length < 3 || description.trim().length < 5) {
      setError(
        sanitizeSupportError('Subject (3+ chars) and description (5+ chars) are required.')
      );
      return;
    }
    if (!confirmed) {
      setError(sanitizeSupportError('Confirm ticket creation before submitting.'));
      return;
    }

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformSupportApi.createTicket({
        tenantId: tenantId.trim(),
        category,
        priority,
        severity,
        subject: subject.trim(),
        description: description.trim(),
        supportAccessGrantId: supportAccessGrantId.trim() || undefined,
      });
      await onCreated(res.data.id);
    } catch (err) {
      setError(sanitizeSupportError(err, 'Failed to create support ticket.'));
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-xs overscroll-contain"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        tabIndex={-1}
        className="relative w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-card shadow-2xl p-5 z-10 space-y-4 text-xs focus:outline-none"
      >
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <h2 id={titleId} className="text-base font-bold text-foreground">
            Create Platform Support Ticket
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close create ticket modal"
            className="p-1 rounded-lg hover:bg-muted text-muted-foreground"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {error && <SupportErrorBanner error={error} />}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <label className="block space-y-1">
            <span className="font-medium text-foreground">Target Organization *</span>
            {orgOptions.length > 0 ? (
              <select
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
              >
                <option value="">Select organization…</option>
                {orgOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({shortSupportId(o.id)})
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                required
                placeholder="Organization UUID"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
              />
            )}
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-foreground">Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as PlatformSupportTicketCategory)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
              >
                {SUPPORT_TICKET_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {humanizeSupportEnum(c)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Priority</span>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as PlatformSupportTicketPriority)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
              >
                {SUPPORT_TICKET_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Severity</span>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as PlatformSupportTicketSeverity)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
              >
                {SUPPORT_TICKET_SEVERITIES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="font-medium text-foreground">Subject *</span>
            <input
              type="text"
              required
              minLength={3}
              maxLength={240}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Concise summary of the tenant issue"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-medium text-foreground">Description *</span>
            <textarea
              required
              rows={4}
              minLength={5}
              maxLength={5000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Safe operational details (never include passwords, tokens, or student PII)"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
            />
          </label>

          {tenantGrants.length > 0 && (
            <label className="block space-y-1">
              <span className="font-medium text-foreground">
                Link Existing Support Grant (optional)
              </span>
              <select
                value={supportAccessGrantId}
                onChange={(e) => setSupportAccessGrantId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
              >
                <option value="">None</option>
                {tenantGrants.map((g) => (
                  <option key={g.id} value={g.id}>
                    {shortSupportId(g.id)} • {g.status} • {g.ticketReference}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="inline-flex items-start gap-2 text-[11px]">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-border"
            />
            <span>
              I confirm this ticket contains no secrets or unnecessary personal data.
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-border hover:bg-muted font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !confirmed}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-semibold hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? 'Creating…' : 'Create Support Ticket'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Sub-Modal: Request Support Access Grant ─────────────────────────────────

function RequestSupportAccessGrantModal({
  initialTenantId,
  initialTicketNumber,
  tickets,
  orgOptions,
  operatorOptions,
  catalogPerms,
  currentUserId,
  onClose,
  onCreated,
}: {
  initialTenantId?: string;
  initialTicketNumber?: string;
  tickets: PlatformSupportTicketDirectoryItemDto[];
  orgOptions: OrganizationLookupOption[];
  operatorOptions: SupportActorLookupItem[];
  catalogPerms: RbacPermissionCatalogItemDto[];
  currentUserId: string;
  onClose: () => void;
  onCreated: (grant: SupportAccessGrantDto) => Promise<void>;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useDialogA11y(true, onClose, ref);

  const matchedInitialTicket = tickets.find(
    (row) => row.ticket.ticketNumber === initialTicketNumber
  );

  const [selectedTicketId, setSelectedTicketId] = useState(
    matchedInitialTicket?.ticket.id || tickets[0]?.ticket.id || ''
  );
  const [supportUserId, setSupportUserId] = useState(currentUserId);
  const [targetTenantId, setTargetTenantId] = useState(
    initialTenantId || matchedInitialTicket?.ticket.tenantId || tickets[0]?.ticket.tenantId || ''
  );
  const [ticketReference, setTicketReference] = useState(
    initialTicketNumber || matchedInitialTicket?.ticket.ticketNumber || tickets[0]?.ticket.ticketNumber || ''
  );
  const [scope, setScope] = useState<PlatformSupportAccessScope>('TENANT');
  const [campusId, setCampusId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(
    DEFAULT_SUPPORT_GRANT_DURATION_MINUTES
  );
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([
    'organization.view',
  ]);
  const [customPermission, setCustomPermission] = useState('');
  const [permError, setPermError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedSupportError | null>(null);
  const lockRef = useRef(false);

  const isLockedToTicket = Boolean(initialTenantId && initialTicketNumber);

  const handleSelectTicket = (tId: string) => {
    setSelectedTicketId(tId);
    const row = tickets.find((item) => item.ticket.id === tId);
    if (row) {
      setTargetTenantId(row.ticket.tenantId);
      setTicketReference(row.ticket.ticketNumber);
    }
  };

  const togglePermission = (key: string) => {
    setSelectedPermissions((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleAddCustomPermission = () => {
    setPermError(null);
    const key = customPermission.trim().toLowerCase();
    const err = validateGrantPermissionKey(key);
    if (err) {
      setPermError(err);
      return;
    }
    if (!selectedPermissions.includes(key)) {
      setSelectedPermissions((prev) => [...prev, key]);
    }
    setCustomPermission('');
  };

  const hasSensitiveSelected = selectedPermissions.some((p) =>
    isSensitiveSupportPermission(p)
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockRef.current) return;
    setError(null);

    if (!isValidUuid(supportUserId)) {
      setError(sanitizeSupportError('Support operator UUID is required.'));
      return;
    }
    if (!isValidUuid(targetTenantId)) {
      setError(sanitizeSupportError('Target tenant UUID is required.'));
      return;
    }
    if (ticketReference.trim().length < 3) {
      setError(
        sanitizeSupportError('Grant must be linked to a valid support ticket reference.')
      );
      return;
    }
    if (scope === 'CAMPUS' && !isValidUuid(campusId)) {
      setError(sanitizeSupportError('Valid campus UUID is required for CAMPUS scope.'));
      return;
    }
    if (selectedPermissions.length === 0) {
      setError(
        sanitizeSupportError('Select at least one explicit tenant permission key.')
      );
      return;
    }
    if (
      !Number.isInteger(durationMinutes) ||
      durationMinutes < MIN_SUPPORT_GRANT_DURATION_MINUTES ||
      durationMinutes > MAX_SUPPORT_GRANT_DURATION_MINUTES
    ) {
      setError(
        sanitizeSupportError(
          `Duration must be between ${MIN_SUPPORT_GRANT_DURATION_MINUTES} and ${MAX_SUPPORT_GRANT_DURATION_MINUTES} minutes.`
        )
      );
      return;
    }
    if (reason.trim().length < 5) {
      setError(
        sanitizeSupportError('Business justification must be at least 5 characters.')
      );
      return;
    }
    if (!confirmed) {
      setError(
        sanitizeSupportError('Acknowledge the scoped access request before submitting.')
      );
      return;
    }

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformSupportApi.requestSupportAccessGrant({
        supportUserId: supportUserId.trim(),
        targetTenantId: targetTenantId.trim(),
        ticketReference: ticketReference.trim(),
        reason: reason.trim(),
        allowedPermissions: selectedPermissions,
        scope,
        campusId: scope === 'CAMPUS' ? campusId.trim() : null,
        durationMinutes,
        requiresApproval: true,
      });
      await onCreated(res.data.grant);
    } catch (err) {
      setError(
        sanitizeSupportError(err, 'Failed to request support access grant.')
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-xs overscroll-contain"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        tabIndex={-1}
        className="relative w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border border-border bg-card shadow-2xl p-5 z-10 space-y-4 text-xs focus:outline-none"
      >
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <div>
            <h2 id={titleId} className="text-base font-bold text-foreground">
              Request Time-Bound Support Access Grant
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Always submitted with <code className="font-mono">requiresApproval: true</code>{' '}
              (dual-control approval by a separate operator is required before activation).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close request grant modal"
            className="p-1 rounded-lg hover:bg-muted text-muted-foreground"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {error && <SupportErrorBanner error={error} />}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          {!isLockedToTicket && tickets.length > 0 && (
            <label className="block space-y-1">
              <span className="font-medium text-foreground">
                Link Existing Support Ticket *
              </span>
              <select
                value={selectedTicketId}
                onChange={(e) => handleSelectTicket(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
              >
                {tickets.map(({ ticket, organizationName }) => (
                  <option key={ticket.id} value={ticket.id}>
                    {ticket.ticketNumber} — {organizationName} — {ticket.subject}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-foreground">Ticket Reference *</span>
              <input
                type="text"
                required
                readOnly={isLockedToTicket}
                value={ticketReference}
                onChange={(e) => setTicketReference(e.target.value)}
                placeholder="TKT-PLAT-000001"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono read-only:bg-muted"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Target Tenant *</span>
              {isLockedToTicket ? (
                <input
                  type="text"
                  readOnly
                  value={targetTenantId}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-muted text-foreground font-mono"
                />
              ) : orgOptions.length > 0 ? (
                <select
                  value={targetTenantId}
                  onChange={(e) => setTargetTenantId(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
                >
                  <option value="">Select tenant…</option>
                  {orgOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  value={targetTenantId}
                  onChange={(e) => setTargetTenantId(e.target.value)}
                  placeholder="Target tenant UUID"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
                />
              )}
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-foreground">Target Support Operator *</span>
              {operatorOptions.length > 0 ? (
                <select
                  value={supportUserId}
                  onChange={(e) => setSupportUserId(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
                >
                  {operatorOptions.map((op) => (
                    <option key={op.id} value={op.id}>
                      {op.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  value={supportUserId}
                  onChange={(e) => setSupportUserId(e.target.value)}
                  placeholder="Operator UUID"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
                />
              )}
            </label>

            <label className="space-y-1">
              <span className="font-medium text-foreground">Access Scope</span>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as PlatformSupportAccessScope)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
              >
                {SUPPORT_ACCESS_SCOPES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-foreground">
                Duration (minutes, 5–1440)
              </span>
              <input
                type="number"
                required
                min={MIN_SUPPORT_GRANT_DURATION_MINUTES}
                max={MAX_SUPPORT_GRANT_DURATION_MINUTES}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
              />
            </label>
          </div>

          {scope === 'CAMPUS' && (
            <label className="block space-y-1">
              <span className="font-medium text-foreground">Campus UUID *</span>
              <input
                type="text"
                required
                value={campusId}
                onChange={(e) => setCampusId(e.target.value)}
                placeholder="UUID of campus belonging to target tenant"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
              />
            </label>
          )}

          {/* Explicit Tenant Permission Picker */}
          <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                Allowed Tenant Permissions ({selectedPermissions.length} selected)
              </span>
              <span className="text-[10px] text-muted-foreground">
                Explicit TENANT keys only — wildcards forbidden
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
              {VERIFIED_TENANT_PERMISSION_PRESETS.map((preset) => (
                <label
                  key={preset.key}
                  className="flex items-start gap-2 p-1.5 rounded-md hover:bg-background border border-transparent hover:border-border cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedPermissions.includes(preset.key)}
                    onChange={() => togglePermission(preset.key)}
                    className="mt-0.5 rounded border-border"
                  />
                  <span className="min-w-0">
                    <span className="block font-mono font-semibold text-foreground">
                      {preset.key}
                    </span>
                    <span className="block text-[10px] text-muted-foreground">
                      {preset.label}
                    </span>
                  </span>
                </label>
              ))}
            </div>

            <div className="pt-2 border-t border-border/60 space-y-1.5">
              <div className="flex gap-2">
                <input
                  type="text"
                  list="sa09-tenant-perm-catalog"
                  value={customPermission}
                  onChange={(e) => setCustomPermission(e.target.value)}
                  placeholder="Add registered TENANT permission (e.g. academics.view)"
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono text-[11px]"
                />
                {catalogPerms.length > 0 && (
                  <datalist id="sa09-tenant-perm-catalog">
                    {catalogPerms.map((cp) => (
                      <option key={cp.key} value={cp.key} />
                    ))}
                  </datalist>
                )}
                <button
                  type="button"
                  onClick={handleAddCustomPermission}
                  className="px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-semibold"
                >
                  Add Key
                </button>
              </div>
              {permError && (
                <p className="text-[11px] text-rose-700 dark:text-rose-300">{permError}</p>
              )}
              {selectedPermissions.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {selectedPermissions.map((k) => (
                    <span
                      key={k}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10px] border ${
                        isSensitiveSupportPermission(k)
                          ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30'
                          : 'bg-background text-foreground border-border'
                      }`}
                    >
                      {k}
                      <button
                        type="button"
                        onClick={() => togglePermission(k)}
                        aria-label={`Remove permission ${k}`}
                        className="hover:text-rose-600"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {hasSensitiveSelected && (
            <div className="p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-900 dark:text-rose-200 text-[11px] flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                You selected one or more sensitive-domain permission keys (health, safeguarding,
                payroll, finance, moderation, or DSAR). Ensure explicit customer authorization is
                documented on the ticket.
              </span>
            </div>
          )}

          <label className="block space-y-1">
            <span className="font-medium text-foreground">Business Justification *</span>
            <textarea
              required
              rows={3}
              minLength={5}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why time-bound tenant inspection is required for this ticket"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
            />
          </label>

          <label className="inline-flex items-start gap-2 text-[11px]">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-border"
            />
            <span>
              I request {durationMinutes}-minute <strong className="font-mono">{scope}</strong>{' '}
              access on tenant <strong className="font-mono">{shortSupportId(targetTenantId)}</strong>{' '}
              linked to <strong className="font-mono">{ticketReference || 'ticket'}</strong> for{' '}
              {selectedPermissions.length} explicit permission(s). Dual-control approval is required
              before use.
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-border hover:bg-muted font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !confirmed}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-700 disabled:opacity-50"
            >
              {submitting ? 'Submitting Request…' : 'Submit Grant Request'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Sub-Modal: Approve / Reject / Revoke Grant ──────────────────────────────

function GrantActionConfirmModal({
  mode,
  grant,
  onClose,
  onCompleted,
}: {
  mode: 'approve' | 'reject' | 'revoke';
  grant: SupportAccessGrantDto;
  onClose: () => void;
  onCompleted: (updated: SupportAccessGrantDto) => Promise<void>;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useDialogA11y(true, onClose, ref);

  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedSupportError | null>(null);
  const lockRef = useRef(false);

  const requiresReason = mode !== 'approve';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockRef.current) return;
    setError(null);

    const trimmed = reason.trim();
    if (requiresReason && trimmed.length < 3) {
      setError(sanitizeSupportError('Reason must be at least 3 characters.'));
      return;
    }
    if (!confirmed) {
      setError(sanitizeSupportError('Please confirm this action before submitting.'));
      return;
    }

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res =
        mode === 'approve'
          ? await platformSupportApi.approveSupportAccessGrant(
              grant.id,
              trimmed || undefined
            )
          : mode === 'reject'
            ? await platformSupportApi.rejectSupportAccessGrant(grant.id, trimmed)
            : await platformSupportApi.revokeSupportAccessGrant(grant.id, trimmed);
      await onCompleted(res.data.grant);
    } catch (err) {
      setError(sanitizeSupportError(err, `Failed to ${mode} support access grant.`));
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-xs overscroll-contain"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        tabIndex={-1}
        className="relative w-full max-w-md rounded-2xl border border-border bg-card shadow-2xl p-5 z-10 space-y-4 text-xs focus:outline-none"
      >
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <h2 id={titleId} className="text-base font-bold text-foreground capitalize">
            {mode} Support Access Grant
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close grant action modal"
            className="p-1 rounded-lg hover:bg-muted text-muted-foreground"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-3 rounded-lg border border-border bg-muted/20 font-mono text-[11px] space-y-1">
          <div>Grant: {shortSupportId(grant.id)}</div>
          <div>Ticket: {grant.ticketReference}</div>
          <div>Scope: {grant.scope}</div>
          <div>Expires: {formatDate(grant.expiresAt, true)}</div>
        </div>

        {error && <SupportErrorBanner error={error} />}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <label className="block space-y-1">
            <span className="font-medium text-foreground">
              Audit Reason{requiresReason ? ' *' : ' (optional)'}
            </span>
            <textarea
              rows={3}
              required={requiresReason}
              minLength={requiresReason ? 3 : 0}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                mode === 'approve'
                  ? 'e.g. Verified tenant authorization on ticket'
                  : 'Document why this grant is being rejected/revoked'
              }
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
            />
          </label>

          <label className="inline-flex items-start gap-2 text-[11px]">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-border"
            />
            <span>
              I confirm I want to <strong>{mode}</strong> this support access grant. The backend
              will enforce RBAC and dual-control checks.
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-border hover:bg-muted font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !confirmed}
              className={`px-4 py-2 rounded-lg text-white font-semibold disabled:opacity-50 ${
                mode === 'approve'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              {submitting ? 'Submitting…' : `Confirm ${mode}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Sub-Modal: Edit SLA Policy ──────────────────────────────────────────────

function EditSlaPolicyModal({
  policy,
  onClose,
  onSaved,
}: {
  policy: PlatformSlaPolicyDto;
  onClose: () => void;
  onSaved: (updated: PlatformSlaPolicyDto) => Promise<void>;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useDialogA11y(true, onClose, ref);

  const [firstResponseMinutes, setFirstResponseMinutes] = useState(
    policy.firstResponseMinutes
  );
  const [resolutionMinutes, setResolutionMinutes] = useState(policy.resolutionMinutes);
  const [escalationAfterMinutes, setEscalationAfterMinutes] = useState(
    policy.escalationAfterMinutes
  );
  const [isActive, setIsActive] = useState(policy.isActive);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedSupportError | null>(null);
  const lockRef = useRef(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockRef.current) return;
    setError(null);

    if (resolutionMinutes < firstResponseMinutes) {
      setError(
        sanitizeSupportError(
          'Resolution target must be greater than or equal to first response target.'
        )
      );
      return;
    }
    if (!confirmed) {
      setError(sanitizeSupportError('Confirm SLA policy update before saving.'));
      return;
    }

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformSupportApi.upsertSlaPolicy({
        priority: policy.priority,
        firstResponseMinutes,
        resolutionMinutes,
        escalationAfterMinutes,
        isActive,
      });
      await onSaved(res.data);
    } catch (err) {
      setError(sanitizeSupportError(err, 'Failed to update SLA policy.'));
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-xs overscroll-contain"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        tabIndex={-1}
        className="relative w-full max-w-md rounded-2xl border border-border bg-card shadow-2xl p-5 z-10 space-y-4 text-xs focus:outline-none"
      >
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <h2 id={titleId} className="text-base font-bold text-foreground">
            Edit SLA Policy — {policy.priority}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close SLA policy modal"
            className="p-1 rounded-lg hover:bg-muted text-muted-foreground"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {error && <SupportErrorBanner error={error} />}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <label className="block space-y-1">
            <span className="font-medium text-foreground">
              First Response Minutes (1–10080)
            </span>
            <input
              type="number"
              required
              min={1}
              max={10080}
              value={firstResponseMinutes}
              onChange={(e) => setFirstResponseMinutes(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-foreground">
              Resolution Minutes (5–43200)
            </span>
            <input
              type="number"
              required
              min={5}
              max={43200}
              value={resolutionMinutes}
              onChange={(e) => setResolutionMinutes(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-foreground">
              Escalation After Minutes (5–43200)
            </span>
            <input
              type="number"
              required
              min={5}
              max={43200}
              value={escalationAfterMinutes}
              onChange={(e) => setEscalationAfterMinutes(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="inline-flex items-center gap-2 text-[11px]">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="rounded border-border"
            />
            <span>Active policy flag (note: backend ticket creation ignores false)</span>
          </label>
          <label className="inline-flex items-start gap-2 text-[11px]">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-border"
            />
            <span>I confirm updating this platform SLA policy target.</span>
          </label>
          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-border hover:bg-muted font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !confirmed}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-semibold hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? 'Saving…' : 'Save SLA Policy'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
