import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { platformApiClient } from "@/lib/api/platformApiClient";
import { PlatformApiError } from "@/lib/api/dataSource";
import {
  createExceptionRequestSchema,
  listExceptionsQuerySchema,
  platformOperationsApi,
  submitApprovalRequestSchema,
  updateExceptionRequestSchema,
} from "@/lib/api/platformOperationsApi";
import {
  OPERATIONS_PERMISSIONS,
  evaluateGenericApprovalUiEligibility,
  extractSafeExceptionTags,
  getApprovalCategoryRouteHint,
  hasForbiddenExceptionContextKey,
  isExceptionOpenStatus,
  isGenericApprovalDedicatedBillingCategory,
  resolveApprovalDecisionIdempotencyKey,
  sanitizeExceptionContextForDisplay,
  sanitizeOperationsError,
  validateExceptionFilterInputs,
} from "@/lib/operations/operationsManagement";
import { mapOperationalQueuesFromApi } from "@/lib/overview/platformOverviewMapper";
import { ACTIVE_CANONICAL_PERMISSION_KEYS } from "@/lib/iam/canonicalCatalog";

const TENANT_ID = "0193a1b2-c3d4-7000-8000-000000000001";
const APPROVAL_ID = "0193a1b2-c3d4-7000-8000-000000000010";
const EXCEPTION_ID = "0193a1b2-c3d4-7000-8000-000000000020";
const DECISION_ID = "0193a1b2-c3d4-7000-8000-000000000030";
const USER_REQ = "0193a1b2-c3d4-7000-8000-0000000000aa";
const USER_APP1 = "0193a1b2-c3d4-7000-8000-0000000000bb";
const USER_APP2 = "0193a1b2-c3d4-7000-8000-0000000000cc";
const NOW_ISO = "2026-12-30T19:00:00.000Z";
const FUTURE_ISO = "2027-01-05T19:00:00.000Z";
const PAST_ISO = "2026-12-20T19:00:00.000Z";

function jsonResponse(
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

function makeApprovalRow(overrides: Record<string, unknown> = {}) {
  return {
    id: APPROVAL_ID,
    category: "TENANT_ACTIVATION",
    status: "PENDING",
    priority: "HIGH",
    tenantId: TENANT_ID,
    resourceType: "organization",
    resourceId: TENANT_ID,
    title: "Activate Alpha Academy",
    summary: "All onboarding prerequisites verified.",
    payload: { reason: "Readiness complete" },
    requiresDualApproval: false,
    requiredApprovalsCount: 1,
    approvalsCount: 0,
    approvalPolicyVersion: null,
    requiredApproverRoles: null,
    oversightSatisfied: false,
    requestedBy: USER_REQ,
    assignedTo: null,
    delegatedTo: null,
    escalatedTo: null,
    slaDueAt: FUTURE_ISO,
    expiresAt: FUTURE_ISO,
    resolvedAt: null,
    escalationLevel: 0,
    executionStatus: "WORKFLOW_ONLY",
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

function makeExceptionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: EXCEPTION_ID,
    exceptionCode: "PROV_STAGE4_FAIL",
    category: "PROVISIONING",
    severity: "HIGH",
    status: "OPEN",
    tenantId: TENANT_ID,
    sourceResourceType: "platform_provisioning_job",
    sourceResourceId: "job-1234",
    title: "Provisioning Stage 4 Halted",
    description: "Database constraint prevented baseline initialization.",
    context: {
      errorCode: "INTEGRITY_ERR",
      stageNumber: 4,
      retryable: false,
      passwordHash: "$argon2id$should-be-dropped",
      webhookSecret: "whsec_secret_drop",
      requesterEmail: "private@school.test",
    },
    assignedTo: null,
    slaDueAt: FUTURE_ISO,
    resolvedBy: null,
    resolvedAt: null,
    resolutionNotes: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

describe("Phase SA-08 — Approvals, Exceptions & Operations Queues", () => {
  const originalFetch = globalThis.fetch;
  const originalDocDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "document"
  );

  beforeEach(() => {
    platformApiClient.resetAuthState();
    platformApiClient.setAccessToken(null);
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      writable: true,
      value: { cookie: "sms_platform_csrf=csrf-token-sa08-valid" },
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    platformApiClient.configureAuthHandlers({});
    if (originalDocDescriptor) {
      Object.defineProperty(globalThis, "document", originalDocDescriptor);
    } else {
      delete (globalThis as { document?: unknown }).document;
    }
  });

  it("1. verifies all OPERATIONS_PERMISSIONS exist and are active in canonicalCatalog.ts", () => {
    for (const permKey of Object.values(OPERATIONS_PERMISSIONS)) {
      assert.equal(
        ACTIVE_CANONICAL_PERMISSION_KEYS.has(permKey),
        true,
        `Permission ${permKey} must be active in canonicalCatalog.ts`
      );
    }
  });

  it("2. enforces strict per-category submission schemas and excludes SA-07 financial categories", () => {
    for (const billingCat of ["REFUND", "BILLING_ADJUSTMENT", "SUBSCRIPTION_CHANGE"]) {
      assert.equal(isGenericApprovalDedicatedBillingCategory(billingCat), true);
      assert.ok(getApprovalCategoryRouteHint(billingCat)?.href.startsWith("/subscriptions"));
      const parsed = submitApprovalRequestSchema.safeParse({
        category: billingCat,
        resourceType: "refund",
        resourceId: "ref-1",
        title: "Attempt billing bypass",
        summary: "Must be rejected",
        payload: {},
      });
      assert.equal(parsed.success, false);
    }

    // Tenant-scoped category requires tenantId
    assert.equal(
      submitApprovalRequestSchema.safeParse({
        category: "TENANT_ACTIVATION",
        resourceType: "organization",
        resourceId: TENANT_ID,
        title: "Missing tenantId",
        summary: "Should fail validation",
        payload: {},
      }).success,
      false
    );

    // Valid generic tenant activation passes
    assert.equal(
      submitApprovalRequestSchema.safeParse({
        category: "TENANT_ACTIVATION",
        priority: "HIGH",
        tenantId: TENANT_ID,
        resourceType: "organization",
        resourceId: TENANT_ID,
        title: "Activate Alpha School",
        summary: "Prerequisites verified",
        payload: { reason: "Ready to launch" },
      }).success,
      true
    );

    // EXCEPTIONAL_OPERATION requires operationCode and justification
    assert.equal(
      submitApprovalRequestSchema.safeParse({
        category: "EXCEPTIONAL_OPERATION",
        resourceType: "operation",
        resourceId: "op-1",
        title: "Manual reindex",
        summary: "Reindex tenant records",
        payload: { notes: "missing required fields" },
      }).success,
      false
    );

    // Unknown extra field rejected by .strict()
    assert.equal(
      submitApprovalRequestSchema.safeParse({
        category: "EXCEPTIONAL_OPERATION",
        resourceType: "operation",
        resourceId: "op-1",
        title: "Inject bypass",
        summary: "Should fail",
        bypassApproval: true,
        payload: { operationCode: "OP_1", justification: "Valid length text" },
      }).success,
      false
    );
  });

  it("3. evaluates SoD, dual-approval, oversight, delegation, escalation, INFO_REQUESTED, and expiry accurately", () => {
    const nowMs = Date.parse(NOW_ISO);

    // Requester cannot approve, reject, or delegate; only requester may cancel
    const requesterView = evaluateGenericApprovalUiEligibility({
      approval: makeApprovalRow(),
      actorUserId: USER_REQ,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(requesterView.canApprove, false);
    assert.equal(requesterView.canReject, false);
    assert.equal(requesterView.canDelegate, false);
    assert.equal(requesterView.canCancel, true);
    assert.equal(requesterView.isWorkflowOnly, true);

    // Non-requester lacking operations.approvals.manage cannot decide anything
    const unauthView = evaluateGenericApprovalUiEligibility({
      approval: makeApprovalRow(),
      actorUserId: USER_APP1,
      canDecidePermission: false,
      nowMs,
    });
    assert.equal(unauthView.canApprove, false);
    assert.equal(unauthView.canReject, false);
    assert.equal(unauthView.canCancel, false);
    assert.equal(unauthView.canRequestInfo, false);

    // Second distinct approver blocked from duplicate approve on dual-approval TENANT_CLOSURE
    const closureDupView = evaluateGenericApprovalUiEligibility({
      approval: makeApprovalRow({
        category: "TENANT_CLOSURE",
        status: "IN_REVIEW",
        requiresDualApproval: true,
        requiredApprovalsCount: 2,
        approvalsCount: 1,
      }),
      decisions: [{ actorId: USER_APP1, action: "APPROVE" }],
      actorUserId: USER_APP1,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(closureDupView.canApprove, false);
    assert.equal(closureDupView.hasAlreadyApproved, true);
    assert.equal(closureDupView.remainingApprovalsNeeded, 1);

    // Distinct second approver allowed on TENANT_CLOSURE
    const closureSecondView = evaluateGenericApprovalUiEligibility({
      approval: makeApprovalRow({
        category: "TENANT_CLOSURE",
        status: "IN_REVIEW",
        requiresDualApproval: true,
        requiredApprovalsCount: 2,
        approvalsCount: 1,
      }),
      decisions: [{ actorId: USER_APP1, action: "APPROVE" }],
      actorUserId: USER_APP2,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(closureSecondView.canApprove, true);
    assert.equal(closureSecondView.canCancel, false);

    // INFO_REQUESTED blocks APPROVE until PROVIDE_INFO
    const infoReqView = evaluateGenericApprovalUiEligibility({
      approval: makeApprovalRow({ status: "INFO_REQUESTED" }),
      actorUserId: USER_APP1,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(infoReqView.canApprove, false);
    assert.equal(infoReqView.canProvideInfo, true);
    assert.equal(infoReqView.canRequestInfo, false);

    // Delegated / escalated locks block other approvers
    const delegatedView = evaluateGenericApprovalUiEligibility({
      approval: makeApprovalRow({ delegatedTo: USER_APP2 }),
      actorUserId: USER_APP1,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(delegatedView.canApprove, false);
    assert.match(delegatedView.approveBlockedReason ?? "", /delegated/i);

    const escalatedView = evaluateGenericApprovalUiEligibility({
      approval: makeApprovalRow({ status: "ESCALATED", escalatedTo: USER_APP2 }),
      actorUserId: USER_APP1,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(escalatedView.canApprove, false);
    assert.match(escalatedView.approveBlockedReason ?? "", /escalated/i);

    // Expired approval blocks all decisions
    const expiredView = evaluateGenericApprovalUiEligibility({
      approval: makeApprovalRow({ expiresAt: PAST_ISO }),
      actorUserId: USER_APP1,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(expiredView.isExpired, true);
    assert.equal(expiredView.canApprove, false);
    assert.equal(expiredView.canReject, false);
    assert.equal(expiredView.canEscalate, false);

    // Dedicated billing categories block all generic decisions
    const refundView = evaluateGenericApprovalUiEligibility({
      approval: makeApprovalRow({ category: "REFUND", requiresDualApproval: true, requiredApprovalsCount: 2 }),
      actorUserId: USER_APP1,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(refundView.isDedicatedBillingCategory, true);
    assert.equal(refundView.canApprove, false);
    assert.equal(refundView.canReject, false);

    // FEATURE_OVERRIDE allows retry-execution only when APPROVED + FAILED_RETRYABLE
    const foRetryOk = evaluateGenericApprovalUiEligibility({
      approval: makeApprovalRow({
        category: "FEATURE_OVERRIDE",
        status: "APPROVED",
        requiresDualApproval: true,
        requiredApprovalsCount: 2,
        approvalsCount: 2,
        oversightSatisfied: true,
        executionStatus: "FAILED_RETRYABLE",
        executionAttempts: 1,
      }),
      actorUserId: USER_APP1,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(foRetryOk.canRetryExecution, true);

    const foRetryTerminal = evaluateGenericApprovalUiEligibility({
      approval: makeApprovalRow({
        category: "FEATURE_OVERRIDE",
        status: "APPROVED",
        requiresDualApproval: true,
        requiredApprovalsCount: 2,
        approvalsCount: 2,
        oversightSatisfied: true,
        executionStatus: "FAILED",
        executionAttempts: 1,
      }),
      actorUserId: USER_APP1,
      canDecidePermission: true,
      nowMs,
    });
    assert.equal(foRetryTerminal.canRetryExecution, false);
  });

  it("4. lists/submits/decides approvals without forbidden query params and preserves idempotency reuse/rotation", async () => {
    const calls: Array<{ url: string; method: string; headers: Headers; body: string | null }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      calls.push({ url, method, headers, body: init?.body ? String(init.body) : null });

      if (method === "GET" && url.includes("/approvals?")) {
        return jsonResponse({ success: true, data: { items: [makeApprovalRow()] } });
      }
      if (method === "POST" && url.endsWith("/approvals")) {
        return jsonResponse({ success: true, data: makeApprovalRow() }, 201);
      }
      if (method === "POST" && url.endsWith(`/approvals/${APPROVAL_ID}/decide`)) {
        return jsonResponse(
          {
            success: true,
            data: {
              approval: makeApprovalRow({ status: "APPROVED", approvalsCount: 1 }),
              decision: {
                id: DECISION_ID,
                approvalId: APPROVAL_ID,
                actorId: USER_APP1,
                action: "APPROVE",
                actorRoleKeys: ["super_admin"],
                comment: "Verified launch readiness",
                delegatedTo: null,
                escalatedTo: null,
                createdAt: NOW_ISO,
              },
              idempotentReplay: true,
              executionStatus: "WORKFLOW_ONLY",
              overrideId: null,
            },
          },
          200,
          { "Idempotency-Replayed": "true" }
        );
      }
      return jsonResponse({ success: false, message: "Unexpected" }, 404);
    }) as typeof fetch;

    const list = await platformOperationsApi.listApprovals({
      page: 1,
      limit: 50,
      status: "PENDING",
      tenantId: TENANT_ID,
    });
    assert.equal(list.data.items.length, 1);
    assert.equal(calls[0].url.includes("category="), false);
    assert.equal(calls[0].url.includes("search="), false);

    await platformOperationsApi.submitApproval({
      category: "TENANT_ACTIVATION",
      tenantId: TENANT_ID,
      resourceType: "organization",
      resourceId: TENANT_ID,
      title: "Activate Alpha Academy",
      summary: "Checks passed",
      payload: { reason: "Verified" },
    });
    assert.equal(calls[1].headers.get("x-csrf-token"), "csrf-token-sa08-valid");

    const slot1 = resolveApprovalDecisionIdempotencyKey(null, "fp-1");
    const slot1Same = resolveApprovalDecisionIdempotencyKey(slot1, "fp-1");
    const slot2Diff = resolveApprovalDecisionIdempotencyKey(slot1, "fp-2");
    assert.equal(slot1.key, slot1Same.key);
    assert.notEqual(slot1.key, slot2Diff.key);

    const decided = await platformOperationsApi.decideApproval(
      APPROVAL_ID,
      { action: "APPROVE", comment: "Verified launch readiness" },
      { idempotencyKey: slot1.key }
    );
    assert.equal(decided.idempotencyReplayed, true);
    assert.equal(calls[2].headers.get("idempotency-key"), slot1.key);
    assert.equal(calls[2].headers.get("x-csrf-token"), "csrf-token-sa08-valid");
  });

  it("5. validates exceptions queries/mutations, strips secrets & PII, and enforces status open helper", async () => {
    assert.equal(isExceptionOpenStatus("OPEN"), true);
    assert.equal(isExceptionOpenStatus("TRIAGED"), true);
    assert.equal(isExceptionOpenStatus("IN_PROGRESS"), true);
    assert.equal(isExceptionOpenStatus("ESCALATED"), true);
    assert.equal(isExceptionOpenStatus("RESOLVED"), false);
    assert.equal(isExceptionOpenStatus("DISMISSED"), false);

    // Query & filter validation
    assert.ok(validateExceptionFilterInputs({ tenantId: "not-a-uuid" }));
    assert.ok(validateExceptionFilterInputs({ fromDate: "2026-12-30", toDate: "2026-12-01" }));
    assert.ok(validateExceptionFilterInputs({ category: "DROP TABLE;" }));
    assert.equal(
      listExceptionsQuerySchema.safeParse({
        page: 1,
        limit: 25,
        sortBy: "severity",
        sortOrder: "desc",
        category: "provisioning",
      }).success,
      true
    );

    // Secret-like keys rejected before create
    assert.equal(
      hasForbiddenExceptionContextKey({ apiKey: "secret", ok: true }),
      "apiKey"
    );
    assert.equal(
      createExceptionRequestSchema.safeParse({
        exceptionCode: "OPS_1",
        category: "OPERATIONS",
        title: "Secret leak attempt",
        description: "Should fail",
        context: { webhookSecret: "whsec_123" },
      }).success,
      false
    );

    // Empty patch rejected
    assert.equal(updateExceptionRequestSchema.safeParse({}).success, false);

    // Response sanitizer strips sensitive keys and extracts only allowlisted tags
    const rawCtx = {
      errorCode: "DB_TIMEOUT",
      stageNumber: 4,
      retryable: true,
      passwordHash: "$argon2id$xyz",
      webhookSecret: "whsec_abc",
      requesterEmail: "admin@school.test",
      rawPayload: { card: "4242" },
      arbitraryNote: "drop me",
    };
    const tags = extractSafeExceptionTags(rawCtx);
    assert.deepEqual(
      tags.map((t) => t.key).sort(),
      ["errorCode", "retryable", "stageNumber"]
    );
    const sanitized = sanitizeExceptionContextForDisplay(rawCtx);
    assert.equal(sanitized.passwordHash, "[REDACTED]");
    assert.equal(sanitized.webhookSecret, "[REDACTED]");
    assert.equal(sanitized.requesterEmail, "[REDACTED]");
    assert.equal(sanitized.rawPayload, "[REDACTED]");
    assert.equal("arbitraryNote" in sanitized, false);

    let patchBody = "";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (init?.method === "PATCH") {
        patchBody = String(init.body ?? "");
        return jsonResponse({
          success: true,
          data: makeExceptionRow({ status: "RESOLVED", resolutionNotes: "Fixed stage 4 lock." }),
        });
      }
      assert.ok(url.includes("status=OPEN"));
      return jsonResponse({
        success: true,
        data: {
          items: [makeExceptionRow()],
          meta: {
            total: 1,
            page: 1,
            limit: 25,
            totalPages: 1,
            hasNextPage: false,
            hasPreviousPage: false,
          },
        },
      });
    }) as typeof fetch;

    const listRes = await platformOperationsApi.listExceptions({
      page: 1,
      limit: 25,
      status: "OPEN",
    });
    assert.equal(listRes.data.meta.total, 1);
    assert.equal(listRes.data.items[0].context.passwordHash, "[REDACTED]");
    assert.equal(listRes.data.items[0].context.webhookSecret, "[REDACTED]");
    assert.equal(listRes.data.items[0].context.requesterEmail, "[REDACTED]");

    const updated = await platformOperationsApi.updateException(EXCEPTION_ID, {
      status: "RESOLVED",
      resolutionNotes: "Fixed stage 4 lock.",
    });
    assert.equal(updated.data.status, "RESOLVED");
    assert.match(patchBody, /RESOLVED/);
  });

  it("6. never auto-retries unsafe mutations on 503 and never replays after 401 refresh", async () => {
    let callCount = 0;
    globalThis.fetch = (async () => {
      callCount += 1;
      return jsonResponse(
        { success: false, code: "SERVICE_UNAVAILABLE", message: "Backend unavailable" },
        503
      );
    }) as typeof fetch;

    await assert.rejects(
      () =>
        platformOperationsApi.updateException(EXCEPTION_ID, {
          status: "TRIAGED",
        }),
      (err: unknown) => {
        const sanitized = sanitizeOperationsError(err);
        assert.equal(sanitized.isUncertainOutcome, true);
        return true;
      }
    );
    assert.equal(callCount, 1, "PATCH /exceptions/:id must execute strictly once on 503");

    callCount = 0;
    let refreshCalls = 0;
    platformApiClient.configureAuthHandlers({
      refreshSession: async () => {
        refreshCalls += 1;
        return true;
      },
    });
    globalThis.fetch = (async () => {
      callCount += 1;
      return jsonResponse(
        { success: false, code: "SESSION_EXPIRED", message: "Expired" },
        401
      );
    }) as typeof fetch;

    await assert.rejects(
      () =>
        platformOperationsApi.createException({
          exceptionCode: "OPS_TIMEOUT",
          category: "OPERATIONS",
          title: "Timeout occurred",
          description: "Test no replay after 401 refresh",
        }),
      (err: unknown) => {
        const sanitized = sanitizeOperationsError(err);
        assert.equal(sanitized.retrySkippedAfterRefresh, true);
        return true;
      }
    );
    assert.equal(refreshCalls, 1);
    assert.equal(callCount, 1, "POST /exceptions must not auto-replay after 401 refresh");
  });

  it("7. classifies CSRF, SoD, and SQL/secret error scrubbing safely", () => {
    const csrfErr = new PlatformApiError(
      "Invalid CSRF token",
      403,
      "FORBIDDEN",
      undefined,
      { reasonCode: "CSRF_TOKEN_INVALID" }
    );
    const csrfSanitized = sanitizeOperationsError(csrfErr);
    assert.equal(csrfSanitized.isCsrfError, true);
    assert.equal(csrfSanitized.isPermissionDenied, false);

    const sodErr = new PlatformApiError(
      "Separation of duties violation: requester cannot approve.",
      403,
      "FORBIDDEN",
      undefined,
      { reasonCode: "SELF_APPROVAL_FORBIDDEN" }
    );
    const sodSanitized = sanitizeOperationsError(sodErr);
    assert.equal(sodSanitized.isSodViolation, true);
    assert.equal(sodSanitized.isPermissionDenied, true);

    const leakErr = new PlatformApiError(
      "SELECT * FROM platform_approvals WHERE secret='x' postgresql://user:pass@localhost/db",
      500,
      "INTERNAL_ERROR"
    );
    const leakSanitized = sanitizeOperationsError(leakErr);
    assert.equal(leakSanitized.message.includes("postgresql://"), false);
    assert.equal(leakSanitized.message.includes("SELECT * FROM"), false);
  });

  it("8. maps live overview queues with deep-links and INFO_REQUESTED monitoring discrepancy note", () => {
    const mapped = mapOperationalQueuesFromApi({
      organizations: null,
      organizationsTotal: null,
      approvals: [
        {
          id: APPROVAL_ID,
          category: "TENANT_ACTIVATION",
          status: "INFO_REQUESTED",
          priority: "HIGH",
          tenantId: TENANT_ID,
          resourceType: "organization",
          resourceId: TENANT_ID,
          title: "Needs more documents",
          summary: "Waiting for verification",
          requestedBy: USER_REQ,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
      exceptions: [
        {
          id: EXCEPTION_ID,
          exceptionCode: "PROV_099",
          category: "PROVISIONING",
          severity: "CRITICAL",
          status: "OPEN",
          tenantId: TENANT_ID,
          title: "Stage 4 hold",
          description: "Failed",
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
      supportTickets: null,
      subscriptions: null,
      plans: null,
      monitoringProvisioningFailed: 0,
    });

    assert.equal(
      mapped.queues.provisioning_exceptions[0].href,
      "/exceptions?search=PROV_099"
    );
    assert.equal(
      mapped.queues.administrative_approvals[0].href,
      `/approvals?request=${APPROVAL_ID}`
    );
    assert.match(mapped.sourceNotes.administrative_approvals ?? "", /TD-SA08-002/);
  });

  it("9. guarantees zero fixture leakage, zero browser storage secrets, zero direct fetch, and no fake exception Retry buttons", () => {
    const sa08Files = [
      "lib/operations/operationsManagement.ts",
      "lib/api/platformOperationsApi.ts",
      "components/operations/OperationsErrorBanner.tsx",
      "components/operations/ApprovalsLiveView.tsx",
      "components/operations/ExceptionsLiveView.tsx",
    ];
    for (const rel of sa08Files) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      assert.equal(src.includes("usePlatformStore"), false, `${rel} must not usePlatformStore`);
      assert.equal(src.includes("localStorage"), false, `${rel} must not touch localStorage`);
      assert.equal(src.includes("sessionStorage"), false, `${rel} must not touch sessionStorage`);
      assert.equal(/\bfetch\s*\(/.test(src), false, `${rel} must not call fetch() directly`);
      assert.equal(/\bINITIAL_[A-Z0-9_]+/.test(src), false, `${rel} must not import INITIAL_* fixtures`);
      assert.equal(src.includes("CustomerSuccessTasksPanel"), false, `${rel} must not render mock tasks`);
    }

    const excViewSrc = fs.readFileSync(
      path.join(process.cwd(), "components/operations/ExceptionsLiveView.tsx"),
      "utf8"
    );
    assert.equal(
      />\s*Retry Exception\s*</i.test(excViewSrc),
      false,
      "ExceptionsLiveView must not expose a fake exception retry button"
    );
    assert.equal(
      /setInterval|setTimeout/.test(excViewSrc),
      false,
      "ExceptionsLiveView must not simulate background processing with timers"
    );

    const queuesSrc = fs.readFileSync(
      path.join(process.cwd(), "components/operations/PlatformOperationsQueues.tsx"),
      "utf8"
    );
    assert.equal(
      /setInterval|setTimeout/.test(queuesSrc),
      false,
      "PlatformOperationsQueues must not fake background queue processing"
    );
  });
});
