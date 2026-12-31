'use client';

import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckSquare, Loader2, RefreshCw } from 'lucide-react';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Modal } from '@/components/ui/Modal';
import { platformService } from '@/lib/api/platformService';
import type { BackendRegistrationReviewDecision } from '@/lib/api/contracts';
import {
  DEFAULT_REGISTRATION_CHECKLIST_ITEMS,
  REGISTRATION_DECISION_OPTIONS,
  buildRegistrationDecisionPayload,
  buildRegistrationReviewUpsertPayload,
  sanitizeOrganizationMutationError,
  type SanitizedOrganizationMutationError,
} from '@/lib/organizations/organizationManagement';

export interface RegistrationReviewModalProps {
  isOpen: boolean;
  mode: 'upsert' | 'decide';
  tenantId: string;
  organizationName: string;
  organizationLifecycleStatus?: string;
  defaultSubmittedByEmail?: string | null;
  existingChecklist?: Record<string, boolean>;
  existingReviewNotes?: string | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

function buildInitialChecklist(
  existing?: Record<string, boolean>
): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  for (const item of DEFAULT_REGISTRATION_CHECKLIST_ITEMS) {
    next[item.key] = Boolean(existing?.[item.key]);
  }
  if (existing) {
    for (const [key, val] of Object.entries(existing)) {
      if (!(key in next)) {
        next[key] = Boolean(val);
      }
    }
  }
  return next;
}

export function RegistrationReviewModal({
  isOpen,
  mode,
  tenantId,
  organizationName,
  organizationLifecycleStatus,
  defaultSubmittedByEmail,
  existingChecklist,
  existingReviewNotes,
  onClose,
  onSaved,
}: RegistrationReviewModalProps) {
  const [checklist, setChecklist] = useState<Record<string, boolean>>(() =>
    buildInitialChecklist(existingChecklist)
  );
  const [submittedByEmail, setSubmittedByEmail] = useState(
    defaultSubmittedByEmail ?? ''
  );
  const [reviewNotes, setReviewNotes] = useState(existingReviewNotes ?? '');
  const [decision, setDecision] =
    useState<BackendRegistrationReviewDecision>('UNDER_REVIEW');
  const [rejectionReason, setRejectionReason] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] =
    useState<SanitizedOrganizationMutationError | null>(null);
  const [isPending, setIsPending] = useState(false);
  const lockRef = useRef(false);

  const checklistEntries = useMemo(() => {
    const labelMap = new Map(
      DEFAULT_REGISTRATION_CHECKLIST_ITEMS.map((item) => [item.key, item.label])
    );
    return Object.keys(checklist).map((key) => ({
      key,
      label:
        labelMap.get(key) ??
        key
          .split(/[_\s]+/)
          .filter(Boolean)
          .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
          .join(' '),
      checked: Boolean(checklist[key]),
    }));
  }, [checklist]);

  const activeDecision = useMemo(
    () =>
      REGISTRATION_DECISION_OPTIONS.find((opt) => opt.value === decision) ??
      REGISTRATION_DECISION_OPTIONS[0],
    [decision]
  );

  const handleClose = () => {
    if (lockRef.current) return;
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockRef.current) return;

    setFieldErrors({});
    setSubmitError(null);

    if (mode === 'upsert') {
      const { payload, fieldErrors: validationErrors } =
        buildRegistrationReviewUpsertPayload({
          tenantId,
          submittedByEmail,
          checklist,
          reviewNotes,
        });
      if (!payload || Object.keys(validationErrors).length > 0) {
        setFieldErrors(validationErrors);
        return;
      }

      lockRef.current = true;
      setIsPending(true);
      try {
        await platformService.upsertRegistrationReview(payload);
        onSaved('Registration review checklist saved.');
        onClose();
      } catch (err) {
        const sanitized = sanitizeOrganizationMutationError(
          err,
          'upsert_registration'
        );
        setSubmitError(sanitized);
        setFieldErrors(sanitized.fieldErrors);
      } finally {
        lockRef.current = false;
        setIsPending(false);
      }
      return;
    }

    if (activeDecision.requiresConfirmationCheck && !acknowledged) {
      setFieldErrors({
        confirm: 'Confirm that you understand rejecting may cancel the organization.',
      });
      return;
    }

    const { payload, fieldErrors: validationErrors } =
      buildRegistrationDecisionPayload({
        decision,
        checklist,
        reviewNotes,
        rejectionReason:
          decision === 'REJECTED' ? rejectionReason : undefined,
      });

    if (!payload || Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    lockRef.current = true;
    setIsPending(true);
    try {
      const res = await platformService.decideRegistrationReview(
        tenantId,
        payload
      );
      onSaved(
        `Registration review decision recorded as ${res.data.status.replace(/_/g, ' ')}.`
      );
      onClose();
    } catch (err) {
      const sanitized = sanitizeOrganizationMutationError(
        err,
        'decide_registration'
      );
      setSubmitError(sanitized);
      setFieldErrors(sanitized.fieldErrors);
    } finally {
      lockRef.current = false;
      setIsPending(false);
    }
  };

  const normalizedLifecycle = (organizationLifecycleStatus ?? '').toUpperCase();
  const autoTransitionApplies =
    normalizedLifecycle === 'DRAFT' ||
    normalizedLifecycle === 'REGISTRATION_PENDING';

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      size="lg"
      title={
        mode === 'upsert'
          ? `Registration Checklist — ${organizationName}`
          : `Decide Registration — ${organizationName}`
      }
      description={
        mode === 'upsert'
          ? 'Calls POST /api/platform/v1/registrations to create or update the review checklist.'
          : 'Calls POST /api/platform/v1/registrations/{tenantId}/decide. Status updates strictly after backend confirmation.'
      }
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
            form="registration-review-modal-form"
            disabled={
              isPending ||
              (mode === 'decide' &&
                activeDecision.requiresConfirmationCheck &&
                !acknowledged)
            }
            data-testid="submit-registration-review-btn"
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer ${
              mode === 'decide' && decision === 'REJECTED'
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : 'bg-primary hover:bg-primary/90 text-primary-foreground'
            }`}
          >
            {isPending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckSquare className="w-3.5 h-3.5" />
            )}
            {isPending
              ? 'Submitting...'
              : mode === 'upsert'
                ? 'Save Checklist'
                : activeDecision.label}
          </button>
        </>
      }
    >
      <form
        id="registration-review-modal-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4 text-xs"
      >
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

        {mode === 'decide' && (
          <div className="space-y-1.5">
            <label
              htmlFor="registration-decision-select"
              className="font-semibold text-foreground block"
            >
              Decision <span className="text-rose-500">*</span>
            </label>
            <select
              id="registration-decision-select"
              value={decision}
              disabled={isPending}
              onChange={(e) => {
                setDecision(e.target.value as BackendRegistrationReviewDecision);
                setAcknowledged(false);
                setFieldErrors({});
                setSubmitError(null);
              }}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-primary/40"
            >
              {REGISTRATION_DECISION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} ({opt.value})
                </option>
              ))}
            </select>
            <p className="text-[11px] text-muted-foreground">
              {activeDecision.description}
            </p>
          </div>
        )}

        {mode === 'decide' && activeDecision.impactWarning && (
          <AlertBanner
            variant={decision === 'REJECTED' ? 'error' : 'warning'}
            title={
              autoTransitionApplies
                ? 'Automatic Lifecycle Side Effect'
                : 'Decision Impact'
            }
          >
            <p className="flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{activeDecision.impactWarning}</span>
            </p>
          </AlertBanner>
        )}

        {mode === 'upsert' && (
          <div className="space-y-1">
            <label
              htmlFor="registration-submitted-email"
              className="font-semibold text-foreground block"
            >
              Submitted By Email (Optional)
            </label>
            <input
              id="registration-submitted-email"
              type="email"
              maxLength={255}
              value={submittedByEmail}
              disabled={isPending}
              onChange={(e) => setSubmittedByEmail(e.target.value)}
              placeholder="Defaults to organization contact email"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
            {fieldErrors.submittedByEmail && (
              <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                {fieldErrors.submittedByEmail}
              </p>
            )}
          </div>
        )}

        <fieldset className="space-y-2 p-3.5 rounded-lg border border-border bg-muted/20">
          <legend className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-1">
            Verification Checklist
          </legend>
          <div className="space-y-2">
            {checklistEntries.map((item) => (
              <label
                key={item.key}
                className="flex items-center gap-2 cursor-pointer text-foreground"
              >
                <input
                  type="checkbox"
                  checked={item.checked}
                  disabled={isPending}
                  onChange={(e) =>
                    setChecklist((prev) => ({
                      ...prev,
                      [item.key]: e.target.checked,
                    }))
                  }
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="space-y-1">
          <label
            htmlFor="registration-review-notes"
            className="font-semibold text-foreground block"
          >
            Review Notes (Optional)
          </label>
          <textarea
            id="registration-review-notes"
            rows={3}
            maxLength={1000}
            value={reviewNotes}
            disabled={isPending}
            onChange={(e) => setReviewNotes(e.target.value)}
            placeholder="Notes recorded on the registration review..."
            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
          {fieldErrors.reviewNotes && (
            <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
              {fieldErrors.reviewNotes}
            </p>
          )}
        </div>

        {mode === 'decide' && decision === 'REJECTED' && (
          <>
            <div className="space-y-1">
              <label
                htmlFor="registration-rejection-reason"
                className="font-semibold text-foreground block"
              >
                Rejection Reason <span className="text-rose-500">*</span>
              </label>
              <textarea
                id="registration-rejection-reason"
                rows={2}
                maxLength={500}
                value={rejectionReason}
                disabled={isPending}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Explain why registration is rejected (min 3 characters)..."
                className={`w-full px-3 py-2 rounded-lg border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-primary/40 ${
                  fieldErrors.rejectionReason ? 'border-rose-500' : 'border-border'
                }`}
              />
              {fieldErrors.rejectionReason && (
                <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                  {fieldErrors.rejectionReason}
                </p>
              )}
            </div>

            <label className="flex items-start gap-2 p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50/40 dark:bg-rose-950/20 cursor-pointer">
              <input
                type="checkbox"
                checked={acknowledged}
                disabled={isPending}
                onChange={(e) => setAcknowledged(e.target.checked)}
                className="mt-0.5"
              />
              <span className="text-[11px] text-foreground">
                I confirm rejecting <strong>{organizationName}</strong> and
                understand this may transition Draft or Registration Pending
                organizations to <strong>CANCELLED</strong>.
              </span>
            </label>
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
