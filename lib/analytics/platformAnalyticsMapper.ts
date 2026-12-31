/**
 * Pure mappers, query validation, empty-state detection, and safe Zero-PII
 * CSV/JSON export serializers for the live Super Admin Platform Analytics page
 * backed by `GET /api/platform/v1/analytics`.
 *
 * Guarantees:
 * - Zero fabricated metrics, growth rates, trends, or eligible-tenant denominators.
 * - Strict ISO-4217 currency isolation (never sums amounts across currencies).
 * - Preserves valid zero counts as `0` rather than treating them as missing.
 * - Reuses `escapeCsvFormulaInjection` and `sanitizeOverviewError`.
 */

import type { PlatformAnalyticsDto } from '@/lib/api/contracts';
import type { PlatformAnalyticsQuery } from '@/lib/api/platformService';
import type {
  CategoryBreakdownItem,
  TimeSeriesDataPoint,
} from '@/lib/types/analytics';
import { escapeCsvFormulaInjection } from './exporter';
import { formatMinorCurrency } from '@/lib/overview/platformOverviewMapper';

export const PLATFORM_ANALYTICS_GRANULARITIES = [
  'day',
  'week',
  'month',
] as const;

export type PlatformAnalyticsGranularity =
  (typeof PLATFORM_ANALYTICS_GRANULARITIES)[number];

export const PLATFORM_ANALYTICS_TIMEZONES = [
  'UTC',
  'Africa/Lagos',
  'Africa/Accra',
  'Africa/Nairobi',
  'Europe/London',
  'America/New_York',
  'Asia/Dubai',
] as const;

export const PLATFORM_ANALYTICS_MAX_RANGE_DAYS = 366;

export interface PlatformAnalyticsFilterInput {
  fromDate: string;
  toDate: string;
  granularity: PlatformAnalyticsGranularity;
  timezone: string;
}

export interface LiveCurrencyRevenueSeries {
  currency: string;
  collectedMinor: number;
  collectedFormatted: string;
  paymentCount: number;
  series: TimeSeriesDataPoint[];
}

export interface LiveInvoiceCurrencyGroup {
  currency: string;
  totalCount: number;
  rows: Array<{
    status: string;
    label: string;
    count: number;
    totalMinor: number;
    totalFormatted: string;
    outstandingMinor: number;
    outstandingFormatted: string;
  }>;
}

export interface LivePlatformAnalyticsViewModel {
  reportingPeriod: PlatformAnalyticsDto['reportingPeriod'];
  generatedAt: string;
  zeroPii: true;
  isEmpty: boolean;
  institutions: PlatformAnalyticsDto['institutions'];
  commercialCoverage: NonNullable<
    PlatformAnalyticsDto['subscriptions']['commercialCoverage']
  > | null;
  lifecycleBreakdown: CategoryBreakdownItem[];
  subscriptionStatusBreakdown: CategoryBreakdownItem[];
  subscriptionPlanBreakdown: CategoryBreakdownItem[];
  registrationSeries: TimeSeriesDataPoint[];
  revenueByCurrency: LiveCurrencyRevenueSeries[];
  invoiceGroups: LiveInvoiceCurrencyGroup[];
  moduleAdoptionItems: CategoryBreakdownItem[];
  operations: PlatformAnalyticsDto['operations'];
}

export interface LiveAnalyticsMetricDoc {
  id: string;
  name: string;
  scope: 'Period' | 'Snapshot';
  sourceField: string;
  description: string;
}

export const LIVE_PLATFORM_ANALYTICS_METRIC_DOCS: LiveAnalyticsMetricDoc[] = [
  {
    id: 'institutions.totalRegistered',
    name: 'Total Registered Organizations',
    scope: 'Snapshot',
    sourceField: 'institutions.totalRegistered',
    description: 'Total non-deleted school organizations registered on the platform.',
  },
  {
    id: 'institutions.newRegistrationsInPeriod',
    name: 'New Registrations in Period',
    scope: 'Period',
    sourceField: 'institutions.newRegistrationsInPeriod',
    description: 'Organizations whose createdAt timestamp falls inside [from, to].',
  },
  {
    id: 'institutions.lifecycleDistribution',
    name: 'Lifecycle Distribution',
    scope: 'Snapshot',
    sourceField: 'institutions.lifecycleDistribution[]',
    description: 'Exact organization counts grouped by backend lifecycle_status.',
  },
  {
    id: 'subscriptions.byStatus',
    name: 'Subscriptions by Status',
    scope: 'Snapshot',
    sourceField: 'subscriptions.byStatus[]',
    description: 'Provisioned tenant subscription counts grouped by status.',
  },
  {
    id: 'subscriptions.byPlan',
    name: 'Commercial Profiles by Plan',
    scope: 'Snapshot',
    sourceField: 'subscriptions.byPlan[]',
    description: 'Count of commercial tenant subscription profiles bound to each plan.',
  },
  {
    id: 'subscriptions.commercialCoverage',
    name: 'Commercial Coverage',
    scope: 'Snapshot',
    sourceField: 'subscriptions.commercialCoverage',
    description: 'Separates commercial subscription profiles from baseline provisioning-only rows.',
  },
  {
    id: 'billing.revenueByCurrency',
    name: 'Collected Revenue by Currency',
    scope: 'Period',
    sourceField: 'billing.revenueByCurrency[]',
    description: 'Sum of SUCCEEDED payments in minor units created inside [from, to], isolated strictly per ISO-4217 currency.',
  },
  {
    id: 'billing.invoiceSummary',
    name: 'Invoice Summary by Currency & Status',
    scope: 'Snapshot',
    sourceField: 'billing.invoiceSummary[]',
    description: 'All-time invoice counts, totalMinor, and outstandingMinor (sum of balance_due_minor) grouped by currency and status.',
  },
  {
    id: 'moduleAdoption',
    name: 'Active Module Enablement Counts',
    scope: 'Snapshot',
    sourceField: 'moduleAdoption[]',
    description: 'Count of ACTIVE tenant subscriptions with each module enabled. Raw counts only (no guessed eligibility denominator).',
  },
  {
    id: 'operations',
    name: 'Operational Queue Snapshots',
    scope: 'Snapshot',
    sourceField: 'operations',
    description: 'Exact counts of open support tickets, active incidents, open exceptions, and failed provisioning jobs.',
  },
];

const BREAKDOWN_COLORS = [
  '#2563eb',
  '#10b981',
  '#f59e0b',
  '#7c3aed',
  '#0891b2',
  '#ef4444',
  '#ec4899',
  '#64748b',
];

function formatEnumLabel(value: string): string {
  return value
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function toBoundaryIso(
  dateStr: string,
  boundary: 'start' | 'end'
): string | undefined {
  const trimmed = dateStr.trim();
  if (!trimmed) return undefined;
  return boundary === 'start'
    ? `${trimmed}T00:00:00.000Z`
    : `${trimmed}T23:59:59.999Z`;
}

export function validatePlatformAnalyticsFilters(
  filters: PlatformAnalyticsFilterInput
): string | null {
  const { fromDate, toDate, granularity, timezone } = filters;

  if (!PLATFORM_ANALYTICS_GRANULARITIES.includes(granularity)) {
    return 'Unsupported granularity selected.';
  }

  if (!timezone.trim() || !/^[A-Za-z0-9_/+:-]+$/.test(timezone.trim())) {
    return 'Enter a valid IANA timezone identifier (e.g., UTC or Africa/Lagos).';
  }
  try {
    Intl.DateTimeFormat('en-US', { timeZone: timezone.trim() });
  } catch {
    return `Unsupported timezone "${timezone.trim()}".`;
  }

  if (fromDate && toDate) {
    const fromIso = toBoundaryIso(fromDate, 'start')!;
    const toIso = toBoundaryIso(toDate, 'end')!;
    const fromMs = Date.parse(fromIso);
    const toMs = Date.parse(toIso);
    if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
      return 'Enter valid start and end dates.';
    }
    if (fromMs > toMs) {
      return 'Start date must be earlier than or equal to end date.';
    }
    const maxSpanMs = PLATFORM_ANALYTICS_MAX_RANGE_DAYS * 24 * 60 * 60 * 1000;
    if (toMs - fromMs > maxSpanMs) {
      return `Analytics reporting window cannot exceed ${PLATFORM_ANALYTICS_MAX_RANGE_DAYS} days.`;
    }
  } else if (fromDate) {
    const fromMs = Date.parse(toBoundaryIso(fromDate, 'start')!);
    if (Number.isNaN(fromMs)) {
      return 'Enter a valid start date.';
    }
  } else if (toDate) {
    const toMs = Date.parse(toBoundaryIso(toDate, 'end')!);
    if (Number.isNaN(toMs)) {
      return 'Enter a valid end date.';
    }
  }

  return null;
}

export function buildPlatformAnalyticsQuery(
  filters: PlatformAnalyticsFilterInput
): PlatformAnalyticsQuery {
  return {
    from: toBoundaryIso(filters.fromDate, 'start'),
    to: toBoundaryIso(filters.toDate, 'end'),
    granularity: filters.granularity,
    timezone: filters.timezone.trim() || 'UTC',
  };
}

export function isPlatformAnalyticsEmpty(dto: PlatformAnalyticsDto): boolean {
  return (
    dto.institutions.totalRegistered === 0 &&
    dto.institutions.newRegistrationsInPeriod === 0 &&
    dto.institutions.lifecycleDistribution.length === 0 &&
    dto.subscriptions.byStatus.length === 0 &&
    dto.subscriptions.byPlan.every((p) => p.count === 0) &&
    dto.billing.revenueByCurrency.length === 0 &&
    dto.billing.invoiceSummary.length === 0 &&
    dto.moduleAdoption.length === 0 &&
    dto.operations.openSupportTickets === 0 &&
    dto.operations.activeIncidents === 0 &&
    dto.operations.openExceptions === 0 &&
    dto.operations.failedProvisioningJobs === 0 &&
    dto.timeseries.registrations.length === 0 &&
    dto.timeseries.revenue.length === 0
  );
}

function buildBreakdown(
  entries: Array<{ key: string; label: string; count: number }>
): CategoryBreakdownItem[] {
  const total = entries.reduce((sum, e) => sum + e.count, 0);
  return entries.map((entry, idx) => ({
    key: entry.key,
    label: entry.label,
    count: entry.count,
    percentage: total > 0 ? Math.round((entry.count / total) * 1000) / 10 : 0,
    colorHex: BREAKDOWN_COLORS[idx % BREAKDOWN_COLORS.length],
  }));
}

export function mapPlatformAnalyticsViewModel(
  dto: PlatformAnalyticsDto
): LivePlatformAnalyticsViewModel {
  const lifecycleBreakdown = buildBreakdown(
    dto.institutions.lifecycleDistribution
      .slice()
      .sort((a, b) => b.count - a.count)
      .map((row) => ({
        key: row.status,
        label: formatEnumLabel(row.status),
        count: row.count,
      }))
  );

  const subscriptionStatusBreakdown = buildBreakdown(
    dto.subscriptions.byStatus
      .slice()
      .sort((a, b) => b.count - a.count)
      .map((row) => ({
        key: row.status,
        label: formatEnumLabel(row.status),
        count: row.count,
      }))
  );

  const subscriptionPlanBreakdown = buildBreakdown(
    dto.subscriptions.byPlan
      .slice()
      .sort((a, b) => b.count - a.count)
      .map((row) => ({
        key: row.planId,
        label: `${row.planName} (${row.planCode})`,
        count: row.count,
      }))
  );

  const registrationSeries: TimeSeriesDataPoint[] = dto.timeseries.registrations.map(
    (pt) => ({
      date: pt.bucket,
      label: pt.bucket,
      value: pt.registrations,
    })
  );

  // Strictly isolate revenue series and totals by ISO-4217 currency
  const revenueSeriesByCurrency = new Map<string, TimeSeriesDataPoint[]>();
  for (const pt of dto.timeseries.revenue) {
    const code = pt.currency.trim().toUpperCase();
    const list = revenueSeriesByCurrency.get(code) ?? [];
    list.push({
      date: pt.bucket,
      label: pt.bucket,
      value: pt.collectedMinor,
    });
    revenueSeriesByCurrency.set(code, list);
  }

  const revenueMap = new Map<
    string,
    { collectedMinor: number; paymentCount: number }
  >();
  for (const row of dto.billing.revenueByCurrency) {
    const code = row.currency.trim().toUpperCase();
    revenueMap.set(code, {
      collectedMinor: row.collectedMinor,
      paymentCount: row.paymentCount,
    });
  }
  for (const code of revenueSeriesByCurrency.keys()) {
    if (!revenueMap.has(code)) {
      revenueMap.set(code, { collectedMinor: 0, paymentCount: 0 });
    }
  }

  const revenueByCurrency: LiveCurrencyRevenueSeries[] = Array.from(
    revenueMap.entries()
  )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, stats]) => ({
      currency,
      collectedMinor: stats.collectedMinor,
      collectedFormatted: formatMinorCurrency(stats.collectedMinor, currency),
      paymentCount: stats.paymentCount,
      series: revenueSeriesByCurrency.get(currency) ?? [],
    }));

  const invoiceGroupMap = new Map<string, LiveInvoiceCurrencyGroup>();
  for (const row of dto.billing.invoiceSummary) {
    const currency = row.currency.trim().toUpperCase();
    const existing = invoiceGroupMap.get(currency) ?? {
      currency,
      totalCount: 0,
      rows: [],
    };
    existing.totalCount += row.count;
    existing.rows.push({
      status: row.status,
      label: formatEnumLabel(row.status),
      count: row.count,
      totalMinor: row.totalMinor,
      totalFormatted: formatMinorCurrency(row.totalMinor, currency),
      outstandingMinor: row.outstandingMinor,
      outstandingFormatted: formatMinorCurrency(row.outstandingMinor, currency),
    });
    invoiceGroupMap.set(currency, existing);
  }
  const invoiceGroups = Array.from(invoiceGroupMap.values()).sort((a, b) =>
    a.currency.localeCompare(b.currency)
  );

  // Module adoption returns raw enabled counts only (no unverified denominator percentage).
  const moduleAdoptionItems: CategoryBreakdownItem[] = dto.moduleAdoption
    .slice()
    .sort((a, b) => b.enabledCount - a.enabledCount)
    .map((row, idx) => ({
      key: row.moduleId,
      label: formatEnumLabel(row.moduleId.replace(/^mod_/, '')),
      count: row.enabledCount,
      percentage: 0,
      colorHex: BREAKDOWN_COLORS[idx % BREAKDOWN_COLORS.length],
    }));

  return {
    reportingPeriod: dto.reportingPeriod,
    generatedAt: dto.generatedAt,
    zeroPii: dto.zeroPii,
    isEmpty: isPlatformAnalyticsEmpty(dto),
    institutions: dto.institutions,
    commercialCoverage: dto.subscriptions.commercialCoverage ?? null,
    lifecycleBreakdown,
    subscriptionStatusBreakdown,
    subscriptionPlanBreakdown,
    registrationSeries,
    revenueByCurrency,
    invoiceGroups,
    moduleAdoptionItems,
    operations: dto.operations,
  };
}

export function serializeLiveAnalyticsToCsv(
  dto: PlatformAnalyticsDto
): string {
  const metadata = [
    '# [LIVE PLATFORM ANALYTICS — ZERO PII — AUTHENTICATED BACKEND SNAPSHOT]',
    `# Source: GET /api/platform/v1/analytics`,
    `# Generated At: ${dto.generatedAt}`,
    `# Reporting Period: ${dto.reportingPeriod.from} to ${dto.reportingPeriod.to}`,
    `# Granularity: ${dto.reportingPeriod.granularity}`,
    `# Timezone: ${dto.reportingPeriod.timezone}`,
  ].join('\n');

  const headers = ['Section', 'Metric / Category', 'Currency', 'Scope', 'Value']
    .map((h) => escapeCsvFormulaInjection(h))
    .join(',');

  const rows: string[] = [];
  const pushRow = (
    section: string,
    label: string,
    currency: string,
    scope: 'Period' | 'Snapshot',
    value: string | number
  ) => {
    rows.push(
      [section, label, currency, scope, value]
        .map((cell) => escapeCsvFormulaInjection(cell))
        .join(',')
    );
  };

  pushRow('Institutions', 'Total Registered', '', 'Snapshot', dto.institutions.totalRegistered);
  pushRow('Institutions', 'Active', '', 'Snapshot', dto.institutions.active);
  pushRow('Institutions', 'Trial', '', 'Snapshot', dto.institutions.trial);
  pushRow('Institutions', 'Suspended', '', 'Snapshot', dto.institutions.suspended);
  pushRow('Institutions', 'Cancelled / Archived', '', 'Snapshot', dto.institutions.cancelled);
  pushRow('Institutions', 'New Registrations in Period', '', 'Period', dto.institutions.newRegistrationsInPeriod);

  for (const row of dto.institutions.lifecycleDistribution) {
    pushRow('Lifecycle Distribution', row.status, '', 'Snapshot', row.count);
  }
  for (const row of dto.subscriptions.byStatus) {
    pushRow('Subscriptions by Status', row.status, '', 'Snapshot', row.count);
  }
  for (const row of dto.subscriptions.byPlan) {
    pushRow('Subscriptions by Plan', `${row.planName} (${row.planCode})`, '', 'Snapshot', row.count);
  }
  if (dto.subscriptions.commercialCoverage) {
    pushRow('Commercial Coverage', 'Total Provisioned', '', 'Snapshot', dto.subscriptions.commercialCoverage.totalProvisioned);
    pushRow('Commercial Coverage', 'With Commercial Profile', '', 'Snapshot', dto.subscriptions.commercialCoverage.withCommercialProfile);
    pushRow('Commercial Coverage', 'Baseline Provisioning Only', '', 'Snapshot', dto.subscriptions.commercialCoverage.baselineProvisioningOnly);
  }
  for (const row of dto.billing.revenueByCurrency) {
    pushRow('Collected Revenue (Minor Units)', 'SUCCEEDED Payments Total', row.currency, 'Period', row.collectedMinor);
    pushRow('Collected Revenue', 'SUCCEEDED Payment Count', row.currency, 'Period', row.paymentCount);
  }
  for (const row of dto.billing.invoiceSummary) {
    pushRow('Invoice Summary', `${row.status} Count`, row.currency, 'Snapshot', row.count);
    pushRow('Invoice Summary (Minor Units)', `${row.status} Total`, row.currency, 'Snapshot', row.totalMinor);
    pushRow('Invoice Summary (Minor Units)', `${row.status} Outstanding`, row.currency, 'Snapshot', row.outstandingMinor);
  }
  for (const row of dto.moduleAdoption) {
    pushRow('Module Adoption', row.moduleId, '', 'Snapshot', row.enabledCount);
  }
  pushRow('Operations', 'Open Support Tickets', '', 'Snapshot', dto.operations.openSupportTickets);
  pushRow('Operations', 'Active Incidents', '', 'Snapshot', dto.operations.activeIncidents);
  pushRow('Operations', 'Open Exceptions', '', 'Snapshot', dto.operations.openExceptions);
  pushRow('Operations', 'Failed Provisioning Jobs', '', 'Snapshot', dto.operations.failedProvisioningJobs);

  for (const pt of dto.timeseries.registrations) {
    pushRow('Timeseries Registrations', pt.bucket, '', 'Period', pt.registrations);
  }
  for (const pt of dto.timeseries.revenue) {
    pushRow('Timeseries Revenue (Minor Units)', pt.bucket, pt.currency, 'Period', pt.collectedMinor);
  }

  return [metadata, headers, ...rows].join('\n');
}

export function serializeLiveAnalyticsToJson(
  dto: PlatformAnalyticsDto
): string {
  return JSON.stringify(
    {
      source: 'GET /api/platform/v1/analytics',
      zeroPii: dto.zeroPii,
      reportingPeriod: dto.reportingPeriod,
      generatedAt: dto.generatedAt,
      data: dto,
    },
    null,
    2
  );
}
