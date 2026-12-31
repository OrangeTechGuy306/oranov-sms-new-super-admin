'use client';

import React, { useRef, useState } from 'react';
import { Loader2, Plus, RefreshCw } from 'lucide-react';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Modal } from '@/components/ui/Modal';
import { platformService } from '@/lib/api/platformService';
import {
  buildCreateCampusPayload,
  sanitizeOrganizationMutationError,
  type CreateCampusFormState,
  type SanitizedOrganizationMutationError,
} from '@/lib/organizations/organizationManagement';

interface CreateCampusModalProps {
  isOpen: boolean;
  organizationId: string;
  organizationName: string;
  hasMainCampus: boolean;
  defaultCountry?: string | null;
  defaultTimezone?: string | null;
  onClose: () => void;
  onCreated: (campusName: string, campusCode: string) => void;
}

function inputClasses(hasError: boolean): string {
  return `w-full px-3 py-2 rounded-lg border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-60 ${
    hasError ? 'border-rose-500 focus:ring-rose-400/40' : 'border-border'
  }`;
}

export function CreateCampusModal({
  isOpen,
  organizationId,
  organizationName,
  hasMainCampus,
  defaultCountry,
  defaultTimezone,
  onClose,
  onCreated,
}: CreateCampusModalProps) {
  const [form, setForm] = useState<CreateCampusFormState>({
    name: '',
    code: '',
    isPrimary: !hasMainCampus,
    timezone: defaultTimezone ?? '',
    email: '',
    phone: '',
    addressLine1: '',
    city: '',
    country: defaultCountry ?? '',
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] =
    useState<SanitizedOrganizationMutationError | null>(null);
  const [isPending, setIsPending] = useState(false);
  const lockRef = useRef(false);

  const updateField = <K extends keyof CreateCampusFormState>(
    key: K,
    value: CreateCampusFormState[K]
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

  const handleClose = () => {
    if (lockRef.current) return;
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockRef.current) return;

    const effectiveForm: CreateCampusFormState = {
      ...form,
      // Enforce unique partial index invariant when a main campus already exists.
      isPrimary: hasMainCampus ? false : form.isPrimary,
    };

    const { payload, fieldErrors: validationErrors } =
      buildCreateCampusPayload(effectiveForm);
    if (!payload || Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    lockRef.current = true;
    setIsPending(true);
    setFieldErrors({});
    setSubmitError(null);

    try {
      const response = await platformService.createTenantCampus(
        organizationId,
        payload
      );
      onCreated(response.data.name, response.data.code);
      onClose();
    } catch (err) {
      const sanitized = sanitizeOrganizationMutationError(err, 'create_campus');
      setSubmitError(sanitized);
      if (Object.keys(sanitized.fieldErrors).length > 0) {
        setFieldErrors(sanitized.fieldErrors);
      }
    } finally {
      lockRef.current = false;
      setIsPending(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      size="lg"
      title={`Add Campus — ${organizationName}`}
      description="Calls POST /api/platform/v1/tenants/{tenantId}/campuses. Plan campus limits and code uniqueness are enforced atomically server-side."
      footer={
        <>
          <button
            type="button"
            onClick={handleClose}
            disabled={isPending}
            className="px-4 py-2 text-xs font-semibold rounded-lg border border-border text-foreground hover:bg-muted disabled:opacity-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="create-tenant-campus-form"
            disabled={isPending}
            data-testid="submit-create-campus-btn"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-60 cursor-pointer"
          >
            {isPending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Plus className="w-3.5 h-3.5" />
            )}
            {isPending ? 'Creating Campus...' : 'Create Campus'}
          </button>
        </>
      }
    >
      <form
        id="create-tenant-campus-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4 text-xs"
      >
        {submitError && (
          <AlertBanner
            variant={
              submitError.isCsrf || submitError.isQuotaExceeded
                ? 'warning'
                : 'error'
            }
            title={submitError.title}
            action={
              submitError.isCsrf ? (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Refresh
                </button>
              ) : undefined
            }
          >
            <p>{submitError.message}</p>
          </AlertBanner>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label htmlFor="campus-name" className="font-semibold text-foreground">
              Campus Name <span className="text-rose-500">*</span>
            </label>
            <input
              id="campus-name"
              type="text"
              maxLength={160}
              value={form.name}
              disabled={isPending}
              onChange={(e) => updateField('name', e.target.value)}
              placeholder="e.g. Victoria Island Annex"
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
            <label htmlFor="campus-code" className="font-semibold text-foreground">
              Campus Code <span className="text-rose-500">*</span>
            </label>
            <input
              id="campus-code"
              type="text"
              maxLength={32}
              value={form.code}
              disabled={isPending}
              onChange={(e) => updateField('code', e.target.value.toUpperCase())}
              placeholder="e.g. VI-ANNEX"
              aria-invalid={Boolean(fieldErrors.code)}
              className={`${inputClasses(Boolean(fieldErrors.code))} font-mono uppercase`}
            />
            {fieldErrors.code && (
              <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                {fieldErrors.code}
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label htmlFor="campus-email" className="font-semibold text-foreground">
              Contact Email (Optional)
            </label>
            <input
              id="campus-email"
              type="email"
              maxLength={255}
              value={form.email}
              disabled={isPending}
              onChange={(e) => updateField('email', e.target.value)}
              aria-invalid={Boolean(fieldErrors.email)}
              className={inputClasses(Boolean(fieldErrors.email))}
            />
            {fieldErrors.email && (
              <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label htmlFor="campus-phone" className="font-semibold text-foreground">
              Contact Phone (Optional)
            </label>
            <input
              id="campus-phone"
              type="tel"
              maxLength={40}
              value={form.phone}
              disabled={isPending}
              onChange={(e) => updateField('phone', e.target.value)}
              aria-invalid={Boolean(fieldErrors.phone)}
              className={inputClasses(Boolean(fieldErrors.phone))}
            />
            {fieldErrors.phone && (
              <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                {fieldErrors.phone}
              </p>
            )}
          </div>

          <div className="space-y-1 md:col-span-2">
            <label htmlFor="campus-address" className="font-semibold text-foreground">
              Address Line 1 (Optional)
            </label>
            <input
              id="campus-address"
              type="text"
              maxLength={240}
              value={form.addressLine1}
              disabled={isPending}
              onChange={(e) => updateField('addressLine1', e.target.value)}
              aria-invalid={Boolean(fieldErrors.addressLine1)}
              className={inputClasses(Boolean(fieldErrors.addressLine1))}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="campus-city" className="font-semibold text-foreground">
              City (Optional)
            </label>
            <input
              id="campus-city"
              type="text"
              maxLength={100}
              value={form.city}
              disabled={isPending}
              onChange={(e) => updateField('city', e.target.value)}
              className={inputClasses(Boolean(fieldErrors.city))}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="campus-country" className="font-semibold text-foreground">
              Country ISO-2 (Optional)
            </label>
            <input
              id="campus-country"
              type="text"
              maxLength={2}
              value={form.country}
              disabled={isPending}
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

          <div className="space-y-1 md:col-span-2">
            <label htmlFor="campus-timezone" className="font-semibold text-foreground">
              Timezone IANA (Optional)
            </label>
            <input
              id="campus-timezone"
              type="text"
              maxLength={80}
              placeholder="e.g. Africa/Lagos"
              value={form.timezone}
              disabled={isPending}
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

        <label
          className={`flex items-start gap-2 p-3 rounded-lg border border-border bg-muted/30 ${
            hasMainCampus ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'
          }`}
        >
          <input
            type="checkbox"
            checked={hasMainCampus ? false : form.isPrimary}
            disabled={isPending || hasMainCampus}
            onChange={(e) => updateField('isPrimary', e.target.checked)}
            className="mt-0.5"
          />
          <span className="text-[11px] text-foreground">
            <strong>Designate as Main Campus</strong>
            <span className="block text-muted-foreground mt-0.5">
              {hasMainCampus
                ? 'This organization already has an active main campus. New campuses created here are added as branch campuses.'
                : 'No main campus is currently registered. Check this box to designate the primary campus.'}
            </span>
          </span>
        </label>
      </form>
    </Modal>
  );
}
