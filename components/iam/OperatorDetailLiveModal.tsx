'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { IamErrorBanner } from './IamErrorBanner';
import {
  platformIamApi,
  type OperatorDetailDto,
  type OperatorSecurityHistoryDto,
  type OperatorSummaryDto,
  type RbacPermissionCatalogItemDto,
  type RbacRoleSummaryDto,
} from '@/lib/api/platformIamApi';
import type { PlatformAccountLifecycleAction } from '@/lib/types/auth';
import {
  ACTIVE_CANONICAL_PERMISSION_KEYS,
  classifyPlatformPermissionKey,
  isDeprecatedPlatformPermission,
} from '@/lib/iam/canonicalCatalog';
import {
  canActorDelegateRole,
  canActorModifyTargetAccount,
  computeTargetHighestRank,
  getAllowedLifecycleActionsForStatus,
  getRoleDisplayMeta,
  sanitizeIamMutationError,
  type SanitizedIamMutationError,
} from '@/lib/iam/iamManagement';
import { formatDate } from '@/lib/utils/formatters';
import {
  CheckCircle,
  AlertTriangle,
  History,
  KeyRound,
  Lock,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';

interface OperatorDetailLiveModalProps {
  isOpen: boolean;
  onClose: () => void;
  operatorId: string | null;
  actorUserId: string | null;
  actorHighestRank: number;
  actorPermissions: ReadonlySet<string>;
  allRoles: RbacRoleSummaryDto[];
  allPermissions: RbacPermissionCatalogItemDto[];
  canUpdateUsers: boolean;
  canSuspendUsers: boolean;
  canAssignRoles: boolean;
  canRevokeSessions: boolean;
  canReadAudit: boolean;
  onOpenEditProfile: (detail: OperatorDetailDto) => void;
  onOpenLifecycleAction: (target: OperatorSummaryDto, action: PlatformAccountLifecycleAction) => void;
  onOpenRevokeSessions: (target: OperatorSummaryDto) => void;
  onMutated: () => Promise<void> | void;
  refreshSignal: number;
}

export function OperatorDetailLiveModal({
  isOpen,
  onClose,
  operatorId,
  actorUserId,
  actorHighestRank,
  actorPermissions,
  allRoles,
  allPermissions,
  canUpdateUsers,
  canSuspendUsers,
  canAssignRoles,
  canRevokeSessions,
  canReadAudit,
  onOpenEditProfile,
  onOpenLifecycleAction,
  onOpenRevokeSessions,
  onMutated,
  refreshSignal,
}: OperatorDetailLiveModalProps) {
  const [detail, setDetail] = useState<OperatorDetailDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<SanitizedIamMutationError | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'roles' | 'overrides' | 'sessions' | 'security'>('overview');

  // Security history state
  const [history, setHistory] = useState<OperatorSecurityHistoryDto | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<SanitizedIamMutationError | null>(null);

  // Assign role form
  const [assignRoleId, setAssignRoleId] = useState('');
  const [assignReason, setAssignReason] = useState('');
  const [assignTempExpiry, setAssignTempExpiry] = useState('');
  const [assignConfirmHighRank, setAssignConfirmHighRank] = useState(false);
  const [revokeAssignmentId, setRevokeAssignmentId] = useState<string | null>(null);
  const [revokeAssignmentReason, setRevokeAssignmentReason] = useState('');

  // Permission override form
  const [overridePermKey, setOverridePermKey] = useState('');
  const [overrideEffect, setOverrideEffect] = useState<'ALLOW' | 'DENY'>('DENY');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideExpiry, setOverrideExpiry] = useState('');
  const [revokeOverrideId, setRevokeOverrideId] = useState<string | null>(null);
  const [revokeOverrideReason, setRevokeOverrideReason] = useState('');

  const [mutating, setMutating] = useState(false);
  const [mutationError, setMutationError] = useState<SanitizedIamMutationError | null>(null);
  const submitLockRef = useRef(false);

  const loadDetail = useCallback(async () => {
    if (!operatorId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await platformIamApi.getOperatorDetail(operatorId);
      setDetail(res.data);
    } catch (err) {
      setError(sanitizeIamMutationError(err, 'Failed to load operator details.'));
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [operatorId]);

  const loadSecurityHistory = useCallback(async () => {
    if (!operatorId || !canReadAudit) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await platformIamApi.getOperatorSecurityHistory(operatorId);
      setHistory(res.data);
    } catch (err) {
      setHistoryError(sanitizeIamMutationError(err, 'Failed to load security history.'));
      setHistory(null);
    } finally {
      setHistoryLoading(false);
    }
  }, [operatorId, canReadAudit]);

  const detailKey = `${isOpen}:${operatorId ?? ''}:${refreshSignal}`;
  const [prevDetailKey, setPrevDetailKey] = useState(detailKey);
  if (detailKey !== prevDetailKey) {
    setPrevDetailKey(detailKey);
    if (isOpen && operatorId) {
      setMutationError(null);
      setRevokeAssignmentId(null);
      setRevokeOverrideId(null);
      setHistory(null);
    }
  }

  useEffect(() => {
    if (!isOpen || !operatorId) return;
    let cancelled = false;
    void platformIamApi
      .getOperatorDetail(operatorId)
      .then((res) => {
        if (!cancelled) {
          setDetail(res.data);
          setError(null);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(sanitizeIamMutationError(err, 'Failed to load operator details.'));
          setDetail(null);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, operatorId, refreshSignal]);

  useEffect(() => {
    if (!isOpen || !operatorId || activeTab !== 'security' || !canReadAudit || history) return;
    let cancelled = false;
    void platformIamApi
      .getOperatorSecurityHistory(operatorId)
      .then((res) => {
        if (!cancelled) {
          setHistory(res.data);
          setHistoryError(null);
          setHistoryLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setHistoryError(sanitizeIamMutationError(err, 'Failed to load security history.'));
          setHistory(null);
          setHistoryLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, operatorId, activeTab, canReadAudit, history]);

  if (!operatorId) return null;

  const isSelf = Boolean(actorUserId && actorUserId.toLowerCase() === operatorId.toLowerCase());
  const activeRoleEntries = (detail?.roleAssignments ?? []).filter(
    (ra) => ra.assignment.status === 'ACTIVE' && !ra.assignment.revokedAt
  );
  const targetHighestRank = detail
    ? computeTargetHighestRank(
        activeRoleEntries.map((ra) => ({
          key: ra.roleKey,
          isSystemCritical: allRoles.find((r) => r.key === ra.roleKey)?.isSystemCritical,
        }))
      )
    : 0;

  const lifecycleCheck = canActorModifyTargetAccount({
    actorUserId,
    targetUserId: operatorId,
    actorHighestRank,
    targetHighestRank,
    action: 'lifecycle',
  });
  const revokeSessionsCheck = canActorModifyTargetAccount({
    actorUserId,
    targetUserId: operatorId,
    actorHighestRank,
    targetHighestRank,
    action: 'revoke_sessions',
  });
  const assignRoleActorCheck = canActorModifyTargetAccount({
    actorUserId,
    targetUserId: operatorId,
    actorHighestRank,
    targetHighestRank,
    action: 'assign_role',
  });

  const allowedLifecycleActions = detail
    ? getAllowedLifecycleActionsForStatus(detail.user.status)
    : [];

  const delegableRoles = allRoles.filter((r) => {
    if (!r.isActive) return false;
    return canActorDelegateRole({
      actorHighestRank,
      actorPermissions,
      targetRole: r,
    }).allowed;
  });

  const selectedAssignRole = allRoles.find((r) => r.id === assignRoleId);
  const selectedAssignRoleMeta = selectedAssignRole ? getRoleDisplayMeta(selectedAssignRole.key) : null;
  const selectedAssignIsHighRank = (selectedAssignRoleMeta?.rank ?? 0) >= 60;

  const assignablePerms = allPermissions.filter(
    (p) =>
      p.pool === 'PLATFORM' &&
      p.isAssignable &&
      !p.isDeprecated &&
      !isDeprecatedPlatformPermission(p.key) &&
      ACTIVE_CANONICAL_PERMISSION_KEYS.has(p.key) &&
      (overrideEffect === 'DENY' || actorPermissions.has(p.key))
  );

  const handleAssignRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !assignRoleId || submitLockRef.current) return;
    if (selectedAssignIsHighRank && !assignConfirmHighRank) return;
    setMutationError(null);
    submitLockRef.current = true;
    setMutating(true);
    try {
      const expiresAtIso = assignTempExpiry ? new Date(assignTempExpiry).toISOString() : undefined;
      await platformIamApi.assignRole({
        platformUserId: detail.user.id,
        roleId: assignRoleId,
        isTemporary: Boolean(expiresAtIso),
        ...(expiresAtIso ? { expiresAt: expiresAtIso } : {}),
        ...(assignReason.trim().length >= 3 ? { reason: assignReason.trim() } : {}),
      });
      setAssignRoleId('');
      setAssignReason('');
      setAssignTempExpiry('');
      setAssignConfirmHighRank(false);
      await loadDetail();
      await onMutated();
    } catch (err) {
      setMutationError(sanitizeIamMutationError(err, 'Failed to assign platform role.'));
    } finally {
      submitLockRef.current = false;
      setMutating(false);
    }
  };

  const handleRevokeAssignment = async (assignmentId: string) => {
    if (submitLockRef.current || revokeAssignmentReason.trim().length < 3) return;
    setMutationError(null);
    submitLockRef.current = true;
    setMutating(true);
    try {
      await platformIamApi.revokeRoleAssignment(assignmentId, revokeAssignmentReason.trim());
      setRevokeAssignmentId(null);
      setRevokeAssignmentReason('');
      await loadDetail();
      await onMutated();
    } catch (err) {
      setMutationError(sanitizeIamMutationError(err, 'Failed to revoke role assignment.'));
    } finally {
      submitLockRef.current = false;
      setMutating(false);
    }
  };

  const handleCreateOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !overridePermKey || submitLockRef.current) return;
    if (overrideReason.trim().length < 3) return;
    setMutationError(null);
    submitLockRef.current = true;
    setMutating(true);
    try {
      const expiresAtIso = overrideExpiry ? new Date(overrideExpiry).toISOString() : undefined;
      await platformIamApi.createPermissionOverride({
        platformUserId: detail.user.id,
        permissionKey: overridePermKey,
        effect: overrideEffect,
        ...(expiresAtIso ? { expiresAt: expiresAtIso } : {}),
        reason: overrideReason.trim(),
      });
      setOverridePermKey('');
      setOverrideReason('');
      setOverrideExpiry('');
      await loadDetail();
      await onMutated();
    } catch (err) {
      setMutationError(sanitizeIamMutationError(err, 'Failed to create permission override.'));
    } finally {
      submitLockRef.current = false;
      setMutating(false);
    }
  };

  const handleRevokeOverride = async (overrideId: string) => {
    if (submitLockRef.current || revokeOverrideReason.trim().length < 3) return;
    setMutationError(null);
    submitLockRef.current = true;
    setMutating(true);
    try {
      await platformIamApi.revokePermissionOverride(overrideId, revokeOverrideReason.trim());
      setRevokeOverrideId(null);
      setRevokeOverrideReason('');
      await loadDetail();
      await onMutated();
    } catch (err) {
      setMutationError(sanitizeIamMutationError(err, 'Failed to revoke permission override.'));
    } finally {
      submitLockRef.current = false;
      setMutating(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!mutating) onClose();
      }}
      title="Platform Operator Security & Access Record"
      description="Authoritative backend view — no credentials, MFA secrets, recovery codes, or session tokens are displayed."
      size="xl"
    >
      <div className="space-y-5 text-xs">
        <IamErrorBanner
          error={error}
          onRefreshState={() => {
            void loadDetail();
          }}
        />
        <IamErrorBanner
          error={mutationError}
          onRefreshState={() => {
            void loadDetail();
          }}
          onDismiss={() => setMutationError(null)}
        />

        {loading && !detail ? (
          <div className="p-8 text-center text-muted-foreground">Loading operator record...</div>
        ) : detail ? (
          <>
            {/* Header Summary */}
            <div className="p-4 bg-card border border-border rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-sm text-foreground">{detail.user.displayName}</h3>
                  <Badge variant={detail.user.status === 'ACTIVE' ? 'success' : detail.user.status === 'SUSPENDED' || detail.user.status === 'LOCKED' || detail.user.status === 'DEACTIVATED' ? 'error' : 'warning'} size="sm">
                    {detail.user.status}
                  </Badge>
                  {isSelf && <Badge variant="info" size="sm">Your Account</Badge>}
                  {targetHighestRank > 0 && (
                    <Badge variant="purple" size="sm">Rank {targetHighestRank}</Badge>
                  )}
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">{detail.user.email}</div>
                <div className="font-mono text-[10px] text-muted-foreground">UUID: {detail.user.id}</div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void loadDetail();
                  }}
                  disabled={loading || mutating}
                  className="px-2.5 py-1.5 border border-border rounded-lg hover:bg-muted inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
                {canUpdateUsers && (
                  <button
                    type="button"
                    onClick={() => onOpenEditProfile(detail)}
                    className="px-2.5 py-1.5 border border-border rounded-lg hover:bg-muted inline-flex items-center gap-1 font-semibold cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit Profile
                  </button>
                )}
                {canRevokeSessions && revokeSessionsCheck.allowed && (
                  <button
                    type="button"
                    onClick={() => onOpenRevokeSessions(detail.user)}
                    className="px-2.5 py-1.5 border border-rose-200 dark:border-rose-900 text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 font-semibold cursor-pointer"
                  >
                    Revoke Sessions
                  </button>
                )}
                {canSuspendUsers &&
                  lifecycleCheck.allowed &&
                  allowedLifecycleActions.map((act) => (
                    <button
                      key={act}
                      type="button"
                      onClick={() => onOpenLifecycleAction(detail.user, act)}
                      className={`px-2.5 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                        act === 'SUSPEND' || act === 'DISABLE'
                          ? 'border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                          : 'border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                      }`}
                    >
                      {act === 'REACTIVATE'
                        ? 'Reactivate'
                        : act === 'ACTIVATE'
                          ? 'Activate'
                          : act === 'UNLOCK'
                            ? 'Unlock'
                            : act === 'DISABLE'
                              ? 'Disable'
                              : 'Suspend'}
                    </button>
                  ))}
              </div>
            </div>

            {!lifecycleCheck.allowed && canSuspendUsers && (
              <p className="text-[11px] text-muted-foreground">
                Lifecycle controls unavailable: {lifecycleCheck.reason}
              </p>
            )}

            {/* Sub-tabs */}
            <div className="border-b border-border flex flex-wrap items-center gap-4 font-semibold">
              {[
                { id: 'overview', label: 'Profile & MFA', icon: ShieldCheck },
                { id: 'roles', label: `Roles (${detail.roleAssignments.length})`, icon: Lock },
                { id: 'overrides', label: `Overrides (${detail.permissionOverrides.length})`, icon: KeyRound },
                { id: 'sessions', label: `Active Sessions (${detail.activeSessions.length})`, icon: Monitor },
                ...(canReadAudit
                  ? [{ id: 'security', label: 'Security History', icon: History }]
                  : []),
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id as typeof activeTab)}
                    className={`pb-2 px-1 border-b-2 inline-flex items-center gap-1.5 cursor-pointer ${
                      activeTab === t.id
                        ? 'border-primary text-primary'
                        : 'border-transparent text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Tab: Overview */}
            {activeTab === 'overview' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-muted/30 border border-border rounded-xl p-3">
                  <div>
                    <span className="text-[11px] text-muted-foreground block">MFA Status</span>
                    <span className={`font-semibold inline-flex items-center gap-1 ${detail.mfa.isEnabled ? 'text-emerald-600' : 'text-amber-600'}`}>
                      {detail.mfa.isEnabled ? <CheckCircle className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                      {detail.mfa.isEnabled ? 'Enabled' : 'Not Enrolled'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-muted-foreground block">Last MFA Verified</span>
                    <span className="font-mono text-foreground">{detail.mfa.lastVerifiedAt ? formatDate(detail.mfa.lastVerifiedAt, true) : '—'}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-muted-foreground block">Last Login</span>
                    <span className="font-mono text-foreground">{detail.user.lastLoginAt ? formatDate(detail.user.lastLoginAt, true) : 'Never'}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-muted-foreground block">Department</span>
                    <span className="text-foreground">{detail.user.department || '—'}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-muted-foreground block">Job Title</span>
                    <span className="text-foreground">{detail.profile?.jobTitle || '—'}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-muted-foreground block">Email Verified</span>
                    <span className="font-mono text-foreground">{detail.user.emailVerifiedAt ? formatDate(detail.user.emailVerifiedAt, false) : 'Unverified'}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-muted-foreground block">Created</span>
                    <span className="font-mono text-foreground">{formatDate(detail.user.createdAt, false)}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-muted-foreground block">Authz Version</span>
                    <span className="font-mono text-foreground">{detail.user.authzVersion ?? '—'}</span>
                  </div>
                </div>

                {detail.user.statusReason && (
                  <div className="p-3 bg-muted/40 border border-border rounded-lg">
                    <span className="font-semibold text-foreground">Status Reason: </span>
                    <span className="text-muted-foreground">{detail.user.statusReason}</span>
                  </div>
                )}

                {detail.latestInvitation && (
                  <div className="p-3 bg-muted/30 border border-border rounded-xl space-y-1">
                    <div className="font-semibold text-foreground">Latest Invitation</div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                      <span>Status: <Badge variant="neutral" size="sm">{detail.latestInvitation.status}</Badge></span>
                      <span>Role: <strong className="text-foreground">{detail.latestInvitation.roleNameSnapshot}</strong></span>
                      <span>Resends: {detail.latestInvitation.resendCount}</span>
                      <span>Expires: <span className="font-mono">{formatDate(detail.latestInvitation.expiresAt, true)}</span></span>
                    </div>
                  </div>
                )}

                <div className="p-3 bg-muted/40 border border-border rounded-xl text-[11px] text-muted-foreground space-y-1">
                  <div className="font-semibold text-foreground">Unsupported Admin Security Operations</div>
                  <p>
                    The backend does not provide endpoints for admin-initiated MFA reset, admin-initiated recovery-code regeneration, or admin-forced password reset for another operator. Those workflows remain self-service only (and mandatory-MFA roles cannot disable MFA).
                  </p>
                </div>
              </div>
            )}

            {/* Tab: Role Assignments */}
            {activeTab === 'roles' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  {detail.roleAssignments.length === 0 ? (
                    <div className="p-6 text-center text-muted-foreground border border-dashed border-border rounded-xl">
                      No role assignments recorded.
                    </div>
                  ) : (
                    detail.roleAssignments.map((ra) => {
                      const meta = getRoleDisplayMeta(ra.roleKey);
                      const isActive = ra.assignment.status === 'ACTIVE' && !ra.assignment.revokedAt;
                      return (
                        <div key={ra.assignment.id} className="p-3 bg-card border border-border rounded-xl space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-foreground">{ra.roleName}</span>
                                <Badge variant={isActive ? 'success' : 'neutral'} size="sm">{ra.assignment.status}</Badge>
                                {meta.rank !== null && <Badge variant="info" size="sm">Rank {meta.rank}</Badge>}
                                {!meta.isKnown && <Badge variant="warning" size="sm">Unrecognized Key</Badge>}
                                {ra.assignment.isTemporary && <Badge variant="warning" size="sm">Temporary</Badge>}
                              </div>
                              <div className="font-mono text-[10px] text-muted-foreground">
                                {ra.roleKey} · Assignment {ra.assignment.id}
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                Starts: {formatDate(ra.assignment.startsAt, true)}
                                {ra.assignment.expiresAt ? ` · Expires: ${formatDate(ra.assignment.expiresAt, true)}` : ''}
                              </div>
                              {ra.assignment.revocationReason && (
                                <div className="text-[11px] text-rose-600">Revoked reason: {ra.assignment.revocationReason}</div>
                              )}
                            </div>

                            {canAssignRoles && isActive && revokeAssignmentId !== ra.assignment.id && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRevokeAssignmentId(ra.assignment.id);
                                  setRevokeAssignmentReason('');
                                }}
                                className="px-2.5 py-1 text-rose-600 border border-rose-200 dark:border-rose-900 rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Revoke
                              </button>
                            )}
                          </div>

                          {revokeAssignmentId === ra.assignment.id && (
                            <div className="pt-2 border-t border-border space-y-2">
                              {(ra.roleKey === 'platform_owner' || ra.roleKey === 'super_admin') && (
                                <AlertBanner variant="warning" title="Protected Root Role">
                                  Backend advisory lock prevents revoking the last remaining Platform Owner / Super Admin assignment.
                                </AlertBanner>
                              )}
                              <div className="flex flex-col sm:flex-row gap-2">
                                <input
                                  type="text"
                                  value={revokeAssignmentReason}
                                  onChange={(e) => setRevokeAssignmentReason(e.target.value)}
                                  placeholder="Mandatory revocation reason (min 3 chars)..."
                                  className="flex-1 px-3 py-1.5 bg-muted/30 border border-border rounded-lg text-xs text-foreground"
                                />
                                <button
                                  type="button"
                                  disabled={mutating || revokeAssignmentReason.trim().length < 3}
                                  onClick={() => {
                                    void handleRevokeAssignment(ra.assignment.id);
                                  }}
                                  className="px-3 py-1.5 bg-rose-600 text-white rounded-lg font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  Confirm Revoke
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRevokeAssignmentId(null)}
                                  className="px-3 py-1.5 border border-border rounded-lg cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {canAssignRoles && (
                  assignRoleActorCheck.allowed ? (
                    <form onSubmit={handleAssignRole} className="p-3 bg-muted/30 border border-border rounded-xl space-y-3">
                      <div className="font-semibold text-foreground">Assign Additional Role</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          value={assignRoleId}
                          onChange={(e) => {
                            setAssignRoleId(e.target.value);
                            setAssignConfirmHighRank(false);
                          }}
                          disabled={mutating}
                          className="px-3 py-1.5 bg-card border border-border rounded-lg text-xs text-foreground"
                        >
                          <option value="">Select delegable role...</option>
                          {delegableRoles.map((r) => {
                            const meta = getRoleDisplayMeta(r.key);
                            return (
                              <option key={r.id} value={r.id}>
                                {r.name} {meta.rank !== null ? `(Rank ${meta.rank})` : ''}
                              </option>
                            );
                          })}
                        </select>
                        <input
                          type="datetime-local"
                          value={assignTempExpiry}
                          onChange={(e) => setAssignTempExpiry(e.target.value)}
                          disabled={mutating}
                          title="Optional expiry for temporary role assignment"
                          className="px-3 py-1.5 bg-card border border-border rounded-lg text-xs text-foreground"
                        />
                      </div>
                      <input
                        type="text"
                        maxLength={500}
                        value={assignReason}
                        onChange={(e) => setAssignReason(e.target.value)}
                        disabled={mutating}
                        placeholder="Optional assignment reason (min 3 chars if supplied)..."
                        className="w-full px-3 py-1.5 bg-card border border-border rounded-lg text-xs text-foreground"
                      />
                      {selectedAssignIsHighRank && (
                        <label className="flex items-start gap-2 text-amber-700 dark:text-amber-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={assignConfirmHighRank}
                            onChange={(e) => setAssignConfirmHighRank(e.target.checked)}
                            className="mt-0.5 rounded"
                          />
                          <span>
                            <ShieldAlert className="w-3.5 h-3.5 inline mr-1" />
                            High-rank privilege elevation: I confirm assigning <strong>{selectedAssignRole?.name}</strong> (Rank {selectedAssignRoleMeta?.rank}) to <strong>{detail.user.email}</strong>.
                          </span>
                        </label>
                      )}
                      <button
                        type="submit"
                        disabled={mutating || !assignRoleId || (selectedAssignIsHighRank && !assignConfirmHighRank)}
                        className="px-3 py-1.5 bg-primary text-primary-foreground rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {mutating ? 'Assigning...' : 'Assign Role'}
                      </button>
                    </form>
                  ) : (
                    <AlertBanner variant="info" title="Self-Assignment Blocked">
                      {assignRoleActorCheck.reason}
                    </AlertBanner>
                  )
                )}
              </div>
            )}

            {/* Tab: Permission Overrides */}
            {activeTab === 'overrides' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  {detail.permissionOverrides.length === 0 ? (
                    <div className="p-6 text-center text-muted-foreground border border-dashed border-border rounded-xl">
                      No permission overrides recorded.
                    </div>
                  ) : (
                    detail.permissionOverrides.map((ov) => {
                      const kind = classifyPlatformPermissionKey(ov.permissionKey);
                      const isActive = ov.status === 'ACTIVE' && !ov.revokedAt;
                      return (
                        <div key={ov.id} className="p-3 bg-card border border-border rounded-xl space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant={ov.effect === 'DENY' ? 'error' : 'success'} size="sm">{ov.effect}</Badge>
                                <span className="font-mono font-semibold text-foreground">{ov.permissionKey}</span>
                                <Badge variant={isActive ? 'info' : 'neutral'} size="sm">{ov.status}</Badge>
                                {kind === 'deprecated' && <Badge variant="warning" size="sm">Deprecated</Badge>}
                                {kind === 'unknown' && <Badge variant="error" size="sm">Unknown (Fail-Closed)</Badge>}
                              </div>
                              {ov.reason && <div className="text-[11px] text-muted-foreground mt-0.5">Reason: {ov.reason}</div>}
                              {ov.expiresAt && <div className="text-[10px] text-muted-foreground font-mono">Expires: {formatDate(ov.expiresAt, true)}</div>}
                            </div>

                            {canAssignRoles && isActive && revokeOverrideId !== ov.id && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRevokeOverrideId(ov.id);
                                  setRevokeOverrideReason('');
                                }}
                                className="px-2.5 py-1 text-rose-600 border border-rose-200 dark:border-rose-900 rounded-lg font-semibold cursor-pointer"
                              >
                                Revoke
                              </button>
                            )}
                          </div>

                          {revokeOverrideId === ov.id && (
                            <div className="pt-2 border-t border-border flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                value={revokeOverrideReason}
                                onChange={(e) => setRevokeOverrideReason(e.target.value)}
                                placeholder="Revocation reason (min 3 chars)..."
                                className="flex-1 px-3 py-1.5 bg-muted/30 border border-border rounded-lg text-xs text-foreground"
                              />
                              <button
                                type="button"
                                disabled={mutating || revokeOverrideReason.trim().length < 3}
                                onClick={() => {
                                  void handleRevokeOverride(ov.id);
                                }}
                                className="px-3 py-1.5 bg-rose-600 text-white rounded-lg font-semibold cursor-pointer disabled:opacity-50"
                              >
                                Confirm Revoke
                              </button>
                              <button
                                type="button"
                                onClick={() => setRevokeOverrideId(null)}
                                className="px-3 py-1.5 border border-border rounded-lg cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {canAssignRoles && (
                  <form onSubmit={handleCreateOverride} className="p-3 bg-muted/30 border border-border rounded-xl space-y-3">
                    <div className="font-semibold text-foreground">Add Permission Override</div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={overrideEffect}
                        onChange={(e) => {
                          setOverrideEffect(e.target.value as 'ALLOW' | 'DENY');
                          setOverridePermKey('');
                        }}
                        disabled={mutating}
                        className="px-3 py-1.5 bg-card border border-border rounded-lg text-xs text-foreground"
                      >
                        <option value="DENY">DENY (explicit block)</option>
                        {!isSelf && <option value="ALLOW">ALLOW (delegable grant)</option>}
                      </select>
                      <select
                        value={overridePermKey}
                        onChange={(e) => setOverridePermKey(e.target.value)}
                        disabled={mutating}
                        className="sm:col-span-2 px-3 py-1.5 bg-card border border-border rounded-lg font-mono text-xs text-foreground"
                      >
                        <option value="">Select active canonical permission...</option>
                        {assignablePerms.map((p) => (
                          <option key={p.key} value={p.key}>
                            {p.key} — {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        minLength={3}
                        maxLength={500}
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        disabled={mutating}
                        placeholder="Mandatory override reason (min 3 chars)..."
                        className="px-3 py-1.5 bg-card border border-border rounded-lg text-xs text-foreground"
                      />
                      <input
                        type="datetime-local"
                        value={overrideExpiry}
                        onChange={(e) => setOverrideExpiry(e.target.value)}
                        disabled={mutating}
                        title="Optional expiry timestamp"
                        className="px-3 py-1.5 bg-card border border-border rounded-lg text-xs text-foreground"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={mutating || !overridePermKey || overrideReason.trim().length < 3}
                      className="px-3 py-1.5 bg-primary text-primary-foreground rounded-lg font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {mutating ? 'Saving...' : 'Create Override'}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Tab: Active Sessions */}
            {activeTab === 'sessions' && (
              <div className="space-y-3">
                {detail.activeSessions.length === 0 ? (
                  <div className="p-6 text-center text-muted-foreground border border-dashed border-border rounded-xl">
                    No active sessions for this operator.
                  </div>
                ) : (
                  detail.activeSessions.map((s) => (
                    <div key={s.id} className="p-3 bg-card border border-border rounded-xl flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-foreground">{s.deviceLabel || 'Platform Session'}</span>
                          <Badge variant={s.mfaVerified ? 'success' : 'warning'} size="sm">
                            {s.mfaVerified ? 'MFA Verified' : 'MFA Unverified'}
                          </Badge>
                        </div>
                        <div className="font-mono text-[10px] text-muted-foreground">
                          ID: {s.id} {s.ipAddress ? `· IP: ${s.ipAddress}` : ''}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Expires: {formatDate(s.expiresAt, true)}
                          {s.lastActivityAt ? ` · Last activity: ${formatDate(s.lastActivityAt, true)}` : ''}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Tab: Security History */}
            {activeTab === 'security' && canReadAudit && (
              <div className="space-y-4">
                <IamErrorBanner error={historyError} onRefreshState={() => void loadSecurityHistory()} />
                {historyLoading ? (
                  <div className="p-6 text-center text-muted-foreground">Loading security history...</div>
                ) : history ? (
                  <>
                    <div className="space-y-2">
                      <div className="font-semibold text-foreground">Recent Security Events ({history.securityEvents.length})</div>
                      <div className="max-h-48 overflow-y-auto space-y-1.5">
                        {history.securityEvents.length === 0 ? (
                          <div className="text-muted-foreground p-3 border border-dashed border-border rounded-lg">No security events recorded.</div>
                        ) : (
                          history.securityEvents.map((ev) => (
                            <div key={ev.id} className="p-2.5 bg-card border border-border rounded-lg flex justify-between gap-2">
                              <div>
                                <div className="font-semibold text-foreground">{ev.eventType}</div>
                                <div className="text-[11px] text-muted-foreground">{ev.summary}</div>
                              </div>
                              <div className="text-right shrink-0">
                                <Badge variant={ev.severity === 'HIGH' || ev.severity === 'CRITICAL' ? 'error' : 'neutral'} size="sm">{ev.severity}</Badge>
                                <div className="font-mono text-[10px] text-muted-foreground mt-0.5">{formatDate(ev.occurredAt, true)}</div>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="font-semibold text-foreground">Login Attempts ({history.loginAttempts.length})</div>
                      <div className="max-h-40 overflow-y-auto space-y-1.5">
                        {history.loginAttempts.length === 0 ? (
                          <div className="text-muted-foreground p-3 border border-dashed border-border rounded-lg">No login attempts recorded.</div>
                        ) : (
                          history.loginAttempts.map((la) => (
                            <div key={la.id} className="p-2 bg-card border border-border rounded-lg flex justify-between gap-2">
                              <div>
                                <Badge variant={la.outcome === 'SUCCESS' ? 'success' : 'error'} size="sm">{la.outcome}</Badge>
                                {la.failureReason && <span className="ml-2 text-muted-foreground">{la.failureReason}</span>}
                              </div>
                              <span className="font-mono text-[10px] text-muted-foreground">{formatDate(la.attemptedAt, true)}</span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="font-semibold text-foreground">Operator Activity ({history.operatorActivity.length})</div>
                      <div className="max-h-40 overflow-y-auto space-y-1.5">
                        {history.operatorActivity.length === 0 ? (
                          <div className="text-muted-foreground p-3 border border-dashed border-border rounded-lg">No operator audit activity recorded.</div>
                        ) : (
                          history.operatorActivity.map((act) => (
                            <div key={act.id} className="p-2 bg-card border border-border rounded-lg flex justify-between gap-2">
                              <div className="min-w-0">
                                <span className="font-mono font-semibold text-foreground">{act.action}</span>
                                <span className="ml-2 text-muted-foreground">{act.resourceType}</span>
                              </div>
                              <span className="font-mono text-[10px] text-muted-foreground shrink-0">{formatDate(act.occurredAt, true)}</span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </>
                ) : null}
              </div>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
