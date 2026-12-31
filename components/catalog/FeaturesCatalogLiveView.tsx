"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { buildAuditLogsHref } from "@/lib/audit/auditManagement";
import {
  CheckCircle2,
  GitBranch,
  History,
  Layers,
  Lock,
  Plus,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import { usePlatformAuth } from "@/components/providers/PlatformAuthContext";
import { PageHeader } from "@/components/layout/PageHeader";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { StatCard } from "@/components/ui/StatCard";
import { Tabs } from "@/components/ui/Tabs";
import { billingApi } from "@/lib/api/billingApi";
import type { BillingDashboardPlanDto } from "@/lib/api/billingContracts";
import { platformService } from "@/lib/api/platformService";
import type { PlatformOrganizationSummaryDto } from "@/lib/api/contracts";
import {
  platformCatalogApi,
  type CanonicalCatalogSyncResult,
  type CatalogApprovalDetailResponse,
  type CatalogApprovalItem,
  type CatalogEntitlementAuditItem,
  type CatalogEvaluateEntitlementResponse,
  type CatalogFeatureDto,
  type CatalogModuleDto,
  type CatalogPlanCompareEntry,
  type CatalogUpsertOverrideResponse,
} from "@/lib/api/platformCatalogApi";
import {
  evaluateFeatureOverrideUiEligibility,
  formatEnumTitle,
  generateCatalogIdempotencyKey,
  PLATFORM_APPROVAL_STATUSES,
  PLATFORM_FEATURE_STATUSES,
  sanitizeCatalogError,
  validateFeatureIdInput,
  type PlatformApprovalAction,
  type PlatformFeatureStatus,
  type SanitizedCatalogError,
} from "@/lib/catalog/catalogManagement";
import { formatDate } from "@/lib/utils/formatters";
import { CatalogErrorBanner } from "./CatalogErrorBanner";

type CatalogTabId = "modules" | "features" | "matrix" | "overrides" | "audit";

export function FeaturesCatalogLiveView() {
  const { authState, user, can } = usePlatformAuth();
  const isAuthed = authState === "AUTHENTICATED";

  const canReadCatalog = isAuthed && can("modules.registry.read");
  const canManageCatalog = isAuthed && can("modules.registry.manage");
  const canToggleFeatures = isAuthed && can("system.features.toggle");
  const canReadPlans = isAuthed && can("billing.subscriptions.read");
  const canReadOrgs = isAuthed && can("organizations.read");
  const canReadAudit = isAuthed && can("audit.logs.read");
  const canReadApprovals = isAuthed && can("operations.approvals.read");
  const canDecideApprovals = isAuthed && can("operations.approvals.manage");

  const [activeTab, setActiveTab] = useState<CatalogTabId>("modules");

  // Core catalog data
  const [modules, setModules] = useState<CatalogModuleDto[]>([]);
  const [features, setFeatures] = useState<CatalogFeatureDto[]>([]);
  const [plans, setPlans] = useState<BillingDashboardPlanDto[]>([]);
  const [comparePlans, setComparePlans] = useState<CatalogPlanCompareEntry[]>([]);
  const [orgs, setOrgs] = useState<PlatformOrganizationSummaryDto[]>([]);

  const [loading, setLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<SanitizedCatalogError | null>(null);
  const [partialWarnings, setPartialWarnings] = useState<string[]>([]);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Module filters
  const [modSearch, setModSearch] = useState("");
  const [modCategory, setModCategory] = useState("all");
  const [modActiveFilter, setModActiveFilter] = useState<"all" | "active" | "inactive">("all");
  const [modCoreFilter, setModCoreFilter] = useState<"all" | "core" | "non_core">("all");
  const [inspectedModule, setInspectedModule] = useState<CatalogModuleDto | null>(null);

  // Toggle module modal
  const [toggleTarget, setToggleTarget] = useState<CatalogModuleDto | null>(null);
  const [toggleReason, setToggleReason] = useState("");
  const [toggleConfirmed, setToggleConfirmed] = useState(false);
  const [toggleError, setToggleError] = useState<SanitizedCatalogError | null>(null);
  const [toggleSubmitting, setToggleSubmitting] = useState(false);
  const toggleLockRef = useRef(false);

  // Feature filters & modals
  const [featSearch, setFeatSearch] = useState("");
  const [featStatusFilter, setFeatStatusFilter] = useState<"all" | PlatformFeatureStatus>("all");
  const [featApprovalFilter, setFeatApprovalFilter] = useState<"all" | "required" | "standard">("all");
  const [inspectedFeature, setInspectedFeature] = useState<CatalogFeatureDto | null>(null);

  // Register feature modal
  const [showRegisterFeature, setShowRegisterFeature] = useState(false);
  const [newFeatId, setNewFeatId] = useState("");
  const [newFeatKey, setNewFeatKey] = useState("");
  const [newFeatName, setNewFeatName] = useState("");
  const [newFeatModuleId, setNewFeatModuleId] = useState("");
  const [newFeatDesc, setNewFeatDesc] = useState("");
  const [newFeatStatus, setNewFeatStatus] = useState<PlatformFeatureStatus>("ACTIVE");
  const [newFeatApproval, setNewFeatApproval] = useState(false);
  const [newFeatDeps, setNewFeatDeps] = useState("");
  const [newFeatLimit, setNewFeatLimit] = useState("");
  const [regError, setRegError] = useState<SanitizedCatalogError | null>(null);
  const [regSubmitting, setRegSubmitting] = useState(false);
  const regLockRef = useRef(false);

  // Edit feature modal
  const [editFeatureTarget, setEditFeatureTarget] = useState<CatalogFeatureDto | null>(null);
  const [editFeatName, setEditFeatName] = useState("");
  const [editFeatModuleId, setEditFeatModuleId] = useState("");
  const [editFeatDesc, setEditFeatDesc] = useState("");
  const [editFeatStatus, setEditFeatStatus] = useState<PlatformFeatureStatus>("ACTIVE");
  const [editFeatApproval, setEditFeatApproval] = useState(false);
  const [editFeatDeps, setEditFeatDeps] = useState("");
  const [editFeatLimit, setEditFeatLimit] = useState("");
  const [editFeatConfirmed, setEditFeatConfirmed] = useState(false);
  const [editFeatError, setEditFeatError] = useState<SanitizedCatalogError | null>(null);
  const [editFeatSubmitting, setEditFeatSubmitting] = useState(false);
  const editFeatLockRef = useRef(false);

  // Canonical sync modal
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [syncConfirmed, setSyncConfirmed] = useState(false);
  const [syncSubmitting, setSyncSubmitting] = useState(false);
  const [syncError, setSyncError] = useState<SanitizedCatalogError | null>(null);
  const [syncResult, setSyncResult] = useState<CanonicalCatalogSyncResult | null>(null);
  const syncLockRef = useRef(false);

  // Overrides & dual approval state
  const [selectedTenantId, setSelectedTenantId] = useState("");
  const [evalTargetType, setEvalTargetType] = useState<"featureKey" | "featureId" | "moduleId">("featureKey");
  const [evalTargetValue, setEvalTargetValue] = useState("");
  const [evalResult, setEvalResult] = useState<CatalogEvaluateEntitlementResponse | null>(null);
  const [evalError, setEvalError] = useState<SanitizedCatalogError | null>(null);
  const [evalSubmitting, setEvalSubmitting] = useState(false);
  const evalLockRef = useRef(false);

  const [ovTargetType, setOvTargetType] = useState<"FEATURE" | "MODULE">("FEATURE");
  const [ovTargetKey, setOvTargetKey] = useState("");
  const [ovEffect, setOvEffect] = useState<"ALLOW" | "DENY">("ALLOW");
  const [ovReason, setOvReason] = useState("");
  const [ovExpiresAt, setOvExpiresAt] = useState("");
  const [ovConfirmed, setOvConfirmed] = useState(false);
  const [ovSubmitting, setOvSubmitting] = useState(false);
  const [ovError, setOvError] = useState<SanitizedCatalogError | null>(null);
  const [ovOutcome, setOvOutcome] = useState<{
    httpStatus: number;
    replayed: boolean;
    data: CatalogUpsertOverrideResponse;
  } | null>(null);
  const [ovIdemKey, setOvIdemKey] = useState(() => generateCatalogIdempotencyKey("sa06-ov"));
  const ovLockRef = useRef(false);

  // Revoke override by UUID (TD-SA06-001: no GET active override list endpoint)
  const [revokeOverrideId, setRevokeOverrideId] = useState("");
  const [revokeReason, setRevokeReason] = useState("");
  const [revokeConfirmed, setRevokeConfirmed] = useState(false);
  const [revokeSubmitting, setRevokeSubmitting] = useState(false);
  const [revokeError, setRevokeError] = useState<SanitizedCatalogError | null>(null);
  const revokeLockRef = useRef(false);

  // Dual approval queue
  const [approvals, setApprovals] = useState<CatalogApprovalItem[]>([]);
  const [approvalPage, setApprovalPage] = useState(1);
  const [approvalStatusFilter, setApprovalStatusFilter] = useState<string>("all");
  const [approvalsError, setApprovalsError] = useState<SanitizedCatalogError | null>(null);
  const [approvalsLoading, setApprovalsLoading] = useState(false);

  const [approvalDetail, setApprovalDetail] = useState<CatalogApprovalDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<SanitizedCatalogError | null>(null);
  const [decisionAction, setDecisionAction] = useState<PlatformApprovalAction>("APPROVE");
  const [decisionComment, setDecisionComment] = useState("");
  const [decisionConfirmed, setDecisionConfirmed] = useState(false);
  const [decisionSubmitting, setDecisionSubmitting] = useState(false);
  const [decisionError, setDecisionError] = useState<SanitizedCatalogError | null>(null);
  const [decisionIdemKey, setDecisionIdemKey] = useState(() =>
    generateCatalogIdempotencyKey("sa06-dec")
  );
  const decisionLockRef = useRef(false);
  const retryLockRef = useRef(false);
  const [retrySubmitting, setRetrySubmitting] = useState(false);

  // Entitlement audit log
  const [auditItems, setAuditItems] = useState<CatalogEntitlementAuditItem[]>([]);
  const [auditMeta, setAuditMeta] = useState<{
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  } | null>(null);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTenantFilter, setAuditTenantFilter] = useState("");
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<SanitizedCatalogError | null>(null);

  const loadCoreCatalog = useCallback(async () => {
    if (!canReadCatalog) return;
    setLoading(true);
    setCatalogError(null);
    setPartialWarnings([]);

    const [modsRes, featsRes, plansRes, cmpRes, orgsRes] = await Promise.allSettled([
      platformCatalogApi.listModules(),
      platformCatalogApi.listFeatures(),
      canReadPlans ? billingApi.listPlans() : Promise.resolve(null),
      canReadPlans ? platformCatalogApi.listPlansCompare() : Promise.resolve(null),
      canReadOrgs ? platformService.listOrganizationsPaginated({ page: 1, limit: 100 }) : Promise.resolve(null),
    ]);

    const warnings: string[] = [];

    if (modsRes.status === "fulfilled") {
      setModules(modsRes.value.data.items);
    } else {
      setCatalogError(sanitizeCatalogError(modsRes.reason, "Unable to load platform modules."));
    }

    if (featsRes.status === "fulfilled") {
      setFeatures(featsRes.value.data.items);
    } else if (modsRes.status === "fulfilled") {
      setCatalogError(sanitizeCatalogError(featsRes.reason, "Unable to load platform features."));
    }

    if (canReadPlans) {
      if (plansRes.status === "fulfilled" && plansRes.value) {
        setPlans(plansRes.value.data);
      } else if (plansRes.status === "rejected") {
        warnings.push("Plan catalogue unavailable; plan associations hidden.");
      }
      if (cmpRes.status === "fulfilled" && cmpRes.value) {
        setComparePlans(cmpRes.value.data.plans);
      } else if (cmpRes.status === "rejected") {
        warnings.push("Plan comparison unavailable; active plan-feature mappings hidden.");
      }
    }

    if (canReadOrgs) {
      if (orgsRes.status === "fulfilled" && orgsRes.value) {
        const list = orgsRes.value.data;
        setOrgs(list);
        setSelectedTenantId((prev) => prev || list[0]?.id || "");
      } else if (orgsRes.status === "rejected") {
        warnings.push("Organizations list unavailable; paste a tenant UUID manually if needed.");
      }
    }

    setPartialWarnings(warnings);
    setLastUpdatedAt(new Date().toISOString());
    setLoading(false);
  }, [canReadCatalog, canReadPlans, canReadOrgs]);

  const loadApprovals = useCallback(async () => {
    if (!canReadApprovals) return;
    setApprovalsLoading(true);
    setApprovalsError(null);
    try {
      const res = await platformCatalogApi.listApprovals({
        page: approvalPage,
        limit: 50,
        status: approvalStatusFilter,
      });
      setApprovals(res.data.items.filter((a) => a.category === "FEATURE_OVERRIDE"));
    } catch (err) {
      setApprovalsError(sanitizeCatalogError(err, "Unable to load FEATURE_OVERRIDE approval queue."));
    } finally {
      setApprovalsLoading(false);
    }
  }, [canReadApprovals, approvalPage, approvalStatusFilter]);

  const loadAudit = useCallback(async () => {
    if (!canReadAudit) return;
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await platformCatalogApi.listEntitlementAudit({
        page: auditPage,
        limit: 25,
        tenantId: auditTenantFilter.trim() || undefined,
      });
      setAuditItems(res.data.items);
      setAuditMeta(res.data.meta);
    } catch (err) {
      setAuditError(sanitizeCatalogError(err, "Unable to load entitlement audit history."));
    } finally {
      setAuditLoading(false);
    }
  }, [canReadAudit, auditPage, auditTenantFilter]);

  useEffect(() => {
    const id = queueMicrotask(() => {
      void loadCoreCatalog();
    });
    return () => {
      void id;
    };
  }, [loadCoreCatalog]);

  useEffect(() => {
    if (activeTab === "overrides" && canReadApprovals) {
      queueMicrotask(() => {
        void loadApprovals();
      });
    }
  }, [activeTab, canReadApprovals, loadApprovals]);

  useEffect(() => {
    if (activeTab === "audit" && canReadAudit) {
      queueMicrotask(() => {
        void loadAudit();
      });
    }
  }, [activeTab, canReadAudit, loadAudit]);

  const categories = useMemo(
    () => Array.from(new Set(modules.map((m) => m.category))).sort(),
    [modules]
  );

  // Plan associations per feature ID (note TD-SA06-002: compare `includedFeatureKeys` stores feature IDs)
  const planIdsByFeatureId = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const p of comparePlans) {
      for (const featRef of p.includedFeatureKeys) {
        const list = map.get(featRef) ?? [];
        if (!list.includes(p.id)) list.push(p.id);
        map.set(featRef, list);
      }
    }
    return map;
  }, [comparePlans]);

  const planIdsByModuleId = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const p of plans) {
      for (const mid of p.includedModuleIds) {
        const list = map.get(mid) ?? [];
        if (!list.includes(p.id)) list.push(p.id);
        map.set(mid, list);
      }
    }
    return map;
  }, [plans]);

  const filteredModules = useMemo(() => {
    const q = modSearch.trim().toLowerCase();
    return modules.filter((m) => {
      if (modCategory !== "all" && m.category !== modCategory) return false;
      if (modActiveFilter === "active" && !m.isActive) return false;
      if (modActiveFilter === "inactive" && m.isActive) return false;
      if (modCoreFilter === "core" && !m.isCore) return false;
      if (modCoreFilter === "non_core" && m.isCore) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.code.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        (m.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [modules, modSearch, modCategory, modActiveFilter, modCoreFilter]);

  const filteredFeatures = useMemo(() => {
    const q = featSearch.trim().toLowerCase();
    return features.filter((f) => {
      if (featStatusFilter !== "all" && f.status !== featStatusFilter) return false;
      if (featApprovalFilter === "required" && !f.requiresApprovalForOverride) return false;
      if (featApprovalFilter === "standard" && f.requiresApprovalForOverride) return false;
      if (!q) return true;
      return (
        f.id.toLowerCase().includes(q) ||
        f.key.toLowerCase().includes(q) ||
        f.name.toLowerCase().includes(q) ||
        (f.moduleId ?? "").toLowerCase().includes(q) ||
        (f.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [features, featSearch, featStatusFilter, featApprovalFilter]);

  const totalPlanFeatureLinks = useMemo(
    () => comparePlans.reduce((sum, p) => sum + p.includedFeatureKeys.length, 0),
    [comparePlans]
  );

  // Module toggle handler
  const handleConfirmToggleModule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!toggleTarget || toggleLockRef.current || !toggleConfirmed) return;
    setToggleError(null);
    toggleLockRef.current = true;
    setToggleSubmitting(true);
    try {
      const nextState = !toggleTarget.isActive;
      await platformCatalogApi.toggleModuleStatus(toggleTarget.id, {
        isActive: nextState,
        reason: toggleReason.trim(),
      });
      setActionSuccess(
        `Module "${toggleTarget.id}" ${nextState ? "activated" : "deactivated"} globally. All active tenant caches invalidated.`
      );
      setToggleTarget(null);
      setToggleReason("");
      setToggleConfirmed(false);
      await loadCoreCatalog();
    } catch (err) {
      setToggleError(sanitizeCatalogError(err, "Unable to toggle module availability."));
    } finally {
      toggleLockRef.current = false;
      setToggleSubmitting(false);
    }
  };

  // Register feature handler
  const handleRegisterFeature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (regLockRef.current) return;
    setRegError(null);
    const idErr = validateFeatureIdInput(newFeatId);
    if (idErr) {
      setRegError({
        title: "Validation Error",
        message: idErr,
        statusCode: 0,
        code: "VALIDATION_ERROR",
        reasonCode: null,
        isCsrfError: false,
        isAuthExpired: false,
        isPermissionDenied: false,
        isConflict: false,
        isNotFound: false,
        isValidationError: true,
        isRateLimited: false,
        isUncertainOutcome: false,
        retryAfterSeconds: null,
      });
      return;
    }

    regLockRef.current = true;
    setRegSubmitting(true);
    try {
      const deps = Array.from(
        new Set(newFeatDeps.split(",").map((s) => s.trim()).filter(Boolean))
      );
      const limit = newFeatLimit.trim() ? Number(newFeatLimit.trim()) : null;
      await platformCatalogApi.registerFeature({
        id: newFeatId.trim(),
        key: newFeatKey.trim(),
        name: newFeatName.trim(),
        ...(newFeatModuleId.trim() ? { moduleId: newFeatModuleId.trim() } : {}),
        ...(newFeatDesc.trim() ? { description: newFeatDesc.trim() } : {}),
        status: newFeatStatus,
        requiresApprovalForOverride: newFeatApproval,
        dependsOnFeatureKeys: deps,
        defaultUsageLimit: limit,
      });
      setActionSuccess(`Registered feature "${newFeatId.trim()}" (${newFeatKey.trim()}).`);
      setShowRegisterFeature(false);
      setNewFeatId("");
      setNewFeatKey("");
      setNewFeatName("");
      setNewFeatModuleId("");
      setNewFeatDesc("");
      setNewFeatDeps("");
      setNewFeatLimit("");
      setNewFeatApproval(false);
      await loadCoreCatalog();
    } catch (err) {
      setRegError(sanitizeCatalogError(err, "Unable to register feature."));
    } finally {
      regLockRef.current = false;
      setRegSubmitting(false);
    }
  };

  // Open edit feature modal
  const openEditFeature = (feat: CatalogFeatureDto) => {
    setEditFeatureTarget(feat);
    setEditFeatName(feat.name);
    setEditFeatModuleId(feat.moduleId ?? "");
    setEditFeatDesc(feat.description ?? "");
    setEditFeatStatus(feat.status);
    setEditFeatApproval(feat.requiresApprovalForOverride);
    setEditFeatDeps(feat.dependsOnFeatureKeys.join(", "));
    setEditFeatLimit(feat.defaultUsageLimit === null ? "" : String(feat.defaultUsageLimit));
    setEditFeatConfirmed(false);
    setEditFeatError(null);
  };

  const handleSaveFeatureEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editFeatureTarget || editFeatLockRef.current || !editFeatConfirmed) return;
    setEditFeatError(null);
    editFeatLockRef.current = true;
    setEditFeatSubmitting(true);
    try {
      const deps = Array.from(
        new Set(editFeatDeps.split(",").map((s) => s.trim()).filter(Boolean))
      );
      const limit = editFeatLimit.trim() ? Number(editFeatLimit.trim()) : null;
      await platformCatalogApi.updateFeature(editFeatureTarget.id, {
        name: editFeatName.trim(),
        moduleId: editFeatModuleId.trim() || null,
        description: editFeatDesc.trim() || null,
        status: editFeatStatus,
        requiresApprovalForOverride: editFeatApproval,
        dependsOnFeatureKeys: deps,
        defaultUsageLimit: limit,
      });
      setActionSuccess(
        `Updated feature "${editFeatureTarget.id}" globally. Affected tenant caches invalidated.`
      );
      setEditFeatureTarget(null);
      await loadCoreCatalog();
    } catch (err) {
      setEditFeatError(sanitizeCatalogError(err, "Unable to update feature."));
    } finally {
      editFeatLockRef.current = false;
      setEditFeatSubmitting(false);
    }
  };

  // Sync canonical catalog
  const handleConfirmSync = async () => {
    if (syncLockRef.current || !syncConfirmed) return;
    setSyncError(null);
    setSyncResult(null);
    syncLockRef.current = true;
    setSyncSubmitting(true);
    try {
      const res = await platformCatalogApi.syncCanonicalCatalog();
      setSyncResult(res.data);
      setActionSuccess(
        `Canonical sync complete: ${res.data.modulesInserted} modules, ${res.data.featuresInserted} features, ${res.data.planMappingsInserted} plan mappings inserted.`
      );
      await loadCoreCatalog();
    } catch (err) {
      setSyncError(sanitizeCatalogError(err, "Canonical catalog sync failed."));
    } finally {
      syncLockRef.current = false;
      setSyncSubmitting(false);
    }
  };

  // Single-target evaluator
  const handleEvaluateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (evalLockRef.current || !selectedTenantId.trim() || !evalTargetValue.trim()) return;
    setEvalError(null);
    setEvalResult(null);
    evalLockRef.current = true;
    setEvalSubmitting(true);
    try {
      const payload =
        evalTargetType === "moduleId"
          ? { moduleId: evalTargetValue.trim() }
          : evalTargetType === "featureId"
            ? { featureId: evalTargetValue.trim() }
            : { featureKey: evalTargetValue.trim() };
      const res = await platformCatalogApi.evaluateTenantEntitlement(
        selectedTenantId.trim(),
        payload
      );
      setEvalResult(res.data);
    } catch (err) {
      setEvalError(sanitizeCatalogError(err, "Entitlement evaluation failed."));
    } finally {
      evalLockRef.current = false;
      setEvalSubmitting(false);
    }
  };

  // Upsert override (immediate 201 vs dual-approval 202)
  const handleSubmitOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ovLockRef.current || !ovConfirmed || !selectedTenantId.trim()) return;
    setOvError(null);
    setOvOutcome(null);
    ovLockRef.current = true;
    setOvSubmitting(true);
    try {
      const expiresIso = ovExpiresAt.trim()
        ? new Date(ovExpiresAt.trim()).toISOString()
        : null;
      const result = await platformCatalogApi.upsertTenantOverride(
        selectedTenantId.trim(),
        {
          targetType: ovTargetType,
          targetKey: ovTargetKey.trim(),
          effect: ovEffect,
          reason: ovReason.trim(),
          ...(expiresIso ? { expiresAt: expiresIso } : {}),
        },
        { idempotencyKey: ovIdemKey }
      );
      setOvOutcome({
        httpStatus: result.httpStatus,
        replayed: result.idempotencyReplayed,
        data: result.response.data,
      });
      setOvIdemKey(generateCatalogIdempotencyKey("sa06-ov"));
      setOvConfirmed(false);
      if (canReadApprovals) await loadApprovals();
      if (canReadAudit) await loadAudit();
    } catch (err) {
      setOvError(sanitizeCatalogError(err, "Override request failed."));
    } finally {
      ovLockRef.current = false;
      setOvSubmitting(false);
    }
  };

  // Revoke override by UUID
  const handleRevokeOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (revokeLockRef.current || !revokeConfirmed) return;
    setRevokeError(null);
    revokeLockRef.current = true;
    setRevokeSubmitting(true);
    try {
      await platformCatalogApi.revokeTenantOverride(
        selectedTenantId.trim(),
        revokeOverrideId.trim(),
        revokeReason.trim()
      );
      setActionSuccess(`Revoked entitlement override "${revokeOverrideId.trim()}".`);
      setRevokeOverrideId("");
      setRevokeReason("");
      setRevokeConfirmed(false);
      if (canReadAudit) await loadAudit();
    } catch (err) {
      setRevokeError(sanitizeCatalogError(err, "Override revocation failed."));
    } finally {
      revokeLockRef.current = false;
      setRevokeSubmitting(false);
    }
  };

  // Open approval detail modal
  const openApprovalDetail = async (approvalId: string) => {
    setDetailLoading(true);
    setDetailError(null);
    setDecisionError(null);
    setDecisionComment("");
    setDecisionConfirmed(false);
    setDecisionAction("APPROVE");
    setDecisionIdemKey(generateCatalogIdempotencyKey("sa06-dec"));
    try {
      const res = await platformCatalogApi.getApprovalDetail(approvalId);
      setApprovalDetail(res.data);
    } catch (err) {
      setDetailError(sanitizeCatalogError(err, "Unable to load approval detail."));
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSubmitDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approvalDetail || decisionLockRef.current || !decisionConfirmed) return;
    setDecisionError(null);
    decisionLockRef.current = true;
    setDecisionSubmitting(true);
    try {
      const res = await platformCatalogApi.decideApproval(
        approvalDetail.approval.id,
        {
          action: decisionAction,
          comment: decisionComment.trim(),
        },
        { idempotencyKey: decisionIdemKey }
      );
      setActionSuccess(
        `Decision "${decisionAction}" recorded (status: ${res.response.data.approval.status}, execution: ${res.response.data.executionStatus}).`
      );
      setDecisionIdemKey(generateCatalogIdempotencyKey("sa06-dec"));
      setDecisionComment("");
      setDecisionConfirmed(false);
      await openApprovalDetail(approvalDetail.approval.id);
      await loadApprovals();
      if (canReadAudit) await loadAudit();
    } catch (err) {
      setDecisionError(sanitizeCatalogError(err, "Approval decision rejected."));
    } finally {
      decisionLockRef.current = false;
      setDecisionSubmitting(false);
    }
  };

  const handleRetryExecution = async (approvalId: string) => {
    if (retryLockRef.current) return;
    setDecisionError(null);
    retryLockRef.current = true;
    setRetrySubmitting(true);
    try {
      const res = await platformCatalogApi.retryApprovalExecution(approvalId);
      setActionSuccess(
        `Retry execution result: ${res.data.executionStatus}${res.data.overrideId ? ` (override ${res.data.overrideId})` : ""}.`
      );
      await openApprovalDetail(approvalId);
      await loadApprovals();
    } catch (err) {
      setDecisionError(sanitizeCatalogError(err, "Execution retry rejected."));
    } finally {
      retryLockRef.current = false;
      setRetrySubmitting(false);
    }
  };

  const detailEligibility = useMemo(() => {
    if (!approvalDetail) return null;
    return evaluateFeatureOverrideUiEligibility({
      approval: approvalDetail.approval,
      decisions: approvalDetail.decisions,
      actorUserId: user?.id,
      canDecidePermission: canDecideApprovals,
    });
  }, [approvalDetail, user?.id, canDecideApprovals]);

  if (!canReadCatalog) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Feature Catalogue & Entitlements"
          description="Live backend platform modules, features, plan associations, and tenant override governance."
        />
        <div role="alert" className="p-6 rounded-xl border border-border bg-card flex items-start gap-3">
          <Lock className="w-5 h-5 text-muted-foreground shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1 text-xs">
            <h2 className="text-sm font-bold text-foreground">Access Restricted</h2>
            <p className="text-muted-foreground">
              Viewing the platform module and feature registry requires <code className="font-mono">modules.registry.read</code>.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Modules, Features & Entitlements"
        description="Live backend catalog of platform modules, feature flags, plan-feature mappings, tenant overrides, and dual-approval governance."
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadCoreCatalog()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
              {loading ? "Refreshing…" : "Refresh"}
            </button>
            {canManageCatalog && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setSyncResult(null);
                    setSyncError(null);
                    setSyncConfirmed(false);
                    setShowSyncModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold hover:bg-muted cursor-pointer"
                >
                  <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
                  Sync Canonical Catalog
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRegError(null);
                    setShowRegisterFeature(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Register Feature
                </button>
              </>
            )}
          </div>
        }
      />

      {lastUpdatedAt && (
        <p className="text-[11px] font-mono text-muted-foreground">
          Server snapshot refreshed {formatDate(lastUpdatedAt, true)} • No fixture fallback in API mode
        </p>
      )}

      {actionSuccess && (
        <AlertBanner
          variant="info"
          title="Server Confirmed Action"
          action={
            <button
              type="button"
              onClick={() => setActionSuccess(null)}
              className="text-xs font-semibold underline cursor-pointer"
            >
              Dismiss
            </button>
          }
        >
          {actionSuccess}
        </AlertBanner>
      )}

      <CatalogErrorBanner error={catalogError} onRefreshState={() => void loadCoreCatalog()} />

      {partialWarnings.length > 0 && (
        <AlertBanner variant="warning" title="Partial Enrichment Unavailable">
          <ul className="list-disc list-inside text-xs space-y-0.5">
            {partialWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </AlertBanner>
      )}

      {/* Live Summary Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Platform Modules"
          value={modules.length}
          subtitle={`${modules.filter((m) => m.isActive).length} active • ${modules.filter((m) => !m.isActive).length} inactive`}
          icon={<Layers className="w-4 h-4" aria-hidden="true" />}
        />
        <StatCard
          title="Platform Features"
          value={features.length}
          subtitle={`${features.filter((f) => f.status === "ACTIVE").length} active • ${features.filter((f) => f.requiresApprovalForOverride).length} approval-gated`}
          icon={<Sparkles className="w-4 h-4" aria-hidden="true" />}
        />
        <StatCard
          title="Active Plans (Live)"
          value={plans.filter((p) => p.isActive).length}
          subtitle={`Of ${plans.length} returned by /plans`}
          icon={<ShieldCheck className="w-4 h-4" aria-hidden="true" />}
        />
        <StatCard
          title="Plan-Feature Links"
          value={comparePlans.length > 0 ? totalPlanFeatureLinks : "—"}
          subtitle={comparePlans.length > 0 ? "From /plans/compare (ACTIVE plans)" : "Requires billing.subscriptions.read"}
          icon={<GitBranch className="w-4 h-4" aria-hidden="true" />}
        />
      </div>

      <Tabs
        tabs={[
          { id: "modules", label: `Modules (${modules.length})`, icon: <Layers className="w-3.5 h-3.5" /> },
          { id: "features", label: `Features (${features.length})`, icon: <Sparkles className="w-3.5 h-3.5" /> },
          { id: "matrix", label: "Plan-Feature Matrix", icon: <GitBranch className="w-3.5 h-3.5" /> },
          { id: "overrides", label: "Tenant Overrides & Dual Approval", icon: <ShieldAlert className="w-3.5 h-3.5" /> },
          { id: "audit", label: "Entitlement Audit Log", icon: <History className="w-3.5 h-3.5" /> },
        ]}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as CatalogTabId)}
      />

      {/* ── TAB 1: MODULES CATALOGUE ── */}
      {activeTab === "modules" && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-card border border-border flex flex-col lg:flex-row gap-3 text-xs">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                type="search"
                value={modSearch}
                onChange={(e) => setModSearch(e.target.value)}
                placeholder="Search modules by ID, code, name, or category..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-border bg-background"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter modules by category"
                value={modCategory}
                onChange={(e) => setModCategory(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-border bg-background"
              >
                <option value="all">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {formatEnumTitle(cat)}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter modules by active status"
                value={modActiveFilter}
                onChange={(e) => setModActiveFilter(e.target.value as "all" | "active" | "inactive")}
                className="px-2.5 py-2 rounded-lg border border-border bg-background"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active Only</option>
                <option value="inactive">Inactive Only</option>
              </select>
              <select
                aria-label="Filter modules by core flag"
                value={modCoreFilter}
                onChange={(e) => setModCoreFilter(e.target.value as "all" | "core" | "non_core")}
                className="px-2.5 py-2 rounded-lg border border-border bg-background"
              >
                <option value="all">All Tiers</option>
                <option value="core">Core Only</option>
                <option value="non_core">Non-Core Only</option>
              </select>
            </div>
          </div>

          <p className="text-[11px] text-muted-foreground">
            Showing {filteredModules.length} of {modules.length} persisted modules (server returns unpaginated list; client-side filtering applied).
          </p>

          {filteredModules.length === 0 ? (
            <EmptyState
              icon={<Layers className="w-8 h-8 text-muted-foreground" />}
              title="No Modules Found"
              description={
                modules.length === 0
                  ? "No module rows are currently persisted in platform_modules."
                  : "No modules match your search or filters."
              }
            />
          ) : (
            <div className="bg-card border border-border rounded-xl overflow-hidden">
              <div className="overflow-x-auto max-h-[560px]">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 bg-card z-10 border-b border-border text-left text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-4 py-2.5 font-semibold">Module</th>
                      <th scope="col" className="px-4 py-2.5 font-semibold">Category</th>
                      <th scope="col" className="px-4 py-2.5 font-semibold">Deps</th>
                      <th scope="col" className="px-4 py-2.5 font-semibold">Plans</th>
                      <th scope="col" className="px-4 py-2.5 font-semibold">Status</th>
                      <th scope="col" className="px-4 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredModules.map((mod) => {
                      const linkedPlans = planIdsByModuleId.get(mod.id) ?? [];
                      return (
                        <tr key={mod.id} className="hover:bg-muted/20">
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-foreground">{mod.name}</span>
                              {mod.isCore && (
                                <Badge variant="info" size="sm">Core</Badge>
                              )}
                            </div>
                            <span className="font-mono text-[10px] text-muted-foreground block">
                              {mod.id} • {mod.code}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-muted-foreground">
                            {formatEnumTitle(mod.category)}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px]">
                            {mod.dependsOnModuleIds.length}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px]">
                            {canReadPlans ? linkedPlans.length : "—"}
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge variant={mod.isActive ? "success" : "error"} size="sm" dot>
                              {mod.isActive ? "Active" : "Inactive"}
                            </Badge>
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => setInspectedModule(mod)}
                              className="px-2.5 py-1 rounded border border-border text-[11px] font-semibold hover:bg-muted cursor-pointer"
                            >
                              Details
                            </button>
                            {canToggleFeatures && (
                              <button
                                type="button"
                                onClick={() => {
                                  setToggleTarget(mod);
                                  setToggleReason("");
                                  setToggleConfirmed(false);
                                  setToggleError(null);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border text-[11px] font-semibold hover:bg-muted cursor-pointer"
                              >
                                <Power className="w-3 h-3" aria-hidden="true" />
                                {mod.isActive ? "Deactivate" : "Activate"}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── TAB 2: FEATURES CATALOGUE ── */}
      {activeTab === "features" && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-card border border-border flex flex-col lg:flex-row gap-3 text-xs">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                type="search"
                value={featSearch}
                onChange={(e) => setFeatSearch(e.target.value)}
                placeholder="Search features by ID, key, name, or module..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-border bg-background"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter features by status"
                value={featStatusFilter}
                onChange={(e) => setFeatStatusFilter(e.target.value as "all" | PlatformFeatureStatus)}
                className="px-2.5 py-2 rounded-lg border border-border bg-background"
              >
                <option value="all">All Statuses</option>
                {PLATFORM_FEATURE_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter features by approval requirement"
                value={featApprovalFilter}
                onChange={(e) => setFeatApprovalFilter(e.target.value as "all" | "required" | "standard")}
                className="px-2.5 py-2 rounded-lg border border-border bg-background"
              >
                <option value="all">All Override Policies</option>
                <option value="required">Dual Approval Required</option>
                <option value="standard">Direct Override Eligible</option>
              </select>
            </div>
          </div>

          {filteredFeatures.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="w-8 h-8 text-muted-foreground" />}
              title="No Features Found"
              description="No persisted platform features match your current filter."
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredFeatures.map((feat) => {
                const linkedPlans = planIdsByFeatureId.get(feat.id) ?? [];
                return (
                  <article
                    key={feat.id}
                    className="p-4 rounded-xl border border-border bg-card space-y-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-bold text-sm text-foreground">{feat.name}</h3>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          {feat.id} • {feat.key}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                        <Badge
                          variant={
                            feat.status === "ACTIVE"
                              ? "success"
                              : feat.status === "BETA"
                                ? "info"
                                : feat.status === "DEPRECATED"
                                  ? "error"
                                  : "warning"
                          }
                          size="sm"
                        >
                          {feat.status}
                        </Badge>
                        {feat.requiresApprovalForOverride && (
                          <Badge variant="warning" size="sm">
                            Dual Approval
                          </Badge>
                        )}
                      </div>
                    </div>

                    {feat.description && (
                      <p className="text-muted-foreground leading-relaxed">{feat.description}</p>
                    )}

                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border/60 text-[11px]">
                      <div>
                        <span className="text-muted-foreground block">Associated Module</span>
                        <span className="font-mono">{feat.moduleId ?? "None"}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block">Default Usage Limit</span>
                        <span className="font-mono">
                          {feat.defaultUsageLimit === null ? "Uncapped" : feat.defaultUsageLimit}
                        </span>
                      </div>
                      <div className="col-span-2">
                        <span className="text-muted-foreground block">Dependencies</span>
                        <span className="font-mono">
                          {feat.dependsOnFeatureKeys.length > 0
                            ? feat.dependsOnFeatureKeys.join(", ")
                            : "None"}
                        </span>
                      </div>
                      <div className="col-span-2">
                        <span className="text-muted-foreground block">
                          Included in Active Plans (from /plans/compare)
                        </span>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {!canReadPlans ? (
                            <span className="text-muted-foreground">Requires billing.subscriptions.read</span>
                          ) : linkedPlans.length === 0 ? (
                            <span className="text-muted-foreground">Not included in any ACTIVE plan</span>
                          ) : (
                            linkedPlans.map((pid) => (
                              <Link
                                key={pid}
                                href={`/subscriptions/plans/${encodeURIComponent(pid)}`}
                                className="px-1.5 py-0.5 rounded bg-muted font-mono text-[10px] hover:underline"
                              >
                                {pid}
                              </Link>
                            ))
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/60">
                      <button
                        type="button"
                        onClick={() => setInspectedFeature(feat)}
                        className="px-2.5 py-1 rounded border border-border font-semibold hover:bg-muted cursor-pointer"
                      >
                        Details
                      </button>
                      {canToggleFeatures && (
                        <button
                          type="button"
                          onClick={() => openEditFeature(feat)}
                          className="px-2.5 py-1 rounded bg-primary text-primary-foreground font-semibold hover:bg-primary/90 cursor-pointer"
                        >
                          Edit / Status
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── TAB 3: PLAN-FEATURE MATRIX ── */}
      {activeTab === "matrix" && (
        <div className="space-y-4 text-xs">
          {!canReadPlans ? (
            <div role="alert" className="p-5 rounded-xl border border-border bg-card flex items-center gap-2 text-muted-foreground">
              <Lock className="w-4 h-4" aria-hidden="true" />
              <span>Plan-feature matrix requires <code className="font-mono">billing.subscriptions.read</code>.</span>
            </div>
          ) : (
            <>
              <AlertBanner variant="info" title="Live Active Plan Comparison">
                Data sourced from <code className="font-mono">GET /api/platform/v1/plans/compare</code> (returns <code className="font-mono">ACTIVE</code> plans only). Note backend limitation <code className="font-mono">TD-SA06-002</code>: <code className="font-mono">includedFeatureKeys</code> returns feature IDs (e.g. <code className="font-mono">feat_sis</code>). Non-active plans can be inspected in <Link href="/subscriptions/plans" className="underline font-semibold">Plan Catalogue</Link>.
              </AlertBanner>
              <div className="bg-card border border-border rounded-xl overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-muted/30 border-b border-border text-left">
                      <th scope="col" className="px-3 py-2.5 font-semibold sticky left-0 bg-muted/30">
                        Feature
                      </th>
                      {comparePlans.map((p) => (
                        <th key={p.id} scope="col" className="px-3 py-2.5 font-semibold text-center whitespace-nowrap">
                          <Link
                            href={`/subscriptions/plans/${encodeURIComponent(p.id)}`}
                            className="hover:underline block text-foreground"
                          >
                            {p.name}
                          </Link>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {p.id} ({p.currency})
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {features.map((feat) => (
                      <tr key={feat.id}>
                        <td className="px-3 py-2 sticky left-0 bg-card">
                          <span className="font-semibold block">{feat.name}</span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {feat.id} • {feat.status}
                          </span>
                        </td>
                        {comparePlans.map((p) => {
                          const included =
                            p.includedFeatureKeys.includes(feat.id) ||
                            p.includedFeatureKeys.includes(feat.key);
                          return (
                            <td key={p.id} className="px-3 py-2 text-center">
                              {included ? (
                                <CheckCircle2
                                  className="w-4 h-4 text-emerald-600 mx-auto"
                                  aria-label={`Included in ${p.id}`}
                                />
                              ) : (
                                <span className="text-muted-foreground/50">—</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* ── TAB 4: TENANT OVERRIDES & DUAL APPROVAL ── */}
      {activeTab === "overrides" && (
        <div className="space-y-5 text-xs">
          {/* Tenant selector */}
          <section className="p-4 rounded-xl bg-card border border-border space-y-2">
            <label className="font-semibold block">Target Organization / Tenant UUID</label>
            <div className="flex flex-col sm:flex-row gap-2">
              {orgs.length > 0 && (
                <select
                  aria-label="Select organization"
                  value={selectedTenantId}
                  onChange={(e) => setSelectedTenantId(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-border bg-background sm:w-80"
                >
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({o.slug})
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={selectedTenantId}
                onChange={(e) => setSelectedTenantId(e.target.value)}
                placeholder="Paste tenant UUID..."
                className="flex-1 px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Read-only evaluator */}
            <section className="p-5 rounded-xl bg-card border border-border space-y-3">
              <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-primary" aria-hidden="true" />
                Evaluate Tenant Effective Entitlement
              </h3>
              <form onSubmit={handleEvaluateTenant} className="space-y-3">
                <div className="flex gap-2">
                  <select
                    aria-label="Evaluate target kind"
                    value={evalTargetType}
                    onChange={(e) => setEvalTargetType(e.target.value as "featureKey" | "featureId" | "moduleId")}
                    className="px-2.5 py-2 rounded-lg border border-border bg-background"
                  >
                    <option value="featureKey">Feature Key</option>
                    <option value="featureId">Feature ID</option>
                    <option value="moduleId">Module ID</option>
                  </select>
                  <input
                    type="text"
                    value={evalTargetValue}
                    onChange={(e) => setEvalTargetValue(e.target.value)}
                    placeholder="e.g. enableCbt or mod_finance"
                    required
                    className="flex-1 px-3 py-2 rounded-lg border border-border bg-background font-mono"
                  />
                </div>
                <button
                  type="submit"
                  disabled={evalSubmitting || !selectedTenantId.trim() || !evalTargetValue.trim()}
                  className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                >
                  {evalSubmitting ? "Evaluating…" : "Run Authoritative Check"}
                </button>
              </form>
              <CatalogErrorBanner error={evalError} onDismiss={() => setEvalError(null)} />
              {evalResult && (
                <div className="p-3.5 rounded-lg border border-border bg-muted/20 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold">
                      {evalResult.allowed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-600" aria-hidden="true" />
                      )}
                      {evalResult.allowed ? "ALLOWED" : "DENIED"}
                    </span>
                    <Badge variant={evalResult.allowed ? "success" : "error"} size="sm">
                      {evalResult.reasonCode}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground">{evalResult.explanation}</p>
                  <p className="font-mono text-[10px]">
                    Plan: {evalResult.planId ?? "None"} • Sub: {evalResult.subscriptionStatus} • Active Overrides: {evalResult.activeOverrides.length}
                  </p>
                </div>
              )}
            </section>

            {/* Request / Apply Override */}
            <section className="p-5 rounded-xl bg-card border border-border space-y-3">
              <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-500" aria-hidden="true" />
                Submit Tenant Entitlement Override
              </h3>
              {!canManageCatalog ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  <span>Requires <code className="font-mono">modules.registry.manage</code>.</span>
                </div>
              ) : (
                <form onSubmit={handleSubmitOverride} className="space-y-3">
                  <p className="text-[11px] text-muted-foreground">
                    Sensitive <code className="font-mono">ALLOW</code> overrides on features flagged <code className="font-mono">requiresApprovalForOverride</code> return HTTP <code className="font-mono">202 PENDING_APPROVAL</code> requiring 2 distinct eligible approvers (≥1 <code className="font-mono">platform_owner</code> or <code className="font-mono">super_admin</code>). Direct bypass is disabled server-side.
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      aria-label="Override target type"
                      value={ovTargetType}
                      onChange={(e) => setOvTargetType(e.target.value as "FEATURE" | "MODULE")}
                      className="px-2.5 py-2 rounded-lg border border-border bg-background"
                    >
                      <option value="FEATURE">FEATURE</option>
                      <option value="MODULE">MODULE</option>
                    </select>
                    <input
                      type="text"
                      value={ovTargetKey}
                      onChange={(e) => setOvTargetKey(e.target.value)}
                      placeholder={ovTargetType === "FEATURE" ? "enableCbt" : "mod_library"}
                      required
                      className="px-3 py-2 rounded-lg border border-border bg-background font-mono"
                    />
                    <select
                      aria-label="Override effect"
                      value={ovEffect}
                      onChange={(e) => setOvEffect(e.target.value as "ALLOW" | "DENY")}
                      className="px-2.5 py-2 rounded-lg border border-border bg-background"
                    >
                      <option value="ALLOW">ALLOW</option>
                      <option value="DENY">DENY</option>
                    </select>
                  </div>
                  <input
                    type="text"
                    value={ovReason}
                    onChange={(e) => setOvReason(e.target.value)}
                    minLength={3}
                    maxLength={500}
                    placeholder="Business justification (3–500 chars)..."
                    required
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                  />
                  <label className="block space-y-1">
                    <span className="text-[11px] text-muted-foreground">Optional Expiry (UTC local picker)</span>
                    <input
                      type="datetime-local"
                      value={ovExpiresAt}
                      onChange={(e) => setOvExpiresAt(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-border bg-background font-mono"
                    />
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ovConfirmed}
                      onChange={(e) => setOvConfirmed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span className="text-[11px]">
                      I confirm submitting this override with idempotency key <code className="font-mono">{ovIdemKey.slice(0, 20)}…</code>.
                    </span>
                  </label>
                  <button
                    type="submit"
                    disabled={ovSubmitting || !ovConfirmed || !selectedTenantId.trim() || !ovTargetKey.trim() || ovReason.trim().length < 3}
                    className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                  >
                    {ovSubmitting ? "Submitting…" : "Submit Override Request"}
                  </button>
                </form>
              )}

              <CatalogErrorBanner error={ovError} onDismiss={() => setOvError(null)} />

              {ovOutcome && (
                <AlertBanner
                  variant={ovOutcome.data.status === "APPLIED" ? "info" : "warning"}
                  title={
                    ovOutcome.data.status === "APPLIED"
                      ? `Override Applied (HTTP ${ovOutcome.httpStatus})`
                      : `Pending Dual Approval (HTTP ${ovOutcome.httpStatus})`
                  }
                >
                  <p>
                    {ovOutcome.data.status === "APPLIED"
                      ? `Override ID: ${ovOutcome.data.overrideId ?? "—"}`
                      : `Approval Request ID: ${ovOutcome.data.approval?.id ?? "—"} • Progress: ${ovOutcome.data.approval?.approvalsCount ?? 0} / ${ovOutcome.data.approval?.requiredApprovalsCount ?? 2} (oversight satisfied: ${String(ovOutcome.data.approval?.oversightSatisfied ?? false)}).`}
                    {ovOutcome.replayed ? " (Idempotent Replay)" : ""}
                  </p>
                </AlertBanner>
              )}
            </section>
          </div>

          {/* Revoke override by UUID (TD-SA06-001) */}
          {canManageCatalog && (
            <section className="p-5 rounded-xl bg-card border border-border space-y-3">
              <div>
                <h3 className="font-bold text-sm text-foreground">
                  Revoke Active Override by UUID
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  Calls <code className="font-mono">DELETE /api/platform/v1/tenants/:tenantId/entitlements/overrides/:id</code>. Because the backend does not expose a bulk active-override <code className="font-mono">GET</code> list (<code className="font-mono">TD-SA06-001</code>), copy the override UUID from the Entitlement Audit Log or Approval detail below.
                </p>
              </div>
              <form onSubmit={handleRevokeOverride} className="grid grid-cols-1 md:grid-cols-3 gap-2 items-end">
                <input
                  type="text"
                  value={revokeOverrideId}
                  onChange={(e) => setRevokeOverrideId(e.target.value)}
                  placeholder="Override UUID..."
                  required
                  className="px-3 py-2 rounded-lg border border-border bg-background font-mono"
                />
                <input
                  type="text"
                  value={revokeReason}
                  onChange={(e) => setRevokeReason(e.target.value)}
                  minLength={3}
                  maxLength={500}
                  placeholder="Revocation reason (3–500 chars)..."
                  required
                  className="px-3 py-2 rounded-lg border border-border bg-background"
                />
                <button
                  type="submit"
                  disabled={revokeSubmitting || !revokeConfirmed || !selectedTenantId.trim()}
                  className="px-4 py-2 rounded-lg bg-rose-600 text-white font-bold hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                >
                  {revokeSubmitting ? "Revoking…" : "Revoke Override"}
                </button>
              </form>
              <label className="inline-flex items-center gap-2 cursor-pointer text-[11px]">
                <input
                  type="checkbox"
                  checked={revokeConfirmed}
                  onChange={(e) => setRevokeConfirmed(e.target.checked)}
                />
                <span>I confirm revoking this tenant entitlement override immediately.</span>
              </label>
              <CatalogErrorBanner error={revokeError} onDismiss={() => setRevokeError(null)} />
            </section>
          )}

          {/* Dual-Approval FEATURE_OVERRIDE Queue */}
          <section className="p-5 rounded-xl bg-card border border-border space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm text-foreground">
                  FEATURE_OVERRIDE Dual-Approval Queue
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  Authoritative backend policy <code className="font-mono">feature_override_v1</code>: 2 distinct eligible approvers, ≥1 <code className="font-mono">platform_owner</code> or <code className="font-mono">super_admin</code>. Note <code className="font-mono">TD-SA06-004</code>: backend omits total count and rejects <code className="font-mono">category</code> query param, so filtering is applied per page of 50 approvals.
                </p>
              </div>
              {canReadApprovals && (
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Filter approval status"
                    value={approvalStatusFilter}
                    onChange={(e) => {
                      setApprovalStatusFilter(e.target.value);
                      setApprovalPage(1);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-border bg-background"
                  >
                    <option value="all">All Statuses</option>
                    {PLATFORM_APPROVAL_STATUSES.map((s) => (
                      <option key={s} value={s}>{formatEnumTitle(s)}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void loadApprovals()}
                    disabled={approvalsLoading}
                    className="px-2.5 py-1.5 rounded-lg border border-border font-semibold hover:bg-muted cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>
              )}
            </div>

            {!canReadApprovals ? (
              <div className="flex items-center gap-2 text-muted-foreground">
                <Lock className="w-4 h-4" aria-hidden="true" />
                <span>Viewing approvals requires <code className="font-mono">operations.approvals.read</code>.</span>
              </div>
            ) : (
              <>
                <CatalogErrorBanner error={approvalsError} onRefreshState={() => void loadApprovals()} />
                {approvalsLoading ? (
                  <p className="py-4 text-muted-foreground">Loading FEATURE_OVERRIDE approvals…</p>
                ) : approvals.length === 0 ? (
                  <p className="py-4 text-muted-foreground border border-dashed border-border rounded-lg text-center">
                    No FEATURE_OVERRIDE approval requests on page {approvalPage}.
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-border rounded-lg">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-muted/30 border-b border-border text-left text-muted-foreground">
                          <th scope="col" className="px-3 py-2 font-semibold">Request</th>
                          <th scope="col" className="px-3 py-2 font-semibold">Status / Execution</th>
                          <th scope="col" className="px-3 py-2 font-semibold">Progress</th>
                          <th scope="col" className="px-3 py-2 font-semibold">Expires</th>
                          <th scope="col" className="px-3 py-2 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {approvals.map((app) => {
                          const isSelf = Boolean(user?.id && app.requestedBy.toLowerCase() === user.id.toLowerCase());
                          return (
                            <tr key={app.id}>
                              <td className="px-3 py-2">
                                <span className="font-semibold block">{app.title}</span>
                                <span className="font-mono text-[10px] text-muted-foreground block">
                                  {app.resourceId} • {app.id.slice(0, 8)}…
                                  {isSelf ? " • Requested by you" : ""}
                                </span>
                              </td>
                              <td className="px-3 py-2 space-y-1">
                                <div className="flex flex-wrap gap-1">
                                  <Badge
                                    variant={
                                      app.status === "APPROVED"
                                        ? "success"
                                        : app.status === "REJECTED" || app.status === "EXPIRED" || app.status === "CANCELLED"
                                          ? "error"
                                          : "warning"
                                    }
                                    size="sm"
                                  >
                                    {app.status}
                                  </Badge>
                                  <Badge variant="neutral" size="sm">
                                    {app.executionStatus}
                                  </Badge>
                                </div>
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px]">
                                {app.approvalsCount} / {app.requiredApprovalsCount}
                                <span className="block text-[10px] text-muted-foreground">
                                  Oversight: {app.oversightSatisfied ? "Satisfied" : "Needed"}
                                </span>
                              </td>
                              <td className="px-3 py-2 font-mono text-[10px] text-muted-foreground whitespace-nowrap">
                                {app.expiresAt ? formatDate(app.expiresAt, true) : "—"}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => void openApprovalDetail(app.id)}
                                  className="px-2.5 py-1 rounded border border-border font-semibold hover:bg-muted cursor-pointer"
                                >
                                  Inspect / Decide
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={approvalPage <= 1 || approvalsLoading}
                    onClick={() => setApprovalPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded border border-border disabled:opacity-50"
                  >
                    Prev Page
                  </button>
                  <span className="font-mono text-[11px]">Page {approvalPage} (total omitted by backend)</span>
                  <button
                    type="button"
                    disabled={approvalsLoading}
                    onClick={() => setApprovalPage((p) => p + 1)}
                    className="px-2.5 py-1 rounded border border-border disabled:opacity-50"
                  >
                    Next Page
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* ── TAB 5: ENTITLEMENT AUDIT LOG ── */}
      {activeTab === "audit" && (
        <div className="space-y-4 text-xs">
          {!canReadAudit ? (
            <div role="alert" className="p-5 rounded-xl border border-border bg-card flex items-center gap-2 text-muted-foreground">
              <Lock className="w-4 h-4" aria-hidden="true" />
              <span>Entitlement audit history requires <code className="font-mono">audit.logs.read</code>.</span>
            </div>
          ) : (
            <>
              <div className="p-4 rounded-xl bg-card border border-border flex flex-col sm:flex-row gap-2 items-center">
                <input
                  type="text"
                  value={auditTenantFilter}
                  onChange={(e) => {
                    setAuditTenantFilter(e.target.value);
                    setAuditPage(1);
                  }}
                  placeholder="Optional tenant UUID filter..."
                  className="flex-1 px-3 py-2 rounded-lg border border-border bg-background font-mono"
                />
                <button
                  type="button"
                  onClick={() => void loadAudit()}
                  disabled={auditLoading}
                  className="px-3 py-2 rounded-lg border border-border font-semibold hover:bg-muted cursor-pointer"
                >
                  {auditLoading ? "Loading…" : "Apply / Refresh"}
                </button>
                <Link
                  href={buildAuditLogsHref({
                    resourceType: "tenant_entitlement_override",
                    tenantId: auditTenantFilter.trim() || null,
                  })}
                  className="px-3 py-2 rounded-lg border border-border font-semibold text-primary hover:bg-muted whitespace-nowrap"
                >
                  Open Audit Logs
                </Link>
              </div>
              <CatalogErrorBanner error={auditError} onRefreshState={() => void loadAudit()} />
              {auditItems.length === 0 && !auditLoading ? (
                <EmptyState
                  icon={<History className="w-8 h-8 text-muted-foreground" />}
                  title="No Entitlement Audit Records"
                  description="No persisted entitlement audit events match the active filter."
                />
              ) : (
                <div className="bg-card border border-border rounded-xl overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-muted/30 border-b border-border text-left text-muted-foreground">
                        <th scope="col" className="px-3 py-2 font-semibold">Timestamp</th>
                        <th scope="col" className="px-3 py-2 font-semibold">Action</th>
                        <th scope="col" className="px-3 py-2 font-semibold">Target</th>
                        <th scope="col" className="px-3 py-2 font-semibold">Tenant</th>
                        <th scope="col" className="px-3 py-2 font-semibold">Reason / IDs</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {auditItems.map((row) => (
                        <tr key={row.id}>
                          <td className="px-3 py-2 font-mono text-[10px] text-muted-foreground whitespace-nowrap">
                            {formatDate(row.createdAt, true)}
                          </td>
                          <td className="px-3 py-2 font-semibold">{row.action}</td>
                          <td className="px-3 py-2 font-mono text-[11px]">
                            {row.targetType}:{row.targetKey}
                          </td>
                          <td className="px-3 py-2 font-mono text-[10px] text-muted-foreground">
                            {row.tenantId ? `${row.tenantId.slice(0, 8)}…` : "Global"}
                          </td>
                          <td className="px-3 py-2 text-[11px] text-muted-foreground">
                            <span>{row.reason ?? "—"}</span>
                            {row.approvalId && (
                              <span className="block font-mono text-[10px]">
                                approval: {row.approvalId}
                              </span>
                            )}
                            {typeof row.newValue?.overrideId === "string" && (
                              <span className="block font-mono text-[10px]">
                                overrideId: {row.newValue.overrideId}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {auditMeta && (
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-muted-foreground font-mono">
                    Total: {auditMeta.total} • Page {auditMeta.page} of {auditMeta.totalPages}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!auditMeta.hasPreviousPage || auditLoading}
                      onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded border border-border disabled:opacity-50"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={!auditMeta.hasNextPage || auditLoading}
                      onClick={() => setAuditPage((p) => p + 1)}
                      className="px-2.5 py-1 rounded border border-border disabled:opacity-50"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ── MODALS ── */}
      <Modal
        isOpen={Boolean(inspectedModule)}
        onClose={() => setInspectedModule(null)}
        size="lg"
        title={inspectedModule ? `Module: ${inspectedModule.name}` : "Module"}
        description={inspectedModule ? `${inspectedModule.id} • ${inspectedModule.code}` : ""}
      >
        {inspectedModule && (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-1.5">
              <Badge variant={inspectedModule.isActive ? "success" : "error"} size="sm">
                {inspectedModule.isActive ? "Active" : "Inactive"}
              </Badge>
              <Badge variant={inspectedModule.isCore ? "info" : "neutral"} size="sm">
                {inspectedModule.isCore ? "Core" : "Optional"}
              </Badge>
              <Badge variant="neutral" size="sm">
                {formatEnumTitle(inspectedModule.category)}
              </Badge>
            </div>
            <p className="text-muted-foreground">{inspectedModule.description ?? "No description."}</p>
            <div>
              <span className="font-semibold block mb-1">Dependencies</span>
              <span className="font-mono text-[11px]">
                {inspectedModule.dependsOnModuleIds.length > 0
                  ? inspectedModule.dependsOnModuleIds.join(", ")
                  : "None"}
              </span>
            </div>
            <div>
              <span className="font-semibold block mb-1">Included In Plans</span>
              <span className="font-mono text-[11px]">
                {(planIdsByModuleId.get(inspectedModule.id) ?? []).join(", ") || "None"}
              </span>
            </div>
            <div>
              <span className="font-semibold block mb-1">Sanitized Metadata</span>
              <pre className="p-3 rounded-lg bg-muted/40 border border-border overflow-x-auto text-[10px]">
                {JSON.stringify(inspectedModule.metadata, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(toggleTarget)}
        onClose={toggleSubmitting ? () => undefined : () => setToggleTarget(null)}
        size="md"
        title={
          toggleTarget
            ? `${toggleTarget.isActive ? "Deactivate" : "Activate"} Module: ${toggleTarget.name}`
            : "Toggle Module"
        }
        description="PATCH /api/platform/v1/modules/:moduleId/status • Invalidates all active tenant caches."
        footer={
          <>
            <button
              type="button"
              disabled={toggleSubmitting}
              onClick={() => setToggleTarget(null)}
              className="px-3.5 py-2 rounded-lg border border-border text-xs font-semibold hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="toggle-module-form"
              disabled={toggleSubmitting || !toggleConfirmed || toggleReason.trim().length < 3}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
            >
              {toggleSubmitting ? "Applying…" : "Confirm Toggle"}
            </button>
          </>
        }
      >
        {toggleTarget && (
          <form id="toggle-module-form" onSubmit={handleConfirmToggleModule} className="space-y-3 text-xs">
            <CatalogErrorBanner error={toggleError} onDismiss={() => setToggleError(null)} />
            <p>
              Transition <code className="font-mono font-bold">{toggleTarget.id}</code> from{" "}
              <strong>{toggleTarget.isActive ? "ACTIVE" : "INACTIVE"}</strong> to{" "}
              <strong>{toggleTarget.isActive ? "INACTIVE" : "ACTIVE"}</strong>?
            </p>
            <input
              type="text"
              value={toggleReason}
              onChange={(e) => setToggleReason(e.target.value)}
              minLength={3}
              maxLength={500}
              required
              placeholder="Reason for global availability change..."
              className="w-full px-3 py-2 rounded-lg border border-border bg-background"
            />
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={toggleConfirmed}
                onChange={(e) => setToggleConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span>I understand this immediately affects all active tenants globally.</span>
            </label>
          </form>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(inspectedFeature)}
        onClose={() => setInspectedFeature(null)}
        size="md"
        title={inspectedFeature ? `Feature: ${inspectedFeature.name}` : "Feature"}
        description={inspectedFeature ? `${inspectedFeature.id} • ${inspectedFeature.key}` : ""}
      >
        {inspectedFeature && (
          <div className="space-y-2.5 text-xs">
            <p>{inspectedFeature.description ?? "No description."}</p>
            <div className="font-mono text-[11px] space-y-1">
              <div>Status: {inspectedFeature.status}</div>
              <div>Module: {inspectedFeature.moduleId ?? "None"}</div>
              <div>Dual Approval Required: {String(inspectedFeature.requiresApprovalForOverride)}</div>
              <div>Dependencies: {inspectedFeature.dependsOnFeatureKeys.join(", ") || "None"}</div>
              <div>Default Usage Limit: {inspectedFeature.defaultUsageLimit ?? "Uncapped"}</div>
              <div>Effective From: {inspectedFeature.effectiveFrom ?? "Immediate"}</div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={showRegisterFeature}
        onClose={regSubmitting ? () => undefined : () => setShowRegisterFeature(false)}
        size="lg"
        title="Register Platform Feature"
        description="POST /api/platform/v1/features • Requires modules.registry.manage."
        footer={
          <>
            <button
              type="button"
              disabled={regSubmitting}
              onClick={() => setShowRegisterFeature(false)}
              className="px-3.5 py-2 rounded-lg border border-border text-xs font-semibold hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="register-feature-form"
              disabled={regSubmitting}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
            >
              {regSubmitting ? "Registering…" : "Register Feature"}
            </button>
          </>
        }
      >
        <form id="register-feature-form" onSubmit={handleRegisterFeature} className="space-y-3 text-xs">
          <CatalogErrorBanner error={regError} onDismiss={() => setRegError(null)} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-semibold block">Feature ID * (snake_case)</span>
              <input
                type="text"
                value={newFeatId}
                onChange={(e) => setNewFeatId(e.target.value.toLowerCase())}
                placeholder="feat_custom_reports"
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Feature Key *</span>
              <input
                type="text"
                value={newFeatKey}
                onChange={(e) => setNewFeatKey(e.target.value)}
                placeholder="customReports"
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Display Name *</span>
              <input
                type="text"
                value={newFeatName}
                onChange={(e) => setNewFeatName(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-border bg-background"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Module ID (optional)</span>
              <input
                type="text"
                value={newFeatModuleId}
                onChange={(e) => setNewFeatModuleId(e.target.value)}
                placeholder="mod_analytics"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Status</span>
              <select
                value={newFeatStatus}
                onChange={(e) => setNewFeatStatus(e.target.value as PlatformFeatureStatus)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background"
              >
                {PLATFORM_FEATURE_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">Default Usage Limit</span>
              <input
                type="number"
                min={1}
                value={newFeatLimit}
                onChange={(e) => setNewFeatLimit(e.target.value)}
                placeholder="Uncapped"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
          </div>
          <label className="space-y-1 block">
            <span className="font-semibold block">Depends On Keys (comma-separated)</span>
            <input
              type="text"
              value={newFeatDeps}
              onChange={(e) => setNewFeatDeps(e.target.value)}
              placeholder="mod_students"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
            />
          </label>
          <label className="space-y-1 block">
            <span className="font-semibold block">Description</span>
            <textarea
              value={newFeatDesc}
              onChange={(e) => setNewFeatDesc(e.target.value)}
              rows={2}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background"
            />
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={newFeatApproval}
              onChange={(e) => setNewFeatApproval(e.target.checked)}
            />
            <span>Require dual approval for ALLOW overrides</span>
          </label>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(editFeatureTarget)}
        onClose={editFeatSubmitting ? () => undefined : () => setEditFeatureTarget(null)}
        size="lg"
        title={editFeatureTarget ? `Edit Feature: ${editFeatureTarget.id}` : "Edit Feature"}
        description="PATCH /api/platform/v1/features/:featureId • Requires system.features.toggle."
        footer={
          <>
            <button
              type="button"
              disabled={editFeatSubmitting}
              onClick={() => setEditFeatureTarget(null)}
              className="px-3.5 py-2 rounded-lg border border-border text-xs font-semibold hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="edit-feature-form"
              disabled={editFeatSubmitting || !editFeatConfirmed}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
            >
              {editFeatSubmitting ? "Saving…" : "Confirm Update"}
            </button>
          </>
        }
      >
        {editFeatureTarget && (
          <form id="edit-feature-form" onSubmit={handleSaveFeatureEdit} className="space-y-3 text-xs">
            <CatalogErrorBanner error={editFeatError} onDismiss={() => setEditFeatError(null)} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-semibold block">Name *</span>
                <input
                  type="text"
                  value={editFeatName}
                  onChange={(e) => setEditFeatName(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold block">Status</span>
                <select
                  value={editFeatStatus}
                  onChange={(e) => setEditFeatStatus(e.target.value as PlatformFeatureStatus)}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                >
                  {PLATFORM_FEATURE_STATUSES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold block">Module ID</span>
                <input
                  type="text"
                  value={editFeatModuleId}
                  onChange={(e) => setEditFeatModuleId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold block">Default Usage Limit</span>
                <input
                  type="number"
                  min={1}
                  value={editFeatLimit}
                  onChange={(e) => setEditFeatLimit(e.target.value)}
                  placeholder="Uncapped"
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
                />
              </label>
            </div>
            <label className="space-y-1 block">
              <span className="font-semibold block">Dependencies (comma-separated)</span>
              <input
                type="text"
                value={editFeatDeps}
                onChange={(e) => setEditFeatDeps(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background font-mono"
              />
            </label>
            <label className="space-y-1 block">
              <span className="font-semibold block">Description</span>
              <textarea
                value={editFeatDesc}
                onChange={(e) => setEditFeatDesc(e.target.value)}
                rows={2}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background"
              />
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={editFeatApproval}
                onChange={(e) => setEditFeatApproval(e.target.checked)}
              />
              <span>Require dual approval for ALLOW overrides</span>
            </label>
            <label className="flex items-start gap-2 p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 cursor-pointer">
              <input
                type="checkbox"
                checked={editFeatConfirmed}
                onChange={(e) => setEditFeatConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span>I confirm updating this feature globally and invalidating affected tenant caches.</span>
            </label>
          </form>
        )}
      </Modal>

      <Modal
        isOpen={showSyncModal}
        onClose={syncSubmitting ? () => undefined : () => setShowSyncModal(false)}
        size="md"
        title="Sync Canonical Catalogue"
        description="POST /api/platform/v1/features/sync-canonical • Non-destructive idempotent insert (`onConflictDoNothing`)."
        footer={
          <>
            <button
              type="button"
              disabled={syncSubmitting}
              onClick={() => setShowSyncModal(false)}
              className="px-3.5 py-2 rounded-lg border border-border text-xs font-semibold hover:bg-muted"
            >
              Close
            </button>
            {!syncResult && (
              <button
                type="button"
                disabled={syncSubmitting || !syncConfirmed}
                onClick={handleConfirmSync}
                className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
              >
                {syncSubmitting ? "Syncing…" : "Run Canonical Sync"}
              </button>
            )}
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <CatalogErrorBanner error={syncError} onDismiss={() => setSyncError(null)} />
          {!syncResult ? (
            <>
              <p className="text-muted-foreground">
                Reconciles missing canonical modules, features, and plan-feature mappings without overwriting customized existing rows.
              </p>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncConfirmed}
                  onChange={(e) => setSyncConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>I confirm executing the idempotent canonical catalogue sync.</span>
              </label>
            </>
          ) : (
            <div className="p-3 rounded-lg bg-muted/30 border border-border font-mono text-[11px] space-y-1">
              <div>Modules: {syncResult.modulesInserted} inserted / {syncResult.modulesSkippedExisting} skipped (of {syncResult.modulesSynced})</div>
              <div>Features: {syncResult.featuresInserted} inserted / {syncResult.featuresSkippedExisting} skipped (of {syncResult.featuresSynced})</div>
              <div>Plan Mappings: {syncResult.planMappingsInserted} inserted / {syncResult.planMappingsSkippedExisting} skipped (of {syncResult.planMappingsEvaluated})</div>
              <div>Covered Plans: {syncResult.activeCanonicalPlansCovered.join(", ")}</div>
              <div>Deprecated Aliases: {syncResult.deprecatedPlanAliases.map((a) => `${a.sourcePlanId}→${a.targetPlanId}`).join(", ") || "None"}</div>
              <div>Plan Limit Mismatches: {syncResult.planLimitMismatches.length}</div>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={Boolean(approvalDetail) || detailLoading || Boolean(detailError)}
        onClose={decisionSubmitting || retrySubmitting ? () => undefined : () => {
          setApprovalDetail(null);
          setDetailError(null);
        }}
        size="xl"
        title={
          approvalDetail
            ? `FEATURE_OVERRIDE Approval: ${approvalDetail.approval.title}`
            : "Approval Detail"
        }
        description={approvalDetail ? `ID: ${approvalDetail.approval.id}` : ""}
      >
        {detailLoading ? (
          <p className="py-6 text-center text-muted-foreground text-xs">Loading approval detail…</p>
        ) : detailError ? (
          <CatalogErrorBanner error={detailError} onDismiss={() => setDetailError(null)} />
        ) : approvalDetail && detailEligibility ? (
          <div className="space-y-4 text-xs">
            <CatalogErrorBanner
              error={decisionError}
              onRefreshState={() => void openApprovalDetail(approvalDetail.approval.id)}
              onDismiss={() => setDecisionError(null)}
            />

            <div className="p-3 rounded-lg border border-border bg-muted/20 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div>
                <span className="text-muted-foreground block">Status</span>
                <span className="font-bold">{approvalDetail.approval.status}</span>
              </div>
              <div>
                <span className="text-muted-foreground block">Execution</span>
                <span className="font-bold">{approvalDetail.approval.executionStatus}</span>
              </div>
              <div>
                <span className="text-muted-foreground block">Approvals Progress</span>
                <span className="font-mono font-bold">
                  {approvalDetail.approval.approvalsCount} / {approvalDetail.approval.requiredApprovalsCount}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">Oversight Role</span>
                <span className="font-bold">
                  {approvalDetail.approval.oversightSatisfied ? "Satisfied" : "Owner/Super Admin Needed"}
                </span>
              </div>
            </div>

            <div className="text-[11px] space-y-1">
              <div><strong>Target:</strong> <span className="font-mono">{approvalDetail.approval.resourceId}</span></div>
              <div><strong>Requested By:</strong> <span className="font-mono">{approvalDetail.approval.requestedBy}</span>{detailEligibility.isRequester ? " (You)" : ""}</div>
              <div><strong>Summary:</strong> {approvalDetail.approval.summary}</div>
              {approvalDetail.approval.executionOverrideId && (
                <div><strong>Executed Override ID:</strong> <span className="font-mono">{approvalDetail.approval.executionOverrideId}</span></div>
              )}
              {approvalDetail.approval.executionLastErrorCode && (
                <div className="text-rose-600 font-mono">
                  Last Execution Error: {approvalDetail.approval.executionLastErrorCode} — {approvalDetail.approval.executionLastErrorMessage}
                </div>
              )}
            </div>

            <div>
              <h4 className="font-semibold mb-1.5">Recorded Decisions ({approvalDetail.decisions.length})</h4>
              {approvalDetail.decisions.length === 0 ? (
                <p className="text-muted-foreground">No decisions recorded yet.</p>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {approvalDetail.decisions.map((d) => (
                    <div key={d.id} className="p-2 rounded border border-border bg-card text-[11px]">
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">{d.action}</span>
                        <span className="font-mono text-muted-foreground">{formatDate(d.createdAt, true)}</span>
                      </div>
                      <div className="font-mono text-[10px] text-muted-foreground">
                        Actor: {d.actorId} {d.actorRoleKeys?.length ? `(${d.actorRoleKeys.join(", ")})` : ""}
                      </div>
                      {d.comment && <p className="mt-0.5">{d.comment}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {detailEligibility.isExpired && (
              <AlertBanner variant="error" title="Request Expired">
                This approval request has expired and cannot be approved or executed. Submit a new request if still needed.
              </AlertBanner>
            )}

            {detailEligibility.isRequester && !detailEligibility.isFinalized && (
              <AlertBanner variant="warning" title="Separation of Duties — Self-Approval Blocked">
                You submitted this request. You cannot approve or reject your own request; only another eligible operator can decide, or you may Cancel it.
              </AlertBanner>
            )}

            {canDecideApprovals && !detailEligibility.isFinalized && (
              <form onSubmit={handleSubmitDecision} className="space-y-3 border-t border-border pt-3">
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label="Approval decision action"
                    value={decisionAction}
                    onChange={(e) => setDecisionAction(e.target.value as PlatformApprovalAction)}
                    className="px-2.5 py-2 rounded-lg border border-border bg-background"
                  >
                    <option value="APPROVE" disabled={!detailEligibility.canApprove}>
                      APPROVE {!detailEligibility.canApprove ? "(Blocked)" : ""}
                    </option>
                    <option value="REJECT" disabled={!detailEligibility.canReject}>
                      REJECT {!detailEligibility.canReject ? "(Blocked)" : ""}
                    </option>
                    <option value="REQUEST_INFO" disabled={!detailEligibility.canRequestInfo}>
                      REQUEST_INFO
                    </option>
                    <option value="PROVIDE_INFO" disabled={!detailEligibility.canProvideInfo}>
                      PROVIDE_INFO
                    </option>
                    <option value="CANCEL" disabled={!detailEligibility.canCancel}>
                      CANCEL {!detailEligibility.canCancel ? "(Requester Only)" : ""}
                    </option>
                  </select>
                  <input
                    type="text"
                    value={decisionComment}
                    onChange={(e) => setDecisionComment(e.target.value)}
                    minLength={3}
                    maxLength={1000}
                    required
                    placeholder="Mandatory decision comment (3–1000 chars)..."
                    className="flex-1 px-3 py-2 rounded-lg border border-border bg-background"
                  />
                </div>
                {decisionAction === "APPROVE" && detailEligibility.approveBlockedReason && (
                  <p className="text-[11px] text-rose-600">{detailEligibility.approveBlockedReason}</p>
                )}
                {decisionAction === "REJECT" && detailEligibility.rejectBlockedReason && (
                  <p className="text-[11px] text-rose-600">{detailEligibility.rejectBlockedReason}</p>
                )}
                {decisionAction === "CANCEL" && detailEligibility.cancelBlockedReason && (
                  <p className="text-[11px] text-rose-600">{detailEligibility.cancelBlockedReason}</p>
                )}
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={decisionConfirmed}
                    onChange={(e) => setDecisionConfirmed(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>I confirm recording decision <strong>{decisionAction}</strong> (backend enforces dual approval &amp; separation of duties).</span>
                </label>
                <button
                  type="submit"
                  disabled={
                    decisionSubmitting ||
                    !decisionConfirmed ||
                    decisionComment.trim().length < 3 ||
                    (decisionAction === "APPROVE" && !detailEligibility.canApprove) ||
                    (decisionAction === "REJECT" && !detailEligibility.canReject) ||
                    (decisionAction === "CANCEL" && !detailEligibility.canCancel)
                  }
                  className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                >
                  {decisionSubmitting ? "Submitting Decision…" : `Submit ${decisionAction}`}
                </button>
              </form>
            )}

            {canDecideApprovals && detailEligibility.canRetryExecution && (
              <div className="border-t border-border pt-3 flex items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  Approved override execution pending/retryable (attempt {approvalDetail.approval.executionAttempts}/5).
                </span>
                <button
                  type="button"
                  disabled={retrySubmitting}
                  onClick={() => void handleRetryExecution(approvalDetail.approval.id)}
                  className="px-3.5 py-1.5 rounded-lg bg-amber-600 text-white font-bold hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                >
                  {retrySubmitting ? "Retrying…" : "Retry Execution"}
                </button>
              </div>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
