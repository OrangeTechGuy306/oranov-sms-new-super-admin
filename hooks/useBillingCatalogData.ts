"use client";

/**
 * Phase 87W: Read-Only Billing Hooks for Analytics, Plans, Catalog,
 * Discounts & Organization Subscription Overview.
 *
 * Strictly GET-only. Reuses `usePlatformAuth`, `billingApi`, `scopeKey`
 * isolation, `AbortController`, monotonic `epochRef`, and
 * `platformQueryInvalidator` following Phase 87U/87V conventions.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { billingApi } from "@/lib/api/billingApi";
import {
  BILLING_PLAN_ID_REGEX,
  type BillingAnalyticsQuery,
  type BillingDashboardPlanDto,
  type BillingListInvoicesResponseDto,
  type BillingListPaymentsResponseDto,
  type BillingPlanStatus,
} from "@/lib/api/billingContracts";
import { resolveCanonicalPlatformPlanId } from "@/lib/api/contracts";
import {
  getPlatformDataSourceMode,
  PlatformApiError,
} from "@/lib/api/dataSource";
import {
  platformQueryInvalidator,
  platformQueryKeys,
} from "@/lib/api/queryUtils";
import {
  buildPlanSubscriptionCountsMap,
  extractEnabledDisabledEntitlementFlags,
  isTenantBoundaryMatch,
  mapBillingAnalyticsViewModel,
  mapDiscountItem,
  mapOrganizationHistoryEntry,
  mapPlanCardViewModel,
  mapPlanDetailViewModel,
  summarizeDiscountsCounts,
  type BillingAnalyticsViewModel,
  type DiscountRowViewModel,
  type OrganizationHistoryRowViewModel,
  type PlanCardViewModel,
  type PlanDetailViewModel,
} from "@/lib/billing/billingCatalogMapper";
import {
  mapBillingOverviewViewModel,
  mapInvoiceListItem,
  mapPaymentDirectoryItem,
  mapSubscriptionDetail,
  normalizeBillingUuid,
  sanitizeBillingError,
  type BillingOverviewViewModel,
  type InvoiceListRowViewModel,
  type PaymentListRowViewModel,
  type SanitizedBillingError,
  type SubscriptionDetailViewModel,
} from "@/lib/billing/billingMapper";
import {
  canReadBillingAnalytics,
  canReadBillingCatalog,
  canReadBillingDiscounts,
  canReadBillingInvoices,
  canReadBillingOverview,
  canReadBillingPayments,
  canReadBillingPlans,
  canReadBillingSubscriptionHistory,
  canReadBillingSubscriptions,
} from "@/lib/billing/billingPermissions";
import type { BillingAsyncStatus } from "./useBillingData";

interface ScopedResult<T> {
  scopeKey: string;
  status: BillingAsyncStatus;
  data: T | null;
  error: SanitizedBillingError | null;
  lastUpdatedAt: string | null;
  nonce: number;
}

function makeEmptyScoped<T>(): ScopedResult<T> {
  return {
    scopeKey: "inactive",
    status: "idle",
    data: null,
    error: null,
    lastUpdatedAt: null,
    nonce: -1,
  };
}

function isCancelledError(err: unknown): boolean {
  return err instanceof PlatformApiError && err.isCancelled();
}

function statusFromError(err: SanitizedBillingError): BillingAsyncStatus {
  if (err.isForbidden) return "forbidden";
  if (err.isNotFound) return "not_found";
  return "error";
}

function buildScope(
  isApiMode: boolean,
  authState: string,
  userId: string | undefined,
  permitted: boolean,
  extra = ""
): string {
  if (!isApiMode || authState !== "AUTHENTICATED" || !permitted) {
    return "inactive";
  }
  return `${userId ?? "anon"}:${extra}`;
}

// ─── 1. Billing Analytics Hook (`GET /analytics` + snapshot `/overview`) ─────

export interface BillingAnalyticsBundle {
  analytics: BillingAnalyticsViewModel;
  overview: BillingOverviewViewModel | null;
  overviewError: SanitizedBillingError | null;
}

export interface UseBillingAnalyticsResult {
  status: BillingAsyncStatus;
  data: BillingAnalyticsBundle | null;
  error: SanitizedBillingError | null;
  lastUpdatedAt: string | null;
  isRefreshing: boolean;
  permitted: boolean;
  refresh: () => void;
}

export function useBillingAnalytics(
  query: BillingAnalyticsQuery,
  validationError: string | null = null
): UseBillingAnalyticsResult {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingAnalytics(can);

  const effectiveQuery = useMemo<BillingAnalyticsQuery>(
    () => ({
      from: query.from || undefined,
      to: query.to || undefined,
      granularity: query.granularity ?? "month",
      timezone: query.timezone ?? "UTC",
    }),
    [query.from, query.to, query.granularity, query.timezone]
  );

  const fingerprint = JSON.stringify(effectiveQuery);
  const scopeKey = buildScope(
    isApiMode,
    authState,
    user?.id,
    permitted,
    fingerprint
  );
  const [state, setState] =
    useState<ScopedResult<BillingAnalyticsBundle>>(makeEmptyScoped);
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!isApiMode || !permitted) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(platformQueryKeys.overview(), prefix) ||
        platformQueryInvalidator.matches(
          platformQueryKeys.billing.analytics(),
          prefix
        )
      ) {
        setNonce((n) => n + 1);
      }
    });
  }, [isApiMode, permitted]);

  useEffect(() => {
    if (scopeKey === "inactive" || validationError) {
      abortRef.current?.abort();
      abortRef.current = null;
      epochRef.current += 1;
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const epoch = ++epochRef.current;

    const opts = { signal: controller.signal, suppressForbiddenHandler: true };

    Promise.allSettled([
      billingApi.getAnalytics(effectiveQuery, opts),
      billingApi.getOverview(opts),
    ]).then(([analyticsRes, overviewRes]) => {
      if (epoch !== epochRef.current || controller.signal.aborted) return;

      if (analyticsRes.status === "rejected") {
        if (isCancelledError(analyticsRes.reason)) return;
        const err = sanitizeBillingError(analyticsRes.reason);
        setState({
          scopeKey,
          status: statusFromError(err),
          data: null,
          error: err,
          lastUpdatedAt: null,
          nonce,
        });
        return;
      }

      let overview: BillingOverviewViewModel | null = null;
      let overviewError: SanitizedBillingError | null = null;
      if (overviewRes.status === "fulfilled") {
        overview = mapBillingOverviewViewModel(overviewRes.value.data);
      } else if (!isCancelledError(overviewRes.reason)) {
        overviewError = sanitizeBillingError(overviewRes.reason);
      }

      setState({
        scopeKey,
        status: "success",
        data: {
          analytics: mapBillingAnalyticsViewModel(analyticsRes.value.data),
          overview,
          overviewError,
        },
        error: null,
        lastUpdatedAt: new Date().toISOString(),
        nonce,
      });
    });

    return () => controller.abort();
  }, [scopeKey, nonce, validationError, effectiveQuery]);

  if (!permitted) {
    return {
      status: isAuthenticated ? "forbidden" : "idle",
      data: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: false,
      refresh,
    };
  }

  if (validationError) {
    return {
      status: "error",
      data: null,
      error: {
        title: "Invalid Analytics Filters",
        message: validationError,
        retryable: false,
        isForbidden: false,
        isUnauthorized: false,
        isInvalidResponse: false,
        isNotFound: false,
        isValidationError: true,
      },
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      refresh,
    };
  }

  if (state.scopeKey !== scopeKey) {
    return {
      status: "loading",
      data: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      refresh,
    };
  }

  return {
    status:
      state.nonce !== nonce && state.data === null ? "loading" : state.status,
    data: state.data,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing: state.nonce !== nonce && state.data !== null,
    permitted: true,
    refresh,
  };
}

// ─── 2. Plans Catalogue Hook ────────────────────────────────────────────────

export interface PlansCataloguePayload {
  plans: PlanCardViewModel[];
  addonsCount: number | null;
  liveCatalogCounts: {
    activePlansCount: number;
    totalPlansCount: number;
    modulesCount: number | null;
    featuresCount: number | null;
    activePlanFeatureAssociations: number | null;
  };
  warnings: string[];
}

export function useBillingPlansCatalogue(
  statusFilter: BillingPlanStatus | "all" = "all"
) {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingPlans(can);
  const canCatalog = isAuthenticated && canReadBillingCatalog(can);
  const canOverview = isAuthenticated && canReadBillingOverview(can);

  const scopeKey = buildScope(
    isApiMode,
    authState,
    user?.id,
    permitted,
    `${statusFilter}:${canCatalog ? 1 : 0}:${canOverview ? 1 : 0}`
  );

  const [state, setState] =
    useState<ScopedResult<PlansCataloguePayload>>(makeEmptyScoped);
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!isApiMode || !permitted) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(platformQueryKeys.plans.all, prefix) ||
        platformQueryInvalidator.matches(
          platformQueryKeys.billing.catalog.all,
          prefix
        )
      ) {
        setNonce((n) => n + 1);
      }
    });
  }, [isApiMode, permitted]);

  useEffect(() => {
    if (scopeKey === "inactive") {
      abortRef.current?.abort();
      abortRef.current = null;
      epochRef.current += 1;
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const epoch = ++epochRef.current;
    const opts = { signal: controller.signal, suppressForbiddenHandler: true };

    Promise.allSettled([
      billingApi.listPlans(
        statusFilter !== "all" ? { status: statusFilter } : undefined,
        opts
      ),
      billingApi.comparePlans(opts),
      billingApi.listAddons(opts),
      canCatalog ? billingApi.listModules(opts) : Promise.resolve(null),
      canCatalog ? billingApi.listFeatures(opts) : Promise.resolve(null),
      canOverview ? billingApi.getOverview(opts) : Promise.resolve(null),
    ]).then(
      ([
        plansRes,
        compareRes,
        addonsRes,
        modulesRes,
        featuresRes,
        overviewRes,
      ]) => {
        if (epoch !== epochRef.current || controller.signal.aborted) return;

        if (plansRes.status === "rejected") {
          if (isCancelledError(plansRes.reason)) return;
          const err = sanitizeBillingError(plansRes.reason);
          setState({
            scopeKey,
            status: statusFromError(err),
            data: null,
            error: err,
            lastUpdatedAt: null,
            nonce,
          });
          return;
        }

        const warnings: string[] = [];
        const compareEntries =
          compareRes.status === "fulfilled"
            ? compareRes.value.data.plans
            : (() => {
                if (
                  compareRes.status === "rejected" &&
                  !isCancelledError(compareRes.reason)
                ) {
                  warnings.push(
                    "Plan-feature comparison endpoint unavailable; feature counts omitted."
                  );
                }
                return null;
              })();

        const compareById = new Map(
          (compareEntries ?? []).map((entry) => [entry.id, entry])
        );

        const addonsCount =
          addonsRes.status === "fulfilled"
            ? addonsRes.value.data.items.length
            : null;

        const modulesCount =
          canCatalog && modulesRes.status === "fulfilled" && modulesRes.value
            ? modulesRes.value.data.items.length
            : null;
        if (
          canCatalog &&
          modulesRes.status === "rejected" &&
          !isCancelledError(modulesRes.reason)
        ) {
          warnings.push("Module catalog endpoint unavailable.");
        }

        const featuresCount =
          canCatalog && featuresRes.status === "fulfilled" && featuresRes.value
            ? featuresRes.value.data.items.length
            : null;
        if (
          canCatalog &&
          featuresRes.status === "rejected" &&
          !isCancelledError(featuresRes.reason)
        ) {
          warnings.push("Feature catalog endpoint unavailable.");
        }

        const overviewDto =
          canOverview && overviewRes.status === "fulfilled" && overviewRes.value
            ? overviewRes.value.data
            : null;
        if (
          canOverview &&
          overviewRes.status === "rejected" &&
          !isCancelledError(overviewRes.reason)
        ) {
          warnings.push(
            "Overview endpoint unavailable; associated subscription counts omitted."
          );
        }

        const subCountsMap = buildPlanSubscriptionCountsMap(overviewDto);
        const mappedPlans = plansRes.value.data.map((plan) =>
          mapPlanCardViewModel(plan, compareById.get(plan.id), subCountsMap)
        );

        const activePlanFeatureAssociations = compareEntries
          ? compareEntries.reduce(
              (sum, entry) => sum + entry.includedFeatureKeys.length,
              0
            )
          : null;

        setState({
          scopeKey,
          status: mappedPlans.length === 0 ? "empty" : "success",
          data: {
            plans: mappedPlans,
            addonsCount,
            liveCatalogCounts: {
              activePlansCount: mappedPlans.filter((p) => p.isActive).length,
              totalPlansCount: mappedPlans.length,
              modulesCount,
              featuresCount,
              activePlanFeatureAssociations,
            },
            warnings,
          },
          error: null,
          lastUpdatedAt: new Date().toISOString(),
          nonce,
        });
      }
    );

    return () => controller.abort();
  }, [scopeKey, nonce, statusFilter, canCatalog, canOverview]);

  if (!permitted) {
    return {
      status: isAuthenticated ? "forbidden" : "idle",
      data: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: false,
      canCatalog,
      canOverview,
      refresh,
    };
  }

  if (state.scopeKey !== scopeKey) {
    return {
      status: "loading",
      data: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      canCatalog,
      canOverview,
      refresh,
    };
  }

  return {
    status:
      state.nonce !== nonce && state.data === null ? "loading" : state.status,
    data: state.data,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing: state.nonce !== nonce && state.data !== null,
    permitted: true,
    canCatalog,
    canOverview,
    refresh,
  };
}

// ─── 3. Plan Detail Hook ────────────────────────────────────────────────────

export function useBillingPlanDetail(rawPlanId: string) {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingPlans(can);
  const canCatalog = isAuthenticated && canReadBillingCatalog(can);
  const canOverview = isAuthenticated && canReadBillingOverview(can);

  const resolution = resolveCanonicalPlatformPlanId(rawPlanId);
  const canonicalId = resolution.canonicalPlanId;
  const isValidId =
    canonicalId.length >= 2 &&
    canonicalId.length <= 80 &&
    BILLING_PLAN_ID_REGEX.test(canonicalId);

  const scopeKey = buildScope(
    isApiMode,
    authState,
    user?.id,
    permitted && isValidId,
    `${rawPlanId}:${canCatalog ? 1 : 0}:${canOverview ? 1 : 0}`
  );

  const [state, setState] = useState<
    ScopedResult<{ detail: PlanDetailViewModel; warnings: string[] }>
  >(makeEmptyScoped);
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (scopeKey === "inactive") {
      abortRef.current?.abort();
      abortRef.current = null;
      epochRef.current += 1;
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const epoch = ++epochRef.current;
    const opts = { signal: controller.signal, suppressForbiddenHandler: true };

    Promise.allSettled([
      billingApi.listPlans(undefined, opts),
      billingApi.comparePlans(opts),
      billingApi.listPlanVersions(canonicalId, opts),
      billingApi.listAddons(opts),
      canCatalog ? billingApi.listModules(opts) : Promise.resolve(null),
      canCatalog ? billingApi.listFeatures(opts) : Promise.resolve(null),
      canOverview ? billingApi.getOverview(opts) : Promise.resolve(null),
    ]).then(
      ([
        plansRes,
        compareRes,
        versionsRes,
        addonsRes,
        modulesRes,
        featuresRes,
        overviewRes,
      ]) => {
        if (epoch !== epochRef.current || controller.signal.aborted) return;

        if (plansRes.status === "rejected") {
          if (isCancelledError(plansRes.reason)) return;
          const err = sanitizeBillingError(plansRes.reason);
          setState({
            scopeKey,
            status: statusFromError(err),
            data: null,
            error: err,
            lastUpdatedAt: null,
            nonce,
          });
          return;
        }

        const matchedPlan = plansRes.value.data.find(
          (p) => p.id === canonicalId
        );
        if (!matchedPlan) {
          setState({
            scopeKey,
            status: "not_found",
            data: null,
            error: {
              title: "Plan Not Found",
              message: `No subscription plan with canonical identifier "${canonicalId}" was returned by GET /api/platform/v1/plans.`,
              statusCode: 404,
              retryable: false,
              isForbidden: false,
              isUnauthorized: false,
              isInvalidResponse: false,
              isNotFound: true,
              isValidationError: false,
            },
            lastUpdatedAt: null,
            nonce,
          });
          return;
        }

        const warnings: string[] = [];
        const compareEntry =
          compareRes.status === "fulfilled"
            ? compareRes.value.data.plans.find((c) => c.id === matchedPlan.id)
            : undefined;
        if (
          compareRes.status === "rejected" &&
          !isCancelledError(compareRes.reason)
        ) {
          warnings.push("Plan comparison endpoint unavailable.");
        }

        const versions =
          versionsRes.status === "fulfilled" ? versionsRes.value.data.items : [];
        if (
          versionsRes.status === "rejected" &&
          !isCancelledError(versionsRes.reason)
        ) {
          warnings.push("Plan version history endpoint unavailable.");
        }

        const addons =
          addonsRes.status === "fulfilled" ? addonsRes.value.data.items : [];
        if (
          addonsRes.status === "rejected" &&
          !isCancelledError(addonsRes.reason)
        ) {
          warnings.push("Add-ons catalog endpoint unavailable.");
        }

        const catalogModules =
          canCatalog && modulesRes.status === "fulfilled" && modulesRes.value
            ? modulesRes.value.data.items
            : null;
        if (!canCatalog) {
          warnings.push(
            "Module catalog names require modules.registry.read; showing raw module IDs."
          );
        }

        const catalogFeatures =
          canCatalog && featuresRes.status === "fulfilled" && featuresRes.value
            ? featuresRes.value.data.items
            : null;
        if (!canCatalog) {
          warnings.push(
            "Feature catalog definitions require modules.registry.read; showing raw feature references."
          );
        }

        const overviewDto =
          canOverview && overviewRes.status === "fulfilled" && overviewRes.value
            ? overviewRes.value.data
            : null;

        const detail = mapPlanDetailViewModel({
          requestedPlanId: rawPlanId,
          plan: matchedPlan,
          compareEntry,
          versions,
          addons,
          catalogFeatures,
          catalogModules,
          subscriptionCountsMap: buildPlanSubscriptionCountsMap(overviewDto),
        });

        setState({
          scopeKey,
          status: "success",
          data: { detail, warnings },
          error: null,
          lastUpdatedAt: new Date().toISOString(),
          nonce,
        });
      }
    );

    return () => controller.abort();
  }, [scopeKey, nonce, rawPlanId, canonicalId, canCatalog, canOverview]);

  if (!permitted) {
    return {
      status: isAuthenticated ? "forbidden" : "idle",
      data: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: false,
      refresh,
    };
  }

  if (!isValidId) {
    return {
      status: "invalid_id",
      data: null,
      error: {
        title: "Invalid Plan Identifier",
        message:
          "Plan identifiers must be 2–80 characters matching letters, numbers, underscores, and hyphens.",
        retryable: false,
        isForbidden: false,
        isUnauthorized: false,
        isInvalidResponse: false,
        isNotFound: false,
        isValidationError: true,
      },
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      refresh,
    };
  }

  if (state.scopeKey !== scopeKey) {
    return {
      status: "loading",
      data: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      refresh,
    };
  }

  return {
    status:
      state.nonce !== nonce && state.data === null ? "loading" : state.status,
    data: state.data,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing: state.nonce !== nonce && state.data !== null,
    permitted: true,
    refresh,
  };
}

// ─── 4. Discount Codes Hook (`GET /api/platform/v1/billing/discounts`) ────────

export interface DiscountsPayload {
  items: DiscountRowViewModel[];
  summary: ReturnType<typeof summarizeDiscountsCounts>;
  planNamesById: Record<string, string>;
}

export function useBillingDiscounts() {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingDiscounts(can);
  const scopeKey = buildScope(isApiMode, authState, user?.id, permitted);

  const [state, setState] =
    useState<ScopedResult<DiscountsPayload>>(makeEmptyScoped);
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!isApiMode || !permitted) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(
          platformQueryKeys.billing.discounts(),
          prefix
        )
      ) {
        setNonce((n) => n + 1);
      }
    });
  }, [isApiMode, permitted]);

  useEffect(() => {
    if (scopeKey === "inactive") {
      abortRef.current?.abort();
      abortRef.current = null;
      epochRef.current += 1;
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const epoch = ++epochRef.current;
    const opts = { signal: controller.signal, suppressForbiddenHandler: true };

    Promise.allSettled([
      billingApi.listDiscounts(opts),
      billingApi.listPlans(undefined, opts),
    ]).then(([discountsRes, plansRes]) => {
      if (epoch !== epochRef.current || controller.signal.aborted) return;

      if (discountsRes.status === "rejected") {
        if (isCancelledError(discountsRes.reason)) return;
        const err = sanitizeBillingError(discountsRes.reason);
        setState({
          scopeKey,
          status: statusFromError(err),
          data: null,
          error: err,
          lastUpdatedAt: null,
          nonce,
        });
        return;
      }

      const planNamesById: Record<string, string> = {};
      if (plansRes.status === "fulfilled") {
        for (const p of plansRes.value.data) {
          planNamesById[p.id] = p.name;
        }
      }

      const nowMs = Date.now();
      const items = discountsRes.value.data.items.map((row) =>
        mapDiscountItem(row, nowMs)
      );
      setState({
        scopeKey,
        status: items.length === 0 ? "empty" : "success",
        data: {
          items,
          summary: summarizeDiscountsCounts(items),
          planNamesById,
        },
        error: null,
        lastUpdatedAt: new Date().toISOString(),
        nonce,
      });
    });

    return () => controller.abort();
  }, [scopeKey, nonce]);

  if (!permitted) {
    return {
      status: isAuthenticated ? "forbidden" : "idle",
      data: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: false,
      refresh,
    };
  }

  if (state.scopeKey !== scopeKey) {
    return {
      status: "loading",
      data: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      refresh,
    };
  }

  return {
    status:
      state.nonce !== nonce && state.data === null ? "loading" : state.status,
    data: state.data,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing: state.nonce !== nonce && state.data !== null,
    permitted: true,
    refresh,
  };
}

// ─── 5. Organization Subscription Overview Hook ─────────────────────────────

export interface OrganizationSubscriptionPayload {
  detail: SubscriptionDetailViewModel;
  planSummary: BillingDashboardPlanDto | null;
  entitlements: ReturnType<typeof extractEnabledDisabledEntitlementFlags> | null;
  history: OrganizationHistoryRowViewModel[];
  historyError: SanitizedBillingError | null;
  invoices: InvoiceListRowViewModel[];
  invoicesMeta: BillingListInvoicesResponseDto["meta"] | null;
  invoicesError: SanitizedBillingError | null;
  paymentsPermitted: boolean;
  payments: PaymentListRowViewModel[];
  paymentsMeta: BillingListPaymentsResponseDto["meta"] | null;
  paymentsError: SanitizedBillingError | null;
}

export function useBillingOrganizationSubscription(
  rawOrganizationId: string,
  invoicePage = 1,
  paymentPage = 1
) {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingSubscriptions(can);
  const canHistory = isAuthenticated && canReadBillingSubscriptionHistory(can);
  const canInvoices = isAuthenticated && canReadBillingInvoices(can);
  const canPayments = isAuthenticated && canReadBillingPayments(can);

  const validOrgId = normalizeBillingUuid(rawOrganizationId);
  const scopeKey = buildScope(
    isApiMode,
    authState,
    user?.id,
    permitted && Boolean(validOrgId),
    `${validOrgId ?? "invalid"}:inv${invoicePage}:pay${paymentPage}:${canPayments ? 1 : 0}`
  );

  const [state, setState] =
    useState<ScopedResult<OrganizationSubscriptionPayload>>(makeEmptyScoped);
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (scopeKey === "inactive" || !validOrgId) {
      abortRef.current?.abort();
      abortRef.current = null;
      epochRef.current += 1;
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const epoch = ++epochRef.current;
    const opts = { signal: controller.signal, suppressForbiddenHandler: true };

    Promise.allSettled([
      billingApi.getSubscriptionDetail(validOrgId, opts),
      billingApi.listPlans(undefined, opts),
      canHistory
        ? billingApi.listSubscriptionHistory(validOrgId, opts)
        : Promise.resolve(null),
      canInvoices
        ? billingApi.listInvoices(
            { tenantId: validOrgId, page: invoicePage, limit: 10 },
            opts
          )
        : Promise.resolve(null),
      canPayments
        ? billingApi.listPayments(
            { tenantId: validOrgId, page: paymentPage, limit: 10 },
            opts
          )
        : Promise.resolve(null),
    ]).then(
      ([detailRes, plansRes, historyRes, invoicesRes, paymentsRes]) => {
        if (epoch !== epochRef.current || controller.signal.aborted) return;

        if (detailRes.status === "rejected") {
          if (isCancelledError(detailRes.reason)) return;
          const err = sanitizeBillingError(detailRes.reason);
          setState({
            scopeKey,
            status: statusFromError(err),
            data: null,
            error: err,
            lastUpdatedAt: null,
            nonce,
          });
          return;
        }

        const rawDetail = detailRes.value.data;
        // Strict tenant boundary verification (fail-closed)
        if (!isTenantBoundaryMatch(validOrgId, rawDetail.tenantId)) {
          setState({
            scopeKey,
            status: "error",
            data: null,
            error: {
              title: "Tenant Boundary Mismatch",
              message:
                "The subscription response did not match the requested organization identifier and was discarded.",
              statusCode: 502,
              retryable: false,
              isForbidden: false,
              isUnauthorized: false,
              isInvalidResponse: true,
              isNotFound: false,
              isValidationError: false,
            },
            lastUpdatedAt: null,
            nonce,
          });
          return;
        }

        const detail = mapSubscriptionDetail(rawDetail);
        const activePlanId =
          rawDetail.commercialProfile?.planId ??
          rawDetail.subscriptionState?.planId ??
          null;
        const planSummary =
          plansRes.status === "fulfilled" && activePlanId
            ? plansRes.value.data.find((p) => p.id === activePlanId) ?? null
            : null;

        const entitlements = rawDetail.subscriptionState
          ? extractEnabledDisabledEntitlementFlags({
              enabledModules: rawDetail.subscriptionState.enabledModules,
              disabledModules: rawDetail.subscriptionState.disabledModules,
              featureFlags: rawDetail.subscriptionState.featureFlags,
            })
          : null;

        let history: OrganizationHistoryRowViewModel[] = [];
        let historyError: SanitizedBillingError | null = null;
        if (canHistory && historyRes.status === "fulfilled" && historyRes.value) {
          history = historyRes.value.data.items
            .filter((entry) => isTenantBoundaryMatch(validOrgId, entry.tenantId))
            .map(mapOrganizationHistoryEntry);
        } else if (
          canHistory &&
          historyRes.status === "rejected" &&
          !isCancelledError(historyRes.reason)
        ) {
          historyError = sanitizeBillingError(historyRes.reason);
        }

        let invoices: InvoiceListRowViewModel[] = [];
        let invoicesMeta: BillingListInvoicesResponseDto["meta"] | null = null;
        let invoicesError: SanitizedBillingError | null = null;
        if (
          canInvoices &&
          invoicesRes.status === "fulfilled" &&
          invoicesRes.value
        ) {
          const filtered = invoicesRes.value.data.items.filter((row) =>
            isTenantBoundaryMatch(validOrgId, row.invoice.tenantId)
          );
          if (filtered.length !== invoicesRes.value.data.items.length) {
            invoicesError = {
              title: "Tenant Boundary Verification Warning",
              message:
                "One or more invoice records did not match this organization and were excluded.",
              retryable: false,
              isForbidden: false,
              isUnauthorized: false,
              isInvalidResponse: true,
              isNotFound: false,
              isValidationError: false,
            };
          }
          invoices = filtered.map(mapInvoiceListItem);
          invoicesMeta = invoicesRes.value.data.meta;
        } else if (
          canInvoices &&
          invoicesRes.status === "rejected" &&
          !isCancelledError(invoicesRes.reason)
        ) {
          invoicesError = sanitizeBillingError(invoicesRes.reason);
        }

        let payments: PaymentListRowViewModel[] = [];
        let paymentsMeta: BillingListPaymentsResponseDto["meta"] | null = null;
        let paymentsError: SanitizedBillingError | null = null;
        if (
          canPayments &&
          paymentsRes.status === "fulfilled" &&
          paymentsRes.value
        ) {
          const filtered = paymentsRes.value.data.items.filter((row) =>
            isTenantBoundaryMatch(validOrgId, row.tenantId)
          );
          if (filtered.length !== paymentsRes.value.data.items.length) {
            paymentsError = {
              title: "Tenant Boundary Verification Warning",
              message:
                "One or more payment records did not match this organization and were excluded.",
              retryable: false,
              isForbidden: false,
              isUnauthorized: false,
              isInvalidResponse: true,
              isNotFound: false,
              isValidationError: false,
            };
          }
          payments = filtered.map(mapPaymentDirectoryItem);
          paymentsMeta = paymentsRes.value.data.meta;
        } else if (
          canPayments &&
          paymentsRes.status === "rejected" &&
          !isCancelledError(paymentsRes.reason)
        ) {
          paymentsError = sanitizeBillingError(paymentsRes.reason);
        }

        setState({
          scopeKey,
          status: "success",
          data: {
            detail,
            planSummary,
            entitlements,
            history,
            historyError,
            invoices,
            invoicesMeta,
            invoicesError,
            paymentsPermitted: canPayments,
            payments,
            paymentsMeta,
            paymentsError,
          },
          error: null,
          lastUpdatedAt: new Date().toISOString(),
          nonce,
        });
      }
    );

    return () => controller.abort();
  }, [
    scopeKey,
    validOrgId,
    nonce,
    invoicePage,
    paymentPage,
    canHistory,
    canInvoices,
    canPayments,
  ]);

  if (!permitted) {
    return {
      status: isAuthenticated ? "forbidden" : "idle",
      data: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: false,
      refresh,
    };
  }

  if (!validOrgId) {
    return {
      status: "invalid_id",
      data: null,
      error: {
        title: "Invalid Organization Identifier",
        message:
          "Organization subscription lookups require a valid organization UUID.",
        retryable: false,
        isForbidden: false,
        isUnauthorized: false,
        isInvalidResponse: false,
        isNotFound: false,
        isValidationError: true,
      },
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      refresh,
    };
  }

  if (state.scopeKey !== scopeKey) {
    return {
      status: "loading",
      data: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      refresh,
    };
  }

  return {
    status:
      state.nonce !== nonce && state.data === null ? "loading" : state.status,
    data: state.data,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing: state.nonce !== nonce && state.data !== null,
    permitted: true,
    refresh,
  };
}
