'use client';

import React from 'react';
import { RefreshCw } from 'lucide-react';
import { AlertBanner } from '@/components/ui/AlertBanner';
import type { SanitizedAuditError } from '@/lib/audit/auditManagement';

interface AuditErrorBannerProps {
  error: SanitizedAuditError | null;
  onRetry?: () => void;
  requiredPermission?: string;
}

export function AuditErrorBanner({
  error,
  onRetry,
  requiredPermission,
}: AuditErrorBannerProps) {
  if (!error) return null;

  const variant =
    error.isRateLimited || error.isCsrfError || error.isServiceUnavailable
      ? 'warning'
      : 'error';

  return (
    <AlertBanner
      variant={variant}
      title={error.title}
      action={
        error.isCsrfError && typeof window !== 'undefined' ? (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-card border border-border text-foreground text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh Page
          </button>
        ) : onRetry && !error.isPermissionDenied && !error.isAuthExpired ? (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-card border border-border text-foreground text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        ) : undefined
      }
    >
      <div className="space-y-1.5 text-xs">
        <p>{error.message}</p>
        {error.isPermissionDenied && requiredPermission && (
          <p className="text-[11px] opacity-90">
            Required canonical permission:{' '}
            <code className="font-mono font-semibold">{requiredPermission}</code>
          </p>
        )}
        {error.isRateLimited && (
          <p className="text-[11px] opacity-90">
            Temporary rate limit — your session is still active. No automatic retry was performed.
          </p>
        )}
        {error.isServiceUnavailable && (
          <p className="text-[11px] opacity-90">
            {error.reasonCode === 'RATE_LIMITER_UNAVAILABLE'
              ? 'Backend protection is temporarily unavailable; this privileged action failed closed without running.'
              : 'Service temporarily unavailable — this is not a validation error.'}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono opacity-85">
          {error.statusCode > 0 && <span>HTTP {error.statusCode}</span>}
          {error.code && <span>{error.code}</span>}
          {error.reasonCode && <span>reason: {error.reasonCode}</span>}
          {error.retryAfterSeconds !== null && error.retryAfterSeconds > 0 && (
            <span>Retry after ~{error.retryAfterSeconds}s</span>
          )}
          {error.requestId && <span>req: {error.requestId}</span>}
          {error.correlationId && <span>corr: {error.correlationId}</span>}
        </div>
        {Object.keys(error.fieldErrors).length > 0 && (
          <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
            {Object.entries(error.fieldErrors).map(([field, messages]) => (
              <li key={field}>
                <span className="font-mono font-semibold">{field}:</span>{' '}
                {messages.join(', ')}
              </li>
            ))}
          </ul>
        )}
      </div>
    </AlertBanner>
  );
}
