import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import {
  platformAuthApi,
  platformAcceptInvitationRequestPayloadSchema,
  PlatformAuthApiError,
  PLATFORM_AUTH_ENDPOINTS,
} from '@/lib/api/platform-auth-api';
import { platformAuthService } from '@/lib/auth/platformAuthService';
import { evaluatePasswordPolicy } from '@/lib/auth/passwordPolicy';
import { resolveOnboardingRouteAction } from '@/lib/auth/onboardingFlow';
import { resolvePlatformAuthGate } from '@/lib/auth/platformRouteGuard';
import { proxy } from '@/proxy';

const SAMPLE_INVITE_TOKEN = 'plat_inv__0123456789abcdef_0123456789abcdef_XYZ';
const SAMPLE_INVITATION_PREVIEW = {
  email: 'new.operator@example.org',
  name: 'New Operator',
  department: 'Platform Operations',
  role: 'security_admin',
  roleLabel: 'Security Administrator',
  expiresAt: '2026-12-26T12:00:00.000Z',
  requireMfa: true,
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

describe('Phase 85D2: Super Admin Invitation Acceptance & Account Activation', () => {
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

  describe('1. Invitation Verification & Distinct Status States', () => {
    test('rejects missing, too-short, and too-long tokens before calling the backend', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse({});
      }) as typeof fetch;

      assert.deepEqual(await platformAuthService.verifyInvitation(''), {
        valid: false,
        reason: 'missing',
      });
      assert.deepEqual(await platformAuthService.verifyInvitation('short'), {
        valid: false,
        reason: 'invalid',
      });
      assert.deepEqual(await platformAuthService.verifyInvitation('a'.repeat(513)), {
        valid: false,
        reason: 'invalid',
      });
      assert.equal(fetchCalls.length, 0);
    });

    test('verifies valid token, strips any echoed raw token, and stores nothing in browser storage', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse({
          success: true,
          data: {
            valid: true,
            invitation: {
              ...SAMPLE_INVITATION_PREVIEW,
              // Simulate an older backend echoing the raw secret token; Zod must strip it.
              token: SAMPLE_INVITE_TOKEN,
            },
          },
          timestamp: '2026-12-22T21:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformAuthService.verifyInvitation(SAMPLE_INVITE_TOKEN);
      assert.equal(res.valid, true);
      assert.deepEqual(res.invitation, SAMPLE_INVITATION_PREVIEW);
      assert.equal('token' in (res.invitation ?? {}), false);
      assert.ok(
        fetchCalls[0].url.startsWith(`/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.INVITATION_VERIFY}`)
      );
      assert.equal(fetchCalls[0].init?.credentials, 'include');
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });

    test('maps invalid, expired, revoked, already_used, restricted, rate_limited, and error states cleanly', async () => {
      const reasons = ['invalid', 'expired', 'revoked', 'already_used', 'restricted'] as const;
      for (const reason of reasons) {
        globalThis.fetch = (async () =>
          jsonResponse({
            success: true,
            data: { valid: false, reason },
            timestamp: '2026-12-22T21:00:00.000Z',
          })) as typeof fetch;
        const res = await platformAuthService.verifyInvitation(SAMPLE_INVITE_TOKEN);
        assert.deepEqual(res, { valid: false, reason });
      }

      globalThis.fetch = (async () =>
        jsonResponse(
          {
            success: false,
            code: 'RATE_LIMITED',
            message: 'Too many requests.',
            details: { retryAfterSeconds: 30 },
          },
          429
        )) as typeof fetch;
      const limited = await platformAuthService.verifyInvitation(SAMPLE_INVITE_TOKEN);
      assert.equal(limited.valid, false);
      assert.equal(limited.reason, 'rate_limited');
      assert.equal(limited.retryAfterSeconds, 30);

      globalThis.fetch = (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;
      const networkErr = await platformAuthService.verifyInvitation(SAMPLE_INVITE_TOKEN);
      assert.equal(networkErr.valid, false);
      assert.equal(networkErr.reason, 'error');
    });

    test('fails closed when mock auth mode is enabled', async () => {
      process.env.NEXT_PUBLIC_USE_MOCK_AUTH = 'true';
      const verifyRes = await platformAuthService.verifyInvitation(SAMPLE_INVITE_TOKEN);
      assert.equal(verifyRes.valid, false);
      assert.equal(verifyRes.reason, 'error');

      const acceptRes = await platformAuthService.acceptInvitation({
        token: SAMPLE_INVITE_TOKEN,
        password: 'Strong!Password2026#',
        confirmPassword: 'Strong!Password2026#',
      });
      assert.equal(acceptRes.status, 'error');
    });
  });

  describe('2. Password Validation, Strict Acceptance & Failure Mapping', () => {
    test('rejects mismatched passwords, short passwords, and client-supplied role fields before network call', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse({});
      }) as typeof fetch;

      await assert.rejects(
        () =>
          platformAuthApi.acceptInvitation({
            token: SAMPLE_INVITE_TOKEN,
            password: 'Strong!Password2026#',
            confirmPassword: 'Different!Password2026#',
          }),
        (err: unknown) => {
          assert.ok(err instanceof PlatformAuthApiError);
          assert.equal(err.code, 'VALIDATION_ERROR');
          return true;
        }
      );

      const strictSchemaResult = platformAcceptInvitationRequestPayloadSchema.safeParse({
        token: SAMPLE_INVITE_TOKEN,
        password: 'Strong!Password2026#',
        confirmPassword: 'Strong!Password2026#',
        roleKey: 'platform_owner',
      });
      assert.equal(strictSchemaResult.success, false);

      // Verify shared password policy enforces email local-part exclusion
      const identityCheck = evaluatePasswordPolicy({
        newPassword: 'MyNew.Operator!2026#',
        confirmPassword: 'MyNew.Operator!2026#',
        email: SAMPLE_INVITATION_PREVIEW.email,
        requireCurrentPassword: false,
      });
      assert.equal(identityCheck.valid, false);
      assert.ok(
        identityCheck.fieldErrors.newPassword?.some((m) =>
          m.toLowerCase().includes('email')
        )
      );
      assert.equal(fetchCalls.length, 0);

      // Even if a runtime caller attaches extra fields, acceptInvitation never transmits them
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse({
          success: true,
          data: {
            success: true,
            message: 'Activated.',
            invitationId: 'inv-1',
            email: SAMPLE_INVITATION_PREVIEW.email,
            role: 'support_lead',
            roleLabel: 'Support Lead',
            requireMfa: true,
            mfaEnrollmentRequired: true,
            idempotentReplay: false,
          },
          timestamp: '2026-12-22T21:05:00.000Z',
        });
      }) as typeof fetch;

      await platformAuthApi.acceptInvitation({
        token: SAMPLE_INVITE_TOKEN,
        password: 'Strong!Password2026#',
        confirmPassword: 'Strong!Password2026#',
        ...({ roleKey: 'platform_owner', permissions: ['*'] } as Record<string, unknown>),
      });
      assert.equal(fetchCalls.length, 1);
      const sentBody = JSON.parse(String(fetchCalls[0].init?.body)) as Record<string, unknown>;
      assert.equal('roleKey' in sentBody, false);
      assert.equal('permissions' in sentBody, false);
    });

    test('accepts valid invitation without auto-authenticating and never sends role/permission fields', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResponse({
          success: true,
          data: {
            success: true,
            message:
              'Platform operator account activated successfully. Sign in and complete TOTP MFA enrollment.',
            invitationId: '01950000-0000-7000-8000-000000000123',
            email: SAMPLE_INVITATION_PREVIEW.email,
            role: 'security_admin',
            roleLabel: 'Security Administrator',
            requireMfa: true,
            mfaEnrollmentRequired: true,
            idempotentReplay: false,
          },
          timestamp: '2026-12-22T21:05:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformAuthService.acceptInvitation({
        token: SAMPLE_INVITE_TOKEN,
        name: 'New Operator',
        password: 'Strong!Password2026#',
        confirmPassword: 'Strong!Password2026#',
        idempotencyKey: 'plat-inv-accept-test-001',
      });

      assert.equal(res.status, 'accepted');
      if (res.status === 'accepted') {
        assert.equal(res.role, 'security_admin');
        assert.equal(res.mfaEnrollmentRequired, true);
        assert.equal(res.idempotentReplay, false);
      }

      assert.equal(
        fetchCalls[0].url,
        `/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.INVITATION_ACCEPT}`
      );
      assert.equal(fetchCalls[0].init?.method, 'POST');
      assert.equal(fetchCalls[0].init?.credentials, 'include');
      const sentBody = JSON.parse(String(fetchCalls[0].init?.body)) as Record<string, unknown>;
      assert.deepEqual(Object.keys(sentBody).sort(), [
        'confirmPassword',
        'idempotencyKey',
        'name',
        'password',
        'token',
      ]);
      assert.equal('role' in sentBody, false);
      assert.equal('roleKey' in sentBody, false);
      assert.equal('permissions' in sentBody, false);

      // Zero auto-authentication and zero browser storage writes
      assert.equal(platformAuthService.getCachedSession(), null);
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });

    test('maps invalid, revoked, already_used, expired, restricted, email_mismatch, rate_limited, and validation errors', async () => {
      const cases: Array<{
        status: number;
        body: Record<string, unknown>;
        expectedStatus: string;
        mustMentionInvitation?: boolean;
      }> = [
        {
          status: 400,
          body: { code: 'TOKEN_INVALID', message: 'Invalid', details: { reason: 'invalid' } },
          expectedStatus: 'invalid_token',
          mustMentionInvitation: true,
        },
        {
          status: 400,
          body: { code: 'TOKEN_INVALID', message: 'Revoked', details: { reason: 'revoked' } },
          expectedStatus: 'revoked_token',
          mustMentionInvitation: true,
        },
        {
          status: 400,
          body: { code: 'TOKEN_INVALID', message: 'Used', details: { reason: 'already_used' } },
          expectedStatus: 'already_used_token',
          mustMentionInvitation: true,
        },
        {
          status: 400,
          body: { code: 'TOKEN_EXPIRED', message: 'Expired', details: { reason: 'expired' } },
          expectedStatus: 'expired_token',
          mustMentionInvitation: true,
        },
        {
          status: 403,
          body: { code: 'FORBIDDEN', message: 'Restricted', details: { reason: 'restricted' } },
          expectedStatus: 'account_restricted',
        },
        {
          status: 403,
          body: {
            code: 'FORBIDDEN',
            message: 'Invitation acceptance email does not match the invited recipient.',
          },
          expectedStatus: 'email_mismatch',
        },
        {
          status: 429,
          body: { code: 'RATE_LIMITED', message: 'Slow down', details: { retryAfterSeconds: 60 } },
          expectedStatus: 'rate_limited',
        },
        {
          status: 422,
          body: {
            code: 'VALIDATION_ERROR',
            message: 'Password does not meet security requirements.',
            errors: { password: ['Password must not contain your email address or local username.'] },
          },
          expectedStatus: 'error',
        },
      ];

      for (const tc of cases) {
        globalThis.fetch = (async () =>
          jsonResponse({ success: false, ...tc.body }, tc.status)) as typeof fetch;

        const res = await platformAuthService.acceptInvitation({
          token: SAMPLE_INVITE_TOKEN,
          password: 'Strong!Password2026#',
          confirmPassword: 'Strong!Password2026#',
        });
        assert.equal(res.status, tc.expectedStatus);
        if (tc.mustMentionInvitation && 'error' in res) {
          assert.ok(
            res.error.toLowerCase().includes('invitation'),
            `Expected invitation wording, got: ${res.error}`
          );
          assert.ok(!res.error.toLowerCase().includes('password reset'));
        }
        if (res.status === 'error' && tc.expectedStatus === 'error') {
          assert.ok(res.fieldErrors?.password?.length);
        }
      }
    });
  });

  describe('3. Auth Boundary, Proxy & Post-Acceptance Routing', () => {
    test('proxy allows /accept-invitation and post-acceptance login reasons even with an active access cookie', () => {
      const inviteReq = new NextRequest(
        `http://localhost:3001/accept-invitation?token=${SAMPLE_INVITE_TOKEN}`,
        { headers: { cookie: 'sms_platform_session=existing-jwt' } }
      );
      const inviteRes = proxy(inviteReq);
      assert.equal(inviteRes.headers.get('location'), null);

      const loginMfaReq = new NextRequest(
        'http://localhost:3001/login?reason=invitation_mfa_required',
        { headers: { cookie: 'sms_platform_session=existing-jwt' } }
      );
      assert.equal(proxy(loginMfaReq).headers.get('location'), null);

      const loginAcceptedReq = new NextRequest(
        'http://localhost:3001/login?reason=invitation_accepted',
        { headers: { cookie: 'sms_platform_session=existing-jwt' } }
      );
      assert.equal(proxy(loginAcceptedReq).headers.get('location'), null);
    });

    test('protected routes stay blocked until backend auth and mandatory MFA/password-change succeed', () => {
      const unauthGate = resolvePlatformAuthGate({
        pathname: '/organizations',
        authState: 'UNAUTHENTICATED',
        user: null,
        primaryRole: null,
        permissions: [],
        hasPendingTwoFactor: false,
      });
      assert.equal(unauthGate.action, 'redirect');
      if (unauthGate.action === 'redirect') {
        assert.ok(unauthGate.to.startsWith('/login'));
      }

      const mfaEnrollGate = resolvePlatformAuthGate({
        pathname: '/organizations',
        authState: 'MFA_ENROLLMENT_REQUIRED',
        user: null,
        primaryRole: null,
        permissions: [],
        hasPendingTwoFactor: false,
      });
      assert.equal(mfaEnrollGate.action, 'restricted');
      if (mfaEnrollGate.action === 'restricted') {
        assert.ok(mfaEnrollGate.redirectTo.startsWith('/mfa-enroll'));
      }

      const pwChangeGate = resolvePlatformAuthGate({
        pathname: '/organizations',
        authState: 'PASSWORD_CHANGE_REQUIRED',
        user: null,
        primaryRole: null,
        permissions: [],
        hasPendingTwoFactor: false,
      });
      assert.equal(pwChangeGate.action, 'restricted');
      if (pwChangeGate.action === 'restricted') {
        assert.ok(pwChangeGate.redirectTo.startsWith('/change-password'));
      }

      assert.deepEqual(
        resolveOnboardingRouteAction({
          route: 'mfa-enroll',
          authState: 'MFA_ENROLLMENT_REQUIRED',
          restrictedAccount: {
            reason: 'mfa_enrollment_required',
            mustChangePassword: false,
            mfaEnrollmentRequired: true,
          },
        }),
        { action: 'render' }
      );
    });
  });

  describe('4. Static Security & Architecture Assertions', () => {
    test('accept-invitation route uses PlatformAuthContext, scrubs URL tokens, enforces policy, and avoids storage', () => {
      const pageSrc = fs.readFileSync(
        path.join(process.cwd(), 'app/accept-invitation/page.tsx'),
        'utf8'
      );
      const formSrc = fs.readFileSync(
        path.join(process.cwd(), 'components/auth/PlatformAcceptInvitationForm.tsx'),
        'utf8'
      );
      const contextSrc = fs.readFileSync(
        path.join(process.cwd(), 'components/providers/PlatformAuthContext.tsx'),
        'utf8'
      );
      const loginSrc = fs.readFileSync(
        path.join(process.cwd(), 'app/login/page.tsx'),
        'utf8'
      );

      assert.ok(pageSrc.includes('PlatformAcceptInvitationForm'));
      assert.ok(!pageSrc.includes('platformAuthFlowService'));

      assert.ok(formSrc.includes('usePlatformAuth'));
      assert.ok(formSrc.includes('evaluatePasswordPolicy'));
      assert.ok(formSrc.includes("window.history.replaceState(null, '', '/accept-invitation')"));
      assert.ok(formSrc.includes('submittingRef'));
      assert.ok(formSrc.includes('lastAutoVerifiedTokenRef'));
      assert.ok(formSrc.includes('/login?reason=invitation_mfa_required'));
      assert.ok(formSrc.includes('/login?reason=invitation_accepted'));
      assert.ok(formSrc.includes('clearSensitiveState'));
      assert.ok(!formSrc.includes('platformAuthFlowService'));
      assert.ok(!formSrc.includes('localStorage'));
      assert.ok(!formSrc.includes('sessionStorage'));
      assert.ok(!formSrc.includes('console.log'));

      assert.ok(contextSrc.includes('verifyInvitation'));
      assert.ok(contextSrc.includes('acceptInvitation'));
      assert.ok(loginSrc.includes("reason === 'invitation_mfa_required'"));
      assert.ok(loginSrc.includes("reason === 'invitation_accepted'"));
    });
  });
});
