"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, Building2, History, Layers } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton, TableSkeleton } from "@/components/ui/LoadingSkeleton";
import { useBillingSubscriptionDetail } from "@/hooks/useBillingData";
import {
  formatBillingDate,
  formatEnumLabel,
} from "@/lib/billing/billingMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
} from "./BillingShared";
import { SubscriptionLifecycleActionsPanel } from "./actions/SubscriptionActionsPanels";
import { FinancialAuditTrailPanel } from "./actions/BillingOutboxAndAuditPanels";

export function SubscriptionDetailLiveView({
  subscriptionId,
}: {
  subscriptionId: string;
}) {
  const detail = useBillingSubscriptionDetail(subscriptionId);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscription Details"
        description="Commercial profile, effective subscription state, assigned add-ons, lifecycle controls, and financial audit history."
        backUrl="/subscriptions"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
        actions={
          detail.data ? (
            <Link
              href={`/organizations/${encodeURIComponent(detail.data.organization.id)}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors"
            >
              <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
              View Organization
            </Link>
          ) : undefined
        }
      />

      <SubscriptionNavTabs />

      <BillingReadOnlyNotice
        lastUpdatedAt={detail.lastUpdatedAt}
        isRefreshing={detail.isRefreshing}
        onRefresh={detail.permitted ? detail.refresh : undefined}
        note="Live detail view backed by GET /api/platform/v1/subscriptions/:tenantId with permission-gated lifecycle controls (online gateways disabled)."
      />

      {detail.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Subscription Detail Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.subscriptionDetail]}
        />
      ) : detail.status === "invalid_id" ? (
        <EmptyState
          title="Invalid Tenant Subscription Identifier"
          description={
            detail.error?.message ||
            "Provide a valid tenant UUID to inspect a live subscription record."
          }
          action={
            <Link
              href="/subscriptions"
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
            >
              Return to Subscriptions Hub
            </Link>
          }
        />
      ) : detail.status === "not_found" ? (
        <EmptyState
          title="Subscription Tenant Not Found"
          description="No organization or subscription record matched the requested tenant UUID."
          action={
            <Link
              href="/subscriptions"
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
            >
              Return to Subscriptions Hub
            </Link>
          }
        />
      ) : detail.status === "loading" || detail.status === "idle" ? (
        <div className="space-y-4" role="status" aria-label="Loading subscription detail">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
          <TableSkeleton rows={4} cols={5} />
        </div>
      ) : detail.status === "error" || !detail.data ? (
        <BillingErrorState
          error={detail.error}
          fallbackTitle="Unable to Load Subscription Detail"
          onRetry={detail.refresh}
        />
      ) : (
        <div className="space-y-5">
          {detail.data.profileState !== "ACTIVE_RECORD" && (
            <AlertBanner
              variant="warning"
              title={
                detail.data.profileState === "UNCONFIGURED"
                  ? "Unconfigured Subscription Profile"
                  : detail.data.profileState === "PROFILE_ONLY"
                  ? "No Active Subscription State Record"
                  : "Commercial Profile Missing"
              }
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {detail.data.profileState === "UNCONFIGURED"
                    ? "Neither a commercial profile nor a tenant_subscriptions state record exists for this tenant. This tenant does NOT have an active subscription."
                    : detail.data.profileState === "PROFILE_ONLY"
                    ? "A commercial billing profile exists, but no tenant_subscriptions state row is present (effectiveStatus is null). This profile is NOT treated as an active subscription."
                    : "A tenant_subscriptions state row exists without a corresponding commercial billing profile."}
                </span>
              </div>
            </AlertBanner>
          )}

          {/* 3-Column Read-Only Summary */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <section className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Tenant Organization
                </h2>
                <Badge
                  status={detail.data.organization.lifecycleStatus.toLowerCase()}
                  size="sm"
                />
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Name</span>
                  <span className="font-semibold text-foreground text-right">
                    {detail.data.organization.name}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Slug</span>
                  <span className="font-mono text-foreground">
                    {detail.data.organization.slug}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Tenant ID</span>
                  <span className="font-mono text-[11px] text-muted-foreground break-all text-right">
                    {detail.data.organization.id}
                  </span>
                </div>
              </div>
            </section>

            <section className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Effective Subscription State
                </h2>
                <BillingStatusBadge display={detail.data.statusDisplay} size="sm" />
              </div>
              {detail.data.subscriptionState ? (
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Plan ID</span>
                    <span className="font-mono font-semibold text-foreground">
                      {detail.data.subscriptionState.planId}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Trial Ends</span>
                    <span className="font-mono text-foreground">
                      {formatBillingDate(detail.data.subscriptionState.trialEndsAt)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Period End</span>
                    <span className="font-mono text-foreground">
                      {formatBillingDate(
                        detail.data.subscriptionState.currentPeriodEnd
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Updated</span>
                    <span className="font-mono text-muted-foreground">
                      {formatBillingDate(
                        detail.data.subscriptionState.updatedAt,
                        true
                      )}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground leading-relaxed">
                  No <code className="font-mono text-[11px]">tenant_subscriptions</code>{" "}
                  record returned. Status is <strong>Unconfigured</strong>.
                </p>
              )}
            </section>

            <section className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs">
              <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Commercial Billing Profile
              </h2>
              {detail.data.commercialProfile ? (
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Plan / Version</span>
                    <span className="font-mono font-semibold text-foreground">
                      {detail.data.commercialProfile.planId} (v
                      {detail.data.commercialProfile.planVersion})
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Billing Interval</span>
                    <span className="text-foreground font-medium">
                      {formatEnumLabel(detail.data.commercialProfile.billingCycle)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Unit Price</span>
                    <BillingCurrencyAmount
                      amount={detail.data.commercialProfile.unitPrice}
                      showCodeBadge
                      className="font-bold"
                    />
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Auto-Renew</span>
                    <span className="text-foreground">
                      {detail.data.commercialProfile.autoRenew ? "Enabled" : "Disabled"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Cancel at Period End</span>
                    <span className="text-foreground">
                      {detail.data.commercialProfile.cancelAtPeriodEnd ? "Yes" : "No"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Payment Failures</span>
                    <span className="font-mono text-foreground">
                      {detail.data.commercialProfile.paymentFailureCount}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Current Period</span>
                    <span className="font-mono text-foreground text-right">
                      {formatBillingDate(
                        detail.data.commercialProfile.currentPeriodStart
                      )}{" "}
                      →{" "}
                      {formatBillingDate(
                        detail.data.commercialProfile.currentPeriodEnd
                      )}
                    </span>
                  </div>
                  {detail.data.commercialProfile.billingEmail && (
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Billing Email</span>
                      <span className="text-foreground truncate">
                        {detail.data.commercialProfile.billingEmail}
                      </span>
                    </div>
                  )}
                  {detail.data.commercialProfile.graceEndsAt && (
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Grace Ends</span>
                      <span className="font-mono text-amber-700 dark:text-amber-300">
                        {formatBillingDate(
                          detail.data.commercialProfile.graceEndsAt
                        )}
                      </span>
                    </div>
                  )}
                  {detail.data.commercialProfile.cancellationReason && (
                    <div className="pt-2 border-t border-border/60">
                      <span className="text-muted-foreground block mb-0.5">
                        Cancellation Reason
                      </span>
                      <span className="text-foreground">
                        {detail.data.commercialProfile.cancellationReason}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground leading-relaxed">
                  No commercial billing profile has been configured for this tenant.
                </p>
              )}
            </section>
          </div>

          {/* Read-Only Usage Counters */}
          {detail.data.commercialProfile &&
            detail.data.commercialProfile.usageCounters.length > 0 && (
              <section className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs">
                <h2 className="text-sm font-bold text-foreground">
                  Usage Counters (Read-Only)
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                  {detail.data.commercialProfile.usageCounters.map((counter) => (
                    <div
                      key={counter.key}
                      className="p-3 rounded-lg border border-border bg-muted/20 text-xs"
                    >
                      <span className="text-muted-foreground block font-mono text-[11px] truncate">
                        {counter.key}
                      </span>
                      <span className="text-base font-bold font-mono text-foreground">
                        {counter.value.toLocaleString("en-US")}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

          {/* Assigned Add-Ons */}
          <section className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
                <Layers className="w-4 h-4 text-primary" aria-hidden="true" />
                Assigned Add-Ons
              </h2>
              <Badge variant="neutral" size="sm">
                {detail.data.addons.length} record(s)
              </Badge>
            </div>
            {detail.data.addons.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No add-ons are assigned to this subscription.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {detail.data.addons.map((addon) => (
                  <div
                    key={addon.id}
                    className="p-3.5 rounded-lg border border-border bg-muted/20 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-foreground">
                        {addon.name}
                      </span>
                      <Badge status={addon.status.toLowerCase()} size="sm" />
                    </div>
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span className="font-mono text-[11px]">
                        {addon.code} • Qty {addon.quantity}
                      </span>
                      <BillingCurrencyAmount
                        amount={addon.unitPrice}
                        showCodeBadge
                        className="font-semibold"
                      />
                    </div>
                    <div className="text-[11px] font-mono text-muted-foreground">
                      Activated {formatBillingDate(addon.activatedAt)}
                      {addon.expiresAt
                        ? ` • Expires ${formatBillingDate(addon.expiresAt)}`
                        : ""}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Sanitized Subscription History */}
          <section className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
                <History className="w-4 h-4 text-primary" aria-hidden="true" />
                Recent Subscription History
              </h2>
              <Badge variant="neutral" size="sm">
                {detail.data.recentHistory.length} event(s)
              </Badge>
            </div>
            {detail.data.recentHistory.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No subscription lifecycle events recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground text-left">
                      <th scope="col" className="py-2 pr-3 font-semibold uppercase tracking-wider">
                        Event
                      </th>
                      <th scope="col" className="py-2 px-3 font-semibold uppercase tracking-wider">
                        Plan Change
                      </th>
                      <th scope="col" className="py-2 px-3 font-semibold uppercase tracking-wider">
                        Status Change
                      </th>
                      <th scope="col" className="py-2 px-3 font-semibold uppercase tracking-wider">
                        Actor Type
                      </th>
                      <th scope="col" className="py-2 px-3 font-semibold uppercase tracking-wider">
                        Reason
                      </th>
                      <th scope="col" className="py-2 pl-3 font-semibold uppercase tracking-wider text-right">
                        Timestamp
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {detail.data.recentHistory.map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2.5 pr-3 font-semibold text-foreground whitespace-nowrap">
                          {formatEnumLabel(ev.eventType)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-muted-foreground whitespace-nowrap">
                          {ev.previousPlanId || ev.newPlanId
                            ? `${ev.previousPlanId ?? "—"} → ${ev.newPlanId ?? "—"}`
                            : "—"}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-muted-foreground whitespace-nowrap">
                          {ev.previousStatus || ev.newStatus
                            ? `${ev.previousStatus ?? "—"} → ${ev.newStatus ?? "—"}`
                            : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-muted-foreground whitespace-nowrap">
                          {formatEnumLabel(ev.actorType)}
                        </td>
                        <td className="py-2.5 px-3 text-muted-foreground max-w-xs truncate">
                          {ev.reason || "—"}
                        </td>
                        <td className="py-2.5 pl-3 font-mono text-muted-foreground text-right whitespace-nowrap">
                          {formatBillingDate(ev.createdAt, true)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <SubscriptionLifecycleActionsPanel
            tenantId={detail.data.tenantId}
            onMutated={detail.refresh}
          />

          <FinancialAuditTrailPanel
            tenantId={detail.data.tenantId}
            defaultResourceType="tenant_subscription"
            title="Tenant Financial Audit Trail"
          />
        </div>
      )}
    </div>
  );
}
