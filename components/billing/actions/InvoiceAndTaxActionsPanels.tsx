"use client";

import React, { useEffect, useRef, useState } from "react";
import { Ban, FilePlus2, Percent, Plus, Trash2 } from "lucide-react";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { billingApi } from "@/lib/api/billingApi";
import {
  platformBillingApi,
  type BillingTaxConfigDto,
} from "@/lib/api/platformBillingApi";
import { platformQueryInvalidator, platformQueryKeys } from "@/lib/api/queryUtils";
import { formatBillingAmount } from "@/lib/billing/billingMapper";
import {
  BILLING_MUTATION_PERMISSIONS,
  SA07_BILLING_CYCLES,
  SA07_TAX_MODES,
  formatBasisPointsAsPercent,
  parsePercentToBasisPoints,
  parsePositiveMajorToMinorUnits,
  resolveLogicalIdempotencyKey,
  sanitizeBillingMutationError,
  type IdempotencyDraftState,
  type Sa07BillingCycle,
  type Sa07TaxMode,
  type SanitizedBillingMutationError,
} from "@/lib/billing/billingManagement";
import {
  BillingActionErrorBanner,
  BillingActionSuccessBanner,
} from "./BillingActionErrorBanner";

function invalidateInvoicesAndOverview(): void {
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.invoices.all);
  platformQueryInvalidator.invalidate(platformQueryKeys.billing.overview());
  platformQueryInvalidator.invalidate(platformQueryKeys.overview());
}

interface UsageChargeDraft {
  id: number;
  description: string;
  referenceKey: string;
  quantity: string;
  unitMajor: string;
}

export function InvoiceHeaderActions({
  onChanged,
}: {
  onChanged?: () => void;
}) {
  const { can } = usePlatformAuth();
  const canRead = can(BILLING_MUTATION_PERMISSIONS.subscriptionsRead);
  const canManageInvoices = can(BILLING_MUTATION_PERMISSIONS.invoicesManage);

  const [showGenerate, setShowGenerate] = useState(false);
  const [showTaxes, setShowTaxes] = useState(false);

  const [taxes, setTaxes] = useState<BillingTaxConfigDto[]>([]);
  const [taxesLoading, setTaxesLoading] = useState(false);
  const [taxesError, setTaxesError] = useState<string | null>(null);

  // Generate invoice form
  const [tenantId, setTenantId] = useState("");
  const [billingCycle, setBillingCycle] = useState<string>("");
  const [dueInDays, setDueInDays] = useState("14");
  const [discountCode, setDiscountCode] = useState("");
  const [taxConfigId, setTaxConfigId] = useState("");
  const [usageCurrency, setUsageCurrency] = useState("NGN");
  const [usageCharges, setUsageCharges] = useState<UsageChargeDraft[]>([]);
  const [notes, setNotes] = useState("");
  const [genConfirmed, setGenConfirmed] = useState(false);
  const [genSubmitting, setGenSubmitting] = useState(false);
  const [genError, setGenError] = useState<SanitizedBillingMutationError | null>(
    null
  );

  // Tax creation form
  const [taxCode, setTaxCode] = useState("");
  const [taxName, setTaxName] = useState("");
  const [taxCountry, setTaxCountry] = useState("NG");
  const [taxRegion, setTaxRegion] = useState("");
  const [taxMode, setTaxMode] = useState<Sa07TaxMode>("EXCLUSIVE");
  const [taxPercent, setTaxPercent] = useState("7.5");
  const [taxIsDefault, setTaxIsDefault] = useState(false);
  const [taxSubmitting, setTaxSubmitting] = useState(false);
  const [taxError, setTaxError] = useState<SanitizedBillingMutationError | null>(
    null
  );

  const [success, setSuccess] = useState<{
    message: string;
    replayed: boolean;
  } | null>(null);

  const genLockRef = useRef(false);
  const taxLockRef = useRef(false);
  const genIdemRef = useRef<IdempotencyDraftState | null>(null);
  const taxIdemRef = useRef<IdempotencyDraftState | null>(null);
  const lineSeqRef = useRef(1);

  const loadTaxes = async () => {
    setTaxesLoading(true);
    setTaxesError(null);
    try {
      const res = await platformBillingApi.listTaxConfigs({
        suppressForbiddenHandler: true,
      });
      setTaxes(res.data.items);
    } catch (err) {
      setTaxesError(
        sanitizeBillingMutationError(err, "Unable to load tax configurations.")
          .message
      );
    } finally {
      setTaxesLoading(false);
    }
  };

  useEffect(() => {
    if ((!showGenerate && !showTaxes) || !canRead) return;
    let active = true;
    platformBillingApi
      .listTaxConfigs({ suppressForbiddenHandler: true })
      .then((res) => {
        if (!active) return;
        setTaxes(res.data.items);
        setTaxesError(null);
      })
      .catch((err) => {
        if (!active) return;
        setTaxesError(
          sanitizeBillingMutationError(err, "Unable to load tax configurations.")
            .message
        );
      })
      .finally(() => {
        if (active) setTaxesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [showGenerate, showTaxes, canRead]);

  if (!canManageInvoices && !canRead) return null;

  const handleGenerateInvoice = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (genLockRef.current) return;
    setGenError(null);

    if (!genConfirmed) {
      setGenError(
        sanitizeBillingMutationError(
          new Error("Confirm invoice generation details before submitting.")
        )
      );
      return;
    }

    const parsedDue = Number.parseInt(dueInDays, 10);
    if (!Number.isInteger(parsedDue) || parsedDue < 0 || parsedDue > 180) {
      setGenError(
        sanitizeBillingMutationError(
          new Error("Due-in days must be a whole number between 0 and 180.")
        )
      );
      return;
    }

    const normalizedCharges: Array<{
      description: string;
      referenceKey?: string;
      quantity: number;
      unitAmountMinor: number;
    }> = [];
    for (const row of usageCharges) {
      const qty = Number.parseInt(row.quantity, 10);
      if (!Number.isInteger(qty) || qty <= 0) {
        setGenError(
          sanitizeBillingMutationError(
            new Error("Usage charge quantity must be a positive integer.")
          )
        );
        return;
      }
      const parsedAmount = parsePositiveMajorToMinorUnits(
        row.unitMajor,
        usageCurrency
      );
      if (!parsedAmount.ok) {
        setGenError(sanitizeBillingMutationError(new Error(parsedAmount.error)));
        return;
      }
      normalizedCharges.push({
        description: row.description.trim(),
        ...(row.referenceKey.trim()
          ? { referenceKey: row.referenceKey.trim() }
          : {}),
        quantity: qty,
        unitAmountMinor: parsedAmount.minor,
      });
    }

    const payload = {
      tenantId: tenantId.trim().toLowerCase(),
      ...(billingCycle ? { billingCycle: billingCycle as Sa07BillingCycle } : {}),
      dueInDays: parsedDue,
      ...(discountCode.trim()
        ? { discountCode: discountCode.trim().toUpperCase() }
        : {}),
      ...(taxConfigId ? { taxConfigId } : {}),
      includeUsageCharges: normalizedCharges,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    };

    genIdemRef.current = resolveLogicalIdempotencyKey(
      genIdemRef.current,
      JSON.stringify(payload),
      "sa07-inv"
    );

    genLockRef.current = true;
    setGenSubmitting(true);
    try {
      const res = await platformBillingApi.generateInvoice(
        payload,
        genIdemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidateInvoicesAndOverview();
      setSuccess({
        message: `Invoice ${res.data.invoice.invoiceNumber} (${formatBillingAmount(res.data.invoice.totalMinor, res.data.invoice.currency)}) issued by backend.`,
        replayed: res.idempotentReplay,
      });
      genIdemRef.current = null;
      setShowGenerate(false);
      setGenConfirmed(false);
      setUsageCharges([]);
      setNotes("");
      onChanged?.();
    } catch (err) {
      setGenError(
        sanitizeBillingMutationError(err, "Failed to generate invoice.")
      );
    } finally {
      genLockRef.current = false;
      setGenSubmitting(false);
    }
  };

  const handleCreateTax = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (taxLockRef.current) return;
    setTaxError(null);

    const parsedBps = parsePercentToBasisPoints(taxPercent);
    if (!parsedBps.ok) {
      setTaxError(sanitizeBillingMutationError(new Error(parsedBps.error)));
      return;
    }

    const payload = {
      code: taxCode.trim().toUpperCase(),
      name: taxName.trim(),
      ...(taxCountry.trim() ? { country: taxCountry.trim().toUpperCase() } : {}),
      ...(taxRegion.trim() ? { region: taxRegion.trim() } : {}),
      taxMode,
      rateBasisPoints: parsedBps.basisPoints,
      isDefault: taxIsDefault,
    };

    taxIdemRef.current = resolveLogicalIdempotencyKey(
      taxIdemRef.current,
      JSON.stringify(payload),
      "sa07-tax"
    );

    taxLockRef.current = true;
    setTaxSubmitting(true);
    try {
      const res = await platformBillingApi.createTaxConfig(
        payload,
        taxIdemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      setSuccess({
        message: `Tax configuration ${res.data.code} (${formatBasisPointsAsPercent(res.data.rateBasisPoints)}) created.`,
        replayed: res.idempotentReplay,
      });
      taxIdemRef.current = null;
      setTaxCode("");
      setTaxName("");
      setTaxRegion("");
      setTaxIsDefault(false);
      await loadTaxes();
    } catch (err) {
      setTaxError(
        sanitizeBillingMutationError(err, "Unable to create tax configuration.")
      );
    } finally {
      taxLockRef.current = false;
      setTaxSubmitting(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {canManageInvoices && (
          <button
            type="button"
            onClick={() => {
              setGenError(null);
              setGenConfirmed(false);
              setTaxesLoading(true);
              setTaxesError(null);
              setShowGenerate(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors"
          >
            <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" />
            Generate Invoice
          </button>
        )}
        {canRead && (
          <button
            type="button"
            onClick={() => {
              setTaxError(null);
              setTaxesLoading(true);
              setTaxesError(null);
              setShowTaxes(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors"
          >
            <Percent className="w-3.5 h-3.5" aria-hidden="true" />
            Tax Configurations
          </button>
        )}
      </div>

      {success && (
        <BillingActionSuccessBanner
          title="Operation Confirmed"
          message={success.message}
          idempotentReplay={success.replayed}
          onDismiss={() => setSuccess(null)}
        />
      )}

      {/* Generate Invoice Modal */}
      <Modal
        isOpen={showGenerate}
        onClose={() => {
          if (!genSubmitting) setShowGenerate(false);
        }}
        size="lg"
        title="Generate Commercial Invoice"
        description="POST /api/platform/v1/billing/invoices — durable PostgreSQL + Redis idempotency and server-authoritative BigInt tax/discount math."
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={genSubmitting}
              onClick={() => setShowGenerate(false)}
              className="px-3.5 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={genSubmitting || !genConfirmed}
              onClick={() => void handleGenerateInvoice()}
              className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50"
            >
              {genSubmitting ? "Issuing…" : "Issue Invoice"}
            </button>
          </div>
        }
      >
        <form
          onSubmit={(e) => void handleGenerateInvoice(e)}
          className="space-y-4 text-xs"
        >
          <BillingActionErrorBanner
            error={genError}
            onVerifyState={() => {
              invalidateInvoicesAndOverview();
              onChanged?.();
            }}
            onRetrySameKey={
              genError?.isUncertainOutcome
                ? () => void handleGenerateInvoice()
                : undefined
            }
            retryDisabled={genSubmitting}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 sm:col-span-2">
              <span className="font-semibold">Tenant UUID *</span>
              <input
                type="text"
                required
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                placeholder="Tenant UUID with an active commercial profile"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono text-xs"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Billing Interval (optional)</span>
              <select
                value={billingCycle}
                onChange={(e) => setBillingCycle(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
              >
                <option value="">Use subscription profile interval</option>
                {SA07_BILLING_CYCLES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Due In Days (0–180) *</span>
              <input
                type="number"
                min={0}
                max={180}
                required
                value={dueInDays}
                onChange={(e) => setDueInDays(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Tax Configuration (optional)</span>
              <select
                value={taxConfigId}
                onChange={(e) => setTaxConfigId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
              >
                <option value="">Use profile / default tax</option>
                {taxes
                  .filter((t) => t.isActive)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} — {formatBasisPointsAsPercent(t.rateBasisPoints)}{" "}
                      ({t.taxMode})
                    </option>
                  ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Discount Code (optional)</span>
              <input
                type="text"
                value={discountCode}
                onChange={(e) => setDiscountCode(e.target.value.toUpperCase())}
                placeholder="e.g. WELCOME10"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono uppercase text-xs"
              />
            </label>
          </div>

          <div className="space-y-2 border-t border-border/60 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                Additional Usage Charges (optional)
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={3}
                  value={usageCurrency}
                  onChange={(e) => setUsageCurrency(e.target.value.toUpperCase())}
                  aria-label="Usage charge currency decimals"
                  className="w-16 px-2 py-1 rounded border border-border bg-background font-mono uppercase text-[11px]"
                />
                <button
                  type="button"
                  onClick={() =>
                    setUsageCharges((prev) => [
                      ...prev,
                      {
                        id: lineSeqRef.current++,
                        description: "",
                        referenceKey: "",
                        quantity: "1",
                        unitMajor: "",
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-muted/40 hover:bg-muted font-semibold"
                >
                  <Plus className="w-3 h-3" aria-hidden="true" />
                  Add Line
                </button>
              </div>
            </div>
            {usageCharges.map((line) => (
              <div
                key={line.id}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2 rounded-lg border border-border bg-muted/20"
              >
                <input
                  type="text"
                  required
                  value={line.description}
                  onChange={(e) =>
                    setUsageCharges((prev) =>
                      prev.map((x) =>
                        x.id === line.id
                          ? { ...x, description: e.target.value }
                          : x
                      )
                    )
                  }
                  placeholder="Line description"
                  className="sm:col-span-5 px-2 py-1 rounded border border-border bg-background"
                />
                <input
                  type="number"
                  min={1}
                  required
                  value={line.quantity}
                  onChange={(e) =>
                    setUsageCharges((prev) =>
                      prev.map((x) =>
                        x.id === line.id
                          ? { ...x, quantity: e.target.value }
                          : x
                      )
                    )
                  }
                  placeholder="Qty"
                  className="sm:col-span-2 px-2 py-1 rounded border border-border bg-background font-mono"
                />
                <input
                  type="text"
                  required
                  value={line.unitMajor}
                  onChange={(e) =>
                    setUsageCharges((prev) =>
                      prev.map((x) =>
                        x.id === line.id
                          ? { ...x, unitMajor: e.target.value }
                          : x
                      )
                    )
                  }
                  placeholder={`Unit (${usageCurrency})`}
                  className="sm:col-span-4 px-2 py-1 rounded border border-border bg-background font-mono"
                />
                <button
                  type="button"
                  aria-label="Remove usage line"
                  onClick={() =>
                    setUsageCharges((prev) =>
                      prev.filter((x) => x.id !== line.id)
                    )
                  }
                  className="sm:col-span-1 text-rose-600 flex justify-center"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>

          <label className="space-y-1 block">
            <span className="font-semibold">Notes (optional)</span>
            <textarea
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
            />
          </label>

          <label className="flex items-start gap-2 p-2.5 rounded-lg border border-border bg-muted/20 cursor-pointer">
            <input
              type="checkbox"
              checked={genConfirmed}
              onChange={(e) => setGenConfirmed(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I confirm issuing this invoice. The backend computes exact
              minor-unit totals, sequence number, discounts, and taxes in the
              tenant subscription&apos;s currency.
            </span>
          </label>
        </form>
      </Modal>

      {/* Tax Configurations Modal */}
      <Modal
        isOpen={showTaxes}
        onClose={() => {
          if (!taxSubmitting) setShowTaxes(false);
        }}
        size="lg"
        title="Platform Tax Configurations"
        description="GET / POST /api/platform/v1/billing/taxes (existing configs cannot be edited or deleted via backend API)."
        footer={
          <button
            type="button"
            onClick={() => setShowTaxes(false)}
            className="px-3.5 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted"
          >
            Close
          </button>
        }
      >
        <div className="space-y-4 text-xs">
          {taxesError && (
            <AlertBanner variant="error" title="Tax Load Error">
              {taxesError}
            </AlertBanner>
          )}
          <div className="border border-border rounded-lg overflow-hidden">
            <table className="w-full border-collapse">
              <thead>
                <tr className="bg-muted/40 border-b border-border text-left text-muted-foreground">
                  <th className="px-3 py-2 font-semibold">Code</th>
                  <th className="px-3 py-2 font-semibold">Name</th>
                  <th className="px-3 py-2 font-semibold">Region</th>
                  <th className="px-3 py-2 font-semibold">Rate / Mode</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {taxesLoading ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-muted-foreground">
                      Loading tax configurations…
                    </td>
                  </tr>
                ) : taxes.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-muted-foreground">
                      No tax configurations found.
                    </td>
                  </tr>
                ) : (
                  taxes.map((t) => (
                    <tr key={t.id}>
                      <td className="px-3 py-2 font-mono font-semibold">
                        {t.code}
                      </td>
                      <td className="px-3 py-2">{t.name}</td>
                      <td className="px-3 py-2 font-mono text-muted-foreground">
                        {t.country || "ALL"}
                        {t.region ? ` / ${t.region}` : ""}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {formatBasisPointsAsPercent(t.rateBasisPoints)} (
                        {t.taxMode})
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex gap-1">
                          <Badge
                            variant={t.isActive ? "success" : "neutral"}
                            size="sm"
                          >
                            {t.isActive ? "Active" : "Inactive"}
                          </Badge>
                          {t.isDefault && (
                            <Badge variant="info" size="sm">
                              Default
                            </Badge>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {canManageInvoices && (
            <form
              onSubmit={(e) => void handleCreateTax(e)}
              className="p-4 rounded-xl border border-border bg-muted/20 space-y-3"
            >
              <h3 className="font-bold text-foreground">
                Add Tax Configuration (Idempotent)
              </h3>
              <BillingActionErrorBanner
                error={taxError}
                onVerifyState={() => void loadTaxes()}
                onRetrySameKey={
                  taxError?.isUncertainOutcome
                    ? () => void handleCreateTax()
                    : undefined
                }
                retryDisabled={taxSubmitting}
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  required
                  value={taxCode}
                  onChange={(e) => setTaxCode(e.target.value.toUpperCase())}
                  placeholder="Code (e.g. UK_VAT_20)"
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono uppercase"
                />
                <input
                  type="text"
                  required
                  value={taxName}
                  onChange={(e) => setTaxName(e.target.value)}
                  placeholder="Display name"
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background sm:col-span-2"
                />
                <input
                  type="text"
                  maxLength={2}
                  value={taxCountry}
                  onChange={(e) => setTaxCountry(e.target.value.toUpperCase())}
                  placeholder="ISO-2 (e.g. NG)"
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono uppercase"
                />
                <input
                  type="text"
                  value={taxRegion}
                  onChange={(e) => setTaxRegion(e.target.value)}
                  placeholder="Region (optional)"
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background"
                />
                <select
                  value={taxMode}
                  onChange={(e) => setTaxMode(e.target.value as Sa07TaxMode)}
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background"
                >
                  {SA07_TAX_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={taxPercent}
                  onChange={(e) => setTaxPercent(e.target.value)}
                  placeholder="Rate % (e.g. 7.5)"
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
                />
                <label className="inline-flex items-center gap-2 sm:col-span-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={taxIsDefault}
                    onChange={(e) => setTaxIsDefault(e.target.checked)}
                  />
                  <span>Set as platform default tax</span>
                </label>
              </div>
              <button
                type="submit"
                disabled={taxSubmitting}
                className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold hover:bg-primary/90 disabled:opacity-50"
              >
                {taxSubmitting ? "Creating…" : "Create Tax Config"}
              </button>
            </form>
          )}
        </div>
      </Modal>
    </div>
  );
}

// ─── Void Invoice Action Button ──────────────────────────────────────────────

export function InvoiceVoidAction({
  invoiceId,
  invoiceNumber,
  status,
  onVoided,
}: {
  invoiceId: string;
  invoiceNumber: string;
  status: string;
  onVoided?: () => void;
}) {
  const { can } = usePlatformAuth();
  const canManageInvoices = can(BILLING_MUTATION_PERMISSIONS.invoicesManage);
  const [open, setOpen] = useState(false);
  const [loadedInvoice, setLoadedInvoice] = useState<{
    totalMinor: number;
    amountPaidMinor: number;
    creditAppliedMinor: number;
    currency: string;
    status: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedBillingMutationError | null>(null);

  const lockRef = useRef(false);
  const idemRef = useRef<IdempotencyDraftState | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    billingApi
      .getInvoiceDetail(invoiceId, { suppressForbiddenHandler: true })
      .then((res) => {
        if (!active) return;
        const inv = res.data.invoice;
        setLoadedInvoice({
          totalMinor: inv.totalMinor,
          amountPaidMinor: inv.amountPaidMinor,
          creditAppliedMinor: inv.creditAppliedMinor,
          currency: inv.currency,
          status: inv.status,
        });
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          sanitizeBillingMutationError(
            err,
            "Unable to load authoritative invoice state."
          )
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, invoiceId]);

  if (!canManageInvoices) return null;

  const isAlreadyBlocked = status === "VOID" || status === "PAID";
  const serverBlockedReason = loadedInvoice
    ? loadedInvoice.status === "VOID"
      ? "Invoice is already voided."
      : loadedInvoice.amountPaidMinor > 0
      ? "Cannot void an invoice with recorded payments."
      : loadedInvoice.creditAppliedMinor > 0
      ? "Cannot void an invoice with applied credit."
      : null
    : null;

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (lockRef.current || serverBlockedReason || !loadedInvoice) return;
    setError(null);
    if (!confirmed) {
      setError(
        sanitizeBillingMutationError(
          new Error("Confirm voiding this invoice before submitting.")
        )
      );
      return;
    }

    idemRef.current = resolveLogicalIdempotencyKey(
      idemRef.current,
      JSON.stringify({ invoiceId, reason: reason.trim() }),
      "sa07-void"
    );

    lockRef.current = true;
    setSubmitting(true);
    try {
      await platformBillingApi.voidInvoice(
        invoiceId,
        reason.trim(),
        idemRef.current.key,
        { suppressForbiddenHandler: true }
      );
      invalidateInvoicesAndOverview();
      idemRef.current = null;
      setOpen(false);
      onVoided?.();
    } catch (err) {
      setError(
        sanitizeBillingMutationError(err, "Unable to void invoice.")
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
        disabled={isAlreadyBlocked}
        title={isAlreadyBlocked ? "Paid or void invoices cannot be voided." : "Void this unpaid invoice"}
        onClick={() => {
          setError(null);
          setLoadedInvoice(null);
          setLoading(true);
          setReason("");
          setConfirmed(false);
          idemRef.current = null;
          setOpen(true);
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-500/20 disabled:opacity-45"
      >
        <Ban className="w-3.5 h-3.5" aria-hidden="true" />
        Void Invoice
      </button>

      <Modal
        isOpen={open}
        onClose={() => {
          if (!submitting) setOpen(false);
        }}
        size="md"
        title={`Void Invoice ${invoiceNumber}`}
        description="POST /api/platform/v1/billing/invoices/:id/void — irreversible, requires Idempotency-Key and audit reason."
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
                !loadedInvoice ||
                Boolean(serverBlockedReason) ||
                !confirmed ||
                reason.trim().length < 3
              }
              onClick={() => void handleSubmit()}
              className="px-3.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
            >
              {submitting ? "Voiding…" : "Confirm Void"}
            </button>
          </div>
        }
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 text-xs">
          <BillingActionErrorBanner
            error={error}
            onVerifyState={() => {
              invalidateInvoicesAndOverview();
              onVoided?.();
            }}
            onRetrySameKey={
              error?.isUncertainOutcome ? () => void handleSubmit() : undefined
            }
            retryDisabled={submitting}
          />
          {loading ? (
            <p className="text-muted-foreground">
              Checking authoritative invoice balance and payments…
            </p>
          ) : serverBlockedReason ? (
            <AlertBanner variant="warning" title="Void Blocked">
              {serverBlockedReason}
            </AlertBanner>
          ) : loadedInvoice ? (
            <>
              <p className="text-muted-foreground">
                Voiding <strong className="font-mono">{invoiceNumber}</strong> (
                <strong className="font-mono">
                  {formatBillingAmount(
                    loadedInvoice.totalMinor,
                    loadedInvoice.currency
                  )}
                </strong>
                ) sets its status to <strong>VOID</strong> permanently.
              </p>
              <label className="space-y-1 block">
                <span className="font-semibold">
                  Mandatory Reason (3–500 chars) *
                </span>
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
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>I confirm voiding this invoice permanently.</span>
              </label>
            </>
          ) : null}
        </form>
      </Modal>
    </>
  );
}
