'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { usePlatformAnalytics } from '@/hooks/usePlatformAnalytics';
import {
  LIVE_PLATFORM_ANALYTICS_METRIC_DOCS,
  PLATFORM_ANALYTICS_GRANULARITIES,
  PLATFORM_ANALYTICS_TIMEZONES,
  serializeLiveAnalyticsToCsv,
  serializeLiveAnalyticsToJson,
  type PlatformAnalyticsFilterInput,
  type PlatformAnalyticsGranularity,
} from '@/lib/analytics/platformAnalyticsMapper';
import { triggerFileDownload } from '@/lib/analytics/exporter';
import { formatMinorCurrency } from '@/lib/overview/platformOverviewMapper';
import { formatDate } from '@/lib/utils/formatters';
import { PageHeader } from '@/components/layout/PageHeader';
import { Tabs, type TabItem } from '@/components/ui/Tabs';
import { StatCard } from '@/components/ui/StatCard';
import { Badge } from '@/components/ui/Badge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { EmptyState } from '@/components/ui/EmptyState';
import { CardSkeleton, LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { AnalyticsAreaChart } from './AnalyticsAreaChart';
import { AnalyticsBarChart } from './AnalyticsBarChart';
import { AnalyticsDonutChart } from './AnalyticsDonutChart';
import {
  Activity,
  AlertOctagon,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  Coins,
  CreditCard,
  Download,
  FileSpreadsheet,
  Info,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';

const DEFAULT_FILTERS: PlatformAnalyticsFilterInput = {
  fromDate: '',
  toDate: '',
  granularity: 'month',
  timezone: 'UTC',
};

function UnavailableDomainCard({
  title,
  description,
  linkHref,
  linkLabel,
}: {
  title: string;
  description: string;
  linkHref?: string;
  linkLabel?: string;
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-6 shadow-2xs space-y-3">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg bg-muted text-muted-foreground shrink-0">
          <Info className="w-4 h-4" aria-hidden="true" />
        </div>
        <div className="space-y-1.5 min-w-0">
          <h3 className="text-sm font-bold text-foreground">{title}</h3>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {description}
          </p>
          {linkHref && linkLabel && (
            <Link
              href={linkHref}
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline pt-1"
            >
              {linkLabel} →
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export function PlatformAnalyticsLiveView() {
  const { can } = usePlatformAuth();
  const canExport = can('platform.overview.export');

  const [activeTab, setActiveTab] = useState<string>('executive_overview');
  const [filters, setFilters] =
    useState<PlatformAnalyticsFilterInput>(DEFAULT_FILTERS);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const analyticsState = usePlatformAnalytics(filters);
  const {
    status,
    raw,
    viewModel,
    error,
    validationError,
    isRefreshing,
    lastLoadedAt,
    refresh,
  } = analyticsState;

  const isLoading = status === 'idle' || status === 'loading';
  const isForbidden = status === 'forbidden';
  const isError = status === 'error';
  const isEmpty = status === 'empty';

  const tabs = useMemo<TabItem[]>(
    () => [
      {
        id: 'executive_overview',
        label: 'Executive Overview',
        icon: <LayoutDashboard className="w-3.5 h-3.5" />,
      },
      {
        id: 'tenant_growth',
        label: 'Tenant Growth & Lifecycle',
        icon: <Building2 className="w-3.5 h-3.5" />,
        count: viewModel?.institutions.totalRegistered,
      },
      {
        id: 'monetization',
        label: 'Subscriptions & Monetization',
        icon: <CreditCard className="w-3.5 h-3.5" />,
      },
      {
        id: 'module_adoption',
        label: 'Module Adoption',
        icon: <Layers className="w-3.5 h-3.5" />,
        count: viewModel?.moduleAdoptionItems.length,
      },
      {
        id: 'support_cs',
        label: 'Support & Success',
        icon: <LifeBuoy className="w-3.5 h-3.5" />,
        count: viewModel?.operations.openSupportTickets,
      },
      {
        id: 'operations',
        label: 'Platform Operations',
        icon: <Activity className="w-3.5 h-3.5" />,
      },
      {
        id: 'communications',
        label: 'Communications',
        icon: <Bell className="w-3.5 h-3.5" />,
      },
      {
        id: 'audit_governance',
        label: 'Audit & Governance',
        icon: <ShieldCheck className="w-3.5 h-3.5" />,
      },
      {
        id: 'reports_exports',
        label: 'Reports & Exports',
        icon: <FileSpreadsheet className="w-3.5 h-3.5" />,
      },
      {
        id: 'metric_catalog',
        label: 'Metric Catalog',
        icon: <BookOpen className="w-3.5 h-3.5" />,
      },
    ],
    [viewModel]
  );

  const handleResetFilters = () => {
    setFilters(DEFAULT_FILTERS);
  };

  const handleExportCsv = () => {
    if (!raw || !canExport) return;
    const csv = serializeLiveAnalyticsToCsv(raw);
    const stamp = new Date().toISOString().split('T')[0];
    const filename = `platform-analytics-${stamp}.csv`;
    triggerFileDownload(filename, csv, 'text/csv;charset=utf-8;');
    setExportNotice(`Exported live Zero-PII analytics summary to ${filename}.`);
  };

  const handleExportJson = () => {
    if (!raw || !canExport) return;
    const json = serializeLiveAnalyticsToJson(raw);
    const stamp = new Date().toISOString().split('T')[0];
    const filename = `platform-analytics-${stamp}.json`;
    triggerFileDownload(filename, json, 'application/json;charset=utf-8;');
    setExportNotice(`Exported live Zero-PII analytics JSON to ${filename}.`);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Analytics & Business Intelligence"
        description="Verified Zero-PII cross-tenant aggregates, registrations, subscriptions, module adoption, and operational counts from the live Platform API."
        badge={
          <Badge variant="success" size="sm" dot>
            Live API · Zero-PII
          </Badge>
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={refresh}
              disabled={isLoading || isRefreshing || isForbidden || Boolean(validationError)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-card border border-border text-foreground text-xs font-semibold rounded-lg hover:bg-muted transition-colors shadow-2xs disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoading || isRefreshing ? 'animate-spin' : ''}`}
              />
              {isRefreshing ? 'Refreshing…' : 'Refresh'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('reports_exports')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-muted text-foreground text-xs font-semibold rounded-lg hover:bg-muted/80 transition-colors shadow-2xs cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-primary" />
              Exports Hub
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('metric_catalog')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary text-primary-foreground text-xs font-semibold rounded-lg hover:bg-primary/90 transition-colors shadow-2xs cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Metric Catalog
            </button>
          </div>
        }
      />

      {/* Verified Query Controls Toolbar — supports ONLY backend-verified parameters */}
      <section
        aria-label="Analytics reporting period filters"
        className="p-4 bg-card border border-border rounded-xl space-y-3 shadow-2xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
              Reporting Period &amp; Aggregation Basis
            </h2>
          </div>
          {viewModel && (
            <span className="text-[11px] font-mono text-muted-foreground">
              {formatDate(viewModel.reportingPeriod.from)} →{' '}
              {formatDate(viewModel.reportingPeriod.to)} (
              {viewModel.reportingPeriod.granularity},{' '}
              {viewModel.reportingPeriod.timezone})
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-muted-foreground block">
              From Date (UTC)
            </span>
            <input
              type="date"
              aria-label="Analytics start date"
              value={filters.fromDate}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, fromDate: e.target.value }))
              }
              className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-muted-foreground block">
              To Date (UTC)
            </span>
            <input
              type="date"
              aria-label="Analytics end date"
              value={filters.toDate}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, toDate: e.target.value }))
              }
              className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-muted-foreground block">
              Granularity
            </span>
            <select
              aria-label="Analytics granularity"
              value={filters.granularity}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  granularity: e.target.value as PlatformAnalyticsGranularity,
                }))
              }
              className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            >
              {PLATFORM_ANALYTICS_GRANULARITIES.map((g) => (
                <option key={g} value={g}>
                  {g.charAt(0).toUpperCase() + g.slice(1)}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-muted-foreground block">
              Timezone
            </span>
            <select
              aria-label="Analytics timezone"
              value={filters.timezone}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, timezone: e.target.value }))
              }
              className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            >
              {PLATFORM_ANALYTICS_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </label>

          <div className="flex items-end">
            <button
              type="button"
              onClick={handleResetFilters}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-muted/40 hover:bg-muted text-foreground text-xs font-semibold transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset (180d Default)
            </button>
          </div>
        </div>

        <p className="text-[11px] text-muted-foreground">
          Date range filters apply server-side to period metrics (new organization registrations and <code>SUCCEEDED</code> payment collections, max 366 days). Snapshot totals reflect current platform state. Organization, plan, status, and currency server filters are not supported by <code>GET /api/platform/v1/analytics</code>.
        </p>
      </section>

      {/* Navigation Tabs */}
      <Tabs tabs={tabs} activeTab={activeTab} onChange={setActiveTab} />

      {/* Global status banners & loading / permission-denied / error states */}
      {isForbidden ? (
        <AlertBanner
          variant="error"
          title="Platform Analytics Access Restricted"
        >
          <div className="flex items-start gap-2 text-xs">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {error?.message ||
                'Viewing live platform analytics requires the platform.overview.read permission enforced by GET /api/platform/v1/analytics. No fixture data is shown.'}
            </span>
          </div>
        </AlertBanner>
      ) : isError ? (
        <AlertBanner
          variant="error"
          title={error?.title || 'Unable to Load Platform Analytics'}
          action={
            !validationError ? (
              <button
                type="button"
                onClick={refresh}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border text-foreground text-xs font-semibold hover:bg-muted transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            ) : undefined
          }
        >
          {error?.message ||
            'The live analytics endpoint could not be reached or returned an invalid payload. No fallback mock data is displayed.'}
        </AlertBanner>
      ) : isLoading && !viewModel ? (
        <div
          role="status"
          aria-live="polite"
          aria-label="Loading live platform analytics"
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
          <LoadingSkeleton className="h-56 w-full rounded-xl" />
          <LoadingSkeleton className="h-56 w-full rounded-xl" />
        </div>
      ) : activeTab === 'metric_catalog' ? (
        <div className="space-y-3">
          <div className="p-4 bg-card border border-border rounded-xl text-xs text-muted-foreground">
            Authoritative definitions for every live metric returned by{' '}
            <code>GET /api/platform/v1/analytics</code> (Zero-PII aggregate contract).
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {LIVE_PLATFORM_ANALYTICS_METRIC_DOCS.map((doc) => (
              <div
                key={doc.id}
                className="bg-card border border-border rounded-xl p-4 space-y-1.5 shadow-2xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-xs text-foreground">
                    {doc.name}
                  </span>
                  <Badge
                    variant={doc.scope === 'Period' ? 'info' : 'neutral'}
                    size="sm"
                  >
                    {doc.scope}
                  </Badge>
                </div>
                <p className="font-mono text-[11px] text-primary break-all">
                  {doc.sourceField}
                </p>
                <p className="text-xs text-muted-foreground">{doc.description}</p>
              </div>
            ))}
          </div>
        </div>
      ) : !viewModel ? null : (
        <div className="space-y-6">
          {/* Freshness strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-border/60 bg-muted/20 text-[11px] text-muted-foreground">
            <span>
              Zero-PII verified aggregates from <code>GET /api/platform/v1/analytics</code>. Generated {formatDate(viewModel.generatedAt, true)}.
            </span>
            {lastLoadedAt && (
              <span className="font-mono">
                Synced {formatDate(lastLoadedAt, true)}
                {isRefreshing ? ' • Refreshing…' : ''}
              </span>
            )}
          </div>

          {isEmpty && activeTab !== 'communications' && activeTab !== 'audit_governance' && activeTab !== 'reports_exports' && (
            <EmptyState
              icon={<BarChart3 className="w-8 h-8 text-muted-foreground" />}
              title="No Platform Analytics Data Yet"
              description="The live backend returned valid zero counts and empty series for this reporting period."
            />
          )}

          {activeTab === 'executive_overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                  title="Total Registered Organizations"
                  value={viewModel.institutions.totalRegistered}
                  subtitle={`${viewModel.institutions.active} active • ${viewModel.institutions.trial} trial • ${viewModel.institutions.suspended} suspended`}
                  icon={<Building2 className="w-5 h-5" />}
                />
                <StatCard
                  title="New Registrations (Period)"
                  value={viewModel.institutions.newRegistrationsInPeriod}
                  subtitle={`Window: ${formatDate(viewModel.reportingPeriod.from)} → ${formatDate(viewModel.reportingPeriod.to)}`}
                  icon={<BarChart3 className="w-5 h-5" />}
                />
                <StatCard
                  title="Open Support & Exceptions"
                  value={
                    viewModel.operations.openSupportTickets +
                    viewModel.operations.openExceptions
                  }
                  subtitle={`${viewModel.operations.openSupportTickets} tickets • ${viewModel.operations.openExceptions} exceptions`}
                  icon={<LifeBuoy className="w-5 h-5" />}
                />
                <StatCard
                  title="Incidents & Provisioning Failures"
                  value={
                    viewModel.operations.activeIncidents +
                    viewModel.operations.failedProvisioningJobs
                  }
                  subtitle={`${viewModel.operations.activeIncidents} active incidents • ${viewModel.operations.failedProvisioningJobs} failed jobs`}
                  icon={<AlertOctagon className="w-5 h-5" />}
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <AnalyticsAreaChart
                  title="New Organization Registrations (Period)"
                  description="Count of non-deleted organizations grouped by backend reporting bucket."
                  data={viewModel.registrationSeries}
                  unit="Organizations"
                  gradientId="liveRegAreaGrad"
                />
                <AnalyticsDonutChart
                  title="Organization Lifecycle Distribution"
                  description="Current snapshot counts grouped by backend lifecycle_status."
                  items={viewModel.lifecycleBreakdown}
                  centerLabel="Orgs"
                  centerValue={viewModel.institutions.totalRegistered}
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <AnalyticsBarChart
                  title="Subscriptions by Status"
                  description="Current snapshot of tenant subscription rows."
                  items={viewModel.subscriptionStatusBreakdown}
                  unit="Subscriptions"
                />

                <div className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="font-bold text-sm text-foreground flex items-center gap-2">
                        <Coins className="w-4 h-4 text-primary" aria-hidden="true" />
                        Collected Revenue by Currency (Period)
                      </h4>
                      <p className="text-xs text-muted-foreground">
                        Isolated per ISO-4217 currency (never summed across currencies).
                      </p>
                    </div>
                  </div>
                  {viewModel.revenueByCurrency.length === 0 ? (
                    <div className="h-36 flex items-center justify-center text-xs text-muted-foreground bg-muted/20 rounded-lg">
                      No SUCCEEDED payment collections in this reporting period.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {viewModel.revenueByCurrency.map((rev) => (
                        <div
                          key={rev.currency}
                          className="p-3 rounded-lg bg-muted/30 flex items-center justify-between gap-3 text-xs"
                        >
                          <div>
                            <p className="font-mono font-bold text-foreground">
                              {rev.currency}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {rev.paymentCount.toLocaleString('en-US')} SUCCEEDED payment(s)
                            </p>
                          </div>
                          <span className="font-mono font-bold text-sm text-emerald-700 dark:text-emerald-400">
                            {rev.collectedFormatted}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'tenant_growth' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <StatCard title="Total Registered" value={viewModel.institutions.totalRegistered} />
                <StatCard title="Active" value={viewModel.institutions.active} />
                <StatCard title="Trial" value={viewModel.institutions.trial} />
                <StatCard title="Suspended" value={viewModel.institutions.suspended} />
                <StatCard title="Cancelled / Archived" value={viewModel.institutions.cancelled} />
              </div>

              <AnalyticsAreaChart
                title="New Organization Registrations Over Time"
                description={`Period: ${formatDate(viewModel.reportingPeriod.from)} → ${formatDate(viewModel.reportingPeriod.to)} (${viewModel.reportingPeriod.granularity}, ${viewModel.reportingPeriod.timezone}).`}
                data={viewModel.registrationSeries}
                unit="Organizations"
                gradientId="liveGrowthAreaGrad"
              />

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <AnalyticsBarChart
                  title="Lifecycle Distribution (Counts & Share)"
                  items={viewModel.lifecycleBreakdown}
                  unit="Organizations"
                />
                <AnalyticsDonutChart
                  title="Lifecycle Share"
                  items={viewModel.lifecycleBreakdown}
                  centerLabel="Orgs"
                  centerValue={viewModel.institutions.totalRegistered}
                />
              </div>

              <UnavailableDomainCard
                title="Campus Distribution & Tenant Rosters Unavailable in Analytics API"
                description="Single-branch vs multi-campus ratios and tenant-level drill-down rosters are not returned by GET /api/platform/v1/analytics. Browse live organizations in the Organizations Directory."
                linkHref="/organizations"
                linkLabel="Open School Organizations"
              />
            </div>
          )}

          {activeTab === 'monetization' && (
            <div className="space-y-6">
              {viewModel.commercialCoverage && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <StatCard
                    title="Total Provisioned Sub. States"
                    value={viewModel.commercialCoverage.totalProvisioned}
                  />
                  <StatCard
                    title="With Commercial Profile"
                    value={viewModel.commercialCoverage.withCommercialProfile}
                  />
                  <StatCard
                    title="Baseline Provisioning Only"
                    value={viewModel.commercialCoverage.baselineProvisioningOnly}
                  />
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <AnalyticsDonutChart
                  title="Subscriptions by Status"
                  items={viewModel.subscriptionStatusBreakdown}
                  centerLabel="Subs"
                />
                <AnalyticsBarChart
                  title="Commercial Profiles by Plan"
                  items={viewModel.subscriptionPlanBreakdown}
                  unit="Profiles"
                />
              </div>

              {/* Currency-isolated revenue series */}
              <div className="space-y-4">
                <h3 className="text-sm font-bold text-foreground">
                  Collected Revenue Time Series (Period · Strictly Per Currency)
                </h3>
                {viewModel.revenueByCurrency.length === 0 ? (
                  <EmptyState
                    icon={<Coins className="w-8 h-8 text-muted-foreground" />}
                    title="No Settled Payments in Selected Period"
                    description="Zero SUCCEEDED payment collections were recorded inside this reporting window."
                  />
                ) : (
                  viewModel.revenueByCurrency.map((rev) => (
                    <div key={rev.currency} className="space-y-2">
                      <AnalyticsAreaChart
                        title={`${rev.currency} Collected Revenue`}
                        description={`Total in period: ${rev.collectedFormatted} across ${rev.paymentCount.toLocaleString('en-US')} SUCCEEDED payment(s).`}
                        data={rev.series}
                        unit={rev.currency}
                        color="#10b981"
                        gradientId={`liveRevGrad_${rev.currency}`}
                        valueFormatter={(minor) =>
                          formatMinorCurrency(minor, rev.currency)
                        }
                      />
                    </div>
                  ))
                )}
              </div>

              {/* Invoice summary snapshot */}
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-foreground">
                  Invoice Summary Snapshot (All-Time · Isolated Per Currency)
                </h3>
                {viewModel.invoiceGroups.length === 0 ? (
                  <div className="p-4 bg-card border border-border rounded-xl text-xs text-muted-foreground">
                    No invoice rows returned by the backend.
                  </div>
                ) : (
                  viewModel.invoiceGroups.map((group) => (
                    <div
                      key={group.currency}
                      className="bg-card border border-border rounded-xl overflow-hidden shadow-2xs"
                    >
                      <div className="px-4 py-2.5 border-b border-border bg-muted/30 flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-foreground">
                          {group.currency} Invoices
                        </span>
                        <span className="font-mono text-muted-foreground">
                          {group.totalCount.toLocaleString('en-US')} invoice(s)
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-muted/20 text-muted-foreground font-semibold">
                            <tr>
                              <th className="px-4 py-2">Status</th>
                              <th className="px-4 py-2 text-right">Count</th>
                              <th className="px-4 py-2 text-right">
                                Total ({group.currency})
                              </th>
                              <th className="px-4 py-2 text-right">
                                Outstanding Balance Due ({group.currency})
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/60">
                            {group.rows.map((row) => (
                              <tr key={`${group.currency}:${row.status}`}>
                                <td className="px-4 py-2 font-medium text-foreground">
                                  {row.label}
                                </td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums">
                                  {row.count.toLocaleString('en-US')}
                                </td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums">
                                  {row.totalFormatted}
                                </td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                                  {row.outstandingFormatted}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <UnavailableDomainCard
                title="ARPU, Churn, Trial Conversion & Payment Success Rates Unavailable"
                description="These metrics are not returned by GET /api/platform/v1/analytics and are intentionally omitted rather than estimated client-side. View projected MRR/ARR and refunds in Monetization Analytics."
                linkHref="/subscriptions/analytics"
                linkLabel="Open Monetization Analytics"
              />
            </div>
          )}

          {activeTab === 'module_adoption' && (
            <div className="space-y-6">
              <AnalyticsBarChart
                title="Active Tenant Module Enablement Counts"
                description="Exact counts of ACTIVE tenant subscriptions with each module enabled. Percentages are omitted because eligible-tenant denominators are not supplied by the backend."
                items={viewModel.moduleAdoptionItems}
                unit="Active Tenants"
                showPercentages={false}
              />
            </div>
          )}

          {activeTab === 'support_cs' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <StatCard
                  title="Open Support Tickets (Snapshot)"
                  value={viewModel.operations.openSupportTickets}
                  subtitle="Non-resolved, non-closed tickets across platform"
                  icon={<LifeBuoy className="w-5 h-5" />}
                />
              </div>
              <UnavailableDomainCard
                title="SLA Compliance, CSAT & Customer Success Analytics Unavailable"
                description="First-response times, SLA breach rates, CSAT scores, and CS tasks are not returned by GET /api/platform/v1/analytics. No mock figures are shown."
                linkHref="/support"
                linkLabel="Open Support Workspace"
              />
            </div>
          )}

          {activeTab === 'operations' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                  title="Open Support Tickets"
                  value={viewModel.operations.openSupportTickets}
                />
                <StatCard
                  title="Active Incidents"
                  value={viewModel.operations.activeIncidents}
                />
                <StatCard
                  title="Open Exceptions"
                  value={viewModel.operations.openExceptions}
                />
                <StatCard
                  title="Failed Provisioning Jobs"
                  value={viewModel.operations.failedProvisioningJobs}
                />
              </div>
              <UnavailableDomainCard
                title="Infrastructure Latency, Backups & Deployment History"
                description="Detailed component latency, worker heartbeats, backups, and alert histories are not returned by GET /api/platform/v1/analytics. Check live platform health in the Overview or System Health workspace."
                linkHref="/"
                linkLabel="Return to Platform Overview"
              />
            </div>
          )}

          {activeTab === 'communications' && (
            <UnavailableDomainCard
              title="Communications Analytics Unavailable in Live API Mode"
              description="GET /api/platform/v1/analytics does not currently expose notification dispatch volumes, carrier delivery rates, or template performance metrics. Mock communication fixtures are disabled in API mode."
              linkHref="/communications"
              linkLabel="Open Communications Workspace"
            />
          )}

          {activeTab === 'audit_governance' && (
            <UnavailableDomainCard
              title="Audit & Governance Analytics Unavailable in Live API Mode"
              description="GET /api/platform/v1/analytics does not currently expose audit event trends, security triage counts, or compliance control scores. Inspect immutable logs directly in Audit Logs & Compliance."
              linkHref="/audit-logs"
              linkLabel="Open Audit Logs & Compliance"
            />
          )}

          {activeTab === 'reports_exports' && (
            <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-2xs">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-primary" />
                  Live Zero-PII Analytics Export
                </h3>
                <p className="text-xs text-muted-foreground">
                  Download the currently loaded aggregate dataset from <code>GET /api/platform/v1/analytics</code>. CSV exports include formula-injection neutralization and never contain personal data or mock fixture rows.
                </p>
              </div>

              {exportNotice && (
                <AlertBanner variant="info" title="Export Complete">
                  {exportNotice}
                </AlertBanner>
              )}

              {!canExport ? (
                <AlertBanner
                  variant="warning"
                  title="Export Permission Required"
                >
                  Downloading analytics exports requires the <code>platform.overview.export</code> permission.
                </AlertBanner>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-primary text-primary-foreground text-xs font-semibold rounded-lg hover:bg-primary/90 transition-colors shadow-2xs"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Live CSV
                  </button>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-muted text-foreground text-xs font-semibold rounded-lg hover:bg-muted/80 transition-colors shadow-2xs"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Live JSON
                  </button>
                </div>
              )}

              <p className="text-[11px] text-muted-foreground">
                Saved presets and domain-specific mock report templates (support SLA, communications ledger, compliance trail) are disabled in live API mode until backed by server endpoints.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
