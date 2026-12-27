import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { platformApiClient } from '@/lib/api/platformApiClient';
import {
  PlatformApiError,
  getPlatformDataSourceMode,
  withPlatformDataSourceMode,
} from '@/lib/api/dataSource';
import { platformService } from '@/lib/api/platformService';
import {
  BACKEND_ORG_INSTITUTION_TYPES,
  createPlatformOrganizationRequestSchema,
  createPlatformOrganizationResponseSchema,
  type CreatePlatformOrganizationRequest,
  type PlatformOrganizationSummaryDto,
  type PlatformPlanDto,
} from '@/lib/api/contracts';
import {
  platformQueryInvalidator,
  platformQueryKeys,
} from '@/lib/api/queryUtils';
import {
  COUNTRY_PRESETS,
  EDUCATION_SYSTEM_PRESETS,
  INITIAL_CREATION_FORM_STATE,
  buildCreateOrganizationPayload,
  defaultCategoriesForInstitutionType,
  mapCreatedOrganizationResult,
  mapPlanDtosToCreationOptions,
  matchCreatedOrganizationInDirectory,
  sanitizeCreationError,
  validateAllCreationSteps,
  validateCreationStep,
  type OrganizationCreationFormState,
} from '@/lib/organizations/organizationCreationMapper';
import { containsInternalErrorLeak } from '@/lib/overview/platformOverviewMapper';
import { evaluatePlatformRouteAccess } from '@/lib/iam/rbac';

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

const VALID_ORG_ID = '01950000-0000-7000-8000-000000000201';
const VALID_CAMPUS_ID = '01950000-0000-7000-8000-000000000202';
const VALID_INVITE_ID = '01950000-0000-7000-8000-000000000203';

function makeValidForm(
  overrides: Partial<OrganizationCreationFormState> = {}
): OrganizationCreationFormState {
  return {
    ...INITIAL_CREATION_FORM_STATE,
    name: 'Oakridge Combined College',
    legalName: 'Oakridge Educational Trust Ltd.',
    code: 'oakridge',
    slug: 'oakridge-college',
    ownershipType: 'PRIVATE',
    initialLifecycleStatus: 'ONBOARDING_IN_PROGRESS',
    institutionType: 'NURSERY_PRIMARY',
    institutionCategories: ['nursery', 'primary'],
    educationSystemCode: 'NIGERIA_6_3_3_4',
    contactEmail: 'Admissions@Oakridge.edu.ng',
    contactPhone: '+234 800 555 1234',
    website: 'https://oakridge.edu.ng',
    country: 'ng',
    stateOrProvince: 'Lagos',
    city: 'Ikeja',
    addressLine1: '12 Unity Road',
    addressLine2: 'Suite 4',
    postalCode: '100271',
    currency: 'ngn',
    timezone: 'Africa/Lagos',
    locale: 'en-NG',
    maxCampuses: '3',
    mainCampusName: 'Ikeja Main Campus',
    mainCampusCode: 'ikeja-main',
    mainCampusCity: 'Ikeja',
    mainCampusStateOrProvince: 'Lagos',
    mainCampusTimezone: 'Africa/Lagos',
    includeOwner: true,
    ownerFirstName: 'Evelyn',
    ownerLastName: 'Vance',
    ownerEmail: 'Owner@Oakridge.edu.ng',
    ownerPhone: '+234 800 555 9999',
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
        name: 'Oakridge Combined College',
        legalName: 'Oakridge Educational Trust Ltd.',
        slug: 'oakridge-college',
        code: 'OAKRIDGE',
        subdomain: 'oakridge-college',
        institutionType: 'NURSERY_PRIMARY',
        ownershipType: 'PRIVATE',
        institutionCategories: ['nursery', 'primary'],
        lifecycleStatus: 'ONBOARDING_IN_PROGRESS',
        country: 'NG',
        currency: 'NGN',
        timezone: 'Africa/Lagos',
        locale: 'en-NG',
        contactEmail: 'admissions@oakridge.edu.ng',
        primaryCampusId: VALID_CAMPUS_ID,
        maxCampuses: 3,
        metadata: { internalSecretNote: 'MUST_NOT_APPEAR_IN_UI_VIEW_MODEL' },
        createdAt: '2026-12-26T10:00:00.000Z',
        updatedAt: '2026-12-26T10:00:00.000Z',
      },
      mainCampus: {
        id: VALID_CAMPUS_ID,
        tenantId: VALID_ORG_ID,
        name: 'Ikeja Main Campus',
        code: 'IKEJA-MAIN',
        type: 'MAIN',
        status: 'ACTIVE',
        isMainCampus: true,
        city: 'Ikeja',
        stateOrProvince: 'Lagos',
        country: 'NG',
        timezone: 'Africa/Lagos',
        currencyCode: 'NGN',
        activatedAt: '2026-12-26T10:00:00.000Z',
        createdAt: '2026-12-26T10:00:00.000Z',
      },
      ownerUserId: '01950000-0000-7000-8000-000000000299',
      rbacProvisioned: true,
      planId: 'plan_standard',
      commercialSubscriptionCreated: false,
      subscriptionSetupStatus: 'PENDING_COMMERCIAL_SETUP',
      ownerInvitationDispatchStatus: 'SENT',
      ownerInvitation: {
        id: VALID_INVITE_ID,
        tenantId: VALID_ORG_ID,
        tenantUserId: '01950000-0000-7000-8000-000000000299',
        membershipId: '01950000-0000-7000-8000-000000000288',
        invitedEmail: 'owner@oakridge.edu.ng',
        status: 'PENDING',
        expiresAt: '2026-12-29T10:00:00.000Z',
        lastSentAt: '2026-12-26T10:00:00.000Z',
        resendCount: 0,
        acceptedAt: null,
        revokedAt: null,
        revocationReason: null,
        createdAt: '2026-12-26T10:00:00.000Z',
        // Simulated unexpected secret leak to verify view-model allowlisting strips it.
        token: 'own_secret_token_should_never_leak',
        tokenHash: 'sha256_hash_should_never_leak',
      },
      ...overrides,
    },
    requestId: 'req-87e-test',
    timestamp: '2026-12-26T10:00:00.000Z',
  };
}

describe('Phase 87E — Super Admin Organization Creation Backend API Integration', () => {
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
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
    platformQueryInvalidator.reset();
  });

  test('1. Successful organization creation uses POST /organizations with cookies and invalidates directory & overview caches', async () => {
    const invalidatedPrefixes: string[] = [];
    const unsub = platformQueryInvalidator.subscribe((prefix) => {
      invalidatedPrefixes.push(prefix.join('.'));
    });

    try {
      await withPlatformDataSourceMode('api', async () => {
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          fetchCalls.push({ url: String(input), init });
          return jsonResp(makeValidCreateResponse(), 201);
        }) as typeof fetch;

        const { payload } = validateAllCreationSteps(makeValidForm());
        assert.ok(payload);

        const res = await platformService.createOrganization(payload);
        assert.equal(res.success, true);
        assert.equal(res.data.organization.id, VALID_ORG_ID);
        assert.equal(res.data.mainCampus.isMainCampus, true);
        assert.equal(res.data.rbacProvisioned, true);
        assert.equal(res.data.planId, 'plan_standard');
        assert.equal(res.data.ownerInvitation?.status, 'PENDING');

        assert.equal(fetchCalls.length, 1);
        assert.equal(fetchCalls[0].init?.method, 'POST');
        assert.equal(fetchCalls[0].init?.credentials, 'include');
        assert.ok(fetchCalls[0].url.endsWith('/organizations'));
        assert.ok(invalidatedPrefixes.includes(platformQueryKeys.organizations.all.join('.')));
        assert.ok(invalidatedPrefixes.includes(platformQueryKeys.overview().join('.')));
      });
    } finally {
      unsub();
    }
  });

  test('2. Correct API request payload normalizes casing and excludes unsupported legacy mock fields', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(makeValidCreateResponse(), 201);
      }) as typeof fetch;

      const { isValid, payload } = validateAllCreationSteps(makeValidForm());
      assert.equal(isValid, true);
      assert.ok(payload);

      await platformService.createOrganization(payload);
      const sent = JSON.parse(String(fetchCalls[0].init?.body)) as Record<string, unknown>;

      assert.equal(sent.code, 'OAKRIDGE');
      assert.equal(sent.slug, 'oakridge-college');
      assert.equal(sent.country, 'NG');
      assert.equal(sent.currency, 'NGN');
      assert.equal(sent.contactEmail, 'admissions@oakridge.edu.ng');
      assert.equal(sent.planCode, 'plan_standard');
      assert.equal(sent.maxCampuses, 3);
      assert.equal((sent.mainCampus as Record<string, unknown>).code, 'IKEJA-MAIN');
      assert.equal((sent.ownerUser as Record<string, unknown>).email, 'owner@oakridge.edu.ng');

      // Unsupported mock fields must NEVER appear in the request payload
      for (const forbiddenKey of [
        'subdomain',
        'billingCycle',
        'startTrial',
        'notes',
        'academicYearStartMonth',
        'classification',
        'initialCampus',
        'administrator',
        'technicalConfig',
        'planId',
      ]) {
        assert.equal(forbiddenKey in sent, false, `Unexpected key sent: ${forbiddenKey}`);
      }
      assert.equal(
        'studentCapacity' in (sent.mainCampus as Record<string, unknown>),
        false
      );
      assert.equal(
        'roleTitle' in (sent.ownerUser as Record<string, unknown>),
        false
      );
    });
  });

  test('3. Request schema validation enforces strict backend constraints and rejects unknown fields', async () => {
    const badSlug = createPlatformOrganizationRequestSchema.safeParse({
      name: 'Valid School',
      slug: 'ab', // min 3 in backend
      code: 'VS',
      institutionType: 'PRIMARY',
      country: 'NG',
      contactEmail: 'info@valid.edu',
    });
    assert.equal(badSlug.success, false);

    const badCountry = createPlatformOrganizationRequestSchema.safeParse({
      name: 'Valid School',
      slug: 'valid-school',
      code: 'VS',
      institutionType: 'PRIMARY',
      country: 'Nigeria', // must be ISO-2
      contactEmail: 'info@valid.edu',
    });
    assert.equal(badCountry.success, false);

    const badTz = createPlatformOrganizationRequestSchema.safeParse({
      name: 'Valid School',
      slug: 'valid-school',
      code: 'VS',
      institutionType: 'PRIMARY',
      country: 'NG',
      timezone: 'Mars/Olympus',
      contactEmail: 'info@valid.edu',
    });
    assert.equal(badTz.success, false);

    const badWebsite = createPlatformOrganizationRequestSchema.safeParse({
      name: 'Valid School',
      slug: 'valid-school',
      code: 'VS',
      institutionType: 'PRIMARY',
      country: 'NG',
      website: 'javascript:alert(1)',
      contactEmail: 'info@valid.edu',
    });
    assert.equal(badWebsite.success, false);

    const extraField = createPlatformOrganizationRequestSchema.safeParse({
      name: 'Valid School',
      slug: 'valid-school',
      code: 'VS',
      institutionType: 'PRIMARY',
      country: 'NG',
      contactEmail: 'info@valid.edu',
      billingCycle: 'ANNUAL',
    });
    assert.equal(extraField.success, false);

    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(makeValidCreateResponse(), 201);
      }) as typeof fetch;

      await assert.rejects(
        () =>
          platformService.createOrganization({
            name: 'Valid School',
            slug: 'INVALID SLUG',
            code: 'VS',
            institutionType: 'PRIMARY',
            country: 'NG',
            contactEmail: 'info@valid.edu',
          } as CreatePlatformOrganizationRequest),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 422 &&
          err.code === 'VALIDATION_ERROR'
      );
      assert.equal(fetchCalls.length, 0, 'Invalid payload must never trigger fetch');
    });
  });

  test('4. Response schema validation enforces canonical IDs and tenantId consistency', () => {
    const valid = createPlatformOrganizationResponseSchema.safeParse(
      (makeValidCreateResponse().data as Record<string, unknown>)
    );
    assert.equal(valid.success, true);

    const mismatchedCampus = createPlatformOrganizationResponseSchema.safeParse(
      (makeValidCreateResponse({
        mainCampus: {
          id: VALID_CAMPUS_ID,
          tenantId: '01950000-0000-7000-8000-000000009999',
          name: 'Wrong Tenant Campus',
          code: 'MAIN',
          status: 'ACTIVE',
          isMainCampus: true,
        },
      }).data as Record<string, unknown>)
    );
    assert.equal(mismatchedCampus.success, false);

    const mismatchedInvite = createPlatformOrganizationResponseSchema.safeParse(
      (makeValidCreateResponse({
        ownerInvitation: {
          id: VALID_INVITE_ID,
          tenantId: '01950000-0000-7000-8000-000000008888',
          invitedEmail: 'owner@oakridge.edu.ng',
          status: 'PENDING',
          expiresAt: '2026-12-29T10:00:00.000Z',
          lastSentAt: '2026-12-26T10:00:00.000Z',
          resendCount: 0,
          createdAt: '2026-12-26T10:00:00.000Z',
        },
      }).data as Record<string, unknown>)
    );
    assert.equal(mismatchedInvite.success, false);
  });

  test('5. Required-field and cross-field validation across steps', () => {
    const step1Errors = validateCreationStep(1, INITIAL_CREATION_FORM_STATE);
    assert.ok(step1Errors.name);
    assert.ok(step1Errors.code);
    assert.ok(step1Errors.slug);

    const step3Errors = validateCreationStep(3, {
      ...INITIAL_CREATION_FORM_STATE,
      country: '',
      contactEmail: '',
    });
    assert.ok(step3Errors.country);
    assert.ok(step3Errors.contactEmail);

    // Cross-field: includeOwner=true requires first name, last name, email
    const step5OwnerErrors = validateCreationStep(5, {
      ...INITIAL_CREATION_FORM_STATE,
      includeOwner: true,
    });
    assert.ok(step5OwnerErrors.ownerFirstName);
    assert.ok(step5OwnerErrors.ownerLastName);
    assert.ok(step5OwnerErrors.ownerEmail);

    // When includeOwner=false, owner fields are not required
    const step5SkippedErrors = validateCreationStep(5, {
      ...INITIAL_CREATION_FORM_STATE,
      includeOwner: false,
    });
    assert.equal(Object.keys(step5SkippedErrors).length, 0);
  });

  test('6. Institution type, categories, country/education presets, and plan ID mapping match backend truth', () => {
    assert.deepEqual(
      [...BACKEND_ORG_INSTITUTION_TYPES],
      [
        'NURSERY',
        'PRIMARY',
        'NURSERY_PRIMARY',
        'SECONDARY',
        'COMBINED',
        'COLLEGE',
        'VOCATIONAL',
        'INTERNATIONAL',
      ]
    );
    assert.deepEqual(defaultCategoriesForInstitutionType('NURSERY_PRIMARY'), [
      'nursery',
      'primary',
    ]);
    assert.deepEqual(defaultCategoriesForInstitutionType('COLLEGE'), ['college']);
    assert.ok(COUNTRY_PRESETS.some((c) => c.code === 'NG' && c.defaultCurrency === 'NGN'));
    assert.ok(EDUCATION_SYSTEM_PRESETS.some((e) => e.code === 'NIGERIA_6_3_3_4'));

    const plans = [
      {
        id: 'plan_standard',
        code: 'STANDARD',
        name: 'Standard Plan',
        tier: 'standard',
        backendTier: 'standard',
        status: 'published',
        backendStatus: 'ACTIVE',
        priceMonthly: 120000,
        priceAnnual: 1200000,
        currency: 'NGN',
        maxStudents: 1500,
        maxStaff: 150,
        maxCampuses: 3,
        includedModuleIds: [],
        isActive: true,
      },
      {
        id: 'plan_retired',
        code: 'RETIRED',
        name: 'Old Plan',
        tier: 'custom',
        backendTier: 'custom',
        status: 'deprecated',
        backendStatus: 'RETIRED',
        priceMonthly: 0,
        priceAnnual: 0,
        currency: 'NGN',
        maxStudents: 100,
        maxStaff: 10,
        maxCampuses: 1,
        includedModuleIds: [],
        isActive: false,
      },
    ] as PlatformPlanDto[];

    const options = mapPlanDtosToCreationOptions(plans);
    assert.equal(options.length, 1);
    assert.equal(options[0].id, 'plan_standard');
    assert.equal(options[0].maxCampuses, 3);
  });

  test('7. Optional fields are omitted cleanly (never empty strings) when blank or skipped', () => {
    const minimalForm: OrganizationCreationFormState = {
      ...INITIAL_CREATION_FORM_STATE,
      name: 'Minimal School',
      code: 'min01',
      slug: 'minimal-school',
      institutionType: 'PRIMARY',
      institutionCategories: [],
      educationSystemCode: '',
      contactEmail: 'admin@minimal.edu',
      contactPhone: '',
      website: '',
      country: 'US',
      stateOrProvince: '',
      city: '',
      addressLine1: '',
      addressLine2: '',
      postalCode: '',
      currency: '',
      timezone: '',
      locale: '',
      maxCampuses: '',
      mainCampusName: '',
      mainCampusCode: '',
      mainCampusCity: '',
      mainCampusStateOrProvince: '',
      mainCampusTimezone: '',
      includeOwner: false,
      planCode: '',
    };

    const { rawPayload, parsed } = buildCreateOrganizationPayload(minimalForm);
    assert.equal(parsed.success, true);
    for (const omitted of [
      'legalName',
      'institutionCategories',
      'educationSystemCode',
      'contactPhone',
      'website',
      'stateOrProvince',
      'city',
      'addressLine1',
      'addressLine2',
      'postalCode',
      'currency',
      'timezone',
      'locale',
      'maxCampuses',
      'mainCampus',
      'ownerUser',
      'planCode',
    ]) {
      assert.equal(omitted in rawPayload, false, `Expected ${omitted} to be omitted`);
    }
  });

  test('8. Backend 422 validation errors map nested field keys safely and scrub leaks', () => {
    const apiErr = new PlatformApiError(
      'Validation failed for organization request.',
      422,
      'VALIDATION_ERROR',
      {
        'ownerUser.email': ['Enter a valid owner email.'],
        'mainCampus.code': ['Campus code invalid.'],
        slug: ['SELECT * FROM organizations WHERE password_pepper = secret'],
      }
    );

    const sanitized = sanitizeCreationError(apiErr);
    assert.equal(sanitized.isValidation, true);
    assert.equal(sanitized.isUncertainOutcome, false);
    assert.equal(sanitized.retryable, false);
    assert.equal(sanitized.fieldErrors.ownerEmail, 'Enter a valid owner email.');
    assert.equal(sanitized.fieldErrors.mainCampusCode, 'Campus code invalid.');
    assert.equal(containsInternalErrorLeak(sanitized.fieldErrors.slug), false);
  });

  test('9. Duplicate organization and suspended-owner 409 conflicts are non-uncertain and mapped clearly', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: false,
            statusCode: 409,
            error: 'Conflict',
            code: 'CONFLICT',
            message: 'An organization with slug "oakridge-college" or code "OAKRIDGE" already exists.',
            timestamp: '2026-12-26T10:00:00.000Z',
          },
          409
        )) as typeof fetch;

      const { payload } = validateAllCreationSteps(makeValidForm());
      assert.ok(payload);

      try {
        await platformService.createOrganization(payload);
        assert.fail('Expected 409 conflict error');
      } catch (err) {
        const sanitized = sanitizeCreationError(err);
        assert.equal(sanitized.isConflict, true);
        assert.equal(sanitized.isUncertainOutcome, false);
        assert.equal(sanitized.retryable, false);
        assert.ok(sanitized.fieldErrors.slug);
        assert.ok(sanitized.fieldErrors.code);
      }

      const ownerConflict = sanitizeCreationError(
        new PlatformApiError(
          'Cannot provision organization owner using a SUSPENDED account.',
          409,
          'CONFLICT'
        )
      );
      assert.equal(ownerConflict.isConflict, true);
      assert.ok(ownerConflict.fieldErrors.ownerEmail);
    });
  });

  test('10. Unauthorized user (unauthenticated) is denied on /organizations/new and 401 handled cleanly', async () => {
    const decision = evaluatePlatformRouteAccess(null, '/organizations/new');
    assert.equal(decision.allowed, false);
    assert.equal(decision.reason, 'UNAUTHENTICATED');

    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: false,
            statusCode: 401,
            error: 'Unauthorized',
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Authentication required.',
            timestamp: '2026-12-26T10:00:00.000Z',
          },
          401
        )) as typeof fetch;

      const { payload } = validateAllCreationSteps(makeValidForm());
      assert.ok(payload);

      try {
        await platformService.createOrganization(payload);
        assert.fail('Expected 401');
      } catch (err) {
        const sanitized = sanitizeCreationError(err);
        assert.equal(sanitized.isUnauthorized, true);
        assert.equal(sanitized.isUncertainOutcome, false);
      }
    });
  });

  test('11. Authenticated user without organizations.create is denied route access and 403 error is non-uncertain', () => {
    const readOnlyCtx = {
      user: {
        id: 'op-readonly',
        name: 'Viewer',
        role: 'support_agent',
        status: 'ACTIVE',
      },
      primaryRole: 'support_agent',
      permissions: ['organizations.read', 'billing.subscriptions.read'],
    };
    const denied = evaluatePlatformRouteAccess(readOnlyCtx, '/organizations/new');
    assert.equal(denied.allowed, false);
    assert.equal(denied.reason, 'INSUFFICIENT_PERMISSION');

    const allowedCtx = {
      ...readOnlyCtx,
      permissions: ['organizations.read', 'organizations.create'],
    };
    const allowed = evaluatePlatformRouteAccess(allowedCtx, '/organizations/new');
    assert.equal(allowed.allowed, true);

    const sanitized403 = sanitizeCreationError(
      new PlatformApiError('Forbidden', 403, 'INSUFFICIENT_PERMISSION')
    );
    assert.equal(sanitized403.isForbidden, true);
    assert.equal(sanitized403.isUncertainOutcome, false);
    assert.match(sanitized403.message, /organizations\.create/);
  });

  test('12. Expired session refreshes ONCE without auto-replaying non-idempotent POST creation', async () => {
    let refreshCalls = 0;
    platformApiClient.configureAuthHandlers({
      refreshSession: async () => {
        refreshCalls += 1;
        return { ok: true };
      },
    });

    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(
          {
            success: false,
            statusCode: 401,
            error: 'Unauthorized',
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Access token expired.',
            timestamp: '2026-12-26T10:00:00.000Z',
          },
          401
        );
      }) as typeof fetch;

      const { payload } = validateAllCreationSteps(makeValidForm());
      assert.ok(payload);

      try {
        await platformService.createOrganization(payload);
        assert.fail('Expected retrySkipped 401 error');
      } catch (err) {
        assert.equal(refreshCalls, 1);
        assert.equal(fetchCalls.length, 1, 'POST must NOT auto-replay after refresh');
        const sanitized = sanitizeCreationError(err);
        assert.equal(sanitized.isUnauthorized, true);
        assert.equal(sanitized.retrySkipped, true);
        assert.equal(sanitized.isUncertainOutcome, false);
      }
    });
  });

  test('13. Network timeout, 5xx, and network drop produce uncertain outcome with zero auto-retry and safe match recovery', async () => {
    for (const simulatedError of [
      new PlatformApiError('Timed out', 408, 'REQUEST_TIMEOUT'),
      new PlatformApiError('Network down', 503, 'NETWORK_ERROR'),
      new PlatformApiError('Internal error', 500, 'INTERNAL_SERVER_ERROR'),
    ]) {
      const sanitized = sanitizeCreationError(simulatedError);
      assert.equal(sanitized.isUncertainOutcome, true);
      assert.equal(sanitized.retryable, false);
    }

    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;

      const { payload } = validateAllCreationSteps(makeValidForm());
      assert.ok(payload);

      try {
        await platformService.createOrganization(payload, { retries: 3 });
        assert.fail('Expected network error');
      } catch (err) {
        assert.equal(fetchCalls.length, 1, 'Non-idempotent POST must never auto-retry');
        const sanitized = sanitizeCreationError(err);
        assert.equal(sanitized.isUncertainOutcome, true);
      }
    });

    const match = matchCreatedOrganizationInDirectory(
      [
        {
          id: VALID_ORG_ID,
          name: 'Oakridge Combined College',
          code: 'OAKRIDGE',
          slug: 'oakridge-college',
          subdomain: 'oakridge-college',
          status: 'onboarding_in_progress',
          lifecycleStatus: 'ONBOARDING_IN_PROGRESS',
          classification: 'combined',
        } as PlatformOrganizationSummaryDto,
      ],
      'oakridge-college',
      'OTHER'
    );
    assert.equal(match?.id, VALID_ORG_ID);
  });

  test('14. Double-submission protection transmits validated Idempotency-Key, uses attempt tracker, mutex ref, and disabled submit state', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(makeValidCreateResponse(), 201);
      }) as typeof fetch;

      const { payload } = validateAllCreationSteps(makeValidForm());
      assert.ok(payload);

      // Caller-supplied valid Idempotency-Key is preserved and transmitted verbatim
      // to the Phase 87F durable idempotency endpoint.
      await platformService.createOrganization(payload, {
        idempotencyKey: 'sa-org-explicit-key-1234',
      });
      const headers = (fetchCalls[0].init?.headers ?? {}) as Record<string, string>;
      assert.equal(headers['Idempotency-Key'], 'sa-org-explicit-key-1234');
    });

    const hookSource = fs.readFileSync(
      path.join(process.cwd(), 'hooks/usePlatformOrganizationCreation.ts'),
      'utf8'
    );
    assert.match(hookSource, /isSubmittingRef\.current/);
    assert.match(hookSource, /attemptTrackerRef\.current\.beginAttempt/);
    assert.match(hookSource, /attemptTrackerRef\.current\.isCompleted\(\)/);
    assert.match(hookSource, /uncertainOutcome && !uncertainOutcome\.retryAcknowledged/);

    const viewSource = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/OrganizationCreationLiveView.tsx'),
      'utf8'
    );
    assert.match(viewSource, /data-testid="submit-create-org-button"/);
    assert.match(viewSource, /mustVerifyOrAcknowledgeBeforeRetry/);
  });

  test('15. Invalid or incomplete 201 backend response fails closed as 502 uncertain outcome', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: true,
            data: {
              organization: { id: 'not-a-valid-uuid', name: 'Bad Org' },
            },
            timestamp: '2026-12-26T10:00:00.000Z',
          },
          201
        )) as typeof fetch;

      const { payload } = validateAllCreationSteps(makeValidForm());
      assert.ok(payload);

      try {
        await platformService.createOrganization(payload);
        assert.fail('Expected INVALID_RESPONSE error');
      } catch (err) {
        assert.ok(err instanceof PlatformApiError);
        assert.equal(err.statusCode, 502);
        assert.equal(err.code, 'INVALID_RESPONSE');
        const sanitized = sanitizeCreationError(err);
        assert.equal(sanitized.isInvalidResponse, true);
        assert.equal(sanitized.isUncertainOutcome, true);
      }
    });
  });

  test('16. Safe navigation uses validated canonical backend organization ID and aligned subscription status UI', () => {
    const validated = createPlatformOrganizationResponseSchema.parse(
      makeValidCreateResponse().data
    );
    const viewModel = mapCreatedOrganizationResult(validated);
    assert.equal(viewModel.id, VALID_ORG_ID);
    assert.equal(viewModel.mainCampus.id, VALID_CAMPUS_ID);
    assert.equal(viewModel.rbacProvisioned, true);
    assert.equal(viewModel.planId, 'plan_standard');
    assert.equal(viewModel.commercialSubscriptionCreated, false);
    assert.equal(viewModel.subscriptionSetupStatus, 'PENDING_COMMERCIAL_SETUP');
    assert.equal(viewModel.subscriptionSetup.state, 'pending_setup');
    assert.equal(viewModel.subscriptionSetup.commercialRecordLabel, 'Not Created');
    assert.equal(viewModel.subscriptionSetup.statusLabel, 'Pending Commercial Setup');
    assert.equal(viewModel.ownerInvitation?.status, 'PENDING');

    const viewSource = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/OrganizationCreationLiveView.tsx'),
      'utf8'
    );
    assert.match(viewSource, /\/organizations\/\$\{encodeURIComponent\(createdResult\.id\)\}/);
    assert.match(viewSource, /Unconfirmed \(Async\)/);
    assert.match(viewSource, /data-testid="commercial-subscription-badge"/);
    assert.match(viewSource, /data-testid="subscription-setup-status-badge"/);
    assert.match(viewSource, /data-testid="subscription-setup-disclosure"/);
    assert.match(viewSource, /Not Started/);
  });

  test('17. Production NODE_ENV strictly enforces API data source mode', () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    assert.equal(getPlatformDataSourceMode(), 'api');
  });

  test('18. Live creation view and hook contain zero mock store calls or localStorage PII persistence', () => {
    const pageSource = fs.readFileSync(
      path.join(process.cwd(), 'app/organizations/new/page.tsx'),
      'utf8'
    );
    assert.match(pageSource, /getPlatformDataSourceMode\(\) === 'api'/);
    assert.match(pageSource, /<OrganizationCreationLiveView \/>/);

    for (const relPath of [
      'components/organizations/OrganizationCreationLiveView.tsx',
      'hooks/usePlatformOrganizationCreation.ts',
      'lib/organizations/organizationCreationMapper.ts',
    ]) {
      const source = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
      assert.equal(source.includes('usePlatformStore'), false, `${relPath} uses mock store`);
      assert.equal(source.includes('platformStore'), false, `${relPath} references platformStore`);
      assert.equal(/\b(?:localStorage|sessionStorage)\s*[.[]/.test(source), false, `${relPath} persists PII to browser storage`);
      assert.equal(/\bwindow\.(?:localStorage|sessionStorage)\b/.test(source), false, `${relPath} accesses window storage`);
    }
  });

  test('19. Tenant identity headers (X-Tenant-ID / X-Organization-ID) are rejected before fetch', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(makeValidCreateResponse(), 201);
      }) as typeof fetch;

      const { payload } = validateAllCreationSteps(makeValidForm());
      assert.ok(payload);

      await assert.rejects(
        () =>
          platformService.createOrganization(payload, {
            headers: { 'X-Tenant-ID': VALID_ORG_ID },
          }),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 403 &&
          err.code === 'PLATFORM_CONTEXT_FORBIDDEN'
      );
      await assert.rejects(
        () =>
          platformService.createOrganization(payload, {
            headers: { 'X-Organization-ID': VALID_ORG_ID },
          }),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 403 &&
          err.code === 'PLATFORM_CONTEXT_FORBIDDEN'
      );
      assert.equal(fetchCalls.length, 0);
    });
  });

  test('20. No sensitive tokens, hashes, metadata, internal errors, or console logs leak in live flow', () => {
    const validated = createPlatformOrganizationResponseSchema.parse(
      makeValidCreateResponse().data
    );
    const viewModel = mapCreatedOrganizationResult(validated);
    const serialized = JSON.stringify(viewModel);

    assert.equal(serialized.includes('own_secret_token_should_never_leak'), false);
    assert.equal(serialized.includes('sha256_hash_should_never_leak'), false);
    assert.equal(serialized.includes('MUST_NOT_APPEAR_IN_UI_VIEW_MODEL'), false);
    assert.equal(serialized.includes('tokenHash'), false);

    const leaked = sanitizeCreationError(
      new PlatformApiError(
        'pg_connect postgresql://sms:secret@localhost:5432/sms jwt_secret=abc at foo (bar.ts:10:2)',
        500,
        'INTERNAL_SERVER_ERROR'
      )
    );
    assert.equal(containsInternalErrorLeak(leaked.message), false);

    for (const relPath of [
      'components/organizations/OrganizationCreationLiveView.tsx',
      'hooks/usePlatformOrganizationCreation.ts',
      'lib/organizations/organizationCreationMapper.ts',
    ]) {
      const source = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
      assert.equal(/console\.(log|info|debug|warn|error)\s*\(/.test(source), false, `${relPath} must not log form data`);
    }
  });
});
