"use client";

/**
 * Phase 87W — Workstream B: Live Read-Only Billing & Monetization Analytics
 *
 * Strictly backed by:
 * - `GET /api/platform/v1/analytics` (`platform.overview.read`) — Period & snapshot metrics
 * - `GET /api/platform/v1/overview` (`platform.overview.read`) — Optional snapshot enrichment
 *
 * Guarantees:
 * - Zero cross-currency arithmetic.
 * - Zero fabricated trends, percentages, cancellations-over-time, or success rates.
 * - Explicitly separates Period metrics vs All-Time Snapshot metrics.
 * - Explicitly documents backend analytics gaps.
 * - Zero mutation controls.
 */

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  Calendar,
  Coins,
  CreditCard,
  FileText,
  Info,
  Layers,
  TrendingUp,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton, TableSkeleton } from "@/components/ui/LoadingSkeleton";
import { useBillingAnalytics } from "@/hooks/useBillingCatalogData";
import {
  BILLING_ANALYTICS_GRANULARITIES,
  type BillingAnalyticsGranularity,
} from "@/lib/api/billingContracts";
import {
  formatBillingDate,
  formatEnumLabel,
  toIsoBoundary,
} from "@/lib/billing/billingMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import { BillingCountStatCard } from "./BillingOperationsShared";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingSafeMetricCard,
  BillingStatusBadge,
} from "./BillingShared";

const TIMEZONE_OPTIONS = [
  "UTC",
  "Africa/Lagos",
  "Africa/Accra",
  "Africa/Nairobi",
  "Europe/London",
  "America/New_York",
  "Asia/Dubai",
] as const;

export function BillingAnalyticsLiveView() {
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [granularity, setGranularity] =
    useState<BillingAnalyticsGranularity>("month");
  const [timezone, setTimezone] = useState<string>("UTC");

  const validationError = useMemo(() => {
    if (fromDate && toDate) {
      const fromMs = Date.parse(`${fromDate}T00:00:00.000Z`);
      const toMs = Date.parse(`${toDate}T23:59:59.999Z`);
      if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
        return "Enter valid start and end dates.";
      }
      if (fromMs > toMs) {
        return "Start date must be earlier than or equal to end date.";
      }
      if (toMs - fromMs > 366 * 24 * 60 * 60 * 1000) {
        return "Analytics reporting window cannot exceed 366 days.";
      }
    }
    return null;
  }, [fromDate, toDate]);

  const query = useMemo(
    () => ({
      from: toIsoBoundary(fromDate, "start"),
      to: toIsoBoundary(toDate, "end"),
      granularity,
      timezone,
    }),
    [fromDate, toDate, granularity, timezone]
  );

  const state = useBillingAnalytics(query, validationError);
  const analytics = state.data?.analytics ?? null;
  const overview = state.data?.overview ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing & Monetization Analytics"
        description="Read-only period and snapshot billing analytics backed by GET /api/platform/v1/analytics with strict currency isolation."
        backUrl="/subscriptions"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API • Read-Only
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <BillingReadOnlyNotice
        lastUpdatedAt={state.lastUpdatedAt}
        isRefreshing={state.isRefreshing}
        onRefresh={state.permitted ? state.refresh : undefined}
        note="Zero fabricated trends, percentages, or cross-currency totals. Period metrics and all-time snapshots are clearly separated."
      />

      {!state.permitted || state.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Billing Analytics Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.analytics]}
          message="Viewing aggregate billing analytics requires the platform.overview.read permission enforced by GET /api/platform/v1/analytics."
        />
      ) : (
        <div className="space-y-6">
          {/* Date Range & Granularity Toolbar */}
          <section
            aria-label="Analytics reporting period filters"
            className="p-4 bg-card border border-border rounded-xl space-y-3 shadow-2xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                Reporting Period &amp; Aggregation Basis
              </h2>
              {analytics && (
                <span className="text-[11px] font-mono text-muted-foreground">
                  Active window: {formatBillingDate(analytics.reportingPeriod.from)}{" "}
                  → {formatBillingDate(analytics.reportingPeriod.to)} (
                  {analytics.reportingPeriod.granularity},{" "}
                  {analytics.reportingPeriod.timezone})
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
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  To Date (UTC)
                </span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Granularity
                </span>
                <select
                  aria-label="Analytics time granularity"
                  value={granularity}
                  onChange={(e) =>
                    setGranularity(e.target.value as BillingAnalyticsGranularity)
                  }
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                >
                  {BILLING_ANALYTICS_GRANULARITIES.map((g) => (
                    <option key={g} value={g}>
                      {formatEnumLabel(g)}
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
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                >
                  {TIMEZONE_OPTIONS.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => {
                    setFromDate("");
                    setToDate("");
                    setGranularity("month");
                    setTimezone("UTC");
                  }}
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-muted/40 hover:bg-muted text-foreground text-xs font-semibold transition-colors"
                >
                  Reset to Default (180d)
                </button>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Date filters apply strictly to <strong>Period</strong> metrics (new organization registrations and <code>SUCCEEDED</code> payment collections by <code>createdAt</code>). Snapshot metrics below are point-in-time totals unaffected by date filters.
            </p>
          </section>

          {state.status === "loading" || state.status === "idle" ? (
            <div
              className="space-y-4"
              role="status"
              aria-live="polite"
              aria-label="Loading billing analytics"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <CardSkeleton />
                <CardSkeleton />
                <CardSkeleton />
                <CardSkeleton />
              </div>
              <TableSkeleton rows={5} cols={4} />
            </div>
          ) : state.status === "error" || !analytics ? (
            <BillingErrorState
              error={state.error}
              fallbackTitle="Unable to Load Billing Analytics"
              onRetry={validationError ? undefined : state.refresh}
            />
          ) : (
            <div className="space-y-6">
              {/* Section 1: Subscription Snapshot Counts & Commercial Coverage */}
              <section
                aria-label="Subscription snapshot counts"
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-primary" aria-hidden="true" />
                    Subscription Counts by Status
                  </h2>
                  <Badge variant="neutral" size="sm">
                    Snapshot • As of {formatBillingDate(analytics.generatedAt, true)}
                  </Badge>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {analytics.subscriptionsByStatus.length === 0 ? (
                    <div className="col-span-full p-4 bg-card border border-border rounded-xl text-xs text-muted-foreground">
                      No tenant subscription state rows returned.
                    </div>
                  ) : (
                    analytics.subscriptionsByStatus.map((entry) => (
                      <div
                        key={entry.status}
                        className="bg-card border border-border rounded-xl p-3.5 space-y-1.5 shadow-2xs"
                      >
                        <BillingStatusBadge display={entry.display} size="sm" />
                        <div className="text-xl font-bold font-mono tabular-nums text-foreground">
                          {entry.count.toLocaleString("en-US")}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <BillingCountStatCard
                    label="Total Provisioned Sub. States"
                    value={analytics.commercialCoverage.totalProvisioned}
                    subtitle="Snapshot: rows in tenant_subscriptions"
                  />
                  <BillingCountStatCard
                    label="With Commercial Profile"
                    value={analytics.commercialCoverage.withCommercialProfile}
                    subtitle="Has billing profile & pricing"
                    tone="success"
                  />
                  <BillingCountStatCard
                    label="Baseline Provisioning Only"
                    value={analytics.commercialCoverage.baselineProvisioningOnly}
                    subtitle="No commercial billing profile yet"
                    tone={
                      analytics.commercialCoverage.baselineProvisioningOnly > 0
                        ? "warning"
                        : "default"
                    }
                  />
                </div>
              </section>

              {/* Section 2: Period-Scoped Collected Payments by Currency */}
              <section
                aria-label="Period revenue collections by currency"
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
                    <Coins className="w-4 h-4 text-primary" aria-hidden="true" />
                    Collected Payments by Currency (Period)
                  </h2>
                  <Badge variant="info" size="sm">
                    Period • {formatBillingDate(analytics.reportingPeriod.from)} →{" "}
                    {formatBillingDate(analytics.reportingPeriod.to)}
                  </Badge>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Aggregates payments with status <code>SUCCEEDED</code> filtered by payment <code>createdAt</code> in the selected period. Excludes refunded/partially-refunded status rows and is not net of refunds. Isolated strictly per ISO-4217 currency.
                </p>

                {analytics.revenueByCurrency.length === 0 ? (
                  <EmptyState
                    icon={<BarChart3 className="w-8 h-8 text-muted-foreground" />}
                    title="No Settled Payments in Selected Period"
                    description="Zero SUCCEEDED payment collections were recorded inside this date range."
                  />
                ) : (
                  <div className="space-y-4">
                    {analytics.revenueByCurrency.map((panel) => (
                      <div
                        key={panel.currency}
                        className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded font-mono font-bold text-xs bg-muted border border-border text-foreground">
                              {panel.currency}
                            </span>
                            <span className="text-sm font-bold text-foreground">
                              Collected:{" "}
                              <BillingCurrencyAmount
                                amount={panel.totalCollected}
                                tone="success"
                              />
                            </span>
                          </div>
                          <span className="text-[11px] font-mono text-muted-foreground">
                            {panel.paymentCount.toLocaleString("en-US")} SUCCEEDED payment(s)
                          </span>
                        </div>

                        {panel.series.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            No time-bucketed payment entries in this range.
                          </p>
                        ) : (
                          <div
                            className="space-y-2"
                            role="list"
                            aria-label={`${panel.currency} collected payments trend`}
                          >
                            {panel.series.map((pt) => (
                              <div
                                key={`${panel.currency}:${pt.bucket}`}
                                role="listitem"
                                className="grid grid-cols-1 sm:grid-cols-12 items-center gap-1.5 sm:gap-3 text-xs"
                              >
                                <span className="sm:col-span-3 font-mono text-muted-foreground">
                                  {pt.bucket}
                                </span>
                                <div className="sm:col-span-5 h-2.5 rounded-full bg-muted overflow-hidden">
                                  <div
                                    className="h-full rounded-full bg-emerald-500 transition-all"
                                    style={{ width: `${pt.widthPercent}%` }}
                                    aria-hidden="true"
                                  />
                                </div>
                                <span className="sm:col-span-4 sm:text-right font-mono tabular-nums text-foreground">
                                  {pt.collected.formatted}{" "}
                                  <span className="text-muted-foreground text-[10px]">
                                    ({pt.paymentCount})
                                  </span>
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Section 3: Snapshot Invoice Status Distribution & Balances by Currency */}
              <section
                aria-label="Invoice status distribution snapshot"
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
                    <FileText className="w-4 h-4 text-primary" aria-hidden="true" />
                    Invoice Status Distribution &amp; Balances
                  </h2>
                  <Badge variant="neutral" size="sm">
                    All-Time Snapshot (Not Date-Filtered)
                  </Badge>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Snapshot across all invoices (unaffected by period filter). Backend analytics computes <code>outstandingMinor = totalMinor - amountPaidMinor</code> without subtracting credit notes; see the Overview snapshot below for ledger <code>balanceDueMinor</code> totals.
                </p>

                {analytics.invoiceSummaryByCurrency.length === 0 ? (
                  <EmptyState
                    icon={<FileText className="w-8 h-8 text-muted-foreground" />}
                    title="No Invoices Recorded"
                    description="Zero invoice rows exist in the platform ledger."
                  />
                ) : (
                  <div className="space-y-4">
                    {analytics.invoiceSummaryByCurrency.map((group) => (
                      <div
                        key={group.currency}
                        className="bg-card border border-border rounded-xl overflow-hidden shadow-2xs"
                      >
                        <div className="px-4 py-3 border-b border-border bg-muted/30 flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-xs text-foreground">
                            {group.currency} Invoices
                          </span>
                          <span className="text-[11px] font-mono text-muted-foreground">
                            {group.totalCount.toLocaleString("en-US")} invoice(s) total
                          </span>
                        </div>
                        <div
                          tabIndex={0}
                          role="region"
                          aria-label={`${group.currency} invoice status breakdown`}
                          className="overflow-x-auto"
                        >
                          <table className="w-full text-xs border-collapse">
                            <thead>
                              <tr className="border-b border-border bg-muted/20 text-left text-muted-foreground">
                                <th scope="col" className="px-4 py-2 font-semibold">
                                  Status
                                </th>
                                <th scope="col" className="px-4 py-2 font-semibold text-right">
                                  Count
                                </th>
                                <th scope="col" className="px-4 py-2 font-semibold text-right">
                                  Total Amount ({group.currency})
                                </th>
                                <th scope="col" className="px-4 py-2 font-semibold text-right">
                                  Total − Paid ({group.currency})
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                              {group.rows.map((row) => (
                                <tr key={`${group.currency}:${row.status}`}>
                                  <td className="px-4 py-2 font-medium text-foreground">
                                    {formatEnumLabel(row.status)}
                                  </td>
                                  <td className="px-4 py-2 text-right font-mono tabular-nums">
                                    {row.count.toLocaleString("en-US")}
                                  </td>
                                  <td className="px-4 py-2 text-right">
                                    <BillingCurrencyAmount amount={row.total} />
                                  </td>
                                  <td className="px-4 py-2 text-right">
                                    <BillingCurrencyAmount
                                      amount={row.outstanding}
                                      tone="warning"
                                    />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Section 4: Complementary Snapshot (Refunds, Net Cash, Projected MRR/ARR) */}
              {overview && overview.currencyCards.length > 0 && (
                <section
                  aria-label="Overview financial snapshot refunds and projections"
                  className="space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-primary" aria-hidden="true" />
                      Refunds, Net Cash &amp; Projected Recurring Revenue (Overview Snapshot)
                    </h2>
                    <Badge variant="purple" size="sm">
                      Snapshot • Projected ≠ Cash
                    </Badge>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {overview.currencyCards.map((card) => (
                      <div
                        key={card.currency}
                        className="bg-card border border-border rounded-xl p-4 space-y-3 shadow-2xs"
                      >
                        <div className="flex items-center justify-between border-b border-border pb-2">
                          <span className="font-mono font-bold text-xs text-foreground">
                            {card.currency} Snapshot
                          </span>
                          <span className="text-[11px] font-mono text-muted-foreground">
                            As of {formatBillingDate(overview.asOf, true)}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <BillingSafeMetricCard
                            label="Net Collected Cash"
                            amount={card.collectedCash.netCollected}
                            tone="success"
                            subtitle="Gross settled minus refunds"
                          />
                          <BillingSafeMetricCard
                            label="Completed Refunds"
                            amount={card.collectedCash.totalRefunded}
                            subtitle={`Pending: ${card.collectedCash.pendingRefunds.formatted}`}
                          />
                          <BillingSafeMetricCard
                            label="Projected MRR"
                            amount={card.projectedRecurring.mrr}
                            subtitle="Projected — not collected cash"
                          />
                          <BillingSafeMetricCard
                            label="Projected ARR"
                            amount={card.projectedRecurring.arr}
                            subtitle="Projected (MRR × 12) — not cash"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {state.data?.overviewError && (
                <AlertBanner
                  variant="warning"
                  title="Refunds & Projected MRR Snapshot Unavailable"
                >
                  <p className="text-xs">
                    {state.data.overviewError.message} Core analytics from{" "}
                    <code>GET /api/platform/v1/analytics</code> remain displayed above.
                  </p>
                </AlertBanner>
              )}

              {/* Section 5: Plan Distribution & Organization Registrations Trend */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <section
                  aria-label="Subscription distribution by plan snapshot"
                  className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs"
                >
                  <div className="flex items-center justify-between border-b border-border pb-2.5">
                    <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
                      <Layers className="w-4 h-4 text-primary" aria-hidden="true" />
                      Commercial Profiles by Plan (Snapshot)
                    </h2>
                    <Link
                      href="/subscriptions/plans"
                      className="text-xs text-primary hover:underline font-semibold"
                    >
                      View Plans →
                    </Link>
                  </div>
                  {analytics.subscriptionsByPlan.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No plans returned.
                    </p>
                  ) : (
                    <div className="space-y-2.5 text-xs">
                      {analytics.subscriptionsByPlan.map((entry) => (
                        <div
                          key={entry.planId}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-muted/30"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-foreground block truncate">
                              {entry.planName}
                            </span>
                            <span className="text-[10px] font-mono text-muted-foreground">
                              {entry.planId} ({entry.planCode})
                            </span>
                          </div>
                          <span className="font-mono font-bold text-foreground tabular-nums">
                            {entry.count.toLocaleString("en-US")}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section
                  aria-label="New organization registrations over period"
                  className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs"
                >
                  <div className="flex items-center justify-between border-b border-border pb-2.5">
                    <h2 className="text-sm font-bold text-foreground">
                      New Organizations in Period
                    </h2>
                    <span className="font-mono font-bold text-xs text-foreground">
                      {analytics.institutions.newRegistrationsInPeriod.toLocaleString(
                        "en-US"
                      )}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Tracks organization registrations (<code>organizations.createdAt</code>), not paid subscription activations.
                  </p>
                  {analytics.registrationSeries.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No organization registrations recorded in this period.
                    </p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {analytics.registrationSeries.map((pt) => (
                        <div
                          key={pt.bucket}
                          className="grid grid-cols-12 items-center gap-2"
                        >
                          <span className="col-span-4 font-mono text-muted-foreground">
                            {pt.bucket}
                          </span>
                          <div className="col-span-6 h-2 rounded-full bg-muted overflow-hidden">
                            <div
                              className="h-full rounded-full bg-primary"
                              style={{ width: `${pt.widthPercent}%` }}
                              aria-hidden="true"
                            />
                          </div>
                          <span className="col-span-2 text-right font-mono font-semibold tabular-nums">
                            {pt.registrations}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Explicit Unavailable Backend Metrics Disclosure */}
              <AlertBanner
                variant="info"
                title="Analytics Metrics Not Currently Exposed by Backend"
              >
                <div className="flex items-start gap-2 text-xs">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <p>
                      The backend analytics endpoint (
                      <code>GET /api/platform/v1/analytics</code>) does not currently supply:
                    </p>
                    <ul className="list-disc list-inside space-y-0.5 text-muted-foreground">
                      <li>Subscription cancellations over time or subscription growth rates</li>
                      <li>Failed payment trend series (only point-in-time count in overview)</li>
                      <li>Payment success rates (no valid period numerator/denominator supplied)</li>
                      <li>Dunning recovery counts</li>
                      <li>
                        Payment provider breakdowns in period analytics (see{" "}
                        <Link
                          href="/subscriptions/reconciliation"
                          className="text-primary hover:underline font-medium"
                        >
                          Payment Reconciliation
                        </Link>{" "}
                        for point-in-time provider breakdown)
                      </li>
                    </ul>
                  </div>
                </div>
              </AlertBanner>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
