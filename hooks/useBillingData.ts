"use client";

/**
 * Phase 87U: Auth-Aware, Permission-Gated, Strictly Read-Only Billing Hooks
 *
 * Guarantees:
 * - Zero stale tenant/billing data across account, session, or permission changes
 *   via `scopeKey` isolation and `AbortController` + monotonic `epochRef`.
 * - Every hook checks the exact backend permission independently (never relies
 *   solely on sidebar hiding or route guards).
 * - Zero duplicate requests on unchanged filters and zero mock fallbacks on error.
 * - Subscribes to `platformQueryInvalidator` for explicit cache refreshes.
 * - Zero billing mutation calls.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { billingApi } from "@/lib/api/billingApi";
import type {
  BillingListAdjustmentsQuery,
  BillingListCreditNotesQuery,
  BillingListDunningQuery,
  BillingListExceptionsQuery,
  BillingListInvoicesQuery,
  BillingListPaymentsQuery,
  BillingListRefundsQuery,
  BillingListSubscriptionsQuery,
  BillingListWebhooksQuery,
  BillingPaginationMetaDto,
  BillingPaymentsPaginationMetaDto,
  BillingReconciliationQuery,
} from "@/lib/api/billingContracts";
import type { PlatformApiResponse } from "@/lib/api/contracts";
import {
  getPlatformDataSourceMode,
  PlatformApiError,
} from "@/lib/api/dataSource";
import {
  platformQueryInvalidator,
  platformQueryKeys,
  type PlatformQueryKey,
} from "@/lib/api/queryUtils";
import {
  isValidBillingUuid,
  mapBillingOverviewViewModel,
  mapInvoiceDetail,
  mapInvoiceListItem,
  mapPaymentDetail,
  mapPaymentDirectoryItem,
  mapSubscriptionDetail,
  mapSubscriptionListItem,
  normalizeBillingUuid,
  sanitizeBillingError,
  type BillingOverviewViewModel,
  type InvoiceDetailViewModel,
  type InvoiceListRowViewModel,
  type PaymentDetailViewModel,
  type PaymentListRowViewModel,
  type SanitizedBillingError,
  type SubscriptionDetailViewModel,
  type SubscriptionListRowViewModel,
} from "@/lib/billing/billingMapper";
import {
  mapAdjustmentItem,
  mapBillingExceptionItem,
  mapCreditNoteItem,
  mapDunningItem,
  mapReconciliationViewModel,
  mapRefundItem,
  mapWebhookEventItem,
  type AdjustmentRowViewModel,
  type BillingExceptionRowViewModel,
  type CreditNoteRowViewModel,
  type DunningRowViewModel,
  type ReconciliationViewModel,
  type RefundRowViewModel,
  type WebhookEventRowViewModel,
} from "@/lib/billing/billingOperationsMapper";
import {
  canReadBillingAdjustments,
  canReadBillingCreditNotes,
  canReadBillingDunning,
  canReadBillingExceptions,
  canReadBillingInvoices,
  canReadBillingOverview,
  canReadBillingPayments,
  canReadBillingReconciliation,
  canReadBillingRefunds,
  canReadBillingSubscriptions,
  canReadBillingWebhooks,
  type BillingPermissionCheck,
} from "@/lib/billing/billingPermissions";

export type BillingAsyncStatus =
  | "idle"
  | "loading"
  | "success"
  | "empty"
  | "forbidden"
  | "not_found"
  | "invalid_id"
  | "error";

interface ScopedState<T> {
  scopeKey: string;
  status: BillingAsyncStatus;
  data: T | null;
  error: SanitizedBillingError | null;
  lastUpdatedAt: string | null;
  requestNonce: number;
}

function makeInitialState<T>(): ScopedState<T> {
  return {
    scopeKey: "inactive",
    status: "idle",
    data: null,
    error: null,
    lastUpdatedAt: null,
    requestNonce: -1,
  };
}

function useDebouncedValue(raw: string, delayMs = 300): string {
  const [debounced, setDebounced] = useState(raw);
  useEffect(() => {
    if (raw === "") {
      return;
    }
    const handle = setTimeout(() => setDebounced(raw), delayMs);
    return () => clearTimeout(handle);
  }, [raw, delayMs]);
  return raw === "" ? "" : debounced;
}

function isCancelledError(error: unknown): boolean {
  return error instanceof PlatformApiError && error.isCancelled();
}

function deriveStatusFromError(error: SanitizedBillingError): BillingAsyncStatus {
  if (error.isForbidden) return "forbidden";
  if (error.isNotFound) return "not_found";
  return "error";
}

function buildAuthScope(
  isApiMode: boolean,
  authState: string,
  userId: string | undefined,
  permitted: boolean,
  extra = ""
): string {
  if (!isApiMode || authState !== "AUTHENTICATED" || !permitted) {
    return "inactive";
  }
  return `${userId ?? "anon"}:${permitted ? 1 : 0}:${extra}`;
}

// ─── 1. Billing Overview Hook (`GET /api/platform/v1/overview`) ───────────────

export interface UseBillingOverviewResult {
  status: BillingAsyncStatus;
  data: BillingOverviewViewModel | null;
  error: SanitizedBillingError | null;
  lastUpdatedAt: string | null;
  isRefreshing: boolean;
  permitted: boolean;
  refresh: () => void;
}

export function useBillingOverview(): UseBillingOverviewResult {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingOverview(can);
  const scopeKey = buildAuthScope(isApiMode, authState, user?.id, permitted);

  const [state, setState] = useState<ScopedState<BillingOverviewViewModel>>(
    makeInitialState
  );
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
          platformQueryKeys.billing.overview(),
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

    billingApi
      .getOverview({
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (res) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          const mapped = mapBillingOverviewViewModel(res.data);
          setState({
            scopeKey,
            status: mapped.currencyMode === "empty" ? "empty" : "success",
            data: mapped,
            error: null,
            lastUpdatedAt: new Date().toISOString(),
            requestNonce: nonce,
          });
        },
        (err) => {
          if (
            epoch !== epochRef.current ||
            controller.signal.aborted ||
            isCancelledError(err)
          ) {
            return;
          }
          const sanitized = sanitizeBillingError(err);
          setState({
            scopeKey,
            status: deriveStatusFromError(sanitized),
            data: null,
            error: sanitized,
            lastUpdatedAt: null,
            requestNonce: nonce,
          });
        }
      );

    return () => {
      controller.abort();
    };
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

  const isRefreshing = state.requestNonce !== nonce && state.data !== null;
  const effectiveStatus: BillingAsyncStatus =
    state.requestNonce !== nonce && state.data === null
      ? "loading"
      : state.status;

  return {
    status: effectiveStatus,
    data: state.data,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing,
    permitted: true,
    refresh,
  };
}

// ─── 2. Subscriptions List Hook (`GET /api/platform/v1/subscriptions`) ───────

export interface UseBillingSubscriptionsResult {
  status: BillingAsyncStatus;
  items: SubscriptionListRowViewModel[];
  meta: BillingPaginationMetaDto | null;
  error: SanitizedBillingError | null;
  lastUpdatedAt: string | null;
  isRefreshing: boolean;
  permitted: boolean;
  refresh: () => void;
}

interface SubscriptionsListPayload {
  items: SubscriptionListRowViewModel[];
  meta: BillingPaginationMetaDto;
}

export function useBillingSubscriptions(
  query: BillingListSubscriptionsQuery,
  validationError: string | null = null
): UseBillingSubscriptionsResult {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingSubscriptions(can);
  const {
    page,
    limit,
    sortBy,
    sortOrder,
    tenantId,
    status,
    planId,
    billingCycle,
    currency,
    from,
    to,
    search,
  } = query;
  const debouncedSearch = useDebouncedValue(search ?? "", 300);

  const effectiveQuery = useMemo<BillingListSubscriptionsQuery>(
    () => ({
      page,
      limit,
      sortBy,
      sortOrder,
      tenantId,
      status,
      planId,
      billingCycle,
      currency,
      from,
      to,
      search: debouncedSearch || undefined,
    }),
    [
      page,
      limit,
      sortBy,
      sortOrder,
      tenantId,
      status,
      planId,
      billingCycle,
      currency,
      from,
      to,
      debouncedSearch,
    ]
  );

  const queryFingerprint = JSON.stringify(effectiveQuery);
  const scopeKey = buildAuthScope(
    isApiMode,
    authState,
    user?.id,
    permitted,
    queryFingerprint
  );
  const userScopePrefix = `${user?.id ?? "anon"}:${permitted ? 1 : 0}:`;

  const [state, setState] = useState<ScopedState<SubscriptionsListPayload>>(
    makeInitialState
  );
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!isApiMode || !permitted) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(
          platformQueryKeys.subscriptions.all,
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

    billingApi
      .listSubscriptions(effectiveQuery, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (res) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          const mapped = res.data.items.map(mapSubscriptionListItem);
          setState({
            scopeKey,
            status: mapped.length === 0 ? "empty" : "success",
            data: { items: mapped, meta: res.data.meta },
            error: null,
            lastUpdatedAt: new Date().toISOString(),
            requestNonce: nonce,
          });
        },
        (err) => {
          if (
            epoch !== epochRef.current ||
            controller.signal.aborted ||
            isCancelledError(err)
          ) {
            return;
          }
          const sanitized = sanitizeBillingError(err);
          setState({
            scopeKey,
            status: deriveStatusFromError(sanitized),
            data: null,
            error: sanitized,
            lastUpdatedAt: null,
            requestNonce: nonce,
          });
        }
      );

    return () => controller.abort();
  }, [scopeKey, nonce, validationError, effectiveQuery]);

  if (!permitted) {
    return {
      status: isAuthenticated ? "forbidden" : "idle",
      items: [],
      meta: null,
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
      items: [],
      meta: null,
      error: {
        title: "Invalid Filter Input",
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

  const sameUser = state.scopeKey.startsWith(userScopePrefix);
  const sameScope = state.scopeKey === scopeKey;

  if (!sameUser) {
    return {
      status: "loading",
      items: [],
      meta: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      refresh,
    };
  }

  if (!sameScope || state.requestNonce !== nonce) {
    return {
      status: state.data ? state.status : "loading",
      items: state.data?.items ?? [],
      meta: state.data?.meta ?? null,
      error: null,
      lastUpdatedAt: state.lastUpdatedAt,
      isRefreshing: Boolean(state.data),
      permitted: true,
      refresh,
    };
  }

  return {
    status: state.status,
    items: state.data?.items ?? [],
    meta: state.data?.meta ?? null,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing: false,
    permitted: true,
    refresh,
  };
}

// ─── 3. Subscription Detail Hook (`GET /api/platform/v1/subscriptions/:id`) ──

export interface UseBillingSubscriptionDetailResult {
  status: BillingAsyncStatus;
  data: SubscriptionDetailViewModel | null;
  error: SanitizedBillingError | null;
  lastUpdatedAt: string | null;
  isRefreshing: boolean;
  permitted: boolean;
  refresh: () => void;
}

export function useBillingSubscriptionDetail(
  rawTenantId: string
): UseBillingSubscriptionDetailResult {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingSubscriptions(can);
  const validTenantId = normalizeBillingUuid(rawTenantId);
  const scopeKey = buildAuthScope(
    isApiMode,
    authState,
    user?.id,
    permitted,
    validTenantId ?? "invalid"
  );

  const [state, setState] = useState<ScopedState<SubscriptionDetailViewModel>>(
    makeInitialState
  );
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (scopeKey === "inactive" || !validTenantId) {
      abortRef.current?.abort();
      abortRef.current = null;
      epochRef.current += 1;
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const epoch = ++epochRef.current;

    billingApi
      .getSubscriptionDetail(validTenantId, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (res) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          setState({
            scopeKey,
            status: "success",
            data: mapSubscriptionDetail(res.data),
            error: null,
            lastUpdatedAt: new Date().toISOString(),
            requestNonce: nonce,
          });
        },
        (err) => {
          if (
            epoch !== epochRef.current ||
            controller.signal.aborted ||
            isCancelledError(err)
          ) {
            return;
          }
          const sanitized = sanitizeBillingError(err);
          setState({
            scopeKey,
            status: deriveStatusFromError(sanitized),
            data: null,
            error: sanitized,
            lastUpdatedAt: null,
            requestNonce: nonce,
          });
        }
      );

    return () => controller.abort();
  }, [scopeKey, validTenantId, nonce]);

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

  if (!validTenantId) {
    return {
      status: "invalid_id",
      data: null,
      error: {
        title: "Invalid Tenant Identifier",
        message:
          "Subscription detail lookups require a valid tenant UUID matching GET /api/platform/v1/subscriptions/:tenantId.",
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
      state.requestNonce !== nonce && state.data === null
        ? "loading"
        : state.status,
    data: state.data,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing: state.requestNonce !== nonce && state.data !== null,
    permitted: true,
    refresh,
  };
}

// ─── 4. Invoices List Hook (`GET /api/platform/v1/billing/invoices`) ─────────

export interface UseBillingInvoicesResult {
  status: BillingAsyncStatus;
  items: InvoiceListRowViewModel[];
  meta: BillingPaginationMetaDto | null;
  error: SanitizedBillingError | null;
  lastUpdatedAt: string | null;
  isRefreshing: boolean;
  permitted: boolean;
  refresh: () => void;
}

interface InvoicesListPayload {
  items: InvoiceListRowViewModel[];
  meta: BillingPaginationMetaDto;
}

export function useBillingInvoices(
  query: BillingListInvoicesQuery,
  validationError: string | null = null
): UseBillingInvoicesResult {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingInvoices(can);
  const {
    page,
    limit,
    sortBy,
    sortOrder,
    invoiceId,
    tenantId,
    status,
    billingCycle,
    currency,
    from,
    to,
    search,
  } = query;
  const debouncedSearch = useDebouncedValue(search ?? "", 300);

  const effectiveQuery = useMemo<BillingListInvoicesQuery>(
    () => ({
      page,
      limit,
      sortBy,
      sortOrder,
      invoiceId,
      tenantId,
      status,
      billingCycle,
      currency,
      from,
      to,
      search: debouncedSearch || undefined,
    }),
    [
      page,
      limit,
      sortBy,
      sortOrder,
      invoiceId,
      tenantId,
      status,
      billingCycle,
      currency,
      from,
      to,
      debouncedSearch,
    ]
  );

  const queryFingerprint = JSON.stringify(effectiveQuery);
  const scopeKey = buildAuthScope(
    isApiMode,
    authState,
    user?.id,
    permitted,
    queryFingerprint
  );
  const userScopePrefix = `${user?.id ?? "anon"}:${permitted ? 1 : 0}:`;

  const [state, setState] = useState<ScopedState<InvoicesListPayload>>(
    makeInitialState
  );
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!isApiMode || !permitted) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(
          platformQueryKeys.billing.invoices.all,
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

    billingApi
      .listInvoices(effectiveQuery, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (res) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          const mapped = res.data.items.map(mapInvoiceListItem);
          setState({
            scopeKey,
            status: mapped.length === 0 ? "empty" : "success",
            data: { items: mapped, meta: res.data.meta },
            error: null,
            lastUpdatedAt: new Date().toISOString(),
            requestNonce: nonce,
          });
        },
        (err) => {
          if (
            epoch !== epochRef.current ||
            controller.signal.aborted ||
            isCancelledError(err)
          ) {
            return;
          }
          const sanitized = sanitizeBillingError(err);
          setState({
            scopeKey,
            status: deriveStatusFromError(sanitized),
            data: null,
            error: sanitized,
            lastUpdatedAt: null,
            requestNonce: nonce,
          });
        }
      );

    return () => controller.abort();
  }, [scopeKey, nonce, validationError, effectiveQuery]);

  if (!permitted) {
    return {
      status: isAuthenticated ? "forbidden" : "idle",
      items: [],
      meta: null,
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
      items: [],
      meta: null,
      error: {
        title: "Invalid Filter Input",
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

  const sameUser = state.scopeKey.startsWith(userScopePrefix);
  const sameScope = state.scopeKey === scopeKey;

  if (!sameUser) {
    return {
      status: "loading",
      items: [],
      meta: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      refresh,
    };
  }

  if (!sameScope || state.requestNonce !== nonce) {
    return {
      status: state.data ? state.status : "loading",
      items: state.data?.items ?? [],
      meta: state.data?.meta ?? null,
      error: null,
      lastUpdatedAt: state.lastUpdatedAt,
      isRefreshing: Boolean(state.data),
      permitted: true,
      refresh,
    };
  }

  return {
    status: state.status,
    items: state.data?.items ?? [],
    meta: state.data?.meta ?? null,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing: false,
    permitted: true,
    refresh,
  };
}

// ─── 5. Lazy Invoice Detail Hook (`GET /api/platform/v1/billing/invoices/:id`) ─

export function useBillingInvoiceDetail(invoiceId: string | null) {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingInvoices(can);
  const validId = invoiceId && isValidBillingUuid(invoiceId)
    ? invoiceId.trim().toLowerCase()
    : null;
  const scopeKey = validId
    ? buildAuthScope(isApiMode, authState, user?.id, permitted, validId)
    : "inactive";

  const [state, setState] = useState<ScopedState<InvoiceDetailViewModel>>(
    makeInitialState
  );
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (scopeKey === "inactive" || !validId) {
      epochRef.current += 1;
      return;
    }

    const controller = new AbortController();
    const epoch = ++epochRef.current;

    billingApi
      .getInvoiceDetail(validId, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (res) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          setState({
            scopeKey,
            status: "success",
            data: mapInvoiceDetail(res.data),
            error: null,
            lastUpdatedAt: new Date().toISOString(),
            requestNonce: nonce,
          });
        },
        (err) => {
          if (
            epoch !== epochRef.current ||
            controller.signal.aborted ||
            isCancelledError(err)
          ) {
            return;
          }
          const sanitized = sanitizeBillingError(err);
          setState({
            scopeKey,
            status: deriveStatusFromError(sanitized),
            data: null,
            error: sanitized,
            lastUpdatedAt: null,
            requestNonce: nonce,
          });
        }
      );

    return () => controller.abort();
  }, [scopeKey, validId, nonce]);

  if (!invoiceId) {
    return { status: "idle" as BillingAsyncStatus, data: null, error: null, refresh };
  }
  if (!permitted) {
    return {
      status: (isAuthenticated ? "forbidden" : "idle") as BillingAsyncStatus,
      data: null,
      error: null,
      refresh,
    };
  }
  if (!validId) {
    return {
      status: "invalid_id" as BillingAsyncStatus,
      data: null,
      error: {
        title: "Invalid Invoice Identifier",
        message: "Invoice detail lookup requires a valid UUID.",
        retryable: false,
        isForbidden: false,
        isUnauthorized: false,
        isInvalidResponse: false,
        isNotFound: false,
        isValidationError: true,
      },
      refresh,
    };
  }
  if (state.scopeKey !== scopeKey || (state.requestNonce !== nonce && !state.data)) {
    return { status: "loading" as BillingAsyncStatus, data: null, error: null, refresh };
  }
  return {
    status: state.status,
    data: state.data,
    error: state.error,
    refresh,
  };
}

// ─── 6. Payments List Hook (`GET /api/platform/v1/billing/payments`) ─────────

export interface UseBillingPaymentsResult {
  status: BillingAsyncStatus;
  items: PaymentListRowViewModel[];
  meta: BillingPaymentsPaginationMetaDto | null;
  error: SanitizedBillingError | null;
  lastUpdatedAt: string | null;
  isRefreshing: boolean;
  permitted: boolean;
  refresh: () => void;
}

interface PaymentsListPayload {
  items: PaymentListRowViewModel[];
  meta: BillingPaymentsPaginationMetaDto;
}

export function useBillingPayments(
  query: BillingListPaymentsQuery,
  validationError: string | null = null
): UseBillingPaymentsResult {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingPayments(can);
  const {
    page,
    limit,
    sortBy,
    sortOrder,
    paymentId,
    invoiceId,
    tenantId,
    providerReference,
    provider,
    status,
    currency,
    from,
    to,
    initState,
    outcomeClassification,
    recoveryState,
    outcomeUnknownOnly,
    staleOnly,
    hasOpenException,
    hasActiveRecoveryLease,
    search,
  } = query;
  const debouncedSearch = useDebouncedValue(search ?? "", 300);

  const effectiveQuery = useMemo<BillingListPaymentsQuery>(
    () => ({
      page,
      limit,
      sortBy,
      sortOrder,
      paymentId,
      invoiceId,
      tenantId,
      providerReference,
      provider,
      status,
      currency,
      from,
      to,
      initState,
      outcomeClassification,
      recoveryState,
      outcomeUnknownOnly,
      staleOnly,
      hasOpenException,
      hasActiveRecoveryLease,
      search: debouncedSearch || undefined,
    }),
    [
      page,
      limit,
      sortBy,
      sortOrder,
      paymentId,
      invoiceId,
      tenantId,
      providerReference,
      provider,
      status,
      currency,
      from,
      to,
      initState,
      outcomeClassification,
      recoveryState,
      outcomeUnknownOnly,
      staleOnly,
      hasOpenException,
      hasActiveRecoveryLease,
      debouncedSearch,
    ]
  );

  const queryFingerprint = JSON.stringify(effectiveQuery);
  const scopeKey = buildAuthScope(
    isApiMode,
    authState,
    user?.id,
    permitted,
    queryFingerprint
  );
  const userScopePrefix = `${user?.id ?? "anon"}:${permitted ? 1 : 0}:`;

  const [state, setState] = useState<ScopedState<PaymentsListPayload>>(
    makeInitialState
  );
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!isApiMode || !permitted) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(
          platformQueryKeys.billing.payments.all,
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

    billingApi
      .listPayments(effectiveQuery, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (res) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          const mapped = res.data.items.map(mapPaymentDirectoryItem);
          setState({
            scopeKey,
            status: mapped.length === 0 ? "empty" : "success",
            data: { items: mapped, meta: res.data.meta },
            error: null,
            lastUpdatedAt: new Date().toISOString(),
            requestNonce: nonce,
          });
        },
        (err) => {
          if (
            epoch !== epochRef.current ||
            controller.signal.aborted ||
            isCancelledError(err)
          ) {
            return;
          }
          const sanitized = sanitizeBillingError(err);
          setState({
            scopeKey,
            status: deriveStatusFromError(sanitized),
            data: null,
            error: sanitized,
            lastUpdatedAt: null,
            requestNonce: nonce,
          });
        }
      );

    return () => controller.abort();
  }, [scopeKey, nonce, validationError, effectiveQuery]);

  if (!permitted) {
    return {
      status: isAuthenticated ? "forbidden" : "idle",
      items: [],
      meta: null,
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
      items: [],
      meta: null,
      error: {
        title: "Invalid Filter Input",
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

  const sameUser = state.scopeKey.startsWith(userScopePrefix);
  const sameScope = state.scopeKey === scopeKey;

  if (!sameUser) {
    return {
      status: "loading",
      items: [],
      meta: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      refresh,
    };
  }

  if (!sameScope || state.requestNonce !== nonce) {
    return {
      status: state.data ? state.status : "loading",
      items: state.data?.items ?? [],
      meta: state.data?.meta ?? null,
      error: null,
      lastUpdatedAt: state.lastUpdatedAt,
      isRefreshing: Boolean(state.data),
      permitted: true,
      refresh,
    };
  }

  return {
    status: state.status,
    items: state.data?.items ?? [],
    meta: state.data?.meta ?? null,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing: false,
    permitted: true,
    refresh,
  };
}

// ─── 7. Lazy Payment Detail Hook (`GET /api/platform/v1/billing/payments/:id`)

export function useBillingPaymentDetail(paymentId: string | null) {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingPayments(can);
  const validId = paymentId && isValidBillingUuid(paymentId)
    ? paymentId.trim().toLowerCase()
    : null;
  const scopeKey = validId
    ? buildAuthScope(isApiMode, authState, user?.id, permitted, validId)
    : "inactive";

  const [state, setState] = useState<ScopedState<PaymentDetailViewModel>>(
    makeInitialState
  );
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (scopeKey === "inactive" || !validId) {
      epochRef.current += 1;
      return;
    }

    const controller = new AbortController();
    const epoch = ++epochRef.current;

    billingApi
      .getPaymentDetail(validId, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (res) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          setState({
            scopeKey,
            status: "success",
            data: mapPaymentDetail(res.data),
            error: null,
            lastUpdatedAt: new Date().toISOString(),
            requestNonce: nonce,
          });
        },
        (err) => {
          if (
            epoch !== epochRef.current ||
            controller.signal.aborted ||
            isCancelledError(err)
          ) {
            return;
          }
          const sanitized = sanitizeBillingError(err);
          setState({
            scopeKey,
            status: deriveStatusFromError(sanitized),
            data: null,
            error: sanitized,
            lastUpdatedAt: null,
            requestNonce: nonce,
          });
        }
      );

    return () => controller.abort();
  }, [scopeKey, validId, nonce]);

  if (!paymentId) {
    return { status: "idle" as BillingAsyncStatus, data: null, error: null, refresh };
  }
  if (!permitted) {
    return {
      status: (isAuthenticated ? "forbidden" : "idle") as BillingAsyncStatus,
      data: null,
      error: null,
      refresh,
    };
  }
  if (!validId) {
    return {
      status: "invalid_id" as BillingAsyncStatus,
      data: null,
      error: {
        title: "Invalid Payment Identifier",
        message: "Payment detail lookup requires a valid UUID.",
        retryable: false,
        isForbidden: false,
        isUnauthorized: false,
        isInvalidResponse: false,
        isNotFound: false,
        isValidationError: true,
      },
      refresh,
    };
  }
  if (state.scopeKey !== scopeKey || (state.requestNonce !== nonce && !state.data)) {
    return { status: "loading" as BillingAsyncStatus, data: null, error: null, refresh };
  }
  return {
    status: state.status,
    data: state.data,
    error: state.error,
    refresh,
  };
}

// ─── Phase 87V: Shared Scoped Read-Only Query Hook Helper ────────────────────

export interface UseBillingListResult<TItem, TMeta = BillingPaymentsPaginationMetaDto> {
  status: BillingAsyncStatus;
  items: TItem[];
  meta: TMeta | null;
  error: SanitizedBillingError | null;
  lastUpdatedAt: string | null;
  isRefreshing: boolean;
  permitted: boolean;
  refresh: () => void;
}

interface ScopedListPayload<TItem, TMeta> {
  items: TItem[];
  meta: TMeta;
}

function useScopedBillingList<TDto, TItem, TMeta>(params: {
  queryFingerprint: string;
  permissionCheck: (can: BillingPermissionCheck) => boolean;
  invalidationKey: PlatformQueryKey;
  validationError: string | null;
  fetcher: (signal: AbortSignal) => Promise<PlatformApiResponse<{ items: TDto[]; meta: TMeta }>>;
  mapper: (dto: TDto) => TItem;
}): UseBillingListResult<TItem, TMeta> {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const {
    queryFingerprint,
    permissionCheck,
    invalidationKey,
    validationError,
    fetcher,
    mapper,
  } = params;
  const permitted = isAuthenticated && permissionCheck(can);
  const scopeKey = buildAuthScope(
    isApiMode,
    authState,
    user?.id,
    permitted,
    queryFingerprint
  );
  const userScopePrefix = `${user?.id ?? "anon"}:${permitted ? 1 : 0}:`;

  const [state, setState] = useState<ScopedState<ScopedListPayload<TItem, TMeta>>>(
    makeInitialState
  );
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const fetcherRef = useRef(fetcher);
  const mapperRef = useRef(mapper);

  useEffect(() => {
    fetcherRef.current = fetcher;
    mapperRef.current = mapper;
  });

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!isApiMode || !permitted) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (platformQueryInvalidator.matches(invalidationKey, prefix)) {
        setNonce((n) => n + 1);
      }
    });
  }, [isApiMode, permitted, invalidationKey]);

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

    fetcherRef.current(controller.signal).then(
      (res) => {
        if (epoch !== epochRef.current || controller.signal.aborted) return;
        const mapped = res.data.items.map(mapperRef.current);
        setState({
          scopeKey,
          status: mapped.length === 0 ? "empty" : "success",
          data: { items: mapped, meta: res.data.meta },
          error: null,
          lastUpdatedAt: new Date().toISOString(),
          requestNonce: nonce,
        });
      },
      (err) => {
        if (
          epoch !== epochRef.current ||
          controller.signal.aborted ||
          isCancelledError(err)
        ) {
          return;
        }
        const sanitized = sanitizeBillingError(err);
        setState({
          scopeKey,
          status: deriveStatusFromError(sanitized),
          data: null,
          error: sanitized,
          lastUpdatedAt: null,
          requestNonce: nonce,
        });
      }
    );

    return () => controller.abort();
  }, [scopeKey, nonce, validationError]);

  if (!permitted) {
    return {
      status: isAuthenticated ? "forbidden" : "idle",
      items: [],
      meta: null,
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
      items: [],
      meta: null,
      error: {
        title: "Invalid Filter Input",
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

  const sameUser = state.scopeKey.startsWith(userScopePrefix);
  const sameScope = state.scopeKey === scopeKey;

  if (!sameUser) {
    return {
      status: "loading",
      items: [],
      meta: null,
      error: null,
      lastUpdatedAt: null,
      isRefreshing: false,
      permitted: true,
      refresh,
    };
  }

  if (!sameScope || state.requestNonce !== nonce) {
    return {
      status: state.data ? state.status : "loading",
      items: state.data?.items ?? [],
      meta: state.data?.meta ?? null,
      error: null,
      lastUpdatedAt: state.lastUpdatedAt,
      isRefreshing: Boolean(state.data),
      permitted: true,
      refresh,
    };
  }

  return {
    status: state.status,
    items: state.data?.items ?? [],
    meta: state.data?.meta ?? null,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing: false,
    permitted: true,
    refresh,
  };
}

// ─── 8. Webhooks Hook (`GET /api/platform/v1/billing/webhooks`) ──────────────

export function useBillingWebhooks(
  query: BillingListWebhooksQuery,
  validationError: string | null = null
): UseBillingListResult<WebhookEventRowViewModel, BillingPaymentsPaginationMetaDto> {
  const debouncedSearch = useDebouncedValue(query.search ?? "", 300);
  const effectiveQuery = useMemo<BillingListWebhooksQuery>(
    () => ({
      page: query.page,
      limit: query.limit,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      eventId: query.eventId,
      provider: query.provider,
      eventType: query.eventType,
      processingStatus: query.processingStatus,
      providerReference: query.providerReference,
      signatureValid: query.signatureValid,
      from: query.from,
      to: query.to,
      search: debouncedSearch || undefined,
    }),
    [
      query.page,
      query.limit,
      query.sortBy,
      query.sortOrder,
      query.eventId,
      query.provider,
      query.eventType,
      query.processingStatus,
      query.providerReference,
      query.signatureValid,
      query.from,
      query.to,
      debouncedSearch,
    ]
  );

  return useScopedBillingList({
    queryFingerprint: JSON.stringify(effectiveQuery),
    permissionCheck: canReadBillingWebhooks,
    invalidationKey: platformQueryKeys.billing.webhooks.all,
    validationError,
    fetcher: (signal) =>
      billingApi.listWebhooks(effectiveQuery, {
        signal,
        suppressForbiddenHandler: true,
      }),
    mapper: mapWebhookEventItem,
  });
}

// ─── 9. Reconciliation Hook (`GET /api/platform/v1/billing/reconciliation`) ───

export interface UseBillingReconciliationResult {
  status: BillingAsyncStatus;
  data: ReconciliationViewModel | null;
  error: SanitizedBillingError | null;
  lastUpdatedAt: string | null;
  isRefreshing: boolean;
  permitted: boolean;
  refresh: () => void;
}

export function useBillingReconciliation(
  query: BillingReconciliationQuery,
  validationError: string | null = null
): UseBillingReconciliationResult {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === "api";
  const isAuthenticated = authState === "AUTHENTICATED";
  const permitted = isAuthenticated && canReadBillingReconciliation(can);
  const effectiveQuery = useMemo<BillingReconciliationQuery>(
    () => ({
      page: query.page,
      limit: query.limit,
      currency: query.currency,
      provider: query.provider,
    }),
    [query.page, query.limit, query.currency, query.provider]
  );
  const queryFingerprint = JSON.stringify(effectiveQuery);
  const scopeKey = buildAuthScope(
    isApiMode,
    authState,
    user?.id,
    permitted,
    queryFingerprint
  );
  const userScopePrefix = `${user?.id ?? "anon"}:${permitted ? 1 : 0}:`;

  const [state, setState] = useState<ScopedState<ReconciliationViewModel>>(
    makeInitialState
  );
  const [nonce, setNonce] = useState(0);
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!isApiMode || !permitted) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(
          platformQueryKeys.billing.reconciliation.all,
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

    billingApi
      .getReconciliation(effectiveQuery, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (res) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          const mapped = mapReconciliationViewModel(res.data);
          const isEmpty =
            mapped.byCurrency.length === 0 &&
            mapped.webhookEvents.length === 0 &&
            mapped.counts.pendingPayments === 0 &&
            mapped.counts.failedPayments === 0 &&
            mapped.counts.matchedPayments === 0 &&
            mapped.counts.unmatchedPayments === 0;
          setState({
            scopeKey,
            status: isEmpty ? "empty" : "success",
            data: mapped,
            error: null,
            lastUpdatedAt: new Date().toISOString(),
            requestNonce: nonce,
          });
        },
        (err) => {
          if (
            epoch !== epochRef.current ||
            controller.signal.aborted ||
            isCancelledError(err)
          ) {
            return;
          }
          const sanitized = sanitizeBillingError(err);
          setState({
            scopeKey,
            status: deriveStatusFromError(sanitized),
            data: null,
            error: sanitized,
            lastUpdatedAt: null,
            requestNonce: nonce,
          });
        }
      );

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
        title: "Invalid Filter Input",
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

  const sameUser = state.scopeKey.startsWith(userScopePrefix);
  const sameScope = state.scopeKey === scopeKey;

  if (!sameUser) {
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

  if (!sameScope || state.requestNonce !== nonce) {
    return {
      status: state.data ? state.status : "loading",
      data: state.data,
      error: null,
      lastUpdatedAt: state.lastUpdatedAt,
      isRefreshing: Boolean(state.data),
      permitted: true,
      refresh,
    };
  }

  return {
    status: state.status,
    data: state.data,
    error: state.error,
    lastUpdatedAt: state.lastUpdatedAt,
    isRefreshing: false,
    permitted: true,
    refresh,
  };
}

// ─── 10. Refunds Hook (`GET /api/platform/v1/billing/refunds`) ───────────────

export function useBillingRefunds(
  query: BillingListRefundsQuery,
  validationError: string | null = null
): UseBillingListResult<RefundRowViewModel, BillingPaymentsPaginationMetaDto> {
  const debouncedSearch = useDebouncedValue(query.search ?? "", 300);
  const effectiveQuery = useMemo<BillingListRefundsQuery>(
    () => ({
      page: query.page,
      limit: query.limit,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      refundId: query.refundId,
      paymentId: query.paymentId,
      invoiceId: query.invoiceId,
      tenantId: query.tenantId,
      provider: query.provider,
      status: query.status,
      currency: query.currency,
      from: query.from,
      to: query.to,
      search: debouncedSearch || undefined,
    }),
    [
      query.page,
      query.limit,
      query.sortBy,
      query.sortOrder,
      query.refundId,
      query.paymentId,
      query.invoiceId,
      query.tenantId,
      query.provider,
      query.status,
      query.currency,
      query.from,
      query.to,
      debouncedSearch,
    ]
  );

  return useScopedBillingList({
    queryFingerprint: JSON.stringify(effectiveQuery),
    permissionCheck: canReadBillingRefunds,
    invalidationKey: platformQueryKeys.billing.refunds.all,
    validationError,
    fetcher: (signal) =>
      billingApi.listRefunds(effectiveQuery, {
        signal,
        suppressForbiddenHandler: true,
      }),
    mapper: mapRefundItem,
  });
}

// ─── 11. Adjustments Hook (`GET /api/platform/v1/billing/adjustments`) ───────

export function useBillingAdjustments(
  query: BillingListAdjustmentsQuery,
  validationError: string | null = null
): UseBillingListResult<AdjustmentRowViewModel, BillingPaymentsPaginationMetaDto> {
  const debouncedSearch = useDebouncedValue(query.search ?? "", 300);
  const effectiveQuery = useMemo<BillingListAdjustmentsQuery>(
    () => ({
      page: query.page,
      limit: query.limit,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      adjustmentId: query.adjustmentId,
      invoiceId: query.invoiceId,
      tenantId: query.tenantId,
      adjustmentType: query.adjustmentType,
      status: query.status,
      currency: query.currency,
      from: query.from,
      to: query.to,
      search: debouncedSearch || undefined,
    }),
    [
      query.page,
      query.limit,
      query.sortBy,
      query.sortOrder,
      query.adjustmentId,
      query.invoiceId,
      query.tenantId,
      query.adjustmentType,
      query.status,
      query.currency,
      query.from,
      query.to,
      debouncedSearch,
    ]
  );

  return useScopedBillingList({
    queryFingerprint: JSON.stringify(effectiveQuery),
    permissionCheck: canReadBillingAdjustments,
    invalidationKey: platformQueryKeys.billing.adjustments.all,
    validationError,
    fetcher: (signal) =>
      billingApi.listAdjustments(effectiveQuery, {
        signal,
        suppressForbiddenHandler: true,
      }),
    mapper: mapAdjustmentItem,
  });
}

// ─── 12. Credit Notes Hook (`GET /api/platform/v1/billing/credit-notes`) ─────

export function useBillingCreditNotes(
  query: BillingListCreditNotesQuery,
  validationError: string | null = null
): UseBillingListResult<CreditNoteRowViewModel, BillingPaymentsPaginationMetaDto> {
  const debouncedSearch = useDebouncedValue(query.search ?? "", 300);
  const effectiveQuery = useMemo<BillingListCreditNotesQuery>(
    () => ({
      page: query.page,
      limit: query.limit,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      creditNoteId: query.creditNoteId,
      creditNoteNumber: query.creditNoteNumber,
      invoiceId: query.invoiceId,
      refundId: query.refundId,
      tenantId: query.tenantId,
      currency: query.currency,
      status: query.status,
      from: query.from,
      to: query.to,
      search: debouncedSearch || undefined,
    }),
    [
      query.page,
      query.limit,
      query.sortBy,
      query.sortOrder,
      query.creditNoteId,
      query.creditNoteNumber,
      query.invoiceId,
      query.refundId,
      query.tenantId,
      query.currency,
      query.status,
      query.from,
      query.to,
      debouncedSearch,
    ]
  );

  return useScopedBillingList({
    queryFingerprint: JSON.stringify(effectiveQuery),
    permissionCheck: canReadBillingCreditNotes,
    invalidationKey: platformQueryKeys.billing.creditNotes.all,
    validationError,
    fetcher: (signal) =>
      billingApi.listCreditNotes(effectiveQuery, {
        signal,
        suppressForbiddenHandler: true,
      }),
    mapper: mapCreditNoteItem,
  });
}

// ─── 13. Dunning Hook (`GET /api/platform/v1/billing/dunning`) ───────────────

export function useBillingDunning(
  query: BillingListDunningQuery,
  validationError: string | null = null
): UseBillingListResult<DunningRowViewModel, BillingPaymentsPaginationMetaDto> {
  const debouncedSearch = useDebouncedValue(query.search ?? "", 300);
  const effectiveQuery = useMemo<BillingListDunningQuery>(
    () => ({
      page: query.page,
      limit: query.limit,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      dunningId: query.dunningId,
      invoiceId: query.invoiceId,
      tenantId: query.tenantId,
      status: query.status,
      channel: query.channel,
      from: query.from,
      to: query.to,
      search: debouncedSearch || undefined,
    }),
    [
      query.page,
      query.limit,
      query.sortBy,
      query.sortOrder,
      query.dunningId,
      query.invoiceId,
      query.tenantId,
      query.status,
      query.channel,
      query.from,
      query.to,
      debouncedSearch,
    ]
  );

  return useScopedBillingList({
    queryFingerprint: JSON.stringify(effectiveQuery),
    permissionCheck: canReadBillingDunning,
    invalidationKey: platformQueryKeys.billing.dunning.all,
    validationError,
    fetcher: (signal) =>
      billingApi.listDunning(effectiveQuery, {
        signal,
        suppressForbiddenHandler: true,
      }),
    mapper: mapDunningItem,
  });
}

// ─── 14. Operational Exceptions Hook (`GET /api/platform/v1/exceptions`) ─────

export function useBillingExceptions(
  query: BillingListExceptionsQuery,
  validationError: string | null = null
): UseBillingListResult<BillingExceptionRowViewModel, BillingPaginationMetaDto> {
  const debouncedSearch = useDebouncedValue(query.search ?? "", 300);
  const effectiveQuery = useMemo<BillingListExceptionsQuery>(
    () => ({
      page: query.page,
      limit: query.limit,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      status: query.status,
      severity: query.severity,
      tenantId: query.tenantId,
      category: query.category,
      exceptionCode: query.exceptionCode,
      sourceResourceType: query.sourceResourceType,
      sourceResourceId: query.sourceResourceId,
      from: query.from,
      to: query.to,
      search: debouncedSearch || undefined,
    }),
    [
      query.page,
      query.limit,
      query.sortBy,
      query.sortOrder,
      query.status,
      query.severity,
      query.tenantId,
      query.category,
      query.exceptionCode,
      query.sourceResourceType,
      query.sourceResourceId,
      query.from,
      query.to,
      debouncedSearch,
    ]
  );

  return useScopedBillingList({
    queryFingerprint: JSON.stringify(effectiveQuery),
    permissionCheck: canReadBillingExceptions,
    invalidationKey: platformQueryKeys.billing.exceptions.all,
    validationError,
    fetcher: (signal) =>
      billingApi.listExceptions(effectiveQuery, {
        signal,
        suppressForbiddenHandler: true,
      }),
    mapper: mapBillingExceptionItem,
  });
}
