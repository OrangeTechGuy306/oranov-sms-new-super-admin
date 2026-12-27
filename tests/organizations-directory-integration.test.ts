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
import { platformOrganizationSummarySchema } from '@/lib/api/contracts';
import {
  platformQueryInvalidator,
  platformQueryKeys,
} from '@/lib/api/queryUtils';
import {
  BACKEND_INSTITUTION_TYPES,
  BACKEND_INSTITUTION_TYPE_FILTER_OPTIONS,
  BACKEND_LIFECYCLE_FILTER_OPTIONS,
  DEFAULT_DIRECTORY_PAGE_SIZE,
  MAX_DIRECTORY_PAGE_SIZE,
  buildOrganizationsDirectoryQuery,
  classifyDirectoryEmptyState,
  getCountryFilterValidationError,
  hasActiveDirectoryFilters,
  mapOrganizationDtoToDirectoryItem,
  sanitizeDirectoryError,
} from '@/lib/organizations/organizationsDirectoryMapper';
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

const SAMPLE_BACKEND_ORG_1 = {
  id: '01950000-0000-7000-8000-000000000101',
  name: 'Crestview Nursery & Primary',
  legalName: 'Crestview Educational Trust Ltd',
  code: 'CREST',
  slug: 'crestview-school',
  subdomain: 'crestview-school',
  customDomain: 'portal.crestview.edu.ng',
  institutionType: 'NURSERY_PRIMARY',
  ownershipType: 'PRIVATE',
  institutionCategories: ['nursery', 'primary'],
  lifecycleStatus: 'ACTIVE',
  status: 'active',
  classification: 'combined', // backend mapper collapses NURSERY_PRIMARY -> combined
  onboardingStatus: 'completed',
  planId: 'plan_standard',
  country: 'NG',
  currency: 'NGN',
  timezone: 'Africa/Lagos',
  contactEmail: 'admin@crestview.edu.ng',
  city: 'Lagos',
  stateOrProvince: 'Lagos State',
  maxCampuses: 3,
  createdAt: '2026-11-10T08:00:00.000Z',
  updatedAt: '2026-12-20T12:00:00.000Z',
};

const SAMPLE_BACKEND_ORG_2 = {
  id: '01950000-0000-7000-8000-000000000102',
  name: 'Accra Technical College',
  legalName: 'Accra Technical College',
  code: 'ATC01',
  slug: 'accra-technical',
  subdomain: 'accra-technical',
  customDomain: null,
  institutionType: 'COLLEGE',
  ownershipType: 'PUBLIC',
  lifecycleStatus: 'AWAITING_ACTIVATION',
  status: 'awaiting_activation',
  classification: 'college',
  onboardingStatus: 'verification_pending',
  planId: null,
  country: 'GH',
  currency: 'GHS',
  timezone: 'Africa/Accra',
  city: null,
  stateOrProvince: null,
  maxCampuses: 1,
  createdAt: '2026-12-01T09:30:00.000Z',
  updatedAt: '2026-12-21T10:15:00.000Z',
};

describe('Phase 87C — Super Admin Organizations Directory Backend API Integration', () => {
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

  test('1. Successful organization retrieval uses HttpOnly cookies, sends zero tenant headers, and validates meta', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp({
          success: true,
          data: [SAMPLE_BACKEND_ORG_1, SAMPLE_BACKEND_ORG_2],
          meta: {
            page: 1,
            limit: 25,
            total: 2,
            totalPages: 1,
            hasNextPage: false,
            hasPrevPage: false,
          },
          timestamp: '2026-12-26T11:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformService.listOrganizationsPaginated({
        page: 1,
        limit: DEFAULT_DIRECTORY_PAGE_SIZE,
      });

      assert.equal(fetchCalls.length, 1);
      assert.match(fetchCalls[0].url, /\/organizations\?page=1&limit=25$/);
      assert.equal(fetchCalls[0].init?.credentials, 'include');

      const headers = (fetchCalls[0].init?.headers ?? {}) as Record<string, string>;
      const lowerKeys = Object.keys(headers).map((k) => k.toLowerCase());
      assert.equal(lowerKeys.includes('x-tenant-id'), false);
      assert.equal(lowerKeys.includes('x-organization-id'), false);

      assert.equal(res.data.length, 2);
      assert.equal(res.meta.total, 2);
      assert.equal(res.meta.hasPrevPage, false);
      assert.equal(res.meta.hasPreviousPage, false);
      assert.equal(res.meta.hasNextPage, false);
    });
  });

  test('2. Correct organization DTO mapping preserves canonical institutionType, honest nulls, and real plan lookups without fabricating fields', () => {
    const dto1 = platformOrganizationSummarySchema.parse(SAMPLE_BACKEND_ORG_1);
    const dto2 = platformOrganizationSummarySchema.parse(SAMPLE_BACKEND_ORG_2);
    const planMap = new Map([['plan_standard', 'Standard Plan']]);

    const item1 = mapOrganizationDtoToDirectoryItem(dto1, planMap);
    // Must prefer canonical backend institutionType (`NURSERY_PRIMARY`) instead of collapsed `classification: "combined"`
    assert.equal(item1.institutionTypeRaw, 'NURSERY_PRIMARY');
    assert.equal(item1.institutionTypeLabel, 'Nursery / Primary');
    assert.equal(item1.institutionTypeSource, 'institutionType');
    assert.equal(item1.ownershipTypeLabel, 'Private');
    assert.equal(item1.legalName, 'Crestview Educational Trust Ltd');
    assert.equal(item1.customDomain, 'portal.crestview.edu.ng');
    assert.equal(item1.lifecycleStatus, 'active');
    assert.equal(item1.onboardingStatus, 'completed');
    assert.equal(item1.planId, 'plan_standard');
    assert.equal(item1.planLabel, 'Standard Plan');
    assert.equal(item1.isPlanNameResolved, true);
    assert.equal(item1.locationLabel, 'Lagos, Lagos State, NG');
    assert.equal(item1.currency, 'NGN');

    const item2 = mapOrganizationDtoToDirectoryItem(dto2, planMap);
    // Same legalName as name must not duplicate subtitle
    assert.equal(item2.legalName, null);
    assert.equal(item2.customDomain, null);
    assert.equal(item2.institutionTypeLabel, 'College');
    assert.equal(item2.lifecycleStatus, 'awaiting_activation');
    assert.equal(item2.onboardingStatus, 'verification_pending');
    assert.equal(item2.planId, null);
    assert.equal(item2.planLabel, null);
    assert.equal(item2.isPlanNameResolved, false);
    assert.equal(item2.locationLabel, 'GH');

    // Without plan lookup permission/map, show raw planId honestly (never "Unknown Plan")
    const item1Unresolved = mapOrganizationDtoToDirectoryItem(dto1, null);
    assert.equal(item1Unresolved.planLabel, 'plan_standard');
    assert.equal(item1Unresolved.isPlanNameResolved, false);

    // Unknown lifecycle status must remain visible as-is rather than inventing "active" or "draft"
    const dtoUnknown = platformOrganizationSummarySchema.parse({
      ...SAMPLE_BACKEND_ORG_2,
      lifecycleStatus: 'CUSTOM_REVIEW_STATE',
      institutionType: undefined,
      onboardingStatus: undefined,
    });
    const itemUnknown = mapOrganizationDtoToDirectoryItem(dtoUnknown, null);
    assert.equal(itemUnknown.lifecycleStatus, 'custom_review_state');
    assert.equal(itemUnknown.onboardingStatus, null);
    assert.equal(itemUnknown.institutionTypeSource, 'classification');
  });

  test('3. Search behavior trims, enforces backend 120-char limit, omits blanks, and dispatches exact query param', async () => {
    const emptyQuery = buildOrganizationsDirectoryQuery({
      page: 1,
      limit: 25,
      search: '   ',
      lifecycleStatus: 'all',
      institutionType: 'all',
      country: '',
    });
    assert.equal(emptyQuery.search, undefined);

    const longSearch = '  ' + 'a'.repeat(160) + '  ';
    const cappedQuery = buildOrganizationsDirectoryQuery({
      page: 1,
      limit: 25,
      search: longSearch,
      lifecycleStatus: 'all',
      institutionType: 'all',
      country: '',
    });
    assert.equal(cappedQuery.search?.length, 120);

    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp({
          success: true,
          data: [SAMPLE_BACKEND_ORG_1],
          meta: { page: 1, limit: 25, total: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false },
          timestamp: '2026-12-26T11:00:00.000Z',
        });
      }) as typeof fetch;

      await platformService.listOrganizationsPaginated(
        buildOrganizationsDirectoryQuery({
          page: 1,
          limit: 25,
          search: 'crestview',
          lifecycleStatus: 'all',
          institutionType: 'all',
          country: '',
        })
      );
      assert.match(fetchCalls[0].url, /search=crestview/);
    });
  });

  test('4. Supported lifecycle, institutionType, and country filters allowlist canonical backend enums and drop invalid values', async () => {
    // 12 canonical statuses + "All"
    assert.equal(BACKEND_LIFECYCLE_FILTER_OPTIONS.length, 13);
    // 8 backend INSTITUTION_TYPES + "All"
    assert.equal(BACKEND_INSTITUTION_TYPE_FILTER_OPTIONS.length, BACKEND_INSTITUTION_TYPES.length + 1);
    assert.ok(
      BACKEND_INSTITUTION_TYPE_FILTER_OPTIONS.some((o) => o.value === 'NURSERY_PRIMARY')
    );

    const validQuery = buildOrganizationsDirectoryQuery({
      page: 1,
      limit: 50,
      search: '',
      lifecycleStatus: 'awaiting_activation',
      institutionType: 'nursery_primary',
      country: ' ng ',
    });
    assert.equal(validQuery.lifecycleStatus, 'AWAITING_ACTIVATION');
    assert.equal(validQuery.institutionType, 'NURSERY_PRIMARY');
    assert.equal(validQuery.country, 'NG');

    // Invalid lifecycle / institutionType / country must NEVER be sent to backend (avoids PG enum 500)
    const invalidQuery = buildOrganizationsDirectoryQuery({
      page: 1,
      limit: 25,
      search: '',
      lifecycleStatus: 'NON_EXISTENT_STATUS',
      institutionType: 'HIGHER_EDUCATION',
      country: 'N1',
    });
    assert.equal(invalidQuery.lifecycleStatus, undefined);
    assert.equal(invalidQuery.institutionType, undefined);
    assert.equal(invalidQuery.country, undefined);

    assert.equal(getCountryFilterValidationError(''), null);
    assert.equal(getCountryFilterValidationError('NG'), null);
    assert.ok(getCountryFilterValidationError('N'));
    assert.ok(getCountryFilterValidationError('12'));

    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp({
          success: true,
          data: [SAMPLE_BACKEND_ORG_1],
          meta: { page: 1, limit: 50, total: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false },
          timestamp: '2026-12-26T11:00:00.000Z',
        });
      }) as typeof fetch;

      await platformService.listOrganizationsPaginated(validQuery);
      assert.match(fetchCalls[0].url, /lifecycleStatus=AWAITING_ACTIVATION/);
      assert.match(fetchCalls[0].url, /institutionType=NURSERY_PRIMARY/);
      assert.match(fetchCalls[0].url, /country=NG/);
    });
  });

  test('5. Pagination clamps limit to backend max (100) and supports page transitions cleanly', async () => {
    const overLimit = buildOrganizationsDirectoryQuery({
      page: 0,
      limit: 999,
      search: '',
      lifecycleStatus: 'all',
      institutionType: 'all',
      country: '',
    });
    assert.equal(overLimit.page, 1);
    assert.equal(overLimit.limit, MAX_DIRECTORY_PAGE_SIZE);

    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        const url = new URL(String(input), 'http://localhost:3001');
        const requestedPage = Number(url.searchParams.get('page'));
        return jsonResp({
          success: true,
          data: [requestedPage === 1 ? SAMPLE_BACKEND_ORG_1 : SAMPLE_BACKEND_ORG_2],
          meta: {
            page: requestedPage,
            limit: 1,
            total: 2,
            totalPages: 2,
            hasNextPage: requestedPage < 2,
            hasPrevPage: requestedPage > 1,
          },
          timestamp: '2026-12-26T11:00:00.000Z',
        });
      }) as typeof fetch;

      const p1 = await platformService.listOrganizationsPaginated({ page: 1, limit: 1 });
      const p2 = await platformService.listOrganizationsPaginated({ page: 2, limit: 1 });

      assert.equal(p1.data[0].code, 'CREST');
      assert.equal(p1.meta.hasPrevPage, false);
      assert.equal(p1.meta.hasNextPage, true);
      assert.equal(p2.data[0].code, 'ATC01');
      assert.equal(p2.meta.hasPrevPage, true);
      assert.equal(p2.meta.hasNextPage, false);
      assert.match(fetchCalls[0].url, /page=1&limit=1/);
      assert.match(fetchCalls[1].url, /page=2&limit=1/);
    });
  });

  test('6. Empty directory returns zero rows with clean pagination metadata', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async () =>
        jsonResp({
          success: true,
          data: [],
          meta: { page: 1, limit: 25, total: 0, totalPages: 1, hasNextPage: false, hasPrevPage: false },
          timestamp: '2026-12-26T11:00:00.000Z',
        })) as typeof fetch;

      const res = await platformService.listOrganizationsPaginated({ page: 1, limit: 25 });
      assert.deepEqual(res.data, []);
      assert.equal(res.meta.total, 0);
      assert.equal(
        classifyDirectoryEmptyState({
          search: '',
          lifecycleStatus: 'all',
          institutionType: 'all',
          country: '',
        }),
        'empty_directory'
      );
      assert.equal(
        hasActiveDirectoryFilters({
          search: '',
          lifecycleStatus: 'all',
          institutionType: 'all',
          country: '',
        }),
        false
      );
    });
  });

  test('7. Empty search and filter results are classified distinctly from an empty directory', () => {
    assert.equal(
      classifyDirectoryEmptyState({
        search: 'nonexistent',
        lifecycleStatus: 'all',
        institutionType: 'all',
        country: '',
      }),
      'no_search_results'
    );
    assert.equal(
      classifyDirectoryEmptyState({
        search: '',
        lifecycleStatus: 'SUSPENDED',
        institutionType: 'all',
        country: '',
      }),
      'no_filter_results'
    );
    assert.equal(
      classifyDirectoryEmptyState({
        search: '',
        lifecycleStatus: 'all',
        institutionType: 'VOCATIONAL',
        country: '',
      }),
      'no_filter_results'
    );
    assert.equal(
      classifyDirectoryEmptyState({
        search: '',
        lifecycleStatus: 'all',
        institutionType: 'all',
        country: 'KE',
      }),
      'no_filter_results'
    );
    assert.equal(
      classifyDirectoryEmptyState({
        search: 'crest',
        lifecycleStatus: 'SUSPENDED',
        institutionType: 'all',
        country: '',
      }),
      'no_search_and_filter_results'
    );
    assert.equal(
      hasActiveDirectoryFilters({
        search: '',
        lifecycleStatus: 'all',
        institutionType: 'all',
        country: 'N',
      }),
      true
    );
  });

  test('8. API and network failures are sanitized so SQL, stack traces, and credentials never leak', async () => {
    const leakyServer = new PlatformApiError(
      'ERROR: syntax error at or near "SELECT * FROM organizations" at Object.list (/app/src/repo.ts:88:12)',
      500,
      'INTERNAL_SERVER_ERROR'
    );
    const sanitizedServer = sanitizeDirectoryError(leakyServer);
    assert.equal(sanitizedServer.retryable, true);
    assert.equal(containsInternalErrorLeak(sanitizedServer.message), false);
    assert.equal(sanitizedServer.message.includes('organizations"'), false);

    const leakyNetwork = new PlatformApiError(
      'Platform network error: connect ECONNREFUSED postgresql://sms:supersecret@db:5432/sms_dev',
      503,
      'NETWORK_ERROR'
    );
    const sanitizedNet = sanitizeDirectoryError(leakyNetwork);
    assert.equal(sanitizedNet.retryable, true);
    assert.equal(sanitizedNet.message.includes('supersecret'), false);
    assert.equal(sanitizedNet.message.includes('postgresql://'), false);

    const unknownErr = sanitizeDirectoryError(new Error('raw stack trace'));
    assert.equal(unknownErr.message.includes('stack trace'), false);
    assert.equal(unknownErr.retryable, true);
  });

  test('9. Retry behavior recovers cleanly from transient 503 failure via platformApiClient', async () => {
    await withPlatformDataSourceMode('api', async () => {
      let attempt = 0;
      globalThis.fetch = (async () => {
        attempt += 1;
        if (attempt === 1) {
          return jsonResp({ message: 'Service temporarily unavailable' }, 503);
        }
        return jsonResp({
          success: true,
          data: [SAMPLE_BACKEND_ORG_1],
          meta: { page: 1, limit: 25, total: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false },
          timestamp: '2026-12-26T11:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformService.listOrganizationsPaginated(
        { page: 1, limit: 25 },
        { retries: 1, retryDelayMs: 1 }
      );
      assert.equal(attempt, 2);
      assert.equal(res.data.length, 1);
      assert.equal(res.data[0].code, 'CREST');
    });
  });

  test('10. Expired authentication session triggers single-flight refresh once and invokes onUnauthorized on failure', async () => {
    await withPlatformDataSourceMode('api', async () => {
      let refreshCount = 0;
      let unauthorizedCount = 0;
      let refreshed = false;

      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          await new Promise((r) => setTimeout(r, 10));
          refreshed = true;
          return { ok: true };
        },
        onUnauthorized: () => {
          unauthorizedCount += 1;
        },
      });

      globalThis.fetch = (async () => {
        if (!refreshed) {
          return jsonResp({ code: 'SESSION_EXPIRED', message: 'Expired' }, 401);
        }
        return jsonResp({
          success: true,
          data: [SAMPLE_BACKEND_ORG_1],
          meta: { page: 1, limit: 25, total: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false },
          timestamp: '2026-12-26T11:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformService.listOrganizationsPaginated({ page: 1, limit: 25 });
      assert.equal(refreshCount, 1);
      assert.equal(unauthorizedCount, 0);
      assert.equal(res.data[0].code, 'CREST');

      // Now simulate unrecoverable refresh failure
      platformApiClient.resetAuthState();
      refreshCount = 0;
      unauthorizedCount = 0;
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          return { ok: false, errorCode: 'SESSION_EXPIRED' };
        },
        onUnauthorized: () => {
          unauthorizedCount += 1;
        },
      });
      globalThis.fetch = (async () =>
        jsonResp({ code: 'SESSION_EXPIRED', message: 'Expired' }, 401)) as typeof fetch;

      await assert.rejects(
        () => platformService.listOrganizationsPaginated({ page: 1, limit: 25 }),
        (err: unknown) => err instanceof PlatformApiError && err.isAuthError()
      );
      assert.equal(refreshCount, 1);
      assert.equal(unauthorizedCount, 1);
    });
  });

  test('11. Forbidden (403) and unauthorized (401) responses classify properly without refresh loops on 403', async () => {
    await withPlatformDataSourceMode('api', async () => {
      let refreshCalled = false;
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCalled = true;
          return { ok: true };
        },
      });

      globalThis.fetch = (async () =>
        jsonResp(
          { code: 'INSUFFICIENT_PERMISSION', message: 'Missing organizations.read' },
          403
        )) as typeof fetch;

      await assert.rejects(
        () =>
          platformService.listOrganizationsPaginated(
            { page: 1, limit: 25 },
            { suppressForbiddenHandler: true }
          ),
        (err: unknown) => {
          const s = sanitizeDirectoryError(err);
          assert.equal(s.isForbidden, true);
          assert.equal(s.isUnauthorized, false);
          assert.equal(s.retryable, false);
          return true;
        }
      );
      assert.equal(refreshCalled, false);

      globalThis.fetch = (async () =>
        jsonResp({ code: 'AUTHENTICATION_REQUIRED', message: 'Sign in required' }, 401)) as typeof fetch;

      await assert.rejects(
        () =>
          platformService.listOrganizationsPaginated(
            { page: 1, limit: 25 },
            { skipAuthRefresh: true }
          ),
        (err: unknown) => {
          const s = sanitizeDirectoryError(err);
          assert.equal(s.isUnauthorized, true);
          assert.equal(s.isForbidden, false);
          assert.equal(s.retryable, false);
          return true;
        }
      );
    });
  });

  test('12. Invalid response schemas fail closed with 502 INVALID_RESPONSE instead of accepting malformed payloads', async () => {
    await withPlatformDataSourceMode('api', async () => {
      const malformedPayloads = [
        // missing meta
        { success: true, data: [SAMPLE_BACKEND_ORG_1], timestamp: '2026-12-26T11:00:00.000Z' },
        // negative total in meta
        {
          success: true,
          data: [],
          meta: { page: 1, limit: 25, total: -1, totalPages: 0 },
          timestamp: '2026-12-26T11:00:00.000Z',
        },
        // non-array data
        {
          success: true,
          data: { items: [SAMPLE_BACKEND_ORG_1] },
          meta: { page: 1, limit: 25, total: 1, totalPages: 1 },
          timestamp: '2026-12-26T11:00:00.000Z',
        },
        // invalid org item (missing slug + invalid status)
        {
          success: true,
          data: [{ id: 'bad', name: 'Broken', code: 'BRK', subdomain: 'brk', status: 'invented_state' }],
          meta: { page: 1, limit: 25, total: 1, totalPages: 1 },
          timestamp: '2026-12-26T11:00:00.000Z',
        },
      ];

      for (const payload of malformedPayloads) {
        globalThis.fetch = (async () => jsonResp(payload)) as typeof fetch;
        await assert.rejects(
          () => platformService.listOrganizationsPaginated({ page: 1, limit: 25 }),
          (err: unknown) => {
            assert.ok(err instanceof PlatformApiError);
            assert.equal(err.statusCode, 502);
            assert.equal(err.code, 'INVALID_RESPONSE');
            const s = sanitizeDirectoryError(err);
            assert.equal(s.isInvalidResponse, true);
            assert.equal(s.retryable, true);
            return true;
          }
        );
      }
    });
  });

  test('13. Production mode locks to live API mode and live view has zero mock-store or excluded action dependencies', async () => {
    // Force NODE_ENV=production and verify mock env flags cannot override API mode
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    assert.equal(getPlatformDataSourceMode(), 'api');

    // Verify listOrganizationsPaginated never falls back to mock records in production
    let fetchInvoked = false;
    globalThis.fetch = (async () => {
      fetchInvoked = true;
      return jsonResp({ message: 'Backend down' }, 503);
    }) as typeof fetch;

    await assert.rejects(
      () => platformService.listOrganizationsPaginated({ page: 1, limit: 25 }),
      (err: unknown) => err instanceof PlatformApiError && err.statusCode === 503
    );
    assert.equal(fetchInvoked, true);

    // Inspect OrganizationsDirectoryLiveView source for strict isolation from PlatformStoreContext and excluded actions
    const pageSrc = fs.readFileSync(
      path.join(process.cwd(), 'app/organizations/page.tsx'),
      'utf8'
    );
    const liveFnMatch = pageSrc.match(
      /function OrganizationsDirectoryLiveView\(\)[\s\S]*?(?=\n\/\*\*|\nfunction OrganizationsDirectoryMockView)/
    );
    assert.ok(liveFnMatch, 'Expected OrganizationsDirectoryLiveView in app/organizations/page.tsx');
    const liveSrc = liveFnMatch[0];
    assert.equal(liveSrc.includes('usePlatformStore'), false);
    assert.equal(liveSrc.includes('setOrganizationStatus'), false);
    assert.equal(liveSrc.includes('ConfirmDialog'), false);
    assert.equal(liveSrc.includes('INITIAL_'), false);
    assert.equal(liveSrc.includes('schoolsaas.internal'), false);
    assert.equal(liveSrc.includes('downloadCsvFile'), false);
    assert.ok(liveSrc.includes('usePlatformOrganizationsDirectory()'));
    assert.ok(pageSrc.includes("getPlatformDataSourceMode() !== 'api'"));
    assert.ok(liveSrc.includes('/organizations/${encodeURIComponent(org.id)}'));

    // Query invalidation hook check
    const hookSrc = fs.readFileSync(
      path.join(process.cwd(), 'hooks/usePlatformOrganizationsDirectory.ts'),
      'utf8'
    );
    assert.ok(hookSrc.includes('platformQueryInvalidator.subscribe'));
    assert.ok(hookSrc.includes('platformQueryKeys.organizations.all'));
    assert.ok(hookSrc.includes('new AbortController()'));
    assert.ok(hookSrc.includes("authState === 'AUTHENTICATED'"));
    assert.ok(hookSrc.includes('DIRECTORY_SEARCH_DEBOUNCE_MS'));

    let invalidationCount = 0;
    const unsub = platformQueryInvalidator.subscribe((prefix) => {
      if (platformQueryInvalidator.matches(platformQueryKeys.organizations.all, prefix)) {
        invalidationCount += 1;
      }
    });
    platformQueryInvalidator.invalidate(platformQueryKeys.organizations.all);
    unsub();
    assert.equal(invalidationCount, 1);
  });

  test('14. Permission enforcement gates /organizations access, optional /plans lookup, and API calls strictly', () => {
    // Route policy rejects platform operator without organizations.read
    const denied = evaluatePlatformRouteAccess(
      {
        user: { id: 'u1', status: 'ACTIVE', role: 'custom_role' },
        permissions: ['system.operations.read'],
      },
      '/organizations'
    );
    assert.equal(denied.allowed, false);
    assert.equal(denied.reason, 'INSUFFICIENT_PERMISSION');
    assert.equal(denied.requiredPermission, 'organizations.read');

    // Route policy allows platform operator with organizations.read
    const allowed = evaluatePlatformRouteAccess(
      {
        user: { id: 'u2', status: 'ACTIVE', role: 'technical_operator' },
        permissions: ['organizations.read'],
      },
      '/organizations'
    );
    assert.equal(allowed.allowed, true);

    // Suspended operator denied even if permissions include organizations.read
    const suspended = evaluatePlatformRouteAccess(
      {
        user: { id: 'u3', status: 'SUSPENDED', role: 'super_admin' },
        permissions: ['organizations.read'],
      },
      '/organizations'
    );
    assert.equal(suspended.allowed, false);

    // Hook enforces canReadOrganizations before calling /organizations and canReadBilling before calling /plans
    const hookSrc = fs.readFileSync(
      path.join(process.cwd(), 'hooks/usePlatformOrganizationsDirectory.ts'),
      'utf8'
    );
    assert.ok(hookSrc.includes("can('organizations.read')"));
    assert.ok(hookSrc.includes("can('billing.subscriptions.read')"));
    assert.ok(hookSrc.includes('if (!isApiMode || !isAuthenticated || !canReadOrganizations)'));
    assert.ok(hookSrc.includes('if (!isApiMode || !isAuthenticated || !canReadOrganizations || !canReadBilling)'));
    assert.ok(hookSrc.includes('suppressForbiddenHandler: true'));
  });
});
