import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';

import {
  ACTIVE_CANONICAL_PERMISSION_KEYS,
  CANONICAL_PLATFORM_MFA_REQUIRED_ROLES,
  CANONICAL_PLATFORM_PERMISSIONS,
  CANONICAL_PLATFORM_ROLES,
  CANONICAL_PLATFORM_ROLE_HIERARCHY_RANK,
  DEPRECATED_PLATFORM_PERMISSION_KEYS,
  classifyPlatformPermissionKey,
  normalizeCanonicalPlatformRoleKey,
  partitionPlatformPermissions,
  resolveCanonicalPlatformRoleRank,
} from '@/lib/iam/canonicalCatalog';
import {
  INITIAL_PLATFORM_PERMISSIONS,
  INITIAL_PLATFORM_ROLES,
} from '@/lib/iam/fixtures';
import {
  evaluatePlatformRouteAccess,
  getRoleDefinitionById,
  hasPlatformPermission,
  isCatalogPlatformPermission,
  isKnownPlatformPermission,
  resolveEffectivePlatformPermissions,
} from '@/lib/iam/rbac';
import {
  evaluateEffectivePermissions,
  validateRoleAssignment,
} from '@/lib/iam/evaluator';
import {
  canActorDelegateRole,
  canActorModifyTargetAccount,
  computeActorHighestRank,
  evaluateBreakGlassActions,
  getAllowedLifecycleActionsForStatus,
  getRoleDisplayMeta,
  isInvitationActionable,
  isLastProtectedOwnerAssignment,
  sanitizeIamMutationError,
} from '@/lib/iam/iamManagement';
import {
  buildPlatformSessionFromBackend,
  platformAuthApi,
} from '@/lib/api/platform-auth-api';
import { platformIamApi } from '@/lib/api/platformIamApi';
import { platformApiClient } from '@/lib/api/platformApiClient';
import { PlatformApiError } from '@/lib/api/dataSource';
import type { PlatformUser } from '@/lib/types/platform-users';

const UUID_ACTOR = '01950000-0000-7000-8000-000000000001';
const UUID_TARGET = '01950000-0000-7000-8000-000000000002';
const UUID_ROLE = '01950000-0000-7000-8000-000000000003';
const UUID_ASSIGN = '01950000-0000-7000-8000-000000000004';
const UUID_OVERRIDE = '01950000-0000-7000-8000-000000000005';
const UUID_INV = '01950000-0000-7000-8000-000000000006';
const UUID_BG = '01950000-0000-7000-8000-000000000007';

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function envelope(data: unknown) {
  return {
    success: true,
    data,
    requestId: 'req-sa05-test',
    timestamp: '2026-12-30T16:00:00.000Z',
  };
}

describe('Phase SA-05: Canonical IAM Catalog, Platform Users, RBAC & Break-Glass', () => {
  const originalFetch = globalThis.fetch;
  const originalDocument = (globalThis as { document?: unknown }).document;
  let capturedRequests: Array<{ url: string; method: string; headers: Headers; body: string | null }> = [];

  beforeEach(() => {
    capturedRequests = [];
    platformApiClient.resetAuthState();
    (globalThis as { document?: unknown }).document = {
      cookie: 'sms_platform_csrf=test-csrf-nonce.1000.9999999999.sig',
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

  function installFetchMock(
    handler: (url: string, method: string, body: unknown, headers: Headers) => Response | Promise<Response>
  ) {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      const headers = new Headers(init?.headers);
      const bodyStr = typeof init?.body === 'string' ? init.body : null;
      capturedRequests.push({ url, method, headers, body: bodyStr });
      let parsed: unknown = undefined;
      if (bodyStr) {
        try {
          parsed = JSON.parse(bodyStr);
        } catch {
          parsed = bodyStr;
        }
      }
      return handler(url, method, parsed, headers);
    }) as typeof fetch;
  }

  describe('1. Canonical Backend IAM Catalog Reconciliation', () => {
    test('mirrors all 69 backend permissions (68 active + 1 deprecated) and all 9 canonical roles', () => {
      assert.equal(CANONICAL_PLATFORM_PERMISSIONS.length, 69);
      assert.equal(ACTIVE_CANONICAL_PERMISSION_KEYS.size, 68);
      assert.equal(DEPRECATED_PLATFORM_PERMISSION_KEYS.size, 1);
      assert.ok(DEPRECATED_PLATFORM_PERMISSION_KEYS.has('tenants.provisioning.simulate'));

      assert.equal(INITIAL_PLATFORM_PERMISSIONS.length, 69);
      assert.equal(CANONICAL_PLATFORM_ROLES.length, 9);
      assert.equal(INITIAL_PLATFORM_ROLES.length, 9);

      // Fake legacy role must never exist in canonical or initial roles
      assert.equal(
        CANONICAL_PLATFORM_ROLES.some((r) => r.key === 'custom_operations_intern'),
        false
      );
      assert.equal(
        INITIAL_PLATFORM_ROLES.some((r) => r.id === 'custom_operations_intern'),
        false
      );

      // Exact ranks & MFA-required set
      assert.deepEqual(CANONICAL_PLATFORM_ROLE_HIERARCHY_RANK, {
        platform_owner: 100,
        super_admin: 90,
        operations_manager: 60,
        platform_operator: 40,
        technical_operator: 40,
        support_lead: 30,
        billing_admin: 30,
        compliance_auditor: 20,
        readonly_auditor: 10,
      });
      assert.deepEqual(
        Array.from(CANONICAL_PLATFORM_MFA_REQUIRED_ROLES).sort(),
        [
          'billing_admin',
          'operations_manager',
          'platform_operator',
          'platform_owner',
          'super_admin',
          'technical_operator',
        ]
      );

      // Exact backend permission counts per role and zero deprecated grants
      const expectedCounts: Record<string, number> = {
        platform_owner: 68,
        super_admin: 68,
        operations_manager: 38,
        platform_operator: 26,
        technical_operator: 18,
        support_lead: 13,
        billing_admin: 11,
        compliance_auditor: 18,
        readonly_auditor: 21,
      };
      for (const role of CANONICAL_PLATFORM_ROLES) {
        assert.equal(
          role.permissionKeys.length,
          expectedCounts[role.key],
          `Mismatch count for role ${role.key}`
        );
        assert.equal(
          role.permissionKeys.includes('tenants.provisioning.simulate'),
          false,
          `Deprecated key must never be granted to ${role.key}`
        );
      }

      // Verify all 17 previously missing backend keys are now active
      const previouslyMissing = [
        'iam.invitations.read',
        'iam.invitations.manage',
        'support.tenant_access.request',
        'support.tenant_access.approve',
        'support.tenant_access.use',
        'privacy.platform.view',
        'privacy.platform.manage',
        'privacy.platform.compliance.review',
        'privacy.platform.incidents.manage',
        'billing.refunds.manage',
        'billing.refunds.approve',
        'iam.sessions.revoke',
        'iam.break_glass.request',
        'iam.break_glass.approve',
        'integrations.hub.read',
        'integrations.hub.manage',
        'system.workers.manage',
      ];
      for (const key of previouslyMissing) {
        assert.equal(isKnownPlatformPermission(key), true, `Missing active key: ${key}`);
        assert.equal(classifyPlatformPermissionKey(key), 'active');
      }

      // Role alias normalization (display metadata only — never grants permissions)
      assert.equal(normalizeCanonicalPlatformRoleKey('platform_admin'), 'platform_operator');
      assert.equal(normalizeCanonicalPlatformRoleKey('finance_admin'), 'billing_admin');
      assert.equal(getRoleDefinitionById('platform_admin')?.id, 'platform_operator');
      assert.equal(resolveCanonicalPlatformRoleRank('unknown_role_x'), 50);
    });

    test('preserves live /rbac/me keys, keeps deprecated/unknown keys for diagnostics, and fails closed', () => {
      const ownerPerms = Array.from(ACTIVE_CANONICAL_PERMISSION_KEYS);
      const rawReported = [
        ...ownerPerms,
        'tenants.provisioning.simulate', // deprecated
        'future.quantum.override', // unknown future key
      ];

      const partitioned = partitionPlatformPermissions(rawReported);
      assert.equal(partitioned.active.length, 68);
      assert.deepEqual(partitioned.deprecated, ['tenants.provisioning.simulate']);
      assert.deepEqual(partitioned.unknown, ['future.quantum.override']);
      assert.deepEqual(partitioned.invalid, []);

      const session = buildPlatformSessionFromBackend({
        sessionId: 'sess-1',
        user: {
          id: UUID_ACTOR,
          email: 'owner@example.org',
          username: null,
          displayName: 'Test Owner',
          firstName: 'Test',
          lastName: 'Owner',
          department: null,
          primaryRoleKey: 'platform_owner',
          status: 'ACTIVE',
          mfaEnabled: true,
          emailVerifiedAt: '2026-01-01T00:00:00.000Z',
          lastLoginAt: '2026-12-30T10:00:00.000Z',
          profile: null,
        },
        roles: ['platform_owner'],
        mfaEnrollmentRequired: false,
        mustChangePassword: false,
        authz: {
          pool: 'PLATFORM',
          platformUserId: UUID_ACTOR,
          authzVersion: 1,
          roles: [
            {
              roleId: UUID_ROLE,
              roleKey: 'platform_owner',
              roleName: 'Platform Owner',
              isSystem: true,
              isSystemCritical: true,
            },
          ],
          effectivePermissions: rawReported,
          computedAt: '2026-12-30T16:00:00.000Z',
        },
      });

      // Unknown & deprecated keys are preserved on session, NOT silently discarded
      assert.equal(session.permissionIds.length, 70);
      assert.deepEqual(session.unknownPermissionIds, ['future.quantum.override']);
      assert.deepEqual(session.deprecatedPermissionIds, ['tenants.provisioning.simulate']);
      assert.equal(session.effectivePermissions.isSuperAdmin, true);
      assert.equal(session.effectivePermissions.totalPermissionCount, 68);
      assert.deepEqual(session.effectivePermissions.invalidPermissionReferences, [
        'future.quantum.override',
      ]);

      // Active checks keep all 68 backend keys, including formerly stripped ones
      assert.equal(hasPlatformPermission(session.permissionIds, 'iam.break_glass.approve'), true);
      assert.equal(hasPlatformPermission(session.permissionIds, 'iam.sessions.revoke'), true);
      assert.equal(hasPlatformPermission(session.permissionIds, 'privacy.platform.view'), true);
      assert.equal(hasPlatformPermission(session.permissionIds, 'integrations.hub.manage'), true);

      // Fail closed on deprecated, unknown, wildcard, whitespace-padded, and control-char keys
      assert.equal(isCatalogPlatformPermission('tenants.provisioning.simulate'), true);
      assert.equal(isKnownPlatformPermission('tenants.provisioning.simulate'), false);
      assert.equal(hasPlatformPermission(session.permissionIds, 'tenants.provisioning.simulate'), false);
      assert.equal(hasPlatformPermission(session.permissionIds, 'future.quantum.override'), false);
      assert.equal(hasPlatformPermission(['*'], 'iam.users.read'), false);
      assert.equal(hasPlatformPermission(['iam.*'], 'iam.users.read'), false);
      assert.equal(hasPlatformPermission([' iam.users.read '], 'iam.users.read'), false);
      assert.equal(classifyPlatformPermissionKey('iam.users.read\n'), 'invalid');

      // Active resolution filters out deprecated/unknown/invalid
      const resolved = resolveEffectivePlatformPermissions({
        user: { id: UUID_ACTOR, status: 'ACTIVE', role: 'platform_owner' },
        permissions: rawReported,
      });
      assert.equal(resolved.length, 68);
      assert.equal(resolved.includes('tenants.provisioning.simulate'), false);
      assert.equal(resolved.includes('future.quantum.override'), false);

      // Unknown role gets safe display meta and zero fallback privileges
      const unknownMeta = getRoleDisplayMeta('mystery_backend_role');
      assert.equal(unknownMeta.isKnown, false);
      assert.equal(unknownMeta.rank, null);
      assert.equal(
        resolveEffectivePlatformPermissions({
          user: { id: UUID_ACTOR, status: 'ACTIVE', role: 'mystery_backend_role' },
          permissions: [],
        }).length,
        0
      );

      // Evaluator recognizes platform_owner as super-admin & excludes deprecated perms
      const ownerUser: PlatformUser = {
        id: UUID_ACTOR,
        name: 'Owner',
        email: 'owner@example.org',
        role: 'platform_owner',
        assignedRoles: ['platform_owner'],
        status: 'active',
        createdAt: '2026-01-01T00:00:00Z',
        twoFactorEnabled: true,
      };
      const evalSummary = evaluateEffectivePermissions(
        ownerUser,
        INITIAL_PLATFORM_ROLES,
        INITIAL_PLATFORM_PERMISSIONS
      );
      assert.equal(evalSummary.isSuperAdmin, true);
      assert.equal(evalSummary.totalPermissionCount, 68);
    });

    test('allows technical_operator with iam.break_glass.request to reach /platform-users', () => {
      const techRole = CANONICAL_PLATFORM_ROLES.find((r) => r.key === 'technical_operator')!;
      assert.equal(
        evaluatePlatformRouteAccess(
          {
            user: { id: UUID_ACTOR, status: 'ACTIVE', role: 'technical_operator' },
            permissions: [...techRole.permissionKeys],
          },
          '/platform-users'
        ).allowed,
        true
      );
      const supportRole = CANONICAL_PLATFORM_ROLES.find((r) => r.key === 'support_lead')!;
      assert.equal(
        evaluatePlatformRouteAccess(
          {
            user: { id: UUID_ACTOR, status: 'ACTIVE', role: 'support_lead' },
            permissions: [...supportRole.permissionKeys],
          },
          '/platform-users'
        ).allowed,
        false
      );
    });
  });

  describe('2. Platform Users, Detail Redaction, Invitations & Safe Mutation Errors', () => {
    test('loads operators directory, strips secrets from detail, and sends CSRF on create', async () => {
      installFetchMock((url, method) => {
        if (method === 'GET' && url.includes('/users?')) {
          return jsonRes(
            envelope({
              items: [
                {
                  id: UUID_TARGET,
                  email: 'op@example.org',
                  displayName: 'Ada Op',
                  primaryRoleKey: 'platform_operator',
                  status: 'ACTIVE',
                  mfaEnabled: true,
                  lastLoginAt: null,
                  createdAt: '2026-12-30T10:00:00.000Z',
                },
              ],
            })
          );
        }
        if (method === 'GET' && url.endsWith(`/users/${UUID_TARGET}`)) {
          return jsonRes(
            envelope({
              user: {
                id: UUID_TARGET,
                email: 'op@example.org',
                displayName: 'Ada Op',
                primaryRoleKey: 'platform_operator',
                status: 'ACTIVE',
                mfaEnabled: true,
                passwordHash: 'SHOULD_BE_STRIPPED',
                createdAt: '2026-12-30T10:00:00.000Z',
              },
              profile: { jobTitle: 'SRE', secretNote: 'STRIPPED' },
              mfa: { isEnabled: true, lastVerifiedAt: null, mfaSecret: 'STRIPPED', recoveryCodes: ['X'] },
              roleAssignments: [],
              permissionOverrides: [],
              activeSessions: [
                {
                  id: 's1',
                  status: 'ACTIVE',
                  mfaVerified: true,
                  expiresAt: '2026-12-31T10:00:00.000Z',
                  refreshToken: 'STRIPPED_TOKEN',
                },
              ],
              latestInvitation: null,
            })
          );
        }
        if (method === 'POST' && url.endsWith('/users')) {
          return jsonRes(
            envelope({
              user: {
                id: UUID_TARGET,
                email: 'newop@example.org',
                displayName: 'New Op',
                primaryRoleKey: 'readonly_auditor',
                status: 'PENDING_INVITE',
                mfaEnabled: false,
                createdAt: '2026-12-30T16:00:00.000Z',
              },
              profile: null,
              mfa: { isEnabled: false, lastVerifiedAt: null },
              roleAssignments: [],
              permissionOverrides: [],
              activeSessions: [],
              latestInvitation: {
                id: UUID_INV,
                roleKey: 'readonly_auditor',
                roleNameSnapshot: 'Platform Read-Only Auditor',
                status: 'PENDING',
                expiresAt: '2027-01-02T16:00:00.000Z',
                resendCount: 0,
                tokenHash: 'STRIPPED_HASH',
              },
            }),
            201
          );
        }
        return jsonRes({}, 404);
      });

      const list = await platformIamApi.listOperators({ page: 1, limit: 25, search: 'ada', status: 'ACTIVE' });
      assert.equal(list.data.items.length, 1);
      assert.equal(capturedRequests[0].headers.get('X-CSRF-Token'), null);

      const detail = await platformIamApi.getOperatorDetail(UUID_TARGET);
      assert.equal('mfaSecret' in (detail.data.mfa as Record<string, unknown>), false);
      assert.equal('recoveryCodes' in (detail.data.mfa as Record<string, unknown>), false);
      assert.equal('refreshToken' in (detail.data.activeSessions[0] as Record<string, unknown>), false);

      const created = await platformIamApi.createOperator({
        email: 'newop@example.org',
        firstName: 'New',
        lastName: 'Op',
        roleKey: 'readonly_auditor',
        requireMfa: false,
        sendInviteEmail: true,
        expiresInHours: 72,
      });
      assert.equal(created.data.user.status, 'PENDING_INVITE');
      assert.equal('tokenHash' in (created.data.latestInvitation as Record<string, unknown>), false);
      const createReq = capturedRequests[2];
      assert.equal(createReq.method, 'POST');
      assert.equal(Boolean(createReq.headers.get('X-CSRF-Token')), true);
      assert.equal(createReq.body?.includes('temporaryPassword'), false);
    });

    test('handles CSRF 403 precedence, conflict 409, and network timeout with zero blind replay', async () => {
      installFetchMock(() =>
        jsonRes(
          {
            success: false,
            code: 'FORBIDDEN',
            message: 'CSRF token expired',
            details: { reasonCode: 'CSRF_TOKEN_EXPIRED' },
          },
          403
        )
      );
      await assert.rejects(
        () => platformIamApi.suspendOperator(UUID_TARGET, 'Security hold'),
        (err: unknown) => {
          const sanitized = sanitizeIamMutationError(err);
          assert.equal(sanitized.isCsrfError, true);
          assert.equal(sanitized.isPermissionDenied, false);
          return true;
        }
      );
      assert.equal(capturedRequests.length, 1);

      capturedRequests = [];
      installFetchMock(() => {
        throw new TypeError('Network failure');
      });
      await assert.rejects(
        () => platformIamApi.resendInvitation(UUID_INV, 48),
        (err: unknown) => {
          const sanitized = sanitizeIamMutationError(err);
          assert.equal(sanitized.isUncertainOutcome, true);
          return true;
        }
      );
      // Zero retries on unsafe mutation
      assert.equal(capturedRequests.length, 1);

      assert.equal(isInvitationActionable('PENDING'), true);
      assert.equal(isInvitationActionable('EXPIRED'), true);
      assert.equal(isInvitationActionable('ACCEPTED'), false);
      assert.equal(isInvitationActionable('REVOKED'), false);

      // Scrubbing internal leak patterns
      const leaked = sanitizeIamMutationError(
        new PlatformApiError(
          'postgres://user:secret@host/db SELECT * FROM platform_users',
          500,
          'INTERNAL_ERROR'
        ),
        'Safe fallback'
      );
      assert.ok(leaked.message.startsWith('Safe fallback'));
    });
  });

  describe('3. Delegation, Self-Protection, Last-Owner, Lifecycle & Break-Glass Rules', () => {
    test('enforces role delegation, self-protection, rank hierarchy, and last-owner safeguards', () => {
      const opsMgrRank = computeActorHighestRank([{ id: 'operations_manager' }]);
      assert.equal(opsMgrRank, 60);
      const opsMgrPerms = new Set(
        CANONICAL_PLATFORM_ROLES.find((r) => r.key === 'operations_manager')!.permissionKeys
      );

      // Cannot delegate higher rank role
      const superRole = CANONICAL_PLATFORM_ROLES.find((r) => r.key === 'super_admin')!;
      assert.equal(
        canActorDelegateRole({
          actorHighestRank: opsMgrRank,
          actorPermissions: opsMgrPerms,
          targetRole: {
            key: superRole.key,
            isSystemCritical: superRole.isSystemCritical,
            effectivePermissions: [...superRole.permissionKeys],
          },
        }).allowed,
        false
      );

      // Cannot delegate permission actor does not hold or deprecated/unknown key
      assert.equal(
        canActorDelegateRole({
          actorHighestRank: 100,
          actorPermissions: new Set(['iam.users.read']),
          targetRole: {
            key: 'custom_role',
            isSystemCritical: false,
            effectivePermissions: ['iam.users.read', 'tenants.provisioning.simulate'],
          },
        }).allowed,
        false
      );

      // Self lifecycle & self role assignment blocked; self session revoke permitted
      assert.equal(
        canActorModifyTargetAccount({
          actorUserId: UUID_ACTOR,
          targetUserId: UUID_ACTOR,
          actorHighestRank: 100,
          targetHighestRank: 100,
          action: 'lifecycle',
        }).allowed,
        false
      );
      assert.equal(
        canActorModifyTargetAccount({
          actorUserId: UUID_ACTOR,
          targetUserId: UUID_ACTOR,
          actorHighestRank: 100,
          targetHighestRank: 100,
          action: 'assign_role',
        }).allowed,
        false
      );
      assert.equal(
        canActorModifyTargetAccount({
          actorUserId: UUID_ACTOR,
          targetUserId: UUID_ACTOR,
          actorHighestRank: 90,
          targetHighestRank: 90,
          action: 'revoke_sessions',
        }).allowed,
        true
      );

      // Rank 90 cannot revoke peer rank 90; rank 100 can
      assert.equal(
        canActorModifyTargetAccount({
          actorUserId: UUID_ACTOR,
          targetUserId: UUID_TARGET,
          actorHighestRank: 90,
          targetHighestRank: 90,
          action: 'revoke_sessions',
        }).allowed,
        false
      );
      assert.equal(
        canActorModifyTargetAccount({
          actorUserId: UUID_ACTOR,
          targetUserId: UUID_TARGET,
          actorHighestRank: 100,
          targetHighestRank: 100,
          action: 'revoke_sessions',
        }).allowed,
        true
      );

      // Last owner protection
      assert.equal(isLastProtectedOwnerAssignment({ roleKey: 'platform_owner', assignedUserCount: 1 }), true);
      assert.equal(isLastProtectedOwnerAssignment({ roleKey: 'platform_owner', assignedUserCount: 2 }), false);
      const soleOwner: PlatformUser = {
        id: UUID_ACTOR,
        name: 'Sole Owner',
        email: 'owner@example.org',
        role: 'platform_owner',
        assignedRoles: ['platform_owner'],
        status: 'active',
        createdAt: '2026-01-01T00:00:00Z',
        twoFactorEnabled: true,
      };
      assert.equal(
        validateRoleAssignment(soleOwner, 'platform_owner', [soleOwner], INITIAL_PLATFORM_ROLES, 'remove').valid,
        false
      );

      // Contextual lifecycle transitions
      assert.deepEqual(getAllowedLifecycleActionsForStatus('ACTIVE'), ['SUSPEND', 'DISABLE']);
      assert.deepEqual(getAllowedLifecycleActionsForStatus('LOCKED'), ['UNLOCK', 'SUSPEND', 'DISABLE']);
      assert.deepEqual(getAllowedLifecycleActionsForStatus('PENDING_INVITE'), ['ACTIVATE', 'DISABLE']);
      assert.deepEqual(getAllowedLifecycleActionsForStatus('DEACTIVATED'), ['REACTIVATE']);
    });

    test('dispatches deferred SA-01 /auth/accounts/platform/*, RBAC assignments, overrides, and break-glass with CSRF', async () => {
      installFetchMock((url, method) => {
        if (url.includes('/auth/accounts/platform/') && method === 'POST') {
          return jsonRes(
            envelope({
              userId: UUID_TARGET,
              pool: 'platform',
              previousStatus: 'LOCKED',
              newStatus: 'ACTIVE',
              revokedSessionCount: 0,
              actorRank: 100,
              targetRank: 40,
            })
          );
        }
        if (url.endsWith('/rbac/assignments') && method === 'POST') {
          return jsonRes(envelope({ assignmentId: UUID_ASSIGN }), 201);
        }
        if (url.endsWith(`/rbac/assignments/${UUID_ASSIGN}/revoke`) && method === 'POST') {
          return jsonRes(envelope({ revoked: true, assignmentId: UUID_ASSIGN }));
        }
        if (url.endsWith('/rbac/overrides') && method === 'POST') {
          return jsonRes(envelope({ overrideId: UUID_OVERRIDE }), 201);
        }
        if (url.endsWith('/iam/break-glass') && method === 'POST') {
          return jsonRes(
            envelope({
              id: UUID_BG,
              operatorUserId: UUID_ACTOR,
              scope: 'incident:recovery',
              justification: 'Emergency database incident recovery investigation',
              requestedDurationMinutes: 30,
              status: 'REQUESTED',
              createdAt: '2026-12-30T16:00:00.000Z',
            }),
            201
          );
        }
        if (url.endsWith(`/iam/break-glass/${UUID_BG}/decide`) && method === 'POST') {
          return jsonRes(
            envelope({
              id: UUID_BG,
              operatorUserId: UUID_ACTOR,
              scope: 'incident:recovery',
              justification: 'Emergency database incident recovery investigation',
              requestedDurationMinutes: 30,
              status: 'ACTIVE',
              approvedBy: UUID_TARGET,
              activatedAt: '2026-12-30T16:01:00.000Z',
              expiresAt: '2026-12-30T16:31:00.000Z',
              createdAt: '2026-12-30T16:00:00.000Z',
            })
          );
        }
        return jsonRes({}, 404);
      });

      const unlock = await platformAuthApi.transitionPlatformAccountLifecycle(UUID_TARGET, 'UNLOCK', {
        reason: 'Verified identity after lockout',
      });
      assert.equal(unlock.newStatus, 'ACTIVE');

      const assigned = await platformIamApi.assignRole({
        platformUserId: UUID_TARGET,
        roleId: UUID_ROLE,
        isTemporary: false,
      });
      assert.equal(assigned.data.assignmentId, UUID_ASSIGN);

      await platformIamApi.revokeRoleAssignment(UUID_ASSIGN, 'Role rotated');
      const ov = await platformIamApi.createPermissionOverride({
        platformUserId: UUID_TARGET,
        permissionKey: 'iam.sessions.revoke',
        effect: 'DENY',
        reason: 'Audit hold',
      });
      assert.equal(ov.data.overrideId, UUID_OVERRIDE);

      const bgReq = await platformIamApi.requestBreakGlass({
        scope: 'incident:recovery',
        justification: 'Emergency database incident recovery investigation',
        requestedDurationMinutes: 30,
      });
      assert.equal(bgReq.data.status, 'REQUESTED');

      // Separation of duties on break-glass
      const selfEval = evaluateBreakGlassActions({
        session: bgReq.data,
        actorUserId: UUID_ACTOR,
        canApprove: true,
      });
      assert.equal(selfEval.canApprove, false);
      assert.equal(selfEval.canReject, false);
      assert.equal(selfEval.sodBlocked, true);
      assert.equal(selfEval.canRevoke, true);

      const peerEval = evaluateBreakGlassActions({
        session: bgReq.data,
        actorUserId: UUID_TARGET,
        canApprove: true,
      });
      assert.equal(peerEval.canApprove, true);
      assert.equal(peerEval.canReject, true);
      assert.equal(peerEval.sodBlocked, false);

      const bgActive = await platformIamApi.decideBreakGlass(UUID_BG, {
        decision: 'APPROVE',
        reason: 'Verified ticket INC-101',
      });
      assert.equal(bgActive.data.status, 'ACTIVE');

      // Expired/terminal break-glass allows no decisions
      const expiredEval = evaluateBreakGlassActions({
        session: {
          ...bgActive.data,
          expiresAt: '2020-01-01T00:00:00.000Z',
        },
        actorUserId: UUID_TARGET,
        canApprove: true,
      });
      assert.equal(expiredEval.canApprove, false);
      assert.equal(expiredEval.canRevoke, false);

      // Every mutating request carried X-CSRF-Token
      assert.equal(capturedRequests.length, 6);
      for (const req of capturedRequests) {
        assert.equal(Boolean(req.headers.get('X-CSRF-Token')), true, `Missing CSRF on ${req.url}`);
      }
    });
  });

  describe('4. Static Fixture Isolation & Legacy Endpoint Safety Audit', () => {
    test('live IAM files never reference fixtures, PlatformStore, browser storage, or deprecated/410 routes', () => {
      const files = [
        'components/iam/PlatformUsersLiveView.tsx',
        'components/iam/OperatorDetailLiveModal.tsx',
        'components/iam/OperatorModals.tsx',
        'components/iam/RbacLiveModals.tsx',
        'components/iam/BreakGlassLiveModals.tsx',
        'lib/api/platformIamApi.ts',
      ];
      const forbidden = [
        'usePlatformStore',
        'ENHANCED_PLATFORM_USERS',
        'INITIAL_PLATFORM_ROLES',
        'INITIAL_PLATFORM_PERMISSIONS',
        'custom_operations_intern',
        'localStorage',
        'sessionStorage',
        '/rbac/tenants/',
        'tenants.provisioning.simulate',
      ];
      for (const rel of files) {
        const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
        for (const token of forbidden) {
          // Allow explicit deprecation-guard reference in RbacLiveModals or OperatorDetailLiveModal only via helper import
          if (
            token === 'tenants.provisioning.simulate' &&
            rel === 'lib/api/platformIamApi.ts'
          ) {
            assert.equal(content.includes(token), false);
          }
          assert.equal(
            content.includes(token),
            false,
            `${rel} must not contain "${token}"`
          );
        }
      }
    });
  });
});
