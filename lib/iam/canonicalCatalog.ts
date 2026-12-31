/**
 * Canonical Backend Platform IAM Catalog (Single Source of Truth)
 *
 * Mirrors the authoritative backend definitions verbatim:
 * - backend/src/modules/rbac/permission-registry.ts (69 PLATFORM permissions: 68 active, 1 deprecated)
 * - backend/src/modules/rbac/role-templates.ts (9 canonical roles, ranks, MFA-required roles, aliases)
 *
 * SECURITY BOUNDARY:
 * - The backend remains the authoritative authorization boundary.
 * - Deprecated permissions are retained for historical display ONLY and are never assignable
 *   or active in authorization checks.
 * - Unknown permissions returned by the backend MUST be preserved for safe display/diagnostics
 *   and MUST fail closed in active authorization checks.
 * - Role names/ranks/aliases MUST NOT grant fallback permissions client-side.
 */

import type {
  PermissionRiskLevel,
  PlatformPermission,
  PlatformPermissionAction,
  PlatformPermissionDomain,
  PlatformRole,
} from '@/lib/types/iam';

export interface CanonicalPlatformPermissionDefinition {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly pool: 'PLATFORM';
  readonly moduleId: string;
  readonly resource: string;
  readonly domain: PlatformPermissionDomain;
  readonly action: PlatformPermissionAction;
  readonly scope: 'PLATFORM';
  readonly sensitivity: PermissionRiskLevel;
  readonly isSystemDefined: boolean;
  readonly isAssignable: boolean;
  readonly isDeprecated: boolean;
}

export interface CanonicalPlatformRoleDefinition {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly rank: number;
  readonly mfaRequired: boolean;
  readonly isSystemCritical: boolean;
  readonly parentRoleKey: string | null;
  readonly permissionKeys: readonly string[];
}

export const CANONICAL_PLATFORM_PERMISSIONS: readonly CanonicalPlatformPermissionDefinition[] = [
  {
    "key": "platform.overview.read",
    "name": "View Platform Overview Telemetry",
    "description": "Inspect SaaS platform aggregate summaries, institutional counts, and health.",
    "pool": "PLATFORM",
    "moduleId": "plat_overview",
    "resource": "platform.overview",
    "domain": "platform.overview",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "platform.overview.export",
    "name": "Export Platform Overview Reports",
    "description": "Generate and export aggregated platform KPI executive summaries.",
    "pool": "PLATFORM",
    "moduleId": "plat_overview",
    "resource": "platform.overview",
    "domain": "platform.overview",
    "action": "export",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "organizations.read",
    "name": "View School Organizations",
    "description": "Inspect school organization roster, campus structures, and contact metadata.",
    "pool": "PLATFORM",
    "moduleId": "plat_organizations",
    "resource": "organizations",
    "domain": "organizations",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "organizations.create",
    "name": "Onboard New School Organization",
    "description": "Initiate institutional onboarding, assign subdomains, and configure quotas.",
    "pool": "PLATFORM",
    "moduleId": "plat_organizations",
    "resource": "organizations",
    "domain": "organizations",
    "action": "create",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "organizations.update",
    "name": "Update Organization Details",
    "description": "Modify institutional metadata, contacts, and localized configuration.",
    "pool": "PLATFORM",
    "moduleId": "plat_organizations",
    "resource": "organizations",
    "domain": "organizations",
    "action": "update",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "organizations.lifecycle.manage",
    "name": "Manage Organization Lifecycle State",
    "description": "Approve, suspend, reactivate, archive, or terminate tenant organizations.",
    "pool": "PLATFORM",
    "moduleId": "plat_organizations",
    "resource": "organizations.lifecycle",
    "domain": "organizations",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "tenants.campuses.manage",
    "name": "Manage Multi-Campus Allocations",
    "description": "Create, update, and retire tenant branch campuses from platform control plane.",
    "pool": "PLATFORM",
    "moduleId": "plat_tenants",
    "resource": "tenants.campuses",
    "domain": "tenants.lifecycle",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "tenants.readiness.evaluate",
    "name": "Evaluate Provisioning Readiness",
    "description": "Inspect tenant configuration readiness and prerequisite blockers.",
    "pool": "PLATFORM",
    "moduleId": "plat_tenants",
    "resource": "tenants.readiness",
    "domain": "tenants.lifecycle",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "tenants.provisioning.simulate",
    "name": "Execute Provisioning Workflow (Deprecated)",
    "description": "Deprecated legacy key replaced by tenants.provisioning.execute. Do not confuse with tenants.provisioning.dry_run.",
    "pool": "PLATFORM",
    "moduleId": "plat_tenants",
    "resource": "tenants.provisioning",
    "domain": "tenants.lifecycle",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": false,
    "isDeprecated": true
  },
  {
    "key": "tenants.provisioning.execute",
    "name": "Execute Tenant Provisioning",
    "description": "Execute real transactional tenant provisioning and recovery workflows.",
    "pool": "PLATFORM",
    "moduleId": "plat_tenants",
    "resource": "tenants.provisioning",
    "domain": "tenants.lifecycle",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "tenants.provisioning.dry_run",
    "name": "Preview Tenant Provisioning (Dry-Run)",
    "description": "Preview tenant provisioning without executing changes.",
    "pool": "PLATFORM",
    "moduleId": "plat_tenants",
    "resource": "tenants.provisioning",
    "domain": "tenants.lifecycle",
    "action": "simulate",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "modules.registry.read",
    "name": "Inspect Master Module Registry",
    "description": "Inspect canonical 398-module registry, features, and dependency topology.",
    "pool": "PLATFORM",
    "moduleId": "plat_modules",
    "resource": "modules.registry",
    "domain": "modules.registry",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "modules.registry.manage",
    "name": "Manage Global Module Entitlements",
    "description": "Manage institutional entitlement overrides and module availability flags.",
    "pool": "PLATFORM",
    "moduleId": "plat_modules",
    "resource": "modules.registry",
    "domain": "modules.registry",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "oversight.students.read",
    "name": "Inspect Student & Admissions Oversight",
    "description": "Review cross-tenant aggregated enrollment telemetry.",
    "pool": "PLATFORM",
    "moduleId": "plat_oversight",
    "resource": "oversight.students",
    "domain": "oversight.students",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "oversight.students.export",
    "name": "Export Student Oversight Data",
    "description": "Export privacy-preserved aggregated student oversight metrics.",
    "pool": "PLATFORM",
    "moduleId": "plat_oversight",
    "resource": "oversight.students",
    "domain": "oversight.students",
    "action": "export",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "oversight.academics.read",
    "name": "Inspect Academic & Teaching Oversight",
    "description": "Monitor cross-institution curriculum and academic completion metrics.",
    "pool": "PLATFORM",
    "moduleId": "plat_oversight",
    "resource": "oversight.academics",
    "domain": "oversight.academics",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "oversight.academics.export",
    "name": "Export Academic Governance Reports",
    "description": "Export aggregated curriculum and academic oversight reports.",
    "pool": "PLATFORM",
    "moduleId": "plat_oversight",
    "resource": "oversight.academics",
    "domain": "oversight.academics",
    "action": "export",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "governance.examinations.read",
    "name": "Inspect Examination & CBT Governance",
    "description": "Monitor assessment policies, exam lifecycles, and CBT readiness telemetry.",
    "pool": "PLATFORM",
    "moduleId": "plat_governance",
    "resource": "governance.examinations",
    "domain": "governance.examinations",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "governance.examinations.export",
    "name": "Export Examination Governance Data",
    "description": "Export cross-school assessment series and CBT health metrics.",
    "pool": "PLATFORM",
    "moduleId": "plat_governance",
    "resource": "governance.examinations",
    "domain": "governance.examinations",
    "action": "export",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "billing.subscriptions.read",
    "name": "View Subscriptions & Pricing Plans",
    "description": "Inspect subscription tiers, billing cadences, trials, and renewals.",
    "pool": "PLATFORM",
    "moduleId": "plat_billing",
    "resource": "billing.subscriptions",
    "domain": "billing.monetization",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "billing.subscriptions.manage",
    "name": "Manage Subscriptions & Plans",
    "description": "Assign plans, manage tiers, transition subscription lifecycles, and quotas.",
    "pool": "PLATFORM",
    "moduleId": "plat_billing",
    "resource": "billing.subscriptions",
    "domain": "billing.monetization",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "billing.invoices.manage",
    "name": "Manage Invoicing & Settlement Ledger",
    "description": "Inspect platform invoices, settlements, and adjustments.",
    "pool": "PLATFORM",
    "moduleId": "plat_billing",
    "resource": "billing.invoices",
    "domain": "billing.monetization",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "billing.payments.manage",
    "name": "Monitor Payments & Gateway Retries",
    "description": "Review gateway logs and payment failure classifications.",
    "pool": "PLATFORM",
    "moduleId": "plat_billing",
    "resource": "billing.payments",
    "domain": "billing.monetization",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "billing.discounts.manage",
    "name": "Manage Promotional Discount Policies",
    "description": "Create and govern promotional vouchers and discount allowances.",
    "pool": "PLATFORM",
    "moduleId": "plat_billing",
    "resource": "billing.discounts",
    "domain": "billing.monetization",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.users.read",
    "name": "View Platform Administrator Directory",
    "description": "Inspect platform administrator accounts, roles, and access status.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.users",
    "domain": "iam.users",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.users.create",
    "name": "Create Platform Administrator",
    "description": "Provision new platform operator, support, finance, or auditor identities.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.users",
    "domain": "iam.users",
    "action": "create",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.users.update",
    "name": "Update Administrator Profiles",
    "description": "Modify platform administrator names, departments, and profile metadata.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.users",
    "domain": "iam.users",
    "action": "update",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.users.suspend",
    "name": "Suspend / Reinstate Platform Accounts",
    "description": "Lock, suspend, or reactivate platform accounts and revoke sessions.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.users",
    "domain": "iam.users",
    "action": "suspend",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.users.roles.assign",
    "name": "Assign Platform Administrative Roles",
    "description": "Grant or revoke platform roles and overrides for platform operators.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.users.roles",
    "domain": "iam.users",
    "action": "assign",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.invitations.read",
    "name": "View Platform Operator Invitations",
    "description": "Inspect pending, accepted, expired, and revoked platform operator invitations.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.invitations",
    "domain": "iam.invitations",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.invitations.manage",
    "name": "Manage Platform Operator Invitations",
    "description": "Issue, resend, and revoke platform operator invitations.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.invitations",
    "domain": "iam.invitations",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.roles.read",
    "name": "Inspect Platform Role Catalogue",
    "description": "Inspect system and custom platform roles, assignments, and capabilities.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.roles",
    "domain": "iam.roles",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.roles.create",
    "name": "Author Custom Platform Roles",
    "description": "Create customized platform administrative roles.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.roles",
    "domain": "iam.roles",
    "action": "create",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.roles.manage",
    "name": "Manage Platform Role Permissions",
    "description": "Update or delete custom platform roles and permission allocations.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.roles",
    "domain": "iam.roles",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.permissions.view",
    "name": "View Platform Permissions Catalogue",
    "description": "Browse and inspect platform permissions across all control plane domains.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.permissions",
    "domain": "iam.roles",
    "action": "view",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "audit.logs.read",
    "name": "View Platform Audit Trail",
    "description": "Inspect immutable platform and security audit trails.",
    "pool": "PLATFORM",
    "moduleId": "plat_audit",
    "resource": "audit.logs",
    "domain": "audit.logs",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "audit.logs.export",
    "name": "Export Compliance Audit Logs",
    "description": "Export structured audit logs for compliance reviews.",
    "pool": "PLATFORM",
    "moduleId": "plat_audit",
    "resource": "audit.logs",
    "domain": "audit.logs",
    "action": "export",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "audit.governance.manage",
    "name": "Manage Security & Governance Remediation",
    "description": "Triage security events and manage privacy/retention workflows.",
    "pool": "PLATFORM",
    "moduleId": "plat_audit",
    "resource": "audit.governance",
    "domain": "audit.logs",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "system.operations.read",
    "name": "Inspect System Health & Services",
    "description": "Monitor platform latency, worker queues, and infrastructure health.",
    "pool": "PLATFORM",
    "moduleId": "plat_system",
    "resource": "system.operations",
    "domain": "system.operations",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "system.features.toggle",
    "name": "Toggle Global Platform Features",
    "description": "Enable or disable global SaaS platform feature flags.",
    "pool": "PLATFORM",
    "moduleId": "plat_system",
    "resource": "system.features",
    "domain": "system.operations",
    "action": "toggle",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "system.maintenance.manage",
    "name": "Manage Platform Maintenance Windows",
    "description": "Schedule maintenance periods and toggle read-only service modes.",
    "pool": "PLATFORM",
    "moduleId": "plat_system",
    "resource": "system.maintenance",
    "domain": "system.operations",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "platform.settings.read",
    "name": "View Platform Global Settings",
    "description": "Review global platform configuration and security defaults.",
    "pool": "PLATFORM",
    "moduleId": "plat_settings",
    "resource": "platform.settings",
    "domain": "platform.settings",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "platform.settings.update",
    "name": "Update Global Platform Configuration",
    "description": "Modify platform security policies, 2FA standards, and global defaults.",
    "pool": "PLATFORM",
    "moduleId": "plat_settings",
    "resource": "platform.settings",
    "domain": "platform.settings",
    "action": "update",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "support.tickets.read",
    "name": "View Tenant Support Cases",
    "description": "View tenant support ticket queues and SLA timelines.",
    "pool": "PLATFORM",
    "moduleId": "plat_support",
    "resource": "support.tickets",
    "domain": "support.operations",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "support.tickets.manage",
    "name": "Manage & Reply to Support Cases",
    "description": "Create, reply to, transition, and resolve tenant support cases.",
    "pool": "PLATFORM",
    "moduleId": "plat_support",
    "resource": "support.tickets",
    "domain": "support.operations",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "support.tickets.escalate",
    "name": "Escalate & Assign Support Cases",
    "description": "Reassign support cases across queues and escalate critical issues.",
    "pool": "PLATFORM",
    "moduleId": "plat_support",
    "resource": "support.tickets",
    "domain": "support.operations",
    "action": "escalate",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "support.internal_notes.manage",
    "name": "Manage Internal Support Notes",
    "description": "Author platform-only support notes hidden from tenant portals.",
    "pool": "PLATFORM",
    "moduleId": "plat_support",
    "resource": "support.internal_notes",
    "domain": "support.operations",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "support.tenant_access.request",
    "name": "Request Time-Bound Support Tenant Access",
    "description": "Request an audited, time-limited support inspection grant for a tenant.",
    "pool": "PLATFORM",
    "moduleId": "plat_support",
    "resource": "support.tenant_access",
    "domain": "support.operations",
    "action": "request",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "support.tenant_access.approve",
    "name": "Approve Support Tenant Access Grants",
    "description": "Approve or revoke time-bound tenant data access grants for support operators.",
    "pool": "PLATFORM",
    "moduleId": "plat_support",
    "resource": "support.tenant_access",
    "domain": "support.operations",
    "action": "approve",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "support.tenant_access.use",
    "name": "Execute Approved Support Tenant Inspection",
    "description": "Perform scoped read-only inspection inside a tenant under an active grant.",
    "pool": "PLATFORM",
    "moduleId": "plat_support",
    "resource": "support.tenant_access",
    "domain": "support.operations",
    "action": "use",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "operations.tasks.manage",
    "name": "Manage Platform Administrative Tasks",
    "description": "Create, assign, and complete internal remediation tasks.",
    "pool": "PLATFORM",
    "moduleId": "plat_operations",
    "resource": "operations.tasks",
    "domain": "operations.governance",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "operations.approvals.read",
    "name": "View Administrative Approval Workflows",
    "description": "Inspect pending approval requests across organizations and configs.",
    "pool": "PLATFORM",
    "moduleId": "plat_operations",
    "resource": "operations.approvals",
    "domain": "operations.governance",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "operations.approvals.manage",
    "name": "Approve or Reject Administrative Workflows",
    "description": "Submit maker-checker decisions on administrative approval requests.",
    "pool": "PLATFORM",
    "moduleId": "plat_operations",
    "resource": "operations.approvals",
    "domain": "operations.governance",
    "action": "approve",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "operations.exceptions.read",
    "name": "View Operational Exceptions",
    "description": "Inspect unresolved onboarding, subscription, and campus exceptions.",
    "pool": "PLATFORM",
    "moduleId": "plat_operations",
    "resource": "operations.exceptions",
    "domain": "operations.governance",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "operations.exceptions.manage",
    "name": "Triage & Resolve Operational Exceptions",
    "description": "Acknowledge, assign, escalate, or resolve operational exceptions.",
    "pool": "PLATFORM",
    "moduleId": "plat_operations",
    "resource": "operations.exceptions",
    "domain": "operations.governance",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "communications.notices.read",
    "name": "View Platform Notices & Delivery Logs",
    "description": "View platform notice templates and delivery logs.",
    "pool": "PLATFORM",
    "moduleId": "plat_communications",
    "resource": "communications.notices",
    "domain": "communications.notices",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "communications.notices.manage",
    "name": "Publish & Manage Platform Notices",
    "description": "Author, schedule, publish, and cancel platform notices.",
    "pool": "PLATFORM",
    "moduleId": "plat_communications",
    "resource": "communications.notices",
    "domain": "communications.notices",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "privacy.platform.view",
    "name": "View Platform Privacy & Compliance Oversight",
    "description": "Inspect cross-tenant aggregated privacy posture, jurisdictions, templates, and processors without raw tenant PII.",
    "pool": "PLATFORM",
    "moduleId": "plat_audit",
    "resource": "privacy.platform",
    "domain": "privacy.platform",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "privacy.platform.manage",
    "name": "Manage Platform Privacy Jurisdictions & Templates",
    "description": "Configure global privacy jurisdictions, policy templates, and platform-wide sub-processors.",
    "pool": "PLATFORM",
    "moduleId": "plat_audit",
    "resource": "privacy.platform",
    "domain": "privacy.platform",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "privacy.platform.compliance.review",
    "name": "Record Tenant Privacy Compliance Reviews",
    "description": "Conduct and record tenant compliance posture reviews without unrestricted PII access.",
    "pool": "PLATFORM",
    "moduleId": "plat_audit",
    "resource": "privacy.platform.compliance",
    "domain": "privacy.platform",
    "action": "review",
    "scope": "PLATFORM",
    "sensitivity": "elevated",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "privacy.platform.incidents.manage",
    "name": "Manage Platform Security Incident Escalations",
    "description": "Triage, investigate, and oversee escalated tenant/platform privacy and security incidents.",
    "pool": "PLATFORM",
    "moduleId": "plat_audit",
    "resource": "privacy.platform.incidents",
    "domain": "privacy.platform",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "billing.refunds.manage",
    "name": "Initiate SaaS Refunds & Billing Adjustments",
    "description": "Create refund requests, credit notes, and invoice adjustment proposals.",
    "pool": "PLATFORM",
    "moduleId": "plat_billing",
    "resource": "billing.refunds",
    "domain": "billing.monetization",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "billing.refunds.approve",
    "name": "Approve SaaS Refunds & Adjustments",
    "description": "Approve or reject refund requests and invoice adjustments under separation of duties.",
    "pool": "PLATFORM",
    "moduleId": "plat_billing",
    "resource": "billing.refunds",
    "domain": "billing.monetization",
    "action": "approve",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.sessions.revoke",
    "name": "Revoke Platform Operator Sessions",
    "description": "Force-revoke active platform operator sessions and manage MFA recovery (enforces role-rank hierarchy; peer/higher-ranked revocation blocked for rank < 100; explicit DENY override blocks this permission including self-revocation, whereas ordinary logout uses independent auth lifecycle endpoints).",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.sessions",
    "domain": "iam.security",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.break_glass.request",
    "name": "Request Break-Glass Privileged Access",
    "description": "Request time-limited break-glass access with mandatory justification and audit.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.break_glass",
    "domain": "iam.security",
    "action": "request",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "iam.break_glass.approve",
    "name": "Approve & Revoke Break-Glass Access",
    "description": "Approve, deny, or immediately revoke break-glass privileged sessions.",
    "pool": "PLATFORM",
    "moduleId": "plat_iam",
    "resource": "iam.break_glass",
    "domain": "iam.security",
    "action": "approve",
    "scope": "PLATFORM",
    "sensitivity": "critical",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "integrations.hub.read",
    "name": "View Platform Integrations Hub",
    "description": "Inspect integration catalog, tenant connections, health status, and delivery logs.",
    "pool": "PLATFORM",
    "moduleId": "plat_system",
    "resource": "integrations.hub",
    "domain": "integrations.hub",
    "action": "read",
    "scope": "PLATFORM",
    "sensitivity": "standard",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "integrations.hub.manage",
    "name": "Manage Platform Integrations Hub",
    "description": "Configure API clients, outbound webhooks, integration states, and health checks.",
    "pool": "PLATFORM",
    "moduleId": "plat_system",
    "resource": "integrations.hub",
    "domain": "integrations.hub",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  },
  {
    "key": "system.workers.manage",
    "name": "Manage Background Workers & Incidents",
    "description": "Monitor queues, retry dead-letter jobs, and manage platform incidents.",
    "pool": "PLATFORM",
    "moduleId": "plat_system",
    "resource": "system.workers",
    "domain": "system.operations",
    "action": "manage",
    "scope": "PLATFORM",
    "sensitivity": "privileged",
    "isSystemDefined": true,
    "isAssignable": true,
    "isDeprecated": false
  }
] as const;

export const CANONICAL_PLATFORM_ROLES: readonly CanonicalPlatformRoleDefinition[] = [
  {
    "key": "platform_owner",
    "name": "Platform Owner",
    "description": "Highest SaaS platform authority across platform governance, IAM, billing, feature flags, and maker-checker support approval.",
    "rank": 100,
    "mfaRequired": true,
    "isSystemCritical": true,
    "parentRoleKey": null,
    "permissionKeys": [
      "platform.overview.read",
      "platform.overview.export",
      "organizations.read",
      "organizations.create",
      "organizations.update",
      "organizations.lifecycle.manage",
      "tenants.campuses.manage",
      "tenants.readiness.evaluate",
      "tenants.provisioning.execute",
      "tenants.provisioning.dry_run",
      "modules.registry.read",
      "modules.registry.manage",
      "oversight.students.read",
      "oversight.students.export",
      "oversight.academics.read",
      "oversight.academics.export",
      "governance.examinations.read",
      "governance.examinations.export",
      "billing.subscriptions.read",
      "billing.subscriptions.manage",
      "billing.invoices.manage",
      "billing.payments.manage",
      "billing.discounts.manage",
      "iam.users.read",
      "iam.users.create",
      "iam.users.update",
      "iam.users.suspend",
      "iam.users.roles.assign",
      "iam.invitations.read",
      "iam.invitations.manage",
      "iam.roles.read",
      "iam.roles.create",
      "iam.roles.manage",
      "iam.permissions.view",
      "audit.logs.read",
      "audit.logs.export",
      "audit.governance.manage",
      "system.operations.read",
      "system.features.toggle",
      "system.maintenance.manage",
      "platform.settings.read",
      "platform.settings.update",
      "support.tickets.read",
      "support.tickets.manage",
      "support.tickets.escalate",
      "support.internal_notes.manage",
      "support.tenant_access.request",
      "support.tenant_access.approve",
      "support.tenant_access.use",
      "operations.tasks.manage",
      "operations.approvals.read",
      "operations.approvals.manage",
      "operations.exceptions.read",
      "operations.exceptions.manage",
      "communications.notices.read",
      "communications.notices.manage",
      "privacy.platform.view",
      "privacy.platform.manage",
      "privacy.platform.compliance.review",
      "privacy.platform.incidents.manage",
      "billing.refunds.manage",
      "billing.refunds.approve",
      "iam.sessions.revoke",
      "iam.break_glass.request",
      "iam.break_glass.approve",
      "integrations.hub.read",
      "integrations.hub.manage",
      "system.workers.manage"
    ]
  },
  {
    "key": "super_admin",
    "name": "Platform Super Admin",
    "description": "Full Super Admin operator capability across platform modules, tenant lifecycle, IAM administration, and platform compliance.",
    "rank": 90,
    "mfaRequired": true,
    "isSystemCritical": true,
    "parentRoleKey": null,
    "permissionKeys": [
      "platform.overview.read",
      "platform.overview.export",
      "organizations.read",
      "organizations.create",
      "organizations.update",
      "organizations.lifecycle.manage",
      "tenants.campuses.manage",
      "tenants.readiness.evaluate",
      "tenants.provisioning.execute",
      "tenants.provisioning.dry_run",
      "modules.registry.read",
      "modules.registry.manage",
      "oversight.students.read",
      "oversight.students.export",
      "oversight.academics.read",
      "oversight.academics.export",
      "governance.examinations.read",
      "governance.examinations.export",
      "billing.subscriptions.read",
      "billing.subscriptions.manage",
      "billing.invoices.manage",
      "billing.payments.manage",
      "billing.discounts.manage",
      "iam.users.read",
      "iam.users.create",
      "iam.users.update",
      "iam.users.suspend",
      "iam.users.roles.assign",
      "iam.invitations.read",
      "iam.invitations.manage",
      "iam.roles.read",
      "iam.roles.create",
      "iam.roles.manage",
      "iam.permissions.view",
      "audit.logs.read",
      "audit.logs.export",
      "audit.governance.manage",
      "system.operations.read",
      "system.features.toggle",
      "system.maintenance.manage",
      "platform.settings.read",
      "platform.settings.update",
      "support.tickets.read",
      "support.tickets.manage",
      "support.tickets.escalate",
      "support.internal_notes.manage",
      "support.tenant_access.request",
      "support.tenant_access.approve",
      "support.tenant_access.use",
      "operations.tasks.manage",
      "operations.approvals.read",
      "operations.approvals.manage",
      "operations.exceptions.read",
      "operations.exceptions.manage",
      "communications.notices.read",
      "communications.notices.manage",
      "privacy.platform.view",
      "privacy.platform.manage",
      "privacy.platform.compliance.review",
      "privacy.platform.incidents.manage",
      "billing.refunds.manage",
      "billing.refunds.approve",
      "iam.sessions.revoke",
      "iam.break_glass.request",
      "iam.break_glass.approve",
      "integrations.hub.read",
      "integrations.hub.manage",
      "system.workers.manage"
    ]
  },
  {
    "key": "platform_operator",
    "name": "Platform Administrator",
    "description": "Core platform administration covering tenant provisioning, campuses, notices, and operational support requests (global module/feature catalog administration is restricted to platform_owner and super_admin).",
    "rank": 40,
    "mfaRequired": true,
    "isSystemCritical": false,
    "parentRoleKey": null,
    "permissionKeys": [
      "platform.overview.read",
      "organizations.read",
      "organizations.create",
      "organizations.update",
      "tenants.campuses.manage",
      "tenants.readiness.evaluate",
      "tenants.provisioning.execute",
      "tenants.provisioning.dry_run",
      "modules.registry.read",
      "system.operations.read",
      "platform.settings.read",
      "billing.subscriptions.read",
      "iam.users.read",
      "iam.invitations.read",
      "iam.invitations.manage",
      "iam.roles.read",
      "support.tickets.read",
      "support.tickets.manage",
      "support.tenant_access.request",
      "audit.logs.read",
      "operations.tasks.manage",
      "communications.notices.read",
      "communications.notices.manage",
      "integrations.hub.read",
      "privacy.platform.view",
      "privacy.platform.manage"
    ]
  },
  {
    "key": "operations_manager",
    "name": "Operations Manager",
    "description": "Explicit least-privilege operational governance role covering tenant lifecycle, onboarding execution, support-access approval, operational approvals, and exception handling without inheritance from platform_operator or global catalog/feature-flag administration.",
    "rank": 60,
    "mfaRequired": true,
    "isSystemCritical": false,
    "parentRoleKey": null,
    "permissionKeys": [
      "platform.overview.read",
      "platform.overview.export",
      "organizations.read",
      "organizations.create",
      "organizations.update",
      "organizations.lifecycle.manage",
      "tenants.campuses.manage",
      "tenants.readiness.evaluate",
      "tenants.provisioning.execute",
      "tenants.provisioning.dry_run",
      "modules.registry.read",
      "billing.subscriptions.read",
      "billing.refunds.approve",
      "iam.users.read",
      "iam.invitations.read",
      "iam.roles.read",
      "iam.sessions.revoke",
      "iam.break_glass.approve",
      "audit.logs.read",
      "system.operations.read",
      "system.maintenance.manage",
      "platform.settings.read",
      "integrations.hub.read",
      "support.tickets.read",
      "support.tickets.manage",
      "support.tickets.escalate",
      "support.internal_notes.manage",
      "support.tenant_access.request",
      "support.tenant_access.approve",
      "operations.tasks.manage",
      "operations.approvals.read",
      "operations.approvals.manage",
      "operations.exceptions.read",
      "operations.exceptions.manage",
      "communications.notices.read",
      "privacy.platform.view",
      "privacy.platform.compliance.review",
      "privacy.platform.incidents.manage"
    ]
  },
  {
    "key": "support_lead",
    "name": "Support Agent / Lead",
    "description": "Customer support role restricted to ticket handling and requesting time-bound tenant support grants (never grants automatic tenant database access).",
    "rank": 30,
    "mfaRequired": false,
    "isSystemCritical": false,
    "parentRoleKey": null,
    "permissionKeys": [
      "platform.overview.read",
      "organizations.read",
      "tenants.readiness.evaluate",
      "modules.registry.read",
      "billing.subscriptions.read",
      "support.tickets.read",
      "support.tickets.manage",
      "support.tickets.escalate",
      "support.internal_notes.manage",
      "support.tenant_access.request",
      "support.tenant_access.use",
      "system.operations.read",
      "communications.notices.read"
    ]
  },
  {
    "key": "billing_admin",
    "name": "Platform Finance Administrator",
    "description": "Manages platform subscription plans, invoices, payments, discounts, and financial audit exports without arbitrary tenant student/staff access.",
    "rank": 30,
    "mfaRequired": true,
    "isSystemCritical": false,
    "parentRoleKey": null,
    "permissionKeys": [
      "platform.overview.read",
      "organizations.read",
      "modules.registry.read",
      "billing.subscriptions.read",
      "billing.subscriptions.manage",
      "billing.invoices.manage",
      "billing.payments.manage",
      "billing.discounts.manage",
      "billing.refunds.manage",
      "audit.logs.read",
      "audit.logs.export"
    ]
  },
  {
    "key": "technical_operator",
    "name": "Platform Technical Operator",
    "description": "Manages provisioning jobs, system infrastructure health, integrations, webhooks, API clients, and incidents without unrestricted financial or tenant PII powers.",
    "rank": 40,
    "mfaRequired": true,
    "isSystemCritical": false,
    "parentRoleKey": null,
    "permissionKeys": [
      "platform.overview.read",
      "organizations.read",
      "tenants.readiness.evaluate",
      "tenants.provisioning.execute",
      "tenants.provisioning.dry_run",
      "modules.registry.read",
      "system.operations.read",
      "system.maintenance.manage",
      "system.workers.manage",
      "integrations.hub.read",
      "integrations.hub.manage",
      "operations.exceptions.read",
      "operations.exceptions.manage",
      "support.tickets.read",
      "support.tenant_access.request",
      "support.tenant_access.use",
      "iam.break_glass.request",
      "audit.logs.read"
    ]
  },
  {
    "key": "compliance_auditor",
    "name": "Platform Compliance Officer",
    "description": "Audits security events, permission changes, IAM policies, governance exports, and support access history across the platform.",
    "rank": 20,
    "mfaRequired": false,
    "isSystemCritical": false,
    "parentRoleKey": null,
    "permissionKeys": [
      "platform.overview.read",
      "organizations.read",
      "iam.users.read",
      "iam.invitations.read",
      "iam.roles.read",
      "iam.permissions.view",
      "audit.logs.read",
      "audit.logs.export",
      "audit.governance.manage",
      "support.tickets.read",
      "operations.approvals.read",
      "operations.exceptions.read",
      "integrations.hub.read",
      "system.operations.read",
      "platform.settings.read",
      "privacy.platform.view",
      "privacy.platform.compliance.review",
      "privacy.platform.incidents.manage"
    ]
  },
  {
    "key": "readonly_auditor",
    "name": "Platform Read-Only Auditor",
    "description": "Strict read-only observer role across platform configuration, audit logs, billing views, and support records with zero mutating actions.",
    "rank": 10,
    "mfaRequired": false,
    "isSystemCritical": false,
    "parentRoleKey": null,
    "permissionKeys": [
      "platform.overview.read",
      "organizations.read",
      "tenants.readiness.evaluate",
      "modules.registry.read",
      "oversight.students.read",
      "oversight.academics.read",
      "governance.examinations.read",
      "billing.subscriptions.read",
      "iam.users.read",
      "iam.invitations.read",
      "iam.roles.read",
      "iam.permissions.view",
      "audit.logs.read",
      "system.operations.read",
      "platform.settings.read",
      "support.tickets.read",
      "operations.approvals.read",
      "operations.exceptions.read",
      "communications.notices.read",
      "privacy.platform.view",
      "integrations.hub.read"
    ]
  }
] as const;

export const CANONICAL_PLATFORM_ROLE_ALIASES: Readonly<Record<string, string>> = {
  "platform_admin": "platform_operator",
  "platform_administrator": "platform_operator",
  "support_agent": "support_lead",
  "finance_admin": "billing_admin",
  "finance_administrator": "billing_admin",
  "compliance_officer": "compliance_auditor",
  "read_only_auditor": "readonly_auditor"
} as const;

export const CANONICAL_PLATFORM_ROLE_HIERARCHY_RANK: Readonly<Record<string, number>> = {
  platform_owner: 100,
  super_admin: 90,
  platform_operator: 40,
  operations_manager: 60,
  support_lead: 30,
  billing_admin: 30,
  technical_operator: 40,
  compliance_auditor: 20,
  readonly_auditor: 10,
} as const;

export const CANONICAL_PLATFORM_MFA_REQUIRED_ROLES: ReadonlySet<string> = new Set([
  'platform_owner',
  'super_admin',
  'platform_operator',
  'operations_manager',
  'billing_admin',
  'technical_operator',
]);

export const PLATFORM_UNKNOWN_ACTOR_ROLE_RANK = 20;
export const PLATFORM_UNKNOWN_TARGET_ROLE_RANK = 50;
export const PLATFORM_SYSTEM_CRITICAL_UNKNOWN_ROLE_RANK = 70;

export const CANONICAL_PERMISSION_BY_KEY: ReadonlyMap<
  string,
  CanonicalPlatformPermissionDefinition
> = new Map(CANONICAL_PLATFORM_PERMISSIONS.map((p) => [p.key, p]));

export const ACTIVE_CANONICAL_PERMISSION_KEYS: ReadonlySet<string> = new Set(
  CANONICAL_PLATFORM_PERMISSIONS.filter((p) => !p.isDeprecated && p.isAssignable).map((p) => p.key)
);

export const DEPRECATED_PLATFORM_PERMISSION_KEYS: ReadonlySet<string> = new Set(
  CANONICAL_PLATFORM_PERMISSIONS.filter((p) => p.isDeprecated).map((p) => p.key)
);

export const CANONICAL_ROLE_BY_KEY: ReadonlyMap<string, CanonicalPlatformRoleDefinition> = new Map(
  CANONICAL_PLATFORM_ROLES.map((r) => [r.key, r])
);

export function hasInvalidPermissionControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function normalizeCanonicalPlatformRoleKey(roleKey: string | null | undefined): string {
  if (typeof roleKey !== 'string') return '';
  const normalized = roleKey.trim().toLowerCase();
  if (!normalized) return '';
  return CANONICAL_PLATFORM_ROLE_ALIASES[normalized] ?? normalized;
}

export function isCanonicalPlatformRole(roleKey: string | null | undefined): boolean {
  const normalized = normalizeCanonicalPlatformRoleKey(roleKey);
  return normalized.length > 0 && CANONICAL_ROLE_BY_KEY.has(normalized);
}

export function resolveCanonicalPlatformRoleRank(
  roleKey: string | null | undefined,
  options?: { isSystemCritical?: boolean; defaultRank?: number }
): number {
  const normalized = normalizeCanonicalPlatformRoleKey(roleKey);
  const knownRank = CANONICAL_PLATFORM_ROLE_HIERARCHY_RANK[normalized];
  if (knownRank !== undefined) {
    return knownRank;
  }
  if (options?.isSystemCritical) {
    return PLATFORM_SYSTEM_CRITICAL_UNKNOWN_ROLE_RANK;
  }
  return options?.defaultRank ?? PLATFORM_UNKNOWN_TARGET_ROLE_RANK;
}

export function isPlatformRoleMfaRequired(roleKey: string | null | undefined): boolean {
  const normalized = normalizeCanonicalPlatformRoleKey(roleKey);
  return CANONICAL_PLATFORM_MFA_REQUIRED_ROLES.has(normalized);
}

export function isDeprecatedPlatformPermission(key: string | null | undefined): boolean {
  if (typeof key !== 'string') return false;
  return DEPRECATED_PLATFORM_PERMISSION_KEYS.has(key.trim());
}

export function isAssignablePlatformPermission(key: string | null | undefined): boolean {
  if (typeof key !== 'string') return false;
  return ACTIVE_CANONICAL_PERMISSION_KEYS.has(key.trim());
}

export function isWildcardPermissionPattern(key: string): boolean {
  return key.includes('*');
}

export type PlatformPermissionClassification = 'active' | 'deprecated' | 'unknown' | 'invalid';

export function classifyPlatformPermissionKey(key: unknown): PlatformPermissionClassification {
  if (typeof key !== 'string') return 'invalid';
  const trimmed = key.trim();
  if (
    !trimmed ||
    trimmed !== key ||
    hasInvalidPermissionControlChars(trimmed) ||
    isWildcardPermissionPattern(trimmed)
  ) {
    return 'invalid';
  }
  if (ACTIVE_CANONICAL_PERMISSION_KEYS.has(trimmed)) {
    return 'active';
  }
  if (DEPRECATED_PLATFORM_PERMISSION_KEYS.has(trimmed)) {
    return 'deprecated';
  }
  return 'unknown';
}

export interface PartitionedPlatformPermissions {
  active: string[];
  deprecated: string[];
  unknown: string[];
  invalid: string[];
}

/**
 * Splits a raw permission list (e.g. from /rbac/me or /rbac/roles) into active,
 * deprecated, unknown, and invalid keys WITHOUT silently discarding unknown keys.
 */
export function partitionPlatformPermissions(
  rawPermissions: readonly unknown[] | null | undefined
): PartitionedPlatformPermissions {
  const active: string[] = [];
  const deprecated: string[] = [];
  const unknown: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  if (!Array.isArray(rawPermissions)) {
    return { active, deprecated, unknown, invalid };
  }

  for (const entry of rawPermissions) {
    const kind = classifyPlatformPermissionKey(entry);
    if (kind === 'invalid') {
      invalid.push(typeof entry === 'string' ? entry : String(entry));
      continue;
    }
    const key = entry as string;
    if (seen.has(key)) continue;
    seen.add(key);
    if (kind === 'active') active.push(key);
    else if (kind === 'deprecated') deprecated.push(key);
    else unknown.push(key);
  }

  return { active, deprecated, unknown, invalid };
}

export function isPrivilegedSensitivity(sensitivity: PermissionRiskLevel): boolean {
  return sensitivity === 'privileged' || sensitivity === 'critical';
}

export function toUiPlatformPermission(
  def: CanonicalPlatformPermissionDefinition
): PlatformPermission {
  return {
    id: def.key,
    label: def.name,
    domain: def.domain,
    action: def.action,
    description: def.description,
    riskLevel: def.sensitivity,
    isPrivileged: isPrivilegedSensitivity(def.sensitivity),
    isSystemManaged: def.isSystemDefined,
    isAssignable: def.isAssignable,
    isDeprecated: def.isDeprecated,
    moduleId: def.moduleId,
    resource: def.resource,
    scope: def.scope,
    status: def.isDeprecated ? 'deprecated' : 'implemented',
  };
}

export function toUiPlatformRole(def: CanonicalPlatformRoleDefinition): PlatformRole {
  return {
    id: def.key,
    name: def.name,
    description: def.description,
    category: 'system',
    isSystemManaged: true,
    isSystemCritical: def.isSystemCritical,
    isPrivileged: def.rank >= 40,
    isActive: true,
    rank: def.rank,
    mfaRequired: def.mfaRequired,
    parentRoleKey: def.parentRoleKey,
    permissions: [...def.permissionKeys],
    directPermissions: [...def.permissionKeys],
    inheritedPermissions: [],
    effectivePermissions: [...def.permissionKeys],
    createdAt: '2025-01-01T00:00:00Z',
  };
}
