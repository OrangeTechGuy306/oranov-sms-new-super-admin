'use client';

import React, { Suspense } from 'react';
import { PlatformAuthCard } from '@/components/auth/PlatformAuthCard';
import { PlatformForgotPasswordForm } from '@/components/auth/PlatformForgotPasswordForm';

export default function PlatformForgotPasswordPage() {
  return (
    <PlatformAuthCard
      title="Reset Console Password"
      description="Enter the email address associated with your platform administrator account to request a single-use password reset link."
      badgeText="Account Recovery"
    >
      <Suspense
        fallback={
          <div
            role="status"
            className="py-6 text-center text-xs text-muted-foreground"
          >
            Loading password recovery form...
          </div>
        }
      >
        <PlatformForgotPasswordForm />
      </Suspense>
    </PlatformAuthCard>
  );
}
