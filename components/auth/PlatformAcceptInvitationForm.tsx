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
  Shield,
  ShieldCheck,
  User,
} from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { evaluatePasswordPolicy } from '@/lib/auth/passwordPolicy';
import type { PlatformInvitationDetails } from '@/lib/types/auth';

type InvitationStatus =
  | 'verifying'
  | 'valid'
  | 'missing'
  | 'invalid'
  | 'revoked'
  | 'expired'
  | 'already_used'
  | 'restricted'
  | 'email_mismatch'
  | 'rate_limited'
  | 'error'
  | 'accepted';

interface AcceptedInvitationSummary {
  message: string;
  email: string;
  roleLabel: string;
  mfaEnrollmentRequired: boolean;
}

const VISIBLE_INVITE_POLICY_IDS = new Set([
  'min_length',
  'uppercase',
  'lowercase',
  'digit',
  'special',
  'not_common',
  'not_identity',
]);

function generateIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `plat-inv-accept-${globalThis.crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `plat-inv-accept-${hex}`;
}

function formatExpiryLabel(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    return 'Unknown';
  }
  return new Date(parsed).toLocaleString();
}

export function PlatformAcceptInvitationForm() {
  const searchParams = useSearchParams();
  const { verifyInvitation, acceptInvitation } = usePlatformAuth();

  const initialQueryToken =
    (searchParams.get('token') ?? searchParams.get('invite') ?? '').trim();

  // Capture query-string token once into ephemeral in-memory state (never persisted in storage).
  const [activeToken, setActiveToken] = useState(() => initialQueryToken);
  const [manualToken, setManualToken] = useState('');
  const [showManualToken, setShowManualToken] = useState(false);
  const [manualTokenError, setManualTokenError] = useState<string | null>(null);

  const [status, setStatus] = useState<InvitationStatus>(() =>
    initialQueryToken ? 'verifying' : 'missing'
  );
  const [invitation, setInvitation] = useState<PlatformInvitationDetails | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [acceptedSummary, setAcceptedSummary] =
    useState<AcceptedInvitationSummary | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useState(0);

  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    name?: string[];
    password?: string[];
    confirmPassword?: string[];
  }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const nameRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const confirmPasswordRef = useRef<HTMLInputElement | null>(null);
  const manualTokenRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);
  const verifyingRef = useRef(false);
  const lastAutoVerifiedTokenRef = useRef<string | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  const urlScrubbedRef = useRef(false);

  // Scrub invitation parameters (?token=, ?invite=, ?email=) from the browser address bar
  // immediately so secrets do not linger in browser history or Referer headers.
  useEffect(() => {
    if (urlScrubbedRef.current || typeof window === 'undefined') {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (params.has('token') || params.has('invite') || params.has('email')) {
      urlScrubbedRef.current = true;
      window.history.replaceState(null, '', '/accept-invitation');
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

  const clearSensitiveState = useCallback(() => {
    setActiveToken('');
    setManualToken('');
    setPassword('');
    setConfirmPassword('');
    idempotencyKeyRef.current = null;
  }, []);

  const runVerification = useCallback(
    async (candidateToken: string) => {
      const trimmed = candidateToken.trim();
      if (!trimmed) {
        clearSensitiveState();
        setInvitation(null);
        setStatus('missing');
        setStatusError(null);
        return;
      }
      if (verifyingRef.current) {
        return;
      }
      verifyingRef.current = true;
      setStatus('verifying');
      setStatusError(null);
      try {
        const res = await verifyInvitation(trimmed);
        if (res.valid && res.invitation) {
          setActiveToken(trimmed);
          setManualToken('');
          setInvitation(res.invitation);
          setName(res.invitation.name);
          idempotencyKeyRef.current = null;
          setStatus('valid');
          return;
        }

        if (res.reason === 'rate_limited') {
          setActiveToken(trimmed);
          setInvitation(null);
          setStatusError(
            res.error ?? 'Too many verification requests. Please wait before trying again.'
          );
          if (typeof res.retryAfterSeconds === 'number' && res.retryAfterSeconds > 0) {
            setRetryRemainingSeconds(Math.min(res.retryAfterSeconds, 3600));
          }
          setStatus('rate_limited');
          return;
        }

        if (res.reason === 'error') {
          setActiveToken(trimmed);
          setInvitation(null);
          setStatusError(
            res.error ?? 'Unable to verify your platform invitation right now.'
          );
          setStatus('error');
          return;
        }

        // Terminal states: clear token and any transient form state from memory.
        clearSensitiveState();
        setInvitation(null);
        setStatus(res.reason ?? 'invalid');
      } finally {
        verifyingRef.current = false;
      }
    },
    [verifyInvitation, clearSensitiveState]
  );

  // Verify URL-supplied token exactly once (guards React StrictMode double-mount).
  useEffect(() => {
    if (!activeToken || status !== 'verifying') {
      return;
    }
    if (lastAutoVerifiedTokenRef.current === activeToken) {
      return;
    }
    lastAutoVerifiedTokenRef.current = activeToken;
    void runVerification(activeToken);
  }, [activeToken, status, runVerification]);

  const policy = useMemo(
    () =>
      evaluatePasswordPolicy({
        newPassword: password,
        confirmPassword,
        email: invitation?.email,
        requireCurrentPassword: false,
      }),
    [password, confirmPassword, invitation?.email]
  );

  const handleManualTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualTokenError(null);
    const trimmed = manualToken.trim();
    if (!trimmed) {
      setManualTokenError('Enter the invitation token from your onboarding email.');
      manualTokenRef.current?.focus();
      return;
    }
    if (trimmed.length < 16 || trimmed.length > 512) {
      setManualTokenError('Invitation token format is invalid.');
      manualTokenRef.current?.focus();
      return;
    }
    lastAutoVerifiedTokenRef.current = null;
    await runVerification(trimmed);
  };

  const handleAcceptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting || retryRemainingSeconds > 0) {
      return;
    }

    setHasSubmitted(true);
    setSubmitError(null);
    setFieldErrors({});

    const trimmedName = name.trim();
    const nextFieldErrors: typeof fieldErrors = {};

    if (!trimmedName) {
      nextFieldErrors.name = ['Full administrator name is required.'];
    } else if (trimmedName.length > 160) {
      nextFieldErrors.name = ['Full name must not exceed 160 characters.'];
    }

    if (!policy.valid) {
      if (policy.fieldErrors.newPassword?.length) {
        nextFieldErrors.password = policy.fieldErrors.newPassword;
      }
      if (policy.fieldErrors.confirmPassword?.length) {
        nextFieldErrors.confirmPassword = policy.fieldErrors.confirmPassword;
      }
    }

    if (
      nextFieldErrors.name?.length ||
      nextFieldErrors.password?.length ||
      nextFieldErrors.confirmPassword?.length
    ) {
      setFieldErrors(nextFieldErrors);
      if (nextFieldErrors.name?.length) {
        nameRef.current?.focus();
      } else if (nextFieldErrors.password?.length) {
        passwordRef.current?.focus();
      } else {
        confirmPasswordRef.current?.focus();
      }
      return;
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = generateIdempotencyKey();
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const res = await acceptInvitation({
        token: activeToken,
        name: trimmedName,
        password,
        confirmPassword,
        idempotencyKey: idempotencyKeyRef.current,
      });

      if (res.status === 'accepted') {
        clearSensitiveState();
        setInvitation(null);
        setAcceptedSummary({
          message: res.message,
          email: res.email,
          roleLabel: res.roleLabel,
          mfaEnrollmentRequired: res.mfaEnrollmentRequired,
        });
        setStatus('accepted');
        return;
      }

      if (
        res.status === 'invalid_token' ||
        res.status === 'revoked_token' ||
        res.status === 'expired_token' ||
        res.status === 'already_used_token' ||
        res.status === 'account_restricted' ||
        res.status === 'email_mismatch'
      ) {
        clearSensitiveState();
        setInvitation(null);
        setStatusError(res.error);
        setStatus(
          res.status === 'revoked_token'
            ? 'revoked'
            : res.status === 'expired_token'
              ? 'expired'
              : res.status === 'already_used_token'
                ? 'already_used'
                : res.status === 'account_restricted'
                  ? 'restricted'
                  : res.status === 'email_mismatch'
                    ? 'email_mismatch'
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
          name: res.fieldErrors.name,
          password: res.fieldErrors.password ?? res.fieldErrors.newPassword,
          confirmPassword: res.fieldErrors.confirmPassword,
        });
      }
      setSubmitError(res.error);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (status === 'verifying') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="py-6 text-center space-y-2 text-xs text-muted-foreground"
      >
        <RefreshCw className="w-5 h-5 mx-auto animate-spin text-primary" aria-hidden="true" />
        <p>Verifying platform administrator invitation...</p>
      </div>
    );
  }

  if (status === 'accepted' && acceptedSummary) {
    const loginHref = acceptedSummary.mfaEnrollmentRequired
      ? '/login?reason=invitation_mfa_required'
      : '/login?reason=invitation_accepted';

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
          <div className="space-y-1.5">
            <p className="font-semibold text-foreground">Account Activated</p>
            <p className="text-muted-foreground leading-relaxed">
              {acceptedSummary.message}
            </p>
            <p className="text-muted-foreground leading-relaxed">
              <span className="font-mono text-foreground">{acceptedSummary.email}</span> is
              now active with assigned role{' '}
              <strong className="text-foreground">{acceptedSummary.roleLabel}</strong>.
            </p>
          </div>
        </div>

        {acceptedSummary.mfaEnrollmentRequired && (
          <AlertBanner variant="info" title="Multi-Factor Authentication Required">
            After signing in with your new password, you will be guided through mandatory
            authenticator-app (TOTP) enrollment before accessing the Super Admin Console.
          </AlertBanner>
        )}

        <Link
          href={loginHref}
          className="inline-flex items-center justify-center gap-2 w-full h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95"
        >
          Proceed to Console Sign In
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </Link>
      </div>
    );
  }

  if (status === 'rate_limited' || status === 'error') {
    return (
      <div className="space-y-4">
        <AlertBanner
          variant={status === 'rate_limited' ? 'warning' : 'error'}
          title={
            status === 'rate_limited' ? 'Too Many Requests' : 'Verification Unavailable'
          }
        >
          {retryRemainingSeconds > 0
            ? `Too many verification requests. Please wait ${retryRemainingSeconds} seconds before retrying.`
            : statusError || 'Unable to verify your invitation link right now.'}
        </AlertBanner>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={retryRemainingSeconds > 0}
            onClick={() => void runVerification(activeToken)}
            className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            {retryRemainingSeconds > 0
              ? `Retry in ${retryRemainingSeconds}s`
              : 'Retry Verification'}
          </button>
          <Link
            href="/login"
            className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-border bg-card text-xs font-medium text-foreground hover:bg-muted"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Return to Console Sign In
          </Link>
        </div>
      </div>
    );
  }

  if (status !== 'valid' || !invitation) {
    const alertTitle =
      status === 'expired'
        ? 'Invitation Link Expired'
        : status === 'revoked'
          ? 'Invitation Revoked'
          : status === 'already_used'
            ? 'Invitation Already Accepted'
            : status === 'restricted'
              ? 'Invitation Unavailable'
              : status === 'email_mismatch'
                ? 'Invitation Verification Mismatch'
                : status === 'missing'
                  ? 'Invitation Token Required'
                  : 'Invalid Invitation Link';

    const alertMessage =
      status === 'expired'
        ? 'This platform administrator invitation has expired. Ask a Super Administrator to resend a fresh invitation.'
        : status === 'revoked'
          ? 'This platform administrator invitation has been revoked by an administrator. Contact your Super Administrator if you still need access.'
          : status === 'already_used'
            ? 'This platform administrator invitation has already been accepted. Sign in with your account credentials to continue.'
            : status === 'restricted'
              ? statusError ||
                'This invitation cannot be completed because the associated account or role is currently restricted. Contact a platform administrator.'
              : status === 'email_mismatch'
                ? statusError ||
                  'The supplied email address does not match the invited recipient for this link.'
                : status === 'missing'
                  ? 'Open the invitation link sent to your email address, or paste your invitation token below.'
                  : 'This platform administrator invitation link is invalid, malformed, or unrecognized. Contact your Super Administrator for a valid link.';

    return (
      <div className="space-y-4">
        <AlertBanner
          variant={status === 'missing' ? 'info' : 'error'}
          title={alertTitle}
        >
          {alertMessage}
        </AlertBanner>

        {status === 'missing' && (
          <form
            onSubmit={(e) => void handleManualTokenSubmit(e)}
            className="space-y-3 pt-1"
            noValidate
          >
            <div className="space-y-1.5">
              <label
                htmlFor="platform-invite-token"
                className="text-xs font-medium text-foreground block"
              >
                Invitation Token
              </label>
              <div className="relative flex items-center">
                <KeyRound
                  className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  ref={manualTokenRef}
                  id="platform-invite-token"
                  name="invitationToken"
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
                  aria-describedby={
                    manualTokenError ? 'platform-invite-token-error' : undefined
                  }
                  placeholder="Paste the token from your invitation email"
                  required
                  className="w-full h-10 pl-9 pr-10 rounded-lg border border-input bg-background text-sm font-mono text-foreground placeholder:font-sans placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <button
                  type="button"
                  onClick={() => setShowManualToken((prev) => !prev)}
                  aria-pressed={showManualToken}
                  aria-label={
                    showManualToken ? 'Hide invitation token' : 'Show invitation token'
                  }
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
                  id="platform-invite-token-error"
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
              Verify Invitation Token
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </form>
        )}

        <Link
          href="/login"
          className={
            status === 'already_used'
              ? 'inline-flex items-center justify-center gap-2 w-full h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95'
              : 'inline-flex items-center justify-center gap-1.5 w-full h-10 px-4 rounded-lg border border-border bg-card text-xs font-medium text-foreground hover:bg-muted'
          }
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Return to Console Sign In
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="p-3 rounded-xl bg-muted/60 border border-border text-xs space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Invited Email</span>
          <span className="font-mono font-medium text-foreground truncate">
            {invitation.email}
          </span>
        </div>
        {invitation.department && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Department</span>
            <span className="text-foreground truncate">{invitation.department}</span>
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Assigned Platform Role</span>
          <Badge variant="info" size="sm">
            <Shield className="w-3 h-3 mr-1" aria-hidden="true" />
            {invitation.roleLabel}
          </Badge>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Invitation Expires</span>
          <span className="text-foreground">{formatExpiryLabel(invitation.expiresAt)}</span>
        </div>
      </div>

      {invitation.requireMfa && (
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 text-[11px] text-sky-900 dark:text-sky-200">
          <ShieldCheck
            className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <p className="leading-relaxed">
            Multi-factor authentication (TOTP) is required for this account. You will set up
            your authenticator app immediately after signing in.
          </p>
        </div>
      )}

      {submitError && (
        <AlertBanner
          variant={retryRemainingSeconds > 0 ? 'warning' : 'error'}
          title={retryRemainingSeconds > 0 ? 'Too Many Requests' : 'Activation Failed'}
        >
          {retryRemainingSeconds > 0
            ? `Too many activation attempts. Please wait ${retryRemainingSeconds} seconds before trying again.`
            : submitError}
        </AlertBanner>
      )}

      <form onSubmit={(e) => void handleAcceptSubmit(e)} className="space-y-3.5" noValidate>
        <div className="space-y-1.5">
          <label
            htmlFor="platform-invite-name"
            className="text-xs font-medium text-foreground block"
          >
            Full Name
          </label>
          <div className="relative flex items-center">
            <User
              className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={nameRef}
              id="platform-invite-name"
              name="name"
              type="text"
              autoComplete="name"
              maxLength={160}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (fieldErrors.name) {
                  setFieldErrors((prev) => ({ ...prev, name: undefined }));
                }
              }}
              aria-invalid={Boolean(fieldErrors.name?.length)}
              aria-describedby={
                fieldErrors.name?.length ? 'platform-invite-name-error' : undefined
              }
              required
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-input bg-background text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          {fieldErrors.name?.length ? (
            <p
              id="platform-invite-name-error"
              role="alert"
              className="text-[11px] text-rose-600 dark:text-rose-400"
            >
              {fieldErrors.name[0]}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="platform-invite-password"
            className="text-xs font-medium text-foreground block"
          >
            Create Console Password
          </label>
          <div className="relative flex items-center">
            <Lock
              className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={passwordRef}
              id="platform-invite-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (submitError && retryRemainingSeconds === 0) setSubmitError(null);
              }}
              aria-invalid={Boolean(fieldErrors.password?.length)}
              aria-describedby="platform-invite-requirements platform-invite-password-error"
              placeholder="Create a strong password"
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
          {fieldErrors.password?.length ? (
            <ul
              id="platform-invite-password-error"
              role="alert"
              className="space-y-0.5 text-[11px] text-rose-600 dark:text-rose-400"
            >
              {fieldErrors.password.map((msg) => (
                <li key={msg}>{msg}</li>
              ))}
            </ul>
          ) : (
            <span id="platform-invite-password-error" className="sr-only" />
          )}
        </div>

        <div
          id="platform-invite-requirements"
          className="rounded-xl border border-border bg-muted/40 p-3 space-y-2"
        >
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Password Requirements
          </p>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
            {policy.checks
              .filter((c) => VISIBLE_INVITE_POLICY_IDS.has(c.id))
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
            Your password is validated authoritatively by the server when activating your
            account.
          </p>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="platform-invite-confirm"
            className="text-xs font-medium text-foreground block"
          >
            Confirm Console Password
          </label>
          <div className="relative flex items-center">
            <Lock
              className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={confirmPasswordRef}
              id="platform-invite-confirm"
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
                  (hasSubmitted && confirmPassword !== password)
              )}
              aria-describedby={
                fieldErrors.confirmPassword?.length
                  ? 'platform-invite-confirm-error'
                  : undefined
              }
              placeholder="Re-enter your password"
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
              id="platform-invite-confirm-error"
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
            ? 'Activating Account...'
            : retryRemainingSeconds > 0
              ? `Try Again in ${retryRemainingSeconds}s`
              : 'Accept Platform Invitation'}
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>

        <div className="flex items-center justify-center pt-1 text-xs">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Return to Console Sign In
          </Link>
        </div>
      </form>
    </div>
  );
}
