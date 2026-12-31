import React, { Suspense } from 'react';
import { getPlatformDataSourceMode } from '@/lib/api/dataSource';
import { ApprovalsLiveView } from '@/components/operations/ApprovalsLiveView';
import { ApprovalsWorkspace } from '@/components/operations/ApprovalsWorkspace';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';

export default function ApprovalsPage() {
  const isMockMode =
    process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api';

  if (isMockMode) {
    return <ApprovalsWorkspace />;
  }

  return (
    <Suspense fallback={<TableSkeleton rows={6} cols={5} />}>
      <ApprovalsLiveView />
    </Suspense>
  );
}
