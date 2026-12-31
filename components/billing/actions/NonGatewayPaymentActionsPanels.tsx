"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, Banknote, CheckSquare, ShieldOff } from "lucide-react";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Modal } from "@/components/ui/Modal";
import { billingApi } from "@/lib/api/billingApi";
import { platformBillingApi } from "@/lib/api/platformBillingApi";
import { platformQueryInvalidator, platformQueryKeys } from "@/lib/api/queryUtils";
import { formatBillingAmount } from "@/lib/billing/billingMapper";
import {
  BILLING_MUTATION_PERMISSIONS,
  NON_GATEWAY_PAYMENT_PROVIDERS,
  formatMinorToMajorInput,
  isNonGatewayProvider,
  normalizeManualBankReference,
  parsePositiveMajorToMinorUnits,
  resolveLogicalIdempotencyKey,
  sanitizeBillingMutationError,
  type IdempotencyDraftState,
  type NonGatewayPaymentProvider,
  type SanitizedBillingMutationError,
} from "@/lib/billing/billingManagement";
import {
  BillingActionErrorBanner,
  BillingActionSuccessBanner,
} from "./BillingActionErrorBanner";

function invalidatePaymentsAndInvoices(): void {
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.payments.all);
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.invoices.all);
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.reconciliation.all);
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.dunning.all);
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.overview());
  platformQueryInvalidator.invalidate(platformQueryKeys.overview());
}

export function NonGatewayPaymentActionsBar({
  defaultInvoiceId = "",
  onChanged,
}: {
  defaultInvoiceId?: string;
  onChanged?: () => void;
}) {
  const { can } = usePlatformAuth();
  const canManagePayments = can(BILLING_MUTATION_PERMISSIONS.paymentsManage);

  const [showRecord, setShowRecord] = useState(false);
  const [showFailed, setShowFailed] = useState(false);

  const [invoiceId, setInvoiceId] = useState(defaultInvoiceId);
  const [provider, setProvider] =
    useState<NonGatewayPaymentProvider>("BANK_TRANSFER");
  const [failureCode, setFailureCode] = useState("TRANSFER_BOUNCED");
  const [failureReason, setFailureReason] = useState("");
  const [scheduleDunning, setScheduleDunning] = useState(true);
  const [confirmed, setConfirmed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedBillingMutationError | null>(null);
  const [success, setSuccess] = useState<{
    message: string;
    replayed: boolean;
  } | null>(null);

  const lockRef = useRef(false);
  const idemRef = useRef<IdempotencyDraftState | null>(null);

  if (!canManagePayments) return null;

  const handleRecordPending = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (lockRef.current) return;
    setError(null);
    if (!confirmed) {
      setError(
        sanitizeBillingMutationError(
          new Error("Confirm this non-gateway payment entry before submitting.")
        )
      );
      return;
    }

    const payload = {
      invoiceId: invoiceId.trim().toLowerCase(),
      provider,
    };
    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify({ kind: "record_pending", ...payload }),
      "sa07-pay"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformBillingApi.initiateNonGatewayPayment(
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidatePaymentsAndInvoices();
      setSuccess({
        message: `Pending non-gateway payment ${res.data.payment.providerReference} (${formatBillingAmount(res.data.payment.amountMinor, res.data.payment.currency)}) created. Not verified by an external gateway webhook.`,
        replayed: res.idempotentReplay,
      });
      idemRef.current = null;
      setShowRecord(false);
      setConfirmed(false);
      onChanged?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(
          err,
          "Unable to create non-gateway payment record."
        )
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleRecordFailed = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (lockRef.current) return;
    setError(null);
    if (!confirmed) {
      setError(
        sanitizeBillingMutationError(
          new Error("Confirm recording this failed non-gateway payment attempt.")
        )
      );
      return;
    }

    const payload = {
      invoiceId: invoiceId.trim().toLowerCase(),
      provider,
      failureCode: failureCode.trim(),
      failureReason: failureReason.trim(),
      scheduleDunning,
    };
    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify({ kind: "record_failed", ...payload }),
      "sa07-pfail"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformBillingApi.recordFailedNonGatewayPayment(
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidatePaymentsAndInvoices();
      setSuccess({
        message: `Failed payment ${res.data.failedPayment.providerReference} recorded${res.data.dunning ? ` and dunning attempt #${res.data.dunning.attemptNumber} scheduled` : ""}.`,
        replayed: res.idempotentReplay,
      });
      idemRef.current = null;
      setShowFailed(false);
      setConfirmed(false);
      setFailureReason("");
      onChanged?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(
          err,
          "Unable to record failed non-gateway payment."
        )
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="p-3.5 rounded-xl border border-border bg-muted/20 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2 max-w-2xl">
          <ShieldOff
            className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <span className="font-bold text-foreground block">
              Non-Gateway Administrative Entries Only (Paystack, Flutterwave &amp; Stripe Disabled)
            </span>
            <p className="text-[11px] text-muted-foreground">
              Online gateway checkouts, verification calls, and webhook settlement remain deferred and disabled. Only offline{" "}
              <code className="font-mono">BANK_TRANSFER</code> and{" "}
              <code className="font-mono">MANUAL_RECONCILED</code> entries are permitted.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setInvoiceId(defaultInvoiceId);
              setError(null);
              setConfirmed(false);
              idemRef.current = null;
              setShowRecord(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold hover:bg-primary/90"
          >
            <Banknote className="w-3.5 h-3.5" aria-hidden="true" />
            Record Non-Gateway Payment
          </button>
          <button
            type="button"
            onClick={() => {
              setInvoiceId(defaultInvoiceId);
              setError(null);
              setConfirmed(false);
              idemRef.current = null;
              setShowFailed(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground font-semibold hover:bg-muted"
          >
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            Log Failed Transfer
          </button>
        </div>
      </div>

      {success && (
        <BillingActionSuccessBanner
          title="Non-Gateway Entry Saved"
          message={success.message}
          idempotentReplay={success.replayed}
          onDismiss={() => setSuccess(null)}
        />
      )}

      {/* Record Pending Non-Gateway Payment */}
      <Modal
        isOpen={showRecord}
        onClose={() => {
          if (!submitting) setShowRecord(false);
        }}
        size="md"
        title="Record Non-Gateway Payment Entry"
        description="Creates a PENDING BANK_TRANSFER or MANUAL_RECONCILED entry with zero external gateway calls. Requires Idempotency-Key."
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setShowRecord(false)}
              className="px-3.5 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting || !confirmed}
              onClick={() => void handleRecordPending()}
              className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50"
            >
              {submitting ? "Creating…" : "Create Pending Entry"}
            </button>
          </div>
        }
      >
        <form
          onSubmit={(e) => void handleRecordPending(e)}
          className="space-y-3 text-xs"
        >
          <BillingActionErrorBanner
            error={error}
            onVerifyState={() => {
              invalidatePaymentsAndInvoices();
              onChanged?.();
            }}
            onRetrySameKey={
              error?.isUncertainOutcome
                ? () => void handleRecordPending()
                : undefined
            }
            retryDisabled={submitting}
          />
          <label className="space-y-1 block">
            <span className="font-semibold">Invoice UUID *</span>
            <input
              type="text"
              required
              value={invoiceId}
              onChange={(e) => setInvoiceId(e.target.value)}
              placeholder="Unpaid issued invoice UUID"
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
            />
          </label>
          <label className="space-y-1 block">
            <span className="font-semibold">Offline Method *</span>
            <select
              value={provider}
              onChange={(e) =>
                setProvider(e.target.value as NonGatewayPaymentProvider)
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
            >
              {NON_GATEWAY_PAYMENT_PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <AlertBanner variant="info" title="No External Verification">
            This creates a <strong>PENDING</strong> administrative entry only.
            To settle the invoice after confirming the bank statement, open the
            payment and complete Manual Bank Settlement with the exact bank
            reference and amount.
          </AlertBanner>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I confirm this is a non-gateway administrative record and not an
              online card/gateway transaction.
            </span>
          </label>
        </form>
      </Modal>

      {/* Record Failed Non-Gateway Payment Attempt */}
      <Modal
        isOpen={showFailed}
        onClose={() => {
          if (!submitting) setShowFailed(false);
        }}
        size="md"
        title="Log Failed Non-Gateway Transfer"
        description="POST /api/platform/v1/billing/payments/failed — records an offline failed attempt and optionally schedules dunning."
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setShowFailed(false)}
              className="px-3.5 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting || !confirmed}
              onClick={() => void handleRecordFailed()}
              className="px-3.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
            >
              {submitting ? "Recording…" : "Record Failure"}
            </button>
          </div>
        }
      >
        <form
          onSubmit={(e) => void handleRecordFailed(e)}
          className="space-y-3 text-xs"
        >
          <BillingActionErrorBanner
            error={error}
            onVerifyState={() => {
              invalidatePaymentsAndInvoices();
              onChanged?.();
            }}
            onRetrySameKey={
              error?.isUncertainOutcome
                ? () => void handleRecordFailed()
                : undefined
            }
            retryDisabled={submitting}
          />
          <label className="space-y-1 block">
            <span className="font-semibold">Invoice UUID *</span>
            <input
              type="text"
              required
              value={invoiceId}
              onChange={(e) => setInvoiceId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-semibold">Offline Method *</span>
              <select
                value={provider}
                onChange={(e) =>
                  setProvider(e.target.value as NonGatewayPaymentProvider)
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
              >
                {NON_GATEWAY_PAYMENT_PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Failure Code *</span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={failureCode}
                onChange={(e) => setFailureCode(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
              />
            </label>
          </div>
          <label className="space-y-1 block">
            <span className="font-semibold">Failure Reason (3–500 chars) *</span>
            <textarea
              required
              minLength={3}
              maxLength={500}
              rows={2}
              value={failureReason}
              onChange={(e) => setFailureReason(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
            />
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={scheduleDunning}
              onChange={(e) => setScheduleDunning(e.target.checked)}
            />
            <span>Schedule dunning follow-up attempt</span>
          </label>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5"
            />
            <span>I confirm logging this failed offline transfer attempt.</span>
          </label>
        </form>
      </Modal>
    </div>
  );
}

// ─── Manual Bank Settlement Button (for PENDING non-gateway payments) ────────

export function ManualBankSettlementAction({
  paymentId,
  provider,
  status,
  providerReference,
  onSettled,
}: {
  paymentId: string;
  provider: string;
  status: string;
  providerReference: string;
  onSettled?: () => void;
}) {
  const { can } = usePlatformAuth();
  const canManagePayments = can(BILLING_MUTATION_PERMISSIONS.paymentsManage);
  const [open, setOpen] = useState(false);
  const [loadedPayment, setLoadedPayment] = useState<{
    amountMinor: number;
    currency: string;
    status: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [bankReference, setBankReference] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("MANUAL_BANK_RECONCILIATION");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedBillingMutationError | null>(null);

  const lockRef = useRef(false);
  const idemRef = useRef<IdempotencyDraftState | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    billingApi
      .getPaymentDetail(paymentId, { suppressForbiddenHandler: true })
      .then((res) => {
        if (!active) return;
        const p = res.data.payment;
        setLoadedPayment({
          amountMinor: p.amountMinor,
          currency: p.currency,
          status: p.status,
        });
        setAmountInput(formatMinorToMajorInput(p.amountMinor, p.currency));
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          sanitizeBillingMutationError(
            err,
            "Unable to load authoritative payment details."
          )
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, paymentId]);

  if (!canManagePayments || !isNonGatewayProvider(provider) || status !== "PENDING") {
    return null;
  }

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (lockRef.current || !loadedPayment) return;
    setError(null);
    if (!confirmed) {
      setError(
        sanitizeBillingMutationError(
          new Error("Confirm bank statement verification before settling.")
        )
      );
      return;
    }

    const parsedAmount = parsePositiveMajorToMinorUnits(
      amountInput,
      loadedPayment.currency
    );
    if (!parsedAmount.ok) {
      setError(sanitizeBillingMutationError(new Error(parsedAmount.error)));
      return;
    }

    const normalizedRef = normalizeManualBankReference(bankReference);
    const payload = {
      bankReference: normalizedRef,
      amountMinor: parsedAmount.minor,
      currency: loadedPayment.currency.toUpperCase(),
      notes: notes.trim(),
      reason: reason.trim() || "MANUAL_BANK_RECONCILIATION",
    };

    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify({ paymentId, ...payload }),
      "sa07-recon"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      await platformBillingApi.reconcileManualPayment(
        paymentId,
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidatePaymentsAndInvoices();
      idemRef.current = null;
      setOpen(false);
      onSettled?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(
          err,
          "Unable to settle manual bank transfer."
        )
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setLoadedPayment(null);
          setLoading(true);
          setBankReference("");
          setAmountInput("");
          setNotes("");
          setConfirmed(false);
          idemRef.current = null;
          setOpen(true);
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
      >
        <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />
        Confirm Bank Transfer
      </button>

      <Modal
        isOpen={open}
        onClose={() => {
          if (!submitting) setOpen(false);
        }}
        size="md"
        title="Manual Bank Transfer Settlement"
        description={`Settles ${providerReference} via POST /api/platform/v1/billing/payments/:id/reconcile (verifiedByWebhook remains false).`}
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setOpen(false)}
              className="px-3.5 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                submitting ||
                loading ||
                !loadedPayment ||
                loadedPayment.status !== "PENDING" ||
                !confirmed
              }
              onClick={() => void handleSubmit()}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
            >
              {submitting ? "Settling…" : "Confirm Settlement"}
            </button>
          </div>
        }
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 text-xs">
          <BillingActionErrorBanner
            error={error}
            onVerifyState={() => {
              invalidatePaymentsAndInvoices();
              onSettled?.();
            }}
            onRetrySameKey={
              error?.isUncertainOutcome ? () => void handleSubmit() : undefined
            }
            retryDisabled={submitting}
          />
          {loading ? (
            <p className="text-muted-foreground">
              Loading authoritative payment record…
            </p>
          ) : loadedPayment ? (
            <>
              <div className="p-2.5 rounded-lg border border-border bg-muted/30 flex justify-between">
                <span>Expected Invoice Amount</span>
                <span className="font-mono font-bold">
                  {formatBillingAmount(
                    loadedPayment.amountMinor,
                    loadedPayment.currency
                  )}{" "}
                  ({loadedPayment.currency})
                </span>
              </div>
              <label className="space-y-1 block">
                <span className="font-semibold">Unique Bank Reference *</span>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={160}
                  value={bankReference}
                  onChange={(e) => setBankReference(e.target.value)}
                  placeholder="e.g. NIBSS-NIP-20261230-001"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono uppercase"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-semibold">
                  Received Amount ({loadedPayment.currency}) *
                </span>
                <input
                  type="text"
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-semibold">
                  Verification Notes (5–500 chars) *
                </span>
                <textarea
                  required
                  minLength={5}
                  maxLength={500}
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Cite bank statement date, sender name, and verification method…"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-semibold">Reason Code</span>
                <input
                  type="text"
                  minLength={3}
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
                />
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I verified receipt of{" "}
                  <strong>
                    {formatBillingAmount(
                      loadedPayment.amountMinor,
                      loadedPayment.currency
                    )}
                  </strong>{" "}
                  outside the app. This will NOT be marked as webhook-verified.
                </span>
              </label>
            </>
          ) : null}
        </form>
      </Modal>
    </>
  );
}
