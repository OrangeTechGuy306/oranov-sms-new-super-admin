'use client';

import React, { Suspense } from 'react';
import { PlatformAuthCard } from '@/components/auth/PlatformAuthCard';
import { PlatformResetPasswordForm } from '@/components/auth/PlatformResetPasswordForm';

export default function PlatformResetPasswordPage() {
  return (
    <PlatformAuthCard
      title="Set New Console Password"
      description="Choose a strong password for your platform administrator account. Completing this reset revokes all existing sessions."
      badgeText="Reset Password"
    >
      <Suspense
        fallback={
          <div
            role="status"
            className="py-6 text-center text-xs text-muted-foreground"
          >
            Loading password reset form...
          </div>
        }
      >
        <PlatformResetPasswordForm />
      </Suspense>
    </PlatformAuthCard>
  );
}
