'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { isPlatformCsrfErrorCode } from '@/lib/api/dataSource';
import { OnboardingProgress } from './OnboardingProgress';
import {
  buildOnboardingRedirectUrl,
  formatRecoveryCodesDownloadText,
  isSafeQrCodeDataUrl,
  resolveRestrictedOnboardingSteps,
  validateTotpSetupCode,
} from '@/lib/auth/onboardingFlow';
import { getSafePlatformReturnUrl } from '@/lib/auth/urlSecurity';
import type { PlatformMfaEnrollmentSetup } from '@/lib/types/auth';

interface PlatformMfaEnrollmentFormProps {
  returnUrl: string;
  onRecoveryStateChange?: (state: {
    hasRecoveryCodes: boolean;
    hasPendingCompletionError: boolean;
    isConfirmingMfa?: boolean;
  }) => void;
}

export function PlatformMfaEnrollmentForm({
  returnUrl,
  onRecoveryStateChange,
}: PlatformMfaEnrollmentFormProps) {
  const router = useRouter();
  const {
    restrictedAccount,
    passwordChangeCompletedInFlow,
    initiateMfaEnrollment,
    confirmMfaEnrollment,
    completeOnboardingVerification,
    logout,
    isLoading,
  } = usePlatformAuth();

  const safeReturnUrl = getSafePlatformReturnUrl(returnUrl, '/');
  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const initStartedRef = useRef(false);
  const enrollRequestSeqRef = useRef(0);
  const submittingRef = useRef(false);
  const isMountedRef = useRef(true);

  // Ephemeral in-memory enrollment data ONLY — never persisted to browser storage or URLs.
  const [enrollment, setEnrollment] = useState<PlatformMfaEnrollmentSetup | null>(null);
  const [isInitializingEnroll, setIsInitializingEnroll] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyErrorCode, setVerifyErrorCode] = useState<string | null>(null);
  const [enrollmentExpired, setEnrollmentExpired] = useState(false);
  const [copiedManualKey, setCopiedManualKey] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [nextDestination, setNextDestination] = useState<
    'authenticated' | 'password_change_required' | 'permissions_error' | null
  >(null);
  const [permissionsErrorMessage, setPermissionsErrorMessage] = useState<string | null>(null);
  const [savedConfirmed, setSavedConfirmed] = useState(false);
  const [copiedRecoveryCodes, setCopiedRecoveryCodes] = useState(false);

  const clearSensitiveState = useCallback(() => {
    setEnrollment(null);
    setTotpCode('');
    setRecoveryCodes(null);
    setCopiedManualKey(false);
    setCopiedRecoveryCodes(false);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      setEnrollment(null);
      setTotpCode('');
      setRecoveryCodes(null);
    };
  }, []);

  useEffect(() => {
    onRecoveryStateChange?.({
      hasRecoveryCodes: Boolean(recoveryCodes && recoveryCodes.length > 0),
      hasPendingCompletionError: nextDestination === 'permissions_error',
      isConfirmingMfa: submittingRef.current,
    });
  }, [recoveryCodes, nextDestination, onRecoveryStateChange]);

  const startEnrollmentRequest = useCallback(async () => {
    const reqId = ++enrollRequestSeqRef.current;
    setIsInitializingEnroll(true);
    setInitError(null);
    setVerifyError(null);
    setEnrollmentExpired(false);
    setCopiedManualKey(false);
    setTotpCode('');

    const res = await initiateMfaEnrollment();
    if (!isMountedRef.current || reqId !== enrollRequestSeqRef.current) return;

    if (res.status === 'ready') {
      setEnrollment(res.enrollment);
      setIsInitializingEnroll(false);
      return;
    }

    if (res.status === 'already_enabled') {
      setEnrollment(null);
      const checked = await completeOnboardingVerification();
      if (!isMountedRef.current || reqId !== enrollRequestSeqRef.current) return;
      if (checked.status === 'authenticated') {
        router.replace(safeReturnUrl);
        return;
      }
      if (checked.status === 'restricted') {
        router.replace(buildOnboardingRedirectUrl(checked.restricted, safeReturnUrl));
        return;
      }
      if (checked.status === 'session_expired') {
        router.replace(
          safeReturnUrl && safeReturnUrl !== '/'
            ? `/login?returnUrl=${encodeURIComponent(safeReturnUrl)}&reason=expired`
            : '/login?reason=expired'
        );
        return;
      }
      setInitError(checked.error);
      setIsInitializingEnroll(false);
      return;
    }

    if (res.status === 'session_expired') {
      clearSensitiveState();
      router.replace(
        safeReturnUrl && safeReturnUrl !== '/'
          ? `/login?returnUrl=${encodeURIComponent(safeReturnUrl)}&reason=expired`
          : '/login?reason=expired'
      );
      return;
    }

    setEnrollment(null);
    setInitError(res.error);
    setIsInitializingEnroll(false);
  }, [
    initiateMfaEnrollment,
    completeOnboardingVerification,
    clearSensitiveState,
    router,
    safeReturnUrl,
  ]);

  useEffect(() => {
    if (initStartedRef.current) return;
    initStartedRef.current = true;

    // Guard against genuine unmounts via `isMountedRef` and stale overlapping calls via
    // `enrollRequestSeqRef` rather than a per-effect `cancelled` flag. In React StrictMode
    // dev double-mount, a per-effect `cancelled` flag combined with `initStartedRef` silently
    // drops the single POST /auth/mfa/enroll response and leaves setup stuck loading forever.
    const reqId = ++enrollRequestSeqRef.current;
    void initiateMfaEnrollment().then(async (res) => {
      if (!isMountedRef.current || reqId !== enrollRequestSeqRef.current) return;

      if (res.status === 'ready') {
        setEnrollment(res.enrollment);
        setIsInitializingEnroll(false);
        return;
      }

      if (res.status === 'already_enabled') {
        setEnrollment(null);
        const checked = await completeOnboardingVerification();
        if (!isMountedRef.current || reqId !== enrollRequestSeqRef.current) return;
        if (checked.status === 'authenticated') {
          router.replace(safeReturnUrl);
          return;
        }
        if (checked.status === 'restricted') {
          router.replace(buildOnboardingRedirectUrl(checked.restricted, safeReturnUrl));
          return;
        }
        if (checked.status === 'session_expired') {
          router.replace(
            safeReturnUrl && safeReturnUrl !== '/'
              ? `/login?returnUrl=${encodeURIComponent(safeReturnUrl)}&reason=expired`
              : '/login?reason=expired'
          );
          return;
        }
        setInitError(checked.error);
        setIsInitializingEnroll(false);
        return;
      }

      if (res.status === 'session_expired') {
        clearSensitiveState();
        router.replace(
          safeReturnUrl && safeReturnUrl !== '/'
            ? `/login?returnUrl=${encodeURIComponent(safeReturnUrl)}&reason=expired`
            : '/login?reason=expired'
        );
        return;
      }

      setEnrollment(null);
      setInitError(res.error);
      setIsInitializingEnroll(false);
    });
  }, [
    initiateMfaEnrollment,
    completeOnboardingVerification,
    clearSensitiveState,
    router,
    safeReturnUrl,
  ]);

  const handleCopyManualKey = async () => {
    if (!enrollment?.manualEntryKey) return;
    try {
      await navigator.clipboard.writeText(enrollment.manualEntryKey);
      setCopiedManualKey(true);
      window.setTimeout(() => {
        if (isMountedRef.current) setCopiedManualKey(false);
      }, 2500);
    } catch {
      setCopiedManualKey(false);
    }
  };

  const handleCopyRecoveryCodes = async () => {
    if (!recoveryCodes || recoveryCodes.length === 0) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCopiedRecoveryCodes(true);
      window.setTimeout(() => {
        if (isMountedRef.current) setCopiedRecoveryCodes(false);
      }, 2500);
    } catch {
      setCopiedRecoveryCodes(false);
    }
  };

  const handleDownloadRecoveryCodes = () => {
    if (!recoveryCodes || recoveryCodes.length === 0) return;
    const content = formatRecoveryCodesDownloadText(
      recoveryCodes,
      restrictedAccount?.email
    );
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = 'sms-platform-recovery-codes.txt';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isLoading || !enrollment) return;

    setVerifyError(null);
    setVerifyErrorCode(null);
    const check = validateTotpSetupCode(totpCode);
    if (!check.valid) {
      setVerifyError(check.error || 'Enter a valid 6-digit verification code.');
      codeInputRef.current?.focus();
      return;
    }

    submittingRef.current = true;
    // Hold /mfa-enroll mounted before awaiting confirmation so AuthContext switching to
    // AUTHENTICATED/PASSWORD_CHANGE_REQUIRED/ERROR does not redirect away before recovery codes render.
    onRecoveryStateChange?.({
      hasRecoveryCodes: false,
      hasPendingCompletionError: false,
      isConfirmingMfa: true,
    });
    try {
      const res = await confirmMfaEnrollment(check.normalized);
      if (!isMountedRef.current) return;

      if (res.status === 'authenticated') {
        setEnrollment(null);
        setTotpCode('');
        setPermissionsErrorMessage(null);
        if (res.recoveryCodes.length > 0) {
          onRecoveryStateChange?.({
            hasRecoveryCodes: true,
            hasPendingCompletionError: false,
            isConfirmingMfa: false,
          });
          setRecoveryCodes(res.recoveryCodes);
          setNextDestination('authenticated');
        } else {
          onRecoveryStateChange?.({
            hasRecoveryCodes: false,
            hasPendingCompletionError: false,
            isConfirmingMfa: false,
          });
          router.replace(safeReturnUrl);
        }
        return;
      }

      if (res.status === 'restricted') {
        setEnrollment(null);
        setTotpCode('');
        setPermissionsErrorMessage(null);
        if (res.recoveryCodes.length > 0) {
          onRecoveryStateChange?.({
            hasRecoveryCodes: true,
            hasPendingCompletionError: false,
            isConfirmingMfa: false,
          });
          setRecoveryCodes(res.recoveryCodes);
          setNextDestination('password_change_required');
        } else {
          onRecoveryStateChange?.({
            hasRecoveryCodes: false,
            hasPendingCompletionError: false,
            isConfirmingMfa: false,
          });
          router.replace(buildOnboardingRedirectUrl(res.restricted, safeReturnUrl));
        }
        return;
      }

      if (res.status === 'permissions_error') {
        setEnrollment(null);
        setTotpCode('');
        setPermissionsErrorMessage(res.error);
        onRecoveryStateChange?.({
          hasRecoveryCodes: res.recoveryCodes.length > 0,
          hasPendingCompletionError: true,
          isConfirmingMfa: false,
        });
        setRecoveryCodes(res.recoveryCodes.length > 0 ? res.recoveryCodes : null);
        setNextDestination('permissions_error');
        return;
      }

      onRecoveryStateChange?.({
        hasRecoveryCodes: false,
        hasPendingCompletionError: false,
        isConfirmingMfa: false,
      });

      if (res.status === 'still_restricted') {
        setTotpCode('');
        setVerifyError(res.error);
        return;
      }

      if (res.status === 'invalid_code') {
        setTotpCode('');
        setVerifyError(res.error);
        codeInputRef.current?.focus();
        return;
      }

      if (res.status === 'enrollment_expired') {
        setEnrollment(null);
        setTotpCode('');
        setEnrollmentExpired(true);
        setVerifyError(res.error);
        return;
      }

      if (res.status === 'session_expired') {
        clearSensitiveState();
        router.replace(
          safeReturnUrl && safeReturnUrl !== '/'
            ? `/login?returnUrl=${encodeURIComponent(safeReturnUrl)}&reason=expired`
            : '/login?reason=expired'
        );
        return;
      }

      setVerifyErrorCode(res.errorCode ?? null);
      setVerifyError(res.error);
    } finally {
      submittingRef.current = false;
    }
  };

  const handleContinueAfterRecovery = async () => {
    if (nextDestination === 'password_change_required') {
      clearSensitiveState();
      router.replace(
        safeReturnUrl && safeReturnUrl !== '/'
          ? `/change-password?returnUrl=${encodeURIComponent(safeReturnUrl)}`
          : '/change-password'
      );
      return;
    }

    if (nextDestination === 'permissions_error') {
      const checked = await completeOnboardingVerification();
      if (!isMountedRef.current) return;
      if (checked.status === 'authenticated') {
        clearSensitiveState();
        router.replace(safeReturnUrl);
        return;
      }
      if (checked.status === 'restricted') {
        clearSensitiveState();
        router.replace(buildOnboardingRedirectUrl(checked.restricted, safeReturnUrl));
        return;
      }
      if (checked.status === 'session_expired') {
        clearSensitiveState();
        router.replace('/login?reason=expired');
        return;
      }
      setPermissionsErrorMessage(checked.error);
      return;
    }

    clearSensitiveState();
    router.replace(safeReturnUrl);
  };

  const handleLogout = async () => {
    clearSensitiveState();
    const res = await logout();
    router.replace(
      res.backendRevoked
        ? '/login?reason=logout'
        : '/login?reason=logout_unconfirmed'
    );
  };

  const steps = resolveRestrictedOnboardingSteps({
    activeStep: 'mfa',
    mustChangePassword:
      Boolean(restrictedAccount?.mustChangePassword) ||
      nextDestination === 'password_change_required',
    mfaEnrollmentRequired: true,
    passwordChangeCompletedInFlow,
    mfaEnrollmentCompletedInFlow: nextDestination !== null,
  });

  // Post-verification view: show backend-issued one-time recovery codes (when returned)
  // and/or retry button if permission hydration failed.
  if (nextDestination !== null) {
    const hasCodes = Boolean(recoveryCodes && recoveryCodes.length > 0);
    const requiresSaveAck = hasCodes && nextDestination !== 'permissions_error';

    return (
      <div className="space-y-4">
        <OnboardingProgress steps={steps} />

        {nextDestination === 'permissions_error' ? (
          <AlertBanner variant="warning" title="MFA Enabled — Access Verification Pending">
            Multi-factor authentication is now enabled and confirmed by the server, but your
            effective permissions could not be loaded yet. Save your recovery codes below, then
            retry loading console access.
            {permissionsErrorMessage ? (
              <p className="mt-1 font-medium">{permissionsErrorMessage}</p>
            ) : null}
          </AlertBanner>
        ) : nextDestination === 'password_change_required' ? (
          <AlertBanner variant="info" title="MFA Enabled — Password Change Still Required">
            Multi-factor authentication has been confirmed by the server. Save your recovery codes
            below, then continue to update your temporary password before accessing the console.
          </AlertBanner>
        ) : (
          <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/80 dark:border-emerald-900 dark:bg-emerald-950/40 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">Multi-Factor Authentication Enabled</p>
              <p className="opacity-90">
                The server confirmed enrollment and cleared your account restriction. Save your
                recovery codes below before entering the Super Admin Console.
              </p>
            </div>
          </div>
        )}

        {hasCodes && recoveryCodes && (
          <div className="rounded-xl border border-border bg-muted/40 p-4 space-y-3">
            <div className="space-y-1">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                Single-Use Recovery Codes
              </h2>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Store these codes in a secure password manager or offline safe. Each code works
                once if you lose access to your authenticator app. These codes are shown only now
                and are never saved in your browser.
              </p>
            </div>

            <div
              className="grid grid-cols-2 gap-2"
              aria-label="Recovery codes"
            >
              {recoveryCodes.map((code) => (
                <div
                  key={code}
                  className="rounded-lg border border-border bg-background px-3 py-2 text-center font-mono text-xs font-semibold tracking-wider text-foreground select-all"
                >
                  {code}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleCopyRecoveryCodes()}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border bg-card text-foreground text-[11px] font-medium hover:bg-muted cursor-pointer"
              >
                {copiedRecoveryCodes ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy All
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownloadRecoveryCodes}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border bg-card text-foreground text-[11px] font-medium hover:bg-muted cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download .txt
              </button>
            </div>
          </div>
        )}

        {requiresSaveAck && (
          <label className="flex items-start gap-2 text-xs text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={savedConfirmed}
              onChange={(e) => setSavedConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-input text-primary focus:ring-ring"
            />
            <span>
              I have saved these single-use recovery codes in a secure location.
            </span>
          </label>
        )}

        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <button
            type="button"
            disabled={isLoading || (requiresSaveAck && !savedConfirmed)}
            onClick={() => void handleContinueAfterRecovery()}
            className="flex-1 inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            {nextDestination === 'password_change_required'
              ? 'Continue to Password Change'
              : nextDestination === 'permissions_error'
                ? 'Retry Loading Console Access'
                : 'Continue to Super Admin Console'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-border bg-card text-foreground text-xs font-medium hover:bg-muted cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <OnboardingProgress steps={steps} />

      {restrictedAccount?.email && (
        <div className="p-3 rounded-xl bg-muted/60 border border-border text-xs space-y-1">
          <p className="text-muted-foreground">
            Setting up MFA for{' '}
            <strong className="text-foreground">
              {restrictedAccount.displayName || restrictedAccount.email}
            </strong>{' '}
            (<span className="font-mono">{restrictedAccount.email}</span>)
          </p>
          {restrictedAccount.primaryRoleKey && (
            <p className="text-muted-foreground">
              Assigned role:{' '}
              <span className="font-mono">{restrictedAccount.primaryRoleKey}</span>
            </p>
          )}
        </div>
      )}

      {isInitializingEnroll && (
        <div className="rounded-xl border border-border bg-muted/40 p-6 flex flex-col items-center justify-center gap-2.5 text-center">
          <ShieldCheck className="w-6 h-6 text-primary animate-pulse" />
          <p className="text-xs font-medium text-foreground">
            Generating secure TOTP setup credentials...
          </p>
          <p className="text-[11px] text-muted-foreground">
            Contacting the platform authentication server.
          </p>
        </div>
      )}

      {!isInitializingEnroll && initError && (
        <div className="space-y-3">
          <AlertBanner variant="error" title="Could Not Initialize MFA Setup">
            {initError}
          </AlertBanner>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => void startEnrollmentRequest()}
              className="flex-1 inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry MFA Setup
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-border bg-card text-foreground text-xs font-medium hover:bg-muted cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      )}

      {!isInitializingEnroll && !initError && enrollmentExpired && (
        <div className="space-y-3">
          <AlertBanner variant="warning" title="Enrollment Setup Expired">
            {verifyError ||
              'Your MFA setup key expired before confirmation. Generate a new setup key to continue.'}
          </AlertBanner>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => void startEnrollmentRequest()}
              className="flex-1 inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Generate New Setup Key
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-border bg-card text-foreground text-xs font-medium hover:bg-muted cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      )}

      {!isInitializingEnroll && !initError && !enrollmentExpired && enrollment && (
        <div className="space-y-4">
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 dark:border-blue-900 dark:bg-blue-950/30 p-3 text-xs flex items-start gap-2.5">
            <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-foreground">
                Add this account to your authenticator app
              </p>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Open Google Authenticator, Microsoft Authenticator, Authy, or 1Password, then scan
                the QR code below or enter the manual setup key. Multi-factor authentication is not
                active until you confirm with a valid 6-digit code.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-muted/30 p-4 flex flex-col items-center gap-3">
            {isSafeQrCodeDataUrl(enrollment.qrCodeDataUrl) && (
              <div className="rounded-xl bg-white p-2.5 border border-slate-200 shadow-2xs">
                <Image
                  unoptimized
                  src={enrollment.qrCodeDataUrl}
                  alt="Scan this QR code with your TOTP authenticator application"
                  width={184}
                  height={184}
                  className="block rounded-md"
                />
              </div>
            )}

            <div className="w-full space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-muted-foreground">
                  Manual Setup Key (if you cannot scan the QR code)
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyManualKey()}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline cursor-pointer"
                >
                  {copiedManualKey ? (
                    <>
                      <Check className="w-3 h-3" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy key
                    </>
                  )}
                </button>
              </div>
              <div
                aria-label="Manual TOTP setup key"
                className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs text-foreground break-all text-center tracking-wider select-all"
              >
                {enrollment.manualEntryKey}
              </div>
            </div>

            <div className="w-full flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span>
                Setup expires:{' '}
                <span className="font-medium text-foreground">
                  {new Date(enrollment.expiresAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void startEnrollmentRequest()}
                disabled={isLoading}
                className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3" />
                Regenerate key
              </button>
            </div>
          </div>

          {verifyError && (
            <AlertBanner
              variant="error"
              title="Verification Failed"
              action={
                isPlatformCsrfErrorCode(verifyErrorCode) ? (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-current/30 bg-background/80 text-xs font-semibold hover:bg-background cursor-pointer"
                    >
                      Refresh Page
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-current/30 bg-background/80 text-xs font-semibold hover:bg-background cursor-pointer"
                    >
                      Sign In Again
                    </button>
                  </div>
                ) : undefined
              }
            >
              {verifyError}
            </AlertBanner>
          )}

          <form onSubmit={handleVerify} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="mfa-enroll-code"
                className="text-xs font-medium text-foreground block"
              >
                6-Digit Verification Code
              </label>
              <p id="mfa-enroll-code-hint" className="text-[11px] text-muted-foreground">
                Enter the 6-digit code displayed by your authenticator app to confirm enrollment.
              </p>
              <div className="relative flex items-center">
                <KeyRound className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none" />
                <input
                  ref={codeInputRef}
                  id="mfa-enroll-code"
                  name="totpCode"
                  type="text"
                  autoComplete="one-time-code"
                  spellCheck={false}
                  inputMode="numeric"
                  maxLength={6}
                  aria-describedby="mfa-enroll-code-hint"
                  aria-invalid={Boolean(verifyError)}
                  value={totpCode}
                  onChange={(e) => {
                    setTotpCode(e.target.value.replace(/[^\d]/g, '').slice(0, 6));
                    setVerifyError(null);
                  }}
                  placeholder="123456"
                  required
                  className="w-full h-10 pl-9 pr-3 rounded-lg border border-input bg-background text-sm text-foreground font-mono tracking-widest placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <button
                type="submit"
                disabled={isLoading || totpCode.trim().length !== 6}
                className="flex-1 inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                {isLoading ? 'Confirming Enrollment...' : 'Verify & Enable MFA'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                disabled={isLoading}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-border bg-card text-foreground text-xs font-medium hover:bg-muted disabled:opacity-50 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
