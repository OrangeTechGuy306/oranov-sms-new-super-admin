import { createHash } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';

const CONTROL_URL = process.env.E2E_CONTROL_URL || '';
const CONTROL_TOKEN = process.env.E2E_CONTROL_TOKEN || '';
const DASHBOARD_URL = process.env.E2E_DASHBOARD_URL || 'http://localhost:3185';

interface FixtureUser {
  userId: string;
  email: string;
  password: string;
}

interface E2EPhase86Fixtures {
  owner: FixtureUser;
  supportLead: FixtureUser;
  organizationId: string;
  organizationName: string;
  organizationCode: string;
}

async function controlCall<T>(
  path: string,
  method: 'GET' | 'POST' = 'GET',
  body?: Record<string, unknown>
): Promise<T> {
  const res = await fetch(`${CONTROL_URL}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-control-token': CONTROL_TOKEN,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    throw new Error(`Control call ${method} ${path} failed with HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

async function loginAndCompleteMfaIfNeeded(
  page: Page,
  email: string,
  password: string,
  userId: string
): Promise<void> {
  await page.goto(`${DASHBOARD_URL}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Platform Administrator Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /Sign In to Control Plane/i }).click();

  await page.waitForURL(/\/(2fa|security\/sessions|$)/, { timeout: 20_000 });
  if (page.url().includes('/2fa')) {
    const totp = await controlCall<{ code: string }>(`/totp/${userId}?delta=1`);
    await page.getByLabel(/verification code|6-digit|code/i).first().fill(totp.code);
    await page.getByRole('button', { name: /verify/i }).click();
  }
  await expect(page).not.toHaveURL(/\/(login|2fa|change-password|mfa-enroll|403)/);
  await expect(page.getByRole('banner')).toBeVisible();
}

test.describe('Phase 86 — Live Super Admin API Client & Proxy E2E Verification', () => {
  test.skip(!CONTROL_URL || !CONTROL_TOKEN, 'Requires live ephemeral E2E stack control server');

  let fixtures: E2EPhase86Fixtures;

  test.beforeAll(async () => {
    fixtures = await controlCall<E2EPhase86Fixtures>('/p86-fixtures');
  });

  test('verifies representative live APIs, idempotency, PUT settings, CSV export SHA-256, 403, tenant-header isolation, cookies, and storage hygiene in real Chrome', async ({
    browser,
  }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await loginAndCompleteMfaIfNeeded(
        page,
        fixtures.owner.email,
        fixtures.owner.password,
        fixtures.owner.userId
      );

      // 1. Cookie hygiene through same-origin proxy & empty browser storage
      const cookies = await ctx.cookies();
      const accessCookie = cookies.find((c) => c.name === 'sms_platform_session');
      const refreshCookie = cookies.find((c) => c.name === 'sms_platform_refresh');
      const hintCookie = cookies.find((c) => c.name === 'sms_platform_session_active');
      expect(accessCookie?.httpOnly).toBe(true);
      expect(accessCookie?.secure).toBe(true);
      expect(accessCookie?.path).toBe('/');
      expect(refreshCookie?.httpOnly).toBe(true);
      expect(refreshCookie?.secure).toBe(true);
      expect(refreshCookie?.path).toBe('/api/platform/v1/auth');
      expect(hintCookie?.httpOnly).toBe(false);

      const storage = await page.evaluate(() => ({
        localKeys: Object.keys(window.localStorage),
        sessionKeys: Object.keys(window.sessionStorage),
      }));
      expect(storage.localKeys).toEqual([]);
      expect(storage.sessionKeys).toEqual([]);

      // 2. Paginated list, detail, overview, plans (Phase 86 additive fields), oversight
      const apiResults = await page.evaluate(async (orgId: string) => {
        const getJson = async (url: string, headers?: Record<string, string>) => {
          const r = await fetch(url, { credentials: 'include', headers });
          return {
            status: r.status,
            headers: Object.fromEntries(r.headers.entries()),
            body: await r.json().catch(() => null),
          };
        };

        const orgs = await getJson('/api/platform/v1/organizations?page=1&limit=10');
        const orgDetail = await getJson(`/api/platform/v1/organizations/${orgId}`);
        const overview = await getJson('/api/platform/v1/overview');
        const plans = await getJson('/api/platform/v1/plans');
        const subs = await getJson('/api/platform/v1/subscriptions?page=1&limit=10');
        const users = await getJson('/api/platform/v1/users?page=1&limit=10');
        const students = await getJson('/api/platform/v1/oversight/students?page=1&limit=10');
        const tenantHeader = await getJson('/api/platform/v1/overview', {
          'X-Tenant-ID': orgId,
        });
        const orgHeader = await getJson('/api/platform/v1/overview', {
          'X-Organization-ID': orgId,
        });

        // Idempotent mutation: generate invoice twice + conflict check
        const idemKey = `p86-e2e-inv-${Date.now()}`;
        const inv1Res = await fetch('/api/platform/v1/billing/invoices', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': idemKey,
          },
          body: JSON.stringify({ tenantId: orgId, dueInDays: 14, notes: 'P86 E2E invoice' }),
        });
        const inv1 = {
          status: inv1Res.status,
          replayed: inv1Res.headers.get('idempotency-replayed'),
          body: await inv1Res.json(),
        };

        const inv2Res = await fetch('/api/platform/v1/billing/invoices', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': idemKey,
          },
          body: JSON.stringify({ tenantId: orgId, dueInDays: 14, notes: 'P86 E2E invoice' }),
        });
        const inv2 = {
          status: inv2Res.status,
          replayed: inv2Res.headers.get('idempotency-replayed'),
          body: await inv2Res.json(),
        };

        const invConflictRes = await fetch('/api/platform/v1/billing/invoices', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': idemKey,
          },
          body: JSON.stringify({ tenantId: orgId, dueInDays: 30, notes: 'Conflicting payload' }),
        });
        const invConflict = {
          status: invConflictRes.status,
          body: await invConflictRes.json(),
        };

        // PUT mutation on setting + restore
        const putRes = await fetch('/api/platform/v1/settings/security_session_policy', {
          method: 'PUT',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            value: {
              requireMfaForPlatformAdmins: true,
              maxBreakGlassMinutes: 120,
              maxSupportGrantMinutes: 240,
            },
            description: 'Phase 86 E2E verified setting',
          }),
        });
        const putSetting = { status: putRes.status, body: await putRes.json() };

        // CSV audit export
        const csvRes = await fetch('/api/platform/v1/audit/export?limit=10', {
          credentials: 'include',
        });
        const csvExport = {
          status: csvRes.status,
          contentType: csvRes.headers.get('content-type'),
          contentDisposition: csvRes.headers.get('content-disposition'),
          exportId: csvRes.headers.get('x-audit-export-id'),
          sha256: csvRes.headers.get('x-audit-export-sha256'),
          text: await csvRes.text(),
        };

        return {
          orgs,
          orgDetail,
          overview,
          plans,
          subs,
          users,
          students,
          tenantHeader,
          orgHeader,
          inv1,
          inv2,
          invConflict,
          putSetting,
          csvExport,
        };
      }, fixtures.organizationId);

      expect(apiResults.orgs.status).toBe(200);
      expect(apiResults.orgs.body.success).toBe(true);
      expect(Array.isArray(apiResults.orgs.body.data)).toBe(true);
      expect(apiResults.orgs.body.meta.total).toBeGreaterThanOrEqual(1);
      expect(typeof apiResults.orgs.body.meta.hasPrevPage).toBe('boolean');

      expect(apiResults.orgDetail.status).toBe(200);
      expect(apiResults.orgDetail.body.data.org.id).toBe(fixtures.organizationId);
      expect(apiResults.orgDetail.body.data.readiness).toBeDefined();

      expect(apiResults.overview.status).toBe(200);
      expect(apiResults.overview.body.data.tenants.totalRegistered).toBeGreaterThanOrEqual(1);

      expect(apiResults.plans.status).toBe(200);
      const standardPlan = apiResults.plans.body.data.find(
        (p: { id: string }) => p.id === 'plan_standard'
      );
      expect(standardPlan).toBeDefined();
      expect(standardPlan.backendTier).toBe('standard');
      expect(standardPlan.isLegacyTierProjection).toBe(true);
      expect(standardPlan.limits).toBeDefined();
      const enterprisePlan = apiResults.plans.body.data.find(
        (p: { id: string }) => p.id === 'plan_enterprise'
      );
      expect(enterprisePlan?.limits?.maxStudents).toBeNull();

      expect(apiResults.subs.status).toBe(200);
      expect(Array.isArray(apiResults.subs.body.data.items)).toBe(true);

      expect(apiResults.users.status).toBe(200);
      expect(Array.isArray(apiResults.users.body.data.items)).toBe(true);

      expect(apiResults.students.status).toBe(200);
      expect(apiResults.students.body.data.zeroPii).toBe(true);
      expect(Array.isArray(apiResults.students.body.data.perTenant)).toBe(true);

      expect(apiResults.tenantHeader.status).toBe(403);
      expect(apiResults.tenantHeader.body.code).toBe('PLATFORM_CONTEXT_FORBIDDEN');
      expect(apiResults.orgHeader.status).toBe(403);
      expect(apiResults.orgHeader.body.code).toBe('PLATFORM_CONTEXT_FORBIDDEN');

      expect(apiResults.inv1.status).toBe(201);
      expect(apiResults.inv1.body.data.invoice?.id).toBeTruthy();
      expect(apiResults.inv2.status).toBe(201);
      expect(apiResults.inv2.replayed).toBe('true');
      expect(apiResults.inv2.body.data.invoice?.id).toBe(apiResults.inv1.body.data.invoice?.id);
      expect(apiResults.invConflict.status).toBe(409);
      expect(apiResults.invConflict.body.code).toBe('IDEMPOTENCY_KEY_CONFLICT');

      expect(apiResults.putSetting.status).toBe(200);
      expect(apiResults.putSetting.body.data.key).toBe('security_session_policy');

      expect(apiResults.csvExport.status).toBe(200);
      expect(apiResults.csvExport.contentType).toContain('text/csv');
      expect(apiResults.csvExport.contentDisposition).toContain('audit-logs-export.csv');
      expect(apiResults.csvExport.exportId).toBeTruthy();
      const computedSha = createHash('sha256')
        .update(apiResults.csvExport.text, 'utf8')
        .digest('hex');
      expect(apiResults.csvExport.sha256).toBe(computedSha);

      // 3. Test expired access cookie + refresh recovery in real browser
      await ctx.clearCookies({ name: 'sms_platform_session' });
      await page.goto(`${DASHBOARD_URL}/security/sessions`, { waitUntil: 'networkidle' });
      await expect(page).toHaveURL(/\/security\/sessions/);
      const refreshedCookies = await ctx.cookies(DASHBOARD_URL);
      expect(refreshedCookies.some((c) => c.name === 'sms_platform_session')).toBe(true);
    } finally {
      await ctx.close();
    }
  });

  test('enforces 403 permission-denied on restricted support_lead operator', async ({
    browser,
  }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await loginAndCompleteMfaIfNeeded(
        page,
        fixtures.supportLead.email,
        fixtures.supportLead.password,
        fixtures.supportLead.userId
      );

      const denied = await page.evaluate(async () => {
        const csvRes = await fetch('/api/platform/v1/audit/export', {
          credentials: 'include',
        });
        const putRes = await fetch('/api/platform/v1/settings/security_session_policy', {
          method: 'PUT',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ value: { maxBreakGlassMinutes: 60 } }),
        });
        return {
          csvStatus: csvRes.status,
          csvBody: await csvRes.json(),
          putStatus: putRes.status,
          putBody: await putRes.json(),
        };
      });

      expect(denied.csvStatus).toBe(403);
      expect(denied.csvBody.code).toBe('INSUFFICIENT_PERMISSION');
      expect(denied.putStatus).toBe(403);
      expect(denied.putBody.code).toBe('INSUFFICIENT_PERMISSION');
    } finally {
      await ctx.close();
    }
  });
});
