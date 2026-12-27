'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { evaluatePasswordPolicy } from '@/lib/auth/passwordPolicy';

type TokenStatus =
  | 'verifying'
  | 'valid'
  | 'missing'
  | 'invalid'
  | 'expired'
  | 'already_used'
  | 'account_restricted'
  | 'rate_limited'
  | 'error'
  | 'reset';

const VISIBLE_RESET_POLICY_IDS = new Set([
  'min_length',
  'uppercase',
  'lowercase',
  'digit',
  'special',
  'not_common',
]);

export function PlatformResetPasswordForm() {
  const searchParams = useSearchParams();
  const { verifyPasswordResetToken, resetPassword } = usePlatformAuth();

  // Capture query-string token once into ephemeral in-memory state (never persisted in storage).
  const [activeToken, setActiveToken] = useState(() =>
    (searchParams.get('token') ?? '').trim()
  );
  const [manualToken, setManualToken] = useState('');
  const [showManualToken, setShowManualToken] = useState(false);
  const [manualTokenError, setManualTokenError] = useState<string | null>(null);

  const [tokenStatus, setTokenStatus] = useState<TokenStatus>(() =>
    (searchParams.get('token') ?? '').trim() ? 'verifying' : 'missing'
  );
  const [statusError, setStatusError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useState(0);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    newPassword?: string[];
    confirmPassword?: string[];
  }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const newPasswordRef = useRef<HTMLInputElement | null>(null);
  const confirmPasswordRef = useRef<HTMLInputElement | null>(null);
  const manualTokenRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);
  const verifyingRef = useRef(false);
  const lastAutoVerifiedTokenRef = useRef<string | null>(null);
  const urlScrubbedRef = useRef(false);

  // Scrub query parameters (?token=, ?email=) from the browser address bar immediately
  // so tokens do not linger in browser history or Referer headers.
  useEffect(() => {
    if (urlScrubbedRef.current || typeof window === 'undefined') {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (params.has('token') || params.has('email')) {
      urlScrubbedRef.current = true;
      window.history.replaceState(null, '', '/reset-password');
    }
  }, []);

  useEffect(() => {
    if (retryRemainingSeconds <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setRetryRemainingSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryRemainingSeconds]);

  const runTokenVerification = useCallback(
    async (candidateToken: string) => {
      const trimmed = candidateToken.trim();
      if (!trimmed) {
        setTokenStatus('missing');
        setStatusError(null);
        return;
      }
      if (verifyingRef.current) {
        return;
      }
      verifyingRef.current = true;
      setTokenStatus('verifying');
      setStatusError(null);
      try {
        const res = await verifyPasswordResetToken(trimmed);
        if (res.valid) {
          setActiveToken(trimmed);
          setManualToken('');
          setTokenStatus('valid');
          return;
        }

        if (res.reason === 'rate_limited') {
          setActiveToken(trimmed);
          setStatusError(res.error ?? 'Too many requests. Please wait before trying again.');
          if (typeof res.retryAfterSeconds === 'number' && res.retryAfterSeconds > 0) {
            setRetryRemainingSeconds(Math.min(res.retryAfterSeconds, 3600));
          }
          setTokenStatus('rate_limited');
          return;
        }

        if (res.reason === 'error') {
          setActiveToken(trimmed);
          setStatusError(res.error ?? 'Unable to verify your reset link. Please try again.');
          setTokenStatus('error');
          return;
        }

        // Terminal token states: clear token from ephemeral memory.
        setActiveToken('');
        setNewPassword('');
        setConfirmPassword('');
        setTokenStatus(res.reason ?? 'invalid');
      } finally {
        verifyingRef.current = false;
      }
    },
    [verifyPasswordResetToken]
  );

  // Verify URL-supplied token exactly once (guards React StrictMode double-mount).
  useEffect(() => {
    if (!activeToken || tokenStatus !== 'verifying') {
      return;
    }
    if (lastAutoVerifiedTokenRef.current === activeToken) {
      return;
    }
    lastAutoVerifiedTokenRef.current = activeToken;
    void runTokenVerification(activeToken);
  }, [activeToken, tokenStatus, runTokenVerification]);

  const policy = useMemo(
    () =>
      evaluatePasswordPolicy({
        newPassword,
        confirmPassword,
        requireCurrentPassword: false,
      }),
    [newPassword, confirmPassword]
  );

  const handleManualTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualTokenError(null);
    const trimmed = manualToken.trim();
    if (!trimmed) {
      setManualTokenError('Enter the reset token from your recovery email.');
      manualTokenRef.current?.focus();
      return;
    }
    if (trimmed.length < 16 || trimmed.length > 512) {
      setManualTokenError('Reset token format is invalid.');
      manualTokenRef.current?.focus();
      return;
    }
    lastAutoVerifiedTokenRef.current = null;
    await runTokenVerification(trimmed);
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting || retryRemainingSeconds > 0) {
      return;
    }

    setHasSubmitted(true);
    setSubmitError(null);
    setFieldErrors({});

    if (!policy.valid) {
      setFieldErrors({
        newPassword: policy.fieldErrors.newPassword,
        confirmPassword: policy.fieldErrors.confirmPassword,
      });
      if (policy.fieldErrors.newPassword?.length) {
        newPasswordRef.current?.focus();
      } else {
        confirmPasswordRef.current?.focus();
      }
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const res = await resetPassword({
        token: activeToken,
        newPassword,
        confirmPassword,
      });

      if (res.status === 'reset') {
        setActiveToken('');
        setManualToken('');
        setNewPassword('');
        setConfirmPassword('');
        setSuccessMessage(res.message);
        setTokenStatus('reset');
        return;
      }

      if (
        res.status === 'invalid_token' ||
        res.status === 'expired_token' ||
        res.status === 'already_used_token' ||
        res.status === 'account_restricted'
      ) {
        setActiveToken('');
        setManualToken('');
        setNewPassword('');
        setConfirmPassword('');
        setStatusError(res.error);
        setTokenStatus(
          res.status === 'expired_token'
            ? 'expired'
            : res.status === 'already_used_token'
              ? 'already_used'
              : res.status === 'account_restricted'
                ? 'account_restricted'
                : 'invalid'
        );
        return;
      }

      if (res.status === 'rate_limited') {
        setSubmitError(res.error);
        if (typeof res.retryAfterSeconds === 'number' && res.retryAfterSeconds > 0) {
          setRetryRemainingSeconds(Math.min(res.retryAfterSeconds, 3600));
        }
        return;
      }

      if (res.fieldErrors) {
        setFieldErrors({
          newPassword: res.fieldErrors.newPassword,
          confirmPassword: res.fieldErrors.confirmPassword,
        });
      }
      setSubmitError(res.error);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (tokenStatus === 'verifying') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="py-6 text-center space-y-2 text-xs text-muted-foreground"
      >
        <RefreshCw className="w-5 h-5 mx-auto animate-spin text-primary" aria-hidden="true" />
        <p>Verifying password reset link...</p>
      </div>
    );
  }

  if (tokenStatus === 'reset') {
    return (
      <div className="space-y-4">
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-3 p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs"
        >
          <CheckCircle2
            className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="font-semibold text-foreground">Password Reset Complete</p>
            <p className="text-muted-foreground leading-relaxed">
              {successMessage ||
                'Your password has been reset successfully. Please sign in with your new password.'}
            </p>
            <p className="text-muted-foreground leading-relaxed">
              All previous active sessions have been revoked. Any required MFA verification or
              account-security setup will be enforced when you sign in.
            </p>
          </div>
        </div>
        <Link
          href="/login?reason=password_reset"
          className="inline-flex items-center justify-center gap-2 w-full h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95"
        >
          Proceed to Console Sign In
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </Link>
      </div>
    );
  }

  if (tokenStatus === 'rate_limited' || tokenStatus === 'error') {
    return (
      <div className="space-y-4">
        <AlertBanner
          variant={tokenStatus === 'rate_limited' ? 'warning' : 'error'}
          title={
            tokenStatus === 'rate_limited'
              ? 'Too Many Requests'
              : 'Verification Unavailable'
          }
        >
          {retryRemainingSeconds > 0
            ? `Too many verification requests. Please wait ${retryRemainingSeconds} seconds before retrying.`
            : statusError || 'Unable to verify your password reset link right now.'}
        </AlertBanner>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={retryRemainingSeconds > 0}
            onClick={() => void runTokenVerification(activeToken)}
            className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            {retryRemainingSeconds > 0
              ? `Retry in ${retryRemainingSeconds}s`
              : 'Retry Verification'}
          </button>
          <Link
            href="/forgot-password"
            className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-border bg-card text-xs font-medium text-foreground hover:bg-muted"
          >
            Request New Reset Link
          </Link>
          <Link
            href="/login"
            className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to Sign In
          </Link>
        </div>
      </div>
    );
  }

  if (tokenStatus !== 'valid') {
    const alertTitle =
      tokenStatus === 'expired'
        ? 'Reset Link Expired'
        : tokenStatus === 'already_used'
          ? 'Reset Link Already Used'
          : tokenStatus === 'account_restricted'
            ? 'Reset Unavailable'
            : tokenStatus === 'missing'
              ? 'Reset Token Required'
              : 'Invalid Reset Link';

    const alertMessage =
      tokenStatus === 'expired'
        ? 'This password reset link has expired. Request a fresh link to reset your password.'
        : tokenStatus === 'already_used'
          ? 'This password reset link has already been used. For your security, each link works only once.'
          : tokenStatus === 'account_restricted'
            ? statusError ||
              'Password reset cannot be completed for this account. Contact a platform administrator.'
            : tokenStatus === 'missing'
              ? 'Open the password reset link sent to your email address, or enter your recovery token below.'
              : 'This password reset link is invalid, revoked, or malformed. Request a new link from Forgot Password.';

    return (
      <div className="space-y-4">
        <AlertBanner
          variant={tokenStatus === 'missing' ? 'info' : 'error'}
          title={alertTitle}
        >
          {alertMessage}
        </AlertBanner>

        {tokenStatus === 'missing' && (
          <form
            onSubmit={(e) => void handleManualTokenSubmit(e)}
            className="space-y-3 pt-1"
            noValidate
          >
            <div className="space-y-1.5">
              <label
                htmlFor="platform-reset-token"
                className="text-xs font-medium text-foreground block"
              >
                Recovery Token
              </label>
              <div className="relative flex items-center">
                <KeyRound
                  className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  ref={manualTokenRef}
                  id="platform-reset-token"
                  name="resetToken"
                  type={showManualToken ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="none"
                  value={manualToken}
                  onChange={(e) => {
                    setManualToken(e.target.value);
                    if (manualTokenError) setManualTokenError(null);
                  }}
                  aria-invalid={Boolean(manualTokenError)}
                  aria-describedby={manualTokenError ? 'platform-reset-token-error' : undefined}
                  placeholder="Paste the token from your reset email"
                  required
                  className="w-full h-10 pl-9 pr-10 rounded-lg border border-input bg-background text-sm font-mono text-foreground placeholder:font-sans placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <button
                  type="button"
                  onClick={() => setShowManualToken((prev) => !prev)}
                  aria-pressed={showManualToken}
                  aria-label={showManualToken ? 'Hide recovery token' : 'Show recovery token'}
                  className="absolute right-2.5 p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {showManualToken ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {manualTokenError && (
                <p
                  id="platform-reset-token-error"
                  role="alert"
                  className="text-[11px] text-rose-600 dark:text-rose-400"
                >
                  {manualTokenError}
                </p>
              )}
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 cursor-pointer"
            >
              Verify Reset Token
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </form>
        )}

        <div className="flex flex-col gap-2">
          <Link
            href="/forgot-password"
            className={
              tokenStatus === 'missing'
                ? 'inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg border border-border bg-card text-xs font-medium text-foreground hover:bg-muted'
                : 'inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95'
            }
          >
            Request New Reset Link
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
          <Link
            href="/login"
            className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-border bg-card text-xs font-medium text-foreground hover:bg-muted"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to Sign In
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void handleResetSubmit(e)} className="space-y-4" noValidate>
      {submitError && (
        <AlertBanner
          variant={retryRemainingSeconds > 0 ? 'warning' : 'error'}
          title={retryRemainingSeconds > 0 ? 'Too Many Requests' : 'Password Reset Failed'}
        >
          {retryRemainingSeconds > 0
            ? `Too many password reset attempts. Please wait ${retryRemainingSeconds} seconds before trying again.`
            : submitError}
        </AlertBanner>
      )}

      <div className="space-y-1.5">
        <label
          htmlFor="platform-new-password"
          className="text-xs font-medium text-foreground block"
        >
          New Password
        </label>
        <div className="relative flex items-center">
          <Lock
            className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={newPasswordRef}
            id="platform-new-password"
            name="newPassword"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            autoFocus
            value={newPassword}
            onChange={(e) => {
              setNewPassword(e.target.value);
              if (submitError && retryRemainingSeconds === 0) setSubmitError(null);
            }}
            aria-invalid={Boolean(fieldErrors.newPassword?.length)}
            aria-describedby="platform-reset-requirements platform-new-password-error"
            placeholder="Create a strong new password"
            required
            className="w-full h-10 pl-9 pr-10 rounded-lg border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-pressed={showPassword}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className="absolute right-2.5 p-1 text-muted-foreground hover:text-foreground cursor-pointer"
          >
            {showPassword ? (
              <EyeOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Eye className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
        {fieldErrors.newPassword?.length ? (
          <ul
            id="platform-new-password-error"
            role="alert"
            className="space-y-0.5 text-[11px] text-rose-600 dark:text-rose-400"
          >
            {fieldErrors.newPassword.map((msg) => (
              <li key={msg}>{msg}</li>
            ))}
          </ul>
        ) : (
          <span id="platform-new-password-error" className="sr-only" />
        )}
      </div>

      <div
        id="platform-reset-requirements"
        className="rounded-xl border border-border bg-muted/40 p-3 space-y-2"
      >
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Password Requirements
        </p>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
          {policy.checks
            .filter((c) => VISIBLE_RESET_POLICY_IDS.has(c.id))
            .map((check) => (
              <li
                key={check.id}
                className={
                  check.passed
                    ? 'flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400'
                    : 'flex items-center gap-1.5 text-muted-foreground'
                }
              >
                {check.passed ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Circle className="w-3.5 h-3.5 shrink-0 opacity-60" aria-hidden="true" />
                )}
                <span>{check.label}</span>
              </li>
            ))}
        </ul>
        <p className="text-[10px] text-muted-foreground">
          The server also verifies that your password does not contain your email address or
          username.
        </p>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="platform-confirm-password"
          className="text-xs font-medium text-foreground block"
        >
          Confirm New Password
        </label>
        <div className="relative flex items-center">
          <Lock
            className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={confirmPasswordRef}
            id="platform-confirm-password"
            name="confirmPassword"
            type={showConfirm ? 'text' : 'password'}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (submitError && retryRemainingSeconds === 0) setSubmitError(null);
            }}
            aria-invalid={Boolean(
              fieldErrors.confirmPassword?.length ||
                (hasSubmitted && confirmPassword !== newPassword)
            )}
            aria-describedby={
              fieldErrors.confirmPassword?.length
                ? 'platform-confirm-password-error'
                : undefined
            }
            placeholder="Re-enter your new password"
            required
            className="w-full h-10 pl-9 pr-10 rounded-lg border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <button
            type="button"
            onClick={() => setShowConfirm((prev) => !prev)}
            aria-pressed={showConfirm}
            aria-label={showConfirm ? 'Hide confirmed password' : 'Show confirmed password'}
            className="absolute right-2.5 p-1 text-muted-foreground hover:text-foreground cursor-pointer"
          >
            {showConfirm ? (
              <EyeOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Eye className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
        {fieldErrors.confirmPassword?.length ? (
          <p
            id="platform-confirm-password-error"
            role="alert"
            className="text-[11px] text-rose-600 dark:text-rose-400"
          >
            {fieldErrors.confirmPassword[0]}
          </p>
        ) : null}
      </div>

      <button
        type="submit"
        disabled={isSubmitting || retryRemainingSeconds > 0}
        className="w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 disabled:opacity-50 cursor-pointer"
      >
        {isSubmitting
          ? 'Updating Password...'
          : retryRemainingSeconds > 0
            ? `Try Again in ${retryRemainingSeconds}s`
            : 'Reset Password'}
        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to Sign In
        </Link>
        <Link
          href="/forgot-password"
          className="text-primary hover:underline font-medium"
        >
          Request new link
        </Link>
      </div>
    </form>
  );
}
