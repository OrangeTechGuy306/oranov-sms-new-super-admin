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
import {
  formatSessionRevocationReason,
  getSessionDisplayStatus,
  parseSessionDeviceMetadata,
} from '@/lib/auth/sessionMetadata';
import {
  INITIAL_PLATFORM_PERMISSIONS,
  INITIAL_PLATFORM_ROLES,
} from '@/lib/iam/fixtures';
import {
  evaluatePlatformRouteAccess,
  resolvePlatformRoutePolicy,
} from '@/lib/iam/rbac';
import { proxy } from '@/proxy';

const CURRENT_SESSION_ID = '01950000-0000-7000-8000-000000000201';
const OTHER_SESSION_ID = '01950000-0000-7000-8000-000000000202';

const SAMPLE_USER = {
  id: '01950000-0000-7000-8000-000000000101',
  email: 'operator@example.org',
  username: null,
  displayName: 'Platform Operator',
  firstName: 'Platform',
  lastName: 'Operator',
  department: 'Security Operations',
  primaryRoleKey: 'platform_owner',
  status: 'ACTIVE' as const,
  mfaEnabled: true,
  emailVerifiedAt: '2026-01-01T00:00:00.000Z',
  lastLoginAt: '2026-12-22T20:00:00.000Z',
  profile: {
    preferredName: 'Operator',
    phone: null,
    jobTitle: 'Lead Operator',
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

describe('Phase 85D3: Super Admin Active Session Visibility & Revocation', () => {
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
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      NEXT_PUBLIC_USE_MOCK_AUTH: 'false',
      NEXT_PUBLIC_PLATFORM_API_BASE_URL: 'http://localhost:4000/api/platform/v1',
    };
    setFakeBrowser('sms_platform_session_active=true');
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: originalDocument,
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
    await platformAuthService.logout().catch(() => {});
  });

  describe('1. Session metadata parsing & status helpers', () => {
    test('parses known browser/OS labels without inferring missing details or geolocation', () => {
      assert.deepEqual(parseSessionDeviceMetadata({ deviceLabel: 'Chrome on macOS' }), {
        browser: 'Chrome',
        operatingSystem: 'macOS',
        label: 'Chrome on macOS',
      });
      assert.deepEqual(parseSessionDeviceMetadata({ deviceLabel: 'cURL on Unknown OS' }), {
        browser: 'cURL',
        operatingSystem: null,
        label: 'cURL',
      });
      assert.deepEqual(parseSessionDeviceMetadata({ deviceLabel: null }), {
        browser: null,
        operatingSystem: null,
        label: null,
      });
      assert.deepEqual(parseSessionDeviceMetadata({ deviceLabel: '  ' }), {
        browser: null,
        operatingSystem: null,
        label: null,
      });
    });

    test('computes EXPIRED status when ACTIVE session expiry timestamp has passed', () => {
      const nowMs = Date.parse('2026-12-22T20:00:00.000Z');
      assert.equal(
        getSessionDisplayStatus(
          { status: 'ACTIVE', expiresAt: '2026-12-22T19:59:59.000Z' },
          nowMs
        ),
        'EXPIRED'
      );
      assert.equal(
        getSessionDisplayStatus(
          { status: 'ACTIVE', expiresAt: '2026-12-22T21:00:00.000Z' },
          nowMs
        ),
        'ACTIVE'
      );
      assert.equal(
        getSessionDisplayStatus(
          { status: 'REVOKED', expiresAt: '2026-12-22T21:00:00.000Z' },
          nowMs
        ),
        'REVOKED'
      );
      assert.equal(
        formatSessionRevocationReason('SECURITY_REVOKED'),
        'Revoked for security reasons'
      );
      assert.equal(
        formatSessionRevocationReason('USER_REVOKED_OTHER_SESSIONS'),
        'Revoked via sign out other devices'
      );
    });
  });

  describe('2. Platform session API contracts & secret stripping', () => {
    test('listSessions sends paginated query parameters and strips unexpected secret fields', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse({
          success: true,
          data: {
            sessions: [
              {
                id: CURRENT_SESSION_ID,
                status: 'ACTIVE',
                ipAddress: '203.0.113.10',
                userAgent: 'Chrome/130',
                deviceLabel: 'Chrome on macOS',
                mfaVerified: true,
                rememberMe: false,
                isCurrent: true,
                lastActivityAt: '2026-12-22T20:00:00.000Z',
                expiresAt: '2026-12-23T04:00:00.000Z',
                createdAt: '2026-12-22T18:00:00.000Z',
                revokedAt: null,
                revocationReason: null,
                refreshToken: 'must-be-stripped',
                tokenHash: 'must-be-stripped',
                familyId: 'must-be-stripped',
              },
            ],
            pagination: {
              page: 2,
              limit: 10,
              total: 11,
              totalPages: 2,
              hasNextPage: false,
              hasPrevPage: true,
            },
          },
          timestamp: '2026-12-22T20:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformAuthApi.listSessions({
        page: 2,
        limit: 10,
        status: 'ACTIVE',
      });

      assert.equal(fetchCalls.length, 1);
      assert.equal(
        fetchCalls[0].url,
        `/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.SESSIONS}?page=2&limit=10&status=ACTIVE`
      );
      assert.equal(fetchCalls[0].init?.credentials, 'include');
      assert.equal(res.sessions.length, 1);
      assert.equal(res.sessions[0].isCurrent, true);
      assert.equal('refreshToken' in res.sessions[0], false);
      assert.equal('tokenHash' in res.sessions[0], false);
      assert.equal('familyId' in res.sessions[0], false);
      assert.deepEqual(res.pagination, {
        page: 2,
        limit: 10,
        total: 11,
        totalPages: 2,
        hasNextPage: false,
        hasPrevPage: true,
      });
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });

    test('revokeSession validates UUID and maps 404, 401, and 429 cleanly', async () => {
      await assert.rejects(
        () => platformAuthApi.revokeSession('not-a-valid-uuid'),
        (err: unknown) => err instanceof PlatformAuthApiError && err.code === 'VALIDATION_ERROR'
      );

      let callIndex = 0;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        callIndex += 1;
        if (callIndex === 1) {
          return jsonResponse(
            {
              success: true,
              data: {
                revoked: true,
                sessionId: OTHER_SESSION_ID,
                currentSessionRevoked: false,
              },
              timestamp: '2026-12-22T20:00:00.000Z',
            },
            200
          );
        }
        if (callIndex === 2) {
          return jsonResponse(
            { success: false, code: 'NOT_FOUND', message: 'Session not found for this user.' },
            404
          );
        }
        if (callIndex === 3) {
          return jsonResponse(
            { success: false, code: 'SESSION_EXPIRED', message: 'Expired' },
            401
          );
        }
        return jsonResponse(
          {
            success: false,
            code: 'RATE_LIMITED',
            message: 'Too many requests',
            details: { retryAfterSeconds: 30 },
          },
          429
        );
      }) as typeof fetch;

      const ok = await platformAuthApi.revokeSession(OTHER_SESSION_ID);
      assert.equal(fetchCalls[0].init?.method, 'DELETE');
      assert.equal(
        fetchCalls[0].url,
        `/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.SESSIONS}/${OTHER_SESSION_ID}`
      );
      assert.deepEqual(ok, {
        revoked: true,
        sessionId: OTHER_SESSION_ID,
        currentSessionRevoked: false,
      });

      await assert.rejects(
        () => platformAuthApi.revokeSession(OTHER_SESSION_ID),
        (err: unknown) => err instanceof PlatformAuthApiError && err.code === 'NOT_FOUND'
      );
      await assert.rejects(
        () => platformAuthApi.revokeSession(OTHER_SESSION_ID),
        (err: unknown) => err instanceof PlatformAuthApiError && err.code === 'SESSION_EXPIRED'
      );
      await assert.rejects(
        () => platformAuthApi.revokeSession(OTHER_SESSION_ID),
        (err: unknown) =>
          err instanceof PlatformAuthApiError &&
          err.code === 'RATE_LIMITED' &&
          err.details.retryAfterSeconds === 30
      );
    });

    test('revokeOtherSessions calls dedicated platform endpoint with credentials include', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse({
          success: true,
          data: {
            revokedCount: 3,
            currentSessionRevoked: false,
            preservedSessionId: CURRENT_SESSION_ID,
          },
          timestamp: '2026-12-22T20:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformAuthApi.revokeOtherSessions();
      assert.equal(fetchCalls[0].init?.method, 'POST');
      assert.equal(
        fetchCalls[0].url,
        `/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.SESSIONS_REVOKE_OTHERS}`
      );
      assert.deepEqual(res, {
        revokedCount: 3,
        currentSessionRevoked: false,
        preservedSessionId: CURRENT_SESSION_ID,
      });
    });
  });

  describe('3. PlatformAuthService reconciliation & fail-closed behavior', () => {
    test('fails closed in mock mode without fabricating sessions', async () => {
      process.env.NEXT_PUBLIC_USE_MOCK_AUTH = 'true';
      const listRes = await platformAuthService.listSessions();
      assert.equal(listRes.status, 'error');
      const revRes = await platformAuthService.revokeSession(OTHER_SESSION_ID);
      assert.equal(revRes.status, 'error');
      const revAllRes = await platformAuthService.revokeOtherSessions();
      assert.equal(revAllRes.status, 'error');
    });

    test('reconciles current auth state after revokeOtherSessions and detects revoked/expired current session', async () => {
      let step = 0;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        step += 1;
        if (url.endsWith(PLATFORM_AUTH_ENDPOINTS.SESSIONS_REVOKE_OTHERS) && step === 1) {
          return jsonResponse({
            success: true,
            data: {
              revokedCount: 2,
              currentSessionRevoked: false,
              preservedSessionId: CURRENT_SESSION_ID,
            },
            timestamp: '2026-12-22T20:00:00.000Z',
          });
        }
        if (url.endsWith(PLATFORM_AUTH_ENDPOINTS.SESSION) && step === 2) {
          return jsonResponse({
            success: true,
            data: {
              sessionId: CURRENT_SESSION_ID,
              user: SAMPLE_USER,
              roles: ['platform_owner'],
            },
            timestamp: '2026-12-22T20:00:00.000Z',
          });
        }
        if (url.endsWith(PLATFORM_AUTH_ENDPOINTS.SESSIONS_REVOKE_OTHERS) && step === 3) {
          return jsonResponse({
            success: true,
            data: {
              revokedCount: 1,
              currentSessionRevoked: true,
            },
            timestamp: '2026-12-22T20:00:00.000Z',
          });
        }
        if (url.endsWith(PLATFORM_AUTH_ENDPOINTS.SESSIONS)) {
          return jsonResponse(
            { success: false, code: 'SESSION_EXPIRED', message: 'Revoked' },
            401
          );
        }
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const okRes = await platformAuthService.revokeOtherSessions();
      assert.equal(okRes.status, 'revoked');
      if (okRes.status === 'revoked') {
        assert.equal(okRes.revokedCount, 2);
        assert.equal(okRes.preservedSessionId, CURRENT_SESSION_ID);
      }

      const currentRevokedRes = await platformAuthService.revokeOtherSessions();
      assert.equal(currentRevokedRes.status, 'current_session_revoked');
      assert.equal(platformAuthService.getCachedSession(), null);

      const expiredListRes = await platformAuthService.listSessions();
      assert.equal(expiredListRes.status, 'session_expired');
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });
  });

  describe('4. Route access, RBAC visibility & UI security contracts', () => {
    test('registers /security/sessions for all active platform roles and denies unauthenticated or suspended operators', () => {
      assert.equal(INITIAL_PLATFORM_PERMISSIONS.length, 52);
      assert.equal(resolvePlatformRoutePolicy('/security/sessions')?.pattern, '/security/sessions');

      for (const role of INITIAL_PLATFORM_ROLES) {
        const res = evaluatePlatformRouteAccess(
          {
            user: {
              id: `u-${role.id}`,
              name: role.name,
              role: role.id,
              status: 'active',
            },
            primaryRole: role.id,
            permissions: role.permissions,
          },
          '/security/sessions'
        );
        assert.equal(res.allowed, true, `Active role ${role.id} must access /security/sessions`);
      }

      assert.equal(evaluatePlatformRouteAccess(null, '/security/sessions').allowed, false);
      assert.equal(
        evaluatePlatformRouteAccess(
          {
            user: { id: 'u-susp', name: 'Suspended', role: 'super_admin', status: 'suspended' },
            primaryRole: 'super_admin',
            permissions: INITIAL_PLATFORM_PERMISSIONS.map((p) => p.id),
          },
          '/security/sessions'
        ).allowed,
        false
      );

      const unauthProxyRes = proxy(new NextRequest('http://localhost:3001/security/sessions'));
      assert.equal(unauthProxyRes.status, 307);
      assert.equal(
        unauthProxyRes.headers.get('location'),
        'http://localhost:3001/login?returnUrl=%2Fsecurity%2Fsessions'
      );
    });

    test('ActiveSessions panel & navigation honor confirmation, anti-duplicate, refresh, permission gating, and zero-storage rules', () => {
      const root = process.cwd();
      const panelSrc = fs.readFileSync(
        path.join(root, 'components/security/PlatformActiveSessionsPanel.tsx'),
        'utf8'
      );
      const topBarSrc = fs.readFileSync(
        path.join(root, 'components/layout/TopBar.tsx'),
        'utf8'
      );
      const sidebarSrc = fs.readFileSync(
        path.join(root, 'components/layout/Sidebar.tsx'),
        'utf8'
      );

      assert.ok(panelSrc.includes('ConfirmDialog'), 'Must confirm destructive revocations');
      assert.ok(panelSrc.includes('actionLockRef'), 'Must guard against duplicate submissions');
      assert.ok(panelSrc.includes('!item.isCurrent && displayStatus === \'ACTIVE\''));
      assert.ok(panelSrc.includes('revokeOtherActiveSessions'));
      assert.ok(panelSrc.includes('listActiveSessions'));
      assert.ok(panelSrc.includes('TableSkeleton'));
      assert.ok(panelSrc.includes('EmptyState'));
      assert.ok(panelSrc.includes('Retry'));
      assert.ok(panelSrc.includes('canManageOperators'));
      assert.ok(panelSrc.includes('location metadata is not collected'));
      assert.equal(panelSrc.includes('localStorage'), false);
      assert.equal(panelSrc.includes('sessionStorage'), false);
      assert.equal(panelSrc.includes('iam.sessions.revoke'), false);
      assert.ok(topBarSrc.includes('/security/sessions'));
      assert.ok(sidebarSrc.includes('/security/sessions'));
    });
  });
});
