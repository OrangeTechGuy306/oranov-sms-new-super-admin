"use client";

/**
 * Phase 87W — Workstream C: Live Read-Only Subscription Plan Catalogue
 *
 * Backed by:
 * - `GET /api/platform/v1/plans` (`billing.subscriptions.read`)
 * - `GET /api/platform/v1/plans/compare` (`billing.subscriptions.read`)
 * - `GET /api/platform/v1/addons` (`billing.subscriptions.read`)
 * - `GET /api/platform/v1/modules` & `/features` (`modules.registry.read`, optional)
 * - `GET /api/platform/v1/overview` (`platform.overview.read`, optional for subscription counts)
 *
 * Zero create/edit/delete/activate/deactivate/reorder controls.
 */

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  Building2,
  Eye,
  HardDrive,
  Layers,
  Package,
  Plus,
  Search,
  Users,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { AddonsManagementModal } from "@/components/catalog/PlanManagementModals";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { SubscriptionNavTabs } from "@/components/monetization/SubscriptionNavTabs";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/LoadingSkeleton";
import { useBillingPlansCatalogue } from "@/hooks/useBillingCatalogData";
import {
  BILLING_PLAN_STATUSES,
  type BillingPlanStatus,
} from "@/lib/api/billingContracts";
import { formatEnumLabel } from "@/lib/billing/billingMapper";
import { BILLING_READ_PERMISSIONS } from "@/lib/billing/billingPermissions";
import { BillingCountStatCard } from "./BillingOperationsShared";
import {
  BillingAccessRestricted,
  BillingCurrencyAmount,
  BillingErrorState,
  BillingReadOnlyNotice,
  BillingStatusBadge,
} from "./BillingShared";

type CycleView = "monthly" | "quarterly" | "termly" | "annual";

export function PlanCatalogueLiveView() {
  const { authState, can } = usePlatformAuth();
  const canManagePlans =
    authState === "AUTHENTICATED" && can("billing.subscriptions.manage");
  const [showAddonsModal, setShowAddonsModal] = useState(false);

  const [statusFilter, setStatusFilter] = useState<BillingPlanStatus | "all">(
    "all"
  );
  const [visibilityFilter, setVisibilityFilter] = useState<
    "all" | "public" | "private"
  >("all");
  const [search, setSearch] = useState("");
  const [cycle, setCycle] = useState<CycleView>("annual");

  const state = useBillingPlansCatalogue(statusFilter);

  const filteredPlans = useMemo(() => {
    const rows = state.data?.plans ?? [];
    const q = search.trim().toLowerCase();
    return rows.filter((plan) => {
      if (visibilityFilter === "public" && !plan.isPublic) return false;
      if (visibilityFilter === "private" && plan.isPublic) return false;
      if (!q) return true;
      return (
        plan.name.toLowerCase().includes(q) ||
        plan.code.toLowerCase().includes(q) ||
        plan.id.toLowerCase().includes(q) ||
        plan.backendTier.toLowerCase().includes(q)
      );
    });
  }, [state.data?.plans, search, visibilityFilter]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscription Plan Catalogue"
        description="Commercial tiers, billing intervals, capacity limits, and feature/module catalog summaries from the platform API."
        backUrl="/subscriptions"
        badge={
          <Badge variant="success" size="sm" dot>
            {canManagePlans ? "Live API" : "Live API • Read-Only"}
          </Badge>
        }
        actions={
          canManagePlans ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAddonsModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted cursor-pointer"
              >
                <Package className="w-4 h-4" aria-hidden="true" />
                Manage Add-Ons
              </button>
              <Link
                href="/subscriptions/plans/new"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 shadow-xs"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Define New Plan
              </Link>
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
            ? "Plan & add-on catalogue management is live-backed with CSRF protection and confirmation checks. Subscription lifecycle & payment operations remain deferred to SA-07."
            : "Read-only view — managing plans or add-ons requires billing.subscriptions.manage."
        }
      />

      {!state.permitted || state.status === "forbidden" ? (
        <BillingAccessRestricted
          title="Plan Catalogue Restricted"
          requiredPermissions={[BILLING_READ_PERMISSIONS.plans]}
        />
      ) : (
        <div className="space-y-5">
          {/* Live Catalog Counts (never hardcoded historical figures) */}
          {state.data && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <BillingCountStatCard
                label="Active Plans (Live)"
                value={state.data.liveCatalogCounts.activePlansCount}
                subtitle={`Of ${state.data.liveCatalogCounts.totalPlansCount} returned`}
                tone="success"
              />
              <BillingCountStatCard
                label="Catalog Modules (Live)"
                value={state.data.liveCatalogCounts.modulesCount}
                subtitle={
                  state.canCatalog
                    ? "From /modules"
                    : "Requires modules.registry.read"
                }
              />
              <BillingCountStatCard
                label="Catalog Features (Live)"
                value={state.data.liveCatalogCounts.featuresCount}
                subtitle={
                  state.canCatalog
                    ? "From /features"
                    : "Requires modules.registry.read"
                }
              />
              <BillingCountStatCard
                label="Active Plan-Feature Links"
                value={
                  state.data.liveCatalogCounts.activePlanFeatureAssociations
                }
                subtitle="From /plans/compare"
              />
              <BillingCountStatCard
                label="Add-Ons Catalog"
                value={state.data.addonsCount}
                subtitle="From /addons"
              />
            </div>
          )}

          {state.data && state.data.warnings.length > 0 && (
            <AlertBanner variant="warning" title="Partial Catalog Enrichment Unavailable">
              <ul className="list-disc list-inside text-xs space-y-0.5">
                {state.data.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </AlertBanner>
          )}

          {/* Filter & Interval Controls */}
          <div className="p-4 bg-card rounded-xl border border-border flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 shadow-2xs">
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by plan name, code, ID, or tier..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-background border border-border rounded-lg text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div
                role="group"
                aria-label="Displayed billing interval"
                className="flex items-center gap-1 p-1 bg-muted rounded-lg border border-border"
              >
                {(["monthly", "quarterly", "termly", "annual"] as const).map(
                  (opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setCycle(opt)}
                      aria-pressed={cycle === opt}
                      className={`px-2.5 py-1 rounded-md capitalize font-semibold transition-colors ${
                        cycle === opt
                          ? "bg-card text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {opt}
                    </button>
                  )
                )}
              </div>

              <select
                aria-label="Filter plans by status"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as BillingPlanStatus | "all")
                }
                className="px-2.5 py-1.5 bg-background border border-border rounded-lg text-foreground text-xs"
              >
                <option value="all">All Statuses</option>
                {BILLING_PLAN_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {formatEnumLabel(st)}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter plans by visibility"
                value={visibilityFilter}
                onChange={(e) =>
                  setVisibilityFilter(
                    e.target.value as "all" | "public" | "private"
                  )
                }
                className="px-2.5 py-1.5 bg-background border border-border rounded-lg text-foreground text-xs"
              >
                <option value="all">All Visibility</option>
                <option value="public">Public Only</option>
                <option value="private">Private Only</option>
              </select>
            </div>
          </div>

          {state.status === "loading" || state.status === "idle" ? (
            <div
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5"
              role="status"
              aria-label="Loading subscription plans"
            >
              <CardSkeleton />
              <CardSkeleton />
              <CardSkeleton />
            </div>
          ) : state.status === "error" ? (
            <BillingErrorState
              error={state.error}
              fallbackTitle="Unable to Load Plans"
              onRetry={state.refresh}
            />
          ) : filteredPlans.length === 0 ? (
            <EmptyState
              icon={<Layers className="w-8 h-8 text-muted-foreground" />}
              title="No Subscription Plans Found"
              description="No plans match the active search or filters."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredPlans.map((plan) => (
                <article
                  key={plan.id}
                  className="bg-card text-card-foreground rounded-2xl border border-border p-5 flex flex-col justify-between gap-4 shadow-2xs"
                >
                  <div className="space-y-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-bold text-base text-foreground truncate">
                          {plan.name}
                        </h3>
                        <p className="text-[11px] font-mono text-muted-foreground truncate">
                          {plan.id} • {plan.code} • v{plan.currentVersion}
                        </p>
                      </div>
                      <BillingStatusBadge display={plan.statusDisplay} size="sm" />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <Badge variant="neutral" size="sm">
                        Tier: {formatEnumLabel(plan.backendTier)}
                      </Badge>
                      <Badge
                        variant={plan.isPublic ? "info" : "warning"}
                        size="sm"
                      >
                        {plan.isPublic ? "Public" : "Private"}
                      </Badge>
                      <Badge variant="neutral" size="sm">
                        Order #{plan.sortOrder}
                      </Badge>
                      <Badge variant="neutral" size="sm">
                        {plan.subscriptionCounts !== null
                          ? `${plan.subscriptionCounts.total} Sub(s)`
                          : "Subs: —"}
                      </Badge>
                    </div>

                    {plan.description && (
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {plan.description}
                      </p>
                    )}

                    <div className="pt-2 border-t border-border/60 space-y-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <BillingCurrencyAmount
                          amount={plan.prices[cycle]}
                          showCodeBadge
                          className="text-xl font-black"
                        />
                        <span className="text-xs text-muted-foreground capitalize">
                          /{cycle}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground font-mono">
                        Trial: {plan.trialDays}d • Grace: {plan.graceDays}d •{" "}
                        {formatEnumLabel(plan.prorationPolicy)}
                      </p>
                    </div>

                    <div className="p-3 bg-muted/30 rounded-xl space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                          Students / Users
                        </span>
                        <span className="font-mono font-semibold text-foreground text-right">
                          {plan.limits.maxStudents.label} /{" "}
                          {plan.limits.maxUsers.label}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                          Campuses
                        </span>
                        <span className="font-mono font-semibold text-foreground">
                          {plan.limits.maxCampuses.label}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground flex items-center gap-1.5">
                          <HardDrive className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                          Storage
                        </span>
                        <span className="font-mono font-semibold text-foreground">
                          {plan.limits.maxStorageGb.label}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/50">
                        <span className="text-muted-foreground flex items-center gap-1.5">
                          <Layers className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                          Modules / Features
                        </span>
                        <span className="font-mono font-semibold text-foreground">
                          {plan.includedModuleCount} mod •{" "}
                          {plan.includedFeatureCount !== null
                            ? `${plan.includedFeatureCount} feat`
                            : "feat —"}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-border/60 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono text-muted-foreground">
                      {plan.optionalAddOnModuleCount} optional add-on mod(s)
                    </span>
                    <Link
                      href={`/subscriptions/plans/${encodeURIComponent(plan.id)}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      Inspect Plan
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {canManagePlans && (
        <AddonsManagementModal
          isOpen={showAddonsModal}
          onClose={() => setShowAddonsModal(false)}
          planIds={(state.data?.plans ?? []).map((p) => p.id)}
          onChanged={state.refresh}
        />
      )}
    </div>
  );
}
