import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  IDEMPOTENCY_KEY_REGEX,
  platformApiClient,
} from '@/lib/api/platformApiClient';
import {
  PlatformApiError,
  getPlatformDataSourceMode,
  setPlatformDataSourceOverride,
  withPlatformDataSourceMode,
} from '@/lib/api/dataSource';
import { platformService } from '@/lib/api/platformService';
import {
  BACKEND_ORG_SUBSCRIPTION_SETUP_STATUSES,
  createPlatformOrganizationResponseSchema,
  type PlatformOrganizationSummaryDto,
} from '@/lib/api/contracts';
import {
  platformQueryInvalidator,
  platformQueryKeys,
} from '@/lib/api/queryUtils';
import {
  OrganizationCreationAttemptTracker,
  canonicalizeOrganizationPayload,
  createOrganizationIdempotencyKey,
  scrubIdempotencyKeyLeak,
} from '@/lib/organizations/organizationCreationIdempotency';
import {
  INITIAL_CREATION_FORM_STATE,
  deriveSubscriptionSetupPresentation,
  mapCreatedOrganizationResult,
  matchCreatedOrganizationInDirectory,
  sanitizeCreationError,
  validateAllCreationSteps,
  type OrganizationCreationFormState,
} from '@/lib/organizations/organizationCreationMapper';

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

const VALID_ORG_ID = '01950000-0000-7000-8000-000000000301';
const VALID_CAMPUS_ID = '01950000-0000-7000-8000-000000000302';
const VALID_INVITE_ID = '01950000-0000-7000-8000-000000000303';

function makeValidForm(
  overrides: Partial<OrganizationCreationFormState> = {}
): OrganizationCreationFormState {
  return {
    ...INITIAL_CREATION_FORM_STATE,
    name: 'Cedar Crest Academy',
    legalName: 'Cedar Crest Education Ltd.',
    code: 'CEDAR01',
    slug: 'cedar-crest-academy',
    ownershipType: 'PRIVATE',
    initialLifecycleStatus: 'ONBOARDING_IN_PROGRESS',
    institutionType: 'COMBINED',
    institutionCategories: ['combined'],
    educationSystemCode: 'NIGERIA_6_3_3_4',
    contactEmail: 'admin@cedarcrest.edu.ng',
    country: 'NG',
    currency: 'NGN',
    timezone: 'Africa/Lagos',
    locale: 'en-NG',
    maxCampuses: '3',
    mainCampusName: 'Cedar Crest Main Campus',
    mainCampusCode: 'MAIN',
    includeOwner: true,
    ownerFirstName: 'Ada',
    ownerLastName: 'Okafor',
    ownerEmail: 'owner@cedarcrest.edu.ng',
    planCode: 'plan_standard',
    ...overrides,
  };
}

function makeValidCreateResponse(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    success: true,
    data: {
      organization: {
        id: VALID_ORG_ID,
        name: 'Cedar Crest Academy',
        legalName: 'Cedar Crest Education Ltd.',
        slug: 'cedar-crest-academy',
        code: 'CEDAR01',
        subdomain: 'cedar-crest-academy',
        institutionType: 'COMBINED',
        ownershipType: 'PRIVATE',
        institutionCategories: ['combined'],
        lifecycleStatus: 'ONBOARDING_IN_PROGRESS',
        country: 'NG',
        currency: 'NGN',
        timezone: 'Africa/Lagos',
        locale: 'en-NG',
        primaryCampusId: VALID_CAMPUS_ID,
        maxCampuses: 3,
        createdAt: '2026-12-26T13:00:00.000Z',
        updatedAt: '2026-12-26T13:00:00.000Z',
      },
      mainCampus: {
        id: VALID_CAMPUS_ID,
        tenantId: VALID_ORG_ID,
        name: 'Cedar Crest Main Campus',
        code: 'MAIN',
        type: 'MAIN',
        status: 'ACTIVE',
        isMainCampus: true,
        timezone: 'Africa/Lagos',
        createdAt: '2026-12-26T13:00:00.000Z',
      },
      ownerUserId: '01950000-0000-7000-8000-000000000399',
      rbacProvisioned: true,
      planId: 'plan_standard',
      commercialSubscriptionCreated: false,
      subscriptionSetupStatus: 'PENDING_COMMERCIAL_SETUP',
      ownerInvitationDispatchStatus: 'SENT',
      ownerInvitation: {
        id: VALID_INVITE_ID,
        tenantId: VALID_ORG_ID,
        invitedEmail: 'owner@cedarcrest.edu.ng',
        status: 'PENDING',
        expiresAt: '2026-12-29T13:00:00.000Z',
        lastSentAt: '2026-12-26T13:00:00.000Z',
        resendCount: 0,
        createdAt: '2026-12-26T13:00:00.000Z',
      },
      ...overrides,
    },
    requestId: 'req-87e1-test',
    timestamp: '2026-12-26T13:00:00.000Z',
  };
}

describe('Phase 87E.1 — Organization Creation Durable Idempotency & Subscription Setup Status', () => {
  const originalFetch = globalThis.fetch;
  const originalNodeEnv = process.env.NODE_ENV;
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
    (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
    setPlatformDataSourceOverride(null);
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
    platformQueryInvalidator.reset();
  });

  test('1. New creation request generates and transmits a valid Idempotency-Key header', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(makeValidCreateResponse(), 201);
      }) as typeof fetch;

      const { payload } = validateAllCreationSteps(makeValidForm());
      assert.ok(payload);

      const res = await platformService.createOrganization(payload);
      assert.equal(res.success, true);
      assert.equal(res.idempotencyReplayed, false);
      assert.equal(fetchCalls.length, 1);

      const headers = (fetchCalls[0].init?.headers ?? {}) as Record<string, string>;
      const sentKey = headers['Idempotency-Key'];
      assert.ok(sentKey, 'Expected Idempotency-Key header to be sent');
      assert.match(sentKey, /^sa-org-/);
      assert.match(sentKey, IDEMPOTENCY_KEY_REGEX);

      // Invalid caller-supplied keys must fail closed before fetch without leaking the value.
      await assert.rejects(
        () => platformService.createOrganization(payload, { idempotencyKey: 'bad!' }),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 422 &&
          err.code === 'VALIDATION_ERROR' &&
          !err.message.includes('bad!')
      );
      assert.equal(fetchCalls.length, 1);
    });
  });

  test('2. Retry of the same logical request preserves the exact Idempotency-Key (including canonical key order and 401 refresh)', async () => {
    let seq = 0;
    const tracker = new OrganizationCreationAttemptTracker(() => `sa-org-fixed-key-000${++seq}`);
    const { payload } = validateAllCreationSteps(makeValidForm());
    assert.ok(payload);

    const first = tracker.beginAttempt(payload);
    assert.equal(first.reused, false);
    assert.equal(first.rotated, false);
    assert.equal(first.idempotencyKey, 'sa-org-fixed-key-0001');

    // Canonical fingerprint ignores property insertion order.
    const reorderedPayload = Object.fromEntries(
      Object.entries(payload).reverse()
    ) as typeof payload;
    assert.equal(
      canonicalizeOrganizationPayload(payload),
      canonicalizeOrganizationPayload(reorderedPayload)
    );

    tracker.markUncertain();
    const retryAfterTimeout = tracker.beginAttempt(reorderedPayload);
    assert.equal(retryAfterTimeout.reused, true);
    assert.equal(retryAfterTimeout.rotated, false);
    assert.equal(retryAfterTimeout.idempotencyKey, first.idempotencyKey);

    tracker.markAuthPendingRetry();
    const retryAfterAuthRefresh = tracker.beginAttempt(payload);
    assert.equal(retryAfterAuthRefresh.reused, true);
    assert.equal(retryAfterAuthRefresh.idempotencyKey, first.idempotencyKey);

    // Also confirm platformApiClient honors explicit retryOnAuthRefresh: false even with idempotencyKey.
    let refreshCount = 0;
    platformApiClient.configureAuthHandlers({
      refreshSession: async () => {
        refreshCount += 1;
        return { ok: true };
      },
    });
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(
          {
            success: false,
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Access token expired.',
          },
          401
        );
      }) as typeof fetch;

      await assert.rejects(
        () =>
          platformService.createOrganization(payload, {
            idempotencyKey: first.idempotencyKey,
          }),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 401 &&
          err.retrySkipped === true
      );
      assert.equal(refreshCount, 1);
      assert.equal(fetchCalls.length, 1);
      const sentHeaders = (fetchCalls[0].init?.headers ?? {}) as Record<string, string>;
      assert.equal(sentHeaders['Idempotency-Key'], first.idempotencyKey);
    });
  });

  test('3. Intentional new attempt receives a new Idempotency-Key even with identical payload values', () => {
    let seq = 0;
    const tracker = new OrganizationCreationAttemptTracker(() => `sa-org-attempt-000${++seq}`);
    const { payload } = validateAllCreationSteps(makeValidForm());
    assert.ok(payload);

    const attempt1 = tracker.beginAttempt(payload);
    tracker.markCompleted();
    assert.equal(tracker.isCompleted(), true);

    // Starting a new intentional attempt clears prior state (as resetForm does).
    tracker.clearAttempt();
    assert.equal(tracker.isCompleted(), false);

    const attempt2 = tracker.beginAttempt(payload);
    assert.equal(attempt2.reused, false);
    assert.equal(attempt2.rotated, false);
    assert.notEqual(attempt2.idempotencyKey, attempt1.idempotencyKey);
  });

  test('4. Changed payload cannot accidentally reuse the old Idempotency-Key', () => {
    let seq = 0;
    const tracker = new OrganizationCreationAttemptTracker(() => `sa-org-rotate-000${++seq}`);
    const firstPayload = validateAllCreationSteps(makeValidForm()).payload;
    const modifiedPayload = validateAllCreationSteps(
      makeValidForm({ slug: 'cedar-crest-campus-2', name: 'Cedar Crest Academy II' })
    ).payload;
    assert.ok(firstPayload);
    assert.ok(modifiedPayload);

    const first = tracker.beginAttempt(firstPayload);
    tracker.markUncertain();

    assert.equal(tracker.matchesPayload(firstPayload), true);
    assert.equal(tracker.matchesPayload(modifiedPayload), false);

    const next = tracker.beginAttempt(modifiedPayload);
    assert.equal(next.reused, false);
    assert.equal(next.rotated, true);
    assert.notEqual(next.idempotencyKey, first.idempotencyKey);
  });

  test('5. Concurrent submit attempts and post-completion duplicate submits are blocked', () => {
    const hookSource = fs.readFileSync(
      path.join(process.cwd(), 'hooks/usePlatformOrganizationCreation.ts'),
      'utf8'
    );
    assert.match(hookSource, /if\s*\(\s*isSubmittingRef\.current\s*\|\|\s*attemptTrackerRef\.current\.isCompleted\(\)\s*\)\s*\{\s*return null;/);
    assert.match(hookSource, /isSubmittingRef\.current = true;/);
    assert.match(hookSource, /attemptTrackerRef\.current\.markCompleted\(\);/);

    const viewSource = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/OrganizationCreationLiveView.tsx'),
      'utf8'
    );
    assert.match(viewSource, /if\s*\(\s*isSubmitting\s*\|\|\s*mustVerifyOrAcknowledgeBeforeRetry\s*\|\|\s*isSubmissionBlockedByUncertainty\s*\)/);
    assert.match(viewSource, /isLoading=\{isSubmitting\}/);

    // Ensure key generation produces unique valid keys across rapid concurrent calls.
    const keys = new Set(Array.from({ length: 20 }, () => createOrganizationIdempotencyKey()));
    assert.equal(keys.size, 20);
    for (const key of keys) {
      assert.match(key, IDEMPOTENCY_KEY_REGEX);
    }
  });

  test('6. Network timeout and interruption preserve the key with zero automatic retries', async () => {
    let seq = 0;
    const tracker = new OrganizationCreationAttemptTracker(() => `sa-org-timeout-000${++seq}`);
    const { payload } = validateAllCreationSteps(makeValidForm());
    assert.ok(payload);

    const first = tracker.beginAttempt(payload);

    await withPlatformDataSourceMode('api', async () => {
      // Simulate a real request timeout where fetch waits for the AbortController signal.
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              const abortErr = new Error('The operation was aborted.');
              abortErr.name = 'AbortError';
              reject(abortErr);
            },
            { once: true }
          );
        });
      }) as typeof fetch;

      await assert.rejects(
        () =>
          platformService.createOrganization(payload, {
            idempotencyKey: first.idempotencyKey,
            retries: 4,
            timeoutMs: 25,
          }),
        (err: unknown) => {
          const sanitized = sanitizeCreationError(err, {
            activeIdempotencyKey: first.idempotencyKey,
          });
          assert.equal(sanitized.isUncertainOutcome, true);
          assert.equal(sanitized.retryable, false);
          assert.equal(sanitized.message.includes(first.idempotencyKey), false);
          assert.match(sanitized.title, /Timed Out/i);
          return err instanceof PlatformApiError && err.statusCode === 408 && err.code === 'REQUEST_TIMEOUT';
        }
      );

      assert.equal(fetchCalls.length, 1, 'Must never auto-retry on timeout/interruption');
      tracker.markUncertain();
      assert.equal(tracker.hasUncertainAttempt(), true);

      const second = tracker.beginAttempt(payload);
      assert.equal(second.reused, true);
      assert.equal(second.idempotencyKey, first.idempotencyKey);
    });

    // Mid-flight REQUEST_CANCELLED (499) is also treated as uncertain because bytes may have reached the server.
    const cancelledSanitized = sanitizeCreationError(
      new PlatformApiError('Platform request cancelled.', 499, 'REQUEST_CANCELLED'),
      { activeIdempotencyKey: first.idempotencyKey }
    );
    assert.equal(cancelledSanitized.isUncertainOutcome, true);
    assert.match(cancelledSanitized.message, /do not start a new attempt with modified details/i);

    // Real REQUEST_TIMEOUT classification check.
    const timeoutSanitized = sanitizeCreationError(
      new PlatformApiError('Platform request timed out after 30000ms.', 408, 'REQUEST_TIMEOUT'),
      { activeIdempotencyKey: first.idempotencyKey }
    );
    assert.equal(timeoutSanitized.isUncertainOutcome, true);
    assert.match(timeoutSanitized.message, /do not start a new attempt with modified details/i);
  });

  test('7. Uncertain-outcome recovery matches existing organization and preserves key on reconciled retry', async () => {
    const tracker = new OrganizationCreationAttemptTracker(() => 'sa-org-recover-key-0001');
    const { payload } = validateAllCreationSteps(makeValidForm());
    assert.ok(payload);

    const attempt = tracker.beginAttempt(payload);
    tracker.markUncertain();

    // Case A: Organization already committed on backend -> directory match stops duplicate submit.
    const existingMatch = matchCreatedOrganizationInDirectory(
      [
        {
          id: VALID_ORG_ID,
          name: 'Cedar Crest Academy',
          code: 'CEDAR01',
          slug: 'cedar-crest-academy',
          subdomain: 'cedar-crest-academy',
          status: 'onboarding_in_progress',
          lifecycleStatus: 'ONBOARDING_IN_PROGRESS',
          classification: 'combined',
        } as PlatformOrganizationSummaryDto,
      ],
      payload.slug,
      payload.code
    );
    assert.equal(existingMatch?.id, VALID_ORG_ID);

    // Case B: Reconciled retry with unchanged payload sends the exact preserved key.
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(makeValidCreateResponse(), 201, {
          'Idempotency-Replayed': 'true',
        });
      }) as typeof fetch;

      const retryAttempt = tracker.beginAttempt(payload);
      assert.equal(retryAttempt.reused, true);
      assert.equal(retryAttempt.idempotencyKey, attempt.idempotencyKey);

      const res = await platformService.createOrganization(payload, {
        idempotencyKey: retryAttempt.idempotencyKey,
      });
      tracker.markCompleted();

      assert.equal(res.data.organization.id, VALID_ORG_ID);
      assert.equal(res.idempotencyReplayed, true);
      const sentHeaders = (fetchCalls[0].init?.headers ?? {}) as Record<string, string>;
      assert.equal(sentHeaders['Idempotency-Key'], attempt.idempotencyKey);
    });
  });

  test('8. Idempotency replay response is handled as the original successful creation without duplicate UI notifications', async () => {
    const invalidatedPrefixes: string[] = [];
    const unsub = platformQueryInvalidator.subscribe((prefix) => {
      invalidatedPrefixes.push(prefix.join('.'));
    });

    try {
      await withPlatformDataSourceMode('api', async () => {
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          fetchCalls.push({ url: String(input), init });
          return jsonResp(makeValidCreateResponse(), 201, {
            'Idempotency-Replayed': 'true',
          });
        }) as typeof fetch;

        const { payload } = validateAllCreationSteps(makeValidForm());
        assert.ok(payload);

        const res = await platformService.createOrganization(payload, {
          idempotencyKey: 'sa-org-replay-key-0001',
        });
        assert.equal(res.success, true);
        assert.equal(res.idempotencyReplayed, true);
        assert.equal(res.data.organization.id, VALID_ORG_ID);

        const viewModel = mapCreatedOrganizationResult(res.data, {
          idempotencyReplayed: res.idempotencyReplayed,
        });
        assert.equal(viewModel.id, VALID_ORG_ID);
        assert.equal(viewModel.idempotencyReplayed, true);
        assert.equal(viewModel.commercialSubscriptionCreated, false);
        assert.equal(viewModel.subscriptionSetupStatus, 'PENDING_COMMERCIAL_SETUP');
        assert.ok(invalidatedPrefixes.includes(platformQueryKeys.organizations.all.join('.')));
        assert.ok(invalidatedPrefixes.includes(platformQueryKeys.overview().join('.')));
      });
    } finally {
      unsub();
    }

    const viewSource = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/OrganizationCreationLiveView.tsx'),
      'utf8'
    );
    assert.match(viewSource, /idempotency-replayed-badge/);
    assert.match(viewSource, /no duplicate organization was/i);
    assert.equal(viewSource.includes('router.push'), false);
    assert.equal(viewSource.includes('toast('), false);
  });

  test('9. IDEMPOTENCY_KEY_CONFLICT and IDEMPOTENCY_IN_PROGRESS are handled safely', () => {
    const activeKey = 'sa-org-conflict-secret-9999';

    const keyConflict = sanitizeCreationError(
      new PlatformApiError(
        `Idempotency-Key ${activeKey} cannot be reused with a different request payload.`,
        409,
        'IDEMPOTENCY_KEY_CONFLICT'
      ),
      { activeIdempotencyKey: activeKey }
    );
    assert.equal(keyConflict.isConflict, true);
    assert.equal(keyConflict.isIdempotencyKeyConflict, true);
    assert.equal(keyConflict.isIdempotencyInProgress, false);
    assert.equal(keyConflict.isUncertainOutcome, false);
    assert.equal(keyConflict.retryable, false);
    assert.equal(keyConflict.message.includes(activeKey), false);
    assert.match(keyConflict.message, /Organizations Directory/i);

    const inProgress = sanitizeCreationError(
      new PlatformApiError(
        `Duplicate request with ${activeKey} is currently in progress.`,
        409,
        'IDEMPOTENCY_IN_PROGRESS'
      ),
      { activeIdempotencyKey: activeKey }
    );
    assert.equal(inProgress.isConflict, true);
    assert.equal(inProgress.isIdempotencyKeyConflict, false);
    assert.equal(inProgress.isIdempotencyInProgress, true);
    assert.equal(inProgress.isUncertainOutcome, true);
    assert.equal(inProgress.retryable, false);
    assert.equal(inProgress.message.includes(activeKey), false);

    const hookSource = fs.readFileSync(
      path.join(process.cwd(), 'hooks/usePlatformOrganizationCreation.ts'),
      'utf8'
    );
    assert.match(hookSource, /if\s*\(sanitized\.isIdempotencyKeyConflict\)\s*\{\s*attemptTrackerRef\.current\.clearAttempt\(\);/);
    assert.match(hookSource, /else if\s*\(sanitized\.isUncertainOutcome\)\s*\{\s*attemptTrackerRef\.current\.markUncertain\(\);/);
  });

  test('10. Idempotency keys never appear in UI view models, sanitized errors, logs, or browser storage', () => {
    const activeKey = 'sa-org-12345678-abcd-ef01-2345-6789abcdef01';
    const dto = createPlatformOrganizationResponseSchema.parse(
      makeValidCreateResponse().data
    );
    const viewModel = mapCreatedOrganizationResult(dto, { idempotencyReplayed: true });
    assert.equal(JSON.stringify(viewModel).includes(activeKey), false);
    assert.equal('idempotencyKey' in viewModel, false);

    assert.equal(
      scrubIdempotencyKeyLeak(`Header failed: ${activeKey}`, activeKey),
      'Header failed: [REDACTED]'
    );
    assert.equal(
      scrubIdempotencyKeyLeak('Echo sa-org-deadbeef-1111-2222-3333-444455556666'),
      'Echo [REDACTED]'
    );

    const leakedErr = sanitizeCreationError(
      new PlatformApiError(
        `Rejected key ${activeKey}`,
        422,
        'VALIDATION_ERROR',
        { slug: [`Invalid request for key ${activeKey}`] }
      ),
      { activeIdempotencyKey: activeKey }
    );
    assert.equal(leakedErr.message.includes(activeKey), false);
    assert.equal(leakedErr.fieldErrors.slug.includes(activeKey), false);

    const hookSource = fs.readFileSync(
      path.join(process.cwd(), 'hooks/usePlatformOrganizationCreation.ts'),
      'utf8'
    );
    const hookReturnBlock = hookSource.slice(hookSource.lastIndexOf('return {'));
    assert.equal(/\bidempotencyKey\b/i.test(hookReturnBlock), false);
    assert.equal(/\battemptTrackerRef\b/.test(hookReturnBlock), false);

    for (const relPath of [
      'lib/organizations/organizationCreationIdempotency.ts',
      'lib/organizations/organizationCreationMapper.ts',
      'hooks/usePlatformOrganizationCreation.ts',
      'components/organizations/OrganizationCreationLiveView.tsx',
    ]) {
      const source = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
      assert.equal(/console\.(log|info|debug|warn|error)\s*\(/.test(source), false, `${relPath} must not log`);
      assert.equal(/\b(?:localStorage|sessionStorage)\s*[.[]/.test(source), false, `${relPath} must not use browser storage`);
    }
  });

  test('11. commercialSubscriptionCreated: false is represented accurately and distinct from baseline RBAC record', () => {
    const dto = createPlatformOrganizationResponseSchema.parse(
      makeValidCreateResponse().data
    );
    const viewModel = mapCreatedOrganizationResult(dto);

    assert.equal(viewModel.planId, 'plan_standard');
    assert.equal(viewModel.commercialSubscriptionCreated, false);
    assert.equal(viewModel.subscriptionSetup.commercialRecordLabel, 'Not Created');
    assert.equal(viewModel.subscriptionSetup.baselineRecordLabel, 'Baseline Created (RBAC & Entitlements Only)');
    assert.equal(viewModel.subscriptionSetup.isCommerciallyActivated, false);
    assert.equal(viewModel.subscriptionSetup.isTrialing, false);
    assert.equal(viewModel.subscriptionSetup.isPendingCommercialSetup, true);
    assert.match(viewModel.subscriptionSetup.explanation, /plan_standard/);
    assert.match(viewModel.subscriptionSetup.explanation, /no commercial subscription record/i);
  });

  test('12. PENDING_COMMERCIAL_SETUP is displayed distinctly from commercial activation, and confirmed active/trialing require commercialSubscriptionCreated: true', () => {
    assert.deepEqual([...BACKEND_ORG_SUBSCRIPTION_SETUP_STATUSES], [
      'PENDING_COMMERCIAL_SETUP',
      'COMMERCIAL_ACTIVE',
      'TRIALING',
    ]);

    const pending = deriveSubscriptionSetupPresentation({
      commercialSubscriptionCreated: false,
      subscriptionSetupStatus: 'PENDING_COMMERCIAL_SETUP',
      planId: 'plan_standard',
    });
    assert.equal(pending.state, 'pending_setup');
    assert.equal(pending.setupStatusKey, 'PENDING_COMMERCIAL_SETUP');
    assert.equal(pending.statusLabel, 'Pending Commercial Setup');
    assert.equal(pending.badgeVariant, 'warning');
    assert.equal(pending.isCommerciallyActivated, false);
    assert.equal(pending.isTrialing, false);
    assert.equal(/\b(paid|billing-active|commercially activated)\b/i.test(pending.statusLabel), false);

    // Explicit confirmed commercial active
    const active = deriveSubscriptionSetupPresentation({
      commercialSubscriptionCreated: true,
      subscriptionSetupStatus: 'COMMERCIAL_ACTIVE',
      planId: 'plan_pro',
    });
    assert.equal(active.state, 'commercial_active');
    assert.equal(active.isCommerciallyActivated, true);
    assert.equal(active.isTrialing, false);
    assert.equal(active.badgeVariant, 'success');

    // Explicit confirmed trialing (not commercially activated / paid)
    const trialing = deriveSubscriptionSetupPresentation({
      commercialSubscriptionCreated: true,
      subscriptionSetupStatus: 'TRIALING',
      planId: 'plan_standard',
    });
    assert.equal(trialing.state, 'trialing');
    assert.equal(trialing.isCommerciallyActivated, false);
    assert.equal(trialing.isTrialing, true);
    assert.equal(trialing.badgeVariant, 'info');

    // Verify UI never infers commercial activation from tenant_subscriptions.status = ACTIVE.
    const viewSource = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/OrganizationCreationLiveView.tsx'),
      'utf8'
    );
    assert.equal(viewSource.includes('tenant_subscriptions'), false);
    assert.match(viewSource, /Baseline Tenant Provisioning Record/);
    assert.match(viewSource, /Commercial Subscription/);
    assert.match(viewSource, /Subscription Setup Status/);
  });

  test('13. Unexpected and contradictory subscription response values fail safely at both contract and presentation layers', async () => {
    const invalidPayloads = [
      makeValidCreateResponse({ commercialSubscriptionCreated: undefined }),
      makeValidCreateResponse({ commercialSubscriptionCreated: 'false' }),
      makeValidCreateResponse({ subscriptionSetupStatus: 'UNKNOWN_FUTURE_STATUS' }),
      makeValidCreateResponse({ subscriptionSetupStatus: undefined }),
      makeValidCreateResponse({
        commercialSubscriptionCreated: false,
        subscriptionSetupStatus: 'COMMERCIAL_ACTIVE',
      }),
      makeValidCreateResponse({
        commercialSubscriptionCreated: false,
        subscriptionSetupStatus: 'TRIALING',
      }),
    ];

    for (const badResp of invalidPayloads) {
      const parsed = createPlatformOrganizationResponseSchema.safeParse(badResp.data);
      assert.equal(parsed.success, false);
    }

    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async () =>
        jsonResp(
          makeValidCreateResponse({
            commercialSubscriptionCreated: false,
            subscriptionSetupStatus: 'COMMERCIAL_ACTIVE',
          }),
          201
        )) as typeof fetch;

      const { payload } = validateAllCreationSteps(makeValidForm());
      assert.ok(payload);

      await assert.rejects(
        () => platformService.createOrganization(payload),
        (err: unknown) => {
          assert.ok(err instanceof PlatformApiError);
          assert.equal(err.statusCode, 502);
          assert.equal(err.code, 'INVALID_RESPONSE');
          const sanitized = sanitizeCreationError(err);
          assert.equal(sanitized.isUncertainOutcome, true);
          return true;
        }
      );
    });

    // Defense-in-depth at presentation mapper layer for unexpected/unknown values.
    for (const oddInput of [
      { commercialSubscriptionCreated: true, subscriptionSetupStatus: 'UNKNOWN_STATUS' },
      { commercialSubscriptionCreated: false, subscriptionSetupStatus: 'COMMERCIAL_ACTIVE' },
      { commercialSubscriptionCreated: false, subscriptionSetupStatus: 'TRIALING' },
      { commercialSubscriptionCreated: true, subscriptionSetupStatus: 'PENDING_COMMERCIAL_SETUP' },
      { commercialSubscriptionCreated: 'true', subscriptionSetupStatus: 'COMMERCIAL_ACTIVE' },
      { commercialSubscriptionCreated: null, subscriptionSetupStatus: null },
    ]) {
      const pres = deriveSubscriptionSetupPresentation({
        ...oddInput,
        planId: 'plan_standard',
      });
      assert.equal(pres.state, 'unconfirmed');
      assert.equal(pres.isCommerciallyActivated, false);
      assert.equal(pres.isTrialing, false);
      assert.equal(pres.badgeVariant, 'warning');
      assert.match(pres.explanation, /do not treat this organization as paid/i);
    }
  });

  test('14. Step 6 transactional & idempotency notice reflects Phase 87F backend truth without exposing any key', () => {
    const viewSource = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/OrganizationCreationLiveView.tsx'),
      'utf8'
    );
    assert.equal(viewSource.includes('does not use <code>Idempotency-Key</code>'), false);
    assert.equal(viewSource.includes('in separate transactions'), false);
    assert.match(viewSource, /atomically in a single/i);
    assert.match(viewSource, /durable <code>Idempotency-Key<\/code> protection/i);
  });

  test('15. Production mode never falls back to mock organization creation', () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    setPlatformDataSourceOverride('mock');
    assert.equal(getPlatformDataSourceMode(), 'api');

    const pageSource = fs.readFileSync(
      path.join(process.cwd(), 'app/organizations/new/page.tsx'),
      'utf8'
    );
    assert.match(pageSource, /getPlatformDataSourceMode\(\) === 'api'/);
    assert.match(pageSource, /<OrganizationCreationLiveView \/>/);
  });
});
