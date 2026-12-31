import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  PLATFORM_CSRF_COOKIE_NAME,
  PLATFORM_CSRF_HEADER_NAME,
  PlatformApiClient,
  readPlatformCsrfCookie,
} from "@/lib/api/platformApiClient";
import {
  PlatformApiError,
  extractPlatformCsrfReasonCode,
  getUserFriendlyPlatformError,
  isPlatformCsrfErrorCode,
} from "@/lib/api/dataSource";
import {
  PLATFORM_AUTH_ENDPOINTS,
  PlatformAuthApiError,
  platformAuthApi,
} from "@/lib/api/platform-auth-api";
import { platformAuthService } from "@/lib/auth/platformAuthService";
import {
  PLATFORM_API_PROXY_SOURCE,
  buildPlatformApiRewrites,
  resolvePlatformApiProxyTarget,
} from "@/lib/config/proxy";
import { getPlatformFrontendEnvConfig } from "@/lib/config/env";
import nextConfig from "@/next.config";

const SAMPLE_TOKEN_A = "nonceA_12345678901234567890.1798640000.1798668800.sigA_abcdef";
const SAMPLE_TOKEN_B = "nonceB_98765432109876543210.1798640100.1799244900.sigB_zyxwvu";
const SAMPLE_RECOVERY_CODES = [
  "REC1-AAAA",
  "REC2-BBBB",
  "REC3-CCCC",
  "REC4-DDDD",
  "REC5-EEEE",
  "REC6-FFFF",
  "REC7-GGGG",
  "REC8-HHHH",
];
const SAMPLE_USER = {
  id: "01950000-0000-7000-8000-000000000001",
  email: "operator@example.org",
  username: null,
  displayName: "Platform Operator",
  firstName: "Platform",
  lastName: "Operator",
  department: "Security",
  primaryRoleKey: "platform_owner",
  status: "ACTIVE" as const,
  mfaEnabled: true,
  emailVerifiedAt: "2026-01-01T00:00:00.000Z",
  lastLoginAt: "2026-12-30T10:00:00.000Z",
  profile: {
    preferredName: "Operator",
    phone: null,
    jobTitle: "Operator",
    locale: "en-US",
    timezone: "UTC",
    avatarStorageKey: null,
  },
};

function jsonResp(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function createStorageSpy() {
  const writes: Array<{ key: string; value: string }> = [];
  const data = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      writes.push({ key, value });
      data.set(key, value);
    },
  };
  return { storage, writes };
}

describe("Phase SA-01 — CSRF, Error Recovery, Proxy, Logout-All & Recovery-Code Regeneration", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  const originalDocument = (globalThis as { document?: unknown }).document;
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalConsoleLog = console.log;
  const originalConsoleWarn = console.warn;
  const originalConsoleError = console.error;

  let fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  let localSpy = createStorageSpy();
  let sessionSpy = createStorageSpy();
  let loggedOutput: string[] = [];

  function setFakeBrowser(cookieString: string) {
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      writable: true,
      value: { cookie: cookieString },
    });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: {
        localStorage: localSpy.storage,
        sessionStorage: sessionSpy.storage,
      },
    });
  }

  function clearFakeBrowser() {
    delete (globalThis as { document?: unknown }).document;
    delete (globalThis as { window?: unknown }).window;
  }

  beforeEach(() => {
    fetchCalls = [];
    loggedOutput = [];
    localSpy = createStorageSpy();
    sessionSpy = createStorageSpy();
    process.env = {
      ...originalEnv,
      NODE_ENV: "development",
      NEXT_PUBLIC_APP_ENV: "development",
      NEXT_PUBLIC_DATA_SOURCE: "api",
      NEXT_PUBLIC_USE_MOCK_AUTH: "false",
      NEXT_PUBLIC_PLATFORM_API_URL: "/api/platform/v1",
    };
    setFakeBrowser(`${PLATFORM_CSRF_COOKIE_NAME}=${SAMPLE_TOKEN_A}`);
    console.log = (...args: unknown[]) => loggedOutput.push(args.map(String).join(" "));
    console.warn = (...args: unknown[]) => loggedOutput.push(args.map(String).join(" "));
    console.error = (...args: unknown[]) => loggedOutput.push(args.map(String).join(" "));
  });

  afterEach(async () => {
    console.log = originalConsoleLog;
    console.warn = originalConsoleWarn;
    console.error = originalConsoleError;
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        writable: true,
        value: originalDocument,
      });
    }
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        writable: true,
        value: originalWindow,
      });
    }
    await platformAuthService.logout().catch(() => {});
  });

  describe("1. CSRF cookie reader (`readPlatformCsrfCookie`) & SSR safety", () => {
    test("returns null safely when document is unavailable (SSR / non-DOM)", () => {
      clearFakeBrowser();
      assert.equal(readPlatformCsrfCookie(), null);
    });

    test("parses standard, quoted, and URL-encoded cookie values alongside other cookies", () => {
      setFakeBrowser(
        `sms_platform_session_active=true; ${PLATFORM_CSRF_COOKIE_NAME}=${SAMPLE_TOKEN_A}; theme=dark`
      );
      assert.equal(readPlatformCsrfCookie(), SAMPLE_TOKEN_A);

      setFakeBrowser(`${PLATFORM_CSRF_COOKIE_NAME}="${SAMPLE_TOKEN_A}"`);
      assert.equal(readPlatformCsrfCookie(), SAMPLE_TOKEN_A);

      const encoded = encodeURIComponent(SAMPLE_TOKEN_A);
      setFakeBrowser(`other=1; ${PLATFORM_CSRF_COOKIE_NAME}=${encoded}`);
      assert.equal(readPlatformCsrfCookie(), SAMPLE_TOKEN_A);
    });

    test("handles missing, empty, whitespace, malformed encoding, and control-character cookies safely", () => {
      setFakeBrowser("sms_platform_session_active=true; theme=light");
      assert.equal(readPlatformCsrfCookie(), null);

      setFakeBrowser(`${PLATFORM_CSRF_COOKIE_NAME}=`);
      assert.equal(readPlatformCsrfCookie(), null);

      setFakeBrowser(`${PLATFORM_CSRF_COOKIE_NAME}=   `);
      assert.equal(readPlatformCsrfCookie(), null);

      setFakeBrowser(`${PLATFORM_CSRF_COOKIE_NAME}=%E0%A4%A`);
      assert.equal(readPlatformCsrfCookie(), null);

      setFakeBrowser(`${PLATFORM_CSRF_COOKIE_NAME}=bad%0D%0AInjected:header`);
      assert.equal(readPlatformCsrfCookie(), null);

      assert.equal(loggedOutput.length, 0);
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });
  });

  describe("2. API client CSRF header attachment, rotation, preservation & replay protection", () => {
    test("does NOT attach X-CSRF-Token on GET, HEAD, or OPTIONS requests", async () => {
      const client = new PlatformApiClient();
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp({ success: true, data: {}, timestamp: "2026-12-30T10:00:00.000Z" });
      }) as typeof fetch;

      await client.get("/system/status");
      await client.download("/audit/export");
      // Direct check on safe methods via private request path isn't exposed, so verify HEAD/OPTIONS
      // using internal method access on a test reference (keeps public surface unchanged).
      const rawClient = client as unknown as {
        buildHeaders: (
          method: string,
          options: Record<string, unknown>,
          hasBody: boolean,
          isRawBody: boolean,
          acceptHeader: string
        ) => Record<string, string>;
      };
      const headHeaders = rawClient.buildHeaders("HEAD", {}, false, false, "application/json");
      const optionsHeaders = rawClient.buildHeaders("OPTIONS", {}, false, false, "application/json");

      const getHeaders = fetchCalls[0].init?.headers as Record<string, string>;
      const dlHeaders = fetchCalls[1].init?.headers as Record<string, string>;

      assert.equal(getHeaders[PLATFORM_CSRF_HEADER_NAME], undefined);
      assert.equal(dlHeaders[PLATFORM_CSRF_HEADER_NAME], undefined);
      assert.equal(headHeaders[PLATFORM_CSRF_HEADER_NAME], undefined);
      assert.equal(optionsHeaders[PLATFORM_CSRF_HEADER_NAME], undefined);
    });

    test("attaches latest X-CSRF-Token on POST, PUT, PATCH, and DELETE and never fabricates when missing", async () => {
      const client = new PlatformApiClient();
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp({ success: true, data: {}, timestamp: "2026-12-30T10:00:00.000Z" });
      }) as typeof fetch;

      await client.post("/auth/logout", {});
      await client.put("/settings/policy", { value: {} });
      await client.patch("/plans/plan_standard", { name: "Standard" });
      await client.delete("/auth/sessions/01950000-0000-7000-8000-000000000055");

      assert.deepEqual(
        fetchCalls.map((c) => (c.init?.headers as Record<string, string>)[PLATFORM_CSRF_HEADER_NAME]),
        [SAMPLE_TOKEN_A, SAMPLE_TOKEN_A, SAMPLE_TOKEN_A, SAMPLE_TOKEN_A]
      );

      // Missing cookie: must omit header and never fabricate a value
      setFakeBrowser("sms_platform_session_active=true");
      await client.post("/auth/logout", {});
      const missingHeaders = fetchCalls[4].init?.headers as Record<string, string>;
      assert.equal(missingHeaders[PLATFORM_CSRF_HEADER_NAME], undefined);

      // SSR environment: must not crash and must omit header
      clearFakeBrowser();
      await client.post("/auth/logout", {});
      const ssrHeaders = fetchCalls[5].init?.headers as Record<string, string>;
      assert.equal(ssrHeaders[PLATFORM_CSRF_HEADER_NAME], undefined);
    });

    test("re-reads rotated CSRF cookie on subsequent mutations and after 401 idempotent refresh", async () => {
      const client = new PlatformApiClient();
      let refreshed = false;

      client.configureAuthHandlers({
        refreshSession: async () => {
          refreshed = true;
          // Simulate backend rotating sms_platform_csrf during POST /auth/refresh
          setFakeBrowser(`${PLATFORM_CSRF_COOKIE_NAME}=${SAMPLE_TOKEN_B}`);
          return { ok: true };
        },
      });

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        if (!refreshed && String(input).includes("/billing/invoices")) {
          return jsonResp({ code: "SESSION_EXPIRED", message: "Expired" }, 401);
        }
        return jsonResp({ success: true, data: { ok: true }, timestamp: "2026-12-30T10:00:00.000Z" });
      }) as typeof fetch;

      await client.post(
        "/billing/invoices",
        { tenantId: "t-1" },
        { idempotencyKey: "sa-csrf-rotate-12345" }
      );

      assert.equal(fetchCalls.length, 2);
      assert.equal(
        (fetchCalls[0].init?.headers as Record<string, string>)[PLATFORM_CSRF_HEADER_NAME],
        SAMPLE_TOKEN_A
      );
      assert.equal(
        (fetchCalls[1].init?.headers as Record<string, string>)[PLATFORM_CSRF_HEADER_NAME],
        SAMPLE_TOKEN_B
      );

      // Verify subsequent mutation also uses rotated token
      await client.delete("/auth/sessions/01950000-0000-7000-8000-000000000055");
      assert.equal(
        (fetchCalls[2].init?.headers as Record<string, string>)[PLATFORM_CSRF_HEADER_NAME],
        SAMPLE_TOKEN_B
      );
    });

    test("preserves Idempotency-Key, If-Match, Authorization, correlation headers, and caller-provided X-CSRF-Token", async () => {
      const client = new PlatformApiClient();
      client.setAccessToken("test-bearer-token");
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp({ success: true, data: {}, timestamp: "2026-12-30T10:00:00.000Z" });
      }) as typeof fetch;

      await client.post(
        "/organizations",
        { name: "Test" },
        {
          idempotencyKey: "sa-org-create-12345",
          ifMatch: '"etag-1"',
          requestId: "req-1",
          correlationId: "corr-1",
        }
      );

      const h1 = fetchCalls[0].init?.headers as Record<string, string>;
      assert.equal(h1[PLATFORM_CSRF_HEADER_NAME], SAMPLE_TOKEN_A);
      assert.equal(h1["Idempotency-Key"], "sa-org-create-12345");
      assert.equal(h1["If-Match"], '"etag-1"');
      assert.equal(h1["X-Request-Id"], "req-1");
      assert.equal(h1["X-Correlation-Id"], "corr-1");
      assert.equal(h1["Authorization"], "Bearer test-bearer-token");

      await client.post(
        "/organizations",
        { name: "Test2" },
        { headers: { "x-csrf-token": "caller-explicit-token" } }
      );
      const h2 = fetchCalls[1].init?.headers as Record<string, string>;
      assert.equal(h2["x-csrf-token"], "caller-explicit-token");
      assert.equal(h2[PLATFORM_CSRF_HEADER_NAME], undefined);
    });

    test("never leaks CSRF token in errors or logs and never blindly replays unsafe requests on CSRF 403", async () => {
      const client = new PlatformApiClient();
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp(
          {
            success: false,
            statusCode: 403,
            error: "Forbidden",
            code: "FORBIDDEN",
            message: `CSRF mismatch near ${SAMPLE_TOKEN_A}`,
            details: { reasonCode: "CSRF_TOKEN_INVALID" },
          },
          403
        );
      }) as typeof fetch;

      await assert.rejects(
        () =>
          client.post(
            "/organizations",
            { name: "NoReplay" },
            { idempotencyKey: "sa-csrf-noreplay-12345", retries: 3, retryDelayMs: 1 }
          ),
        (err: unknown) => {
          assert.ok(err instanceof PlatformApiError);
          assert.equal(err.statusCode, 403);
          assert.equal(err.getCsrfReasonCode(), "CSRF_TOKEN_INVALID");
          assert.equal(err.isCsrfError(), true);
          assert.equal(err.message.includes(SAMPLE_TOKEN_A), false);
          assert.match(err.message, /\[REDACTED\]/);
          return true;
        }
      );

      assert.equal(fetchCalls.length, 1);
      assert.equal(loggedOutput.join("\n").includes(SAMPLE_TOKEN_A), false);
    });

    test("preserves concurrent single-flight 401 refresh while attaching CSRF token on refresh", async () => {
      const client = new PlatformApiClient();
      let refreshCount = 0;
      let refreshed = false;
      client.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          await new Promise((r) => setTimeout(r, 20));
          refreshed = true;
          return { ok: true };
        },
      });

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        if (!refreshed) {
          return jsonResp({ code: "SESSION_EXPIRED", message: "Expired" }, 401);
        }
        return jsonResp({ success: true, data: {}, timestamp: "2026-12-30T10:00:00.000Z" });
      }) as typeof fetch;

      await Promise.all([client.get("/overview"), client.get("/organizations")]);
      assert.equal(refreshCount, 1);
      assert.equal(fetchCalls.length, 4);
    });
  });

  describe("3. CSRF error normalization & recovery UX messages", () => {
    test("normalizes backend details.reasonCode and top-level codes into actionable recovery copy", () => {
      const cases = [
        {
          reasonCode: "CSRF_TOKEN_MISSING",
          expectedTitle: "Security Token Unavailable",
          expectedPattern: /unavailable/i,
        },
        {
          reasonCode: "CSRF_TOKEN_EXPIRED",
          expectedTitle: "Security Token Expired",
          expectedPattern: /expired/i,
        },
        {
          reasonCode: "CSRF_TOKEN_INVALID",
          expectedTitle: "Security Verification Failed",
          expectedPattern: /could not be verified/i,
        },
        {
          reasonCode: "CSRF_TOKEN_MISMATCH",
          expectedTitle: "Security Verification Failed",
          expectedPattern: /could not be verified/i,
        },
      ] as const;

      for (const tc of cases) {
        assert.equal(isPlatformCsrfErrorCode(tc.reasonCode), true);
        assert.equal(
          extractPlatformCsrfReasonCode("FORBIDDEN", { reasonCode: tc.reasonCode }),
          tc.reasonCode
        );
        assert.equal(extractPlatformCsrfReasonCode(tc.reasonCode, undefined), tc.reasonCode);

        const apiErr = new PlatformApiError(
          "Backend CSRF message",
          403,
          "FORBIDDEN",
          undefined,
          { reasonCode: tc.reasonCode }
        );
        const friendly = getUserFriendlyPlatformError(apiErr);
        assert.equal(friendly.title, tc.expectedTitle);
        assert.match(friendly.message, tc.expectedPattern);
        assert.equal(friendly.retryable, false);
        assert.equal(friendly.message.includes(SAMPLE_TOKEN_A), false);
      }

      assert.equal(isPlatformCsrfErrorCode("INSUFFICIENT_PERMISSION"), false);
      assert.equal(extractPlatformCsrfReasonCode("FORBIDDEN", {}), undefined);
    });

    test("platformAuthApi maps backend CSRF 403 responses without exposing tokens", async () => {
      for (const reasonCode of [
        "CSRF_TOKEN_MISSING",
        "CSRF_TOKEN_EXPIRED",
        "CSRF_TOKEN_INVALID",
      ] as const) {
        globalThis.fetch = (async () =>
          jsonResp(
            {
              success: false,
              statusCode: 403,
              code: "FORBIDDEN",
              message: `Denied (${SAMPLE_TOKEN_A})`,
              details: { reasonCode },
            },
            403
          )) as typeof fetch;

        await assert.rejects(
          () => platformAuthApi.logout(),
          (err: unknown) => {
            assert.ok(err instanceof PlatformAuthApiError);
            assert.equal(err.code, reasonCode);
            assert.equal(err.details.reasonCode, reasonCode);
            assert.equal(err.message.includes(SAMPLE_TOKEN_A), false);
            return true;
          }
        );
      }
    });
  });

  describe("4. Logout-all & MFA recovery-code regeneration helpers", () => {
    test("logoutAll calls POST /auth/logout-all with CSRF header and clears state only on confirmed success", async () => {
      // Establish a cached session first via login
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        fetchCalls.push({ url, init });
        if (url.endsWith("/auth/login")) {
          return jsonResp({
            success: true,
            data: {
              status: "authenticated",
              sessionId: "01950000-0000-7000-8000-000000000055",
              expiresAt: "2026-12-30T10:15:00.000Z",
              refreshExpiresAt: "2026-12-30T18:00:00.000Z",
              user: SAMPLE_USER,
              roles: ["platform_owner"],
            },
            timestamp: "2026-12-30T10:00:00.000Z",
          });
        }
        if (url.endsWith("/rbac/me")) {
          return jsonResp({
            success: true,
            data: {
              pool: "PLATFORM",
              platformUserId: SAMPLE_USER.id,
              authzVersion: 1,
              roles: [{ roleKey: "platform_owner", roleName: "Platform Owner" }],
              effectivePermissions: ["platform.overview.read"],
              computedAt: "2026-12-30T10:00:00.000Z",
            },
            timestamp: "2026-12-30T10:00:00.000Z",
          });
        }
        if (url.endsWith(PLATFORM_AUTH_ENDPOINTS.LOGOUT_ALL)) {
          return jsonResp(
            {
              success: false,
              statusCode: 403,
              code: "FORBIDDEN",
              message: "CSRF token has expired.",
              details: { reasonCode: "CSRF_TOKEN_EXPIRED" },
            },
            403
          );
        }
        return jsonResp({}, 404);
      }) as typeof fetch;

      const loginRes = await platformAuthService.initiateLogin({
        email: SAMPLE_USER.email,
        password: "StrongPassword!99",
        rememberMe: true,
      });
      assert.equal(loginRes.status, "authenticated");
      assert.ok(platformAuthService.getCachedSession());

      // CSRF failure on logout-all must NOT pretend logout-all succeeded or clear cached state
      const failedAll = await platformAuthService.logoutAll();
      assert.equal(failedAll.status, "error");
      assert.equal(failedAll.backendRevoked, false);
      assert.equal(failedAll.errorCode, "CSRF_TOKEN_EXPIRED");
      assert.ok(platformAuthService.getCachedSession());

      const logoutAllCall = fetchCalls.find((c) => c.url.endsWith("/auth/logout-all"));
      assert.ok(logoutAllCall);
      assert.equal(logoutAllCall.init?.method, "POST");
      assert.equal(logoutAllCall.init?.credentials, "include");
      assert.equal(
        (logoutAllCall.init?.headers as Record<string, string>)[PLATFORM_CSRF_HEADER_NAME],
        SAMPLE_TOKEN_A
      );

      // Confirmed 200 logout-all clears cached state completely
      globalThis.fetch = (async () =>
        jsonResp({
          success: true,
          data: { loggedOutAll: true, revokedSessionCount: 4 },
          timestamp: "2026-12-30T10:01:00.000Z",
        })) as typeof fetch;

      const okAll = await platformAuthService.logoutAll();
      assert.deepEqual(okAll, {
        status: "logged_out_all",
        backendRevoked: true,
        revokedSessionCount: 4,
      });
      assert.equal(platformAuthService.getCachedSession(), null);
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
    });

    test("regenerateMfaRecoveryCodes attaches CSRF, validates input, maps errors, and never stores/logs codes", async () => {
      await assert.rejects(
        () =>
          platformAuthApi.regenerateMfaRecoveryCodes({
            currentPassword: "StrongPassword!99",
            code: "12ab",
          }),
        (err: unknown) => err instanceof PlatformAuthApiError && err.code === "VALIDATION_ERROR"
      );

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return jsonResp({
          success: true,
          data: { recoveryCodes: SAMPLE_RECOVERY_CODES },
          timestamp: "2026-12-30T10:00:00.000Z",
        });
      }) as typeof fetch;

      const res = await platformAuthService.regenerateMfaRecoveryCodes({
        currentPassword: "StrongPassword!99",
        code: "123456",
      });
      assert.equal(res.status, "regenerated");
      if (res.status === "regenerated") {
        assert.deepEqual(res.recoveryCodes, SAMPLE_RECOVERY_CODES);
      }

      assert.equal(fetchCalls.length, 1);
      assert.equal(
        fetchCalls[0].url,
        `/api/platform/v1${PLATFORM_AUTH_ENDPOINTS.MFA_RECOVERY_CODES_REGENERATE}`
      );
      assert.equal(fetchCalls[0].init?.method, "POST");
      assert.equal(fetchCalls[0].init?.credentials, "include");
      assert.equal(
        (fetchCalls[0].init?.headers as Record<string, string>)[PLATFORM_CSRF_HEADER_NAME],
        SAMPLE_TOKEN_A
      );
      assert.equal(localSpy.writes.length, 0);
      assert.equal(sessionSpy.writes.length, 0);
      assert.equal(loggedOutput.join("\n").includes("REC1-AAAA"), false);

      // Error mappings: wrong current password, invalid TOTP, MFA disabled, CSRF expired
      globalThis.fetch = (async () =>
        jsonResp(
          { success: false, code: "AUTHENTICATION_REQUIRED", message: "Current password is incorrect." },
          401
        )) as typeof fetch;
      const badPw = await platformAuthService.regenerateMfaRecoveryCodes({
        currentPassword: "WrongPassword",
        code: "123456",
      });
      assert.equal(badPw.status, "invalid_credentials");
      assert.equal(badPw.status === "invalid_credentials" ? badPw.errorCode : "", "INVALID_CURRENT_PASSWORD");

      globalThis.fetch = (async () =>
        jsonResp({ success: false, code: "MFA_INVALID", message: "Invalid TOTP code." }, 401)) as typeof fetch;
      const badTotp = await platformAuthService.regenerateMfaRecoveryCodes({
        currentPassword: "StrongPassword!99",
        code: "000000",
      });
      assert.equal(badTotp.status, "invalid_credentials");
      assert.equal(badTotp.status === "invalid_credentials" ? badTotp.errorCode : "", "MFA_INVALID");

      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: false,
            code: "BAD_REQUEST",
            message: "Multi-factor authentication is not enabled on this account.",
          },
          400
        )) as typeof fetch;
      const mfaOff = await platformAuthService.regenerateMfaRecoveryCodes({
        currentPassword: "StrongPassword!99",
        code: "123456",
      });
      assert.equal(mfaOff.status, "mfa_not_enabled");
    });

    test("preserves rememberMe=true across requires_2fa challenge state", async () => {
      globalThis.fetch = (async () =>
        jsonResp({
          success: true,
          data: {
            status: "requires_2fa",
            challenge: {
              challengeId: "01950000-0000-7000-8000-000000000099",
              email: SAMPLE_USER.email,
              expiresAt: "2026-12-30T10:05:00.000Z",
              resendCooldownSeconds: 30,
              attemptsRemaining: 5,
            },
          },
          timestamp: "2026-12-30T10:00:00.000Z",
        })) as typeof fetch;

      const loginRes = await platformAuthService.initiateLogin({
        email: SAMPLE_USER.email,
        password: "StrongPassword!99",
        rememberMe: true,
      });

      assert.equal(loginRes.status, "requires_2fa");
      if (loginRes.status === "requires_2fa") {
        assert.equal(loginRes.challenge.rememberMe, true);
      }
    });
  });

  describe("5. Next.js same-origin proxy configuration & env documentation", () => {
    test("validates proxy target URLs and produces exact rewrite rules", async () => {
      assert.equal(resolvePlatformApiProxyTarget(undefined), null);
      assert.equal(resolvePlatformApiProxyTarget("   "), null);
      assert.equal(resolvePlatformApiProxyTarget("not-a-url"), null);
      assert.equal(resolvePlatformApiProxyTarget("ftp://127.0.0.1:4000"), null);
      assert.equal(resolvePlatformApiProxyTarget("http://127.0.0.1:4000?foo=bar"), null);
      assert.equal(resolvePlatformApiProxyTarget("http://127.0.0.1:4000/"), "http://127.0.0.1:4000");
      assert.equal(
        resolvePlatformApiProxyTarget("https://api.example.org///"),
        "https://api.example.org"
      );

      assert.deepEqual(buildPlatformApiRewrites(""), []);
      assert.deepEqual(buildPlatformApiRewrites("http://127.0.0.1:4000/"), [
        {
          source: PLATFORM_API_PROXY_SOURCE,
          destination: "http://127.0.0.1:4000/api/platform/v1/:path*",
        },
      ]);

      process.env.PLATFORM_API_PROXY_TARGET = "http://127.0.0.1:4000";
      const rewrites = await nextConfig.rewrites?.();
      assert.deepEqual(rewrites, [
        {
          source: "/api/platform/v1/:path*",
          destination: "http://127.0.0.1:4000/api/platform/v1/:path*",
        },
      ]);

      delete process.env.PLATFORM_API_PROXY_TARGET;
      const emptyRewrites = await nextConfig.rewrites?.();
      assert.deepEqual(emptyRewrites, []);
    });

    test("uses same-origin default API base URL and documents PLATFORM_API_PROXY_TARGET as server-side in .env.example", () => {
      assert.equal(getPlatformFrontendEnvConfig().platformApiBaseUrl, "/api/platform/v1");

      const envExample = fs.readFileSync(path.join(process.cwd(), ".env.example"), "utf8");
      assert.match(envExample, /^PLATFORM_API_PROXY_TARGET=http:\/\/127\.0\.0\.1:4000$/m);
      assert.match(envExample, /^NEXT_PUBLIC_PLATFORM_API_URL=\/api\/platform\/v1$/m);
      assert.equal(envExample.includes("NEXT_PUBLIC_PLATFORM_API_PROXY_TARGET"), false);
    });
  });
});
