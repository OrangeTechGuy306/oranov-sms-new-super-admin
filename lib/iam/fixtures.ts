/**
 * Phase E-09.12: IAM Domain Fixtures (Reconciled to Canonical Backend Catalog in SA-05)
 *
 * - `INITIAL_PLATFORM_PERMISSIONS` mirrors all 69 canonical backend platform permissions
 *   (68 active assignable + 1 deprecated `tenants.provisioning.simulate`).
 * - `INITIAL_PLATFORM_ROLES` mirrors all 9 canonical backend system roles verbatim
 *   (zero over-grants, zero fake custom roles such as `custom_operations_intern`).
 * - `ENHANCED_PLATFORM_USERS` is strictly for explicit non-production mock/demo mode.
 */

import type { PlatformPermission, PlatformRole } from '@/lib/types/iam';
import type { PlatformUser } from '@/lib/types/platform-users';
import {
  CANONICAL_PLATFORM_PERMISSIONS,
  CANONICAL_PLATFORM_ROLES,
  toUiPlatformPermission,
  toUiPlatformRole,
} from './canonicalCatalog';

export const INITIAL_PLATFORM_PERMISSIONS: PlatformPermission[] =
  CANONICAL_PLATFORM_PERMISSIONS.map(toUiPlatformPermission);

export const INITIAL_PLATFORM_ROLES: PlatformRole[] =
  CANONICAL_PLATFORM_ROLES.map(toUiPlatformRole);

/**
 * Synthetic mock/demo-only platform administrator fixtures.
 * NEVER used in live API mode (`getPlatformDataSourceMode() === 'api'`).
 */
export const ENHANCED_PLATFORM_USERS: PlatformUser[] = [
  {
    id: 'usr_super_01',
    name: 'Alexander Sterling',
    email: 'alexander.s@saas-platform.internal',
    role: 'super_admin',
    assignedRoles: ['super_admin'],
    status: 'active',
    department: 'Platform Architecture & Executive Operations',
    lastLoginAt: '2026-03-17T09:12:00Z',
    createdAt: '2025-01-01T00:00:00Z',
    twoFactorEnabled: true,
    notes: 'Designated Root Platform Administrator (mock/demo fixture only).',
  },
  {
    id: 'usr_ops_02',
    name: 'Sarah Connor',
    email: 'sarah.c@saas-platform.internal',
    role: 'platform_operator',
    assignedRoles: ['platform_operator'],
    status: 'active',
    department: 'SaaS Cloud Infrastructure & Operations',
    lastLoginAt: '2026-03-16T18:40:00Z',
    createdAt: '2025-02-15T00:00:00Z',
    twoFactorEnabled: true,
    notes: 'Platform Administrator responsible for tenant provisioning and invitations (mock/demo fixture).',
  },
  {
    id: 'usr_support_03',
    name: 'Marcus Brody',
    email: 'marcus.b@saas-platform.internal',
    role: 'support_lead',
    assignedRoles: ['support_lead'],
    status: 'active',
    department: 'Customer Success & Tier-2 Technical Support',
    lastLoginAt: '2026-03-17T08:05:00Z',
    createdAt: '2025-04-10T00:00:00Z',
    twoFactorEnabled: true,
    notes: 'Handles support tickets and time-bound support access requests (mock/demo fixture).',
  },
  {
    id: 'usr_billing_04',
    name: 'David Chen',
    email: 'david.c@saas-platform.internal',
    role: 'billing_admin',
    assignedRoles: ['billing_admin'],
    status: 'active',
    department: 'Financial Operations & Monetization',
    lastLoginAt: '2026-03-16T14:30:00Z',
    createdAt: '2025-05-01T00:00:00Z',
    twoFactorEnabled: true,
    notes: 'Administers subscription tiers, invoices, payments, and discounts (mock/demo fixture).',
  },
  {
    id: 'usr_audit_05',
    name: 'Elena Rostova',
    email: 'elena.r@saas-platform.internal',
    role: 'compliance_auditor',
    assignedRoles: ['compliance_auditor'],
    status: 'active',
    department: 'Enterprise Security & Regulatory Compliance',
    lastLoginAt: '2026-03-15T11:22:00Z',
    createdAt: '2025-06-01T00:00:00Z',
    twoFactorEnabled: true,
    notes: 'Conducts compliance reviews and platform security audits (mock/demo fixture).',
  },
  {
    id: 'usr_invite_06',
    name: 'Priya Sharma',
    email: 'priya.s@saas-platform.internal',
    role: 'readonly_auditor',
    assignedRoles: ['readonly_auditor'],
    status: 'pending_invite',
    department: 'Executive Governance Board',
    lastLoginAt: undefined,
    createdAt: '2026-03-12T10:00:00Z',
    twoFactorEnabled: false,
    notes: 'Invitation issued for read-only oversight (mock/demo fixture).',
  },
  {
    id: 'usr_temp_07',
    name: 'Jordan Vance',
    email: 'jordan.v@saas-platform.internal',
    role: 'support_lead',
    assignedRoles: ['support_lead'],
    status: 'suspended',
    department: 'Contractor Operations',
    lastLoginAt: '2026-01-14T15:00:00Z',
    createdAt: '2025-09-01T00:00:00Z',
    twoFactorEnabled: false,
    notes: 'Temporary contractor account suspended upon project completion (mock/demo fixture).',
  },
];
