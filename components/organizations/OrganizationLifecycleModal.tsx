'use client';

import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { platformService } from '@/lib/api/platformService';
import type { OrganizationDetailViewModel } from '@/lib/organizations/organizationDetailsMapper';
import {
  getAllowedLifecycleTransitions,
  isPreActivationLifecycleStatus,
  sanitizeOrganizationMutationError,
  validateLifecycleTransitionForm,
  type SanitizedOrganizationMutationError,
} from '@/lib/organizations/organizationManagement';

interface OrganizationLifecycleModalProps {
  isOpen: boolean;
  organization: OrganizationDetailViewModel;
  onClose: () => void;
  onTransitioned: (confirmedStatus: string) => void;
}

export function OrganizationLifecycleModal({
  isOpen,
  organization,
  onClose,
  onTransitioned,
}: OrganizationLifecycleModalProps) {
  const allowedOptions = useMemo(
    () => getAllowedLifecycleTransitions(organization.lifecycleStatus),
    [organization.lifecycleStatus]
  );

  const [selectedTarget, setSelectedTarget] = useState<string>(
    allowedOptions[0]?.targetStatus ?? ''
  );
  const [reason, setReason] = useState('');
  const [effectiveAtLocal, setEffectiveAtLocal] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] =
    useState<SanitizedOrganizationMutationError | null>(null);
  const [isPending, setIsPending] = useState(false);
  const lockRef = useRef(false);

  const activeMeta = useMemo(
    () => allowedOptions.find((o) => o.targetStatus === selectedTarget) ?? null,
    [allowedOptions, selectedTarget]
  );

  const hasNonArchivedMainCampus = useMemo(
    () =>
      organization.campuses.some(
        (c) => c.isMainCampus && c.status.toUpperCase() !== 'ARCHIVED'
      ),
    [organization.campuses]
  );

  const missingMainCampusWarning = Boolean(
    activeMeta?.requiresMainCampusFromPreActivation &&
      isPreActivationLifecycleStatus(organization.lifecycleStatus) &&
      !hasNonArchivedMainCampus
  );

  const handleClose = () => {
    if (lockRef.current) return;
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockRef.current || !activeMeta) return;

    if (activeMeta.requiresConfirmationCheck && !acknowledged) {
      setFieldErrors({
        confirm: 'Confirm that you understand the operational impact of this transition.',
      });
      return;
    }

    const { payload, fieldErrors: validationErrors } =
      validateLifecycleTransitionForm({
        targetStatus: activeMeta.targetStatus,
        reason,
        effectiveAtLocal: activeMeta.supportsEffectiveAt ? effectiveAtLocal : undefined,
      });

    if (!payload || Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    lockRef.current = true;
    setIsPending(true);
    setFieldErrors({});
    setSubmitError(null);

    try {
      const response = await platformService.transitionOrganizationLifecycle(
        organization.id,
        payload
      );
      onTransitioned(response.data.lifecycleStatus);
      onClose();
    } catch (err) {
      const sanitized = sanitizeOrganizationMutationError(
        err,
        'transition_lifecycle'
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

  const confirmDisabled =
    isPending ||
    !activeMeta ||
    reason.trim().length < 3 ||
    (activeMeta.requiresConfirmationCheck && !acknowledged);

  const buttonClass =
    activeMeta?.variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : activeMeta?.variant === 'warning'
        ? 'bg-amber-600 hover:bg-amber-700 text-white'
        : 'bg-primary hover:bg-primary/90 text-primary-foreground';

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      size="lg"
      title={`Transition Lifecycle — ${organization.name}`}
      description="Calls POST /api/platform/v1/organizations/{organizationId}/lifecycle/transition. Status updates only after backend confirmation."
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
            form="org-lifecycle-transition-form"
            disabled={confirmDisabled}
            data-testid="confirm-lifecycle-transition-btn"
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer transition-colors ${buttonClass}`}
          >
            {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {isPending
              ? 'Applying Transition...'
              : activeMeta?.actionLabel ?? 'Confirm Transition'}
          </button>
        </>
      }
    >
      <form
        id="org-lifecycle-transition-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4 text-xs"
      >
        <div className="flex items-center gap-2 p-3 rounded-lg bg-muted/40 border border-border">
          <span className="text-muted-foreground font-medium">Current Status:</span>
          <Badge status={organization.lifecycleStatus} dot size="sm" />
        </div>

        {submitError && (
          <AlertBanner
            variant={submitError.isCsrf ? 'warning' : 'error'}
            title={submitError.title}
            action={
              submitError.isCsrf ? (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Refresh
                </button>
              ) : undefined
            }
          >
            <p>{submitError.message}</p>
          </AlertBanner>
        )}

        {allowedOptions.length === 0 ? (
          <AlertBanner variant="info" title="No Further Transitions Available">
            Organizations in terminal lifecycle state cannot be transitioned further.
          </AlertBanner>
        ) : (
          <>
            <div className="space-y-1.5">
              <label
                htmlFor="lifecycle-target-status"
                className="font-semibold text-foreground block"
              >
                Target Lifecycle Status <span className="text-rose-500">*</span>
              </label>
              <select
                id="lifecycle-target-status"
                value={selectedTarget}
                disabled={isPending}
                onChange={(e) => {
                  setSelectedTarget(e.target.value);
                  setAcknowledged(false);
                  setFieldErrors({});
                  setSubmitError(null);
                }}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-primary/40"
              >
                {allowedOptions.map((opt) => (
                  <option key={opt.targetStatus} value={opt.targetStatus}>
                    {opt.label} ({opt.targetStatus})
                  </option>
                ))}
              </select>
              {activeMeta && (
                <p className="text-[11px] text-muted-foreground">
                  {activeMeta.description}
                </p>
              )}
            </div>

            {activeMeta?.impactWarning && (
              <AlertBanner
                variant={activeMeta.variant === 'danger' ? 'error' : 'warning'}
                title="Operational Impact"
              >
                <p className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{activeMeta.impactWarning}</span>
                </p>
              </AlertBanner>
            )}

            {missingMainCampusWarning && (
              <AlertBanner variant="warning" title="Main Campus Prerequisite">
                <p>
                  No active non-archived main campus was detected on this record.
                  The backend will reject first-time activation with HTTP 409 Conflict
                  until a main campus exists.
                </p>
              </AlertBanner>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="lifecycle-reason"
                className="font-semibold text-foreground block"
              >
                Audit Justification / Reason <span className="text-rose-500">*</span>
              </label>
              <textarea
                id="lifecycle-reason"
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
                placeholder="Provide a clear reason (3–500 characters) recorded in the platform audit trail..."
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
                    'Recorded verbatim in lifecycle history and audit logs.'
                  )}
                </span>
                <span className="font-mono">{reason.trim().length}/500</span>
              </div>
            </div>

            {activeMeta?.supportsEffectiveAt && (
              <div className="space-y-1.5">
                <label
                  htmlFor="lifecycle-effective-at"
                  className="font-semibold text-foreground block"
                >
                  Effective Date &amp; Time (Optional)
                </label>
                <input
                  id="lifecycle-effective-at"
                  type="datetime-local"
                  value={effectiveAtLocal}
                  disabled={isPending}
                  onChange={(e) => setEffectiveAtLocal(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
                {fieldErrors.effectiveAt && (
                  <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                    {fieldErrors.effectiveAt}
                  </p>
                )}
              </div>
            )}

            {activeMeta?.requiresConfirmationCheck && (
              <label className="flex items-start gap-2 p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50/40 dark:bg-rose-950/20 cursor-pointer">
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
                  I understand this transitions <strong>{organization.name}</strong> to{' '}
                  <strong className="font-mono">{activeMeta.targetStatus}</strong> and
                  record this action in the immutable audit trail.
                </span>
              </label>
            )}
            {fieldErrors.confirm && (
              <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                {fieldErrors.confirm}
              </p>
            )}
          </>
        )}
      </form>
    </Modal>
  );
}
