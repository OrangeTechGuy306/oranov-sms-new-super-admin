'use client';

/**
 * Production-safe PlatformStore core context & toast provider (`SA14-HYG-002`).
 *
 * SECURITY & BUNDLE HYGIENE BOUNDARY:
 * - Zero runtime imports of `platform-store.ts` or any `INITIAL_*` fixture module.
 * - In production or API mode, `PlatformProdStoreProvider` supplies ONLY live
 *   toast notification state plus fail-closed empty read-only stubs (never
 *   fixture rows or simulated mutation successes).
 * - Explicit non-production dev/demo mode loads `PlatformStoreProvider` from
 *   `PlatformStoreContext.tsx` lazily when `getPlatformDataSourceMode() !== 'api'`.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { PlatformStoreContextType } from './PlatformStoreContext';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message?: string;
}

export const PlatformStoreContext = createContext<PlatformStoreContextType | undefined>(
  undefined
);

export function usePlatformStore(): PlatformStoreContextType {
  const context = useContext(PlatformStoreContext);
  if (!context) {
    throw new Error('usePlatformStore must be used within a PlatformStoreProvider');
  }
  return context;
}

let prodToastCounter = 0;

const FAIL_CLOSED_MUTATION = () => ({
  success: false,
  error: 'Mock store is disabled in production/API mode.',
});

function buildProdStoreValue(base: Record<string, unknown>): PlatformStoreContextType {
  return new Proxy(base, {
    get(target, prop) {
      if (typeof prop !== 'string' || prop === 'then' || prop === 'toJSON') {
        return Reflect.get(target, prop);
      }
      if (prop in target) {
        return target[prop];
      }
      if (EMPTY_ARRAY_KEYS.has(prop)) {
        return [];
      }
      if (prop.startsWith('get')) {
        return () =>
          prop.endsWith('ById') ||
          prop.endsWith('ByOrgId') ||
          prop.endsWith('ByCode') ||
          prop.endsWith('ByKey')
            ? undefined
            : [];
      }
      return FAIL_CLOSED_MUTATION;
    },
  }) as unknown as PlatformStoreContextType;
}

const EMPTY_PROD_METRICS = {
  totalOrganizations: 0,
  activeOrganizations: 0,
  trialOrganizations: 0,
  pendingOnboardingOrganizations: 0,
  suspendedOrganizations: 0,
  totalCampuses: 0,
  activeCampuses: 0,
  totalStudentsEstimate: 0,
  mrr: 0,
  arr: 0,
  paidInvoicesCount: 0,
  unpaidInvoicesCount: 0,
  overdueInvoicesCount: 0,
  activePlatformUsersCount: 0,
  recentAuditCount: 0,
  openPrivacyRequestsCount: 0,
  overduePrivacyRequestsCount: 0,
  systemServicesOperational: 0,
  systemServicesTotal: 0,
  openTicketsCount: 0,
  urgentTicketsCount: 0,
  pendingApprovalsCount: 0,
  openExceptionsCount: 0,
  failedDeliveriesCount: 0,
};

const EMPTY_ARRAY_KEYS = new Set([
  'organizations',
  'plans',
  'subscriptions',
  'invoices',
  'payments',
  'platformUsers',
  'auditEvents',
  'securityEvents',
  'complianceControls',
  'governanceEvidence',
  'retentionPolicies',
  'operationalComponents',
  'platformIncidents',
  'maintenanceWindows',
  'deploymentRecords',
  'backgroundJobs',
  'externalIntegrations',
  'capacityObservations',
  'backupRecords',
  'alertRules',
  'systemServices',
  'incidents',
  'features',
  'modules',
  'organizationModuleOverrides',
  'campuses',
  'discounts',
  'subscriptionEvents',
  'platformRoles',
  'platformPermissions',
  'featureFlags',
  'tenantOverrides',
  'environments',
  'changeProposals',
  'configVersions',
  'communicationTemplates',
  'notificationPolicies',
  'communicationProviders',
  'notificationRecords',
  'campaignDrafts',
  'tenantCommunicationConfigs',
  'supportTickets',
  'supportTeams',
  'slaPolicies',
  'kbArticles',
  'csatRecords',
  'csTasks',
  'integrations',
  'apiClients',
  'webhookEndpoints',
  'webhookDeliveries',
  'dataCategories',
  'governanceRetentionPolicies',
  'privacyRequests',
  'lifecycleRules',
  'governanceExceptions',
  'governanceAuditLogs',
  'platformApprovals',
  'platformNotices',
  'operationalExceptions',
]);

export function PlatformProdStoreProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    if (toasts.length === 0) return;
    const oldest = toasts[0];
    const timer = setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== oldest.id));
    }, 4500);
    return () => clearTimeout(timer);
  }, [toasts]);

  const addToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    prodToastCounter += 1;
    const id = `toast_${prodToastCounter}`;
    setToasts((prev) => [...prev, { ...toast, id }]);
  }, []);

  const value = useMemo(
    () =>
      buildProdStoreValue({
        metrics: EMPTY_PROD_METRICS,
        toasts,
        addToast,
        removeToast,
        resetToDefaults: () => {},
      }),
    [toasts, addToast, removeToast]
  );

  return (
    <PlatformStoreContext.Provider value={value}>
      {children}
      <div
        role="region"
        aria-label="Platform notifications"
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md pointer-events-none"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.type === 'error' ? 'alert' : 'status'}
            aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
            className={`pointer-events-auto p-4 rounded-lg shadow-lg border text-sm flex items-start justify-between gap-3 transition-all ${
              toast.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-100'
                : toast.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-900 dark:bg-red-950 dark:border-red-800 dark:text-red-100'
                : toast.type === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-100'
                : 'bg-blue-50 border-blue-200 text-blue-900 dark:bg-blue-950 dark:border-blue-800 dark:text-blue-100'
            }`}
          >
            <div>
              <p className="font-semibold text-xs tracking-wider uppercase opacity-90">
                {toast.title}
              </p>
              {toast.message && (
                <p className="mt-0.5 text-xs opacity-90">{toast.message}</p>
              )}
            </div>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => removeToast(toast.id)}
              className="text-xs opacity-60 hover:opacity-100 font-bold px-1 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </PlatformStoreContext.Provider>
  );
}
