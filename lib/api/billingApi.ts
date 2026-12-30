/**
 * Phase 87U: Centralized, Strictly Read-Only Billing API Client
 *
 * Reuses the existing authenticated `platformApiClient` exclusively:
 * - Zero duplicate auth or session handling.
 * - Zero `X-Tenant-ID` / `X-Organization-ID` headers.
 * - Strict Zod v4 runtime response validation (no `.passthrough()`).
 * - Zero financial/billing mutations (GET requests only).
 */

import { z } from "zod";
import {
  validateApiResponse,
  validateRequestPayload,
  type PlatformApiResponse,
} from "./contracts";
import {
  platformApiClient,
  type PlatformRequestOptions,
} from "./platformApiClient";
import type { PlatformQueryParams } from "./queryUtils";
import {
  BILLING_LEGACY_LIST_MAX_PAGE_SIZE,
  BILLING_PAYMENTS_MAX_PAGE_SIZE,
  BILLING_PLAN_ID_REGEX,
  BILLING_READ_DEFAULT_PAGE_SIZE,
  billingAddonsResponseSchema,
  billingAnalyticsQuerySchema,
  billingAnalyticsResponseSchema,
  billingFeaturesResponseSchema,
  billingListDiscountsResponseSchema,
  billingListInvoicesQuerySchema,
  billingListInvoicesResponseSchema,
  billingListPaymentsQuerySchema,
  billingListPaymentsResponseSchema,
  billingListPlansQuerySchema,
  billingListPlansResponseSchema,
  billingListSubscriptionsQuerySchema,
  billingListSubscriptionsResponseSchema,
  billingModulesResponseSchema,
  billingOverviewResponseSchema,
  billingInvoiceDetailResponseSchema,
  billingListAdjustmentsQuerySchema,
  billingListAdjustmentsResponseSchema,
  billingListCreditNotesQuerySchema,
  billingListCreditNotesResponseSchema,
  billingListDunningQuerySchema,
  billingListDunningResponseSchema,
  billingListExceptionsQuerySchema,
  billingListExceptionsResponseSchema,
  billingListRefundsQuerySchema,
  billingListRefundsResponseSchema,
  billingListWebhooksQuerySchema,
  billingListWebhooksResponseSchema,
  billingPaymentDetailResponseSchema,
  billingPlanComparisonResponseSchema,
  billingPlanVersionsResponseSchema,
  billingReconciliationQuerySchema,
  billingReconciliationResponseSchema,
  billingSubscriptionHistoryResponseSchema,
  billingTenantSubscriptionDetailResponseSchema,
  type BillingAddonsResponseDto,
  type BillingAnalyticsQuery,
  type BillingAnalyticsResponseDto,
  type BillingDashboardPlanDto,
  type BillingFeatureCatalogItemDto,
  type BillingInvoiceDetailResponseDto,
  type BillingListAdjustmentsQuery,
  type BillingListAdjustmentsResponseDto,
  type BillingListCreditNotesQuery,
  type BillingListCreditNotesResponseDto,
  type BillingListDiscountsResponseDto,
  type BillingListDunningQuery,
  type BillingListDunningResponseDto,
  type BillingListExceptionsQuery,
  type BillingListExceptionsResponseDto,
  type BillingListInvoicesQuery,
  type BillingListInvoicesResponseDto,
  type BillingListPaymentsQuery,
  type BillingListPaymentsResponseDto,
  type BillingListPlansQuery,
  type BillingListRefundsQuery,
  type BillingListRefundsResponseDto,
  type BillingListSubscriptionsQuery,
  type BillingListSubscriptionsResponseDto,
  type BillingListWebhooksQuery,
  type BillingListWebhooksResponseDto,
  type BillingModuleCatalogItemDto,
  type BillingOverviewResponseDto,
  type BillingPaymentDetailResponseDto,
  type BillingPlanComparisonResponseDto,
  type BillingPlanVersionsResponseDto,
  type BillingReconciliationQuery,
  type BillingReconciliationResponseDto,
  type BillingSubscriptionHistoryResponseDto,
  type BillingTenantSubscriptionDetailResponseDto,
} from "./billingContracts";

export const BILLING_ENDPOINTS = {
  overview: "/overview",
  analytics: "/analytics",
  plans: "/plans",
  plansCompare: "/plans/compare",
  planVersions: (planId: string) =>
    `/plans/${encodeURIComponent(planId)}/versions`,
  addons: "/addons",
  modules: "/modules",
  features: "/features",
  discounts: "/billing/discounts",
  subscriptions: "/subscriptions",
  subscriptionDetail: (tenantId: string) =>
    `/subscriptions/${encodeURIComponent(tenantId)}`,
  subscriptionHistory: (tenantId: string) =>
    `/subscriptions/${encodeURIComponent(tenantId)}/history`,
  invoices: "/billing/invoices",
  invoiceDetail: (invoiceId: string) =>
    `/billing/invoices/${encodeURIComponent(invoiceId)}`,
  payments: "/billing/payments",
  paymentDetail: (paymentId: string) =>
    `/billing/payments/${encodeURIComponent(paymentId)}`,
  refunds: "/billing/refunds",
  adjustments: "/billing/adjustments",
  creditNotes: "/billing/credit-notes",
  dunning: "/billing/dunning",
  webhooks: "/billing/webhooks",
  reconciliation: "/billing/reconciliation",
  exceptions: "/exceptions",
} as const;

const billingPlanIdParamSchema = z
  .string()
  .trim()
  .min(2, "Plan ID must be at least 2 characters.")
  .max(80, "Plan ID must not exceed 80 characters.")
  .regex(BILLING_PLAN_ID_REGEX, "Plan ID contains unsupported characters.");

const billingUuidParamSchema = z
  .uuid("Identifier must be a valid UUID.")
  .transform((value) => value.toLowerCase());

function toQueryParams(
  parsed: Record<string, string | number | boolean | undefined>,
  defaults?: { defaultPage?: number; defaultLimit?: number; maxLimit?: number }
): PlatformQueryParams {
  const params: PlatformQueryParams = {};
  const maxLimit = defaults?.maxLimit ?? BILLING_LEGACY_LIST_MAX_PAGE_SIZE;

  for (const [key, value] of Object.entries(parsed)) {
    if (value === undefined) continue;
    if (key === "limit" && typeof value === "number") {
      params.limit = Math.min(Math.max(1, value), maxLimit);
      continue;
    }
    if (key === "page" && typeof value === "number") {
      params.page = Math.max(1, value);
      continue;
    }
    params[key] = value;
  }

  if (params.page === undefined && defaults?.defaultPage !== undefined) {
    params.page = defaults.defaultPage;
  }
  if (params.limit === undefined && defaults?.defaultLimit !== undefined) {
    params.limit = Math.min(defaults.defaultLimit, maxLimit);
  }

  return params;
}

function stripEmptyQueryFields<T extends object>(raw?: T): Record<string, unknown> {
  if (!raw) return {};
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length === 0 || trimmed.toLowerCase() === "all") continue;
      cleaned[key] = trimmed;
      continue;
    }
    cleaned[key] = value;
  }
  return cleaned;
}

function readOnlyRequestOptions(
  options?: PlatformRequestOptions,
  extraParams?: PlatformQueryParams
): PlatformRequestOptions {
  return {
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
    requestId: options?.requestId,
    correlationId: options?.correlationId,
    retries: options?.retries,
    retryDelayMs: options?.retryDelayMs,
    skipAuthRefresh: options?.skipAuthRefresh,
    suppressForbiddenHandler: options?.suppressForbiddenHandler,
    headers: options?.headers,
    params: extraParams ? { ...extraParams, ...options?.params } : options?.params,
  };
}

export const billingApi = {
  /**
   * GET /api/platform/v1/overview
   * Requires backend permission: `platform.overview.read`.
   */
  async getOverview(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingOverviewResponseDto>> {
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.overview,
      readOnlyRequestOptions(options)
    );
    return validateApiResponse(
      billingOverviewResponseSchema,
      response,
      "billingApi.getOverview"
    );
  },

  /**
   * GET /api/platform/v1/subscriptions
   * Requires backend permission: `billing.subscriptions.read`.
   * Max page size: 200.
   */
  async listSubscriptions(
    query?: BillingListSubscriptionsQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingListSubscriptionsResponseDto>> {
    const validatedQuery = validateRequestPayload(
      billingListSubscriptionsQuerySchema,
      stripEmptyQueryFields(query),
      "subscription directory query parameters"
    );
    const params = toQueryParams(validatedQuery, {
      defaultPage: 1,
      defaultLimit: BILLING_READ_DEFAULT_PAGE_SIZE,
      maxLimit: BILLING_LEGACY_LIST_MAX_PAGE_SIZE,
    });
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.subscriptions,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingListSubscriptionsResponseSchema,
      response,
      "billingApi.listSubscriptions"
    );
  },

  /**
   * GET /api/platform/v1/subscriptions/:tenantId
   * Requires backend permission: `billing.subscriptions.read`.
   */
  async getSubscriptionDetail(
    tenantId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingTenantSubscriptionDetailResponseDto>> {
    const validTenantId = validateRequestPayload(
      billingUuidParamSchema,
      tenantId.trim(),
      "subscription tenantId parameter"
    );
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.subscriptionDetail(validTenantId),
      readOnlyRequestOptions(options)
    );
    return validateApiResponse(
      billingTenantSubscriptionDetailResponseSchema,
      response,
      "billingApi.getSubscriptionDetail"
    );
  },

  /**
   * GET /api/platform/v1/billing/invoices
   * Requires backend permission: `billing.subscriptions.read`.
   * Max page size: 200.
   */
  async listInvoices(
    query?: BillingListInvoicesQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingListInvoicesResponseDto>> {
    const validatedQuery = validateRequestPayload(
      billingListInvoicesQuerySchema,
      stripEmptyQueryFields(query),
      "invoice directory query parameters"
    );
    const params = toQueryParams(validatedQuery, {
      defaultPage: 1,
      defaultLimit: BILLING_READ_DEFAULT_PAGE_SIZE,
      maxLimit: BILLING_LEGACY_LIST_MAX_PAGE_SIZE,
    });
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.invoices,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingListInvoicesResponseSchema,
      response,
      "billingApi.listInvoices"
    );
  },

  /**
   * GET /api/platform/v1/billing/invoices/:id
   * Requires backend permission: `billing.subscriptions.read`.
   */
  async getInvoiceDetail(
    invoiceId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingInvoiceDetailResponseDto>> {
    const validInvoiceId = validateRequestPayload(
      billingUuidParamSchema,
      invoiceId.trim(),
      "invoice id parameter"
    );
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.invoiceDetail(validInvoiceId),
      readOnlyRequestOptions(options)
    );
    return validateApiResponse(
      billingInvoiceDetailResponseSchema,
      response,
      "billingApi.getInvoiceDetail"
    );
  },

  /**
   * GET /api/platform/v1/billing/payments
   * Requires backend permission: `billing.subscriptions.read`.
   * Max page size: 100.
   */
  async listPayments(
    query?: BillingListPaymentsQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingListPaymentsResponseDto>> {
    const validatedQuery = validateRequestPayload(
      billingListPaymentsQuerySchema,
      stripEmptyQueryFields(query),
      "payment directory query parameters"
    );
    const params = toQueryParams(validatedQuery, {
      defaultPage: 1,
      defaultLimit: BILLING_READ_DEFAULT_PAGE_SIZE,
      maxLimit: BILLING_PAYMENTS_MAX_PAGE_SIZE,
    });
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.payments,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingListPaymentsResponseSchema,
      response,
      "billingApi.listPayments"
    );
  },

  /**
   * GET /api/platform/v1/billing/payments/:id
   * Requires backend permission: `billing.subscriptions.read`.
   */
  async getPaymentDetail(
    paymentId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingPaymentDetailResponseDto>> {
    const validPaymentId = validateRequestPayload(
      billingUuidParamSchema,
      paymentId.trim(),
      "payment id parameter"
    );
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.paymentDetail(validPaymentId),
      readOnlyRequestOptions(options)
    );
    return validateApiResponse(
      billingPaymentDetailResponseSchema,
      response,
      "billingApi.getPaymentDetail"
    );
  },

  /**
   * GET /api/platform/v1/billing/refunds
   * Requires backend permission: `billing.subscriptions.read`.
   * Max page size: 100.
   */
  async listRefunds(
    query?: BillingListRefundsQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingListRefundsResponseDto>> {
    const validatedQuery = validateRequestPayload(
      billingListRefundsQuerySchema,
      stripEmptyQueryFields(query),
      "refund directory query parameters"
    );
    const params = toQueryParams(validatedQuery, {
      defaultPage: 1,
      defaultLimit: BILLING_READ_DEFAULT_PAGE_SIZE,
      maxLimit: BILLING_PAYMENTS_MAX_PAGE_SIZE,
    });
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.refunds,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingListRefundsResponseSchema,
      response,
      "billingApi.listRefunds"
    );
  },

  /**
   * GET /api/platform/v1/billing/adjustments
   * Requires backend permission: `billing.subscriptions.read`.
   * Max page size: 100.
   */
  async listAdjustments(
    query?: BillingListAdjustmentsQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingListAdjustmentsResponseDto>> {
    const validatedQuery = validateRequestPayload(
      billingListAdjustmentsQuerySchema,
      stripEmptyQueryFields(query),
      "adjustment directory query parameters"
    );
    const params = toQueryParams(validatedQuery, {
      defaultPage: 1,
      defaultLimit: BILLING_READ_DEFAULT_PAGE_SIZE,
      maxLimit: BILLING_PAYMENTS_MAX_PAGE_SIZE,
    });
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.adjustments,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingListAdjustmentsResponseSchema,
      response,
      "billingApi.listAdjustments"
    );
  },

  /**
   * GET /api/platform/v1/billing/credit-notes
   * Requires backend permission: `billing.subscriptions.read`.
   * Max page size: 100.
   */
  async listCreditNotes(
    query?: BillingListCreditNotesQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingListCreditNotesResponseDto>> {
    const validatedQuery = validateRequestPayload(
      billingListCreditNotesQuerySchema,
      stripEmptyQueryFields(query),
      "credit note query parameters"
    );
    const params = toQueryParams(validatedQuery, {
      defaultPage: 1,
      defaultLimit: BILLING_READ_DEFAULT_PAGE_SIZE,
      maxLimit: BILLING_PAYMENTS_MAX_PAGE_SIZE,
    });
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.creditNotes,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingListCreditNotesResponseSchema,
      response,
      "billingApi.listCreditNotes"
    );
  },

  /**
   * GET /api/platform/v1/billing/dunning
   * Requires backend permission: `billing.subscriptions.read`.
   * Max page size: 100.
   */
  async listDunning(
    query?: BillingListDunningQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingListDunningResponseDto>> {
    const validatedQuery = validateRequestPayload(
      billingListDunningQuerySchema,
      stripEmptyQueryFields(query),
      "dunning query parameters"
    );
    const params = toQueryParams(validatedQuery, {
      defaultPage: 1,
      defaultLimit: BILLING_READ_DEFAULT_PAGE_SIZE,
      maxLimit: BILLING_PAYMENTS_MAX_PAGE_SIZE,
    });
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.dunning,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingListDunningResponseSchema,
      response,
      "billingApi.listDunning"
    );
  },

  /**
   * GET /api/platform/v1/billing/webhooks
   * Requires backend permission: `billing.subscriptions.read`.
   * Max page size: 100.
   */
  async listWebhooks(
    query?: BillingListWebhooksQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingListWebhooksResponseDto>> {
    const validatedQuery = validateRequestPayload(
      billingListWebhooksQuerySchema,
      stripEmptyQueryFields(query),
      "webhook monitoring query parameters"
    );
    const params = toQueryParams(validatedQuery, {
      defaultPage: 1,
      defaultLimit: BILLING_READ_DEFAULT_PAGE_SIZE,
      maxLimit: BILLING_PAYMENTS_MAX_PAGE_SIZE,
    });
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.webhooks,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingListWebhooksResponseSchema,
      response,
      "billingApi.listWebhooks"
    );
  },

  /**
   * GET /api/platform/v1/billing/reconciliation
   * Requires backend permission: `billing.subscriptions.read`.
   * Max page size: 100 (applies to `webhookEvents` pagination only).
   */
  async getReconciliation(
    query?: BillingReconciliationQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingReconciliationResponseDto>> {
    const validatedQuery = validateRequestPayload(
      billingReconciliationQuerySchema,
      stripEmptyQueryFields(query),
      "reconciliation query parameters"
    );
    const params = toQueryParams(validatedQuery, {
      defaultPage: 1,
      defaultLimit: BILLING_READ_DEFAULT_PAGE_SIZE,
      maxLimit: BILLING_PAYMENTS_MAX_PAGE_SIZE,
    });
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.reconciliation,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingReconciliationResponseSchema,
      response,
      "billingApi.getReconciliation"
    );
  },

  /**
   * GET /api/platform/v1/exceptions
   * Requires backend permission: `operations.exceptions.read`.
   * Max page size: 200.
   */
  async listExceptions(
    query?: BillingListExceptionsQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingListExceptionsResponseDto>> {
    const validatedQuery = validateRequestPayload(
      billingListExceptionsQuerySchema,
      stripEmptyQueryFields(query),
      "operational exceptions query parameters"
    );
    const params = toQueryParams(validatedQuery, {
      defaultPage: 1,
      defaultLimit: BILLING_READ_DEFAULT_PAGE_SIZE,
      maxLimit: BILLING_LEGACY_LIST_MAX_PAGE_SIZE,
    });
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.exceptions,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingListExceptionsResponseSchema,
      response,
      "billingApi.listExceptions"
    );
  },

  /**
   * GET /api/platform/v1/analytics
   * Requires backend permission: `platform.overview.read`.
   */
  async getAnalytics(
    query?: BillingAnalyticsQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingAnalyticsResponseDto>> {
    const validatedQuery = validateRequestPayload(
      billingAnalyticsQuerySchema,
      stripEmptyQueryFields(query),
      "billing analytics query parameters"
    );
    const params: PlatformQueryParams = {
      granularity: validatedQuery.granularity ?? "month",
      timezone: validatedQuery.timezone ?? "UTC",
      ...(validatedQuery.from ? { from: validatedQuery.from } : {}),
      ...(validatedQuery.to ? { to: validatedQuery.to } : {}),
    };
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.analytics,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingAnalyticsResponseSchema,
      response,
      "billingApi.getAnalytics"
    );
  },

  /**
   * GET /api/platform/v1/plans
   * Requires backend permission: `billing.subscriptions.read`.
   */
  async listPlans(
    query?: BillingListPlansQuery,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingDashboardPlanDto[]>> {
    const validatedQuery = validateRequestPayload(
      billingListPlansQuerySchema,
      stripEmptyQueryFields(query),
      "plan catalogue query parameters"
    );
    const params = toQueryParams(validatedQuery);
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.plans,
      readOnlyRequestOptions(options, params)
    );
    return validateApiResponse(
      billingListPlansResponseSchema,
      response,
      "billingApi.listPlans"
    );
  },

  /**
   * GET /api/platform/v1/plans/compare
   * Requires backend permission: `billing.subscriptions.read`.
   */
  async comparePlans(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingPlanComparisonResponseDto>> {
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.plansCompare,
      readOnlyRequestOptions(options)
    );
    return validateApiResponse(
      billingPlanComparisonResponseSchema,
      response,
      "billingApi.comparePlans"
    );
  },

  /**
   * GET /api/platform/v1/plans/:planId/versions
   * Requires backend permission: `billing.subscriptions.read`.
   */
  async listPlanVersions(
    planId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingPlanVersionsResponseDto>> {
    const validPlanId = validateRequestPayload(
      billingPlanIdParamSchema,
      planId.trim(),
      "planId parameter"
    );
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.planVersions(validPlanId),
      readOnlyRequestOptions(options)
    );
    return validateApiResponse(
      billingPlanVersionsResponseSchema,
      response,
      "billingApi.listPlanVersions"
    );
  },

  /**
   * GET /api/platform/v1/addons
   * Requires backend permission: `billing.subscriptions.read`.
   */
  async listAddons(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingAddonsResponseDto>> {
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.addons,
      readOnlyRequestOptions(options)
    );
    return validateApiResponse(
      billingAddonsResponseSchema,
      response,
      "billingApi.listAddons"
    );
  },

  /**
   * GET /api/platform/v1/modules
   * Requires backend permission: `modules.registry.read`.
   */
  async listModules(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: BillingModuleCatalogItemDto[] }>> {
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.modules,
      readOnlyRequestOptions(options)
    );
    return validateApiResponse(
      billingModulesResponseSchema,
      response,
      "billingApi.listModules"
    );
  },

  /**
   * GET /api/platform/v1/features
   * Requires backend permission: `modules.registry.read`.
   */
  async listFeatures(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: BillingFeatureCatalogItemDto[] }>> {
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.features,
      readOnlyRequestOptions(options)
    );
    return validateApiResponse(
      billingFeaturesResponseSchema,
      response,
      "billingApi.listFeatures"
    );
  },

  /**
   * GET /api/platform/v1/billing/discounts
   * Requires backend permission: `billing.subscriptions.read`.
   */
  async listDiscounts(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingListDiscountsResponseDto>> {
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.discounts,
      readOnlyRequestOptions(options)
    );
    return validateApiResponse(
      billingListDiscountsResponseSchema,
      response,
      "billingApi.listDiscounts"
    );
  },

  /**
   * GET /api/platform/v1/subscriptions/:tenantId/history
   * Requires backend permission: `billing.subscriptions.read`.
   */
  async listSubscriptionHistory(
    tenantId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<BillingSubscriptionHistoryResponseDto>> {
    const validTenantId = validateRequestPayload(
      billingUuidParamSchema,
      tenantId.trim(),
      "subscription tenantId parameter"
    );
    const response = await platformApiClient.get<unknown>(
      BILLING_ENDPOINTS.subscriptionHistory(validTenantId),
      readOnlyRequestOptions(options)
    );
    return validateApiResponse(
      billingSubscriptionHistoryResponseSchema,
      response,
      "billingApi.listSubscriptionHistory"
    );
  },
} as const;
