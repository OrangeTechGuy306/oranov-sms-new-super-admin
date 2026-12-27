'use client';

import React, { useState } from 'react';
import { cn } from '@/lib/utils/cn';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface Column<T> {
  key: string;
  header: React.ReactNode;
  render: (item: T, index: number) => React.ReactNode;
  className?: string;
  align?: 'left' | 'center' | 'right';
}

export interface DataTableServerPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
  pageSizeOptions?: readonly number[];
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  disabled?: boolean;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  keyExtractor: (item: T) => string;
  emptyMessage?: string;
  emptyAction?: React.ReactNode;
  pageSize?: number;
  pagination?: DataTableServerPagination;
  onRowClick?: (item: T) => void;
  className?: string;
  isLoading?: boolean;
}

export function DataTable<T>({
  columns,
  data,
  keyExtractor,
  emptyMessage = 'No records found matching your filters.',
  emptyAction,
  pageSize = 10,
  pagination,
  onRowClick,
  className,
  isLoading = false,
}: DataTableProps<T>) {
  const [currentPage, setCurrentPage] = useState(1);

  const isServerPaginated = Boolean(pagination);
  const effectivePageSize = pagination ? pagination.pageSize : pageSize;
  const totalCount = pagination ? pagination.total : data.length;
  const totalPages = pagination
    ? Math.max(1, pagination.totalPages)
    : Math.max(1, Math.ceil(data.length / effectivePageSize));
  const safeCurrentPage = pagination
    ? Math.min(Math.max(1, pagination.page), totalPages)
    : Math.min(currentPage, totalPages);

  const startIndex = (safeCurrentPage - 1) * effectivePageSize;
  const currentData = isServerPaginated
    ? data
    : data.slice(startIndex, startIndex + effectivePageSize);
  const hasPrevPage = pagination ? pagination.hasPrevPage : safeCurrentPage > 1;
  const hasNextPage = pagination ? pagination.hasNextPage : safeCurrentPage < totalPages;
  const endIndex = isServerPaginated
    ? Math.min(startIndex + currentData.length, totalCount)
    : Math.min(startIndex + effectivePageSize, totalCount);
  const paginationDisabled = Boolean(pagination?.disabled || isLoading);

  const alignStyles = {
    left: 'text-left',
    center: 'text-center',
    right: 'text-right',
  };

  return (
    <div className={cn('bg-card text-card-foreground rounded-xl border border-border overflow-hidden shadow-xs', className)}>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable data table">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-muted-foreground font-medium text-xs">
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={cn(
                    'px-4 py-3 font-semibold uppercase tracking-wider',
                    alignStyles[col.align || 'left'],
                    col.className
                  )}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {isLoading ? (
              Array.from({ length: 4 }).map((_, rIdx) => (
                <tr key={`skel_${rIdx}`} className="animate-pulse">
                  {columns.map((col, cIdx) => (
                    <td key={`skel_cell_${cIdx}`} className="px-4 py-4">
                      <div className="h-4 bg-muted rounded w-3/4" />
                    </td>
                  ))}
                </tr>
              ))
            ) : currentData.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-12 text-center text-muted-foreground">
                  <p className="text-sm font-medium">{emptyMessage}</p>
                  {emptyAction && <div className="mt-3">{emptyAction}</div>}
                </td>
              </tr>
            ) : (
              currentData.map((item, index) => (
                <tr
                  key={keyExtractor(item)}
                  tabIndex={onRowClick ? 0 : undefined}
                  onClick={(e) => {
                    if (!onRowClick) return;
                    const target = e.target as HTMLElement | null;
                    if (target?.closest('button, a, input, select, textarea')) return;
                    onRowClick(item);
                  }}
                  onKeyDown={(e) => {
                    if (!onRowClick) return;
                    const target = e.target as HTMLElement | null;
                    if (target !== e.currentTarget && target?.closest('button, a, input, select, textarea')) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onRowClick(item);
                    }
                  }}
                  className={cn(
                    'transition-colors hover:bg-muted/30 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-[-2px]',
                    onRowClick && 'cursor-pointer'
                  )}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={cn(
                        'px-4 py-3.5 align-middle text-foreground/90',
                        alignStyles[col.align || 'left'],
                        col.className
                      )}
                    >
                      {col.render(item, startIndex + index)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      {totalCount > 0 && (
        <div className="px-4 py-3 border-t border-border flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-muted-foreground bg-muted/10">
          <div className="flex flex-wrap items-center gap-3">
            <p>
              Showing{' '}
              <span className="font-semibold text-foreground">
                {currentData.length === 0 ? 0 : startIndex + 1}
              </span>{' '}
              to{' '}
              <span className="font-semibold text-foreground">
                {currentData.length === 0 ? 0 : endIndex}
              </span>{' '}
              of <span className="font-semibold text-foreground">{totalCount}</span> entries
            </p>

            {pagination?.onPageSizeChange && pagination.pageSizeOptions && pagination.pageSizeOptions.length > 0 && (
              <label className="inline-flex items-center gap-1.5">
                <span className="sr-only">Rows per page</span>
                <select
                  aria-label="Rows per page"
                  value={effectivePageSize}
                  disabled={paginationDisabled}
                  onChange={(e) => pagination.onPageSizeChange?.(Number(e.target.value))}
                  className="px-2 py-1 bg-card text-foreground text-xs rounded-md border border-border focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-50"
                >
                  {pagination.pageSizeOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt} / page
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {(totalPages > 1 || hasPrevPage || hasNextPage) && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  pagination
                    ? pagination.onPageChange(Math.max(1, safeCurrentPage - 1))
                    : setCurrentPage((p) => Math.max(1, p - 1))
                }
                disabled={paginationDisabled || !hasPrevPage}
                className="p-1.5 rounded-lg border border-border text-foreground/80 hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                aria-label="Previous Page"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 font-medium text-foreground whitespace-nowrap">
                Page {safeCurrentPage} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() =>
                  pagination
                    ? pagination.onPageChange(Math.min(totalPages, safeCurrentPage + 1))
                    : setCurrentPage((p) => Math.min(totalPages, p + 1))
                }
                disabled={paginationDisabled || !hasNextPage}
                className="p-1.5 rounded-lg border border-border text-foreground/80 hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                aria-label="Next Page"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
