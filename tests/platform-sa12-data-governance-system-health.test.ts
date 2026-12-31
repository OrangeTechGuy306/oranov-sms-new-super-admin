/**
 * Phase SA-12 — Data Governance, Privacy, System Health, Monitoring &
 * Zero-PII Oversight integration test suite.
 */

import { describe, test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DATA_GOVERNANCE_PERMISSIONS,
  complianceReviewDtoSchema,
  createPolicyTemplateInputSchema,
  getAllowedPrivacyEscalationNextStatuses,
  oversightAcademicsResponseSchema,
  oversightExaminationsResponseSchema,
  oversightStudentsResponseSchema,
  oversightTenantsResponseSchema,
  platformProcessorDtoSchema,
  policyTemplateDtoSchema,
  privacyAuditLogDtoSchema,
  privacyEscalationDtoSchema,
  privacyJurisdictionDtoSchema,
  tenantPostureSummaryDtoSchema,
  updateEscalationInputSchema,
  upsertJurisdictionInputSchema,
  validateJurisdictionConfigJson,
} from '../lib/data-governance/dataGovernanceManagement';
import {
  MANUAL_SWEEP_REQUIRED_PERMISSIONS,
  SYSTEM_HEALTH_PERMISSIONS,
  classifyDependencyHealth,
  createIncidentInputSchema,
  evaluateSnapshotFreshness,
  filterLoadedIncidents,
  getAllowedIncidentNextStatuses,
  getSweepPermissionStatus,
  parseServiceTagsInput,
  platformIncidentDtoSchema,
  platformSystemStatusDtoSchema,
  systemMonitoringOverviewDtoSchema,
  updateIncidentInputSchema,
} from '../lib/system-health/systemHealthManagement';
import {
  DATA_GOVERNANCE_API_ENDPOINTS,
  platformDataGovernanceApi,
} from '../lib/api/platformDataGovernanceApi';
import {
  SYSTEM_HEALTH_API_ENDPOINTS,
  platformSystemHealthApi,
} from '../lib/api/platformSystemHealthApi';
import { platformApiClient } from '../lib/api/platformApiClient';
import { PlatformApiError } from '../lib/api/dataSource';
import { sanitizePlatformModuleError } from '../lib/communications/communicationsManagement';
import {
  evaluatePlatformRouteAccess,
  hasPlatformPermission,
} from '../lib/iam/rbac';
import { CANONICAL_ROLE_BY_KEY } from '../lib/iam/canonicalCatalog';

function getRolePermissions(roleKey: string): string[] {
  return [...(CANONICAL_ROLE_BY_KEY.get(roleKey)?.permissionKeys ?? [])];
}

const UUID_1 = '01950000-0000-7000-8000-000000000001';
const UUID_2 = '01950000-0000-7000-8000-000000000002';
const UUID_3 = '01950000-0000-7000-8000-000000000003';
const ISO_NOW = '2026-12-31T08:00:00.000Z';

function readDashboardFile(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
}

describe('Phase SA-12: Data Governance & Privacy Contracts', () => {
  test('privacyJurisdictionDtoSchema strips internal columns & redacts configJson secrets', () => {
    const parsed = privacyJurisdictionDtoSchema.parse({
      id: UUID_1,
      code: 'NDPA_NG',
      name: 'Nigeria Data Protection Act',
      frameworkType: 'NDPA_NG',
      countryCodes: ['ng'],
      regionLabel: 'Nigeria',
      dsarResponseDays: 30,
      breachNotificationHours: 72,
      minorConsentAgeThreshold: 18,
      defaultRetentionDays: 2555,
      requiresDpiaForSensitiveData: true,
      requiresGuardianAuthorityCheck: true,
      ruleNature: 'LEGAL_REQUIREMENT',
      guidanceSummary: 'Contact admin@example.com with sk_live_abc1234567890',
      legalDisclaimer: 'Not legal advice.',
      configJson: {
        retentionMode: 'MANUAL',
        apiKey: 'secret-value-123',
        databaseUrl: 'postgres://user:pass@host/db',
      },
      isSystemDefault: true,
      isActive: true,
      createdBy: UUID_2,
      updatedBy: UUID_3,
      deletedAt: null,
      unexpectedSecret: 'should-be-stripped',
    });

    assert.equal('createdBy' in parsed, false);
    assert.equal('updatedBy' in parsed, false);
    assert.equal('deletedAt' in parsed, false);
    assert.equal('unexpectedSecret' in parsed, false);
    assert.deepEqual(parsed.countryCodes, ['NG']);
    assert.equal(parsed.guidanceSummary.includes('sk_live_abc1234567890'), false);
    assert.equal(parsed.guidanceSummary.includes('admin@example.com'), false);
    const apiKeyEntry = parsed.configEntries.find((e) => e.key === 'apiKey');
    assert.equal(apiKeyEntry?.redacted, true);
    assert.equal(apiKeyEntry?.value.includes('secret-value-123'), false);
  });

  test('validateJurisdictionConfigJson & upsertJurisdictionInputSchema block secrets and URIs', () => {
    assert.equal(validateJurisdictionConfigJson('{"mode":"reference"}').ok, true);
    assert.equal(validateJurisdictionConfigJson('[]').ok, false);
    assert.equal(validateJurisdictionConfigJson('{bad json').ok, false);
    assert.equal(validateJurisdictionConfigJson('{"clientSecret":"abc"}').ok, false);
    assert.equal(
      validateJurisdictionConfigJson('{"endpoint":"postgres://u:p@db/x"}').ok,
      false
    );

    const bad = upsertJurisdictionInputSchema.safeParse({
      code: 'TEST',
      name: 'Test Framework',
      frameworkType: 'CUSTOM',
      countryCodes: ['NG'],
      regionLabel: 'NG',
      dsarResponseDays: 30,
      breachNotificationHours: 72,
      minorConsentAgeThreshold: 18,
      defaultRetentionDays: 365,
      requiresDpiaForSensitiveData: true,
      requiresGuardianAuthorityCheck: true,
      ruleNature: 'INSTITUTIONAL_POLICY',
      configJson: { webhookSecret: 'whsec_1234567890' },
      isActive: true,
    });
    assert.equal(bad.success, false);
  });

  test('policyTemplateDtoSchema redacts inline sensitive text & strips createdBy', () => {
    const parsed = policyTemplateDtoSchema.parse({
      id: UUID_1,
      code: 'NDPA_NOTICE',
      title: 'Student Notice',
      jurisdictionCode: 'NDPA_NG',
      ruleNature: 'LEGAL_REQUIREMENT',
      applicableSchoolTypes: ['K12'],
      versionNumber: 1,
      summary: 'Summary for parent@school.edu',
      contentMarkdown: 'Hello Bearer eyJhbGciOiJIUzI1NiJ9.abcdef.ghijkl',
      isActive: true,
      createdBy: UUID_2,
    });
    assert.equal('createdBy' in parsed, false);
    assert.equal(parsed.summary.includes('parent@school.edu'), false);
    assert.equal(parsed.contentPlainText.includes('eyJhbGciOiJIUzI1NiJ9'), false);

    const shortContent = createPolicyTemplateInputSchema.safeParse({
      code: 'SHORT',
      title: 'Short Title',
      jurisdictionCode: 'NDPA_NG',
      ruleNature: 'LEGAL_REQUIREMENT',
      applicableSchoolTypes: ['ALL'],
      versionNumber: 1,
      contentMarkdown: 'too short',
    });
    assert.equal(shortContent.success, false);
  });

  test('platformProcessorDtoSchema strips internal columns & tenantPostureSummaryDtoSchema stays Zero-PII', () => {
    const proc = platformProcessorDtoSchema.parse({
      id: UUID_1,
      code: 'PROC_1',
      name: 'Cloud Storage',
      processorType: 'CLOUD_STORAGE',
      serviceDescription: 'Object storage for documents',
      processingLocation: 'eu-west-1',
      countryCode: 'ie',
      status: 'APPROVED',
      createdBy: UUID_2,
      secretKey: 'drop-me',
    });
    assert.equal('createdBy' in proc, false);
    assert.equal('secretKey' in proc, false);
    assert.equal(proc.countryCode, 'IE');

    const posture = tenantPostureSummaryDtoSchema.parse({
      tenantId: UUID_1,
      organizationName: 'Demo Academy',
      primaryJurisdictionCode: 'NDPA_NG',
      activeFrameworkType: 'NDPA_NG',
      publishedPoliciesCount: 2,
      openDsarCount: 1,
      overdueDsarCount: 0,
      openIncidentsCount: 0,
      latestComplianceReviewScore: 80,
      latestComplianceReviewedAt: ISO_NOW,
      studentEmail: 'must-strip@example.com',
    });
    assert.equal('studentEmail' in posture, false);
  });

  test('complianceReviewDtoSchema & privacyAuditLogDtoSchema sanitize JSONB metadata', () => {
    const rev = complianceReviewDtoSchema.parse({
      id: UUID_1,
      targetTenantId: UUID_2,
      jurisdictionCode: 'NDPA_NG',
      reviewStatus: 'COMPLETED',
      completenessScore: 85,
      postureSummaryJson: { ok: true, accessToken: 'tok_secret' },
      findingsSummary: 'No issues; contact dpo@example.org',
      actionItemsJson: [{ title: 'Review policy', priority: 'MEDIUM', status: 'OPEN' }],
      reviewedByPlatformUserId: UUID_3,
      reviewedAt: ISO_NOW,
    });
    assert.equal(rev.findingsSummary.includes('dpo@example.org'), false);
    assert.equal(
      rev.postureSummaryEntries.find((e) => e.key === 'accessToken')?.redacted,
      true
    );

    const log = privacyAuditLogDtoSchema.parse({
      id: UUID_1,
      actorPlatformUserId: UUID_2,
      action: 'privacy.platform.jurisdiction_saved',
      resourceType: 'platform_privacy_jurisdiction',
      summary: 'Saved NDPA_NG',
      metadataJson: { email: 'leak@example.com', count: 3 },
      createdAt: ISO_NOW,
      ipAddress: '10.0.0.1',
    });
    assert.equal('ipAddress' in log, false);
    assert.equal('actorPlatformUserId' in log, false);
    assert.equal(log.metadataEntries.find((e) => e.key === 'email')?.redacted, true);
  });

  test('escalation update rejects withheld containmentActions (TD-SA12-002) & strips actor IDs', () => {
    const dto = privacyEscalationDtoSchema.parse({
      id: UUID_1,
      escalationNumber: 'PLT-ESC-001',
      title: 'Test Escalation',
      severity: 'HIGH',
      status: 'ESCALATED',
      affectedCategoriesSummary: ['IDENTITY_VERIFICATION'],
      escalatedByActorType: 'TENANT_USER',
      escalatedByActorId: UUID_2,
      resolvedByPlatformUserId: UUID_3,
      escalatedAt: ISO_NOW,
    });
    assert.equal('escalatedByActorId' in dto, false);
    assert.equal('resolvedByPlatformUserId' in dto, false);

    const badPatch = updateEscalationInputSchema.safeParse({
      status: 'CONTAINED',
      containmentActions: 'Should be rejected client-side',
    });
    assert.equal(badPatch.success, false);

    assert.equal(
      getAllowedPrivacyEscalationNextStatuses('LESSONS_LEARNED').length,
      0
    );
    assert.equal(
      getAllowedPrivacyEscalationNextStatuses('ESCALATED').includes('CONTAINED'),
      true
    );
  });

  test('Zero-PII oversight schemas require zeroPii: true and strip unexpected PII fields', () => {
    assert.equal(
      oversightTenantsResponseSchema.safeParse({ zeroPii: false, items: [] }).success,
      false
    );
    const students = oversightStudentsResponseSchema.parse({
      zeroPii: true,
      totals: { totalStudents: 0, totalAdmissions: 0 },
      perTenant: [
        {
          tenantId: UUID_1,
          organizationName: 'Alpha School',
          studentsCount: 0,
          admissionApplicationsCount: 0,
          isReporting: false,
          studentName: 'Should Be Stripped',
        },
      ],
    });
    assert.equal('studentName' in students.perTenant[0], false);

    const academics = oversightAcademicsResponseSchema.parse({
      zeroPii: true,
      totals: { totalSessions: 1, totalClasses: 4 },
      perTenant: [
        {
          tenantId: UUID_1,
          organizationName: 'Alpha School',
          academicSessionsCount: 1,
          academicClassesCount: 4,
        },
      ],
    });
    assert.equal(academics.totals.totalClasses, 4);

    const exams = oversightExaminationsResponseSchema.parse({
      zeroPii: true,
      totals: { totalAssessments: 2 },
      perTenant: [
        {
          tenantId: UUID_1,
          organizationName: 'Alpha School',
          assessmentsCount: 2,
        },
      ],
    });
    assert.equal(exams.totals.totalAssessments, 2);
  });
});

describe('Phase SA-12: System Health & Monitoring Contracts', () => {
  test('classifyDependencyHealth never reports unavailable/unknown/degraded as healthy', () => {
    assert.equal(classifyDependencyHealth('up', 4).badgeVariant, 'success');
    assert.equal(classifyDependencyHealth('up', 4).latencyDisplay, '4 ms');

    assert.equal(classifyDependencyHealth('degraded', 12).badgeVariant, 'warning');
    assert.notEqual(classifyDependencyHealth('degraded', 12).tone, 'healthy');

    assert.equal(classifyDependencyHealth('unavailable').badgeVariant, 'error');
    assert.equal(classifyDependencyHealth('unavailable').latencyDisplay, 'Unavailable');

    assert.equal(classifyDependencyHealth('down').badgeVariant, 'error');
    assert.equal(classifyDependencyHealth('mystery_state').badgeVariant, 'neutral');
    assert.equal(classifyDependencyHealth('mystery_state').tone, 'unknown');
  });

  test('evaluateSnapshotFreshness flags old/missing timestamps as stale', () => {
    const baseMs = Date.parse('2026-12-31T08:00:00.000Z');
    assert.equal(
      evaluateSnapshotFreshness('2026-12-31T07:59:30.000Z', baseMs).isStale,
      false
    );
    assert.equal(
      evaluateSnapshotFreshness('2026-12-31T07:58:00.000Z', baseMs).isStale,
      true
    );
    assert.equal(evaluateSnapshotFreshness(null, baseMs).isStale, true);
    assert.equal(evaluateSnapshotFreshness('not-a-date', baseMs).isStale, true);
  });

  test('systemMonitoringOverviewDtoSchema & platformSystemStatusDtoSchema strip unexpected keys', () => {
    const ov = systemMonitoringOverviewDtoSchema.parse({
      timestamp: ISO_NOW,
      infrastructure: {
        postgresql: { status: 'up', latencyMs: 3, connectionString: 'secret' },
        redis: { status: 'unavailable', workerHeartbeatsCount: 0, dlqCount: 0 },
      },
      queuesAndWorkers: {
        activeWorkerHeartbeats: 0,
        schedulerDlqJobs: 0,
        provisioningInProgress: 0,
        provisioningFailed: 0,
      },
      operationalQueues: {
        pendingApprovals: 1,
        openExceptions: 2,
        openSupportTickets: 3,
        openIncidents: 1,
        activePlatformOperators: 4,
      },
      notificationsSummary: {
        sampledTenantsCount: 0,
        deliveredCount: 0,
        failedCount: 0,
      },
      rawPayload: { secret: 'drop' },
    });
    assert.equal('rawPayload' in ov, false);
    assert.equal('connectionString' in ov.infrastructure.postgresql, false);

    const st = platformSystemStatusDtoSchema.parse({
      namespace: 'platform',
      basePath: '/api/platform/v1',
      service: 'sms-backend',
      version: '1.0.0',
      status: 'foundation_ready',
      contextScope: 'platform',
      envSecret: 'drop',
    });
    assert.equal('envSecret' in st, false);
    assert.equal(st.staticLabel, 'foundation_ready');
  });

  test('incident schemas, filters, tag parsing, and transition guidance behave safely', () => {
    const inc = platformIncidentDtoSchema.parse({
      id: UUID_1,
      title: 'Redis latency spike',
      summary: 'Investigating alert for ops@example.com',
      severity: 'HIGH',
      status: 'INVESTIGATING',
      affectedServices: ['redis', 'workers'],
      startedAt: ISO_NOW,
      createdBy: UUID_2,
    });
    assert.equal('createdBy' in inc, false);
    assert.equal(inc.summary.includes('ops@example.com'), false);

    assert.equal(
      createIncidentInputSchema.safeParse({
        title: 'Valid title',
        summary: 'Control \x00 char blocked',
        severity: 'LOW',
        affectedServices: [],
      }).success,
      false
    );
    assert.equal(updateIncidentInputSchema.safeParse({}).success, false);
    assert.deepEqual(parseServiceTagsInput('api, redis, API,  , workers'), [
      'api',
      'redis',
      'workers',
    ]);
    assert.deepEqual(
      filterLoadedIncidents([inc], { status: 'RESOLVED' }),
      []
    );
    assert.deepEqual(
      filterLoadedIncidents([inc], { search: 'redis', severity: 'HIGH' }),
      [inc]
    );
    assert.deepEqual(getAllowedIncidentNextStatuses('RESOLVED'), [
      'RESOLVED',
      'INVESTIGATING',
    ]);
  });

  test('manual sweep requires all 4 canonical permissions', () => {
    const onlyWorkers = getSweepPermissionStatus(
      (p) => p === SYSTEM_HEALTH_PERMISSIONS.workersManage
    );
    assert.equal(onlyWorkers.allowed, false);
    assert.equal(onlyWorkers.missingPermissions.length, 3);

    const allFour = getSweepPermissionStatus((p) =>
      (MANUAL_SWEEP_REQUIRED_PERMISSIONS as readonly string[]).includes(p)
    );
    assert.equal(allFour.allowed, true);
  });
});

describe('Phase SA-12: RBAC Route Alignment & Fail-Closed Permissions', () => {
  test('/data-governance requires privacy.platform.view (SA-GAP-011)', () => {
    const allowRoles = [
      'platform_owner',
      'super_admin',
      'platform_operator',
      'operations_manager',
      'compliance_auditor',
      'readonly_auditor',
    ] as const;
    const denyRoles = [
      'billing_admin',
      'support_lead',
      'technical_operator',
    ] as const;

    for (const role of allowRoles) {
      const perms = getRolePermissions(role);
      const decision = evaluatePlatformRouteAccess(
        { user: { id: UUID_1, status: 'ACTIVE', role }, permissions: perms },
        '/data-governance'
      );
      assert.equal(decision.allowed, true, `${role} should access /data-governance`);
    }
    for (const role of denyRoles) {
      const perms = getRolePermissions(role);
      const decision = evaluatePlatformRouteAccess(
        { user: { id: UUID_1, status: 'ACTIVE', role }, permissions: perms },
        '/data-governance'
      );
      assert.equal(decision.allowed, false, `${role} must NOT access /data-governance`);
    }
  });

  test('/system-health requires system.operations.read & unknown permissions fail closed', () => {
    const billingPerms = getRolePermissions('billing_admin');
    assert.equal(
      evaluatePlatformRouteAccess(
        { user: { id: UUID_1, status: 'ACTIVE', role: 'billing_admin' }, permissions: billingPerms },
        '/system-health'
      ).allowed,
      false
    );
    assert.equal(
      hasPlatformPermission(['privacy.platform.*'], DATA_GOVERNANCE_PERMISSIONS.view),
      false
    );
    assert.equal(
      hasPlatformPermission(['unknown.permission.key'], 'unknown.permission.key'),
      false
    );
  });
});

describe('Phase SA-12: Shared API Client Security, CSRF & No-Fallback Errors', () => {
  const originalFetch = globalThis.fetch;
  const originalGet = platformApiClient.get;
  const originalPost = platformApiClient.post;
  const originalPatch = platformApiClient.patch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    platformApiClient.get = originalGet;
    platformApiClient.post = originalPost;
    platformApiClient.patch = originalPatch;
  });

  test('mutations route through platformApiClient with retries: 0 and retryOnAuthRefresh: false', async () => {
    const calls: Array<{ method: string; path: string; options: Record<string, unknown> }> = [];

    platformApiClient.post = (async (p: string, _b?: unknown, opts?: unknown) => {
      calls.push({ method: 'POST', path: p, options: (opts ?? {}) as Record<string, unknown> });
      if (p === SYSTEM_HEALTH_API_ENDPOINTS.incidents) {
        return {
          success: true,
          data: {
            id: UUID_1,
            title: 'Test Inc',
            summary: 'Testing summary',
            severity: 'LOW',
            status: 'INVESTIGATING',
            affectedServices: ['api'],
            startedAt: ISO_NOW,
          },
          timestamp: ISO_NOW,
        };
      }
      return {
        success: true,
        data: {
          id: UUID_1,
          code: 'NDPA_NG',
          name: 'NDPA',
          frameworkType: 'NDPA_NG',
          countryCodes: ['NG'],
          regionLabel: 'NG',
          dsarResponseDays: 30,
          breachNotificationHours: 72,
          minorConsentAgeThreshold: 18,
          defaultRetentionDays: 2555,
          requiresDpiaForSensitiveData: true,
          requiresGuardianAuthorityCheck: true,
          ruleNature: 'LEGAL_REQUIREMENT',
          guidanceSummary: '',
          legalDisclaimer: '',
          configJson: {},
          isSystemDefault: false,
          isActive: true,
        },
        timestamp: ISO_NOW,
      };
    }) as typeof platformApiClient.post;

    platformApiClient.patch = (async (p: string, _b?: unknown, opts?: unknown) => {
      calls.push({ method: 'PATCH', path: p, options: (opts ?? {}) as Record<string, unknown> });
      return {
        success: true,
        data: {
          id: UUID_1,
          escalationNumber: 'PLT-ESC-1',
          title: 'Esc',
          severity: 'HIGH',
          status: 'CONTAINED',
          affectedCategoriesSummary: [],
          escalatedByActorType: 'TENANT_USER',
          escalatedAt: ISO_NOW,
        },
        timestamp: ISO_NOW,
      };
    }) as typeof platformApiClient.patch;

    await platformDataGovernanceApi.upsertJurisdiction({
      code: 'NDPA_NG',
      name: 'NDPA',
      frameworkType: 'NDPA_NG',
      countryCodes: ['NG'],
      regionLabel: 'NG',
      dsarResponseDays: 30,
      breachNotificationHours: 72,
      minorConsentAgeThreshold: 18,
      defaultRetentionDays: 2555,
      requiresDpiaForSensitiveData: true,
      requiresGuardianAuthorityCheck: true,
      ruleNature: 'LEGAL_REQUIREMENT',
      guidanceSummary: '',
      configJson: {},
      isActive: true,
    });

    await platformDataGovernanceApi.updateEscalation(UUID_1, {
      status: 'CONTAINED',
      resolutionSummary: 'Contained',
    });

    await platformSystemHealthApi.createIncident({
      title: 'Test Inc',
      summary: 'Testing summary',
      severity: 'LOW',
      affectedServices: ['api'],
    });

    assert.equal(calls.length, 3);
    for (const c of calls) {
      assert.equal(c.options.retries, 0, `${c.method} ${c.path} must set retries: 0`);
      assert.equal(
        c.options.retryOnAuthRefresh,
        false,
        `${c.method} ${c.path} must disable retryOnAuthRefresh`
      );
      assert.equal(c.options.suppressForbiddenHandler, true);
    }
  });

  test('malformed monitoring response fails closed with 502 INVALID_RESPONSE & errors sanitize safely', async () => {
    platformApiClient.get = (async () => ({
      success: true,
      data: { bad: 'shape' },
      timestamp: ISO_NOW,
    })) as typeof platformApiClient.get;

    await assert.rejects(
      () => platformSystemHealthApi.getMonitoringOverview(),
      (err: unknown) =>
        err instanceof PlatformApiError &&
        err.statusCode === 502 &&
        err.code === 'INVALID_RESPONSE'
    );

    const sanitized = sanitizePlatformModuleError(
      new PlatformApiError('Forbidden for admin@example.com', 403, 'INSUFFICIENT_PERMISSION'),
      'Health',
      'Fallback'
    );
    assert.equal(sanitized.isPermissionDenied, true);
    assert.equal(sanitized.message.includes('admin@example.com'), false);

    assert.equal(
      DATA_GOVERNANCE_API_ENDPOINTS.withheldSupportInspect(UUID_1).includes('support-inspect'),
      true
    );
    assert.equal(SYSTEM_HEALTH_API_ENDPOINTS.withheldSweep, '/monitoring/sweep');
  });
});

describe('Phase SA-12: Static Security Hygiene & Mock-Mode Isolation', () => {
  const sa12RuntimeFiles = [
    'lib/data-governance/dataGovernanceManagement.ts',
    'lib/api/platformDataGovernanceApi.ts',
    'lib/system-health/systemHealthManagement.ts',
    'lib/api/platformSystemHealthApi.ts',
    'components/data-governance/DataGovernanceLiveView.tsx',
    'components/system-health/SystemHealthLiveView.tsx',
  ];

  test('runtime files contain no storage, direct fetch, raw HTML, passthrough, or fixture store usage', () => {
    for (const rel of sa12RuntimeFiles) {
      const raw = readDashboardFile(rel);
      const src = raw
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|\s)\/\/.*$/gm, '');
      assert.equal(/\blocalStorage\s*\./.test(src), false, `${rel} accesses localStorage`);
      assert.equal(/\bsessionStorage\s*\./.test(src), false, `${rel} accesses sessionStorage`);
      assert.equal(/\bfetch\s*\(/.test(src), false, `${rel} calls direct fetch()`);
      assert.equal(src.includes('dangerouslySetInnerHTML'), false, `${rel} uses dangerouslySetInnerHTML`);
      assert.equal(src.includes('usePlatformStore'), false, `${rel} imports usePlatformStore`);
      assert.equal(src.includes('.passthrough('), false, `${rel} uses .passthrough()`);
      assert.equal(src.includes('console.log('), false, `${rel} uses console.log()`);
      assert.equal(src.includes('Alexander Sterling'), false, `${rel} leaks mock actor`);
      assert.equal(src.includes('Elena Rostova'), false, `${rel} leaks mock actor`);
    }
  });

  test('route pages hard-gate legacy mock workspaces behind API/production checks', () => {
    for (const pagePath of ['app/data-governance/page.tsx', 'app/system-health/page.tsx']) {
      const src = readDashboardFile(pagePath);
      assert.equal(src.includes("process.env.NODE_ENV === 'production'"), true, pagePath);
      assert.equal(src.includes("getPlatformDataSourceMode() === 'api'"), true, pagePath);
    }
    const dgApiSrc = readDashboardFile('lib/api/platformDataGovernanceApi.ts');
    assert.equal(/platformApiClient\.(get|post|patch|put|delete)\([^)]*support-inspect/.test(dgApiSrc), false);
    const shApiSrc = readDashboardFile('lib/api/platformSystemHealthApi.ts');
    assert.equal(/platformApiClient\.(get|post|patch|put|delete)\([^)]*monitoring\/sweep/.test(shApiSrc), false);
  });
});
