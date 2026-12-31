'use client';

import { useEffect, useState } from 'react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { platformService } from '@/lib/api/platformService';
import { getPlatformDataSourceMode, PlatformApiError } from '@/lib/api/dataSource';
import {
  platformQueryInvalidator,
  platformQueryKeys,
} from '@/lib/api/queryUtils';
import type { ChromeLiveMetricsSnapshot } from '@/lib/chrome/platformChromeHelpers';

const CHROME_METRICS_TTL_MS = 60_000;

interface ChromeCacheEntry {
  scopeKey: string;
  data: ChromeLiveMetricsSnapshot;
  fetchedAtMs: number;
  inFlight: Promise<void> | null;
  controller: AbortController | null;
}

const EMPTY_SNAPSHOT: ChromeLiveMetricsSnapshot = {
  overview: null,
  monitoring: null,
};

let cacheEntry: ChromeCacheEntry | null = null;
const listeners = new Set<() => void>();
let invalidationUnsub: (() => void) | null = null;

function notifyListeners() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Never break sibling subscribers
    }
  }
}

function abortActiveFetch() {
  if (cacheEntry?.controller) {
    cacheEntry.controller.abort();
    cacheEntry.controller = null;
  }
  if (cacheEntry) {
    cacheEntry.inFlight = null;
  }
}

function ensureInvalidationSubscription() {
  if (invalidationUnsub) return;
  invalidationUnsub = platformQueryInvalidator.subscribe((prefix) => {
    if (
      platformQueryInvalidator.matches(platformQueryKeys.overview(), prefix) ||
      platformQueryInvalidator.matches(prefix, platformQueryKeys.overview())
    ) {
      if (cacheEntry) {
        cacheEntry.fetchedAtMs = 0;
        notifyListeners();
      }
    }
  });
}

export function resetPlatformChromeMetricsCache(): void {
  abortActiveFetch();
  cacheEntry = null;
  notifyListeners();
}

function fetchChromeMetrics(
  scopeKey: string,
  canOverview: boolean,
  canMonitoring: boolean,
  force = false
): void {
  if (!canOverview && !canMonitoring) {
    cacheEntry = {
      scopeKey,
      data: EMPTY_SNAPSHOT,
      fetchedAtMs: Date.now(),
      inFlight: null,
      controller: null,
    };
    return;
  }

  const now = Date.now();
  const isFresh =
    cacheEntry &&
    cacheEntry.scopeKey === scopeKey &&
    cacheEntry.fetchedAtMs > 0 &&
    now - cacheEntry.fetchedAtMs < CHROME_METRICS_TTL_MS;

  if (!force && cacheEntry && cacheEntry.scopeKey === scopeKey) {
    if (cacheEntry.inFlight || isFresh) {
      return;
    }
  }

  if (cacheEntry && cacheEntry.scopeKey !== scopeKey) {
    abortActiveFetch();
  }

  const controller = new AbortController();
  const previousData =
    cacheEntry && cacheEntry.scopeKey === scopeKey
      ? cacheEntry.data
      : EMPTY_SNAPSHOT;

  const entry: ChromeCacheEntry = {
    scopeKey,
    data: previousData,
    fetchedAtMs: cacheEntry?.scopeKey === scopeKey ? cacheEntry.fetchedAtMs : 0,
    inFlight: null,
    controller,
  };
  cacheEntry = entry;

  const reqOpts = {
    signal: controller.signal,
    suppressForbiddenHandler: true,
  };

  const tasks: Promise<void>[] = [];
  let nextOverview = canOverview ? previousData.overview : null;
  let nextMonitoring = canMonitoring ? previousData.monitoring : null;

  if (canOverview) {
    tasks.push(
      platformService.getOverviewMetrics(reqOpts).then(
        (res) => {
          nextOverview = res.data;
        },
        (err) => {
          if (err instanceof PlatformApiError && err.isCancelled()) {
            return;
          }
          // Fail closed: hide badge on 403/401/error; never fall back to fixtures.
          nextOverview = null;
        }
      )
    );
  }

  if (canMonitoring) {
    tasks.push(
      platformService.getSystemMonitoring(reqOpts).then(
        (res) => {
          nextMonitoring = res.data;
        },
        (err) => {
          if (err instanceof PlatformApiError && err.isCancelled()) {
            return;
          }
          // Fail closed: hide badge/dot on 403/401/error; never fall back to fixtures.
          nextMonitoring = null;
        }
      )
    );
  }

  entry.inFlight = Promise.allSettled(tasks)
    .then(() => undefined)
    .finally(() => {
      if (cacheEntry !== entry || controller.signal.aborted) return;
      entry.data = {
        overview: nextOverview,
        monitoring: nextMonitoring,
      };
      entry.fetchedAtMs = Date.now();
      entry.inFlight = null;
      entry.controller = null;
      notifyListeners();
    });
}

/**
 * Shared single-flight cached live chrome metrics for desktop & mobile Sidebars.
 * Executes at most 2 authorized read requests (`GET /overview` and `GET /monitoring/health`)
 * per auth scope and TTL window, avoiding duplicate requests on navigation or dual sidebar mount.
 */
export function usePlatformChromeMetrics(): ChromeLiveMetricsSnapshot {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === 'api';
  const isAuthenticated = authState === 'AUTHENTICATED';

  const canOverview = isApiMode && isAuthenticated && can('platform.overview.read');
  const canMonitoring = isApiMode && isAuthenticated && can('system.operations.read');

  const scopeKey =
    isApiMode && isAuthenticated
      ? `${user?.id ?? 'anon'}:${canOverview ? 1 : 0}:${canMonitoring ? 1 : 0}`
      : 'inactive';

  const [, setTick] = useState(0);

  useEffect(() => {
    const onUpdate = () => setTick((t) => t + 1);
    listeners.add(onUpdate);
    ensureInvalidationSubscription();
    return () => {
      listeners.delete(onUpdate);
    };
  }, []);

  useEffect(() => {
    if (scopeKey === 'inactive') {
      if (cacheEntry) {
        resetPlatformChromeMetricsCache();
      }
      return;
    }
    fetchChromeMetrics(scopeKey, canOverview, canMonitoring);
  }, [scopeKey, canOverview, canMonitoring]);

  if (scopeKey === 'inactive' || !cacheEntry || cacheEntry.scopeKey !== scopeKey) {
    return EMPTY_SNAPSHOT;
  }

  return cacheEntry.data;
}
