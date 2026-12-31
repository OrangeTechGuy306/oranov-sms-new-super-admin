'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import {
  getPlatformDataSourceMode,
  PlatformApiError,
} from '@/lib/api/dataSource';
import { platformService } from '@/lib/api/platformService';
import {
  platformQueryInvalidator,
  platformQueryKeys,
} from '@/lib/api/queryUtils';
import type { PlatformAnalyticsDto } from '@/lib/api/contracts';
import {
  buildPlatformAnalyticsQuery,
  mapPlatformAnalyticsViewModel,
  validatePlatformAnalyticsFilters,
  type LivePlatformAnalyticsViewModel,
  type PlatformAnalyticsFilterInput,
} from '@/lib/analytics/platformAnalyticsMapper';
import {
  sanitizeOverviewError,
  type SanitizedOverviewError,
} from '@/lib/overview/platformOverviewMapper';

export type PlatformAnalyticsStatus =
  | 'idle'
  | 'loading'
  | 'success'
  | 'empty'
  | 'forbidden'
  | 'error';

interface AnalyticsFetchState {
  scopeKey: string;
  status: Exclude<PlatformAnalyticsStatus, 'idle' | 'loading'>;
  raw: PlatformAnalyticsDto | null;
  error: SanitizedOverviewError | null;
  completedNonce: number | null;
  lastLoadedAt: string | null;
}

export interface UsePlatformAnalyticsResult {
  isApiMode: boolean;
  status: PlatformAnalyticsStatus;
  raw: PlatformAnalyticsDto | null;
  viewModel: LivePlatformAnalyticsViewModel | null;
  error: SanitizedOverviewError | null;
  validationError: string | null;
  isRefreshing: boolean;
  lastLoadedAt: string | null;
  permitted: boolean;
  refresh: () => void;
}

export function usePlatformAnalytics(
  filters: PlatformAnalyticsFilterInput
): UsePlatformAnalyticsResult {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === 'api';
  const isAuthenticated = authState === 'AUTHENTICATED';
  const permitted = isApiMode && isAuthenticated && can('platform.overview.read');

  const validationError = useMemo(
    () => validatePlatformAnalyticsFilters(filters),
    [filters]
  );

  const query = useMemo(
    () => buildPlatformAnalyticsQuery(filters),
    [filters]
  );

  const queryFingerprint = JSON.stringify(query);
  const scopeKey =
    permitted && !validationError
      ? `${user?.id ?? 'anon'}:${queryFingerprint}`
      : 'inactive';

  const [state, setState] = useState<AnalyticsFetchState>({
    scopeKey: 'inactive',
    status: 'empty',
    raw: null,
    error: null,
    completedNonce: null,
    lastLoadedAt: null,
  });
  const [refreshNonce, setRefreshNonce] = useState(0);

  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const lastDispatchedKeyRef = useRef<string | null>(null);

  const refresh = useCallback(() => {
    lastDispatchedKeyRef.current = null;
    setRefreshNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!permitted) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(platformQueryKeys.overview(), prefix) ||
        platformQueryInvalidator.matches(
          platformQueryKeys.billing.analytics(),
          prefix
        )
      ) {
        lastDispatchedKeyRef.current = null;
        setRefreshNonce((n) => n + 1);
      }
    });
  }, [permitted]);

  useEffect(() => {
    if (scopeKey === 'inactive') {
      abortRef.current?.abort();
      abortRef.current = null;
      epochRef.current += 1;
      lastDispatchedKeyRef.current = null;
      return;
    }

    const dispatchKey = `${scopeKey}#${refreshNonce}`;
    if (lastDispatchedKeyRef.current === dispatchKey) {
      return;
    }
    lastDispatchedKeyRef.current = dispatchKey;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const epoch = ++epochRef.current;

    const reqQuery = JSON.parse(queryFingerprint) as ReturnType<
      typeof buildPlatformAnalyticsQuery
    >;

    platformService
      .getPlatformAnalytics(reqQuery, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (res) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          const mapped = mapPlatformAnalyticsViewModel(res.data);
          setState({
            scopeKey,
            status: mapped.isEmpty ? 'empty' : 'success',
            raw: res.data,
            error: null,
            completedNonce: refreshNonce,
            lastLoadedAt: new Date().toISOString(),
          });
        },
        (reason) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          if (reason instanceof PlatformApiError && reason.isCancelled()) {
            return;
          }
          const sanitized = sanitizeOverviewError(reason);
          setState({
            scopeKey,
            status: sanitized.isForbidden ? 'forbidden' : 'error',
            raw: null,
            error: sanitized,
            completedNonce: refreshNonce,
            lastLoadedAt: null,
          });
        }
      );

    return () => {
      controller.abort();
      if (lastDispatchedKeyRef.current === dispatchKey) {
        lastDispatchedKeyRef.current = null;
      }
    };
  }, [scopeKey, queryFingerprint, refreshNonce]);

  const isSameScope = scopeKey !== 'inactive' && state.scopeKey === scopeKey;
  const viewModel = useMemo(
    () => (isSameScope && state.raw ? mapPlatformAnalyticsViewModel(state.raw) : null),
    [isSameScope, state.raw]
  );

  if (!isApiMode) {
    return {
      isApiMode: false,
      status: 'idle',
      raw: null,
      viewModel: null,
      error: null,
      validationError: null,
      isRefreshing: false,
      lastLoadedAt: null,
      permitted: false,
      refresh,
    };
  }

  if (!isAuthenticated) {
    return {
      isApiMode: true,
      status: 'idle',
      raw: null,
      viewModel: null,
      error: null,
      validationError: null,
      isRefreshing: false,
      lastLoadedAt: null,
      permitted: false,
      refresh,
    };
  }

  if (!permitted) {
    return {
      isApiMode: true,
      status: 'forbidden',
      raw: null,
      viewModel: null,
      error: null,
      validationError: null,
      isRefreshing: false,
      lastLoadedAt: null,
      permitted: false,
      refresh,
    };
  }

  if (validationError) {
    return {
      isApiMode: true,
      status: 'error',
      raw: null,
      viewModel: null,
      error: {
        title: 'Invalid Date Range or Timezone',
        message: validationError,
        retryable: false,
        isForbidden: false,
        isUnauthorized: false,
        isInvalidResponse: false,
      },
      validationError,
      isRefreshing: false,
      lastLoadedAt: null,
      permitted: true,
      refresh,
    };
  }

  const isInFlight = !isSameScope || state.completedNonce !== refreshNonce;

  if (!isSameScope) {
    return {
      isApiMode: true,
      status: 'loading',
      raw: null,
      viewModel: null,
      error: null,
      validationError: null,
      isRefreshing: false,
      lastLoadedAt: null,
      permitted: true,
      refresh,
    };
  }

  return {
    isApiMode: true,
    status: state.status,
    raw: state.raw,
    viewModel,
    error: state.error,
    validationError: null,
    isRefreshing: isInFlight,
    lastLoadedAt: state.lastLoadedAt,
    permitted: true,
    refresh,
  };
}
