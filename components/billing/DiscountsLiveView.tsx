"use client";

/**
 * Phase 87W — Workstream D: Live Read-Only Discounts & Promotional Codes
 *
 * Strictly backed by `GET /api/platform/v1/billing/discounts`.
 * Note:
 * - Backend endpoint requires `billing.subscriptions.read`.
 * - Dashboard route policy preserves `billing.discounts.manage` fail-closed;
 *   this hook requires both until RBAC review authorizes broadening.
 * - Zero create/edit/delete/activate/deactivate/generate/redeem/assign controls.
 */

import React, { useMemo, useState } from "react";
import { Info, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { CardSkeleton, TableSkeleton } from "@/components/ui/LoadingSkeleton";
import { useBillingDiscounts } from "@/hooks/useBillingCatalogData";
import type {
  DiscountLifecycleState,
  DiscountRowViewModel,
} from "@/lib/billing/billingCatalogMapper";
import { formatBillingDate } from "@/lib/billing/billingMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import {
  BillingCountStatCard,
  BillingStatusBreakdownChips,
} from "./BillingOperationsShared";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
} from "./BillingShared";
import { CreateDiscountAction } from "./actions/RefundAdjustmentCreditActionsPanels";

export function DiscountsLiveView() {
  const state = useBillingDiscounts();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<
    "all" | "PERCENTAGE" | "FIXED_MINOR"
  >("all");
  const [lifecycleFilter, setLifecycleFilter] = useState<
    "all" | DiscountLifecycleState
  >("all");
  const [currencyFilter, setCurrencyFilter] = useState("all");

  const availableCurrencies = useMemo(() => {
    const items = state.data?.items ?? [];
    return Array.from(
      new Set(items.map((i) => i.currency).filter((c): c is string => Boolean(c)))
    ).sort();
  }, [state.data?.items]);

  const filteredRows = useMemo(() => {
    const items = state.data?.items ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((row) => {
      if (typeFilter !== "all" && row.discountType !== typeFilter) return false;
      if (lifecycleFilter !== "all" && row.lifecycleState !== lifecycleFilter) {
        return false;
      }
      if (currencyFilter !== "all") {
        if (currencyFilter === "PERCENTAGE_NO_CURR") {
          if (row.discountType !== "PERCENTAGE") return false;
        } else if (row.currency !== currencyFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        row.code.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q)
      );
    });
  }, [state.data?.items, search, typeFilter, lifecycleFilter, currencyFilter]);

  const planNamesById = state.data?.planNamesById ?? {};

  const columns: Column<DiscountRowViewModel>[] = [
    {
      key: "code",
      header: "Promotional Code",
      render: (row) => (
        <div className="min-w-0">
          <span className="font-mono font-bold text-xs text-foreground block uppercase">
            {row.code}
          </span>
          <span className="text-[11px] text-muted-foreground block truncate max-w-xs">
            {row.name}
          </span>
        </div>
      ),
    },
    {
      key: "type",
      header: "Type & Value",
      render: (row) => (
        <div className="space-y-0.5 text-xs">
          {row.discountType === "PERCENTAGE" ? (
            <>
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                {row.valueLabel}
              </span>
              <span className="text-[10px] text-muted-foreground block font-mono">
                Percentage ({row.percentageBasisPoints} bps)
              </span>
            </>
          ) : row.fixedAmount?.isAvailable ? (
            <>
              <BillingCurrencyAmount
                amount={row.fixedAmount}
                showCodeBadge
                tone="success"
                className="font-bold"
              />
              <span className="text-[10px] text-muted-foreground block">
                Fixed amount off
              </span>
            </>
          ) : (
            <Badge variant="warning" size="sm">
              Currency missing
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: "plans",
      header: "Applicable Plans",
      render: (row) =>
        row.appliesToAllPlans ? (
          <span className="text-xs text-foreground font-medium">
            All Plans
          </span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {row.applicablePlanIds.map((pid) => (
              <span
                key={pid}
                className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-muted text-muted-foreground border border-border/60"
              >
                {planNamesById[pid] || pid}
              </span>
            ))}
          </div>
        ),
    },
    {
      key: "validity",
      header: "Validity Window",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground whitespace-nowrap">
          <div>From: {formatBillingDate(row.validFrom)}</div>
          <div>Until: {formatBillingDate(row.validUntil)}</div>
        </div>
      ),
    },
    {
      key: "redemptions",
      header: "Redemptions",
      render: (row) => (
        <div className="text-xs font-mono tabular-nums whitespace-nowrap">
          <span className="font-semibold text-foreground">
            {row.redemptionsCount.toLocaleString("en-US")}
          </span>
          <span className="text-muted-foreground">
            {" "}
            /{" "}
            {row.maxRedemptions !== null
              ? row.maxRedemptions.toLocaleString("en-US")
              : "Unlimited"}
          </span>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <BillingStatusBadge display={row.statusDisplay} size="sm" />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Discounts & Promotional Policies"
        description="Discount code directory and promotional code creation backed by /api/platform/v1/billing/discounts."
        backUrl="/subscriptions"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <CreateDiscountAction onChanged={state.refresh} />

      <BillingReadOnlyNotice
        lastUpdatedAt={state.lastUpdatedAt}
        isRefreshing={state.isRefreshing}
        onRefresh={state.permitted ? state.refresh : undefined}
        note="Existing discount codes cannot be edited or deactivated via the current backend API (TD-SA07-004). Creation requires billing.discounts.manage."
      />

      {!state.permitted || state.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Discount Policies Restricted"
          requiredPermissions={[
            BILLING_READ_PERMISSIONS.discounts,
            BILLING_READ_PERMISSIONS.discountsRouteExtraGate,
          ]}
        />
      ) : (
        <div className="space-y-5">
          {state.status === "loading" || state.status === "idle" ? (
            <div className="space-y-4" role="status" aria-label="Loading discount codes">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <CardSkeleton />
                <CardSkeleton />
                <CardSkeleton />
                <CardSkeleton />
              </div>
              <TableSkeleton rows={5} cols={6} />
            </div>
          ) : state.status === "error" ? (
            <BillingErrorState
              error={state.error}
              fallbackTitle="Unable to Load Discounts"
              onRetry={state.refresh}
            />
          ) : (
            <>
              {state.data && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                    <BillingCountStatCard
                      label="Total Discount Codes"
                      value={state.data.summary.total}
                      subtitle="All backend rows (unpaginated)"
                    />
                    <BillingCountStatCard
                      label="Currently Active"
                      value={state.data.summary.active}
                      subtitle="Eligible by date & limit"
                      tone="success"
                    />
                    <BillingCountStatCard
                      label="Scheduled"
                      value={state.data.summary.scheduled}
                      subtitle="Future validFrom"
                      tone="info"
                    />
                    <BillingCountStatCard
                      label="Expired / Exhausted"
                      value={
                        state.data.summary.expired + state.data.summary.exhausted
                      }
                      subtitle={`${state.data.summary.expired} expired • ${state.data.summary.exhausted} limit reached`}
                      tone="warning"
                    />
                    <BillingCountStatCard
                      label="Inactive"
                      value={state.data.summary.inactive}
                      subtitle="Disabled flag"
                    />
                  </div>

                  {state.data.summary.fixedByCurrency.length > 0 && (
                    <div className="p-3 rounded-xl border border-border bg-muted/20">
                      <BillingStatusBreakdownChips
                        title="Fixed-Amount Codes by Currency (Counts Only)"
                        items={state.data.summary.fixedByCurrency.map((item) => ({
                          key: item.currency,
                          label: item.currency,
                          count: item.count,
                        }))}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="p-4 bg-card border border-border rounded-xl flex flex-col md:flex-row items-stretch md:items-center gap-3 shadow-2xs">
                <div className="relative flex-1">
                  <Search
                    className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search discount code or promotion name..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-background border border-border rounded-lg text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    aria-label="Filter discounts by type"
                    value={typeFilter}
                    onChange={(e) =>
                      setTypeFilter(
                        e.target.value as "all" | "PERCENTAGE" | "FIXED_MINOR"
                      )
                    }
                    className="px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs"
                  >
                    <option value="all">All Types</option>
                    <option value="PERCENTAGE">Percentage (%)</option>
                    <option value="FIXED_MINOR">Fixed Amount</option>
                  </select>

                  <select
                    aria-label="Filter discounts by lifecycle status"
                    value={lifecycleFilter}
                    onChange={(e) =>
                      setLifecycleFilter(
                        e.target.value as "all" | DiscountLifecycleState
                      )
                    }
                    className="px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs"
                  >
                    <option value="all">All Lifecycle States</option>
                    <option value="ACTIVE">Active</option>
                    <option value="SCHEDULED">Scheduled</option>
                    <option value="EXPIRED">Expired</option>
                    <option value="EXHAUSTED">Limit Reached</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>

                  <select
                    aria-label="Filter discounts by currency"
                    value={currencyFilter}
                    onChange={(e) => setCurrencyFilter(e.target.value)}
                    className="px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs"
                  >
                    <option value="all">All Currencies</option>
                    <option value="PERCENTAGE_NO_CURR">Percentage Codes</option>
                    {availableCurrencies.map((curr) => (
                      <option key={curr} value={curr}>
                        {curr}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <DataTable
                columns={columns}
                data={filteredRows}
                keyExtractor={(row) => row.id}
                emptyMessage="No discount codes matched your filter criteria."
              />

              <AlertBanner
                variant="info"
                title="Discount Backend Contract Boundaries"
              >
                <div className="flex items-start gap-2 text-xs">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    The backend discount read endpoint returns all rows unpaginated without maximum-discount caps for percentage codes, custom eligibility rules beyond <code>applicablePlanIds</code>, or per-tenant redemption history. Values for percentage codes are converted from backend basis points (100 bps = 1%).
                  </span>
                </div>
              </AlertBanner>
            </>
          )}
        </div>
      )}
    </div>
  );
}
