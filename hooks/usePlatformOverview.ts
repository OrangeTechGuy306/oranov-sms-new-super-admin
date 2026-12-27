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
  PlatformAnalyticsDto,
  PlatformApprovalItemDto,
  PlatformAuditLogItemDto,
  PlatformOperationalExceptionItemDto,
  PlatformOrganizationSummaryDto,
  PlatformOverviewMetricsDto,
  PlatformPlanDto,
  PlatformSubscriptionListItemDto,
  PlatformSupportTicketListItemDto,
  PlatformSystemMonitoringDto,
} from '@/lib/api/contracts';
import {
  OVERVIEW_LIST_FETCH_LIMIT,
  OVERVIEW_ORGS_FETCH_LIMIT,
  computeOverviewWidgetCounts,
  mapAuditLogPreview,
  mapLifecycleDistribution,
  mapOperationalQueuesFromApi,
  mapPlanDistribution,
  mapReadinessComponents,
  sanitizeOverviewError,
  type SanitizedOverviewError,
} from '@/lib/overview/platformOverviewMapper';

export type OverviewSectionStatus =
  | 'idle'
  | 'loading'
  | 'success'
  | 'forbidden'
  | 'error';

export interface OverviewSectionState<T> {
  status: OverviewSectionStatus;
  data: T | null;
  error: SanitizedOverviewError | null;
}

export interface OverviewOrganizationsPayload {
  items: PlatformOrganizationSummaryDto[];
  total: number;
}

interface OverviewSectionsMap {
  overview: OverviewSectionState<PlatformOverviewMetricsDto>;
  analytics: OverviewSectionState<PlatformAnalyticsDto>;
  monitoring: OverviewSectionState<PlatformSystemMonitoringDto>;
  auditLogs: OverviewSectionState<PlatformAuditLogItemDto[]>;
  organizations: OverviewSectionState<OverviewOrganizationsPayload>;
  approvals: OverviewSectionState<PlatformApprovalItemDto[]>;
  exceptions: OverviewSectionState<PlatformOperationalExceptionItemDto[]>;
  supportTickets: OverviewSectionState<PlatformSupportTicketListItemDto[]>;
  subscriptions: OverviewSectionState<PlatformSubscriptionListItemDto[]>;
  plans: OverviewSectionState<PlatformPlanDto[]>;
}

interface OverviewFetchSnapshot {
  scopeKey: string;
  sections: OverviewSectionsMap;
  completedNonce: number | null;
  lastLoadedAt: string | null;
}

export interface UsePlatformOverviewState {
  isApiMode: boolean;
  isInitialLoading: boolean;
  isRefreshing: boolean;
  lastLoadedAt: string | null;
  overview: OverviewSectionState<PlatformOverviewMetricsDto>;
  analytics: OverviewSectionState<PlatformAnalyticsDto>;
  monitoring: OverviewSectionState<PlatformSystemMonitoringDto>;
  auditLogs: OverviewSectionState<PlatformAuditLogItemDto[]>;
  organizations: OverviewSectionState<OverviewOrganizationsPayload>;
  approvals: OverviewSectionState<PlatformApprovalItemDto[]>;
  exceptions: OverviewSectionState<PlatformOperationalExceptionItemDto[]>;
  supportTickets: OverviewSectionState<PlatformSupportTicketListItemDto[]>;
  subscriptions: OverviewSectionState<PlatformSubscriptionListItemDto[]>;
  plans: OverviewSectionState<PlatformPlanDto[]>;
  counts: ReturnType<typeof computeOverviewWidgetCounts>;
  lifecycle: ReturnType<typeof mapLifecycleDistribution>;
  planDistribution: ReturnType<typeof mapPlanDistribution>;
  readinessComponents: ReturnType<typeof mapReadinessComponents>;
  recentAuditPreview: ReturnType<typeof mapAuditLogPreview>;
  mappedQueues: ReturnType<typeof mapOperationalQueuesFromApi>;
  failedSectionLabels: string[];
  refresh: () => void;
}

function makeSection<T>(
  status: OverviewSectionStatus,
  data: T | null = null,
  error: SanitizedOverviewError | null = null
): OverviewSectionState<T> {
  return { status, data, error };
}

function createInitialSectionStates(): OverviewSectionsMap {
  return {
    overview: makeSection<PlatformOverviewMetricsDto>('idle'),
    analytics: makeSection<PlatformAnalyticsDto>('idle'),
    monitoring: makeSection<PlatformSystemMonitoringDto>('idle'),
    auditLogs: makeSection<PlatformAuditLogItemDto[]>('idle'),
    organizations: makeSection<OverviewOrganizationsPayload>('idle'),
    approvals: makeSection<PlatformApprovalItemDto[]>('idle'),
    exceptions: makeSection<PlatformOperationalExceptionItemDto[]>('idle'),
    supportTickets: makeSection<PlatformSupportTicketListItemDto[]>('idle'),
    subscriptions: makeSection<PlatformSubscriptionListItemDto[]>('idle'),
    plans: makeSection<PlatformPlanDto[]>('idle'),
  };
}

function classifySettledError<T>(
  reason: unknown
): OverviewSectionState<T> | null {
  if (reason instanceof PlatformApiError && reason.isCancelled()) {
    return null;
  }
  const sanitized = sanitizeOverviewError(reason);
  if (sanitized.isUnauthorized) {
    return makeSection<T>('error', null, sanitized);
  }
  if (sanitized.isForbidden) {
    return makeSection<T>('forbidden', null, sanitized);
  }
  return makeSection<T>('error', null, sanitized);
}

function deriveSectionView<T>(
  raw: OverviewSectionState<T>,
  permitted: boolean,
  isInFlight: boolean,
  isSameScope: boolean
): OverviewSectionState<T> {
  if (!permitted) {
    return makeSection<T>('forbidden');
  }
  if (!isSameScope) {
    return makeSection<T>('loading');
  }
  if (isInFlight && raw.status === 'idle') {
    return makeSection<T>('loading', raw.data);
  }
  return raw;
}

export function usePlatformOverview(): UsePlatformOverviewState {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === 'api';
  const isAuthenticated = authState === 'AUTHENTICATED';

  const canOverview = can('platform.overview.read');
  const canMonitoring = can('system.operations.read');
  const canAudit = can('audit.logs.read');
  const canOrganizations = can('organizations.read');
  const canApprovals = can('operations.approvals.read');
  const canExceptions = can('operations.exceptions.read');
  const canSupport = can('support.tickets.read');
  const canBilling = can('billing.subscriptions.read');

  const permMask = [
    canOverview ? 1 : 0,
    canMonitoring ? 1 : 0,
    canAudit ? 1 : 0,
    canOrganizations ? 1 : 0,
    canApprovals ? 1 : 0,
    canExceptions ? 1 : 0,
    canSupport ? 1 : 0,
    canBilling ? 1 : 0,
  ].join('');
  const scopeKey = isApiMode && isAuthenticated ? `${user?.id ?? 'anon'}:${permMask}` : 'inactive';

  const [snapshot, setSnapshot] = useState<OverviewFetchSnapshot>(() => ({
    scopeKey: 'inactive',
    sections: createInitialSectionStates(),
    completedNonce: null,
    lastLoadedAt: null,
  }));
  const [refreshNonce, setRefreshNonce] = useState(0);

  const epochRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  // Subscribe to explicit overview invalidations emitted by platformService mutations
  useEffect(() => {
    if (!isApiMode || !isAuthenticated) return;
    return platformQueryInvalidator.subscribe((prefix) => {
      if (
        platformQueryInvalidator.matches(platformQueryKeys.overview(), prefix) ||
        platformQueryInvalidator.matches(prefix, platformQueryKeys.overview())
      ) {
        setRefreshNonce((n) => n + 1);
      }
    });
  }, [isApiMode, isAuthenticated]);

  useEffect(() => {
    if (!isApiMode || !isAuthenticated) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      epochRef.current += 1;
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const epoch = ++epochRef.current;

    const reqOpts = {
      signal: controller.signal,
      suppressForbiddenHandler: true,
    };

    const applyPatch = <K extends keyof OverviewSectionsMap>(
      key: K,
      value: OverviewSectionsMap[K]
    ) => {
      if (epoch !== epochRef.current || controller.signal.aborted) return;
      setSnapshot((prev) => {
        const baseSections =
          prev.scopeKey === scopeKey ? prev.sections : createInitialSectionStates();
        return {
          ...prev,
          scopeKey,
          sections: {
            ...baseSections,
            [key]: value,
          },
        };
      });
    };

    const tasks: Promise<void>[] = [];

    if (canOverview) {
      tasks.push(
        platformService.getOverviewMetrics({ signal: controller.signal }).then(
          (res) => applyPatch('overview', makeSection('success', res.data)),
          (err) => {
            const next = classifySettledError<PlatformOverviewMetricsDto>(err);
            if (next) applyPatch('overview', next);
          }
        )
      );
      tasks.push(
        platformService
          .getPlatformAnalytics({ granularity: 'month', timezone: 'UTC' }, reqOpts)
          .then(
            (res) => applyPatch('analytics', makeSection('success', res.data)),
            (err) => {
              const next = classifySettledError<PlatformAnalyticsDto>(err);
              if (next) applyPatch('analytics', next);
            }
          )
      );
    }

    if (canMonitoring) {
      tasks.push(
        platformService.getSystemMonitoring(reqOpts).then(
          (res) => applyPatch('monitoring', makeSection('success', res.data)),
          (err) => {
            const next = classifySettledError<PlatformSystemMonitoringDto>(err);
            if (next) applyPatch('monitoring', next);
          }
        )
      );
    }

    if (canAudit) {
      tasks.push(
        platformService.listAuditLogs({ page: 1, limit: 6 }, reqOpts).then(
          (res) =>
            applyPatch('auditLogs', makeSection('success', res.data.items)),
          (err) => {
            const next = classifySettledError<PlatformAuditLogItemDto[]>(err);
            if (next) applyPatch('auditLogs', next);
          }
        )
      );
    }

    if (canOrganizations) {
      tasks.push(
        platformService
          .listOrganizationsPaginated(
            { page: 1, limit: OVERVIEW_ORGS_FETCH_LIMIT },
            reqOpts
          )
          .then(
            (res) =>
              applyPatch(
                'organizations',
                makeSection('success', {
                  items: res.data,
                  total: res.meta.total,
                })
              ),
            (err) => {
              const next =
                classifySettledError<OverviewOrganizationsPayload>(err);
              if (next) applyPatch('organizations', next);
            }
          )
      );
    }

    if (canApprovals) {
      tasks.push(
        platformService
          .listApprovals({ page: 1, limit: OVERVIEW_LIST_FETCH_LIMIT }, reqOpts)
          .then(
            (res) =>
              applyPatch('approvals', makeSection('success', res.data.items)),
            (err) => {
              const next = classifySettledError<PlatformApprovalItemDto[]>(err);
              if (next) applyPatch('approvals', next);
            }
          )
      );
    }

    if (canExceptions) {
      tasks.push(
        platformService
          .listExceptions({ page: 1, limit: OVERVIEW_LIST_FETCH_LIMIT }, reqOpts)
          .then(
            (res) =>
              applyPatch('exceptions', makeSection('success', res.data.items)),
            (err) => {
              const next =
                classifySettledError<PlatformOperationalExceptionItemDto[]>(err);
              if (next) applyPatch('exceptions', next);
            }
          )
      );
    }

    if (canSupport) {
      tasks.push(
        platformService
          .listSupportTickets(
            { page: 1, limit: OVERVIEW_LIST_FETCH_LIMIT },
            reqOpts
          )
          .then(
            (res) =>
              applyPatch(
                'supportTickets',
                makeSection('success', res.data.items)
              ),
            (err) => {
              const next =
                classifySettledError<PlatformSupportTicketListItemDto[]>(err);
              if (next) applyPatch('supportTickets', next);
            }
          )
      );
    }

    if (canBilling) {
      tasks.push(
        platformService
          .listSubscriptions(
            { page: 1, limit: OVERVIEW_LIST_FETCH_LIMIT },
            reqOpts
          )
          .then(
            (res) =>
              applyPatch(
                'subscriptions',
                makeSection('success', res.data.items)
              ),
            (err) => {
              const next =
                classifySettledError<PlatformSubscriptionListItemDto[]>(err);
              if (next) applyPatch('subscriptions', next);
            }
          )
      );
      tasks.push(
        platformService.listPlansNormalized(undefined, reqOpts).then(
          (res) => applyPatch('plans', makeSection('success', res.data)),
          (err) => {
            const next = classifySettledError<PlatformPlanDto[]>(err);
            if (next) applyPatch('plans', next);
          }
        )
      );
    }

    void Promise.allSettled(tasks).finally(() => {
      if (epoch === epochRef.current && !controller.signal.aborted) {
        setSnapshot((prev) => ({
          scopeKey,
          sections:
            prev.scopeKey === scopeKey ? prev.sections : createInitialSectionStates(),
          completedNonce: refreshNonce,
          lastLoadedAt: new Date().toISOString(),
        }));
      }
    });

    return () => {
      controller.abort();
    };
  }, [
    isApiMode,
    isAuthenticated,
    scopeKey,
    refreshNonce,
    canOverview,
    canMonitoring,
    canAudit,
    canOrganizations,
    canApprovals,
    canExceptions,
    canSupport,
    canBilling,
  ]);

  const isSameScope = isApiMode && isAuthenticated && snapshot.scopeKey === scopeKey;
  const hasLoadedOnce = isSameScope && snapshot.completedNonce !== null;
  const isInFlight =
    isApiMode &&
    isAuthenticated &&
    (!isSameScope || snapshot.completedNonce !== refreshNonce);

  const sections = useMemo<OverviewSectionsMap>(() => {
    if (!isApiMode || !isAuthenticated) {
      return createInitialSectionStates();
    }
    const base = isSameScope ? snapshot.sections : createInitialSectionStates();
    return {
      overview: deriveSectionView(base.overview, canOverview, isInFlight, isSameScope),
      analytics: deriveSectionView(base.analytics, canOverview, isInFlight, isSameScope),
      monitoring: deriveSectionView(base.monitoring, canMonitoring, isInFlight, isSameScope),
      auditLogs: deriveSectionView(base.auditLogs, canAudit, isInFlight, isSameScope),
      organizations: deriveSectionView(
        base.organizations,
        canOrganizations,
        isInFlight,
        isSameScope
      ),
      approvals: deriveSectionView(base.approvals, canApprovals, isInFlight, isSameScope),
      exceptions: deriveSectionView(base.exceptions, canExceptions, isInFlight, isSameScope),
      supportTickets: deriveSectionView(
        base.supportTickets,
        canSupport,
        isInFlight,
        isSameScope
      ),
      subscriptions: deriveSectionView(
        base.subscriptions,
        canBilling,
        isInFlight,
        isSameScope
      ),
      plans: deriveSectionView(base.plans, canBilling, isInFlight, isSameScope),
    };
  }, [
    isApiMode,
    isAuthenticated,
    isSameScope,
    isInFlight,
    snapshot.sections,
    canOverview,
    canMonitoring,
    canAudit,
    canOrganizations,
    canApprovals,
    canExceptions,
    canSupport,
    canBilling,
  ]);

  const counts = useMemo(
    () =>
      computeOverviewWidgetCounts({
        overview: sections.overview.data,
        analytics: sections.analytics.data,
        monitoring: sections.monitoring.data,
        approvals: sections.approvals.data,
        exceptions: sections.exceptions.data,
        supportTickets: sections.supportTickets.data,
      }),
    [
      sections.overview.data,
      sections.analytics.data,
      sections.monitoring.data,
      sections.approvals.data,
      sections.exceptions.data,
      sections.supportTickets.data,
    ]
  );

  const lifecycle = useMemo(
    () => mapLifecycleDistribution(sections.analytics.data),
    [sections.analytics.data]
  );

  const planDistribution = useMemo(
    () => mapPlanDistribution(sections.analytics.data, sections.overview.data),
    [sections.analytics.data, sections.overview.data]
  );

  const readinessComponents = useMemo(
    () => mapReadinessComponents(sections.monitoring.data),
    [sections.monitoring.data]
  );

  const recentAuditPreview = useMemo(
    () =>
      sections.auditLogs.data
        ? mapAuditLogPreview(sections.auditLogs.data)
        : [],
    [sections.auditLogs.data]
  );

  const mappedQueues = useMemo(
    () =>
      mapOperationalQueuesFromApi({
        organizations: sections.organizations.data?.items ?? null,
        organizationsTotal: sections.organizations.data?.total ?? null,
        approvals: sections.approvals.data,
        exceptions: sections.exceptions.data,
        supportTickets: sections.supportTickets.data,
        subscriptions: sections.subscriptions.data,
        plans: sections.plans.data,
        monitoringProvisioningFailed:
          sections.monitoring.data?.queuesAndWorkers.provisioningFailed ?? null,
      }),
    [
      sections.organizations.data,
      sections.approvals.data,
      sections.exceptions.data,
      sections.supportTickets.data,
      sections.subscriptions.data,
      sections.plans.data,
      sections.monitoring.data,
    ]
  );

  const failedSectionLabels = useMemo(() => {
    const entries: Array<[string, OverviewSectionStatus]> = [
      ['Overview Metrics', sections.overview.status],
      ['Lifecycle Analytics', sections.analytics.status],
      ['System Monitoring', sections.monitoring.status],
      ['Audit Events', sections.auditLogs.status],
      ['Organizations', sections.organizations.status],
      ['Approvals Queue', sections.approvals.status],
      ['Exceptions Queue', sections.exceptions.status],
      ['Support Tickets', sections.supportTickets.status],
      ['Subscriptions', sections.subscriptions.status],
      ['Plans', sections.plans.status],
    ];
    return entries
      .filter(([, status]) => status === 'error')
      .map(([label]) => label);
  }, [sections]);

  return {
    isApiMode,
    isInitialLoading: isApiMode && isAuthenticated && !hasLoadedOnce && isInFlight,
    isRefreshing: isApiMode && isAuthenticated && hasLoadedOnce && isInFlight,
    lastLoadedAt: isSameScope ? snapshot.lastLoadedAt : null,
    ...sections,
    counts,
    lifecycle,
    planDistribution,
    readinessComponents,
    recentAuditPreview,
    mappedQueues,
    failedSectionLabels,
    refresh,
  };
}
