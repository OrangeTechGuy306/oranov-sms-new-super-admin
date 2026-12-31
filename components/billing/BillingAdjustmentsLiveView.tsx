"use client";

import React, { useMemo, useState } from "react";
import { Eye } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { Modal } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { useBillingAdjustments } from "@/hooks/useBillingData";
import {
  BILLING_ADJUSTMENT_SORT_FIELDS,
  BILLING_ADJUSTMENT_STATUSES,
  BILLING_ADJUSTMENT_TYPES,
  type BillingAdjustmentSortField,
  type BillingAdjustmentStatus,
  type BillingAdjustmentType,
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
  type AdjustmentRowViewModel,
} from "@/lib/billing/billingOperationsMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import { BillingDetailRow } from "./BillingOperationsShared";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
  BillingTenantIdentity,
} from "./BillingShared";
import {
  AdjustmentDecisionPanel,
  AdjustmentRequestActionBar,
} from "./actions/RefundAdjustmentCreditActionsPanels";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

function AdjustmentDetailModal({
  adjustment,
  onClose,
  onChanged,
}: {
  adjustment: AdjustmentRowViewModel;
  onClose: () => void;
  onChanged?: () => void;
}) {
  return (
    <Modal
      isOpen
      onClose={onClose}
      size="lg"
      title={`Adjustment ${shortBillingId(adjustment.id)}`}
      description="Read-only billing adjustment record from GET /api/platform/v1/billing/adjustments"
      footer={
        <div className="flex justify-end">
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
      <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-1 text-xs">
        <div className="flex items-center justify-between gap-2 pb-1.5">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Adjustment Record
          </h3>
          <BillingStatusBadge display={adjustment.statusDisplay} size="sm" />
        </div>
        <BillingDetailRow label="Adjustment ID">
          <span className="font-mono break-all">{adjustment.id}</span>
        </BillingDetailRow>
        <BillingDetailRow label="Type">
          <span className="font-medium">{adjustment.adjustmentTypeLabel}</span>
        </BillingDetailRow>
        <BillingDetailRow label="Amount">
          <BillingCurrencyAmount
            amount={adjustment.amount}
            showCodeBadge
            className="font-bold"
          />
        </BillingDetailRow>
        <BillingDetailRow label="Invoice #">
          <span className="font-mono">{adjustment.invoiceNumber}</span>
        </BillingDetailRow>
        <BillingDetailRow label="Requester">
          <span className="font-mono">
            {shortBillingId(adjustment.requestedBy)}
          </span>
        </BillingDetailRow>
        <BillingDetailRow label="Decision Actor">
          <span className="font-mono">
            {adjustment.approvedBy ? shortBillingId(adjustment.approvedBy) : "—"}
          </span>
        </BillingDetailRow>
        <BillingDetailRow label="Created At">
          <span className="font-mono">
            {formatBillingDate(adjustment.createdAt, true)}
          </span>
        </BillingDetailRow>
        <BillingDetailRow label="Applied / Decided At">
          <span className="font-mono">
            {formatBillingDate(adjustment.appliedAt, true)}
          </span>
        </BillingDetailRow>
        <BillingDetailRow label="Updated At">
          <span className="font-mono">
            {formatBillingDate(adjustment.updatedAt, true)}
          </span>
        </BillingDetailRow>
        <div className="pt-2 border-t border-border/60">
          <span className="text-muted-foreground block mb-0.5">
            Reason / Description
          </span>
          <p className="text-foreground">{adjustment.reason || "—"}</p>
        </div>
        <div className="pt-3">
          <AdjustmentDecisionPanel
            adjustmentId={adjustment.id}
            status={adjustment.status}
            requestedBy={adjustment.requestedBy}
            amountFormatted={adjustment.amount.formatted}
            onCompleted={() => {
              onChanged?.();
              onClose();
            }}
          />
        </div>
      </div>
    </Modal>
  );
}

export function BillingAdjustmentsLiveView() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [currencyInput, setCurrencyInput] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<BillingAdjustmentSortField>("createdAt");
  const [sortOrder, setSortOrder] = useState<BillingSortOrder>("desc");
  const [selectedAdjustment, setSelectedAdjustment] =
    useState<AdjustmentRowViewModel | null>(null);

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
      adjustmentType:
        typeFilter !== "all"
          ? (typeFilter as BillingAdjustmentType)
          : undefined,
      status:
        statusFilter !== "all"
          ? (statusFilter as BillingAdjustmentStatus)
          : undefined,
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
      typeFilter,
      statusFilter,
      currencyInput,
      fromDate,
      toDate,
    ]
  );

  const adjustments = useBillingAdjustments(query, validationError);

  const hasActiveFilters =
    search.trim() !== "" ||
    typeFilter !== "all" ||
    statusFilter !== "all" ||
    currencyInput.trim() !== "" ||
    fromDate !== "" ||
    toDate !== "";

  const resetFilters = () => {
    setSearch("");
    setTypeFilter("all");
    setStatusFilter("all");
    setCurrencyInput("");
    setFromDate("");
    setToDate("");
    setSortBy("createdAt");
    setSortOrder("desc");
    setPage(1);
  };

  const columns: Column<AdjustmentRowViewModel>[] = [
    {
      key: "id",
      header: "Adjustment / Invoice",
      render: (row) => (
        <div className="min-w-0">
          <span className="font-mono font-bold text-xs text-foreground block">
            {shortBillingId(row.id)}
          </span>
          <span className="text-[10px] font-mono text-muted-foreground block">
            Inv {row.invoiceNumber}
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
      key: "type",
      header: "Type",
      render: (row) => (
        <Badge variant="neutral" size="sm">
          {row.adjustmentTypeLabel}
        </Badge>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.amount}
          showCodeBadge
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
      key: "actors",
      header: "Requester / Decision Actor",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5 whitespace-nowrap">
          <div>Req: {shortBillingId(row.requestedBy)}</div>
          <div>
            Dec: {row.approvedBy ? shortBillingId(row.approvedBy) : "—"}
          </div>
        </div>
      ),
    },
    {
      key: "reason",
      header: "Reason",
      render: (row) => (
        <span className="text-xs text-muted-foreground line-clamp-2 max-w-[220px]">
          {row.reason || "—"}
        </span>
      ),
    },
    {
      key: "timestamps",
      header: "Created / Applied",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5 whitespace-nowrap">
          <div>{formatBillingDate(row.createdAt, true)}</div>
          <div className="opacity-80">
            App: {row.appliedAt ? formatBillingDate(row.appliedAt) : "—"}
          </div>
        </div>
      ),
    },
    {
      key: "actions",
      header: "Detail",
      align: "right",
      render: (row) => (
        <button
          type="button"
          onClick={() => setSelectedAdjustment(row)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          Inspect
        </button>
      ),
    },
  ];

  const effectiveTotalPages = adjustments.meta?.totalPages ?? 1;
  const clampedPage = Math.min(page, Math.max(1, effectiveTotalPages));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing Adjustments"
        description="Invoice credit, debit, discount, write-off, and waiver adjustment records with maker-checker approval workflows."
        backUrl="/subscriptions/invoices"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <AdjustmentRequestActionBar onChanged={adjustments.refresh} />

      <BillingReadOnlyNotice
        lastUpdatedAt={adjustments.lastUpdatedAt}
        isRefreshing={adjustments.isRefreshing}
        onRefresh={adjustments.permitted ? adjustments.refresh : undefined}
        note="Maker-checker separation of duties is enforced server-side: requesters cannot approve or reject their own adjustment."
      />

      {!adjustments.permitted || adjustments.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Adjustments Directory Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.adjustments]}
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
              searchPlaceholder="Search by adjustment UUID or invoice #..."
              searchMaxLength={160}
              hasActiveFilters={hasActiveFilters}
              onReset={resetFilters}
              filters={[
                {
                  key: "adjustmentType",
                  label: "Filter adjustments by type",
                  value: typeFilter,
                  onChange: (val) => {
                    setTypeFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Types" },
                    ...BILLING_ADJUSTMENT_TYPES.map((t) => ({
                      value: t,
                      label: formatEnumLabel(t),
                    })),
                  ],
                },
                {
                  key: "status",
                  label: "Filter adjustments by status",
                  value: statusFilter,
                  onChange: (val) => {
                    setStatusFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Statuses" },
                    ...BILLING_ADJUSTMENT_STATUSES.map((s) => ({
                      value: s,
                      label: formatEnumLabel(s),
                    })),
                  ],
                },
                {
                  key: "sortBy",
                  label: "Sort adjustments by",
                  value: sortBy,
                  onChange: (val) => {
                    setSortBy(val as BillingAdjustmentSortField);
                    setPage(1);
                  },
                  options: BILLING_ADJUSTMENT_SORT_FIELDS.map((field) => ({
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

          {adjustments.status === "error" && (
            <BillingErrorState
              error={adjustments.error}
              fallbackTitle="Unable to Load Adjustments"
              onRetry={adjustments.refresh}
            />
          )}

          <DataTable
            columns={columns}
            data={adjustments.items}
            keyExtractor={(row) => row.id}
            isLoading={adjustments.status === "loading"}
            emptyMessage={
              hasActiveFilters
                ? "No billing adjustments match the active filters."
                : "No billing adjustment records exist yet."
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
              adjustments.meta
                ? {
                    page: clampedPage,
                    pageSize: limit,
                    total: adjustments.meta.total,
                    totalPages: adjustments.meta.totalPages,
                    hasNextPage: adjustments.meta.hasNextPage,
                    hasPrevPage: adjustments.meta.hasPreviousPage,
                    pageSizeOptions: PAGE_SIZE_OPTIONS,
                    disabled: adjustments.isRefreshing,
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

      {selectedAdjustment && (
        <AdjustmentDetailModal
          adjustment={selectedAdjustment}
          onClose={() => setSelectedAdjustment(null)}
          onChanged={adjustments.refresh}
        />
      )}
    </div>
  );
}
