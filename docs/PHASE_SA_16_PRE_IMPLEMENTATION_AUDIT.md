# Phase SA-16 — Pre-Implementation Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-16 — Super Admin Dashboard Contract Alignment, Remaining Integration Gaps & Production-Bundle Hygiene  
**Audit Date:** 2026-12-31  
**Primary Repository:** `dashboard/` (only repository approved for modification)  
**Strictly Read-Only Repositories:** `backend/`, `frontend/`  
**Backend Baseline:** SA-15 remediation implementation (`backend/docs/PHASE_SA_15_COMPLETION_REPORT.md`)

---

## 1. Repository & Git Baseline (Pre-SA-16)

| Repository | Branch | HEAD | Staged | `git status --short` Entries | Policy |
| --- | --- | --- | :---: | :---: | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `0` | `185` (`194` with `-uall`: `84` modified tracked, `110` untracked) | Approved target (preserve all existing work) |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `0` | `97` with `-uall` (`54` pre-SA-15 + `35` SA-15 modified + `8` SA-15 new) | Strictly read-only |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `0` | `0` (clean) | Strictly read-only |

Before-snapshots of `git status --short` and `git diff` for `backend/`, `frontend/`, and `dashboard/` were captured in conversation scratch storage for post-phase preservation diffing.

---

## 2. Authoritative Documents Reviewed

- `dashboard/docs/PHASE_SA_14_COMPLETION_REPORT.md`
- `dashboard/docs/PHASE_SA_14_SUPER_ADMIN_BACKEND_API_COVERAGE.md`
- `dashboard/docs/PHASE_SA_14_SUPER_ADMIN_INTEGRATION_COMPLETENESS_MATRIX.md`
- `dashboard/docs/PHASE_SA_14_SUPER_ADMIN_REMAINING_DEBT_REGISTER.md`
- `backend/docs/PHASE_SA_15_COMPLETION_REPORT.md`
- `backend/docs/PHASE_SA_15_SECURITY_REMEDIATION_REPORT.md`
- `backend/docs/PHASE_SA_15_API_CONTRACT_CHANGES.md`
- `backend/docs/PHASE_SA_15_PRE_IMPLEMENTATION_AUDIT.md`

---

## 3. Task-by-Task Audit Matrix

### 3.1 Priority 0 — Audit Export API Contract Migration (`TD-SA10-001` dashboard follow-up)

- **Existing Behavior:**
  - `dashboard/lib/api/platformService.ts:1219-1231` calls `platformApiClient.download("/audit/export", ...)` (HTTP `GET`), invalidates `platformQueryKeys.audit.exports()`, and `dashboard/components/audit/AuditLogsLiveView.tsx:365-417` uses that `GET` request as the receipt-creating server export action.
  - `dashboard/lib/audit/auditManagement.ts:94` hardcodes `SERVER_AUDIT_EXPORT_MAX_ROWS = 200` and `buildServerAuditExportQuery()` (`line 955`) strips `actorType` and `outcome` into `ignoredFilters`.
  - UI modal (`AuditLogsLiveView.tsx:1900-1990`) states that `GET /audit/export` inserts an immutable receipt and cannot report exact truncation.
- **Authoritative SA-15 Backend Contract** (`backend/src/modules/platform/platform.controller.ts:1701-1759`, `platform-oversight-monitoring-audit.repository.ts:201-476`, `platform.schemas.ts:3972-3993`, `cors.middleware.ts:54-71`):
  - `GET /api/platform/v1/audit/export` is now **strictly read-only** (zero DB writes), accepts `tenantId`, `action`, `resourceType`, `actorType`, `outcome`, `from`, `to` (`from <= to`), optional `format: "CSV"`, and `limit` (`1..5000`, default `200`). Emits `x-audit-export-sha256`, `x-audit-export-limit`, `x-audit-export-row-count`, `x-audit-export-total-matched`, `x-audit-export-truncated`, `x-audit-export-receipt-created: "false"`, and `deprecation`.
  - `POST /api/platform/v1/audit/exports` requires `audit.logs.export`, rate-limited `10/min` per actor (fail-closed `503`), accepts JSON matching `auditExportFiltersSchema` and optional `Idempotency-Key` header (`^[A-Za-z0-9._:-]{8,128}$`), persists an immutable `platform_audit_exports` receipt + `platform.audit.exported` audit event synchronously, returns `201` on creation / `200` + `idempotency-replayed: true` on replay, with JSON `{ exportReceipt, csv, truncation: { limit, exportedCount, totalMatched, truncated }, idempotentReplay }` and `x-audit-export-*` headers.
  - Note: Backend creates the receipt synchronously — it does **not** return async job statuses (`queued`, `processing`, `failed`).
  - `GET /api/platform/v1/audit/exports` returns up to 50 recent `platform_audit_exports` receipts (with redacted `filters`).
- **Dashboard Implementation & Callers:**
  - `dashboard/lib/api/platformService.ts` (`exportAuditLogsCsv`, `listAuditExports`)
  - `dashboard/lib/api/platformApiClient.ts` (`download` parses only `x-audit-export-id`/`x-audit-export-sha256`)
  - `dashboard/lib/api/contracts.ts` (`platformAuditExportReceiptSchema` currently uses `.passthrough()`)
  - `dashboard/lib/audit/auditManagement.ts` (`SERVER_AUDIT_EXPORT_MAX_ROWS`, `platformAuditServerExportQuerySchema`, `buildServerAuditExportQuery`, `projectSafeExportReceipt`)
  - `dashboard/components/audit/AuditLogsLiveView.tsx`
- **Exact Defect:** Export action still invokes deprecated read-only `GET /audit/export`, excludes `actorType`/`outcome`, hardcodes 200-row cap, omits `Idempotency-Key`, lacks exact truncation display, and has no safe uncertain-outcome flow pointing to existing receipts (`GET /audit/exports`).
- **Proposed Minimal Correction:**
  1. Reuse shared `platformApiClient.postWithMeta` and `platformApiClient.download`.
  2. Add strict Zod request schema (`auditExportFiltersInputSchema`) and strict `.strip()` response schema (`createAuditExportResponseSchema`) in `auditManagement.ts`, tightening `platformAuditExportReceiptSchema` in `contracts.ts` to `.strip()`.
  3. Add `platformService.createAuditExport(input, options)` sending `Idempotency-Key` header (validated with `IDEMPOTENCY_KEY_REGEX`), `retries: 0`, `retryOnAuthRefresh: false`, `suppressForbiddenHandler: true`, invalidating `platformQueryKeys.audit.exports()` on success.
  4. Update `platformService.exportAuditLogsCsv` (read-only `GET /audit/export`) to stop invalidating `audit.exports()`, forward `actorType`, `outcome`, and `limit`, and capture new `x-audit-export-*` headers in `platformApiClient.download()`.
  5. Update `AuditLogsLiveView.tsx` primary export modal to call `POST /audit/exports` with a modal-scoped stable `Idempotency-Key`, UI submission lock, explicit `limit` selector (default 200, max 5000), full `actorType`/`outcome` forwarding, accurate synchronous states (submitting / completed / replayed / failed / uncertain / truncated), safe "Inspect Existing Receipts" action on uncertain outcomes, and optional labeled read-only `GET /audit/export` download button ("No Receipt").
- **Permission Requirements:** `audit.logs.export` (creation and read-only export); `audit.logs.read` (receipt inspection).
- **Tests:** `tests/platform-sa16-alignment.test.ts` + updated `tests/platform-sa10-audit.test.ts` covering POST request, `Idempotency-Key`, replay vs create, truncation, permission denial, uncertain network/503 outcome, read-only GET non-receipt behavior, redaction/no IP/UA.
- **Regression Risks:** Existing `tests/platform-sa10-audit.test.ts` explicitly asserted the old `TD-SA10-001` stripped filters and 200 cap; update cleanly to reflect SA-15 contract.

---

### 3.2 Priority 1 — Notice Acknowledgement Permission Alignment (`SA14-SEC-001` / SA-15 follow-up)

- **Existing Behavior:**
  - `dashboard/components/communications/CommunicationsLiveView.tsx:365` checks `if (!canReadNotices || ackLockRef.current) return;` and renders the Acknowledge button (`line 712`) enabled for any operator with `communications.notices.read`.
  - `dashboard/lib/api/platformCommunicationsApi.ts:179` JSDoc states `Permission: communications.notices.read`.
- **Authoritative SA-15 Backend Contract:**
  - `POST /api/platform/v1/notices/:id/acknowledge` requires canonical write permission `communications.notices.manage` (route + in-tx repo). Read-only operators receive `403`.
- **Canonical Catalog Verification:**
  - `dashboard/lib/iam/canonicalCatalog.ts:879,894` already defines both `communications.notices.read` and `communications.notices.manage`.
  - Matches `backend/src/modules/rbac/role-templates.ts` (read-only roles such as `support_lead`, `compliance_auditor`, `readonly_auditor` hold `communications.notices.read` only; `platform_owner`, `super_admin`, `technical_operator` hold `communications.notices.manage`).
- **Exact Defect:** UI enables and submits `acknowledgeNotice` using read-only permission instead of `communications.notices.manage`.
- **Proposed Minimal Correction:**
  - Export `canAcknowledgeNotice(can)` in `communicationsManagement.ts` requiring `communications.notices.manage`.
  - Update `CommunicationsLiveView.tsx` to gate both `handleAcknowledge` and button state on `canManageNotices` with a disabled/permission-required hint when absent, while keeping CSRF + `suppressForbiddenHandler: true` error handling intact for direct backend `403` denials.
  - Update stale JSDoc in `platformCommunicationsApi.ts` and stale `POST /monitoring/sweep` note in `CommunicationsLiveView.tsx:831`.
- **Permission Requirements:** `communications.notices.manage`.
- **Tests:** Manage allowed, read-only denied/unavailable, neither permission denied/unavailable, direct backend 403 mutation error handled safely.
- **Regression Risks:** Low. Intentional alignment with SA-15 backend enforcement.

---

### 3.3 Priority 2 — Rate Limiting and Service-Unavailable Error UX (SA-15 `429` & `503`)

- **Existing Behavior:**
  - `dashboard/lib/api/platformApiClient.ts:252-276` parses `Retry-After` integer seconds and HTTP-dates, and attaches `retryAfterSeconds`, `requestId`, `correlationId`.
  - **Defect in `platformApiClient.ts:716-734`:** `canRetryTransient()` allows automatic retries on `429` (including GETs and idempotent mutations when `retries > 0`) AND allows automatic retries on `503` for mutations whenever `idempotencyKey` is supplied (`!isSafe && !hasIdempotencyKey` only blocks non-idempotent mutations!).
  - `parseRetryAfterSeconds` accepts loose numeric strings (e.g., `"0"`, floats, hex) and converts `0` to `1`.
  - `dashboard/lib/api/dataSource.ts`, `auditManagement.ts`, `communicationsManagement.ts`, `billingManagement.ts`, and `iamManagement.ts` do not uniformly flag `isServiceUnavailable` (`503`) distinctly from generic server/network errors or preserve `reasonCode` / `requestId` / `correlationId` uniformly across banners (`AuditErrorBanner.tsx`).
- **Authoritative SA-15 Backend Contract:**
  - Emits `429` with `Retry-After`, `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (CORS-exposed).
  - Emits `503` with `Retry-After: 30` and `reasonCode: "RATE_LIMITER_UNAVAILABLE"` on Redis outage for privileged routes; `503` on disabled `POST /monitoring/sweep` and `POST /integrations/tenants/:id/reconnect`.
- **Proposed Minimal Correction:**
  - In `platformApiClient.ts`:
    1. Strictly disallow automatic retries for HTTP `429` on all requests.
    2. Strictly disallow automatic retries for all non-safe HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`) — including `503` and idempotent financial/approval/security/provisioning mutations. Keep opt-in transient retries strictly for safe `GET`/`HEAD` on `408`/`502`/`503`/`504`/`NETWORK_ERROR`.
    3. Tighten `parseRetryAfterSeconds()` to accept strict non-negative integer strings (`/^\d+$/`) and valid future HTTP-dates (`Date.parse`), returning `undefined` when missing, malformed, or past (and `0` -> `undefined` so no bogus `1s` countdown is implied). Preserve `retryAfterSeconds` only when validly derived.
  - In `dataSource.ts`: refine `getUserFriendlyPlatformError()` to distinguish `429` (temporary rate limiting, not auth expiry, retry time shown only when valid header exists), `503` / `RATE_LIMITER_UNAVAILABLE` (backend protection/service unavailable, distinct from validation errors), and preserve CSRF recovery copy.
  - In `auditManagement.ts`, `communicationsManagement.ts`, `billingManagement.ts`, `iamManagement.ts`, and `AuditErrorBanner.tsx`: expose `isServiceUnavailable` (`503`), distinguish protection/service unavailability from validation errors and auth expiry, preserve correlation/request IDs and `reasonCode`, and never invent a countdown without a valid `Retry-After`.
- **Permission Requirements:** N/A (applies to all platform API calls).
- **Tests:** 429 with integer `Retry-After`, 429 with HTTP-date `Retry-After`, 429 without header, 503 with safe JSON body, 503 without body, CSRF 403, auth 401, permission 403, mutation retry prevention (including with `idempotencyKey` and `retries: 2`), idempotency-aware uncertain outcomes.
- **Regression Risks:** Low. Existing `tests/platform-api-client.test.ts:491` tests safe `GET /overview` retry on `503` (continues to pass!).

---

### 3.4 Priority 3 — Monitoring Coverage Metadata (SA-15 `TD-SA12-005` follow-up)

- **Existing Behavior:**
  - `dashboard/lib/system-health/systemHealthManagement.ts:146-190` and `dashboard/lib/api/contracts.ts:2173-2177` only keep `sampledTenantsCount`, `deliveredCount`, `failedCount` and strip the new SA-15 fields.
  - `dashboard/components/system-health/SystemHealthLiveView.tsx:521-549` shows stale copy (`"sampledTenantsCount (limit 25)"`, `"PG down throws HTTP 500"`, `"Redis KEYS scan"`).
- **Authoritative SA-15 Backend Contract** (`platform-oversight-monitoring-audit.repository.ts:750-792`):
  - `overallStatus`: `"healthy" | "degraded" | "unhealthy"`
  - `infrastructure.postgresql.status`: `"up" | "down"` (HTTP `200` on PG failure)
  - `infrastructure.redis.status`: `"up" | "degraded" | "unavailable"`, `workerHeartbeatsScanTruncated: boolean`
  - `queuesAndWorkers.workerHeartbeatsScanTruncated: boolean`
  - `notificationsSummary`: `sampledTenantsCount`, `tenantsWithSnapshotsCount`, `totalActiveTenantsCount`, `aggregationScope: "GLOBAL_SNAPSHOTS"`, `isSampled: false`, `coverageComplete: boolean`, `deliveredCount`, `failedCount`
- **Proposed Minimal Correction:**
  - Extend `systemMonitoringOverviewDtoSchema` (`.strip()`) in `systemHealthManagement.ts` and `platformSystemMonitoringSchema` in `contracts.ts` with optional SA-15 fields for safe compatibility.
  - Add pure helper `computeSnapshotCoverage(notificationsSummary)` handling complete, partial, zero active tenants (no division by zero), missing metadata (`unavailable`), and missing snapshots count without inventing counts or assuming currency.
  - Update `SystemHealthLiveView.tsx` to display `overallStatus`, `workerHeartbeatsScanTruncated`, truthful global coverage metadata (`Snapshot coverage: X of Y active tenants`, `Coverage: Z%`, `M active tenants have no recorded snapshot`), degraded PG `200` messaging, cursor `SCAN` note, and unscheduled-snapshot currency caveat.
- **Permission Requirements:** `system.operations.read`.
- **Tests:** Full coverage, partial coverage, zero active tenants, missing metadata, degraded PG/Redis state, scan truncation flag, snapshot existence ≠ freshness.
- **Regression Risks:** Low.

---

### 3.5 Priority 4 — `SA14-CONTRACT-001` / `SA-GAP-005` Oversight Response Mapping

- **Verified Root Cause:**
  - **`mapOversightResponseWithCompat()` resides in `backend/src/modules/platform/platform.dto-mapper.ts:177-206`**, NOT in `dashboard/`!
  - Backend repositories emit `studentsCount`, `admissionApplicationsCount`, `academicSessionsCount`, `academicClassesCount`, `assessmentsCount`.
  - Backend mapper checks `activeStudents`, `totalStudents`, `enrolledStudents`, `totalClasses`, `examPeriodsCount`, `snapshotAt`, `lastReportedAt`, `asOf` → evaluates `isReporting: false`.
- **Repository Boundary Decision (CRITICAL):**
  - Because `backend/` is **strictly read-only** in SA-16, we **cannot** modify `backend/src/modules/platform/platform.dto-mapper.ts`. Per Section 18: *"If a task requires backend changes, stop that task and document it. Do not modify the backend."*
  - `SA14-CONTRACT-001` / `SA-GAP-005` therefore remains **OPEN at the backend layer**.
- **Dashboard-Side Honest Correction (Non-Breaking, Zero-Fabrication):**
  - Currently `dataGovernanceManagement.ts` coerces missing `r.isReporting` via `Boolean(r.isReporting)` (conflating missing/null with `false`), and `OversightDomainLiveView.tsx` renders `false (unreliable)` even when canonical counts are positive.
  - Add one shared pure helper `deriveOversightReportingStatus(entry, options)` in `dashboard/lib/data-governance/dataGovernanceManagement.ts` consumed by `OversightDomainLiveView.tsx` (`/student-oversight`, `/academic-oversight`, `/examination-governance`) and `DataGovernanceLiveView.tsx`:
    - Preserves raw `backendIsReporting: boolean | null` (no coercion of missing/null to `false`).
    - Inspects canonical backend fields (`studentsCount`, `admissionApplicationsCount`, `academicSessionsCount`, `academicClassesCount`, `assessmentsCount`) — never fabricated!
    - Distinguishes: `reporting` (positive canonical count), `zero_or_no_snapshot` (numeric `0`, since `TD-SA12-008` defaults missing rows to `0`), `missing_fields` (`null`/absent counts), and `degraded` (backend degraded/unavailable state).
    - Preserves strict `.strip()` Zero-PII schemas (rejects/strips student names, emails, personal identifiers).
  - Analytics page (`/analytics`) was verified not to call `/oversight/*` or `mapOversightResponseWithCompat`.
- **Permission Requirements:** `oversight.students.read`, `oversight.academics.read`, `governance.examinations.read`, `organizations.read`.
- **Tests:** Positive student/class/assessment counts, zero counts, missing fields, null values, incomplete snapshot, degraded state, legacy compatibility flag, Zero-PII stripping.
- **Regression Risks:** Low. Explicitly documents backend `SA14-CONTRACT-001` as still open.

---

### 3.6 Priority 5 — Quick Find Billing Route Completeness (`SA14-NAV-001`)

- **Exact Diff Verified (`Sidebar.tsx` vs `TopBar.tsx`):**
  All 7 missing routes exist on disk and are registered in `PLATFORM_ROUTE_POLICIES` (`dashboard/lib/iam/rbac.ts:252-285`):
  1. `/subscriptions/adjustments` — `Adjustments` (`billing.subscriptions.read`)
  2. `/subscriptions/credit-notes` — `Credit Notes` (`billing.subscriptions.read`)
  3. `/subscriptions/dunning` — `Dunning` (`billing.subscriptions.read`)
  4. `/subscriptions/exceptions` — `Billing Exceptions` (`operations.exceptions.read`)
  5. `/subscriptions/reconciliation` — `Reconciliation` (`billing.subscriptions.read`)
  6. `/subscriptions/refunds` — `Refunds` (`billing.subscriptions.read`)
  7. `/subscriptions/webhooks` — `Billing Webhooks` (`billing.subscriptions.read`)
- **Proposed Minimal Correction:**
  - Create a single shared route metadata list in `dashboard/lib/chrome/platformChromeHelpers.ts` (or dedicated helper `platformQuickFind.ts`) reusing canonical route labels/paths, consumed by `TopBar.tsx` (zero duplicates, permission-filtered via `evaluatePlatformRouteAccess`).
  - Also correct stale JSDoc in `dashboard/lib/iam/rbac.ts:172` (`"all 28 Super Admin Console routes"` → actual `38` route policy entries; `SA14-DOC-001`).
- **Permission Requirements:** Exact existing `PLATFORM_ROUTE_POLICIES` rules (no changes).
- **Tests:** All 33 Sidebar routes reachable and present in Quick Find, all 7 billing routes searchable, zero duplicate hrefs, unauthorized operators cannot see restricted destinations.
- **Regression Risks:** Low.

---

### 3.7 Priority 6 — Production Fixture & Mock Dependency Hygiene (`SA14-HYG-002`)

- **Static Import Graph Verified (Python AST/regex scan across `app/`, `components/`, `lib/`, `hooks/`):**
  - **16 fixture/store modules** are statically reachable from `app/layout.tsx` through **two main roots**:
    1. `app/layout.tsx` → `AppShell.tsx` → `Sidebar.tsx` → `hooks/usePlatformChromeMetrics.ts` → `lib/api/platformService.ts` → **`platform-store.ts`** + `academic-oversight-fixtures.ts` + `examination-governance-fixtures.ts` + `student-oversight-fixtures.ts` (pulls ALL 13+ store fixtures into every page using `platformService`!).
    2. `app/layout.tsx` → `AppShell.tsx` → `PlatformStoreContext.tsx` → **`platform-store.ts`** (pulls all 13+ store fixtures unconditionally!).
  - Additionally, `lib/iam/fixtures.ts` (contains `ENHANCED_PLATFORM_USERS` mock operator records alongside canonical catalog re-exports) is statically imported by `lib/auth/platformAuthFlowService.ts` and `lib/auth/platformDemoAccounts.ts`.
  - No `index.ts` barrel files re-export fixture modules.
  - All 3 `*LiveView.tsx` checks showed ZERO direct `usePlatformStore` usage in `*LiveView.tsx` — only `Sidebar.tsx` and `TopBar.tsx` (in API mode they pass `null`/`undefined` and ignore store data!).
  - Dual-mode `app/**/page.tsx` files statically import mock workspaces even when `process.env.NODE_ENV === 'production' || getPlatformDataSourceMode() === 'api'`.
- **Proposed Minimal Correction (Bundle Isolation Without Rewriting Architecture or Deleting Components):**
  1. In `lib/api/platformService.ts`: replace static top-level imports of `platformStore` and `INITIAL_*_OVERSIGHT_DATA` with dev-only lazy `dynamic import()` inside the `mock:` callbacks guarded by `if (process.env.NODE_ENV === 'production') throw new PlatformApiError(...)` (Wait: note `executePlatformAdapter` in production already refuses mock mode; making `mock` async lazy-load behind `process.env.NODE_ENV !== 'production'` lets Turbopack/webpack tree-shake them completely out of production bundles while preserving dev demo mode & existing unit tests!).
  2. In `components/providers/PlatformStoreContext.tsx`: split out a tiny production/API-safe toast-only provider value so `AppShell.tsx` does **not** statically pull `platform-store.ts` into the production root bundle when `process.env.NODE_ENV === 'production'` (while keeping `PlatformStoreProvider` loading `platform-store.ts` in non-production / dev demo / tests!).
  3. In `lib/auth/platformAuthFlowService.ts`: read canonical roles from `@/lib/iam/canonicalCatalog` directly (`CANONICAL_PLATFORM_ROLES`) instead of `@/lib/iam/fixtures` so `ENHANCED_PLATFORM_USERS` is not pulled into every live view via `PlatformAuthContext`.
  4. In `platformChromeHelpers` / `Sidebar.tsx` / `TopBar.tsx`: keep safe read-only fallback when store is unloaded in production/API mode (already ignores store data when `isApiMode === true`).
  5. Verify production build output (`next build`) by inspecting `.next/static/chunks/` for mock fixture identifiers (`ENHANCED_PLATFORM_USERS`, `INITIAL_STUDENT_OVERSIGHT_DATA`, `alexander.s@saas-platform.internal`, etc.) and honestly document any remaining fixture references from dual-mode `page.tsx` files.
- **Tests:** Static dependency check test proving `platformService.ts`, `PlatformStoreContext.tsx` (prod branch), and `platformAuthFlowService.ts` don't pull fixture modules into production dependency path; API-mode no-fallback test; production-mode cannot enable mock/demo override test; explicit dev demo mode preserved test.
- **Regression Risks:** Medium — test carefully with full `npm test` (including `p03`, `platform-store`, `platform-auth`, `platform-sa*`) and `npm run build`!

---

### 3.8 Priority 7 — Organization Detail Hydration Investigation (`SA13-HYG-001` / `SA14-HYG-004`)

- **Suspects Found in Source:**
  - `OrganizationDetailsClient.tsx:304` uses `Math.random()` inside an `onClick` handler in mock mode (event handler, NOT render — unlikely to cause SSR mismatch, and unreachable in production API mode!).
  - `OrganizationDetailsLiveView.tsx:396,2413,2422,2431` uses ambient `.toLocaleString()`.
  - `lib/utils/formatters.ts:29-49` uses `Intl.DateTimeFormat('en-US', ...)` without explicit `timeZone: 'UTC'` when formatting dates/times (potential server-vs-browser TZ mismatch if rendered with server-prefetched data!).
  - `app/organizations/[organizationId]/page.tsx` uses `<Suspense>` wrapping async `params` under Next.js 16 `cacheComponents: true` + `partialPrefetching: true`.
- **Plan:** First build and start the production dashboard (`npm run build && npx next start`), navigate to `/organizations/<uuid>` directly, via client-side navigation, and on refresh, capturing browser console/page errors to **reproduce** `#418` before editing. Only apply the smallest fix for the exact reproduced mismatch (never `suppressHydrationWarning`). If unreproducible, record full evidence and make zero speculative changes.

---

### 3.9 Priority 8 — Plan Fallback Display Safety (`SA-GAP-006`)

- **Open Backend Defects (Strictly Read-Only — NOT Modified):**
  - `backend/src/modules/platform/platform-oversight-monitoring-audit.repository.ts:1271` (`planId: o.planId ?? "plan_starter"`)
  - `backend/src/modules/platform/platform-provisioning-approvals-exceptions.repository.ts:2131` (`profile?.planId ?? "plan_starter"`)
  - `backend/src/modules/rbac/rbac.repository.ts:739,923,1110,1424`
  - `backend/src/modules/organization/organization.repository.ts:3838`
- **Dashboard Defects Found:**
  1. `dashboard/lib/api/tenantContractAdapter.ts:191`: `subscriptionPlan: (plan?.tier || org.planId || "starter").toUpperCase()` fabricates `"STARTER"` when plan metadata is missing.
  2. `dashboard/lib/organizations/organizationCreationMapper.ts:765`: `const planId = input.planId.trim() || 'plan_starter';` fabricates `'plan_starter'` when `input.planId` is empty.
  3. `dashboard/components/data-governance/DataGovernanceLiveView.tsx:1207,1282`: displays raw `t.planId || '—'` without clearly marking `plan_starter` as potentially backend-fabricated (`SA-GAP-006`) or distinguishing missing plan metadata.
  4. Verify `OrganizationSubscriptionLiveView.tsx`, `SubscriptionDetailLiveView.tsx`, and `SubscriptionActionsPanels.tsx` keep plan mutation actions disabled when authoritative subscription/plan metadata is absent and never fabricate `plan_starter`.
- **Proposed Minimal Correction:**
  - Create/update safe plan display helpers so missing/null plan metadata renders `"Unavailable / Not assigned"` (never `"starter"` or `"plan_starter"`), distinguish no subscription from missing plan metadata, flag `plan_starter` returned by `/oversight/tenants` with an honest `SA-GAP-006` caveat, and keep `tenantContractAdapter.ts` / `organizationCreationMapper.ts` free of fabricated starter fallbacks.
- **Tests:** Null plan, empty/missing plan, valid plan, no subscription vs missing plan metadata, `/oversight/tenants` `plan_starter` caveat, mutation disabled check when plan metadata is absent.
- **Regression Risks:** Check `tests/p07CrossAppIntegrationAndReadiness.test.ts` and `tests/organization-creation-idempotency-status.test.ts` for any expectations on the old fallback string before updating.

---

### 3.10 Additional SA-15 Contract & Security Verification (Section 13)

| SA-15 Contract Change | Dashboard Status Checked | Finding |
| --- | --- | --- |
| `GET /audit/export` read-only + `POST /audit/exports` | Migrated in Priority 0 | Updating in SA-16 |
| `POST /notices/:id/acknowledge` permission (`communications.notices.manage`) | Priority 1 | Updating in SA-16 |
| `GET /monitoring/health` coverage metadata + degraded `200` | Priority 3 | Updating in SA-16 |
| `429` + `Retry-After` + fail-closed `503` | Priority 2 | Updating in SA-16 |
| `PUT /settings/:key` redacted response + `400`/`403`/`422` | `settingsManagement.ts` matches 4 keys + redacts via `sanitizeAuditMetadata` | Compatible; verify error UX in `PlatformSettingsLiveView` |
| `POST /integrations/tenants/:id/reconnect` (`503`) | Withheld in `platformIntegrationsApi.ts` | Compatible; keep withheld |
| `POST /integrations/tenants/:id/health-check` (`latencyMs: null`, `UNKNOWN`) | `integrationsManagement.ts` allows nullable `latencyMs` & `UNKNOWN` | Compatible (double-check schema during verification) |
| `POST /monitoring/sweep` disabled (`503`) | Withheld in `platformSystemHealthApi.ts` | Update stale copy in `CommunicationsLiveView.tsx:831` & `SystemHealthLiveView.tsx` |
| Audit redaction allowlist (IP/UA omitted) | `AuditLogsLiveView`, `platformIamApi` (`optional()`), `auditManagement` strips IP/UA; `OperatorDetailLiveModal:899` reads auth sessions (`/users/:userId`), not audit history; `PlatformActiveSessionsPanel` reads `/auth/sessions` | Compatible |
| `GET /support/tickets/:id/inspect` (`TD-SA09-002`/`001`) | Dashboard sends explicit `?permission=organization.view` | Compatible (existing SA-09 error banner handles `403`) |
| `GET /system/status` (`security: []`, 6 static keys) | `platformSystemHealthApi.getStaticSystemStatus` expects exact 6 keys | Compatible |

---

## 4. Baseline Static Check Results

Baseline checks executed prior to edits:
- TypeScript: pending check (`npx tsc --noEmit` run alongside this audit document)
- Full test suite: SA-14 verified `929/929` passing; will re-run full suite after SA-16 edits.
