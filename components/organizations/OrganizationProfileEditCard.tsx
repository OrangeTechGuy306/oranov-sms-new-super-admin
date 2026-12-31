'use client';

import React, { useMemo, useRef, useState } from 'react';
import { Loader2, Lock, Pencil, RefreshCw, Save, X } from 'lucide-react';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { platformService } from '@/lib/api/platformService';
import type { OrganizationDetailViewModel } from '@/lib/organizations/organizationDetailsMapper';
import { INSTITUTION_TYPE_OPTIONS } from '@/lib/organizations/organizationCreationMapper';
import {
  buildInitialOrganizationEditForm,
  buildOrganizationMetadataPatch,
  sanitizeOrganizationMutationError,
  type OrganizationMetadataEditForm,
  type SanitizedOrganizationMutationError,
} from '@/lib/organizations/organizationManagement';

interface OrganizationProfileEditCardProps {
  organization: OrganizationDetailViewModel;
  canUpdate: boolean;
  onUpdated: () => void;
}

function inputClasses(hasError: boolean): string {
  return `w-full px-3 py-2 rounded-lg border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-60 ${
    hasError ? 'border-rose-500 focus:ring-rose-400/40' : 'border-border'
  }`;
}

export function OrganizationProfileEditCard({
  organization,
  canUpdate,
  onUpdated,
}: OrganizationProfileEditCardProps) {
  const initialValues = useMemo(
    () => buildInitialOrganizationEditForm(organization),
    [organization]
  );

  const [isEditing, setIsEditing] = useState(false);
  const [form, setForm] = useState<OrganizationMetadataEditForm>(initialValues);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] =
    useState<SanitizedOrganizationMutationError | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const saveLockRef = useRef(false);

  const startEditing = () => {
    setForm(buildInitialOrganizationEditForm(organization));
    setFieldErrors({});
    setSubmitError(null);
    setSuccessMessage(null);
    setIsEditing(true);
  };

  const cancelEditing = () => {
    if (saveLockRef.current) return;
    setForm(buildInitialOrganizationEditForm(organization));
    setFieldErrors({});
    setSubmitError(null);
    setIsEditing(false);
  };

  const updateField = <K extends keyof OrganizationMetadataEditForm>(
    key: K,
    value: OrganizationMetadataEditForm[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
    if (submitError) {
      setSubmitError(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canUpdate || saveLockRef.current) return;

    const { patch, changedKeys, fieldErrors: validationErrors } =
      buildOrganizationMetadataPatch(initialValues, form);

    if (changedKeys.length === 0) {
      setSubmitError(null);
      setFieldErrors({});
      setSuccessMessage('No profile changes detected.');
      setIsEditing(false);
      return;
    }

    if (!patch || Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      setSubmitError({
        title: 'Validation Failed',
        message: 'Correct the highlighted fields before saving.',
        retryable: false,
        isForbidden: false,
        isUnauthorized: false,
        isInvalidResponse: false,
        isNotFound: false,
        isConflict: false,
        isValidation: true,
        isCsrf: false,
        isRateLimited: false,
        isUncertainOutcome: false,
        isQuotaExceeded: false,
        fieldErrors: validationErrors,
      });
      return;
    }

    saveLockRef.current = true;
    setIsSaving(true);
    setSubmitError(null);
    setFieldErrors({});
    setSuccessMessage(null);

    try {
      await platformService.updateOrganizationMetadata(organization.id, patch);
      setSuccessMessage(
        'Organization metadata updated and confirmed by the platform backend.'
      );
      setIsEditing(false);
      onUpdated();
    } catch (err) {
      const sanitized = sanitizeOrganizationMutationError(err, 'update_profile');
      setSubmitError(sanitized);
      if (Object.keys(sanitized.fieldErrors).length > 0) {
        setFieldErrors(sanitized.fieldErrors);
      }
    } finally {
      saveLockRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div className="bg-card text-card-foreground p-5 rounded-xl border border-border shadow-xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-3">
        <div>
          <h3 className="font-semibold text-sm text-foreground">
            Edit Organization Profile Metadata
          </h3>
          <p className="text-xs text-muted-foreground">
            Updates backend-editable fields via{' '}
            <code className="font-mono">
              PATCH /api/platform/v1/tenants/{'{tenantId}'}
            </code>
            . Immutable identifiers ({organization.code}, {organization.slug}) and
            lifecycle status cannot be modified here.
          </p>
        </div>

        {!canUpdate ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground px-2.5 py-1 rounded-lg bg-muted border border-border self-start sm:self-auto">
            <Lock className="w-3 h-3" />
            Requires organizations.update
          </span>
        ) : !isEditing ? (
          <button
            type="button"
            onClick={startEditing}
            data-testid="edit-org-profile-btn"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background text-foreground text-xs font-semibold hover:bg-muted transition-colors cursor-pointer self-start sm:self-auto"
          >
            <Pencil className="w-3.5 h-3.5" />
            Edit Profile
          </button>
        ) : null}
      </div>

      {successMessage && (
        <AlertBanner variant="info" title="Update Confirmed">
          <p>{successMessage}</p>
        </AlertBanner>
      )}

      {submitError && (
        <AlertBanner
          variant={submitError.isCsrf ? 'warning' : 'error'}
          title={submitError.title}
          action={
            submitError.isCsrf ? (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Page
              </button>
            ) : undefined
          }
        >
          <p>{submitError.message}</p>
        </AlertBanner>
      )}

      {isEditing && (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 p-3.5 rounded-lg bg-muted/30 border border-border/60 text-xs">
            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block">
                Organization Code (Immutable)
              </span>
              <span className="font-mono text-foreground mt-0.5 block">
                {organization.code}
              </span>
            </div>
            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block">
                Slug / Subdomain (Immutable)
              </span>
              <span className="font-mono text-foreground mt-0.5 block">
                {organization.slug}
              </span>
            </div>
            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block">
                Organization ID (Immutable)
              </span>
              <span className="font-mono text-[11px] text-foreground mt-0.5 block truncate" title={organization.id}>
                {organization.id}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1">
              <label htmlFor="edit-org-name" className="font-semibold text-foreground">
                Organization Name
              </label>
              <input
                id="edit-org-name"
                type="text"
                maxLength={200}
                value={form.name}
                disabled={isSaving}
                onChange={(e) => updateField('name', e.target.value)}
                aria-invalid={Boolean(fieldErrors.name)}
                className={inputClasses(Boolean(fieldErrors.name))}
              />
              {fieldErrors.name && (
                <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                  {fieldErrors.name}
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label htmlFor="edit-org-type" className="font-semibold text-foreground">
                Institution Type
              </label>
              <select
                id="edit-org-type"
                value={form.institutionType}
                disabled={isSaving}
                onChange={(e) => updateField('institutionType', e.target.value)}
                aria-invalid={Boolean(fieldErrors.institutionType)}
                className={inputClasses(Boolean(fieldErrors.institutionType))}
              >
                {INSTITUTION_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {fieldErrors.institutionType && (
                <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                  {fieldErrors.institutionType}
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label htmlFor="edit-org-email" className="font-semibold text-foreground">
                Contact Email
              </label>
              <input
                id="edit-org-email"
                type="email"
                maxLength={255}
                value={form.contactEmail}
                disabled={isSaving}
                onChange={(e) => updateField('contactEmail', e.target.value)}
                aria-invalid={Boolean(fieldErrors.contactEmail)}
                className={inputClasses(Boolean(fieldErrors.contactEmail))}
              />
              {fieldErrors.contactEmail && (
                <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                  {fieldErrors.contactEmail}
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label htmlFor="edit-org-phone" className="font-semibold text-foreground">
                Contact Phone <span className="text-muted-foreground font-normal">(blank clears)</span>
              </label>
              <input
                id="edit-org-phone"
                type="tel"
                maxLength={40}
                value={form.contactPhone}
                disabled={isSaving}
                onChange={(e) => updateField('contactPhone', e.target.value)}
                aria-invalid={Boolean(fieldErrors.contactPhone)}
                className={inputClasses(Boolean(fieldErrors.contactPhone))}
              />
              {fieldErrors.contactPhone && (
                <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                  {fieldErrors.contactPhone}
                </p>
              )}
            </div>

            <div className="space-y-1 md:col-span-2">
              <label htmlFor="edit-org-website" className="font-semibold text-foreground">
                Website URL <span className="text-muted-foreground font-normal">(http/https; blank clears)</span>
              </label>
              <input
                id="edit-org-website"
                type="url"
                placeholder="https://school.example.edu"
                value={form.website}
                disabled={isSaving}
                onChange={(e) => updateField('website', e.target.value)}
                aria-invalid={Boolean(fieldErrors.website)}
                className={inputClasses(Boolean(fieldErrors.website))}
              />
              {fieldErrors.website && (
                <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                  {fieldErrors.website}
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label htmlFor="edit-org-country" className="font-semibold text-foreground">
                Country (ISO-2)
              </label>
              <input
                id="edit-org-country"
                type="text"
                maxLength={2}
                value={form.country}
                disabled={isSaving}
                onChange={(e) => updateField('country', e.target.value.toUpperCase())}
                aria-invalid={Boolean(fieldErrors.country)}
                className={`${inputClasses(Boolean(fieldErrors.country))} font-mono uppercase`}
              />
              {fieldErrors.country && (
                <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                  {fieldErrors.country}
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label htmlFor="edit-org-currency" className="font-semibold text-foreground">
                Currency (ISO-3)
              </label>
              <input
                id="edit-org-currency"
                type="text"
                maxLength={3}
                value={form.currency}
                disabled={isSaving}
                onChange={(e) => updateField('currency', e.target.value.toUpperCase())}
                aria-invalid={Boolean(fieldErrors.currency)}
                className={`${inputClasses(Boolean(fieldErrors.currency))} font-mono uppercase`}
              />
              {fieldErrors.currency && (
                <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                  {fieldErrors.currency}
                </p>
              )}
            </div>

            <div className="space-y-1 md:col-span-2">
              <label htmlFor="edit-org-timezone" className="font-semibold text-foreground">
                Timezone (IANA)
              </label>
              <input
                id="edit-org-timezone"
                type="text"
                maxLength={80}
                placeholder="e.g. Africa/Lagos"
                value={form.timezone}
                disabled={isSaving}
                onChange={(e) => updateField('timezone', e.target.value)}
                aria-invalid={Boolean(fieldErrors.timezone)}
                className={`${inputClasses(Boolean(fieldErrors.timezone))} font-mono`}
              />
              {fieldErrors.timezone && (
                <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                  {fieldErrors.timezone}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/50">
            <button
              type="button"
              onClick={cancelEditing}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-semibold hover:bg-muted disabled:opacity-50 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              data-testid="save-org-profile-btn"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-60 cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {isSaving ? 'Saving...' : 'Save Profile Changes'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
