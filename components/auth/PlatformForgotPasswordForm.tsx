'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, CheckCircle2, Mail } from 'lucide-react';
import { z } from 'zod';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { AlertBanner } from '@/components/ui/AlertBanner';

const emailSchema = z
  .email('Enter a valid platform administrator email address.')
  .max(255, 'Email address must not exceed 255 characters.');

export function PlatformForgotPasswordForm() {
  const { requestPasswordReset } = usePlatformAuth();

  const emailRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);

  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);

  useEffect(() => {
    if (retryRemainingSeconds <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setRetryRemainingSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryRemainingSeconds]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting || retryRemainingSeconds > 0) {
      return;
    }

    setFieldError(null);
    setErrorMessage(null);
    setIsRateLimited(false);

    const normalized = email.trim().toLowerCase();
    const validation = emailSchema.safeParse(normalized);
    if (!validation.success) {
      setFieldError(
        validation.error.issues[0]?.message ||
          'Enter a valid platform administrator email address.'
      );
      emailRef.current?.focus();
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const res = await requestPasswordReset(validation.data);

      if (res.status === 'submitted') {
        // Clear temporary input immediately; never retain recovery email in state or storage.
        setEmail('');
        setSubmittedMessage(res.message);
        return;
      }

      if (res.status === 'rate_limited') {
        setIsRateLimited(true);
        setErrorMessage(res.error);
        if (typeof res.retryAfterSeconds === 'number' && res.retryAfterSeconds > 0) {
          setRetryRemainingSeconds(Math.min(res.retryAfterSeconds, 3600));
        }
        return;
      }

      if (res.fieldErrors?.email?.length) {
        setFieldError(res.fieldErrors.email[0] ?? null);
        emailRef.current?.focus();
      }
      setErrorMessage(res.error);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (submittedMessage) {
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
            <p className="font-semibold text-foreground">Check Your Email</p>
            <p className="text-muted-foreground leading-relaxed">{submittedMessage}</p>
            <p className="text-muted-foreground leading-relaxed">
              Recovery links are single-use and expire automatically. If you do not receive a
              message, verify the address or contact your Super Administrator.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <Link
            href="/login"
            className="inline-flex items-center justify-center gap-1.5 w-full h-10 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to Console Sign In
          </Link>
          <Link
            href="/reset-password"
            className="inline-flex items-center justify-center gap-1.5 w-full h-10 rounded-lg border border-border bg-card text-xs font-medium text-foreground hover:bg-muted"
          >
            Already have a reset token?
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
      {errorMessage && (
        <AlertBanner
          variant={isRateLimited ? 'warning' : 'error'}
          title={isRateLimited ? 'Too Many Requests' : 'Unable to Submit Request'}
        >
          {retryRemainingSeconds > 0
            ? `Too many password recovery requests. Please wait ${retryRemainingSeconds} seconds before trying again.`
            : errorMessage}
        </AlertBanner>
      )}

      <div className="space-y-1.5">
        <label
          htmlFor="platform-forgot-email"
          className="text-xs font-medium text-foreground block"
        >
          Platform Administrator Email
        </label>
        <div className="relative flex items-center">
          <Mail
            className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={emailRef}
            id="platform-forgot-email"
            name="email"
            type="email"
            autoComplete="username"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            autoFocus
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldError) setFieldError(null);
              if (errorMessage && !isRateLimited) setErrorMessage(null);
            }}
            aria-invalid={Boolean(fieldError)}
            aria-describedby={fieldError ? 'platform-forgot-email-error' : 'platform-forgot-email-hint'}
            placeholder="operator@example.org"
            required
            className="w-full h-10 pl-9 pr-3 rounded-lg border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        {fieldError ? (
          <p
            id="platform-forgot-email-error"
            role="alert"
            className="text-[11px] text-rose-600 dark:text-rose-400"
          >
            {fieldError}
          </p>
        ) : (
          <p id="platform-forgot-email-hint" className="text-[11px] text-muted-foreground">
            For security, we display the same confirmation whether or not an account matches.
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={isSubmitting || retryRemainingSeconds > 0}
        className="w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 disabled:opacity-50 cursor-pointer"
      >
        {isSubmitting
          ? 'Sending Instructions...'
          : retryRemainingSeconds > 0
            ? `Try Again in ${retryRemainingSeconds}s`
            : 'Send Reset Instructions'}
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
          href="/reset-password"
          className="text-primary hover:underline font-medium"
        >
          Have a reset token?
        </Link>
      </div>
    </form>
  );
}
