import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  PLATFORM_GUEST_ONLY_PATHS,
  PLATFORM_PUBLIC_AUTH_PATHS,
  isPlatformRestrictedSetupPath,
} from '@/lib/auth/platformAuthConfig';
import { getSafePlatformReturnUrl } from '@/lib/auth/urlSecurity';

/**
 * Determines whether the incoming Super Admin console request carries a session hint.
 *
 * SECURITY NOTICE:
 * - Backend HttpOnly cookie (`sms_platform_session`) is set for the access token TTL (`path=/`).
 * - Backend also sets non-HttpOnly hint cookie (`sms_platform_session_active=true`) for the
 *   refresh token TTL (`path=/`) because the HttpOnly refresh cookie (`sms_platform_refresh`)
 *   is restricted to `path=/api/platform/v1/auth` and is not sent on page navigations.
 * - Neither cookie is treated as proof of authentication: `PlatformProtectedRoute` fails closed
 *   until the backend verifies `/api/platform/v1/auth/session` (or `/auth/refresh`).
 */
function hasPlatformAccessCookie(request: NextRequest): boolean {
  const backendSessionCookie = request.cookies.get('sms_platform_session')?.value;
  return Boolean(backendSessionCookie && backendSessionCookie.trim().length > 0);
}

function hasPlatformSessionHint(request: NextRequest): boolean {
  if (hasPlatformAccessCookie(request)) {
    return true;
  }

  return request.cookies.get('sms_platform_session_active')?.value === 'true';
}

export function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;

  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/static') ||
    pathname.includes('.')
  ) {
    return NextResponse.next();
  }

  const hasAccessCookie = hasPlatformAccessCookie(request);
  const hasSessionHint = hasPlatformSessionHint(request);
  const isPublicPath = PLATFORM_PUBLIC_AUTH_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
  const isRestrictedSetupPath = isPlatformRestrictedSetupPath(pathname);
  const isGuestOnlyPath = PLATFORM_GUEST_ONLY_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );

  // 1. Fail closed on protected console routes and restricted setup routes when neither
  // access cookie nor refresh-window hint exists.
  if (!hasSessionHint && (!isPublicPath || isRestrictedSetupPath)) {
    const loginUrl = new URL('/login', request.url);
    if (isRestrictedSetupPath) {
      loginUrl.searchParams.set('reason', 'unauthenticated');
      return NextResponse.redirect(loginUrl);
    }
    const fullTarget = pathname + search;
    if (fullTarget && fullTarget !== '/') {
      const safeReturn = getSafePlatformReturnUrl(fullTarget, '');
      if (safeReturn && safeReturn !== '/') {
        loginUrl.searchParams.set('returnUrl', safeReturn);
      }
    }
    return NextResponse.redirect(loginUrl);
  }

  // 2. Avoid leaving operators who have an active access cookie on guest auth routes
  // (unless explicitly handling expired, unauthenticated, logout, or restricted states).
  // Do NOT redirect away solely on the non-HttpOnly hint cookie to prevent redirect bounces
  // when an access cookie expired or the hint is stale.
  const reason = searchParams.get('reason');
  const allowGuestRoute =
    reason === 'expired' ||
    reason === 'unauthenticated' ||
    reason === 'logout' ||
    reason === 'logout_unconfirmed' ||
    reason === 'password_reset' ||
    reason === 'invitation_accepted' ||
    reason === 'invitation_mfa_required' ||
    reason === 'password_change_required' ||
    reason === 'mfa_enrollment_required';

  if (
    hasAccessCookie &&
    isGuestOnlyPath &&
    !allowGuestRoute &&
    pathname !== '/2fa' &&
    pathname !== '/forgot-password' &&
    pathname !== '/reset-password' &&
    pathname !== '/accept-invitation'
  ) {
    const safeReturn = getSafePlatformReturnUrl(
      searchParams.get('returnUrl'),
      '/'
    );
    return NextResponse.redirect(new URL(safeReturn, request.url));
  }

  const response = NextResponse.next();
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
