'use client';

import React, { useEffect, useId, useRef } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle,
  History,
  Info,
  Loader2,
  Lock,
  RefreshCw,
  Rocket,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import type { UseProvisioningExecutionResult } from '@/hooks/useProvisioningExecution';
import type { ProvisioningDryRunViewModel } from '@/lib/organizations/provisioningDryRunMapper';
import { PROVISIONING_EXECUTE_PERMISSION } from '@/lib/organizations/provisioningExecutionMapper';
import { formatDate } from '@/lib/utils/formatters';

export interface ProvisioningExecutionConfirmDialogContentProps {
  titleId: string;
  descId: string;
  organizationId: string;
  organizationName: string;
  persistedPlanLabel: string | null;
  previewResult: ProvisioningDryRunViewModel;
  isExecuting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Pure presentational body for the real provisioning confirmation dialog.
 * Exported separately so SSR unit tests can assert every required disclosure
 * and control directly.
 */
export function ProvisioningExecutionConfirmDialogContent({
  titleId,
  descId,
  organizationId,
  organizationName,
  persistedPlanLabel,
  previewResult,
  isExecuting,
  onCancel,
  onConfirm,
}: ProvisioningExecutionConfirmDialogContentProps) {
  return (
    <div className="flex flex-col">
      <div className="flex items-start justify-between gap-3 p-5 border-b border-border bg-muted/20">
        <div className="flex items-start gap-3 min-w-0">
          <ShieldAlert
            className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-1 min-w-0">
            <h1
              id={titleId}
              className="text-base font-semibold tracking-tight text-foreground"
            >
              Confirm Real Tenant Provisioning
            </h1>
            <p id={descId} className="text-xs text-muted-foreground leading-relaxed">
              This is a real transactional backend operation that creates or
              updates persistent provisioning records in PostgreSQL. It is not a
              dry-run or simulation.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={isExecuting}
          aria-label="Close confirmation dialog"
          className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50 cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-5 space-y-4 text-xs max-h-[70vh] overflow-y-auto">
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-lg border border-border bg-muted/15">
          <div>
            <dt className="text-[11px] font-medium text-muted-foreground">
              Organization Name
            </dt>
            <dd className="mt-0.5 font-semibold text-foreground break-words">
              {organizationName}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-medium text-muted-foreground">
              Organization Identifier
            </dt>
            <dd className="mt-0.5 font-mono text-foreground break-all">
              {organizationId}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-medium text-muted-foreground">
              Persisted Plan
            </dt>
            <dd className="mt-0.5 font-mono text-foreground break-words">
              {persistedPlanLabel || 'No plan resolved locally (backend validates authoritatively)'}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-medium text-muted-foreground">
              Current Readiness Preview Status
            </dt>
            <dd className="mt-1 flex items-center gap-1.5 flex-wrap">
              <Badge
                variant={previewResult.simulationStatusBadgeVariant}
                size="sm"
                dot
              >
                {previewResult.simulationStatusLabel} ({previewResult.simulationStatus})
              </Badge>
              <span className="font-mono text-[11px] text-muted-foreground">
                Score: {previewResult.scorePercent}%
              </span>
            </dd>
          </div>
        </dl>

        {previewResult.blockers.length > 0 && (
          <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50/50 dark:bg-rose-950/20 space-y-1.5 text-rose-900 dark:text-rose-200">
            <p className="font-semibold flex items-center gap-1.5">
              <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              Blocking Issues Reported ({previewResult.blockers.length})
            </p>
            <ul className="list-disc list-inside space-y-0.5">
              {previewResult.blockers.map((item, idx) => (
                <li key={`${item.code}-${idx}`}>
                  <span className="font-mono font-semibold">{item.code}</span>:{' '}
                  {item.message}
                </li>
              ))}
            </ul>
          </div>
        )}

        {previewResult.warnings.length > 0 && (
          <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/20 space-y-1.5 text-amber-900 dark:text-amber-200">
            <p className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              Preview Warnings to Review ({previewResult.warnings.length})
            </p>
            <ul className="list-disc list-inside space-y-0.5">
              {previewResult.warnings.map((item, idx) => (
                <li key={`${item.code}-${idx}`}>
                  <span className="font-mono font-semibold">{item.code}</span>:{' '}
                  {item.message}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-2.5 p-3.5 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/30 dark:bg-amber-950/15 text-foreground">
          <p className="font-semibold text-xs">
            Important Execution Effects &amp; Boundaries
          </p>
          <ul className="list-disc list-inside space-y-1.5 leading-relaxed text-foreground/90">
            <li>
              <strong>Persistent database changes:</strong> Creates or updates
              persistent provisioning records (onboarding state, settings, main
              campus if missing, baseline entitlement subscription, tenant RBAC
              roles, numbering checks, provisioning job, stage logs, and audit
              entries) atomically in one transaction.
            </li>
            <li>
              <strong>Local application provisioning only:</strong> Configures
              PostgreSQL application records only. Does not provision external
              cloud infrastructure (Kubernetes clusters, cloud databases, DNS
              records, TLS certificates, storage buckets, external email
              accounts, or payment gateway accounts).
            </li>
            <li>
              <strong>Owner invitation dispatch warning:</strong> Eligible
              pending owner invitations may be scheduled and dispatched by email
              after the transaction commits. Delivery is not guaranteed by this
              operation.
            </li>
            <li>
              <strong>Commercial billing separation:</strong> Commercial
              subscription creation, invoicing, and payment processing are
              separate workflows. Real provisioning never creates a commercial
              subscription, invoice, or payment.
            </li>
            <li>
              <strong>Manual activation &amp; backend checks:</strong> Completing
              provisioning does not automatically activate the organization.
              The readiness preview is informational only; the backend re-runs
              authoritative authorization and validation checks.
            </li>
          </ul>
        </div>
      </div>

      <div className="p-4 px-5 border-t border-border bg-muted/20 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5">
        <button
          type="button"
          autoFocus
          onClick={onCancel}
          disabled={isExecuting}
          className="px-4 py-2 text-xs font-semibold rounded-lg border border-border bg-card text-foreground hover:bg-muted transition-colors disabled:opacity-50 cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={isExecuting || !previewResult.canProceed}
          aria-busy={isExecuting}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-700 text-white dark:bg-amber-700 dark:hover:bg-amber-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-xs"
        >
          {isExecuting ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              Executing Provisioning...
            </>
          ) : (
            <>
              <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
              Confirm &amp; Execute Provisioning
            </>
          )}
        </button>
      </div>
    </div>
  );
}

/**
 * Native modal `<dialog>` wrapper for real provisioning confirmation.
 * Follows modern top-layer accessibility semantics (`showModal()`, browser
 * focus containment, Esc handling, focus return to invoker, and scroll
 * containment without mutating body/html overflow).
 */
function ProvisioningExecutionConfirmDialog({
  isOpen,
  organizationId,
  organizationName,
  persistedPlanLabel,
  previewResult,
  isExecuting,
  onCancel,
  onConfirm,
}: {
  isOpen: boolean;
  organizationId: string;
  organizationName: string;
  persistedPlanLabel: string | null;
  previewResult: ProvisioningDryRunViewModel;
  isExecuting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        }
      }
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      }
    }
  }, [isOpen]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(e) => {
        if (isExecuting) {
          e.preventDefault();
          return;
        }
        onCancel();
      }}
      onClose={() => {
        const dialog = dialogRef.current;
        if (dialog) {
          dialog.returnValue = '';
        }
        if (!isExecuting && isOpen) {
          onCancel();
        }
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-2xl p-0 rounded-2xl border border-border bg-card text-card-foreground shadow-2xl overflow-hidden overscroll-contain backdrop:bg-black/60 backdrop:backdrop-blur-xs backdrop:overflow-hidden backdrop:overscroll-contain"
    >
      {isOpen && (
        <ProvisioningExecutionConfirmDialogContent
          titleId={titleId}
          descId={descId}
          organizationId={organizationId}
          organizationName={organizationName}
          persistedPlanLabel={persistedPlanLabel}
          previewResult={previewResult}
          isExecuting={isExecuting}
          onCancel={onCancel}
          onConfirm={onConfirm}
        />
      )}
    </dialog>
  );
}

export interface ProvisioningExecutionPanelViewProps {
  organizationId: string;
  organizationName: string;
  persistedPlanId: string | null;
  persistedPlanName: string | null;
  previewResult: ProvisioningDryRunViewModel | null;
  previewStaleReason?: string | null;
  state: UseProvisioningExecutionResult;
}

/**
 * Controlled Super Admin Real Tenant Provisioning panel (Phase 87K).
 *
 * Strictly distinct from the Phase 87I read-only dry-run preview panel.
 * Invokes ONLY `POST /api/platform/v1/tenants/:tenantId/provisioning` with
 * an empty `{}` body and CSPRNG `Idempotency-Key` header after explicit
 * permission check, readiness preview review, and modal confirmation.
 */
export function ProvisioningExecutionPanelView({
  organizationId,
  organizationName,
  persistedPlanId,
  persistedPlanName,
  previewResult,
  previewStaleReason = null,
  state,
}: ProvisioningExecutionPanelViewProps) {
  const {
    isApiMode,
    isValidId,
    permission,
    gate,
    phase,
    isConfirmOpen,
    isExecuting,
    isVerifyingHistory,
    result,
    isPreviewStaleAfterExecution,
    error,
    verification,
    backendDenied,
    canRetrySameKey,
    canResetAfterVerification,
    openConfirmDialog,
    closeConfirmDialog,
    confirmAndExecute,
    retrySameAttempt,
    verifyProvisioningHistory,
    acknowledgeAndReset,
  } = state;

  const persistedPlanLabel = persistedPlanName
    ? persistedPlanId
      ? `${persistedPlanName} (${persistedPlanId})`
      : persistedPlanName
    : persistedPlanId;

  const showExecuteAction =
    isApiMode && isValidId && permission.canExecute && !backendDenied;

  const showVerificationControls =
    phase === 'uncertain' ||
    phase === 'conflict_blocked' ||
    (error?.requiresHistoryVerification ?? false);

  return (
    <section
      aria-label="Execute Real Tenant Provisioning"
      className="bg-card text-card-foreground p-5 rounded-xl border border-amber-200 dark:border-amber-900/70 shadow-xs space-y-5"
    >
      {/* Header & Controlled Execute Button */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-border/50 pb-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Rocket
              className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0"
              aria-hidden="true"
            />
            <h3 className="font-semibold text-sm text-foreground">
              Execute Real Tenant Provisioning
            </h3>
            <Badge variant="warning" size="sm">
              Persistent Action • Confirmation Required
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Runs transactional 8-stage real provisioning for {organizationName}{' '}
            via{' '}
            <code className="font-mono">
              POST /api/platform/v1/tenants/{'{tenantId}'}/provisioning
            </code>
            . Completely separate from the read-only readiness preview above.
          </p>
        </div>

        {showExecuteAction && (
          <button
            type="button"
            onClick={openConfirmDialog}
            disabled={!gate.allowed}
            aria-busy={isExecuting}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white dark:bg-amber-700 dark:hover:bg-amber-800 text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0 shadow-xs"
          >
            {isExecuting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Executing Provisioning...
              </>
            ) : (
              <>
                <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
                Execute Provisioning
              </>
            )}
          </button>
        )}
      </div>

      {/* Permission & Environment Gates */}
      {permission.status === 'loading' && (
        <div
          role="status"
          aria-busy="true"
          className="p-3.5 rounded-lg border border-border bg-muted/20 flex items-center gap-2.5 text-xs text-muted-foreground"
        >
          <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
          <span>{permission.message}</span>
        </div>
      )}

      {permission.status === 'api_mode_required' && (
        <AlertBanner variant="info" title={permission.title || 'Live API Mode Required'}>
          <p>{permission.message}</p>
        </AlertBanner>
      )}

      {permission.status === 'auth_expired' && (
        <AlertBanner variant="warning" title={permission.title || 'Authentication Expired'}>
          <p>{permission.message}</p>
        </AlertBanner>
      )}

      {permission.status === 'unavailable' && (
        <AlertBanner variant="warning" title={permission.title || 'Permissions Unavailable'}>
          <p>{permission.message}</p>
        </AlertBanner>
      )}

      {permission.status === 'denied' && (
        <div
          role="status"
          className="p-4 rounded-lg border border-border bg-muted/20 flex items-start gap-3 text-xs"
        >
          <Lock className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold text-foreground">{permission.title}</p>
            <p className="text-muted-foreground leading-relaxed">
              {permission.message}
            </p>
          </div>
        </div>
      )}

      {/* Backend 403 Enforcement Banner */}
      {backendDenied && error && (
        <AlertBanner variant="error" title={error.title}>
          <p>{error.message}</p>
        </AlertBanner>
      )}

      {/* Prerequisite Gate Explanation when Authorized */}
      {showExecuteAction &&
        !gate.allowed &&
        gate.reasonCode !== 'executing' &&
        gate.reasonCode !== 'unresolved_outcome' &&
        gate.reasonCode !== 'conflict_blocked' && (
          <div
            role="status"
            className={`p-3.5 rounded-lg border text-xs flex items-start gap-2.5 ${
              gate.reasonCode === 'preview_blocked'
                ? 'border-rose-200 dark:border-rose-900 bg-rose-50/50 dark:bg-rose-950/20 text-rose-900 dark:text-rose-200'
                : 'border-border bg-muted/20 text-muted-foreground'
            }`}
          >
            {gate.reasonCode === 'preview_blocked' ? (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="space-y-1.5">
              <p className="font-medium leading-relaxed">{gate.message}</p>
              {gate.reasonCode === 'preview_blocked' &&
                previewResult &&
                previewResult.blockers.length > 0 && (
                  <ul className="list-disc list-inside space-y-0.5">
                    {previewResult.blockers.map((blocker, idx) => (
                      <li key={`${blocker.code}-${idx}`}>
                        <span className="font-mono font-semibold">
                          {blocker.code}
                        </span>
                        : {blocker.message}
                      </li>
                    ))}
                  </ul>
                )}
            </div>
          </div>
        )}

      {/* Ready-to-Confirm Notice */}
      {showExecuteAction &&
        gate.allowed &&
        phase === 'idle' &&
        previewResult &&
        !previewStaleReason && (
          <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/40 dark:bg-emerald-950/20 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2.5">
            <CheckCircle
              className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
            <p className="leading-relaxed">
              The latest readiness preview reported{' '}
              <strong>
                {previewResult.simulationStatusLabel} (
                {previewResult.simulationStatus})
              </strong>{' '}
              with zero blockers. Click <strong>Execute Provisioning</strong> to
              open the mandatory confirmation dialog. The preview is
              informational only; the backend validates all conditions again.
            </p>
          </div>
        )}

      {/* Stale Preview Warning */}
      {showExecuteAction &&
        previewResult &&
        previewStaleReason &&
        phase === 'idle' && (
          <AlertBanner variant="warning" title="Re-run Dry-Run Preview Recommended">
            <p>
              {previewStaleReason} Re-run the read-only preview above before
              confirming real provisioning so findings reflect the latest state.
            </p>
          </AlertBanner>
        )}

      {/* Active Execution Progress */}
      {isExecuting && (
        <div
          role="status"
          aria-busy="true"
          aria-live="polite"
          className="p-4 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/40 dark:bg-amber-950/20 flex items-center gap-2.5 text-xs text-foreground"
        >
          <Loader2
            className="w-4 h-4 animate-spin text-amber-600 dark:text-amber-400 shrink-0"
            aria-hidden="true"
          />
          <span>
            Executing transactional 8-stage tenant provisioning. Do not close
            or refresh this tab until a backend outcome or verification status
            is shown.
          </span>
        </div>
      )}

      {/* Error / Uncertain Outcome / Conflict-Blocked Panel */}
      {error && !backendDenied && (
        <div aria-live="assertive" className="space-y-3">
          <AlertBanner
            variant={
              phase === 'conflict_blocked'
                ? 'error'
                : phase === 'uncertain' || error.kind === 'csrf_error'
                  ? 'warning'
                  : 'error'
            }
            title={error.title}
            action={
              error.kind === 'csrf_error' ? (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Refresh Page
                </button>
              ) : showVerificationControls ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={verifyProvisioningHistory}
                    disabled={isVerifyingHistory || isExecuting}
                    aria-busy={isVerifyingHistory}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border text-foreground text-xs font-semibold hover:bg-muted transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {isVerifyingHistory ? (
                      <Loader2
                        className="w-3.5 h-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <History className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {isVerifyingHistory
                      ? 'Verifying History...'
                      : 'Verify Provisioning History'}
                  </button>

                  {canRetrySameKey &&
                    !isExecuting &&
                    !isVerifyingHistory && (
                      <button
                        type="button"
                        onClick={retrySameAttempt}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        Retry Same Attempt (Same Key)
                      </button>
                    )}

                  {canResetAfterVerification && (
                    <button
                      type="button"
                      onClick={acknowledgeAndReset}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
                    >
                      Acknowledge &amp; Reset
                    </button>
                  )}
                </div>
              ) : canResetAfterVerification ? (
                <button
                  type="button"
                  onClick={acknowledgeAndReset}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
                >
                  Dismiss &amp; Reset
                </button>
              ) : undefined
            }
          >
            <div className="space-y-1.5">
              <p>{error.message}</p>
              {error.fieldErrors.length > 0 && (
                <ul className="list-disc list-inside space-y-0.5 pt-1">
                  {error.fieldErrors.map((fe, idx) => (
                    <li key={`${fe.field}-${idx}`}>
                      <span className="font-mono font-semibold">{fe.field}</span>
                      : {fe.message}
                    </li>
                  ))}
                </ul>
              )}
              {phase === 'uncertain' && (
                <p className="font-semibold">
                  Outcome Status: Unknown — Verification Required. Execution is
                  blocked and no automatic retry will be sent.
                </p>
              )}
              {phase === 'conflict_blocked' && (
                <p className="font-semibold">
                  Idempotency Conflict Blocked: Verify provisioning history
                  before attempting any further operation.
                </p>
              )}
            </div>
          </AlertBanner>
        </div>
      )}

      {/* History Verification Result */}
      {verification && (
        <div
          aria-live="polite"
          className={`p-4 rounded-xl border text-xs space-y-3 ${
            verification.status === 'verified_completed'
              ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-950 dark:text-emerald-100'
              : verification.status === 'verified_failed'
                ? 'border-rose-200 dark:border-rose-900 bg-rose-50/40 dark:bg-rose-950/20 text-rose-950 dark:text-rose-100'
                : 'border-amber-200 dark:border-amber-900 bg-amber-50/40 dark:bg-amber-950/20 text-amber-950 dark:text-amber-100'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                {verification.status === 'verified_completed' ? (
                  <CheckCircle
                    className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                    aria-hidden="true"
                  />
                ) : verification.status === 'verified_failed' ? (
                  <AlertCircle
                    className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertTriangle
                    className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <h4 className="font-semibold text-xs">{verification.title}</h4>
              </div>
              <p className="leading-relaxed">{verification.message}</p>
            </div>
            <span className="text-[10px] font-mono opacity-80 shrink-0">
              Checked: {formatDate(verification.verifiedAt, true)}
            </span>
          </div>

          {verification.matchedJob && (
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-current/15">
              <div>
                <dt className="text-[10px] opacity-75">Job Identifier</dt>
                <dd className="font-mono break-all font-semibold">
                  {verification.matchedJob.id}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] opacity-75">Status</dt>
                <dd>
                  <Badge status={verification.matchedJob.status.toLowerCase()} size="sm" />
                </dd>
              </div>
              <div>
                <dt className="text-[10px] opacity-75">Stages</dt>
                <dd className="font-mono font-semibold">
                  {verification.matchedJob.currentStage} /{' '}
                  {verification.matchedJob.totalStages} (Attempt{' '}
                  {verification.matchedJob.attemptCount})
                </dd>
              </div>
              <div>
                <dt className="text-[10px] opacity-75">Completed At</dt>
                <dd className="font-mono">
                  {verification.matchedJob.completedAt
                    ? formatDate(verification.matchedJob.completedAt, true)
                    : '—'}
                </dd>
              </div>
            </dl>
          )}

          {verification.matchedJob?.lastErrorMessage && (
            <p className="text-[11px] font-medium">
              {verification.matchedJob.lastErrorCode
                ? `[${verification.matchedJob.lastErrorCode}] `
                : ''}
              {verification.matchedJob.lastErrorMessage}
            </p>
          )}
        </div>
      )}

      {/* Backend-Confirmed Execution Result */}
      {result &&
        result.tenantId.toLowerCase() === organizationId.trim().toLowerCase() && (
          <div className="space-y-4" aria-live="polite">
            <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/30 dark:bg-emerald-950/15 space-y-4">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-3 border-b border-border/50 pb-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <CheckCircle
                      className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                    <h4 className="font-semibold text-sm text-foreground">
                      Provisioning Execution Result
                    </h4>
                    <Badge variant={result.statusBadgeVariant} size="md" dot>
                      {result.statusLabel} ({result.status})
                    </Badge>
                    {result.idempotentReplay && (
                      <Badge variant="info" size="sm">
                        Idempotent Replay (HTTP {result.httpStatus})
                      </Badge>
                    )}
                    {!result.idempotentReplay && (
                      <Badge variant="neutral" size="sm">
                        HTTP {result.httpStatus}
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Provisioning completed does <strong>not</strong>{' '}
                    automatically activate the organization. Organization
                    details, provisioning history, and server-side readiness
                    have been invalidated for refresh.
                  </p>
                </div>

                {canResetAfterVerification && (
                  <button
                    type="button"
                    onClick={acknowledgeAndReset}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors cursor-pointer shrink-0 self-start"
                  >
                    Clear Result Banner
                  </button>
                )}
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-border/60 bg-card space-y-0.5 sm:col-span-2">
                  <dt className="text-[11px] text-muted-foreground">
                    Provisioning Job Identifier
                  </dt>
                  <dd className="font-mono font-semibold text-foreground break-all">
                    {result.jobId}
                  </dd>
                </div>
                <div className="p-3 rounded-lg border border-border/60 bg-card space-y-0.5">
                  <dt className="text-[11px] text-muted-foreground">
                    Plan Resolved
                  </dt>
                  <dd className="font-mono font-semibold text-foreground break-words">
                    {result.planId}
                  </dd>
                </div>
                <div className="p-3 rounded-lg border border-border/60 bg-card space-y-0.5">
                  <dt className="text-[11px] text-muted-foreground">
                    Stage Progress / Attempts
                  </dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {result.currentStage} / {result.totalStages} (Attempt{' '}
                    {result.attemptCount})
                  </dd>
                </div>
              </dl>

              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-border/60 bg-card space-y-1">
                  <dt className="text-[11px] text-muted-foreground">
                    Subscription Setup Status
                  </dt>
                  <dd className="space-y-0.5">
                    <Badge variant={result.subscriptionSetupBadgeVariant} size="sm">
                      {result.subscriptionSetupLabel}
                    </Badge>
                    <p className="font-mono text-[10px] text-muted-foreground">
                      {result.subscriptionSetupStatus}
                    </p>
                  </dd>
                </div>
                <div className="p-3 rounded-lg border border-border/60 bg-card space-y-0.5">
                  <dt className="text-[11px] text-muted-foreground">
                    Baseline Subscription Status
                  </dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {result.baselineSubscriptionStatus ?? 'None'}
                  </dd>
                </div>
                <div className="p-3 rounded-lg border border-border/60 bg-card space-y-0.5">
                  <dt className="text-[11px] text-muted-foreground">
                    commercialSubscriptionCreated
                  </dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {String(result.commercialSubscriptionCreated)}
                  </dd>
                </div>
                <div className="p-3 rounded-lg border border-border/60 bg-card space-y-0.5">
                  <dt className="text-[11px] text-muted-foreground">
                    hasCommercialSubscription
                  </dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {String(result.hasCommercialSubscription)}
                  </dd>
                </div>
              </dl>

              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {result.subscriptionSetupDescription}
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-border/60 bg-card space-y-1">
                  <span className="text-[11px] font-medium text-muted-foreground block">
                    Post-Provisioning Activation Readiness
                  </span>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-foreground">
                      {result.readiness.scorePercent}%
                    </span>
                    <Badge
                      variant={
                        result.readiness.isReadyForActivation
                          ? 'success'
                          : 'warning'
                      }
                      size="sm"
                    >
                      {result.readiness.isReadyForActivation
                        ? 'Eligible for Manual Activation Review'
                        : 'Remaining Prerequisites'}
                    </Badge>
                    <Badge variant="neutral" size="sm">
                      Auto-Activate: {String(result.readiness.canAutoActivate)}
                    </Badge>
                  </div>
                  {result.readiness.missingRequiredItems.length > 0 && (
                    <ul className="list-disc list-inside space-y-0.5 text-[11px] text-amber-800 dark:text-amber-300 pt-1">
                      {result.readiness.missingRequiredItems.map((item, idx) => (
                        <li key={`${idx}-${item}`}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="p-3 rounded-lg border border-border/60 bg-card space-y-1">
                  <span className="text-[11px] font-medium text-muted-foreground block">
                    Owner Invitation Dispatch
                  </span>
                  <p className="font-semibold text-foreground">
                    {result.ownerInvitationDispatch.actionLabel}
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    Action: {result.ownerInvitationDispatch.action} • Status:{' '}
                    {result.ownerInvitationDispatch.dispatchStatus ?? 'NONE'}
                  </p>
                </div>
              </div>

              {isPreviewStaleAfterExecution && (
                <div className="p-2.5 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/25 text-[11px] text-blue-900 dark:text-blue-200 flex items-start gap-2">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    The readiness preview shown above predates this execution.
                    Click <strong>Preview Provisioning Readiness</strong> manually
                    if you want an updated 8-stage read-only preview.
                  </span>
                </div>
              )}

              {/* Completed Stage Logs from Backend */}
              <div className="space-y-2 pt-2 border-t border-border/50">
                <h5 className="text-xs font-semibold text-foreground">
                  Returned Stage Execution Details ({result.stages.length})
                </h5>
                {result.stages.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No stage log entries were returned in this response.
                  </p>
                ) : (
                  <ol className="space-y-2">
                    {result.stages.map((stage) => (
                      <li
                        key={stage.id}
                        className="p-3 rounded-lg border border-border/70 bg-background text-xs space-y-1.5"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-foreground">
                              Stage {stage.stageNumber}: {stage.stageLabel}
                            </span>
                            <span className="text-[10px] font-mono text-muted-foreground">
                              Attempt {stage.attemptNumber}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[10px] font-mono text-muted-foreground">
                              {formatDate(stage.executedAt, true)}
                            </span>
                            <Badge variant={stage.statusBadgeVariant} size="sm">
                              {stage.status}
                            </Badge>
                          </div>
                        </div>
                        {stage.details.length > 0 && (
                          <dl className="grid grid-cols-2 md:grid-cols-4 gap-2 pt-1">
                            {stage.details.map((d) => (
                              <div key={d.label}>
                                <dt className="text-[10px] text-muted-foreground">
                                  {d.label}
                                </dt>
                                <dd
                                  className={`text-[11px] font-medium text-foreground break-words ${
                                    d.mono ? 'font-mono' : ''
                                  }`}
                                >
                                  {d.value}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        )}
                        {stage.errorMessage && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400">
                            {stage.errorMessage}
                          </p>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </div>
        )}

      {/* Safety Footnote */}
      <div className="p-3 rounded-lg border border-border bg-muted/20 text-[11px] text-muted-foreground space-y-1">
        <p className="leading-relaxed">
          Requires authenticated permission{' '}
          <code className="font-mono text-foreground">
            {PROVISIONING_EXECUTE_PERMISSION}
          </code>{' '}
          (enforced authoritatively by the backend). Idempotency keys are
          generated in memory with cryptographically secure randomness, sent
          only in the <code className="font-mono">Idempotency-Key</code> header,
          and never persisted to browser storage or logs. Local transactional
          provisioning only — external cloud infrastructure, DNS, TLS, storage
          buckets, and payment gateways are not provisioned by this action.
        </p>
      </div>

      {/* Confirmation Dialog */}
      {previewResult && (
        <ProvisioningExecutionConfirmDialog
          isOpen={isConfirmOpen}
          organizationId={organizationId}
          organizationName={organizationName}
          persistedPlanLabel={persistedPlanLabel}
          previewResult={previewResult}
          isExecuting={isExecuting}
          onCancel={closeConfirmDialog}
          onConfirm={confirmAndExecute}
        />
      )}
    </section>
  );
}
