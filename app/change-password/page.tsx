'use client';

import React, { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, LogOut, RefreshCw } from 'lucide-react';
import { PlatformAuthCard } from '@/components/auth/PlatformAuthCard';
import { PlatformAuthLoadingScreen } from '@/components/auth/PlatformAuthLoadingScreen';
import { PlatformChangePasswordForm } from '@/components/auth/PlatformChangePasswordForm';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { resolveOnboardingRouteAction } from '@/lib/auth/onboardingFlow';
import { getSafePlatformReturnUrl } from '@/lib/auth/urlSecurity';

function ChangePasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnUrl = getSafePlatformReturnUrl(searchParams.get('returnUrl'), '/');
  const {
    authState,
    authError,
    restrictedAccount,
    retrySessionInitialization,
    logout,
  } = usePlatformAuth();

  const routeAction = resolveOnboardingRouteAction({
    route: 'change-password',
    authState,
    restrictedAccount,
    returnUrl,
  });

  useEffect(() => {
    if (routeAction.action === 'redirect') {
      router.replace(routeAction.to);
    }
  }, [routeAction, router]);

  if (routeAction.action === 'loading') {
    return <PlatformAuthLoadingScreen message={routeAction.message} />;
  }

  if (routeAction.action === 'redirect') {
    return (
      <PlatformAuthLoadingScreen message="Redirecting to the required account step..." />
    );
  }

  if (routeAction.action === 'error') {
    return (
      <PlatformAuthCard
        title="Unable to Verify Session"
        description="We could not confirm your password-change requirement with the platform backend."
        badgeText="Connection Issue"
      >
        <div className="space-y-4">
          <AlertBanner variant="error" title="Session Verification Failed">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {authError || 'Unable to reach the platform authentication service.'}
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
                void logout().then((res) => {
                  router.replace(
                    res.backendRevoked
                      ? '/login?reason=logout'
                      : '/login?reason=logout_unconfirmed'
                  );
                });
              }}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-border bg-card text-foreground text-xs font-medium hover:bg-muted cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </PlatformAuthCard>
    );
  }

  return (
    <PlatformAuthCard
      title="Update Your Password"
      description="Replace your temporary password with a strong unique password before accessing the Super Admin Console."
      badgeText="Account Security"
    >
      <PlatformChangePasswordForm returnUrl={returnUrl} />
    </PlatformAuthCard>
  );
}

export default function PlatformChangePasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center text-xs text-muted-foreground">
          Loading required password update...
        </div>
      }
    >
      <ChangePasswordContent />
    </Suspense>
  );
}
