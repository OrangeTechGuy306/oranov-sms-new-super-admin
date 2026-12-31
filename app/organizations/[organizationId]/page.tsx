import { Suspense } from 'react';
import { CardSkeleton } from '@/components/ui/LoadingSkeleton';
import { OrganizationDetailsClient } from './OrganizationDetailsClient';

interface PageProps {
  params: Promise<{ organizationId: string }>;
}

async function OrganizationDetailsRouteContent({ params }: PageProps) {
  const { organizationId } = await params;
  return <OrganizationDetailsClient organizationId={organizationId} />;
}

function OrganizationDetailsRouteFallback() {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label="Loading organization route"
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
 * Dynamic runtime organization detail route (SA-03 / SA-GAP-008).
 * Static fixture pre-generation was removed so live PostgreSQL UUID
 * organization identifiers resolve dynamically at runtime under Next.js 16
 * `cacheComponents: true` without prerendering fixture org IDs.
 */
export default function OrganizationDetailsPage({ params }: PageProps) {
  return (
    <Suspense fallback={<OrganizationDetailsRouteFallback />}>
      <OrganizationDetailsRouteContent params={params} />
    </Suspense>
  );
}
