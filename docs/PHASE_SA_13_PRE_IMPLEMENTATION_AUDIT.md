# Phase SA-13 — Pre-Implementation Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-13 — Final Super Admin Integration Acceptance & End-to-End Verification  
**Priority:** P1  
**Audit Date:** 2026-12-31  
**Primary Repository (Authorised for Targeted Fixes Only):** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Strictly Read-Only Repositories:** `backend/`, `frontend/`  

---

## 1. Repository Baseline Snapshot (Before SA-13)

| Repository | Branch | HEAD Commit | Staged | Modified Tracked | Untracked (`-uall`) | Policy |
| --- | --- | --- | ---: | ---: | ---: | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | 0 | 81 | 98 | Targeted fixes only |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | 0 | 19 | 35 | **STRICTLY READ-ONLY** |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | 0 | 0 | 0 | **STRICTLY READ-ONLY** |

Full pre-SA-13 file lists are recorded outside the repositories in the conversation scratch baseline (`/Users/mac/.gemini/antigravity/brain/fe4af4b8-5e72-4de7-b21e-5b628196b935/scratch/git_baseline_before.txt`).

---

## 2. Active Local Environment & Configuration (Non-Secret)

### Running Local Listeners (To Be Preserved Untouched)
- `node` PID `40469` — `*:4000` (`http://127.0.0.1:4000/api/platform/v1/system/status` → `HTTP 200`)
- `node` PID `49254` — `*:3001` (`http://localhost:3001/api/platform/v1/system/status` → `HTTP 200`)
- `node` PID `20815` — `*:3000` (Tenant frontend dev server; untouched)
- Docker `sms-postgres` — `127.0.0.1:55432->5432/tcp` (healthy)
- Docker `sms-redis` — `127.0.0.1:6380->6379/tcp` (healthy)
- Local non-Docker `postgres` on `127.0.0.1:5434` and `redis-ser` on `127.0.0.1:6379` (untouched)

### Dashboard Configuration (`dashboard/.env` & `dashboard/.env.local`)
- `NEXT_PUBLIC_APP_ENV=development`
- `NEXT_PUBLIC_PLATFORM_API_URL=/api/platform/v1`
- `NEXT_PUBLIC_DATA_SOURCE=api`
- `NEXT_PUBLIC_USE_MOCK_AUTH=false`
- `PLATFORM_API_PROXY_TARGET=http://127.0.0.1:4000` (server-side only in gitignored `.env.local`)
- Production lock verified in [dataSource.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/dataSource.ts#L396-L435): `NODE_ENV === "production"` forces `api` data source and disables mock auth.

### Backend Capability Flags (`backend/.env` — Presence Only, Zero Secret Values)
- `NODE_ENV=development`, `APP_ENV=development`, `PORT=4000`, `CORS_PLATFORM_ORIGINS=http://localhost:3001`
- `EMAIL_PROVIDER=dev` (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` empty)
- `CLAMAV_ENABLED=false`, `STORAGE_ENABLED=true`, `REDIS_KEY_PREFIX=sms:v1`
- `DATABASE_URL`, `DATABASE_PLATFORM_URL`, `REDIS_URL`, `FINANCE_WEBHOOK_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`, `OTEL_EXPORTER_OTLP_ENDPOINT`: `SET`
- `PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRET`, `FLUTTERWAVE_SECRET_KEY`, `FLUTTERWAVE_WEBHOOK_HASH`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`: `EMPTY_OR_UNSET`
- `ZOOM_CLIENT_ID`, `ZOOM_CLIENT_SECRET`, `GOOGLE_MEET_CLIENT_ID`, `MICROSOFT_TEAMS_CLIENT_ID`: `EMPTY_OR_UNSET`
- `SENTRY_DSN`: `EMPTY_OR_UNSET`

---

## 3. Claim-vs-Source Verification Summary (SA-00 Through SA-12)

All 13 phase documents (`SA-00` in `backend/docs/`, `SA-01` through `SA-12` in `dashboard/docs/`) were reviewed and spot-checked directly against live source code:

| Claim / Area | Verified Result | Source Evidence |
| --- | --- | --- |
| Total `app/**/page.tsx` routes | **47** routes (matches SA-00) | `find dashboard/app -name "page.tsx"` → `47` |
| Registered route policies in `lib/iam/rbac.ts` | **38** policies (all non-auth routes covered; unknown routes fail closed) | `grep -c "pattern: '" dashboard/lib/iam/rbac.ts` → `38`; `platformRbacMatrix.test.ts` covers all console routes |
| Sidebar navigation links | **33** unique `href`s, **33/33** resolve to existing `app/**/page.tsx` files | Verified via script against `dashboard/components/layout/Sidebar.tsx` |
| Single shared HTTP client | **Confirmed** — single raw `fetch()` in entire `dashboard/` codebase (`platformApiClient.ts:550`); zero `axios`/`got`/`ky`/`undici`/`XMLHttpRequest` imports | Grep across `app/`, `components/`, `hooks/`, `lib/`, `proxy.ts` |
| CSRF & tenant-header isolation | **Confirmed** — `PLATFORM_CSRF_COOKIE_NAME = "sms_platform_csrf"`, `PLATFORM_CSRF_HEADER_NAME = "X-CSRF-Token"`, `FORBIDDEN_TENANT_HEADERS` blocks `x-tenant-id`/`x-organization-id`, `credentials: "include"` | [platformApiClient.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platformApiClient.ts#L14-L20), lines `413`, `847`, `1061` |
| Canonical IAM exact parity | **100% EXACT MATCH** — **69/69** platform permissions (68 active + 1 deprecated `tenants.provisioning.simulate`), **9/9** roles with identical ranks and permission arrays, **6/6** MFA-mandatory roles | Programmatic diff between `backend/src/modules/rbac/{permission-registry,role-templates}.ts` and `dashboard/lib/iam/canonicalCatalog.ts` |
| Withheld dangerous endpoints | **Confirmed** — zero live UI invocations of `POST /monitoring/sweep`, `GET /privacy/tenants/:tenantId/support-inspect`, or `POST /integrations/tenants/:id/reconnect` | Grep across `app/`, `components/`, `hooks/`, `lib/` |
| Silent API-mode mock fallback | **None found** in `catch` blocks across `app/`, `components/`, `hooks/`, `lib/`; `AppShell` sandbox banner gated by `!isApiMode && showSandboxBanner` | Grep audit + `AppShell.tsx` |
| SA-01..SA-12 target pages API/mock gating | **44/47** pages properly live/auth/static/gated; **3 pages remain unmigrated (`SA-GAP-003`)**: `/student-oversight`, `/academic-oversight`, `/examination-governance` | Direct read of `app/{student-oversight,academic-oversight,examination-governance}/page.tsx` |
| `SA-GAP-005` (`isReporting: false`) | **CONFIRMED OPEN (Backend)** — `mapOversightResponseWithCompat()` checks `activeStudents`/`totalStudents`/`enrolledStudents`/`totalClasses`/`examPeriodsCount`/`snapshotAt`/`lastReportedAt`/`asOf`, missing actual repo fields `studentsCount`/`admissionApplicationsCount`/`academicSessionsCount`/`academicClassesCount`/`assessmentsCount` | [platform.dto-mapper.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/modules/platform/platform.dto-mapper.ts#L176-L206) |
| `SA-GAP-006` (`"plan_starter"` fallback) | **CONFIRMED OPEN (Backend)** — `getTenantOversightSummary()` returns `planId: o.planId ?? "plan_starter"` | [platform-oversight-monitoring-audit.repository.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/modules/platform/platform-oversight-monitoring-audit.repository.ts#L777) |
| `TD-SA03-001` (campus quota fallback) | **CONFIRMED OPEN (Backend)** — `const planId = profile?.planId ?? "plan_starter";` | [platform-provisioning-approvals-exceptions.repository.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/modules/platform/platform-provisioning-approvals-exceptions.repository.ts#L2131) |
| `TD-SA05-003` (break-glass governance-only) | **CONFIRMED OPEN (Backend)** — zero runtime auth/RBAC middleware references `platform_break_glass` or `breakGlass` | Grep across `backend/src/` |
| `TD-SA05-007` (no admin MFA reset) | **CONFIRMED OPEN (Backend)** — zero admin MFA-reset endpoints in `auth/` or `platform/` | Grep across `backend/src/modules/{auth,platform}/` |
| `TD-SA09-001` (omitted `?permission=` bug) | **CONFIRMED OPEN (Backend)** — defaults to unregistered `"organizations.view"` instead of `"organization.view"` | [platform.controller.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/modules/platform/platform.controller.ts#L1458), [permission-registry.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/modules/rbac/permission-registry.ts#L2099) |
| **`TD-SA09-002` (High-Priority Security Defect)** | **CONFIRMED OPEN (Backend)** — `inspectTenantUnderTicketGrant()` matches any active grant for `(actor.userId, ticket.tenantId)` without verifying `grant.ticketReference === ticket.ticketNumber` or `grant.id === ticket.supportAccessGrantId` | [platform-support.repository.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/modules/platform/platform-support.repository.ts#L624-L649) |
| `TD-SA10-001` (audit export GET write + ignored filters + cap 200) | **CONFIRMED OPEN (Backend)** — `exportAuditLogsCsv` omits `actorType`/`outcome` in SQL and hard-limits `.limit(200)` | [platform-oversight-monitoring-audit.repository.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/modules/platform/platform-oversight-monitoring-audit.repository.ts#L102-L151) |
| `TD-SA10-004` (backend audit redaction gap) | **CONFIRMED OPEN (Backend)** — `SENSITIVE_KEY_PATTERNS` (used by `redactSensitiveValue()` for audit metadata) omits `email`, `phone`, `address`, `dob`, `sessionid`, `requestbody`, `responsebody`, `headers`, `credential` (even though Pino redaction lists several of them); `/audit/logs` returns raw `ipAddress` & `userAgent` | [redaction.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/common/utils/redaction.ts#L180-L254), [platform-oversight-monitoring-audit.repository.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/modules/platform/platform-oversight-monitoring-audit.repository.ts#L86-L97) |
| `TD-SA12-001` (privacy escalation GET side effect) | **CONFIRMED OPEN (Backend)** — `syncEscalationsFromTenantIncidentsTx()` runs inside `listEscalations()` GET | [privacy-platform.repository.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/modules/privacy/privacy-platform.repository.ts#L738) and `:794` |
| `TD-SA12-007` (`POST /monitoring/sweep` hidden permissions & cross-domain side effects) | **CONFIRMED OPEN (Backend)** — route checks `system.workers.manage`; service enforces 3 additional billing permissions (`billing.subscriptions.manage`, `billing.payments.manage`, `billing.refunds.approve`) and executes financial/payment/refund recovery | [platform.routes.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/modules/platform/platform.routes.ts#L1241-L1244), [platform.service.ts](file:///Users/mac/Documents/projects/react/sms/backend/src/modules/platform/platform.service.ts#L1100) |
| `TD-SA12-008` (unscheduled tenant usage snapshots) | **CONFIRMED OPEN (Backend)** — `refreshTenantUsageSnapshot()` has zero runtime callers in `backend/src/` | Grep across `backend/src/` |

---

## 4. Findings Requiring Targeted SA-13 Dashboard Action

### 4.1 `SA-GAP-003` — Three Unmigrated Standalone Oversight Pages
- [app/student-oversight/page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/student-oversight/page.tsx#L67-L80) → calls legacy `platformService.getStudentOversight()`
- [app/academic-oversight/page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/academic-oversight/page.tsx#L69-L82) → calls legacy `platformService.getAcademicOversight()`
- [app/examination-governance/page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/examination-governance/page.tsx#L71-L84) → calls legacy `platformService.getExaminationGovernance()`

All three are guaranteed to fail with `502 INVALID_RESPONSE` in API/production mode because the backend returns Zero-PII `{ zeroPii: true, totals, perTenant }` payloads.

**Sufficiency Decision:** The existing SA-12 Zero-PII APIs (`platformDataGovernanceApi.getOversightStudents`, `getOversightAcademics`, `getOversightExaminations`) and permissions (`oversight.students.read`, `oversight.academics.read`, `governance.examinations.read`) **are sufficient** to render honest, safe, Zero-PII aggregate oversight workspaces in API/production mode — covering paginated aggregate totals, per-tenant aggregate counts, formula-safe loaded-page CSV export (for `*.export` holders using shared `lib/utils/csv-export.ts`), error/401/403/empty/loading states, and explicit disclosure of unsupported detailed sub-views (admissions funnels, campus capacity, transfers, timetables, curriculum, CBT/question banks, grading pipelines), `SA-GAP-005` (`isReporting: false`), and `TD-SA12-008` (unscheduled usage snapshots). Legacy mock views will remain hard-gated strictly to `process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`, preserving all 3 existing mock unit test suites.

### 4.2 `SA-GAP-011` — Remaining Route-Policy Review in `lib/iam/rbac.ts`
- **`/support` (`dashboard/lib/iam/rbac.ts:346-356`):** Still includes 3 legacy non-support permission keys (`organizations.update`, `tenants.campuses.manage`, `platform.settings.update`) that do not authorize `GET /api/platform/v1/support/tickets` (`support.tickets.read`) or `GET /rbac/support-access`. All 8 roles legitimately accessing `/support` (`platform_owner`, `super_admin`, `operations_manager`, `platform_operator`, `technical_operator`, `support_lead`, `compliance_auditor`, `readonly_auditor`) already hold `support.tickets.read`. Removing the 3 stale keys is a safe, strictly least-privilege targeted fix with zero regression to existing roles or tests.
- **`/subscriptions/payments`:** Intentionally tighter (`billing.subscriptions.read` AND `billing.payments.manage`) than backend GET (`billing.subscriptions.read`); explicitly asserted in 3 existing tests (`billingPermissions.ts:8-17`, `billing-foundation-integration.test.ts:949-950`, `billing-operations-monitoring.test.ts:1127-1128`, `platformRbacMatrix.test.ts:130,157`). **Preserve** — document as deliberate defense-in-depth restriction pending product review.
- **`/subscriptions/discounts`:** Intentionally tighter (`billing.discounts.manage` vs backend GET `billing.subscriptions.read`); explicitly asserted in `platformRbacMatrix.test.ts:129, 158, 222`. **Preserve** — document pending product review.
- **`/analytics` & `/subscriptions/analytics`:** Route policy slightly tighter than backend `GET /analytics` (`platform.overview.read`); `PlatformAnalyticsLiveView` independently enforces `platform.overview.read`. **Preserve** — do not silently broaden route access without product sign-off.
- **`/communications`, `/integrations`, `/data-governance`:** Already aligned in SA-11 / SA-12.

### 4.3 `SA-GAP-016` — External Playwright Control-Server Specs
- `dashboard/e2e/platform-api-client.spec.ts` (2 tests) and `dashboard/e2e/platform-auth.spec.ts` (9 tests) skip automatically unless `E2E_CONTROL_URL` and `E2E_CONTROL_TOKEN` are set (`playwright.config.ts`). The Phase 85F/86 control server is not checked into the repository. These 11 pre-existing Playwright specs must be explicitly reported as **SKIPPED**, never as passing.
- SA-13 will execute an isolated live end-to-end verification script against a temporary PostgreSQL database and isolated Redis DB covering representative workflows across all 15 module groups (never calling `POST /monitoring/sweep`, never touching `sms_dev` or Redis DB0, preserving all active listeners).

---

## 5. Cross-Application Consistency Snapshot (`backend/` ↔ `dashboard/` ↔ `frontend/`)

- **API Namespace Separation:** Platform (`dashboard/` → `/api/platform/v1`) vs Tenant (`frontend/` → `/api/v1`) — zero `/api/v1` calls exist in `dashboard/` runtime code.
- **Session / Cookie Separation:** Platform uses `sms_platform_session`, `sms_platform_refresh`, `sms_platform_csrf`, `sms_platform_session_active`; Tenant uses `sms_session`, `sms_session_active` (`frontend/proxy.ts`).
- **Tenant Header Separation:** `dashboard/lib/api/platformApiClient.ts` actively rejects `X-Tenant-ID` and `X-Organization-ID`; `frontend/lib/api/apiClient.ts:170` attaches `X-Tenant-ID`.
- **Identifier Convention:** Backend platform APIs mix `organizationId` (e.g., `/organizations/:organizationId`) and `tenantId` (e.g., `/tenants/:tenantId`, `/subscriptions/:tenantId`, `/privacy/tenants/:tenantId/*`) for the same PostgreSQL `organizations.id` UUIDv7. `dashboard/` maps these explicitly per contract and treats them consistently as organization/tenant UUIDs.
- **Role Name Overlap (Non-Exploitable, Documented):** `super_admin` exists in both `TENANT_ROLE_TEMPLATES` (`role-templates.ts:141`, `"Super Administrator & Principal"`) and `PLATFORM_ROLE_TEMPLATES` (`role-templates.ts:3844`). Cryptographically isolated by separate auth pools, JWT secrets, cookies, and API namespaces.
- **Tenant-Side Debt (Out of Super Admin Scope):** `SA-GAP-014` (tenant `/api/v1/*` lacks CSRF middleware & staging `secure` flag check in `cookies.ts`) and `SA-GAP-015` (tenant OpenAPI drift) remain strictly Tenant Dashboard pre-integration work.

---

## 6. SA-13 Audit Conclusion & Authorized Plan

Pre-implementation audit is **complete**. Authorized minimal dashboard-only changes:
1. Integrate `/student-oversight`, `/academic-oversight`, and `/examination-governance` in API/production mode using existing shared `platformDataGovernanceApi` Zero-PII aggregate endpoints (`SA-GAP-003`), keeping mock views strictly dev-only.
2. Remove the 3 stale non-support keys (`organizations.update`, `tenants.campuses.manage`, `platform.settings.update`) from `/support` in `dashboard/lib/iam/rbac.ts` (`SA-GAP-011`).
3. Add focused SA-13 unit tests (`dashboard/tests/platform-sa13-acceptance.test.ts`) verifying the 3 oversight Zero-PII live views, `/support` policy tightening, and SA-13 security/isolation invariants.
4. Run full `tsc --noEmit`, `npm test`, `npm run lint`, targeted ESLint, and `npm run build`.
5. Run isolated live backend + headless Chrome Playwright verification across representative workflows in all 15 module groups (temporary PG DB + isolated Redis DB + separate ports; zero `POST /monitoring/sweep`; full cleanup).
6. Produce `dashboard/docs/PHASE_SA_13_CONSOLIDATED_TECHNICAL_DEBT_REGISTER.md` and `dashboard/docs/PHASE_SA_13_COMPLETION_REPORT.md` with honest final readiness classification.
