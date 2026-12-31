import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  PlatformApiClient,
} from '@/lib/api/platformApiClient';
import {
  PlatformApiError,
  getUserFriendlyPlatformError,
  withPlatformDataSourceMode,
} from '@/lib/api/dataSource';
import { platformService } from '@/lib/api/platformService';
import { platformCommunicationsApi } from '@/lib/api/platformCommunicationsApi';
import {
  createAuditExportRequestSchema,
  createAuditExportResponseSchema,
  isUncertainAuditExportError,
  sanitizeAuditError,
} from '@/lib/audit/auditManagement';
import {
  COMMUNICATIONS_PERMISSIONS,
  canAcknowledgeNotice,
  sanitizePlatformModuleError,
} from '@/lib/communications/communicationsManagement';
import {
  sanitizeBillingMutationError,
} from '@/lib/billing/billingManagement';
import {
  sanitizeIamMutationError,
} from '@/lib/iam/iamManagement';
import {
  computeSnapshotCoverage,
  systemMonitoringOverviewDtoSchema,
} from '@/lib/system-health/systemHealthManagement';
import {
  classifyOversightPlanDisplay,
  deriveOversightReportingStatus,
  oversightAcademicsResponseSchema,
  oversightExaminationsResponseSchema,
  oversightStudentsResponseSchema,
} from '@/lib/data-governance/dataGovernanceManagement';
import {
  PLATFORM_QUICK_FIND_MODULES,
} from '@/lib/chrome/platformChromeHelpers';
import { evaluatePlatformRouteAccess } from '@/lib/iam/rbac';
import { deriveSubscriptionSetupPresentation } from '@/lib/organizations/organizationCreationMapper';
import { projectOrganizationToTenantContract } from '@/lib/api/tenantContractAdapter';
import { platformQueryInvalidator, platformQueryKeys } from '@/lib/api/queryUtils';

const UUID_1 = '01950000-0000-7000-8000-000000000001';
const UUID_2 = '01950000-0000-7000-8000-000000000002';
const UUID_3 = '01950000-0000-7000-8000-000000000003';
const SHA = 'a'.repeat(64);
const ORIG_FETCH = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = ORIG_FETCH;
});

function jsonResp(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

describe('SA-16 Priority 0 — Audit Export POST Contract & Read-Only GET', () => {
  it('validates strict export request schema (actorType, outcome, limit 1..5000, date ordering)', () => {
    const valid = createAuditExportRequestSchema.parse({
      tenantId: UUID_1,
      actorType: 'PLATFORM_USER',
      outcome: 'DENIED',
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-31T23:59:59.999Z',
      format: 'CSV',
      limit: 5000,
    });
    assert.equal(valid.actorType, 'PLATFORM_USER');
    assert.equal(valid.outcome, 'DENIED');
    assert.equal(valid.limit, 5000);

    assert.equal(
      createAuditExportRequestSchema.safeParse({ limit: 5001 }).success,
      false
    );
    assert.equal(
      createAuditExportRequestSchema.safeParse({ limit: 0 }).success,
      false
    );
    assert.equal(
      createAuditExportRequestSchema.safeParse({
        from: '2026-12-31T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
      }).success,
      false
    );
    assert.equal(
      createAuditExportRequestSchema.safeParse({ extraField: true }).success,
      false
    );
  });

  it('strips unexpected fields and redacts sensitive filter values in export receipt response schema', () => {
    const parsed = createAuditExportResponseSchema.parse({
      exportReceipt: {
        id: UUID_2,
        exportedBy: UUID_3,
        format: 'CSV',
        filters: {
          actorType: 'PLATFORM_USER',
          password: 'do-not-expose',
          email: 'leak@school.edu',
        },
        rowCount: 200,
        sha256Digest: SHA,
        createdAt: '2026-12-31T10:00:00.000Z',
        ipAddress: '203.0.113.10',
        userAgent: 'SecretAgent/1.0',
      },
      csv: 'id,action\r\n1,platform.audit.exported',
      truncation: {
        limit: 200,
        exportedCount: 200,
        totalMatched: 450,
        truncated: true,
      },
      idempotentReplay: false,
      extraServerNoise: 'strip-me',
    });

    assert.equal('extraServerNoise' in parsed, false);
    assert.equal('ipAddress' in parsed.exportReceipt, false);
    assert.equal('userAgent' in parsed.exportReceipt, false);
    assert.equal(parsed.truncation.truncated, true);
    assert.equal(parsed.truncation.totalMatched, 450);
    const rendered = JSON.stringify(parsed.exportReceipt.safeFilters);
    assert.ok(!rendered.includes('do-not-expose'));
    assert.ok(!rendered.includes('leak@school.edu'));
  });

  it('sends POST /audit/exports with Idempotency-Key, handles 201 create vs 200 replay, and never retries on 403/500/503', async () => {
    let calls = 0;
    let lastUrl = '';
    let lastMethod = '';
    let lastIdem = '';
    let lastBody = '';
    const invalidations: string[] = [];
    const unsubscribe = platformQueryInvalidator.subscribe((keys) => {
      invalidations.push(keys.join('/'));
    });

    try {
      globalThis.fetch = async (input, init) => {
        calls += 1;
        lastUrl = typeof input === 'string' ? input : input.toString();
        lastMethod = init?.method ?? 'GET';
        const h = new Headers(init?.headers);
        lastIdem = h.get('Idempotency-Key') ?? '';
        lastBody = typeof init?.body === 'string' ? init.body : '';
        return jsonResp(
          {
            success: true,
            data: {
              exportReceipt: {
                id: UUID_2,
                exportedBy: UUID_3,
                format: 'CSV',
                filters: { actorType: 'PLATFORM_USER', outcome: 'DENIED' },
                rowCount: 15,
                sha256Digest: SHA,
                createdAt: '2026-12-31T10:00:00.000Z',
              },
              csv: 'id,action\r\n1,platform.audit.exported',
              truncation: {
                limit: 500,
                exportedCount: 15,
                totalMatched: 15,
                truncated: false,
              },
              idempotentReplay: calls === 2,
            },
            timestamp: '2026-12-31T10:00:00.000Z',
          },
          calls === 1 ? 201 : 200,
          calls === 2 ? { 'Idempotency-Replayed': 'true' } : {}
        );
      };

      const key = 'sa-audit-exp-test-key-0001';
      const created = await platformService.createAuditExport(
        { actorType: 'PLATFORM_USER', outcome: 'DENIED', limit: 500 },
        { idempotencyKey: key }
      );
      assert.equal(lastMethod, 'POST');
      assert.ok(lastUrl.endsWith('/audit/exports'));
      assert.equal(lastIdem, key);
      assert.deepEqual(JSON.parse(lastBody), {
        actorType: 'PLATFORM_USER',
        outcome: 'DENIED',
        limit: 500,
      });
      assert.equal(created.httpStatus, 201);
      assert.equal(created.idempotencyReplayed, false);
      assert.equal(created.data.truncation.truncated, false);
      assert.ok(invalidations.includes(platformQueryKeys.audit.exports().join('/')));

      const replayed = await platformService.createAuditExport(
        { actorType: 'PLATFORM_USER', outcome: 'DENIED', limit: 500 },
        { idempotencyKey: key }
      );
      assert.equal(replayed.httpStatus, 200);
      assert.equal(replayed.idempotencyReplayed, true);

      // Permission denied (403) must execute once
      calls = 0;
      globalThis.fetch = async () => {
        calls += 1;
        return jsonResp(
          { code: 'INSUFFICIENT_PERMISSION', message: 'Missing audit.logs.export' },
          403
        );
      };
      await assert.rejects(
        () => platformService.createAuditExport({ limit: 200 }, { idempotencyKey: key }),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 403
      );
      assert.equal(calls, 1);

      // Rejects invalid Idempotency-Key format client-side
      await assert.rejects(
        () => platformService.createAuditExport({ limit: 200 }, { idempotencyKey: 'bad key' }),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 422
      );
    } finally {
      unsubscribe();
    }
  });

  it('read-only GET /audit/export forwards all filters, parses truncation headers, and does NOT invalidate receipts', async () => {
    const invalidations: string[] = [];
    const unsubscribe = platformQueryInvalidator.subscribe((keys) => {
      invalidations.push(keys.join('/'));
    });
    let capturedUrl = '';
    try {
      globalThis.fetch = async (input) => {
        capturedUrl = typeof input === 'string' ? input : input.toString();
        return new Response('id,action\r\n1,test', {
          status: 200,
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'x-audit-export-sha256': SHA,
            'x-audit-export-limit': '200',
            'x-audit-export-row-count': '200',
            'x-audit-export-total-matched': '340',
            'x-audit-export-truncated': 'true',
            'x-audit-export-receipt-created': 'false',
            deprecation: 'true; message="Use POST /api/platform/v1/audit/exports."',
          },
        });
      };

      const res = await platformService.exportAuditLogsCsv({
        actorType: 'PLATFORM_USER',
        outcome: 'FAILURE',
        limit: 200,
      });
      assert.ok(capturedUrl.includes('/audit/export'));
      assert.ok(capturedUrl.includes('actorType=PLATFORM_USER'));
      assert.ok(capturedUrl.includes('outcome=FAILURE'));
      assert.ok(capturedUrl.includes('limit=200'));
      assert.equal(res.auditExportLimit, 200);
      assert.equal(res.auditExportRowCount, 200);
      assert.equal(res.auditExportTotalMatched, 340);
      assert.equal(res.auditExportTruncated, true);
      assert.equal(res.auditExportReceiptCreated, false);
      assert.ok(res.deprecation?.includes('POST /api/platform/v1/audit/exports'));
      assert.equal(invalidations.length, 0);
    } finally {
      unsubscribe();
    }
  });

  it('distinguishes uncertain export errors from fail-closed RATE_LIMITER_UNAVAILABLE 503', () => {
    assert.equal(
      isUncertainAuditExportError(new PlatformApiError('timeout', 408, 'REQUEST_TIMEOUT')),
      true
    );
    assert.equal(
      isUncertainAuditExportError(new PlatformApiError('down', 500, 'INTERNAL_SERVER_ERROR')),
      true
    );
    assert.equal(
      isUncertainAuditExportError(
        new PlatformApiError('limiter down', 503, 'SERVICE_UNAVAILABLE', undefined, {
          reasonCode: 'RATE_LIMITER_UNAVAILABLE',
        })
      ),
      false
    );
    assert.equal(
      isUncertainAuditExportError(new PlatformApiError('forbidden', 403, 'FORBIDDEN')),
      false
    );
  });
});

describe('SA-16 Priority 1 — Notice Acknowledgement Permission Alignment (SA14-SEC-001)', () => {
  it('requires communications.notices.manage and denies read-only or missing permissions', () => {
    assert.equal(
      canAcknowledgeNotice((p) => p === COMMUNICATIONS_PERMISSIONS.noticesManage),
      true
    );
    assert.equal(
      canAcknowledgeNotice((p) => p === COMMUNICATIONS_PERMISSIONS.noticesRead),
      false
    );
    assert.equal(
      canAcknowledgeNotice(() => false),
      false
    );
  });

  it('handles direct backend 403 denial safely on acknowledgeNotice without retrying', async () => {
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return jsonResp(
        { code: 'INSUFFICIENT_PERMISSION', message: 'Missing communications.notices.manage' },
        403
      );
    };
    await assert.rejects(
      () => platformCommunicationsApi.acknowledgeNotice(UUID_1),
      (err: unknown) => {
        const sanitized = sanitizePlatformModuleError(err, 'Notice', 'Fallback');
        return sanitized.statusCode === 403 && sanitized.isPermissionDenied === true;
      }
    );
    assert.equal(calls, 1);
  });
});

describe('SA-16 Priority 2 — Rate Limiting (429), 503 Fail-Closed UX & Retry Safety', () => {
  it('parses integer and HTTP-date Retry-After headers and ignores missing, zero, or invalid values', async () => {
    const client = new PlatformApiClient();

    // Integer Retry-After
    globalThis.fetch = async () =>
      jsonResp({ message: 'Slow down' }, 429, { 'Retry-After': '45', 'X-Request-Id': 'req-int' });
    await assert.rejects(
      () => client.get('/overview'),
      (err: unknown) =>
        err instanceof PlatformApiError &&
        err.statusCode === 429 &&
        err.retryAfterSeconds === 45 &&
        err.requestId === 'req-int' &&
        getUserFriendlyPlatformError(err).message.includes('45 second')
    );

    // HTTP-date Retry-After in the future
    const futureDate = new Date(Date.now() + 90_000).toUTCString();
    globalThis.fetch = async () =>
      jsonResp({ message: 'Slow down' }, 429, { 'Retry-After': futureDate });
    await assert.rejects(
      () => client.get('/overview'),
      (err: unknown) =>
        err instanceof PlatformApiError &&
        err.statusCode === 429 &&
        typeof err.retryAfterSeconds === 'number' &&
        err.retryAfterSeconds >= 80 &&
        err.retryAfterSeconds <= 100
    );

    // Missing header -> no fabricated countdown
    globalThis.fetch = async () => jsonResp({ message: 'Slow down' }, 429);
    await assert.rejects(
      () => client.get('/overview'),
      (err: unknown) => {
        if (!(err instanceof PlatformApiError)) return false;
        const friendly = getUserFriendlyPlatformError(err);
        return (
          err.retryAfterSeconds === undefined &&
          !friendly.message.match(/Wait \d+/) &&
          friendly.message.includes('not a sign-out')
        );
      }
    );

    // Zero or malformed Retry-After -> undefined (no fake 1s countdown)
    for (const badHeader of ['0', 'not-a-date', '-5', '12.5']) {
      globalThis.fetch = async () =>
        jsonResp({ message: 'Slow down' }, 429, { 'Retry-After': badHeader });
      await assert.rejects(
        () => client.get('/overview'),
        (err: unknown) =>
          err instanceof PlatformApiError && err.retryAfterSeconds === undefined
      );
    }
  });

  it('distinguishes 503 safe JSON, 503 empty body, CSRF 403, 401, and permission 403', async () => {
    const client = new PlatformApiClient();

    // 503 with RATE_LIMITER_UNAVAILABLE body
    globalThis.fetch = async () =>
      jsonResp(
        {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Rate limiter offline',
          details: { reasonCode: 'RATE_LIMITER_UNAVAILABLE' },
        },
        503,
        { 'Retry-After': '30', 'X-Correlation-Id': 'corr-503' }
      );
    await assert.rejects(
      () => client.post('/settings/maintenance_mode', {}),
      (err: unknown) => {
        if (!(err instanceof PlatformApiError)) return false;
        const auditErr = sanitizeAuditError(err);
        const billingErr = sanitizeBillingMutationError(err);
        const iamErr = sanitizeIamMutationError(err);
        return (
          err.isProtectionUnavailable() &&
          auditErr.isServiceUnavailable &&
          auditErr.title === 'Service Protection Unavailable' &&
          auditErr.correlationId === 'corr-503' &&
          billingErr.isServiceUnavailable &&
          billingErr.isUncertainOutcome === false &&
          iamErr.isServiceUnavailable &&
          iamErr.isUncertainOutcome === false
        );
      }
    );

    // 503 without response body
    globalThis.fetch = async () => new Response('', { status: 503 });
    await assert.rejects(
      () => client.get('/overview'),
      (err: unknown) =>
        err instanceof PlatformApiError &&
        err.isServiceUnavailable() &&
        !err.isValidationError() &&
        !err.isAuthError()
    );

    // CSRF 403 vs permission 403 vs auth 401
    const csrfErr = sanitizeAuditError(
      new PlatformApiError('Bad CSRF', 403, 'FORBIDDEN', undefined, {
        reasonCode: 'CSRF_TOKEN_INVALID',
      })
    );
    assert.equal(csrfErr.isCsrfError, true);
    assert.equal(csrfErr.isPermissionDenied, false);

    const permErr = sanitizeAuditError(
      new PlatformApiError('No permission', 403, 'INSUFFICIENT_PERMISSION')
    );
    assert.equal(permErr.isPermissionDenied, true);
    assert.equal(permErr.isCsrfError, false);

    const authErr = sanitizeAuditError(new PlatformApiError('Expired', 401, 'SESSION_EXPIRED'));
    assert.equal(authErr.isAuthExpired, true);
    assert.equal(authErr.isRateLimited, false);
  });

  it('NEVER auto-retries 429 on GET or POST, and NEVER auto-retries 503 on mutations even with Idempotency-Key', async () => {
    const client = new PlatformApiClient();
    let calls = 0;

    // GET 429 with retries: 3 -> strictly 1 call
    globalThis.fetch = async () => {
      calls += 1;
      return jsonResp({ message: 'Rate limited' }, 429, { 'Retry-After': '1' });
    };
    await assert.rejects(() => client.get('/overview', { retries: 3, retryDelayMs: 1 }));
    assert.equal(calls, 1);

    // POST 503 WITH Idempotency-Key and retries: 3 -> strictly 1 call
    calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return jsonResp({ message: 'Service unavailable' }, 503);
    };
    await assert.rejects(() =>
      client.post(
        '/billing/invoices',
        { tenantId: UUID_1 },
        { idempotencyKey: 'sa-idem-no-retry-123', retries: 3, retryDelayMs: 1 }
      )
    );
    assert.equal(calls, 1);

    // GET 503 with retries: 2 -> retries safely and succeeds on 2nd call
    calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return calls === 1
        ? jsonResp({ message: 'Temp down' }, 503)
        : jsonResp({ success: true, data: { ok: true }, timestamp: '2026-12-31T10:00:00.000Z' });
    };
    const ok = await client.get('/overview', { retries: 2, retryDelayMs: 1 });
    assert.equal(ok.success, true);
    assert.equal(calls, 2);
  });
});

describe('SA-16 Priority 3 — Monitoring Coverage Metadata (SA-15 TD-SA12-005)', () => {
  const base = {
    timestamp: '2026-12-31T10:00:00.000Z',
    overallStatus: 'healthy' as const,
    infrastructure: {
      postgresql: { status: 'up', latencyMs: 4 },
      redis: {
        status: 'up',
        latencyMs: 2,
        workerHeartbeatsCount: 1,
        workerHeartbeatsScanTruncated: false,
        dlqCount: 0,
      },
    },
    queuesAndWorkers: {
      activeWorkerHeartbeats: 1,
      workerHeartbeatsScanTruncated: false,
      schedulerDlqJobs: 0,
      provisioningInProgress: 0,
      provisioningFailed: 0,
    },
    operationalQueues: {
      pendingApprovals: 0,
      openExceptions: 0,
      openSupportTickets: 0,
      openIncidents: 0,
      activePlatformOperators: 1,
    },
    notificationsSummary: {
      sampledTenantsCount: 85,
      tenantsWithSnapshotsCount: 85,
      totalActiveTenantsCount: 100,
      aggregationScope: 'GLOBAL_SNAPSHOTS' as const,
      isSampled: false,
      coverageComplete: false,
      deliveredCount: 10,
      failedCount: 1,
    },
  };

  it('computes partial coverage, complete coverage, zero active tenants, missing metadata, and degraded PG', () => {
    const partial = computeSnapshotCoverage(systemMonitoringOverviewDtoSchema.parse(base));
    assert.equal(partial.state, 'partial');
    assert.equal(partial.coveragePercent, 85);
    assert.equal(partial.missingSnapshotsCount, 15);
    assert.ok(partial.headline.includes('85 of 100 active tenants (85%)'));
    assert.ok(partial.detail.includes('15 active tenants have no recorded snapshot'));

    const complete = computeSnapshotCoverage(
      systemMonitoringOverviewDtoSchema.parse({
        ...base,
        notificationsSummary: {
          ...base.notificationsSummary,
          tenantsWithSnapshotsCount: 20,
          totalActiveTenantsCount: 20,
          coverageComplete: true,
        },
      })
    );
    assert.equal(complete.state, 'complete');
    assert.equal(complete.coveragePercent, 100);
    assert.equal(complete.missingSnapshotsCount, 0);
    assert.ok(complete.detail.includes('does not guarantee snapshot currency'));

    const zeroActive = computeSnapshotCoverage(
      systemMonitoringOverviewDtoSchema.parse({
        ...base,
        notificationsSummary: {
          ...base.notificationsSummary,
          tenantsWithSnapshotsCount: 0,
          totalActiveTenantsCount: 0,
          coverageComplete: true,
        },
      })
    );
    assert.equal(zeroActive.state, 'no_active_tenants');
    assert.equal(zeroActive.coveragePercent, null);

    const legacy = computeSnapshotCoverage(
      systemMonitoringOverviewDtoSchema.parse({
        ...base,
        notificationsSummary: {
          sampledTenantsCount: 5,
          deliveredCount: 1,
          failedCount: 0,
        },
      })
    );
    assert.equal(legacy.state, 'metadata_unavailable');
    assert.equal(legacy.coveragePercent, null);

    const pgDown = computeSnapshotCoverage(
      systemMonitoringOverviewDtoSchema.parse({
        ...base,
        overallStatus: 'unhealthy',
        infrastructure: { ...base.infrastructure, postgresql: { status: 'down', latencyMs: 120 } },
      })
    );
    assert.equal(pgDown.state, 'monitoring_unavailable');
    assert.equal(computeSnapshotCoverage(null).state, 'monitoring_unavailable');
  });
});

describe('SA-16 Priority 4 — Oversight Canonical Mapping & Zero-PII (SA14-CONTRACT-001)', () => {
  it('classifies positive canonical counts as reporting even when backend isReporting is false', () => {
    const s = oversightStudentsResponseSchema.parse({
      zeroPii: true,
      totals: { totalStudents: 12, totalAdmissions: 3 },
      perTenant: [
        {
          tenantId: UUID_1,
          organizationName: 'Test School',
          studentsCount: 12,
          admissionApplicationsCount: 3,
          isReporting: false,
          studentEmail: 'pii@school.edu',
        },
      ],
    });
    assert.equal(s.perTenant[0].reportingStatus.state, 'reporting');
    assert.equal(s.perTenant[0].isReporting, true);
    assert.equal(s.perTenant[0].backendIsReporting, false);
    assert.equal(s.perTenant[0].reportingStatus.backendMismatchDetected, true);
    assert.equal('studentEmail' in s.perTenant[0], false);

    const a = oversightAcademicsResponseSchema.parse({
      zeroPii: true,
      totals: { totalSessions: 0, totalClasses: 5 },
      perTenant: [
        {
          tenantId: UUID_2,
          organizationName: 'Academic School',
          academicSessionsCount: 0,
          academicClassesCount: 5,
          isReporting: false,
        },
      ],
    });
    assert.equal(a.perTenant[0].reportingStatus.state, 'reporting');

    const e = oversightExaminationsResponseSchema.parse({
      zeroPii: true,
      totals: { totalAssessments: 2 },
      perTenant: [
        {
          tenantId: UUID_3,
          organizationName: 'Exam School',
          assessmentsCount: 2,
          isReporting: false,
        },
      ],
    });
    assert.equal(e.perTenant[0].reportingStatus.state, 'reporting');
  });

  it('distinguishes zero, missing, null, and degraded states honestly', () => {
    const zero = deriveOversightReportingStatus(
      { studentsCount: 0, admissionApplicationsCount: 0, isReporting: false },
      { domain: 'students' }
    );
    assert.equal(zero.state, 'no_activity_or_snapshot');
    assert.equal(zero.isReporting, false);

    const missing = deriveOversightReportingStatus({}, { domain: 'students' });
    assert.equal(missing.state, 'missing_fields');
    assert.equal(missing.isReporting, null);

    const nulled = deriveOversightReportingStatus(
      { assessmentsCount: null },
      { domain: 'examinations' }
    );
    assert.equal(nulled.state, 'missing_fields');
    assert.equal(nulled.isReporting, null);

    const degraded = deriveOversightReportingStatus(
      { studentsCount: 10 },
      { domain: 'students', degraded: true }
    );
    assert.equal(degraded.state, 'degraded');
    assert.equal(degraded.isReporting, null);
  });
});

describe('SA-16 Priority 5 — Quick Find Billing Route Completeness (SA14-NAV-001)', () => {
  const EXPECTED_SEVEN_BILLING_ROUTES = [
    '/subscriptions/webhooks',
    '/subscriptions/reconciliation',
    '/subscriptions/refunds',
    '/subscriptions/adjustments',
    '/subscriptions/credit-notes',
    '/subscriptions/dunning',
    '/subscriptions/exceptions',
  ];

  it('includes all 7 previously missing billing routes with zero duplicates and valid app pages', () => {
    const hrefs = PLATFORM_QUICK_FIND_MODULES.map((m) => m.href);
    assert.equal(hrefs.length, new Set(hrefs).size, 'Quick Find must have zero duplicate hrefs');
    assert.equal(hrefs.length, 33);

    for (const route of EXPECTED_SEVEN_BILLING_ROUTES) {
      assert.ok(hrefs.includes(route), `Missing Quick Find route: ${route}`);
      const pageFile = path.join(process.cwd(), 'app', route, 'page.tsx');
      assert.ok(fs.existsSync(pageFile), `Route file missing on disk: ${pageFile}`);
    }
  });

  it('enforces route permissions for unauthorized operators', () => {
    const decision = evaluatePlatformRouteAccess(
      {
        user: { id: 'u1', name: 'Readonly', role: 'custom', status: 'ACTIVE' },
        permissions: ['organizations.read'],
      },
      '/subscriptions/reconciliation'
    );
    assert.equal(decision.allowed, false);
  });
});

describe('SA-16 Priority 6 — Production Fixture Isolation (SA14-HYG-002)', () => {
  it('keeps platformService, platformAuthService, and AppShell free of static fixture/store imports', () => {
    for (const rel of [
      'lib/api/platformService.ts',
      'lib/auth/platformAuthService.ts',
      'lib/auth/platformAuthFlowService.ts',
      'components/layout/AppShell.tsx',
      'components/layout/Sidebar.tsx',
      'components/layout/TopBar.tsx',
      'components/providers/platformStoreCore.tsx',
    ]) {
      const src = readSource(rel);
      const staticLines = src
        .split('\n')
        .filter((l) => /^\s*import\s+(?!type\s)/.test(l));
      for (const line of staticLines) {
        assert.ok(
          !line.includes('platform-store') &&
            !line.includes('fixtures') &&
            !line.includes('initial-data') &&
            !line.includes('platformDemoAccounts'),
          `${rel} must not statically import fixture/store module: ${line}`
        );
      }
    }
  });

  it('refuses fixture fallback in API mode even when remote call fails', async () => {
    globalThis.fetch = async () => jsonResp({ message: 'Server error' }, 500);
    await withPlatformDataSourceMode('api', async () => {
      await assert.rejects(
        () => platformService.listOrganizations(),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 500
      );
    });
  });
});

describe('SA-16 Priority 8 — Plan Fallback Display Safety (SA-GAP-006)', () => {
  it('never fabricates plan_starter or STARTER when plan metadata is absent', () => {
    const missing = classifyOversightPlanDisplay(null);
    assert.equal(missing.isMissing, true);
    assert.ok(!missing.displayLabel.toLowerCase().includes('starter'));

    const empty = classifyOversightPlanDisplay('   ');
    assert.equal(empty.isMissing, true);

    const starter = classifyOversightPlanDisplay('plan_starter');
    assert.equal(starter.isPotentialBackendFallback, true);
    assert.equal(starter.badgeVariant, 'warning');

    const pro = classifyOversightPlanDisplay('plan_pro');
    assert.equal(pro.isMissing, false);
    assert.equal(pro.isPotentialBackendFallback, false);
    assert.equal(pro.displayLabel, 'plan_pro');

    const setup = deriveSubscriptionSetupPresentation({
      commercialSubscriptionCreated: false,
      subscriptionSetupStatus: 'PENDING_COMMERCIAL_SETUP',
      planId: '',
    });
    assert.ok(!setup.explanation.includes('plan_starter'));
    assert.ok(setup.explanation.includes('Unassigned'));

    const projected = projectOrganizationToTenantContract(
      {
        id: UUID_1,
        name: 'No Plan Academy',
        code: 'NPA',
        subdomain: 'npa',
        classification: 'secondary',
        status: 'active',
        onboardingStatus: 'completed',
        provisioningStatus: 'completed',
        subscriptionStatus: 'active',
        paymentStatus: 'paid',
        planId: '',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        contact: { email: 'a@b.edu', phone: '000', address: '', city: '', state: '', country: 'NG' },
        administrator: { name: 'A', email: 'a@b.edu', phone: '000', roleTitle: 'Admin' },
        technicalConfig: { maxStudents: 0, maxStaff: 0, maxCampuses: 1, storageGb: 0 },
      } as never,
      undefined,
      []
    );
    assert.equal(projected.subscriptionPlan, 'UNASSIGNED');
  });
});
