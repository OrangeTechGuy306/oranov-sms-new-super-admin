'use client';

import React, { useRef, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { IamErrorBanner } from './IamErrorBanner';
import {
  platformIamApi,
  type RbacPermissionCatalogItemDto,
  type RbacRoleSummaryDto,
} from '@/lib/api/platformIamApi';
import {
  classifyPlatformPermissionKey,
  isDeprecatedPlatformPermission,
} from '@/lib/iam/canonicalCatalog';
import {
  getRoleDisplayMeta,
  sanitizeIamMutationError,
  type SanitizedIamMutationError,
} from '@/lib/iam/iamManagement';
import { Lock, Save, Search, ShieldAlert, Trash2 } from 'lucide-react';

// ─── 1. Create Custom Platform Role Modal ────────────────────────────────────

interface CreateCustomPlatformRoleModalProps {
  isOpen: boolean;
  onClose: () => void;
  permissions: RbacPermissionCatalogItemDto[];
  actorPermissions: ReadonlySet<string>;
  onCreated: () => Promise<void> | void;
}

export function CreateCustomPlatformRoleModal({
  isOpen,
  onClose,
  permissions,
  actorPermissions,
  onCreated,
}: CreateCustomPlatformRoleModalProps) {
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [reason, setReason] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedIamMutationError | null>(null);
  const submitLockRef = useRef(false);

  const [prevOpen, setPrevOpen] = useState(isOpen);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setError(null);
    }
  }

  // Only assignable, non-deprecated, active permissions held by actor may be selected.
  const eligiblePermissions = permissions.filter(
    (p) =>
      p.pool === 'PLATFORM' &&
      p.isAssignable &&
      !p.isDeprecated &&
      !isDeprecatedPlatformPermission(p.key) &&
      classifyPlatformPermissionKey(p.key) === 'active'
  );

  const filtered = eligiblePermissions.filter((p) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return p.key.toLowerCase().includes(q) || p.name.toLowerCase().includes(q) || p.moduleId.toLowerCase().includes(q);
  });

  const toggleKey = (permKey: string) => {
    if (!actorPermissions.has(permKey)) return;
    setSelectedKeys((prev) =>
      prev.includes(permKey) ? prev.filter((k) => k !== permKey) : [...prev, permKey]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);

    if (selectedKeys.length === 0) {
      setError({
        title: 'Validation Failed',
        message: 'Select at least one assignable permission.',
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        isCsrfError: false,
        isUncertainOutcome: false,
        isPermissionDenied: false,
        isConflict: false,
        isRateLimited: false,
        isServiceUnavailable: false,
      });
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await platformIamApi.createRole({
        key: key.trim().toLowerCase(),
        name: name.trim(),
        description: description.trim(),
        permissionKeys: selectedKeys,
        ...(reason.trim().length >= 3 ? { reason: reason.trim() } : {}),
      });
      setKey('');
      setName('');
      setDescription('');
      setReason('');
      setSelectedKeys([]);
      await onCreated();
      onClose();
    } catch (err) {
      setError(sanitizeIamMutationError(err, 'Failed to create custom platform role.'));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title="Create Custom Platform Role"
      description="Backend validates delegation boundaries: deprecated, unknown, and unheld permissions are rejected."
      size="xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <IamErrorBanner error={error} onDismiss={() => setError(null)} />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="role-slug" className="font-semibold text-foreground">Role Key (snake_case)</label>
            <input
              id="role-slug"
              type="text"
              required
              pattern="^[a-z][a-z0-9_]*$"
              value={key}
              onChange={(e) => setKey(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
              disabled={submitting}
              placeholder="e.g. regional_auditor"
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg font-mono text-sm text-foreground"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="role-name" className="font-semibold text-foreground">Role Name</label>
            <input
              id="role-name"
              type="text"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={submitting}
              placeholder="e.g. Regional Compliance Auditor"
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="role-desc" className="font-semibold text-foreground">Description</label>
          <textarea
            id="role-desc"
            rows={2}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={submitting}
            className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-xs text-foreground"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="role-reason" className="font-semibold text-foreground">Audit Reason (Optional)</label>
          <input
            id="role-reason"
            type="text"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={submitting}
            className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-xs text-foreground"
          />
        </div>

        <div className="space-y-2 border-t border-border pt-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="font-semibold text-foreground">
              Assignable Permissions ({selectedKeys.length} selected)
            </span>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search permissions..."
                className="w-full pl-8 pr-3 py-1.5 bg-muted/30 border border-border rounded-lg text-xs text-foreground"
              />
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-border border border-border rounded-xl">
            {filtered.map((p) => {
              const actorHolds = actorPermissions.has(p.key);
              const checked = selectedKeys.includes(p.key);
              return (
                <label
                  key={p.key}
                  className={`p-2.5 flex items-start gap-2.5 ${
                    actorHolds ? 'cursor-pointer hover:bg-muted/20' : 'opacity-50 cursor-not-allowed'
                  } ${checked ? 'bg-primary/5' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!actorHolds || submitting}
                    onChange={() => toggleKey(p.key)}
                    className="mt-0.5 rounded text-primary"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-foreground">{p.name}</span>
                      {(p.sensitivity === 'privileged' || p.sensitivity === 'critical') && (
                        <Badge variant="error" size="sm">{p.sensitivity}</Badge>
                      )}
                      {!actorHolds && (
                        <Badge variant="neutral" size="sm">Outside delegation boundary</Badge>
                      )}
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">{p.key}</div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-border">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 border border-border rounded-lg hover:bg-muted font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || selectedKeys.length === 0}
            className="px-4 py-2 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-primary/90 cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'Creating...' : 'Create Role'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ─── 2. Live Role Detail Modal ───────────────────────────────────────────────

interface LiveRoleDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  role: RbacRoleSummaryDto | null;
  allPermissions: RbacPermissionCatalogItemDto[];
  actorPermissions: ReadonlySet<string>;
  canManageRoles: boolean;
  onUpdated: () => Promise<void> | void;
}

export function LiveRoleDetailModal({
  isOpen,
  onClose,
  role,
  allPermissions,
  actorPermissions,
  canManageRoles,
  onUpdated,
}: LiveRoleDetailModalProps) {
  const [editing, setEditing] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [search, setSearch] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedIamMutationError | null>(null);
  const submitLockRef = useRef(false);

  const roleKey = `${isOpen}:${role?.id ?? ''}`;
  const [prevRoleKey, setPrevRoleKey] = useState(roleKey);
  if (roleKey !== prevRoleKey) {
    setPrevRoleKey(roleKey);
    if (isOpen && role) {
      setSelectedKeys([...role.directPermissions]);
      setEditing(false);
      setConfirmDelete(false);
      setReason('');
      setError(null);
    }
  }

  if (!role) return null;

  const meta = getRoleDisplayMeta(role.key);
  const isProtected = role.isSystem || role.isSystemCritical;
  const canEditThisRole = canManageRoles && !isProtected;

  const permByKey = new Map(allPermissions.map((p) => [p.key, p]));
  const deprecatedOnRole = role.effectivePermissions.filter(
    (k) => isDeprecatedPlatformPermission(k) || permByKey.get(k)?.isDeprecated
  );
  const unknownOnRole = role.effectivePermissions.filter(
    (k) => classifyPlatformPermissionKey(k) === 'unknown'
  );

  const visiblePermissions = editing
    ? allPermissions.filter(
        (p) =>
          p.pool === 'PLATFORM' &&
          p.isAssignable &&
          !p.isDeprecated &&
          (!search.trim() ||
            p.key.toLowerCase().includes(search.toLowerCase()) ||
            p.name.toLowerCase().includes(search.toLowerCase()))
      )
    : role.effectivePermissions.filter(
        (k) => !search.trim() || k.toLowerCase().includes(search.toLowerCase())
      );

  const handleSave = async () => {
    if (submitLockRef.current || isProtected) return;
    setError(null);
    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await platformIamApi.setRolePermissions(role.id, {
        permissionKeys: selectedKeys,
        ...(reason.trim().length >= 3 ? { reason: reason.trim() } : {}),
      });
      await onUpdated();
      setEditing(false);
    } catch (err) {
      setError(sanitizeIamMutationError(err, 'Failed to update role permissions.'));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (submitLockRef.current || isProtected) return;
    setError(null);
    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await platformIamApi.deleteRole(role.id);
      await onUpdated();
      onClose();
    } catch (err) {
      setError(sanitizeIamMutationError(err, 'Failed to delete custom role.'));
      setConfirmDelete(false);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={`Role Details: ${role.name}`}
      description={`Key: ${role.key} · UUID: ${role.id}`}
      size="xl"
    >
      <div className="space-y-4 text-xs">
        <IamErrorBanner error={error} onDismiss={() => setError(null)} />

        <div className="p-4 bg-card border border-border rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-sm text-foreground">{role.name}</span>
              <Badge variant={isProtected ? 'purple' : 'neutral'} size="sm">
                {isProtected ? 'System Managed' : 'Custom Role'}
              </Badge>
              {role.isSystemCritical && (
                <Badge variant="error" size="sm">
                  <ShieldAlert className="w-3 h-3 mr-1 inline" />
                  System Critical
                </Badge>
              )}
              {meta.rank !== null && (
                <Badge variant="info" size="sm">Rank {meta.rank}</Badge>
              )}
              {meta.mfaRequired && (
                <Badge variant="warning" size="sm">MFA Mandatory</Badge>
              )}
              {!meta.isKnown && isProtected && (
                <Badge variant="warning" size="sm">Unrecognized System Key</Badge>
              )}
            </div>
            <p className="text-muted-foreground">{role.description || 'No description returned by backend.'}</p>
          </div>

          {canEditThisRole && !editing && !confirmDelete && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="px-3 py-1.5 bg-muted hover:bg-muted/80 border border-border rounded-lg font-semibold cursor-pointer"
              >
                Edit Permissions
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="px-3 py-1.5 text-rose-600 border border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
            </div>
          )}
        </div>

        {isProtected && (
          <div className="p-3 bg-purple-500/10 border border-purple-500/20 rounded-xl flex items-start gap-2 text-muted-foreground">
            <Lock className="w-4 h-4 text-purple-600 shrink-0 mt-0.5" />
            <span>
              <strong className="text-foreground">Protected Canonical Role:</strong> Backend enforces{' '}
              <code className="font-mono">SYSTEM_ROLE_PROTECTED</code> — permissions cannot be overwritten and this role cannot be deleted.
            </span>
          </div>
        )}

        {confirmDelete && (
          <AlertBanner
            variant="error"
            title="Confirm Custom Role Deletion"
            action={
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  disabled={submitting}
                  className="text-xs underline cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={submitting}
                  className="px-2.5 py-1 bg-rose-600 text-white rounded text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            }
          >
            Deleting <strong>{role.key}</strong> fails closed if any active assignments or child roles exist.
          </AlertBanner>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-muted/30 border border-border rounded-xl p-3">
          <div>
            <span className="text-[11px] text-muted-foreground block">Assigned Users</span>
            <span className="font-semibold text-foreground">{role.assignedUserCount}</span>
          </div>
          <div>
            <span className="text-[11px] text-muted-foreground block">Effective Permissions</span>
            <span className="font-semibold text-foreground">{role.effectivePermissions.length}</span>
          </div>
          <div>
            <span className="text-[11px] text-muted-foreground block">Direct / Inherited</span>
            <span className="font-semibold text-foreground">
              {role.directPermissions.length} / {role.inheritedPermissions.length}
            </span>
          </div>
          <div>
            <span className="text-[11px] text-muted-foreground block">Deprecated / Unknown</span>
            <span className="font-semibold text-foreground">
              {deprecatedOnRole.length} / {unknownOnRole.length}
            </span>
          </div>
        </div>

        {(deprecatedOnRole.length > 0 || unknownOnRole.length > 0) && (
          <AlertBanner variant="warning" title="Non-Active Permission Keys Detected">
            {deprecatedOnRole.length > 0 && (
              <p>Deprecated: {deprecatedOnRole.join(', ')} (excluded from active client checks).</p>
            )}
            {unknownOnRole.length > 0 && (
              <p>Unknown: {unknownOnRole.join(', ')} (fail-closed — not recognized by dashboard catalog).</p>
            )}
          </AlertBanner>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="font-semibold text-foreground">
            {editing ? `Editing Direct Permissions (${selectedKeys.length})` : `Effective Permissions (${role.effectivePermissions.length})`}
          </span>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter permissions..."
              className="w-full pl-8 pr-3 py-1.5 bg-muted/30 border border-border rounded-lg text-xs text-foreground"
            />
          </div>
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-border border border-border rounded-xl">
          {editing
            ? (visiblePermissions as RbacPermissionCatalogItemDto[]).map((p) => {
                const actorHolds = actorPermissions.has(p.key);
                const checked = selectedKeys.includes(p.key);
                return (
                  <label
                    key={p.key}
                    className={`p-2.5 flex items-start gap-2.5 ${
                      actorHolds ? 'cursor-pointer hover:bg-muted/20' : 'opacity-50 cursor-not-allowed'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!actorHolds || submitting}
                      onChange={() =>
                        setSelectedKeys((prev) =>
                          prev.includes(p.key) ? prev.filter((k) => k !== p.key) : [...prev, p.key]
                        )
                      }
                      className="mt-0.5 rounded text-primary"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-foreground">{p.name}</div>
                      <div className="font-mono text-[10px] text-muted-foreground">{p.key}</div>
                    </div>
                  </label>
                );
              })
            : (visiblePermissions as string[]).map((permKey) => {
                const catalog = permByKey.get(permKey);
                const kind = classifyPlatformPermissionKey(permKey);
                const isInherited =
                  role.inheritedPermissions.includes(permKey) &&
                  !role.directPermissions.includes(permKey);
                return (
                  <div key={permKey} className="p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-foreground">{catalog?.name ?? permKey}</div>
                      <div className="font-mono text-[10px] text-muted-foreground">{permKey}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isInherited && <Badge variant="info" size="sm">Inherited</Badge>}
                      {kind === 'deprecated' && <Badge variant="warning" size="sm">Deprecated</Badge>}
                      {kind === 'unknown' && <Badge variant="error" size="sm">Unknown (Fail-Closed)</Badge>}
                      {kind === 'active' &&
                        catalog &&
                        (catalog.sensitivity === 'privileged' || catalog.sensitivity === 'critical') && (
                          <Badge variant="error" size="sm">{catalog.sensitivity}</Badge>
                        )}
                    </div>
                  </div>
                );
              })}
        </div>

        {editing && (
          <div className="space-y-3 pt-2 border-t border-border">
            <input
              type="text"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Optional audit reason for permission update..."
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-xs text-foreground"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedKeys([...role.directPermissions]);
                  setEditing(false);
                }}
                disabled={submitting}
                className="px-4 py-2 border border-border rounded-lg hover:bg-muted font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={submitting}
                className="px-4 py-2 bg-primary text-primary-foreground font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {submitting ? 'Saving...' : 'Save Permissions'}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
