/**
 * Domain contracts for Super Admin Platform Authentication & Session Lifecycle.
 *
 * SECURITY BOUNDARY:
 * - Strictly isolated from tenant school identities (`school_principal`, `teacher`, `student`, etc.).
 * - References existing Super Admin IAM types (`PlatformUser`, `PlatformRole`, `PlatformPermission`)
 *   without introducing a duplicate platform role system.
 */

import type {
  EffectivePermissionsSummary,
  PlatformRole,
} from './iam';
import type {
  PlatformRoleKey,
  PlatformUser,
  PlatformUserStatus,
} from './platform-users';

export type PlatformAuthState =
  | 'INITIALIZING'
  | 'AUTHENTICATED'
  | 'UNAUTHENTICATED'
  | 'MFA_REQUIRED'
  | 'PASSWORD_CHANGE_REQUIRED'
  | 'MFA_ENROLLMENT_REQUIRED'
  | 'SESSION_EXPIRED'
  | 'ACCESS_DENIED'
  | 'ERROR';

export type PlatformBackendUserStatus =
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'PENDING_INVITE'
  | 'PENDING_VERIFICATION'
  | 'LOCKED'
  | 'DEACTIVATED';

export interface PlatformBackendAuthUserProfile {
  preferredName: string | null;
  phone: string | null;
  jobTitle: string | null;
  locale: string;
  timezone: string;
  avatarStorageKey: string | null;
}

export interface PlatformBackendAuthUser {
  id: string;
  email: string;
  username: string | null;
  displayName: string;
  firstName: string | null;
  lastName: string | null;
  department: string | null;
  primaryRoleKey: string;
  status: PlatformBackendUserStatus;
  mfaEnabled: boolean;
  emailVerifiedAt: string | null;
  lastLoginAt: string | null;
  profile: PlatformBackendAuthUserProfile | null;
}

export interface PlatformRestrictedAccountState {
  reason: 'password_change_required' | 'mfa_enrollment_required';
  mustChangePassword: boolean;
  mfaEnrollmentRequired: boolean;
  email?: string;
  displayName?: string;
  primaryRoleKey?: string;
}

export interface PlatformAuthLogoutResult {
  backendRevoked: boolean;
  error?: string;
}

export type PlatformAuthLogoutAllResult =
  | {
      status: 'logged_out_all';
      backendRevoked: true;
      revokedSessionCount: number;
    }
  | {
      status: 'session_expired';
      backendRevoked: false;
      error: string;
      errorCode?: string;
    }
  | {
      status: 'error';
      backendRevoked: false;
      error: string;
      errorCode?: string;
    };

export type PlatformMfaRegenerateCodesResult =
  | {
      status: 'regenerated';
      recoveryCodes: string[];
    }
  | {
      status: 'invalid_credentials';
      error: string;
      errorCode?: string;
    }
  | {
      status: 'mfa_not_enabled';
      error: string;
    }
  | {
      status: 'session_expired';
      error: string;
    }
  | {
      status: 'rate_limited';
      error: string;
      retryAfterSeconds?: number;
    }
  | {
      status: 'error';
      error: string;
      errorCode?: string;
    };

export interface PlatformLoginCredentials {
  email: string;
  password: string;
  rememberMe?: boolean;
}

export interface PlatformSession {
  user: PlatformUser;
  backendUser?: PlatformBackendAuthUser;
  sessionId?: string;
  roles?: string[];
  roleDetails: PlatformRole[];
  effectivePermissions: EffectivePermissionsSummary;
  permissionIds: string[];
  unknownPermissionIds?: string[];
  deprecatedPermissionIds?: string[];
  issuedAt: string;
  expiresAt: string;
  refreshExpiresAt?: string;
  twoFactorVerified: boolean;
  mfaEnrollmentRequired?: boolean;
  mustChangePassword?: boolean;
  simulated?: boolean;
}

export type PlatformAccountLifecycleAction =
  | 'ACTIVATE'
  | 'SUSPEND'
  | 'REACTIVATE'
  | 'DISABLE'
  | 'UNLOCK';

export interface PlatformAccountLifecycleResult {
  userId: string;
  pool: 'platform' | 'tenant';
  previousStatus: PlatformBackendUserStatus;
  newStatus: PlatformBackendUserStatus;
  revokedSessionCount: number;
  actorRank?: number;
  targetRank?: number;
}

export interface PlatformSessionInspectionResult {
  status:
    | 'authenticated'
    | 'unauthenticated'
    | 'expired'
    | 'invalid'
    | 'password_change_required'
    | 'mfa_enrollment_required'
    | 'error';
  session: PlatformSession | null;
  expiredEmail?: string;
  restricted?: PlatformRestrictedAccountState;
  error?: string;
  errorCode?: string;
}

export interface PlatformDemoAccount {
  id: string;
  user: PlatformUser;
  roleKey: PlatformRoleKey;
  roleLabel: string;
  isPrivileged: boolean;
  permissionCount: number;
  status: PlatformUserStatus;
  twoFactorEnabled: boolean;
  /** Development-only convenience label — never included in production bundles */
  demoCredentialHint: string;
}

export interface PlatformTwoFactorChallengeState {
  challengeId: string;
  email: string;
  userName?: string;
  role?: PlatformRoleKey;
  expiresAt: string;
  resendCooldownSeconds: number;
  attemptsRemaining: number;
  rememberMe?: boolean;
  simulatedRecoveryCodesHint?: string[];
  simulated?: boolean;
  simulatedNotice?: string;
}

export interface PlatformTwoFactorVerifyPayload {
  challengeId: string;
  email?: string;
  code: string;
  isRecovery?: boolean;
  rememberDevice?: boolean;
  rememberMe?: boolean;
}

export interface PlatformTwoFactorVerifyResponse {
  success: boolean;
  error?: string;
  errorCode?: string;
  attemptsRemaining?: number;
  expired?: boolean;
  locked?: boolean;
  remainingRecoveryCodes?: number;
  simulated?: boolean;
}

export interface PlatformResetTokenVerification {
  valid: boolean;
  email?: string;
  reason?: 'missing' | 'invalid' | 'expired' | 'already_used' | 'rate_limited' | 'error';
  error?: string;
  retryAfterSeconds?: number;
}

export type PlatformForgotPasswordResult =
  | {
      status: 'submitted';
      message: string;
    }
  | {
      status: 'rate_limited';
      error: string;
      retryAfterSeconds?: number;
    }
  | {
      status: 'error';
      error: string;
      errorCode?: string;
      fieldErrors?: Record<string, string[]>;
    };

export interface PlatformResetPasswordPayload {
  token: string;
  newPassword: string;
  confirmPassword: string;
}

export type PlatformResetPasswordResult =
  | {
      status: 'reset';
      message: string;
    }
  | {
      status: 'invalid_token';
      error: string;
    }
  | {
      status: 'expired_token';
      error: string;
    }
  | {
      status: 'already_used_token';
      error: string;
    }
  | {
      status: 'account_restricted';
      error: string;
    }
  | {
      status: 'rate_limited';
      error: string;
      retryAfterSeconds?: number;
    }
  | {
      status: 'error';
      error: string;
      errorCode?: string;
      fieldErrors?: Record<string, string[]>;
    };

export interface PlatformInvitationDetails {
  token?: string;
  email: string;
  name: string;
  department: string;
  role: PlatformRoleKey;
  roleLabel: string;
  expiresAt: string;
  requireMfa?: boolean;
}

export interface PlatformInvitationVerification {
  valid: boolean;
  invitation?: PlatformInvitationDetails;
  reason?:
    | 'missing'
    | 'invalid'
    | 'expired'
    | 'revoked'
    | 'already_used'
    | 'restricted'
    | 'rate_limited'
    | 'error';
  error?: string;
  retryAfterSeconds?: number;
}

export interface PlatformAcceptInvitationPayload {
  token: string;
  password: string;
  confirmPassword: string;
  name?: string;
  idempotencyKey?: string;
}

export type PlatformAcceptInvitationResult =
  | {
      status: 'accepted';
      message: string;
      invitationId: string;
      email: string;
      role: string;
      roleLabel: string;
      requireMfa: boolean;
      mfaEnrollmentRequired: boolean;
      idempotentReplay: boolean;
    }
  | {
      status: 'invalid_token';
      error: string;
    }
  | {
      status: 'revoked_token';
      error: string;
    }
  | {
      status: 'expired_token';
      error: string;
    }
  | {
      status: 'already_used_token';
      error: string;
    }
  | {
      status: 'account_restricted';
      error: string;
    }
  | {
      status: 'email_mismatch';
      error: string;
    }
  | {
      status: 'rate_limited';
      error: string;
      retryAfterSeconds?: number;
    }
  | {
      status: 'error';
      error: string;
      errorCode?: string;
      fieldErrors?: Record<string, string[]>;
    };

export interface PlatformChangePasswordPayload {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export interface PlatformMfaEnrollmentSetup {
  otpauthUri: string;
  qrCodeDataUrl: string;
  manualEntryKey: string;
  expiresAt: string;
}

export type PlatformChangePasswordResult =
  | {
      status: 'authenticated';
      revokedSessionCount: number;
    }
  | {
      status: 'restricted';
      restricted: PlatformRestrictedAccountState;
      revokedSessionCount: number;
    }
  | {
      status: 'still_restricted';
      restricted: PlatformRestrictedAccountState;
      error: string;
    }
  | {
      status: 'session_expired';
      error: string;
    }
  | {
      status: 'error';
      error: string;
      errorCode?: string;
      fieldErrors?: Record<string, string[]>;
    };

export type PlatformMfaEnrollmentInitResult =
  | {
      status: 'ready';
      enrollment: PlatformMfaEnrollmentSetup;
    }
  | {
      status: 'already_enabled';
      error: string;
    }
  | {
      status: 'session_expired';
      error: string;
    }
  | {
      status: 'error';
      error: string;
      errorCode?: string;
    };

export type PlatformMfaEnrollmentConfirmResult =
  | {
      status: 'authenticated';
      recoveryCodes: string[];
    }
  | {
      status: 'restricted';
      restricted: PlatformRestrictedAccountState;
      recoveryCodes: string[];
    }
  | {
      status: 'still_restricted';
      restricted: PlatformRestrictedAccountState;
      recoveryCodes: string[];
      error: string;
    }
  | {
      status: 'permissions_error';
      recoveryCodes: string[];
      error: string;
      errorCode?: string;
    }
  | {
      status: 'invalid_code';
      error: string;
      errorCode?: string;
    }
  | {
      status: 'enrollment_expired';
      error: string;
    }
  | {
      status: 'session_expired';
      error: string;
    }
  | {
      status: 'error';
      error: string;
      errorCode?: string;
    };

export type PlatformSessionStatus = 'ACTIVE' | 'REVOKED' | 'EXPIRED';

export type PlatformSessionStatusFilter = 'ALL' | PlatformSessionStatus;

export type PlatformSessionRevocationReason =
  | 'USER_LOGOUT'
  | 'USER_LOGOUT_ALL'
  | 'USER_REVOKED_SESSION'
  | 'USER_REVOKED_OTHER_SESSIONS'
  | 'PASSWORD_CHANGED'
  | 'PASSWORD_RESET'
  | 'ACCOUNT_RESTRICTED'
  | 'SECURITY_REVOKED'
  | 'OTHER_REVOKED';

export interface PlatformActiveSessionItem {
  id: string;
  status: PlatformSessionStatus;
  ipAddress: string | null;
  userAgent: string | null;
  deviceLabel: string | null;
  mfaVerified: boolean;
  rememberMe: boolean;
  isCurrent: boolean;
  lastActivityAt: string;
  expiresAt: string;
  createdAt: string;
  revokedAt?: string | null;
  revocationReason?: PlatformSessionRevocationReason | null;
}

export interface PlatformSessionPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface PlatformSessionsQuery {
  page?: number;
  limit?: number;
  status?: PlatformSessionStatusFilter;
}

export type PlatformSessionsListResult =
  | {
      status: 'loaded';
      sessions: PlatformActiveSessionItem[];
      pagination: PlatformSessionPagination;
    }
  | {
      status: 'session_expired';
      error: string;
    }
  | {
      status: 'rate_limited';
      error: string;
      retryAfterSeconds?: number;
    }
  | {
      status: 'error';
      error: string;
      errorCode?: string;
    };

export type PlatformRevokeSessionResult =
  | {
      status: 'revoked';
      sessionId: string;
      message: string;
    }
  | {
      status: 'current_session_revoked';
      sessionId: string;
      message: string;
    }
  | {
      status: 'not_found';
      error: string;
    }
  | {
      status: 'session_expired';
      error: string;
    }
  | {
      status: 'rate_limited';
      error: string;
      retryAfterSeconds?: number;
    }
  | {
      status: 'error';
      error: string;
      errorCode?: string;
    };

export type PlatformRevokeOtherSessionsResult =
  | {
      status: 'revoked';
      revokedCount: number;
      preservedSessionId?: string;
      message: string;
    }
  | {
      status: 'current_session_revoked';
      revokedCount: number;
      message: string;
    }
  | {
      status: 'session_expired';
      error: string;
    }
  | {
      status: 'rate_limited';
      error: string;
      retryAfterSeconds?: number;
    }
  | {
      status: 'error';
      error: string;
      errorCode?: string;
    };
