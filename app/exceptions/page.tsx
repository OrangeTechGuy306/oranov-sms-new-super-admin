import React, { Suspense } from 'react';
import { getPlatformDataSourceMode } from '@/lib/api/dataSource';
import { ExceptionsLiveView } from '@/components/operations/ExceptionsLiveView';
import { ExceptionsWorkspace } from '@/components/operations/ExceptionsWorkspace';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';

export default function ExceptionsPage() {
  const isMockMode =
    process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api';

  if (isMockMode) {
    return <ExceptionsWorkspace />;
  }

  return (
    <Suspense fallback={<TableSkeleton rows={6} cols={5} />}>
      <ExceptionsLiveView />
    </Suspense>
  );
}
