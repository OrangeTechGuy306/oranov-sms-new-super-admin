import type {
  PlatformOverviewMetricsDto,
  PlatformSystemMonitoringDto,
} from '@/lib/api/contracts';
import type { PlatformFrontendEnvConfig } from '@/lib/config/env';

export interface BreadcrumbItem {
  label: string;
  href: string;
}

export interface BreadcrumbMockEntities {
  organizations: ReadonlyArray<{ id: string; name: string }>;
  subscriptions: ReadonlyArray<{ id: string; organizationId: string }>;
  plans: ReadonlyArray<{ id: string; name: string }>;
}

export interface BuildBreadcrumbsOptions {
  isApiMode: boolean;
  mockEntities?: BreadcrumbMockEntities;
}

export interface ChromeLiveMetricsSnapshot {
  overview: PlatformOverviewMetricsDto | null;
  monitoring: PlatformSystemMonitoringDto | null;
}

export interface SidebarMockMetrics {
  totalOrganizations: number;
  trialOrganizations: number;
  activePlatformUsersCount: number;
  recentAuditCount: number;
  openPrivacyRequestsCount: number;
  overduePrivacyRequestsCount: number;
  systemServicesOperational: number;
  systemServicesTotal: number;
  openTicketsCount: number;
  urgentTicketsCount: number;
  pendingApprovalsCount?: number;
  openExceptionsCount?: number;
  failedDeliveriesCount: number;
}

export interface ResolvedSidebarBadges {
  organizations?: string | number;
  subscriptionsTrial?: string;
  platformUsers?: string | number;
  auditLogs?: string | number;
  dataGovernance?: string | number;
  dataGovernanceVariant: 'warning' | 'default';
  systemHealthStatusDot?: 'operational' | 'warning';
  supportTickets?: string | number;
  supportTicketsVariant: 'warning' | 'default';
  approvals?: string | number;
  exceptions?: string | number;
  integrations?: string;
}

export interface ChromeEnvironmentBadge {
  label: string;
  isSandbox: boolean;
}

const STATIC_SEGMENT_LABELS: Readonly<Record<string, string>> = {
  organizations: 'School Organizations',
  new: 'New',
  subscriptions: 'Subscriptions Hub',
  subscription: 'Subscription & Billing',
  plans: 'Plan Catalogue',
  invoices: 'Invoices & Ledger',
  payments: 'Payment Monitoring',
  webhooks: 'Billing Webhooks',
  reconciliation: 'Payment Reconciliation',
  refunds: 'Refunds Monitoring',
  adjustments: 'Billing Adjustments',
  'credit-notes': 'Credit Notes Ledger',
  dunning: 'Dunning Monitoring',
  renewals: 'Renewals & Trials',
  discounts: 'Discount Policies',
  'student-oversight': 'Student Oversight',
  'academic-oversight': 'Academic Oversight',
  'examination-governance': 'Examination Governance',
  integrations: 'APIs & Integrations',
  'platform-users': 'Platform Users & Roles',
  'audit-logs': 'Audit Logs & Compliance',
  'system-health': 'System Health & Ops',
  approvals: 'Administrative Approvals',
  communications: 'Communications & Delivery',
  support: 'Support Desk & Tenant Success',
  settings: 'Platform Settings',
  features: 'Feature Availability',
  'data-governance': 'Data Governance & Privacy',
};

function resolveDynamicSegmentLabel(
  part: string,
  prevPart: string | undefined
): string {
  if (prevPart === 'organizations') return 'Organization Details';
  if (prevPart === 'plans') return 'Plan Details';
  if (prevPart === 'subscriptions') return 'Subscription Details';
  return 'Details';
}

export function buildPlatformBreadcrumbs(
  pathname: string,
  options: BuildBreadcrumbsOptions
): BreadcrumbItem[] {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 0) {
    return [{ label: 'Platform Overview', href: '/' }];
  }

  if (pathname === '/security/sessions') {
    return [
      { label: 'Overview', href: '/' },
      { label: 'Active Sessions & Security', href: '/security/sessions' },
    ];
  }

  const breadcrumbs: BreadcrumbItem[] = [{ label: 'Overview', href: '/' }];
  let cumulativeHref = '';

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const prevPart = i > 0 ? parts[i - 1] : undefined;
    cumulativeHref += `/${part}`;

    let label: string;
    if (part === 'analytics') {
      label =
        cumulativeHref === '/analytics'
          ? 'Platform Analytics & BI'
          : 'Monetization Analytics';
    } else if (part === 'exceptions') {
      label =
        cumulativeHref === '/subscriptions/exceptions'
          ? 'Billing Exceptions'
          : 'Operational Exceptions';
    } else if (STATIC_SEGMENT_LABELS[part]) {
      label = STATIC_SEGMENT_LABELS[part];
    } else if (!options.isApiMode && options.mockEntities) {
      const { organizations, subscriptions, plans } = options.mockEntities;
      const matchedOrg = organizations.find((o) => o.id === part);
      const matchedSub = subscriptions.find((s) => s.id === part);
      const matchedPlan = plans.find((p) => p.id === part);
      if (matchedOrg) {
        label = matchedOrg.name;
      } else if (matchedSub) {
        const subOrg = organizations.find(
          (o) => o.id === matchedSub.organizationId
        );
        label = subOrg
          ? `${subOrg.name} (${matchedSub.id})`
          : `Subscription (${matchedSub.id})`;
      } else if (matchedPlan) {
        label = matchedPlan.name;
      } else {
        label = part;
      }
    } else {
      label = resolveDynamicSegmentLabel(part, prevPart);
    }

    breadcrumbs.push({ label, href: cumulativeHref });
  }

  return breadcrumbs;
}

export function resolveSidebarBadges(params: {
  isApiMode: boolean;
  mockMetrics?: SidebarMockMetrics | null;
  liveData?: ChromeLiveMetricsSnapshot | null;
}): ResolvedSidebarBadges {
  const { isApiMode, mockMetrics, liveData } = params;

  if (isApiMode) {
    const overview = liveData?.overview ?? null;
    const monitoring = liveData?.monitoring ?? null;

    const totalOrgs = overview ? overview.tenants.totalRegistered : undefined;
    const trialOrgs = overview ? overview.tenants.trial : 0;

    const pgStatus = monitoring?.infrastructure.postgresql.status.toLowerCase();
    const redisStatus = monitoring?.infrastructure.redis.status.toLowerCase();
    const systemHealthStatusDot: 'operational' | 'warning' | undefined =
      monitoring
        ? pgStatus === 'up' && redisStatus === 'up'
          ? 'operational'
          : 'warning'
        : undefined;

    const activeOperators = monitoring
      ? monitoring.operationalQueues.activePlatformOperators
      : undefined;
    const openTickets = monitoring
      ? monitoring.operationalQueues.openSupportTickets
      : 0;
    const pendingApprovals = monitoring
      ? monitoring.operationalQueues.pendingApprovals
      : 0;
    const openExceptions = monitoring
      ? monitoring.operationalQueues.openExceptions
      : 0;

    return {
      organizations: totalOrgs,
      subscriptionsTrial: trialOrgs > 0 ? `${trialOrgs} trial` : undefined,
      platformUsers: activeOperators,
      // No verified global count exists in /overview or /monitoring/health for audit, privacy, or webhook deliveries.
      auditLogs: undefined,
      dataGovernance: undefined,
      dataGovernanceVariant: 'default',
      systemHealthStatusDot,
      supportTickets: openTickets > 0 ? openTickets : undefined,
      supportTicketsVariant: 'default',
      approvals: pendingApprovals > 0 ? pendingApprovals : undefined,
      exceptions: openExceptions > 0 ? openExceptions : undefined,
      integrations: undefined,
    };
  }

  if (!mockMetrics) {
    return {
      dataGovernanceVariant: 'default',
      supportTicketsVariant: 'default',
    };
  }

  return {
    organizations: mockMetrics.totalOrganizations,
    subscriptionsTrial:
      mockMetrics.trialOrganizations > 0
        ? `${mockMetrics.trialOrganizations} trial`
        : undefined,
    platformUsers: mockMetrics.activePlatformUsersCount,
    auditLogs: mockMetrics.recentAuditCount,
    dataGovernance:
      mockMetrics.openPrivacyRequestsCount > 0
        ? mockMetrics.openPrivacyRequestsCount
        : undefined,
    dataGovernanceVariant:
      mockMetrics.overduePrivacyRequestsCount > 0 ? 'warning' : 'default',
    systemHealthStatusDot:
      mockMetrics.systemServicesOperational === mockMetrics.systemServicesTotal
        ? 'operational'
        : 'warning',
    supportTickets:
      mockMetrics.openTicketsCount > 0
        ? mockMetrics.openTicketsCount
        : undefined,
    supportTicketsVariant:
      mockMetrics.urgentTicketsCount > 0 ? 'warning' : 'default',
    approvals:
      mockMetrics.pendingApprovalsCount && mockMetrics.pendingApprovalsCount > 0
        ? mockMetrics.pendingApprovalsCount
        : undefined,
    exceptions:
      mockMetrics.openExceptionsCount && mockMetrics.openExceptionsCount > 0
        ? mockMetrics.openExceptionsCount
        : undefined,
    integrations:
      mockMetrics.failedDeliveriesCount > 0
        ? `${mockMetrics.failedDeliveriesCount} fail`
        : undefined,
  };
}

export interface QuickFindModuleEntry {
  readonly label: string;
  readonly href: string;
  readonly category: string;
}

/**
 * Authoritative Quick Find workspace directory aligned 1:1 with `Sidebar.tsx`
 * (all 33 Sidebar routes — includes the 7 billing routes added in SA-16 / `SA14-NAV-001`).
 * Always filtered by `evaluatePlatformRouteAccess()` before rendering.
 */
export const PLATFORM_QUICK_FIND_MODULES: readonly QuickFindModuleEntry[] = [
  { label: 'Platform Overview', href: '/', category: 'Core' },
  { label: 'Platform Analytics & BI', href: '/analytics', category: 'Executive Analytics' },
  { label: 'School Organizations Directory', href: '/organizations', category: 'Tenant Management' },
  { label: 'Onboard New School', href: '/organizations/new', category: 'Tenant Provisioning' },
  { label: 'Student Information & Admissions Oversight', href: '/student-oversight', category: 'Student Operations' },
  { label: 'Academic & Curriculum Oversight', href: '/academic-oversight', category: 'Academic Operations' },
  { label: 'Examinations & CBT Assessment Governance', href: '/examination-governance', category: 'Academic Operations' },
  { label: 'Subscriptions Hub', href: '/subscriptions', category: 'Billing & Subscriptions' },
  { label: 'Plan Catalogue', href: '/subscriptions/plans', category: 'Billing & Subscriptions' },
  { label: 'Invoices & Ledger', href: '/subscriptions/invoices', category: 'Billing & Subscriptions' },
  { label: 'Payment Monitoring', href: '/subscriptions/payments', category: 'Billing & Subscriptions' },
  { label: 'Billing Webhooks', href: '/subscriptions/webhooks', category: 'Billing & Subscriptions' },
  { label: 'Reconciliation', href: '/subscriptions/reconciliation', category: 'Billing & Subscriptions' },
  { label: 'Refunds', href: '/subscriptions/refunds', category: 'Billing & Subscriptions' },
  { label: 'Adjustments', href: '/subscriptions/adjustments', category: 'Billing & Subscriptions' },
  { label: 'Credit Notes', href: '/subscriptions/credit-notes', category: 'Billing & Subscriptions' },
  { label: 'Dunning', href: '/subscriptions/dunning', category: 'Billing & Subscriptions' },
  { label: 'Billing Exceptions', href: '/subscriptions/exceptions', category: 'Billing & Subscriptions' },
  { label: 'Renewals & Trials', href: '/subscriptions/renewals', category: 'Billing & Subscriptions' },
  { label: 'Monetization Analytics', href: '/subscriptions/analytics', category: 'Billing & Subscriptions' },
  { label: 'Discount Policies', href: '/subscriptions/discounts', category: 'Billing & Subscriptions' },
  { label: 'Platform Users, Roles & Permissions', href: '/platform-users', category: 'Governance & Security' },
  { label: 'Audit Logs & Compliance', href: '/audit-logs', category: 'Governance & Security' },
  { label: 'Data Governance & Privacy Workflows', href: '/data-governance', category: 'Governance & Security' },
  { label: 'System Health & Operations', href: '/system-health', category: 'Operations & Maintenance' },
  { label: 'Administrative Approvals Queue', href: '/approvals', category: 'Operations & Maintenance' },
  { label: 'Operational Exceptions Queue', href: '/exceptions', category: 'Operations & Maintenance' },
  { label: 'Communications & Delivery Governance', href: '/communications', category: 'Operations & Maintenance' },
  { label: 'Support Desk & Customer Success', href: '/support', category: 'Operations & Maintenance' },
  { label: 'APIs, Webhooks & Integrations', href: '/integrations', category: 'Operations & Maintenance' },
  { label: 'Feature Availability & Entitlements', href: '/features', category: 'Platform Configuration' },
  { label: 'Platform Settings & Feature Flags', href: '/settings', category: 'Platform Configuration' },
  { label: 'Active Sessions & Security', href: '/security/sessions', category: 'Account Security' },
];

export function resolveChromeEnvironmentBadge(
  isApiMode: boolean,
  appEnv: PlatformFrontendEnvConfig['appEnv']
): ChromeEnvironmentBadge {
  if (!isApiMode) {
    return {
      label: 'Frontend Sandbox',
      isSandbox: true,
    };
  }

  if (appEnv === 'production') {
    return { label: 'Live API', isSandbox: false };
  }
  if (appEnv === 'staging') {
    return { label: 'Live API · Staging', isSandbox: false };
  }
  if (appEnv === 'test') {
    return { label: 'Live API · Test', isSandbox: false };
  }
  return { label: 'Live API · Dev', isSandbox: false };
}
