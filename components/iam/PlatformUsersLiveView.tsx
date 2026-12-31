'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { buildAuditLogsHref } from '@/lib/audit/auditManagement';
import { PageHeader } from '@/components/layout/PageHeader';
import { Tabs } from '@/components/ui/Tabs';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Badge } from '@/components/ui/Badge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { PlatformBoundaryNotice } from './PlatformBoundaryNotice';
import { PlatformVsTenantSeparationCard } from './PlatformVsTenantSeparationCard';
import { RolePermissionMatrix } from './RolePermissionMatrix';
import { IamErrorBanner } from './IamErrorBanner';
import {
  AccountLifecycleActionModal,
  CreateOperatorLiveModal,
  EditOperatorProfileModal,
  OperatorInvitationActionModal,
  RevokeOperatorSessionsModal,
} from './OperatorModals';
import { OperatorDetailLiveModal } from './OperatorDetailLiveModal';
import {
  CreateCustomPlatformRoleModal,
  LiveRoleDetailModal,
} from './RbacLiveModals';
import {
  DecideBreakGlassModal,
  RequestBreakGlassModal,
} from './BreakGlassLiveModals';
import {
  platformIamApi,
  type BreakGlassSessionDto,
  type OperatorDetailDto,
  type OperatorInvitationDto,
  type OperatorSummaryDto,
  type RbacAuditLogRowDto,
  type RbacPermissionCatalogItemDto,
  type RbacRoleSummaryDto,
} from '@/lib/api/platformIamApi';
import type { PlatformAccountLifecycleAction } from '@/lib/types/auth';
import type { PlatformPermission, PlatformRole } from '@/lib/types/iam';
import {
  CANONICAL_PERMISSION_BY_KEY,
  CANONICAL_PLATFORM_PERMISSIONS,
  classifyPlatformPermissionKey,
  toUiPlatformPermission,
} from '@/lib/iam/canonicalCatalog';
import {
  computeActorHighestRank,
  evaluateBreakGlassActions,
  getRoleDisplayMeta,
  isInvitationActionable,
  sanitizeIamMutationError,
  type SanitizedIamMutationError,
} from '@/lib/iam/iamManagement';
import { formatDate } from '@/lib/utils/formatters';
import {
  AlertTriangle,
  CheckCircle,
  Eye,
  Grid,
  History,
  KeyRound,
  Layers,
  Lock,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldPlus,
  UserPlus,
  Users2,
} from 'lucide-react';

export function PlatformUsersLiveView() {
  const { user: authUser, session, can, roleDetails, permissions } = usePlatformAuth();

  const canReadUsers = can('iam.users.read');
  const canCreateUsers = can('iam.users.create');
  const canUpdateUsers = can('iam.users.update');
  const canSuspendUsers = can('iam.users.suspend');
  const canAssignRoles = can('iam.users.roles.assign');
  const canReadInvitations = can('iam.invitations.read');
  const canManageInvitations = can('iam.invitations.manage');
  const canReadRoles = can('iam.roles.read');
  const canCreateRoles = can('iam.roles.create');
  const canManageRoles = can('iam.roles.manage');
  const canViewPermissions = can('iam.permissions.view');
  const canReadAudit = can('audit.logs.read');
  const canRequestBreakGlass = can('iam.break_glass.request');
  const canApproveBreakGlass = can('iam.break_glass.approve');

  const actorPermissionsSet = useMemo(() => new Set(permissions), [permissions]);
  const actorHighestRank = useMemo(
    () =>
      computeActorHighestRank(
        roleDetails.length > 0
          ? roleDetails
          : authUser?.role
            ? [{ id: authUser.role }]
            : []
      ),
    [roleDetails, authUser]
  );

  // Pick initial authorized tab
  const initialTab = canReadUsers
    ? 'users'
    : canReadInvitations
      ? 'invitations'
      : canReadRoles
        ? 'roles'
        : canViewPermissions
          ? 'permissions'
          : canRequestBreakGlass || canApproveBreakGlass || canReadAudit
            ? 'break-glass'
            : 'boundary';

  const [activeTab, setActiveTab] = useState<string>(initialTab);

  // Directory states
  const [operators, setOperators] = useState<OperatorSummaryDto[]>([]);
  const [opLoading, setOpLoading] = useState(false);
  const [opError, setOpError] = useState<SanitizedIamMutationError | null>(null);
  const [opSearch, setOpSearch] = useState('');
  const [opStatusFilter, setOpStatusFilter] = useState('all');
  const [opPage, setOpPage] = useState(1);
  const opLimit = 25;

  // Invitations states
  const [invitations, setInvitations] = useState<OperatorInvitationDto[]>([]);
  const [invLoading, setInvLoading] = useState(false);
  const [invError, setInvError] = useState<SanitizedIamMutationError | null>(null);
  const [invSearch, setInvSearch] = useState('');
  const [invStatusFilter, setInvStatusFilter] = useState<'all' | 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED'>('all');
  const [invPage, setInvPage] = useState(1);

  // Roles & Permissions states
  const [roles, setRoles] = useState<RbacRoleSummaryDto[]>([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [rolesError, setRolesError] = useState<SanitizedIamMutationError | null>(null);

  const [permCatalog, setPermCatalog] = useState<RbacPermissionCatalogItemDto[]>([]);
  const [permLoading, setPermLoading] = useState(false);
  const [permError, setPermError] = useState<SanitizedIamMutationError | null>(null);
  const [permSearch, setPermSearch] = useState('');
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const syncLockRef = useRef(false);

  // Break-glass states
  const [breakGlassSessions, setBreakGlassSessions] = useState<BreakGlassSessionDto[]>([]);
  const [bgLoading, setBgLoading] = useState(false);
  const [bgError, setBgError] = useState<SanitizedIamMutationError | null>(null);
  const [bgStatusFilter, setBgStatusFilter] = useState('all');
  const [lastCreatedBreakGlass, setLastCreatedBreakGlass] = useState<BreakGlassSessionDto | null>(null);

  // RBAC audit states
  const [rbacAuditLogs, setRbacAuditLogs] = useState<RbacAuditLogRowDto[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<SanitizedIamMutationError | null>(null);
  const [auditLimit, setAuditLimit] = useState(50);

  // Modal states
  const [selectedOperatorId, setSelectedOperatorId] = useState<string | null>(null);
  const [detailRefreshSignal, setDetailRefreshSignal] = useState(0);
  const [isCreateOperatorOpen, setIsCreateOperatorOpen] = useState(false);
  const [editOperatorTarget, setEditOperatorTarget] = useState<OperatorDetailDto | null>(null);
  const [lifecycleTarget, setLifecycleTarget] = useState<{
    target: OperatorSummaryDto;
    action: PlatformAccountLifecycleAction;
  } | null>(null);
  const [revokeSessionsTarget, setRevokeSessionsTarget] = useState<OperatorSummaryDto | null>(null);
  const [invitationAction, setInvitationAction] = useState<{
    invitation: OperatorInvitationDto;
    action: 'RESEND' | 'REVOKE';
  } | null>(null);
  const [selectedRole, setSelectedRole] = useState<RbacRoleSummaryDto | null>(null);
  const [isCreateRoleOpen, setIsCreateRoleOpen] = useState(false);
  const [isRequestBreakGlassOpen, setIsRequestBreakGlassOpen] = useState(false);
  const [decideBreakGlassTarget, setDecideBreakGlassTarget] = useState<{
    session: BreakGlassSessionDto;
    decision: 'APPROVE' | 'REJECT' | 'REVOKE';
  } | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  // ── Data Loaders ──────────────────────────────────────────────────────────

  const loadOperators = useCallback(async () => {
    if (!canReadUsers) return;
    setOpLoading(true);
    setOpError(null);
    try {
      const res = await platformIamApi.listOperators({
        page: opPage,
        limit: opLimit,
        search: opSearch,
        status: opStatusFilter,
      });
      setOperators(res.data.items);
    } catch (err) {
      setOpError(sanitizeIamMutationError(err, 'Failed to load platform operators.'));
      setOperators([]);
    } finally {
      setOpLoading(false);
    }
  }, [canReadUsers, opPage, opSearch, opStatusFilter]);

  const loadInvitations = useCallback(async () => {
    if (!canReadInvitations) return;
    setInvLoading(true);
    setInvError(null);
    try {
      const res = await platformIamApi.listInvitations({
        page: invPage,
        limit: 25,
        search: invSearch,
        ...(invStatusFilter !== 'all' ? { status: invStatusFilter } : {}),
      });
      setInvitations(res.data.items);
    } catch (err) {
      setInvError(sanitizeIamMutationError(err, 'Failed to load operator invitations.'));
      setInvitations([]);
    } finally {
      setInvLoading(false);
    }
  }, [canReadInvitations, invPage, invSearch, invStatusFilter]);

  const loadRoles = useCallback(async () => {
    if (!canReadRoles) return;
    setRolesLoading(true);
    setRolesError(null);
    try {
      const res = await platformIamApi.listRoles();
      setRoles(res.data.roles);
    } catch (err) {
      setRolesError(sanitizeIamMutationError(err, 'Failed to load platform roles.'));
      setRoles([]);
    } finally {
      setRolesLoading(false);
    }
  }, [canReadRoles]);

  const loadPermissions = useCallback(async () => {
    if (!canViewPermissions) return;
    setPermLoading(true);
    setPermError(null);
    try {
      const res = await platformIamApi.listPermissions({ pool: 'PLATFORM' });
      setPermCatalog(res.data.permissions);
    } catch (err) {
      setPermError(sanitizeIamMutationError(err, 'Failed to load permissions catalog.'));
      setPermCatalog([]);
    } finally {
      setPermLoading(false);
    }
  }, [canViewPermissions]);

  const loadBreakGlass = useCallback(async () => {
    if (!canReadAudit) return;
    setBgLoading(true);
    setBgError(null);
    try {
      const res = await platformIamApi.listBreakGlassSessions({ status: bgStatusFilter });
      setBreakGlassSessions(res.data.items);
    } catch (err) {
      setBgError(sanitizeIamMutationError(err, 'Failed to load break-glass history.'));
      setBreakGlassSessions([]);
    } finally {
      setBgLoading(false);
    }
  }, [canReadAudit, bgStatusFilter]);

  const loadRbacAudit = useCallback(async () => {
    if (!canReadAudit) return;
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await platformIamApi.listRbacAuditLogs({ limit: auditLimit });
      setRbacAuditLogs(res.data.logs);
    } catch (err) {
      setAuditError(sanitizeIamMutationError(err, 'Failed to load RBAC audit logs.'));
      setRbacAuditLogs([]);
    } finally {
      setAuditLoading(false);
    }
  }, [canReadAudit, auditLimit]);

  useEffect(() => {
    if (!canReadUsers) return;
    let cancelled = false;
    void platformIamApi
      .listOperators({ page: opPage, limit: opLimit, search: opSearch, status: opStatusFilter })
      .then((res) => {
        if (!cancelled) {
          setOperators(res.data.items);
          setOpError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setOpError(sanitizeIamMutationError(err, 'Failed to load platform operators.'));
          setOperators([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [canReadUsers, opPage, opLimit, opSearch, opStatusFilter]);

  useEffect(() => {
    if (!canReadRoles) return;
    let cancelled = false;
    void platformIamApi
      .listRoles()
      .then((res) => {
        if (!cancelled) {
          setRoles(res.data.roles);
          setRolesError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setRolesError(sanitizeIamMutationError(err, 'Failed to load platform roles.'));
          setRoles([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [canReadRoles]);

  useEffect(() => {
    if (!canViewPermissions) return;
    let cancelled = false;
    void platformIamApi
      .listPermissions({ pool: 'PLATFORM' })
      .then((res) => {
        if (!cancelled) {
          setPermCatalog(res.data.permissions);
          setPermError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPermError(sanitizeIamMutationError(err, 'Failed to load permissions catalog.'));
          setPermCatalog([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [canViewPermissions]);

  useEffect(() => {
    if (activeTab !== 'invitations' || !canReadInvitations) return;
    let cancelled = false;
    void platformIamApi
      .listInvitations({
        page: invPage,
        limit: 25,
        search: invSearch,
        ...(invStatusFilter !== 'all' ? { status: invStatusFilter } : {}),
      })
      .then((res) => {
        if (!cancelled) {
          setInvitations(res.data.items);
          setInvError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setInvError(sanitizeIamMutationError(err, 'Failed to load operator invitations.'));
          setInvitations([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, canReadInvitations, invPage, invSearch, invStatusFilter]);

  useEffect(() => {
    if (activeTab !== 'break-glass' || !canReadAudit) return;
    let cancelled = false;
    void platformIamApi
      .listBreakGlassSessions({ status: bgStatusFilter })
      .then((res) => {
        if (!cancelled) {
          setBreakGlassSessions(res.data.items);
          setBgError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setBgError(sanitizeIamMutationError(err, 'Failed to load break-glass history.'));
          setBreakGlassSessions([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, canReadAudit, bgStatusFilter]);

  useEffect(() => {
    if (activeTab !== 'audit' || !canReadAudit) return;
    let cancelled = false;
    void platformIamApi
      .listRbacAuditLogs({ limit: auditLimit })
      .then((res) => {
        if (!cancelled) {
          setRbacAuditLogs(res.data.logs);
          setAuditError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAuditError(sanitizeIamMutationError(err, 'Failed to load RBAC audit logs.'));
          setRbacAuditLogs([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, canReadAudit, auditLimit]);

  const handleSyncCatalog = async () => {
    if (syncLockRef.current || !canManageRoles) return;
    syncLockRef.current = true;
    setSyncingCatalog(true);
    setSyncFeedback(null);
    setPermError(null);
    try {
      const res = await platformIamApi.syncPermissionCatalog();
      setSyncFeedback(
        `Catalog synchronized (${res.data.count} permissions, ${res.data.reconciledRolesCount} roles reconciled).`
      );
      await Promise.all([loadPermissions(), loadRoles()]);
    } catch (err) {
      setPermError(sanitizeIamMutationError(err, 'Failed to synchronize permission catalog.'));
    } finally {
      syncLockRef.current = false;
      setSyncingCatalog(false);
    }
  };

  // Convert live roles & permissions for matrix view
  const matrixRoles: PlatformRole[] = useMemo(
    () =>
      roles.map((r) => {
        const meta = getRoleDisplayMeta(r.key);
        return {
          id: r.key,
          roleUuid: r.id,
          name: r.name,
          description: r.description,
          category: r.isSystem ? 'system' : 'custom',
          isSystemManaged: r.isSystem || r.isSystemCritical,
          isSystemCritical: r.isSystemCritical,
          isPrivileged: (meta.rank ?? 0) >= 40 || r.isSystemCritical,
          rank: meta.rank ?? undefined,
          mfaRequired: meta.mfaRequired,
          permissions: r.effectivePermissions,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        };
      }),
    [roles]
  );

  const matrixPermissions: PlatformPermission[] = useMemo(
    () =>
      permCatalog.map((p) => {
        const def = CANONICAL_PERMISSION_BY_KEY.get(p.key);
        if (def) return toUiPlatformPermission(def);
        return {
          id: p.key,
          label: p.name,
          domain: 'system.operations',
          action: 'read',
          description: p.description,
          riskLevel: p.sensitivity,
          isPrivileged: p.sensitivity === 'privileged' || p.sensitivity === 'critical',
          isSystemManaged: p.isSystemDefined,
          isAssignable: p.isAssignable,
          isDeprecated: p.isDeprecated,
          status: p.isDeprecated ? 'deprecated' : 'implemented',
        };
      }),
    [permCatalog]
  );

  const filteredPermCatalog = useMemo(() => {
    if (!permSearch.trim()) return permCatalog;
    const q = permSearch.toLowerCase();
    return permCatalog.filter(
      (p) =>
        p.key.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.moduleId.toLowerCase().includes(q)
    );
  }, [permCatalog, permSearch]);

  const unknownLivePerms = useMemo(
    () => permCatalog.filter((p) => classifyPlatformPermissionKey(p.key) === 'unknown'),
    [permCatalog]
  );
  const deprecatedLivePerms = useMemo(
    () => permCatalog.filter((p) => p.isDeprecated || classifyPlatformPermissionKey(p.key) === 'deprecated'),
    [permCatalog]
  );
  const missingFromBackend = useMemo(
    () =>
      permCatalog.length > 0
        ? CANONICAL_PLATFORM_PERMISSIONS.filter(
            (cp) => !permCatalog.some((lp) => lp.key === cp.key)
          )
        : [],
    [permCatalog]
  );

  const operatorColumns: Column<OperatorSummaryDto>[] = [
    {
      key: 'identity',
      header: 'Operator',
      render: (u) => (
        <div className="min-w-0">
          <div className="font-semibold text-foreground text-xs truncate">{u.displayName}</div>
          <div className="font-mono text-[11px] text-muted-foreground truncate">{u.email}</div>
          <div className="font-mono text-[10px] text-muted-foreground">{u.id}</div>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Primary Role',
      render: (u) => {
        const meta = getRoleDisplayMeta(u.primaryRoleKey);
        return (
          <div className="flex flex-wrap items-center gap-1">
            <Badge variant={meta.isKnown ? 'purple' : 'warning'} size="sm">
              {meta.label}
            </Badge>
            {meta.rank !== null && <Badge variant="info" size="sm">R{meta.rank}</Badge>}
            {!meta.isKnown && <Badge variant="warning" size="sm">Unknown</Badge>}
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (u) => (
        <Badge
          variant={
            u.status === 'ACTIVE'
              ? 'success'
              : u.status === 'PENDING_INVITE' || u.status === 'PENDING_VERIFICATION'
                ? 'warning'
                : 'error'
          }
          size="sm"
        >
          {u.status}
        </Badge>
      ),
    },
    {
      key: 'mfa',
      header: 'MFA',
      render: (u) => (
        <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${u.mfaEnabled ? 'text-emerald-600' : 'text-amber-600'}`}>
          {u.mfaEnabled ? <CheckCircle className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
          {u.mfaEnabled ? 'Enabled' : 'Not Enrolled'}
        </span>
      ),
    },
    {
      key: 'lastLoginAt',
      header: 'Last Login',
      render: (u) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {u.lastLoginAt ? formatDate(u.lastLoginAt, true) : 'Never'}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Created',
      render: (u) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {formatDate(u.createdAt, false)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (u) => (
        <button
          type="button"
          onClick={() => setSelectedOperatorId(u.id)}
          className="px-2.5 py-1 text-[11px] font-semibold bg-muted hover:bg-muted/80 rounded-lg border border-border inline-flex items-center gap-1 cursor-pointer"
        >
          <Eye className="w-3 h-3" />
          Inspect
        </button>
      ),
    },
  ];

  const invitationColumns: Column<OperatorInvitationDto>[] = [
    {
      key: 'recipient',
      header: 'Invited Recipient',
      render: (inv) => (
        <div>
          <div className="font-semibold text-foreground text-xs">{inv.invitedName || inv.invitedEmail || '—'}</div>
          <div className="font-mono text-[11px] text-muted-foreground">{inv.invitedEmail || '—'}</div>
          <div className="font-mono text-[10px] text-muted-foreground">{inv.id}</div>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (inv) => (
        <Badge variant="purple" size="sm">{inv.roleNameSnapshot} ({inv.roleKey})</Badge>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (inv) => (
        <Badge variant={inv.status === 'ACCEPTED' ? 'success' : inv.status === 'PENDING' ? 'warning' : 'neutral'} size="sm">
          {inv.status}
        </Badge>
      ),
    },
    {
      key: 'resends',
      header: 'Resends',
      render: (inv) => <span className="font-mono text-xs">{inv.resendCount}</span>,
    },
    {
      key: 'expiresAt',
      header: 'Expires',
      render: (inv) => <span className="font-mono text-[11px] text-muted-foreground">{formatDate(inv.expiresAt, true)}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (inv) =>
        canManageInvitations && isInvitationActionable(inv.status) ? (
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setInvitationAction({ invitation: inv, action: 'RESEND' })}
              className="px-2 py-1 text-[11px] font-semibold border border-border rounded hover:bg-muted cursor-pointer"
            >
              Resend
            </button>
            <button
              type="button"
              onClick={() => setInvitationAction({ invitation: inv, action: 'REVOKE' })}
              className="px-2 py-1 text-[11px] font-semibold text-rose-600 border border-rose-200 dark:border-rose-900 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
            >
              Revoke
            </button>
          </div>
        ) : (
          <span className="text-[11px] text-muted-foreground">—</span>
        ),
    },
  ];

  const roleColumns: Column<RbacRoleSummaryDto>[] = [
    {
      key: 'role',
      header: 'Role',
      render: (r) => {
        const meta = getRoleDisplayMeta(r.key);
        return (
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-bold text-foreground text-xs">{r.name}</span>
              <Badge variant={r.isSystem || r.isSystemCritical ? 'purple' : 'neutral'} size="sm">
                {r.isSystem || r.isSystemCritical ? 'System Managed' : 'Custom'}
              </Badge>
              {r.isSystemCritical && <Badge variant="error" size="sm">Critical</Badge>}
              {meta.mfaRequired && <Badge variant="warning" size="sm">MFA Required</Badge>}
            </div>
            <div className="font-mono text-[10px] text-muted-foreground">{r.key}</div>
            <p className="text-[11px] text-muted-foreground line-clamp-1 max-w-md">{r.description}</p>
          </div>
        );
      },
    },
    {
      key: 'rank',
      header: 'Rank',
      render: (r) => {
        const meta = getRoleDisplayMeta(r.key);
        return <span className="font-mono text-xs font-semibold">{meta.rank ?? '—'}</span>;
      },
    },
    {
      key: 'users',
      header: 'Assigned Users',
      render: (r) => <span className="font-mono text-xs">{r.assignedUserCount}</span>,
    },
    {
      key: 'perms',
      header: 'Effective Perms',
      render: (r) => <span className="font-mono text-xs">{r.effectivePermissions.length}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <button
          type="button"
          onClick={() => setSelectedRole(r)}
          className="px-2.5 py-1 text-[11px] font-semibold bg-muted hover:bg-muted/80 rounded-lg border border-border cursor-pointer"
        >
          Inspect
        </button>
      ),
    },
  ];

  const permColumns: Column<RbacPermissionCatalogItemDto>[] = [
    {
      key: 'key',
      header: 'Permission Key & Name',
      render: (p) => {
        const kind = classifyPlatformPermissionKey(p.key);
        return (
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-foreground text-xs">{p.name}</span>
              <Badge variant={p.sensitivity === 'critical' || p.sensitivity === 'privileged' ? 'error' : 'neutral'} size="sm">
                {p.sensitivity}
              </Badge>
              {(p.isDeprecated || kind === 'deprecated') && (
                <Badge variant="warning" size="sm">Deprecated</Badge>
              )}
              {kind === 'unknown' && (
                <Badge variant="error" size="sm">Unknown (Fail-Closed)</Badge>
              )}
            </div>
            <div className="font-mono text-[10px] text-muted-foreground">{p.key}</div>
            <p className="text-[11px] text-muted-foreground max-w-lg">{p.description}</p>
          </div>
        );
      },
    },
    {
      key: 'moduleId',
      header: 'Module',
      render: (p) => <span className="font-mono text-[11px] text-muted-foreground">{p.moduleId}</span>,
    },
    {
      key: 'action',
      header: 'Action',
      render: (p) => <span className="font-mono text-[11px] uppercase font-semibold">{p.action}</span>,
    },
    {
      key: 'assignable',
      header: 'Assignable',
      render: (p) => (
        <Badge variant={p.isAssignable && !p.isDeprecated ? 'success' : 'neutral'} size="sm">
          {p.isAssignable && !p.isDeprecated ? 'Yes' : 'No'}
        </Badge>
      ),
    },
  ];

  const breakGlassColumns: Column<BreakGlassSessionDto>[] = [
    {
      key: 'id',
      header: 'Request & Scope',
      render: (s) => (
        <div className="space-y-0.5 max-w-sm">
          <div className="font-semibold text-foreground text-xs">{s.scope}</div>
          <div className="font-mono text-[10px] text-muted-foreground">{s.id}</div>
          <div className="text-[11px] text-muted-foreground line-clamp-2">{s.justification}</div>
        </div>
      ),
    },
    {
      key: 'requester',
      header: 'Requester',
      render: (s) => <span className="font-mono text-[10px] text-muted-foreground">{s.operatorUserId}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => (
        <Badge
          variant={
            s.status === 'ACTIVE'
              ? 'warning'
              : s.status === 'REQUESTED'
                ? 'info'
                : s.status === 'EXPIRED'
                  ? 'neutral'
                  : 'error'
          }
          size="sm"
        >
          {s.status}
        </Badge>
      ),
    },
    {
      key: 'window',
      header: 'Window / Expiry',
      render: (s) => (
        <div className="text-[11px] text-muted-foreground">
          <div>{s.requestedDurationMinutes} min</div>
          {s.expiresAt && <div className="font-mono text-[10px]">Exp: {formatDate(s.expiresAt, true)}</div>}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (s) => {
        const evalAct = evaluateBreakGlassActions({
          session: s,
          actorUserId: authUser?.id,
          canApprove: canApproveBreakGlass,
        });
        return (
          <div className="flex flex-wrap justify-end gap-1.5">
            {evalAct.sodBlocked && (
              <Badge variant="warning" size="sm">Self-Approval Blocked</Badge>
            )}
            {evalAct.canApprove && (
              <button
                type="button"
                onClick={() => setDecideBreakGlassTarget({ session: s, decision: 'APPROVE' })}
                className="px-2 py-1 text-[11px] font-semibold bg-amber-600 text-white rounded cursor-pointer"
              >
                Approve
              </button>
            )}
            {evalAct.canReject && (
              <button
                type="button"
                onClick={() => setDecideBreakGlassTarget({ session: s, decision: 'REJECT' })}
                className="px-2 py-1 text-[11px] font-semibold border border-rose-200 dark:border-rose-900 text-rose-600 rounded cursor-pointer"
              >
                Reject
              </button>
            )}
            {evalAct.canRevoke && (
              <button
                type="button"
                onClick={() => setDecideBreakGlassTarget({ session: s, decision: 'REVOKE' })}
                className="px-2 py-1 text-[11px] font-semibold bg-rose-600 text-white rounded cursor-pointer"
              >
                Revoke
              </button>
            )}
            {!evalAct.sodBlocked && !evalAct.canApprove && !evalAct.canReject && !evalAct.canRevoke && (
              <span className="text-[11px] text-muted-foreground">—</span>
            )}
          </div>
        );
      },
    },
  ];

  const auditColumns: Column<RbacAuditLogRowDto>[] = [
    {
      key: 'time',
      header: 'Timestamp',
      render: (l) => <span className="font-mono text-[11px] text-muted-foreground">{formatDate(l.createdAt, true)}</span>,
    },
    {
      key: 'action',
      header: 'Action',
      render: (l) => (
        <div>
          <span className="font-mono font-semibold text-xs text-foreground">{l.action}</span>
          {l.permissionKey && <div className="font-mono text-[10px] text-muted-foreground">{l.permissionKey}</div>}
        </div>
      ),
    },
    {
      key: 'target',
      header: 'Target',
      render: (l) => (
        <div className="font-mono text-[10px] text-muted-foreground">
          {l.targetUserId && <div>User: {l.targetUserId}</div>}
          {l.targetRoleId && <div>Role: {l.targetRoleId}</div>}
        </div>
      ),
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (l) => <span className="text-[11px] text-muted-foreground">{l.reason || '—'}</span>,
    },
  ];

  const tabs = [
    ...(canReadUsers ? [{ id: 'users', label: 'Platform Operators', icon: <Users2 className="w-4 h-4" />, count: operators.length }] : []),
    ...(canReadInvitations ? [{ id: 'invitations', label: 'Invitations', icon: <Mail className="w-4 h-4" />, count: invitations.length }] : []),
    ...(canReadRoles ? [{ id: 'roles', label: 'Roles', icon: <Layers className="w-4 h-4" />, count: roles.length }] : []),
    ...(canViewPermissions ? [{ id: 'permissions', label: 'Permissions', icon: <KeyRound className="w-4 h-4" />, count: permCatalog.length }] : []),
    ...(canReadRoles && canViewPermissions ? [{ id: 'matrix', label: 'Matrix', icon: <Grid className="w-4 h-4" /> }] : []),
    ...(canRequestBreakGlass || canApproveBreakGlass || canReadAudit
      ? [{ id: 'break-glass', label: 'Break-Glass', icon: <ShieldAlert className="w-4 h-4" />, count: canReadAudit ? breakGlassSessions.length : undefined }]
      : []),
    ...(canReadAudit ? [{ id: 'audit', label: 'RBAC Audit Logs', icon: <History className="w-4 h-4" />, count: rbacAuditLogs.length }] : []),
    { id: 'boundary', label: 'Security Boundary', icon: <Lock className="w-4 h-4" /> },
  ];

  const sessionUnknown = session?.unknownPermissionIds ?? [];
  const sessionDeprecated = session?.deprecatedPermissionIds ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Users, Canonical RBAC & Break-Glass"
        description="Live backend-authoritative control plane for platform operators, invitations, canonical roles, permissions, overrides, and audited break-glass records."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canRequestBreakGlass && (
              <button
                type="button"
                onClick={() => setIsRequestBreakGlassOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 font-semibold text-xs rounded-lg cursor-pointer"
              >
                <ShieldAlert className="w-4 h-4" />
                Request Break-Glass
              </button>
            )}
            {canCreateRoles && (
              <button
                type="button"
                onClick={() => setIsCreateRoleOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-muted hover:bg-muted/80 border border-border text-foreground font-semibold text-xs rounded-lg cursor-pointer"
              >
                <ShieldPlus className="w-4 h-4 text-primary" />
                Create Custom Role
              </button>
            )}
            {canCreateUsers && (
              <button
                type="button"
                onClick={() => setIsCreateOperatorOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-primary text-primary-foreground font-semibold text-xs rounded-lg hover:bg-primary/90 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                Invite Operator
              </button>
            )}
          </div>
        }
      />

      <PlatformBoundaryNotice isLiveApiMode />

      {(sessionUnknown.length > 0 || sessionDeprecated.length > 0) && (
        <AlertBanner variant="warning" title="Session Authorization Catalog Notice (Fail-Closed)">
          {sessionUnknown.length > 0 && (
            <p>
              Backend reported unrecognized permission key(s): <code className="font-mono">{sessionUnknown.join(', ')}</code>. They are preserved on the session snapshot for diagnostics and denied by active UI authorization checks.
            </p>
          )}
          {sessionDeprecated.length > 0 && (
            <p className="mt-1">
              Deprecated key(s) present: <code className="font-mono">{sessionDeprecated.join(', ')}</code> (excluded from active authorization decisions).
            </p>
          )}
        </AlertBanner>
      )}

      {bannerMessage && (
        <AlertBanner
          variant="info"
          title="Operation Recorded"
          action={
            <button type="button" onClick={() => setBannerMessage(null)} className="text-xs underline cursor-pointer">
              Dismiss
            </button>
          }
        >
          {bannerMessage}
        </AlertBanner>
      )}

      <Tabs tabs={tabs} activeTab={activeTab} onChange={setActiveTab} />

      {/* TAB: Operators */}
      {activeTab === 'users' && canReadUsers && (
        <div className="space-y-4">
          <IamErrorBanner error={opError} onRefreshState={() => void loadOperators()} />
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={opSearch}
              onChange={(e) => {
                setOpSearch(e.target.value);
                setOpPage(1);
              }}
              placeholder="Search by email or display name..."
              className="flex-1 min-w-[220px] px-3 py-2 bg-card border border-border rounded-lg text-xs text-foreground"
            />
            <select
              value={opStatusFilter}
              onChange={(e) => {
                setOpStatusFilter(e.target.value);
                setOpPage(1);
              }}
              className="px-3 py-2 bg-card border border-border rounded-lg text-xs text-foreground"
            >
              <option value="all">All Statuses</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="PENDING_INVITE">PENDING_INVITE</option>
              <option value="PENDING_VERIFICATION">PENDING_VERIFICATION</option>
              <option value="SUSPENDED">SUSPENDED</option>
              <option value="LOCKED">LOCKED</option>
              <option value="DEACTIVATED">DEACTIVATED</option>
            </select>
            <button
              type="button"
              onClick={() => void loadOperators()}
              disabled={opLoading}
              className="px-3 py-2 border border-border rounded-lg text-xs font-semibold hover:bg-muted inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
          <DataTable
            columns={operatorColumns}
            data={operators}
            keyExtractor={(u) => u.id}
            pageSize={opLimit}
            emptyMessage={opLoading ? 'Loading platform operators...' : 'No platform operators returned by the backend.'}
          />
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Page {opPage} (backend does not return total record count)</span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={opPage <= 1 || opLoading}
                onClick={() => setOpPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 border border-border rounded disabled:opacity-50 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={operators.length < opLimit || opLoading}
                onClick={() => setOpPage((p) => p + 1)}
                className="px-3 py-1 border border-border rounded disabled:opacity-50 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB: Invitations */}
      {activeTab === 'invitations' && canReadInvitations && (
        <div className="space-y-4">
          <IamErrorBanner error={invError} onRefreshState={() => void loadInvitations()} />
          <div className="p-3 bg-muted/40 border border-border rounded-xl text-[11px] text-muted-foreground">
            Invitation tokens and links are never exposed by the backend. Email delivery depends on backend mail configuration and cannot be confirmed from these records.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={invSearch}
              onChange={(e) => {
                setInvSearch(e.target.value);
                setInvPage(1);
              }}
              placeholder="Search invitations by email, name, or role..."
              className="flex-1 min-w-[220px] px-3 py-2 bg-card border border-border rounded-lg text-xs text-foreground"
            />
            <select
              value={invStatusFilter}
              onChange={(e) => {
                setInvStatusFilter(e.target.value as typeof invStatusFilter);
                setInvPage(1);
              }}
              className="px-3 py-2 bg-card border border-border rounded-lg text-xs text-foreground"
            >
              <option value="all">All Statuses</option>
              <option value="PENDING">PENDING</option>
              <option value="ACCEPTED">ACCEPTED</option>
              <option value="EXPIRED">EXPIRED</option>
              <option value="REVOKED">REVOKED</option>
            </select>
            <button
              type="button"
              onClick={() => void loadInvitations()}
              disabled={invLoading}
              className="px-3 py-2 border border-border rounded-lg text-xs font-semibold hover:bg-muted inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
          <DataTable
            columns={invitationColumns}
            data={invitations}
            keyExtractor={(inv) => inv.id}
            pageSize={25}
            emptyMessage={invLoading ? 'Loading invitations...' : 'No operator invitations found.'}
          />
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Page {invPage} (backend does not return total record count)</span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={invPage <= 1 || invLoading}
                onClick={() => setInvPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 border border-border rounded disabled:opacity-50 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={invitations.length < 25 || invLoading}
                onClick={() => setInvPage((p) => p + 1)}
                className="px-3 py-1 border border-border rounded disabled:opacity-50 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB: Roles */}
      {activeTab === 'roles' && canReadRoles && (
        <div className="space-y-4">
          <IamErrorBanner error={rolesError} onRefreshState={() => void loadRoles()} />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void loadRoles()}
              disabled={rolesLoading}
              className="px-3 py-1.5 border border-border rounded-lg text-xs font-semibold hover:bg-muted inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Roles
            </button>
          </div>
          <DataTable
            columns={roleColumns}
            data={roles}
            keyExtractor={(r) => r.id}
            pageSize={20}
            emptyMessage={rolesLoading ? 'Loading roles...' : 'No roles returned by backend.'}
          />
        </div>
      )}

      {/* TAB: Permissions */}
      {activeTab === 'permissions' && canViewPermissions && (
        <div className="space-y-4">
          <IamErrorBanner error={permError} onRefreshState={() => void loadPermissions()} />
          {syncFeedback && <AlertBanner variant="info" title="Catalog Sync">{syncFeedback}</AlertBanner>}
          {(unknownLivePerms.length > 0 || deprecatedLivePerms.length > 0 || missingFromBackend.length > 0) && (
            <AlertBanner variant="warning" title="Canonical Catalog Reconciliation Status">
              {deprecatedLivePerms.length > 0 && (
                <p>Deprecated keys in backend: {deprecatedLivePerms.map((p) => p.key).join(', ')} (non-assignable, fail-closed).</p>
              )}
              {unknownLivePerms.length > 0 && (
                <p>Unknown keys in backend: {unknownLivePerms.map((p) => p.key).join(', ')} (preserved for display, fail-closed).</p>
              )}
              {missingFromBackend.length > 0 && (
                <p>Canonical keys missing from backend DB catalog: {missingFromBackend.map((p) => p.key).join(', ')}.</p>
              )}
            </AlertBanner>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={permSearch}
              onChange={(e) => setPermSearch(e.target.value)}
              placeholder="Search permissions by key, name, or module..."
              className="flex-1 min-w-[220px] px-3 py-2 bg-card border border-border rounded-lg text-xs text-foreground"
            />
            {canManageRoles && (
              <button
                type="button"
                onClick={() => void handleSyncCatalog()}
                disabled={syncingCatalog}
                className="px-3 py-2 bg-muted border border-border rounded-lg text-xs font-semibold hover:bg-muted/80 cursor-pointer disabled:opacity-50"
              >
                {syncingCatalog ? 'Syncing...' : 'Sync Backend Catalog'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadPermissions()}
              disabled={permLoading}
              className="px-3 py-2 border border-border rounded-lg text-xs font-semibold hover:bg-muted inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
          <DataTable
            columns={permColumns}
            data={filteredPermCatalog}
            keyExtractor={(p) => p.key}
            pageSize={20}
            emptyMessage={permLoading ? 'Loading permissions...' : 'No platform permissions returned by backend.'}
          />
        </div>
      )}

      {/* TAB: Matrix */}
      {activeTab === 'matrix' && canReadRoles && canViewPermissions && (
        <RolePermissionMatrix roles={matrixRoles} permissions={matrixPermissions} />
      )}

      {/* TAB: Break-Glass */}
      {activeTab === 'break-glass' && (
        <div className="space-y-4">
          <AlertBanner variant="warning" title="Audited Break-Glass Governance Notice">
            Approval immediately activates the break-glass authorization record for the requested window (5–240 minutes). Separation of duties prevents self-approval or self-rejection. The current backend tracks break-glass records for governance and audit only — it does not issue temporary elevation tokens or bypass RBAC middleware automatically.
          </AlertBanner>

          {lastCreatedBreakGlass && (
            <AlertBanner variant="info" title="Break-Glass Request Submitted">
              Request ID <code className="font-mono">{lastCreatedBreakGlass.id}</code> created with status{' '}
              <strong>{lastCreatedBreakGlass.status}</strong> (scope: {lastCreatedBreakGlass.scope}, duration:{' '}
              {lastCreatedBreakGlass.requestedDurationMinutes} min). Independent approval is required before activation.
            </AlertBanner>
          )}

          {canReadAudit ? (
            <>
              <IamErrorBanner error={bgError} onRefreshState={() => void loadBreakGlass()} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  value={bgStatusFilter}
                  onChange={(e) => setBgStatusFilter(e.target.value)}
                  className="px-3 py-2 bg-card border border-border rounded-lg text-xs text-foreground"
                >
                  <option value="all">All Statuses</option>
                  <option value="REQUESTED">REQUESTED</option>
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="REJECTED">REJECTED</option>
                  <option value="REVOKED">REVOKED</option>
                  <option value="EXPIRED">EXPIRED</option>
                </select>
                <button
                  type="button"
                  onClick={() => void loadBreakGlass()}
                  disabled={bgLoading}
                  className="px-3 py-2 border border-border rounded-lg text-xs font-semibold hover:bg-muted inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh History
                </button>
                <Link
                  href={buildAuditLogsHref({ resourceType: 'platform_break_glass' })}
                  className="px-3 py-2 border border-border rounded-lg text-xs font-semibold hover:bg-muted text-primary inline-flex items-center gap-1"
                >
                  Open in Audit Logs
                </Link>
              </div>
              <DataTable
                columns={breakGlassColumns}
                data={breakGlassSessions}
                keyExtractor={(s) => s.id}
                pageSize={15}
                emptyMessage={bgLoading ? 'Loading break-glass sessions...' : 'No break-glass records found.'}
              />
            </>
          ) : (
            <div className="p-6 bg-muted/30 border border-border rounded-xl text-xs text-muted-foreground">
              Viewing break-glass request history requires <code className="font-mono">audit.logs.read</code>.
              {canRequestBreakGlass ? ' You may submit a new break-glass request using the button above.' : ''}
            </div>
          )}
        </div>
      )}

      {/* TAB: RBAC Audit Logs */}
      {activeTab === 'audit' && canReadAudit && (
        <div className="space-y-4">
          <IamErrorBanner error={auditError} onRefreshState={() => void loadRbacAudit()} />
          <div className="flex justify-end gap-2">
            <select
              value={auditLimit}
              onChange={(e) => setAuditLimit(Number(e.target.value))}
              className="px-3 py-1.5 bg-card border border-border rounded-lg text-xs text-foreground"
            >
              <option value={25}>Latest 25</option>
              <option value={50}>Latest 50</option>
              <option value={100}>Latest 100</option>
              <option value={200}>Latest 200</option>
            </select>
            <button
              type="button"
              onClick={() => void loadRbacAudit()}
              disabled={auditLoading}
              className="px-3 py-1.5 border border-border rounded-lg text-xs font-semibold hover:bg-muted inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
            <Link
              href={buildAuditLogsHref({ tab: 'rbac' })}
              className="px-3 py-1.5 border border-border rounded-lg text-xs font-semibold hover:bg-muted text-primary inline-flex items-center gap-1"
            >
              Open Central RBAC Audit Logs
            </Link>
          </div>
          <DataTable
            columns={auditColumns}
            data={rbacAuditLogs}
            keyExtractor={(l) => l.id}
            pageSize={20}
            emptyMessage={auditLoading ? 'Loading RBAC audit logs...' : 'No RBAC audit events found.'}
          />
        </div>
      )}

      {/* TAB: Boundary */}
      {activeTab === 'boundary' && <PlatformVsTenantSeparationCard />}

      {/* Modals */}
      <CreateOperatorLiveModal
        isOpen={isCreateOperatorOpen}
        onClose={() => setIsCreateOperatorOpen(false)}
        roles={roles}
        actorHighestRank={actorHighestRank}
        actorPermissions={actorPermissionsSet}
        onCreated={(detail) => {
          setBannerMessage(
            `Operator ${detail.user.email} created with status ${detail.user.status}. No invitation token was returned; inbox delivery cannot be confirmed from the API response.`
          );
          void loadOperators();
          if (canReadInvitations) void loadInvitations();
        }}
      />

      <OperatorDetailLiveModal
        isOpen={Boolean(selectedOperatorId)}
        onClose={() => setSelectedOperatorId(null)}
        operatorId={selectedOperatorId}
        actorUserId={authUser?.id ?? null}
        actorHighestRank={actorHighestRank}
        actorPermissions={actorPermissionsSet}
        allRoles={roles}
        allPermissions={permCatalog}
        canUpdateUsers={canUpdateUsers}
        canSuspendUsers={canSuspendUsers}
        canAssignRoles={canAssignRoles}
        canRevokeSessions={can('iam.sessions.revoke')}
        canReadAudit={canReadAudit}
        refreshSignal={detailRefreshSignal}
        onOpenEditProfile={(detail) => setEditOperatorTarget(detail)}
        onOpenLifecycleAction={(target, action) => setLifecycleTarget({ target, action })}
        onOpenRevokeSessions={(target) => setRevokeSessionsTarget(target)}
        onMutated={async () => {
          await Promise.all([
            loadOperators(),
            ...(canReadRoles ? [loadRoles()] : []),
          ]);
        }}
      />

      <EditOperatorProfileModal
        isOpen={Boolean(editOperatorTarget)}
        onClose={() => setEditOperatorTarget(null)}
        operator={editOperatorTarget}
        onUpdated={async () => {
          setBannerMessage('Operator profile updated.');
          setDetailRefreshSignal((n) => n + 1);
          await loadOperators();
        }}
      />

      <AccountLifecycleActionModal
        isOpen={Boolean(lifecycleTarget)}
        onClose={() => setLifecycleTarget(null)}
        target={lifecycleTarget?.target ?? null}
        action={lifecycleTarget?.action ?? null}
        onCompleted={async () => {
          setBannerMessage(
            `Account lifecycle action ${lifecycleTarget?.action ?? ''} completed for ${lifecycleTarget?.target.email ?? 'operator'}.`
          );
          setDetailRefreshSignal((n) => n + 1);
          await loadOperators();
        }}
      />

      <RevokeOperatorSessionsModal
        isOpen={Boolean(revokeSessionsTarget)}
        onClose={() => setRevokeSessionsTarget(null)}
        target={revokeSessionsTarget}
        isSelf={Boolean(
          authUser?.id &&
            revokeSessionsTarget &&
            authUser.id.toLowerCase() === revokeSessionsTarget.id.toLowerCase()
        )}
        onCompleted={async (revokedCount) => {
          setBannerMessage(`Revoked ${revokedCount} active session(s).`);
          setDetailRefreshSignal((n) => n + 1);
          await loadOperators();
        }}
      />

      <OperatorInvitationActionModal
        isOpen={Boolean(invitationAction)}
        onClose={() => setInvitationAction(null)}
        invitation={invitationAction?.invitation ?? null}
        action={invitationAction?.action ?? null}
        onCompleted={async () => {
          setBannerMessage(
            `Invitation ${invitationAction?.action === 'RESEND' ? 'resent (delivery unconfirmed)' : 'revoked'}.`
          );
          await loadInvitations();
        }}
      />

      <CreateCustomPlatformRoleModal
        isOpen={isCreateRoleOpen}
        onClose={() => setIsCreateRoleOpen(false)}
        permissions={permCatalog}
        actorPermissions={actorPermissionsSet}
        onCreated={async () => {
          setBannerMessage('Custom platform role created.');
          await loadRoles();
        }}
      />

      <LiveRoleDetailModal
        isOpen={Boolean(selectedRole)}
        onClose={() => setSelectedRole(null)}
        role={selectedRole}
        allPermissions={permCatalog}
        actorPermissions={actorPermissionsSet}
        canManageRoles={canManageRoles}
        onUpdated={async () => {
          await loadRoles();
          setBannerMessage('Role definitions refreshed from backend.');
        }}
      />

      <RequestBreakGlassModal
        isOpen={isRequestBreakGlassOpen}
        onClose={() => setIsRequestBreakGlassOpen(false)}
        onSubmitted={async (created) => {
          setLastCreatedBreakGlass(created);
          if (canReadAudit) await loadBreakGlass();
        }}
      />

      <DecideBreakGlassModal
        isOpen={Boolean(decideBreakGlassTarget)}
        onClose={() => setDecideBreakGlassTarget(null)}
        session={decideBreakGlassTarget?.session ?? null}
        decision={decideBreakGlassTarget?.decision ?? null}
        onCompleted={async () => {
          setBannerMessage(
            `Break-glass decision (${decideBreakGlassTarget?.decision ?? ''}) recorded.`
          );
          await loadBreakGlass();
        }}
      />
    </div>
  );
}
