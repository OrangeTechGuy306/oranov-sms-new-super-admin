'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowUpRight,
  Ban,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Webhook,
} from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { PageHeader } from '@/components/layout/PageHeader';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { Modal } from '@/components/ui/Modal';
import { Tabs, type TabItem } from '@/components/ui/Tabs';
import { AuditErrorBanner } from '@/components/audit/AuditErrorBanner';
import { platformIntegrationsApi } from '@/lib/api/platformIntegrationsApi';
import { platformService } from '@/lib/api/platformService';
import { buildAuditLogsHref, sanitizeAuditText } from '@/lib/audit/auditManagement';
import {
  sanitizePlatformModuleError,
  type SanitizedModuleError,
} from '@/lib/communications/communicationsManagement';
import {
  INTEGRATIONS_PERMISSIONS,
  KNOWN_API_CLIENT_SCOPE_PRESETS,
  KNOWN_WEBHOOK_EVENT_PRESETS,
  SAFE_UPSERT_CONNECTION_STATUSES,
  SAFE_UPSERT_OAUTH_STATUSES,
  createApiClientInputSchema,
  createWebhookInputSchema,
  maskOneTimeSecret,
  updateWebhookInputSchema,
  upsertTenantIntegrationInputSchema,
  type ApiClientDto,
  type IntegrationCatalogItemDto,
  type IntegrationLogDto,
  type PlatformWebhookDto,
  type TenantIntegrationDto,
  type WebhookDeliveryDto,
} from '@/lib/integrations/integrationsManagement';
import { formatDate } from '@/lib/utils/formatters';

type IntegrationsTabId =
  | 'catalog'
  | 'tenants'
  | 'api-clients'
  | 'webhooks'
  | 'logs'
  | 'boundaries';

function healthVariant(
  status: string
): 'success' | 'warning' | 'error' | 'neutral' {
  switch (status) {
    case 'HEALTHY':
      return 'success';
    case 'DEGRADED':
      return 'warning';
    case 'UNHEALTHY':
      return 'error';
    case 'DISABLED':
    case 'UNKNOWN':
    default:
      return 'neutral';
  }
}

export function IntegrationsLiveView() {
  const { isAuthenticated, can } = usePlatformAuth();

  const canRead = isAuthenticated && can(INTEGRATIONS_PERMISSIONS.read);
  const canManage = isAuthenticated && can(INTEGRATIONS_PERMISSIONS.manage);
  const canReadAudit = isAuthenticated && can(INTEGRATIONS_PERMISSIONS.auditRead);
  const canReadOrgs =
    isAuthenticated && can(INTEGRATIONS_PERMISSIONS.organizationsRead);
  const canReadBilling =
    isAuthenticated && can(INTEGRATIONS_PERMISSIONS.billingRead);

  const [activeTab, setActiveTab] = useState<IntegrationsTabId>('catalog');
  const [actionError, setActionError] = useState<SanitizedModuleError | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Optional org directory for selectors (never fabricated)
  const [orgOptions, setOrgOptions] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    if (!canRead || !canReadOrgs) return;
    let active = true;
    platformService
      .listOrganizationsPaginated(
        { page: 1, limit: 100 },
        { suppressForbiddenHandler: true }
      )
      .then((res) => {
        if (!active) return;
        setOrgOptions(
          res.data.map((o) => ({ id: o.id, name: sanitizeAuditText(o.name, 120) }))
        );
      })
      .catch(() => {
        // Optional lookup.
      });
    return () => {
      active = false;
    };
  }, [canRead, canReadOrgs]);

  // ─── Tab 1: Integration Catalog ────────────────────────────────────────────
  const [catalog, setCatalog] = useState<IntegrationCatalogItemDto[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<SanitizedModuleError | null>(null);
  const catalogAbortRef = useRef<AbortController | null>(null);

  const fetchCatalog = useCallback(async () => {
    if (!canRead) return;
    catalogAbortRef.current?.abort();
    const controller = new AbortController();
    catalogAbortRef.current = controller;
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const res = await platformIntegrationsApi.listCatalog({
        signal: controller.signal,
        suppressForbiddenHandler: true,
      });
      if (controller.signal.aborted) return;
      setCatalog(res.data.items);
    } catch (err) {
      if (controller.signal.aborted) return;
      setCatalogError(
        sanitizePlatformModuleError(
          err,
          'Catalog Load Error',
          'Unable to load integration catalog.'
        )
      );
      setCatalog([]);
    } finally {
      if (!controller.signal.aborted) setCatalogLoading(false);
    }
  }, [canRead]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void fetchCatalog();
    });
    return () => {
      active = false;
      catalogAbortRef.current?.abort();
    };
  }, [fetchCatalog]);

  // ─── Tab 2: Tenant Integrations ────────────────────────────────────────────
  const [tenantIntegrations, setTenantIntegrations] = useState<TenantIntegrationDto[]>([]);
  const [tiLoading, setTiLoading] = useState(false);
  const [tiError, setTiError] = useState<SanitizedModuleError | null>(null);
  const [tiTenantFilter, setTiTenantFilter] = useState('');
  const [tiCatalogFilter, setTiCatalogFilter] = useState('');
  const [tiLoadedHealthFilter, setTiLoadedHealthFilter] = useState('ALL');
  const tiSeqRef = useRef(0);
  const tiAbortRef = useRef<AbortController | null>(null);

  const fetchTenantIntegrations = useCallback(async () => {
    if (!canRead) return;
    tiAbortRef.current?.abort();
    const controller = new AbortController();
    tiAbortRef.current = controller;
    const seq = ++tiSeqRef.current;

    setTiLoading(true);
    setTiError(null);
    try {
      const res = await platformIntegrationsApi.listTenantIntegrations(
        {
          ...(tiTenantFilter.trim() ? { tenantId: tiTenantFilter.trim() } : {}),
          ...(tiCatalogFilter ? { catalogKey: tiCatalogFilter } : {}),
        },
        { signal: controller.signal, suppressForbiddenHandler: true }
      );
      if (seq !== tiSeqRef.current || controller.signal.aborted) return;
      setTenantIntegrations(res.data.items);
    } catch (err) {
      if (seq !== tiSeqRef.current || controller.signal.aborted) return;
      setTiError(
        sanitizePlatformModuleError(
          err,
          'Tenant Integrations Error',
          'Unable to load tenant integration records.'
        )
      );
      setTenantIntegrations([]);
    } finally {
      if (seq === tiSeqRef.current) setTiLoading(false);
    }
  }, [canRead, tiTenantFilter, tiCatalogFilter]);

  useEffect(() => {
    let active = true;
    if (activeTab === 'tenants') {
      queueMicrotask(() => {
        if (active) void fetchTenantIntegrations();
      });
    }
    return () => {
      active = false;
      tiAbortRef.current?.abort();
    };
  }, [activeTab, fetchTenantIntegrations]);

  const filteredTenantIntegrations = useMemo(
    () =>
      tenantIntegrations.filter((item) =>
        tiLoadedHealthFilter === 'ALL'
          ? true
          : item.healthStatus === tiLoadedHealthFilter
      ),
    [tenantIntegrations, tiLoadedHealthFilter]
  );

  // Register non-payment integration record modal
  const [isUpsertOpen, setIsUpsertOpen] = useState(false);
  const [upTenantId, setUpTenantId] = useState('');
  const [upCatalogKey, setUpCatalogKey] = useState('');
  const [upDisplayName, setUpDisplayName] = useState('');
  const [upConnectionStatus, setUpConnectionStatus] =
    useState<(typeof SAFE_UPSERT_CONNECTION_STATUSES)[number]>('DISABLED');
  const [upOauthStatus, setUpOauthStatus] =
    useState<(typeof SAFE_UPSERT_OAUTH_STATUSES)[number]>('NONE');
  const [upCredentialRef, setUpCredentialRef] = useState('');
  const [upValidationError, setUpValidationError] = useState<string | null>(null);
  const [upSubmitting, setUpSubmitting] = useState(false);
  const upLockRef = useRef(false);

  const nonPaymentCatalog = useMemo(
    () => catalog.filter((c) => !c.isPaymentGatewayDisabledByPolicy),
    [catalog]
  );

  const handleUpsertSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || upLockRef.current) return;

    const parsed = upsertTenantIntegrationInputSchema.safeParse({
      tenantId: upTenantId.trim(),
      catalogKey: upCatalogKey.trim(),
      displayName: upDisplayName.trim(),
      isEnabled: false,
      connectionStatus: upConnectionStatus,
      oauthStatus: upOauthStatus,
      ...(upCredentialRef.trim() ? { credentialRef: upCredentialRef.trim() } : {}),
      scopes: [],
      metadata: {},
    });
    if (!parsed.success) {
      setUpValidationError(parsed.error.issues[0]?.message ?? 'Invalid record.');
      return;
    }

    upLockRef.current = true;
    setUpSubmitting(true);
    setUpValidationError(null);
    setActionError(null);
    setActionSuccess(null);
    try {
      await platformIntegrationsApi.upsertTenantIntegration(parsed.data, {
        suppressForbiddenHandler: true,
      });
      setIsUpsertOpen(false);
      setUpTenantId('');
      setUpCatalogKey('');
      setUpDisplayName('');
      setUpCredentialRef('');
      setActionSuccess(
        'Non-payment integration metadata record stored (unverified externally; no OAuth or payment gateway activated).'
      );
      await fetchTenantIntegrations();
    } catch (err) {
      setActionError(
        sanitizePlatformModuleError(
          err,
          'Integration Save Failed',
          'Unable to store integration record.'
        )
      );
    } finally {
      upLockRef.current = false;
      setUpSubmitting(false);
    }
  };

  const healthCheckLockRef = useRef(false);
  const handleLocalStatusCheck = async (row: TenantIntegrationDto) => {
    if (!canManage || healthCheckLockRef.current || row.isPaymentGatewayDisabledByPolicy) return;
    healthCheckLockRef.current = true;
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await platformIntegrationsApi.runLocalStoredStatusCheck(row.id, {
        suppressForbiddenHandler: true,
      });
      setActionSuccess(
        `Evaluated stored DB status for "${res.data.displayName}" → ${res.data.healthStatus} (local columns only — no external network probe performed, TD-SA11-004).`
      );
      await fetchTenantIntegrations();
    } catch (err) {
      setActionError(
        sanitizePlatformModuleError(
          err,
          'Local Status Check Failed',
          'Unable to evaluate stored integration status.'
        )
      );
    } finally {
      healthCheckLockRef.current = false;
    }
  };

  // ─── Tab 3: API Clients (One-Time Secret In-Memory Only) ───────────────────
  const [apiClients, setApiClients] = useState<ApiClientDto[]>([]);
  const [clientsLoading, setClientsLoading] = useState(false);
  const [clientsError, setClientsError] = useState<SanitizedModuleError | null>(null);
  const clientsAbortRef = useRef<AbortController | null>(null);

  const fetchApiClients = useCallback(async () => {
    if (!canRead) return;
    clientsAbortRef.current?.abort();
    const controller = new AbortController();
    clientsAbortRef.current = controller;
    setClientsLoading(true);
    setClientsError(null);
    try {
      const res = await platformIntegrationsApi.listApiClients(undefined, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      });
      if (controller.signal.aborted) return;
      setApiClients(res.data.items);
    } catch (err) {
      if (controller.signal.aborted) return;
      setClientsError(
        sanitizePlatformModuleError(
          err,
          'API Clients Error',
          'Unable to load API clients.'
        )
      );
      setApiClients([]);
    } finally {
      if (!controller.signal.aborted) setClientsLoading(false);
    }
  }, [canRead]);

  useEffect(() => {
    let active = true;
    if (activeTab === 'api-clients') {
      queueMicrotask(() => {
        if (active) void fetchApiClients();
      });
    }
    return () => {
      active = false;
      clientsAbortRef.current?.abort();
    };
  }, [activeTab, fetchApiClients]);

  const [isCreateClientOpen, setIsCreateClientOpen] = useState(false);
  const [clientName, setClientName] = useState('');
  const [clientScopesText, setClientScopesText] = useState('organizations:read');
  const [clientValidationError, setClientValidationError] = useState<string | null>(null);
  const [creatingClient, setCreatingClient] = useState(false);
  const createClientLockRef = useRef(false);

  // Strictly in-memory one-time secret state (wiped immediately on close/unmount)
  const [oneTimeSecret, setOneTimeSecret] = useState<{
    title: string;
    label: string;
    secret: string;
    warning: string;
  } | null>(null);
  const [revealOneTimeSecret, setRevealOneTimeSecret] = useState(false);

  useEffect(() => {
    return () => {
      setOneTimeSecret(null);
      setRevealOneTimeSecret(false);
    };
  }, []);

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || createClientLockRef.current) return;
    const scopes = clientScopesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsed = createApiClientInputSchema.safeParse({
      name: clientName.trim(),
      scopes,
    });
    if (!parsed.success) {
      setClientValidationError(parsed.error.issues[0]?.message ?? 'Invalid API client input.');
      return;
    }
    createClientLockRef.current = true;
    setCreatingClient(true);
    setClientValidationError(null);
    setActionError(null);
    try {
      const res = await platformIntegrationsApi.createApiClient(parsed.data, {
        suppressForbiddenHandler: true,
      });
      setIsCreateClientOpen(false);
      setClientName('');
      setRevealOneTimeSecret(false);
      setOneTimeSecret({
        title: `One-Time API Client Key — ${res.data.client.name}`,
        label: 'API Client Secret Key (shown strictly once, never stored in browser storage)',
        secret: res.data.plaintextSecretKey,
        warning:
          'Copy this key now if required. Once dismissed, it cannot be retrieved again. Note: no backend runtime auth middleware currently validates platform_api_clients keys (TD-SA11-006).',
      });
      await fetchApiClients();
    } catch (err) {
      setActionError(
        sanitizePlatformModuleError(
          err,
          'API Client Creation Failed',
          'Unable to create API client.'
        )
      );
    } finally {
      createClientLockRef.current = false;
      setCreatingClient(false);
    }
  };

  const [revokeTarget, setRevokeTarget] = useState<ApiClientDto | null>(null);
  const [revoking, setRevoking] = useState(false);
  const revokeLockRef = useRef(false);

  const handleConfirmRevoke = async () => {
    if (!revokeTarget || !canManage || revokeLockRef.current) return;
    revokeLockRef.current = true;
    setRevoking(true);
    setActionError(null);
    try {
      await platformIntegrationsApi.revokeApiClient(revokeTarget.id, {
        suppressForbiddenHandler: true,
      });
      setActionSuccess(`API client "${revokeTarget.name}" revoked.`);
      setRevokeTarget(null);
      await fetchApiClients();
    } catch (err) {
      setActionError(
        sanitizePlatformModuleError(
          err,
          'API Client Revoke Failed',
          'Unable to revoke API client.'
        )
      );
    } finally {
      revokeLockRef.current = false;
      setRevoking(false);
    }
  };

  // ─── Tab 4: Outbound Webhooks ──────────────────────────────────────────────
  const [webhooks, setWebhooks] = useState<PlatformWebhookDto[]>([]);
  const [webhooksLoading, setWebhooksLoading] = useState(false);
  const [webhooksError, setWebhooksError] = useState<SanitizedModuleError | null>(null);
  const webhooksAbortRef = useRef<AbortController | null>(null);

  const fetchWebhooks = useCallback(async () => {
    if (!canRead) return;
    webhooksAbortRef.current?.abort();
    const controller = new AbortController();
    webhooksAbortRef.current = controller;
    setWebhooksLoading(true);
    setWebhooksError(null);
    try {
      const res = await platformIntegrationsApi.listWebhooks(undefined, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      });
      if (controller.signal.aborted) return;
      setWebhooks(res.data.items);
    } catch (err) {
      if (controller.signal.aborted) return;
      setWebhooksError(
        sanitizePlatformModuleError(
          err,
          'Webhooks Error',
          'Unable to load outbound webhooks.'
        )
      );
      setWebhooks([]);
    } finally {
      if (!controller.signal.aborted) setWebhooksLoading(false);
    }
  }, [canRead]);

  useEffect(() => {
    let active = true;
    if (activeTab === 'webhooks') {
      queueMicrotask(() => {
        if (active) void fetchWebhooks();
      });
    }
    return () => {
      active = false;
      webhooksAbortRef.current?.abort();
    };
  }, [activeTab, fetchWebhooks]);

  const [isCreateWebhookOpen, setIsCreateWebhookOpen] = useState(false);
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [whEventsText, setWhEventsText] = useState('organization.created');
  const [whValidationError, setWhValidationError] = useState<string | null>(null);
  const [creatingWh, setCreatingWh] = useState(false);
  const whCreateLockRef = useRef(false);

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || whCreateLockRef.current) return;
    const events = whEventsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsed = createWebhookInputSchema.safeParse({
      name: whName.trim(),
      targetUrl: whUrl.trim(),
      events,
    });
    if (!parsed.success) {
      setWhValidationError(parsed.error.issues[0]?.message ?? 'Invalid webhook input.');
      return;
    }
    whCreateLockRef.current = true;
    setCreatingWh(true);
    setWhValidationError(null);
    setActionError(null);
    try {
      const res = await platformIntegrationsApi.createWebhook(parsed.data, {
        suppressForbiddenHandler: true,
      });
      setIsCreateWebhookOpen(false);
      setWhName('');
      setWhUrl('');
      setRevealOneTimeSecret(false);
      setOneTimeSecret({
        title: `One-Time Webhook Signing Secret — ${res.data.webhook.name}`,
        label: 'Signing Secret (shown strictly once, never stored in browser storage)',
        secret: res.data.initialSigningSecret,
        warning:
          'Copy this secret now if required. No rotation endpoint exists. Note (TD-SA11-007): test ping double-hashes HMAC-SHA256 with SHA-256 and omits a timestamp header.',
      });
      await fetchWebhooks();
    } catch (err) {
      setActionError(
        sanitizePlatformModuleError(
          err,
          'Webhook Registration Failed',
          'Unable to register webhook endpoint.'
        )
      );
    } finally {
      whCreateLockRef.current = false;
      setCreatingWh(false);
    }
  };

  const toggleWebhookLockRef = useRef(false);
  const handleToggleWebhook = async (wh: PlatformWebhookDto) => {
    if (!canManage || toggleWebhookLockRef.current) return;
    const patch = updateWebhookInputSchema.safeParse({ isActive: !wh.isActive });
    if (!patch.success) return;
    toggleWebhookLockRef.current = true;
    setActionError(null);
    try {
      await platformIntegrationsApi.updateWebhook(wh.id, patch.data, {
        suppressForbiddenHandler: true,
      });
      setActionSuccess(
        `Webhook "${wh.name}" marked ${!wh.isActive ? 'active' : 'disabled'}.`
      );
      await fetchWebhooks();
    } catch (err) {
      setActionError(
        sanitizePlatformModuleError(
          err,
          'Webhook Update Failed',
          'Unable to update webhook status.'
        )
      );
    } finally {
      toggleWebhookLockRef.current = false;
    }
  };

  const [testTarget, setTestTarget] = useState<PlatformWebhookDto | null>(null);
  const [testConfirm, setTestConfirm] = useState(false);
  const [testingWh, setTestingWh] = useState(false);
  const testWhLockRef = useRef(false);

  const handleConfirmTestWebhook = async () => {
    if (!testTarget || !canManage || !testConfirm || testWhLockRef.current) return;
    testWhLockRef.current = true;
    setTestingWh(true);
    setActionError(null);
    try {
      const res = await platformIntegrationsApi.testDispatchWebhook(testTarget.id, {
        suppressForbiddenHandler: true,
      });
      setActionSuccess(
        `Webhook test ping finished with status ${res.data.status}${res.data.responseStatus ? ` (HTTP ${res.data.responseStatus})` : ''}.`
      );
      setTestTarget(null);
      setTestConfirm(false);
      await fetchWebhooks();
    } catch (err) {
      setActionError(
        sanitizePlatformModuleError(
          err,
          'Webhook Test Ping Failed',
          'Unable to dispatch webhook test ping.'
        )
      );
    } finally {
      testWhLockRef.current = false;
      setTestingWh(false);
    }
  };

  const [whDeliveriesTarget, setWhDeliveriesTarget] = useState<PlatformWebhookDto | null>(null);
  const [whDeliveries, setWhDeliveries] = useState<WebhookDeliveryDto[]>([]);
  const [whDelivLoading, setWhDelivLoading] = useState(false);
  const [whDelivError, setWhDelivError] = useState<SanitizedModuleError | null>(null);

  const openWebhookDeliveries = async (wh: PlatformWebhookDto) => {
    setWhDeliveriesTarget(wh);
    setWhDeliveries([]);
    setWhDelivError(null);
    setWhDelivLoading(true);
    try {
      const res = await platformIntegrationsApi.listWebhookDeliveries(wh.id, {
        suppressForbiddenHandler: true,
      });
      setWhDeliveries(res.data.items);
    } catch (err) {
      setWhDelivError(
        sanitizePlatformModuleError(
          err,
          'Delivery History Error',
          'Unable to load webhook deliveries.'
        )
      );
    } finally {
      setWhDelivLoading(false);
    }
  };

  // ─── Tab 5: Integration Logs ───────────────────────────────────────────────
  const [logs, setLogs] = useState<IntegrationLogDto[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<SanitizedModuleError | null>(null);
  const logsAbortRef = useRef<AbortController | null>(null);

  const fetchLogs = useCallback(async () => {
    if (!canRead) return;
    logsAbortRef.current?.abort();
    const controller = new AbortController();
    logsAbortRef.current = controller;
    setLogsLoading(true);
    setLogsError(null);
    try {
      const res = await platformIntegrationsApi.listLogs(
        { limit: 50 },
        { signal: controller.signal, suppressForbiddenHandler: true }
      );
      if (controller.signal.aborted) return;
      setLogs(res.data.items);
    } catch (err) {
      if (controller.signal.aborted) return;
      setLogsError(
        sanitizePlatformModuleError(
          err,
          'Integration Logs Error',
          'Unable to load integration logs.'
        )
      );
      setLogs([]);
    } finally {
      if (!controller.signal.aborted) setLogsLoading(false);
    }
  }, [canRead]);

  useEffect(() => {
    let active = true;
    if (activeTab === 'logs') {
      queueMicrotask(() => {
        if (active) void fetchLogs();
      });
    }
    return () => {
      active = false;
      logsAbortRef.current?.abort();
    };
  }, [activeTab, fetchLogs]);

  const tabs: TabItem[] = [
    {
      id: 'catalog',
      label: 'Integration Catalog',
      icon: <Layers className="w-3.5 h-3.5" aria-hidden="true" />,
      count: catalog.length > 0 ? catalog.length : undefined,
    },
    {
      id: 'tenants',
      label: 'Tenant Integrations',
      icon: <Activity className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    {
      id: 'api-clients',
      label: 'API Clients',
      icon: <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    {
      id: 'webhooks',
      label: 'Outbound Webhooks',
      icon: <Webhook className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    {
      id: 'logs',
      label: 'Integration Logs',
      icon: <FileText className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    {
      id: 'boundaries',
      label: 'Gateways & Unavailable',
      icon: <Ban className="w-3.5 h-3.5" aria-hidden="true" />,
    },
  ];

  if (!canRead) {
    return (
      <div className="space-y-6 max-w-7xl mx-auto pb-12">
        <PageHeader
          title="Platform Integrations Hub"
          description="Live integration catalog, API client registry, and SSRF-guarded outbound webhooks."
        />
        <AlertBanner variant="error" title="Permission Denied">
          You lack the required canonical permission{' '}
          <code className="font-mono font-semibold">{INTEGRATIONS_PERMISSIONS.read}</code> to
          view the integrations hub.
        </AlertBanner>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <PageHeader
        title="Platform Integrations Hub"
        description="Backend-backed integration catalog, tenant provider metadata, API client registry, and outbound webhook management. Payment gateways remain disabled; fake OAuth reconnects are withheld."
        badge={
          <Badge variant="success" size="sm">
            Live Backend Connected
          </Badge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canReadBilling && (
              <Link
                href="/subscriptions/webhooks"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-border text-foreground hover:bg-muted transition-colors"
              >
                Inbound Billing Webhooks
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            )}
            {canReadAudit && (
              <Link
                href={buildAuditLogsHref({ resourceType: 'platform_tenant_integration' })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-border text-foreground hover:bg-muted transition-colors"
              >
                Integration Audit Logs
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>
        }
      />

      <AlertBanner
        variant="warning"
        title="Payment Gateways Disabled • Zero Browser Secret Storage"
      >
        <p className="text-xs leading-relaxed">
          <strong>Paystack, Flutterwave, and Stripe remain strictly disabled</strong> until
          configured and approved. One-time API client keys and webhook signing secrets are held
          exclusively in memory until dismissed and are never written to{' '}
          <code className="font-mono">localStorage</code> or{' '}
          <code className="font-mono">sessionStorage</code>. Fake OAuth reconnect actions are
          disabled (<code className="font-mono">TD-SA11-005</code>).
        </p>
      </AlertBanner>

      {actionError && (
        <AuditErrorBanner
          error={actionError}
          requiredPermission={INTEGRATIONS_PERMISSIONS.manage}
        />
      )}
      {actionSuccess && (
        <AlertBanner variant="notice" title="Operation Completed">
          {actionSuccess}
        </AlertBanner>
      )}

      <Tabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as IntegrationsTabId)}
      />

      {/* Tab 1: Catalog */}
      {activeTab === 'catalog' && (
        <div className="space-y-4">
          {catalogError && (
            <AuditErrorBanner
              error={catalogError}
              onRetry={() => void fetchCatalog()}
              requiredPermission={INTEGRATIONS_PERMISSIONS.read}
            />
          )}
          {catalogLoading ? (
            <TableSkeleton rows={4} cols={3} />
          ) : !catalogError && catalog.length === 0 ? (
            <EmptyState
              icon={<Layers className="w-8 h-8 text-muted-foreground" aria-hidden="true" />}
              title="No Catalog Providers Returned"
              description="Backend returned zero platform_integration_catalog rows."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              {catalog.map((item) => (
                <div
                  key={item.id}
                  className="bg-card border border-border rounded-xl p-4 space-y-2.5 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">{item.name}</h3>
                      <Badge variant="neutral" size="sm">{item.category}</Badge>
                    </div>
                    <p className="text-muted-foreground leading-relaxed">
                      {item.description ?? 'No provider description.'}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-muted text-muted-foreground">
                        key: {item.key}
                      </span>
                      {item.isPaymentGatewayDisabledByPolicy ? (
                        <Badge variant="warning" size="sm">
                          Disabled by Policy
                        </Badge>
                      ) : item.supportsOAuth ? (
                        <Badge variant="warning" size="sm">
                          No Platform OAuth Flow
                        </Badge>
                      ) : (
                        <Badge variant="neutral" size="sm">
                          Catalog Only
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="border-t border-border pt-2 text-[11px] font-mono text-muted-foreground">
                    Scopes: {item.requiredScopes.length > 0 ? item.requiredScopes.join(', ') : '—'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Tenant Integrations */}
      {activeTab === 'tenants' && (
        <div className="space-y-4 text-xs">
          <div className="bg-card border border-border rounded-xl p-4 flex flex-wrap items-end gap-3">
            <div className="min-w-[220px] flex-1">
              <label className="block font-semibold mb-1">Tenant ID (Server Filter)</label>
              <input
                type="text"
                value={tiTenantFilter}
                onChange={(e) => setTiTenantFilter(e.target.value)}
                placeholder="Optional UUID"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Provider Key (Server Filter)</label>
              <select
                value={tiCatalogFilter}
                onChange={(e) => setTiCatalogFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background"
              >
                <option value="">All Providers</option>
                {catalog.map((c) => (
                  <option key={c.key} value={c.key}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Health (Loaded Records Only)</label>
              <select
                value={tiLoadedHealthFilter}
                onChange={(e) => setTiLoadedHealthFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background"
              >
                <option value="ALL">All</option>
                <option value="HEALTHY">HEALTHY</option>
                <option value="DEGRADED">DEGRADED</option>
                <option value="UNHEALTHY">UNHEALTHY</option>
                <option value="UNKNOWN">UNKNOWN</option>
                <option value="DISABLED">DISABLED</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => void fetchTenantIntegrations()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border hover:bg-muted font-semibold cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Apply
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => {
                  setUpValidationError(null);
                  setIsUpsertOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Register Non-Payment Record
              </button>
            )}
          </div>

          <AlertBanner variant="info" title="Stored Metadata Only (TD-SA11-004 / TD-SA11-005)">
            Backend <code className="font-mono">health-check</code> evaluates stored DB columns
            locally (hardcoded <code className="font-mono">latencyMs: 5</code>) without probing
            external providers. Fake <code className="font-mono">reconnect</code> is intentionally
            disabled because it mutates <code className="font-mono">oauthStatus</code> to{' '}
            <code className="font-mono">AUTHORIZED</code> without executing OAuth.
          </AlertBanner>

          {tiError && (
            <AuditErrorBanner error={tiError} onRetry={() => void fetchTenantIntegrations()} />
          )}

          {tiLoading ? (
            <TableSkeleton rows={3} cols={4} />
          ) : !tiError && filteredTenantIntegrations.length === 0 ? (
            <EmptyState
              icon={<Activity className="w-8 h-8 text-muted-foreground" aria-hidden="true" />}
              title="No Tenant Integration Records"
              description="No platform_tenant_integrations rows match the current filter."
            />
          ) : (
            <div className="space-y-3">
              {filteredTenantIntegrations.map((row) => (
                <div
                  key={row.id}
                  className="bg-card border border-border rounded-xl p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-foreground">{row.displayName}</h3>
                        <Badge variant="neutral" size="sm">{row.catalogKey}</Badge>
                        <Badge variant={healthVariant(row.healthStatus)} size="sm">
                          Stored: {row.healthStatus}
                        </Badge>
                        {row.isPaymentGatewayDisabledByPolicy && (
                          <Badge variant="warning" size="sm">
                            Payment Gateway — Disabled by Policy
                          </Badge>
                        )}
                      </div>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        Tenant: {row.organizationName ? `${row.organizationName} (${row.tenantId.slice(0, 8)}…)` : row.tenantId}
                        {' • '}Connection: {row.connectionStatus}
                        {' • '}OAuth: {row.oauthStatus}
                        {' • '}Credential: {row.credentialStatus}
                      </p>
                      {row.lastErrorMessage && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">
                          Last Error: {row.lastErrorMessage}
                        </p>
                      )}
                    </div>
                    {canManage && !row.isPaymentGatewayDisabledByPolicy && (
                      <button
                        type="button"
                        onClick={() => void handleLocalStatusCheck(row)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border hover:bg-muted font-medium cursor-pointer"
                      >
                        <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                        Evaluate Stored Status (Local Only)
                      </button>
                    )}
                  </div>
                  {row.safeMetadata.entries.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-border font-mono text-[10px] text-muted-foreground">
                      {row.safeMetadata.entries.map((m) => (
                        <span key={m.key} className="px-2 py-0.5 rounded bg-muted">
                          {m.key}: {m.value}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: API Clients */}
      {activeTab === 'api-clients' && (
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-muted-foreground">
              Registry-only (<code className="font-mono">TD-SA11-006</code>): no backend runtime
              auth middleware currently validates <code className="font-mono">platform_api_clients</code>{' '}
              keys. Rotation is not supported by the backend.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void fetchApiClients()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border hover:bg-muted font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Refresh
              </button>
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    setClientValidationError(null);
                    setIsCreateClientOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Create API Client
                </button>
              )}
            </div>
          </div>

          {clientsError && (
            <AuditErrorBanner error={clientsError} onRetry={() => void fetchApiClients()} />
          )}

          {clientsLoading ? (
            <TableSkeleton rows={3} cols={5} />
          ) : !clientsError && apiClients.length === 0 ? (
            <EmptyState
              icon={<KeyRound className="w-8 h-8 text-muted-foreground" aria-hidden="true" />}
              title="No API Clients Registered"
              description="No platform_api_clients rows exist yet."
            />
          ) : (
            <div className="bg-card border border-border rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-muted/50 text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Name</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Key Prefix</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Scopes</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Status</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Created</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {apiClients.map((client) => (
                    <tr key={client.id}>
                      <td className="px-4 py-3 font-medium">{client.name}</td>
                      <td className="px-4 py-3 font-mono">{client.keyPrefix}••••••••</td>
                      <td className="px-4 py-3 font-mono text-[11px]">{client.scopes.join(', ')}</td>
                      <td className="px-4 py-3">
                        <Badge variant={client.isActive ? 'success' : 'neutral'} size="sm">
                          {client.isActive ? 'ACTIVE' : 'REVOKED'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                        {formatDate(client.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canManage && client.isActive && (
                          <button
                            type="button"
                            onClick={() => setRevokeTarget(client)}
                            className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 font-semibold cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Outbound Webhooks */}
      {activeTab === 'webhooks' && (
        <div className="space-y-4 text-xs">
          <AlertBanner variant="warning" title="Webhook Security & Operational Limitations (TD-SA11-007)">
            Backend <code className="font-mono">platform_webhooks</code> supports registration,
            editing, activation/deactivation, delivery log viewing (max 50), and manual synthetic{' '}
            <code className="font-mono">platform.webhook.ping</code> test calls via{' '}
            <code className="font-mono">ssrfSafeFetch</code>. No domain event fan-out worker,
            secret rotation, manual retry, or delete endpoint exists. Test pings currently
            double-hash the HMAC signature and omit a timestamp header.
          </AlertBanner>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => void fetchWebhooks()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border hover:bg-muted font-semibold cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Refresh
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => {
                  setWhValidationError(null);
                  setIsCreateWebhookOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Register Webhook
              </button>
            )}
          </div>

          {webhooksError && (
            <AuditErrorBanner error={webhooksError} onRetry={() => void fetchWebhooks()} />
          )}

          {webhooksLoading ? (
            <TableSkeleton rows={3} cols={4} />
          ) : !webhooksError && webhooks.length === 0 ? (
            <EmptyState
              icon={<Webhook className="w-8 h-8 text-muted-foreground" aria-hidden="true" />}
              title="No Outbound Webhooks Registered"
              description="No platform_webhooks rows exist yet."
            />
          ) : (
            <div className="space-y-3">
              {webhooks.map((wh) => (
                <div key={wh.id} className="bg-card border border-border rounded-xl p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 max-w-2xl">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-foreground">{wh.name}</h3>
                        <Badge variant={wh.isActive ? 'success' : 'neutral'} size="sm">
                          {wh.isActive ? 'ACTIVE' : 'DISABLED'}
                        </Badge>
                        <Badge variant={healthVariant(wh.healthStatus)} size="sm">
                          {wh.healthStatus}
                        </Badge>
                        <Badge variant="neutral" size="sm">
                          <Lock className="w-3 h-3 mr-1 inline" aria-hidden="true" />
                          {wh.hasSecret ? 'Secret Configured (Masked)' : 'No Secret'}
                        </Badge>
                      </div>
                      <p className="font-mono text-[11px] text-muted-foreground break-all">
                        {wh.targetUrl}
                      </p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        Events: {wh.events.join(', ')} • Failures: {wh.failureCount}
                        {wh.lastTriggeredAt ? ` • Last Ping: ${formatDate(wh.lastTriggeredAt)}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void openWebhookDeliveries(wh)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border hover:bg-muted font-medium cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        Deliveries
                      </button>
                      {canManage && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleToggleWebhook(wh)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border hover:bg-muted font-medium cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                            {wh.isActive ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setTestTarget(wh);
                              setTestConfirm(false);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" aria-hidden="true" />
                            Send Test Ping
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Integration Logs */}
      {activeTab === 'logs' && (
        <div className="space-y-4 text-xs">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void fetchLogs()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border hover:bg-muted font-semibold cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Refresh Logs (Max 50)
            </button>
          </div>
          {logsError && <AuditErrorBanner error={logsError} onRetry={() => void fetchLogs()} />}
          {logsLoading ? (
            <TableSkeleton rows={4} cols={5} />
          ) : !logsError && logs.length === 0 ? (
            <EmptyState
              icon={<FileText className="w-8 h-8 text-muted-foreground" aria-hidden="true" />}
              title="No Integration Logs"
              description="No platform_integration_logs rows recorded yet."
            />
          ) : (
            <div className="bg-card border border-border rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-muted/50 text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Time</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Provider</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Event</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Status</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {logs.map((log) => (
                    <tr key={log.id}>
                      <td className="px-4 py-2.5 font-mono text-[11px] whitespace-nowrap">
                        {formatDate(log.createdAt)}
                      </td>
                      <td className="px-4 py-2.5 font-mono">{log.catalogKey}</td>
                      <td className="px-4 py-2.5 font-mono">{log.eventType}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant={log.status === 'SUCCESS' ? 'success' : 'error'} size="sm">
                          {log.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {log.message ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 6: Gateways & Unavailable */}
      {activeTab === 'boundaries' && (
        <div className="bg-card border border-border rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-foreground font-semibold text-sm">
            <ShieldAlert className="w-4 h-4 text-amber-500" aria-hidden="true" />
            Disabled Gateways, OAuth Gaps & Unavailable Capabilities
          </div>
          <ul className="list-disc pl-5 space-y-1.5 text-muted-foreground">
            <li>
              <strong>Payment Gateways (Paystack, Flutterwave, Stripe):</strong> Intentionally
              disabled and read-only. Credentials are empty locally; no activation, API call, or
              transaction workflow is exposed.
            </li>
            <li>
              <strong>OAuth Connections (Zoom, Google Meet, Microsoft Teams):</strong> Catalog
              metadata only. No platform OAuth authorization/callback/token-refresh endpoints exist.
              Backend <code className="font-mono">reconnect</code> is withheld because it writes{' '}
              <code className="font-mono">AUTHORIZED</code> without contacting the provider (<code className="font-mono">TD-SA11-005</code>).
            </li>
            <li>
              <strong>API Client Runtime Enforcement:</strong> Registry-only (<code className="font-mono">TD-SA11-006</code>); no key rotation endpoint.
            </li>
            <li>
              <strong>Webhook Automation & Security:</strong> No domain event fan-out worker, no secret
              rotation, no delete endpoint, and no manual delivery retry (<code className="font-mono">TD-SA11-007</code>).
            </li>
            <li>
              <strong>Tenant Provider Sync:</strong> <code className="font-mono">publishSafeTenantProviderStates()</code> is
              never invoked automatically by any backend route or worker.
            </li>
          </ul>
          {canReadBilling && (
            <Link
              href="/subscriptions/webhooks"
              className="inline-flex items-center gap-1.5 text-primary font-semibold hover:underline pt-1"
            >
              Inspect Inbound Billing Webhooks (Read-Only)
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      )}

      {/* Register Non-Payment Integration Record Modal */}
      {isUpsertOpen && (
        <Modal
          isOpen={isUpsertOpen}
          onClose={() => {
            if (!upSubmitting) setIsUpsertOpen(false);
          }}
          title="Register Non-Payment Integration Metadata"
        >
          <form onSubmit={(e) => void handleUpsertSubmit(e)} className="space-y-4 text-xs">
            {upValidationError && (
              <AlertBanner variant="error" title="Validation Error">
                {upValidationError}
              </AlertBanner>
            )}
            <AlertBanner variant="warning" title="No Payment Gateways / No Forged OAuth">
              Payment gateways are excluded, and this form never sets{' '}
              <code className="font-mono">CONNECTED</code> or{' '}
              <code className="font-mono">AUTHORIZED</code>. Never enter raw secrets in{' '}
              <code className="font-mono">credentialRef</code>.
            </AlertBanner>
            <div>
              <label className="block font-semibold mb-1">Tenant Organization</label>
              {orgOptions.length > 0 ? (
                <select
                  value={upTenantId}
                  onChange={(e) => setUpTenantId(e.target.value)}
                  required
                  className="w-full px-2.5 py-2 rounded-lg border border-border bg-background"
                >
                  <option value="">Select organization...</option>
                  {orgOptions.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={upTenantId}
                  onChange={(e) => setUpTenantId(e.target.value)}
                  required
                  placeholder="Tenant UUID"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
                />
              )}
            </div>
            <div>
              <label className="block font-semibold mb-1">Non-Payment Provider</label>
              <select
                value={upCatalogKey}
                onChange={(e) => setUpCatalogKey(e.target.value)}
                required
                className="w-full px-2.5 py-2 rounded-lg border border-border bg-background"
              >
                <option value="">Select provider...</option>
                {nonPaymentCatalog.map((c) => (
                  <option key={c.key} value={c.key}>{c.name} ({c.category})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Display Name</label>
              <input
                type="text"
                value={upDisplayName}
                onChange={(e) => setUpDisplayName(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                placeholder="e.g., Campus S3 Archive Metadata"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Stored Connection Status</label>
                <select
                  value={upConnectionStatus}
                  onChange={(e) =>
                    setUpConnectionStatus(
                      e.target.value as (typeof SAFE_UPSERT_CONNECTION_STATUSES)[number]
                    )
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-border bg-background"
                >
                  {SAFE_UPSERT_CONNECTION_STATUSES.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">OAuth Status</label>
                <select
                  value={upOauthStatus}
                  onChange={(e) =>
                    setUpOauthStatus(
                      e.target.value as (typeof SAFE_UPSERT_OAUTH_STATUSES)[number]
                    )
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-border bg-background"
                >
                  {SAFE_UPSERT_OAUTH_STATUSES.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">
                Vault Credential Reference (optional, never a raw secret)
              </label>
              <input
                type="text"
                value={upCredentialRef}
                onChange={(e) => setUpCredentialRef(e.target.value)}
                placeholder="vault://tenants/example/provider"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                disabled={upSubmitting}
                onClick={() => setIsUpsertOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={upSubmitting}
                className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer disabled:opacity-50"
              >
                {upSubmitting ? 'Saving...' : 'Save Metadata Record'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Create API Client Modal */}
      {isCreateClientOpen && (
        <Modal
          isOpen={isCreateClientOpen}
          onClose={() => {
            if (!creatingClient) setIsCreateClientOpen(false);
          }}
          title="Create Platform API Client"
        >
          <form onSubmit={(e) => void handleCreateClient(e)} className="space-y-4 text-xs">
            {clientValidationError && (
              <AlertBanner variant="error" title="Validation Error">
                {clientValidationError}
              </AlertBanner>
            )}
            <div>
              <label className="block font-semibold mb-1">Client Name</label>
              <input
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                placeholder="e.g., Internal Read-Only Reporting"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">
                Scopes (comma-separated)
              </label>
              <input
                type="text"
                value={clientScopesText}
                onChange={(e) => setClientScopesText(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                Presets: {KNOWN_API_CLIENT_SCOPE_PRESETS.join(', ')}
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                disabled={creatingClient}
                onClick={() => setIsCreateClientOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingClient}
                className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer disabled:opacity-50"
              >
                {creatingClient ? 'Creating...' : 'Create Client'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Revoke API Client Confirm Modal */}
      {revokeTarget && (
        <Modal
          isOpen={Boolean(revokeTarget)}
          onClose={() => {
            if (!revoking) setRevokeTarget(null);
          }}
          title="Revoke API Client"
        >
          <div className="space-y-4 text-xs">
            <p>
              Permanently revoke API client <strong>{revokeTarget.name}</strong> (prefix{' '}
              <code className="font-mono">{revokeTarget.keyPrefix}</code>)?
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                disabled={revoking}
                onClick={() => setRevokeTarget(null)}
                className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={revoking}
                onClick={() => void handleConfirmRevoke()}
                className="px-4 py-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 font-semibold cursor-pointer disabled:opacity-50"
              >
                {revoking ? 'Revoking...' : 'Confirm Revoke'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Register Webhook Modal */}
      {isCreateWebhookOpen && (
        <Modal
          isOpen={isCreateWebhookOpen}
          onClose={() => {
            if (!creatingWh) setIsCreateWebhookOpen(false);
          }}
          title="Register Outbound Webhook"
        >
          <form onSubmit={(e) => void handleCreateWebhook(e)} className="space-y-4 text-xs">
            {whValidationError && (
              <AlertBanner variant="error" title="Validation Error">
                {whValidationError}
              </AlertBanner>
            )}
            <div>
              <label className="block font-semibold mb-1">Webhook Name</label>
              <input
                type="text"
                value={whName}
                onChange={(e) => setWhName(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">
                Public HTTPS Target URL (SSRF-guarded server-side)
              </label>
              <input
                type="url"
                value={whUrl}
                onChange={(e) => setWhUrl(e.target.value)}
                required
                placeholder="https://example.org/webhooks/sms"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Events (comma-separated)</label>
              <input
                type="text"
                value={whEventsText}
                onChange={(e) => setWhEventsText(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                Presets: {KNOWN_WEBHOOK_EVENT_PRESETS.join(', ')}
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                disabled={creatingWh}
                onClick={() => setIsCreateWebhookOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingWh}
                className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer disabled:opacity-50"
              >
                {creatingWh ? 'Registering...' : 'Register Webhook'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Test Ping Confirm Modal */}
      {testTarget && (
        <Modal
          isOpen={Boolean(testTarget)}
          onClose={() => {
            if (!testingWh) {
              setTestTarget(null);
              setTestConfirm(false);
            }
          }}
          title="Confirm Outbound Webhook Test Ping"
        >
          <div className="space-y-4 text-xs">
            <AlertBanner variant="warning" title="Real Outbound HTTPS Request">
              Triggering <code className="font-mono">POST /integrations/webhooks/:id/test</code>{' '}
              dispatches a real SSRF-checked HTTPS POST (<code className="font-mono">platform.webhook.ping</code>) to{' '}
              <code className="font-mono break-all">{testTarget.targetUrl}</code>.
              Signature header uses double-hashed HMAC-SHA256 without timestamp (<code className="font-mono">TD-SA11-007</code>).
            </AlertBanner>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={testConfirm}
                onChange={(e) => setTestConfirm(e.target.checked)}
              />
              <span>I confirm sending an external test ping to this destination URL.</span>
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                disabled={testingWh}
                onClick={() => {
                  setTestTarget(null);
                  setTestConfirm(false);
                }}
                className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={testingWh || !testConfirm}
                onClick={() => void handleConfirmTestWebhook()}
                className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer disabled:opacity-50"
              >
                {testingWh ? 'Dispatching...' : 'Send Test Ping'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Webhook Delivery History Modal */}
      {whDeliveriesTarget && (
        <Modal
          isOpen={Boolean(whDeliveriesTarget)}
          onClose={() => {
            setWhDeliveriesTarget(null);
            setWhDeliveries([]);
          }}
          title={`Webhook Deliveries (Max 50) — ${whDeliveriesTarget.name}`}
        >
          <div className="space-y-3 text-xs max-h-[65vh] overflow-y-auto pr-1">
            {whDelivError && <AuditErrorBanner error={whDelivError} />}
            {whDelivLoading ? (
              <TableSkeleton rows={3} cols={4} />
            ) : whDeliveries.length === 0 ? (
              <p className="text-muted-foreground">No delivery attempts recorded yet.</p>
            ) : (
              whDeliveries.map((d) => (
                <div key={d.id} className="border border-border rounded-lg p-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant={d.status === 'DELIVERED' ? 'success' : 'error'} size="sm">
                        {d.status}
                      </Badge>
                      <span className="font-mono">{d.eventType}</span>
                      {d.responseStatus !== null && (
                        <span className="font-mono text-muted-foreground">HTTP {d.responseStatus}</span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {formatDate(d.createdAt)}
                    </span>
                  </div>
                  {d.errorMessage && (
                    <p className="text-rose-600 dark:text-rose-400 text-[11px]">{d.errorMessage}</p>
                  )}
                </div>
              ))
            )}
          </div>
        </Modal>
      )}

      {/* One-Time Secret Display Modal (Memory Only — Never Stored in Browser Storage) */}
      {oneTimeSecret && (
        <Modal
          isOpen={Boolean(oneTimeSecret)}
          onClose={() => {
            setOneTimeSecret(null);
            setRevealOneTimeSecret(false);
          }}
          title={oneTimeSecret.title}
        >
          <div className="space-y-4 text-xs">
            <AlertBanner variant="warning" title="Shown Strictly Once">
              {oneTimeSecret.warning}
            </AlertBanner>
            <div className="space-y-1.5">
              <p className="font-semibold text-foreground">{oneTimeSecret.label}</p>
              <div className="flex items-center gap-2">
                <code className="flex-1 rounded-lg border border-border bg-muted px-3 py-2 font-mono break-all">
                  {revealOneTimeSecret
                    ? oneTimeSecret.secret
                    : maskOneTimeSecret(oneTimeSecret.secret)}
                </code>
                <button
                  type="button"
                  onClick={() => setRevealOneTimeSecret((v) => !v)}
                  aria-label={revealOneTimeSecret ? 'Mask secret' : 'Reveal secret'}
                  className="p-2 rounded-lg border border-border hover:bg-muted cursor-pointer"
                >
                  {revealOneTimeSecret ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(oneTimeSecret.secret);
                  }}
                  aria-label="Copy one-time secret"
                  className="p-2 rounded-lg border border-border hover:bg-muted cursor-pointer"
                >
                  <Copy className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="flex justify-end pt-2 border-t border-border">
              <button
                type="button"
                onClick={() => {
                  setOneTimeSecret(null);
                  setRevealOneTimeSecret(false);
                }}
                className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer"
              >
                Dismiss & Clear from Memory
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
