import { z } from "zod";
import {
  getPlatformFrontendEnvConfig,
  type PlatformDataSourceMode,
} from "@/lib/config/env";
import {
  validateApiResponse,
  validatePaginatedResponse,
  validateRequestPayload,
  type PlatformApiResponse,
  type PlatformPaginatedResponse,
} from "./contracts";

export type ApiErrorCode =
  | "BAD_REQUEST"
  | "AUTHENTICATION_REQUIRED"
  | "SESSION_EXPIRED"
  | "PASSWORD_CHANGE_REQUIRED"
  | "FORBIDDEN"
  | "INSUFFICIENT_PERMISSION"
  | "PLATFORM_CONTEXT_FORBIDDEN"
  | "CSRF_TOKEN_MISSING"
  | "CSRF_TOKEN_EXPIRED"
  | "CSRF_TOKEN_INVALID"
  | "CSRF_TOKEN_MISMATCH"
  | "NOT_FOUND"
  | "CONFLICT"
  | "IDEMPOTENCY_KEY_CONFLICT"
  | "IDEMPOTENCY_IN_PROGRESS"
  | "PRECONDITION_FAILED"
  | "VALIDATION_ERROR"
  | "RATE_LIMITED"
  | "INTERNAL_SERVER_ERROR"
  | "SERVICE_UNAVAILABLE"
  | "NETWORK_ERROR"
  | "REQUEST_CANCELLED"
  | "REQUEST_TIMEOUT"
  | "INVALID_RESPONSE";

export const PLATFORM_CSRF_REASON_CODES = [
  "CSRF_TOKEN_MISSING",
  "CSRF_TOKEN_EXPIRED",
  "CSRF_TOKEN_INVALID",
  "CSRF_TOKEN_MISMATCH",
  "CSRF_CROSS_SITE_REJECTED",
  "CSRF_REFERER_REJECTED",
] as const;

export type PlatformCsrfReasonCode =
  (typeof PLATFORM_CSRF_REASON_CODES)[number];

const PLATFORM_CSRF_REASON_CODE_SET = new Set<string>(
  PLATFORM_CSRF_REASON_CODES
);

export function extractPlatformCsrfReasonCode(
  code?: string,
  details?: unknown
): PlatformCsrfReasonCode | undefined {
  if (details && typeof details === "object") {
    const rawReason = (details as Record<string, unknown>).reasonCode;
    if (typeof rawReason === "string") {
      const normalized = rawReason.trim().toUpperCase();
      if (PLATFORM_CSRF_REASON_CODE_SET.has(normalized)) {
        return normalized as PlatformCsrfReasonCode;
      }
    }
  }
  if (typeof code === "string") {
    const normalized = code.trim().toUpperCase();
    if (PLATFORM_CSRF_REASON_CODE_SET.has(normalized)) {
      return normalized as PlatformCsrfReasonCode;
    }
  }
  return undefined;
}

export function isPlatformCsrfErrorCode(
  code?: string | null
): code is PlatformCsrfReasonCode {
  if (typeof code !== "string") return false;
  return PLATFORM_CSRF_REASON_CODE_SET.has(code.trim().toUpperCase());
}

export interface PlatformApiErrorMeta {
  requestId?: string;
  correlationId?: string;
  errorLabel?: string;
  retryAfterSeconds?: number;
  idempotencyReplayed?: boolean;
  etag?: string;
  timestamp?: string;
  retrySkipped?: boolean;
}

export class PlatformApiError extends Error {
  public readonly statusCode: number;
  public readonly code: ApiErrorCode | string;
  public readonly errors?: Record<string, string[]>;
  public readonly details?: unknown;
  public readonly timestamp: string;
  public readonly requestId?: string;
  public readonly correlationId?: string;
  public readonly errorLabel?: string;
  public readonly retryAfterSeconds?: number;
  public readonly idempotencyReplayed?: boolean;
  public readonly etag?: string;
  public readonly retrySkipped?: boolean;

  constructor(
    message: string,
    statusCode: number = 500,
    code?: ApiErrorCode | string,
    errors?: Record<string, string[]>,
    details?: unknown,
    meta?: PlatformApiErrorMeta
  ) {
    super(message);
    this.name = "PlatformApiError";
    this.statusCode = statusCode;
    this.code = code || PlatformApiError.inferCode(statusCode);
    this.errors = errors;
    this.details = details;
    this.timestamp = meta?.timestamp || new Date().toISOString();
    this.requestId = meta?.requestId;
    this.correlationId = meta?.correlationId;
    this.errorLabel = meta?.errorLabel;
    this.retryAfterSeconds = meta?.retryAfterSeconds;
    this.idempotencyReplayed = meta?.idempotencyReplayed;
    this.etag = meta?.etag;
    this.retrySkipped = meta?.retrySkipped;
    Object.setPrototypeOf(this, PlatformApiError.prototype);
  }

  private static inferCode(status: number): ApiErrorCode {
    switch (status) {
      case 400:
        return "BAD_REQUEST";
      case 401:
        return "AUTHENTICATION_REQUIRED";
      case 403:
        return "FORBIDDEN";
      case 404:
        return "NOT_FOUND";
      case 408:
        return "REQUEST_TIMEOUT";
      case 409:
        return "CONFLICT";
      case 412:
        return "PRECONDITION_FAILED";
      case 422:
        return "VALIDATION_ERROR";
      case 429:
        return "RATE_LIMITED";
      case 499:
        return "REQUEST_CANCELLED";
      case 502:
        return "INVALID_RESPONSE";
      case 503:
        return "SERVICE_UNAVAILABLE";
      default:
        return status >= 500 ? "INTERNAL_SERVER_ERROR" : "BAD_REQUEST";
    }
  }

  public isAuthError(): boolean {
    return this.statusCode === 401;
  }

  public isAuthorizationError(): boolean {
    return this.statusCode === 403;
  }

  public getCsrfReasonCode(): PlatformCsrfReasonCode | undefined {
    return extractPlatformCsrfReasonCode(
      typeof this.code === "string" ? this.code : undefined,
      this.details
    );
  }

  public isCsrfError(): boolean {
    return this.getCsrfReasonCode() !== undefined;
  }

  public isValidationError(): boolean {
    return (
      this.statusCode === 400 ||
      this.statusCode === 422 ||
      this.code === "VALIDATION_ERROR"
    );
  }

  public isConflict(): boolean {
    return (
      this.statusCode === 409 ||
      this.code === "CONFLICT" ||
      this.code === "IDEMPOTENCY_KEY_CONFLICT" ||
      this.code === "IDEMPOTENCY_IN_PROGRESS"
    );
  }

  public isPreconditionFailed(): boolean {
    return this.statusCode === 412 || this.code === "PRECONDITION_FAILED";
  }

  public isNotFound(): boolean {
    return this.statusCode === 404 || this.code === "NOT_FOUND";
  }

  public isRateLimited(): boolean {
    return this.statusCode === 429 || this.code === "RATE_LIMITED";
  }

  public isServiceUnavailable(): boolean {
    return this.statusCode === 503 || this.code === "SERVICE_UNAVAILABLE";
  }

  public isProtectionUnavailable(): boolean {
    if (!this.isServiceUnavailable() || !this.details || typeof this.details !== "object") {
      return false;
    }
    const reason = (this.details as Record<string, unknown>).reasonCode;
    return reason === "RATE_LIMITER_UNAVAILABLE";
  }

  public isCancelled(): boolean {
    return this.statusCode === 499 || this.code === "REQUEST_CANCELLED";
  }

  public isTimeout(): boolean {
    return this.statusCode === 408 || this.code === "REQUEST_TIMEOUT";
  }

  public isServerError(): boolean {
    return this.statusCode >= 500;
  }

  public isNetworkError(): boolean {
    return (
      this.statusCode === 503 ||
      this.code === "NETWORK_ERROR" ||
      this.code === "SERVICE_UNAVAILABLE"
    );
  }

  public isInvalidResponse(): boolean {
    return this.statusCode === 502 || this.code === "INVALID_RESPONSE";
  }

  public isRetryable(): boolean {
    return (
      this.statusCode >= 500 ||
      this.statusCode === 429 ||
      this.statusCode === 408
    );
  }
}

export function getUserFriendlyPlatformError(error: unknown): {
  title: string;
  message: string;
  retryable: boolean;
} {
  if (error instanceof PlatformApiError) {
    if (error.isCancelled()) {
      return {
        title: "Request Cancelled",
        message: "The platform request was cancelled before it completed.",
        retryable: false,
      };
    }
    if (error.isTimeout()) {
      return {
        title: "Request Timed Out",
        message: "The platform service took too long to respond. Please retry.",
        retryable: true,
      };
    }
    if (error.isAuthError()) {
      return {
        title: "Platform Session Required",
        message: "Your platform administrator session is missing or expired. Sign in again to continue.",
        retryable: false,
      };
    }
    const csrfReason = error.getCsrfReasonCode();
    if (csrfReason) {
      switch (csrfReason) {
        case "CSRF_TOKEN_EXPIRED":
          return {
            title: "Security Token Expired",
            message:
              "Your security token has expired. Refresh your authenticated session or sign in again before retrying this action.",
            retryable: false,
          };
        case "CSRF_TOKEN_MISSING":
          return {
            title: "Security Token Unavailable",
            message:
              "Your security token is unavailable. Refresh the page or sign in again before retrying this action.",
            retryable: false,
          };
        case "CSRF_CROSS_SITE_REJECTED":
        case "CSRF_REFERER_REJECTED":
          return {
            title: "Request Origin Blocked",
            message:
              "This request could not be verified as originating from this console. Reload the page and sign in again if the issue persists.",
            retryable: false,
          };
        case "CSRF_TOKEN_INVALID":
        case "CSRF_TOKEN_MISMATCH":
          return {
            title: "Security Verification Failed",
            message:
              "Your security token could not be verified. Refresh your session or sign in again before retrying this action.",
            retryable: false,
          };
      }
    }
    if (error.isAuthorizationError()) {
      return {
        title: "Platform Access Denied",
        message: "Your platform role does not have permission for this administrative action.",
        retryable: false,
      };
    }
    if (error.isValidationError()) {
      return {
        title: "Validation Failed",
        message: error.message || "Please review the submitted fields and try again.",
        retryable: false,
      };
    }
    if (error.isPreconditionFailed()) {
      return {
        title: "Record Out of Date",
        message: error.message || "This platform record changed since you loaded it. Refresh and retry.",
        retryable: false,
      };
    }
    if (error.isConflict()) {
      return {
        title: "Conflict Detected",
        message: error.message || "This platform record was modified elsewhere.",
        retryable: false,
      };
    }
    if (error.isNotFound()) {
      return {
        title: "Record Not Found",
        message: error.message || "The requested platform resource could not be found.",
        retryable: false,
      };
    }
    if (error.isRateLimited()) {
      return {
        title: "Rate Limit Reached",
        message: error.retryAfterSeconds
          ? `Too many requests (not a sign-out). Wait ${error.retryAfterSeconds} ${error.retryAfterSeconds === 1 ? "second" : "seconds"} before trying again.`
          : "Too many requests (not a sign-out). Please pause briefly and try again later — no automatic retry was performed.",
        retryable: true,
      };
    }
    if (error.isProtectionUnavailable()) {
      return {
        title: "Backend Protection Unavailable",
        message: error.retryAfterSeconds
          ? `A required backend safety check is temporarily unavailable. Retry manually after approximately ${error.retryAfterSeconds} ${error.retryAfterSeconds === 1 ? "second" : "seconds"}.`
          : "A required backend safety check is temporarily unavailable. Privileged actions fail closed until service recovers.",
        retryable: true,
      };
    }
    if (error.isServiceUnavailable() && error.code !== "NETWORK_ERROR") {
      return {
        title: "Service Temporarily Unavailable",
        message: error.retryAfterSeconds
          ? `${error.message || "This platform operation is temporarily unavailable."} Retry manually after approximately ${error.retryAfterSeconds} ${error.retryAfterSeconds === 1 ? "second" : "seconds"}.`
          : error.message || "This platform operation is temporarily unavailable. Please try again later.",
        retryable: true,
      };
    }
    if (error.isInvalidResponse()) {
      return {
        title: "Unexpected Response",
        message: "Received malformed data from the platform API contract.",
        retryable: true,
      };
    }
    if (error.isNetworkError()) {
      return {
        title: "Platform API Unavailable",
        message: "Unable to reach the platform service endpoint. Check connectivity and retry.",
        retryable: true,
      };
    }
    if (error.isServerError()) {
      return {
        title: "Platform Service Error",
        message: error.message || "An unexpected platform server error occurred. Please retry.",
        retryable: true,
      };
    }
    return {
      title: "Platform Request Failed",
      message: error.message || "An unexpected platform error occurred.",
      retryable: error.isRetryable(),
    };
  }

  return {
    title: "Unexpected Error",
    message:
      error instanceof Error && error.message
        ? error.message
        : "An unexpected platform error occurred.",
    retryable: false,
  };
}

let runtimeDataSourceOverride: PlatformDataSourceMode | null = null;
let mockFaultInjector:
  | ((operationName: string) => PlatformApiError | Error | null)
  | null = null;

export function getPlatformDataSourceMode(): PlatformDataSourceMode {
  if (process.env.NODE_ENV === "production") {
    return "api";
  }
  if (runtimeDataSourceOverride !== null) {
    return runtimeDataSourceOverride;
  }
  return getPlatformFrontendEnvConfig().dataSourceMode;
}

export function setPlatformDataSourceOverride(
  mode: PlatformDataSourceMode | null
): void {
  if (process.env.NODE_ENV === "production") {
    runtimeDataSourceOverride = null;
    return;
  }
  runtimeDataSourceOverride = mode;
}

export async function withPlatformDataSourceMode<T>(
  mode: PlatformDataSourceMode,
  fn: () => Promise<T> | T
): Promise<T> {
  const prev = runtimeDataSourceOverride;
  setPlatformDataSourceOverride(mode);
  try {
    return await fn();
  } finally {
    setPlatformDataSourceOverride(prev);
  }
}

export function setPlatformMockFaultInjector(
  injector:
    | ((operationName: string) => PlatformApiError | Error | null)
    | null
): void {
  if (process.env.NODE_ENV === "production") {
    mockFaultInjector = null;
    return;
  }
  mockFaultInjector = injector;
}

export interface ExecutePlatformAdapterOptions<TData, TPayload = unknown> {
  operation: string;
  remote: () => Promise<PlatformApiResponse<TData> | undefined>;
  mock: () =>
    | TData
    | PlatformApiResponse<TData>
    | Promise<TData | PlatformApiResponse<TData>>;
  mockMessage?: string;
  payload?: TPayload;
  requestSchema?: z.ZodType<TPayload>;
  responseSchema?: z.ZodType<TData>;
}

function normalizeMockEnvelope<TData>(
  raw: TData | PlatformApiResponse<TData>,
  mockMessage?: string
): PlatformApiResponse<TData> {
  if (
    raw !== null &&
    typeof raw === "object" &&
    "success" in raw &&
    typeof (raw as PlatformApiResponse<TData>).success === "boolean" &&
    ("data" in raw || "error" in raw)
  ) {
    const env = raw as PlatformApiResponse<TData>;
    return {
      ...env,
      message: env.message ?? mockMessage,
      timestamp: env.timestamp || new Date().toISOString(),
    };
  }
  return {
    success: true,
    data: raw as TData,
    message: mockMessage,
    timestamp: new Date().toISOString(),
  };
}

export async function executePlatformAdapter<TData, TPayload = unknown>(
  options: ExecutePlatformAdapterOptions<TData, TPayload>
): Promise<PlatformApiResponse<TData>> {
  if (options.requestSchema && options.payload !== undefined) {
    validateRequestPayload(
      options.requestSchema,
      options.payload,
      `${options.operation} request`
    );
  }

  const mode = getPlatformDataSourceMode();

  if (mode === "api") {
    const response = await options.remote();
    if (!response || response.data === undefined) {
      throw new PlatformApiError(
        `Empty or malformed response received for ${options.operation}.`,
        502,
        "INVALID_RESPONSE"
      );
    }
    if (options.responseSchema) {
      return validateApiResponse(
        options.responseSchema,
        response,
        options.operation
      );
    }
    return response;
  }

  if (mockFaultInjector) {
    const injected = mockFaultInjector(options.operation);
    if (injected) {
      throw injected;
    }
  }

  const mockResult = await options.mock();
  const envelope = normalizeMockEnvelope(mockResult, options.mockMessage);

  if (options.responseSchema && envelope.success) {
    return validateApiResponse(
      options.responseSchema,
      envelope,
      options.operation
    );
  }

  return envelope;
}

export interface ExecutePlatformPaginatedAdapterOptions<TItem> {
  operation: string;
  remote: () => Promise<PlatformPaginatedResponse<TItem> | undefined>;
  mock: () =>
    | PlatformPaginatedResponse<TItem>
    | Promise<PlatformPaginatedResponse<TItem>>;
  itemSchema?: z.ZodType<TItem>;
}

export async function executePlatformPaginatedAdapter<TItem>(
  options: ExecutePlatformPaginatedAdapterOptions<TItem>
): Promise<PlatformPaginatedResponse<TItem>> {
  const mode = getPlatformDataSourceMode();

  if (mode === "api") {
    const response = await options.remote();
    if (!response || !Array.isArray(response.data)) {
      throw new PlatformApiError(
        `Empty or malformed paginated response received for ${options.operation}.`,
        502,
        "INVALID_RESPONSE"
      );
    }
    if (options.itemSchema) {
      return validatePaginatedResponse(
        options.itemSchema,
        response,
        options.operation
      );
    }
    return response;
  }

  if (mockFaultInjector) {
    const injected = mockFaultInjector(options.operation);
    if (injected) {
      throw injected;
    }
  }

  const response = await options.mock();
  if (options.itemSchema) {
    return validatePaginatedResponse(
      options.itemSchema,
      response,
      options.operation
    );
  }
  return response;
}
