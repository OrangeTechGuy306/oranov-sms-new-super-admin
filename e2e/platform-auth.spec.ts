import { test, expect, type Page, type BrowserContext } from '@playwright/test';

const CONTROL_URL = process.env.E2E_CONTROL_URL || '';
const CONTROL_TOKEN = process.env.E2E_CONTROL_TOKEN || '';
const DASHBOARD_URL = process.env.E2E_DASHBOARD_URL || 'http://localhost:3185';
const API_URL = process.env.E2E_API_URL || 'http://127.0.0.1:4185';

interface FixtureUser {
  userId: string;
  email: string;
  password: string;
}

interface E2EFixtures {
  apiUrl: string;
  dashboardUrl: string;
  owner: { userId: string; email: string; tempPassword: string; newPassword: string };
  locked: FixtureUser;
  suspended: FixtureUser;
  sessionUser: FixtureUser & {
    seededActiveIds: string[];
    seededNoUaIds: string[];
    seededExpiredIds: string[];
  };
  supportLead: FixtureUser;
  targetRevoke: FixtureUser;
  selfRevokeAdmin: FixtureUser;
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

async function assertEmptyBrowserStorage(page: Page, contextLabel: string): Promise<void> {
  const storage = await page.evaluate(() => ({
    localKeys: Object.keys(window.localStorage),
    sessionKeys: Object.keys(window.sessionStorage),
  }));
  expect(storage.localKeys, `localStorage must stay empty (${contextLabel})`).toEqual([]);
  expect(storage.sessionKeys, `sessionStorage must stay empty (${contextLabel})`).toEqual([]);
}

function attachPageErrorAndRedirectMonitor(page: Page): {
  errors: string[];
  navigations: string[];
  redirectResponses: number[];
} {
  const errors: string[] = [];
  const navigations: string[] = [];
  const redirectResponses: number[] = [];
  let consecutiveRedirects = 0;
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('response', (res) => {
    if (res.request().resourceType() === 'document') {
      if (res.status() >= 300 && res.status() < 400) {
        consecutiveRedirects += 1;
        redirectResponses.push(consecutiveRedirects);
      } else {
        consecutiveRedirects = 0;
      }
    }
  });
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      navigations.push(frame.url());
    }
  });
  return { errors, navigations, redirectResponses };
}

function assertNoRedirectLoop(
  monitor: { navigations: string[]; redirectResponses: number[] },
  label: string
): void {
  const maxRedirects = monitor.redirectResponses.reduce((m, v) => Math.max(m, v), 0);
  expect(
    maxRedirects,
    `Excessive HTTP redirect chain detected (${label})`
  ).toBeLessThan(5);

  const { navigations } = monitor;
  for (let i = 0; i + 5 < navigations.length; i += 1) {
    const a = navigations[i];
    const b = navigations[i + 1];
    const isOscillation =
      a !== b &&
      a === navigations[i + 2] &&
      a === navigations[i + 4] &&
      b === navigations[i + 3] &&
      b === navigations[i + 5];
    expect(
      isOscillation,
      `Redirect loop detected (${label}): oscillating between ${a} and ${b}`
    ).toBe(false);
  }
}

async function waitForDashboardShell(page: Page): Promise<void> {
  await expect(page).not.toHaveURL(/\/(login|2fa|change-password|mfa-enroll|403)/);
  await expect(page.getByRole('banner')).toBeVisible();
}

async function loginViaForm(
  page: Page,
  email: string,
  password: string
): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Platform Administrator Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /Sign In to Control Plane/i }).click();
}

async function logoutViaTopBar(page: Page): Promise<void> {
  // Open operator profile menu in TopBar and click Sign Out
  const menuButton = page.locator('header button[aria-haspopup="menu"], header button').last();
  await menuButton.click();
  await page.getByRole('button', { name: /Sign Out/i }).click();
}

async function verifyPlatformCookies(context: BrowserContext): Promise<void> {
  const cookies = await context.cookies();
  const access = cookies.find((c) => c.name === 'sms_platform_session');
  const refresh = cookies.find((c) => c.name === 'sms_platform_refresh');
  const hint = cookies.find((c) => c.name === 'sms_platform_session_active');

  expect(access, 'sms_platform_session cookie must be set').toBeDefined();
  expect(access?.httpOnly).toBe(true);
  expect(access?.secure).toBe(true);
  expect(access?.sameSite).toBe('Lax');
  expect(access?.path).toBe('/');

  expect(refresh, 'sms_platform_refresh cookie must be set').toBeDefined();
  expect(refresh?.httpOnly).toBe(true);
  expect(refresh?.secure).toBe(true);
  expect(refresh?.sameSite).toBe('Lax');
  expect(refresh?.path).toBe('/api/platform/v1/auth');

  expect(hint, 'sms_platform_session_active cookie must be set').toBeDefined();
  expect(hint?.httpOnly).toBe(false);
  expect(hint?.secure).toBe(true);
  expect(hint?.sameSite).toBe('Lax');
  expect(hint?.path).toBe('/');
  expect(hint?.value).toBe('true');
}

async function verifyCookiesCleared(context: BrowserContext): Promise<void> {
  const cookies = await context.cookies();
  const names = cookies.map((c) => c.name);
  expect(names).not.toContain('sms_platform_session');
  expect(names).not.toContain('sms_platform_refresh');
  expect(names).not.toContain('sms_platform_session_active');
}

test.describe.serial('Phase 85F — Super Admin Auth & Session Security Browser E2E', () => {
  let fixtures: E2EFixtures;
  let ownerManualKey = '';
  let ownerRecoveryCodes: string[] = [];
  let invitedOperatorEmail = '';
  let invitedOperatorPassword = '';

  test.beforeAll(async () => {
    test.skip(!CONTROL_URL || !CONTROL_TOKEN, 'Run via scratch/run-p85f-e2e.mjs orchestrator.');
    fixtures = await controlCall<E2EFixtures>('/fixtures');
  });

  // ─── A1: Unauthenticated protection & no redirect loops ────────────────────
  test('A1: unauthenticated users are redirected from protected routes without loops', async ({
    page,
  }) => {
    const monitor = attachPageErrorAndRedirectMonitor(page);

    for (const target of ['/', '/security/sessions', '/organizations']) {
      await page.goto(target);
      await expect(page).toHaveURL(/\/login/);
      await expect(page.getByText('Platform Administrator Sign In')).toBeVisible();
    }

    await assertEmptyBrowserStorage(page, 'unauthenticated redirects');
    assertNoRedirectLoop(monitor, 'unauthenticated');
    expect(monitor.errors).toEqual([]);
  });

  // ─── A2 & A3: Invalid credentials, locked, suspended ───────────────────────
  test('A2-A3: invalid credentials, locked account, and suspended account are handled safely', async ({
    page,
    context,
  }) => {
    const monitor = attachPageErrorAndRedirectMonitor(page);

    // Invalid credentials
    await loginViaForm(page, fixtures.sessionUser.email, 'Wrong!Password123');
    await expect(page.getByText('Authentication Failed')).toBeVisible();
    await expect(page.getByText(/Invalid email address or password/i)).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
    await verifyCookiesCleared(context);

    // Locked account
    await loginViaForm(page, fixtures.locked.email, fixtures.locked.password);
    await expect(page.getByText('Authentication Failed')).toBeVisible();
    await expect(page.getByText(/locked/i)).toBeVisible();
    await verifyCookiesCleared(context);

    // Suspended account -> redirected to /403 with zero operational access
    await loginViaForm(page, fixtures.suspended.email, fixtures.suspended.password);
    await expect(page).toHaveURL(/\/403/);
    await verifyCookiesCleared(context);

    await assertEmptyBrowserStorage(page, 'invalid/locked/suspended');
    assertNoRedirectLoop(monitor, 'invalid/locked/suspended');
    expect(monitor.errors).toEqual([]);
  });

  // ─── B1-B8: Restricted account onboarding (forced password change + MFA enroll)
  test('B1-B8: restricted platform_owner completes forced password change and mandatory MFA enrollment', async ({
    page,
    context,
  }) => {
    const monitor = attachPageErrorAndRedirectMonitor(page);

    // 1. Login with temporary password -> redirected to /change-password
    await loginViaForm(page, fixtures.owner.email, fixtures.owner.tempPassword);
    await expect(page).toHaveURL(/\/change-password/);
    await expect(page.getByText('Temporary Password Change Required')).toBeVisible();

    // 2. Verify cookies immediately on restricted session (HttpOnly, Secure, SameSite, Path)
    await verifyPlatformCookies(context);

    // Operational dashboard routes remain inaccessible before password change
    await page.goto('/organizations');
    await expect(page).toHaveURL(/\/change-password/);
    const blockedBeforePw = await page.evaluate(async () => {
      const r = await fetch('/api/platform/v1/organizations', { credentials: 'include' });
      const j = await r.json().catch(() => ({}));
      return { status: r.status, code: j.code };
    });
    expect(blockedBeforePw.status).toBe(403);
    expect(blockedBeforePw.code).toBe('PASSWORD_CHANGE_REQUIRED');

    // Wrong current password rejected without unlocking access
    await page.getByLabel('Current Temporary Password').fill('WrongTemp!123');
    await page.getByLabel('New Password', { exact: true }).fill(fixtures.owner.newPassword);
    await page.getByLabel('Confirm New Password').fill(fixtures.owner.newPassword);
    await page.getByRole('button', { name: /Update Password & Continue/i }).click();
    await expect(page.getByText('Password Update Failed')).toBeVisible();
    await expect(page).toHaveURL(/\/change-password/);

    // Valid password change -> transitions to /mfa-enroll
    await page.getByLabel('Current Temporary Password').fill(fixtures.owner.tempPassword);
    await page.getByLabel('New Password', { exact: true }).fill(fixtures.owner.newPassword);
    await page.getByLabel('Confirm New Password').fill(fixtures.owner.newPassword);
    await page.getByRole('button', { name: /Update Password & Continue/i }).click();
    await expect(page).toHaveURL(/\/mfa-enroll/);

    // 4. Verify operational dashboard stays locked before MFA enrollment completes
    const blockedBeforeMfa = await page.evaluate(async () => {
      const r = await fetch('/api/platform/v1/organizations', { credentials: 'include' });
      const j = await r.json().catch(() => ({}));
      return { status: r.status, mfaEnrollmentRequired: j.details?.mfaEnrollmentRequired };
    });
    expect(blockedBeforeMfa.status).toBe(403);
    expect(blockedBeforeMfa.mfaEnrollmentRequired).toBe(true);

    // 5. QR code (PNG data URL) and Base32 manual key rendered
    const qrImg = page.locator('img[src^="data:image/png;base64,"]');
    await expect(qrImg).toBeVisible();

    const manualKeyEl = page.locator('code, .font-mono').filter({ hasText: /^[A-Z2-7\s]{16,}$/ }).first();
    await expect(manualKeyEl).toBeVisible();
    ownerManualKey = ((await manualKeyEl.textContent()) || '').replace(/\s+/g, '');
    expect(ownerManualKey.length).toBeGreaterThanOrEqual(16);

    // 6. Invalid 6-digit TOTP rejected
    await page.locator('#mfa-enroll-code').fill('000000');
    await page.getByRole('button', { name: /Verify & Enable MFA/i }).click();
    await expect(page.getByText(/invalid|incorrect/i).first()).toBeVisible();

    // Valid TOTP generated from backend-issued manual key succeeds
    const { code: validCode } = await controlCall<{ code: string }>('/totp', 'POST', {
      secret: ownerManualKey,
    });
    await page.locator('#mfa-enroll-code').fill(validCode);
    await page.getByRole('button', { name: /Verify & Enable MFA/i }).click();

    // 7. Recovery codes displayed securely (8 codes); acknowledgment required before entering console
    await expect(
      page.getByRole('heading', { name: 'Single-Use Recovery Codes' })
    ).toBeVisible();
    const recoveryItems = page.locator('[aria-label="Recovery codes"] > div');
    await expect(recoveryItems).toHaveCount(8);
    ownerRecoveryCodes = (await recoveryItems.allInnerTexts()).map((c) => c.trim());
    expect(ownerRecoveryCodes.length).toBe(8);

    const continueBtn = page.getByRole('button', { name: /Continue to Super Admin Console/i });
    await expect(continueBtn).toBeDisabled();

    // Verify zero secrets stored in browser storage even while recovery codes are on screen
    await assertEmptyBrowserStorage(page, 'during MFA recovery code display');

    await page.getByRole('checkbox').check();
    await expect(continueBtn).toBeEnabled();
    await continueBtn.click();

    // 8. Dashboard access granted only after required onboarding steps complete
    await waitForDashboardShell(page);
    const allowedRes = await page.evaluate(async () => {
      const r = await fetch('/api/platform/v1/rbac/me', { credentials: 'include' });
      const j = await r.json();
      return { status: r.status, count: j.data?.effectivePermissions?.length ?? 0 };
    });
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.count).toBeGreaterThan(20);

    await assertEmptyBrowserStorage(page, 'post-onboarding authenticated');
    assertNoRedirectLoop(monitor, 'onboarding');
    expect(monitor.errors).toEqual([]);
  });

  // ─── A4-A9: MFA login challenge, numeric attemptsRemaining, reload, logout ─
  test('A4-A9: MFA-enabled login challenge, BL-85B-01 numeric attempts, reload restore, and logout', async ({
    page,
    context,
  }) => {
    const monitor = attachPageErrorAndRedirectMonitor(page);

    await loginViaForm(page, fixtures.owner.email, fixtures.owner.newPassword);
    await expect(page).toHaveURL(/\/2fa/);

    // Invalid TOTP shows numeric Attempts remaining (proves BL-85B-01 fix end-to-end in Chrome)
    await page.locator('#platform-2fa-code').fill('000000');
    await page.getByRole('button', { name: /Verify/i }).click();
    await expect(page.getByText('Verification Error')).toBeVisible();
    await expect(page.getByText(/Attempts remaining:\s*4/i)).toBeVisible();

    // Valid TOTP completes login (use +1 step window to avoid colliding with enrollment's anti-replay step)
    const { code } = await controlCall<{ code: string }>('/totp', 'POST', {
      secret: ownerManualKey,
      offsetSteps: 1,
    });
    await page.locator('#platform-2fa-code').fill(code);
    await page.getByRole('button', { name: /Verify/i }).click();

    await waitForDashboardShell(page);
    await verifyPlatformCookies(context);

    // Reload restores authenticated session
    await page.goto('/security/sessions');
    await expect(
      page.getByRole('heading', { name: 'Active Sessions & Security' })
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Active Sessions & Security' })
    ).toBeVisible();
    await expect(page.getByText('Current Session').first()).toBeVisible();

    // Logout clears cookies and blocks protected routes
    await logoutViaTopBar(page);
    await expect(page).toHaveURL(/\/login\?reason=logout/);
    await verifyCookiesCleared(context);

    await page.goto('/security/sessions');
    await expect(page).toHaveURL(/\/login/);

    await assertEmptyBrowserStorage(page, 'MFA login/reload/logout');
    assertNoRedirectLoop(monitor, 'MFA login/reload/logout');
    expect(monitor.errors).toEqual([]);
  });

  // ─── C1: Forgot password & password reset ──────────────────────────────────
  test('C1: forgot-password non-enumeration, invalid/expired/valid/reused reset tokens, no auto-login', async ({
    page,
    context,
  }) => {
    const monitor = attachPageErrorAndRedirectMonitor(page);

    // Existing account generic confirmation
    await page.goto('/forgot-password');
    await page.locator('#platform-forgot-email').fill(fixtures.supportLead.email);
    await page.getByRole('button', { name: /Send Reset Instructions/i }).click();
    await expect(page.getByText('Check Your Email')).toBeVisible();
    const existingMsg = await page.getByRole('status').innerText();

    // Unknown account identical generic confirmation
    await page.goto('/forgot-password');
    await page.locator('#platform-forgot-email').fill('nobody-exists@p85f.test');
    await page.getByRole('button', { name: /Send Reset Instructions/i }).click();
    await expect(page.getByText('Check Your Email')).toBeVisible();
    const unknownMsg = await page.getByRole('status').innerText();
    expect(unknownMsg).toBe(existingMsg);

    const { token: firstResetToken } = await controlCall<{ token: string | null }>(
      '/emails/latest-reset',
      'POST',
      { email: fixtures.supportLead.email }
    );
    expect(firstResetToken).toBeTruthy();

    // Invalid reset token + URL scrubbed
    await page.goto('/reset-password?token=invalid_reset_token_1234567890&email=leak@p85f.test');
    await expect(page.getByText('Invalid Reset Link')).toBeVisible();
    expect(page.url()).toBe(`${DASHBOARD_URL}/reset-password`);

    // Expired reset token
    await controlCall('/db/expire-reset-token', 'POST', { token: firstResetToken });
    await page.goto(`/reset-password?token=${encodeURIComponent(firstResetToken!)}`);
    await expect(page.getByText('Reset Link Expired')).toBeVisible();
    expect(page.url()).toBe(`${DASHBOARD_URL}/reset-password`);

    // Issue fresh reset token for valid flow
    await page.goto('/forgot-password');
    await page.locator('#platform-forgot-email').fill(fixtures.supportLead.email);
    await page.getByRole('button', { name: /Send Reset Instructions/i }).click();
    await expect(page.getByText('Check Your Email')).toBeVisible();

    const { token: validResetToken } = await controlCall<{ token: string | null }>(
      '/emails/latest-reset',
      'POST',
      { email: fixtures.supportLead.email }
    );
    expect(validResetToken).toBeTruthy();
    expect(validResetToken).not.toBe(firstResetToken);

    // Valid token -> scrubs URL, rejects email-containing password, resets cleanly with NO auto-login
    await page.goto(`/reset-password?token=${encodeURIComponent(validResetToken!)}`);
    await expect(page.locator('#platform-new-password')).toBeVisible();
    expect(page.url()).toBe(`${DASHBOARD_URL}/reset-password`);

    await page.locator('#platform-new-password').fill('Support85f!Pass99');
    await page.locator('#platform-confirm-password').fill('Support85f!Pass99');
    await page.getByRole('button', { name: /Reset Password/i }).click();
    await expect(page.getByText('Password Reset Failed')).toBeVisible();

    const nextSupportPw = 'NewRst!P85f#92kQ';
    await page.locator('#platform-new-password').fill(nextSupportPw);
    await page.locator('#platform-confirm-password').fill(nextSupportPw);
    await page.getByRole('button', { name: /Reset Password/i }).click();
    await expect(page.getByText('Password Reset Complete')).toBeVisible();

    // Update fixture password in memory for later tests
    fixtures.supportLead.password = nextSupportPw;

    // Verify NO automatic login & cookies cleared
    await verifyCookiesCleared(context);
    await page.getByRole('link', { name: /Proceed to Console Sign In/i }).click();
    await expect(page).toHaveURL(/\/login\?reason=password_reset/);
    await expect(page.getByText('Password Updated')).toBeVisible();

    // Reusing consumed token shows already-used state
    await page.goto(`/reset-password?token=${encodeURIComponent(validResetToken!)}`);
    await expect(page.getByText('Reset Link Already Used')).toBeVisible();
    expect(page.url()).toBe(`${DASHBOARD_URL}/reset-password`);

    // Verify new password signs in cleanly
    await loginViaForm(page, fixtures.supportLead.email, nextSupportPw);
    await waitForDashboardShell(page);
    await logoutViaTopBar(page);
    await expect(page).toHaveURL(/\/login\?reason=logout/);

    await assertEmptyBrowserStorage(page, 'password recovery');
    assertNoRedirectLoop(monitor, 'password recovery');
    expect(monitor.errors).toEqual([]);
  });

  // ─── C2: Invitation verification & acceptance ──────────────────────────────
  test('C2: invitation verification, invalid/expired/revoked/used states, acceptance and login handoff', async ({
    page,
    context,
  }) => {
    const monitor = attachPageErrorAndRedirectMonitor(page);

    // Invalid invitation token scrubs URL
    await page.goto('/accept-invitation?token=invalid_invite_token_1234567890&email=bad@p85f.test');
    await expect(page.getByText('Invalid Invitation Link')).toBeVisible();
    expect(page.url()).toBe(`${DASHBOARD_URL}/accept-invitation`);

    // Sign in as owner using single-use recovery code #0 to issue real platform operator invitations
    await loginViaForm(page, fixtures.owner.email, fixtures.owner.newPassword);
    await expect(page).toHaveURL(/\/2fa/);
    await page.getByRole('button', { name: /Use single-use recovery code/i }).click();
    await page.locator('#platform-2fa-code').fill(ownerRecoveryCodes[0]!);
    await page.getByRole('button', { name: /Verify/i }).click();
    await waitForDashboardShell(page);

    const inviteOperator = async (email: string, firstName: string) => {
      const res = await page.evaluate(
        async ({ email: e, firstName: f }) => {
          const r = await fetch('/api/platform/v1/users', {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: e,
              firstName: f,
              lastName: 'Invitee',
              department: 'Security Ops',
              roleKey: 'support_lead',
              requireMfa: true,
              sendInviteEmail: true,
            }),
          });
          return r.status;
        },
        { email, firstName }
      );
      expect(res).toBe(201);
      const { token } = await controlCall<{ token: string | null }>(
        '/emails/latest-invite',
        'POST',
        { email }
      );
      expect(token).toBeTruthy();
      return token!;
    };

    const expiredInvToken = await inviteOperator('expinv85f@p85f.test', 'Expired');
    const revokedInvToken = await inviteOperator('revinv85f@p85f.test', 'Revoked');
    invitedOperatorEmail = 'validinv85f@p85f.test';
    invitedOperatorPassword = 'InvAccept!P85f#84zW';
    const validInvToken = await inviteOperator(invitedOperatorEmail, 'Accepted');

    await controlCall('/db/expire-invitation-token', 'POST', { token: expiredInvToken });
    await controlCall('/db/revoke-invitation-token', 'POST', { token: revokedInvToken });

    // Expired invitation
    await page.goto(`/accept-invitation?token=${encodeURIComponent(expiredInvToken)}`);
    await expect(page.getByText('Invitation Link Expired')).toBeVisible();
    expect(page.url()).toBe(`${DASHBOARD_URL}/accept-invitation`);

    // Revoked invitation
    await page.goto(`/accept-invitation?token=${encodeURIComponent(revokedInvToken)}`);
    await expect(page.getByText('Invitation Revoked')).toBeVisible();
    expect(page.url()).toBe(`${DASHBOARD_URL}/accept-invitation`);

    // Valid invitation (while owner cookies are still present — acceptance must clear stale cookies!)
    await page.goto(`/accept-invitation?invite=${encodeURIComponent(validInvToken)}`);
    await expect(page.locator('#platform-invite-name')).toBeVisible();
    expect(page.url()).toBe(`${DASHBOARD_URL}/accept-invitation`);
    await expect(page.getByText(invitedOperatorEmail)).toBeVisible();
    await expect(page.getByText('Support Agent / Lead').first()).toBeVisible();

    await page.locator('#platform-invite-password').fill(invitedOperatorPassword);
    await page.locator('#platform-invite-confirm').fill(invitedOperatorPassword);
    await page.getByRole('button', { name: /Accept Platform Invitation/i }).click();
    await expect(page.getByText('Account Activated', { exact: true })).toBeVisible();

    // Acceptance cleared stale cookies and did NOT auto-login
    await verifyCookiesCleared(context);
    await page.getByRole('link', { name: /Proceed to Console Sign In/i }).click();
    await expect(page).toHaveURL(/\/login\?reason=invitation_mfa_required/);

    // Already-used invitation token
    await page.goto(`/accept-invitation?token=${encodeURIComponent(validInvToken)}`);
    await expect(page.getByText('Invitation Already Accepted')).toBeVisible();

    // Sign in as newly accepted operator -> mandatory MFA enrollment required!
    await loginViaForm(page, invitedOperatorEmail, invitedOperatorPassword);
    await expect(page).toHaveURL(/\/mfa-enroll/);
    await page.getByRole('button', { name: /Sign Out/i }).click();
    await expect(page).toHaveURL(/\/login/);

    await assertEmptyBrowserStorage(page, 'invitation acceptance');
    assertNoRedirectLoop(monitor, 'invitation acceptance');
    expect(monitor.errors).toEqual([]);
  });

  // ─── D1-D10: Self-service session management at /security/sessions ─────────
  test('D1-D10: /security/sessions pagination, filtering, revoke single, revoke-others, remote revoke, error states, and honest metadata', async ({
    browser,
  }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    try {
      const monitorA = attachPageErrorAndRedirectMonitor(pageA);

      // Login both contexts as sessionUser (total active = 11 seeded + 2 real = 13 active, 1 expired)
      await loginViaForm(pageA, fixtures.sessionUser.email, fixtures.sessionUser.password);
      await waitForDashboardShell(pageA);
      await loginViaForm(pageB, fixtures.sessionUser.email, fixtures.sessionUser.password);
      await waitForDashboardShell(pageB);

      // Load /security/sessions in Context A
      await pageA.goto('/security/sessions');
      await expect(
        pageA.getByRole('heading', { name: 'Active Sessions & Security' })
      ).toBeVisible();
      await expect(pageA.getByText('Current Session').first()).toBeVisible();
      await expect(pageA.getByText('This device').first()).toBeVisible();
      await expect(
        pageA.getByText(/Approximate location metadata is not collected by the backend/i)
      ).toBeVisible();

      // Current session article must NOT have an individual Revoke button
      const currentArticle = pageA.locator('article').filter({ hasText: 'This device' }).first();
      await expect(currentArticle.getByRole('button', { name: /^Revoke$/ })).toHaveCount(0);

      // Honest metadata check on seeded session with null UA/IP (newest seeded row lands on page 1)
      await expect(pageA.getByText('Device details not reported').first()).toBeVisible();
      await expect(pageA.getByText('Not reported').first()).toBeVisible();
      await expect(pageA.getByText('Not recorded').first()).toBeVisible();

      // Pagination across 2 pages (13 active sessions, PAGE_SIZE=10)
      await expect(pageA.getByText(/Page\s*1\s*of\s*2/i)).toBeVisible();
      await pageA.getByRole('button', { name: /^Next$/i }).click();
      await expect(pageA.getByText(/Page\s*2\s*of\s*2/i)).toBeVisible();

      // Return to page 1
      await pageA.getByRole('button', { name: /^Previous$/i }).click();
      await expect(pageA.getByText(/Page\s*1\s*of\s*2/i)).toBeVisible();

      // Status filtering: Expired tab shows the seeded expired-while-ACTIVE row
      await pageA.getByRole('tab', { name: /^Expired$/i }).click();
      await expect(
        pageA.getByText(/Expired and can no longer be used to access the platform console/i)
      ).toBeVisible();

      // Back to Active -> revoke ONE individual other session via ConfirmDialog
      await pageA.getByRole('tab', { name: /^Active$/i }).click();
      await expect(pageA.getByText('Current Session').first()).toBeVisible();
      const firstOtherRevoke = pageA.getByRole('button', { name: /^Revoke$/ }).first();
      await firstOtherRevoke.click();
      await expect(
        pageA.getByRole('heading', { name: 'Revoke Platform Session' })
      ).toBeVisible();
      await pageA.getByRole('button', { name: /^Revoke Session$/i }).click();
      await expect(pageA.getByText('Session Revoked').first()).toBeVisible();

      // Verify Revoked tab shows it
      await pageA.getByRole('tab', { name: /^Revoked$/i }).click();
      await expect(pageA.getByText('Revoked from active sessions').first()).toBeVisible();

      // Back to Active -> revoke ALL other sessions (preserves Context A, revokes Context B!)
      await pageA.getByRole('tab', { name: /^Active$/i }).click();
      await pageA.getByRole('button', { name: /Revoke All Other Sessions/i }).click();
      await expect(
        pageA.getByRole('heading', { name: 'Revoke All Other Active Sessions' })
      ).toBeVisible();
      await pageA.getByRole('button', { name: /^Revoke Other Sessions$/i }).click();
      await expect(pageA.getByText('Other Sessions Revoked').first()).toBeVisible();

      // Context A remains active on reload
      await pageA.reload();
      await expect(pageA.getByText('Current Session').first()).toBeVisible();

      // Context B was remotely revoked -> API returns 401 and page hides operational content!
      const bStatus = await pageB.evaluate(async () => {
        const r = await fetch('/api/platform/v1/auth/me', { credentials: 'include' });
        return r.status;
      });
      expect(bStatus).toBe(401);
      await pageB.goto('/security/sessions');
      await expect(pageB).toHaveURL(/\/login/);

      // Fault-injected single failed sessions fetch verifies error & retry UI state cleanly
      let failOnce = true;
      await pageA.route('**/api/platform/v1/auth/sessions*', async (route) => {
        if (failOnce) {
          failOnce = false;
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({
              success: false,
              code: 'SERVICE_UNAVAILABLE',
              message: 'Temporary session store outage.',
            }),
          });
          return;
        }
        await route.continue();
      });
      await pageA.getByRole('button', { name: /^Refresh$/i }).click();
      await expect(pageA.getByText('Unable to Load Sessions')).toBeVisible();
      await pageA.getByRole('button', { name: /^Retry$/i }).click();
      await expect(pageA.getByText('Current Session').first()).toBeVisible();

      await assertEmptyBrowserStorage(pageA, '/security/sessions');
      assertNoRedirectLoop(monitorA, '/security/sessions');
      expect(monitorA.errors).toEqual([]);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });

  // ─── E1-E7: Administrator-initiated session revocation ─────────────────────
  test('E1-E7: admin force-revoke revokes target sessions+refresh, preserves admin, denies unauthorized, supports self-revoke, avoids duplicate audits', async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext();
    const targetCtx = await browser.newContext();
    const supportCtx = await browser.newContext();
    const selfCtx = await browser.newContext();

    const adminPage = await adminCtx.newPage();
    const targetPage = await targetCtx.newPage();
    const supportPage = await supportCtx.newPage();
    const selfPage = await selfCtx.newPage();

    try {
      // Login admin (owner, MFA-enabled via single-use recovery code #1), target, unauthorized support_lead, and selfRevokeAdmin
      await loginViaForm(adminPage, fixtures.owner.email, fixtures.owner.newPassword);
      await expect(adminPage).toHaveURL(/\/2fa/);
      await adminPage.getByRole('button', { name: /Use single-use recovery code/i }).click();
      await adminPage.locator('#platform-2fa-code').fill(ownerRecoveryCodes[1]!);
      await adminPage.getByRole('button', { name: /Verify/i }).click();
      await waitForDashboardShell(adminPage);

      await loginViaForm(targetPage, fixtures.targetRevoke.email, fixtures.targetRevoke.password);
      await waitForDashboardShell(targetPage);

      await loginViaForm(supportPage, fixtures.supportLead.email, fixtures.supportLead.password);
      await waitForDashboardShell(supportPage);

      // In staging (protected env), super_admin enforces mandatory MFA enrollment before operational access.
      await loginViaForm(
        selfPage,
        fixtures.selfRevokeAdmin.email,
        fixtures.selfRevokeAdmin.password
      );
      await expect(selfPage).toHaveURL(/\/mfa-enroll/);
      const selfKeyEl = selfPage
        .locator('code, .font-mono')
        .filter({ hasText: /^[A-Z2-7\s]{16,}$/ })
        .first();
      await expect(selfKeyEl).toBeVisible();
      const selfManualKey = ((await selfKeyEl.textContent()) || '').replace(/\s+/g, '');
      const { code: selfTotp } = await controlCall<{ code: string }>('/totp', 'POST', {
        secret: selfManualKey,
      });
      await selfPage.locator('#mfa-enroll-code').fill(selfTotp);
      await selfPage.getByRole('button', { name: /Verify & Enable MFA/i }).click();
      await expect(
        selfPage.getByRole('heading', { name: 'Single-Use Recovery Codes' })
      ).toBeVisible();
      await selfPage.getByRole('checkbox').check();
      await selfPage.getByRole('button', { name: /Continue to Super Admin Console/i }).click();
      await waitForDashboardShell(selfPage);

      // E5: Operator without iam.sessions.revoke receives 403
      const unauthorizedStatus = await supportPage.evaluate(async (targetId) => {
        const r = await fetch(`/api/platform/v1/users/${targetId}/sessions/revoke`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ reason: 'Unauthorized attempt' }),
        });
        return r.status;
      }, fixtures.targetRevoke.userId);
      expect(unauthorizedStatus).toBe(403);

      // E1: Authorized admin revokes target operator's sessions
      const revokeRes1 = await adminPage.evaluate(async (targetId) => {
        const r = await fetch(`/api/platform/v1/users/${targetId}/sessions/revoke`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ reason: 'Browser E2E security containment test' }),
        });
        return { status: r.status, body: await r.json() };
      }, fixtures.targetRevoke.userId);
      expect(revokeRes1.status).toBe(200);
      expect(revokeRes1.body.data.revokedCount).toBe(1);

      // E2 & E3: Target loses access immediately & refresh token rejected
      const targetChecks = await targetPage.evaluate(async () => {
        const me = await fetch('/api/platform/v1/auth/me', { credentials: 'include' });
        const ref = await fetch('/api/platform/v1/auth/refresh', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        return { meStatus: me.status, refreshStatus: ref.status };
      });
      expect(targetChecks.meStatus).toBe(401);
      expect(targetChecks.refreshStatus).toBe(401);

      await targetPage.goto('/security/sessions');
      await expect(targetPage).toHaveURL(/\/login/);

      // DB + Redis ground truth check on target
      const targetState = await controlCall<{
        sessions: Array<{ status: string }>;
        families: Array<{ status: string }>;
        tokens: Array<{ status: string }>;
        cachedSessionIds: string[];
      }>('/db/session-state', 'POST', { userId: fixtures.targetRevoke.userId });
      expect(targetState.sessions.every((s) => s.status === 'REVOKED')).toBe(true);
      expect(targetState.families.every((f) => f.status === 'REVOKED')).toBe(true);
      expect(targetState.tokens.every((t) => t.status === 'REVOKED')).toBe(true);
      expect(targetState.cachedSessionIds).toEqual([]);

      // E4: Admin's own session stays valid
      const adminMe = await adminPage.evaluate(async () => {
        const r = await fetch('/api/platform/v1/auth/me', { credentials: 'include' });
        return r.status;
      });
      expect(adminMe).toBe(200);

      // E7: Repeat revocation is idempotent & does NOT create duplicate audit/security events
      const revokeRes2 = await adminPage.evaluate(async (targetId) => {
        const r = await fetch(`/api/platform/v1/users/${targetId}/sessions/revoke`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ reason: 'Repeat containment request' }),
        });
        return { status: r.status, body: await r.json() };
      }, fixtures.targetRevoke.userId);
      expect(revokeRes2.status).toBe(200);
      expect(revokeRes2.body.data.revokedCount).toBe(0);

      const counts = await controlCall<{ auditCount: number; securityCount: number }>(
        '/db/admin-revoke-audit-counts',
        'POST',
        { targetUserId: fixtures.targetRevoke.userId }
      );
      expect(counts.auditCount).toBe(1);
      expect(counts.securityCount).toBe(1);

      // E6: Explicit self-revocation revokes current session, clears cookies, blocks /me & /refresh
      const selfRes = await selfPage.evaluate(async (selfId) => {
        const r = await fetch(`/api/platform/v1/users/${selfId}/sessions/revoke`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ reason: 'Emergency self containment' }),
        });
        return { status: r.status, body: await r.json() };
      }, fixtures.selfRevokeAdmin.userId);
      expect(selfRes.status).toBe(200);
      expect(selfRes.body.data.revokedCount).toBe(1);
      await verifyCookiesCleared(selfCtx);

      await selfPage.goto('/security/sessions');
      await expect(selfPage).toHaveURL(/\/login/);
    } finally {
      await adminCtx.close();
      await targetCtx.close();
      await supportCtx.close();
      await selfCtx.close();
    }
  });

  // ─── F: Cross-origin, CORS, tenant isolation & session expiration overlay ──
  test('F: CORS allow/deny, tenant isolation headers, and live expiry hide protected content', async ({
    page,
  }) => {
    // Allowed platform origin CORS preflight
    const allowedPreflight = await fetch(`${API_URL}/api/platform/v1/auth/me`, {
      method: 'OPTIONS',
      headers: {
        Origin: DASHBOARD_URL,
        'Access-Control-Request-Method': 'GET',
      },
    });
    expect(allowedPreflight.status).toBeLessThan(300);
    expect(allowedPreflight.headers.get('access-control-allow-origin')).toBe(DASHBOARD_URL);
    expect(allowedPreflight.headers.get('access-control-allow-credentials')).toBe('true');

    // Disallowed origin rejected
    const evilPreflight = await fetch(`${API_URL}/api/platform/v1/auth/me`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example',
        'Access-Control-Request-Method': 'GET',
      },
    });
    expect(evilPreflight.status).toBe(403);

    // Platform origin rejected on tenant namespace
    const crossNs = await fetch(`${API_URL}/api/v1/auth/sessions`, {
      method: 'OPTIONS',
      headers: {
        Origin: DASHBOARD_URL,
        'Access-Control-Request-Method': 'GET',
      },
    });
    expect(crossNs.status).toBe(403);

    // Tenant headers rejected on platform endpoints
    const xTenant = await fetch(`${API_URL}/api/platform/v1/auth/me`, {
      headers: { 'X-Tenant-ID': '01950000-0000-7000-8000-000000000001' },
    });
    expect(xTenant.status).toBe(403);

    const xOrg = await fetch(`${API_URL}/api/platform/v1/auth/me`, {
      headers: { 'X-Organization-ID': '01950000-0000-7000-8000-000000000001' },
    });
    expect(xOrg.status).toBe(403);

    // Live session revocation while already on /security/sessions hides protected content cleanly
    await loginViaForm(page, fixtures.sessionUser.email, fixtures.sessionUser.password);
    await waitForDashboardShell(page);
    await page.goto('/security/sessions');
    await expect(page.getByText('Current Session').first()).toBeVisible();
    await controlCall('/db/force-revoke-user-sessions', 'POST', {
      userId: fixtures.sessionUser.userId,
    });
    await page.getByRole('button', { name: /^Refresh$/i }).click();
    await expect(page.getByText(/Platform Session Expired|Sign In Required/i).first()).toBeVisible();
    await expect(page.getByLabel('Platform session list')).toHaveCount(0);

    await assertEmptyBrowserStorage(page, 'expiry/security checks');
  });
});
