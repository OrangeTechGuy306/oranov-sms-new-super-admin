/**
 * Super Admin Platform Authentication Service
 *
 * SECURITY BOUNDARIES:
 * - In default / API / staging / production modes (`!isPlatformMockAuthEnabled()`),
 *   delegates strictly to the real Express backend via `platformAuthApi` using HttpOnly cookies.
 * - Zero mock authentication fallbacks when backend requests fail.
 * - Never stores access tokens, refresh tokens, passwords, MFA codes, or recovery codes in
 *   `localStorage`, `sessionStorage`, or JS state.
 * - Strictly fails closed: visitors start unauthenticated (`UNAUTHENTICATED`).
 * - Never authenticates tenant identities (`school_principal`, `teacher`, `student`, etc.).
 * - Local dev simulation runs ONLY when `NODE_ENV !== 'production'` AND
 *   `NEXT_PUBLIC_USE_MOCK_AUTH === 'true'` (preserving Phase 85A test compatibility).
 */

import {
  buildPlatformSessionFromBackend,
  hasBackendPlatformSessionHintCookie,
  platformAuthApi,
  PlatformAuthApiError,
  type PlatformAuthenticatedSessionDto,
  type PlatformSessionIdentityDto,
} from '@/lib/api/platform-auth-api';
import type {
  PlatformAcceptInvitationPayload,
  PlatformAcceptInvitationResult,
  PlatformAuthLogoutAllResult,
  PlatformAuthLogoutResult,
  PlatformChangePasswordPayload,
  PlatformChangePasswordResult,
  PlatformForgotPasswordResult,
  PlatformInvitationVerification,
  PlatformLoginCredentials,
  PlatformMfaEnrollmentConfirmResult,
  PlatformMfaEnrollmentInitResult,
  PlatformMfaRegenerateCodesResult,
  PlatformResetPasswordPayload,
  PlatformResetPasswordResult,
  PlatformResetTokenVerification,
  PlatformRestrictedAccountState,
  PlatformRevokeOtherSessionsResult,
  PlatformRevokeSessionResult,
  PlatformSession,
  PlatformSessionInspectionResult,
  PlatformSessionsListResult,
  PlatformSessionsQuery,
  PlatformTwoFactorChallengeState,
} from '@/lib/types/auth';
import type { PlatformUser } from '@/lib/types/platform-users';
import { isPlatformMockAuthEnabled } from './platformAuthConfig';
import { platformAuthFlowService } from './platformAuthFlowService';
import {
  platformSessionAdapter,
  setPlatformSessionHintCookie,
} from './platformSessionAdapter';

const PLATFORM_SESSION_DEFAULT_MS = 4 * 60 * 60 * 1000;
const PLATFORM_SESSION_REMEMBER_MS = 12 * 60 * 60 * 1000;

interface PendingPlatformTwoFactorSession {
  challengeId: string;
  user: PlatformUser;
  rememberMe: boolean;
}

export type PlatformInitiateLoginResult =
  | { status: 'authenticated'; session: PlatformSession }
  | { status: 'requires_2fa'; challenge: PlatformTwoFactorChallengeState }
  | { status: 'restricted'; restricted: PlatformRestrictedAccountState }
  | {
      status: 'error';
      error: string;
      errorCode?: string;
      denied?: boolean;
      lockedUntil?: string;
    };

export interface PlatformRefreshDetailedResult {
  ok: boolean;
  session?: PlatformSession;
  restricted?: PlatformRestrictedAccountState;
  error?: string;
  errorCode?: string;
}

function buildRestrictedStateFromIdentity(
  identity: Pick<
    PlatformSessionIdentityDto | PlatformAuthenticatedSessionDto,
    'mustChangePassword' | 'mfaEnrollmentRequired' | 'user'
  >
): PlatformRestrictedAccountState | null {
  if (identity.mustChangePassword) {
    return {
      reason: 'password_change_required',
      mustChangePassword: true,
      mfaEnrollmentRequired: Boolean(identity.mfaEnrollmentRequired),
      email: identity.user.email,
      displayName: identity.user.displayName,
      primaryRoleKey: identity.user.primaryRoleKey,
    };
  }
  if (identity.mfaEnrollmentRequired) {
    return {
      reason: 'mfa_enrollment_required',
      mustChangePassword: false,
      mfaEnrollmentRequired: true,
      email: identity.user.email,
      displayName: identity.user.displayName,
      primaryRoleKey: identity.user.primaryRoleKey,
    };
  }
  return null;
}

function buildRestrictedInspection(
  restricted: PlatformRestrictedAccountState
): PlatformSessionInspectionResult {
  return {
    status: restricted.reason,
    session: null,
    restricted,
  };
}

class PlatformAuthService {
  private currentSession: PlatformSession | null = null;
  private pendingTwoFactorSessions = new Map<string, PendingPlatformTwoFactorSession>();
  private activeChallenge: PlatformTwoFactorChallengeState | null = null;
  private inFlightInspect: Promise<PlatformSessionInspectionResult> | null = null;
  private inFlightRefresh: Promise<PlatformRefreshDetailedResult> | null = null;
  private authGeneration = 0;

  private async hydrateBackendSession(
    identity: Pick<
      PlatformSessionIdentityDto | PlatformAuthenticatedSessionDto,
      'sessionId' | 'user' | 'roles' | 'mfaEnrollmentRequired' | 'mustChangePassword'
    > & { expiresAt?: string; refreshExpiresAt?: string }
  ): Promise<
    | { ok: true; session: PlatformSession }
    | { ok: false; restricted: PlatformRestrictedAccountState }
    | { ok: false; error: string; errorCode: string }
  > {
    const restricted = buildRestrictedStateFromIdentity(identity);
    if (restricted) {
      return { ok: false, restricted };
    }

    if (identity.user.status !== 'ACTIVE') {
      return {
        ok: false,
        error: 'Platform operator account is not active.',
        errorCode:
          identity.user.status === 'SUSPENDED'
            ? 'ACCOUNT_SUSPENDED'
            : identity.user.status === 'DEACTIVATED'
              ? 'ACCOUNT_DISABLED'
              : identity.user.status === 'LOCKED'
                ? 'ACCOUNT_LOCKED'
                : 'FORBIDDEN',
      };
    }

    try {
      const authz = await platformAuthApi.getMyAuthorization();
      const session = buildPlatformSessionFromBackend({
        sessionId: identity.sessionId,
        user: identity.user,
        roles: identity.roles,
        expiresAt: identity.expiresAt,
        refreshExpiresAt: identity.refreshExpiresAt,
        mfaEnrollmentRequired: false,
        mustChangePassword: false,
        authz,
      });
      return { ok: true, session };
    } catch (error) {
      if (error instanceof PlatformAuthApiError) {
        if (error.code === 'PASSWORD_CHANGE_REQUIRED') {
          return {
            ok: false,
            restricted: {
              reason: 'password_change_required',
              mustChangePassword: true,
              mfaEnrollmentRequired: Boolean(error.details.mfaEnrollmentRequired),
              email: identity.user.email,
              displayName: identity.user.displayName,
              primaryRoleKey: identity.user.primaryRoleKey,
            },
          };
        }
        if (error.code === 'MFA_ENROLLMENT_REQUIRED') {
          return {
            ok: false,
            restricted: {
              reason: 'mfa_enrollment_required',
              mustChangePassword: false,
              mfaEnrollmentRequired: true,
              email: identity.user.email,
              displayName: identity.user.displayName,
              primaryRoleKey: identity.user.primaryRoleKey,
            },
          };
        }
        return { ok: false, error: error.message, errorCode: error.code };
      }
      return {
        ok: false,
        error: 'Unable to load platform operator authorization snapshot.',
        errorCode: 'UNKNOWN_ERROR',
      };
    }
  }

  private async runBackendInspect(): Promise<PlatformSessionInspectionResult> {
    const startGen = this.authGeneration;
    const hadPriorSession = this.currentSession !== null;
    const priorEmail = this.currentSession?.user.email;
    const hasHintCookie = hasBackendPlatformSessionHintCookie();

    const finish = (
      result: PlatformSessionInspectionResult
    ): PlatformSessionInspectionResult => {
      if (startGen !== this.authGeneration) {
        return { status: 'unauthenticated', session: null };
      }
      if (result.status === 'authenticated' && result.session) {
        this.currentSession = result.session;
      } else {
        this.currentSession = null;
      }
      return result;
    };

    try {
      const identity = await platformAuthApi.getSession();
      const hydrated = await this.hydrateBackendSession(identity);
      if (hydrated.ok) {
        return finish({ status: 'authenticated', session: hydrated.session });
      }
      if ('restricted' in hydrated) {
        return finish(buildRestrictedInspection(hydrated.restricted));
      }
      if (
        hydrated.errorCode === 'SESSION_EXPIRED' ||
        hydrated.errorCode === 'AUTHENTICATION_REQUIRED'
      ) {
        return finish({
          status: hadPriorSession ? 'expired' : 'unauthenticated',
          session: null,
          expiredEmail: priorEmail,
          errorCode: hydrated.errorCode,
        });
      }
      return finish({
        status: 'error',
        session: null,
        error: hydrated.error,
        errorCode: hydrated.errorCode,
      });
    } catch (error) {
      if (!(error instanceof PlatformAuthApiError)) {
        return finish({
          status: 'error',
          session: null,
          error: 'Unable to verify platform administrator session.',
          errorCode: 'UNKNOWN_ERROR',
        });
      }

      if (error.code === 'PASSWORD_CHANGE_REQUIRED') {
        return finish(
          buildRestrictedInspection({
            reason: 'password_change_required',
            mustChangePassword: true,
            mfaEnrollmentRequired: Boolean(error.details.mfaEnrollmentRequired),
          })
        );
      }

      if (error.code === 'MFA_ENROLLMENT_REQUIRED') {
        return finish(
          buildRestrictedInspection({
            reason: 'mfa_enrollment_required',
            mustChangePassword: false,
            mfaEnrollmentRequired: true,
          })
        );
      }

      const isUnauthorized =
        error.statusCode === 401 ||
        error.code === 'AUTHENTICATION_REQUIRED' ||
        error.code === 'SESSION_EXPIRED';

      if (isUnauthorized) {
        const shouldAttemptRefresh =
          hadPriorSession || hasHintCookie || error.code === 'SESSION_EXPIRED';

        if (!shouldAttemptRefresh) {
          return finish({ status: 'unauthenticated', session: null });
        }

        const refreshed = await this.refreshSessionDetailed();
        if (refreshed.ok && refreshed.session) {
          return finish({ status: 'authenticated', session: refreshed.session });
        }
        if (refreshed.restricted) {
          return finish(buildRestrictedInspection(refreshed.restricted));
        }
        if (
          refreshed.errorCode === 'NETWORK_ERROR' ||
          refreshed.errorCode === 'INVALID_RESPONSE' ||
          refreshed.errorCode === 'UNKNOWN_ERROR' ||
          refreshed.errorCode === 'RATE_LIMITED'
        ) {
          return finish({
            status: 'error',
            session: null,
            error: refreshed.error,
            errorCode: refreshed.errorCode,
          });
        }
        return finish({
          status: hadPriorSession ? 'expired' : 'unauthenticated',
          session: null,
          expiredEmail: priorEmail,
          errorCode: refreshed.errorCode,
        });
      }

      if (
        error.code === 'ACCOUNT_SUSPENDED' ||
        error.code === 'ACCOUNT_DISABLED' ||
        error.code === 'ACCOUNT_LOCKED'
      ) {
        return finish({
          status: 'unauthenticated',
          session: null,
          error: error.message,
          errorCode: error.code,
        });
      }

      return finish({
        status: 'error',
        session: null,
        error: error.message,
        errorCode: error.code,
      });
    }
  }

  public async inspectSession(): Promise<PlatformSessionInspectionResult> {
    if (!isPlatformMockAuthEnabled()) {
      if (!this.inFlightInspect) {
        const promise = this.runBackendInspect().finally(() => {
          if (this.inFlightInspect === promise) {
            this.inFlightInspect = null;
          }
        });
        this.inFlightInspect = promise;
      }
      return this.inFlightInspect;
    }

    const stored = platformSessionAdapter.readSimulatedSession();

    if (stored.status === 'none') {
      if (typeof window === 'undefined' && this.currentSession) {
        if (Date.parse(this.currentSession.expiresAt) <= Date.now()) {
          const expiredEmail = this.currentSession.user.email;
          this.currentSession = null;
          return { status: 'expired', session: null, expiredEmail };
        }
        return { status: 'authenticated', session: this.currentSession };
      }
      this.currentSession = null;
      setPlatformSessionHintCookie(false);
      return { status: 'unauthenticated', session: null };
    }

    if (stored.status === 'invalid') {
      this.currentSession = null;
      return { status: 'invalid', session: null };
    }

    if (stored.status === 'expired') {
      this.currentSession = null;
      return {
        status: 'expired',
        session: null,
        expiredEmail: stored.record.email,
      };
    }

    if (process.env.NODE_ENV === 'production') {
      this.currentSession = null;
      return { status: 'unauthenticated', session: null };
    }
    const {
      buildPlatformSessionFromUser,
      findPlatformDemoUserByEmail,
      findPlatformDemoUserById,
    } = await import('./platformDemoAccounts');
    const matched =
      findPlatformDemoUserById(stored.record.userId) ||
      findPlatformDemoUserByEmail(stored.record.email);

    if (!matched || matched.status !== 'active') {
      this.currentSession = null;
      platformSessionAdapter.clearSimulatedSession();
      return { status: 'invalid', session: null };
    }

    this.currentSession = buildPlatformSessionFromUser(matched.user, {
      issuedAt: stored.record.issuedAt,
      expiresAt: stored.record.expiresAt,
      twoFactorVerified: stored.record.twoFactorVerified,
    });
    setPlatformSessionHintCookie(true);
    return { status: 'authenticated', session: this.currentSession };
  }

  public async initiateLogin(
    credentials: PlatformLoginCredentials
  ): Promise<PlatformInitiateLoginResult> {
    const email = (credentials.email || '').trim().toLowerCase();
    const password = credentials.password;

    if (!email || !email.includes('@')) {
      return {
        status: 'error',
        error: 'A valid platform administrator email is required.',
        errorCode: 'VALIDATION_ERROR',
      };
    }

    if (typeof password !== 'string' || password.length === 0) {
      return {
        status: 'error',
        error: 'Password is required.',
        errorCode: 'VALIDATION_ERROR',
      };
    }

    if (!isPlatformMockAuthEnabled()) {
      const startGen = ++this.authGeneration;
      this.pendingTwoFactorSessions.clear();
      this.activeChallenge = null;
      this.currentSession = null;

      try {
        const result = await platformAuthApi.login({
          email,
          password,
          rememberMe: Boolean(credentials.rememberMe),
        });

        if (startGen !== this.authGeneration) {
          return {
            status: 'error',
            error: 'Authentication attempt was superseded. Please try again.',
            errorCode: 'REQUEST_CANCELLED',
          };
        }

        if (result.status === 'requires_2fa') {
          const challenge: PlatformTwoFactorChallengeState = {
            challengeId: result.challenge.challengeId,
            email: result.challenge.email,
            expiresAt: result.challenge.expiresAt,
            resendCooldownSeconds: result.challenge.resendCooldownSeconds,
            attemptsRemaining: result.challenge.attemptsRemaining,
            rememberMe: Boolean(credentials.rememberMe),
            simulated: false,
          };
          this.activeChallenge = challenge;
          return { status: 'requires_2fa', challenge };
        }

        const hydrated = await this.hydrateBackendSession(result);
        if (startGen !== this.authGeneration) {
          return {
            status: 'error',
            error: 'Authentication attempt was superseded. Please try again.',
            errorCode: 'REQUEST_CANCELLED',
          };
        }

        if (hydrated.ok) {
          this.currentSession = hydrated.session;
          return { status: 'authenticated', session: hydrated.session };
        }
        if ('restricted' in hydrated) {
          return { status: 'restricted', restricted: hydrated.restricted };
        }
        return {
          status: 'error',
          error: hydrated.error,
          errorCode: hydrated.errorCode,
        };
      } catch (error) {
        const authErr =
          error instanceof PlatformAuthApiError
            ? error
            : new PlatformAuthApiError({
                message: 'Unable to sign in to platform console.',
                statusCode: 500,
                code: 'UNKNOWN_ERROR',
              });
        return {
          status: 'error',
          error: authErr.message,
          errorCode: authErr.code,
          denied:
            authErr.code === 'ACCOUNT_SUSPENDED' ||
            authErr.code === 'ACCOUNT_DISABLED',
          lockedUntil: authErr.details.lockedUntil,
        };
      }
    }

    await new Promise((r) => setTimeout(r, 200));

    if (process.env.NODE_ENV === 'production') {
      return {
        status: 'error',
        error: 'Mock platform authentication is disabled in production mode.',
      };
    }
    const {
      buildPlatformSessionFromUser,
      verifyPlatformDemoCredentials,
    } = await import('./platformDemoAccounts');
    const demoMatch = verifyPlatformDemoCredentials(email, password);
    if (!demoMatch) {
      return {
        status: 'error',
        error:
          'Invalid platform administrator email or password. Tenant school accounts are rejected on the platform console.',
      };
    }

    if (demoMatch.status === 'suspended' || demoMatch.status === 'deactivated') {
      return {
        status: 'error',
        denied: true,
        error: `Platform access blocked: administrator account status is '${demoMatch.status}'.`,
      };
    }

    if (demoMatch.status === 'pending_invite') {
      return {
        status: 'error',
        error:
          'This platform invitation is still pending acceptance. Complete onboarding via /accept-invitation first.',
      };
    }

    if (demoMatch.twoFactorEnabled) {
      const challenge = platformAuthFlowService.createTwoFactorChallenge({
        email: demoMatch.user.email,
        userName: demoMatch.user.name,
        role: demoMatch.roleKey,
      });
      this.pendingTwoFactorSessions.set(challenge.challengeId, {
        challengeId: challenge.challengeId,
        user: demoMatch.user,
        rememberMe: Boolean(credentials.rememberMe),
      });
      this.activeChallenge = challenge;
      return { status: 'requires_2fa', challenge };
    }

    const issuedAt = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() +
        (credentials.rememberMe
          ? PLATFORM_SESSION_REMEMBER_MS
          : PLATFORM_SESSION_DEFAULT_MS)
    ).toISOString();

    const session = buildPlatformSessionFromUser(demoMatch.user, {
      issuedAt,
      expiresAt,
      twoFactorVerified: false,
    });

    this.currentSession = session;
    platformSessionAdapter.writeSimulatedSession({
      simulatedOnly: true,
      userId: demoMatch.user.id,
      email: demoMatch.user.email,
      rememberMe: Boolean(credentials.rememberMe),
      issuedAt,
      expiresAt,
      twoFactorVerified: false,
    });

    return { status: 'authenticated', session };
  }

  public async completeTwoFactorLogin(params: {
    challengeId: string;
    email?: string;
    code: string;
    isRecovery?: boolean;
    rememberDevice?: boolean;
  }): Promise<{
    success: boolean;
    session?: PlatformSession;
    restricted?: PlatformRestrictedAccountState;
    error?: string;
    errorCode?: string;
    attemptsRemaining?: number;
    expired?: boolean;
    locked?: boolean;
  }> {
    if (!isPlatformMockAuthEnabled()) {
      if (
        !this.activeChallenge ||
        this.activeChallenge.challengeId !== params.challengeId
      ) {
        return {
          success: false,
          expired: true,
          errorCode: 'MFA_CHALLENGE_EXPIRED',
          error:
            'No active pending verification challenge found. Sign in from the console login page.',
        };
      }

      const startGen = ++this.authGeneration;
      try {
        const verified = await platformAuthApi.verifyLoginMfa({
          challengeId: params.challengeId,
          email: params.email ?? this.activeChallenge.email,
          code: params.code,
          isRecovery: Boolean(params.isRecovery),
          rememberDevice: params.rememberDevice,
        });

        if (startGen !== this.authGeneration) {
          return {
            success: false,
            errorCode: 'REQUEST_CANCELLED',
            error: 'Verification attempt was superseded. Please sign in again.',
          };
        }

        // Clear challenge immediately after backend confirms verification.
        this.activeChallenge = null;

        // Re-fetch identity via HttpOnly cookie (`/auth/me`) to confirm cookie persistence
        // and restore the authoritative backend identity before entering the console.
        const identity = await platformAuthApi.getMe();
        const hydrated = await this.hydrateBackendSession({
          ...identity,
          expiresAt: verified.expiresAt,
          refreshExpiresAt: verified.refreshExpiresAt,
        });

        if (startGen !== this.authGeneration) {
          return {
            success: false,
            errorCode: 'REQUEST_CANCELLED',
            error: 'Verification attempt was superseded. Please sign in again.',
          };
        }

        if (hydrated.ok) {
          this.currentSession = hydrated.session;
          return { success: true, session: hydrated.session };
        }
        if ('restricted' in hydrated) {
          this.currentSession = null;
          return {
            success: false,
            restricted: hydrated.restricted,
            errorCode:
              hydrated.restricted.reason === 'password_change_required'
                ? 'PASSWORD_CHANGE_REQUIRED'
                : 'MFA_ENROLLMENT_REQUIRED',
          };
        }
        this.currentSession = null;
        return {
          success: false,
          error: hydrated.error,
          errorCode: hydrated.errorCode,
        };
      } catch (error) {
        const authErr =
          error instanceof PlatformAuthApiError
            ? error
            : new PlatformAuthApiError({
                message: 'Two-factor verification failed.',
                statusCode: 500,
                code: 'UNKNOWN_ERROR',
              });

        const expired = authErr.code === 'MFA_CHALLENGE_EXPIRED';
        const locked = authErr.code === 'MFA_CHALLENGE_LOCKED';

        if (expired || locked) {
          this.activeChallenge = null;
        } else if (
          typeof authErr.details.attemptsRemaining === 'number' &&
          this.activeChallenge?.challengeId === params.challengeId
        ) {
          this.activeChallenge = {
            ...this.activeChallenge,
            attemptsRemaining: authErr.details.attemptsRemaining,
          };
        }

        return {
          success: false,
          error: authErr.message,
          errorCode: authErr.code,
          attemptsRemaining: authErr.details.attemptsRemaining,
          expired,
          locked,
        };
      }
    }

    const pending = this.pendingTwoFactorSessions.get(params.challengeId);
    if (!pending) {
      return {
        success: false,
        expired: true,
        error: 'No active pending 2FA session found. Sign in from the console login page.',
      };
    }

    const verifyRes = await platformAuthFlowService.verifyTwoFactorChallenge({
      challengeId: params.challengeId,
      email: params.email ?? pending.user.email,
      code: params.code,
      isRecovery: params.isRecovery,
      rememberDevice: params.rememberDevice,
    });

    if (!verifyRes.success) {
      if (verifyRes.expired || verifyRes.locked) {
        this.pendingTwoFactorSessions.delete(params.challengeId);
        if (this.activeChallenge?.challengeId === params.challengeId) {
          this.activeChallenge = null;
        }
      }
      return {
        success: false,
        error: verifyRes.error,
        attemptsRemaining: verifyRes.attemptsRemaining,
        expired: verifyRes.expired,
        locked: verifyRes.locked,
      };
    }

    this.pendingTwoFactorSessions.delete(params.challengeId);
    this.activeChallenge = null;

    const remember = Boolean(pending.rememberMe || params.rememberDevice);
    const issuedAt = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() +
        (remember ? PLATFORM_SESSION_REMEMBER_MS : PLATFORM_SESSION_DEFAULT_MS)
    ).toISOString();

    if (process.env.NODE_ENV === 'production') {
      return {
        success: false,
        error: 'Mock platform authentication is disabled in production mode.',
      };
    }
    const { buildPlatformSessionFromUser } = await import('./platformDemoAccounts');
    const session = buildPlatformSessionFromUser(pending.user, {
      issuedAt,
      expiresAt,
      twoFactorVerified: true,
    });

    this.currentSession = session;
    platformSessionAdapter.writeSimulatedSession({
      simulatedOnly: true,
      userId: pending.user.id,
      email: pending.user.email,
      rememberMe: remember,
      issuedAt,
      expiresAt,
      twoFactorVerified: true,
    });

    return { success: true, session };
  }

  public async resendTwoFactorChallenge(challengeId: string): Promise<{
    success: boolean;
    message: string;
    cooldownSeconds?: number;
    expiresAt?: string;
    error?: string;
    expired?: boolean;
    locked?: boolean;
  }> {
    if (!isPlatformMockAuthEnabled()) {
      try {
        const res = await platformAuthApi.resendLoginMfa(challengeId);
        if (this.activeChallenge?.challengeId === challengeId) {
          this.activeChallenge = {
            ...this.activeChallenge,
            expiresAt: res.expiresAt,
            resendCooldownSeconds: res.cooldownSeconds,
          };
        }
        return {
          success: true,
          cooldownSeconds: res.cooldownSeconds,
          expiresAt: res.expiresAt,
          message: res.message,
        };
      } catch (error) {
        const authErr =
          error instanceof PlatformAuthApiError
            ? error
            : new PlatformAuthApiError({
                message: 'Unable to refresh verification challenge.',
                statusCode: 500,
                code: 'UNKNOWN_ERROR',
              });
        const expired = authErr.code === 'MFA_CHALLENGE_EXPIRED';
        const locked = authErr.code === 'MFA_CHALLENGE_LOCKED';
        if (expired || locked) {
          this.activeChallenge = null;
        }
        return {
          success: false,
          cooldownSeconds: authErr.details.cooldownSeconds,
          message: authErr.message,
          error: authErr.message,
          expired,
          locked,
        };
      }
    }

    return platformAuthFlowService.resendTwoFactorChallenge(challengeId);
  }

  public getPendingChallenge(): PlatformTwoFactorChallengeState | null {
    return this.activeChallenge;
  }

  public cancelPendingTwoFactor(challengeId?: string): void {
    if (challengeId) {
      this.pendingTwoFactorSessions.delete(challengeId);
      if (this.activeChallenge?.challengeId === challengeId) {
        this.activeChallenge = null;
      }
    } else {
      this.pendingTwoFactorSessions.clear();
      this.activeChallenge = null;
    }
    if (isPlatformMockAuthEnabled()) {
      platformAuthFlowService.cancelTwoFactorChallenge(challengeId);
    }
  }

  public simulateSessionExpiration(): void {
    if (!isPlatformMockAuthEnabled()) return;
    this.currentSession = null;
    platformSessionAdapter.markSimulatedSessionExpired();
  }

  public async requestPasswordReset(
    emailInput: string
  ): Promise<PlatformForgotPasswordResult> {
    if (isPlatformMockAuthEnabled()) {
      return {
        status: 'error',
        error: 'Password recovery requires the live backend authentication API.',
        errorCode: 'UNKNOWN_ERROR',
      };
    }

    const email = (emailInput || '').trim().toLowerCase();
    try {
      const res = await platformAuthApi.requestPasswordReset({ email });
      return {
        status: 'submitted',
        message: res.message,
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to process password recovery request. Please try again.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (authErr.code === 'RATE_LIMITED') {
        return {
          status: 'rate_limited',
          error: authErr.message,
          retryAfterSeconds: authErr.details.retryAfterSeconds,
        };
      }

      return {
        status: 'error',
        error: authErr.message,
        errorCode: authErr.code,
        fieldErrors: authErr.fieldErrors,
      };
    }
  }

  public async verifyPasswordResetToken(
    rawToken: string
  ): Promise<PlatformResetTokenVerification> {
    if (isPlatformMockAuthEnabled()) {
      return {
        valid: false,
        reason: 'error',
        error: 'Password reset verification requires the live backend authentication API.',
      };
    }

    const trimmed = (rawToken || '').trim();
    if (!trimmed) {
      return { valid: false, reason: 'missing' };
    }
    if (trimmed.length < 16 || trimmed.length > 512) {
      return { valid: false, reason: 'invalid' };
    }

    try {
      const res = await platformAuthApi.verifyPasswordResetToken(trimmed);
      if (res.valid) {
        return { valid: true };
      }
      return {
        valid: false,
        reason: res.reason ?? 'invalid',
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to verify password reset link. Please try again.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (authErr.code === 'RATE_LIMITED') {
        return {
          valid: false,
          reason: 'rate_limited',
          error: authErr.message,
          retryAfterSeconds: authErr.details.retryAfterSeconds,
        };
      }

      if (authErr.code === 'VALIDATION_ERROR') {
        return { valid: false, reason: 'invalid' };
      }

      return {
        valid: false,
        reason: 'error',
        error: authErr.message,
      };
    }
  }

  public async resetPassword(
    payload: PlatformResetPasswordPayload
  ): Promise<PlatformResetPasswordResult> {
    if (isPlatformMockAuthEnabled()) {
      return {
        status: 'error',
        error: 'Password reset requires the live backend authentication API.',
        errorCode: 'UNKNOWN_ERROR',
      };
    }

    try {
      const res = await platformAuthApi.resetPassword({
        token: payload.token,
        newPassword: payload.newPassword,
        confirmPassword: payload.confirmPassword,
      });

      // Reconcile local auth state after backend confirms reset:
      // never auto-authenticate, and cancel any stale in-flight session restores.
      this.authGeneration += 1;
      this.inFlightInspect = null;
      this.inFlightRefresh = null;
      this.currentSession = null;
      this.pendingTwoFactorSessions.clear();
      this.activeChallenge = null;

      return {
        status: 'reset',
        message: res.message,
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to reset password. Please try again.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (authErr.code === 'TOKEN_EXPIRED') {
        return { status: 'expired_token', error: authErr.message };
      }
      if (authErr.code === 'TOKEN_ALREADY_USED') {
        return { status: 'already_used_token', error: authErr.message };
      }
      if (authErr.code === 'TOKEN_INVALID') {
        return { status: 'invalid_token', error: authErr.message };
      }
      if (authErr.code === 'FORBIDDEN') {
        return {
          status: 'account_restricted',
          error:
            'Password reset cannot be completed for this account. Contact a platform administrator if you need assistance.',
        };
      }
      if (authErr.code === 'RATE_LIMITED') {
        return {
          status: 'rate_limited',
          error: authErr.message,
          retryAfterSeconds: authErr.details.retryAfterSeconds,
        };
      }

      return {
        status: 'error',
        error: authErr.message,
        errorCode: authErr.code,
        fieldErrors: authErr.fieldErrors,
      };
    }
  }

  public async verifyInvitation(
    rawToken: string
  ): Promise<PlatformInvitationVerification> {
    if (isPlatformMockAuthEnabled()) {
      return {
        valid: false,
        reason: 'error',
        error: 'Platform invitation verification requires the live backend authentication API.',
      };
    }

    const trimmed = (rawToken || '').trim();
    if (!trimmed) {
      return { valid: false, reason: 'missing' };
    }
    if (trimmed.length < 16 || trimmed.length > 512) {
      return { valid: false, reason: 'invalid' };
    }

    try {
      const res = await platformAuthApi.verifyInvitation(trimmed);
      if (res.valid && res.invitation) {
        return {
          valid: true,
          invitation: {
            email: res.invitation.email,
            name: res.invitation.name,
            department: res.invitation.department,
            role: res.invitation.role,
            roleLabel: res.invitation.roleLabel,
            expiresAt: res.invitation.expiresAt,
            requireMfa: res.invitation.requireMfa,
          },
        };
      }
      return {
        valid: false,
        reason: res.reason ?? 'invalid',
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to verify invitation link. Please try again.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (authErr.code === 'RATE_LIMITED') {
        return {
          valid: false,
          reason: 'rate_limited',
          error: authErr.message,
          retryAfterSeconds: authErr.details.retryAfterSeconds,
        };
      }

      if (authErr.code === 'VALIDATION_ERROR') {
        return { valid: false, reason: 'invalid' };
      }

      return {
        valid: false,
        reason: 'error',
        error: authErr.message,
      };
    }
  }

  public async acceptInvitation(
    payload: PlatformAcceptInvitationPayload
  ): Promise<PlatformAcceptInvitationResult> {
    if (isPlatformMockAuthEnabled()) {
      return {
        status: 'error',
        error: 'Platform invitation acceptance requires the live backend authentication API.',
        errorCode: 'UNKNOWN_ERROR',
      };
    }

    try {
      const res = await platformAuthApi.acceptInvitation({
        token: payload.token,
        password: payload.password,
        confirmPassword: payload.confirmPassword,
        name: payload.name,
        idempotencyKey: payload.idempotencyKey,
      });

      // Reconcile local auth state after backend confirms activation:
      // never auto-authenticate, and cancel any stale in-flight session restores.
      this.authGeneration += 1;
      this.inFlightInspect = null;
      this.inFlightRefresh = null;
      this.currentSession = null;
      this.pendingTwoFactorSessions.clear();
      this.activeChallenge = null;

      return {
        status: 'accepted',
        message: res.message,
        invitationId: res.invitationId,
        email: res.email,
        role: res.role,
        roleLabel: res.roleLabel,
        requireMfa: res.requireMfa,
        mfaEnrollmentRequired: res.mfaEnrollmentRequired,
        idempotentReplay: res.idempotentReplay,
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to accept invitation. Please try again.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (authErr.code === 'TOKEN_EXPIRED') {
        return { status: 'expired_token', error: authErr.message };
      }
      if (authErr.code === 'TOKEN_REVOKED') {
        return { status: 'revoked_token', error: authErr.message };
      }
      if (authErr.code === 'TOKEN_ALREADY_USED') {
        return { status: 'already_used_token', error: authErr.message };
      }
      if (authErr.code === 'TOKEN_INVALID') {
        return { status: 'invalid_token', error: authErr.message };
      }
      if (authErr.code === 'FORBIDDEN') {
        if (authErr.message.toLowerCase().includes('email does not match')) {
          return {
            status: 'email_mismatch',
            error:
              'The supplied email address does not match the invited recipient for this link.',
          };
        }
        return {
          status: 'account_restricted',
          error:
            'This invitation cannot be completed because the associated account or role is currently restricted. Contact a platform administrator.',
        };
      }
      if (authErr.code === 'RATE_LIMITED') {
        return {
          status: 'rate_limited',
          error: authErr.message,
          retryAfterSeconds: authErr.details.retryAfterSeconds,
        };
      }

      return {
        status: 'error',
        error: authErr.message,
        errorCode: authErr.code,
        fieldErrors: authErr.fieldErrors,
      };
    }
  }

  public async verifyRestrictedCompletion(): Promise<
    | { status: 'authenticated'; session: PlatformSession }
    | { status: 'restricted'; restricted: PlatformRestrictedAccountState }
    | { status: 'session_expired'; error: string }
    | { status: 'error'; error: string; errorCode?: string }
  > {
    if (isPlatformMockAuthEnabled()) {
      return {
        status: 'error',
        error: 'Restricted account verification requires live backend authentication.',
        errorCode: 'UNKNOWN_ERROR',
      };
    }

    const startGen = this.authGeneration;
    try {
      const identity = await platformAuthApi.getSession();
      if (startGen !== this.authGeneration) {
        return {
          status: 'error',
          error: 'Verification request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      const hydrated = await this.hydrateBackendSession(identity);
      if (startGen !== this.authGeneration) {
        return {
          status: 'error',
          error: 'Verification request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      if (hydrated.ok) {
        this.currentSession = hydrated.session;
        return { status: 'authenticated', session: hydrated.session };
      }
      this.currentSession = null;
      if ('restricted' in hydrated) {
        return { status: 'restricted', restricted: hydrated.restricted };
      }
      if (
        hydrated.errorCode === 'SESSION_EXPIRED' ||
        hydrated.errorCode === 'AUTHENTICATION_REQUIRED'
      ) {
        return { status: 'session_expired', error: hydrated.error };
      }
      return {
        status: 'error',
        error: hydrated.error,
        errorCode: hydrated.errorCode,
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to verify account security state.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });
      if (startGen === this.authGeneration) {
        this.currentSession = null;
      }
      if (
        authErr.statusCode === 401 ||
        authErr.code === 'SESSION_EXPIRED' ||
        authErr.code === 'AUTHENTICATION_REQUIRED'
      ) {
        return { status: 'session_expired', error: authErr.message };
      }
      return {
        status: 'error',
        error: authErr.message,
        errorCode: authErr.code,
      };
    }
  }

  public async changePassword(
    payload: PlatformChangePasswordPayload
  ): Promise<{
    result: PlatformChangePasswordResult;
    session?: PlatformSession;
  }> {
    if (isPlatformMockAuthEnabled()) {
      return {
        result: {
          status: 'error',
          error: 'Forced password change requires the live backend authentication API.',
          errorCode: 'UNKNOWN_ERROR',
        },
      };
    }

    const startGen = ++this.authGeneration;
    try {
      const changed = await platformAuthApi.changePassword({
        currentPassword: payload.currentPassword,
        newPassword: payload.newPassword,
        confirmPassword: payload.confirmPassword,
        revokeOtherSessions: true,
      });

      if (startGen !== this.authGeneration) {
        return {
          result: {
            status: 'error',
            error: 'Password update was superseded. Please sign in again.',
            errorCode: 'REQUEST_CANCELLED',
          },
        };
      }

      // Never treat the client-side POST response alone as proof the restriction was lifted.
      // Always re-fetch authoritative session/identity state from PostgreSQL-backed `/auth/session`.
      const identity = await platformAuthApi.getSession();
      if (startGen !== this.authGeneration) {
        return {
          result: {
            status: 'error',
            error: 'Password update was superseded. Please sign in again.',
            errorCode: 'REQUEST_CANCELLED',
          },
        };
      }

      if (identity.mustChangePassword) {
        this.currentSession = null;
        return {
          result: {
            status: 'still_restricted',
            restricted: {
              reason: 'password_change_required',
              mustChangePassword: true,
              mfaEnrollmentRequired: Boolean(identity.mfaEnrollmentRequired),
              email: identity.user.email,
              displayName: identity.user.displayName,
              primaryRoleKey: identity.user.primaryRoleKey,
            },
            error:
              'Your password change was received, but the server still reports a pending password-change requirement. Please retry or sign in again.',
          },
        };
      }

      const hydrated = await this.hydrateBackendSession(identity);
      if (startGen !== this.authGeneration) {
        return {
          result: {
            status: 'error',
            error: 'Password update was superseded. Please sign in again.',
            errorCode: 'REQUEST_CANCELLED',
          },
        };
      }

      if (hydrated.ok) {
        this.currentSession = hydrated.session;
        return {
          result: {
            status: 'authenticated',
            revokedSessionCount: changed.revokedSessionCount,
          },
          session: hydrated.session,
        };
      }

      this.currentSession = null;
      if ('restricted' in hydrated) {
        return {
          result: {
            status: 'restricted',
            restricted: hydrated.restricted,
            revokedSessionCount: changed.revokedSessionCount,
          },
        };
      }

      if (
        hydrated.errorCode === 'SESSION_EXPIRED' ||
        hydrated.errorCode === 'AUTHENTICATION_REQUIRED'
      ) {
        return {
          result: {
            status: 'session_expired',
            error: hydrated.error,
          },
        };
      }

      return {
        result: {
          status: 'error',
          error: hydrated.error,
          errorCode: hydrated.errorCode,
        },
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to update your password. Please try again.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (
        authErr.code === 'SESSION_EXPIRED' ||
        authErr.code === 'AUTHENTICATION_REQUIRED'
      ) {
        if (startGen === this.authGeneration) {
          this.currentSession = null;
        }
        return {
          result: {
            status: 'session_expired',
            error: authErr.message,
          },
        };
      }

      return {
        result: {
          status: 'error',
          error: authErr.message,
          errorCode: authErr.code,
          fieldErrors: authErr.fieldErrors,
        },
      };
    }
  }

  public async initiateMfaEnrollment(): Promise<PlatformMfaEnrollmentInitResult> {
    if (isPlatformMockAuthEnabled()) {
      return {
        status: 'error',
        error: 'MFA enrollment requires the live backend authentication API.',
        errorCode: 'UNKNOWN_ERROR',
      };
    }

    const startGen = this.authGeneration;
    try {
      // Enrollment secret and QR data URL are returned strictly to ephemeral caller state
      // and are NEVER cached on this service instance or written to browser storage.
      const setup = await platformAuthApi.initiateMfaEnrollment();
      if (startGen !== this.authGeneration) {
        return {
          status: 'error',
          error: 'MFA enrollment request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      return {
        status: 'ready',
        enrollment: setup,
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to initialize MFA enrollment.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (authErr.code === 'MFA_ALREADY_ENABLED') {
        return {
          status: 'already_enabled',
          error: authErr.message,
        };
      }
      if (
        authErr.code === 'SESSION_EXPIRED' ||
        authErr.code === 'AUTHENTICATION_REQUIRED'
      ) {
        if (startGen === this.authGeneration) {
          this.currentSession = null;
        }
        return {
          status: 'session_expired',
          error: authErr.message,
        };
      }
      return {
        status: 'error',
        error: authErr.message,
        errorCode: authErr.code,
      };
    }
  }

  public async confirmMfaEnrollment(code: string): Promise<{
    result: PlatformMfaEnrollmentConfirmResult;
    session?: PlatformSession;
  }> {
    if (isPlatformMockAuthEnabled()) {
      return {
        result: {
          status: 'error',
          error: 'MFA enrollment verification requires the live backend authentication API.',
          errorCode: 'UNKNOWN_ERROR',
        },
      };
    }

    const startGen = ++this.authGeneration;
    try {
      const confirmed = await platformAuthApi.confirmMfaEnrollment({ code });
      if (startGen !== this.authGeneration) {
        return {
          result: {
            status: 'error',
            error: 'MFA confirmation was superseded. Please sign in again.',
            errorCode: 'REQUEST_CANCELLED',
          },
        };
      }

      const recoveryCodes = [...confirmed.recoveryCodes];

      // 1. Re-fetch `/auth/session` to verify authoritative server state.
      const identity = await platformAuthApi.getSession();
      if (startGen !== this.authGeneration) {
        return {
          result: {
            status: 'error',
            error: 'MFA confirmation was superseded. Please sign in again.',
            errorCode: 'REQUEST_CANCELLED',
          },
        };
      }

      // 2. Confirm `mfaEnrollmentRequired` is no longer true before claiming success.
      if (identity.mfaEnrollmentRequired) {
        this.currentSession = null;
        return {
          result: {
            status: 'still_restricted',
            restricted: {
              reason: 'mfa_enrollment_required',
              mustChangePassword: Boolean(identity.mustChangePassword),
              mfaEnrollmentRequired: true,
              email: identity.user.email,
              displayName: identity.user.displayName,
              primaryRoleKey: identity.user.primaryRoleKey,
            },
            recoveryCodes,
            error:
              'MFA verification returned, but the server still reports mfaEnrollmentRequired. Access remains blocked until the backend confirms enrollment is cleared.',
          },
        };
      }

      // 3. If password change is still required, transition back to that restricted state.
      if (identity.mustChangePassword) {
        this.currentSession = null;
        return {
          result: {
            status: 'restricted',
            restricted: {
              reason: 'password_change_required',
              mustChangePassword: true,
              mfaEnrollmentRequired: false,
              email: identity.user.email,
              displayName: identity.user.displayName,
              primaryRoleKey: identity.user.primaryRoleKey,
            },
            recoveryCodes,
          },
        };
      }

      // 4. Re-fetch `/rbac/me` to obtain authoritative effective permissions.
      const hydrated = await this.hydrateBackendSession(identity);
      if (startGen !== this.authGeneration) {
        return {
          result: {
            status: 'error',
            error: 'MFA confirmation was superseded. Please sign in again.',
            errorCode: 'REQUEST_CANCELLED',
          },
        };
      }

      if (hydrated.ok) {
        this.currentSession = hydrated.session;
        return {
          result: {
            status: 'authenticated',
            recoveryCodes,
          },
          session: hydrated.session,
        };
      }

      this.currentSession = null;
      if ('restricted' in hydrated) {
        return {
          result: {
            status: 'restricted',
            restricted: hydrated.restricted,
            recoveryCodes,
          },
        };
      }

      return {
        result: {
          status: 'permissions_error',
          recoveryCodes,
          error: hydrated.error,
          errorCode: hydrated.errorCode,
        },
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to verify MFA enrollment code.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (authErr.code === 'MFA_INVALID') {
        return {
          result: {
            status: 'invalid_code',
            error: authErr.message,
            errorCode: authErr.code,
          },
        };
      }
      if (authErr.code === 'MFA_ENROLLMENT_EXPIRED') {
        return {
          result: {
            status: 'enrollment_expired',
            error: authErr.message,
          },
        };
      }
      if (
        authErr.code === 'SESSION_EXPIRED' ||
        authErr.code === 'AUTHENTICATION_REQUIRED'
      ) {
        if (startGen === this.authGeneration) {
          this.currentSession = null;
        }
        return {
          result: {
            status: 'session_expired',
            error: authErr.message,
          },
        };
      }
      return {
        result: {
          status: 'error',
          error: authErr.message,
          errorCode: authErr.code,
        },
      };
    }
  }

  public async refreshSessionDetailed(): Promise<PlatformRefreshDetailedResult> {
    if (isPlatformMockAuthEnabled()) {
      const ok = await this.refreshSession();
      return {
        ok,
        session: ok ? this.currentSession ?? undefined : undefined,
        errorCode: ok ? undefined : 'SESSION_EXPIRED',
      };
    }

    if (!this.inFlightRefresh) {
      const startGen = this.authGeneration;
      const promise = (async (): Promise<PlatformRefreshDetailedResult> => {
        try {
          const refreshed = await platformAuthApi.refreshSession();
          if (startGen !== this.authGeneration) {
            return { ok: false, errorCode: 'REQUEST_CANCELLED' };
          }
          const hydrated = await this.hydrateBackendSession(refreshed);
          if (startGen !== this.authGeneration) {
            return { ok: false, errorCode: 'REQUEST_CANCELLED' };
          }
          if (hydrated.ok) {
            this.currentSession = hydrated.session;
            return { ok: true, session: hydrated.session };
          }
          this.currentSession = null;
          if ('restricted' in hydrated) {
            return { ok: false, restricted: hydrated.restricted };
          }
          return {
            ok: false,
            error: hydrated.error,
            errorCode: hydrated.errorCode,
          };
        } catch (error) {
          if (startGen === this.authGeneration) {
            this.currentSession = null;
          }
          const authErr =
            error instanceof PlatformAuthApiError
              ? error
              : new PlatformAuthApiError({
                  message: 'Session refresh failed.',
                  statusCode: 500,
                  code: 'UNKNOWN_ERROR',
                });
          return {
            ok: false,
            error: authErr.message,
            errorCode: authErr.code,
          };
        }
      })().finally(() => {
        if (this.inFlightRefresh === promise) {
          this.inFlightRefresh = null;
        }
      });
      this.inFlightRefresh = promise;
    }

    return this.inFlightRefresh;
  }

  public async refreshSession(): Promise<boolean> {
    if (!isPlatformMockAuthEnabled()) {
      const result = await this.refreshSessionDetailed();
      return result.ok;
    }

    if (!this.currentSession) {
      this.currentSession = null;
      platformSessionAdapter.clearSimulatedSession();
      return false;
    }

    const stored = platformSessionAdapter.readSimulatedSession();
    if (stored.status !== 'valid') {
      this.currentSession = null;
      platformSessionAdapter.clearSimulatedSession();
      return false;
    }

    const nextExpiresAt = new Date(
      Date.now() +
        (stored.record.rememberMe
          ? PLATFORM_SESSION_REMEMBER_MS
          : PLATFORM_SESSION_DEFAULT_MS)
    ).toISOString();

    this.currentSession = {
      ...this.currentSession,
      expiresAt: nextExpiresAt,
    };

    platformSessionAdapter.writeSimulatedSession({
      ...stored.record,
      expiresAt: nextExpiresAt,
    });

    return true;
  }

  public async listSessions(
    query?: PlatformSessionsQuery
  ): Promise<PlatformSessionsListResult> {
    if (isPlatformMockAuthEnabled()) {
      return {
        status: 'error',
        error: 'Active session management requires the live backend authentication API.',
        errorCode: 'UNKNOWN_ERROR',
      };
    }

    const startGen = this.authGeneration;
    try {
      const result = await platformAuthApi.listSessions(query);
      if (startGen !== this.authGeneration) {
        return {
          status: 'error',
          error: 'Session list request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      return {
        status: 'loaded',
        sessions: result.sessions,
        pagination: result.pagination,
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to load active platform sessions.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (
        authErr.code === 'SESSION_EXPIRED' ||
        authErr.code === 'AUTHENTICATION_REQUIRED'
      ) {
        if (startGen === this.authGeneration) {
          this.currentSession = null;
        }
        return {
          status: 'session_expired',
          error: authErr.message,
        };
      }
      if (authErr.code === 'RATE_LIMITED') {
        return {
          status: 'rate_limited',
          error: authErr.message,
          retryAfterSeconds: authErr.details.retryAfterSeconds,
        };
      }
      return {
        status: 'error',
        error: authErr.message,
        errorCode: authErr.code,
      };
    }
  }

  public async revokeSession(sessionId: string): Promise<PlatformRevokeSessionResult> {
    if (isPlatformMockAuthEnabled()) {
      return {
        status: 'error',
        error: 'Active session management requires the live backend authentication API.',
        errorCode: 'UNKNOWN_ERROR',
      };
    }

    const startGen = this.authGeneration;
    try {
      const res = await platformAuthApi.revokeSession(sessionId);
      if (startGen !== this.authGeneration) {
        return {
          status: 'error',
          error: 'Session revocation request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }

      if (res.currentSessionRevoked) {
        this.authGeneration += 1;
        this.inFlightInspect = null;
        this.inFlightRefresh = null;
        this.currentSession = null;
        this.pendingTwoFactorSessions.clear();
        this.activeChallenge = null;
        return {
          status: 'current_session_revoked',
          sessionId: res.sessionId,
          message: 'Your current session has been revoked. Please sign in again.',
        };
      }

      return {
        status: 'revoked',
        sessionId: res.sessionId,
        message: 'Selected session has been revoked.',
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to revoke the selected session.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (
        authErr.code === 'SESSION_EXPIRED' ||
        authErr.code === 'AUTHENTICATION_REQUIRED'
      ) {
        if (startGen === this.authGeneration) {
          this.currentSession = null;
        }
        return {
          status: 'session_expired',
          error: authErr.message,
        };
      }
      if (authErr.code === 'NOT_FOUND') {
        return {
          status: 'not_found',
          error: authErr.message,
        };
      }
      if (authErr.code === 'RATE_LIMITED') {
        return {
          status: 'rate_limited',
          error: authErr.message,
          retryAfterSeconds: authErr.details.retryAfterSeconds,
        };
      }
      return {
        status: 'error',
        error: authErr.message,
        errorCode: authErr.code,
      };
    }
  }

  public async revokeOtherSessions(): Promise<PlatformRevokeOtherSessionsResult> {
    if (isPlatformMockAuthEnabled()) {
      return {
        status: 'error',
        error: 'Active session management requires the live backend authentication API.',
        errorCode: 'UNKNOWN_ERROR',
      };
    }

    const startGen = this.authGeneration;
    try {
      const res = await platformAuthApi.revokeOtherSessions();
      if (startGen !== this.authGeneration) {
        return {
          status: 'error',
          error: 'Revoke-other-sessions request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }

      if (res.currentSessionRevoked) {
        this.authGeneration += 1;
        this.inFlightInspect = null;
        this.inFlightRefresh = null;
        this.currentSession = null;
        this.pendingTwoFactorSessions.clear();
        this.activeChallenge = null;
        return {
          status: 'current_session_revoked',
          revokedCount: res.revokedCount,
          message:
            'All sessions, including this current session, were revoked. Please sign in again.',
        };
      }

      // Reconcile the current authentication state with the backend after bulk revocation.
      try {
        const identity = await platformAuthApi.getSession();
        if (startGen !== this.authGeneration) {
          return {
            status: 'error',
            error: 'Revoke-other-sessions request was superseded.',
            errorCode: 'REQUEST_CANCELLED',
          };
        }
        if (this.currentSession && identity.sessionId !== this.currentSession.sessionId) {
          this.currentSession = {
            ...this.currentSession,
            sessionId: identity.sessionId,
          };
        }
      } catch (verifyError) {
        const verifyErr =
          verifyError instanceof PlatformAuthApiError ? verifyError : null;
        if (
          verifyErr &&
          (verifyErr.code === 'SESSION_EXPIRED' ||
            verifyErr.code === 'AUTHENTICATION_REQUIRED')
        ) {
          if (startGen === this.authGeneration) {
            this.currentSession = null;
          }
          return {
            status: 'session_expired',
            error: verifyErr.message,
          };
        }
      }

      return {
        status: 'revoked',
        revokedCount: res.revokedCount,
        preservedSessionId: res.preservedSessionId,
        message:
          res.revokedCount > 0
            ? `Revoked ${res.revokedCount} other active ${res.revokedCount === 1 ? 'session' : 'sessions'}. Your current session remains active.`
            : 'No other active sessions were found to revoke. Your current session remains active.',
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to revoke other active sessions.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (
        authErr.code === 'SESSION_EXPIRED' ||
        authErr.code === 'AUTHENTICATION_REQUIRED'
      ) {
        if (startGen === this.authGeneration) {
          this.currentSession = null;
        }
        return {
          status: 'session_expired',
          error: authErr.message,
        };
      }
      if (authErr.code === 'RATE_LIMITED') {
        return {
          status: 'rate_limited',
          error: authErr.message,
          retryAfterSeconds: authErr.details.retryAfterSeconds,
        };
      }
      return {
        status: 'error',
        error: authErr.message,
        errorCode: authErr.code,
      };
    }
  }

  public async logout(): Promise<PlatformAuthLogoutResult> {
    this.authGeneration += 1;
    this.inFlightInspect = null;
    this.inFlightRefresh = null;
    this.currentSession = null;
    this.pendingTwoFactorSessions.clear();
    this.activeChallenge = null;

    if (!isPlatformMockAuthEnabled()) {
      try {
        const res = await platformAuthApi.logout();
        if (res.loggedOut) {
          return { backendRevoked: true };
        }
        return {
          backendRevoked: false,
          error: 'The server did not confirm session revocation.',
        };
      } catch (error) {
        const authErr =
          error instanceof PlatformAuthApiError ? error : null;
        return {
          backendRevoked: false,
          error:
            authErr?.message ||
            'Unable to confirm backend session revocation.',
        };
      }
    }

    platformAuthFlowService.cancelTwoFactorChallenge();
    platformSessionAdapter.clearSimulatedSession();
    return { backendRevoked: true };
  }

  public async logoutAll(): Promise<PlatformAuthLogoutAllResult> {
    if (isPlatformMockAuthEnabled()) {
      this.authGeneration += 1;
      this.inFlightInspect = null;
      this.inFlightRefresh = null;
      this.currentSession = null;
      this.pendingTwoFactorSessions.clear();
      this.activeChallenge = null;
      platformAuthFlowService.cancelTwoFactorChallenge();
      platformSessionAdapter.clearSimulatedSession();
      return {
        status: 'logged_out_all',
        backendRevoked: true,
        revokedSessionCount: 1,
      };
    }

    const startGen = this.authGeneration;
    try {
      const res = await platformAuthApi.logoutAll();
      this.authGeneration += 1;
      this.inFlightInspect = null;
      this.inFlightRefresh = null;
      this.currentSession = null;
      this.pendingTwoFactorSessions.clear();
      this.activeChallenge = null;
      return {
        status: 'logged_out_all',
        backendRevoked: true,
        revokedSessionCount: res.revokedSessionCount,
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to sign out from all devices.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (
        authErr.code === 'SESSION_EXPIRED' ||
        authErr.code === 'AUTHENTICATION_REQUIRED'
      ) {
        if (startGen === this.authGeneration) {
          this.authGeneration += 1;
          this.inFlightInspect = null;
          this.inFlightRefresh = null;
          this.currentSession = null;
          this.pendingTwoFactorSessions.clear();
          this.activeChallenge = null;
        }
        return {
          status: 'session_expired',
          backendRevoked: false,
          error: authErr.message,
          errorCode: authErr.code,
        };
      }

      return {
        status: 'error',
        backendRevoked: false,
        error: authErr.message,
        errorCode: authErr.code,
      };
    }
  }

  public async regenerateMfaRecoveryCodes(payload: {
    currentPassword: string;
    code: string;
  }): Promise<PlatformMfaRegenerateCodesResult> {
    if (isPlatformMockAuthEnabled()) {
      return {
        status: 'error',
        error:
          'Recovery-code regeneration requires the live backend authentication API.',
        errorCode: 'UNKNOWN_ERROR',
      };
    }

    const startGen = this.authGeneration;
    try {
      // Recovery codes are returned strictly to ephemeral caller state
      // and are NEVER cached on this service instance or written to browser storage.
      const res = await platformAuthApi.regenerateMfaRecoveryCodes(payload);
      if (startGen !== this.authGeneration) {
        return {
          status: 'error',
          error: 'Recovery-code regeneration request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      return {
        status: 'regenerated',
        recoveryCodes: [...res.recoveryCodes],
      };
    } catch (error) {
      const authErr =
        error instanceof PlatformAuthApiError
          ? error
          : new PlatformAuthApiError({
              message: 'Unable to regenerate MFA recovery codes.',
              statusCode: 500,
              code: 'UNKNOWN_ERROR',
            });

      if (
        authErr.code === 'INVALID_CURRENT_PASSWORD' ||
        authErr.code === 'MFA_INVALID'
      ) {
        return {
          status: 'invalid_credentials',
          error: authErr.message,
          errorCode: authErr.code,
        };
      }
      if (authErr.code === 'MFA_NOT_ENABLED') {
        return {
          status: 'mfa_not_enabled',
          error: authErr.message,
        };
      }
      if (
        authErr.code === 'SESSION_EXPIRED' ||
        authErr.code === 'AUTHENTICATION_REQUIRED'
      ) {
        if (startGen === this.authGeneration) {
          this.currentSession = null;
        }
        return {
          status: 'session_expired',
          error: authErr.message,
        };
      }
      if (authErr.code === 'RATE_LIMITED') {
        return {
          status: 'rate_limited',
          error: authErr.message,
          retryAfterSeconds: authErr.details.retryAfterSeconds,
        };
      }
      return {
        status: 'error',
        error: authErr.message,
        errorCode: authErr.code,
      };
    }
  }

  public getCachedSession(): PlatformSession | null {
    return this.currentSession;
  }
}

export const platformAuthService = new PlatformAuthService();
