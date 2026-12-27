'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import {
  getPlatformDataSourceMode,
  PlatformApiError,
} from '@/lib/api/dataSource';
import { platformService } from '@/lib/api/platformService';
import {
  isValidOrganizationUuid,
  normalizeOrganizationId,
} from '@/lib/organizations/organizationDetailsMapper';
import {
  classifyProvisioningDryRunError,
  mapProvisioningDryRunDto,
  resolveDryRunPermissionState,
  type DryRunPermissionResolution,
  type ProvisioningDryRunErrorState,
  type ProvisioningDryRunViewModel,
} from '@/lib/organizations/provisioningDryRunMapper';

interface ScopedDryRunState {
  scopeKey: string;
  isLoading: boolean;
  result: ProvisioningDryRunViewModel | null;
  error: ProvisioningDryRunErrorState | null;
  backendDenied: boolean;
}

const INITIAL_STATE: ScopedDryRunState = {
  scopeKey: 'inactive',
  isLoading: false,
  result: null,
  error: null,
  backendDenied: false,
};

export interface UseProvisioningDryRunResult {
  isApiMode: boolean;
  organizationId: string;
  isValidId: boolean;
  permission: DryRunPermissionResolution;
  isLoading: boolean;
  result: ProvisioningDryRunViewModel | null;
  isPreviousResult: boolean;
  error: ProvisioningDryRunErrorState | null;
  backendDenied: boolean;
  canRunPreview: boolean;
  runPreview: () => void;
}

/**
 * Manages manual, read-only 8-stage provisioning dry-run previews for one organization.
 *
 * Guarantees:
 * - Never executes automatically on mount or tab change.
 * - Strictly scoped to `(authenticated platform user, canonical organizationId, permission state)`.
 * - Aborts in-flight requests on organization switch, permission/auth change, or unmount.
 * - Prevents duplicate submissions via synchronous `inFlightRef` guard.
 * - Never persists results in browser storage or caches across organizations.
 * - Never silently replaces or clears a prior result when a re-run fails for the same org/session.
 * - Never falls back to mock simulation results.
 */
export function useProvisioningDryRun(
  rawOrganizationId: string
): UseProvisioningDryRunResult {
  const { authState, session, user } = usePlatformAuth();
  const isApiMode =
    process.env.NODE_ENV === 'production' ||
    getPlatformDataSourceMode() === 'api';

  const normalizedId = normalizeOrganizationId(rawOrganizationId);
  const isValidId = isValidOrganizationUuid(normalizedId);
  const canonicalId = isValidId ? normalizedId.toLowerCase() : '';

  const permission = useMemo(
    () =>
      resolveDryRunPermissionState({
        isApiMode,
        authState,
        hasSession: Boolean(session),
        permissionIds: session?.permissionIds,
      }),
    [isApiMode, authState, session]
  );

  const scopeKey =
    isApiMode && authState === 'AUTHENTICATED' && isValidId && user?.id
      ? `${user.id}:${canonicalId}:${permission.status}`
      : 'inactive';

  const [state, setState] = useState<ScopedDryRunState>(INITIAL_STATE);

  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const activeScopeRef = useRef(scopeKey);
  const activeOrgRef = useRef(canonicalId);
  const activeUserRef = useRef(user?.id ?? null);
  const authStateRef = useRef(authState);

  useEffect(() => {
    activeScopeRef.current = scopeKey;
    activeOrgRef.current = canonicalId;
    activeUserRef.current = user?.id ?? null;
    authStateRef.current = authState;
  }, [scopeKey, canonicalId, user?.id, authState]);

  // Abort any in-flight request when scope changes or component unmounts.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      inFlightRef.current = false;
      epochRef.current += 1;
    };
  }, [scopeKey]);

  const sameScope = state.scopeKey === scopeKey && scopeKey !== 'inactive';
  const effectiveIsLoading = sameScope ? state.isLoading : false;
  const effectiveResult = sameScope ? state.result : null;
  const effectiveError = sameScope ? state.error : null;
  const effectiveBackendDenied = sameScope ? state.backendDenied : false;

  const canRunPreview =
    isApiMode &&
    isValidId &&
    permission.canExecute &&
    !effectiveBackendDenied &&
    !effectiveIsLoading;

  const runPreview = useCallback(() => {
    if (
      !isApiMode ||
      !isValidId ||
      !permission.canExecute ||
      inFlightRef.current ||
      (activeScopeRef.current === state.scopeKey && state.backendDenied)
    ) {
      return;
    }

    const requestScope = scopeKey;
    const requestOrgId = canonicalId;
    const requestUserId = user?.id ?? null;
    if (requestScope === 'inactive' || !requestUserId) {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    inFlightRef.current = true;
    const epoch = ++epochRef.current;

    setState((prev) => ({
      scopeKey: requestScope,
      isLoading: true,
      result: prev.scopeKey === requestScope ? prev.result : null,
      error: null,
      backendDenied: prev.scopeKey === requestScope ? prev.backendDenied : false,
    }));

    platformService
      .previewTenantProvisioningDryRun(requestOrgId, {
        signal: controller.signal,
        suppressForbiddenHandler: true,
      })
      .then(
        (response) => {
          if (
            epoch !== epochRef.current ||
            controller.signal.aborted ||
            activeScopeRef.current !== requestScope ||
            activeOrgRef.current !== requestOrgId ||
            activeUserRef.current !== requestUserId
          ) {
            return;
          }
          if (response.data.tenantId.toLowerCase() !== requestOrgId) {
            const mismatchErr = classifyProvisioningDryRunError(
              new PlatformApiError(
                'Dry-run response tenantId mismatch.',
                502,
                'INVALID_RESPONSE'
              ),
              authStateRef.current
            );
            setState((prev) => ({
              scopeKey: requestScope,
              isLoading: false,
              result: prev.scopeKey === requestScope ? prev.result : null,
              error: mismatchErr,
              backendDenied: false,
            }));
            return;
          }
          const mapped = mapProvisioningDryRunDto(response.data);
          setState({
            scopeKey: requestScope,
            isLoading: false,
            result: mapped,
            error: null,
            backendDenied: false,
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
          const classified = classifyProvisioningDryRunError(
            err,
            authStateRef.current
          );
          if (classified.kind === 'aborted') {
            return;
          }
          if (activeScopeRef.current !== requestScope) {
            return;
          }
          setState((prev) => ({
            scopeKey: requestScope,
            isLoading: false,
            // Preserve prior result for the same org/session when a re-run fails
            // so the UI never silently replaces or discards previous findings.
            result: prev.scopeKey === requestScope ? prev.result : null,
            error: classified,
            backendDenied: classified.kind === 'permission_denied',
          }));
        }
      )
      .finally(() => {
        if (abortRef.current === controller) {
          abortRef.current = null;
          inFlightRef.current = false;
        }
      });
  }, [
    isApiMode,
    isValidId,
    permission.canExecute,
    scopeKey,
    canonicalId,
    user?.id,
    state.scopeKey,
    state.backendDenied,
  ]);

  return {
    isApiMode,
    organizationId: canonicalId || normalizedId,
    isValidId,
    permission,
    isLoading: effectiveIsLoading,
    result: effectiveResult,
    isPreviousResult: Boolean(effectiveResult && effectiveError),
    error: effectiveError,
    backendDenied: effectiveBackendDenied,
    canRunPreview,
    runPreview,
  };
}
