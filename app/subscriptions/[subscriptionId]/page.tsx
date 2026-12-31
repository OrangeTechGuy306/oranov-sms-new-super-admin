import React, { Suspense } from "react";
import { TableSkeleton } from "@/components/ui/LoadingSkeleton";
import { SubscriptionDetailClient } from "./SubscriptionDetailClient";

interface PageProps {
  params: Promise<{ subscriptionId: string }>;
}

async function SubscriptionDetailLoader({ params }: PageProps) {
  const { subscriptionId } = await params;
  return <SubscriptionDetailClient subscriptionId={subscriptionId} />;
}

/**
 * Phase SA-07 (SA-GAP-008):
 * Removes fixture `generateStaticParams()` so live tenant subscription UUIDs
 * resolve dynamically at runtime under Next.js 16 `cacheComponents: true`.
 */
export default function SubscriptionDetailPage({ params }: PageProps) {
  return (
    <Suspense fallback={<TableSkeleton rows={6} cols={5} />}>
      <SubscriptionDetailLoader params={params} />
    </Suspense>
  );
}
