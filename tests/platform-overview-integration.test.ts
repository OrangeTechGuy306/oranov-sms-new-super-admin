import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  platformApiClient,
} from '@/lib/api/platformApiClient';
import {
  PlatformApiError,
  withPlatformDataSourceMode,
} from '@/lib/api/dataSource';
import { platformService } from '@/lib/api/platformService';
import {
  platformAnalyticsSchema,
  platformApprovalItemSchema,
  platformAuditLogItemSchema,
  platformOperationalExceptionItemSchema,
  platformOverviewMetricsSchema,
  platformSupportTicketListItemSchema,
  platformSystemMonitoringSchema,
  type PlatformOrganizationSummaryDto,
} from '@/lib/api/contracts';
import {
  platformQueryInvalidator,
  platformQueryKeys,
} from '@/lib/api/queryUtils';
import { CANONICAL_TENANT_LIFECYCLE_STATUSES } from '@/lib/lifecycle/canonical-lifecycle';
import {
  OVERVIEW_LIST_FETCH_LIMIT,
  computeOverviewWidgetCounts,
  containsInternalErrorLeak,
  formatMinorCurrency,
  mapAuditLogPreview,
  mapLifecycleDistribution,
  mapOperationalQueuesFromApi,
  mapPlanDistribution,
  mapReadinessComponents,
  sanitizeOverviewError,
} from '@/lib/overview/platformOverviewMapper';

function jsonResp(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

const SAMPLE_OVERVIEW = {
  asOf: '2026-12-26T10:00:00.000Z',
  tenants: {
    totalRegistered: 4,
    active: 1,
    trial: 1,
    suspended: 1,
    cancelled: 0,
    pendingOnboarding: 1,
  },
  subscriptionDistribution: [
    { planId: 'plan_standard', status: 'ACTIVE', count: 1 },
    { planId: 'plan_pro', status: 'PAST_DUE', count: 1 },
  ],
  financialSummary: {
    currency: 'NGN',
    isMultiCurrency: false,
    currencies: ['NGN'],
    currencyBreakdown: [
      {
        currency: 'NGN',
        actualCollectedRevenueMinor: 15000000,
        netCollectedRevenueMinor: 15000000,
        pendingPaymentsMinor: 0,
        totalInvoicedMinor: 25000000,
        invoicePaidMinor: 15000000,
        outstandingBalanceMinor: 10000000,
        overdueBalanceMinor: 5000000,
        totalRefundedMinor: 0,
        invoiceRefundedMinor: 0,
        pendingRefundsMinor: 0,
        totalCreditNotesMinor: 0,
        remainingCreditNotesMinor: 0,
        projectedMrrMinor: 12500050,
        projectedArrMinor: 150000600,
        counts: {
          invoicesPaid: 2,
          invoicesOpen: 1,
          invoicesPastDue: 1,
          invoicesVoid: 0,
          paymentsSucceeded: 2,
          paymentsPending: 0,
          paymentsFailed: 1,
          refundsCompleted: 0,
          activeSubscriptions: 2,
        },
      },
    ],
    actualCollectedRevenueMinor: 15000000,
    netCollectedRevenueMinor: 15000000,
    pendingPaymentsMinor: 0,
    totalInvoicedMinor: 25000000,
    outstandingBalanceMinor: 10000000,
    overdueBalanceMinor: 5000000,
    totalRefundedMinor: 0,
    totalCreditNotesMinor: 0,
    projectedMrrMinor: 12500050,
    projectedArrMinor: 150000600,
    disclaimer:
      'Actual collected revenue reflects verified settled payments only; projected MRR/ARR reflects recurring active contracts.',
  },
  invoicesBreakdown: {
    paidCount: 2,
    openCount: 1,
    pastDueCount: 1,
    voidCount: 0,
  },
  failedPaymentsCount: 1,
  activeAddonsCount: 2,
};

const SAMPLE_ANALYTICS = {
  zeroPii: true as const,
  reportingPeriod: {
    from: '2026-06-29T10:00:00.000Z',
    to: '2026-12-26T10:00:00.000Z',
    granularity: 'month' as const,
    timezone: 'UTC',
  },
  institutions: {
    totalRegistered: 4,
    active: 1,
    trial: 1,
    suspended: 1,
    cancelled: 0,
    newRegistrationsInPeriod: 4,
    lifecycleDistribution: [
      { status: 'ACTIVE', count: 1 },
      { status: 'TRIAL', count: 1 },
      { status: 'SUSPENDED', count: 1 },
      { status: 'AWAITING_ACTIVATION', count: 1 },
    ],
  },
  subscriptions: {
    byStatus: [
      { status: 'ACTIVE', count: 1 },
      { status: 'PAST_DUE', count: 1 },
    ],
    byPlan: [
      { planId: 'plan_standard', planName: 'Standard', planCode: 'STANDARD', count: 1 },
      { planId: 'plan_pro', planName: 'Pro', planCode: 'PRO', count: 1 },
    ],
  },
  billing: {
    // PostgreSQL bigint serializes as decimal strings in node-postgres
    revenueByCurrency: [{ currency: 'NGN', collectedMinor: '15000000', paymentCount: 2 }],
    invoiceSummary: [
      {
        currency: 'NGN',
        status: 'PAID',
        count: 2,
        totalMinor: '15000000',
        outstandingMinor: '0',
      },
    ],
  },
  moduleAdoption: [{ moduleId: 'mod_students', enabledCount: 1 }],
  operations: {
    openSupportTickets: 1,
    activeIncidents: 0,
    openExceptions: 2,
    failedProvisioningJobs: 1,
  },
  timeseries: {
    registrations: [{ bucket: '2026-12-01', registrations: 4 }],
    revenue: [
      { bucket: '2026-12-01', currency: 'NGN', collectedMinor: '15000000', paymentCount: 2 },
    ],
  },
  generatedAt: '2026-12-26T10:00:00.000Z',
};

const SAMPLE_MONITORING = {
  timestamp: '2026-12-26T10:00:00.000Z',
  infrastructure: {
    postgresql: { status: 'up', latencyMs: 4 },
    redis: { status: 'up', latencyMs: 2, workerHeartbeatsCount: 1, dlqCount: 0 },
  },
  queuesAndWorkers: {
    activeWorkerHeartbeats: 1,
    schedulerDlqJobs: 0,
    provisioningInProgress: 2,
    provisioningFailed: 1,
  },
  operationalQueues: {
    pendingApprovals: 3,
    openExceptions: 1,
    openSupportTickets: 2,
    openIncidents: 0,
    activePlatformOperators: 1,
  },
  notificationsSummary: {
    sampledTenantsCount: 1,
    deliveredCount: 12,
    failedCount: 0,
  },
};

const SAMPLE_ORGS: PlatformOrganizationSummaryDto[] = [
  {
    id: '01950000-0000-7000-8000-000000000001',
    name: 'Live Alpha School',
    code: 'ALPHA',
    slug: 'alpha-school',
    subdomain: 'alpha-school',
    status: 'active',
    lifecycleStatus: 'ACTIVE',
    institutionType: 'COMBINED',
    classification: 'combined',
    country: 'NG',
    currency: 'NGN',
    timezone: 'Africa/Lagos',
    onboardingStatus: 'completed' as const,
    planId: 'plan_standard',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  },
  {
    id: '01950000-0000-7000-8000-000000000002',
    name: 'Live Beta College',
    code: 'BETA',
    slug: 'beta-college',
    subdomain: 'beta-college',
    status: 'suspended',
    lifecycleStatus: 'SUSPENDED',
    institutionType: 'SECONDARY',
    classification: 'secondary',
    country: 'NG',
    currency: 'NGN',
    timezone: 'Africa/Lagos',
    onboardingStatus: 'completed' as const,
    createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
  },
  {
    id: '01950000-0000-7000-8000-000000000003',
    name: 'Live Gamma Primary',
    code: 'GAMMA',
    slug: 'gamma-primary',
    subdomain: 'gamma-primary',
    status: 'awaiting_activation',
    lifecycleStatus: 'AWAITING_ACTIVATION',
    institutionType: 'PRIMARY',
    classification: 'primary',
    country: 'GH',
    currency: 'GHS',
    timezone: 'Africa/Accra',
    onboardingStatus: 'verification_pending' as const,
    planId: 'plan_pro',
    createdAt: '2026-12-03T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
  },
  {
    id: '01950000-0000-7000-8000-000000000004',
    name: 'Live Delta Draft',
    code: 'DELTA',
    slug: 'delta-draft',
    subdomain: 'delta-draft',
    status: 'registration_pending',
    lifecycleStatus: 'REGISTRATION_PENDING',
    institutionType: 'NURSERY_PRIMARY',
    classification: 'combined',
    country: 'NG',
    currency: 'NGN',
    timezone: 'Africa/Lagos',
    onboardingStatus: 'not_started' as const,
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  },
];

describe('Phase 87B — Super Admin Platform Overview Backend API Integration', () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls: Array<{ url: string; init?: RequestInit }> = [];

  beforeEach(() => {
    fetchCalls = [];
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
    platformQueryInvalidator.reset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
    platformQueryInvalidator.reset();
  });

  test('1. Successful Platform Overview API requests use authenticated HttpOnly cookies and zero tenant headers', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        fetchCalls.push({ url, init });
        if (url.endsWith('/overview')) {
          return jsonResp({ success: true, data: SAMPLE_OVERVIEW, timestamp: SAMPLE_OVERVIEW.asOf });
        }
        if (url.includes('/analytics?')) {
          return jsonResp({ success: true, data: SAMPLE_ANALYTICS, timestamp: SAMPLE_ANALYTICS.generatedAt });
        }
        if (url.endsWith('/monitoring/health')) {
          return jsonResp({ success: true, data: SAMPLE_MONITORING, timestamp: SAMPLE_MONITORING.timestamp });
        }
        if (url.includes('/audit/logs?')) {
          return jsonResp({
            success: true,
            data: {
              items: [
                {
                  id: 'aud-1',
                  occurredAt: '2026-12-26T09:50:00.000Z',
                  scope: 'PLATFORM',
                  visibility: 'PLATFORM_ONLY',
                  tenantId: null,
                  campusId: null,
                  actorType: 'PLATFORM_USER',
                  actorId: '01a2b1a2-f4d6-70de-8542-90352fe2cd59',
                  action: 'platform.catalog.synced',
                  outcome: 'SUCCESS',
                  resourceType: 'platform_catalog',
                  resourceId: 'cat-1234567890',
                  metadata: { secret: 'should-never-display', token: 'abc' },
                  ipAddress: '10.0.0.1',
                },
              ],
            },
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        if (url.includes('/approvals?')) {
          return jsonResp({
            success: true,
            data: {
              items: [
                {
                  id: 'apr-1',
                  category: 'TENANT_ACTIVATION',
                  status: 'PENDING',
                  priority: 'HIGH',
                  tenantId: SAMPLE_ORGS[2].id,
                  resourceType: 'organization',
                  resourceId: SAMPLE_ORGS[2].id,
                  title: 'Approve Gamma Launch',
                  summary: 'Ready for launch',
                  requestedBy: '01a2b1a2-f4d6-70de-8542-90352fe2cd59',
                  createdAt: '2026-12-25T10:00:00.000Z',
                  updatedAt: '2026-12-25T10:00:00.000Z',
                },
              ],
            },
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        if (url.includes('/exceptions?')) {
          return jsonResp({
            success: true,
            data: {
              items: [
                {
                  id: 'exc-1',
                  exceptionCode: 'PROV_FAIL_01',
                  category: 'PROVISIONING',
                  severity: 'CRITICAL',
                  status: 'OPEN',
                  tenantId: SAMPLE_ORGS[1].id,
                  title: 'Stage 4 Provisioning Timeout',
                  description: 'Failed to sync subscription',
                  createdAt: '2026-12-25T10:00:00.000Z',
                  updatedAt: '2026-12-25T11:00:00.000Z',
                },
              ],
            },
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        if (url.includes('/support/tickets?')) {
          return jsonResp({
            success: true,
            data: {
              items: [
                {
                  ticket: {
                    id: 'tck-1',
                    ticketNumber: 'SUP-1001',
                    tenantId: SAMPLE_ORGS[0].id,
                    category: 'BILLING',
                    subject: 'Invoice Question',
                    priority: 'HIGH',
                    severity: 'MEDIUM',
                    status: 'OPEN',
                    assignedTo: null,
                    createdAt: '2026-12-25T09:00:00.000Z',
                    updatedAt: '2026-12-26T09:00:00.000Z',
                  },
                  organizationName: 'Live Alpha School',
                },
              ],
            },
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        return jsonResp({ success: false, message: `Unexpected ${url}` }, 404);
      }) as typeof fetch;

      const [ov, an, mon, aud, apr, exc, tck] = await Promise.all([
        platformService.getOverviewMetrics(),
        platformService.getPlatformAnalytics({ granularity: 'month', timezone: 'UTC' }),
        platformService.getSystemMonitoring(),
        platformService.listAuditLogs({ page: 1, limit: 6 }),
        platformService.listApprovals({ page: 1, limit: OVERVIEW_LIST_FETCH_LIMIT }),
        platformService.listExceptions({ page: 1, limit: OVERVIEW_LIST_FETCH_LIMIT }),
        platformService.listSupportTickets({ page: 1, limit: OVERVIEW_LIST_FETCH_LIMIT }),
      ]);

      assert.equal(ov.data.tenants.totalRegistered, 4);
      assert.equal(an.data.billing.revenueByCurrency[0].collectedMinor, 15000000);
      assert.equal(mon.data.infrastructure.postgresql.status, 'up');
      assert.equal(aud.data.items.length, 1);
      assert.equal(apr.data.items[0].status, 'PENDING');
      assert.equal(exc.data.items[0].exceptionCode, 'PROV_FAIL_01');
      assert.equal(tck.data.items[0].ticket.ticketNumber, 'SUP-1001');

      assert.equal(fetchCalls.length, 7);
      for (const call of fetchCalls) {
        assert.equal(call.init?.credentials, 'include');
        const headers = (call.init?.headers ?? {}) as Record<string, string>;
        const lowerKeys = Object.keys(headers).map((k) => k.toLowerCase());
        assert.equal(lowerKeys.includes('x-tenant-id'), false);
        assert.equal(lowerKeys.includes('x-organization-id'), false);
      }
    });
  });

  test('2. Response-to-widget mapping accurately transforms KPIs, 12-state lifecycle, plan bars, readiness, audit preview, and queues without fabricating missing fields', () => {
    const overview = platformOverviewMetricsSchema.parse(SAMPLE_OVERVIEW);
    const analytics = platformAnalyticsSchema.parse(SAMPLE_ANALYTICS);
    const monitoring = platformSystemMonitoringSchema.parse(SAMPLE_MONITORING);
    const audit = [
      platformAuditLogItemSchema.parse({
        id: 'aud-1',
        occurredAt: '2026-12-26T09:50:00.000Z',
        scope: 'PLATFORM',
        visibility: 'PLATFORM_ONLY',
        tenantId: null,
        campusId: null,
        actorType: 'PLATFORM_USER',
        actorId: '01a2b1a2-f4d6-70de-8542-90352fe2cd59',
        action: 'platform.catalog.synced',
        outcome: 'SUCCESS',
        resourceType: 'platform_catalog',
        resourceId: 'cat-1234567890',
        metadata: { apiKey: 'SUPER_SECRET_KEY', passwordHash: '$argon2id$xyz' },
        ipAddress: '192.168.1.50',
      }),
    ];
    const approvals = [
      platformApprovalItemSchema.parse({
        id: 'apr-1',
        category: 'TENANT_ACTIVATION',
        status: 'PENDING',
        priority: 'HIGH',
        tenantId: SAMPLE_ORGS[2].id,
        resourceType: 'organization',
        resourceId: SAMPLE_ORGS[2].id,
        title: 'Approve Gamma Launch',
        summary: 'Ready',
        requestedBy: '01a2b1a2-f4d6-70de-8542-90352fe2cd59',
        createdAt: '2026-12-25T10:00:00.000Z',
        updatedAt: '2026-12-25T10:00:00.000Z',
      }),
      platformApprovalItemSchema.parse({
        id: 'apr-2',
        category: 'REFUND',
        status: 'APPROVED',
        priority: 'LOW',
        tenantId: SAMPLE_ORGS[0].id,
        resourceType: 'refund',
        resourceId: 'ref-1',
        title: 'Already Resolved',
        summary: 'Done',
        requestedBy: '01a2b1a2-f4d6-70de-8542-90352fe2cd59',
        createdAt: '2026-12-24T10:00:00.000Z',
        updatedAt: '2026-12-24T10:00:00.000Z',
      }),
    ];
    const exceptions = [
      platformOperationalExceptionItemSchema.parse({
        id: 'exc-1',
        exceptionCode: 'PROV_001',
        category: 'PROVISIONING',
        severity: 'CRITICAL',
        status: 'OPEN',
        tenantId: SAMPLE_ORGS[1].id,
        title: 'Provisioning Hold',
        description: 'Stage 4 failed',
        createdAt: '2026-12-25T10:00:00.000Z',
        updatedAt: '2026-12-25T11:00:00.000Z',
      }),
      platformOperationalExceptionItemSchema.parse({
        id: 'exc-2',
        exceptionCode: 'BILL_002',
        category: 'BILLING',
        severity: 'HIGH',
        status: 'DISMISSED',
        tenantId: SAMPLE_ORGS[0].id,
        title: 'Dismissed Exception',
        description: 'Closed',
        createdAt: '2026-12-24T10:00:00.000Z',
        updatedAt: '2026-12-24T11:00:00.000Z',
      }),
    ];
    const supportTickets = [
      platformSupportTicketListItemSchema.parse({
        ticket: {
          id: 'tck-1',
          ticketNumber: 'SUP-1001',
          tenantId: SAMPLE_ORGS[0].id,
          category: 'BILLING',
          subject: 'Invoice Clarification',
          priority: 'HIGH',
          severity: 'MEDIUM',
          status: 'OPEN',
          assignedTo: null,
          createdAt: '2026-12-25T09:00:00.000Z',
          updatedAt: '2026-12-26T09:00:00.000Z',
        },
        organizationName: 'Live Alpha School',
      }),
      platformSupportTicketListItemSchema.parse({
        ticket: {
          id: 'tck-2',
          ticketNumber: 'SUP-1002',
          tenantId: SAMPLE_ORGS[0].id,
          category: 'GENERAL',
          subject: 'Closed Ticket',
          priority: 'LOW',
          severity: 'LOW',
          status: 'RESOLVED',
          assignedTo: null,
          createdAt: '2026-12-20T09:00:00.000Z',
          updatedAt: '2026-12-21T09:00:00.000Z',
        },
        organizationName: 'Live Alpha School',
      }),
    ];

    const lifecycle = mapLifecycleDistribution(analytics);
    assert.equal(lifecycle.available, true);
    assert.equal(Object.keys(lifecycle.byLifecycle).length, CANONICAL_TENANT_LIFECYCLE_STATUSES.length);
    assert.equal(lifecycle.byLifecycle.active, 1);
    assert.equal(lifecycle.byLifecycle.awaiting_activation, 1);
    assert.equal(lifecycle.byLifecycle.draft, 0);

    const counts = computeOverviewWidgetCounts({
      overview,
      analytics,
      monitoring,
      approvals,
      exceptions,
      supportTickets,
    });
    assert.equal(counts.totalOrganizations, 4);
    assert.equal(counts.awaitingActivationOrganizations, 1);
    assert.equal(counts.pendingApprovals, 3); // prefers monitoring SQL exact count
    assert.equal(counts.openExceptions, 1); // prefers monitoring SQL count (excludes RESOLVED/DISMISSED)
    assert.equal(counts.openSupportTickets, 2);
    assert.equal(counts.openOperationalItemsTotal, 6);
    assert.equal(counts.openOperationalItemsPartial, false);
    assert.equal(counts.provisioningFailed, 1);
    assert.equal(counts.provisioningInProgress, 2);
    assert.equal(counts.pastDueInvoicesCount, 1);
    assert.equal(counts.failedPaymentsCount, 1);
    assert.equal(counts.monitoredServicesHealthy, 2);
    assert.equal(counts.monitoredServicesTotal, 2);

    // Minor-unit currency formatting preserves fractional kobo/cents accurately
    assert.match(formatMinorCurrency(12500050, 'NGN'), /125,000\.50/);
    assert.match(formatMinorCurrency(15000000, 'NGN'), /150,000/);

    const plansDist = mapPlanDistribution(analytics, overview);
    assert.equal(plansDist.source, 'analytics');
    assert.equal(plansDist.rows.length, 2);
    assert.equal(plansDist.rows[0].planName, 'Standard');
    assert.equal(plansDist.rows[1].planName, 'Pro');

    const readiness = mapReadinessComponents(monitoring);
    assert.equal(readiness.length, 4);
    assert.equal(readiness[0].status, 'healthy');
    assert.equal(readiness[1].status, 'healthy');
    assert.equal(readiness[2].status, 'healthy');
    assert.equal(readiness[3].status, 'critical'); // 1 failed provisioning job

    // Audit preview strictly strips metadata, IP addresses, and secrets
    const preview = mapAuditLogPreview(audit);
    assert.equal(preview.length, 1);
    const serializedPreview = JSON.stringify(preview[0]);
    assert.equal(serializedPreview.includes('SUPER_SECRET_KEY'), false);
    assert.equal(serializedPreview.includes('$argon2id'), false);
    assert.equal(serializedPreview.includes('192.168.1.50'), false);
    assert.equal(preview[0].outcome, 'SUCCESS');
    assert.equal(preview[0].actorLabel, 'platform user (01a2b1a2)');

    // Operational queues map strictly from live data
    const mapped = mapOperationalQueuesFromApi({
      organizations: SAMPLE_ORGS,
      organizationsTotal: 4,
      approvals,
      exceptions,
      supportTickets,
      subscriptions: [
        {
          profile: {
            tenantId: SAMPLE_ORGS[0].id,
            planId: 'plan_pro',
            billingCycle: 'MONTHLY',
            currency: 'NGN',
            unitPriceMinor: 5000000,
          },
          organizationName: 'Live Alpha School',
          organizationSlug: 'alpha-school',
          organizationLifecycleStatus: 'ACTIVE',
          effectiveStatus: 'PAST_DUE',
        },
      ],
      plans: null,
      monitoringProvisioningFailed: 1,
    });
    assert.equal(mapped.queues.new_registrations.length, 1);
    assert.equal(mapped.queues.pending_reviews.length, 1);
    assert.equal(mapped.queues.awaiting_activation.length, 1);
    assert.equal(mapped.queues.suspended_organizations.length, 1);
    assert.equal(mapped.queues.provisioning_exceptions.length, 1);
    assert.equal(mapped.queues.subscription_exceptions.length, 1);
    assert.equal(mapped.queues.unresolved_support_cases.length, 1); // excludes RESOLVED
    assert.equal(mapped.queues.administrative_approvals.length, 1); // excludes APPROVED
    assert.equal(mapped.queues.administrative_approvals[0].organizationCode, 'GAMMA');
    // Operator UUID is never converted into a fabricated name
    assert.match(mapped.queues.administrative_approvals[0].subtitle, /operator 01a2b1a2/);
  });

  test('3. Empty backend states render cleanly with zero counts and never substitute missing/null data with 0', () => {
    const emptyOverview = platformOverviewMetricsSchema.parse({
      ...SAMPLE_OVERVIEW,
      tenants: {
        totalRegistered: 0,
        active: 0,
        trial: 0,
        suspended: 0,
        cancelled: 0,
        pendingOnboarding: 0,
      },
      subscriptionDistribution: [],
      financialSummary: {
        ...SAMPLE_OVERVIEW.financialSummary,
        currency: null,
        isMultiCurrency: false,
        currencies: [],
        currencyBreakdown: [],
        actualCollectedRevenueMinor: null,
        netCollectedRevenueMinor: null,
        pendingPaymentsMinor: null,
        totalInvoicedMinor: null,
        outstandingBalanceMinor: null,
        overdueBalanceMinor: null,
        totalRefundedMinor: null,
        totalCreditNotesMinor: null,
        projectedMrrMinor: null,
        projectedArrMinor: null,
      },
      invoicesBreakdown: { paidCount: 0, openCount: 0, pastDueCount: 0, voidCount: 0 },
      failedPaymentsCount: 0,
      activeAddonsCount: 0,
    });
    const emptyAnalytics = platformAnalyticsSchema.parse({
      ...SAMPLE_ANALYTICS,
      institutions: {
        totalRegistered: 0,
        active: 0,
        trial: 0,
        suspended: 0,
        cancelled: 0,
        newRegistrationsInPeriod: 0,
        lifecycleDistribution: [],
      },
      subscriptions: { byStatus: [], byPlan: [] },
      billing: { revenueByCurrency: [], invoiceSummary: [] },
      moduleAdoption: [],
      operations: {
        openSupportTickets: 0,
        activeIncidents: 0,
        openExceptions: 0,
        failedProvisioningJobs: 0,
      },
      timeseries: { registrations: [], revenue: [] },
    });

    const lifecycle = mapLifecycleDistribution(emptyAnalytics);
    assert.equal(lifecycle.available, true);
    assert.equal(
      Object.values(lifecycle.byLifecycle).reduce((a, b) => a + b, 0),
      0
    );

    const missingCounts = computeOverviewWidgetCounts({
      overview: null,
      analytics: null,
      monitoring: null,
      approvals: null,
      exceptions: null,
      supportTickets: null,
    });
    assert.equal(missingCounts.totalOrganizations, null);
    assert.equal(missingCounts.pendingApprovals, null);
    assert.equal(missingCounts.openExceptions, null);
    assert.equal(missingCounts.openSupportTickets, null);
    assert.equal(missingCounts.openOperationalItemsTotal, null);
    assert.equal(missingCounts.monitoredServicesHealthy, null);
    assert.equal(missingCounts.pastDueInvoicesCount, null);

    const emptyCounts = computeOverviewWidgetCounts({
      overview: emptyOverview,
      analytics: emptyAnalytics,
      monitoring: null,
      approvals: [],
      exceptions: [],
      supportTickets: [],
    });
    assert.equal(emptyCounts.totalOrganizations, 0);
    assert.equal(emptyCounts.pendingApprovals, 0);
    assert.equal(emptyCounts.openExceptions, 0);
    assert.equal(emptyCounts.openSupportTickets, 0);

    const emptyQueues = mapOperationalQueuesFromApi({
      organizations: [],
      organizationsTotal: 0,
      approvals: [],
      exceptions: [],
      supportTickets: [],
      subscriptions: [],
      plans: [],
      monitoringProvisioningFailed: 3,
    });
    assert.equal(emptyQueues.queues.provisioning_exceptions.length, 0);
    assert.match(emptyQueues.sourceNotes.provisioning_exceptions ?? '', /3 failed provisioning job/);
  });

  test('4. API errors, SQL/stack leaks, and retryable failures are sanitized safely', async () => {
    const leaky500 = new PlatformApiError(
      'ERROR: syntax error at or near "SELECT * FROM platform_users" at Object.<anonymous> (/app/src/db.ts:12:4)',
      500,
      'INTERNAL_SERVER_ERROR'
    );
    assert.equal(containsInternalErrorLeak(leaky500.message), true);
    const sanitized500 = sanitizeOverviewError(leaky500);
    assert.equal(sanitized500.retryable, true);
    assert.equal(containsInternalErrorLeak(sanitized500.message), false);
    assert.equal(sanitized500.message.includes('platform_users'), false);
    assert.equal(sanitized500.message.includes('/app/src/db.ts'), false);

    const leakyNet = new PlatformApiError(
      'Platform network error: connect ECONNREFUSED postgresql://sms_app:secret@db:5432/sms',
      503,
      'NETWORK_ERROR'
    );
    const sanitizedNet = sanitizeOverviewError(leakyNet);
    assert.equal(sanitizedNet.retryable, true);
    assert.equal(sanitizedNet.message.includes('secret'), false);
    assert.equal(sanitizedNet.message.includes('postgresql://'), false);

    // Retry behavior via platformApiClient on transient 503
    await withPlatformDataSourceMode('api', async () => {
      let attempt = 0;
      globalThis.fetch = (async () => {
        attempt += 1;
        if (attempt === 1) {
          return jsonResp({ message: 'Transient outage' }, 503);
        }
        return jsonResp({
          success: true,
          data: SAMPLE_OVERVIEW,
          timestamp: SAMPLE_OVERVIEW.asOf,
        });
      }) as typeof fetch;

      const res = await platformService.getOverviewMetrics({
        retries: 1,
        retryDelayMs: 1,
      });
      assert.equal(attempt, 2);
      assert.equal(res.data.tenants.totalRegistered, 4);
    });
  });

  test('5. Expired session triggers single-flight refresh once, and failed refresh calls onUnauthorized for session-continuity handling', async () => {
    await withPlatformDataSourceMode('api', async () => {
      let refreshCount = 0;
      let unauthorizedCount = 0;
      let refreshed = false;

      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          await new Promise((r) => setTimeout(r, 15));
          refreshed = true;
          return { ok: true };
        },
        onUnauthorized: () => {
          unauthorizedCount += 1;
        },
      });

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (!refreshed) {
          return jsonResp({ code: 'SESSION_EXPIRED', message: 'Expired' }, 401);
        }
        if (url.endsWith('/overview')) {
          return jsonResp({ success: true, data: SAMPLE_OVERVIEW, timestamp: SAMPLE_OVERVIEW.asOf });
        }
        return jsonResp({ success: true, data: SAMPLE_MONITORING, timestamp: SAMPLE_MONITORING.timestamp });
      }) as typeof fetch;

      const [ov, mon] = await Promise.all([
        platformService.getOverviewMetrics(),
        platformService.getSystemMonitoring(),
      ]);
      assert.equal(refreshCount, 1);
      assert.equal(unauthorizedCount, 0);
      assert.equal(ov.data.tenants.totalRegistered, 4);
      assert.equal(mon.data.infrastructure.redis.status, 'up');

      // Now simulate unrecoverable refresh failure
      platformApiClient.resetAuthState();
      refreshCount = 0;
      unauthorizedCount = 0;
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          return { ok: false, errorCode: 'SESSION_EXPIRED' };
        },
        onUnauthorized: () => {
          unauthorizedCount += 1;
        },
      });
      globalThis.fetch = (async () =>
        jsonResp({ code: 'SESSION_EXPIRED', message: 'Expired' }, 401)) as typeof fetch;

      await assert.rejects(
        () => platformService.getOverviewMetrics(),
        (err: unknown) => err instanceof PlatformApiError && err.isAuthError()
      );
      assert.equal(refreshCount, 1);
      assert.equal(unauthorizedCount, 1);
    });
  });

  test('6. Unauthorized (403) responses classify cleanly as forbidden and do not trigger session expiry refresh', async () => {
    await withPlatformDataSourceMode('api', async () => {
      let refreshCalled = false;
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCalled = true;
          return { ok: true };
        },
      });
      globalThis.fetch = (async () =>
        jsonResp(
          { code: 'INSUFFICIENT_PERMISSION', message: 'Missing platform.overview.read' },
          403
        )) as typeof fetch;

      await assert.rejects(
        () => platformService.getOverviewMetrics(),
        (err: unknown) => {
          const s = sanitizeOverviewError(err);
          assert.equal(s.isForbidden, true);
          assert.equal(s.isUnauthorized, false);
          assert.equal(s.retryable, false);
          return true;
        }
      );
      assert.equal(refreshCalled, false);
    });
  });

  test('7. Response validation failures throw 502 INVALID_RESPONSE instead of accepting malformed payloads', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/overview')) {
          return jsonResp({
            success: true,
            data: { tenants: { totalRegistered: 'not-a-number' } },
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        if (url.includes('/analytics?')) {
          return jsonResp({
            success: true,
            data: { ...SAMPLE_ANALYTICS, zeroPii: false }, // must reject non-zeroPii!
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        return jsonResp({
          success: true,
          data: { infrastructure: {} },
          timestamp: '2026-12-26T10:00:00.000Z',
        });
      }) as typeof fetch;

      for (const call of [
        () => platformService.getOverviewMetrics(),
        () => platformService.getPlatformAnalytics(),
        () => platformService.getSystemMonitoring(),
      ]) {
        await assert.rejects(call, (err: unknown) => {
          assert.ok(err instanceof PlatformApiError);
          assert.equal(err.statusCode, 502);
          assert.equal(err.code, 'INVALID_RESPONSE');
          const s = sanitizeOverviewError(err);
          assert.equal(s.isInvalidResponse, true);
          assert.equal(s.retryable, true);
          return true;
        });
      }

      // Reject empty string / non-numeric bigint coercions in analytics billing payload
      assert.throws(() =>
        platformAnalyticsSchema.parse({
          ...SAMPLE_ANALYTICS,
          billing: {
            revenueByCurrency: [{ currency: 'NGN', collectedMinor: '', paymentCount: 0 }],
            invoiceSummary: [],
          },
        })
      );
      assert.throws(() =>
        platformAnalyticsSchema.parse({
          ...SAMPLE_ANALYTICS,
          billing: {
            revenueByCurrency: [{ currency: 'NGN', collectedMinor: true, paymentCount: 0 }],
            invoiceSummary: [],
          },
        })
      );
    });
  });

  test('8. Live Platform Overview view enforces strict isolation from PlatformStoreContext mock data and supports query invalidation', () => {
    const pageSrc = fs.readFileSync(path.join(process.cwd(), 'app/page.tsx'), 'utf8');
    const hookSrc = fs.readFileSync(
      path.join(process.cwd(), 'hooks/usePlatformOverview.ts'),
      'utf8'
    );

    // Live view must come solely from usePlatformOverview() and never call usePlatformStore()
    const liveFnMatch = pageSrc.match(
      /function PlatformOverviewLiveView\(\)[\s\S]*?(?=\n\/\*\*|\nfunction PlatformOverviewMockView)/
    );
    assert.ok(liveFnMatch, 'Expected PlatformOverviewLiveView function in app/page.tsx');
    assert.equal(liveFnMatch[0].includes('usePlatformStore'), false);
    assert.equal(liveFnMatch[0].includes('INITIAL_'), false);
    assert.ok(liveFnMatch[0].includes('usePlatformOverview()'));
    assert.ok(liveFnMatch[0].includes('mode="live"'));
    assert.equal(liveFnMatch[0].includes('Frontend Operational Simulation Workspace'), false);

    // Production builds always resolve to API mode (page gates mock branch strictly)
    assert.ok(pageSrc.includes("getPlatformDataSourceMode() !== 'api'"));

    // Hook clears data when unauthenticated, uses AbortController, and subscribes to invalidation
    assert.ok(hookSrc.includes("authState === 'AUTHENTICATED'"));
    assert.ok(hookSrc.includes('new AbortController()'));
    assert.ok(hookSrc.includes('platformQueryInvalidator.subscribe'));
    assert.ok(hookSrc.includes('platformQueryKeys.overview()'));

    // Verify invalidation trigger propagates cleanly
    let seen = 0;
    const unsub = platformQueryInvalidator.subscribe((prefix) => {
      if (platformQueryInvalidator.matches(platformQueryKeys.overview(), prefix)) {
        seen += 1;
      }
    });
    platformQueryInvalidator.invalidate(platformQueryKeys.overview());
    unsub();
    assert.equal(seen, 1);
  });

  test('9. Page refresh / auth readiness guard prevents overview requests before session is authenticated and maps partial permissions honestly', () => {
    const hookSrc = fs.readFileSync(
      path.join(process.cwd(), 'hooks/usePlatformOverview.ts'),
      'utf8'
    );
    assert.ok(hookSrc.includes('if (!isApiMode || !isAuthenticated)'));
    assert.ok(hookSrc.includes('abortControllerRef.current?.abort()'));
    assert.ok(hookSrc.includes('return createInitialSectionStates()'));
    assert.ok(hookSrc.includes('suppressForbiddenHandler: true'));
    assert.ok(hookSrc.includes("scopeKey = isApiMode && isAuthenticated"));

    // Verify partial permission counts (e.g., support_lead without approvals/exceptions read)
    const partialCounts = computeOverviewWidgetCounts({
      overview: platformOverviewMetricsSchema.parse(SAMPLE_OVERVIEW),
      analytics: platformAnalyticsSchema.parse(SAMPLE_ANALYTICS),
      monitoring: null,
      approvals: null,
      exceptions: null,
      supportTickets: [
        platformSupportTicketListItemSchema.parse({
          ticket: {
            id: 'tck-1',
            ticketNumber: 'SUP-1001',
            tenantId: SAMPLE_ORGS[0].id,
            category: 'GENERAL',
            subject: 'Help',
            priority: 'MEDIUM',
            severity: 'MEDIUM',
            status: 'OPEN',
            createdAt: '2026-12-26T00:00:00.000Z',
            updatedAt: '2026-12-26T00:00:00.000Z',
          },
          organizationName: 'Live Alpha School',
        }),
      ],
    });
    assert.equal(partialCounts.pendingApprovals, null);
    assert.equal(partialCounts.openSupportTickets, 1);
    assert.equal(partialCounts.openExceptions, 2); // from analytics.operations
    assert.equal(partialCounts.openOperationalItemsTotal, 3);
    assert.equal(partialCounts.openOperationalItemsPartial, true);
  });
});
