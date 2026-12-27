import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import {
  platformAuthApi,
  PlatformAuthApiError,
  PLATFORM_AUTH_ENDPOINTS,
} from '@/lib/api/platform-auth-api';
import { platformAuthService } from '@/lib/auth/platformAuthService';
import { evaluatePasswordPolicy } from '@/lib/auth/passwordPolicy';
import { proxy } from '@/proxy';

const SAMPLE_RESET_TOKEN = 'rst_abcdef0123456789_abcdef0123456789_XYZ';
const SAMPLE_USER = {
  id: '01950000-0000-7000-8000-000000000001',
  email: 'owner@example.org',
  username: null,
  displayName: 'Platform Owner',
  firstName: 'Platform',
  lastName: 'Owner',
  department: 'Platform Governance',
  primaryRoleKey: 'platform_owner',
  status: 'ACTIVE' as const,
  mfaEnabled: true,
  emailVerifiedAt: '2026-01-01T00:00:00.000Z',
  lastLoginAt: '2026-12-22T10:00:00.000Z',
  profile: {
    preferredName: 'Owner',
    phone: null,
    jobTitle: 'Root Operator',
    locale: 'en-US',
    timezone: 'UTC',
    avatarStorageKey: null,
  },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createStorageSpy() {
  const writes: Array<{ key: string; value: string }> = [];
  const data = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      writes.push({ key, value });
      data.set(key, value);
    },
  };
  return { storage, writes };
}

describe('Phase 85D1: Super Admin Forgot-Password & Secure Password-Reset Integration', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  const originalDocument = (globalThis as { document?: unknown }).document;
  const originalWindow = (globalThis as { window?: unknown }).window;

  let fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  let localSpy = createStorageSpy();
  let sessionSpy = createStorageSpy();

  function setFakeBrowser(cookieString = '') {
    localSpy = createStorageSpy();
    sessionSpy = createStorageSpy();
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: { cookie: cookieString },
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        localStorage: localSpy.storage,
        sessionStorage: sessionSpy.storage,
      },
    });
  }

  beforeEach(() => {
    fetchCalls = [];
    process.env.NEXT_PUBLIC_USE_MOCK_AUTH = 'false';
    process.env.NEXT_PUBLIC_PLATFORM_API_URL = '/api/platform/v1';
    (process.env as Record<string, string | undefined>).NODE_ENV = 'development';
    setFakeBrowser('');
  });

  afterEach(async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        success: true,
        data: { loggedOut: true },
        timestamp: new Date().toISOString(),
      })) as typeof fetch;
    await platformAuthService.logout();
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        writable: true,
        value: originalDocument,
      });
    }
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: originalWindow,
      });
    }
  });

  describe('1. Forgot-Password Request & Enumeration Safety', () => {
    test('validates email client-side before sending network request', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse({});
      }) as typeof fetch;

      await assert.rejects(
        () => platformAuthApi.requestPasswordReset({ email: 'not-an-email' }),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'VALIDATION_ERROR');
          return true;
        }
      );

      const serviceRes = await platformAuthService.requestPasswordReset('   ');
      assert.equal(serviceRes.status, 'error');
      assert.equal(serviceRes.errorCode, 'VALIDATION_ERROR');
      assert.equal(fetchCalls.length, 0);
    });

    test('returns identical generic success response for existing, unknown, and suspended emails', async () => {
      const genericMessage =
        'If an active account is associated with this email address, password reset instructions have been sent.';
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse({
          success: true,
          data: { success: true, message: genericMessage },
          timestamp: '2026-12-22T20:00:00.000Z',
        });
      }) as typeof fetch;

      const known = await platformAuthService.requestPasswordReset('  OWNER@Example.org ');
      const unknown = await platformAuthService.requestPasswordReset('ghost@example.org');
      const suspended = await platformAuthService.requestPasswordReset('suspended@example.org');

      assert.deepEqual(known, { status: 'submitted', message: genericMessage });
      assert.deepEqual(unknown, known);
      assert.deepEqual(suspended, known);
      assert.equal(fetchCalls.length, 3);
      assert.equal(fetchCalls[0].url, `/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.FORGOT_PASSWORD}`);
      assert.equal(fetchCalls[0].init?.method, 'POST');
      assert.equal(fetchCalls[0].init?.credentials, 'include');
      assert.deepEqual(JSON.parse(String(fetchCalls[0].init?.body)), {
        email: 'owner@example.org',
      });
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
      assert.equal(platformAuthService.getCachedSession(), null);
    });

    test('handles rate limiting and network errors safely without claiming success', async () => {
      globalThis.fetch = (async () =>
        jsonResponse(
          {
            success: false,
            code: 'RATE_LIMITED',
            message: 'Too many authentication requests.',
            details: { retryAfterSeconds: 45 },
          },
          429
        )) as typeof fetch;

      const limited = await platformAuthService.requestPasswordReset('owner@example.org');
      assert.equal(limited.status, 'rate_limited');
      if (limited.status === 'rate_limited') {
        assert.equal(limited.retryAfterSeconds, 45);
        assert.ok(limited.error.includes('45'));
      }

      globalThis.fetch = (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;

      const offline = await platformAuthService.requestPasswordReset('owner@example.org');
      assert.equal(offline.status, 'error');
      assert.equal(offline.errorCode, 'NETWORK_ERROR');
    });

    test('fails closed when mock mode is enabled (never emits fake recovery links)', async () => {
      process.env.NEXT_PUBLIC_USE_MOCK_AUTH = 'true';
      const forgot = await platformAuthService.requestPasswordReset('owner@example.org');
      assert.equal(forgot.status, 'error');
      const verify = await platformAuthService.verifyPasswordResetToken(SAMPLE_RESET_TOKEN);
      assert.equal(verify.valid, false);
      assert.equal(verify.reason, 'error');
      const reset = await platformAuthService.resetPassword({
        token: SAMPLE_RESET_TOKEN,
        newPassword: 'StrongPassword!99',
        confirmPassword: 'StrongPassword!99',
      });
      assert.equal(reset.status, 'error');
    });
  });

  describe('2. Reset Token Verification & Password-Policy Validation', () => {
    test('handles missing, short, invalid, expired, already_used, rate_limited, network_error, and valid tokens', async () => {
      const missing = await platformAuthService.verifyPasswordResetToken('   ');
      assert.deepEqual(missing, { valid: false, reason: 'missing' });

      const tooShort = await platformAuthService.verifyPasswordResetToken('short');
      assert.deepEqual(tooShort, { valid: false, reason: 'invalid' });
      assert.equal(fetchCalls.length, 0);

      const cases: Array<{ response: () => Response; expected: Record<string, unknown> }> = [
        {
          response: () =>
            jsonResponse({ success: true, data: { valid: true }, timestamp: new Date().toISOString() }),
          expected: { valid: true },
        },
        {
          response: () =>
            jsonResponse({
              success: true,
              data: { valid: false, reason: 'invalid' },
              timestamp: new Date().toISOString(),
            }),
          expected: { valid: false, reason: 'invalid' },
        },
        {
          response: () =>
            jsonResponse({
              success: true,
              data: { valid: false, reason: 'expired' },
              timestamp: new Date().toISOString(),
            }),
          expected: { valid: false, reason: 'expired' },
        },
        {
          response: () =>
            jsonResponse({
              success: true,
              data: { valid: false, reason: 'already_used' },
              timestamp: new Date().toISOString(),
            }),
          expected: { valid: false, reason: 'already_used' },
        },
        {
          response: () =>
            jsonResponse(
              {
                success: false,
                code: 'RATE_LIMITED',
                message: 'Too many requests',
                details: { retryAfterSeconds: 30 },
              },
              429
            ),
          expected: {
            valid: false,
            reason: 'rate_limited',
            retryAfterSeconds: 30,
          },
        },
      ];

      for (const tc of cases) {
        globalThis.fetch = (async (input: RequestInfo | URL) => {
          fetchCalls.push({ url: String(input) });
          return tc.response();
        }) as typeof fetch;

        const res = await platformAuthService.verifyPasswordResetToken(SAMPLE_RESET_TOKEN);
        assert.equal(res.valid, tc.expected.valid);
        if (tc.expected.reason) assert.equal(res.reason, tc.expected.reason);
        if (tc.expected.retryAfterSeconds) {
          assert.equal(res.retryAfterSeconds, tc.expected.retryAfterSeconds);
        }
      }

      assert.ok(
        fetchCalls[0].url.startsWith(
          `/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.RESET_PASSWORD_VERIFY}?token=`
        )
      );

      globalThis.fetch = (async () => {
        throw new TypeError('Offline');
      }) as typeof fetch;
      const errRes = await platformAuthService.verifyPasswordResetToken(SAMPLE_RESET_TOKEN);
      assert.equal(errRes.valid, false);
      assert.equal(errRes.reason, 'error');
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });

    test('validates password policy and confirmation without echoing password values', async () => {
      const weak = evaluatePasswordPolicy({
        newPassword: 'password123',
        confirmPassword: 'different',
        requireCurrentPassword: false,
      });
      assert.equal(weak.valid, false);
      assert.ok((weak.fieldErrors.newPassword?.length ?? 0) > 0);
      assert.ok((weak.fieldErrors.confirmPassword?.length ?? 0) > 0);
      assert.equal(JSON.stringify(weak).includes('password123'), false);

      const mismatch = await platformAuthService.resetPassword({
        token: SAMPLE_RESET_TOKEN,
        newPassword: 'ValidPassword!99',
        confirmPassword: 'OtherPassword!99',
      });
      assert.equal(mismatch.status, 'error');
      assert.equal(mismatch.errorCode, 'VALIDATION_ERROR');
      assert.equal(mismatch.error.includes('ValidPassword!99'), false);
    });
  });

  describe('3. Password-Reset Completion & Authentication State Reconciliation', () => {
    test('maps invalid, expired, already-used, restricted, validation, and rate-limit reset errors safely', async () => {
      const scenarios: Array<{
        status: number;
        body: unknown;
        expectedStatus: string;
      }> = [
        {
          status: 400,
          body: { success: false, code: 'TOKEN_INVALID', message: 'Invalid token.' },
          expectedStatus: 'invalid_token',
        },
        {
          status: 400,
          body: {
            success: false,
            code: 'TOKEN_INVALID',
            message: 'Already used.',
            details: { reason: 'already_used' },
          },
          expectedStatus: 'already_used_token',
        },
        {
          status: 400,
          body: { success: false, code: 'TOKEN_EXPIRED', message: 'Expired.' },
          expectedStatus: 'expired_token',
        },
        {
          status: 403,
          body: { success: false, code: 'FORBIDDEN', message: 'Account restricted.' },
          expectedStatus: 'account_restricted',
        },
        {
          status: 429,
          body: {
            success: false,
            code: 'RATE_LIMITED',
            message: 'Rate limited.',
            details: { retryAfterSeconds: 60 },
          },
          expectedStatus: 'rate_limited',
        },
        {
          status: 422,
          body: {
            success: false,
            code: 'VALIDATION_ERROR',
            message: 'Password does not meet security requirements.',
            errors: { newPassword: ['Password must not contain your email address or local username.'] },
          },
          expectedStatus: 'error',
        },
      ];

      for (const sc of scenarios) {
        globalThis.fetch = (async () => jsonResponse(sc.body, sc.status)) as typeof fetch;
        const res = await platformAuthService.resetPassword({
          token: SAMPLE_RESET_TOKEN,
          newPassword: 'StrongPassword!99#',
          confirmPassword: 'StrongPassword!99#',
        });
        assert.equal(res.status, sc.expectedStatus);
        assert.equal(JSON.stringify(res).includes(SAMPLE_RESET_TOKEN), false);
        assert.equal(JSON.stringify(res).includes('StrongPassword!99#'), false);
      }
    });

    test('successful reset clears any cached session/challenge, discards late restores, and never auto-authenticates', async () => {
      let releaseLateInspect!: (res: Response) => void;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        fetchCalls.push({ url, init });
        if (url.endsWith('/auth/session')) {
          return new Promise<Response>((resolve) => {
            releaseLateInspect = resolve;
          });
        }
        if (url.endsWith('/auth/reset-password')) {
          return jsonResponse({
            success: true,
            data: {
              success: true,
              message:
                'Password has been reset successfully. Please sign in with your new password.',
            },
            timestamp: '2026-12-22T20:00:00.000Z',
          });
        }
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const lateInspectPromise = platformAuthService.inspectSession();
      const resetRes = await platformAuthService.resetPassword({
        token: SAMPLE_RESET_TOKEN,
        newPassword: 'NewStrongPassword!2026#',
        confirmPassword: 'NewStrongPassword!2026#',
      });

      assert.equal(resetRes.status, 'reset');
      assert.equal(platformAuthService.getCachedSession(), null);
      assert.equal(platformAuthService.getPendingChallenge(), null);

      releaseLateInspect(
        jsonResponse({
          success: true,
          data: {
            sessionId: '01950000-0000-7000-8000-000000000055',
            user: SAMPLE_USER,
            roles: ['platform_owner'],
          },
          timestamp: '2026-12-22T20:00:00.000Z',
        })
      );

      const lateInspect = await lateInspectPromise;
      assert.equal(lateInspect.status, 'unauthenticated');
      assert.equal(platformAuthService.getCachedSession(), null);
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });
  });

  describe('4. Route Behavior, Storage Hygiene & UI Integration Checks', () => {
    test('proxy.ts allows /forgot-password, /reset-password (even with session cookie), and /login?reason=password_reset', () => {
      for (const target of [
        'http://localhost:3001/forgot-password',
        'http://localhost:3001/reset-password?token=rst_1234567890abcdef',
        'http://localhost:3001/login?reason=password_reset',
      ]) {
        const req = new NextRequest(target, {
          headers: { cookie: 'sms_platform_session=stale-cookie-value' },
        });
        assert.equal(proxy(req).status, 200, `${target} must remain accessible`);
      }

      // Protected routes still fail closed without session cookies
      const unauthProtected = new NextRequest('http://localhost:3001/organizations');
      assert.equal(proxy(unauthProtected).status, 307);
    });

    test('new recovery files never use mock flow service, browser storage, or console logging', () => {
      const files = [
        'app/forgot-password/page.tsx',
        'app/reset-password/page.tsx',
        'components/auth/PlatformForgotPasswordForm.tsx',
        'components/auth/PlatformResetPasswordForm.tsx',
      ];
      for (const rel of files) {
        const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
        assert.equal(src.includes('platformAuthFlowService'), false, `${rel} must not use mock flow service`);
        assert.equal(src.includes('simulatedResetUrl'), false, `${rel} must not render simulated reset URLs`);
        assert.equal(src.includes('localStorage'), false, `${rel} must not use localStorage`);
        assert.equal(src.includes('sessionStorage'), false, `${rel} must not use sessionStorage`);
        assert.equal(src.includes('console.log'), false, `${rel} must not log sensitive data`);
        assert.equal(src.includes('console.error'), false, `${rel} must not log sensitive data`);
        assert.equal(src.includes('console.warn'), false, `${rel} must not log sensitive data`);
      }

      const resetFormSrc = fs.readFileSync(
        path.join(process.cwd(), 'components/auth/PlatformResetPasswordForm.tsx'),
        'utf8'
      );
      assert.ok(resetFormSrc.includes("window.history.replaceState(null, '', '/reset-password')"));
      assert.ok(resetFormSrc.includes('/login?reason=password_reset'));
      assert.ok(resetFormSrc.includes('/forgot-password'));
      assert.ok(resetFormSrc.includes('usePlatformAuth'));

      const forgotFormSrc = fs.readFileSync(
        path.join(process.cwd(), 'components/auth/PlatformForgotPasswordForm.tsx'),
        'utf8'
      );
      assert.ok(forgotFormSrc.includes('/login'));
      assert.ok(forgotFormSrc.includes('/reset-password'));
      assert.ok(forgotFormSrc.includes('usePlatformAuth'));

      const loginSrc = fs.readFileSync(
        path.join(process.cwd(), 'app/login/page.tsx'),
        'utf8'
      );
      assert.ok(loginSrc.includes("reason === 'password_reset'"));
      assert.ok(loginSrc.includes('/forgot-password'));
    });
  });
});
