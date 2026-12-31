import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { platformApiClient } from '@/lib/api/platformApiClient';
import {
  PlatformApiError,
  getPlatformDataSourceMode,
  setPlatformDataSourceOverride,
  withPlatformDataSourceMode,
} from '@/lib/api/dataSource';
import { platformService } from '@/lib/api/platformService';
import {
  PROVISIONING_DRY_RUN_PERMISSION,
  PROVISIONING_DRY_RUN_STAGE_KEYS,
  provisioningDryRunRequestSchema,
  provisioningDryRunResponseSchema,
  validateProvisioningDryRunResponse,
  type ProvisioningDryRunResponseDto,
  type ProvisioningDryRunStageKey,
  type ProvisioningDryRunStageStatus,
} from '@/lib/api/contracts';
import {
  DRY_RUN_SAFETY_NOTICE_PRIMARY,
  DRY_RUN_SAFETY_NOTICE_SECONDARY,
  classifyProvisioningDryRunError,
  formatSafeMaskedEmail,
  mapProvisioningDryRunDto,
  resolveDryRunPermissionState,
  sanitizeDryRunText,
} from '@/lib/organizations/provisioningDryRunMapper';
import {
  ProvisioningDryRunPanelView,
} from '@/components/organizations/ProvisioningDryRunPanel';
import type { UseProvisioningDryRunResult } from '@/hooks/useProvisioningDryRun';
import { INITIAL_PLATFORM_ROLES } from '@/lib/iam/fixtures';
import { hasPlatformPermission } from '@/lib/iam/rbac';

const ORG_ID_A = '01950000-0000-7000-8000-000000000101';
const ORG_ID_B = '01950000-0000-7000-8000-000000000202';
const SIM_ID = '01950000-0000-7000-8000-000000000901';

const STAGE_DISPLAY_NAMES: Record<ProvisioningDryRunStageKey, string> = {
  ORG_RECORD: 'Organization & Tenant Registry',
  ONBOARDING_STATE: 'Onboarding State Machine',
  CAMPUSES_AND_SETTINGS: 'Primary Campus & Localization',
  SUBSCRIPTION_AND_ENTITLEMENTS: 'SaaS Subscription & Entitlements',
  RBAC_ROLES_AND_POLICIES: 'Tenant RBAC Roles & Policies',
  NUMBERING_AND_BASELINE: 'Numbering & Reference Baseline',
  OWNER_INVITATION: 'Proprietor Invitation Dispatch',
  READINESS_VERIFICATION: 'Readiness & Activation Check',
};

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

function makeStage(
  stageNumber: number,
  stageKey: ProvisioningDryRunStageKey,
  evaluationStatus: ProvisioningDryRunStageStatus,
  overrides: Record<string, unknown> = {}
) {
  return {
    stageNumber,
    stageKey,
    displayName: STAGE_DISPLAY_NAMES[stageKey],
    evaluationStatus,
    summary: `Stage ${stageNumber} summary for ${stageKey}.`,
    existingState: {},
    predictedOutcome: `Dry-run performs no mutations for ${stageKey}.`,
    blockers: [],
    warnings: [],
    recommendedActions: [],
    ...overrides,
  };
}

function makeDryRunData(
  scenario: 'clear' | 'warnings' | 'blocked' = 'warnings',
  tenantId = ORG_ID_A
): ProvisioningDryRunResponseDto {
  const s1 = makeStage(1, 'ORG_RECORD', 'READY', {
    existingState: {
      lifecycleStatus: 'ONBOARDING_IN_PROGRESS',
      institutionType: 'COMBINED',
      hasProfileRecord: true,
      hasDefaultSettingsRecord: true,
      activeEducationalLevelCount: 2,
      hasContactEmail: true,
      registrationReviewStatus: 'APPROVED',
      latestProvisioningJobStatus: null,
      country: 'NG',
      currency: 'NGN',
      timezone: 'Africa/Lagos',
    },
  });
  const s2 = makeStage(2, 'ONBOARDING_STATE', 'READY', {
    existingState: {
      onboardingStateExists: true,
      currentStepKey: 'review_readiness',
      storedCompletionPercent: 100,
      computedCompletionPercent: 100,
      storedIsReadyForActivation: true,
      computedIsReadyForActivation: true,
    },
  });
  const s3 = makeStage(3, 'CAMPUSES_AND_SETTINGS', 'READY', {
    existingState: {
      totalCampusCount: 1,
      activeCampusCount: 1,
      hasMainCampus: true,
      mainCampusCode: 'MAIN',
      mainCampusStatus: 'ACTIVE',
      organizationMaxCampuses: 5,
      effectivePlanMaxCampuses: 5,
      localizationConfigured: true,
      wouldCreateFallbackMainCampus: false,
    },
  });
  const s4 = makeStage(
    4,
    'SUBSCRIPTION_AND_ENTITLEMENTS',
    scenario === 'clear'
      ? 'READY'
      : scenario === 'warnings'
        ? 'READY_WITH_WARNINGS'
        : 'BLOCKED',
    {
      existingState: {
        canonicalPlanId: 'plan_standard',
        planStatus: 'ACTIVE',
        subscriptionSetupStatus:
          scenario === 'clear'
            ? 'COMMERCIAL_CONFIGURED'
            : scenario === 'warnings'
              ? 'PENDING_COMMERCIAL_SETUP'
              : 'INVALID_PLAN',
        baselineSubscriptionExists: scenario !== 'blocked',
        baselineSubscriptionStatus: scenario !== 'blocked' ? 'ACTIVE' : null,
        commercialProfileExists: scenario === 'clear',
        isDeprecatedAlias: false,
        activeAddonCount: 0,
        mappedPlanFeatureCount: 12,
        expectedCanonicalFeatureCount: 12,
        activeEntitlementOverrideCount: 0,
        billingEmail: 'secret-billing@crestview.edu.ng', // must NEVER surface!
      },
      blockers:
        scenario === 'blocked'
          ? [
              {
                code: 'PLAN_INACTIVE',
                stageKey: 'SUBSCRIPTION_AND_ENTITLEMENTS',
                message: 'Assigned plan is not ACTIVE.',
              },
            ]
          : [],
      warnings:
        scenario === 'warnings'
          ? [
              {
                code: 'PENDING_COMMERCIAL_SETUP',
                stageKey: 'SUBSCRIPTION_AND_ENTITLEMENTS',
                message: 'No commercial subscription profile exists yet.',
              },
            ]
          : [],
      recommendedActions:
        scenario === 'warnings'
          ? [
              {
                code: 'COMPLETE_COMMERCIAL_SETUP_SEPARATELY',
                stageKey: 'SUBSCRIPTION_AND_ENTITLEMENTS',
                action: 'Complete commercial billing setup in a separately approved workflow.',
                priority: 'RECOMMENDED',
              },
            ]
          : scenario === 'blocked'
            ? [
                {
                  code: 'SELECT_ACTIVE_PLAN',
                  stageKey: 'SUBSCRIPTION_AND_ENTITLEMENTS',
                  action: 'Select an ACTIVE canonical plan before provisioning.',
                  priority: 'REQUIRED',
                },
              ]
            : [],
    }
  );
  const s5 = makeStage(5, 'RBAC_ROLES_AND_POLICIES', 'READY', {
    existingState: {
      authzStateExists: true,
      authzEpoch: 1,
      existingRoleCount: 12,
      activeRoleCount: 12,
      expectedCanonicalRoleCount: 12,
      presentCanonicalRoleCount: 12,
      permissionDriftRoleCount: 0,
    },
  });
  const s6 = makeStage(6, 'NUMBERING_AND_BASELINE', 'READY', {
    existingState: {
      studentConfigTenantDefaultExists: true,
      studentSequenceCount: 0,
      staffConfigTenantDefaultExists: true,
      staffSequenceCount: 0,
      financeSequenceCount: 0,
      documentSequenceCount: 0,
    },
  });
  const s7 = makeStage(
    7,
    'OWNER_INVITATION',
    scenario === 'warnings' ? 'READY_WITH_WARNINGS' : 'READY',
    {
      existingState: {
        hasActiveOwner: true,
        hasActivePrimaryAdmin: false,
        ownerHasActiveMembership: true,
        ownerHasActiveRbacRole: true,
        invitationsTotalCount: 1,
        invitationsPendingValidCount: scenario === 'warnings' ? 1 : 0,
        invitationsAcceptedCount: scenario === 'warnings' ? 0 : 1,
        invitationsRevokedCount: 0,
        invitationsExpiredCount: 0,
        tokenHash: 'sha256-super-secret-token-hash', // must NEVER surface!
        latestInvitation: {
          effectiveStatus: scenario === 'warnings' ? 'PENDING' : 'ACCEPTED',
          emailDispatchStatus: 'SENT',
          dispatchAttemptCount: 1,
          dispatchLastErrorCode: null,
          expiresAt: '2026-12-30T10:00:00.000Z',
          resendCount: 0,
          maskedEmail: 'ow***@crestview.edu.ng',
        },
        emailProvider: {
          providerMode: 'dev',
          providerConfigured: true,
          deliveryGuaranteed: false,
        },
      },
      warnings:
        scenario === 'warnings'
          ? [
              {
                code: 'OWNER_INVITATION_PENDING_ACCEPTANCE',
                stageKey: 'OWNER_INVITATION',
                message: '1 owner invitation is pending acceptance for ow***@crestview.edu.ng.',
              },
            ]
          : [],
    }
  );
  const s8 = makeStage(
    8,
    'READINESS_VERIFICATION',
    scenario === 'clear'
      ? 'READY'
      : scenario === 'warnings'
        ? 'READY_WITH_WARNINGS'
        : 'BLOCKED',
    {
      existingState: {
        usesReadOnlySnapshot: true,
        calledLegacyReadinessEndpoint: false,
        canAutoActivate: false,
        organizationComplete: true,
        campusReady: true,
        onboardingReady: true,
        subscriptionSetupStatus:
          scenario === 'clear'
            ? 'COMMERCIAL_CONFIGURED'
            : scenario === 'warnings'
              ? 'PENDING_COMMERCIAL_SETUP'
              : 'INVALID_PLAN',
        rbacReady: true,
        numberingReady: true,
        ownerReady: true,
      },
      blockers:
        scenario === 'blocked'
          ? [
              {
                code: 'PREREQUISITE_BLOCKERS_PRESENT',
                stageKey: 'READINESS_VERIFICATION',
                message: '1 blocking condition detected across SUBSCRIPTION_AND_ENTITLEMENTS.',
              },
            ]
          : [],
      warnings:
        scenario === 'warnings'
          ? [
              {
                code: 'COMMERCIAL_SETUP_PENDING',
                stageKey: 'READINESS_VERIFICATION',
                message: 'Subscription setup status remains PENDING_COMMERCIAL_SETUP.',
              },
            ]
          : [],
      recommendedActions:
        scenario === 'blocked'
          ? [
              {
                code: 'RESOLVE_BLOCKING_PREREQUISITES',
                stageKey: 'READINESS_VERIFICATION',
                action: 'Resolve all blocking findings in SUBSCRIPTION_AND_ENTITLEMENTS.',
                priority: 'REQUIRED',
              },
            ]
          : [],
    }
  );

  const stages = [s1, s2, s3, s4, s5, s6, s7, s8];
  const blockers = stages.flatMap((s) => s.blockers);
  const warnings = stages.flatMap((s) => s.warnings);
  const recommendedActions = stages.flatMap((s) => s.recommendedActions);

  return {
    simulationId: SIM_ID,
    tenantId,
    organizationName: 'Crestview Academy',
    evaluatedAt: '2026-12-26T15:00:00.000Z',
    simulationStatus:
      blockers.length > 0
        ? 'BLOCKED'
        : warnings.length > 0
          ? 'PROCEED_WITH_WARNINGS'
          : 'CLEAR_TO_PROCEED',
    overallReadiness: {
      scorePercent: scenario === 'blocked' ? 60 : scenario === 'warnings' ? 88 : 100,
      isReadyForActivation: scenario === 'clear',
      missingRequiredItems:
        scenario === 'blocked' ? ['Active canonical subscription plan is required'] : [],
      subscriptionSetupStatus:
        scenario === 'clear'
          ? 'COMMERCIAL_CONFIGURED'
          : scenario === 'warnings'
            ? 'PENDING_COMMERCIAL_SETUP'
            : 'INVALID_PLAN',
      stageSummary: {
        readyCount: stages.filter((s) => s.evaluationStatus === 'READY').length,
        readyWithWarningsCount: stages.filter(
          (s) => s.evaluationStatus === 'READY_WITH_WARNINGS'
        ).length,
        blockedCount: stages.filter((s) => s.evaluationStatus === 'BLOCKED').length,
        notApplicableCount: stages.filter(
          (s) => s.evaluationStatus === 'NOT_APPLICABLE'
        ).length,
      },
    },
    canProceed: blockers.length === 0,
    blockers,
    warnings,
    recommendedActions,
    stages,
    assumptions: [
      'All evaluations ran inside a single PostgreSQL READ ONLY transaction under platform RLS scope.',
      'simulationId is generated strictly for this response and is never persisted.',
    ],
    sideEffects: false,
  } as ProvisioningDryRunResponseDto;
}

function makeEnvelope(data: unknown, overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    data,
    requestId: 'req-87i-001',
    timestamp: '2026-12-26T15:00:00.123Z',
    ...overrides,
  };
}

function makeHookState(
  overrides: Partial<UseProvisioningDryRunResult> = {}
): UseProvisioningDryRunResult {
  return {
    isApiMode: true,
    organizationId: ORG_ID_A,
    isValidId: true,
    permission: {
      status: 'granted',
      canExecute: true,
      title: null,
      message: null,
    },
    isLoading: false,
    result: null,
    isPreviousResult: false,
    error: null,
    backendDenied: false,
    canRunPreview: true,
    runPreview: () => {},
    ...overrides,
  };
}

describe('Phase 87I — Super Admin Provisioning Dry-Run Dashboard Integration', () => {
  const originalFetch = globalThis.fetch;
  const originalNodeEnv = process.env.NODE_ENV;
  let fetchCalls: Array<{ url: string; init?: RequestInit }> = [];

  beforeEach(() => {
    fetchCalls = [];
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
    setPlatformDataSourceOverride(null);
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
  });

  // -------------------------------------------------------------------------
  // API & Schema Validation (Tests 1–10)
  // -------------------------------------------------------------------------

  test('1, 2 & 3. Sends POST to exact dry-run endpoint with empty body, cookies, no tenant headers, and no Idempotency-Key', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(makeEnvelope(makeDryRunData('warnings', ORG_ID_A)));
      }) as typeof fetch;

      // Attempt to sneak unsupported options via cast — runtime must still omit Idempotency-Key and retries.
      const res = await platformService.previewTenantProvisioningDryRun(
        `  ${ORG_ID_A.toUpperCase()}  `,
        {
          idempotencyKey: 'sa-must-never-send-0001',
          retries: 3,
          retryOnAuthRefresh: true,
        } as unknown as Parameters<typeof platformService.previewTenantProvisioningDryRun>[1]
      );

      assert.equal(res.success, true);
      assert.equal(res.data.tenantId, ORG_ID_A);
      assert.equal(fetchCalls.length, 1);

      const call = fetchCalls[0];
      assert.ok(call.url.endsWith(`/tenants/${ORG_ID_A}/provisioning/dry-run`));
      assert.equal(call.url.includes('/readiness'), false);
      assert.equal(call.init?.method, 'POST');
      assert.equal(call.init?.credentials, 'include');
      assert.equal(call.init?.body, '{}');

      const headers = new Headers(call.init?.headers);
      assert.equal(headers.get('idempotency-key'), null);
      assert.equal(headers.get('x-tenant-id'), null);
      assert.equal(headers.get('x-organization-id'), null);

      // Client request schema strictly forbids planIdOverride & legacy mutating fields.
      assert.equal(provisioningDryRunRequestSchema.safeParse({}).success, true);
      for (const badBody of [
        { planIdOverride: 'plan_pro' },
        { planId: 'plan_starter' },
        { failAtStageForTest: 4 },
        { idempotencyKey: 'abc-123456' },
        { ownerInvitationEmail: 'x@y.com' },
      ]) {
        assert.equal(provisioningDryRunRequestSchema.safeParse(badBody).success, false);
      }

      // Non-UUID tenantId fails locally before fetch.
      await assert.rejects(
        () => platformService.previewTenantProvisioningDryRun('not-a-uuid'),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 422 &&
          err.code === 'VALIDATION_ERROR'
      );
      assert.equal(fetchCalls.length, 1);
    });
  });

  test('4. Never automatically retries POST on transient 503, network error, timeout, or 401 refresh', async () => {
    await withPlatformDataSourceMode('api', async () => {
      // Case A: 503 transient error
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(
          {
            success: false,
            statusCode: 503,
            error: 'Service Unavailable',
            code: 'SERVICE_UNAVAILABLE',
            message: 'Down',
            timestamp: '2026-12-26T15:00:00.000Z',
          },
          503
        );
      }) as typeof fetch;

      await assert.rejects(() => platformService.previewTenantProvisioningDryRun(ORG_ID_A));
      assert.equal(fetchCalls.length, 1);

      // Case B: 401 where session refresh succeeds -> still NO automatic POST replay
      fetchCalls = [];
      let refreshCount = 0;
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          return { ok: true };
        },
      });
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(
          {
            success: false,
            statusCode: 401,
            error: 'Unauthorized',
            code: 'ACCESS_TOKEN_EXPIRED',
            message: 'Expired',
            timestamp: '2026-12-26T15:00:00.000Z',
          },
          401
        );
      }) as typeof fetch;

      await assert.rejects(
        () => platformService.previewTenantProvisioningDryRun(ORG_ID_A),
        (err: unknown) => {
          assert.ok(err instanceof PlatformApiError);
          assert.equal(err.statusCode, 401);
          assert.equal(err.retrySkipped, true);
          const classified = classifyProvisioningDryRunError(err, 'AUTHENTICATED');
          assert.equal(classified.kind, 'session_refreshed_retry');
          assert.equal(classified.canManuallyRetry, true);
          return true;
        }
      );
      assert.equal(refreshCount, 1);
      assert.equal(fetchCalls.length, 1);
    });
  });

  test('5 & 6. Parses valid responses for all scenarios and enforces exactly eight ordered stages', () => {
    for (const scenario of ['clear', 'warnings', 'blocked'] as const) {
      const env = makeEnvelope(makeDryRunData(scenario, ORG_ID_A));
      const validated = validateProvisioningDryRunResponse(env, ORG_ID_A);
      assert.equal(validated.data.stages.length, 8);
      assert.deepEqual(
        validated.data.stages.map((s) => s.stageKey),
        [...PROVISIONING_DRY_RUN_STAGE_KEYS]
      );
      assert.deepEqual(
        validated.data.stages.map((s) => s.stageNumber),
        [1, 2, 3, 4, 5, 6, 7, 8]
      );
      assert.equal(validated.data.sideEffects, false);
    }

    // Wrong count (7 stages and 9 stages) rejected
    const base = makeDryRunData('clear');
    assert.equal(
      provisioningDryRunResponseSchema.safeParse({
        ...base,
        stages: base.stages.slice(0, 7),
      }).success,
      false
    );
    assert.equal(
      provisioningDryRunResponseSchema.safeParse({
        ...base,
        stages: [...base.stages, makeStage(8, 'READINESS_VERIFICATION', 'READY')],
      }).success,
      false
    );

    // Swapped stage order rejected
    const swapped = [...base.stages];
    [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
    assert.equal(
      provisioningDryRunResponseSchema.safeParse({ ...base, stages: swapped }).success,
      false
    );

    // Mismatched stageNumber rejected
    const badNum = [...base.stages];
    badNum[2] = { ...badNum[2], stageNumber: 4 };
    assert.equal(
      provisioningDryRunResponseSchema.safeParse({ ...base, stages: badNum }).success,
      false
    );

    // Unknown stageKey rejected
    const unknownKey = [...base.stages];
    unknownKey[5] = {
      ...unknownKey[5],
      stageKey: 'UNKNOWN_STAGE' as ProvisioningDryRunStageKey,
    };
    assert.equal(
      provisioningDryRunResponseSchema.safeParse({ ...base, stages: unknownKey }).success,
      false
    );

    // Misplaced finding stageKey inside wrong stage rejected
    const misplacedFinding = [...base.stages];
    misplacedFinding[0] = {
      ...misplacedFinding[0],
      warnings: [
        {
          code: 'WRONG_STAGE',
          stageKey: 'OWNER_INVITATION',
          message: 'Placed in wrong stage.',
        },
      ],
    };
    assert.equal(
      provisioningDryRunResponseSchema.safeParse({
        ...base,
        stages: misplacedFinding,
        warnings: misplacedFinding[0].warnings,
        simulationStatus: 'PROCEED_WITH_WARNINGS',
      }).success,
      false
    );
  });

  test('7, 8, 9 & 10. Rejects invalid sideEffects, mismatched tenantId, invalid statuses, inconsistent summaries, and malformed envelopes', async () => {
    const base = makeDryRunData('warnings', ORG_ID_A);

    // Invalid sideEffects
    for (const badSideEffects of [true, 'false', null, undefined, 0]) {
      assert.throws(() =>
        validateProvisioningDryRunResponse(
          makeEnvelope({ ...base, sideEffects: badSideEffects }),
          ORG_ID_A
        )
      );
    }

    // Mismatched tenantId rejected with 502 INVALID_RESPONSE
    assert.throws(
      () =>
        validateProvisioningDryRunResponse(
          makeEnvelope(makeDryRunData('clear', ORG_ID_B)),
          ORG_ID_A
        ),
      (err: unknown) =>
        err instanceof PlatformApiError &&
        err.statusCode === 502 &&
        err.code === 'INVALID_RESPONSE'
    );

    // Invalid statuses & inconsistencies
    const invalidVariants = [
      { ...base, simulationStatus: 'READY' },
      { ...base, simulationStatus: 'CLEAR_TO_PROCEED' }, // warnings present!
      { ...base, canProceed: false }, // blockers empty!
      {
        ...base,
        overallReadiness: {
          ...base.overallReadiness,
          subscriptionSetupStatus: 'PAID',
        },
      },
      {
        ...base,
        overallReadiness: {
          ...base.overallReadiness,
          stageSummary: {
            readyCount: 8,
            readyWithWarningsCount: 0,
            blockedCount: 0,
            notApplicableCount: 0,
          },
        },
      },
      {
        ...base,
        stages: base.stages.map((s, i) =>
          i === 0 ? { ...s, evaluationStatus: 'COMPLETE' } : s
        ),
      },
      { ...base, unexpectedField: 'must-fail-strict' },
    ];
    for (const badData of invalidVariants) {
      assert.equal(provisioningDryRunResponseSchema.safeParse(badData).success, false);
    }

    // Malformed envelopes
    const badEnvelopes = [
      { success: false, data: base, requestId: 'r1', timestamp: '2026-12-26T15:00:00.000Z' },
      { success: true, data: base, timestamp: '2026-12-26T15:00:00.000Z' }, // missing requestId
      { success: true, data: base, requestId: 'r1' }, // missing timestamp
      { success: true, data: base, requestId: 'r1', timestamp: 'not-a-date', extra: true },
      { data: base },
      null,
    ];
    for (const badEnv of badEnvelopes) {
      assert.throws(
        () => validateProvisioningDryRunResponse(badEnv, ORG_ID_A),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 502 &&
          err.code === 'INVALID_RESPONSE'
      );
    }

    // Non-JSON 200 response from fetch also rejects with 502 INVALID_RESPONSE
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async () =>
        new Response('<html>bad</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })) as typeof fetch;

      await assert.rejects(
        () => platformService.previewTenantProvisioningDryRun(ORG_ID_A),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 502 &&
          err.code === 'INVALID_RESPONSE'
      );
    });
  });

  // -------------------------------------------------------------------------
  // Permission & Authentication (Tests 11–15)
  // -------------------------------------------------------------------------

  test('11, 12 & 13. Enforces tenants.provisioning.dry_run strictly; legacy simulate and role names alone are insufficient', () => {
    // Authorized roles in canonical backend registry
    for (const roleId of [
      'platform_owner',
      'super_admin',
      'operations_manager',
      'platform_operator',
      'technical_operator',
    ]) {
      const role = INITIAL_PLATFORM_ROLES.find((r) => r.id === roleId);
      assert.ok(role);
      assert.equal(hasPlatformPermission(role.permissions, PROVISIONING_DRY_RUN_PERMISSION), true);
      const perm = resolveDryRunPermissionState({
        isApiMode: true,
        authState: 'AUTHENTICATED',
        hasSession: true,
        permissionIds: role.permissions,
      });
      assert.equal(perm.status, 'granted');
      assert.equal(perm.canExecute, true);
    }

    // Unauthorized roles in canonical backend registry
    for (const roleId of [
      'support_lead',
      'billing_admin',
      'compliance_auditor',
      'readonly_auditor',
    ]) {
      const role = INITIAL_PLATFORM_ROLES.find((r) => r.id === roleId);
      assert.ok(role);
      assert.equal(hasPlatformPermission(role.permissions, PROVISIONING_DRY_RUN_PERMISSION), false);
      const perm = resolveDryRunPermissionState({
        isApiMode: true,
        authState: 'AUTHENTICATED',
        hasSession: true,
        permissionIds: role.permissions,
      });
      assert.equal(perm.status, 'denied');
      assert.equal(perm.canExecute, false);
    }

    // Legacy tenants.provisioning.simulate ALONE must NEVER grant dry-run access
    const legacyOnly = resolveDryRunPermissionState({
      isApiMode: true,
      authState: 'AUTHENTICATED',
      hasSession: true,
      permissionIds: ['organizations.read', 'tenants.provisioning.simulate'],
    });
    assert.equal(legacyOnly.status, 'denied');
    assert.equal(legacyOnly.canExecute, false);

    // Distinct loading / unavailable / auth_expired / api_mode_required states
    assert.equal(
      resolveDryRunPermissionState({
        isApiMode: true,
        authState: 'INITIALIZING',
        hasSession: false,
        permissionIds: null,
      }).status,
      'loading'
    );
    assert.equal(
      resolveDryRunPermissionState({
        isApiMode: true,
        authState: 'SESSION_EXPIRED',
        hasSession: false,
        permissionIds: null,
      }).status,
      'auth_expired'
    );
    assert.equal(
      resolveDryRunPermissionState({
        isApiMode: true,
        authState: 'AUTHENTICATED',
        hasSession: false,
        permissionIds: undefined,
      }).status,
      'unavailable'
    );
    assert.equal(
      resolveDryRunPermissionState({
        isApiMode: false,
        authState: 'AUTHENTICATED',
        hasSession: true,
        permissionIds: [PROVISIONING_DRY_RUN_PERMISSION],
      }).status,
      'api_mode_required'
    );
  });

  test('14 & 15. Backend 403, expired session, transient refresh failure, and 400/404/422/429/500/network classify cleanly', async () => {
    await withPlatformDataSourceMode('api', async () => {
      // 403 Forbidden suppresses global forbidden redirect handler
      let globalForbiddenFired = false;
      platformApiClient.configureAuthHandlers({
        onForbidden: () => {
          globalForbiddenFired = true;
        },
      });
      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: false,
            statusCode: 403,
            error: 'Forbidden',
            code: 'INSUFFICIENT_PERMISSION',
            message: 'Missing tenants.provisioning.dry_run',
            timestamp: '2026-12-26T15:00:00.000Z',
          },
          403
        )) as typeof fetch;

      await assert.rejects(
        () => platformService.previewTenantProvisioningDryRun(ORG_ID_A),
        (err: unknown) => {
          const classified = classifyProvisioningDryRunError(err, 'AUTHENTICATED');
          assert.equal(classified.kind, 'permission_denied');
          assert.equal(classified.statusCode, 403);
          assert.equal(classified.canManuallyRetry, false);
          return true;
        }
      );
      assert.equal(globalForbiddenFired, false);

      // 401 non-transient refresh failure invokes onUnauthorized
      let refreshCalls = 0;
      let unauthorizedCalls = 0;
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCalls += 1;
          return { ok: false, errorCode: 'SESSION_EXPIRED' };
        },
        onUnauthorized: () => {
          unauthorizedCalls += 1;
        },
      });
      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: false,
            statusCode: 401,
            error: 'Unauthorized',
            code: 'SESSION_EXPIRED',
            message: 'Session expired',
            timestamp: '2026-12-26T15:00:00.000Z',
          },
          401
        )) as typeof fetch;

      await assert.rejects(
        () => platformService.previewTenantProvisioningDryRun(ORG_ID_A),
        (err: unknown) => {
          const classified = classifyProvisioningDryRunError(err, 'SESSION_EXPIRED');
          assert.equal(classified.kind, 'auth_expired');
          assert.equal(classified.canManuallyRetry, false);
          return true;
        }
      );
      assert.equal(refreshCalls, 1);
      assert.equal(unauthorizedCalls, 1);

      // 401 transient refresh failure keeps session intact and surfaces session_refresh_failed
      refreshCalls = 0;
      unauthorizedCalls = 0;
      platformApiClient.resetAuthState();
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCalls += 1;
          return { ok: false, errorCode: 'NETWORK_ERROR' };
        },
        onUnauthorized: () => {
          unauthorizedCalls += 1;
        },
      });
      await assert.rejects(
        () => platformService.previewTenantProvisioningDryRun(ORG_ID_A),
        (err: unknown) => {
          const classified = classifyProvisioningDryRunError(err, 'AUTHENTICATED');
          assert.equal(classified.kind, 'session_refresh_failed');
          assert.equal(classified.canManuallyRetry, true);
          return true;
        }
      );
      assert.equal(refreshCalls, 1);
      assert.equal(unauthorizedCalls, 0);
    });

    // Direct error-matrix checks (no raw SQL/stack traces ever leak)
    assert.equal(
      classifyProvisioningDryRunError(new PlatformApiError('bad', 400, 'BAD_REQUEST')).kind,
      'bad_request'
    );
    assert.equal(
      classifyProvisioningDryRunError(new PlatformApiError('missing', 404, 'TENANT_NOT_FOUND')).kind,
      'not_found'
    );
    assert.equal(
      classifyProvisioningDryRunError(new PlatformApiError('invalid', 422, 'VALIDATION_ERROR')).kind,
      'validation_error'
    );
    assert.equal(
      classifyProvisioningDryRunError(new PlatformApiError('slow down', 429, 'RATE_LIMITED')).kind,
      'rate_limited'
    );
    const serverErr = classifyProvisioningDryRunError(
      new PlatformApiError(
        'SELECT * FROM secrets WHERE token = abc at service.ts:44:9',
        500,
        'INTERNAL_SERVER_ERROR'
      )
    );
    assert.equal(serverErr.kind, 'server_error');
    assert.equal(serverErr.message.includes('SELECT'), false);
    assert.equal(serverErr.message.includes('service.ts'), false);
    assert.equal(serverErr.canManuallyRetry, true);
    assert.equal(
      classifyProvisioningDryRunError(new PlatformApiError('offline', 503, 'NETWORK_ERROR')).kind,
      'network_error'
    );
    assert.equal(
      classifyProvisioningDryRunError(new PlatformApiError('aborted', 499, 'REQUEST_CANCELLED')).kind,
      'aborted'
    );
  });

  // -------------------------------------------------------------------------
  // Redaction, UI Rendering & State Safety (Tests 16–27)
  // -------------------------------------------------------------------------

  test('16–20. UI renders idle, loading, error, previous-preview, all 8 stages, findings, masked emails, and safety disclosures without mutation actions', () => {
    // 16. Idle authorized state: preview button visible, no result fabricated, safety notice visible
    const idleHtml = renderToStaticMarkup(
      React.createElement(ProvisioningDryRunPanelView, {
        organizationId: ORG_ID_A,
        organizationName: 'Crestview Academy',
        state: makeHookState(),
      })
    );
    assert.ok(idleHtml.includes('Preview Provisioning Readiness'));
    assert.ok(idleHtml.includes('No dry-run preview has been run for this session'));
    assert.ok(idleHtml.includes(DRY_RUN_SAFETY_NOTICE_PRIMARY));
    assert.ok(idleHtml.includes(DRY_RUN_SAFETY_NOTICE_SECONDARY));

    // Unauthorized state: preview button hidden, distinct Permission Denied message
    const deniedHtml = renderToStaticMarkup(
      React.createElement(ProvisioningDryRunPanelView, {
        organizationId: ORG_ID_A,
        organizationName: 'Crestview Academy',
        state: makeHookState({
          canRunPreview: false,
          permission: {
            status: 'denied',
            canExecute: false,
            title: 'Permission Denied',
            message: 'Missing tenants.provisioning.dry_run permission.',
          },
        }),
      })
    );
    assert.equal(deniedHtml.includes('Preview Provisioning Readiness'), false);
    assert.ok(deniedHtml.includes('Permission Denied'));

    // 17 & 18. Loading state: button disabled with aria-busy="true" and accessible status landmark
    const loadingHtml = renderToStaticMarkup(
      React.createElement(ProvisioningDryRunPanelView, {
        organizationId: ORG_ID_A,
        organizationName: 'Crestview Academy',
        state: makeHookState({ isLoading: true, canRunPreview: false }),
      })
    );
    assert.ok(loadingHtml.includes('aria-busy="true"'));
    assert.ok(loadingHtml.includes('disabled=""'));
    assert.ok(loadingHtml.includes('Evaluating Readiness...'));

    // 19 & 20. Warning result: all 8 stages in exact order, blockers/warnings/actions separated, masked email kept, unallowlisted fields excluded
    const mappedWarnings = mapProvisioningDryRunDto(makeDryRunData('warnings', ORG_ID_A));
    const warningsHtml = renderToStaticMarkup(
      React.createElement(ProvisioningDryRunPanelView, {
        organizationId: ORG_ID_A,
        organizationName: 'Crestview Academy',
        state: makeHookState({ result: mappedWarnings }),
      })
    );
    assert.ok(warningsHtml.includes('PROCEED_WITH_WARNINGS'));
    assert.ok(warningsHtml.includes('PENDING_COMMERCIAL_SETUP'));
    assert.ok(warningsHtml.includes('Yes — No Blockers'));
    assert.ok(warningsHtml.includes('ow***@crestview.edu.ng'));
    assert.equal(warningsHtml.includes('secret-billing@crestview.edu.ng'), false);
    assert.equal(warningsHtml.includes('sha256-super-secret-token-hash'), false);
    assert.ok(warningsHtml.includes('OWNER_INVITATION_PENDING_ACCEPTANCE'));
    assert.ok(warningsHtml.includes('COMPLETE_COMMERCIAL_SETUP_SEPARATELY'));
    assert.ok(warningsHtml.includes('Side effects: false'));

    let lastIdx = -1;
    for (const stageKey of PROVISIONING_DRY_RUN_STAGE_KEYS) {
      const idx = warningsHtml.indexOf(`>${stageKey}<`);
      assert.ok(idx > lastIdx, `Expected stage ${stageKey} in exact ascending order`);
      lastIdx = idx;
    }

    // CLEAR_TO_PROCEED and BLOCKED distinct states
    const clearHtml = renderToStaticMarkup(
      React.createElement(ProvisioningDryRunPanelView, {
        organizationId: ORG_ID_A,
        state: makeHookState({
          result: mapProvisioningDryRunDto(makeDryRunData('clear', ORG_ID_A)),
        }),
      })
    );
    assert.ok(clearHtml.includes('CLEAR_TO_PROCEED'));
    assert.ok(clearHtml.includes('COMMERCIAL_CONFIGURED'));

    const blockedHtml = renderToStaticMarkup(
      React.createElement(ProvisioningDryRunPanelView, {
        organizationId: ORG_ID_A,
        state: makeHookState({
          result: mapProvisioningDryRunDto(makeDryRunData('blocked', ORG_ID_A)),
        }),
      })
    );
    assert.ok(blockedHtml.includes('BLOCKED'));
    assert.ok(blockedHtml.includes('No — Blocked'));
    assert.ok(blockedHtml.includes('PLAN_INACTIVE'));
    assert.ok(blockedHtml.includes('SELECT_ACTIVE_PLAN'));

    // Re-run failure preserves previous preview visibly instead of silently replacing it
    const rerunFailedHtml = renderToStaticMarkup(
      React.createElement(ProvisioningDryRunPanelView, {
        organizationId: ORG_ID_A,
        state: makeHookState({
          result: mappedWarnings,
          isPreviousResult: true,
          error: {
            kind: 'server_error',
            title: 'Server Failure',
            message: 'The platform server encountered an error.',
            statusCode: 500,
            canManuallyRetry: true,
          },
        }),
      })
    );
    assert.ok(rerunFailedHtml.includes('Server Failure'));
    assert.ok(rerunFailedHtml.includes('Previous Preview'));
    assert.ok(rerunFailedHtml.includes('Retry Preview'));
    assert.ok(rerunFailedHtml.includes('PROCEED_WITH_WARNINGS'));

    // Backend 403 hides preview button even when client permission was granted
    const backend403Html = renderToStaticMarkup(
      React.createElement(ProvisioningDryRunPanelView, {
        organizationId: ORG_ID_A,
        state: makeHookState({
          backendDenied: true,
          canRunPreview: false,
          error: {
            kind: 'permission_denied',
            title: 'Permission Denied',
            message: 'The backend denied access to this readiness preview (HTTP 403).',
            statusCode: 403,
            canManuallyRetry: false,
          },
        }),
      })
    );
    assert.equal(backend403Html.includes('Preview Provisioning Readiness'), false);
    assert.ok(backend403Html.includes('HTTP 403'));

    // Mismatched result tenantId never renders stale org data in UI
    const staleOrgHtml = renderToStaticMarkup(
      React.createElement(ProvisioningDryRunPanelView, {
        organizationId: ORG_ID_A,
        state: makeHookState({
          result: mapProvisioningDryRunDto(makeDryRunData('clear', ORG_ID_B)),
        }),
      })
    );
    assert.equal(staleOrgHtml.includes('CLEAR_TO_PROCEED'), false);

    // 27. No forbidden mutation buttons or planIdOverride inputs anywhere in rendered output
    for (const html of [idleHtml, warningsHtml, clearHtml, blockedHtml, rerunFailedHtml]) {
      assert.equal(/Provision Now/i.test(html), false);
      assert.equal(/Run Provisioning/i.test(html), false);
      assert.equal(/Retry Provisioning/i.test(html), false);
      assert.equal(/planIdOverride/i.test(html), false);
      assert.equal(/<input\b/i.test(html), false);
      assert.equal(/<select\b/i.test(html), false);
    }

    // Defensive sanitizer preserves masked emails while redacting unmasked emails, SQL, JWTs, secrets
    assert.equal(formatSafeMaskedEmail('ow***@crestview.edu.ng'), 'ow***@crestview.edu.ng');
    assert.equal(formatSafeMaskedEmail('owner@crestview.edu.ng'), 'ow***@crestview.edu.ng');
    const scrubbed = sanitizeDryRunText(
      'Contact owner@crestview.edu.ng Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456.xyz tokenHash=deadbeef'
    );
    assert.equal(scrubbed.includes('owner@crestview.edu.ng'), false);
    assert.ok(scrubbed.includes('ow***@crestview.edu.ng'));
    assert.equal(scrubbed.includes('deadbeef'), false);
    assert.equal(scrubbed.includes('eyJhbGciOiJIUzI1NiJ9'), false);
    assert.equal(
      sanitizeDryRunText('SELECT * FROM users WHERE id = 1').includes('SELECT'),
      false
    );
  });

  test('21–27. Org switch scoping, abort cancellation, zero storage, production isolation, and zero calls to real provisioning or defective readiness', async () => {
    const hookSrc = fs.readFileSync(
      path.join(process.cwd(), 'hooks/useProvisioningDryRun.ts'),
      'utf8'
    );
    const panelSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/ProvisioningDryRunPanel.tsx'),
      'utf8'
    );
    const mapperSrc = fs.readFileSync(
      path.join(process.cwd(), 'lib/organizations/provisioningDryRunMapper.ts'),
      'utf8'
    );
    const serviceSrc = fs.readFileSync(
      path.join(process.cwd(), 'lib/api/platformService.ts'),
      'utf8'
    );
    const liveViewSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/OrganizationDetailsLiveView.tsx'),
      'utf8'
    );

    // 21 & 22. Stale org protection, abort on scope change/unmount, sync duplicate-submit lock, and no auto-run
    assert.ok(hookSrc.includes('new AbortController()'));
    assert.ok(hookSrc.includes('abortRef.current?.abort()'));
    assert.ok(hookSrc.includes('epochRef.current'));
    assert.ok(hookSrc.includes('inFlightRef.current'));
    assert.ok(hookSrc.includes('state.scopeKey === scopeKey'));
    assert.ok(hookSrc.includes('activeOrgRef.current !== requestOrgId'));
    assert.ok(hookSrc.includes('activeUserRef.current !== requestUserId'));
    // Check every useEffect block in isolation (never invokes dry-run endpoint)
    const effectMatches = hookSrc.match(/useEffect\(\(\) => \{[\s\S]*?\}, \[[^\]]*\]\);/g) ?? [];
    assert.ok(effectMatches.length >= 2, 'Expected ref-sync and abort cleanup useEffect blocks');
    for (const effectBlock of effectMatches) {
      assert.equal(
        effectBlock.includes('previewTenantProvisioningDryRun'),
        false,
        'Hook must never auto-run dry-run inside useEffect'
      );
      assert.equal(
        effectBlock.includes('runPreview('),
        false,
        'Hook must never invoke runPreview inside useEffect'
      );
    }

    // 23. Zero browser storage persistence in any dry-run file
    for (const src of [hookSrc, panelSrc, mapperSrc]) {
      assert.equal(/\blocalStorage\b/.test(src), false);
      assert.equal(/\bsessionStorage\b/.test(src), false);
      assert.equal(/document\.cookie/.test(src), false);
    }

    // 24. Production mode enforces API mode and never references mock stores or fixtures
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    setPlatformDataSourceOverride('mock');
    assert.equal(getPlatformDataSourceMode(), 'api');
    for (const src of [hookSrc, panelSrc, mapperSrc]) {
      assert.equal(src.includes('usePlatformStore'), false);
      assert.equal(src.includes('platformStore'), false);
      assert.equal(src.includes('simulator'), false);
      assert.equal(src.includes('ReadinessAndProvisioningPanel'), false);
    }

    // 25 & 26. Executable dry-run method never calls POST /tenants/:id/provisioning or GET /tenants/:id/readiness
    const serviceCodeOnly = serviceSrc
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    const dryRunMethodStart = serviceCodeOnly.indexOf('async previewTenantProvisioningDryRun(');
    assert.ok(dryRunMethodStart >= 0, 'Expected previewTenantProvisioningDryRun method in platformService.ts');
    const dryRunNextMethod = serviceCodeOnly.indexOf('async ', dryRunMethodStart + 10);
    const dryRunMethodBody =
      dryRunNextMethod > dryRunMethodStart
        ? serviceCodeOnly.slice(dryRunMethodStart, dryRunNextMethod)
        : serviceCodeOnly.slice(dryRunMethodStart);
    assert.equal(
      /\.post[\s\S]{0,120}\/provisioning["'`]/.test(dryRunMethodBody),
      false,
      'Dry-run preview method must never POST to the real provisioning endpoint'
    );
    assert.equal(
      dryRunMethodBody.includes('/readiness'),
      false,
      'Dry-run preview method must never call the defective readiness endpoint'
    );
    assert.equal(
      serviceCodeOnly.includes('/readiness'),
      false,
      'Service must never call the defective readiness endpoint'
    );

    // Integrated cleanly into OrganizationDetailsLiveView readiness tab (hook lifted above tab panel so tab switches preserve in-memory preview without rerunning)
    assert.ok(liveViewSrc.includes('useProvisioningDryRun(organizationId)'));
    assert.ok(liveViewSrc.includes('<ProvisioningDryRunPanelView'));
    assert.ok(liveViewSrc.includes('organizationId={org.id}'));

    // Live AbortController cancellation test
    (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
    await withPlatformDataSourceMode('api', async () => {
      const controller = new AbortController();
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })) as typeof fetch;

      const pending = platformService.previewTenantProvisioningDryRun(ORG_ID_A, {
        signal: controller.signal,
      });
      controller.abort();
      await assert.rejects(pending, (err: unknown) => {
        assert.ok(err instanceof PlatformApiError);
        assert.equal(err.isCancelled(), true);
        return true;
      });
    });
  });
});
