'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePlatformOrganizationCreation } from '@/hooks/usePlatformOrganizationCreation';
import { PlatformAccessDeniedState } from '@/components/auth/PlatformAccessDeniedState';
import { PageHeader } from '@/components/layout/PageHeader';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  COUNTRY_PRESETS,
  CREATION_STEPS,
  EDUCATION_SYSTEM_PRESETS,
  INITIAL_LIFECYCLE_STATUS_OPTIONS,
  INSTITUTION_CATEGORY_OPTIONS,
  INSTITUTION_TYPE_OPTIONS,
  OWNERSHIP_TYPE_OPTIONS,
  type BackendInitialLifecycleStatusValue,
  type BackendOwnershipTypeValue,
} from '@/lib/organizations/organizationCreationMapper';
import { formatCurrency } from '@/lib/utils/formatters';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  CreditCard,
  Eye,
  Globe,
  Info,
  Layers,
  Loader2,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  User,
} from 'lucide-react';

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-rose-600 dark:text-rose-400 text-[11px] font-medium">
      {message}
    </p>
  );
}

function inputClasses(hasError: boolean): string {
  return `w-full px-3 py-2 rounded-lg border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-primary/40 ${
    hasError
      ? 'border-rose-500 focus:ring-rose-400/40'
      : 'border-border'
  }`;
}

export function OrganizationCreationLiveView() {
  const creation = usePlatformOrganizationCreation();
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);

  const {
    isAuthReady,
    canCreateOrganizations,
    canReadOrganizations,
    currentStep,
    formData,
    fieldErrors,
    submitError,
    isSubmitting,
    createdResult,
    uncertainOutcome,
    plansStatus,
    plans,
    updateField,
    setNameWithSuggestions,
    setSlugManually,
    setCountryWithDefaults,
    setInstitutionTypeWithCategories,
    toggleCategory,
    setMainCampusNameManually,
    goToStep,
    nextStep,
    prevStep,
    validateBeforeConfirm,
    submitOrganization,
    verifyUncertainOutcome,
    setUncertainRetryAcknowledged,
    dismissUncertainOutcomeForRetry,
    resetForm,
    reloadPlans,
  } = creation;

  if (!isAuthReady) {
    return (
      <div className="max-w-5xl mx-auto p-6 flex items-center gap-3 text-sm text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Verifying platform session and permissions...</span>
      </div>
    );
  }

  if (!canCreateOrganizations) {
    return (
      <PlatformAccessDeniedState
        title="Organization Creation Restricted (403)"
        description="Your platform administrator role does not include permission to create new school organizations."
        requiredPermission="organizations.create"
        reason="INSUFFICIENT_PERMISSION"
      />
    );
  }

  const selectedPlan = plans.find((p) => p.id === formData.planCode) ?? null;
  const fieldErrorEntries = Object.entries(fieldErrors);
  const isSubmissionBlockedByUncertainty = Boolean(
    uncertainOutcome && uncertainOutcome.verificationStatus === 'found'
  );
  const mustVerifyOrAcknowledgeBeforeRetry = Boolean(
    uncertainOutcome && !uncertainOutcome.retryAcknowledged
  );

  const handleOpenConfirm = () => {
    if (isSubmitting || mustVerifyOrAcknowledgeBeforeRetry || isSubmissionBlockedByUncertainty) {
      return;
    }
    if (validateBeforeConfirm()) {
      setIsConfirmOpen(true);
    }
  };

  const handleConfirmSubmit = async () => {
    await submitOrganization();
  };

  const countryPreset = COUNTRY_PRESETS.find((c) => c.code === formData.country.toUpperCase());

  if (createdResult) {
    const detailsHref = `/organizations/${encodeURIComponent(createdResult.id)}`;
    return (
      <div className="space-y-6 max-w-4xl mx-auto" data-testid="org-creation-success">
        <PageHeader
          title="Organization Created"
          description="Confirmed response received from POST /api/platform/v1/organizations."
          backUrl="/organizations"
        />

        <div className="bg-card text-card-foreground p-6 sm:p-8 rounded-2xl border border-border shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="w-14 h-14 bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400 rounded-full flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-xl font-bold text-foreground truncate">
                {createdResult.name}
              </h2>
              <p className="text-xs text-muted-foreground font-mono break-all">
                ID: {createdResult.id}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Badge status={createdResult.lifecycleStatus.toLowerCase()} dot size="sm" />
                <Badge variant="neutral" size="sm">
                  {createdResult.code}
                </Badge>
                <Badge variant="neutral" size="sm">
                  {createdResult.slug}
                </Badge>
                {createdResult.idempotencyReplayed && (
                  <Badge variant="info" size="sm" data-testid="idempotency-replayed-badge">
                    Replayed Result
                  </Badge>
                )}
              </div>
              {createdResult.idempotencyReplayed && (
                <p
                  className="text-[11px] text-muted-foreground pt-1"
                  data-testid="idempotency-replayed-note"
                >
                  Confirmed from your prior submission attempt — no duplicate organization was
                  created.
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-muted/40 border border-border space-y-2">
              <h3 className="font-bold uppercase tracking-wider text-foreground">
                Verified Backend Records Created
              </h3>
              <dl className="space-y-1.5">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Organization ID</dt>
                  <dd className="font-mono text-foreground text-right truncate max-w-[200px]" title={createdResult.id}>
                    {createdResult.id}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Subdomain / Slug</dt>
                  <dd className="font-mono text-foreground">{createdResult.subdomain ?? createdResult.slug}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Institution Type</dt>
                  <dd className="font-medium text-foreground">{createdResult.institutionType}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Region & Currency</dt>
                  <dd className="font-medium text-foreground">
                    {createdResult.country} • {createdResult.currency} • {createdResult.timezone}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Main Campus</dt>
                  <dd className="font-medium text-foreground text-right">
                    {createdResult.mainCampus.name} ({createdResult.mainCampus.code})
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Max Campuses Quota</dt>
                  <dd className="font-mono text-foreground">
                    {createdResult.maxCampuses ?? '—'}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="p-4 rounded-xl bg-muted/40 border border-border space-y-2">
              <h3 className="font-bold uppercase tracking-wider text-foreground">
                Post-Creation Operations Status
              </h3>
              <ul className="space-y-2">
                <li className="flex items-start justify-between gap-2">
                  <span className="text-muted-foreground">RBAC Roles & Baseline</span>
                  <Badge variant={createdResult.rbacProvisioned ? 'success' : 'warning'} size="sm">
                    {createdResult.rbacProvisioned ? 'Provisioned' : 'Not Confirmed'}
                  </Badge>
                </li>
                <li className="flex items-start justify-between gap-2">
                  <span className="text-muted-foreground">Baseline Plan ID (RBAC Only)</span>
                  <span className="font-mono font-semibold text-foreground">
                    {createdResult.planId}
                  </span>
                </li>
                <li className="flex items-start justify-between gap-2">
                  <span className="text-muted-foreground">Baseline Tenant Provisioning Record</span>
                  <Badge variant="neutral" size="sm">
                    {createdResult.subscriptionSetup.baselineRecordLabel}
                  </Badge>
                </li>
                <li className="flex items-start justify-between gap-2">
                  <span className="text-muted-foreground">Owner Invitation Record</span>
                  {createdResult.ownerInvitation ? (
                    <Badge variant="info" size="sm">
                      {createdResult.ownerInvitation.status}
                    </Badge>
                  ) : (
                    <Badge variant="neutral" size="sm">
                      Not Requested
                    </Badge>
                  )}
                </li>
                <li className="flex items-start justify-between gap-2">
                  <span className="text-muted-foreground">Owner Email Delivery</span>
                  <Badge variant="neutral" size="sm">
                    {createdResult.ownerInvitation ? 'Unconfirmed (Async)' : 'N/A'}
                  </Badge>
                </li>
                <li className="flex items-start justify-between gap-2">
                  <span className="text-muted-foreground">Commercial Subscription</span>
                  <Badge
                    variant={createdResult.subscriptionSetup.commercialBadgeVariant}
                    size="sm"
                    data-testid="commercial-subscription-badge"
                  >
                    {createdResult.subscriptionSetup.commercialRecordLabel}
                  </Badge>
                </li>
                <li className="flex items-start justify-between gap-2">
                  <span className="text-muted-foreground">Subscription Setup Status</span>
                  <div className="flex flex-col items-end gap-0.5">
                    <Badge
                      variant={createdResult.subscriptionSetup.badgeVariant}
                      size="sm"
                      data-testid="subscription-setup-status-badge"
                    >
                      {createdResult.subscriptionSetup.statusLabel}
                    </Badge>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      {createdResult.subscriptionSetup.setupStatusKey}
                    </span>
                  </div>
                </li>
                <li className="flex items-start justify-between gap-2">
                  <span className="text-muted-foreground">8-Stage Provisioning Pipeline</span>
                  <Badge variant="warning" size="sm">
                    Not Started
                  </Badge>
                </li>
              </ul>
            </div>
          </div>

          <AlertBanner variant="info" title="Important Next-Step Disclosures">
            <ul className="list-disc pl-4 space-y-1">
              {createdResult.ownerInvitation ? (
                <li>
                  An owner invitation record was created for{' '}
                  <strong className="font-mono">{createdResult.ownerInvitation.invitedEmail}</strong>{' '}
                  (expires {new Date(createdResult.ownerInvitation.expiresAt).toLocaleString()}).
                  Email delivery is dispatched asynchronously on a best-effort basis and is not
                  confirmed by this response. No invitation token is returned or displayed.
                </li>
              ) : (
                <li>
                  No initial owner user was created. Assign or invite an owner via the organization
                  owner-invitation workflow before activation.
                </li>
              )}
              <li data-testid="subscription-setup-disclosure">
                {createdResult.subscriptionSetup.explanation}
              </li>
              <li>
                No 8-stage tenant provisioning job was triggered. Activation requires onboarding
                completion and a separate lifecycle transition.
              </li>
            </ul>
          </AlertBanner>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border">
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 text-xs font-semibold rounded-lg border border-border text-foreground hover:bg-muted cursor-pointer"
            >
              Create Another Organization
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/organizations"
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-border text-foreground hover:bg-muted"
              >
                Back to Directory
              </Link>
              <Link
                href={detailsHref}
                data-testid="view-created-org-link"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-1.5"
              >
                <Eye className="w-3.5 h-3.5" />
                View Organization Details
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <PageHeader
        title="Create New School Organization"
        description="Creates a tenant organization via the Express Platform API (POST /api/platform/v1/organizations) with initial main campus, profile, default settings, educational levels, and baseline RBAC."
        backUrl="/organizations"
        badge={
          <Badge variant="info" size="sm">
            Live API
          </Badge>
        }
      />

      {/* Honest Scope Disclosure */}
      <AlertBanner variant="notice" title="What Is Saved Here vs. Configured Later">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px] pt-1">
          <div>
            <p className="font-semibold text-foreground mb-1">Saved During Creation</p>
            <p>
              Identity, legal name, code, slug (also used as subdomain), ownership &amp; institution
              type, education system code, contact/address, regional defaults, optional main campus
              basics, optional owner invitation record, baseline plan ID, and RBAC provisioning.
            </p>
          </div>
          <div>
            <p className="font-semibold text-foreground mb-1">Separate Workflows Later</p>
            <p>
              Commercial subscription &amp; billing cycle, trial period &amp; invoices, 8-stage
              provisioning pipeline, registration review, lifecycle activation, branding,
              accreditation, and academic year start month.
            </p>
          </div>
          <div>
            <p className="font-semibold text-foreground mb-1">Not Supported on This Endpoint</p>
            <p>
              Internal notes, campus street/postal/capacity, owner role title, trial toggle,
              billing cycle, and browser draft saving (disabled in live mode to avoid storing
              personal contact data in localStorage).
            </p>
          </div>
        </div>
      </AlertBanner>

      {/* Uncertain Outcome Recovery Gate */}
      {uncertainOutcome && (
        <AlertBanner
          variant="warning"
          title="Outcome Uncertain — Verify Before Resubmitting"
        >
          <div className="space-y-3" data-testid="uncertain-outcome-panel">
            <p>{uncertainOutcome.message}</p>
            <p className="font-mono text-[11px]">
              Attempted: <strong>{uncertainOutcome.attemptedName}</strong> • code{' '}
              <strong>{uncertainOutcome.attemptedCode}</strong> • slug{' '}
              <strong>{uncertainOutcome.attemptedSlug}</strong>
            </p>

            {uncertainOutcome.verificationStatus === 'found' && uncertainOutcome.verifiedMatch && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200 space-y-2">
                <p className="font-semibold">
                  Organization Already Exists on Backend — Do Not Submit Again
                </p>
                <p className="text-[11px]">
                  Found <strong>{uncertainOutcome.verifiedMatch.name}</strong> (
                  <span className="font-mono">{uncertainOutcome.verifiedMatch.code}</span> /{' '}
                  <span className="font-mono">{uncertainOutcome.verifiedMatch.slug}</span>).
                </p>
                <Link
                  href={`/organizations/${encodeURIComponent(uncertainOutcome.verifiedMatch.id)}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Open Created Organization
                </Link>
              </div>
            )}

            {uncertainOutcome.verificationMessage &&
              uncertainOutcome.verificationStatus !== 'found' && (
                <p className="text-[11px] font-medium">{uncertainOutcome.verificationMessage}</p>
              )}

            <div className="flex flex-wrap items-center gap-2">
              {canReadOrganizations && uncertainOutcome.verificationStatus !== 'found' && (
                <button
                  type="button"
                  onClick={() => void verifyUncertainOutcome()}
                  disabled={uncertainOutcome.verificationStatus === 'checking'}
                  className="px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-semibold hover:bg-amber-800 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {uncertainOutcome.verificationStatus === 'checking' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  Verify in Organizations Directory
                </button>
              )}
              <Link
                href="/organizations"
                className="px-3 py-1.5 rounded-lg border border-amber-400 text-amber-900 dark:text-amber-200 text-xs font-semibold hover:bg-amber-100/60 dark:hover:bg-amber-900/30"
              >
                Open Organizations Directory
              </Link>
            </div>

            {uncertainOutcome.verificationStatus !== 'found' && (
              <div className="pt-2 border-t border-amber-300/60 dark:border-amber-800 space-y-2">
                <label className="flex items-start gap-2 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={uncertainOutcome.retryAcknowledged}
                    onChange={(e) => setUncertainRetryAcknowledged(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I have reconciled the Organizations Directory for{' '}
                    <strong className="font-mono">{uncertainOutcome.attemptedSlug}</strong> and
                    confirmed it was not created. Retrying with unchanged details preserves
                    idempotency protection against duplicate creation.
                  </span>
                </label>
                {uncertainOutcome.retryAcknowledged && (
                  <button
                    type="button"
                    onClick={dismissUncertainOutcomeForRetry}
                    className="px-3 py-1.5 rounded-lg border border-border bg-background text-foreground text-xs font-semibold hover:bg-muted cursor-pointer"
                  >
                    Unlock Submission Form
                  </button>
                )}
              </div>
            )}
          </div>
        </AlertBanner>
      )}

      {/* Submission Error Banner */}
      {submitError && !uncertainOutcome && (
        <AlertBanner variant="error" title={submitError.title}>
          <p>{submitError.message}</p>
        </AlertBanner>
      )}

      {/* Validation Summary */}
      {fieldErrorEntries.length > 0 && (
        <AlertBanner variant="error" title="Please Fix the Following Fields">
          <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
            {fieldErrorEntries.slice(0, 8).map(([key, msg]) => (
              <li key={key}>
                <span className="font-mono font-semibold">{key}</span>: {msg}
              </li>
            ))}
          </ul>
        </AlertBanner>
      )}

      {/* Stepper Bar */}
      <nav
        aria-label="Organization creation steps"
        className="bg-card text-card-foreground p-4 rounded-xl border border-border shadow-xs"
      >
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {CREATION_STEPS.map((step) => {
            const isActive = step.id === currentStep;
            const isPassed = step.id < currentStep;
            return (
              <button
                key={step.id}
                type="button"
                aria-current={isActive ? 'step' : undefined}
                onClick={() => {
                  if (step.id < currentStep) goToStep(step.id);
                }}
                disabled={step.id > currentStep}
                className={`flex flex-col text-left p-2 rounded-lg transition-all ${
                  isActive
                    ? 'bg-primary/10 border-l-3 border-primary text-primary'
                    : isPassed
                      ? 'text-foreground/80 hover:bg-muted cursor-pointer'
                      : 'opacity-45 cursor-not-allowed'
                }`}
              >
                <span className="text-[10px] font-bold uppercase tracking-wider">
                  Step {step.id} {isPassed ? '✓' : ''}
                </span>
                <span className="text-xs font-semibold truncate">{step.title}</span>
                <span className="text-[10px] text-muted-foreground truncate">{step.subtitle}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Form Card */}
      <div className="bg-card text-card-foreground p-6 rounded-xl border border-border shadow-xs space-y-6">
        {/* Step 1: Identity */}
        {currentStep === 1 && (
          <div className="space-y-5">
            <div className="border-b border-border pb-3">
              <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
                <Building2 className="w-5 h-5 text-primary" />
                Step 1: Organization Identity &amp; Initial Status
              </h2>
              <p className="text-xs text-muted-foreground mt-1">
                Unique code and slug are enforced server-side (409 Conflict if duplicated).
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1.5">
                <label htmlFor="org-name" className="font-semibold text-foreground">
                  Organization Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="org-name"
                  type="text"
                  maxLength={200}
                  value={formData.name}
                  onChange={(e) => setNameWithSuggestions(e.target.value)}
                  placeholder="e.g. Oakridge Combined College"
                  aria-invalid={Boolean(fieldErrors.name)}
                  aria-describedby={fieldErrors.name ? 'org-name-error' : undefined}
                  className={inputClasses(Boolean(fieldErrors.name))}
                />
                <FieldError id="org-name-error" message={fieldErrors.name} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-legal-name" className="font-semibold text-foreground">
                  Registered / Legal Name (Optional)
                </label>
                <input
                  id="org-legal-name"
                  type="text"
                  maxLength={255}
                  value={formData.legalName}
                  onChange={(e) => updateField('legalName', e.target.value)}
                  placeholder="e.g. Oakridge Educational Trust Ltd."
                  aria-invalid={Boolean(fieldErrors.legalName)}
                  aria-describedby={fieldErrors.legalName ? 'org-legal-name-error' : undefined}
                  className={inputClasses(Boolean(fieldErrors.legalName))}
                />
                <FieldError id="org-legal-name-error" message={fieldErrors.legalName} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-code" className="font-semibold text-foreground">
                  Unique Organization Code <span className="text-rose-500">*</span>
                </label>
                <input
                  id="org-code"
                  type="text"
                  maxLength={32}
                  value={formData.code}
                  onChange={(e) => updateField('code', e.target.value.toUpperCase())}
                  placeholder="e.g. OAKRIDGE"
                  aria-invalid={Boolean(fieldErrors.code)}
                  aria-describedby={fieldErrors.code ? 'org-code-error' : undefined}
                  className={`${inputClasses(Boolean(fieldErrors.code))} font-mono uppercase`}
                />
                <p className="text-[10px] text-muted-foreground">
                  2–32 characters: letters, numbers, underscores, or hyphens.
                </p>
                <FieldError id="org-code-error" message={fieldErrors.code} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-slug" className="font-semibold text-foreground">
                  Workspace Slug / Subdomain <span className="text-rose-500">*</span>
                </label>
                <input
                  id="org-slug"
                  type="text"
                  maxLength={64}
                  value={formData.slug}
                  onChange={(e) => setSlugManually(e.target.value)}
                  placeholder="e.g. oakridge-college"
                  aria-invalid={Boolean(fieldErrors.slug)}
                  aria-describedby={fieldErrors.slug ? 'org-slug-error' : undefined}
                  className={`${inputClasses(Boolean(fieldErrors.slug))} font-mono lowercase`}
                />
                <p className="text-[10px] text-muted-foreground">
                  3–64 lowercase alphanumeric characters separated by hyphens. Backend sets subdomain
                  to this slug.
                </p>
                <FieldError id="org-slug-error" message={fieldErrors.slug} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-ownership-type" className="font-semibold text-foreground">
                  Ownership Type
                </label>
                <select
                  id="org-ownership-type"
                  value={formData.ownershipType}
                  onChange={(e) =>
                    updateField('ownershipType', e.target.value as BackendOwnershipTypeValue)
                  }
                  className={inputClasses(Boolean(fieldErrors.ownershipType))}
                >
                  {OWNERSHIP_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <FieldError id="org-ownership-type-error" message={fieldErrors.ownershipType} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-initial-status" className="font-semibold text-foreground">
                  Initial Lifecycle Status
                </label>
                <select
                  id="org-initial-status"
                  value={formData.initialLifecycleStatus}
                  onChange={(e) =>
                    updateField(
                      'initialLifecycleStatus',
                      e.target.value as BackendInitialLifecycleStatusValue
                    )
                  }
                  className={inputClasses(Boolean(fieldErrors.initialLifecycleStatus))}
                >
                  {INITIAL_LIFECYCLE_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-muted-foreground">
                  {
                    INITIAL_LIFECYCLE_STATUS_OPTIONS.find(
                      (o) => o.value === formData.initialLifecycleStatus
                    )?.description
                  }
                </p>
                <FieldError
                  id="org-initial-status-error"
                  message={fieldErrors.initialLifecycleStatus}
                />
              </div>
            </div>
          </div>
        )}

        {/* Step 2: Classification & Education System */}
        {currentStep === 2 && (
          <div className="space-y-5">
            <div className="border-b border-border pb-3">
              <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
                <Layers className="w-5 h-5 text-primary" />
                Step 2: Institution Classification &amp; Education System
              </h2>
              <p className="text-xs text-muted-foreground mt-1">
                Select the canonical backend institution type, optional categories, and education
                system template used to seed default educational levels.
              </p>
            </div>

            <div className="space-y-2 text-xs">
              <p className="font-semibold text-foreground">
                Primary Institution Type <span className="text-rose-500">*</span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {INSTITUTION_TYPE_OPTIONS.map((opt) => {
                  const selected = formData.institutionType === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setInstitutionTypeWithCategories(opt.value)}
                      className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                        selected
                          ? 'border-primary bg-primary/10 ring-1 ring-primary'
                          : 'border-border bg-background hover:bg-muted/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-foreground">{opt.label}</span>
                        <Badge variant={selected ? 'info' : 'neutral'} size="sm">
                          {selected ? 'Selected' : 'Select'}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1">{opt.description}</p>
                    </button>
                  );
                })}
              </div>
              <FieldError id="org-inst-type-error" message={fieldErrors.institutionType} />
            </div>

            <div className="space-y-2 text-xs pt-2 border-t border-border/60">
              <p className="font-semibold text-foreground">
                Institution Categories (Optional, up to 20)
              </p>
              <p className="text-[11px] text-muted-foreground">
                Stored as tags on the organization record. When omitted, the backend defaults to{' '}
                <code className="font-mono">[{formData.institutionType}]</code>.
              </p>
              <div className="flex flex-wrap gap-2">
                {INSTITUTION_CATEGORY_OPTIONS.map((cat) => {
                  const active = formData.institutionCategories.includes(cat.value);
                  return (
                    <button
                      key={cat.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleCategory(cat.value)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                        active
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border bg-background text-muted-foreground hover:bg-muted'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
              <FieldError id="org-inst-cats-error" message={fieldErrors.institutionCategories} />
            </div>

            <div className="space-y-1.5 text-xs pt-2 border-t border-border/60 max-w-lg">
              <label htmlFor="org-edu-system" className="font-semibold text-foreground">
                Education System Template Code (Optional)
              </label>
              <select
                id="org-edu-system"
                value={formData.educationSystemCode}
                onChange={(e) => updateField('educationSystemCode', e.target.value)}
                className={inputClasses(Boolean(fieldErrors.educationSystemCode))}
              >
                <option value="">Use backend country default</option>
                {EDUCATION_SYSTEM_PRESETS.map((tpl) => (
                  <option key={tpl.code} value={tpl.code}>
                    {tpl.name} ({tpl.code})
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-muted-foreground">
                Automatically seeds matching educational levels and assigns them to the main
                campus during creation.
              </p>
              <FieldError id="org-edu-system-error" message={fieldErrors.educationSystemCode} />
            </div>
          </div>
        )}

        {/* Step 3: Contact & Location */}
        {currentStep === 3 && (
          <div className="space-y-5">
            <div className="border-b border-border pb-3">
              <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
                <Phone className="w-5 h-5 text-primary" />
                Step 3: Contact &amp; Headquarters Location
              </h2>
              <p className="text-xs text-muted-foreground mt-1">
                Country must be a 2-letter ISO 3166-1 alpha-2 code (e.g. NG, GB, US). Selecting a
                preset updates regional defaults automatically.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1.5">
                <label htmlFor="org-contact-email" className="font-semibold text-foreground">
                  Official Contact Email <span className="text-rose-500">*</span>
                </label>
                <input
                  id="org-contact-email"
                  type="email"
                  maxLength={255}
                  value={formData.contactEmail}
                  onChange={(e) => updateField('contactEmail', e.target.value)}
                  placeholder="admissions@oakridge.edu"
                  aria-invalid={Boolean(fieldErrors.contactEmail)}
                  aria-describedby={fieldErrors.contactEmail ? 'org-contact-email-error' : undefined}
                  className={inputClasses(Boolean(fieldErrors.contactEmail))}
                />
                <FieldError id="org-contact-email-error" message={fieldErrors.contactEmail} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-contact-phone" className="font-semibold text-foreground">
                  Official Telephone (Optional)
                </label>
                <input
                  id="org-contact-phone"
                  type="tel"
                  maxLength={64}
                  value={formData.contactPhone}
                  onChange={(e) => updateField('contactPhone', e.target.value)}
                  placeholder={
                    countryPreset ? `${countryPreset.defaultPhonePrefix} ...` : '+234 800 000 0000'
                  }
                  aria-invalid={Boolean(fieldErrors.contactPhone)}
                  aria-describedby={fieldErrors.contactPhone ? 'org-contact-phone-error' : undefined}
                  className={inputClasses(Boolean(fieldErrors.contactPhone))}
                />
                <FieldError id="org-contact-phone-error" message={fieldErrors.contactPhone} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-country" className="font-semibold text-foreground">
                  Country (ISO-2 Code) <span className="text-rose-500">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="org-country"
                    type="text"
                    maxLength={2}
                    value={formData.country}
                    onChange={(e) => setCountryWithDefaults(e.target.value)}
                    placeholder="NG"
                    aria-invalid={Boolean(fieldErrors.country)}
                    aria-describedby={fieldErrors.country ? 'org-country-error' : undefined}
                    className={`${inputClasses(Boolean(fieldErrors.country))} w-24 font-mono uppercase`}
                  />
                  <select
                    aria-label="Country preset"
                    value={countryPreset?.code ?? ''}
                    onChange={(e) => {
                      if (e.target.value) setCountryWithDefaults(e.target.value);
                    }}
                    className={inputClasses(false)}
                  >
                    <option value="">Choose preset…</option>
                    {COUNTRY_PRESETS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
                <FieldError id="org-country-error" message={fieldErrors.country} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-website" className="font-semibold text-foreground">
                  Website URL (Optional)
                </label>
                <input
                  id="org-website"
                  type="url"
                  value={formData.website}
                  onChange={(e) => updateField('website', e.target.value)}
                  placeholder="https://oakridge.edu"
                  aria-invalid={Boolean(fieldErrors.website)}
                  aria-describedby={fieldErrors.website ? 'org-website-error' : undefined}
                  className={inputClasses(Boolean(fieldErrors.website))}
                />
                <FieldError id="org-website-error" message={fieldErrors.website} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-state" className="font-semibold text-foreground">
                  State / Province / Region (Optional)
                </label>
                <input
                  id="org-state"
                  type="text"
                  maxLength={120}
                  value={formData.stateOrProvince}
                  onChange={(e) => updateField('stateOrProvince', e.target.value)}
                  placeholder="e.g. Lagos"
                  className={inputClasses(Boolean(fieldErrors.stateOrProvince))}
                />
                <FieldError id="org-state-error" message={fieldErrors.stateOrProvince} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-city" className="font-semibold text-foreground">
                  City (Optional)
                </label>
                <input
                  id="org-city"
                  type="text"
                  maxLength={120}
                  value={formData.city}
                  onChange={(e) => updateField('city', e.target.value)}
                  placeholder="e.g. Ikeja"
                  className={inputClasses(Boolean(fieldErrors.city))}
                />
                <FieldError id="org-city-error" message={fieldErrors.city} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-addr1" className="font-semibold text-foreground">
                  Address Line 1 (Optional)
                </label>
                <input
                  id="org-addr1"
                  type="text"
                  maxLength={255}
                  value={formData.addressLine1}
                  onChange={(e) => updateField('addressLine1', e.target.value)}
                  placeholder="Street address"
                  className={inputClasses(Boolean(fieldErrors.addressLine1))}
                />
                <FieldError id="org-addr1-error" message={fieldErrors.addressLine1} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-addr2" className="font-semibold text-foreground">
                  Address Line 2 (Optional)
                </label>
                <input
                  id="org-addr2"
                  type="text"
                  maxLength={255}
                  value={formData.addressLine2}
                  onChange={(e) => updateField('addressLine2', e.target.value)}
                  placeholder="Suite, building, or district"
                  className={inputClasses(Boolean(fieldErrors.addressLine2))}
                />
                <FieldError id="org-addr2-error" message={fieldErrors.addressLine2} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="org-postal" className="font-semibold text-foreground">
                  Postal / ZIP Code (Optional)
                </label>
                <input
                  id="org-postal"
                  type="text"
                  maxLength={32}
                  value={formData.postalCode}
                  onChange={(e) => updateField('postalCode', e.target.value)}
                  placeholder="Postal code"
                  className={inputClasses(Boolean(fieldErrors.postalCode))}
                />
                <FieldError id="org-postal-error" message={fieldErrors.postalCode} />
              </div>
            </div>
          </div>
        )}

        {/* Step 4: Regional Defaults & Initial Main Campus */}
        {currentStep === 4 && (
          <div className="space-y-6">
            <div className="space-y-4">
              <div className="border-b border-border pb-3">
                <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
                  <Globe className="w-5 h-5 text-primary" />
                  Step 4: Regional Defaults &amp; Initial Main Campus
                </h2>
                <p className="text-xs text-muted-foreground mt-1">
                  Leave optional fields blank to inherit backend country defaults.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                <div className="space-y-1.5">
                  <label htmlFor="org-currency" className="font-semibold text-foreground">
                    Currency (ISO-3)
                  </label>
                  <input
                    id="org-currency"
                    type="text"
                    maxLength={3}
                    value={formData.currency}
                    onChange={(e) => updateField('currency', e.target.value.toUpperCase())}
                    placeholder="NGN"
                    className={`${inputClasses(Boolean(fieldErrors.currency))} font-mono uppercase`}
                  />
                  <FieldError id="org-currency-error" message={fieldErrors.currency} />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="org-timezone" className="font-semibold text-foreground">
                    IANA Timezone
                  </label>
                  <input
                    id="org-timezone"
                    type="text"
                    maxLength={64}
                    value={formData.timezone}
                    onChange={(e) => updateField('timezone', e.target.value)}
                    placeholder="Africa/Lagos"
                    className={inputClasses(Boolean(fieldErrors.timezone))}
                  />
                  <FieldError id="org-timezone-error" message={fieldErrors.timezone} />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="org-locale" className="font-semibold text-foreground">
                    Locale (BCP-47)
                  </label>
                  <input
                    id="org-locale"
                    type="text"
                    maxLength={32}
                    value={formData.locale}
                    onChange={(e) => updateField('locale', e.target.value)}
                    placeholder="en-NG"
                    className={inputClasses(Boolean(fieldErrors.locale))}
                  />
                  <FieldError id="org-locale-error" message={fieldErrors.locale} />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="org-max-campuses" className="font-semibold text-foreground">
                    Max Campuses (Optional)
                  </label>
                  <input
                    id="org-max-campuses"
                    type="number"
                    min={1}
                    max={500}
                    step={1}
                    value={formData.maxCampuses}
                    onChange={(e) => updateField('maxCampuses', e.target.value)}
                    placeholder="Plan default"
                    className={inputClasses(Boolean(fieldErrors.maxCampuses))}
                  />
                  <FieldError id="org-max-campuses-error" message={fieldErrors.maxCampuses} />
                </div>
              </div>
            </div>

            <div className="space-y-4 pt-4 border-t border-border">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <MapPin className="w-4 h-4 text-primary" />
                <span>Initial Main Campus (Optional Overrides)</span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Backend always creates one designated <code>MAIN</code> campus in{' '}
                <code>ACTIVE</code> status. Campus street address, postal code, and student capacity
                must be configured after creation.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="space-y-1.5">
                  <label htmlFor="mc-name" className="font-semibold text-foreground">
                    Main Campus Name (Optional)
                  </label>
                  <input
                    id="mc-name"
                    type="text"
                    maxLength={160}
                    value={formData.mainCampusName}
                    onChange={(e) => setMainCampusNameManually(e.target.value)}
                    placeholder="Defaults to '<Organization Name> Main Campus'"
                    className={inputClasses(Boolean(fieldErrors.mainCampusName))}
                  />
                  <FieldError id="mc-name-error" message={fieldErrors.mainCampusName} />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="mc-code" className="font-semibold text-foreground">
                    Main Campus Code (Optional)
                  </label>
                  <input
                    id="mc-code"
                    type="text"
                    maxLength={32}
                    value={formData.mainCampusCode}
                    onChange={(e) => updateField('mainCampusCode', e.target.value.toUpperCase())}
                    placeholder="MAIN"
                    className={`${inputClasses(Boolean(fieldErrors.mainCampusCode))} font-mono uppercase`}
                  />
                  <FieldError id="mc-code-error" message={fieldErrors.mainCampusCode} />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="mc-city" className="font-semibold text-foreground">
                    Campus City Override (Optional)
                  </label>
                  <input
                    id="mc-city"
                    type="text"
                    maxLength={120}
                    value={formData.mainCampusCity}
                    onChange={(e) => updateField('mainCampusCity', e.target.value)}
                    placeholder={formData.city || 'Inherits organization city'}
                    className={inputClasses(Boolean(fieldErrors.mainCampusCity))}
                  />
                  <FieldError id="mc-city-error" message={fieldErrors.mainCampusCity} />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="mc-state" className="font-semibold text-foreground">
                    Campus State / Province Override (Optional)
                  </label>
                  <input
                    id="mc-state"
                    type="text"
                    maxLength={120}
                    value={formData.mainCampusStateOrProvince}
                    onChange={(e) => updateField('mainCampusStateOrProvince', e.target.value)}
                    placeholder={formData.stateOrProvince || 'Inherits organization region'}
                    className={inputClasses(Boolean(fieldErrors.mainCampusStateOrProvince))}
                  />
                  <FieldError id="mc-state-error" message={fieldErrors.mainCampusStateOrProvince} />
                </div>

                <div className="space-y-1.5 md:col-span-2 max-w-sm">
                  <label htmlFor="mc-timezone" className="font-semibold text-foreground">
                    Campus Timezone Override (Optional)
                  </label>
                  <input
                    id="mc-timezone"
                    type="text"
                    maxLength={64}
                    value={formData.mainCampusTimezone}
                    onChange={(e) => updateField('mainCampusTimezone', e.target.value)}
                    placeholder={formData.timezone || 'Inherits organization timezone'}
                    className={inputClasses(Boolean(fieldErrors.mainCampusTimezone))}
                  />
                  <FieldError id="mc-timezone-error" message={fieldErrors.mainCampusTimezone} />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Step 5: Initial Owner & Baseline Plan */}
        {currentStep === 5 && (
          <div className="space-y-6">
            {/* Initial Owner Section */}
            <div className="space-y-4">
              <div className="border-b border-border pb-3">
                <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
                  <User className="w-5 h-5 text-primary" />
                  Step 5: Initial Owner Invitation &amp; Baseline Plan
                </h2>
                <p className="text-xs text-muted-foreground mt-1">
                  Owner provisioning and baseline plan selection are both optional during creation.
                </p>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-border bg-muted/30 cursor-pointer text-xs">
                <input
                  type="checkbox"
                  checked={formData.includeOwner}
                  onChange={(e) => updateField('includeOwner', e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong className="text-foreground">Create initial Organization Owner &amp; invitation record</strong>
                  <span className="block text-[11px] text-muted-foreground mt-0.5">
                    Creates or links the owner account with role <code>OWNER</code> (title
                    &quot;Organization Owner&quot;) and queues an asynchronous invitation email.
                    Role title customization is not accepted by this endpoint.
                  </span>
                </span>
              </label>

              {formData.includeOwner && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1.5">
                    <label htmlFor="owner-first-name" className="font-semibold text-foreground">
                      Owner First Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="owner-first-name"
                      type="text"
                      maxLength={100}
                      value={formData.ownerFirstName}
                      onChange={(e) => updateField('ownerFirstName', e.target.value)}
                      placeholder="e.g. Evelyn"
                      aria-invalid={Boolean(fieldErrors.ownerFirstName)}
                      className={inputClasses(Boolean(fieldErrors.ownerFirstName))}
                    />
                    <FieldError id="owner-first-name-error" message={fieldErrors.ownerFirstName} />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="owner-last-name" className="font-semibold text-foreground">
                      Owner Last Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="owner-last-name"
                      type="text"
                      maxLength={100}
                      value={formData.ownerLastName}
                      onChange={(e) => updateField('ownerLastName', e.target.value)}
                      placeholder="e.g. Vance"
                      aria-invalid={Boolean(fieldErrors.ownerLastName)}
                      className={inputClasses(Boolean(fieldErrors.ownerLastName))}
                    />
                    <FieldError id="owner-last-name-error" message={fieldErrors.ownerLastName} />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="owner-email" className="font-semibold text-foreground">
                      Owner Email <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="owner-email"
                      type="email"
                      maxLength={255}
                      value={formData.ownerEmail}
                      onChange={(e) => updateField('ownerEmail', e.target.value)}
                      placeholder="owner@oakridge.edu"
                      aria-invalid={Boolean(fieldErrors.ownerEmail)}
                      className={inputClasses(Boolean(fieldErrors.ownerEmail))}
                    />
                    <FieldError id="owner-email-error" message={fieldErrors.ownerEmail} />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="owner-phone" className="font-semibold text-foreground">
                      Owner Telephone (Optional)
                    </label>
                    <input
                      id="owner-phone"
                      type="tel"
                      maxLength={64}
                      value={formData.ownerPhone}
                      onChange={(e) => updateField('ownerPhone', e.target.value)}
                      placeholder={
                        countryPreset ? `${countryPreset.defaultPhonePrefix} ...` : '+234 ...'
                      }
                      aria-invalid={Boolean(fieldErrors.ownerPhone)}
                      className={inputClasses(Boolean(fieldErrors.ownerPhone))}
                    />
                    <FieldError id="owner-phone-error" message={fieldErrors.ownerPhone} />
                  </div>
                </div>
              )}
            </div>

            {/* Baseline Plan Selection */}
            <div className="space-y-4 pt-4 border-t border-border">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <CreditCard className="w-4 h-4 text-primary" />
                  <span>Baseline Plan ID (Optional)</span>
                </div>
                {plansStatus === 'unavailable' && (
                  <button
                    type="button"
                    onClick={reloadPlans}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry Plan Lookup
                  </button>
                )}
              </div>

              <div className="p-3 rounded-lg bg-muted/40 border border-border text-[11px] text-muted-foreground flex gap-2">
                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                <p>
                  This endpoint sends <code>planCode</code> as the canonical{' '}
                  <strong>plan ID</strong> (e.g. <code>plan_starter</code>,{' '}
                  <code>plan_standard</code>) to initialize RBAC baseline entitlements and default
                  campus limits. It does <strong>not</strong> configure a commercial billing cycle,
                  trial period, or invoice.
                </p>
              </div>

              {plansStatus === 'loading' && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Loading canonical plans from backend...</span>
                </div>
              )}

              {plansStatus === 'forbidden' && (
                <AlertBanner variant="info">
                  Plan catalog lookup requires <code>billing.subscriptions.read</code> permission.
                  Leaving this unset uses the backend default (<code>plan_starter</code>); commercial
                  subscriptions can be assigned afterward.
                </AlertBanner>
              )}

              {plansStatus === 'unavailable' && (
                <AlertBanner variant="warning">
                  Could not load live plans from the backend. Leave unselected to use the backend
                  default (<code>plan_starter</code>), or retry loading plans.
                </AlertBanner>
              )}

              {plansStatus === 'ready' && (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => updateField('planCode', '')}
                    aria-pressed={formData.planCode === ''}
                    className={`w-full sm:w-auto px-3.5 py-2 rounded-lg border text-xs font-medium cursor-pointer ${
                      formData.planCode === ''
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    Use Backend Default (plan_starter)
                  </button>

                  {plans.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No active plans were returned by the catalog endpoint.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                      {plans.map((plan) => {
                        const selected = formData.planCode === plan.id;
                        return (
                          <button
                            key={plan.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => updateField('planCode', plan.id)}
                            className={`p-4 rounded-xl border text-left space-y-1.5 transition-all cursor-pointer ${
                              selected
                                ? 'border-primary bg-primary/10 ring-1 ring-primary'
                                : 'border-border bg-background hover:bg-muted/40'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-foreground">{plan.name}</span>
                              <Badge variant={selected ? 'info' : 'neutral'} size="sm">
                                {plan.tier}
                              </Badge>
                            </div>
                            <p className="font-mono text-[11px] text-muted-foreground">{plan.id}</p>
                            <p className="text-muted-foreground">
                              {formatCurrency(plan.priceMonthly, plan.currency)}/mo •{' '}
                              {formatCurrency(plan.priceAnnual, plan.currency)}/yr
                            </p>
                            <p className="text-[11px] text-foreground/80">
                              Catalog limit: {plan.maxCampuses ?? 'Unlimited'} campus(es) •{' '}
                              {plan.maxStudents ?? 'Unlimited'} students
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <FieldError id="org-plan-code-error" message={fieldErrors.planCode} />
            </div>
          </div>
        )}

        {/* Step 6: Review & Submit */}
        {currentStep === 6 && (
          <div className="space-y-5">
            <div className="border-b border-border pb-3">
              <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                Step 6: Review &amp; Create Organization
              </h2>
              <p className="text-xs text-muted-foreground mt-1">
                Review every field before sending the live creation request to{' '}
                <code className="font-mono">POST /api/platform/v1/organizations</code>.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-xl bg-muted/30 border border-border space-y-1.5">
                <h3 className="font-bold uppercase tracking-wider text-foreground">Identity &amp; Status</h3>
                <p>
                  <span className="text-muted-foreground">Name:</span>{' '}
                  <strong>{formData.name || '—'}</strong>
                </p>
                {formData.legalName.trim() && (
                  <p>
                    <span className="text-muted-foreground">Legal Name:</span>{' '}
                    <strong>{formData.legalName}</strong>
                  </p>
                )}
                <p>
                  <span className="text-muted-foreground">Code / Slug:</span>{' '}
                  <strong className="font-mono">
                    {formData.code.toUpperCase()} / {formData.slug.toLowerCase()}
                  </strong>
                </p>
                <p>
                  <span className="text-muted-foreground">Ownership:</span>{' '}
                  {formData.ownershipType}
                </p>
                <p>
                  <span className="text-muted-foreground">Initial Status:</span>{' '}
                  <strong className="font-mono">{formData.initialLifecycleStatus}</strong>
                </p>
              </div>

              <div className="p-4 rounded-xl bg-muted/30 border border-border space-y-1.5">
                <h3 className="font-bold uppercase tracking-wider text-foreground">
                  Classification &amp; Education
                </h3>
                <p>
                  <span className="text-muted-foreground">Institution Type:</span>{' '}
                  <strong>{formData.institutionType}</strong>
                </p>
                <p>
                  <span className="text-muted-foreground">Categories:</span>{' '}
                  {formData.institutionCategories.length > 0
                    ? formData.institutionCategories.join(', ')
                    : `Default ([${formData.institutionType}])`}
                </p>
                <p>
                  <span className="text-muted-foreground">Education System:</span>{' '}
                  <span className="font-mono">
                    {formData.educationSystemCode || 'Country default'}
                  </span>
                </p>
              </div>

              <div className="p-4 rounded-xl bg-muted/30 border border-border space-y-1.5">
                <h3 className="font-bold uppercase tracking-wider text-foreground">Contact &amp; Region</h3>
                <p>
                  <span className="text-muted-foreground">Email:</span>{' '}
                  <strong className="font-mono">{formData.contactEmail}</strong>
                </p>
                {formData.contactPhone.trim() && (
                  <p>
                    <span className="text-muted-foreground">Phone:</span> {formData.contactPhone}
                  </p>
                )}
                <p>
                  <span className="text-muted-foreground">Location:</span>{' '}
                  {[formData.city, formData.stateOrProvince, formData.country.toUpperCase()]
                    .filter(Boolean)
                    .join(', ') || formData.country.toUpperCase()}
                </p>
                <p>
                  <span className="text-muted-foreground">Regional:</span>{' '}
                  <span className="font-mono">
                    {formData.currency || 'default'} • {formData.timezone || 'default'} •{' '}
                    {formData.locale || 'default'}
                  </span>
                </p>
              </div>

              <div className="p-4 rounded-xl bg-muted/30 border border-border space-y-1.5">
                <h3 className="font-bold uppercase tracking-wider text-foreground">
                  Campus, Owner &amp; Baseline Plan
                </h3>
                <p>
                  <span className="text-muted-foreground">Main Campus:</span>{' '}
                  {formData.mainCampusName || `${formData.name || 'Org'} Main Campus`} (
                  <span className="font-mono">{formData.mainCampusCode || 'MAIN'}</span>)
                </p>
                <p>
                  <span className="text-muted-foreground">Max Campuses:</span>{' '}
                  {formData.maxCampuses || 'Backend plan default'}
                </p>
                <p className="flex items-center gap-1.5 flex-wrap">
                  <Mail className="w-3.5 h-3.5 text-muted-foreground" />
                  <span className="text-muted-foreground">Initial Owner:</span>{' '}
                  {formData.includeOwner ? (
                    <span>
                      <strong>
                        {formData.ownerFirstName} {formData.ownerLastName}
                      </strong>{' '}
                      (<span className="font-mono">{formData.ownerEmail}</span>)
                    </span>
                  ) : (
                    <span>Skipped (assign later)</span>
                  )}
                </p>
                <p>
                  <span className="text-muted-foreground">Baseline Plan ID:</span>{' '}
                  <strong className="font-mono">
                    {selectedPlan ? `${selectedPlan.name} (${selectedPlan.id})` : formData.planCode || 'plan_starter (backend default)'}
                  </strong>
                </p>
              </div>
            </div>

            <AlertBanner variant="warning" title="Transactional & Idempotency Notice">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <p>
                  The backend executes organization, main campus, profile, settings, owner
                  invitation dispatch state, and RBAC provisioning atomically in a single
                  transaction with durable <code>Idempotency-Key</code> protection (retries of
                  unchanged details reuse the same protected attempt). Commercial subscription setup
                  remains a separate workflow — if the connection drops, verify in the Organizations
                  Directory before modifying details or starting a new creation attempt.
                </p>
              </div>
            </AlertBanner>
          </div>
        )}

        {/* Navigation Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-border">
          <button
            type="button"
            onClick={prevStep}
            disabled={currentStep === 1 || isSubmitting}
            className="px-4 py-2 text-xs font-semibold rounded-lg border border-border text-foreground hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Previous Step
          </button>

          <div className="flex items-center gap-2">
            {currentStep < CREATION_STEPS.length ? (
              <button
                type="button"
                onClick={nextStep}
                disabled={isSubmitting}
                className="px-5 py-2 text-xs font-semibold rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                Next Step
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleOpenConfirm}
                disabled={
                  isSubmitting ||
                  isSubmissionBlockedByUncertainty ||
                  mustVerifyOrAcknowledgeBeforeRetry
                }
                data-testid="submit-create-org-button"
                className="px-6 py-2.5 text-xs font-bold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2 shadow-xs cursor-pointer"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ShieldCheck className="w-4 h-4" />
                )}
                {isSubmitting ? 'Creating Organization...' : 'Create Organization'}
              </button>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={isConfirmOpen}
        onClose={() => setIsConfirmOpen(false)}
        onConfirm={handleConfirmSubmit}
        title="Confirm Organization Creation"
        variant="primary"
        confirmLabel="Confirm & Create"
        cancelLabel="Review Again"
        isLoading={isSubmitting}
        disclaimer="This submits a live request to POST /api/platform/v1/organizations. Commercial subscription billing and 8-stage provisioning remain separate operations."
        description={
          <div className="space-y-2 text-xs">
            <p>
              You are about to create <strong className="text-foreground">{formData.name}</strong>{' '}
              with code <strong className="font-mono text-foreground">{formData.code.toUpperCase()}</strong>{' '}
              and slug <strong className="font-mono text-foreground">{formData.slug.toLowerCase()}</strong>.
            </p>
            <p>
              Initial status:{' '}
              <strong className="font-mono text-foreground">{formData.initialLifecycleStatus}</strong>.{' '}
              {formData.includeOwner
                ? `An owner invitation record will be created for ${formData.ownerEmail}.`
                : 'No owner invitation will be created now.'}
            </p>
          </div>
        }
      />
    </div>
  );
}
