"use client";

import React, { useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton, TableSkeleton } from "@/components/ui/LoadingSkeleton";
import { useBillingReconciliation } from "@/hooks/useBillingData";
import {
  BILLING_PAYMENT_PROVIDERS,
  type BillingPaymentProvider,
} from "@/lib/api/billingContracts";
import {
  formatBillingDate,
  formatEnumLabel,
  shortBillingId,
  validateBillingCurrencyInput,
} from "@/lib/billing/billingMapper";
import type {
  ReconciliationCurrencyViewModel,
  ReconciliationProviderRowViewModel,
  WebhookEventRowViewModel,
} from "@/lib/billing/billingOperationsMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import {
  BillingCountStatCard,
  BillingReconciliationDisclaimer,
} from "./BillingOperationsShared";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
} from "./BillingShared";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export function BillingReconciliationCurrencyCard({
  bucket,
}: {
  bucket: ReconciliationCurrencyViewModel;
}) {
  return (
    <section
      aria-label={`${bucket.currency} reconciliation summary`}
      className="p-5 rounded-xl border border-border bg-card space-y-4 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/60">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-md font-mono font-bold text-xs bg-muted text-foreground border border-border">
            {bucket.currency}
          </span>
          <span className="text-xs font-semibold text-muted-foreground">
            Isolated Currency Reconciliation (Internal DB)
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {bucket.hasDiscrepancy ? (
            <Badge variant="error" size="sm">
              Discrepancy Detected
            </Badge>
          ) : (
            <Badge variant="success" size="sm">
              Ledger Balanced
            </Badge>
          )}
          {bucket.hasRefundDiscrepancy && (
            <Badge variant="warning" size="sm">
              Refund Discrepancy
            </Badge>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-lg bg-muted/25 border border-border/60 space-y-0.5">
          <span className="text-[10px] font-semibold uppercase text-muted-foreground block">
            Settled (Internal DB)
          </span>
          <BillingCurrencyAmount
            amount={bucket.settledPaymentsTotal}
            className="text-sm font-bold"
            tone="success"
          />
        </div>
        <div className="p-3 rounded-lg bg-muted/25 border border-border/60 space-y-0.5">
          <span className="text-[10px] font-semibold uppercase text-muted-foreground block">
            Matched (Internal DB)
          </span>
          <BillingCurrencyAmount
            amount={bucket.matchedPaymentsTotal}
            className="text-sm font-bold"
          />
        </div>
        <div className="p-3 rounded-lg bg-muted/25 border border-border/60 space-y-0.5">
          <span className="text-[10px] font-semibold uppercase text-muted-foreground block">
            Unmatched Payments
          </span>
          <BillingCurrencyAmount
            amount={bucket.unmatchedPaymentsTotal}
            className="text-sm font-bold"
            tone="warning"
          />
        </div>
        <div className="p-3 rounded-lg bg-muted/25 border border-border/60 space-y-0.5">
          <span className="text-[10px] font-semibold uppercase text-muted-foreground block">
            Failed Payments
          </span>
          <BillingCurrencyAmount
            amount={bucket.failedPaymentsTotal}
            className="text-sm font-bold"
            tone="error"
          />
        </div>
        <div className="p-3 rounded-lg bg-muted/25 border border-border/60 space-y-0.5">
          <span className="text-[10px] font-semibold uppercase text-muted-foreground block">
            Invoice Paid Sum
          </span>
          <BillingCurrencyAmount
            amount={bucket.invoicePaidSum}
            className="text-sm font-semibold"
          />
        </div>
        <div className="p-3 rounded-lg bg-muted/25 border border-border/60 space-y-0.5">
          <span className="text-[10px] font-semibold uppercase text-muted-foreground block">
            Outstanding Invoices
          </span>
          <BillingCurrencyAmount
            amount={bucket.outstandingInvoiceTotal}
            className="text-sm font-semibold"
          />
        </div>
        <div className="p-3 rounded-lg bg-muted/25 border border-border/60 space-y-0.5">
          <span className="text-[10px] font-semibold uppercase text-muted-foreground block">
            Completed Refunds
          </span>
          <BillingCurrencyAmount
            amount={bucket.completedRefunds}
            className="text-sm font-semibold"
          />
          <span className="text-[10px] text-muted-foreground block">
            Invoice refunded:{" "}
            <BillingCurrencyAmount amount={bucket.invoiceRefundedSum} />
          </span>
        </div>
        <div className="p-3 rounded-lg bg-muted/25 border border-border/60 space-y-0.5">
          <span className="text-[10px] font-semibold uppercase text-muted-foreground block">
            Pending Refunds (Unsettled)
          </span>
          <BillingCurrencyAmount
            amount={bucket.pendingRefunds}
            className="text-sm font-semibold"
            tone="warning"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-2 border-t border-border/60">
        <div className="p-3 rounded-lg bg-emerald-500/5 border border-emerald-500/20 space-y-0.5">
          <span className="text-[10px] font-semibold uppercase text-muted-foreground block">
            Net Cash (Settled − Completed Refunds)
          </span>
          <BillingCurrencyAmount
            amount={bucket.netCollectedCash}
            className="text-sm font-bold"
            tone="success"
          />
        </div>
        <div
          className={`p-3 rounded-lg border space-y-0.5 ${
            bucket.hasDiscrepancy
              ? "bg-rose-500/5 border-rose-500/25"
              : "bg-muted/20 border-border/60"
          }`}
        >
          <span className="text-[10px] font-semibold uppercase text-muted-foreground block">
            Payment vs Invoice Discrepancy
          </span>
          <BillingCurrencyAmount
            amount={bucket.discrepancy}
            className="text-sm font-bold"
            tone={bucket.hasDiscrepancy ? "error" : "default"}
          />
        </div>
        <div
          className={`p-3 rounded-lg border space-y-0.5 ${
            bucket.hasRefundDiscrepancy
              ? "bg-amber-500/5 border-amber-500/25"
              : "bg-muted/20 border-border/60"
          }`}
        >
          <span className="text-[10px] font-semibold uppercase text-muted-foreground block">
            Refund Ledger Discrepancy
          </span>
          <BillingCurrencyAmount
            amount={bucket.refundDiscrepancy}
            className="text-sm font-bold"
            tone={bucket.hasRefundDiscrepancy ? "warning" : "default"}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-muted-foreground pt-1">
        <span>Matched: {bucket.counts.matchedPayments}</span>
        <span>Unmatched: {bucket.counts.unmatchedPayments}</span>
        <span>Pending: {bucket.counts.pendingPayments}</span>
        <span>Failed: {bucket.counts.failedPayments}</span>
        <span>Initiating: {bucket.counts.initiatingPayments}</span>
        <span>Outcome Unknown: {bucket.counts.outcomeUnknownPayments}</span>
        <span>Stale Pending: {bucket.counts.stalePendingPayments}</span>
        <span>Open Exceptions: {bucket.counts.openPaymentExceptions}</span>
      </div>
    </section>
  );
}

export function BillingReconciliationLiveView() {
  const [currencyInput, setCurrencyInput] = useState("");
  const [providerFilter, setProviderFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);

  const currencyError = useMemo(
    () => validateBillingCurrencyInput(currencyInput),
    [currencyInput]
  );

  const query = useMemo(
    () => ({
      page,
      limit,
      currency: currencyInput.trim().toUpperCase() || undefined,
      provider:
        providerFilter !== "all"
          ? (providerFilter as BillingPaymentProvider)
          : undefined,
    }),
    [page, limit, currencyInput, providerFilter]
  );

  const recon = useBillingReconciliation(query, currencyError);

  const hasFilters = currencyInput.trim() !== "" || providerFilter !== "all";

  const resetFilters = () => {
    setCurrencyInput("");
    setProviderFilter("all");
    setPage(1);
  };

  const providerColumns: Column<ReconciliationProviderRowViewModel>[] = [
    {
      key: "pair",
      header: "Currency / Provider",
      render: (row) => (
        <div className="flex items-center gap-2">
          <span className="px-1.5 py-0.5 rounded font-mono font-bold text-[10px] bg-muted border border-border">
            {row.currency}
          </span>
          <span className="text-xs font-semibold text-foreground">
            {formatEnumLabel(row.provider)}
          </span>
        </div>
      ),
    },
    {
      key: "settled",
      header: "Settled (DB)",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.settledPaymentsTotal}
          className="text-xs font-semibold"
          tone="success"
        />
      ),
    },
    {
      key: "matched",
      header: "Matched (DB)",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.matchedPaymentsTotal}
          className="text-xs"
        />
      ),
    },
    {
      key: "unmatched",
      header: "Unmatched",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.unmatchedPaymentsTotal}
          className="text-xs"
          tone="warning"
        />
      ),
    },
    {
      key: "failed",
      header: "Failed",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.failedPaymentsTotal}
          className="text-xs"
          tone="error"
        />
      ),
    },
    {
      key: "refunds",
      header: "Refunds (Done / Pend)",
      render: (row) => (
        <div className="text-[11px] space-y-0.5">
          <div>
            Done: <BillingCurrencyAmount amount={row.completedRefunds} />
          </div>
          <div className="text-muted-foreground">
            Pend:{" "}
            <BillingCurrencyAmount
              amount={row.pendingRefunds}
              tone="warning"
            />
          </div>
        </div>
      ),
    },
    {
      key: "net",
      header: "Net Cash",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.netCollectedCash}
          className="text-xs font-bold"
        />
      ),
    },
    {
      key: "counts",
      header: "Counts",
      render: (row) => (
        <div className="text-[10px] font-mono text-muted-foreground whitespace-nowrap space-y-0.5">
          <div>
            M:{row.counts.matchedPayments} U:{row.counts.unmatchedPayments} F:
            {row.counts.failedPayments}
          </div>
          <div>
            Unk:{row.counts.outcomeUnknownPayments} Stale:
            {row.counts.stalePendingPayments} Exc:
            {row.counts.openPaymentExceptions}
          </div>
        </div>
      ),
    },
  ];

  const webhookColumns: Column<WebhookEventRowViewModel>[] = [
    {
      key: "event",
      header: "Event",
      render: (row) => (
        <div className="min-w-0">
          <span className="font-mono font-semibold text-xs text-foreground block truncate">
            {row.externalEventId}
          </span>
          <span className="text-[10px] font-mono text-muted-foreground">
            {shortBillingId(row.id)} • {row.eventType}
          </span>
        </div>
      ),
    },
    {
      key: "provider",
      header: "Provider",
      render: (row) => (
        <span className="text-xs text-foreground whitespace-nowrap">
          {formatEnumLabel(row.provider)}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <BillingStatusBadge display={row.statusDisplay} size="sm" />
      ),
    },
    {
      key: "reference",
      header: "Reference",
      render: (row) => (
        <span className="font-mono text-xs text-muted-foreground">
          {row.providerReference || "—"}
        </span>
      ),
    },
    {
      key: "received",
      header: "Received",
      render: (row) => (
        <span className="font-mono text-[11px] text-muted-foreground whitespace-nowrap">
          {formatBillingDate(row.receivedAt, true)}
        </span>
      ),
    },
  ];

  const effectiveTotalPages = recon.data?.webhookMeta.totalPages ?? 1;
  const clampedPage = Math.min(page, Math.max(1, effectiveTotalPages));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payment Reconciliation Summary"
        description="Read-only internal database reconciliation backed by GET /api/platform/v1/billing/reconciliation. Strictly multi-currency isolated with zero execution or correction actions."
        backUrl="/subscriptions/payments"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API • Read-Only
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <BillingReadOnlyNotice
        lastUpdatedAt={recon.lastUpdatedAt}
        isRefreshing={recon.isRefreshing}
        onRefresh={recon.permitted ? recon.refresh : undefined}
        note="Informational point-in-time reconciliation snapshot only. No reconciliation execution, matching, settlement, or correction actions exist in this phase."
      />

      {!recon.permitted || recon.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Reconciliation Summary Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.reconciliation]}
        />
      ) : (
        <div className="space-y-5">
          {/* Filters */}
          <div className="p-4 bg-card border border-border rounded-xl flex flex-wrap items-end gap-3 text-xs shadow-2xs">
            <label className="space-y-1 min-w-[160px]">
              <span className="text-[11px] font-medium text-muted-foreground block">
                Currency (ISO-4217)
              </span>
              <input
                type="text"
                value={currencyInput}
                maxLength={3}
                onChange={(e) => {
                  setCurrencyInput(e.target.value.toUpperCase());
                  setPage(1);
                }}
                placeholder="e.g. NGN, USD, GBP"
                className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground font-mono uppercase focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </label>

            <label className="space-y-1 min-w-[180px]">
              <span className="text-[11px] font-medium text-muted-foreground block">
                Provider
              </span>
              <select
                aria-label="Filter reconciliation by provider"
                value={providerFilter}
                onChange={(e) => {
                  setProviderFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              >
                <option value="all">All Providers</option>
                {BILLING_PAYMENT_PROVIDERS.map((prov) => (
                  <option key={prov} value={prov}>
                    {formatEnumLabel(prov)}
                  </option>
                ))}
              </select>
            </label>

            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-3 py-1.5 rounded-lg border border-border bg-muted/40 text-foreground font-semibold hover:bg-muted"
              >
                Clear Filters
              </button>
            )}

            {recon.data && (
              <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                Snapshot as of {formatBillingDate(recon.data.asOf, true)} (no
                period filter supported by API)
              </span>
            )}
          </div>

          {recon.status === "error" && (
            <BillingErrorState
              error={recon.error}
              fallbackTitle="Unable to Load Reconciliation Summary"
              onRetry={recon.refresh}
            />
          )}

          {recon.status === "loading" && !recon.data ? (
            <div className="space-y-4" role="status" aria-label="Loading reconciliation">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <CardSkeleton />
                <CardSkeleton />
                <CardSkeleton />
                <CardSkeleton />
              </div>
              <TableSkeleton rows={4} cols={6} />
            </div>
          ) : recon.status === "empty" && !recon.data ? (
            <EmptyState
              title="No Reconciliation Data Available"
              description="No payment, refund, invoice, or webhook records matched the active filters."
            />
          ) : recon.data ? (
            <>
              <BillingReconciliationDisclaimer
                disclaimer={recon.data.disclaimer}
              />

              {recon.data.isMultiCurrency && (
                <AlertBanner
                  variant="info"
                  title="Multi-Currency Isolation Active"
                >
                  <p className="text-xs">
                    Multiple currencies ({recon.data.currencies.join(", ")}) are
                    present. Top-level monetary scalars are{" "}
                    <code>null</code> on the backend and are never summed across
                    currencies. Each currency card below is strictly isolated.
                  </p>
                </AlertBanner>
              )}

              {/* Cross-currency non-monetary count cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
                <BillingCountStatCard
                  label="Matched Payments"
                  value={recon.data.counts.matchedPayments}
                  tone="success"
                />
                <BillingCountStatCard
                  label="Unmatched Payments"
                  value={recon.data.counts.unmatchedPayments}
                  tone="warning"
                />
                <BillingCountStatCard
                  label="Failed Payments"
                  value={recon.data.counts.failedPayments}
                  tone={recon.data.counts.failedPayments > 0 ? "error" : "default"}
                />
                <BillingCountStatCard
                  label="Outcome Unknown / Stale"
                  value={
                    recon.data.counts.outcomeUnknownPayments +
                    recon.data.counts.stalePendingPayments
                  }
                  subtitle={`${recon.data.counts.outcomeUnknownPayments} unknown • ${recon.data.counts.stalePendingPayments} stale`}
                  tone={
                    recon.data.counts.outcomeUnknownPayments > 0 ||
                    recon.data.counts.stalePendingPayments > 0
                      ? "warning"
                      : "default"
                  }
                />
                <BillingCountStatCard
                  label="Open Payment Exceptions"
                  value={recon.data.counts.openPaymentExceptions}
                  subtitle={`${recon.data.counts.unknownReferenceWebhooks} unknown-ref webhook(s)`}
                  tone={
                    recon.data.counts.openPaymentExceptions > 0
                      ? "warning"
                      : "default"
                  }
                />
              </div>

              {/* Per-Currency Reconciliation Cards */}
              {recon.data.byCurrency.length === 0 ? (
                <EmptyState
                  title="No Currency Summaries Returned"
                  description="The backend returned zero currency reconciliation buckets for this filter selection."
                />
              ) : (
                <div className="space-y-4">
                  {recon.data.byCurrency.map((bucket) => (
                    <BillingReconciliationCurrencyCard
                      key={bucket.currency}
                      bucket={bucket}
                    />
                  ))}
                </div>
              )}

              {/* Per-(Currency, Provider) Breakdown */}
              <section className="space-y-2.5">
                <h2 className="text-sm font-bold text-foreground">
                  Currency & Provider Breakdown (Internal DB Totals)
                </h2>
                <DataTable
                  columns={providerColumns}
                  data={recon.data.byCurrencyAndProvider}
                  keyExtractor={(row) => row.key}
                  emptyMessage="No provider-level reconciliation rows for this selection."
                />
              </section>

              {/* Unknown-Reference Webhooks By Provider */}
              {recon.data.unknownReferenceWebhooksByProvider.length > 0 && (
                <section className="p-4 rounded-xl border border-amber-500/25 bg-amber-500/5 space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                    Unknown-Reference Webhooks by Provider (
                    {recon.data.counts.unknownReferenceWebhooks})
                  </h3>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {recon.data.unknownReferenceWebhooksByProvider.map((item) => (
                      <span
                        key={item.provider}
                        className="px-2.5 py-1 rounded-lg border border-amber-500/30 bg-card font-mono"
                      >
                        {formatEnumLabel(item.provider)}: {item.count}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {/* Paginated Webhook Events (independent of summary totals) */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-foreground">
                    Reconciliation Webhook Event Log
                  </h2>
                  <span className="text-[11px] text-muted-foreground">
                    Pagination applies only to this event list and never alters
                    summary totals above.
                  </span>
                </div>
                <DataTable
                  columns={webhookColumns}
                  data={recon.data.webhookEvents}
                  keyExtractor={(row) => row.id}
                  isLoading={recon.isRefreshing}
                  emptyMessage="No webhook events match the selected provider."
                  pagination={{
                    page: clampedPage,
                    pageSize: limit,
                    total: recon.data.webhookMeta.total,
                    totalPages: recon.data.webhookMeta.totalPages,
                    hasNextPage: recon.data.webhookMeta.hasNextPage,
                    hasPrevPage: recon.data.webhookMeta.hasPreviousPage,
                    pageSizeOptions: PAGE_SIZE_OPTIONS,
                    disabled: recon.isRefreshing,
                    onPageChange: (nextPage) => setPage(nextPage),
                    onPageSizeChange: (nextSize) => {
                      setLimit(nextSize);
                      setPage(1);
                    },
                  }}
                />
              </section>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
