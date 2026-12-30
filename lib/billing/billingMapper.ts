/**
 * Phase 87U: Pure Billing Mappers, Multi-Currency Formatters & Safety Guards
 *
 * Guarantees:
 * - Zero `any`, zero mock fallbacks, zero `Math.random()`.
 * - ISO-4217 currency formatting never infers currency from locale or defaults.
 * - `null` legacy scalar totals are NEVER converted to `0`.
 * - Multiple currencies are NEVER added together.
 * - `UNCONFIGURED` / `effectiveStatus: null` subscriptions are NEVER treated as active.
 * - `OUTCOME_UNKNOWN` and stale `INITIATING` payments are ALWAYS classified as
 *   uncertain states, NEVER as ordinary failures.
 * - Sensitive/internal metadata, recovery lease fields, idempotency keys, raw
 *   provider responses, request snapshots, and internal actor IDs are omitted.
 */

import {
  BILLING_CURRENCY_REGEX,
  BILLING_PAYMENT_SEARCH_REGEX,
  BILLING_PLAN_ID_REGEX,
  BILLING_SEARCH_REGEX,
  BILLING_UUID_REGEX,
  type BillingCurrencyFinancialSummaryDto,
  type BillingInvoiceDetailResponseDto,
  type BillingInvoiceListItemDto,
  type BillingInvoiceStatus,
  type BillingOverviewResponseDto,
  type BillingPaymentDetailResponseDto,
  type BillingPaymentDirectoryItemDto,
  type BillingPaymentOutcomeClassification,
  type BillingPaymentStatus,
  type BillingSanitizedPaymentDto,
  type BillingSubscriptionListItemDto,
  type BillingSubscriptionStatus,
  type BillingTenantSubscriptionDetailResponseDto,
} from "@/lib/api/billingContracts";
import { PlatformApiError } from "@/lib/api/dataSource";
import {
  sanitizeOverviewError,
  type SanitizedOverviewError,
} from "@/lib/overview/platformOverviewMapper";
import { formatDate } from "@/lib/utils/formatters";

export type BillingBadgeVariant =
  | "success"
  | "warning"
  | "error"
  | "info"
  | "purple"
  | "neutral";

export interface BillingStatusDisplay {
  code: string;
  label: string;
  variant: BillingBadgeVariant;
  description: string;
  isUncertain?: boolean;
  isFailure?: boolean;
  isConfigured?: boolean;
}

export interface SanitizedBillingError extends SanitizedOverviewError {
  isNotFound: boolean;
  isValidationError: boolean;
}

export interface FormattedBillingAmount {
  formatted: string;
  currencyCode: string | null;
  isAvailable: boolean;
}

export function isValidBillingUuid(value: string | null | undefined): boolean {
  if (!value || typeof value !== "string") return false;
  return BILLING_UUID_REGEX.test(value.trim());
}

export function normalizeBillingUuid(value: string | null | undefined): string | null {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  return BILLING_UUID_REGEX.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function shortBillingId(value: string | null | undefined): string {
  if (!value) return "—";
  const trimmed = value.trim();
  return trimmed.length > 8 ? `${trimmed.slice(0, 8)}…` : trimmed;
}

export function formatBillingDate(
  input: string | Date | null | undefined,
  includeTime = false
): string {
  if (!input) return "—";
  return formatDate(input, includeTime);
}

const DIAGNOSTIC_URI_REGEX =
  /\b(postgres(?:ql)?|rediss?|mongodb(?:\+srv)?|amqps?|https?):\/\/[^\s"'`<>]+/gi;
const DIAGNOSTIC_BEARER_REGEX = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const DIAGNOSTIC_KV_SECRET_REGEX =
  /\b(password|passwd|secret|token|apikey|api_key|pass|signature|verif[_-]?hash|signing[_-]?secret|authorization)=[^\s&;,"']+/gi;
const DIAGNOSTIC_PROVIDER_KEY_REGEX =
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9_-]{8,}\b/g;
const DIAGNOSTIC_JWT_REGEX =
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const DIAGNOSTIC_STACK_FRAME_REGEX =
  /\bat\s+[A-Za-z0-9_$.<>]+\s+\([^)]+:\d+:\d+\)/;
const DIAGNOSTIC_CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Defense-in-depth sanitizer for operator-facing diagnostic and descriptive
 * text rendered via standard React text nodes (never raw HTML).
 *
 * Strips control characters, stack traces, Bearer/JWT tokens, provider secret
 * key patterns, credentialed URIs, and inline `secret=...` pairs while
 * preserving meaningful error classifications and bounded length.
 */
export function sanitizeDiagnosticText(
  raw: string | null | undefined,
  maxLength = 300,
  options?: { singleLine?: boolean }
): string | null {
  if (typeof raw !== "string") return null;
  const withoutControls = raw.replace(DIAGNOSTIC_CONTROL_CHARS_REGEX, "");
  const normalized = options?.singleLine
    ? withoutControls.split(/\r?\n/)[0]?.trim() ?? ""
    : withoutControls.replace(/\r?\n+/g, " ").trim();

  if (!normalized) return null;

  if (DIAGNOSTIC_STACK_FRAME_REGEX.test(normalized)) {
    return "Operational error recorded (internal trace omitted).";
  }

  const scrubbed = normalized
    .replace(DIAGNOSTIC_URI_REGEX, (matched) => {
      const protocol = matched.split("://")[0] ?? "uri";
      return `${protocol}://[REDACTED]`;
    })
    .replace(DIAGNOSTIC_BEARER_REGEX, "Bearer [REDACTED]")
    .replace(DIAGNOSTIC_JWT_REGEX, "[REDACTED_JWT]")
    .replace(DIAGNOSTIC_PROVIDER_KEY_REGEX, "[REDACTED_KEY]")
    .replace(
      DIAGNOSTIC_KV_SECRET_REGEX,
      (_match, key: string) => `${key}=[REDACTED]`
    )
    .trim();

  if (!scrubbed) return null;
  return scrubbed.length > maxLength
    ? `${scrubbed.slice(0, maxLength - 1)}…`
    : scrubbed;
}

/**
 * Formats an integer minor-unit amount strictly using the supplied ISO-4217
 * currency code. Never infers currency from locale, never defaults to NGN/USD,
 * and never coerces `null` or non-finite values to `0`.
 */
export function formatBillingAmountParts(
  minorUnits: number | null | undefined,
  currencyCode: string | null | undefined,
  locale = "en-US"
): FormattedBillingAmount {
  if (
    minorUnits === null ||
    minorUnits === undefined ||
    typeof minorUnits !== "number" ||
    !Number.isFinite(minorUnits)
  ) {
    return { formatted: "—", currencyCode: null, isAvailable: false };
  }

  const normalizedCurrency =
    typeof currencyCode === "string" ? currencyCode.trim().toUpperCase() : "";
  if (!BILLING_CURRENCY_REGEX.test(normalizedCurrency)) {
    return { formatted: "—", currencyCode: null, isAvailable: false };
  }

  let fractionDigits = 2;
  try {
    const resolved = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: normalizedCurrency,
    }).resolvedOptions();
    if (typeof resolved.maximumFractionDigits === "number") {
      fractionDigits = resolved.maximumFractionDigits;
    }
  } catch {
    fractionDigits = 2;
  }

  const divisor = 10 ** fractionDigits;
  const majorUnits = minorUnits / divisor;

  try {
    const formatted = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: normalizedCurrency,
      currencyDisplay: "code",
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(majorUnits);
    return {
      formatted,
      currencyCode: normalizedCurrency,
      isAvailable: true,
    };
  } catch {
    return {
      formatted: `${normalizedCurrency} ${majorUnits.toLocaleString(locale, {
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      })}`,
      currencyCode: normalizedCurrency,
      isAvailable: true,
    };
  }
}

export function formatBillingAmount(
  minorUnits: number | null | undefined,
  currencyCode: string | null | undefined,
  locale = "en-US"
): string {
  return formatBillingAmountParts(minorUnits, currencyCode, locale).formatted;
}

export function sanitizeBillingError(error: unknown): SanitizedBillingError {
  const base = sanitizeOverviewError(error);
  const isNotFound = error instanceof PlatformApiError && error.isNotFound();
  const isValidationError =
    error instanceof PlatformApiError && error.isValidationError();
  return {
    ...base,
    isNotFound,
    isValidationError,
  };
}

export function validateBillingSearchInput(
  raw: string,
  mode: "general" | "payment" = "general"
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 160) {
    return "Search query must not exceed 160 characters.";
  }
  const regex =
    mode === "payment" ? BILLING_PAYMENT_SEARCH_REGEX : BILLING_SEARCH_REGEX;
  if (!regex.test(trimmed)) {
    return mode === "payment"
      ? "Search may contain letters, numbers, and ._:/%- characters only (no spaces)."
      : "Search may contain letters, numbers, spaces, and .:_/%- characters only.";
  }
  return null;
}

export function validateBillingCurrencyInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === "all") return null;
  if (!BILLING_CURRENCY_REGEX.test(trimmed)) {
    return "Currency filter must be a 3-letter ISO-4217 code (e.g. NGN, USD, GBP).";
  }
  return null;
}

export function validateBillingPlanIdInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 80 || !BILLING_PLAN_ID_REGEX.test(trimmed)) {
    return "Plan ID may contain letters, numbers, underscores, and hyphens only.";
  }
  return null;
}

export function formatEnumLabel(value: string | null | undefined): string {
  if (!value) return "—";
  return value
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

export function toIsoBoundary(
  dateValue: string,
  boundary: "start" | "end"
): string | undefined {
  const trimmed = dateValue.trim();
  if (!trimmed) return undefined;
  const suffix =
    boundary === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z";
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}${suffix}`
    : trimmed;
  const ms = Date.parse(candidate);
  if (Number.isNaN(ms)) return undefined;
  return new Date(ms).toISOString();
}

// ─── Workstream C: Billing Overview Multi-Currency View Model ───────────────

export interface BillingOverviewCurrencyBar {
  id: string;
  label: string;
  amountMinor: number;
  formatted: string;
  widthPercent: number;
  toneClass: string;
}

export interface BillingOverviewCurrencyCardModel {
  currency: string;
  collectedCash: {
    grossSettled: FormattedBillingAmount;
    netCollected: FormattedBillingAmount;
    pendingPayments: FormattedBillingAmount;
    totalInvoiced: FormattedBillingAmount;
    invoicePaid: FormattedBillingAmount;
    outstandingBalance: FormattedBillingAmount;
    overdueBalance: FormattedBillingAmount;
    totalRefunded: FormattedBillingAmount;
    invoiceRefunded: FormattedBillingAmount;
    pendingRefunds: FormattedBillingAmount;
    totalCreditNotes: FormattedBillingAmount;
    remainingCreditNotes: FormattedBillingAmount;
  };
  projectedRecurring: {
    mrr: FormattedBillingAmount;
    arr: FormattedBillingAmount;
  };
  counts: BillingCurrencyFinancialSummaryDto["counts"];
  cashChartBars: BillingOverviewCurrencyBar[];
}

export interface BillingOverviewViewModel {
  asOf: string;
  currencyMode: "empty" | "single_currency" | "multi_currency";
  currencies: string[];
  hasNullLegacyScalars: boolean;
  disclaimer: string;
  currencyCards: BillingOverviewCurrencyCardModel[];
  tenants: BillingOverviewResponseDto["tenants"];
  invoicesBreakdown: BillingOverviewResponseDto["invoicesBreakdown"];
  failedPaymentsCount: number;
  activeAddonsCount: number;
  subscriptionDistribution: BillingOverviewResponseDto["subscriptionDistribution"];
}

function buildSingleCurrencyBars(
  row: BillingCurrencyFinancialSummaryDto
): BillingOverviewCurrencyBar[] {
  const entries = [
    {
      id: "invoiced",
      label: "Total Invoiced",
      amountMinor: row.totalInvoicedMinor,
      toneClass: "bg-slate-500",
    },
    {
      id: "gross_collected",
      label: "Gross Settled Collections",
      amountMinor: row.actualCollectedRevenueMinor,
      toneClass: "bg-emerald-500",
    },
    {
      id: "net_collected",
      label: "Net Collected (After Refunds)",
      amountMinor: row.netCollectedRevenueMinor,
      toneClass: "bg-teal-600",
    },
    {
      id: "paid_invoices",
      label: "Paid Invoice Amount",
      amountMinor: row.invoicePaidMinor,
      toneClass: "bg-blue-500",
    },
    {
      id: "pending_payments",
      label: "Pending Payments",
      amountMinor: row.pendingPaymentsMinor,
      toneClass: "bg-sky-500",
    },
    {
      id: "outstanding",
      label: "Outstanding Balance",
      amountMinor: row.outstandingBalanceMinor,
      toneClass: "bg-amber-500",
    },
    {
      id: "overdue",
      label: "Overdue Balance",
      amountMinor: row.overdueBalanceMinor,
      toneClass: "bg-rose-500",
    },
    {
      id: "refunds",
      label: "Completed Refunds",
      amountMinor: row.totalRefundedMinor,
      toneClass: "bg-purple-500",
    },
    {
      id: "credit_notes",
      label: "Credit Notes Issued",
      amountMinor: row.totalCreditNotesMinor,
      toneClass: "bg-indigo-500",
    },
  ];

  const maxAbs = Math.max(
    1,
    ...entries.map((entry) => Math.abs(entry.amountMinor))
  );

  return entries.map((entry) => ({
    id: entry.id,
    label: entry.label,
    amountMinor: entry.amountMinor,
    formatted: formatBillingAmount(entry.amountMinor, row.currency),
    widthPercent:
      entry.amountMinor === 0
        ? 0
        : Math.max(2, Math.round((Math.abs(entry.amountMinor) / maxAbs) * 100)),
    toneClass: entry.toneClass,
  }));
}

export function mapBillingOverviewViewModel(
  dto: BillingOverviewResponseDto
): BillingOverviewViewModel {
  const { financialSummary } = dto;
  const breakdown = financialSummary.currencyBreakdown;

  const currencyMode: BillingOverviewViewModel["currencyMode"] =
    breakdown.length === 0
      ? "empty"
      : breakdown.length === 1
      ? "single_currency"
      : "multi_currency";

  const hasNullLegacyScalars =
    financialSummary.currency === null ||
    financialSummary.actualCollectedRevenueMinor === null ||
    financialSummary.netCollectedRevenueMinor === null ||
    financialSummary.pendingPaymentsMinor === null ||
    financialSummary.totalInvoicedMinor === null ||
    financialSummary.outstandingBalanceMinor === null ||
    financialSummary.overdueBalanceMinor === null ||
    financialSummary.totalRefundedMinor === null ||
    financialSummary.totalCreditNotesMinor === null ||
    financialSummary.projectedMrrMinor === null ||
    financialSummary.projectedArrMinor === null;

  const currencyCards: BillingOverviewCurrencyCardModel[] = breakdown.map(
    (row) => ({
      currency: row.currency,
      collectedCash: {
        grossSettled: formatBillingAmountParts(
          row.actualCollectedRevenueMinor,
          row.currency
        ),
        netCollected: formatBillingAmountParts(
          row.netCollectedRevenueMinor,
          row.currency
        ),
        pendingPayments: formatBillingAmountParts(
          row.pendingPaymentsMinor,
          row.currency
        ),
        totalInvoiced: formatBillingAmountParts(
          row.totalInvoicedMinor,
          row.currency
        ),
        invoicePaid: formatBillingAmountParts(
          row.invoicePaidMinor,
          row.currency
        ),
        outstandingBalance: formatBillingAmountParts(
          row.outstandingBalanceMinor,
          row.currency
        ),
        overdueBalance: formatBillingAmountParts(
          row.overdueBalanceMinor,
          row.currency
        ),
        totalRefunded: formatBillingAmountParts(
          row.totalRefundedMinor,
          row.currency
        ),
        invoiceRefunded: formatBillingAmountParts(
          row.invoiceRefundedMinor,
          row.currency
        ),
        pendingRefunds: formatBillingAmountParts(
          row.pendingRefundsMinor,
          row.currency
        ),
        totalCreditNotes: formatBillingAmountParts(
          row.totalCreditNotesMinor,
          row.currency
        ),
        remainingCreditNotes: formatBillingAmountParts(
          row.remainingCreditNotesMinor,
          row.currency
        ),
      },
      projectedRecurring: {
        mrr: formatBillingAmountParts(row.projectedMrrMinor, row.currency),
        arr: formatBillingAmountParts(row.projectedArrMinor, row.currency),
      },
      counts: row.counts,
      cashChartBars: buildSingleCurrencyBars(row),
    })
  );

  return {
    asOf: dto.asOf,
    currencyMode,
    currencies: breakdown.map((b) => b.currency),
    hasNullLegacyScalars,
    disclaimer: financialSummary.disclaimer,
    currencyCards,
    tenants: dto.tenants,
    invoicesBreakdown: dto.invoicesBreakdown,
    failedPaymentsCount: dto.failedPaymentsCount,
    activeAddonsCount: dto.activeAddonsCount,
    subscriptionDistribution: dto.subscriptionDistribution,
  };
}

// ─── Workstream D: Subscription Read-Only Status & View Models ──────────────

export function classifySubscriptionEffectiveStatus(
  effectiveStatus: BillingSubscriptionStatus | null
): BillingStatusDisplay {
  if (effectiveStatus === null) {
    return {
      code: "UNCONFIGURED",
      label: "Unconfigured",
      variant: "neutral",
      isConfigured: false,
      description:
        "No tenant_subscriptions state record exists yet. This profile is NOT an active subscription.",
    };
  }

  switch (effectiveStatus) {
    case "ACTIVE":
      return {
        code: "ACTIVE",
        label: "Active",
        variant: "success",
        isConfigured: true,
        description: "Subscription is active and entitled.",
      };
    case "TRIALING":
      return {
        code: "TRIALING",
        label: "Trialing",
        variant: "info",
        isConfigured: true,
        description: "Subscription is in an evaluation trial window.",
      };
    case "PAST_DUE":
      return {
        code: "PAST_DUE",
        label: "Past Due",
        variant: "warning",
        isConfigured: true,
        description: "Subscription has an overdue balance requiring settlement.",
      };
    case "GRACE_PERIOD":
      return {
        code: "GRACE_PERIOD",
        label: "Grace Period",
        variant: "warning",
        isConfigured: true,
        description: "Subscription is in a temporary grace window.",
      };
    case "SUSPENDED":
      return {
        code: "SUSPENDED",
        label: "Suspended",
        variant: "error",
        isConfigured: true,
        description: "Subscription access is currently suspended.",
      };
    case "CANCELLED":
      return {
        code: "CANCELLED",
        label: "Cancelled",
        variant: "error",
        isConfigured: true,
        description: "Subscription has been cancelled.",
      };
  }
}

export interface SubscriptionListRowViewModel {
  tenantId: string;
  organizationName: string;
  organizationSlug: string;
  organizationLifecycleStatus: string;
  planId: string;
  planVersion: number;
  billingCycle: string;
  currency: string;
  unitPrice: FormattedBillingAmount;
  effectiveStatus: BillingSubscriptionStatus | null;
  statusDisplay: BillingStatusDisplay;
  autoRenew: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  updatedAt: string;
}

export function mapSubscriptionListItem(
  dto: BillingSubscriptionListItemDto
): SubscriptionListRowViewModel {
  return {
    tenantId: dto.profile.tenantId,
    organizationName: dto.organizationName,
    organizationSlug: dto.organizationSlug,
    organizationLifecycleStatus: dto.organizationLifecycleStatus,
    planId: dto.profile.planId,
    planVersion: dto.profile.planVersion,
    billingCycle: dto.profile.billingCycle,
    currency: dto.profile.currency,
    unitPrice: formatBillingAmountParts(
      dto.profile.unitPriceMinor,
      dto.profile.currency
    ),
    effectiveStatus: dto.effectiveStatus,
    statusDisplay: classifySubscriptionEffectiveStatus(dto.effectiveStatus),
    autoRenew: dto.profile.autoRenew,
    cancelAtPeriodEnd: dto.profile.cancelAtPeriodEnd,
    currentPeriodEnd: dto.profile.currentPeriodEnd,
    updatedAt: dto.profile.updatedAt,
  };
}

export interface SubscriptionDetailViewModel {
  tenantId: string;
  organization: {
    id: string;
    name: string;
    slug: string;
    lifecycleStatus: string;
  };
  profileState: "ACTIVE_RECORD" | "STATE_ONLY" | "PROFILE_ONLY" | "UNCONFIGURED";
  effectiveStatus: BillingSubscriptionStatus | null;
  statusDisplay: BillingStatusDisplay;
  subscriptionState: {
    planId: string;
    status: BillingSubscriptionStatus;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
    updatedAt: string;
  } | null;
  commercialProfile: {
    planId: string;
    planVersion: number;
    billingCycle: string;
    currency: string;
    unitPrice: FormattedBillingAmount;
    billingEmail: string | null;
    taxExempt: boolean;
    autoRenew: boolean;
    cancelAtPeriodEnd: boolean;
    cancellationRequestedAt: string | null;
    cancellationReason: string | null;
    cancelledAt: string | null;
    suspendedAt: string | null;
    trialEndsAt: string | null;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    graceEndsAt: string | null;
    paymentFailureCount: number;
    lastPaymentFailedAt: string | null;
    lastInvoicedPeriodEnd: string | null;
    billingAnchorDay: number;
    usageCounters: Array<{ key: string; value: number }>;
    updatedAt: string;
  } | null;
  addons: Array<{
    id: string;
    code: string;
    name: string;
    quantity: number;
    currency: string;
    unitPrice: FormattedBillingAmount;
    status: string;
    activatedAt: string;
    expiresAt: string | null;
  }>;
  recentHistory: Array<{
    id: string;
    eventType: string;
    previousPlanId: string | null;
    newPlanId: string | null;
    previousStatus: string | null;
    newStatus: string | null;
    reason: string | null;
    actorType: string;
    createdAt: string;
  }>;
}

/**
 * Maps `GET /api/platform/v1/subscriptions/:tenantId` into a strictly sanitized
 * read-only view model. Intentionally omits `metadata`, `updatedBy`, `createdBy`,
 * `taxConfigId`, `correlationId`, `actorId`, and raw feature/module maps.
 */
export function mapSubscriptionDetail(
  dto: BillingTenantSubscriptionDetailResponseDto
): SubscriptionDetailViewModel {
  const effectiveStatus = dto.subscriptionState?.status ?? null;
  const profileState: SubscriptionDetailViewModel["profileState"] =
    dto.subscriptionState && dto.commercialProfile
      ? "ACTIVE_RECORD"
      : dto.subscriptionState
      ? "STATE_ONLY"
      : dto.commercialProfile
      ? "PROFILE_ONLY"
      : "UNCONFIGURED";

  return {
    tenantId: dto.tenantId,
    organization: {
      id: dto.organization.id,
      name: dto.organization.name,
      slug: dto.organization.slug,
      lifecycleStatus: dto.organization.lifecycleStatus,
    },
    profileState,
    effectiveStatus,
    statusDisplay: classifySubscriptionEffectiveStatus(effectiveStatus),
    subscriptionState: dto.subscriptionState
      ? {
          planId: dto.subscriptionState.planId,
          status: dto.subscriptionState.status,
          trialEndsAt: dto.subscriptionState.trialEndsAt,
          currentPeriodEnd: dto.subscriptionState.currentPeriodEnd,
          updatedAt: dto.subscriptionState.updatedAt,
        }
      : null,
    commercialProfile: dto.commercialProfile
      ? {
          planId: dto.commercialProfile.planId,
          planVersion: dto.commercialProfile.planVersion,
          billingCycle: dto.commercialProfile.billingCycle,
          currency: dto.commercialProfile.currency,
          unitPrice: formatBillingAmountParts(
            dto.commercialProfile.unitPriceMinor,
            dto.commercialProfile.currency
          ),
          billingEmail: dto.commercialProfile.billingEmail,
          taxExempt: dto.commercialProfile.taxExempt,
          autoRenew: dto.commercialProfile.autoRenew,
          cancelAtPeriodEnd: dto.commercialProfile.cancelAtPeriodEnd,
          cancellationRequestedAt:
            dto.commercialProfile.cancellationRequestedAt,
          cancellationReason: sanitizeDiagnosticText(
            dto.commercialProfile.cancellationReason,
            400
          ),
          cancelledAt: dto.commercialProfile.cancelledAt,
          suspendedAt: dto.commercialProfile.suspendedAt,
          trialEndsAt: dto.commercialProfile.trialEndsAt,
          currentPeriodStart: dto.commercialProfile.currentPeriodStart,
          currentPeriodEnd: dto.commercialProfile.currentPeriodEnd,
          graceEndsAt: dto.commercialProfile.graceEndsAt,
          paymentFailureCount: dto.commercialProfile.paymentFailureCount,
          lastPaymentFailedAt: dto.commercialProfile.lastPaymentFailedAt,
          lastInvoicedPeriodEnd: dto.commercialProfile.lastInvoicedPeriodEnd,
          billingAnchorDay: dto.commercialProfile.billingAnchorDay,
          usageCounters: Object.entries(dto.commercialProfile.usageCounters)
            .filter(([, value]) => Number.isFinite(value))
            .map(([key, value]) => ({ key, value })),
          updatedAt: dto.commercialProfile.updatedAt,
        }
      : null,
    addons: dto.addons.map(({ assignment, addon }) => ({
      id: assignment.id,
      code: addon.code,
      name: addon.name,
      quantity: assignment.quantity,
      currency: assignment.currency,
      unitPrice: formatBillingAmountParts(
        assignment.unitPriceMinor,
        assignment.currency
      ),
      status: assignment.status,
      activatedAt: assignment.activatedAt,
      expiresAt: assignment.expiresAt,
    })),
    recentHistory: dto.recentHistory.map((entry) => ({
      id: entry.id,
      eventType: entry.eventType,
      previousPlanId: entry.previousPlanId,
      newPlanId: entry.newPlanId,
      previousStatus: entry.previousStatus,
      newStatus: entry.newStatus,
      reason: sanitizeDiagnosticText(entry.reason, 400),
      actorType: entry.actorType,
      createdAt: entry.createdAt,
    })),
  };
}

// ─── Workstream E: Invoice Read-Only Status & View Models ───────────────────

export function classifyInvoiceStatus(
  status: BillingInvoiceStatus
): BillingStatusDisplay {
  switch (status) {
    case "PAID":
      return {
        code: "PAID",
        label: "Paid",
        variant: "success",
        description: "Invoice balance is fully settled.",
      };
    case "PARTIALLY_PAID":
      return {
        code: "PARTIALLY_PAID",
        label: "Partially Paid",
        variant: "warning",
        description: "Partial settlement recorded; remaining balance is due.",
      };
    case "ISSUED":
      return {
        code: "ISSUED",
        label: "Issued / Outstanding",
        variant: "info",
        description: "Invoice has been issued and is awaiting full payment.",
      };
    case "PAST_DUE":
      return {
        code: "PAST_DUE",
        label: "Overdue",
        variant: "error",
        description: "Invoice due date has passed with an unpaid balance.",
      };
    case "VOID":
      return {
        code: "VOID",
        label: "Void",
        variant: "neutral",
        description: "Invoice has been voided and is no longer payable.",
      };
    case "CREDITED":
      return {
        code: "CREDITED",
        label: "Credited",
        variant: "purple",
        description: "Invoice has been offset by a credit note.",
      };
    case "DRAFT":
      return {
        code: "DRAFT",
        label: "Draft",
        variant: "neutral",
        description: "Draft invoice not yet issued.",
      };
  }
}

export interface InvoiceListRowViewModel {
  id: string;
  tenantId: string;
  organizationName: string;
  invoiceNumber: string;
  billingCycle: string;
  currency: string;
  status: BillingInvoiceStatus;
  statusDisplay: BillingStatusDisplay;
  periodStart: string;
  periodEnd: string;
  issuedAt: string | null;
  dueAt: string;
  paidAt: string | null;
  voidedAt: string | null;
  subtotal: FormattedBillingAmount;
  discountTotal: FormattedBillingAmount;
  taxTotal: FormattedBillingAmount;
  adjustmentTotal: FormattedBillingAmount;
  total: FormattedBillingAmount;
  amountPaid: FormattedBillingAmount;
  amountRefunded: FormattedBillingAmount;
  creditApplied: FormattedBillingAmount;
  balanceDue: FormattedBillingAmount;
  hasRemainingBalance: boolean;
}

export function mapInvoiceListItem(
  dto: BillingInvoiceListItemDto
): InvoiceListRowViewModel {
  const inv = dto.invoice;
  return {
    id: inv.id,
    tenantId: inv.tenantId,
    organizationName: dto.organizationName,
    invoiceNumber: inv.invoiceNumber,
    billingCycle: inv.billingCycle,
    currency: inv.currency,
    status: inv.status,
    statusDisplay: classifyInvoiceStatus(inv.status),
    periodStart: inv.periodStart,
    periodEnd: inv.periodEnd,
    issuedAt: inv.issuedAt,
    dueAt: inv.dueAt,
    paidAt: inv.paidAt,
    voidedAt: inv.voidedAt,
    subtotal: formatBillingAmountParts(inv.subtotalMinor, inv.currency),
    discountTotal: formatBillingAmountParts(
      inv.discountTotalMinor,
      inv.currency
    ),
    taxTotal: formatBillingAmountParts(inv.taxTotalMinor, inv.currency),
    adjustmentTotal: formatBillingAmountParts(
      inv.adjustmentTotalMinor,
      inv.currency
    ),
    total: formatBillingAmountParts(inv.totalMinor, inv.currency),
    amountPaid: formatBillingAmountParts(inv.amountPaidMinor, inv.currency),
    amountRefunded: formatBillingAmountParts(
      inv.amountRefundedMinor,
      inv.currency
    ),
    creditApplied: formatBillingAmountParts(
      inv.creditAppliedMinor,
      inv.currency
    ),
    balanceDue: formatBillingAmountParts(inv.balanceDueMinor, inv.currency),
    hasRemainingBalance: inv.balanceDueMinor > 0 && inv.status !== "VOID",
  };
}

export interface InvoiceDetailViewModel {
  invoice: {
    id: string;
    tenantId: string;
    invoiceNumber: string;
    billingCycle: string;
    currency: string;
    status: BillingInvoiceStatus;
    statusDisplay: BillingStatusDisplay;
    periodStart: string;
    periodEnd: string;
    issuedAt: string | null;
    dueAt: string;
    paidAt: string | null;
    voidedAt: string | null;
    voidReason: string | null;
    notes: string | null;
    subtotal: FormattedBillingAmount;
    discountTotal: FormattedBillingAmount;
    taxTotal: FormattedBillingAmount;
    adjustmentTotal: FormattedBillingAmount;
    total: FormattedBillingAmount;
    amountPaid: FormattedBillingAmount;
    amountRefunded: FormattedBillingAmount;
    creditApplied: FormattedBillingAmount;
    balanceDue: FormattedBillingAmount;
  };
  lineItems: Array<{
    id: string;
    lineType: string;
    description: string;
    quantity: number;
    unitAmount: FormattedBillingAmount;
    lineTotal: FormattedBillingAmount;
    taxAmount: FormattedBillingAmount;
  }>;
  payments: Array<{
    id: string;
    provider: string;
    providerReference: string;
    amount: FormattedBillingAmount;
    status: BillingPaymentStatus;
    displayState: BillingStatusDisplay;
    verifiedByWebhook: boolean;
    verifiedAt: string | null;
    reconciledAt: string | null;
    createdAt: string;
  }>;
  adjustments: Array<{
    id: string;
    adjustmentType: string;
    status: string;
    amount: FormattedBillingAmount;
    reason: string;
    appliedAt: string | null;
    createdAt: string;
  }>;
}

/**
 * Maps verified `GET /api/platform/v1/billing/invoices/:id` into a sanitized
 * view model. Omits line-item `metadata`, invoice `createdBy`/`discountCodeId`/
 * `taxConfigId`, adjustment operator IDs, and internal payment recovery fields.
 */
export function mapInvoiceDetail(
  dto: BillingInvoiceDetailResponseDto
): InvoiceDetailViewModel {
  const inv = dto.invoice;
  return {
    invoice: {
      id: inv.id,
      tenantId: inv.tenantId,
      invoiceNumber: inv.invoiceNumber,
      billingCycle: inv.billingCycle,
      currency: inv.currency,
      status: inv.status,
      statusDisplay: classifyInvoiceStatus(inv.status),
      periodStart: inv.periodStart,
      periodEnd: inv.periodEnd,
      issuedAt: inv.issuedAt,
      dueAt: inv.dueAt,
      paidAt: inv.paidAt,
      voidedAt: inv.voidedAt,
      voidReason: sanitizeDiagnosticText(inv.voidReason, 400),
      notes: sanitizeDiagnosticText(inv.notes, 600),
      subtotal: formatBillingAmountParts(inv.subtotalMinor, inv.currency),
      discountTotal: formatBillingAmountParts(
        inv.discountTotalMinor,
        inv.currency
      ),
      taxTotal: formatBillingAmountParts(inv.taxTotalMinor, inv.currency),
      adjustmentTotal: formatBillingAmountParts(
        inv.adjustmentTotalMinor,
        inv.currency
      ),
      total: formatBillingAmountParts(inv.totalMinor, inv.currency),
      amountPaid: formatBillingAmountParts(inv.amountPaidMinor, inv.currency),
      amountRefunded: formatBillingAmountParts(
        inv.amountRefundedMinor,
        inv.currency
      ),
      creditApplied: formatBillingAmountParts(
        inv.creditAppliedMinor,
        inv.currency
      ),
      balanceDue: formatBillingAmountParts(inv.balanceDueMinor, inv.currency),
    },
    lineItems: dto.lineItems.map((line) => ({
      id: line.id,
      lineType: line.lineType,
      description: line.description,
      quantity: line.quantity,
      unitAmount: formatBillingAmountParts(line.unitAmountMinor, inv.currency),
      lineTotal: formatBillingAmountParts(line.lineTotalMinor, inv.currency),
      taxAmount: formatBillingAmountParts(line.taxMinor, inv.currency),
    })),
    payments: dto.payments.map((payment) => ({
      id: payment.id,
      provider: payment.provider,
      providerReference: payment.providerReference,
      amount: formatBillingAmountParts(payment.amountMinor, payment.currency),
      status: payment.status,
      displayState: classifyPaymentDisplayState(payment),
      verifiedByWebhook: payment.verifiedByWebhook,
      verifiedAt: payment.verifiedAt,
      reconciledAt: payment.reconciledAt,
      createdAt: payment.createdAt,
    })),
    adjustments: dto.adjustments.map((adj) => ({
      id: adj.id,
      adjustmentType: adj.adjustmentType,
      status: adj.status,
      amount: formatBillingAmountParts(adj.amountMinor, adj.currency),
      reason: sanitizeDiagnosticText(adj.reason, 400) ?? "",
      appliedAt: adj.appliedAt,
      createdAt: adj.createdAt,
    })),
  };
}

// ─── Workstream F: Payment Read-Only & Uncertain-Outcome Classification ─────

export function classifyPaymentDisplayState(
  payment: Pick<
    BillingSanitizedPaymentDto,
    "status" | "lifecycleSummary"
  >
): BillingStatusDisplay {
  const { status, lifecycleSummary } = payment;
  const { initState, outcomeClassification, isStale } = lifecycleSummary;

  // CRITICAL SAFETY INVARIANT:
  // `OUTCOME_UNKNOWN` and stale `INITIATING` MUST ALWAYS be presented as
  // uncertain states — NEVER as ordinary/confirmed failures.
  if (
    outcomeClassification === "OUTCOME_UNKNOWN" ||
    initState === "OUTCOME_UNKNOWN"
  ) {
    return {
      code: "OUTCOME_UNKNOWN",
      label: "Outcome Unknown (Uncertain)",
      variant: "warning",
      isUncertain: true,
      isFailure: false,
      description:
        "The payment outcome could not be confirmed with the provider. This is an uncertain state, not a confirmed failure. Do not assume non-payment or trigger duplicate attempts.",
    };
  }

  if (status === "PENDING" && initState === "INITIATING" && isStale) {
    return {
      code: "STALE_INITIATING",
      label: "Stale Initiating (Uncertain)",
      variant: "warning",
      isUncertain: true,
      isFailure: false,
      description:
        "Checkout initialization remained open past the expected threshold without confirmation. Treat this payment as uncertain rather than failed.",
    };
  }

  if (status === "PENDING" && initState === "INITIATING") {
    return {
      code: "INITIATING",
      label: "Initiating",
      variant: "info",
      isUncertain: true,
      isFailure: false,
      description:
        "Checkout initialization is currently in progress. Final payment outcome is not yet confirmed.",
    };
  }

  if (status === "SUCCEEDED") {
    return {
      code: "SUCCEEDED",
      label: "Succeeded",
      variant: "success",
      isUncertain: false,
      isFailure: false,
      description: "Payment has settled successfully.",
    };
  }

  if (status === "PARTIALLY_REFUNDED") {
    return {
      code: "PARTIALLY_REFUNDED",
      label: "Partially Refunded",
      variant: "purple",
      isUncertain: false,
      isFailure: false,
      description: "Payment settled and was subsequently partially refunded.",
    };
  }

  if (status === "REFUNDED") {
    return {
      code: "REFUNDED",
      label: "Refunded",
      variant: "neutral",
      isUncertain: false,
      isFailure: false,
      description: "Payment settled and was subsequently refunded in full.",
    };
  }

  if (status === "FAILED") {
    return {
      code: "FAILED",
      label: "Failed",
      variant: "error",
      isUncertain: false,
      isFailure: true,
      description: "Payment was definitively rejected or failed.",
    };
  }

  if (status === "CANCELLED") {
    if (outcomeClassification === "EXPIRED" || initState === "EXPIRED") {
      return {
        code: "EXPIRED",
        label: "Expired",
        variant: "neutral",
        isUncertain: false,
        isFailure: false,
        description: "Checkout session expired before payment completed.",
      };
    }
    return {
      code: "CANCELLED",
      label: "Cancelled",
      variant: "error",
      isUncertain: false,
      isFailure: true,
      description: "Payment was cancelled.",
    };
  }

  if (status === "AUTHORIZED") {
    return {
      code: "AUTHORIZED",
      label: "Authorized — Awaiting Verification",
      variant: "info",
      isUncertain: true,
      isFailure: false,
      description: "Payment is authorized and awaiting final verification.",
    };
  }

  if (outcomeClassification === "MANUAL_PENDING") {
    return {
      code: "MANUAL_PENDING",
      label: "Manual Pending",
      variant: "info",
      isUncertain: false,
      isFailure: false,
      description: "Bank transfer or manual payment awaiting verification.",
    };
  }

  if (outcomeClassification === "EXPIRED" || initState === "EXPIRED") {
    return {
      code: "EXPIRED",
      label: "Expired",
      variant: "neutral",
      isUncertain: false,
      isFailure: false,
      description: "Checkout session expired before settlement.",
    };
  }

  if (outcomeClassification === "INITIALIZED_AWAITING_PAYMENT") {
    return {
      code: "INITIALIZED_AWAITING_PAYMENT",
      label: "Awaiting Payment",
      variant: "info",
      isUncertain: false,
      isFailure: false,
      description: "Checkout initialized; awaiting payer completion.",
    };
  }

  const rawStatus = typeof status === "string" ? status.trim().toUpperCase() : "";
  if (rawStatus === "PROCESSING") {
    return {
      code: "PROCESSING",
      label: "Processing (Unconfirmed)",
      variant: "warning",
      isUncertain: true,
      isFailure: false,
      description:
        "Payment is currently processing. Treat as unresolved until confirmed by provider verification or webhook.",
    };
  }

  if (rawStatus === "INITIATING") {
    return {
      code: "INITIATING",
      label: "Initiating",
      variant: "info",
      isUncertain: true,
      isFailure: false,
      description:
        "Payment initialization is in progress. Final outcome is not yet confirmed.",
    };
  }

  if (rawStatus && rawStatus !== "PENDING") {
    return {
      code: rawStatus,
      label: formatEnumLabel(rawStatus),
      variant: "neutral",
      isUncertain: true,
      isFailure: false,
      description:
        "Backend returned an unrecognized payment status. No outcome assumption is made.",
    };
  }

  return {
    code: "PENDING_VERIFICATION",
    label: "Pending Verification",
    variant: "warning",
    isUncertain: true,
    isFailure: false,
    description:
      "Payment outcome is pending confirmation. Treat as unconfirmed rather than failed.",
  };
}

export function formatOutcomeClassificationLabel(
  classification: BillingPaymentOutcomeClassification
): string {
  switch (classification) {
    case "SETTLED":
      return "Settled";
    case "INITIALIZED_AWAITING_PAYMENT":
      return "Awaiting Payment";
    case "AWAITING_VERIFICATION":
      return "Awaiting Verification";
    case "OUTCOME_UNKNOWN":
      return "Outcome Unknown (Uncertain)";
    case "DEFINITIVE_REJECTION":
      return "Definitive Rejection";
    case "EXPIRED":
      return "Expired";
    case "MANUAL_PENDING":
      return "Manual Pending";
  }
}

export interface PaymentListRowViewModel {
  id: string;
  tenantId: string;
  organizationName: string;
  organizationSlug: string;
  invoiceId: string;
  invoiceNumber: string;
  invoiceStatus: BillingInvoiceStatus;
  provider: string;
  providerReference: string;
  providerTransactionId: string | null;
  currency: string;
  amount: FormattedBillingAmount;
  status: BillingPaymentStatus;
  outcomeClassification: BillingPaymentOutcomeClassification;
  outcomeLabel: string;
  displayState: BillingStatusDisplay;
  isUncertain: boolean;
  isStale: boolean;
  verifiedByWebhook: boolean;
  verifiedAt: string | null;
  reconciledAt: string | null;
  openExceptionCount: number;
  hasOpenException: boolean;
  createdAt: string;
  updatedAt: string;
}

export function mapPaymentDirectoryItem(
  dto: BillingPaymentDirectoryItemDto
): PaymentListRowViewModel {
  const displayState = classifyPaymentDisplayState(dto);
  return {
    id: dto.id,
    tenantId: dto.tenantId,
    organizationName: dto.organization.name,
    organizationSlug: dto.organization.slug,
    invoiceId: dto.invoice.id,
    invoiceNumber: dto.invoice.invoiceNumber,
    invoiceStatus: dto.invoice.status,
    provider: dto.provider,
    providerReference: dto.providerReference,
    providerTransactionId: dto.providerTransactionId,
    currency: dto.currency,
    amount: formatBillingAmountParts(dto.amountMinor, dto.currency),
    status: dto.status,
    outcomeClassification: dto.lifecycleSummary.outcomeClassification,
    outcomeLabel: formatOutcomeClassificationLabel(
      dto.lifecycleSummary.outcomeClassification
    ),
    displayState,
    isUncertain: Boolean(displayState.isUncertain),
    isStale: dto.lifecycleSummary.isStale,
    verifiedByWebhook: dto.verifiedByWebhook,
    verifiedAt: dto.verifiedAt,
    reconciledAt: dto.reconciledAt,
    openExceptionCount: dto.openExceptionCount,
    hasOpenException: dto.hasOpenException,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

export interface PaymentDetailViewModel {
  payment: {
    id: string;
    tenantId: string;
    invoiceId: string;
    provider: string;
    providerReference: string;
    providerTransactionId: string | null;
    currency: string;
    amount: FormattedBillingAmount;
    status: BillingPaymentStatus;
    displayState: BillingStatusDisplay;
    outcomeLabel: string;
    initStateLabel: string | null;
    attemptCount: number;
    lastAttemptAt: string | null;
    lastErrorKind: string | null;
    lastErrorCode: string | null;
    failureCode: string | null;
    failureReason: string | null;
    isUncertain: boolean;
    isStale: boolean;
    verifiedByWebhook: boolean;
    verifiedAt: string | null;
    reconciledAt: string | null;
    openExceptionCount: number;
    createdAt: string;
    updatedAt: string;
  };
  organization: {
    id: string;
    name: string;
    slug: string;
    lifecycleStatus: string;
  };
  invoice: {
    id: string;
    invoiceNumber: string;
    billingCycle: string;
    status: BillingInvoiceStatus;
    statusDisplay: BillingStatusDisplay;
    currency: string;
    total: FormattedBillingAmount;
    amountPaid: FormattedBillingAmount;
    amountRefunded: FormattedBillingAmount;
    creditApplied: FormattedBillingAmount;
    balanceDue: FormattedBillingAmount;
    dueAt: string;
    issuedAt: string | null;
    paidAt: string | null;
    voidedAt: string | null;
  };
  relatedExceptions: {
    items: Array<{
      id: string;
      exceptionCode: string;
      category: string;
      severity: string;
      status: string;
      title: string;
      description: string;
      slaDueAt: string | null;
      resolvedAt: string | null;
      createdAt: string;
    }>;
    openCount: number;
    truncated: boolean;
    limit: number;
  };
  auditHistory: {
    items: Array<{
      id: string;
      occurredAt: string;
      action: string;
      outcome: string;
      actorType: string;
      resourceType: string;
    }>;
    truncated: boolean;
    limit: number;
  };
}

/**
 * Maps `GET /api/platform/v1/billing/payments/:id` into a safe read-only view
 * model. Explicitly omits `recoveryLease*`, `hasActiveRecoveryLease`,
 * `recoveryAttemptCount`, `rawProviderResponse`, `checkoutUrl`,
 * `idempotencyKey`, `requestSnapshot`, raw exception `summary`, and raw audit
 * `summary`/`actorId` metadata.
 */
export function mapPaymentDetail(
  dto: BillingPaymentDetailResponseDto
): PaymentDetailViewModel {
  const { payment, organization, invoice, lifecycleSummary } = dto;
  const displayState = classifyPaymentDisplayState(payment);
  return {
    payment: {
      id: payment.id,
      tenantId: payment.tenantId,
      invoiceId: payment.invoiceId,
      provider: payment.provider,
      providerReference: payment.providerReference,
      providerTransactionId: payment.providerTransactionId,
      currency: payment.currency,
      amount: formatBillingAmountParts(payment.amountMinor, payment.currency),
      status: payment.status,
      displayState,
      outcomeLabel: formatOutcomeClassificationLabel(
        lifecycleSummary.outcomeClassification
      ),
      initStateLabel: lifecycleSummary.initState
        ? formatEnumLabel(lifecycleSummary.initState)
        : null,
      attemptCount: lifecycleSummary.attemptCount,
      lastAttemptAt: lifecycleSummary.lastAttemptAt,
      lastErrorKind: lifecycleSummary.lastErrorKind,
      lastErrorCode: lifecycleSummary.lastErrorCode,
      failureCode: displayState.isFailure ? payment.failureCode : null,
      failureReason: sanitizeDiagnosticText(payment.failureReason, 400),
      isUncertain: Boolean(displayState.isUncertain),
      isStale: lifecycleSummary.isStale,
      verifiedByWebhook: payment.verifiedByWebhook,
      verifiedAt: payment.verifiedAt,
      reconciledAt: payment.reconciledAt,
      openExceptionCount: payment.openExceptionCount,
      createdAt: payment.createdAt,
      updatedAt: payment.updatedAt,
    },
    organization: {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      lifecycleStatus: organization.lifecycleStatus,
    },
    invoice: {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      billingCycle: invoice.billingCycle,
      status: invoice.status,
      statusDisplay: classifyInvoiceStatus(invoice.status),
      currency: invoice.currency,
      total: formatBillingAmountParts(invoice.totalMinor, invoice.currency),
      amountPaid: formatBillingAmountParts(
        invoice.amountPaidMinor,
        invoice.currency
      ),
      amountRefunded: formatBillingAmountParts(
        invoice.amountRefundedMinor,
        invoice.currency
      ),
      creditApplied: formatBillingAmountParts(
        invoice.creditAppliedMinor,
        invoice.currency
      ),
      balanceDue: formatBillingAmountParts(
        invoice.balanceDueMinor,
        invoice.currency
      ),
      dueAt: invoice.dueAt,
      issuedAt: invoice.issuedAt,
      paidAt: invoice.paidAt,
      voidedAt: invoice.voidedAt,
    },
    relatedExceptions: {
      items: dto.relatedExceptions.items.map((exc) => ({
        id: exc.id,
        exceptionCode: exc.exceptionCode,
        category: exc.category,
        severity: exc.severity,
        status: exc.status,
        title: sanitizeDiagnosticText(exc.title, 200, { singleLine: true }) ?? exc.exceptionCode,
        description: sanitizeDiagnosticText(exc.description, 400) ?? "",
        slaDueAt: exc.slaDueAt,
        resolvedAt: exc.resolvedAt,
        createdAt: exc.createdAt,
      })),
      openCount: dto.relatedExceptions.openCount,
      truncated: dto.relatedExceptions.truncated,
      limit: dto.relatedExceptions.limit,
    },
    auditHistory: {
      items: dto.auditHistory.items.map((ev) => ({
        id: ev.id,
        occurredAt: ev.occurredAt,
        action: ev.action,
        outcome: ev.outcome,
        actorType: ev.actorType,
        resourceType: ev.resourceType,
      })),
      truncated: dto.auditHistory.truncated,
      limit: dto.auditHistory.limit,
    },
  };
}

export interface PaymentsPageOperationalBreakdown {
  pageCount: number;
  byStatus: Array<{ status: string; label: string; count: number }>;
  byProvider: Array<{ provider: string; label: string; count: number }>;
  failedCount: number;
  pendingCount: number;
  processingOrAuthorizedCount: number;
  uncertainCount: number;
  staleInitiatingCount: number;
  openExceptionRowsCount: number;
}

/**
 * Summarizes **counts only** for the currently displayed page of payments.
 * Intentionally never computes monetary sums across a filtered page or across
 * multiple currencies; currency-specific financial totals come exclusively from
 * backend aggregation endpoints such as `GET /api/platform/v1/billing/reconciliation`.
 */
export function summarizePaymentsPageCounts(
  rows: readonly PaymentListRowViewModel[]
): PaymentsPageOperationalBreakdown {
  const statusMap = new Map<string, number>();
  const providerMap = new Map<string, number>();
  let failedCount = 0;
  let pendingCount = 0;
  let processingOrAuthorizedCount = 0;
  let uncertainCount = 0;
  let staleInitiatingCount = 0;
  let openExceptionRowsCount = 0;

  for (const row of rows) {
    statusMap.set(row.status, (statusMap.get(row.status) ?? 0) + 1);
    providerMap.set(row.provider, (providerMap.get(row.provider) ?? 0) + 1);

    if (row.displayState.isFailure) {
      failedCount += 1;
    }
    if (row.status === "PENDING") {
      pendingCount += 1;
    }
    if (
      row.status === "AUTHORIZED" ||
      String(row.status).toUpperCase() === "PROCESSING"
    ) {
      processingOrAuthorizedCount += 1;
    }
    if (row.isUncertain) {
      uncertainCount += 1;
    }
    if (row.displayState.code === "STALE_INITIATING") {
      staleInitiatingCount += 1;
    }
    if (row.hasOpenException) {
      openExceptionRowsCount += 1;
    }
  }

  return {
    pageCount: rows.length,
    byStatus: Array.from(statusMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([status, count]) => ({
        status,
        label: formatEnumLabel(status),
        count,
      })),
    byProvider: Array.from(providerMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([provider, count]) => ({
        provider,
        label: formatEnumLabel(provider),
        count,
      })),
    failedCount,
    pendingCount,
    processingOrAuthorizedCount,
    uncertainCount,
    staleInitiatingCount,
    openExceptionRowsCount,
  };
}
