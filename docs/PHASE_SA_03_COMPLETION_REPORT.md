# Phase SA-03 — Completion Report

**Project:** Joey SaaS School Management System  
**Phase:** SA-03 — Organization Registration and Management Integration  
**Priority:** P1  
**Execution Mode:** Controlled Super Admin frontend integration  
**Date:** 2026-12-30  
**Repository Modified:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Read-Only Repositories:** `backend/`, `frontend/`  

---

## A. Phase Summary

- **Phase Name:** SA-03 — Organization Registration and Management Integration
- **Completion Status:** `PHASE_SA_03_COMPLETE_WITH_DOCUMENTED_LIMITATIONS`
- **Implementation Summary:**
  - Verified and retained the existing live organization directory (`GET /api/platform/v1/organizations`), live creation wizard (`POST /api/platform/v1/organizations` with durable idempotency + uncertain-outcome verification), and live detail reads (`GET /api/platform/v1/organizations/:organizationId`, `GET /api/platform/v1/tenants/:tenantId/lifecycle-events`, `GET /api/platform/v1/registrations`, billing/provisioning/audit/support/exceptions/approvals tabs).
  - Fixed a real backend contract defect in `platformService.listRegistrationReviews()`: backend `listRegistrationReviewsQuerySchema` is `.strict()` and rejects `page`/`limit` with HTTP `422`. The dashboard previously sent `page=1&limit=25`; it now sends only `tenantId` and `status`.
  - Fixed a stale-filter edge case in `usePlatformOrganizationsDirectory.ts` where editing a valid 2-letter country code down to 1 letter left the previous `appliedCountry` active.
  - Integrated five verified live organization management mutations through the shared `platformApiClient` (all attaching `X-CSRF-Token` on non-safe methods via SA-01, with `retries: 0`, `retryOnAuthRefresh: false`, strict Zod validation, explicit permission gating, duplicate-submission `useRef` mutexes, and zero optimistic mutations):
    - `PATCH /api/platform/v1/tenants/:tenantId` (`OrganizationProfileEditCard.tsx`, `organizations.update`)
    - `POST /api/platform/v1/organizations/:organizationId/lifecycle/transition` (`OrganizationLifecycleModal.tsx`, `organizations.lifecycle.manage`)
    - `POST /api/platform/v1/tenants/:tenantId/campuses` (`CreateCampusModal.tsx`, `tenants.campuses.manage`)
    - `POST /api/platform/v1/registrations` (`RegistrationReviewModal.tsx` upsert mode, `organizations.create`)
    - `POST /api/platform/v1/registrations/:tenantId/decide` (`RegistrationReviewModal.tsx` decide mode, `organizations.lifecycle.manage`)
  - Added a live **Registration Reviews** tab (`OrganizationRegistrationReviewsPanel.tsx`) to `/organizations` backed by `GET /api/platform/v1/registrations?status=...` with decision workflow and links into `/organizations/[organizationId]?tab=onboarding`.
  - Resolved the organization detail portion of `SA-GAP-008`: removed fixture-derived `generateStaticParams()` from `app/organizations/[organizationId]/page.tsx`, wrapped async `params` resolution in `<Suspense>`, and added a `<React.Suspense>` boundary around `<AppShellInner>` in `components/layout/AppShell.tsx` required by Next.js 16 `cacheComponents: true` for runtime-dynamic routes. Verified `.next/prerender-manifest.json` now contains **zero** `/organizations/org_001`–`org_020` fixture routes and renders `/organizations/[organizationId]` dynamically (`◐ Partial Prerender`) for live PostgreSQL UUIDs.
  - Added `tests/platform-sa03-organizations-management.test.ts` (9 tests covering every new contract, CSRF precedence, campus quota HTTP `403` vs RBAC HTTP `403`, conflict handling, `422` field error mapping, dynamic routing, and zero `localStorage`/`PlatformStore` usage).
  - Executed a 15-check real-Chrome Playwright verification suite against an isolated ephemeral PostgreSQL 17 database (`sms_sa03_e2e_tmp`), Redis DB `13`, isolated backend (`127.0.0.1:4098`), compiled production Next.js dashboard (`127.0.0.1:3097`), and same-origin reverse proxy (`http://localhost:3098`).
- **Exact Scope Completed:** Organization listing, search, filters, pagination, registration review queue & checklist/decision workflow, organization creation (verified end-to-end with idempotency replay), organization details, profile metadata editing, branch campus creation (with plan quota `403` & duplicate-code `409` handling), 12-state lifecycle transitions, dynamic UUID routing (`app/organizations/[organizationId]/page.tsx`), fixture isolation, unit tests, typecheck, ESLint, production build, and isolated live E2E verification.
- **Outstanding Limitations:** Listed honestly in Section I (owner-invitation resend/revoke and provisioning execution remain in SA-04; three sibling dynamic routes remain in SA-06/SA-07; three real backend behaviors discovered during live testing are documented without modifying the backend; pre-existing external-harness `e2e/` specs remain skipped).

---

## B. Repository Integrity

### Git Roots, Branches, and HEAD Commits

| Repository | Git Root | Starting Branch | Ending Branch | Starting HEAD | Ending HEAD |
| --- | --- | --- | --- | --- | --- |
| `dashboard` | `/Users/mac/Documents/projects/react/sms/dashboard` | `main` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `4b1c514610864b18339d40f3fc77a8db91c92633` |
| `backend` | `/Users/mac/Documents/projects/react/sms/backend` | `main` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` |
| `frontend` | `/Users/mac/Documents/projects/react/sms/frontend` | `main` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` |

### Starting Working Tree Status
- `dashboard/`: **25** modified tracked files (preserved SA-01 + SA-02 work), **10** untracked entries (preserved SA-01 + SA-02 files/docs). Ignored env files present: `.env`, `.env.example`, `.env.local` (untouched in SA-03).
- `backend/`: **19** modified tracked files, **35** untracked files (pre-existing W13–W18 and SA-00 artifacts).
- `frontend/`: **0** modified tracked, **0** untracked (clean).

### Ending Working Tree Status
- `dashboard/`: **33** modified tracked files (`25` pre-existing + `8` newly modified tracked files; `components/layout/AppShell.tsx` was already modified in SA-02), **18** untracked entries (`10` pre-existing + `7` new SA-03 files + this report).
- `backend/`: **19** modified tracked files, **35** untracked files — **strictly unchanged / READ-ONLY**.
- `frontend/`: **0** modified tracked, **0** untracked — **strictly untouched / READ-ONLY**.

### Modified Tracked Files in `dashboard/` (SA-03 Changes)
1. `app/organizations/page.tsx`
2. `app/organizations/[organizationId]/page.tsx`
3. `components/layout/AppShell.tsx` *(also modified in SA-02; added `<React.Suspense>` around `<AppShellInner>` for dynamic runtime routing under `cacheComponents: true`)*
4. `components/organizations/OrganizationDetailsLiveView.tsx`
5. `hooks/usePlatformOrganizationDetails.ts`
6. `hooks/usePlatformOrganizationsDirectory.ts`
7. `lib/api/contracts.ts`
8. `lib/api/platformService.ts`
9. `tests/organization-details-integration.test.ts` *(updated legacy Phase 87D `Read-Only View` assertion to verify permission-gated SA-03 mutations & removal of `generateStaticParams`)*
10. `tests/p010AuditRemediation.test.ts` *(updated legacy P0.10 fixture `EXTENDED_P05_ORGANIZATIONS` static-params assertion to verify runtime `<Suspense>` dynamic routing; all billing checks preserved)*

### Created Files in `dashboard/` (SA-03)
1. `lib/organizations/organizationManagement.ts`
2. `components/organizations/OrganizationProfileEditCard.tsx`
3. `components/organizations/OrganizationLifecycleModal.tsx`
4. `components/organizations/CreateCampusModal.tsx`
5. `components/organizations/RegistrationReviewModal.tsx`
6. `components/organizations/OrganizationRegistrationReviewsPanel.tsx`
7. `tests/platform-sa03-organizations-management.test.ts`
8. `docs/PHASE_SA_03_COMPLETION_REPORT.md`

### Deleted Files
- None (`0` files deleted in any repository).

### Preservation & Database Integrity Confirmation
- No staging, commit, reset, clean, stash, checkout, or revert was performed.
- All SA-01 and SA-02 changes were preserved intact.
- `backend/` and `frontend/` remained strictly untouched.
- `sms_dev` PostgreSQL database (`platform_users=1`, `organizations=0`) and Redis DB `0` were never mutated; live tests ran exclusively against ephemeral DB `sms_sa03_e2e_tmp` (verified dropped) and Redis DB `13` (flushed).

---

## C. Backend API Contract Inventory

| Method | Exact Route | Permission | Request Params / Body | Response Fields Used | Error Handling | Idempotency | Audit Behavior |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/api/platform/v1/organizations` | `organizations.read` | Query: `page`, `limit` (`1..100`), `search` (max `120`), `lifecycleStatus`, `institutionType`, `country` (ISO-2). No sorting parameter supported by backend. | `data[]`: `id`, `name`, `legalName`, `code`, `slug`, `subdomain`, `customDomain`, `institutionType`, `ownershipType`, `lifecycleStatus`, `onboardingStatus`, `planId`, `city`, `stateOrProvince`, `country`, `currency`, `timezone`, `createdAt`; `meta`: `page`, `limit`, `total`, `totalPages`, `hasNextPage`, `hasPrevPage` | `401`, `403`, `422`, `500`, `502 INVALID_RESPONSE`, network | Safe GET | N/A |
| `POST` | `/api/platform/v1/organizations` | `organizations.create` | Strict body: `name`, `legalName?`, `slug`, `code`, `institutionType`, `ownershipType`, `institutionCategories?`, `country`, `currency?`, `timezone?`, `locale?`, `contactEmail`, `contactPhone?`, `website?`, `addressLine1?`, `addressLine2?`, `city?`, `stateOrProvince?`, `postalCode?`, `planCode?`, `maxCampuses?`, `initialLifecycleStatus`, `educationSystemCode?`, `mainCampus?`, `ownerUser?` | `organization`, `mainCampus`, `ownerUserId`, `rbacProvisioned`, `planId`, `ownerInvitation`, `commercialSubscriptionCreated`, `subscriptionSetupStatus`, `Idempotency-Replayed` header | `400`/`422` field errors, `401`, `403` RBAC/CSRF, `409` duplicate/idempotency conflict, uncertain outcome reconciliation gate | Durable PG + Redis via optional `Idempotency-Key` header (`retries: 0`, `retryOnAuthRefresh: false`) | Audited by backend repo |
| `GET` | `/api/platform/v1/organizations/:organizationId` | `organizations.read` | Path: UUID `organizationId` | `org`, `profile`, `campuses[]`, `admins[]`, `onboarding`, `educationalLevelCount`, `planId`, `readiness` (sensitive fields omitted in mapper) | `401`, `403`, `404`, `500`, `502`, network | Safe GET | N/A |
| `PATCH` | `/api/platform/v1/tenants/:tenantId` | `organizations.update` | Strict partial body: `name?`, `institutionType?`, `country?`, `currency?`, `timezone?`, `contactEmail?`, `contactPhone?` (`nullable`), `website?` (`nullable`, `http:`/`https:`) | `id`, `name`, `code`, `slug`, `lifecycleStatus`, `institutionType`, `country`, `currency`, `timezone`, `contactEmail`, `contactPhone`, `website`, `updatedAt` | `401`, `403` RBAC/CSRF, `404`, `409`, `422` field errors, `500`, network | None (`retries: 0`, `retryOnAuthRefresh: false`, `X-CSRF-Token`) | `platform.organization.updated` |
| `POST` | `/api/platform/v1/organizations/:organizationId/lifecycle/transition` | `organizations.lifecycle.manage` | Strict body: `targetStatus` (12 canonical uppercase states), `reason` (`3..500` chars), `effectiveAt?` (ISO datetime) | `id`, `lifecycleStatus`, `lifecycleReason`, `updatedAt` | `401`, `403` RBAC/CSRF, `404`, `409` invalid transition or missing main campus on first activation, `422`, `500`, network | None (`retries: 0`, `retryOnAuthRefresh: false`, `X-CSRF-Token`) | `platform.organization.lifecycle_transitioned` (written to `audit_logs`, **not** `platform_tenant_lifecycle_events`) |
| `POST` | `/api/platform/v1/tenants/:tenantId/campuses` | `tenants.campuses.manage` | Body: `name` (`2..160`), `code` (`2..32`, uppercased), `isPrimary` (default `false`; locked when main campus exists), `timezone?`, `email?`, `phone?`, `addressLine1?`, `city?`, `country?` | `id`, `tenantId`, `name`, `code`, `status`, `isMainCampus`, `type`, `createdAt` | `401`, `403` **campus quota limit** (distinctly surfaced as `Plan Campus Limit Reached`), `403` RBAC/CSRF, `404`, `409` duplicate campus code, `422`, `500`, network | None (`retries: 0`, `retryOnAuthRefresh: false`, `X-CSRF-Token`) | `platform.tenant.campus_created` |
| `GET` | `/api/platform/v1/registrations` | `organizations.read` | **Strict query:** `status?`, `tenantId?` (no `page`/`limit` — fixed in `platformService.listRegistrationReviews`) | `items[]`: `review`, `organizationName`, `organizationSlug`, `lifecycleStatus` | `401`, `403`, `422`, `500`, network | Safe GET | N/A |
| `POST` | `/api/platform/v1/registrations` | `organizations.create` | Strict body: `tenantId` (UUID), `submittedByEmail?`, `checklist` (`Record<string, boolean>`), `reviewNotes?` (max `1000`) | `id`, `tenantId`, `status`, `checklist`, `reviewNotes`, `rejectionReason`, `reviewedAt`, `createdAt`, `updatedAt` | `401`, `403` RBAC/CSRF, `404`, `422`, `500`, network | None (`retries: 0`, `retryOnAuthRefresh: false`, `X-CSRF-Token`) | Note: backend `upsertRegistrationReview` does not currently call `recordPlatformEvent` |
| `POST` | `/api/platform/v1/registrations/:tenantId/decide` | `organizations.lifecycle.manage` | Strict body: `decision` (`UNDER_REVIEW` \| `INFO_REQUESTED` \| `APPROVED` \| `REJECTED`), `checklist?`, `reviewNotes?`, `rejectionReason?` (`3..500`, required in UI for `REJECTED`) | Same review record shape; `APPROVED` transitions `DRAFT`/`REGISTRATION_PENDING` → `ONBOARDING_IN_PROGRESS`; `REJECTED` transitions them → `CANCELLED` | `401`, `403` RBAC/CSRF, `404`, `409`, `422`, `500`, network | None (`retries: 0`, `retryOnAuthRefresh: false`, `X-CSRF-Token`) | `platform.registration_review.<decision>` |
| `GET` | `/api/platform/v1/tenants/:tenantId/lifecycle-events` | `organizations.read` | Path: UUID `tenantId` | `items[]`: `id`, `fromStatus`, `toStatus`, `reason`, `approvalId`, `actorId`, `createdAt` | Per-section `403`/`500`/retry | Safe GET | Reads `platform_tenant_lifecycle_events` |

*Intentionally deferred to SA-04:* `POST /organizations/:organizationId/owner-invitations/resend`, `POST /organizations/:organizationId/owner-invitations/:invitationId/revoke`, and live verification/refinement of `POST /tenants/:tenantId/provisioning` (`ProvisioningDryRunPanel` and `ProvisioningExecutionPanel` preserved untouched).

---

## D. Implemented Organization Workflows

| Workflow | Status | Notes |
| --- | --- | --- |
| Listing (`/organizations`) | **Integrated** | Live paginated `GET /api/platform/v1/organizations`, zero fixture fallback. |
| Search | **Integrated** | 300ms debounced search matching `name`, `code`, `slug`; `AbortController` + epoch guard against stale overwrites. |
| Filtering | **Integrated** | `lifecycleStatus` (12 canonical enums), `institutionType` (8 canonical enums), `country` (ISO-2; backspace clears stale `appliedCountry`). Unsupported filters & sorting omitted. |
| Pagination | **Integrated** | Server-side `page` & `limit` (`10`/`25`/`50`/`100`), resets page to `1` on search/filter/size change, total entries & total pages from backend `meta`. |
| Registration Reviews Queue (`/organizations` tab) | **Integrated** | Live `GET /api/platform/v1/registrations?status=...` (strict query fix), links to org detail onboarding tab, permission-gated `Decide` modal. |
| Organization Creation (`/organizations/new`) | **Integrated** | Verified multi-step creation against `POST /api/platform/v1/organizations` with `Idempotency-Key` + `Idempotency-Replayed` + uncertain-outcome verification gate. |
| Details (`/organizations/[organizationId]`) | **Integrated** | UUID validation, live core details, campuses, profile, owner invitations (read-only), subscription (permission-gated), invoices, onboarding/registration review, provisioning history, support/exceptions/approvals, lifecycle events, redacted audit logs. |
| Profile Updates | **Integrated** | `OrganizationProfileEditCard` sends minimal `.strict()` diff via `PATCH /api/platform/v1/tenants/:tenantId`, keeps immutable fields read-only, clears nullable fields with `null`, refreshes on backend confirmation. |
| Branch Campus Creation | **Integrated** | `CreateCampusModal` calls `POST /api/platform/v1/tenants/:tenantId/campuses`, locks `isPrimary` to `false` when a main campus exists, handles quota `403` and duplicate `409`. |
| Registration Checklist & Decision | **Integrated** | `RegistrationReviewModal` supports both `POST /registrations` (`organizations.create`) and `POST /registrations/:tenantId/decide` (`organizations.lifecycle.manage`), warns of automatic lifecycle side effects, requires rejection reason + confirmation checkbox on `REJECTED`. |
| Lifecycle Actions | **Integrated** | `OrganizationLifecycleModal` mirrors backend's exact 12-state `ALLOWED_LIFECYCLE_TRANSITIONS`, requires reason (`3..500`) + confirmation checkbox for high-impact/irreversible transitions, warns on missing main campus for first activation, handles `409`/`403`/CSRF honestly. |
| Dynamic Routing (`app/organizations/[organizationId]/page.tsx`) | **Integrated** | Fixture `generateStaticParams()` removed; resolves live UUIDs at runtime under `cacheComponents: true` with `<Suspense>`. |
| Navigation & Breadcrumbs | **Integrated** | Preserved SA-02 safe generic breadcrumb (`Organization Details`) and live `TopBar` Quick Find. |

*Unsupported / Deferred:* Organization-level CS/admin tasks (no backend endpoint), read-only `GET` for effective tenant feature entitlements (no backend endpoint), `academicYearStartMonth` edit (tenant-scoped settings), owner-invitation resend/revoke (SA-04), campus edit/archive/delete (no platform endpoint — tenant-scoped only), online billing mutations (SA-07).

---

## E. Fixture Isolation

- **Mode detection:** Reuses canonical `getPlatformDataSourceMode() === 'api'` from `lib/api/dataSource.ts` (hard-locked to `'api'` in `NODE_ENV === 'production'`).
- **Preventing fixture reads:** `OrganizationsDirectoryLiveView`, `OrganizationRegistrationReviewsPanel`, `OrganizationDetailsLiveView`, `OrganizationCreationLiveView`, and all SA-03 modals have zero imports of `usePlatformStore`, `platformStore`, `INITIAL_ORGANIZATIONS`, or `EXTENDED_P05_ORGANIZATIONS`.
- **Preventing fixture writes:** Zero `localStorage`, `sessionStorage`, or `PlatformStore` writes across all creation, edit, campus, registration, and lifecycle flows.
- **Dynamic routes:** `app/organizations/[organizationId]/page.tsx` no longer exports fixture-derived `generateStaticParams()`, verified via `.next/prerender-manifest.json` (`PRERENDER_ORG_ROUTES: ['/organizations', '/organizations/new']`).
- **Mock/demo mode preserved:** Explicit non-production mock views (`OrganizationsDirectoryMockView`, `OrganizationDetailsMockView`, `OrganizationRegistrationWizardMockView`) remain untouched when `getPlatformDataSourceMode() !== 'api'`.
- **Verified by tests:** `tests/platform-sa03-organizations-management.test.ts`, `tests/organizations-directory-integration.test.ts`, `tests/organization-details-integration.test.ts`, and live Chrome Playwright checks (unknown UUID → Not Found, invalid ID → Invalid Organization Identifier, `"Oak Hill"` search → empty results, empty `localStorage`/`sessionStorage`).

---

## F. Security and Data Integrity

- **Authorization:** Every action checks its exact backend permission (`organizations.read`, `organizations.create`, `organizations.update`, `organizations.lifecycle.manage`, `tenants.campuses.manage`); backend transactional `FOR SHARE` checks remain authoritative.
- **CSRF:** Uses SA-01 double-submit `sms_platform_csrf` → `X-CSRF-Token` on all `POST`/`PATCH` mutations; `GET` requests omit it; `isCsrfError()` takes precedence over generic `403` RBAC and campus-quota handling, offering a safe page-refresh recovery button with zero blind replay.
- **Idempotency & Safe Retries:** `POST /organizations` preserves caller-supplied `Idempotency-Key` and surfaces `Idempotency-Replayed: true`. All 5 new non-idempotent mutation methods enforce `retries: 0` and `retryOnAuthRefresh: false` with synchronous `useRef` submit locks.
- **Auditability & Redaction:** Mutations preserve backend audit logging (`platform.organization.updated`, `platform.organization.lifecycle_transitioned`, `platform.tenant.campus_created`, `platform.registration_review.<decision>`). Raw SQL, stack traces, connection URIs, and secrets are scrubbed via `sanitizeOverviewError()` / `containsInternalErrorLeak()`.
- **No Auto-Closing Failure Modals:** All SA-03 mutation dialogs use `Modal` (never `ConfirmDialog`, which auto-closes on click and defaults to a mock disclaimer), staying open with inline validation or backend error banners on failure.
- **Zero Client Storage Leakage:** Verified `localStorage` = `[]` and `sessionStorage` = `[]` in real Chrome across the entire live workflow.

---

## G. Test and Verification Results

| Check | Exact Command | Exit Code | Result |
| --- | --- | ---: | --- |
| TypeScript check | `cd dashboard && npx tsc --noEmit` | `0` | 0 errors |
| ESLint (16 SA-03 modified/new files + `AppShell.tsx`) | `cd dashboard && npx eslint ...` | `0` | 0 errors, 0 warnings |
| Full dashboard test suite (51 files, incl. 9 new SA-03 tests) | `cd dashboard && npm test` | `0` | **802 / 802 passed** (231 suites, 0 failed, 0 skipped, `4.71s`) |
| Production build & prerender manifest check | `cd dashboard && npm run build` | `0` | **85 / 85** static/partial pages generated (`-20` removed fixture org routes); `/organizations/[organizationId]` compiled as `◐ Partial Prerender` |
| Isolated live Chrome Playwright verification (`sms_sa03_e2e_tmp` + Redis DB `13` + proxy `localhost:3098`) | `cd backend && npx tsx <artifact-scratch>/run-sa03-live-verification.ts` | `0` | **15 / 15 checks passed** (`46s`): isolated startup, unauth redirect, MFA login, CSRF `403` missing token, org create `201` + `Idempotency-Replayed: true`, live dir list/`"Oak Hill"` miss/`"SA03"` hit, live UUID direct nav + reload in production build, unknown UUID Not Found + invalid ID, UI `PATCH` rename persisted, strict `GET /registrations` list, UI approve → `ONBOARDING_IN_PROGRESS`, `plan_starter` quota `403` surfaced as `Plan Campus Limit Reached`, `plan_standard` branch campus create + persist + duplicate `409`, UI lifecycle `ACTIVE` → `SUSPENDED` + invalid `409` + persisted `lifecycleReason` + audit log, empty `localStorage`/`sessionStorage` |
| Pre-existing `dashboard/e2e/` Playwright specs (11 tests) | Not executed | N/A | Skipped — require external Phase 85F/86 control server (`E2E_CONTROL_URL` / `E2E_CONTROL_TOKEN`) not checked into repo |

**Updated Legacy Test Assertions (2 total, documented explicitly):**
1. `tests/organization-details-integration.test.ts:921-932`: Replaced Phase 87D literal `'Read-Only View'` check with stronger checks asserting SA-03 mutations are permission-gated (`permissions.canManageLifecycle`, `permissions.canManageCampuses`, `permissions.canUpdateOrganizations`, `permissions.canCreateOrganizations`) and `generateStaticParams` is absent.
2. `tests/p010AuditRemediation.test.ts:164-182`: Replaced legacy P0.10 fixture `EXTENDED_P05_ORGANIZATIONS` check on `app/organizations/[organizationId]/page.tsx` with assertions confirming dynamic `<Suspense>` routing and zero fixture imports/exports; all billing `PaymentMethodType` checks preserved unchanged.

---

## H. SA-00 Gap Register Update

| Gap ID | Status | Evidence |
| --- | --- | --- |
| `SA-GAP-007` | **CLOSED** | Remains closed; no regression across `AppShell`, `Sidebar`, `TopBar`, or `PlatformStore` API-mode isolation (`tests/platform-sa02-overview-analytics-chrome.test.ts` passed in full `802/802` run). |
| `SA-GAP-008` | **PARTIALLY CLOSED** | Organization detail route portion (`app/organizations/[organizationId]/page.tsx`) is **CLOSED** (fixture `generateStaticParams()` removed; verified in `next build` and live Chrome reload with real PostgreSQL UUIDv7). Sibling routes (`.../subscription/page.tsx`, `app/subscriptions/[subscriptionId]/page.tsx`, `app/subscriptions/plans/[planId]/page.tsx`) remain **OPEN** for SA-06/SA-07. |
| `SA-GAP-009` | **PARTIALLY CLOSED** | Unchanged from SA-02 (the 3 organization routes already had live read/create views; `/analytics` closed in SA-02; remaining 12 fixture-only pages stay assigned to SA-05–SA-12). |
| `SA-GAP-003` | **OPEN** | Legacy oversight pages (`/student-oversight`, `/academic-oversight`, `/examination-governance`) intentionally untouched; deferred to SA-12. |
| `SA-GAP-004` | **OPEN** | Broad IAM catalog reconciliation intentionally not performed; all 5 organization permission keys used in SA-03 (`organizations.read/create/update/lifecycle.manage`, `tenants.campuses.manage`) are already present in `KNOWN_PLATFORM_PERMISSION_IDS`. |
| `SA-GAP-010` | **PARTIALLY CLOSED** | Organization/registration/campus/lifecycle subset wired (`PATCH /tenants/:tenantId`, `POST /organizations/:id/lifecycle/transition`, `POST /tenants/:tenantId/campuses`, `POST /registrations`, `POST /registrations/:tenantId/decide`). Owner-invitation resend/revoke and provisioning execution remain for SA-04; plans/subscriptions/billing mutations remain for SA-06/SA-07. |
| `SA-GAP-016` | **PARTIALLY CLOSED** | Added `tests/platform-sa03-organizations-management.test.ts` (`9/9`) and 15-check isolated live Chrome Playwright verification covering all SA-03 workflows, CSRF, idempotency replay, quota `403`, conflict `409`, and dynamic UUID routing. |

---

## I. Known Limitations

### Backend Findings Discovered (Read-Only — Not Modified)
1. **`POST /api/platform/v1/tenants/:tenantId/campuses` plan lookup:** Queries `platform_tenant_subscription_profiles.plan_id ?? "plan_starter"` (`platform-provisioning-approvals-exceptions.repository.ts:2128-2133`), ignoring baseline `tenant_subscriptions.plan_id` when no commercial subscription profile exists yet, and throws HTTP `403 ForbiddenError` on quota exhaustion. Dashboard surfaces that `403` cleanly as **Plan Campus Limit Reached** rather than RBAC denial.
2. **`POST /api/platform/v1/organizations/:organizationId/lifecycle/transition` audit vs lifecycle-events table:** Updates `organizations.lifecycleStatus`/`lifecycleReason` and records `platform.organization.lifecycle_transitioned` in `audit_logs`, but does **not** insert a row into `platform_tenant_lifecycle_events` (`organization.repository.ts:5454-5470`). As a result, `GET /tenants/:tenantId/lifecycle-events` can remain empty while Overview and Activity History → Platform Audit Trail show the real transition.
3. **`POST /api/platform/v1/registrations` audit gap:** `upsertRegistrationReview()` (`platform-provisioning-approvals-exceptions.repository.ts:501-582`) does not call `auditService.recordPlatformEvent()`. Only `decideRegistrationReview()` records an audit event.

### Remaining Scope & Environment Limitations
- **Owner-invitation mutations & provisioning execution:** `owner-invitations/resend`, `owner-invitations/:invitationId/revoke`, and live end-to-end verification of `ProvisioningDryRunPanel` / `ProvisioningExecutionPanel` remain deferred to **SA-04**.
- **Sibling dynamic routes:** `app/organizations/[organizationId]/subscription/page.tsx`, `app/subscriptions/[subscriptionId]/page.tsx`, and `app/subscriptions/plans/[planId]/page.tsx` retain fixture `generateStaticParams()` for **SA-06 / SA-07**.
- **Unsupported backend features:** Organization-level CS/admin tasks, read-only tenant effective entitlements `GET`, campus edit/archive/delete on platform routes, and `academicYearStartMonth` update remain unavailable and honestly labeled/omitted.
- **Pre-existing `dashboard/e2e/` Playwright specs (11 tests):** Remain skipped due to missing external Phase 85F/86 control server (`E2E_CONTROL_URL` / `E2E_CONTROL_TOKEN`).
- **Two `package.json` legacy tests updated:** Documented verbatim in Section G.

---

## J. Next Phase Recommendation

All SA-03 acceptance criteria are satisfied with verified unit tests, type checking, ESLint, production build, dynamic UUID route manifest verification, and 15/15 live isolated Chrome Playwright checks.

**Recommendation:** Proceed to **Phase SA-04 — Tenant Lifecycle, Onboarding & Local Provisioning** (owner-invitation resend/revoke, provisioning dry-run/execution live verification against isolated PostgreSQL/Redis, and retirement of `lib/provisioning/simulator.ts` from live paths) **only after explicit review and approval of SA-03**. Implementation has stopped at SA-03 per instruction.
