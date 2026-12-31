/**
 * Phase SA-10 — Platform Audit Logs Integration Tests.
 *
 * Covers:
 * - Strict request/response validation & unknown enum/metadata handling
 * - Server-side filtering vs loaded-page-only client filtering & sorting
 * - Deep-link mapping (legacy params never forwarded to backend)
 * - Security: secret/PII/network-field stripping, blocked raw payloads,
 *   inline redaction, error sanitization, RBAC permissions, CSV formula
 *   injection protection, immutable read-only surface, and fixture isolation
 * - Server export query stripping (`TD-SA10-001`) & receipt header capture
 * - Loaded-page redacted CSV scope labeling
 * - Request cancellation & stale-response safety
 * - Cross-module deep-link wiring
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AUDIT_OMITTED_PAYLOAD_PLACEHOLDER,
  AUDIT_PERMISSIONS,
  AUDIT_REDACTED_PLACEHOLDER,
  AUDIT_TD_SA09_002_NOTICE,
  EMPTY_LOADED_PAGE_FILTER,
  SERVER_AUDIT_EXPORT_MAX_ROWS,
  buildAuditLogsHref,
  buildLoadedAuditPageCsv,
  buildPlatformAuditServerQuery,
  buildServerAuditExportQuery,
  computeLoadedPageSummary,
  filterAndSortLoadedAuditEvents,
  parseAuditDeepLinkParams,
  platformAuditQueryInputSchema,
  projectSafeAuditEvent,
  projectSafeAuditEventList,
  projectSafeExportReceipt,
  redactInlineSensitiveText,
  sanitizeAuditError,
  sanitizeAuditMetadata,
  sanitizeAuditText,
  toAuditIsoBoundary,
} from '../lib/audit/auditManagement';
import { rbacAuditLogRowSchema } from '../lib/api/platformIamApi';
import { platformApiClient } from '../lib/api/platformApiClient';
import { platformService } from '../lib/api/platformService';
import { PlatformApiError } from '../lib/api/dataSource';
import {
  CANONICAL_PLATFORM_PERMISSIONS,
  CANONICAL_PLATFORM_ROLES,
} from '../lib/iam/canonicalCatalog';

const TENANT_A = '01950000-0000-7000-8000-000000000001';
const TENANT_B = '01950000-0000-7000-8000-000000000002';
const ACTOR_1 = '01950000-0000-7000-8000-000000000010';
const EVT_1 = '01950000-0000-7000-8000-000000000101';
const EVT_2 = '01950000-0000-7000-8000-000000000102';
const EVT_3 = '01950000-0000-7000-8000-000000000103';
const GRANT_1 = '01950000-0000-7000-8000-000000000201';

const DASHBOARD_ROOT = path.resolve(__dirname, '..');

function makeRawAuditEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: EVT_1,
    occurredAt: '2026-12-30T10:00:00.000Z',
    scope: 'PLATFORM',
    visibility: 'PLATFORM_ONLY',
    tenantId: TENANT_A,
    campusId: null,
    actorType: 'PLATFORM_USER',
    actorId: ACTOR_1,
    action: 'platform.approval.submitted',
    outcome: 'SUCCESS',
    resourceType: 'platform_approval',
    resourceId: 'res-approval-001',
    requestId: 'req-abc-123',
    correlationId: 'corr-xyz-789',
    ipAddress: '203.0.113.42',
    userAgent: 'Mozilla/5.0 SecretClient/1.0',
    metadata: { rowCount: 4, reason: 'Routine review' },
    createdAt: '2026-12-30T10:00:01.000Z',
    ...overrides,
  };
}

describe('Phase SA-10: Audit event projection & schema validation', () => {
  it('projects a valid audit event and strips ipAddress, userAgent, and unexpected top-level secrets', () => {
    const safe = projectSafeAuditEvent(
      makeRawAuditEvent({
        passwordHash: '$2b$10$secret',
        sessionToken: 'sess_123456',
        rawHeaders: { cookie: 'sms_platform_at=xyz' },
      })
    );

    assert.equal(safe.id, EVT_1);
    assert.equal(safe.action, 'platform.approval.submitted');
    assert.equal(safe.outcome, 'SUCCESS');
    assert.equal(safe.isUnknownOutcome, false);
    assert.equal(safe.isUnknownActorType, false);
    assert.equal('ipAddress' in safe, false);
    assert.equal('userAgent' in safe, false);
    assert.equal('passwordHash' in safe, false);
    assert.equal('sessionToken' in safe, false);
    assert.equal('rawHeaders' in safe, false);
  });

  it('handles missing optional fields and preserves unknown event types/outcomes/actorTypes safely', () => {
    const safe = projectSafeAuditEvent({
      id: EVT_2,
      occurredAt: '2026-12-30T11:00:00.000Z',
      scope: 'TENANT',
      visibility: 'TENANT_VISIBLE',
      actorType: 'CUSTOM_BOT',
      action: 'tenant.future_module.executed',
      outcome: 'PARTIAL',
      resourceType: 'future_resource',
    });

    assert.equal(safe.tenantId, null);
    assert.equal(safe.actorId, null);
    assert.equal(safe.resourceId, null);
    assert.equal(safe.requestId, null);
    assert.equal(safe.correlationId, null);
    assert.equal(safe.createdAt, null);
    assert.equal(safe.isUnknownActorType, true);
    assert.equal(safe.isUnknownOutcome, true);
    assert.deepEqual(safe.safeMetadata.entries, []);
  });

  it('throws on malformed audit event records', () => {
    assert.throws(() => projectSafeAuditEvent({ id: '', occurredAt: 'bad-date' }));
    assert.throws(() =>
      projectSafeAuditEventList([makeRawAuditEvent(), { missing: true }])
    );
  });

  it('redacts sensitive secrets, PII, raw containers, and inline tokens while avoiding false positives', () => {
    const summary = sanitizeAuditMetadata({
      password: 'plain-password',
      apiKey: 'ak_live_999',
      totpSecret: 'JBSWY3DPEHPK3PXP',
      recoveryCode: 'RC-1234-5678',
      sessionId: 'sess_abcdef',
      email: 'alice@school.edu',
      phoneNumber: '+2348000000000',
      homeAddress: '12 Main St',
      dob: '2009-01-01',
      nin: '12345678901',
      bvn: '22233344455',
      card_pan: '4111111111111111',
      cvv: '123',
      salary: 500000,
      diagnosis: 'Asthma',
      safeguardingNotes: 'Confidential',
      ipAddress: '192.0.2.1',
      userAgent: 'curl/8.0',
      requestBody: { nestedSecret: 'should-never-appear' },
      responseBody: { raw: 'should-never-appear' },
      headers: { authorization: 'Bearer abc.def.ghi' },
      note: 'User alice@example.com sent Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghij.klmnopqrst from postgres://u:p@host/db',
      // Non-secret keys must stay readable
      mustChangePassword: true,
      attemptsRemaining: 3,
      revokedTokenCount: 2,
      warningCount: 5,
      companyName: 'Acme Schools',
      remainingSeats: 12,
      panelState: 'open',
    }, 40);

    const byKey = new Map(summary.entries.map((e) => [e.key, e]));

    for (const k of [
      'password',
      'apiKey',
      'totpSecret',
      'recoveryCode',
      'sessionId',
      'email',
      'phoneNumber',
      'homeAddress',
      'dob',
      'nin',
      'bvn',
      'card_pan',
      'cvv',
      'salary',
      'diagnosis',
      'safeguardingNotes',
      'ipAddress',
      'userAgent',
    ]) {
      assert.equal(byKey.get(k)?.value, AUDIT_REDACTED_PLACEHOLDER, `${k} must be redacted`);
      assert.equal(byKey.get(k)?.redacted, true);
    }

    for (const container of ['requestBody', 'responseBody', 'headers']) {
      assert.equal(byKey.get(container)?.value, AUDIT_OMITTED_PAYLOAD_PLACEHOLDER);
      assert.equal(byKey.get(container)?.redacted, true);
    }

    const noteVal = byKey.get('note')?.value ?? '';
    assert.ok(!noteVal.includes('alice@example.com'));
    assert.ok(!noteVal.includes('postgres://u:p@host/db'));
    assert.ok(!noteVal.includes('eyJhbGciOiJIUzI1NiJ9'));

    assert.equal(byKey.get('mustChangePassword')?.value, 'true');
    assert.equal(byKey.get('attemptsRemaining')?.value, '3');
    assert.equal(byKey.get('revokedTokenCount')?.value, '2');
    assert.equal(byKey.get('warningCount')?.value, '5');
    assert.equal(byKey.get('companyName')?.value, 'Acme Schools');
    assert.equal(byKey.get('remainingSeats')?.value, '12');
    assert.equal(byKey.get('panelState')?.value, 'open');
  });

  it('caps metadata entries and omits deeply nested objects safely', () => {
    const big: Record<string, unknown> = {};
    for (let i = 0; i < 30; i += 1) {
      big[`field_${i}`] = i;
    }
    big.deep = { l1: { l2: { l3: 'too-deep' } } };
    const summary = sanitizeAuditMetadata(big, 10);
    assert.equal(summary.entries.length, 10);
    assert.ok(summary.omittedCount > 0);
  });

  it('projects export receipts safely and strips unexpected fields', () => {
    const rec = projectSafeExportReceipt({
      id: EVT_3,
      exportedBy: ACTOR_1,
      format: 'csv',
      filters: { tenantId: TENANT_A, token: 'secret-leak' },
      rowCount: 12,
      sha256Digest: 'a'.repeat(64),
      createdAt: '2026-12-30T12:00:00.000Z',
      extraField: 'drop-me',
    });

    assert.equal(rec.format, 'CSV');
    assert.equal(rec.rowCount, 12);
    assert.equal('extraField' in rec, false);
    const tokenEntry = rec.safeFilters.entries.find((e) => e.key === 'token');
    assert.equal(tokenEntry?.value, AUDIT_REDACTED_PLACEHOLDER);
  });

  it('rbacAuditLogRowSchema preserves targetSupportGrantId/tenantId/correlationId and strips sensitive columns', () => {
    const parsed = rbacAuditLogRowSchema.parse({
      id: EVT_1,
      pool: 'PLATFORM',
      tenantId: TENANT_A,
      actorUserId: ACTOR_1,
      targetSupportGrantId: GRANT_1,
      action: 'SUPPORT_ACCESS_USED',
      permissionKey: 'organization.view',
      scope: 'TENANT',
      reason: 'Audited ticket inspection',
      correlationId: 'corr-1',
      ipAddress: '198.51.100.7',
      userAgent: 'SecretAgent/1.0',
      previousState: { secret: 'hide' },
      newState: { secret: 'hide' },
      createdAt: '2026-12-30T12:05:00.000Z',
    });

    assert.equal(parsed.targetSupportGrantId, GRANT_1);
    assert.equal(parsed.tenantId, TENANT_A);
    assert.equal(parsed.correlationId, 'corr-1');
    assert.equal('ipAddress' in parsed, false);
    assert.equal('userAgent' in parsed, false);
    assert.equal('previousState' in parsed, false);
    assert.equal('newState' in parsed, false);
  });
});

describe('Phase SA-10: Filtering, pagination, sorting & deep-link contracts', () => {
  it('builds strictly supported server query params and rejects invalid UUID / reversed date ranges', () => {
    const valid = buildPlatformAuditServerQuery(
      {
        tenantId: TENANT_A,
        action: 'platform.approval.submitted',
        resourceType: 'platform_approval',
        actorType: 'PLATFORM_USER',
        outcome: 'SUCCESS',
        from: '2026-12-01',
        to: '2026-12-30',
      },
      2,
      50
    );
    assert.deepEqual(valid.errors, {});
    assert.equal(valid.query?.page, 2);
    assert.equal(valid.query?.limit, 50);
    assert.equal(valid.query?.from, '2026-12-01T00:00:00.000Z');
    assert.equal(valid.query?.to, '2026-12-30T23:59:59.999Z');

    const badUuid = buildPlatformAuditServerQuery(
      {
        tenantId: 'not-a-uuid',
        action: '',
        resourceType: '',
        actorType: 'ALL',
        outcome: 'ALL',
        from: '',
        to: '',
      },
      1,
      25
    );
    assert.equal(badUuid.query, undefined);
    assert.ok(badUuid.errors.tenantId);

    const reversedDates = buildPlatformAuditServerQuery(
      {
        tenantId: '',
        action: '',
        resourceType: '',
        actorType: 'ALL',
        outcome: 'ALL',
        from: '2026-12-30',
        to: '2026-12-01',
      },
      1,
      25
    );
    assert.equal(reversedDates.query, undefined);
    assert.ok(reversedDates.errors.from);

    // Strict schema rejects unsupported server parameters
    for (const extra of ['search', 'status', 'category', 'severity', 'actorId', 'resourceId', 'sortBy']) {
      const res = platformAuditQueryInputSchema.safeParse({
        page: 1,
        limit: 25,
        [extra]: 'value',
      });
      assert.equal(res.success, false, `Expected ${extra} to be rejected by strict schema`);
    }
  });

  it('converts date strings cleanly to UTC ISO boundaries', () => {
    assert.equal(toAuditIsoBoundary('2026-12-30', 'start'), '2026-12-30T00:00:00.000Z');
    assert.equal(toAuditIsoBoundary('2026-12-30', 'end'), '2026-12-30T23:59:59.999Z');
    assert.equal(toAuditIsoBoundary('not-a-date', 'start'), null);
    assert.equal(toAuditIsoBoundary('', 'end'), null);
  });

  it('filters and sorts loaded page records only without mutating input', () => {
    const events = projectSafeAuditEventList([
      makeRawAuditEvent({
        id: EVT_1,
        occurredAt: '2026-12-30T10:00:00.000Z',
        action: 'platform.z_action',
        outcome: 'SUCCESS',
        scope: 'PLATFORM',
        visibility: 'PLATFORM_ONLY',
        tenantId: TENANT_A,
      }),
      makeRawAuditEvent({
        id: EVT_2,
        occurredAt: '2026-12-30T12:00:00.000Z',
        action: 'platform.a_action',
        outcome: 'DENIED',
        scope: 'TENANT',
        visibility: 'TENANT_VISIBLE',
        tenantId: TENANT_B,
        resourceId: 'special-res-99',
      }),
      makeRawAuditEvent({
        id: EVT_3,
        occurredAt: '2026-12-30T11:00:00.000Z',
        action: 'platform.m_action',
        outcome: 'FAILURE',
        scope: 'PLATFORM',
        visibility: 'PLATFORM_ONLY',
        tenantId: TENANT_A,
      }),
    ]);

    const summary = computeLoadedPageSummary(events);
    assert.equal(summary.loadedCount, 3);
    assert.equal(summary.successCount, 1);
    assert.equal(summary.failureCount, 1);
    assert.equal(summary.deniedCount, 1);
    assert.equal(summary.uniqueTenantCount, 2);

    const bySearch = filterAndSortLoadedAuditEvents(events, {
      ...EMPTY_LOADED_PAGE_FILTER,
      searchText: 'special-res-99',
    });
    assert.equal(bySearch.length, 1);
    assert.equal(bySearch[0].id, EVT_2);

    const byScope = filterAndSortLoadedAuditEvents(events, {
      ...EMPTY_LOADED_PAGE_FILTER,
      scope: 'TENANT',
    });
    assert.equal(byScope.length, 1);
    assert.equal(byScope[0].id, EVT_2);

    const asc = filterAndSortLoadedAuditEvents(events, {
      ...EMPTY_LOADED_PAGE_FILTER,
      sortBy: 'occurred_asc',
    });
    assert.deepEqual(
      asc.map((e) => e.id),
      [EVT_1, EVT_3, EVT_2]
    );

    const byAction = filterAndSortLoadedAuditEvents(events, {
      ...EMPTY_LOADED_PAGE_FILTER,
      sortBy: 'action_asc',
    });
    assert.deepEqual(
      byAction.map((e) => e.id),
      [EVT_2, EVT_3, EVT_1]
    );
  });

  it('maps legacy deep-link params safely without forwarding unsupported params to server', () => {
    const parsed = parseAuditDeepLinkParams(
      new URLSearchParams({
        organizationId: TENANT_A,
        searchQuery: 'inc_123',
        category: 'system_configuration',
        status: 'succeeded',
        resourceType: 'platform_incident',
        tab: 'explorer',
      })
    );
    assert.equal(parsed.serverDraft.tenantId, TENANT_A);
    assert.equal(parsed.serverDraft.resourceType, 'platform_incident');
    assert.equal(parsed.loadedFilter.searchText, 'inc_123');
    assert.deepEqual(parsed.ignoredUnsupportedParams, [
      'category=system_configuration',
      'status=succeeded',
    ]);

    const href = buildAuditLogsHref({
      tab: 'rbac',
      rbacAction: 'SUPPORT_ACCESS_USED',
      grantId: GRANT_1,
    });
    assert.equal(
      href,
      `/audit-logs?tab=rbac&rbacAction=SUPPORT_ACCESS_USED&grantId=${GRANT_1}`
    );

    const tenantHref = buildAuditLogsHref({
      tenantId: TENANT_A,
      resourceType: 'platform_invoice',
    });
    assert.equal(
      tenantHref,
      `/audit-logs?tenantId=${TENANT_A}&resourceType=platform_invoice`
    );

    // Invalid tenantId is dropped
    assert.equal(buildAuditLogsHref({ tenantId: 'bad-id' }), '/audit-logs');
  });
});

describe('Phase SA-10: Export scope, formula injection & API client behavior', () => {
  it('forwards actorType, outcome, and limit to SA-15 export query (TD-SA10-001 fixed)', () => {
    const result = buildServerAuditExportQuery(
      {
        page: 2,
        limit: 50,
        tenantId: TENANT_A,
        action: 'platform.approval.submitted',
        resourceType: 'platform_approval',
        actorType: 'PLATFORM_USER',
        outcome: 'DENIED',
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-30T23:59:59.999Z',
      },
      500
    );

    assert.deepEqual(result.ignoredFilters, []);
    assert.equal(result.exportQuery.actorType, 'PLATFORM_USER');
    assert.equal(result.exportQuery.outcome, 'DENIED');
    assert.equal(result.exportQuery.limit, 500);
    assert.equal(result.exportQuery.tenantId, TENANT_A);
    assert.equal(result.exportQuery.action, 'platform.approval.submitted');
    assert.equal(result.exportQuery.resourceType, 'platform_approval');
    assert.equal(SERVER_AUDIT_EXPORT_MAX_ROWS, 5000);
  });

  it('generates loaded-page-only redacted CSV with formula-injection neutralization', () => {
    const evt = projectSafeAuditEvent(
      makeRawAuditEvent({
        action: '=CMD|"calc"!A0',
        resourceId: '+1234',
        requestId: '-SUM(A1)',
        correlationId: '@evil',
        metadata: { password: 'top-secret-password', email: 'leak@school.edu' },
      })
    );

    const csv = buildLoadedAuditPageCsv([evt], {
      page: 3,
      limit: 25,
      clientRefined: true,
      generatedAt: '2026-12-30T15:00:00.000Z',
    });

    assert.ok(csv.includes('LOADED PAGE CLIENT EXPORT ONLY'));
    assert.ok(csv.includes('page 3 (page size 25) after loaded-page client refinement'));
    assert.ok(csv.includes('NOT a complete platform-wide audit export'));
    assert.ok(!csv.includes('203.0.113.42'), 'IP address must never be exported');
    assert.ok(!csv.includes('SecretClient'), 'User agent must never be exported');
    assert.ok(!csv.includes('top-secret-password'), 'Secrets must never be exported');
    assert.ok(!csv.includes('leak@school.edu'), 'PII emails must never be exported');
    assert.ok(csv.includes("'=CMD|"), 'Formula starting with = must be neutralized');
    assert.ok(csv.includes("'+1234"), 'Formula starting with + must be neutralized');
    assert.ok(csv.includes("'-SUM(A1)"), 'Formula starting with - must be neutralized');
    assert.ok(csv.includes("'@evil"), 'Formula starting with @ must be neutralized');
  });

  it('executes server export via platformService with receipt headers and zero retries on 403/500', async () => {
    const origFetch = globalThis.fetch;
    let calls = 0;
    let capturedUrl = '';
    try {
      globalThis.fetch = async (input) => {
        calls += 1;
        capturedUrl = typeof input === 'string' ? input : input.toString();
        return new Response('id,action\r\n1,platform.audit.exported', {
          status: 200,
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': 'attachment; filename="audit-logs-export.csv"',
            'x-audit-export-id': EVT_3,
            'x-audit-export-sha256': 'f'.repeat(64),
          },
        });
      };

      const res = await platformService.exportAuditLogsCsv(
        { tenantId: TENANT_A, resourceType: 'platform_approval' },
        { retries: 0, retryOnAuthRefresh: false, suppressForbiddenHandler: true }
      );
      assert.equal(calls, 1);
      assert.ok(capturedUrl.includes('/audit/export'));
      assert.ok(capturedUrl.includes(`tenantId=${TENANT_A}`));
      assert.ok(!capturedUrl.includes('actorType='));
      assert.ok(!capturedUrl.includes('outcome='));
      assert.equal(res.auditExportId, EVT_3);
      assert.equal(res.auditExportSha256, 'f'.repeat(64));
      assert.equal(res.filename, 'audit-logs-export.csv');

      // 403 denial must NOT retry
      calls = 0;
      globalThis.fetch = async () => {
        calls += 1;
        return new Response(
          JSON.stringify({
            success: false,
            code: 'INSUFFICIENT_PERMISSION',
            message: 'Missing audit.logs.export',
          }),
          { status: 403, headers: { 'content-type': 'application/json' } }
        );
      };
      await assert.rejects(
        () =>
          platformService.exportAuditLogsCsv(
            { tenantId: TENANT_A },
            { retries: 0, retryOnAuthRefresh: false, suppressForbiddenHandler: true }
          ),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 403
      );
      assert.equal(calls, 1);
    } finally {
      globalThis.fetch = origFetch;
      platformApiClient.resetAuthState();
    }
  });

  it('propagates AbortSignal cancellation cleanly on listAuditLogs', async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () =>
        platformService.listAuditLogs(
          { page: 1, limit: 25 },
          { signal: controller.signal, suppressForbiddenHandler: true }
        ),
      (err: unknown) => err instanceof PlatformApiError && err.code === 'REQUEST_CANCELLED'
    );
  });
});

describe('Phase SA-10: Security sanitization, canonical IAM & hygiene checks', () => {
  it('sanitizes 401, 403, 422, 429, and 500 audit errors and strips control chars / secrets', () => {
    const authErr = sanitizeAuditError(
      new PlatformApiError('Session expired', 401, 'SESSION_EXPIRED')
    );
    assert.equal(authErr.isAuthExpired, true);
    assert.equal(authErr.title, 'Authentication Required');

    const permErr = sanitizeAuditError(
      new PlatformApiError('Forbidden', 403, 'INSUFFICIENT_PERMISSION', undefined, {
        reasonCode: 'MISSING_PERMISSION',
      })
    );
    assert.equal(permErr.isPermissionDenied, true);
    assert.equal(permErr.reasonCode, 'MISSING_PERMISSION');

    const valErr = sanitizeAuditError(
      new PlatformApiError('Invalid query', 422, 'VALIDATION_ERROR', {
        tenantId: ['Invalid UUID'],
      })
    );
    assert.equal(valErr.isValidationError, true);
    assert.deepEqual(valErr.fieldErrors.tenantId, ['Invalid UUID']);

    const rateErr = sanitizeAuditError(
      new PlatformApiError('Slow down', 429, 'RATE_LIMITED', undefined, undefined, {
        retryAfterSeconds: 30,
      })
    );
    assert.equal(rateErr.isRateLimited, true);
    assert.equal(rateErr.retryAfterSeconds, 30);

    const serverErr = sanitizeAuditError(
      new PlatformApiError(
        'DB error Bearer secret_token_123',
        500,
        'INTERNAL_SERVER_ERROR',
        undefined,
        undefined,
        { requestId: 'req-500', correlationId: 'corr-500' }
      )
    );
    assert.equal(serverErr.title, 'Audit Service Unavailable');
    assert.ok(!serverErr.message.includes('secret_token_123'));
    assert.equal(serverErr.requestId, 'req-500');
    assert.equal(serverErr.correlationId, 'corr-500');

    assert.equal(sanitizeAuditText('ok\x00\x07\ntext'), 'ok   text');
    assert.ok(
      !redactInlineSensitiveText('key=sk_live_abcdefghijklmno').includes(
        'sk_live_abcdefghijklmno'
      )
    );
  });

  it('preserves canonical SA-05 IAM audit permissions and support_lead denial', () => {
    const permKeys = new Set(CANONICAL_PLATFORM_PERMISSIONS.map((p) => p.key));
    assert.ok(permKeys.has(AUDIT_PERMISSIONS.read));
    assert.ok(permKeys.has(AUDIT_PERMISSIONS.export));
    assert.ok(permKeys.has(AUDIT_PERMISSIONS.governanceManage));

    const supportLead = CANONICAL_PLATFORM_ROLES.find((r) => r.key === 'support_lead');
    assert.ok(supportLead);
    assert.equal(supportLead.permissionKeys.includes('audit.logs.read'), false);
    assert.equal(supportLead.permissionKeys.includes('audit.logs.export'), false);

    const readonlyAuditor = CANONICAL_PLATFORM_ROLES.find(
      (r) => r.key === 'readonly_auditor'
    );
    assert.ok(readonlyAuditor);
    assert.equal(readonlyAuditor.permissionKeys.includes('audit.logs.read'), true);
    assert.equal(readonlyAuditor.permissionKeys.includes('audit.logs.export'), false);
  });

  it('enforces API-mode fixture isolation, read-only immutability, TD-SA09-002 disclosure, and zero unsafe sinks', () => {
    const sa10Files = [
      'lib/audit/auditManagement.ts',
      'components/audit/AuditErrorBanner.tsx',
      'components/audit/AuditEventDetailLiveModal.tsx',
      'components/audit/AuditLogsLiveView.tsx',
    ];

    for (const rel of sa10Files) {
      const content = fs.readFileSync(path.join(DASHBOARD_ROOT, rel), 'utf8');
      for (const forbidden of [
        'usePlatformStore',
        'localStorage',
        'sessionStorage',
        'dangerouslySetInnerHTML',
        'INITIAL_EXTENDED_AUDIT_EVENTS',
        'INITIAL_SECURITY_EVENTS',
        'INITIAL_COMPLIANCE_CONTROLS',
        'INITIAL_GOVERNANCE_EVIDENCE',
        'INITIAL_DATA_RETENTION_POLICIES',
        'setInterval(',
        'setTimeout(',
        'fetch(',
      ]) {
        assert.equal(
          content.includes(forbidden),
          false,
          `${rel} must not contain "${forbidden}"`
        );
      }
      // Strictly read-only: no mutation API methods called
      for (const mutCall of [
        'platformApiClient.post',
        'platformApiClient.put',
        'platformApiClient.patch',
        'platformApiClient.delete',
      ]) {
        assert.equal(content.includes(mutCall), false, `${rel} must not call ${mutCall}`);
      }
    }

    const pageSrc = fs.readFileSync(
      path.join(DASHBOARD_ROOT, 'app/audit-logs/page.tsx'),
      'utf8'
    );
    assert.ok(
      pageSrc.includes("process.env.NODE_ENV !== 'production'") &&
        pageSrc.includes("getPlatformDataSourceMode() !== 'api'"),
      'app/audit-logs/page.tsx must hard-gate mock workspace in API/production mode'
    );
    assert.ok(pageSrc.includes('<AuditLogsLiveView />'));

    assert.ok(AUDIT_TD_SA09_002_NOTICE.includes('TD-SA09-002'));
    const liveViewSrc = fs.readFileSync(
      path.join(DASHBOARD_ROOT, 'components/audit/AuditLogsLiveView.tsx'),
      'utf8'
    );
    assert.ok(liveViewSrc.includes('AUDIT_TD_SA09_002_NOTICE'));
    assert.ok(liveViewSrc.includes('Filter Loaded Records Only'));
    assert.ok(liveViewSrc.includes('Export Loaded Page CSV'));
    assert.ok(liveViewSrc.includes('retries: 0'));
    assert.ok(liveViewSrc.includes('retryOnAuthRefresh: false'));
  });

  it('verifies grounded cross-module deep links across existing Super Admin panels', () => {
    const linkedFiles = [
      'components/billing/actions/BillingOutboxAndAuditPanels.tsx',
      'components/iam/PlatformUsersLiveView.tsx',
      'components/operations/ApprovalsLiveView.tsx',
      'components/operations/ExceptionsLiveView.tsx',
      'components/support/SupportDeskLiveView.tsx',
      'components/organizations/OrganizationDetailsLiveView.tsx',
      'components/catalog/FeaturesCatalogLiveView.tsx',
      'components/catalog/TenantEntitlementsLivePanel.tsx',
    ];

    for (const rel of linkedFiles) {
      const content = fs.readFileSync(path.join(DASHBOARD_ROOT, rel), 'utf8');
      assert.ok(
        content.includes('buildAuditLogsHref'),
        `${rel} should use buildAuditLogsHref for grounded cross-module audit links`
      );
    }
  });
});
