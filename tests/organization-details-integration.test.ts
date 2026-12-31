import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { platformApiClient } from '@/lib/api/platformApiClient';
import {
  PlatformApiError,
  getPlatformDataSourceMode,
  withPlatformDataSourceMode,
} from '@/lib/api/dataSource';
import { platformService } from '@/lib/api/platformService';
import {
  platformOrganizationDetailSchema,
  platformPlanDtoSchema,
} from '@/lib/api/contracts';
import {
  platformQueryInvalidator,
} from '@/lib/api/queryUtils';
import {
  formatStorageBytes,
  isValidOrganizationUuid,
  mapApprovalSummaryDto,
  mapAuditActivityDto,
  mapExceptionSummaryDto,
  mapInvoiceListItemDto,
  mapLifecycleEventDto,
  mapOrganizationDetailDto,
  mapOwnerInvitationDto,
  mapProvisioningHistoryDto,
  mapRegistrationReviewDto,
  mapSubscriptionDetailDto,
  mapSupportTicketSummaryDto,
  normalizeOrganizationId,
  resolveInitialDetailTab,
  safeExternalHttpUrl,
  safeHexColor,
  sanitizeOrganizationDetailError,
} from '@/lib/organizations/organizationDetailsMapper';
import { platformQueryKeys } from '@/lib/api/queryUtils';
import { containsInternalErrorLeak } from '@/lib/overview/platformOverviewMapper';
import { evaluatePlatformRouteAccess } from '@/lib/iam/rbac';

function jsonResp(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

const ORG_ID_A = '01950000-0000-7000-8000-000000000101';
const ORG_ID_B = '01950000-0000-7000-8000-000000000202';

const SAMPLE_DETAIL_DTO = {
  org: {
    id: ORG_ID_A,
    name: 'Crestview Nursery & Primary',
    legalName: 'Crestview Educational Trust Ltd',
    slug: 'crestview-school',
    code: 'CREST',
    subdomain: 'crestview-school',
    customDomain: 'portal.crestview.edu.ng',
    institutionType: 'NURSERY_PRIMARY',
    ownershipType: 'PRIVATE',
    institutionCategories: ['nursery', 'primary'],
    lifecycleStatus: 'ACTIVE',
    lifecycleReason: 'Verified accreditation completed',
    status: 'active',
    classification: 'combined', // backend mapper collapses NURSERY_PRIMARY -> combined
    onboardingStatus: 'completed',
    planId: 'plan_standard',
    country: 'NG',
    currency: 'NGN',
    timezone: 'Africa/Lagos',
    locale: 'en-NG',
    contactEmail: 'admin@crestview.edu.ng',
    contactPhone: '+2348012345678',
    website: 'https://crestview.edu.ng',
    addressLine1: '14 Admiralty Way',
    addressLine2: 'Lekki Phase 1',
    city: 'Lagos',
    stateOrProvince: 'Lagos State',
    postalCode: '105102',
    primaryCampusId: '01950000-0000-7000-8000-000000000301',
    maxCampuses: 5,
    storageQuotaBytes: 10737418240,
    metadata: { internalSecretHint: 'must-not-surface' },
    activatedAt: '2026-11-15T10:00:00.000Z',
    suspendedAt: null,
    cancellationRequestedAt: null,
    cancellationEffectiveAt: null,
    cancelledAt: null,
    archivedAt: null,
    closedAt: null,
    createdAt: '2026-11-10T08:00:00.000Z',
    updatedAt: '2026-12-20T12:00:00.000Z',
  },
  profile: {
    id: '01950000-0000-7000-8000-000000000401',
    displayName: 'Crestview Academy',
    institutionName: 'Crestview Educational Trust Ltd',
    registrationStatus: 'REGISTERED',
    educationSystemCode: 'NG_6334',
    curriculumFramework: 'NERDC',
    primaryEmail: 'info@crestview.edu.ng',
    secondaryEmail: 'bursar@crestview.edu.ng',
    primaryTelephone: '+2348012345678',
    alternativeTelephone: null,
    officialContactPersonName: 'Dr. Ada Okafor',
    officialContactPersonTitle: 'Proprietor',
    officialContactPersonEmail: 'ada@crestview.edu.ng',
    officialContactPersonPhone: '+2348099999999',
    country: 'NG',
    stateOrProvince: 'Lagos State',
    localGovernmentOrDistrict: 'Eti-Osa',
    city: 'Lagos',
    streetAddress: '14 Admiralty Way',
    streetAddressLine2: null,
    postalCode: '105102',
    timezone: 'Africa/Lagos',
    establishedYear: 2012,
    description: 'Comprehensive nursery and primary school in Lagos.',
    accreditationBody: 'Lagos State Ministry of Education',
    accreditationNumber: 'LSME-9921',
    registrationNumber: 'RC-441200',
    taxIdentificationNumber: 'TIN-SENSITIVE-99999',
    accreditationValidUntil: '2028-12-31',
    officialLanguage: 'en',
    additionalLanguages: ['fr', 'yo'],
    logoFileId: '01950000-0000-7000-8000-000000000999',
    officialMotto: 'Excellence in Character',
    publicTagline: 'Inspiring young learners',
    publicWebsiteUrl: 'https://crestview.edu.ng',
    publicSupportEmail: 'help@crestview.edu.ng',
    publicSupportPhone: '+2348011112222',
    isPublicProfileEnabled: true,
    profileCompletedAt: '2026-11-12T10:00:00.000Z',
    updatedAt: '2026-12-19T08:00:00.000Z',
  },
  campuses: [
    {
      id: '01950000-0000-7000-8000-000000000301',
      name: 'Lekki Main Campus',
      code: 'MAIN',
      type: 'MAIN',
      status: 'ACTIVE',
      description: 'Primary campus site',
      isMainCampus: true,
      isSatellite: false,
      addressLine1: '14 Admiralty Way',
      city: 'Lagos',
      stateOrProvince: 'Lagos State',
      country: 'NG',
      contactEmail: 'main@crestview.edu.ng',
      contactPhone: '+2348012345678',
      timezone: 'Africa/Lagos',
      currencyCode: 'NGN',
      capacity: 600,
      openingDate: '2012-09-03',
      educationalLevels: ['NURSERY', 'PRIMARY'],
      metadata: { internalKey: 'secret-campus-meta' },
      createdAt: '2026-11-10T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    },
  ],
  admins: [
    {
      id: '01950000-0000-7000-8000-000000000501',
      roleType: 'OWNER',
      status: 'ACTIVE',
      isPrimary: true,
      title: 'Organization Owner',
      userDisplayName: 'Dr. Ada Okafor',
      userEmail: 'ada@crestview.edu.ng',
      campusName: 'Lekki Main Campus',
      unitName: null,
      assignedAt: '2026-11-10T09:00:00.000Z',
    },
  ],
  onboarding: {
    id: '01950000-0000-7000-8000-000000000601',
    currentStepKey: 'review_readiness',
    completedSteps: ['welcome', 'identity', 'contact_address', 'main_campus'],
    skippedSteps: ['branding'],
    completionPercent: 100,
    isReadyForActivation: true,
    submittedForActivationAt: '2026-11-14T10:00:00.000Z',
    submissionNotes: 'Ready for review',
    lastReviewedAt: '2026-11-15T09:00:00.000Z',
    updatedAt: '2026-11-15T09:00:00.000Z',
  },
  educationalLevelCount: 2,
  planId: 'plan_standard',
  readiness: {
    completionPercent: 100,
    isReadyForActivation: true,
    missingRequiredItems: [],
  },
};

describe('Phase 87D — Super Admin Organization Details Read-Only Integration', () => {
  const originalFetch = globalThis.fetch;
  const originalNodeEnv = process.env.NODE_ENV;
  let fetchCalls: Array<{ url: string; init?: RequestInit }> = [];

  beforeEach(() => {
    fetchCalls = [];
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
    platformQueryInvalidator.reset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
    platformApiClient.resetAuthState();
    platformApiClient.configureAuthHandlers({});
    platformApiClient.setAccessToken(null);
    platformQueryInvalidator.reset();
  });

  test('1. Successful organization details retrieval uses HttpOnly cookies and sends zero tenant headers', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        fetchCalls.push({ url, init });
        return jsonResp({
          success: true,
          data: SAMPLE_DETAIL_DTO,
          timestamp: '2026-12-26T10:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformService.getOrganizationDetail(ORG_ID_A);
      assert.equal(res.success, true);
      assert.equal(res.data.org.id, ORG_ID_A);
      assert.equal(fetchCalls.length, 1);
      assert.ok(fetchCalls[0].url.endsWith(`/organizations/${ORG_ID_A}`));
      assert.equal(fetchCalls[0].init?.credentials, 'include');

      const headers = new Headers(fetchCalls[0].init?.headers);
      assert.equal(headers.get('x-tenant-id'), null);
      assert.equal(headers.get('x-organization-id'), null);
    });
  });

  test('2. Route parameter validation accepts valid UUIDs and rejects malformed or unsafe identifiers', () => {
    assert.equal(isValidOrganizationUuid(ORG_ID_A), true);
    assert.equal(isValidOrganizationUuid(`  ${ORG_ID_A.toUpperCase()}  `), true);
    assert.equal(normalizeOrganizationId(`  ${ORG_ID_A}  `), ORG_ID_A);

    assert.equal(isValidOrganizationUuid(''), false);
    assert.equal(isValidOrganizationUuid('org_001'), false);
    assert.equal(isValidOrganizationUuid('../users'), false);
    assert.equal(isValidOrganizationUuid("' OR 1=1 --"), false);
    assert.equal(isValidOrganizationUuid('01950000-0000-7000-8000-00000000010'), false);

    assert.equal(resolveInitialDetailTab('readiness'), 'readiness');
    assert.equal(resolveInitialDetailTab('ONBOARDING'), 'onboarding');
    assert.equal(resolveInitialDetailTab('invalid<script>'), 'overview');
    assert.equal(resolveInitialDetailTab(null), 'overview');
  });

  test('3. Organization DTO mapping preserves canonical institutionType and omits sensitive internals', () => {
    const parsed = platformOrganizationDetailSchema.parse(SAMPLE_DETAIL_DTO);
    const vm = mapOrganizationDetailDto(parsed);

    assert.equal(vm.institutionTypeRaw, 'NURSERY_PRIMARY');
    assert.equal(vm.institutionTypeLabel, 'Nursery / Primary');
    assert.equal(vm.legalName, 'Crestview Educational Trust Ltd');
    assert.equal(vm.ownershipTypeLabel, 'Private');
    assert.equal(vm.customDomain, 'portal.crestview.edu.ng');
    assert.equal(vm.subdomain, 'crestview-school');
    assert.equal(vm.contact.websiteUrl, 'https://crestview.edu.ng/');
    assert.equal(vm.technical.storageQuotaLabel, '10 GB');
    assert.equal(vm.campuses.length, 1);
    assert.equal(vm.mainCampus?.code, 'MAIN');
    assert.equal(vm.primaryAdmin?.displayName, 'Dr. Ada Okafor');
    assert.equal(vm.readiness.completionPercent, 100);
    assert.equal(vm.timestamps.activatedAt, '2026-11-15T10:00:00.000Z');

    // Sensitive fields must NEVER leak into the mapped view model
    const serialized = JSON.stringify(vm);
    assert.equal(serialized.includes('TIN-SENSITIVE-99999'), false);
    assert.equal(serialized.includes('must-not-surface'), false);
    assert.equal(serialized.includes('secret-campus-meta'), false);
    assert.equal(serialized.includes('01950000-0000-7000-8000-000000000999'), false);

    // Unsafe URL schemes must be rejected
    assert.equal(safeExternalHttpUrl('javascript:alert(1)'), null);
    assert.equal(safeExternalHttpUrl('data:text/html,<script>'), null);
    assert.equal(safeExternalHttpUrl('https://school.edu'), 'https://school.edu/');
    assert.equal(formatStorageBytes(1572864), '1.5 MB');
  });

  test('4. Optional and nullable fields map honestly without fabrication', () => {
    const minimalDto = platformOrganizationDetailSchema.parse({
      org: {
        id: ORG_ID_B,
        name: 'Minimal School',
        legalName: 'Minimal School', // identical to name -> suppressed
        slug: 'minimal-school',
        code: 'MIN1',
        subdomain: 'minimal-school',
        customDomain: null,
        institutionType: 'PRIMARY',
        lifecycleStatus: 'DRAFT',
        status: 'draft',
        classification: 'primary',
        planId: null,
        country: null,
        currency: null,
        timezone: null,
      },
      profile: null,
      campuses: [],
      admins: [],
      onboarding: null,
      planId: null,
    });

    const vm = mapOrganizationDetailDto(minimalDto);
    assert.equal(vm.legalName, null);
    assert.equal(vm.customDomain, null);
    assert.equal(vm.planId, null);
    assert.equal(vm.profile.hasExtendedProfile, false);
    assert.equal(vm.campuses.length, 0);
    assert.equal(vm.mainCampus, null);
    assert.equal(vm.primaryAdmin, null);
    assert.equal(vm.onboarding.hasRecord, false);
    assert.equal(vm.readiness.available, false);
    assert.equal(vm.readiness.completionPercent, null);
    assert.equal(vm.technical.storageQuotaLabel, null);
  });

  test('5. Related-resource endpoints fetch cleanly and scrub sensitive or internal payloads', async () => {
    await withPlatformDataSourceMode('api', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        fetchCalls.push({ url });

        if (url.includes('/owner-invitations')) {
          return jsonResp({
            success: true,
            data: {
              items: [
                {
                  id: '01950000-0000-7000-8000-000000000701',
                  tenantId: ORG_ID_A,
                  invitedEmail: 'owner@crestview.edu.ng',
                  status: 'PENDING',
                  expiresAt: '2026-12-29T00:00:00.000Z',
                  lastSentAt: '2026-12-26T00:00:00.000Z',
                  resendCount: 1,
                  createdAt: '2026-12-25T00:00:00.000Z',
                  tokenHash: 'sha256-never-display',
                },
              ],
            },
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        if (url.includes('/subscriptions/')) {
          return jsonResp({
            success: true,
            data: {
              tenantId: ORG_ID_A,
              organization: {
                id: ORG_ID_A,
                name: 'Crestview Nursery & Primary',
                slug: 'crestview-school',
                lifecycleStatus: 'ACTIVE',
              },
              subscriptionState: {
                planId: 'plan_standard',
                status: 'ACTIVE',
                currentPeriodEnd: '2027-01-26T00:00:00.000Z',
              },
              commercialProfile: {
                planId: 'plan_standard',
                planVersion: 2,
                billingCycle: 'ANNUAL',
                currency: 'NGN',
                unitPriceMinor: 12000000,
                billingEmail: 'billing@crestview.edu.ng',
                taxExempt: false,
                autoRenew: true,
                paymentFailureCount: 0,
              },
              addons: [],
              recentHistory: [],
            },
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        if (url.includes('/billing/invoices')) {
          return jsonResp({
            success: true,
            data: {
              items: [
                {
                  invoice: {
                    id: '01950000-0000-7000-8000-000000000702',
                    tenantId: ORG_ID_A,
                    invoiceNumber: 'INV-2026-0001',
                    billingCycle: 'ANNUAL',
                    periodStart: '2026-01-01T00:00:00.000Z',
                    periodEnd: '2026-12-31T00:00:00.000Z',
                    dueAt: '2026-01-15T00:00:00.000Z',
                    currency: 'NGN',
                    subtotalMinor: 12000000,
                    totalMinor: 12000000,
                    amountPaidMinor: 12000000,
                    balanceDueMinor: 0,
                    status: 'PAID',
                    createdAt: '2026-01-01T00:00:00.000Z',
                  },
                  organizationName: 'Crestview Nursery & Primary',
                },
              ],
            },
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        if (url.includes('/provisioning')) {
          return jsonResp({
            success: true,
            data: {
              jobs: [
                {
                  id: '01950000-0000-7000-8000-000000000703',
                  tenantId: ORG_ID_A,
                  status: 'FAILED',
                  currentStage: 4,
                  totalStages: 8,
                  attemptCount: 1,
                  requestedPlanId: 'plan_standard',
                  lastErrorCode: 'PROVISIONING_STAGE_FAILED',
                  lastErrorMessage:
                    'SELECT * FROM secrets WHERE key = jwt_secret at /app/src/job.ts:42:1',
                  createdAt: '2026-12-20T00:00:00.000Z',
                },
              ],
              stageLogs: [],
            },
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        if (url.includes('/lifecycle-events')) {
          return jsonResp({
            success: true,
            data: {
              items: [
                {
                  id: '01950000-0000-7000-8000-000000000704',
                  tenantId: ORG_ID_A,
                  fromStatus: 'AWAITING_ACTIVATION',
                  toStatus: 'ACTIVE',
                  reason: 'Approved by operations lead',
                  approvalId: '01950000-0000-7000-8000-000000000705',
                  actorId: '01950000-0000-7000-8000-000000000706',
                  createdAt: '2026-11-15T10:00:00.000Z',
                },
              ],
            },
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        if (url.includes('/registrations')) {
          return jsonResp({
            success: true,
            data: {
              items: [
                {
                  review: {
                    id: '01950000-0000-7000-8000-000000000707',
                    tenantId: ORG_ID_A,
                    status: 'APPROVED',
                    checklist: { identity_verified: true, docs_signed: true },
                    reviewNotes: 'All good',
                    createdAt: '2026-11-11T00:00:00.000Z',
                    updatedAt: '2026-11-14T00:00:00.000Z',
                  },
                  organizationName: 'Crestview Nursery & Primary',
                  organizationSlug: 'crestview-school',
                  lifecycleStatus: 'ACTIVE',
                },
              ],
            },
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        return jsonResp({ success: false, message: 'unexpected' }, 404);
      }) as typeof fetch;

      const [invRes, subRes, billRes, provRes, lcRes, regRes] =
        await Promise.all([
          platformService.listOrganizationOwnerInvitations(ORG_ID_A),
          platformService.getTenantSubscriptionDetail(ORG_ID_A),
          platformService.listBillingInvoices({ tenantId: ORG_ID_A, page: 1, limit: 25 }),
          platformService.getTenantProvisioningHistory(ORG_ID_A),
          platformService.listTenantLifecycleEvents(ORG_ID_A),
          platformService.listRegistrationReviews({ tenantId: ORG_ID_A }),
        ]);

      // Owner invitation strips tokenHash
      const mappedInv = mapOwnerInvitationDto(invRes.data.items[0]);
      assert.equal(JSON.stringify(mappedInv).includes('sha256-never-display'), false);

      // Subscription resolves plan name cleanly from catalog
      const planMap = new Map([
        [
          'plan_standard',
          platformPlanDtoSchema.parse({
            id: 'plan_standard',
            name: 'Standard Plan',
            tier: 'standard',
            status: 'published',
            priceMonthly: 10000,
            priceAnnual: 120000,
            currency: 'NGN',
            maxStudents: 1000,
            maxStaff: 100,
            maxCampuses: 5,
            includedModuleIds: ['mod_academics'],
            isActive: true,
          }),
        ],
      ]);
      const mappedSub = mapSubscriptionDetailDto(subRes.data, planMap);
      assert.equal(mappedSub.planName, 'Standard Plan');
      assert.equal(mappedSub.isPlanNameResolved, true);
      assert.match(mappedSub.unitPriceFormatted ?? '', /120,000/);
      assert.match(mappedSub.unitPriceFormatted ?? '', /NGN|₦/);

      const mappedInvoice = mapInvoiceListItemDto(billRes.data.items[0]);
      assert.equal(mappedInvoice.invoiceNumber, 'INV-2026-0001');
      assert.equal(mappedInvoice.status, 'paid');

      // Provisioning error message scrubs SQL / stack traces
      const mappedProv = mapProvisioningHistoryDto(provRes.data);
      assert.equal(
        containsInternalErrorLeak(mappedProv.latestJob?.lastErrorMessage || ''),
        false
      );
      assert.match(mappedProv.latestJob?.lastErrorMessage || '', /redacted/i);

      const mappedLc = mapLifecycleEventDto(lcRes.data.items[0]);
      assert.equal(mappedLc.fromStatus, 'awaiting_activation');
      assert.equal(mappedLc.toStatus, 'active');
      assert.equal(mappedLc.hasApprovalReference, true);

      const mappedReg = mapRegistrationReviewDto(regRes.data.items[0]);
      assert.equal(mappedReg.status, 'approved');
      assert.equal(mappedReg.checklistEntries.length, 2);

      // Support ticket, exception, approval, and audit mappers omit private fields
      const mappedTicket = mapSupportTicketSummaryDto({
        ticket: {
          id: 'tck_1',
          ticketNumber: 'SUP-101',
          tenantId: ORG_ID_A,
          category: 'BILLING',
          subject: 'Invoice clarification',
          description: 'PRIVATE-BODY-TEXT',
          requesterEmail: 'private@person.edu',
          priority: 'HIGH',
          severity: 'MEDIUM',
          status: 'OPEN',
          assignedTo: '01950000-0000-7000-8000-000000000801',
          createdAt: '2026-12-20T00:00:00.000Z',
          updatedAt: '2026-12-21T00:00:00.000Z',
        },
        organizationName: 'Crestview',
      });
      assert.equal(JSON.stringify(mappedTicket).includes('PRIVATE-BODY-TEXT'), false);
      assert.equal(JSON.stringify(mappedTicket).includes('private@person.edu'), false);

      const mappedExc = mapExceptionSummaryDto({
        id: 'exc_1',
        exceptionCode: 'PROV_FAIL',
        category: 'PROVISIONING_FAILURE',
        severity: 'HIGH',
        status: 'OPEN',
        tenantId: ORG_ID_A,
        title: 'Stage failed',
        description: 'postgresql://user:pass@db/sms',
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      });
      assert.equal(containsInternalErrorLeak(mappedExc.description), false);

      const mappedApr = mapApprovalSummaryDto({
        id: 'apr_1',
        category: 'FEATURE_OVERRIDE',
        status: 'IN_REVIEW',
        priority: 'HIGH',
        tenantId: ORG_ID_A,
        resourceType: 'override',
        resourceId: 'ovr_1',
        title: 'Enable CBT',
        summary: 'Approval pending second review',
        requiresDualApproval: true,
        requiredApprovalsCount: 2,
        approvalsCount: 1,
        requestedBy: '01950000-0000-7000-8000-000000000802',
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      });
      assert.equal(mappedApr.approvalsCount, 1);
      assert.equal(mappedApr.requiredApprovalsCount, 2);

      const mappedAudit = mapAuditActivityDto({
        id: 'aud_1',
        occurredAt: '2026-12-20T00:00:00.000Z',
        scope: 'PLATFORM',
        visibility: 'PLATFORM',
        actorType: 'PLATFORM_USER',
        actorId: '01950000-0000-7000-8000-000000000803',
        action: 'platform.organization.viewed',
        outcome: 'SUCCESS',
        resourceType: 'organization',
        resourceId: ORG_ID_A,
        requestId: 'req-leak-123',
        correlationId: 'corr-leak-456',
        metadata: { ipAddress: '10.0.0.1' },
      });
      const audJson = JSON.stringify(mappedAudit);
      assert.equal(audJson.includes('req-leak-123'), false);
      assert.equal(audJson.includes('corr-leak-456'), false);
      assert.equal(audJson.includes('10.0.0.1'), false);
    });
  });

  test('6. Permission-gated route policy enforces organizations.read and isolates suspended actors', () => {
    const allowed = evaluatePlatformRouteAccess(
      {
        user: { id: 'u1', role: 'readonly_auditor', status: 'ACTIVE' },
        permissions: ['organizations.read'],
      },
      `/organizations/${ORG_ID_A}`
    );
    assert.equal(allowed.allowed, true);

    const denied = evaluatePlatformRouteAccess(
      {
        user: { id: 'u2', role: 'billing_admin', status: 'ACTIVE' },
        permissions: ['billing.subscriptions.read'],
      },
      `/organizations/${ORG_ID_A}`
    );
    assert.equal(denied.allowed, false);
    assert.equal(denied.reason, 'INSUFFICIENT_PERMISSION');

    const suspended = evaluatePlatformRouteAccess(
      {
        user: { id: 'u3', role: 'super_admin', status: 'SUSPENDED' },
        permissions: ['organizations.read'],
      },
      `/organizations/${ORG_ID_A}`
    );
    assert.equal(suspended.allowed, false);
  });

  test('7 & 8. 404 Not Found and 403 Forbidden classify cleanly without refresh loops', async () => {
    await withPlatformDataSourceMode('api', async () => {
      let refreshCount = 0;
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          return true;
        },
      });

      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: false,
            statusCode: 404,
            error: 'Not Found',
            code: 'TENANT_NOT_FOUND',
            message: 'Organization was not found',
            timestamp: '2026-12-26T10:00:00.000Z',
          },
          404
        )) as typeof fetch;

      await assert.rejects(
        () => platformService.getOrganizationDetail(ORG_ID_B),
        (err: unknown) => {
          const sanitized = sanitizeOrganizationDetailError(err);
          assert.equal(sanitized.isNotFound, true);
          assert.equal(sanitized.retryable, false);
          assert.equal(sanitized.title, 'Organization Not Found');
          return true;
        }
      );

      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: false,
            statusCode: 403,
            error: 'Forbidden',
            code: 'INSUFFICIENT_PERMISSION',
            message: 'Missing organizations.read',
            timestamp: '2026-12-26T10:00:00.000Z',
          },
          403
        )) as typeof fetch;

      await assert.rejects(
        () =>
          platformService.getOrganizationDetail(ORG_ID_A, {
            suppressForbiddenHandler: true,
          }),
        (err: unknown) => {
          const sanitized = sanitizeOrganizationDetailError(err);
          assert.equal(sanitized.isForbidden, true);
          assert.equal(sanitized.retryable, false);
          return true;
        }
      );

      assert.equal(refreshCount, 0);
    });
  });

  test('9. Expired session triggers single-flight refresh and invokes onUnauthorized when refresh fails', async () => {
    await withPlatformDataSourceMode('api', async () => {
      let refreshCount = 0;
      let unauthorizedCount = 0;
      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCount += 1;
          return { ok: false, errorCode: 'SESSION_EXPIRED' };
        },
        onUnauthorized: () => {
          unauthorizedCount += 1;
        },
      });

      globalThis.fetch = (async () =>
        jsonResp(
          {
            success: false,
            statusCode: 401,
            error: 'Unauthorized',
            code: 'SESSION_EXPIRED',
            message: 'Session expired',
            timestamp: '2026-12-26T10:00:00.000Z',
          },
          401
        )) as typeof fetch;

      await assert.rejects(
        () => platformService.getOrganizationDetail(ORG_ID_A),
        (err: unknown) => {
          const sanitized = sanitizeOrganizationDetailError(err);
          assert.equal(sanitized.isUnauthorized, true);
          assert.equal(sanitized.retryable, false);
          return true;
        }
      );
      assert.equal(refreshCount, 1);
      assert.equal(unauthorizedCount, 1);
    });
  });

  test('10. Malformed API responses fail closed with 502 INVALID_RESPONSE', async () => {
    await withPlatformDataSourceMode('api', async () => {
      const invalidPayloads = [
        { notOrg: true },
        { org: { id: ORG_ID_A } },
        {
          ...SAMPLE_DETAIL_DTO,
          readiness: {
            completionPercent: 150,
            isReadyForActivation: true,
            missingRequiredItems: [],
          },
        },
      ];

      for (const bad of invalidPayloads) {
        globalThis.fetch = (async () =>
          jsonResp({
            success: true,
            data: bad,
            timestamp: '2026-12-26T10:00:00.000Z',
          })) as typeof fetch;

        await assert.rejects(
          () => platformService.getOrganizationDetail(ORG_ID_A),
          (err: unknown) => {
            assert.ok(err instanceof PlatformApiError);
            assert.equal(err.statusCode, 502);
            assert.equal(err.code, 'INVALID_RESPONSE');
            return true;
          }
        );
      }
    });
  });

  test('11 & 12. Transient 503 retries cleanly and SQL/stack errors are scrubbed', async () => {
    await withPlatformDataSourceMode('api', async () => {
      let attempt = 0;
      globalThis.fetch = (async () => {
        attempt += 1;
        if (attempt === 1) {
          return jsonResp(
            {
              success: false,
              statusCode: 503,
              error: 'Service Unavailable',
              code: 'SERVICE_UNAVAILABLE',
              message: 'ECONNREFUSED postgresql://sms:secret@localhost:5432/sms',
              timestamp: '2026-12-26T10:00:00.000Z',
            },
            503
          );
        }
        return jsonResp({
          success: true,
          data: SAMPLE_DETAIL_DTO,
          timestamp: '2026-12-26T10:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformService.getOrganizationDetail(ORG_ID_A, {
        retries: 1,
        retryDelayMs: 1,
      });
      assert.equal(attempt, 2);
      assert.equal(res.data.org.code, 'CREST');

      const scrubbed = sanitizeOrganizationDetailError(
        new PlatformApiError(
          'SELECT * FROM organizations WHERE id = $1 at repo.ts:12:4',
          500,
          'INTERNAL_SERVER_ERROR'
        )
      );
      assert.equal(containsInternalErrorLeak(scrubbed.message), false);
      assert.equal(scrubbed.retryable, true);
    });
  });

  test('13. Switching organization IDs clears stale data via scopeKey, AbortController, and React key', () => {
    const hookSrc = fs.readFileSync(
      path.join(process.cwd(), 'hooks/usePlatformOrganizationDetails.ts'),
      'utf8'
    );
    const clientSrc = fs.readFileSync(
      path.join(
        process.cwd(),
        'app/organizations/[organizationId]/OrganizationDetailsClient.tsx'
      ),
      'utf8'
    );

    assert.ok(hookSrc.includes('new AbortController()'));
    assert.ok(hookSrc.includes('abortRef.current?.abort()'));
    assert.ok(hookSrc.includes('coreEpochRef.current'));
    assert.ok(hookSrc.includes('slice.scopeKey !== scopeKey'));
    assert.ok(hookSrc.includes('${canonicalId}:${permSignature}'));
    assert.ok(clientSrc.includes('key={organizationId}'));
  });

  test('14 & 15. Production mode enforces API-only read-only live view with dynamic URL navigation and zero mock dependencies', () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    assert.equal(getPlatformDataSourceMode(), 'api');

    const liveViewSrc = fs.readFileSync(
      path.join(
        process.cwd(),
        'components/organizations/OrganizationDetailsLiveView.tsx'
      ),
      'utf8'
    );
    const pageSrc = fs.readFileSync(
      path.join(process.cwd(), 'app/organizations/[organizationId]/page.tsx'),
      'utf8'
    );
    const hookSrc = fs.readFileSync(
      path.join(process.cwd(), 'hooks/usePlatformOrganizationDetails.ts'),
      'utf8'
    );

    // Zero mock stores, mock panels, mutation controls, or fabricated hosts in live view
    for (const forbidden of [
      'usePlatformStore',
      'CampusManagementPanel',
      'ReadinessAndProvisioningPanel',
      'OrganizationEntitlementsPanel',
      'ConfirmDialog',
      'setOrganizationStatus',
      'updateOrganization',
      'recordPayment',
      '.schoolsaas.internal',
      'Local Development Mock',
      'Record Payment',
      'Save Changes',
      'Manage Subscription',
    ]) {
      assert.equal(
        liveViewSrc.includes(forbidden),
        false,
        `Live view must not reference "${forbidden}"`
      );
    }

    // Bypass defective standalone /tenants/:tenantId/readiness endpoint
    assert.equal(hookSrc.includes('/readiness'), false);

    // Dynamic navigation, permission-gated SA-03 mutations, and honest unavailable states present
    assert.ok(liveViewSrc.includes('backUrl="/organizations"'));
    assert.ok(liveViewSrc.includes('TenantEntitlementsLivePanel'));
    assert.ok(liveViewSrc.includes('Tasks Unavailable'));
    assert.ok(liveViewSrc.includes('academicYearStartMonth'));
    assert.ok(liveViewSrc.includes('permissions.canManageLifecycle'));
    assert.ok(liveViewSrc.includes('permissions.canManageCampuses'));
    assert.ok(liveViewSrc.includes('permissions.canUpdateOrganizations'));
    assert.ok(liveViewSrc.includes('permissions.canCreateOrganizations'));
    assert.ok(pageSrc.includes('OrganizationDetailsClient'));
    assert.equal(pageSrc.includes('dynamicParams = false'), false);
    assert.equal(pageSrc.includes('generateStaticParams'), false);
  });

  test('16. All 8 canonical institution types, 7 ownership types, and 12 lifecycle statuses map accurately', () => {
    const typeCases: Array<[string, string]> = [
      ['NURSERY', 'Nursery'],
      ['PRIMARY', 'Primary'],
      ['NURSERY_PRIMARY', 'Nursery / Primary'],
      ['SECONDARY', 'Secondary'],
      ['COMBINED', 'Combined'],
      ['COLLEGE', 'College'],
      ['VOCATIONAL', 'Vocational'],
      ['INTERNATIONAL', 'International'],
    ];

    for (const [rawType, expectedLabel] of typeCases) {
      const parsed = platformOrganizationDetailSchema.parse({
        ...SAMPLE_DETAIL_DTO,
        org: { ...SAMPLE_DETAIL_DTO.org, institutionType: rawType },
      });
      const vm = mapOrganizationDetailDto(parsed);
      assert.equal(vm.institutionTypeRaw, rawType);
      assert.equal(vm.institutionTypeLabel, expectedLabel);
    }

    const ownershipCases: Array<[string, string]> = [
      ['PRIVATE', 'Private'],
      ['PUBLIC', 'Public'],
      ['FAITH_BASED', 'Faith Based'],
      ['NON_PROFIT', 'Non Profit'],
      ['CORPORATE', 'Corporate'],
      ['NETWORK', 'Network'],
      ['GOVERNMENT', 'Government'],
    ];

    for (const [rawOwnership, expectedLabel] of ownershipCases) {
      const parsed = platformOrganizationDetailSchema.parse({
        ...SAMPLE_DETAIL_DTO,
        org: { ...SAMPLE_DETAIL_DTO.org, ownershipType: rawOwnership },
      });
      const vm = mapOrganizationDetailDto(parsed);
      assert.equal(vm.ownershipTypeLabel, expectedLabel);
    }

    const lifecycleStatuses = [
      'DRAFT',
      'REGISTRATION_PENDING',
      'ONBOARDING_IN_PROGRESS',
      'AWAITING_CONFIGURATION',
      'AWAITING_ACTIVATION',
      'TRIAL',
      'ACTIVE',
      'SUSPENDED',
      'CANCELLATION_PENDING',
      'CANCELLED',
      'ARCHIVED',
      'CLOSED',
    ];

    for (const status of lifecycleStatuses) {
      const parsed = platformOrganizationDetailSchema.parse({
        ...SAMPLE_DETAIL_DTO,
        org: {
          ...SAMPLE_DETAIL_DTO.org,
          lifecycleStatus: status,
          status: status.toLowerCase(),
        },
      });
      const vm = mapOrganizationDetailDto(parsed);
      assert.equal(vm.lifecycleStatus, status.toLowerCase());
    }

    // Safe hex color sanitizer blocks CSS injection
    assert.equal(safeHexColor('#0f4c81'), '#0F4C81');
    assert.equal(safeHexColor('red; background:url(javascript:1)'), null);
    assert.equal(safeHexColor('#fff'), null);
    assert.equal(safeHexColor(null), null);
  });

  test('17. Subscription missing/null, unresolved plan catalog, and optional resource failures remain isolated', async () => {
    await withPlatformDataSourceMode('api', async () => {
      // Null subscription + commercial profile maps honestly without fake plan or active status
      const emptySub = mapSubscriptionDetailDto({
        tenantId: ORG_ID_B,
        organization: {
          id: ORG_ID_B,
          name: 'Minimal School',
          slug: 'minimal-school',
          lifecycleStatus: 'DRAFT',
        },
        subscriptionState: null,
        commercialProfile: null,
        addons: [],
        recentHistory: [],
      });
      assert.equal(emptySub.hasSubscriptionRecord, false);
      assert.equal(emptySub.hasCommercialProfile, false);
      assert.equal(emptySub.effectiveStatus, null);
      assert.equal(emptySub.planId, null);
      assert.equal(emptySub.planName, null);
      assert.equal(emptySub.planLimits, null);
      assert.equal(emptySub.unitPriceFormatted, null);

      // Unresolved plan ID stays honest when GET /plans fails or misses the plan
      const unresolvedSub = mapSubscriptionDetailDto(
        {
          tenantId: ORG_ID_A,
          organization: {
            id: ORG_ID_A,
            name: 'Crestview',
            slug: 'crestview-school',
            lifecycleStatus: 'ACTIVE',
          },
          subscriptionState: { planId: 'plan_custom_x', status: 'ACTIVE' },
          commercialProfile: {
            planId: 'plan_custom_x',
            billingCycle: 'ANNUAL',
            currency: 'NGN',
            unitPriceMinor: 5000000,
          },
          addons: [],
          recentHistory: [],
        },
        new Map()
      );
      assert.equal(unresolvedSub.planId, 'plan_custom_x');
      assert.equal(unresolvedSub.planName, null);
      assert.equal(unresolvedSub.isPlanNameResolved, false);
      assert.equal(unresolvedSub.planLimits, null);

      // Optional endpoint failures (500/403) do NOT break core org details
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith(`/organizations/${ORG_ID_A}`)) {
          return jsonResp({
            success: true,
            data: SAMPLE_DETAIL_DTO,
            timestamp: '2026-12-26T10:00:00.000Z',
          });
        }
        if (url.includes('/subscriptions/')) {
          return jsonResp(
            {
              success: false,
              statusCode: 500,
              error: 'Internal Error',
              code: 'INTERNAL_SERVER_ERROR',
              message: 'Temporary billing database timeout',
              timestamp: '2026-12-26T10:00:00.000Z',
            },
            500
          );
        }
        if (url.includes('/audit/logs')) {
          return jsonResp(
            {
              success: false,
              statusCode: 403,
              error: 'Forbidden',
              code: 'INSUFFICIENT_PERMISSION',
              message: 'Missing audit.logs.read',
              timestamp: '2026-12-26T10:00:00.000Z',
            },
            403
          );
        }
        return jsonResp({
          success: true,
          data: { items: [] },
          timestamp: '2026-12-26T10:00:00.000Z',
        });
      }) as typeof fetch;

      const [coreRes, subRes, auditRes, invRes] = await Promise.allSettled([
        platformService.getOrganizationDetail(ORG_ID_A),
        platformService.getTenantSubscriptionDetail(ORG_ID_A, {
          suppressForbiddenHandler: true,
        }),
        platformService.listAuditLogs(
          { tenantId: ORG_ID_A },
          { suppressForbiddenHandler: true }
        ),
        platformService.listOrganizationOwnerInvitations(ORG_ID_A),
      ]);

      assert.equal(coreRes.status, 'fulfilled');
      assert.equal(subRes.status, 'rejected');
      assert.equal(auditRes.status, 'rejected');
      assert.equal(invRes.status, 'fulfilled');
      if (invRes.status === 'fulfilled') {
        assert.deepEqual(invRes.value.data.items, []);
      }
    });
  });

  test('18. HTTP 401 refreshes once and replays GET cleanly when refresh succeeds', async () => {
    await withPlatformDataSourceMode('api', async () => {
      let attempt = 0;
      let refreshCalls = 0;
      let unauthorizedCalls = 0;

      platformApiClient.configureAuthHandlers({
        refreshSession: async () => {
          refreshCalls += 1;
          return { ok: true };
        },
        onUnauthorized: () => {
          unauthorizedCalls += 1;
        },
      });

      globalThis.fetch = (async () => {
        attempt += 1;
        if (attempt === 1) {
          return jsonResp(
            {
              success: false,
              statusCode: 401,
              error: 'Unauthorized',
              code: 'ACCESS_TOKEN_EXPIRED',
              message: 'Access token expired',
              timestamp: '2026-12-26T10:00:00.000Z',
            },
            401
          );
        }
        return jsonResp({
          success: true,
          data: SAMPLE_DETAIL_DTO,
          timestamp: '2026-12-26T10:00:00.000Z',
        });
      }) as typeof fetch;

      const res = await platformService.getOrganizationDetail(ORG_ID_A);
      assert.equal(res.data.org.id, ORG_ID_A);
      assert.equal(refreshCalls, 1);
      assert.equal(attempt, 2);
      assert.equal(unauthorizedCalls, 0);
    });
  });

  test('19. Invalid optional endpoint schemas fail closed with 502 and query invalidation is tenant-scoped', async () => {
    await withPlatformDataSourceMode('api', async () => {
      const badResponses: Array<() => Promise<unknown>> = [
        () => platformService.getTenantSubscriptionDetail(ORG_ID_A),
        () => platformService.listBillingInvoices({ tenantId: ORG_ID_A }),
        () => platformService.getTenantProvisioningHistory(ORG_ID_A),
        () => platformService.listTenantLifecycleEvents(ORG_ID_A),
        () => platformService.listOrganizationOwnerInvitations(ORG_ID_A),
        () => platformService.listRegistrationReviews({ tenantId: ORG_ID_A }),
      ];

      globalThis.fetch = (async () =>
        jsonResp({
          success: true,
          data: { unexpected: 'shape' },
          timestamp: '2026-12-26T10:00:00.000Z',
        })) as typeof fetch;

      for (const invoke of badResponses) {
        await assert.rejects(invoke, (err: unknown) => {
          assert.ok(err instanceof PlatformApiError);
          assert.equal(err.statusCode, 502);
          assert.equal(err.code, 'INVALID_RESPONSE');
          return true;
        });
      }

      // Query invalidation keys stay strictly scoped per organization ID
      const keyA = platformQueryKeys.organizations.detail(ORG_ID_A);
      const keyB = platformQueryKeys.organizations.detail(ORG_ID_B);
      assert.equal(platformQueryInvalidator.matches(keyA, keyA), true);
      assert.equal(platformQueryInvalidator.matches(keyB, keyA), false);
      assert.equal(
        platformQueryInvalidator.matches(keyA, platformQueryKeys.organizations.all),
        true
      );
    });
  });

  test('20. Production isolation, permission gating, zero storage persistence, a11y landmarks, and Phase 87C link integrity', () => {
    const clientSrc = fs.readFileSync(
      path.join(
        process.cwd(),
        'app/organizations/[organizationId]/OrganizationDetailsClient.tsx'
      ),
      'utf8'
    );
    const liveViewSrc = fs.readFileSync(
      path.join(
        process.cwd(),
        'components/organizations/OrganizationDetailsLiveView.tsx'
      ),
      'utf8'
    );
    const hookSrc = fs.readFileSync(
      path.join(process.cwd(), 'hooks/usePlatformOrganizationDetails.ts'),
      'utf8'
    );
    const mapperSrc = fs.readFileSync(
      path.join(process.cwd(), 'lib/organizations/organizationDetailsMapper.ts'),
      'utf8'
    );
    const directorySrc = fs.readFileSync(
      path.join(process.cwd(), 'app/organizations/page.tsx'),
      'utf8'
    );

    // Explicit NODE_ENV === 'production' gate in client wrapper
    assert.ok(clientSrc.includes("process.env.NODE_ENV === 'production'"));

    // Permission checks gate every optional backend resource in the hook
    for (const perm of [
      'organizations.read',
      'billing.subscriptions.read',
      'support.tickets.read',
      'operations.exceptions.read',
      'operations.approvals.read',
      'audit.logs.read',
    ]) {
      assert.ok(
        hookSrc.includes(`can('${perm}')`),
        `Hook must check permission "${perm}" before issuing requests`
      );
    }

    // Zero client-side storage persistence for organization or admin PII
    for (const src of [liveViewSrc, hookSrc, mapperSrc]) {
      assert.equal(src.includes('localStorage'), false);
      assert.equal(src.includes('sessionStorage'), false);
    }

    // Unconditional tab sync (no Overview flash on ?tab= deep links),
    // accessible tabpanels, loading announcements, and plan lookup failure notice
    assert.ok(liveViewSrc.includes('role="tabpanel"'));
    assert.ok(liveViewSrc.includes('aria-busy={isRefreshing}'));
    assert.ok(liveViewSrc.includes('aria-label="Loading organization details"'));
    assert.ok(liveViewSrc.includes("plansStatus === 'error'"));
    assert.ok(liveViewSrc.includes('officialContactEmail'));
    assert.ok(liveViewSrc.includes('officialContactPhone'));
    assert.ok(hookSrc.includes('hasPlanIdToResolve'));
    assert.ok(hookSrc.includes('retryPlans'));

    // Phase 87C directory navigates using URL-encoded canonical org ID
    assert.ok(directorySrc.includes('/organizations/${encodeURIComponent(org.id)}'));

    // AbortController cancels in-flight fetch on org switch or unmount
    return withPlatformDataSourceMode('api', async () => {
      const controller = new AbortController();
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }) as typeof fetch;

      const reqPromise = platformService.getOrganizationDetail(ORG_ID_A, {
        signal: controller.signal,
      });
      controller.abort();
      await assert.rejects(reqPromise, (err: unknown) => {
        assert.ok(err instanceof PlatformApiError);
        assert.equal(err.isCancelled(), true);
        return true;
      });
    });
  });
});
