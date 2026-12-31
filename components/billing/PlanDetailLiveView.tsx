"use client";

/**
 * Phase 87W — Workstream C: Live Read-Only Subscription Plan Detail
 *
 * Displays canonical plan metadata, prices across all 4 cycles, nullable
 * capacity limits, live plan-feature & plan-module associations, eligible
 * add-ons, associated subscription counts (when permitted), and version history.
 * Strictly read-only — zero mutation forms or actions.
 */

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  Edit3,
  Info,
  Layers,
  Package,
  Search,
  History,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import {
  PlanEditModal,
  PlanFeaturesModal,
} from "@/components/catalog/PlanManagementModals";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton, TableSkeleton } from "@/components/ui/LoadingSkeleton";
import { useBillingPlanDetail } from "@/hooks/useBillingCatalogData";
import type { CatalogItemAssociationState } from "@/lib/billing/billingCatalogMapper";
import {
  formatBillingDate,
  formatEnumLabel,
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

function associationBadge(association: CatalogItemAssociationState) {
  switch (association) {
    case "included":
      return (
        <Badge variant="success" size="sm">
          Included
        </Badge>
      );
    case "included_inactive":
      return (
        <Badge variant="warning" size="sm">
          Included (Catalog Inactive)
        </Badge>
      );
    case "optional_addon":
      return (
        <Badge variant="info" size="sm">
          Optional Add-On
        </Badge>
      );
    case "disabled_in_catalog":
      return (
        <Badge variant="error" size="sm">
          Disabled in Catalog
        </Badge>
      );
    case "not_included":
      return (
        <Badge variant="neutral" size="sm">
          Not Included
        </Badge>
      );
    case "uncatalogued":
      return (
        <Badge variant="warning" size="sm">
          Uncatalogued Reference
        </Badge>
      );
  }
}

export function PlanDetailLiveView({ planId }: { planId: string }) {
  const { authState, can } = usePlatformAuth();
  const canManagePlans =
    authState === "AUTHENTICATED" && can("billing.subscriptions.manage");
  const [showEditModal, setShowEditModal] = useState(false);
  const [showFeaturesModal, setShowFeaturesModal] = useState(false);

  const state = useBillingPlanDetail(planId);
  const [featureSearch, setFeatureSearch] = useState("");
  const [moduleSearch, setModuleSearch] = useState("");
  const [showNotIncludedFeatures, setShowNotIncludedFeatures] = useState(true);

  const detail = state.data?.detail ?? null;

  const filteredFeatures = useMemo(() => {
    const items = detail?.features ?? [];
    const q = featureSearch.trim().toLowerCase();
    return items.filter((feat) => {
      if (!showNotIncludedFeatures && feat.association === "not_included") {
        return false;
      }
      if (!q) return true;
      return (
        feat.key.toLowerCase().includes(q) ||
        feat.name.toLowerCase().includes(q) ||
        feat.id.toLowerCase().includes(q)
      );
    });
  }, [detail?.features, featureSearch, showNotIncludedFeatures]);

  const filteredModules = useMemo(() => {
    const items = detail?.modules ?? [];
    const q = moduleSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (mod) =>
        mod.id.toLowerCase().includes(q) ||
        mod.name.toLowerCase().includes(q) ||
        mod.category.toLowerCase().includes(q)
    );
  }, [detail?.modules, moduleSearch]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={detail ? `Plan: ${detail.plan.name}` : `Plan Detail: ${planId}`}
        description="Commercial configuration, feature associations, module entitlements, and version history."
        backUrl="/subscriptions/plans"
        badge={
          <Badge variant="success" size="sm" dot>
            {canManagePlans ? "Live API" : "Live API • Read-Only"}
          </Badge>
        }
        actions={
          canManagePlans && detail ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={detail.plan.backendStatus.toUpperCase() === "ARCHIVED"}
                onClick={() => setShowFeaturesModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted disabled:opacity-50 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                Manage Features
              </button>
              <button
                type="button"
                onClick={() => setShowEditModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                Edit Plan
              </button>
            </div>
          ) : undefined
        }
      />

      <SubscriptionNavTabs />

      <BillingReadOnlyNotice
        lastUpdatedAt={state.lastUpdatedAt}
        isRefreshing={state.isRefreshing}
        onRefresh={state.permitted ? state.refresh : undefined}
        note={
          canManagePlans
            ? "Plan updates and feature mapping edits create atomic version snapshots and invalidate subscriber entitlement caches."
            : "Read-only plan specification — editing requires billing.subscriptions.manage."
        }
      />

      {!state.permitted || state.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Plan Detail Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.plans]}
        />
      ) : state.status === "loading" || state.status === "idle" ? (
        <div className="space-y-4" role="status" aria-label="Loading plan detail">
          <CardSkeleton />
          <TableSkeleton rows={5} cols={4} />
        </div>
      ) : state.status === "not_found" || state.status === "invalid_id" ? (
        <EmptyState
          icon={<Layers className="w-8 h-8 text-muted-foreground" />}
          title={state.error?.title || "Plan Not Found"}
          description={
            state.error?.message ||
            "No matching canonical subscription plan was returned."
          }
          action={
            <Link
              href="/subscriptions/plans"
              className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold"
            >
              Back to Plan Catalogue
            </Link>
          }
        />
      ) : state.status === "error" || !detail ? (
        <BillingErrorState
          error={state.error}
          fallbackTitle="Unable to Load Plan Detail"
          onRetry={state.refresh}
        />
      ) : (
        <div className="space-y-6 text-xs">
          {detail.isDeprecatedAlias && (
            <AlertBanner
              variant="info"
              title="Legacy Plan Alias Resolved"
            >
              <div className="flex items-start gap-2">
                <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Requested identifier{" "}
                  <code className="font-mono">{detail.requestedPlanId}</code>{" "}
                  resolved to canonical backend plan{" "}
                  <code className="font-mono font-bold">
                    {detail.canonicalPlanId}
                  </code>
                  . {detail.deprecationNote}
                </span>
              </div>
            </AlertBanner>
          )}

          {state.data && state.data.warnings.length > 0 && (
            <AlertBanner variant="warning" title="Partial Catalog Enrichment">
              <ul className="list-disc list-inside space-y-0.5">
                {state.data.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </AlertBanner>
          )}

          {/* Core Identity, Pricing & Limits */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <section className="bg-card border border-border rounded-xl p-5 space-y-1.5 shadow-2xs">
              <div className="flex items-center justify-between gap-2 pb-1">
                <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Identity &amp; Status
                </h2>
                <BillingStatusBadge display={detail.plan.statusDisplay} size="sm" />
              </div>
              <BillingDetailRow label="Canonical ID">
                <span className="font-mono font-semibold">{detail.plan.id}</span>
              </BillingDetailRow>
              <BillingDetailRow label="Plan Code">
                <span className="font-mono">{detail.plan.code}</span>
              </BillingDetailRow>
              <BillingDetailRow label="Tier">
                <span>{formatEnumLabel(detail.plan.backendTier)}</span>
              </BillingDetailRow>
              <BillingDetailRow label="Visibility">
                <span>{detail.plan.isPublic ? "Public" : "Private"}</span>
              </BillingDetailRow>
              <BillingDetailRow label="Sort Order">
                <span className="font-mono">{detail.plan.sortOrder}</span>
              </BillingDetailRow>
              <BillingDetailRow label="Version">
                <span className="font-mono">v{detail.plan.currentVersion}</span>
              </BillingDetailRow>
              <BillingDetailRow label="Trial / Grace">
                <span className="font-mono">
                  {detail.plan.trialDays}d / {detail.plan.graceDays}d
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Proration">
                <span>{formatEnumLabel(detail.plan.prorationPolicy)}</span>
              </BillingDetailRow>
              <BillingDetailRow label="Created / Updated">
                <span className="font-mono text-muted-foreground">
                  {formatBillingDate(detail.plan.createdAt)} /{" "}
                  {formatBillingDate(detail.plan.updatedAt)}
                </span>
              </BillingDetailRow>
              {detail.plan.retiredAt && (
                <BillingDetailRow label="Retired At">
                  <span className="font-mono text-amber-700 dark:text-amber-300">
                    {formatBillingDate(detail.plan.retiredAt, true)}
                  </span>
                </BillingDetailRow>
              )}
              {detail.plan.description && (
                <div className="pt-2 border-t border-border/60">
                  <span className="text-muted-foreground block mb-0.5">
                    Description
                  </span>
                  <p className="text-foreground leading-relaxed">
                    {detail.plan.description}
                  </p>
                </div>
              )}
            </section>

            <section className="bg-card border border-border rounded-xl p-5 space-y-2 shadow-2xs">
              <div className="flex items-center justify-between pb-1">
                <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Billing Intervals ({detail.plan.currency})
                </h2>
                <Badge variant="info" size="sm">
                  {detail.plan.currency} Only
                </Badge>
              </div>
              <BillingDetailRow label="Monthly">
                <BillingCurrencyAmount amount={detail.plan.prices.monthly} />
              </BillingDetailRow>
              <BillingDetailRow label="Quarterly">
                <BillingCurrencyAmount amount={detail.plan.prices.quarterly} />
              </BillingDetailRow>
              <BillingDetailRow label="Termly">
                <BillingCurrencyAmount amount={detail.plan.prices.termly} />
              </BillingDetailRow>
              <BillingDetailRow label="Annual">
                <BillingCurrencyAmount
                  amount={detail.plan.prices.annual}
                  className="font-bold"
                />
              </BillingDetailRow>

              <div className="pt-2 border-t border-border/60 space-y-1">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Associated Subscriptions
                </h3>
                {detail.plan.subscriptionCounts === null ? (
                  <p className="text-muted-foreground">
                    Unavailable (requires platform.overview.read).
                  </p>
                ) : detail.plan.subscriptionCounts.total === 0 ? (
                  <p className="text-muted-foreground">
                    0 subscriptions assigned to this plan.
                  </p>
                ) : (
                  <div className="space-y-1">
                    <BillingDetailRow label="Total Profiles">
                      <span className="font-mono font-bold">
                        {detail.plan.subscriptionCounts.total}
                      </span>
                    </BillingDetailRow>
                    {detail.plan.subscriptionCounts.byStatus.map((row) => (
                      <BillingDetailRow
                        key={row.status}
                        label={formatEnumLabel(row.status)}
                      >
                        <span className="font-mono">{row.count}</span>
                      </BillingDetailRow>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="bg-card border border-border rounded-xl p-5 space-y-2 shadow-2xs">
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground pb-1">
                Capacity &amp; Usage Limits
              </h2>
              <BillingDetailRow label="Max Students">
                <span className="font-mono font-semibold">
                  {detail.plan.limits.maxStudents.label}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Max Users">
                <span className="font-mono font-semibold">
                  {detail.plan.limits.maxUsers.label}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Max Campuses">
                <span className="font-mono font-semibold">
                  {detail.plan.limits.maxCampuses.label}
                </span>
              </BillingDetailRow>
              <BillingDetailRow label="Max Storage">
                <span className="font-mono font-semibold">
                  {detail.plan.limits.maxStorageGb.label}
                </span>
              </BillingDetailRow>

              {detail.plan.limits.usageLimits.length > 0 && (
                <div className="pt-2 border-t border-border/60 space-y-1">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Metered Usage Limits
                  </h3>
                  {detail.plan.limits.usageLimits.map((item) => (
                    <BillingDetailRow key={item.key} label={formatEnumLabel(item.key)}>
                      <span className="font-mono">
                        {item.value.toLocaleString("en-US")}
                      </span>
                    </BillingDetailRow>
                  ))}
                </div>
              )}

              {detail.highlights.length > 0 && (
                <div className="pt-2 border-t border-border/60 space-y-1">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Comparison Highlights
                  </h3>
                  {detail.highlights.map((h) => (
                    <BillingDetailRow key={h.key} label={h.key}>
                      <span>{h.value}</span>
                    </BillingDetailRow>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Plan-Feature Associations */}
          <section className="bg-card border border-border rounded-xl overflow-hidden shadow-2xs">
            <div className="p-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-bold text-sm text-foreground">
                  Feature Associations ({detail.features.length})
                </h2>
                <p className="text-[11px] text-muted-foreground">
                  Distinguishes included features, disabled catalog features, not-included features, and uncatalogued references.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showNotIncludedFeatures}
                    onChange={(e) => setShowNotIncludedFeatures(e.target.checked)}
                    className="rounded border-border"
                  />
                  Show not-included
                </label>
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={featureSearch}
                    onChange={(e) => setFeatureSearch(e.target.value)}
                    placeholder="Filter features..."
                    className="pl-8 pr-3 py-1 bg-background border border-border rounded-lg text-xs"
                  />
                </div>
              </div>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-label="Plan feature associations table"
              className="overflow-x-auto"
            >
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-muted/30 border-b border-border text-left text-muted-foreground">
                    <th scope="col" className="px-4 py-2 font-semibold">
                      Feature
                    </th>
                    <th scope="col" className="px-4 py-2 font-semibold">
                      Module
                    </th>
                    <th scope="col" className="px-4 py-2 font-semibold">
                      Catalog Status
                    </th>
                    <th scope="col" className="px-4 py-2 font-semibold">
                      Plan Association
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredFeatures.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="px-4 py-6 text-center text-muted-foreground"
                      >
                        No features match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredFeatures.map((feat) => (
                      <tr key={feat.id}>
                        <td className="px-4 py-2">
                          <span className="font-semibold text-foreground block">
                            {feat.name}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {feat.key}
                          </span>
                        </td>
                        <td className="px-4 py-2 font-mono text-muted-foreground">
                          {feat.moduleId || "—"}
                        </td>
                        <td className="px-4 py-2 font-mono">{feat.status}</td>
                        <td className="px-4 py-2">
                          {associationBadge(feat.association)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Plan-Module Associations */}
          <section className="bg-card border border-border rounded-xl overflow-hidden shadow-2xs">
            <div className="p-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-bold text-sm text-foreground">
                  Module Associations ({detail.modules.length})
                </h2>
                <p className="text-[11px] text-muted-foreground">
                  Shows included modules, optional add-on modules, disabled catalog modules, and uncatalogued module IDs.
                </p>
              </div>
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={moduleSearch}
                  onChange={(e) => setModuleSearch(e.target.value)}
                  placeholder="Filter modules..."
                  className="pl-8 pr-3 py-1 bg-background border border-border rounded-lg text-xs"
                />
              </div>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-label="Plan module associations table"
              className="overflow-x-auto max-h-96"
            >
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-card z-10">
                  <tr className="bg-muted/30 border-b border-border text-left text-muted-foreground">
                    <th scope="col" className="px-4 py-2 font-semibold">
                      Module
                    </th>
                    <th scope="col" className="px-4 py-2 font-semibold">
                      Category
                    </th>
                    <th scope="col" className="px-4 py-2 font-semibold">
                      Catalog Active
                    </th>
                    <th scope="col" className="px-4 py-2 font-semibold">
                      Association
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredModules.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="px-4 py-6 text-center text-muted-foreground"
                      >
                        No modules match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredModules.map((mod) => (
                      <tr key={mod.id}>
                        <td className="px-4 py-2">
                          <span className="font-semibold text-foreground block">
                            {mod.name}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {mod.id}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-muted-foreground">
                          {formatEnumLabel(mod.category)}
                        </td>
                        <td className="px-4 py-2 font-mono">
                          {mod.isActive === null
                            ? "Unknown"
                            : mod.isActive
                            ? "Active"
                            : "Disabled"}
                        </td>
                        <td className="px-4 py-2">
                          {associationBadge(mod.association)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Eligible Add-Ons & Version History */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs">
              <h2 className="font-bold text-sm text-foreground flex items-center gap-2">
                <Package className="w-4 h-4 text-primary" aria-hidden="true" />
                Eligible Add-Ons ({detail.eligibleAddons.length})
              </h2>
              {detail.eligibleAddons.length === 0 ? (
                <p className="text-muted-foreground">
                  No catalog add-ons are marked eligible for this plan.
                </p>
              ) : (
                <div className="space-y-2">
                  {detail.eligibleAddons.map((addon) => (
                    <div
                      key={addon.id}
                      className="p-3 rounded-lg border border-border bg-muted/20 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-foreground block">
                          {addon.name}
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {addon.code} • {formatEnumLabel(addon.pricingModel)} •{" "}
                          {formatEnumLabel(addon.billingCycle)}
                        </span>
                        {addon.description && (
                          <p className="text-[11px] text-muted-foreground mt-1">
                            {addon.description}
                          </p>
                        )}
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <BillingCurrencyAmount
                          amount={addon.unitPrice}
                          showCodeBadge
                          className="font-bold"
                        />
                        <div>
                          <Badge
                            variant={addon.isActive ? "success" : "neutral"}
                            size="sm"
                          >
                            {addon.isActive ? "Active" : "Inactive"}
                          </Badge>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-card border border-border rounded-xl p-5 space-y-3 shadow-2xs">
              <h2 className="font-bold text-sm text-foreground flex items-center gap-2">
                <History className="w-4 h-4 text-primary" aria-hidden="true" />
                Version History ({detail.versions.length})
              </h2>
              {detail.versions.length === 0 ? (
                <p className="text-muted-foreground">
                  No historical plan version snapshots returned.
                </p>
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Plan version history"
                  className="overflow-x-auto border border-border rounded-lg"
                >
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-muted/30 border-b border-border text-left text-muted-foreground">
                        <th scope="col" className="px-3 py-2 font-semibold">
                          Ver
                        </th>
                        <th scope="col" className="px-3 py-2 font-semibold">
                          Effective From
                        </th>
                        <th scope="col" className="px-3 py-2 font-semibold text-right">
                          Monthly
                        </th>
                        <th scope="col" className="px-3 py-2 font-semibold text-right">
                          Annual
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {detail.versions.map((ver) => (
                        <tr key={ver.id}>
                          <td className="px-3 py-2 font-mono font-bold">
                            v{ver.version}
                          </td>
                          <td className="px-3 py-2 font-mono text-muted-foreground whitespace-nowrap">
                            {formatBillingDate(ver.effectiveFrom, true)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <BillingCurrencyAmount amount={ver.monthly} />
                          </td>
                          <td className="px-3 py-2 text-right">
                            <BillingCurrencyAmount amount={ver.annual} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {canManagePlans && detail && (
        <>
          <PlanEditModal
            isOpen={showEditModal}
            onClose={() => setShowEditModal(false)}
            detail={detail}
            onSaved={state.refresh}
          />
          <PlanFeaturesModal
            isOpen={showFeaturesModal}
            onClose={() => setShowFeaturesModal(false)}
            detail={detail}
            onSaved={state.refresh}
          />
        </>
      )}
    </div>
  );
}
