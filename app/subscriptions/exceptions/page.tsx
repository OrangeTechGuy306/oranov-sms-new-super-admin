import React, { Suspense } from "react";
import { BillingExceptionsLiveView } from "@/components/billing/BillingExceptionsLiveView";
import { TableSkeleton } from "@/components/ui/LoadingSkeleton";

export default function BillingExceptionsPage() {
  return (
    <Suspense fallback={<TableSkeleton rows={6} cols={6} />}>
      <BillingExceptionsLiveView />
    </Suspense>
  );
}
