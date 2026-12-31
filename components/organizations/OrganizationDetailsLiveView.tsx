'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { buildAuditLogsHref } from '@/lib/audit/auditManagement';
import { useSearchParams } from 'next/navigation';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Ban,
  Building,
  Building2,
  CheckCircle,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  ExternalLink,
  FileText,
  Info,
  LifeBuoy,
  Lock,
  Mail,
  MapPin,
  Plus,
  RefreshCw,
  Send,
  Server,
  ShieldAlert,
  Sliders,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  CardSkeleton,
  LoadingSkeleton,
  TableSkeleton,
} from '@/components/ui/LoadingSkeleton';
import { Tabs } from '@/components/ui/Tabs';
import { ProvisioningDryRunPanelView } from '@/components/organizations/ProvisioningDryRunPanel';
import { ProvisioningExecutionPanelView } from '@/components/organizations/ProvisioningExecutionPanel';
import { OrganizationProfileEditCard } from '@/components/organizations/OrganizationProfileEditCard';
import { OrganizationLifecycleModal } from '@/components/organizations/OrganizationLifecycleModal';
import { CreateCampusModal } from '@/components/organizations/CreateCampusModal';
import { OwnerInvitationActionModal } from '@/components/organizations/OwnerInvitationActionModal';
import { RegistrationReviewModal } from '@/components/organizations/RegistrationReviewModal';
import { TenantEntitlementsLivePanel } from '@/components/catalog/TenantEntitlementsLivePanel';
import { getAllowedLifecycleTransitions } from '@/lib/organizations/organizationManagement';
import { useProvisioningDryRun } from '@/hooks/useProvisioningDryRun';
import { useProvisioningExecution } from '@/hooks/useProvisioningExecution';
import {
  usePlatformOrganizationDetails,
  type SectionState,
} from '@/hooks/usePlatformOrganizationDetails';
import {
  resolveInitialDetailTab,
  type OrganizationDetailCampusItem,
  type OrganizationDetailTabId,
  type OrganizationInvoiceItem,
  type OrganizationOwnerInvitationItem,
} from '@/lib/organizations/organizationDetailsMapper';
import { formatDate } from '@/lib/utils/formatters';

interface LiveViewProps {
  organizationId: string;
}

function DetailField({
  label,
  value,
  mono = false,
  className = '',
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div className={className}>
      <span className="text-[11px] font-medium text-muted-foreground block">
        {label}
      </span>
      <div
        className={`mt-0.5 text-xs text-foreground break-words ${mono ? 'font-mono' : 'font-medium'}`}
      >
        {value === null || value === undefined || value === '' ? (
          <span className="text-muted-foreground font-normal">—</span>
        ) : (
          value
        )}
      </div>
    </div>
  );
}

function SectionRetryButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
    >
      <RefreshCw className="w-3.5 h-3.5" />
      Retry
    </button>
  );
}

function SectionStatusGate<T>({
  state,
  permissionLabel,
  loadingKind = 'cards',
  emptyTitle,
  emptyDescription,
  isEmpty,
  children,
}: {
  state: SectionState<T>;
  permissionLabel?: string;
  loadingKind?: 'cards' | 'table' | 'compact';
  emptyTitle?: string;
  emptyDescription?: string;
  isEmpty?: boolean;
  children: React.ReactNode;
}) {
  if (state.status === 'idle' || state.status === 'loading') {
    if (loadingKind === 'table') {
      return (
        <div role="status" aria-busy="true" aria-label="Loading table data">
          <TableSkeleton rows={4} cols={4} />
        </div>
      );
    }
    if (loadingKind === 'compact') {
      return (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading section"
          className="space-y-2.5 py-2"
        >
          <LoadingSkeleton className="h-4 w-2/3" />
          <LoadingSkeleton className="h-12 w-full" />
          <LoadingSkeleton className="h-12 w-full" />
        </div>
      );
    }
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading section"
        className="grid grid-cols-1 md:grid-cols-2 gap-4"
      >
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  if (state.status === 'forbidden') {
    return (
      <EmptyState
        icon={<Lock className="w-8 h-8 text-muted-foreground" />}
        title="Access Restricted"
        description={
          permissionLabel
            ? `Your platform role does not include the ${permissionLabel} permission required to view this section.`
            : 'Your platform role is not authorized to access this section.'
        }
      />
    );
  }

  if (state.status === 'not_found') {
    return (
      <EmptyState
        icon={<Info className="w-8 h-8 text-muted-foreground" />}
        title={emptyTitle || 'No Record Available'}
        description={
          emptyDescription ||
          'No matching record was found for this organization.'
        }
      />
    );
  }

  if (state.status === 'error') {
    return (
      <AlertBanner
        variant="error"
        title={state.error?.title || 'Unable to Load Section'}
        action={
          state.error?.retryable !== false ? (
            <SectionRetryButton onClick={state.retry} />
          ) : undefined
        }
      >
        <p>{state.error?.message || 'An unexpected error occurred.'}</p>
      </AlertBanner>
    );
  }

  if (isEmpty) {
    return (
      <p className="text-xs text-muted-foreground py-6 text-center">
        {emptyDescription || emptyTitle || 'No records found.'}
      </p>
    );
  }

  return <>{children}</>;
}

function OrganizationDetailsTabSync({
  onInitialTab,
}: {
  onInitialTab: (tab: OrganizationDetailTabId) => void;
}) {
  const searchParams = useSearchParams();
  const rawTab = searchParams.get('tab');

  useEffect(() => {
    if (!rawTab) return;
    onInitialTab(resolveInitialDetailTab(rawTab));
  }, [rawTab, onInitialTab]);

  return null;
}

export function OrganizationDetailsLiveView({ organizationId }: LiveViewProps) {
  const [activeTab, setActiveTab] = useState<OrganizationDetailTabId>('overview');
  const [isLifecycleModalOpen, setIsLifecycleModalOpen] = useState(false);
  const [isAddCampusModalOpen, setIsAddCampusModalOpen] = useState(false);
  const [registrationModalMode, setRegistrationModalMode] = useState<
    'upsert' | 'decide' | null
  >(null);
  const [invitationModal, setInvitationModal] = useState<{
    mode: 'resend' | 'revoke';
    invitation: OrganizationOwnerInvitationItem | null;
  } | null>(null);
  const [previewInvalidation, setPreviewInvalidation] = useState<{
    evaluatedAt: string;
    reason: string;
  } | null>(null);
  const [actionSuccessMessage, setActionSuccessMessage] = useState<string | null>(
    null
  );

  const details = usePlatformOrganizationDetails(organizationId, activeTab);
  const dryRun = useProvisioningDryRun(organizationId);
  const {
    isValidId,
    permissions,
    coreStatus,
    organization: org,
    coreError,
    isRefreshing,
    lastLoadedAt,
    refreshAll,
    retryCore,
    subscription,
    plansStatus,
    retryPlans,
    invoices,
    provisioning,
    provisioningLatestJob,
    provisioningPage,
    setProvisioningPage,
    lifecycleEvents,
    ownerInvitations,
    registrationReview,
    supportTickets,
    exceptions,
    approvals,
    auditLogs,
  } = details;
  const markPreviewStale = (reason: string) => {
    if (dryRun.result) {
      setPreviewInvalidation({
        evaluatedAt: dryRun.result.evaluatedAt,
        reason,
      });
    }
  };
  const execution = useProvisioningExecution({
    organizationId,
    previewResult: dryRun.result,
    provisioningHistory: provisioning.data,
    isHistoryLoaded: provisioning.status === 'ready',
    onHistoryRefresh: provisioning.retry,
  });

  const campusColumns: Column<OrganizationDetailCampusItem>[] = useMemo(
    () => [
      {
        key: 'name',
        header: 'Campus',
        className: 'min-w-[200px]',
        render: (c) => (
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-semibold text-foreground text-xs">{c.name}</span>
              {c.isMainCampus && (
                <Badge variant="info" size="sm">
                  Main
                </Badge>
              )}
              {c.isSatellite && !c.isMainCampus && (
                <Badge variant="neutral" size="sm">
                  Satellite
                </Badge>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground font-mono">
              Code: {c.code}
              {c.typeLabel ? ` • ${c.typeLabel}` : ''}
            </p>
            {c.description && (
              <p className="text-[11px] text-muted-foreground max-w-xs">
                {c.description}
              </p>
            )}
            {c.educationalLevels.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {c.educationalLevels.map((lvl) => (
                  <span
                    key={lvl}
                    className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-mono text-muted-foreground border border-border/60"
                  >
                    {lvl}
                  </span>
                ))}
              </div>
            )}
            {(c.statusReason || c.closureType || c.effectiveClosureDate) && (
              <p className="text-[10px] text-amber-700 dark:text-amber-300">
                {[
                  c.statusReason ? `Reason: ${c.statusReason}` : null,
                  c.closureType ? `Closure: ${c.closureType.replace(/_/g, ' ')}` : null,
                  c.effectiveClosureDate
                    ? `Effective: ${formatDate(c.effectiveClosureDate)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' • ')}
              </p>
            )}
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        render: (c) => <Badge status={c.status} dot size="sm" />,
      },
      {
        key: 'location',
        header: 'Location',
        className: 'min-w-[180px]',
        render: (c) => (
          <div className="text-xs space-y-0.5">
            <p className="text-foreground">{c.addressLabel ?? '—'}</p>
            {(c.timezone || c.currencyCode) && (
              <p className="text-[11px] text-muted-foreground font-mono">
                {[c.currencyCode, c.timezone].filter(Boolean).join(' • ')}
              </p>
            )}
          </div>
        ),
      },
      {
        key: 'contact',
        header: 'Contact',
        className: 'min-w-[160px]',
        render: (c) => (
          <div className="text-[11px] space-y-0.5 font-mono text-muted-foreground">
            <p className="truncate">{c.contactEmail ?? '—'}</p>
            {c.contactPhone && <p>{c.contactPhone}</p>}
          </div>
        ),
      },
      {
        key: 'capacity',
        header: 'Capacity',
        render: (c) => (
          <span className="text-xs text-foreground font-mono">
            {c.capacity !== null ? c.capacity.toLocaleString() : '—'}
          </span>
        ),
      },
      {
        key: 'openingDate',
        header: 'Opening Date',
        className: 'whitespace-nowrap',
        render: (c) => (
          <span className="text-xs text-muted-foreground font-mono">
            {c.openingDate ? formatDate(c.openingDate) : '—'}
          </span>
        ),
      },
    ],
    []
  );

  const invoiceColumns: Column<OrganizationInvoiceItem>[] = useMemo(
    () => [
      {
        key: 'invoiceNumber',
        header: 'Invoice #',
        render: (inv) => (
          <span className="font-semibold text-foreground font-mono text-xs">
            {inv.invoiceNumber}
          </span>
        ),
      },
      {
        key: 'period',
        header: 'Billing Period',
        className: 'whitespace-nowrap',
        render: (inv) => (
          <span className="text-muted-foreground font-mono text-[11px]">
            {formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}
          </span>
        ),
      },
      {
        key: 'dueAt',
        header: 'Due Date',
        className: 'whitespace-nowrap',
        render: (inv) => (
          <span className="text-muted-foreground font-mono text-xs">
            {formatDate(inv.dueAt)}
          </span>
        ),
      },
      {
        key: 'total',
        header: 'Total',
        render: (inv) => (
          <span className="font-bold text-foreground font-mono text-xs">
            {inv.totalFormatted}
          </span>
        ),
      },
      {
        key: 'paid',
        header: 'Amount Paid',
        render: (inv) => (
          <span className="text-foreground font-mono text-xs">
            {inv.amountPaidFormatted}
          </span>
        ),
      },
      {
        key: 'balance',
        header: 'Balance Due',
        render: (inv) => (
          <span
            className={`text-xs font-bold font-mono ${
              inv.balanceDueMinor > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-muted-foreground'
            }`}
          >
            {inv.balanceDueFormatted}
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        render: (inv) => (
          <div className="space-y-0.5">
            <Badge status={inv.status} size="sm" />
            {inv.paidAt ? (
              <p className="text-[10px] text-muted-foreground font-mono">
                Paid {formatDate(inv.paidAt)}
              </p>
            ) : inv.issuedAt ? (
              <p className="text-[10px] text-muted-foreground font-mono">
                Issued {formatDate(inv.issuedAt)}
              </p>
            ) : null}
          </div>
        ),
      },
    ],
    []
  );

  const invitationColumns: Column<OrganizationOwnerInvitationItem>[] = useMemo(
    () => [
      {
        key: 'id',
        header: 'Invitation ID',
        className: 'min-w-[140px]',
        render: (inv) => (
          <span
            className="font-mono text-[11px] text-muted-foreground break-all"
            title={inv.id}
          >
            {inv.id}
          </span>
        ),
      },
      {
        key: 'invitedEmail',
        header: 'Invited Email',
        render: (inv) => (
          <span className="font-mono text-xs text-foreground">
            {inv.invitedEmail}
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        render: (inv) => (
          <div className="space-y-0.5">
            {inv.isKnownStatus ? (
              <Badge status={inv.status} size="sm" />
            ) : (
              <Badge variant="neutral" size="sm">
                {inv.status.toUpperCase()} (Unrecognized)
              </Badge>
            )}
            {inv.isExpiredByTime && (
              <p className="text-[10px] text-amber-700 dark:text-amber-300">
                Past expiry timestamp
              </p>
            )}
          </div>
        ),
      },
      {
        key: 'resendCount',
        header: 'Resends',
        render: (inv) => (
          <span className="font-mono text-xs text-muted-foreground">
            {inv.resendCount}
          </span>
        ),
      },
      {
        key: 'lastSentAt',
        header: 'Last Sent',
        className: 'whitespace-nowrap',
        render: (inv) => (
          <span className="font-mono text-xs text-muted-foreground">
            {formatDate(inv.lastSentAt, true)}
          </span>
        ),
      },
      {
        key: 'expiresAt',
        header: 'Expires',
        className: 'whitespace-nowrap',
        render: (inv) => (
          <span className="font-mono text-xs text-muted-foreground">
            {formatDate(inv.expiresAt, true)}
          </span>
        ),
      },
      {
        key: 'lifecycle',
        header: 'Outcome',
        className: 'min-w-[160px]',
        render: (inv) => {
          if (inv.acceptedAt) {
            return (
              <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                Accepted {formatDate(inv.acceptedAt, true)}
              </span>
            );
          }
          if (inv.revokedAt) {
            return (
              <div className="space-y-0.5 text-[11px]">
                <span className="font-mono text-rose-600 dark:text-rose-400">
                  Revoked {formatDate(inv.revokedAt, true)}
                </span>
                {inv.revocationReason && (
                  <p className="text-muted-foreground">{inv.revocationReason}</p>
                )}
              </div>
            );
          }
          return <span className="text-xs text-muted-foreground">—</span>;
        },
      },
      ...(permissions.canManageLifecycle
        ? [
            {
              key: 'actions',
              header: 'Actions',
              align: 'right' as const,
              className: 'whitespace-nowrap',
              render: (inv: OrganizationOwnerInvitationItem) => {
                if (!inv.canResend && !inv.canRevoke) {
                  return (
                    <span className="text-[11px] text-muted-foreground">
                      No actions
                    </span>
                  );
                }
                return (
                  <div className="inline-flex items-center justify-end gap-1.5">
                    {inv.canResend && (
                      <button
                        type="button"
                        onClick={() => {
                          setActionSuccessMessage(null);
                          setInvitationModal({ mode: 'resend', invitation: inv });
                        }}
                        data-testid={`resend-invitation-${inv.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-card text-foreground text-[11px] font-semibold hover:bg-muted transition-colors cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        Resend
                      </button>
                    )}
                    {inv.canRevoke && (
                      <button
                        type="button"
                        onClick={() => {
                          setActionSuccessMessage(null);
                          setInvitationModal({ mode: 'revoke', invitation: inv });
                        }}
                        data-testid={`revoke-invitation-${inv.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-200 dark:border-rose-900 bg-rose-50/60 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-[11px] font-semibold hover:bg-rose-100 dark:hover:bg-rose-900/40 transition-colors cursor-pointer"
                      >
                        <Ban className="w-3 h-3" />
                        Revoke
                      </button>
                    )}
                  </div>
                );
              },
            },
          ]
        : []),
    ],
    [permissions.canManageLifecycle]
  );

  const tabSyncNode = (
    <Suspense fallback={null}>
      <OrganizationDetailsTabSync onInitialTab={setActiveTab} />
    </Suspense>
  );

  // Invalid organization identifier (fails before any backend request)
  if (!isValidId) {
    return (
      <div className="space-y-6">
        {tabSyncNode}
        <PageHeader
          title="Invalid Organization Identifier"
          description="Organization detail pages require a valid canonical organization UUID."
          backUrl="/organizations"
        />
        <EmptyState
          icon={<AlertCircle className="w-10 h-10 text-muted-foreground" />}
          title="Organization Record Not Found"
          description={`"${details.organizationId || 'Empty identifier'}" is not a valid organization UUID, so no backend lookup was performed.`}
          action={
            <Link
              href="/organizations"
              className="px-4 py-2 bg-primary text-primary-foreground font-semibold text-xs rounded-lg hover:bg-primary/90 transition-colors"
            >
              Back to Organizations Directory
            </Link>
          }
        />
      </div>
    );
  }

  // Initial loading state
  if (coreStatus === 'idle' || coreStatus === 'loading') {
    return (
      <div
        className="space-y-6"
        role="status"
        aria-busy="true"
        aria-label="Loading organization details"
      >
        {tabSyncNode}
        <PageHeader
          title="Organization Details"
          description="Loading read-only organization record from the platform backend..."
          backUrl="/organizations"
        />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    );
  }

  // Forbidden state (missing organizations.read or backend 403)
  if (coreStatus === 'forbidden') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Access Denied"
          description="You do not have permission to view this organization record."
          backUrl="/organizations"
        />
        <EmptyState
          icon={<Lock className="w-10 h-10 text-muted-foreground" />}
          title="Insufficient Permission"
          description={
            coreError?.message ||
            'Your platform role does not include the organizations.read permission required to inspect organization details.'
          }
          action={
            <Link
              href="/organizations"
              className="px-4 py-2 bg-primary text-primary-foreground font-semibold text-xs rounded-lg hover:bg-primary/90 transition-colors"
            >
              Back to Organizations Directory
            </Link>
          }
        />
      </div>
    );
  }

  // Not found state (backend 404)
  if (coreStatus === 'not_found' || (coreStatus === 'ready' && !org)) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Organization Not Found"
          description="The requested organization could not be located."
          backUrl="/organizations"
        />
        <EmptyState
          icon={<Building2 className="w-10 h-10 text-muted-foreground" />}
          title="Organization Record Not Found"
          description={
            coreError?.message ||
            'No school organization exists with this identifier, or it is no longer accessible.'
          }
          action={
            <Link
              href="/organizations"
              className="px-4 py-2 bg-primary text-primary-foreground font-semibold text-xs rounded-lg hover:bg-primary/90 transition-colors"
            >
              Back to Organizations Directory
            </Link>
          }
        />
      </div>
    );
  }

  // Core error or invalid response (502 / 5xx / network)
  if (coreStatus === 'error' || !org) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Organization Details Unavailable"
          description="Unable to retrieve organization details from the platform service."
          backUrl="/organizations"
        />
        <AlertBanner
          variant="error"
          title={coreError?.title || 'Platform Request Failed'}
          action={
            <div className="flex items-center gap-2 flex-wrap">
              {coreError?.retryable !== false && (
                <SectionRetryButton onClick={retryCore} />
              )}
              <Link
                href="/organizations"
                className="px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted transition-colors"
              >
                Back to Directory
              </Link>
            </div>
          }
        >
          <p>
            {coreError?.message ||
              'An unexpected error occurred while loading this organization.'}
          </p>
        </AlertBanner>
      </div>
    );
  }

  const displayHost = org.customDomain || org.subdomain || org.slug;
  const subData = subscription.data;
  const provLatest = provisioningLatestJob;
  const previewEvaluatedMs = dryRun.result
    ? Date.parse(dryRun.result.evaluatedAt)
    : NaN;
  const orgUpdatedMs = org.timestamps.updatedAt
    ? Date.parse(org.timestamps.updatedAt)
    : NaN;
  const previewStaleReason = dryRun.result
    ? previewInvalidation &&
      previewInvalidation.evaluatedAt === dryRun.result.evaluatedAt
      ? previewInvalidation.reason
      : !Number.isNaN(previewEvaluatedMs) &&
          !Number.isNaN(orgUpdatedMs) &&
          orgUpdatedMs > previewEvaluatedMs
        ? 'The organization record was updated after this readiness preview was evaluated.'
        : null
    : null;
  const latestOwnerInvitation = ownerInvitations.data[0] ?? null;
  const canIssueNewOwnerInvitation =
    permissions.canManageLifecycle &&
    ownerInvitations.status === 'ready' &&
    !ownerInvitations.data.some(
      (i) => i.status === 'accepted' || i.status === 'pending'
    );
  const storedOnboardingPercent = org.onboarding.completionPercent;
  const onboardingBadgePercent =
    storedOnboardingPercent ?? org.readiness.completionPercent;
  const onboardingBadgeTitle =
    storedOnboardingPercent !== null
      ? 'Stored onboarding completion percentage'
      : 'Computed server-side activation readiness percentage';

  const supportOpsCount =
    supportTickets.status === 'ready' || exceptions.status === 'ready'
      ? (supportTickets.status === 'ready' ? supportTickets.data.length : 0) +
        (exceptions.status === 'ready' ? exceptions.data.length : 0)
      : undefined;

  const approvalsCount =
    approvals.status === 'ready' ? approvals.data.length : undefined;

  const activityCount =
    lifecycleEvents.status === 'ready' || auditLogs.status === 'ready'
      ? (lifecycleEvents.status === 'ready' ? lifecycleEvents.data.length : 0) +
        (auditLogs.status === 'ready' ? auditLogs.data.length : 0)
      : undefined;

  const primaryWebsiteUrl = org.contact.websiteUrl;
  const allowedLifecycleTransitions = getAllowedLifecycleTransitions(
    org.lifecycleStatus
  );
  const existingRegistrationChecklist = registrationReview.data
    ? Object.fromEntries(
        registrationReview.data.checklistEntries.map((entry) => [
          entry.key,
          entry.checked,
        ])
      )
    : undefined;

  return (
    <div className="space-y-6">
      {tabSyncNode}

      <PageHeader
        title={org.name}
        description={`Organization Code: ${org.code}${displayHost ? ` • Host: ${displayHost}` : ''}`}
        backUrl="/organizations"
        badge={<Badge status={org.lifecycleStatus} dot size="md" />}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {permissions.canManageLifecycle &&
              allowedLifecycleTransitions.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setActionSuccessMessage(null);
                    setIsLifecycleModalOpen(true);
                  }}
                  data-testid="open-lifecycle-modal-btn"
                  className="px-3 py-2 text-xs font-semibold rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Activity className="w-3.5 h-3.5" />
                  Transition Lifecycle
                </button>
              )}
            <button
              type="button"
              onClick={refreshAll}
              disabled={isRefreshing}
              aria-busy={isRefreshing}
              className="px-3 py-2 text-xs font-semibold rounded-lg border border-border bg-card text-foreground hover:bg-muted flex items-center gap-1.5 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              />
              {isRefreshing ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        }
      />

      {actionSuccessMessage && (
        <AlertBanner variant="info" title="Change Confirmed">
          <p>{actionSuccessMessage}</p>
        </AlertBanner>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {permissions.canReadBilling && subData?.effectiveStatus && (
            <Badge status={subData.effectiveStatus} size="sm">
              Sub: {subData.effectiveStatus.replace(/_/g, ' ')}
            </Badge>
          )}
          {org.onboardingStatus && (
            <Badge
              status={org.onboardingStatus}
              size="sm"
              title={onboardingBadgeTitle}
            >
              Onboarding:{' '}
              {onboardingBadgePercent !== null
                ? `${onboardingBadgePercent}%`
                : org.onboardingStatus.replace(/_/g, ' ')}
            </Badge>
          )}
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-muted font-medium text-muted-foreground border border-border">
            {org.campuses.length}{' '}
            {org.campuses.length === 1 ? 'Campus' : 'Campuses'}
          </span>
          {provLatest && (
            <Badge status={provLatest.status} size="sm">
              Provisioning: {provLatest.status.replace(/_/g, ' ')}
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span className="font-mono break-all">ID: {org.id}</span>
          {lastLoadedAt && (
            <span>Last synced: {formatDate(lastLoadedAt, true)}</span>
          )}
        </div>
      </div>

      {/* Tabs Bar */}
      <Tabs
        activeTab={activeTab}
        onChange={(tabId) => setActiveTab(tabId as OrganizationDetailTabId)}
        tabs={[
          {
            id: 'overview',
            label: 'Overview',
            icon: <Building2 className="w-3.5 h-3.5" />,
          },
          {
            id: 'campuses',
            label: 'Campuses & Branches',
            icon: <Building className="w-3.5 h-3.5" />,
            count: org.campuses.length,
          },
          {
            id: 'readiness',
            label: 'Readiness & Provisioning',
            icon: <Server className="w-3.5 h-3.5" />,
          },
          {
            id: 'profile',
            label: 'Organization Profile',
            icon: <FileText className="w-3.5 h-3.5" />,
          },
          {
            id: 'subscription',
            label: 'Subscription & Billing',
            icon: <CreditCard className="w-3.5 h-3.5" />,
          },
          {
            id: 'entitlements',
            label: 'Feature Entitlements',
            icon: <Sparkles className="w-3.5 h-3.5" />,
          },
          {
            id: 'technical',
            label: 'Technical & Quotas',
            icon: <Sliders className="w-3.5 h-3.5" />,
          },
          {
            id: 'onboarding',
            label: 'Onboarding Checklist',
            icon: <CheckCircle className="w-3.5 h-3.5" />,
          },
          {
            id: 'support_ops',
            label: 'Support & Issues',
            icon: <LifeBuoy className="w-3.5 h-3.5" />,
            count: supportOpsCount,
          },
          {
            id: 'tasks_approvals',
            label: 'Tasks & Approvals',
            icon: <CheckSquare className="w-3.5 h-3.5" />,
            count: approvalsCount,
          },
          {
            id: 'activity',
            label: 'Activity History',
            icon: <Activity className="w-3.5 h-3.5" />,
            count: activityCount,
          },
        ]}
      />

      {/* Tab 1: Overview */}
      {activeTab === 'overview' && (
        <section
          role="tabpanel"
          aria-label="Overview"
          className="space-y-6"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* Identity & Classification Card */}
            <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
              <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground border-b border-border/50 pb-2">
                Identity &amp; Classification
              </h3>
              <div className="space-y-2.5">
                {org.legalName && (
                  <DetailField label="Legal Name" value={org.legalName} />
                )}
                <DetailField
                  label="Institution Type"
                  value={org.institutionTypeLabel}
                />
                <DetailField label="Ownership" value={org.ownershipTypeLabel} />
                <DetailField
                  label="Primary Subdomain / Slug"
                  value={org.subdomain || org.slug}
                  mono
                />
                <DetailField
                  label="Custom Domain"
                  value={org.customDomain}
                  mono
                />
                {primaryWebsiteUrl && (
                  <DetailField
                    label="Website"
                    value={
                      <a
                        href={primaryWebsiteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline break-all"
                      >
                        {primaryWebsiteUrl}
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    }
                  />
                )}
                <DetailField
                  label="Registered Since"
                  value={
                    org.timestamps.createdAt
                      ? formatDate(org.timestamps.createdAt)
                      : null
                  }
                  mono
                />
              </div>
            </div>

            {/* Primary Administrator / Owner Card */}
            <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
              <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground border-b border-border/50 pb-2">
                Primary Administrator &amp; Contact
              </h3>
              <div className="space-y-2.5">
                {org.primaryAdmin ? (
                  <>
                    <DetailField
                      label="Full Name"
                      value={org.primaryAdmin.displayName}
                    />
                    <DetailField
                      label="Role / Title"
                      value={org.primaryAdmin.title || org.primaryAdmin.roleLabel}
                    />
                    <DetailField
                      label="Admin Email"
                      value={org.primaryAdmin.email}
                      mono
                    />
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No active owner or primary administrator assigned.
                  </p>
                )}
                <div className="pt-2 border-t border-border/40 space-y-2">
                  <DetailField
                    label="Institutional Email"
                    value={org.contact.email}
                    mono
                  />
                  <DetailField
                    label="Institutional Phone"
                    value={org.contact.phone}
                    mono
                  />
                  <DetailField
                    label="Location"
                    value={
                      [org.location.city, org.location.stateOrProvince, org.location.country]
                        .filter(Boolean)
                        .join(', ') || null
                    }
                  />
                </div>
              </div>
            </div>

            {/* Current Subscription Summary Card */}
            <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-border/50 pb-2">
                <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground">
                  Current Subscription
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('subscription')}
                  className="text-xs text-primary hover:underline font-semibold cursor-pointer"
                >
                  Details
                </button>
              </div>
              {!permissions.canReadBilling ? (
                <div className="space-y-2 text-xs">
                  {org.planId && (
                    <DetailField label="Assigned Plan ID" value={org.planId} mono />
                  )}
                  <p className="text-muted-foreground flex items-start gap-1.5">
                    <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    Subscription details require the billing.subscriptions.read
                    permission.
                  </p>
                </div>
              ) : subscription.status === 'loading' ||
                subscription.status === 'idle' ? (
                <div className="space-y-2">
                  <LoadingSkeleton className="h-4 w-1/2" />
                  <LoadingSkeleton className="h-6 w-2/3" />
                  <LoadingSkeleton className="h-4 w-1/3" />
                </div>
              ) : subscription.status === 'error' ? (
                <div className="space-y-2 text-xs">
                  <p className="text-rose-600 dark:text-rose-400">
                    {subscription.error?.message ||
                      'Unable to load subscription details.'}
                  </p>
                  {subscription.error?.retryable !== false && (
                    <SectionRetryButton onClick={subscription.retry} />
                  )}
                </div>
              ) : subscription.status === 'forbidden' ? (
                <p className="text-xs text-muted-foreground">
                  Access restricted by backend authorization.
                </p>
              ) : (
                <div className="space-y-2.5">
                  <DetailField
                    label="Plan Tier"
                    value={
                      subData?.planName ||
                      subData?.planId ||
                      org.planId ||
                      null
                    }
                  />
                  {plansStatus === 'error' &&
                    (subData?.planId || org.planId) &&
                    !subData?.isPlanNameResolved && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-amber-700 dark:text-amber-300">
                        <span>Plan catalog lookup failed; showing plan ID.</span>
                        <button
                          type="button"
                          onClick={retryPlans}
                          className="underline font-semibold cursor-pointer shrink-0"
                        >
                          Retry
                        </button>
                      </div>
                    )}
                  <DetailField
                    label="Billing Cycle"
                    value={
                      subData?.billingCycleLabel
                        ? subData.unitPriceFormatted
                          ? `${subData.billingCycleLabel} (${subData.unitPriceFormatted})`
                          : subData.billingCycleLabel
                        : null
                    }
                  />
                  <div>
                    <span className="text-[11px] font-medium text-muted-foreground block">
                      Subscription Status
                    </span>
                    <div className="mt-1">
                      {subData?.effectiveStatus ? (
                        <Badge status={subData.effectiveStatus} size="sm" />
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          No subscription record
                        </span>
                      )}
                    </div>
                  </div>
                  <DetailField
                    label="Current Period Ends"
                    value={
                      subData?.currentPeriodEnd
                        ? formatDate(subData.currentPeriodEnd)
                        : null
                    }
                    mono
                  />
                </div>
              )}
            </div>
          </div>

          {/* Row 2: Campuses, Readiness, and Provisioning Summary Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* Campuses Summary Card */}
            <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-border/50 pb-2">
                <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground">
                  Campuses &amp; Branches
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('campuses')}
                  className="text-xs text-primary hover:underline font-semibold cursor-pointer"
                >
                  Inspect
                </button>
              </div>
              <div className="space-y-2.5">
                <DetailField
                  label="Registered Sites"
                  value={
                    <span className="font-bold text-base">
                      {org.campuses.length}{' '}
                      {org.campuses.length === 1 ? 'Campus' : 'Campuses'}
                    </span>
                  }
                />
                <DetailField
                  label="Main Campus Site"
                  value={
                    org.mainCampus
                      ? `${org.mainCampus.name} (${org.mainCampus.code})`
                      : 'None designated'
                  }
                />
                <DetailField
                  label="Allocated Quota"
                  value={
                    org.technical.maxCampuses !== null
                      ? `${org.campuses.length} of ${org.technical.maxCampuses} allowed`
                      : null
                  }
                />
              </div>
            </div>

            {/* Readiness Summary Card */}
            <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-border/50 pb-2">
                <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground">
                  Activation Readiness
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('readiness')}
                  className="text-xs text-primary hover:underline font-semibold cursor-pointer"
                >
                  Inspect
                </button>
              </div>
              <div className="space-y-2.5">
                <DetailField
                  label="Completeness Score"
                  value={
                    org.readiness.completionPercent !== null ? (
                      <span className="font-bold text-base">
                        {org.readiness.completionPercent}%
                      </span>
                    ) : null
                  }
                />
                <div>
                  <span className="text-[11px] font-medium text-muted-foreground block">
                    Activation Check
                  </span>
                  <div className="mt-1">
                    {org.readiness.available ? (
                      org.readiness.isReadyForActivation ? (
                        <Badge variant="success" size="sm">
                          Ready for Activation
                        </Badge>
                      ) : (
                        <Badge variant="warning" size="sm">
                          Prerequisites Incomplete
                        </Badge>
                      )
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </div>
                </div>
                <DetailField
                  label="Missing Required Items"
                  value={
                    org.readiness.available
                      ? String(org.readiness.missingRequiredItems.length)
                      : null
                  }
                />
              </div>
            </div>

            {/* Provisioning History Summary Card */}
            <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-border/50 pb-2">
                <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground">
                  Provisioning Status
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('readiness')}
                  className="text-xs text-primary hover:underline font-semibold cursor-pointer"
                >
                  History
                </button>
              </div>
              {provisioning.status === 'loading' ||
              provisioning.status === 'idle' ? (
                <div className="space-y-2">
                  <LoadingSkeleton className="h-5 w-1/2" />
                  <LoadingSkeleton className="h-4 w-2/3" />
                </div>
              ) : provisioning.status === 'error' ? (
                <div className="space-y-2 text-xs">
                  <p className="text-rose-600 dark:text-rose-400">
                    {provisioning.error?.message ||
                      'Unable to load provisioning status.'}
                  </p>
                  {provisioning.error?.retryable !== false && (
                    <SectionRetryButton onClick={provisioning.retry} />
                  )}
                </div>
              ) : !provLatest ? (
                <p className="text-xs text-muted-foreground">
                  No provisioning jobs recorded for this organization.
                </p>
              ) : (
                <div className="space-y-2.5">
                  <div>
                    <span className="text-[11px] font-medium text-muted-foreground block">
                      Latest Job Status
                    </span>
                    <div className="mt-1">
                      <Badge status={provLatest.status} size="sm" />
                    </div>
                  </div>
                  <DetailField
                    label="Stage Progress"
                    value={`${provLatest.currentStage} / ${provLatest.totalStages} (Attempt ${provLatest.attemptCount})`}
                    mono
                  />
                  <DetailField
                    label="Last Updated"
                    value={formatDate(
                      provLatest.completedAt || provLatest.createdAt,
                      true
                    )}
                    mono
                  />
                </div>
              )}
            </div>
          </div>

          {/* Lifecycle Reason Banner (only when returned by backend) */}
          {org.lifecycleReason && (
            <div className="p-4 bg-muted/40 rounded-xl border border-border text-xs space-y-1">
              <span className="font-semibold uppercase tracking-wider text-muted-foreground text-[10px]">
                Recorded Lifecycle Reason:
              </span>
              <p className="text-foreground/90 leading-relaxed">
                {org.lifecycleReason}
              </p>
            </div>
          )}

          {/* Lifecycle & Record Timestamps */}
          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-3">
            <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground border-b border-border/50 pb-2 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              Record &amp; Lifecycle Timestamps
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <DetailField
                label="Created At"
                value={
                  org.timestamps.createdAt
                    ? formatDate(org.timestamps.createdAt, true)
                    : null
                }
                mono
              />
              <DetailField
                label="Last Updated"
                value={
                  org.timestamps.updatedAt
                    ? formatDate(org.timestamps.updatedAt, true)
                    : null
                }
                mono
              />
              <DetailField
                label="Activated At"
                value={
                  org.timestamps.activatedAt
                    ? formatDate(org.timestamps.activatedAt, true)
                    : null
                }
                mono
              />
              <DetailField
                label="Suspended At"
                value={
                  org.timestamps.suspendedAt
                    ? formatDate(org.timestamps.suspendedAt, true)
                    : null
                }
                mono
              />
              {org.timestamps.cancellationRequestedAt && (
                <DetailField
                  label="Cancellation Requested"
                  value={formatDate(org.timestamps.cancellationRequestedAt, true)}
                  mono
                />
              )}
              {org.timestamps.cancellationEffectiveAt && (
                <DetailField
                  label="Cancellation Effective"
                  value={formatDate(org.timestamps.cancellationEffectiveAt, true)}
                  mono
                />
              )}
              {org.timestamps.cancelledAt && (
                <DetailField
                  label="Cancelled At"
                  value={formatDate(org.timestamps.cancelledAt, true)}
                  mono
                />
              )}
              {org.timestamps.archivedAt && (
                <DetailField
                  label="Archived At"
                  value={formatDate(org.timestamps.archivedAt, true)}
                  mono
                />
              )}
              {org.timestamps.closedAt && (
                <DetailField
                  label="Closed At"
                  value={formatDate(org.timestamps.closedAt, true)}
                  mono
                />
              )}
            </div>
          </div>
        </section>
      )}

      {/* Tab 2: Campuses & Branches (Read-Only) */}
      {activeTab === 'campuses' && (
        <section
          role="tabpanel"
          aria-label="Campuses and Branches"
          className="space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold text-sm text-foreground">
                Registered Campuses &amp; Branches
              </h3>
              <p className="text-xs text-muted-foreground">
                Campus topology returned by the platform organization details
                endpoint. New campuses are validated against plan quotas server-side.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
              {org.technical.maxCampuses !== null && (
                <span className="text-xs font-mono text-muted-foreground bg-muted px-2.5 py-1 rounded-lg border border-border">
                  Quota: {org.campuses.length} / {org.technical.maxCampuses}
                </span>
              )}
              {permissions.canManageCampuses && (
                <button
                  type="button"
                  onClick={() => {
                    setActionSuccessMessage(null);
                    setIsAddCampusModalOpen(true);
                  }}
                  data-testid="open-add-campus-modal-btn"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Campus
                </button>
              )}
            </div>
          </div>

          <DataTable
            columns={campusColumns}
            data={org.campuses}
            keyExtractor={(c) => c.id}
            emptyMessage="No campuses have been registered for this organization."
          />
        </section>
      )}

      {/* Tab 3: Readiness & Provisioning */}
      {activeTab === 'readiness' && (
        <section
          role="tabpanel"
          aria-label="Readiness and Provisioning"
          className="space-y-5"
        >
          <AlertBanner variant="info" title="Provisioning Readiness &amp; Controlled Execution">
            The snapshot below is sourced directly from{' '}
            <code className="font-mono">
              GET /api/platform/v1/organizations/{'{organizationId}'}
            </code>
            . The read-only 8-stage preview uses the Phase 87I dry-run endpoint,
            and real tenant provisioning is kept strictly separate behind its
            own permission gate, confirmation dialog, and idempotency controls.
          </AlertBanner>

          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-3">
              <div>
                <h3 className="font-semibold text-sm text-foreground">
                  Activation Readiness Snapshot
                </h3>
                <p className="text-xs text-muted-foreground">
                  Computed server-side from organization, profile, campus,
                  educational-level, and administrator records.
                </p>
              </div>
              {org.readiness.available && (
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      org.readiness.isReadyForActivation ? 'success' : 'warning'
                    }
                    size="md"
                  >
                    {org.readiness.isReadyForActivation
                      ? 'Ready for Activation'
                      : 'Incomplete'}
                  </Badge>
                  <span className="text-lg font-extrabold text-foreground font-mono">
                    {org.readiness.completionPercent}%
                  </span>
                </div>
              )}
            </div>

            {!org.readiness.available ? (
              <p className="text-xs text-muted-foreground">
                Readiness metadata was not included in the response.
              </p>
            ) : org.readiness.missingRequiredItems.length === 0 ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <CheckCircle className="w-4 h-4 shrink-0" />
                No missing required items reported.
              </p>
            ) : (
              <ul className="space-y-2 text-xs">
                {org.readiness.missingRequiredItems.map((item, idx) => (
                  <li
                    key={`${idx}-${item}`}
                    className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50/40 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <ProvisioningDryRunPanelView
            organizationId={org.id}
            organizationName={org.name}
            state={dryRun}
            staleReason={previewStaleReason}
          />

          <ProvisioningExecutionPanelView
            organizationId={org.id}
            organizationName={org.name}
            persistedPlanId={subData?.planId ?? org.planId ?? null}
            persistedPlanName={subData?.planName ?? null}
            previewResult={dryRun.result}
            previewStaleReason={previewStaleReason}
            state={execution}
          />

          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-3">
              <div>
                <h3 className="font-semibold text-sm text-foreground">
                  Provisioning Jobs &amp; Stage Logs
                </h3>
                <p className="text-xs text-muted-foreground">
                  Read-only history from{' '}
                  <code className="font-mono">
                    GET /api/platform/v1/tenants/{'{tenantId}'}/provisioning
                  </code>
                  . Responsible operator ID is not returned by this endpoint.
                </p>
              </div>
              <SectionRetryButton onClick={provisioning.retry} />
            </div>

            <SectionStatusGate
              state={provisioning}
              permissionLabel="organizations.read"
              loadingKind="compact"
              emptyDescription="No provisioning jobs have been executed for this organization."
              isEmpty={
                provisioning.status === 'ready' &&
                (!provisioning.data || provisioning.data.jobs.length === 0)
              }
            >
              {provisioning.data && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    {provisioning.data.jobs.map((job) => (
                      <div
                        key={job.id}
                        className="p-3.5 rounded-lg border border-border bg-muted/20 text-xs space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <div className="space-y-0.5 min-w-0">
                            <span className="font-mono font-bold text-foreground break-all block">
                              Job ID: {job.id}
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              Stage {job.currentStage} / {job.totalStages} • Attempts: {job.attemptCount}
                            </span>
                          </div>
                          <Badge status={job.status} size="sm" />
                        </div>
                        <p className="text-[11px] text-muted-foreground font-mono break-words">
                          Created: {formatDate(job.createdAt, true)}
                          {job.requestedPlanId
                            ? ` • Plan: ${job.requestedPlanId}`
                            : ''}
                          {job.startedAt
                            ? ` • Started: ${formatDate(job.startedAt, true)}`
                            : ''}
                          {job.completedAt
                            ? ` • Completed: ${formatDate(job.completedAt, true)}`
                            : ''}
                          {job.compensatedAt
                            ? ` • Compensated: ${formatDate(job.compensatedAt, true)}`
                            : ''}
                        </p>
                        {job.lastErrorMessage && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400">
                            {job.lastErrorCode
                              ? `[${job.lastErrorCode}] `
                              : ''}
                            {job.lastErrorMessage}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>

                  {provisioning.data.pagination &&
                    provisioning.data.pagination.totalPages > 1 && (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-border/50 text-xs">
                        <span className="text-muted-foreground font-mono">
                          Page {provisioning.data.pagination.page} of{' '}
                          {provisioning.data.pagination.totalPages} •{' '}
                          {provisioning.data.pagination.totalJobs} total{' '}
                          {provisioning.data.pagination.totalJobs === 1 ? 'job' : 'jobs'}
                        </span>
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setProvisioningPage(Math.max(1, provisioningPage - 1))
                            }
                            disabled={provisioningPage <= 1}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-card text-foreground font-semibold hover:bg-muted disabled:opacity-50 cursor-pointer"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                            Previous
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setProvisioningPage(provisioningPage + 1)
                            }
                            disabled={!provisioning.data.pagination.hasMore}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-card text-foreground font-semibold hover:bg-muted disabled:opacity-50 cursor-pointer"
                          >
                            Next
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                  {provisioning.data.stageLogs.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-border/50">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                        <h4 className="text-xs font-semibold text-foreground">
                          Stage Execution Logs
                        </h4>
                        {provisioning.data.pagination &&
                          provisioning.data.pagination.totalStageLogs >
                            provisioning.data.stageLogs.length && (
                            <span className="text-[11px] text-amber-700 dark:text-amber-300 font-mono">
                              Showing {provisioning.data.stageLogs.length} of{' '}
                              {provisioning.data.pagination.totalStageLogs} stage logs
                            </span>
                          )}
                      </div>
                      <div className="space-y-1.5 max-h-80 overflow-y-auto">
                        {provisioning.data.stageLogs.map((log) => (
                          <div
                            key={log.id}
                            className="p-2.5 rounded-lg border border-border/60 bg-background text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-mono font-semibold text-foreground">
                                  Stage {log.stageNumber}: {log.stageLabel}
                                </span>
                                <span className="text-[10px] text-muted-foreground font-mono">
                                  Job {log.jobId.slice(0, 8)} • Attempt {log.attemptNumber}
                                </span>
                                {log.compensationStatus &&
                                  log.compensationStatus !== 'NONE' && (
                                    <Badge variant="warning" size="sm">
                                      {log.compensationStatus}
                                    </Badge>
                                  )}
                              </div>
                              {log.errorMessage && (
                                <p className="text-[11px] text-rose-600 dark:text-rose-400">
                                  {log.errorMessage}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-[10px] font-mono text-muted-foreground">
                                {formatDate(log.executedAt, true)}
                              </span>
                              <Badge status={log.status} size="sm" />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </SectionStatusGate>
          </div>
        </section>
      )}

      {/* Tab 4: Organization Profile (Read-Only) */}
      {activeTab === 'profile' && (
        <section
          role="tabpanel"
          aria-label="Organization Profile"
          className="space-y-5"
        >
          <OrganizationProfileEditCard
            organization={org}
            canUpdate={permissions.canUpdateOrganizations}
            onUpdated={() => {
              markPreviewStale(
                'Organization profile metadata was updated after this preview ran.'
              );
              setActionSuccessMessage(
                'Organization profile metadata updated and refreshed.'
              );
              retryCore();
              if (permissions.canReadAuditLogs) auditLogs.retry();
            }}
          />

          <div className="bg-card text-card-foreground p-6 rounded-xl border border-border shadow-xs space-y-5">
            <div className="border-b border-border/50 pb-3">
              <h3 className="font-semibold text-sm text-foreground">
                Organization Identity &amp; Legal Profile
              </h3>
              <p className="text-xs text-muted-foreground">
                Institutional identity, contact, location, and governance metadata
                returned by the platform backend. Sensitive tax identifiers and raw
                internal metadata are intentionally omitted.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <DetailField label="Organization Name" value={org.name} />
              <DetailField label="Legal Entity Name" value={org.legalName} />
              <DetailField label="Display Name" value={org.displayName} />
              <DetailField label="Institution Type" value={org.institutionTypeLabel} />
              <DetailField label="Ownership Type" value={org.ownershipTypeLabel} />
              <DetailField
                label="Registration Status"
                value={org.profile.registrationStatusLabel}
              />
              <DetailField
                label="Education System Code"
                value={org.profile.educationSystemCode}
                mono
              />
              <DetailField
                label="Curriculum Framework"
                value={org.profile.curriculumFramework}
              />
              <DetailField
                label="Established Year"
                value={
                  org.profile.establishedYear !== null
                    ? String(org.profile.establishedYear)
                    : null
                }
                mono
              />
              <DetailField
                label="Accreditation Body"
                value={org.profile.accreditationBody}
              />
              <DetailField
                label="Accreditation Number"
                value={org.profile.accreditationNumber}
                mono
              />
              <DetailField
                label="Registration Number"
                value={org.profile.registrationNumber}
                mono
              />
              <DetailField
                label="Accreditation Valid Until"
                value={
                  org.profile.accreditationValidUntil
                    ? formatDate(org.profile.accreditationValidUntil)
                    : null
                }
                mono
              />
              <DetailField
                label="Active Educational Levels"
                value={
                  org.educationalLevelCount !== null
                    ? String(org.educationalLevelCount)
                    : null
                }
                mono
              />
              <DetailField
                label="Categories"
                value={
                  org.institutionCategories.length > 0
                    ? org.institutionCategories.join(', ')
                    : null
                }
              />
            </div>

            {org.profile.description && (
              <div className="pt-3 border-t border-border/40">
                <DetailField
                  label="Institution Description"
                  value={org.profile.description}
                />
              </div>
            )}
          </div>

          {/* Contact & Location */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
              <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground border-b border-border/50 pb-2 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5" />
                Contact Information
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <DetailField
                  label="Primary Email"
                  value={org.contact.email}
                  mono
                />
                <DetailField
                  label="Secondary Email"
                  value={org.contact.secondaryEmail}
                  mono
                />
                <DetailField
                  label="Primary Phone"
                  value={org.contact.phone}
                  mono
                />
                <DetailField
                  label="Alternative Phone"
                  value={org.contact.alternativePhone}
                  mono
                />
                <DetailField
                  label="Official Contact Person"
                  value={org.contact.officialContactName}
                />
                <DetailField
                  label="Official Contact Title"
                  value={org.contact.officialContactTitle}
                />
                <DetailField
                  label="Official Contact Email"
                  value={org.contact.officialContactEmail}
                  mono
                />
                <DetailField
                  label="Official Contact Phone"
                  value={org.contact.officialContactPhone}
                  mono
                />
                <DetailField
                  label="Public Support Email"
                  value={org.contact.publicSupportEmail}
                  mono
                />
                <DetailField
                  label="Public Support Phone"
                  value={org.contact.publicSupportPhone}
                  mono
                />
                <DetailField
                  label="Website"
                  className="sm:col-span-2"
                  value={
                    primaryWebsiteUrl ? (
                      <a
                        href={primaryWebsiteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline break-all"
                      >
                        {primaryWebsiteUrl}
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ) : null
                  }
                />
              </div>
            </div>

            <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
              <h3 className="font-semibold text-xs tracking-wider uppercase text-muted-foreground border-b border-border/50 pb-2 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5" />
                Location &amp; Branding Summary
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <DetailField
                  label="Address"
                  className="sm:col-span-2"
                  value={org.location.formattedAddress}
                />
                <DetailField label="City" value={org.location.city} />
                <DetailField
                  label="State / Province"
                  value={org.location.stateOrProvince}
                />
                <DetailField label="Postal Code" value={org.location.postalCode} mono />
                <DetailField label="Country (ISO-2)" value={org.location.country} mono />
                <DetailField
                  label="Official Motto"
                  value={org.profile.officialMotto}
                />
                <DetailField
                  label="Public Tagline"
                  value={org.profile.publicTagline}
                />
                {(org.profile.primaryBrandColor ||
                  org.profile.secondaryBrandColor) && (
                  <DetailField
                    label="Brand Colors"
                    value={
                      <div className="flex items-center gap-3 flex-wrap">
                        {org.profile.primaryBrandColor && (
                          <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                            <span
                              className="w-3 h-3 rounded-sm border border-border shrink-0"
                              style={{
                                backgroundColor: org.profile.primaryBrandColor,
                              }}
                              aria-hidden="true"
                            />
                            {org.profile.primaryBrandColor}
                          </span>
                        )}
                        {org.profile.secondaryBrandColor && (
                          <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                            <span
                              className="w-3 h-3 rounded-sm border border-border shrink-0"
                              style={{
                                backgroundColor:
                                  org.profile.secondaryBrandColor,
                              }}
                              aria-hidden="true"
                            />
                            {org.profile.secondaryBrandColor}
                          </span>
                        )}
                      </div>
                    }
                  />
                )}
                <DetailField
                  label="Profile Completed"
                  value={
                    org.profile.profileCompletedAt
                      ? formatDate(org.profile.profileCompletedAt, true)
                      : null
                  }
                  mono
                />
                <DetailField
                  label="Public Profile"
                  value={
                    org.profile.isPublicProfileEnabled === null
                      ? null
                      : org.profile.isPublicProfileEnabled
                        ? 'Enabled'
                        : 'Disabled'
                  }
                />
              </div>
            </div>
          </div>

          {/* Organization Administrators */}
          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-3">
            <h3 className="font-semibold text-sm text-foreground flex items-center gap-2 border-b border-border/50 pb-2.5">
              <UserCheck className="w-4 h-4 text-primary" />
              Assigned Organization Administrators
            </h3>
            {org.admins.length === 0 ? (
              <p className="text-xs text-muted-foreground py-3">
                No active administrators are assigned to this organization.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {org.admins.map((admin) => (
                  <div
                    key={admin.id}
                    className="p-3 rounded-lg border border-border bg-muted/20 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-foreground">
                          {admin.displayName || admin.email || 'Administrator'}
                        </span>
                        {admin.isPrimary && (
                          <Badge variant="info" size="sm">
                            Primary
                          </Badge>
                        )}
                      </div>
                      <Badge status={admin.status} size="sm" />
                    </div>
                    <p className="text-muted-foreground">
                      {admin.title || admin.roleLabel}
                      {admin.campusName ? ` • ${admin.campusName}` : ''}
                      {admin.unitName ? ` • ${admin.unitName}` : ''}
                    </p>
                    {admin.email && (
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {admin.email}
                      </p>
                    )}
                    {(admin.assignedAt || admin.startDate || admin.endDate) && (
                      <p className="font-mono text-[10px] text-muted-foreground/80">
                        {[
                          admin.assignedAt
                            ? `Assigned ${formatDate(admin.assignedAt)}`
                            : null,
                          admin.startDate
                            ? `Start ${formatDate(admin.startDate)}`
                            : null,
                          admin.endDate
                            ? `End ${formatDate(admin.endDate)}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' • ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Owner Invitations */}
          <div
            id="owner-invitations-section"
            className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-2.5">
              <div>
                <h3 className="font-semibold text-sm text-foreground">
                  Owner Invitations
                </h3>
                <p className="text-xs text-muted-foreground">
                  Invitation tokens and activation links are never exposed.
                  Resending generates a replacement invitation and supersedes any
                  pending invite; email delivery status is not confirmed by the
                  resend endpoint.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap shrink-0">
                {canIssueNewOwnerInvitation && (
                  <button
                    type="button"
                    onClick={() => {
                      setActionSuccessMessage(null);
                      setInvitationModal({ mode: 'resend', invitation: null });
                    }}
                    data-testid="issue-owner-invitation-btn"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Issue Owner Invitation
                  </button>
                )}
                <SectionRetryButton onClick={ownerInvitations.retry} />
              </div>
            </div>
            <SectionStatusGate
              state={ownerInvitations}
              permissionLabel="organizations.read"
              loadingKind="table"
              emptyDescription="No owner invitations have been issued for this organization."
              isEmpty={
                ownerInvitations.status === 'ready' &&
                ownerInvitations.data.length === 0
              }
            >
              <DataTable
                columns={invitationColumns}
                data={ownerInvitations.data}
                keyExtractor={(inv) => inv.id}
                emptyMessage="No owner invitations found."
              />
            </SectionStatusGate>
          </div>
        </section>
      )}

      {/* Tab 5: Subscription & Billing (Read-Only, Permission-Gated) */}
      {activeTab === 'subscription' && (
        <section
          role="tabpanel"
          aria-label="Subscription and Billing"
          className="space-y-6"
        >
          <SectionStatusGate
            state={subscription}
            permissionLabel="billing.subscriptions.read"
            loadingKind="cards"
          >
            {subData && (
              <div className="space-y-5">
                <div className="bg-card text-card-foreground p-6 rounded-xl border border-border shadow-xs space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-3">
                    <div>
                      <h3 className="font-semibold text-sm text-foreground">
                        Assigned Subscription Plan
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Authoritative commercial profile and subscription state.
                        Open Subscription Management for lifecycle, add-on, and
                        usage controls.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {subData.effectiveStatus ? (
                        <Badge status={subData.effectiveStatus} dot size="md" />
                      ) : (
                        <Badge variant="neutral" size="sm">
                          No Subscription Record
                        </Badge>
                      )}
                      <Link
                        href={`/organizations/${encodeURIComponent(org.id)}/subscription`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted text-foreground text-xs font-semibold transition-colors"
                      >
                        Open Subscription Workspace →
                      </Link>
                    </div>
                  </div>

                  {!subData.hasSubscriptionRecord && !subData.hasCommercialProfile ? (
                    <p className="text-xs text-muted-foreground py-2">
                      This organization does not have a subscription record yet.
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <DetailField
                        label="Plan"
                        value={subData.planName || subData.planId}
                      />
                      <DetailField
                        label="Plan Version"
                        value={
                          subData.planVersion !== null
                            ? `v${subData.planVersion}`
                            : null
                        }
                        mono
                      />
                      <DetailField
                        label="Billing Cycle"
                        value={subData.billingCycleLabel}
                      />
                      <DetailField
                        label="Unit Price"
                        value={subData.unitPriceFormatted}
                        mono
                      />
                      <DetailField
                        label="Current Period Start"
                        value={
                          subData.currentPeriodStart
                            ? formatDate(subData.currentPeriodStart)
                            : null
                        }
                        mono
                      />
                      <DetailField
                        label="Current Period End"
                        value={
                          subData.currentPeriodEnd
                            ? formatDate(subData.currentPeriodEnd)
                            : null
                        }
                        mono
                      />
                      <DetailField
                        label="Trial Ends"
                        value={
                          subData.trialEndsAt
                            ? formatDate(subData.trialEndsAt)
                            : null
                        }
                        mono
                      />
                      <DetailField
                        label="Auto-Renew"
                        value={
                          subData.autoRenew === null
                            ? null
                            : subData.autoRenew
                              ? 'Enabled'
                              : 'Disabled'
                        }
                      />
                      <DetailField
                        label="Billing Email"
                        value={subData.billingEmail}
                        mono
                      />
                      <DetailField
                        label="Payment Failures"
                        value={
                          subData.paymentFailureCount !== null
                            ? String(subData.paymentFailureCount)
                            : null
                        }
                        mono
                      />
                      <DetailField
                        label="Grace Ends"
                        value={
                          subData.graceEndsAt
                            ? formatDate(subData.graceEndsAt)
                            : null
                        }
                        mono
                      />
                      <DetailField
                        label="Cancel at Period End"
                        value={
                          subData.cancelAtPeriodEnd === null
                            ? null
                            : subData.cancelAtPeriodEnd
                              ? 'Yes'
                              : 'No'
                        }
                      />
                      <DetailField
                        label="Tax Exempt"
                        value={
                          subData.taxExempt === null
                            ? null
                            : subData.taxExempt
                              ? 'Yes'
                              : 'No'
                        }
                      />
                      {subData.lastPaymentFailedAt && (
                        <DetailField
                          label="Last Payment Failed"
                          value={formatDate(subData.lastPaymentFailedAt, true)}
                          mono
                        />
                      )}
                      {subData.suspendedAt && (
                        <DetailField
                          label="Suspended At"
                          value={formatDate(subData.suspendedAt, true)}
                          mono
                        />
                      )}
                      {subData.cancellationRequestedAt && (
                        <DetailField
                          label="Cancellation Requested"
                          value={formatDate(subData.cancellationRequestedAt, true)}
                          mono
                        />
                      )}
                      {subData.cancelledAt && (
                        <DetailField
                          label="Cancelled At"
                          value={formatDate(subData.cancelledAt, true)}
                          mono
                        />
                      )}
                      {subData.cancellationReason && (
                        <DetailField
                          label="Cancellation Reason"
                          value={subData.cancellationReason}
                          className="col-span-2 md:col-span-4"
                        />
                      )}
                    </div>
                  )}

                  {plansStatus === 'error' &&
                    subData.planId &&
                    !subData.isPlanNameResolved && (
                      <AlertBanner
                        variant="warning"
                        title="Plan Catalogue Unavailable"
                        action={<SectionRetryButton onClick={retryPlans} />}
                      >
                        Unable to resolve plan display names and resource limits
                        from <code className="font-mono">GET /plans</code>; the
                        assigned plan ID is shown directly.
                      </AlertBanner>
                    )}

                  {subData.planLimits && (
                    <div className="pt-3 border-t border-border/40">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-2.5">
                        Plan Resource Limits
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <DetailField
                          label="Max Students"
                          value={
                            subData.planLimits.maxStudents !== null
                              ? subData.planLimits.maxStudents.toLocaleString()
                              : null
                          }
                          mono
                        />
                        <DetailField
                          label="Max Users / Staff"
                          value={
                            subData.planLimits.maxUsers !== null
                              ? subData.planLimits.maxUsers.toLocaleString()
                              : null
                          }
                          mono
                        />
                        <DetailField
                          label="Max Campuses"
                          value={
                            subData.planLimits.maxCampuses !== null
                              ? subData.planLimits.maxCampuses.toLocaleString()
                              : null
                          }
                          mono
                        />
                        <DetailField
                          label="Max Storage"
                          value={
                            subData.planLimits.maxStorageGb !== null
                              ? `${subData.planLimits.maxStorageGb} GB`
                              : null
                          }
                          mono
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Add-ons */}
                {subData.addons.length > 0 && (
                  <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-3">
                    <h3 className="font-semibold text-sm text-foreground border-b border-border/50 pb-2">
                      Assigned Add-ons
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {subData.addons.map((addon) => (
                        <div
                          key={addon.id}
                          className="p-3 rounded-lg border border-border bg-muted/20 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">
                              {addon.name}
                            </span>
                            <Badge status={addon.status} size="sm" />
                          </div>
                          <p className="text-[11px] font-mono text-muted-foreground">
                            Code: {addon.code} • Qty: {addon.quantity} •{' '}
                            {addon.priceFormatted}
                            {addon.billingCycleLabel
                              ? ` / ${addon.billingCycleLabel}`
                              : ''}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Recent Subscription History */}
                <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-3">
                  <h3 className="font-semibold text-sm text-foreground border-b border-border/50 pb-2">
                    Recent Subscription History
                  </h3>
                  {subData.recentHistory.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-3">
                      No subscription lifecycle events recorded.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {subData.recentHistory.map((item) => (
                        <div
                          key={item.id}
                          className="p-3 rounded-lg border border-border/60 bg-muted/20 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="font-semibold text-foreground">
                              {item.eventLabel}
                            </span>
                            <span className="text-[10px] font-mono text-muted-foreground">
                              {formatDate(item.createdAt, true)}
                            </span>
                          </div>
                          {(item.previousStatus || item.newStatus || item.previousPlanId || item.newPlanId) && (
                            <p className="text-[11px] font-mono text-muted-foreground">
                              {item.previousStatus || item.newStatus
                                ? `Status: ${item.previousStatus ?? '—'} → ${item.newStatus ?? '—'}`
                                : ''}
                              {(item.previousStatus || item.newStatus) &&
                              (item.previousPlanId || item.newPlanId)
                                ? ' • '
                                : ''}
                              {item.previousPlanId || item.newPlanId
                                ? `Plan: ${item.previousPlanId ?? '—'} → ${item.newPlanId ?? '—'}`
                                : ''}
                            </p>
                          )}
                          {item.reason && (
                            <p className="text-muted-foreground">{item.reason}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </SectionStatusGate>

          {/* Invoices */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="font-semibold text-sm text-foreground">
                Invoice History
              </h3>
              {invoices.truncated && (
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  Showing the most recent {invoices.data.length} invoices (backend
                  list endpoint does not return total count metadata).
                </span>
              )}
            </div>
            <SectionStatusGate
              state={invoices}
              permissionLabel="billing.subscriptions.read"
              loadingKind="table"
              emptyDescription="No billing invoices have been issued for this organization."
            >
              <DataTable
                columns={invoiceColumns}
                data={invoices.data}
                keyExtractor={(inv) => inv.id}
                emptyMessage="No billing invoices have been issued for this organization."
              />
            </SectionStatusGate>
          </div>
        </section>
      )}

      {/* Tab 6: Feature Entitlements (Read-Only Live View — SA-06) */}
      {activeTab === 'entitlements' && (
        <section
          role="tabpanel"
          aria-label="Feature Entitlements"
          className="space-y-4"
        >
          <TenantEntitlementsLivePanel tenantId={org.id} />
        </section>
      )}

      {/* Tab 7: Technical & Quotas (Read-Only) */}
      {activeTab === 'technical' && (
        <section
          role="tabpanel"
          aria-label="Technical and Quotas"
          className="space-y-4"
        >
          <div className="bg-card text-card-foreground p-6 rounded-xl border border-border shadow-xs space-y-4">
            <div className="border-b border-border/50 pb-3">
              <h3 className="font-semibold text-sm text-foreground">
                Tenant Technical Configuration &amp; Quotas
              </h3>
              <p className="text-xs text-muted-foreground">
                Routing, regional localization, and allocated resource bounds
                returned by the platform backend. Raw metadata blobs and
                credentials are intentionally excluded.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="p-3.5 bg-muted/30 rounded-lg border border-border/50">
                <DetailField
                  label="Primary Subdomain"
                  value={org.technical.subdomain}
                  mono
                />
              </div>
              <div className="p-3.5 bg-muted/30 rounded-lg border border-border/50">
                <DetailField label="Slug" value={org.technical.slug} mono />
              </div>
              <div className="p-3.5 bg-muted/30 rounded-lg border border-border/50">
                <DetailField
                  label="Custom Domain Mapping"
                  value={org.technical.customDomain || 'None configured'}
                  mono={Boolean(org.technical.customDomain)}
                />
              </div>
              <div className="p-3.5 bg-muted/30 rounded-lg border border-border/50">
                <DetailField
                  label="System Timezone"
                  value={org.technical.timezone}
                  mono
                />
              </div>
              <div className="p-3.5 bg-muted/30 rounded-lg border border-border/50">
                <DetailField
                  label="Base Ledger Currency"
                  value={org.technical.currency}
                  mono
                />
              </div>
              <div className="p-3.5 bg-muted/30 rounded-lg border border-border/50">
                <DetailField label="Locale" value={org.technical.locale} mono />
              </div>
              <div className="p-3.5 bg-muted/30 rounded-lg border border-border/50">
                <DetailField
                  label="Country (ISO-2)"
                  value={org.technical.country}
                  mono
                />
              </div>
              <div className="p-3.5 bg-muted/30 rounded-lg border border-border/50">
                <DetailField
                  label="Max Campuses Allocated"
                  value={
                    org.technical.maxCampuses !== null
                      ? String(org.technical.maxCampuses)
                      : null
                  }
                  mono
                />
              </div>
              <div className="p-3.5 bg-muted/30 rounded-lg border border-border/50">
                <DetailField
                  label="Storage Quota"
                  value={org.technical.storageQuotaLabel}
                  mono
                />
              </div>
              <div className="p-3.5 bg-muted/30 rounded-lg border border-border/50">
                <DetailField
                  label="Official Language"
                  value={org.profile.officialLanguage}
                  mono
                />
              </div>
              <div className="p-3.5 bg-muted/30 rounded-lg border border-border/50 md:col-span-2">
                <DetailField
                  label="Additional Languages"
                  value={
                    org.profile.additionalLanguages.length > 0
                      ? org.profile.additionalLanguages.join(', ')
                      : null
                  }
                  mono={org.profile.additionalLanguages.length > 0}
                />
              </div>
            </div>

            <p className="text-[11px] text-muted-foreground pt-2 border-t border-border/40">
              Note: <code className="font-mono">academicYearStartMonth</code>{' '}
              is stored in tenant-scoped{' '}
              <code className="font-mono">organization_settings</code> and is
              not returned by{' '}
              <code className="font-mono">
                GET /api/platform/v1/organizations/{'{organizationId}'}
              </code>
              .
            </p>
          </div>
        </section>
      )}

      {/* Tab 8: Onboarding Progress */}
      {activeTab === 'onboarding' && (
        <section
          role="tabpanel"
          aria-label="Onboarding Checklist"
          className="space-y-5"
        >
          {/* Distinct Onboarding & Lifecycle Status Breakdown */}
          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-3">
              <div>
                <h3 className="font-semibold text-sm text-foreground">
                  Tenant Onboarding &amp; Activation Status Breakdown
                </h3>
                <p className="text-xs text-muted-foreground">
                  Each milestone is tracked independently by the backend.
                  Registration approval, local provisioning completion, and owner
                  invitation acceptance do <strong>not</strong> automatically
                  activate the organization.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('readiness')}
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground text-[11px] font-semibold hover:bg-muted transition-colors cursor-pointer"
                >
                  Open Provisioning
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground text-[11px] font-semibold hover:bg-muted transition-colors cursor-pointer"
                >
                  Manage Invitations
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg border border-border/60 bg-muted/20 space-y-1.5">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Tenant Lifecycle
                </span>
                <Badge status={org.lifecycleStatus} dot size="sm" />
                <p className="text-[10px] text-muted-foreground">
                  Controls live tenant portal access (manual transition).
                </p>
              </div>
              <div className="p-3 rounded-lg border border-border/60 bg-muted/20 space-y-1.5">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Registration Review
                </span>
                {registrationReview.status === 'loading' ||
                registrationReview.status === 'idle' ? (
                  <LoadingSkeleton className="h-5 w-24" />
                ) : registrationReview.status === 'ready' &&
                  registrationReview.data ? (
                  <Badge status={registrationReview.data.status} size="sm" />
                ) : (
                  <span className="text-muted-foreground">
                    {registrationReview.status === 'error'
                      ? 'Unavailable'
                      : 'No review record'}
                  </span>
                )}
                <p className="text-[10px] text-muted-foreground">
                  Approval advances Draft/Pending to Onboarding, not Active.
                </p>
              </div>
              <div className="p-3 rounded-lg border border-border/60 bg-muted/20 space-y-1.5">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Local Provisioning
                </span>
                {provisioning.status === 'loading' ||
                provisioning.status === 'idle' ? (
                  <LoadingSkeleton className="h-5 w-24" />
                ) : provLatest ? (
                  <Badge status={provLatest.status} size="sm" />
                ) : (
                  <span className="text-muted-foreground">
                    {provisioning.status === 'error'
                      ? 'Unavailable'
                      : 'No job recorded'}
                  </span>
                )}
                <p className="text-[10px] text-muted-foreground">
                  8-stage DB setup. Completion never auto-activates.
                </p>
              </div>
              <div className="p-3 rounded-lg border border-border/60 bg-muted/20 space-y-1.5">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Owner Invitation
                </span>
                {ownerInvitations.status === 'loading' ||
                ownerInvitations.status === 'idle' ? (
                  <LoadingSkeleton className="h-5 w-24" />
                ) : latestOwnerInvitation ? (
                  latestOwnerInvitation.isKnownStatus ? (
                    <Badge status={latestOwnerInvitation.status} size="sm" />
                  ) : (
                    <Badge variant="neutral" size="sm">
                      {latestOwnerInvitation.status.toUpperCase()}
                    </Badge>
                  )
                ) : (
                  <span className="text-muted-foreground">
                    {ownerInvitations.status === 'error'
                      ? 'Unavailable'
                      : 'None issued'}
                  </span>
                )}
                <p className="text-[10px] text-muted-foreground">
                  Acceptance activates the owner account, not the tenant.
                </p>
              </div>
            </div>
          </div>

          <div className="bg-card text-card-foreground p-6 rounded-xl border border-border shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/50 pb-4">
              <div>
                <h3 className="font-semibold text-sm text-foreground">
                  Onboarding Progress State
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Canonical server-stored onboarding record. Onboarding
                  completion prepares readiness and never auto-activates an
                  organization.
                </p>
              </div>
              <div className="flex items-center gap-3">
                {org.onboardingStatus && (
                  <Badge status={org.onboardingStatus} size="md" />
                )}
                {(org.onboarding.completionPercent ??
                  org.readiness.completionPercent) !== null && (
                  <div className="text-right">
                    <span className="text-xl font-extrabold text-foreground font-mono block leading-none">
                      {org.onboarding.completionPercent ??
                        org.readiness.completionPercent}
                      %
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      {org.onboarding.completionPercent !== null
                        ? 'Stored state'
                        : 'Live readiness'}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {!org.onboarding.hasRecord ? (
              <p className="text-xs text-muted-foreground">
                No onboarding state record exists for this organization.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-muted/40 border border-border/50">
                    <DetailField
                      label="Current Step"
                      value={org.onboarding.currentStepKey}
                      mono
                    />
                  </div>
                  <div className="p-3 rounded-lg bg-muted/40 border border-border/50">
                    <DetailField
                      label="Completed Steps"
                      value={String(org.onboarding.completedSteps.length)}
                      mono
                    />
                  </div>
                  <div className="p-3 rounded-lg bg-muted/40 border border-border/50">
                    <DetailField
                      label="Skipped Steps"
                      value={String(org.onboarding.skippedSteps.length)}
                      mono
                    />
                  </div>
                  <div className="p-3 rounded-lg bg-muted/40 border border-border/50">
                    <DetailField
                      label="Ready for Activation"
                      value={
                        org.onboarding.isReadyForActivation === null
                          ? null
                          : org.onboarding.isReadyForActivation
                            ? 'Yes'
                            : 'No'
                      }
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-3.5 rounded-lg border border-border/60 bg-muted/20 space-y-2">
                    <h4 className="font-semibold text-foreground">
                      Completed Step Keys
                    </h4>
                    {org.onboarding.completedSteps.length === 0 ? (
                      <p className="text-muted-foreground">None recorded yet.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {org.onboarding.completedSteps.map((step) => (
                          <Badge key={step} variant="success" size="sm">
                            {step.replace(/_/g, ' ')}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="p-3.5 rounded-lg border border-border/60 bg-muted/20 space-y-2">
                    <h4 className="font-semibold text-foreground">
                      Skipped Optional Step Keys
                    </h4>
                    {org.onboarding.skippedSteps.length === 0 ? (
                      <p className="text-muted-foreground">None skipped.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {org.onboarding.skippedSteps.map((step) => (
                          <Badge key={step} variant="neutral" size="sm">
                            {step.replace(/_/g, ' ')}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {(org.onboarding.submittedForActivationAt ||
                  org.onboarding.lastReviewedAt ||
                  org.onboarding.submissionNotes) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border/40">
                    <DetailField
                      label="Submitted for Activation"
                      value={
                        org.onboarding.submittedForActivationAt
                          ? formatDate(org.onboarding.submittedForActivationAt, true)
                          : null
                      }
                      mono
                    />
                    <DetailField
                      label="Last Reviewed"
                      value={
                        org.onboarding.lastReviewedAt
                          ? formatDate(org.onboarding.lastReviewedAt, true)
                          : null
                      }
                      mono
                    />
                    {org.onboarding.submissionNotes && (
                      <DetailField
                        label="Submission Notes"
                        value={org.onboarding.submissionNotes}
                        className="sm:col-span-2"
                      />
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Registration Review Status */}
          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-2.5">
              <div>
                <h3 className="font-semibold text-sm text-foreground">
                  Registration Review Record
                </h3>
                <p className="text-xs text-muted-foreground">
                  Review status from{' '}
                  <code className="font-mono">
                    GET /api/platform/v1/registrations?tenantId=...
                  </code>
                  .
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {permissions.canCreateOrganizations && (
                  <button
                    type="button"
                    onClick={() => {
                      setActionSuccessMessage(null);
                      setRegistrationModalMode('upsert');
                    }}
                    data-testid="open-registration-checklist-btn"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background text-foreground text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    {registrationReview.data ? 'Update Checklist' : 'Start Review'}
                  </button>
                )}
                {permissions.canManageLifecycle && (
                  <button
                    type="button"
                    onClick={() => {
                      setActionSuccessMessage(null);
                      setRegistrationModalMode('decide');
                    }}
                    data-testid="open-registration-decide-btn"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors cursor-pointer"
                  >
                    <CheckCircle className="w-3.5 h-3.5" />
                    Record Decision
                  </button>
                )}
              </div>
            </div>
            <SectionStatusGate
              state={registrationReview}
              permissionLabel="organizations.read"
              loadingKind="compact"
              emptyDescription="No registration review record exists for this organization."
              isEmpty={
                registrationReview.status === 'ready' &&
                !registrationReview.data
              }
            >
              {registrationReview.data && (
                <div className="space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <Badge status={registrationReview.data.status} size="sm" />
                    <span className="font-mono text-[11px] text-muted-foreground">
                      Updated {formatDate(registrationReview.data.updatedAt, true)}
                    </span>
                  </div>
                  {registrationReview.data.checklistEntries.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {registrationReview.data.checklistEntries.map((entry) => (
                        <Badge
                          key={entry.key}
                          variant={entry.checked ? 'success' : 'neutral'}
                          size="sm"
                        >
                          {entry.checked ? '✓ ' : '○ '}
                          {entry.label}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {registrationReview.data.reviewedAt && (
                    <DetailField
                      label="Reviewed At"
                      value={formatDate(registrationReview.data.reviewedAt, true)}
                      mono
                    />
                  )}
                  {registrationReview.data.reviewNotes && (
                    <DetailField
                      label="Review Notes"
                      value={registrationReview.data.reviewNotes}
                    />
                  )}
                  {registrationReview.data.rejectionReason && (
                    <DetailField
                      label="Rejection Reason"
                      value={registrationReview.data.rejectionReason}
                    />
                  )}
                </div>
              )}
            </SectionStatusGate>
          </div>
        </section>
      )}

      {/* Tab 9: Support & Issues (Read-Only, Independently Permission-Gated) */}
      {activeTab === 'support_ops' && (
        <section
          role="tabpanel"
          aria-label="Support and Issues"
          className="space-y-5"
        >
          {/* Open Operational Exceptions */}
          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-2.5">
              <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-500" />
                Operational Issues &amp; Exceptions
              </h3>
              {exceptions.truncated && (
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  Showing up to {exceptions.data.length} most recent items.
                </span>
              )}
            </div>
            <SectionStatusGate
              state={exceptions}
              permissionLabel="operations.exceptions.read"
              loadingKind="compact"
              emptyDescription="No operational exceptions recorded for this organization."
              isEmpty={
                exceptions.status === 'ready' && exceptions.data.length === 0
              }
            >
              <div className="space-y-2">
                {exceptions.data.map((exc) => (
                  <div
                    key={exc.id}
                    className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-bold text-foreground">
                        {exc.exceptionCode}: {exc.title}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Badge status={exc.severity} size="sm">
                          {exc.severity}
                        </Badge>
                        <Badge status={exc.status} size="sm" />
                      </div>
                    </div>
                    {exc.description && (
                      <p className="text-muted-foreground">{exc.description}</p>
                    )}
                    <p className="text-[11px] text-muted-foreground font-mono">
                      Category: {exc.categoryLabel} • Updated{' '}
                      {formatDate(exc.updatedAt, true)}
                      {exc.slaDueAt
                        ? ` • SLA Due: ${formatDate(exc.slaDueAt, true)}`
                        : ''}
                      {exc.resolvedAt
                        ? ` • Resolved: ${formatDate(exc.resolvedAt, true)}`
                        : ''}
                    </p>
                  </div>
                ))}
              </div>
            </SectionStatusGate>
          </div>

          {/* Support Cases List */}
          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-2.5">
              <div>
                <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
                  <LifeBuoy className="w-4 h-4 text-primary" />
                  Support Cases
                </h3>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Summary fields only (private requester emails and message
                  bodies are omitted).
                </p>
              </div>
              {supportTickets.truncated && (
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  Showing up to {supportTickets.data.length} most recent cases.
                </span>
              )}
            </div>
            <SectionStatusGate
              state={supportTickets}
              permissionLabel="support.tickets.read"
              loadingKind="compact"
              emptyDescription="No support cases recorded for this organization."
              isEmpty={
                supportTickets.status === 'ready' &&
                supportTickets.data.length === 0
              }
            >
              <div className="space-y-2">
                {supportTickets.data.map((tck) => (
                  <div
                    key={tck.id}
                    className="p-3 rounded-lg border border-border bg-muted/20 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-foreground">
                          {tck.ticketNumber}
                        </span>
                        <Badge status={tck.status} size="sm" />
                        <span className="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                          {tck.priority}
                        </span>
                        <span className="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground border border-border/60">
                          Sev: {tck.severity}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          {tck.categoryLabel}
                        </span>
                      </div>
                      <p className="font-semibold text-foreground truncate">
                        {tck.subject}
                      </p>
                      <p className="text-[11px] text-muted-foreground font-mono">
                        Updated {formatDate(tck.updatedAt, true)}
                        {tck.assignedShortId
                          ? ` • Assignee: ${tck.assignedShortId}`
                          : ' • Unassigned'}
                        {tck.escalatedShortId
                          ? ` • Escalated: ${tck.escalatedShortId}`
                          : ''}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </SectionStatusGate>
          </div>
        </section>
      )}

      {/* Tab 10: Tasks & Approvals */}
      {activeTab === 'tasks_approvals' && (
        <section
          role="tabpanel"
          aria-label="Tasks and Approvals"
          className="grid grid-cols-1 md:grid-cols-2 gap-5"
        >
          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-3">
            <h3 className="font-semibold text-sm text-foreground border-b border-border/50 pb-2.5">
              Administrative &amp; Follow-Up Tasks
            </h3>
            <EmptyState
              icon={<CheckSquare className="w-8 h-8 text-muted-foreground" />}
              title="Tasks Unavailable"
              description="No backend endpoint exists for organization-level administrative or customer-success tasks. Mock task records are never shown in live mode."
            />
          </div>

          <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-border/50 pb-2.5">
              <h3 className="font-semibold text-sm text-foreground">
                Controlled Approval History
              </h3>
              {approvals.truncated && (
                <span className="text-[10px] text-amber-700 dark:text-amber-300">
                  Showing up to {approvals.data.length} records.
                </span>
              )}
            </div>
            <SectionStatusGate
              state={approvals}
              permissionLabel="operations.approvals.read"
              loadingKind="compact"
              emptyDescription="No approval requests linked to this organization."
              isEmpty={
                approvals.status === 'ready' && approvals.data.length === 0
              }
            >
              <div className="space-y-2.5">
                {approvals.data.map((apr) => (
                  <div
                    key={apr.id}
                    className="p-3 rounded-lg border border-border bg-muted/20 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-semibold text-foreground">
                        {apr.title}
                      </span>
                      <Badge status={apr.status} size="sm" />
                    </div>
                    <p className="text-muted-foreground">{apr.summary}</p>
                    <p className="text-[10px] font-mono text-muted-foreground">
                      {apr.categoryLabel} • Priority: {apr.priority}
                      {apr.requiresDualApproval
                        ? ` • Approvals: ${apr.approvalsCount}/${apr.requiredApprovalsCount}`
                        : ''}
                      {apr.requestedByShortId
                        ? ` • Req: ${apr.requestedByShortId}`
                        : ''}
                      {apr.slaDueAt
                        ? ` • SLA: ${formatDate(apr.slaDueAt, true)}`
                        : ''}
                      {apr.resolvedAt
                        ? ` • Resolved: ${formatDate(apr.resolvedAt, true)}`
                        : ''}
                    </p>
                  </div>
                ))}
              </div>
            </SectionStatusGate>
          </div>
        </section>
      )}

      {/* Tab 11: Activity History (Lifecycle Events + Audit Logs) */}
      {activeTab === 'activity' && (
        <section
          role="tabpanel"
          aria-label="Activity History"
          className="space-y-5"
        >
          {/* Lifecycle Transition History */}
          <div className="bg-card text-card-foreground p-6 rounded-xl border border-border shadow-xs space-y-4">
            <div className="border-b border-border/50 pb-3">
              <h3 className="font-semibold text-sm text-foreground">
                Lifecycle Transition History
              </h3>
              <p className="text-xs text-muted-foreground">
                Recorded status transitions from{' '}
                <code className="font-mono">
                  GET /api/platform/v1/tenants/{'{tenantId}'}/lifecycle-events
                </code>
                .
              </p>
            </div>
            <SectionStatusGate
              state={lifecycleEvents}
              permissionLabel="organizations.read"
              loadingKind="compact"
              emptyDescription="No lifecycle transition events recorded for this organization."
              isEmpty={
                lifecycleEvents.status === 'ready' &&
                lifecycleEvents.data.length === 0
              }
            >
              <div className="space-y-2.5">
                {lifecycleEvents.data.map((evt) => (
                  <div
                    key={evt.id}
                    className="p-3 rounded-lg border border-border/60 bg-muted/20 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge status={evt.fromStatus} size="sm" />
                        <span className="text-muted-foreground">→</span>
                        <Badge status={evt.toStatus} size="sm" />
                        {evt.hasApprovalReference && (
                          <Badge variant="info" size="sm">
                            Approval Linked
                          </Badge>
                        )}
                      </div>
                      <span className="text-[10px] text-muted-foreground font-mono">
                        {formatDate(evt.createdAt, true)}
                      </span>
                    </div>
                    <p className="text-foreground/90">{evt.reason}</p>
                    <p className="text-[10px] text-muted-foreground/80 font-mono">
                      Actor: {evt.actorShortId ?? 'System'}
                    </p>
                  </div>
                ))}
              </div>
            </SectionStatusGate>
          </div>

          {/* Platform Audit Logs (Privacy-Redacted) */}
          <div className="bg-card text-card-foreground p-6 rounded-xl border border-border shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-3">
              <div>
                <h3 className="font-semibold text-sm text-foreground">
                  Platform Audit Trail
                </h3>
                <p className="text-xs text-muted-foreground">
                  Redacted event summary (raw metadata, request IDs, and
                  network identifiers are intentionally omitted).
                </p>
              </div>
              {auditLogs.truncated && (
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  Showing up to {auditLogs.data.length} most recent events.
                </span>
              )}
              {permissions.canReadAuditLogs && (
                <Link
                  href={buildAuditLogsHref({ tenantId: org.id })}
                  className="text-xs font-semibold text-primary hover:underline whitespace-nowrap"
                >
                  Open Full Audit Logs
                </Link>
              )}
            </div>
            <SectionStatusGate
              state={auditLogs}
              permissionLabel="audit.logs.read"
              loadingKind="compact"
              emptyDescription="No audit records logged for this organization."
              isEmpty={
                auditLogs.status === 'ready' && auditLogs.data.length === 0
              }
            >
              <div className="space-y-2.5">
                {auditLogs.data.map((evt) => (
                  <div
                    key={evt.id}
                    className="p-3 rounded-lg border border-border/60 bg-muted/20 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-foreground">
                          {evt.actionLabel}
                        </span>
                        <Badge variant={evt.outcomeVariant} size="sm">
                          {evt.outcome}
                        </Badge>
                      </div>
                      <span className="text-[10px] text-muted-foreground font-mono">
                        {formatDate(evt.occurredAt, true)}
                      </span>
                    </div>
                    <p className="text-muted-foreground">
                      Resource: {evt.resourceLabel}
                    </p>
                    <p className="text-[10px] text-muted-foreground/80 font-mono">
                      Actor: {evt.actorLabel}
                    </p>
                  </div>
                ))}
              </div>
            </SectionStatusGate>
          </div>
        </section>
      )}

      {isLifecycleModalOpen && (
        <OrganizationLifecycleModal
          isOpen={true}
          organization={org}
          onClose={() => setIsLifecycleModalOpen(false)}
          onTransitioned={(confirmedStatus) => {
            markPreviewStale(
              `Organization lifecycle transitioned to ${confirmedStatus.replace(/_/g, ' ')} after this preview ran.`
            );
            setActionSuccessMessage(
              `Organization lifecycle transitioned to ${confirmedStatus.replace(/_/g, ' ')}.`
            );
            retryCore();
            lifecycleEvents.retry();
            if (permissions.canReadAuditLogs) auditLogs.retry();
          }}
        />
      )}

      {isAddCampusModalOpen && (
        <CreateCampusModal
          isOpen={true}
          organizationId={org.id}
          organizationName={org.name}
          hasMainCampus={Boolean(
            org.campuses.some(
              (c) => c.isMainCampus && c.status.toUpperCase() !== 'ARCHIVED'
            )
          )}
          defaultCountry={org.technical.country ?? org.location.country}
          defaultTimezone={org.technical.timezone}
          onClose={() => setIsAddCampusModalOpen(false)}
          onCreated={(campusName, campusCode) => {
            markPreviewStale(
              `Campus "${campusName}" (${campusCode}) was added after this preview ran.`
            );
            setActionSuccessMessage(
              `Campus "${campusName}" (${campusCode}) created and confirmed by the platform backend.`
            );
            retryCore();
            if (permissions.canReadAuditLogs) auditLogs.retry();
          }}
        />
      )}

      {registrationModalMode && (
        <RegistrationReviewModal
          isOpen={true}
          mode={registrationModalMode}
          tenantId={org.id}
          organizationName={org.name}
          organizationLifecycleStatus={org.lifecycleStatus}
          defaultSubmittedByEmail={org.contact.email}
          existingChecklist={existingRegistrationChecklist}
          existingReviewNotes={registrationReview.data?.reviewNotes}
          onClose={() => setRegistrationModalMode(null)}
          onSaved={(msg) => {
            markPreviewStale(
              'Registration review state changed after this preview ran.'
            );
            setActionSuccessMessage(msg);
            registrationReview.retry();
            retryCore();
            lifecycleEvents.retry();
            if (permissions.canReadAuditLogs) auditLogs.retry();
          }}
        />
      )}

      {invitationModal && (
        <OwnerInvitationActionModal
          isOpen={true}
          mode={invitationModal.mode}
          organizationId={org.id}
          organizationName={org.name}
          invitation={invitationModal.invitation}
          onClose={() => setInvitationModal(null)}
          onRefreshInvitations={() => {
            ownerInvitations.retry();
          }}
          onCompleted={(msg) => {
            markPreviewStale(
              'Owner invitation state changed after this preview ran.'
            );
            setActionSuccessMessage(msg);
            ownerInvitations.retry();
            retryCore();
            if (permissions.canReadAuditLogs) auditLogs.retry();
          }}
        />
      )}
    </div>
  );
}
