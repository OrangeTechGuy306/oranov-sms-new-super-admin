"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import {
  formatBillingDate,
  shortBillingId,
  type BillingStatusDisplay,
  type FormattedBillingAmount,
  type SanitizedBillingError,
} from "@/lib/billing/billingMapper";
import { cn } from "@/lib/utils/cn";

export function BillingCurrencyAmount({
  amount,
  className,
  showCodeBadge = false,
  tone = "default",
}: {
  amount: FormattedBillingAmount;
  className?: string;
  showCodeBadge?: boolean;
  tone?: "default" | "success" | "warning" | "error" | "muted";
}) {
  const toneClasses = {
    default: "text-foreground",
    success: "text-emerald-700 dark:text-emerald-300",
    warning: "text-amber-700 dark:text-amber-300",
    error: "text-rose-700 dark:text-rose-300",
    muted: "text-muted-foreground",
  };

  if (!amount.isAvailable || !amount.currencyCode) {
    return (
      <span
        className={cn("font-mono text-muted-foreground", className)}
        aria-label="Amount unavailable"
      >
        —
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-mono tabular-nums",
        toneClasses[tone],
        className
      )}
    >
      {showCodeBadge && (
        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-muted text-muted-foreground border border-border">
          {amount.currencyCode}
        </span>
      )}
      <span>{amount.formatted}</span>
    </span>
  );
}

export function BillingStatusBadge({
  display,
  size = "sm",
  showUncertainIcon = true,
}: {
  display: BillingStatusDisplay;
  size?: "sm" | "md";
  showUncertainIcon?: boolean;
}) {
  return (
    <Badge
      variant={display.variant}
      size={size}
      dot={!display.isUncertain}
      title={display.description}
      aria-label={`${display.label}. ${display.description}`}
      className="whitespace-nowrap gap-1"
    >
      {display.isUncertain && showUncertainIcon && (
        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
      )}
      <span>{display.label}</span>
    </Badge>
  );
}

export function BillingReadOnlyNotice({
  lastUpdatedAt,
  isRefreshing = false,
  onRefresh,
  note,
}: {
  lastUpdatedAt?: string | null;
  isRefreshing?: boolean;
  onRefresh?: () => void;
  note?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 text-xs"
    >
      <div className="flex items-start sm:items-center gap-2 text-muted-foreground min-w-0">
        <ShieldCheck
          className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5 sm:mt-0"
          aria-hidden="true"
        />
        <span>
          <strong className="text-foreground">Live Read-Only View:</strong>{" "}
          {note ??
            "Data is fetched directly from the authenticated Super Admin backend API with zero mock fallback and no mutation controls enabled."}
        </span>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        {lastUpdatedAt && (
          <span className="font-mono text-[11px] text-muted-foreground">
            Updated {formatBillingDate(lastUpdatedAt, true)}
          </span>
        )}
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border bg-card text-foreground font-semibold text-xs hover:bg-muted transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-primary"
          >
            <RefreshCw
              className={cn("w-3.5 h-3.5", isRefreshing && "animate-spin")}
              aria-hidden="true"
            />
            {isRefreshing ? "Refreshing…" : "Refresh"}
          </button>
        )}
      </div>
    </div>
  );
}

export function BillingTenantIdentity({
  tenantId,
  organizationName,
  organizationSlug,
  linkToOrg = true,
}: {
  tenantId: string;
  organizationName: string;
  organizationSlug?: string | null;
  linkToOrg?: boolean;
}) {
  const safeHref = `/organizations/${encodeURIComponent(tenantId)}`;
  return (
    <div className="min-w-0">
      {linkToOrg ? (
        <Link
          href={safeHref}
          className="font-semibold text-xs text-foreground hover:text-primary hover:underline block truncate"
        >
          {organizationName}
        </Link>
      ) : (
        <span className="font-semibold text-xs text-foreground block truncate">
          {organizationName}
        </span>
      )}
      <span className="text-[11px] text-muted-foreground font-mono block truncate">
        {organizationSlug ? `${organizationSlug} • ` : ""}
        {shortBillingId(tenantId)}
      </span>
    </div>
  );
}

export function BillingErrorState({
  error,
  fallbackTitle = "Unable to Load Billing Data",
  onRetry,
}: {
  error: SanitizedBillingError | null;
  fallbackTitle?: string;
  onRetry?: () => void;
}) {
  const showRetry = Boolean(onRetry && (error?.retryable ?? true));
  return (
    <AlertBanner
      variant="error"
      title={error?.title || fallbackTitle}
      action={
        showRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border text-foreground text-xs font-semibold hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-primary"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        ) : undefined
      }
    >
      <div className="space-y-1">
        <p>
          {error?.message ||
            "The billing request failed. No mock or placeholder financial records are displayed."}
        </p>
        {error?.statusCode !== undefined && (
          <p className="text-[11px] font-mono opacity-80">
            HTTP {error.statusCode}
            {error.code ? ` • ${error.code}` : ""}
          </p>
        )}
      </div>
    </AlertBanner>
  );
}

export function BillingAccessRestricted({
  title = "Billing Access Restricted",
  requiredPermissions,
  message,
}: {
  title?: string;
  requiredPermissions: readonly string[];
  message?: string;
}) {
  return (
    <div
      role="alert"
      className="p-6 rounded-xl border border-border bg-card flex items-start gap-3.5 shadow-2xs"
    >
      <div className="w-9 h-9 rounded-lg bg-muted text-muted-foreground flex items-center justify-center shrink-0">
        <Lock className="w-4 h-4" aria-hidden="true" />
      </div>
      <div className="space-y-1.5 min-w-0">
        <h3 className="text-sm font-bold text-foreground">{title}</h3>
        <p className="text-xs text-muted-foreground leading-relaxed">
          {message ??
            "Your authenticated platform role does not grant access to this billing resource. Requests are blocked client-side and enforced server-side."}
        </p>
        <p className="text-[11px] text-muted-foreground font-mono">
          Required permission(s): {requiredPermissions.join(" + ")}
        </p>
      </div>
    </div>
  );
}

export function BillingSafeMetricCard({
  label,
  amount,
  subtitle,
  tone = "default",
}: {
  label: string;
  amount: FormattedBillingAmount;
  subtitle?: string;
  tone?: "default" | "success" | "warning" | "error";
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-1.5 shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {label}
        </span>
        {amount.currencyCode && (
          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-muted text-muted-foreground border border-border">
            {amount.currencyCode}
          </span>
        )}
      </div>
      <div className="text-lg font-bold tracking-tight">
        <BillingCurrencyAmount amount={amount} tone={tone} />
      </div>
      {subtitle && (
        <p className="text-[11px] text-muted-foreground leading-snug">
          {subtitle}
        </p>
      )}
    </div>
  );
}
