"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Eye, FileText } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { CardSkeleton, TableSkeleton } from "@/components/ui/LoadingSkeleton";
import { Modal } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import {
  useBillingInvoiceDetail,
  useBillingInvoices,
} from "@/hooks/useBillingData";
import {
  BILLING_CYCLES,
  BILLING_INVOICE_SORT_FIELDS,
  BILLING_INVOICE_STATUSES,
  type BillingCycle,
  type BillingInvoiceSortField,
  type BillingInvoiceStatus,
  type BillingSortOrder,
} from "@/lib/api/billingContracts";
import {
  formatBillingDate,
  formatEnumLabel,
  shortBillingId,
  toIsoBoundary,
  validateBillingCurrencyInput,
  validateBillingSearchInput,
  type InvoiceListRowViewModel,
} from "@/lib/billing/billingMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
  BillingTenantIdentity,
} from "./BillingShared";
import {
  InvoiceHeaderActions,
  InvoiceVoidAction,
} from "./actions/InvoiceAndTaxActionsPanels";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100, 200] as const;

function InvoiceDetailModal({
  invoiceId,
  onClose,
  onChanged,
}: {
  invoiceId: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const detail = useBillingInvoiceDetail(invoiceId);

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="xl"
      title={
        detail.data
          ? `Invoice ${detail.data.invoice.invoiceNumber}`
          : "Invoice Details"
      }
      description="Invoice detail loaded from GET /api/platform/v1/billing/invoices/:id"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div>
            {detail.data && (
              <InvoiceVoidAction
                invoiceId={detail.data.invoice.id}
                invoiceNumber={detail.data.invoice.invoiceNumber}
                status={detail.data.invoice.status}
                onVoided={() => {
                  detail.refresh();
                  onChanged?.();
                }}
              />
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
          >
            Close
          </button>
        </div>
      }
    >
      {detail.status === "loading" || detail.status === "idle" ? (
        <div className="space-y-4" role="status" aria-label="Loading invoice details">
          <CardSkeleton />
          <TableSkeleton rows={3} cols={4} />
        </div>
      ) : detail.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Invoice Detail Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.invoiceDetail]}
        />
      ) : detail.status === "error" ||
        detail.status === "not_found" ||
        detail.status === "invalid_id" ||
        !detail.data ? (
        <BillingErrorState
          error={detail.error}
          fallbackTitle="Unable to Load Invoice Detail"
          onRetry={detail.status === "error" ? detail.refresh : undefined}
        />
      ) : (
        <div className="space-y-5 text-xs">
          {/* Header & Monetary Breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-muted-foreground uppercase tracking-wider text-[11px]">
                  Lifecycle &amp; Dates
                </span>
                <BillingStatusBadge
                  display={detail.data.invoice.statusDisplay}
                  size="sm"
                />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Billing Interval</span>
                <span className="font-medium text-foreground">
                  {formatEnumLabel(detail.data.invoice.billingCycle)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Service Period</span>
                <span className="font-mono text-foreground">
                  {formatBillingDate(detail.data.invoice.periodStart)} →{" "}
                  {formatBillingDate(detail.data.invoice.periodEnd)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Issued</span>
                <span className="font-mono text-foreground">
                  {formatBillingDate(detail.data.invoice.issuedAt)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Due Date</span>
                <span className="font-mono text-foreground">
                  {formatBillingDate(detail.data.invoice.dueAt)}
                </span>
              </div>
              {detail.data.invoice.paidAt && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Paid At</span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-300">
                    {formatBillingDate(detail.data.invoice.paidAt, true)}
                  </span>
                </div>
              )}
              {detail.data.invoice.voidedAt && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Voided At</span>
                  <span className="font-mono text-muted-foreground">
                    {formatBillingDate(detail.data.invoice.voidedAt, true)}
                  </span>
                </div>
              )}
              {detail.data.invoice.voidReason && (
                <p className="pt-1.5 border-t border-border/60 text-muted-foreground">
                  <strong className="text-foreground">Void Reason:</strong>{" "}
                  {detail.data.invoice.voidReason}
                </p>
              )}
              {detail.data.invoice.notes && (
                <p className="pt-1.5 border-t border-border/60 text-muted-foreground">
                  <strong className="text-foreground">Notes:</strong>{" "}
                  {detail.data.invoice.notes}
                </p>
              )}
            </div>

            <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-2">
              <span className="font-bold text-muted-foreground uppercase tracking-wider text-[11px] block">
                Amounts ({detail.data.invoice.currency})
              </span>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <BillingCurrencyAmount amount={detail.data.invoice.subtotal} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Discount</span>
                <BillingCurrencyAmount
                  amount={detail.data.invoice.discountTotal}
                />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Tax</span>
                <BillingCurrencyAmount amount={detail.data.invoice.taxTotal} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Adjustments</span>
                <BillingCurrencyAmount
                  amount={detail.data.invoice.adjustmentTotal}
                />
              </div>
              <div className="flex justify-between pt-1.5 border-t border-border font-bold">
                <span className="text-foreground">Total</span>
                <BillingCurrencyAmount
                  amount={detail.data.invoice.total}
                  showCodeBadge
                />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Paid</span>
                <BillingCurrencyAmount
                  amount={detail.data.invoice.amountPaid}
                  tone="success"
                />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Refunded</span>
                <BillingCurrencyAmount
                  amount={detail.data.invoice.amountRefunded}
                />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Credit Applied</span>
                <BillingCurrencyAmount
                  amount={detail.data.invoice.creditApplied}
                />
              </div>
              <div className="flex justify-between pt-1.5 border-t border-border font-bold">
                <span className="text-foreground">Balance Due</span>
                <BillingCurrencyAmount
                  amount={detail.data.invoice.balanceDue}
                  showCodeBadge
                  tone={
                    detail.data.invoice.status === "PAST_DUE"
                      ? "error"
                      : detail.data.invoice.status === "PAID"
                      ? "success"
                      : "warning"
                  }
                />
              </div>
            </div>
          </div>

          {/* Line Items */}
          <div className="space-y-2">
            <h3 className="font-bold text-foreground">
              Line Items ({detail.data.lineItems.length})
            </h3>
            {detail.data.lineItems.length === 0 ? (
              <p className="text-muted-foreground">No line items recorded.</p>
            ) : (
              <div className="overflow-x-auto border border-border rounded-lg">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border text-left text-muted-foreground">
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Type
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Description
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold text-right">
                        Qty
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold text-right">
                        Unit
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold text-right">
                        Tax
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold text-right">
                        Line Total
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {detail.data.lineItems.map((line) => (
                      <tr key={line.id}>
                        <td className="px-3 py-2 font-mono whitespace-nowrap">
                          {line.lineType}
                        </td>
                        <td className="px-3 py-2 text-foreground">
                          {line.description}
                        </td>
                        <td className="px-3 py-2 text-right font-mono">
                          {line.quantity}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <BillingCurrencyAmount amount={line.unitAmount} />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <BillingCurrencyAmount amount={line.taxAmount} />
                        </td>
                        <td className="px-3 py-2 text-right font-semibold">
                          <BillingCurrencyAmount amount={line.lineTotal} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Linked Sanitized Payments */}
          <div className="space-y-2">
            <h3 className="font-bold text-foreground">
              Linked Payments ({detail.data.payments.length})
            </h3>
            {detail.data.payments.length === 0 ? (
              <p className="text-muted-foreground">
                No payment attempts linked to this invoice.
              </p>
            ) : (
              <div className="space-y-2">
                {detail.data.payments.map((p) => (
                  <div
                    key={p.id}
                    className="p-3 rounded-lg border border-border bg-muted/20 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <span className="font-mono font-semibold text-foreground block">
                        {p.providerReference}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {formatEnumLabel(p.provider)} •{" "}
                        {formatBillingDate(p.createdAt, true)}
                        {p.verifiedByWebhook ? " • Webhook verified" : ""}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <BillingCurrencyAmount
                        amount={p.amount}
                        showCodeBadge
                        className="font-bold"
                      />
                      <BillingStatusBadge display={p.displayState} size="sm" />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Linked Adjustments */}
          {detail.data.adjustments.length > 0 && (
            <div className="space-y-2">
              <h3 className="font-bold text-foreground">
                Adjustments ({detail.data.adjustments.length})
              </h3>
              <div className="space-y-2">
                {detail.data.adjustments.map((adj) => (
                  <div
                    key={adj.id}
                    className="p-3 rounded-lg border border-border bg-muted/20 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-semibold text-foreground">
                        {formatEnumLabel(adj.adjustmentType)}
                      </span>
                      <p className="text-[11px] text-muted-foreground">
                        {adj.reason}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <BillingCurrencyAmount
                        amount={adj.amount}
                        showCodeBadge
                        className="font-semibold"
                      />
                      <Badge status={adj.status.toLowerCase()} size="sm" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export function InvoicesLedgerLiveView() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [cycleFilter, setCycleFilter] = useState<string>("all");
  const [currencyInput, setCurrencyInput] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<BillingInvoiceSortField>("createdAt");
  const [sortOrder, setSortOrder] = useState<BillingSortOrder>("desc");
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(
    null
  );

  const validationError = useMemo(() => {
    const searchErr = validateBillingSearchInput(search, "general");
    if (searchErr) return searchErr;
    const currencyErr = validateBillingCurrencyInput(currencyInput);
    if (currencyErr) return currencyErr;
    if (fromDate && toDate && fromDate > toDate) {
      return "Start date must be earlier than or equal to end date.";
    }
    return null;
  }, [search, currencyInput, fromDate, toDate]);

  const query = useMemo(
    () => ({
      page,
      limit,
      sortBy,
      sortOrder,
      search: search.trim() || undefined,
      status:
        statusFilter !== "all"
          ? (statusFilter as BillingInvoiceStatus)
          : undefined,
      billingCycle:
        cycleFilter !== "all" ? (cycleFilter as BillingCycle) : undefined,
      currency: currencyInput.trim().toUpperCase() || undefined,
      from: toIsoBoundary(fromDate, "start"),
      to: toIsoBoundary(toDate, "end"),
    }),
    [
      page,
      limit,
      sortBy,
      sortOrder,
      search,
      statusFilter,
      cycleFilter,
      currencyInput,
      fromDate,
      toDate,
    ]
  );

  const invoices = useBillingInvoices(query, validationError);

  const hasActiveFilters =
    search.trim() !== "" ||
    statusFilter !== "all" ||
    cycleFilter !== "all" ||
    currencyInput.trim() !== "" ||
    fromDate !== "" ||
    toDate !== "";

  const resetFilters = () => {
    setSearch("");
    setStatusFilter("all");
    setCycleFilter("all");
    setCurrencyInput("");
    setFromDate("");
    setToDate("");
    setSortBy("createdAt");
    setSortOrder("desc");
    setPage(1);
  };

  const columns: Column<InvoiceListRowViewModel>[] = [
    {
      key: "invoiceNumber",
      header: "Invoice",
      render: (row) => (
        <div>
          <span className="font-mono font-bold text-xs text-foreground block">
            {row.invoiceNumber}
          </span>
          <span className="text-[10px] font-mono text-muted-foreground">
            {shortBillingId(row.id)} • {formatEnumLabel(row.billingCycle)}
          </span>
        </div>
      ),
    },
    {
      key: "tenant",
      header: "Tenant",
      render: (row) => (
        <BillingTenantIdentity
          tenantId={row.tenantId}
          organizationName={row.organizationName}
        />
      ),
    },
    {
      key: "dates",
      header: "Issued / Due",
      render: (row) => (
        <div className="text-xs font-mono space-y-0.5">
          <div className="text-muted-foreground">
            Issued: {formatBillingDate(row.issuedAt)}
          </div>
          <div className="text-foreground">
            Due: {formatBillingDate(row.dueAt)}
          </div>
        </div>
      ),
    },
    {
      key: "total",
      header: "Total",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.total}
          showCodeBadge
          className="text-xs font-bold"
        />
      ),
    },
    {
      key: "paid",
      header: "Paid",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.amountPaid}
          tone="success"
          className="text-xs font-semibold"
        />
      ),
    },
    {
      key: "balanceDue",
      header: "Balance Due",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.balanceDue}
          tone={
            row.status === "PAST_DUE"
              ? "error"
              : row.hasRemainingBalance
              ? "warning"
              : "muted"
          }
          className="text-xs font-bold"
        />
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
      key: "actions",
      header: "Detail",
      align: "right",
      render: (row) => (
        <button
          type="button"
          onClick={() => setSelectedInvoiceId(row.id)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          Inspect
        </button>
      ),
    },
  ];

  const effectiveTotalPages = invoices.meta?.totalPages ?? 1;
  const clampedPage = Math.min(page, Math.max(1, effectiveTotalPages));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Invoices & Ledger"
        description="Commercial invoice directory with idempotent generation, tax configuration management, and void controls backed by platform APIs."
        backUrl="/subscriptions"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <InvoiceHeaderActions onChanged={invoices.refresh} />

      <BillingReadOnlyNotice
        lastUpdatedAt={invoices.lastUpdatedAt}
        isRefreshing={invoices.isRefreshing}
        onRefresh={invoices.permitted ? invoices.refresh : undefined}
        note="Monetary values are always bound to their ISO-4217 currency. Cross-currency aggregates live on the Billing Overview — no page-level currency sums are fabricated here."
      />

      {!invoices.permitted || invoices.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Invoices Access Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.invoices]}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-primary" aria-hidden="true" />
              {invoices.meta
                ? `${invoices.meta.total} invoice record(s) matched`
                : "Loading invoice directory…"}
            </span>
            <Link
              href="/subscriptions"
              className="text-primary hover:underline font-medium"
            >
              View multi-currency totals on Billing Overview →
            </Link>
          </div>

          <div className="p-4 bg-card border border-border rounded-xl space-y-3 shadow-2xs">
            <SearchFilterBar
              searchQuery={search}
              onSearchChange={(val) => {
                setSearch(val);
                setPage(1);
              }}
              searchPlaceholder="Search by invoice number, organization name, or UUID..."
              searchMaxLength={160}
              hasActiveFilters={hasActiveFilters}
              onReset={resetFilters}
              filters={[
                {
                  key: "status",
                  label: "Filter by invoice status",
                  value: statusFilter,
                  onChange: (val) => {
                    setStatusFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Statuses" },
                    ...BILLING_INVOICE_STATUSES.map((st) => ({
                      value: st,
                      label: formatEnumLabel(st),
                    })),
                  ],
                },
                {
                  key: "billingCycle",
                  label: "Filter by billing interval",
                  value: cycleFilter,
                  onChange: (val) => {
                    setCycleFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Intervals" },
                    ...BILLING_CYCLES.map((cycle) => ({
                      value: cycle,
                      label: formatEnumLabel(cycle),
                    })),
                  ],
                },
                {
                  key: "sortBy",
                  label: "Sort invoices by",
                  value: sortBy,
                  onChange: (val) => {
                    setSortBy(val as BillingInvoiceSortField);
                    setPage(1);
                  },
                  options: BILLING_INVOICE_SORT_FIELDS.map((field) => ({
                    value: field,
                    label: `Sort: ${formatEnumLabel(field)}`,
                  })),
                },
                {
                  key: "sortOrder",
                  label: "Sort direction",
                  value: sortOrder,
                  onChange: (val) => {
                    setSortOrder(val as BillingSortOrder);
                    setPage(1);
                  },
                  options: [
                    { value: "desc", label: "Newest / Highest" },
                    { value: "asc", label: "Oldest / Lowest" },
                  ],
                },
              ]}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-border/60 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Currency Filter (ISO-4217)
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
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground font-mono uppercase placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Created From
                </span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    setPage(1);
                  }}
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Created To
                </span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setPage(1);
                  }}
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>
            </div>
          </div>

          {invoices.status === "error" && (
            <BillingErrorState
              error={invoices.error}
              fallbackTitle="Unable to Load Invoices"
              onRetry={invoices.refresh}
            />
          )}

          <DataTable
            columns={columns}
            data={invoices.items}
            keyExtractor={(row) => row.id}
            isLoading={invoices.status === "loading"}
            emptyMessage={
              hasActiveFilters
                ? "No invoices match the active search or filters."
                : "No invoices have been issued yet."
            }
            emptyAction={
              hasActiveFilters ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
                >
                  Clear Filters
                </button>
              ) : undefined
            }
            pagination={
              invoices.meta
                ? {
                    page: clampedPage,
                    pageSize: limit,
                    total: invoices.meta.total,
                    totalPages: invoices.meta.totalPages,
                    hasNextPage: invoices.meta.hasNextPage,
                    hasPrevPage: invoices.meta.hasPreviousPage,
                    pageSizeOptions: PAGE_SIZE_OPTIONS,
                    disabled: invoices.isRefreshing,
                    onPageChange: (nextPage) => setPage(nextPage),
                    onPageSizeChange: (nextSize) => {
                      setLimit(nextSize);
                      setPage(1);
                    },
                  }
                : undefined
            }
          />
        </div>
      )}

      {selectedInvoiceId && (
        <InvoiceDetailModal
          invoiceId={selectedInvoiceId}
          onClose={() => setSelectedInvoiceId(null)}
          onChanged={invoices.refresh}
        />
      )}
    </div>
  );
}
