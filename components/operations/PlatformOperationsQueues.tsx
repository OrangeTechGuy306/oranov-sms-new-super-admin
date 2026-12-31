'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useOptionalPlatformAuth } from '@/components/providers/PlatformAuthContext';
import {
  OperationalQueueId,
  OperationalQueueItem,
  queryOperationalQueue,
} from '@/lib/operations/queues';
import { SubscriptionPlan } from '@/lib/types/subscriptions';
import { Badge } from '@/components/ui/Badge';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { Modal } from '@/components/ui/Modal';
import { formatDate } from '@/lib/utils/formatters';
import {
  Search,
  Filter,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  Inbox,
  ShieldAlert,
  Clock,
  CheckCircle2,
  AlertOctagon,
  UserPlus,
  PauseCircle,
  Ban,
  LifeBuoy,
  CheckSquare,
  SlidersHorizontal,
  AlertTriangle,
  Lock,
  RefreshCw,
} from 'lucide-react';

export interface OperationalQueueStatusInfo {
  status: 'loading' | 'ready' | 'forbidden' | 'error';
  message?: string;
  truncated?: boolean;
  sourceNote?: string;
  onRetry?: () => void;
}

interface PlatformOperationsQueuesProps {
  queues: Record<OperationalQueueId, OperationalQueueItem[]>;
  plans: Array<Pick<SubscriptionPlan, 'id' | 'name'>>;
  mode?: 'live' | 'mock';
  lastUpdatedAt?: string | null;
  queueStatusMap?: Partial<Record<OperationalQueueId, OperationalQueueStatusInfo>>;
}

const QUEUE_META: Array<{
  id: OperationalQueueId;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'new_registrations',
    label: 'New Registrations',
    description: 'Draft and newly registered organizations awaiting intake review.',
    icon: UserPlus,
  },
  {
    id: 'pending_reviews',
    label: 'Pending Reviews',
    description: 'Organizations in registration_pending or awaiting_configuration hold.',
    icon: Clock,
  },
  {
    id: 'incomplete_onboarding',
    label: 'Incomplete Onboarding',
    description: 'Schools actively working through mandatory onboarding readiness items.',
    icon: SlidersHorizontal,
  },
  {
    id: 'awaiting_activation',
    label: 'Awaiting Activation',
    description: 'Readiness complete — queued for formal launch approval & activation.',
    icon: CheckCircle2,
  },
  {
    id: 'provisioning_exceptions',
    label: 'Provisioning Exceptions',
    description: 'Failed, review-held, or blocked provisioning preparations.',
    icon: AlertOctagon,
  },
  {
    id: 'subscription_exceptions',
    label: 'Subscription Exceptions',
    description: 'Past-due, expired, overdue, or failed billing/payment discrepancies.',
    icon: ShieldAlert,
  },
  {
    id: 'suspended_organizations',
    label: 'Suspended Orgs',
    description: 'Institutions locked pending administrative or billing compliance.',
    icon: PauseCircle,
  },
  {
    id: 'cancellation_requests',
    label: 'Cancellation Requests',
    description: 'Organizations in cancellation_pending offboarding wind-down period.',
    icon: Ban,
  },
  {
    id: 'unresolved_support_cases',
    label: 'Unresolved Support',
    description: 'Open, assigned, escalated, awaiting, or reopened tenant support cases.',
    icon: LifeBuoy,
  },
  {
    id: 'administrative_approvals',
    label: 'Admin Approvals',
    description: 'Pending governance sign-offs requiring non-requester review.',
    icon: CheckSquare,
  },
];

export function PlatformOperationsQueues({
  queues,
  plans,
  mode = 'mock',
  lastUpdatedAt,
  queueStatusMap,
}: PlatformOperationsQueuesProps) {
  const auth = useOptionalPlatformAuth();
  const visibleQueues = useMemo(() => {
    if (!auth) return QUEUE_META;
    return QUEUE_META.filter((q) => {
      switch (q.id) {
        case 'unresolved_support_cases':
          return auth.can('support.tickets.read');
        case 'administrative_approvals':
          return auth.can('operations.approvals.read');
        case 'subscription_exceptions':
          return auth.can('billing.subscriptions.read');
        case 'provisioning_exceptions':
          return auth.can('operations.exceptions.read');
        default:
          return auth.can('organizations.read');
      }
    });
  }, [auth]);

  const [selectedQueue, setSelectedQueue] = useState<OperationalQueueId>('awaiting_activation');
  const [search, setSearch] = useState('');
  const [severity, setSeverity] = useState<'all' | 'low' | 'medium' | 'high' | 'critical'>('all');
  const [planId, setPlanId] = useState('all');
  const [sortBy, setSortBy] = useState<'priority_desc' | 'date_desc' | 'date_asc' | 'name_asc'>('priority_desc');
  const [page, setPage] = useState(1);
  const [selectedItem, setSelectedItem] = useState<OperationalQueueItem | null>(null);

  const effectiveQueue = visibleQueues.some((q) => q.id === selectedQueue)
    ? selectedQueue
    : visibleQueues[0]?.id || 'awaiting_activation';
  const activeMeta = visibleQueues.find((q) => q.id === effectiveQueue) || visibleQueues[0] || QUEUE_META[0];
  const activeStatus = queueStatusMap?.[effectiveQueue];
  const rawItems = useMemo(
    () => (visibleQueues.length > 0 ? queues[effectiveQueue] || [] : []),
    [visibleQueues.length, queues, effectiveQueue]
  );

  const result = useMemo(
    () =>
      queryOperationalQueue(rawItems, {
        search,
        severity,
        planId,
        sortBy,
        page,
        pageSize: 6,
      }),
    [rawItems, search, severity, planId, sortBy, page]
  );

  const selectQueue = (id: OperationalQueueId) => {
    setSelectedQueue(id);
    setPage(1);
  };

  const severityStyles: Record<string, string> = {
    critical: 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30',
    high: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30',
    medium: 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30',
    low: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20',
  };

  return (
    <div className="bg-card text-card-foreground rounded-xl border border-border shadow-xs p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
        <div>
          <h3 className="text-sm font-bold text-foreground">
            Platform Operational Action Queues (10 Specialized Workflows)
          </h3>
          <p className="text-xs text-muted-foreground">
            Independent queues separated cleanly across lifecycle, provisioning, subscription, support, and governance approval states.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'live' && lastUpdatedAt && (
            <span className="text-[11px] font-mono text-muted-foreground">
              Updated {formatDate(lastUpdatedAt, true)}
            </span>
          )}
          <span
            className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full border ${
              mode === 'live'
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20'
                : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20'
            }`}
          >
            {mode === 'live' ? 'Live Backend Queues' : 'Frontend Mock Workbench'}
          </span>
        </div>
      </div>

      {visibleQueues.length === 0 ? (
        <div className="py-10 text-center text-xs text-muted-foreground space-y-1.5 border border-dashed border-border rounded-lg">
          <Lock className="w-6 h-6 mx-auto text-muted-foreground/60" />
          <p className="font-medium text-foreground">No operational queues permitted for your role</p>
          <p>Queue access is enforced server-side according to your platform RBAC permissions.</p>
        </div>
      ) : (
        <>
      {/* Queue Tabs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {visibleQueues.map((q) => {
          const Icon = q.icon;
          const qStatus = queueStatusMap?.[q.id]?.status;
          const count = (queues[q.id] || []).length;
          const countLabel =
            qStatus === 'loading'
              ? '…'
              : qStatus === 'error' || qStatus === 'forbidden'
              ? '—'
              : queueStatusMap?.[q.id]?.truncated
              ? `${count}+`
              : count;
          const isSelected = q.id === effectiveQueue;
          return (
            <button
              key={q.id}
              type="button"
              onClick={() => selectQueue(q.id)}
              className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-left text-xs transition-all ${
                isSelected
                  ? 'border-primary bg-primary/10 text-primary font-semibold shadow-2xs'
                  : 'border-border bg-background hover:bg-muted/60 text-foreground'
              }`}
            >
              <span className="flex items-center gap-1.5 min-w-0 truncate">
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{q.label}</span>
              </span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                  typeof countLabel === 'number' && count > 0
                    ? isSelected
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-foreground'
                    : 'bg-muted/50 text-muted-foreground'
                }`}
              >
                {countLabel}
              </span>
            </button>
          );
        })}
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center gap-2.5 pt-1">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={`Filter ${activeMeta.label.toLowerCase()} by org, code, status, or reference...`}
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Filter className="w-3.5 h-3.5 text-muted-foreground" />
          <select
            value={severity}
            onChange={(e) => {
              setSeverity(
                e.target.value as 'all' | 'low' | 'medium' | 'high' | 'critical'
              );
              setPage(1);
            }}
            aria-label="Filter queue by severity"
            className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
          >
            <option value="all">All Severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={planId}
            onChange={(e) => {
              setPlanId(e.target.value);
              setPage(1);
            }}
            aria-label="Filter queue by plan tier"
            className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
          >
            <option value="all">All Plans</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) =>
              setSortBy(
                e.target.value as 'priority_desc' | 'date_desc' | 'date_asc' | 'name_asc'
              )
            }
            aria-label="Sort operational queue"
            className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
          >
            <option value="priority_desc">Sort: Highest Severity</option>
            <option value="date_desc">Sort: Most Recent</option>
            <option value="date_asc">Sort: Oldest First</option>
            <option value="name_asc">Sort: Organization Name (A-Z)</option>
          </select>
        </div>
      </div>

      {/* Queue Header Info */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground bg-muted/30 px-3 py-2 rounded-lg border border-border/50">
        <span>
          {activeMeta.description}
          {activeStatus?.truncated && ' Showing latest loaded page; open the module page for complete results.'}
        </span>
        <span className="font-mono font-medium text-foreground">
          {activeStatus?.status === 'loading'
            ? 'Loading…'
            : activeStatus?.status === 'error' || activeStatus?.status === 'forbidden'
            ? 'Unavailable'
            : `Showing ${result.items.length} of ${result.totalItems} item(s)`}
        </span>
      </div>

      {activeStatus?.sourceNote && activeStatus.status === 'ready' && (
        <div className="px-3 py-2 rounded-lg border border-amber-200/70 bg-amber-50/60 dark:bg-amber-950/30 dark:border-amber-900/60 text-[11px] text-amber-800 dark:text-amber-200">
          {activeStatus.sourceNote}
        </div>
      )}

      {/* Queue List */}
      {activeStatus?.status === 'loading' ? (
        <div className="space-y-2 border border-border rounded-lg p-4">
          <LoadingSkeleton className="h-12 w-full" />
          <LoadingSkeleton className="h-12 w-full" />
          <LoadingSkeleton className="h-12 w-full" />
        </div>
      ) : activeStatus?.status === 'forbidden' ? (
        <div className="py-10 text-center text-xs text-muted-foreground space-y-1.5 border border-dashed border-border rounded-lg">
          <Lock className="w-6 h-6 mx-auto text-muted-foreground/60" />
          <p className="font-medium text-foreground">Queue access restricted</p>
          <p>{activeStatus.message || 'Your platform role does not have permission to view this queue.'}</p>
        </div>
      ) : activeStatus?.status === 'error' ? (
        <div className="py-10 text-center text-xs text-muted-foreground space-y-2 border border-dashed border-rose-300/70 dark:border-rose-900/60 rounded-lg bg-rose-50/30 dark:bg-rose-950/20">
          <AlertTriangle className="w-6 h-6 mx-auto text-rose-500" />
          <p className="font-medium text-foreground">Unable to load this queue</p>
          <p>{activeStatus.message || 'Please retry loading operational data.'}</p>
          {activeStatus.onRetry && (
            <button
              type="button"
              onClick={activeStatus.onRetry}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground font-semibold hover:bg-muted transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      ) : result.items.length === 0 ? (
        <div className="py-10 text-center text-xs text-muted-foreground space-y-1.5 border border-dashed border-border rounded-lg">
          <Inbox className="w-6 h-6 mx-auto text-muted-foreground/60" />
          <p className="font-medium text-foreground">No items match this queue view</p>
          <p>Adjust search/severity filters or switch operational queues above.</p>
        </div>
      ) : (
        <div className="divide-y divide-border/50 border border-border rounded-lg overflow-hidden">
          {result.items.map((item) => (
            <div
              key={item.id}
              className="p-3.5 bg-background hover:bg-muted/30 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                      severityStyles[item.severity] || severityStyles.medium
                    }`}
                  >
                    {item.severity}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-muted-foreground">
                    {item.organizationCode}
                  </span>
                  <Badge status={item.statusBadge} size="sm" />
                  {item.planName && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground font-medium">
                      {item.planName}
                    </span>
                  )}
                </div>
                <p className="text-sm font-semibold text-foreground truncate">{item.title}</p>
                <p className="text-xs text-muted-foreground">{item.subtitle}</p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] text-muted-foreground font-mono hidden md:inline">
                  {formatDate(item.updatedAt)}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedItem(item)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border bg-card text-foreground hover:bg-muted text-xs font-medium transition-colors"
                >
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  Details
                </button>
                <Link
                  href={item.href}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 text-xs font-semibold transition-colors"
                >
                  {item.actionLabel}
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {activeStatus?.status !== 'loading' &&
        activeStatus?.status !== 'error' &&
        activeStatus?.status !== 'forbidden' &&
        result.totalPages > 1 && (
        <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
          <span>
            Page {result.page} of {result.totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={result.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-background hover:bg-muted disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={result.page >= result.totalPages}
              onClick={() => setPage((p) => Math.min(result.totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-background hover:bg-muted disabled:opacity-40"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
        </>
      )}

      {selectedItem && (
        <Modal
          isOpen
          onClose={() => setSelectedItem(null)}
          size="md"
          title={selectedItem.title}
          description={`Queue: ${activeMeta.label} • ${
            mode === 'live' ? 'Read-only live summary' : 'Mock queue item'
          }`}
          footer={
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
              >
                Close
              </button>
              {selectedItem.queueId === 'unresolved_support_cases' &&
                selectedItem.organizationId && (
                  <Link
                    href={`/support?tenantId=${encodeURIComponent(selectedItem.organizationId)}`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
                  >
                    Tenant Cases
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                )}
              <Link
                href={selectedItem.href}
                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
              >
                {selectedItem.actionLabel}
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          }
        >
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                  severityStyles[selectedItem.severity] || severityStyles.medium
                }`}
              >
                {selectedItem.severity}
              </span>
              <Badge status={selectedItem.statusBadge} size="sm" />
              <span className="font-mono text-[11px] text-muted-foreground">
                {selectedItem.organizationCode}
              </span>
            </div>
            <p className="text-foreground">{selectedItem.subtitle}</p>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-3 rounded-lg bg-muted/30 border border-border/60">
              <div>
                <dt className="text-[10px] text-muted-foreground">Organization</dt>
                <dd className="font-medium text-foreground">{selectedItem.organizationName}</dd>
              </div>
              <div>
                <dt className="text-[10px] text-muted-foreground">Lifecycle</dt>
                <dd className="font-mono text-foreground">{selectedItem.lifecycleStatus}</dd>
              </div>
              {selectedItem.planName && (
                <div>
                  <dt className="text-[10px] text-muted-foreground">Plan</dt>
                  <dd className="font-medium text-foreground">{selectedItem.planName}</dd>
                </div>
              )}
              {selectedItem.subscriptionStatus && (
                <div>
                  <dt className="text-[10px] text-muted-foreground">Subscription Status</dt>
                  <dd className="font-mono text-foreground">{selectedItem.subscriptionStatus}</dd>
                </div>
              )}
              <div>
                <dt className="text-[10px] text-muted-foreground">Created</dt>
                <dd className="font-mono text-foreground">
                  {selectedItem.createdAt ? formatDate(selectedItem.createdAt, true) : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] text-muted-foreground">Updated</dt>
                <dd className="font-mono text-foreground">
                  {selectedItem.updatedAt ? formatDate(selectedItem.updatedAt, true) : '—'}
                </dd>
              </div>
            </dl>
            <p className="text-[11px] text-muted-foreground">
              Queue mutations run strictly inside their authoritative module workspaces; no background processing or local retry controls are executed from this overview table.
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}
