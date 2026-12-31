'use client';

import React, { useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { platformService } from '@/lib/api/platformService';
import type { OrganizationOwnerInvitationItem } from '@/lib/organizations/organizationDetailsMapper';
import {
  sanitizeOrganizationMutationError,
  validateRevokeOwnerInvitationForm,
  type SanitizedOrganizationMutationError,
} from '@/lib/organizations/organizationManagement';
import { formatDate } from '@/lib/utils/formatters';

export type OwnerInvitationActionMode = 'resend' | 'revoke';

export interface OwnerInvitationActionModalProps {
  isOpen: boolean;
  mode: OwnerInvitationActionMode;
  organizationId: string;
  organizationName: string;
  /** Target invitation row when acting on a specific invitation; null only when issuing a fresh invitation via resend without invitationId. */
  invitation: OrganizationOwnerInvitationItem | null;
  onClose: () => void;
  onCompleted: (message: string) => void;
  onRefreshInvitations: () => void;
}

export function OwnerInvitationActionModal({
  isOpen,
  mode,
  organizationId,
  organizationName,
  invitation,
  onClose,
  onCompleted,
  onRefreshInvitations,
}: OwnerInvitationActionModalProps) {
  const [reason, setReason] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] =
    useState<SanitizedOrganizationMutationError | null>(null);
  const [isPending, setIsPending] = useState(false);
  const lockRef = useRef(false);

  const isRevoke = mode === 'revoke';

  const handleClose = () => {
    if (lockRef.current) return;
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockRef.current) return;

    if (!acknowledged) {
      setFieldErrors({
        confirm: isRevoke
          ? 'Confirm that you want to revoke this owner invitation.'
          : 'Confirm that you want to issue a replacement owner invitation.',
      });
      return;
    }

    if (isRevoke) {
      if (!invitation) return;
      const { payload, fieldErrors: validationErrors } =
        validateRevokeOwnerInvitationForm(reason);
      if (!payload || Object.keys(validationErrors).length > 0) {
        setFieldErrors(validationErrors);
        return;
      }

      lockRef.current = true;
      setIsPending(true);
      setFieldErrors({});
      setSubmitError(null);

      try {
        const res = await platformService.revokeOrganizationOwnerInvitation(
          organizationId,
          invitation.id,
          payload
        );
        onCompleted(
          `Owner invitation ${res.data.id} confirmed as ${res.data.status.toUpperCase()} by the backend.`
        );
        onClose();
      } catch (err) {
        const sanitized = sanitizeOrganizationMutationError(
          err,
          'revoke_owner_invitation'
        );
        setSubmitError(sanitized);
        if (Object.keys(sanitized.fieldErrors).length > 0) {
          setFieldErrors(sanitized.fieldErrors);
        }
      } finally {
        lockRef.current = false;
        setIsPending(false);
      }
      return;
    }

    lockRef.current = true;
    setIsPending(true);
    setFieldErrors({});
    setSubmitError(null);

    try {
      const payload = invitation ? { invitationId: invitation.id } : {};
      const res = await platformService.resendOrganizationOwnerInvitation(
        organizationId,
        payload
      );
      // Backend does not expose emailDispatchStatus or guarantee delivery.
      onCompleted(
        `Replacement owner invitation accepted by the backend (ID: ${res.data.id}, expires ${formatDate(res.data.expiresAt, true)}). Email dispatch is processed separately and delivery cannot be confirmed from this response.`
      );
      onClose();
    } catch (err) {
      const sanitized = sanitizeOrganizationMutationError(
        err,
        'resend_owner_invitation'
      );
      setSubmitError(sanitized);
      if (Object.keys(sanitized.fieldErrors).length > 0) {
        setFieldErrors(sanitized.fieldErrors);
      }
    } finally {
      lockRef.current = false;
      setIsPending(false);
    }
  };

  const submitDisabled =
    isPending ||
    !acknowledged ||
    (isRevoke && (!invitation || reason.trim().length < 3));

  const title = isRevoke
    ? `Revoke Owner Invitation — ${organizationName}`
    : invitation
      ? `Resend Owner Invitation — ${organizationName}`
      : `Issue Owner Invitation — ${organizationName}`;

  const description = isRevoke
    ? 'Calls POST /api/platform/v1/organizations/{organizationId}/owner-invitations/{invitationId}/revoke. Updates only after backend confirmation.'
    : 'Calls POST /api/platform/v1/organizations/{organizationId}/owner-invitations/resend. Creates a new invitation token and supersedes any active pending invitation for the owner.';

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      size="lg"
      title={title}
      description={description}
      footer={
        <>
          <button
            type="button"
            onClick={handleClose}
            disabled={isPending}
            className="px-4 py-2 text-xs font-semibold rounded-lg border border-border text-foreground hover:bg-muted disabled:opacity-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="owner-invitation-action-form"
            disabled={submitDisabled}
            data-testid={
              isRevoke
                ? 'confirm-revoke-invitation-btn'
                : 'confirm-resend-invitation-btn'
            }
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer transition-colors ${
              isRevoke
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : 'bg-primary hover:bg-primary/90 text-primary-foreground'
            }`}
          >
            {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {isPending
              ? isRevoke
                ? 'Revoking Invitation...'
                : 'Submitting Resend...'
              : isRevoke
                ? 'Confirm Revocation'
                : invitation
                  ? 'Confirm Resend'
                  : 'Confirm Issue Invitation'}
          </button>
        </>
      }
    >
      <form
        id="owner-invitation-action-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4 text-xs"
      >
        {invitation ? (
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-lg bg-muted/40 border border-border">
            <div>
              <dt className="text-[11px] font-medium text-muted-foreground">
                Invitation ID
              </dt>
              <dd className="mt-0.5 font-mono text-foreground break-all">
                {invitation.id}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-muted-foreground">
                Invited Email
              </dt>
              <dd className="mt-0.5 font-mono text-foreground break-all">
                {invitation.invitedEmail}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-muted-foreground">
                Current Status
              </dt>
              <dd className="mt-1">
                <Badge status={invitation.status} size="sm" />
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-muted-foreground">
                Expires At
              </dt>
              <dd className="mt-0.5 font-mono text-foreground">
                {formatDate(invitation.expiresAt, true)}
              </dd>
            </div>
          </dl>
        ) : (
          <div className="p-3.5 rounded-lg bg-muted/40 border border-border text-muted-foreground">
            The backend will locate the active organization owner (or latest
            pending/expired invitation) and create a new invitation record.
          </div>
        )}

        {submitError && (
          <AlertBanner
            variant={
              submitError.isCsrf || submitError.isUncertainOutcome
                ? 'warning'
                : 'error'
            }
            title={submitError.title}
            action={
              submitError.isCsrf ? (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Refresh Page
                </button>
              ) : submitError.isUncertainOutcome || submitError.isConflict ? (
                <button
                  type="button"
                  onClick={() => {
                    onRefreshInvitations();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Refresh Invitations
                </button>
              ) : undefined
            }
          >
            <p>{submitError.message}</p>
          </AlertBanner>
        )}

        <AlertBanner
          variant={isRevoke ? 'error' : 'warning'}
          title={isRevoke ? 'Consequence of Revocation' : 'Important Resend Behavior'}
        >
          <p className="flex items-start gap-1.5 leading-relaxed">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              {isRevoke
                ? 'Revoking permanently invalidates this invitation link and cancels any pending email dispatch. Accepted invitations cannot be revoked. Invitation records are retained for audit history rather than deleted.'
                : 'Resending creates a brand-new invitation token and supersedes (revokes) any existing pending invitation for this owner. No automatic retry is performed if the request times out. Confirming this request does not guarantee email inbox delivery; backend email dispatch runs separately and its delivery status is not returned by this endpoint.'}
            </span>
          </p>
        </AlertBanner>

        {isRevoke && (
          <div className="space-y-1.5">
            <label
              htmlFor="revoke-invitation-reason"
              className="font-semibold text-foreground block"
            >
              Revocation Reason <span className="text-rose-500">*</span>
            </label>
            <textarea
              id="revoke-invitation-reason"
              rows={3}
              maxLength={500}
              value={reason}
              disabled={isPending}
              onChange={(e) => {
                setReason(e.target.value);
                if (fieldErrors.reason) {
                  setFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next.reason;
                    return next;
                  });
                }
              }}
              placeholder="Explain why this owner invitation is being revoked (3–500 characters)..."
              className={`w-full px-3 py-2 rounded-lg border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-primary/40 ${
                fieldErrors.reason ? 'border-rose-500' : 'border-border'
              }`}
            />
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>
                {fieldErrors.reason ? (
                  <span role="alert" className="text-rose-600 dark:text-rose-400">
                    {fieldErrors.reason}
                  </span>
                ) : (
                  'Recorded in the platform audit trail and invitation history.'
                )}
              </span>
              <span className="font-mono">{reason.trim().length}/500</span>
            </div>
          </div>
        )}

        <label
          className={`flex items-start gap-2 p-3 rounded-lg border cursor-pointer ${
            isRevoke
              ? 'border-rose-200 dark:border-rose-900 bg-rose-50/40 dark:bg-rose-950/20'
              : 'border-amber-200 dark:border-amber-900 bg-amber-50/40 dark:bg-amber-950/20'
          }`}
        >
          <input
            type="checkbox"
            checked={acknowledged}
            disabled={isPending}
            onChange={(e) => {
              setAcknowledged(e.target.checked);
              if (fieldErrors.confirm) {
                setFieldErrors((prev) => {
                  const next = { ...prev };
                  delete next.confirm;
                  return next;
                });
              }
            }}
            className="mt-0.5"
          />
          <span className="text-[11px] text-foreground">
            {isRevoke
              ? `I confirm revoking owner invitation ${invitation?.id ?? ''} for ${invitation?.invitedEmail ?? organizationName}.`
              : `I confirm issuing a replacement owner invitation for ${invitation?.invitedEmail ?? organizationName}, invalidating any prior pending link.`}
          </span>
        </label>
        {fieldErrors.confirm && (
          <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
            {fieldErrors.confirm}
          </p>
        )}
      </form>
    </Modal>
  );
}
