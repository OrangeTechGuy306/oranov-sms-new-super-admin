'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users2,
} from 'lucide-react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { isPlatformCsrfErrorCode } from '@/lib/api/dataSource';
import {
  formatRecoveryCodesDownloadText,
  validateTotpSetupCode,
} from '@/lib/auth/onboardingFlow';
import {
  formatSessionRevocationReason,
  formatSessionTimestamp,
  getSessionDisplayStatus,
  parseSessionDeviceMetadata,
} from '@/lib/auth/sessionMetadata';
import type {
  PlatformActiveSessionItem,
  PlatformSessionPagination,
  PlatformSessionStatusFilter,
} from '@/lib/types/auth';

const PAGE_SIZE = 10;

const FILTER_TABS: Array<{
  id: PlatformSessionStatusFilter;
  label: string;
}> = [
  { id: 'ACTIVE', label: 'Active' },
  { id: 'ALL', label: 'All Sessions' },
  { id: 'REVOKED', label: 'Revoked' },
  { id: 'EXPIRED', label: 'Expired' },
];

type FeedbackState =
  | { variant: 'success'; title: string; message: string }
  | { variant: 'error'; title: string; message: string; errorCode?: string }
  | { variant: 'warning'; title: string; message: string; errorCode?: string }
  | null;

export function PlatformActiveSessionsPanel() {
  const router = useRouter();
  const {
    user,
    session,
    roleDetails,
    hasAnyPermission,
    listActiveSessions,
    revokeActiveSession,
    revokeOtherActiveSessions,
    logoutAll,
    regenerateMfaRecoveryCodes,
    isSimulatedAuth,
  } = usePlatformAuth();

  const [statusFilter, setStatusFilter] = useState<PlatformSessionStatusFilter>('ACTIVE');
  const [page, setPage] = useState(1);
  const [sessions, setSessions] = useState<PlatformActiveSessionItem[]>([]);
  const [pagination, setPagination] = useState<PlatformSessionPagination>({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPrevPage: false,
  });

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  const [revokeTarget, setRevokeTarget] = useState<PlatformActiveSessionItem | null>(null);
  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null);
  const [showRevokeOthersConfirm, setShowRevokeOthersConfirm] = useState(false);
  const [isBulkRevoking, setIsBulkRevoking] = useState(false);
  const [showLogoutAllConfirm, setShowLogoutAllConfirm] = useState(false);
  const [isLoggingOutAll, setIsLoggingOutAll] = useState(false);

  // Ephemeral MFA recovery-code regeneration state (never written to browser storage).
  const [showRegenForm, setShowRegenForm] = useState(false);
  const [regenPassword, setRegenPassword] = useState('');
  const [regenCode, setRegenCode] = useState('');
  const [showRegenPassword, setShowRegenPassword] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);
  const [regenErrorCode, setRegenErrorCode] = useState<string | null>(null);
  const [regeneratedCodes, setRegeneratedCodes] = useState<string[] | null>(null);
  const [copiedRegenCodes, setCopiedRegenCodes] = useState(false);
  const [regenSavedAck, setRegenSavedAck] = useState(false);

  const fetchSeqRef = useRef(0);
  const actionLockRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      setRegenPassword('');
      setRegenCode('');
      setRegeneratedCodes(null);
    };
  }, []);

  const canManageOperators = hasAnyPermission([
    'iam.users.read',
    'iam.roles.read',
    'iam.permissions.view',
  ]);

  const primaryRoleLabel = roleDetails[0]?.name || user?.role || 'Platform Operator';

  const applySessionsResult = useCallback(
    (
      seq: number,
      res: Awaited<ReturnType<typeof listActiveSessions>>
    ) => {
      if (seq !== fetchSeqRef.current) {
        return;
      }

      setIsLoading(false);
      setIsRefreshing(false);

      if (res.status === 'loaded') {
        setSessions(res.sessions);
        setPagination(res.pagination);
        return;
      }

      if (res.status === 'session_expired') {
        // PlatformAuthContext transitions to SESSION_EXPIRED and hides protected content.
        return;
      }

      if (res.status === 'rate_limited') {
        setIsRateLimited(true);
        setLoadError(res.error);
        return;
      }

      setLoadError(res.error || 'Unable to load platform sessions.');
    },
    []
  );

  const loadSessions = useCallback(
    async (opts: {
      targetPage: number;
      targetStatus: PlatformSessionStatusFilter;
      isRefresh?: boolean;
      clearFeedback?: boolean;
    }) => {
      const seq = ++fetchSeqRef.current;
      if (opts.clearFeedback) {
        setFeedback(null);
      }
      if (opts.isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setLoadError(null);
      setIsRateLimited(false);

      const res = await listActiveSessions({
        page: opts.targetPage,
        limit: PAGE_SIZE,
        status: opts.targetStatus,
      });

      applySessionsResult(seq, res);
    },
    [applySessionsResult, listActiveSessions]
  );

  useEffect(() => {
    const seq = ++fetchSeqRef.current;
    let cancelled = false;
    void listActiveSessions({
      page,
      limit: PAGE_SIZE,
      status: statusFilter,
    }).then((res) => {
      if (!cancelled) {
        applySessionsResult(seq, res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [applySessionsResult, listActiveSessions, page, statusFilter]);

  const handlePageChange = (nextPage: number) => {
    if (nextPage === page || nextPage < 1) return;
    setIsLoading(true);
    setLoadError(null);
    setIsRateLimited(false);
    setPage(nextPage);
  };

  const handleFilterChange = (nextFilter: PlatformSessionStatusFilter) => {
    if (nextFilter === statusFilter) return;
    setFeedback(null);
    setIsLoading(true);
    setLoadError(null);
    setIsRateLimited(false);
    setPage(1);
    setStatusFilter(nextFilter);
  };

  const handleRefresh = () => {
    if (isLoading || isRefreshing || actionLockRef.current) return;
    void loadSessions({
      targetPage: page,
      targetStatus: statusFilter,
      isRefresh: true,
    });
  };

  const handleConfirmSingleRevoke = async () => {
    const target = revokeTarget;
    if (!target || target.isCurrent || actionLockRef.current) {
      return;
    }

    actionLockRef.current = true;
    setPendingSessionId(target.id);
    setFeedback(null);
    try {
      const res = await revokeActiveSession(target.id);

      if (res.status === 'current_session_revoked' || res.status === 'session_expired') {
        return;
      }

      if (res.status === 'revoked') {
        setFeedback({
          variant: 'success',
          title: 'Session Revoked',
          message:
            'The selected session has been revoked and its refresh credentials were invalidated.',
        });
        if (sessions.length <= 1 && page > 1 && statusFilter === 'ACTIVE') {
          handlePageChange(page - 1);
        } else {
          await loadSessions({
            targetPage: page,
            targetStatus: statusFilter,
            isRefresh: true,
          });
        }
        return;
      }

      if (res.status === 'not_found') {
        setFeedback({
          variant: 'warning',
          title: 'Session Unavailable',
          message: res.error,
        });
        if (sessions.length <= 1 && page > 1) {
          handlePageChange(page - 1);
        } else {
          await loadSessions({
            targetPage: page,
            targetStatus: statusFilter,
            isRefresh: true,
          });
        }
        return;
      }

      if (res.status === 'rate_limited') {
        setFeedback({
          variant: 'warning',
          title: 'Rate Limit Reached',
          message: res.error,
        });
        return;
      }

      setFeedback({
        variant: 'error',
        title: 'Revocation Failed',
        message: res.error || 'Unable to revoke the selected session.',
        errorCode: res.errorCode,
      });
    } finally {
      actionLockRef.current = false;
      setPendingSessionId(null);
    }
  };

  const handleConfirmRevokeOthers = async () => {
    if (actionLockRef.current) {
      return;
    }

    actionLockRef.current = true;
    setIsBulkRevoking(true);
    setFeedback(null);
    try {
      const res = await revokeOtherActiveSessions();

      if (res.status === 'current_session_revoked' || res.status === 'session_expired') {
        return;
      }

      if (res.status === 'revoked') {
        setFeedback({
          variant: 'success',
          title:
            res.revokedCount > 0 ? 'Other Sessions Revoked' : 'No Other Active Sessions',
          message: res.message,
        });
        if (page !== 1) {
          handlePageChange(1);
        } else {
          await loadSessions({
            targetPage: 1,
            targetStatus: statusFilter,
            isRefresh: true,
          });
        }
        return;
      }

      if (res.status === 'rate_limited') {
        setFeedback({
          variant: 'warning',
          title: 'Rate Limit Reached',
          message: res.error,
        });
        return;
      }

      setFeedback({
        variant: 'error',
        title: 'Action Failed',
        message: res.error || 'Unable to revoke other active sessions.',
        errorCode: res.errorCode,
      });
    } finally {
      actionLockRef.current = false;
      setIsBulkRevoking(false);
    }
  };

  const handleConfirmLogoutAll = async () => {
    if (actionLockRef.current) {
      return;
    }

    actionLockRef.current = true;
    setIsLoggingOutAll(true);
    setFeedback(null);
    try {
      const res = await logoutAll();
      if (res.status === 'logged_out_all') {
        setShowLogoutAllConfirm(false);
        router.replace('/login?reason=logout');
        return;
      }
      if (res.status === 'session_expired') {
        setShowLogoutAllConfirm(false);
        return;
      }
      setShowLogoutAllConfirm(false);
      setFeedback({
        variant: 'error',
        title: 'Sign Out All Failed',
        message:
          res.error || 'Unable to sign out from all devices. Your sessions may still be active.',
        errorCode: res.errorCode,
      });
    } finally {
      actionLockRef.current = false;
      setIsLoggingOutAll(false);
    }
  };

  const clearRegenSensitiveState = useCallback(() => {
    setRegenPassword('');
    setRegenCode('');
    setShowRegenPassword(false);
    setRegenError(null);
    setRegenErrorCode(null);
    setRegeneratedCodes(null);
    setCopiedRegenCodes(false);
    setRegenSavedAck(false);
  }, []);

  const handleRegenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (actionLockRef.current || isRegenerating) {
      return;
    }

    setRegenError(null);
    setRegenErrorCode(null);

    if (!regenPassword) {
      setRegenError('Enter your current password to regenerate recovery codes.');
      return;
    }

    const codeCheck = validateTotpSetupCode(regenCode);
    if (!codeCheck.valid) {
      setRegenError(codeCheck.error || 'Enter a valid 6-digit authenticator code.');
      return;
    }

    actionLockRef.current = true;
    setIsRegenerating(true);
    try {
      const res = await regenerateMfaRecoveryCodes({
        currentPassword: regenPassword,
        code: codeCheck.normalized,
      });
      if (!isMountedRef.current) return;

      setRegenPassword('');
      setRegenCode('');

      if (res.status === 'regenerated') {
        setRegeneratedCodes(res.recoveryCodes);
        setRegenSavedAck(false);
        setCopiedRegenCodes(false);
        return;
      }

      if (res.status === 'session_expired') {
        clearRegenSensitiveState();
        return;
      }

      setRegenErrorCode('errorCode' in res ? res.errorCode ?? null : null);
      setRegenError(res.error);
    } finally {
      actionLockRef.current = false;
      if (isMountedRef.current) {
        setIsRegenerating(false);
      }
    }
  };

  const handleCopyRegenCodes = async () => {
    if (!regeneratedCodes || regeneratedCodes.length === 0) return;
    try {
      await navigator.clipboard.writeText(regeneratedCodes.join('\n'));
      setCopiedRegenCodes(true);
      window.setTimeout(() => {
        if (isMountedRef.current) setCopiedRegenCodes(false);
      }, 2500);
    } catch {
      setCopiedRegenCodes(false);
    }
  };

  const handleDownloadRegenCodes = () => {
    if (!regeneratedCodes || regeneratedCodes.length === 0) return;
    const content = formatRecoveryCodesDownloadText(regeneratedCodes, user?.email);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = 'sms-platform-recovery-codes.txt';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);
  };

  const renderCsrfRecoveryAction = (errorCode?: string | null) => {
    if (!isPlatformCsrfErrorCode(errorCode)) {
      return undefined;
    }
    return (
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-current/30 bg-background/80 text-xs font-semibold hover:bg-background cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Refresh Page
        </button>
        <Link
          href="/login?reason=expired"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-current/30 bg-background/80 text-xs font-semibold hover:bg-background cursor-pointer"
        >
          Sign In Again
        </Link>
      </div>
    );
  };

  const currentSessionItem = sessions.find((s) => s.isCurrent) ?? null;
  const hasCurrentOnPage = Boolean(currentSessionItem);
  const disableRevokeOthers =
    isLoading ||
    isRefreshing ||
    isBulkRevoking ||
    Boolean(pendingSessionId) ||
    Boolean(loadError) ||
    isSimulatedAuth ||
    (statusFilter === 'ACTIVE' &&
      pagination.total <= (hasCurrentOnPage ? 1 : 0));

  const rangeStart = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const rangeEnd = Math.min(pagination.total, pagination.page * pagination.limit);

  const revokeTargetMeta = revokeTarget ? parseSessionDeviceMetadata(revokeTarget) : null;

  return (
    <div className="space-y-6">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-card border border-border rounded-xl p-4 shadow-2xs space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-medium">Current Session</span>
            <ShieldCheck className="w-4 h-4 text-emerald-500" aria-hidden="true" />
          </div>
          <p className="text-sm font-semibold text-foreground">
            {currentSessionItem
              ? parseSessionDeviceMetadata(currentSessionItem).label || 'Current browser session'
              : 'Active signed-in session'}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {session?.expiresAt
              ? `Access window refreshes before ${formatSessionTimestamp(session.expiresAt)}`
              : 'Verified by server-side HttpOnly session'}
          </p>
        </div>

        <div className="bg-card border border-border rounded-xl p-4 shadow-2xs space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-medium">
              {statusFilter === 'ACTIVE'
                ? 'Active Sessions'
                : statusFilter === 'REVOKED'
                  ? 'Revoked Sessions'
                  : statusFilter === 'EXPIRED'
                    ? 'Expired Sessions'
                    : 'Total Recorded Sessions'}
            </span>
            <MonitorSmartphone className="w-4 h-4 text-primary" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-foreground tabular-nums">
            {isLoading ? '—' : pagination.total}
          </p>
          <p className="text-[11px] text-muted-foreground">
            Scoped strictly to your platform operator account
          </p>
        </div>

        <div className="bg-card border border-border rounded-xl p-4 shadow-2xs space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-medium">Account Security Posture</span>
            <Shield className="w-4 h-4 text-indigo-500" aria-hidden="true" />
          </div>
          <div className="flex items-center flex-wrap gap-2 pt-0.5">
            <Badge variant={user?.twoFactorEnabled ? 'success' : 'warning'} size="sm" dot>
              {user?.twoFactorEnabled ? 'MFA Enabled' : 'MFA Not Enabled'}
            </Badge>
            <Badge variant="info" size="sm">
              {primaryRoleLabel}
            </Badge>
          </div>
          <p className="text-[11px] text-muted-foreground truncate">
            {user?.email || 'Authenticated platform operator'}
          </p>
        </div>
      </div>

      {isSimulatedAuth && (
        <AlertBanner variant="warning" title="Live Backend Required">
          Session visibility and revocation require the live platform backend API and are disabled
          while local mock simulation mode is active.
        </AlertBanner>
      )}

      {/* Feedback Banners */}
      {feedback?.variant === 'success' && (
        <div
          role="status"
          aria-live="polite"
          className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 flex items-start gap-3 text-xs"
        >
          <CheckCircle2
            className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <h4 className="font-semibold tracking-wider uppercase">{feedback.title}</h4>
            <p className="leading-relaxed opacity-90">{feedback.message}</p>
          </div>
        </div>
      )}

      {feedback?.variant === 'error' && (
        <AlertBanner
          variant="error"
          title={feedback.title}
          action={renderCsrfRecoveryAction(feedback.errorCode)}
        >
          {feedback.message}
        </AlertBanner>
      )}

      {feedback?.variant === 'warning' && (
        <AlertBanner
          variant="warning"
          title={feedback.title}
          action={renderCsrfRecoveryAction(feedback.errorCode)}
        >
          {feedback.message}
        </AlertBanner>
      )}

      {/* Toolbar: Filter Tabs & Actions */}
      <div className="bg-card border border-border rounded-xl p-4 shadow-2xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div
            role="tablist"
            aria-label="Filter sessions by status"
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-muted/60 border border-border w-fit"
          >
            {FILTER_TABS.map((tab) => {
              const isSelected = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => handleFilterChange(tab.id)}
                  className={
                    isSelected
                      ? 'px-3 py-1.5 rounded-md text-xs font-semibold bg-background text-foreground shadow-2xs border border-border cursor-pointer'
                      : 'px-3 py-1.5 rounded-md text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer'
                  }
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isLoading || isRefreshing || isBulkRevoking || Boolean(pendingSessionId)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-medium hover:bg-muted transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {isRefreshing ? 'Refreshing...' : 'Refresh'}
            </button>

            <button
              type="button"
              onClick={() => setShowRevokeOthersConfirm(true)}
              disabled={disableRevokeOthers || isLoggingOutAll}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              {isBulkRevoking ? 'Revoking...' : 'Revoke All Other Sessions'}
            </button>

            <button
              type="button"
              onClick={() => setShowLogoutAllConfirm(true)}
              disabled={isLoading || isRefreshing || isBulkRevoking || isLoggingOutAll || Boolean(pendingSessionId)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              {isLoggingOutAll ? 'Signing Out...' : 'Sign Out All Devices'}
            </button>
          </div>
        </div>

        <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
          <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>
            Approximate location metadata is not collected by the backend. Only server-verified
            session attributes are displayed.
          </span>
        </p>
      </div>

      {/* Main Content States */}
      {isLoading ? (
        <TableSkeleton rows={4} cols={4} />
      ) : loadError ? (
        <AlertBanner
          variant={isRateLimited ? 'warning' : 'error'}
          title={isRateLimited ? 'Too Many Requests' : 'Unable to Load Sessions'}
          action={
            <button
              type="button"
              onClick={() =>
                void loadSessions({
                  targetPage: page,
                  targetStatus: statusFilter,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-current/30 bg-background/80 text-xs font-semibold hover:bg-background cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry
            </button>
          }
        >
          {loadError}
        </AlertBanner>
      ) : sessions.length === 0 ? (
        <EmptyState
          icon={<MonitorSmartphone className="w-8 h-8 text-muted-foreground" aria-hidden="true" />}
          title={
            statusFilter === 'ACTIVE'
              ? 'No active sessions found'
              : statusFilter === 'REVOKED'
                ? 'No revoked sessions recorded'
                : statusFilter === 'EXPIRED'
                  ? 'No expired sessions recorded'
                  : 'No sessions found'
          }
          description={
            statusFilter === 'ACTIVE'
              ? 'Refresh the list to re-verify your current platform session status.'
              : 'There are no sessions matching the selected status filter for your account.'
          }
          action={
            statusFilter !== 'ALL' ? (
              <button
                type="button"
                onClick={() => handleFilterChange('ALL')}
                className="px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-medium hover:bg-muted cursor-pointer"
              >
                View All Sessions
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRefresh}
                className="px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-medium hover:bg-muted cursor-pointer"
              >
                Refresh Sessions
              </button>
            )
          }
        />
      ) : (
        <div className="space-y-3" aria-label="Platform session list">
          {sessions.map((item) => {
            const displayStatus = getSessionDisplayStatus(item);
            const device = parseSessionDeviceMetadata(item);
            const isItemBusy = pendingSessionId === item.id;
            const canRevokeIndividually = !item.isCurrent && displayStatus === 'ACTIVE';

            const statusBadgeVariant =
              displayStatus === 'ACTIVE'
                ? 'success'
                : displayStatus === 'REVOKED'
                  ? 'error'
                  : 'neutral';

            return (
              <article
                key={item.id}
                data-testid={`platform-session-${item.id}`}
                className={`rounded-xl border p-4 shadow-2xs transition-colors ${
                  item.isCurrent
                    ? 'bg-emerald-50/40 dark:bg-emerald-950/15 border-emerald-300/70 dark:border-emerald-800/70'
                    : 'bg-card border-border'
                }`}
              >
                <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                  <div className="space-y-3 flex-1 min-w-0">
                    {/* Title & Badges */}
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="p-2 rounded-lg bg-muted text-foreground shrink-0">
                        <Laptop className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-foreground">
                            {device.browser || 'Device details not reported'}
                          </h3>
                          {item.isCurrent && (
                            <Badge variant="success" size="sm" dot>
                              Current Session
                            </Badge>
                          )}
                          <Badge variant={statusBadgeVariant} size="sm">
                            {displayStatus === 'ACTIVE'
                              ? 'Active'
                              : displayStatus === 'REVOKED'
                                ? 'Revoked'
                                : 'Expired'}
                          </Badge>
                          {item.mfaVerified && (
                            <Badge variant="info" size="sm">
                              MFA Verified
                            </Badge>
                          )}
                          {item.rememberMe && (
                            <Badge variant="neutral" size="sm">
                              Extended Session
                            </Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground font-mono truncate mt-0.5">
                          Session ID: {item.id}
                        </p>
                      </div>
                    </div>

                    {/* Metadata Grid */}
                    <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-1">
                      <div>
                        <dt className="text-[11px] font-medium text-muted-foreground">
                          Operating System
                        </dt>
                        <dd className="text-foreground mt-0.5">
                          {device.operatingSystem || 'Not reported'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-medium text-muted-foreground">
                          IP Address
                        </dt>
                        <dd className="text-foreground font-mono mt-0.5">
                          {item.ipAddress || 'Not recorded'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-medium text-muted-foreground">
                          Last Activity
                        </dt>
                        <dd className="text-foreground mt-0.5 flex items-center gap-1">
                          <Clock className="w-3 h-3 text-muted-foreground shrink-0" aria-hidden="true" />
                          <span>{formatSessionTimestamp(item.lastActivityAt)}</span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-medium text-muted-foreground">
                          {displayStatus === 'REVOKED' ? 'Revoked' : 'Expires'}
                        </dt>
                        <dd className="text-foreground mt-0.5">
                          {displayStatus === 'REVOKED'
                            ? formatSessionTimestamp(item.revokedAt)
                            : formatSessionTimestamp(item.expiresAt)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-medium text-muted-foreground">Created</dt>
                        <dd className="text-foreground mt-0.5">
                          {formatSessionTimestamp(item.createdAt)}
                        </dd>
                      </div>
                      {displayStatus === 'REVOKED' && (
                        <div className="sm:col-span-2">
                          <dt className="text-[11px] font-medium text-muted-foreground">
                            Revocation Status
                          </dt>
                          <dd className="text-rose-700 dark:text-rose-300 mt-0.5">
                            {formatSessionRevocationReason(item.revocationReason)}
                          </dd>
                        </div>
                      )}
                      {displayStatus === 'EXPIRED' && (
                        <div className="sm:col-span-2">
                          <dt className="text-[11px] font-medium text-muted-foreground">
                            Session Status
                          </dt>
                          <dd className="text-muted-foreground mt-0.5">
                            Expired and can no longer be used to access the platform console.
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>

                  {/* Row Action */}
                  <div className="flex md:flex-col items-center md:items-end justify-end shrink-0 gap-2">
                    {item.isCurrent ? (
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 px-2.5 py-1.5 rounded-lg bg-emerald-100/70 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800">
                        <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        This device
                      </span>
                    ) : canRevokeIndividually ? (
                      <button
                        type="button"
                        onClick={() => setRevokeTarget(item)}
                        disabled={isItemBusy || isBulkRevoking || Boolean(pendingSessionId)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                        {isItemBusy ? 'Revoking...' : 'Revoke'}
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Backend Pagination Controls */}
      {!isLoading && !loadError && pagination.total > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 border-t border-border text-xs text-muted-foreground">
          <p>
            Showing <span className="font-semibold text-foreground">{rangeStart}</span>–
            <span className="font-semibold text-foreground">{rangeEnd}</span> of{' '}
            <span className="font-semibold text-foreground">{pagination.total}</span>{' '}
            {pagination.total === 1 ? 'session' : 'sessions'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handlePageChange(Math.max(1, page - 1))}
              disabled={!pagination.hasPrevPage || isRefreshing}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground font-medium hover:bg-muted disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Previous
            </button>
            <span className="tabular-nums px-2">
              Page <strong className="text-foreground">{pagination.page}</strong> of{' '}
              <strong className="text-foreground">{Math.max(pagination.totalPages, 1)}</strong>
            </span>
            <button
              type="button"
              onClick={() => handlePageChange(page + 1)}
              disabled={!pagination.hasNextPage || isRefreshing}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground font-medium hover:bg-muted disabled:opacity-40 cursor-pointer"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* MFA Recovery Codes Regeneration (ephemeral only, never cached in storage) */}
      {user?.twoFactorEnabled && !isSimulatedAuth && (
        <section
          aria-labelledby="mfa-recovery-codes-heading"
          className="bg-card border border-border rounded-xl p-5 shadow-2xs space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-primary" aria-hidden="true" />
                <h2
                  id="mfa-recovery-codes-heading"
                  className="text-sm font-semibold text-foreground"
                >
                  MFA Recovery Codes
                </h2>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed max-w-2xl">
                Generate a fresh set of single-use backup codes for your authenticator app.
                Regenerating recovery codes immediately invalidates all previously issued codes.
              </p>
            </div>
            {!showRegenForm && !regeneratedCodes && (
              <button
                type="button"
                onClick={() => {
                  clearRegenSensitiveState();
                  setShowRegenForm(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-semibold hover:bg-muted transition-colors shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Regenerate Recovery Codes
              </button>
            )}
          </div>

          {regeneratedCodes && regeneratedCodes.length > 0 ? (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-3">
              <AlertBanner variant="warning" title="Save Your New Recovery Codes Now">
                All previous recovery codes are now invalid. These new single-use codes are shown
                only once and are never saved in your browser.
              </AlertBanner>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="New recovery codes">
                {regeneratedCodes.map((code) => (
                  <div
                    key={code}
                    className="rounded-lg border border-border bg-background px-3 py-2 text-center font-mono text-xs font-semibold tracking-wider text-foreground select-all"
                  >
                    {code}
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyRegenCodes()}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border bg-card text-foreground text-[11px] font-medium hover:bg-muted cursor-pointer"
                >
                  {copiedRegenCodes ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      Copy All
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadRegenCodes}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border bg-card text-foreground text-[11px] font-medium hover:bg-muted cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Download .txt
                </button>
              </div>

              <label className="flex items-start gap-2 text-xs text-muted-foreground cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={regenSavedAck}
                  onChange={(e) => setRegenSavedAck(e.target.checked)}
                  className="mt-0.5 rounded border-input text-primary focus:ring-ring"
                />
                <span>I have saved these single-use recovery codes in a secure location.</span>
              </label>

              <button
                type="button"
                disabled={!regenSavedAck}
                onClick={() => {
                  clearRegenSensitiveState();
                  setShowRegenForm(false);
                }}
                className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                Done &amp; Clear Codes
              </button>
            </div>
          ) : showRegenForm ? (
            <form
              onSubmit={handleRegenerateCodes}
              className="rounded-xl border border-border bg-muted/30 p-4 space-y-4 max-w-xl"
              noValidate
            >
              <AlertBanner variant="warning" title="Invalidates Existing Codes">
                Submitting this form permanently invalidates all previously issued MFA recovery
                codes for your account.
              </AlertBanner>

              {regenError && (
                <AlertBanner
                  variant="error"
                  title="Regeneration Failed"
                  action={renderCsrfRecoveryAction(regenErrorCode)}
                >
                  {regenError}
                </AlertBanner>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="regen-current-password"
                  className="text-xs font-medium text-foreground block"
                >
                  Current Password
                </label>
                <div className="relative flex items-center">
                  <Lock className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none" aria-hidden="true" />
                  <input
                    id="regen-current-password"
                    type={showRegenPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={regenPassword}
                    onChange={(e) => {
                      setRegenPassword(e.target.value);
                      setRegenError(null);
                    }}
                    placeholder="Enter your current password"
                    required
                    className="w-full h-10 pl-9 pr-10 rounded-lg border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRegenPassword((prev) => !prev)}
                    aria-pressed={showRegenPassword}
                    aria-label={showRegenPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    {showRegenPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="regen-totp-code"
                  className="text-xs font-medium text-foreground block"
                >
                  6-Digit Authenticator Code
                </label>
                <div className="relative flex items-center">
                  <KeyRound className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none" aria-hidden="true" />
                  <input
                    id="regen-totp-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    spellCheck={false}
                    maxLength={6}
                    value={regenCode}
                    onChange={(e) => {
                      setRegenCode(e.target.value.replace(/[^\d]/g, '').slice(0, 6));
                      setRegenError(null);
                    }}
                    placeholder="123456"
                    required
                    className="w-full h-10 pl-9 pr-3 rounded-lg border border-input bg-background text-sm font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="submit"
                  disabled={isRegenerating}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isRegenerating ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {isRegenerating ? 'Generating...' : 'Generate New Recovery Codes'}
                </button>
                <button
                  type="button"
                  disabled={isRegenerating}
                  onClick={() => {
                    clearRegenSensitiveState();
                    setShowRegenForm(false);
                  }}
                  className="inline-flex items-center px-3 py-2 rounded-lg border border-border bg-card text-foreground text-xs font-medium hover:bg-muted disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : null}
        </section>
      )}

      {/* Permission-gated link for operator directory */}
      {canManageOperators && (
        <div className="p-4 rounded-xl border border-border bg-muted/30 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-muted-foreground">
            <Users2 className="w-4 h-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              This page manages <strong className="text-foreground">only your own</strong>{' '}
              operator sessions. Directory-level administration for other platform operators is
              managed separately.
            </p>
          </div>
          <Link
            href="/platform-users"
            className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg border border-border bg-card text-foreground font-medium hover:bg-muted transition-colors shrink-0"
          >
            Platform Users &amp; Roles
          </Link>
        </div>
      )}

      {/* Individual Session Revocation Confirmation */}
      <ConfirmDialog
        isOpen={Boolean(revokeTarget)}
        onClose={() => {
          if (!pendingSessionId) {
            setRevokeTarget(null);
          }
        }}
        onConfirm={handleConfirmSingleRevoke}
        title="Revoke Platform Session"
        variant="danger"
        confirmLabel="Revoke Session"
        disclaimer=""
        isLoading={Boolean(pendingSessionId)}
        description={
          revokeTarget ? (
            <div className="space-y-2">
              <p>
                This will immediately sign out the selected device and revoke its refresh token
                family. Your current session will remain active.
              </p>
              <div className="p-3 rounded-lg bg-muted/60 border border-border text-xs space-y-1 text-foreground">
                <p>
                  <strong>Device:</strong>{' '}
                  {revokeTargetMeta?.label || 'Device details not reported'}
                </p>
                <p>
                  <strong>IP Address:</strong>{' '}
                  <span className="font-mono">{revokeTarget.ipAddress || 'Not recorded'}</span>
                </p>
                <p>
                  <strong>Last Activity:</strong>{' '}
                  {formatSessionTimestamp(revokeTarget.lastActivityAt)}
                </p>
                <p className="font-mono text-[11px] text-muted-foreground break-all">
                  ID: {revokeTarget.id}
                </p>
              </div>
            </div>
          ) : null
        }
      />

      {/* Revoke All Other Sessions Confirmation */}
      <ConfirmDialog
        isOpen={showRevokeOthersConfirm}
        onClose={() => {
          if (!isBulkRevoking) {
            setShowRevokeOthersConfirm(false);
          }
        }}
        onConfirm={handleConfirmRevokeOthers}
        title="Revoke All Other Active Sessions"
        variant="danger"
        confirmLabel="Revoke Other Sessions"
        disclaimer=""
        isLoading={isBulkRevoking}
        description={
          <div className="space-y-2">
            <p>
              All other signed-in browsers and devices for your platform operator account will be
              signed out immediately and will need to re-authenticate.
            </p>
            <p className="font-medium text-foreground">
              Your current session on this device will remain active.
            </p>
          </div>
        }
      />

      {/* Sign Out All Devices Confirmation */}
      <ConfirmDialog
        isOpen={showLogoutAllConfirm}
        onClose={() => {
          if (!isLoggingOutAll) {
            setShowLogoutAllConfirm(false);
          }
        }}
        onConfirm={handleConfirmLogoutAll}
        title="Sign Out From All Devices"
        variant="danger"
        confirmLabel="Sign Out All Devices"
        disclaimer=""
        isLoading={isLoggingOutAll}
        description={
          <div className="space-y-2">
            <p>
              Every active session for your platform operator account,{' '}
              <strong className="text-foreground">including this current device</strong>, will be
              revoked immediately.
            </p>
            <p className="text-muted-foreground">
              You will be returned to the sign-in screen and must re-authenticate to continue.
            </p>
          </div>
        }
      />
    </div>
  );
}
