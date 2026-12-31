/**
 * Super Admin Platform Authentication API Layer
 *
 * Strictly aligned with the verified Express backend endpoints under `/api/platform/v1`:
 * - POST /auth/login             (public, rate-limited)
 * - POST /auth/login/2fa         (public, challenge-bound — actual MFA login verification)
 * - POST /auth/login/2fa/resend  (public, challenge-bound — refreshes TOTP challenge window)
 * - POST /auth/forgot-password   (public, rate-limited — enumeration-safe reset request)
 * - GET  /auth/reset-password/verify (public, rate-limited — non-consuming token check)
 * - POST /auth/reset-password    (public, rate-limited — single-use password reset + session revocation)
 * - GET  /auth/invitations/verify (public, rate-limited — non-consuming platform operator invite check)
 * - POST /auth/invitations/accept (public, rate-limited — atomic single-use invite acceptance)
 * - POST /auth/change-password   (authenticated, allowlisted for forced temp-password change)
 * - POST /auth/mfa/enroll        (authenticated, allowlisted for mandatory TOTP MFA enrollment init)
 * - POST /auth/mfa/verify        (authenticated, allowlisted for TOTP MFA enrollment confirmation)
 * - POST /auth/refresh           (public, HttpOnly refresh-cookie-bound rotation)
 * - POST /auth/logout            (authenticated, revokes DB session & clears HttpOnly cookies)
 * - POST /auth/logout-all        (authenticated, revokes all own DB sessions & clears HttpOnly cookies)
 * - POST /auth/mfa/recovery-codes/regenerate (authenticated, password + TOTP required; invalidates previous codes)
 * - GET  /auth/sessions          (authenticated, paginated list of current operator's sessions)
 * - DELETE /auth/sessions/:id    (authenticated, revokes own session atomically)
 * - POST /auth/sessions/revoke-others (authenticated, revokes all other own sessions)
 * - GET  /auth/me                (authenticated identity)
 * - GET  /auth/session           (authenticated session alias)
 * - GET  /rbac/me                (read-only active session effective permissions snapshot)
 *
 * SECURITY BOUNDARIES:
 * - Relies strictly on backend HttpOnly cookies (`credentials: "include"` via `platformApiClient`).
 * - Immediately strips `token`, `accessToken`, and `refreshToken` from response objects so tokens
 *   are never retained in JS state, `localStorage`, or `sessionStorage`.
 * - Never logs or persists passwords, cookies, MFA enrollment secrets, QR codes, TOTP codes,
 *   recovery codes, or tokens.
 * - Never fabricates authentication responses, MFA secrets, recovery codes, or falls back to mock auth.
 */

import { z } from "zod";
import { platformApiClient, type PlatformRequestOptions } from "./platformApiClient";
import { PlatformApiError } from "./dataSource";
import type {
  PlatformBackendAuthUser,
  PlatformBackendUserStatus,
  PlatformSession,
} from "@/lib/types/auth";
import type { EffectivePermissionsSummary, PlatformRole } from "@/lib/types/iam";
import type { PlatformUser, PlatformUserStatus } from "@/lib/types/platform-users";
import {
  CANONICAL_PERMISSION_BY_KEY,
  partitionPlatformPermissions,
  resolveCanonicalPlatformRoleRank,
  toUiPlatformPermission,
} from "@/lib/iam/canonicalCatalog";

export const PLATFORM_AUTH_ENDPOINTS = {
  LOGIN: "/auth/login",
  LOGIN_2FA: "/auth/login/2fa",
  LOGIN_2FA_RESEND: "/auth/login/2fa/resend",
  FORGOT_PASSWORD: "/auth/forgot-password",
  RESET_PASSWORD_VERIFY: "/auth/reset-password/verify",
  RESET_PASSWORD: "/auth/reset-password",
  INVITATION_VERIFY: "/auth/invitations/verify",
  INVITATION_ACCEPT: "/auth/invitations/accept",
  CHANGE_PASSWORD: "/auth/change-password",
  MFA_ENROLL: "/auth/mfa/enroll",
  MFA_VERIFY: "/auth/mfa/verify",
  MFA_RECOVERY_CODES_REGENERATE: "/auth/mfa/recovery-codes/regenerate",
  REFRESH: "/auth/refresh",
  LOGOUT: "/auth/logout",
  LOGOUT_ALL: "/auth/logout-all",
  ME: "/auth/me",
  SESSION: "/auth/session",
  SESSIONS: "/auth/sessions",
  SESSIONS_REVOKE_OTHERS: "/auth/sessions/revoke-others",
  ACCOUNT_LIFECYCLE_BASE: "/auth/accounts/platform",
  RBAC_ME: "/rbac/me",
} as const;

export type PlatformAuthErrorCode =
  | "INVALID_CREDENTIALS"
  | "INVALID_CURRENT_PASSWORD"
  | "AUTHENTICATION_REQUIRED"
  | "SESSION_EXPIRED"
  | "ACCOUNT_LOCKED"
  | "ACCOUNT_SUSPENDED"
  | "ACCOUNT_DISABLED"
  | "EMAIL_NOT_VERIFIED"
  | "PASSWORD_CHANGE_REQUIRED"
  | "MFA_REQUIRED"
  | "MFA_ENROLLMENT_REQUIRED"
  | "MFA_ENROLLMENT_EXPIRED"
  | "MFA_ALREADY_ENABLED"
  | "MFA_NOT_ENABLED"
  | "MFA_INVALID"
  | "MFA_CHALLENGE_EXPIRED"
  | "MFA_CHALLENGE_LOCKED"
  | "CSRF_TOKEN_MISSING"
  | "CSRF_TOKEN_EXPIRED"
  | "CSRF_TOKEN_INVALID"
  | "CSRF_TOKEN_MISMATCH"
  | "TOKEN_INVALID"
  | "TOKEN_REVOKED"
  | "TOKEN_EXPIRED"
  | "TOKEN_ALREADY_USED"
  | "FORBIDDEN"
  | "INSUFFICIENT_PERMISSION"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "VALIDATION_ERROR"
  | "NETWORK_ERROR"
  | "REQUEST_CANCELLED"
  | "INVALID_RESPONSE"
  | "UNKNOWN_ERROR";

export interface PlatformAuthErrorDetails {
  attemptsRemaining?: number;
  lockedUntil?: string;
  cooldownSeconds?: number;
  retryAfterSeconds?: number;
  reason?: "invalid" | "expired" | "revoked" | "already_used" | "restricted";
  reasonCode?: string;
  mustChangePassword?: boolean;
  mfaEnrollmentRequired?: boolean;
}

export class PlatformAuthApiError extends Error {
  public readonly statusCode: number;
  public readonly code: PlatformAuthErrorCode;
  public readonly backendCode?: string;
  public readonly details: PlatformAuthErrorDetails;
  public readonly fieldErrors?: Record<string, string[]>;

  constructor(params: {
    message: string;
    statusCode: number;
    code: PlatformAuthErrorCode;
    backendCode?: string;
    details?: PlatformAuthErrorDetails;
    fieldErrors?: Record<string, string[]>;
  }) {
    super(params.message);
    this.name = "PlatformAuthApiError";
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.backendCode = params.backendCode;
    this.details = params.details ?? {};
    this.fieldErrors = params.fieldErrors;
    Object.setPrototypeOf(this, PlatformAuthApiError.prototype);
  }
}

const isoDateStringSchema = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: "Expected valid ISO timestamp",
  });

const platformBackendUserStatusSchema = z.enum([
  "ACTIVE",
  "SUSPENDED",
  "PENDING_INVITE",
  "PENDING_VERIFICATION",
  "LOCKED",
  "DEACTIVATED",
]);

export const platformBackendUserSchema = z.object({
  id: z.string().trim().min(1),
  email: z.string().trim().min(1),
  username: z.string().nullable(),
  displayName: z.string().trim().min(1),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  department: z.string().nullable(),
  primaryRoleKey: z.string().trim().min(1),
  status: platformBackendUserStatusSchema,
  mfaEnabled: z.boolean(),
  emailVerifiedAt: z.string().nullable(),
  lastLoginAt: z.string().nullable(),
  profile: z
    .object({
      preferredName: z.string().nullable(),
      phone: z.string().nullable(),
      jobTitle: z.string().nullable(),
      locale: z.string(),
      timezone: z.string(),
      avatarStorageKey: z.string().nullable(),
    })
    .nullable(),
});

export const platformMfaChallengeSchema = z.object({
  challengeId: z.uuid(),
  email: z.string().trim().min(1),
  expiresAt: isoDateStringSchema,
  resendCooldownSeconds: z.number().int().min(0),
  attemptsRemaining: z.number().int().min(0),
});

/**
 * Backend returns `token`, `accessToken`, and `refreshToken` for Bearer/CLI consumers.
 * We validate their presence as optional strings only and immediately discard them so
 * browser code never stores credentials outside HttpOnly cookies.
 */
const platformAuthenticatedPayloadSchema = z.object({
  status: z.literal("authenticated"),
  sessionId: z.string().trim().min(1),
  token: z.string().optional(),
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  expiresAt: isoDateStringSchema,
  refreshExpiresAt: isoDateStringSchema,
  user: platformBackendUserSchema,
  roles: z.array(z.string().trim().min(1)),
  mfaEnrollmentRequired: z.boolean().optional(),
  mustChangePassword: z.boolean().optional(),
});

const platformRequires2faPayloadSchema = z.object({
  status: z.literal("requires_2fa"),
  challenge: platformMfaChallengeSchema,
});

export const platformLoginResponseDataSchema = z.discriminatedUnion("status", [
  platformAuthenticatedPayloadSchema,
  platformRequires2faPayloadSchema,
]);

export const platformTwoFactorResendResponseDataSchema = z.object({
  success: z.literal(true),
  cooldownSeconds: z.number().int().min(0),
  expiresAt: isoDateStringSchema,
  message: z.string().trim().min(1),
});

export const platformSessionIdentityDataSchema = z.object({
  sessionId: z.string().trim().min(1),
  user: platformBackendUserSchema,
  roles: z.array(z.string().trim().min(1)),
  mfaEnrollmentRequired: z.boolean().optional(),
  mustChangePassword: z.boolean().optional(),
});

export const platformLogoutResponseDataSchema = z.object({
  loggedOut: z.boolean(),
});

export const platformLogoutAllResponseDataSchema = z.object({
  loggedOutAll: z.literal(true),
  revokedSessionCount: z.number().int().min(0),
});

export const platformMfaRegenerateCodesRequestPayloadSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required.").max(128),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Verification code must be exactly 6 digits."),
});

export const platformMfaRegenerateCodesResponseDataSchema = z.object({
  recoveryCodes: z.array(z.string().trim().min(1)).min(1),
});

const platformEffectiveRoleSummarySchema = z
  .object({
    assignmentId: z.string().optional(),
    roleId: z.string().optional(),
    roleKey: z.string().trim().min(1),
    roleName: z.string().trim().min(1),
    description: z.string().optional(),
    isSystem: z.boolean().optional(),
    isSystemCritical: z.boolean().optional(),
  })
  .passthrough();

export const platformMyAuthzSnapshotSchema = z.object({
  pool: z.literal("PLATFORM"),
  platformUserId: z.string().trim().min(1),
  authzVersion: z.number().int().min(0),
  roles: z.array(platformEffectiveRoleSummarySchema),
  grantedPermissions: z.array(z.string()).optional(),
  deniedPermissions: z.array(z.unknown()).optional(),
  effectivePermissions: z.array(z.string().trim().min(1)),
  computedAt: isoDateStringSchema,
});

export const platformLoginRequestPayloadSchema = z.object({
  email: z.email("Enter a valid platform administrator email address.").max(255),
  password: z.string().min(1, "Password is required.").max(128),
  rememberMe: z.boolean().optional(),
});

export const platformTwoFactorVerifyPayloadSchema = z.object({
  challengeId: z.uuid("Invalid verification challenge identifier."),
  email: z.email().max(255).optional(),
  code: z
    .string()
    .trim()
    .min(6, "Verification code must be at least 6 characters.")
    .max(32, "Verification code is too long."),
  isRecovery: z.boolean().optional(),
  rememberDevice: z.boolean().optional(),
  rememberMe: z.boolean().optional(),
});

export const platformTwoFactorResendPayloadSchema = z.object({
  challengeId: z.uuid("Invalid verification challenge identifier."),
});

export const platformChangePasswordRequestPayloadSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required.").max(128),
    newPassword: z.string().min(8, "New password must be at least 8 characters.").max(128),
    confirmPassword: z.string().min(1, "Confirm your new password.").max(128),
    revokeOtherSessions: z.boolean().optional(),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

export const platformChangePasswordResponseDataSchema = z.object({
  changed: z.literal(true),
  revokedSessionCount: z.number().int().min(0),
});

export const platformForgotPasswordRequestPayloadSchema = z.object({
  email: z.email("Enter a valid platform administrator email address.").max(255),
});

export const platformForgotPasswordResponseDataSchema = z.object({
  success: z.literal(true),
  message: z.string().trim().min(1),
});

export const platformResetTokenVerifyQuerySchema = z.object({
  token: z.string().trim().min(16, "Reset token is invalid.").max(512),
});

export const platformResetTokenVerifyResponseDataSchema = z.object({
  valid: z.boolean(),
  reason: z.enum(["invalid", "expired", "already_used"]).optional(),
});

export const platformResetPasswordRequestPayloadSchema = z
  .object({
    token: z.string().trim().min(16, "Reset token is invalid.").max(512),
    newPassword: z.string().min(8, "New password must be at least 8 characters.").max(128),
    confirmPassword: z.string().min(1, "Confirm your new password.").max(128),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

export const platformResetPasswordResponseDataSchema = z.object({
  success: z.literal(true),
  message: z.string().trim().min(1),
});

export interface PlatformForgotPasswordApiResult {
  success: true;
  message: string;
}

export interface PlatformResetTokenVerifyApiResult {
  valid: boolean;
  reason?: "invalid" | "expired" | "already_used";
}

export interface PlatformResetPasswordApiResult {
  success: true;
  message: string;
}

export const platformInvitationVerifyQuerySchema = z.object({
  token: z.string().trim().min(16, "Invitation token is invalid.").max(512),
});

export const platformInvitationPreviewSchema = z
  .object({
    email: z.string().trim().min(1),
    name: z.string().trim().min(1),
    department: z.string().default(""),
    role: z.string().trim().min(1),
    roleLabel: z.string().trim().min(1),
    expiresAt: isoDateStringSchema,
    requireMfa: z.boolean(),
  })
  // Strip any unexpected fields (including echoed secret tokens from older servers).
  .strip();

export const platformInvitationVerifyResponseDataSchema = z.object({
  valid: z.boolean(),
  reason: z
    .enum(["missing", "invalid", "expired", "revoked", "already_used", "restricted"])
    .optional(),
  invitation: platformInvitationPreviewSchema.optional(),
});

export const platformAcceptInvitationRequestPayloadSchema = z
  .object({
    token: z.string().trim().min(16, "Invitation token is invalid.").max(512),
    password: z.string().min(8, "Password must be at least 8 characters.").max(128),
    confirmPassword: z.string().min(1, "Confirm your password.").max(128),
    name: z.string().trim().min(1, "Full name cannot be empty.").max(160).optional(),
    idempotencyKey: z.string().trim().min(4).max(128).optional(),
  })
  .strict()
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

export const platformAcceptInvitationResponseDataSchema = z.object({
  success: z.literal(true),
  message: z.string().trim().min(1),
  invitationId: z.string().trim().min(1),
  email: z.string().trim().min(1),
  role: z.string().trim().min(1),
  roleLabel: z.string().trim().min(1),
  requireMfa: z.boolean(),
  mfaEnrollmentRequired: z.boolean(),
  idempotentReplay: z.boolean(),
});

export interface PlatformInvitationPreviewDto {
  email: string;
  name: string;
  department: string;
  role: string;
  roleLabel: string;
  expiresAt: string;
  requireMfa: boolean;
}

export interface PlatformInvitationVerifyApiResult {
  valid: boolean;
  reason?: "missing" | "invalid" | "expired" | "revoked" | "already_used" | "restricted";
  invitation?: PlatformInvitationPreviewDto;
}

export interface PlatformAcceptInvitationApiResult {
  success: true;
  message: string;
  invitationId: string;
  email: string;
  role: string;
  roleLabel: string;
  requireMfa: boolean;
  mfaEnrollmentRequired: boolean;
  idempotentReplay: boolean;
}

export const platformMfaEnrollResponseDataSchema = z.object({
  otpauthUri: z
    .string()
    .trim()
    .refine((val) => val.startsWith("otpauth://totp/"), {
      message: "Expected valid otpauth TOTP URI.",
    }),
  qrCodeDataUrl: z
    .string()
    .trim()
    .refine((val) => /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(val), {
      message: "Expected safe PNG data URL for MFA QR code.",
    }),
  manualEntryKey: z
    .string()
    .trim()
    .refine((val) => /^[A-Z2-7]{16,}={0,6}$/i.test(val.replace(/\s+/g, "")), {
      message: "Expected valid Base32 manual setup key.",
    }),
  expiresAt: isoDateStringSchema,
});

export const platformMfaConfirmRequestPayloadSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Verification code must be exactly 6 digits."),
});

export const platformMfaConfirmResponseDataSchema = z.object({
  enabled: z.literal(true),
  recoveryCodes: z.array(z.string().trim().min(1)),
});

export interface PlatformChangePasswordApiResult {
  changed: true;
  revokedSessionCount: number;
}

export interface PlatformMfaEnrollApiResult {
  otpauthUri: string;
  qrCodeDataUrl: string;
  manualEntryKey: string;
  expiresAt: string;
}

export interface PlatformMfaConfirmApiResult {
  enabled: true;
  recoveryCodes: string[];
}

export interface PlatformMfaChallengeDto {
  challengeId: string;
  email: string;
  expiresAt: string;
  resendCooldownSeconds: number;
  attemptsRemaining: number;
}

export interface PlatformAuthenticatedSessionDto {
  status: "authenticated";
  sessionId: string;
  expiresAt: string;
  refreshExpiresAt: string;
  user: PlatformBackendAuthUser;
  roles: string[];
  mfaEnrollmentRequired: boolean;
  mustChangePassword: boolean;
}

export type PlatformLoginApiResult =
  | PlatformAuthenticatedSessionDto
  | {
      status: "requires_2fa";
      challenge: PlatformMfaChallengeDto;
    };

export interface PlatformSessionIdentityDto {
  sessionId: string;
  user: PlatformBackendAuthUser;
  roles: string[];
  mfaEnrollmentRequired: boolean;
  mustChangePassword: boolean;
}

export interface PlatformMyAuthzSnapshotDto {
  pool: "PLATFORM";
  platformUserId: string;
  authzVersion: number;
  roles: Array<{
    roleId?: string;
    roleKey: string;
    roleName: string;
    isSystem?: boolean;
    isSystemCritical?: boolean;
  }>;
  effectivePermissions: string[];
  computedAt: string;
}

export interface PlatformTwoFactorResendResultDto {
  success: true;
  cooldownSeconds: number;
  expiresAt: string;
  message: string;
}

export interface PlatformLogoutApiResult {
  loggedOut: boolean;
}

export interface PlatformLogoutAllApiResult {
  loggedOutAll: true;
  revokedSessionCount: number;
}

export interface PlatformMfaRegenerateCodesApiResult {
  recoveryCodes: string[];
}

export const platformSessionIdParamSchema = z.uuid("Invalid session identifier.");

export const platformListSessionsQuerySchema = z.object({
  page: z.number().int().min(1).max(1000).optional(),
  limit: z.number().int().min(1).max(50).optional(),
  status: z.enum(["ALL", "ACTIVE", "REVOKED", "EXPIRED"]).optional(),
});

const platformSessionRevocationReasonSchema = z.enum([
  "USER_LOGOUT",
  "USER_LOGOUT_ALL",
  "USER_REVOKED_SESSION",
  "USER_REVOKED_OTHER_SESSIONS",
  "PASSWORD_CHANGED",
  "PASSWORD_RESET",
  "ACCOUNT_RESTRICTED",
  "SECURITY_REVOKED",
  "OTHER_REVOKED",
]);

export const platformActiveSessionItemSchema = z
  .object({
    id: z.string().trim().min(1),
    status: z.enum(["ACTIVE", "REVOKED", "EXPIRED"]),
    ipAddress: z.string().nullable(),
    userAgent: z.string().nullable(),
    deviceLabel: z.string().nullable(),
    mfaVerified: z.boolean(),
    rememberMe: z.boolean(),
    isCurrent: z.boolean(),
    lastActivityAt: isoDateStringSchema,
    expiresAt: isoDateStringSchema,
    createdAt: isoDateStringSchema,
    revokedAt: isoDateStringSchema.nullable().optional(),
    revocationReason: platformSessionRevocationReasonSchema.nullable().optional(),
  })
  // Strip any unexpected fields (e.g. token, refreshToken, tokenHash, familyId).
  .strip();

export const platformSessionPaginationSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(0),
  hasNextPage: z.boolean(),
  hasPrevPage: z.boolean(),
});

export const platformListSessionsResponseDataSchema = z.object({
  sessions: z.array(platformActiveSessionItemSchema),
  pagination: platformSessionPaginationSchema.optional(),
});

export const platformRevokeSessionResponseDataSchema = z.object({
  revoked: z.literal(true),
  sessionId: z.string().trim().min(1),
  currentSessionRevoked: z.boolean().optional(),
});

export const platformRevokeOtherSessionsResponseDataSchema = z.object({
  revokedCount: z.number().int().min(0),
  currentSessionRevoked: z.boolean().optional(),
  preservedSessionId: z.string().trim().min(1).optional(),
});

export interface PlatformListSessionsApiResult {
  sessions: Array<z.infer<typeof platformActiveSessionItemSchema>>;
  pagination: z.infer<typeof platformSessionPaginationSchema>;
}

export interface PlatformRevokeSessionApiResult {
  revoked: true;
  sessionId: string;
  currentSessionRevoked: boolean;
}

export interface PlatformRevokeOtherSessionsApiResult {
  revokedCount: number;
  currentSessionRevoked: boolean;
  preservedSessionId?: string;
}

function stripSessionTokens(
  parsed: z.infer<typeof platformAuthenticatedPayloadSchema>
): PlatformAuthenticatedSessionDto {
  return {
    status: "authenticated",
    sessionId: parsed.sessionId,
    expiresAt: parsed.expiresAt,
    refreshExpiresAt: parsed.refreshExpiresAt,
    user: parsed.user,
    roles: parsed.roles,
    mfaEnrollmentRequired: parsed.mfaEnrollmentRequired === true,
    mustChangePassword: parsed.mustChangePassword === true,
  };
}

function extractAuthErrorDetails(raw: unknown): PlatformAuthErrorDetails {
  if (!raw || typeof raw !== "object") {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const details: PlatformAuthErrorDetails = {};

  if (typeof obj.attemptsRemaining === "number" && Number.isFinite(obj.attemptsRemaining)) {
    details.attemptsRemaining = obj.attemptsRemaining;
  }
  if (typeof obj.lockedUntil === "string" && obj.lockedUntil.trim().length > 0) {
    details.lockedUntil = obj.lockedUntil;
  }
  if (typeof obj.cooldownSeconds === "number" && Number.isFinite(obj.cooldownSeconds)) {
    details.cooldownSeconds = obj.cooldownSeconds;
  }
  if (typeof obj.retryAfterSeconds === "number" && Number.isFinite(obj.retryAfterSeconds)) {
    details.retryAfterSeconds = Math.max(1, Math.ceil(obj.retryAfterSeconds));
  }
  if (
    obj.reason === "invalid" ||
    obj.reason === "expired" ||
    obj.reason === "revoked" ||
    obj.reason === "already_used" ||
    obj.reason === "restricted"
  ) {
    details.reason = obj.reason;
  }
  if (typeof obj.reasonCode === "string" && obj.reasonCode.trim().length > 0) {
    details.reasonCode = obj.reasonCode.trim().toUpperCase();
  }
  if (typeof obj.mustChangePassword === "boolean") {
    details.mustChangePassword = obj.mustChangePassword;
  }
  if (typeof obj.mfaEnrollmentRequired === "boolean") {
    details.mfaEnrollmentRequired = obj.mfaEnrollmentRequired;
  }
  return details;
}

type PlatformAuthErrorContext =
  | "login"
  | "mfa"
  | "forgot_password"
  | "reset_password_verify"
  | "reset_password"
  | "invitation_verify"
  | "invitation_accept"
  | "change_password"
  | "mfa_enroll"
  | "mfa_verify"
  | "mfa_recovery_regenerate"
  | "session"
  | "sessions_list"
  | "session_revoke"
  | "sessions_revoke_others"
  | "account_lifecycle"
  | "refresh"
  | "logout"
  | "logout_all"
  | "authz";

function normalizeAuthErrorCode(
  apiError: PlatformApiError,
  details: PlatformAuthErrorDetails,
  context: PlatformAuthErrorContext
): PlatformAuthErrorCode {
  const code = typeof apiError.code === "string" ? apiError.code.toUpperCase() : "";
  const csrfReason = apiError.getCsrfReasonCode() ?? details.reasonCode;
  const lowerMessage = (apiError.message || "").toLowerCase();

  switch (csrfReason) {
    case "CSRF_TOKEN_MISSING":
      return "CSRF_TOKEN_MISSING";
    case "CSRF_TOKEN_EXPIRED":
      return "CSRF_TOKEN_EXPIRED";
    case "CSRF_TOKEN_INVALID":
      return "CSRF_TOKEN_INVALID";
    case "CSRF_TOKEN_MISMATCH":
      return "CSRF_TOKEN_MISMATCH";
    default:
      break;
  }

  switch (code) {
    case "PASSWORD_CHANGE_REQUIRED":
      return "PASSWORD_CHANGE_REQUIRED";
    case "ACCOUNT_LOCKED":
      return "ACCOUNT_LOCKED";
    case "ACCOUNT_SUSPENDED":
      return "ACCOUNT_SUSPENDED";
    case "ACCOUNT_DISABLED":
      return "ACCOUNT_DISABLED";
    case "EMAIL_NOT_VERIFIED":
      return "EMAIL_NOT_VERIFIED";
    case "MFA_REQUIRED":
      return "MFA_REQUIRED";
    case "MFA_INVALID":
      return "MFA_INVALID";
    case "MFA_CHALLENGE_EXPIRED":
      return "MFA_CHALLENGE_EXPIRED";
    case "MFA_CHALLENGE_LOCKED":
      return "MFA_CHALLENGE_LOCKED";
    case "TOKEN_INVALID":
      if (details.reason === "already_used") return "TOKEN_ALREADY_USED";
      if (details.reason === "revoked") return "TOKEN_REVOKED";
      return "TOKEN_INVALID";
    case "TOKEN_EXPIRED":
      return "TOKEN_EXPIRED";
    case "SESSION_EXPIRED":
      return "SESSION_EXPIRED";
    case "AUTHENTICATION_REQUIRED":
      if (context === "login") return "INVALID_CREDENTIALS";
      if (
        (context === "change_password" || context === "mfa_recovery_regenerate") &&
        lowerMessage.includes("current password")
      ) {
        return "INVALID_CURRENT_PASSWORD";
      }
      if (
        context === "change_password" ||
        context === "mfa_enroll" ||
        context === "mfa_verify" ||
        context === "mfa_recovery_regenerate" ||
        context === "logout_all"
      ) {
        return "SESSION_EXPIRED";
      }
      return "AUTHENTICATION_REQUIRED";
    case "BAD_REQUEST":
      if (context === "mfa_enroll" && lowerMessage.includes("already enabled")) {
        return "MFA_ALREADY_ENABLED";
      }
      if (context === "mfa_recovery_regenerate" && lowerMessage.includes("not enabled")) {
        return "MFA_NOT_ENABLED";
      }
      if (
        context === "mfa_verify" &&
        (lowerMessage.includes("missing or expired") ||
          lowerMessage.includes("initiate enrollment again"))
      ) {
        return "MFA_ENROLLMENT_EXPIRED";
      }
      return "VALIDATION_ERROR";
    case "INSUFFICIENT_PERMISSION":
      return "INSUFFICIENT_PERMISSION";
    case "NOT_FOUND":
      return "NOT_FOUND";
    case "RATE_LIMITED":
      return "RATE_LIMITED";
    case "VALIDATION_ERROR":
      return "VALIDATION_ERROR";
    case "NETWORK_ERROR":
    case "SERVICE_UNAVAILABLE":
      return "NETWORK_ERROR";
    case "REQUEST_CANCELLED":
      return "REQUEST_CANCELLED";
    case "INVALID_RESPONSE":
      return "INVALID_RESPONSE";
    case "FORBIDDEN":
      if (details.mfaEnrollmentRequired) return "MFA_ENROLLMENT_REQUIRED";
      return "FORBIDDEN";
    default:
      break;
  }

  if (apiError.statusCode === 401) {
    if (context === "login") return "INVALID_CREDENTIALS";
    if (context === "refresh") return "SESSION_EXPIRED";
    if (
      (context === "change_password" || context === "mfa_recovery_regenerate") &&
      lowerMessage.includes("current password")
    ) {
      return "INVALID_CURRENT_PASSWORD";
    }
    if (
      context === "change_password" ||
      context === "mfa_enroll" ||
      context === "mfa_verify" ||
      context === "mfa_recovery_regenerate" ||
      context === "logout_all"
    ) {
      return "SESSION_EXPIRED";
    }
    if (context === "mfa") return "MFA_INVALID";
    return "AUTHENTICATION_REQUIRED";
  }
  if (apiError.statusCode === 403) {
    if (details.mustChangePassword) return "PASSWORD_CHANGE_REQUIRED";
    if (details.mfaEnrollmentRequired) return "MFA_ENROLLMENT_REQUIRED";
    return "FORBIDDEN";
  }
  if (apiError.statusCode === 404) return "NOT_FOUND";
  if (apiError.statusCode === 429) return "RATE_LIMITED";
  if (apiError.statusCode === 422 || apiError.statusCode === 400) {
    if (context === "mfa_enroll" && lowerMessage.includes("already enabled")) {
      return "MFA_ALREADY_ENABLED";
    }
    if (context === "mfa_recovery_regenerate" && lowerMessage.includes("not enabled")) {
      return "MFA_NOT_ENABLED";
    }
    if (
      context === "mfa_verify" &&
      (lowerMessage.includes("missing or expired") ||
        lowerMessage.includes("initiate enrollment again"))
    ) {
      return "MFA_ENROLLMENT_EXPIRED";
    }
    return "VALIDATION_ERROR";
  }
  if (apiError.statusCode === 502) return "INVALID_RESPONSE";
  if (apiError.statusCode === 503) return "NETWORK_ERROR";
  if (apiError.statusCode === 499) return "REQUEST_CANCELLED";
  return "UNKNOWN_ERROR";
}

function formatSafeAuthErrorMessage(
  code: PlatformAuthErrorCode,
  rawMessage: string,
  details: PlatformAuthErrorDetails,
  context?: PlatformAuthErrorContext
): string {
  const isInvitation =
    context === "invitation_verify" || context === "invitation_accept";
  switch (code) {
    case "INVALID_CREDENTIALS":
      return "Invalid email address or password.";
    case "INVALID_CURRENT_PASSWORD":
      return "Your current password is incorrect.";
    case "ACCOUNT_LOCKED":
      if (details.lockedUntil) {
        const until = new Date(details.lockedUntil);
        if (!Number.isNaN(until.getTime())) {
          return `Account is temporarily locked due to failed login attempts. Try again after ${until.toLocaleString()}.`;
        }
      }
      return "Account is temporarily locked due to failed login attempts.";
    case "ACCOUNT_SUSPENDED":
      return "This platform administrator account has been suspended.";
    case "ACCOUNT_DISABLED":
      return "This platform administrator account has been disabled.";
    case "EMAIL_NOT_VERIFIED":
      return "Verify your platform administrator email address before signing in.";
    case "PASSWORD_CHANGE_REQUIRED":
      return "A password change is required before accessing the Super Admin Console.";
    case "MFA_ENROLLMENT_REQUIRED":
      return "Multi-factor authentication enrollment is required before accessing privileged platform resources.";
    case "MFA_ENROLLMENT_EXPIRED":
      return "Your MFA enrollment setup has expired or was not found. Generate a new setup key to try again.";
    case "MFA_ALREADY_ENABLED":
      return "Multi-factor authentication is already enabled on this account.";
    case "MFA_NOT_ENABLED":
      return "Multi-factor authentication is not enabled on this account.";
    case "CSRF_TOKEN_EXPIRED":
      return "Your security token has expired. Refresh your authenticated session or sign in again before retrying.";
    case "CSRF_TOKEN_MISSING":
      return "Your security token is unavailable. Refresh the page or sign in again before retrying.";
    case "CSRF_TOKEN_INVALID":
    case "CSRF_TOKEN_MISMATCH":
      return "Your security token could not be verified. Refresh your session or sign in again before retrying.";
    case "MFA_CHALLENGE_EXPIRED":
      return "Your verification challenge has expired. Please sign in again.";
    case "MFA_CHALLENGE_LOCKED":
      return "Maximum verification attempts exceeded. Please sign in again.";
    case "TOKEN_INVALID":
      return isInvitation
        ? "This invitation link is invalid or unrecognized. Contact a platform administrator for a new invitation."
        : "This password reset link is invalid or has already been used. Request a new link to continue.";
    case "TOKEN_REVOKED":
      return "This invitation link has been revoked by a platform administrator. Request a new invitation to continue.";
    case "TOKEN_ALREADY_USED":
      return isInvitation
        ? "This invitation has already been accepted. Sign in with your account credentials to continue."
        : "This password reset link has already been used. Request a new reset link to continue.";
    case "TOKEN_EXPIRED":
      return isInvitation
        ? "This invitation link has expired. Contact a platform administrator to resend your invitation."
        : "This password reset link has expired. Request a new reset link to continue.";
    case "RATE_LIMITED":
      if (typeof details.retryAfterSeconds === "number" && details.retryAfterSeconds > 0) {
        return `Too many requests. Please wait ${details.retryAfterSeconds} seconds before trying again.`;
      }
      return "Too many authentication requests. Please wait a moment and try again.";
    case "NETWORK_ERROR":
      return "Unable to reach the platform authentication service. Check your connection and try again.";
    case "NOT_FOUND":
      return context === "session_revoke"
        ? "This session was not found or has already been removed."
        : "The requested resource could not be found.";
    case "SESSION_EXPIRED":
      return "Your platform session has expired. Please sign in again.";
    case "INVALID_RESPONSE":
      return "Received an unexpected response from the platform authentication service.";
    default:
      return rawMessage || "Authentication request failed.";
  }
}

export function normalizePlatformAuthError(
  error: unknown,
  context: PlatformAuthErrorContext
): PlatformAuthApiError {
  if (error instanceof PlatformAuthApiError) {
    return error;
  }
  if (error instanceof PlatformApiError) {
    const details = extractAuthErrorDetails(error.details);
    const code = normalizeAuthErrorCode(error, details, context);
    return new PlatformAuthApiError({
      message: formatSafeAuthErrorMessage(code, error.message, details, context),
      statusCode: error.statusCode,
      code,
      backendCode: typeof error.code === "string" ? error.code : undefined,
      details,
      fieldErrors: error.errors,
    });
  }
  return new PlatformAuthApiError({
    message: "Unable to complete authentication request.",
    statusCode: 500,
    code: "UNKNOWN_ERROR",
  });
}

function parseWithSchema<T>(
  schema: z.ZodType<T>,
  payload: unknown,
  endpointLabel: string
): T {
  const result = schema.safeParse(payload);
  if (!result.success) {
    throw new PlatformAuthApiError({
      message: `Malformed response received from platform endpoint "${endpointLabel}".`,
      statusCode: 502,
      code: "INVALID_RESPONSE",
    });
  }
  return result.data;
}

function mapBackendStatusToUiStatus(status: PlatformBackendUserStatus): PlatformUserStatus {
  switch (status) {
    case "ACTIVE":
      return "active";
    case "SUSPENDED":
    case "LOCKED":
      return "suspended";
    case "PENDING_INVITE":
    case "PENDING_VERIFICATION":
      return "pending_invite";
    case "DEACTIVATED":
      return "deactivated";
  }
}

export function mapBackendUserToPlatformUser(
  backendUser: PlatformBackendAuthUser,
  roles: readonly string[]
): PlatformUser {
  const roleKeys = Array.from(new Set([backendUser.primaryRoleKey, ...roles]));
  return {
    id: backendUser.id,
    name: backendUser.displayName,
    email: backendUser.email,
    role: backendUser.primaryRoleKey,
    assignedRoles: roleKeys,
    status: mapBackendStatusToUiStatus(backendUser.status),
    avatarUrl: backendUser.profile?.avatarStorageKey ?? undefined,
    department: backendUser.department ?? undefined,
    lastLoginAt: backendUser.lastLoginAt ?? undefined,
    createdAt: backendUser.emailVerifiedAt ?? backendUser.lastLoginAt ?? "",
    twoFactorEnabled: backendUser.mfaEnabled,
  };
}

export const platformAccountLifecycleActionSchema = z.enum([
  "ACTIVATE",
  "SUSPEND",
  "REACTIVATE",
  "DISABLE",
  "UNLOCK",
]);

export const platformAccountLifecyclePayloadSchema = z
  .object({
    reason: z.string().trim().min(3, "Reason must be at least 3 characters.").max(500).optional(),
  })
  .strict();

export const platformAccountLifecycleResponseDataSchema = z.object({
  userId: z.string().trim().min(1),
  pool: z.enum(["platform", "tenant"]),
  previousStatus: platformBackendUserStatusSchema,
  newStatus: platformBackendUserStatusSchema,
  revokedSessionCount: z.number().int().min(0),
  actorRank: z.number().int().min(0).optional(),
  targetRank: z.number().int().min(0).optional(),
});

export interface PlatformAccountLifecycleApiResult {
  userId: string;
  pool: "platform" | "tenant";
  previousStatus: PlatformBackendUserStatus;
  newStatus: PlatformBackendUserStatus;
  revokedSessionCount: number;
  actorRank?: number;
  targetRank?: number;
}

export function buildPlatformSessionFromBackend(params: {
  sessionId: string;
  user: PlatformBackendAuthUser;
  roles: string[];
  expiresAt?: string;
  refreshExpiresAt?: string;
  mfaEnrollmentRequired: boolean;
  mustChangePassword: boolean;
  authz?: PlatformMyAuthzSnapshotDto;
}): PlatformSession {
  const rawPermissionIds = params.authz ? [...params.authz.effectivePermissions] : [];
  const partitioned = partitionPlatformPermissions(rawPermissionIds);
  const roleDetails: PlatformRole[] = (params.authz?.roles ?? []).map((r) => ({
    id: r.roleKey,
    name: r.roleName,
    description: "",
    category: r.isSystem === false ? "custom" : "system",
    isSystemManaged: r.isSystem !== false,
    isSystemCritical: Boolean(r.isSystemCritical),
    isPrivileged:
      Boolean(r.isSystemCritical) ||
      resolveCanonicalPlatformRoleRank(r.roleKey, { isSystemCritical: r.isSystemCritical }) >= 40,
    rank: resolveCanonicalPlatformRoleRank(r.roleKey, {
      isSystemCritical: r.isSystemCritical,
    }),
    permissions: [...rawPermissionIds],
    effectivePermissions: [...rawPermissionIds],
    createdAt: "",
  }));

  const resolvedPermissions = partitioned.active
    .map((key) => CANONICAL_PERMISSION_BY_KEY.get(key))
    .filter((def): def is NonNullable<typeof def> => Boolean(def))
    .map(toUiPlatformPermission);

  const deprecatedPermissions = partitioned.deprecated
    .map((key) => CANONICAL_PERMISSION_BY_KEY.get(key))
    .filter((def): def is NonNullable<typeof def> => Boolean(def))
    .map(toUiPlatformPermission);

  const effectivePermissions: EffectivePermissionsSummary = {
    userId: params.user.id,
    userName: params.user.displayName,
    userEmail: params.user.email,
    assignedRoleIds: params.roles,
    assignedRoles: roleDetails,
    effectivePermissions: resolvedPermissions,
    privilegedPermissions: resolvedPermissions.filter((p) => p.isPrivileged),
    deprecatedPermissions,
    inheritedFrom: {},
    invalidRoleReferences: [],
    invalidPermissionReferences: [...partitioned.unknown, ...partitioned.invalid],
    totalPermissionCount: resolvedPermissions.length,
    isSuperAdmin: params.roles.some((r) => r === "platform_owner" || r === "super_admin"),
  };

  return {
    user: mapBackendUserToPlatformUser(params.user, params.roles),
    backendUser: params.user,
    sessionId: params.sessionId,
    roles: [...params.roles],
    roleDetails,
    effectivePermissions,
    // Preserve exact reported permission keys (no silent stripping); `hasPlatformPermission`
    // and `resolveEffectivePlatformPermissions` fail closed on deprecated/unknown/invalid keys.
    permissionIds: rawPermissionIds,
    unknownPermissionIds: partitioned.unknown,
    deprecatedPermissionIds: partitioned.deprecated,
    issuedAt: new Date().toISOString(),
    expiresAt: params.expiresAt ?? "",
    refreshExpiresAt: params.refreshExpiresAt,
    twoFactorVerified: params.user.mfaEnabled,
    mfaEnrollmentRequired: params.mfaEnrollmentRequired,
    mustChangePassword: params.mustChangePassword,
    simulated: false,
  };
}

/**
 * Reads the backend's non-HttpOnly hint cookie (`sms_platform_session_active`) ONLY to
 * decide whether an unauthenticated `/auth/me` 401 merits a refresh attempt.
 * NEVER treat this cookie as proof of authentication.
 */
export function hasBackendPlatformSessionHintCookie(): boolean {
  if (typeof document === "undefined" || typeof document.cookie !== "string") {
    return false;
  }
  return document.cookie
    .split(";")
    .some((part) => part.trim() === "sms_platform_session_active=true");
}

function validateRequest<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new PlatformAuthApiError({
      message: firstIssue?.message || "Invalid authentication request input.",
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  }
  return parsed.data;
}

export const platformAuthApi = {
  async login(
    payload: { email: string; password: string; rememberMe?: boolean },
    options?: PlatformRequestOptions
  ): Promise<PlatformLoginApiResult> {
    const validPayload = validateRequest(platformLoginRequestPayloadSchema, {
      email: payload.email.trim().toLowerCase(),
      password: payload.password,
      rememberMe: Boolean(payload.rememberMe),
    });

    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.LOGIN,
        validPayload,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from platform login endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      const data = parseWithSchema(
        platformLoginResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.LOGIN
      );
      if (data.status === "requires_2fa") {
        return {
          status: "requires_2fa",
          challenge: {
            challengeId: data.challenge.challengeId,
            email: data.challenge.email,
            expiresAt: data.challenge.expiresAt,
            resendCooldownSeconds: data.challenge.resendCooldownSeconds,
            attemptsRemaining: data.challenge.attemptsRemaining,
          },
        };
      }
      return stripSessionTokens(data);
    } catch (error) {
      throw normalizePlatformAuthError(error, "login");
    }
  },

  async verifyLoginMfa(
    payload: {
      challengeId: string;
      email?: string;
      code: string;
      isRecovery?: boolean;
      rememberDevice?: boolean;
      rememberMe?: boolean;
    },
    options?: PlatformRequestOptions
  ): Promise<PlatformAuthenticatedSessionDto> {
    const validPayload = validateRequest(platformTwoFactorVerifyPayloadSchema, {
      challengeId: payload.challengeId,
      email: payload.email ? payload.email.trim().toLowerCase() : undefined,
      code: payload.code.trim(),
      isRecovery: Boolean(payload.isRecovery),
      rememberDevice: payload.rememberDevice,
      rememberMe: payload.rememberMe,
    });

    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.LOGIN_2FA,
        validPayload,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from MFA verification endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      const data = parseWithSchema(
        platformAuthenticatedPayloadSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.LOGIN_2FA
      );
      return stripSessionTokens(data);
    } catch (error) {
      throw normalizePlatformAuthError(error, "mfa");
    }
  },

  async resendLoginMfa(
    challengeId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformTwoFactorResendResultDto> {
    const validPayload = validateRequest(platformTwoFactorResendPayloadSchema, {
      challengeId,
    });

    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.LOGIN_2FA_RESEND,
        validPayload,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from MFA resend endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      return parseWithSchema(
        platformTwoFactorResendResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.LOGIN_2FA_RESEND
      );
    } catch (error) {
      throw normalizePlatformAuthError(error, "mfa");
    }
  },

  async requestPasswordReset(
    payload: { email: string },
    options?: PlatformRequestOptions
  ): Promise<PlatformForgotPasswordApiResult> {
    const validPayload = validateRequest(platformForgotPasswordRequestPayloadSchema, {
      email: payload.email.trim().toLowerCase(),
    });

    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.FORGOT_PASSWORD,
        validPayload,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from password recovery endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      return parseWithSchema(
        platformForgotPasswordResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.FORGOT_PASSWORD
      );
    } catch (error) {
      throw normalizePlatformAuthError(error, "forgot_password");
    }
  },

  async verifyPasswordResetToken(
    token: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformResetTokenVerifyApiResult> {
    const validQuery = validateRequest(platformResetTokenVerifyQuerySchema, {
      token: token.trim(),
    });

    try {
      const response = await platformApiClient.get<unknown>(
        PLATFORM_AUTH_ENDPOINTS.RESET_PASSWORD_VERIFY,
        {
          ...options,
          skipAuthRefresh: true,
          params: {
            ...options?.params,
            token: validQuery.token,
          },
        }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from reset token verification endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      return parseWithSchema(
        platformResetTokenVerifyResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.RESET_PASSWORD_VERIFY
      );
    } catch (error) {
      throw normalizePlatformAuthError(error, "reset_password_verify");
    }
  },

  async resetPassword(
    payload: {
      token: string;
      newPassword: string;
      confirmPassword: string;
    },
    options?: PlatformRequestOptions
  ): Promise<PlatformResetPasswordApiResult> {
    const validPayload = validateRequest(platformResetPasswordRequestPayloadSchema, {
      token: payload.token.trim(),
      newPassword: payload.newPassword,
      confirmPassword: payload.confirmPassword,
    });

    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.RESET_PASSWORD,
        validPayload,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from password reset endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      return parseWithSchema(
        platformResetPasswordResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.RESET_PASSWORD
      );
    } catch (error) {
      throw normalizePlatformAuthError(error, "reset_password");
    }
  },

  async verifyInvitation(
    token: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformInvitationVerifyApiResult> {
    const validQuery = validateRequest(platformInvitationVerifyQuerySchema, {
      token: token.trim(),
    });

    try {
      const response = await platformApiClient.get<unknown>(
        PLATFORM_AUTH_ENDPOINTS.INVITATION_VERIFY,
        {
          ...options,
          skipAuthRefresh: true,
          params: {
            ...options?.params,
            token: validQuery.token,
          },
        }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from invitation verification endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      return parseWithSchema(
        platformInvitationVerifyResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.INVITATION_VERIFY
      );
    } catch (error) {
      throw normalizePlatformAuthError(error, "invitation_verify");
    }
  },

  async acceptInvitation(
    payload: {
      token: string;
      password: string;
      confirmPassword: string;
      name?: string;
      idempotencyKey?: string;
    },
    options?: PlatformRequestOptions
  ): Promise<PlatformAcceptInvitationApiResult> {
    const trimmedName = payload.name?.trim();
    const trimmedIdem = payload.idempotencyKey?.trim();
    const validPayload = validateRequest(platformAcceptInvitationRequestPayloadSchema, {
      token: payload.token.trim(),
      password: payload.password,
      confirmPassword: payload.confirmPassword,
      ...(trimmedName ? { name: trimmedName } : {}),
      ...(trimmedIdem ? { idempotencyKey: trimmedIdem } : {}),
    });

    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.INVITATION_ACCEPT,
        validPayload,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from invitation acceptance endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      return parseWithSchema(
        platformAcceptInvitationResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.INVITATION_ACCEPT
      );
    } catch (error) {
      throw normalizePlatformAuthError(error, "invitation_accept");
    }
  },

  async changePassword(
    payload: {
      currentPassword: string;
      newPassword: string;
      confirmPassword: string;
      revokeOtherSessions?: boolean;
    },
    options?: PlatformRequestOptions
  ): Promise<PlatformChangePasswordApiResult> {
    const validPayload = validateRequest(platformChangePasswordRequestPayloadSchema, {
      currentPassword: payload.currentPassword,
      newPassword: payload.newPassword,
      confirmPassword: payload.confirmPassword,
      revokeOtherSessions: payload.revokeOtherSessions ?? true,
    });

    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.CHANGE_PASSWORD,
        validPayload,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from password change endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      return parseWithSchema(
        platformChangePasswordResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.CHANGE_PASSWORD
      );
    } catch (error) {
      throw normalizePlatformAuthError(error, "change_password");
    }
  },

  async initiateMfaEnrollment(
    options?: PlatformRequestOptions
  ): Promise<PlatformMfaEnrollApiResult> {
    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.MFA_ENROLL,
        {},
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from MFA enrollment endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      return parseWithSchema(
        platformMfaEnrollResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.MFA_ENROLL
      );
    } catch (error) {
      throw normalizePlatformAuthError(error, "mfa_enroll");
    }
  },

  async confirmMfaEnrollment(
    payload: { code: string },
    options?: PlatformRequestOptions
  ): Promise<PlatformMfaConfirmApiResult> {
    const validPayload = validateRequest(platformMfaConfirmRequestPayloadSchema, {
      code: payload.code.trim(),
    });

    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.MFA_VERIFY,
        validPayload,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from MFA enrollment verification endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      const parsed = parseWithSchema(
        platformMfaConfirmResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.MFA_VERIFY
      );
      return {
        enabled: true,
        recoveryCodes: [...parsed.recoveryCodes],
      };
    } catch (error) {
      throw normalizePlatformAuthError(error, "mfa_verify");
    }
  },

  async refreshSession(
    options?: PlatformRequestOptions
  ): Promise<PlatformAuthenticatedSessionDto> {
    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.REFRESH,
        {},
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from platform session refresh endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      const data = parseWithSchema(
        platformAuthenticatedPayloadSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.REFRESH
      );
      return stripSessionTokens(data);
    } catch (error) {
      throw normalizePlatformAuthError(error, "refresh");
    }
  },

  async logout(options?: PlatformRequestOptions): Promise<PlatformLogoutApiResult> {
    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.LOGOUT,
        {},
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from platform logout endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      const parsed = parseWithSchema(
        platformLogoutResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.LOGOUT
      );
      return { loggedOut: parsed.loggedOut === true };
    } catch (error) {
      throw normalizePlatformAuthError(error, "logout");
    }
  },

  async logoutAll(options?: PlatformRequestOptions): Promise<PlatformLogoutAllApiResult> {
    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.LOGOUT_ALL,
        {},
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from platform logout-all endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      return parseWithSchema(
        platformLogoutAllResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.LOGOUT_ALL
      );
    } catch (error) {
      throw normalizePlatformAuthError(error, "logout_all");
    }
  },

  async regenerateMfaRecoveryCodes(
    payload: { currentPassword: string; code: string },
    options?: PlatformRequestOptions
  ): Promise<PlatformMfaRegenerateCodesApiResult> {
    const validPayload = validateRequest(platformMfaRegenerateCodesRequestPayloadSchema, {
      currentPassword: payload.currentPassword,
      code: payload.code.trim(),
    });

    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.MFA_RECOVERY_CODES_REGENERATE,
        validPayload,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message:
            "Malformed response received from MFA recovery-code regeneration endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      const parsed = parseWithSchema(
        platformMfaRegenerateCodesResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.MFA_RECOVERY_CODES_REGENERATE
      );
      return {
        recoveryCodes: [...parsed.recoveryCodes],
      };
    } catch (error) {
      throw normalizePlatformAuthError(error, "mfa_recovery_regenerate");
    }
  },

  async getMe(options?: PlatformRequestOptions): Promise<PlatformSessionIdentityDto> {
    try {
      const response = await platformApiClient.get<unknown>(
        PLATFORM_AUTH_ENDPOINTS.ME,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from platform identity endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      const parsed = parseWithSchema(
        platformSessionIdentityDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.ME
      );
      return {
        sessionId: parsed.sessionId,
        user: parsed.user,
        roles: parsed.roles,
        mfaEnrollmentRequired: parsed.mfaEnrollmentRequired === true,
        mustChangePassword: parsed.mustChangePassword === true,
      };
    } catch (error) {
      throw normalizePlatformAuthError(error, "session");
    }
  },

  async getSession(options?: PlatformRequestOptions): Promise<PlatformSessionIdentityDto> {
    try {
      const response = await platformApiClient.get<unknown>(
        PLATFORM_AUTH_ENDPOINTS.SESSION,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from platform session endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      const parsed = parseWithSchema(
        platformSessionIdentityDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.SESSION
      );
      return {
        sessionId: parsed.sessionId,
        user: parsed.user,
        roles: parsed.roles,
        mfaEnrollmentRequired: parsed.mfaEnrollmentRequired === true,
        mustChangePassword: parsed.mustChangePassword === true,
      };
    } catch (error) {
      throw normalizePlatformAuthError(error, "session");
    }
  },

  async getMyAuthorization(
    options?: PlatformRequestOptions
  ): Promise<PlatformMyAuthzSnapshotDto> {
    try {
      const response = await platformApiClient.get<unknown>(
        PLATFORM_AUTH_ENDPOINTS.RBAC_ME,
        { ...options, skipAuthRefresh: true }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from platform authorization endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      return parseWithSchema(
        platformMyAuthzSnapshotSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.RBAC_ME
      );
    } catch (error) {
      throw normalizePlatformAuthError(error, "authz");
    }
  },

  async listSessions(
    params?: {
      page?: number;
      limit?: number;
      status?: "ALL" | "ACTIVE" | "REVOKED" | "EXPIRED";
    },
    options?: PlatformRequestOptions
  ): Promise<PlatformListSessionsApiResult> {
    const validQuery = validateRequest(platformListSessionsQuerySchema, {
      page: params?.page,
      limit: params?.limit,
      status: params?.status,
    });

    try {
      const response = await platformApiClient.get<unknown>(
        PLATFORM_AUTH_ENDPOINTS.SESSIONS,
        {
          ...options,
          params: {
            ...options?.params,
            ...(validQuery.page !== undefined ? { page: validQuery.page } : {}),
            ...(validQuery.limit !== undefined ? { limit: validQuery.limit } : {}),
            ...(validQuery.status !== undefined ? { status: validQuery.status } : {}),
          },
        }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from platform sessions endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      const parsed = parseWithSchema(
        platformListSessionsResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.SESSIONS
      );
      const fallbackLimit = validQuery.limit ?? Math.max(parsed.sessions.length, 1);
      const fallbackTotal = parsed.sessions.length;
      const pagination = parsed.pagination ?? {
        page: validQuery.page ?? 1,
        limit: fallbackLimit,
        total: fallbackTotal,
        totalPages: fallbackTotal === 0 ? 0 : 1,
        hasNextPage: false,
        hasPrevPage: false,
      };
      return {
        sessions: parsed.sessions,
        pagination,
      };
    } catch (error) {
      throw normalizePlatformAuthError(error, "sessions_list");
    }
  },

  async revokeSession(
    sessionId: string,
    options?: PlatformRequestOptions
  ): Promise<PlatformRevokeSessionApiResult> {
    const validSessionId = validateRequest(
      platformSessionIdParamSchema,
      sessionId.trim()
    );

    try {
      const response = await platformApiClient.delete<unknown>(
        `${PLATFORM_AUTH_ENDPOINTS.SESSIONS}/${encodeURIComponent(validSessionId)}`,
        options
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from platform session revocation endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      const parsed = parseWithSchema(
        platformRevokeSessionResponseDataSchema,
        response.data,
        `${PLATFORM_AUTH_ENDPOINTS.SESSIONS}/:sessionId`
      );
      return {
        revoked: true,
        sessionId: parsed.sessionId,
        currentSessionRevoked: parsed.currentSessionRevoked === true,
      };
    } catch (error) {
      throw normalizePlatformAuthError(error, "session_revoke");
    }
  },

  async revokeOtherSessions(
    options?: PlatformRequestOptions
  ): Promise<PlatformRevokeOtherSessionsApiResult> {
    try {
      const response = await platformApiClient.post<unknown>(
        PLATFORM_AUTH_ENDPOINTS.SESSIONS_REVOKE_OTHERS,
        {},
        options
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message:
            "Malformed response received from platform revoke-other-sessions endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      const parsed = parseWithSchema(
        platformRevokeOtherSessionsResponseDataSchema,
        response.data,
        PLATFORM_AUTH_ENDPOINTS.SESSIONS_REVOKE_OTHERS
      );
      return {
        revokedCount: parsed.revokedCount,
        currentSessionRevoked: parsed.currentSessionRevoked === true,
        preservedSessionId: parsed.preservedSessionId,
      };
    } catch (error) {
      throw normalizePlatformAuthError(error, "sessions_revoke_others");
    }
  },

  async transitionPlatformAccountLifecycle(
    userId: string,
    action: "ACTIVATE" | "SUSPEND" | "REACTIVATE" | "DISABLE" | "UNLOCK",
    payload?: { reason?: string },
    options?: PlatformRequestOptions
  ): Promise<PlatformAccountLifecycleApiResult> {
    const validUserId = validateRequest(platformSessionIdParamSchema, userId.trim());
    const validAction = validateRequest(platformAccountLifecycleActionSchema, action);
    const validBody = validateRequest(
      platformAccountLifecyclePayloadSchema,
      payload?.reason !== undefined ? { reason: payload.reason } : {}
    );
    const actionSegment = validAction.toLowerCase();

    try {
      const response = await platformApiClient.post<unknown>(
        `${PLATFORM_AUTH_ENDPOINTS.ACCOUNT_LIFECYCLE_BASE}/${encodeURIComponent(validUserId)}/${actionSegment}`,
        validBody,
        {
          ...options,
          retries: 0,
          retryOnAuthRefresh: false,
        }
      );
      if (response?.success !== true || response.data === undefined) {
        throw new PlatformAuthApiError({
          message: "Malformed response received from account lifecycle endpoint.",
          statusCode: 502,
          code: "INVALID_RESPONSE",
        });
      }
      return parseWithSchema(
        platformAccountLifecycleResponseDataSchema,
        response.data,
        `${PLATFORM_AUTH_ENDPOINTS.ACCOUNT_LIFECYCLE_BASE}/:userId/${actionSegment}`
      );
    } catch (error) {
      throw normalizePlatformAuthError(error, "account_lifecycle");
    }
  },
};
