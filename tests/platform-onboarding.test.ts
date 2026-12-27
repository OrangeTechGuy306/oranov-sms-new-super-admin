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
import { resolvePlatformAuthGate } from '@/lib/auth/platformRouteGuard';
import {
  buildOnboardingRedirectUrl,
  formatRecoveryCodesDownloadText,
  getRestrictedOnboardingPath,
  isSafeQrCodeDataUrl,
  isValidManualEntryKey,
  resolveOnboardingRouteAction,
  resolveRestrictedOnboardingSteps,
  validateTotpSetupCode,
} from '@/lib/auth/onboardingFlow';
import { evaluatePasswordPolicy } from '@/lib/auth/passwordPolicy';
import { getSafePlatformReturnUrl } from '@/lib/auth/urlSecurity';
import {
  isPlatformPublicAuthPath,
  isPlatformRestrictedSetupPath,
} from '@/lib/auth/platformAuthConfig';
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
  mfaEnabled: false,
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

const SAMPLE_SESSION_ID = '01950000-0000-7000-8000-000000000055';
const SAMPLE_QR_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SAMPLE_MANUAL_KEY = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const SAMPLE_OTPAUTH_URI =
  'otpauth://totp/SMS:platform:owner%40example.org?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=SMS';
const SAMPLE_RECOVERY_CODES = [
  'ABCD-EFGH',
  'JKLM-NPQR',
  'STUV-WXYZ',
  '2345-6789',
  'BCDE-FGHJ',
  'KLMN-PQRS',
  'TUVW-XYZ2',
  '3456-789A',
];

const SAMPLE_AUTHZ_SNAPSHOT = {
  pool: 'PLATFORM' as const,
  platformUserId: SAMPLE_USER.id,
  authzVersion: 4,
  roles: [
    {
      roleId: 'role_owner',
      roleKey: 'platform_owner',
      roleName: 'Platform Owner',
      isSystem: true,
      isSystemCritical: true,
    },
  ],
  grantedPermissions: ['platform.overview.read', 'organizations.read', 'iam.roles.read'],
  deniedPermissions: [],
  effectivePermissions: ['platform.overview.read', 'organizations.read', 'iam.roles.read'],
  computedAt: '2026-12-22T10:05:00.000Z',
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

describe('Phase 85C: Restricted Account Onboarding (Forced Password Change & Mandatory MFA Enrollment)', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  const originalDocument = (globalThis as { document?: unknown }).document;
  const originalWindow = (globalThis as { window?: unknown }).window;

  let fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  let localSpy = createStorageSpy();
  let sessionSpy = createStorageSpy();

  function setFakeBrowser(cookieString = 'sms_platform_session_active=true') {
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
    setFakeBrowser();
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

  describe('1. Password Policy & Totp/QR Validation Helpers', () => {
    test('mirrors backend password strength rules without echoing password values', () => {
      const weak = evaluatePasswordPolicy({
        currentPassword: 'Temp!Password1',
        newPassword: 'Password123!',
        confirmPassword: 'Password123!',
        email: 'owner@example.org',
      });
      assert.equal(weak.valid, false);
      assert.ok(weak.fieldErrors.newPassword?.some((m) => /common/i.test(m)));

      const containsEmail = evaluatePasswordPolicy({
        currentPassword: 'Temp!Password1',
        newPassword: 'MyOwner!Secret99',
        confirmPassword: 'MyOwner!Secret99',
        email: 'owner@example.org',
      });
      assert.equal(containsEmail.valid, false);
      assert.ok(
        containsEmail.fieldErrors.newPassword?.some((m) => /email/i.test(m))
      );
      assert.equal(
        JSON.stringify(containsEmail.fieldErrors).includes('MyOwner!Secret99'),
        false
      );

      const sameAsCurrent = evaluatePasswordPolicy({
        currentPassword: 'K9#mP2!xQ7@zL4$vR8',
        newPassword: 'K9#mP2!xQ7@zL4$vR8',
        confirmPassword: 'K9#mP2!xQ7@zL4$vR8',
      });
      assert.equal(sameAsCurrent.valid, false);
      assert.ok(
        sameAsCurrent.fieldErrors.newPassword?.some((m) => /differ/i.test(m))
      );

      const mismatch = evaluatePasswordPolicy({
        currentPassword: 'Temp!Password1',
        newPassword: 'K9#mP2!xQ7@zL4$vR8',
        confirmPassword: 'K9#mP2!xQ7@zL4$vR9',
      });
      assert.equal(mismatch.valid, false);
      assert.deepEqual(mismatch.fieldErrors.confirmPassword, ['Passwords do not match.']);

      const strong = evaluatePasswordPolicy({
        currentPassword: 'Temp!Password1',
        newPassword: 'K9#mP2!xQ7@zL4$vR8',
        confirmPassword: 'K9#mP2!xQ7@zL4$vR8',
        email: 'owner@example.org',
      });
      assert.equal(strong.valid, true);
      assert.equal(strong.checks.every((c) => c.passed), true);
    });

    test('validates TOTP setup code, PNG QR data URLs, and Base32 manual keys safely', () => {
      assert.equal(validateTotpSetupCode('123456').valid, true);
      assert.equal(validateTotpSetupCode(' 654321 ').normalized, '654321');
      assert.equal(validateTotpSetupCode('12345').valid, false);
      assert.equal(validateTotpSetupCode('abcdef').valid, false);
      assert.equal(validateTotpSetupCode('').valid, false);

      assert.equal(isSafeQrCodeDataUrl(SAMPLE_QR_DATA_URL), true);
      assert.equal(isSafeQrCodeDataUrl('data:image/svg+xml,<svg onload=alert(1)>'), false);
      assert.equal(isSafeQrCodeDataUrl('javascript:alert(1)'), false);
      assert.equal(isSafeQrCodeDataUrl('https://evil.example/qr.png'), false);

      assert.equal(isValidManualEntryKey(SAMPLE_MANUAL_KEY), true);
      assert.equal(isValidManualEntryKey('not-valid-key!'), false);

      const formatted = formatRecoveryCodesDownloadText(SAMPLE_RECOVERY_CODES, SAMPLE_USER.email);
      assert.ok(formatted.includes(SAMPLE_USER.email));
      assert.ok(formatted.includes('ABCD-EFGH'));
    });
  });

  describe('2. Onboarding API Layer Contracts (`platform-auth-api.ts`)', () => {
    test('changePassword posts exact backend contract with revokeOtherSessions: true and maps errors safely', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse({
          success: true,
          data: { changed: true, revokedSessionCount: 2 },
          message: 'Password changed successfully.',
          timestamp: '2026-12-22T10:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformAuthApi.changePassword({
        currentPassword: 'Temp!Password1',
        newPassword: 'K9#mP2!xQ7@zL4$vR8',
        confirmPassword: 'K9#mP2!xQ7@zL4$vR8',
      });

      assert.deepEqual(res, { changed: true, revokedSessionCount: 2 });
      assert.equal(fetchCalls[0].url, `/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.CHANGE_PASSWORD}`);
      assert.equal(fetchCalls[0].init?.method, 'POST');
      assert.equal(fetchCalls[0].init?.credentials, 'include');
      assert.deepEqual(JSON.parse(String(fetchCalls[0].init?.body)), {
        currentPassword: 'Temp!Password1',
        newPassword: 'K9#mP2!xQ7@zL4$vR8',
        confirmPassword: 'K9#mP2!xQ7@zL4$vR8',
        revokeOtherSessions: true,
      });

      // Wrong current password vs expired session
      globalThis.fetch = (async () =>
        jsonResponse(
          {
            success: false,
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Current password is incorrect.',
          },
          401
        )) as typeof fetch;

      await assert.rejects(
        () =>
          platformAuthApi.changePassword({
            currentPassword: 'WrongPassword!1',
            newPassword: 'K9#mP2!xQ7@zL4$vR8',
            confirmPassword: 'K9#mP2!xQ7@zL4$vR8',
          }),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'INVALID_CURRENT_PASSWORD');
          assert.equal(err.message.includes('WrongPassword!1'), false);
          return true;
        }
      );

      globalThis.fetch = (async () =>
        jsonResponse(
          {
            success: false,
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Authentication is required.',
          },
          401
        )) as typeof fetch;

      await assert.rejects(
        () =>
          platformAuthApi.changePassword({
            currentPassword: 'Temp!Password1',
            newPassword: 'K9#mP2!xQ7@zL4$vR8',
            confirmPassword: 'K9#mP2!xQ7@zL4$vR8',
          }),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'SESSION_EXPIRED');
          return true;
        }
      );

      // Field validation errors preserved
      globalThis.fetch = (async () =>
        jsonResponse(
          {
            success: false,
            code: 'VALIDATION_ERROR',
            message: 'Password does not meet security requirements.',
            errors: { newPassword: ['Password must be at least 12 characters long.'] },
          },
          422
        )) as typeof fetch;

      await assert.rejects(
        () =>
          platformAuthApi.changePassword({
            currentPassword: 'Temp!Password1',
            newPassword: 'K9#mP2!xQ',
            confirmPassword: 'K9#mP2!xQ',
          }),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'VALIDATION_ERROR');
          assert.deepEqual(err.fieldErrors?.newPassword, [
            'Password must be at least 12 characters long.',
          ]);
          return true;
        }
      );

      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });

    test('initiateMfaEnrollment & confirmMfaEnrollment validate payloads and reject unsafe QR/secret values', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        if (String(input).endsWith('/mfa/enroll')) {
          return jsonResponse({
            success: true,
            data: {
              otpauthUri: SAMPLE_OTPAUTH_URI,
              qrCodeDataUrl: SAMPLE_QR_DATA_URL,
              manualEntryKey: SAMPLE_MANUAL_KEY,
              expiresAt: '2026-12-22T10:15:00.000Z',
            },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        return jsonResponse({
          success: true,
          data: {
            enabled: true,
            recoveryCodes: SAMPLE_RECOVERY_CODES,
          },
          timestamp: '2026-12-22T10:01:00.000Z',
        });
      }) as typeof fetch;

      const enrolled = await platformAuthApi.initiateMfaEnrollment();
      assert.equal(enrolled.manualEntryKey, SAMPLE_MANUAL_KEY);
      assert.equal(enrolled.qrCodeDataUrl, SAMPLE_QR_DATA_URL);
      assert.equal(fetchCalls[0].url, `/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.MFA_ENROLL}`);
      assert.equal(fetchCalls[0].init?.credentials, 'include');

      const confirmed = await platformAuthApi.confirmMfaEnrollment({ code: '123456' });
      assert.equal(confirmed.enabled, true);
      assert.deepEqual(confirmed.recoveryCodes, SAMPLE_RECOVERY_CODES);
      assert.equal(fetchCalls[1].url, `/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.MFA_VERIFY}`);
      assert.deepEqual(JSON.parse(String(fetchCalls[1].init?.body)), { code: '123456' });

      // Unsafe SVG QR code rejected by Zod
      globalThis.fetch = (async () =>
        jsonResponse({
          success: true,
          data: {
            otpauthUri: SAMPLE_OTPAUTH_URI,
            qrCodeDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
            manualEntryKey: SAMPLE_MANUAL_KEY,
            expiresAt: '2026-12-22T10:15:00.000Z',
          },
          timestamp: '2026-12-22T10:00:00.000Z',
        })) as typeof fetch;

      await assert.rejects(
        () => platformAuthApi.initiateMfaEnrollment(),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'INVALID_RESPONSE');
          return true;
        }
      );

      // Expired enrollment & already-enabled mapped distinctly
      globalThis.fetch = (async () =>
        jsonResponse(
          {
            success: false,
            code: 'BAD_REQUEST',
            message: 'MFA enrollment session is missing or expired. Please initiate enrollment again.',
          },
          400
        )) as typeof fetch;

      await assert.rejects(
        () => platformAuthApi.confirmMfaEnrollment({ code: '123456' }),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'MFA_ENROLLMENT_EXPIRED');
          return true;
        }
      );

      globalThis.fetch = (async () =>
        jsonResponse(
          {
            success: false,
            code: 'BAD_REQUEST',
            message: 'Multi-factor authentication is already enabled on this account.',
          },
          400
        )) as typeof fetch;

      await assert.rejects(
        () => platformAuthApi.initiateMfaEnrollment(),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'MFA_ALREADY_ENABLED');
          return true;
        }
      );

      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });
  });

  describe('3. Restricted-Account Service Transitions (`platformAuthService`)', () => {
    test('password change re-fetches /auth/session and advances to MFA enrollment when mfaEnrollmentRequired remains true', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        fetchCalls.push({ url });
        if (url.endsWith('/auth/change-password')) {
          return jsonResponse({
            success: true,
            data: { changed: true, revokedSessionCount: 1 },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        if (url.endsWith('/auth/session')) {
          return jsonResponse({
            success: true,
            data: {
              sessionId: SAMPLE_SESSION_ID,
              user: SAMPLE_USER,
              roles: ['platform_owner'],
              mustChangePassword: false,
              mfaEnrollmentRequired: true,
            },
            timestamp: '2026-12-22T10:00:01.000Z',
          });
        }
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const { result, session } = await platformAuthService.changePassword({
        currentPassword: 'Temp!Password1',
        newPassword: 'K9#mP2!xQ7@zL4$vR8',
        confirmPassword: 'K9#mP2!xQ7@zL4$vR8',
      });

      assert.equal(session, undefined);
      assert.equal(result.status, 'restricted');
      if (result.status === 'restricted') {
        assert.equal(result.restricted.reason, 'mfa_enrollment_required');
        assert.equal(result.restricted.mustChangePassword, false);
        assert.equal(result.restricted.mfaEnrollmentRequired, true);
      }
      assert.equal(platformAuthService.getCachedSession(), null);
      assert.deepEqual(
        fetchCalls.map((c) => c.url),
        ['/api/platform/v1/auth/change-password', '/api/platform/v1/auth/session']
      );
    });

    test('password change refuses to unlock console if backend still reports mustChangePassword: true', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/change-password')) {
          return jsonResponse({
            success: true,
            data: { changed: true, revokedSessionCount: 0 },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        if (url.endsWith('/auth/session')) {
          return jsonResponse({
            success: true,
            data: {
              sessionId: SAMPLE_SESSION_ID,
              user: SAMPLE_USER,
              roles: ['platform_owner'],
              mustChangePassword: true,
              mfaEnrollmentRequired: true,
            },
            timestamp: '2026-12-22T10:00:01.000Z',
          });
        }
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const { result, session } = await platformAuthService.changePassword({
        currentPassword: 'Temp!Password1',
        newPassword: 'K9#mP2!xQ7@zL4$vR8',
        confirmPassword: 'K9#mP2!xQ7@zL4$vR8',
      });

      assert.equal(session, undefined);
      assert.equal(result.status, 'still_restricted');
      assert.equal(platformAuthService.getCachedSession(), null);
    });

    test('password change hydrates /rbac/me when both restrictions are cleared', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        fetchCalls.push({ url });
        if (url.endsWith('/auth/change-password')) {
          return jsonResponse({
            success: true,
            data: { changed: true, revokedSessionCount: 0 },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        if (url.endsWith('/auth/session')) {
          return jsonResponse({
            success: true,
            data: {
              sessionId: SAMPLE_SESSION_ID,
              user: { ...SAMPLE_USER, mfaEnabled: true },
              roles: ['platform_owner'],
              mustChangePassword: false,
              mfaEnrollmentRequired: false,
            },
            timestamp: '2026-12-22T10:00:01.000Z',
          });
        }
        if (url.endsWith('/rbac/me')) {
          return jsonResponse({
            success: true,
            data: SAMPLE_AUTHZ_SNAPSHOT,
            timestamp: '2026-12-22T10:00:02.000Z',
          });
        }
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const { result, session } = await platformAuthService.changePassword({
        currentPassword: 'Temp!Password1',
        newPassword: 'K9#mP2!xQ7@zL4$vR8',
        confirmPassword: 'K9#mP2!xQ7@zL4$vR8',
      });

      assert.equal(result.status, 'authenticated');
      assert.equal(session?.permissionIds.length, 3);
      assert.equal(platformAuthService.getCachedSession()?.user.id, SAMPLE_USER.id);
      assert.deepEqual(
        fetchCalls.map((c) => c.url),
        [
          '/api/platform/v1/auth/change-password',
          '/api/platform/v1/auth/session',
          '/api/platform/v1/rbac/me',
        ]
      );
    });

    test('confirmMfaEnrollment verifies /auth/session, preserves mustChangePassword restriction, handles permissions error, and hydrates /rbac/me when clear', async () => {
      // Case A: MFA cleared, mustChangePassword still true
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/mfa/verify')) {
          return jsonResponse({
            success: true,
            data: { enabled: true, recoveryCodes: SAMPLE_RECOVERY_CODES },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        if (url.endsWith('/auth/session')) {
          return jsonResponse({
            success: true,
            data: {
              sessionId: SAMPLE_SESSION_ID,
              user: { ...SAMPLE_USER, mfaEnabled: true },
              roles: ['platform_owner'],
              mustChangePassword: true,
              mfaEnrollmentRequired: false,
            },
            timestamp: '2026-12-22T10:00:01.000Z',
          });
        }
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const caseA = await platformAuthService.confirmMfaEnrollment('123456');
      assert.equal(caseA.session, undefined);
      assert.equal(caseA.result.status, 'restricted');
      if (caseA.result.status === 'restricted') {
        assert.equal(caseA.result.restricted.reason, 'password_change_required');
        assert.deepEqual(caseA.result.recoveryCodes, SAMPLE_RECOVERY_CODES);
      }

      // Case B: MFA still required on server -> never claim unlocked
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/mfa/verify')) {
          return jsonResponse({
            success: true,
            data: { enabled: true, recoveryCodes: SAMPLE_RECOVERY_CODES },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        return jsonResponse({
          success: true,
          data: {
            sessionId: SAMPLE_SESSION_ID,
            user: SAMPLE_USER,
            roles: ['platform_owner'],
            mustChangePassword: false,
            mfaEnrollmentRequired: true,
          },
          timestamp: '2026-12-22T10:00:01.000Z',
        });
      }) as typeof fetch;

      const caseB = await platformAuthService.confirmMfaEnrollment('123456');
      assert.equal(caseB.session, undefined);
      assert.equal(caseB.result.status, 'still_restricted');

      // Case C: MFA cleared, /rbac/me fails -> returns permissions_error while preserving recovery codes
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/mfa/verify')) {
          return jsonResponse({
            success: true,
            data: { enabled: true, recoveryCodes: SAMPLE_RECOVERY_CODES },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        if (url.endsWith('/auth/session')) {
          return jsonResponse({
            success: true,
            data: {
              sessionId: SAMPLE_SESSION_ID,
              user: { ...SAMPLE_USER, mfaEnabled: true },
              roles: ['platform_owner'],
              mustChangePassword: false,
              mfaEnrollmentRequired: false,
            },
            timestamp: '2026-12-22T10:00:01.000Z',
          });
        }
        return jsonResponse({ success: false, message: 'RBAC temporarily unavailable' }, 503);
      }) as typeof fetch;

      const caseC = await platformAuthService.confirmMfaEnrollment('123456');
      assert.equal(caseC.session, undefined);
      assert.equal(caseC.result.status, 'permissions_error');
      if (caseC.result.status === 'permissions_error') {
        assert.deepEqual(caseC.result.recoveryCodes, SAMPLE_RECOVERY_CODES);
      }

      // Case D: Both cleared and /rbac/me succeeds -> authenticated with effective permissions
      fetchCalls = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        fetchCalls.push({ url });
        if (url.endsWith('/mfa/verify')) {
          return jsonResponse({
            success: true,
            data: { enabled: true, recoveryCodes: SAMPLE_RECOVERY_CODES },
            timestamp: '2026-12-22T10:00:00.000Z',
          });
        }
        if (url.endsWith('/auth/session')) {
          return jsonResponse({
            success: true,
            data: {
              sessionId: SAMPLE_SESSION_ID,
              user: { ...SAMPLE_USER, mfaEnabled: true },
              roles: ['platform_owner'],
              mustChangePassword: false,
              mfaEnrollmentRequired: false,
            },
            timestamp: '2026-12-22T10:00:01.000Z',
          });
        }
        if (url.endsWith('/rbac/me')) {
          return jsonResponse({
            success: true,
            data: SAMPLE_AUTHZ_SNAPSHOT,
            timestamp: '2026-12-22T10:00:02.000Z',
          });
        }
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const caseD = await platformAuthService.confirmMfaEnrollment('654321');
      assert.equal(caseD.result.status, 'authenticated');
      assert.deepEqual(caseD.session?.permissionIds, SAMPLE_AUTHZ_SNAPSHOT.effectivePermissions);
      assert.deepEqual(
        fetchCalls.map((c) => c.url),
        [
          '/api/platform/v1/auth/mfa/verify',
          '/api/platform/v1/auth/session',
          '/api/platform/v1/rbac/me',
        ]
      );

      // No secrets persisted to localStorage / sessionStorage
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });

    test('handles session expiration during MFA enrollment init and confirm cleanly', async () => {
      globalThis.fetch = (async () =>
        jsonResponse(
          { success: false, code: 'SESSION_EXPIRED', message: 'Session expired' },
          401
        )) as typeof fetch;

      const initRes = await platformAuthService.initiateMfaEnrollment();
      assert.equal(initRes.status, 'session_expired');

      const confirmRes = await platformAuthService.confirmMfaEnrollment('123456');
      assert.equal(confirmRes.result.status, 'session_expired');
      assert.equal(platformAuthService.getCachedSession(), null);
    });
  });

  describe('4. Routing, Refresh Recovery, Loop Prevention & Storage Hygiene', () => {
    test('routes restricted accounts deterministically to /change-password or /mfa-enroll with safe returnUrl', () => {
      assert.equal(
        getRestrictedOnboardingPath({
          reason: 'password_change_required',
          mustChangePassword: true,
          mfaEnrollmentRequired: true,
        }),
        '/change-password'
      );
      assert.equal(
        getRestrictedOnboardingPath({
          reason: 'mfa_enrollment_required',
          mustChangePassword: false,
          mfaEnrollmentRequired: true,
        }),
        '/mfa-enroll'
      );
      assert.equal(
        buildOnboardingRedirectUrl(
          {
            reason: 'password_change_required',
            mustChangePassword: true,
            mfaEnrollmentRequired: true,
          },
          '/organizations?status=active'
        ),
        '/change-password?returnUrl=%2Forganizations%3Fstatus%3Dactive'
      );
      // Open redirect blocked
      assert.equal(
        buildOnboardingRedirectUrl(
          {
            reason: 'mfa_enrollment_required',
            mustChangePassword: false,
            mfaEnrollmentRequired: true,
          },
          '//evil.example/steal'
        ),
        '/mfa-enroll'
      );
      // Never return to onboarding routes after completion
      assert.equal(getSafePlatformReturnUrl('/change-password', '/'), '/');
      assert.equal(getSafePlatformReturnUrl('/mfa-enroll?returnUrl=/x', '/'), '/');

      const pwGate = resolvePlatformAuthGate({
        pathname: '/organizations',
        search: '?tab=active',
        authState: 'PASSWORD_CHANGE_REQUIRED',
        user: null,
        primaryRole: null,
        permissions: [],
        hasPendingTwoFactor: false,
        restrictedAccount: {
          reason: 'password_change_required',
          mustChangePassword: true,
          mfaEnrollmentRequired: true,
        },
      });
      assert.equal(pwGate.action, 'restricted');
      if (pwGate.action === 'restricted') {
        assert.equal(
          pwGate.redirectTo,
          '/change-password?returnUrl=%2Forganizations%3Ftab%3Dactive'
        );
      }

      const mfaGate = resolvePlatformAuthGate({
        pathname: '/audit-logs',
        authState: 'MFA_ENROLLMENT_REQUIRED',
        user: null,
        primaryRole: null,
        permissions: [],
        hasPendingTwoFactor: false,
      });
      assert.equal(mfaGate.action, 'restricted');
      if (mfaGate.action === 'restricted') {
        assert.equal(mfaGate.redirectTo, '/mfa-enroll?returnUrl=%2Faudit-logs');
      }
    });

    test('resolveOnboardingRouteAction handles all restricted states, refresh recovery, and keeps recovery codes visible', () => {
      assert.deepEqual(
        resolveOnboardingRouteAction({
          route: 'change-password',
          authState: 'PASSWORD_CHANGE_REQUIRED',
          restrictedAccount: {
            reason: 'password_change_required',
            mustChangePassword: true,
            mfaEnrollmentRequired: true,
          },
        }),
        { action: 'render' }
      );

      assert.deepEqual(
        resolveOnboardingRouteAction({
          route: 'change-password',
          authState: 'MFA_ENROLLMENT_REQUIRED',
          restrictedAccount: {
            reason: 'mfa_enrollment_required',
            mustChangePassword: false,
            mfaEnrollmentRequired: true,
          },
          returnUrl: '/organizations',
        }),
        { action: 'redirect', to: '/mfa-enroll?returnUrl=%2Forganizations' }
      );

      assert.deepEqual(
        resolveOnboardingRouteAction({
          route: 'mfa-enroll',
          authState: 'PASSWORD_CHANGE_REQUIRED',
          restrictedAccount: {
            reason: 'password_change_required',
            mustChangePassword: true,
            mfaEnrollmentRequired: false,
          },
          returnUrl: '/organizations',
        }),
        { action: 'redirect', to: '/change-password?returnUrl=%2Forganizations' }
      );

      // Recovery codes remain rendered even after authState transitions to AUTHENTICATED
      assert.deepEqual(
        resolveOnboardingRouteAction({
          route: 'mfa-enroll',
          authState: 'AUTHENTICATED',
          restrictedAccount: null,
          returnUrl: '/organizations',
          hasRecoveryCodesToShow: true,
        }),
        { action: 'render' }
      );

      // Recovery codes remain rendered if password change is still required
      assert.deepEqual(
        resolveOnboardingRouteAction({
          route: 'mfa-enroll',
          authState: 'PASSWORD_CHANGE_REQUIRED',
          restrictedAccount: {
            reason: 'password_change_required',
            mustChangePassword: true,
            mfaEnrollmentRequired: false,
          },
          hasRecoveryCodesToShow: true,
        }),
        { action: 'render' }
      );

      // Without recovery codes, authenticated user is redirected to safe destination
      assert.deepEqual(
        resolveOnboardingRouteAction({
          route: 'mfa-enroll',
          authState: 'AUTHENTICATED',
          restrictedAccount: null,
          returnUrl: '/organizations',
          hasRecoveryCodesToShow: false,
        }),
        { action: 'redirect', to: '/organizations' }
      );

      // Expired session redirects cleanly to /login?reason=expired
      assert.deepEqual(
        resolveOnboardingRouteAction({
          route: 'change-password',
          authState: 'SESSION_EXPIRED',
          restrictedAccount: null,
          returnUrl: '/organizations',
        }),
        { action: 'redirect', to: '/login?returnUrl=%2Forganizations&reason=expired' }
      );

      assert.deepEqual(
        resolveOnboardingRouteAction({
          route: 'mfa-enroll',
          authState: 'AUTHENTICATED',
          restrictedAccount: null,
          returnUrl: '/organizations',
          isConfirmingMfa: true,
        }),
        { action: 'render' }
      );

      assert.deepEqual(
        resolveOnboardingRouteAction({
          route: 'mfa-enroll',
          authState: 'PASSWORD_CHANGE_REQUIRED',
          restrictedAccount: {
            reason: 'password_change_required',
            mustChangePassword: true,
            mfaEnrollmentRequired: false,
          },
          returnUrl: '/organizations',
          isConfirmingMfa: true,
        }),
        { action: 'render' }
      );

      assert.deepEqual(
        resolveOnboardingRouteAction({
          route: 'mfa-enroll',
          authState: 'ERROR',
          restrictedAccount: null,
          returnUrl: '/organizations',
          isConfirmingMfa: true,
        }),
        { action: 'render' }
      );

      // Multi-step progress descriptors reflect transition
      const bothStep1 = resolveRestrictedOnboardingSteps({
        activeStep: 'password',
        mustChangePassword: true,
        mfaEnrollmentRequired: true,
      });
      assert.deepEqual(
        bothStep1.map((s) => `${s.id}:${s.status}`),
        ['password:current', 'mfa:upcoming']
      );

      const bothStep2 = resolveRestrictedOnboardingSteps({
        activeStep: 'mfa',
        mustChangePassword: false,
        mfaEnrollmentRequired: true,
        passwordChangeCompletedInFlow: true,
      });
      assert.deepEqual(
        bothStep2.map((s) => `${s.id}:${s.status}`),
        ['password:completed', 'mfa:current']
      );
    });

    test('proxy.ts protects /change-password and /mfa-enroll from unauthenticated visitors while allowing browser refresh with session cookies', () => {
      assert.equal(isPlatformPublicAuthPath('/change-password'), true);
      assert.equal(isPlatformPublicAuthPath('/mfa-enroll'), true);
      assert.equal(isPlatformRestrictedSetupPath('/change-password'), true);
      assert.equal(isPlatformRestrictedSetupPath('/mfa-enroll'), true);

      // No cookie -> redirect to /login?reason=unauthenticated
      const unauthPw = proxy(new NextRequest('http://localhost:3001/change-password'));
      assert.equal(unauthPw.status, 307);
      assert.equal(
        unauthPw.headers.get('location'),
        'http://localhost:3001/login?reason=unauthenticated'
      );

      const unauthMfa = proxy(new NextRequest('http://localhost:3001/mfa-enroll'));
      assert.equal(unauthMfa.status, 307);
      assert.equal(
        unauthMfa.headers.get('location'),
        'http://localhost:3001/login?reason=unauthenticated'
      );

      // Refresh with access cookie stays on /change-password and /mfa-enroll (no bounce to /)
      const cookiePw = proxy(
        new NextRequest('http://localhost:3001/change-password', {
          headers: { cookie: 'sms_platform_session=opaque-session' },
        })
      );
      assert.equal(cookiePw.status, 200);

      const cookieMfa = proxy(
        new NextRequest('http://localhost:3001/mfa-enroll', {
          headers: { cookie: 'sms_platform_session=opaque-session' },
        })
      );
      assert.equal(cookieMfa.status, 200);

      // Refresh with expired access cookie + active refresh hint cookie still loads shell for silent refresh
      const hintMfa = proxy(
        new NextRequest('http://localhost:3001/mfa-enroll', {
          headers: { cookie: 'sms_platform_session_active=true' },
        })
      );
      assert.equal(hintMfa.status, 200);
    });

    test('new onboarding components never use localStorage, sessionStorage, console.log, or dangerouslySetInnerHTML', () => {
      const files = [
        'app/change-password/page.tsx',
        'app/mfa-enroll/page.tsx',
        'components/auth/OnboardingProgress.tsx',
        'components/auth/PlatformChangePasswordForm.tsx',
        'components/auth/PlatformMfaEnrollmentForm.tsx',
        'lib/auth/onboardingFlow.ts',
        'lib/auth/passwordPolicy.ts',
      ];
      for (const rel of files) {
        const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
        assert.equal(src.includes('localStorage'), false, `${rel} must not use localStorage`);
        assert.equal(src.includes('sessionStorage'), false, `${rel} must not use sessionStorage`);
        assert.equal(src.includes('console.log'), false, `${rel} must not call console.log`);
        assert.equal(
          src.includes('dangerouslySetInnerHTML'),
          false,
          `${rel} must not use dangerouslySetInnerHTML`
        );
      }
    });

    test('PlatformMfaEnrollmentForm is React StrictMode double-mount safe (never discards single-shot init response via local cancelled flag)', () => {
      const src = fs.readFileSync(
        path.join(process.cwd(), 'components/auth/PlatformMfaEnrollmentForm.tsx'),
        'utf8'
      );
      assert.ok(src.includes('initStartedRef.current'));
      assert.ok(src.includes('enrollRequestSeqRef.current'));
      assert.ok(src.includes('isMountedRef.current'));
      assert.equal(
        /let\s+cancelled\s*=\s*false/.test(src),
        false,
        'Must not pair initStartedRef with a local cancelled flag that breaks React StrictMode dev remounts'
      );
    });
  });
});
