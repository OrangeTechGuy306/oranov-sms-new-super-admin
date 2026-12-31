'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  Lock,
  LogOut,
} from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { isPlatformCsrfErrorCode } from '@/lib/api/dataSource';
import { OnboardingProgress } from './OnboardingProgress';
import {
  buildOnboardingRedirectUrl,
  resolveRestrictedOnboardingSteps,
} from '@/lib/auth/onboardingFlow';
import { evaluatePasswordPolicy } from '@/lib/auth/passwordPolicy';
import { getSafePlatformReturnUrl } from '@/lib/auth/urlSecurity';

interface PlatformChangePasswordFormProps {
  returnUrl: string;
}

export function PlatformChangePasswordForm({
  returnUrl,
}: PlatformChangePasswordFormProps) {
  const router = useRouter();
  const {
    restrictedAccount,
    mfaEnrollmentCompletedInFlow,
    changePassword,
    logout,
    isLoading,
  } = usePlatformAuth();

  const safeReturnUrl = getSafePlatformReturnUrl(returnUrl, '/');
  const currentPasswordRef = useRef<HTMLInputElement | null>(null);
  const newPasswordRef = useRef<HTMLInputElement | null>(null);
  const confirmPasswordRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    currentPassword?: string[];
    newPassword?: string[];
    confirmPassword?: string[];
  }>({});

  // Wipe password values from memory when leaving the screen.
  useEffect(() => {
    return () => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    };
  }, []);

  const policy = useMemo(
    () =>
      evaluatePasswordPolicy({
        currentPassword,
        newPassword,
        confirmPassword,
        email: restrictedAccount?.email,
      }),
    [currentPassword, newPassword, confirmPassword, restrictedAccount?.email]
  );

  const steps = resolveRestrictedOnboardingSteps({
    activeStep: 'password',
    mustChangePassword: true,
    mfaEnrollmentRequired: Boolean(restrictedAccount?.mfaEnrollmentRequired),
    mfaEnrollmentCompletedInFlow,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isLoading) {
      return;
    }

    setHasSubmitted(true);
    setErrorMessage(null);
    setErrorCode(null);
    setFieldErrors({});

    if (!policy.valid) {
      setFieldErrors(policy.fieldErrors);
      if (policy.fieldErrors.currentPassword?.length) {
        currentPasswordRef.current?.focus();
      } else if (policy.fieldErrors.newPassword?.length) {
        newPasswordRef.current?.focus();
      } else {
        confirmPasswordRef.current?.focus();
      }
      return;
    }

    submittingRef.current = true;
    try {
      const res = await changePassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });

      if (res.status === 'authenticated') {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        router.replace(safeReturnUrl);
        return;
      }

      if (res.status === 'restricted') {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        router.replace(buildOnboardingRedirectUrl(res.restricted, safeReturnUrl));
        return;
      }

      if (res.status === 'session_expired') {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        const loginTarget =
          safeReturnUrl && safeReturnUrl !== '/'
            ? `/login?returnUrl=${encodeURIComponent(safeReturnUrl)}&reason=expired`
            : '/login?reason=expired';
        router.replace(loginTarget);
        return;
      }

      if (res.status === 'still_restricted') {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setErrorMessage(res.error);
        return;
      }

      if (res.errorCode === 'INVALID_CURRENT_PASSWORD') {
        setCurrentPassword('');
        setFieldErrors({
          currentPassword: ['Your current password is incorrect.'],
        });
        setErrorMessage(res.error);
        currentPasswordRef.current?.focus();
        return;
      }

      if (res.fieldErrors) {
        setFieldErrors({
          currentPassword: res.fieldErrors.currentPassword,
          newPassword: res.fieldErrors.newPassword,
          confirmPassword: res.fieldErrors.confirmPassword,
        });
      }
      setErrorCode(res.errorCode ?? null);
      setErrorMessage(res.error);
    } finally {
      submittingRef.current = false;
    }
  };

  const handleLogout = async () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    const res = await logout();
    router.replace(
      res.backendRevoked
        ? '/login?reason=logout'
        : '/login?reason=logout_unconfirmed'
    );
  };

  return (
    <div className="space-y-4">
      <OnboardingProgress steps={steps} />

      {restrictedAccount?.email && (
        <div className="p-3 rounded-xl bg-muted/60 border border-border text-xs space-y-1">
          <p className="text-muted-foreground">
            Updating password for{' '}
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

      <AlertBanner variant="warning" title="Temporary Password Change Required">
        For your security, operational console pages stay locked until you replace your
        temporary password. Other active sessions on this account will be revoked automatically.
      </AlertBanner>

      {errorMessage && (
        <AlertBanner
          variant="error"
          title="Password Update Failed"
          action={
            isPlatformCsrfErrorCode(errorCode) ? (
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
          {errorMessage}
        </AlertBanner>
      )}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {restrictedAccount?.email && (
          <input
            type="email"
            name="username"
            autoComplete="username"
            value={restrictedAccount.email}
            readOnly
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
          />
        )}

        <div className="space-y-1.5">
          <label
            htmlFor="current-password"
            className="text-xs font-medium text-foreground block"
          >
            Current Temporary Password
          </label>
          <div className="relative flex items-center">
            <Lock className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none" />
            <input
              ref={currentPasswordRef}
              id="current-password"
              name="currentPassword"
              type={showCurrent ? 'text' : 'password'}
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                setErrorMessage(null);
              }}
              aria-invalid={Boolean(fieldErrors.currentPassword?.length)}
              aria-describedby={
                fieldErrors.currentPassword?.length ? 'current-password-error' : undefined
              }
              placeholder="Enter your current temporary password"
              required
              className="w-full h-10 pl-9 pr-10 rounded-lg border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <button
              type="button"
              onClick={() => setShowCurrent((prev) => !prev)}
              aria-pressed={showCurrent}
              aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
              className="absolute right-2.5 p-1 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {fieldErrors.currentPassword?.length ? (
            <p
              id="current-password-error"
              role="alert"
              className="text-[11px] text-rose-600 dark:text-rose-400"
            >
              {fieldErrors.currentPassword[0]}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="new-password"
            className="text-xs font-medium text-foreground block"
          >
            New Password
          </label>
          <div className="relative flex items-center">
            <Lock className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none" />
            <input
              ref={newPasswordRef}
              id="new-password"
              name="newPassword"
              type={showNew ? 'text' : 'password'}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                setErrorMessage(null);
              }}
              aria-invalid={Boolean(fieldErrors.newPassword?.length)}
              aria-describedby="new-password-requirements new-password-error"
              placeholder="Create a strong new password"
              required
              className="w-full h-10 pl-9 pr-10 rounded-lg border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <button
              type="button"
              onClick={() => setShowNew((prev) => !prev)}
              aria-pressed={showNew}
              aria-label={showNew ? 'Hide new password' : 'Show new password'}
              className="absolute right-2.5 p-1 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {fieldErrors.newPassword?.length ? (
            <ul
              id="new-password-error"
              role="alert"
              className="space-y-0.5 text-[11px] text-rose-600 dark:text-rose-400"
            >
              {fieldErrors.newPassword.map((msg) => (
                <li key={msg}>{msg}</li>
              ))}
            </ul>
          ) : (
            <span id="new-password-error" className="sr-only" />
          )}
        </div>

        <div
          id="new-password-requirements"
          className="rounded-xl border border-border bg-muted/40 p-3 space-y-2"
        >
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Password Requirements
          </p>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
            {policy.checks
              .filter((c) => c.id !== 'max_length' && c.id !== 'no_null_byte')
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
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="confirm-password"
            className="text-xs font-medium text-foreground block"
          >
            Confirm New Password
          </label>
          <div className="relative flex items-center">
            <Lock className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none" />
            <input
              ref={confirmPasswordRef}
              id="confirm-password"
              name="confirmPassword"
              type={showConfirm ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                setErrorMessage(null);
              }}
              aria-invalid={Boolean(
                fieldErrors.confirmPassword?.length ||
                  (hasSubmitted && confirmPassword !== newPassword)
              )}
              aria-describedby={
                fieldErrors.confirmPassword?.length ? 'confirm-password-error' : undefined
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
              {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {fieldErrors.confirmPassword?.length ? (
            <p
              id="confirm-password-error"
              role="alert"
              className="text-[11px] text-rose-600 dark:text-rose-400"
            >
              {fieldErrors.confirmPassword[0]}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <button
            type="submit"
            disabled={isLoading}
            className="flex-1 inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            {isLoading ? 'Updating Password...' : 'Update Password & Continue'}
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
  );
}
