'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Ban,
  Edit3,
  ExternalLink,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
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
import { platformService } from '@/lib/api/platformService';
import type { PlatformSettingDto } from '@/lib/api/contracts';
import {
  buildAuditLogsHref,
  sanitizeAuditText,
} from '@/lib/audit/auditManagement';
import {
  sanitizePlatformModuleError,
  type SanitizedModuleError,
} from '@/lib/communications/communicationsManagement';
import {
  KNOWN_SETTING_METADATA,
  KNOWN_SETTING_SCHEMAS,
  SETTINGS_PERMISSIONS,
  classifyPlatformSettingKey,
  computeSettingDiff,
  findSensitiveSettingViolation,
  sanitizeSettingValueEntries,
  type KnownPlatformSettingKey,
  type SettingDiffRow,
} from '@/lib/platform-config/settingsManagement';
import { formatDate } from '@/lib/utils/formatters';

type SettingsTabId = 'settings' | 'security' | 'related' | 'unavailable';

export function PlatformSettingsLiveView() {
  const { isAuthenticated, can } = usePlatformAuth();

  const canReadSettings = isAuthenticated && can(SETTINGS_PERMISSIONS.read);
  const canUpdateSettings = isAuthenticated && can(SETTINGS_PERMISSIONS.update);
  const canReadAudit = isAuthenticated && can(SETTINGS_PERMISSIONS.auditRead);

  const [activeTab, setActiveTab] = useState<SettingsTabId>('settings');
  const [settings, setSettings] = useState<PlatformSettingDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<SanitizedModuleError | null>(null);
  const [actionError, setActionError] = useState<SanitizedModuleError | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const listSeqRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);

  const fetchSettings = useCallback(async () => {
    if (!canReadSettings) return;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    const seq = ++listSeqRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await platformService.listSettings({
        signal: controller.signal,
        suppressForbiddenHandler: true,
      });
      if (seq !== listSeqRef.current || controller.signal.aborted) return;
      setSettings(res.data.items);
    } catch (err) {
      if (seq !== listSeqRef.current || controller.signal.aborted) return;
      setLoadError(
        sanitizePlatformModuleError(
          err,
          'Settings Load Error',
          'Unable to load platform settings from backend.'
        )
      );
      setSettings([]);
    } finally {
      if (seq === listSeqRef.current) {
        setLoading(false);
      }
    }
  }, [canReadSettings]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void fetchSettings();
    });
    return () => {
      active = false;
      listAbortRef.current?.abort();
    };
  }, [fetchSettings]);

  // ─── Edit Known Setting Modal ──────────────────────────────────────────────
  const [editing, setEditing] = useState<PlatformSettingDto | null>(null);
  const [editingKey, setEditingKey] = useState<KnownPlatformSettingKey | null>(null);
  const [draftValue, setDraftValue] = useState<Record<string, unknown>>({});
  const [draftDescription, setDraftDescription] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pendingDiff, setPendingDiff] = useState<SettingDiffRow[] | null>(null);
  const [confirmSave, setConfirmSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveLockRef = useRef(false);

  const openEditor = (row: PlatformSettingDto) => {
    const classification = classifyPlatformSettingKey(row.key);
    if (classification !== 'editable_known' || !canUpdateSettings) return;
    const key = row.key as KnownPlatformSettingKey;
    setEditing(row);
    setEditingKey(key);
    setDraftValue({ ...row.value });
    setDraftDescription(row.description ?? '');
    setValidationError(null);
    setPendingDiff(null);
    setConfirmSave(false);
  };

  const handlePrepareSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editingKey || !canUpdateSettings) return;

    const sensitiveViolation = findSensitiveSettingViolation(draftValue);
    if (sensitiveViolation) {
      setValidationError(sensitiveViolation);
      return;
    }

    const schema = KNOWN_SETTING_SCHEMAS[editingKey];
    const parsed = schema.safeParse(draftValue);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setValidationError(
        `${issue?.path.join('.') || 'value'}: ${issue?.message ?? 'Invalid setting value.'}`
      );
      return;
    }

    setValidationError(null);
    const diffs = computeSettingDiff(
      editing.value,
      parsed.data,
      editing.description ?? null,
      draftDescription.trim()
    );
    setDraftValue(parsed.data);
    setPendingDiff(diffs);
    setConfirmSave(false);
  };

  const handleConfirmSave = async () => {
    if (!editing || !editingKey || !canUpdateSettings || saveLockRef.current) return;
    if (!confirmSave) return;

    saveLockRef.current = true;
    setSaving(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const updated = await platformService.updateSetting(
        editingKey,
        {
          value: draftValue,
          ...(draftDescription.trim()
            ? { description: sanitizeAuditText(draftDescription.trim(), 500) }
            : {}),
        },
        {
          retries: 0,
          retryOnAuthRefresh: false,
          suppressForbiddenHandler: true,
        }
      );
      setEditing(null);
      setEditingKey(null);
      setPendingDiff(null);
      setConfirmSave(false);
      setActionSuccess(
        `Setting "${updated.data.key}" persisted to PostgreSQL and audited via platform.setting.updated.`
      );
      await fetchSettings();
    } catch (err) {
      setActionError(
        sanitizePlatformModuleError(
          err,
          'Setting Update Failed',
          'Unable to persist platform setting.'
        )
      );
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  };

  const tabs: TabItem[] = [
    {
      id: 'settings',
      label: 'Backend Settings',
      icon: <Sliders className="w-3.5 h-3.5" aria-hidden="true" />,
      count: settings.length > 0 ? settings.length : undefined,
    },
    {
      id: 'security',
      label: 'Security & Runtime Boundaries',
      icon: <Lock className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    {
      id: 'related',
      label: 'Related Live Workspaces',
      icon: <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    {
      id: 'unavailable',
      label: 'Unavailable Modules',
      icon: <Ban className="w-3.5 h-3.5" aria-hidden="true" />,
    },
  ];

  if (!canReadSettings) {
    return (
      <div className="space-y-6 max-w-7xl mx-auto pb-12">
        <PageHeader
          title="Platform Settings & Configuration"
          description="Live platform_settings governance backed by /api/platform/v1/settings."
        />
        <AlertBanner variant="error" title="Permission Denied">
          You lack the required canonical permission{' '}
          <code className="font-mono font-semibold">{SETTINGS_PERMISSIONS.read}</code> to view
          platform settings.
        </AlertBanner>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <PageHeader
        title="Platform Settings & Configuration"
        description="Manage backend-persisted platform_settings records strictly validated per known schema. Internal migration markers, unknown keys, and environment-enforced security controls are locked read-only."
        badge={
          <Badge variant="success" size="sm">
            Live Backend Connected
          </Badge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canReadAudit && (
              <Link
                href={buildAuditLogsHref({ resourceType: 'platform_setting' })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-border text-foreground hover:bg-muted transition-colors"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                Settings Audit Trail
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            )}
            <button
              type="button"
              onClick={() => void fetchSettings()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-border hover:bg-muted transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Refresh
            </button>
          </div>
        }
      />

      <AlertBanner
        variant="info"
        title="Zero-Secret Configuration Policy (TD-SA11-003)"
      >
        <p className="text-xs leading-relaxed">
          No secret-management API exists in <code className="font-mono">/api/platform/v1/settings</code>.
          Never enter API keys, SMTP/SMS passwords, OAuth secrets, webhook signing secrets, or
          connection URIs here. Client validation blocks sensitive field names and credential
          patterns, and unexpected sensitive values are masked before display.
        </p>
      </AlertBanner>

      {actionError && (
        <AuditErrorBanner
          error={actionError}
          requiredPermission={SETTINGS_PERMISSIONS.update}
        />
      )}
      {actionSuccess && (
        <AlertBanner variant="notice" title="Setting Saved">
          {actionSuccess}
        </AlertBanner>
      )}

      <Tabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as SettingsTabId)}
      />

      {activeTab === 'settings' && (
        <div className="space-y-4">
          {loadError && (
            <AuditErrorBanner
              error={loadError}
              onRetry={() => void fetchSettings()}
              requiredPermission={SETTINGS_PERMISSIONS.read}
            />
          )}

          {loading ? (
            <TableSkeleton rows={4} cols={3} />
          ) : !loadError && settings.length === 0 ? (
            <EmptyState
              icon={<Sliders className="w-8 h-8 text-muted-foreground" aria-hidden="true" />}
              title="No Settings Returned"
              description="The backend returned zero platform_settings rows."
            />
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {settings.map((row) => {
                const classification = classifyPlatformSettingKey(row.key);
                const meta =
                  classification === 'editable_known'
                    ? KNOWN_SETTING_METADATA[row.key as KnownPlatformSettingKey]
                    : null;
                const safeEntries = sanitizeSettingValueEntries(row.value);

                return (
                  <div
                    key={row.key}
                    className="bg-card border border-border rounded-xl p-4 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 max-w-3xl">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-foreground">
                            {meta ? meta.label : sanitizeAuditText(row.key, 120)}
                          </h3>
                          <Badge variant="neutral" size="sm">
                            <span className="font-mono">{sanitizeAuditText(row.key, 120)}</span>
                          </Badge>
                          {classification === 'editable_known' ? (
                            <Badge variant="info" size="sm">
                              {meta?.category}
                            </Badge>
                          ) : classification === 'internal_system_marker' ? (
                            <Badge variant="warning" size="sm">
                              Internal Marker (Read-Only)
                            </Badge>
                          ) : (
                            <Badge variant="neutral" size="sm">
                              Unknown Schema (Read-Only)
                            </Badge>
                          )}
                        </div>
                        <p className="text-muted-foreground">
                          {meta?.summary ??
                            (row.description
                              ? sanitizeAuditText(row.description, 500)
                              : 'No description provided.')}
                        </p>
                      </div>
                      {classification === 'editable_known' && canUpdateSettings ? (
                        <button
                          type="button"
                          onClick={() => openEditor(row)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          Edit Policy
                        </button>
                      ) : (
                        <Badge variant="neutral" size="sm">
                          <Lock className="w-3 h-3 mr-1 inline" aria-hidden="true" />
                          Read-Only
                        </Badge>
                      )}
                    </div>

                    {meta?.runtimeCaveat && (
                      <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                        {meta.runtimeCaveat}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {safeEntries.map((entry) => (
                        <div
                          key={entry.key}
                          className="rounded-lg border border-border bg-muted/30 px-3 py-2"
                        >
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {entry.key}
                          </p>
                          <p className="font-mono text-xs font-semibold text-foreground break-all mt-0.5">
                            {entry.value}
                          </p>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-muted-foreground border-t border-border pt-2">
                      {row.updatedAt && <span>Updated: {formatDate(row.updatedAt)}</span>}
                      <span>Updated By: {row.updatedBy ? `${row.updatedBy.slice(0, 8)}…` : 'System / Migration'}</span>
                      <span>Backend Audit: platform.setting.updated (no diff payload — TD-SA11-003)</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'security' && (
        <div className="bg-card border border-border rounded-xl p-5 space-y-4 text-xs">
          <div className="flex items-center gap-2 text-foreground font-semibold text-sm">
            <Lock className="w-4 h-4 text-emerald-500" aria-hidden="true" />
            Environment-Enforced Security Controls (Not Editable via API)
          </div>
          <p className="text-muted-foreground leading-relaxed">
            The following security controls are enforced directly in backend runtime middleware,
            role templates, and environment configuration — they cannot be weakened or edited from{' '}
            <code className="font-mono">/settings</code>:
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-muted-foreground">
            <li>
              <strong>Mandatory MFA for 6 canonical roles:</strong>{' '}
              <code className="font-mono">platform_owner</code>,{' '}
              <code className="font-mono">super_admin</code>,{' '}
              <code className="font-mono">operations_manager</code>,{' '}
              <code className="font-mono">platform_operator</code>,{' '}
              <code className="font-mono">technical_operator</code>,{' '}
              <code className="font-mono">billing_admin</code> (<code className="font-mono">PLATFORM_MFA_REQUIRED_ROLES</code>).
            </li>
            <li><strong>Session TTL & JWT / Refresh Token lifetimes</strong> (env vars & cookie attributes).</li>
            <li><strong>HttpOnly / SameSite / Secure cookie flags</strong> (<code className="font-mono">cookies.ts</code>).</li>
            <li><strong>Signed v2 double-submit CSRF protection</strong> (<code className="font-mono">platform-csrf.middleware.ts</code>).</li>
            <li><strong>Authentication & webhook rate limits</strong> (Redis-backed middleware).</li>
            <li><strong>Password hashing & complexity policies</strong> (Argon2id + backend validators).</li>
            <li><strong>SMTP / SMS / Payment Gateway / OAuth secrets</strong> (env vars only; zero write-only secret API).</li>
          </ul>
        </div>
      )}

      {activeTab === 'related' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <Link
            href="/features"
            className="bg-card border border-border rounded-xl p-4 hover:bg-muted/40 transition-colors space-y-1"
          >
            <p className="font-semibold text-foreground flex items-center gap-1.5">
              Feature Registry & Entitlements (SA-06)
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </p>
            <p className="text-muted-foreground">
              Manage live backend modules, feature flags, and tenant entitlement overrides.
            </p>
          </Link>
          <Link
            href="/approvals"
            className="bg-card border border-border rounded-xl p-4 hover:bg-muted/40 transition-colors space-y-1"
          >
            <p className="font-semibold text-foreground flex items-center gap-1.5">
              Approvals Queue (SA-08)
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </p>
            <p className="text-muted-foreground">
              Dual-approval governance workflow for sensitive platform mutations.
            </p>
          </Link>
          <Link
            href="/support"
            className="bg-card border border-border rounded-xl p-4 hover:bg-muted/40 transition-colors space-y-1"
          >
            <p className="font-semibold text-foreground flex items-center gap-1.5">
              Support SLA Policies (SA-09)
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </p>
            <p className="text-muted-foreground">
              Manage priority response, resolution, and escalation targets (requires <code className="font-mono">platform.settings.update</code>).
            </p>
          </Link>
          <Link
            href={buildAuditLogsHref({ resourceType: 'platform_setting' })}
            className="bg-card border border-border rounded-xl p-4 hover:bg-muted/40 transition-colors space-y-1"
          >
            <p className="font-semibold text-foreground flex items-center gap-1.5">
              Platform Settings Audit Logs (SA-10)
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </p>
            <p className="text-muted-foreground">
              Inspect append-only <code className="font-mono">platform.setting.updated</code> events.
            </p>
          </Link>
        </div>
      )}

      {activeTab === 'unavailable' && (
        <div className="bg-card border border-border rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-foreground font-semibold text-sm">
            <ShieldAlert className="w-4 h-4 text-amber-500" aria-hidden="true" />
            Configuration Modules Unavailable in Backend API
          </div>
          <ul className="list-disc pl-5 space-y-1.5 text-muted-foreground">
            <li>Platform identity, branding colors, logos, and favicon management.</li>
            <li>Regional, locale, currency, timezone, and date/number formatting defaults.</li>
            <li>Academic defaults (term system, grading scale, attendance mode).</li>
            <li>Global email/SMS/push sender configuration and secret vault storage.</li>
            <li>Environment configuration matrix and canary rollout planner.</li>
            <li>Configuration version history, diff snapshots, and rollback (<code className="font-mono">TD-SA11-003</code>).</li>
            <li>Per-key server-side JSON schema validation & optimistic concurrency (<code className="font-mono">If-Match</code>).</li>
          </ul>
        </div>
      )}

      {/* Typed Editor Modal */}
      {editing && editingKey && (
        <Modal
          isOpen={Boolean(editing)}
          onClose={() => {
            if (!saving) {
              setEditing(null);
              setEditingKey(null);
              setPendingDiff(null);
            }
          }}
          title={`Edit ${KNOWN_SETTING_METADATA[editingKey].label}`}
        >
          {pendingDiff === null ? (
            <form onSubmit={handlePrepareSave} className="space-y-4 text-xs">
              {validationError && (
                <AlertBanner variant="error" title="Validation Failed">
                  {validationError}
                </AlertBanner>
              )}

              <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-[11px] text-amber-800 dark:text-amber-300">
                {KNOWN_SETTING_METADATA[editingKey].runtimeCaveat}
              </div>

              {editingKey === 'maintenance_mode' && (
                <div className="space-y-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draftValue.enabled)}
                      onChange={(e) =>
                        setDraftValue((prev) => ({ ...prev, enabled: e.target.checked }))
                      }
                    />
                    <span className="font-semibold">Maintenance Mode Enabled</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draftValue.readOnlyTenants)}
                      onChange={(e) =>
                        setDraftValue((prev) => ({
                          ...prev,
                          readOnlyTenants: e.target.checked,
                        }))
                      }
                    />
                    <span className="font-semibold">Read-Only Tenants</span>
                  </label>
                  <div>
                    <label className="block font-semibold mb-1">Banner Message (optional)</label>
                    <input
                      type="text"
                      maxLength={500}
                      value={typeof draftValue.message === 'string' ? draftValue.message : ''}
                      onChange={(e) =>
                        setDraftValue((prev) => ({
                          ...prev,
                          message: e.target.value === '' ? null : e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                    />
                  </div>
                </div>
              )}

              {editingKey === 'registration_policy' && (
                <div className="space-y-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draftValue.autoApproveTrial)}
                      onChange={(e) =>
                        setDraftValue((prev) => ({
                          ...prev,
                          autoApproveTrial: e.target.checked,
                        }))
                      }
                    />
                    <span className="font-semibold">Auto-Approve Trial</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draftValue.requireEmailVerification)}
                      onChange={(e) =>
                        setDraftValue((prev) => ({
                          ...prev,
                          requireEmailVerification: e.target.checked,
                        }))
                      }
                    />
                    <span className="font-semibold">Require Email Verification</span>
                  </label>
                  <div>
                    <label className="block font-semibold mb-1">Default Trial Days (0–365)</label>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      value={Number(draftValue.defaultTrialDays ?? 14)}
                      onChange={(e) =>
                        setDraftValue((prev) => ({
                          ...prev,
                          defaultTrialDays: Number(e.target.value),
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
                    />
                  </div>
                </div>
              )}

              {editingKey === 'billing_dunning_policy' && (
                <div className="space-y-3">
                  <div>
                    <label className="block font-semibold mb-1">Grace Days (0–365)</label>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      value={Number(draftValue.graceDays ?? 7)}
                      onChange={(e) =>
                        setDraftValue((prev) => ({
                          ...prev,
                          graceDays: Number(e.target.value),
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Max Retry Attempts (0–20)</label>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      value={Number(draftValue.maxRetryAttempts ?? 3)}
                      onChange={(e) =>
                        setDraftValue((prev) => ({
                          ...prev,
                          maxRetryAttempts: Number(e.target.value),
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
                    />
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draftValue.suspendAfterExhausted)}
                      onChange={(e) =>
                        setDraftValue((prev) => ({
                          ...prev,
                          suspendAfterExhausted: e.target.checked,
                        }))
                      }
                    />
                    <span className="font-semibold">Suspend After Exhausted</span>
                  </label>
                </div>
              )}

              {editingKey === 'security_session_policy' && (
                <div className="space-y-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draftValue.requireMfaForPlatformAdmins)}
                      onChange={(e) =>
                        setDraftValue((prev) => ({
                          ...prev,
                          requireMfaForPlatformAdmins: e.target.checked,
                        }))
                      }
                    />
                    <span className="font-semibold">Require MFA Flag (Platform Admins)</span>
                  </label>
                  <div>
                    <label className="block font-semibold mb-1">
                      Max Break-Glass Minutes (5–1440)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={1440}
                      value={Number(draftValue.maxBreakGlassMinutes ?? 120)}
                      onChange={(e) =>
                        setDraftValue((prev) => ({
                          ...prev,
                          maxBreakGlassMinutes: Number(e.target.value),
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">
                      Max Support Grant Minutes (5–1440)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={1440}
                      value={Number(draftValue.maxSupportGrantMinutes ?? 240)}
                      onChange={(e) =>
                        setDraftValue((prev) => ({
                          ...prev,
                          maxSupportGrantMinutes: Number(e.target.value),
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block font-semibold mb-1">Description (optional)</label>
                <input
                  type="text"
                  maxLength={500}
                  value={draftDescription}
                  onChange={(e) => setDraftDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(null);
                    setEditingKey(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer"
                >
                  Preview Changes
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4 text-xs">
              <p className="text-foreground">
                Review changes to <code className="font-mono font-semibold">{editingKey}</code>{' '}
                before saving to PostgreSQL:
              </p>
              {pendingDiff.length === 0 ? (
                <p className="text-muted-foreground">No field values changed.</p>
              ) : (
                <div className="border border-border rounded-lg divide-y divide-border">
                  {pendingDiff.map((d) => (
                    <div key={d.field} className="p-2.5 flex items-center justify-between gap-4 font-mono text-[11px]">
                      <span className="font-semibold text-foreground">{d.field}</span>
                      <span className="text-muted-foreground">
                        {d.previousValue} → <strong className="text-foreground">{d.nextValue}</strong>
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={confirmSave}
                  onChange={(e) => setConfirmSave(e.target.checked)}
                />
                <span>
                  I confirm persisting this policy update to <code className="font-mono">platform_settings</code>.
                  (No optimistic concurrency lock exists on backend — <code className="font-mono">TD-SA11-003</code>.)
                </span>
              </label>
              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setPendingDiff(null)}
                  className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={saving || !confirmSave || pendingDiff.length === 0}
                  onClick={() => void handleConfirmSave()}
                  className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Confirm & Save'}
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
