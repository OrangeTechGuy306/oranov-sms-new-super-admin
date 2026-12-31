'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  PlatformAcceptInvitationPayload,
  PlatformAcceptInvitationResult,
  PlatformAuthLogoutAllResult,
  PlatformAuthLogoutResult,
  PlatformAuthState,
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
  PlatformSessionsListResult,
  PlatformSessionsQuery,
  PlatformTwoFactorChallengeState,
} from '@/lib/types/auth';
import type { PlatformRole } from '@/lib/types/iam';
import type { PlatformRoleKey, PlatformUser } from '@/lib/types/platform-users';
import {
  isPlatformDevControlsEnabled,
  isPlatformMockAuthEnabled,
} from '@/lib/auth/platformAuthConfig';
import { platformApiClient } from '@/lib/api/platformApiClient';
import { platformAuthService } from '@/lib/auth/platformAuthService';
import { platformSessionAdapter } from '@/lib/auth/platformSessionAdapter';
import {
  hasPlatformPermission,
  hasAnyPlatformPermission,
  hasAllPlatformPermissions,
  hasPlatformRole,
  evaluatePlatformRouteAccess,
  type PlatformRouteAccessDecision,
} from '@/lib/iam/rbac';

export interface PlatformAuthContextType {
  user: PlatformUser | null;
  session: PlatformSession | null;
  authState: PlatformAuthState;
  authError: string | null;
  lastLogoutReason: 'logout' | 'logout_unconfirmed' | null;
  expiredEmail: string | null;
  pendingTwoFactor: PlatformTwoFactorChallengeState | null;
  restrictedAccount: PlatformRestrictedAccountState | null;
  passwordChangeCompletedInFlow: boolean;
  mfaEnrollmentCompletedInFlow: boolean;
  isLoading: boolean;
  isInitializing: boolean;
  isAuthenticated: boolean;
  isMfaRequired: boolean;
  isSessionExpired: boolean;
  isSimulatedAuth: boolean;
  primaryRole: PlatformRoleKey | null;
  roleDetails: PlatformRole[];
  permissions: string[];
  can: (permission: string) => boolean;
  hasAnyPermission: (permissions: readonly string[]) => boolean;
  hasAllPermissions: (permissions: readonly string[]) => boolean;
  hasRole: (role: PlatformRoleKey | string) => boolean;
  canAccessRoute: (pathname: string) => PlatformRouteAccessDecision;
  initiateLogin: (
    credentials: PlatformLoginCredentials
  ) => Promise<
    | { success: true }
    | { success: false; requires2fa: true; challenge: PlatformTwoFactorChallengeState }
    | {
        success: false;
        restricted: true;
        restrictedAccount: PlatformRestrictedAccountState;
      }
    | {
        success: false;
        requires2fa?: false;
        restricted?: false;
        error: string;
        errorCode?: string;
        denied?: boolean;
        lockedUntil?: string;
      }
  >;
  completeTwoFactor: (params: {
    challengeId: string;
    email?: string;
    code: string;
    isRecovery?: boolean;
    rememberDevice?: boolean;
  }) => Promise<{
    success: boolean;
    restricted?: PlatformRestrictedAccountState;
    error?: string;
    errorCode?: string;
    attemptsRemaining?: number;
    expired?: boolean;
    locked?: boolean;
  }>;
  resendTwoFactor: (challengeId: string) => Promise<{
    success: boolean;
    message: string;
    cooldownSeconds?: number;
    expiresAt?: string;
    error?: string;
    expired?: boolean;
    locked?: boolean;
  }>;
  cancelTwoFactor: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<PlatformForgotPasswordResult>;
  verifyPasswordResetToken: (token: string) => Promise<PlatformResetTokenVerification>;
  resetPassword: (
    payload: PlatformResetPasswordPayload
  ) => Promise<PlatformResetPasswordResult>;
  verifyInvitation: (token: string) => Promise<PlatformInvitationVerification>;
  acceptInvitation: (
    payload: PlatformAcceptInvitationPayload
  ) => Promise<PlatformAcceptInvitationResult>;
  changePassword: (
    payload: PlatformChangePasswordPayload
  ) => Promise<PlatformChangePasswordResult>;
  initiateMfaEnrollment: () => Promise<PlatformMfaEnrollmentInitResult>;
  confirmMfaEnrollment: (code: string) => Promise<PlatformMfaEnrollmentConfirmResult>;
  completeOnboardingVerification: () => Promise<
    | { status: 'authenticated' }
    | { status: 'restricted'; restricted: PlatformRestrictedAccountState }
    | { status: 'session_expired'; error: string }
    | { status: 'error'; error: string; errorCode?: string }
  >;
  logout: () => Promise<PlatformAuthLogoutResult>;
  logoutAll: () => Promise<PlatformAuthLogoutAllResult>;
  regenerateMfaRecoveryCodes: (payload: {
    currentPassword: string;
    code: string;
  }) => Promise<PlatformMfaRegenerateCodesResult>;
  listActiveSessions: (
    query?: PlatformSessionsQuery
  ) => Promise<PlatformSessionsListResult>;
  revokeActiveSession: (sessionId: string) => Promise<PlatformRevokeSessionResult>;
  revokeOtherActiveSessions: () => Promise<PlatformRevokeOtherSessionsResult>;
  refreshSession: () => Promise<boolean>;
  retrySessionInitialization: () => Promise<void>;
  dismissSessionExpired: () => void;
  simulateSessionExpiry: () => void;
}

const PlatformAuthContext = createContext<PlatformAuthContextType | undefined>(
  undefined
);

export function PlatformAuthProvider({ children }: { children: ReactNode }) {
  const [authState, setAuthState] = useState<PlatformAuthState>('INITIALIZING');
  const [session, setSession] = useState<PlatformSession | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [lastLogoutReason, setLastLogoutReason] = useState<
    'logout' | 'logout_unconfirmed' | null
  >(null);
  const [expiredEmail, setExpiredEmail] = useState<string | null>(null);
  const [pendingTwoFactor, setPendingTwoFactor] =
    useState<PlatformTwoFactorChallengeState | null>(null);
  const [restrictedAccount, setRestrictedAccount] =
    useState<PlatformRestrictedAccountState | null>(null);
  const [passwordChangeCompletedInFlow, setPasswordChangeCompletedInFlow] =
    useState(false);
  const [mfaEnrollmentCompletedInFlow, setMfaEnrollmentCompletedInFlow] =
    useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // Monotonic generation counter ensures stale async responses (e.g., an in-flight
  // session restore completing after logout) never resurrect authenticated state.
  const authEpochRef = useRef(0);
  const initStartedRef = useRef(false);
  const authStateRef = useRef<PlatformAuthState>('INITIALIZING');
  const sessionEmailRef = useRef<string | null>(null);

  useEffect(() => {
    authStateRef.current = authState;
    sessionEmailRef.current = session?.user.email ?? null;
  }, [authState, session?.user.email]);

  // Connect the hardened shared `platformApiClient` to the existing single-flight
  // `platformAuthService.refreshSessionDetailed()` implementation without introducing
  // a second refresh system or replacing `PlatformAuthContext`.
  useEffect(() => {
    if (isPlatformMockAuthEnabled()) {
      return;
    }
    return platformApiClient.configureAuthHandlers({
      refreshSession: async () => {
        const epoch = authEpochRef.current;
        const res = await platformAuthService.refreshSessionDetailed();
        if (epoch !== authEpochRef.current) {
          return { ok: false, errorCode: 'REQUEST_CANCELLED' };
        }
        if (res.ok && res.session) {
          setSession(res.session);
          setRestrictedAccount(null);
          setExpiredEmail(null);
          setAuthError(null);
          setAuthState('AUTHENTICATED');
          return { ok: true };
        }
        if (res.restricted) {
          return {
            ok: false,
            restricted: {
              reason: res.restricted.reason,
              mustChangePassword: res.restricted.mustChangePassword,
              mfaEnrollmentRequired: res.restricted.mfaEnrollmentRequired,
              email: res.restricted.email,
              displayName: res.restricted.displayName,
              primaryRoleKey: res.restricted.primaryRoleKey,
            },
            errorCode: res.errorCode,
            error: res.error,
          };
        }
        return {
          ok: false,
          errorCode: res.errorCode,
          error: res.error,
        };
      },
      onRestricted: (restricted) => {
        setSession(null);
        setRestrictedAccount(restricted);
        setAuthState(
          restricted.reason === 'password_change_required'
            ? 'PASSWORD_CHANGE_REQUIRED'
            : 'MFA_ENROLLMENT_REQUIRED'
        );
      },
      onUnauthorized: () => {
        if (authStateRef.current === 'AUTHENTICATED') {
          if (sessionEmailRef.current) {
            setExpiredEmail(sessionEmailRef.current);
          }
          setSession(null);
          setAuthState('SESSION_EXPIRED');
        }
      },
    });
  }, []);

  const applyInspectionResult = useCallback(
    (
      inspected: Awaited<ReturnType<typeof platformAuthService.inspectSession>>,
      epoch: number
    ) => {
      if (epoch !== authEpochRef.current) return;

      if (inspected.status === 'authenticated' && inspected.session) {
        setSession(inspected.session);
        setPendingTwoFactor(null);
        setRestrictedAccount(null);
        setPasswordChangeCompletedInFlow(false);
        setMfaEnrollmentCompletedInFlow(false);
        setExpiredEmail(null);
        setLastLogoutReason(null);
        setAuthError(null);
        setAuthState('AUTHENTICATED');
        return;
      }

      if (inspected.status === 'password_change_required' && inspected.restricted) {
        setSession(null);
        setPendingTwoFactor(null);
        setRestrictedAccount(inspected.restricted);
        setExpiredEmail(null);
        setAuthError(null);
        setAuthState('PASSWORD_CHANGE_REQUIRED');
        return;
      }

      if (inspected.status === 'mfa_enrollment_required' && inspected.restricted) {
        setSession(null);
        setPendingTwoFactor(null);
        setRestrictedAccount(inspected.restricted);
        setExpiredEmail(null);
        setAuthError(null);
        setAuthState('MFA_ENROLLMENT_REQUIRED');
        return;
      }

      if (inspected.status === 'expired') {
        setSession(null);
        setPendingTwoFactor(null);
        setRestrictedAccount(null);
        setExpiredEmail(inspected.expiredEmail || null);
        setAuthError(null);
        setAuthState('SESSION_EXPIRED');
        return;
      }

      if (inspected.status === 'error') {
        setSession(null);
        setRestrictedAccount(null);
        setExpiredEmail(null);
        setAuthError(
          inspected.error || 'Unable to verify your platform administrator session.'
        );
        setAuthState('ERROR');
        return;
      }

      setSession(null);
      setRestrictedAccount(null);
      setExpiredEmail(null);
      setAuthError(inspected.error || null);
      setAuthState('UNAUTHENTICATED');
    },
    []
  );

  const runInitialization = useCallback(async () => {
    const epoch = authEpochRef.current;
    try {
      const inspected = await platformAuthService.inspectSession();
      applyInspectionResult(inspected, epoch);
    } catch {
      if (epoch !== authEpochRef.current) return;
      setSession(null);
      setRestrictedAccount(null);
      setAuthError('Unable to verify your platform administrator session.');
      setAuthState('ERROR');
    }
  }, [applyInspectionResult]);

  useEffect(() => {
    if (!initStartedRef.current) {
      initStartedRef.current = true;
      void runInitialization();
    }

    const handleStorageChange = () => {
      if (!isPlatformMockAuthEnabled()) return;
      void runInitialization();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', handleStorageChange);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', handleStorageChange);
      }
    };
  }, [runInitialization]);

  // Automatic silent refresh (real backend mode) or expiry timer (mock mode)
  // based on session expiration timestamp.
  useEffect(() => {
    if (authState !== 'AUTHENTICATED' || !session?.expiresAt) return;

    const expiresMs = Date.parse(session.expiresAt);
    if (Number.isNaN(expiresMs)) return;

    const mockMode = isPlatformMockAuthEnabled();
    const refreshLeadMs = mockMode ? 0 : 30_000;
    const delayMs = Math.max(0, expiresMs - Date.now() - refreshLeadMs);

    const timer = window.setTimeout(() => {
      if (mockMode) {
        setExpiredEmail(session.user.email);
        setSession(null);
        platformSessionAdapter.markSimulatedSessionExpired();
        setAuthState('SESSION_EXPIRED');
        return;
      }

      const epoch = authEpochRef.current;
      void platformAuthService.refreshSessionDetailed().then((res) => {
        if (epoch !== authEpochRef.current) return;
        if (res.ok && res.session) {
          setSession(res.session);
          setExpiredEmail(null);
          setAuthError(null);
          setAuthState('AUTHENTICATED');
          return;
        }
        if (res.restricted) {
          setSession(null);
          setRestrictedAccount(res.restricted);
          setAuthState(
            res.restricted.reason === 'password_change_required'
              ? 'PASSWORD_CHANGE_REQUIRED'
              : 'MFA_ENROLLMENT_REQUIRED'
          );
          return;
        }
        setExpiredEmail(session.user.email);
        setSession(null);
        setAuthState('SESSION_EXPIRED');
      });
    }, Math.min(delayMs, 2_147_483_647));

    return () => window.clearTimeout(timer);
  }, [authState, session?.expiresAt, session?.user.email]);

  const initiateLogin = useCallback(async (credentials: PlatformLoginCredentials) => {
    const epoch = ++authEpochRef.current;
    setIsLoading(true);
    setAuthError(null);
    setRestrictedAccount(null);
    try {
      const result = await platformAuthService.initiateLogin(credentials);
      if (epoch !== authEpochRef.current) {
        return {
          success: false as const,
          error: 'Authentication request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }

      if (result.status === 'authenticated') {
        setPendingTwoFactor(null);
        setRestrictedAccount(null);
        setExpiredEmail(null);
        setLastLogoutReason(null);
        setSession(result.session);
        setAuthState('AUTHENTICATED');
        return { success: true as const };
      }

      if (result.status === 'requires_2fa') {
        setSession(null);
        setRestrictedAccount(null);
        setPendingTwoFactor(result.challenge);
        setAuthState('MFA_REQUIRED');
        return {
          success: false as const,
          requires2fa: true as const,
          challenge: result.challenge,
        };
      }

      if (result.status === 'restricted') {
        setSession(null);
        setPendingTwoFactor(null);
        setExpiredEmail(null);
        setRestrictedAccount(result.restricted);
        setAuthState(
          result.restricted.reason === 'password_change_required'
            ? 'PASSWORD_CHANGE_REQUIRED'
            : 'MFA_ENROLLMENT_REQUIRED'
        );
        return {
          success: false as const,
          restricted: true as const,
          restrictedAccount: result.restricted,
        };
      }

      setAuthError(result.error);
      return {
        success: false as const,
        error: result.error,
        errorCode: result.errorCode,
        denied: result.denied,
        lockedUntil: result.lockedUntil,
      };
    } catch {
      const msg = 'Unable to sign in to platform console.';
      if (epoch === authEpochRef.current) {
        setAuthError(msg);
      }
      return {
        success: false as const,
        error: msg,
        errorCode: 'UNKNOWN_ERROR',
      };
    } finally {
      if (epoch === authEpochRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  const completeTwoFactor = useCallback(
    async (params: {
      challengeId: string;
      email?: string;
      code: string;
      isRecovery?: boolean;
      rememberDevice?: boolean;
    }) => {
      const epoch = ++authEpochRef.current;
      setIsLoading(true);
      setAuthError(null);
      try {
        const res = await platformAuthService.completeTwoFactorLogin(params);
        if (epoch !== authEpochRef.current) {
          return {
            success: false,
            error: 'Verification request was superseded.',
            errorCode: 'REQUEST_CANCELLED',
          };
        }

        if (res.success && res.session) {
          setPendingTwoFactor(null);
          setRestrictedAccount(null);
          setExpiredEmail(null);
          setLastLogoutReason(null);
          setSession(res.session);
          setAuthState('AUTHENTICATED');
          return { success: true };
        }

        if (res.restricted) {
          setPendingTwoFactor(null);
          setSession(null);
          setRestrictedAccount(res.restricted);
          setAuthState(
            res.restricted.reason === 'password_change_required'
              ? 'PASSWORD_CHANGE_REQUIRED'
              : 'MFA_ENROLLMENT_REQUIRED'
          );
          return {
            success: false,
            restricted: res.restricted,
            errorCode: res.errorCode,
          };
        }

        if (res.expired || res.locked) {
          setPendingTwoFactor(null);
          setAuthState('UNAUTHENTICATED');
        } else if (typeof res.attemptsRemaining === 'number') {
          setPendingTwoFactor((prev) =>
            prev && prev.challengeId === params.challengeId
              ? { ...prev, attemptsRemaining: res.attemptsRemaining! }
              : prev
          );
        }

        return {
          success: false,
          error: res.error || 'Two-factor verification failed.',
          errorCode: res.errorCode,
          attemptsRemaining: res.attemptsRemaining,
          expired: res.expired,
          locked: res.locked,
        };
      } catch {
        return {
          success: false,
          error: 'Two-factor verification failed.',
          errorCode: 'UNKNOWN_ERROR',
        };
      } finally {
        if (epoch === authEpochRef.current) {
          setIsLoading(false);
        }
      }
    },
    []
  );

  const resendTwoFactor = useCallback(async (challengeId: string) => {
    const res = await platformAuthService.resendTwoFactorChallenge(challengeId);
    if (res.success && res.expiresAt) {
      setPendingTwoFactor((prev) =>
        prev && prev.challengeId === challengeId
          ? {
              ...prev,
              expiresAt: res.expiresAt!,
              resendCooldownSeconds: res.cooldownSeconds ?? prev.resendCooldownSeconds,
            }
          : prev
      );
    } else if (res.expired || res.locked) {
      setPendingTwoFactor(null);
      setAuthState('UNAUTHENTICATED');
    }
    return res;
  }, []);

  const cancelTwoFactor = useCallback(async () => {
    authEpochRef.current += 1;
    platformAuthService.cancelPendingTwoFactor(pendingTwoFactor?.challengeId);
    setPendingTwoFactor(null);
    setRestrictedAccount(null);
    setSession(null);
    setExpiredEmail(null);
    setAuthError(null);
    if (isPlatformMockAuthEnabled()) {
      await platformAuthService.logout();
    }
    setAuthState('UNAUTHENTICATED');
  }, [pendingTwoFactor?.challengeId]);

  const requestPasswordReset = useCallback(
    async (email: string): Promise<PlatformForgotPasswordResult> =>
      platformAuthService.requestPasswordReset(email),
    []
  );

  const verifyPasswordResetToken = useCallback(
    async (token: string): Promise<PlatformResetTokenVerification> =>
      platformAuthService.verifyPasswordResetToken(token),
    []
  );

  const resetPassword = useCallback(
    async (
      payload: PlatformResetPasswordPayload
    ): Promise<PlatformResetPasswordResult> => {
      const res = await platformAuthService.resetPassword(payload);
      if (res.status === 'reset') {
        authEpochRef.current += 1;
        setPendingTwoFactor(null);
        setRestrictedAccount(null);
        setPasswordChangeCompletedInFlow(false);
        setMfaEnrollmentCompletedInFlow(false);
        setExpiredEmail(null);
        setSession(null);
        setAuthError(null);
        setAuthState('UNAUTHENTICATED');
      }
      return res;
    },
    []
  );

  const verifyInvitation = useCallback(
    async (token: string): Promise<PlatformInvitationVerification> =>
      platformAuthService.verifyInvitation(token),
    []
  );

  const acceptInvitation = useCallback(
    async (
      payload: PlatformAcceptInvitationPayload
    ): Promise<PlatformAcceptInvitationResult> => {
      const res = await platformAuthService.acceptInvitation(payload);
      if (res.status === 'accepted') {
        authEpochRef.current += 1;
        setPendingTwoFactor(null);
        setRestrictedAccount(null);
        setPasswordChangeCompletedInFlow(false);
        setMfaEnrollmentCompletedInFlow(false);
        setExpiredEmail(null);
        setLastLogoutReason(null);
        setSession(null);
        setAuthError(null);
        setAuthState('UNAUTHENTICATED');
      }
      return res;
    },
    []
  );

  const logout = useCallback(async (): Promise<PlatformAuthLogoutResult> => {
    const epoch = ++authEpochRef.current;
    platformApiClient.resetAuthState();
    setIsLoading(true);
    let result: PlatformAuthLogoutResult = { backendRevoked: false };
    try {
      result = await platformAuthService.logout();
    } finally {
      if (epoch === authEpochRef.current) {
        setPendingTwoFactor(null);
        setRestrictedAccount(null);
        setPasswordChangeCompletedInFlow(false);
        setMfaEnrollmentCompletedInFlow(false);
        setExpiredEmail(null);
        setLastLogoutReason(result.backendRevoked ? 'logout' : 'logout_unconfirmed');
        setSession(null);
        setAuthError(null);
        setAuthState('UNAUTHENTICATED');
        setIsLoading(false);
      }
    }
    return result;
  }, []);

  const changePassword = useCallback(
    async (
      payload: PlatformChangePasswordPayload
    ): Promise<PlatformChangePasswordResult> => {
      const epoch = ++authEpochRef.current;
      setIsLoading(true);
      setAuthError(null);
      try {
        const { result, session: nextSession } =
          await platformAuthService.changePassword(payload);
        if (epoch !== authEpochRef.current) {
          return {
            status: 'error',
            error: 'Password update was superseded.',
            errorCode: 'REQUEST_CANCELLED',
          };
        }

        if (result.status === 'authenticated' && nextSession) {
          setPasswordChangeCompletedInFlow(true);
          setSession(nextSession);
          setRestrictedAccount(null);
          setPendingTwoFactor(null);
          setExpiredEmail(null);
          setAuthError(null);
          setAuthState('AUTHENTICATED');
          return result;
        }

        if (result.status === 'restricted') {
          setPasswordChangeCompletedInFlow(true);
          setSession(null);
          setRestrictedAccount(result.restricted);
          setAuthState(
            result.restricted.reason === 'password_change_required'
              ? 'PASSWORD_CHANGE_REQUIRED'
              : 'MFA_ENROLLMENT_REQUIRED'
          );
          return result;
        }

        if (result.status === 'still_restricted') {
          setSession(null);
          setRestrictedAccount(result.restricted);
          setAuthState('PASSWORD_CHANGE_REQUIRED');
          setAuthError(result.error);
          return result;
        }

        if (result.status === 'session_expired') {
          setSession(null);
          setRestrictedAccount(null);
          setPasswordChangeCompletedInFlow(false);
          setMfaEnrollmentCompletedInFlow(false);
          setAuthError(result.error);
          setAuthState('SESSION_EXPIRED');
          return result;
        }

        return result;
      } finally {
        if (epoch === authEpochRef.current) {
          setIsLoading(false);
        }
      }
    },
    []
  );

  const initiateMfaEnrollment =
    useCallback(async (): Promise<PlatformMfaEnrollmentInitResult> => {
      const epoch = authEpochRef.current;
      const res = await platformAuthService.initiateMfaEnrollment();
      if (epoch !== authEpochRef.current) {
        return {
          status: 'error',
          error: 'MFA enrollment request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      if (res.status === 'session_expired') {
        setSession(null);
        setRestrictedAccount(null);
        setPasswordChangeCompletedInFlow(false);
        setMfaEnrollmentCompletedInFlow(false);
        setAuthError(res.error);
        setAuthState('SESSION_EXPIRED');
      }
      return res;
    }, []);

  const confirmMfaEnrollment = useCallback(
    async (code: string): Promise<PlatformMfaEnrollmentConfirmResult> => {
      const epoch = ++authEpochRef.current;
      setIsLoading(true);
      setAuthError(null);
      try {
        const { result, session: nextSession } =
          await platformAuthService.confirmMfaEnrollment(code);
        if (epoch !== authEpochRef.current) {
          return {
            status: 'error',
            error: 'MFA verification was superseded.',
            errorCode: 'REQUEST_CANCELLED',
          };
        }

        if (result.status === 'authenticated' && nextSession) {
          setMfaEnrollmentCompletedInFlow(true);
          setSession(nextSession);
          setRestrictedAccount(null);
          setPendingTwoFactor(null);
          setExpiredEmail(null);
          setAuthError(null);
          setAuthState('AUTHENTICATED');
          return result;
        }

        if (result.status === 'restricted') {
          setMfaEnrollmentCompletedInFlow(true);
          setSession(null);
          setRestrictedAccount(result.restricted);
          setAuthState(
            result.restricted.reason === 'password_change_required'
              ? 'PASSWORD_CHANGE_REQUIRED'
              : 'MFA_ENROLLMENT_REQUIRED'
          );
          return result;
        }

        if (result.status === 'still_restricted') {
          setSession(null);
          setRestrictedAccount(result.restricted);
          setAuthState('MFA_ENROLLMENT_REQUIRED');
          setAuthError(result.error);
          return result;
        }

        if (result.status === 'permissions_error') {
          setMfaEnrollmentCompletedInFlow(true);
          setSession(null);
          setRestrictedAccount(null);
          setAuthError(result.error);
          setAuthState('ERROR');
          return result;
        }

        if (result.status === 'session_expired') {
          setSession(null);
          setRestrictedAccount(null);
          setPasswordChangeCompletedInFlow(false);
          setMfaEnrollmentCompletedInFlow(false);
          setAuthError(result.error);
          setAuthState('SESSION_EXPIRED');
          return result;
        }

        return result;
      } finally {
        if (epoch === authEpochRef.current) {
          setIsLoading(false);
        }
      }
    },
    []
  );

  const completeOnboardingVerification = useCallback(async () => {
    const epoch = authEpochRef.current;
    setIsLoading(true);
    setAuthError(null);
    try {
      const res = await platformAuthService.verifyRestrictedCompletion();
      if (epoch !== authEpochRef.current) {
        return {
          status: 'error' as const,
          error: 'Verification request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      if (res.status === 'authenticated') {
        setSession(res.session);
        setRestrictedAccount(null);
        setPendingTwoFactor(null);
        setExpiredEmail(null);
        setAuthError(null);
        setAuthState('AUTHENTICATED');
        return { status: 'authenticated' as const };
      }
      if (res.status === 'restricted') {
        setSession(null);
        setRestrictedAccount(res.restricted);
        setAuthState(
          res.restricted.reason === 'password_change_required'
            ? 'PASSWORD_CHANGE_REQUIRED'
            : 'MFA_ENROLLMENT_REQUIRED'
        );
        return res;
      }
      if (res.status === 'session_expired') {
        setSession(null);
        setRestrictedAccount(null);
        setPasswordChangeCompletedInFlow(false);
        setMfaEnrollmentCompletedInFlow(false);
        setAuthError(res.error);
        setAuthState('SESSION_EXPIRED');
        return res;
      }
      setAuthError(res.error);
      setAuthState('ERROR');
      return res;
    } finally {
      if (epoch === authEpochRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  const handleSessionExpiredTransition = useCallback((errorMessage: string) => {
    authEpochRef.current += 1;
    setPendingTwoFactor(null);
    setRestrictedAccount(null);
    setPasswordChangeCompletedInFlow(false);
    setMfaEnrollmentCompletedInFlow(false);
    setSession((prev) => {
      if (prev?.user.email) {
        setExpiredEmail(prev.user.email);
      }
      return null;
    });
    setAuthError(errorMessage);
    setAuthState('SESSION_EXPIRED');
  }, []);

  const handleCurrentSessionRevokedTransition = useCallback(() => {
    authEpochRef.current += 1;
    setPendingTwoFactor(null);
    setRestrictedAccount(null);
    setPasswordChangeCompletedInFlow(false);
    setMfaEnrollmentCompletedInFlow(false);
    setExpiredEmail(null);
    setSession(null);
    setAuthError(null);
    setAuthState('UNAUTHENTICATED');
  }, []);

  const logoutAll = useCallback(async (): Promise<PlatformAuthLogoutAllResult> => {
    const epoch = ++authEpochRef.current;
    setIsLoading(true);
    try {
      const result = await platformAuthService.logoutAll();
      if (epoch !== authEpochRef.current) {
        return {
          status: 'error',
          backendRevoked: false,
          error: 'Sign-out-all request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      if (result.status === 'logged_out_all') {
        platformApiClient.resetAuthState();
        setPendingTwoFactor(null);
        setRestrictedAccount(null);
        setPasswordChangeCompletedInFlow(false);
        setMfaEnrollmentCompletedInFlow(false);
        setExpiredEmail(null);
        setLastLogoutReason('logout');
        setSession(null);
        setAuthError(null);
        setAuthState('UNAUTHENTICATED');
        return result;
      }
      if (result.status === 'session_expired') {
        platformApiClient.resetAuthState();
        handleSessionExpiredTransition(result.error);
        return result;
      }
      return result;
    } finally {
      if (epoch === authEpochRef.current) {
        setIsLoading(false);
      }
    }
  }, [handleSessionExpiredTransition]);

  const regenerateMfaRecoveryCodes = useCallback(
    async (payload: {
      currentPassword: string;
      code: string;
    }): Promise<PlatformMfaRegenerateCodesResult> => {
      const epoch = authEpochRef.current;
      const result = await platformAuthService.regenerateMfaRecoveryCodes(payload);
      if (epoch !== authEpochRef.current) {
        return {
          status: 'error',
          error: 'Recovery-code regeneration request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      if (result.status === 'session_expired') {
        handleSessionExpiredTransition(result.error);
      }
      return result;
    },
    [handleSessionExpiredTransition]
  );

  const listActiveSessions = useCallback(
    async (query?: PlatformSessionsQuery): Promise<PlatformSessionsListResult> => {
      const epoch = authEpochRef.current;
      const res = await platformAuthService.listSessions(query);
      if (epoch !== authEpochRef.current) {
        return {
          status: 'error',
          error: 'Session list request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      if (res.status === 'session_expired') {
        handleSessionExpiredTransition(res.error);
      }
      return res;
    },
    [handleSessionExpiredTransition]
  );

  const revokeActiveSession = useCallback(
    async (sessionId: string): Promise<PlatformRevokeSessionResult> => {
      const epoch = authEpochRef.current;
      const res = await platformAuthService.revokeSession(sessionId);
      if (res.status === 'current_session_revoked') {
        handleCurrentSessionRevokedTransition();
        return res;
      }
      if (epoch !== authEpochRef.current) {
        return {
          status: 'error',
          error: 'Session revocation request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      if (res.status === 'session_expired') {
        handleSessionExpiredTransition(res.error);
      }
      return res;
    },
    [handleCurrentSessionRevokedTransition, handleSessionExpiredTransition]
  );

  const revokeOtherActiveSessions =
    useCallback(async (): Promise<PlatformRevokeOtherSessionsResult> => {
      const epoch = authEpochRef.current;
      const res = await platformAuthService.revokeOtherSessions();
      if (res.status === 'current_session_revoked') {
        handleCurrentSessionRevokedTransition();
        return res;
      }
      if (epoch !== authEpochRef.current) {
        return {
          status: 'error',
          error: 'Revoke-other-sessions request was superseded.',
          errorCode: 'REQUEST_CANCELLED',
        };
      }
      if (res.status === 'session_expired') {
        handleSessionExpiredTransition(res.error);
      }
      return res;
    }, [handleCurrentSessionRevokedTransition, handleSessionExpiredTransition]);

  const refreshSession = useCallback(async () => {
    const epoch = authEpochRef.current;
    const res = await platformAuthService.refreshSessionDetailed();
    if (epoch !== authEpochRef.current) {
      return false;
    }
    if (res.ok && res.session) {
      setSession(res.session);
      setRestrictedAccount(null);
      setExpiredEmail(null);
      setAuthError(null);
      setAuthState('AUTHENTICATED');
      return true;
    }
    if (res.restricted) {
      setSession(null);
      setRestrictedAccount(res.restricted);
      setAuthState(
        res.restricted.reason === 'password_change_required'
          ? 'PASSWORD_CHANGE_REQUIRED'
          : 'MFA_ENROLLMENT_REQUIRED'
      );
      return false;
    }

    setSession((prev) => {
      if (prev?.user.email) setExpiredEmail(prev.user.email);
      return null;
    });
    setAuthState('SESSION_EXPIRED');
    return false;
  }, []);

  const retrySessionInitialization = useCallback(async () => {
    authEpochRef.current += 1;
    setAuthError(null);
    setAuthState('INITIALIZING');
    await runInitialization();
  }, [runInitialization]);

  const dismissSessionExpired = useCallback(() => {
    platformApiClient.resetAuthState();
    if (isPlatformMockAuthEnabled()) {
      platformSessionAdapter.clearSimulatedSession();
    }
    setExpiredEmail(null);
    setLastLogoutReason(null);
    setSession(null);
    setAuthError(null);
    setAuthState('UNAUTHENTICATED');
  }, []);

  const simulateSessionExpiry = useCallback(() => {
    if (!isPlatformDevControlsEnabled()) return;
    setExpiredEmail(session?.user.email || expiredEmail);
    platformAuthService.simulateSessionExpiration();
    setSession(null);
    setAuthState('SESSION_EXPIRED');
  }, [session?.user.email, expiredEmail]);

  const permissions = useMemo(
    () => session?.permissionIds || [],
    [session?.permissionIds]
  );
  const roleDetails = useMemo(
    () => session?.roleDetails || [],
    [session?.roleDetails]
  );
  const primaryRole = session?.user.role || null;

  const can = useCallback(
    (perm: string) => hasPlatformPermission(permissions, perm),
    [permissions]
  );

  const hasAnyPerm = useCallback(
    (perms: readonly string[]) => hasAnyPlatformPermission(permissions, perms),
    [permissions]
  );

  const hasAllPerm = useCallback(
    (perms: readonly string[]) => hasAllPlatformPermissions(permissions, perms),
    [permissions]
  );

  const checkRole = useCallback(
    (role: PlatformRoleKey | string) =>
      hasPlatformRole({ user: session?.user || null, primaryRole, permissions }, role),
    [session?.user, primaryRole, permissions]
  );

  const checkRouteAccess = useCallback(
    (pathname: string) =>
      evaluatePlatformRouteAccess(
        { user: session?.user || null, primaryRole, permissions },
        pathname
      ),
    [session?.user, primaryRole, permissions]
  );

  return (
    <PlatformAuthContext.Provider
      value={{
        user: session?.user || null,
        session,
        authState,
        authError,
        lastLogoutReason,
        expiredEmail,
        pendingTwoFactor,
        restrictedAccount,
        passwordChangeCompletedInFlow,
        mfaEnrollmentCompletedInFlow,
        isLoading,
        isInitializing: authState === 'INITIALIZING',
        isAuthenticated: authState === 'AUTHENTICATED',
        isMfaRequired: authState === 'MFA_REQUIRED',
        isSessionExpired: authState === 'SESSION_EXPIRED',
        isSimulatedAuth: Boolean(session?.simulated),
        primaryRole,
        roleDetails,
        permissions,
        can,
        hasAnyPermission: hasAnyPerm,
        hasAllPermissions: hasAllPerm,
        hasRole: checkRole,
        canAccessRoute: checkRouteAccess,
        initiateLogin,
        completeTwoFactor,
        resendTwoFactor,
        cancelTwoFactor,
        requestPasswordReset,
        verifyPasswordResetToken,
        resetPassword,
        verifyInvitation,
        acceptInvitation,
        changePassword,
        initiateMfaEnrollment,
        confirmMfaEnrollment,
        completeOnboardingVerification,
        logout,
        logoutAll,
        regenerateMfaRecoveryCodes,
        listActiveSessions,
        revokeActiveSession,
        revokeOtherActiveSessions,
        refreshSession,
        retrySessionInitialization,
        dismissSessionExpired,
        simulateSessionExpiry,
      }}
    >
      {children}
    </PlatformAuthContext.Provider>
  );
}

export function usePlatformAuth() {
  const ctx = useContext(PlatformAuthContext);
  if (!ctx) {
    throw new Error('usePlatformAuth must be used within a PlatformAuthProvider');
  }
  return ctx;
}

export function useOptionalPlatformAuth(): PlatformAuthContextType | undefined {
  return useContext(PlatformAuthContext);
}
