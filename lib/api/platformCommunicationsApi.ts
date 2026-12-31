/**
 * Phase SA-11: Platform Communications (Notices) API Client.
 *
 * - Routes ALL HTTP requests exclusively through the shared `platformApiClient`.
 * - Enforces strict Zod request validation and `.strip()` response sanitization.
 * - Disables automatic retries and post-401 replays on all mutations (`retries: 0`,
 *   `retryOnAuthRefresh: false`) because backend `/notices` routes have no
 *   idempotency middleware (`TD-SA11-002`).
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
  acknowledgeNoticeResponseDtoSchema,
  createNoticeInputSchema,
  listNoticesQueryInputSchema,
  noticeDeliveryDetailDtoSchema,
  platformNoticeDtoSchema,
  type AcknowledgeNoticeResponseDto,
  type CreateNoticeInput,
  type ListNoticesQueryInput,
  type NoticeDeliveryDetailDto,
  type PlatformNoticeDto,
} from "@/lib/communications/communicationsManagement";

export const COMMUNICATIONS_API_ENDPOINTS = {
  notices: "/notices",
  publishNotice: (id: string) => `/notices/${encodeURIComponent(id)}/publish`,
  noticeDeliveries: (id: string) =>
    `/notices/${encodeURIComponent(id)}/deliveries`,
  acknowledgeNotice: (id: string) =>
    `/notices/${encodeURIComponent(id)}/acknowledge`,
} as const;

const uuidSchema = z.uuid("Notice ID must be a valid UUID.");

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

export const platformCommunicationsApi = {
  /**
   * GET /api/platform/v1/notices
   * Permission: `communications.notices.read`
   * Note: Backend forwards only `status`; returns unpaginated `{ items }`.
   */
  async listNotices(
    query?: ListNoticesQueryInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<{ items: PlatformNoticeDto[] }>> {
    const validQuery = validateRequestPayload(
      listNoticesQueryInputSchema,
      query ?? {},
      "list notices query"
    );
    const params: Record<string, string> = {};
    if (validQuery.status) {
      params.status = validQuery.status;
    }
    const response = await platformApiClient.get<unknown>(
      COMMUNICATIONS_API_ENDPOINTS.notices,
      readOptions(options, params)
    );
    return validateApiResponse(
      platformItemsEnvelopeSchema(platformNoticeDtoSchema),
      response,
      "platformCommunicationsApi.listNotices"
    );
  },

  /**
   * POST /api/platform/v1/notices
   * Permission: `communications.notices.manage`
   */
  async createNotice(
    input: CreateNoticeInput,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformNoticeDto>> {
    const validBody = validateRequestPayload(
      createNoticeInputSchema,
      input,
      "create notice request"
    );
    const response = await platformApiClient.post<unknown>(
      COMMUNICATIONS_API_ENDPOINTS.notices,
      validBody,
      mutationOptions(options)
    );
    return validateApiResponse(
      platformNoticeDtoSchema,
      response,
      "platformCommunicationsApi.createNotice"
    );
  },

  /**
   * POST /api/platform/v1/notices/:id/publish
   * Permission: `communications.notices.manage`
   * Callers should guard status to DRAFT/SCHEDULED to avoid duplicate rows (`TD-SA11-002`).
   */
  async publishNotice(
    noticeId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<PlatformNoticeDto>> {
    const id = validateRequestPayload(
      uuidSchema,
      noticeId.trim(),
      "publish notice ID"
    ).toLowerCase();
    const response = await platformApiClient.post<unknown>(
      COMMUNICATIONS_API_ENDPOINTS.publishNotice(id),
      {},
      mutationOptions(options)
    );
    return validateApiResponse(
      platformNoticeDtoSchema,
      response,
      "platformCommunicationsApi.publishNotice"
    );
  },

  /**
   * GET /api/platform/v1/notices/:id/deliveries
   * Permission: `communications.notices.read`
   */
  async getNoticeDeliveries(
    noticeId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<NoticeDeliveryDetailDto>> {
    const id = validateRequestPayload(
      uuidSchema,
      noticeId.trim(),
      "notice deliveries ID"
    ).toLowerCase();
    const response = await platformApiClient.get<unknown>(
      COMMUNICATIONS_API_ENDPOINTS.noticeDeliveries(id),
      readOptions(options)
    );
    return validateApiResponse(
      noticeDeliveryDetailDtoSchema,
      response,
      "platformCommunicationsApi.getNoticeDeliveries"
    );
  },

  /**
   * POST /api/platform/v1/notices/:id/acknowledge
   * Permission: `communications.notices.manage` (SA-15 / SA14-SEC-001)
   */
  async acknowledgeNotice(
    noticeId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<AcknowledgeNoticeResponseDto>> {
    const id = validateRequestPayload(
      uuidSchema,
      noticeId.trim(),
      "acknowledge notice ID"
    ).toLowerCase();
    const response = await platformApiClient.post<unknown>(
      COMMUNICATIONS_API_ENDPOINTS.acknowledgeNotice(id),
      {},
      mutationOptions(options)
    );
    return validateApiResponse(
      acknowledgeNoticeResponseDtoSchema,
      response,
      "platformCommunicationsApi.acknowledgeNotice"
    );
  },
};
