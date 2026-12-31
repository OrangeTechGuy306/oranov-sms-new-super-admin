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
  platformQueryInvalidator,
  platformQueryKeys,
} from '@/lib/api/queryUtils';
import {
  resendOwnerInvitationRequestSchema,
  revokeOwnerInvitationRequestSchema,
} from '@/lib/api/contracts';
import {
  mapOwnerInvitationDto,
  mapProvisioningHistoryDto,
} from '@/lib/organizations/organizationDetailsMapper';
import {
  sanitizeOrganizationMutationError,
  validateRevokeOwnerInvitationForm,
} from '@/lib/organizations/organizationManagement';
import {
  classifyProvisioningDryRunError,
  mapProvisioningDryRunDto,
  type ProvisioningDryRunViewModel,
} from '@/lib/organizations/provisioningDryRunMapper';
import {
  classifyProvisioningExecutionError,
  evaluateExecuteReadinessGate,
} from '@/lib/organizations/provisioningExecutionMapper';
import { ProvisioningDryRunPanelView } from '@/components/organizations/ProvisioningDryRunPanel';
import {
  ProvisioningExecutionConfirmDialogContent,
  ProvisioningExecutionPanelView,
} from '@/components/organizations/ProvisioningExecutionPanel';
import { OwnerInvitationActionModal } from '@/components/organizations/OwnerInvitationActionModal';
import { platformStore } from '@/lib/data/platform-store';
import { getStatusBadgeVariant } from '@/lib/utils/formatters';
import type { UseProvisioningDryRunResult } from '@/hooks/useProvisioningDryRun';
import type { UseProvisioningExecutionResult } from '@/hooks/useProvisioningExecution';

const ORG_ID = '01950000-0000-7000-8000-000000000401';
const INVITE_ID = '01950000-0000-7000-8000-000000000402';
const INVITE_ID_NEW = '01950000-0000-7000-8000-000000000403';
const JOB_ID = '01950000-0000-7000-8000-000000000404';
const LOG_ID = '01950000-0000-7000-8000-000000000405';
const SIM_ID = '01950000-0000-7000-8000-000000000406';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function getHeader(headers: HeadersInit | undefined, name: string): string | null {
  if (!headers) return null;
  return new Headers(headers).get(name);
}

function makeInvitationDto(overrides?: Partial<Record<string, unknown>>) {
  return {
    id: INVITE_ID,
    tenantId: ORG_ID,
    tenantUserId: '01950000-0000-7000-8000-000000000410',
    membershipId: '01950000-0000-7000-8000-000000000411',
    invitedEmail: 'owner@sa04-school.edu.ng',
    status: 'PENDING',
    expiresAt: '2027-01-10T12:00:00.000Z',
    lastSentAt: '2026-12-30T12:00:00.000Z',
    resendCount: 1,
    acceptedAt: null,
    revokedAt: null,
    revocationReason: null,
    createdAt: '2026-12-30T11:00:00.000Z',
    ...overrides,
  };
}

function makeDryRunPreview(): ProvisioningDryRunViewModel {
  return mapProvisioningDryRunDto({
    simulationId: SIM_ID,
    tenantId: ORG_ID,
    organizationName: 'Crestview SA-04 Academy',
    evaluatedAt: '2026-12-30T12:00:00.000Z',
    simulationStatus: 'PROCEED_WITH_WARNINGS',
    overallReadiness: {
      scorePercent: 80,
      isReadyForActivation: false,
      missingRequiredItems: ['Complete optional profile motto'],
      subscriptionSetupStatus: 'PENDING_COMMERCIAL_SETUP',
      stageSummary: {
        readyCount: 6,
        readyWithWarningsCount: 2,
        blockedCount: 0,
        notApplicableCount: 0,
      },
    },
    canProceed: true,
    blockers: [],
    warnings: [
      {
        code: 'PENDING_COMMERCIAL_SETUP',
        stageKey: 'SUBSCRIPTION_AND_ENTITLEMENTS',
        message: 'No commercial profile yet.',
      },
    ],
    recommendedActions: [],
    stages: (
      [
        'ORG_RECORD',
        'ONBOARDING_STATE',
        'CAMPUSES_AND_SETTINGS',
        'SUBSCRIPTION_AND_ENTITLEMENTS',
        'RBAC_ROLES_AND_POLICIES',
        'NUMBERING_AND_BASELINE',
        'OWNER_INVITATION',
        'READINESS_VERIFICATION',
      ] as const
    ).map((stageKey, idx) => ({
      stageNumber: idx + 1,
      stageKey,
      displayName: stageKey,
      evaluationStatus: idx === 3 ? 'READY_WITH_WARNINGS' : 'READY',
      summary: 'Evaluated from snapshot',
      existingState: {},
      predictedOutcome: 'No mutation in dry-run',
      blockers: [],
      warnings: [],
      recommendedActions: [],
    })),
    assumptions: ['Read-only PostgreSQL snapshot'],
    sideEffects: false,
  });
}

function makeDryRunHookState(
  overrides?: Partial<UseProvisioningDryRunResult>
): UseProvisioningDryRunResult {
  return {
    isApiMode: true,
    organizationId: ORG_ID,
    isValidId: true,
    permission: {
      status: 'granted',
      canExecute: true,
      title: null,
      message: null,
    },
    isLoading: false,
    result: makeDryRunPreview(),
    isPreviousResult: false,
    error: null,
    backendDenied: false,
    canRunPreview: true,
    runPreview: () => {},
    ...overrides,
  };
}

function makeExecutionHookState(
  overrides?: Partial<UseProvisioningExecutionResult>
): UseProvisioningExecutionResult {
  return {
    isApiMode: true,
    organizationId: ORG_ID,
    isValidId: true,
    permission: {
      status: 'granted',
      canExecute: true,
      title: null,
      message: null,
    },
    gate: {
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

describe('Phase SA-04 — Tenant Lifecycle, Onboarding & Local Provisioning', () => {
  const originalFetch = globalThis.fetch;
  const originalDocument = (globalThis as { document?: unknown }).document;
  const originalNodeEnv = process.env.NODE_ENV;
  let fetchCalls: Array<{ url: string; init?: RequestInit }> = [];

  beforeEach(() => {
    fetchCalls = [];
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
    platformQueryInvalidator.reset();
    setPlatformDataSourceOverride(null);
    (globalThis as { document?: { cookie: string } }).document = {
      cookie: 'sms_platform_csrf=sa04-csrf-token-9876543210',
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setPlatformDataSourceOverride(null);
    (process.env as Record<string, string | undefined>).NODE_ENV =
      originalNodeEnv;
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
  });

  test('1. Owner invitation resend sends exact endpoint/body, attaches CSRF, disables retries/replay, and invalidates detail & audit caches', async () => {
    let refreshCount = 0;
    platformApiClient.configureAuthHandlers({
      refreshSession: async () => {
        refreshCount += 1;
        return { ok: true };
      },
    });

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), init });
      return jsonResp({
        success: true,
        data: makeInvitationDto({ id: INVITE_ID_NEW, resendCount: 2 }),
        timestamp: '2026-12-30T12:05:00.000Z',
      });
    }) as typeof fetch;

    const invalidated: string[] = [];
    const unsubscribe = platformQueryInvalidator.subscribe((prefix) => {
      invalidated.push(prefix.join(':'));
    });

    const res = await platformService.resendOrganizationOwnerInvitation(
      ORG_ID,
      { invitationId: INVITE_ID }
    );
    unsubscribe();

    assert.equal(res.data.id, INVITE_ID_NEW);
    assert.equal(res.data.resendCount, 2);
    assert.equal(fetchCalls.length, 1);
    assert.ok(
      fetchCalls[0].url.endsWith(`/organizations/${ORG_ID}/owner-invitations/resend`)
    );
    assert.equal(fetchCalls[0].init?.method, 'POST');
    assert.equal(fetchCalls[0].init?.body, JSON.stringify({ invitationId: INVITE_ID }));
    assert.equal(
      getHeader(fetchCalls[0].init?.headers, 'X-CSRF-Token'),
      'sa04-csrf-token-9876543210'
    );
    assert.equal(getHeader(fetchCalls[0].init?.headers, 'Idempotency-Key'), null);
    assert.ok(invalidated.includes(platformQueryKeys.organizations.detail(ORG_ID).join(':')));
    assert.ok(invalidated.includes(platformQueryKeys.audit.all.join(':')));
    assert.equal(refreshCount, 0);

    // Also verifies strict schema rejects extra fields and invalid UUID
    assert.equal(resendOwnerInvitationRequestSchema.safeParse({}).success, true);
    assert.equal(
      resendOwnerInvitationRequestSchema.safeParse({ invitationId: 'not-a-uuid' }).success,
      false
    );
    assert.equal(
      resendOwnerInvitationRequestSchema.safeParse({ email: 'bad@example.com' }).success,
      false
    );
  });

  test('2. Owner invitation resend disables automatic post-401 replay and returns uncertain-outcome guidance on timeout/500/401-retrySkipped', async () => {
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
          timestamp: '2026-12-30T12:00:00.000Z',
        },
        401
      );
    }) as typeof fetch;

    await assert.rejects(
      () => platformService.resendOrganizationOwnerInvitation(ORG_ID, {}),
      (err: unknown) => {
        assert.ok(err instanceof PlatformApiError);
        assert.equal(err.statusCode, 401);
        assert.equal(err.retrySkipped, true);
        const sanitized = sanitizeOrganizationMutationError(
          err,
          'resend_owner_invitation'
        );
        assert.equal(sanitized.isUncertainOutcome, true);
        assert.match(sanitized.message, /Refresh the invitation list/i);
        return true;
      }
    );

    assert.equal(refreshCount, 1);
    assert.equal(fetchCalls.length, 1);

    const timeoutSanitized = sanitizeOrganizationMutationError(
      new PlatformApiError('Timed out', 408, 'REQUEST_TIMEOUT'),
      'resend_owner_invitation'
    );
    assert.equal(timeoutSanitized.isUncertainOutcome, true);
    assert.match(timeoutSanitized.title, /Outcome Uncertain/i);
    assert.match(timeoutSanitized.message, /may already have superseded/i);

    const rateSanitized = sanitizeOrganizationMutationError(
      new PlatformApiError('Too many', 429, 'RATE_LIMITED', undefined, undefined, {
        retryAfterSeconds: 45,
      }),
      'resend_owner_invitation'
    );
    assert.equal(rateSanitized.isRateLimited, true);
    assert.match(rateSanitized.message, /45 seconds/);
  });

  test('3. Owner invitation revoke validates reason strictly, calls exact endpoint with CSRF, and classifies RBAC vs CSRF vs 409 vs 404 accurately', async () => {
    assert.equal(revokeOwnerInvitationRequestSchema.safeParse({ reason: 'ab' }).success, false);
    assert.equal(
      validateRevokeOwnerInvitationForm('  ').fieldErrors.reason !== undefined,
      true
    );
    assert.equal(
      revokeOwnerInvitationRequestSchema.safeParse({
        reason: 'Issued to wrong email',
        extra: true,
      }).success,
      false
    );

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), init });
      return jsonResp({
        success: true,
        data: makeInvitationDto({
          status: 'REVOKED',
          revokedAt: '2026-12-30T12:10:00.000Z',
          revocationReason: 'Issued to wrong email',
        }),
        timestamp: '2026-12-30T12:10:00.000Z',
      });
    }) as typeof fetch;

    const res = await platformService.revokeOrganizationOwnerInvitation(
      ORG_ID,
      INVITE_ID,
      { reason: 'Issued to wrong email' }
    );

    assert.equal(res.data.status, 'REVOKED');
    assert.ok(
      fetchCalls[0].url.endsWith(
        `/organizations/${ORG_ID}/owner-invitations/${INVITE_ID}/revoke`
      )
    );
    assert.equal(
      getHeader(fetchCalls[0].init?.headers, 'X-CSRF-Token'),
      'sa04-csrf-token-9876543210'
    );

    const rbacErr = sanitizeOrganizationMutationError(
      new PlatformApiError('Forbidden', 403, 'FORBIDDEN'),
      'revoke_owner_invitation'
    );
    assert.equal(rbacErr.isForbidden, true);
    assert.equal(rbacErr.isCsrf, false);
    assert.match(rbacErr.message, /organizations\.lifecycle\.manage/);

    const csrfErr = sanitizeOrganizationMutationError(
      new PlatformApiError('CSRF expired', 403, 'FORBIDDEN', undefined, {
        reasonCode: 'CSRF_TOKEN_EXPIRED',
      }),
      'revoke_owner_invitation'
    );
    assert.equal(csrfErr.isCsrf, true);
    assert.notEqual(csrfErr.title, 'Permission Denied');

    const conflictErr = sanitizeOrganizationMutationError(
      new PlatformApiError(
        'Accepted owner invitations cannot be revoked.',
        409,
        'CONFLICT'
      ),
      'revoke_owner_invitation'
    );
    assert.equal(conflictErr.isConflict, true);
    assert.match(conflictErr.message, /Accepted owner invitations/i);

    const notFoundErr = sanitizeOrganizationMutationError(
      new PlatformApiError('Not found', 404, 'NOT_FOUND'),
      'revoke_owner_invitation'
    );
    assert.equal(notFoundErr.isNotFound, true);
    assert.equal(notFoundErr.title, 'Invitation Not Found');
  });

  test('4. Invitation state mapping preserves known and unknown states safely and Badge covers accepted/revoked/compensating/compensated', () => {
    const pending = mapOwnerInvitationDto(makeInvitationDto({ status: 'PENDING' }));
    assert.equal(pending.isKnownStatus, true);
    assert.equal(pending.canResend, true);
    assert.equal(pending.canRevoke, true);

    const expired = mapOwnerInvitationDto(makeInvitationDto({ status: 'EXPIRED' }));
    assert.equal(expired.isKnownStatus, true);
    assert.equal(expired.canResend, true);
    assert.equal(expired.canRevoke, true);

    const pastPending = mapOwnerInvitationDto(
      makeInvitationDto({
        status: 'PENDING',
        expiresAt: '2020-01-01T00:00:00.000Z',
      })
    );
    assert.equal(pastPending.status, 'pending');
    assert.equal(pastPending.isExpiredByTime, true);

    const accepted = mapOwnerInvitationDto(
      makeInvitationDto({
        status: 'ACCEPTED',
        acceptedAt: '2026-12-30T12:20:00.000Z',
      })
    );
    assert.equal(accepted.canResend, false);
    assert.equal(accepted.canRevoke, false);

    const revoked = mapOwnerInvitationDto(
      makeInvitationDto({
        status: 'REVOKED',
        revokedAt: '2026-12-30T12:25:00.000Z',
      })
    );
    assert.equal(revoked.canResend, false);
    assert.equal(revoked.canRevoke, false);

    const unknown = mapOwnerInvitationDto(
      makeInvitationDto({ status: 'AWAITING_PROVIDER_ACK' })
    );
    assert.equal(unknown.isKnownStatus, false);
    assert.equal(unknown.status, 'awaiting_provider_ack');
    assert.equal(unknown.canResend, false);
    assert.equal(unknown.canRevoke, false);

    assert.equal(getStatusBadgeVariant('accepted').variant, 'success');
    assert.equal(getStatusBadgeVariant('revoked').variant, 'error');
    assert.equal(getStatusBadgeVariant('compensating').variant, 'warning');
    assert.equal(getStatusBadgeVariant('compensated').variant, 'info');
  });

  test('5. OwnerInvitationActionModal renders honest non-delivery warnings for resend and consequence/reason controls for revoke', () => {
    const inv = mapOwnerInvitationDto(makeInvitationDto());

    const resendHtml = renderToStaticMarkup(
      React.createElement(OwnerInvitationActionModal, {
        isOpen: true,
        mode: 'resend',
        organizationId: ORG_ID,
        organizationName: 'Crestview Academy',
        invitation: inv,
        onClose: () => {},
        onCompleted: () => {},
        onRefreshInvitations: () => {},
      })
    );
    assert.ok(resendHtml.includes(INVITE_ID));
    assert.ok(resendHtml.includes('owner@sa04-school.edu.ng'));
    assert.ok(resendHtml.includes('supersedes'));
    assert.ok(resendHtml.includes('does not guarantee email inbox delivery'));
    assert.ok(!resendHtml.includes('Email has been delivered'));

    const revokeHtml = renderToStaticMarkup(
      React.createElement(OwnerInvitationActionModal, {
        isOpen: true,
        mode: 'revoke',
        organizationId: ORG_ID,
        organizationName: 'Crestview Academy',
        invitation: inv,
        onClose: () => {},
        onCompleted: () => {},
        onRefreshInvitations: () => {},
      })
    );
    assert.ok(revokeHtml.includes('Revoke Owner Invitation'));
    assert.ok(revokeHtml.includes('retained for audit history rather than deleted'));
    assert.ok(revokeHtml.includes('Revocation Reason'));
    assert.ok(revokeHtml.includes(INVITE_ID));
  });

  test('6. Dry-run and execution classify CSRF 403 separately from RBAC 403 without locking permission denial', () => {
    const csrfError = new PlatformApiError(
      'CSRF token expired',
      403,
      'FORBIDDEN',
      undefined,
      { reasonCode: 'CSRF_TOKEN_EXPIRED' }
    );
    const rbacError = new PlatformApiError('Forbidden', 403, 'FORBIDDEN');

    const dryRunCsrf = classifyProvisioningDryRunError(csrfError);
    assert.equal(dryRunCsrf.kind, 'csrf_error');
    assert.equal(dryRunCsrf.canManuallyRetry, false);
    assert.match(dryRunCsrf.title, /CSRF/i);

    const dryRunRbac = classifyProvisioningDryRunError(rbacError);
    assert.equal(dryRunRbac.kind, 'permission_denied');

    const execCsrf = classifyProvisioningExecutionError(csrfError);
    assert.equal(execCsrf.kind, 'csrf_error');
    assert.equal(execCsrf.isUncertainOutcome, false);
    assert.equal(execCsrf.isDeterministicFailure, true);
    assert.equal(execCsrf.canRetrySameKey, false);

    const execRbac = classifyProvisioningExecutionError(rbacError);
    assert.equal(execRbac.kind, 'permission_denied');

    // Also confirm CSRF Refresh Page action renders on both panels
    const dryRunHtml = renderToStaticMarkup(
      React.createElement(ProvisioningDryRunPanelView, {
        organizationId: ORG_ID,
        organizationName: 'Crestview Academy',
        state: makeDryRunHookState({ error: dryRunCsrf }),
        staleReason: 'Campus NORTH was added after this preview ran.',
      })
    );
    assert.ok(dryRunHtml.includes('Refresh Page'));
    assert.ok(dryRunHtml.includes('Readiness Preview May Be Stale'));
    assert.ok(dryRunHtml.includes('Campus NORTH was added'));
    assert.ok(dryRunHtml.includes('Local provisioning scope'));
    assert.ok(dryRunHtml.includes('commercialSubscriptionCreated: false'));

    const execHtml = renderToStaticMarkup(
      React.createElement(ProvisioningExecutionPanelView, {
        organizationId: ORG_ID,
        organizationName: 'Crestview Academy',
        persistedPlanId: 'plan_standard',
        persistedPlanName: 'Standard Plan',
        previewResult: makeDryRunPreview(),
        previewStaleReason: 'Organization metadata changed.',
        state: makeExecutionHookState({ error: execCsrf }),
      })
    );
    assert.ok(execHtml.includes('Refresh Page'));
    assert.ok(execHtml.includes('Security Verification Failed (CSRF)'));

    const execStaleHtml = renderToStaticMarkup(
      React.createElement(ProvisioningExecutionPanelView, {
        organizationId: ORG_ID,
        organizationName: 'Crestview Academy',
        persistedPlanId: 'plan_standard',
        persistedPlanName: 'Standard Plan',
        previewResult: makeDryRunPreview(),
        previewStaleReason: 'Organization metadata changed.',
        state: makeExecutionHookState(),
      })
    );
    assert.ok(execStaleHtml.includes('Re-run Dry-Run Preview Recommended'));

    const confirmHtml = renderToStaticMarkup(
      React.createElement(ProvisioningExecutionConfirmDialogContent, {
        titleId: 't-sa04',
        descId: 'd-sa04',
        organizationId: ORG_ID,
        organizationName: 'Crestview Academy',
        persistedPlanLabel: 'Standard Plan (plan_standard)',
        previewResult: makeDryRunPreview(),
        isExecuting: false,
        onCancel: () => {},
        onConfirm: () => {},
      })
    );
    assert.ok(confirmHtml.includes('Local application provisioning only'));
    assert.ok(confirmHtml.includes('Kubernetes clusters'));
    assert.ok(confirmHtml.includes('Delivery is not guaranteed'));

    assert.equal(
      evaluateExecuteReadinessGate({
        isApiMode: true,
        isValidId: true,
        permission: { status: 'granted', canExecute: true, title: null, message: null },
        backendDenied: false,
        isExecuting: false,
        hasUnresolvedOutcome: false,
        isConflictBlocked: false,
        previewResult: makeDryRunPreview(),
      }).allowed,
      true
    );
  });

  test('7. Provisioning history mapping preserves pagination, compensatedAt, sanitized errors, and forwards page/limit query params', async () => {
    const mapped = mapProvisioningHistoryDto({
      jobs: [
        {
          id: JOB_ID,
          tenantId: ORG_ID,
          status: 'FAILED',
          currentStage: 5,
          totalStages: 8,
          attemptCount: 2,
          requestedPlanId: 'plan_standard',
          lastErrorCode: 'PROVISIONING_TIMEOUT',
          lastErrorMessage: 'SELECT * FROM secrets WHERE password = \'boom\'',
          startedAt: '2026-12-30T11:00:00.000Z',
          completedAt: null,
          compensatedAt: '2026-12-30T11:01:00.000Z',
          createdAt: '2026-12-30T11:00:00.000Z',
        },
      ],
      stageLogs: [
        {
          id: LOG_ID,
          jobId: JOB_ID,
          tenantId: ORG_ID,
          stageNumber: 5,
          stageKey: 'RBAC_ROLES_AND_POLICIES',
          attemptNumber: 2,
          status: 'FAILED',
          compensationStatus: 'ROLLED_BACK',
          errorMessage: 'postgres://user:pass@localhost/db connection refused',
          executedAt: '2026-12-30T11:00:30.000Z',
        },
      ],
      pagination: {
        page: 2,
        limit: 10,
        stageLogsLimit: 200,
        totalJobs: 15,
        totalStageLogs: 240,
        totalPages: 2,
        hasMore: false,
      },
    });

    assert.equal(mapped.jobs[0].compensatedAt, '2026-12-30T11:01:00.000Z');
    assert.ok(!mapped.jobs[0].lastErrorMessage?.includes('SELECT *'));
    assert.ok(!mapped.stageLogs[0].errorMessage?.includes('postgres://'));
    assert.deepEqual(mapped.pagination, {
      page: 2,
      limit: 10,
      stageLogsLimit: 200,
      totalJobs: 15,
      totalStageLogs: 240,
      totalPages: 2,
      hasMore: false,
    });

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), init });
      return jsonResp({
        success: true,
        data: {
          jobs: [],
          stageLogs: [],
          pagination: {
            page: 2,
            limit: 10,
            stageLogsLimit: 200,
            totalJobs: 0,
            totalStageLogs: 0,
            totalPages: 0,
            hasMore: false,
          },
        },
        timestamp: '2026-12-30T12:00:00.000Z',
      });
    }) as typeof fetch;

    const res = await platformService.getTenantProvisioningHistory(ORG_ID, {
      params: { page: 2, limit: 10, stageLogsLimit: 200 },
    });
    assert.equal(res.data.jobs.length, 0);
    assert.ok(fetchCalls[0].url.includes('page=2'));
    assert.ok(fetchCalls[0].url.includes('limit=10'));
    assert.ok(fetchCalls[0].url.includes('stageLogsLimit=200'));
  });

  test('8. Simulator is completely blocked in API/production mode while explicit mock mode still works', async () => {
    // Explicit API mode blocks all simulator store reads/writes
    await withPlatformDataSourceMode('api', () => {
      assert.deepEqual(platformStore.getSimulatedEvents(), []);
      const runRes = platformStore.runSimulatedProvisioning('org_001');
      assert.equal(runRes.success, false);
      assert.match(runRes.error ?? '', /disabled in live API mode/i);
      assert.equal(platformStore.resetSimulatedProvisioning('org_001').success, false);
    });

    // Explicit mock mode remains usable for development/demo
    const mockEventsBefore = await withPlatformDataSourceMode('mock', () =>
      platformStore.getSimulatedEvents('org_001')
    );
    assert.ok(Array.isArray(mockEventsBefore));

    // Production hard-lock overrides any mock override
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    setPlatformDataSourceOverride('mock');
    assert.equal(getPlatformDataSourceMode(), 'api');
    assert.deepEqual(platformStore.getSimulatedEvents(), []);
    assert.equal(platformStore.runSimulatedProvisioning('org_001').success, false);
  });

  test('9. Static isolation audit: live SA-04 files contain zero simulator imports, zero browser storage, zero ConfirmDialog, and expose pagination/onboarding breakdown', () => {
    const root = process.cwd();
    const liveFiles = [
      'components/organizations/OwnerInvitationActionModal.tsx',
      'components/organizations/OrganizationDetailsLiveView.tsx',
      'components/organizations/ProvisioningDryRunPanel.tsx',
      'components/organizations/ProvisioningExecutionPanel.tsx',
      'hooks/usePlatformOrganizationDetails.ts',
      'hooks/useProvisioningDryRun.ts',
      'hooks/useProvisioningExecution.ts',
      'lib/organizations/provisioningDryRunMapper.ts',
      'lib/organizations/provisioningExecutionMapper.ts',
      'lib/organizations/provisioningExecutionIdempotency.ts',
    ];

    for (const rel of liveFiles) {
      const src = fs
        .readFileSync(path.join(root, rel), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      assert.equal(
        src.includes('lib/provisioning/simulator'),
        false,
        `${rel} must not import simulator`
      );
      assert.equal(
        src.includes('ReadinessAndProvisioningPanel'),
        false,
        `${rel} must not reference mock ReadinessAndProvisioningPanel`
      );
      assert.equal(/\blocalStorage\b/.test(src), false, `${rel} must not use localStorage`);
      assert.equal(/\bsessionStorage\b/.test(src), false, `${rel} must not use sessionStorage`);
    }

    const detailSrc = fs.readFileSync(
      path.join(root, 'components/organizations/OrganizationDetailsLiveView.tsx'),
      'utf8'
    );
    assert.ok(detailSrc.includes('OwnerInvitationActionModal'));
    assert.ok(detailSrc.includes('Tenant Onboarding &amp; Activation Status Breakdown'));
    assert.ok(detailSrc.includes('Job ID: {job.id}'));
    assert.ok(detailSrc.includes('Responsible operator ID is not returned by this endpoint.'));
    assert.ok(detailSrc.includes('setProvisioningPage'));
    assert.equal(detailSrc.includes('ConfirmDialog'), false);
    assert.equal(detailSrc.includes('Resend and revoke actions are excluded'), false);
  });
});
