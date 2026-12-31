"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { buildAuditLogsHref } from "@/lib/audit/auditManagement";
import { ArrowRight, CheckCircle2, History, Lock, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { billingApi } from "@/lib/api/billingApi";
import {
  platformCatalogApi,
  type CatalogEntitlementAuditItem,
  type CatalogEvaluateEntitlementResponse,
  type CatalogFeatureDto,
} from "@/lib/api/platformCatalogApi";
import {
  formatEnumTitle,
  sanitizeCatalogError,
  type SanitizedCatalogError,
} from "@/lib/catalog/catalogManagement";
import { formatDate } from "@/lib/utils/formatters";
import { CatalogErrorBanner } from "./CatalogErrorBanner";

interface TenantEntitlementsLivePanelProps {
  tenantId: string;
}

export function TenantEntitlementsLivePanel({
  tenantId,
}: TenantEntitlementsLivePanelProps) {
  const { authState, can } = usePlatformAuth();
  const isAuthed = authState === "AUTHENTICATED";
  const canReadSubs = isAuthed && can("billing.subscriptions.read");
  const canReadCatalog = isAuthed && can("modules.registry.read");
  const canReadAudit = isAuthed && can("audit.logs.read");
  const canManageOverrides = isAuthed && can("modules.registry.manage");

  const [subPlanId, setSubPlanId] = useState<string | null>(null);
  const [subStatus, setSubStatus] = useState<string | null>(null);
  const [enabledModules, setEnabledModules] = useState<string[]>([]);
  const [disabledModules, setDisabledModules] = useState<string[]>([]);
  const [enabledFeatures, setEnabledFeatures] = useState<string[]>([]);
  const [disabledFeatures, setDisabledFeatures] = useState<string[]>([]);
  const [subMissing, setSubMissing] = useState(false);
  const [subError, setSubError] = useState<SanitizedCatalogError | null>(null);

  const [features, setFeatures] = useState<CatalogFeatureDto[]>([]);
  const [auditRows, setAuditRows] = useState<CatalogEntitlementAuditItem[]>([]);
  const [auditMetaTotal, setAuditMetaTotal] = useState<number | null>(null);
  const [auditError, setAuditError] = useState<SanitizedCatalogError | null>(null);
  const [loading, setLoading] = useState(false);

  // Interactive single-target evaluator (read-only POST /tenants/:tenantId/entitlements/evaluate)
  const [targetKind, setTargetKind] = useState<"featureKey" | "featureId" | "moduleId">("featureKey");
  const [targetValue, setTargetValue] = useState("");
  const [evaluating, setEvaluating] = useState(false);
  const [evalResult, setEvalResult] = useState<CatalogEvaluateEntitlementResponse | null>(null);
  const [evalError, setEvalError] = useState<SanitizedCatalogError | null>(null);
  const evalLockRef = useRef(false);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setSubError(null);
    setAuditError(null);
    setSubMissing(false);

    const [subRes, featRes, auditRes] = await Promise.allSettled([
      canReadSubs ? billingApi.getSubscriptionDetail(tenantId) : Promise.resolve(null),
      canReadCatalog ? platformCatalogApi.listFeatures() : Promise.resolve(null),
      canReadAudit
        ? platformCatalogApi.listEntitlementAudit({ tenantId, page: 1, limit: 15 })
        : Promise.resolve(null),
    ]);

    if (canReadSubs) {
      if (subRes.status === "fulfilled" && subRes.value) {
        const d = subRes.value.data;
        setSubPlanId(d.commercialProfile?.planId ?? d.subscriptionState?.planId ?? null);
        setSubStatus(d.subscriptionState?.status ?? null);
        if (d.subscriptionState) {
          const st = d.subscriptionState;
          setEnabledModules(
            Object.entries(st.enabledModules)
              .filter(([, v]) => v)
              .map(([k]) => k)
              .sort()
          );
          setDisabledModules(
            Array.from(
              new Set([
                ...Object.entries(st.disabledModules)
                  .filter(([, v]) => v)
                  .map(([k]) => k),
                ...Object.entries(st.enabledModules)
                  .filter(([, v]) => !v)
                  .map(([k]) => k),
              ])
            ).sort()
          );
          setEnabledFeatures(
            Object.entries(st.featureFlags)
              .filter(([, v]) => v)
              .map(([k]) => k)
              .sort()
          );
          setDisabledFeatures(
            Object.entries(st.featureFlags)
              .filter(([, v]) => !v)
              .map(([k]) => k)
              .sort()
          );
        } else {
          setSubMissing(true);
          setEnabledModules([]);
          setDisabledModules([]);
          setEnabledFeatures([]);
          setDisabledFeatures([]);
        }
      } else if (subRes.status === "rejected") {
        setSubError(sanitizeCatalogError(subRes.reason, "Unable to load tenant subscription state."));
      }
    }

    if (canReadCatalog && featRes.status === "fulfilled" && featRes.value) {
      setFeatures(featRes.value.data.items);
    }

    if (canReadAudit) {
      if (auditRes.status === "fulfilled" && auditRes.value) {
        setAuditRows(auditRes.value.data.items);
        setAuditMetaTotal(auditRes.value.data.meta.total);
      } else if (auditRes.status === "rejected") {
        setAuditError(sanitizeCatalogError(auditRes.reason, "Unable to load tenant entitlement audit history."));
      }
    }

    setLoading(false);
  }, [tenantId, canReadSubs, canReadCatalog, canReadAudit]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void loadSnapshot();
    });
    return () => {
      cancelled = true;
    };
  }, [loadSnapshot]);

  const handleEvaluate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (evalLockRef.current || !canReadCatalog) return;
    const val = targetValue.trim();
    if (!val) return;
    setEvalError(null);
    setEvalResult(null);
    evalLockRef.current = true;
    setEvaluating(true);
    try {
      const payload =
        targetKind === "moduleId"
          ? { moduleId: val }
          : targetKind === "featureId"
            ? { featureId: val }
            : { featureKey: val };
      const res = await platformCatalogApi.evaluateTenantEntitlement(tenantId, payload);
      setEvalResult(res.data);
    } catch (err) {
      setEvalError(sanitizeCatalogError(err, "Unable to evaluate tenant entitlement."));
    } finally {
      evalLockRef.current = false;
      setEvaluating(false);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <AlertBanner variant="info" title="Read-Only Backend Entitlement View">
        <div className="space-y-1">
          <p>
            Displays strictly server-returned entitlement state without inferring tenant access from plan definitions. The backend does not expose a bulk Super Admin <code className="font-mono">GET /tenants/:tenantId/entitlements</code> endpoint (<code className="font-mono">TD-SA06-001</code>); effective decisions come from <code className="font-mono">POST /tenants/:tenantId/entitlements/evaluate</code> (CSRF-protected read-only check), commercial setup from <code className="font-mono">GET /subscriptions/:tenantId</code>, and history from <code className="font-mono">GET /entitlements/audit</code>.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              disabled={loading}
              className="inline-flex items-center gap-1 font-semibold underline cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
              Refresh Snapshot
            </button>
            {canManageOverrides && (
              <Link
                href="/features"
                className="inline-flex items-center gap-1 font-semibold underline"
              >
                Open Overrides &amp; Dual-Approval Console
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
      </AlertBanner>

      {/* Commercial Plan & Tenant Flag Snapshot */}
      <section className="bg-card border border-border rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-2.5">
          <div>
            <h3 className="font-bold text-sm text-foreground">
              Commercial Setup &amp; Persisted Tenant Flags
            </h3>
            <p className="text-[11px] text-muted-foreground">
              Returned directly by <code className="font-mono">GET /api/platform/v1/subscriptions/{tenantId}</code>.
            </p>
          </div>
          {subPlanId && (
            <div className="flex items-center gap-1.5">
              <Badge variant="neutral" size="sm">
                Plan: {subPlanId}
              </Badge>
              {subStatus && (
                <Badge variant={subStatus === "ACTIVE" ? "success" : "warning"} size="sm">
                  {formatEnumTitle(subStatus)}
                </Badge>
              )}
            </div>
          )}
        </div>

        {!canReadSubs ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Lock className="w-4 h-4" aria-hidden="true" />
            <span>Requires <code className="font-mono">billing.subscriptions.read</code>.</span>
          </div>
        ) : subError ? (
          <CatalogErrorBanner error={subError} onRefreshState={() => void loadSnapshot()} />
        ) : subMissing ? (
          <p className="text-muted-foreground">
            No <code className="font-mono">tenant_subscriptions</code> state row exists yet for this organization.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <span className="font-semibold uppercase text-[10px] tracking-wider text-muted-foreground block">
                Enabled Modules ({enabledModules.length})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {enabledModules.length === 0 ? (
                  <span className="text-muted-foreground">None reported</span>
                ) : (
                  enabledModules.map((id) => (
                    <Badge key={id} variant="success" size="sm">
                      {id}
                    </Badge>
                  ))
                )}
              </div>
              <span className="font-semibold uppercase text-[10px] tracking-wider text-muted-foreground block pt-2">
                Disabled Modules ({disabledModules.length})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {disabledModules.length === 0 ? (
                  <span className="text-muted-foreground">None reported</span>
                ) : (
                  disabledModules.map((id) => (
                    <Badge key={id} variant="error" size="sm">
                      {id}
                    </Badge>
                  ))
                )}
              </div>
            </div>

            <div className="space-y-2">
              <span className="font-semibold uppercase text-[10px] tracking-wider text-muted-foreground block">
                Enabled Feature Flags ({enabledFeatures.length})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {enabledFeatures.length === 0 ? (
                  <span className="text-muted-foreground">None reported</span>
                ) : (
                  enabledFeatures.map((k) => (
                    <Badge key={k} variant="info" size="sm">
                      {k}
                    </Badge>
                  ))
                )}
              </div>
              <span className="font-semibold uppercase text-[10px] tracking-wider text-muted-foreground block pt-2">
                Disabled Feature Flags ({disabledFeatures.length})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {disabledFeatures.length === 0 ? (
                  <span className="text-muted-foreground">None reported</span>
                ) : (
                  disabledFeatures.map((k) => (
                    <Badge key={k} variant="neutral" size="sm">
                      {k}
                    </Badge>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Authoritative Single-Target Evaluator */}
      <section className="bg-card border border-border rounded-xl p-5 space-y-4">
        <div className="border-b border-border/50 pb-2.5">
          <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-primary" aria-hidden="true" />
            Effective Entitlement Evaluator (Server-Authoritative)
          </h3>
          <p className="text-[11px] text-muted-foreground">
            Calls <code className="font-mono">POST /api/platform/v1/tenants/{tenantId}/entitlements/evaluate</code> (read-only check; CSRF-protected). Respects global deactivation, plan limits, and active overrides.
          </p>
        </div>

        {!canReadCatalog ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Lock className="w-4 h-4" aria-hidden="true" />
            <span>Requires <code className="font-mono">modules.registry.read</code>.</span>
          </div>
        ) : (
          <form onSubmit={handleEvaluate} className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <select
                aria-label="Evaluation target type"
                value={targetKind}
                onChange={(e) =>
                  setTargetKind(e.target.value as "featureKey" | "featureId" | "moduleId")
                }
                className="px-3 py-2 rounded-lg border border-border bg-background text-xs sm:w-44"
              >
                <option value="featureKey">Feature Key</option>
                <option value="featureId">Feature ID</option>
                <option value="moduleId">Module ID</option>
              </select>

              <input
                type="text"
                list={targetKind === "featureKey" ? "sa06-org-feature-keys" : undefined}
                value={targetValue}
                onChange={(e) => setTargetValue(e.target.value)}
                placeholder={
                  targetKind === "moduleId"
                    ? "e.g. mod_students"
                    : targetKind === "featureId"
                      ? "e.g. feat_cbt_engine"
                      : "e.g. enableCbt"
                }
                required
                className="flex-1 px-3 py-2 rounded-lg border border-border bg-background font-mono text-xs"
              />
              <datalist id="sa06-org-feature-keys">
                {features.map((f) => (
                  <option key={f.id} value={f.key}>
                    {f.name} ({f.status})
                  </option>
                ))}
              </datalist>

              <button
                type="submit"
                disabled={evaluating || !targetValue.trim()}
                className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
              >
                {evaluating ? "Evaluating…" : "Evaluate Access"}
              </button>
            </div>

            <CatalogErrorBanner error={evalError} onDismiss={() => setEvalError(null)} />

            {evalResult && (
              <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-bold text-sm text-foreground">
                    {evalResult.allowed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-600" aria-hidden="true" />
                    )}
                    {evalResult.allowed ? "Access ALLOWED" : "Access DENIED"}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Badge variant="neutral" size="sm">
                      Plan: {evalResult.planId ?? "None"}
                    </Badge>
                    <Badge variant="neutral" size="sm">
                      Sub: {evalResult.subscriptionStatus}
                    </Badge>
                    <Badge variant={evalResult.allowed ? "success" : "error"} size="sm">
                      {evalResult.reasonCode}
                    </Badge>
                  </div>
                </div>
                <p className="text-foreground">{evalResult.explanation}</p>
                <div className="pt-2 border-t border-border/60">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
                    Active Tenant Overrides Returned ({evalResult.activeOverrides.length})
                  </span>
                  {evalResult.activeOverrides.length === 0 ? (
                    <span className="text-muted-foreground">No active overrides returned.</span>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {evalResult.activeOverrides.map((ov, i) => (
                        <Badge
                          key={`${ov.targetType}-${ov.targetKey}-${i}`}
                          variant={ov.effect === "ALLOW" ? "success" : "error"}
                          size="sm"
                        >
                          {ov.targetType}:{ov.targetKey} → {ov.effect}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </form>
        )}
      </section>

      {/* Scoped Entitlement Audit Log */}
      <section className="bg-card border border-border rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-border/50 pb-2.5">
          <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
            <History className="w-4 h-4 text-primary" aria-hidden="true" />
            Tenant Entitlement Audit History
            {auditMetaTotal !== null ? ` (${auditMetaTotal})` : ""}
          </h3>
          {canReadAudit && (
            <Link
              href={buildAuditLogsHref({
                resourceType: "tenant_entitlement_override",
                tenantId,
              })}
              className="text-xs font-semibold text-primary hover:underline whitespace-nowrap"
            >
              Open Audit Logs
            </Link>
          )}
        </div>

        {!canReadAudit ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Lock className="w-4 h-4" aria-hidden="true" />
            <span>Requires <code className="font-mono">audit.logs.read</code>.</span>
          </div>
        ) : auditError ? (
          <CatalogErrorBanner error={auditError} onRefreshState={() => void loadSnapshot()} />
        ) : auditRows.length === 0 ? (
          <p className="text-muted-foreground">No entitlement audit events recorded for this tenant.</p>
        ) : (
          <div className="overflow-x-auto border border-border rounded-lg">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-muted/30 border-b border-border text-left text-muted-foreground">
                  <th scope="col" className="px-3 py-2 font-semibold">Timestamp</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Action</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Target</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {auditRows.map((row) => (
                  <tr key={row.id}>
                    <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                      {formatDate(row.createdAt, true)}
                    </td>
                    <td className="px-3 py-2 font-semibold">{row.action}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">
                      {row.targetType}:{row.targetKey}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{row.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
