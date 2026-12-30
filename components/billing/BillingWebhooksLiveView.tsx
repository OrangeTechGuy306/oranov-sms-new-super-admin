"use client";

import React, { useMemo, useState } from "react";
import { Eye, Info } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { Modal } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { useBillingWebhooks } from "@/hooks/useBillingData";
import {
  BILLING_PAYMENT_PROVIDERS,
  BILLING_WEBHOOK_PROCESSING_STATUSES,
  BILLING_WEBHOOK_SORT_FIELDS,
  type BillingPaymentProvider,
  type BillingSortOrder,
  type BillingWebhookProcessingStatus,
  type BillingWebhookSortField,
} from "@/lib/api/billingContracts";
import {
  formatBillingDate,
  formatEnumLabel,
  shortBillingId,
  toIsoBoundary,
} from "@/lib/billing/billingMapper";
import {
  validateBillingRefTokenInput,
  type WebhookEventRowViewModel,
} from "@/lib/billing/billingOperationsMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import { BillingDetailRow } from "./BillingOperationsShared";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
} from "./BillingShared";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

function WebhookDetailModal({
  event,
  onClose,
}: {
  event: WebhookEventRowViewModel;
  onClose: () => void;
}) {
  return (
    <Modal
      isOpen
      onClose={onClose}
      size="lg"
      title={`Webhook Event ${event.externalEventId}`}
      description="Allowlisted read-only webhook log entry — raw payload, payloadHash, signing headers, and stack traces are never fetched or displayed."
      footer={
        <div className="flex justify-end">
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
      <div className="space-y-4 text-xs">
        <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-1">
          <div className="flex items-center justify-between gap-2 pb-1.5">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Event Identity & Outcome
            </h3>
            <BillingStatusBadge display={event.statusDisplay} size="sm" />
          </div>
          <BillingDetailRow label="Event ID">
            <span className="font-mono break-all">{event.id}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Provider">
            <span>{formatEnumLabel(event.provider)}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Provider Event ID">
            <span className="font-mono break-all">{event.externalEventId}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Event Type">
            <span className="font-mono break-all">{event.eventType}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Provider Reference">
            <span className="font-mono break-all">
              {event.providerReference || "—"}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Signature Valid">
            <Badge
              variant={event.signatureValid ? "success" : "error"}
              size="sm"
            >
              {event.signatureValid ? "Valid" : "Invalid"}
            </Badge>
          </BillingDetailRow>
          <BillingDetailRow label="Processing Status">
            <span className="font-mono">
              {event.processingStatus || "Unavailable (not returned)"}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Outcome Classification">
            <span>{event.outcomeLabel}</span>
          </BillingDetailRow>
          <BillingDetailRow label="Retry Count">
            <span className="text-muted-foreground">Not exposed by API</span>
          </BillingDetailRow>
          <BillingDetailRow label="Duplicate Flag">
            <span className="text-muted-foreground">Not exposed by API</span>
          </BillingDetailRow>
          <BillingDetailRow label="Received At">
            <span className="font-mono">
              {formatBillingDate(event.receivedAt, true)}
            </span>
          </BillingDetailRow>
          <BillingDetailRow label="Processed At">
            <span className="font-mono">
              {formatBillingDate(event.processedAt, true)}
            </span>
          </BillingDetailRow>
          {event.errorClassification && (
            <BillingDetailRow label="Operational Classification">
              <Badge variant={event.errorClassification.variant} size="sm">
                {event.errorClassification.label}
              </Badge>
            </BillingDetailRow>
          )}
          {event.safeErrorMessage && (
            <div className="pt-2 border-t border-border/60">
              <span className="text-muted-foreground block mb-0.5">
                Safe Diagnostic Message
              </span>
              <p className="text-foreground break-words">
                {event.safeErrorMessage}
              </p>
            </div>
          )}
        </div>

        <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-1">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground pb-1">
            Associated Payment
          </h3>
          {event.relatedPayment ? (
            <>
              <BillingDetailRow label="Payment ID">
                <span className="font-mono break-all">
                  {event.relatedPayment.id}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Payment Reference">
                <span className="font-mono break-all">
                  {event.relatedPayment.providerReference}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Payment Status">
                <span className="font-mono">{event.relatedPayment.status}</span>
              </BillingDetailRow>
              <BillingDetailRow label="Amount">
                <BillingCurrencyAmount
                  amount={event.relatedPayment.amount}
                  showCodeBadge
                  className="font-bold"
                />
              </BillingDetailRow>
            </>
          ) : (
            <p className="text-muted-foreground">
              No matching internal payment record associated with this webhook event.
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function BillingWebhooksLiveView() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [search, setSearch] = useState("");
  const [providerFilter, setProviderFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [eventTypeInput, setEventTypeInput] = useState("");
  const [signatureFilter, setSignatureFilter] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<BillingWebhookSortField>("receivedAt");
  const [sortOrder, setSortOrder] = useState<BillingSortOrder>("desc");
  const [selectedEvent, setSelectedEvent] =
    useState<WebhookEventRowViewModel | null>(null);

  const validationError = useMemo(() => {
    const searchErr = validateBillingRefTokenInput(search, "Search");
    if (searchErr) return searchErr;
    const typeErr = validateBillingRefTokenInput(eventTypeInput, "Event type");
    if (typeErr) return typeErr;
    if (fromDate && toDate && fromDate > toDate) {
      return "Start date must be earlier than or equal to end date.";
    }
    return null;
  }, [search, eventTypeInput, fromDate, toDate]);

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
      processingStatus:
        statusFilter !== "all"
          ? (statusFilter as BillingWebhookProcessingStatus)
          : undefined,
      eventType: eventTypeInput.trim() || undefined,
      signatureValid:
        signatureFilter === "valid"
          ? true
          : signatureFilter === "invalid"
          ? false
          : undefined,
      from: toIsoBoundary(fromDate, "start"),
      to: toIsoBoundary(toDate, "end"),
    }),
    [
      page,
      limit,
      sortBy,
      sortOrder,
      search,
      providerFilter,
      statusFilter,
      eventTypeInput,
      signatureFilter,
      fromDate,
      toDate,
    ]
  );

  const webhooks = useBillingWebhooks(query, validationError);

  const hasActiveFilters =
    search.trim() !== "" ||
    providerFilter !== "all" ||
    statusFilter !== "all" ||
    eventTypeInput.trim() !== "" ||
    signatureFilter !== "all" ||
    fromDate !== "" ||
    toDate !== "";

  const resetFilters = () => {
    setSearch("");
    setProviderFilter("all");
    setStatusFilter("all");
    setEventTypeInput("");
    setSignatureFilter("all");
    setFromDate("");
    setToDate("");
    setSortBy("receivedAt");
    setSortOrder("desc");
    setPage(1);
  };

  const columns: Column<WebhookEventRowViewModel>[] = [
    {
      key: "event",
      header: "Event Identity",
      render: (row) => (
        <div className="min-w-0">
          <span className="font-mono font-bold text-xs text-foreground block truncate">
            {row.externalEventId}
          </span>
          <span className="text-[10px] font-mono text-muted-foreground block">
            {shortBillingId(row.id)} • {row.eventType}
          </span>
        </div>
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
      key: "status",
      header: "Processing Status",
      render: (row) => (
        <div className="space-y-1">
          <BillingStatusBadge display={row.statusDisplay} size="sm" />
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
            <span>{row.outcomeLabel}</span>
            {!row.signatureValid && (
              <span className="text-rose-700 dark:text-rose-300 font-semibold">
                • Invalid signature
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "payment",
      header: "Associated Reference",
      render: (row) =>
        row.relatedPayment ? (
          <div className="space-y-0.5 text-xs">
            <span className="font-mono font-semibold text-foreground block truncate">
              {row.relatedPayment.providerReference}
            </span>
            <BillingCurrencyAmount
              amount={row.relatedPayment.amount}
              showCodeBadge
              className="text-[11px]"
            />
          </div>
        ) : (
          <span className="font-mono text-xs text-muted-foreground">
            {row.providerReference || "—"}
          </span>
        ),
    },
    {
      key: "diagnostic",
      header: "Error Classification",
      render: (row) =>
        row.errorClassification ? (
          <Badge variant={row.errorClassification.variant} size="sm">
            {row.errorClassification.label}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      key: "timestamps",
      header: "Received / Processed",
      render: (row) => (
        <div className="text-[11px] font-mono text-muted-foreground space-y-0.5 whitespace-nowrap">
          <div>Rcv: {formatBillingDate(row.receivedAt, true)}</div>
          <div>
            Prc: {row.processedAt ? formatBillingDate(row.processedAt, true) : "—"}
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
          onClick={() => setSelectedEvent(row)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          Inspect
        </button>
      ),
    },
  ];

  const effectiveTotalPages = webhooks.meta?.totalPages ?? 1;
  const clampedPage = Math.min(page, Math.max(1, effectiveTotalPages));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing Webhook Monitoring"
        description="Read-only delivery and processing history from GET /api/platform/v1/billing/webhooks. Raw payloads, hashes, and signing headers are never fetched or displayed."
        backUrl="/subscriptions/payments"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API • Read-Only
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <BillingReadOnlyNotice
        lastUpdatedAt={webhooks.lastUpdatedAt}
        isRefreshing={webhooks.isRefreshing}
        onRefresh={webhooks.permitted ? webhooks.refresh : undefined}
        note="Explicit allowlisted column projection only — raw webhook payloads, payload hashes, signatures, signing headers, and stack traces are never exposed."
      />

      {!webhooks.permitted || webhooks.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Webhook Log Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.webhooks]}
        />
      ) : (
        <div className="space-y-4">
          <AlertBanner
            variant="info"
            title="Verified Backend Field Availability"
          >
            <div className="flex items-start gap-2 text-xs">
              <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                The backend table <code>platform_billing_webhook_events</code>{" "}
                does not store or filter by <strong>retryCount</strong> or{" "}
                <strong>duplicate</strong> flags, so those controls are omitted
                rather than fabricated. Events whose processingStatus is absent
                (such as duplicate ingestion responses) are never classified as
                failures.
              </span>
            </div>
          </AlertBanner>

          <div className="p-4 bg-card border border-border rounded-xl space-y-3 shadow-2xs">
            <SearchFilterBar
              searchQuery={search}
              onSearchChange={(val) => {
                setSearch(val);
                setPage(1);
              }}
              searchPlaceholder="Search by event ID, provider reference, or event type prefix..."
              searchMaxLength={160}
              hasActiveFilters={hasActiveFilters}
              onReset={resetFilters}
              filters={[
                {
                  key: "provider",
                  label: "Filter by webhook provider",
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
                  key: "processingStatus",
                  label: "Filter by processing status",
                  value: statusFilter,
                  onChange: (val) => {
                    setStatusFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Processing Statuses" },
                    ...BILLING_WEBHOOK_PROCESSING_STATUSES.map((st) => ({
                      value: st,
                      label: formatEnumLabel(st),
                    })),
                  ],
                },
                {
                  key: "signatureValid",
                  label: "Filter by signature validity",
                  value: signatureFilter,
                  onChange: (val) => {
                    setSignatureFilter(val);
                    setPage(1);
                  },
                  options: [
                    { value: "all", label: "All Signatures" },
                    { value: "valid", label: "Signature Valid" },
                    { value: "invalid", label: "Signature Invalid" },
                  ],
                },
                {
                  key: "sortBy",
                  label: "Sort webhook events by",
                  value: sortBy,
                  onChange: (val) => {
                    setSortBy(val as BillingWebhookSortField);
                    setPage(1);
                  },
                  options: BILLING_WEBHOOK_SORT_FIELDS.map((field) => ({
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
                    { value: "desc", label: "Newest First" },
                    { value: "asc", label: "Oldest First" },
                  ],
                },
              ]}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-border/60 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Event Type (exact)
                </span>
                <input
                  type="text"
                  value={eventTypeInput}
                  maxLength={160}
                  onChange={(e) => {
                    setEventTypeInput(e.target.value);
                    setPage(1);
                  }}
                  placeholder="e.g. charge.success"
                  className="w-full px-2.5 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground font-mono placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Received From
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
                  Received To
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
          </div>

          {webhooks.status === "error" && (
            <BillingErrorState
              error={webhooks.error}
              fallbackTitle="Unable to Load Billing Webhooks"
              onRetry={webhooks.refresh}
            />
          )}

          <DataTable
            columns={columns}
            data={webhooks.items}
            keyExtractor={(row) => row.id}
            isLoading={webhooks.status === "loading"}
            emptyMessage={
              hasActiveFilters
                ? "No webhook events match the active filters."
                : "No billing webhook events recorded yet."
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
              webhooks.meta
                ? {
                    page: clampedPage,
                    pageSize: limit,
                    total: webhooks.meta.total,
                    totalPages: webhooks.meta.totalPages,
                    hasNextPage: webhooks.meta.hasNextPage,
                    hasPrevPage: webhooks.meta.hasPreviousPage,
                    pageSizeOptions: PAGE_SIZE_OPTIONS,
                    disabled: webhooks.isRefreshing,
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

      {selectedEvent && (
        <WebhookDetailModal
          event={selectedEvent}
          onClose={() => setSelectedEvent(null)}
        />
      )}
    </div>
  );
}
