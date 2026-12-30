import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  PlatformApiClient,
  generateIdempotencyKey,
  platformApiClient,
} from "@/lib/api/platformApiClient";
import {
  PlatformApiError,
  getUserFriendlyPlatformError,
  withPlatformDataSourceMode,
} from "@/lib/api/dataSource";
import {
  apiPaginationMetaSchema,
  organizationSchema,
  platformApiErrorResponseSchema,
  resolveCanonicalPlatformPlanId,
  subscriptionPlanSchema,
} from "@/lib/api/contracts";
import {
  buildPlatformListQuery,
  platformQueryInvalidator,
  platformQueryKeys,
  serializePlatformQueryParams,
} from "@/lib/api/queryUtils";
import { platformService } from "@/lib/api/platformService";

function jsonResp(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

describe("Phase 86 — Hardened PlatformApiClient, Contracts, Query Utils & Representative Services", () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls: Array<{ url: string; init?: RequestInit }> = [];

  beforeEach(() => {
    fetchCalls = [];
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
    platformQueryInvalidator.reset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
    platformQueryInvalidator.reset();
  });

  describe("HTTP methods, credentials, headers, and tenant-header isolation", () => {
    test("supports GET, POST, PUT, PATCH, DELETE with credentials: include and omits Content-Type on bodyless GET/DELETE", async () => {
      const client = new PlatformApiClient();
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp({
          success: true,
          data: { ok: true },
          timestamp: "2026-12-23T08:00:00.000Z",
        });
      }) as typeof fetch;

      await client.get("/overview");
      await client.post("/plans", { name: "Growth" });
      await client.put("/settings/security_session_policy", { value: { max: 120 } });
      await client.patch("/plans/plan_standard", { name: "Standard+" });
      await client.delete("/auth/sessions/01950000-0000-7000-8000-000000000001");

      assert.deepEqual(
        fetchCalls.map((c) => c.init?.method),
        ["GET", "POST", "PUT", "PATCH", "DELETE"]
      );
      for (const call of fetchCalls) {
        assert.equal(call.init?.credentials, "include");
      }

      const getHeaders = fetchCalls[0].init?.headers as Record<string, string>;
      const postHeaders = fetchCalls[1].init?.headers as Record<string, string>;
      const putHeaders = fetchCalls[2].init?.headers as Record<string, string>;
      const deleteHeaders = fetchCalls[4].init?.headers as Record<string, string>;

      assert.equal(getHeaders["Content-Type"], undefined);
      assert.equal(deleteHeaders["Content-Type"], undefined);
      assert.equal(postHeaders["Content-Type"], "application/json");
      assert.equal(putHeaders["Content-Type"], "application/json");
    });

    test("handles 204 and 205 empty responses safely and rejects non-JSON 200 on JSON methods", async () => {
      const client = new PlatformApiClient();
      let idx = 0;
      globalThis.fetch = (async () => {
        idx += 1;
        if (idx === 1) return new Response(null, { status: 204 });
        if (idx === 2) return new Response(null, { status: 205 });
        return new Response("<html>proxy</html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      }) as typeof fetch;

      const r1 = await client.delete("/x/1");
      assert.equal(r1.success, true);
      assert.equal(r1.data, undefined);

      const r2 = await client.post("/x/reset");
      assert.equal(r2.success, true);

      await assert.rejects(
        () => client.get("/bad-json"),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 502 &&
          err.code === "INVALID_RESPONSE"
      );
    });

    test("blocks accidental X-Tenant-ID and X-Organization-ID headers client-side before fetch()", async () => {
      const client = new PlatformApiClient();
      globalThis.fetch = (async () => {
        fetchCalls.push({ url: "should-not-happen" });
        return jsonResp({ success: true, data: {}, timestamp: "2026-12-23T08:00:00.000Z" });
      }) as typeof fetch;

      await assert.rejects(
        () => client.get("/overview", { headers: { "X-Tenant-ID": "t-123" } }),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 403 &&
          err.code === "PLATFORM_CONTEXT_FORBIDDEN"
      );

      await assert.rejects(
        () => client.get("/overview", { headers: { "x-organization-id": "o-123" } }),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 403 &&
          err.code === "PLATFORM_CONTEXT_FORBIDDEN"
      );

      assert.equal(fetchCalls.length, 0);
    });

    test("sends and validates Idempotency-Key, If-Match, X-Request-Id, and X-Correlation-Id headers", async () => {
      const client = new PlatformApiClient();
      const key = generateIdempotencyKey("inv");
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(
          { success: true, data: { id: "1" }, timestamp: "2026-12-23T08:00:00.000Z" },
          201,
          { "Idempotency-Replayed": "true", ETag: '"v2"' }
        );
      }) as typeof fetch;

      await client.post(
        "/billing/invoices",
        { tenantId: "t1" },
        {
          idempotencyKey: key,
          ifMatch: '"v1"',
          requestId: "req-abc",
          correlationId: "corr-xyz",
        }
      );

      const h = fetchCalls[0].init?.headers as Record<string, string>;
      assert.equal(h["Idempotency-Key"], key);
      assert.equal(h["If-Match"], '"v1"');
      assert.equal(h["X-Request-Id"], "req-abc");
      assert.equal(h["X-Correlation-Id"], "corr-xyz");

      await assert.rejects(
        () => client.post("/billing/invoices", {}, { idempotencyKey: "bad!" }),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.statusCode === 422 &&
          err.code === "VALIDATION_ERROR"
      );
      assert.equal(fetchCalls.length, 1);
    });
  });

  describe("Error normalization across 401, 403, 409, 412, 422, 429, and 5xx", () => {
    test("preserves backend error code, message, field errors, details, requestId, correlationId, ETag, and Retry-After", async () => {
      const client = new PlatformApiClient();
      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: false,
            statusCode: 422,
            error: "Unprocessable Entity",
            code: "VALIDATION_ERROR",
            message: "Request validation failed.",
            requestId: "req-422",
            correlationId: "corr-422",
            details: { issuesCount: 2, fieldHint: "currency" },
            errors: { currency: ["Must be ISO-4217 3-letter code"] },
            timestamp: "2026-12-23T08:00:00.000Z",
          },
          422
        )) as typeof fetch;

      await assert.rejects(
        () => client.post("/plans", {}),
        (err: unknown) => {
          assert.ok(err instanceof PlatformApiError);
          assert.equal(err.statusCode, 422);
          assert.equal(err.code, "VALIDATION_ERROR");
          assert.equal(err.requestId, "req-422");
          assert.equal(err.correlationId, "corr-422");
          assert.equal(err.errorLabel, "Unprocessable Entity");
          assert.deepEqual(err.errors, { currency: ["Must be ISO-4217 3-letter code"] });
          assert.deepEqual(err.details, { issuesCount: 2, fieldHint: "currency" });
          return true;
        }
      );

      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: false,
            statusCode: 429,
            error: "Too Many Requests",
            code: "RATE_LIMITED",
            message: "Slow down.",
            details: { retryAfterSeconds: 12 },
          },
          429,
          { "Retry-After": "45", "X-Request-Id": "req-429" }
        )) as typeof fetch;

      await assert.rejects(
        () => client.get("/overview"),
        (err: unknown) => {
          assert.ok(err instanceof PlatformApiError);
          assert.equal(err.isRateLimited(), true);
          assert.equal(err.retryAfterSeconds, 45);
          assert.equal(err.requestId, "req-429");
          assert.match(getUserFriendlyPlatformError(err).message, /45 seconds/);
          return true;
        }
      );

      globalThis.fetch = (async () =>
        new Response("<html><body><h1>502 Bad Gateway</h1></body></html>", {
          status: 502,
          statusText: "Bad Gateway",
          headers: { "Content-Type": "text/html", "X-Request-Id": "req-502" },
        })) as typeof fetch;

      await assert.rejects(
        () => client.get("/overview"),
        (err: unknown) => {
          assert.ok(err instanceof PlatformApiError);
          assert.equal(err.statusCode, 502);
          assert.equal(err.isRetryable(), true);
          assert.equal(err.requestId, "req-502");
          assert.equal(err.message.includes("<html>"), false);
          return true;
        }
      );

      globalThis.fetch = (async () =>
        jsonResp(
          { code: "PRECONDITION_FAILED", message: "ETag mismatch" },
          412,
          { ETag: '"v9"' }
        )) as typeof fetch;

      await assert.rejects(
        () => client.put("/settings/k", { value: {} }, { ifMatch: '"v8"' }),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.isPreconditionFailed() &&
          err.etag === '"v9"'
      );

      globalThis.fetch = (async () =>
        jsonResp(
          { code: "IDEMPOTENCY_KEY_CONFLICT", message: "Different payload" },
          409,
          { "Idempotency-Replayed": "false" }
        )) as typeof fetch;

      await assert.rejects(
        () => client.post("/billing/invoices", {}, { idempotencyKey: "sa-conflict-12345" }),
        (err: unknown) =>
          err instanceof PlatformApiError &&
          err.isConflict() &&
          err.code === "IDEMPOTENCY_KEY_CONFLICT"
      );
    });

    test("invokes onForbidden handler on 403 unless suppressed", async () => {
      const client = new PlatformApiClient();
      const forbiddenEndpoints: string[] = [];
      client.configureAuthHandlers({
        onForbidden: (_err, ctx) => forbiddenEndpoints.push(ctx.endpoint),
      });

      globalThis.fetch = (async () =>
        jsonResp({ code: "INSUFFICIENT_PERMISSION", message: "Denied" }, 403)) as typeof fetch;

      await assert.rejects(
        () => client.get("/audit/logs"),
        (err: unknown) => err instanceof PlatformApiError && err.isAuthorizationError()
      );
      await assert.rejects(
        () => client.get("/users", { suppressForbiddenHandler: true }),
        (err: unknown) => err instanceof PlatformApiError && err.isAuthorizationError()
      );

      assert.deepEqual(forbiddenEndpoints, ["/audit/logs"]);
    });
  });

  describe("Single-flight refresh coordination, loop prevention, and retry safety", () => {
    test("coalesces concurrent 401 responses into a single refresh call and retries each safe request once", async () => {
      const client = new PlatformApiClient();
      let refreshCount = 0;
      let sessionRefreshed = false;
      let unauthorizedCount = 0;

      client.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          await new Promise((r) => setTimeout(r, 25));
          sessionRefreshed = true;
          return { ok: true };
        },
        onUnauthorized: () => {
          unauthorizedCount += 1;
        },
      });

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        fetchCalls.push({ url: String(input) });
        if (!sessionRefreshed) {
          return jsonResp(
            { code: "AUTHENTICATION_REQUIRED", message: "Expired access cookie" },
            401
          );
        }
        return jsonResp({
          success: true,
          data: { path: String(input) },
          timestamp: "2026-12-23T08:00:00.000Z",
        });
      }) as typeof fetch;

      const [a, b, c] = await Promise.all([
        client.get("/overview"),
        client.get("/plans"),
        client.get("/organizations"),
      ]);

      assert.equal(refreshCount, 1);
      assert.equal(unauthorizedCount, 0);
      assert.equal(fetchCalls.length, 6); // 3 initial 401s + 3 retried 200s
      assert.equal(a.success, true);
      assert.equal(b.success, true);
      assert.equal(c.success, true);
    });

    test("notifies onUnauthorized ONCE on refresh failure and never loops infinitely", async () => {
      const client = new PlatformApiClient();
      let refreshCount = 0;
      let unauthorizedCount = 0;

      client.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          await new Promise((r) => setTimeout(r, 15));
          return { ok: false, errorCode: "SESSION_EXPIRED" };
        },
        onUnauthorized: () => {
          unauthorizedCount += 1;
        },
      });

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        fetchCalls.push({ url: String(input) });
        return jsonResp({ code: "SESSION_EXPIRED", message: "Expired" }, 401);
      }) as typeof fetch;

      const settled = await Promise.allSettled([
        client.get("/overview"),
        client.get("/plans"),
        client.get("/users"),
      ]);

      assert.equal(settled.every((r) => r.status === "rejected"), true);
      assert.equal(refreshCount, 1);
      assert.equal(unauthorizedCount, 1);
      assert.equal(fetchCalls.length, 3);
    });

    test("does NOT auto-replay non-idempotent POST without Idempotency-Key after 401 refresh, but DOES replay with Idempotency-Key", async () => {
      const client = new PlatformApiClient();
      let refreshed = false;
      client.configureAuthHandlers({
        refreshSession: async () => {
          refreshed = true;
          return { ok: true };
        },
      });

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        fetchCalls.push({ url: String(input) });
        if (!refreshed) {
          return jsonResp({ code: "SESSION_EXPIRED", message: "Expired" }, 401);
        }
        return jsonResp({ success: true, data: { created: true }, timestamp: "2026-12-23T08:00:00.000Z" }, 201);
      }) as typeof fetch;

      // Without Idempotency-Key: refreshes session, skips replay!
      await assert.rejects(
        () => client.post("/plans", { name: "NoIdem" }),
        (err: unknown) => err instanceof PlatformApiError && err.statusCode === 401 && err.retrySkipped === true
      );
      assert.equal(fetchCalls.length, 1);

      // With Idempotency-Key: replays once safely!
      refreshed = false;
      fetchCalls = [];
      const res = await client.post(
        "/billing/invoices",
        { tenantId: "t1" },
        { idempotencyKey: "sa-idem-retry-12345" }
      );
      assert.equal(res.success, true);
      assert.equal(fetchCalls.length, 2);
    });

    test("never calls refreshSession on excluded auth routes or INVALID_CREDENTIALS, and stops after logout resetAuthState", async () => {
      const client = new PlatformApiClient();
      let refreshCount = 0;
      client.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          await new Promise((r) => setTimeout(r, 30));
          return { ok: true };
        },
      });

      globalThis.fetch = (async () =>
        jsonResp({ code: "INVALID_CREDENTIALS", message: "Bad password" }, 401)) as typeof fetch;

      await assert.rejects(() => client.post("/auth/login", { email: "a@b.c", password: "wrong" }));
      await assert.rejects(() => client.post("/auth/refresh", {}));
      await assert.rejects(() => client.get("/overview")); // INVALID_CREDENTIALS code never refreshes
      assert.equal(refreshCount, 0);

      // Logout mid-refresh cancels stale replay
      globalThis.fetch = (async () =>
        jsonResp({ code: "SESSION_EXPIRED", message: "Expired" }, 401)) as typeof fetch;
      const pending = client.get("/overview");
      await new Promise((r) => setTimeout(r, 5));
      client.resetAuthState();
      await assert.rejects(
        () => pending,
        (err: unknown) => err instanceof PlatformApiError && err.code === "REQUEST_CANCELLED"
      );
    });

    test("prevents automatic transient retries on non-idempotent POST and allows opt-in retries on GET", async () => {
      const client = new PlatformApiClient();
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        fetchCalls.push({ url: String(input) });
        if (fetchCalls.length === 1) {
          return jsonResp({ message: "Temp down" }, 503);
        }
        return jsonResp({ success: true, data: { ok: true }, timestamp: "2026-12-23T08:00:00.000Z" });
      }) as typeof fetch;

      await assert.rejects(() => client.post("/plans", { name: "X" }, { retries: 2, retryDelayMs: 1 }));
      assert.equal(fetchCalls.length, 1);

      fetchCalls = [];
      const res = await client.get("/overview", { retries: 2, retryDelayMs: 1 });
      assert.equal(res.success, true);
      assert.equal(fetchCalls.length, 2);
    });
  });

  describe("Request timeout, cancellation, and CSV downloads", () => {
    test("distinguishes timeout (408 REQUEST_TIMEOUT) from caller abort (499 REQUEST_CANCELLED)", async () => {
      const client = new PlatformApiClient();
      globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        })) as typeof fetch;

      await assert.rejects(
        () => client.get("/slow", { timeoutMs: 25 }),
        (err: unknown) =>
          err instanceof PlatformApiError && err.isTimeout() && err.statusCode === 408
      );

      const controller = new AbortController();
      const promise = client.get("/cancelled", { signal: controller.signal, timeoutMs: 5000 });
      setTimeout(() => controller.abort(), 15);
      await assert.rejects(
        () => promise,
        (err: unknown) =>
          err instanceof PlatformApiError && err.isCancelled() && err.statusCode === 499
      );
    });

    test("downloads CSV files with receipt headers and sanitized filename, and parses JSON error envelopes on failure", async () => {
      const client = new PlatformApiClient();
      globalThis.fetch = (async () =>
        new Response("id,action\n1,platform.audit.exported\n", {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="../../audit-logs-export.csv"',
            "X-Audit-Export-Id": "exp-1",
            "X-Audit-Export-Sha256": "a".repeat(64),
          },
        })) as typeof fetch;

      const dl = await client.download("/audit/export", { params: { action: "login" } });
      assert.equal(dl.status, 200);
      assert.equal(dl.filename, "audit-logs-export.csv");
      assert.equal(dl.auditExportId, "exp-1");
      assert.equal(dl.auditExportSha256, "a".repeat(64));
      assert.match(dl.text ?? "", /platform\.audit\.exported/);

      globalThis.fetch = (async () =>
        jsonResp({ code: "FORBIDDEN", message: "Export denied" }, 403)) as typeof fetch;

      await assert.rejects(
        () => client.download("/audit/export"),
        (err: unknown) =>
          err instanceof PlatformApiError && err.isAuthorizationError() && err.message === "Export denied"
      );
    });
  });

  describe("DTO contracts, pagination normalization, query utils, and representative services", () => {
    test("normalizes both hasPrevPage and hasPreviousPage, allows unsubscribed null/omitted planId, and supports standard/pro tiers", () => {
      const metaA = apiPaginationMetaSchema.parse({
        page: 2,
        limit: 25,
        total: 60,
        totalPages: 3,
        hasPrevPage: true,
        hasNextPage: true,
      });
      assert.equal(metaA.hasPrevPage, true);
      assert.equal(metaA.hasPreviousPage, true);

      const metaB = apiPaginationMetaSchema.parse({
        page: 2,
        limit: 25,
        total: 60,
        totalPages: 3,
        hasPreviousPage: true,
        hasNextPage: true,
      });
      assert.equal(metaB.hasPrevPage, true);
      assert.equal(metaB.hasPreviousPage, true);

      const unsubOrg = organizationSchema.parse({
        id: "org-1",
        name: "Unsubscribed School",
        code: "UNSUB",
        subdomain: "unsub",
        status: "draft",
        classification: "primary",
      });
      assert.equal(unsubOrg.planId, undefined);

      const standardPlan = subscriptionPlanSchema.parse({
        id: "plan_standard",
        name: "Standard",
        tier: "standard",
        backendTier: "standard",
        status: "published",
        priceMonthly: 5000,
        priceAnnual: 50000,
        currency: "NGN",
        maxStudents: 1500,
        maxStaff: 80,
        maxCampuses: 3,
        limits: { maxStudents: 1500, maxUsers: 80, maxCampuses: 3, maxStorageGb: 100 },
        includedModuleIds: ["mod_academics"],
        isActive: true,
      });
      assert.equal(standardPlan.tier, "standard");

      const resolvedAlias = resolveCanonicalPlatformPlanId("plan_growth");
      assert.equal(resolvedAlias.canonicalPlanId, "plan_standard");
      assert.equal(resolvedAlias.isDeprecatedAlias, true);

      const errDto = platformApiErrorResponseSchema.parse({
        success: false,
        statusCode: 403,
        error: "Forbidden",
        code: "INSUFFICIENT_PERMISSION",
        message: "Missing permission",
        requestId: "r-1",
        correlationId: "c-1",
        timestamp: "2026-12-23T08:00:00.000Z",
      });
      assert.equal(errDto.code, "INSUFFICIENT_PERMISSION");
    });

    test("serializes deterministic query params and invalidates ancestor keys on mutation", async () => {
      const qs = serializePlatformQueryParams(
        {
          z: "last",
          a: ["one", "", "two"],
          empty: "   ",
          skip: undefined,
          active: true,
          since: new Date("2026-12-23T00:00:00.000Z"),
        },
        { sortKeys: true }
      );
      assert.equal(
        qs,
        "a=one&a=two&active=true&since=2026-12-23T00%3A00%3A00.000Z&z=last"
      );

      const listQ = buildPlatformListQuery(
        { page: 2, limit: 999, status: "ALL", search: " crestview ", sortOrder: "desc" },
        { maxLimit: 100 }
      );
      assert.deepEqual(listQ, {
        page: 2,
        limit: 100,
        search: "crestview",
        sortOrder: "desc",
      });

      const listKey = platformQueryKeys.settings.item("security_session_policy");
      assert.equal(platformQueryInvalidator.getVersion(listKey), 0);
      platformQueryInvalidator.invalidate(platformQueryKeys.settings.all);
      assert.equal(platformQueryInvalidator.getVersion(listKey), 1);
    });

    test("representative platformService operations validate real backend shapes and invalidate caches", async () => {
      await withPlatformDataSourceMode("api", async () => {
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          fetchCalls.push({ url, init });

          if (url.includes("/organizations?")) {
            return jsonResp({
              success: true,
              data: [
                {
                  id: "01950000-0000-7000-8000-000000000010",
                  name: "Crestview",
                  code: "CREST",
                  slug: "crestview",
                  subdomain: "crestview",
                  status: "active",
                  classification: "combined",
                },
              ],
              meta: {
                page: 1,
                limit: 25,
                total: 1,
                totalPages: 1,
                hasNextPage: false,
                hasPrevPage: false,
              },
              timestamp: "2026-12-23T08:00:00.000Z",
            });
          }
          if (url.endsWith("/overview")) {
            return jsonResp({
              success: true,
              data: {
                asOf: "2026-12-23T08:00:00.000Z",
                tenants: { totalRegistered: 1, active: 1, trial: 0, suspended: 0, cancelled: 0, pendingOnboarding: 0 },
                subscriptionDistribution: [],
                financialSummary: {
                  currency: null,
                  isMultiCurrency: false,
                  currencies: [],
                  currencyBreakdown: [],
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
                  disclaimer: "ok",
                },
                invoicesBreakdown: { paidCount: 0, openCount: 0, pastDueCount: 0, voidCount: 0 },
                failedPaymentsCount: 0,
                activeAddonsCount: 0,
              },
              timestamp: "2026-12-23T08:00:00.000Z",
            });
          }
          if (url.includes("/oversight/students")) {
            return jsonResp({
              success: true,
              data: {
                zeroPii: true,
                totals: { totalStudents: 120, totalAdmissions: 18 },
                perTenant: [
                  {
                    tenantId: "01950000-0000-7000-8000-000000000010",
                    organizationId: "01950000-0000-7000-8000-000000000010",
                    organizationName: "Crestview",
                    organizationCode: "CREST",
                    studentsCount: 120,
                    admissionApplicationsCount: 18,
                    isReporting: true,
                  },
                ],
              },
              timestamp: "2026-12-23T08:00:00.000Z",
            });
          }
          if (url.endsWith("/settings/security_session_policy") && init?.method === "PUT") {
            return jsonResp({
              success: true,
              data: { key: "security_session_policy", value: { maxBreakGlassMinutes: 90 } },
              timestamp: "2026-12-23T08:00:00.000Z",
            });
          }
          if (url.endsWith("/billing/invoices") && init?.method === "POST") {
            const h = init.headers as Record<string, string>;
            assert.ok(h["Idempotency-Key"]?.startsWith("sa-inv-"));
            return jsonResp({
              success: true,
              data: { id: "inv-1", idempotentReplay: false },
              timestamp: "2026-12-23T08:00:00.000Z",
            }, 201);
          }
          return jsonResp({ success: false, message: "unexpected" }, 500);
        }) as typeof fetch;

        const orgs = await platformService.listOrganizationsPaginated({ page: 1, limit: 25, status: "ALL" });
        assert.equal(orgs.data.length, 1);
        assert.equal(orgs.meta.hasPreviousPage, false);

        const overview = await platformService.getOverviewMetrics();
        assert.equal(overview.data.tenants.totalRegistered, 1);

        const oversight = await platformService.getStudentsOversightAggregate();
        assert.equal(oversight.data.zeroPii, true);
        assert.equal(oversight.data.perTenant[0].studentsCount, 120);

        const settingKey = platformQueryKeys.settings.item("security_session_policy");
        assert.equal(platformQueryInvalidator.getVersion(settingKey), 0);
        await platformService.updateSetting("security_session_policy", { value: { maxBreakGlassMinutes: 90 } });
        assert.equal(platformQueryInvalidator.getVersion(settingKey), 1);

        const overviewVersionBefore = platformQueryInvalidator.getVersion(platformQueryKeys.overview());
        await platformService.generateInvoice({
          tenantId: "01950000-0000-7000-8000-000000000010",
          notes: "Test invoice",
        });
        assert.equal(
          platformQueryInvalidator.getVersion(platformQueryKeys.overview()),
          overviewVersionBefore + 1
        );
      });
    });
  });
});
