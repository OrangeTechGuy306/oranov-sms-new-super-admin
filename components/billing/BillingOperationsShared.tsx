"use client";

import React from "react";
import { AlertTriangle, Info } from "lucide-react";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { cn } from "@/lib/utils/cn";

export function BillingCountStatCard({
  label,
  value,
  subtitle,
  tone = "default",
}: {
  label: string;
  value: number | null | undefined;
  subtitle?: string;
  tone?: "default" | "success" | "warning" | "error" | "info";
}) {
  const toneClasses = {
    default: "text-foreground",
    success: "text-emerald-700 dark:text-emerald-300",
    warning: "text-amber-700 dark:text-amber-300",
    error: "text-rose-700 dark:text-rose-300",
    info: "text-blue-700 dark:text-blue-300",
  };

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-1 shadow-2xs">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground block">
        {label}
      </span>
      <div
        className={cn(
          "text-xl font-bold font-mono tabular-nums tracking-tight",
          toneClasses[tone]
        )}
      >
        {typeof value === "number" && Number.isFinite(value)
          ? value.toLocaleString("en-US")
          : "—"}
      </div>
      {subtitle && (
        <p className="text-[11px] text-muted-foreground leading-snug">
          {subtitle}
        </p>
      )}
    </div>
  );
}

export function BillingReconciliationDisclaimer({
  disclaimer,
}: {
  disclaimer: string;
}) {
  return (
    <AlertBanner variant="info" title="Internally Derived Totals Disclaimer">
      <div className="flex items-start gap-2 text-xs">
        <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <span>{disclaimer}</span>
      </div>
    </AlertBanner>
  );
}

export function BillingUncertainWarning({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <AlertBanner variant="warning" title={title}>
      <div className="flex items-start gap-2 text-xs">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <span>{message}</span>
      </div>
    </AlertBanner>
  );
}

export function BillingDetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-1">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="text-right text-foreground min-w-0 break-words">
        {children}
      </span>
    </div>
  );
}

export function BillingStatusBreakdownChips({
  title,
  items,
}: {
  title: string;
  items: ReadonlyArray<{ key: string; label: string; count: number }>;
}) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px]">
      <span className="font-semibold text-muted-foreground">{title}:</span>
      {items.map((item) => (
        <span
          key={item.key}
          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-border bg-muted/40 text-foreground"
        >
          <span>{item.label}</span>
          <span className="font-mono font-bold tabular-nums">{item.count}</span>
        </span>
      ))}
    </div>
  );
}
