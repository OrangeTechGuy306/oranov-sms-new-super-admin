"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Layers, Lock, Plus, Search, ShieldCheck } from "lucide-react";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { PageHeader } from "@/components/layout/PageHeader";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { billingApi } from "@/lib/api/billingApi";
import {
  platformCatalogApi,
  type CatalogFeatureDto,
  type CatalogModuleDto,
  type CreatePlanRequest,
} from "@/lib/api/platformCatalogApi";
import {
  formatEnumTitle,
  isCanonicalPlanId,
  isDeprecatedPlanAliasId,
  parseMajorToMinorUnits,
  PLATFORM_PLAN_STATUSES,
  PLATFORM_PRORATION_POLICIES,
  sanitizeCatalogError,
  validatePlanIdInput,
  type PlatformPlanStatus,
  type PlatformProrationPolicy,
  type SanitizedCatalogError,
} from "@/lib/catalog/catalogManagement";
import { CatalogErrorBanner } from "./CatalogErrorBanner";

export function PlanCreateLiveView() {
  const router = useRouter();
  const { authState, can } = usePlatformAuth();
  const canManagePlans = authState === "AUTHENTICATED" && can("billing.subscriptions.manage");
  const canReadCatalog = authState === "AUTHENTICATED" && can("modules.registry.read");

  const [existingPlanIds, setExistingPlanIds] = useState<string[]>([]);
  const [modules, setModules] = useState<CatalogModuleDto[]>([]);
  const [features, setFeatures] = useState<CatalogFeatureDto[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);

  const [planId, setPlanId] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [tier, setTier] = useState("custom");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<PlatformPlanStatus>("DRAFT");
  const [currency, setCurrency] = useState("NGN");
  const [monthly, setMonthly] = useState("0");
  const [quarterly, setQuarterly] = useState("0");
  const [termly, setTermly] = useState("0");
  const [annual, setAnnual] = useState("0");
  const [trialDays, setTrialDays] = useState("14");
  const [graceDays, setGraceDays] = useState("7");
  const [prorationPolicy, setProrationPolicy] =
    useState<PlatformProrationPolicy>("IMMEDIATE_PRORATED");
  const [maxUsers, setMaxUsers] = useState("");
  const [maxStudents, setMaxStudents] = useState("");
  const [maxCampuses, setMaxCampuses] = useState("");
  const [maxStorageGb, setMaxStorageGb] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [sortOrder, setSortOrder] = useState("100");

  const [selectedModules, setSelectedModules] = useState<string[]>([]);
  const [selectedFeatures, setSelectedFeatures] = useState<string[]>([]);
  const [moduleSearch, setModuleSearch] = useState("");

  const [pendingPayload, setPendingPayload] = useState<CreatePlanRequest | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<SanitizedCatalogError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (!canManagePlans) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setLoadingCatalog(true);
    });

    Promise.allSettled([
      billingApi.listPlans(),
      canReadCatalog ? platformCatalogApi.listModules() : Promise.resolve(null),
      canReadCatalog ? platformCatalogApi.listFeatures() : Promise.resolve(null),
    ])
      .then(([plansRes, modsRes, featsRes]) => {
        if (cancelled) return;
        if (plansRes.status === "fulfilled") {
          setExistingPlanIds(plansRes.value.data.map((p) => p.id));
        }
        if (modsRes.status === "fulfilled" && modsRes.value) {
          setModules(modsRes.value.data.items);
        }
        if (featsRes.status === "fulfilled" && featsRes.value) {
          setFeatures(featsRes.value.data.items);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCatalog(false);
      });

    return () => {
      cancelled = true;
    };
  }, [canManagePlans, canReadCatalog]);

  const filteredModules = useMemo(() => {
    const q = moduleSearch.trim().toLowerCase();
    const list = modules.filter((m) => m.isActive);
    if (!q) return list.slice(0, 60);
    return list
      .filter(
        (m) =>
          m.id.toLowerCase().includes(q) ||
          m.name.toLowerCase().includes(q) ||
          m.category.toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [modules, moduleSearch]);

  const idError = planId.trim() ? validatePlanIdInput(planId) : null;
  const aliasCollision = isDeprecatedPlanAliasId(planId);
  const canonicalCollision = isCanonicalPlanId(planId);
  const duplicateCollision = existingPlanIds.includes(planId.trim());

  const toggleModule = (modId: string) => {
    setSelectedModules((prev) =>
      prev.includes(modId) ? prev.filter((id) => id !== modId) : [...prev, modId]
    );
  };

  const toggleFeature = (featId: string) => {
    setSelectedFeatures((prev) =>
      prev.includes(featId) ? prev.filter((id) => id !== featId) : [...prev, featId]
    );
  };

  const handlePrepareSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    setSubmitError(null);

    const pid = planId.trim();
    const pidErr = validatePlanIdInput(pid);
    if (pidErr) return setValidationError(pidErr);
    if (duplicateCollision) {
      return setValidationError(`Plan ID "${pid}" already exists on the backend.`);
    }
    if (aliasCollision) {
      return setValidationError(
        `Plan ID "${pid}" is a reserved deprecated alias (plan_growth → plan_standard, plan_custom_pilot → plan_custom). Choose a unique canonical ID.`
      );
    }

    const upperCurrency = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(upperCurrency)) {
      return setValidationError("Currency must be a 3-letter ISO-4217 code.");
    }

    const pMonthly = parseMajorToMinorUnits(monthly, upperCurrency);
    if (!pMonthly.ok) return setValidationError(`Monthly price: ${pMonthly.error}`);
    const pQuarterly = parseMajorToMinorUnits(quarterly, upperCurrency);
    if (!pQuarterly.ok) return setValidationError(`Quarterly price: ${pQuarterly.error}`);
    const pTermly = parseMajorToMinorUnits(termly, upperCurrency);
    if (!pTermly.ok) return setValidationError(`Termly price: ${pTermly.error}`);
    const pAnnual = parseMajorToMinorUnits(annual, upperCurrency);
    if (!pAnnual.ok) return setValidationError(`Annual price: ${pAnnual.error}`);

    const parseOptPosInt = (raw: string, label: string): { ok: true; value: number | null } | { ok: false; err: string } => {
      const t = raw.trim();
      if (!t) return { ok: true, value: null };
      if (!/^\d+$/.test(t) || Number(t) < 1) {
        return { ok: false, err: `${label} must be a positive integer or blank for unlimited.` };
      }
      return { ok: true, value: Number(t) };
    };

    const u = parseOptPosInt(maxUsers, "Max users");
    if (!u.ok) return setValidationError(u.err);
    const s = parseOptPosInt(maxStudents, "Max students");
    if (!s.ok) return setValidationError(s.err);
    const c = parseOptPosInt(maxCampuses, "Max campuses");
    if (!c.ok) return setValidationError(c.err);
    const g = parseOptPosInt(maxStorageGb, "Max storage GB");
    if (!g.ok) return setValidationError(g.err);

    const payload: CreatePlanRequest = {
      id: pid,
      code: code.trim().toUpperCase(),
      name: name.trim(),
      tier: tier.trim(),
      ...(description.trim() ? { description: description.trim() } : {}),
      status,
      currency: upperCurrency,
      monthlyPriceMinor: pMonthly.minor,
      quarterlyPriceMinor: pQuarterly.minor,
      termlyPriceMinor: pTermly.minor,
      annualPriceMinor: pAnnual.minor,
      trialDays: Number(trialDays) || 0,
      graceDays: Number(graceDays) || 0,
      prorationPolicy,
      maxUsers: u.value,
      maxStudents: s.value,
      maxCampuses: c.value,
      maxStorageGb: g.value,
      includedModuleIds: selectedModules,
      includedFeatureIds: selectedFeatures,
      optionalAddOnModuleIds: [],
      isPublic,
      sortOrder: Math.max(0, Number(sortOrder) || 0),
    };

    setPendingPayload(payload);
  };

  const handleConfirmCreate = async () => {
    if (!pendingPayload || submitLockRef.current) return;
    setSubmitError(null);
    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformCatalogApi.createPlan(pendingPayload);
      const createdId = res.data.id;
      setPendingPayload(null);
      router.push(`/subscriptions/plans/${encodeURIComponent(createdId)}`);
    } catch (err) {
      setSubmitError(sanitizeCatalogError(err, "Unable to create subscription plan."));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  if (!canManagePlans) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Create Subscription Plan"
          description="Permission required to define new commercial plans."
          backUrl="/subscriptions/plans"
        />
        <SubscriptionNavTabs />
        <div role="alert" className="p-6 rounded-xl border border-border bg-card flex items-start gap-3">
          <Lock className="w-5 h-5 text-muted-foreground shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1 text-xs">
            <h2 className="text-sm font-bold text-foreground">Access Denied</h2>
            <p className="text-muted-foreground">
              Creating plans requires <code className="font-mono">billing.subscriptions.manage</code>. Backend authorization is enforced server-side.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Define New Subscription Plan"
        description="Creates a persisted commercial plan via POST /api/platform/v1/plans with atomic version v1 and verified feature associations."
        backUrl="/subscriptions/plans"
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
      />

      <SubscriptionNavTabs />

      <AlertBanner variant="info" title="Canonical Plan ID Preservation">
        Canonical identifiers (<code className="font-mono">plan_starter</code>, <code className="font-mono">plan_standard</code>, <code className="font-mono">plan_pro</code>, <code className="font-mono">plan_enterprise</code>, <code className="font-mono">plan_uk_growth</code>, <code className="font-mono">plan_custom</code>) and deprecated aliases (<code className="font-mono">plan_growth</code>, <code className="font-mono">plan_custom_pilot</code>) must never be duplicated or overwritten.
      </AlertBanner>

      {validationError && (
        <AlertBanner variant="error" title="Validation Error">
          {validationError}
        </AlertBanner>
      )}

      <form onSubmit={handlePrepareSubmit} className="space-y-6 text-xs">
        <section className="bg-card border border-border rounded-xl p-6 space-y-4">
          <h2 className="font-bold text-sm text-foreground flex items-center gap-2">
            <Layers className="w-4 h-4 text-primary" aria-hidden="true" />
            Plan Identity &amp; Status
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <label className="space-y-1">
              <span className="font-semibold block">Plan ID * (snake_case)</span>
              <input
                type="text"
                value={planId}
                onChange={(e) => setPlanId(e.target.value.toLowerCase())}
                placeholder="plan_regional_ng_2027"
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
              {idError && <span className="text-[10px] text-rose-600">{idError}</span>}
              {aliasCollision && (
                <span className="text-[10px] text-rose-600 inline-flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                  Reserved deprecated alias — choose another ID.
                </span>
              )}
              {(canonicalCollision || duplicateCollision) && (
                <span className="text-[10px] text-rose-600 inline-flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                  Already exists in backend catalogue.
                </span>
              )}
            </label>

            <label className="space-y-1">
              <span className="font-semibold block">Plan Code *</span>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="REGIONAL_NG_2027"
                minLength={2}
                maxLength={64}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono uppercase"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold block">Plan Name *</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Regional Nigeria Commercial Tier"
                minLength={2}
                maxLength={120}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold block">Tier Label *</span>
              <input
                type="text"
                value={tier}
                onChange={(e) => setTier(e.target.value)}
                minLength={2}
                maxLength={64}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <label className="space-y-1">
              <span className="font-semibold block">Initial Status</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as PlatformPlanStatus)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background"
              >
                {PLATFORM_PLAN_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {formatEnumTitle(s)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Proration Policy</span>
              <select
                value={prorationPolicy}
                onChange={(e) => setProrationPolicy(e.target.value as PlatformProrationPolicy)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background"
              >
                {PLATFORM_PRORATION_POLICIES.map((p) => (
                  <option key={p} value={p}>
                    {formatEnumTitle(p)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Sort Order</span>
              <input
                type="number"
                min={0}
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="inline-flex items-center gap-2 pt-6 cursor-pointer">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
              />
              <span className="font-semibold">Public Catalogue Plan</span>
            </label>
          </div>

          <label className="space-y-1 block">
            <span className="font-semibold block">Description</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={1000}
              rows={2}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background"
            />
          </label>
        </section>

        <section className="bg-card border border-border rounded-xl p-6 space-y-4">
          <h2 className="font-bold text-sm text-foreground">
            Commercial Pricing (Single ISO-4217 Currency) &amp; Quotas
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <label className="space-y-1">
              <span className="font-semibold block">Currency *</span>
              <input
                type="text"
                maxLength={3}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono uppercase"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Monthly ({currency})</span>
              <input
                type="text"
                inputMode="decimal"
                value={monthly}
                onChange={(e) => setMonthly(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Quarterly ({currency})</span>
              <input
                type="text"
                inputMode="decimal"
                value={quarterly}
                onChange={(e) => setQuarterly(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Termly ({currency})</span>
              <input
                type="text"
                inputMode="decimal"
                value={termly}
                onChange={(e) => setTermly(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Annual ({currency})</span>
              <input
                type="text"
                inputMode="decimal"
                value={annual}
                onChange={(e) => setAnnual(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <label className="space-y-1">
              <span className="font-semibold block">Trial Days</span>
              <input
                type="number"
                min={0}
                max={365}
                value={trialDays}
                onChange={(e) => setTrialDays(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Grace Days</span>
              <input
                type="number"
                min={0}
                max={90}
                value={graceDays}
                onChange={(e) => setGraceDays(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Max Users</span>
              <input
                type="text"
                value={maxUsers}
                onChange={(e) => setMaxUsers(e.target.value)}
                placeholder="Unlimited"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Max Students</span>
              <input
                type="text"
                value={maxStudents}
                onChange={(e) => setMaxStudents(e.target.value)}
                placeholder="Unlimited"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Max Campuses</span>
              <input
                type="text"
                value={maxCampuses}
                onChange={(e) => setMaxCampuses(e.target.value)}
                placeholder="Unlimited"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Max Storage GB</span>
              <input
                type="text"
                value={maxStorageGb}
                onChange={(e) => setMaxStorageGb(e.target.value)}
                placeholder="Unlimited"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
          </div>
        </section>

        <section className="bg-card border border-border rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold text-sm text-foreground">
              Included Features ({selectedFeatures.length}) &amp; Modules ({selectedModules.length})
            </h2>
            {loadingCatalog && (
              <span className="text-[11px] text-muted-foreground">Loading live catalog…</span>
            )}
          </div>

          {!canReadCatalog ? (
            <AlertBanner variant="warning" title="Catalog Read Permission Missing">
              Your role does not hold <code className="font-mono">modules.registry.read</code>. You can still create the plan shell and map features/modules later via an authorized operator.
            </AlertBanner>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="space-y-2">
                <h3 className="font-semibold text-foreground">
                  Features (only ACTIVE features can be attached on create)
                </h3>
                <div className="max-h-64 overflow-y-auto border border-border rounded-lg divide-y divide-border/60">
                  {features.map((feat) => {
                    const eligible = feat.status === "ACTIVE";
                    return (
                      <label
                        key={feat.id}
                        className={`px-3 py-2 flex items-start gap-2 ${eligible ? "cursor-pointer" : "opacity-60"}`}
                      >
                        <input
                          type="checkbox"
                          checked={selectedFeatures.includes(feat.id)}
                          disabled={!eligible}
                          onChange={() => toggleFeature(feat.id)}
                          className="mt-0.5"
                        />
                        <div className="min-w-0">
                          <span className="font-semibold block">{feat.name}</span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {feat.id} • {feat.key} • {feat.status}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-foreground">
                    Modules (showing first 60 matching active)
                  </h3>
                  <div className="relative w-52">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <input
                      type="search"
                      value={moduleSearch}
                      onChange={(e) => setModuleSearch(e.target.value)}
                      placeholder="Search modules..."
                      className="w-full pl-8 pr-2.5 py-1 rounded border border-border bg-background text-[11px]"
                    />
                  </div>
                </div>
                <div className="max-h-64 overflow-y-auto border border-border rounded-lg divide-y divide-border/60">
                  {filteredModules.map((mod) => (
                    <label key={mod.id} className="px-3 py-2 flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedModules.includes(mod.id)}
                        onChange={() => toggleModule(mod.id)}
                        className="mt-0.5"
                      />
                      <div className="min-w-0">
                        <span className="font-semibold block">{mod.name}</span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {mod.id} • {formatEnumTitle(mod.category)}
                        </span>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        <div className="flex items-center justify-end gap-3 p-4 rounded-xl bg-card border border-border">
          <Link
            href="/subscriptions/plans"
            className="px-4 py-2 rounded-lg border border-border font-semibold hover:bg-muted"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting || aliasCollision || canonicalCollision || duplicateCollision}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-primary text-primary-foreground font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Review &amp; Create Plan
          </button>
        </div>
      </form>

      <Modal
        isOpen={Boolean(pendingPayload)}
        onClose={submitting ? () => undefined : () => setPendingPayload(null)}
        size="md"
        title={
          <span className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-primary" aria-hidden="true" />
            Confirm Plan Creation
          </span>
        }
        description="Creates a persisted platform plan record in PostgreSQL (`POST /api/platform/v1/plans`)."
        footer={
          <>
            <button
              type="button"
              disabled={submitting}
              onClick={() => setPendingPayload(null)}
              className="px-3.5 py-2 rounded-lg border border-border text-xs font-semibold hover:bg-muted disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleConfirmCreate}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? "Creating Plan…" : "Confirm & Create"}
            </button>
          </>
        }
      >
        {pendingPayload && (
          <div className="space-y-3 text-xs">
            <CatalogErrorBanner error={submitError} onDismiss={() => setSubmitError(null)} />
            <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1 font-mono text-[11px]">
              <div>ID: <strong>{pendingPayload.id}</strong></div>
              <div>Code: {pendingPayload.code}</div>
              <div>Name: {pendingPayload.name}</div>
              <div>Status: {pendingPayload.status} • Public: {String(pendingPayload.isPublic)}</div>
              <div>Currency: {pendingPayload.currency} • Monthly (minor): {pendingPayload.monthlyPriceMinor}</div>
              <div>Annual (minor): {pendingPayload.annualPriceMinor}</div>
              <div>Features: {pendingPayload.includedFeatureIds?.length ?? 0} • Modules: {pendingPayload.includedModuleIds?.length ?? 0}</div>
            </div>
            <p className="text-muted-foreground">
              The request sends <code className="font-mono">retries: 0</code> and <code className="font-mono">retryOnAuthRefresh: false</code> with your CSRF token. You will be redirected only after the server confirms HTTP <code className="font-mono">201</code>.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
