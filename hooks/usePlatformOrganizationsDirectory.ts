'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { platformService } from '@/lib/api/platformService';
import { getPlatformDataSourceMode, PlatformApiError } from '@/lib/api/dataSource';
import {
  platformQueryInvalidator,
  platformQueryKeys,
} from '@/lib/api/queryUtils';
import type {
  PlatformOrganizationSummaryDto,
  PlatformPaginationMeta,
} from '@/lib/api/contracts';
import {
  DEFAULT_DIRECTORY_PAGE_SIZE,
  DIRECTORY_MAX_SEARCH_LENGTH,
  DIRECTORY_SEARCH_DEBOUNCE_MS,
  MAX_DIRECTORY_PAGE_SIZE,
  buildOrganizationsDirectoryQuery,
  classifyDirectoryEmptyState,
  getCountryFilterValidationError,
  hasActiveDirectoryFilters,
  mapOrganizationDtoToDirectoryItem,
  normalizeCountryFilterInput,
  sanitizeDirectoryError,
  type DirectoryEmptyStateKind,
  type OrganizationDirectoryItem,
  type SanitizedDirectoryError,
} from '@/lib/organizations/organizationsDirectoryMapper';

export type PlanLookupStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'forbidden'
  | 'unavailable';

interface OrganizationsSnapshot {
  scopeKey: string;
  queryKey: string;
  rows: PlatformOrganizationSummaryDto[];
  meta: PlatformPaginationMeta;
  error: SanitizedDirectoryError | null;
  lastLoadedAt: string | null;
}

interface PlansSnapshot {
  scopeKey: string;
  status: PlanLookupStatus;
  map: ReadonlyMap<string, string>;
}

const EMPTY_META: PlatformPaginationMeta = {
  page: 1,
  limit: DEFAULT_DIRECTORY_PAGE_SIZE,
  total: 0,
  totalPages: 1,
  hasNextPage: false,
  hasPrevPage: false,
  hasPreviousPage: false,
};

export interface UsePlatformOrganizationsDirectoryState {
  isApiMode: boolean;
  canReadOrganizations: boolean;
  canReadBilling: boolean;
  canCreateOrganizations: boolean;
  searchInput: string;
  debouncedSearch: string;
  lifecycleStatus: string;
  institutionType: string;
  countryInput: string;
  countryFilterError: string | null;
  page: number;
  pageSize: number;
  items: OrganizationDirectoryItem[];
  meta: PlatformPaginationMeta;
  isInitialLoading: boolean;
  isFetching: boolean;
  isRefreshing: boolean;
  hasLoadedOnce: boolean;
  error: SanitizedDirectoryError | null;
  planLookupStatus: PlanLookupStatus;
  lastLoadedAt: string | null;
  emptyStateKind: DirectoryEmptyStateKind;
  hasActiveFilters: boolean;
  setSearchInput: (value: string) => void;
  clearSearch: () => void;
  setLifecycleStatus: (value: string) => void;
  setInstitutionType: (value: string) => void;
  setCountryInput: (value: string) => void;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
  resetFilters: () => void;
  refresh: () => void;
}

export function usePlatformOrganizationsDirectory(): UsePlatformOrganizationsDirectoryState {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === 'api';
  const isAuthenticated = authState === 'AUTHENTICATED';

  const canReadOrganizations = can('organizations.read');
  const canReadBilling = can('billing.subscriptions.read');
  const canCreateOrganizations = can('organizations.create');

  const scopeKey =
    isApiMode && isAuthenticated
      ? `${user?.id ?? 'anon'}:${canReadOrganizations ? 1 : 0}:${canReadBilling ? 1 : 0}`
      : 'inactive';

  const [searchInput, setSearchInputState] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [lifecycleStatus, setLifecycleStatusState] = useState('all');
  const [institutionType, setInstitutionTypeState] = useState('all');
  const [countryInput, setCountryInputState] = useState('');
  const [appliedCountry, setAppliedCountry] = useState('');
  const [page, setPageState] = useState(1);
  const [pageSize, setPageSizeState] = useState(DEFAULT_DIRECTORY_PAGE_SIZE);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [planRefreshNonce, setPlanRefreshNonce] = useState(0);

  const [orgsSnapshot, setOrgsSnapshot] = useState<OrganizationsSnapshot>(() => ({
    scopeKey: 'inactive',
    queryKey: '',
    rows: [],
    meta: EMPTY_META,
    error: null,
    lastLoadedAt: null,
  }));

  const [plansSnapshot, setPlansSnapshot] = useState<PlansSnapshot>(() => ({
    scopeKey: 'inactive',
    status: 'idle',
    map: new Map<string, string>(),
  }));

  const orgEpochRef = useRef(0);
  const orgAbortRef = useRef<AbortController | null>(null);
  const planEpochRef = useRef(0);
  const planAbortRef = useRef<AbortController | null>(null);

  const countryFilterError = useMemo(
    () => getCountryFilterValidationError(countryInput),
    [countryInput]
  );

  // Debounce search text to avoid unnecessary API calls while typing.
  useEffect(() => {
    const trimmed = searchInput.trim().slice(0, DIRECTORY_MAX_SEARCH_LENGTH);
    if (trimmed === '') {
      if (debouncedSearch !== '') {
        const handle = setTimeout(() => {
          setDebouncedSearch('');
          setPageState(1);
        }, 0);
        return () => clearTimeout(handle);
      }
      return;
    }

    if (trimmed === debouncedSearch) {
      return;
    }

    const timer = setTimeout(() => {
      setDebouncedSearch(trimmed);
      setPageState(1);
    }, DIRECTORY_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput, debouncedSearch]);

  const setSearchInput = useCallback((value: string) => {
    const capped = value.slice(0, DIRECTORY_MAX_SEARCH_LENGTH);
    setSearchInputState(capped);
    if (capped.trim() === '') {
      setDebouncedSearch('');
      setPageState(1);
    }
  }, []);

  const clearSearch = useCallback(() => {
    setSearchInputState('');
    setDebouncedSearch('');
    setPageState(1);
  }, []);

  const setLifecycleStatus = useCallback((value: string) => {
    setLifecycleStatusState(value);
    setPageState(1);
  }, []);

  const setInstitutionType = useCallback((value: string) => {
    setInstitutionTypeState(value);
    setPageState(1);
  }, []);

  const setCountryInput = useCallback((value: string) => {
    const normalized = value.toUpperCase().slice(0, 2);
    setCountryInputState(normalized);
    const cleaned = normalizeCountryFilterInput(normalized);
    if (cleaned === '') {
      setAppliedCountry('');
      setPageState(1);
    } else if (/^[A-Z]{2}$/.test(cleaned)) {
      setAppliedCountry(cleaned);
      setPageState(1);
    } else {
      setAppliedCountry('');
      setPageState(1);
    }
  }, []);

  const setPage = useCallback((nextPage: number) => {
    setPageState(Math.max(1, Math.floor(nextPage)));
  }, []);

  const setPageSize = useCallback((nextSize: number) => {
    const clamped = Math.min(
      Math.max(Math.floor(nextSize) || DEFAULT_DIRECTORY_PAGE_SIZE, 1),
      MAX_DIRECTORY_PAGE_SIZE
    );
    setPageSizeState(clamped);
    setPageState(1);
  }, []);

  const resetFilters = useCallback(() => {
    setSearchInputState('');
    setDebouncedSearch('');
    setLifecycleStatusState('all');
    setInstitutionTypeState('all');
    setCountryInputState('');
    setAppliedCountry('');
    setPageState(1);
  }, []);

  const refresh = useCallback(() => {
    setRefreshNonce((n) => n + 1);
    if (canReadBilling) {
      setPlanRefreshNonce((n) => n + 1);
    }
  }, [canReadBilling]);

  // Subscribe to explicit query invalidations emitted by platformService mutations
  useEffect(() => {
    if (!isApiMode || !isAuthenticated) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(
          platformQueryKeys.organizations.all,
          prefix
        ) ||
        platformQueryInvalidator.matches(
          prefix,
          platformQueryKeys.organizations.all
        )
      ) {
        setRefreshNonce((n) => n + 1);
      }
      if (
        canReadBilling &&
        (platformQueryInvalidator.matches(platformQueryKeys.plans.all, prefix) ||
          platformQueryInvalidator.matches(prefix, platformQueryKeys.plans.all))
      ) {
        setPlanRefreshNonce((n) => n + 1);
      }
    });
  }, [isApiMode, isAuthenticated, canReadBilling]);

  const queryPayload = useMemo(
    () =>
      buildOrganizationsDirectoryQuery({
        page,
        limit: pageSize,
        search: debouncedSearch,
        lifecycleStatus,
        institutionType,
        country: appliedCountry,
      }),
    [page, pageSize, debouncedSearch, lifecycleStatus, institutionType, appliedCountry]
  );

  const requestKey = useMemo(
    () => JSON.stringify({ queryPayload, refreshNonce }),
    [queryPayload, refreshNonce]
  );

  // Fetch organizations list from GET /api/platform/v1/organizations
  useEffect(() => {
    if (!isApiMode || !isAuthenticated || !canReadOrganizations) {
      orgAbortRef.current?.abort();
      orgAbortRef.current = null;
      orgEpochRef.current += 1;
      return;
    }

    orgAbortRef.current?.abort();
    const controller = new AbortController();
    orgAbortRef.current = controller;
    const epoch = ++orgEpochRef.current;

    platformService
      .listOrganizationsPaginated(queryPayload, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (response) => {
          if (epoch !== orgEpochRef.current || controller.signal.aborted) return;
          if (response.meta.total > 0 && page > response.meta.totalPages) {
            setPageState(response.meta.totalPages);
            return;
          }
          setOrgsSnapshot({
            scopeKey,
            queryKey: requestKey,
            rows: response.data,
            meta: response.meta,
            error: null,
            lastLoadedAt: new Date().toISOString(),
          });
        },
        (err) => {
          if (epoch !== orgEpochRef.current || controller.signal.aborted) return;
          if (err instanceof PlatformApiError && err.isCancelled()) return;
          const sanitized = sanitizeDirectoryError(err);
          const mustClearRows =
            sanitized.isUnauthorized ||
            sanitized.isForbidden ||
            sanitized.isInvalidResponse;
          setOrgsSnapshot((prev) => ({
            scopeKey,
            queryKey: requestKey,
            rows: prev.scopeKey === scopeKey && !mustClearRows ? prev.rows : [],
            meta:
              prev.scopeKey === scopeKey && !mustClearRows
                ? prev.meta
                : { ...EMPTY_META, limit: pageSize },
            error: sanitized,
            lastLoadedAt:
              prev.scopeKey === scopeKey && !mustClearRows
                ? prev.lastLoadedAt
                : null,
          }));
        }
      );

    return () => {
      controller.abort();
    };
  }, [
    isApiMode,
    isAuthenticated,
    canReadOrganizations,
    scopeKey,
    queryPayload,
    requestKey,
    page,
    pageSize,
  ]);

  // Optional plan name lookup from GET /api/platform/v1/plans (strictly gated on billing.subscriptions.read)
  useEffect(() => {
    if (!isApiMode || !isAuthenticated || !canReadOrganizations || !canReadBilling) {
      planAbortRef.current?.abort();
      planAbortRef.current = null;
      planEpochRef.current += 1;
      return;
    }

    planAbortRef.current?.abort();
    const controller = new AbortController();
    planAbortRef.current = controller;
    const epoch = ++planEpochRef.current;

    platformService
      .listPlansNormalized(undefined, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (response) => {
          if (epoch !== planEpochRef.current || controller.signal.aborted) return;
          const nextMap = new Map<string, string>();
          for (const plan of response.data) {
            nextMap.set(plan.id, plan.name);
          }
          setPlansSnapshot({
            scopeKey,
            status: 'ready',
            map: nextMap,
          });
        },
        (err) => {
          if (epoch !== planEpochRef.current || controller.signal.aborted) return;
          if (err instanceof PlatformApiError && err.isCancelled()) return;
          const isForbidden =
            err instanceof PlatformApiError && err.isAuthorizationError();
          setPlansSnapshot({
            scopeKey,
            status: isForbidden ? 'forbidden' : 'unavailable',
            map: new Map<string, string>(),
          });
        }
      );

    return () => {
      controller.abort();
    };
  }, [
    isApiMode,
    isAuthenticated,
    canReadOrganizations,
    canReadBilling,
    scopeKey,
    planRefreshNonce,
  ]);

  const isSameScope =
    isApiMode && isAuthenticated && canReadOrganizations && orgsSnapshot.scopeKey === scopeKey;
  const hasLoadedOnce = isSameScope && orgsSnapshot.queryKey !== '';
  const isFetching =
    isApiMode &&
    isAuthenticated &&
    canReadOrganizations &&
    (!isSameScope || orgsSnapshot.queryKey !== requestKey);
  const isInitialLoading = isFetching && !hasLoadedOnce;
  const isRefreshing = isFetching && hasLoadedOnce;

  const planLookupStatus: PlanLookupStatus = useMemo(() => {
    if (!isApiMode || !isAuthenticated || !canReadOrganizations) {
      return 'idle';
    }
    if (!canReadBilling) {
      return 'forbidden';
    }
    if (plansSnapshot.scopeKey !== scopeKey) {
      return 'loading';
    }
    return plansSnapshot.status;
  }, [
    isApiMode,
    isAuthenticated,
    canReadOrganizations,
    canReadBilling,
    plansSnapshot.scopeKey,
    plansSnapshot.status,
    scopeKey,
  ]);

  const planNameMap =
    plansSnapshot.scopeKey === scopeKey ? plansSnapshot.map : null;

  const items = useMemo<OrganizationDirectoryItem[]>(() => {
    if (!isSameScope) return [];
    return orgsSnapshot.rows.map((row) =>
      mapOrganizationDtoToDirectoryItem(row, planNameMap)
    );
  }, [isSameScope, orgsSnapshot.rows, planNameMap]);

  const filterState = useMemo(
    () => ({
      search: debouncedSearch,
      lifecycleStatus,
      institutionType,
      country: appliedCountry,
    }),
    [debouncedSearch, lifecycleStatus, institutionType, appliedCountry]
  );

  const hasActiveFilters = useMemo(
    () =>
      hasActiveDirectoryFilters({
        search: searchInput,
        lifecycleStatus,
        institutionType,
        country: countryInput,
      }),
    [searchInput, lifecycleStatus, institutionType, countryInput]
  );

  const emptyStateKind = useMemo(
    () => classifyDirectoryEmptyState(filterState),
    [filterState]
  );

  return {
    isApiMode,
    canReadOrganizations,
    canReadBilling,
    canCreateOrganizations,
    searchInput,
    debouncedSearch,
    lifecycleStatus,
    institutionType,
    countryInput,
    countryFilterError,
    page,
    pageSize,
    items,
    meta: isSameScope ? orgsSnapshot.meta : { ...EMPTY_META, page, limit: pageSize },
    isInitialLoading,
    isFetching,
    isRefreshing,
    hasLoadedOnce,
    error: isSameScope ? orgsSnapshot.error : null,
    planLookupStatus,
    lastLoadedAt: isSameScope ? orgsSnapshot.lastLoadedAt : null,
    emptyStateKind,
    hasActiveFilters,
    setSearchInput,
    clearSearch,
    setLifecycleStatus,
    setInstitutionType,
    setCountryInput,
    setPage,
    setPageSize,
    resetFilters,
    refresh,
  };
}
