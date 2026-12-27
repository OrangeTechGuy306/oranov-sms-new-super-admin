/**
 * Pure, in-memory idempotency attempt state tracker for Super Admin organization
 * creation (Phase 87E.1).
 *
 * Design guarantees:
 * - Zero React dependencies, zero browser storage (`localStorage`/`sessionStorage`),
 *   zero console logging, and zero PII/key serialization to UI state.
 * - Canonical payload fingerprinting mirrors backend `canonicalJsonStringify`
 *   (sorted object keys, omitting `undefined` values) synchronously so retry
 *   key binding has zero async race window against concurrent submit clicks.
 * - Preserves the exact `Idempotency-Key` for retries of the same logical payload
 *   after network drops, timeouts, 5xx, 502 INVALID_RESPONSE, `IDEMPOTENCY_IN_PROGRESS`,
 *   or 401 session refresh interruptions.
 * - Rotates to a fresh `Idempotency-Key` whenever the payload changes or when an
 *   intentional new attempt starts (`clearAttempt()`).
 */

import type { CreatePlatformOrganizationRequest } from '@/lib/api/contracts';
import {
  IDEMPOTENCY_KEY_REGEX,
  generateIdempotencyKey,
} from '@/lib/api/platformApiClient';

export const ORGANIZATION_CREATION_IDEMPOTENCY_PREFIX = 'sa-org';

const ORG_CREATION_KEY_LEAK_REGEX = /\bsa-org-[A-Za-z0-9._:-]{8,128}\b/g;

export type OrganizationCreationAttemptStatus =
  | 'active'
  | 'uncertain'
  | 'completed';

interface InternalAttemptRecord {
  readonly key: string;
  readonly payloadFingerprint: string;
  readonly status: OrganizationCreationAttemptStatus;
}

export interface BeginAttemptResult {
  /** Key to transmit via the `Idempotency-Key` header. Never render or log. */
  readonly idempotencyKey: string;
  /** True when reusing the key bound to an identical prior attempt payload. */
  readonly reused: boolean;
  /** True when rotating away from a previous key because the payload changed. */
  readonly rotated: boolean;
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

/**
 * Produces a deterministic canonical JSON string for a validated organization
 * creation payload so key reuse strictly matches identical logical requests.
 */
export function canonicalizeOrganizationPayload(
  payload: CreatePlatformOrganizationRequest
): string {
  return JSON.stringify(canonicalizeValue(payload));
}

/**
 * Generates a browser-compatible, validated `Idempotency-Key` matching the
 * backend contract (`^[A-Za-z0-9._:-]{8,128}$`).
 */
export function createOrganizationIdempotencyKey(): string {
  const key = generateIdempotencyKey(ORGANIZATION_CREATION_IDEMPOTENCY_PREFIX);
  if (!IDEMPOTENCY_KEY_REGEX.test(key)) {
    throw new Error('Generated organization creation idempotency key is invalid.');
  }
  return key;
}

/**
 * Redacts any occurrence of the active idempotency key or generated `sa-org-*`
 * keys from error messages or user-facing strings.
 */
export function scrubIdempotencyKeyLeak(
  text: string,
  activeKey?: string | null
): string {
  if (!text) return text;
  let scrubbed = text;
  const trimmedKey = activeKey?.trim();
  if (trimmedKey && trimmedKey.length >= 8 && scrubbed.includes(trimmedKey)) {
    scrubbed = scrubbed.split(trimmedKey).join('[REDACTED]');
  }
  return scrubbed.replace(ORG_CREATION_KEY_LEAK_REGEX, '[REDACTED]');
}

/**
 * In-memory lifecycle controller binding one `Idempotency-Key` to one logical
 * organization creation attempt.
 */
export class OrganizationCreationAttemptTracker {
  private current: InternalAttemptRecord | null = null;
  private readonly keyGenerator: () => string;

  constructor(keyGenerator: () => string = createOrganizationIdempotencyKey) {
    this.keyGenerator = keyGenerator;
  }

  /**
   * Acquires the `Idempotency-Key` for the next request submission.
   *
   * - Returns the existing key when the canonical payload matches the active or
   *   uncertain attempt.
   * - Generates a new key when no attempt exists or when the payload changed.
   */
  public beginAttempt(
    payload: CreatePlatformOrganizationRequest
  ): BeginAttemptResult {
    const fingerprint = canonicalizeOrganizationPayload(payload);

    if (
      this.current &&
      this.current.status !== 'completed' &&
      this.current.payloadFingerprint === fingerprint
    ) {
      this.current = {
        ...this.current,
        status: 'active',
      };
      return {
        idempotencyKey: this.current.key,
        reused: true,
        rotated: false,
      };
    }

    const rotated = Boolean(
      this.current &&
        this.current.status !== 'completed' &&
        this.current.payloadFingerprint !== fingerprint
    );
    const nextKey = this.keyGenerator();
    if (!IDEMPOTENCY_KEY_REGEX.test(nextKey)) {
      throw new Error('Generated organization creation idempotency key is invalid.');
    }

    this.current = {
      key: nextKey,
      payloadFingerprint: fingerprint,
      status: 'active',
    };
    return {
      idempotencyKey: nextKey,
      reused: false,
      rotated,
    };
  }

  /** Preserves the current key when a request outcome is uncertain. */
  public markUncertain(): void {
    if (!this.current || this.current.status === 'completed') return;
    this.current = {
      ...this.current,
      status: 'uncertain',
    };
  }

  /**
   * Preserves the current key when a 401 refresh stopped before replay so an
   * operator retry of the unchanged payload keeps the original key.
   */
  public markAuthPendingRetry(): void {
    if (!this.current || this.current.status === 'completed') return;
    this.current = {
      ...this.current,
      status: 'active',
    };
  }

  /** Marks the logical attempt as completed (fresh or replayed 201). */
  public markCompleted(): void {
    if (!this.current) return;
    this.current = {
      ...this.current,
      status: 'completed',
    };
  }

  /**
   * Clears the tracked attempt so the next submission starts fresh with a new
   * `Idempotency-Key` (used on reset, scope change, unmount, or deterministic
   * rejection).
   */
  public clearAttempt(): void {
    this.current = null;
  }

  public isCompleted(): boolean {
    return this.current?.status === 'completed';
  }

  public hasUncertainAttempt(): boolean {
    return this.current?.status === 'uncertain';
  }

  public matchesPayload(payload: CreatePlatformOrganizationRequest): boolean {
    if (!this.current || this.current.status === 'completed') return false;
    return this.current.payloadFingerprint === canonicalizeOrganizationPayload(payload);
  }

  /** Exposed strictly for error-message redaction; never log or render. */
  public getActiveKeyForRedaction(): string | null {
    return this.current?.key ?? null;
  }
}
