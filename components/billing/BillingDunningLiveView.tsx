"use client";

import React, { useMemo, useState } from "react";
import { Info } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { useBillingDunning } from "@/hooks/useBillingData";
import {
  BILLING_DUNNING_SORT_FIELDS,
  BILLING_DUNNING_STATUSES,
  type BillingDunningSortField,
  type BillingDunningStatus,
  type BillingSortOrder,
} from "@/lib/api/billingContracts";
import {
  formatBillingDate,
  formatEnumLabel,
  shortBillingId,
  toIsoBoundary,
} from "@/lib/billing/billingMapper";
import {
  validateBillingChannelInput,
  validateBillingRefTokenInput,
  type DunningRowViewModel,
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
import { BillingNotificationOutboxPanel } from "./actions/BillingOutboxAndAuditPanels";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export function BillingDunningLiveView() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [channelInput, setChannelInput] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<BillingDunningSortField>("createdAt");
  const [sortOrder, setSortOrder] = useState<BillingSortOrder>("desc");

  const validationError = useMemo(() => {
    const searchErr = validateBillingRefTokenInput(search, "Search");
    if (searchErr) return searchErr;
    const channelErr = validateBillingChannelInput(channelInput);
    if (channelErr) return channelErr;
    if (fromDate && toDate && fromDate > toDate) {
      return "Start date must be earlier than or equal to end date.";
    }
    return null;
  }, [search, channelInput, fromDate, toDate]);

  const query = useMemo(
    () => ({
      page,
      limit,
      sortBy,
      sortOrder,
      search: search.trim() || undefined,
      status:
        statusFilter !== "all"
          ? (statusFilter as BillingDunningStatus)
          : undefined,
      channel: channelInput.trim().toUpperCase() || undefined,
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
      channelInput,
      fromDate,
      toDate,
    ]
  );

  const dunning = useBillingDunning(query, validationError);

  const hasActiveFilters =
    search.trim() !== "" ||
    statusFilter !== "all" ||
    channelInput.trim() !== "" ||
    fromDate !== "" ||
    toDate !== "";

  const resetFilters = () => {
    setSearch("");
    setStatusFilter("all");
    setChannelInput("");
    setFromDate("");
    setToDate("");
    setSortBy("createdAt");
    setSortOrder("desc");
    setPage(1);
  };

  const columns: Column<DunningRowViewModel>[] = [
    {
      key: "id",
      header: "Invoice / Attempt",
      render: (row) => (
        <div className="min-w-0">
          <span className="font-mono font-bold text-xs text-foreground block">
            Inv {row.invoiceNumber}
          </span>
          <span className="text-[10px] font-mono text-muted-foreground block">
            Attempt #{row.attemptNumber} • {shortBillingId(row.id)}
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
      header: "Dunning Status",
      render: (row) => (
        <div className="space-y-0.5">
          <BillingStatusBadge display={row.statusDisplay} size="sm" />
          <span className="text-[10px] text-muted-foreground block">
            {row.outcomeLabel} • {formatEnumLabel(row.channel)}
          </span>
        </div>
      ),
    },
    {
      key: "invoiceAmount",
      header: "Balance Due / Total",
      render: (row) => (
        <div className="space-y-0.5 text-xs">
          <BillingCurrencyAmount
            amount={row.invoiceBalanceDue}
            showCodeBadge
            className="font-bold"
          />
          <span className="text-[10px] text-muted-foreground block">
            of <BillingCurrencyAmount amount={row.invoiceTotal} />
          </span>
        </div>
      ),
    },
    {
      key: "schedule",
      header: "Last / Next Scheduled",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5 whitespace-nowrap">
          <div>
            Last:{" "}
            {row.lastAttemptAt
              ? formatBillingDate(row.lastAttemptAt, true)
              : "—"}
          </div>
          <div>
            Next:{" "}
            {row.nextScheduledAttemptAt
              ? formatBillingDate(row.nextScheduledAttemptAt, true)
              : "—"}
          </div>
        </div>
      ),
    },
    {
      key: "outcome",
      header: "Safe Outcome Note",
      render: (row) => (
        <span className="text-xs text-muted-foreground line-clamp-2 max-w-[220px]">
          {row.safeOutcomeMessage || "—"}
        </span>
      ),
    },
  ];

  const effectiveTotalPages = dunning.meta?.totalPages ?? 1;
  const clampedPage = Math.min(page, Math.max(1, effectiveTotalPages));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dunning & Collection Monitoring (Read-Only)"
        description="Read-only dunning attempt and retry history backed by GET /api/platform/v1/billing/dunning."
        backUrl="/subscriptions/payments"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API • Read-Only
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <BillingReadOnlyNotice
        lastUpdatedAt={dunning.lastUpdatedAt}
        isRefreshing={dunning.isRefreshing}
        onRefresh={dunning.permitted ? dunning.refresh : undefined}
        note="Strictly read-only — no retry, pause, resume, cancel, or manual collection controls exist in Phase 87V."
      />

      {!dunning.permitted || dunning.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Dunning Records Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.dunning]}
        />
      ) : (
        <div className="space-y-4">
          <AlertBanner variant="info" title="Schedule & Provider Field Scope">
            <div className="flex items-start gap-2 text-xs">
              <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Only backend-recorded dunning attempt dates are displayed — no
                future retry schedules are inferred. Payment gateway{" "}
                <strong>provider</strong> is not returned by{" "}
                <code>GET /api/platform/v1/billing/dunning</code>.
              </span>
            </div>
          </AlertBanner>

          <div className="p-4 bg-card border border-border rounded-xl space-y-3 shadow-2xs">
            <SearchFilterBar
              searchQuery={search}
              onSearchChange={(val) => {
                setSearch(val);
                setPage(1);
              }}
              searchPlaceholder="Search by dunning UUID or invoice #..."
              searchMaxLength={160}
              hasActiveFilters={hasActiveFilters}
              onReset={resetFilters}
              filters={[
                {
                  key: "status",
                  label: "Filter dunning by status",
                  value: statusFilter,
                  onChange: (val) => {
                    setStatusFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Statuses" },
                    ...BILLING_DUNNING_STATUSES.map((st) => ({
                      value: st,
                      label: formatEnumLabel(st),
                    })),
                  ],
                },
                {
                  key: "sortBy",
                  label: "Sort dunning by",
                  value: sortBy,
                  onChange: (val) => {
                    setSortBy(val as BillingDunningSortField);
                    setPage(1);
                  },
                  options: BILLING_DUNNING_SORT_FIELDS.map((field) => ({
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
                  Channel
                </span>
                <input
                  type="text"
                  value={channelInput}
                  maxLength={32}
                  onChange={(e) => {
                    setChannelInput(e.target.value.toUpperCase());
                    setPage(1);
                  }}
                  placeholder="e.g. EMAIL"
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

          {dunning.status === "error" && (
            <BillingErrorState
              error={dunning.error}
              fallbackTitle="Unable to Load Dunning Attempts"
              onRetry={dunning.refresh}
            />
          )}

          <DataTable
            columns={columns}
            data={dunning.items}
            keyExtractor={(row) => row.id}
            isLoading={dunning.status === "loading"}
            emptyMessage={
              hasActiveFilters
                ? "No dunning attempts match the active filters."
                : "No dunning attempts recorded yet."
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
              dunning.meta
                ? {
                    page: clampedPage,
                    pageSize: limit,
                    total: dunning.meta.total,
                    totalPages: dunning.meta.totalPages,
                    hasNextPage: dunning.meta.hasNextPage,
                    hasPrevPage: dunning.meta.hasPreviousPage,
                    pageSizeOptions: PAGE_SIZE_OPTIONS,
                    disabled: dunning.isRefreshing,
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

      <BillingNotificationOutboxPanel />
    </div>
  );
}
