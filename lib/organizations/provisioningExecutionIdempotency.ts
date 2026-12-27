/**
 * Pure, in-memory idempotency attempt tracker for Super Admin real tenant
 * provisioning execution (Phase 87K).
 *
 * Security & durability guarantees:
 * - Generates keys strictly via cryptographically secure browser primitives
 *   (`crypto.randomUUID` or `crypto.getRandomValues`). Never falls back to `Math.random()`.
 * - Validates keys against `IDEMPOTENCY_KEY_REGEX` (`^[A-Za-z0-9._:-]{8,128}$`).
 * - Zero React imports, zero browser storage (`localStorage`, `sessionStorage`,
 *   `IndexedDB`, cookies, URLs), and zero console logging.
 * - Scoped strictly to a single `(userId, tenantId)` pair; cleared immediately
 *   when the organization, authenticated user, or component lifecycle changes.
 * - Preserves the exact key for an uncertain operation until verified or
 *   explicitly retried with the same unchanged payload.
 * - Never generates a new key automatically while an outcome is uncertain or
 *   in an `IDEMPOTENCY_KEY_CONFLICT` blocked state.
 */

import type { ExecuteTenantProvisioningRequestDto } from '@/lib/api/contracts';
import { IDEMPOTENCY_KEY_REGEX } from '@/lib/api/platformApiClient';

export const PROVISIONING_EXECUTION_IDEMPOTENCY_PREFIX = 'sa-prov';

const PROVISIONING_KEY_LEAK_REGEX = /\bsa-prov-[A-Za-z0-9._:-]{8,128}\b/g;

export type ProvisioningAttemptStatus =
  | 'active'
  | 'uncertain'
  | 'conflict_blocked'
  | 'completed';

export interface ProvisioningHistoryBaselineSnapshot {
  readonly baselineLoaded: boolean;
  readonly knownJobIds: readonly string[];
  readonly latestJobId: string | null;
  readonly latestJobAttemptCount: number | null;
  readonly submittedAtMs: number;
}

interface InternalProvisioningAttempt {
  readonly key: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly payloadFingerprint: string;
  readonly status: ProvisioningAttemptStatus;
  readonly canRetrySameKey: boolean;
  readonly historyBaseline: ProvisioningHistoryBaselineSnapshot;
}

export interface AcquireProvisioningKeyResult {
  readonly ok: true;
  /** Transmit exclusively via the `Idempotency-Key` HTTP header. Never log or render. */
  readonly idempotencyKey: string;
  readonly reused: boolean;
}

export interface BlockedProvisioningKeyResult {
  readonly ok: false;
  readonly reason: 'uncertain' | 'conflict_blocked' | 'scope_mismatch';
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const entry = record[key];
    if (entry !== undefined) {
      sorted[key] = canonicalizeValue(entry);
    }
  }
  return sorted;
}

export function canonicalizeProvisioningPayload(
  payload: ExecuteTenantProvisioningRequestDto
): string {
  return JSON.stringify(canonicalizeValue(payload));
}

/**
 * Generates a CSPRNG-backed `Idempotency-Key` matching backend validation.
 * Fails closed (throws) if neither `crypto.randomUUID` nor `crypto.getRandomValues`
 * is available — never falls back to `Math.random()`.
 */
export function createProvisioningIdempotencyKey(): string {
  const cryptoApi = globalThis.crypto;
  let suffix: string;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    suffix = cryptoApi.randomUUID();
  } else if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoApi.getRandomValues(bytes);
    suffix = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } else {
    throw new Error(
      'Cryptographically secure random generation is unavailable in this browser context.'
    );
  }

  const key = `${PROVISIONING_EXECUTION_IDEMPOTENCY_PREFIX}-${suffix}`;
  if (!IDEMPOTENCY_KEY_REGEX.test(key)) {
    throw new Error('Generated provisioning idempotency key is invalid.');
  }
  return key;
}

/**
 * Scrubs any occurrence of the active idempotency key or any `sa-prov-*` key
 * from user-facing messages and error descriptions.
 */
export function scrubProvisioningIdempotencyKeyLeak(
  text: string,
  activeKey?: string | null
): string {
  if (!text) return text;
  let scrubbed = text;
  const trimmedKey = activeKey?.trim();
  if (trimmedKey && trimmedKey.length >= 8 && scrubbed.includes(trimmedKey)) {
    scrubbed = scrubbed.split(trimmedKey).join('[REDACTED]');
  }
  return scrubbed.replace(PROVISIONING_KEY_LEAK_REGEX, '[REDACTED]');
}

/**
 * In-memory lifecycle tracker for one real provisioning attempt scoped strictly
 * to one `(userId, tenantId)` session pair.
 */
export class ProvisioningExecutionAttemptTracker {
  private current: InternalProvisioningAttempt | null = null;
  private readonly keyGenerator: () => string;

  constructor(keyGenerator: () => string = createProvisioningIdempotencyKey) {
    this.keyGenerator = keyGenerator;
  }

  /**
   * Starts a fresh intentional attempt (generating a new CSPRNG key) ONLY when
   * no unresolved (`uncertain` or `conflict_blocked`) attempt is active for this scope.
   */
  public beginNewAttempt(params: {
    userId: string;
    tenantId: string;
    payload: ExecuteTenantProvisioningRequestDto;
    historyBaseline: ProvisioningHistoryBaselineSnapshot;
  }): AcquireProvisioningKeyResult | BlockedProvisioningKeyResult {
    const normalizedTenant = params.tenantId.trim().toLowerCase();
    const fingerprint = canonicalizeProvisioningPayload(params.payload);

    if (this.current) {
      const sameScope =
        this.current.userId === params.userId &&
        this.current.tenantId === normalizedTenant;

      if (!sameScope) {
        // Different user or organization: discard prior scope's in-memory state first.
        this.current = null;
      } else if (this.current.status === 'conflict_blocked') {
        return { ok: false, reason: 'conflict_blocked' };
      } else if (this.current.status === 'uncertain') {
        return { ok: false, reason: 'uncertain' };
      }
    }

    const nextKey = this.keyGenerator();
    if (!IDEMPOTENCY_KEY_REGEX.test(nextKey)) {
      throw new Error('Generated provisioning idempotency key is invalid.');
    }

    this.current = {
      key: nextKey,
      userId: params.userId,
      tenantId: normalizedTenant,
      payloadFingerprint: fingerprint,
      status: 'active',
      canRetrySameKey: false,
      historyBaseline: {
        ...params.historyBaseline,
        knownJobIds: [...params.historyBaseline.knownJobIds],
      },
    };

    return { ok: true, idempotencyKey: nextKey, reused: false };
  }

  /**
   * Acquires the EXACT existing key for an explicit manual retry of the same
   * uncertain attempt and unchanged payload. Never generates a new key.
   */
  public acquireSameKeyForRetry(params: {
    userId: string;
    tenantId: string;
    payload: ExecuteTenantProvisioningRequestDto;
  }): AcquireProvisioningKeyResult | BlockedProvisioningKeyResult {
    if (!this.current) {
      return { ok: false, reason: 'scope_mismatch' };
    }
    const normalizedTenant = params.tenantId.trim().toLowerCase();
    if (
      this.current.userId !== params.userId ||
      this.current.tenantId !== normalizedTenant
    ) {
      return { ok: false, reason: 'scope_mismatch' };
    }
    if (this.current.status === 'conflict_blocked') {
      return { ok: false, reason: 'conflict_blocked' };
    }
    if (this.current.status !== 'uncertain' || !this.current.canRetrySameKey) {
      return { ok: false, reason: 'uncertain' };
    }
    const fingerprint = canonicalizeProvisioningPayload(params.payload);
    if (this.current.payloadFingerprint !== fingerprint) {
      return { ok: false, reason: 'conflict_blocked' };
    }

    this.current = {
      ...this.current,
      status: 'active',
      canRetrySameKey: false,
    };

    return { ok: true, idempotencyKey: this.current.key, reused: true };
  }

  public markUncertain(options: { canRetrySameKey: boolean }): void {
    if (!this.current || this.current.status === 'completed') return;
    this.current = {
      ...this.current,
      status: 'uncertain',
      canRetrySameKey: options.canRetrySameKey,
    };
  }

  public markConflictBlocked(): void {
    if (!this.current) return;
    this.current = {
      ...this.current,
      status: 'conflict_blocked',
      canRetrySameKey: false,
    };
  }

  public markCompleted(): void {
    if (!this.current) return;
    this.current = {
      ...this.current,
      status: 'completed',
      canRetrySameKey: false,
    };
  }

  public clearAttempt(): void {
    this.current = null;
  }

  public getStatus(): ProvisioningAttemptStatus | null {
    return this.current?.status ?? null;
  }

  public isExecutionBlocked(): boolean {
    return (
      this.current?.status === 'uncertain' ||
      this.current?.status === 'conflict_blocked'
    );
  }

  public canSafelyRetrySameKey(params: {
    userId: string;
    tenantId: string;
    payload: ExecuteTenantProvisioningRequestDto;
  }): boolean {
    if (!this.current) return false;
    return (
      this.current.userId === params.userId &&
      this.current.tenantId === params.tenantId.trim().toLowerCase() &&
      this.current.status === 'uncertain' &&
      this.current.canRetrySameKey &&
      this.current.payloadFingerprint ===
        canonicalizeProvisioningPayload(params.payload)
    );
  }

  public getHistoryBaseline(): ProvisioningHistoryBaselineSnapshot | null {
    return this.current ? this.current.historyBaseline : null;
  }

  /** Exposed strictly for error-text redaction; never log, persist, or render. */
  public getActiveKeyForRedaction(): string | null {
    return this.current?.key ?? null;
  }
}
