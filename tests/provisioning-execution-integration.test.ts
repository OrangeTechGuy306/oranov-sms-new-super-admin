import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  IDEMPOTENCY_KEY_REGEX,
  platformApiClient,
} from '@/lib/api/platformApiClient';
import {
  PlatformApiError,
  withPlatformDataSourceMode,
} from '@/lib/api/dataSource';
import { platformService } from '@/lib/api/platformService';
import {
  platformQueryInvalidator,
  platformQueryKeys,
} from '@/lib/api/queryUtils';
import {
  PROVISIONING_DRY_RUN_PERMISSION,
  PROVISIONING_EXECUTE_PERMISSION,
  executeTenantProvisioningRequestSchema,
  validateProvisioningExecutionResponse,
  type ProvisioningDryRunResponseDto,
  type ProvisioningExecutionResponseDto,
  type PlatformProvisioningHistoryDto,
} from '@/lib/api/contracts';
import { mapProvisioningDryRunDto } from '@/lib/organizations/provisioningDryRunMapper';
import {
  ProvisioningExecutionAttemptTracker,
  createProvisioningIdempotencyKey,
  scrubProvisioningIdempotencyKeyLeak,
} from '@/lib/organizations/provisioningExecutionIdempotency';
import {
  classifyProvisioningExecutionError,
  evaluateExecuteReadinessGate,
  evaluateProvisioningHistoryVerification,
  mapProvisioningExecutionDto,
  resolveExecutePermissionState,
  sanitizeExecutionText,
} from '@/lib/organizations/provisioningExecutionMapper';
import {
  ProvisioningExecutionConfirmDialogContent,
  ProvisioningExecutionPanelView,
} from '@/components/organizations/ProvisioningExecutionPanel';
import type { UseProvisioningExecutionResult } from '@/hooks/useProvisioningExecution';
import { INITIAL_PLATFORM_PERMISSIONS } from '@/lib/iam/fixtures';
import { hasPlatformPermission } from '@/lib/iam/rbac';

const ORG_ID_A = '01950000-0000-7000-8000-000000000101';
const ORG_ID_B = '01950000-0000-7000-8000-000000000202';
const JOB_ID_1 = '01950000-0000-7000-8000-000000001001';
const JOB_ID_2 = '01950000-0000-7000-8000-000000001002';
const USER_ID_1 = '01950000-0000-7000-8000-000000009001';
const USER_ID_2 = '01950000-0000-7000-8000-000000009002';
const SAMPLE_KEY_1 = 'sa-prov-01950000-0000-7000-8000-111111111111';
const SAMPLE_KEY_2 = 'sa-prov-01950000-0000-7000-8000-222222222222';
const NOW_ISO = '2026-12-26T15:00:00.000Z';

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

function makeExecutionData(
  overrides: Partial<ProvisioningExecutionResponseDto> = {}
): ProvisioningExecutionResponseDto {
  const tenantId = overrides.job?.tenantId ?? ORG_ID_A;
  const jobId = overrides.job?.id ?? JOB_ID_1;
  return {
    job: {
      id: jobId,
      tenantId,
      status: 'COMPLETED',
      currentStage: 8,
      totalStages: 8,
      attemptCount: 1,
      requestedPlanId: 'plan_standard',
      lastErrorCode: null,
      lastErrorMessage: null,
      startedAt: NOW_ISO,
      completedAt: NOW_ISO,
      compensatedAt: null,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    },
    stageLogs: [
      {
        id: '01950000-0000-7000-8000-000000002001',
        jobId,
        tenantId,
        stageNumber: 1,
        stageKey: 'ORG_RECORD',
        attemptNumber: 1,
        status: 'COMPLETED',
        compensationStatus: 'NONE',
        details: { stageKey: 'ORG_RECORD', lifecycleStatus: 'ONBOARDING_IN_PROGRESS' },
        errorMessage: null,
        executedAt: NOW_ISO,
      },
      {
        id: '01950000-0000-7000-8000-000000002004',
        jobId,
        tenantId,
        stageNumber: 4,
        stageKey: 'SUBSCRIPTION_AND_ENTITLEMENTS',
        attemptNumber: 1,
        status: 'COMPLETED',
        compensationStatus: 'NONE',
        details: {
          stageKey: 'SUBSCRIPTION_AND_ENTITLEMENTS',
          planId: 'plan_standard',
          baselineSubscriptionStatus: 'ACTIVE',
          baselineSubscriptionCreated: false,
          commercialSubscriptionCreated: false,
          hasCommercialSubscription: false,
          subscriptionSetupStatus: 'PENDING_COMMERCIAL_SETUP',
        },
        errorMessage: null,
        executedAt: NOW_ISO,
      },
      {
        id: '01950000-0000-7000-8000-000000002007',
        jobId,
        tenantId,
        stageNumber: 7,
        stageKey: 'OWNER_INVITATION',
        attemptNumber: 1,
        status: 'COMPLETED',
        compensationStatus: 'NONE',
        details: {
          stageKey: 'OWNER_INVITATION',
          ownerInvitationsCount: 1,
          ownerInvitationDispatchAction: 'SCHEDULED',
          ownerInvitationDispatchStatus: 'PENDING',
        },
        errorMessage: null,
        executedAt: NOW_ISO,
      },
      {
        id: '01950000-0000-7000-8000-000000002008',
        jobId,
        tenantId,
        stageNumber: 8,
        stageKey: 'READINESS_VERIFICATION',
        attemptNumber: 1,
        status: 'COMPLETED',
        compensationStatus: 'NONE',
        details: {
          stageKey: 'READINESS_VERIFICATION',
          completenessScore: 85,
          readyForActivation: false,
          missingRequiredCount: 1,
          subscriptionSetupStatus: 'PENDING_COMMERCIAL_SETUP',
          commercialSubscriptionCreated: false,
        },
        errorMessage: null,
        executedAt: NOW_ISO,
      },
    ],
    idempotentReplay: false,
    commercialSubscriptionCreated: false,
    hasCommercialSubscription: false,
    subscriptionSetupStatus: 'PENDING_COMMERCIAL_SETUP',
    baselineSubscriptionStatus: 'ACTIVE',
    planId: 'plan_standard',
    readiness: {
      scorePercent: 85,
      isReadyForActivation: false,
      canAutoActivate: false,
      missingRequiredItems: ['Owner invitation has not been accepted yet'],
    },
    ownerInvitationDispatch: {
      action: 'SCHEDULED',
      dispatchStatus: 'PENDING',
    },
    ...overrides,
  };
}

function makeDryRunViewModel(scenario: 'clear' | 'warnings' | 'blocked') {
  const stageKeys = [
    'ORG_RECORD',
    'ONBOARDING_STATE',
    'CAMPUSES_AND_SETTINGS',
    'SUBSCRIPTION_AND_ENTITLEMENTS',
    'RBAC_ROLES_AND_POLICIES',
    'NUMBERING_AND_BASELINE',
    'OWNER_INVITATION',
    'READINESS_VERIFICATION',
  ] as const;

  const blocker = {
    code: 'INVALID_PLAN',
    stageKey: 'SUBSCRIPTION_AND_ENTITLEMENTS' as const,
    message: 'Assigned plan is inactive.',
  };
  const warning = {
    code: 'PENDING_COMMERCIAL_SETUP',
    stageKey: 'SUBSCRIPTION_AND_ENTITLEMENTS' as const,
    message: 'No commercial billing profile has been created yet.',
  };

  const dto: ProvisioningDryRunResponseDto = {
    simulationId: '01950000-0000-7000-8000-000000009999',
    tenantId: ORG_ID_A,
    organizationName: 'Crestview Academy',
    evaluatedAt: '2026-12-26T14:55:00.000Z',
    simulationStatus:
      scenario === 'blocked'
        ? 'BLOCKED'
        : scenario === 'warnings'
          ? 'PROCEED_WITH_WARNINGS'
          : 'CLEAR_TO_PROCEED',
    overallReadiness: {
      scorePercent: scenario === 'clear' ? 100 : scenario === 'warnings' ? 85 : 50,
      isReadyForActivation: scenario === 'clear',
      missingRequiredItems: scenario === 'blocked' ? ['Active plan required'] : [],
      subscriptionSetupStatus:
        scenario === 'clear'
          ? 'COMMERCIAL_CONFIGURED'
          : scenario === 'warnings'
            ? 'PENDING_COMMERCIAL_SETUP'
            : 'INVALID_PLAN',
      stageSummary: {
        readyCount: scenario === 'clear' ? 8 : 7,
        readyWithWarningsCount: scenario === 'warnings' ? 1 : 0,
        blockedCount: scenario === 'blocked' ? 1 : 0,
        notApplicableCount: 0,
      },
    },
    canProceed: scenario !== 'blocked',
    blockers: scenario === 'blocked' ? [blocker] : [],
    warnings: scenario === 'warnings' ? [warning] : [],
    recommendedActions: [],
    stages: stageKeys.map((key, idx) => ({
      stageNumber: idx + 1,
      stageKey: key,
      displayName: key,
      evaluationStatus:
        idx === 3 && scenario === 'blocked'
          ? 'BLOCKED'
          : idx === 3 && scenario === 'warnings'
            ? 'READY_WITH_WARNINGS'
            : 'READY',
      summary: `Summary for ${key}`,
      existingState: {},
      predictedOutcome: `Outcome for ${key}`,
      blockers: idx === 3 && scenario === 'blocked' ? [blocker] : [],
      warnings: idx === 3 && scenario === 'warnings' ? [warning] : [],
      recommendedActions: [],
    })),
    assumptions: ['Read-only preview only.'],
    sideEffects: false,
  };

  return mapProvisioningDryRunDto(dto);
}

function makeHookState(
  overrides: Partial<UseProvisioningExecutionResult> = {}
): UseProvisioningExecutionResult {
  const permission = overrides.permission ?? {
    status: 'granted',
    canExecute: true,
    title: null,
    message: null,
  };
  return {
    isApiMode: true,
    organizationId: ORG_ID_A,
    isValidId: true,
    permission,
    gate: overrides.gate ?? {
      allowed: true,
      reasonCode: 'allowed',
      message: null,
    },
    phase: 'idle',
    isConfirmOpen: false,
    isExecuting: false,
    isVerifyingHistory: false,
    result: null,
    isPreviewStaleAfterExecution: false,
    error: null,
    verification: null,
    backendDenied: false,
    canRetrySameKey: false,
    canResetAfterVerification: false,
    openConfirmDialog: () => {},
    closeConfirmDialog: () => {},
    confirmAndExecute: () => {},
    retrySameAttempt: () => {},
    verifyProvisioningHistory: () => {},
    acknowledgeAndReset: () => {},
    ...overrides,
  };
}

describe('Phase 87K — Super Admin Real Tenant Provisioning Integration', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformQueryInvalidator.reset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformQueryInvalidator.reset();
  });

  // ---------------------------------------------------------------------------
  // 1. Contracts & API
  // ---------------------------------------------------------------------------
  describe('1. Contracts, Headers, Strict Validation & Query Invalidation', () => {
    test('registers tenants.provisioning.execute in INITIAL_PLATFORM_PERMISSIONS catalog', () => {
      const entry = INITIAL_PLATFORM_PERMISSIONS.find(
        (p) => p.id === PROVISIONING_EXECUTE_PERMISSION
      );
      assert.ok(entry);
      assert.equal(entry.action, 'manage');
      assert.equal(entry.riskLevel, 'privileged');
      assert.equal(entry.isPrivileged, true);
      assert.equal(hasPlatformPermission([PROVISIONING_EXECUTE_PERMISSION], PROVISIONING_EXECUTE_PERMISSION), true);
    });

    test('request schema rejects idempotencyKey, failAtStageForTest, planId, primaryCampusName, personal details, and secrets', () => {
      assert.deepEqual(executeTenantProvisioningRequestSchema.parse({}), {});

      const forbiddenPayloads = [
        { idempotencyKey: SAMPLE_KEY_1 },
        { failAtStageForTest: 'RBAC_ROLES_AND_POLICIES' },
        { planId: 'plan_enterprise' },
        { primaryCampusName: 'Override Campus' },
        { ownerInvitationEmail: 'owner@school.edu' },
        { ownerFirstName: 'Jane' },
        { ownerLastName: 'Doe' },
        { password: 'secret-password' },
        { token: 'tok_abc' },
        { commercialSubscription: true },
      ];

      for (const payload of forbiddenPayloads) {
        assert.equal(
          executeTenantProvisioningRequestSchema.safeParse(payload).success,
          false,
          `Must reject unsupported payload ${JSON.stringify(payload)}`
        );
      }
    });

    test('executes POST /tenants/:tenantId/provisioning with Idempotency-Key header, {} body, credentials, and invalidates tenant queries', async () => {
      await withPlatformDataSourceMode('api', async () => {
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        const invalidated: string[] = [];
        const unsub = platformQueryInvalidator.subscribe((prefix) => {
          invalidated.push(JSON.stringify(prefix));
        });

        try {
          globalThis.fetch = (async (input, init) => {
            calls.push({ url: String(input), init });
            return jsonResp(
              {
                success: true,
                data: makeExecutionData(),
                requestId: 'req-87k-201',
                timestamp: NOW_ISO,
              },
              201
            );
          }) as typeof fetch;

          const res = await platformService.executeTenantProvisioning(ORG_ID_A, {
            idempotencyKey: SAMPLE_KEY_1,
          });

          assert.equal(calls.length, 1);
          const url = calls[0].url;
          assert.ok(url.endsWith(`/tenants/${ORG_ID_A}/provisioning`));
          assert.equal(url.includes('/dry-run'), false);
          assert.equal(url.includes('/rbac/'), false);
          assert.equal(url.includes('/readiness'), false);
          assert.equal(calls[0].init?.method, 'POST');
          assert.equal(calls[0].init?.credentials, 'include');

          const headers = calls[0].init?.headers as Record<string, string>;
          assert.equal(headers['Idempotency-Key'], SAMPLE_KEY_1);
          assert.equal(headers['X-Tenant-ID'], undefined);
          assert.equal(headers['X-Organization-ID'], undefined);
          assert.equal(calls[0].init?.body, '{}');
          assert.ok(!String(calls[0].init?.body).includes(SAMPLE_KEY_1));

          assert.equal(res.httpStatus, 201);
          assert.equal(res.idempotencyReplayed, false);
          assert.equal(res.data.job.id, JOB_ID_1);
          assert.equal(res.data.commercialSubscriptionCreated, false);
          assert.equal(res.data.readiness.canAutoActivate, false);

          assert.ok(
            invalidated.includes(
              JSON.stringify(platformQueryKeys.organizations.detail(ORG_ID_A))
            )
          );
          assert.ok(
            !invalidated.includes(
              JSON.stringify(platformQueryKeys.organizations.detail(ORG_ID_B))
            )
          );
          assert.ok(invalidated.includes(JSON.stringify(platformQueryKeys.overview())));
          assert.ok(invalidated.includes(JSON.stringify(platformQueryKeys.subscriptions.all)));
          assert.ok(invalidated.includes(JSON.stringify(platformQueryKeys.audit.all)));
        } finally {
          unsub();
        }
      });
    });

    test('accepts idempotent replay on 201 (header) and 200 (post-TTL reconstructed)', async () => {
      await withPlatformDataSourceMode('api', async () => {
        globalThis.fetch = (async () =>
          jsonResp(
            {
              success: true,
              data: makeExecutionData({ idempotentReplay: true }),
              requestId: 'req-87k-replay',
              timestamp: NOW_ISO,
            },
            201,
            { 'Idempotency-Replayed': 'true' }
          )) as typeof fetch;

        const r201 = await platformService.executeTenantProvisioning(ORG_ID_A, {
          idempotencyKey: SAMPLE_KEY_1,
        });
        assert.equal(r201.httpStatus, 201);
        assert.equal(r201.idempotencyReplayed, true);

        globalThis.fetch = (async () =>
          jsonResp(
            {
              success: true,
              data: makeExecutionData({ idempotentReplay: true }),
              requestId: 'req-87k-replay-200',
              timestamp: NOW_ISO,
            },
            200,
            { 'Idempotency-Replayed': 'true' }
          )) as typeof fetch;

        const r200 = await platformService.executeTenantProvisioning(ORG_ID_A, {
          idempotencyKey: SAMPLE_KEY_1,
        });
        assert.equal(r200.httpStatus, 200);
        assert.equal(r200.idempotencyReplayed, true);
      });
    });

    test('rejects invalid tenant UUID and missing/invalid Idempotency-Key before network fetch', async () => {
      await withPlatformDataSourceMode('api', async () => {
        let called = false;
        globalThis.fetch = (async () => {
          called = true;
          return jsonResp({});
        }) as typeof fetch;

        await assert.rejects(
          () =>
            platformService.executeTenantProvisioning('not-a-uuid', {
              idempotencyKey: SAMPLE_KEY_1,
            }),
          (err: unknown) =>
            err instanceof PlatformApiError && err.statusCode === 422
        );
        await assert.rejects(
          () =>
            platformService.executeTenantProvisioning(ORG_ID_A, {
              idempotencyKey: 'short',
            }),
          (err: unknown) =>
            err instanceof PlatformApiError && err.statusCode === 422
        );
        assert.equal(called, false);
      });
    });

    test('strictly validates response schema and fails closed with 502 INVALID_RESPONSE on mismatches or extras', () => {
      const valid = {
        success: true,
        data: makeExecutionData(),
        requestId: 'req-ok',
        timestamp: NOW_ISO,
      };
      assert.equal(validateProvisioningExecutionResponse(valid, ORG_ID_A).success, true);

      const badCases = [
        // Wrong tenant in job
        {
          ...valid,
          data: makeExecutionData({
            job: { ...makeExecutionData().job, tenantId: ORG_ID_B },
          }),
        },
        // commercialSubscriptionCreated !== false
        {
          ...valid,
          data: { ...makeExecutionData(), commercialSubscriptionCreated: true },
        },
        // canAutoActivate !== false
        {
          ...valid,
          data: {
            ...makeExecutionData(),
            readiness: {
              ...makeExecutionData().readiness,
              canAutoActivate: true,
            },
          },
        },
        // Extra disallowed property in stageLog details (e.g. tokenHash)
        {
          ...valid,
          data: {
            ...makeExecutionData(),
            stageLogs: [
              {
                ...makeExecutionData().stageLogs[0],
                details: { stageKey: 'ORG_RECORD', tokenHash: 'leak' },
              },
            ],
          },
        },
        // Mismatched stageLog tenantId
        {
          ...valid,
          data: {
            ...makeExecutionData(),
            stageLogs: [
              { ...makeExecutionData().stageLogs[0], tenantId: ORG_ID_B },
            ],
          },
        },
      ];

      for (const bad of badCases) {
        assert.throws(
          () => validateProvisioningExecutionResponse(bad, ORG_ID_A),
          (err: unknown) =>
            err instanceof PlatformApiError &&
            err.statusCode === 502 &&
            err.code === 'INVALID_RESPONSE'
        );
      }
    });

    test('never auto-retries on 503, 408, 500, 429, or 401 session refresh', async () => {
      await withPlatformDataSourceMode('api', async () => {
        for (const status of [503, 408, 500, 429]) {
          let fetchCount = 0;
          globalThis.fetch = (async () => {
            fetchCount += 1;
            return jsonResp(
              { statusCode: status, message: 'err', code: status === 408 ? 'REQUEST_TIMEOUT' : undefined },
              status
            );
          }) as typeof fetch;

          await assert.rejects(() =>
            platformService.executeTenantProvisioning(ORG_ID_A, {
              idempotencyKey: SAMPLE_KEY_1,
            })
          );
          assert.equal(fetchCount, 1, `Expected 1 fetch (no auto-retry) for HTTP ${status}`);
        }

        let fetchCount401 = 0;
        let refreshCalls = 0;
        platformApiClient.configureAuthHandlers({
          refreshSession: async () => {
            refreshCalls += 1;
            return { ok: true };
          },
        });
        globalThis.fetch = (async () => {
          fetchCount401 += 1;
          return jsonResp({ statusCode: 401, message: 'Token expired' }, 401);
        }) as typeof fetch;

        await assert.rejects(
          () =>
            platformService.executeTenantProvisioning(ORG_ID_A, {
              idempotencyKey: SAMPLE_KEY_1,
            }),
          (err: unknown) =>
            err instanceof PlatformApiError &&
            err.statusCode === 401 &&
            err.retrySkipped === true
        );
        assert.equal(refreshCalls, 1);
        assert.equal(fetchCount401, 1, 'POST must never auto-replay after 401 refresh');
      });
    });

    test('classifies every Phase 87J error response safely and scrubs leaks/keys', () => {
      const check = (err: PlatformApiError, expectedKind: string) => {
        const res = classifyProvisioningExecutionError(err, {
          activeIdempotencyKey: SAMPLE_KEY_1,
          authState: 'AUTHENTICATED',
        });
        assert.equal(res.kind, expectedKind);
        assert.ok(!res.message.includes(SAMPLE_KEY_1));
        return res;
      };

      const e400 = check(
        new PlatformApiError(`Bad request for ${SAMPLE_KEY_1}`, 400, 'BAD_REQUEST'),
        'bad_request'
      );
      assert.equal(e400.isDeterministicFailure, true);

      const e401Skipped = check(
        new PlatformApiError('Refreshed', 401, 'AUTHENTICATION_REQUIRED', undefined, undefined, { retrySkipped: true }),
        'session_refreshed_retry'
      );
      assert.equal(e401Skipped.canRetrySameKey, true);
      assert.equal(e401Skipped.isUncertainOutcome, true);

      check(new PlatformApiError('Denied', 403, 'FORBIDDEN'), 'permission_denied');
      check(new PlatformApiError('Missing', 404, 'TENANT_NOT_FOUND'), 'not_found');

      const eInProgress = check(
        new PlatformApiError('In progress', 409, 'IDEMPOTENCY_IN_PROGRESS'),
        'idempotency_in_progress'
      );
      assert.equal(eInProgress.isUncertainOutcome, true);
      assert.equal(eInProgress.canRetrySameKey, false);
      assert.equal(eInProgress.requiresHistoryVerification, true);

      const eConflictKey = check(
        new PlatformApiError('Key conflict', 409, 'IDEMPOTENCY_KEY_CONFLICT'),
        'idempotency_key_conflict'
      );
      assert.equal(eConflictKey.isConflictBlocked, true);
      assert.equal(eConflictKey.canRetrySameKey, false);
      assert.equal(eConflictKey.requiresHistoryVerification, true);

      const eDomain409 = check(
        new PlatformApiError('Subscription is SUSPENDED', 409, 'CONFLICT'),
        'conflict'
      );
      assert.equal(eDomain409.isDeterministicFailure, true);

      const e422 = check(
        new PlatformApiError('Validation failed', 422, 'VALIDATION_ERROR', {
          planId: [`Invalid key ${SAMPLE_KEY_1} password=SuperSecret`],
        }),
        'validation_error'
      );
      assert.ok(!e422.fieldErrors[0].message.includes(SAMPLE_KEY_1));
      assert.ok(!e422.fieldErrors[0].message.includes('SuperSecret'));

      const e500 = check(
        new PlatformApiError('SELECT * FROM users password=leak', 500, 'INTERNAL_SERVER_ERROR'),
        'server_error'
      );
      assert.equal(e500.requiresHistoryVerification, true);
      assert.ok(!e500.message.includes('SELECT'));
      assert.ok(!e500.message.includes('leak'));

      const eTimeout = check(
        new PlatformApiError('Timed out', 408, 'REQUEST_TIMEOUT'),
        'network_uncertain'
      );
      assert.equal(eTimeout.isUncertainOutcome, true);
      assert.equal(eTimeout.canRetrySameKey, true);
      assert.ok(eTimeout.title.includes('Unknown'));

      const eNet = check(
        new PlatformApiError('Network down', 503, 'NETWORK_ERROR'),
        'network_uncertain'
      );
      assert.equal(eNet.isUncertainOutcome, true);
      assert.equal(eNet.canRetrySameKey, true);

      const eBadSchema = check(
        new PlatformApiError('Malformed', 502, 'INVALID_RESPONSE'),
        'invalid_response_uncertain'
      );
      assert.equal(eBadSchema.isUncertainOutcome, true);
      assert.equal(eBadSchema.canRetrySameKey, false);

      check(new PlatformApiError('Cancelled', 499, 'REQUEST_CANCELLED'), 'aborted');

      assert.equal(
        scrubProvisioningIdempotencyKeyLeak(`Key leaked: ${SAMPLE_KEY_1} and ${SAMPLE_KEY_2}`, SAMPLE_KEY_1),
        'Key leaked: [REDACTED] and [REDACTED]'
      );
      assert.ok(!sanitizeExecutionText('owner@school.edu.ng').includes('owner@'));
    });
  });

  // ---------------------------------------------------------------------------
  // 2. RBAC — Exact 9 Backend Roles + Snapshot Edge Cases
  // ---------------------------------------------------------------------------
  describe('2. RBAC Enforcement (All 9 Backend Roles, Snapshot Refresh, No Role Inference)', () => {
    const roleCases: Array<{ role: string; perms: string[]; expectedAllowed: boolean }> = [
      { role: 'platform_owner', perms: [PROVISIONING_EXECUTE_PERMISSION, PROVISIONING_DRY_RUN_PERMISSION], expectedAllowed: true },
      { role: 'super_admin', perms: [PROVISIONING_EXECUTE_PERMISSION, PROVISIONING_DRY_RUN_PERMISSION], expectedAllowed: true },
      { role: 'platform_operator', perms: ['organizations.read', PROVISIONING_EXECUTE_PERMISSION, PROVISIONING_DRY_RUN_PERMISSION], expectedAllowed: true },
      { role: 'operations_manager', perms: ['organizations.read', PROVISIONING_EXECUTE_PERMISSION, PROVISIONING_DRY_RUN_PERMISSION], expectedAllowed: true },
      { role: 'technical_operator', perms: ['organizations.read', PROVISIONING_EXECUTE_PERMISSION, PROVISIONING_DRY_RUN_PERMISSION], expectedAllowed: true },
      { role: 'support_lead', perms: ['organizations.read', 'tenants.readiness.evaluate'], expectedAllowed: false },
      { role: 'billing_admin', perms: ['organizations.read', 'billing.subscriptions.manage'], expectedAllowed: false },
      { role: 'compliance_auditor', perms: ['organizations.read', 'audit.logs.read'], expectedAllowed: false },
      { role: 'readonly_auditor', perms: ['organizations.read', 'platform.overview.read'], expectedAllowed: false },
    ];

    for (const tc of roleCases) {
      test(`role snapshot "${tc.role}" -> allowed=${tc.expectedAllowed}`, () => {
        const res = resolveExecutePermissionState({
          isApiMode: true,
          authState: 'AUTHENTICATED',
          hasSession: true,
          permissionIds: tc.perms,
        });
        assert.equal(res.canExecute, tc.expectedAllowed);
      });
    }

    test('denies dry_run-only, deprecated simulate-only, missing snapshot, loading, expired, and mock mode', () => {
      assert.equal(
        resolveExecutePermissionState({
          isApiMode: true,
          authState: 'AUTHENTICATED',
          hasSession: true,
          permissionIds: ['organizations.read', 'tenants.provisioning.dry_run'],
        }).canExecute,
        false
      );
      assert.equal(
        resolveExecutePermissionState({
          isApiMode: true,
          authState: 'AUTHENTICATED',
          hasSession: true,
          permissionIds: ['organizations.read', 'tenants.provisioning.simulate'],
        }).canExecute,
        false
      );
      assert.equal(
        resolveExecutePermissionState({
          isApiMode: true,
          authState: 'AUTHENTICATED',
          hasSession: false,
          permissionIds: [PROVISIONING_EXECUTE_PERMISSION],
        }).status,
        'unavailable'
      );
      assert.equal(
        resolveExecutePermissionState({
          isApiMode: true,
          authState: 'AUTHENTICATED',
          hasSession: true,
          permissionIds: undefined,
        }).status,
        'unavailable'
      );
      assert.equal(
        resolveExecutePermissionState({
          isApiMode: true,
          authState: 'INITIALIZING',
          hasSession: false,
          permissionIds: undefined,
        }).status,
        'loading'
      );
      assert.equal(
        resolveExecutePermissionState({
          isApiMode: true,
          authState: 'SESSION_EXPIRED',
          hasSession: false,
          permissionIds: [PROVISIONING_EXECUTE_PERMISSION],
        }).status,
        'auth_expired'
      );
      assert.equal(
        resolveExecutePermissionState({
          isApiMode: false,
          authState: 'AUTHENTICATED',
          hasSession: true,
          permissionIds: [PROVISIONING_EXECUTE_PERMISSION],
        }).status,
        'api_mode_required'
      );
    });

    test('permission change after auth refresh immediately revokes or grants execution gate', () => {
      const before = resolveExecutePermissionState({
        isApiMode: true,
        authState: 'AUTHENTICATED',
        hasSession: true,
        permissionIds: [PROVISIONING_EXECUTE_PERMISSION],
      });
      assert.equal(before.canExecute, true);

      const afterRevoke = resolveExecutePermissionState({
        isApiMode: true,
        authState: 'AUTHENTICATED',
        hasSession: true,
        permissionIds: ['organizations.read'],
      });
      assert.equal(afterRevoke.canExecute, false);
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Idempotency & Uncertainty
  // ---------------------------------------------------------------------------
  describe('3. CSPRNG Key Generation, Attempt Tracker, Uncertainty & History Verification', () => {
    test('generates unique CSPRNG keys matching backend regex and fails closed without crypto', () => {
      const keyA = createProvisioningIdempotencyKey();
      const keyB = createProvisioningIdempotencyKey();
      assert.ok(IDEMPOTENCY_KEY_REGEX.test(keyA));
      assert.ok(IDEMPOTENCY_KEY_REGEX.test(keyB));
      assert.notEqual(keyA, keyB);
      assert.ok(keyA.startsWith('sa-prov-'));

      const origCrypto = globalThis.crypto;
      Object.defineProperty(globalThis, 'crypto', {
        value: undefined,
        configurable: true,
      });
      try {
        assert.throws(() => createProvisioningIdempotencyKey());
      } finally {
        Object.defineProperty(globalThis, 'crypto', {
          value: origCrypto,
          configurable: true,
        });
      }
    });

    test('retains same key on uncertain retry, blocks new attempts, blocks conflict, clears on org/user switch', () => {
      let seq = 0;
      const tracker = new ProvisioningExecutionAttemptTracker(() => {
        seq += 1;
        return `sa-prov-00000000-0000-7000-8000-00000000000${seq}`;
      });
      const baseline = {
        baselineLoaded: true,
        knownJobIds: [],
        latestJobId: null,
        latestJobAttemptCount: null,
        submittedAtMs: Date.parse(NOW_ISO),
      };

      const first = tracker.beginNewAttempt({
        userId: USER_ID_1,
        tenantId: ORG_ID_A,
        payload: {},
        historyBaseline: baseline,
      });
      assert.equal(first.ok, true);
      assert.equal(first.ok && first.reused, false);
      const key1 = first.ok ? first.idempotencyKey : '';

      // Timeout -> uncertain with safe same-key retry
      tracker.markUncertain({ canRetrySameKey: true });
      assert.equal(tracker.isExecutionBlocked(), true);
      const blockedNew = tracker.beginNewAttempt({
        userId: USER_ID_1,
        tenantId: ORG_ID_A,
        payload: {},
        historyBaseline: baseline,
      });
      assert.deepEqual(blockedNew, { ok: false, reason: 'uncertain' });

      const retry = tracker.acquireSameKeyForRetry({
        userId: USER_ID_1,
        tenantId: ORG_ID_A,
        payload: {},
      });
      assert.equal(retry.ok, true);
      assert.equal(retry.ok && retry.reused, true);
      assert.equal(retry.ok ? retry.idempotencyKey : '', key1);

      // Conflict -> blocks BOTH new attempts AND same-key retries
      tracker.markConflictBlocked();
      assert.equal(
        tracker.canSafelyRetrySameKey({ userId: USER_ID_1, tenantId: ORG_ID_A, payload: {} }),
        false
      );
      assert.deepEqual(
        tracker.acquireSameKeyForRetry({ userId: USER_ID_1, tenantId: ORG_ID_A, payload: {} }),
        { ok: false, reason: 'conflict_blocked' }
      );
      assert.deepEqual(
        tracker.beginNewAttempt({
          userId: USER_ID_1,
          tenantId: ORG_ID_A,
          payload: {},
          historyBaseline: baseline,
        }),
        { ok: false, reason: 'conflict_blocked' }
      );

      // Org change clears previous state and allocates a fresh key
      const otherOrg = tracker.beginNewAttempt({
        userId: USER_ID_1,
        tenantId: ORG_ID_B,
        payload: {},
        historyBaseline: baseline,
      });
      assert.equal(otherOrg.ok, true);
      assert.notEqual(otherOrg.ok ? otherOrg.idempotencyKey : '', key1);

      // User change clears previous state and allocates a fresh key
      const keyOrgB = otherOrg.ok ? otherOrg.idempotencyKey : '';
      const otherUser = tracker.beginNewAttempt({
        userId: USER_ID_2,
        tenantId: ORG_ID_B,
        payload: {},
        historyBaseline: baseline,
      });
      assert.equal(otherUser.ok, true);
      assert.notEqual(otherUser.ok ? otherUser.idempotencyKey : '', keyOrgB);
    });

    test('evaluates provisioning history verification honestly across completed, failed, in-progress, inconclusive, and cross-tenant rows', () => {
      const baseline = {
        baselineLoaded: true,
        knownJobIds: [JOB_ID_1],
        latestJobId: JOB_ID_1,
        latestJobAttemptCount: 1,
        submittedAtMs: Date.parse(NOW_ISO),
      };

      const makeHistory = (jobs: PlatformProvisioningHistoryDto['jobs']): PlatformProvisioningHistoryDto => ({
        jobs,
        stageLogs: [],
      });

      const completed = evaluateProvisioningHistoryVerification({
        history: makeHistory([
          {
            id: JOB_ID_2,
            tenantId: ORG_ID_A,
            status: 'COMPLETED',
            currentStage: 8,
            totalStages: 8,
            attemptCount: 1,
            requestedPlanId: 'plan_standard',
            completedAt: NOW_ISO,
            createdAt: NOW_ISO,
          },
        ]),
        snapshot: baseline,
        expectedTenantId: ORG_ID_A,
      });
      assert.equal(completed.status, 'verified_completed');
      assert.equal(completed.matchedJob?.id, JOB_ID_2);

      const failed = evaluateProvisioningHistoryVerification({
        history: makeHistory([
          {
            id: JOB_ID_2,
            tenantId: ORG_ID_A,
            status: 'FAILED',
            currentStage: 5,
            totalStages: 8,
            attemptCount: 1,
            lastErrorCode: 'PROVISIONING_INTERNAL_ERROR',
            lastErrorMessage: 'Provisioning failed internally. SELECT * FROM secret',
            createdAt: NOW_ISO,
          },
        ]),
        snapshot: baseline,
        expectedTenantId: ORG_ID_A,
      });
      assert.equal(failed.status, 'verified_failed');
      assert.ok(!failed.matchedJob?.lastErrorMessage?.includes('SELECT'));

      const inProgress = evaluateProvisioningHistoryVerification({
        history: makeHistory([
          {
            id: JOB_ID_2,
            tenantId: ORG_ID_A,
            status: 'IN_PROGRESS',
            currentStage: 3,
            totalStages: 8,
            attemptCount: 1,
            createdAt: NOW_ISO,
          },
        ]),
        snapshot: baseline,
        expectedTenantId: ORG_ID_A,
      });
      assert.equal(inProgress.status, 'still_in_progress');

      // Cross-tenant completed job MUST be ignored -> inconclusive
      const crossTenant = evaluateProvisioningHistoryVerification({
        history: makeHistory([
          {
            id: JOB_ID_2,
            tenantId: ORG_ID_B,
            status: 'COMPLETED',
            currentStage: 8,
            totalStages: 8,
            attemptCount: 1,
            completedAt: NOW_ISO,
            createdAt: NOW_ISO,
          },
        ]),
        snapshot: baseline,
        expectedTenantId: ORG_ID_A,
      });
      assert.equal(crossTenant.status, 'inconclusive');
    });
  });

  // ---------------------------------------------------------------------------
  // 4. UI Workflow Rendering & Source Isolation Guarantees
  // ---------------------------------------------------------------------------
  describe('4. UI Rendering, Confirmation Disclosures & Isolation Checks', () => {
    test('enforces readiness gate: preview_required and preview_blocked prevent execution', () => {
      const granted = resolveExecutePermissionState({
        isApiMode: true,
        authState: 'AUTHENTICATED',
        hasSession: true,
        permissionIds: [PROVISIONING_EXECUTE_PERMISSION],
      });

      assert.equal(
        evaluateExecuteReadinessGate({
          isApiMode: true,
          isValidId: true,
          permission: granted,
          backendDenied: false,
          isExecuting: false,
          hasUnresolvedOutcome: false,
          isConflictBlocked: false,
          previewResult: null,
        }).reasonCode,
        'preview_required'
      );

      assert.equal(
        evaluateExecuteReadinessGate({
          isApiMode: true,
          isValidId: true,
          permission: granted,
          backendDenied: false,
          isExecuting: false,
          hasUnresolvedOutcome: false,
          isConflictBlocked: false,
          previewResult: makeDryRunViewModel('blocked'),
        }).reasonCode,
        'preview_blocked'
      );

      assert.equal(
        evaluateExecuteReadinessGate({
          isApiMode: true,
          isValidId: true,
          permission: granted,
          backendDenied: false,
          isExecuting: false,
          hasUnresolvedOutcome: false,
          isConflictBlocked: false,
          previewResult: makeDryRunViewModel('warnings'),
        }).allowed,
        true
      );
    });

    test('renders unauthorized panel without Execute Provisioning button', () => {
      const html = renderToStaticMarkup(
        React.createElement(ProvisioningExecutionPanelView, {
          organizationId: ORG_ID_A,
          organizationName: 'Crestview Academy',
          persistedPlanId: 'plan_standard',
          persistedPlanName: 'Standard Plan',
          previewResult: makeDryRunViewModel('clear'),
          state: makeHookState({
            permission: {
              status: 'denied',
              canExecute: false,
              title: 'Execution Not Authorized',
              message: 'Missing tenants.provisioning.execute',
            },
            gate: {
              allowed: false,
              reasonCode: 'permission_blocked',
              message: 'Missing tenants.provisioning.execute',
            },
          }),
        })
      );
      assert.ok(html.includes('Execution Not Authorized'));
      assert.ok(!html.includes('>Execute Provisioning</button>'));
    });

    test('renders blocked preview prerequisite with blockers and disabled Execute button', () => {
      const blockedPreview = makeDryRunViewModel('blocked');
      const html = renderToStaticMarkup(
        React.createElement(ProvisioningExecutionPanelView, {
          organizationId: ORG_ID_A,
          organizationName: 'Crestview Academy',
          persistedPlanId: 'plan_standard',
          persistedPlanName: 'Standard Plan',
          previewResult: blockedPreview,
          state: makeHookState({
            gate: {
              allowed: false,
              reasonCode: 'preview_blocked',
              message: 'The readiness preview reports blocking issues (canProceed is false).',
            },
          }),
        })
      );
      assert.ok(html.includes('INVALID_PLAN'));
      assert.ok(html.includes('disabled=""'));
    });

    test('renders confirmation dialog with all required disclosures and explicit real-execution wording', () => {
      const html = renderToStaticMarkup(
        React.createElement(ProvisioningExecutionConfirmDialogContent, {
          titleId: 't1',
          descId: 'd1',
          organizationId: ORG_ID_A,
          organizationName: 'Crestview Academy',
          persistedPlanLabel: 'Standard Plan (plan_standard)',
          previewResult: makeDryRunViewModel('warnings'),
          isExecuting: false,
          onCancel: () => {},
          onConfirm: () => {},
        })
      );
      assert.ok(html.includes('Confirm Real Tenant Provisioning'));
      assert.ok(html.includes('Crestview Academy'));
      assert.ok(html.includes(ORG_ID_A));
      assert.ok(html.includes('Standard Plan (plan_standard)'));
      assert.ok(html.includes('PROCEED_WITH_WARNINGS'));
      assert.ok(html.includes('PENDING_COMMERCIAL_SETUP'));
      assert.ok(html.includes('persistent provisioning records'));
      assert.ok(html.includes('owner invitations'));
      assert.ok(html.includes('separate workflows'));
      assert.ok(html.includes('Confirm &amp; Execute Provisioning'));
      assert.ok(!html.includes('>Preview<'));
      assert.ok(!html.includes('>Test<'));
      assert.ok(!html.includes('>Simulate<'));
    });

    test('renders execution result honestly without falsely marking organization active', () => {
      const result = mapProvisioningExecutionDto(makeExecutionData(), {
        httpStatus: 201,
        headerReplayed: false,
      });
      const html = renderToStaticMarkup(
        React.createElement(ProvisioningExecutionPanelView, {
          organizationId: ORG_ID_A,
          organizationName: 'Crestview Academy',
          persistedPlanId: 'plan_standard',
          persistedPlanName: 'Standard Plan',
          previewResult: makeDryRunViewModel('warnings'),
          state: makeHookState({
            phase: 'succeeded',
            result,
            canResetAfterVerification: true,
            isPreviewStaleAfterExecution: true,
          }),
        })
      );
      assert.ok(html.includes(JOB_ID_1));
      assert.ok(html.includes('PENDING_COMMERCIAL_SETUP'));
      assert.ok(html.includes('ACTIVE'));
      assert.ok(html.includes('commercialSubscriptionCreated'));
      assert.ok(html.includes('hasCommercialSubscription'));
      assert.ok(html.includes('Owner invitation has not been accepted yet'));
      assert.ok(html.includes('Auto-Activate: false'));
      assert.ok(html.includes('does <strong>not</strong> automatically activate'));
      assert.ok(!html.includes(SAMPLE_KEY_1));
    });

    test('renders uncertain timeout and conflict-blocked panels with Verify Provisioning History controls', () => {
      const timeoutErr = classifyProvisioningExecutionError(
        new PlatformApiError('Timed out', 408, 'REQUEST_TIMEOUT'),
        { activeIdempotencyKey: SAMPLE_KEY_1 }
      );
      const uncertainHtml = renderToStaticMarkup(
        React.createElement(ProvisioningExecutionPanelView, {
          organizationId: ORG_ID_A,
          organizationName: 'Crestview Academy',
          persistedPlanId: 'plan_standard',
          persistedPlanName: 'Standard Plan',
          previewResult: makeDryRunViewModel('clear'),
          state: makeHookState({
            phase: 'uncertain',
            error: timeoutErr,
            canRetrySameKey: true,
            gate: { allowed: false, reasonCode: 'unresolved_outcome', message: 'Unresolved' },
          }),
        })
      );
      assert.ok(uncertainHtml.includes('Unknown — Verification Required'));
      assert.ok(uncertainHtml.includes('Verify Provisioning History'));
      assert.ok(uncertainHtml.includes('Retry Same Attempt (Same Key)'));
      assert.ok(!uncertainHtml.includes(SAMPLE_KEY_1));

      const conflictErr = classifyProvisioningExecutionError(
        new PlatformApiError('Conflict', 409, 'IDEMPOTENCY_KEY_CONFLICT'),
        { activeIdempotencyKey: SAMPLE_KEY_1 }
      );
      const conflictHtml = renderToStaticMarkup(
        React.createElement(ProvisioningExecutionPanelView, {
          organizationId: ORG_ID_A,
          organizationName: 'Crestview Academy',
          persistedPlanId: 'plan_standard',
          persistedPlanName: 'Standard Plan',
          previewResult: makeDryRunViewModel('clear'),
          state: makeHookState({
            phase: 'conflict_blocked',
            error: conflictErr,
            canRetrySameKey: false,
            gate: { allowed: false, reasonCode: 'conflict_blocked', message: 'Conflict' },
          }),
        })
      );
      assert.ok(conflictHtml.includes('Idempotency Key Conflict'));
      assert.ok(conflictHtml.includes('Verify Provisioning History'));
      assert.ok(!conflictHtml.includes('Retry Same Attempt (Same Key)'));
    });

    test('static isolation invariants: zero browser storage, zero console logging, zero legacy endpoint, zero auto-execution', () => {
      const root = process.cwd();
      const files = [
        'lib/organizations/provisioningExecutionIdempotency.ts',
        'lib/organizations/provisioningExecutionMapper.ts',
        'hooks/useProvisioningExecution.ts',
        'components/organizations/ProvisioningExecutionPanel.tsx',
      ];
      for (const rel of files) {
        const src = fs
          .readFileSync(path.join(root, rel), 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\/\/.*$/gm, '');
        assert.ok(!/\blocalStorage\b/.test(src), `${rel} must not use localStorage`);
        assert.ok(!/\bsessionStorage\b/.test(src), `${rel} must not use sessionStorage`);
        assert.ok(!/\bindexedDB\b/i.test(src), `${rel} must not use IndexedDB`);
        assert.ok(!/\bconsole\.(log|warn|error|info|debug)\b/.test(src), `${rel} must not log to console`);
        assert.ok(!/rbac\/tenants\/.*\/provision/.test(src), `${rel} must not reference legacy endpoint`);
        assert.ok(!/failAtStageForTest/.test(src), `${rel} must not reference test fault field`);
        assert.ok(!/Math\.random/.test(src), `${rel} must not use Math.random`);
      }

      const hookSrc = fs.readFileSync(path.join(root, 'hooks/useProvisioningExecution.ts'), 'utf8');
      assert.ok(!/useEffect\([^)]*executeTenantProvisioning/.test(hookSrc));
      assert.ok(!/previewTenantProvisioningDryRun/.test(hookSrc));
      assert.ok(hookSrc.includes('inFlightRef.current'));
    });
  });
});
