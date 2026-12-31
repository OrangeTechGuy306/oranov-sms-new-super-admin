import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { platformApiClient } from '@/lib/api/platformApiClient';
import {
  PlatformApiError,
  withPlatformDataSourceMode,
} from '@/lib/api/dataSource';
import { platformService } from '@/lib/api/platformService';
import {
  platformAnalyticsSchema,
  platformOverviewMetricsSchema,
  platformSystemMonitoringSchema,
} from '@/lib/api/contracts';
import {
  buildPlatformBreadcrumbs,
  resolveChromeEnvironmentBadge,
  resolveSidebarBadges,
} from '@/lib/chrome/platformChromeHelpers';
import {
  buildPlatformAnalyticsQuery,
  isPlatformAnalyticsEmpty,
  mapPlatformAnalyticsViewModel,
  serializeLiveAnalyticsToCsv,
  serializeLiveAnalyticsToJson,
  validatePlatformAnalyticsFilters,
} from '@/lib/analytics/platformAnalyticsMapper';
import { sanitizeOverviewError } from '@/lib/overview/platformOverviewMapper';
import { platformQueryInvalidator } from '@/lib/api/queryUtils';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function readDashboardFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

const SAMPLE_OVERVIEW = platformOverviewMetricsSchema.parse({
  asOf: '2026-12-30T10:00:00.000Z',
  tenants: {
    totalRegistered: 7,
    active: 3,
    trial: 2,
    suspended: 1,
    cancelled: 0,
    pendingOnboarding: 1,
  },
  subscriptionDistribution: [
    { planId: 'plan_standard', status: 'ACTIVE', count: 3 },
  ],
  financialSummary: {
    currency: 'NGN',
    isMultiCurrency: false,
    currencies: ['NGN'],
    currencyBreakdown: [],
    actualCollectedRevenueMinor: 0,
    netCollectedRevenueMinor: 0,
    pendingPaymentsMinor: 0,
    totalInvoicedMinor: 0,
    outstandingBalanceMinor: 0,
    overdueBalanceMinor: 0,
    totalRefundedMinor: 0,
    totalCreditNotesMinor: 0,
    projectedMrrMinor: 0,
    projectedArrMinor: 0,
    disclaimer:
      'Actual collected revenue reflects verified settled payments only; projected MRR/ARR reflects recurring active contracts.',
  },
  invoicesBreakdown: { paidCount: 0, openCount: 0, pastDueCount: 0, voidCount: 0 },
  failedPaymentsCount: 0,
  activeAddonsCount: 0,
});

const SAMPLE_MONITORING = platformSystemMonitoringSchema.parse({
  timestamp: '2026-12-30T10:00:00.000Z',
  infrastructure: {
    postgresql: { status: 'up', latencyMs: 3 },
    redis: { status: 'up', latencyMs: 1, workerHeartbeatsCount: 1, dlqCount: 0 },
  },
  queuesAndWorkers: {
    activeWorkerHeartbeats: 1,
    schedulerDlqJobs: 0,
    provisioningInProgress: 0,
    provisioningFailed: 0,
  },
  operationalQueues: {
    pendingApprovals: 4,
    openExceptions: 2,
    openSupportTickets: 5,
    openIncidents: 0,
    activePlatformOperators: 3,
  },
  notificationsSummary: {
    sampledTenantsCount: 0,
    deliveredCount: 0,
    failedCount: 0,
  },
});

const SAMPLE_ANALYTICS_RAW = {
  zeroPii: true as const,
  reportingPeriod: {
    from: '2026-07-03T00:00:00.000Z',
    to: '2026-12-30T23:59:59.999Z',
    granularity: 'month' as const,
    timezone: 'Africa/Lagos',
  },
  institutions: {
    totalRegistered: 7,
    active: 3,
    trial: 2,
    suspended: 1,
    cancelled: 0,
    newRegistrationsInPeriod: 5,
    lifecycleDistribution: [
      { status: 'ACTIVE', count: 3 },
      { status: 'TRIAL', count: 2 },
      { status: 'SUSPENDED', count: 1 },
      { status: 'DRAFT', count: 1 },
    ],
  },
  subscriptions: {
    byStatus: [
      { status: 'ACTIVE', count: 3 },
      { status: 'TRIALING', count: 2 },
    ],
    byPlan: [
      { planId: 'plan_standard', planName: 'Standard', planCode: 'STANDARD', count: 3 },
    ],
    commercialCoverage: {
      totalProvisioned: 5,
      withCommercialProfile: 3,
      baselineProvisioningOnly: 2,
    },
  },
  billing: {
    revenueByCurrency: [
      { currency: 'NGN', collectedMinor: '25000050', paymentCount: 3 },
      { currency: 'USD', collectedMinor: '100000', paymentCount: 1 },
    ],
    invoiceSummary: [
      {
        currency: 'NGN',
        status: 'PAID',
        count: 3,
        totalMinor: '25000050',
        outstandingMinor: '0',
      },
      {
        currency: 'USD',
        status: 'OPEN',
        count: 1,
        totalMinor: '100000',
        outstandingMinor: '100000',
      },
    ],
  },
  moduleAdoption: [
    { moduleId: 'mod_students', enabledCount: 3 },
    { moduleId: 'mod_attendance', enabledCount: 2 },
  ],
  operations: {
    openSupportTickets: 5,
    activeIncidents: 0,
    openExceptions: 2,
    failedProvisioningJobs: 0,
  },
  timeseries: {
    registrations: [
      { bucket: '2026-11-01', registrations: 2 },
      { bucket: '2026-12-01', registrations: 3 },
    ],
    revenue: [
      { bucket: '2026-11-01', currency: 'NGN', collectedMinor: '10000000', paymentCount: 1 },
      { bucket: '2026-12-01', currency: 'NGN', collectedMinor: '15000050', paymentCount: 2 },
      { bucket: '2026-12-01', currency: 'USD', collectedMinor: '100000', paymentCount: 1 },
    ],
  },
  generatedAt: '2026-12-30T10:00:00.000Z',
};

const EMPTY_ANALYTICS_RAW = {
  zeroPii: true as const,
  reportingPeriod: {
    from: '2026-07-03T00:00:00.000Z',
    to: '2026-12-30T23:59:59.999Z',
    granularity: 'month' as const,
    timezone: 'UTC',
  },
  institutions: {
    totalRegistered: 0,
    active: 0,
    trial: 0,
    suspended: 0,
    cancelled: 0,
    newRegistrationsInPeriod: 0,
    lifecycleDistribution: [],
  },
  subscriptions: {
    byStatus: [],
    byPlan: [],
    commercialCoverage: {
      totalProvisioned: 0,
      withCommercialProfile: 0,
      baselineProvisioningOnly: 0,
    },
  },
  billing: {
    revenueByCurrency: [],
    invoiceSummary: [],
  },
  moduleAdoption: [],
  operations: {
    openSupportTickets: 0,
    activeIncidents: 0,
    openExceptions: 0,
    failedProvisioningJobs: 0,
  },
  timeseries: {
    registrations: [],
    revenue: [],
  },
  generatedAt: '2026-12-30T10:00:00.000Z',
};

const MOCK_SIDEBAR_METRICS = {
  totalOrganizations: 99,
  trialOrganizations: 9,
  activePlatformUsersCount: 88,
  recentAuditCount: 77,
  openPrivacyRequestsCount: 6,
  overduePrivacyRequestsCount: 2,
  systemServicesOperational: 4,
  systemServicesTotal: 5,
  openTicketsCount: 55,
  urgentTicketsCount: 3,
  pendingApprovalsCount: 44,
  openExceptionsCount: 33,
  failedDeliveriesCount: 22,
};

describe('Phase SA-02 — Overview, Analytics & Global Chrome Integration', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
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

  describe('1. API mode and fixture isolation (SA-GAP-007)', () => {
    test('AppShell hides Frontend Simulation Sandbox banner in API mode', () => {
      const appShell = readDashboardFile('components/layout/AppShell.tsx');
      assert.ok(appShell.includes("const isApiMode = getPlatformDataSourceMode() === 'api';"));
      assert.ok(appShell.includes('{!isApiMode && showSandboxBanner && ('));
    });

    test('PlatformStore and PlatformStoreProvider skip localStorage and subscriptions in API mode', () => {
      const storeSrc = readDashboardFile('lib/data/platform-store.ts');
      const ctxSrc = readDashboardFile('components/providers/PlatformStoreContext.tsx');
      const loadFn = storeSrc.match(/private loadFromStorage\(\)[\s\S]*?try \{/);
      const persistFn = storeSrc.match(/private persist\(\)[\s\S]*?try \{/);
      assert.ok(loadFn && loadFn[0].includes("if (getPlatformDataSourceMode() === 'api') return;"));
      assert.ok(persistFn && persistFn[0].includes("if (getPlatformDataSourceMode() === 'api') return;"));
      assert.ok(storeSrc.includes("typeof window !== 'undefined' && getPlatformDataSourceMode() !== 'api'"));
      assert.ok(ctxSrc.includes("if (getPlatformDataSourceMode() === 'api') return;"));
    });

    test('PlatformStore skips localStorage reads/writes at runtime when mode is api', async () => {
      const originalWindow = (globalThis as { window?: unknown }).window;
      const originalStorage = (globalThis as { localStorage?: unknown }).localStorage;
      let reads = 0;
      let writes = 0;
      let removes = 0;

      (globalThis as { window?: unknown }).window = {};
      (globalThis as { localStorage?: unknown }).localStorage = {
        getItem: () => {
          reads += 1;
          return null;
        },
        setItem: () => {
          writes += 1;
        },
        removeItem: () => {
          removes += 1;
        },
      };

      try {
        await withPlatformDataSourceMode('api', async () => {
          const { platformStore } = await import('@/lib/data/platform-store');
          platformStore.resetToDefaults();
        });
        assert.equal(reads, 0);
        assert.equal(writes, 0);
        assert.equal(removes, 0);
      } finally {
        (globalThis as { window?: unknown }).window = originalWindow;
        (globalThis as { localStorage?: unknown }).localStorage = originalStorage;
      }
    });

    test('Sidebar, TopBar, Overview Live View, and Analytics Live View never consume fixture data in API mode', () => {
      const sidebar = readDashboardFile('components/layout/Sidebar.tsx');
      const topBar = readDashboardFile('components/layout/TopBar.tsx');
      const overviewHook = readDashboardFile('hooks/usePlatformOverview.ts');
      const analyticsPage = readDashboardFile('app/analytics/page.tsx');
      const analyticsLive = readDashboardFile('components/analytics/PlatformAnalyticsLiveView.tsx');
      const queuesSrc = readDashboardFile('components/operations/PlatformOperationsQueues.tsx');

      assert.ok(sidebar.includes('usePlatformChromeMetrics()'));
      assert.ok(sidebar.includes('mockMetrics: isApiMode ? null : metrics'));
      assert.ok(sidebar.includes('!isApiMode &&'));
      assert.ok(topBar.includes('buildPlatformBreadcrumbs(pathname'));
      assert.ok(topBar.includes('mockEntities: isApiMode ? undefined'));
      assert.ok(topBar.includes('listOrganizationsPaginated'));
      assert.ok(topBar.includes('resolveChromeEnvironmentBadge'));
      assert.equal(topBar.includes('schoolsaas.internal'), false);
      assert.ok(overviewHook.includes('platformService.getOverviewMetrics(reqOpts)'));
      assert.ok(analyticsPage.includes("getPlatformDataSourceMode() !== 'api'"));
      assert.equal(analyticsLive.includes('usePlatformStore'), false);
      assert.equal(analyticsLive.includes('INITIAL_'), false);
      assert.equal(analyticsLive.includes('DEMO_FIXTURE'), false);
      assert.equal(queuesSrc.includes('simulated provisioning preparations'), false);
    });
  });

  describe('2. Global chrome helpers: Sidebar badges, Breadcrumbs, Environment pill', () => {
    test('resolveSidebarBadges returns authorized live metrics and hides unsupported badges in API mode', () => {
      const badges = resolveSidebarBadges({
        isApiMode: true,
        mockMetrics: MOCK_SIDEBAR_METRICS,
        liveData: {
          overview: SAMPLE_OVERVIEW,
          monitoring: SAMPLE_MONITORING,
        },
      });
      assert.equal(badges.organizations, 7);
      assert.equal(badges.subscriptionsTrial, '2 trial');
      assert.equal(badges.platformUsers, 3);
      assert.equal(badges.auditLogs, undefined);
      assert.equal(badges.dataGovernance, undefined);
      assert.equal(badges.integrations, undefined);
      assert.equal(badges.systemHealthStatusDot, 'operational');
      assert.equal(badges.supportTickets, 5);
      assert.equal(badges.supportTicketsVariant, 'default');
      assert.equal(badges.approvals, 4);
      assert.equal(badges.exceptions, 2);
    });

    test('resolveSidebarBadges hides badges when data is unavailable/forbidden and treats zero honestly', () => {
      const unavailable = resolveSidebarBadges({
        isApiMode: true,
        mockMetrics: MOCK_SIDEBAR_METRICS,
        liveData: { overview: null, monitoring: null },
      });
      assert.equal(unavailable.organizations, undefined);
      assert.equal(unavailable.subscriptionsTrial, undefined);
      assert.equal(unavailable.platformUsers, undefined);
      assert.equal(unavailable.systemHealthStatusDot, undefined);
      assert.equal(unavailable.supportTickets, undefined);
      assert.equal(unavailable.approvals, undefined);
      assert.equal(unavailable.exceptions, undefined);

      const zeroOverview = platformOverviewMetricsSchema.parse({
        ...SAMPLE_OVERVIEW,
        tenants: {
          totalRegistered: 0,
          active: 0,
          trial: 0,
          suspended: 0,
          cancelled: 0,
          pendingOnboarding: 0,
        },
      });
      const degradedMonitoring = platformSystemMonitoringSchema.parse({
        ...SAMPLE_MONITORING,
        infrastructure: {
          postgresql: { status: 'up', latencyMs: 3 },
          redis: { status: 'down', workerHeartbeatsCount: 0, dlqCount: 0 },
        },
        operationalQueues: {
          pendingApprovals: 0,
          openExceptions: 0,
          openSupportTickets: 0,
          openIncidents: 0,
          activePlatformOperators: 0,
        },
      });
      const zeroBadges = resolveSidebarBadges({
        isApiMode: true,
        liveData: { overview: zeroOverview, monitoring: degradedMonitoring },
      });
      assert.equal(zeroBadges.organizations, 0);
      assert.equal(zeroBadges.subscriptionsTrial, undefined);
      assert.equal(zeroBadges.platformUsers, 0);
      assert.equal(zeroBadges.systemHealthStatusDot, 'warning');
      assert.equal(zeroBadges.supportTickets, undefined);
      assert.equal(zeroBadges.approvals, undefined);
      assert.equal(zeroBadges.exceptions, undefined);
    });

    test('resolveSidebarBadges preserves explicit mock-mode fixture behavior', () => {
      const badges = resolveSidebarBadges({
        isApiMode: false,
        mockMetrics: MOCK_SIDEBAR_METRICS,
      });
      assert.equal(badges.organizations, 99);
      assert.equal(badges.subscriptionsTrial, '9 trial');
      assert.equal(badges.platformUsers, 88);
      assert.equal(badges.auditLogs, 77);
      assert.equal(badges.dataGovernance, 6);
      assert.equal(badges.dataGovernanceVariant, 'warning');
      assert.equal(badges.systemHealthStatusDot, 'warning');
      assert.equal(badges.supportTickets, 55);
      assert.equal(badges.supportTicketsVariant, 'warning');
      assert.equal(badges.approvals, 44);
      assert.equal(badges.exceptions, 33);
      assert.equal(badges.integrations, '22 fail');
    });

    test('buildPlatformBreadcrumbs never displays fixture entity names in API mode and preserves mock mode', () => {
      const mockEntities = {
        organizations: [{ id: 'org_001', name: 'Fixture Academy' }],
        subscriptions: [{ id: 'sub_001', organizationId: 'org_001' }],
        plans: [{ id: 'plan_pro', name: 'Fixture Pro Plan' }],
      };

      const apiOrgCrumbs = buildPlatformBreadcrumbs('/organizations/org_001/subscription', {
        isApiMode: true,
        mockEntities,
      });
      assert.deepEqual(
        apiOrgCrumbs.map((c) => c.label),
        ['Overview', 'School Organizations', 'Organization Details', 'Subscription & Billing']
      );

      const apiSubCrumbs = buildPlatformBreadcrumbs('/subscriptions/sub_001', {
        isApiMode: true,
        mockEntities,
      });
      assert.deepEqual(
        apiSubCrumbs.map((c) => c.label),
        ['Overview', 'Subscriptions Hub', 'Subscription Details']
      );

      const apiPlanCrumbs = buildPlatformBreadcrumbs('/subscriptions/plans/plan_pro', {
        isApiMode: true,
        mockEntities,
      });
      assert.deepEqual(
        apiPlanCrumbs.map((c) => c.label),
        ['Overview', 'Subscriptions Hub', 'Plan Catalogue', 'Plan Details']
      );

      const mockOrgCrumbs = buildPlatformBreadcrumbs('/organizations/org_001', {
        isApiMode: false,
        mockEntities,
      });
      assert.equal(mockOrgCrumbs[2].label, 'Fixture Academy');
    });

    test('resolveChromeEnvironmentBadge reflects verified config without sandbox label in API mode', () => {
      assert.deepEqual(resolveChromeEnvironmentBadge(true, 'development'), {
        label: 'Live API · Dev',
        isSandbox: false,
      });
      assert.deepEqual(resolveChromeEnvironmentBadge(true, 'staging'), {
        label: 'Live API · Staging',
        isSandbox: false,
      });
      assert.deepEqual(resolveChromeEnvironmentBadge(true, 'production'), {
        label: 'Live API',
        isSandbox: false,
      });
      assert.deepEqual(resolveChromeEnvironmentBadge(false, 'development'), {
        label: 'Frontend Sandbox',
        isSandbox: true,
      });
    });
  });

  describe('3. Platform Analytics validation, mapping, currency isolation & exports', () => {
    test('validates filter bounds, timezone, and emits only backend-supported query parameters', () => {
      assert.equal(
        validatePlatformAnalyticsFilters({
          fromDate: '2026-07-01',
          toDate: '2026-12-30',
          granularity: 'week',
          timezone: 'Africa/Lagos',
        }),
        null
      );
      assert.match(
        validatePlatformAnalyticsFilters({
          fromDate: '2026-12-30',
          toDate: '2026-07-01',
          granularity: 'month',
          timezone: 'UTC',
        }) ?? '',
        /earlier than or equal/i
      );
      assert.match(
        validatePlatformAnalyticsFilters({
          fromDate: '2024-01-01',
          toDate: '2026-01-01',
          granularity: 'month',
          timezone: 'UTC',
        }) ?? '',
        /366 days/i
      );
      assert.match(
        validatePlatformAnalyticsFilters({
          fromDate: '',
          toDate: '',
          granularity: 'month',
          timezone: 'Invalid/Zone',
        }) ?? '',
        /Unsupported timezone/i
      );

      const query = buildPlatformAnalyticsQuery({
        fromDate: '2026-10-01',
        toDate: '2026-12-30',
        granularity: 'day',
        timezone: 'Africa/Lagos',
      });
      assert.deepEqual(Object.keys(query).sort(), ['from', 'granularity', 'timezone', 'to']);
      assert.equal(query.from, '2026-10-01T00:00:00.000Z');
      assert.equal(query.to, '2026-12-30T23:59:59.999Z');
    });

    test('parses commercialCoverage, isolates currencies, detects valid empty datasets, and neutralizes CSV formulas', () => {
      const parsed = platformAnalyticsSchema.parse(SAMPLE_ANALYTICS_RAW);
      const vm = mapPlatformAnalyticsViewModel(parsed);
      assert.equal(vm.isEmpty, false);
      assert.equal(vm.commercialCoverage?.totalProvisioned, 5);
      assert.equal(vm.commercialCoverage?.withCommercialProfile, 3);
      assert.equal(vm.commercialCoverage?.baselineProvisioningOnly, 2);

      // Currency isolation: NGN and USD remain strictly separated
      assert.equal(vm.revenueByCurrency.length, 2);
      assert.equal(vm.revenueByCurrency[0].currency, 'NGN');
      assert.equal(vm.revenueByCurrency[0].collectedMinor, 25000050);
      assert.equal(vm.revenueByCurrency[0].series.length, 2);
      assert.equal(vm.revenueByCurrency[1].currency, 'USD');
      assert.equal(vm.revenueByCurrency[1].collectedMinor, 100000);
      assert.equal(vm.revenueByCurrency[1].series.length, 1);

      const emptyParsed = platformAnalyticsSchema.parse(EMPTY_ANALYTICS_RAW);
      assert.equal(isPlatformAnalyticsEmpty(emptyParsed), true);
      assert.equal(mapPlatformAnalyticsViewModel(emptyParsed).isEmpty, true);

      // Export sanitization (no DEMO_FIXTURE label; formula injection neutralized)
      const formulaSafeDto = platformAnalyticsSchema.parse({
        ...SAMPLE_ANALYTICS_RAW,
        subscriptions: {
          ...SAMPLE_ANALYTICS_RAW.subscriptions,
          byPlan: [
            { planId: 'p1', planName: '=CMD()', planCode: '@EVIL', count: 1 },
          ],
        },
      });
      const csv = serializeLiveAnalyticsToCsv(formulaSafeDto);
      assert.ok(csv.includes('LIVE PLATFORM ANALYTICS — ZERO PII'));
      assert.equal(csv.includes('DEMO_FIXTURE'), false);
      assert.ok(csv.includes("'=CMD()"));
      assert.ok(csv.includes('(@EVIL)'));

      const json = JSON.parse(serializeLiveAnalyticsToJson(formulaSafeDto));
      assert.equal(json.zeroPii, true);
      assert.equal(json.source, 'GET /api/platform/v1/analytics');
    });

    test('analytics API handles success, empty, 401 refresh, 403 forbidden, 500 failure, 502 invalid payload, and abort cancellation', async () => {
      await withPlatformDataSourceMode('api', async () => {
        const seenUrls: string[] = [];

        // 1. Success with query params
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          seenUrls.push(url);
          assert.equal(init?.credentials, 'include');
          return jsonResp({
            success: true,
            data: SAMPLE_ANALYTICS_RAW,
            timestamp: SAMPLE_ANALYTICS_RAW.generatedAt,
          });
        }) as typeof fetch;

        const ok = await platformService.getPlatformAnalytics({
          from: '2026-10-01T00:00:00.000Z',
          to: '2026-12-30T23:59:59.999Z',
          granularity: 'week',
          timezone: 'Africa/Lagos',
        });
        assert.equal(ok.data.institutions.totalRegistered, 7);
        assert.ok(seenUrls[0].includes('granularity=week'));
        assert.ok(seenUrls[0].includes('timezone=Africa%2FLagos'));

        // 2. Empty response
        globalThis.fetch = (async () =>
          jsonResp({
            success: true,
            data: EMPTY_ANALYTICS_RAW,
            timestamp: EMPTY_ANALYTICS_RAW.generatedAt,
          })) as typeof fetch;
        const empty = await platformService.getPlatformAnalytics();
        assert.equal(isPlatformAnalyticsEmpty(empty.data), true);

        // 3. Invalid / non-zeroPii payload -> 502 INVALID_RESPONSE
        globalThis.fetch = (async () =>
          jsonResp({
            success: true,
            data: { ...SAMPLE_ANALYTICS_RAW, zeroPii: false },
            timestamp: SAMPLE_ANALYTICS_RAW.generatedAt,
          })) as typeof fetch;
        await assert.rejects(
          () => platformService.getPlatformAnalytics(),
          (err: unknown) => err instanceof PlatformApiError && err.statusCode === 502 && err.isInvalidResponse()
        );

        // 4. API 500 failure -> sanitized error, no fixture fallback
        globalThis.fetch = (async () =>
          jsonResp({ code: 'INTERNAL_SERVER_ERROR', message: 'SELECT * FROM organizations' }, 500)) as typeof fetch;
        await assert.rejects(
          () => platformService.getPlatformAnalytics(),
          (err: unknown) => {
            const sanitized = sanitizeOverviewError(err);
            assert.equal(sanitized.isForbidden, false);
            assert.equal(sanitized.message.includes('organizations'), false);
            return true;
          }
        );

        // 5. HTTP 403 -> forbidden without triggering refresh
        let refreshCalls = 0;
        platformApiClient.configureAuthHandlers({
          refreshSession: async () => {
            refreshCalls += 1;
            return { ok: true };
          },
        });
        globalThis.fetch = (async () =>
          jsonResp({ code: 'INSUFFICIENT_PERMISSION', message: 'Missing platform.overview.read' }, 403)) as typeof fetch;
        await assert.rejects(
          () => platformService.getPlatformAnalytics({}, { suppressForbiddenHandler: true }),
          (err: unknown) => {
            const sanitized = sanitizeOverviewError(err);
            assert.equal(sanitized.isForbidden, true);
            assert.equal(sanitized.retryable, false);
            return true;
          }
        );
        assert.equal(refreshCalls, 0);

        // 6. HTTP 401 -> triggers refresh handler once and retries cleanly
        let refreshed = false;
        platformApiClient.configureAuthHandlers({
          refreshSession: async () => {
            refreshCalls += 1;
            refreshed = true;
            return { ok: true };
          },
        });
        globalThis.fetch = (async () =>
          refreshed
            ? jsonResp({ success: true, data: SAMPLE_ANALYTICS_RAW, timestamp: SAMPLE_ANALYTICS_RAW.generatedAt })
            : jsonResp({ code: 'SESSION_EXPIRED', message: 'Expired' }, 401)) as typeof fetch;
        const afterRefresh = await platformService.getPlatformAnalytics();
        assert.equal(refreshCalls, 1);
        assert.equal(afterRefresh.data.institutions.totalRegistered, 7);

        // 7. Abort signal cancellation (stale request protection)
        const controller = new AbortController();
        controller.abort();
        await assert.rejects(
          () => platformService.getPlatformAnalytics({}, { signal: controller.signal }),
          (err: unknown) => err instanceof PlatformApiError && err.isCancelled()
        );
      });
    });

    test('usePlatformAnalytics and usePlatformChromeMetrics include stale-request and cache-reset safeguards', () => {
      const analyticsHook = readDashboardFile('hooks/usePlatformAnalytics.ts');
      const chromeHook = readDashboardFile('hooks/usePlatformChromeMetrics.ts');
      assert.ok(analyticsHook.includes('new AbortController()'));
      assert.ok(analyticsHook.includes('epochRef'));
      assert.ok(analyticsHook.includes('lastDispatchedKeyRef'));
      assert.ok(analyticsHook.includes('suppressForbiddenHandler: true'));
      assert.ok(chromeHook.includes('CHROME_METRICS_TTL_MS'));
      assert.ok(chromeHook.includes('resetPlatformChromeMetricsCache'));
      assert.ok(chromeHook.includes('platformQueryInvalidator.subscribe'));
      assert.ok(chromeHook.includes('suppressForbiddenHandler: true'));
    });
  });
});
