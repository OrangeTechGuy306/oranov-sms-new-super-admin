'use client';

import React, { Suspense } from 'react';
import { PlatformAcceptInvitationForm } from '@/components/auth/PlatformAcceptInvitationForm';
import { PlatformAuthCard } from '@/components/auth/PlatformAuthCard';

export default function PlatformAcceptInvitationPage() {
  return (
    <PlatformAuthCard
      title="Accept Platform Invitation"
      description="Verify your assigned IAM role and set your initial password to activate your Super Admin account."
      badgeText="Operator Onboarding"
    >
      <Suspense
        fallback={
          <div className="py-6 text-center text-xs text-muted-foreground">
            Loading platform invitation...
          </div>
        }
      >
        <PlatformAcceptInvitationForm />
      </Suspense>
    </PlatformAuthCard>
  );
}
