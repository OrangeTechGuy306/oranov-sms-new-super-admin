/**
 * Pure mappers and sanitizers translating verified Express backend responses
 * into view models for the Super Admin Platform Overview page.
 *
 * Security & data integrity rules:
 * - Zero fabricated metrics, fake org codes, fake operator names, or mock fallbacks.
 * - Missing/unauthorized/failed counts evaluate to `null` (rendered as "—"), never `0`.
 * - Audit log preview strips raw metadata, IP addresses, user agents, and trace IDs.
 * - API errors are defensively scrubbed so SQL, stack traces, or secrets never surface.
 */

import {
  CANONICAL_TENANT_LIFECYCLE_STATUSES,
  normalizeTenantLifecycleStatus,
  type CanonicalTenantLifecycleStatus,
} from '@/lib/lifecycle/canonical-lifecycle';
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
  PlatformApiError,
  getUserFriendlyPlatformError,
} from '@/lib/api/dataSource';
import type {
  OperationalQueueId,
  OperationalQueueItem,
} from '@/lib/operations/queues';

export const OVERVIEW_ORGS_FETCH_LIMIT = 100;
export const OVERVIEW_LIST_FETCH_LIMIT = 200;

export const OPEN_APPROVAL_STATUSES = new Set([
  'PENDING',
  'IN_REVIEW',
  'INFO_REQUESTED',
  'ESCALATED',
]);

export const OPEN_EXCEPTION_STATUSES = new Set([
  'OPEN',
  'TRIAGED',
  'IN_PROGRESS',
  'ESCALATED',
]);

export const OPEN_TICKET_STATUSES = new Set([
  'OPEN',
  'IN_PROGRESS',
  'WAITING_ON_TENANT',
  'ESCALATED',
  'REOPENED',
]);

export const SUBSCRIPTION_EXCEPTION_STATUSES = new Set([
  'PAST_DUE',
  'GRACE_PERIOD',
  'SUSPENDED',
  'EXPIRED',
]);

const TERMINAL_LIFECYCLE_STATUSES = new Set<string>([
  'cancelled',
  'archived',
  'closed',
]);

const INTERNAL_ERROR_LEAK_PATTERNS = [
  /\bselect\s+.+\s+from\b/i,
  /\binsert\s+into\b/i,
  /\bupdate\s+\w+\s+set\b/i,
  /\bdelete\s+from\b/i,
  /postgresql:\/\//i,
  /postgres:\/\//i,
  /redis:\/\//i,
  /\beconnrefused\b/i,
  /\bat\s+[\w.<>]+\s*\([^)]*:\d+:\d+\)/i,
  /\bstack\s*:/i,
  /\bpassword_pepper\b/i,
  /\bjwt_secret\b/i,
  /\bsyntax\s+error\s+at\s+or\s+near\b/i,
  /\bpg_\w+\b/i,
];

const PLAN_BAR_COLORS = [
  '#2563eb',
  '#4f46e5',
  '#0891b2',
  '#059669',
  '#d97706',
  '#7c3aed',
];

export interface SanitizedOverviewError {
  title: string;
  message: string;
  statusCode?: number;
  code?: string;
  retryable: boolean;
  isForbidden: boolean;
  isUnauthorized: boolean;
  isInvalidResponse: boolean;
}

export interface OverviewPlanDistributionRow {
  planId: string;
  planName: string;
  planCode?: string;
  count: number;
  color: string;
}

export interface OverviewReadinessComponent {
  id: string;
  name: string;
  category: string;
  status: 'healthy' | 'warning' | 'critical' | 'neutral';
  label: string;
  detail: string;
}

export interface OverviewAuditPreviewItem {
  id: string;
  actionLabel: string;
  occurredAt: string;
  outcome: string;
  outcomeVariant: 'success' | 'warning' | 'error' | 'neutral';
  summary: string;
  actorLabel: string;
}

export interface OverviewWidgetCounts {
  totalOrganizations: number | null;
  activeOrganizations: number | null;
  trialOrganizations: number | null;
  suspendedOrganizations: number | null;
  cancelledOrganizations: number | null;
  pendingOnboardingOrganizations: number | null;
  undergoingOnboardingOrganizations: number | null;
  awaitingActivationOrganizations: number | null;
  cancellationPendingOrganizations: number | null;
  closedAndArchivedOrganizations: number | null;
  provisioningInProgress: number | null;
  provisioningFailed: number | null;
  pendingApprovals: number | null;
  pendingApprovalsTruncated: boolean;
  openExceptions: number | null;
  openExceptionsTruncated: boolean;
  openSupportTickets: number | null;
  openSupportTicketsTruncated: boolean;
  openIncidents: number | null;
  openOperationalItemsTotal: number | null;
  openOperationalItemsPartial: boolean;
  pastDueInvoicesCount: number | null;
  failedPaymentsCount: number | null;
  activeAddonsCount: number | null;
  monitoredServicesHealthy: number | null;
  monitoredServicesTotal: number | null;
}

export interface MappedApiOperationalQueues {
  queues: Record<OperationalQueueId, OperationalQueueItem[]>;
  truncatedByQueue: Partial<Record<OperationalQueueId, boolean>>;
  sourceNotes: Partial<Record<OperationalQueueId, string>>;
}

export function createEmptyLifecycleCounts(): Record<
  CanonicalTenantLifecycleStatus,
  number
> {
  const counts = {} as Record<CanonicalTenantLifecycleStatus, number>;
  for (const status of CANONICAL_TENANT_LIFECYCLE_STATUSES) {
    counts[status] = 0;
  }
  return counts;
}

export function containsInternalErrorLeak(text: string): boolean {
  if (!text) return false;
  return INTERNAL_ERROR_LEAK_PATTERNS.some((pattern) => pattern.test(text));
}

export function sanitizeOverviewError(error: unknown): SanitizedOverviewError {
  if (error instanceof PlatformApiError) {
    const friendly = getUserFriendlyPlatformError(error);
    const isServer = error.isServerError() && !error.isInvalidResponse();
    const isNetwork = error.isNetworkError();
    const rawMsg = friendly.message || '';
    const shouldReplaceMessage =
      isServer ||
      (isNetwork && containsInternalErrorLeak(rawMsg)) ||
      containsInternalErrorLeak(rawMsg);

    const message = shouldReplaceMessage
      ? isNetwork
        ? 'Unable to reach the platform service endpoint. Check connectivity and retry.'
        : 'The platform service encountered an unexpected error. Please retry.'
      : rawMsg;

    return {
      title: friendly.title,
      message,
      statusCode: error.statusCode,
      code: error.code,
      retryable: friendly.retryable,
      isForbidden: error.isAuthorizationError(),
      isUnauthorized: error.isAuthError(),
      isInvalidResponse: error.isInvalidResponse(),
    };
  }

  return {
    title: 'Unexpected Error',
    message: 'An unexpected error occurred while loading platform overview data.',
    retryable: true,
    isForbidden: false,
    isUnauthorized: false,
    isInvalidResponse: false,
  };
}

export function formatMinorCurrency(
  minorUnits: number,
  currencyCode = 'NGN',
  locale = 'en-US'
): string {
  const safeMinor = Number.isFinite(minorUnits) ? minorUnits : 0;
  const major = safeMinor / 100;
  const code = (currencyCode || 'NGN').trim().toUpperCase();
  const hasFraction = Math.abs(safeMinor % 100) !== 0;

  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: hasFraction ? 2 : 0,
      maximumFractionDigits: hasFraction ? 2 : 0,
    }).format(major);
  } catch {
    return `${code} ${major.toLocaleString(locale, {
      minimumFractionDigits: hasFraction ? 2 : 0,
      maximumFractionDigits: hasFraction ? 2 : 0,
    })}`;
  }
}

export function mapLifecycleDistribution(
  analytics: PlatformAnalyticsDto | null
): {
  byLifecycle: Record<CanonicalTenantLifecycleStatus, number>;
  available: boolean;
} {
  const byLifecycle = createEmptyLifecycleCounts();
  if (!analytics) {
    return { byLifecycle, available: false };
  }

  for (const row of analytics.institutions.lifecycleDistribution) {
    const normalized = normalizeTenantLifecycleStatus(row.status);
    if (normalized !== 'unknown') {
      byLifecycle[normalized] += row.count;
    }
  }
  return { byLifecycle, available: true };
}

function getDeterministicPlanColor(key: string, index: number): string {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return PLAN_BAR_COLORS[(hash + index) % PLAN_BAR_COLORS.length];
}

export function mapPlanDistribution(
  analytics: PlatformAnalyticsDto | null,
  overview: PlatformOverviewMetricsDto | null
): {
  rows: OverviewPlanDistributionRow[];
  totalSubscriptions: number;
  source: 'analytics' | 'overview' | 'unavailable';
} {
  if (analytics) {
    const rows = analytics.subscriptions.byPlan.map((entry, idx) => ({
      planId: entry.planId,
      planName: entry.planName,
      planCode: entry.planCode,
      count: entry.count,
      color: getDeterministicPlanColor(entry.planCode || entry.planId, idx),
    }));
    const totalSubscriptions = rows.reduce((sum, r) => sum + r.count, 0);
    return { rows, totalSubscriptions, source: 'analytics' };
  }

  if (overview) {
    const countsByPlan = new Map<string, number>();
    for (const entry of overview.subscriptionDistribution) {
      countsByPlan.set(
        entry.planId,
        (countsByPlan.get(entry.planId) ?? 0) + entry.count
      );
    }
    const rows = Array.from(countsByPlan.entries()).map(
      ([planId, count], idx) => ({
        planId,
        planName: planId,
        count,
        color: getDeterministicPlanColor(planId, idx),
      })
    );
    const totalSubscriptions = rows.reduce((sum, r) => sum + r.count, 0);
    return { rows, totalSubscriptions, source: 'overview' };
  }

  return { rows: [], totalSubscriptions: 0, source: 'unavailable' };
}

export function mapReadinessComponents(
  monitoring: PlatformSystemMonitoringDto | null
): OverviewReadinessComponent[] {
  if (!monitoring) {
    return [];
  }

  const pg = monitoring.infrastructure.postgresql;
  const pgStatus = pg.status.toLowerCase();
  const pgLatency =
    typeof pg.latencyMs === 'number' ? `${pg.latencyMs}ms latency` : 'Reachable';

  const redis = monitoring.infrastructure.redis;
  const redisStatus = redis.status.toLowerCase();
  const redisLatency =
    typeof redis.latencyMs === 'number'
      ? `${redis.latencyMs}ms latency`
      : 'No latency sample';

  const {
    activeWorkerHeartbeats,
    schedulerDlqJobs,
    provisioningInProgress,
    provisioningFailed,
  } = monitoring.queuesAndWorkers;

  const workerStatus: OverviewReadinessComponent['status'] =
    redisStatus !== 'up'
      ? 'neutral'
      : schedulerDlqJobs > 0
      ? 'warning'
      : activeWorkerHeartbeats > 0
      ? 'healthy'
      : 'warning';

  const workerLabel =
    redisStatus !== 'up'
      ? 'Unavailable'
      : schedulerDlqJobs > 0
      ? `${schedulerDlqJobs} DLQ Job(s)`
      : activeWorkerHeartbeats > 0
      ? 'Active'
      : 'No Heartbeat';

  const provStatus: OverviewReadinessComponent['status'] =
    provisioningFailed > 0
      ? 'critical'
      : provisioningInProgress > 0
      ? 'warning'
      : 'healthy';

  const provLabel =
    provisioningFailed > 0
      ? `${provisioningFailed} Failed`
      : provisioningInProgress > 0
      ? `${provisioningInProgress} Running`
      : 'Healthy';

  return [
    {
      id: 'infra_postgresql',
      name: 'PostgreSQL Database',
      category: 'Core Persistence',
      status: pgStatus === 'up' ? 'healthy' : 'critical',
      label: pgStatus === 'up' ? 'Healthy' : pg.status,
      detail: pgStatus === 'up' ? pgLatency : 'Database check reported degraded state',
    },
    {
      id: 'infra_redis',
      name: 'Redis Cache & Queues',
      category: 'Session & Queue Broker',
      status:
        redisStatus === 'up'
          ? 'healthy'
          : redisStatus === 'degraded'
          ? 'warning'
          : 'neutral',
      label:
        redisStatus === 'up'
          ? 'Healthy'
          : redisStatus === 'degraded'
          ? 'Degraded'
          : 'Unavailable',
      detail:
        redisStatus === 'up'
          ? redisLatency
          : 'Broker telemetry unavailable or offline',
    },
    {
      id: 'infra_workers',
      name: 'Background Workers',
      category: 'Schedulers & DLQ',
      status: workerStatus,
      label: workerLabel,
      detail: `${activeWorkerHeartbeats} active heartbeat(s) • ${schedulerDlqJobs} DLQ job(s)`,
    },
    {
      id: 'infra_provisioning',
      name: 'Provisioning Pipeline',
      category: 'Tenant Orchestration',
      status: provStatus,
      label: provLabel,
      detail: `${provisioningInProgress} in progress • ${provisioningFailed} failed`,
    },
  ];
}

function shortId(id: string | null | undefined): string {
  if (!id) return 'System';
  const trimmed = id.trim();
  return trimmed.length > 8 ? trimmed.slice(0, 8) : trimmed;
}

export function mapAuditLogPreview(
  items: PlatformAuditLogItemDto[]
): OverviewAuditPreviewItem[] {
  return items.slice(0, 6).map((item) => {
    const upperOutcome = item.outcome.toUpperCase();
    const outcomeVariant: OverviewAuditPreviewItem['outcomeVariant'] =
      upperOutcome === 'SUCCESS'
        ? 'success'
        : upperOutcome === 'FAILURE' || upperOutcome === 'DENIED'
        ? 'error'
        : upperOutcome === 'PARTIAL'
        ? 'warning'
        : 'neutral';

    const resourceText = item.resourceId
      ? `${item.resourceType.replace(/_/g, ' ')} (${shortId(item.resourceId)})`
      : item.resourceType.replace(/_/g, ' ');

    const actorTypeClean = item.actorType.replace(/_/g, ' ').toLowerCase();
    const actorLabel = item.actorId
      ? `${actorTypeClean} (${shortId(item.actorId)})`
      : actorTypeClean;

    return {
      id: item.id,
      actionLabel: item.action.replace(/[._]/g, ' '),
      occurredAt: item.occurredAt,
      outcome: upperOutcome,
      outcomeVariant,
      summary: `Resource: ${resourceText}`,
      actorLabel,
    };
  });
}

function mapSeverity(
  raw: string | undefined
): 'low' | 'medium' | 'high' | 'critical' {
  const upper = (raw || '').toUpperCase();
  if (upper === 'CRITICAL' || upper === 'URGENT') return 'critical';
  if (upper === 'HIGH') return 'high';
  if (upper === 'LOW') return 'low';
  return 'medium';
}

export function mapOperationalQueuesFromApi(params: {
  organizations: PlatformOrganizationSummaryDto[] | null;
  organizationsTotal: number | null;
  approvals: PlatformApprovalItemDto[] | null;
  exceptions: PlatformOperationalExceptionItemDto[] | null;
  supportTickets: PlatformSupportTicketListItemDto[] | null;
  subscriptions: PlatformSubscriptionListItemDto[] | null;
  plans: PlatformPlanDto[] | null;
  monitoringProvisioningFailed: number | null;
}): MappedApiOperationalQueues {
  const {
    organizations,
    organizationsTotal,
    approvals,
    exceptions,
    supportTickets,
    subscriptions,
    plans,
    monitoringProvisioningFailed,
  } = params;

  const queues: Record<OperationalQueueId, OperationalQueueItem[]> = {
    new_registrations: [],
    pending_reviews: [],
    incomplete_onboarding: [],
    awaiting_activation: [],
    provisioning_exceptions: [],
    subscription_exceptions: [],
    suspended_organizations: [],
    cancellation_requests: [],
    unresolved_support_cases: [],
    administrative_approvals: [],
  };

  const truncatedByQueue: Partial<Record<OperationalQueueId, boolean>> = {};
  const sourceNotes: Partial<Record<OperationalQueueId, string>> = {};

  const orgById = new Map<string, PlatformOrganizationSummaryDto>();
  if (organizations) {
    for (const org of organizations) {
      orgById.set(org.id, org);
    }
  }

  const planById = new Map<string, PlatformPlanDto>();
  if (plans) {
    for (const plan of plans) {
      planById.set(plan.id, plan);
    }
  }

  const orgsTruncated =
    organizations !== null &&
    organizationsTotal !== null &&
    organizationsTotal > organizations.length;

  if (organizations) {
    for (const org of organizations) {
      const lifecycle = normalizeTenantLifecycleStatus(
        org.lifecycleStatus || org.status
      );
      const isTerminal = TERMINAL_LIFECYCLE_STATUSES.has(lifecycle);
      const plan = org.planId ? planById.get(org.planId) : undefined;
      const planName = plan?.name || org.planId || undefined;
      const createdAt = org.createdAt || org.updatedAt || '';
      const updatedAt = org.updatedAt || org.createdAt || '';

      const base = {
        organizationId: org.id,
        organizationName: org.name,
        organizationCode: org.code,
        planId: org.planId ?? undefined,
        planName,
        lifecycleStatus: lifecycle,
        onboardingStatus: org.onboardingStatus,
        createdAt,
        updatedAt,
      };

      if (lifecycle === 'draft' || lifecycle === 'registration_pending') {
        queues.new_registrations.push({
          ...base,
          id: `q_reg_${org.id}`,
          queueId: 'new_registrations',
          title: org.name,
          subtitle: `${org.institutionType ? org.institutionType.replace(/_/g, ' ') : org.classification}${org.country ? ` • ${org.country}` : ''}${planName ? ` • ${planName}` : ''}`,
          severity: lifecycle === 'registration_pending' ? 'high' : 'medium',
          statusBadge: lifecycle,
          actionLabel: 'Review Registration',
          href: `/organizations/${org.id}`,
        });
      }

      if (
        lifecycle === 'registration_pending' ||
        lifecycle === 'awaiting_configuration'
      ) {
        queues.pending_reviews.push({
          ...base,
          id: `q_rev_${org.id}`,
          queueId: 'pending_reviews',
          title: org.name,
          subtitle: `Lifecycle: ${lifecycle.replace(/_/g, ' ')}${org.onboardingStatus ? ` • Onboarding: ${org.onboardingStatus.replace(/_/g, ' ')}` : ''}`,
          severity: 'high',
          statusBadge: lifecycle,
          actionLabel: 'Inspect Review Status',
          href: `/organizations/${org.id}?tab=readiness`,
        });
      }

      if (
        lifecycle === 'onboarding_in_progress' ||
        lifecycle === 'awaiting_configuration' ||
        (!isTerminal &&
          lifecycle !== 'draft' &&
          org.onboardingStatus &&
          org.onboardingStatus !== 'completed')
      ) {
        queues.incomplete_onboarding.push({
          ...base,
          id: `q_onb_${org.id}`,
          queueId: 'incomplete_onboarding',
          title: org.name,
          subtitle: `Onboarding: ${(org.onboardingStatus || 'in_progress').replace(/_/g, ' ')}${org.country ? ` • ${org.country}` : ''}`,
          severity: lifecycle === 'awaiting_configuration' ? 'high' : 'medium',
          statusBadge: org.onboardingStatus || lifecycle,
          actionLabel: 'Open Onboarding',
          href: `/organizations/${org.id}?tab=onboarding`,
        });
      }

      if (lifecycle === 'awaiting_activation') {
        queues.awaiting_activation.push({
          ...base,
          id: `q_act_${org.id}`,
          queueId: 'awaiting_activation',
          title: org.name,
          subtitle: `Lifecycle: awaiting activation${planName ? ` • ${planName}` : ''}${org.country ? ` • ${org.country}` : ''}`,
          severity: 'high',
          statusBadge: 'awaiting_activation',
          actionLabel: 'Review Activation',
          href: `/organizations/${org.id}?tab=onboarding`,
        });
      }

      if (lifecycle === 'suspended') {
        queues.suspended_organizations.push({
          ...base,
          id: `q_susp_${org.id}`,
          queueId: 'suspended_organizations',
          title: org.name,
          subtitle: `Status: suspended${org.country ? ` • ${org.country}` : ''}${planName ? ` • ${planName}` : ''}`,
          severity: 'critical',
          statusBadge: 'suspended',
          actionLabel: 'Inspect Suspension',
          href: `/organizations/${org.id}`,
        });
      }

      if (lifecycle === 'cancellation_pending') {
        queues.cancellation_requests.push({
          ...base,
          id: `q_cancel_${org.id}`,
          queueId: 'cancellation_requests',
          title: org.name,
          subtitle: `Offboarding pending${org.country ? ` • ${org.country}` : ''}${planName ? ` • ${planName}` : ''}`,
          severity: 'high',
          statusBadge: 'cancellation_pending',
          actionLabel: 'Manage Offboarding',
          href: `/organizations/${org.id}`,
        });
      }
    }

    if (orgsTruncated) {
      for (const qId of [
        'new_registrations',
        'pending_reviews',
        'incomplete_onboarding',
        'awaiting_activation',
        'suspended_organizations',
        'cancellation_requests',
      ] as const) {
        truncatedByQueue[qId] = true;
      }
    }
  }

  if (exceptions) {
    const openProvisioningExceptions = exceptions.filter(
      (exc) =>
        OPEN_EXCEPTION_STATUSES.has(exc.status.toUpperCase()) &&
        exc.category.toUpperCase().includes('PROVISION')
    );
    for (const exc of openProvisioningExceptions) {
      const org = exc.tenantId ? orgById.get(exc.tenantId) : undefined;
      queues.provisioning_exceptions.push({
        id: `q_exc_${exc.id}`,
        queueId: 'provisioning_exceptions',
        organizationId: exc.tenantId || 'platform',
        organizationName: org?.name || (exc.tenantId ? `Tenant ${shortId(exc.tenantId)}` : 'Platform'),
        organizationCode: org?.code || exc.exceptionCode,
        planId: org?.planId ?? undefined,
        planName: org?.planId ? planById.get(org.planId)?.name || org.planId : undefined,
        lifecycleStatus: org
          ? normalizeTenantLifecycleStatus(org.lifecycleStatus || org.status)
          : 'unknown',
        title: `${exc.exceptionCode}: ${exc.title}`,
        subtitle: `${exc.category} • Status: ${exc.status.toLowerCase().replace(/_/g, ' ')}`,
        severity: mapSeverity(exc.severity),
        statusBadge: exc.status.toLowerCase(),
        createdAt: exc.createdAt,
        updatedAt: exc.updatedAt,
        actionLabel: 'Inspect Exception',
        href: `/exceptions?search=${encodeURIComponent(exc.exceptionCode)}`,
      });
    }
    if (exceptions.length >= OVERVIEW_LIST_FETCH_LIMIT) {
      truncatedByQueue.provisioning_exceptions = true;
    }
    if (
      openProvisioningExceptions.length === 0 &&
      monitoringProvisioningFailed !== null &&
      monitoringProvisioningFailed > 0
    ) {
      sourceNotes.provisioning_exceptions = `${monitoringProvisioningFailed} failed provisioning job(s) reported by monitoring with no open PROVISIONING exception records.`;
    }
  }

  if (subscriptions) {
    for (const sub of subscriptions) {
      const effStatus = (sub.effectiveStatus || '').toUpperCase();
      const orgLifecycle = normalizeTenantLifecycleStatus(
        sub.organizationLifecycleStatus
      );
      if (
        TERMINAL_LIFECYCLE_STATUSES.has(orgLifecycle) ||
        !SUBSCRIPTION_EXCEPTION_STATUSES.has(effStatus)
      ) {
        continue;
      }
      const org = orgById.get(sub.profile.tenantId);
      const plan = planById.get(sub.profile.planId);
      queues.subscription_exceptions.push({
        id: `q_sub_${sub.profile.tenantId}`,
        queueId: 'subscription_exceptions',
        organizationId: sub.profile.tenantId,
        organizationName: sub.organizationName,
        organizationCode: org?.code || sub.organizationSlug.toUpperCase(),
        planId: sub.profile.planId,
        planName: plan?.name || sub.profile.planId,
        lifecycleStatus: orgLifecycle,
        subscriptionStatus: effStatus.toLowerCase(),
        title: sub.organizationName,
        subtitle: `Subscription: ${effStatus.toLowerCase().replace(/_/g, ' ')} • Cycle: ${sub.profile.billingCycle.toLowerCase()}`,
        severity: effStatus === 'EXPIRED' || effStatus === 'SUSPENDED' ? 'critical' : 'high',
        statusBadge: effStatus.toLowerCase(),
        createdAt: sub.profile.updatedAt || '',
        updatedAt: sub.profile.updatedAt || '',
        actionLabel: 'Review Billing',
        href: `/organizations/${sub.profile.tenantId}/subscription`,
      });
    }
    if (subscriptions.length >= OVERVIEW_LIST_FETCH_LIMIT) {
      truncatedByQueue.subscription_exceptions = true;
    }
  }

  if (supportTickets) {
    for (const row of supportTickets) {
      const t = row.ticket;
      if (!OPEN_TICKET_STATUSES.has(t.status.toUpperCase())) {
        continue;
      }
      const org = orgById.get(t.tenantId);
      const plan = org?.planId ? planById.get(org.planId) : undefined;
      queues.unresolved_support_cases.push({
        id: `q_tck_${t.id}`,
        queueId: 'unresolved_support_cases',
        organizationId: t.tenantId,
        organizationName: row.organizationName,
        organizationCode: org?.code || t.ticketNumber,
        planId: org?.planId ?? undefined,
        planName: plan?.name || org?.planId || undefined,
        lifecycleStatus: org
          ? normalizeTenantLifecycleStatus(org.lifecycleStatus || org.status)
          : 'unknown',
        title: `${t.ticketNumber}: ${t.subject}`,
        subtitle: `${row.organizationName} • ${t.category.replace(/_/g, ' ')} • ${t.assignedTo ? `Assignee ${shortId(t.assignedTo)}` : 'Unassigned'}`,
        severity:
          t.status.toUpperCase() === 'ESCALATED'
            ? 'critical'
            : mapSeverity(t.priority),
        statusBadge: t.status.toLowerCase(),
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        actionLabel: 'Open Ticket Desk',
        href: `/support?ticket=${encodeURIComponent(t.id)}`,
      });
    }
    if (supportTickets.length >= OVERVIEW_LIST_FETCH_LIMIT) {
      truncatedByQueue.unresolved_support_cases = true;
    }
  }

  if (approvals) {
    let infoRequestedCount = 0;
    for (const apr of approvals) {
      if (!OPEN_APPROVAL_STATUSES.has(apr.status.toUpperCase())) {
        continue;
      }
      if (apr.status.toUpperCase() === 'INFO_REQUESTED') {
        infoRequestedCount += 1;
      }
      const org = apr.tenantId ? orgById.get(apr.tenantId) : undefined;
      queues.administrative_approvals.push({
        id: `q_apr_${apr.id}`,
        queueId: 'administrative_approvals',
        organizationId: apr.tenantId || 'platform',
        organizationName: org?.name || (apr.tenantId ? `Tenant ${shortId(apr.tenantId)}` : 'Platform Governance'),
        organizationCode: org?.code || (apr.tenantId ? shortId(apr.tenantId) : 'PLATFORM'),
        planId: org?.planId ?? undefined,
        planName: org?.planId ? planById.get(org.planId)?.name || org.planId : undefined,
        lifecycleStatus: org
          ? normalizeTenantLifecycleStatus(org.lifecycleStatus || org.status)
          : 'unknown',
        title: apr.title,
        subtitle: `${apr.category.replace(/_/g, ' ')} • Requested by operator ${shortId(apr.requestedBy)}`,
        severity: mapSeverity(apr.priority),
        statusBadge: apr.status.toLowerCase(),
        createdAt: apr.createdAt,
        updatedAt: apr.updatedAt,
        actionLabel: 'Review Approval',
        href: `/approvals?request=${encodeURIComponent(apr.id)}`,
      });
    }
    if (approvals.length >= OVERVIEW_LIST_FETCH_LIMIT) {
      truncatedByQueue.administrative_approvals = true;
    }
    if (infoRequestedCount > 0) {
      sourceNotes.administrative_approvals = `${infoRequestedCount} INFO_REQUESTED approval(s) shown here are excluded from the monitoring health summary badge count by the backend (TD-SA08-002).`;
    }
  }

  return { queues, truncatedByQueue, sourceNotes };
}

export function computeOverviewWidgetCounts(params: {
  overview: PlatformOverviewMetricsDto | null;
  analytics: PlatformAnalyticsDto | null;
  monitoring: PlatformSystemMonitoringDto | null;
  approvals: PlatformApprovalItemDto[] | null;
  exceptions: PlatformOperationalExceptionItemDto[] | null;
  supportTickets: PlatformSupportTicketListItemDto[] | null;
}): OverviewWidgetCounts {
  const { overview, analytics, monitoring, approvals, exceptions, supportTickets } =
    params;
  const { byLifecycle, available: hasLifecycle } =
    mapLifecycleDistribution(analytics);

  const pendingApprovals = monitoring
    ? monitoring.operationalQueues.pendingApprovals
    : approvals
    ? approvals.filter((a) => OPEN_APPROVAL_STATUSES.has(a.status.toUpperCase()))
        .length
    : null;
  const pendingApprovalsTruncated =
    !monitoring &&
    approvals !== null &&
    approvals.length >= OVERVIEW_LIST_FETCH_LIMIT;

  const openExceptions = monitoring
    ? monitoring.operationalQueues.openExceptions
    : analytics
    ? analytics.operations.openExceptions
    : exceptions
    ? exceptions.filter((e) => OPEN_EXCEPTION_STATUSES.has(e.status.toUpperCase()))
        .length
    : null;
  const openExceptionsTruncated =
    !monitoring &&
    !analytics &&
    exceptions !== null &&
    exceptions.length >= OVERVIEW_LIST_FETCH_LIMIT;

  const openSupportTickets = monitoring
    ? monitoring.operationalQueues.openSupportTickets
    : analytics
    ? analytics.operations.openSupportTickets
    : supportTickets
    ? supportTickets.filter((row) =>
        OPEN_TICKET_STATUSES.has(row.ticket.status.toUpperCase())
      ).length
    : null;
  const openSupportTicketsTruncated =
    !monitoring &&
    !analytics &&
    supportTickets !== null &&
    supportTickets.length >= OVERVIEW_LIST_FETCH_LIMIT;

  const openIncidents = monitoring
    ? monitoring.operationalQueues.openIncidents
    : analytics
    ? analytics.operations.activeIncidents
    : null;

  const opsParts = [openSupportTickets, pendingApprovals, openExceptions].filter(
    (v): v is number => v !== null
  );
  const openOperationalItemsTotal =
    opsParts.length > 0 ? opsParts.reduce((sum, n) => sum + n, 0) : null;
  const openOperationalItemsPartial = opsParts.length > 0 && opsParts.length < 3;

  const monitoredServicesHealthy = monitoring
    ? (monitoring.infrastructure.postgresql.status.toLowerCase() === 'up'
        ? 1
        : 0) +
      (monitoring.infrastructure.redis.status.toLowerCase() === 'up' ? 1 : 0)
    : null;

  return {
    totalOrganizations:
      overview?.tenants.totalRegistered ??
      analytics?.institutions.totalRegistered ??
      null,
    activeOrganizations:
      overview?.tenants.active ?? analytics?.institutions.active ?? null,
    trialOrganizations:
      overview?.tenants.trial ?? analytics?.institutions.trial ?? null,
    suspendedOrganizations:
      overview?.tenants.suspended ?? analytics?.institutions.suspended ?? null,
    cancelledOrganizations:
      overview?.tenants.cancelled ?? analytics?.institutions.cancelled ?? null,
    pendingOnboardingOrganizations:
      overview?.tenants.pendingOnboarding ?? null,
    undergoingOnboardingOrganizations: hasLifecycle
      ? byLifecycle.draft +
        byLifecycle.registration_pending +
        byLifecycle.onboarding_in_progress +
        byLifecycle.awaiting_configuration
      : overview?.tenants.pendingOnboarding ?? null,
    awaitingActivationOrganizations: hasLifecycle
      ? byLifecycle.awaiting_activation
      : null,
    cancellationPendingOrganizations: hasLifecycle
      ? byLifecycle.cancellation_pending
      : null,
    closedAndArchivedOrganizations: hasLifecycle
      ? byLifecycle.cancelled + byLifecycle.archived + byLifecycle.closed
      : overview?.tenants.cancelled ?? null,
    provisioningInProgress: monitoring
      ? monitoring.queuesAndWorkers.provisioningInProgress
      : null,
    provisioningFailed: monitoring
      ? monitoring.queuesAndWorkers.provisioningFailed
      : analytics
      ? analytics.operations.failedProvisioningJobs
      : null,
    pendingApprovals,
    pendingApprovalsTruncated,
    openExceptions,
    openExceptionsTruncated,
    openSupportTickets,
    openSupportTicketsTruncated,
    openIncidents,
    openOperationalItemsTotal,
    openOperationalItemsPartial,
    pastDueInvoicesCount: overview?.invoicesBreakdown.pastDueCount ?? null,
    failedPaymentsCount: overview?.failedPaymentsCount ?? null,
    activeAddonsCount: overview?.activeAddonsCount ?? null,
    monitoredServicesHealthy,
    monitoredServicesTotal: monitoring ? 2 : null,
  };
}
