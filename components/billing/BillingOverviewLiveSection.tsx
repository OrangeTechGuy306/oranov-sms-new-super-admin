"use client";

import React from "react";
import {
  AlertTriangle,
  BarChart3,
  Coins,
  CreditCard,
  TrendingUp,
} from "lucide-react";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/LoadingSkeleton";
import type { BillingAsyncStatus } from "@/hooks/useBillingData";
import {
  formatBillingDate,
  type BillingOverviewCurrencyCardModel,
  type BillingOverviewViewModel,
  type SanitizedBillingError,
} from "@/lib/billing/billingMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingSafeMetricCard,
} from "./BillingShared";

export interface BillingOverviewLiveSectionProps {
  status: BillingAsyncStatus;
  data: BillingOverviewViewModel | null;
  error: SanitizedBillingError | null;
  lastUpdatedAt: string | null;
  onRetry: () => void;
}

function CurrencyOverviewPanel({
  card,
}: {
  card: BillingOverviewCurrencyCardModel;
}) {
  const { currency, collectedCash, projectedRecurring, counts, cashChartBars } =
    card;

  return (
    <section
      aria-label={`Financial overview for ${currency}`}
      className="bg-card border border-border rounded-xl p-5 space-y-5 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Coins className="w-4 h-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-bold text-foreground">
            {currency} Financial Summary
          </h3>
          <Badge variant="info" size="sm">
            {currency} Only
          </Badge>
        </div>
        <span className="text-[11px] text-muted-foreground font-mono">
          {counts.paymentsSucceeded} settled payment(s) •{" "}
          {counts.paymentsPending} pending • {counts.paymentsFailed} failed •{" "}
          {counts.activeSubscriptions} recurring sub(s)
        </span>
      </div>

      {/* Actual Cash & Invoice Ledger Metrics */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Actual Cash &amp; Ledger Totals ({currency})
          </h4>
          <span className="text-[11px] text-muted-foreground">
            Collected cash and invoiced balances (isolated to {currency})
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <BillingSafeMetricCard
            label="Gross Settled Collections"
            amount={collectedCash.grossSettled}
            tone="success"
            subtitle={`${counts.paymentsSucceeded} settled payment(s)`}
          />
          <BillingSafeMetricCard
            label="Net Collections"
            amount={collectedCash.netCollected}
            tone="success"
            subtitle="Gross settled minus completed refunds"
          />
          <BillingSafeMetricCard
            label="Pending Payments"
            amount={collectedCash.pendingPayments}
            tone="warning"
            subtitle={`${counts.paymentsPending} awaiting confirmation`}
          />
          <BillingSafeMetricCard
            label="Total Invoiced"
            amount={collectedCash.totalInvoiced}
            subtitle={`Paid invoice amount: ${collectedCash.invoicePaid.formatted}`}
          />
          <BillingSafeMetricCard
            label="Paid Invoice Amount"
            amount={collectedCash.invoicePaid}
            tone="success"
            subtitle={`${counts.invoicesPaid} paid invoice(s)`}
          />
          <BillingSafeMetricCard
            label="Outstanding Balance"
            amount={collectedCash.outstandingBalance}
            tone="warning"
            subtitle={`${counts.invoicesOpen} open • ${counts.invoicesPastDue} past due`}
          />
          <BillingSafeMetricCard
            label="Overdue Balance"
            amount={collectedCash.overdueBalance}
            tone="error"
            subtitle={`${counts.invoicesPastDue} overdue invoice(s)`}
          />
          <BillingSafeMetricCard
            label="Completed Refunds"
            amount={collectedCash.totalRefunded}
            subtitle={`${counts.refundsCompleted} completed • Pending: ${collectedCash.pendingRefunds.formatted}`}
          />
          <BillingSafeMetricCard
            label="Credit Notes Total"
            amount={collectedCash.totalCreditNotes}
            subtitle={`Remaining unapplied: ${collectedCash.remainingCreditNotes.formatted}`}
          />
        </div>
      </div>

      {/* Projected Recurring Revenue (Explicitly Separated from Cash) */}
      <div className="space-y-2.5 pt-2 border-t border-border/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp
              className="w-4 h-4 text-primary"
              aria-hidden="true"
            />
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Projected Recurring Revenue ({currency})
            </h4>
          </div>
          <Badge variant="purple" size="sm">
            Projected — Not Collected Cash
          </Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <BillingSafeMetricCard
            label="Projected Monthly Recurring (MRR)"
            amount={projectedRecurring.mrr}
            subtitle={`Based on ${counts.activeSubscriptions} recurring subscription(s) in ${currency}`}
          />
          <BillingSafeMetricCard
            label="Projected Annual Recurring (ARR)"
            amount={projectedRecurring.arr}
            subtitle="Annualized projection (MRR × 12) — not settled cash"
          />
        </div>
      </div>

      {/* Single-Currency Grouped Visual Comparison (Never Mixes Currencies) */}
      <div className="space-y-3 pt-2 border-t border-border/70">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            {currency} Ledger Comparison
          </h4>
        </div>

        <div
          className="space-y-2"
          role="list"
          aria-label={`${currency} financial metric comparison bars`}
        >
          {cashChartBars.map((bar) => (
            <div
              key={bar.id}
              role="listitem"
              className="grid grid-cols-1 sm:grid-cols-12 items-center gap-1.5 sm:gap-3 text-xs"
            >
              <span className="sm:col-span-4 text-muted-foreground truncate">
                {bar.label}
              </span>
              <div className="sm:col-span-5 h-2.5 rounded-full bg-muted overflow-hidden">
                <div
                  className={`h-full rounded-full ${bar.toneClass} transition-all`}
                  style={{ width: `${bar.widthPercent}%` }}
                  aria-hidden="true"
                />
              </div>
              <span className="sm:col-span-3 sm:text-right font-mono tabular-nums font-semibold text-foreground">
                {bar.formatted}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function BillingOverviewLiveSection({
  status,
  data,
  error,
  lastUpdatedAt,
  onRetry,
}: BillingOverviewLiveSectionProps) {
  if (status === "forbidden") {
    return (
      <BillingAccessRestricted
        title="Billing Overview Restricted"
        requiredPermissions={[BILLING_READ_PERMISSIONS.overview]}
        message="Your account cannot load aggregate multi-currency billing overview metrics from GET /api/platform/v1/overview. Other permitted billing sections remain accessible."
      />
    );
  }

  if (status === "loading" || status === "idle") {
    return (
      <div
        className="space-y-4"
        role="status"
        aria-live="polite"
        aria-label="Loading billing overview"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
        <CardSkeleton />
      </div>
    );
  }

  if (status === "error" || !data) {
    return (
      <BillingErrorState
        error={error}
        fallbackTitle="Unable to Load Billing Overview"
        onRetry={onRetry}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Cross-currency count summary (counts only — never Monetary totals!) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-card border border-border rounded-xl p-4 space-y-1 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Currencies Active
          </p>
          <p className="text-xl font-bold text-foreground font-mono">
            {data.currencies.length}
          </p>
          <p className="text-[11px] text-muted-foreground truncate">
            {data.currencies.length > 0
              ? data.currencies.join(", ")
              : "No currency records"}
          </p>
        </div>

        <div className="bg-card border border-border rounded-xl p-4 space-y-1 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Invoice Counts
          </p>
          <p className="text-xl font-bold text-foreground font-mono">
            {data.invoicesBreakdown.paidCount +
              data.invoicesBreakdown.openCount +
              data.invoicesBreakdown.pastDueCount +
              data.invoicesBreakdown.voidCount}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {data.invoicesBreakdown.paidCount} paid •{" "}
            {data.invoicesBreakdown.openCount} open •{" "}
            {data.invoicesBreakdown.pastDueCount} past due •{" "}
            {data.invoicesBreakdown.voidCount} void
          </p>
        </div>

        <div className="bg-card border border-border rounded-xl p-4 space-y-1 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Failed Payments (Count)
          </p>
          <p className="text-xl font-bold text-foreground font-mono">
            {data.failedPaymentsCount}
          </p>
          <p className="text-[11px] text-muted-foreground">
            Definitive failed payment records
          </p>
        </div>

        <div className="bg-card border border-border rounded-xl p-4 space-y-1 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Active Add-Ons (Count)
          </p>
          <p className="text-xl font-bold text-foreground font-mono">
            {data.activeAddonsCount}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {data.tenants.active} active • {data.tenants.trial} trial tenant(s)
          </p>
        </div>
      </div>

      {/* Multi-currency separation disclosure */}
      {data.currencyMode === "multi_currency" && (
        <AlertBanner
          variant="info"
          title="Multi-Currency Isolation Active"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="w-4 h-4 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>
              Financial totals span multiple currencies (
              <strong>{data.currencies.join(", ")}</strong>). Cross-currency
              combined totals are intentionally omitted (backend returns{" "}
              <code className="font-mono text-[11px]">null</code> for legacy
              scalar totals) to prevent invalid arithmetic. Each currency is
              shown separately below.
            </span>
          </div>
        </AlertBanner>
      )}

      {/* Per-currency authoritative panels or explicit empty state */}
      {data.currencyMode === "empty" ? (
        <EmptyState
          icon={<CreditCard className="w-10 h-10 text-muted-foreground" />}
          title="No Currency Financial Records Yet"
          description="The billing overview API returned zero currency buckets. No mock totals or fallback currencies are displayed."
        />
      ) : (
        <div className="space-y-4">
          {data.currencyCards.map((card) => (
            <CurrencyOverviewPanel key={card.currency} card={card} />
          ))}
        </div>
      )}

      {/* Snapshot footer with authoritative backend disclaimer & timestamps */}
      <div className="px-3.5 py-2.5 rounded-xl border border-border/70 bg-muted/20 text-[11px] text-muted-foreground space-y-1">
        <p>{data.disclaimer}</p>
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
          <span>Metrics as of {formatBillingDate(data.asOf, true)}</span>
          {lastUpdatedAt && (
            <span>Last fetched {formatBillingDate(lastUpdatedAt, true)}</span>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Re-export small helper used inside tests for currency rendering verification.
 */
export { BillingCurrencyAmount };
