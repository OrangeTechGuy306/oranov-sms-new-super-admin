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
import type {
  PlatformOrganizationDetailDto,
  PlatformPlanDto,
} from '@/lib/api/contracts';
import {
  DETAIL_RELATED_LIST_LIMIT,
  isValidOrganizationUuid,
  mapApprovalSummaryDto,
  mapAuditActivityDto,
  mapExceptionSummaryDto,
  mapInvoiceListItemDto,
  mapLifecycleEventDto,
  mapOrganizationDetailDto,
  mapOwnerInvitationDto,
  mapProvisioningHistoryDto,
  mapRegistrationReviewDto,
  mapSubscriptionDetailDto,
  mapSupportTicketSummaryDto,
  normalizeOrganizationId,
  sanitizeOrganizationDetailError,
  type OrganizationApprovalItem,
  type OrganizationAuditActivityItem,
  type OrganizationDetailTabId,
  type OrganizationDetailViewModel,
  type OrganizationExceptionItem,
  type OrganizationInvoiceItem,
  type OrganizationLifecycleEventItem,
  type OrganizationOwnerInvitationItem,
  type OrganizationProvisioningViewModel,
  type OrganizationRegistrationReviewItem,
  type OrganizationSubscriptionViewModel,
  type OrganizationSupportTicketItem,
  type SanitizedOrganizationDetailError,
} from '@/lib/organizations/organizationDetailsMapper';

export type SectionStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'forbidden'
  | 'not_found'
  | 'error';

export interface SectionState<T> {
  status: SectionStatus;
  data: T;
  error: SanitizedOrganizationDetailError | null;
  truncated?: boolean;
  retry: () => void;
}

interface ScopedSlice<T> {
  scopeKey: string;
  requestKey: string;
  status: SectionStatus;
  data: T;
  error: SanitizedOrganizationDetailError | null;
  truncated?: boolean;
}

function emptySlice<T>(data: T): ScopedSlice<T> {
  return {
    scopeKey: 'inactive',
    requestKey: '',
    status: 'idle',
    data,
    error: null,
    truncated: false,
  };
}

function resolveStatusFromError(
  sanitized: SanitizedOrganizationDetailError
): SectionStatus {
  if (sanitized.isForbidden) return 'forbidden';
  if (sanitized.isNotFound) return 'not_found';
  return 'error';
}

function useScopedSection<T>({
  enabled,
  authorized,
  scopeKey,
  requestKey,
  emptyValue,
  fetcher,
  truncationLimit,
}: {
  enabled: boolean;
  authorized: boolean;
  scopeKey: string;
  requestKey: string;
  emptyValue: T;
  fetcher: (signal: AbortSignal) => Promise<T>;
  truncationLimit?: number;
}): {
  status: SectionStatus;
  data: T;
  error: SanitizedOrganizationDetailError | null;
  truncated: boolean;
} {
  const [slice, setSlice] = useState<ScopedSlice<T>>(() =>
    emptySlice(emptyValue)
  );
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const fetcherRef = useRef(fetcher);
  const emptyValueRef = useRef(emptyValue);

  useEffect(() => {
    fetcherRef.current = fetcher;
  }, [fetcher]);

  useEffect(() => {
    emptyValueRef.current = emptyValue;
  }, [emptyValue]);

  useEffect(() => {
    if (!enabled || !authorized) {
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
      (data) => {
        if (epoch !== epochRef.current || controller.signal.aborted) return;
        const truncated =
          truncationLimit !== undefined &&
          Array.isArray(data) &&
          data.length >= truncationLimit;
        setSlice({
          scopeKey,
          requestKey,
          status: 'ready',
          data,
          error: null,
          truncated,
        });
      },
      (err) => {
        if (epoch !== epochRef.current || controller.signal.aborted) return;
        if (err instanceof PlatformApiError && err.isCancelled()) return;
        const sanitized = sanitizeOrganizationDetailError(err);
        setSlice({
          scopeKey,
          requestKey,
          status: resolveStatusFromError(sanitized),
          data: emptyValueRef.current,
          error: sanitized,
          truncated: false,
        });
      }
    );

    return () => {
      controller.abort();
    };
  }, [enabled, authorized, scopeKey, requestKey, truncationLimit]);

  if (!authorized) {
    return {
      status: enabled ? 'forbidden' : 'idle',
      data: emptyValue,
      error: null,
      truncated: false,
    };
  }

  if (!enabled) {
    return {
      status: 'idle',
      data: emptyValue,
      error: null,
      truncated: false,
    };
  }

  if (slice.scopeKey !== scopeKey) {
    return {
      status: 'loading',
      data: emptyValue,
      error: null,
      truncated: false,
    };
  }

  if (slice.requestKey !== requestKey) {
    return {
      status: 'loading',
      data: slice.data,
      error: null,
      truncated: false,
    };
  }

  return {
    status: slice.status,
    data: slice.data,
    error: slice.error,
    truncated: Boolean(slice.truncated),
  };
}

export interface UsePlatformOrganizationDetailsResult {
  isApiMode: boolean;
  organizationId: string;
  isValidId: boolean;
  permissions: {
    canReadOrganizations: boolean;
    canUpdateOrganizations: boolean;
    canCreateOrganizations: boolean;
    canManageLifecycle: boolean;
    canManageCampuses: boolean;
    canReadBilling: boolean;
    canReadSupportTickets: boolean;
    canReadExceptions: boolean;
    canReadApprovals: boolean;
    canReadAuditLogs: boolean;
  };
  coreStatus: SectionStatus;
  organization: OrganizationDetailViewModel | null;
  coreError: SanitizedOrganizationDetailError | null;
  isRefreshing: boolean;
  lastLoadedAt: string | null;
  refreshAll: () => void;
  retryCore: () => void;
  subscription: SectionState<OrganizationSubscriptionViewModel | null>;
  plansStatus: SectionStatus;
  retryPlans: () => void;
  invoices: SectionState<OrganizationInvoiceItem[]>;
  provisioning: SectionState<OrganizationProvisioningViewModel | null>;
  provisioningLatestJob: OrganizationProvisioningViewModel['latestJob'];
  provisioningPage: number;
  setProvisioningPage: (page: number) => void;
  lifecycleEvents: SectionState<OrganizationLifecycleEventItem[]>;
  ownerInvitations: SectionState<OrganizationOwnerInvitationItem[]>;
  registrationReview: SectionState<OrganizationRegistrationReviewItem | null>;
  supportTickets: SectionState<OrganizationSupportTicketItem[]>;
  exceptions: SectionState<OrganizationExceptionItem[]>;
  approvals: SectionState<OrganizationApprovalItem[]>;
  auditLogs: SectionState<OrganizationAuditActivityItem[]>;
}

const EMPTY_INVOICES: OrganizationInvoiceItem[] = [];
const EMPTY_LIFECYCLE: OrganizationLifecycleEventItem[] = [];
const EMPTY_INVITATIONS: OrganizationOwnerInvitationItem[] = [];
const EMPTY_TICKETS: OrganizationSupportTicketItem[] = [];
const EMPTY_EXCEPTIONS: OrganizationExceptionItem[] = [];
const EMPTY_APPROVALS: OrganizationApprovalItem[] = [];
const EMPTY_AUDIT: OrganizationAuditActivityItem[] = [];

export function usePlatformOrganizationDetails(
  rawOrganizationId: string,
  activeTab: OrganizationDetailTabId
): UsePlatformOrganizationDetailsResult {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === 'api';
  const isAuthenticated = authState === 'AUTHENTICATED';

  const organizationId = normalizeOrganizationId(rawOrganizationId);
  const isValidId = isValidOrganizationUuid(organizationId);
  const canonicalId = isValidId ? organizationId.toLowerCase() : '';

  const canReadOrganizations = can('organizations.read');
  const canUpdateOrganizations = can('organizations.update');
  const canCreateOrganizations = can('organizations.create');
  const canManageLifecycle = can('organizations.lifecycle.manage');
  const canManageCampuses = can('tenants.campuses.manage');
  const canReadBilling = can('billing.subscriptions.read');
  const canReadSupportTickets = can('support.tickets.read');
  const canReadExceptions = can('operations.exceptions.read');
  const canReadApprovals = can('operations.approvals.read');
  const canReadAuditLogs = can('audit.logs.read');

  const permSignature = `${canReadOrganizations ? 1 : 0}${canReadBilling ? 1 : 0}${canReadSupportTickets ? 1 : 0}${canReadExceptions ? 1 : 0}${canReadApprovals ? 1 : 0}${canReadAuditLogs ? 1 : 0}`;

  const scopeKey =
    isApiMode && isAuthenticated && isValidId
      ? `${user?.id ?? 'anon'}:${canonicalId}:${permSignature}`
      : 'inactive';

  const [provisioningPageState, setProvisioningPageState] = useState<{
    scopeKey: string;
    page: number;
  }>({ scopeKey: 'inactive', page: 1 });
  const provisioningPage =
    provisioningPageState.scopeKey === scopeKey
      ? provisioningPageState.page
      : 1;
  const setProvisioningPage = useCallback(
    (nextPage: number) => {
      const clamped = Math.max(1, Math.floor(nextPage));
      setProvisioningPageState({ scopeKey, page: clamped });
    },
    [scopeKey]
  );

  const [nonces, setNonces] = useState({
    core: 0,
    subscription: 0,
    plans: 0,
    invoices: 0,
    provisioning: 0,
    lifecycle: 0,
    invitations: 0,
    registration: 0,
    tickets: 0,
    exceptions: 0,
    approvals: 0,
    audit: 0,
  });

  const bump = useCallback((key: keyof typeof nonces) => {
    setNonces((prev) => ({ ...prev, [key]: prev[key] + 1 }));
  }, []);

  const refreshAll = useCallback(() => {
    setNonces((prev) => ({
      core: prev.core + 1,
      subscription: prev.subscription + 1,
      plans: prev.plans + 1,
      invoices: prev.invoices + 1,
      provisioning: prev.provisioning + 1,
      lifecycle: prev.lifecycle + 1,
      invitations: prev.invitations + 1,
      registration: prev.registration + 1,
      tickets: prev.tickets + 1,
      exceptions: prev.exceptions + 1,
      approvals: prev.approvals + 1,
      audit: prev.audit + 1,
    }));
  }, []);

  // Subscribe to explicit query invalidations emitted by platformService mutations
  useEffect(() => {
    if (!isApiMode || !isAuthenticated || !isValidId) return;
    const detailKey = platformQueryKeys.organizations.detail(canonicalId);
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(detailKey, prefix) ||
        platformQueryInvalidator.matches(prefix, platformQueryKeys.organizations.all)
      ) {
        bump('core');
        bump('lifecycle');
        bump('provisioning');
        bump('registration');
        bump('invitations');
      }
      if (
        canReadBilling &&
        (platformQueryInvalidator.matches(platformQueryKeys.subscriptions.all, prefix) ||
          platformQueryInvalidator.matches(platformQueryKeys.plans.all, prefix))
      ) {
        bump('subscription');
        bump('plans');
        bump('invoices');
      }
      if (
        canReadAuditLogs &&
        platformQueryInvalidator.matches(platformQueryKeys.audit.all, prefix)
      ) {
        bump('audit');
      }
    });
  }, [isApiMode, isAuthenticated, isValidId, canonicalId, canReadBilling, canReadAuditLogs, bump]);

  // Track which lazy tabs have been visited for the current scopeKey so we don't
  // re-fetch or wipe them when switching tabs back and forth.
  const [visitedByScope, setVisitedByScope] = useState<{
    scopeKey: string;
    tabs: Partial<Record<OrganizationDetailTabId, true>>;
  }>({ scopeKey: 'inactive', tabs: {} });

  const effectiveVisited = useMemo(
    () => (visitedByScope.scopeKey === scopeKey ? visitedByScope.tabs : {}),
    [visitedByScope, scopeKey]
  );

  useEffect(() => {
    if (scopeKey === 'inactive') return;
    if (effectiveVisited[activeTab]) return;
    const handle = setTimeout(() => {
      setVisitedByScope((prev) =>
        prev.scopeKey === scopeKey
          ? { scopeKey, tabs: { ...prev.tabs, [activeTab]: true } }
          : { scopeKey, tabs: { [activeTab]: true } }
      );
    }, 0);
    return () => clearTimeout(handle);
  }, [scopeKey, activeTab, effectiveVisited]);

  const hasVisitedTab = useCallback(
    (tab: OrganizationDetailTabId) =>
      activeTab === tab || Boolean(effectiveVisited[tab]),
    [activeTab, effectiveVisited]
  );

  // 1. Core organization details (gates all secondary reads)
  const [coreSlice, setCoreSlice] = useState<
    ScopedSlice<PlatformOrganizationDetailDto | null> & { lastLoadedAt: string | null }
  >({
    ...emptySlice<PlatformOrganizationDetailDto | null>(null),
    lastLoadedAt: null,
  });
  const coreEpochRef = useRef(0);
  const coreAbortRef = useRef<AbortController | null>(null);
  const coreRequestKey = `${scopeKey}:${nonces.core}`;

  useEffect(() => {
    if (!isApiMode || !isAuthenticated || !isValidId || !canReadOrganizations) {
      coreAbortRef.current?.abort();
      coreAbortRef.current = null;
      coreEpochRef.current += 1;
      return;
    }

    coreAbortRef.current?.abort();
    const controller = new AbortController();
    coreAbortRef.current = controller;
    const epoch = ++coreEpochRef.current;

    platformService
      .getOrganizationDetail(canonicalId, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (response) => {
          if (epoch !== coreEpochRef.current || controller.signal.aborted) return;
          setCoreSlice({
            scopeKey,
            requestKey: coreRequestKey,
            status: 'ready',
            data: response.data,
            error: null,
            lastLoadedAt: new Date().toISOString(),
          });
        },
        (err) => {
          if (epoch !== coreEpochRef.current || controller.signal.aborted) return;
          if (err instanceof PlatformApiError && err.isCancelled()) return;
          const sanitized = sanitizeOrganizationDetailError(err);
          setCoreSlice({
            scopeKey,
            requestKey: coreRequestKey,
            status: resolveStatusFromError(sanitized),
            data: null,
            error: sanitized,
            lastLoadedAt: null,
          });
        }
      );

    return () => {
      controller.abort();
    };
  }, [
    isApiMode,
    isAuthenticated,
    isValidId,
    canReadOrganizations,
    scopeKey,
    canonicalId,
    coreRequestKey,
  ]);

  const coreSameScope = coreSlice.scopeKey === scopeKey;
  const coreStatus: SectionStatus = !isApiMode
    ? 'idle'
    : !isValidId
      ? 'not_found'
      : !isAuthenticated
        ? 'idle'
        : !canReadOrganizations
          ? 'forbidden'
          : !coreSameScope
            ? 'loading'
            : coreSlice.requestKey !== coreRequestKey && coreSlice.status !== 'ready'
              ? 'loading'
              : coreSlice.status;

  const isRefreshing =
    isApiMode &&
    isAuthenticated &&
    isValidId &&
    canReadOrganizations &&
    coreSameScope &&
    coreSlice.status === 'ready' &&
    coreSlice.requestKey !== coreRequestKey;

  const organization = useMemo<OrganizationDetailViewModel | null>(() => {
    if (!coreSameScope || !coreSlice.data) return null;
    return mapOrganizationDetailDto(coreSlice.data);
  }, [coreSameScope, coreSlice.data]);

  const coreReady = coreStatus === 'ready' && Boolean(organization);

  // 2. Eager overview-supporting resources (only fired once core org exists & is authorized)
  const rawSubscriptionState = useScopedSection({
    enabled: coreReady,
    authorized: canReadBilling,
    scopeKey,
    requestKey: `${scopeKey}:sub:${nonces.subscription}`,
    emptyValue: null as Awaited<
      ReturnType<typeof platformService.getTenantSubscriptionDetail>
    >['data'] | null,
    fetcher: (signal) =>
      platformService
        .getTenantSubscriptionDetail(canonicalId, {
          signal,
          suppressForbiddenHandler: true,
        })
        .then((res) => res.data),
  });

  // Avoid calling GET /plans when the organization has no assigned plan ID in either
  // core org details or subscription response.
  const hasPlanIdToResolve = Boolean(
    organization?.planId ||
      rawSubscriptionState.data?.commercialProfile?.planId ||
      rawSubscriptionState.data?.subscriptionState?.planId
  );

  const plansState = useScopedSection<PlatformPlanDto[]>({
    enabled: coreReady && hasPlanIdToResolve,
    authorized: canReadBilling,
    scopeKey,
    requestKey: `${scopeKey}:plans:${nonces.plans}`,
    emptyValue: [],
    fetcher: (signal) =>
      platformService
        .listPlansNormalized(undefined, { signal, suppressForbiddenHandler: true })
        .then((res) => res.data),
  });

  const plansById = useMemo(() => {
    const map = new Map<string, PlatformPlanDto>();
    for (const plan of plansState.data) {
      map.set(plan.id, plan);
    }
    return map;
  }, [plansState.data]);

  const subscriptionView = useMemo<OrganizationSubscriptionViewModel | null>(
    () =>
      rawSubscriptionState.data
        ? mapSubscriptionDetailDto(rawSubscriptionState.data, plansById)
        : null,
    [rawSubscriptionState.data, plansById]
  );

  const provisioningState = useScopedSection<OrganizationProvisioningViewModel | null>({
    enabled: coreReady,
    authorized: canReadOrganizations,
    scopeKey,
    requestKey: `${scopeKey}:prov:${provisioningPage}:${nonces.provisioning}`,
    emptyValue: null,
    fetcher: (signal) =>
      platformService
        .getTenantProvisioningHistory(canonicalId, {
          signal,
          params: {
            page: provisioningPage,
            limit: DETAIL_RELATED_LIST_LIMIT,
            stageLogsLimit: 200,
          },
          suppressForbiddenHandler: true,
        })
        .then((res) => mapProvisioningHistoryDto(res.data)),
  });

  // Preserve page-1 latest job for Overview status summary while paginating history.
  const [cachedLatestJob, setCachedLatestJob] = useState<{
    scopeKey: string;
    job: OrganizationProvisioningViewModel['latestJob'];
  }>({ scopeKey: 'inactive', job: null });

  useEffect(() => {
    if (
      provisioningPage === 1 &&
      provisioningState.status === 'ready'
    ) {
      const handle = setTimeout(() => {
        setCachedLatestJob({
          scopeKey,
          job: provisioningState.data?.latestJob ?? null,
        });
      }, 0);
      return () => clearTimeout(handle);
    }
    return undefined;
  }, [provisioningPage, provisioningState.status, provisioningState.data, scopeKey]);

  const provisioningLatestJob =
    provisioningPage === 1 && provisioningState.status === 'ready'
      ? provisioningState.data?.latestJob ?? null
      : cachedLatestJob.scopeKey === scopeKey
        ? cachedLatestJob.job
        : provisioningState.data?.latestJob ?? null;

  const lifecycleState = useScopedSection<OrganizationLifecycleEventItem[]>({
    enabled: coreReady,
    authorized: canReadOrganizations,
    scopeKey,
    requestKey: `${scopeKey}:lc:${nonces.lifecycle}`,
    emptyValue: EMPTY_LIFECYCLE,
    fetcher: (signal) =>
      platformService
        .listTenantLifecycleEvents(canonicalId, {
          signal,
          suppressForbiddenHandler: true,
        })
        .then((res) => res.data.items.map(mapLifecycleEventDto)),
  });

  // 3. Tab-scoped lazy resources (cached per scopeKey; least-privilege loading)
  const ownerInvitationsState = useScopedSection<OrganizationOwnerInvitationItem[]>({
    enabled: coreReady && (hasVisitedTab('profile') || hasVisitedTab('onboarding')),
    authorized: canReadOrganizations,
    scopeKey,
    requestKey: `${scopeKey}:inv:${nonces.invitations}`,
    emptyValue: EMPTY_INVITATIONS,
    fetcher: (signal) =>
      platformService
        .listOrganizationOwnerInvitations(canonicalId, {
          signal,
          suppressForbiddenHandler: true,
        })
        .then((res) => res.data.items.map(mapOwnerInvitationDto)),
  });

  const invoicesState = useScopedSection<OrganizationInvoiceItem[]>({
    enabled: coreReady && hasVisitedTab('subscription'),
    authorized: canReadBilling,
    scopeKey,
    requestKey: `${scopeKey}:invs:${nonces.invoices}`,
    emptyValue: EMPTY_INVOICES,
    truncationLimit: DETAIL_RELATED_LIST_LIMIT,
    fetcher: (signal) =>
      platformService
        .listBillingInvoices(
          {
            tenantId: canonicalId,
            page: 1,
            limit: DETAIL_RELATED_LIST_LIMIT,
          },
          { signal, suppressForbiddenHandler: true }
        )
        .then((res) => res.data.items.map(mapInvoiceListItemDto)),
  });

  const registrationReviewState =
    useScopedSection<OrganizationRegistrationReviewItem | null>({
      enabled: coreReady && hasVisitedTab('onboarding'),
      authorized: canReadOrganizations,
      scopeKey,
      requestKey: `${scopeKey}:reg:${nonces.registration}`,
      emptyValue: null,
      fetcher: (signal) =>
        // Backend listRegistrationReviews ignores page/limit and returns the unique
        // review row per tenantId.
        platformService
          .listRegistrationReviews(
            { tenantId: canonicalId },
            { signal, suppressForbiddenHandler: true }
          )
          .then((res) => {
            const first = res.data.items[0];
            return first ? mapRegistrationReviewDto(first) : null;
          }),
    });

  const supportTicketsState = useScopedSection<OrganizationSupportTicketItem[]>({
    enabled: coreReady && hasVisitedTab('support_ops'),
    authorized: canReadSupportTickets,
    scopeKey,
    requestKey: `${scopeKey}:tck:${nonces.tickets}`,
    emptyValue: EMPTY_TICKETS,
    truncationLimit: DETAIL_RELATED_LIST_LIMIT,
    fetcher: (signal) =>
      platformService
        .listSupportTickets(
          {
            tenantId: canonicalId,
            page: 1,
            limit: DETAIL_RELATED_LIST_LIMIT,
          },
          { signal, suppressForbiddenHandler: true }
        )
        .then((res) => res.data.items.map(mapSupportTicketSummaryDto)),
  });

  const exceptionsState = useScopedSection<OrganizationExceptionItem[]>({
    enabled: coreReady && hasVisitedTab('support_ops'),
    authorized: canReadExceptions,
    scopeKey,
    requestKey: `${scopeKey}:exc:${nonces.exceptions}`,
    emptyValue: EMPTY_EXCEPTIONS,
    truncationLimit: DETAIL_RELATED_LIST_LIMIT,
    fetcher: (signal) =>
      platformService
        .listExceptions(
          {
            tenantId: canonicalId,
            page: 1,
            limit: DETAIL_RELATED_LIST_LIMIT,
          },
          { signal, suppressForbiddenHandler: true }
        )
        .then((res) => res.data.items.map(mapExceptionSummaryDto)),
  });

  const approvalsState = useScopedSection<OrganizationApprovalItem[]>({
    enabled: coreReady && hasVisitedTab('tasks_approvals'),
    authorized: canReadApprovals,
    scopeKey,
    requestKey: `${scopeKey}:apr:${nonces.approvals}`,
    emptyValue: EMPTY_APPROVALS,
    truncationLimit: DETAIL_RELATED_LIST_LIMIT,
    fetcher: (signal) =>
      platformService
        .listApprovals(
          {
            tenantId: canonicalId,
            page: 1,
            limit: DETAIL_RELATED_LIST_LIMIT,
          },
          { signal, suppressForbiddenHandler: true }
        )
        .then((res) => res.data.items.map(mapApprovalSummaryDto)),
  });

  const auditLogsState = useScopedSection<OrganizationAuditActivityItem[]>({
    enabled: coreReady && hasVisitedTab('activity'),
    authorized: canReadAuditLogs,
    scopeKey,
    requestKey: `${scopeKey}:aud:${nonces.audit}`,
    emptyValue: EMPTY_AUDIT,
    truncationLimit: DETAIL_RELATED_LIST_LIMIT,
    fetcher: (signal) =>
      platformService
        .listAuditLogs(
          {
            tenantId: canonicalId,
            page: 1,
            limit: DETAIL_RELATED_LIST_LIMIT,
          },
          { signal, suppressForbiddenHandler: true }
        )
        .then((res) => res.data.items.map(mapAuditActivityDto)),
  });

  return {
    isApiMode,
    organizationId,
    isValidId,
    permissions: {
      canReadOrganizations,
      canUpdateOrganizations,
      canCreateOrganizations,
      canManageLifecycle,
      canManageCampuses,
      canReadBilling,
      canReadSupportTickets,
      canReadExceptions,
      canReadApprovals,
      canReadAuditLogs,
    },
    coreStatus,
    organization,
    coreError: coreSameScope ? coreSlice.error : null,
    isRefreshing,
    lastLoadedAt: coreSameScope ? coreSlice.lastLoadedAt : null,
    refreshAll,
    retryCore: () => bump('core'),
    subscription: {
      status: rawSubscriptionState.status,
      data: subscriptionView,
      error: rawSubscriptionState.error,
      retry: () => {
        bump('subscription');
        bump('plans');
      },
    },
    plansStatus: plansState.status,
    retryPlans: () => bump('plans'),
    invoices: {
      ...invoicesState,
      retry: () => bump('invoices'),
    },
    provisioning: {
      ...provisioningState,
      retry: () => bump('provisioning'),
    },
    provisioningLatestJob,
    provisioningPage,
    setProvisioningPage,
    lifecycleEvents: {
      ...lifecycleState,
      retry: () => bump('lifecycle'),
    },
    ownerInvitations: {
      ...ownerInvitationsState,
      retry: () => bump('invitations'),
    },
    registrationReview: {
      ...registrationReviewState,
      retry: () => bump('registration'),
    },
    supportTickets: {
      ...supportTicketsState,
      retry: () => bump('tickets'),
    },
    exceptions: {
      ...exceptionsState,
      retry: () => bump('exceptions'),
    },
    approvals: {
      ...approvalsState,
      retry: () => bump('approvals'),
    },
    auditLogs: {
      ...auditLogsState,
      retry: () => bump('audit'),
    },
  };
}
