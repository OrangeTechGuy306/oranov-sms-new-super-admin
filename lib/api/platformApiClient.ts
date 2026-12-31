import { getPlatformFrontendEnvConfig } from "@/lib/config/env";
import type {
  PlatformApiResponse,
  PlatformPaginatedResponse,
} from "./contracts";
import { PlatformApiError, type PlatformApiErrorMeta } from "./dataSource";
import {
  appendPlatformQueryParams,
  type PlatformQueryParams,
} from "./queryUtils";

export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{8,128}$/;
export const PLATFORM_CSRF_COOKIE_NAME = "sms_platform_csrf";
export const PLATFORM_CSRF_HEADER_NAME = "X-CSRF-Token";

const FORBIDDEN_TENANT_HEADERS = new Set([
  "x-tenant-id",
  "x-organization-id",
]);

const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Safely reads the backend's non-HttpOnly double-submit CSRF cookie
 * (`sms_platform_csrf`) from `document.cookie` in browser environments.
 *
 * SECURITY BOUNDARIES:
 * - Safe during SSR, static rendering, and non-DOM test environments.
 * - Never throws, logs, caches permanently, or persists the token in browser storage.
 * - Never fabricates a fallback token when the cookie is missing or malformed.
 */
export function readPlatformCsrfCookie(): string | null {
  if (typeof document === "undefined" || typeof document.cookie !== "string") {
    return null;
  }
  const cookieHeader = document.cookie;
  if (!cookieHeader) {
    return null;
  }

  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const name = part.slice(0, eqIndex).trim();
    if (name !== PLATFORM_CSRF_COOKIE_NAME) {
      continue;
    }
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!rawValue) {
      return null;
    }
    const unquoted =
      rawValue.startsWith('"') && rawValue.endsWith('"') && rawValue.length >= 2
        ? rawValue.slice(1, -1)
        : rawValue;
    if (!unquoted) {
      return null;
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(unquoted).trim();
    } catch {
      return null;
    }
    if (!decoded || /[\r\n\0]/.test(decoded)) {
      return null;
    }
    return decoded;
  }

  return null;
}

function redactTokenFromMessage(message: string): string {
  const token = readPlatformCsrfCookie();
  if (!token || token.length < 8 || !message.includes(token)) {
    return message;
  }
  return message.split(token).join("[REDACTED]");
}

const AUTH_REFRESH_EXCLUDED_PATHS = new Set([
  "/auth/login",
  "/auth/login/2fa",
  "/auth/login/2fa/resend",
  "/auth/refresh",
  "/auth/logout",
  "/auth/logout-all",
  "/auth/forgot-password",
  "/auth/reset-password",
  "/auth/reset-password/verify",
  "/auth/invitations/verify",
  "/auth/invitations/accept",
  "/auth/change-password",
  "/auth/mfa/enroll",
  "/auth/mfa/verify",
  "/auth/mfa/recovery-codes/regenerate",
]);

const NON_REFRESHABLE_AUTH_CODES = new Set([
  "INVALID_CREDENTIALS",
  "INVALID_CURRENT_PASSWORD",
  "MFA_INVALID",
  "MFA_CHALLENGE_EXPIRED",
  "MFA_CHALLENGE_LOCKED",
  "MFA_REQUIRED",
  "ACCOUNT_LOCKED",
  "ACCOUNT_SUSPENDED",
  "ACCOUNT_DISABLED",
  "EMAIL_NOT_VERIFIED",
  "TOKEN_INVALID",
  "TOKEN_EXPIRED",
  "TOKEN_REVOKED",
]);

export interface PlatformRestrictedTransition {
  reason: "password_change_required" | "mfa_enrollment_required";
  mustChangePassword: boolean;
  mfaEnrollmentRequired: boolean;
  email?: string;
  displayName?: string;
  primaryRoleKey?: string;
}

export type PlatformRefreshOutcome =
  | boolean
  | {
      ok: boolean;
      restricted?: PlatformRestrictedTransition;
      errorCode?: string;
      error?: string;
    };

export interface PlatformAuthHandlers {
  refreshSession?: () => Promise<PlatformRefreshOutcome>;
  onUnauthorized?: (
    error: PlatformApiError,
    context: { endpoint: string; refreshAttempted: boolean }
  ) => void;
  onForbidden?: (
    error: PlatformApiError,
    context: { endpoint: string }
  ) => void;
  onRestricted?: (restricted: PlatformRestrictedTransition) => void;
}

export interface PlatformRequestOptions {
  params?: PlatformQueryParams;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Request timeout in ms (defaults to 30_000; pass 0 to disable). */
  timeoutMs?: number;
  /** Optional `Idempotency-Key` header for backend idempotent mutations. */
  idempotencyKey?: string;
  /** Optional `If-Match` header for optimistic concurrency control. */
  ifMatch?: string;
  /** Optional `X-Request-Id` header for end-to-end tracing. */
  requestId?: string;
  /** Optional `X-Correlation-Id` header for cross-service correlation. */
  correlationId?: string;
  /** Explicitly opt out of automatic single-flight 401 refresh coordination. */
  skipAuthRefresh?: boolean;
  /**
   * Explicitly allow or forbid replaying a mutation once after a successful
   * 401 session refresh. Defaults to `false` without `idempotencyKey` and
   * `true` when `idempotencyKey` is supplied; explicit `false` always disables
   * automatic post-refresh replay.
   */
  retryOnAuthRefresh?: boolean;
  /**
   * Opt-in retry count for transient failures (network, 408, 502, 503, 504)
   * on safe read methods (GET/HEAD) ONLY.
   * Defaults to 0.
   * - HTTP 429 Too Many Requests is NEVER automatically retried.
   * - Non-safe mutations (POST/PUT/PATCH/DELETE), including idempotent
   *   financial, approval, security, and provisioning mutations, are NEVER
   *   automatically retried on 429 or 503.
   */
  retries?: number;
  /** Base backoff delay in ms for opted-in transient retries (default 250). */
  retryDelayMs?: number;
  /** Suppress `onForbidden` callback when a caller handles 403 inline. */
  suppressForbiddenHandler?: boolean;
}

export interface PlatformResponseMeta {
  status: number;
  idempotencyReplayed: boolean;
  requestId?: string;
  correlationId?: string;
  etag?: string;
}

export interface PlatformPostWithMetaResult<T = unknown> {
  response: PlatformApiResponse<T>;
  meta: PlatformResponseMeta;
}

export interface PlatformDownloadOptions extends PlatformRequestOptions {
  /** Parse body as `"text"` (e.g. CSV inspection) or `"blob"` (default: `"blob"` with text helper when text/*). */
  responseType?: "blob" | "text";
}

export interface PlatformFileDownloadResult {
  blob: Blob;
  text?: string;
  filename: string | null;
  contentType: string;
  status: number;
  headers: Record<string, string>;
  requestId?: string;
  correlationId?: string;
  etag?: string;
  auditExportId?: string;
  auditExportSha256?: string;
  auditExportLimit?: number;
  auditExportRowCount?: number;
  auditExportTotalMatched?: number;
  auditExportTruncated?: boolean;
  auditExportReceiptCreated?: boolean;
  deprecation?: string;
}

interface NormalizedRefreshResult {
  ok: boolean;
  restricted?: PlatformRestrictedTransition;
  errorCode?: string;
  error?: string;
}

interface ActiveRefreshCycle {
  id: number;
  epoch: number;
  notifiedUnauthorized: boolean;
  promise: Promise<NormalizedRefreshResult>;
}

export function generateIdempotencyKey(prefix = "sa"): string {
  const safePrefix = prefix.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 24) || "sa";
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${safePrefix}-${crypto.randomUUID()}`;
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${safePrefix}-${hex}`;
  }
  return `${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function normalizeEndpointPath(endpoint: string): string {
  const clean = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  return (clean.split("?")[0] || "/").replace(/\/+$/, "") || "/";
}

function parseRetryAfterSeconds(
  headerValue: string | null,
  details: unknown
): number | undefined {
  if (headerValue) {
    const trimmed = headerValue.trim();
    if (/^\d+$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isSafeInteger(numeric) && numeric > 0) {
        return numeric;
      }
      return undefined;
    }
    // RFC 9110 HTTP-date format (only accept valid future timestamps).
    if (!/^[+-]?\d/.test(trimmed) && !Number.isNaN(Date.parse(trimmed))) {
      const diffSeconds = (Date.parse(trimmed) - Date.now()) / 1000;
      if (diffSeconds > 0) {
        return Math.ceil(diffSeconds);
      }
    }
    return undefined;
  }
  if (details && typeof details === "object") {
    const candidate = (details as Record<string, unknown>).retryAfterSeconds;
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
      return Math.ceil(candidate);
    }
  }
  return undefined;
}

function sanitizeFilename(raw: string): string | null {
  const cleaned = raw
    .replace(/[\r\n\t\0]/g, "")
    .replace(/^["']|["']$/g, "")
    .split(/[\\/]/)
    .pop()
    ?.trim();
  return cleaned && cleaned.length > 0 ? cleaned.slice(0, 180) : null;
}

function parseContentDispositionFilename(headerValue: string | null): string | null {
  if (!headerValue) {
    return null;
  }
  const utf8Match = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(headerValue);
  if (utf8Match?.[1]) {
    try {
      return sanitizeFilename(decodeURIComponent(utf8Match[1].trim()));
    } catch {
      return sanitizeFilename(utf8Match[1].trim());
    }
  }
  const basicMatch = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(headerValue);
  const candidate = basicMatch?.[1] ?? basicMatch?.[2];
  return candidate ? sanitizeFilename(candidate) : null;
}

function stripHtmlAndTruncate(rawText: string, maxLength = 240): string {
  const collapsed = rawText
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!collapsed) return "";
  return collapsed.length > maxLength
    ? `${collapsed.slice(0, maxLength - 3)}...`
    : collapsed;
}

function parseOptionalNonNegInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

function parseOptionalBooleanHeader(raw: string | undefined): boolean | undefined {
  if (!raw) return undefined;
  const norm = raw.trim().toLowerCase();
  if (norm === "true") return true;
  if (norm === "false") return false;
  return undefined;
}

function extractHeadersRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new PlatformApiError("Platform request cancelled.", 499, "REQUEST_CANCELLED"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new PlatformApiError("Platform request cancelled.", 499, "REQUEST_CANCELLED"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isBodyInit(value: unknown): value is BodyInit {
  if (typeof value === "string") return true;
  if (typeof FormData !== "undefined" && value instanceof FormData) return true;
  if (typeof Blob !== "undefined" && value instanceof Blob) return true;
  if (typeof URLSearchParams !== "undefined" && value instanceof URLSearchParams) return true;
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return true;
  return false;
}

export class PlatformApiClient {
  private accessToken: string | null = null;
  private authHandlers: PlatformAuthHandlers = {};
  private activeRefresh: ActiveRefreshCycle | null = null;
  private refreshCycleSeq = 0;
  private authEpoch = 0;
  private defaultTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS;

  public getBaseUrl(): string {
    return getPlatformFrontendEnvConfig().platformApiBaseUrl;
  }

  public setAccessToken(token: string | null): void {
    this.accessToken = token;
  }

  public setDefaultTimeoutMs(timeoutMs: number): void {
    if (Number.isFinite(timeoutMs) && timeoutMs >= 0) {
      this.defaultTimeoutMs = timeoutMs;
    }
  }

  public configureAuthHandlers(handlers: PlatformAuthHandlers): () => void {
    this.authHandlers = handlers;
    const registered = handlers;
    return () => {
      if (this.authHandlers === registered) {
        this.authHandlers = {};
      }
    };
  }

  /**
   * Invalidates any in-flight refresh coordination cycle (e.g. on logout or
   * explicit account switch) so stale pre-logout responses cannot replay.
   */
  public resetAuthState(): void {
    this.authEpoch += 1;
    this.activeRefresh = null;
  }

  private buildUrl(endpoint: string, params?: PlatformQueryParams): string {
    const baseUrl = this.getBaseUrl();
    const cleanEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
    return appendPlatformQueryParams(`${baseUrl}${cleanEndpoint}`, params);
  }

  private buildHeaders(
    method: string,
    options: PlatformRequestOptions,
    hasBody: boolean,
    isRawBody: boolean,
    acceptHeader: string
  ): Record<string, string> {
    const headers: Record<string, string> = {};

    if (options.headers) {
      for (const [key, value] of Object.entries(options.headers)) {
        const lower = key.toLowerCase();
        if (FORBIDDEN_TENANT_HEADERS.has(lower)) {
          throw new PlatformApiError(
            "Tenant identity headers (X-Tenant-ID / X-Organization-ID) are strictly forbidden on platform API requests.",
            403,
            "PLATFORM_CONTEXT_FORBIDDEN"
          );
        }
        if (value !== undefined) {
          headers[key] = value;
        }
      }
    }

    const hasHeader = (name: string) =>
      Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase());

    if (!hasHeader("accept")) {
      headers["Accept"] = acceptHeader;
    }

    if (hasBody && !isRawBody && !hasHeader("content-type")) {
      headers["Content-Type"] = "application/json";
    }

    if (options.idempotencyKey !== undefined) {
      const trimmedKey = options.idempotencyKey.trim();
      if (!IDEMPOTENCY_KEY_REGEX.test(trimmedKey)) {
        throw new PlatformApiError(
          "Idempotency-Key must be 8-128 characters matching [A-Za-z0-9._:-].",
          422,
          "VALIDATION_ERROR"
        );
      }
      headers["Idempotency-Key"] = trimmedKey;
    }

    if (options.ifMatch !== undefined && options.ifMatch.trim()) {
      headers["If-Match"] = options.ifMatch.trim();
    }

    if (options.requestId !== undefined && options.requestId.trim()) {
      headers["X-Request-Id"] = options.requestId.trim();
    }

    if (options.correlationId !== undefined && options.correlationId.trim()) {
      headers["X-Correlation-Id"] = options.correlationId.trim();
    }

    if (this.accessToken && !hasHeader("authorization")) {
      headers["Authorization"] = `Bearer ${this.accessToken}`;
    }

    // Attach the live double-submit CSRF cookie on every non-safe request.
    // Re-read on each call so rotated cookies after login/refresh apply immediately.
    if (!SAFE_HTTP_METHODS.has(method.toUpperCase()) && !hasHeader("x-csrf-token")) {
      const csrfToken = readPlatformCsrfCookie();
      if (csrfToken) {
        headers[PLATFORM_CSRF_HEADER_NAME] = csrfToken;
      }
    }

    return headers;
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    options: PlatformRequestOptions
  ): Promise<Response> {
    const timeoutMs =
      options.timeoutMs !== undefined ? options.timeoutMs : this.defaultTimeoutMs;
    const callerSignal = options.signal;

    if (callerSignal?.aborted) {
      throw new PlatformApiError("Platform request cancelled.", 499, "REQUEST_CANCELLED");
    }

    if (timeoutMs <= 0 && !callerSignal) {
      return this.executeFetch(url, init, false);
    }

    const controller = new AbortController();
    let timedOut = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

    const onCallerAbort = () => {
      controller.abort(callerSignal?.reason);
    };

    if (callerSignal) {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }

    if (timeoutMs > 0) {
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }

    try {
      return await this.executeFetch(url, { ...init, signal: controller.signal }, timedOut);
    } catch (error) {
      if (error instanceof PlatformApiError) {
        if (timedOut && error.code === "REQUEST_CANCELLED") {
          throw new PlatformApiError(
            `Platform request timed out after ${timeoutMs}ms.`,
            408,
            "REQUEST_TIMEOUT"
          );
        }
        throw error;
      }
      if (timedOut) {
        throw new PlatformApiError(
          `Platform request timed out after ${timeoutMs}ms.`,
          408,
          "REQUEST_TIMEOUT"
        );
      }
      throw error;
    } finally {
      if (timeoutHandle !== undefined) {
        clearTimeout(timeoutHandle);
      }
      if (callerSignal) {
        callerSignal.removeEventListener("abort", onCallerAbort);
      }
    }
  }

  private async executeFetch(
    url: string,
    init: RequestInit,
    timedOut: boolean
  ): Promise<Response> {
    try {
      return await fetch(url, init);
    } catch (error) {
      const isAbort =
        (typeof DOMException !== "undefined" &&
          error instanceof DOMException &&
          error.name === "AbortError") ||
        (error instanceof Error && error.name === "AbortError");
      if (isAbort) {
        throw timedOut
          ? new PlatformApiError("Platform request timed out.", 408, "REQUEST_TIMEOUT")
          : new PlatformApiError("Platform request cancelled.", 499, "REQUEST_CANCELLED");
      }
      throw new PlatformApiError(
        error instanceof Error
          ? `Platform network error: ${error.message}`
          : "Unable to connect to platform API.",
        503,
        "NETWORK_ERROR"
      );
    }
  }

  private buildApiErrorFromResponse(
    response: Response,
    parsed: Record<string, unknown> | null,
    rawText: string,
    fallbackMessage?: string
  ): PlatformApiError {
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    const isHtml = contentType.includes("text/html") || /^\s*<!doctype|^\s*<html/i.test(rawText);

    let message = "";
    if (typeof parsed?.message === "string" && parsed.message.trim()) {
      message = parsed.message.trim();
    } else if (typeof parsed?.error === "string" && parsed.error.trim()) {
      message = parsed.error.trim();
    } else if (!parsed && rawText.trim() && !isHtml) {
      message = stripHtmlAndTruncate(rawText, 240);
    } else if (fallbackMessage) {
      message = fallbackMessage;
    } else {
      message = response.statusText || `HTTP ${response.status} error`;
    }
    message = redactTokenFromMessage(message);

    const code = typeof parsed?.code === "string" ? parsed.code : undefined;
    const errors =
      parsed?.errors && typeof parsed.errors === "object" && !Array.isArray(parsed.errors)
        ? (parsed.errors as Record<string, string[]>)
        : undefined;
    const details = parsed?.details;

    const meta: PlatformApiErrorMeta = {
      requestId:
        (typeof parsed?.requestId === "string" && parsed.requestId.trim()) ||
        response.headers.get("x-request-id")?.trim() ||
        undefined,
      correlationId:
        (typeof parsed?.correlationId === "string" && parsed.correlationId.trim()) ||
        response.headers.get("x-correlation-id")?.trim() ||
        undefined,
      errorLabel:
        typeof parsed?.error === "string" && parsed.error.trim()
          ? parsed.error.trim()
          : undefined,
      retryAfterSeconds: parseRetryAfterSeconds(
        response.headers.get("retry-after"),
        details
      ),
      idempotencyReplayed:
        response.headers.get("idempotency-replayed")?.toLowerCase() === "true"
          ? true
          : undefined,
      etag: response.headers.get("etag")?.trim() || undefined,
      timestamp:
        typeof parsed?.timestamp === "string" && parsed.timestamp.trim()
          ? parsed.timestamp.trim()
          : undefined,
    };

    return new PlatformApiError(message, response.status, code, errors, details, meta);
  }

  private normalizeRefreshOutcome(outcome: PlatformRefreshOutcome): NormalizedRefreshResult {
    if (typeof outcome === "boolean") {
      return { ok: outcome, errorCode: outcome ? undefined : "SESSION_EXPIRED" };
    }
    return {
      ok: outcome.ok,
      restricted: outcome.restricted,
      errorCode: outcome.errorCode,
      error: outcome.error,
    };
  }

  private startOrJoinRefreshCycle(startEpoch: number): ActiveRefreshCycle | null {
    const refreshFn = this.authHandlers.refreshSession;
    if (!refreshFn) {
      return null;
    }

    if (this.activeRefresh && this.activeRefresh.epoch === startEpoch) {
      return this.activeRefresh;
    }

    const cycle: ActiveRefreshCycle = {
      id: ++this.refreshCycleSeq,
      epoch: startEpoch,
      notifiedUnauthorized: false,
      promise: Promise.resolve()
        .then(() => refreshFn())
        .then((raw) => this.normalizeRefreshOutcome(raw))
        .catch((err) => ({
          ok: false,
          errorCode: err instanceof PlatformApiError ? err.code : "SESSION_EXPIRED",
          error: err instanceof Error ? err.message : "Session refresh failed.",
        }))
        .finally(() => {
          if (this.activeRefresh?.id === cycle.id) {
            this.activeRefresh = null;
          }
        }),
    };

    this.activeRefresh = cycle;
    return cycle;
  }

  private canAttemptAuthRefresh(
    endpoint: string,
    apiError: PlatformApiError,
    options: PlatformRequestOptions
  ): boolean {
    if (options.skipAuthRefresh) {
      return false;
    }
    const normalizedPath = normalizeEndpointPath(endpoint);
    if (AUTH_REFRESH_EXCLUDED_PATHS.has(normalizedPath)) {
      return false;
    }
    const upperCode = String(apiError.code || "").toUpperCase();
    if (NON_REFRESHABLE_AUTH_CODES.has(upperCode)) {
      return false;
    }
    return true;
  }

  private canReplayAfterRefresh(
    method: string,
    options: PlatformRequestOptions
  ): boolean {
    if (SAFE_HTTP_METHODS.has(method.toUpperCase())) {
      return true;
    }
    if (options.retryOnAuthRefresh === false) {
      return false;
    }
    if (options.idempotencyKey && options.idempotencyKey.trim().length > 0) {
      return true;
    }
    return options.retryOnAuthRefresh === true;
  }

  private canRetryTransient(
    method: string,
    apiError: PlatformApiError
  ): boolean {
    const upperMethod = method.toUpperCase();
    const isSafe = upperMethod === "GET" || upperMethod === "HEAD";
    // Never automatically retry mutations (even idempotent ones) or 429 responses.
    if (!isSafe) {
      return false;
    }
    if (apiError.statusCode === 429 || apiError.isCancelled()) {
      return false;
    }
    return (
      apiError.statusCode === 408 ||
      apiError.statusCode === 502 ||
      apiError.statusCode === 503 ||
      apiError.statusCode === 504 ||
      apiError.code === "NETWORK_ERROR"
    );
  }

  private async handle401AndMaybeRetry<TResult>(
    method: string,
    endpoint: string,
    apiError: PlatformApiError,
    options: PlatformRequestOptions,
    startEpoch: number,
    retryAction: () => Promise<TResult>
  ): Promise<TResult> {
    const normalizedPath = normalizeEndpointPath(endpoint);
    const isExcluded = AUTH_REFRESH_EXCLUDED_PATHS.has(normalizedPath);

    if (!this.canAttemptAuthRefresh(endpoint, apiError, options)) {
      if (!isExcluded && !options.skipAuthRefresh) {
        this.authHandlers.onUnauthorized?.(apiError, {
          endpoint,
          refreshAttempted: false,
        });
      }
      throw apiError;
    }

    const cycle = this.startOrJoinRefreshCycle(startEpoch);
    if (!cycle) {
      this.authHandlers.onUnauthorized?.(apiError, {
        endpoint,
        refreshAttempted: false,
      });
      throw apiError;
    }

    const outcome = await cycle.promise;
    if (startEpoch !== this.authEpoch) {
      throw new PlatformApiError("Platform request superseded by auth state change.", 499, "REQUEST_CANCELLED");
    }

    if (outcome.ok) {
      if (this.canReplayAfterRefresh(method, options)) {
        return retryAction();
      }
      throw new PlatformApiError(
        "Your session was refreshed. Please retry this action.",
        401,
        apiError.code,
        apiError.errors,
        apiError.details,
        {
          requestId: apiError.requestId,
          correlationId: apiError.correlationId,
          errorLabel: apiError.errorLabel,
          timestamp: apiError.timestamp,
          retrySkipped: true,
        }
      );
    }

    if (outcome.restricted) {
      if (!cycle.notifiedUnauthorized) {
        cycle.notifiedUnauthorized = true;
        this.authHandlers.onRestricted?.(outcome.restricted);
      }
      throw new PlatformApiError(
        outcome.restricted.reason === "password_change_required"
          ? "A password change is required before accessing protected platform APIs."
          : "Multi-factor authentication enrollment is required before accessing privileged platform APIs.",
        403,
        outcome.restricted.reason === "password_change_required"
          ? "PASSWORD_CHANGE_REQUIRED"
          : "FORBIDDEN",
        undefined,
        {
          mustChangePassword: outcome.restricted.mustChangePassword,
          mfaEnrollmentRequired: outcome.restricted.mfaEnrollmentRequired,
        }
      );
    }

    // Transient refresh failure (e.g. backend unreachable during refresh) should NOT
    // prematurely destroy the user's session modal as expired unless auth failed.
    const isTransientRefreshFailure =
      outcome.errorCode === "NETWORK_ERROR" ||
      outcome.errorCode === "INVALID_RESPONSE" ||
      outcome.errorCode === "RATE_LIMITED";

    if (!isTransientRefreshFailure && !cycle.notifiedUnauthorized) {
      cycle.notifiedUnauthorized = true;
      this.authHandlers.onUnauthorized?.(apiError, {
        endpoint,
        refreshAttempted: true,
      });
    }

    throw apiError;
  }

  private async requestWithRetryMeta<T>(
    method: string,
    endpoint: string,
    body: unknown,
    options: PlatformRequestOptions = {},
    attempt = 0
  ): Promise<{ data: T; meta: PlatformResponseMeta }> {
    const startEpoch = this.authEpoch;
    const url = this.buildUrl(endpoint, options.params);
    const upperMethod = method.toUpperCase();
    const hasBody = body !== undefined && !SAFE_HTTP_METHODS.has(upperMethod);
    const rawBody = hasBody && isBodyInit(body);
    const headers = this.buildHeaders(upperMethod, options, hasBody, rawBody, "application/json");
    const init: RequestInit = {
      method: upperMethod,
      headers,
      credentials: "include",
      body: hasBody ? (rawBody ? (body as BodyInit) : JSON.stringify(body)) : undefined,
    };

    let response: Response;
    try {
      response = await this.fetchWithTimeout(url, init, options);
    } catch (error) {
      const apiError =
        error instanceof PlatformApiError
          ? error
          : new PlatformApiError("Unable to connect to platform API.", 503, "NETWORK_ERROR");
      const maxRetries = Math.max(0, options.retries ?? 0);
      if (attempt < maxRetries && this.canRetryTransient(method, apiError)) {
        const delayMs = (options.retryDelayMs ?? 250) * 2 ** attempt;
        await sleepWithSignal(delayMs, options.signal);
        return this.requestWithRetryMeta<T>(method, endpoint, body, options, attempt + 1);
      }
      throw apiError;
    }

    const responseMeta: PlatformResponseMeta = {
      status: response.status,
      idempotencyReplayed:
        response.headers.get("idempotency-replayed")?.toLowerCase() === "true",
      requestId: response.headers.get("x-request-id")?.trim() || undefined,
      correlationId: response.headers.get("x-correlation-id")?.trim() || undefined,
      etag: response.headers.get("etag")?.trim() || undefined,
    };

    if (response.status === 204 || response.status === 205) {
      return {
        data: {
          success: true,
          data: undefined,
          timestamp: new Date().toISOString(),
        } as T,
        meta: responseMeta,
      };
    }

    const rawText = await response.text().catch(() => "");
    let parsed: Record<string, unknown> | null = null;
    if (rawText) {
      try {
        const decoded: unknown = JSON.parse(rawText);
        if (decoded && typeof decoded === "object" && !Array.isArray(decoded)) {
          parsed = decoded as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const apiError = this.buildApiErrorFromResponse(response, parsed, rawText);

      if (response.status === 401) {
        return this.handle401AndMaybeRetry(
          method,
          endpoint,
          apiError,
          options,
          startEpoch,
          () =>
            this.requestWithRetryMeta<T>(
              method,
              endpoint,
              body,
              { ...options, skipAuthRefresh: true },
              0
            )
        );
      }

      if (response.status === 403 && !options.suppressForbiddenHandler) {
        this.authHandlers.onForbidden?.(apiError, { endpoint });
      }

      const maxRetries = Math.max(0, options.retries ?? 0);
      if (attempt < maxRetries && this.canRetryTransient(method, apiError)) {
        const delayMs = apiError.retryAfterSeconds
          ? Math.min(apiError.retryAfterSeconds * 1000, 10_000)
          : (options.retryDelayMs ?? 250) * 2 ** attempt;
        await sleepWithSignal(delayMs, options.signal);
        return this.requestWithRetryMeta<T>(method, endpoint, body, options, attempt + 1);
      }

      throw apiError;
    }

    if (!parsed) {
      throw new PlatformApiError(
        `Invalid non-JSON response received from platform endpoint "${endpoint}".`,
        502,
        "INVALID_RESPONSE",
        undefined,
        undefined,
        {
          requestId: responseMeta.requestId,
          correlationId: responseMeta.correlationId,
        }
      );
    }

    return {
      data: parsed as T,
      meta: responseMeta,
    };
  }

  private async requestWithRetry<T>(
    method: string,
    endpoint: string,
    body: unknown,
    options: PlatformRequestOptions = {},
    attempt = 0
  ): Promise<T> {
    const { data } = await this.requestWithRetryMeta<T>(
      method,
      endpoint,
      body,
      options,
      attempt
    );
    return data;
  }

  public get<T>(
    endpoint: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<T>> {
    return this.requestWithRetry<PlatformApiResponse<T>>("GET", endpoint, undefined, options);
  }

  public getPaginated<T>(
    endpoint: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformPaginatedResponse<T>> {
    return this.requestWithRetry<PlatformPaginatedResponse<T>>("GET", endpoint, undefined, options);
  }

  public post<T>(
    endpoint: string,
    body?: unknown,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<T>> {
    return this.requestWithRetry<PlatformApiResponse<T>>("POST", endpoint, body, options);
  }

  public async postWithMeta<T>(
    endpoint: string,
    body?: unknown,
    options?: PlatformRequestOptions
  ): Promise<PlatformPostWithMetaResult<T>> {
    const { data, meta } = await this.requestWithRetryMeta<PlatformApiResponse<T>>(
      "POST",
      endpoint,
      body,
      options
    );
    return { response: data, meta };
  }

  public put<T>(
    endpoint: string,
    body?: unknown,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<T>> {
    return this.requestWithRetry<PlatformApiResponse<T>>("PUT", endpoint, body, options);
  }

  public patch<T>(
    endpoint: string,
    body?: unknown,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<T>> {
    return this.requestWithRetry<PlatformApiResponse<T>>("PATCH", endpoint, body, options);
  }

  public delete<T>(
    endpoint: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<T>> {
    return this.requestWithRetry<PlatformApiResponse<T>>("DELETE", endpoint, undefined, options);
  }

  public deleteWithBody<T>(
    endpoint: string,
    body: unknown,
    options?: PlatformRequestOptions
  ): Promise<PlatformApiResponse<T>> {
    return this.requestWithRetry<PlatformApiResponse<T>>("DELETE", endpoint, body, options);
  }

  public async download(
    endpoint: string,
    options: PlatformDownloadOptions = {}
  ): Promise<PlatformFileDownloadResult> {
    const startEpoch = this.authEpoch;
    const url = this.buildUrl(endpoint, options.params);
    const headers = this.buildHeaders(
      "GET",
      options,
      false,
      false,
      "text/csv, application/octet-stream, application/json;q=0.5, */*;q=0.1"
    );

    const response = await this.fetchWithTimeout(
      url,
      {
        method: "GET",
        headers,
        credentials: "include",
      },
      options
    );

    if (!response.ok) {
      const rawText = await response.text().catch(() => "");
      let parsed: Record<string, unknown> | null = null;
      if (rawText) {
        try {
          const decoded: unknown = JSON.parse(rawText);
          if (decoded && typeof decoded === "object" && !Array.isArray(decoded)) {
            parsed = decoded as Record<string, unknown>;
          }
        } catch {
          parsed = null;
        }
      }

      const apiError = this.buildApiErrorFromResponse(
        response,
        parsed,
        rawText,
        `File download failed (HTTP ${response.status}).`
      );

      if (response.status === 401) {
        return this.handle401AndMaybeRetry(
          "GET",
          endpoint,
          apiError,
          options,
          startEpoch,
          () => this.download(endpoint, { ...options, skipAuthRefresh: true })
        );
      }

      if (response.status === 403 && !options.suppressForbiddenHandler) {
        this.authHandlers.onForbidden?.(apiError, { endpoint });
      }

      throw apiError;
    }

    const headerMap = extractHeadersRecord(response.headers);
    const contentType = headerMap["content-type"] || "application/octet-stream";
    const wantsText =
      options.responseType === "text" ||
      contentType.toLowerCase().startsWith("text/") ||
      contentType.toLowerCase().includes("csv");

    let text: string | undefined;
    let blob: Blob;
    if (wantsText) {
      text = await response.text();
      blob = new Blob([text], { type: contentType });
    } else {
      blob = await response.blob();
    }

    return {
      blob,
      text,
      filename: parseContentDispositionFilename(response.headers.get("content-disposition")),
      contentType,
      status: response.status,
      headers: headerMap,
      requestId: headerMap["x-request-id"],
      correlationId: headerMap["x-correlation-id"],
      etag: headerMap["etag"],
      auditExportId: headerMap["x-audit-export-id"],
      auditExportSha256: headerMap["x-audit-export-sha256"],
      auditExportLimit: parseOptionalNonNegInt(headerMap["x-audit-export-limit"]),
      auditExportRowCount: parseOptionalNonNegInt(headerMap["x-audit-export-row-count"]),
      auditExportTotalMatched: parseOptionalNonNegInt(headerMap["x-audit-export-total-matched"]),
      auditExportTruncated: parseOptionalBooleanHeader(headerMap["x-audit-export-truncated"]),
      auditExportReceiptCreated: parseOptionalBooleanHeader(headerMap["x-audit-export-receipt-created"]),
      deprecation: headerMap["deprecation"],
    };
  }
}

export const platformApiClient = new PlatformApiClient();
