"use client";

/**
 * Phase 87W — Workstream E: Live Read-Only Renewal Monitoring
 *
 * Important backend contract note:
 * - There is NO dedicated `/billing/renewals` schedule or renewal-attempt-history
 *   read endpoint in the backend (only mutation `POST /subscriptions/:tenantId/renew`).
 * - This view integrates the real read-only backend endpoints that expose renewal
 *   state:
 *   1. `GET /api/platform/v1/subscriptions` — backend-stored `currentPeriodEnd`,
 *      `trialEndsAt`, `graceEndsAt`, `autoRenew`, `cancelAtPeriodEnd`,
 *      `paymentFailureCount`, `lastPaymentFailedAt`.
 *   2. `GET /api/platform/v1/billing/dunning` — collection/dunning attempt history.
 * - Zero schedules are inferred from plan intervals.
 * - Zero renewal, cancellation, retry, or collection mutation controls exist.
 */

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Eye, Info, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { useBillingDunning } from "@/hooks/useBillingData";
import {
  BILLING_SUBSCRIPTION_STATUSES,
  type BillingPaginationMetaDto,
  type BillingSubscriptionStatus,
} from "@/lib/api/billingContracts";
import {
  mapRenewalSubscriptionRow,
  type RenewalSubscriptionRowViewModel,
} from "@/lib/billing/billingCatalogMapper";
import type { DunningRowViewModel } from "@/lib/billing/billingOperationsMapper";
import {
  formatBillingDate,
  formatEnumLabel,
  sanitizeBillingError,
  validateBillingCurrencyInput,
  validateBillingSearchInput,
  type SanitizedBillingError,
} from "@/lib/billing/billingMapper";
import {
  BILLING_READ_PERMISSIONS,
  canReadBillingSubscriptions,
} from "@/lib/billing/billingPermissions";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { billingApi } from "@/lib/api/billingApi";
import {
  getPlatformDataSourceMode,
  PlatformApiError,
} from "@/lib/api/dataSource";
import {
  platformQueryInvalidator,
  platformQueryKeys,
} from "@/lib/api/queryUtils";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
  BillingTenantIdentity,
} from "./BillingShared";

type RenewalTab =
  | "all"
  | "TRIALING"
  | "PAST_DUE"
  | "GRACE_PERIOD"
  | "CANCELLED"
  | "dunning";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export function RenewalsMonitoringLiveView() {
  const [activeTab, setActiveTab] = useState<RenewalTab>("all");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [search, setSearch] = useState("");
  const [currencyInput, setCurrencyInput] = useState("");

  // Separate direct fetch hook state for subscription renewal fields so we
  // preserve `trialEndsAt`, `graceEndsAt`, `paymentFailureCount`, `lastPaymentFailedAt`.
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingSubscriptions(can);

  const currencyError = useMemo(
    () => validateBillingCurrencyInput(currencyInput),
    [currencyInput]
  );
  const searchError = useMemo(
    () => validateBillingSearchInput(search, "general"),
    [search]
  );
  const validationError = activeTab === "dunning" ? searchError : searchError ?? currencyError;

  const subStatusParam: BillingSubscriptionStatus | undefined =
    activeTab !== "all" &&
    activeTab !== "dunning" &&
    (BILLING_SUBSCRIPTION_STATUSES as readonly string[]).includes(activeTab)
      ? (activeTab as BillingSubscriptionStatus)
      : undefined;

  const dunningQuery = useMemo(
    () => ({
      page: activeTab === "dunning" ? page : 1,
      limit: activeTab === "dunning" ? limit : 10,
      sortBy: "scheduledAt" as const,
      sortOrder: "desc" as const,
      search: activeTab === "dunning" ? search.trim() || undefined : undefined,
    }),
    [activeTab, page, limit, search]
  );
  const dunning = useBillingDunning(
    dunningQuery,
    activeTab === "dunning" ? searchError : null
  );

  const [renewalState, setRenewalState] = React.useState<{
    scopeKey: string;
    loading: boolean;
    items: RenewalSubscriptionRowViewModel[];
    meta: BillingPaginationMetaDto | null;
    error: SanitizedBillingError | null;
    lastUpdatedAt: string | null;
  }>({
    scopeKey: "inactive",
    loading: false,
    items: [],
    meta: null,
    error: null,
    lastUpdatedAt: null,
  });
  const [refreshNonce, setRefreshNonce] = useState(0);

  React.useEffect(() => {
    if (!isApiMode || !permitted) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(
          platformQueryKeys.subscriptions.all,
          prefix
        )
      ) {
        setRefreshNonce((n) => n + 1);
      }
    });
  }, [isApiMode, permitted]);

  const effectiveCurrency = currencyError
    ? undefined
    : currencyInput.trim().toUpperCase() || undefined;
  const effectiveSearch = search.trim() || undefined;

  const renewalScopeKey =
    isApiMode && isAuthenticated && permitted && activeTab !== "dunning" && !validationError
      ? `${user?.id ?? "anon"}:${activeTab}:${page}:${limit}:${effectiveCurrency ?? ""}:${effectiveSearch ?? ""}:${refreshNonce}`
      : "inactive";

  React.useEffect(() => {
    if (renewalScopeKey === "inactive") {
      return;
    }
    const controller = new AbortController();
    let active = true;

    billingApi
      .listSubscriptions(
        {
          page,
          limit,
          sortBy: "currentPeriodEnd",
          sortOrder: "asc",
          status: subStatusParam,
          currency: effectiveCurrency,
          search: effectiveSearch,
        },
        { signal: controller.signal, suppressForbiddenHandler: true }
      )
      .then(
        (res) => {
          if (!active || controller.signal.aborted) return;
          setRenewalState({
            scopeKey: renewalScopeKey,
            loading: false,
            items: res.data.items.map(mapRenewalSubscriptionRow),
            meta: res.data.meta,
            error: null,
            lastUpdatedAt: new Date().toISOString(),
          });
        },
        (err) => {
          if (
            !active ||
            controller.signal.aborted ||
            (err instanceof PlatformApiError && err.isCancelled())
          ) {
            return;
          }
          setRenewalState({
            scopeKey: renewalScopeKey,
            loading: false,
            items: [],
            meta: null,
            error: sanitizeBillingError(err),
            lastUpdatedAt: null,
          });
        }
      );

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    renewalScopeKey,
    page,
    limit,
    subStatusParam,
    effectiveCurrency,
    effectiveSearch,
  ]);

  const isRenewalLoading =
    activeTab !== "dunning" &&
    permitted &&
    !validationError &&
    renewalState.scopeKey !== renewalScopeKey;

  const subscriptionRows =
    renewalState.scopeKey === renewalScopeKey ? renewalState.items : [];
  const subscriptionMeta =
    renewalState.scopeKey === renewalScopeKey ? renewalState.meta : null;
  const subscriptionError =
    renewalState.scopeKey === renewalScopeKey ? renewalState.error : null;

  const subColumns: Column<RenewalSubscriptionRowViewModel>[] = [
    {
      key: "tenant",
      header: "Organization",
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
      header: "Plan & Cycle",
      render: (row) => (
        <div className="text-xs">
          <span className="font-mono font-semibold text-foreground block">
            {row.planId}
          </span>
          <span className="text-[11px] text-muted-foreground capitalize">
            {formatEnumLabel(row.billingCycle)}
          </span>
        </div>
      ),
    },
    {
      key: "amount",
      header: "Unit Price",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.unitPrice}
          showCodeBadge
          className="text-xs font-bold"
        />
      ),
    },
    {
      key: "status",
      header: "Status & Auto-Renew",
      render: (row) => (
        <div className="space-y-1">
          <BillingStatusBadge display={row.statusDisplay} size="sm" />
          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="text-muted-foreground">
              Auto-renew: {row.autoRenew ? "On" : "Off"}
            </span>
            {row.cancelAtPeriodEnd && (
              <Badge variant="warning" size="sm">
                Cancel at period end
              </Badge>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "dates",
      header: "Stored Period / Trial / Grace",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5 whitespace-nowrap">
          <div>Period end: {formatBillingDate(row.currentPeriodEnd)}</div>
          <div>Trial end: {formatBillingDate(row.trialEndsAt)}</div>
          <div>Grace end: {formatBillingDate(row.graceEndsAt)}</div>
        </div>
      ),
    },
    {
      key: "failures",
      header: "Payment Failures",
      render: (row) => (
        <div className="text-[11px] font-mono whitespace-nowrap">
          <span
            className={
              row.paymentFailureCount > 0
                ? "text-rose-700 dark:text-rose-300 font-bold"
                : "text-muted-foreground"
            }
          >
            {row.paymentFailureCount} failure(s)
          </span>
          {row.lastPaymentFailedAt && (
            <div className="text-muted-foreground">
              Last: {formatBillingDate(row.lastPaymentFailedAt, true)}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "inspect",
      header: "Detail",
      align: "right",
      render: (row) => (
        <Link
          href={`/subscriptions/${encodeURIComponent(row.tenantId)}`}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors whitespace-nowrap"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          Inspect
        </Link>
      ),
    },
  ];

  const dunningColumns: Column<DunningRowViewModel>[] = [
    {
      key: "tenant",
      header: "Organization",
      render: (row) => (
        <BillingTenantIdentity
          tenantId={row.tenantId}
          organizationName={row.organizationName}
          organizationSlug={row.organizationSlug}
        />
      ),
    },
    {
      key: "invoice",
      header: "Invoice",
      render: (row) => (
        <div className="text-xs">
          <span className="font-mono font-semibold text-foreground block">
            {row.invoiceNumber}
          </span>
          <BillingCurrencyAmount
            amount={row.invoiceBalanceDue}
            showCodeBadge
            className="text-[11px]"
            tone="warning"
          />
        </div>
      ),
    },
    {
      key: "attempt",
      header: "Attempt",
      render: (row) => (
        <span className="font-mono text-xs">
          #{row.attemptNumber} • {formatEnumLabel(row.channel)}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status & Outcome",
      render: (row) => (
        <div className="space-y-0.5">
          <BillingStatusBadge display={row.statusDisplay} size="sm" />
          <span className="text-[10px] text-muted-foreground block">
            {row.outcomeLabel}
          </span>
        </div>
      ),
    },
    {
      key: "dates",
      header: "Scheduled / Last / Next",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5 whitespace-nowrap">
          <div>Sched: {formatBillingDate(row.scheduledAt, true)}</div>
          <div>Last: {formatBillingDate(row.lastAttemptAt, true)}</div>
          <div>Next: {formatBillingDate(row.nextScheduledAttemptAt, true)}</div>
        </div>
      ),
    },
    {
      key: "note",
      header: "Outcome Note",
      render: (row) => (
        <span className="text-[11px] text-muted-foreground block max-w-xs break-words">
          {row.safeOutcomeMessage || "—"}
        </span>
      ),
    },
  ];

  const handleRefresh = () => {
    if (activeTab === "dunning") {
      dunning.refresh();
    } else {
      setRefreshNonce((n) => n + 1);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Renewals, Trials & Collection Monitoring"
        description="Read-only monitoring of backend-stored subscription period ends, trials, grace periods, and dunning collection attempts."
        backUrl="/subscriptions"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API • Read-Only
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <BillingReadOnlyNotice
        lastUpdatedAt={
          activeTab === "dunning"
            ? dunning.lastUpdatedAt
            : renewalState.lastUpdatedAt
        }
        isRefreshing={
          activeTab === "dunning" ? dunning.isRefreshing : isRenewalLoading
        }
        onRefresh={permitted ? handleRefresh : undefined}
        note="No manual renewal, cancellation, retry, or collection controls exist in read-only mode."
      />

      {!permitted ? (
        <BillingAccessRestricted
          title="Renewal Monitoring Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.subscriptions]}
        />
      ) : (
        <div className="space-y-5">
          <AlertBanner
            variant="info"
            title="Backend Renewal Read Contract Limitation"
          >
            <div className="flex items-start gap-2 text-xs">
              <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                The backend does not expose a dedicated renewals schedule, cancellation-pending filter, or renewal-attempt-history endpoint. Subscription rows display strictly stored timestamps (<code>currentPeriodEnd</code>, <code>trialEndsAt</code>, <code>graceEndsAt</code>, <code>autoRenew</code>, <code>cancelAtPeriodEnd</code>) with zero inferred schedules, and the Collection Attempts tab uses <code>GET /api/platform/v1/billing/dunning</code>.
              </span>
            </div>
          </AlertBanner>

          {/* Filter & Tab Bar */}
          <div className="p-4 bg-card border border-border rounded-xl space-y-3 shadow-2xs">
            <div
              role="tablist"
              aria-label="Renewal monitoring views"
              className="flex items-center gap-1.5 p-1 bg-muted rounded-lg text-xs font-semibold overflow-x-auto"
            >
              {(
                [
                  { id: "all", label: "All (By Period End)" },
                  { id: "TRIALING", label: "Trials" },
                  { id: "PAST_DUE", label: "Past Due" },
                  { id: "GRACE_PERIOD", label: "Grace Periods" },
                  { id: "CANCELLED", label: "Cancelled" },
                  { id: "dunning", label: "Collection / Dunning Attempts" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  onClick={() => {
                    setActiveTab(tab.id);
                    setPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-md whitespace-nowrap transition-colors ${
                    activeTab === tab.id
                      ? "bg-card text-foreground shadow-2xs font-bold"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder={
                    activeTab === "dunning"
                      ? "Search invoice or reference (no spaces)..."
                      : "Search organization name or tenant ID..."
                  }
                  className="w-full pl-9 pr-3 py-2 text-xs bg-background border border-border rounded-lg text-foreground placeholder:text-muted-foreground"
                />
              </div>

              {activeTab !== "dunning" && (
                <input
                  type="text"
                  maxLength={3}
                  value={currencyInput}
                  onChange={(e) => {
                    setCurrencyInput(e.target.value.toUpperCase());
                    setPage(1);
                  }}
                  placeholder="Currency (e.g. NGN)"
                  aria-label="Filter renewals by ISO-4217 currency"
                  className="w-full sm:w-44 px-3 py-2 text-xs font-mono uppercase bg-background border border-border rounded-lg text-foreground placeholder:text-muted-foreground"
                />
              )}
            </div>
          </div>

          {validationError && (
            <AlertBanner variant="warning" title="Invalid Filter Input">
              <p className="text-xs">{validationError}</p>
            </AlertBanner>
          )}

          {activeTab === "dunning" ? (
            dunning.status === "error" ? (
              <BillingErrorState
                error={dunning.error}
                fallbackTitle="Unable to Load Collection / Dunning Attempts"
                onRetry={dunning.refresh}
              />
            ) : (
              <DataTable
                columns={dunningColumns}
                data={dunning.items}
                keyExtractor={(row) => row.id}
                isLoading={dunning.status === "loading"}
                emptyMessage="No dunning collection attempts found."
                pagination={
                  dunning.meta
                    ? {
                        page: Math.min(page, Math.max(1, dunning.meta.totalPages)),
                        pageSize: limit,
                        total: dunning.meta.total,
                        totalPages: dunning.meta.totalPages,
                        hasNextPage: dunning.meta.hasNextPage,
                        hasPrevPage: dunning.meta.hasPreviousPage,
                        pageSizeOptions: PAGE_SIZE_OPTIONS,
                        disabled: dunning.isRefreshing,
                        onPageChange: setPage,
                        onPageSizeChange: (next) => {
                          setLimit(next);
                          setPage(1);
                        },
                      }
                    : undefined
                }
              />
            )
          ) : subscriptionError ? (
            <BillingErrorState
              error={subscriptionError}
              fallbackTitle="Unable to Load Subscription Renewal Records"
              onRetry={() => setRefreshNonce((n) => n + 1)}
            />
          ) : (
            <DataTable
              columns={subColumns}
              data={subscriptionRows}
              keyExtractor={(row) => row.tenantId}
              isLoading={isRenewalLoading}
              emptyMessage="No subscription records found for this renewal filter."
              pagination={
                subscriptionMeta
                  ? {
                      page: Math.min(page, Math.max(1, subscriptionMeta.totalPages)),
                      pageSize: limit,
                      total: subscriptionMeta.total,
                      totalPages: subscriptionMeta.totalPages,
                      hasNextPage: subscriptionMeta.hasNextPage,
                      hasPrevPage: subscriptionMeta.hasPreviousPage,
                      pageSizeOptions: PAGE_SIZE_OPTIONS,
                      disabled: isRenewalLoading,
                      onPageChange: setPage,
                      onPageSizeChange: (next) => {
                        setLimit(next);
                        setPage(1);
                      },
                    }
                  : undefined
              }
            />
          )}
        </div>
      )}
    </div>
  );
}
