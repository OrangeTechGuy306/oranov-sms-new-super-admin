import React, { Suspense } from "react";
import { TableSkeleton } from "@/components/ui/LoadingSkeleton";
import { OrganizationSubscriptionClient } from "./OrganizationSubscriptionClient";

interface PageProps {
  params: Promise<{ organizationId: string }>;
}

async function OrganizationSubscriptionLoader({ params }: PageProps) {
  const { organizationId } = await params;
  return <OrganizationSubscriptionClient organizationId={organizationId} />;
}

/**
 * Phase SA-07 (SA-GAP-008):
 * Removes fixture `generateStaticParams()` so live organization UUIDs
 * resolve dynamically at runtime under Next.js 16 `cacheComponents: true`.
 */
export default function OrganizationSubscriptionPage({ params }: PageProps) {
  return (
    <Suspense fallback={<TableSkeleton rows={6} cols={5} />}>
      <OrganizationSubscriptionLoader params={params} />
    </Suspense>
  );
}
