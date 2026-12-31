"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, Eye } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { Modal } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { useBillingRefunds } from "@/hooks/useBillingData";
import {
  BILLING_PAYMENT_PROVIDERS,
  BILLING_REFUND_SORT_FIELDS,
  BILLING_REFUND_STATUSES,
  type BillingPaymentProvider,
  type BillingRefundSortField,
  type BillingRefundStatus,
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
  PAYSTACK_FLUTTERWAVE_REFUND_WARNING,
  validateBillingRefTokenInput,
  type RefundRowViewModel,
} from "@/lib/billing/billingOperationsMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import {
  BillingDetailRow,
  BillingUncertainWarning,
} from "./BillingOperationsShared";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
  BillingTenantIdentity,
} from "./BillingShared";
import {
  RefundDecisionAndResolutionPanel,
  RefundRequestActionBar,
} from "./actions/RefundAdjustmentCreditActionsPanels";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

function RefundDetailModal({
  refund,
  onClose,
  onChanged,
}: {
  refund: RefundRowViewModel;
  onClose: () => void;
  onChanged?: () => void;
}) {
  return (
    <Modal
      isOpen
      onClose={onClose}
      size="lg"
      title={`Refund ${shortBillingId(refund.id)}`}
      description="Read-only refund record from GET /api/platform/v1/billing/refunds"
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
      <div className="space-y-4 text-xs">
        {refund.manualCheckWarning && (
          <BillingUncertainWarning
            title={
              refund.requiresManualProviderCheck
                ? "Manual Provider Verification Required"
                : "Unresolved Refund State"
            }
            message={refund.manualCheckWarning}
          />
        )}

        <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-1">
          <div className="flex items-center justify-between gap-2 pb-1.5">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Refund Identity & Lifecycle
            </h3>
            <BillingStatusBadge display={refund.statusDisplay} size="sm" />
          </div>
          <BillingDetailRow label="Refund ID">
            <span className="font-mono break-all">{refund.id}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Amount">
            <BillingCurrencyAmount
              amount={refund.amount}
              showCodeBadge
              className="font-bold"
            />
          </BillingDetailRow>
          <BillingDetailRow label="Provider">
            <span>{formatEnumLabel(refund.provider)}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Payment Reference">
            <span className="font-mono break-all">
              {refund.providerReference}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Provider Refund ID">
            <span className="font-mono break-all">
              {refund.providerRefundId || "—"}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Payment ID">
            <span className="font-mono break-all">{refund.paymentId}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Invoice #">
            <span className="font-mono">{refund.invoiceNumber}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Requested By">
            <span className="font-mono">{shortBillingId(refund.requestedBy)}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Approved By">
            <span className="font-mono">
              {refund.approvedBy ? shortBillingId(refund.approvedBy) : "—"}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Created At">
            <span className="font-mono">
              {formatBillingDate(refund.createdAt, true)}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Updated At">
            <span className="font-mono">
              {formatBillingDate(refund.updatedAt, true)}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Processed At">
            <span className="font-mono">
              {formatBillingDate(refund.processedAt, true)}
            </span>
          </BillingDetailRow>
          <div className="pt-2 border-t border-border/60">
            <span className="text-muted-foreground block mb-0.5">Reason</span>
            <p className="text-foreground">{refund.reason || "—"}</p>
          </div>
          {refund.safeFailureReason && (
            <div className="pt-2 border-t border-border/60">
              <span className="text-muted-foreground block mb-0.5">
                {refund.status === "PROCESSING"
                  ? "Safe Diagnostic Note (Outcome Unresolved)"
                  : "Safe Failure Reason"}
              </span>
              <p className="text-foreground">{refund.safeFailureReason}</p>
            </div>
          )}
        </div>

        <RefundDecisionAndResolutionPanel
          refundId={refund.id}
          status={refund.status}
          provider={refund.provider}
          requestedBy={refund.requestedBy}
          amountFormatted={refund.amount.formatted}
          onCompleted={() => {
            onChanged?.();
            onClose();
          }}
        />
      </div>
    </Modal>
  );
}

export function BillingRefundsLiveView() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [search, setSearch] = useState("");
  const [providerFilter, setProviderFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [currencyInput, setCurrencyInput] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<BillingRefundSortField>("createdAt");
  const [sortOrder, setSortOrder] = useState<BillingSortOrder>("desc");
  const [selectedRefund, setSelectedRefund] =
    useState<RefundRowViewModel | null>(null);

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
      provider:
        providerFilter !== "all"
          ? (providerFilter as BillingPaymentProvider)
          : undefined,
      status:
        statusFilter !== "all"
          ? (statusFilter as BillingRefundStatus)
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
      providerFilter,
      statusFilter,
      currencyInput,
      fromDate,
      toDate,
    ]
  );

  const refunds = useBillingRefunds(query, validationError);

  const manualCheckCount = useMemo(
    () => refunds.items.filter((r) => r.requiresManualProviderCheck).length,
    [refunds.items]
  );

  const hasActiveFilters =
    search.trim() !== "" ||
    providerFilter !== "all" ||
    statusFilter !== "all" ||
    currencyInput.trim() !== "" ||
    fromDate !== "" ||
    toDate !== "";

  const resetFilters = () => {
    setSearch("");
    setProviderFilter("all");
    setStatusFilter("all");
    setCurrencyInput("");
    setFromDate("");
    setToDate("");
    setSortBy("createdAt");
    setSortOrder("desc");
    setPage(1);
  };

  const columns: Column<RefundRowViewModel>[] = [
    {
      key: "id",
      header: "Refund / Associations",
      render: (row) => (
        <div className="min-w-0">
          <span className="font-mono font-bold text-xs text-foreground block">
            {shortBillingId(row.id)}
          </span>
          <span className="text-[10px] font-mono text-muted-foreground block truncate">
            Pay {row.providerReference} • Inv {row.invoiceNumber}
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
      key: "provider",
      header: "Provider",
      render: (row) => (
        <span className="text-xs font-medium text-foreground whitespace-nowrap">
          {formatEnumLabel(row.provider)}
        </span>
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
        <div className="space-y-1">
          <BillingStatusBadge display={row.statusDisplay} size="sm" />
          {row.requiresManualProviderCheck && (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
              Verify at provider
            </span>
          )}
        </div>
      ),
    },
    {
      key: "actors",
      header: "Requester / Approver",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5 whitespace-nowrap">
          <div>Req: {shortBillingId(row.requestedBy)}</div>
          <div>
            App: {row.approvedBy ? shortBillingId(row.approvedBy) : "—"}
          </div>
        </div>
      ),
    },
    {
      key: "timestamps",
      header: "Created / Updated",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5 whitespace-nowrap">
          <div>{formatBillingDate(row.createdAt, true)}</div>
          <div className="opacity-80">
            Upd: {formatBillingDate(row.updatedAt)}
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
          onClick={() => setSelectedRefund(row)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          Inspect
        </button>
      ),
    },
  ];

  const effectiveTotalPages = refunds.meta?.totalPages ?? 1;
  const clampedPage = Math.min(page, Math.max(1, effectiveTotalPages));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Refunds & Dual-Approval Workflows"
        description="Refund monitoring, idempotent refund requests, dual-approval decisions, and manual resolution controls from /api/platform/v1/billing/refunds."
        backUrl="/subscriptions/payments"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <RefundRequestActionBar onChanged={refunds.refresh} />

      <BillingReadOnlyNotice
        lastUpdatedAt={refunds.lastUpdatedAt}
        isRefreshing={refunds.isRefreshing}
        onRefresh={refunds.permitted ? refunds.refresh : undefined}
        note="Dual approval (2 distinct approvers) and mandatory credit-note issuance are enforced server-side. Online gateway refund execution remains disabled."
      />

      {!refunds.permitted || refunds.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Refund Directory Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.refunds]}
        />
      ) : (
        <div className="space-y-4">
          {manualCheckCount > 0 && (
            <BillingUncertainWarning
              title={`${manualCheckCount} PROCESSING Refund(s) Require Manual Provider Verification`}
              message={PAYSTACK_FLUTTERWAVE_REFUND_WARNING}
            />
          )}

          <div className="p-4 bg-card border border-border rounded-xl space-y-3 shadow-2xs">
            <SearchFilterBar
              searchQuery={search}
              onSearchChange={(val) => {
                setSearch(val);
                setPage(1);
              }}
              searchPlaceholder="Search by refund UUID, payment ref, or invoice #..."
              searchMaxLength={160}
              hasActiveFilters={hasActiveFilters}
              onReset={resetFilters}
              filters={[
                {
                  key: "provider",
                  label: "Filter refunds by provider",
                  value: providerFilter,
                  onChange: (val) => {
                    setProviderFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Providers" },
                    ...BILLING_PAYMENT_PROVIDERS.map((prov) => ({
                      value: prov,
                      label: formatEnumLabel(prov),
                    })),
                  ],
                },
                {
                  key: "status",
                  label: "Filter refunds by status",
                  value: statusFilter,
                  onChange: (val) => {
                    setStatusFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Statuses" },
                    ...BILLING_REFUND_STATUSES.map((st) => ({
                      value: st,
                      label: formatEnumLabel(st),
                    })),
                  ],
                },
                {
                  key: "sortBy",
                  label: "Sort refunds by",
                  value: sortBy,
                  onChange: (val) => {
                    setSortBy(val as BillingRefundSortField);
                    setPage(1);
                  },
                  options: BILLING_REFUND_SORT_FIELDS.map((field) => ({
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

          {refunds.status === "error" && (
            <BillingErrorState
              error={refunds.error}
              fallbackTitle="Unable to Load Refunds"
              onRetry={refunds.refresh}
            />
          )}

          <DataTable
            columns={columns}
            data={refunds.items}
            keyExtractor={(row) => row.id}
            isLoading={refunds.status === "loading"}
            emptyMessage={
              hasActiveFilters
                ? "No refunds match the active filters."
                : "No refund records exist yet."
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
              refunds.meta
                ? {
                    page: clampedPage,
                    pageSize: limit,
                    total: refunds.meta.total,
                    totalPages: refunds.meta.totalPages,
                    hasNextPage: refunds.meta.hasNextPage,
                    hasPrevPage: refunds.meta.hasPreviousPage,
                    pageSizeOptions: PAGE_SIZE_OPTIONS,
                    disabled: refunds.isRefreshing,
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

      {selectedRefund && (
        <RefundDetailModal
          refund={selectedRefund}
          onClose={() => setSelectedRefund(null)}
          onChanged={refunds.refresh}
        />
      )}
    </div>
  );
}
