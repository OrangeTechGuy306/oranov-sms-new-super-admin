'use client';

import React from 'react';
import {
  Building2,
  Clock,
  Fingerprint,
  Info,
  Lock,
  ShieldCheck,
  Target,
  User,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { formatDate } from '@/lib/utils/formatters';
import {
  AUDIT_IMMUTABILITY_NOTICE,
  formatAuditResourceTypeLabel,
  type SafePlatformAuditEvent,
} from '@/lib/audit/auditManagement';

interface AuditEventDetailLiveModalProps {
  event: SafePlatformAuditEvent | null;
  onClose: () => void;
  resolvedActorLabel?: string | null;
  resolvedTenantName?: string | null;
}

function outcomeBadgeVariant(
  outcome: string
): 'success' | 'error' | 'warning' | 'neutral' {
  switch (outcome.toUpperCase()) {
    case 'SUCCESS':
      return 'success';
    case 'DENIED':
      return 'warning';
    case 'FAILURE':
      return 'error';
    default:
      return 'neutral';
  }
}

export function AuditEventDetailLiveModal({
  event,
  onClose,
  resolvedActorLabel,
  resolvedTenantName,
}: AuditEventDetailLiveModalProps) {
  if (!event) return null;

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title="Immutable Audit Event Inspection"
      size="lg"
    >
      <div className="space-y-4 py-1 text-xs">
        {/* Top Status Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-muted/40 rounded-xl border border-border">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={outcomeBadgeVariant(event.outcome)} size="sm">
              {event.outcome}
            </Badge>
            <Badge variant="neutral" size="sm">
              {event.scope}
            </Badge>
            <Badge
              variant={event.visibility === 'PLATFORM_ONLY' ? 'purple' : 'info'}
              size="sm"
            >
              {event.visibility}
            </Badge>
            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-card border border-border text-muted-foreground">
              <Lock className="w-3 h-3" aria-hidden="true" />
              Read-Only
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-muted-foreground text-[11px] font-mono">
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{formatDate(event.occurredAt, true)}</span>
          </div>
        </div>

        {/* Event ID & Action */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Event Identifier
            </span>
            <p className="font-mono text-[11px] text-foreground bg-card border border-border rounded-lg p-2.5 break-all">
              {event.id}
            </p>
          </div>
          <div className="space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Recorded Action
            </span>
            <p className="font-mono font-bold text-foreground bg-card border border-border rounded-lg p-2.5 break-all">
              {event.action}
            </p>
          </div>
        </div>

        {/* Actor & Resource */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3 bg-card rounded-xl border border-border space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-foreground">
              <User className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              <span>Actor Context</span>
            </div>
            <div className="space-y-1">
              <div>
                <span className="text-muted-foreground">Actor Type: </span>
                <span className="font-mono font-semibold text-foreground">
                  {event.actorType}
                </span>
                {event.isUnknownActorType && (
                  <span className="ml-1.5 text-[10px] text-amber-700 dark:text-amber-300">
                    (unrecognized)
                  </span>
                )}
              </div>
              <div>
                <span className="text-muted-foreground">Actor ID: </span>
                <span className="font-mono text-[11px] text-foreground break-all">
                  {event.actorId ?? '—'}
                </span>
              </div>
              {resolvedActorLabel && (
                <div>
                  <span className="text-muted-foreground">Directory Label: </span>
                  <span className="font-medium text-foreground">
                    {resolvedActorLabel}
                  </span>
                </div>
              )}
              {!resolvedActorLabel && event.actorId && (
                <p className="text-[10px] text-muted-foreground">
                  Backend audit endpoint returns actor UUIDs only without display names.
                </p>
              )}
            </div>
          </div>

          <div className="p-3 bg-card rounded-xl border border-border space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-foreground">
              <Target className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              <span>Target Resource</span>
            </div>
            <div className="space-y-1">
              <div>
                <span className="text-muted-foreground">Resource Type: </span>
                <span className="font-mono font-semibold text-foreground break-all">
                  {event.resourceType}
                </span>
                <span className="ml-1.5 text-[10px] text-muted-foreground capitalize">
                  ({formatAuditResourceTypeLabel(event.resourceType)})
                </span>
              </div>
              <div>
                <span className="text-muted-foreground">Resource ID: </span>
                <span className="font-mono text-[11px] text-foreground break-all">
                  {event.resourceId ?? '—'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Tenant & Trace Identifiers */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3 bg-card rounded-xl border border-border space-y-1.5">
            <div className="flex items-center gap-1.5 font-bold text-foreground">
              <Building2 className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              <span>Tenant / Campus Scope</span>
            </div>
            <div>
              <span className="text-muted-foreground">Tenant ID: </span>
              <span className="font-mono text-[11px] text-foreground break-all">
                {event.tenantId ?? 'Platform-level (no tenant)'}
              </span>
            </div>
            {resolvedTenantName && (
              <div>
                <span className="text-muted-foreground">Organization: </span>
                <span className="font-medium text-foreground">
                  {resolvedTenantName}
                </span>
              </div>
            )}
            {event.campusId && (
              <div>
                <span className="text-muted-foreground">Campus ID: </span>
                <span className="font-mono text-[11px] text-foreground break-all">
                  {event.campusId}
                </span>
              </div>
            )}
          </div>

          <div className="p-3 bg-card rounded-xl border border-border space-y-1.5">
            <div className="flex items-center gap-1.5 font-bold text-foreground">
              <Fingerprint className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              <span>Trace Identifiers</span>
            </div>
            <div>
              <span className="text-muted-foreground">Request ID: </span>
              <span className="font-mono text-[11px] text-foreground break-all">
                {event.requestId ?? '—'}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground">Correlation ID: </span>
              <span className="font-mono text-[11px] text-foreground break-all">
                {event.correlationId ?? '—'}
              </span>
            </div>
            {event.createdAt && (
              <div>
                <span className="text-muted-foreground">Recorded At: </span>
                <span className="font-mono text-[11px] text-foreground">
                  {formatDate(event.createdAt, true)}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Approved Redacted Metadata */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Approved Redacted Metadata
            </span>
            {event.safeMetadata.omittedCount > 0 && (
              <span className="text-[10px] text-amber-700 dark:text-amber-300">
                {event.safeMetadata.omittedCount} additional or deeply nested field(s) omitted
              </span>
            )}
          </div>
          {event.safeMetadata.entries.length === 0 ? (
            <div className="p-3 rounded-lg border border-dashed border-border text-muted-foreground">
              No approved scalar metadata returned for this event.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-[11px] border-collapse">
                <thead className="bg-muted/50 border-b border-border text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-semibold w-1/3">
                      Key
                    </th>
                    <th scope="col" className="px-3 py-2 font-semibold">
                      Sanitized Value
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60 bg-card">
                  {event.safeMetadata.entries.map((entry) => (
                    <tr key={entry.key}>
                      <td className="px-3 py-1.5 font-mono font-semibold text-foreground break-all">
                        {entry.key}
                      </td>
                      <td
                        className={`px-3 py-1.5 font-mono break-all ${
                          entry.redacted
                            ? 'text-amber-700 dark:text-amber-300 font-semibold'
                            : 'text-foreground'
                        }`}
                      >
                        {entry.value}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Security & Data-Exposure Disclosure */}
        <div className="flex items-start gap-2 p-2.5 rounded-lg bg-muted/40 border border-border text-[11px] text-muted-foreground">
          <ShieldCheck className="w-4 h-4 shrink-0 text-primary mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p>
              <strong>Field Redaction Policy:</strong> Network identifiers
              (<code className="font-mono">ipAddress</code>,{' '}
              <code className="font-mono">userAgent</code>), passwords, tokens,
              session IDs, API keys, secrets, recovery codes, raw
              request/response bodies, and sensitive personal information are
              stripped or masked before display (<code className="font-mono">TD-SA10-004</code>).
            </p>
            <p className="flex items-center gap-1">
              <Info className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>
                Detail snapshot originates from the loaded list response; no
                dedicated <code className="font-mono">GET /audit/logs/:id</code>{' '}
                endpoint exists (<code className="font-mono">TD-SA10-003</code>).{' '}
                {AUDIT_IMMUTABILITY_NOTICE}
              </span>
            </p>
          </div>
        </div>
      </div>
    </Modal>
  );
}
