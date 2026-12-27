/**
 * Pure route protection decision engine for the Super Admin Console.
 *
 * Used directly by `PlatformProtectedRoute` so routing policy decisions
 * are deterministic, side-effect free, and directly unit-testable.
 */

import { isPlatformPublicAuthPath } from './platformAuthConfig';
import { buildOnboardingRedirectUrl } from './onboardingFlow';
import { getSafePlatformReturnUrl } from './urlSecurity';
import {
  evaluatePlatformRouteAccess,
  getSafePlatformHomeRoute,
  type PlatformRouteAccessDecision,
} from '@/lib/iam/rbac';
import type { PlatformAuthState, PlatformRestrictedAccountState } from '@/lib/types/auth';
import type { PlatformRoleKey, PlatformUser } from '@/lib/types/platform-users';

export interface PlatformAuthGateInput {
  pathname: string;
  search?: string;
  authState: PlatformAuthState;
  user: PlatformUser | null;
  primaryRole: PlatformRoleKey | null;
  permissions: readonly string[];
  hasPendingTwoFactor: boolean;
  restrictedAccount?: PlatformRestrictedAccountState | null;
  lastLogoutReason?: 'logout' | 'logout_unconfirmed' | null;
}

export type PlatformAuthGateDecision =
  | { action: 'allow' }
  | { action: 'loading'; message: string }
  | { action: 'redirect'; to: string }
  | {
      action: 'restricted';
      restricted: PlatformRestrictedAccountState;
      redirectTo: string;
    }
  | { action: 'session_expired' }
  | { action: 'auth_error' }
  | {
      action: 'access_denied';
      decision: PlatformRouteAccessDecision;
      homeHref: string;
    };

function buildReturnUrl(pathname: string, search?: string): string {
  const normalizedPath = pathname || '/';
  const normalizedSearch =
    search && search.length > 0
      ? search.startsWith('?')
        ? search
        : `?${search}`
      : '';
  return getSafePlatformReturnUrl(`${normalizedPath}${normalizedSearch}`, '/');
}

export function buildLoginRedirectUrl(
  pathname: string,
  search: string | undefined,
  reason: 'unauthenticated' | 'expired' = 'unauthenticated'
): string {
  const safeReturn = buildReturnUrl(pathname, search);
  if (safeReturn && safeReturn !== '/') {
    return `/login?returnUrl=${encodeURIComponent(safeReturn)}&reason=${reason}`;
  }
  return `/login?reason=${reason}`;
}

export function buildTwoFactorRedirectUrl(
  pathname: string,
  search: string | undefined
): string {
  const safeReturn = buildReturnUrl(pathname, search);
  if (safeReturn && safeReturn !== '/') {
    return `/2fa?returnUrl=${encodeURIComponent(safeReturn)}`;
  }
  return '/2fa';
}

export function resolvePlatformAuthGate(
  input: PlatformAuthGateInput
): PlatformAuthGateDecision {
  const pathname = input.pathname || '/';
  const isPublicAuth = isPlatformPublicAuthPath(pathname);

  // Public auth routes (/login, /2fa, /forgot-password, /reset-password, /accept-invitation, /403, /access-denied)
  // always remain accessible without redirect loops or dashboard chrome blocking.
  if (isPublicAuth) {
    return { action: 'allow' };
  }

  // Never flash protected console content or falsely redirect during initial session verification.
  if (input.authState === 'INITIALIZING') {
    return {
      action: 'loading',
      message: 'Verifying platform administrator session...',
    };
  }

  // Users with a pending MFA login challenge cannot enter operational routes.
  if (input.authState === 'MFA_REQUIRED' || input.hasPendingTwoFactor) {
    return {
      action: 'redirect',
      to: buildTwoFactorRedirectUrl(pathname, input.search),
    };
  }

  // Accounts requiring temporary password change or mandatory MFA enrollment cannot view operational pages.
  if (
    input.authState === 'PASSWORD_CHANGE_REQUIRED' ||
    input.authState === 'MFA_ENROLLMENT_REQUIRED'
  ) {
    const fallbackReason =
      input.authState === 'PASSWORD_CHANGE_REQUIRED'
        ? 'password_change_required'
        : 'mfa_enrollment_required';
    const restricted: PlatformRestrictedAccountState = input.restrictedAccount ?? {
      reason: fallbackReason,
      mustChangePassword: fallbackReason === 'password_change_required',
      mfaEnrollmentRequired: fallbackReason === 'mfa_enrollment_required',
    };
    const returnUrl = buildReturnUrl(pathname, input.search);
    return {
      action: 'restricted',
      restricted,
      redirectTo: buildOnboardingRedirectUrl(restricted, returnUrl),
    };
  }

  if (input.authState === 'SESSION_EXPIRED') {
    return { action: 'session_expired' };
  }

  if (input.authState === 'ERROR') {
    return { action: 'auth_error' };
  }

  if (input.authState !== 'AUTHENTICATED' || !input.user) {
    if (input.lastLogoutReason) {
      return {
        action: 'redirect',
        to: `/login?reason=${input.lastLogoutReason}`,
      };
    }
    return {
      action: 'redirect',
      to: buildLoginRedirectUrl(pathname, input.search, 'unauthenticated'),
    };
  }

  const decision = evaluatePlatformRouteAccess(
    {
      user: input.user,
      primaryRole: input.primaryRole,
      permissions: input.permissions,
    },
    pathname
  );

  if (!decision.allowed) {
    const homeHref = getSafePlatformHomeRoute({
      user: input.user,
      primaryRole: input.primaryRole,
      permissions: input.permissions,
    });
    return {
      action: 'access_denied',
      decision,
      homeHref,
    };
  }

  return { action: 'allow' };
}
