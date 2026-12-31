'use client';

import React, { useRef, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { IamErrorBanner } from './IamErrorBanner';
import { platformIamApi, type BreakGlassSessionDto } from '@/lib/api/platformIamApi';
import {
  sanitizeIamMutationError,
  type SanitizedIamMutationError,
} from '@/lib/iam/iamManagement';
import { ShieldAlert } from 'lucide-react';

// ─── 1. Request Break-Glass Modal ────────────────────────────────────────────

interface RequestBreakGlassModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmitted: (created: BreakGlassSessionDto) => Promise<void> | void;
}

export function RequestBreakGlassModal({
  isOpen,
  onClose,
  onSubmitted,
}: RequestBreakGlassModalProps) {
  const [scope, setScope] = useState('');
  const [targetTenantId, setTargetTenantId] = useState('');
  const [requestedDurationMinutes, setRequestedDurationMinutes] = useState(30);
  const [justification, setJustification] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedIamMutationError | null>(null);
  const submitLockRef = useRef(false);

  const [prevOpen, setPrevOpen] = useState(isOpen);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setScope('');
      setTargetTenantId('');
      setRequestedDurationMinutes(30);
      setJustification('');
      setConfirmed(false);
      setError(null);
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);

    if (!confirmed) return;

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await platformIamApi.requestBreakGlass({
        scope: scope.trim(),
        ...(targetTenantId.trim() ? { targetTenantId: targetTenantId.trim() } : {}),
        requestedDurationMinutes,
        justification: justification.trim(),
      });
      await onSubmitted(res.data);
      onClose();
    } catch (err) {
      setError(sanitizeIamMutationError(err, 'Failed to submit break-glass request.'));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title="Request Emergency Break-Glass Authorization"
      description="Submits an audited emergency access request requiring independent approver review."
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <IamErrorBanner error={error} onDismiss={() => setError(null)} />

        <AlertBanner variant="warning" title="Emergency Access Governance Boundary">
          Submitting a request does <strong>not</strong> grant elevated access. Approving a request records an audited time-bound authorization window only — the current backend does not issue temporary elevation tokens or bypass RBAC checks automatically.
        </AlertBanner>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="bg-scope" className="font-semibold text-foreground">
              Requested Scope (3–120 chars)
            </label>
            <input
              id="bg-scope"
              type="text"
              required
              minLength={3}
              maxLength={120}
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              disabled={submitting}
              placeholder="e.g. incident-response:tenant-recovery"
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="bg-duration" className="font-semibold text-foreground">
              Requested Duration (Minutes, 5–240)
            </label>
            <input
              id="bg-duration"
              type="number"
              min={5}
              max={240}
              required
              value={requestedDurationMinutes}
              onChange={(e) =>
                setRequestedDurationMinutes(Math.min(240, Math.max(5, Number(e.target.value) || 30)))
              }
              disabled={submitting}
              className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-sm text-foreground"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="bg-tenant-id" className="font-semibold text-foreground">
            Target Tenant UUID (Optional)
          </label>
          <input
            id="bg-tenant-id"
            type="text"
            value={targetTenantId}
            onChange={(e) => setTargetTenantId(e.target.value)}
            disabled={submitting}
            placeholder="Optional organization UUID"
            className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg font-mono text-xs text-foreground"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="bg-justification" className="font-semibold text-foreground">
            Incident Justification (Required, 10–1000 chars)
          </label>
          <textarea
            id="bg-justification"
            required
            minLength={10}
            maxLength={1000}
            rows={4}
            value={justification}
            onChange={(e) => setJustification(e.target.value)}
            disabled={submitting}
            placeholder="Cite incident ticket, urgency, exact reason, and intended actions..."
            className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-xs text-foreground"
          />
        </div>

        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={submitting}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-0.5 rounded text-primary"
          />
          <span>
            I acknowledge this request is permanently audited and cannot be self-approved.
          </span>
        </label>

        <div className="flex justify-end gap-2 pt-3 border-t border-border">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 border border-border rounded-lg hover:bg-muted font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !confirmed || justification.trim().length < 10 || scope.trim().length < 3}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <ShieldAlert className="w-4 h-4" />
            {submitting ? 'Submitting...' : 'Submit Break-Glass Request'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ─── 2. Decide Break-Glass Modal (APPROVE / REJECT / REVOKE) ────────────────

interface DecideBreakGlassModalProps {
  isOpen: boolean;
  onClose: () => void;
  session: BreakGlassSessionDto | null;
  decision: 'APPROVE' | 'REJECT' | 'REVOKE' | null;
  onCompleted: () => Promise<void> | void;
}

export function DecideBreakGlassModal({
  isOpen,
  onClose,
  session,
  decision,
  onCompleted,
}: DecideBreakGlassModalProps) {
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SanitizedIamMutationError | null>(null);
  const submitLockRef = useRef(false);

  const decisionKey = `${isOpen}:${session?.id ?? ''}:${decision ?? ''}`;
  const [prevDecisionKey, setPrevDecisionKey] = useState(decisionKey);
  if (decisionKey !== prevDecisionKey) {
    setPrevDecisionKey(decisionKey);
    if (isOpen) {
      setReason('');
      setConfirmed(false);
      setError(null);
    }
  }

  if (!session || !decision) return null;

  const title =
    decision === 'APPROVE'
      ? 'Approve & Activate Break-Glass Record'
      : decision === 'REJECT'
        ? 'Reject Break-Glass Request'
        : 'Revoke Break-Glass Session';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || !confirmed || reason.trim().length < 3) return;
    setError(null);

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await platformIamApi.decideBreakGlass(session.id, {
        decision,
        reason: reason.trim(),
      });
      await onCompleted();
      onClose();
    } catch (err) {
      setError(sanitizeIamMutationError(err, `Failed to ${decision.toLowerCase()} break-glass session.`));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={title}
      description={`Request ID: ${session.id}`}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <IamErrorBanner
          error={error}
          onRefreshState={() => {
            void onCompleted();
          }}
          onDismiss={() => setError(null)}
        />

        <div className="p-3 bg-muted/40 border border-border rounded-xl space-y-1">
          <div className="flex items-center gap-2">
            <span>Status:</span>
            <Badge variant="neutral" size="sm">{session.status}</Badge>
            <span>→</span>
            <Badge variant={decision === 'APPROVE' ? 'warning' : 'error'} size="sm">
              {decision === 'APPROVE' ? 'ACTIVE' : decision === 'REJECT' ? 'REJECTED' : 'REVOKED'}
            </Badge>
          </div>
          <div className="font-mono text-[10px] text-muted-foreground">
            Requester ID: {session.operatorUserId}
          </div>
          <div className="text-foreground">Scope: <strong>{session.scope}</strong></div>
          <div className="text-foreground">
            Duration: <strong>{session.requestedDurationMinutes} minute(s)</strong>
          </div>
          <p className="text-muted-foreground pt-1 border-t border-border/70">{session.justification}</p>
        </div>

        <AlertBanner variant={decision === 'APPROVE' ? 'warning' : 'error'} title="Security Impact">
          {decision === 'APPROVE'
            ? `Approval immediately activates this break-glass authorization record for ${session.requestedDurationMinutes} minutes. Self-approval is blocked by backend separation of duties. No temporary credentials or automatic RBAC bypasses are issued by the current backend.`
            : decision === 'REJECT'
              ? 'Rejecting permanently closes this request. Self-rejection is blocked by separation of duties.'
              : 'Revoking immediately terminates this pending or active break-glass record while retaining full audit history.'}
        </AlertBanner>

        <div className="space-y-1">
          <label htmlFor="bg-decision-reason" className="font-semibold text-foreground">
            Decision Reason (Required, 3–500 chars)
          </label>
          <textarea
            id="bg-decision-reason"
            required
            minLength={3}
            maxLength={500}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={submitting}
            className="w-full px-3 py-2 bg-muted/30 border border-border rounded-lg text-xs text-foreground"
          />
        </div>

        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={submitting}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-0.5 rounded text-primary"
          />
          <span>
            I confirm executing <strong>{decision}</strong> on break-glass record <code className="font-mono">{session.id.slice(0, 8)}...</code>.
          </span>
        </label>

        <div className="flex justify-end gap-2 pt-3 border-t border-border">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 border border-border rounded-lg hover:bg-muted font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !confirmed || reason.trim().length < 3}
            className={`px-4 py-2 font-semibold rounded-lg text-white cursor-pointer disabled:opacity-50 ${
              decision === 'APPROVE'
                ? 'bg-amber-600 hover:bg-amber-700'
                : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {submitting
              ? 'Submitting...'
              : decision === 'APPROVE'
                ? 'Approve & Activate'
                : decision === 'REJECT'
                  ? 'Reject Request'
                  : 'Revoke Session'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
