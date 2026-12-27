/**
 * Pure presentation helpers for Super Admin session metadata.
 *
 * Strictly formats ONLY metadata explicitly supplied by the backend.
 * Never infers device hardware, operating systems, or approximate geolocation
 * from incomplete or missing fields.
 */

import type {
  PlatformActiveSessionItem,
  PlatformSessionRevocationReason,
  PlatformSessionStatus,
} from '@/lib/types/auth';

export interface ParsedSessionDeviceMetadata {
  browser: string | null;
  operatingSystem: string | null;
  label: string | null;
}

const UNKNOWN_VALUES = new Set(['unknown', 'unknown os', 'n/a', 'none', 'null', 'undefined']);

function normalizeKnownValue(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (UNKNOWN_VALUES.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

/**
 * Splits backend `deviceLabel` (formatted as "<Browser> on <OS>") without guessing.
 * Returns `null` for any component that is absent or reported as unknown.
 */
export function parseSessionDeviceMetadata(
  session: Pick<PlatformActiveSessionItem, 'deviceLabel'>
): ParsedSessionDeviceMetadata {
  const rawLabel = normalizeKnownValue(session.deviceLabel);
  if (!rawLabel) {
    return { browser: null, operatingSystem: null, label: null };
  }

  const match = rawLabel.match(/^(.+?)\s+on\s+(.+)$/);
  if (!match) {
    return {
      browser: rawLabel,
      operatingSystem: null,
      label: rawLabel,
    };
  }

  const browser = normalizeKnownValue(match[1]);
  const operatingSystem = normalizeKnownValue(match[2]);
  return {
    browser,
    operatingSystem,
    label: operatingSystem && browser ? `${browser} on ${operatingSystem}` : browser ?? operatingSystem,
  };
}

/**
 * Computes effective display status so sessions whose expiry timestamp has passed
 * are clearly marked EXPIRED even if cached or stale.
 */
export function getSessionDisplayStatus(
  session: Pick<PlatformActiveSessionItem, 'status' | 'expiresAt'>,
  nowMs: number = Date.now()
): PlatformSessionStatus {
  if (session.status === 'ACTIVE') {
    const expiresMs = Date.parse(session.expiresAt);
    if (!Number.isNaN(expiresMs) && expiresMs <= nowMs) {
      return 'EXPIRED';
    }
  }
  return session.status;
}

export function formatSessionRevocationReason(
  reason: PlatformSessionRevocationReason | null | undefined
): string {
  switch (reason) {
    case 'USER_LOGOUT':
      return 'Signed out';
    case 'USER_LOGOUT_ALL':
      return 'Signed out from all devices';
    case 'USER_REVOKED_SESSION':
      return 'Revoked from active sessions';
    case 'USER_REVOKED_OTHER_SESSIONS':
      return 'Revoked via sign out other devices';
    case 'PASSWORD_CHANGED':
      return 'Revoked after password change';
    case 'PASSWORD_RESET':
      return 'Revoked after password reset';
    case 'ACCOUNT_RESTRICTED':
      return 'Revoked due to account restriction';
    case 'SECURITY_REVOKED':
      return 'Revoked for security reasons';
    case 'OTHER_REVOKED':
      return 'Revoked';
    default:
      return 'Revoked';
  }
}

export function formatSessionTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Not available';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return 'Not available';
  return new Date(parsed).toLocaleString();
}
