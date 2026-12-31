"use client";

import React from "react";
import { CheckCircle2, RefreshCw, ShieldAlert } from "lucide-react";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import type { SanitizedBillingMutationError } from "@/lib/billing/billingManagement";

export function BillingActionErrorBanner({
  error,
  onVerifyState,
  onRetrySameKey,
  retryDisabled = false,
}: {
  error: SanitizedBillingMutationError | null;
  onVerifyState?: () => void;
  onRetrySameKey?: () => void;
  retryDisabled?: boolean;
}) {
  if (!error) return null;

  const handleRefreshPage = () => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  return (
    <AlertBanner
      variant={error.isUncertainOutcome || error.isCsrfError ? "warning" : "error"}
      title={error.title}
      action={
        error.isCsrfError ? (
          <button
            type="button"
            onClick={handleRefreshPage}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-card border border-border text-foreground text-xs font-semibold hover:bg-muted transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh Page
          </button>
        ) : error.isUncertainOutcome ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {onVerifyState && (
              <button
                type="button"
                onClick={onVerifyState}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-card border border-border text-foreground text-xs font-semibold hover:bg-muted transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Refresh Server State
              </button>
            )}
            {onRetrySameKey && (
              <button
                type="button"
                disabled={retryDisabled}
                onClick={onRetrySameKey}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-600/40 bg-amber-500/10 text-amber-900 dark:text-amber-200 text-xs font-semibold hover:bg-amber-500/20 disabled:opacity-50 transition-colors"
              >
                Retry Same Key
              </button>
            )}
          </div>
        ) : undefined
      }
    >
      <div className="space-y-1.5 text-xs">
        <p>{error.message}</p>
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono opacity-85">
          {error.statusCode > 0 && <span>HTTP {error.statusCode}</span>}
          {error.code && <span>{error.code}</span>}
          {error.reasonCode && <span>reason: {error.reasonCode}</span>}
          {error.retryAfterSeconds !== null && (
            <span>Retry after {error.retryAfterSeconds}s</span>
          )}
        </div>
        {Object.keys(error.fieldErrors).length > 0 && (
          <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
            {Object.entries(error.fieldErrors).map(([field, messages]) => (
              <li key={field}>
                <span className="font-mono font-semibold">{field}:</span>{" "}
                {messages.join(", ")}
              </li>
            ))}
          </ul>
        )}
        {error.isUncertainOutcome && (
          <p className="text-[11px] flex items-center gap-1.5 opacity-90">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            No automatic retry was performed to prevent duplicate financial entries.
          </p>
        )}
      </div>
    </AlertBanner>
  );
}

export function BillingActionSuccessBanner({
  title,
  message,
  idempotentReplay = false,
  onDismiss,
}: {
  title: string;
  message: string;
  idempotentReplay?: boolean;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="p-3.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100 flex flex-wrap items-start justify-between gap-2 text-xs"
    >
      <div className="space-y-1 min-w-0">
        <div className="font-bold flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          <span>{title}</span>
          {idempotentReplay && (
            <Badge variant="info" size="sm">
              Idempotent Replay (No Duplicate Created)
            </Badge>
          )}
        </div>
        <p className="opacity-90">{message}</p>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="px-2.5 py-1 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted shrink-0"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}
