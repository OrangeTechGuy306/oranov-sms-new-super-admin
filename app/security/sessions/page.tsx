'use client';

import React from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { PlatformActiveSessionsPanel } from '@/components/security/PlatformActiveSessionsPanel';

export default function PlatformActiveSessionsPage() {
  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <PageHeader
        title="Active Sessions & Security"
        description="Inspect active and historical platform operator sessions for your account, identify this device, and revoke unrecognized or stale sessions."
      />
      <PlatformActiveSessionsPanel />
    </div>
  );
}
