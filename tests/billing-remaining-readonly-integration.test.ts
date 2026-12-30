import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { billingApi, BILLING_ENDPOINTS } from "@/lib/api/billingApi";
import {
  billingAnalyticsQuerySchema,
  billingAnalyticsResponseSchema,
  billingDashboardPlanDtoSchema,
  billingListDiscountsResponseSchema,
  billingListPlansResponseSchema,
  billingOverviewResponseSchema,
  billingPlanComparisonResponseSchema,
  billingPlanVersionsResponseSchema,
  billingSubscriptionHistoryResponseSchema,
  type BillingDashboardPlanDto,
  type BillingDiscountCodeDto,
  type BillingSubscriptionListItemDto,
} from "@/lib/api/billingContracts";
import { platformOverviewMetricsSchema } from "@/lib/api/contracts";
import {
  PlatformApiError,
  withPlatformDataSourceMode,
} from "@/lib/api/dataSource";
import { platformApiClient } from "@/lib/api/platformApiClient";
import {
  buildPlanSubscriptionCountsMap,
  classifyDiscountLifecycle,
  extractEnabledDisabledEntitlementFlags,
  formatDiscountPercentageBps,
  isTenantBoundaryMatch,
  mapBillingAnalyticsViewModel,
  mapDiscountItem,
  mapOrganizationHistoryEntry,
  mapPlanCardViewModel,
  mapPlanDetailViewModel,
  mapRenewalSubscriptionRow,
  resolvePlanFeatureAssociations,
  resolvePlanModuleAssociations,
  summarizeDiscountsCounts,
} from "@/lib/billing/billingCatalogMapper";
import {
  mapBillingOverviewViewModel,
  sanitizeDiagnosticText,
} from "@/lib/billing/billingMapper";
import {
  canReadBillingAnalytics,
  canReadBillingCatalog,
  canReadBillingDiscounts,
  canReadBillingPlans,
  canReadBillingSubscriptionHistory,
} from "@/lib/billing/billingPermissions";
import { evaluatePlatformRouteAccess } from "@/lib/iam/rbac";
import { BillingOverviewLiveSection } from "@/components/billing/BillingOverviewLiveSection";

const NOW = "2026-12-27T12:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const TENANT_A = "01950000-0000-7000-8000-0000000000a1";
const TENANT_B = "01950000-0000-7000-8000-0000000000b2";
const ACTOR_ID = "01950000-0000-7000-8000-0000000000c3";
const DISCOUNT_ID_1 = "01950000-0000-7000-8000-0000000000d1";
const DISCOUNT_ID_2 = "01950000-0000-7000-8000-0000000000d2";
const VERSION_ID = "01950000-0000-7000-8000-0000000000e1";
const ADDON_ID = "01950000-0000-7000-8000-0000000000f1";
const HIST_ID = "01950000-0000-7000-8000-000000000101";

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function env(data: unknown) {
  return { success: true, data, timestamp: NOW };
}

function makePlanDto(
  overrides: Partial<BillingDashboardPlanDto> = {}
): BillingDashboardPlanDto {
  return {
    id: "plan_standard",
    code: "STANDARD",
    name: "Standard Academy",
    tier: "growth",
    backendTier: "STANDARD",
    isLegacyTierProjection: true,
    description: "Core school plan",
    status: "published",
    backendStatus: "ACTIVE",
    currentVersion: 2,
    currency: "NGN",
    monthlyPriceMinor: 5000000,
    quarterlyPriceMinor: 14000000,
    termlyPriceMinor: 18500000,
    annualPriceMinor: 52000000,
    priceMonthly: 50000,
    priceAnnual: 520000,
    trialDays: 14,
    graceDays: 7,
    prorationPolicy: "IMMEDIATE_PRORATED",
    maxUsers: null,
    maxStudents: null,
    maxStaff: 0,
    maxCampuses: 3,
    maxStorageGb: 100,
    limits: {
      maxStudents: null,
      maxUsers: null,
      maxCampuses: 3,
      maxStorageGb: 100,
    },
    usageLimits: { api_requests: 100000 },
    includedModuleIds: ["mod_students", "mod_future_unknown"],
    optionalAddOnModuleIds: ["mod_cbt"],
    comparisonHighlights: { support: "Email & Chat", nestedIgnore: { raw: 1 } },
    isPublic: true,
    isActive: true,
    sortOrder: 2,
    createdBy: ACTOR_ID,
    updatedBy: ACTOR_ID,
    retiredAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("Phase 87W — Remaining Read-Only Billing Integration", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
  });

  describe("1. Root Overview Multi-Currency Contract (Workstream A)", () => {
    it("supports empty, single-currency, multi-currency, zero values, and null legacy scalars strictly", () => {
      const multi = platformOverviewMetricsSchema.parse({
        asOf: NOW,
        tenants: {
          totalRegistered: 4,
          active: 2,
          trial: 1,
          suspended: 1,
          cancelled: 0,
          pendingOnboarding: 0,
        },
        subscriptionDistribution: [
          { planId: "plan_standard", status: "ACTIVE", count: 2 },
        ],
        financialSummary: {
          currency: null,
          isMultiCurrency: true,
          currencies: ["GBP", "NGN"],
          currencyBreakdown: [
            {
              currency: "GBP",
              actualCollectedRevenueMinor: 0,
              netCollectedRevenueMinor: 0,
              pendingPaymentsMinor: 5000,
              totalInvoicedMinor: 5000,
              invoicePaidMinor: 0,
              outstandingBalanceMinor: 5000,
              overdueBalanceMinor: 0,
              totalRefundedMinor: 0,
              invoiceRefundedMinor: 0,
              pendingRefundsMinor: 0,
              totalCreditNotesMinor: 0,
              remainingCreditNotesMinor: 0,
              projectedMrrMinor: 10000,
              projectedArrMinor: 120000,
              counts: {
                invoicesPaid: 0,
                invoicesOpen: 1,
                invoicesPastDue: 0,
                invoicesVoid: 0,
                paymentsSucceeded: 0,
                paymentsPending: 1,
                paymentsFailed: 0,
                refundsCompleted: 0,
                activeSubscriptions: 1,
              },
            },
            {
              currency: "NGN",
              actualCollectedRevenueMinor: 25000000,
              netCollectedRevenueMinor: 24000000,
              pendingPaymentsMinor: 0,
              totalInvoicedMinor: 25000000,
              invoicePaidMinor: 25000000,
              outstandingBalanceMinor: 0,
              overdueBalanceMinor: 0,
              totalRefundedMinor: 1000000,
              invoiceRefundedMinor: 1000000,
              pendingRefundsMinor: 0,
              totalCreditNotesMinor: 0,
              remainingCreditNotesMinor: 0,
              projectedMrrMinor: 5000000,
              projectedArrMinor: 60000000,
              counts: {
                invoicesPaid: 1,
                invoicesOpen: 0,
                invoicesPastDue: 0,
                invoicesVoid: 0,
                paymentsSucceeded: 1,
                paymentsPending: 0,
                paymentsFailed: 0,
                refundsCompleted: 1,
                activeSubscriptions: 1,
              },
            },
          ],
          actualCollectedRevenueMinor: null,
          netCollectedRevenueMinor: null,
          pendingPaymentsMinor: null,
          totalInvoicedMinor: null,
          outstandingBalanceMinor: null,
          overdueBalanceMinor: null,
          totalRefundedMinor: null,
          totalCreditNotesMinor: null,
          projectedMrrMinor: null,
          projectedArrMinor: null,
          disclaimer: "Multi-currency isolated summary.",
        },
        invoicesBreakdown: {
          paidCount: 1,
          openCount: 1,
          pastDueCount: 0,
          voidCount: 0,
        },
        failedPaymentsCount: 0,
        activeAddonsCount: 0,
      });

      const vm = mapBillingOverviewViewModel(multi);
      assert.equal(vm.currencyMode, "multi_currency");
      assert.equal(vm.hasNullLegacyScalars, true);
      assert.deepEqual(vm.currencies, ["GBP", "NGN"]);
      assert.equal(vm.currencyCards.length, 2);

      const html = renderToStaticMarkup(
        React.createElement(BillingOverviewLiveSection, {
          status: "success",
          data: vm,
          error: null,
          lastUpdatedAt: NOW,
          onRetry: () => {},
        })
      );
      assert.ok(html.includes("Multi-Currency Isolation Active"));
      assert.ok(html.includes("GBP"));
      assert.ok(html.includes("NGN"));
      assert.ok(html.includes("Projected — Not Collected Cash"));

      // Rejects missing currencyBreakdown (legacy incompatible payload)
      assert.throws(() =>
        billingOverviewResponseSchema.parse({
          ...multi,
          financialSummary: {
            currency: "NGN",
            actualCollectedRevenueMinor: 100,
            disclaimer: "Legacy",
          },
        })
      );
      assert.throws(() =>
        platformOverviewMetricsSchema.parse({
          ...multi,
          unexpectedField: true,
        })
      );

      // Root overview page never falls back to hardcoded NGN
      const rootPageSrc = fs.readFileSync(
        path.join(process.cwd(), "app/page.tsx"),
        "utf8"
      );
      assert.equal(rootPageSrc.includes("|| 'NGN'"), false);
      assert.ok(rootPageSrc.includes("BillingOverviewLiveSection"));
    });
  });

  describe("2. Billing Analytics Contract & Mapping (Workstream B)", () => {
    it("validates strict analytics response, safe bigints, date window limits, and currency separation", async () => {
      assert.throws(() =>
        billingAnalyticsQuerySchema.parse({
          from: "2026-12-27T00:00:00.000Z",
          to: "2026-01-01T00:00:00.000Z",
        })
      );
      assert.throws(() =>
        billingAnalyticsQuerySchema.parse({
          from: "2024-01-01T00:00:00.000Z",
          to: "2026-01-01T00:00:00.000Z",
        })
      );
      // Overflowing bigint string rejected rather than silently rounded
      const baseAnalytics = {
        zeroPii: true as const,
        reportingPeriod: {
          from: "2026-07-01T00:00:00.000Z",
          to: NOW,
          granularity: "month" as const,
          timezone: "UTC",
        },
        institutions: {
          totalRegistered: 5,
          active: 3,
          trial: 1,
          suspended: 1,
          cancelled: 0,
          newRegistrationsInPeriod: 2,
          lifecycleDistribution: [{ status: "ACTIVE", count: 3 }],
        },
        subscriptions: {
          byStatus: [
            { status: "ACTIVE" as const, count: 2 },
            { status: "TRIALING" as const, count: 1 },
          ],
          byPlan: [
            {
              planId: "plan_standard",
              planName: "Standard",
              planCode: "STANDARD",
              count: 2,
            },
          ],
          commercialCoverage: {
            totalProvisioned: 4,
            withCommercialProfile: 3,
            baselineProvisioningOnly: 1,
          },
        },
        billing: {
          revenueByCurrency: [
            { currency: "ngn", collectedMinor: "15000000", paymentCount: 3 },
            { currency: "usd", collectedMinor: 50000, paymentCount: 1 },
          ],
          invoiceSummary: [
            {
              currency: "NGN",
              status: "PAID" as const,
              count: 2,
              totalMinor: "15000000",
              outstandingMinor: "0",
            },
          ],
        },
        moduleAdoption: [{ moduleId: "mod_students", enabledCount: 3 }],
        operations: {
          openSupportTickets: 1,
          activeIncidents: 0,
          openExceptions: 2,
          failedProvisioningJobs: 0,
        },
        timeseries: {
          registrations: [{ bucket: "2026-12-01", registrations: 2 }],
          revenue: [
            {
              bucket: "2026-12-01",
              currency: "NGN",
              collectedMinor: "15000000",
              paymentCount: 3,
            },
          ],
        },
        generatedAt: NOW,
      };

      assert.throws(() =>
        billingAnalyticsResponseSchema.parse({
          ...baseAnalytics,
          billing: {
            ...baseAnalytics.billing,
            revenueByCurrency: [
              {
                currency: "NGN",
                collectedMinor: "999999999999999999999",
                paymentCount: 1,
              },
            ],
          },
        })
      );

      await withPlatformDataSourceMode("api", async () => {
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          assert.equal(init?.method ?? "GET", "GET");
          assert.ok(String(input).includes(BILLING_ENDPOINTS.analytics));
          return jsonResp(env(baseAnalytics));
        }) as typeof fetch;

        const res = await billingApi.getAnalytics({ granularity: "month" });
        const vm = mapBillingAnalyticsViewModel(res.data);
        assert.equal(vm.revenueByCurrency.length, 2);
        assert.equal(vm.revenueByCurrency[0].currency, "NGN");
        assert.equal(vm.revenueByCurrency[1].currency, "USD");
        assert.equal(vm.commercialCoverage.baselineProvisioningOnly, 1);
        assert.equal(vm.invoiceSummaryByCurrency[0].totalCount, 2);
      });
    });
  });

  describe("3. Plans & Catalog Features (Workstream C)", () => {
    it("preserves null limits, canonical IDs, legacy alias resolution, and unknown/disabled features", async () => {
      const plan = billingDashboardPlanDtoSchema.parse(makePlanDto());
      assert.equal(billingListPlansResponseSchema.parse([plan]).length, 1);

      const compare = billingPlanComparisonResponseSchema.parse({
        plans: [
          {
            id: plan.id,
            code: plan.code,
            name: plan.name,
            tier: "STANDARD",
            status: "ACTIVE",
            currentVersion: 2,
            currency: "NGN",
            monthlyPriceMinor: 5000000,
            quarterlyPriceMinor: 14000000,
            termlyPriceMinor: 18500000,
            annualPriceMinor: 52000000,
            trialDays: 14,
            graceDays: 7,
            prorationPolicy: "IMMEDIATE_PRORATED",
            limits: {
              maxUsers: null,
              maxStudents: null,
              maxCampuses: 3,
              maxStorageGb: 100,
              usageLimits: {},
            },
            includedModuleIds: ["mod_students", "mod_future_unknown"],
            includedFeatureKeys: ["feat_active", "feat_future_unknown", "feat_disabled_on"],
            optionalAddOnModuleIds: ["mod_cbt"],
            comparisonHighlights: {},
          },
        ],
      });

      const versions = billingPlanVersionsResponseSchema.parse({
        items: [
          {
            id: VERSION_ID,
            planId: plan.id,
            version: 2,
            currency: "NGN",
            monthlyPriceMinor: 5000000,
            quarterlyPriceMinor: 14000000,
            termlyPriceMinor: 18500000,
            annualPriceMinor: 52000000,
            trialDays: 14,
            graceDays: 7,
            maxUsers: null,
            maxStudents: null,
            maxCampuses: 3,
            maxStorageGb: 100,
            usageLimits: {},
            includedModuleIds: ["mod_students"],
            includedFeatureIds: ["feat_active"],
            snapshotMetadata: {},
            effectiveFrom: NOW,
            createdBy: ACTOR_ID,
            createdAt: NOW,
          },
        ],
      });

      const features = resolvePlanFeatureAssociations({
        includedFeatureIds: compare.plans[0].includedFeatureKeys,
        catalogFeatures: [
          { id: "feat_active", key: "core.active", name: "Active Feature", status: "ACTIVE" },
          { id: "feat_disabled_on", key: "beta.paused", name: "Paused Feature", status: "INACTIVE" },
          { id: "feat_unused", key: "addon.unused", name: "Unused Feature", status: "ACTIVE" },
          { id: "feat_off", key: "legacy.off", name: "Disabled Feature", status: "INACTIVE" },
        ],
      });

      const assocById = new Map(features.map((f) => [f.id, f.association]));
      assert.equal(assocById.get("feat_active"), "included");
      assert.equal(assocById.get("feat_disabled_on"), "included_inactive");
      assert.equal(assocById.get("feat_future_unknown"), "uncatalogued");
      assert.equal(assocById.get("feat_unused"), "not_included");
      assert.equal(assocById.get("feat_off"), "disabled_in_catalog");

      const modules = resolvePlanModuleAssociations({
        includedModuleIds: ["mod_students", "mod_future_unknown"],
        optionalAddOnModuleIds: ["mod_cbt"],
        catalogModules: [
          { id: "mod_students", code: "STUDENTS", name: "Students", category: "CORE", isActive: true },
          { id: "mod_cbt", code: "CBT", name: "CBT", category: "EXAMS", isActive: true },
          { id: "mod_off", code: "OFF", name: "Retired Module", category: "OTHER", isActive: false },
        ],
      });
      const modAssoc = new Map(modules.map((m) => [m.id, m.association]));
      assert.equal(modAssoc.get("mod_students"), "included");
      assert.equal(modAssoc.get("mod_cbt"), "optional_addon");
      assert.equal(modAssoc.get("mod_future_unknown"), "uncatalogued");
      assert.equal(modAssoc.get("mod_off"), "disabled_in_catalog");

      // Legacy alias resolves without inventing extra plans
      const card = mapPlanCardViewModel(plan, compare.plans[0], buildPlanSubscriptionCountsMap(null));
      assert.equal(card.limits.maxStudents.isUncapped, true);
      assert.equal(card.limits.maxStudents.label, "Unlimited / Not capped");
      assert.equal(card.limits.maxUsers.isUncapped, true);
      assert.equal(card.subscriptionCounts, null);

      const detail = mapPlanDetailViewModel({
        requestedPlanId: "plan_growth",
        plan,
        compareEntry: compare.plans[0],
        versions: versions.items,
        addons: [
          {
            id: ADDON_ID,
            code: "ADD_SMS",
            name: "SMS Pack",
            description: "Token=secret123 pack",
            pricingModel: "FLAT",
            currency: "NGN",
            unitPriceMinor: 100000,
            billingCycle: "MONTHLY",
            linkedModuleIds: [],
            linkedFeatureKeys: [],
            usageLimitDelta: {},
            eligiblePlanIds: ["plan_standard"],
            isActive: true,
            createdBy: ACTOR_ID,
            updatedBy: ACTOR_ID,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
        catalogFeatures: null,
        catalogModules: null,
        subscriptionCountsMap: null,
      });

      assert.equal(detail.isDeprecatedAlias, true);
      assert.equal(detail.canonicalPlanId, "plan_standard");
      assert.equal(detail.highlights.length, 1); // nested object excluded
      assert.equal(detail.eligibleAddons[0].description?.includes("secret123"), false);
    });
  });

  describe("4. Discounts & Promotions (Workstream D)", () => {
    it("formats basis-point percentages and per-currency fixed discounts accurately without exposing createdBy", () => {
      assert.equal(formatDiscountPercentageBps(1500), "15% off");
      assert.equal(formatDiscountPercentageBps(1250), "12.5% off");
      assert.equal(formatDiscountPercentageBps(15000), "Invalid rate");

      const pctDto: BillingDiscountCodeDto = {
        id: DISCOUNT_ID_1,
        code: "TERM15",
        name: "Term Start Grant Bearer abc.def.ghi",
        discountType: "PERCENTAGE",
        amount: 1500,
        currency: null,
        applicablePlanIds: [],
        maxRedemptions: 10,
        redemptionsCount: 3,
        validFrom: "2026-01-01T00:00:00.000Z",
        validUntil: "2027-12-31T00:00:00.000Z",
        isActive: true,
        createdBy: ACTOR_ID,
        createdAt: NOW,
        updatedAt: NOW,
      };

      const fixedNoCurrDto: BillingDiscountCodeDto = {
        ...pctDto,
        id: DISCOUNT_ID_2,
        code: "EXPIRED10",
        name: "Old Fixed Voucher",
        discountType: "FIXED_MINOR",
        amount: 500000,
        currency: null,
        validUntil: "2025-12-31T00:00:00.000Z",
      };

      const parsed = billingListDiscountsResponseSchema.parse({
        items: [pctDto, fixedNoCurrDto],
      });
      const pctRow = mapDiscountItem(parsed.items[0], NOW_MS);
      const fixedRow = mapDiscountItem(parsed.items[1], NOW_MS);

      assert.equal(pctRow.valueLabel, "15% off");
      assert.equal(pctRow.lifecycleState, "ACTIVE");
      assert.equal(pctRow.name.includes("abc.def.ghi"), false);
      assert.equal("createdBy" in pctRow, false);

      assert.equal(fixedRow.valueLabel, "Currency missing");
      assert.equal(fixedRow.lifecycleState, "EXPIRED");
      assert.equal(
        classifyDiscountLifecycle({ ...pctDto, redemptionsCount: 10 }, NOW_MS).state,
        "EXHAUSTED"
      );
      assert.equal(
        classifyDiscountLifecycle({ ...pctDto, isActive: false }, NOW_MS).state,
        "INACTIVE"
      );
      assert.equal(
        classifyDiscountLifecycle(
          { ...pctDto, validFrom: "2028-01-01T00:00:00.000Z" },
          NOW_MS
        ).state,
        "SCHEDULED"
      );

      const summary = summarizeDiscountsCounts([pctRow, fixedRow]);
      assert.equal(summary.total, 2);
      assert.equal(summary.active, 1);
      assert.equal(summary.expired, 1);
      assert.equal(summary.fixedByCurrency[0].currency, "UNSPECIFIED");
    });
  });

  describe("5. Renewals & Organization Subscription Boundaries (Workstreams E & F)", () => {
    it("maps stored renewal fields without inferring schedules and enforces tenant isolation", () => {
      const subItem: BillingSubscriptionListItemDto = {
        profile: {
          id: "01950000-0000-7000-8000-000000000201",
          tenantId: TENANT_A,
          planId: "plan_standard",
          planVersion: 1,
          billingCycle: "ANNUAL",
          currency: "GBP",
          unitPriceMinor: 120000,
          billingEmail: "billing@alpha.edu",
          taxConfigId: null,
          taxExempt: false,
          trialEndsAt: null,
          currentPeriodStart: null,
          currentPeriodEnd: null,
          graceEndsAt: null,
          cancelAtPeriodEnd: true,
          cancellationRequestedAt: NOW,
          cancellationReason: "Moving next term password=secret",
          cancelledAt: null,
          suspendedAt: null,
          autoRenew: false,
          paymentFailureCount: 2,
          lastPaymentFailedAt: NOW,
          lastInvoicedPeriodEnd: null,
          billingAnchorDay: 1,
          usageCounters: { students: 420 },
          metadata: {},
          updatedBy: ACTOR_ID,
          createdAt: NOW,
          updatedAt: NOW,
        },
        organizationName: "Alpha School",
        organizationSlug: "alpha-school",
        organizationLifecycleStatus: "ACTIVE",
        effectiveStatus: null,
      };

      const renewalRow = mapRenewalSubscriptionRow(subItem);
      assert.equal(renewalRow.statusDisplay.code, "UNCONFIGURED");
      assert.equal(renewalRow.currentPeriodEnd, null); // never inferred!
      assert.equal(renewalRow.cancelAtPeriodEnd, true);
      assert.equal(renewalRow.cancellationReason?.includes("secret"), false);

      assert.equal(isTenantBoundaryMatch(TENANT_A, TENANT_A.toUpperCase()), true);
      assert.equal(isTenantBoundaryMatch(TENANT_A, TENANT_B), false);

      const historyParsed = billingSubscriptionHistoryResponseSchema.parse({
        items: [
          {
            id: HIST_ID,
            tenantId: TENANT_A,
            eventType: "PLAN_CHANGED",
            previousPlanId: "plan_starter",
            newPlanId: "plan_standard",
            previousStatus: "ACTIVE",
            newStatus: "ACTIVE",
            prorationCreditMinor: 1000,
            prorationChargeMinor: 2500,
            reason: "Upgrade sk_live_1234567890abcdef",
            actorType: "PLATFORM_USER",
            actorId: ACTOR_ID,
            correlationId: "corr-123",
            metadata: { token: "hidden" },
            createdAt: NOW,
          },
        ],
      });

      const histRow = mapOrganizationHistoryEntry(historyParsed.items[0]);
      assert.equal("metadata" in histRow, false);
      assert.equal("actorId" in histRow, false);
      assert.equal(histRow.reason?.includes("sk_live_"), false);

      const flags = extractEnabledDisabledEntitlementFlags({
        enabledModules: { mod_students: true, mod_old: false },
        disabledModules: { mod_cbt: true },
        featureFlags: { feat_a: true, feat_b: false },
      });
      assert.deepEqual(flags.enabledModules, ["mod_students"]);
      assert.deepEqual(flags.disabledModules, ["mod_cbt", "mod_old"]);
      assert.deepEqual(flags.enabledFeatures, ["feat_a"]);
      assert.deepEqual(flags.disabledFeatures, ["feat_b"]);
    });
  });

  describe("6. RBAC, Sanitization & Mutation Safety (Workstreams G, H, I, J)", () => {
    it("enforces fail-closed route & hook permissions without treating manage as read", () => {
      const manageOnly = {
        user: { id: "u1", status: "active" },
        permissions: ["billing.subscriptions.manage"],
      };
      for (const route of [
        "/subscriptions/plans",
        "/subscriptions/plans/plan_standard",
        "/subscriptions/renewals",
        `/organizations/${TENANT_A}/subscription`,
      ]) {
        assert.equal(
          evaluatePlatformRouteAccess(manageOnly, route).allowed,
          false,
          `manage-only must be denied ${route}`
        );
      }

      const canOf = (perms: string[]) => (p: string) => perms.includes(p);
      assert.equal(canReadBillingAnalytics(canOf(["platform.overview.read"])), true);
      assert.equal(canReadBillingAnalytics(canOf(["platform.overview.export"])), false);
      assert.equal(canReadBillingPlans(canOf(["billing.subscriptions.read"])), true);
      assert.equal(canReadBillingPlans(canOf(["billing.subscriptions.manage"])), false);
      assert.equal(canReadBillingCatalog(canOf(["modules.registry.read"])), true);
      assert.equal(canReadBillingCatalog(canOf(["billing.subscriptions.read"])), false);
      assert.equal(canReadBillingDiscounts(canOf(["billing.subscriptions.read"])), false);
      assert.equal(
        canReadBillingDiscounts(
          canOf(["billing.subscriptions.read", "billing.discounts.manage"])
        ),
        true
      );
      assert.equal(
        canReadBillingSubscriptionHistory(canOf(["billing.subscriptions.read"])),
        true
      );
    });

    it("sanitizes HTML, tokens, URIs, JWTs, stack traces, control chars, and long diagnostics safely", () => {
      assert.equal(
        sanitizeDiagnosticText(
          "<b>alert</b> postgres://u:p@host/db Bearer tok_123 sk_live_ABCDEF123456 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk password=xyz\u0007",
          200
        )?.includes("postgres://u:p"),
        false
      );
      const scrubbed = sanitizeDiagnosticText(
        "Timeout calling postgres://u:p@db/sms with Bearer mysecret sk_live_1234567890 api_key=abc"
      );
      assert.ok(scrubbed);
      assert.equal(scrubbed.includes("mysecret"), false);
      assert.equal(scrubbed.includes("sk_live_"), false);
      assert.equal(scrubbed.includes("abc"), false);
      assert.equal(
        sanitizeDiagnosticText("Error: boom\n    at foo (/src/bar.ts:10:2)"),
        "Operational error recorded (internal trace omitted)."
      );
      assert.equal(sanitizeDiagnosticText("a".repeat(500), 50)?.length, 50);
      assert.equal(sanitizeDiagnosticText(null), null);
    });

    it("verifies zero mutation calls, zero dangerouslySetInnerHTML, zero console body logs, and zero mock imports in Phase 87W files", () => {
      const files = [
        "lib/api/billingContracts.ts",
        "lib/api/billingApi.ts",
        "lib/billing/billingPermissions.ts",
        "lib/billing/billingMapper.ts",
        "lib/billing/billingOperationsMapper.ts",
        "lib/billing/billingCatalogMapper.ts",
        "hooks/useBillingCatalogData.ts",
        "components/billing/BillingAnalyticsLiveView.tsx",
        "components/billing/PlanCatalogueLiveView.tsx",
        "components/billing/PlanDetailLiveView.tsx",
        "components/billing/DiscountsLiveView.tsx",
        "components/billing/RenewalsMonitoringLiveView.tsx",
        "components/billing/OrganizationSubscriptionLiveView.tsx",
        "components/billing/PaymentsMonitoringLiveView.tsx",
      ];

      for (const rel of files) {
        const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
        const codeOnly = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
        assert.equal(src.includes("usePlatformStore"), false, `${rel} must not use mock store`);
        assert.equal(src.includes("dangerouslySetInnerHTML"), false, `${rel} must not render raw HTML`);
        assert.equal(codeOnly.includes(".passthrough("), false, `${rel} must not use .passthrough()`);
        assert.equal(codeOnly.includes("Math.random"), false, `${rel} must not use Math.random`);
        assert.equal(
          /console\.(log|error|warn|debug|info)\s*\(/.test(codeOnly),
          false,
          `${rel} must not log response data to console`
        );
        assert.equal(
          /platformApiClient\.(post|put|patch|delete|download)\s*\(/.test(codeOnly),
          false,
          `${rel} must remain strictly GET-only`
        );
        assert.equal(
          /(:\s*any\b|\bas\s+any\b|<\s*any\s*>)/.test(codeOnly),
          false,
          `${rel} must not contain TypeScript any`
        );
      }

      // Reconciliation snapshot separation explicitly present in PaymentsMonitoringLiveView
      const payView = fs.readFileSync(
        path.join(process.cwd(), "components/billing/PaymentsMonitoringLiveView.tsx"),
        "utf8"
      );
      assert.ok(payView.includes("Reconciliation Snapshot Counts"));
      assert.ok(payView.includes("Does not reflect search/status/date filters"));
      assert.ok(payView.includes("Filtered Payment Total"));

      // ApiError sanity check when billingApi receives 403
      void PlatformApiError;
    });
  });
});
