"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Edit3, Layers, Package, Plus, Save, Search } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Badge } from "@/components/ui/Badge";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { billingApi } from "@/lib/api/billingApi";
import {
  platformCatalogApi,
  type CatalogAddonDto,
  type CatalogFeatureDto,
  type CatalogModuleDto,
  type UpdatePlanRequest,
} from "@/lib/api/platformCatalogApi";
import type { PlanDetailViewModel } from "@/lib/billing/billingCatalogMapper";
import {
  formatEnumTitle,
  formatMinorToMajorInput,
  getAllowedNextPlanStatuses,
  isCanonicalPlanId,
  parseMajorToMinorUnits,
  PLATFORM_ADDON_PRICING_MODELS,
  PLATFORM_BILLING_CYCLES,
  PLATFORM_PLAN_STATUSES,
  PLATFORM_PRORATION_POLICIES,
  sanitizeCatalogError,
  type PlatformAddonPricingModel,
  type PlatformBillingCycle,
  type PlatformPlanStatus,
  type PlatformProrationPolicy,
  type SanitizedCatalogError,
} from "@/lib/catalog/catalogManagement";
import { CatalogErrorBanner } from "./CatalogErrorBanner";

function parseNullablePositiveInt(raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) return { ok: false, error: "Must be a positive whole number or blank for unlimited." };
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < 1) {
    return { ok: false, error: "Must be at least 1 (or leave blank for unlimited)." };
  }
  return { ok: true, value: n };
}

function parseNonNegInt(raw: string, label: string, max: number): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return { ok: false, error: `${label} must be a whole number.` };
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < 0 || n > max) {
    return { ok: false, error: `${label} must be between 0 and ${max}.` };
  }
  return { ok: true, value: n };
}

function parseCommaList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

// ─── 1. Plan Edit Modal (`PATCH /api/platform/v1/plans/:planId`) ─────────────

interface PlanEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  detail: PlanDetailViewModel;
  onSaved: () => void;
}

export function PlanEditModal({
  isOpen,
  onClose,
  detail,
  onSaved,
}: PlanEditModalProps) {
  const plan = detail.plan;
  const currentStatus = (PLATFORM_PLAN_STATUSES as readonly string[]).includes(
    plan.backendStatus.toUpperCase()
  )
    ? (plan.backendStatus.toUpperCase() as PlatformPlanStatus)
    : "ACTIVE";

  const [name, setName] = useState(plan.name);
  const [tier, setTier] = useState(plan.backendTier);
  const [description, setDescription] = useState(plan.description ?? "");
  const [status, setStatus] = useState<PlatformPlanStatus>(currentStatus);
  const [currency, setCurrency] = useState(plan.currency);
  const [rawMinor, setRawMinor] = useState({
    monthly: 0,
    quarterly: 0,
    termly: 0,
    annual: 0,
  });
  const [monthly, setMonthly] = useState("0");
  const [quarterly, setQuarterly] = useState("0");
  const [termly, setTermly] = useState("0");
  const [annual, setAnnual] = useState("0");
  const [loadingPrices, setLoadingPrices] = useState(false);
  const [trialDays, setTrialDays] = useState(String(plan.trialDays));
  const [graceDays, setGraceDays] = useState(String(plan.graceDays));
  const [prorationPolicy, setProrationPolicy] = useState<PlatformProrationPolicy>(
    (PLATFORM_PRORATION_POLICIES as readonly string[]).includes(plan.prorationPolicy)
      ? (plan.prorationPolicy as PlatformProrationPolicy)
      : "IMMEDIATE_PRORATED"
  );
  const [maxUsers, setMaxUsers] = useState(plan.limits.maxUsers.value === null ? "" : String(plan.limits.maxUsers.value));
  const [maxStudents, setMaxStudents] = useState(plan.limits.maxStudents.value === null ? "" : String(plan.limits.maxStudents.value));
  const [maxCampuses, setMaxCampuses] = useState(plan.limits.maxCampuses.value === null ? "" : String(plan.limits.maxCampuses.value));
  const [maxStorageGb, setMaxStorageGb] = useState(plan.limits.maxStorageGb.value === null ? "" : String(plan.limits.maxStorageGb.value));
  const [isPublic, setIsPublic] = useState(plan.isPublic);
  const [sortOrder, setSortOrder] = useState(String(plan.sortOrder));
  const [confirmed, setConfirmed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedCatalogError | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setName(plan.name);
      setTier(plan.backendTier);
      setDescription(plan.description ?? "");
      setStatus(currentStatus);
      setCurrency(plan.currency);
      setTrialDays(String(plan.trialDays));
      setGraceDays(String(plan.graceDays));
      setProrationPolicy(
        (PLATFORM_PRORATION_POLICIES as readonly string[]).includes(plan.prorationPolicy)
          ? (plan.prorationPolicy as PlatformProrationPolicy)
          : "IMMEDIATE_PRORATED"
      );
      setMaxUsers(plan.limits.maxUsers.value === null ? "" : String(plan.limits.maxUsers.value));
      setMaxStudents(plan.limits.maxStudents.value === null ? "" : String(plan.limits.maxStudents.value));
      setMaxCampuses(plan.limits.maxCampuses.value === null ? "" : String(plan.limits.maxCampuses.value));
      setMaxStorageGb(plan.limits.maxStorageGb.value === null ? "" : String(plan.limits.maxStorageGb.value));
      setIsPublic(plan.isPublic);
      setSortOrder(String(plan.sortOrder));
      setConfirmed(false);
      setError(null);
      setValidationError(null);
      setLoadingPrices(true);
    });

    billingApi
      .listPlans()
      .then((res) => {
        if (cancelled) return;
        const found = res.data.find((p) => p.id === plan.id);
        if (!found) {
          setError({
            title: "Plan Not Found",
            message: `Could not reload current minor-unit pricing for "${plan.id}".`,
            statusCode: 404,
            code: "NOT_FOUND",
            reasonCode: null,
            isCsrfError: false,
            isAuthExpired: false,
            isPermissionDenied: false,
            isConflict: false,
            isNotFound: true,
            isValidationError: false,
            isRateLimited: false,
            isUncertainOutcome: false,
            retryAfterSeconds: null,
          });
          return;
        }
        setRawMinor({
          monthly: found.monthlyPriceMinor,
          quarterly: found.quarterlyPriceMinor,
          termly: found.termlyPriceMinor,
          annual: found.annualPriceMinor,
        });
        setCurrency(found.currency);
        setMonthly(formatMinorToMajorInput(found.monthlyPriceMinor, found.currency));
        setQuarterly(formatMinorToMajorInput(found.quarterlyPriceMinor, found.currency));
        setTermly(formatMinorToMajorInput(found.termlyPriceMinor, found.currency));
        setAnnual(formatMinorToMajorInput(found.annualPriceMinor, found.currency));
      })
      .catch((err) => {
        if (cancelled) return;
        setError(sanitizeCatalogError(err, "Unable to reload authoritative plan pricing."));
      })
      .finally(() => {
        if (!cancelled) setLoadingPrices(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, plan, currentStatus]);

  const allowedStatuses = useMemo(
    () => getAllowedNextPlanStatuses(currentStatus),
    [currentStatus]
  );

  const isStatusTerminal = currentStatus === "ARCHIVED";
  const isArchiving = currentStatus !== "ARCHIVED" && status === "ARCHIVED";
  const isCanonical = isCanonicalPlanId(plan.id);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);
    setValidationError(null);

    const trimmedCurrency = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(trimmedCurrency)) {
      setValidationError("Currency must be a 3-letter ISO-4217 code.");
      return;
    }

    const pMonthly = parseMajorToMinorUnits(monthly, trimmedCurrency);
    if (!pMonthly.ok) return setValidationError(`Monthly price: ${pMonthly.error}`);
    const pQuarterly = parseMajorToMinorUnits(quarterly, trimmedCurrency);
    if (!pQuarterly.ok) return setValidationError(`Quarterly price: ${pQuarterly.error}`);
    const pTermly = parseMajorToMinorUnits(termly, trimmedCurrency);
    if (!pTermly.ok) return setValidationError(`Termly price: ${pTermly.error}`);
    const pAnnual = parseMajorToMinorUnits(annual, trimmedCurrency);
    if (!pAnnual.ok) return setValidationError(`Annual price: ${pAnnual.error}`);

    const pTrial = parseNonNegInt(trialDays, "Trial days", 365);
    if (!pTrial.ok) return setValidationError(pTrial.error);
    const pGrace = parseNonNegInt(graceDays, "Grace days", 90);
    if (!pGrace.ok) return setValidationError(pGrace.error);
    const pSort = parseNonNegInt(sortOrder, "Sort order", Number.MAX_SAFE_INTEGER);
    if (!pSort.ok) return setValidationError(pSort.error);

    const pUsers = parseNullablePositiveInt(maxUsers);
    if (!pUsers.ok) return setValidationError(`Max users: ${pUsers.error}`);
    const pStudents = parseNullablePositiveInt(maxStudents);
    if (!pStudents.ok) return setValidationError(`Max students: ${pStudents.error}`);
    const pCampuses = parseNullablePositiveInt(maxCampuses);
    if (!pCampuses.ok) return setValidationError(`Max campuses: ${pCampuses.error}`);
    const pStorage = parseNullablePositiveInt(maxStorageGb);
    if (!pStorage.ok) return setValidationError(`Max storage GB: ${pStorage.error}`);

    const patch: UpdatePlanRequest = {};
    if (name.trim() !== plan.name) patch.name = name.trim();
    if (tier.trim() !== plan.backendTier) patch.tier = tier.trim();
    if ((description.trim() || null) !== (plan.description ?? null)) {
      patch.description = description.trim() || null;
    }
    if (status !== currentStatus) patch.status = status;
    if (trimmedCurrency !== plan.currency) patch.currency = trimmedCurrency;
    if (pMonthly.minor !== rawMinor.monthly) patch.monthlyPriceMinor = pMonthly.minor;
    if (pQuarterly.minor !== rawMinor.quarterly) patch.quarterlyPriceMinor = pQuarterly.minor;
    if (pTermly.minor !== rawMinor.termly) patch.termlyPriceMinor = pTermly.minor;
    if (pAnnual.minor !== rawMinor.annual) patch.annualPriceMinor = pAnnual.minor;
    if (pTrial.value !== plan.trialDays) patch.trialDays = pTrial.value;
    if (pGrace.value !== plan.graceDays) patch.graceDays = pGrace.value;
    if (prorationPolicy !== plan.prorationPolicy) patch.prorationPolicy = prorationPolicy;
    if (pUsers.value !== plan.limits.maxUsers.value) patch.maxUsers = pUsers.value;
    if (pStudents.value !== plan.limits.maxStudents.value) patch.maxStudents = pStudents.value;
    if (pCampuses.value !== plan.limits.maxCampuses.value) patch.maxCampuses = pCampuses.value;
    if (pStorage.value !== plan.limits.maxStorageGb.value) patch.maxStorageGb = pStorage.value;
    if (isPublic !== plan.isPublic) patch.isPublic = isPublic;
    if (pSort.value !== plan.sortOrder) patch.sortOrder = pSort.value;

    if (Object.keys(patch).length === 0) {
      setValidationError("No changes detected to save.");
      return;
    }

    if (!confirmed) {
      setValidationError("Please check the confirmation box before saving this plan version.");
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await platformCatalogApi.updatePlan(plan.id, patch);
      onSaved();
      onClose();
    } catch (err) {
      setError(sanitizeCatalogError(err, "Unable to update subscription plan."));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={submitting ? () => undefined : onClose}
      size="xl"
      title={
        <span className="flex items-center gap-2">
          <Edit3 className="w-4 h-4 text-primary" aria-hidden="true" />
          Edit Plan: {plan.name}
        </span>
      }
      description={`PATCH /api/platform/v1/plans/${plan.id} • Creates version v${plan.currentVersion + 1} atomically and bumps subscriber authz epochs.`}
      footer={
        <>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-border text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="plan-edit-form"
            disabled={submitting || loadingPrices || !confirmed}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            {submitting ? "Saving Version…" : `Save Plan v${plan.currentVersion + 1}`}
          </button>
        </>
      }
    >
      <form id="plan-edit-form" onSubmit={handleSubmit} className="space-y-4 text-xs">
        {isCanonical && (
          <AlertBanner variant="warning" title="Canonical Platform Plan (No Backend is_system Lock)">
            <p>
              <code className="font-mono font-semibold">{plan.id}</code> is a canonical plan ID referenced by onboarding and reconciliation rules. Edits take effect immediately for subscribed tenants upon version bump. Note that changing currency is rejected (<code className="font-mono">409</code>) while any subscription, invoice, or add-on references this plan.
            </p>
          </AlertBanner>
        )}

        {isStatusTerminal && (
          <AlertBanner variant="info" title="Archived Plan — Status Is Terminal">
            <p>
              Backend <code className="font-mono">ALLOWED_PLAN_TRANSITIONS</code> prohibits transitioning an <code className="font-mono">ARCHIVED</code> plan back to another status.
            </p>
          </AlertBanner>
        )}

        {isArchiving && (
          <AlertBanner variant="warning" title="Confirm Irreversible Archive Status">
            <p>
              Transitioning to <code className="font-mono">ARCHIVED</code> is terminal on the backend. Archived plans also reject feature-association edits (<code className="font-mono">409</code>).
            </p>
          </AlertBanner>
        )}

        {validationError && (
          <AlertBanner variant="error" title="Validation Error">
            {validationError}
          </AlertBanner>
        )}

        <CatalogErrorBanner error={error} onDismiss={() => setError(null)} />

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Plan Name *</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              minLength={2}
              maxLength={120}
              required
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Tier Label *</span>
            <input
              type="text"
              value={tier}
              onChange={(e) => setTier(e.target.value)}
              minLength={2}
              maxLength={64}
              required
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Status</span>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as PlatformPlanStatus)}
              disabled={isStatusTerminal}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground disabled:opacity-60"
            >
              {allowedStatuses.map((s) => (
                <option key={s} value={s}>
                  {formatEnumTitle(s)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="space-y-1 block">
          <span className="font-semibold text-foreground block">Description</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={1000}
            rows={2}
            className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
          />
        </label>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Currency *</span>
            <input
              type="text"
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              maxLength={3}
              required
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono uppercase"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Monthly ({currency})</span>
            <input
              type="text"
              inputMode="decimal"
              value={monthly}
              onChange={(e) => setMonthly(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Quarterly ({currency})</span>
            <input
              type="text"
              inputMode="decimal"
              value={quarterly}
              onChange={(e) => setQuarterly(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Termly ({currency})</span>
            <input
              type="text"
              inputMode="decimal"
              value={termly}
              onChange={(e) => setTermly(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Annual ({currency})</span>
            <input
              type="text"
              inputMode="decimal"
              value={annual}
              onChange={(e) => setAnnual(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Max Users (blank = ∞)</span>
            <input
              type="text"
              inputMode="numeric"
              value={maxUsers}
              onChange={(e) => setMaxUsers(e.target.value)}
              placeholder="Unlimited"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Max Students (blank = ∞)</span>
            <input
              type="text"
              inputMode="numeric"
              value={maxStudents}
              onChange={(e) => setMaxStudents(e.target.value)}
              placeholder="Unlimited"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Max Campuses (blank = ∞)</span>
            <input
              type="text"
              inputMode="numeric"
              value={maxCampuses}
              onChange={(e) => setMaxCampuses(e.target.value)}
              placeholder="Unlimited"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Max Storage GB (blank = ∞)</span>
            <input
              type="text"
              inputMode="numeric"
              value={maxStorageGb}
              onChange={(e) => setMaxStorageGb(e.target.value)}
              placeholder="Unlimited"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Trial Days (0–365)</span>
            <input
              type="number"
              min={0}
              max={365}
              value={trialDays}
              onChange={(e) => setTrialDays(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Grace Days (0–90)</span>
            <input
              type="number"
              min={0}
              max={90}
              value={graceDays}
              onChange={(e) => setGraceDays(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Proration Policy</span>
            <select
              value={prorationPolicy}
              onChange={(e) => setProrationPolicy(e.target.value as PlatformProrationPolicy)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground"
            >
              {PLATFORM_PRORATION_POLICIES.map((p) => (
                <option key={p} value={p}>
                  {formatEnumTitle(p)}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-foreground block">Sort Order</span>
            <input
              type="number"
              min={0}
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground font-mono"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-6 pt-1">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
              className="rounded border-border"
            />
            <span className="font-medium text-foreground">
              Public catalogue plan (visible to standard selection)
            </span>
          </label>
        </div>

        <label className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-500/30 bg-amber-500/5 cursor-pointer">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-0.5 rounded border-border"
          />
          <span className="text-[11px] text-foreground leading-relaxed">
            I confirm saving these changes as version <code className="font-mono font-bold">v{plan.currentVersion + 1}</code> for <code className="font-mono font-semibold">{plan.id}</code>. Subscriber entitlement caches will be invalidated by the backend.
          </span>
        </label>
      </form>
    </Modal>
  );
}

// ─── 2. Plan Features Mapping Modal (`PUT /api/platform/v1/plans/:planId/features`) ─

interface PlanFeaturesModalProps {
  isOpen: boolean;
  onClose: () => void;
  detail: PlanDetailViewModel;
  onSaved: () => void;
}

interface EditablePlanFeatureRow {
  featureId: string;
  key: string;
  name: string;
  moduleId: string | null;
  status: string;
  alreadyIncluded: boolean;
  isIncluded: boolean;
  usageLimit: string;
}

export function PlanFeaturesModal({
  isOpen,
  onClose,
  detail,
  onSaved,
}: PlanFeaturesModalProps) {
  const plan = detail.plan;
  const isArchived = plan.backendStatus.toUpperCase() === "ARCHIVED";

  const [rows, setRows] = useState<EditablePlanFeatureRow[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<SanitizedCatalogError | null>(null);
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setLoading(true);
      setError(null);
      setConfirmed(false);
      setSearch("");
    });

    const includedIds = new Set(
      detail.features
        .filter((f) => f.association === "included" || f.association === "included_inactive")
        .map((f) => f.id)
    );

    platformCatalogApi
      .listFeatures()
      .then((res) => {
        if (cancelled) return;
        const catalog: CatalogFeatureDto[] = res.data.items;
        const mapped = catalog.map((feat) => ({
          featureId: feat.id,
          key: feat.key,
          name: feat.name,
          moduleId: feat.moduleId,
          status: feat.status,
          alreadyIncluded: includedIds.has(feat.id),
          isIncluded: includedIds.has(feat.id),
          usageLimit: "",
        }));
        setRows(mapped.sort((a, b) => a.key.localeCompare(b.key)));
      })
      .catch((err) => {
        if (cancelled) return;
        setError(sanitizeCatalogError(err, "Unable to load feature catalogue."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, detail.features]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.key.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.featureId.toLowerCase().includes(q) ||
        (r.moduleId ?? "").toLowerCase().includes(q)
    );
  }, [rows, search]);

  const includedCount = useMemo(
    () => rows.filter((r) => r.isIncluded).length,
    [rows]
  );

  const handleToggle = (featureId: string) => {
    setRows((prev) =>
      prev.map((r) =>
        r.featureId === featureId ? { ...r, isIncluded: !r.isIncluded } : r
      )
    );
  };

  const handleLimitChange = (featureId: string, val: string) => {
    setRows((prev) =>
      prev.map((r) => (r.featureId === featureId ? { ...r, usageLimit: val } : r))
    );
  };

  const handleSave = async () => {
    if (submitLockRef.current || isArchived || !confirmed) return;
    setError(null);

    const payloadFeatures: Array<{
      featureId: string;
      isIncluded: boolean;
      usageLimit?: number | null;
    }> = [];

    for (const row of rows) {
      if (!row.isIncluded) continue;
      let parsedLimit: number | null = null;
      if (row.usageLimit.trim()) {
        if (!/^\d+$/.test(row.usageLimit.trim())) {
          setError({
            title: "Invalid Usage Limit",
            message: `Usage limit for "${row.key}" must be a non-negative integer.`,
            statusCode: 0,
            code: "VALIDATION_ERROR",
            reasonCode: null,
            isCsrfError: false,
            isAuthExpired: false,
            isPermissionDenied: false,
            isConflict: false,
            isNotFound: false,
            isValidationError: true,
            isRateLimited: false,
            isUncertainOutcome: false,
            retryAfterSeconds: null,
          });
          return;
        }
        parsedLimit = Number(row.usageLimit.trim());
      }
      payloadFeatures.push({
        featureId: row.featureId,
        isIncluded: true,
        usageLimit: parsedLimit,
      });
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await platformCatalogApi.setPlanFeatures(plan.id, {
        features: payloadFeatures,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(sanitizeCatalogError(err, "Unable to update plan feature associations."));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={submitting ? () => undefined : onClose}
      size="xl"
      title={
        <span className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-primary" aria-hidden="true" />
          Manage Feature Associations: {plan.name}
        </span>
      }
      description={`PUT /api/platform/v1/plans/${plan.id}/features • Replaces included feature mappings atomically and creates version v${plan.currentVersion + 1}.`}
      footer={
        <>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-border text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting || loading || isArchived || !confirmed}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            {submitting ? "Updating…" : `Save ${includedCount} Feature(s)`}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {isArchived && (
          <AlertBanner variant="error" title="Archived Plan Is Locked">
            Feature associations cannot be modified for an archived plan (backend returns HTTP 409).
          </AlertBanner>
        )}

        <AlertBanner variant="info" title="Backend Feature Eligibility Rules">
          Only <code className="font-mono">ACTIVE</code> catalog features may be newly added to a plan. Existing inactive/deprecated mappings may be kept or removed.
        </AlertBanner>

        <CatalogErrorBanner error={error} onDismiss={() => setError(null)} />

        <div className="flex items-center justify-between gap-2">
          <div className="relative flex-1">
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter catalog features..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-border bg-background text-xs"
            />
          </div>
          <Badge variant="info" size="sm">
            {includedCount} Included
          </Badge>
        </div>

        {loading ? (
          <p className="py-6 text-center text-muted-foreground">Loading live feature catalogue…</p>
        ) : (
          <div className="max-h-72 overflow-y-auto border border-border rounded-lg divide-y divide-border/60">
            {filteredRows.map((row) => {
              const cannotAddNew = !row.alreadyIncluded && row.status !== "ACTIVE";
              return (
                <div
                  key={row.featureId}
                  className="px-3 py-2.5 flex items-center justify-between gap-3 bg-card"
                >
                  <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={row.isIncluded}
                      disabled={isArchived || (cannotAddNew && !row.isIncluded)}
                      onChange={() => handleToggle(row.featureId)}
                      className="mt-0.5 rounded border-border"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-foreground">{row.name}</span>
                        <Badge
                          variant={row.status === "ACTIVE" ? "success" : "warning"}
                          size="sm"
                        >
                          {row.status}
                        </Badge>
                        {cannotAddNew && (
                          <span className="text-[10px] text-amber-700 dark:text-amber-300">
                            Cannot newly add non-ACTIVE
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[10px] text-muted-foreground block truncate">
                        {row.featureId} • {row.key}
                        {row.moduleId ? ` • module: ${row.moduleId}` : ""}
                      </span>
                    </div>
                  </label>

                  {row.isIncluded && (
                    <input
                      type="number"
                      min={0}
                      value={row.usageLimit}
                      onChange={(e) => handleLimitChange(row.featureId, e.target.value)}
                      placeholder="Limit (opt.)"
                      aria-label={`Usage limit for ${row.key}`}
                      className="w-28 px-2 py-1 rounded border border-border bg-background font-mono text-[11px]"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        <label className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-500/30 bg-amber-500/5 cursor-pointer">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            disabled={isArchived}
            className="mt-0.5 rounded border-border"
          />
          <span className="text-[11px] text-foreground">
            I confirm replacing the feature mappings for <code className="font-mono">{plan.id}</code> ({includedCount} included). Existing tenant caches on this plan will be invalidated.
          </span>
        </label>
      </div>
    </Modal>
  );
}

// ─── 3. Add-Ons Catalogue Management Modal (`GET/POST/PATCH /addons`) ────────

interface AddonsManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  planIds: readonly string[];
  onChanged: () => void;
}

export function AddonsManagementModal({
  isOpen,
  onClose,
  planIds,
  onChanged,
}: AddonsManagementModalProps) {
  const [addons, setAddons] = useState<CatalogAddonDto[]>([]);
  const [modules, setModules] = useState<CatalogModuleDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<SanitizedCatalogError | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [pricingModel, setPricingModel] = useState<PlatformAddonPricingModel>("FLAT");
  const [currency, setCurrency] = useState("NGN");
  const [unitPriceMajor, setUnitPriceMajor] = useState("0");
  const [billingCycle, setBillingCycle] = useState<PlatformBillingCycle>("MONTHLY");
  const [linkedModulesCsv, setLinkedModulesCsv] = useState("");
  const [linkedFeaturesCsv, setLinkedFeaturesCsv] = useState("");
  const [eligiblePlans, setEligiblePlans] = useState<string[]>([]);
  const [isActive, setIsActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);

  const loadAddons = async () => {
    setLoading(true);
    setError(null);
    try {
      const [addonsRes, modulesRes] = await Promise.allSettled([
        platformCatalogApi.listAddons(),
        platformCatalogApi.listModules(),
      ]);
      if (addonsRes.status === "fulfilled") {
        setAddons(addonsRes.value.data.items);
      } else {
        setError(sanitizeCatalogError(addonsRes.reason, "Unable to load add-ons catalog."));
      }
      if (modulesRes.status === "fulfilled") {
        setModules(modulesRes.value.data.items);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setShowForm(false);
      setEditingId(null);
      setSuccessMsg(null);
      void loadAddons();
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const startCreate = () => {
    setEditingId(null);
    setCode("");
    setName("");
    setDescription("");
    setPricingModel("FLAT");
    setCurrency("NGN");
    setUnitPriceMajor("0");
    setBillingCycle("MONTHLY");
    setLinkedModulesCsv("");
    setLinkedFeaturesCsv("");
    setEligiblePlans([]);
    setIsActive(true);
    setError(null);
    setSuccessMsg(null);
    setShowForm(true);
  };

  const startEdit = (addon: CatalogAddonDto) => {
    setEditingId(addon.id);
    setCode(addon.code);
    setName(addon.name);
    setDescription(addon.description ?? "");
    setPricingModel(addon.pricingModel);
    setCurrency(addon.currency);
    setUnitPriceMajor(formatMinorToMajorInput(addon.unitPriceMinor, addon.currency));
    setBillingCycle(addon.billingCycle);
    setLinkedModulesCsv(addon.linkedModuleIds.join(", "));
    setLinkedFeaturesCsv(addon.linkedFeatureKeys.join(", "));
    setEligiblePlans([...addon.eligiblePlanIds]);
    setIsActive(addon.isActive);
    setError(null);
    setSuccessMsg(null);
    setShowForm(true);
  };

  const toggleEligiblePlan = (planId: string) => {
    setEligiblePlans((prev) =>
      prev.includes(planId) ? prev.filter((id) => id !== planId) : [...prev, planId]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);
    setSuccessMsg(null);

    const upperCurrency = currency.trim().toUpperCase();
    const parsedPrice = parseMajorToMinorUnits(unitPriceMajor, upperCurrency);
    if (!parsedPrice.ok) {
      setError({
        title: "Invalid Unit Price",
        message: parsedPrice.error,
        statusCode: 0,
        code: "VALIDATION_ERROR",
        reasonCode: null,
        isCsrfError: false,
        isAuthExpired: false,
        isPermissionDenied: false,
        isConflict: false,
        isNotFound: false,
        isValidationError: true,
        isRateLimited: false,
        isUncertainOutcome: false,
        retryAfterSeconds: null,
      });
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const common = {
        name: name.trim(),
        description: description.trim() || undefined,
        pricingModel,
        currency: upperCurrency,
        unitPriceMinor: parsedPrice.minor,
        billingCycle,
        linkedModuleIds: parseCommaList(linkedModulesCsv),
        linkedFeatureKeys: parseCommaList(linkedFeaturesCsv),
        eligiblePlanIds: eligiblePlans,
        isActive,
      };
      if (editingId) {
        await platformCatalogApi.updateAddon(editingId, common);
        setSuccessMsg(`Updated add-on "${code}".`);
      } else {
        await platformCatalogApi.createAddon({
          code: code.trim().toUpperCase(),
          ...common,
        });
        setSuccessMsg(`Created add-on "${code.trim().toUpperCase()}".`);
      }
      setShowForm(false);
      setEditingId(null);
      await loadAddons();
      onChanged();
    } catch (err) {
      setError(sanitizeCatalogError(err, "Unable to save add-on."));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={submitting ? () => undefined : onClose}
      size="xl"
      title={
        <span className="flex items-center gap-2">
          <Package className="w-4 h-4 text-primary" aria-hidden="true" />
          Platform Add-Ons Catalogue ({addons.length})
        </span>
      }
      description="Manage optional commercial add-ons (`GET/POST/PATCH /api/platform/v1/addons`). Currency must match eligible plans."
      footer={
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="px-3.5 py-2 rounded-lg border border-border text-xs font-semibold text-foreground hover:bg-muted"
        >
          Close
        </button>
      }
    >
      <div className="space-y-4 text-xs">
        <CatalogErrorBanner error={error} onDismiss={() => setError(null)} />
        {successMsg && (
          <AlertBanner variant="info" title="Add-On Saved">
            <span className="inline-flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              {successMsg}
            </span>
          </AlertBanner>
        )}

        {!showForm ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">
                {loading ? "Loading add-ons…" : `${addons.length} persisted add-on(s) • ${modules.length} modules known`}
              </span>
              <button
                type="button"
                onClick={startCreate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                New Add-On
              </button>
            </div>

            {addons.length === 0 && !loading ? (
              <p className="py-6 text-center text-muted-foreground border border-dashed border-border rounded-lg">
                No platform add-ons exist yet in the database.
              </p>
            ) : (
              <div className="max-h-72 overflow-y-auto border border-border rounded-lg divide-y divide-border/60">
                {addons.map((addon) => (
                  <div
                    key={addon.id}
                    className="p-3 flex items-start justify-between gap-3 bg-card"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-foreground">{addon.name}</span>
                        <Badge variant={addon.isActive ? "success" : "neutral"} size="sm">
                          {addon.isActive ? "Active" : "Inactive"}
                        </Badge>
                        <Badge variant="neutral" size="sm">
                          {addon.currency} {formatMinorToMajorInput(addon.unitPriceMinor, addon.currency)} / {formatEnumTitle(addon.billingCycle)}
                        </Badge>
                      </div>
                      <p className="font-mono text-[10px] text-muted-foreground">
                        {addon.code} • {formatEnumTitle(addon.pricingModel)} • Eligible plans:{" "}
                        {addon.eligiblePlanIds.length > 0 ? addon.eligiblePlanIds.join(", ") : "All matching currency"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => startEdit(addon)}
                      className="px-2.5 py-1 rounded border border-border text-[11px] font-semibold hover:bg-muted cursor-pointer"
                    >
                      Edit
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <form onSubmit={handleSave} className="space-y-3 border border-border rounded-xl p-4 bg-muted/15">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-foreground">
                {editingId ? `Edit Add-On: ${code}` : "Create New Add-On"}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="text-[11px] text-muted-foreground hover:text-foreground"
              >
                Back to List
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-semibold block">Code *</span>
                <input
                  type="text"
                  value={code}
                  disabled={Boolean(editingId)}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="ADDON_SMS_PACK"
                  required
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background font-mono uppercase disabled:opacity-60"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold block">Name *</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background"
                />
              </label>
            </div>

            <label className="space-y-1 block">
              <span className="font-semibold block">Description</span>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                className="w-full px-3 py-1.5 rounded-lg border border-border bg-background"
              />
            </label>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <label className="space-y-1">
                <span className="font-semibold block">Pricing Model</span>
                <select
                  value={pricingModel}
                  onChange={(e) => setPricingModel(e.target.value as PlatformAddonPricingModel)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
                >
                  {PLATFORM_ADDON_PRICING_MODELS.map((m) => (
                    <option key={m} value={m}>
                      {formatEnumTitle(m)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold block">Currency *</span>
                <input
                  type="text"
                  maxLength={3}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  required
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono uppercase"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold block">Unit Price ({currency})</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={unitPriceMajor}
                  onChange={(e) => setUnitPriceMajor(e.target.value)}
                  required
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold block">Cycle</span>
                <select
                  value={billingCycle}
                  onChange={(e) => setBillingCycle(e.target.value as PlatformBillingCycle)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
                >
                  {PLATFORM_BILLING_CYCLES.map((c) => (
                    <option key={c} value={c}>
                      {formatEnumTitle(c)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-semibold block">Linked Module IDs (comma-separated)</span>
                <input
                  type="text"
                  value={linkedModulesCsv}
                  onChange={(e) => setLinkedModulesCsv(e.target.value)}
                  placeholder="mod_notifications, sub_notifications_integrations"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold block">Linked Feature Keys (comma-separated)</span>
                <input
                  type="text"
                  value={linkedFeaturesCsv}
                  onChange={(e) => setLinkedFeaturesCsv(e.target.value)}
                  placeholder="whatsappAlerts"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
                />
              </label>
            </div>

            {planIds.length > 0 && (
              <div className="space-y-1">
                <span className="font-semibold block">Eligible Plan IDs (empty = all matching currency)</span>
                <div className="flex flex-wrap gap-2">
                  {planIds.map((pid) => (
                    <label
                      key={pid}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-border bg-card font-mono text-[10px] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={eligiblePlans.includes(pid)}
                        onChange={() => toggleEligiblePlan(pid)}
                      />
                      {pid}
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                <span>Active in catalogue</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  disabled={submitting}
                  className="px-3 py-1.5 rounded-lg border border-border text-xs font-semibold hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                >
                  <AlertTriangle className="w-3.5 h-3.5 hidden" aria-hidden="true" />
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  {submitting ? "Saving…" : editingId ? "Update Add-On" : "Create Add-On"}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
