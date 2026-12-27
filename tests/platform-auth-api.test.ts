import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import {
  platformAuthApi,
  PlatformAuthApiError,
  PLATFORM_AUTH_ENDPOINTS,
} from '@/lib/api/platform-auth-api';
import { platformAuthService } from '@/lib/auth/platformAuthService';
import { resolvePlatformAuthGate } from '@/lib/auth/platformRouteGuard';
import { proxy } from '@/proxy';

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

const SAMPLE_CHALLENGE_ID = '01950000-0000-7000-8000-000000000099';
const SAMPLE_SESSION_ID = '01950000-0000-7000-8000-000000000055';

const SAMPLE_AUTHZ_SNAPSHOT = {
  pool: 'PLATFORM' as const,
  platformUserId: SAMPLE_USER.id,
  authzVersion: 3,
  roles: [
    {
      roleId: 'role_owner',
      roleKey: 'platform_owner',
      roleName: 'Platform Owner',
      isSystem: true,
      isSystemCritical: true,
    },
  ],
  grantedPermissions: ['platform.overview.read', 'organizations.read'],
  deniedPermissions: [],
  effectivePermissions: ['platform.overview.read', 'organizations.read'],
  computedAt: '2026-12-22T10:00:00.000Z',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createAuthenticatedEnvelope(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    data: {
      status: 'authenticated',
      sessionId: SAMPLE_SESSION_ID,
      token: 'should-be-stripped-token',
      accessToken: 'should-be-stripped-access',
      refreshToken: 'should-be-stripped-refresh',
      expiresAt: '2026-12-22T10:15:00.000Z',
      refreshExpiresAt: '2026-12-22T18:00:00.000Z',
      user: SAMPLE_USER,
      roles: ['platform_owner'],
      ...overrides,
    },
    requestId: 'req-1',
    timestamp: '2026-12-22T10:00:00.000Z',
  };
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

describe('Phase 85B: Platform Auth API Layer, Session State & Route Guards', () => {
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
      jsonResponse({ success: true, data: { loggedOut: true }, timestamp: new Date().toISOString() })) as typeof fetch;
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

  describe('1. Platform Authentication API Layer (`platform-auth-api.ts`)', () => {
    test('login builds credentialed POST request and strips bearer/refresh tokens from response', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse(createAuthenticatedEnvelope());
      }) as typeof fetch;

      const result = await platformAuthApi.login({
        email: '  OWNER@Example.org ',
        password: 'StrongPassword!99',
        rememberMe: true,
      });

      assert.equal(fetchCalls.length, 1);
      assert.equal(fetchCalls[0].url, `/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.LOGIN}`);
      assert.equal(fetchCalls[0].init?.method, 'POST');
      assert.equal(fetchCalls[0].init?.credentials, 'include');
      assert.deepEqual(JSON.parse(String(fetchCalls[0].init?.body)), {
        email: 'owner@example.org',
        password: 'StrongPassword!99',
        rememberMe: true,
      });

      assert.equal(result.status, 'authenticated');
      if (result.status === 'authenticated') {
        assert.equal(result.sessionId, SAMPLE_SESSION_ID);
        assert.equal(result.user.primaryRoleKey, 'platform_owner');
        assert.equal('token' in result, false);
        assert.equal('accessToken' in result, false);
        assert.equal('refreshToken' in result, false);
      }
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });

    test('login parses MFA challenge response without treating user as authenticated', async () => {
      globalThis.fetch = (async () =>
        jsonResponse({
          success: true,
          data: {
            status: 'requires_2fa',
            challenge: {
              challengeId: SAMPLE_CHALLENGE_ID,
              email: SAMPLE_USER.email,
              expiresAt: '2026-12-22T10:05:00.000Z',
              resendCooldownSeconds: 30,
              attemptsRemaining: 5,
            },
          },
          timestamp: '2026-12-22T10:00:00.000Z',
        })) as typeof fetch;

      const result = await platformAuthApi.login({
        email: SAMPLE_USER.email,
        password: 'StrongPassword!99',
      });

      assert.equal(result.status, 'requires_2fa');
      if (result.status === 'requires_2fa') {
        assert.equal(result.challenge.challengeId, SAMPLE_CHALLENGE_ID);
        assert.equal(result.challenge.attemptsRemaining, 5);
        assert.equal(result.challenge.resendCooldownSeconds, 30);
      }
    });

    test('login maps invalid credentials, lockout, disabled, rate limit, password-change-required, and network errors', async () => {
      const cases: Array<{
        status: number;
        body: unknown;
        expectedCode: string;
      }> = [
        {
          status: 401,
          body: {
            success: false,
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Invalid credentials.',
          },
          expectedCode: 'INVALID_CREDENTIALS',
        },
        {
          status: 403,
          body: {
            success: false,
            code: 'ACCOUNT_LOCKED',
            message: 'Locked',
            details: { lockedUntil: '2026-12-22T10:30:00.000Z' },
          },
          expectedCode: 'ACCOUNT_LOCKED',
        },
        {
          status: 403,
          body: {
            success: false,
            code: 'ACCOUNT_SUSPENDED',
            message: 'Suspended',
          },
          expectedCode: 'ACCOUNT_SUSPENDED',
        },
        {
          status: 403,
          body: {
            success: false,
            code: 'ACCOUNT_DISABLED',
            message: 'Disabled',
          },
          expectedCode: 'ACCOUNT_DISABLED',
        },
        {
          status: 403,
          body: {
            success: false,
            code: 'PASSWORD_CHANGE_REQUIRED',
            message: 'Password change required',
            details: { mustChangePassword: true, mfaEnrollmentRequired: true },
          },
          expectedCode: 'PASSWORD_CHANGE_REQUIRED',
        },
        {
          status: 429,
          body: {
            success: false,
            code: 'RATE_LIMITED',
            message: 'Too many requests',
          },
          expectedCode: 'RATE_LIMITED',
        },
      ];

      for (const tc of cases) {
        globalThis.fetch = (async () => jsonResponse(tc.body, tc.status)) as typeof fetch;
        await assert.rejects(
          () =>
            platformAuthApi.login({
              email: SAMPLE_USER.email,
              password: 'SecretValue!1',
            }),
          (err: unknown) => {
            assert.ok(err instanceof PlatformAuthApiError);
            assert.equal(err.code, tc.expectedCode);
            assert.equal(err.message.includes('SecretValue!1'), false);
            return true;
          }
        );
      }

      globalThis.fetch = (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;
      await assert.rejects(
        () =>
          platformAuthApi.login({
            email: SAMPLE_USER.email,
            password: 'SecretValue!1',
          }),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'NETWORK_ERROR');
          return true;
        }
      );
    });

    test('MFA login verification calls /auth/login/2fa (never /auth/mfa/verify) and strips tokens', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse(createAuthenticatedEnvelope());
      }) as typeof fetch;

      const result = await platformAuthApi.verifyLoginMfa({
        challengeId: SAMPLE_CHALLENGE_ID,
        email: SAMPLE_USER.email,
        code: '123456',
        isRecovery: false,
        rememberDevice: true,
      });

      assert.equal(fetchCalls[0].url, '/api/platform/v1/auth/login/2fa');
      assert.equal(fetchCalls[0].url.includes('/mfa/verify'), false);
      assert.equal(fetchCalls[0].init?.credentials, 'include');
      assert.equal(result.status, 'authenticated');
      assert.equal('accessToken' in result, false);
      assert.equal('refreshToken' in result, false);
    });

    test('MFA verification surfaces remaining attempts, expired, and locked challenge codes', async () => {
      globalThis.fetch = (async () =>
        jsonResponse(
          {
            success: false,
            code: 'MFA_INVALID',
            message: 'Invalid two-factor verification code.',
            details: { attemptsRemaining: 3 },
          },
          401
        )) as typeof fetch;

      await assert.rejects(
        () =>
          platformAuthApi.verifyLoginMfa({
            challengeId: SAMPLE_CHALLENGE_ID,
            code: '654321',
          }),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'MFA_INVALID');
          assert.equal(err.details.attemptsRemaining, 3);
          return true;
        }
      );

      globalThis.fetch = (async () =>
        jsonResponse(
          {
            success: false,
            code: 'MFA_CHALLENGE_EXPIRED',
            message: 'Expired',
          },
          401
        )) as typeof fetch;

      await assert.rejects(
        () =>
          platformAuthApi.verifyLoginMfa({
            challengeId: SAMPLE_CHALLENGE_ID,
            code: '654321',
          }),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'MFA_CHALLENGE_EXPIRED');
          return true;
        }
      );
    });

    test('getMe, getSession, refresh, and logout call exact backend endpoints with credentials', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        fetchCalls.push({ url, init });
        if (url.endsWith('/auth/me') || url.endsWith('/auth/session')) {
          return jsonResponse({
            success: true,
            data: {
              sessionId: SAMPLE_SESSION_ID,
              user: SAMPLE_USER,
              roles: ['platform_owner'],
              mustChangePassword: true,
            },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        if (url.endsWith('/auth/refresh')) {
          return jsonResponse(createAuthenticatedEnvelope());
        }
        if (url.endsWith('/auth/logout')) {
          return jsonResponse({
            success: true,
            data: { loggedOut: true },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const me = await platformAuthApi.getMe();
      const session = await platformAuthApi.getSession();
      const refreshed = await platformAuthApi.refreshSession();
      const loggedOut = await platformAuthApi.logout();

      assert.equal(me.mustChangePassword, true);
      assert.equal(session.sessionId, SAMPLE_SESSION_ID);
      assert.equal(refreshed.status, 'authenticated');
      assert.equal(loggedOut.loggedOut, true);
      assert.deepEqual(
        fetchCalls.map((c) => c.url),
        [
          '/api/platform/v1/auth/me',
          '/api/platform/v1/auth/session',
          '/api/platform/v1/auth/refresh',
          '/api/platform/v1/auth/logout',
        ]
      );
      for (const call of fetchCalls) {
        assert.equal(call.init?.credentials, 'include');
      }
    });

    test('refresh failure and malformed backend responses throw typed errors', async () => {
      globalThis.fetch = (async () =>
        jsonResponse(
          {
            success: false,
            code: 'SESSION_EXPIRED',
            message: 'Session has expired or been revoked.',
          },
          401
        )) as typeof fetch;

      await assert.rejects(
        () => platformAuthApi.refreshSession(),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'SESSION_EXPIRED');
          return true;
        }
      );

      globalThis.fetch = (async () =>
        jsonResponse({
          success: true,
          data: { status: 'authenticated', user: { broken: true } },
          timestamp: '2026-12-22T10:00:00.000Z',
        })) as typeof fetch;

      await assert.rejects(
        () =>
          platformAuthApi.login({
            email: SAMPLE_USER.email,
            password: 'StrongPassword!99',
          }),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'INVALID_RESPONSE');
          assert.equal(err.statusCode, 502);
          return true;
        }
      );

      globalThis.fetch = (async () =>
        new Response('<html>502 Bad Gateway</html>', { status: 200 })) as typeof fetch;

      await assert.rejects(
        () => platformAuthApi.getSession(),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'INVALID_RESPONSE');
          return true;
        }
      );
    });
  });

  describe('2. Authentication State Lifecycle (`platformAuthService` in real API mode)', () => {
    test('fresh visitor with no hint cookie stays unauthenticated without wasting a refresh call', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        fetchCalls.push({ url: String(input) });
        return jsonResponse(
          { success: false, code: 'AUTHENTICATION_REQUIRED', message: 'Authentication is required.' },
          401
        );
      }) as typeof fetch;

      const res = await platformAuthService.inspectSession();
      assert.equal(res.status, 'unauthenticated');
      assert.equal(res.session, null);
      assert.deepEqual(
        fetchCalls.map((c) => c.url),
        ['/api/platform/v1/auth/session']
      );
    });

    test('restores session via refresh when access cookie expired but refresh-window hint exists, and deduplicates simultaneous mounts', async () => {
      setFakeBrowser('sms_platform_session_active=true');
      let sessionChecks = 0;

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        fetchCalls.push({ url });
        if (url.endsWith('/auth/session')) {
          sessionChecks += 1;
          await new Promise((r) => setTimeout(r, 15));
          return jsonResponse(
            { success: false, code: 'AUTHENTICATION_REQUIRED', message: 'Access cookie missing.' },
            401
          );
        }
        if (url.endsWith('/auth/refresh')) {
          return jsonResponse(createAuthenticatedEnvelope());
        }
        if (url.endsWith('/rbac/me')) {
          return jsonResponse({
            success: true,
            data: SAMPLE_AUTHZ_SNAPSHOT,
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const [first, second] = await Promise.all([
        platformAuthService.inspectSession(),
        platformAuthService.inspectSession(),
      ]);

      assert.equal(sessionChecks, 1);
      assert.equal(first.status, 'authenticated');
      assert.equal(second.status, 'authenticated');
      assert.equal(first.session?.user.email, SAMPLE_USER.email);
      assert.deepEqual(first.session?.permissionIds, ['platform.overview.read', 'organizations.read']);
      assert.equal(first.session?.simulated, false);
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });

    test('surfaces expired/init failures honestly without mock fallback', async () => {
      setFakeBrowser('sms_platform_session_active=true');
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/session')) {
          return jsonResponse(
            { success: false, code: 'SESSION_EXPIRED', message: 'Expired' },
            401
          );
        }
        return jsonResponse(
          { success: false, code: 'SESSION_EXPIRED', message: 'Refresh expired' },
          401
        );
      }) as typeof fetch;

      const expired = await platformAuthService.inspectSession();
      assert.equal(expired.status, 'unauthenticated');
      assert.equal(expired.session, null);

      globalThis.fetch = (async () => {
        throw new TypeError('Network down');
      }) as typeof fetch;

      const failed = await platformAuthService.inspectSession();
      assert.equal(failed.status, 'error');
      assert.equal(failed.errorCode, 'NETWORK_ERROR');
      assert.equal(failed.session, null);
    });

    test('login -> PASSWORD_CHANGE_REQUIRED and mfaEnrollmentRequired never create an active session', async () => {
      globalThis.fetch = (async () =>
        jsonResponse(
          createAuthenticatedEnvelope({
            mustChangePassword: true,
            mfaEnrollmentRequired: true,
          })
        )) as typeof fetch;

      const pwRes = await platformAuthService.initiateLogin({
        email: SAMPLE_USER.email,
        password: 'TempPassword!2026',
      });
      assert.equal(pwRes.status, 'restricted');
      if (pwRes.status === 'restricted') {
        assert.equal(pwRes.restricted.reason, 'password_change_required');
        assert.equal(pwRes.restricted.mustChangePassword, true);
        assert.equal(pwRes.restricted.mfaEnrollmentRequired, true);
      }
      assert.equal(platformAuthService.getCachedSession(), null);

      globalThis.fetch = (async () =>
        jsonResponse(
          createAuthenticatedEnvelope({
            mfaEnrollmentRequired: true,
          })
        )) as typeof fetch;

      const mfaEnrollRes = await platformAuthService.initiateLogin({
        email: SAMPLE_USER.email,
        password: 'StrongPassword!2026',
      });
      assert.equal(mfaEnrollRes.status, 'restricted');
      if (mfaEnrollRes.status === 'restricted') {
        assert.equal(mfaEnrollRes.restricted.reason, 'mfa_enrollment_required');
      }
      assert.equal(platformAuthService.getCachedSession(), null);
    });

    test('full real-API MFA login journey + logout clears state honestly', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        fetchCalls.push({ url, init });
        if (url.endsWith('/auth/login')) {
          return jsonResponse({
            success: true,
            data: {
              status: 'requires_2fa',
              challenge: {
                challengeId: SAMPLE_CHALLENGE_ID,
                email: SAMPLE_USER.email,
                expiresAt: '2026-12-22T10:05:00.000Z',
                resendCooldownSeconds: 30,
                attemptsRemaining: 5,
              },
            },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        if (url.endsWith('/auth/login/2fa')) {
          const parsedBody = JSON.parse(String(init?.body ?? '{}'));
          if (parsedBody.code === '111111') {
            return jsonResponse(
              {
                success: false,
                code: 'MFA_INVALID',
                message: 'Invalid two-factor verification code.',
                details: { attemptsRemaining: 4 },
              },
              401
            );
          }
          return jsonResponse(createAuthenticatedEnvelope());
        }
        if (url.endsWith('/auth/me')) {
          return jsonResponse({
            success: true,
            data: {
              sessionId: SAMPLE_SESSION_ID,
              user: SAMPLE_USER,
              roles: ['platform_owner'],
            },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        if (url.endsWith('/rbac/me')) {
          return jsonResponse({
            success: true,
            data: SAMPLE_AUTHZ_SNAPSHOT,
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        if (url.endsWith('/auth/logout')) {
          return jsonResponse({ success: false, message: 'Server error' }, 500);
        }
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const loginRes = await platformAuthService.initiateLogin({
        email: SAMPLE_USER.email,
        password: 'StrongPassword!99',
      });
      assert.equal(loginRes.status, 'requires_2fa');
      assert.equal(platformAuthService.getCachedSession(), null);
      assert.equal(platformAuthService.getPendingChallenge()?.challengeId, SAMPLE_CHALLENGE_ID);

      const badOtp = await platformAuthService.completeTwoFactorLogin({
        challengeId: SAMPLE_CHALLENGE_ID,
        code: '111111',
      });
      assert.equal(badOtp.success, false);
      assert.equal(badOtp.attemptsRemaining, 4);
      assert.equal(platformAuthService.getCachedSession(), null);
      assert.equal(platformAuthService.getPendingChallenge()?.attemptsRemaining, 4);

      const okOtp = await platformAuthService.completeTwoFactorLogin({
        challengeId: SAMPLE_CHALLENGE_ID,
        code: '222333',
      });
      assert.equal(okOtp.success, true);
      assert.equal(platformAuthService.getPendingChallenge(), null);
      assert.equal(platformAuthService.getCachedSession()?.user.id, SAMPLE_USER.id);

      // Failed backend logout still clears local state and truthfully reports backendRevoked: false
      const logoutRes = await platformAuthService.logout();
      assert.equal(logoutRes.backendRevoked, false);
      assert.equal(platformAuthService.getCachedSession(), null);
      assert.equal(platformAuthService.getPendingChallenge(), null);
    });

    test('in-flight session restoration completing after logout is discarded', async () => {
      let releaseSession!: (res: Response) => void;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/session')) {
          return new Promise<Response>((resolve) => {
            releaseSession = resolve;
          });
        }
        if (url.endsWith('/auth/logout')) {
          return jsonResponse({
            success: true,
            data: { loggedOut: true },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const inspectPromise = platformAuthService.inspectSession();
      const logoutRes = await platformAuthService.logout();
      assert.equal(logoutRes.backendRevoked, true);

      releaseSession(
        jsonResponse({
          success: true,
          data: {
            sessionId: SAMPLE_SESSION_ID,
            user: SAMPLE_USER,
            roles: ['platform_owner'],
          },
          timestamp: '2026-12-22T10:00:00.000Z',
        })
      );

      const lateInspect = await inspectPromise;
      assert.equal(lateInspect.status, 'unauthenticated');
      assert.equal(platformAuthService.getCachedSession(), null);
    });
  });

  describe('3. Route Protection Guard (`resolvePlatformAuthGate`) & Next.js `proxy.ts`', () => {
    const activeUser = {
      id: SAMPLE_USER.id,
      name: SAMPLE_USER.displayName,
      email: SAMPLE_USER.email,
      role: 'platform_owner',
      status: 'active' as const,
      createdAt: '',
      twoFactorEnabled: true,
    };

    test('holds on loading while INITIALIZING without false redirect', () => {
      const gate = resolvePlatformAuthGate({
        pathname: '/organizations',
        authState: 'INITIALIZING',
        user: null,
        primaryRole: null,
        permissions: [],
        hasPendingTwoFactor: false,
      });
      assert.equal(gate.action, 'loading');
    });

    test('redirects unauthenticated requests to /login with preserved sanitized returnUrl', () => {
      const gate = resolvePlatformAuthGate({
        pathname: '/organizations',
        search: '?status=active',
        authState: 'UNAUTHENTICATED',
        user: null,
        primaryRole: null,
        permissions: [],
        hasPendingTwoFactor: false,
      });
      assert.deepEqual(gate, {
        action: 'redirect',
        to: '/login?returnUrl=%2Forganizations%3Fstatus%3Dactive&reason=unauthenticated',
      });
    });

    test('blocks pending MFA and restricted accounts from operational routes', () => {
      const mfaGate = resolvePlatformAuthGate({
        pathname: '/organizations',
        search: '?tab=billing',
        authState: 'MFA_REQUIRED',
        user: null,
        primaryRole: null,
        permissions: [],
        hasPendingTwoFactor: true,
      });
      assert.deepEqual(mfaGate, {
        action: 'redirect',
        to: '/2fa?returnUrl=%2Forganizations%3Ftab%3Dbilling',
      });

      const pwGate = resolvePlatformAuthGate({
        pathname: '/',
        authState: 'PASSWORD_CHANGE_REQUIRED',
        user: null,
        primaryRole: null,
        permissions: [],
        hasPendingTwoFactor: false,
        restrictedAccount: {
          reason: 'password_change_required',
          mustChangePassword: true,
          mfaEnrollmentRequired: false,
        },
      });
      assert.equal(pwGate.action, 'restricted');
      if (pwGate.action === 'restricted') {
        assert.equal(pwGate.restricted.reason, 'password_change_required');
      }
    });

    test('allows authorized authenticated access, denies missing permissions, and keeps public auth routes open', () => {
      const allowed = resolvePlatformAuthGate({
        pathname: '/organizations',
        authState: 'AUTHENTICATED',
        user: activeUser,
        primaryRole: 'platform_owner',
        permissions: ['organizations.read'],
        hasPendingTwoFactor: false,
      });
      assert.equal(allowed.action, 'allow');

      const denied = resolvePlatformAuthGate({
        pathname: '/organizations',
        authState: 'AUTHENTICATED',
        user: activeUser,
        primaryRole: 'readonly_auditor',
        permissions: ['platform.overview.read'],
        hasPendingTwoFactor: false,
      });
      assert.equal(denied.action, 'access_denied');

      for (const pubPath of ['/login', '/2fa', '/forgot-password', '/reset-password', '/accept-invitation', '/403', '/access-denied']) {
        const res = resolvePlatformAuthGate({
          pathname: pubPath,
          authState: 'MFA_REQUIRED',
          user: null,
          primaryRole: null,
          permissions: [],
          hasPendingTwoFactor: true,
        });
        assert.equal(res.action, 'allow', `${pubPath} must remain accessible without redirect loops`);
      }
    });

    test('proxy.ts redirects unauthenticated requests, allows refresh-window hint, and prevents login bounce loops', () => {
      const unauthReq = new NextRequest('http://localhost:3001/organizations?status=active');
      const unauthRes = proxy(unauthReq);
      assert.equal(unauthRes.status, 307);
      assert.equal(
        unauthRes.headers.get('location'),
        'http://localhost:3001/login?returnUrl=%2Forganizations%3Fstatus%3Dactive'
      );

      // Hint cookie allows SSR shell load so client can run /auth/refresh for expired 15m access cookie
      const hintProtectedReq = new NextRequest('http://localhost:3001/organizations', {
        headers: { cookie: 'sms_platform_session_active=true' },
      });
      assert.equal(proxy(hintProtectedReq).status, 200);

      // Hint cookie alone MUST NOT redirect away from /login (avoids bounce when access cookie expired)
      const hintLoginReq = new NextRequest('http://localhost:3001/login', {
        headers: { cookie: 'sms_platform_session_active=true' },
      });
      assert.equal(proxy(hintLoginReq).status, 200);

      // Real access cookie allows protected route and redirects plain /login to /, while honoring logout_unconfirmed
      const accessProtectedReq = new NextRequest('http://localhost:3001/organizations', {
        headers: { cookie: 'sms_platform_session=opaque-cookie-value' },
      });
      assert.equal(proxy(accessProtectedReq).status, 200);

      const accessLoginReq = new NextRequest('http://localhost:3001/login', {
        headers: { cookie: 'sms_platform_session=opaque-cookie-value' },
      });
      assert.equal(accessLoginReq.url.includes('/login'), true);
      assert.equal(proxy(accessLoginReq).status, 307);
      assert.equal(proxy(accessLoginReq).headers.get('location'), 'http://localhost:3001/');

      const logoutUnconfirmedReq = new NextRequest(
        'http://localhost:3001/login?reason=logout_unconfirmed',
        { headers: { cookie: 'sms_platform_session=opaque-cookie-value' } }
      );
      assert.equal(proxy(logoutUnconfirmedReq).status, 200);

      const access2faReq = new NextRequest('http://localhost:3001/2fa', {
        headers: { cookie: 'sms_platform_session=opaque-cookie-value' },
      });
      assert.equal(proxy(access2faReq).status, 200);
    });

    test('resolvePlatformAuthGate preserves explicit logout and logout_unconfirmed reasons without clobbering them', () => {
      assert.deepEqual(
        resolvePlatformAuthGate({
          pathname: '/security/sessions',
          authState: 'UNAUTHENTICATED',
          user: null,
          primaryRole: null,
          permissions: [],
          hasPendingTwoFactor: false,
          lastLogoutReason: 'logout',
        }),
        { action: 'redirect', to: '/login?reason=logout' }
      );
      assert.deepEqual(
        resolvePlatformAuthGate({
          pathname: '/security/sessions',
          authState: 'UNAUTHENTICATED',
          user: null,
          primaryRole: null,
          permissions: [],
          hasPendingTwoFactor: false,
          lastLogoutReason: 'logout_unconfirmed',
        }),
        { action: 'redirect', to: '/login?reason=logout_unconfirmed' }
      );
    });
  });
});
