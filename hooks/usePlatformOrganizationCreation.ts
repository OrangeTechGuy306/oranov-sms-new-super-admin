'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlatformAuth } from '@/components/providers/PlatformAuthContext';
import { platformService } from '@/lib/api/platformService';
import { getPlatformDataSourceMode, PlatformApiError } from '@/lib/api/dataSource';
import {
  INITIAL_CREATION_FORM_STATE,
  defaultCategoriesForInstitutionType,
  deriveSlugFromName,
  findCountryPreset,
  getFirstStepForFieldErrors,
  mapCreatedOrganizationResult,
  mapPlanDtosToCreationOptions,
  matchCreatedOrganizationInDirectory,
  sanitizeCreationError,
  validateAllCreationSteps,
  validateCreationStep,
  type BackendInstitutionTypeValue,
  type CreatedOrganizationResultView,
  type CreationPlanOption,
  type OrganizationCreationFormState,
  type SanitizedCreationError,
} from '@/lib/organizations/organizationCreationMapper';
import { OrganizationCreationAttemptTracker } from '@/lib/organizations/organizationCreationIdempotency';

export type CreationPlansStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'forbidden'
  | 'unavailable';

export interface UncertainOutcomeState {
  attemptedSlug: string;
  attemptedCode: string;
  attemptedName: string;
  message: string;
  verificationStatus: 'idle' | 'checking' | 'found' | 'not_found' | 'failed';
  verifiedMatch: {
    id: string;
    name: string;
    code: string;
    slug: string;
    lifecycleStatus: string;
  } | null;
  verificationMessage: string | null;
  retryAcknowledged: boolean;
}

export interface UsePlatformOrganizationCreationState {
  isApiMode: boolean;
  isAuthReady: boolean;
  canCreateOrganizations: boolean;
  canReadOrganizations: boolean;
  canReadBilling: boolean;
  currentStep: number;
  formData: OrganizationCreationFormState;
  fieldErrors: Record<string, string>;
  submitError: SanitizedCreationError | null;
  isSubmitting: boolean;
  createdResult: CreatedOrganizationResultView | null;
  uncertainOutcome: UncertainOutcomeState | null;
  plansStatus: CreationPlansStatus;
  plans: CreationPlanOption[];
  isSlugAutoLinked: boolean;
  isCampusNameAutoLinked: boolean;
  updateField: <K extends keyof OrganizationCreationFormState>(
    field: K,
    value: OrganizationCreationFormState[K]
  ) => void;
  setNameWithSuggestions: (name: string) => void;
  setSlugManually: (slug: string) => void;
  setCountryWithDefaults: (countryCode: string) => void;
  setInstitutionTypeWithCategories: (type: BackendInstitutionTypeValue) => void;
  toggleCategory: (category: string) => void;
  setMainCampusNameManually: (name: string) => void;
  goToStep: (step: number) => void;
  nextStep: () => boolean;
  prevStep: () => void;
  validateBeforeConfirm: () => boolean;
  submitOrganization: () => Promise<CreatedOrganizationResultView | null>;
  verifyUncertainOutcome: () => Promise<void>;
  setUncertainRetryAcknowledged: (checked: boolean) => void;
  dismissUncertainOutcomeForRetry: () => void;
  resetForm: () => void;
  reloadPlans: () => void;
}

export function usePlatformOrganizationCreation(): UsePlatformOrganizationCreationState {
  const { authState, user, can } = usePlatformAuth();
  const isApiMode = getPlatformDataSourceMode() === 'api';
  const isAuthenticated = authState === 'AUTHENTICATED';
  const isAuthReady = isAuthenticated;

  const canCreateOrganizations = can('organizations.create');
  const canReadOrganizations = can('organizations.read');
  const canReadBilling = can('billing.subscriptions.read');

  const scopeKey =
    isApiMode && isAuthenticated
      ? `${user?.id ?? 'anon'}:${canCreateOrganizations ? 1 : 0}:${canReadBilling ? 1 : 0}`
      : 'inactive';

  const [currentStep, setCurrentStep] = useState(1);
  const [formData, setFormData] = useState<OrganizationCreationFormState>(
    INITIAL_CREATION_FORM_STATE
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<SanitizedCreationError | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createdResult, setCreatedResult] =
    useState<CreatedOrganizationResultView | null>(null);
  const [uncertainOutcome, setUncertainOutcome] =
    useState<UncertainOutcomeState | null>(null);

  const [isSlugAutoLinked, setIsSlugAutoLinked] = useState(true);
  const [isCampusNameAutoLinked, setIsCampusNameAutoLinked] = useState(true);
  const [plansReloadSeq, setPlansReloadSeq] = useState(0);

  const [plansSnapshot, setPlansSnapshot] = useState<{
    scopeKey: string;
    status: CreationPlansStatus;
    plans: CreationPlanOption[];
  }>({
    scopeKey: 'inactive',
    status: 'idle',
    plans: [],
  });

  // Synchronous mutex preventing accidental double-click POSTs before React re-renders.
  const isSubmittingRef = useRef(false);
  // In-memory idempotency attempt tracker; key is never stored in React state, browser storage, UI, or logs.
  const attemptTrackerRef = useRef(new OrganizationCreationAttemptTracker());
  const mountedRef = useRef(true);
  const scopeKeyRef = useRef(scopeKey);
  const prevScopeKeyRef = useRef(scopeKey);
  useEffect(() => {
    mountedRef.current = true;
    const tracker = attemptTrackerRef.current;
    return () => {
      mountedRef.current = false;
      tracker.clearAttempt();
    };
  }, []);
  useEffect(() => {
    if (prevScopeKeyRef.current !== scopeKey) {
      attemptTrackerRef.current.clearAttempt();
      prevScopeKeyRef.current = scopeKey;
    }
    scopeKeyRef.current = scopeKey;
  }, [scopeKey]);

  // Load canonical active plans from backend ONLY when operator has `billing.subscriptions.read`.
  useEffect(() => {
    if (!isApiMode || !isAuthenticated || !canCreateOrganizations) {
      return;
    }
    if (!canReadBilling) {
      return;
    }

    const controller = new AbortController();
    const activeScope = scopeKey;

    void (async () => {
      try {
        const response = await platformService.listPlansNormalized(undefined, {
          signal: controller.signal,
          suppressForbiddenHandler: true,
        });
        if (controller.signal.aborted || !mountedRef.current) return;
        setPlansSnapshot({
          scopeKey: activeScope,
          status: 'ready',
          plans: mapPlanDtosToCreationOptions(response.data),
        });
      } catch (err) {
        if (controller.signal.aborted || !mountedRef.current) return;
        if (err instanceof PlatformApiError && err.isCancelled()) return;
        if (err instanceof PlatformApiError && err.isAuthorizationError()) {
          setPlansSnapshot({
            scopeKey: activeScope,
            status: 'forbidden',
            plans: [],
          });
          return;
        }
        setPlansSnapshot({
          scopeKey: activeScope,
          status: 'unavailable',
          plans: [],
        });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    isApiMode,
    isAuthenticated,
    canCreateOrganizations,
    canReadBilling,
    scopeKey,
    plansReloadSeq,
  ]);

  const plansState = useMemo(() => {
    if (!isApiMode || !isAuthenticated || !canCreateOrganizations) {
      return { status: 'idle' as CreationPlansStatus, plans: [] as CreationPlanOption[] };
    }
    if (!canReadBilling) {
      return {
        status: 'forbidden' as CreationPlansStatus,
        plans: [] as CreationPlanOption[],
      };
    }
    if (plansSnapshot.scopeKey !== scopeKey) {
      return { status: 'loading' as CreationPlansStatus, plans: [] as CreationPlanOption[] };
    }
    return { status: plansSnapshot.status, plans: plansSnapshot.plans };
  }, [isApiMode, isAuthenticated, canCreateOrganizations, canReadBilling, plansSnapshot, scopeKey]);

  const clearErrors = useCallback((keys: string[]) => {
    setFieldErrors((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const k of keys) {
        if (next[k]) {
          delete next[k];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const updateField = useCallback(
    <K extends keyof OrganizationCreationFormState>(
      field: K,
      value: OrganizationCreationFormState[K]
    ) => {
      setFormData((prev) => ({ ...prev, [field]: value }));
      clearErrors([field as string]);
      setSubmitError((prev) => (prev && prev.isConflict ? null : prev));
    },
    [clearErrors]
  );

  const setNameWithSuggestions = useCallback(
    (name: string) => {
      setFormData((prev) => ({
        ...prev,
        name,
        slug: isSlugAutoLinked ? deriveSlugFromName(name) : prev.slug,
        mainCampusName: isCampusNameAutoLinked
          ? name.trim()
            ? `${name.trim()} Main Campus`
            : ''
          : prev.mainCampusName,
      }));
      clearErrors(
        [
          'name',
          ...(isSlugAutoLinked ? ['slug'] : []),
          ...(isCampusNameAutoLinked ? ['mainCampusName'] : []),
        ]
      );
    },
    [clearErrors, isCampusNameAutoLinked, isSlugAutoLinked]
  );

  const setSlugManually = useCallback(
    (slug: string) => {
      setIsSlugAutoLinked(false);
      setFormData((prev) => ({ ...prev, slug: slug.toLowerCase() }));
      clearErrors(['slug']);
    },
    [clearErrors]
  );

  const setMainCampusNameManually = useCallback(
    (name: string) => {
      setIsCampusNameAutoLinked(false);
      setFormData((prev) => ({ ...prev, mainCampusName: name }));
      clearErrors(['mainCampusName']);
    },
    [clearErrors]
  );

  const setCountryWithDefaults = useCallback(
    (countryCode: string) => {
      const upper = countryCode.toUpperCase();
      const preset = findCountryPreset(upper);
      setFormData((prev) => ({
        ...prev,
        country: upper,
        ...(preset
          ? {
              currency: preset.defaultCurrency,
              timezone: preset.defaultTimezone,
              locale: preset.defaultLocale,
              educationSystemCode: preset.defaultEducationSystem,
            }
          : {}),
      }));
      clearErrors(
        preset
          ? ['country', 'currency', 'timezone', 'locale', 'educationSystemCode']
          : ['country']
      );
    },
    [clearErrors]
  );

  const setInstitutionTypeWithCategories = useCallback(
    (type: BackendInstitutionTypeValue) => {
      setFormData((prev) => ({
        ...prev,
        institutionType: type,
        institutionCategories: defaultCategoriesForInstitutionType(type),
      }));
      clearErrors(['institutionType', 'institutionCategories']);
    },
    [clearErrors]
  );

  const toggleCategory = useCallback(
    (category: string) => {
      setFormData((prev) => {
        const exists = prev.institutionCategories.includes(category);
        const nextCategories = exists
          ? prev.institutionCategories.filter((c) => c !== category)
          : [...prev.institutionCategories, category];
        return { ...prev, institutionCategories: nextCategories };
      });
      clearErrors(['institutionCategories']);
    },
    [clearErrors]
  );

  const goToStep = useCallback((step: number) => {
    setCurrentStep(Math.min(Math.max(step, 1), 6));
  }, []);

  const nextStep = useCallback((): boolean => {
    const stepErrs = validateCreationStep(currentStep, formData);
    if (Object.keys(stepErrs).length > 0) {
      setFieldErrors((prev) => ({ ...prev, ...stepErrs }));
      return false;
    }
    setCurrentStep((prev) => Math.min(6, prev + 1));
    return true;
  }, [currentStep, formData]);

  const prevStep = useCallback(() => {
    setCurrentStep((prev) => Math.max(1, prev - 1));
  }, []);

  const validateBeforeConfirm = useCallback((): boolean => {
    const check = validateAllCreationSteps(formData);
    if (!check.isValid) {
      setFieldErrors(check.fieldErrors);
      if (check.firstErrorStep !== null) {
        setCurrentStep(check.firstErrorStep);
      }
      return false;
    }
    setFieldErrors({});
    return true;
  }, [formData]);

  const submitOrganization =
    useCallback(async (): Promise<CreatedOrganizationResultView | null> => {
      if (!isApiMode || !isAuthenticated || !canCreateOrganizations) {
        setSubmitError({
          title: 'Permission Denied',
          message:
            'Your platform account is not authorized to create organizations (requires organizations.create).',
          retryable: false,
          isForbidden: true,
          isUnauthorized: !isAuthenticated,
          isInvalidResponse: false,
          isConflict: false,
          isIdempotencyKeyConflict: false,
          isIdempotencyInProgress: false,
          isValidation: false,
          isUncertainOutcome: false,
          retrySkipped: false,
          fieldErrors: {},
        });
        return null;
      }

      if (isSubmittingRef.current || attemptTrackerRef.current.isCompleted()) {
        return null;
      }

      // Block blind resubmission while an earlier uncertain outcome has not been resolved.
      if (uncertainOutcome && !uncertainOutcome.retryAcknowledged) {
        return null;
      }

      const check = validateAllCreationSteps(formData);
      if (!check.isValid || !check.payload) {
        setFieldErrors(check.fieldErrors);
        if (check.firstErrorStep !== null) {
          setCurrentStep(check.firstErrorStep);
        }
        return null;
      }

      const attemptedSlug = check.payload.slug;
      const attemptedCode = check.payload.code;
      const attemptedName = check.payload.name;
      const submitScope = scopeKeyRef.current;
      const { idempotencyKey } = attemptTrackerRef.current.beginAttempt(check.payload);

      isSubmittingRef.current = true;
      setIsSubmitting(true);
      setSubmitError(null);
      setFieldErrors({});

      try {
        const response = await platformService.createOrganization(check.payload, {
          suppressForbiddenHandler: true,
          idempotencyKey,
        });
        if (!mountedRef.current || scopeKeyRef.current !== submitScope) {
          return null;
        }
        attemptTrackerRef.current.markCompleted();
        const mapped = mapCreatedOrganizationResult(response.data, {
          idempotencyReplayed: Boolean(response.idempotencyReplayed),
        });
        setUncertainOutcome(null);
        setCreatedResult(mapped);
        return mapped;
      } catch (err) {
        if (!mountedRef.current || scopeKeyRef.current !== submitScope) {
          return null;
        }
        const sanitized = sanitizeCreationError(err, {
          activeIdempotencyKey: idempotencyKey,
        });
        if (sanitized.isIdempotencyKeyConflict) {
          attemptTrackerRef.current.clearAttempt();
        } else if (sanitized.isUncertainOutcome) {
          attemptTrackerRef.current.markUncertain();
        } else if (sanitized.isUnauthorized) {
          attemptTrackerRef.current.markAuthPendingRetry();
        } else {
          attemptTrackerRef.current.clearAttempt();
        }
        setSubmitError(sanitized);
        if (Object.keys(sanitized.fieldErrors).length > 0) {
          setFieldErrors(sanitized.fieldErrors);
          const errorStep = getFirstStepForFieldErrors(sanitized.fieldErrors);
          if (errorStep !== null && !sanitized.isUncertainOutcome) {
            setCurrentStep(errorStep);
          }
        }
        if (sanitized.isUncertainOutcome) {
          setUncertainOutcome({
            attemptedSlug,
            attemptedCode,
            attemptedName,
            message: sanitized.message,
            verificationStatus: 'idle',
            verifiedMatch: null,
            verificationMessage: null,
            retryAcknowledged: false,
          });
        }
        return null;
      } finally {
        isSubmittingRef.current = false;
        if (mountedRef.current) {
          setIsSubmitting(false);
        }
      }
    }, [
      canCreateOrganizations,
      formData,
      isApiMode,
      isAuthenticated,
      uncertainOutcome,
    ]);

  const verifyUncertainOutcome = useCallback(async () => {
    if (!uncertainOutcome) return;
    if (!canReadOrganizations) {
      setUncertainOutcome((prev) =>
        prev
          ? {
              ...prev,
              verificationStatus: 'failed',
              verificationMessage:
                'Your account lacks organizations.read permission to automatically check the directory. Confirm with a platform administrator before retrying.',
            }
          : null
      );
      return;
    }

    const searchQuery = uncertainOutcome.attemptedSlug || uncertainOutcome.attemptedCode;
    const verifyScope = scopeKeyRef.current;

    setUncertainOutcome((prev) =>
      prev
        ? {
            ...prev,
            verificationStatus: 'checking',
            verificationMessage: null,
          }
        : null
    );

    try {
      const response = await platformService.listOrganizationsPaginated(
        {
          search: searchQuery,
          page: 1,
          limit: 25,
        },
        { suppressForbiddenHandler: true }
      );
      if (!mountedRef.current || scopeKeyRef.current !== verifyScope) return;

      const match = matchCreatedOrganizationInDirectory(
        response.data,
        uncertainOutcome.attemptedSlug,
        uncertainOutcome.attemptedCode
      );
      if (match) {
        setUncertainOutcome((prev) =>
          prev
            ? {
                ...prev,
                verificationStatus: 'found',
                verifiedMatch: {
                  id: match.id,
                  name: match.name,
                  code: match.code,
                  slug: match.slug,
                  lifecycleStatus: match.lifecycleStatus || match.status,
                },
                verificationMessage:
                  'A matching organization was found on the backend. Do not submit a duplicate.',
                retryAcknowledged: false,
              }
            : null
        );
        return;
      }

      setUncertainOutcome((prev) =>
        prev
          ? {
              ...prev,
              verificationStatus: 'not_found',
              verifiedMatch: null,
              verificationMessage:
                'No organization matching this slug or code was found right now. Acknowledge below before retrying.',
            }
          : null
      );
    } catch {
      if (!mountedRef.current || scopeKeyRef.current !== verifyScope) return;
      setUncertainOutcome((prev) =>
        prev
          ? {
              ...prev,
              verificationStatus: 'failed',
              verificationMessage:
                'Could not verify organization status right now. Check the Organizations Directory manually before retrying.',
            }
          : null
      );
    }
  }, [canReadOrganizations, uncertainOutcome]);

  const setUncertainRetryAcknowledged = useCallback((checked: boolean) => {
    setUncertainOutcome((prev) =>
      prev && prev.verificationStatus !== 'found'
        ? { ...prev, retryAcknowledged: checked }
        : prev
    );
  }, []);

  const dismissUncertainOutcomeForRetry = useCallback(() => {
    setUncertainOutcome((prev) =>
      prev && prev.retryAcknowledged && prev.verificationStatus !== 'found'
        ? null
        : prev
    );
    setSubmitError(null);
  }, []);

  const resetForm = useCallback(() => {
    attemptTrackerRef.current.clearAttempt();
    setFormData(INITIAL_CREATION_FORM_STATE);
    setFieldErrors({});
    setSubmitError(null);
    setCreatedResult(null);
    setUncertainOutcome(null);
    setCurrentStep(1);
    setIsSlugAutoLinked(true);
    setIsCampusNameAutoLinked(true);
  }, []);

  const reloadPlans = useCallback(() => {
    setPlansReloadSeq((seq) => seq + 1);
  }, []);

  return {
    isApiMode,
    isAuthReady,
    canCreateOrganizations,
    canReadOrganizations,
    canReadBilling,
    currentStep,
    formData,
    fieldErrors,
    submitError,
    isSubmitting,
    createdResult,
    uncertainOutcome,
    plansStatus: plansState.status,
    plans: plansState.plans,
    isSlugAutoLinked,
    isCampusNameAutoLinked,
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
  };
}
