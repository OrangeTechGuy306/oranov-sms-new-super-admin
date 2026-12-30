/**
 * Lightweight, zero-dependency query serialization, pagination builders,
 * predictable query keys, and mutation-triggered invalidation helpers
 * for Super Admin platform API services.
 */

export type PlatformQueryScalar = string | number | boolean | Date;
export type PlatformQueryParamValue =
  | PlatformQueryScalar
  | ReadonlyArray<PlatformQueryScalar | null | undefined>
  | null
  | undefined;

export type PlatformQueryParams = Record<string, PlatformQueryParamValue>;

export interface PlatformListQueryInput {
  page?: number;
  limit?: number;
  search?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  status?: string;
}

function serializeScalar(value: PlatformQueryScalar): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function serializePlatformQueryParams(
  params?: PlatformQueryParams,
  options?: { sortKeys?: boolean }
): string {
  if (!params) {
    return "";
  }
  const searchParams = new URLSearchParams();
  const keys = options?.sortKeys
    ? Object.keys(params).sort()
    : Object.keys(params);

  for (const key of keys) {
    const rawValue = params[key];
    if (rawValue === undefined || rawValue === null) {
      continue;
    }

    if (Array.isArray(rawValue)) {
      for (const item of rawValue) {
        if (item === undefined || item === null) continue;
        const serialized = serializeScalar(item);
        if (serialized !== null) {
          searchParams.append(key, serialized);
        }
      }
      continue;
    }

    const serialized = serializeScalar(rawValue as PlatformQueryScalar);
    if (serialized !== null) {
      searchParams.set(key, serialized);
    }
  }

  return searchParams.toString();
}

export function appendPlatformQueryParams(
  baseUrl: string,
  params?: PlatformQueryParams
): string {
  const query = serializePlatformQueryParams(params);
  if (!query) {
    return baseUrl;
  }
  return baseUrl.includes("?") ? `${baseUrl}&${query}` : `${baseUrl}?${query}`;
}

export function buildPlatformListQuery<TInput extends object = PlatformListQueryInput>(
  input?: TInput,
  defaults?: { defaultPage?: number; defaultLimit?: number; maxLimit?: number }
): PlatformQueryParams {
  const result: PlatformQueryParams = {};
  if (!input) {
    if (defaults?.defaultPage !== undefined) result.page = defaults.defaultPage;
    if (defaults?.defaultLimit !== undefined) result.limit = defaults.defaultLimit;
    return result;
  }

  const maxLimit = defaults?.maxLimit ?? 200;
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null) {
      continue;
    }
    if (key === "page") {
      const n = Number(value);
      if (Number.isInteger(n) && n >= 1) {
        result.page = n;
      }
      continue;
    }
    if (key === "limit") {
      const n = Number(value);
      if (Number.isInteger(n) && n >= 1) {
        result.limit = Math.min(n, maxLimit);
      }
      continue;
    }
    if (key === "sortOrder") {
      if (value === "asc" || value === "desc") {
        result.sortOrder = value;
      }
      continue;
    }
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length > 0 && trimmed.toUpperCase() !== "ALL") {
        result[key] = trimmed;
      }
      continue;
    }
    result[key] = value as PlatformQueryParamValue;
  }

  if (result.page === undefined && defaults?.defaultPage !== undefined) {
    result.page = defaults.defaultPage;
  }
  if (result.limit === undefined && defaults?.defaultLimit !== undefined) {
    result.limit = Math.min(defaults.defaultLimit, maxLimit);
  }

  return result;
}

export type PlatformQueryKey = readonly [string, ...Array<string | number | undefined>];

function normalizeKeySuffix(params?: PlatformQueryParams): string | undefined {
  const serialized = serializePlatformQueryParams(params, { sortKeys: true });
  return serialized || undefined;
}

export const platformQueryKeys = {
  all: ["platform"] as const,
  overview: () => ["platform", "overview"] as const,
  organizations: {
    all: ["platform", "organizations"] as const,
    list: (params?: PlatformQueryParams) =>
      ["platform", "organizations", "list", normalizeKeySuffix(params)] as const,
    detail: (organizationId: string) =>
      ["platform", "organizations", "detail", organizationId] as const,
  },
  plans: {
    all: ["platform", "plans"] as const,
    list: (params?: PlatformQueryParams) =>
      ["platform", "plans", "list", normalizeKeySuffix(params)] as const,
    compare: () => ["platform", "plans", "compare"] as const,
    versions: (planId: string) =>
      ["platform", "plans", "versions", planId] as const,
    addons: () => ["platform", "plans", "addons"] as const,
  },
  subscriptions: {
    all: ["platform", "subscriptions"] as const,
    list: (params?: PlatformQueryParams) =>
      ["platform", "subscriptions", "list", normalizeKeySuffix(params)] as const,
    detail: (tenantId: string) =>
      ["platform", "subscriptions", "detail", tenantId] as const,
    history: (tenantId: string) =>
      ["platform", "subscriptions", "history", tenantId] as const,
  },
  billing: {
    all: ["platform", "billing"] as const,
    overview: () => ["platform", "billing", "overview"] as const,
    analytics: (params?: PlatformQueryParams) =>
      ["platform", "billing", "analytics", normalizeKeySuffix(params)] as const,
    discounts: () => ["platform", "billing", "discounts"] as const,
    catalog: {
      all: ["platform", "billing", "catalog"] as const,
      modules: () => ["platform", "billing", "catalog", "modules"] as const,
      features: () => ["platform", "billing", "catalog", "features"] as const,
    },
    invoices: {
      all: ["platform", "billing", "invoices"] as const,
      list: (params?: PlatformQueryParams) =>
        ["platform", "billing", "invoices", "list", normalizeKeySuffix(params)] as const,
      detail: (invoiceId: string) =>
        ["platform", "billing", "invoices", "detail", invoiceId] as const,
    },
    payments: {
      all: ["platform", "billing", "payments"] as const,
      list: (params?: PlatformQueryParams) =>
        ["platform", "billing", "payments", "list", normalizeKeySuffix(params)] as const,
      detail: (paymentId: string) =>
        ["platform", "billing", "payments", "detail", paymentId] as const,
    },
    refunds: {
      all: ["platform", "billing", "refunds"] as const,
      list: (params?: PlatformQueryParams) =>
        ["platform", "billing", "refunds", "list", normalizeKeySuffix(params)] as const,
    },
    adjustments: {
      all: ["platform", "billing", "adjustments"] as const,
      list: (params?: PlatformQueryParams) =>
        ["platform", "billing", "adjustments", "list", normalizeKeySuffix(params)] as const,
    },
    creditNotes: {
      all: ["platform", "billing", "creditNotes"] as const,
      list: (params?: PlatformQueryParams) =>
        ["platform", "billing", "creditNotes", "list", normalizeKeySuffix(params)] as const,
    },
    dunning: {
      all: ["platform", "billing", "dunning"] as const,
      list: (params?: PlatformQueryParams) =>
        ["platform", "billing", "dunning", "list", normalizeKeySuffix(params)] as const,
    },
    webhooks: {
      all: ["platform", "billing", "webhooks"] as const,
      list: (params?: PlatformQueryParams) =>
        ["platform", "billing", "webhooks", "list", normalizeKeySuffix(params)] as const,
    },
    reconciliation: {
      all: ["platform", "billing", "reconciliation"] as const,
      summary: (params?: PlatformQueryParams) =>
        ["platform", "billing", "reconciliation", "summary", normalizeKeySuffix(params)] as const,
    },
    exceptions: {
      all: ["platform", "billing", "exceptions"] as const,
      list: (params?: PlatformQueryParams) =>
        ["platform", "billing", "exceptions", "list", normalizeKeySuffix(params)] as const,
    },
  },
  users: {
    all: ["platform", "users"] as const,
    list: (params?: PlatformQueryParams) =>
      ["platform", "users", "list", normalizeKeySuffix(params)] as const,
    detail: (userId: string) =>
      ["platform", "users", "detail", userId] as const,
  },
  settings: {
    all: ["platform", "settings"] as const,
    item: (key: string) => ["platform", "settings", key] as const,
  },
  audit: {
    all: ["platform", "audit"] as const,
    logs: (params?: PlatformQueryParams) =>
      ["platform", "audit", "logs", normalizeKeySuffix(params)] as const,
    exports: () => ["platform", "audit", "exports"] as const,
  },
  oversight: {
    all: ["platform", "oversight"] as const,
    students: (params?: PlatformQueryParams) =>
      ["platform", "oversight", "students", normalizeKeySuffix(params)] as const,
    academics: (params?: PlatformQueryParams) =>
      ["platform", "oversight", "academics", normalizeKeySuffix(params)] as const,
    examinations: (params?: PlatformQueryParams) =>
      ["platform", "oversight", "examinations", normalizeKeySuffix(params)] as const,
  },
} as const;

type InvalidationListener = (prefix: PlatformQueryKey, version: number) => void;

function keyStartsWithPrefix(
  key: PlatformQueryKey,
  prefix: PlatformQueryKey
): boolean {
  if (prefix.length > key.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (key[i] !== prefix[i]) return false;
  }
  return true;
}

class PlatformQueryInvalidator {
  private versions = new Map<string, number>();
  private listeners = new Set<InvalidationListener>();

  private serializeKey(key: PlatformQueryKey): string {
    return JSON.stringify(key);
  }

  public getVersion(key: PlatformQueryKey): number {
    let max = this.versions.get(this.serializeKey(key)) ?? 0;
    for (let len = 1; len < key.length; len += 1) {
      const ancestor = key.slice(0, len) as unknown as PlatformQueryKey;
      const ancestorVersion = this.versions.get(this.serializeKey(ancestor)) ?? 0;
      if (ancestorVersion > max) max = ancestorVersion;
    }
    return max;
  }

  public invalidate(prefix: PlatformQueryKey): number {
    const serialized = this.serializeKey(prefix);
    const next = (this.versions.get(serialized) ?? 0) + 1;
    this.versions.set(serialized, next);

    for (const listener of this.listeners) {
      try {
        listener(prefix, next);
      } catch {
        // Isolate subscriber errors so mutations never fail on UI cache listeners.
      }
    }
    return next;
  }

  public matches(key: PlatformQueryKey, prefix: PlatformQueryKey): boolean {
    return keyStartsWithPrefix(key, prefix);
  }

  public subscribe(listener: InvalidationListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public reset(): void {
    this.versions.clear();
    this.listeners.clear();
  }
}

export const platformQueryInvalidator = new PlatformQueryInvalidator();
