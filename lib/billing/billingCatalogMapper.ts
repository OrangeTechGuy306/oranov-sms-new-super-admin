/**
 * Phase 87W: Pure Read-Only Mappers for Analytics, Plans, Features,
 * Discounts, Renewals & Organization Subscription Overview.
 *
 * Guarantees:
 * - Zero `any`, zero mock fallbacks, zero `Math.random()`.
 * - Never sums monetary values across currencies.
 * - Never converts `null` limits or amounts to `0`.
 * - Never infers renewal schedules from plan intervals.
 * - Never fabricates trends, percentages, or success rates.
 * - Handles legacy plan aliases without inventing extra plans.
 * - Handles unknown/future plan features and modules safely.
 * - Enforces tenant boundary matching on organization subscription views.
 * - Sanitizes all descriptive/reason text with `sanitizeDiagnosticText`.
 */

import type {
  BillingAddonDto,
  BillingAnalyticsResponseDto,
  BillingDashboardPlanDto,
  BillingDiscountCodeDto,
  BillingFeatureCatalogItemDto,
  BillingModuleCatalogItemDto,
  BillingOverviewResponseDto,
  BillingPlanComparisonEntryDto,
  BillingPlanVersionDto,
  BillingSubscriptionHistoryEntryDto,
  BillingSubscriptionListItemDto,
} from "@/lib/api/billingContracts";
import { resolveCanonicalPlatformPlanId } from "@/lib/api/contracts";
import {
  classifySubscriptionEffectiveStatus,
  formatBillingAmountParts,
  formatEnumLabel,
  sanitizeDiagnosticText,
  type BillingStatusDisplay,
  type FormattedBillingAmount,
} from "./billingMapper";

// ─── Workstream B: Billing Analytics View Model ──────────────────────────────

export interface AnalyticsRevenueBucket {
  bucket: string;
  collected: FormattedBillingAmount;
  collectedMinor: number;
  paymentCount: number;
  widthPercent: number;
}

export interface AnalyticsRevenueCurrencyPanel {
  currency: string;
  totalCollected: FormattedBillingAmount;
  paymentCount: number;
  series: AnalyticsRevenueBucket[];
}

export interface AnalyticsInvoiceSummaryRow {
  status: string;
  count: number;
  total: FormattedBillingAmount;
  outstanding: FormattedBillingAmount;
}

export interface AnalyticsInvoiceCurrencyPanel {
  currency: string;
  totalCount: number;
  rows: AnalyticsInvoiceSummaryRow[];
}

export interface BillingAnalyticsViewModel {
  reportingPeriod: {
    from: string;
    to: string;
    granularity: "day" | "week" | "month";
    timezone: string;
  };
  generatedAt: string;
  institutions: BillingAnalyticsResponseDto["institutions"];
  subscriptionsByStatus: Array<{
    status: string;
    label: string;
    count: number;
    display: BillingStatusDisplay;
  }>;
  subscriptionsByPlan: Array<{
    planId: string;
    planName: string;
    planCode: string;
    count: number;
  }>;
  commercialCoverage: BillingAnalyticsResponseDto["subscriptions"]["commercialCoverage"];
  revenueByCurrency: AnalyticsRevenueCurrencyPanel[];
  invoiceSummaryByCurrency: AnalyticsInvoiceCurrencyPanel[];
  registrationSeries: Array<{
    bucket: string;
    registrations: number;
    widthPercent: number;
  }>;
  moduleAdoption: Array<{
    moduleId: string;
    enabledCount: number;
  }>;
  operations: BillingAnalyticsResponseDto["operations"];
}

export function mapBillingAnalyticsViewModel(
  dto: BillingAnalyticsResponseDto
): BillingAnalyticsViewModel {
  const revenueSeriesMap = new Map<string, AnalyticsRevenueBucket[]>();
  const rawSeriesByCurrency = new Map<
    string,
    Array<{ bucket: string; collectedMinor: number; paymentCount: number }>
  >();

  for (const point of dto.timeseries.revenue) {
    const list = rawSeriesByCurrency.get(point.currency) ?? [];
    list.push({
      bucket: point.bucket,
      collectedMinor: point.collectedMinor,
      paymentCount: point.paymentCount,
    });
    rawSeriesByCurrency.set(point.currency, list);
  }

  for (const [currency, points] of rawSeriesByCurrency.entries()) {
    const maxAbs = Math.max(
      1,
      ...points.map((p) => Math.abs(p.collectedMinor))
    );
    revenueSeriesMap.set(
      currency,
      points.map((p) => ({
        bucket: p.bucket,
        collected: formatBillingAmountParts(p.collectedMinor, currency),
        collectedMinor: p.collectedMinor,
        paymentCount: p.paymentCount,
        widthPercent:
          p.collectedMinor === 0
            ? 0
            : Math.max(2, Math.round((Math.abs(p.collectedMinor) / maxAbs) * 100)),
      }))
    );
  }

  const revenueCurrencySet = new Set<string>([
    ...dto.billing.revenueByCurrency.map((r) => r.currency),
    ...rawSeriesByCurrency.keys(),
  ]);

  const revenueByCurrency: AnalyticsRevenueCurrencyPanel[] = Array.from(
    revenueCurrencySet
  )
    .sort()
    .map((currency) => {
      const agg = dto.billing.revenueByCurrency.find(
        (r) => r.currency === currency
      );
      return {
        currency,
        totalCollected: formatBillingAmountParts(
          agg?.collectedMinor ?? 0,
          currency
        ),
        paymentCount: agg?.paymentCount ?? 0,
        series: revenueSeriesMap.get(currency) ?? [],
      };
    });

  const invoiceByCurrencyMap = new Map<string, AnalyticsInvoiceSummaryRow[]>();
  for (const row of dto.billing.invoiceSummary) {
    const list = invoiceByCurrencyMap.get(row.currency) ?? [];
    list.push({
      status: row.status,
      count: row.count,
      total: formatBillingAmountParts(row.totalMinor, row.currency),
      outstanding: formatBillingAmountParts(row.outstandingMinor, row.currency),
    });
    invoiceByCurrencyMap.set(row.currency, list);
  }

  const invoiceSummaryByCurrency: AnalyticsInvoiceCurrencyPanel[] = Array.from(
    invoiceByCurrencyMap.entries()
  )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, rows]) => ({
      currency,
      totalCount: rows.reduce((sum, r) => sum + r.count, 0),
      rows: rows.sort((a, b) => a.status.localeCompare(b.status)),
    }));

  const maxReg = Math.max(
    1,
    ...dto.timeseries.registrations.map((r) => r.registrations)
  );

  return {
    reportingPeriod: dto.reportingPeriod,
    generatedAt: dto.generatedAt,
    institutions: dto.institutions,
    subscriptionsByStatus: dto.subscriptions.byStatus.map((entry) => {
      const display = classifySubscriptionEffectiveStatus(entry.status);
      return {
        status: entry.status,
        label: display.label,
        count: entry.count,
        display,
      };
    }),
    subscriptionsByPlan: dto.subscriptions.byPlan.map((entry) => ({
      planId: entry.planId,
      planName: entry.planName,
      planCode: entry.planCode,
      count: entry.count,
    })),
    commercialCoverage: dto.subscriptions.commercialCoverage,
    revenueByCurrency,
    invoiceSummaryByCurrency,
    registrationSeries: dto.timeseries.registrations.map((point) => ({
      bucket: point.bucket,
      registrations: point.registrations,
      widthPercent:
        point.registrations === 0
          ? 0
          : Math.max(2, Math.round((point.registrations / maxReg) * 100)),
    })),
    moduleAdoption: [...dto.moduleAdoption].sort(
      (a, b) => b.enabledCount - a.enabledCount
    ),
    operations: dto.operations,
  };
}

// ─── Workstream C: Subscription Plans & Catalog View Models ──────────────────

export interface PlanLimitDisplay {
  value: number | null;
  label: string;
  isUncapped: boolean;
}

function formatPlanLimit(value: number | null, unit?: string): PlanLimitDisplay {
  if (value === null || value === undefined) {
    return {
      value: null,
      label: "Unlimited / Not capped",
      isUncapped: true,
    };
  }
  const formatted = value.toLocaleString("en-US");
  return {
    value,
    label: unit ? `${formatted} ${unit}` : formatted,
    isUncapped: false,
  };
}

export function classifyPlanStatus(rawStatus: string): BillingStatusDisplay {
  const upper = rawStatus.trim().toUpperCase();
  switch (upper) {
    case "ACTIVE":
    case "PUBLISHED":
      return {
        code: "ACTIVE",
        label: "Active",
        variant: "success",
        description: "Plan is active in the platform catalogue.",
      };
    case "DRAFT":
      return {
        code: "DRAFT",
        label: "Draft",
        variant: "neutral",
        description: "Draft plan not yet active for general assignment.",
      };
    case "RETIRED":
    case "DEPRECATED":
      return {
        code: "RETIRED",
        label: "Retired",
        variant: "warning",
        description: "Plan is retired and unavailable for new activations.",
      };
    case "ARCHIVED":
      return {
        code: "ARCHIVED",
        label: "Archived",
        variant: "error",
        description: "Plan has been archived.",
      };
    default:
      return {
        code: upper || "UNKNOWN",
        label: formatEnumLabel(upper || "UNKNOWN"),
        variant: "neutral",
        isUncertain: true,
        description: "Unrecognized backend plan status.",
      };
  }
}

export type CatalogItemAssociationState =
  | "included"
  | "included_inactive"
  | "optional_addon"
  | "not_included"
  | "disabled_in_catalog"
  | "uncatalogued";

export interface PlanCatalogFeatureItem {
  id: string;
  key: string;
  name: string;
  moduleId: string | null;
  status: string;
  association: CatalogItemAssociationState;
  description: string | null;
}

export interface PlanCatalogModuleItem {
  id: string;
  code: string;
  name: string;
  category: string;
  isActive: boolean | null;
  association: CatalogItemAssociationState;
}

export interface PlanSubscriptionCountSummary {
  total: number;
  byStatus: Array<{ status: string; count: number }>;
}

export interface PlanCardViewModel {
  id: string;
  code: string;
  name: string;
  backendTier: string;
  backendStatus: string;
  statusDisplay: BillingStatusDisplay;
  description: string | null;
  currency: string;
  currentVersion: number;
  sortOrder: number;
  isPublic: boolean;
  isActive: boolean;
  trialDays: number;
  graceDays: number;
  prorationPolicy: string;
  prices: {
    monthly: FormattedBillingAmount;
    quarterly: FormattedBillingAmount;
    termly: FormattedBillingAmount;
    annual: FormattedBillingAmount;
  };
  limits: {
    maxUsers: PlanLimitDisplay;
    maxStudents: PlanLimitDisplay;
    maxCampuses: PlanLimitDisplay;
    maxStorageGb: PlanLimitDisplay;
    usageLimits: Array<{ key: string; value: number }>;
  };
  includedModuleCount: number;
  optionalAddOnModuleCount: number;
  includedFeatureCount: number | null;
  subscriptionCounts: PlanSubscriptionCountSummary | null;
  retiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function buildPlanSubscriptionCountsMap(
  overview: BillingOverviewResponseDto | null | undefined
): Map<string, PlanSubscriptionCountSummary> | null {
  if (!overview) return null;
  const map = new Map<string, Map<string, number>>();
  for (const row of overview.subscriptionDistribution) {
    const inner = map.get(row.planId) ?? new Map<string, number>();
    inner.set(row.status, (inner.get(row.status) ?? 0) + row.count);
    map.set(row.planId, inner);
  }
  const result = new Map<string, PlanSubscriptionCountSummary>();
  for (const [planId, inner] of map.entries()) {
    const byStatus = Array.from(inner.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([status, count]) => ({ status, count }));
    const total = byStatus.reduce((sum, item) => sum + item.count, 0);
    result.set(planId, { total, byStatus });
  }
  return result;
}

export function mapPlanCardViewModel(
  plan: BillingDashboardPlanDto,
  compareEntry: BillingPlanComparisonEntryDto | undefined,
  subscriptionCountsMap: Map<string, PlanSubscriptionCountSummary> | null
): PlanCardViewModel {
  // Always read canonical minor-unit prices and nullable `limits.*` —
  // never the legacy top-level coerced `maxStudents`/`maxStaff`/`priceMonthly`.
  const usageLimits = Object.entries(plan.usageLimits)
    .filter(([, value]) => Number.isFinite(value))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => ({ key, value }));

  const counts = subscriptionCountsMap
    ? subscriptionCountsMap.get(plan.id) ?? { total: 0, byStatus: [] }
    : null;

  return {
    id: plan.id,
    code: plan.code,
    name: plan.name,
    backendTier: plan.backendTier,
    backendStatus: plan.backendStatus,
    statusDisplay: classifyPlanStatus(plan.backendStatus),
    description: sanitizeDiagnosticText(plan.description, 400),
    currency: plan.currency,
    currentVersion: plan.currentVersion,
    sortOrder: plan.sortOrder,
    isPublic: plan.isPublic,
    isActive: plan.isActive,
    trialDays: plan.trialDays,
    graceDays: plan.graceDays,
    prorationPolicy: plan.prorationPolicy,
    prices: {
      monthly: formatBillingAmountParts(plan.monthlyPriceMinor, plan.currency),
      quarterly: formatBillingAmountParts(
        plan.quarterlyPriceMinor,
        plan.currency
      ),
      termly: formatBillingAmountParts(plan.termlyPriceMinor, plan.currency),
      annual: formatBillingAmountParts(plan.annualPriceMinor, plan.currency),
    },
    limits: {
      maxUsers: formatPlanLimit(plan.limits.maxUsers),
      maxStudents: formatPlanLimit(plan.limits.maxStudents),
      maxCampuses: formatPlanLimit(plan.limits.maxCampuses),
      maxStorageGb: formatPlanLimit(plan.limits.maxStorageGb, "GB"),
      usageLimits,
    },
    includedModuleCount: plan.includedModuleIds.length,
    optionalAddOnModuleCount: plan.optionalAddOnModuleIds.length,
    includedFeatureCount: compareEntry
      ? compareEntry.includedFeatureKeys.length
      : null,
    subscriptionCounts: counts,
    retiredAt: plan.retiredAt,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

function extractSafeHighlights(
  raw: Record<string, unknown>
): Array<{ key: string; value: string }> {
  const out: Array<{ key: string; value: string }> = [];
  for (const [key, val] of Object.entries(raw)) {
    if (
      typeof val === "string" ||
      typeof val === "number" ||
      typeof val === "boolean"
    ) {
      const text = sanitizeDiagnosticText(String(val), 160);
      if (text) {
        out.push({ key: formatEnumLabel(key), value: text });
      }
    }
  }
  return out;
}

export interface PlanDetailViewModel {
  requestedPlanId: string;
  canonicalPlanId: string;
  isDeprecatedAlias: boolean;
  deprecationNote: string | null;
  plan: PlanCardViewModel;
  highlights: Array<{ key: string; value: string }>;
  features: PlanCatalogFeatureItem[];
  featuresCatalogAvailable: boolean;
  modules: PlanCatalogModuleItem[];
  modulesCatalogAvailable: boolean;
  versions: Array<{
    id: string;
    version: number;
    effectiveFrom: string;
    currency: string;
    monthly: FormattedBillingAmount;
    quarterly: FormattedBillingAmount;
    termly: FormattedBillingAmount;
    annual: FormattedBillingAmount;
    trialDays: number;
    graceDays: number;
    maxUsers: PlanLimitDisplay;
    maxStudents: PlanLimitDisplay;
    maxCampuses: PlanLimitDisplay;
    maxStorageGb: PlanLimitDisplay;
    includedModuleCount: number;
    includedFeatureCount: number;
  }>;
  eligibleAddons: Array<{
    id: string;
    code: string;
    name: string;
    description: string | null;
    pricingModel: string;
    billingCycle: string;
    unitPrice: FormattedBillingAmount;
    isActive: boolean;
  }>;
}

export function resolvePlanFeatureAssociations(params: {
  includedFeatureIds: readonly string[];
  catalogFeatures: readonly BillingFeatureCatalogItemDto[] | null;
}): PlanCatalogFeatureItem[] {
  const { includedFeatureIds, catalogFeatures } = params;
  const includedSet = new Set(includedFeatureIds);
  const catalogById = new Map<string, BillingFeatureCatalogItemDto>();
  const catalogByKey = new Map<string, BillingFeatureCatalogItemDto>();

  if (catalogFeatures) {
    for (const feat of catalogFeatures) {
      catalogById.set(feat.id, feat);
      catalogByKey.set(feat.key, feat);
    }
  }

  const rows: PlanCatalogFeatureItem[] = [];
  const matchedCatalogIds = new Set<string>();

  for (const rawId of includedFeatureIds) {
    const match = catalogById.get(rawId) ?? catalogByKey.get(rawId);
    if (!match) {
      rows.push({
        id: rawId,
        key: rawId,
        name: rawId,
        moduleId: null,
        status: "UNCATALOGUED",
        association: "uncatalogued",
        description:
          "Feature reference is not present in the current catalog response.",
      });
      continue;
    }
    matchedCatalogIds.add(match.id);
    const isActive = match.status.toUpperCase() === "ACTIVE";
    rows.push({
      id: match.id,
      key: match.key,
      name: match.name,
      moduleId: match.moduleId ?? null,
      status: match.status,
      association: isActive ? "included" : "included_inactive",
      description: sanitizeDiagnosticText(match.description, 240),
    });
  }

  if (catalogFeatures) {
    for (const feat of catalogFeatures) {
      if (matchedCatalogIds.has(feat.id)) continue;
      if (includedSet.has(feat.id) || includedSet.has(feat.key)) continue;
      const isDisabled = feat.status.toUpperCase() !== "ACTIVE";
      rows.push({
        id: feat.id,
        key: feat.key,
        name: feat.name,
        moduleId: feat.moduleId ?? null,
        status: feat.status,
        association: isDisabled ? "disabled_in_catalog" : "not_included",
        description: sanitizeDiagnosticText(feat.description, 240),
      });
    }
  }

  return rows.sort((a, b) => a.key.localeCompare(b.key));
}

export function resolvePlanModuleAssociations(params: {
  includedModuleIds: readonly string[];
  optionalAddOnModuleIds: readonly string[];
  catalogModules: readonly BillingModuleCatalogItemDto[] | null;
}): PlanCatalogModuleItem[] {
  const { includedModuleIds, optionalAddOnModuleIds, catalogModules } = params;
  const addonSet = new Set(optionalAddOnModuleIds);
  const catalogById = new Map<string, BillingModuleCatalogItemDto>();
  if (catalogModules) {
    for (const mod of catalogModules) {
      catalogById.set(mod.id, mod);
    }
  }

  const rows: PlanCatalogModuleItem[] = [];
  const handled = new Set<string>();

  for (const modId of includedModuleIds) {
    if (handled.has(modId)) continue;
    handled.add(modId);
    const match = catalogById.get(modId);
    if (!match) {
      rows.push({
        id: modId,
        code: modId,
        name: modId,
        category: "UNCATALOGUED",
        isActive: null,
        association: "uncatalogued",
      });
      continue;
    }
    const isActive = match.isActive ?? match.isGloballyEnabled ?? true;
    rows.push({
      id: match.id,
      code: match.code,
      name: match.name,
      category: match.category,
      isActive,
      association: isActive ? "included" : "included_inactive",
    });
  }

  for (const modId of optionalAddOnModuleIds) {
    if (handled.has(modId)) continue;
    handled.add(modId);
    const match = catalogById.get(modId);
    rows.push({
      id: modId,
      code: match?.code ?? modId,
      name: match?.name ?? modId,
      category: match?.category ?? "UNCATALOGUED",
      isActive: match ? match.isActive ?? match.isGloballyEnabled ?? true : null,
      association: match ? "optional_addon" : "uncatalogued",
    });
  }

  // Note: When `catalogModules` is large (e.g., 398 modules), we still include
  // explicitly disabled catalog modules not in the plan so operators can
  // distinguish disabled from merely unavailable.
  if (catalogModules) {
    for (const mod of catalogModules) {
      if (handled.has(mod.id) || addonSet.has(mod.id)) continue;
      const isActive = mod.isActive ?? mod.isGloballyEnabled ?? true;
      if (!isActive) {
        rows.push({
          id: mod.id,
          code: mod.code,
          name: mod.name,
          category: mod.category,
          isActive: false,
          association: "disabled_in_catalog",
        });
      }
    }
  }

  return rows.sort((a, b) => a.id.localeCompare(b.id));
}

export function mapPlanDetailViewModel(params: {
  requestedPlanId: string;
  plan: BillingDashboardPlanDto;
  compareEntry?: BillingPlanComparisonEntryDto;
  versions: readonly BillingPlanVersionDto[];
  addons: readonly BillingAddonDto[];
  catalogFeatures: readonly BillingFeatureCatalogItemDto[] | null;
  catalogModules: readonly BillingModuleCatalogItemDto[] | null;
  subscriptionCountsMap: Map<string, PlanSubscriptionCountSummary> | null;
}): PlanDetailViewModel {
  const resolution = resolveCanonicalPlatformPlanId(params.requestedPlanId);
  const includedFeatureIds =
    params.compareEntry?.includedFeatureKeys ??
    params.versions[0]?.includedFeatureIds ??
    [];

  const eligibleAddons = params.addons
    .filter(
      (addon) =>
        addon.eligiblePlanIds.length === 0 ||
        addon.eligiblePlanIds.includes(params.plan.id)
    )
    .map((addon) => ({
      id: addon.id,
      code: addon.code,
      name: addon.name,
      description: sanitizeDiagnosticText(addon.description, 240),
      pricingModel: addon.pricingModel,
      billingCycle: addon.billingCycle,
      unitPrice: formatBillingAmountParts(addon.unitPriceMinor, addon.currency),
      isActive: addon.isActive,
    }));

  return {
    requestedPlanId: params.requestedPlanId,
    canonicalPlanId: params.plan.id,
    isDeprecatedAlias: resolution.isDeprecatedAlias,
    deprecationNote: resolution.deprecationNote ?? null,
    plan: mapPlanCardViewModel(
      params.plan,
      params.compareEntry,
      params.subscriptionCountsMap
    ),
    highlights: extractSafeHighlights(params.plan.comparisonHighlights),
    features: resolvePlanFeatureAssociations({
      includedFeatureIds,
      catalogFeatures: params.catalogFeatures,
    }),
    featuresCatalogAvailable: params.catalogFeatures !== null,
    modules: resolvePlanModuleAssociations({
      includedModuleIds: params.plan.includedModuleIds,
      optionalAddOnModuleIds: params.plan.optionalAddOnModuleIds,
      catalogModules: params.catalogModules,
    }),
    modulesCatalogAvailable: params.catalogModules !== null,
    versions: params.versions.map((v) => ({
      id: v.id,
      version: v.version,
      effectiveFrom: v.effectiveFrom,
      currency: v.currency,
      monthly: formatBillingAmountParts(v.monthlyPriceMinor, v.currency),
      quarterly: formatBillingAmountParts(v.quarterlyPriceMinor, v.currency),
      termly: formatBillingAmountParts(v.termlyPriceMinor, v.currency),
      annual: formatBillingAmountParts(v.annualPriceMinor, v.currency),
      trialDays: v.trialDays,
      graceDays: v.graceDays,
      maxUsers: formatPlanLimit(v.maxUsers),
      maxStudents: formatPlanLimit(v.maxStudents),
      maxCampuses: formatPlanLimit(v.maxCampuses),
      maxStorageGb: formatPlanLimit(v.maxStorageGb, "GB"),
      includedModuleCount: v.includedModuleIds.length,
      includedFeatureCount: v.includedFeatureIds.length,
    })),
    eligibleAddons,
  };
}

// ─── Workstream D: Discount Codes Read-Only View Models ──────────────────────

export type DiscountLifecycleState =
  | "ACTIVE"
  | "SCHEDULED"
  | "EXPIRED"
  | "EXHAUSTED"
  | "INACTIVE";

export interface DiscountRowViewModel {
  id: string;
  code: string;
  name: string;
  discountType: BillingDiscountCodeDto["discountType"];
  valueLabel: string;
  currency: string | null;
  fixedAmount: FormattedBillingAmount | null;
  percentageBasisPoints: number | null;
  applicablePlanIds: string[];
  appliesToAllPlans: boolean;
  maxRedemptions: number | null;
  redemptionsCount: number;
  validFrom: string | null;
  validUntil: string | null;
  isActive: boolean;
  lifecycleState: DiscountLifecycleState;
  statusDisplay: BillingStatusDisplay;
  createdAt: string;
  updatedAt: string;
}

export function formatDiscountPercentageBps(basisPoints: number): string {
  if (
    !Number.isFinite(basisPoints) ||
    basisPoints < 0 ||
    basisPoints > 10000
  ) {
    return "Invalid rate";
  }
  const pct = basisPoints / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(2).replace(/0$/, "")}% off`;
}

export function classifyDiscountLifecycle(
  dto: Pick<
    BillingDiscountCodeDto,
    "isActive" | "maxRedemptions" | "redemptionsCount" | "validFrom" | "validUntil"
  >,
  nowMs = Date.now()
): { state: DiscountLifecycleState; display: BillingStatusDisplay } {
  if (!dto.isActive) {
    return {
      state: "INACTIVE",
      display: {
        code: "INACTIVE",
        label: "Inactive",
        variant: "neutral",
        description: "Discount code is disabled.",
      },
    };
  }
  if (
    dto.maxRedemptions !== null &&
    dto.redemptionsCount >= dto.maxRedemptions
  ) {
    return {
      state: "EXHAUSTED",
      display: {
        code: "EXHAUSTED",
        label: "Limit Reached",
        variant: "warning",
        description: "Redemption count has reached maxRedemptions.",
      },
    };
  }
  if (dto.validUntil !== null) {
    const untilMs = Date.parse(dto.validUntil);
    if (!Number.isNaN(untilMs) && nowMs > untilMs) {
      return {
        state: "EXPIRED",
        display: {
          code: "EXPIRED",
          label: "Expired",
          variant: "error",
          description: "Discount validity end date has passed.",
        },
      };
    }
  }
  if (dto.validFrom !== null) {
    const fromMs = Date.parse(dto.validFrom);
    if (!Number.isNaN(fromMs) && nowMs < fromMs) {
      return {
        state: "SCHEDULED",
        display: {
          code: "SCHEDULED",
          label: "Scheduled",
          variant: "info",
          description: "Discount validity start date is in the future.",
        },
      };
    }
  }
  return {
    state: "ACTIVE",
    display: {
      code: "ACTIVE",
      label: "Active",
      variant: "success",
      description: "Discount code is currently eligible by date and redemption count.",
    },
  };
}

/**
 * Maps `GET /api/platform/v1/billing/discounts` strictly read-only.
 * Omits `createdBy` operator UUID and sanitizes promotion names.
 */
export function mapDiscountItem(
  dto: BillingDiscountCodeDto,
  nowMs = Date.now()
): DiscountRowViewModel {
  const lifecycle = classifyDiscountLifecycle(dto, nowMs);
  const isPercentage = dto.discountType === "PERCENTAGE";
  const fixedAmount = !isPercentage
    ? formatBillingAmountParts(dto.amount, dto.currency)
    : null;

  const valueLabel = isPercentage
    ? formatDiscountPercentageBps(dto.amount)
    : fixedAmount && fixedAmount.isAvailable
    ? `${fixedAmount.formatted} off`
    : "Currency missing";

  return {
    id: dto.id,
    code: dto.code,
    name: sanitizeDiagnosticText(dto.name, 200) ?? dto.code,
    discountType: dto.discountType,
    valueLabel,
    currency: dto.currency,
    fixedAmount,
    percentageBasisPoints: isPercentage ? dto.amount : null,
    applicablePlanIds: [...dto.applicablePlanIds],
    appliesToAllPlans: dto.applicablePlanIds.length === 0,
    maxRedemptions: dto.maxRedemptions,
    redemptionsCount: dto.redemptionsCount,
    validFrom: dto.validFrom,
    validUntil: dto.validUntil,
    isActive: dto.isActive,
    lifecycleState: lifecycle.state,
    statusDisplay: lifecycle.display,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

export function summarizeDiscountsCounts(rows: readonly DiscountRowViewModel[]) {
  const byCurrency = new Map<string, number>();
  let active = 0;
  let scheduled = 0;
  let expired = 0;
  let exhausted = 0;
  let inactive = 0;
  let percentageCount = 0;
  let fixedCount = 0;

  for (const row of rows) {
    if (row.lifecycleState === "ACTIVE") active += 1;
    else if (row.lifecycleState === "SCHEDULED") scheduled += 1;
    else if (row.lifecycleState === "EXPIRED") expired += 1;
    else if (row.lifecycleState === "EXHAUSTED") exhausted += 1;
    else inactive += 1;

    if (row.discountType === "PERCENTAGE") {
      percentageCount += 1;
    } else {
      fixedCount += 1;
      const key = row.currency ?? "UNSPECIFIED";
      byCurrency.set(key, (byCurrency.get(key) ?? 0) + 1);
    }
  }

  return {
    total: rows.length,
    active,
    scheduled,
    expired,
    exhausted,
    inactive,
    percentageCount,
    fixedCount,
    fixedByCurrency: Array.from(byCurrency.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, count]) => ({ currency, count })),
  };
}

// ─── Workstream E: Renewal Monitoring Read-Only View Models ──────────────────

export interface RenewalSubscriptionRowViewModel {
  tenantId: string;
  organizationName: string;
  organizationSlug: string;
  organizationLifecycleStatus: string;
  planId: string;
  billingCycle: string;
  currency: string;
  unitPrice: FormattedBillingAmount;
  effectiveStatus: string | null;
  statusDisplay: BillingStatusDisplay;
  autoRenew: boolean;
  cancelAtPeriodEnd: boolean;
  cancellationRequestedAt: string | null;
  cancellationReason: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  graceEndsAt: string | null;
  lastInvoicedPeriodEnd: string | null;
  paymentFailureCount: number;
  lastPaymentFailedAt: string | null;
  updatedAt: string;
}

/**
 * Maps `GET /api/platform/v1/subscriptions` items for renewal monitoring.
 * Strictly displays backend-stored timestamps — NEVER infers next renewal
 * dates from plan intervals or local reference clocks.
 */
export function mapRenewalSubscriptionRow(
  dto: BillingSubscriptionListItemDto
): RenewalSubscriptionRowViewModel {
  return {
    tenantId: dto.profile.tenantId,
    organizationName: dto.organizationName,
    organizationSlug: dto.organizationSlug,
    organizationLifecycleStatus: dto.organizationLifecycleStatus,
    planId: dto.profile.planId,
    billingCycle: dto.profile.billingCycle,
    currency: dto.profile.currency,
    unitPrice: formatBillingAmountParts(
      dto.profile.unitPriceMinor,
      dto.profile.currency
    ),
    effectiveStatus: dto.effectiveStatus,
    statusDisplay: classifySubscriptionEffectiveStatus(dto.effectiveStatus),
    autoRenew: dto.profile.autoRenew,
    cancelAtPeriodEnd: dto.profile.cancelAtPeriodEnd,
    cancellationRequestedAt: dto.profile.cancellationRequestedAt,
    cancellationReason: sanitizeDiagnosticText(
      dto.profile.cancellationReason,
      240
    ),
    currentPeriodStart: dto.profile.currentPeriodStart,
    currentPeriodEnd: dto.profile.currentPeriodEnd,
    trialEndsAt: dto.profile.trialEndsAt,
    graceEndsAt: dto.profile.graceEndsAt,
    lastInvoicedPeriodEnd: dto.profile.lastInvoicedPeriodEnd,
    paymentFailureCount: dto.profile.paymentFailureCount,
    lastPaymentFailedAt: dto.profile.lastPaymentFailedAt,
    updatedAt: dto.profile.updatedAt,
  };
}

// ─── Workstream F: Organization Subscription Boundary & History Helpers ──────

export function isTenantBoundaryMatch(
  expectedTenantId: string,
  actualTenantId: string | null | undefined
): boolean {
  if (!expectedTenantId || !actualTenantId) return false;
  return expectedTenantId.trim().toLowerCase() === actualTenantId.trim().toLowerCase();
}

export interface OrganizationHistoryRowViewModel {
  id: string;
  eventType: string;
  previousPlanId: string | null;
  newPlanId: string | null;
  previousStatus: string | null;
  newStatus: string | null;
  prorationCreditMinor: number;
  prorationChargeMinor: number;
  reason: string | null;
  actorType: string;
  createdAt: string;
}

/**
 * Sanitizes full history entries from `GET /api/platform/v1/subscriptions/:tenantId/history`.
 * Intentionally omits `metadata`, `actorId`, and `correlationId`.
 * Leaves proration minor units labeled raw (since `platform_subscription_history`
 * has no currency column).
 */
export function mapOrganizationHistoryEntry(
  entry: BillingSubscriptionHistoryEntryDto
): OrganizationHistoryRowViewModel {
  return {
    id: entry.id,
    eventType: entry.eventType,
    previousPlanId: entry.previousPlanId,
    newPlanId: entry.newPlanId,
    previousStatus: entry.previousStatus,
    newStatus: entry.newStatus,
    prorationCreditMinor: entry.prorationCreditMinor,
    prorationChargeMinor: entry.prorationChargeMinor,
    reason: sanitizeDiagnosticText(entry.reason, 400),
    actorType: entry.actorType,
    createdAt: entry.createdAt,
  };
}

export function extractEnabledDisabledEntitlementFlags(params: {
  enabledModules: Record<string, boolean>;
  disabledModules: Record<string, boolean>;
  featureFlags: Record<string, boolean>;
}): {
  enabledModules: string[];
  disabledModules: string[];
  enabledFeatures: string[];
  disabledFeatures: string[];
} {
  const enabledModules = Object.entries(params.enabledModules)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key)
    .sort();
  const disabledModules = Array.from(
    new Set([
      ...Object.entries(params.disabledModules)
        .filter(([, disabled]) => disabled)
        .map(([key]) => key),
      ...Object.entries(params.enabledModules)
        .filter(([, enabled]) => !enabled)
        .map(([key]) => key),
    ])
  ).sort();
  const enabledFeatures = Object.entries(params.featureFlags)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key)
    .sort();
  const disabledFeatures = Object.entries(params.featureFlags)
    .filter(([, enabled]) => !enabled)
    .map(([key]) => key)
    .sort();

  return {
    enabledModules,
    disabledModules,
    enabledFeatures,
    disabledFeatures,
  };
}
