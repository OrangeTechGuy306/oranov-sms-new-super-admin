"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, CreditCard } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import {
  useBillingOverview,
  useBillingSubscriptions,
} from "@/hooks/useBillingData";
import {
  BILLING_CYCLES,
  BILLING_SUBSCRIPTION_SORT_FIELDS,
  BILLING_SUBSCRIPTION_STATUSES,
  type BillingCycle,
  type BillingSortOrder,
  type BillingSubscriptionSortField,
  type BillingSubscriptionStatus,
} from "@/lib/api/billingContracts";
import {
  formatBillingDate,
  formatEnumLabel,
  validateBillingCurrencyInput,
  validateBillingPlanIdInput,
  validateBillingSearchInput,
  type SubscriptionListRowViewModel,
} from "@/lib/billing/billingMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import { BillingOverviewLiveSection } from "./BillingOverviewLiveSection";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
  BillingTenantIdentity,
} from "./BillingShared";
import { CreateSubscriptionAction } from "./actions/SubscriptionActionsPanels";
import { FinancialAuditTrailPanel } from "./actions/BillingOutboxAndAuditPanels";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100, 200] as const;

export function SubscriptionsHubLiveView() {
  const overview = useBillingOverview();

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [cycleFilter, setCycleFilter] = useState<string>("all");
  const [planIdInput, setPlanIdInput] = useState("");
  const [currencyInput, setCurrencyInput] = useState("");
  const [sortBy, setSortBy] =
    useState<BillingSubscriptionSortField>("updatedAt");
  const [sortOrder, setSortOrder] = useState<BillingSortOrder>("desc");

  const validationError = useMemo(() => {
    return (
      validateBillingSearchInput(search, "general") ||
      validateBillingCurrencyInput(currencyInput) ||
      validateBillingPlanIdInput(planIdInput)
    );
  }, [search, currencyInput, planIdInput]);

  const query = useMemo(
    () => ({
      page,
      limit,
      sortBy,
      sortOrder,
      search: search.trim() || undefined,
      status:
        statusFilter !== "all"
          ? (statusFilter as BillingSubscriptionStatus)
          : undefined,
      billingCycle:
        cycleFilter !== "all" ? (cycleFilter as BillingCycle) : undefined,
      planId: planIdInput.trim() || undefined,
      currency: currencyInput.trim().toUpperCase() || undefined,
    }),
    [
      page,
      limit,
      sortBy,
      sortOrder,
      search,
      statusFilter,
      cycleFilter,
      planIdInput,
      currencyInput,
    ]
  );

  const subscriptions = useBillingSubscriptions(query, validationError);

  const hasActiveFilters =
    search.trim() !== "" ||
    statusFilter !== "all" ||
    cycleFilter !== "all" ||
    planIdInput.trim() !== "" ||
    currencyInput.trim() !== "";

  const resetFilters = () => {
    setSearch("");
    setStatusFilter("all");
    setCycleFilter("all");
    setPlanIdInput("");
    setCurrencyInput("");
    setSortBy("updatedAt");
    setSortOrder("desc");
    setPage(1);
  };

  const handleRefreshAll = () => {
    if (overview.permitted) overview.refresh();
    if (subscriptions.permitted) subscriptions.refresh();
  };

  const effectiveTotalPages = subscriptions.meta?.totalPages ?? 1;
  const clampedPage = Math.min(page, Math.max(1, effectiveTotalPages));

  const columns: Column<SubscriptionListRowViewModel>[] = [
    {
      key: "organization",
      header: "Tenant Organization",
      render: (row) => (
        <BillingTenantIdentity
          tenantId={row.tenantId}
          organizationName={row.organizationName}
          organizationSlug={row.organizationSlug}
        />
      ),
    },
    {
      key: "plan",
      header: "Plan & Interval",
      render: (row) => (
        <div className="space-y-0.5 text-xs">
          <div className="font-semibold text-foreground font-mono">
            {row.planId}{" "}
            <span className="text-[10px] text-muted-foreground font-normal">
              v{row.planVersion}
            </span>
          </div>
          <div className="text-[11px] text-muted-foreground">
            {formatEnumLabel(row.billingCycle)}
          </div>
        </div>
      ),
    },
    {
      key: "price",
      header: "Unit Price",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.unitPrice}
          showCodeBadge
          className="text-xs font-semibold"
        />
      ),
    },
    {
      key: "effectiveStatus",
      header: "Effective Status",
      render: (row) => (
        <div className="space-y-1">
          <BillingStatusBadge display={row.statusDisplay} size="sm" />
          {row.effectiveStatus === null && (
            <span className="block text-[10px] text-muted-foreground">
              No active state record
            </span>
          )}
          {row.cancelAtPeriodEnd && (
            <span className="block text-[10px] text-amber-700 dark:text-amber-300 font-medium">
              Cancels at period end
            </span>
          )}
        </div>
      ),
    },
    {
      key: "orgLifecycle",
      header: "Org Lifecycle",
      render: (row) => (
        <Badge status={row.organizationLifecycleStatus.toLowerCase()} size="sm" />
      ),
    },
    {
      key: "periodEnd",
      header: "Period End",
      render: (row) => (
        <span className="font-mono text-xs text-muted-foreground">
          {formatBillingDate(row.currentPeriodEnd)}
        </span>
      ),
    },
    {
      key: "updatedAt",
      header: "Updated",
      render: (row) => (
        <span className="font-mono text-xs text-muted-foreground">
          {formatBillingDate(row.updatedAt)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "Detail",
      align: "right",
      render: (row) => (
        <Link
          href={`/subscriptions/${encodeURIComponent(row.tenantId)}`}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card text-foreground hover:bg-muted text-xs font-semibold transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
        >
          View Details
          <ArrowRight className="w-3 h-3" aria-hidden="true" />
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing Overview & Subscriptions Hub"
        description="Multi-currency billing telemetry, paginated tenant subscription profiles, and permission-gated subscription creation backed by live platform APIs."
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
        actions={
          <CreateSubscriptionAction
            onSuccess={() => handleRefreshAll()}
          />
        }
      />

      <SubscriptionNavTabs />

      <BillingReadOnlyNotice
        lastUpdatedAt={
          subscriptions.lastUpdatedAt ?? overview.lastUpdatedAt ?? null
        }
        isRefreshing={overview.isRefreshing || subscriptions.isRefreshing}
        onRefresh={handleRefreshAll}
        note="Live platform data with permission-gated non-gateway operations. Online payment gateways (Paystack, Flutterwave, Stripe) remain disabled."
      />

      {/* Section 1: Multi-Currency Billing Overview */}
      <section aria-labelledby="billing-overview-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="billing-overview-heading"
            className="text-sm font-bold text-foreground flex items-center gap-2"
          >
            <CreditCard className="w-4 h-4 text-primary" aria-hidden="true" />
            Multi-Currency Billing Overview
          </h2>
          <span className="text-[11px] text-muted-foreground font-mono">
            GET /api/platform/v1/overview
          </span>
        </div>

        <BillingOverviewLiveSection
          status={overview.status}
          data={overview.data}
          error={overview.error}
          lastUpdatedAt={overview.lastUpdatedAt}
          onRetry={overview.refresh}
        />
      </section>

      {/* Section 2: Paginated Tenant Subscriptions Directory */}
      <section
        aria-labelledby="subscriptions-directory-heading"
        className="space-y-4 pt-2 border-t border-border/70"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2
              id="subscriptions-directory-heading"
              className="text-sm font-bold text-foreground"
            >
              Tenant Subscription Profiles
            </h2>
            <p className="text-xs text-muted-foreground">
              Profiles without a <code className="font-mono text-[11px]">tenant_subscriptions</code> state row appear explicitly as{" "}
              <strong>Unconfigured</strong> (never as Active).
            </p>
          </div>
          <span className="text-[11px] text-muted-foreground font-mono">
            GET /api/platform/v1/subscriptions
          </span>
        </div>

        {!subscriptions.permitted || subscriptions.status === "forbidden" ? (
          <BillingAccessRestricted
            title="Subscription Directory Restricted"
            requiredPermissions={[BILLING_READ_PERMISSIONS.subscriptions]}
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
                searchPlaceholder="Search by tenant name, slug, plan ID, or tenant UUID..."
                searchMaxLength={160}
                hasActiveFilters={hasActiveFilters}
                onReset={resetFilters}
                filters={[
                  {
                    key: "status",
                    label: "Filter by effective status",
                    value: statusFilter,
                    onChange: (val) => {
                      setStatusFilter(val);
                      setPage(1);
                    },
                    options: [
                      { value: "all", label: "All Effective Statuses" },
                      ...BILLING_SUBSCRIPTION_STATUSES.map((st) => ({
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
                    label: "Sort subscriptions by",
                    value: sortBy,
                    onChange: (val) => {
                      setSortBy(val as BillingSubscriptionSortField);
                      setPage(1);
                    },
                    options: BILLING_SUBSCRIPTION_SORT_FIELDS.map((field) => ({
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

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-border/60 text-xs">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-muted-foreground block">
                    Plan ID Filter
                  </span>
                  <input
                    type="text"
                    value={planIdInput}
                    maxLength={80}
                    onChange={(e) => {
                      setPlanIdInput(e.target.value);
                      setPage(1);
                    }}
                    placeholder="e.g. plan_standard"
                    className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground font-mono placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                </label>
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
              </div>
            </div>

            {subscriptions.status === "error" && (
              <BillingErrorState
                error={subscriptions.error}
                fallbackTitle="Unable to Load Subscriptions"
                onRetry={subscriptions.refresh}
              />
            )}

            <DataTable
              columns={columns}
              data={subscriptions.items}
              keyExtractor={(row) => row.tenantId}
              isLoading={subscriptions.status === "loading"}
              emptyMessage={
                hasActiveFilters
                  ? "No subscription profiles match the active filters."
                  : "No subscription profiles have been created yet."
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
                subscriptions.meta
                  ? {
                      page: clampedPage,
                      pageSize: limit,
                      total: subscriptions.meta.total,
                      totalPages: subscriptions.meta.totalPages,
                      hasNextPage: subscriptions.meta.hasNextPage,
                      hasPrevPage: subscriptions.meta.hasPreviousPage,
                      pageSizeOptions: PAGE_SIZE_OPTIONS,
                      disabled: subscriptions.isRefreshing,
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
      </section>

      <FinancialAuditTrailPanel
        defaultResourceType="tenant_subscription"
        title="Financial Audit Trail (Subscriptions, Invoices & Payments)"
      />
    </div>
  );
}
