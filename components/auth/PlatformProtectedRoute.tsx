'use client';

import React, { useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { AlertTriangle, RefreshCw, ShieldAlert } from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { resolvePlatformAuthGate } from '@/lib/auth/platformRouteGuard';
import { isPlatformMockAuthEnabled } from '@/lib/auth/platformAuthConfig';
import { platformSessionAdapter } from '@/lib/auth/platformSessionAdapter';
import { PlatformAuthCard } from './PlatformAuthCard';
import { PlatformAuthLoadingScreen } from './PlatformAuthLoadingScreen';
import { PlatformSessionExpiredModal } from './PlatformSessionExpiredModal';
import { PlatformAccessDeniedState } from './PlatformAccessDeniedState';
import { AlertBanner } from '@/components/ui/AlertBanner';

interface PlatformProtectedRouteProps {
  children: React.ReactNode;
}

export function PlatformProtectedRoute({
  children,
}: PlatformProtectedRouteProps) {
  const router = useRouter();
  const pathname = usePathname() || '/';
  const {
    user,
    authState,
    authError,
    lastLogoutReason,
    primaryRole,
    permissions,
    pendingTwoFactor,
    restrictedAccount,
    logout,
    retrySessionInitialization,
  } = usePlatformAuth();

  const search =
    typeof window !== 'undefined' ? window.location.search : undefined;

  const gate = resolvePlatformAuthGate({
    pathname,
    search,
    authState,
    user,
    primaryRole,
    permissions,
    hasPendingTwoFactor: Boolean(pendingTwoFactor),
    restrictedAccount,
    lastLogoutReason,
  });

  useEffect(() => {
    if (gate.action === 'redirect') {
      if (isPlatformMockAuthEnabled() && authState === 'UNAUTHENTICATED') {
        platformSessionAdapter.clearSimulatedSession();
      }
      router.replace(gate.to);
      return;
    }
    if (gate.action === 'restricted') {
      router.replace(gate.redirectTo);
    }
  }, [gate, authState, router]);

  if (gate.action === 'allow') {
    return <>{children}</>;
  }

  if (gate.action === 'loading') {
    return <PlatformAuthLoadingScreen message={gate.message} />;
  }

  if (gate.action === 'redirect') {
    return (
      <PlatformAuthLoadingScreen
        message={
          gate.to.startsWith('/2fa')
            ? 'Redirecting to two-factor verification...'
            : 'Redirecting to Super Admin sign-in...'
        }
      />
    );
  }

  if (gate.action === 'restricted') {
    const isPasswordChange =
      gate.restricted.reason === 'password_change_required';
    return (
      <PlatformAuthLoadingScreen
        message={
          isPasswordChange
            ? 'Redirecting to required password update...'
            : 'Redirecting to required MFA setup...'
        }
      />
    );
  }

  if (gate.action === 'auth_error') {
    return (
      <PlatformAuthCard
        title="Unable to Verify Session"
        description="We could not verify your Super Admin authentication state with the platform backend."
        badgeText="Connection Issue"
      >
        <div className="space-y-4">
          <AlertBanner variant="error" title="Authentication Check Failed">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {authError ||
                  'Unable to reach the platform authentication service.'}
              </span>
            </div>
          </AlertBanner>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => void retrySessionInitialization()}
              className="flex-1 inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Session Check
            </button>
            <button
              type="button"
              onClick={() => {
                void logout().then(() => router.replace('/login'));
              }}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg border border-border bg-card text-foreground text-xs font-medium hover:bg-muted cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              Go to Sign In
            </button>
          </div>
        </div>
      </PlatformAuthCard>
    );
  }

  if (gate.action === 'session_expired') {
    return (
      <>
        <PlatformAuthLoadingScreen message="Platform session expired. Re-authenticate to continue." />
        <PlatformSessionExpiredModal open />
      </>
    );
  }

  return (
    <PlatformAccessDeniedState
      reason={gate.decision.reason}
      requiredPermission={gate.decision.requiredPermission}
      roleName={user?.role}
      description={gate.decision.message}
      homeHref={gate.homeHref}
    />
  );
}
