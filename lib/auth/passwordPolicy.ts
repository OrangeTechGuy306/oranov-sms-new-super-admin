/**
 * Client-side mirror of the backend password policy (`PasswordService.validateStrength`).
 *
 * The backend remains the authoritative validator (`POST /api/platform/v1/auth/change-password`).
 * Error messages MUST NEVER echo or embed submitted password values.
 */

export const DEFAULT_PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const COMMON_WEAK_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  'password123!',
  'p@ssword1',
  'p@ssw0rd',
  'p@ssw0rd!',
  'qwerty123',
  'qwerty123!',
  'admin123',
  'admin123!',
  'welcome1',
  'welcome123',
  'welcome123!',
  'letmein1!',
  'changeme1!',
  'school123!',
  '12345678',
  '123456789',
  '1234567890',
  'abcd1234!',
  'iloveyou1!',
  'sunshine1!',
  'princess1!',
  'football1!',
  'master123!',
]);

export interface PasswordRuleCheck {
  id:
    | 'min_length'
    | 'max_length'
    | 'uppercase'
    | 'lowercase'
    | 'digit'
    | 'special'
    | 'no_null_byte'
    | 'not_common'
    | 'not_identity'
    | 'differs_from_current';
  label: string;
  passed: boolean;
}

export interface PasswordPolicyEvaluation {
  valid: boolean;
  checks: PasswordRuleCheck[];
  fieldErrors: {
    currentPassword?: string[];
    newPassword?: string[];
    confirmPassword?: string[];
  };
}

export function evaluatePasswordPolicy(params: {
  currentPassword?: string;
  newPassword: string;
  confirmPassword?: string;
  email?: string;
  username?: string;
  minLength?: number;
  requireCurrentPassword?: boolean;
}): PasswordPolicyEvaluation {
  const minLength = params.minLength ?? DEFAULT_PASSWORD_MIN_LENGTH;
  const newPassword = params.newPassword;
  const currentPassword = params.currentPassword ?? '';
  const fieldErrors: PasswordPolicyEvaluation['fieldErrors'] = {};

  if (params.requireCurrentPassword !== false && currentPassword.length === 0) {
    fieldErrors.currentPassword = ['Current password is required.'];
  }

  const hasNoNullByte = !newPassword.includes('\0');
  const meetsMinLength = newPassword.length >= minLength;
  const meetsMaxLength = newPassword.length <= PASSWORD_MAX_LENGTH;
  const hasUppercase = /[A-Z]/.test(newPassword);
  const hasLowercase = /[a-z]/.test(newPassword);
  const hasDigit = /[0-9]/.test(newPassword);
  const hasSpecial = /[^A-Za-z0-9]/.test(newPassword);

  const lowered = newPassword.trim().toLowerCase();
  const compact = lowered.replace(/[^a-z0-9]/g, '');
  const notCommon =
    newPassword.length > 0 &&
    !COMMON_WEAK_PASSWORDS.has(lowered) &&
    !COMMON_WEAK_PASSWORDS.has(compact);

  let containsIdentity = false;
  if (params.email) {
    const localPart = params.email.trim().toLowerCase().split('@')[0];
    if (localPart && localPart.length >= 4 && lowered.includes(localPart)) {
      containsIdentity = true;
    }
  }
  if (params.username) {
    const normalizedUsername = params.username.trim().toLowerCase();
    if (normalizedUsername.length >= 4 && lowered.includes(normalizedUsername)) {
      containsIdentity = true;
    }
  }

  const differsFromCurrent =
    currentPassword.length === 0 || newPassword !== currentPassword;

  const checks: PasswordRuleCheck[] = [
    {
      id: 'min_length',
      label: `At least ${minLength} characters (12+ recommended)`,
      passed: meetsMinLength,
    },
    {
      id: 'max_length',
      label: `No more than ${PASSWORD_MAX_LENGTH} characters`,
      passed: newPassword.length > 0 && meetsMaxLength,
    },
    {
      id: 'uppercase',
      label: 'At least one uppercase letter (A-Z)',
      passed: hasUppercase,
    },
    {
      id: 'lowercase',
      label: 'At least one lowercase letter (a-z)',
      passed: hasLowercase,
    },
    {
      id: 'digit',
      label: 'At least one number (0-9)',
      passed: hasDigit,
    },
    {
      id: 'special',
      label: 'At least one special character (e.g. ! @ # $ %)',
      passed: hasSpecial,
    },
    {
      id: 'no_null_byte',
      label: 'No forbidden control characters',
      passed: hasNoNullByte,
    },
    {
      id: 'not_common',
      label: 'Not a common or easily guessed password',
      passed: notCommon,
    },
    {
      id: 'not_identity',
      label: 'Does not contain your email name or username',
      passed: newPassword.length > 0 && !containsIdentity,
    },
    {
      id: 'differs_from_current',
      label: 'Different from your current temporary password',
      passed: newPassword.length > 0 && differsFromCurrent,
    },
  ];

  const newPasswordErrors: string[] = [];
  if (newPassword.length === 0) {
    newPasswordErrors.push('New password is required.');
  } else {
    if (!hasNoNullByte) {
      newPasswordErrors.push('Password contains forbidden control characters.');
    }
    if (!meetsMinLength) {
      newPasswordErrors.push(`Password must be at least ${minLength} characters long.`);
    }
    if (!meetsMaxLength) {
      newPasswordErrors.push(`Password must not exceed ${PASSWORD_MAX_LENGTH} characters.`);
    }
    if (!hasUppercase) {
      newPasswordErrors.push('Password must include at least one uppercase letter.');
    }
    if (!hasLowercase) {
      newPasswordErrors.push('Password must include at least one lowercase letter.');
    }
    if (!hasDigit) {
      newPasswordErrors.push('Password must include at least one numeric digit.');
    }
    if (!hasSpecial) {
      newPasswordErrors.push('Password must include at least one special character.');
    }
    if (!notCommon) {
      newPasswordErrors.push('This password is too common and easily guessed.');
    }
    if (containsIdentity) {
      newPasswordErrors.push('Password must not contain your email address or username.');
    }
    if (!differsFromCurrent) {
      newPasswordErrors.push('New password must differ from your current password.');
    }
  }

  if (newPasswordErrors.length > 0) {
    fieldErrors.newPassword = newPasswordErrors;
  }

  if (params.confirmPassword !== undefined) {
    if (params.confirmPassword.length === 0) {
      fieldErrors.confirmPassword = ['Confirm your new password.'];
    } else if (params.confirmPassword !== newPassword) {
      fieldErrors.confirmPassword = ['Passwords do not match.'];
    }
  }

  const valid =
    !fieldErrors.currentPassword &&
    !fieldErrors.newPassword &&
    !fieldErrors.confirmPassword;

  return { valid, checks, fieldErrors };
}
