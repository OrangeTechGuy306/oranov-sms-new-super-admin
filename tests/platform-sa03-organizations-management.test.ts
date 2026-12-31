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
  platformQueryInvalidator,
  platformQueryKeys,
} from '@/lib/api/queryUtils';
import {
  ALLOWED_ORGANIZATION_LIFECYCLE_TRANSITIONS,
  buildCreateCampusPayload,
  buildOrganizationMetadataPatch,
  buildRegistrationDecisionPayload,
  buildRegistrationReviewUpsertPayload,
  getAllowedLifecycleTransitions,
  isPreActivationLifecycleStatus,
  sanitizeOrganizationMutationError,
  validateLifecycleTransitionForm,
  type OrganizationMetadataEditForm,
} from '@/lib/organizations/organizationManagement';
import { containsInternalErrorLeak } from '@/lib/overview/platformOverviewMapper';

const ORG_ID = '01950000-0000-7000-8000-000000000101';
const CAMPUS_ID = '01950000-0000-7000-8000-000000000301';
const REVIEW_ID = '01950000-0000-7000-8000-000000000501';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function getHeader(headers: HeadersInit | undefined, name: string): string | null {
  if (!headers) return null;
  const h = new Headers(headers);
  return h.get(name);
}

const SAMPLE_ORG_ROW = {
  id: ORG_ID,
  name: 'Crestview Academy',
  code: 'CREST',
  slug: 'crestview-academy',
  lifecycleStatus: 'ACTIVE',
  lifecycleReason: 'Approved',
  institutionType: 'COMBINED',
  country: 'NG',
  currency: 'NGN',
  timezone: 'Africa/Lagos',
  contactEmail: 'admin@crestview.edu.ng',
  contactPhone: '+2348012345678',
  website: 'https://crestview.edu.ng',
  updatedAt: '2026-12-30T12:00:00.000Z',
};

const SAMPLE_EDIT_INITIAL: OrganizationMetadataEditForm = {
  name: 'Crestview Academy',
  institutionType: 'COMBINED',
  country: 'NG',
  currency: 'NGN',
  timezone: 'Africa/Lagos',
  contactEmail: 'admin@crestview.edu.ng',
  contactPhone: '+2348012345678',
  website: 'https://crestview.edu.ng',
};

describe('Phase SA-03 — Organization Registration & Management Integration', () => {
  const originalFetch = globalThis.fetch;
  const originalDocument = (globalThis as { document?: unknown }).document;
  let fetchCalls: Array<{ url: string; init?: RequestInit }> = [];

  beforeEach(() => {
    fetchCalls = [];
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
    platformQueryInvalidator.reset();
    (globalThis as { document?: { cookie: string } }).document = {
      cookie: 'sms_platform_csrf=csrf-token-value-1234567890',
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
    platformQueryInvalidator.reset();
  });

  // -------------------------------------------------------------------------
  // 1. Registration Reviews Query Contract Fix (Strict Backend Schema)
  // -------------------------------------------------------------------------
  test('1. listRegistrationReviews omits page/limit (backend strict query) and forwards status/tenantId', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp({
          success: true,
          data: { items: [] },
          timestamp: '2026-12-30T12:00:00.000Z',
        });
      }) as typeof fetch;

      await platformService.listRegistrationReviews({
        tenantId: ORG_ID,
        status: 'PENDING',
      });

      assert.equal(fetchCalls.length, 1);
      const url = new URL(fetchCalls[0].url, 'http://localhost:3001');
      assert.equal(url.pathname, '/api/platform/v1/registrations');
      assert.equal(url.searchParams.get('tenantId'), ORG_ID);
      assert.equal(url.searchParams.get('status'), 'PENDING');
      assert.equal(url.searchParams.has('page'), false);
      assert.equal(url.searchParams.has('limit'), false);
      assert.equal(getHeader(fetchCalls[0].init?.headers, 'X-CSRF-Token'), null);
    });
  });

  // -------------------------------------------------------------------------
  // 2. Organization Metadata Patch Builder & Service
  // -------------------------------------------------------------------------
  test('2. buildOrganizationMetadataPatch emits minimal changed diff and converts cleared nullable fields to null', () => {
    const unchanged = buildOrganizationMetadataPatch(
      SAMPLE_EDIT_INITIAL,
      SAMPLE_EDIT_INITIAL
    );
    assert.equal(unchanged.changedKeys.length, 0);
    assert.equal(unchanged.patch, null);

    const changed = buildOrganizationMetadataPatch(SAMPLE_EDIT_INITIAL, {
      ...SAMPLE_EDIT_INITIAL,
      name: '  Crestview International  ',
      country: 'gh',
      currency: 'ghs',
      contactPhone: '',
      website: '   ',
    });
    assert.deepEqual(changed.fieldErrors, {});
    assert.deepEqual(changed.patch, {
      name: 'Crestview International',
      country: 'GH',
      currency: 'GHS',
      contactPhone: null,
      website: null,
    });

    const invalid = buildOrganizationMetadataPatch(SAMPLE_EDIT_INITIAL, {
      ...SAMPLE_EDIT_INITIAL,
      website: 'javascript:alert(1)',
      country: 'NIG',
      currency: 'NG',
      contactEmail: 'not-an-email',
      name: 'A',
    });
    assert.equal(invalid.patch, null);
    assert.ok(invalid.fieldErrors.website);
    assert.ok(invalid.fieldErrors.country);
    assert.ok(invalid.fieldErrors.currency);
    assert.ok(invalid.fieldErrors.contactEmail);
    assert.ok(invalid.fieldErrors.name);
  });

  test('3. updateOrganizationMetadata sends PATCH with X-CSRF-Token, invalidates caches, and rejects unknown fields', async () => {
    await withPlatformDataSourceMode('api', async () => {
      const invalidated: string[] = [];
      platformQueryInvalidator.subscribe((prefix) => {
        invalidated.push(JSON.stringify(prefix));
      });

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp({
          success: true,
          data: { ...SAMPLE_ORG_ROW, name: 'Crestview Updated' },
          timestamp: '2026-12-30T12:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformService.updateOrganizationMetadata(ORG_ID, {
        name: 'Crestview Updated',
      });

      assert.equal(res.data.name, 'Crestview Updated');
      assert.equal(fetchCalls.length, 1);
      assert.equal(fetchCalls[0].init?.method, 'PATCH');
      assert.ok(fetchCalls[0].url.endsWith(`/tenants/${ORG_ID}`));
      assert.equal(
        getHeader(fetchCalls[0].init?.headers, 'X-CSRF-Token'),
        'csrf-token-value-1234567890'
      );
      assert.deepEqual(JSON.parse(String(fetchCalls[0].init?.body)), {
        name: 'Crestview Updated',
      });
      assert.ok(
        invalidated.includes(
          JSON.stringify(platformQueryKeys.organizations.detail(ORG_ID))
        )
      );
      assert.ok(
        invalidated.includes(JSON.stringify(platformQueryKeys.organizations.all))
      );

      // Strict schema rejects immutable field injection
      await assert.rejects(
        () =>
          platformService.updateOrganizationMetadata(ORG_ID, {
            name: 'Valid Name',
            code: 'HACKED',
          } as unknown as { name: string }),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 422
      );
    });
  });

  // -------------------------------------------------------------------------
  // 3. Lifecycle Transitions
  // -------------------------------------------------------------------------
  test('4. Lifecycle transition graph matches backend 12-state matrix and flags high-impact states', () => {
    assert.equal(Object.keys(ALLOWED_ORGANIZATION_LIFECYCLE_TRANSITIONS).length, 12);
    assert.deepEqual(getAllowedLifecycleTransitions('CLOSED'), []);
    assert.deepEqual(
      getAllowedLifecycleTransitions('ACTIVE').map((t) => t.targetStatus),
      ['SUSPENDED', 'CANCELLATION_PENDING', 'ARCHIVED']
    );
    assert.equal(
      getAllowedLifecycleTransitions('ACTIVE').find((t) => t.targetStatus === 'SUSPENDED')
        ?.requiresConfirmationCheck,
      true
    );
    assert.equal(
      getAllowedLifecycleTransitions('CANCELLED').find((t) => t.targetStatus === 'CLOSED')
        ?.requiresConfirmationCheck,
      true
    );
    assert.equal(isPreActivationLifecycleStatus('DRAFT'), true);
    assert.equal(isPreActivationLifecycleStatus('ONBOARDING_IN_PROGRESS'), true);
    assert.equal(isPreActivationLifecycleStatus('ACTIVE'), false);
    assert.equal(isPreActivationLifecycleStatus('SUSPENDED'), false);

    const shortReason = validateLifecycleTransitionForm({
      targetStatus: 'SUSPENDED',
      reason: 'no',
    });
    assert.equal(shortReason.payload, null);
    assert.ok(shortReason.fieldErrors.reason);

    const validScheduled = validateLifecycleTransitionForm({
      targetStatus: 'CANCELLATION_PENDING',
      reason: 'Institution requested end-of-term cancellation',
      effectiveAtLocal: '2027-01-15T10:30',
    });
    assert.ok(validScheduled.payload);
    assert.equal(validScheduled.payload?.targetStatus, 'CANCELLATION_PENDING');
    assert.ok(validScheduled.payload?.effectiveAt?.endsWith('Z'));
  });

  test('5. transitionOrganizationLifecycle sends POST with CSRF, handles 409 conflict without local state drift', async () => {
    await withPlatformDataSourceMode('api', async () => {
      const invalidated: string[] = [];
      platformQueryInvalidator.subscribe((prefix) => {
        invalidated.push(JSON.stringify(prefix));
      });

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp({
          success: true,
          data: { ...SAMPLE_ORG_ROW, lifecycleStatus: 'SUSPENDED' },
          timestamp: '2026-12-30T12:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformService.transitionOrganizationLifecycle(ORG_ID, {
        targetStatus: 'SUSPENDED',
        reason: 'Overdue balance beyond grace period',
      });
      assert.equal(res.data.lifecycleStatus, 'SUSPENDED');
      assert.equal(fetchCalls[0].init?.method, 'POST');
      assert.ok(
        fetchCalls[0].url.endsWith(`/organizations/${ORG_ID}/lifecycle/transition`)
      );
      assert.equal(
        getHeader(fetchCalls[0].init?.headers, 'X-CSRF-Token'),
        'csrf-token-value-1234567890'
      );
      assert.ok(invalidated.includes(JSON.stringify(platformQueryKeys.overview())));

      // Backend 409 conflict must not invalidate caches or claim success
      invalidated.length = 0;
      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: false,
            statusCode: 409,
            code: 'CONFLICT',
            message:
              'Organization cannot transition to ACTIVE without a designated main campus.',
            timestamp: '2026-12-30T12:00:00.000Z',
          },
          409
        )) as typeof fetch;

      await assert.rejects(
        () =>
          platformService.transitionOrganizationLifecycle(ORG_ID, {
            targetStatus: 'ACTIVE',
            reason: 'Ready for launch',
          }),
        (err: unknown) => {
          const sanitized = sanitizeOrganizationMutationError(
            err,
            'transition_lifecycle'
          );
          assert.equal(sanitized.isConflict, true);
          assert.match(sanitized.message, /main campus/i);
          return true;
        }
      );
      assert.equal(invalidated.length, 0);
    });
  });

  // -------------------------------------------------------------------------
  // 4. Campus Creation & Plan Quota 403 Distinction
  // -------------------------------------------------------------------------
  test('6. Campus creation validates fields, attaches CSRF, distinguishes quota 403 from RBAC 403, and handles 409', async () => {
    const invalid = buildCreateCampusPayload({
      name: 'X',
      code: 'A',
      isPrimary: false,
      timezone: '',
      email: 'bad',
      phone: '',
      addressLine1: '',
      city: '',
      country: 'NGA',
    });
    assert.equal(invalid.payload, null);
    assert.ok(invalid.fieldErrors.name);
    assert.ok(invalid.fieldErrors.code);
    assert.ok(invalid.fieldErrors.email);
    assert.ok(invalid.fieldErrors.country);

    const valid = buildCreateCampusPayload({
      name: 'VI Annex',
      code: 'vi-annex',
      isPrimary: false,
      timezone: 'Africa/Lagos',
      email: 'vi@crestview.edu.ng',
      phone: '+2348011112222',
      addressLine1: '10 Ozumba Mbadiwe Ave',
      city: 'Lagos',
      country: 'ng',
    });
    assert.ok(valid.payload);
    assert.equal(valid.payload?.code, 'VI-ANNEX');
    assert.equal(valid.payload?.country, 'NG');

    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(
          {
            success: true,
            data: {
              id: CAMPUS_ID,
              tenantId: ORG_ID,
              name: 'VI Annex',
              code: 'VI-ANNEX',
              status: 'ACTIVE',
              isMainCampus: false,
              type: 'BRANCH',
              createdAt: '2026-12-30T12:00:00.000Z',
            },
            timestamp: '2026-12-30T12:00:00.000Z',
          },
          201
        );
      }) as typeof fetch;

      const created = await platformService.createTenantCampus(
        ORG_ID,
        valid.payload!
      );
      assert.equal(created.data.code, 'VI-ANNEX');
      assert.equal(fetchCalls[0].init?.method, 'POST');
      assert.ok(fetchCalls[0].url.endsWith(`/tenants/${ORG_ID}/campuses`));
      assert.equal(
        getHeader(fetchCalls[0].init?.headers, 'X-CSRF-Token'),
        'csrf-token-value-1234567890'
      );

      // Plan quota limit (HTTP 403) MUST surface as quota exceeded, not RBAC denial
      const quotaErr = new PlatformApiError(
        'Tenant has reached the plan campus limit (1). Upgrade subscription plan to add more campuses.',
        403,
        'FORBIDDEN'
      );
      const sanitizedQuota = sanitizeOrganizationMutationError(
        quotaErr,
        'create_campus'
      );
      assert.equal(sanitizedQuota.isQuotaExceeded, true);
      assert.equal(sanitizedQuota.isForbidden, false);
      assert.match(sanitizedQuota.title, /Campus Limit/i);

      // Regular RBAC 403 still surfaces as Permission Denied
      const rbacErr = new PlatformApiError('Forbidden', 403, 'FORBIDDEN');
      const sanitizedRbac = sanitizeOrganizationMutationError(
        rbacErr,
        'create_campus'
      );
      assert.equal(sanitizedRbac.isQuotaExceeded, false);
      assert.equal(sanitizedRbac.isForbidden, true);
      assert.match(sanitizedRbac.message, /tenants\.campuses\.manage/);

      // CSRF 403 takes precedence over RBAC & quota checks
      const csrfErr = new PlatformApiError(
        'CSRF mismatch',
        403,
        'FORBIDDEN',
        undefined,
        { reasonCode: 'CSRF_TOKEN_MISMATCH' }
      );
      const sanitizedCsrf = sanitizeOrganizationMutationError(
        csrfErr,
        'create_campus'
      );
      assert.equal(sanitizedCsrf.isCsrf, true);
      assert.equal(sanitizedCsrf.isQuotaExceeded, false);

      // Backend 422 `errors` map surfaces cleanly as fieldErrors
      const valErr = new PlatformApiError(
        'Validation failed',
        422,
        'VALIDATION_ERROR',
        { code: ['Campus code is invalid.'] }
      );
      const sanitizedVal = sanitizeOrganizationMutationError(
        valErr,
        'create_campus'
      );
      assert.equal(sanitizedVal.isValidation, true);
      assert.equal(sanitizedVal.fieldErrors.code, 'Campus code is invalid.');
    });
  });

  // -------------------------------------------------------------------------
  // 5. Registration Review Upsert & Decision
  // -------------------------------------------------------------------------
  test('7. Registration upsert and decide validate inputs, attach CSRF, and sanitize server failures', async () => {
    const missingReason = buildRegistrationDecisionPayload({
      decision: 'REJECTED',
      rejectionReason: 'no',
    });
    assert.equal(missingReason.payload, null);
    assert.ok(missingReason.fieldErrors.rejectionReason);

    const validUpsert = buildRegistrationReviewUpsertPayload({
      tenantId: ORG_ID,
      submittedByEmail: 'owner@crestview.edu.ng',
      checklist: { identity_verified: true, contact_verified: false },
      reviewNotes: 'Waiting on utility bill',
    });
    assert.ok(validUpsert.payload);

    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        if (init?.method === 'POST' && String(input).endsWith('/registrations')) {
          return jsonResp(
            {
              success: true,
              data: {
                id: REVIEW_ID,
                tenantId: ORG_ID,
                status: 'PENDING',
                checklist: { identity_verified: true, contact_verified: false },
                reviewNotes: 'Waiting on utility bill',
                rejectionReason: null,
                reviewedAt: null,
                createdAt: '2026-12-30T12:00:00.000Z',
                updatedAt: '2026-12-30T12:00:00.000Z',
              },
              timestamp: '2026-12-30T12:00:00.000Z',
            },
            201
          );
        }
        return jsonResp({
          success: true,
          data: {
            id: REVIEW_ID,
            tenantId: ORG_ID,
            status: 'APPROVED',
            checklist: { identity_verified: true, contact_verified: true },
            reviewNotes: 'Verified',
            rejectionReason: null,
            reviewedAt: '2026-12-30T12:05:00.000Z',
            createdAt: '2026-12-30T12:00:00.000Z',
            updatedAt: '2026-12-30T12:05:00.000Z',
          },
          timestamp: '2026-12-30T12:05:00.000Z',
        });
      }) as typeof fetch;

      const upserted = await platformService.upsertRegistrationReview(
        validUpsert.payload!
      );
      assert.equal(upserted.data.status, 'PENDING');
      assert.equal(
        getHeader(fetchCalls[0].init?.headers, 'X-CSRF-Token'),
        'csrf-token-value-1234567890'
      );

      const decided = await platformService.decideRegistrationReview(ORG_ID, {
        decision: 'APPROVED',
        checklist: { identity_verified: true, contact_verified: true },
        reviewNotes: 'Verified',
      });
      assert.equal(decided.data.status, 'APPROVED');
      assert.ok(fetchCalls[1].url.endsWith(`/registrations/${ORG_ID}/decide`));
      assert.equal(
        getHeader(fetchCalls[1].init?.headers, 'X-CSRF-Token'),
        'csrf-token-value-1234567890'
      );

      // Internal error leakage scrubbed
      const leaked = new PlatformApiError(
        'SELECT * FROM organizations WHERE password_hash = postgres://admin:secret@db:5432/sms',
        500,
        'INTERNAL_SERVER_ERROR'
      );
      const sanitized500 = sanitizeOrganizationMutationError(
        leaked,
        'update_profile'
      );
      assert.equal(containsInternalErrorLeak(sanitized500.message), false);
      assert.equal(sanitized500.retryable, true);
    });
  });

  // -------------------------------------------------------------------------
  // 6. Dynamic Routing, Fixture Isolation & No Optimistic Mutation Checks
  // -------------------------------------------------------------------------
  test('8. Organization dynamic route removes fixture generateStaticParams and preserves sibling routes', () => {
    const orgPageSrc = fs.readFileSync(
      path.join(process.cwd(), 'app/organizations/[organizationId]/page.tsx'),
      'utf8'
    );
    assert.equal(orgPageSrc.includes('INITIAL_ORGANIZATIONS'), false);
    assert.equal(orgPageSrc.includes('EXTENDED_P05_ORGANIZATIONS'), false);
    assert.equal(/export\s+(async\s+)?function\s+generateStaticParams/.test(orgPageSrc), false);
    assert.equal(orgPageSrc.includes('dynamicParams = false'), false);
    assert.ok(orgPageSrc.includes('<Suspense'));
    assert.ok(orgPageSrc.includes('OrganizationDetailsClient'));

    // Sibling routes remain untouched (SA-06 / SA-07 scope)
    for (const untouched of [
      'app/organizations/[organizationId]/subscription/page.tsx',
      'app/subscriptions/[subscriptionId]/page.tsx',
      'app/subscriptions/plans/[planId]/page.tsx',
    ]) {
      const src = fs.readFileSync(path.join(process.cwd(), untouched), 'utf8');
      assert.ok(
        src.includes('generateStaticParams'),
        `${untouched} should remain untouched in SA-03`
      );
    }
  });

  test('9. New SA-03 components enforce duplicate-submit locks, permissions, zero localStorage/PlatformStore', () => {
    const files = [
      'lib/organizations/organizationManagement.ts',
      'components/organizations/OrganizationProfileEditCard.tsx',
      'components/organizations/OrganizationLifecycleModal.tsx',
      'components/organizations/CreateCampusModal.tsx',
      'components/organizations/RegistrationReviewModal.tsx',
      'components/organizations/OrganizationRegistrationReviewsPanel.tsx',
    ];

    for (const relPath of files) {
      const src = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
      assert.equal(src.includes('localStorage'), false, `${relPath} must not use localStorage`);
      assert.equal(src.includes('sessionStorage'), false, `${relPath} must not use sessionStorage`);
      assert.equal(src.includes('usePlatformStore'), false, `${relPath} must not use usePlatformStore`);
      assert.equal(src.includes('platformStore'), false, `${relPath} must not use platformStore`);
      assert.equal(src.includes('ConfirmDialog'), false, `${relPath} must not use auto-closing mock ConfirmDialog`);
    }

    const editSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/OrganizationProfileEditCard.tsx'),
      'utf8'
    );
    assert.ok(editSrc.includes('saveLockRef'));
    assert.ok(editSrc.includes('organizations.update'));

    const lcSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/OrganizationLifecycleModal.tsx'),
      'utf8'
    );
    assert.ok(lcSrc.includes('lockRef'));

    const campusSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/CreateCampusModal.tsx'),
      'utf8'
    );
    assert.ok(campusSrc.includes('lockRef'));
    assert.ok(campusSrc.includes('hasMainCampus ? false'));

    const regSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/organizations/RegistrationReviewModal.tsx'),
      'utf8'
    );
    assert.ok(regSrc.includes('lockRef'));
  });
});
