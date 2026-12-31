"use client";

import React from "react";
import { AlertBanner } from "@/components/ui/AlertBanner";
import type { SanitizedCatalogError } from "@/lib/catalog/catalogManagement";

interface CatalogErrorBannerProps {
  error: SanitizedCatalogError | null;
  onRefreshState?: () => void;
  onDismiss?: () => void;
  refreshLabel?: string;
}

export function CatalogErrorBanner({
  error,
  onRefreshState,
  onDismiss,
  refreshLabel = "Refresh Server State",
}: CatalogErrorBannerProps) {
  if (!error) return null;

  const action = error.isCsrfError ? (
    <button
      type="button"
      onClick={() => window.location.reload()}
      className="text-xs font-semibold underline cursor-pointer"
    >
      Refresh Page
    </button>
  ) : (error.isUncertainOutcome || error.isConflict) && onRefreshState ? (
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
      {error.reasonCode && (
        <p className="mt-1 font-mono text-[11px] opacity-90">
          Reason: {error.reasonCode}
          {error.statusCode > 0 ? ` • HTTP ${error.statusCode}` : ""}
        </p>
      )}
      {!error.reasonCode && error.statusCode > 0 && (
        <p className="mt-1 font-mono text-[11px] opacity-90">
          HTTP {error.statusCode}
          {error.code ? ` • ${error.code}` : ""}
        </p>
      )}
      {error.isRateLimited && error.retryAfterSeconds ? (
        <p className="mt-1 font-mono text-[11px]">
          Retry after approximately {error.retryAfterSeconds} second(s).
        </p>
      ) : null}
    </AlertBanner>
  );
}
