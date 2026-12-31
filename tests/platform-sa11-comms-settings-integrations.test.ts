import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  canPublishNoticeStatus,
  createNoticeInputSchema,
  filterLoadedNotices,
  interpretNoticeDeliveryStatus,
  maskEmailForDisplay,
  platformNoticeDeliveryDtoSchema,
  platformNoticeDtoSchema,
  sanitizePlatformModuleError,
} from "../lib/communications/communicationsManagement";
import { platformCommunicationsApi } from "../lib/api/platformCommunicationsApi";
import {
  billingDunningPolicySettingSchema,
  classifyPlatformSettingKey,
  computeSettingDiff,
  findSensitiveSettingViolation,
  maintenanceModeSettingSchema,
  registrationPolicySettingSchema,
  sanitizeSettingValueEntries,
  securitySessionPolicySettingSchema,
} from "../lib/platform-config/settingsManagement";
import {
  apiClientDtoSchema,
  createApiClientInputSchema,
  createWebhookInputSchema,
  integrationCatalogItemDtoSchema,
  isPaymentGatewayCatalogEntry,
  isSafeCredentialReference,
  maskOneTimeSecret,
  platformWebhookDtoSchema,
  safeWebhookHttpsUrlSchema,
  tenantIntegrationDtoSchema,
  upsertTenantIntegrationInputSchema,
  webhookDeliveryDtoSchema,
} from "../lib/integrations/integrationsManagement";
import { platformIntegrationsApi } from "../lib/api/platformIntegrationsApi";
import { platformService } from "../lib/api/platformService";
import { platformApiClient } from "../lib/api/platformApiClient";
import { evaluatePlatformRouteAccess } from "../lib/iam/rbac";
import { CANONICAL_ROLE_BY_KEY } from "../lib/iam/canonicalCatalog";

const ORG_ID = "01950000-0000-7000-8000-000000000001";
const NOTICE_ID = "01950000-0000-7000-8000-000000000010";
const CLIENT_ID = "01950000-0000-7000-8000-000000000020";
const WEBHOOK_ID = "01950000-0000-7000-8000-000000000030";
const DELIVERY_ID = "01950000-0000-7000-8000-000000000040";
const ACTOR_ID = "01950000-0000-7000-8000-000000000099";
const NOW = "2026-12-31T08:00:00.000Z";

function makeJsonResponse(
  data: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(
    JSON.stringify({
      success: status >= 200 && status < 300,
      data,
      timestamp: NOW,
      ...(status >= 400 ? data as Record<string, unknown> : {}),
    }),
    {
      status,
      headers: { "content-type": "application/json", ...headers },
    }
  );
}

function actorForRole(roleKey: string) {
  const role = CANONICAL_ROLE_BY_KEY.get(roleKey);
  assert.ok(role, `Expected canonical role ${roleKey}`);
  return {
    user: { id: ACTOR_ID, name: "Test Operator", role: roleKey, status: "ACTIVE" },
    primaryRole: roleKey,
    permissions: [...role.permissionKeys],
  };
}

describe("Phase SA-11 — Communications, Settings & Integrations", () => {
  const originalFetch = globalThis.fetch;
  const originalDocument = (globalThis as { document?: unknown }).document;
  const recordedCalls: Array<{ url: string; method: string; headers: Headers; body: string }> = [];

  beforeEach(() => {
    recordedCalls.length = 0;
    (globalThis as { document?: unknown }).document = {
      cookie: "sms_platform_csrf=sa11_csrf_token_1234567890",
    };
    platformApiClient.configureAuthHandlers({});
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
    platformApiClient.configureAuthHandlers({});
  });

  // ─── Communications ────────────────────────────────────────────────────────
  describe("1. Communications Domain & API", () => {
    it("masks email addresses and strips unexpected secret fields from notice responses", () => {
      assert.equal(maskEmailForDisplay("admin@school.org"), "ad***@school.org");
      assert.equal(maskEmailForDisplay("a@b.co"), "a***@b.co");
      assert.equal(maskEmailForDisplay(null), "—");

      const parsedNotice = platformNoticeDtoSchema.parse({
        id: NOTICE_ID,
        title: "Maintenance Window\u0000",
        body: "Line 1\nLine 2\u0007",
        category: "MAINTENANCE",
        severity: "HIGH",
        status: "DRAFT",
        targetType: "GLOBAL",
        targetPlanIds: [],
        targetTenantIds: [],
        requiresAcknowledgement: false,
        deliverViaEmail: true,
        deliverInApp: true,
        createdBy: ACTOR_ID,
        createdAt: NOW,
        updatedAt: NOW,
        secretInternalField: "should_be_stripped",
      });
      assert.equal(parsedNotice.title, "Maintenance Window");
      assert.equal(parsedNotice.body, "Line 1\nLine 2");
      assert.equal("secretInternalField" in parsedNotice, false);

      const delivery = platformNoticeDeliveryDtoSchema.parse({
        id: DELIVERY_ID,
        noticeId: NOTICE_ID,
        tenantId: ORG_ID,
        channel: "EMAIL",
        status: "DELIVERED",
        recipient: "bursar@academy.edu",
        errorMessage: "Failed with Bearer secret_token_abcdef123456",
        deliveredAt: NOW,
        createdAt: NOW,
      });
      assert.equal(delivery.recipientMasked, "bu***@academy.edu");
      assert.equal(delivery.errorMessage?.includes("secret_token_abcdef123456"), false);
      assert.equal("recipient" in delivery, false);
    });

    it("never claims confirmed external delivery for any notice status", () => {
      const cases = [
        ["IN_APP", "DELIVERED"],
        ["EMAIL", "DELIVERED"],
        ["EMAIL", "QUEUED"],
        ["EMAIL", "PROCESSING"],
        ["EMAIL", "ACCEPTED"],
        ["EMAIL", "REQUEUED"],
        ["EMAIL", "FAILED"],
        ["SMS", "DELIVERED"],
        ["EMAIL", "MYSTERY_STATE"],
      ] as const;

      for (const [channel, status] of cases) {
        const result = interpretNoticeDeliveryStatus(channel, status);
        assert.equal(
          result.isConfirmedExternalDelivery,
          false,
          `${channel}/${status} must never claim confirmed external delivery`
        );
      }
      assert.match(
        interpretNoticeDeliveryStatus("EMAIL", "DELIVERED").label,
        /Unconfirmed/i
      );
      assert.match(
        interpretNoticeDeliveryStatus("IN_APP", "DELIVERED").label,
        /In-App Row/i
      );
      assert.match(
        interpretNoticeDeliveryStatus("EMAIL", "REQUEUED").explanation,
        /NOT proof/i
      );
    });

    it("enforces strict notice creation rules and blocks republishing PUBLISHED notices", () => {
      assert.equal(canPublishNoticeStatus("DRAFT"), true);
      assert.equal(canPublishNoticeStatus("SCHEDULED"), true);
      assert.equal(canPublishNoticeStatus("PUBLISHED"), false);
      assert.equal(canPublishNoticeStatus("EXPIRED"), false);
      assert.equal(canPublishNoticeStatus("ARCHIVED"), false);

      assert.equal(
        createNoticeInputSchema.safeParse({
          title: "Test",
          body: "Hello world",
          targetType: "TENANTS",
          targetTenantIds: [],
          deliverInApp: true,
        }).success,
        false
      );
      assert.equal(
        createNoticeInputSchema.safeParse({
          title: "Test",
          body: "Hello world",
          targetType: "GLOBAL",
          deliverInApp: false,
          deliverViaEmail: false,
        }).success,
        false
      );
      assert.equal(
        createNoticeInputSchema.safeParse({
          title: "Test",
          body: "Hello world",
          publishImmediately: true,
          scheduledPublishAt: "2027-01-01T00:00:00.000Z",
        }).success,
        false
      );
      assert.equal(
        createNoticeInputSchema.safeParse({
          title: "Test\u0007",
          body: "Hello world",
        }).success,
        false
      );
      assert.equal(
        createNoticeInputSchema.safeParse({
          title: "Valid Notice",
          body: "Valid notice body",
          targetType: "GLOBAL",
          deliverInApp: true,
          deliverViaEmail: false,
        }).success,
        true
      );
    });

    it("forwards only status on GET /notices, attaches CSRF on POST, disables auto-retry on 503, and avoids replay on 401 refresh", async () => {
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const headers = new Headers(init?.headers);
        recordedCalls.push({ url, method, headers, body: String(init?.body ?? "") });
        if (url.includes("/notices?") && method === "GET") {
          return makeJsonResponse({ items: [] });
        }
        if (url.endsWith("/notices") && method === "POST") {
          return makeJsonResponse({ message: "Unavailable" }, 503);
        }
        return makeJsonResponse({ message: "Unauthorized" }, 401);
      };

      await platformCommunicationsApi.listNotices({ status: "DRAFT" });
      assert.match(recordedCalls[0].url, /\/notices\?status=DRAFT$/);

      await assert.rejects(() =>
        platformCommunicationsApi.createNotice({
          title: "Draft notice",
          body: "Body text here",
          category: "GENERAL",
          severity: "LOW",
          targetType: "GLOBAL",
          targetPlanIds: [],
          targetTenantIds: [],
          requiresAcknowledgement: false,
          deliverInApp: true,
          deliverViaEmail: false,
          publishImmediately: false,
        })
      );
      const postCalls = recordedCalls.filter((c) => c.method === "POST");
      assert.equal(postCalls.length, 1, "must NOT auto-retry POST /notices on 503");
      assert.equal(
        postCalls[0].headers.get("X-CSRF-Token"),
        "sa11_csrf_token_1234567890"
      );

      // Verify 401 refresh does NOT replay publishNotice mutation
      recordedCalls.length = 0;
      let refreshCount = 0;
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          return true;
        },
      });
      await assert.rejects(() => platformCommunicationsApi.publishNotice(NOTICE_ID));
      assert.equal(refreshCount, 1);
      assert.equal(
        recordedCalls.filter((c) => c.url.endsWith("/publish")).length,
        1,
        "must NOT replay publish mutation after 401 refresh"
      );
    });

    it("filters loaded notices cleanly without fixture fallback on 403/500", async () => {
      const sample = [
        platformNoticeDtoSchema.parse({
          id: NOTICE_ID,
          title: "Billing Maintenance",
          body: "Scheduled check",
          category: "BILLING",
          severity: "HIGH",
          status: "DRAFT",
          targetType: "GLOBAL",
          createdBy: ACTOR_ID,
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ];
      assert.equal(
        filterLoadedNotices(sample, {
          search: "billing",
          category: "BILLING",
          targetType: "GLOBAL",
          severity: "HIGH",
        }).length,
        1
      );
      assert.equal(
        filterLoadedNotices(sample, {
          search: "unrelated",
          category: "ALL",
          targetType: "ALL",
          severity: "ALL",
        }).length,
        0
      );

      globalThis.fetch = async () =>
        makeJsonResponse({ error: "FORBIDDEN", code: "INSUFFICIENT_PERMISSION", message: "Denied" }, 403);
      await assert.rejects(
        () => platformCommunicationsApi.listNotices(),
        (err: unknown) => {
          const sanitized = sanitizePlatformModuleError(err, "Notices", "Fallback");
          assert.equal(sanitized.isPermissionDenied, true);
          assert.equal(sanitized.statusCode, 403);
          return true;
        }
      );
    });
  });

  // ─── Settings ──────────────────────────────────────────────────────────────
  describe("2. Platform Settings Domain & Zero-Secret Safety", () => {
    it("classifies known keys editable, migration markers read-only, and unknown keys read-only", () => {
      assert.equal(classifyPlatformSettingKey("maintenance_mode"), "editable_known");
      assert.equal(classifyPlatformSettingKey("registration_policy"), "editable_known");
      assert.equal(classifyPlatformSettingKey("billing_dunning_policy"), "editable_known");
      assert.equal(classifyPlatformSettingKey("security_session_policy"), "editable_known");
      assert.equal(
        classifyPlatformSettingKey("phase87x1w7_5_alias_correction_marker"),
        "internal_system_marker"
      );
      assert.equal(classifyPlatformSettingKey("migration_0162"), "internal_system_marker");
      assert.equal(classifyPlatformSettingKey("_bootstrap_flag"), "internal_system_marker");
      assert.equal(classifyPlatformSettingKey("custom_future_setting"), "unknown_readonly");
    });

    it("validates known settings strictly and rejects out-of-range / secret payloads", () => {
      assert.equal(
        maintenanceModeSettingSchema.safeParse({
          enabled: true,
          readOnlyTenants: false,
          message: "Window open",
        }).success,
        true
      );
      assert.equal(
        registrationPolicySettingSchema.safeParse({
          autoApproveTrial: false,
          requireEmailVerification: true,
          defaultTrialDays: 400,
        }).success,
        false
      );
      assert.equal(
        billingDunningPolicySettingSchema.safeParse({
          graceDays: 7,
          maxRetryAttempts: 3,
          suspendAfterExhausted: true,
        }).success,
        true
      );
      assert.equal(
        securitySessionPolicySettingSchema.safeParse({
          requireMfaForPlatformAdmins: true,
          maxBreakGlassMinutes: 120,
          maxSupportGrantMinutes: 240,
          extraKey: "rejected",
        }).success,
        false
      );

      assert.ok(findSensitiveSettingViolation({ smtpPass: "abc" }));
      assert.ok(findSensitiveSettingViolation({ nested: { api_key: "xyz" } }));
      assert.ok(findSensitiveSettingViolation({ note: "sk_live_1234567890" }));
      assert.ok(findSensitiveSettingViolation({ dsn: "postgresql://user:pass@host/db" }));
      assert.equal(
        findSensitiveSettingViolation({ enabled: false, readOnlyTenants: false, message: null }),
        null
      );
    });

    it("redacts unexpected sensitive fields on settings display and computes diffs", () => {
      const entries = sanitizeSettingValueEntries({
        enabled: false,
        apiSecret: "topsecret123",
        contactEmail: "owner@school.edu",
      });
      const secretEntry = entries.find((e) => e.key === "apiSecret");
      const emailEntry = entries.find((e) => e.key === "contactEmail");
      assert.equal(secretEntry?.value, "[REDACTED]");
      assert.equal(emailEntry?.value, "[REDACTED]");

      const diffs = computeSettingDiff(
        { graceDays: 7, suspendAfterExhausted: true },
        { graceDays: 14, suspendAfterExhausted: true },
        "Old",
        "New"
      );
      assert.equal(diffs.length, 2);
      assert.equal(diffs[0].field, "graceDays");
      assert.equal(diffs[1].field, "description");
    });

    it("sends CSRF header and avoids retry on PUT /settings/:key", async () => {
      globalThis.fetch = async (input, init) => {
        const headers = new Headers(init?.headers);
        recordedCalls.push({
          url: String(input),
          method: init?.method ?? "GET",
          headers,
          body: String(init?.body ?? ""),
        });
        return makeJsonResponse({ message: "Conflict" }, 409);
      };

      await assert.rejects(() =>
        platformService.updateSetting(
          "maintenance_mode",
          { value: { enabled: false, readOnlyTenants: false, message: null } },
          { retries: 0, retryOnAuthRefresh: false, suppressForbiddenHandler: true }
        )
      );
      assert.equal(recordedCalls.length, 1);
      assert.equal(recordedCalls[0].method, "PUT");
      assert.equal(
        recordedCalls[0].headers.get("X-CSRF-Token"),
        "sa11_csrf_token_1234567890"
      );
    });
  });

  // ─── Integrations ──────────────────────────────────────────────────────────
  describe("3. Integrations Hub, Payment Disabled Policy & Secret Safety", () => {
    it("identifies payment gateways as disabled by policy and blocks activation/upserts", () => {
      assert.equal(isPaymentGatewayCatalogEntry("PAYMENT", "paystack"), true);
      assert.equal(isPaymentGatewayCatalogEntry("PAYMENT", "flutterwave"), true);
      assert.equal(isPaymentGatewayCatalogEntry("PAYMENT", "stripe"), true);
      assert.equal(isPaymentGatewayCatalogEntry("EMAIL", "smtp"), false);

      const cat = integrationCatalogItemDtoSchema.parse({
        id: "paystack",
        key: "paystack",
        name: "Paystack",
        category: "PAYMENT",
        supportsOAuth: false,
        requiredScopes: ["payments:read"],
        isEnabled: true,
      });
      assert.equal(cat.isPaymentGatewayDisabledByPolicy, true);

      // Block payment gateway keys
      for (const gw of ["paystack", "flutterwave", "stripe"]) {
        assert.equal(
          upsertTenantIntegrationInputSchema.safeParse({
            tenantId: ORG_ID,
            catalogKey: gw,
            displayName: "Gateway Test",
            isEnabled: false,
            connectionStatus: "DISABLED",
            oauthStatus: "NONE",
          }).success,
          false
        );
      }

      // Block forging CONNECTED or AUTHORIZED states (TD-SA11-005)
      assert.equal(
        upsertTenantIntegrationInputSchema.safeParse({
          tenantId: ORG_ID,
          catalogKey: "zoom",
          displayName: "Zoom",
          isEnabled: true,
          connectionStatus: "CONNECTED",
          oauthStatus: "NONE",
        }).success,
        false
      );
      assert.equal(
        upsertTenantIntegrationInputSchema.safeParse({
          tenantId: ORG_ID,
          catalogKey: "zoom",
          displayName: "Zoom",
          isEnabled: false,
          connectionStatus: "REAUTH_REQUIRED",
          oauthStatus: "AUTHORIZED",
        }).success,
        false
      );

      // Block raw secrets in credentialRef and metadata
      assert.equal(isSafeCredentialReference("sk_live_abcdef123456"), false);
      assert.equal(isSafeCredentialReference("raw-api-key-value"), false);
      assert.equal(isSafeCredentialReference("vault://tenants/org/smtp"), true);
      assert.equal(
        upsertTenantIntegrationInputSchema.safeParse({
          tenantId: ORG_ID,
          catalogKey: "smtp",
          displayName: "Custom SMTP",
          isEnabled: false,
          connectionStatus: "DISABLED",
          oauthStatus: "NONE",
          metadata: { apiKey: "leaked" },
        }).success,
        false
      );
    });

    it("enforces public HTTPS webhook URLs and rejects SSRF targets", () => {
      assert.equal(
        safeWebhookHttpsUrlSchema.safeParse("https://hooks.example.org/sms").success,
        true
      );
      for (const bad of [
        "http://hooks.example.org/sms",
        "https://localhost/hook",
        "https://127.0.0.1/hook",
        "https://169.254.169.254/latest/meta-data",
        "https://10.0.0.5/hook",
        "https://192.168.1.10/hook",
        "https://user:pass@hooks.example.org/hook",
      ]) {
        assert.equal(
          safeWebhookHttpsUrlSchema.safeParse(bad).success,
          false,
          `Expected ${bad} to be rejected`
        );
      }
      assert.equal(
        createWebhookInputSchema.safeParse({
          name: "Valid Hook",
          targetUrl: "https://hooks.example.org/events",
          events: ["organization.created"],
        }).success,
        true
      );
      assert.equal(
        createApiClientInputSchema.safeParse({
          name: "Bad Scope Client",
          scopes: ["INVALID SCOPE!"],
        }).success,
        false
      );
    });

    it("strips credential hashes and redacts secrets in integration/webhook DTOs", () => {
      const client = apiClientDtoSchema.parse({
        id: CLIENT_ID,
        name: "Report Reader",
        keyPrefix: "pk_123456789",
        keyHash: "SUPER_SECRET_HASH",
        scopes: ["organizations:read"],
        isActive: true,
        createdAt: NOW,
      });
      assert.equal("keyHash" in client, false);

      const wh = platformWebhookDtoSchema.parse({
        id: WEBHOOK_ID,
        name: "Events Hook",
        targetUrl: "https://hooks.example.org/events",
        events: ["organization.created"],
        secretHash: "HASH",
        secretEncrypted: "encv1:abc",
        isActive: true,
        healthStatus: "HEALTHY",
        failureCount: 0,
        hasSecret: true,
        createdAt: NOW,
      });
      assert.equal("secretHash" in wh, false);
      assert.equal("secretEncrypted" in wh, false);

      const deliv = webhookDeliveryDtoSchema.parse({
        id: DELIVERY_ID,
        webhookId: WEBHOOK_ID,
        eventType: "platform.webhook.ping",
        payload: { ok: true, clientSecret: "never_show_me" },
        status: "FAILED",
        errorMessage: "Failed with whsec_abcdef1234567890",
        createdAt: NOW,
      });
      assert.equal(deliv.errorMessage?.includes("whsec_abcdef1234567890"), false);
      assert.equal(
        deliv.safePayload.entries.find((e) => e.key === "clientSecret")?.value,
        "[REDACTED]"
      );

      const ti = tenantIntegrationDtoSchema.parse({
        id: CLIENT_ID,
        tenantId: ORG_ID,
        catalogKey: "smtp",
        displayName: "SMTP",
        isEnabled: false,
        connectionStatus: "DISABLED",
        oauthStatus: "NONE",
        credentialRef: "sk_live_should_never_render",
        scopes: [],
        healthStatus: "DISABLED",
        metadata: { password: "secret" },
      });
      assert.equal(ti.credentialRefSafe?.includes("sk_live_"), false);
      assert.equal(ti.safeMetadata.entries.find((e) => e.key === "password")?.value, "[REDACTED]");
      assert.equal(maskOneTimeSecret("pk_1234567890abcdef9999").includes("1234567890abcdef"), false);
    });

    it("does NOT expose fake reconnectIntegration and supports AbortSignal cancellation", async () => {
      assert.equal(
        "reconnectIntegration" in platformIntegrationsApi,
        false,
        "Fake reconnect must remain withheld (TD-SA11-005)"
      );

      const controller = new AbortController();
      globalThis.fetch = async (_input, init) => {
        if (init?.signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        return makeJsonResponse({ items: [] });
      };
      controller.abort();
      await assert.rejects(() =>
        platformIntegrationsApi.listTenantIntegrations(
          { tenantId: ORG_ID, catalogKey: "smtp" },
          { signal: controller.signal }
        )
      );
    });

    it("forwards only tenantId/catalogKey on tenant integrations and sends CSRF on webhook create", async () => {
      globalThis.fetch = async (input, init) => {
        const headers = new Headers(init?.headers);
        recordedCalls.push({
          url: String(input),
          method: init?.method ?? "GET",
          headers,
          body: String(init?.body ?? ""),
        });
        if (init?.method === "POST") {
          return makeJsonResponse({
            webhook: {
              id: WEBHOOK_ID,
              name: "Hook",
              targetUrl: "https://hooks.example.org/events",
              events: ["organization.created"],
              isActive: true,
              healthStatus: "HEALTHY",
              failureCount: 0,
              hasSecret: true,
              createdAt: NOW,
            },
            initialSigningSecret: "whsec_onetime_secret_12345",
          }, 201);
        }
        return makeJsonResponse({ items: [] });
      };

      await platformIntegrationsApi.listTenantIntegrations({
        tenantId: ORG_ID,
        catalogKey: "smtp",
      });
      assert.match(
        recordedCalls[0].url,
        /\/integrations\/tenants\?tenantId=.*&catalogKey=smtp$/
      );

      const created = await platformIntegrationsApi.createWebhook({
        name: "Hook",
        targetUrl: "https://hooks.example.org/events",
        events: ["organization.created"],
      });
      assert.equal(created.data.initialSigningSecret, "whsec_onetime_secret_12345");
      assert.equal(
        recordedCalls[1].headers.get("X-CSRF-Token"),
        "sa11_csrf_token_1234567890"
      );
    });
  });

  // ─── Route RBAC & Static Hygiene ───────────────────────────────────────────
  describe("4. RBAC Alignment & Static Security Hygiene", () => {
    it("aligns /communications and /integrations route policies with exact backend permissions", () => {
      const billing = actorForRole("billing_admin");
      assert.equal(evaluatePlatformRouteAccess(billing, "/communications").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(billing, "/settings").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(billing, "/integrations").allowed, false);

      const support = actorForRole("support_lead");
      assert.equal(evaluatePlatformRouteAccess(support, "/communications").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(support, "/settings").allowed, false);
      assert.equal(evaluatePlatformRouteAccess(support, "/integrations").allowed, false);

      const compliance = actorForRole("compliance_auditor");
      assert.equal(evaluatePlatformRouteAccess(compliance, "/integrations").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(compliance, "/settings").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(compliance, "/communications").allowed, false);

      const techOp = actorForRole("technical_operator");
      assert.equal(evaluatePlatformRouteAccess(techOp, "/integrations").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(techOp, "/settings").allowed, false);

      const readonly = actorForRole("readonly_auditor");
      assert.equal(evaluatePlatformRouteAccess(readonly, "/communications").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(readonly, "/settings").allowed, true);
      assert.equal(evaluatePlatformRouteAccess(readonly, "/integrations").allowed, true);
    });

    it("keeps all SA-11 files free of direct fetch(), browser storage, HTML sinks, and fixture fallback in API mode", () => {
      const sa11Files = [
        "lib/communications/communicationsManagement.ts",
        "lib/api/platformCommunicationsApi.ts",
        "lib/platform-config/settingsManagement.ts",
        "lib/integrations/integrationsManagement.ts",
        "lib/api/platformIntegrationsApi.ts",
        "components/communications/CommunicationsLiveView.tsx",
        "components/platform-config/PlatformSettingsLiveView.tsx",
        "components/integrations/IntegrationsLiveView.tsx",
      ];

      for (const rel of sa11Files) {
        const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
        assert.equal(
          /\blocalStorage\s*(?:\.|\[|\?\.|!)/.test(src),
          false,
          `${rel} must not access localStorage`
        );
        assert.equal(
          /\bsessionStorage\s*(?:\.|\[|\?\.|!)/.test(src),
          false,
          `${rel} must not access sessionStorage`
        );
        assert.equal(/\bfetch\s*\(/.test(src), false, `${rel} must not call fetch() directly`);
        assert.equal(
          src.includes("dangerouslySetInnerHTML"),
          false,
          `${rel} must not use dangerouslySetInnerHTML`
        );
        assert.equal(
          src.includes("Alexander Sterling") || src.includes("Elena Rostova"),
          false,
          `${rel} must not contain mock actor names`
        );
        assert.equal(
          src.includes("usePlatformStore"),
          false,
          `${rel} must not fall back to usePlatformStore`
        );
      }

      for (const pageRel of [
        "app/communications/page.tsx",
        "app/settings/page.tsx",
        "app/integrations/page.tsx",
      ]) {
        const src = fs.readFileSync(path.join(process.cwd(), pageRel), "utf8");
        assert.ok(
          src.includes("process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'"),
          `${pageRel} must hard-gate legacy mock workspace`
        );
      }
    });
  });
});
