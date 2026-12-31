"use client";

import React, { useRef, useState } from "react";
import { FileMinus2, Plus, RotateCcw, ShieldCheck, SlidersHorizontal, Tag } from "lucide-react";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Modal } from "@/components/ui/Modal";
import { platformBillingApi } from "@/lib/api/platformBillingApi";
import { platformQueryInvalidator, platformQueryKeys } from "@/lib/api/queryUtils";
import { formatBillingAmount } from "@/lib/billing/billingMapper";
import {
  BILLING_MUTATION_PERMISSIONS,
  SA07_ADJUSTMENT_TYPES,
  SA07_DISCOUNT_TYPES,
  SA07_REFUND_EVIDENCE_SOURCES,
  evaluateAdjustmentDecisionUiEligibility,
  evaluateRefundDecisionUiEligibility,
  evaluateRefundManualResolutionUiEligibility,
  isOnlineGatewayProvider,
  parsePercentToBasisPoints,
  parsePositiveMajorToMinorUnits,
  resolveLogicalIdempotencyKey,
  sanitizeBillingMutationError,
  type IdempotencyDraftState,
  type Sa07AdjustmentType,
  type Sa07DiscountType,
  type Sa07RefundEvidenceSource,
  type SanitizedBillingMutationError,
} from "@/lib/billing/billingManagement";
import {
  BillingActionErrorBanner,
  BillingActionSuccessBanner,
} from "./BillingActionErrorBanner";

function invalidateFinancialViews(): void {
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.refunds.all);
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.adjustments.all);
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.creditNotes.all);
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.invoices.all);
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.payments.all);
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.discounts());
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.overview());
  platformQueryInvalidator.invalidate(platformQueryKeys.overview());
}

// ─── Refund Request & Dual-Approval Actions ──────────────────────────────────

export function RefundRequestActionBar({
  onChanged,
}: {
  onChanged?: () => void;
}) {
  const { can } = usePlatformAuth();
  const canRequest = can(BILLING_MUTATION_PERMISSIONS.refundsManage);

  const [open, setOpen] = useState(false);
  const [paymentId, setPaymentId] = useState("");
  const [currency, setCurrency] = useState("NGN");
  const [amountInput, setAmountInput] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedBillingMutationError | null>(null);
  const [success, setSuccess] = useState<{
    message: string;
    replayed: boolean;
  } | null>(null);

  const lockRef = useRef(false);
  const idemRef = useRef<IdempotencyDraftState | null>(null);

  if (!canRequest) return null;

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (lockRef.current) return;
    setError(null);
    if (!confirmed) {
      setError(
        sanitizeBillingMutationError(
          new Error("Confirm this refund request before submitting.")
        )
      );
      return;
    }

    const parsedAmount = parsePositiveMajorToMinorUnits(amountInput, currency);
    if (!parsedAmount.ok) {
      setError(sanitizeBillingMutationError(new Error(parsedAmount.error)));
      return;
    }

    const payload = {
      paymentId: paymentId.trim().toLowerCase(),
      amountMinor: parsedAmount.minor,
      currency: currency.trim().toUpperCase(),
      reason: reason.trim(),
      issueCreditNote: true as const,
    };
    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify(payload),
      "sa07-refreq"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformBillingApi.requestRefund(
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidateFinancialViews();
      setSuccess({
        message: `Refund ${res.data.id.slice(0, 8)}… submitted as ${res.data.status}. Two distinct authorized approvers (billing.refunds.approve) are required to complete execution.`,
        replayed: res.idempotentReplay,
      });
      idemRef.current = null;
      setOpen(false);
      setPaymentId("");
      setAmountInput("");
      setReason("");
      setConfirmed(false);
      onChanged?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(err, "Unable to request refund.")
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => {
          setError(null);
          setConfirmed(false);
          idemRef.current = null;
          setOpen(true);
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
      >
        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
        Request Refund
      </button>

      {success && (
        <BillingActionSuccessBanner
          title="Refund Request Submitted"
          message={success.message}
          idempotentReplay={success.replayed}
          onDismiss={() => setSuccess(null)}
        />
      )}

      <Modal
        isOpen={open}
        onClose={() => {
          if (!submitting) setOpen(false);
        }}
        size="md"
        title="Request Refund (Dual Approval Required)"
        description="POST /api/platform/v1/billing/refunds — reserves refundable balance atomically with mandatory credit-note issuance on completion."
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
              disabled={submitting || !confirmed}
              onClick={() => void handleSubmit()}
              className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50"
            >
              {submitting ? "Submitting…" : "Submit Refund Request"}
            </button>
          </div>
        }
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 text-xs">
          <BillingActionErrorBanner
            error={error}
            onVerifyState={() => {
              invalidateFinancialViews();
              onChanged?.();
            }}
            onRetrySameKey={
              error?.isUncertainOutcome ? () => void handleSubmit() : undefined
            }
            retryDisabled={submitting}
          />
          <label className="space-y-1 block">
            <span className="font-semibold">Payment UUID *</span>
            <input
              type="text"
              required
              value={paymentId}
              onChange={(e) => setPaymentId(e.target.value)}
              placeholder="SUCCEEDED or PARTIALLY_REFUNDED payment UUID"
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
            />
          </label>
          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="font-semibold">Currency *</span>
              <input
                type="text"
                maxLength={3}
                required
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono uppercase"
              />
            </label>
            <label className="space-y-1 col-span-2">
              <span className="font-semibold">Amount ({currency}) *</span>
              <input
                type="text"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="e.g. 5000.00"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
              />
            </label>
          </div>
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
          <AlertBanner variant="info" title="Mandatory Accounting Contract">
            Credit-note issuance is mandatory upon completion (
            <code className="font-mono">issueCreditNote: true</code>). Online
            gateway refunds remain disabled until gateway enablement.
          </AlertBanner>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I confirm requesting this refund. I cannot approve or reject my
              own request.
            </span>
          </label>
        </form>
      </Modal>
    </div>
  );
}

export function RefundDecisionAndResolutionPanel({
  refundId,
  status,
  provider,
  requestedBy,
  amountFormatted,
  onCompleted,
}: {
  refundId: string;
  status: string;
  provider: string;
  requestedBy: string;
  amountFormatted: string;
  onCompleted?: () => void;
}) {
  const { user, can } = usePlatformAuth();
  const canApprove = can(BILLING_MUTATION_PERMISSIONS.refundsApprove);
  const canRequest = can(BILLING_MUTATION_PERMISSIONS.refundsManage);

  const decideEligibility = evaluateRefundDecisionUiEligibility({
    status,
    provider,
    requestedBy,
    actorUserId: user?.id,
    canApprove,
  });
  const canRejectOnlyGateway =
    canApprove &&
    status === "PENDING_APPROVAL" &&
    isOnlineGatewayProvider(provider) &&
    (!user?.id || user.id.toLowerCase() !== requestedBy.toLowerCase());

  const manualReqEligibility = evaluateRefundManualResolutionUiEligibility({
    status,
    canRequest,
  });

  const [comment, setComment] = useState("");
  const [resolution, setResolution] = useState<"COMPLETE" | "FAIL">("COMPLETE");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [evidenceSource, setEvidenceSource] =
    useState<Sa07RefundEvidenceSource>("BANK_STATEMENT");
  const [manualReason, setManualReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedBillingMutationError | null>(null);
  const [success, setSuccess] = useState<{
    message: string;
    replayed: boolean;
  } | null>(null);

  const lockRef = useRef(false);
  const idemRef = useRef<IdempotencyDraftState | null>(null);

  if (!canApprove && !canRequest) return null;

  const handleDecide = async (decision: "APPROVE" | "REJECT") => {
    if (lockRef.current) return;
    setError(null);
    if (comment.trim().length < 3) {
      setError(
        sanitizeBillingMutationError(
          new Error("Provide a decision comment (3–500 characters).")
        )
      );
      return;
    }
    const payload = { decision, comment: comment.trim() };
    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify({ kind: "decide_refund", refundId, ...payload }),
      "sa07-refdec"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformBillingApi.decideRefund(
        refundId,
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidateFinancialViews();
      const statusMsg =
        res.meta.status === 202
          ? `Decision recorded (HTTP 202). Status: ${res.data.refund.status} — awaiting second distinct approver or confirmation.`
          : `Refund finalized as ${res.data.refund.status}${res.data.creditNote ? ` with credit note ${res.data.creditNote.creditNoteNumber}` : ""}.`;
      setSuccess({ message: statusMsg, replayed: res.idempotentReplay });
      idemRef.current = null;
      setComment("");
      onCompleted?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(err, "Unable to record refund decision.")
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleManualResolutionRequest = async () => {
    if (lockRef.current) return;
    setError(null);
    const payload = {
      resolution,
      evidenceReference: evidenceRef.trim(),
      evidenceSource,
      reason: manualReason.trim(),
    };
    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify({ kind: "manual_res_req", refundId, ...payload }),
      "sa07-rmr"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformBillingApi.requestRefundManualResolution(
        refundId,
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidateFinancialViews();
      setSuccess({
        message: `Manual resolution approval ${res.data.id.slice(0, 8)}… submitted (${res.data.status}). Requires 2 distinct approvers.`,
        replayed: res.idempotentReplay,
      });
      idemRef.current = null;
      setEvidenceRef("");
      setManualReason("");
      onCompleted?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(
          err,
          "Unable to request manual refund resolution."
        )
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleManualResolutionDecide = async (
    decision: "APPROVE" | "REJECT"
  ) => {
    if (lockRef.current) return;
    setError(null);
    const payload = { decision, comment: comment.trim() };
    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify({ kind: "manual_res_dec", refundId, ...payload }),
      "sa07-rmrd"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformBillingApi.decideRefundManualResolution(
        refundId,
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidateFinancialViews();
      setSuccess({
        message: `Manual resolution decision recorded (${res.data.approval.status}). Refund status: ${res.data.refund.status}.`,
        replayed: res.idempotentReplay,
      });
      idemRef.current = null;
      setComment("");
      onCompleted?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(
          err,
          "Unable to decide manual refund resolution."
        )
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-3 text-xs">
      <div className="flex items-center gap-2 font-bold text-foreground">
        <ShieldCheck className="w-4 h-4 text-primary" aria-hidden="true" />
        Dual-Approval Controls ({amountFormatted})
      </div>

      <BillingActionErrorBanner
        error={error}
        onVerifyState={() => {
          invalidateFinancialViews();
          onCompleted?.();
        }}
      />

      {success && (
        <BillingActionSuccessBanner
          title="Decision Recorded"
          message={success.message}
          idempotentReplay={success.replayed}
          onDismiss={() => setSuccess(null)}
        />
      )}

      {status === "PENDING_APPROVAL" && (
        <div className="space-y-2.5">
          {!decideEligibility.allowed && decideEligibility.blockedReason && (
            <AlertBanner variant="warning" title="Approval Guard">
              {decideEligibility.blockedReason}
            </AlertBanner>
          )}
          <textarea
            rows={2}
            maxLength={500}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Mandatory decision comment (3–500 chars)…"
            className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={submitting || !decideEligibility.allowed}
              onClick={() => void handleDecide("APPROVE")}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-45"
            >
              Record Approval
            </button>
            <button
              type="button"
              disabled={
                submitting ||
                (!decideEligibility.allowed && !canRejectOnlyGateway)
              }
              onClick={() => void handleDecide("REJECT")}
              className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700 disabled:opacity-45"
            >
              Reject Request
            </button>
          </div>
        </div>
      )}

      {status === "PROCESSING" && (
        <div className="space-y-3">
          {manualReqEligibility.allowed && (
            <div className="space-y-2 pt-1 border-t border-border/60">
              <span className="font-semibold block">
                Request Manual Resolution (Stuck PROCESSING Refund)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={resolution}
                  onChange={(e) =>
                    setResolution(e.target.value as "COMPLETE" | "FAIL")
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background"
                >
                  <option value="COMPLETE">COMPLETE</option>
                  <option value="FAIL">FAIL</option>
                </select>
                <select
                  value={evidenceSource}
                  onChange={(e) =>
                    setEvidenceSource(e.target.value as Sa07RefundEvidenceSource)
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background"
                >
                  {SA07_REFUND_EVIDENCE_SOURCES.map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                value={evidenceRef}
                onChange={(e) => setEvidenceRef(e.target.value)}
                placeholder="Evidence reference (3–160 chars)"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
              />
              <textarea
                rows={2}
                value={manualReason}
                onChange={(e) => setManualReason(e.target.value)}
                placeholder="Justification (10–500 chars)…"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
              />
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleManualResolutionRequest()}
                className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold hover:bg-primary/90 disabled:opacity-50"
              >
                Submit Manual Resolution
              </button>
            </div>
          )}

          {canApprove && (
            <div className="space-y-2 pt-2 border-t border-border/60">
              <span className="font-semibold block">
                Decide Pending Manual Resolution (Distinct Approvers)
              </span>
              <textarea
                rows={2}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Decision comment (5–500 chars)…"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleManualResolutionDecide("APPROVE")}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-50"
                >
                  Approve Resolution
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleManualResolutionDecide("REJECT")}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold disabled:opacity-50"
                >
                  Reject Resolution
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Billing Adjustments (Maker-Checker) ─────────────────────────────────────

export function AdjustmentRequestActionBar({
  onChanged,
}: {
  onChanged?: () => void;
}) {
  const { can } = usePlatformAuth();
  const canRequest = can(BILLING_MUTATION_PERMISSIONS.refundsManage);

  const [open, setOpen] = useState(false);
  const [invoiceId, setInvoiceId] = useState("");
  const [adjustmentType, setAdjustmentType] =
    useState<Sa07AdjustmentType>("CREDIT");
  const [currency, setCurrency] = useState("NGN");
  const [amountInput, setAmountInput] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedBillingMutationError | null>(null);
  const [success, setSuccess] = useState<{
    message: string;
    replayed: boolean;
  } | null>(null);

  const lockRef = useRef(false);
  const idemRef = useRef<IdempotencyDraftState | null>(null);

  if (!canRequest) return null;

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (lockRef.current) return;
    setError(null);
    if (!confirmed) {
      setError(
        sanitizeBillingMutationError(
          new Error("Confirm this adjustment request before submitting.")
        )
      );
      return;
    }
    const parsedAmount = parsePositiveMajorToMinorUnits(amountInput, currency);
    if (!parsedAmount.ok) {
      setError(sanitizeBillingMutationError(new Error(parsedAmount.error)));
      return;
    }
    const payload = {
      invoiceId: invoiceId.trim().toLowerCase(),
      adjustmentType,
      amountMinor: parsedAmount.minor,
      reason: reason.trim(),
      autoRequestApproval: true as const,
    };
    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify(payload),
      "sa07-adj"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformBillingApi.createAdjustment(
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidateFinancialViews();
      setSuccess({
        message: `Adjustment ${res.data.id.slice(0, 8)}… (${formatBillingAmount(res.data.amountMinor, res.data.currency)}) submitted as ${res.data.status}.`,
        replayed: res.idempotentReplay,
      });
      idemRef.current = null;
      setOpen(false);
      setInvoiceId("");
      setAmountInput("");
      setReason("");
      setConfirmed(false);
      onChanged?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(err, "Unable to request adjustment.")
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => {
          setError(null);
          setConfirmed(false);
          idemRef.current = null;
          setOpen(true);
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
      >
        <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
        Request Adjustment
      </button>

      {success && (
        <BillingActionSuccessBanner
          title="Adjustment Requested"
          message={success.message}
          idempotentReplay={success.replayed}
          onDismiss={() => setSuccess(null)}
        />
      )}

      <Modal
        isOpen={open}
        onClose={() => {
          if (!submitting) setOpen(false);
        }}
        size="md"
        title="Request Billing Adjustment (Approval Required)"
        description="POST /api/platform/v1/billing/adjustments — maker-checker enforced; requester cannot approve own adjustment."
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
              disabled={submitting || !confirmed}
              onClick={() => void handleSubmit()}
              className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50"
            >
              {submitting ? "Submitting…" : "Submit Adjustment"}
            </button>
          </div>
        }
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 text-xs">
          <BillingActionErrorBanner
            error={error}
            onVerifyState={() => {
              invalidateFinancialViews();
              onChanged?.();
            }}
            onRetrySameKey={
              error?.isUncertainOutcome ? () => void handleSubmit() : undefined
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
          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="font-semibold">Type *</span>
              <select
                value={adjustmentType}
                onChange={(e) =>
                  setAdjustmentType(e.target.value as Sa07AdjustmentType)
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
              >
                {SA07_ADJUSTMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Decimals</span>
              <input
                type="text"
                maxLength={3}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono uppercase"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Amount *</span>
              <input
                type="text"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
              />
            </label>
          </div>
          <label className="space-y-1 block">
            <span className="font-semibold">Reason (3–500 chars) *</span>
            <textarea
              required
              minLength={3}
              maxLength={500}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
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
              I confirm submitting this adjustment for independent approval.
            </span>
          </label>
        </form>
      </Modal>
    </div>
  );
}

export function AdjustmentDecisionPanel({
  adjustmentId,
  status,
  requestedBy,
  amountFormatted,
  onCompleted,
}: {
  adjustmentId: string;
  status: string;
  requestedBy: string;
  amountFormatted: string;
  onCompleted?: () => void;
}) {
  const { user, can } = usePlatformAuth();
  const eligibility = evaluateAdjustmentDecisionUiEligibility({
    status,
    requestedBy,
    actorUserId: user?.id,
    canApprove: can(BILLING_MUTATION_PERMISSIONS.refundsApprove),
  });

  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedBillingMutationError | null>(null);
  const [success, setSuccess] = useState<{
    message: string;
    replayed: boolean;
  } | null>(null);
  const lockRef = useRef(false);
  const idemRef = useRef<IdempotencyDraftState | null>(null);

  if (status !== "PENDING_APPROVAL") return null;

  const handleDecide = async (decision: "APPROVE" | "REJECT") => {
    if (lockRef.current || !eligibility.allowed) return;
    setError(null);
    const payload = {
      decision,
      ...(comment.trim().length >= 3 ? { comment: comment.trim() } : {}),
    };
    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify({ adjustmentId, ...payload }),
      "sa07-adjdec"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformBillingApi.decideAdjustment(
        adjustmentId,
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidateFinancialViews();
      setSuccess({
        message: `Adjustment updated to ${res.data.status}.`,
        replayed: res.idempotentReplay,
      });
      idemRef.current = null;
      setComment("");
      onCompleted?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(err, "Unable to decide adjustment.")
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-3 text-xs">
      <div className="font-bold text-foreground">
        Maker-Checker Decision ({amountFormatted})
      </div>
      <BillingActionErrorBanner
        error={error}
        onVerifyState={() => {
          invalidateFinancialViews();
          onCompleted?.();
        }}
      />
      {success && (
        <BillingActionSuccessBanner
          title="Decision Applied"
          message={success.message}
          idempotentReplay={success.replayed}
          onDismiss={() => setSuccess(null)}
        />
      )}
      {!eligibility.allowed && eligibility.blockedReason && (
        <AlertBanner variant="warning" title="Approval Blocked">
          {eligibility.blockedReason}
        </AlertBanner>
      )}
      <textarea
        rows={2}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="Optional comment (min 3 chars if supplied)…"
        className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
      />
      <div className="flex gap-2">
        <button
          type="button"
          disabled={submitting || !eligibility.allowed}
          onClick={() => void handleDecide("APPROVE")}
          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-45"
        >
          Approve Adjustment
        </button>
        <button
          type="button"
          disabled={submitting || !eligibility.allowed}
          onClick={() => void handleDecide("REJECT")}
          className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700 disabled:opacity-45"
        >
          Reject Adjustment
        </button>
      </div>
    </div>
  );
}

// ─── Issue Credit Note ───────────────────────────────────────────────────────

export function IssueCreditNoteActionBar({
  onChanged,
}: {
  onChanged?: () => void;
}) {
  const { can } = usePlatformAuth();
  const canManage = can(BILLING_MUTATION_PERMISSIONS.refundsManage);

  const [open, setOpen] = useState(false);
  const [tenantId, setTenantId] = useState("");
  const [invoiceId, setInvoiceId] = useState("");
  const [currency, setCurrency] = useState("NGN");
  const [amountInput, setAmountInput] = useState("");
  const [applyToInvoice, setApplyToInvoice] = useState(true);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedBillingMutationError | null>(null);
  const [success, setSuccess] = useState<{
    message: string;
    replayed: boolean;
  } | null>(null);

  const lockRef = useRef(false);
  const idemRef = useRef<IdempotencyDraftState | null>(null);

  if (!canManage) return null;

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (lockRef.current) return;
    setError(null);
    if (!confirmed) {
      setError(
        sanitizeBillingMutationError(
          new Error("Confirm credit-note details before issuing.")
        )
      );
      return;
    }
    const parsedAmount = parsePositiveMajorToMinorUnits(amountInput, currency);
    if (!parsedAmount.ok) {
      setError(sanitizeBillingMutationError(new Error(parsedAmount.error)));
      return;
    }
    const payload = {
      tenantId: tenantId.trim().toLowerCase(),
      ...(invoiceId.trim()
        ? { invoiceId: invoiceId.trim().toLowerCase() }
        : {}),
      currency: currency.trim().toUpperCase(),
      amountMinor: parsedAmount.minor,
      reason: reason.trim(),
      applyToInvoice,
    };
    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify(payload),
      "sa07-cn"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformBillingApi.createCreditNote(
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidateFinancialViews();
      setSuccess({
        message: `Credit note ${res.data.creditNoteNumber} (${formatBillingAmount(res.data.amountMinor, res.data.currency)}) issued with status ${res.data.status}.`,
        replayed: res.idempotentReplay,
      });
      idemRef.current = null;
      setOpen(false);
      setTenantId("");
      setInvoiceId("");
      setAmountInput("");
      setReason("");
      setConfirmed(false);
      onChanged?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(err, "Unable to issue credit note.")
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => {
          setError(null);
          setConfirmed(false);
          idemRef.current = null;
          setOpen(true);
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
      >
        <FileMinus2 className="w-3.5 h-3.5" aria-hidden="true" />
        Issue Credit Note
      </button>

      {success && (
        <BillingActionSuccessBanner
          title="Credit Note Issued"
          message={success.message}
          idempotentReplay={success.replayed}
          onDismiss={() => setSuccess(null)}
        />
      )}

      <Modal
        isOpen={open}
        onClose={() => {
          if (!submitting) setOpen(false);
        }}
        size="md"
        title="Issue Credit Note"
        description="POST /api/platform/v1/billing/credit-notes — requires Idempotency-Key."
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
              disabled={submitting || !confirmed}
              onClick={() => void handleSubmit()}
              className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50"
            >
              {submitting ? "Issuing…" : "Confirm & Issue"}
            </button>
          </div>
        }
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 text-xs">
          <BillingActionErrorBanner
            error={error}
            onVerifyState={() => {
              invalidateFinancialViews();
              onChanged?.();
            }}
            onRetrySameKey={
              error?.isUncertainOutcome ? () => void handleSubmit() : undefined
            }
            retryDisabled={submitting}
          />
          <label className="space-y-1 block">
            <span className="font-semibold">Tenant UUID *</span>
            <input
              type="text"
              required
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
            />
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={applyToInvoice}
              onChange={(e) => setApplyToInvoice(e.target.checked)}
            />
            <span>Apply immediately to an invoice</span>
          </label>
          <label className="space-y-1 block">
            <span className="font-semibold">
              Invoice UUID{applyToInvoice ? " *" : " (optional)"}
            </span>
            <input
              type="text"
              required={applyToInvoice}
              value={invoiceId}
              onChange={(e) => setInvoiceId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
            />
          </label>
          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="font-semibold">Currency *</span>
              <input
                type="text"
                maxLength={3}
                required
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono uppercase"
              />
            </label>
            <label className="space-y-1 col-span-2">
              <span className="font-semibold">Amount ({currency}) *</span>
              <input
                type="text"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
              />
            </label>
          </div>
          <label className="space-y-1 block">
            <span className="font-semibold">Reason (3–500 chars) *</span>
            <textarea
              required
              minLength={3}
              maxLength={500}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
            />
          </label>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5"
            />
            <span>I confirm issuing this authoritative credit note.</span>
          </label>
        </form>
      </Modal>
    </div>
  );
}

// ─── Create Discount Code ────────────────────────────────────────────────────

export function CreateDiscountAction({
  onChanged,
}: {
  onChanged?: () => void;
}) {
  const { can } = usePlatformAuth();
  const canManage = can(BILLING_MUTATION_PERMISSIONS.discountsManage);

  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [discountType, setDiscountType] =
    useState<Sa07DiscountType>("PERCENTAGE");
  const [amountInput, setAmountInput] = useState("10");
  const [currency, setCurrency] = useState("NGN");
  const [applicablePlans, setApplicablePlans] = useState("");
  const [maxRedemptions, setMaxRedemptions] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedBillingMutationError | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const lockRef = useRef(false);

  if (!canManage) return null;

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (lockRef.current) return;
    setError(null);

    let minorOrBps: number;
    if (discountType === "PERCENTAGE") {
      const parsed = parsePercentToBasisPoints(amountInput);
      if (!parsed.ok) {
        setError(sanitizeBillingMutationError(new Error(parsed.error)));
        return;
      }
      if (parsed.basisPoints <= 0) {
        setError(
          sanitizeBillingMutationError(
            new Error("Discount percentage must be greater than zero.")
          )
        );
        return;
      }
      minorOrBps = parsed.basisPoints;
    } else {
      const parsed = parsePositiveMajorToMinorUnits(amountInput, currency);
      if (!parsed.ok) {
        setError(sanitizeBillingMutationError(new Error(parsed.error)));
        return;
      }
      minorOrBps = parsed.minor;
    }

    const planIds = applicablePlans
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedMax = maxRedemptions.trim()
      ? Number.parseInt(maxRedemptions.trim(), 10)
      : undefined;

    lockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformBillingApi.createDiscountCode(
        {
          code: code.trim().toUpperCase(),
          name: name.trim(),
          discountType,
          amount: minorOrBps,
          ...(discountType === "FIXED_MINOR"
            ? { currency: currency.trim().toUpperCase() }
            : {}),
          applicablePlanIds: planIds,
          ...(parsedMax !== undefined ? { maxRedemptions: parsedMax } : {}),
        },
        { suppressForbiddenHandler: true }
      );
      invalidateFinancialViews();
      setSuccess(`Discount code ${res.data.code} created.`);
      setOpen(false);
      setCode("");
      setName("");
      setApplicablePlans("");
      setMaxRedemptions("");
      onChanged?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(err, "Unable to create discount code.")
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
      >
        <Tag className="w-3.5 h-3.5" aria-hidden="true" />
        <Plus className="w-3 h-3 -ml-1" aria-hidden="true" />
        Create Discount Code
      </button>

      {success && (
        <BillingActionSuccessBanner
          title="Discount Created"
          message={success}
          onDismiss={() => setSuccess(null)}
        />
      )}

      <Modal
        isOpen={open}
        onClose={() => {
          if (!submitting) setOpen(false);
        }}
        size="md"
        title="Create Promotional Discount Code"
        description="POST /api/platform/v1/billing/discounts (note: existing codes cannot be edited or deactivated via backend API)."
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
              disabled={submitting}
              onClick={() => void handleSubmit()}
              className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50"
            >
              {submitting ? "Creating…" : "Create Code"}
            </button>
          </div>
        }
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 text-xs">
          <BillingActionErrorBanner error={error} />
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-semibold">Code *</span>
              <input
                type="text"
                required
                minLength={3}
                maxLength={64}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="LAUNCH10"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono uppercase"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Type *</span>
              <select
                value={discountType}
                onChange={(e) =>
                  setDiscountType(e.target.value as Sa07DiscountType)
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
              >
                {SA07_DISCOUNT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="space-y-1 block">
            <span className="font-semibold">Display Name *</span>
            <input
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-semibold">
                {discountType === "PERCENTAGE"
                  ? "Percentage % (0.01–100) *"
                  : `Amount (${currency}) *`}
              </span>
              <input
                type="text"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            {discountType === "FIXED_MINOR" ? (
              <label className="space-y-1">
                <span className="font-semibold">Currency *</span>
                <input
                  type="text"
                  maxLength={3}
                  required
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono uppercase"
                />
              </label>
            ) : (
              <label className="space-y-1">
                <span className="font-semibold">Max Redemptions</span>
                <input
                  type="number"
                  min={1}
                  value={maxRedemptions}
                  onChange={(e) => setMaxRedemptions(e.target.value)}
                  placeholder="Unlimited"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
                />
              </label>
            )}
          </div>
          <label className="space-y-1 block">
            <span className="font-semibold">
              Eligible Plan IDs (comma-separated, blank = all)
            </span>
            <input
              type="text"
              value={applicablePlans}
              onChange={(e) => setApplicablePlans(e.target.value)}
              placeholder="plan_starter, plan_standard"
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
            />
          </label>
        </form>
      </Modal>
    </div>
  );
}
