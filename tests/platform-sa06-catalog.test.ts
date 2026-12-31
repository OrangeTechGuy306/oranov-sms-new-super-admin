import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  CATALOG_ENDPOINTS,
  createAddonRequestSchema,
  createPlanRequestSchema,
  decideApprovalRequestSchema,
  platformCatalogApi,
  registerFeatureRequestSchema,
  setPlanFeaturesRequestSchema,
  updatePlanRequestSchema,
  upsertTenantOverrideRequestSchema,
} from "@/lib/api/platformCatalogApi";
import {
  PlatformApiError,
  withPlatformDataSourceMode,
} from "@/lib/api/dataSource";
import {
  evaluateFeatureOverrideUiEligibility,
  formatMinorToMajorInput,
  getAllowedNextPlanStatuses,
  isCanonicalPlanId,
  isDeprecatedPlanAliasId,
  isValidPlanStatusTransition,
  parseMajorToMinorUnits,
  sanitizeCatalogError,
  scrubCatalogErrorText,
  scrubMetadataForDisplay,
} from "@/lib/catalog/catalogManagement";
import { resolveCanonicalPlatformPlanId } from "@/lib/api/contracts";

const NOW_ISO = "2026-12-30T16:00:00.000Z";
const TENANT_ID = "01950000-0000-7000-8000-000000000010";
const OVERRIDE_ID = "01950000-0000-7000-8000-000000000020";
const APPROVAL_ID = "01950000-0000-7000-8000-000000000030";
const DECISION_ID = "01950000-0000-7000-8000-000000000040";
const ADDON_ID = "01950000-0000-7000-8000-000000000050";
const REQUESTER_ID = "01950000-0000-7000-8000-000000000101";
const APPROVER_1_ID = "01950000-0000-7000-8000-000000000102";
const APPROVER_2_ID = "01950000-0000-7000-8000-000000000103";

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

function envelope(data: unknown) {
  return { success: true, data, timestamp: NOW_ISO };
}

function makeApprovalRow(overrides: Record<string, unknown> = {}) {
  return {
    id: APPROVAL_ID,
    category: "FEATURE_OVERRIDE",
    status: "PENDING",
    priority: "HIGH",
    tenantId: TENANT_ID,
    resourceType: "tenant_entitlement_override",
    resourceId: `${TENANT_ID}:enableCbt`,
    title: "Sensitive Feature Override: enableCbt",
    summary: "Trial CBT pilot",
    payload: {
      tenantId: TENANT_ID,
      targetType: "FEATURE",
      targetKey: "enableCbt",
      effect: "ALLOW",
      startsAt: NOW_ISO,
      expiresAt: "2027-01-30T16:00:00.000Z",
    },
    requiresDualApproval: true,
    requiredApprovalsCount: 2,
    approvalsCount: 0,
    approvalPolicyVersion: "feature_override_v1",
    requiredApproverRoles: ["platform_owner", "super_admin"],
    oversightSatisfied: false,
    requestedBy: REQUESTER_ID,
    assignedTo: null,
    delegatedTo: null,
    escalatedTo: null,
    slaDueAt: "2026-12-31T16:00:00.000Z",
    expiresAt: "2027-01-06T16:00:00.000Z",
    resolvedAt: null,
    escalationLevel: 0,
    executionStatus: "NOT_EXECUTED",
    executionAttempts: 0,
    executedAt: null,
    executionOverrideId: null,
    executionLastErrorCode: null,
    executionLastErrorMessage: null,
    executionNextAttemptAt: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

describe("Phase SA-06 — Plans, Modules, Features & Entitlements", () => {
  const originalFetch = globalThis.fetch;
  const originalDocument = (globalThis as { document?: unknown }).document;
  let capturedRequests: Array<{ url: string; init: RequestInit }> = [];

  beforeEach(() => {
    capturedRequests = [];
    (globalThis as { document?: { cookie: string } }).document = {
      cookie: "sms_platform_csrf=nonce.123.456.sig_value",
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
  });

  function installFetch(
    handler: (url: string, init: RequestInit) => Response | Promise<Response>
  ) {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const safeInit = init ?? {};
      capturedRequests.push({ url, init: safeInit });
      return handler(url, safeInit);
    }) as typeof fetch;
  }

  it("1. enforces feature & module catalogue API contracts and strips unexpected secret fields", async () => {
    await withPlatformDataSourceMode("api", async () => {
      installFetch((url, init) => {
        if (url.endsWith("/modules") && (!init.method || init.method === "GET")) {
          return jsonResp(
            envelope({
              items: [
                {
                  id: "mod_students",
                  code: "STUDENTS",
                  name: "Students SIS",
                  category: "core_sis",
                  description: "Core SIS",
                  isCore: true,
                  isActive: true,
                  dependsOnModuleIds: [],
                  metadata: { info: "ok", apiKey: "secret-should-redact" },
                  createdAt: NOW_ISO,
                  updatedAt: NOW_ISO,
                  passwordHash: "$argon2id$leak",
                },
              ],
            })
          );
        }
        if (url.endsWith("/features") && (!init.method || init.method === "GET")) {
          return jsonResp(
            envelope({
              items: [
                {
                  id: "feat_cbt_engine",
                  key: "enableCbt",
                  name: "CBT Engine",
                  moduleId: "sub_exam_cbt",
                  description: "Computer based testing",
                  status: "ACTIVE",
                  requiresApprovalForOverride: true,
                  dependsOnFeatureKeys: ["mod_examinations"],
                  defaultUsageLimit: null,
                  effectiveFrom: null,
                  createdBy: REQUESTER_ID,
                  updatedBy: REQUESTER_ID,
                  createdAt: NOW_ISO,
                  updatedAt: NOW_ISO,
                  tokenHash: "secret-token-hash",
                },
              ],
            })
          );
        }
        if (url.endsWith("/features/sync-canonical") && init.method === "POST") {
          return jsonResp(
            envelope({
              modulesSynced: 398,
              modulesInserted: 0,
              modulesSkippedExisting: 398,
              featuresSynced: 19,
              featuresInserted: 0,
              featuresSkippedExisting: 19,
              planMappingsEvaluated: 60,
              planMappingsInserted: 0,
              planMappingsSkippedExisting: 60,
              activeCanonicalPlansCovered: [
                "plan_starter",
                "plan_standard",
                "plan_pro",
                "plan_enterprise",
                "plan_uk_growth",
                "plan_custom",
              ],
              deprecatedPlanAliases: [
                { sourcePlanId: "plan_growth", targetPlanId: "plan_standard", note: "alias" },
              ],
              unmappedCustomActivePlanIds: [],
              planLimitMismatches: [],
            })
          );
        }
        return jsonResp(
          envelope({
            id: "mod_students",
            code: "STUDENTS",
            name: "Students SIS",
            category: "core_sis",
            description: "Core SIS",
            isCore: true,
            isActive: false,
            dependsOnModuleIds: [],
            metadata: {},
            createdAt: NOW_ISO,
            updatedAt: NOW_ISO,
          })
        );
      });

      const mods = await platformCatalogApi.listModules();
      assert.equal(mods.data.items.length, 1);
      assert.equal("passwordHash" in mods.data.items[0], false);
      assert.equal(mods.data.items[0].metadata.apiKey, "[REDACTED]");

      const feats = await platformCatalogApi.listFeatures();
      assert.equal(feats.data.items[0].requiresApprovalForOverride, true);
      assert.equal("tokenHash" in feats.data.items[0], false);

      const sync = await platformCatalogApi.syncCanonicalCatalog();
      assert.equal(sync.data.modulesSynced, 398);
      assert.equal(sync.data.featuresSynced, 19);
      assert.equal(sync.data.planMappingsEvaluated, 60);
      assert.equal(sync.data.activeCanonicalPlansCovered.length, 6);

      const toggled = await platformCatalogApi.toggleModuleStatus("mod_students", {
        isActive: false,
        reason: "Maintenance window",
      });
      assert.equal(toggled.data.isActive, false);

      const unsafeHeaders = new Headers(capturedRequests[2].init.headers);
      assert.equal(unsafeHeaders.get("X-CSRF-Token"), "nonce.123.456.sig_value");
    });
  });

  it("2. enforces plan creation/update/features/addon validation, canonical aliases, and integer-safe money math", () => {
    assert.equal(isCanonicalPlanId("plan_starter"), true);
    assert.equal(isCanonicalPlanId("plan_uk_growth"), true);
    assert.equal(isCanonicalPlanId("plan_growth"), false);
    assert.equal(isDeprecatedPlanAliasId("plan_growth"), true);
    assert.equal(isDeprecatedPlanAliasId("plan_custom_pilot"), true);
    assert.equal(resolveCanonicalPlatformPlanId("plan_growth").canonicalPlanId, "plan_standard");
    assert.equal(resolveCanonicalPlatformPlanId("plan_custom_pilot").canonicalPlanId, "plan_custom");

    assert.equal(isValidPlanStatusTransition("DRAFT", "ACTIVE"), true);
    assert.equal(isValidPlanStatusTransition("ACTIVE", "DRAFT"), false);
    assert.equal(isValidPlanStatusTransition("ARCHIVED", "ACTIVE"), false);
    assert.deepEqual(getAllowedNextPlanStatuses("ARCHIVED"), ["ARCHIVED"]);
    assert.deepEqual(getAllowedNextPlanStatuses("ACTIVE"), ["ACTIVE", "RETIRED", "ARCHIVED"]);

    // Integer-safe decimal currency parsing
    assert.deepEqual(parseMajorToMinorUnits("399.99", "NGN"), { ok: true, minor: 39999 });
    assert.deepEqual(parseMajorToMinorUnits("1000", "JPY"), { ok: true, minor: 1000 });
    assert.deepEqual(parseMajorToMinorUnits("1.234", "KWD"), { ok: true, minor: 1234 });
    assert.equal(parseMajorToMinorUnits("12.345", "USD").ok, false);
    assert.equal(formatMinorToMajorInput(39999, "NGN"), "399.99");
    assert.equal(formatMinorToMajorInput(500, "JPY"), "500");

    // Request schemas reject duplicates and unknown fields
    assert.equal(
      createPlanRequestSchema.safeParse({
        id: "Bad-ID",
        code: "BAD",
        name: "Bad",
        tier: "custom",
        currency: "USD",
        monthlyPriceMinor: 100,
      }).success,
      false
    );
    assert.equal(
      createPlanRequestSchema.safeParse({
        id: "plan_dup_mod",
        code: "DUP_MOD",
        name: "Dup Mod",
        tier: "custom",
        currency: "USD",
        monthlyPriceMinor: 100,
        includedModuleIds: ["mod_a", "mod_a"],
      }).success,
      false
    );
    assert.equal(updatePlanRequestSchema.safeParse({}).success, false);
    assert.equal(
      setPlanFeaturesRequestSchema.safeParse({
        features: [
          { featureId: "feat_sis", isIncluded: true },
          { featureId: "feat_sis", isIncluded: false },
        ],
      }).success,
      false
    );
    assert.equal(
      registerFeatureRequestSchema.safeParse({
        id: "feat_self",
        key: "selfFeat",
        name: "Self Dep",
        dependsOnFeatureKeys: ["selfFeat"],
      }).success,
      false
    );
    assert.equal(
      createAddonRequestSchema.safeParse({
        code: "ADD_1",
        name: "Addon",
        currency: "ngn",
        unitPriceMinor: 5000,
      }).success,
      true
    );
    assert.equal(
      upsertTenantOverrideRequestSchema.safeParse({
        targetType: "FEATURE",
        targetKey: "enableCbt",
        effect: "ALLOW",
        reason: "Testing bypass",
        bypassApproval: true,
      }).success,
      false
    );
    assert.equal(
      upsertTenantOverrideRequestSchema.safeParse({
        targetType: "FEATURE",
        targetKey: "enableCbt",
        effect: "ALLOW",
        reason: "Expired date check",
        expiresAt: "2020-01-01T00:00:00.000Z",
      }).success,
      false
    );
    assert.equal(
      decideApprovalRequestSchema.safeParse({
        action: "DELEGATE",
        comment: "Delegating slot",
      }).success,
      false
    );
    assert.equal(
      decideApprovalRequestSchema.safeParse({
        action: "APPROVE",
        comment: "ok",
        escalatedTo: APPROVER_1_ID,
      }).success,
      false
    );
  });

  it("3. evaluates tenant entitlements, handles 201 APPLIED vs 202 PENDING_APPROVAL vs 200 replay, and revokes via DELETE body", async () => {
    await withPlatformDataSourceMode("api", async () => {
      let step = 0;
      installFetch((url, init) => {
        step += 1;
        if (url.endsWith("/entitlements/evaluate")) {
          return jsonResp(
            envelope({
              tenantId: TENANT_ID,
              planId: "plan_starter",
              subscriptionStatus: "ACTIVE",
              allowed: false,
              reasonCode: "NOT_IN_PLAN",
              explanation: "Feature not included in plan_starter.",
              activeOverrides: [],
            })
          );
        }
        if (url.endsWith("/entitlements/overrides") && init.method === "POST") {
          if (step === 2) {
            return jsonResp(
              envelope({
                status: "PENDING_APPROVAL",
                overrideId: null,
                approval: makeApprovalRow(),
              }),
              202
            );
          }
          if (step === 3) {
            return jsonResp(
              envelope({
                status: "PENDING_APPROVAL",
                overrideId: null,
                approval: makeApprovalRow(),
              }),
              200,
              { "Idempotency-Replayed": "true" }
            );
          }
          return jsonResp(
            envelope({
              status: "APPLIED",
              overrideId: OVERRIDE_ID,
              approval: null,
            }),
            201
          );
        }
        if (url.endsWith(`/entitlements/overrides/${OVERRIDE_ID}`) && init.method === "DELETE") {
          return jsonResp(envelope({ revoked: true }));
        }
        return jsonResp(envelope({}), 404);
      });

      const evalRes = await platformCatalogApi.evaluateTenantEntitlement(TENANT_ID, {
        featureKey: "enableCbt",
      });
      assert.equal(evalRes.data.allowed, false);
      assert.equal(evalRes.data.reasonCode, "NOT_IN_PLAN");

      const pendingRes = await platformCatalogApi.upsertTenantOverride(
        TENANT_ID,
        {
          targetType: "FEATURE",
          targetKey: "enableCbt",
          effect: "ALLOW",
          reason: "Sensitive pilot override",
        },
        { idempotencyKey: "sa06-test-key-0001" }
      );
      assert.equal(pendingRes.httpStatus, 202);
      assert.equal(pendingRes.idempotencyReplayed, false);
      assert.equal(pendingRes.response.data.status, "PENDING_APPROVAL");

      const replayRes = await platformCatalogApi.upsertTenantOverride(
        TENANT_ID,
        {
          targetType: "FEATURE",
          targetKey: "enableCbt",
          effect: "ALLOW",
          reason: "Sensitive pilot override",
        },
        { idempotencyKey: "sa06-test-key-0001" }
      );
      assert.equal(replayRes.httpStatus, 200);
      assert.equal(replayRes.idempotencyReplayed, true);

      const appliedRes = await platformCatalogApi.upsertTenantOverride(TENANT_ID, {
        targetType: "MODULE",
        targetKey: "mod_library",
        effect: "DENY",
        reason: "Temporary suspension",
      });
      assert.equal(appliedRes.httpStatus, 201);
      assert.equal(appliedRes.response.data.overrideId, OVERRIDE_ID);

      const revRes = await platformCatalogApi.revokeTenantOverride(
        TENANT_ID,
        OVERRIDE_ID,
        "Revoke completed test override"
      );
      assert.equal(revRes.data.revoked, true);
      const delReq = capturedRequests[capturedRequests.length - 1];
      assert.equal(delReq.init.method, "DELETE");
      assert.equal(
        JSON.parse(String(delReq.init.body)).reason,
        "Revoke completed test override"
      );
      assert.equal(
        new Headers(delReq.init.headers).get("X-CSRF-Token"),
        "nonce.123.456.sig_value"
      );
    });
  });

  it("4. enforces dual-approval, self-approval prevention, separation of duties, and expiry guards", () => {
    const baseApproval = makeApprovalRow();
    const nowMs = Date.parse(NOW_ISO);

    // Requester cannot approve or reject own request, may cancel
    const requesterElig = evaluateFeatureOverrideUiEligibility({
      approval: baseApproval,
      actorUserId: REQUESTER_ID,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(requesterElig.isRequester, true);
    assert.equal(requesterElig.canApprove, false);
    assert.equal(requesterElig.canReject, false);
    assert.equal(requesterElig.canCancel, true);
    assert.equal(requesterElig.remainingApprovalsNeeded, 2);
    assert.equal(requesterElig.needsOversightRole, true);

    // First approver can approve, cannot cancel someone else's request
    const approver1Before = evaluateFeatureOverrideUiEligibility({
      approval: baseApproval,
      actorUserId: APPROVER_1_ID,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(approver1Before.canApprove, true);
    assert.equal(approver1Before.canReject, true);
    assert.equal(approver1Before.canCancel, false);

    // Approver 1 cannot provide the second approval
    const approver1After = evaluateFeatureOverrideUiEligibility({
      approval: makeApprovalRow({ status: "IN_REVIEW", approvalsCount: 1 }),
      decisions: [{ actorId: APPROVER_1_ID, action: "APPROVE" }],
      actorUserId: APPROVER_1_ID,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(approver1After.canApprove, false);
    assert.equal(approver1After.hasAlreadyApproved, true);

    // Independent approver 2 can approve the remaining slot
    const approver2 = evaluateFeatureOverrideUiEligibility({
      approval: makeApprovalRow({ status: "IN_REVIEW", approvalsCount: 1 }),
      decisions: [{ actorId: APPROVER_1_ID, action: "APPROVE" }],
      actorUserId: APPROVER_2_ID,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(approver2.canApprove, true);
    assert.equal(approver2.remainingApprovalsNeeded, 1);

    // Delegated slot blocks other operators
    const delegatedBlocked = evaluateFeatureOverrideUiEligibility({
      approval: makeApprovalRow({ delegatedTo: APPROVER_1_ID }),
      actorUserId: APPROVER_2_ID,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(delegatedBlocked.canApprove, false);

    // Expired request blocks approve/reject/cancel/retry
    const expired = evaluateFeatureOverrideUiEligibility({
      approval: makeApprovalRow({ expiresAt: "2026-12-29T00:00:00.000Z" }),
      actorUserId: APPROVER_1_ID,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(expired.isExpired, true);
    assert.equal(expired.effectiveDisplayState, "EXPIRED");
    assert.equal(expired.canApprove, false);
    assert.equal(expired.canRetryExecution, false);

    // Retry eligibility respects terminal FAILED, backoff, and attempt limit
    assert.equal(
      evaluateFeatureOverrideUiEligibility({
        approval: makeApprovalRow({ status: "APPROVED", executionStatus: "FAILED_RETRYABLE", executionAttempts: 2 }),
        actorUserId: APPROVER_1_ID,
        canDecidePermission: true,
        nowMs,
      }).canRetryExecution,
      true
    );
    assert.equal(
      evaluateFeatureOverrideUiEligibility({
        approval: makeApprovalRow({ status: "APPROVED", executionStatus: "FAILED", executionAttempts: 2 }),
        actorUserId: APPROVER_1_ID,
        canDecidePermission: true,
        nowMs,
      }).canRetryExecution,
      false
    );
    assert.equal(
      evaluateFeatureOverrideUiEligibility({
        approval: makeApprovalRow({ status: "APPROVED", executionStatus: "FAILED_RETRYABLE", executionAttempts: 5 }),
        actorUserId: APPROVER_1_ID,
        canDecidePermission: true,
        nowMs,
      }).canRetryExecution,
      false
    );
    assert.equal(
      evaluateFeatureOverrideUiEligibility({
        approval: makeApprovalRow({
          status: "APPROVED",
          executionStatus: "FAILED_RETRYABLE",
          executionAttempts: 1,
          executionNextAttemptAt: "2026-12-30T17:00:00.000Z",
        }),
        actorUserId: APPROVER_1_ID,
        canDecidePermission: true,
        nowMs,
      }).canRetryExecution,
      false
    );
  });

  it("5. calls decideApproval & retryApprovalExecution and handles listApprovals without fake total meta", async () => {
    await withPlatformDataSourceMode("api", async () => {
      installFetch((url, init) => {
        if (url.includes("/approvals?") && init.method !== "POST") {
          assert.equal(url.includes("category="), false, "must never send category param (422)");
          assert.equal(url.includes("search="), false, "must never send search param (422)");
          return jsonResp(envelope({ items: [makeApprovalRow()] }));
        }
        if (url.endsWith(`/approvals/${APPROVAL_ID}/decide`)) {
          return jsonResp(
            envelope({
              approval: makeApprovalRow({
                status: "APPROVED",
                approvalsCount: 2,
                oversightSatisfied: true,
                executionStatus: "EXECUTED",
                executionOverrideId: OVERRIDE_ID,
              }),
              decision: {
                id: DECISION_ID,
                approvalId: APPROVAL_ID,
                actorId: APPROVER_2_ID,
                action: "APPROVE",
                actorRoleKeys: ["platform_owner"],
                comment: "Approved after review",
                delegatedTo: null,
                escalatedTo: null,
                createdAt: NOW_ISO,
              },
              idempotentReplay: false,
              executionStatus: "EXECUTED",
              overrideId: OVERRIDE_ID,
            })
          );
        }
        if (url.endsWith(`/approvals/${APPROVAL_ID}/retry-execution`)) {
          return jsonResp(
            envelope({
              approval: makeApprovalRow({ status: "APPROVED", executionStatus: "EXECUTED", executionOverrideId: OVERRIDE_ID }),
              executionStatus: "EXECUTED",
              overrideId: OVERRIDE_ID,
              idempotentReplay: false,
            })
          );
        }
        if (url.endsWith(`/addons/${ADDON_ID}`) && init.method === "PATCH") {
          return jsonResp(
            envelope({
              id: ADDON_ID,
              code: "SMS_PACK",
              name: "SMS Pack Updated",
              description: null,
              pricingModel: "FLAT",
              currency: "NGN",
              unitPriceMinor: 10000,
              billingCycle: "MONTHLY",
              linkedModuleIds: [],
              linkedFeatureKeys: [],
              usageLimitDelta: {},
              eligiblePlanIds: [],
              isActive: true,
              createdAt: NOW_ISO,
              updatedAt: NOW_ISO,
            })
          );
        }
        if (url.includes("/entitlements/audit")) {
          return jsonResp(
            envelope({
              items: [],
              meta: {
                total: 0,
                page: 1,
                limit: 25,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            })
          );
        }
        return jsonResp(envelope({}), 404);
      });

      const list = await platformCatalogApi.listApprovals({ page: 1, limit: 50, status: "PENDING" });
      assert.equal(list.data.items.length, 1);
      assert.equal("meta" in list.data, false);

      const decided = await platformCatalogApi.decideApproval(
        APPROVAL_ID,
        { action: "APPROVE", comment: "Approved after review" },
        { idempotencyKey: "sa06-decide-0001" }
      );
      assert.equal(decided.response.data.executionStatus, "EXECUTED");
      assert.equal(decided.response.data.overrideId, OVERRIDE_ID);

      const retried = await platformCatalogApi.retryApprovalExecution(APPROVAL_ID);
      assert.equal(retried.data.executionStatus, "EXECUTED");

      const addon = await platformCatalogApi.updateAddon(ADDON_ID, { name: "SMS Pack Updated" });
      assert.equal(addon.data.name, "SMS Pack Updated");

      const audit = await platformCatalogApi.listEntitlementAudit({ page: 1, limit: 25 });
      assert.equal(audit.data.meta.total, 0);
      assert.equal(CATALOG_ENDPOINTS.planFeatures("plan_starter"), "/plans/plan_starter/features");
    });
  });

  it("6. distinguishes CSRF, RBAC, auth expiry, conflicts, rate limits, uncertain outcomes, and scrubs secrets", () => {
    const csrfErr = sanitizeCatalogError(
      new PlatformApiError(
        "Missing CSRF header X-CSRF-Token=supersecret",
        403,
        "CSRF_TOKEN_MISSING"
      )
    );
    assert.equal(csrfErr.isCsrfError, true);
    assert.equal(csrfErr.isPermissionDenied, false);

    const sodErr = sanitizeCatalogError(
      new PlatformApiError(
        "Requester cannot approve",
        403,
        "FORBIDDEN",
        undefined,
        { reasonCode: "SOD_VIOLATION" }
      )
    );
    assert.equal(sodErr.isPermissionDenied, true);
    assert.equal(sodErr.isCsrfError, false);
    assert.equal(sodErr.title, "Separation-of-Duties Denial");

    const reapprovalErr = sanitizeCatalogError(
      new PlatformApiError(
        "Approver lost role",
        409,
        "CONFLICT",
        undefined,
        { reasonCode: "REAPPROVAL_REQUIRED" }
      )
    );
    assert.equal(reapprovalErr.isConflict, true);
    assert.equal(reapprovalErr.title, "Reapproval Required");

    const authErr = sanitizeCatalogError(
      new PlatformApiError("Expired", 401, "UNAUTHORIZED")
    );
    assert.equal(authErr.isAuthExpired, true);

    const rateErr = sanitizeCatalogError(
      new PlatformApiError(
        "Rate limited",
        429,
        "TOO_MANY_REQUESTS",
        undefined,
        undefined,
        { retryAfterSeconds: 13 }
      )
    );
    assert.equal(rateErr.isRateLimited, true);
    assert.equal(rateErr.retryAfterSeconds, 13);

    const netErr = sanitizeCatalogError(
      new PlatformApiError("Connection reset", 0, "NETWORK_ERROR")
    );
    assert.equal(netErr.isUncertainOutcome, true);

    const scrubbed = scrubCatalogErrorText(
      "Failed postgresql://admin:pass@localhost:5432/db Bearer abc.def.ghi $argon2id$v=19$foo"
    );
    assert.equal(scrubbed.includes("pass@localhost"), false);
    assert.equal(scrubbed.includes("abc.def.ghi"), false);
    assert.equal(scrubbed.includes("$argon2id$"), false);

    const meta = scrubMetadataForDisplay({
      ok: true,
      nested: { clientSecret: "top-secret", dbUrl: "postgresql://u:p@h/db" },
    });
    assert.equal(meta.ok, true);
    assert.equal((meta.nested as Record<string, unknown>).clientSecret, "[REDACTED]");
    assert.equal((meta.nested as Record<string, unknown>).dbUrl, "[REDACTED_DATABASE_URL]");
  });

  it("7. prevents mutation replay on 401 auth expiry and enforces API-mode & storage isolation", async () => {
    await withPlatformDataSourceMode("api", async () => {
      installFetch(() =>
        jsonResp(
          { success: false, statusCode: 401, code: "UNAUTHORIZED", message: "Expired" },
          401
        )
      );
      await assert.rejects(() => platformCatalogApi.syncCanonicalCatalog());
      assert.equal(
        capturedRequests.filter((r) => r.url.endsWith("/features/sync-canonical")).length,
        1,
        "unsafe catalog mutation must not auto-replay on 401"
      );
    });

    const sa06Files = [
      "lib/api/platformCatalogApi.ts",
      "lib/catalog/catalogManagement.ts",
      "components/catalog/CatalogErrorBanner.tsx",
      "components/catalog/FeaturesCatalogLiveView.tsx",
      "components/catalog/PlanCreateLiveView.tsx",
      "components/catalog/PlanManagementModals.tsx",
      "components/catalog/TenantEntitlementsLivePanel.tsx",
    ];
    for (const rel of sa06Files) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      assert.equal(src.includes("usePlatformStore"), false, `${rel} must not use fixture store`);
      assert.equal(src.includes("localStorage"), false, `${rel} must not access localStorage`);
      assert.equal(src.includes("sessionStorage"), false, `${rel} must not access sessionStorage`);
      assert.equal(src.includes("INITIAL_"), false, `${rel} must not import fixture data`);
      assert.equal(src.includes("/rbac/tenants/"), false, `${rel} must not call deprecated 410 routes`);
      assert.equal(/\bfetch\s*\(/.test(src), false, `${rel} must not call direct fetch()`);
    }

    // Dynamic plan route removes static fixture generateStaticParams
    const planPageSrc = fs
      .readFileSync(
        path.join(process.cwd(), "app/subscriptions/plans/[planId]/page.tsx"),
        "utf8"
      )
      .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    assert.equal(planPageSrc.includes("generateStaticParams"), false);
    assert.equal(planPageSrc.includes("INITIAL_PLANS"), false);

    // Synchronous useRef submit locks exist on all mutating components
    for (const rel of [
      "components/catalog/FeaturesCatalogLiveView.tsx",
      "components/catalog/PlanCreateLiveView.tsx",
      "components/catalog/PlanManagementModals.tsx",
      "components/catalog/TenantEntitlementsLivePanel.tsx",
    ]) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      assert.equal(src.includes("useRef(false)"), true, `${rel} must enforce synchronous useRef submit lock`);
    }
  });
});
