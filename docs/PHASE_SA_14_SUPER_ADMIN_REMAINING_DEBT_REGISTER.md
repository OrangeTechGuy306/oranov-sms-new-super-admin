# Phase SA-14 — Super Admin Remaining Technical Debt & New Defects Register

**Project:** Joey SaaS School Management System  
**Phase:** SA-14 — Super Admin Orphaned Pages, API Endpoint Coverage & 100% Integration Gap Audit  
**Execution Mode:** Audit Only — Zero Application Code Changes  
**Audit Date:** 2026-12-31  
**Total Carried-Forward Items:** **`66`** (`TD-SA03-001` – `TD-SA12-008`) + **`1`** SA-13 hygiene item (`SA13-HYG-001`) + **`12`** new SA-14 findings (`SA14-*`) = **`79`** tracked items (plus Tenant-scope `SA-GAP-014`/`015` tracked for Tenant Integration)

---

## 1. Independent SA-14 Verification of Priority Carried-Forward Defects

Every priority item mandated for SA-14 verification was re-checked directly against live source code (not accepted solely from SA-13 docs):

| ID | SA-14 Independent Verification Result | Exact Source Evidence |
| --- | --- | --- |
| **`TD-SA09-002`** | **CONFIRMED OPEN — HARD PRODUCTION BLOCKER (P0)** | `backend/src/modules/platform/platform-support.repository.ts:624-649` calls `verifyAndConsumeSupportAccess({ supportUserId, targetTenantId: ticket.tenantId, requiredPermission, campusId })` with **zero** check that `grant.ticketReference === ticket.ticketNumber` or `grant.id === ticket.supportAccessGrantId`. |
| **`TD-SA09-001`** | **CONFIRMED OPEN (P0/P1)** | `backend/src/modules/platform/platform.controller.ts:1458` defaults omitted `?permission=` to unregistered `"organizations.view"`. |
| **`TD-SA10-004`** | **CONFIRMED OPEN — PRIVACY BLOCKER (P1)** | `backend/src/common/utils/redaction.ts:180-254` omits `email`, `phone`, `address`, `dob`, `sessionid`, `requestbody`, `responsebody`, `headers`, `credential`; `platform-oversight-monitoring-audit.repository.ts:86-97` spreads raw `...row` returning `ipAddress` & `userAgent`. |
| **`TD-SA10-001`** | **CONFIRMED OPEN — COMPLIANCE BLOCKER (P1)** | `platform.controller.ts:1700-1709` parses `listAuditLogsQuerySchema`, passes to `exportAuditLogsCsv` (`platform-oversight-monitoring-audit.repository.ts:102-151`) which drops `actorType`/`outcome` in SQL, caps `.limit(200)`, and inserts `platform_audit_exports` + audit rows on `GET`. |
| **`TD-SA11-003`** | **CONFIRMED OPEN — SECURITY BLOCKER (P1)** | `platform-oversight-monitoring-audit.repository.ts:545-620` upserts arbitrary `key` and unvalidated JSON `value` with no per-key schema validation or migration-marker (`0162`) lock. |
| **`TD-SA11-005`** | **CONFIRMED OPEN — SECURITY BLOCKER (P1)** | `platform-notices-integrations.repository.ts:700, 989-1014` overwrites `connectionStatus: "CONNECTED"`, `oauthStatus: "AUTHORIZED"`, `healthStatus: "HEALTHY"` without OAuth/external check; `publishSafeTenantProviderStates()` (`line 613`) has **0 runtime callers**. |
| **`TD-SA12-005`** | **CONFIRMED OPEN — OPS/SCALE BLOCKER (P1)** | `platform-oversight-monitoring-audit.repository.ts:307-357` runs blocking `this.redis.client.keys(heartbeatPattern)` and caps `activeTenants` at `.limit(25)` while summing `platformTenantUsageSnapshots` globally. |
| **`TD-SA12-007`** | **CONFIRMED OPEN — WITHHELD (P1)** | `platform.routes.ts:1240-1242` checks only `system.workers.manage`, while `platform.service.ts:1070-1140` enforces `MANUAL_FINANCIAL_SWEEP_REQUIRED_PERMISSIONS` (3 extra billing perms) and executes cross-domain financial/email/refund recovery. |
| **`TD-SA12-008`** | **CONFIRMED OPEN (P2)** | `refreshTenantUsageSnapshot()` (`platform-oversight-monitoring-audit.repository.ts:656`) has **0 callers** anywhere in `backend/src/`. |
| **`TD-SA05-008` / `SA-GAP-017`** | **CONFIRMED OPEN — ABUSE BLOCKER (P1)** | `rg` across `platform.routes.ts`, `rbac.routes.ts`, `organization.routes.ts`, `privacy.routes.ts` confirmed rate limiting exists ONLY on `/auth/*`, public org invite verify/accept, tenant privacy sensitive actions, and public billing webhooks — **0** general limiter on non-auth `/api/platform/v1/*`. |
| **`SA-GAP-005`** | **CONFIRMED OPEN — ROOT CAUSE REFINED (`SA14-CONTRACT-001`, P2)** | `platform.dto-mapper.ts:188-196` checks `activeStudents`/`totalStudents`/`enrolledStudents`/`totalClasses`/`examPeriodsCount`/`snapshotAt`/`lastReportedAt`/`asOf`, whereas `platform-oversight-monitoring-audit.repository.ts:808-815, 841-847, 1161-1165` returns `studentsCount`/`academicClassesCount`/`assessmentsCount`. It evaluates `false` due to field-name mismatch rather than hardcoding! |
| **`SA-GAP-006`** | **CONFIRMED OPEN (P2)** | `platform-oversight-monitoring-audit.repository.ts:777` falls back to `planId: o.planId ?? "plan_starter"`. |
| **`TD-SA05-003`** | **CONFIRMED OPEN — CONDITIONAL BLOCKER (P1)** | `rg` across `common/middleware/`, `modules/auth/`, `modules/rbac/` found **0** runtime consumers of `platformBreakGlass`! |
| **`TD-SA11-006`** | **CONFIRMED OPEN (P2)** | `platformApiClients` referenced only in `platform-notices-integrations.repository.ts` (**0** runtime auth middleware consumers). |
| **`SA-GAP-014`** | **CONFIRMED OPEN — TENANT SCOPE (P1 for Tenant Phase)** | `backend/src/routes/platform.routes.ts:45` mounts `createPlatformCsrfMiddleware`; `tenant.routes.ts` has **0** CSRF middleware mounts; `cookies.ts:53-55` scopes staging `secure` flag hardening to `platform` pool. |
| **`SA-GAP-015`** | **OPEN — TENANT SCOPE (P2 for Tenant Phase)** | Tenant OpenAPI drift (289 ops / 3 mismatches) remains outside SA scope; track in Tenant Dashboard Phase 0. |

---

## 2. New Findings Discovered in SA-14 (`12` Items) & Carried-Forward `SA13-HYG-001`

| ID | Severity | Area | Description & Evidence | Recommended Phase | Blocker? |
| --- | :---: | --- | --- | --- | :---: |
| **`SA14-NAV-001`** | **P2** | Dashboard UX | `TopBar.tsx` Quick Find (`PLATFORM_MODULES`) has `26` items vs `33` in `Sidebar.tsx`. Missing: `/subscriptions/webhooks`, `/reconciliation`, `/refunds`, `/adjustments`, `/credit-notes`, `/dunning`, `/exceptions`. | **SA-16** | No |
| **`SA14-HYG-002`** | **P2** | Dashboard Hygiene | `152 / 261` components are strictly mock-only (`+ 5` mock-branch `usePlatformStore` components = **`157 / 261` = `60.2%`**); `21` dual-mode `page.tsx` files retain mock branches; `PlatformStoreProvider` mounted unconditionally in `AppShell.tsx` bundles `INITIAL_*` fixtures into production JS. | **SA-17** | No |
| **`SA14-CONTRACT-001`** | **P2** | Backend DTO | Exact root cause of `SA-GAP-005`: `mapOversightResponseWithCompat()` (`platform.dto-mapper.ts:188-196`) checks mismatched property names vs repo output (`studentsCount`, `academicClassesCount`, `assessmentsCount`). | **SA-16** *(or Backend Batch B)* | No |
| **`SA14-AUTH-001`** | **P2** | Backend+UI Policy | `POST /api/platform/v1/auth/accounts/:pool/:userId/{activate,suspend,reactivate,disable,unlock}` supports `pool=tenant` as well as `pool=platform`, but `platform-auth-api.ts:73` hardcodes `/auth/accounts/platform`. Needs policy decision on cross-pool tenant account controls. | **SA-18** *(decision + opt. UI)* | No |
| **`SA14-AUTH-002`** | **P2** | Auth UI | `GET/POST /api/platform/v1/auth/verify-email` and `POST /auth/resend-verification` lack `/verify-email` page & wrapper. `POST /auth/mfa/disable` lacks UI for the 3 optional-MFA roles (`support_lead`, `compliance_auditor`, `readonly_auditor`). | **SA-18** | No |
| **`SA14-ROUTE-001`** | **P2** | Missing Sub-Pages | Missing deep-linkable routes for `/approvals/[approvalId]`, `/support/tickets/[ticketId]`, `/subscriptions/invoices/[invoiceId]` (and optional P3 `/payments/[id]`, `/platform-users/[userId]`, `/exceptions/[id]`, `/incidents/[id]`, `/audit-logs/[eventId]`). | **SA-18** | No |
| **`SA14-HYG-004`** | **P2** | Dashboard Hydration | `OrganizationDetailsClient.tsx:304` uses `Math.random()` inside mock branch; `OrganizationDetailsLiveView.tsx:396,2413,2422,2431` uses locale-dependent `.toLocaleString()` (prime suspect for `SA13-HYG-001` React `#418` hydration warning under Next.js 16 PPR). | **SA-16** | No |
| **`SA14-API-001`** | **P3** | API Layer Hygiene | `2` dead wrapper methods (`platformService.getAcademicsOversightAggregate`, `getExaminationsGovernanceAggregate`), `4` test-only methods, `3` mock-only oversight methods, and **`20`** duplicate endpoint-wrapper overlaps across `dashboard/lib/api/`. | **SA-17** | No |
| **`SA14-SEC-001`** | **P3** | Backend RBAC | `POST /api/platform/v1/notices/:id/acknowledge` (`platform.routes.ts:1141`) gates a state-changing `POST` with read permission `communications.notices.read`. | **SA-15** | No |
| **`SA14-SEC-002`** | **P3** | Backend Authz | `GET /api/platform/v1/system/status` (`routes/platform.routes.ts:46`) lacks `requirePlatformAuth` (returns static namespace/service/version/status only). | **SA-15** | No |
| **`SA14-DOC-001`** | **P3** | Docs / Comments | `dashboard/lib/iam/rbac.ts:172` JSDoc says `"all 28 Super Admin Console routes"` (actual = `38`). | **SA-16** | No |
| **`SA14-HYG-003`** | **P3** | Legacy Copy | `components/integrations/IntegrationConfigModal.tsx:85` retains prototype `localStorage` secret-entry copy (mock-mode-only, unreachable in API/prod mode). | **SA-17** | No |
| **`SA13-HYG-001`** | **P2** | Hydration *(from SA-13)* | Single `Minified React error #418; args[]=HTML` observed on `/organizations/<uuid>` in SA-13 headless Chrome check. Non-blocking; root cause likely SSR/client locale mismatch (`SA14-HYG-004`). | **SA-16** | No |

---

## 3. Complete Carried-Forward Technical Debt (`66` Items: `TD-SA03-001` – `TD-SA12-008`)

*(All IDs preserved verbatim from SA-13; none marked fixed. Full line-by-line backend mitigation details also reside in [PHASE_SA_13_CONSOLIDATED_TECHNICAL_DEBT_REGISTER.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_SA_13_CONSOLIDATED_TECHNICAL_DEBT_REGISTER.md).)*

### P0 — Critical Security & Data-Integrity Blockers (`1` Hard Blocker + `1` High Pairing)
- **`TD-SA09-002` (P0 — HARD PROD BLOCKER):** `inspectTenantUnderTicketGrant()` lacks ticket-to-grant binding (`grant.ticketReference === ticket.ticketNumber` / `grant.id === ticket.supportAccessGrantId`). Backend fix mandatory in **SA-15**.
- **`TD-SA09-001` (P1/High):** Omitted `?permission=` on `/support/tickets/:id/inspect` defaults to unregistered `"organizations.view"` instead of `"organization.view"`. Backend fix in **SA-15**.

### P1 — High Security, Privacy & Production-Blocker Debt (`10` Items)
- **`TD-SA05-008` (`SA-GAP-017`):** Missing Redis-backed rate limiting on non-auth `/api/platform/v1/*` routes (**Prod Blocker** → **SA-15**).
- **`TD-SA11-005`:** Fake `reconnect` & `CONNECTED`/`AUTHORIZED` status forging in integrations; `publishSafeTenantProviderStates()` uncalled (**Prod Blocker** → **SA-15**).
- **`TD-SA11-003`:** Unvalidated arbitrary `PUT /settings/:key` writes & unprotected migration markers (`0162`) (**Prod Blocker** → **SA-15**).
- **`TD-SA10-004`:** Incomplete backend `redactSensitiveValue()` + raw `ipAddress`/`userAgent` returned on `GET /audit/logs` (**Privacy/GDPR Blocker** → **SA-15**).
- **`TD-SA10-001`:** `GET /audit/export` drops `actorType`/`outcome`, caps `.limit(200)`, writes DB rows on `GET` (**Compliance Blocker** → **SA-15**).
- **`TD-SA12-005`:** Blocking Redis `KEYS` scan + 25-tenant-sample vs global-sum scope mismatch + PG throw `500` on `GET /monitoring/health` (**Scale/Ops Blocker** → **SA-15**).
- **`TD-SA12-007`:** `POST /monitoring/sweep` hides 3 billing perms + runs cross-domain financial/email side effects (currently withheld → **SA-15**).
- **`TD-SA11-001`:** Notice delivery falsely marks `EMAIL`/`IN_APP` as `DELIVERED` under `EMAIL_PROVIDER=dev` + stores raw emails (**Comms Blocker** → **SA-19**).
- **`TD-SA07-005`:** Billing outbox requeue runs under `EMAIL_PROVIDER=dev` with zero bounce/delivery telemetry (**Commercial Launch Blocker** → **SA-19**).
- **`TD-SA05-003`:** Break-glass governance-only (0 runtime auth consumers) (**Conditional Prod Blocker** if emergency elevation required → **SA-19** decision).
- **`TD-SA10-006`:** Upstream audit gaps inheriting `TD-SA09-002` + `TD-SA03-002/003`, `TD-SA04-002/004`, `TD-SA05-002` (**SA-15 / SA-20**).

### P2 — Medium Contract, State-Machine, Idempotency & Missing-API Debt (`43` Items)
- **SA-03:** `TD-SA03-001` (`plan_starter` campus quota fallback), `TD-SA03-002` (missing lifecycle event row), `TD-SA03-003` (missing upsert registration audit).
- **SA-04:** `TD-SA04-001` (`REVOKED` invite resend), `TD-SA04-002` (invite dispatch metadata/revoke audit), `TD-SA04-004` (provisioning 5xx audit), `TD-SA04-006` (invite resend idemp).
- **SA-05:** `TD-SA05-001` (`updateOperator` ignores `requireMfa`/rank), `TD-SA05-002` (break-glass expiry audit & pagination), `TD-SA05-005` (`transitionAccountStatus` state guards + advisory lock), `TD-SA05-006` (invite idemp), `TD-SA05-007` (no admin MFA/password reset).
- **SA-06:** `TD-SA06-001` (no bulk tenant entitlements `GET` / override UUIDs), `TD-SA06-002` (`plan/compare` returns `feature_id`), `TD-SA06-004` (missing pagination / `status` ignored), `TD-SA06-005` (no DB `is_system` on plans).
- **SA-07:** `TD-SA07-001` (`DELETE addons/:id` matches `addon_id`), `TD-SA07-003` (missing idemp on 7 mutations), `TD-SA07-004` (missing renewals/edit/apply/reverse/trial APIs).
- **SA-08:** `TD-SA08-001` (`approvals` rejects `category`/`search`, no `meta.total`), `TD-SA08-003` (no idemp/`If-Match` on approvals/exceptions), `TD-SA08-004` (no exception state machine/retry).
- **SA-09:** `TD-SA09-003` (tickets no `meta.total`/`search`/filters), `TD-SA09-004` (grant terminal-state guard/pagination), `TD-SA09-005` (ticket transition matrix/`escalate` perm/`FOR UPDATE`/idemp), `TD-SA09-006` (SLA validation/business hours), `TD-SA09-007` (no reply email / CS / KB / CSAT).
- **SA-10:** `TD-SA10-002` (audit logs no `meta.total`/search/sort), `TD-SA10-003` (no `GET /audit/logs/:id`), `TD-SA10-005` (disjoint audit tables / `rbac/audit-logs` caps & RLS), `TD-SA10-007` (OpenAPI & missing security/compliance/retention APIs).
- **SA-11:** `TD-SA11-002` (notice republish / `PLATFORM_OPERATORS` 0 rows / no update/archive/pagination), `TD-SA11-004` (`health-check` hardcoded `latencyMs: 5`), `TD-SA11-006` (API clients 0 auth consumers), `TD-SA11-007` (webhook double-HMAC / sync POST / no fan-out/rotate/delete), `TD-SA11-008` (OpenAPI drift & caps), `TD-SA11-009` (backend `maskSecretFields` gaps).
- **SA-12:** `TD-SA12-001` (GET write side effects on escalations/posture/oversight), `TD-SA12-002` (`containmentActions` dropped & no state machine), `TD-SA12-003` (silent `"NDPA_NG"` default), `TD-SA12-004` (no `If-Match`/`configJson` validation), `TD-SA12-006` (incidents unpaginated/no state machine/stale `resolvedAt`), `TD-SA12-008` (`refreshTenantUsageSnapshot()` 0 callers).

### P3 — Low / Info / Architectural Debt (`10` Items)
- `TD-SA04-003` (stale dry-run copy), `TD-SA04-005` (`initiatedBy` omitted & replay status 201 vs 200), `TD-SA04-007` (local DB-only provisioning boundary), `TD-SA05-004` (users/invites no pagination `meta`), `TD-SA06-003` (`compare` omits non-`ACTIVE`), `TD-SA07-002` (`CANCELLED` renew error message), `TD-SA07-006` (header vs body replay flag), `TD-SA08-002` (`monitoring/health` omits `INFO_REQUESTED`), `TD-SA08-005` (raw actor UUIDs / no `csTasks`), `TD-SA09-008` (OpenAPI omit & `campusId` UUID validation).

---

## 4. `SA-GAP-001` – `SA-GAP-021` Status Check

Unchanged from SA-13 except **`SA-GAP-005`** now carries its verified root cause (`SA14-CONTRACT-001`):
- **CLOSED (`8`):** `001`, `002`, `003`, `004`, `007`, `008`, `009`, `010`, `013` *(wait: note `SA-GAP-001, 002, 003, 004, 007, 008, 009, 010, 013` = **9**? Let's preserve SA-13's exact wording: `SA-GAP-013` closed in API mode, total 8 vs 9 — re-check directly: `001, 002, 003, 004, 007, 008, 009, 010, 013` = **9** items! **Minor arithmetic correction caught in SA-14:** SA-13 §8 listed 9 rows labeled `CLOSED` while writing `"Totals: 8 CLOSED"` — corrected here to **`9` CLOSED, `3` PARTIALLY CLOSED (`011, 012, 016`), `5` OPEN (`005, 006, 014, 015, 017, 020` → actually `6` OPEN!), `3` ACCEPTED LIMITATION (`018, 019, 021`) = `9 + 3 + 6 + 3 = 21`**!)*
  - Exact verified tally of SA-13's 21 rows:
    - **CLOSED (`9`):** `SA-GAP-001`, `002`, `003`, `004`, `007`, `008`, `009`, `010`, `013`
    - **PARTIALLY CLOSED (`3`):** `SA-GAP-011`, `012`, `016`
    - **OPEN (`6`):** `SA-GAP-005`, `006`, `014`, `015`, `017`, `020`
    - **ACCEPTED LIMITATION (`3`):** `SA-GAP-018`, `019`, `021`
    - **Total:** `9 + 3 + 6 + 3 = 21`.

---

## 5. SA-16 Dashboard-Side Status Updates (2026-12-31)

*(Backend debt items owned by `backend/` remain recorded authoritatively in `backend/docs/PHASE_SA_15_COMPLETION_REPORT.md` and were NOT modified here.)*

| ID | Previous Status | Post-SA-16 Dashboard Status | Notes / Remaining Dependency |
| --- | :---: | :---: | --- |
| **`TD-SA10-001`** *(dashboard follow-up)* | OPEN | **CLOSED (Dashboard)** | Migrated to `POST /audit/exports` with `Idempotency-Key`, full `actorType`/`outcome`/`limit` forwarding, exact truncation, safe uncertain-outcome handling; read-only `GET /audit/export` kept labeled "No Receipt". |
| **`SA14-SEC-001`** *(dashboard follow-up)* | OPEN | **CLOSED (Dashboard)** | Notice acknowledgement gated on canonical `communications.notices.manage` (`canAcknowledgeNotice`). Backend enforcement closed in SA-15. |
| **`TD-SA05-008` / `SA-GAP-017`** *(dashboard UX follow-up)* | OPEN | **CLOSED (Dashboard)** | Strict `Retry-After` parsing, zero auto-retry on `429` or non-safe mutations (`503` included), `RATE_LIMITER_UNAVAILABLE` protection-unavailable UX, preserved CSRF/401/403 distinction. |
| **`TD-SA12-005`** *(dashboard coverage metadata)* | OPEN | **CLOSED (Dashboard)** | Displays `overallStatus`, `workerHeartbeatsScanTruncated`, `tenantsWithSnapshotsCount / totalActiveTenantsCount`, partial/complete/zero-active/PG-down states, and `TD-SA12-008` freshness caveat. |
| **`SA14-NAV-001`** | OPEN (P2) | **CLOSED** | Added all 7 missing billing routes to shared `PLATFORM_QUICK_FIND_MODULES` (`33/33` Sidebar routes, zero duplicates, permission-filtered). |
| **`SA14-DOC-001`** | OPEN (P3) | **CLOSED** | Updated `dashboard/lib/iam/rbac.ts` JSDoc from `28` to `38` route policies. |
| **`SA14-HYG-002`** | OPEN (P2) | **PARTIALLY CLOSED (Isolated from LiveViews & Root Layout)** | `app/layout.tsx` reduced `16 → 0` static fixture/store imports; `*LiveView.tsx` reduced `34/39 → 0/39`; `platform-store.ts` reduced to `0/47` pages; `41/47` pages clean. `6` dual-mode pages retain dev-only static fixture imports and Turbopack emits unreferenced async chunk files (see `PHASE_SA_16_PRODUCTION_FIXTURE_HYGIENE.md`). |
| **`SA13-HYG-001` / `SA14-HYG-004`** | OPEN (P2) | **NOT REPRODUCED (Verified in Production Chrome)** | `0` hydration errors across 7 authenticated production Chrome scenarios on `/organizations/[organizationId]` across UTC, `Asia/Tokyo` (`en-GB`), `America/New_York`, and `America/Los_Angeles`; no speculative changes made. |
| **`SA14-CONTRACT-001` / `SA-GAP-005`** | OPEN (P2) | **MITIGATED IN UI — BACKEND STILL OPEN** | Shared `deriveOversightReportingStatus()` derives reporting from canonical repo fields (`studentsCount`, `academicClassesCount`, `assessmentsCount`) and flags backend mismatch; `backend/src/modules/platform/platform.dto-mapper.ts` remains unmodified (read-only). |
| **`SA-GAP-006`** | OPEN (P2) | **MITIGATED IN UI — BACKEND STILL OPEN** | Removed dashboard starter fallbacks (`tenantContractAdapter.ts`, `organizationCreationMapper.ts`) and added `classifyOversightPlanDisplay()` flagging `plan_starter` as potentially defaulted; `backend/src/modules/platform/platform-oversight-monitoring-audit.repository.ts:1271` remains unmodified (read-only). |

