'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowUpRight,
  Ban,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  ClipboardList,
  Eye,
  Lock,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { PageHeader } from '@/components/layout/PageHeader';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { Modal } from '@/components/ui/Modal';
import { Tabs } from '@/components/ui/Tabs';
import { OperationsErrorBanner } from '@/components/operations/OperationsErrorBanner';
import {
  platformOperationsApi,
  type CatalogApprovalDetailResponse,
  type CatalogApprovalItem,
  type SubmitApprovalRequest,
} from '@/lib/api/platformOperationsApi';
import { platformService } from '@/lib/api/platformService';
import type {
  PlatformOrganizationSummaryDto,
  PlatformRegistrationReviewItemDto,
  PlatformUserSummaryDto,
} from '@/lib/api/contracts';
import {
  DUAL_APPROVAL_REQUIRED_CATEGORIES,
  GENERIC_APPROVAL_SUBMITTABLE_CATEGORIES,
  OPERATIONS_PERMISSIONS,
  PLATFORM_APPROVAL_CATEGORIES,
  PLATFORM_APPROVAL_STATUSES,
  PLATFORM_EXCEPTION_SEVERITIES,
  TENANT_SCOPED_APPROVAL_CATEGORIES,
  evaluateGenericApprovalUiEligibility,
  formatOperationsEnumLabel,
  getApprovalCategoryRouteHint,
  isGenericApprovalDedicatedBillingCategory,
  isValidOperationsUuid,
  resolveApprovalDecisionIdempotencyKey,
  resolveOperatorDisplay,
  sanitizeOperationsError,
  shortOperatorId,
  type GenericApprovalSubmittableCategory,
  type LogicalIdempotencySlot,
  type PlatformApprovalAction,
  type SanitizedOperationsError,
} from '@/lib/operations/operationsManagement';
import { formatDate } from '@/lib/utils/formatters';
import {
  AUDIT_PERMISSIONS,
  buildAuditLogsHref,
} from '@/lib/audit/auditManagement';

const PAGE_LIMIT_OPTIONS = [25, 50, 100, 200] as const;

type ApprovalsTab = 'approvals' | 'registrations' | 'tasks';

function statusBadgeVariant(
  status: string
): 'success' | 'warning' | 'error' | 'info' | 'neutral' | 'purple' {
  switch (status.toUpperCase()) {
    case 'APPROVED':
    case 'EXECUTED':
      return 'success';
    case 'PENDING':
    case 'IN_REVIEW':
    case 'PENDING_EXECUTION':
      return 'warning';
    case 'INFO_REQUESTED':
      return 'info';
    case 'ESCALATED':
    case 'FAILED_RETRYABLE':
      return 'purple';
    case 'REJECTED':
    case 'FAILED':
      return 'error';
    case 'CANCELLED':
    case 'EXPIRED':
    case 'WORKFLOW_ONLY':
    case 'NOT_EXECUTED':
    default:
      return 'neutral';
  }
}

function priorityChipClasses(priority: string): string {
  switch (priority.toUpperCase()) {
    case 'CRITICAL':
      return 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30';
    case 'HIGH':
      return 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30';
    case 'LOW':
      return 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20';
    default:
      return 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30';
  }
}

function isOversightRoleKey(roleKey: string | null | undefined): boolean {
  const norm = (roleKey ?? '').trim().toLowerCase();
  return norm === 'platform_owner' || norm === 'super_admin';
}

export function ApprovalsLiveView() {
  const searchParams = useSearchParams();
  const deepLinkRequestId = searchParams.get('request')?.trim() ?? '';
  const initialTenantFilter = searchParams.get('tenantId')?.trim() ?? '';

  const { user, can } = usePlatformAuth();
  const canReadApprovals = can(OPERATIONS_PERMISSIONS.approvalsRead);
  const canDecideApprovals = can(OPERATIONS_PERMISSIONS.approvalsManage);
  const canSubmitApprovals = can(OPERATIONS_PERMISSIONS.tasksManage);
  const canReadOrgs = can(OPERATIONS_PERMISSIONS.organizationsRead);
  const canReadUsers = can(OPERATIONS_PERMISSIONS.iamUsersRead);
  const canReadAudit = can(AUDIT_PERMISSIONS.read);

  const [activeTab, setActiveTab] = useState<ApprovalsTab>('approvals');

  // Queue state (server filters: status, tenantId, page, limit; client filters: category, search)
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [tenantIdFilter, setTenantIdFilter] = useState<string>(initialTenantFilter);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');

  const [items, setItems] = useState<CatalogApprovalItem[]>([]);
  const [loading, setLoading] = useState<boolean>(canReadApprovals);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<SanitizedOperationsError | null>(null);
  const [listSuccessBanner, setListSuccessBanner] = useState<string | null>(null);
  const loadEpochRef = useRef(0);

  // Auxiliary lookups (strictly optional, never fail queue if denied)
  const [orgs, setOrgs] = useState<PlatformOrganizationSummaryDto[]>([]);
  const [operators, setOperators] = useState<PlatformUserSummaryDto[]>([]);

  // Registration reviews read-only summary tab
  const [regItems, setRegItems] = useState<PlatformRegistrationReviewItemDto[]>([]);
  const [regLoading, setRegLoading] = useState(false);
  const [regError, setRegError] = useState<SanitizedOperationsError | null>(null);

  // Detail & decision modal state
  const [selectedId, setSelectedId] = useState<string | null>(
    isValidOperationsUuid(deepLinkRequestId) ? deepLinkRequestId.toLowerCase() : null
  );
  const [detail, setDetail] = useState<CatalogApprovalDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<SanitizedOperationsError | null>(null);

  const [decisionActionChoice, setDecisionActionChoice] =
    useState<PlatformApprovalAction | null>(null);
  const [decisionComment, setDecisionComment] = useState('');
  const [delegatedTo, setDelegatedTo] = useState('');
  const [escalatedTo, setEscalatedTo] = useState('');
  const [decisionConfirmed, setDecisionConfirmed] = useState(false);
  const [decisionSubmitting, setDecisionSubmitting] = useState(false);
  const [decisionError, setDecisionError] = useState<SanitizedOperationsError | null>(null);
  const [decisionFeedback, setDecisionFeedback] = useState<string | null>(null);
  const decisionLockRef = useRef(false);
  const decisionIdemRef = useRef<LogicalIdempotencySlot | null>(null);

  const [retrySubmitting, setRetrySubmitting] = useState(false);
  const retryLockRef = useRef(false);

  // Submit new approval modal state
  const [isSubmitOpen, setIsSubmitOpen] = useState(false);
  const [subCategory, setSubCategory] =
    useState<GenericApprovalSubmittableCategory>('TENANT_ACTIVATION');
  const [subPriority, setSubPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');
  const [subTenantId, setSubTenantId] = useState('');
  const [subResourceType, setSubResourceType] = useState('organization');
  const [subResourceId, setSubResourceId] = useState('');
  const [subTitle, setSubTitle] = useState('');
  const [subSummary, setSubSummary] = useState('');
  const [subSlaHours, setSubSlaHours] = useState('24');
  const [subExpiresHours, setSubExpiresHours] = useState('168');
  const [subDual, setSubDual] = useState(false);
  // Per-category payload inputs
  const [subReason, setSubReason] = useState('');
  const [subJustification, setSubJustification] = useState('');
  const [subOperationCode, setSubOperationCode] = useState('');
  const [subDurationMins, setSubDurationMins] = useState('30');
  const [subTargetType, setSubTargetType] = useState<'FEATURE' | 'MODULE'>('FEATURE');
  const [subTargetKey, setSubTargetKey] = useState('');
  const [subEffect, setSubEffect] = useState<'ALLOW' | 'DENY'>('ALLOW');
  const [subNotes, setSubNotes] = useState('');
  const [subConfirmed, setSubConfirmed] = useState(false);
  const [subSubmitting, setSubSubmitting] = useState(false);
  const [subError, setSubError] = useState<SanitizedOperationsError | null>(null);
  const [subValidationError, setSubValidationError] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  const orgById = useMemo(() => {
    const map = new Map<string, PlatformOrganizationSummaryDto>();
    for (const o of orgs) map.set(o.id.toLowerCase(), o);
    return map;
  }, [orgs]);

  const operatorDir = useMemo(() => {
    const map = new Map<string, { label: string; email?: string; roleKey?: string }>();
    for (const op of operators) {
      const label =
        op.displayName?.trim() ||
        [op.firstName, op.lastName].filter(Boolean).join(' ').trim() ||
        op.email;
      map.set(op.id.toLowerCase(), {
        label,
        email: op.email,
        roleKey: op.primaryRoleKey,
      });
    }
    return map;
  }, [operators]);

  // Optional org/operator directory lookups (never fabricate when denied)
  useEffect(() => {
    const controller = new AbortController();
    if (canReadOrgs) {
      platformService
        .listOrganizationsPaginated(
          { page: 1, limit: 100 },
          { signal: controller.signal, suppressForbiddenHandler: true }
        )
        .then((res) => setOrgs(res.data))
        .catch(() => {
          /* silent optional lookup; UI falls back to UUID input */
        });
    }
    if (canReadUsers) {
      platformService
        .listPlatformUsers(
          { page: 1, limit: 100 },
          { signal: controller.signal, suppressForbiddenHandler: true }
        )
        .then((res) => setOperators(res.data.items))
        .catch(() => {
          /* silent optional lookup; UI falls back to short UUID */
        });
    }
    return () => controller.abort();
  }, [canReadOrgs, canReadUsers]);

  const tenantFilterValidationError = useMemo(() => {
    const clean = tenantIdFilter.trim();
    if (!clean) return null;
    if (!isValidOperationsUuid(clean)) {
      return 'Tenant ID filter must be a valid UUID.';
    }
    return null;
  }, [tenantIdFilter]);

  const [approvalsRefreshTick, setApprovalsRefreshTick] = useState(0);
  const [detailRefreshTick, setDetailRefreshTick] = useState(0);
  const [regRefreshTick, setRegRefreshTick] = useState(0);

  const reloadApprovals = (isManualRefresh = false) => {
    if (isManualRefresh) {
      setRefreshing(true);
    }
    setApprovalsRefreshTick((t) => t + 1);
  };

  const reloadDetail = () => {
    setDetailRefreshTick((t) => t + 1);
  };

  const reloadRegistrations = () => {
    setRegRefreshTick((t) => t + 1);
  };

  useEffect(() => {
    if (!canReadApprovals || tenantFilterValidationError) {
      return;
    }
    const epoch = ++loadEpochRef.current;
    const controller = new AbortController();

    void platformOperationsApi
      .listApprovals(
        {
          page,
          limit,
          status: statusFilter,
          tenantId: tenantIdFilter.trim() || undefined,
        },
        { signal: controller.signal, suppressForbiddenHandler: true }
      )
      .then((res) => {
        if (epoch !== loadEpochRef.current || controller.signal.aborted) return;
        setItems(res.data.items);
        setLoadError(null);
        setLastUpdatedAt(new Date().toISOString());
      })
      .catch((err) => {
        if (epoch !== loadEpochRef.current || controller.signal.aborted) return;
        setLoadError(
          sanitizeOperationsError(err, 'Unable to load the central approvals queue.')
        );
        setItems([]);
      })
      .finally(() => {
        if (epoch === loadEpochRef.current && !controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      });

    return () => controller.abort();
  }, [
    canReadApprovals,
    tenantFilterValidationError,
    page,
    limit,
    statusFilter,
    tenantIdFilter,
    approvalsRefreshTick,
  ]);

  useEffect(() => {
    if (activeTab !== 'registrations' || !canReadOrgs) {
      return;
    }
    const controller = new AbortController();
    void platformService
      .listRegistrationReviews(undefined, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then((res) => {
        if (controller.signal.aborted) return;
        setRegItems(res.data.items);
        setRegError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setRegError(sanitizeOperationsError(err, 'Unable to load registration reviews.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setRegLoading(false);
        }
      });

    return () => controller.abort();
  }, [activeTab, canReadOrgs, regRefreshTick]);

  useEffect(() => {
    if (!selectedId || !canReadApprovals) {
      return;
    }
    const controller = new AbortController();
    void platformOperationsApi
      .getApprovalDetail(selectedId, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then((res) => {
        if (controller.signal.aborted) return;
        setDetail(res.data);
        setDetailError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setDetailError(
          sanitizeOperationsError(err, 'Unable to load approval request details.')
        );
        setDetail(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setDetailLoading(false);
        }
      });

    return () => controller.abort();
  }, [selectedId, canReadApprovals, detailRefreshTick]);

  const openDetailModal = (approvalId: string) => {
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    setDecisionActionChoice(null);
    setDecisionComment('');
    setDelegatedTo('');
    setEscalatedTo('');
    setDecisionConfirmed(false);
    setDecisionError(null);
    setDecisionFeedback(null);
    decisionIdemRef.current = null;
    setSelectedId(approvalId);
  };

  const closeDetailModal = () => {
    setSelectedId(null);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(false);
    setDecisionActionChoice(null);
    setDecisionError(null);
    setDecisionFeedback(null);
    decisionIdemRef.current = null;
  };

  const filteredLoadedItems = useMemo(() => {
    return items.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const orgName = item.tenantId
          ? orgById.get(item.tenantId.toLowerCase())?.name.toLowerCase() ?? ''
          : '';
        const match =
          item.id.toLowerCase().includes(q) ||
          item.title.toLowerCase().includes(q) ||
          item.summary.toLowerCase().includes(q) ||
          item.resourceId.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          (item.tenantId?.toLowerCase().includes(q) ?? false) ||
          orgName.includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [items, categoryFilter, searchTerm, orgById]);

  const loadedStatusCounts = useMemo(() => {
    const counts = { open: 0, approved: 0, rejected: 0, dualRequired: 0 };
    for (const row of items) {
      if (
        row.status === 'PENDING' ||
        row.status === 'IN_REVIEW' ||
        row.status === 'INFO_REQUESTED' ||
        row.status === 'ESCALATED'
      ) {
        counts.open += 1;
      } else if (row.status === 'APPROVED') {
        counts.approved += 1;
      } else if (row.status === 'REJECTED') {
        counts.rejected += 1;
      }
      if (row.requiresDualApproval) counts.dualRequired += 1;
    }
    return counts;
  }, [items]);

  const detailEligibility = useMemo(() => {
    if (!detail) return null;
    return evaluateGenericApprovalUiEligibility({
      approval: detail.approval,
      decisions: detail.decisions,
      actorUserId: user?.id,
      canDecidePermission: canDecideApprovals,
    });
  }, [detail, user?.id, canDecideApprovals]);

  const oversightOperatorOptions = useMemo(
    () => operators.filter((op) => isOversightRoleKey(op.primaryRoleKey)),
    [operators]
  );

  const decisionAction = useMemo<PlatformApprovalAction>(() => {
    if (!detailEligibility) return 'APPROVE';
    const isChoiceAllowed = (choice: PlatformApprovalAction): boolean => {
      switch (choice) {
        case 'APPROVE':
          return detailEligibility.canApprove;
        case 'REJECT':
          return detailEligibility.canReject;
        case 'REQUEST_INFO':
          return detailEligibility.canRequestInfo;
        case 'PROVIDE_INFO':
          return detailEligibility.canProvideInfo;
        case 'DELEGATE':
          return detailEligibility.canDelegate;
        case 'ESCALATE':
          return detailEligibility.canEscalate;
        case 'CANCEL':
          return detailEligibility.canCancel;
      }
    };
    if (decisionActionChoice && isChoiceAllowed(decisionActionChoice)) {
      return decisionActionChoice;
    }
    if (detailEligibility.canApprove) return 'APPROVE';
    if (detailEligibility.canProvideInfo) return 'PROVIDE_INFO';
    if (detailEligibility.canReject) return 'REJECT';
    if (detailEligibility.canCancel) return 'CANCEL';
    if (detailEligibility.canRequestInfo) return 'REQUEST_INFO';
    if (detailEligibility.canEscalate) return 'ESCALATE';
    return 'APPROVE';
  }, [detailEligibility, decisionActionChoice]);

  const handleDecisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !detailEligibility || decisionLockRef.current) return;
    setDecisionError(null);
    setDecisionFeedback(null);

    const trimmedComment = decisionComment.trim();
    if (trimmedComment.length < 3 || trimmedComment.length > 1000) {
      setDecisionError(
        sanitizeOperationsError(
          new Error('Decision rationale must be between 3 and 1000 characters.')
        )
      );
      return;
    }

    const payload: {
      action: PlatformApprovalAction;
      comment: string;
      delegatedTo?: string;
      escalatedTo?: string;
    } = {
      action: decisionAction,
      comment: trimmedComment,
    };

    if (decisionAction === 'DELEGATE') {
      const target = delegatedTo.trim().toLowerCase();
      if (!isValidOperationsUuid(target)) {
        setDecisionError(
          sanitizeOperationsError(
            new Error('Provide a valid target operator UUID for delegation.')
          )
        );
        return;
      }
      payload.delegatedTo = target;
    }
    if (decisionAction === 'ESCALATE') {
      const target = escalatedTo.trim().toLowerCase();
      if (!isValidOperationsUuid(target)) {
        setDecisionError(
          sanitizeOperationsError(
            new Error('Provide a valid oversight operator UUID for escalation.')
          )
        );
        return;
      }
      payload.escalatedTo = target;
    }

    if (!decisionConfirmed) {
      setDecisionError(
        sanitizeOperationsError(
          new Error('Confirm that you reviewed this request before recording your decision.')
        )
      );
      return;
    }

    const fingerprint = JSON.stringify({ approvalId: detail.approval.id, ...payload });
    const idemSlot = resolveApprovalDecisionIdempotencyKey(
      decisionIdemRef.current,
      fingerprint,
      'sa08-apr'
    );
    decisionIdemRef.current = idemSlot;

    decisionLockRef.current = true;
    setDecisionSubmitting(true);
    try {
      const result = await platformOperationsApi.decideApproval(
        detail.approval.id,
        payload,
        { idempotencyKey: idemSlot.key }
      );
      decisionIdemRef.current = null;
      setDecisionComment('');
      setDelegatedTo('');
      setEscalatedTo('');
      setDecisionConfirmed(false);
      setDecisionActionChoice(null);

      const resData = result.response.data;
      const replayNote =
        result.idempotencyReplayed || resData.idempotentReplay
          ? ' (idempotent replay — original decision returned)'
          : '';
      const execNote = resData.executionError
        ? ` Execution warning (${resData.executionError.code}): ${resData.executionError.message}`
        : resData.executionStatus && resData.executionStatus !== 'WORKFLOW_ONLY'
        ? ` Execution status: ${resData.executionStatus}.`
        : '';
      setDecisionFeedback(
        `Decision "${resData.decision.action}" recorded. Authoritative status: ${resData.approval.status} (${resData.approval.approvalsCount}/${resData.approval.requiredApprovalsCount} approvals).${replayNote}${execNote}`
      );

      setDetailLoading(true);
      reloadDetail();
      reloadApprovals(true);
    } catch (err) {
      const sanitized = sanitizeOperationsError(err, 'Decision could not be recorded.');
      setDecisionError(sanitized);
      if (sanitized.isConflict || sanitized.isValidationError || sanitized.isPermissionDenied) {
        // Refresh server state on stale/conflict errors without clearing operator's text
        setDetailLoading(true);
        reloadDetail();
      }
    } finally {
      decisionLockRef.current = false;
      setDecisionSubmitting(false);
    }
  };

  const handleRetryExecution = async () => {
    if (!detail || retryLockRef.current) return;
    setDecisionError(null);
    setDecisionFeedback(null);
    retryLockRef.current = true;
    setRetrySubmitting(true);
    try {
      const res = await platformOperationsApi.retryApprovalExecution(detail.approval.id);
      setDecisionFeedback(
        `Execution retry completed. Status: ${res.data.executionStatus}${
          res.data.idempotentReplay ? ' (already executed)' : ''
        }.`
      );
      setDetailLoading(true);
      reloadDetail();
      reloadApprovals(true);
    } catch (err) {
      setDecisionError(
        sanitizeOperationsError(err, 'Execution retry was rejected by the backend.')
      );
    } finally {
      retryLockRef.current = false;
      setRetrySubmitting(false);
    }
  };

  const handleSubmitNewApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setSubError(null);
    setSubValidationError(null);

    const isTenantScoped = TENANT_SCOPED_APPROVAL_CATEGORIES.has(subCategory);
    const cleanTenantId = subTenantId.trim().toLowerCase();
    if (isTenantScoped && !isValidOperationsUuid(cleanTenantId)) {
      setSubValidationError(`A valid target organization UUID is required for ${subCategory}.`);
      return;
    }
    if (cleanTenantId && !isValidOperationsUuid(cleanTenantId)) {
      setSubValidationError('Target organization ID must be a valid UUID.');
      return;
    }
    const slaHours = Number(subSlaHours);
    const expiresHours = Number(subExpiresHours);
    if (!Number.isInteger(slaHours) || slaHours < 1 || slaHours > 720) {
      setSubValidationError('SLA hours must be a whole number between 1 and 720.');
      return;
    }
    if (!Number.isInteger(expiresHours) || expiresHours < 1 || expiresHours > 2160) {
      setSubValidationError('Expiry hours must be a whole number between 1 and 2160.');
      return;
    }
    if (!subConfirmed) {
      setSubValidationError('Confirm that this request should be submitted to the live approval ledger.');
      return;
    }

    let payloadObj: Record<string, unknown>;
    if (subCategory === 'FEATURE_OVERRIDE') {
      if (subTargetKey.trim().length < 2) {
        setSubValidationError('Target feature key or module ID is required.');
        return;
      }
      payloadObj = {
        ...(cleanTenantId ? { tenantId: cleanTenantId } : {}),
        targetType: subTargetType,
        targetKey: subTargetKey.trim(),
        effect: subEffect,
      };
    } else if (subCategory === 'EXCEPTIONAL_OPERATION') {
      if (subOperationCode.trim().length < 2 || subJustification.trim().length < 5) {
        setSubValidationError('Operation code (2+ chars) and justification (5+ chars) are required.');
        return;
      }
      payloadObj = {
        operationCode: subOperationCode.trim(),
        justification: subJustification.trim(),
        ...(subNotes.trim() ? { notes: subNotes.trim() } : {}),
      };
    } else if (subCategory === 'SUPPORT_ACCESS' || subCategory === 'BREAK_GLASS_ACCESS') {
      if (subJustification.trim().length < 5) {
        setSubValidationError('Justification must be at least 5 characters.');
        return;
      }
      const mins = Number(subDurationMins);
      payloadObj = {
        justification: subJustification.trim(),
        ...(Number.isInteger(mins) && mins >= 5 && mins <= 480
          ? { requestedDurationMinutes: mins }
          : {}),
        ...(subNotes.trim() ? { notes: subNotes.trim() } : {}),
      };
    } else {
      payloadObj = {
        ...(subReason.trim().length >= 3 ? { reason: subReason.trim() } : {}),
        ...(subNotes.trim() ? { notes: subNotes.trim() } : {}),
      };
    }

    const requestBody: SubmitApprovalRequest = {
      category: subCategory,
      priority: subPriority,
      ...(cleanTenantId ? { tenantId: cleanTenantId } : {}),
      resourceType: subResourceType.trim(),
      resourceId: subResourceId.trim(),
      title: subTitle.trim(),
      summary: subSummary.trim(),
      payload: payloadObj,
      ...(DUAL_APPROVAL_REQUIRED_CATEGORIES.has(subCategory)
        ? { requiresDualApproval: true }
        : subDual
        ? { requiresDualApproval: true }
        : {}),
      slaHours,
      expiresHours,
    };

    submitLockRef.current = true;
    setSubSubmitting(true);
    try {
      const created = await platformOperationsApi.submitApproval(requestBody);
      setIsSubmitOpen(false);
      setSubTitle('');
      setSubSummary('');
      setSubResourceId('');
      setSubReason('');
      setSubJustification('');
      setSubOperationCode('');
      setSubTargetKey('');
      setSubNotes('');
      setSubConfirmed(false);
      setListSuccessBanner(
        `Submitted approval request "${created.data.title}" (${shortOperatorId(created.data.id)}).`
      );
      if (canReadApprovals) {
        setPage(1);
        reloadApprovals(true);
      }
    } catch (err) {
      setSubError(sanitizeOperationsError(err, 'Approval request could not be submitted.'));
    } finally {
      submitLockRef.current = false;
      setSubSubmitting(false);
    }
  };

  const hasNextPage = items.length === limit;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      <PageHeader
        title="Approvals & Governance Queue"
        description="Central live approval workflow enforcing separation of duties, dual approvals, and authoritative backend decisions."
        badge={
          <Badge variant="success" size="sm" dot>
            Live API
          </Badge>
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {canReadAudit && (
              <Link
                href={buildAuditLogsHref({ resourceType: 'platform_approval' })}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-card text-primary text-xs font-semibold hover:bg-muted"
              >
                Approval Audit Logs
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            )}
            {canReadApprovals && (
              <button
                type="button"
                onClick={() => reloadApprovals(true)}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {refreshing ? 'Refreshing…' : 'Refresh'}
              </button>
            )}
            {canSubmitApprovals && (
              <button
                type="button"
                onClick={() => {
                  setSubError(null);
                  setSubValidationError(null);
                  setSubConfirmed(false);
                  setIsSubmitOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 shadow-xs"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Submit Approval Request
              </button>
            )}
          </div>
        }
      />

      <AlertBanner
        variant="info"
        title="Authoritative Central Approval Policy & Scope Boundaries"
      >
        Generic decisions execute exclusively through{' '}
        <code className="font-mono">POST /api/platform/v1/approvals/:id/decide</code>{' '}
        with backend-enforced separation of duties, CSRF validation, and PostgreSQL idempotency.{' '}
        <strong>REFUND</strong>, <strong>BILLING_ADJUSTMENT</strong>, and{' '}
        <strong>SUBSCRIPTION_CHANGE</strong> approvals are managed solely inside SA-07 billing workspaces. Only{' '}
        <strong>FEATURE_OVERRIDE</strong> auto-executes upon dual approval with{' '}
        <code className="font-mono">platform_owner</code> or{' '}
        <code className="font-mono">super_admin</code> oversight; all other generic categories are{' '}
        <strong>WORKFLOW_ONLY</strong> audit records.
      </AlertBanner>

      {listSuccessBanner && (
        <div
          role="status"
          className="p-3 rounded-xl border border-emerald-300/70 bg-emerald-50/70 dark:bg-emerald-950/30 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2"
        >
          <span className="font-medium">{listSuccessBanner}</span>
          <button
            type="button"
            onClick={() => setListSuccessBanner(null)}
            className="text-xs underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <Tabs
        activeTab={activeTab}
        onChange={(id) => {
          const next = id as ApprovalsTab;
          if (next === 'registrations' && canReadOrgs) {
            setRegLoading(true);
          }
          setActiveTab(next);
        }}
        tabs={[
          {
            id: 'approvals',
            label: 'Central Approval Queue',
            icon: <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />,
            count: canReadApprovals && !loading ? loadedStatusCounts.open : undefined,
          },
          {
            id: 'registrations',
            label: 'Registration Reviews (Read-Only)',
            icon: <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />,
          },
          {
            id: 'tasks',
            label: 'Operational Follow-Up Tasks',
            icon: <Calendar className="w-3.5 h-3.5" aria-hidden="true" />,
          },
        ]}
      />

      {activeTab === 'approvals' && (
        <div className="space-y-4">
          {!canReadApprovals ? (
            <div className="bg-card rounded-xl border border-border p-8 text-center space-y-2">
              <Lock className="w-7 h-7 mx-auto text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-semibold text-foreground">
                Approval Queue Access Restricted
              </p>
              <p className="text-xs text-muted-foreground max-w-lg mx-auto">
                Reading central approval records requires{' '}
                <code className="font-mono">operations.approvals.read</code>.{' '}
                {canSubmitApprovals
                  ? 'Your role holds operations.tasks.manage, so you may still submit generic approval requests using the button above.'
                  : 'Contact a platform owner if you need read access.'}
              </p>
            </div>
          ) : (
            <>
              {/* Honest Loaded-Page Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3.5 rounded-xl border border-border bg-card">
                  <span className="text-muted-foreground">Loaded Page Records</span>
                  <p className="text-xl font-bold text-foreground mt-1">
                    {loading ? '…' : items.length}
                  </p>
                  <span className="text-[10px] text-muted-foreground">
                    Page {page} (backend omits total count)
                  </span>
                </div>
                <div className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/5">
                  <span className="text-amber-800 dark:text-amber-300">Open on Page</span>
                  <p className="text-xl font-bold text-amber-700 dark:text-amber-400 mt-1">
                    {loading ? '…' : loadedStatusCounts.open}
                  </p>
                  <span className="text-[10px] text-muted-foreground">
                    PENDING / IN_REVIEW / INFO / ESCALATED
                  </span>
                </div>
                <div className="p-3.5 rounded-xl border border-purple-500/30 bg-purple-500/5">
                  <span className="text-purple-800 dark:text-purple-300">Dual-Approval Rows</span>
                  <p className="text-xl font-bold text-purple-700 dark:text-purple-400 mt-1">
                    {loading ? '…' : loadedStatusCounts.dualRequired}
                  </p>
                  <span className="text-[10px] text-muted-foreground">
                    Requires 2 distinct approvers
                  </span>
                </div>
                <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5">
                  <span className="text-emerald-800 dark:text-emerald-300">Approved on Page</span>
                  <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                    {loading ? '…' : loadedStatusCounts.approved}
                  </p>
                  <span className="text-[10px] text-muted-foreground">
                    {lastUpdatedAt ? `Synced ${formatDate(lastUpdatedAt, true)}` : 'Not synced yet'}
                  </span>
                </div>
              </div>

              {/* Filter Bar */}
              <div className="bg-card p-4 rounded-xl border border-border space-y-3 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <div>
                    <label className="text-[11px] font-medium text-muted-foreground block mb-1">
                      Server Filter: Status
                    </label>
                    <select
                      value={statusFilter}
                      onChange={(e) => {
                        setStatusFilter(e.target.value);
                        setPage(1);
                      }}
                      aria-label="Filter approvals by status"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                    >
                      <option value="all">All Statuses</option>
                      {PLATFORM_APPROVAL_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {formatOperationsEnumLabel(st)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] font-medium text-muted-foreground block mb-1">
                      Server Filter: Tenant UUID
                    </label>
                    <input
                      type="text"
                      value={tenantIdFilter}
                      onChange={(e) => {
                        setTenantIdFilter(e.target.value);
                        setPage(1);
                      }}
                      placeholder="Optional organization UUID"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-medium text-muted-foreground block mb-1">
                      Loaded Page Only: Category
                    </label>
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                      aria-label="Filter loaded approvals by category"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                    >
                      <option value="all">All Categories (Loaded Page)</option>
                      {PLATFORM_APPROVAL_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {formatOperationsEnumLabel(cat)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] font-medium text-muted-foreground block mb-1">
                      Loaded Page Only: Search
                    </label>
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Title, ID, resource, or org..."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                    />
                  </div>
                </div>

                {tenantFilterValidationError && (
                  <p className="text-rose-600 dark:text-rose-400 font-medium">
                    {tenantFilterValidationError}
                  </p>
                )}

                <p className="text-[11px] text-muted-foreground">
                  Note (TD-SA06-004): <code className="font-mono">GET /api/platform/v1/approvals</code>{' '}
                  supports server-side <code className="font-mono">status</code> and{' '}
                  <code className="font-mono">tenantId</code> filters only; category/search narrow the currently loaded page and total record count is omitted by the backend.
                </p>
              </div>

              {loadError && (
                <OperationsErrorBanner
                  error={loadError}
                  onRetry={() => reloadApprovals(true)}
                />
              )}

              {loading ? (
                <div className="space-y-3">
                  <LoadingSkeleton className="h-24 w-full rounded-xl" />
                  <LoadingSkeleton className="h-24 w-full rounded-xl" />
                  <LoadingSkeleton className="h-24 w-full rounded-xl" />
                </div>
              ) : filteredLoadedItems.length === 0 ? (
                <EmptyState
                  icon={<CheckSquare className="w-8 h-8 text-muted-foreground" />}
                  title="No matching approval requests"
                  description={
                    items.length > 0
                      ? 'Loaded-page category/search filters excluded all records on this page.'
                      : 'No approval records were returned by the backend for the selected filters.'
                  }
                />
              ) : (
                <div className="space-y-3">
                  {filteredLoadedItems.map((req) => {
                    const org = req.tenantId
                      ? orgById.get(req.tenantId.toLowerCase())
                      : undefined;
                    const dedicatedBilling =
                      isGenericApprovalDedicatedBillingCategory(req.category);
                    const routeHint = getApprovalCategoryRouteHint(req.category);
                    const isSelf = Boolean(
                      user?.id && req.requestedBy.toLowerCase() === user.id.toLowerCase()
                    );
                    const progressText = req.requiresDualApproval
                      ? `${req.approvalsCount}/${req.requiredApprovalsCount} approvals`
                      : `${req.approvalsCount}/${req.requiredApprovalsCount} approval`;

                    return (
                      <div
                        key={req.id}
                        className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-2xs space-y-3"
                      >
                        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-muted text-foreground border border-border">
                                {shortOperatorId(req.id)}
                              </span>
                              <Badge variant={statusBadgeVariant(req.status)} size="sm">
                                {formatOperationsEnumLabel(req.status)}
                              </Badge>
                              <Badge variant={statusBadgeVariant(req.executionStatus)} size="sm">
                                {formatOperationsEnumLabel(req.executionStatus)}
                              </Badge>
                              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                                {req.category.replace(/_/g, ' ')}
                              </span>
                              <span
                                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${priorityChipClasses(
                                  req.priority
                                )}`}
                              >
                                {req.priority}
                              </span>
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-muted/70 text-foreground border border-border/60">
                                {progressText}
                              </span>
                              {req.category === 'FEATURE_OVERRIDE' && (
                                <span
                                  className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                                    req.oversightSatisfied
                                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                      : 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30'
                                  }`}
                                >
                                  {req.oversightSatisfied
                                    ? 'Oversight Satisfied'
                                    : 'Oversight Required'}
                                </span>
                              )}
                            </div>

                            <h3 className="text-sm font-bold text-foreground break-words">
                              {req.title}
                            </h3>
                            <p className="text-xs text-muted-foreground break-words">
                              {req.summary}
                            </p>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground pt-1">
                              <span>
                                Requested by{' '}
                                <strong className="text-foreground">
                                  {resolveOperatorDisplay(req.requestedBy, operatorDir)}
                                </strong>
                                {isSelf && ' (You)'}
                              </span>
                              <span>
                                Target: <code className="font-mono">{req.resourceType}:{shortOperatorId(req.resourceId)}</code>
                              </span>
                              {req.tenantId && (
                                <Link
                                  href={`/organizations/${req.tenantId}`}
                                  className="inline-flex items-center gap-0.5 text-primary hover:underline font-medium"
                                >
                                  {org?.name || `Org ${shortOperatorId(req.tenantId)}`}
                                  <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                                </Link>
                              )}
                              <span>Created {formatDate(req.createdAt, true)}</span>
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3" aria-hidden="true" />
                                SLA {formatDate(req.slaDueAt, true)}
                              </span>
                              {req.expiresAt && (
                                <span>Expires {formatDate(req.expiresAt, true)}</span>
                              )}
                            </div>

                            {(req.delegatedTo || req.escalatedTo) && (
                              <div className="flex flex-wrap items-center gap-2 text-[11px] pt-0.5">
                                {req.delegatedTo && (
                                  <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20">
                                    Delegated to:{' '}
                                    {resolveOperatorDisplay(req.delegatedTo, operatorDir)}
                                  </span>
                                )}
                                {req.escalatedTo && (
                                  <span className="px-2 py-0.5 rounded bg-purple-500/10 text-purple-700 dark:text-purple-300 border border-purple-500/20">
                                    Escalated (L{req.escalationLevel}) to:{' '}
                                    {resolveOperatorDisplay(req.escalatedTo, operatorDir)}
                                  </span>
                                )}
                              </div>
                            )}

                            {dedicatedBilling && routeHint && (
                              <div className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300/60 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                                <span>{routeHint.dedicatedNote}</span>
                                <Link
                                  href={routeHint.href}
                                  className="font-semibold underline whitespace-nowrap"
                                >
                                  {routeHint.label} →
                                </Link>
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {isSelf &&
                              (req.status === 'PENDING' ||
                                req.status === 'IN_REVIEW' ||
                                req.status === 'INFO_REQUESTED' ||
                                req.status === 'ESCALATED') && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                                  <Lock className="w-3 h-3" aria-hidden="true" />
                                  Self-approval blocked
                                </span>
                              )}
                            <button
                              type="button"
                              onClick={() => openDetailModal(req.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-foreground text-xs font-semibold transition-colors"
                            >
                              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                              Inspect &amp; Act
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Honest Cursor-Free Pagination Footer */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <span>
                    Page {page} • Showing {filteredLoadedItems.length} of {items.length} loaded record(s)
                  </span>
                  <select
                    value={limit}
                    onChange={(e) => {
                      setLimit(Number(e.target.value));
                      setPage(1);
                    }}
                    aria-label="Approvals page size"
                    className="px-2 py-1 rounded border border-border bg-card text-foreground"
                  >
                    {PAGE_LIMIT_OPTIONS.map((sz) => (
                      <option key={sz} value={sz}>
                        {sz} / page
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1 || loading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-card text-foreground hover:bg-muted disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={!hasNextPage || loading}
                    onClick={() => setPage((p) => p + 1)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-card text-foreground hover:bg-muted disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'registrations' && (
        <div className="space-y-4">
          <AlertBanner variant="info" title="Read-Only Summary — SA-03 Review Workflow Preserved">
            Registration review decisions execute inside each organization&apos;s detail workspace (SA-03). This tab lists live{' '}
            <code className="font-mono">GET /api/platform/v1/registrations</code> records for quick triage.
          </AlertBanner>
          {!canReadOrgs ? (
            <EmptyState
              icon={<Lock className="w-8 h-8 text-muted-foreground" />}
              title="Registration Reviews Restricted"
              description="Requires the organizations.read permission."
            />
          ) : regError ? (
            <OperationsErrorBanner
              error={regError}
              onRetry={() => {
                setRegLoading(true);
                reloadRegistrations();
              }}
            />
          ) : regLoading ? (
            <div className="space-y-2">
              <LoadingSkeleton className="h-14 w-full rounded-xl" />
              <LoadingSkeleton className="h-14 w-full rounded-xl" />
            </div>
          ) : regItems.length === 0 ? (
            <EmptyState
              icon={<UserCheck className="w-8 h-8 text-muted-foreground" />}
              title="No registration reviews found"
              description="No tenant registration review rows were returned by the backend."
            />
          ) : (
            <div className="space-y-2.5">
              {regItems.map((entry) => (
                <div
                  key={entry.review.id}
                  className="bg-card p-4 rounded-xl border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-foreground">
                        {entry.organizationName}
                      </span>
                      <Badge variant={statusBadgeVariant(entry.review.status)} size="sm">
                        {formatOperationsEnumLabel(entry.review.status)}
                      </Badge>
                      <span className="text-[10px] font-mono text-muted-foreground">
                        Lifecycle: {formatOperationsEnumLabel(entry.lifecycleStatus)}
                      </span>
                    </div>
                    <p className="text-muted-foreground">
                      Updated {formatDate(entry.review.updatedAt, true)}
                      {entry.review.reviewedAt
                        ? ` • Reviewed ${formatDate(entry.review.reviewedAt, true)}`
                        : ''}
                    </p>
                  </div>
                  <Link
                    href={`/organizations/${entry.review.tenantId}`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-semibold text-foreground shrink-0"
                  >
                    Open Organization Review
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'tasks' && (
        <div className="bg-card rounded-xl border border-dashed border-border p-10 text-center space-y-2">
          <Calendar className="w-8 h-8 mx-auto text-muted-foreground/70" aria-hidden="true" />
          <h3 className="text-sm font-bold text-foreground">
            Operational Follow-Up Tasks Unavailable
          </h3>
          <p className="text-xs text-muted-foreground max-w-xl mx-auto">
            No backend endpoint currently exists for Customer Success or internal follow-up tasks (
            <code className="font-mono">csTasks</code>). Fixture records and local browser task creation are disabled in live API mode.
          </p>
        </div>
      )}

      {/* Detail & Decision Modal */}
      {selectedId && (
        <Modal
          isOpen
          onClose={closeDetailModal}
          size="xl"
          title={
            detail
              ? `${formatOperationsEnumLabel(detail.approval.category)}: ${detail.approval.title}`
              : `Approval Request ${shortOperatorId(selectedId)}`
          }
          description={`ID: ${selectedId}`}
          footer={
            <div className="flex items-center justify-between gap-2 w-full">
              <button
                type="button"
                disabled={detailLoading}
                onClick={() => {
                  setDetailLoading(true);
                  reloadDetail();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${detailLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Reload From Server
              </button>
              <button
                type="button"
                onClick={closeDetailModal}
                className="px-3.5 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
              >
                Close
              </button>
            </div>
          }
        >
          <div className="space-y-4 text-xs">
            {detailError && (
              <OperationsErrorBanner
                error={detailError}
                onRetry={() => {
                  setDetailLoading(true);
                  reloadDetail();
                }}
              />
            )}

            {detailLoading && !detail ? (
              <div className="space-y-2">
                <LoadingSkeleton className="h-20 w-full" />
                <LoadingSkeleton className="h-24 w-full" />
              </div>
            ) : detail && detailEligibility ? (
              <>
                {/* State Summary */}
                <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={statusBadgeVariant(detail.approval.status)} size="sm">
                      {formatOperationsEnumLabel(detail.approval.status)}
                    </Badge>
                    <Badge
                      variant={statusBadgeVariant(detail.approval.executionStatus)}
                      size="sm"
                    >
                      Exec: {formatOperationsEnumLabel(detail.approval.executionStatus)}
                    </Badge>
                    <span className="font-mono text-[11px] font-semibold">
                      {detail.approval.approvalsCount} / {detail.approval.requiredApprovalsCount} Approvals
                    </span>
                    {detail.approval.category === 'FEATURE_OVERRIDE' && (
                      <Badge
                        variant={detail.approval.oversightSatisfied ? 'success' : 'warning'}
                        size="sm"
                      >
                        {detail.approval.oversightSatisfied
                          ? 'Oversight Role Satisfied'
                          : 'Needs platform_owner / super_admin'}
                      </Badge>
                    )}
                    {detail.approval.approvalPolicyVersion && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-background border border-border">
                        Policy: {detail.approval.approvalPolicyVersion}
                      </span>
                    )}
                  </div>
                  <p className="text-foreground">{detail.approval.summary}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-muted-foreground pt-2 border-t border-border/50">
                    <div>
                      Requester:{' '}
                      <strong className="text-foreground">
                        {resolveOperatorDisplay(detail.approval.requestedBy, operatorDir)}
                      </strong>{' '}
                      <span className="font-mono">({shortOperatorId(detail.approval.requestedBy)})</span>
                    </div>
                    <div>
                      Resource:{' '}
                      <code className="font-mono text-foreground">
                        {detail.approval.resourceType}:{detail.approval.resourceId}
                      </code>
                    </div>
                    <div>
                      Tenant:{' '}
                      {detail.approval.tenantId ? (
                        <Link
                          href={`/organizations/${detail.approval.tenantId}`}
                          className="text-primary hover:underline font-mono"
                        >
                          {orgById.get(detail.approval.tenantId.toLowerCase())?.name ||
                            shortOperatorId(detail.approval.tenantId)}
                        </Link>
                      ) : (
                        'Global Platform'
                      )}
                    </div>
                    <div>
                      SLA Due: <span className="font-mono">{formatDate(detail.approval.slaDueAt, true)}</span>
                    </div>
                    <div>
                      Expires:{' '}
                      <span className="font-mono">
                        {detail.approval.expiresAt
                          ? formatDate(detail.approval.expiresAt, true)
                          : 'No expiry'}
                      </span>
                    </div>
                    <div>
                      Resolved:{' '}
                      <span className="font-mono">
                        {detail.approval.resolvedAt
                          ? formatDate(detail.approval.resolvedAt, true)
                          : 'Unresolved'}
                      </span>
                    </div>
                    {detail.approval.executionAttempts > 0 && (
                      <div>
                        Exec Attempts:{' '}
                        <span className="font-mono">
                          {detail.approval.executionAttempts} / 5
                        </span>
                      </div>
                    )}
                    {detail.approval.executionOverrideId && (
                      <div>
                        Override ID:{' '}
                        <span className="font-mono">{detail.approval.executionOverrideId}</span>
                      </div>
                    )}
                  </div>
                  {(detail.approval.executionLastErrorCode ||
                    detail.approval.executionLastErrorMessage) && (
                    <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-[11px]">
                      <strong>Execution Error ({detail.approval.executionLastErrorCode || 'ERROR'}):</strong>{' '}
                      {detail.approval.executionLastErrorMessage || 'Execution failed.'}
                      {detail.approval.executionNextAttemptAt && (
                        <span className="block mt-0.5 font-mono">
                          Next retry allowed: {formatDate(detail.approval.executionNextAttemptAt, true)}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Sanitized Payload */}
                <div className="p-4 rounded-xl border border-border bg-card space-y-2">
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Sanitized Request Payload (Secrets Redacted)
                  </h4>
                  {Object.keys(detail.approval.payload).length === 0 ? (
                    <p className="text-muted-foreground">No payload fields recorded.</p>
                  ) : (
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {Object.entries(detail.approval.payload).map(([k, v]) => (
                        <div key={k} className="p-2 rounded bg-muted/40 border border-border/50">
                          <dt className="text-[10px] font-mono text-muted-foreground">{k}</dt>
                          <dd className="font-mono text-[11px] text-foreground break-all">
                            {typeof v === 'string' ||
                            typeof v === 'number' ||
                            typeof v === 'boolean' ||
                            v === null
                              ? String(v)
                              : JSON.stringify(v)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>

                {/* Decision History Timeline */}
                <div className="p-4 rounded-xl border border-border bg-card space-y-2">
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Immutable Decision History ({detail.decisions.length})
                  </h4>
                  {detail.decisions.length === 0 ? (
                    <p className="text-muted-foreground">
                      No decisions recorded yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {detail.decisions.map((dec) => (
                        <div
                          key={dec.id}
                          className="p-2.5 rounded-lg border border-border/60 bg-muted/20 space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={statusBadgeVariant(dec.action)} size="sm">
                                {dec.action}
                              </Badge>
                              <span className="font-semibold text-foreground">
                                {resolveOperatorDisplay(dec.actorId, operatorDir)}
                              </span>
                              {dec.actorRoleKeys && dec.actorRoleKeys.length > 0 && (
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  [{dec.actorRoleKeys.join(', ')}]
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {formatDate(dec.createdAt, true)}
                            </span>
                          </div>
                          {dec.comment && (
                            <p className="text-foreground">&ldquo;{dec.comment}&rdquo;</p>
                          )}
                          {dec.delegatedTo && (
                            <p className="text-[11px] text-blue-700 dark:text-blue-300">
                              Delegated to: {resolveOperatorDisplay(dec.delegatedTo, operatorDir)}
                            </p>
                          )}
                          {dec.escalatedTo && (
                            <p className="text-[11px] text-purple-700 dark:text-purple-300">
                              Escalated to: {resolveOperatorDisplay(dec.escalatedTo, operatorDir)}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Retry Execution (FEATURE_OVERRIDE only) */}
                {detailEligibility.isFeatureOverride &&
                  detail.approval.status === 'APPROVED' &&
                  detail.approval.executionStatus !== 'EXECUTED' && (
                    <div className="p-4 rounded-xl border border-purple-300/60 bg-purple-50/40 dark:bg-purple-950/20 dark:border-purple-800 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="font-bold text-foreground">
                            Approved Feature Override Execution
                          </h4>
                          <p className="text-[11px] text-muted-foreground">
                            {detailEligibility.canRetryExecution
                              ? 'Eligible to retry scoped execution on the backend.'
                              : detailEligibility.retryBlockedReason}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={!detailEligibility.canRetryExecution || retrySubmitting}
                          onClick={() => void handleRetryExecution()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-semibold hover:bg-purple-700 disabled:opacity-50"
                        >
                          <RotateCw
                            className={`w-3.5 h-3.5 ${retrySubmitting ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          {retrySubmitting ? 'Retrying…' : 'Retry Execution'}
                        </button>
                      </div>
                    </div>
                  )}

                {/* Decision Form or Dedicated Workflow Notice */}
                {detailEligibility.isDedicatedBillingCategory ? (
                  <AlertBanner variant="warning" title="Dedicated Billing Workflow Required">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {getApprovalCategoryRouteHint(detail.approval.category)?.dedicatedNote}
                      </span>
                      {getApprovalCategoryRouteHint(detail.approval.category) && (
                        <Link
                          href={getApprovalCategoryRouteHint(detail.approval.category)!.href}
                          className="font-semibold underline whitespace-nowrap"
                        >
                          {getApprovalCategoryRouteHint(detail.approval.category)!.label} →
                        </Link>
                      )}
                    </div>
                  </AlertBanner>
                ) : detailEligibility.isFinalized ? (
                  <div className="p-3.5 rounded-xl border border-border bg-muted/30 text-muted-foreground">
                    This approval request is finalized ({detail.approval.status}). No further decisions are permitted.
                  </div>
                ) : !canDecideApprovals ? (
                  <div className="p-3.5 rounded-xl border border-border bg-muted/30 text-muted-foreground flex items-center gap-2">
                    <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      Recording decisions requires{' '}
                      <code className="font-mono">operations.approvals.manage</code>.
                    </span>
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => void handleDecisionSubmit(e)}
                    className="p-4 rounded-xl border border-border bg-muted/20 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-foreground">
                        Record Governance Decision
                      </h4>
                      {detailEligibility.isWorkflowOnly && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-muted text-muted-foreground border border-border">
                          WORKFLOW_ONLY (no automatic execution)
                        </span>
                      )}
                    </div>

                    {decisionFeedback && (
                      <div
                        role="status"
                        className="p-2.5 rounded-lg border border-emerald-300/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 font-medium"
                      >
                        {decisionFeedback}
                      </div>
                    )}

                    {decisionError && <OperationsErrorBanner error={decisionError} />}

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {(
                        [
                          {
                            action: 'APPROVE',
                            label: 'Approve',
                            enabled: detailEligibility.canApprove,
                            reason: detailEligibility.approveBlockedReason,
                            icon: CheckCircle2,
                          },
                          {
                            action: 'REJECT',
                            label: 'Reject',
                            enabled: detailEligibility.canReject,
                            reason: detailEligibility.rejectBlockedReason,
                            icon: XCircle,
                          },
                          {
                            action: 'REQUEST_INFO',
                            label: 'Request Info',
                            enabled: detailEligibility.canRequestInfo,
                            reason: detailEligibility.requestInfoBlockedReason,
                            icon: ShieldAlert,
                          },
                          {
                            action: 'PROVIDE_INFO',
                            label: 'Provide Info',
                            enabled: detailEligibility.canProvideInfo,
                            reason: detailEligibility.provideInfoBlockedReason,
                            icon: CheckSquare,
                          },
                          {
                            action: 'DELEGATE',
                            label: 'Delegate',
                            enabled: detailEligibility.canDelegate,
                            reason: detailEligibility.delegateBlockedReason,
                            icon: UserCheck,
                          },
                          {
                            action: 'ESCALATE',
                            label: 'Escalate',
                            enabled: detailEligibility.canEscalate,
                            reason: detailEligibility.escalateBlockedReason,
                            icon: ShieldAlert,
                          },
                          {
                            action: 'CANCEL',
                            label: 'Cancel (Requester)',
                            enabled: detailEligibility.canCancel,
                            reason: detailEligibility.cancelBlockedReason,
                            icon: Ban,
                          },
                        ] as const
                      ).map((btn) => {
                        const Icon = btn.icon;
                        const selected = decisionAction === btn.action;
                        return (
                          <button
                            key={btn.action}
                            type="button"
                            disabled={!btn.enabled}
                            title={btn.reason ?? undefined}
                            onClick={() => {
                              setDecisionActionChoice(btn.action);
                              setDecisionConfirmed(false);
                              setDecisionError(null);
                            }}
                            className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-[11px] font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                              selected
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border bg-card text-foreground hover:bg-muted'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{btn.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {decisionAction === 'DELEGATE' && (
                      <div className="space-y-1">
                        <label className="font-semibold text-foreground block">
                          Delegate To Operator UUID *
                        </label>
                        {operators.length > 0 ? (
                          <select
                            value={delegatedTo}
                            onChange={(e) => setDelegatedTo(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                          >
                            <option value="">Select authorized operator…</option>
                            {operators
                              .filter(
                                (op) =>
                                  op.id.toLowerCase() !== user?.id?.toLowerCase() &&
                                  op.id.toLowerCase() !==
                                    detail.approval.requestedBy.toLowerCase()
                              )
                              .map((op) => (
                                <option key={op.id} value={op.id}>
                                  {op.displayName || op.email} ({op.primaryRoleKey})
                                </option>
                              ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            required
                            value={delegatedTo}
                            onChange={(e) => setDelegatedTo(e.target.value)}
                            placeholder="Operator UUID"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
                          />
                        )}
                      </div>
                    )}

                    {decisionAction === 'ESCALATE' && (
                      <div className="space-y-1">
                        <label className="font-semibold text-foreground block">
                          Escalate To Oversight Operator (platform_owner / super_admin) *
                        </label>
                        {oversightOperatorOptions.length > 0 ? (
                          <select
                            value={escalatedTo}
                            onChange={(e) => setEscalatedTo(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                          >
                            <option value="">Select oversight operator…</option>
                            {oversightOperatorOptions
                              .filter(
                                (op) =>
                                  op.id.toLowerCase() !==
                                  detail.approval.requestedBy.toLowerCase()
                              )
                              .map((op) => (
                                <option key={op.id} value={op.id}>
                                  {op.displayName || op.email} ({op.primaryRoleKey})
                                </option>
                              ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            required
                            value={escalatedTo}
                            onChange={(e) => setEscalatedTo(e.target.value)}
                            placeholder="Oversight operator UUID"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
                          />
                        )}
                        <p className="text-[11px] text-muted-foreground">
                          Backend validates target oversight role and active operations.approvals.manage permission authoritatively.
                        </p>
                      </div>
                    )}

                    <div className="space-y-1">
                      <label className="font-semibold text-foreground block">
                        Audit Rationale / Comment (3–1000 chars) *
                      </label>
                      <textarea
                        rows={3}
                        required
                        minLength={3}
                        maxLength={1000}
                        value={decisionComment}
                        onChange={(e) => setDecisionComment(e.target.value)}
                        placeholder="Provide clear audit justification for this decision..."
                        className="w-full p-2.5 rounded-lg border border-border bg-background text-foreground"
                      />
                    </div>

                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={decisionConfirmed}
                        onChange={(e) => setDecisionConfirmed(e.target.checked)}
                        className="mt-0.5 rounded border-border"
                      />
                      <span className="text-[11px] text-muted-foreground">
                        I confirm this <strong>{decisionAction}</strong> decision is accurate and should be permanently logged in the audit ledger with an idempotency key.
                      </span>
                    </label>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={decisionSubmitting || !decisionConfirmed}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50"
                      >
                        {decisionSubmitting
                          ? 'Submitting…'
                          : `Submit ${decisionAction}`}
                      </button>
                    </div>
                  </form>
                )}
              </>
            ) : null}
          </div>
        </Modal>
      )}

      {/* Submit Generic Approval Request Modal */}
      {isSubmitOpen && (
        <Modal
          isOpen
          onClose={() => !subSubmitting && setIsSubmitOpen(false)}
          size="lg"
          title="Submit Generic Approval Request"
          description="Submits to POST /api/platform/v1/approvals (billing categories excluded — use SA-07)."
        >
          <form onSubmit={(e) => void handleSubmitNewApproval(e)} className="space-y-3 text-xs">
            <AlertBanner variant="warning" title="No Backend Idempotency Key (TD-SA08-003)">
              This endpoint does not accept an <code className="font-mono">Idempotency-Key</code>. If a network error occurs, refresh the approvals queue before resubmitting to avoid duplicates.
            </AlertBanner>

            {subValidationError && (
              <div className="p-2.5 rounded-lg border border-rose-300 bg-rose-50/70 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 font-medium">
                {subValidationError}
              </div>
            )}
            {subError && <OperationsErrorBanner error={subError} />}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-foreground block mb-1">
                  Category *
                </label>
                <select
                  value={subCategory}
                  onChange={(e) => {
                    const next = e.target.value as GenericApprovalSubmittableCategory;
                    setSubCategory(next);
                    if (DUAL_APPROVAL_REQUIRED_CATEGORIES.has(next)) {
                      setSubDual(true);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                >
                  {GENERIC_APPROVAL_SUBMITTABLE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {formatOperationsEnumLabel(cat)}
                      {DUAL_APPROVAL_REQUIRED_CATEGORIES.has(cat) ? ' (Dual Approval)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-foreground block mb-1">
                  Priority *
                </label>
                <select
                  value={subPriority}
                  onChange={(e) =>
                    setSubPriority(
                      e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
                    )
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                >
                  {PLATFORM_EXCEPTION_SEVERITIES.map((sev) => (
                    <option key={sev} value={sev}>
                      {sev}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-foreground block mb-1">
                  Target Organization{' '}
                  {TENANT_SCOPED_APPROVAL_CATEGORIES.has(subCategory) ? '*' : '(Optional)'}
                </label>
                {orgs.length > 0 ? (
                  <select
                    value={subTenantId}
                    onChange={(e) => setSubTenantId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                  >
                    <option value="">
                      {TENANT_SCOPED_APPROVAL_CATEGORIES.has(subCategory)
                        ? 'Select organization…'
                        : 'Global Platform'}
                    </option>
                    {orgs.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} ({o.code})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    required={TENANT_SCOPED_APPROVAL_CATEGORIES.has(subCategory)}
                    value={subTenantId}
                    onChange={(e) => setSubTenantId(e.target.value)}
                    placeholder="Organization UUID"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
                  />
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold text-foreground block mb-1">SLA Hours</label>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={subSlaHours}
                    onChange={(e) => setSubSlaHours(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                  />
                </div>
                <div>
                  <label className="font-semibold text-foreground block mb-1">Expiry Hours</label>
                  <input
                    type="number"
                    min={1}
                    max={2160}
                    value={subExpiresHours}
                    onChange={(e) => setSubExpiresHours(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-foreground block mb-1">
                  Resource Type *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={subResourceType}
                  onChange={(e) => setSubResourceType(e.target.value)}
                  placeholder="organization / feature_override / operation"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
                />
              </div>
              <div>
                <label className="font-semibold text-foreground block mb-1">
                  Resource ID *
                </label>
                <input
                  type="text"
                  required
                  minLength={1}
                  maxLength={120}
                  value={subResourceId}
                  onChange={(e) => setSubResourceId(e.target.value)}
                  placeholder="Target record ID or key"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-mono"
                />
              </div>
            </div>

            <div>
              <label className="font-semibold text-foreground block mb-1">Title *</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={200}
                value={subTitle}
                onChange={(e) => setSubTitle(e.target.value)}
                placeholder="Concise summary of the requested action"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>

            <div>
              <label className="font-semibold text-foreground block mb-1">Summary *</label>
              <textarea
                rows={2}
                required
                minLength={3}
                maxLength={2000}
                value={subSummary}
                onChange={(e) => setSubSummary(e.target.value)}
                placeholder="Context and completed prerequisite checks"
                className="w-full p-2.5 rounded-lg border border-border bg-background text-foreground"
              />
            </div>

            {/* Category-Specific Strict Payload Fields */}
            {subCategory === 'FEATURE_OVERRIDE' ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-muted/30 border border-border">
                <div>
                  <label className="font-semibold text-foreground block mb-1">Target Type</label>
                  <select
                    value={subTargetType}
                    onChange={(e) => setSubTargetType(e.target.value as 'FEATURE' | 'MODULE')}
                    className="w-full px-2 py-1.5 rounded border border-border bg-background"
                  >
                    <option value="FEATURE">FEATURE</option>
                    <option value="MODULE">MODULE</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-foreground block mb-1">Target Key/ID *</label>
                  <input
                    type="text"
                    required
                    value={subTargetKey}
                    onChange={(e) => setSubTargetKey(e.target.value)}
                    placeholder="e.g. biAnalytics"
                    className="w-full px-2 py-1.5 rounded border border-border bg-background font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-foreground block mb-1">Effect</label>
                  <select
                    value={subEffect}
                    onChange={(e) => setSubEffect(e.target.value as 'ALLOW' | 'DENY')}
                    className="w-full px-2 py-1.5 rounded border border-border bg-background"
                  >
                    <option value="ALLOW">ALLOW</option>
                    <option value="DENY">DENY</option>
                  </select>
                </div>
              </div>
            ) : subCategory === 'EXCEPTIONAL_OPERATION' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-muted/30 border border-border">
                <div>
                  <label className="font-semibold text-foreground block mb-1">Operation Code *</label>
                  <input
                    type="text"
                    required
                    value={subOperationCode}
                    onChange={(e) => setSubOperationCode(e.target.value)}
                    placeholder="e.g. TENANT_DATA_REINDEX"
                    className="w-full px-2 py-1.5 rounded border border-border bg-background font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-foreground block mb-1">Justification *</label>
                  <input
                    type="text"
                    required
                    minLength={5}
                    value={subJustification}
                    onChange={(e) => setSubJustification(e.target.value)}
                    placeholder="Operational rationale"
                    className="w-full px-2 py-1.5 rounded border border-border bg-background"
                  />
                </div>
              </div>
            ) : subCategory === 'SUPPORT_ACCESS' || subCategory === 'BREAK_GLASS_ACCESS' ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-muted/30 border border-border">
                <div className="sm:col-span-2">
                  <label className="font-semibold text-foreground block mb-1">Justification *</label>
                  <input
                    type="text"
                    required
                    minLength={5}
                    value={subJustification}
                    onChange={(e) => setSubJustification(e.target.value)}
                    placeholder="Why elevated/support review is required"
                    className="w-full px-2 py-1.5 rounded border border-border bg-background"
                  />
                </div>
                <div>
                  <label className="font-semibold text-foreground block mb-1">Duration (mins)</label>
                  <input
                    type="number"
                    min={5}
                    max={480}
                    value={subDurationMins}
                    onChange={(e) => setSubDurationMins(e.target.value)}
                    className="w-full px-2 py-1.5 rounded border border-border bg-background"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-muted/30 border border-border">
                <div>
                  <label className="font-semibold text-foreground block mb-1">Lifecycle Reason</label>
                  <input
                    type="text"
                    value={subReason}
                    onChange={(e) => setSubReason(e.target.value)}
                    placeholder="Optional lifecycle transition reason"
                    className="w-full px-2 py-1.5 rounded border border-border bg-background"
                  />
                </div>
                <div>
                  <label className="font-semibold text-foreground block mb-1">Additional Notes</label>
                  <input
                    type="text"
                    value={subNotes}
                    onChange={(e) => setSubNotes(e.target.value)}
                    placeholder="Optional notes"
                    className="w-full px-2 py-1.5 rounded border border-border bg-background"
                  />
                </div>
              </div>
            )}

            {!DUAL_APPROVAL_REQUIRED_CATEGORIES.has(subCategory) && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={subDual}
                  onChange={(e) => setSubDual(e.target.checked)}
                />
                <span>Request dual approval (2 distinct approvers required)</span>
              </label>
            )}

            <p className="text-[11px] text-muted-foreground">
              {subCategory === 'FEATURE_OVERRIDE'
                ? 'FEATURE_OVERRIDE auto-executes upon dual approval with platform_owner/super_admin oversight.'
                : subCategory === 'BREAK_GLASS_ACCESS'
                ? 'WORKFLOW_ONLY: records governance approval only (no actual privilege elevation — see TD-SA05-003).'
                : 'WORKFLOW_ONLY: records approval history only and does not automatically execute tenant lifecycle changes.'}
            </p>

            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={subConfirmed}
                onChange={(e) => setSubConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span className="text-[11px] text-muted-foreground">
                I confirm this request contains no secrets or unnecessary personal data and should be created in the live approvals ledger.
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                disabled={subSubmitting}
                onClick={() => setIsSubmitOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-border"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={subSubmitting || !subConfirmed}
                className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold hover:bg-primary/90 disabled:opacity-50"
              >
                {subSubmitting ? 'Submitting…' : 'Submit Request'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
