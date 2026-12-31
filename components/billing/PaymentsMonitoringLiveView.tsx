"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ExternalLink, Eye, ShieldAlert } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { useOptionalPlatformAuth } from "@/components/providers/PlatformAuthContext";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { CardSkeleton, TableSkeleton } from "@/components/ui/LoadingSkeleton";
import { Modal } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import {
  useBillingPaymentDetail,
  useBillingPayments,
  useBillingReconciliation,
} from "@/hooks/useBillingData";
import {
  BILLING_CHECKOUT_INIT_STATES,
  BILLING_PAYMENT_OUTCOME_CLASSIFICATIONS,
  BILLING_PAYMENT_PROVIDERS,
  BILLING_PAYMENT_SORT_FIELDS,
  BILLING_PAYMENT_STATUSES,
  type BillingCheckoutInitState,
  type BillingPaymentOutcomeClassification,
  type BillingPaymentProvider,
  type BillingPaymentSortField,
  type BillingPaymentStatus,
  type BillingSortOrder,
} from "@/lib/api/billingContracts";
import {
  formatBillingDate,
  formatEnumLabel,
  formatOutcomeClassificationLabel,
  shortBillingId,
  summarizePaymentsPageCounts,
  toIsoBoundary,
  validateBillingCurrencyInput,
  validateBillingSearchInput,
  type PaymentListRowViewModel,
} from "@/lib/billing/billingMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import {
  BillingCountStatCard,
  BillingDetailRow,
  BillingReconciliationDisclaimer,
  BillingStatusBreakdownChips,
} from "./BillingOperationsShared";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
  BillingTenantIdentity,
} from "./BillingShared";
import {
  ManualBankSettlementAction,
  NonGatewayPaymentActionsBar,
} from "./actions/NonGatewayPaymentActionsPanels";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

function PaymentDetailModal({
  paymentId,
  onClose,
  onChanged,
}: {
  paymentId: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const detail = useBillingPaymentDetail(paymentId);
  const auth = useOptionalPlatformAuth();
  const canViewExceptionsPage = auth
    ? auth.canAccessRoute("/subscriptions/exceptions")
    : false;

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="xl"
      title={
        detail.data
          ? `Payment ${detail.data.payment.providerReference}`
          : "Payment Details"
      }
      description="Sanitized payment record from GET /api/platform/v1/billing/payments/:id"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="flex flex-wrap items-center gap-2">
            {detail.data && (
              <ManualBankSettlementAction
                paymentId={detail.data.payment.id}
                provider={detail.data.payment.provider}
                status={detail.data.payment.status}
                providerReference={detail.data.payment.providerReference}
                onSettled={() => {
                  detail.refresh();
                  onChanged?.();
                }}
              />
            )}
            {detail.data && canViewExceptionsPage && (
              <Link
                href={`/subscriptions/exceptions?sourceResourceType=platform_payment&sourceResourceId=${encodeURIComponent(
                  detail.data.payment.id
                )}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-muted/40 text-foreground text-xs font-semibold hover:bg-muted transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                View Exceptions
              </Link>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
          >
            Close
          </button>
        </div>
      }
    >
      {detail.status === "loading" || detail.status === "idle" ? (
        <div className="space-y-4" role="status" aria-label="Loading payment detail">
          <CardSkeleton />
          <TableSkeleton rows={3} cols={4} />
        </div>
      ) : detail.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Payment Detail Restricted"
          requiredPermissions={[
            BILLING_READ_PERMISSIONS.paymentDetail,
            BILLING_READ_PERMISSIONS.paymentsRouteExtraGate,
          ]}
        />
      ) : detail.status === "error" ||
        detail.status === "not_found" ||
        detail.status === "invalid_id" ||
        !detail.data ? (
        <BillingErrorState
          error={detail.error}
          fallbackTitle="Unable to Load Payment Detail"
          onRetry={detail.status === "error" ? detail.refresh : undefined}
        />
      ) : (
        <div className="space-y-5 text-xs">
          {/* Uncertain Payment Safety Callout */}
          {detail.data.payment.isUncertain && (
            <AlertBanner
              variant="warning"
              title="Uncertain Payment Outcome — Not a Confirmed Failure"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{detail.data.payment.displayState.description}</span>
              </div>
            </AlertBanner>
          )}

          {/* Sanitized Core Record & Linked Invoice */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="p-4 rounded-xl border border-border bg-muted/20 space-y-1.5">
              <div className="flex items-center justify-between gap-2 pb-1">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Payment Identity & Verification
                </h3>
                <BillingStatusBadge
                  display={detail.data.payment.displayState}
                  size="sm"
                />
              </div>
              <BillingDetailRow label="Payment ID">
                <span className="font-mono break-all">
                  {detail.data.payment.id}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Amount">
                <BillingCurrencyAmount
                  amount={detail.data.payment.amount}
                  showCodeBadge
                  className="font-bold"
                />
              </BillingDetailRow>
              <BillingDetailRow label="Provider">
                <span className="font-medium">
                  {formatEnumLabel(detail.data.payment.provider)}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Provider Reference">
                <span className="font-mono break-all">
                  {detail.data.payment.providerReference}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Transaction ID">
                <span className="font-mono break-all">
                  {detail.data.payment.providerTransactionId || "—"}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Backend Status">
                <span className="font-mono">{detail.data.payment.status}</span>
              </BillingDetailRow>
              <BillingDetailRow label="Outcome">
                <span className="font-medium">
                  {detail.data.payment.outcomeLabel}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Webhook Verified">
                <span>
                  {detail.data.payment.verifiedByWebhook ? "Yes" : "No"}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Verified At">
                <span className="font-mono">
                  {formatBillingDate(detail.data.payment.verifiedAt, true)}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Reconciled At">
                <span className="font-mono">
                  {formatBillingDate(detail.data.payment.reconciledAt, true)}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Created">
                <span className="font-mono text-muted-foreground">
                  {formatBillingDate(detail.data.payment.createdAt, true)}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Updated">
                <span className="font-mono text-muted-foreground">
                  {formatBillingDate(detail.data.payment.updatedAt, true)}
                </span>
              </BillingDetailRow>
              {detail.data.payment.failureCode && (
                <div className="pt-1.5 border-t border-border/60">
                  <BillingDetailRow label="Failure Code">
                    <span className="font-mono text-rose-700 dark:text-rose-300">
                      {detail.data.payment.failureCode}
                    </span>
                  </BillingDetailRow>
                </div>
              )}
              {detail.data.payment.failureReason && (
                <div className="pt-1.5 border-t border-border/60">
                  <span className="text-muted-foreground block mb-0.5">
                    {detail.data.payment.isUncertain
                      ? "Diagnostic Note (Outcome Unconfirmed)"
                      : "Failure Reason"}
                  </span>
                  <p className="text-foreground">
                    {detail.data.payment.failureReason}
                  </p>
                </div>
              )}
            </section>

            <section className="p-4 rounded-xl border border-border bg-muted/20 space-y-3">
              <div className="space-y-1.5">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Tenant Identity
                </h3>
                <div className="flex items-center justify-between gap-2">
                  <Link
                    href={`/organizations/${encodeURIComponent(
                      detail.data.organization.id
                    )}`}
                    className="font-bold text-foreground hover:text-primary hover:underline"
                  >
                    {detail.data.organization.name}
                  </Link>
                  <Badge
                    status={detail.data.organization.lifecycleStatus.toLowerCase()}
                    size="sm"
                  />
                </div>
                <p className="text-[11px] font-mono text-muted-foreground break-all">
                  {detail.data.organization.slug} • {detail.data.organization.id}
                </p>
              </div>

              <div className="pt-2 border-t border-border/60 space-y-1">
                <div className="flex items-center justify-between gap-2 pb-0.5">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Linked Invoice
                  </h3>
                  <BillingStatusBadge
                    display={detail.data.invoice.statusDisplay}
                    size="sm"
                  />
                </div>
                <BillingDetailRow label="Invoice #">
                  <span className="font-mono font-semibold">
                    {detail.data.invoice.invoiceNumber}
                  </span>
                </BillingDetailRow>
                <BillingDetailRow label="Invoice Total">
                  <BillingCurrencyAmount
                    amount={detail.data.invoice.total}
                    showCodeBadge
                  />
                </BillingDetailRow>
                <BillingDetailRow label="Paid">
                  <BillingCurrencyAmount
                    amount={detail.data.invoice.amountPaid}
                    tone="success"
                  />
                </BillingDetailRow>
                <BillingDetailRow label="Refunded">
                  <BillingCurrencyAmount
                    amount={detail.data.invoice.amountRefunded}
                  />
                </BillingDetailRow>
                <BillingDetailRow label="Credit Applied">
                  <BillingCurrencyAmount
                    amount={detail.data.invoice.creditApplied}
                  />
                </BillingDetailRow>
                <BillingDetailRow label="Balance Due">
                  <BillingCurrencyAmount
                    amount={detail.data.invoice.balanceDue}
                  />
                </BillingDetailRow>
                <BillingDetailRow label="Due Date">
                  <span className="font-mono">
                    {formatBillingDate(detail.data.invoice.dueAt)}
                  </span>
                </BillingDetailRow>
                <BillingDetailRow label="Issued / Paid">
                  <span className="font-mono text-muted-foreground">
                    {formatBillingDate(detail.data.invoice.issuedAt)} /{" "}
                    {formatBillingDate(detail.data.invoice.paidAt)}
                  </span>
                </BillingDetailRow>
              </div>

              <div className="pt-2 border-t border-border/60 space-y-1">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Lifecycle Summary (Sanitized)
                </h3>
                <BillingDetailRow label="Init State">
                  <span className="font-mono">
                    {detail.data.payment.initStateLabel || "—"}
                  </span>
                </BillingDetailRow>
                <BillingDetailRow label="Stale Flag">
                  <span>{detail.data.payment.isStale ? "Yes (Stale)" : "No"}</span>
                </BillingDetailRow>
                <BillingDetailRow label="Attempts">
                  <span className="font-mono">
                    {detail.data.payment.attemptCount}
                  </span>
                </BillingDetailRow>
                <BillingDetailRow label="Last Attempt">
                  <span className="font-mono text-muted-foreground">
                    {formatBillingDate(detail.data.payment.lastAttemptAt, true)}
                  </span>
                </BillingDetailRow>
                {detail.data.payment.lastErrorKind && (
                  <BillingDetailRow label="Diagnostic Kind">
                    <span className="font-mono">
                      {detail.data.payment.lastErrorKind}
                    </span>
                  </BillingDetailRow>
                )}
                {detail.data.payment.lastErrorCode && (
                  <BillingDetailRow label="Diagnostic Code">
                    <span className="font-mono">
                      {detail.data.payment.lastErrorCode}
                    </span>
                  </BillingDetailRow>
                )}
              </div>
            </section>
          </div>

          {/* Related Exceptions */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-foreground">
                Related Operational Exceptions (
                {detail.data.relatedExceptions.openCount} open)
              </h3>
              {detail.data.relatedExceptions.truncated && (
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  Showing first {detail.data.relatedExceptions.limit} records
                </span>
              )}
            </div>
            {detail.data.relatedExceptions.items.length === 0 ? (
              <p className="text-muted-foreground">
                No operational exceptions linked to this payment.
              </p>
            ) : (
              <div className="space-y-2">
                {detail.data.relatedExceptions.items.map((exc) => (
                  <div
                    key={exc.id}
                    className="p-3 rounded-lg border border-border bg-muted/20 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">
                        {exc.exceptionCode}: {exc.title}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={
                            exc.severity === "CRITICAL" || exc.severity === "HIGH"
                              ? "error"
                              : "warning"
                          }
                          size="sm"
                        >
                          {exc.severity}
                        </Badge>
                        <Badge status={exc.status.toLowerCase()} size="sm" />
                      </div>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {exc.description}
                    </p>
                    <p className="text-[10px] font-mono text-muted-foreground">
                      Category: {formatEnumLabel(exc.category)} • Created{" "}
                      {formatBillingDate(exc.createdAt, true)}
                      {exc.resolvedAt
                        ? ` • Resolved ${formatBillingDate(exc.resolvedAt, true)}`
                        : ""}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Sanitized Audit History */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-foreground">
                Audit History ({detail.data.auditHistory.items.length})
              </h3>
              {detail.data.auditHistory.truncated && (
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  Showing latest {detail.data.auditHistory.limit} events
                </span>
              )}
            </div>
            {detail.data.auditHistory.items.length === 0 ? (
              <p className="text-muted-foreground">
                No audit events returned for this payment.
              </p>
            ) : (
              <div className="overflow-x-auto border border-border rounded-lg">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border text-left text-muted-foreground">
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Action
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Outcome
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Actor Type
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold text-right">
                        Occurred At
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {detail.data.auditHistory.items.map((ev) => (
                      <tr key={ev.id}>
                        <td className="px-3 py-2 font-mono text-foreground">
                          {ev.action}
                        </td>
                        <td className="px-3 py-2">
                          <Badge status={ev.outcome.toLowerCase()} size="sm" />
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {formatEnumLabel(ev.actorType)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-muted-foreground whitespace-nowrap">
                          {formatBillingDate(ev.occurredAt, true)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}

export function PaymentsMonitoringLiveView() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [search, setSearch] = useState("");
  const [providerFilter, setProviderFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [outcomeFilter, setOutcomeFilter] = useState<string>("all");
  const [initStateFilter, setInitStateFilter] = useState<string>("all");
  const [currencyInput, setCurrencyInput] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [outcomeUnknownOnly, setOutcomeUnknownOnly] = useState(false);
  const [staleOnly, setStaleOnly] = useState(false);
  const [hasOpenExceptionOnly, setHasOpenExceptionOnly] = useState(false);
  const [sortBy, setSortBy] = useState<BillingPaymentSortField>("createdAt");
  const [sortOrder, setSortOrder] = useState<BillingSortOrder>("desc");
  const [selectedPaymentId, setSelectedPaymentId] = useState<string | null>(
    null
  );

  const currencyError = useMemo(
    () => validateBillingCurrencyInput(currencyInput),
    [currencyInput]
  );

  const validationError = useMemo(() => {
    const searchErr = validateBillingSearchInput(search, "payment");
    if (searchErr) return searchErr;
    if (currencyError) return currencyError;
    if (fromDate && toDate && fromDate > toDate) {
      return "Start date must be earlier than or equal to end date.";
    }
    return null;
  }, [search, currencyError, fromDate, toDate]);

  const query = useMemo(
    () => ({
      page,
      limit,
      sortBy,
      sortOrder,
      search: search.trim() || undefined,
      provider:
        providerFilter !== "all"
          ? (providerFilter as BillingPaymentProvider)
          : undefined,
      status:
        statusFilter !== "all"
          ? (statusFilter as BillingPaymentStatus)
          : undefined,
      outcomeClassification:
        outcomeFilter !== "all"
          ? (outcomeFilter as BillingPaymentOutcomeClassification)
          : undefined,
      initState:
        initStateFilter !== "all"
          ? (initStateFilter as BillingCheckoutInitState)
          : undefined,
      currency: currencyInput.trim().toUpperCase() || undefined,
      from: toIsoBoundary(fromDate, "start"),
      to: toIsoBoundary(toDate, "end"),
      outcomeUnknownOnly: outcomeUnknownOnly ? true : undefined,
      staleOnly: staleOnly ? true : undefined,
      hasOpenException: hasOpenExceptionOnly ? true : undefined,
    }),
    [
      page,
      limit,
      sortBy,
      sortOrder,
      search,
      providerFilter,
      statusFilter,
      outcomeFilter,
      initStateFilter,
      currencyInput,
      fromDate,
      toDate,
      outcomeUnknownOnly,
      staleOnly,
      hasOpenExceptionOnly,
    ]
  );

  const summaryQuery = useMemo(
    () => ({
      page: 1,
      limit: 1,
      provider:
        providerFilter !== "all"
          ? (providerFilter as BillingPaymentProvider)
          : undefined,
      currency: !currencyError
        ? currencyInput.trim().toUpperCase() || undefined
        : undefined,
    }),
    [providerFilter, currencyInput, currencyError]
  );

  const payments = useBillingPayments(query, validationError);
  const summary = useBillingReconciliation(
    summaryQuery,
    payments.permitted ? currencyError : null
  );

  const pageBreakdown = useMemo(
    () => summarizePaymentsPageCounts(payments.items),
    [payments.items]
  );

  const handleRefreshAll = () => {
    payments.refresh();
    if (summary.permitted) {
      summary.refresh();
    }
  };

  const hasNonSnapshotFilters =
    search.trim() !== "" ||
    statusFilter !== "all" ||
    outcomeFilter !== "all" ||
    initStateFilter !== "all" ||
    fromDate !== "" ||
    toDate !== "" ||
    outcomeUnknownOnly ||
    staleOnly ||
    hasOpenExceptionOnly;

  const hasActiveFilters =
    hasNonSnapshotFilters ||
    providerFilter !== "all" ||
    currencyInput.trim() !== "";

  const resetFilters = () => {
    setSearch("");
    setProviderFilter("all");
    setStatusFilter("all");
    setOutcomeFilter("all");
    setInitStateFilter("all");
    setCurrencyInput("");
    setFromDate("");
    setToDate("");
    setOutcomeUnknownOnly(false);
    setStaleOnly(false);
    setHasOpenExceptionOnly(false);
    setSortBy("createdAt");
    setSortOrder("desc");
    setPage(1);
  };

  const columns: Column<PaymentListRowViewModel>[] = [
    {
      key: "reference",
      header: "Provider Reference",
      render: (row) => (
        <div className="min-w-0">
          <span className="font-mono font-bold text-xs text-foreground block truncate">
            {row.providerReference}
          </span>
          <span className="text-[10px] font-mono text-muted-foreground block">
            {shortBillingId(row.id)} • Inv {row.invoiceNumber}
          </span>
        </div>
      ),
    },
    {
      key: "tenant",
      header: "Tenant",
      render: (row) => (
        <BillingTenantIdentity
          tenantId={row.tenantId}
          organizationName={row.organizationName}
          organizationSlug={row.organizationSlug}
        />
      ),
    },
    {
      key: "provider",
      header: "Provider",
      render: (row) => (
        <span className="text-xs font-medium text-foreground whitespace-nowrap">
          {formatEnumLabel(row.provider)}
        </span>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      render: (row) => (
        <BillingCurrencyAmount
          amount={row.amount}
          showCodeBadge
          className="text-xs font-bold"
        />
      ),
    },
    {
      key: "status",
      header: "Status & Outcome",
      render: (row) => (
        <div className="space-y-1">
          <BillingStatusBadge display={row.displayState} size="sm" />
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
            <span>{row.status}</span>
            {row.verifiedByWebhook && (
              <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                • Webhook
              </span>
            )}
            {row.hasOpenException && (
              <span className="text-amber-700 dark:text-amber-300 font-semibold">
                • {row.openExceptionCount} exception(s)
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "verification",
      header: "Verified / Reconciled",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5 whitespace-nowrap">
          <div>
            Ver: {row.verifiedAt ? formatBillingDate(row.verifiedAt, true) : "—"}
          </div>
          <div>
            Rec:{" "}
            {row.reconciledAt ? formatBillingDate(row.reconciledAt, true) : "—"}
          </div>
        </div>
      ),
    },
    {
      key: "timestamps",
      header: "Created / Updated",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5 whitespace-nowrap">
          <div>{formatBillingDate(row.createdAt, true)}</div>
          <div className="opacity-80">
            Upd: {formatBillingDate(row.updatedAt)}
          </div>
        </div>
      ),
    },
    {
      key: "actions",
      header: "Detail",
      align: "right",
      render: (row) => (
        <button
          type="button"
          onClick={() => setSelectedPaymentId(row.id)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          Inspect
        </button>
      ),
    },
  ];

  const effectiveTotalPages = payments.meta?.totalPages ?? 1;
  const clampedPage = Math.min(page, Math.max(1, effectiveTotalPages));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payment Operations & Read-Only Monitoring"
        description="Live payment lifecycle monitoring backed by GET /api/platform/v1/billing/payments, /:id, and currency-isolated reconciliation summaries. Strictly read-only."
        backUrl="/subscriptions"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API • Read-Only
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <NonGatewayPaymentActionsBar
        onChanged={() => {
          payments.refresh();
          summary.refresh();
        }}
      />

      <BillingReadOnlyNotice
        lastUpdatedAt={payments.lastUpdatedAt ?? summary.lastUpdatedAt}
        isRefreshing={payments.isRefreshing || summary.isRefreshing}
        onRefresh={payments.permitted ? handleRefreshAll : undefined}
        note="Allowlisted read-only DTOs only — raw gateway payloads, idempotency keys, request snapshots, checkout URLs, and recovery leases are never exposed. Zero payment mutation or retry actions exist in Phase 87V."
      />

      {!payments.permitted || payments.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Payment Directory Restricted"
          requiredPermissions={[
            BILLING_READ_PERMISSIONS.payments,
            BILLING_READ_PERMISSIONS.paymentsRouteExtraGate,
          ]}
        />
      ) : (
        <div className="space-y-4">
          {/* Filtered Payment List Total vs Point-in-Time Reconciliation Snapshot */}
          <section aria-label="Payment operational summary" className="space-y-3">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
              <div className="lg:col-span-3 flex flex-col">
                <BillingCountStatCard
                  label="Filtered Payment Total"
                  value={payments.meta?.total ?? null}
                  subtitle="Matches ALL active payment table filters (search, status, outcome, dates)"
                  tone="info"
                />
              </div>

              <div className="lg:col-span-9 rounded-xl border border-border bg-muted/20 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold uppercase tracking-wider text-foreground">
                      Reconciliation Snapshot Counts
                    </span>
                    <Badge variant="info" size="sm">
                      Snapshot • Provider &amp; Currency Only
                    </Badge>
                    {hasNonSnapshotFilters && (
                      <Badge variant="warning" size="sm">
                        Does not reflect search/status/date filters
                      </Badge>
                    )}
                  </div>
                  <span className="font-mono text-muted-foreground">
                    {summary.data
                      ? `Snapshot as of ${formatBillingDate(summary.data.asOf, true)}`
                      : summary.status === "loading"
                      ? "Loading snapshot…"
                      : "Snapshot unavailable"}
                    {" • "}
                    {providerFilter !== "all"
                      ? formatEnumLabel(providerFilter)
                      : "All providers"}
                    {currencyInput.trim() && !currencyError
                      ? ` / ${currencyInput.trim().toUpperCase()}`
                      : " / All currencies"}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                  <BillingCountStatCard
                    label="Failed (Snapshot)"
                    value={summary.data?.counts.failedPayments ?? null}
                    subtitle="Provider/currency scope"
                    tone={
                      (summary.data?.counts.failedPayments ?? 0) > 0
                        ? "error"
                        : "default"
                    }
                  />
                  <BillingCountStatCard
                    label="Pending (Snapshot)"
                    value={summary.data?.counts.pendingPayments ?? null}
                    subtitle="Awaiting settlement"
                    tone="info"
                  />
                  <BillingCountStatCard
                    label="Initiating (Snapshot)"
                    value={summary.data?.counts.initiatingPayments ?? null}
                    subtitle="Unconfirmed init"
                    tone="warning"
                  />
                  <BillingCountStatCard
                    label="Outcome Unknown"
                    value={summary.data?.counts.outcomeUnknownPayments ?? null}
                    subtitle="Uncertain snapshot"
                    tone={
                      (summary.data?.counts.outcomeUnknownPayments ?? 0) > 0
                        ? "warning"
                        : "default"
                    }
                  />
                  <BillingCountStatCard
                    label="Stale Initiating"
                    value={summary.data?.counts.stalePendingPayments ?? null}
                    subtitle="Past threshold snapshot"
                    tone={
                      (summary.data?.counts.stalePendingPayments ?? 0) > 0
                        ? "warning"
                        : "default"
                    }
                  />
                </div>
              </div>
            </div>

            {summary.status === "error" && (
              <AlertBanner
                variant="warning"
                title="Operational Summary Unavailable"
              >
                <p className="text-xs">
                  {summary.error?.message ||
                    "Could not load backend currency/provider summaries from GET /api/platform/v1/billing/reconciliation. Payment records remain available below."}
                </p>
              </AlertBanner>
            )}

            {summary.data && summary.data.byCurrency.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="font-semibold uppercase tracking-wider">
                    Backend Currency-Specific Snapshot Totals
                  </span>
                  <span className="font-mono">
                    Snapshot as of {formatBillingDate(summary.data.asOf, true)} • Scope:{" "}
                    {providerFilter !== "all"
                      ? formatEnumLabel(providerFilter)
                      : "All providers"}
                    {currencyInput.trim() && !currencyError
                      ? ` / ${currencyInput.trim().toUpperCase()}`
                      : " / All currencies"}
                  </span>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {summary.data.byCurrency.map((bucket) => (
                    <div
                      key={bucket.currency}
                      className="p-3.5 rounded-xl border border-border bg-card space-y-2 text-xs shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded font-mono font-bold text-[11px] bg-muted text-foreground border border-border">
                          {bucket.currency}
                        </span>
                        <span className="text-[11px] text-muted-foreground font-mono">
                          Matched: {bucket.counts.matchedPayments} • Unmatched:{" "}
                          {bucket.counts.unmatchedPayments} • Exceptions:{" "}
                          {bucket.counts.openPaymentExceptions}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-1">
                        <div>
                          <span className="text-[10px] uppercase text-muted-foreground block">
                            Settled (DB)
                          </span>
                          <BillingCurrencyAmount
                            amount={bucket.settledPaymentsTotal}
                            className="font-bold"
                            tone="success"
                          />
                        </div>
                        <div>
                          <span className="text-[10px] uppercase text-muted-foreground block">
                            Unmatched
                          </span>
                          <BillingCurrencyAmount
                            amount={bucket.unmatchedPaymentsTotal}
                            className="font-semibold"
                            tone="warning"
                          />
                        </div>
                        <div>
                          <span className="text-[10px] uppercase text-muted-foreground block">
                            Failed
                          </span>
                          <BillingCurrencyAmount
                            amount={bucket.failedPaymentsTotal}
                            className="font-semibold"
                            tone="error"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <BillingReconciliationDisclaimer
                  disclaimer={summary.data.disclaimer}
                />
              </div>
            )}
          </section>

          {pageBreakdown.uncertainCount > 0 && (
            <AlertBanner
              variant="warning"
              title={`${pageBreakdown.uncertainCount} Uncertain Payment State(s) on This Page`}
            >
              <div className="flex items-start gap-2">
                <ShieldAlert
                  className="w-4 h-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>
                  Records marked <strong>Outcome Unknown</strong> or{" "}
                  <strong>Stale Initiating</strong> represent unconfirmed
                  payment outcomes — never confirmed failures. Operational
                  recovery actions remain disabled in Phase 87V.
                </span>
              </div>
            </AlertBanner>
          )}

          {/* Page-scoped Status & Provider Count Breakdowns (no monetary aggregation) */}
          {payments.items.length > 0 && (
            <div className="p-3 rounded-xl border border-border bg-muted/20 space-y-2">
              <div className="text-[11px] font-semibold text-muted-foreground">
                Current Page Breakdown (counts only — {pageBreakdown.pageCount} of{" "}
                {payments.meta?.total ?? pageBreakdown.pageCount} matching records
                shown; financial totals are never computed from a filtered page)
              </div>
              <BillingStatusBreakdownChips
                title="By Status"
                items={pageBreakdown.byStatus.map((s) => ({
                  key: s.status,
                  label: s.label,
                  count: s.count,
                }))}
              />
              <BillingStatusBreakdownChips
                title="By Provider"
                items={pageBreakdown.byProvider.map((p) => ({
                  key: p.provider,
                  label: p.label,
                  count: p.count,
                }))}
              />
            </div>
          )}

          <div className="p-4 bg-card border border-border rounded-xl space-y-3 shadow-2xs">
            <SearchFilterBar
              searchQuery={search}
              onSearchChange={(val) => {
                setSearch(val);
                setPage(1);
              }}
              searchPlaceholder="Search by provider reference or UUID (no spaces)..."
              searchMaxLength={160}
              hasActiveFilters={hasActiveFilters}
              onReset={resetFilters}
              filters={[
                {
                  key: "provider",
                  label: "Filter by payment provider",
                  value: providerFilter,
                  onChange: (val) => {
                    setProviderFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Providers" },
                    ...BILLING_PAYMENT_PROVIDERS.map((prov) => ({
                      value: prov,
                      label: formatEnumLabel(prov),
                    })),
                  ],
                },
                {
                  key: "status",
                  label: "Filter by payment status",
                  value: statusFilter,
                  onChange: (val) => {
                    setStatusFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Statuses" },
                    ...BILLING_PAYMENT_STATUSES.map((st) => ({
                      value: st,
                      label: formatEnumLabel(st),
                    })),
                  ],
                },
                {
                  key: "outcome",
                  label: "Filter by outcome classification",
                  value: outcomeFilter,
                  onChange: (val) => {
                    setOutcomeFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Outcomes" },
                    ...BILLING_PAYMENT_OUTCOME_CLASSIFICATIONS.map((oc) => ({
                      value: oc,
                      label: formatOutcomeClassificationLabel(oc),
                    })),
                  ],
                },
                {
                  key: "sortBy",
                  label: "Sort payments by",
                  value: sortBy,
                  onChange: (val) => {
                    setSortBy(val as BillingPaymentSortField);
                    setPage(1);
                  },
                  options: BILLING_PAYMENT_SORT_FIELDS.map((field) => ({
                    value: field,
                    label: `Sort: ${formatEnumLabel(field)}`,
                  })),
                },
                {
                  key: "sortOrder",
                  label: "Sort direction",
                  value: sortOrder,
                  onChange: (val) => {
                    setSortOrder(val as BillingSortOrder);
                    setPage(1);
                  },
                  options: [
                    { value: "desc", label: "Newest / Highest" },
                    { value: "asc", label: "Oldest / Lowest" },
                  ],
                },
              ]}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-border/60 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Init State
                </span>
                <select
                  aria-label="Filter by checkout initialization state"
                  value={initStateFilter}
                  onChange={(e) => {
                    setInitStateFilter(e.target.value);
                    setPage(1);
                  }}
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                >
                  <option value="all">All Init States</option>
                  {BILLING_CHECKOUT_INIT_STATES.map((st) => (
                    <option key={st} value={st}>
                      {formatEnumLabel(st)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Currency (ISO-4217)
                </span>
                <input
                  type="text"
                  value={currencyInput}
                  maxLength={3}
                  onChange={(e) => {
                    setCurrencyInput(e.target.value.toUpperCase());
                    setPage(1);
                  }}
                  placeholder="e.g. NGN, USD, GBP"
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground font-mono uppercase placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Created From
                </span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    setPage(1);
                  }}
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Created To
                </span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setPage(1);
                  }}
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-muted-foreground">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={outcomeUnknownOnly}
                  onChange={(e) => {
                    setOutcomeUnknownOnly(e.target.checked);
                    setPage(1);
                  }}
                  className="rounded border-border"
                />
                <span>Outcome Unknown only</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={staleOnly}
                  onChange={(e) => {
                    setStaleOnly(e.target.checked);
                    setPage(1);
                  }}
                  className="rounded border-border"
                />
                <span>Stale Initiating / Unknown only</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasOpenExceptionOnly}
                  onChange={(e) => {
                    setHasOpenExceptionOnly(e.target.checked);
                    setPage(1);
                  }}
                  className="rounded border-border"
                />
                <span>Has open exception</span>
              </label>
            </div>
          </div>

          {payments.status === "error" && (
            <BillingErrorState
              error={payments.error}
              fallbackTitle="Unable to Load Payments"
              onRetry={payments.refresh}
            />
          )}

          <DataTable
            columns={columns}
            data={payments.items}
            keyExtractor={(row) => row.id}
            isLoading={payments.status === "loading"}
            emptyMessage={
              hasActiveFilters
                ? "No payment records match the active filters."
                : "No payment records exist yet."
            }
            emptyAction={
              hasActiveFilters ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
                >
                  Clear Filters
                </button>
              ) : undefined
            }
            pagination={
              payments.meta
                ? {
                    page: clampedPage,
                    pageSize: limit,
                    total: payments.meta.total,
                    totalPages: payments.meta.totalPages,
                    hasNextPage: payments.meta.hasNextPage,
                    hasPrevPage: payments.meta.hasPreviousPage,
                    pageSizeOptions: PAGE_SIZE_OPTIONS,
                    disabled: payments.isRefreshing,
                    onPageChange: (nextPage) => setPage(nextPage),
                    onPageSizeChange: (nextSize) => {
                      setLimit(nextSize);
                      setPage(1);
                    },
                  }
                : undefined
            }
          />
        </div>
      )}

      {selectedPaymentId && (
        <PaymentDetailModal
          paymentId={selectedPaymentId}
          onClose={() => setSelectedPaymentId(null)}
          onChanged={() => {
            payments.refresh();
            summary.refresh();
          }}
        />
      )}
    </div>
  );
}
