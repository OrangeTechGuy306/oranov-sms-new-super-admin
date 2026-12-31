'use client';

import React, { useRef, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { IamErrorBanner } from './IamErrorBanner';
import {
  platformIamApi,
  type OperatorDetailDto,
  type OperatorInvitationDto,
  type OperatorSummaryDto,
  type RbacRoleSummaryDto,
} from '@/lib/api/platformIamApi';
import { platformAuthApi } from '@/lib/api/platform-auth-api';
import type { PlatformAccountLifecycleAction } from '@/lib/types/auth';
import {
  canActorDelegateRole,
  getRoleDisplayMeta,
  sanitizeIamMutationError,
  type SanitizedIamMutationError,
} from '@/lib/iam/iamManagement';
import { isPlatformRoleMfaRequired } from '@/lib/iam/canonicalCatalog';
import { ShieldAlert, Mail, UserPlus, AlertTriangle } from 'lucide-react';

// ─── 1. Create / Invite Operator Modal ───────────────────────────────────────

interface CreateOperatorLiveModalProps {
  isOpen: boolean;
  onClose: () => void;
  roles: RbacRoleSummaryDto[];
  actorHighestRank: number;
  actorPermissions: ReadonlySet<string>;
  onCreated: (detail: OperatorDetailDto) => void;
}

export function CreateOperatorLiveModal({
  isOpen,
  onClose,
  roles,
  actorHighestRank,
  actorPermissions,
  onCreated,
}: CreateOperatorLiveModalProps) {
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [department, setDepartment] = useState('');
  const [roleKey, setRoleKey] = useState('platform_operator');
  const [requireMfa, setRequireMfa] = useState(true);
  const [sendInviteEmail, setSendInviteEmail] = useState(true);
  const [expiresInHours, setExpiresInHours] = useState(72);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedIamMutationError | null>(null);
  const submitLockRef = useRef(false);

  const delegableRoles = roles.filter((r) => {
    if (!r.isActive) return false;
    return canActorDelegateRole({
      actorHighestRank,
      actorPermissions,
      targetRole: r,
    }).allowed;
  });

  const [prevOpen, setPrevOpen] = useState(isOpen);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setError(null);
      if (delegableRoles.length > 0 && !delegableRoles.some((r) => r.key === roleKey)) {
        setRoleKey(delegableRoles[0].key);
      }
    }
  }

  const selectedRoleMfaMandatory = isPlatformRoleMfaRequired(roleKey);
  const selectedRoleMeta = getRoleDisplayMeta(roleKey);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);

    const trimmedEmail = email.trim().toLowerCase();
    const trimmedFirst = firstName.trim();
    const trimmedLast = lastName.trim();
    if (!trimmedEmail || !trimmedFirst || !trimmedLast) {
      setError({
        title: 'Validation Failed',
        message: 'Email, first name, and last name are required.',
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
      const res = await platformIamApi.createOperator({
        email: trimmedEmail,
        firstName: trimmedFirst,
        lastName: trimmedLast,
        ...(department.trim() ? { department: department.trim() } : {}),
        roleKey,
        requireMfa: selectedRoleMfaMandatory ? true : requireMfa,
        sendInviteEmail,
        expiresInHours,
      });
      setEmail('');
      setFirstName('');
      setLastName('');
      setDepartment('');
      setExpiresInHours(72);
      onCreated(res.data);
      onClose();
    } catch (err) {
      setError(sanitizeIamMutationError(err, 'Failed to invite platform operator.'));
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
      title="Invite Platform Operator"
      description="Creates a pending platform account and issues a single-use cryptographic invitation. Password-based admin creation is disabled in live mode."
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <IamErrorBanner error={error} onDismiss={() => setError(null)} />

        {delegableRoles.length === 0 ? (
          <AlertBanner variant="warning" title="No Delegable Roles Available">
            You do not currently hold sufficient role rank or permissions to invite an operator into any active role.
          </AlertBanner>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="op-first-name" className="font-semibold text-foreground">
              First Name
            </label>
            <input
              id="op-first-name"
              type="text"
              required
              maxLength={80}
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              disabled={submitting}
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="op-last-name" className="font-semibold text-foreground">
              Last Name
            </label>
            <input
              id="op-last-name"
              type="text"
              required
              maxLength={80}
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              disabled={submitting}
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="op-email" className="font-semibold text-foreground flex items-center gap-1.5">
            <Mail className="w-3.5 h-3.5 text-muted-foreground" />
            Work Email Address
          </label>
          <input
            id="op-email"
            type="email"
            required
            maxLength={255}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={submitting}
            placeholder="operator@example.org"
            className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="op-role" className="font-semibold text-foreground">
              Canonical Role
            </label>
            <select
              id="op-role"
              value={roleKey}
              onChange={(e) => setRoleKey(e.target.value)}
              disabled={submitting || delegableRoles.length === 0}
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            >
              {delegableRoles.map((r) => {
                const meta = getRoleDisplayMeta(r.key);
                return (
                  <option key={r.id} value={r.key}>
                    {r.name} {meta.rank !== null ? `(Rank ${meta.rank})` : ''}
                  </option>
                );
              })}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="op-department" className="font-semibold text-foreground">
              Department (Optional)
            </label>
            <input
              id="op-department"
              type="text"
              maxLength={120}
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              disabled={submitting}
              placeholder="e.g. Platform Operations"
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="op-expiry-hours" className="font-semibold text-foreground">
              Invitation Expiry (Hours)
            </label>
            <input
              id="op-expiry-hours"
              type="number"
              min={1}
              max={336}
              value={expiresInHours}
              onChange={(e) => setExpiresInHours(Math.min(336, Math.max(1, Number(e.target.value) || 72)))}
              disabled={submitting}
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </div>
          <div className="flex flex-col justify-end gap-2 pb-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={selectedRoleMfaMandatory ? true : requireMfa}
                disabled={submitting || selectedRoleMfaMandatory}
                onChange={(e) => setRequireMfa(e.target.checked)}
                className="rounded text-primary"
              />
              <span>Require MFA enrollment</span>
              {selectedRoleMfaMandatory && (
                <Badge variant="warning" size="sm">Mandatory</Badge>
              )}
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={sendInviteEmail}
                disabled={submitting}
                onChange={(e) => setSendInviteEmail(e.target.checked)}
                className="rounded text-primary"
              />
              <span>Attempt invitation email dispatch</span>
            </label>
          </div>
        </div>

        {(selectedRoleMeta.rank ?? 0) >= 60 && (
          <AlertBanner variant="warning" title="Privileged Role Invitation">
            <strong>{selectedRoleMeta.label}</strong> grants elevated platform control authority. Verify the recipient identity before issuing this invitation.
          </AlertBanner>
        )}

        <div className="p-3 bg-muted/40 border border-border rounded-xl text-[11px] text-muted-foreground space-y-1">
          <p className="flex items-center gap-1.5 font-semibold text-foreground">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
            Invitation Token & Delivery Disclosure
          </p>
          <p>
            No invitation tokens or activation links are returned to the browser. Inbox delivery depends on backend mail configuration and cannot be confirmed from the API response.
          </p>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-border">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 border border-border rounded-lg hover:bg-muted font-medium cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || delegableRoles.length === 0}
            className="px-4 py-2 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-primary/90 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <UserPlus className="w-4 h-4" />
            {submitting ? 'Submitting...' : 'Create & Invite Operator'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ─── 2. Edit Operator Profile Modal ──────────────────────────────────────────

interface EditOperatorProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  operator: OperatorDetailDto | null;
  onUpdated: () => Promise<void> | void;
}

export function EditOperatorProfileModal({
  isOpen,
  onClose,
  operator,
  onUpdated,
}: EditOperatorProfileModalProps) {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [department, setDepartment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedIamMutationError | null>(null);
  const submitLockRef = useRef(false);

  const editKey = `${isOpen}:${operator?.user.id ?? ''}`;
  const [prevEditKey, setPrevEditKey] = useState(editKey);
  if (editKey !== prevEditKey) {
    setPrevEditKey(editKey);
    if (isOpen && operator) {
      setFirstName(operator.user.firstName ?? '');
      setLastName(operator.user.lastName ?? '');
      setDisplayName(operator.user.displayName ?? '');
      setJobTitle(operator.profile?.jobTitle ?? '');
      setDepartment(operator.user.department ?? '');
      setError(null);
    }
  }

  if (!operator) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);

    const patch: Record<string, string> = {};
    if (firstName.trim() !== (operator.user.firstName ?? '')) patch.firstName = firstName.trim();
    if (lastName.trim() !== (operator.user.lastName ?? '')) patch.lastName = lastName.trim();
    if (displayName.trim() !== (operator.user.displayName ?? '')) patch.displayName = displayName.trim();
    if (jobTitle.trim() !== (operator.profile?.jobTitle ?? '')) patch.jobTitle = jobTitle.trim();
    if (department.trim() !== (operator.user.department ?? '')) patch.department = department.trim();

    if (Object.keys(patch).length === 0) {
      setError({
        title: 'No Changes',
        message: 'Modify at least one profile field before saving.',
        statusCode: 400,
        code: 'NO_CHANGES',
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
      await platformIamApi.updateOperator(operator.user.id, patch);
      await onUpdated();
      onClose();
    } catch (err) {
      setError(sanitizeIamMutationError(err, 'Failed to update operator profile.'));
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
      title="Edit Operator Profile"
      description={`Target: ${operator.user.email} (${operator.user.id})`}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <IamErrorBanner error={error} onDismiss={() => setError(null)} />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="edit-op-first" className="font-semibold text-foreground">First Name</label>
            <input
              id="edit-op-first"
              type="text"
              maxLength={80}
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              disabled={submitting}
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="edit-op-last" className="font-semibold text-foreground">Last Name</label>
            <input
              id="edit-op-last"
              type="text"
              maxLength={80}
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              disabled={submitting}
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="edit-op-display" className="font-semibold text-foreground">Display Name</label>
          <input
            id="edit-op-display"
            type="text"
            maxLength={160}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            disabled={submitting}
            className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="edit-op-job" className="font-semibold text-foreground">Job Title</label>
            <input
              id="edit-op-job"
              type="text"
              maxLength={120}
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              disabled={submitting}
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="edit-op-dept" className="font-semibold text-foreground">Department</label>
            <input
              id="edit-op-dept"
              type="text"
              maxLength={120}
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              disabled={submitting}
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground"
            />
          </div>
        </div>

        <p className="text-[11px] text-muted-foreground bg-muted/40 border border-border rounded-lg p-2.5">
          MFA policy requirement is omitted from this editor because the backend profile update handler does not persist <code className="font-mono">requireMfa</code> changes.
        </p>

        <div className="flex justify-end gap-2 pt-3 border-t border-border">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 border border-border rounded-lg hover:bg-muted font-medium cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-primary/90 cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'Saving...' : 'Save Profile'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ─── 3. Account Lifecycle Action Modal ───────────────────────────────────────

interface AccountLifecycleActionModalProps {
  isOpen: boolean;
  onClose: () => void;
  target: OperatorSummaryDto | null;
  action: PlatformAccountLifecycleAction | null;
  onCompleted: () => Promise<void> | void;
}

const LIFECYCLE_COPY: Record<
  PlatformAccountLifecycleAction,
  { title: string; confirmLabel: string; impact: string; danger: boolean }
> = {
  ACTIVATE: {
    title: 'Activate Platform Account',
    confirmLabel: 'Confirm Activation',
    impact: 'Transitions the account to ACTIVE and clears any pending lockout state.',
    danger: false,
  },
  SUSPEND: {
    title: 'Suspend Platform Account',
    confirmLabel: 'Confirm Suspension',
    impact: 'Immediately suspends sign-in access and revokes all active sessions for this operator.',
    danger: true,
  },
  REACTIVATE: {
    title: 'Reactivate Platform Account',
    confirmLabel: 'Confirm Reactivation',
    impact: 'Restores the account to ACTIVE status and clears lockout counters.',
    danger: false,
  },
  DISABLE: {
    title: 'Disable (Deactivate) Platform Account',
    confirmLabel: 'Confirm Deactivation',
    impact: 'Marks the account DEACTIVATED and immediately revokes all active sessions.',
    danger: true,
  },
  UNLOCK: {
    title: 'Unlock Platform Account',
    confirmLabel: 'Confirm Account Unlock',
    impact: 'Resets brute-force failed login counters, clears lockout timestamps, and restores ACTIVE status.',
    danger: false,
  },
};

export function AccountLifecycleActionModal({
  isOpen,
  onClose,
  target,
  action,
  onCompleted,
}: AccountLifecycleActionModalProps) {
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedIamMutationError | null>(null);
  const submitLockRef = useRef(false);

  const lifecycleKey = `${isOpen}:${target?.id ?? ''}:${action ?? ''}`;
  const [prevLifecycleKey, setPrevLifecycleKey] = useState(lifecycleKey);
  if (lifecycleKey !== prevLifecycleKey) {
    setPrevLifecycleKey(lifecycleKey);
    if (isOpen) {
      setReason('');
      setConfirmed(false);
      setError(null);
    }
  }

  if (!target || !action) return null;
  const copy = LIFECYCLE_COPY[action];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);

    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3 || trimmedReason.length > 500) {
      setError({
        title: 'Validation Failed',
        message: 'Provide an administrative reason between 3 and 500 characters.',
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
    if (!confirmed) {
      setError({
        title: 'Confirmation Required',
        message: 'Acknowledge the impact of this account lifecycle change before submitting.',
        statusCode: 400,
        code: 'CONFIRMATION_REQUIRED',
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
      if (action === 'SUSPEND') {
        await platformIamApi.suspendOperator(target.id, trimmedReason);
      } else if (action === 'REACTIVATE') {
        await platformIamApi.reactivateOperator(target.id, trimmedReason);
      } else {
        await platformAuthApi.transitionPlatformAccountLifecycle(target.id, action, {
          reason: trimmedReason,
        });
      }
      await onCompleted();
      onClose();
    } catch (err) {
      setError(sanitizeIamMutationError(err, `Failed to ${action.toLowerCase()} account.`));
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
      title={copy.title}
      description="Authoritative backend lifecycle transition with audit trail enforcement."
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <IamErrorBanner
          error={error}
          onRefreshState={() => {
            void onCompleted();
          }}
          onDismiss={() => setError(null)}
        />

        <div className="p-3 bg-muted/40 border border-border rounded-xl space-y-1">
          <div className="font-semibold text-foreground">{target.displayName}</div>
          <div className="font-mono text-[11px] text-muted-foreground">{target.email}</div>
          <div className="font-mono text-[10px] text-muted-foreground">ID: {target.id}</div>
          <div className="pt-1 flex items-center gap-2">
            <span>Current Status:</span>
            <Badge variant="neutral" size="sm">{target.status}</Badge>
            <span>→</span>
            <Badge variant={copy.danger ? 'error' : 'success'} size="sm">{action}</Badge>
          </div>
        </div>

        <AlertBanner variant={copy.danger ? 'error' : 'warning'} title="Impact Notice">
          {copy.impact}
        </AlertBanner>

        <div className="space-y-1">
          <label htmlFor="lifecycle-reason" className="font-semibold text-foreground">
            Audit Reason (Required, 3–500 chars)
          </label>
          <textarea
            id="lifecycle-reason"
            required
            minLength={3}
            maxLength={500}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={submitting}
            placeholder="Describe the security or operational justification..."
            className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
        </div>

        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={submitting}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-0.5 rounded text-primary"
          />
          <span>
            I confirm I want to execute <strong>{action}</strong> on <strong>{target.email}</strong>.
          </span>
        </label>

        <div className="flex justify-end gap-2 pt-3 border-t border-border">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 border border-border rounded-lg hover:bg-muted font-medium cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !confirmed || reason.trim().length < 3}
            className={`px-4 py-2 font-semibold rounded-lg cursor-pointer disabled:opacity-50 ${
              copy.danger
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : 'bg-primary hover:bg-primary/90 text-primary-foreground'
            }`}
          >
            {submitting ? 'Submitting...' : copy.confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ─── 4. Force Revoke Operator Sessions Modal ─────────────────────────────────

interface RevokeOperatorSessionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  target: OperatorSummaryDto | null;
  isSelf: boolean;
  onCompleted: (revokedCount: number) => Promise<void> | void;
}

export function RevokeOperatorSessionsModal({
  isOpen,
  onClose,
  target,
  isSelf,
  onCompleted,
}: RevokeOperatorSessionsModalProps) {
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedIamMutationError | null>(null);
  const submitLockRef = useRef(false);

  const revokeSessionsKey = `${isOpen}:${target?.id ?? ''}`;
  const [prevRevokeSessionsKey, setPrevRevokeSessionsKey] = useState(revokeSessionsKey);
  if (revokeSessionsKey !== prevRevokeSessionsKey) {
    setPrevRevokeSessionsKey(revokeSessionsKey);
    if (isOpen) {
      setReason('');
      setConfirmed(false);
      setError(null);
    }
  }

  if (!target) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);

    if (reason.trim().length < 3 || !confirmed) return;

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformIamApi.revokeOperatorSessions(target.id, reason.trim());
      await onCompleted(res.data.revokedCount);
      onClose();
    } catch (err) {
      setError(sanitizeIamMutationError(err, 'Failed to revoke operator sessions.'));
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
      title="Force-Revoke Operator Sessions"
      description="Terminates all active sessions and refresh token families for the target operator."
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <IamErrorBanner error={error} onDismiss={() => setError(null)} />

        <div className="p-3 bg-muted/40 border border-border rounded-xl space-y-1">
          <div className="font-semibold text-foreground">{target.displayName}</div>
          <div className="font-mono text-[11px] text-muted-foreground">{target.email}</div>
          <div className="font-mono text-[10px] text-muted-foreground">ID: {target.id}</div>
        </div>

        <AlertBanner variant="error" title="High-Impact Security Action">
          {isSelf
            ? 'Revoking your own sessions will immediately sign you out of this browser and all other devices.'
            : 'All active browser sessions for this operator will be terminated immediately. Backend enforces strict role-rank hierarchy and DENY override rules.'}
        </AlertBanner>

        <div className="space-y-1">
          <label htmlFor="revoke-sessions-reason" className="font-semibold text-foreground">
            Revocation Reason (Required, 3–500 chars)
          </label>
          <textarea
            id="revoke-sessions-reason"
            required
            minLength={3}
            maxLength={500}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={submitting}
            className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-xs text-foreground"
          />
        </div>

        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={submitting}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-0.5 rounded text-primary"
          />
          <span>I confirm force-revoking all sessions for <strong>{target.email}</strong>.</span>
        </label>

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
            disabled={submitting || !confirmed || reason.trim().length < 3}
            className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-lg cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <ShieldAlert className="w-4 h-4" />
            {submitting ? 'Revoking...' : 'Revoke All Sessions'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ─── 5. Operator Invitation Resend / Revoke Modal ────────────────────────────

interface OperatorInvitationActionModalProps {
  isOpen: boolean;
  onClose: () => void;
  invitation: OperatorInvitationDto | null;
  action: 'RESEND' | 'REVOKE' | null;
  onCompleted: () => Promise<void> | void;
}

export function OperatorInvitationActionModal({
  isOpen,
  onClose,
  invitation,
  action,
  onCompleted,
}: OperatorInvitationActionModalProps) {
  const [expiresInHours, setExpiresInHours] = useState(72);
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedIamMutationError | null>(null);
  const submitLockRef = useRef(false);

  const invitationKey = `${isOpen}:${invitation?.id ?? ''}:${action ?? ''}`;
  const [prevInvitationKey, setPrevInvitationKey] = useState(invitationKey);
  if (invitationKey !== prevInvitationKey) {
    setPrevInvitationKey(invitationKey);
    if (isOpen) {
      setExpiresInHours(72);
      setReason('');
      setConfirmed(false);
      setError(null);
    }
  }

  if (!invitation || !action) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);

    if (action === 'REVOKE' && (reason.trim().length < 3 || !confirmed)) return;

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      if (action === 'RESEND') {
        await platformIamApi.resendInvitation(invitation.id, expiresInHours);
      } else {
        await platformIamApi.revokeInvitation(invitation.id, reason.trim());
      }
      await onCompleted();
      onClose();
    } catch (err) {
      setError(
        sanitizeIamMutationError(
          err,
          `Failed to ${action === 'RESEND' ? 'resend' : 'revoke'} invitation.`
        )
      );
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
      title={action === 'RESEND' ? 'Resend Operator Invitation' : 'Revoke Operator Invitation'}
      description={`Invitation ID: ${invitation.id}`}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <IamErrorBanner
          error={error}
          onRefreshState={() => {
            void onCompleted();
          }}
          onDismiss={() => setError(null)}
        />

        <div className="p-3 bg-muted/40 border border-border rounded-xl space-y-1">
          <div className="font-semibold text-foreground">{invitation.invitedEmail ?? invitation.invitedName ?? 'Operator'}</div>
          <div className="text-muted-foreground">Role: <strong>{invitation.roleNameSnapshot}</strong> ({invitation.roleKey})</div>
          <div className="text-muted-foreground">Status: <Badge variant="neutral" size="sm">{invitation.status}</Badge></div>
        </div>

        {action === 'RESEND' ? (
          <>
            <AlertBanner variant="warning" title="Non-Delivery & Token Replacement Notice">
              Resending invalidates the previous invitation token and generates a new token. Inbox delivery cannot be confirmed from the API response.
            </AlertBanner>
            <div className="space-y-1">
              <label htmlFor="resend-hours" className="font-semibold text-foreground">
                New Expiry Window (Hours, 1–336)
              </label>
              <input
                id="resend-hours"
                type="number"
                min={1}
                max={336}
                value={expiresInHours}
                onChange={(e) => setExpiresInHours(Math.min(336, Math.max(1, Number(e.target.value) || 72)))}
                disabled={submitting}
                className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground"
              />
            </div>
          </>
        ) : (
          <>
            <AlertBanner variant="error" title="Revocation Impact">
              Revoking this invitation permanently invalidates the link. Accepted or already-revoked invitations cannot be modified.
            </AlertBanner>
            <div className="space-y-1">
              <label htmlFor="revoke-invite-reason" className="font-semibold text-foreground">
                Revocation Reason (Required, 3–500 chars)
              </label>
              <textarea
                id="revoke-invite-reason"
                required
                minLength={3}
                maxLength={500}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={submitting}
                className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-xs text-foreground"
              />
            </div>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={submitting}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5 rounded text-primary"
              />
              <span>I confirm revoking this invitation.</span>
            </label>
          </>
        )}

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
            disabled={submitting || (action === 'REVOKE' && (!confirmed || reason.trim().length < 3))}
            className={`px-4 py-2 font-semibold rounded-lg cursor-pointer disabled:opacity-50 ${
              action === 'REVOKE'
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : 'bg-primary hover:bg-primary/90 text-primary-foreground'
            }`}
          >
            {submitting
              ? 'Submitting...'
              : action === 'RESEND'
                ? 'Resend Invitation'
                : 'Revoke Invitation'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
