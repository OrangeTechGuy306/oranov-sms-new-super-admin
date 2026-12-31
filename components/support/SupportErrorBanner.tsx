'use client';

import React from 'react';
import { AlertTriangle, KeyRound, RefreshCw, ShieldAlert } from 'lucide-react';
import type { SanitizedSupportError } from '@/lib/support/supportManagement';

interface SupportErrorBannerProps {
  error: SanitizedSupportError;
  onRetry?: () => void;
  className?: string;
}

export function SupportErrorBanner({
  error,
  onRetry,
  className = '',
}: SupportErrorBannerProps) {
  const isSecurityOrGrant =
    error.isCsrfError || error.isPermissionDenied || error.isSupportGrantRequired;

  return (
    <div
      role="alert"
      className={`p-3.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
        isSecurityOrGrant
          ? 'bg-amber-50/80 border-amber-300/80 text-amber-950 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-200'
          : 'bg-rose-50/80 border-rose-300/80 text-rose-950 dark:bg-rose-950/30 dark:border-rose-800 dark:text-rose-200'
      } ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {error.isSupportGrantRequired ? (
          <KeyRound className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        ) : isSecurityOrGrant ? (
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        ) : (
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        )}
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">{error.title}</span>
            {error.statusCode > 0 && (
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-background/70 border border-current/20">
                HTTP {error.statusCode}
              </span>
            )}
            {error.reasonCode && (
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-background/70 border border-current/20">
                {error.reasonCode}
              </span>
            )}
          </div>
          <p className="leading-relaxed break-words">{error.message}</p>
          {(error.correlationId || error.requestId) && (
            <p className="font-mono text-[10px] opacity-80">
              Ref: {error.correlationId || error.requestId}
            </p>
          )}
          {error.retryAfterSeconds !== null && (
            <p className="text-[11px] font-medium">
              Retry allowed after approximately {error.retryAfterSeconds}s.
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {error.isCsrfError && typeof window !== 'undefined' && (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-current/30 bg-background/80 text-xs font-semibold hover:bg-background transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh Page
          </button>
        )}
        {!error.isCsrfError && onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-current/30 bg-background/80 text-xs font-semibold hover:bg-background transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        )}
      </div>
    </div>
  );
}
