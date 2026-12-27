# Phase 87D Dashboard Report — Super Admin Organization Details Read-Only Integration

**Date:** 2026-12-26  
**Final Status:** **`PHASE_87D_PARTIAL`**  
**Canonical Backend Report:** [`../../backend/docs/PHASE_87D_ORGANIZATION_DETAILS_INTEGRATION_REPORT.md`](../../backend/docs/PHASE_87D_ORGANIZATION_DETAILS_INTEGRATION_REPORT.md)  
**Prior Phases:** Phase 87B remains **`PHASE_87B_PARTIAL`**; Phase 87C remains **`PHASE_87C_PARTIAL`**.

---

## Summary of Dashboard Changes

- **`dashboard/lib/api/contracts.ts`** — Expanded `platformOrganizationDetailSchema` with typed optional sub-schemas (`org`, `profile`, `campuses`, `admins`, `onboarding`) and added `platformOrganizationOwnerInvitationSchema`, `platformTenantLifecycleEventSchema`, `platformProvisioningHistorySchema`, `platformRegistrationReviewItemSchema`, `platformTenantSubscriptionDetailSchema`, and `platformBillingInvoiceListItemSchema` (leaving `platformOrganizationSummarySchema` untouched).
- **`dashboard/lib/api/platformService.ts`** — Added 6 read-only methods reusing `platformApiClient` and `validateApiResponse`: `listOrganizationOwnerInvitations`, `getTenantSubscriptionDetail`, `listBillingInvoices`, `getTenantProvisioningHistory`, `listTenantLifecycleEvents`, and `listRegistrationReviews`.
- **`dashboard/lib/organizations/organizationDetailsMapper.ts`** *(new)* — Pure RFC UUID validator, `?tab=` deep-link resolver, `http:`/`https:` URL validator, storage byte formatter, error sanitizer reusing `sanitizeOverviewError`, and privacy-hardened mappers (omitting `taxIdentificationNumber`, raw `metadata`, `context`, internal file IDs, `requestId`, `correlationId`, ticket `requesterEmail`/`description`, and `tokenHash`).
- **`dashboard/hooks/usePlatformOrganizationDetails.ts`** *(new)* — Auth-gated, UUID-validated, `AbortController`-safe hook with `scopeKey` (`userId:canonicalId:permSignature`) isolation, monotonic `epochRef` race protection, `coreReady`-gated secondary requests, lazy tab-scoped loading, independent section status/error/retry/forbidden/truncation states, and `platformQueryInvalidator` subscription. Bypasses defective backend `GET /api/platform/v1/tenants/:tenantId/readiness`.
- **`dashboard/components/organizations/OrganizationDetailsLiveView.tsx`** *(new)* — Strictly read-only, responsive live details UI preserving the existing design system with zero `usePlatformStore`, zero mock panels (`CampusManagementPanel`, `ReadinessAndProvisioningPanel`, `OrganizationEntitlementsPanel`), zero mutations, and honest unavailable states for unsupported sections (`Feature Entitlements`, `Administrative / CS Tasks`, `academicYearStartMonth`, standalone `/tenants/:tenantId/readiness`).
- **`dashboard/app/organizations/[organizationId]/OrganizationDetailsClient.tsx`** — Renders `<OrganizationDetailsLiveView key={organizationId} ... />` in API mode (and unconditionally in production) while keeping `OrganizationDetailsMockView` strictly for explicit non-production mock mode.
- **`dashboard/tests/organization-details-integration.test.ts`** *(new)* — 12 test blocks covering all 15 Phase 6 scenarios.

## Verification

| Check | Exit Code | Result |
|---|---:|---|
| `npm test` | `0` | **`656/656` PASS** (`193` suites; includes `12/12` Phase 87D test blocks) |
| `npx tsc --noEmit` | `0` | **`0` errors** |
| Targeted `npx eslint` (7 created/modified files) | `0` | **`0` errors, `0` warnings** |
| `npm run lint` | `0` | **`0` errors** (`458` pre-existing warnings) |
| `npm run build` | `0` | **PASS** (`98/98` pages, Next.js 16.4.6 Turbopack; `/organizations/[organizationId]` builds as `◐` Partial Prerender) |
| Backend contract tests (`vitest`) | `0` | **`4/4` files, `13/13` tests PASS** |
| Live unauth / spoofed-header probes (`127.0.0.1:4000`) | `0` | **`13/13` unauth → `401`; `2/2` spoofed `X-Tenant-ID` / `X-Organization-ID` → `403`** |

## Outstanding Items

See Sections 7 and 8 of [`../../backend/docs/PHASE_87D_ORGANIZATION_DETAILS_INTEGRATION_REPORT.md`](../../backend/docs/PHASE_87D_ORGANIZATION_DETAILS_INTEGRATION_REPORT.md) for the backend `GET /api/platform/v1/tenants/:tenantId/readiness` execution-context defect, missing read-only endpoints (per-tenant entitlements, CS tasks, `academicYearStartMonth`), unpaginated `{ items }` endpoints, remaining mock modules outside Phase 87D scope, and pending operator-authenticated live browser verification against `sms_dev`.
