'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, LogOut, RefreshCw } from 'lucide-react';
import { PlatformAuthCard } from '@/components/auth/PlatformAuthCard';
import { PlatformAuthLoadingScreen } from '@/components/auth/PlatformAuthLoadingScreen';
import { PlatformMfaEnrollmentForm } from '@/components/auth/PlatformMfaEnrollmentForm';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { resolveOnboardingRouteAction } from '@/lib/auth/onboardingFlow';
import { getSafePlatformReturnUrl } from '@/lib/auth/urlSecurity';

function MfaEnrollContent() {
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

  const [recoveryState, setRecoveryState] = useState({
    hasRecoveryCodes: false,
    hasPendingCompletionError: false,
    isConfirmingMfa: false,
  });

  const handleRecoveryStateChange = useCallback(
    (next: {
      hasRecoveryCodes: boolean;
      hasPendingCompletionError: boolean;
      isConfirmingMfa?: boolean;
    }) => {
      const nextConfirming = Boolean(next.isConfirmingMfa);
      setRecoveryState((prev) =>
        prev.hasRecoveryCodes === next.hasRecoveryCodes &&
        prev.hasPendingCompletionError === next.hasPendingCompletionError &&
        prev.isConfirmingMfa === nextConfirming
          ? prev
          : {
              hasRecoveryCodes: next.hasRecoveryCodes,
              hasPendingCompletionError: next.hasPendingCompletionError,
              isConfirmingMfa: nextConfirming,
            }
      );
    },
    []
  );

  const routeAction = resolveOnboardingRouteAction({
    route: 'mfa-enroll',
    authState,
    restrictedAccount,
    returnUrl,
    hasRecoveryCodesToShow: recoveryState.hasRecoveryCodes,
    hasPendingCompletionError: recoveryState.hasPendingCompletionError,
    isConfirmingMfa: recoveryState.isConfirmingMfa,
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
        description="We could not confirm your MFA enrollment requirement with the platform backend."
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
      title="Set Up Multi-Factor Authentication"
      description="Connect an authenticator app to protect your privileged Super Admin account before entering the console."
      badgeText="Account Security"
    >
      <PlatformMfaEnrollmentForm
        returnUrl={returnUrl}
        onRecoveryStateChange={handleRecoveryStateChange}
      />
    </PlatformAuthCard>
  );
}

export default function PlatformMfaEnrollPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center text-xs text-muted-foreground">
          Loading multi-factor authentication setup...
        </div>
      }
    >
      <MfaEnrollContent />
    </Suspense>
  );
}
