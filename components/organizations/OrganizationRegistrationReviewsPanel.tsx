'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckSquare,
  Eye,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/EmptyState';
import { RegistrationReviewModal } from '@/components/organizations/RegistrationReviewModal';
import { platformService } from '@/lib/api/platformService';
import { PlatformApiError } from '@/lib/api/dataSource';
import type { PlatformRegistrationReviewItemDto } from '@/lib/api/contracts';
import { sanitizeDirectoryError, type SanitizedDirectoryError } from '@/lib/organizations/organizationsDirectoryMapper';
import { REGISTRATION_STATUS_FILTER_OPTIONS } from '@/lib/organizations/organizationManagement';
import { formatDate } from '@/lib/utils/formatters';

export function OrganizationRegistrationReviewsPanel() {
  const { can } = usePlatformAuth();
  const canRead = can('organizations.read');
  const canDecide = can('organizations.lifecycle.manage');

  const [statusFilter, setStatusFilter] = useState('all');
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [items, setItems] = useState<PlatformRegistrationReviewItemDto[]>([]);
  const [isLoading, setIsLoading] = useState(canRead);
  const [error, setError] = useState<SanitizedDirectoryError | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [selectedReview, setSelectedReview] =
    useState<PlatformRegistrationReviewItemDto | null>(null);

  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!canRead) {
      abortRef.current?.abort();
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const epoch = ++epochRef.current;

    const timer = setTimeout(() => {
      setIsLoading(true);
      setError(null);
    }, 0);

    platformService
      .listRegistrationReviews(
        statusFilter !== 'all' ? { status: statusFilter } : undefined,
        { signal: controller.signal, suppressForbiddenHandler: true }
      )
      .then(
        (res) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          setItems(res.data.items);
          setError(null);
          setIsLoading(false);
        },
        (err) => {
          if (epoch !== epochRef.current || controller.signal.aborted) return;
          if (err instanceof PlatformApiError && err.isCancelled()) return;
          setError(sanitizeDirectoryError(err));
          setItems([]);
          setIsLoading(false);
        }
      );

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [canRead, statusFilter, refreshNonce]);

  const columns: Column<PlatformRegistrationReviewItemDto>[] = useMemo(
    () => [
      {
        key: 'organization',
        header: 'Organization',
        className: 'min-w-[220px]',
        render: (row) => (
          <div className="space-y-0.5">
            <Link
              href={`/organizations/${encodeURIComponent(row.review.tenantId)}?tab=onboarding`}
              className="font-semibold text-foreground hover:text-primary hover:underline block truncate"
            >
              {row.organizationName}
            </Link>
            <p className="text-[11px] font-mono text-muted-foreground">
              {row.organizationSlug}
            </p>
          </div>
        ),
      },
      {
        key: 'reviewStatus',
        header: 'Review Status',
        className: 'whitespace-nowrap',
        render: (row) => (
          <Badge status={row.review.status.toLowerCase()} dot size="sm" />
        ),
      },
      {
        key: 'lifecycleStatus',
        header: 'Org Lifecycle',
        className: 'whitespace-nowrap',
        render: (row) => (
          <Badge status={row.lifecycleStatus.toLowerCase()} size="sm" />
        ),
      },
      {
        key: 'checklist',
        header: 'Checklist',
        className: 'whitespace-nowrap',
        render: (row) => {
          const entries = Object.values(row.review.checklist ?? {});
          const passed = entries.filter(Boolean).length;
          return (
            <span className="text-xs font-mono text-muted-foreground">
              {entries.length > 0 ? `${passed} / ${entries.length} checked` : '—'}
            </span>
          );
        },
      },
      {
        key: 'updatedAt',
        header: 'Last Updated',
        className: 'whitespace-nowrap text-xs font-mono text-muted-foreground',
        render: (row) => formatDate(row.review.updatedAt, true),
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        className: 'whitespace-nowrap',
        render: (row) => (
          <div className="flex items-center justify-end gap-1.5">
            <Link
              href={`/organizations/${encodeURIComponent(row.review.tenantId)}?tab=onboarding`}
              title={`Open ${row.organizationName}`}
              className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <Eye className="w-3.5 h-3.5" />
            </Link>
            {canDecide && (
              <button
                type="button"
                onClick={() => {
                  setFeedbackMessage(null);
                  setSelectedReview(row);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-primary/30 text-primary text-xs font-semibold hover:bg-primary/10 transition-colors cursor-pointer"
              >
                <CheckSquare className="w-3.5 h-3.5" />
                Decide
              </button>
            )}
          </div>
        ),
      },
    ],
    [canDecide]
  );

  if (!canRead) {
    return (
      <EmptyState
        icon={<Lock className="w-8 h-8 text-muted-foreground" />}
        title="Access Restricted"
        description="Your platform role does not include the organizations.read permission required to view registration reviews."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label htmlFor="registration-status-filter" className="text-xs font-medium text-muted-foreground">
            Status:
          </label>
          <select
            id="registration-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 bg-card text-foreground text-xs rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-primary/40"
          >
            {REGISTRATION_STATUS_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={refresh}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-card border border-border text-foreground hover:bg-muted disabled:opacity-60 font-semibold text-xs rounded-lg transition-colors self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh Reviews
        </button>
      </div>

      {feedbackMessage && (
        <AlertBanner variant="info" title="Review Updated">
          <p>{feedbackMessage}</p>
        </AlertBanner>
      )}

      {error ? (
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            ) : undefined
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={items}
          keyExtractor={(row) => row.review.id}
          isLoading={isLoading}
          emptyMessage={
            statusFilter !== 'all'
              ? `No registration reviews matched status "${statusFilter.replace(/_/g, ' ')}".`
              : 'No tenant registration reviews have been submitted yet.'
          }
        />
      )}

      {selectedReview && (
        <RegistrationReviewModal
          isOpen={true}
          mode="decide"
          tenantId={selectedReview.review.tenantId}
          organizationName={selectedReview.organizationName}
          organizationLifecycleStatus={selectedReview.lifecycleStatus}
          existingChecklist={selectedReview.review.checklist}
          existingReviewNotes={selectedReview.review.reviewNotes}
          onClose={() => setSelectedReview(null)}
          onSaved={(msg) => {
            setFeedbackMessage(msg);
            refresh();
          }}
        />
      )}
    </div>
  );
}
