"use client";

import React, { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Eye, Info } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { Modal } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { useBillingExceptions } from "@/hooks/useBillingData";
import {
  BILLING_EXCEPTION_SEVERITIES,
  BILLING_EXCEPTION_SORT_FIELDS,
  BILLING_EXCEPTION_STATUSES,
  BILLING_KNOWN_EXCEPTION_CATEGORIES,
  type BillingExceptionSeverity,
  type BillingExceptionSortField,
  type BillingExceptionStatus,
  type BillingSortOrder,
} from "@/lib/api/billingContracts";
import {
  formatBillingDate,
  formatEnumLabel,
  isValidBillingUuid,
  shortBillingId,
  toIsoBoundary,
  validateBillingSearchInput,
} from "@/lib/billing/billingMapper";
import {
  validateBillingRefTokenInput,
  validateBillingSourceResourceTypeInput,
  validateBillingUpperCodeInput,
  type BillingExceptionRowViewModel,
} from "@/lib/billing/billingOperationsMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import { BillingDetailRow } from "./BillingOperationsShared";
import {
  BillingAccessRestricted,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
} from "./BillingShared";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100, 200] as const;

function ExceptionDetailModal({
  exception,
  onClose,
}: {
  exception: BillingExceptionRowViewModel;
  onClose: () => void;
}) {
  return (
    <Modal
      isOpen
      onClose={onClose}
      size="lg"
      title={`${exception.exceptionCode}: ${exception.title}`}
      description="Read-only operational exception from GET /api/platform/v1/exceptions — raw context JSON is omitted."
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
        <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Exception Record
            </h3>
            <div className="flex items-center gap-1.5">
              <BillingStatusBadge display={exception.severityDisplay} size="sm" />
              <BillingStatusBadge display={exception.statusDisplay} size="sm" />
            </div>
          </div>
          <BillingDetailRow label="Exception ID">
            <span className="font-mono break-all">{exception.id}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Code">
            <span className="font-mono font-semibold">
              {exception.exceptionCode}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Category">
            <span>{exception.categoryLabel}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Tenant ID">
            <span className="font-mono break-all">
              {exception.tenantId || "—"}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Source Resource">
            <span className="font-mono break-all">
              {exception.sourceResourceType
                ? `${exception.sourceResourceType}${
                    exception.sourceResourceId
                      ? `:${exception.sourceResourceId}`
                      : ""
                  }`
                : "—"}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Assigned Operator">
            <span className="font-mono">
              {exception.assignedTo ? shortBillingId(exception.assignedTo) : "Unassigned"}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="SLA Due At">
            <span className="font-mono">
              {formatBillingDate(exception.slaDueAt, true)}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Created At">
            <span className="font-mono">
              {formatBillingDate(exception.createdAt, true)}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Updated At">
            <span className="font-mono">
              {formatBillingDate(exception.updatedAt, true)}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Resolved At">
            <span className="font-mono">
              {formatBillingDate(exception.resolvedAt, true)}
            </span>
          </BillingDetailRow>
          <div className="pt-2 border-t border-border/60">
            <span className="text-muted-foreground block mb-0.5">
              Safe Summary
            </span>
            <p className="text-foreground">{exception.safeSummary || "—"}</p>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-2">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Allowlisted Diagnostic Tags (Raw Context Omitted)
          </h3>
          {exception.safeTags.length === 0 ? (
            <p className="text-muted-foreground">
              No allowlisted scalar diagnostics present on this exception.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {exception.safeTags.map((tag) => (
                <span
                  key={tag.key}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border bg-card font-mono text-[11px]"
                >
                  <span className="text-muted-foreground">{tag.label}:</span>
                  <span className="font-semibold text-foreground">
                    {tag.value}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function BillingExceptionsLiveView() {
  const searchParams = useSearchParams();
  const initialCategory = searchParams.get("category") ?? "BILLING_ANOMALY";
  const initialResourceType = searchParams.get("sourceResourceType") ?? "";
  const initialResourceId = searchParams.get("sourceResourceId") ?? "";
  const initialTenantId = searchParams.get("tenantId") ?? "";

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>(
    initialResourceId && !searchParams.get("category") ? "all" : initialCategory
  );
  const [severityFilter, setSeverityFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [exceptionCodeInput, setExceptionCodeInput] = useState("");
  const [tenantIdInput, setTenantIdInput] = useState(initialTenantId);
  const [sourceResourceTypeInput, setSourceResourceTypeInput] =
    useState(initialResourceType);
  const [sourceResourceIdInput, setSourceResourceIdInput] =
    useState(initialResourceId);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<BillingExceptionSortField>("createdAt");
  const [sortOrder, setSortOrder] = useState<BillingSortOrder>("desc");
  const [selectedException, setSelectedException] =
    useState<BillingExceptionRowViewModel | null>(null);

  const validationError = useMemo(() => {
    const searchErr = validateBillingSearchInput(search, "general");
    if (searchErr) return searchErr;
    const codeErr = validateBillingUpperCodeInput(
      exceptionCodeInput,
      "Exception code"
    );
    if (codeErr) return codeErr;
    const resTypeErr = validateBillingSourceResourceTypeInput(
      sourceResourceTypeInput
    );
    if (resTypeErr) return resTypeErr;
    const resIdErr = validateBillingRefTokenInput(
      sourceResourceIdInput,
      "Associated record reference"
    );
    if (resIdErr) return resIdErr;
    if (tenantIdInput.trim() && !isValidBillingUuid(tenantIdInput)) {
      return "Tenant ID filter must be a valid UUID.";
    }
    if (fromDate && toDate && fromDate > toDate) {
      return "Start date must be earlier than or equal to end date.";
    }
    return null;
  }, [
    search,
    exceptionCodeInput,
    sourceResourceTypeInput,
    sourceResourceIdInput,
    tenantIdInput,
    fromDate,
    toDate,
  ]);

  const query = useMemo(
    () => ({
      page,
      limit,
      sortBy,
      sortOrder,
      search: search.trim() || undefined,
      category: categoryFilter !== "all" ? categoryFilter : undefined,
      severity:
        severityFilter !== "all"
          ? (severityFilter as BillingExceptionSeverity)
          : undefined,
      status:
        statusFilter !== "all"
          ? (statusFilter as BillingExceptionStatus)
          : undefined,
      exceptionCode: exceptionCodeInput.trim().toUpperCase() || undefined,
      tenantId: tenantIdInput.trim().toLowerCase() || undefined,
      sourceResourceType: sourceResourceTypeInput.trim() || undefined,
      sourceResourceId: sourceResourceIdInput.trim() || undefined,
      from: toIsoBoundary(fromDate, "start"),
      to: toIsoBoundary(toDate, "end"),
    }),
    [
      page,
      limit,
      sortBy,
      sortOrder,
      search,
      categoryFilter,
      severityFilter,
      statusFilter,
      exceptionCodeInput,
      tenantIdInput,
      sourceResourceTypeInput,
      sourceResourceIdInput,
      fromDate,
      toDate,
    ]
  );

  const exceptions = useBillingExceptions(query, validationError);

  const hasActiveFilters =
    search.trim() !== "" ||
    categoryFilter !== "all" ||
    severityFilter !== "all" ||
    statusFilter !== "all" ||
    exceptionCodeInput.trim() !== "" ||
    tenantIdInput.trim() !== "" ||
    sourceResourceTypeInput.trim() !== "" ||
    sourceResourceIdInput.trim() !== "" ||
    fromDate !== "" ||
    toDate !== "";

  const resetFilters = () => {
    setSearch("");
    setCategoryFilter("BILLING_ANOMALY");
    setSeverityFilter("all");
    setStatusFilter("all");
    setExceptionCodeInput("");
    setTenantIdInput("");
    setSourceResourceTypeInput("");
    setSourceResourceIdInput("");
    setFromDate("");
    setToDate("");
    setSortBy("createdAt");
    setSortOrder("desc");
    setPage(1);
  };

  const columns: Column<BillingExceptionRowViewModel>[] = [
    {
      key: "code",
      header: "Exception",
      render: (row) => (
        <div className="min-w-0">
          <span className="font-mono font-bold text-xs text-foreground block">
            {row.exceptionCode}
          </span>
          <span className="text-[11px] text-foreground block truncate max-w-[240px]">
            {row.title}
          </span>
          <span className="text-[10px] font-mono text-muted-foreground block">
            {shortBillingId(row.id)} • {row.categoryLabel}
          </span>
        </div>
      ),
    },
    {
      key: "severity",
      header: "Severity / Status",
      render: (row) => (
        <div className="flex flex-col items-start gap-1">
          <BillingStatusBadge display={row.severityDisplay} size="sm" />
          <BillingStatusBadge display={row.statusDisplay} size="sm" />
        </div>
      ),
    },
    {
      key: "association",
      header: "Tenant / Reference",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5">
          <div>Tenant: {row.tenantId ? shortBillingId(row.tenantId) : "—"}</div>
          <div>
            Ref:{" "}
            {row.sourceResourceType
              ? `${formatEnumLabel(row.sourceResourceType)} ${shortBillingId(
                  row.sourceResourceId
                )}`
              : "—"}
          </div>
        </div>
      ),
    },
    {
      key: "diagnostics",
      header: "Safe Diagnostics",
      render: (row) =>
        row.safeTags.length > 0 ? (
          <div className="flex flex-wrap gap-1 max-w-[220px]">
            {row.safeTags.map((tag) => (
              <span
                key={tag.key}
                className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-mono text-foreground border border-border"
              >
                {tag.label}: {tag.value}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      key: "assigned",
      header: "Assigned",
      render: (row) => (
        <span className="text-[11px] font-mono text-muted-foreground">
          {row.assignedTo ? shortBillingId(row.assignedTo) : "Unassigned"}
        </span>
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
          onClick={() => setSelectedException(row)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          Inspect
        </button>
      ),
    },
  ];

  const effectiveTotalPages = exceptions.meta?.totalPages ?? 1;
  const clampedPage = Math.min(page, Math.max(1, effectiveTotalPages));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing Operational Exceptions (Read-Only)"
        description="Read-only operational exceptions from GET /api/platform/v1/exceptions with raw context JSON omitted."
        backUrl="/subscriptions/payments"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API • Read-Only
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <BillingReadOnlyNotice
        lastUpdatedAt={exceptions.lastUpdatedAt}
        isRefreshing={exceptions.isRefreshing}
        onRefresh={exceptions.permitted ? exceptions.refresh : undefined}
        note="Strictly read-only — no acknowledge, assign, escalate, resolve, dismiss, or retry controls exist in Phase 87V. Raw exception context JSON is never displayed."
      />

      {!exceptions.permitted || exceptions.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Operational Exceptions Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.exceptions]}
        />
      ) : (
        <div className="space-y-4">
          <AlertBanner variant="info" title="Category Filter Scope">
            <div className="flex items-start gap-2 text-xs">
              <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                The backend endpoint <code>GET /api/platform/v1/exceptions</code>{" "}
                accepts a single <strong>category</strong> filter at a time.
                Switch between <strong>Billing Anomaly</strong> and{" "}
                <strong>SaaS Billing Dunning</strong> (or{" "}
                <strong>All Categories</strong>) to inspect all billing-related
                records.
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
              searchPlaceholder="Search by exception code, title, or UUID..."
              searchMaxLength={160}
              hasActiveFilters={hasActiveFilters}
              onReset={resetFilters}
              filters={[
                {
                  key: "category",
                  label: "Filter exceptions by category",
                  value: categoryFilter,
                  onChange: (val) => {
                    setCategoryFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Categories" },
                    ...BILLING_KNOWN_EXCEPTION_CATEGORIES.map((cat) => ({
                      value: cat,
                      label: formatEnumLabel(cat),
                    })),
                  ],
                },
                {
                  key: "severity",
                  label: "Filter exceptions by severity",
                  value: severityFilter,
                  onChange: (val) => {
                    setSeverityFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Severities" },
                    ...BILLING_EXCEPTION_SEVERITIES.map((sev) => ({
                      value: sev,
                      label: formatEnumLabel(sev),
                    })),
                  ],
                },
                {
                  key: "status",
                  label: "Filter exceptions by status",
                  value: statusFilter,
                  onChange: (val) => {
                    setStatusFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Statuses" },
                    ...BILLING_EXCEPTION_STATUSES.map((st) => ({
                      value: st,
                      label: formatEnumLabel(st),
                    })),
                  ],
                },
                {
                  key: "sortBy",
                  label: "Sort exceptions by",
                  value: sortBy,
                  onChange: (val) => {
                    setSortBy(val as BillingExceptionSortField);
                    setPage(1);
                  },
                  options: BILLING_EXCEPTION_SORT_FIELDS.map((field) => ({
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

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2 border-t border-border/60 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Exception Code
                </span>
                <input
                  type="text"
                  value={exceptionCodeInput}
                  maxLength={64}
                  onChange={(e) => {
                    setExceptionCodeInput(e.target.value.toUpperCase());
                    setPage(1);
                  }}
                  placeholder="SAAS_PAYMENT_FAILED"
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground font-mono uppercase focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Tenant UUID
                </span>
                <input
                  type="text"
                  value={tenantIdInput}
                  onChange={(e) => {
                    setTenantIdInput(e.target.value);
                    setPage(1);
                  }}
                  placeholder="UUID"
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Resource Type
                </span>
                <input
                  type="text"
                  value={sourceResourceTypeInput}
                  onChange={(e) => {
                    setSourceResourceTypeInput(e.target.value);
                    setPage(1);
                  }}
                  placeholder="platform_payment"
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Resource ID / Ref
                </span>
                <input
                  type="text"
                  value={sourceResourceIdInput}
                  onChange={(e) => {
                    setSourceResourceIdInput(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Payment/Refund UUID"
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-muted-foreground block">
                    From
                  </span>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => {
                      setFromDate(e.target.value);
                      setPage(1);
                    }}
                    className="w-full px-1.5 py-1.5 bg-background border border-border rounded-lg text-[11px] text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-muted-foreground block">
                    To
                  </span>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => {
                      setToDate(e.target.value);
                      setPage(1);
                    }}
                    className="w-full px-1.5 py-1.5 bg-background border border-border rounded-lg text-[11px] text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                </label>
              </div>
            </div>
          </div>

          {exceptions.status === "error" && (
            <BillingErrorState
              error={exceptions.error}
              fallbackTitle="Unable to Load Billing Exceptions"
              onRetry={exceptions.refresh}
            />
          )}

          <DataTable
            columns={columns}
            data={exceptions.items}
            keyExtractor={(row) => row.id}
            isLoading={exceptions.status === "loading"}
            emptyMessage={
              hasActiveFilters
                ? "No operational exceptions match the active filters."
                : "No operational exceptions recorded."
            }
            emptyAction={
              hasActiveFilters ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
                >
                  Reset Filters
                </button>
              ) : undefined
            }
            pagination={
              exceptions.meta
                ? {
                    page: clampedPage,
                    pageSize: limit,
                    total: exceptions.meta.total,
                    totalPages: exceptions.meta.totalPages,
                    hasNextPage: exceptions.meta.hasNextPage,
                    hasPrevPage: exceptions.meta.hasPreviousPage,
                    pageSizeOptions: PAGE_SIZE_OPTIONS,
                    disabled: exceptions.isRefreshing,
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

      {selectedException && (
        <ExceptionDetailModal
          exception={selectedException}
          onClose={() => setSelectedException(null)}
        />
      )}
    </div>
  );
}
