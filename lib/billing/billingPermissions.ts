/**
 * Phase 87U: Exact Billing Read Permission Constants & Fail-Closed Helpers
 *
 * Verified directly against `backend/src/modules/platform/platform.routes.ts`.
 * Read endpoints NEVER accept management or approval permissions as substitutes
 * for read permissions.
 *
 * Discrepancy note (documented for Phase 87U):
 * - Backend `GET /api/platform/v1/billing/payments` and
 *   `GET /api/platform/v1/billing/payments/:id` require `billing.subscriptions.read`.
 * - The existing dashboard route policy for `/subscriptions/payments` historically
 *   restricted access to payment-monitoring operators (`billing.payments.manage`).
 *   To avoid silently broadening dashboard access without explicit authorization,
 *   the dashboard `/subscriptions/payments` route and data hooks require BOTH
 *   `billing.subscriptions.read` AND `billing.payments.manage` until reviewed.
 */

export const BILLING_READ_PERMISSIONS = {
  overview: "platform.overview.read",
  analytics: "platform.overview.read",
  plans: "billing.subscriptions.read",
  planVersions: "billing.subscriptions.read",
  addons: "billing.subscriptions.read",
  catalog: "modules.registry.read",
  discounts: "billing.subscriptions.read",
  discountsRouteExtraGate: "billing.discounts.manage",
  subscriptions: "billing.subscriptions.read",
  subscriptionDetail: "billing.subscriptions.read",
  subscriptionHistory: "billing.subscriptions.read",
  invoices: "billing.subscriptions.read",
  invoiceDetail: "billing.subscriptions.read",
  payments: "billing.subscriptions.read",
  paymentDetail: "billing.subscriptions.read",
  paymentsRouteExtraGate: "billing.payments.manage",
  webhooks: "billing.subscriptions.read",
  reconciliation: "billing.subscriptions.read",
  refunds: "billing.subscriptions.read",
  adjustments: "billing.subscriptions.read",
  creditNotes: "billing.subscriptions.read",
  dunning: "billing.subscriptions.read",
  exceptions: "operations.exceptions.read",
} as const;

export type BillingPermissionCheck = (permission: string) => boolean;

export function canReadBillingOverview(can: BillingPermissionCheck): boolean {
  return can(BILLING_READ_PERMISSIONS.overview);
}

export function canReadBillingAnalytics(can: BillingPermissionCheck): boolean {
  return can(BILLING_READ_PERMISSIONS.analytics);
}

export function canReadBillingPlans(can: BillingPermissionCheck): boolean {
  return can(BILLING_READ_PERMISSIONS.plans);
}

export function canReadBillingCatalog(can: BillingPermissionCheck): boolean {
  return can(BILLING_READ_PERMISSIONS.catalog);
}

export function canReadBillingDiscounts(can: BillingPermissionCheck): boolean {
  return (
    can(BILLING_READ_PERMISSIONS.discounts) &&
    can(BILLING_READ_PERMISSIONS.discountsRouteExtraGate)
  );
}

export function canReadBillingSubscriptions(
  can: BillingPermissionCheck
): boolean {
  return can(BILLING_READ_PERMISSIONS.subscriptions);
}

export function canReadBillingSubscriptionHistory(
  can: BillingPermissionCheck
): boolean {
  return can(BILLING_READ_PERMISSIONS.subscriptionHistory);
}

export function canReadBillingInvoices(can: BillingPermissionCheck): boolean {
  return can(BILLING_READ_PERMISSIONS.invoices);
}

export function canReadBillingPayments(can: BillingPermissionCheck): boolean {
  return (
    can(BILLING_READ_PERMISSIONS.payments) &&
    can(BILLING_READ_PERMISSIONS.paymentsRouteExtraGate)
  );
}

export function canReadBillingWebhooks(can: BillingPermissionCheck): boolean {
  return can(BILLING_READ_PERMISSIONS.webhooks);
}

export function canReadBillingReconciliation(
  can: BillingPermissionCheck
): boolean {
  return can(BILLING_READ_PERMISSIONS.reconciliation);
}

export function canReadBillingRefunds(can: BillingPermissionCheck): boolean {
  return can(BILLING_READ_PERMISSIONS.refunds);
}

export function canReadBillingAdjustments(
  can: BillingPermissionCheck
): boolean {
  return can(BILLING_READ_PERMISSIONS.adjustments);
}

export function canReadBillingCreditNotes(
  can: BillingPermissionCheck
): boolean {
  return can(BILLING_READ_PERMISSIONS.creditNotes);
}

export function canReadBillingDunning(can: BillingPermissionCheck): boolean {
  return can(BILLING_READ_PERMISSIONS.dunning);
}

export function canReadBillingExceptions(can: BillingPermissionCheck): boolean {
  return can(BILLING_READ_PERMISSIONS.exceptions);
}
