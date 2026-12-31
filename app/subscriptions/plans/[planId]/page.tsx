import { Suspense } from 'react';
import { CardSkeleton } from '@/components/ui/LoadingSkeleton';
import { PlanDetailClient } from './PlanDetailClient';

interface PageProps {
  params: Promise<{ planId: string }>;
}

async function PlanDetailRouteContent({ params }: PageProps) {
  const { planId } = await params;
  return <PlanDetailClient planId={planId} />;
}

function PlanDetailRouteFallback() {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label="Loading plan route"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
      </div>
    </div>
  );
}

/**
 * Dynamic runtime plan detail route (SA-06 / SA-GAP-008).
 * Removes fixture `generateStaticParams()` so newly created live PostgreSQL
 * plan IDs resolve dynamically under Next.js 16 `cacheComponents: true`.
 */
export default function PlanDetailPage({ params }: PageProps) {
  return (
    <Suspense fallback={<PlanDetailRouteFallback />}>
      <PlanDetailRouteContent params={params} />
    </Suspense>
  );
}
