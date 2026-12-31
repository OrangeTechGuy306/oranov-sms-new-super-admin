/**
 * Platform (Super Admin) RBAC Engine, Route Policy Registry & Action Utilities.
 *
 * Strictly bound to the canonical backend platform IAM catalog (`lib/iam/canonicalCatalog.ts`).
 * Completely isolated from Tenant Dashboard roles and permissions.
 *
 * SECURITY BOUNDARY NOTICE:
 * Controls client console UI visibility and simulated store mutations only.
 * Server middleware / backend APIs remain the sole authoritative authorization boundary.
 */

import type { PlatformRoleKey } from '@/lib/types/platform-users';
import {
  ACTIVE_CANONICAL_PERMISSION_KEYS,
  CANONICAL_PERMISSION_BY_KEY,
  CANONICAL_PLATFORM_ROLES,
  CANONICAL_ROLE_BY_KEY,
  hasInvalidPermissionControlChars,
  isDeprecatedPlatformPermission,
  isWildcardPermissionPattern,
  normalizeCanonicalPlatformRoleKey,
  partitionPlatformPermissions,
  toUiPlatformRole,
} from './canonicalCatalog';

export interface PlatformAccessContext {
  user?: {
    id?: string;
    name?: string;
    role?: PlatformRoleKey | string;
    roleIds?: PlatformRoleKey[] | string[];
    status?: string;
  } | null;
  primaryRole?: PlatformRoleKey | string | null;
  permissions?: readonly string[] | null;
}

export type PlatformRouteDenialReason =
  | 'UNAUTHENTICATED'
  | 'INSUFFICIENT_PERMISSION'
  | 'ROLE_NOT_PERMITTED'
  | 'UNKNOWN_ROUTE';

export interface PlatformRouteAccessDecision {
  allowed: boolean;
  reason?: PlatformRouteDenialReason;
  message?: string;
  requiredPermission?: string;
}

export interface PlatformRoutePolicy {
  pattern: string;
  label: string;
  requiredPermissions?: string[];
  anyPermissions?: string[];
  allowedRoles?: PlatformRoleKey[];
  deniedRoles?: PlatformRoleKey[];
}

/**
 * Returns true only for active, assignable canonical backend platform permission keys.
 * Deprecated permissions (e.g. `tenants.provisioning.simulate`), wildcards, and unknown keys return false.
 */
export function isKnownPlatformPermission(permissionId: string | undefined | null): boolean {
  if (!permissionId || typeof permissionId !== 'string') return false;
  const trimmed = permissionId.trim();
  if (!trimmed || trimmed !== permissionId || hasInvalidPermissionControlChars(trimmed)) {
    return false;
  }
  return ACTIVE_CANONICAL_PERMISSION_KEYS.has(trimmed);
}

/**
 * Returns true for any canonical catalog key including deprecated keys (for display/audit only).
 */
export function isCatalogPlatformPermission(permissionId: string | undefined | null): boolean {
  if (!permissionId || typeof permissionId !== 'string') return false;
  const trimmed = permissionId.trim();
  if (!trimmed || trimmed !== permissionId || hasInvalidPermissionControlChars(trimmed)) {
    return false;
  }
  return CANONICAL_PERMISSION_BY_KEY.has(trimmed);
}

/**
 * Resolves effective active permissions for authorization decisions (FAIL-CLOSED).
 * - Preserves all 68 valid canonical backend permission keys (no stale 52-key stripping).
 * - Never grants active access for deprecated, unknown, wildcard, or malformed keys.
 * - Unknown/deprecated keys from `/rbac/me` remain preserved separately via
 *   `partitionPlatformPermissions()` and session diagnostics.
 */
export function resolveEffectivePlatformPermissions(
  context: PlatformAccessContext | undefined | null
): string[] {
  if (!context?.user) return [];
  if (context.user.status && context.user.status !== 'ACTIVE' && context.user.status !== 'active') {
    return [];
  }
  if (Array.isArray(context.permissions)) {
    return partitionPlatformPermissions(context.permissions).active;
  }
  return [];
}

/**
 * Checks whether platform permissions include `requiredPermission` (FAIL-CLOSED).
 * Never matches wildcards, deprecated keys, or unknown permission keys.
 */
export function hasPlatformPermission(
  permissions: readonly string[] | undefined | null,
  requiredPermission: string | undefined | null
): boolean {
  if (!requiredPermission || typeof requiredPermission !== 'string') return false;
  if (!permissions || !Array.isArray(permissions) || permissions.length === 0) {
    return false;
  }
  const clean = requiredPermission.trim();
  if (
    !clean ||
    clean !== requiredPermission ||
    hasInvalidPermissionControlChars(clean) ||
    isWildcardPermissionPattern(clean) ||
    isDeprecatedPlatformPermission(clean)
  ) {
    return false;
  }
  if (!ACTIVE_CANONICAL_PERMISSION_KEYS.has(clean)) {
    return false;
  }
  return permissions.includes(clean);
}

export function hasAnyPlatformPermission(
  permissions: readonly string[] | undefined | null,
  candidates: readonly string[] | undefined | null
): boolean {
  if (!candidates || candidates.length === 0) return false;
  if (!permissions || permissions.length === 0) return false;
  return candidates.some((perm) => hasPlatformPermission(permissions, perm));
}

export function hasAllPlatformPermissions(
  permissions: readonly string[] | undefined | null,
  requirements: readonly string[] | undefined | null
): boolean {
  if (!requirements || requirements.length === 0) return false;
  if (!permissions || permissions.length === 0) return false;
  return requirements.every((perm) => hasPlatformPermission(permissions, perm));
}

export function hasPlatformRole(
  context: PlatformAccessContext | undefined | null,
  role: PlatformRoleKey | string | undefined | null
): boolean {
  if (!context?.user || !role) return false;
  const normalized = role.toLowerCase();
  if (context.primaryRole?.toLowerCase() === normalized) return true;
  if (context.user.role?.toLowerCase() === normalized) return true;
  if (Array.isArray(context.user.roleIds)) {
    return context.user.roleIds.some((r) => r.toLowerCase() === normalized);
  }
  return false;
}

export function hasAnyPlatformRole(
  context: PlatformAccessContext | undefined | null,
  roles: readonly (PlatformRoleKey | string)[] | undefined | null
): boolean {
  if (!context?.user || !roles || roles.length === 0) return false;
  return roles.some((r) => hasPlatformRole(context, r));
}

/**
 * Authoritative registry of all 38 Super Admin Console route policies (including dynamic/nested routes).
 */
export const PLATFORM_ROUTE_POLICIES: PlatformRoutePolicy[] = [
  {
    pattern: '/',
    label: 'Platform Overview',
    anyPermissions: ['platform.overview.read'],
  },
  {
    pattern: '/analytics',
    label: 'Platform Analytics & BI',
    anyPermissions: [
      'platform.overview.export',
      'oversight.academics.read',
      'billing.subscriptions.read',
    ],
  },
  {
    pattern: '/organizations/new',
    label: 'Onboard New School',
    anyPermissions: ['organizations.create'],
  },
  {
    pattern: '/organizations/[organizationId]/subscription',
    label: 'Organization Subscription & Billing',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/organizations/[organizationId]',
    label: 'Organization Details',
    anyPermissions: ['organizations.read'],
  },
  {
    pattern: '/organizations',
    label: 'School Organizations Directory',
    anyPermissions: ['organizations.read'],
  },
  {
    pattern: '/student-oversight',
    label: 'Student Information & Admissions Oversight',
    anyPermissions: ['oversight.students.read'],
  },
  {
    pattern: '/academic-oversight',
    label: 'Academic & Curriculum Oversight',
    anyPermissions: ['oversight.academics.read'],
  },
  {
    pattern: '/examination-governance',
    label: 'Examinations & CBT Governance',
    anyPermissions: ['governance.examinations.read'],
  },
  {
    pattern: '/subscriptions/plans/new',
    label: 'Create Subscription Plan',
    anyPermissions: ['billing.subscriptions.manage'],
  },
  {
    pattern: '/subscriptions/plans/[planId]',
    label: 'Subscription Plan Detail',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/subscriptions/plans',
    label: 'Plan Catalogue',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/subscriptions/invoices',
    label: 'Invoices & Ledger',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/subscriptions/payments',
    label: 'Payment Monitoring',
    requiredPermissions: ['billing.subscriptions.read', 'billing.payments.manage'],
  },
  {
    pattern: '/subscriptions/webhooks',
    label: 'Billing Webhooks',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/subscriptions/reconciliation',
    label: 'Payment Reconciliation',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/subscriptions/refunds',
    label: 'Refunds Monitoring',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/subscriptions/adjustments',
    label: 'Billing Adjustments',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/subscriptions/credit-notes',
    label: 'Credit Notes Ledger',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/subscriptions/dunning',
    label: 'Dunning Monitoring',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/subscriptions/exceptions',
    label: 'Billing Exceptions',
    anyPermissions: ['operations.exceptions.read'],
  },
  {
    pattern: '/subscriptions/renewals',
    label: 'Renewals & Trials',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/subscriptions/analytics',
    label: 'Monetization Analytics',
    anyPermissions: ['billing.subscriptions.manage', 'platform.overview.export'],
  },
  {
    pattern: '/subscriptions/discounts',
    label: 'Discount Policies',
    anyPermissions: ['billing.discounts.manage'],
  },
  {
    pattern: '/subscriptions/[subscriptionId]',
    label: 'Subscription Detail',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/subscriptions',
    label: 'Subscriptions Hub',
    anyPermissions: ['billing.subscriptions.read'],
  },
  {
    pattern: '/platform-users',
    label: 'Platform Users, Roles & Permissions',
    anyPermissions: [
      'iam.users.read',
      'iam.roles.read',
      'iam.permissions.view',
      'iam.invitations.read',
      'iam.break_glass.request',
      'iam.break_glass.approve',
    ],
  },
  {
    pattern: '/audit-logs',
    label: 'Audit Logs & Compliance',
    anyPermissions: ['audit.logs.read'],
  },
  {
    pattern: '/data-governance',
    label: 'Data Governance & Privacy Workflows',
    anyPermissions: ['privacy.platform.view'],
  },
  {
    pattern: '/system-health',
    label: 'System Health & Operations',
    anyPermissions: ['system.operations.read'],
  },
  {
    pattern: '/communications',
    label: 'Communications & Delivery Governance',
    anyPermissions: [
      'communications.notices.read',
      'communications.notices.manage',
    ],
  },
  {
    pattern: '/support',
    label: 'Support & Tenant Success Desk',
    anyPermissions: [
      'support.tickets.read',
      'support.tickets.manage',
    ],
  },
  {
    pattern: '/approvals',
    label: 'Administrative Tasks & Approval Workflows',
    anyPermissions: ['operations.approvals.read', 'operations.approvals.manage', 'operations.tasks.manage'],
  },
  {
    pattern: '/exceptions',
    label: 'Operational Exceptions & Escalation Center',
    anyPermissions: ['operations.exceptions.read', 'operations.exceptions.manage'],
  },
  {
    pattern: '/integrations',
    label: 'APIs, Webhooks & Integrations',
    anyPermissions: ['integrations.hub.read'],
  },
  {
    pattern: '/features',
    label: 'Feature Availability & Entitlements',
    anyPermissions: ['modules.registry.read', 'modules.registry.manage', 'system.features.toggle'],
  },
  {
    pattern: '/settings',
    label: 'Platform Settings & Configuration',
    anyPermissions: ['platform.settings.read', 'platform.settings.update'],
  },
  {
    pattern: '/security/sessions',
    label: 'Active Sessions & Security',
  },
];

export function normalizePlatformPathname(rawPathname: string): string {
  const withoutQuery = rawPathname.split('?')[0]?.split('#')[0] || '/';
  if (withoutQuery.length > 1 && withoutQuery.endsWith('/')) {
    return withoutQuery.slice(0, -1);
  }
  return withoutQuery || '/';
}

function scorePolicySpecificity(pattern: string): number {
  const segments = pattern.split('/').filter(Boolean);
  let score = segments.length * 100;
  for (const seg of segments) {
    if (seg === '**') score -= 50;
    else if (seg.startsWith('[') && seg.endsWith(']')) score += 5;
    else score += 20;
  }
  return score;
}

const SORTED_PLATFORM_ROUTE_POLICIES = [...PLATFORM_ROUTE_POLICIES].sort(
  (a, b) => scorePolicySpecificity(b.pattern) - scorePolicySpecificity(a.pattern)
);

export function matchPlatformRoutePattern(pattern: string, rawPathname: string): boolean {
  const pathname = normalizePlatformPathname(rawPathname);
  const normalizedPattern = normalizePlatformPathname(pattern);
  if (normalizedPattern === pathname) return true;

  const patSegs = normalizedPattern.split('/').filter(Boolean);
  const pathSegs = pathname.split('/').filter(Boolean);

  for (let i = 0; i < patSegs.length; i++) {
    const pSeg = patSegs[i];
    if (pSeg === '**') return i <= pathSegs.length;
    if (i >= pathSegs.length) return false;
    const uSeg = pathSegs[i];
    if (pSeg.startsWith('[') && pSeg.endsWith(']')) {
      if (!uSeg) return false;
      continue;
    }
    if (pSeg !== uSeg) return false;
  }

  return patSegs.length === pathSegs.length;
}

export function resolvePlatformRoutePolicy(rawPathname: string): PlatformRoutePolicy | null {
  const pathname = normalizePlatformPathname(rawPathname);
  for (const policy of SORTED_PLATFORM_ROUTE_POLICIES) {
    if (matchPlatformRoutePattern(policy.pattern, pathname)) {
      return policy;
    }
  }
  return null;
}

export function evaluatePlatformRouteAccess(
  context: PlatformAccessContext | undefined | null,
  rawPathname: string
): PlatformRouteAccessDecision {
  const pathname = normalizePlatformPathname(rawPathname);
  const effectivePermissions = resolveEffectivePlatformPermissions(context);

  if (!context?.user) {
    return {
      allowed: false,
      reason: 'UNAUTHENTICATED',
      message: 'Super Admin authentication is required to access this control plane.',
    };
  }

  if (
    context.user.status &&
    context.user.status !== 'ACTIVE' &&
    context.user.status !== 'active'
  ) {
    return {
      allowed: false,
      reason: 'ROLE_NOT_PERMITTED',
      message: 'Inactive or suspended platform accounts cannot access the control plane.',
    };
  }

  const policy = resolvePlatformRoutePolicy(pathname);
  if (!policy) {
    return {
      allowed: false,
      reason: 'UNKNOWN_ROUTE',
      message: `Control plane route '${pathname}' has no registered authorization policy.`,
    };
  }

  if (policy.deniedRoles && hasAnyPlatformRole(context, policy.deniedRoles)) {
    return {
      allowed: false,
      reason: 'ROLE_NOT_PERMITTED',
      message: `Your platform role cannot access ${policy.label}.`,
      requiredPermission: policy.anyPermissions?.[0] || policy.requiredPermissions?.[0],
    };
  }

  if (policy.allowedRoles && policy.allowedRoles.length > 0 && !hasAnyPlatformRole(context, policy.allowedRoles)) {
    return {
      allowed: false,
      reason: 'ROLE_NOT_PERMITTED',
      message: `${policy.label} is restricted to specific platform roles.`,
      requiredPermission: policy.allowedRoles.join(', '),
    };
  }

  if (policy.requiredPermissions && policy.requiredPermissions.length > 0) {
    if (!hasAllPlatformPermissions(effectivePermissions, policy.requiredPermissions)) {
      return {
        allowed: false,
        reason: 'INSUFFICIENT_PERMISSION',
        message: `You lack the required permission(s) for ${policy.label}.`,
        requiredPermission: policy.requiredPermissions.join(', '),
      };
    }
  }

  if (policy.anyPermissions && policy.anyPermissions.length > 0) {
    if (!hasAnyPlatformPermission(effectivePermissions, policy.anyPermissions)) {
      return {
        allowed: false,
        reason: 'INSUFFICIENT_PERMISSION',
        message: `Your assigned platform role does not permit access to ${policy.label}.`,
        requiredPermission: policy.anyPermissions[0],
      };
    }
  }

  return { allowed: true };
}

export function canPerformPlatformAction(
  context: PlatformAccessContext | undefined | null,
  requiredPermission: string,
  options?: { anyPermissions?: string[] }
): boolean {
  const perms = resolveEffectivePlatformPermissions(context);
  if (perms.length === 0) return false;
  if (options?.anyPermissions && options.anyPermissions.length > 0) {
    return hasAnyPlatformPermission(perms, options.anyPermissions);
  }
  return hasPlatformPermission(perms, requiredPermission);
}

export function getAccessiblePlatformNavigation<
  TItem extends { href: string },
  TGroup extends { title: string; items: TItem[] }
>(
  context: PlatformAccessContext | undefined | null,
  groups: readonly TGroup[]
): Array<TGroup & { items: TItem[] }> {
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => evaluatePlatformRouteAccess(context, item.href).allowed
      ),
    }))
    .filter((group) => group.items.length > 0);
}

export function getSafePlatformHomeRoute(
  context: PlatformAccessContext | undefined | null
): string {
  const candidates = ['/', '/organizations', '/system-health', '/platform-users'];
  for (const href of candidates) {
    if (evaluatePlatformRouteAccess(context, href).allowed) {
      return href;
    }
  }
  return '/access-denied';
}

export function getRoleDefinitionById(roleId: string) {
  const normalized = normalizeCanonicalPlatformRoleKey(roleId);
  const def = CANONICAL_ROLE_BY_KEY.get(normalized);
  if (def) return toUiPlatformRole(def);
  const direct = CANONICAL_PLATFORM_ROLES.find((r) => r.key === roleId);
  return direct ? toUiPlatformRole(direct) : undefined;
}
