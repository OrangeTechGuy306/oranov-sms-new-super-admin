"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, MailWarning, RefreshCw, Shield } from "lucide-react";
import { buildAuditLogsHref } from "@/lib/audit/auditManagement";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import {
  platformBillingApi,
  type BillingNotificationOutboxDto,
} from "@/lib/api/platformBillingApi";
import {
  platformService,
} from "@/lib/api/platformService";
import type { PlatformAuditLogItemDto } from "@/lib/api/contracts";
import { formatBillingDate, formatEnumLabel } from "@/lib/billing/billingMapper";
import {
  BILLING_MUTATION_PERMISSIONS,
  SA07_NOTIFICATION_STATUSES,
  canRequeueNotificationStatus,
  resolveLogicalIdempotencyKey,
  sanitizeBillingMutationError,
  type IdempotencyDraftState,
  type SanitizedBillingMutationError,
} from "@/lib/billing/billingManagement";
import {
  BillingActionErrorBanner,
  BillingActionSuccessBanner,
} from "./BillingActionErrorBanner";

// ─── Billing Notification Outbox & Safe Requeue Panel ────────────────────────

export function BillingNotificationOutboxPanel() {
  const { can } = usePlatformAuth();
  const canRead = can(BILLING_MUTATION_PERMISSIONS.subscriptionsRead);
  const canRequeue = can(BILLING_MUTATION_PERMISSIONS.paymentsManage);

  const [items, setItems] = useState<BillingNotificationOutboxDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selected, setSelected] =
    useState<BillingNotificationOutboxDto | null>(null);
  const [reason, setReason] = useState("");
  const [confirmDuplicateRisk, setConfirmDuplicateRisk] = useState(false);
  const [overrideEmail, setOverrideEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] =
    useState<SanitizedBillingMutationError | null>(null);
  const [success, setSuccess] = useState<{
    message: string;
    replayed: boolean;
  } | null>(null);

  const lockRef = useRef(false);
  const idemRef = useRef<IdempotencyDraftState | null>(null);

  const loadOutbox = async () => {
    if (!canRead) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await platformBillingApi.listBillingNotificationOutbox(
        {
          page,
          limit: 20,
          ...(statusFilter !== "all"
            ? {
                status: statusFilter as (typeof SA07_NOTIFICATION_STATUSES)[number],
              }
            : {}),
        },
        { suppressForbiddenHandler: true }
      );
      setItems(res.data.items);
      setTotalPages(res.data.meta.totalPages);
      setTotal(res.data.meta.total);
    } catch (err) {
      setLoadError(
        sanitizeBillingMutationError(
          err,
          "Unable to load billing notification outbox."
        ).message
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!canRead) return;
    let active = true;
    const targetPage = page;
    const targetStatus = statusFilter;
    platformBillingApi
      .listBillingNotificationOutbox(
        {
          page: targetPage,
          limit: 20,
          ...(targetStatus !== "all"
            ? {
                status: targetStatus as (typeof SA07_NOTIFICATION_STATUSES)[number],
              }
            : {}),
        },
        { suppressForbiddenHandler: true }
      )
      .then((res) => {
        if (!active) return;
        setItems(res.data.items);
        setTotalPages(res.data.meta.totalPages);
        setTotal(res.data.meta.total);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(
          sanitizeBillingMutationError(
            err,
            "Unable to load billing notification outbox."
          ).message
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, statusFilter, canRead]);

  if (!canRead) return null;

  const handleRequeue = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selected || lockRef.current) return;
    setActionError(null);
    if (
      selected.status === "AMBIGUOUS_OUTCOME" &&
      !confirmDuplicateRisk
    ) {
      setActionError(
        sanitizeBillingMutationError(
          new Error(
            "Acknowledge duplicate-email risk before requeuing an AMBIGUOUS_OUTCOME notification."
          )
        )
      );
      return;
    }

    const payload = {
      reason: reason.trim(),
      confirmDuplicateRisk,
      ...(overrideEmail.trim()
        ? { overrideRecipientEmail: overrideEmail.trim().toLowerCase() }
        : {}),
    };
    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify({ id: selected.id, ...payload }),
      "sa07-requeue"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformBillingApi.requeueBillingNotification(
        selected.id,
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      setSuccess({
        message: `Notification ${res.data.notification.id.slice(0, 8)}… placed back into ${res.data.notification.status}. Email delivery is NOT confirmed from this action.`,
        replayed: res.idempotentReplay,
      });
      idemRef.current = null;
      setSelected(null);
      setReason("");
      setConfirmDuplicateRisk(false);
      setOverrideEmail("");
      await loadOutbox();
    } catch (err) {
      setActionError(
        sanitizeBillingMutationError(
          err,
          "Unable to requeue billing notification."
        )
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <section className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-2xs text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
        <div>
          <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
            <MailWarning className="w-4 h-4 text-primary" aria-hidden="true" />
            Billing Notification Outbox
          </h2>
          <p className="text-[11px] text-muted-foreground">
            <code className="font-mono">GET /api/platform/v1/billing/notifications/outbox</code> — requeuing schedules a row for retry in PostgreSQL only; external email delivery is not verified (TD-SA07-005).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter notification outbox status"
            className="px-2.5 py-1 rounded-lg border border-border bg-background text-xs"
          >
            <option value="all">All Statuses</option>
            {SA07_NOTIFICATION_STATUSES.map((st) => (
              <option key={st} value={st}>
                {formatEnumLabel(st)}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadOutbox()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted font-semibold"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>
      </div>

      {success && (
        <BillingActionSuccessBanner
          title="Notification Requeued"
          message={success.message}
          idempotentReplay={success.replayed}
          onDismiss={() => setSuccess(null)}
        />
      )}

      {loadError && (
        <AlertBanner variant="error" title="Outbox Unavailable">
          {loadError}
        </AlertBanner>
      )}

      <div className="overflow-x-auto border border-border rounded-lg">
        <table className="w-full border-collapse">
          <thead>
            <tr className="bg-muted/40 border-b border-border text-left text-muted-foreground">
              <th className="px-3 py-2 font-semibold">Type / Subject</th>
              <th className="px-3 py-2 font-semibold">Recipient</th>
              <th className="px-3 py-2 font-semibold">Status</th>
              <th className="px-3 py-2 font-semibold">Attempts</th>
              <th className="px-3 py-2 font-semibold">Next / Updated</th>
              <th className="px-3 py-2 font-semibold text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-muted-foreground">
                  Loading outbox records…
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-muted-foreground">
                  No billing notification outbox records found.
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const requeueable =
                  canRequeue && canRequeueNotificationStatus(item.status);
                return (
                  <tr key={item.id}>
                    <td className="px-3 py-2">
                      <span className="font-mono font-semibold text-foreground block">
                        {item.notificationType}
                      </span>
                      <span className="text-[11px] text-muted-foreground block truncate max-w-xs">
                        {item.subject}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-mono text-muted-foreground">
                      {item.recipientMasked || "—"}
                    </td>
                    <td className="px-3 py-2">
                      <Badge status={item.status.toLowerCase()} size="sm" />
                    </td>
                    <td className="px-3 py-2 font-mono">
                      {item.attemptCount} / {item.maxAttempts}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                      {formatBillingDate(item.updatedAt, true)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {requeueable ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelected(item);
                            setReason("");
                            setConfirmDuplicateRisk(false);
                            setOverrideEmail("");
                            setActionError(null);
                            idemRef.current = null;
                          }}
                          className="px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted font-semibold"
                        >
                          Requeue
                        </button>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {total > 0 && (
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>
            Page {page} of {totalPages} • {total} record(s)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded border border-border disabled:opacity-45"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded border border-border disabled:opacity-45"
            >
              Next
            </button>
          </div>
        </div>
      )}

      <Modal
        isOpen={Boolean(selected)}
        onClose={() => {
          if (!submitting) setSelected(null);
        }}
        size="md"
        title="Requeue Billing Notification"
        description="POST /api/platform/v1/billing/notifications/outbox/:id/requeue — requires Idempotency-Key."
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setSelected(null)}
              className="px-3.5 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting || reason.trim().length < 5}
              onClick={() => void handleRequeue()}
              className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50"
            >
              {submitting ? "Requeuing…" : "Confirm Requeue"}
            </button>
          </div>
        }
      >
        <form onSubmit={(e) => void handleRequeue(e)} className="space-y-3 text-xs">
          <BillingActionErrorBanner
            error={actionError}
            onVerifyState={() => void loadOutbox()}
          />
          {selected?.status === "AMBIGUOUS_OUTCOME" && (
            <label className="flex items-start gap-2 p-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmDuplicateRisk}
                onChange={(e) => setConfirmDuplicateRisk(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I acknowledge that an <strong>AMBIGUOUS_OUTCOME</strong>{" "}
                notification may already have been delivered and requeuing risks
                a duplicate email.
              </span>
            </label>
          )}
          <label className="space-y-1 block">
            <span className="font-semibold">Reason (5–500 chars) *</span>
            <textarea
              required
              minLength={5}
              maxLength={500}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
            />
          </label>
          <label className="space-y-1 block">
            <span className="font-semibold">
              Override Recipient Email (optional)
            </span>
            <input
              type="email"
              value={overrideEmail}
              onChange={(e) => setOverrideEmail(e.target.value)}
              placeholder="Leave blank to keep stored recipient"
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
            />
          </label>
        </form>
      </Modal>
    </section>
  );
}

// ─── Read-Only Scoped Financial Audit Trail Panel ────────────────────────────

const FINANCIAL_RESOURCE_TYPES = [
  "tenant_subscription",
  "platform_invoice",
  "platform_payment",
  "platform_refund",
  "platform_billing_adjustment",
  "platform_credit_note",
] as const;

export function FinancialAuditTrailPanel({
  tenantId,
  defaultResourceType = "tenant_subscription",
  title = "Financial Audit History (Read-Only)",
}: {
  tenantId?: string;
  defaultResourceType?: (typeof FINANCIAL_RESOURCE_TYPES)[number];
  title?: string;
}) {
  const { can } = usePlatformAuth();
  const canReadAudit = can(BILLING_MUTATION_PERMISSIONS.auditRead);

  const [resourceType, setResourceType] =
    useState<(typeof FINANCIAL_RESOURCE_TYPES)[number]>(defaultResourceType);
  const [items, setItems] = useState<PlatformAuditLogItemDto[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAudit = async () => {
    if (!canReadAudit) return;
    setLoading(true);
    setError(null);
    try {
      const res = await platformService.listAuditLogs(
        {
          page,
          limit: 20,
          resourceType,
          ...(tenantId ? { tenantId } : {}),
        },
        { suppressForbiddenHandler: true }
      );
      setItems(res.data.items);
    } catch (err) {
      setError(
        sanitizeBillingMutationError(
          err,
          "Unable to load financial audit history."
        ).message
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!canReadAudit) return;
    let active = true;
    platformService
      .listAuditLogs(
        {
          page,
          limit: 20,
          resourceType,
          ...(tenantId ? { tenantId } : {}),
        },
        { suppressForbiddenHandler: true }
      )
      .then((res) => {
        if (!active) return;
        setItems(res.data.items);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          sanitizeBillingMutationError(
            err,
            "Unable to load financial audit history."
          ).message
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, resourceType, tenantId, canReadAudit]);

  if (!canReadAudit) return null;

  return (
    <section className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
        <div>
          <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
            <Shield className="w-4 h-4 text-primary" aria-hidden="true" />
            {title}
          </h2>
          <p className="text-[11px] text-muted-foreground">
            Backed by <code className="font-mono">GET /api/platform/v1/audit/logs</code>{" "}
            (server omits total count — TD-SA07-004).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={resourceType}
            onChange={(e) => {
              setResourceType(
                e.target.value as (typeof FINANCIAL_RESOURCE_TYPES)[number]
              );
              setPage(1);
            }}
            aria-label="Filter financial audit resource type"
            className="px-2.5 py-1 rounded-lg border border-border bg-background text-xs font-mono"
          >
            {FINANCIAL_RESOURCE_TYPES.map((rt) => (
              <option key={rt} value={rt}>
                {rt}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadAudit()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted font-semibold"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh
          </button>
          <Link
            href={buildAuditLogsHref({
              resourceType,
              tenantId: tenantId ?? null,
            })}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted font-semibold text-primary"
          >
            Audit Logs
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {error && (
        <AlertBanner variant="error" title="Audit History Unavailable">
          {error}
        </AlertBanner>
      )}

      <div className="overflow-x-auto border border-border rounded-lg">
        <table className="w-full border-collapse">
          <thead>
            <tr className="bg-muted/40 border-b border-border text-left text-muted-foreground">
              <th className="px-3 py-2 font-semibold">Action</th>
              <th className="px-3 py-2 font-semibold">Outcome</th>
              <th className="px-3 py-2 font-semibold">Actor</th>
              <th className="px-3 py-2 font-semibold">Target</th>
              <th className="px-3 py-2 font-semibold text-right">Occurred</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-muted-foreground">
                  Loading audit records…
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-muted-foreground">
                  No matching audit events returned for page {page}.
                </td>
              </tr>
            ) : (
              items.map((ev) => (
                <tr key={ev.id}>
                  <td className="px-3 py-2 font-mono font-semibold text-foreground">
                    {ev.action}
                  </td>
                  <td className="px-3 py-2">
                    <Badge
                      variant={
                        ev.outcome === "SUCCESS" ? "success" : "warning"
                      }
                      size="sm"
                    >
                      {ev.outcome}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 font-mono text-muted-foreground">
                    {ev.actorType}
                    {ev.actorId ? ` (${ev.actorId.slice(0, 8)}…)` : ""}
                  </td>
                  <td className="px-3 py-2 font-mono text-muted-foreground">
                    {ev.resourceId ? `${ev.resourceId.slice(0, 8)}…` : "—"}
                  </td>
                  <td className="px-3 py-2 font-mono text-right text-muted-foreground">
                    {formatBillingDate(ev.occurredAt, true)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>Page {page} (total count omitted by backend)</span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-2.5 py-1 rounded border border-border disabled:opacity-45"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={items.length < 20 || loading}
            onClick={() => setPage((p) => p + 1)}
            className="px-2.5 py-1 rounded border border-border disabled:opacity-45"
          >
            Next
          </button>
        </div>
      </div>
    </section>
  );
}
