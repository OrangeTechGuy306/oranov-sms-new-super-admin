/**
 * Phase SA-11: Platform Integrations Hub API Client.
 *
 * - Routes ALL HTTP requests exclusively through the shared `platformApiClient`.
 * - Enforces strict Zod request validation and `.strip()` response sanitization.
 * - Enforces `retries: 0`, `retryOnAuthRefresh: false`, and
 *   `suppressForbiddenHandler: true` on all mutations.
 * - Intentionally does NOT expose `POST /integrations/tenants/:id/reconnect`:
 *   the backend handler directly writes `CONNECTED`/`AUTHORIZED`/`HEALTHY` in
 *   PostgreSQL without performing OAuth or contacting any external provider
 *   (`TD-SA11-005`).
 * - Never persists API client secrets or webhook signing secrets to browser storage.
 */

import { z } from "zod";
import {
  platformApiClient,
  type PlatformRequestOptions,
} from "./platformApiClient";
import {
  platformItemsEnvelopeSchema,
  validateApiResponse,
  validateRequestPayload,
  type PlatformApiResponse,
} from "./contracts";
import {
  apiClientDtoSchema,
  createApiClientInputSchema,
  createApiClientResponseDtoSchema,
  createWebhookInputSchema,
  createWebhookResponseDtoSchema,
  integrationCatalogItemDtoSchema,
  integrationLogDtoSchema,
  listIntegrationLogsQuerySchema,
  listTenantIntegrationsQuerySchema,
  platformWebhookDtoSchema,
  revokeApiClientResponseDtoSchema,
  tenantIntegrationDtoSchema,
  updateWebhookInputSchema,
  upsertTenantIntegrationInputSchema,
  webhookDeliveryDtoSchema,
  type ApiClientDto,
  type CreateApiClientInput,
  type CreateApiClientResponseDto,
  type CreateWebhookInput,
  type CreateWebhookResponseDto,
  type IntegrationCatalogItemDto,
  type IntegrationLogDto,
  type PlatformWebhookDto,
  type TenantIntegrationDto,
  type UpdateWebhookInput,
  type UpsertTenantIntegrationInput,
  type WebhookDeliveryDto,
} from "@/lib/integrations/integrationsManagement";

export const INTEGRATIONS_API_ENDPOINTS = {
  catalog: "/integrations/catalog",
  tenantIntegrations: "/integrations/tenants",
  healthCheck: (id: string) =>
    `/integrations/tenants/${encodeURIComponent(id)}/health-check`,
  logs: "/integrations/logs",
  apiClients: "/integrations/api-clients",
  revokeApiClient: (id: string) =>
    `/integrations/api-clients/${encodeURIComponent(id)}/revoke`,
  webhooks: "/integrations/webhooks",
  webhookById: (id: string) => `/integrations/webhooks/${encodeURIComponent(id)}`,
  webhookTest: (id: string) =>
    `/integrations/webhooks/${encodeURIComponent(id)}/test`,
  webhookDeliveries: (id: string) =>
    `/integrations/webhooks/${encodeURIComponent(id)}/deliveries`,
} as const;

const uuidSchema = z.uuid("Identifier must be a valid UUID.");

function readOptions(
  options?: PlatformRequestOptions,
  params?: Record<string, string | number | boolean | undefined>
): PlatformRequestOptions {
  return {
    ...options,
    params: { ...params, ...options?.params },
    suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
  };
}

function mutationOptions(
  options?: PlatformRequestOptions
): PlatformRequestOptions {
  return {
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
    requestId: options?.requestId,
    correlationId: options?.correlationId,
    headers: options?.headers,
    suppressForbiddenHandler: options?.suppressForbiddenHandler ?? true,
    retries: 0,
    retryOnAuthRefresh: false,
  };
}

export const platformIntegrationsApi = {
  /** GET /integrations/catalog (`integrations.hub.read`) */
  async listCatalog(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: IntegrationCatalogItemDto[] }>> {
    const response = await platformApiClient.get<unknown>(
      INTEGRATIONS_API_ENDPOINTS.catalog,
      readOptions(options)
    );
    return validateApiResponse(
      platformItemsEnvelopeSchema(integrationCatalogItemDtoSchema),
      response,
      "platformIntegrationsApi.listCatalog"
    );
  },

  /** GET /integrations/tenants (`integrations.hub.read`) — forwards `tenantId`, `catalogKey` only */
  async listTenantIntegrations(
    query?: { tenantId?: string; catalogKey?: string },
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: TenantIntegrationDto[] }>> {
    const valid = validateRequestPayload(
      listTenantIntegrationsQuerySchema,
      query ?? {},
      "list tenant integrations query"
    );
    const params: Record<string, string> = {};
    if (valid.tenantId) params.tenantId = valid.tenantId;
    if (valid.catalogKey) params.catalogKey = valid.catalogKey;
    const response = await platformApiClient.get<unknown>(
      INTEGRATIONS_API_ENDPOINTS.tenantIntegrations,
      readOptions(options, params)
    );
    return validateApiResponse(
      platformItemsEnvelopeSchema(tenantIntegrationDtoSchema),
      response,
      "platformIntegrationsApi.listTenantIntegrations"
    );
  },

  /** PUT /integrations/tenants (`integrations.hub.manage`) — blocks payment gateways & forged CONNECTED/AUTHORIZED */
  async upsertTenantIntegration(
    input: UpsertTenantIntegrationInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<TenantIntegrationDto>> {
    const valid = validateRequestPayload(
      upsertTenantIntegrationInputSchema,
      input,
      "upsert tenant integration request"
    );
    const response = await platformApiClient.put<unknown>(
      INTEGRATIONS_API_ENDPOINTS.tenantIntegrations,
      valid,
      mutationOptions(options)
    );
    return validateApiResponse(
      tenantIntegrationDtoSchema,
      response,
      "platformIntegrationsApi.upsertTenantIntegration"
    );
  },

  /**
   * POST /integrations/tenants/:id/health-check (`integrations.hub.manage`)
   * NOTE (`TD-SA11-004`): Evaluates stored DB columns locally; does NOT contact external providers.
   */
  async runLocalStoredStatusCheck(
    integrationId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<TenantIntegrationDto>> {
    const id = validateRequestPayload(
      uuidSchema,
      integrationId.trim(),
      "integration health-check ID"
    ).toLowerCase();
    const response = await platformApiClient.post<unknown>(
      INTEGRATIONS_API_ENDPOINTS.healthCheck(id),
      {},
      mutationOptions(options)
    );
    return validateApiResponse(
      tenantIntegrationDtoSchema,
      response,
      "platformIntegrationsApi.runLocalStoredStatusCheck"
    );
  },

  /** GET /integrations/logs (`integrations.hub.read`) */
  async listLogs(
    query?: { tenantId?: string; catalogKey?: string; limit?: number },
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: IntegrationLogDto[] }>> {
    const valid = validateRequestPayload(
      listIntegrationLogsQuerySchema,
      query ?? {},
      "list integration logs query"
    );
    const params: Record<string, string | number> = { limit: valid.limit };
    if (valid.tenantId) params.tenantId = valid.tenantId;
    if (valid.catalogKey) params.catalogKey = valid.catalogKey;
    const response = await platformApiClient.get<unknown>(
      INTEGRATIONS_API_ENDPOINTS.logs,
      readOptions(options, params)
    );
    return validateApiResponse(
      platformItemsEnvelopeSchema(integrationLogDtoSchema),
      response,
      "platformIntegrationsApi.listLogs"
    );
  },

  /** GET /integrations/api-clients (`integrations.hub.read`) */
  async listApiClients(
    tenantId?: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: ApiClientDto[] }>> {
    const params: Record<string, string> = {};
    if (tenantId) {
      params.tenantId = validateRequestPayload(
        uuidSchema,
        tenantId.trim(),
        "API clients tenantId"
      ).toLowerCase();
    }
    const response = await platformApiClient.get<unknown>(
      INTEGRATIONS_API_ENDPOINTS.apiClients,
      readOptions(options, params)
    );
    return validateApiResponse(
      platformItemsEnvelopeSchema(apiClientDtoSchema),
      response,
      "platformIntegrationsApi.listApiClients"
    );
  },

  /**
   * POST /integrations/api-clients (`integrations.hub.manage`)
   * Returns `plaintextSecretKey` STRICTLY ONCE — caller must wipe from state on modal close.
   */
  async createApiClient(
    input: CreateApiClientInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CreateApiClientResponseDto>> {
    const valid = validateRequestPayload(
      createApiClientInputSchema,
      input,
      "create API client request"
    );
    const response = await platformApiClient.post<unknown>(
      INTEGRATIONS_API_ENDPOINTS.apiClients,
      valid,
      mutationOptions(options)
    );
    return validateApiResponse(
      createApiClientResponseDtoSchema,
      response,
      "platformIntegrationsApi.createApiClient"
    );
  },

  /** POST /integrations/api-clients/:id/revoke (`integrations.hub.manage`) */
  async revokeApiClient(
    clientId: string,
    options?: PlatformRequestOptions
  ): Promise<
    PlatformApiResponse<{
      id: string;
      isActive: boolean;
      revokedAt?: string | null;
    }>
  > {
    const id = validateRequestPayload(
      uuidSchema,
      clientId.trim(),
      "revoke API client ID"
    ).toLowerCase();
    const response = await platformApiClient.post<unknown>(
      INTEGRATIONS_API_ENDPOINTS.revokeApiClient(id),
      {},
      mutationOptions(options)
    );
    return validateApiResponse(
      revokeApiClientResponseDtoSchema,
      response,
      "platformIntegrationsApi.revokeApiClient"
    );
  },

  /** GET /integrations/webhooks (`integrations.hub.read`) */
  async listWebhooks(
    tenantId?: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: PlatformWebhookDto[] }>> {
    const params: Record<string, string> = {};
    if (tenantId) {
      params.tenantId = validateRequestPayload(
        uuidSchema,
        tenantId.trim(),
        "webhooks tenantId"
      ).toLowerCase();
    }
    const response = await platformApiClient.get<unknown>(
      INTEGRATIONS_API_ENDPOINTS.webhooks,
      readOptions(options, params)
    );
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformWebhookDtoSchema),
      response,
      "platformIntegrationsApi.listWebhooks"
    );
  },

  /**
   * POST /integrations/webhooks (`integrations.hub.manage`)
   * Returns `initialSigningSecret` STRICTLY ONCE — caller must wipe from state on modal close.
   */
  async createWebhook(
    input: CreateWebhookInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<CreateWebhookResponseDto>> {
    const valid = validateRequestPayload(
      createWebhookInputSchema,
      input,
      "create webhook request"
    );
    const response = await platformApiClient.post<unknown>(
      INTEGRATIONS_API_ENDPOINTS.webhooks,
      valid,
      mutationOptions(options)
    );
    return validateApiResponse(
      createWebhookResponseDtoSchema,
      response,
      "platformIntegrationsApi.createWebhook"
    );
  },

  /** PATCH /integrations/webhooks/:id (`integrations.hub.manage`) */
  async updateWebhook(
    webhookId: string,
    patch: UpdateWebhookInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformWebhookDto>> {
    const id = validateRequestPayload(
      uuidSchema,
      webhookId.trim(),
      "update webhook ID"
    ).toLowerCase();
    const valid = validateRequestPayload(
      updateWebhookInputSchema,
      patch,
      "update webhook request"
    );
    const response = await platformApiClient.patch<unknown>(
      INTEGRATIONS_API_ENDPOINTS.webhookById(id),
      valid,
      mutationOptions(options)
    );
    return validateApiResponse(
      platformWebhookDtoSchema,
      response,
      "platformIntegrationsApi.updateWebhook"
    );
  },

  /**
   * POST /integrations/webhooks/:id/test (`integrations.hub.manage`)
   * Fires a real outbound HTTPS POST (`platform.webhook.ping`) via backend SSRF guard.
   */
  async testDispatchWebhook(
    webhookId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<WebhookDeliveryDto>> {
    const id = validateRequestPayload(
      uuidSchema,
      webhookId.trim(),
      "test webhook ID"
    ).toLowerCase();
    const response = await platformApiClient.post<unknown>(
      INTEGRATIONS_API_ENDPOINTS.webhookTest(id),
      {},
      mutationOptions(options)
    );
    return validateApiResponse(
      webhookDeliveryDtoSchema,
      response,
      "platformIntegrationsApi.testDispatchWebhook"
    );
  },

  /** GET /integrations/webhooks/:id/deliveries (`integrations.hub.read`, backend limit 50) */
  async listWebhookDeliveries(
    webhookId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: WebhookDeliveryDto[] }>> {
    const id = validateRequestPayload(
      uuidSchema,
      webhookId.trim(),
      "webhook deliveries ID"
    ).toLowerCase();
    const response = await platformApiClient.get<unknown>(
      INTEGRATIONS_API_ENDPOINTS.webhookDeliveries(id),
      readOptions(options)
    );
    return validateApiResponse(
      platformItemsEnvelopeSchema(webhookDeliveryDtoSchema),
      response,
      "platformIntegrationsApi.listWebhookDeliveries"
    );
  },
};
