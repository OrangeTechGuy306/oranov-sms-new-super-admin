"use client";

/**
 * Phase 87W — Workstream F: Live Read-Only Organization Subscription Overview
 *
 * Strictly scoped to `organizationId` (UUID validated + fail-closed tenant
 * boundary verification across subscription, history, invoices, and payments).
 * Zero plan-change, renewal, cancellation, addon, usage, or payment mutations.
 */

import React, { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Building2,
  CreditCard,
  FileText,
  History,
  Layers,
  Lock,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton, TableSkeleton } from "@/components/ui/LoadingSkeleton";
import { useBillingOrganizationSubscription } from "@/hooks/useBillingCatalogData";
import type { OrganizationHistoryRowViewModel } from "@/lib/billing/billingCatalogMapper";
import {
  formatBillingDate,
  formatEnumLabel,
  type InvoiceListRowViewModel,
  type PaymentListRowViewModel,
} from "@/lib/billing/billingMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import { BillingDetailRow } from "./BillingOperationsShared";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
} from "./BillingShared";
import { SubscriptionLifecycleActionsPanel } from "./actions/SubscriptionActionsPanels";

export function OrganizationSubscriptionLiveView({
  organizationId,
}: {
  organizationId: string;
}) {
  const [invoicePage, setInvoicePage] = useState(1);
  const [paymentPage, setPaymentPage] = useState(1);

  const state = useBillingOrganizationSubscription(
    organizationId,
    invoicePage,
    paymentPage
  );
  const payload = state.data;
  const detail = payload?.detail ?? null;
  const profile = detail?.commercialProfile ?? null;
  const subState = detail?.subscriptionState ?? null;
  const planSummary = payload?.planSummary ?? null;

  const invoiceColumns: Column<InvoiceListRowViewModel>[] = [
    {
      key: "number",
      header: "Invoice #",
      render: (row) => (
        <span className="font-mono font-semibold text-xs text-foreground">
          {row.invoiceNumber}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <BillingStatusBadge display={row.statusDisplay} size="sm" />
      ),
    },
    {
      key: "total",
      header: "Total",
      render: (row) => (
        <BillingCurrencyAmount amount={row.total} showCodeBadge />
      ),
    },
    {
      key: "balance",
      header: "Balance Due",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.balanceDue}
          tone={row.hasRemainingBalance ? "warning" : "muted"}
        />
      ),
    },
    {
      key: "due",
      header: "Due Date",
      render: (row) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {formatBillingDate(row.dueAt)}
        </span>
      ),
    },
  ];

  const paymentColumns: Column<PaymentListRowViewModel>[] = [
    {
      key: "ref",
      header: "Reference",
      render: (row) => (
        <span className="font-mono font-semibold text-xs text-foreground">
          {row.providerReference}
        </span>
      ),
    },
    {
      key: "provider",
      header: "Provider",
      render: (row) => (
        <span className="text-xs">{formatEnumLabel(row.provider)}</span>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      render: (row) => (
        <BillingCurrencyAmount amount={row.amount} showCodeBadge />
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <BillingStatusBadge display={row.displayState} size="sm" />
      ),
    },
    {
      key: "created",
      header: "Created",
      render: (row) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {formatBillingDate(row.createdAt, true)}
        </span>
      ),
    },
  ];

  const historyColumns: Column<OrganizationHistoryRowViewModel>[] = [
    {
      key: "event",
      header: "Event",
      render: (row) => (
        <span className="font-mono text-xs font-semibold text-foreground">
          {formatEnumLabel(row.eventType)}
        </span>
      ),
    },
    {
      key: "plan",
      header: "Plan Transition",
      render: (row) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {row.previousPlanId || "—"} → {row.newPlanId || "—"}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status Transition",
      render: (row) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {row.previousStatus || "—"} → {row.newStatus || "—"}
        </span>
      ),
    },
    {
      key: "reason",
      header: "Reason",
      render: (row) => (
        <span className="text-[11px] text-muted-foreground block max-w-xs break-words">
          {row.reason || "—"}
        </span>
      ),
    },
    {
      key: "created",
      header: "Recorded",
      render: (row) => (
        <span className="font-mono text-[11px] text-muted-foreground whitespace-nowrap">
          {formatBillingDate(row.createdAt, true)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <PageHeader
        title={
          detail
            ? `Subscription — ${detail.organization.name}`
            : "Organization Subscription Overview"
        }
        description="Strictly tenant-scoped, read-only subscription status, plan limits, usage counters, entitlements, invoices, payments, and history."
        backUrl={`/organizations/${encodeURIComponent(organizationId)}`}
        badge={
          detail ? (
            <BillingStatusBadge display={detail.statusDisplay} size="sm" />
          ) : (
            <Badge variant="success" size="sm" dot>
              Live API • Read-Only
            </Badge>
          )
        }
      />

      <BillingReadOnlyNotice
        lastUpdatedAt={state.lastUpdatedAt}
        isRefreshing={state.isRefreshing}
        onRefresh={state.permitted ? state.refresh : undefined}
        note="Strictly tenant-scoped live subscription view with permission-gated lifecycle controls. Online payment gateways remain disabled."
      />

      {!state.permitted || state.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Organization Subscription Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.subscriptions]}
        />
      ) : state.status === "loading" || state.status === "idle" ? (
        <div className="space-y-4" role="status" aria-label="Loading organization subscription">
          <CardSkeleton />
          <TableSkeleton rows={4} cols={5} />
        </div>
      ) : state.status === "invalid_id" || state.status === "not_found" ? (
        <EmptyState
          icon={<Building2 className="w-8 h-8 text-muted-foreground" />}
          title={state.error?.title || "Organization Not Found"}
          description={
            state.error?.message ||
            "Could not find a subscription record for the requested organization."
          }
          action={
            <Link
              href="/organizations"
              className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold"
            >
              Back to Organizations
            </Link>
          }
        />
      ) : state.status === "error" || !detail || !payload ? (
        <BillingErrorState
          error={state.error}
          fallbackTitle="Unable to Load Organization Subscription"
          onRetry={state.refresh}
        />
      ) : (
        <div className="space-y-6 text-xs">
          {detail.profileState !== "ACTIVE_RECORD" && (
            <AlertBanner
              variant="warning"
              title={`Subscription Profile State: ${formatEnumLabel(detail.profileState)}`}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {detail.profileState === "UNCONFIGURED"
                    ? "No subscription state or commercial billing profile exists for this organization yet. It is NOT treated as an active subscription."
                    : detail.profileState === "PROFILE_ONLY"
                    ? "Commercial profile exists without an active tenant_subscriptions state record."
                    : "Subscription state record exists without a commercial billing profile."}
                </span>
              </div>
            </AlertBanner>
          )}

          {/* Identity & Subscription Details */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="bg-card border border-border rounded-xl p-5 space-y-1.5 shadow-2xs">
              <div className="flex items-center justify-between pb-1">
                <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                  Organization Identity
                </h2>
                <Badge
                  status={detail.organization.lifecycleStatus.toLowerCase()}
                  size="sm"
                />
              </div>
              <BillingDetailRow label="Name">
                <Link
                  href={`/organizations/${encodeURIComponent(detail.organization.id)}`}
                  className="font-bold text-foreground hover:text-primary hover:underline"
                >
                  {detail.organization.name}
                </Link>
              </BillingDetailRow>
              <BillingDetailRow label="Slug">
                <span className="font-mono">{detail.organization.slug}</span>
              </BillingDetailRow>
              <BillingDetailRow label="Tenant UUID">
                <span className="font-mono break-all">
                  {detail.organization.id}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Subscription Status">
                <BillingStatusBadge display={detail.statusDisplay} size="sm" />
              </BillingDetailRow>
              <BillingDetailRow label="Detail Record">
                <Link
                  href={`/subscriptions/${encodeURIComponent(detail.tenantId)}`}
                  className="text-primary hover:underline font-semibold"
                >
                  Open in Subscriptions Hub →
                </Link>
              </BillingDetailRow>
            </section>

            <section className="bg-card border border-border rounded-xl p-5 space-y-1.5 shadow-2xs">
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground pb-1 flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                Plan, Dates &amp; Renewal Info
              </h2>
              <BillingDetailRow label="Plan">
                {profile?.planId || subState?.planId ? (
                  <Link
                    href={`/subscriptions/plans/${encodeURIComponent(
                      profile?.planId ?? subState?.planId ?? ""
                    )}`}
                    className="font-mono font-semibold text-primary hover:underline"
                  >
                    {planSummary?.name || profile?.planId || subState?.planId}
                  </Link>
                ) : (
                  "—"
                )}
              </BillingDetailRow>
              <BillingDetailRow label="Billing Interval">
                <span>
                  {profile ? formatEnumLabel(profile.billingCycle) : "—"}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Currency / Unit Price">
                {profile ? (
                  <BillingCurrencyAmount
                    amount={profile.unitPrice}
                    showCodeBadge
                  />
                ) : (
                  "—"
                )}
              </BillingDetailRow>
              <BillingDetailRow label="Period Start → End">
                <span className="font-mono">
                  {formatBillingDate(profile?.currentPeriodStart)} →{" "}
                  {formatBillingDate(
                    profile?.currentPeriodEnd ?? subState?.currentPeriodEnd
                  )}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Trial Ends">
                <span className="font-mono">
                  {formatBillingDate(profile?.trialEndsAt ?? subState?.trialEndsAt)}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Grace Ends">
                <span className="font-mono">
                  {formatBillingDate(profile?.graceEndsAt)}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Auto-Renew / Cancel">
                <span>
                  {profile
                    ? `${profile.autoRenew ? "On" : "Off"}${
                        profile.cancelAtPeriodEnd
                          ? " • Cancel at period end"
                          : ""
                      }`
                    : "—"}
                </span>
              </BillingDetailRow>
              {profile?.cancellationReason && (
                <BillingDetailRow label="Cancellation Reason">
                  <span>{profile.cancellationReason}</span>
                </BillingDetailRow>
              )}
            </section>
          </div>

          {/* Plan Limits vs Stored Usage Counters */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="bg-card border border-border rounded-xl p-5 space-y-2 shadow-2xs">
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                Plan Capacity Limits
              </h2>
              {!planSummary ? (
                <p className="text-muted-foreground">
                  No plan limit record available for this organization.
                </p>
              ) : (
                <div className="space-y-1">
                  <BillingDetailRow label="Max Students">
                    <span className="font-mono">
                      {planSummary.limits.maxStudents !== null
                        ? planSummary.limits.maxStudents.toLocaleString("en-US")
                        : "Unlimited / Not capped"}
                    </span>
                  </BillingDetailRow>
                  <BillingDetailRow label="Max Users">
                    <span className="font-mono">
                      {planSummary.limits.maxUsers !== null
                        ? planSummary.limits.maxUsers.toLocaleString("en-US")
                        : "Unlimited / Not capped"}
                    </span>
                  </BillingDetailRow>
                  <BillingDetailRow label="Max Campuses">
                    <span className="font-mono">
                      {planSummary.limits.maxCampuses !== null
                        ? planSummary.limits.maxCampuses.toLocaleString("en-US")
                        : "Unlimited / Not capped"}
                    </span>
                  </BillingDetailRow>
                  <BillingDetailRow label="Max Storage">
                    <span className="font-mono">
                      {planSummary.limits.maxStorageGb !== null
                        ? `${planSummary.limits.maxStorageGb.toLocaleString("en-US")} GB`
                        : "Unlimited / Not capped"}
                    </span>
                  </BillingDetailRow>
                </div>
              )}
            </section>

            <section className="bg-card border border-border rounded-xl p-5 space-y-2 shadow-2xs">
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Stored Usage Counters
              </h2>
              {!profile || profile.usageCounters.length === 0 ? (
                <p className="text-muted-foreground">
                  No usage counter values recorded on the commercial profile.
                </p>
              ) : (
                <div className="space-y-1">
                  {profile.usageCounters.map((item) => (
                    <BillingDetailRow
                      key={item.key}
                      label={formatEnumLabel(item.key)}
                    >
                      <span className="font-mono">
                        {item.value.toLocaleString("en-US")}
                      </span>
                    </BillingDetailRow>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Active Entitlement Flags (Modules & Features) */}
          <section className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs">
            <h2 className="text-sm font-bold text-foreground">
              Available Modules &amp; Feature Flags (from tenant_subscriptions)
            </h2>
            {!payload.entitlements ? (
              <p className="text-muted-foreground">
                Unavailable — no tenant_subscriptions state row exists yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Enabled Modules ({payload.entitlements.enabledModules.length})
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {payload.entitlements.enabledModules.length === 0 ? (
                      <span className="text-muted-foreground">None</span>
                    ) : (
                      payload.entitlements.enabledModules.map((mod) => (
                        <Badge key={mod} variant="success" size="sm">
                          {mod}
                        </Badge>
                      ))
                    )}
                  </div>
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground pt-2">
                    Explicitly Disabled Modules (
                    {payload.entitlements.disabledModules.length})
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {payload.entitlements.disabledModules.length === 0 ? (
                      <span className="text-muted-foreground">None</span>
                    ) : (
                      payload.entitlements.disabledModules.map((mod) => (
                        <Badge key={mod} variant="error" size="sm">
                          {mod}
                        </Badge>
                      ))
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Enabled Feature Flags (
                    {payload.entitlements.enabledFeatures.length})
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {payload.entitlements.enabledFeatures.length === 0 ? (
                      <span className="text-muted-foreground">None</span>
                    ) : (
                      payload.entitlements.enabledFeatures.map((feat) => (
                        <Badge key={feat} variant="info" size="sm">
                          {feat}
                        </Badge>
                      ))
                    )}
                  </div>
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground pt-2">
                    Explicitly Disabled Features (
                    {payload.entitlements.disabledFeatures.length})
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {payload.entitlements.disabledFeatures.length === 0 ? (
                      <span className="text-muted-foreground">None</span>
                    ) : (
                      payload.entitlements.disabledFeatures.map((feat) => (
                        <Badge key={feat} variant="neutral" size="sm">
                          {feat}
                        </Badge>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Invoices */}
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
              <FileText className="w-4 h-4 text-primary" aria-hidden="true" />
              Organization Invoice History
            </h2>
            {payload.invoicesError && (
              <BillingErrorState
                error={payload.invoicesError}
                fallbackTitle="Unable to Load Invoices"
                onRetry={state.refresh}
              />
            )}
            <DataTable
              columns={invoiceColumns}
              data={payload.invoices}
              keyExtractor={(row) => row.id}
              emptyMessage="No invoices found for this organization."
              pagination={
                payload.invoicesMeta
                  ? {
                      page: payload.invoicesMeta.page,
                      pageSize: payload.invoicesMeta.limit,
                      total: payload.invoicesMeta.total,
                      totalPages: payload.invoicesMeta.totalPages,
                      hasNextPage: payload.invoicesMeta.hasNextPage,
                      hasPrevPage: payload.invoicesMeta.hasPreviousPage,
                      onPageChange: setInvoicePage,
                    }
                  : undefined
              }
            />
          </section>

          {/* Payments (Gated on billing.subscriptions.read && billing.payments.manage) */}
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-foreground">
              Organization Payment History
            </h2>
            {!payload.paymentsPermitted ? (
              <div className="p-4 rounded-xl border border-border bg-card flex items-start gap-2.5 text-muted-foreground">
                <Lock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Payment history requires both{" "}
                  <code className="font-mono">
                    {BILLING_READ_PERMISSIONS.payments}
                  </code>{" "}
                  and{" "}
                  <code className="font-mono">
                    {BILLING_READ_PERMISSIONS.paymentsRouteExtraGate}
                  </code>{" "}
                  under current dashboard policy.
                </span>
              </div>
            ) : (
              <>
                {payload.paymentsError && (
                  <BillingErrorState
                    error={payload.paymentsError}
                    fallbackTitle="Unable to Load Payments"
                    onRetry={state.refresh}
                  />
                )}
                <DataTable
                  columns={paymentColumns}
                  data={payload.payments}
                  keyExtractor={(row) => row.id}
                  emptyMessage="No payments found for this organization."
                  pagination={
                    payload.paymentsMeta
                      ? {
                          page: payload.paymentsMeta.page,
                          pageSize: payload.paymentsMeta.limit,
                          total: payload.paymentsMeta.total,
                          totalPages: payload.paymentsMeta.totalPages,
                          hasNextPage: payload.paymentsMeta.hasNextPage,
                          hasPrevPage: payload.paymentsMeta.hasPreviousPage,
                          onPageChange: setPaymentPage,
                        }
                      : undefined
                  }
                />
              </>
            )}
          </section>

          {/* Subscription History */}
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
              <History className="w-4 h-4 text-primary" aria-hidden="true" />
              Subscription Event History
            </h2>
            {payload.historyError && (
              <BillingErrorState
                error={payload.historyError}
                fallbackTitle="Unable to Load Subscription History"
                onRetry={state.refresh}
              />
            )}
            <DataTable
              columns={historyColumns}
              data={payload.history}
              keyExtractor={(row) => row.id}
              emptyMessage="No subscription lifecycle events recorded yet."
            />
          </section>

          <SubscriptionLifecycleActionsPanel
            tenantId={detail.tenantId}
            onMutated={state.refresh}
          />
        </div>
      )}
    </div>
  );
}
