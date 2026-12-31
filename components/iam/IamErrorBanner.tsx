'use client';

import React from 'react';
import { AlertBanner } from '@/components/ui/AlertBanner';
import type { SanitizedIamMutationError } from '@/lib/iam/iamManagement';

interface IamErrorBannerProps {
  error: SanitizedIamMutationError | null;
  onRefreshState?: () => void;
  onDismiss?: () => void;
  refreshLabel?: string;
}

export function IamErrorBanner({
  error,
  onRefreshState,
  onDismiss,
  refreshLabel = 'Refresh State',
}: IamErrorBannerProps) {
  if (!error) return null;

  const action = error.isCsrfError ? (
    <button
      type="button"
      onClick={() => window.location.reload()}
      className="text-xs font-semibold underline cursor-pointer"
    >
      Refresh Page
    </button>
  ) : error.isUncertainOutcome && onRefreshState ? (
    <button
      type="button"
      onClick={onRefreshState}
      className="text-xs font-semibold underline cursor-pointer"
    >
      {refreshLabel}
    </button>
  ) : onDismiss ? (
    <button
      type="button"
      onClick={onDismiss}
      className="text-xs font-semibold underline cursor-pointer"
    >
      Dismiss
    </button>
  ) : undefined;

  return (
    <AlertBanner variant="error" title={error.title} action={action}>
      <p>{error.message}</p>
      {error.isRateLimited && error.retryAfterSeconds ? (
        <p className="mt-1 font-mono text-[11px]">
          Retry after approximately {error.retryAfterSeconds} second(s).
        </p>
      ) : null}
    </AlertBanner>
  );
}
