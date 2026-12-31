/**
 * Phase SA-12: Platform System Health & Monitoring API Client.
 *
 * - Routes ALL HTTP requests exclusively through the shared `platformApiClient`.
 * - Enforces strict `.strip()` Zod response validation.
 * - Disables automatic retries and post-401 replays on all mutations (`retries: 0`,
 *   `retryOnAuthRefresh: false`) because `/monitoring/incidents` lacks idempotency
 *   and `If-Match` concurrency checks (`TD-SA12-006`).
 * - Deliberately WITHHOLDS `POST /monitoring/sweep` execution (`TD-SA12-007`)
 *   because it triggers cross-domain financial billing, dunning, checkout/refund
 *   recovery, email notices, and owner invitation dispatches.
 * - Never falls back to fixtures in API mode.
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
  createIncidentInputSchema,
  platformIncidentDtoSchema,
  platformSystemStatusDtoSchema,
  systemMonitoringOverviewDtoSchema,
  updateIncidentInputSchema,
  type CreateIncidentInput,
  type PlatformIncidentDto,
  type PlatformSystemStatusDto,
  type SystemMonitoringOverviewDto,
  type UpdateIncidentInput,
} from "@/lib/system-health/systemHealthManagement";

export const SYSTEM_HEALTH_API_ENDPOINTS = {
  systemStatus: "/system/status",
  monitoringHealth: "/monitoring/health",
  incidents: "/monitoring/incidents",
  incidentById: (id: string) =>
    `/monitoring/incidents/${encodeURIComponent(id)}`,
  // Intentionally not wired to a caller (`TD-SA12-007`):
  withheldSweep: "/monitoring/sweep",
} as const;

const uuidSchema = z.uuid("Incident ID must be a valid UUID.");

function readOptions(options?: PlatformRequestOptions): PlatformRequestOptions {
  return {
    ...options,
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

export const platformSystemHealthApi = {
  /**
   * GET /api/platform/v1/system/status
   * Public static namespace metadata — NOT a live health probe.
   */
  async getStaticSystemStatus(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformSystemStatusDto>> {
    const response = await platformApiClient.get<unknown>(
      SYSTEM_HEALTH_API_ENDPOINTS.systemStatus,
      readOptions(options)
    );
    return validateApiResponse(
      platformSystemStatusDtoSchema,
      response,
      "platformSystemHealthApi.getStaticSystemStatus"
    );
  },

  /**
   * GET /api/platform/v1/monitoring/health
   * Permission: `system.operations.read`
   */
  async getMonitoringOverview(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<SystemMonitoringOverviewDto>> {
    const response = await platformApiClient.get<unknown>(
      SYSTEM_HEALTH_API_ENDPOINTS.monitoringHealth,
      readOptions(options)
    );
    return validateApiResponse(
      systemMonitoringOverviewDtoSchema,
      response,
      "platformSystemHealthApi.getMonitoringOverview"
    );
  },

  /**
   * GET /api/platform/v1/monitoring/incidents
   * Permission: `system.operations.read`
   * Note: Unpaginated `{ items }` (`TD-SA12-006`).
   */
  async listIncidents(
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: PlatformIncidentDto[] }>> {
    const response = await platformApiClient.get<unknown>(
      SYSTEM_HEALTH_API_ENDPOINTS.incidents,
      readOptions(options)
    );
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformIncidentDtoSchema),
      response,
      "platformSystemHealthApi.listIncidents"
    );
  },

  /**
   * POST /api/platform/v1/monitoring/incidents
   * Permission: `system.workers.manage`
   */
  async createIncident(
    input: CreateIncidentInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformIncidentDto>> {
    const validBody = validateRequestPayload(
      createIncidentInputSchema,
      input,
      "create platform incident request"
    );
    const response = await platformApiClient.post<unknown>(
      SYSTEM_HEALTH_API_ENDPOINTS.incidents,
      validBody,
      mutationOptions(options)
    );
    return validateApiResponse(
      platformIncidentDtoSchema,
      response,
      "platformSystemHealthApi.createIncident"
    );
  },

  /**
   * PATCH /api/platform/v1/monitoring/incidents/:id
   * Permission: `system.workers.manage`
   */
  async updateIncident(
    incidentId: string,
    patch: UpdateIncidentInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformIncidentDto>> {
    const id = validateRequestPayload(
      uuidSchema,
      incidentId.trim(),
      "update incident ID"
    ).toLowerCase();
    const validPatch = validateRequestPayload(
      updateIncidentInputSchema,
      patch,
      "update platform incident request"
    );
    const response = await platformApiClient.patch<unknown>(
      SYSTEM_HEALTH_API_ENDPOINTS.incidentById(id),
      validPatch,
      mutationOptions(options)
    );
    return validateApiResponse(
      platformIncidentDtoSchema,
      response,
      "platformSystemHealthApi.updateIncident"
    );
  },
};
