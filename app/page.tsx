'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { usePlatformStore } from '@/components/providers/platformStoreCore';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { usePlatformOverview, type OverviewSectionStatus } from '@/hooks/usePlatformOverview';
import { getPlatformDataSourceMode } from '@/lib/api/dataSource';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatCard } from '@/components/ui/StatCard';
import { Badge } from '@/components/ui/Badge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { CardSkeleton, LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  PlatformOperationsQueues,
  type OperationalQueueStatusInfo,
} from '@/components/operations/PlatformOperationsQueues';
import { CANONICAL_TENANT_LIFECYCLE_STATUSES } from '@/lib/lifecycle/canonical-lifecycle';
import { BillingOverviewLiveSection } from '@/components/billing/BillingOverviewLiveSection';
import {
  formatBillingAmount,
  mapBillingOverviewViewModel,
} from '@/lib/billing/billingMapper';
import { formatCurrency, formatDate } from '@/lib/utils/formatters';
import type { OperationalQueueId } from '@/lib/operations/queues';
import {
  Building2,
  CreditCard,
  UserCheck,
  AlertTriangle,
  ArrowRight,
  UserPlus,
  Activity,
  CheckCircle2,
  Layers,
  ChevronRight,
  LifeBuoy,
  CheckSquare,
  AlertOctagon,
  RefreshCw,
  Lock,
} from 'lucide-react';

function mapSectionStatusToQueueStatus(
  status: OverviewSectionStatus
): OperationalQueueStatusInfo['status'] {
  if (status === 'loading' || status === 'idle') return 'loading';
  if (status === 'forbidden') return 'forbidden';
  if (status === 'error') return 'error';
  return 'ready';
}

function formatCountLabel(value: number | null, truncated = false): string {
  if (value === null) return '—';
  return truncated ? `${value}+` : String(value);
}

function PlatformOverviewLiveView() {
  const { can } = usePlatformAuth();
  const overviewState = usePlatformOverview();

  const canCreateOrg = can('organizations.create');
  const canReadApprovals = can('operations.approvals.read');
  const canReadExceptions = can('operations.exceptions.read');
  const canReadBilling = can('billing.subscriptions.read');
  const canReadAudit = can('audit.logs.read');
  const canReadSystem = can('system.operations.read');
  const canReadOverview = can('platform.overview.read');

  const {
    isInitialLoading,
    isRefreshing,
    lastLoadedAt,
    overview,
    analytics,
    monitoring,
    auditLogs,
    organizations,
    approvals,
    exceptions,
    supportTickets,
    subscriptions,
    plans,
    counts,
    lifecycle,
    planDistribution,
    readinessComponents,
    recentAuditPreview,
    mappedQueues,
    failedSectionLabels,
    refresh,
  } = overviewState;

  const queueStatusMap = useMemo<
    Partial<Record<OperationalQueueId, OperationalQueueStatusInfo>>
  >(() => {
    const orgEntry: OperationalQueueStatusInfo = {
      status: mapSectionStatusToQueueStatus(organizations.status),
      message: organizations.error?.message,
      onRetry: refresh,
    };
    const makeOrgEntry = (queueId: OperationalQueueId): OperationalQueueStatusInfo => ({
      ...orgEntry,
      truncated: mappedQueues.truncatedByQueue[queueId],
      sourceNote: mappedQueues.sourceNotes[queueId],
    });
    return {
      new_registrations: makeOrgEntry('new_registrations'),
      pending_reviews: makeOrgEntry('pending_reviews'),
      incomplete_onboarding: makeOrgEntry('incomplete_onboarding'),
      awaiting_activation: makeOrgEntry('awaiting_activation'),
      suspended_organizations: makeOrgEntry('suspended_organizations'),
      cancellation_requests: makeOrgEntry('cancellation_requests'),
      provisioning_exceptions: {
        status: mapSectionStatusToQueueStatus(exceptions.status),
        message: exceptions.error?.message,
        truncated: mappedQueues.truncatedByQueue.provisioning_exceptions,
        sourceNote: mappedQueues.sourceNotes.provisioning_exceptions,
        onRetry: refresh,
      },
      subscription_exceptions: {
        status: mapSectionStatusToQueueStatus(subscriptions.status),
        message: subscriptions.error?.message,
        truncated: mappedQueues.truncatedByQueue.subscription_exceptions,
        sourceNote: mappedQueues.sourceNotes.subscription_exceptions,
        onRetry: refresh,
      },
      unresolved_support_cases: {
        status: mapSectionStatusToQueueStatus(supportTickets.status),
        message: supportTickets.error?.message,
        truncated: mappedQueues.truncatedByQueue.unresolved_support_cases,
        sourceNote: mappedQueues.sourceNotes.unresolved_support_cases,
        onRetry: refresh,
      },
      administrative_approvals: {
        status: mapSectionStatusToQueueStatus(approvals.status),
        message: approvals.error?.message,
        truncated: mappedQueues.truncatedByQueue.administrative_approvals,
        sourceNote: mappedQueues.sourceNotes.administrative_approvals,
        onRetry: refresh,
      },
    };
  }, [
    organizations.status,
    organizations.error?.message,
    exceptions.status,
    exceptions.error?.message,
    subscriptions.status,
    subscriptions.error?.message,
    supportTickets.status,
    supportTickets.error?.message,
    approvals.status,
    approvals.error?.message,
    mappedQueues.truncatedByQueue,
    mappedQueues.sourceNotes,
    refresh,
  ]);

  const billingOverviewModel = useMemo(
    () => (overview.data ? mapBillingOverviewViewModel(overview.data) : null),
    [overview.data]
  );
  const singleCurrencyCard =
    billingOverviewModel?.currencyMode === 'single_currency'
      ? billingOverviewModel.currencyCards[0]
      : null;
  const totalPlanOrgs =
    counts.totalOrganizations !== null && counts.totalOrganizations > 0
      ? counts.totalOrganizations
      : planDistribution.totalSubscriptions;

  const isPrimaryOverviewDenied =
    !canReadOverview || overview.status === 'forbidden';
  const isPrimaryOverviewError =
    overview.status === 'error' && overview.data === null;

  const secondaryFailedLabels = failedSectionLabels.filter(
    (label) => label !== 'Overview Metrics'
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Tenant Operations Center"
        description="Live platform-wide telemetry across tenant lifecycle states, support cases, approvals, exceptions, subscriptions, and infrastructure readiness."
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={refresh}
              disabled={isInitialLoading || isRefreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-card border border-border text-foreground font-semibold text-xs rounded-lg hover:bg-muted transition-colors disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isInitialLoading || isRefreshing ? 'animate-spin' : ''}`}
              />
              {isRefreshing ? 'Refreshing…' : 'Refresh'}
            </button>
            {canReadApprovals && (
              <Link
                href="/approvals"
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-card border border-border text-foreground font-semibold text-xs rounded-lg hover:bg-muted transition-colors"
              >
                <CheckSquare className="w-4 h-4 text-primary" />
                Approvals ({formatCountLabel(counts.pendingApprovals, counts.pendingApprovalsTruncated)})
              </Link>
            )}
            {canReadExceptions && (
              <Link
                href="/exceptions"
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-card border border-border text-foreground font-semibold text-xs rounded-lg hover:bg-muted transition-colors"
              >
                <AlertOctagon className="w-4 h-4 text-amber-500" />
                Exceptions ({formatCountLabel(counts.openExceptions, counts.openExceptionsTruncated)})
              </Link>
            )}
            {canCreateOrg && (
              <Link
                href="/organizations/new"
                className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground font-semibold text-xs rounded-lg hover:bg-primary/90 transition-colors shadow-xs"
              >
                <UserPlus className="w-4 h-4" />
                Onboard School
              </Link>
            )}
          </div>
        }
      />

      {/* Primary Access / Error / Freshness Feedback */}
      {isPrimaryOverviewDenied ? (
        <AlertBanner
          variant="error"
          title="Platform Overview Access Restricted"
        >
          {overview.error?.message ||
            'Your platform role does not have the platform.overview.read permission required to view aggregate overview metrics. Authorization is enforced by the backend API.'}
        </AlertBanner>
      ) : isPrimaryOverviewError ? (
        <AlertBanner
          variant="error"
          title={overview.error?.title || 'Unable to Load Platform Overview'}
          action={
            <button
              type="button"
              onClick={refresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border text-foreground text-xs font-semibold hover:bg-muted transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Loading
            </button>
          }
        >
          {overview.error?.message ||
            'Unable to retrieve live metrics from the platform API.'}
        </AlertBanner>
      ) : secondaryFailedLabels.length > 0 ? (
        <AlertBanner
          variant="warning"
          title="Partial Telemetry Unavailable"
          action={
            <button
              type="button"
              onClick={refresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border text-foreground text-xs font-semibold hover:bg-muted transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Failed Sections
            </button>
          }
        >
          Could not load live data for: {secondaryFailedLabels.join(', ')}. Unavailable indicators show &ldquo;—&rdquo; rather than placeholder values.
        </AlertBanner>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-border/60 bg-muted/20 text-[11px] text-muted-foreground">
          <span>
            Live data sourced from the authenticated Super Admin Platform API (zero mock fallback).
            {overview.data?.asOf && ` Metrics as of ${formatDate(overview.data.asOf, true)}.`}
          </span>
          {lastLoadedAt && (
            <span className="font-mono">
              Synced {formatDate(lastLoadedAt, true)}
            </span>
          )}
        </div>
      )}

      {/* Primary KPI Grid */}
      {isInitialLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="Registered & Active Tenants"
            value={formatCountLabel(counts.totalOrganizations)}
            subtitle={
              counts.activeOrganizations !== null
                ? `${counts.activeOrganizations} active • ${counts.trialOrganizations ?? '—'} trial • ${counts.suspendedOrganizations ?? '—'} suspended`
                : isPrimaryOverviewDenied
                ? 'Requires platform.overview.read'
                : 'Overview metrics unavailable'
            }
            icon={<Building2 className="w-5 h-5" />}
            badge={{
              label:
                counts.awaitingActivationOrganizations !== null
                  ? `${counts.awaitingActivationOrganizations} Awaiting Activation`
                  : counts.pendingOnboardingOrganizations !== null
                  ? `${counts.pendingOnboardingOrganizations} Pending Onboarding`
                  : 'Unavailable',
              variant:
                (counts.awaitingActivationOrganizations ?? 0) > 0 ||
                (counts.pendingOnboardingOrganizations ?? 0) > 0
                  ? 'warning'
                  : 'neutral',
            }}
          />

          <StatCard
            title="Onboarding & Provisioning Pipeline"
            value={formatCountLabel(counts.undergoingOnboardingOrganizations)}
            subtitle={
              counts.provisioningInProgress !== null ||
              counts.provisioningFailed !== null
                ? `${counts.provisioningInProgress ?? '—'} provisioning active • ${counts.provisioningFailed ?? '—'} failed jobs`
                : 'Per-org readiness count pending backend endpoint'
            }
            icon={<UserCheck className="w-5 h-5" />}
            badge={{
              label:
                counts.provisioningFailed !== null
                  ? `${counts.provisioningFailed} Failed Prov. Jobs`
                  : 'Monitoring Restricted',
              variant:
                (counts.provisioningFailed ?? 0) > 0
                  ? 'error'
                  : counts.provisioningFailed === 0
                  ? 'success'
                  : 'neutral',
            }}
          />

          <StatCard
            title={
              counts.openOperationalItemsPartial
                ? 'Open Operational Items (Partial)'
                : 'Open Operational Items'
            }
            value={formatCountLabel(counts.openOperationalItemsTotal)}
            subtitle={`${formatCountLabel(counts.openSupportTickets, counts.openSupportTicketsTruncated)} open tickets • ${formatCountLabel(counts.openExceptions, counts.openExceptionsTruncated)} exceptions • ${formatCountLabel(counts.openIncidents)} incidents`}
            icon={<LifeBuoy className="w-5 h-5" />}
            badge={{
              label: `${formatCountLabel(counts.pendingApprovals, counts.pendingApprovalsTruncated)} Pending Approvals`,
              variant:
                (counts.pendingApprovals ?? 0) > 0
                  ? 'warning'
                  : counts.pendingApprovals === 0
                  ? 'success'
                  : 'neutral',
            }}
          />

          {canReadBilling ? (
            <StatCard
              title={
                singleCurrencyCard
                  ? `Projected Monthly MRR (${singleCurrencyCard.currency})`
                  : billingOverviewModel?.currencyMode === 'multi_currency'
                  ? 'Billing Overview (Multi-Currency)'
                  : 'Billing & Revenue Overview'
              }
              value={
                singleCurrencyCard
                  ? singleCurrencyCard.projectedRecurring.mrr.formatted
                  : billingOverviewModel?.currencyMode === 'multi_currency'
                  ? `${billingOverviewModel.currencies.length} Currencies`
                  : '—'
              }
              subtitle={
                singleCurrencyCard
                  ? `Cash collected: ${singleCurrencyCard.collectedCash.grossSettled.formatted} • ${counts.pastDueInvoicesCount ?? '—'} past-due • ${counts.failedPaymentsCount ?? '—'} failed`
                  : billingOverviewModel?.currencyMode === 'multi_currency'
                  ? `${billingOverviewModel.currencies.join(', ')} isolated below • ${counts.pastDueInvoicesCount ?? '—'} past-due • ${counts.failedPaymentsCount ?? '—'} failed`
                  : billingOverviewModel?.currencyMode === 'empty'
                  ? `No currency records • ${counts.pastDueInvoicesCount ?? '—'} past-due • ${counts.failedPaymentsCount ?? '—'} failed`
                  : isPrimaryOverviewDenied
                  ? 'Requires platform.overview.read'
                  : 'Financial summary unavailable'
              }
              icon={<CreditCard className="w-5 h-5" />}
              badge={{
                label:
                  singleCurrencyCard
                    ? 'Projected — Not Cash'
                    : billingOverviewModel?.currencyMode === 'multi_currency'
                    ? 'Separated by Currency'
                    : counts.cancellationPendingOrganizations !== null
                    ? `${counts.cancellationPendingOrganizations} Cancelling • ${counts.closedAndArchivedOrganizations ?? 0} Closed/Arch`
                    : `${formatCountLabel(counts.cancelledOrganizations)} Closed/Arch`,
                variant:
                  billingOverviewModel?.currencyMode === 'multi_currency'
                    ? 'info'
                    : 'neutral',
              }}
            />
          ) : (
            <StatCard
              title="Platform Service Health"
              value={
                counts.monitoredServicesHealthy !== null &&
                counts.monitoredServicesTotal !== null
                  ? `${counts.monitoredServicesHealthy}/${counts.monitoredServicesTotal}`
                  : '—'
              }
              subtitle={
                !canReadSystem
                  ? 'Requires system.operations.read'
                  : monitoring.status === 'error'
                  ? 'Monitoring endpoint unavailable'
                  : `${formatCountLabel(counts.openSupportTickets)} open tickets • Core infrastructure checks`
              }
              icon={<Activity className="w-5 h-5" />}
              badge={{
                label:
                  counts.cancellationPendingOrganizations !== null
                    ? `${counts.cancellationPendingOrganizations} Cancelling • ${counts.closedAndArchivedOrganizations ?? 0} Closed/Arch`
                    : `${formatCountLabel(counts.cancelledOrganizations)} Closed/Arch`,
                variant: 'neutral',
              }}
            />
          )}
        </div>
      )}

      {canReadBilling && (
        <section
          aria-label="Multi-currency billing overview"
          className="space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-foreground tracking-tight">
                Multi-Currency Billing Overview
              </h2>
              <p className="text-xs text-muted-foreground">
                Verified per-currency collections, invoices, balances, refunds, credit notes, and separately labeled recurring projections from GET /api/platform/v1/overview.
              </p>
            </div>
            <Link
              href="/subscriptions"
              className="text-xs text-primary hover:underline font-semibold"
            >
              Open Subscriptions Hub →
            </Link>
          </div>
          <BillingOverviewLiveSection
            status={
              !canReadOverview
                ? 'forbidden'
                : overview.status === 'idle' || overview.status === 'loading'
                ? overview.status
                : overview.status === 'forbidden'
                ? 'forbidden'
                : overview.status === 'error'
                ? 'error'
                : billingOverviewModel?.currencyMode === 'empty'
                ? 'empty'
                : 'success'
            }
            data={billingOverviewModel}
            error={
              overview.error
                ? {
                    ...overview.error,
                    isNotFound: overview.error.statusCode === 404,
                    isValidationError:
                      overview.error.statusCode === 400 ||
                      overview.error.statusCode === 422,
                  }
                : null
            }
            lastUpdatedAt={lastLoadedAt}
            onRetry={refresh}
          />
          {singleCurrencyCard &&
            billingOverviewModel?.hasNullLegacyScalars && (
              <p className="text-[11px] text-muted-foreground px-1">
                Legacy scalar note: unavailable scalar fields render as{' '}
                {formatBillingAmount(null, singleCurrencyCard.currency)} rather
                than zero.
              </p>
            )}
        </section>
      )}

      {/* Granular 12-State Canonical Lifecycle Distribution Strip */}
      <div className="bg-card text-card-foreground p-4 rounded-xl border border-border shadow-xs space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Canonical 12-State Lifecycle Distribution (Separated from Subscription & Payment)
          </h3>
          {can('organizations.read') && (
            <Link
              href="/organizations"
              className="text-xs text-primary hover:underline font-medium shrink-0"
            >
              Open Directory →
            </Link>
          )}
        </div>

        {(analytics.status === 'loading' || analytics.status === 'idle') && !lifecycle.available ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
            {Array.from({ length: 12 }).map((_, idx) => (
              <LoadingSkeleton key={`lc_sk_${idx}`} className="h-9 w-full" />
            ))}
          </div>
        ) : analytics.status === 'forbidden' ? (
          <div className="p-3 rounded-lg border border-dashed border-border text-xs text-muted-foreground flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            <span>Lifecycle distribution requires the platform.overview.read permission.</span>
          </div>
        ) : analytics.status === 'error' && !lifecycle.available ? (
          <div className="p-3 rounded-lg border border-dashed border-rose-300/70 dark:border-rose-900/60 bg-rose-50/30 dark:bg-rose-950/20 text-xs flex items-center justify-between gap-3">
            <span className="text-muted-foreground">
              {analytics.error?.message || 'Unable to load lifecycle distribution.'}
            </span>
            <button
              type="button"
              onClick={refresh}
              className="px-2.5 py-1 rounded border border-border bg-card text-foreground font-semibold hover:bg-muted shrink-0"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-xs">
            {CANONICAL_TENANT_LIFECYCLE_STATUSES.map((status) => (
              <Link
                key={status}
                href={`/organizations?status=${status}`}
                className="p-2 rounded-lg border border-border/60 bg-muted/20 hover:bg-muted/50 flex items-center justify-between gap-2 transition-colors"
              >
                <span className="truncate capitalize text-[11px] text-muted-foreground">
                  {status.replace(/_/g, ' ')}
                </span>
                <span className="font-mono font-bold text-foreground">
                  {lifecycle.available ? lifecycle.byLifecycle[status] : '—'}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* 10 Actionable Operational Queues */}
      <PlatformOperationsQueues
        queues={mappedQueues.queues}
        plans={plans.data ?? []}
        mode="live"
        lastUpdatedAt={lastLoadedAt}
        queueStatusMap={queueStatusMap}
      />

      {/* Two-column Section: Plan Distribution & Attention Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Subscription Distribution & Highlights */}
        <div className="lg:col-span-2 space-y-6">
          {/* Plan Breakdown Card */}
          <div className="bg-card text-card-foreground p-6 rounded-xl border border-border shadow-xs space-y-5">
            <div className="flex items-center justify-between border-b border-border/50 pb-3">
              <div>
                <h3 className="font-semibold text-sm tracking-tight text-foreground flex items-center gap-2">
                  <Layers className="w-4 h-4 text-primary" />
                  Subscription Distribution by Plan
                </h3>
                <p className="text-xs text-muted-foreground">
                  Live distribution of school organizations across SaaS subscription tiers.
                </p>
              </div>
              {canReadBilling && (
                <Link
                  href="/subscriptions/plans"
                  className="text-xs text-primary hover:underline font-medium flex items-center gap-1"
                >
                  Plan Catalogue <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              )}
            </div>

            {isInitialLoading ||
            (canReadOverview &&
              (analytics.status === 'loading' || analytics.status === 'idle') &&
              !analytics.data) ? (
              <div className="space-y-3">
                <LoadingSkeleton className="h-8 w-full" />
                <LoadingSkeleton className="h-8 w-full" />
                <LoadingSkeleton className="h-8 w-full" />
              </div>
            ) : planDistribution.source === 'unavailable' ? (
              isPrimaryOverviewDenied ? (
                <EmptyState
                  icon={<Lock className="w-8 h-8 text-muted-foreground" />}
                  title="Plan distribution restricted"
                  description="Requires the platform.overview.read permission."
                  className="py-6"
                />
              ) : (
                <EmptyState
                  icon={<AlertTriangle className="w-8 h-8 text-rose-500" />}
                  title="Unable to load plan distribution"
                  description={
                    analytics.error?.message ||
                    overview.error?.message ||
                    'Please retry loading plan distribution metrics.'
                  }
                  action={
                    <button
                      type="button"
                      onClick={refresh}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry
                    </button>
                  }
                  className="py-6"
                />
              )
            ) : planDistribution.rows.length === 0 ? (
              <EmptyState
                title="No subscription plans recorded"
                description="No plans or tenant subscriptions were returned by the backend API."
                className="py-6"
              />
            ) : (
              <div className="space-y-4">
                {planDistribution.rows.map((plan) => {
                  const percentage =
                    totalPlanOrgs > 0
                      ? Math.round((plan.count / totalPlanOrgs) * 100)
                      : 0;

                  return (
                    <div key={plan.planId} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-foreground">
                          {plan.planName}
                        </span>
                        <span className="text-muted-foreground font-mono">
                          {plan.count} school(s) ({percentage}%)
                        </span>
                      </div>
                      <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${Math.min(100, percentage)}%`,
                            backgroundColor: plan.color,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-3 gap-3 pt-3 border-t border-border/50 text-center text-xs">
              <div className="p-2.5 rounded-lg bg-muted/30">
                <p className="text-muted-foreground text-[11px]">Free Trials</p>
                <p className="text-base font-bold text-foreground mt-0.5">
                  {formatCountLabel(counts.trialOrganizations)}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-muted/30">
                <p className="text-muted-foreground text-[11px]">Past-Due Invoices</p>
                <p className="text-base font-bold text-foreground mt-0.5">
                  {formatCountLabel(counts.pastDueInvoicesCount)}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-muted/30">
                <p className="text-muted-foreground text-[11px]">Failed Payments</p>
                <p className="text-base font-bold text-foreground mt-0.5">
                  {formatCountLabel(counts.failedPaymentsCount)}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Note: 30-day renewal count (&ldquo;Expiring Soon&rdquo;) is not yet exposed by a backend overview endpoint and is omitted rather than estimated.
            </p>
          </div>

          {/* Action Center: High-Priority Suspended & Awaiting Activation Highlights */}
          <div className="bg-card text-card-foreground p-6 rounded-xl border border-border shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-border/50 pb-3">
              <div>
                <h3 className="font-semibold text-sm tracking-tight text-foreground flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-500" />
                  High-Priority Lifecycle & Exception Highlights
                </h3>
                <p className="text-xs text-muted-foreground">
                  Suspended holds and organizations awaiting launch activation from live directory data.
                </p>
              </div>
              {canReadExceptions && (
                <Link
                  href="/exceptions"
                  className="text-xs text-primary hover:underline font-semibold"
                >
                  Open Exceptions Center →
                </Link>
              )}
            </div>

            {(organizations.status === 'loading' || organizations.status === 'idle') && !organizations.data ? (
              <div className="space-y-2">
                <LoadingSkeleton className="h-14 w-full" />
                <LoadingSkeleton className="h-14 w-full" />
              </div>
            ) : organizations.status === 'forbidden' ? (
              <div className="p-4 text-center text-xs text-muted-foreground flex flex-col items-center gap-1.5 border border-dashed border-border rounded-lg">
                <Lock className="w-6 h-6 text-muted-foreground/60" />
                <p className="font-medium text-foreground">Organization highlights restricted</p>
                <p>Requires the organizations.read permission.</p>
              </div>
            ) : organizations.status === 'error' && !organizations.data ? (
              <div className="p-4 text-center text-xs text-muted-foreground flex flex-col items-center gap-2 border border-dashed border-rose-300/70 dark:border-rose-900/60 rounded-lg bg-rose-50/30 dark:bg-rose-950/20">
                <AlertTriangle className="w-6 h-6 text-rose-500" />
                <p>{organizations.error?.message || 'Unable to load organization highlights.'}</p>
                <button
                  type="button"
                  onClick={refresh}
                  className="px-3 py-1 rounded border border-border bg-card text-foreground font-semibold hover:bg-muted"
                >
                  Retry
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {mappedQueues.queues.suspended_organizations.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-lg border border-rose-200/60 bg-rose-50/40 dark:bg-rose-950/20 dark:border-rose-900/60 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-rose-800 dark:text-rose-300 truncate">
                          {item.organizationName}
                        </span>
                        <Badge variant="error" size="sm">
                          Suspended
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                        {item.subtitle}
                      </p>
                    </div>
                    <Link
                      href={item.href}
                      className="px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 dark:text-rose-300 dark:hover:bg-rose-900/40 rounded transition-colors shrink-0"
                    >
                      Inspect
                    </Link>
                  </div>
                ))}

                {mappedQueues.queues.awaiting_activation.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-lg border border-amber-200/60 bg-amber-50/40 dark:bg-amber-950/20 dark:border-amber-900/60 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-amber-800 dark:text-amber-300 truncate">
                          {item.organizationName}
                        </span>
                        <Badge variant="warning" size="sm">
                          Awaiting Activation
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                        {item.subtitle}
                      </p>
                    </div>
                    <Link
                      href={item.href}
                      className="px-2.5 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40 rounded transition-colors shrink-0"
                    >
                      Review
                    </Link>
                  </div>
                ))}

                {mappedQueues.queues.suspended_organizations.length === 0 &&
                  mappedQueues.queues.awaiting_activation.length === 0 && (
                    <div className="p-6 text-center text-xs text-muted-foreground flex flex-col items-center gap-2">
                      <CheckCircle2 className="w-8 h-8 text-emerald-500" />
                      <p className="font-medium text-foreground">
                        No suspended schools or launch holds in queue.
                      </p>
                      <p>
                        Check the operational queues above for ongoing onboarding and support items.
                      </p>
                    </div>
                  )}
              </div>
            )}
          </div>
        </div>

        {/* Right Col: Recent Audit Events & System Health Summary */}
        <div className="space-y-6">
          {canReadAudit && (
            <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-border/50 pb-3">
                <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground">
                  Recent Audit Events
                </h3>
                <Link
                  href="/audit-logs"
                  className="text-xs text-primary hover:underline font-medium"
                >
                  View all
                </Link>
              </div>

              {(auditLogs.status === 'loading' || auditLogs.status === 'idle') && !auditLogs.data ? (
                <div className="space-y-3">
                  <LoadingSkeleton className="h-12 w-full" />
                  <LoadingSkeleton className="h-12 w-full" />
                  <LoadingSkeleton className="h-12 w-full" />
                </div>
              ) : auditLogs.status === 'forbidden' ? (
                <p className="text-xs text-muted-foreground flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  Audit log access denied by backend authorization.
                </p>
              ) : auditLogs.status === 'error' && !auditLogs.data ? (
                <div className="space-y-2 text-xs">
                  <p className="text-rose-600 dark:text-rose-400">
                    {auditLogs.error?.message || 'Unable to load recent audit events.'}
                  </p>
                  <button
                    type="button"
                    onClick={refresh}
                    className="px-2.5 py-1 rounded border border-border bg-card text-foreground font-semibold hover:bg-muted"
                  >
                    Retry
                  </button>
                </div>
              ) : recentAuditPreview.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">
                  No audit events have been recorded yet.
                </p>
              ) : (
                <div className="space-y-3.5">
                  {recentAuditPreview.map((event) => (
                    <div
                      key={event.id}
                      className="text-xs space-y-1 pb-2.5 border-b border-border/40 last:border-none last:pb-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground truncate max-w-[170px] capitalize">
                          {event.actionLabel}
                        </span>
                        <span className="text-[10px] text-muted-foreground shrink-0 font-mono">
                          {formatDate(event.occurredAt, true)}
                        </span>
                      </div>
                      <p className="text-muted-foreground text-[11px] line-clamp-2 leading-relaxed">
                        {event.summary}
                      </p>
                      <p className="text-[10px] text-muted-foreground/80 flex items-center gap-1 font-mono">
                        <span className="capitalize truncate">{event.actorLabel}</span>
                        <span>•</span>
                        <Badge variant={event.outcomeVariant} size="sm">
                          {event.outcome}
                        </Badge>
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Platform Operational Readiness */}
          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-border/50 pb-3">
              <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground">
                Platform Operational Readiness
              </h3>
              {canReadSystem && (
                <Link
                  href="/system-health"
                  className="text-xs text-primary hover:underline font-medium"
                >
                  Inspect
                </Link>
              )}
            </div>

            {!canReadSystem || monitoring.status === 'forbidden' ? (
              <div className="p-3 rounded-lg border border-dashed border-border text-xs text-muted-foreground flex items-center gap-2">
                <Lock className="w-4 h-4 shrink-0" />
                <span>Infrastructure monitoring requires system.operations.read.</span>
              </div>
            ) : (monitoring.status === 'loading' || monitoring.status === 'idle') && !monitoring.data ? (
              <div className="space-y-2">
                <LoadingSkeleton className="h-11 w-full" />
                <LoadingSkeleton className="h-11 w-full" />
                <LoadingSkeleton className="h-11 w-full" />
                <LoadingSkeleton className="h-11 w-full" />
              </div>
            ) : monitoring.status === 'error' && !monitoring.data ? (
              <div className="space-y-2 text-xs">
                <p className="text-rose-600 dark:text-rose-400">
                  {monitoring.error?.message || 'Unable to load system readiness checks.'}
                </p>
                <button
                  type="button"
                  onClick={refresh}
                  className="px-2.5 py-1 rounded border border-border bg-card text-foreground font-semibold hover:bg-muted"
                >
                  Retry
                </button>
              </div>
            ) : readinessComponents.length === 0 ? (
              <p className="text-xs text-muted-foreground py-3 text-center">
                No infrastructure readiness samples available.
              </p>
            ) : (
              <div className="space-y-2 text-xs">
                {readinessComponents.map((comp) => {
                  const variant: 'success' | 'warning' | 'error' | 'neutral' =
                    comp.status === 'healthy'
                      ? 'success'
                      : comp.status === 'critical'
                      ? 'error'
                      : comp.status === 'warning'
                      ? 'warning'
                      : 'neutral';

                  return (
                    <div
                      key={comp.id}
                      className="p-2 rounded-lg bg-muted/30 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="font-medium text-foreground truncate">
                          {comp.name}
                        </p>
                        <p className="text-[10px] text-muted-foreground truncate">
                          {comp.detail}
                        </p>
                      </div>
                      <Badge variant={variant} size="sm" dot className="shrink-0">
                        {comp.label}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="pt-2 border-t border-border/50">
              <Link
                href="/organizations"
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-border text-xs font-semibold text-foreground hover:bg-muted transition-colors"
              >
                Go to School Directory
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Explicit non-production simulation view — reachable ONLY when
 * `NODE_ENV !== 'production'` and `NEXT_PUBLIC_DATA_SOURCE=mock` / `fixture`
 * (or `NEXT_PUBLIC_USE_MOCK_AUTH=true`). Production builds lock to `'api'`.
 */
function PlatformOverviewMockView() {
  const { can } = usePlatformAuth();
  const {
    metrics,
    subscriptions,
    plans,
    auditEvents,
    operationalComponents,
    operationalOverview,
    operationalQueues,
  } = usePlatformStore();

  const canCreateOrg = can('organizations.create');
  const canReadApprovals = can('operations.approvals.read');
  const canReadExceptions = can('operations.exceptions.read');
  const canReadBilling = can('billing.subscriptions.read');
  const canReadAudit = can('audit.logs.read');
  const canReadSystem = can('system.operations.read');

  const recentAudits = auditEvents.slice(0, 6);

  const mrrByCurrency = subscriptions.reduce<Record<string, number>>((acc, sub) => {
    if (sub.status !== 'active' && sub.status !== 'past_due') return acc;
    const plan = plans.find((p) => p.id === sub.planId);
    if (!plan) return acc;
    const monthlyEquivalent =
      sub.billingCycle === 'annual'
        ? plan.priceAnnual / 12
        : sub.billingCycle === 'quarterly'
        ? (plan.priceQuarterly ?? plan.priceMonthly * 3) / 3
        : plan.priceMonthly;
    const curr = (plan.currency || 'USD').toUpperCase();
    acc[curr] = (acc[curr] || 0) + monthlyEquivalent;
    return acc;
  }, {});
  const estimatedUsdMrr = Math.round(mrrByCurrency['USD'] || 0);
  const secondaryMrrSummary = Object.entries(mrrByCurrency)
    .filter(([curr, amt]) => curr !== 'USD' && amt > 0)
    .map(([curr, amt]) => formatCurrency(Math.round(amt), curr))
    .join(' + ');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Tenant Operations Center"
        description="Platform-wide operational telemetry across all 12 P0-5 tenant lifecycle states, support cases, approvals, exceptions, and subscriptions."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {canReadApprovals && (
              <Link
                href="/approvals"
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-card border border-border text-foreground font-semibold text-xs rounded-lg hover:bg-muted transition-colors"
              >
                <CheckSquare className="w-4 h-4 text-primary" />
                Approvals ({operationalOverview.pendingApprovalsTotal})
              </Link>
            )}
            {canReadExceptions && (
              <Link
                href="/exceptions"
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-card border border-border text-foreground font-semibold text-xs rounded-lg hover:bg-muted transition-colors"
              >
                <AlertOctagon className="w-4 h-4 text-amber-500" />
                Exceptions ({operationalOverview.openExceptionsTotal})
              </Link>
            )}
            {canCreateOrg && (
              <Link
                href="/organizations/new"
                className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground font-semibold text-xs rounded-lg hover:bg-primary/90 transition-colors shadow-xs"
              >
                <UserPlus className="w-4 h-4" />
                Onboard School
              </Link>
            )}
          </div>
        }
      />

      <AlertBanner
        variant="notice"
        title="Frontend Operational Simulation Workspace (No Live Telemetry or Dispatch)"
        dismissible
      >
        All operational metrics, queues, support statuses, approvals, and exceptions are evaluated in-browser from typed deterministic fixtures because this non-production session is explicitly running in mock data mode.
      </AlertBanner>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Registered & Active Tenants"
          value={operationalOverview.totalOrganizations}
          subtitle={`${operationalOverview.activeOrganizations} active • ${operationalOverview.trialOrganizations} trial • ${operationalOverview.suspendedOrganizations} suspended`}
          icon={<Building2 className="w-5 h-5" />}
          badge={{
            label: `${operationalOverview.awaitingActivationOrganizations} Awaiting Activation`,
            variant: operationalOverview.awaitingActivationOrganizations > 0 ? 'warning' : 'neutral',
          }}
        />

        <StatCard
          title="Onboarding & Provisioning Pipeline"
          value={operationalOverview.undergoingOnboardingOrganizations}
          subtitle={`${operationalOverview.incompleteProvisioningOrganizations} incomplete provisioning • ${metrics.onboardingCompleted} completed`}
          icon={<UserCheck className="w-5 h-5" />}
          badge={{
            label: `${operationalQueues.provisioning_exceptions.length} Prov. Exceptions`,
            variant: operationalQueues.provisioning_exceptions.length > 0 ? 'warning' : 'info',
          }}
        />

        <StatCard
          title="Support, Approvals & Exceptions"
          value={operationalOverview.organizationsRequiringAttention}
          subtitle={`Orgs needing attention • ${operationalOverview.unresolvedSupportCasesTotal} open tickets • ${operationalOverview.openExceptionsTotal} exceptions`}
          icon={<LifeBuoy className="w-5 h-5" />}
          badge={{
            label: `${operationalOverview.pendingApprovalsTotal} Pending Approvals`,
            variant: operationalOverview.pendingApprovalsTotal > 0 ? 'warning' : 'success',
          }}
        />

        {canReadBilling ? (
          <StatCard
            title="Estimated Monthly MRR & Exceptions"
            value={formatCurrency(estimatedUsdMrr, 'USD')}
            subtitle={
              secondaryMrrSummary
                ? `+ ${secondaryMrrSummary}/mo • ${operationalOverview.organizationsWithSubscriptionExceptions} billing exception orgs`
                : `${operationalOverview.organizationsWithSubscriptionExceptions} billing exception orgs • ${metrics.systemServicesOperational}/${metrics.systemServicesTotal} services`
            }
            icon={<CreditCard className="w-5 h-5" />}
            badge={{
              label: `${operationalOverview.cancellationPendingOrganizations} Cancelling • ${operationalOverview.cancelledOrganizations + operationalOverview.archivedOrganizations} Closed/Arch`,
              variant: 'neutral',
            }}
          />
        ) : (
          <StatCard
            title="Platform Service Health"
            value={`${metrics.systemServicesOperational}/${metrics.systemServicesTotal}`}
            subtitle={`${operationalOverview.unresolvedSupportCasesTotal} open support tickets • Services operational`}
            icon={<Activity className="w-5 h-5" />}
            badge={{
              label: `${operationalOverview.cancellationPendingOrganizations} Cancelling • ${operationalOverview.cancelledOrganizations + operationalOverview.archivedOrganizations} Closed/Arch`,
              variant: 'neutral',
            }}
          />
        )}
      </div>

      <div className="bg-card text-card-foreground p-4 rounded-xl border border-border shadow-xs space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Canonical 12-State Lifecycle Distribution (Separated from Subscription & Payment)
          </h3>
          <Link href="/organizations" className="text-xs text-primary hover:underline font-medium">
            Open Directory →
          </Link>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-xs">
          {CANONICAL_TENANT_LIFECYCLE_STATUSES.map((status) => (
            <Link
              key={status}
              href={`/organizations?status=${status}`}
              className="p-2 rounded-lg border border-border/60 bg-muted/20 hover:bg-muted/50 flex items-center justify-between gap-2 transition-colors"
            >
              <span className="truncate capitalize text-[11px] text-muted-foreground">
                {status.replace(/_/g, ' ')}
              </span>
              <span className="font-mono font-bold text-foreground">
                {operationalOverview.byLifecycle[status] || 0}
              </span>
            </Link>
          ))}
        </div>
      </div>

      <PlatformOperationsQueues queues={operationalQueues} plans={plans} mode="mock" />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-card text-card-foreground p-6 rounded-xl border border-border shadow-xs space-y-5">
            <div className="flex items-center justify-between border-b border-border/50 pb-3">
              <div>
                <h3 className="font-semibold text-sm tracking-tight text-foreground flex items-center gap-2">
                  <Layers className="w-4 h-4 text-primary" />
                  Subscription Distribution by Plan
                </h3>
                <p className="text-xs text-muted-foreground">
                  Distribution of school organizations across SaaS subscription tiers.
                </p>
              </div>
              {canReadBilling && (
                <Link
                  href="/subscriptions/plans"
                  className="text-xs text-primary hover:underline font-medium flex items-center gap-1"
                >
                  Plan Catalogue <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              )}
            </div>

            <div className="space-y-4">
              {metrics.subscriptionsByPlan.map((plan) => {
                const percentage =
                  metrics.totalOrganizations > 0
                    ? Math.round((plan.count / metrics.totalOrganizations) * 100)
                    : 0;

                return (
                  <div key={plan.planId} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">{plan.planName}</span>
                      <span className="text-muted-foreground font-mono">
                        {plan.count} schools ({percentage}%)
                      </span>
                    </div>
                    <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${percentage}%`,
                          backgroundColor: plan.color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-3 gap-3 pt-3 border-t border-border/50 text-center text-xs">
              <div className="p-2.5 rounded-lg bg-muted/30">
                <p className="text-muted-foreground text-[11px]">Free Trials</p>
                <p className="text-base font-bold text-foreground mt-0.5">{metrics.trialOrganizations}</p>
              </div>
              <div className="p-2.5 rounded-lg bg-muted/30">
                <p className="text-muted-foreground text-[11px]">Expiring Soon (30d)</p>
                <p className="text-base font-bold text-foreground mt-0.5">{metrics.expiringSoonCount}</p>
              </div>
              <div className="p-2.5 rounded-lg bg-muted/30">
                <p className="text-muted-foreground text-[11px]">Subscription Exceptions</p>
                <p className="text-base font-bold text-foreground mt-0.5">{operationalOverview.organizationsWithSubscriptionExceptions}</p>
              </div>
            </div>
          </div>

          <div className="bg-card text-card-foreground p-6 rounded-xl border border-border shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-border/50 pb-3">
              <div>
                <h3 className="font-semibold text-sm tracking-tight text-foreground flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-500" />
                  High-Priority Lifecycle & Exception Highlights
                </h3>
                <p className="text-xs text-muted-foreground">
                  Quick highlights from suspended holds, launch sign-offs, and open exceptions.
                </p>
              </div>
              {canReadExceptions && (
                <Link
                  href="/exceptions"
                  className="text-xs text-primary hover:underline font-semibold"
                >
                  Open Exceptions Center →
                </Link>
              )}
            </div>

            <div className="space-y-3">
              {operationalQueues.suspended_organizations.map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-lg border border-rose-200/60 bg-rose-50/40 dark:bg-rose-950/20 dark:border-rose-900/60 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-rose-800 dark:text-rose-300 truncate">
                        {item.organizationName}
                      </span>
                      <Badge variant="error" size="sm">Suspended</Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                      {item.subtitle}
                    </p>
                  </div>
                  <Link
                    href={item.href}
                    className="px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 dark:text-rose-300 dark:hover:bg-rose-900/40 rounded transition-colors shrink-0"
                  >
                    Inspect
                  </Link>
                </div>
              ))}

              {operationalQueues.awaiting_activation.map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-lg border border-amber-200/60 bg-amber-50/40 dark:bg-amber-950/20 dark:border-amber-900/60 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-amber-800 dark:text-amber-300 truncate">
                        {item.organizationName}
                      </span>
                      <Badge variant="warning" size="sm">Awaiting Activation</Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                      {item.subtitle}
                    </p>
                  </div>
                  <Link
                    href={item.href}
                    className="px-2.5 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40 rounded transition-colors shrink-0"
                  >
                    Review
                  </Link>
                </div>
              ))}

              {operationalQueues.suspended_organizations.length === 0 &&
                operationalQueues.awaiting_activation.length === 0 && (
                  <div className="p-6 text-center text-xs text-muted-foreground flex flex-col items-center gap-2">
                    <CheckCircle2 className="w-8 h-8 text-emerald-500" />
                    <p className="font-medium text-foreground">No suspended schools or launch holds in queue.</p>
                    <p>Check the 10 Operational Queues above for ongoing onboarding and support items.</p>
                  </div>
                )}
            </div>
          </div>
        </div>

        <div className="space-y-6">
          {canReadAudit && (
            <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-border/50 pb-3">
                <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground">
                  Recent Audit Events
                </h3>
                <Link
                  href="/audit-logs"
                  className="text-xs text-primary hover:underline font-medium"
                >
                  View all
                </Link>
              </div>

              <div className="space-y-3.5">
                {recentAudits.map((event) => (
                  <div key={event.id} className="text-xs space-y-1 pb-2.5 border-b border-border/40 last:border-none last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground truncate max-w-[170px]">
                        {event.action.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] text-muted-foreground shrink-0 font-mono">
                        {formatDate(event.timestamp, true)}
                      </span>
                    </div>
                    <p className="text-muted-foreground text-[11px] line-clamp-2 leading-relaxed">
                      {event.details}
                    </p>
                    <p className="text-[10px] text-muted-foreground/80 flex items-center gap-1 font-mono">
                      By {event.actor.name} • <Badge variant={event.severity === 'critical' ? 'error' : event.severity === 'warning' ? 'warning' : 'neutral'} size="sm">{event.severity}</Badge>
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-border/50 pb-3">
              <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground">
                Platform Operational Readiness
              </h3>
              {canReadSystem && (
                <Link
                  href="/system-health"
                  className="text-xs text-primary hover:underline font-medium"
                >
                  Inspect
                </Link>
              )}
            </div>

            <div className="space-y-2 text-xs">
              {operationalComponents.slice(0, 4).map((comp) => {
                const statusBadge: {
                  variant: 'success' | 'warning' | 'error' | 'neutral';
                  label: string;
                } =
                  comp.status === 'healthy'
                    ? { variant: 'success', label: 'Healthy' }
                    : comp.status === 'critical'
                    ? { variant: 'error', label: 'Critical' }
                    : comp.status === 'degraded' ||
                      comp.status === 'stale' ||
                      comp.status === 'maintenance'
                    ? { variant: 'warning', label: comp.status.replace(/_/g, ' ') }
                    : {
                        variant: 'neutral',
                        label: comp.status === 'not_connected' ? 'Not Connected' : 'Unknown',
                      };

                return (
                  <div
                    key={comp.id}
                    className="p-2 rounded-lg bg-muted/30 flex items-center justify-between text-xs"
                  >
                    <div className="min-w-0 pr-2">
                      <p className="font-medium text-foreground truncate">{comp.name}</p>
                      <p className="text-[10px] text-muted-foreground truncate">
                        {comp.category.replace(/_/g, ' ')}
                      </p>
                    </div>
                    <Badge variant={statusBadge.variant} size="sm" dot className="capitalize shrink-0">
                      {statusBadge.label}
                    </Badge>
                  </div>
                );
              })}
            </div>

            <div className="pt-2 border-t border-border/50">
              <Link
                href="/organizations"
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-border text-xs font-semibold text-foreground hover:bg-muted transition-colors"
              >
                Go to School Directory
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PlatformOverviewPage() {
  if (getPlatformDataSourceMode() !== 'api') {
    return <PlatformOverviewMockView />;
  }
  return <PlatformOverviewLiveView />;
}
