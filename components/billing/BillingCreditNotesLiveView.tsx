"use client";

import React, { useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { useBillingCreditNotes } from "@/hooks/useBillingData";
import {
  BILLING_CREDIT_NOTE_SORT_FIELDS,
  BILLING_CREDIT_NOTE_STATUSES,
  type BillingCreditNoteSortField,
  type BillingCreditNoteStatus,
  type BillingSortOrder,
} from "@/lib/api/billingContracts";
import {
  formatBillingDate,
  formatEnumLabel,
  shortBillingId,
  toIsoBoundary,
  validateBillingCurrencyInput,
} from "@/lib/billing/billingMapper";
import {
  validateBillingRefTokenInput,
  type CreditNoteRowViewModel,
} from "@/lib/billing/billingOperationsMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
  BillingTenantIdentity,
} from "./BillingShared";
import { IssueCreditNoteActionBar } from "./actions/RefundAdjustmentCreditActionsPanels";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export function BillingCreditNotesLiveView() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [currencyInput, setCurrencyInput] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<BillingCreditNoteSortField>("createdAt");
  const [sortOrder, setSortOrder] = useState<BillingSortOrder>("desc");

  const validationError = useMemo(() => {
    const searchErr = validateBillingRefTokenInput(search, "Search");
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
          ? (statusFilter as BillingCreditNoteStatus)
          : undefined,
      currency: currencyInput.trim().toUpperCase() || undefined,
      from: toIsoBoundary(fromDate, "start"),
      to: toIsoBoundary(toDate, "end"),
    }),
    [page, limit, sortBy, sortOrder, search, statusFilter, currencyInput, fromDate, toDate]
  );

  const creditNotes = useBillingCreditNotes(query, validationError);

  const hasActiveFilters =
    search.trim() !== "" ||
    statusFilter !== "all" ||
    currencyInput.trim() !== "" ||
    fromDate !== "" ||
    toDate !== "";

  const resetFilters = () => {
    setSearch("");
    setStatusFilter("all");
    setCurrencyInput("");
    setFromDate("");
    setToDate("");
    setSortBy("createdAt");
    setSortOrder("desc");
    setPage(1);
  };

  const columns: Column<CreditNoteRowViewModel>[] = [
    {
      key: "number",
      header: "Credit Note / Invoice",
      render: (row) => (
        <div className="min-w-0">
          <span className="font-mono font-bold text-xs text-foreground block">
            {row.creditNoteNumber}
          </span>
          <span className="text-[10px] font-mono text-muted-foreground block">
            {shortBillingId(row.id)}
            {row.invoiceNumber ? ` • Inv ${row.invoiceNumber}` : " • Unlinked"}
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
          organizationSlug={row.organizationSlug}
        />
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <div className="space-y-0.5">
          <BillingStatusBadge display={row.statusDisplay} size="sm" />
          {row.relatedAdjustmentsCount > 0 && (
            <span className="text-[10px] text-muted-foreground block">
              {row.relatedAdjustmentsCount} related inv adj.
            </span>
          )}
        </div>
      ),
    },
    {
      key: "amount",
      header: "Issued Amount",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.amount}
          showCodeBadge
          className="text-xs font-bold"
        />
      ),
    },
    {
      key: "applied",
      header: "Applied",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.appliedAmount}
          className="text-xs"
          tone="success"
        />
      ),
    },
    {
      key: "remaining",
      header: "Remaining Balance",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.remainingBalance}
          className="text-xs font-semibold"
        />
      ),
    },
    {
      key: "dates",
      header: "Issued / Expiration",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5 whitespace-nowrap">
          <div>Issued: {formatBillingDate(row.issuedAt)}</div>
          <div className="opacity-80">Exp: Not provided</div>
        </div>
      ),
    },
  ];

  const effectiveTotalPages = creditNotes.meta?.totalPages ?? 1;
  const clampedPage = Math.min(page, Math.max(1, effectiveTotalPages));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Credit Notes Ledger"
        description="Credit note ledger and idempotent issuance backed by /api/platform/v1/billing/credit-notes. Balances remain strictly isolated by currency."
        backUrl="/subscriptions/invoices"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <IssueCreditNoteActionBar onChanged={creditNotes.refresh} />

      <BillingReadOnlyNotice
        lastUpdatedAt={creditNotes.lastUpdatedAt}
        isRefreshing={creditNotes.isRefreshing}
        onRefresh={creditNotes.permitted ? creditNotes.refresh : undefined}
        note="Credit notes require Idempotency-Key and explicit invoice linking when applied immediately. Expiration dates are not returned by the backend schema."
      />

      {!creditNotes.permitted || creditNotes.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Credit Notes Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.creditNotes]}
        />
      ) : (
        <div className="space-y-4">
          <div className="p-4 bg-card border border-border rounded-xl space-y-3 shadow-2xs">
            <SearchFilterBar
              searchQuery={search}
              onSearchChange={(val) => {
                setSearch(val);
                setPage(1);
              }}
              searchPlaceholder="Search by credit note number, invoice #, or UUID..."
              searchMaxLength={160}
              hasActiveFilters={hasActiveFilters}
              onReset={resetFilters}
              filters={[
                {
                  key: "status",
                  label: "Filter credit notes by status",
                  value: statusFilter,
                  onChange: (val) => {
                    setStatusFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Statuses" },
                    ...BILLING_CREDIT_NOTE_STATUSES.map((st) => ({
                      value: st,
                      label: formatEnumLabel(st),
                    })),
                  ],
                },
                {
                  key: "sortBy",
                  label: "Sort credit notes by",
                  value: sortBy,
                  onChange: (val) => {
                    setSortBy(val as BillingCreditNoteSortField);
                    setPage(1);
                  },
                  options: BILLING_CREDIT_NOTE_SORT_FIELDS.map((field) => ({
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
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Issued From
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
                  Issued To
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

          {creditNotes.status === "error" && (
            <BillingErrorState
              error={creditNotes.error}
              fallbackTitle="Unable to Load Credit Notes"
              onRetry={creditNotes.refresh}
            />
          )}

          <DataTable
            columns={columns}
            data={creditNotes.items}
            keyExtractor={(row) => row.id}
            isLoading={creditNotes.status === "loading"}
            emptyMessage={
              hasActiveFilters
                ? "No credit notes match the active filters."
                : "No credit notes exist yet."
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
              creditNotes.meta
                ? {
                    page: clampedPage,
                    pageSize: limit,
                    total: creditNotes.meta.total,
                    totalPages: creditNotes.meta.totalPages,
                    hasNextPage: creditNotes.meta.hasNextPage,
                    hasPrevPage: creditNotes.meta.hasPreviousPage,
                    pageSizeOptions: PAGE_SIZE_OPTIONS,
                    disabled: creditNotes.isRefreshing,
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
    </div>
  );
}
