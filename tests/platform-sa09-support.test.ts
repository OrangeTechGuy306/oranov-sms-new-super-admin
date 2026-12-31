import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  platformSupportApi,
  SUPPORT_API_ENDPOINTS,
} from '../lib/api/platformSupportApi';
import { platformApiClient } from '../lib/api/platformApiClient';
import { PlatformApiError } from '../lib/api/dataSource';
import {
  SUPPORT_ACCESS_AUDIT_ACTIONS,
  SUPPORT_PERMISSIONS,
  VERIFIED_TENANT_PERMISSION_PRESETS,
  evaluateInformationalSlaTimestamps,
  evaluateSupportGrantDisplayState,
  extractSafeSupportDetailEntries,
  isSensitiveSupportPermission,
  resolveGrantBindingStatus,
  sanitizeSupportError,
  sanitizeSupportText,
  validateGrantPermissionKey,
} from '../lib/support/supportManagement';
import { CANONICAL_PLATFORM_ROLES } from '../lib/iam/canonicalCatalog';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const CAMPUS_A = '33333333-3333-4333-8333-333333333333';
const TICKET_ID = '44444444-4444-4444-8444-444444444444';
const GRANT_ID = '55555555-5555-4555-8555-555555555555';
const OPERATOR_A = '66666666-6666-4666-8666-666666666666';
const OPERATOR_B = '77777777-7777-4777-8777-777777777777';

type RecordedCall = {
  method: string;
  url: string;
  body?: unknown;
  options?: Record<string, unknown>;
};

function makeSuccessResponse<T>(data: T) {
  return {
    success: true as const,
    data,
    requestId: 'req-sa09-test',
    timestamp: '2026-12-30T12:00:00.000Z',
  };
}

function makeTicketFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: TICKET_ID,
    ticketNumber: 'TKT-PLAT-000042',
    tenantId: TENANT_A,
    createdByPool: 'PLATFORM',
    createdByUserId: OPERATOR_A,
    requesterEmail: 'admin@alpha.test',
    category: 'BILLING',
    subject: 'Invoice mismatch inquiry',
    description: 'Tenant requested clarification on invoice line items.',
    priority: 'HIGH',
    severity: 'MEDIUM',
    status: 'OPEN',
    assignedTo: OPERATOR_B,
    escalatedTo: null,
    supportAccessGrantId: null,
    firstResponseDueAt: '2026-12-30T14:00:00.000Z',
    firstRespondedAt: null,
    resolutionDueAt: '2026-12-31T12:00:00.000Z',
    resolvedAt: null,
    closedAt: null,
    reopenedCount: 0,
    csatScore: null,
    csatComment: null,
    metadata: { source: 'portal', webhookSecret: 'whsec_should_be_masked' },
    createdAt: '2026-12-30T12:00:00.000Z',
    updatedAt: '2026-12-30T12:05:00.000Z',
    ...overrides,
  };
}

function makeGrantFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: GRANT_ID,
    supportUserId: OPERATOR_A,
    targetTenantId: TENANT_A,
    ticketReference: 'TKT-PLAT-000042',
    reason: 'Investigating invoice setup per tenant request.',
    allowedPermissions: ['organization.view'],
    scope: 'TENANT',
    campusId: null,
    status: 'REQUESTED',
    requiresApproval: true,
    requestedBy: OPERATOR_A,
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    rejectionReason: null,
    startsAt: '2026-12-30T12:00:00.000Z',
    expiresAt: '2026-12-30T13:00:00.000Z',
    revokedBy: null,
    revokedAt: null,
    revocationReason: null,
    lastUsedAt: null,
    useCount: 0,
    createdAt: '2026-12-30T12:00:00.000Z',
    ...overrides,
  };
}

describe('Phase SA-09: Support Desk & Time-Bound Support Access Grants', () => {
  const origGet = platformApiClient.get.bind(platformApiClient);
  const origPost = platformApiClient.post.bind(platformApiClient);
  const origPut = platformApiClient.put.bind(platformApiClient);
  const origPatch = platformApiClient.patch.bind(platformApiClient);
  let calls: RecordedCall[] = [];

  beforeEach(() => {
    calls = [];
  });

  afterEach(() => {
    platformApiClient.get = origGet;
    platformApiClient.post = origPost;
    platformApiClient.put = origPut;
    platformApiClient.patch = origPatch;
  });

  // ─── 1. Support Tickets API Contracts & Safety ─────────────────────────────
  describe('1. Support Tickets API Contracts', () => {
    it('lists tickets with server-supported params only (never sends priority or search)', async () => {
      platformApiClient.get = (async (url: string, options?: Record<string, unknown>) => {
        calls.push({ method: 'GET', url, options });
        return makeSuccessResponse({
          items: [
            {
              ticket: makeTicketFixture({ passwordHash: '$argon2id$leaked' }),
              organizationName: 'Alpha Academy',
            },
          ],
        });
      }) as typeof platformApiClient.get;

      const res = await platformSupportApi.listTickets({
        page: 2,
        limit: 50,
        status: 'OPEN',
        tenantId: TENANT_A,
      });

      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, SUPPORT_API_ENDPOINTS.tickets);
      const params = calls[0].options?.params as Record<string, unknown>;
      assert.deepEqual(params, {
        page: 2,
        limit: 50,
        status: 'OPEN',
        tenantId: TENANT_A,
      });
      assert.equal('priority' in params, false);
      assert.equal('search' in params, false);
      // .strip() removes unexpected credential fields
      assert.equal('passwordHash' in res.data.items[0].ticket, false);

      // Strict schema rejects unsupported filter keys
      await assert.rejects(() =>
        platformSupportApi.listTickets({
          page: 1,
          limit: 25,
          // @ts-expect-error testing runtime rejection
          priority: 'HIGH',
        })
      );
    });

    it('loads ticket details with separated public/internal messages and events', async () => {
      platformApiClient.get = (async (url: string) => {
        calls.push({ method: 'GET', url });
        return makeSuccessResponse({
          ticket: makeTicketFixture(),
          messages: [
            {
              id: 'm1',
              ticketId: TICKET_ID,
              tenantId: TENANT_A,
              senderPool: 'PLATFORM',
              senderUserId: OPERATOR_A,
              visibility: 'TENANT_VISIBLE',
              body: 'Public reply',
              createdAt: '2026-12-30T12:10:00.000Z',
            },
            {
              id: 'm2',
              ticketId: TICKET_ID,
              tenantId: TENANT_A,
              senderPool: 'PLATFORM',
              senderUserId: OPERATOR_A,
              visibility: 'INTERNAL_NOTE',
              body: 'Internal diagnostic note',
              createdAt: '2026-12-30T12:11:00.000Z',
            },
          ],
          events: [
            {
              id: 'e1',
              ticketId: TICKET_ID,
              tenantId: TENANT_A,
              actorPool: 'PLATFORM',
              actorUserId: OPERATOR_A,
              eventType: 'TICKET_CREATED',
              details: { priority: 'HIGH', apiKey: 'sk_test_12345' },
              createdAt: '2026-12-30T12:00:00.000Z',
            },
          ],
        });
      }) as typeof platformApiClient.get;

      const res = await platformSupportApi.getTicketDetail(TICKET_ID);
      assert.equal(calls[0].url, SUPPORT_API_ENDPOINTS.ticketById(TICKET_ID));
      assert.equal(res.data.messages.length, 2);
      const safeEntries = extractSafeSupportDetailEntries(res.data.events[0].details);
      const apiKeyEntry = safeEntries.find((e) => e.key === 'apiKey');
      assert.equal(apiKeyEntry?.value, '[REDACTED]');
    });

    it('rejects ticket creation without valid tenant UUID and enforces safe mutation options', async () => {
      await assert.rejects(() =>
        platformSupportApi.createTicket({
          tenantId: 'not-a-uuid',
          category: 'BUG',
          subject: 'Valid subject',
          description: 'Valid description',
          priority: 'HIGH',
          severity: 'MEDIUM',
        })
      );

      platformApiClient.post = (async (
        url: string,
        body?: unknown,
        options?: Record<string, unknown>
      ) => {
        calls.push({ method: 'POST', url, body, options });
        return makeSuccessResponse(makeTicketFixture());
      }) as typeof platformApiClient.post;

      await platformSupportApi.createTicket({
        tenantId: TENANT_A,
        category: 'BILLING',
        subject: 'Billing follow up',
        description: 'Follow up on invoice schedule.',
        priority: 'HIGH',
        severity: 'MEDIUM',
      });

      assert.equal(calls.length, 1);
      assert.equal(calls[0].options?.retries, 0);
      assert.equal(calls[0].options?.retryOnAuthRefresh, false);
      assert.equal(calls[0].options?.suppressForbiddenHandler, true);
    });

    it('rejects unsupported category/severity updates on PATCH /support/tickets/:id', async () => {
      await assert.rejects(() =>
        platformSupportApi.updateTicket(TICKET_ID, {
          // @ts-expect-error category is immutable on backend
          category: 'SECURITY',
        })
      );
      await assert.rejects(() => platformSupportApi.updateTicket(TICKET_ID, {}));

      platformApiClient.patch = (async (
        url: string,
        body?: unknown,
        options?: Record<string, unknown>
      ) => {
        calls.push({ method: 'PATCH', url, body, options });
        return makeSuccessResponse(makeTicketFixture({ status: 'IN_PROGRESS' }));
      }) as typeof platformApiClient.patch;

      await platformSupportApi.updateTicket(TICKET_ID, {
        status: 'IN_PROGRESS',
        assignedTo: OPERATOR_B,
        reason: 'Assigned to specialist',
      });

      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, SUPPORT_API_ENDPOINTS.ticketById(TICKET_ID));
      assert.equal(calls[0].options?.retries, 0);
      assert.equal(calls[0].options?.retryOnAuthRefresh, false);
    });

    it('sends public replies and internal notes with explicit visibility and zero retries', async () => {
      platformApiClient.post = (async (
        url: string,
        body?: unknown,
        options?: Record<string, unknown>
      ) => {
        calls.push({ method: 'POST', url, body, options });
        const vis = (body as { visibility: 'TENANT_VISIBLE' | 'INTERNAL_NOTE' }).visibility;
        return makeSuccessResponse({
          id: 'msg-1',
          ticketId: TICKET_ID,
          tenantId: TENANT_A,
          senderPool: 'PLATFORM',
          senderUserId: OPERATOR_A,
          visibility: vis,
          body: (body as { body: string }).body,
          createdAt: '2026-12-30T12:20:00.000Z',
        });
      }) as typeof platformApiClient.post;

      await platformSupportApi.addTicketMessage(TICKET_ID, {
        visibility: 'TENANT_VISIBLE',
        body: 'We reviewed your billing schedule.',
      });
      await platformSupportApi.addTicketMessage(TICKET_ID, {
        visibility: 'INTERNAL_NOTE',
        body: 'Internal check: verified ledger balance.',
      });

      assert.equal(calls.length, 2);
      assert.equal(
        (calls[0].body as { visibility: string }).visibility,
        'TENANT_VISIBLE'
      );
      assert.equal(
        (calls[1].body as { visibility: string }).visibility,
        'INTERNAL_NOTE'
      );
      assert.equal(calls[0].options?.retries, 0);
      assert.equal(calls[1].options?.retryOnAuthRefresh, false);
    });
  });

  // ─── 2. SLA Policies & Informational Timestamp Logic ──────────────────────
  describe('2. SLA Policies & Informational State', () => {
    it('reads SLA policies and validates resolutionMinutes >= firstResponseMinutes on upsert', async () => {
      platformApiClient.get = (async (url: string) => {
        calls.push({ method: 'GET', url });
        return makeSuccessResponse({
          items: [
            {
              id: 'sla-1',
              priority: 'HIGH',
              firstResponseMinutes: 120,
              resolutionMinutes: 1440,
              escalationAfterMinutes: 720,
              isActive: true,
              updatedAt: '2026-12-30T12:00:00.000Z',
            },
          ],
        });
      }) as typeof platformApiClient.get;

      const listRes = await platformSupportApi.listSlaPolicies();
      assert.equal(listRes.data.items.length, 1);

      await assert.rejects(() =>
        platformSupportApi.upsertSlaPolicy({
          priority: 'HIGH',
          firstResponseMinutes: 200,
          resolutionMinutes: 100,
          escalationAfterMinutes: 120,
          isActive: true,
        })
      );

      platformApiClient.put = (async (
        url: string,
        body?: unknown,
        options?: Record<string, unknown>
      ) => {
        calls.push({ method: 'PUT', url, body, options });
        return makeSuccessResponse({
          id: 'sla-1',
          ...(body as object),
          updatedAt: '2026-12-30T12:30:00.000Z',
        });
      }) as typeof platformApiClient.put;

      await platformSupportApi.upsertSlaPolicy({
        priority: 'HIGH',
        firstResponseMinutes: 90,
        resolutionMinutes: 720,
        escalationAfterMinutes: 360,
        isActive: true,
      });

      assert.equal(calls[1].method, 'PUT');
      assert.equal(calls[1].url, SUPPORT_API_ENDPOINTS.slaPolicies);
      assert.equal(calls[1].options?.retries, 0);
      assert.equal(calls[1].options?.retryOnAuthRefresh, false);
    });

    it('clearly labels SLA timestamp evaluations as client_clock_informational', () => {
      const overdue = evaluateInformationalSlaTimestamps(
        {
          status: 'OPEN',
          firstResponseDueAt: '2026-12-30T10:00:00.000Z',
          firstRespondedAt: null,
          resolutionDueAt: '2026-12-30T11:00:00.000Z',
          resolvedAt: null,
        },
        Date.parse('2026-12-30T12:00:00.000Z')
      );
      assert.equal(overdue.source, 'client_clock_informational');
      assert.equal(overdue.resolutionState, 'overdue_informational');
      assert.ok(overdue.label.toLowerCase().includes('informational'));

      const missing = evaluateInformationalSlaTimestamps({ status: 'OPEN' });
      assert.equal(missing.firstResponseState, 'unknown');
      assert.equal(missing.resolutionState, 'unknown');
    });
  });

  // ─── 3. Support Access Grants Lifecycle & Security ─────────────────────────
  describe('3. Support Access Grants & Controlled Tenant Inspection', () => {
    it('enforces strict grant request validation (no wildcards, no organizations.view, valid scope & duration, requiresApproval=true)', async () => {
      // Reject wildcard
      await assert.rejects(() =>
        platformSupportApi.requestSupportAccessGrant({
          supportUserId: OPERATOR_A,
          targetTenantId: TENANT_A,
          ticketReference: 'TKT-PLAT-000042',
          reason: 'Wildcard attempt',
          allowedPermissions: ['*'],
          scope: 'TENANT',
          durationMinutes: 60,
          requiresApproval: true,
        })
      );

      // Reject unregistered plural organizations.view
      await assert.rejects(() =>
        platformSupportApi.requestSupportAccessGrant({
          supportUserId: OPERATOR_A,
          targetTenantId: TENANT_A,
          ticketReference: 'TKT-PLAT-000042',
          reason: 'Wrong plural key',
          allowedPermissions: ['organizations.view'],
          scope: 'TENANT',
          durationMinutes: 60,
          requiresApproval: true,
        })
      );

      // Reject CAMPUS without campusId
      await assert.rejects(() =>
        platformSupportApi.requestSupportAccessGrant({
          supportUserId: OPERATOR_A,
          targetTenantId: TENANT_A,
          ticketReference: 'TKT-PLAT-000042',
          reason: 'Missing campusId',
          allowedPermissions: ['campuses.view'],
          scope: 'CAMPUS',
          campusId: null,
          durationMinutes: 60,
          requiresApproval: true,
        })
      );

      // Reject TENANT with campusId
      await assert.rejects(() =>
        platformSupportApi.requestSupportAccessGrant({
          supportUserId: OPERATOR_A,
          targetTenantId: TENANT_A,
          ticketReference: 'TKT-PLAT-000042',
          reason: 'Unexpected campusId',
          allowedPermissions: ['organization.view'],
          scope: 'TENANT',
          campusId: CAMPUS_A,
          durationMinutes: 60,
          requiresApproval: true,
        })
      );

      // Reject out-of-range duration (> 1440 or < 5)
      await assert.rejects(() =>
        platformSupportApi.requestSupportAccessGrant({
          supportUserId: OPERATOR_A,
          targetTenantId: TENANT_A,
          ticketReference: 'TKT-PLAT-000042',
          reason: 'Too long duration',
          allowedPermissions: ['organization.view'],
          scope: 'TENANT',
          durationMinutes: 1441,
          requiresApproval: true,
        })
      );
      await assert.rejects(() =>
        platformSupportApi.requestSupportAccessGrant({
          supportUserId: OPERATOR_A,
          targetTenantId: TENANT_A,
          ticketReference: 'TKT-PLAT-000042',
          reason: 'Too short duration',
          allowedPermissions: ['organization.view'],
          scope: 'TENANT',
          durationMinutes: 4,
          requiresApproval: true,
        })
      );

      // Valid request passes with retries: 0 & retryOnAuthRefresh: false
      platformApiClient.post = (async (
        url: string,
        body?: unknown,
        options?: Record<string, unknown>
      ) => {
        calls.push({ method: 'POST', url, body, options });
        return makeSuccessResponse({ grant: makeGrantFixture() });
      }) as typeof platformApiClient.post;

      const res = await platformSupportApi.requestSupportAccessGrant({
        supportUserId: OPERATOR_A,
        targetTenantId: TENANT_A,
        ticketReference: 'TKT-PLAT-000042',
        reason: 'Customer requested billing check.',
        allowedPermissions: ['organization.view', 'roles.view'],
        scope: 'TENANT',
        durationMinutes: 30,
        requiresApproval: true,
      });

      assert.equal(res.data.grant.status, 'REQUESTED');
      assert.equal(calls[0].url, SUPPORT_API_ENDPOINTS.supportAccess);
      assert.equal((calls[0].body as { requiresApproval: boolean }).requiresApproval, true);
      assert.equal(calls[0].options?.retries, 0);
      assert.equal(calls[0].options?.retryOnAuthRefresh, false);
    });

    it('detects sensitive permission prefixes and rejects unregistered default keys', () => {
      assert.equal(isSensitiveSupportPermission('health.view'), true);
      assert.equal(isSensitiveSupportPermission('safeguarding.cases.view'), true);
      assert.equal(isSensitiveSupportPermission('hr.payroll.view'), true);
      assert.equal(isSensitiveSupportPermission('finance.invoices.view'), true);
      assert.equal(isSensitiveSupportPermission('organization.view'), false);
      assert.ok(validateGrantPermissionKey('organizations.view'));
      assert.ok(validateGrantPermissionKey('*'));
      assert.equal(validateGrantPermissionKey('organization.view'), null);
      assert.ok(
        VERIFIED_TENANT_PERMISSION_PRESETS.some((p) => p.key === 'organization.view')
      );
      assert.ok(
        VERIFIED_TENANT_PERMISSION_PRESETS.every((p) => p.key !== 'organizations.view')
      );
    });

    it('enforces dual-control & expiry advisory state for grant actions (never client-only enforcement)', () => {
      const future = '2026-12-30T13:00:00.000Z';
      const past = '2026-12-30T11:00:00.000Z';
      const nowMs = Date.parse('2026-12-30T12:00:00.000Z');

      // Requester cannot self-approve
      const selfView = evaluateSupportGrantDisplayState({
        grant: makeGrantFixture({ expiresAt: future }),
        actorUserId: OPERATOR_A,
        canApprove: true,
        canRevoke: true,
        nowMs,
      });
      assert.equal(selfView.canOfferApprove, false);
      assert.ok(selfView.approveBlockedReason?.includes('Dual control'));

      // Separate approver can approve non-expired REQUESTED grant
      const peerView = evaluateSupportGrantDisplayState({
        grant: makeGrantFixture({ expiresAt: future }),
        actorUserId: OPERATOR_B,
        canApprove: true,
        canRevoke: false,
        nowMs,
      });
      assert.equal(peerView.canOfferApprove, true);
      assert.equal(peerView.canOfferReject, true);

      // Expired REQUESTED grant blocks approve button
      const expiredReq = evaluateSupportGrantDisplayState({
        grant: makeGrantFixture({ expiresAt: past }),
        actorUserId: OPERATOR_B,
        canApprove: true,
        canRevoke: false,
        nowMs,
      });
      assert.equal(expiredReq.canOfferApprove, false);
      assert.equal(expiredReq.isPastExpiryByClientClock, true);

      // ACTIVE grant remains revocable even if client clock says past expiry (fail-safe)
      const activePastClock = evaluateSupportGrantDisplayState({
        grant: makeGrantFixture({ status: 'ACTIVE', expiresAt: past }),
        actorUserId: OPERATOR_B,
        canApprove: false,
        canRevoke: true,
        nowMs,
      });
      assert.equal(activePastClock.canOfferRevoke, true);
    });

    it('always passes explicit ?permission= to inspectTenantViaTicketGrant (TD-SA09-001 workaround) and flags binding mismatch (TD-SA09-002)', async () => {
      await assert.rejects(() =>
        platformSupportApi.inspectTenantViaTicketGrant(TICKET_ID, {
          permission: 'organizations.view',
        })
      );

      platformApiClient.get = (async (url: string, options?: Record<string, unknown>) => {
        calls.push({ method: 'GET', url, options });
        return makeSuccessResponse({
          ticketId: TICKET_ID,
          ticketNumber: 'TKT-PLAT-000042',
          grantId: GRANT_ID,
          grantExpiresAt: '2026-12-30T13:00:00.000Z',
          sensitivePermissionVerified: false,
          tenant: {
            id: TENANT_A,
            name: 'Alpha Academy',
            slug: 'alpha-academy',
            lifecycleStatus: 'ACTIVE',
            institutionType: 'K12',
          },
          subscription: {
            planId: 'plan_growth',
            billingCycle: 'ANNUAL',
            trialEndsAt: null,
            graceEndsAt: null,
          },
        });
      }) as typeof platformApiClient.get;

      const res = await platformSupportApi.inspectTenantViaTicketGrant(TICKET_ID, {
        permission: 'organization.view',
      });
      assert.equal(calls[0].url, SUPPORT_API_ENDPOINTS.ticketInspect(TICKET_ID));
      assert.equal(
        (calls[0].options?.params as Record<string, unknown>).permission,
        'organization.view'
      );
      assert.equal(calls[0].options?.retries, 0);
      assert.equal(calls[0].options?.retryOnAuthRefresh, false);
      assert.equal(res.data.tenant?.id, TENANT_A);

      // Binding check flags mismatch when consumed grant references a different ticket
      const binding = resolveGrantBindingStatus({
        ticketNumber: 'TKT-PLAT-000042',
        linkedGrantId: null,
        inspectedGrantId: GRANT_ID,
        grants: [{ id: GRANT_ID, ticketReference: 'TKT-PLAT-000099' }],
      });
      assert.equal(binding.matchesLinkedGrant, false);
      assert.equal(binding.matchesTicketReference, false);
      assert.ok(binding.mismatchWarning?.includes('TD-SA09-002'));
    });

    it('rejects/revokes grants via dedicated endpoints with mandatory reason & fetches SUPPORT_ACCESS_* audit logs', async () => {
      await assert.rejects(() =>
        platformSupportApi.revokeSupportAccessGrant(GRANT_ID, 'no')
      );

      platformApiClient.post = (async (
        url: string,
        body?: unknown,
        options?: Record<string, unknown>
      ) => {
        calls.push({ method: 'POST', url, body, options });
        return makeSuccessResponse({ grant: makeGrantFixture({ status: 'REVOKED' }) });
      }) as typeof platformApiClient.post;

      platformApiClient.get = (async (url: string, options?: Record<string, unknown>) => {
        calls.push({ method: 'GET', url, options });
        return makeSuccessResponse({ logs: [], total: 0 });
      }) as typeof platformApiClient.get;

      await platformSupportApi.approveSupportAccessGrant(GRANT_ID, 'Approved by manager');
      await platformSupportApi.rejectSupportAccessGrant(GRANT_ID, 'Insufficient justification');
      await platformSupportApi.revokeSupportAccessGrant(GRANT_ID, 'Troubleshooting complete');
      await platformSupportApi.listSupportAccessAuditLogs({
        action: SUPPORT_ACCESS_AUDIT_ACTIONS[4],
        limit: 50,
      });

      assert.equal(calls[0].url, SUPPORT_API_ENDPOINTS.supportAccessApprove(GRANT_ID));
      assert.equal(calls[1].url, SUPPORT_API_ENDPOINTS.supportAccessReject(GRANT_ID));
      assert.equal(calls[2].url, SUPPORT_API_ENDPOINTS.supportAccessRevoke(GRANT_ID));
      assert.equal(calls[3].url, SUPPORT_API_ENDPOINTS.rbacAuditLogs);
      assert.equal(
        (calls[3].options?.params as Record<string, unknown>).action,
        'SUPPORT_ACCESS_USED'
      );
      // Verify canonical tenant isolation: cross-tenant param checked as valid UUID
      await assert.rejects(() =>
        platformSupportApi.listSupportAccessGrants({ targetTenantId: 'bad-id' })
      );
      platformApiClient.get = (async (url: string, options?: Record<string, unknown>) => {
        calls.push({ method: 'GET', url, options });
        return makeSuccessResponse({ grants: [makeGrantFixture({ targetTenantId: TENANT_B })], total: 1 });
      }) as typeof platformApiClient.get;
      const tenantBGrants = await platformSupportApi.listSupportAccessGrants({
        targetTenantId: TENANT_B,
      });
      assert.equal(tenantBGrants.data.grants[0].targetTenantId, TENANT_B);
      assert.equal(
        (calls[calls.length - 1].options?.params as Record<string, unknown>).targetTenantId,
        TENANT_B
      );
    });
  });

  // ─── 4. Error Sanitization, RBAC Catalog & Hygiene ─────────────────────────
  describe('4. Security, RBAC Catalogue & Fixture/Storage Isolation', () => {
    it('sanitizes SUPPORT_ACCESS_REQUIRED, CSRF errors, and auth-refresh non-replay errors safely', () => {
      const grantErr = sanitizeSupportError(
        new PlatformApiError(
          'Explicit active support access grant required.',
          403,
          'SUPPORT_ACCESS_REQUIRED',
          undefined,
          undefined,
          { requestId: 'req-1' }
        )
      );
      assert.equal(grantErr.isSupportGrantRequired, true);
      assert.equal(grantErr.statusCode, 403);

      const csrfErr = sanitizeSupportError(
        new PlatformApiError('Invalid CSRF token', 403, 'CSRF_TOKEN_INVALID')
      );
      assert.equal(csrfErr.isCsrfError, true);

      const skipped = sanitizeSupportError(
        new PlatformApiError(
          'Unauthorized',
          401,
          'AUTHENTICATION_REQUIRED',
          undefined,
          undefined,
          { requestId: 'req-2', retrySkipped: true }
        )
      );
      assert.equal(skipped.retrySkippedAfterRefresh, true);
      assert.ok(skipped.message.includes('not replayed automatically'));
      assert.equal(sanitizeSupportText('hello\u0000\u0007world'), 'hello  world');
    });

    it('preserves canonical SA-05 support permission separation of duties', () => {
      const opsMgr = CANONICAL_PLATFORM_ROLES.find((r) => r.key === 'operations_manager');
      const supportLead = CANONICAL_PLATFORM_ROLES.find((r) => r.key === 'support_lead');
      const compliance = CANONICAL_PLATFORM_ROLES.find((r) => r.key === 'compliance_auditor');
      const readonly = CANONICAL_PLATFORM_ROLES.find((r) => r.key === 'readonly_auditor');

      assert.ok(opsMgr?.permissionKeys.includes(SUPPORT_PERMISSIONS.tenantAccessApprove));
      assert.equal(
        opsMgr?.permissionKeys.includes(SUPPORT_PERMISSIONS.tenantAccessUse),
        false
      );
      assert.ok(supportLead?.permissionKeys.includes(SUPPORT_PERMISSIONS.tenantAccessUse));
      assert.equal(
        supportLead?.permissionKeys.includes(SUPPORT_PERMISSIONS.tenantAccessApprove),
        false
      );
      assert.ok(compliance?.permissionKeys.includes(SUPPORT_PERMISSIONS.auditGovernanceManage));
      assert.equal(readonly?.permissionKeys.includes(SUPPORT_PERMISSIONS.ticketsManage), false);
    });

    it('keeps live SA-09 modules strictly free of fixtures, browser storage, direct fetch(), and security timers', () => {
      const files = [
        'lib/support/supportManagement.ts',
        'lib/api/platformSupportApi.ts',
        'components/support/SupportErrorBanner.tsx',
        'components/support/SupportTicketDetailModal.tsx',
        'components/support/SupportDeskLiveView.tsx',
      ];
      const forbiddenPatterns = [
        /\busePlatformStore\b/,
        /\blocalStorage\b/,
        /\bsessionStorage\b/,
        /\bfetch\s*\(/,
        /\bINITIAL_SUPPORT_/,
        /\bINITIAL_SLA_/,
        /\bsetInterval\b/,
        /\bsetTimeout\b/,
        /dangerouslySetInnerHTML/,
      ];

      for (const rel of files) {
        const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
        for (const pat of forbiddenPatterns) {
          assert.equal(
            pat.test(content),
            false,
            `Forbidden pattern ${pat} found in ${rel}`
          );
        }
      }

      // Verify /support route hard-gates mock workspace out of API/production mode
      const pageSrc = fs.readFileSync(path.join(process.cwd(), 'app/support/page.tsx'), 'utf8');
      assert.ok(
        pageSrc.includes(
          "process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'"
        )
      );
      assert.ok(pageSrc.includes('<SupportDeskLiveView />'));
      assert.ok(pageSrc.includes('<Suspense'));
    });
  });
});
