'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import {
  getPlatformDataSourceMode,
  PlatformApiError,
} from '@/lib/api/dataSource';
import { platformService } from '@/lib/api/platformService';
import {
  platformQueryInvalidator,
  platformQueryKeys,
} from '@/lib/api/queryUtils';
import {
  isValidOrganizationUuid,
  normalizeOrganizationId,
  type OrganizationProvisioningViewModel,
} from '@/lib/organizations/organizationDetailsMapper';
import type { ProvisioningDryRunViewModel } from '@/lib/organizations/provisioningDryRunMapper';
import {
  ProvisioningExecutionAttemptTracker,
  type ProvisioningHistoryBaselineSnapshot,
} from '@/lib/organizations/provisioningExecutionIdempotency';
import {
  classifyProvisioningExecutionError,
  evaluateExecuteReadinessGate,
  evaluateProvisioningHistoryVerification,
  mapProvisioningExecutionDto,
  resolveExecutePermissionState,
  sanitizeExecutionText,
  type ExecutePermissionResolution,
  type ExecuteReadinessGate,
  type ProvisioningExecutionErrorState,
  type ProvisioningExecutionViewModel,
  type ProvisioningHistoryVerificationResult,
} from '@/lib/organizations/provisioningExecutionMapper';

export type ProvisioningExecutionPhase =
  | 'idle'
  | 'executing'
  | 'succeeded'
  | 'failed'
  | 'uncertain'
  | 'conflict_blocked';

interface ScopedExecutionState {
  scopeKey: string;
  phase: ProvisioningExecutionPhase;
  isConfirmOpen: boolean;
  isVerifyingHistory: boolean;
  result: ProvisioningExecutionViewModel | null;
  executedAtMs: number | null;
  error: ProvisioningExecutionErrorState | null;
  verification: ProvisioningHistoryVerificationResult | null;
  backendDenied: boolean;
  canRetrySameKey: boolean;
}

const INITIAL_STATE: ScopedExecutionState = {
  scopeKey: 'inactive',
  phase: 'idle',
  isConfirmOpen: false,
  isVerifyingHistory: false,
  result: null,
  executedAtMs: null,
  error: null,
  verification: null,
  backendDenied: false,
  canRetrySameKey: false,
};

export interface UseProvisioningExecutionParams {
  organizationId: string;
  previewResult: ProvisioningDryRunViewModel | null;
  provisioningHistory: OrganizationProvisioningViewModel | null;
  isHistoryLoaded: boolean;
  onHistoryRefresh?: () => void;
}

export interface UseProvisioningExecutionResult {
  isApiMode: boolean;
  organizationId: string;
  isValidId: boolean;
  permission: ExecutePermissionResolution;
  gate: ExecuteReadinessGate;
  phase: ProvisioningExecutionPhase;
  isConfirmOpen: boolean;
  isExecuting: boolean;
  isVerifyingHistory: boolean;
  result: ProvisioningExecutionViewModel | null;
  isPreviewStaleAfterExecution: boolean;
  error: ProvisioningExecutionErrorState | null;
  verification: ProvisioningHistoryVerificationResult | null;
  backendDenied: boolean;
  canRetrySameKey: boolean;
  canResetAfterVerification: boolean;
  openConfirmDialog: () => void;
  closeConfirmDialog: () => void;
  confirmAndExecute: () => void;
  retrySameAttempt: () => void;
  verifyProvisioningHistory: () => void;
  acknowledgeAndReset: () => void;
}

/**
 * Manages deliberate, confirmed, idempotent execution of Phase 87J real
 * tenant provisioning for a single organization inside Super Admin.
 *
 * Guarantees:
 * - Never runs automatically on mount, preview, tab switch, or refresh.
 * - Strictly requires `tenants.provisioning.execute` in authenticated snapshot.
 * - Requires explicit confirmation dialog before any POST is sent.
 * - Sends `{}` payload with CSPRNG `Idempotency-Key` header exclusively.
 * - Zero browser storage, zero URL persistence, zero logging of idempotency keys.
 * - Zero automatic retries on network errors, timeouts, 5xx, 409, or 401 refresh.
 * - Blocks new executions while outcome is uncertain or in key conflict.
 * - Clears in-memory state and aborts in-flight requests when organization,
 *   authenticated user, or permission state changes.
 */
export function useProvisioningExecution({
  organizationId: rawOrganizationId,
  previewResult,
  provisioningHistory,
  isHistoryLoaded,
  onHistoryRefresh,
}: UseProvisioningExecutionParams): UseProvisioningExecutionResult {
  const { authState, session, user } = usePlatformAuth();
  const isApiMode =
    process.env.NODE_ENV === 'production' ||
    getPlatformDataSourceMode() === 'api';

  const normalizedId = normalizeOrganizationId(rawOrganizationId);
  const isValidId = isValidOrganizationUuid(normalizedId);
  const canonicalId = isValidId ? normalizedId.toLowerCase() : '';
  const userId = user?.id ?? null;

  const permission = useMemo(
    () =>
      resolveExecutePermissionState({
        isApiMode,
        authState,
        hasSession: Boolean(session),
        permissionIds: session?.permissionIds,
      }),
    [isApiMode, authState, session]
  );

  const scopeKey =
    isApiMode && authState === 'AUTHENTICATED' && isValidId && userId
      ? `${userId}:${canonicalId}:${permission.status}`
      : 'inactive';

  const [state, setState] = useState<ScopedExecutionState>(INITIAL_STATE);

  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const verifyAbortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const verifyInFlightRef = useRef(false);
  const attemptTrackerRef = useRef(new ProvisioningExecutionAttemptTracker());
  const activeScopeRef = useRef(scopeKey);
  const activeOrgRef = useRef(canonicalId);
  const activeUserRef = useRef(userId);
  const authStateRef = useRef(authState);

  useEffect(() => {
    activeScopeRef.current = scopeKey;
    activeOrgRef.current = canonicalId;
    activeUserRef.current = userId;
    authStateRef.current = authState;
  }, [scopeKey, canonicalId, userId, authState]);

  // Abort any in-flight execution/verification and clear in-memory idempotency
  // state immediately whenever the organization, authenticated user, or
  // permission status changes (or on unmount).
  useEffect(() => {
    const tracker = attemptTrackerRef.current;
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      verifyAbortRef.current?.abort();
      verifyAbortRef.current = null;
      inFlightRef.current = false;
      verifyInFlightRef.current = false;
      tracker.clearAttempt();
      epochRef.current += 1;
    };
  }, [scopeKey]);

  const sameScope = state.scopeKey === scopeKey && scopeKey !== 'inactive';
  const effectivePhase: ProvisioningExecutionPhase = sameScope
    ? state.phase
    : 'idle';
  const effectiveIsConfirmOpen = sameScope ? state.isConfirmOpen : false;
  const effectiveIsExecuting = effectivePhase === 'executing';
  const effectiveIsVerifyingHistory = sameScope
    ? state.isVerifyingHistory
    : false;
  const effectiveResult = sameScope ? state.result : null;
  const effectiveExecutedAtMs = sameScope ? state.executedAtMs : null;
  const effectiveError = sameScope ? state.error : null;
  const effectiveVerification = sameScope ? state.verification : null;
  const effectiveBackendDenied = sameScope ? state.backendDenied : false;
  const effectiveCanRetrySameKey = sameScope ? state.canRetrySameKey : false;

  const hasUnresolvedOutcome =
    effectivePhase === 'uncertain' || effectivePhase === 'conflict_blocked';
  const isConflictBlocked = effectivePhase === 'conflict_blocked';

  const gate = useMemo(
    () =>
      evaluateExecuteReadinessGate({
        isApiMode,
        isValidId,
        permission,
        backendDenied: effectiveBackendDenied,
        isExecuting: effectiveIsExecuting,
        hasUnresolvedOutcome,
        isConflictBlocked,
        previewResult,
      }),
    [
      isApiMode,
      isValidId,
      permission,
      effectiveBackendDenied,
      effectiveIsExecuting,
      hasUnresolvedOutcome,
      isConflictBlocked,
      previewResult,
    ]
  );

  const canResetAfterVerification =
    effectivePhase === 'succeeded' ||
    effectivePhase === 'failed' ||
    effectiveVerification?.status === 'verified_completed' ||
    effectiveVerification?.status === 'verified_failed';

  const isPreviewStaleAfterExecution = useMemo(() => {
    if (!effectiveResult || !previewResult || effectiveExecutedAtMs === null) {
      return false;
    }
    const previewMs = Date.parse(previewResult.evaluatedAt);
    return !Number.isNaN(previewMs) && previewMs <= effectiveExecutedAtMs;
  }, [effectiveResult, previewResult, effectiveExecutedAtMs]);

  const openConfirmDialog = useCallback(() => {
    if (!gate.allowed || inFlightRef.current) return;
    setState((prev) => ({
      scopeKey,
      phase: prev.scopeKey === scopeKey ? prev.phase : 'idle',
      isConfirmOpen: true,
      isVerifyingHistory: false,
      result: prev.scopeKey === scopeKey ? prev.result : null,
      executedAtMs: prev.scopeKey === scopeKey ? prev.executedAtMs : null,
      error: null,
      verification: null,
      backendDenied: prev.scopeKey === scopeKey ? prev.backendDenied : false,
      canRetrySameKey: false,
    }));
  }, [gate.allowed, scopeKey]);

  const closeConfirmDialog = useCallback(() => {
    if (inFlightRef.current) return;
    setState((prev) =>
      prev.scopeKey === scopeKey
        ? { ...prev, isConfirmOpen: false }
        : prev
    );
  }, [scopeKey]);

  const dispatchExecution = useCallback(
    (mode: 'fresh' | 'retry_same_key') => {
      if (
        !isApiMode ||
        !isValidId ||
        !permission.canExecute ||
        inFlightRef.current
      ) {
        return;
      }

      const requestScope = scopeKey;
      const requestOrgId = canonicalId;
      const requestUserId = userId;
      if (requestScope === 'inactive' || !requestUserId) {
        return;
      }

      if (mode === 'fresh' && !gate.allowed) {
        return;
      }

      const baseline: ProvisioningHistoryBaselineSnapshot = {
        baselineLoaded: isHistoryLoaded,
        knownJobIds: (provisioningHistory?.jobs ?? []).map((j) => j.id),
        latestJobId: provisioningHistory?.latestJob?.id ?? null,
        latestJobAttemptCount:
          provisioningHistory?.latestJob?.attemptCount ?? null,
        submittedAtMs: Date.now(),
      };

      const keyAcquisition =
        mode === 'retry_same_key'
          ? attemptTrackerRef.current.acquireSameKeyForRetry({
              userId: requestUserId,
              tenantId: requestOrgId,
              payload: {},
            })
          : attemptTrackerRef.current.beginNewAttempt({
              userId: requestUserId,
              tenantId: requestOrgId,
              payload: {},
              historyBaseline: baseline,
            });

      if (!keyAcquisition.ok) {
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      inFlightRef.current = true;
      const epoch = ++epochRef.current;

      setState({
        scopeKey: requestScope,
        phase: 'executing',
        isConfirmOpen: mode === 'fresh' ? true : false,
        isVerifyingHistory: false,
        result: null,
        executedAtMs: null,
        error: null,
        verification: null,
        backendDenied: false,
        canRetrySameKey: false,
      });

      platformService
        .executeTenantProvisioning(requestOrgId, {
          idempotencyKey: keyAcquisition.idempotencyKey,
          signal: controller.signal,
          suppressForbiddenHandler: true,
        })
        .then(
          (res) => {
            if (
              epoch !== epochRef.current ||
              controller.signal.aborted ||
              activeScopeRef.current !== requestScope ||
              activeOrgRef.current !== requestOrgId ||
              activeUserRef.current !== requestUserId
            ) {
              return;
            }
            attemptTrackerRef.current.markCompleted();
            const mapped = mapProvisioningExecutionDto(res.data, {
              httpStatus: res.httpStatus,
              headerReplayed: res.idempotencyReplayed,
            });
            setState({
              scopeKey: requestScope,
              phase: 'succeeded',
              isConfirmOpen: false,
              isVerifyingHistory: false,
              result: mapped,
              executedAtMs: Date.now(),
              error: null,
              verification: null,
              backendDenied: false,
              canRetrySameKey: false,
            });
          },
          (err) => {
            if (
              epoch !== epochRef.current ||
              controller.signal.aborted ||
              activeOrgRef.current !== requestOrgId ||
              activeUserRef.current !== requestUserId
            ) {
              return;
            }
            if (err instanceof PlatformApiError && err.isCancelled()) {
              return;
            }
            const classified = classifyProvisioningExecutionError(err, {
              activeIdempotencyKey:
                attemptTrackerRef.current.getActiveKeyForRedaction(),
              authState: authStateRef.current,
            });
            if (classified.kind === 'aborted') {
              return;
            }
            if (activeScopeRef.current !== requestScope) {
              return;
            }

            if (classified.isConflictBlocked) {
              attemptTrackerRef.current.markConflictBlocked();
              setState({
                scopeKey: requestScope,
                phase: 'conflict_blocked',
                isConfirmOpen: false,
                isVerifyingHistory: false,
                result: null,
                executedAtMs: null,
                error: classified,
                verification: null,
                backendDenied: false,
                canRetrySameKey: false,
              });
              return;
            }

            if (classified.isUncertainOutcome) {
              attemptTrackerRef.current.markUncertain({
                canRetrySameKey: classified.canRetrySameKey,
              });
              setState({
                scopeKey: requestScope,
                phase: 'uncertain',
                isConfirmOpen: false,
                isVerifyingHistory: false,
                result: null,
                executedAtMs: null,
                error: classified,
                verification: null,
                backendDenied: false,
                canRetrySameKey: classified.canRetrySameKey,
              });
              return;
            }

            // Deterministic rejection (400, 403, 404, 422, 429, domain 409, auth expired):
            // clear key so a later intentional attempt generates a fresh CSPRNG key.
            attemptTrackerRef.current.clearAttempt();
            setState({
              scopeKey: requestScope,
              phase: 'failed',
              isConfirmOpen: false,
              isVerifyingHistory: false,
              result: null,
              executedAtMs: null,
              error: classified,
              verification: null,
              backendDenied: classified.kind === 'permission_denied',
              canRetrySameKey: false,
            });
          }
        )
        .finally(() => {
          if (abortRef.current === controller) {
            abortRef.current = null;
            inFlightRef.current = false;
          }
        });
    },
    [
      isApiMode,
      isValidId,
      permission.canExecute,
      scopeKey,
      canonicalId,
      userId,
      gate.allowed,
      isHistoryLoaded,
      provisioningHistory,
    ]
  );

  const confirmAndExecute = useCallback(() => {
    dispatchExecution('fresh');
  }, [dispatchExecution]);

  const retrySameAttempt = useCallback(() => {
    if (!effectiveCanRetrySameKey || !userId || !isValidId) return;
    const canRetry = attemptTrackerRef.current.canSafelyRetrySameKey({
      userId,
      tenantId: canonicalId,
      payload: {},
    });
    if (!canRetry) return;
    dispatchExecution('retry_same_key');
  }, [effectiveCanRetrySameKey, userId, isValidId, canonicalId, dispatchExecution]);

  const verifyProvisioningHistory = useCallback(() => {
    if (
      !isApiMode ||
      !isValidId ||
      !userId ||
      verifyInFlightRef.current ||
      inFlightRef.current
    ) {
      return;
    }

    const requestScope = scopeKey;
    const requestOrgId = canonicalId;
    const requestUserId = userId;
    const snapshot = attemptTrackerRef.current.getHistoryBaseline();

    verifyAbortRef.current?.abort();
    const controller = new AbortController();
    verifyAbortRef.current = controller;
    verifyInFlightRef.current = true;

    setState((prev) =>
      prev.scopeKey === requestScope
        ? { ...prev, isVerifyingHistory: true }
        : prev
    );

    platformService
      .getTenantProvisioningHistory(requestOrgId, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (response) => {
          if (
            controller.signal.aborted ||
            activeScopeRef.current !== requestScope ||
            activeOrgRef.current !== requestOrgId ||
            activeUserRef.current !== requestUserId
          ) {
            return;
          }

          const verified = evaluateProvisioningHistoryVerification({
            history: response.data,
            snapshot,
            expectedTenantId: requestOrgId,
          });

          if (verified.status === 'verified_completed') {
            attemptTrackerRef.current.markCompleted();
            platformQueryInvalidator.invalidate(
              platformQueryKeys.organizations.detail(requestOrgId)
            );
            platformQueryInvalidator.invalidate(platformQueryKeys.overview());
            platformQueryInvalidator.invalidate(
              platformQueryKeys.subscriptions.all
            );
            platformQueryInvalidator.invalidate(platformQueryKeys.audit.all);
          } else if (verified.status === 'verified_failed') {
            attemptTrackerRef.current.clearAttempt();
            onHistoryRefresh?.();
          } else {
            onHistoryRefresh?.();
          }

          setState((prev) => {
            if (prev.scopeKey !== requestScope) return prev;
            const nextCanRetry =
              verified.status === 'verified_completed' ||
              verified.status === 'verified_failed' ||
              verified.status === 'still_in_progress'
                ? false
                : prev.canRetrySameKey;
            return {
              ...prev,
              isVerifyingHistory: false,
              verification: verified,
              canRetrySameKey: nextCanRetry,
            };
          });
        },
        (err) => {
          if (
            controller.signal.aborted ||
            activeScopeRef.current !== requestScope ||
            activeOrgRef.current !== requestOrgId ||
            activeUserRef.current !== requestUserId
          ) {
            return;
          }
          if (err instanceof PlatformApiError && err.isCancelled()) {
            return;
          }
          const safeMessage =
            err instanceof PlatformApiError
              ? sanitizeExecutionText(
                  err.message,
                  attemptTrackerRef.current.getActiveKeyForRedaction()
                )
              : 'Unable to reach the provisioning history endpoint.';
          setState((prev) =>
            prev.scopeKey === requestScope
              ? {
                  ...prev,
                  isVerifyingHistory: false,
                  verification: {
                    status: 'verification_failed',
                    title: 'History Verification Failed',
                    message: `${safeMessage} Execution remains blocked until provisioning history can be verified safely.`,
                    verifiedAt: new Date().toISOString(),
                    matchedJob: null,
                  },
                }
              : prev
          );
        }
      )
      .finally(() => {
        if (verifyAbortRef.current === controller) {
          verifyAbortRef.current = null;
          verifyInFlightRef.current = false;
        }
      });
  }, [isApiMode, isValidId, userId, scopeKey, canonicalId, onHistoryRefresh]);

  const acknowledgeAndReset = useCallback(() => {
    if (!canResetAfterVerification || inFlightRef.current) return;
    attemptTrackerRef.current.clearAttempt();
    setState({
      ...INITIAL_STATE,
      scopeKey,
      backendDenied: effectiveBackendDenied,
    });
  }, [canResetAfterVerification, scopeKey, effectiveBackendDenied]);

  return {
    isApiMode,
    organizationId: canonicalId || normalizedId,
    isValidId,
    permission,
    gate,
    phase: effectivePhase,
    isConfirmOpen: effectiveIsConfirmOpen,
    isExecuting: effectiveIsExecuting,
    isVerifyingHistory: effectiveIsVerifyingHistory,
    result: effectiveResult,
    isPreviewStaleAfterExecution,
    error: effectiveError,
    verification: effectiveVerification,
    backendDenied: effectiveBackendDenied,
    canRetrySameKey: effectiveCanRetrySameKey,
    canResetAfterVerification,
    openConfirmDialog,
    closeConfirmDialog,
    confirmAndExecute,
    retrySameAttempt,
    verifyProvisioningHistory,
    acknowledgeAndReset,
  };
}
