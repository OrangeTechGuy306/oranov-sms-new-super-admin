'use client';

import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle,
  ClipboardList,
  Info,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import {
  useProvisioningDryRun,
  type UseProvisioningDryRunResult,
} from '@/hooks/useProvisioningDryRun';
import {
  DRY_RUN_SAFETY_NOTICE_PRIMARY,
  DRY_RUN_SAFETY_NOTICE_SECONDARY,
  type DryRunActionViewModel,
  type DryRunFindingViewModel,
  type DryRunStageViewModel,
} from '@/lib/organizations/provisioningDryRunMapper';
import { formatDate } from '@/lib/utils/formatters';

interface ProvisioningDryRunPanelProps {
  organizationId: string;
  organizationName?: string;
}

function getStageBorderClass(status: DryRunStageViewModel['evaluationStatus']): string {
  switch (status) {
    case 'READY':
      return 'border-emerald-200 dark:border-emerald-900/70';
    case 'READY_WITH_WARNINGS':
      return 'border-amber-200 dark:border-amber-900/70';
    case 'BLOCKED':
      return 'border-rose-200 dark:border-rose-900/70';
    case 'NOT_APPLICABLE':
      return 'border-border';
  }
}

function StageStatusIcon({
  status,
}: {
  status: DryRunStageViewModel['evaluationStatus'];
}) {
  switch (status) {
    case 'READY':
      return (
        <CheckCircle
          className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
          aria-hidden="true"
        />
      );
    case 'READY_WITH_WARNINGS':
      return (
        <AlertTriangle
          className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0"
          aria-hidden="true"
        />
      );
    case 'BLOCKED':
      return (
        <XCircle
          className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0"
          aria-hidden="true"
        />
      );
    case 'NOT_APPLICABLE':
      return (
        <Info
          className="w-4 h-4 text-muted-foreground shrink-0"
          aria-hidden="true"
        />
      );
  }
}

function FindingList({
  items,
  variant,
  showStageName = false,
}: {
  items: DryRunFindingViewModel[];
  variant: 'blocker' | 'warning';
  showStageName?: boolean;
}) {
  const tone =
    variant === 'blocker'
      ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900 text-rose-900 dark:text-rose-200'
      : 'bg-amber-50/50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200';
  const badgeVariant = variant === 'blocker' ? 'error' : 'warning';

  return (
    <ul className="space-y-2">
      {items.map((item, idx) => (
        <li
          key={`${item.stageKey}-${item.code}-${idx}`}
          className={`p-2.5 rounded-lg border text-xs space-y-1 ${tone}`}
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            <Badge variant={badgeVariant} size="sm" className="font-mono text-[10px]">
              {item.code}
            </Badge>
            {showStageName && (
              <span className="text-[11px] font-semibold">
                {item.stageDisplayName}
              </span>
            )}
          </div>
          <p className="leading-relaxed">{item.message}</p>
        </li>
      ))}
    </ul>
  );
}

function ActionList({
  items,
  showStageName = false,
}: {
  items: DryRunActionViewModel[];
  showStageName?: boolean;
}) {
  return (
    <ul className="space-y-2">
      {items.map((item, idx) => (
        <li
          key={`${item.stageKey}-${item.code}-${idx}`}
          className="p-2.5 rounded-lg border border-border bg-muted/20 text-xs space-y-1"
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            <Badge
              variant={item.priorityBadgeVariant}
              size="sm"
              className="text-[10px]"
            >
              {item.priority}
            </Badge>
            <Badge variant="neutral" size="sm" className="font-mono text-[10px]">
              {item.code}
            </Badge>
            {showStageName && (
              <span className="text-[11px] font-semibold text-foreground">
                {item.stageDisplayName}
              </span>
            )}
          </div>
          <p className="text-foreground/90 leading-relaxed">{item.action}</p>
        </li>
      ))}
    </ul>
  );
}

/**
 * Read-only Super Admin Provisioning Readiness Dry-Run Preview panel (Phase 87I).
 *
 * Strictly invokes `POST /api/platform/v1/tenants/:tenantId/provisioning/dry-run`
 * with an empty body `{}` using the persisted organization plan.
 * Exposes zero mutating provisioning controls and zero `planIdOverride` inputs.
 */
interface ProvisioningDryRunPanelViewProps {
  organizationId: string;
  organizationName?: string;
  state: UseProvisioningDryRunResult;
  staleReason?: string | null;
}

/**
 * Pure presentational view for the Phase 87I dry-run preview panel.
 * Exported separately so SSR/unit tests can verify every rendered state directly.
 */
export function ProvisioningDryRunPanelView({
  organizationId,
  organizationName,
  state,
  staleReason = null,
}: ProvisioningDryRunPanelViewProps) {
  const {
    isApiMode,
    isValidId,
    permission,
    isLoading,
    result,
    isPreviousResult,
    error,
    backendDenied,
    canRunPreview,
    runPreview,
  } = state;

  const showPreviewAction =
    isApiMode && isValidId && permission.canExecute && !backendDenied;

  return (
    <section
      aria-label="Provisioning Readiness Dry-Run Preview"
      className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-5"
    >
      {/* Panel Header & Primary Action */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-border/50 pb-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <ShieldCheck
              className="w-4 h-4 text-primary shrink-0"
              aria-hidden="true"
            />
            <h3 className="font-semibold text-sm text-foreground">
              Provisioning Readiness Dry-Run Preview
            </h3>
            <Badge variant="info" size="sm">
              Read-Only • Zero Side Effects
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Runs a live, non-mutating 8-stage evaluation against the persisted
            plan for {organizationName || 'this organization'} via{' '}
            <code className="font-mono">
              POST /api/platform/v1/tenants/{'{tenantId}'}/provisioning/dry-run
            </code>
            .
          </p>
        </div>

        {showPreviewAction && (
          <button
            type="button"
            onClick={runPreview}
            disabled={!canRunPreview}
            aria-busy={isLoading}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer shrink-0 shadow-xs"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Evaluating Readiness...
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Preview Provisioning Readiness
              </>
            )}
          </button>
        )}
      </div>

      {/* Permission & Session Gate Notices */}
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

      {/* Error State (preserves prior result when a re-run fails) */}
      {error && permission.canExecute && (
        <AlertBanner
          variant={
            error.kind === 'session_refreshed_retry' || error.kind === 'csrf_error'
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
            ) : error.canManuallyRetry && !backendDenied && !isLoading ? (
              <button
                type="button"
                onClick={runPreview}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Retry Preview
              </button>
            ) : undefined
          }
        >
          <div className="space-y-1">
            <p>{error.message}</p>
            {isPreviousResult && result && (
              <p className="font-semibold">
                The latest preview request failed. Showing the previous preview
                from {formatDate(result.evaluatedAt, true)} below.
              </p>
            )}
          </div>
        </AlertBanner>
      )}

      {/* Stale Preview Warning after subsequent local organization/onboarding mutations */}
      {result && staleReason && !isLoading && (
        <AlertBanner
          variant="warning"
          title="Readiness Preview May Be Stale"
          action={
            canRunPreview ? (
              <button
                type="button"
                onClick={runPreview}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Re-run Preview
              </button>
            ) : undefined
          }
        >
          <p>{staleReason}</p>
        </AlertBanner>
      )}

      {/* Accessible Loading Indicator */}
      {isLoading && (
        <div
          role="status"
          aria-busy="true"
          aria-live="polite"
          aria-label="Running provisioning readiness dry-run preview"
          className="space-y-3 p-4 rounded-lg border border-border bg-muted/15"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-foreground">
            <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" aria-hidden="true" />
            <span>Evaluating all 8 provisioning stages in read-only mode...</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <LoadingSkeleton className="h-14 w-full" />
            <LoadingSkeleton className="h-14 w-full" />
            <LoadingSkeleton className="h-14 w-full" />
            <LoadingSkeleton className="h-14 w-full" />
          </div>
        </div>
      )}

      {/* Authorized Idle / Empty State */}
      {showPreviewAction && !isLoading && !result && !error && (
        <div className="p-5 rounded-lg border border-dashed border-border bg-muted/10 text-center space-y-2">
          <ClipboardList
            className="w-7 h-7 text-muted-foreground mx-auto"
            aria-hidden="true"
          />
          <p className="text-xs font-semibold text-foreground">
            No dry-run preview has been run for this session
          </p>
          <p className="text-xs text-muted-foreground max-w-xl mx-auto leading-relaxed">
            Previews never run automatically on page load or tab changes. Click{' '}
            <span className="font-semibold text-foreground">
              Preview Provisioning Readiness
            </span>{' '}
            to evaluate all eight provisioning stages against live backend state.
          </p>
        </div>
      )}

      {/* Structured Dry-Run Preview Result */}
      {result && result.tenantId.toLowerCase() === organizationId.trim().toLowerCase() && (
        <div className="space-y-6" aria-live="polite">
          {/* Overall Result Summary */}
          <div className="p-4 rounded-xl border border-border bg-muted/15 space-y-4">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-3 border-b border-border/50 pb-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="font-semibold text-sm text-foreground">
                    {result.organizationName}
                  </h4>
                  <Badge variant={result.simulationStatusBadgeVariant} size="md" dot>
                    {result.simulationStatusLabel} ({result.simulationStatus})
                  </Badge>
                  {isPreviousResult && (
                    <Badge variant="warning" size="sm">
                      Previous Preview
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {result.simulationStatusDescription}
                </p>
              </div>
              <div className="text-left md:text-right shrink-0 space-y-0.5 text-[11px] text-muted-foreground">
                <p className="font-mono">
                  Evaluated: {formatDate(result.evaluatedAt, true)}
                </p>
                <p className="font-mono text-[10px]">
                  Preview only • Side effects: {String(result.sideEffects)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="p-3 rounded-lg border border-border/60 bg-card space-y-0.5">
                <span className="text-[11px] text-muted-foreground block">
                  Readiness Score
                </span>
                <span className="text-lg font-extrabold font-mono text-foreground">
                  {result.scorePercent}%
                </span>
              </div>

              <div className="p-3 rounded-lg border border-border/60 bg-card space-y-1">
                <span className="text-[11px] text-muted-foreground block">
                  Can Proceed
                </span>
                <Badge
                  variant={result.canProceed ? 'success' : 'error'}
                  size="sm"
                >
                  {result.canProceedLabel}
                </Badge>
              </div>

              <div className="p-3 rounded-lg border border-border/60 bg-card space-y-0.5">
                <span className="text-[11px] text-muted-foreground block">
                  Blockers
                </span>
                <span
                  className={`text-lg font-extrabold font-mono ${
                    result.blockerCount > 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-foreground'
                  }`}
                >
                  {result.blockerCount}
                </span>
              </div>

              <div className="p-3 rounded-lg border border-border/60 bg-card space-y-0.5">
                <span className="text-[11px] text-muted-foreground block">
                  Warnings
                </span>
                <span
                  className={`text-lg font-extrabold font-mono ${
                    result.warningCount > 0
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-foreground'
                  }`}
                >
                  {result.warningCount}
                </span>
              </div>

              <div className="p-3 rounded-lg border border-border/60 bg-card space-y-1 col-span-2 lg:col-span-1">
                <span className="text-[11px] text-muted-foreground block">
                  Subscription Setup
                </span>
                <Badge variant={result.subscriptionSetupBadgeVariant} size="sm">
                  {result.subscriptionSetupLabel}
                </Badge>
                <p className="text-[10px] text-muted-foreground font-mono">
                  {result.subscriptionSetupStatus}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-muted-foreground font-medium">
                Stage Summary:
              </span>
              <Badge variant="success" size="sm">
                Ready: {result.stageSummary.readyCount}
              </Badge>
              <Badge variant="warning" size="sm">
                With Warnings: {result.stageSummary.readyWithWarningsCount}
              </Badge>
              <Badge variant="error" size="sm">
                Blocked: {result.stageSummary.blockedCount}
              </Badge>
              <Badge variant="neutral" size="sm">
                Not Applicable: {result.stageSummary.notApplicableCount}
              </Badge>
            </div>

            {result.missingRequiredItems.length > 0 && (
              <div className="pt-2 border-t border-border/50 space-y-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Missing Required Activation Items
                </span>
                <ul className="space-y-1 text-xs text-amber-800 dark:text-amber-300">
                  {result.missingRequiredItems.map((item, idx) => (
                    <li key={`${idx}-${item}`} className="flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="text-[11px] text-muted-foreground">
              {result.subscriptionSetupDescription}
            </p>
          </div>

          {/* Eight Ordered Stages */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="font-semibold text-sm text-foreground">
                Eight-Stage Readiness Evaluation
              </h4>
              <span className="text-[11px] text-muted-foreground font-mono">
                Ordered 1–8 as evaluated by backend
              </span>
            </div>

            <ol className="space-y-3">
              {result.stages.map((stage) => (
                <li
                  key={stage.stageKey}
                  className={`p-4 rounded-xl border bg-background space-y-3 ${getStageBorderClass(stage.evaluationStatus)}`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <StageStatusIcon status={stage.evaluationStatus} />
                      <span className="font-mono text-xs font-bold text-muted-foreground">
                        Stage {stage.stageNumber}
                      </span>
                      <span className="font-semibold text-xs text-foreground">
                        {stage.displayName}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border/60">
                        {stage.stageKey}
                      </span>
                    </div>
                    <Badge
                      variant={stage.statusBadgeVariant}
                      size="sm"
                      className="self-start sm:self-auto shrink-0"
                    >
                      {stage.statusLabel} ({stage.evaluationStatus})
                    </Badge>
                  </div>

                  <div className="space-y-1 text-xs">
                    <p className="text-foreground font-medium leading-relaxed">
                      {stage.summary}
                    </p>
                    <p className="text-muted-foreground leading-relaxed">
                      <span className="font-semibold text-foreground/80">
                        Predicted behavior:{' '}
                      </span>
                      {stage.predictedOutcome}
                    </p>
                  </div>

                  {stage.details.length > 0 && (
                    <dl className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 pt-2 border-t border-border/40">
                      {stage.details.map((detail) => (
                        <div
                          key={detail.label}
                          className="p-2 rounded-md bg-muted/25 border border-border/40"
                        >
                          <dt className="text-[10px] text-muted-foreground">
                            {detail.label}
                          </dt>
                          <dd
                            className={`text-[11px] font-medium text-foreground break-words ${
                              detail.mono ? 'font-mono' : ''
                            }`}
                          >
                            {detail.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}

                  {stage.blockers.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-border/40">
                      <h5 className="text-[11px] font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                        Stage Blockers ({stage.blockers.length})
                      </h5>
                      <FindingList items={stage.blockers} variant="blocker" />
                    </div>
                  )}

                  {stage.warnings.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-border/40">
                      <h5 className="text-[11px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                        Stage Warnings ({stage.warnings.length})
                      </h5>
                      <FindingList items={stage.warnings} variant="warning" />
                    </div>
                  )}

                  {stage.recommendedActions.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-border/40">
                      <h5 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Stage Recommended Actions ({stage.recommendedActions.length})
                      </h5>
                      <ActionList items={stage.recommendedActions} />
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </div>

          {/* Separate Findings & Recommended Actions Sections */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl border border-border bg-background space-y-2.5">
              <h4 className="font-semibold text-xs uppercase tracking-wider text-rose-700 dark:text-rose-300 flex items-center gap-1.5 border-b border-border/50 pb-2">
                <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                Blockers ({result.blockers.length})
              </h4>
              {result.blockers.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No blocking findings reported.
                </p>
              ) : (
                <FindingList
                  items={result.blockers}
                  variant="blocker"
                  showStageName
                />
              )}
            </div>

            <div className="p-4 rounded-xl border border-border bg-background space-y-2.5">
              <h4 className="font-semibold text-xs uppercase tracking-wider text-amber-700 dark:text-amber-300 flex items-center gap-1.5 border-b border-border/50 pb-2">
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                Warnings ({result.warnings.length})
              </h4>
              {result.warnings.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No warnings reported.
                </p>
              ) : (
                <FindingList
                  items={result.warnings}
                  variant="warning"
                  showStageName
                />
              )}
            </div>

            <div className="p-4 rounded-xl border border-border bg-background space-y-2.5">
              <h4 className="font-semibold text-xs uppercase tracking-wider text-foreground flex items-center gap-1.5 border-b border-border/50 pb-2">
                <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
                Recommended Actions ({result.recommendedActions.length})
              </h4>
              {result.recommendedActions.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No follow-up actions reported.
                </p>
              ) : (
                <ActionList items={result.recommendedActions} showStageName />
              )}
            </div>
          </div>

          {/* Backend Assumptions */}
          {result.assumptions.length > 0 && (
            <div className="p-4 rounded-xl border border-border bg-muted/15 space-y-2">
              <h4 className="font-semibold text-xs uppercase tracking-wider text-muted-foreground">
                Evaluation Assumptions
              </h4>
              <ul className="list-disc list-inside space-y-1 text-xs text-foreground/85 leading-relaxed">
                {result.assumptions.map((assumption, idx) => (
                  <li key={`${idx}-${assumption.slice(0, 24)}`}>{assumption}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Explicit Mandatory Safety Disclosure */}
      <div className="p-3.5 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/25 text-xs text-blue-900 dark:text-blue-200 space-y-1.5">
        <p className="font-medium leading-relaxed">
          {DRY_RUN_SAFETY_NOTICE_PRIMARY}
        </p>
        <p className="leading-relaxed opacity-90">
          {DRY_RUN_SAFETY_NOTICE_SECONDARY}
        </p>
        <p className="leading-relaxed opacity-90">
          Local provisioning scope: evaluates PostgreSQL application records
          only (no Kubernetes clusters, cloud databases, DNS, TLS certificates,
          storage buckets, external email accounts, or payment gateways). Note:
          real provisioning Stage 4 enforces commercial separation (
          <code className="font-mono">commercialSubscriptionCreated: false</code>
          ) and does not create commercial billing profiles, even where older
          backend dry-run assumption text states otherwise.
        </p>
      </div>
    </section>
  );
}

/**
 * Read-only Super Admin Provisioning Readiness Dry-Run Preview panel (Phase 87I).
 *
 * Strictly invokes `POST /api/platform/v1/tenants/:tenantId/provisioning/dry-run`
 * with an empty body `{}` using the persisted organization plan.
 * Exposes zero mutating provisioning controls and zero `planIdOverride` inputs.
 */
export function ProvisioningDryRunPanel({
  organizationId,
  organizationName,
}: ProvisioningDryRunPanelProps) {
  const state = useProvisioningDryRun(organizationId);
  return (
    <ProvisioningDryRunPanelView
      organizationId={organizationId}
      organizationName={organizationName}
      state={state}
    />
  );
}
