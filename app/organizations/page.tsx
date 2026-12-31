'use client';

import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usePlatformStore } from '@/components/providers/platformStoreCore';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { usePlatformOrganizationsDirectory } from '@/hooks/usePlatformOrganizationsDirectory';
import { getPlatformDataSourceMode } from '@/lib/api/dataSource';
import { PageHeader } from '@/components/layout/PageHeader';
import { DataTable, Column } from '@/components/ui/DataTable';
import { Badge } from '@/components/ui/Badge';
import { SearchFilterBar } from '@/components/ui/SearchFilterBar';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { EmptyState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Tabs } from '@/components/ui/Tabs';
import { OrganizationRegistrationReviewsPanel } from '@/components/organizations/OrganizationRegistrationReviewsPanel';
import { Organization, OrganizationLifecycleStatus } from '@/lib/types';
import { normalizeTenantLifecycleStatus } from '@/lib/lifecycle/canonical-lifecycle';
import {
  BACKEND_INSTITUTION_TYPE_FILTER_OPTIONS,
  BACKEND_LIFECYCLE_FILTER_OPTIONS,
  DIRECTORY_MAX_SEARCH_LENGTH,
  DIRECTORY_PAGE_SIZE_OPTIONS,
  type OrganizationDirectoryItem,
} from '@/lib/organizations/organizationsDirectoryMapper';
import { generateCsvContent, downloadCsvFile } from '@/lib/utils/csv-export';
import { formatDate } from '@/lib/utils/formatters';
import {
  UserPlus,
  AlertTriangle,
  CheckCircle,
  Eye,
  Download,
  Building2,
  RefreshCw,
  Lock,
} from 'lucide-react';

function OrganizationsDirectoryLiveView() {
  const router = useRouter();
  const [activeView, setActiveView] = useState<'directory' | 'registrations'>(
    'directory'
  );
  const directory = usePlatformOrganizationsDirectory();

  const {
    canReadOrganizations,
    canCreateOrganizations,
    searchInput,
    debouncedSearch,
    lifecycleStatus,
    institutionType,
    countryInput,
    countryFilterError,
    pageSize,
    items,
    meta,
    isInitialLoading,
    isFetching,
    isRefreshing,
    hasLoadedOnce,
    error,
    planLookupStatus,
    lastLoadedAt,
    emptyStateKind,
    hasActiveFilters,
    setSearchInput,
    clearSearch,
    setLifecycleStatus,
    setInstitutionType,
    setCountryInput,
    setPage,
    setPageSize,
    resetFilters,
    refresh,
  } = directory;

  const columns: Column<OrganizationDirectoryItem>[] = useMemo(
    () => [
      {
        key: 'organization',
        header: 'School Organization',
        className: 'min-w-[240px]',
        render: (org) => {
          const secondaryHost = org.customDomain || org.subdomain;
          return (
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-bold text-xs shrink-0 uppercase">
                {org.code.slice(0, 2)}
              </div>
              <div className="min-w-0">
                <Link
                  href={`/organizations/${encodeURIComponent(org.id)}`}
                  className="font-semibold text-foreground hover:text-primary hover:underline truncate block"
                >
                  {org.name}
                </Link>
                {org.legalName && (
                  <p className="text-[11px] text-muted-foreground truncate">
                    {org.legalName}
                  </p>
                )}
                <p className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-1.5 font-mono">
                  <span>Code: {org.code}</span>
                  <span>•</span>
                  <span className="truncate max-w-[180px]" title={secondaryHost}>
                    {secondaryHost}
                  </span>
                </p>
              </div>
            </div>
          );
        },
      },
      {
        key: 'institutionType',
        header: 'Type',
        className: 'min-w-[130px]',
        render: (org) => (
          <div className="flex flex-col gap-0.5 text-xs">
            <span className="font-medium text-foreground">
              {org.institutionTypeLabel ?? '—'}
            </span>
            {org.ownershipTypeLabel && (
              <span className="text-[11px] text-muted-foreground">
                {org.ownershipTypeLabel}
              </span>
            )}
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Lifecycle Status',
        className: 'whitespace-nowrap',
        render: (org) => <Badge status={org.lifecycleStatus} dot size="sm" />,
      },
      {
        key: 'onboarding',
        header: 'Onboarding',
        className: 'whitespace-nowrap',
        render: (org) =>
          org.onboardingStatus ? (
            <Badge status={org.onboardingStatus} size="sm" />
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          ),
      },
      {
        key: 'plan',
        header: 'Plan',
        className: 'min-w-[120px]',
        render: (org) => {
          if (!org.planId) {
            return (
              <span className="text-xs text-muted-foreground" title="No active subscription plan assigned">
                —
              </span>
            );
          }
          return (
            <span
              className={
                org.isPlanNameResolved
                  ? 'font-medium text-xs text-foreground'
                  : 'font-mono text-[11px] text-muted-foreground'
              }
              title={
                org.isPlanNameResolved
                  ? `Plan ID: ${org.planId}`
                  : 'Plan ID from organization record'
              }
            >
              {org.planLabel}
            </span>
          );
        },
      },
      {
        key: 'location',
        header: 'Location',
        className: 'min-w-[130px]',
        render: (org) => (
          <div className="flex flex-col gap-0.5 text-xs">
            <span className="text-foreground">
              {org.locationLabel ?? '—'}
            </span>
            {org.currency && (
              <span className="text-[10px] text-muted-foreground font-mono">
                {org.currency}
                {org.timezone ? ` • ${org.timezone}` : ''}
              </span>
            )}
          </div>
        ),
      },
      {
        key: 'createdAt',
        header: 'Created',
        className: 'whitespace-nowrap text-xs text-muted-foreground',
        render: (org) => (org.createdAt ? formatDate(org.createdAt) : '—'),
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        className: 'whitespace-nowrap',
        render: (org) => (
          <div
            className="flex items-center justify-end gap-1.5"
            onClick={(e) => e.stopPropagation()}
          >
            <Link
              href={`/organizations/${encodeURIComponent(org.id)}`}
              title={`Inspect ${org.name}`}
              aria-label={`Inspect ${org.name}`}
              className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <Eye className="w-3.5 h-3.5" />
            </Link>
          </div>
        ),
      },
    ],
    []
  );

  if (!canReadOrganizations) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="School Organization Management"
          description="Search, inspect, and navigate multi-tenant school organizations across the platform."
        />
        <EmptyState
          icon={<Lock className="w-8 h-8 text-muted-foreground" />}
          title="Access Restricted"
          description="Your platform role does not include the organizations.read permission required to view the Organizations Directory."
        />
      </div>
    );
  }

  const isHardErrorWithoutData = Boolean(error && items.length === 0);

  let emptyMessage = 'No school organizations have been registered yet.';
  let emptyAction: React.ReactNode = null;

  if (emptyStateKind === 'no_search_results') {
    emptyMessage = `No organizations matched "${debouncedSearch}". Search covers organization name, code, and slug.`;
    emptyAction = (
      <button
        type="button"
        onClick={clearSearch}
        className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-border bg-card text-foreground hover:bg-muted transition-colors"
      >
        Clear Search
      </button>
    );
  } else if (emptyStateKind === 'no_filter_results') {
    emptyMessage = 'No school organizations matched the selected filters.';
    emptyAction = (
      <button
        type="button"
        onClick={resetFilters}
        className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-border bg-card text-foreground hover:bg-muted transition-colors"
      >
        Reset Filters
      </button>
    );
  } else if (emptyStateKind === 'no_search_and_filter_results') {
    emptyMessage =
      'No school organizations matched your search query and selected filters.';
    emptyAction = (
      <button
        type="button"
        onClick={resetFilters}
        className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-border bg-card text-foreground hover:bg-muted transition-colors"
      >
        Reset Search &amp; Filters
      </button>
    );
  } else if (canCreateOrganizations) {
    emptyAction = (
      <Link
        href="/organizations/new"
        className="inline-flex items-center gap-2 px-3.5 py-2 bg-primary text-primary-foreground font-semibold text-xs rounded-lg hover:bg-primary/90 transition-colors"
      >
        <UserPlus className="w-3.5 h-3.5" />
        Onboard New School
      </Link>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="School Organization Management"
        description="Search, inspect, and navigate multi-tenant school organizations across the platform."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={refresh}
              disabled={isFetching}
              aria-label="Refresh organizations directory"
              className="inline-flex items-center gap-2 px-3 py-2 bg-card border border-border text-foreground hover:bg-muted disabled:opacity-60 font-semibold text-xs rounded-lg transition-colors shadow-2xs"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-muted-foreground ${
                  isRefreshing ? 'animate-spin' : ''
                }`}
              />
              {isRefreshing ? 'Refreshing...' : 'Refresh'}
            </button>
            {canCreateOrganizations && (
              <Link
                href="/organizations/new"
                className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground font-semibold text-xs rounded-lg hover:bg-primary/90 transition-colors shadow-xs"
              >
                <UserPlus className="w-4 h-4" />
                Onboard New School
              </Link>
            )}
          </div>
        }
      />

      <Tabs
        activeTab={activeView}
        onChange={(tabId) =>
          setActiveView(tabId as 'directory' | 'registrations')
        }
        tabs={[
          {
            id: 'directory',
            label: 'Organizations Directory',
            icon: <Building2 className="w-3.5 h-3.5" />,
            count: hasLoadedOnce && !error ? meta.total : undefined,
          },
          {
            id: 'registrations',
            label: 'Registration Reviews',
            icon: <CheckCircle className="w-3.5 h-3.5" />,
          },
        ]}
      />

      {activeView === 'registrations' ? (
        <OrganizationRegistrationReviewsPanel />
      ) : (
        <>
          {error && !isHardErrorWithoutData && (
        <AlertBanner
          variant={error.isForbidden ? 'warning' : 'error'}
          title={error.title}
          action={
            error.retryable ? (
              <button
                type="button"
                onClick={refresh}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border text-foreground text-xs font-semibold hover:bg-muted transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            ) : undefined
          }
        >
          {error.message}
        </AlertBanner>
      )}

      {/* Search & Backend-Supported Filters */}
      <div className="space-y-1.5">
        <SearchFilterBar
          searchQuery={searchInput}
          onSearchChange={setSearchInput}
          searchMaxLength={DIRECTORY_MAX_SEARCH_LENGTH}
          searchPlaceholder="Search by organization name, code, or slug..."
          hasActiveFilters={hasActiveFilters}
          resultCount={hasLoadedOnce && !error ? meta.total : undefined}
          onReset={resetFilters}
          filters={[
            {
              key: 'lifecycleStatus',
              label: 'Lifecycle Status',
              value: lifecycleStatus,
              onChange: setLifecycleStatus,
              options: BACKEND_LIFECYCLE_FILTER_OPTIONS,
            },
            {
              key: 'institutionType',
              label: 'Institution Type',
              value: institutionType,
              onChange: setInstitutionType,
              options: BACKEND_INSTITUTION_TYPE_FILTER_OPTIONS,
            },
          ]}
          actions={
            <input
              id="filter-country"
              type="text"
              inputMode="text"
              maxLength={2}
              value={countryInput}
              onChange={(e) => setCountryInput(e.target.value)}
              placeholder="Country (ISO-2)"
              aria-label="Filter by 2-letter ISO country code"
              aria-invalid={Boolean(countryFilterError)}
              className="w-36 px-3 py-2 bg-card text-foreground text-sm uppercase font-mono rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-primary/40 transition-colors placeholder:normal-case placeholder:font-sans placeholder:text-muted-foreground/70"
            />
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>
            Live directory data • Search matches name, code, and slug.
            {lastLoadedAt ? ` Synced ${formatDate(lastLoadedAt, true)}.` : ''}
          </span>
          {countryFilterError ? (
            <span role="alert" className="text-rose-600 dark:text-rose-400 font-medium">
              {countryFilterError}
            </span>
          ) : isRefreshing ? (
            <span className="font-medium text-foreground">Updating results...</span>
          ) : null}
        </div>
      </div>

      {/* Main Content */}
      {isHardErrorWithoutData && error ? (
        <EmptyState
          icon={
            error.isForbidden ? (
              <Lock className="w-8 h-8 text-amber-600 dark:text-amber-400" />
            ) : (
              <AlertTriangle className="w-8 h-8 text-rose-600 dark:text-rose-400" />
            )
          }
          title={error.title}
          description={error.message}
          action={
            error.retryable ? (
              <button
                type="button"
                onClick={refresh}
                className="inline-flex items-center gap-2 px-3.5 py-2 bg-card border border-border text-foreground hover:bg-muted font-semibold text-xs rounded-lg transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Loading Directory
              </button>
            ) : undefined
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={items}
          keyExtractor={(org) => org.id}
          isLoading={isInitialLoading}
          className={isRefreshing ? 'opacity-80 transition-opacity' : undefined}
          pagination={{
            page: meta.page,
            pageSize,
            total: meta.total,
            totalPages: meta.totalPages,
            hasNextPage: meta.hasNextPage,
            hasPrevPage: meta.hasPrevPage,
            pageSizeOptions: DIRECTORY_PAGE_SIZE_OPTIONS,
            onPageChange: setPage,
            onPageSizeChange: setPageSize,
            disabled: isFetching,
          }}
          onRowClick={(org) =>
            router.push(`/organizations/${encodeURIComponent(org.id)}`)
          }
          emptyMessage={emptyMessage}
          emptyAction={emptyAction}
        />
      )}

          {!isHardErrorWithoutData &&
            (planLookupStatus === 'forbidden' ||
              planLookupStatus === 'unavailable') && (
              <p className="text-[11px] text-muted-foreground">
                {planLookupStatus === 'forbidden'
                  ? 'Plan display names require billing.subscriptions.read; assigned plan IDs are shown directly.'
                  : 'Plan catalogue lookup is temporarily unavailable; assigned plan IDs are shown directly.'}
              </p>
            )}
        </>
      )}
    </div>
  );
}

/**
 * Explicit non-production mock/fixture directory preserved strictly for local
 * `NEXT_PUBLIC_DATA_SOURCE=mock` development. Production builds always render
 * `OrganizationsDirectoryLiveView`.
 */
function OrganizationsDirectoryMockView() {
  const router = useRouter();
  const { can } = usePlatformAuth();
  const canCreateOrg = can('organizations.create');
  const canManageLifecycle = can('organizations.lifecycle.manage');
  const canExportDirectory =
    can('platform.overview.export') || can('organizations.update');
  const {
    organizations,
    plans,
    campuses,
    evaluateOrganizationReadiness,
    setOrganizationStatus,
  } = usePlatformStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [planFilter, setPlanFilter] = useState('all');
  const [classificationFilter, setClassificationFilter] = useState('all');
  const [provisioningFilter, setProvisioningFilter] = useState('all');
  const [campusFilter, setCampusFilter] = useState('all');
  const [suspensionReason, setSuspensionReason] = useState('');

  const [confirmTarget, setConfirmTarget] = useState<{
    org: Organization;
    newStatus: OrganizationLifecycleStatus;
    actionLabel: string;
    variant: 'danger' | 'warning' | 'primary';
  } | null>(null);

  const filteredOrganizations = useMemo(() => {
    return organizations.filter((org) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matches =
          org.name.toLowerCase().includes(q) ||
          org.code.toLowerCase().includes(q) ||
          org.subdomain.toLowerCase().includes(q) ||
          org.contact.email.toLowerCase().includes(q) ||
          org.administrator.name.toLowerCase().includes(q);
        if (!matches) return false;
      }

      if (statusFilter !== 'all') {
        const normalizedOrg = normalizeTenantLifecycleStatus(org.status);
        const normalizedFilter = normalizeTenantLifecycleStatus(statusFilter);
        if (org.status !== statusFilter && normalizedOrg !== normalizedFilter) {
          return false;
        }
      }

      if (planFilter !== 'all' && org.planId !== planFilter) {
        return false;
      }

      if (
        classificationFilter !== 'all' &&
        org.classification !== classificationFilter
      ) {
        return false;
      }

      if (
        provisioningFilter !== 'all' &&
        (org.provisioningStatus || 'not_started') !== provisioningFilter
      ) {
        return false;
      }

      if (campusFilter !== 'all') {
        const count = campuses.filter((c) => c.organizationId === org.id).length;
        if (campusFilter === 'zero' && count !== 0) return false;
        if (campusFilter === 'single' && count !== 1) return false;
        if (campusFilter === 'multi' && count < 2) return false;
      }

      return true;
    });
  }, [
    organizations,
    campuses,
    searchQuery,
    statusFilter,
    planFilter,
    classificationFilter,
    provisioningFilter,
    campusFilter,
  ]);

  const handleResetFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setPlanFilter('all');
    setClassificationFilter('all');
    setProvisioningFilter('all');
    setCampusFilter('all');
  };

  const handleExportCsv = () => {
    const headers = [
      'Organization ID',
      'Code',
      'School Name',
      'Classification',
      'Lifecycle Status',
      'Onboarding Status',
      'Plan ID',
      'Subdomain',
      'Campuses Count',
      'Readiness Score (%)',
      'Readiness Blockers',
      'Provisioning Status',
      'Primary Admin Name',
      'Admin Email',
      'Admin Phone',
      'Contact Email',
      'Contact Phone',
      'City',
      'Country',
      'Estimated Students',
      'Estimated Staff',
      'Created At',
    ];

    const rows = filteredOrganizations.map((o) => {
      const orgCampuses = campuses.filter((c) => c.organizationId === o.id);
      const readiness = evaluateOrganizationReadiness(o.id);
      return [
        o.id,
        o.code,
        o.name,
        o.classification,
        o.status,
        o.onboardingStatus,
        o.planId,
        `${o.subdomain}.schoolsaas.internal`,
        orgCampuses.length,
        readiness ? `${readiness.score}%` : 'N/A',
        readiness?.hasBlockers ? 'Yes' : 'No',
        o.provisioningStatus || 'not_started',
        o.administrator.name,
        o.administrator.email,
        o.administrator.phone,
        o.contact.email,
        o.contact.phone,
        o.contact.city,
        o.contact.country,
        o.studentCountEstimate ?? '',
        o.staffCountEstimate ?? '',
        o.createdAt,
      ];
    });

    const csv = generateCsvContent(headers, rows);
    downloadCsvFile(
      `school-organizations-${new Date().toISOString().slice(0, 10)}.csv`,
      csv
    );
  };

  const handleConfirmAction = () => {
    if (!confirmTarget) return;
    const reason =
      confirmTarget.newStatus === 'suspended'
        ? suspensionReason
        : 'Super-admin lifecycle transition';
    setOrganizationStatus(confirmTarget.org.id, confirmTarget.newStatus, reason);
    setConfirmTarget(null);
    setSuspensionReason('');
  };

  const columns: Column<Organization>[] = [
    {
      key: 'organization',
      header: 'School Organization',
      render: (org) => (
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-bold text-xs shrink-0">
            {org.code.slice(0, 2)}
          </div>
          <div className="min-w-0">
            <Link
              href={`/organizations/${org.id}`}
              className="font-semibold text-foreground hover:text-primary hover:underline truncate block"
            >
              {org.name}
            </Link>
            <p className="text-[11px] text-muted-foreground flex items-center gap-1.5 font-mono">
              <span>Code: {org.code}</span>
              <span>•</span>
              <span>{org.subdomain}.schoolsaas.internal</span>
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'classification',
      header: 'Type',
      render: (org) => (
        <span className="capitalize text-xs font-medium text-muted-foreground">
          {org.classification.replace('_', ' ')}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (org) => <Badge status={org.status} dot size="sm" />,
    },
    {
      key: 'campuses',
      header: 'Campuses',
      render: (org) => {
        const orgCampuses = campuses.filter((c) => c.organizationId === org.id);
        const mainCampus = orgCampuses.find((c) => c.isMainCampus);
        return (
          <div className="flex flex-col text-xs">
            <span className="inline-flex items-center gap-1 font-semibold text-foreground">
              <Building2 className="w-3.5 h-3.5 text-muted-foreground" />
              {orgCampuses.length}{' '}
              {orgCampuses.length === 1 ? 'Campus' : 'Campuses'}
            </span>
            {mainCampus && (
              <span
                className="text-[10px] text-muted-foreground truncate max-w-[120px]"
                title={`Main: ${mainCampus.name}`}
              >
                Main: {mainCampus.name}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'plan',
      header: 'Plan Tier',
      render: (org) => {
        const plan = plans.find((p) => p.id === org.planId);
        return (
          <span className="font-medium text-xs text-foreground">
            {plan ? plan.name : 'Unknown Plan'}
          </span>
        );
      },
    },
    {
      key: 'readiness',
      header: 'Readiness',
      render: (org) => {
        const readiness = evaluateOrganizationReadiness(org.id);
        if (!readiness)
          return <span className="text-xs text-muted-foreground">—</span>;
        return (
          <div className="flex flex-col gap-0.5">
            <Badge
              variant={readiness.hasBlockers ? 'warning' : 'success'}
              size="sm"
            >
              {readiness.completedCount}/{readiness.totalCount} (
              {readiness.score}%)
            </Badge>
          </div>
        );
      },
    },
    {
      key: 'provisioning',
      header: 'Provisioning',
      render: (org) => {
        const status = org.provisioningStatus || 'not_started';
        const variant: 'success' | 'error' | 'info' | 'neutral' =
          status === 'simulated_complete'
            ? 'success'
            : status === 'simulated_failed'
              ? 'error'
              : status === 'simulated_in_progress'
                ? 'info'
                : 'neutral';
        return (
          <Badge variant={variant} size="sm">
            {status.replace(/_/g, ' ')}
          </Badge>
        );
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (org) => (
        <div
          className="flex items-center justify-end gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          <Link
            href={`/organizations/${org.id}`}
            title="Inspect Organization"
            className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            <Eye className="w-3.5 h-3.5" />
          </Link>

          {canManageLifecycle &&
            (normalizeTenantLifecycleStatus(org.status) ===
              'registration_pending' ||
            normalizeTenantLifecycleStatus(org.status) ===
              'awaiting_activation' ? (
              <button
                type="button"
                onClick={() =>
                  setConfirmTarget({
                    org,
                    newStatus: 'active',
                    actionLabel: 'Approve & Activate School',
                    variant: 'primary',
                  })
                }
                title="Activate Pending School"
                className="p-1.5 rounded-lg border border-primary/30 text-primary hover:bg-primary/10 transition-colors"
              >
                <CheckCircle className="w-3.5 h-3.5" />
              </button>
            ) : normalizeTenantLifecycleStatus(org.status) === 'active' ||
              normalizeTenantLifecycleStatus(org.status) === 'trial' ? (
              <button
                type="button"
                onClick={() =>
                  setConfirmTarget({
                    org,
                    newStatus: 'suspended',
                    actionLabel: 'Suspend School',
                    variant: 'danger',
                  })
                }
                title="Suspend School"
                className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950 transition-colors"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
              </button>
            ) : normalizeTenantLifecycleStatus(org.status) === 'suspended' ? (
              <button
                type="button"
                onClick={() =>
                  setConfirmTarget({
                    org,
                    newStatus: 'active',
                    actionLabel: 'Reactivate School',
                    variant: 'primary',
                  })
                }
                title="Reactivate School"
                className="p-1.5 rounded-lg border border-emerald-200 text-emerald-600 hover:bg-emerald-50 dark:border-emerald-900 dark:hover:bg-emerald-950 transition-colors"
              >
                <CheckCircle className="w-3.5 h-3.5" />
              </button>
            ) : null)}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="School Organization Management"
        description="Search, inspect, and administer multi-tenant school organizations across the SaaS platform."
        actions={
          <div className="flex items-center gap-2">
            {canExportDirectory && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-2 px-3 py-2 bg-card border border-border text-foreground hover:bg-muted font-semibold text-xs rounded-lg transition-colors shadow-2xs"
              >
                <Download className="w-4 h-4 text-muted-foreground" />
                Export Directory CSV
              </button>
            )}
            {canCreateOrg && (
              <Link
                href="/organizations/new"
                className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground font-semibold text-xs rounded-lg hover:bg-primary/90 transition-colors shadow-xs"
              >
                <UserPlus className="w-4 h-4" />
                Onboard New School
              </Link>
            )}
          </div>
        }
      />

      <SearchFilterBar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Filter by name, code, domain, or administrator..."
        resultCount={filteredOrganizations.length}
        onReset={handleResetFilters}
        filters={[
          {
            key: 'status',
            label: 'Lifecycle Status',
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { label: 'All Lifecycle Statuses', value: 'all' },
              { label: 'Draft', value: 'draft' },
              { label: 'Registration Pending', value: 'registration_pending' },
              {
                label: 'Onboarding In Progress',
                value: 'onboarding_in_progress',
              },
              {
                label: 'Awaiting Configuration',
                value: 'awaiting_configuration',
              },
              { label: 'Awaiting Activation', value: 'awaiting_activation' },
              { label: 'Trial Active', value: 'trial' },
              { label: 'Active', value: 'active' },
              { label: 'Suspended', value: 'suspended' },
              { label: 'Cancellation Pending', value: 'cancellation_pending' },
              { label: 'Cancelled', value: 'cancelled' },
              { label: 'Archived', value: 'archived' },
              { label: 'Closed', value: 'closed' },
            ],
          },
          {
            key: 'plan',
            label: 'Subscription Plan',
            value: planFilter,
            onChange: setPlanFilter,
            options: [
              { label: 'All Subscription Plans', value: 'all' },
              ...plans.map((p) => ({ label: p.name, value: p.id })),
            ],
          },
          {
            key: 'campus',
            label: 'Campus Count',
            value: campusFilter,
            onChange: setCampusFilter,
            options: [
              { label: 'All Campus Counts', value: 'all' },
              { label: 'Single Campus (1)', value: 'single' },
              { label: 'Multi-Campus (2+)', value: 'multi' },
              { label: 'No Campuses (0)', value: 'zero' },
            ],
          },
          {
            key: 'provisioning',
            label: 'Provisioning Status',
            value: provisioningFilter,
            onChange: setProvisioningFilter,
            options: [
              { label: 'All Provisioning States', value: 'all' },
              { label: 'Not Started', value: 'not_started' },
              { label: 'Ready For Review', value: 'ready_for_review' },
              {
                label: 'Simulated In Progress',
                value: 'simulated_in_progress',
              },
              { label: 'Simulated Complete', value: 'simulated_complete' },
              { label: 'Simulated Failed', value: 'simulated_failed' },
              { label: 'Needs Attention', value: 'needs_attention' },
            ],
          },
          {
            key: 'classification',
            label: 'Classification',
            value: classificationFilter,
            onChange: setClassificationFilter,
            options: [
              { label: 'All School Classifications', value: 'all' },
              { label: 'Nursery', value: 'nursery' },
              { label: 'Primary', value: 'primary' },
              { label: 'Secondary', value: 'secondary' },
              { label: 'Combined / K-12', value: 'combined' },
              { label: 'College', value: 'college' },
              { label: 'Vocational College', value: 'vocational' },
              { label: 'International', value: 'international' },
            ],
          },
        ]}
      />

      <DataTable
        columns={columns}
        data={filteredOrganizations}
        keyExtractor={(org) => org.id}
        pageSize={8}
        onRowClick={(org) => router.push(`/organizations/${org.id}`)}
        emptyMessage="No school organizations matched your search criteria."
      />

      {confirmTarget && (
        <ConfirmDialog
          isOpen={true}
          onClose={() => {
            setConfirmTarget(null);
            setSuspensionReason('');
          }}
          onConfirm={handleConfirmAction}
          title={`${confirmTarget.actionLabel} — ${confirmTarget.org.name}`}
          variant={confirmTarget.variant}
          confirmLabel={confirmTarget.actionLabel}
          isConfirmDisabled={
            confirmTarget.newStatus === 'suspended' &&
            suspensionReason.trim().length < 5
          }
          description={
            <div className="space-y-3">
              {confirmTarget.newStatus === 'suspended' ? (
                <>
                  <p>
                    Are you sure you want to transition{' '}
                    <strong className="text-foreground">
                      {confirmTarget.org.name}
                    </strong>{' '}
                    to <strong className="text-rose-600">Suspended</strong>{' '}
                    status? In production, this restricts portal login for
                    teachers, students, and parents.
                  </p>
                  <div className="space-y-1 text-left">
                    <label className="text-xs font-semibold text-foreground block">
                      Mandatory Justification / Suspension Reason{' '}
                      <span className="text-rose-500">*</span>
                    </label>
                    <textarea
                      value={suspensionReason}
                      onChange={(e) => setSuspensionReason(e.target.value)}
                      placeholder="e.g. Non-payment of renewal invoice after dunning period, pending trustee review..."
                      rows={3}
                      className="w-full p-2.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                    {suspensionReason.trim().length > 0 &&
                      suspensionReason.trim().length < 5 && (
                        <p className="text-[11px] text-rose-500">
                          Reason must be at least 5 characters (currently{' '}
                          {suspensionReason.trim().length}).
                        </p>
                      )}
                  </div>
                </>
              ) : confirmTarget.org.status === 'registration_pending' ||
                confirmTarget.org.status === 'awaiting_activation' ||
                confirmTarget.org.status === 'pending' ? (
                <p>
                  Confirm activation for{' '}
                  <strong className="text-foreground">
                    {confirmTarget.org.name}
                  </strong>{' '}
                  ({confirmTarget.org.code}). This will transition the school to
                  active status and authorize standard tenant operations.
                </p>
              ) : (
                <p>
                  Are you sure you want to restore active service for{' '}
                  <strong className="text-foreground">
                    {confirmTarget.org.name}
                  </strong>
                  ?
                </p>
              )}
            </div>
          }
          disclaimer="Development Mock State: Updating this status changes local development fixtures only. It does not block actual tenant login until backend authorization is fully implemented."
        />
      )}
    </div>
  );
}

export default function OrganizationsDirectoryPage() {
  if (getPlatformDataSourceMode() !== 'api') {
    return <OrganizationsDirectoryMockView />;
  }
  return <OrganizationsDirectoryLiveView />;
}
