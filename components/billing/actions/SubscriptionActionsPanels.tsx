"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Ban,
  Gauge,
  PackageMinus,
  PackagePlus,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Repeat,
  ShieldAlert,
  Timer,
} from "lucide-react";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { billingApi } from "@/lib/api/billingApi";
import type {
  BillingAddonDto,
  BillingDashboardPlanDto,
  BillingTenantSubscriptionDetailResponseDto,
} from "@/lib/api/billingContracts";
import {
  platformBillingApi,
  type BillingTaxConfigDto,
} from "@/lib/api/platformBillingApi";
import { platformQueryInvalidator, platformQueryKeys } from "@/lib/api/queryUtils";
import { formatBillingAmount } from "@/lib/billing/billingMapper";
import {
  BILLING_MUTATION_PERMISSIONS,
  SA07_BILLING_CYCLES,
  SA07_PRORATION_POLICIES,
  formatBasisPointsAsPercent,
  getSubscriptionAvailableActions,
  resolveLogicalIdempotencyKey,
  sanitizeBillingMutationError,
  type IdempotencyDraftState,
  type Sa07BillingCycle,
  type Sa07ProrationPolicy,
  type SanitizedBillingMutationError,
} from "@/lib/billing/billingManagement";
import {
  BillingActionErrorBanner,
  BillingActionSuccessBanner,
} from "./BillingActionErrorBanner";

function invalidateBillingAfterSubscriptionChange(tenantId: string): void {
  platformQueryInvalidator.invalidate(platformQueryKeys.subscriptions.all);
  platformQueryInvalidator.invalidate(platformQueryKeys.overview());
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.invoices.all);
  platformQueryInvalidator.invalidate(
    platformQueryKeys.organizations.detail(tenantId)
  );
}

// ─── Create / Activate Subscription Modal Trigger ────────────────────────────

export function CreateSubscriptionAction({
  defaultTenantId = "",
  label = "Create Subscription",
  onSuccess,
}: {
  defaultTenantId?: string;
  label?: string;
  onSuccess?: (tenantId: string) => void;
}) {
  const { can } = usePlatformAuth();
  const canManage = can(BILLING_MUTATION_PERMISSIONS.subscriptionsManage);

  const [isOpen, setIsOpen] = useState(false);
  const [plans, setPlans] = useState<BillingDashboardPlanDto[]>([]);
  const [taxes, setTaxes] = useState<BillingTaxConfigDto[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [tenantId, setTenantId] = useState(defaultTenantId);
  const [planId, setPlanId] = useState("");
  const [billingCycle, setBillingCycle] = useState<Sa07BillingCycle>("MONTHLY");
  const [activateAs, setActivateAs] = useState<"TRIALING" | "ACTIVE">("TRIALING");
  const [trialDaysOverride, setTrialDaysOverride] = useState("");
  const [billingEmail, setBillingEmail] = useState("");
  const [taxConfigId, setTaxConfigId] = useState("");
  const [taxExempt, setTaxExempt] = useState(false);
  const [autoRenew, setAutoRenew] = useState(true);
  const [generateInitialInvoice, setGenerateInitialInvoice] = useState(false);
  const [reason, setReason] = useState("Initial commercial subscription setup");
  const [confirmed, setConfirmed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedBillingMutationError | null>(null);
  const [success, setSuccess] = useState<{
    message: string;
    replayed: boolean;
  } | null>(null);

  const submitLockRef = useRef(false);
  const idemRef = useRef<IdempotencyDraftState | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    Promise.all([
      billingApi.listPlans({ status: "ACTIVE" }, { suppressForbiddenHandler: true }),
      platformBillingApi.listTaxConfigs({ suppressForbiddenHandler: true }),
    ])
      .then(([plansRes, taxesRes]) => {
        if (!active) return;
        setPlans(plansRes.data);
        setTaxes(taxesRes.data.items.filter((t) => t.isActive));
        setCatalogError(null);
        setPlanId((prev) => (prev || plansRes.data[0]?.id || ""));
      })
      .catch((err) => {
        if (!active) return;
        setCatalogError(
          sanitizeBillingMutationError(
            err,
            "Unable to load active plans or tax configurations."
          ).message
        );
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  if (!canManage) return null;

  const selectedPlan = plans.find((p) => p.id === planId) ?? null;

  const getCyclePriceMinor = (
    p: BillingDashboardPlanDto,
    cycle: Sa07BillingCycle
  ): number => {
    switch (cycle) {
      case "MONTHLY":
        return p.monthlyPriceMinor;
      case "QUARTERLY":
        return p.quarterlyPriceMinor > 0
          ? p.quarterlyPriceMinor
          : p.monthlyPriceMinor * 3;
      case "TERMLY":
        return p.termlyPriceMinor > 0
          ? p.termlyPriceMinor
          : p.monthlyPriceMinor * 4;
      case "ANNUAL":
        return p.annualPriceMinor > 0
          ? p.annualPriceMinor
          : p.monthlyPriceMinor * 12;
      case "CUSTOM":
        return p.monthlyPriceMinor;
    }
  };

  const resetModal = () => {
    setIsOpen(false);
    setError(null);
    setConfirmed(false);
    if (!defaultTenantId) setTenantId("");
    idemRef.current = null;
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);

    if (!confirmed) {
      setError(
        sanitizeBillingMutationError(
          new Error("Confirm the target tenant, plan, and currency before submitting.")
        )
      );
      return;
    }
    if (!selectedPlan) {
      setError(
        sanitizeBillingMutationError(new Error("Select an active plan."))
      );
      return;
    }

    const trimmedTrial = trialDaysOverride.trim();
    const parsedTrial =
      trimmedTrial === "" ? undefined : Number.parseInt(trimmedTrial, 10);
    if (
      trimmedTrial !== "" &&
      (!Number.isInteger(parsedTrial) ||
        parsedTrial! < 0 ||
        parsedTrial! > 365 ||
        String(parsedTrial) !== trimmedTrial)
    ) {
      setError(
        sanitizeBillingMutationError(
          new Error("Trial days override must be a whole number between 0 and 365.")
        )
      );
      return;
    }

    const payload = {
      tenantId: tenantId.trim().toLowerCase(),
      planId: selectedPlan.id,
      billingCycle,
      activateAs,
      currency: selectedPlan.currency,
      ...(parsedTrial !== undefined ? { trialDaysOverride: parsedTrial } : {}),
      ...(billingEmail.trim() ? { billingEmail: billingEmail.trim() } : {}),
      ...(taxConfigId ? { taxConfigId } : {}),
      taxExempt,
      autoRenew,
      generateInitialInvoice:
        activateAs === "ACTIVE" ? generateInitialInvoice : false,
      reason: reason.trim(),
    };

    const fingerprint = JSON.stringify(payload);
    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      fingerprint,
      "sa07-sub"
    );

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const result = await platformBillingApi.createSubscription(
        payload,
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidateBillingAfterSubscriptionChange(payload.tenantId);
      setSuccess({
        message: `Subscription ${activateAs} configured on ${selectedPlan.name} (${selectedPlan.currency}) for ${result.data.organization.name}.`,
        replayed: result.idempotentReplay,
      });
      idemRef.current = null;
      setConfirmed(false);
      setIsOpen(false);
      onSuccess?.(payload.tenantId);
    } catch (err) {
      setError(
        sanitizeBillingMutationError(
          err,
          "Unable to create commercial subscription."
        )
      );
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => {
            setTenantId(defaultTenantId);
            setError(null);
            setCatalogError(null);
            setCatalogLoading(true);
            setConfirmed(false);
            setIsOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          {label}
        </button>
        {success && (
          <BillingActionSuccessBanner
            title="Subscription Saved"
            message={success.message}
            idempotentReplay={success.replayed}
            onDismiss={() => setSuccess(null)}
          />
        )}
      </div>

      <Modal
        isOpen={isOpen}
        onClose={resetModal}
        size="lg"
        title="Create Commercial Subscription"
        description="POST /api/platform/v1/subscriptions — idempotent commercial profile activation using authoritative plan pricing and currency."
        footer={
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={resetModal}
              disabled={submitting}
              className="px-3.5 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={submitting || catalogLoading || !selectedPlan || !confirmed}
              className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50"
            >
              {submitting ? "Submitting…" : "Confirm & Activate"}
            </button>
          </div>
        }
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 text-xs">
          <BillingActionErrorBanner
            error={error}
            onVerifyState={() => {
              if (tenantId.trim()) {
                invalidateBillingAfterSubscriptionChange(tenantId.trim());
              }
            }}
            onRetrySameKey={
              error?.isUncertainOutcome ? () => void handleSubmit() : undefined
            }
            retryDisabled={submitting}
          />
          {catalogError && (
            <AlertBanner variant="error" title="Catalogue Load Error">
              {catalogError}
            </AlertBanner>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 sm:col-span-2">
              <span className="font-semibold text-foreground">Tenant UUID *</span>
              <input
                type="text"
                required
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                readOnly={Boolean(defaultTenantId)}
                placeholder="0193xxxx-xxxx-7xxx-xxxx-xxxxxxxxxxxx"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono text-xs read-only:opacity-75"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-foreground">Active Plan *</span>
              <select
                required
                value={planId}
                onChange={(e) => setPlanId(e.target.value)}
                disabled={catalogLoading}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
              >
                {plans.length === 0 && <option value="">Loading plans…</option>}
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.id}) — {p.currency}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-foreground">Billing Interval *</span>
              <select
                value={billingCycle}
                onChange={(e) =>
                  setBillingCycle(e.target.value as Sa07BillingCycle)
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
              >
                {SA07_BILLING_CYCLES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-foreground">Initial Status *</span>
              <select
                value={activateAs}
                onChange={(e) =>
                  setActivateAs(e.target.value as "TRIALING" | "ACTIVE")
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
              >
                <option value="TRIALING">TRIALING</option>
                <option value="ACTIVE">ACTIVE</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-foreground">
                Trial Days Override (0–365)
              </span>
              <input
                type="number"
                min={0}
                max={365}
                value={trialDaysOverride}
                onChange={(e) => setTrialDaysOverride(e.target.value)}
                placeholder={
                  selectedPlan ? `Default: ${selectedPlan.trialDays} days` : ""
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs font-mono"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-foreground">Billing Email</span>
              <input
                type="email"
                value={billingEmail}
                onChange={(e) => setBillingEmail(e.target.value)}
                placeholder="Defaults to org contact email"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-foreground">Tax Configuration</span>
              <select
                value={taxConfigId}
                onChange={(e) => setTaxConfigId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
              >
                <option value="">Use default / none</option>
                {taxes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} — {formatBasisPointsAsPercent(t.rateBasisPoints)} (
                    {t.taxMode})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {selectedPlan && (
            <div className="p-3 rounded-lg border border-border bg-muted/30 flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground">
                Authoritative Plan Price ({billingCycle}):
              </span>
              <span className="font-mono font-bold text-foreground">
                {formatBillingAmount(
                  getCyclePriceMinor(selectedPlan, billingCycle),
                  selectedPlan.currency
                )}{" "}
                ({selectedPlan.currency})
              </span>
            </div>
          )}

          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRenew}
                onChange={(e) => setAutoRenew(e.target.checked)}
              />
              <span>Auto-Renew</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={taxExempt}
                onChange={(e) => setTaxExempt(e.target.checked)}
              />
              <span>Tax Exempt</span>
            </label>
            {activateAs === "ACTIVE" && (
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={generateInitialInvoice}
                  onChange={(e) =>
                    setGenerateInitialInvoice(e.target.checked)
                  }
                />
                <span>Generate Initial Invoice</span>
              </label>
            )}
          </div>

          <label className="space-y-1 block">
            <span className="font-semibold text-foreground">Audit Reason *</span>
            <textarea
              required
              minLength={3}
              maxLength={500}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
            />
          </label>

          <label className="flex items-start gap-2 p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I confirm creating this{" "}
              <strong>{activateAs}</strong> subscription in{" "}
              <strong>{selectedPlan?.currency || "selected currency"}</strong>.
              No online payment gateway will be charged.
            </span>
          </label>
        </form>
      </Modal>
    </>
  );
}

// ─── Subscription Lifecycle, Add-Ons & Usage Panel ───────────────────────────

type SubActionModalKind =
  | "change_plan"
  | "renew"
  | "grace"
  | "suspend"
  | "reactivate"
  | "cancel_eoc"
  | "cancel_immediate"
  | "assign_addon"
  | "remove_addon"
  | "update_usage";

export function SubscriptionLifecycleActionsPanel({
  tenantId,
  onMutated,
}: {
  tenantId: string;
  onMutated?: () => void;
}) {
  const { can } = usePlatformAuth();
  const canManage = can(BILLING_MUTATION_PERMISSIONS.subscriptionsManage);

  const [rawDetail, setRawDetail] =
    useState<BillingTenantSubscriptionDetailResponseDto | null>(null);
  const [plans, setPlans] = useState<BillingDashboardPlanDto[]>([]);
  const [addons, setAddons] = useState<BillingAddonDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeModal, setActiveModal] = useState<SubActionModalKind | null>(null);
  const [reason, setReason] = useState("");
  const [graceDays, setGraceDays] = useState("7");
  const [issueInvoice, setIssueInvoice] = useState(true);
  const [targetPlanId, setTargetPlanId] = useState("");
  const [targetCycle, setTargetCycle] = useState<Sa07BillingCycle>("MONTHLY");
  const [prorationPolicy, setProrationPolicy] =
    useState<Sa07ProrationPolicy>("IMMEDIATE_PRORATED");
  const [selectedAddonId, setSelectedAddonId] = useState("");
  const [addonQty, setAddonQty] = useState("1");
  const [addonExpiresAt, setAddonExpiresAt] = useState("");
  const [usageKey, setUsageKey] = useState("");
  const [usageValue, setUsageValue] = useState("0");
  const [removingAddon, setRemovingAddon] = useState<{
    addonId: string;
    name: string;
    code: string;
  } | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedBillingMutationError | null>(null);
  const [success, setSuccess] = useState<{
    message: string;
    replayed: boolean;
  } | null>(null);

  const submitLockRef = useRef(false);
  const idemRef = useRef<IdempotencyDraftState | null>(null);

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [detailRes, plansRes, addonsRes] = await Promise.all([
        billingApi.getSubscriptionDetail(tenantId, {
          suppressForbiddenHandler: true,
        }),
        billingApi.listPlans({ status: "ACTIVE" }, { suppressForbiddenHandler: true }),
        billingApi.listAddons({ suppressForbiddenHandler: true }),
      ]);
      setRawDetail(detailRes.data);
      setPlans(plansRes.data);
      setAddons(addonsRes.data.items.filter((a) => a.isActive));
    } catch (err) {
      setLoadError(
        sanitizeBillingMutationError(
          err,
          "Unable to load live subscription controls."
        ).message
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!canManage) return;
    let active = true;
    Promise.all([
      billingApi.getSubscriptionDetail(tenantId, {
        suppressForbiddenHandler: true,
      }),
      billingApi.listPlans({ status: "ACTIVE" }, { suppressForbiddenHandler: true }),
      billingApi.listAddons({ suppressForbiddenHandler: true }),
    ])
      .then(([detailRes, plansRes, addonsRes]) => {
        if (!active) return;
        setRawDetail(detailRes.data);
        setPlans(plansRes.data);
        setAddons(addonsRes.data.items.filter((a) => a.isActive));
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(
          sanitizeBillingMutationError(
            err,
            "Unable to load live subscription controls."
          ).message
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tenantId, canManage]);

  const effectiveStatus = rawDetail?.subscriptionState?.status ?? null;
  const profile = rawDetail?.commercialProfile ?? null;
  const actions = useMemo(
    () =>
      getSubscriptionAvailableActions(
        effectiveStatus,
        Boolean(profile?.cancelAtPeriodEnd)
      ),
    [effectiveStatus, profile?.cancelAtPeriodEnd]
  );

  if (!canManage) return null;

  const openModal = (kind: SubActionModalKind) => {
    setError(null);
    setConfirmed(false);
    setReason("");
    idemRef.current = null;
    if (kind === "change_plan" && profile) {
      setTargetPlanId(profile.planId);
      setTargetCycle(profile.billingCycle);
    }
    if (kind === "assign_addon") {
      const eligible = addons.filter(
        (a) =>
          (!profile || a.currency === profile.currency) &&
          (a.eligiblePlanIds.length === 0 ||
            !profile ||
            a.eligiblePlanIds.includes(profile.planId))
      );
      setSelectedAddonId(eligible[0]?.id ?? "");
      setAddonQty("1");
      setAddonExpiresAt("");
    }
    setActiveModal(kind);
  };

  const closeModal = () => {
    if (submitting) return;
    setActiveModal(null);
    setRemovingAddon(null);
    setError(null);
    setConfirmed(false);
    idemRef.current = null;
  };

  const handleConfirm = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (submitLockRef.current || !activeModal) return;
    setError(null);

    if (!confirmed) {
      setError(
        sanitizeBillingMutationError(
          new Error("Confirm this subscription operation before submitting.")
        )
      );
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      let msg = "Subscription updated.";
      let replayed = false;

      if (activeModal === "change_plan") {
        const body = {
          newPlanId: targetPlanId,
          billingCycle: targetCycle,
          prorationPolicy,
          issueProrationInvoice: issueInvoice,
          reason: reason.trim(),
        };
        idemRef.current = resolveLogicalIdempotencyKey(
          idemRef.current,
          JSON.stringify({ tenantId, activeModal, ...body }),
          "sa07-plan"
        );
        const res = await platformBillingApi.changeSubscriptionPlan(
          tenantId,
          body,
          idemRef.current.key,
          { suppressForbiddenHandler: true }
        );
        replayed = res.idempotentReplay;
        msg = `Plan changed (${res.data.eventType}). Net proration: ${formatBillingAmount(res.data.proration.netAmountMinor, profile?.currency)}.`;
      } else if (activeModal === "renew") {
        const body = {
          reason: reason.trim(),
          issueRenewalInvoice: issueInvoice,
        };
        idemRef.current = resolveLogicalIdempotencyKey(
          idemRef.current,
          JSON.stringify({ tenantId, activeModal, ...body }),
          "sa07-renew"
        );
        const res = await platformBillingApi.renewSubscription(
          tenantId,
          body,
          idemRef.current.key,
          { suppressForbiddenHandler: true }
        );
        replayed = res.idempotentReplay;
        msg = `Subscription renewed through ${res.data.periodEnd.slice(0, 10)}.`;
      } else if (activeModal === "grace") {
        const parsedGrace = graceDays.trim()
          ? Number.parseInt(graceDays.trim(), 10)
          : undefined;
        await platformBillingApi.enterGracePeriod(
          tenantId,
          {
            reason: reason.trim(),
            ...(parsedGrace !== undefined ? { graceDays: parsedGrace } : {}),
          },
          { suppressForbiddenHandler: true }
        );
        msg = "Subscription moved to GRACE_PERIOD.";
      } else if (activeModal === "suspend") {
        await platformBillingApi.suspendSubscription(tenantId, reason.trim(), {
          suppressForbiddenHandler: true,
        });
        msg = "Subscription suspended.";
      } else if (activeModal === "reactivate") {
        await platformBillingApi.reactivateSubscription(tenantId, reason.trim(), {
          suppressForbiddenHandler: true,
        });
        msg = "Subscription reactivated to ACTIVE.";
      } else if (activeModal === "cancel_eoc") {
        await platformBillingApi.cancelSubscription(
          tenantId,
          { mode: "END_OF_CYCLE", reason: reason.trim() },
          { suppressForbiddenHandler: true }
        );
        msg = "End-of-cycle cancellation scheduled.";
      } else if (activeModal === "cancel_immediate") {
        await platformBillingApi.cancelSubscription(
          tenantId,
          { mode: "IMMEDIATE", reason: reason.trim() },
          { suppressForbiddenHandler: true }
        );
        msg = "Subscription cancelled immediately (terminal state).";
      } else if (activeModal === "assign_addon") {
        const qty = Number.parseInt(addonQty, 10);
        await platformBillingApi.assignTenantAddon(
          tenantId,
          {
            addonId: selectedAddonId,
            quantity: qty,
            ...(addonExpiresAt.trim()
              ? { expiresAt: new Date(addonExpiresAt).toISOString() }
              : {}),
            ...(reason.trim() ? { reason: reason.trim() } : {}),
          },
          { suppressForbiddenHandler: true }
        );
        msg = "Add-on assigned to subscription.";
      } else if (activeModal === "remove_addon" && removingAddon) {
        await platformBillingApi.removeTenantAddon(
          tenantId,
          removingAddon.addonId,
          { suppressForbiddenHandler: true }
        );
        msg = `Removed add-on "${removingAddon.name}".`;
      } else if (activeModal === "update_usage") {
        const trimmedKey = usageKey.trim();
        const numericVal = Number.parseInt(usageValue.trim(), 10);
        if (!trimmedKey || !Number.isInteger(numericVal) || numericVal < 0) {
          throw new Error(
            "Provide a non-empty counter key and a non-negative integer value."
          );
        }
        await platformBillingApi.updateUsageCounters(
          tenantId,
          { [trimmedKey]: numericVal },
          { suppressForbiddenHandler: true }
        );
        msg = `Usage counter "${trimmedKey}" updated to ${numericVal}.`;
      }

      idemRef.current = null;
      setActiveModal(null);
      setRemovingAddon(null);
      setConfirmed(false);
      setSuccess({ message: msg, replayed });
      invalidateBillingAfterSubscriptionChange(tenantId);
      await loadData();
      onMutated?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(err, "Subscription action failed.")
      );
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Subscription Lifecycle Controls"
      className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-2xs text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
        <div>
          <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-primary" aria-hidden="true" />
            Subscription Lifecycle &amp; Add-On Controls
          </h2>
          <p className="text-[11px] text-muted-foreground">
            Protected by <code className="font-mono">billing.subscriptions.manage</code>, CSRF double-submit, and backend transition rules. Trial extension/end-trial endpoints are not supported by the backend.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted font-semibold"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          Refresh
        </button>
      </div>

      {success && (
        <BillingActionSuccessBanner
          title="Subscription Updated"
          message={success.message}
          idempotentReplay={success.replayed}
          onDismiss={() => setSuccess(null)}
        />
      )}

      {loadError && (
        <AlertBanner variant="error" title="Control State Unavailable">
          {loadError}
        </AlertBanner>
      )}

      {!loading && rawDetail && !profile && (
        <div className="space-y-3">
          <AlertBanner variant="info" title="No Commercial Subscription Profile">
            This tenant does not have a commercial billing profile yet. Create one below using an active plan.
          </AlertBanner>
          <CreateSubscriptionAction
            defaultTenantId={tenantId}
            label="Create Commercial Subscription"
            onSuccess={() => {
              void loadData();
              onMutated?.();
            }}
          />
        </div>
      )}

      {!loading && rawDetail && profile && (
        <div className="space-y-4">
          {actions.isTerminalCancelled && (
            <AlertBanner variant="warning" title="Terminal Cancelled Subscription">
              Backend transition rules treat <strong>CANCELLED</strong> as a terminal state — reactivation, renewal, plan changes, and add-on assignments are blocked.
            </AlertBanner>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!actions.canChangePlan}
              onClick={() => openModal("change_plan")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-semibold disabled:opacity-45"
            >
              <Repeat className="w-3.5 h-3.5" aria-hidden="true" />
              Change Plan / Interval
            </button>
            <button
              type="button"
              disabled={!actions.canRenew}
              onClick={() => openModal("renew")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-semibold disabled:opacity-45"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Renew Period
            </button>
            <button
              type="button"
              disabled={!actions.canEnterGrace}
              onClick={() => openModal("grace")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200 hover:bg-amber-500/20 font-semibold disabled:opacity-45"
            >
              <Timer className="w-3.5 h-3.5" aria-hidden="true" />
              Enter Grace Period
            </button>
            <button
              type="button"
              disabled={!actions.canSuspend}
              onClick={() => openModal("suspend")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200 hover:bg-rose-500/20 font-semibold disabled:opacity-45"
            >
              <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
              Suspend
            </button>
            <button
              type="button"
              disabled={!actions.canReactivate}
              onClick={() => openModal("reactivate")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/20 font-semibold disabled:opacity-45"
            >
              <PlayCircle className="w-3.5 h-3.5" aria-hidden="true" />
              Reactivate
            </button>
            <button
              type="button"
              disabled={!actions.canCancelEndOfCycle}
              onClick={() => openModal("cancel_eoc")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-semibold disabled:opacity-45"
            >
              <Ban className="w-3.5 h-3.5" aria-hidden="true" />
              Cancel at Period End
            </button>
            <button
              type="button"
              disabled={!actions.canCancelImmediate}
              onClick={() => openModal("cancel_immediate")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 font-semibold disabled:opacity-45"
            >
              <Ban className="w-3.5 h-3.5" aria-hidden="true" />
              Cancel Immediately
            </button>
            <button
              type="button"
              disabled={!actions.canAssignAddon}
              onClick={() => openModal("assign_addon")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-semibold disabled:opacity-45"
            >
              <PackagePlus className="w-3.5 h-3.5" aria-hidden="true" />
              Assign Add-On
            </button>
            <button
              type="button"
              onClick={() => openModal("update_usage")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-semibold"
            >
              <Gauge className="w-3.5 h-3.5" aria-hidden="true" />
              Update Usage Counter
            </button>
          </div>

          {rawDetail.addons.filter((a) => a.assignment.status === "ACTIVE").length >
            0 && (
            <div className="pt-2 border-t border-border/60 space-y-2">
              <span className="font-semibold text-muted-foreground uppercase tracking-wider text-[11px] block">
                Active Assigned Add-Ons (Remove Uses addonId)
              </span>
              <div className="flex flex-wrap gap-2">
                {rawDetail.addons
                  .filter((a) => a.assignment.status === "ACTIVE")
                  .map(({ assignment, addon }) => (
                    <div
                      key={assignment.id}
                      className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-border bg-muted/30"
                    >
                      <span className="font-semibold text-foreground">
                        {addon.name}
                      </span>
                      <Badge variant="neutral" size="sm">
                        Qty {assignment.quantity}
                      </Badge>
                      <button
                        type="button"
                        onClick={() => {
                          setRemovingAddon({
                            addonId: assignment.addonId,
                            name: addon.name,
                            code: addon.code,
                          });
                          openModal("remove_addon");
                        }}
                        className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline font-semibold"
                      >
                        <PackageMinus className="w-3 h-3" aria-hidden="true" />
                        Remove
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          )}

          <p className="text-[11px] text-muted-foreground">
            Note: <strong>cancel</strong>, <strong>suspend</strong>,{" "}
            <strong>reactivate</strong>, <strong>grace-period</strong>, add-on,
            and usage endpoints do not expose backend idempotency middleware
            (TD-SA07-003). Failed or uncertain calls are never retried
            automatically.
          </p>
        </div>
      )}

      <Modal
        isOpen={Boolean(activeModal)}
        onClose={closeModal}
        size="md"
        title={
          activeModal === "change_plan"
            ? "Change Plan / Billing Interval"
            : activeModal === "renew"
            ? "Renew Subscription Period"
            : activeModal === "grace"
            ? "Enter Grace Period"
            : activeModal === "suspend"
            ? "Suspend Subscription"
            : activeModal === "reactivate"
            ? "Reactivate Subscription"
            : activeModal === "cancel_eoc"
            ? "Schedule End-of-Cycle Cancellation"
            : activeModal === "cancel_immediate"
            ? "Cancel Subscription Immediately"
            : activeModal === "assign_addon"
            ? "Assign Add-On"
            : activeModal === "remove_addon"
            ? "Remove Active Add-On"
            : "Update Usage Counter"
        }
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={closeModal}
              disabled={submitting}
              className="px-3.5 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting || !confirmed}
              onClick={() => void handleConfirm()}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-50 ${
                activeModal === "cancel_immediate" || activeModal === "suspend"
                  ? "bg-rose-600 hover:bg-rose-700"
                  : "bg-primary hover:bg-primary/90"
              }`}
            >
              {submitting ? "Executing…" : "Confirm Action"}
            </button>
          </div>
        }
      >
        <form onSubmit={(e) => void handleConfirm(e)} className="space-y-3 text-xs">
          <BillingActionErrorBanner
            error={error}
            onVerifyState={() => {
              void loadData();
              onMutated?.();
            }}
            onRetrySameKey={
              error?.isUncertainOutcome &&
              (activeModal === "change_plan" || activeModal === "renew")
                ? () => void handleConfirm()
                : undefined
            }
            retryDisabled={submitting}
          />

          {profile && (
            <div className="p-2.5 rounded-lg border border-border bg-muted/30 flex flex-wrap justify-between gap-2">
              <span>
                Current: <strong className="font-mono">{profile.planId}</strong>{" "}
                ({profile.billingCycle})
              </span>
              <span className="font-mono font-bold">
                {effectiveStatus ?? "UNCONFIGURED"} • {profile.currency}
              </span>
            </div>
          )}

          {activeModal === "change_plan" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 sm:col-span-2">
                <span className="font-semibold">
                  Target Plan (same currency only: {profile?.currency})
                </span>
                <select
                  value={targetPlanId}
                  onChange={(e) => setTargetPlanId(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.id}) — {p.currency}
                      {profile && p.currency !== profile.currency
                        ? " [Currency Mismatch]"
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold">Billing Cycle</span>
                <select
                  value={targetCycle}
                  onChange={(e) =>
                    setTargetCycle(e.target.value as Sa07BillingCycle)
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                >
                  {SA07_BILLING_CYCLES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold">Proration Policy</span>
                <select
                  value={prorationPolicy}
                  onChange={(e) =>
                    setProrationPolicy(e.target.value as Sa07ProrationPolicy)
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                >
                  {SA07_PRORATION_POLICIES.map((pol) => (
                    <option key={pol} value={pol}>
                      {pol}
                    </option>
                  ))}
                </select>
              </label>
              <label className="inline-flex items-center gap-2 sm:col-span-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={issueInvoice}
                  onChange={(e) => setIssueInvoice(e.target.checked)}
                />
                <span>Issue proration invoice / credit note automatically</span>
              </label>
            </div>
          )}

          {activeModal === "renew" && (
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={issueInvoice}
                onChange={(e) => setIssueInvoice(e.target.checked)}
              />
              <span>Issue renewal invoice</span>
            </label>
          )}

          {activeModal === "grace" && (
            <label className="space-y-1 block">
              <span className="font-semibold">Grace Period Days (1–60)</span>
              <input
                type="number"
                min={1}
                max={60}
                value={graceDays}
                onChange={(e) => setGraceDays(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs font-mono"
              />
            </label>
          )}

          {activeModal === "assign_addon" && (
            <div className="space-y-3">
              <label className="space-y-1 block">
                <span className="font-semibold">Add-On *</span>
                <select
                  value={selectedAddonId}
                  onChange={(e) => setSelectedAddonId(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                >
                  <option value="">Select active add-on…</option>
                  {addons.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.code}) —{" "}
                      {formatBillingAmount(a.unitPriceMinor, a.currency)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold">Quantity *</span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={addonQty}
                    onChange={(e) => setAddonQty(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold">Expires At (optional)</span>
                  <input
                    type="datetime-local"
                    value={addonExpiresAt}
                    onChange={(e) => setAddonExpiresAt(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                  />
                </label>
              </div>
            </div>
          )}

          {activeModal === "remove_addon" && removingAddon && (
            <p className="text-muted-foreground">
              Removes active add-on{" "}
              <strong className="text-foreground">{removingAddon.name}</strong> (
              <code className="font-mono">{removingAddon.code}</code>) from this
              tenant and invalidates tenant entitlement caches.
            </p>
          )}

          {activeModal === "update_usage" && (
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-semibold">Counter Key *</span>
                <input
                  type="text"
                  required
                  value={usageKey}
                  onChange={(e) => setUsageKey(e.target.value)}
                  placeholder="e.g. sms_credits_used"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold">Non-Negative Integer *</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={usageValue}
                  onChange={(e) => setUsageValue(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs font-mono"
                />
              </label>
            </div>
          )}

          {activeModal !== "remove_addon" &&
            activeModal !== "update_usage" && (
              <label className="space-y-1 block">
                <span className="font-semibold">
                  Reason{activeModal === "assign_addon" ? " (optional)" : " *"}
                </span>
                <textarea
                  rows={2}
                  minLength={activeModal === "assign_addon" ? undefined : 3}
                  maxLength={500}
                  required={activeModal !== "assign_addon"}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Document business justification for audit history…"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                />
              </label>
            )}

          {activeModal === "cancel_immediate" && (
            <AlertBanner variant="error" title="Irreversible Action">
              Immediate cancellation is terminal — the backend forbids
              reactivating or renewing a CANCELLED subscription and cancels
              pending dunning/outbox rows.
            </AlertBanner>
          )}

          <label className="flex items-start gap-2 p-2.5 rounded-lg border border-border bg-muted/20 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I confirm executing this authoritative backend operation for
              tenant <code className="font-mono">{tenantId.slice(0, 8)}…</code>.
            </span>
          </label>
        </form>
      </Modal>
    </section>
  );
}
