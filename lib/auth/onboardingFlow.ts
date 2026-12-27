/**
 * Pure restricted-account onboarding helpers for forced password change and
 * mandatory MFA enrollment.
 *
 * SECURITY BOUNDARIES:
 * - Never persists secrets, recovery codes, or TOTP codes to browser storage or URLs.
 * - Sanitizes all return URLs via `getSafePlatformReturnUrl`.
 * - Prevents redirect loops across login, 2FA, password change, and MFA enrollment routes.
 */

import type {
  PlatformAuthState,
  PlatformRestrictedAccountState,
} from '@/lib/types/auth';
import { getSafePlatformReturnUrl } from './urlSecurity';

export const PLATFORM_CHANGE_PASSWORD_PATH = '/change-password';
export const PLATFORM_MFA_ENROLL_PATH = '/mfa-enroll';

export interface OnboardingStepDescriptor {
  id: 'password' | 'mfa';
  label: string;
  description: string;
  status: 'current' | 'upcoming' | 'completed';
}

export function getRestrictedOnboardingPath(
  restricted: Pick<PlatformRestrictedAccountState, 'reason' | 'mustChangePassword' | 'mfaEnrollmentRequired'>
): string {
  if (restricted.mustChangePassword || restricted.reason === 'password_change_required') {
    return PLATFORM_CHANGE_PASSWORD_PATH;
  }
  return PLATFORM_MFA_ENROLL_PATH;
}

export function buildOnboardingRedirectUrl(
  restricted: Pick<PlatformRestrictedAccountState, 'reason' | 'mustChangePassword' | 'mfaEnrollmentRequired'>,
  returnUrl?: string | null
): string {
  const basePath = getRestrictedOnboardingPath(restricted);
  const safeReturn = getSafePlatformReturnUrl(returnUrl, '/');
  if (safeReturn && safeReturn !== '/') {
    return `${basePath}?returnUrl=${encodeURIComponent(safeReturn)}`;
  }
  return basePath;
}

export function resolveRestrictedOnboardingSteps(params: {
  activeStep: 'password' | 'mfa';
  mustChangePassword: boolean;
  mfaEnrollmentRequired: boolean;
  passwordChangeCompletedInFlow?: boolean;
  mfaEnrollmentCompletedInFlow?: boolean;
}): OnboardingStepDescriptor[] {
  const includesPassword =
    params.activeStep === 'password' ||
    params.mustChangePassword ||
    Boolean(params.passwordChangeCompletedInFlow);
  const includesMfa =
    params.activeStep === 'mfa' ||
    params.mfaEnrollmentRequired ||
    Boolean(params.mfaEnrollmentCompletedInFlow);

  const steps: OnboardingStepDescriptor[] = [];

  if (includesPassword) {
    steps.push({
      id: 'password',
      label: 'Update Password',
      description: 'Replace temporary password',
      status: params.passwordChangeCompletedInFlow
        ? 'completed'
        : params.activeStep === 'password'
          ? 'current'
          : 'upcoming',
    });
  }

  if (includesMfa) {
    steps.push({
      id: 'mfa',
      label: 'Set Up MFA',
      description: 'Connect authenticator app',
      status: params.mfaEnrollmentCompletedInFlow
        ? 'completed'
        : params.activeStep === 'mfa'
          ? 'current'
          : 'upcoming',
    });
  }

  return steps;
}

export function validateTotpSetupCode(rawCode: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = rawCode.trim();
  if (!normalized) {
    return {
      valid: false,
      normalized,
      error: 'Enter the 6-digit verification code from your authenticator app.',
    };
  }
  if (!/^\d{6}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Verification code must be exactly 6 numeric digits.',
    };
  }
  return { valid: true, normalized };
}

export function isSafeQrCodeDataUrl(url: string): boolean {
  if (typeof url !== 'string') return false;
  return /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url.trim());
}

export function isValidManualEntryKey(key: string): boolean {
  if (typeof key !== 'string') return false;
  const compact = key.replace(/\s+/g, '');
  return /^[A-Z2-7]{16,}={0,6}$/i.test(compact);
}

export function formatRecoveryCodesDownloadText(
  recoveryCodes: readonly string[],
  accountEmail?: string
): string {
  const lines = [
    'SMS Control Plane — Single-Use MFA Recovery Codes',
    '=================================================',
    ...(accountEmail ? [`Account: ${accountEmail}`] : []),
    `Generated: ${new Date().toISOString()}`,
    '',
    'Store these codes in a secure password manager or offline vault.',
    'Each recovery code can be used only once.',
    '',
    ...recoveryCodes.map((code, index) => `${index + 1}. ${code}`),
    '',
  ];
  return lines.join('\n');
}

export type OnboardingRouteAction =
  | { action: 'loading'; message: string }
  | { action: 'render' }
  | { action: 'redirect'; to: string }
  | { action: 'error' };

export function resolveOnboardingRouteAction(params: {
  route: 'change-password' | 'mfa-enroll';
  authState: PlatformAuthState;
  restrictedAccount: PlatformRestrictedAccountState | null;
  returnUrl?: string | null;
  hasRecoveryCodesToShow?: boolean;
  hasPendingCompletionError?: boolean;
  isConfirmingMfa?: boolean;
}): OnboardingRouteAction {
  const safeReturn = getSafePlatformReturnUrl(params.returnUrl, '/');
  const encodedReturn =
    safeReturn && safeReturn !== '/' ? `?returnUrl=${encodeURIComponent(safeReturn)}` : '';

  if (params.authState === 'INITIALIZING') {
    return {
      action: 'loading',
      message: 'Verifying platform administrator session...',
    };
  }

  // Keep /mfa-enroll mounted while MFA confirmation is in flight or recovery codes are shown
  // so an immediate AuthContext transition to AUTHENTICATED, PASSWORD_CHANGE_REQUIRED, or ERROR
  // cannot redirect away before the user sees their one-time recovery codes.
  if (
    params.route === 'mfa-enroll' &&
    (params.isConfirmingMfa || params.hasRecoveryCodesToShow || params.hasPendingCompletionError)
  ) {
    if (params.authState === 'UNAUTHENTICATED' || params.authState === 'SESSION_EXPIRED') {
      return {
        action: 'redirect',
        to: `/login${encodedReturn ? `${encodedReturn}&` : '?'}reason=${params.authState === 'SESSION_EXPIRED' ? 'expired' : 'unauthenticated'}`,
      };
    }
    return { action: 'render' };
  }

  if (params.authState === 'MFA_REQUIRED') {
    return {
      action: 'redirect',
      to: `/2fa${encodedReturn}`,
    };
  }

  if (params.authState === 'SESSION_EXPIRED') {
    return {
      action: 'redirect',
      to: `/login${encodedReturn ? `${encodedReturn}&` : '?'}reason=expired`,
    };
  }

  if (params.authState === 'UNAUTHENTICATED') {
    return {
      action: 'redirect',
      to: `/login${encodedReturn ? `${encodedReturn}&` : '?'}reason=unauthenticated`,
    };
  }

  if (params.authState === 'ERROR') {
    return { action: 'error' };
  }

  if (params.authState === 'AUTHENTICATED') {
    return {
      action: 'redirect',
      to: safeReturn,
    };
  }

  if (params.route === 'change-password') {
    if (params.authState === 'PASSWORD_CHANGE_REQUIRED') {
      return { action: 'render' };
    }
    if (params.authState === 'MFA_ENROLLMENT_REQUIRED') {
      return {
        action: 'redirect',
        to: `${PLATFORM_MFA_ENROLL_PATH}${encodedReturn}`,
      };
    }
  }

  if (params.route === 'mfa-enroll') {
    if (params.authState === 'MFA_ENROLLMENT_REQUIRED') {
      return { action: 'render' };
    }
    if (params.authState === 'PASSWORD_CHANGE_REQUIRED') {
      return {
        action: 'redirect',
        to: `${PLATFORM_CHANGE_PASSWORD_PATH}${encodedReturn}`,
      };
    }
  }

  if (params.restrictedAccount) {
    return {
      action: 'redirect',
      to: buildOnboardingRedirectUrl(params.restrictedAccount, safeReturn),
    };
  }

  return {
    action: 'redirect',
    to: '/login?reason=unauthenticated',
  };
}
