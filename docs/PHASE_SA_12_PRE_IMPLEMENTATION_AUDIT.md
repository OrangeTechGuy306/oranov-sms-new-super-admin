# Phase SA-12 — Pre-Implementation Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-12 — Data Governance, Privacy, System Health, Monitoring & Zero-PII Oversight Integration  
**Priority:** P1  
**Execution Mode:** Controlled Super Admin Frontend Integration  
**Date:** 2026-12-31  
**Authorised Repository:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Strictly Read-Only Repositories:** `backend/`, `frontend/`  
**Target Routes:** `/data-governance`, `/system-health`  

---

## 1. Repository Baselines

Recorded before any SA-12 edits:

| Repository | Branch | HEAD Commit | Modified Tracked | Staged | Untracked (`-uall`) | Collapsed (`git status --short`) | Policy |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `79` | `0` | `89` | `159` | Authorised |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `19` | `0` | `35` | `54` | **READ-ONLY** |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `0` | `0` | `0` | `0` | **READ-ONLY** |

Existing local listeners (must remain undisturbed):
- `redis-server` PID `680` on `127.0.0.1:6379` / `[::1]:6379`
- `node` PID `20815` on `*:3000`
- `node` PID `40469` on `*:4000`
- `node` PID `49254` on `*:3001`
- PostgreSQL accepting connections on `127.0.0.1:5432` and `127.0.0.1:55432` (`sms_dev` untouched).

All pre-existing `dashboard/` working-tree modifications belong to SA-01 through SA-11 and are preserved intact.

---

## 2. Current Route, Component & Fixture Inventory

### 2.1 `/data-governance` (`app/data-governance/page.tsx`)
- **Current status:** 100% fixture/store-backed via `usePlatformStore()` (zero API calls).
- **Existing 9 prototype tabs (all mock-driven):**
  1. `overview` (`GovernanceOverviewTab.tsx`) — synthetic KPI cards & readiness metrics.
  2. `inventory` (`DataInventoryTab.tsx`, `CategoryDetailModal.tsx`, `EditCategoryModal.tsx`) — `INITIAL_DATA_CATEGORIES`.
  3. `retention` (`RetentionPoliciesTab.tsx`, `CreateRetentionPolicyModal.tsx`, `RetentionPolicyDetailModal.tsx`, `ReviewRetentionPolicyModal.tsx`) — `INITIAL_RETENTION_POLICIES`.
  4. `requests` (`PrivacyRequestsTab.tsx`, `PrivacyRequestDetailModal.tsx`, `SimulatePrivacyProcessingModal.tsx`, `UpdatePrivacyStatusModal.tsx`) — `INITIAL_PRIVACY_REQUESTS` with simulated 600ms processing timer.
  5. `lifecycle` (`LifecycleRulesTab.tsx`, `CreateLifecycleRuleModal.tsx`, `LifecycleRuleDetailModal.tsx`) — `INITIAL_LIFECYCLE_RULES`.
  6. `tenants` (`TenantGovernanceTab.tsx`, `TenantGovernanceDrawer.tsx`) — computed from fixture store.
  7. `exceptions` (`PolicyExceptionsTab.tsx`, `CreateGovernanceExceptionModal.tsx`, `GovernanceExceptionDetailModal.tsx`, `ReviewGovernanceExceptionModal.tsx`) — `INITIAL_GOVERNANCE_EXCEPTIONS`.
  8. `audit` (`GovernanceAuditTab.tsx`) — `INITIAL_GOVERNANCE_AUDIT_LOGS`.
  9. `docs` (`GovernanceDocsTab.tsx`) — static readiness notes & fixture export/reset (`exportGovernancePackage` in `lib/data-governance/exporter.ts`).
- **Existing guard note:** `tests/p09HardeningReadiness.test.ts:244` asserts `app/data-governance/page.tsx` contains `isPlatformDevControlsEnabled()` — preserved in the dev-gated mock component.
- **Route policy mismatch (`SA-GAP-011`):** `lib/iam/rbac.ts:289-293` currently gates `/data-governance` on `['audit.logs.read', 'system.maintenance.manage', 'platform.settings.update']` instead of backend privacy permission `['privacy.platform.view']`. This incorrectly allows `billing_admin` and `technical_operator` (who lack `privacy.platform.view`) to enter the route.

### 2.2 `/system-health` (`app/system-health/page.tsx`)
- **Current status:** 100% fixture/store-backed via `usePlatformStore()` (zero API calls).
- **Simulated refresh:** Hardcoded `lastRefreshed = '2026-10-19T07:30:00Z'` and a 450ms `setTimeout()` pretending to poll telemetry.
- **Existing 10 prototype tabs (all mock-driven):**
  1. `overview` (`SystemHealthSummaryCards.tsx`, `ComponentInventoryTable.tsx`, `ComponentDetailModal.tsx`) — `INITIAL_OPERATIONAL_COMPONENTS`.
  2. `observability` (`MetricExplorerWorkspace.tsx`) — `DETERMINISTIC_METRIC_OBSERVATIONS`.
  3. `incidents` (`IncidentManagementWorkspace.tsx`) — `INITIAL_PLATFORM_INCIDENTS`.
  4. `maintenance` (`MaintenanceWindowsWorkspace.tsx`) — `INITIAL_MAINTENANCE_WINDOWS`.
  5. `deployments` (`DeploymentHistoryWorkspace.tsx`) — `INITIAL_DEPLOYMENT_RECORDS`.
  6. `background` (`BackgroundJobsAndIntegrationsWorkspace.tsx`) — `INITIAL_BACKGROUND_JOBS`, `INITIAL_EXTERNAL_INTEGRATIONS`.
  7. `capacity` (`CapacityMonitoringWorkspace.tsx`) — `INITIAL_CAPACITY_OBSERVATIONS`.
  8. `backups` (`BackupReadinessWorkspace.tsx`) — `INITIAL_BACKUP_RECORDS`.
  9. `alerts` (`AlertRulesWorkspace.tsx`) — `INITIAL_ALERT_RULES`.
  10. `multi-tenant` (`TenantOperationalReadinessWorkspace.tsx`) — fixture `organizations`, `operationalComponents`, `platformIncidents`.

### 2.3 Reusable Dashboard Infrastructure (Confirmed)
- `lib/api/platformApiClient.ts` — shared HTTP client with CSRF (`X-CSRF-Token`), cookies, retries control, timeout, abort, error mapping.
- `lib/api/dataSource.ts` — `getPlatformDataSourceMode()`, `PlatformApiError`.
- `lib/api/platformService.ts` — already defines `getSystemMonitoring()`, `getStudentsOversightAggregate()`, `getAcademicsOversightAggregate()`, `getExaminationsGovernanceAggregate()`.
- `lib/audit/auditManagement.ts` — `sanitizeAuditMetadata()`, `sanitizeAuditText()`, `redactInlineSensitiveText()`, `buildAuditLogsHref()`.
- `lib/communications/communicationsManagement.ts` — `sanitizePlatformModuleError()` (reused directly for consistent error classification).
- `lib/platform-config/settingsManagement.ts` — `findSensitiveSettingViolation()` (or equivalent secret-key pattern blocking reused for jurisdiction `configJson`).
- `components/audit/AuditErrorBanner.tsx` — sanitized error banner with `requestId`/`correlationId`.
- `lib/iam/canonicalCatalog.ts` — already contains ALL canonical backend permissions (`privacy.platform.view`, `privacy.platform.manage`, `privacy.platform.compliance.review`, `privacy.platform.incidents.manage`, `system.operations.read`, `system.workers.manage`, `system.maintenance.manage`, `audit.governance.manage`, `oversight.*`, `governance.examinations.*`) verbatim. **No edits needed.**
- `dashboard/lib/config/proxy.ts` — rewrites ONLY `/api/platform/v1/:path*` (does NOT rewrite backend root `/healthz` or `/readyz`).

### 2.4 Related Oversight Routes Note (`SA-GAP-003`)
- Verified `/student-oversight`, `/academic-oversight`, and `/examination-governance` still call legacy fixture-shaped `getStudentOversight()`, `getAcademicOversight()`, and `getExaminationGovernance()`. They remain outside the two SA-12 target routes (`/data-governance`, `/system-health`) and are **not modified** in SA-12; `SA-GAP-003` remains open and documented.

---

## 3. Actual Backend Endpoint Contract Matrix

All `/api/platform/v1/*` routes inherit `tenancy.platformMiddleware` and `createPlatformCsrfMiddleware(env)` (`backend/src/routes/platform.routes.ts:42-44`), plus `authMiddlewares.requirePlatformAuth` and `rbacMiddlewares.loadPlatformAuthorization` (except `GET /api/platform/v1/system/status`, which is mounted before auth).

### 3.1 Platform Privacy Control-Plane (`/api/platform/v1/privacy/*`)
Source: `privacy.routes.ts:676-746`, `privacy.controller.ts:942-1087`, `privacy.schemas.ts:654-733`, `privacy-platform.repository.ts:1-939`.

| Method & Path | Permission | Parameters / Body | Response Shape | Pagination | Errors | CSRF | Idempotency | Audit | Privacy / PII | Runtime Behavior & Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /privacy/jurisdictions` | `privacy.platform.view` | None | `data: JurisdictionRow[]` | None (unpaginated) | `401`, `403`, `500` | N/A | N/A | None | Low; returns `createdBy`/`updatedBy` UUIDs & arbitrary `configJson` | Reads `platform_privacy_jurisdictions` where `deletedAt IS NULL`. |
| `POST /privacy/jurisdictions` | `privacy.platform.manage` | `upsertJurisdictionSchema` (`code`, `name`, `frameworkType`, `countryCodes`, `regionLabel`, `dsarResponseDays` 1–365, `breachNotificationHours` 1–720, `minorConsentAgeThreshold` 10–21, `defaultRetentionDays` 30–36500, booleans, `ruleNature`, `guidanceSummary`, `legalDisclaimer`, `configJson`, `isActive`) | `201 data: JurisdictionRow` | N/A | `401`, `403`, `422`, `500` | Required | None | `platform_privacy_audit_logs` + `audit_events` (`privacy.platform.jurisdiction_saved`) | `configJson` unvalidated | Upserts by case-insensitive `code` — silently overwrites existing row with no `If-Match` / version check (`TD-SA12-004`). |
| `GET /privacy/policy-templates` | `privacy.platform.view` | None | `data: PolicyTemplateRow[]` | None (unpaginated) | `401`, `403`, `500` | N/A | N/A | None | Template text (up to 50k chars), `createdBy` UUID | Reads `platform_privacy_policy_templates` ordered by `updatedAt DESC`. |
| `POST /privacy/policy-templates` | `privacy.platform.manage` | `createPlatformPolicyTemplateSchema` (`code`, `title`, `jurisdictionCode`, `ruleNature`, `applicableSchoolTypes`, `versionNumber`, `summary`, `contentMarkdown` min 10 max 50k, `isActive`) | `201 data: PolicyTemplateRow` | N/A | `401`, `403`, `409` (dup code+ver), `422`, `500` | Required | None | `platform_privacy_audit_logs` + `audit_events` (`privacy.platform.policy_template_created`) | No student PII | Rejects duplicate `(lower(code), versionNumber)` with `409`. No edit/archive/delete routes. |
| `GET /privacy/processors` | `privacy.platform.view` | None | `data: ProcessorRow[]` | None (unpaginated) | `401`, `403`, `500` | N/A | N/A | None | Processor metadata, `dpaReference`, `createdBy` UUID | Reads `platform_data_processors` ordered by `code`. |
| `POST /privacy/processors` | `privacy.platform.manage` | `upsertPlatformProcessorSchema` (`code`, `name`, `processorType`, `serviceDescription`, `processingLocation`, `countryCode`, `dataCategoriesShared`, `dpaReference`, `securityCertifications`, `status`, `isPlatformDefault`, `isActive`) | `201 data: ProcessorRow` | N/A | `401`, `403`, `422`, `500` | Required | None | `platform_privacy_audit_logs` + `audit_events` (`privacy.platform.processor_saved`) | No student PII | Upserts by `ilike(code)` — silently overwrites without `If-Match` (`TD-SA12-004`). |
| `GET /privacy/tenants/posture` | `privacy.platform.view` | `page` (default 1), `limit` (1–100, default 20) | `data: PostureItem[]`, `meta` | Real SQL `meta` | `401`, `403`, `422`, `500` | N/A | N/A | **Writes** `privacy.platform.posture_viewed` on `GET` | **Zero-PII** aggregates + org name/id | Queries tenant tables under platform tx. Defaults missing `privacy_settings` to `"NDPA_NG"` (`TD-SA12-003`). |
| `GET /privacy/tenants/:tenantId/reviews` | `privacy.platform.view` | `tenantId` UUID | `data: ReviewRow[]` | None (unpaginated) | `401`, `403`, `422`, `500` | N/A | N/A | None | Reviewer UUID, `postureSummaryJson`, `findingsSummary` | Ordered by `reviewedAt DESC`. |
| `POST /privacy/tenants/:tenantId/reviews` | `privacy.platform.compliance.review` | `createComplianceReviewSchema` (`jurisdictionCode`, `reviewStatus`, `completenessScore` 0–100, `findingsSummary`, `actionItemsJson`, `nextReviewAt`) | `201 data: ReviewRow` | N/A | `401`, `403`, `404` (org missing), `422`, `500` | Required | None | `platform_privacy_audit_logs` + `audit_events` (`privacy.platform.compliance_review_recorded`) | No student PII expected; free-text sanitized on display | Caller supplies `completenessScore` (not auto-computed). Append-only. |
| `GET /privacy/tenants/:tenantId/support-inspect` | `support.tenant_access.use` + `requireSupportTenantAccess(privacy.report.view)` | `tenantId` UUID, optional `campusId` | `data: { targetTenantId, supportGrantId, disclaimer, settingsSummary, incidentCountsByStatus }` | N/A | `401`, `403`, `422`, `500` | N/A | N/A | `privacy.platform.support_tenant_inspected` | Zero-PII counts/settings; defaults missing settings to `"NDPA_NG"`/`30`/`72` | **Withheld from SA-12 UI** — consumes active support access grant outside ticket flow (`TD-SA09-002` context). |
| `GET /privacy/escalations` | `privacy.platform.view` | `page` (default 1), `limit` (1–100, default 20) | `data: EscalationRow[]`, `meta` | Real SQL `meta` | `401`, `403`, `422`, `500` | N/A | N/A | None on GET itself | Metadata-only Zero-PII; includes `escalatedByActorId`, `assignedPlatformUserId`, `resolvedByPlatformUserId` UUIDs | **Write side effect on `GET`:** calls `syncEscalationsFromTenantIncidentsTx(tx)` inserting up to 100 escalated tenant incidents (`TD-SA12-001`). |
| `PATCH /privacy/escalations/:id` | `privacy.platform.incidents.manage` | `updatePlatformEscalationSchema` (`status`, `containmentActions?`, `resolutionSummary?`, `assignedPlatformUserId?`) | `200 data: EscalationRow` | N/A | `401`, `403`, `404`, `422`, `500` | Required | None | `platform_privacy_audit_logs` + `audit_events` (`privacy.platform.escalation_<status>`) | Free-text sanitized on display | **`containmentActions` silently ignored**, no transition state machine, no `If-Match`, `resolvedAt` not cleared on reopen (`TD-SA12-002`). |
| `GET /privacy/audit-logs` | `privacy.platform.view` | `page` (default 1), `limit` (1–100, default 20), `targetTenantId?` UUID | `data: PrivacyAuditLogRow[]`, `meta` | Real SQL `meta` | `401`, `403`, `422`, `500` | N/A | N/A | N/A | `metadataJson` uses `redactSensitiveValue()` (`TD-SA10-004` gaps apply) | Separate append-only table `platform_privacy_audit_logs` (disjoint from `audit_events`/`permission_audit_logs`). |

### 3.2 System Monitoring, Incidents & Control-Plane Sweep (`/api/platform/v1/*`)
Source: `platform.routes.ts:1235-1260`, `platform.controller.ts:1716-1752`, `platform-oversight-monitoring-audit.repository.ts:235-543`, `platform.service.ts:989-1405`, `routes/platform.routes.ts:47-61`.

| Method & Path | Permission | Parameters / Body | Response Shape | Pagination | Errors | CSRF | Idempotency | Audit | Privacy / PII | Runtime Behavior & Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /system/status` | **Public** (pre-auth) | None | `{ namespace, basePath, service, version, status: "foundation_ready", contextScope }` | N/A | `200` | N/A | N/A | None | None | **Static configuration metadata only** — NOT a live health probe! |
| `GET /healthz` *(root, not proxied)* | Public | None | `{ success, status: "ok", service, version, environment, uptimeSeconds, timestamp }` | N/A | `200` | N/A | N/A | None | None | Outside `/api/platform/v1` Next.js rewrite proxy (`lib/config/proxy.ts`). |
| `GET /readyz` *(root, not proxied)* | Public | None | `{ success, status, checks: { postgres, redis, roleSecurity?, migrations? }, timestamp }` | N/A | `200`, `503` | N/A | N/A | None | None | Outside `/api/platform/v1` Next.js rewrite proxy (`lib/config/proxy.ts`). |
| `GET /monitoring/health` | `system.operations.read` | None | `{ timestamp, infrastructure: { postgresql, redis }, queuesAndWorkers, operationalQueues, notificationsSummary }` | N/A | `401`, `403`, `500` | N/A | N/A | None | Zero-PII counts only | Live PG `SELECT 1` + Redis ping; **`KEYS` scan** for heartbeats; **`notificationsSummary` tenant-sample mismatch & unscheduled refresh** (`TD-SA12-005`). |
| `GET /monitoring/incidents` | `system.operations.read` | None | `{ items: PlatformIncidentRow[] }` | None (unpaginated) | `401`, `403`, `500` | N/A | N/A | None | Creator/updater UUIDs; free-text sanitized | Ordered by `startedAt DESC`. |
| `POST /monitoring/incidents` | `system.workers.manage` | `createIncidentSchema` (`title`, `summary`, `severity`, `affectedServices`) | `201 data: PlatformIncidentRow` | N/A | `401`, `403`, `422`, `500` | Required | None | `audit_events` (`platform.incident.created`) | Free-text sanitized on display | Always initializes `status: "INVESTIGATING"`. |
| `PATCH /monitoring/incidents/:id` | `system.workers.manage` | `updateIncidentSchema` (`status?`, `severity?`, `summary?`, `affectedServices?`) | `200 data: PlatformIncidentRow` | N/A | `401`, `403`, `404`, `422`, `500` | Required | None | `audit_events` (`platform.incident.updated`) | Free-text sanitized on display | No transition state machine, no `If-Match`, stale `resolvedAt` kept on reopen (`TD-SA12-006`). |
| `POST /monitoring/sweep` | **`system.workers.manage` + `billing.subscriptions.manage` + `billing.payments.manage` + `billing.refunds.approve`** | Empty body; optional `Idempotency-Key` header | Sweep summary object | N/A | `401`, `403`, `409`, `500` | Required | Optional header | `audit_events` (`platform.monitoring.sweep_executed`) | None | **WITHHELD from SA-12 UI** — runs financial billing/dunning/checkout/refund recovery, email/notice sweeps, and owner invitation dispatches (`TD-SA12-007`). |

### 3.3 Zero-PII Cross-Tenant Oversight (`/api/platform/v1/oversight/*`)
Source: `platform.routes.ts:1270-1290`, `platform.controller.ts:1767-1820`, `platform-oversight-monitoring-audit.repository.ts:756-1178`, `platform.dto-mapper.ts:175-204`.

| Method & Path | Permission | Query | Response Shape | Pagination | Audit | Privacy / Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `GET /oversight/tenants` | `organizations.read` | `page`, `limit` | `{ zeroPii: true, items: [...] }` | Query limit/offset; no `meta` | `platform.oversight.tenants_viewed` (on GET) | **`SA-GAP-006`:** defaults missing `planId` to `"plan_starter"`. |
| `GET /oversight/students` | `oversight.students.read` | `page`, `limit` | `{ zeroPii: true, totals, perTenant }` | Query limit/offset; no `meta` | `platform.oversight.students_viewed` (on GET) | **`SA-GAP-005`:** `isReporting` always `false`. **`TD-SA12-008`:** `refreshTenantUsageSnapshot()` has zero runtime callers. |
| `GET /oversight/academics` | `oversight.academics.read` | `page`, `limit` | `{ zeroPii: true, totals, perTenant }` | Query limit/offset; no `meta` | `platform.oversight.academics_viewed` (on GET) | Same `SA-GAP-005` & `TD-SA12-008`. |
| `GET /oversight/examinations` | `governance.examinations.read` | `page`, `limit` | `{ zeroPii: true, totals, perTenant }` | Query limit/offset; no `meta` | `platform.governance.examinations_viewed` (on GET) | Same `SA-GAP-005` & `TD-SA12-008`. |

---

## 4. Permission Mapping (Verified vs `canonicalCatalog.ts` & `role-templates.ts`)

| Role Key | `privacy.platform.view` | `privacy.platform.manage` | `privacy.platform.compliance.review` | `privacy.platform.incidents.manage` | `system.operations.read` | `system.workers.manage` | `organizations.read` | `oversight.students.read` | `oversight.academics.read` | `governance.examinations.read` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `platform_owner` | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| `super_admin` | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| `platform_operator` | Yes | Yes | No | No | Yes | No | Yes | No | No | No |
| `operations_manager` | Yes | No | Yes | Yes | Yes | No | Yes | No | No | No |
| `support_lead` | No | No | No | No | Yes | No | Yes | No | No | No |
| `billing_admin` | No | No | No | No | No | No | Yes | No | No | No |
| `technical_operator` | No | No | No | No | Yes | Yes | Yes | No | No | No |
| `compliance_auditor` | Yes | No | Yes | Yes | Yes | No | Yes | No | No | No |
| `readonly_auditor` | Yes | No | No | No | Yes | No | Yes | Yes | Yes | Yes |

*Route policy update (`SA-GAP-011`):* `/data-governance` in `dashboard/lib/iam/rbac.ts` changes from `['audit.logs.read', 'system.maintenance.manage', 'platform.settings.update']` to `['privacy.platform.view']`. `/system-health` stays `['system.operations.read']` (already exact).

---

## 5. Capability Matrices

### 5.1 Data Governance Capability Matrix (`/data-governance`)
| Capability | Backend Status | SA-12 Action |
| --- | --- | --- |
| Cross-tenant Zero-PII privacy posture | Supported (`GET /privacy/tenants/posture`) | Integrate (with `TD-SA12-003` disclaimer) |
| Privacy framework / jurisdiction registry | Supported (`GET`/`POST /privacy/jurisdictions`) | Integrate (with overwrite & `configJson` secret guards) |
| Platform policy templates | Supported (`GET`/`POST /privacy/policy-templates`) | Integrate (escaped plain-text view, no HTML render) |
| Shared sub-processors registry | Supported (`GET`/`POST /privacy/processors`) | Integrate (with overwrite guard) |
| Tenant compliance reviews | Supported (`GET`/`POST /privacy/tenants/:tenantId/reviews`) | Integrate (non-certifying disclaimer) |
| Escalated privacy/breach incidents | Supported (`GET`/`PATCH /privacy/escalations`) | Integrate lazily (disclosing `TD-SA12-001` GET sync & `TD-SA12-002` ignored field) |
| Platform privacy audit trail | Supported (`GET /privacy/audit-logs`) | Integrate (redacted metadata, link to `/audit-logs`) |
| Zero-PII cross-tenant oversight summaries | Supported (`/oversight/{tenants,students,academics,examinations}`) | Integrate (independently gated, disclosing `SA-GAP-005`/`SA-GAP-006`/`TD-SA12-008`) |
| Platform-wide data inventory / classification | **Not supported** (tenant-only `/api/v1/privacy/*`) | Explicitly disclosed as unavailable |
| Platform-wide retention policy engine & deletion execution | **Not supported** (tenant-only `/api/v1/privacy/*`) | Explicitly disclosed as unavailable |
| Platform-wide legal-hold creation/release/enforcement | **Not supported** | Explicitly disclosed as unavailable |
| Platform-wide DSAR execution & anonymisation | **Not supported** (tenant-only `/api/v1/privacy/*`) | Explicitly disclosed as unavailable |
| Platform-wide data export / portability bundles | **Not supported** (only `/audit/export` on `/audit-logs`, `TD-SA10-001`) | Explicitly disclosed as unavailable |
| Support-grant ad-hoc tenant privacy inspect | Exists (`GET /privacy/tenants/:tenantId/support-inspect`) | **Withheld** (coupled to grant consumption outside ticket flow; link to `/support`, `TD-SA09-002`) |

### 5.2 System Health Capability Matrix (`/system-health`)
| Capability | Backend Status | SA-12 Action |
| --- | --- | --- |
| Live PostgreSQL & Redis connectivity + latency | Supported (`GET /monitoring/health`) | Integrate with `Live Probe` badge |
| Worker heartbeats & Scheduler DLQ counts | Supported (`GET /monitoring/health`) | Integrate with `Stored / Ephemeral` badge + `TD-SA12-005` note |
| Provisioning jobs & operational queue counts | Supported (`GET /monitoring/health`) | Integrate with `Stored Count` badge + workspace links |
| Notification snapshot summary | Supported (`GET /monitoring/health`) | Integrate with `Snapshot (Unscheduled)` badge + `TD-SA12-005`/`TD-SA12-008` caveat |
| Platform operational incidents | Supported (`GET`/`POST`/`PATCH /monitoring/incidents`) | Integrate (`system.workers.manage` for writes; `TD-SA12-006` note) |
| Platform namespace status | Supported (`GET /api/platform/v1/system/status`) | Display strictly as `Static Metadata` (never green health) |
| Manual control-plane sweep | Exists (`POST /monitoring/sweep`) | **Withheld** from execution (4-perm financial/email/refund side effects; `TD-SA12-007`) |
| Root `/healthz` and `/readyz` probes | Outside `/api/platform/v1` proxy | Disclosed as backend infrastructure probes |
| Prometheus/OTel metrics API & histograms | In-process OTel only; **no HTTP endpoint** | Explicitly disclosed as unavailable |
| CPU/memory/disk capacity & saturation | **Not supported** | Explicitly disclosed as unavailable |
| Deployment/release history | **Not supported** | Explicitly disclosed as unavailable |
| Maintenance window scheduler | **Not supported** (single `maintenance_mode` key on `/settings`) | Link to `/settings`, disclose scheduler unavailable |
| Backup & DR readiness API | **Not supported** (CLI ops scripts only) | Explicitly disclosed as unavailable |
| Alert rules engine | **Not supported** | Explicitly disclosed as unavailable |
| BullMQ job payload inspection, retry, or purge | **Not supported** | Explicitly disclosed as unavailable |
| Per-tenant live health readiness matrix | **Not supported** | Explicitly disclosed as unavailable |

---

## 6. Privacy & Sensitive-Data Exposure Review

- All API response schemas use Zod `.strip()` (never `.passthrough()`).
- Creator/updater/actor UUIDs (`createdBy`, `updatedBy`, `actorPlatformUserId`, `escalatedByActorId`) are truncated in tables or omitted where unnecessary; no student/parent/staff personal names, emails, phones, tokens, cookies, passwords, or raw payloads are rendered.
- `configJson`, `postureSummaryJson`, and `metadataJson` are recursively sanitized with SA-10's `sanitizeAuditMetadata()` and text fields pass through `sanitizeAuditText()` + `redactInlineSensitiveText()`.
- `policy-templates.contentMarkdown` is rendered strictly as escaped plain text (`<pre className="whitespace-pre-wrap">`), never raw HTML.
- `jurisdiction.configJson` submissions are validated by `findSensitiveConfigViolation()` to block accidental secrets/keys/connection strings.
- Zero `localStorage`/`sessionStorage` usage, zero direct `fetch()`, zero console logging of backend responses.
- Frontend redaction does **not** remediate open backend gaps (`TD-SA10-004`, `TD-SA10-005`, `TD-SA10-006`, `TD-SA09-002`).

---

## 7. Backend Defects & Technical Debt Identified in SA-12 (`TD-SA12-001` – `TD-SA12-008`)

*(Backend remains strictly read-only. All SA-03 through SA-11 debt carries forward unchanged.)*

| ID | Backend File & Function | Exact Defect | Severity | Impact | Frontend Mitigation | Required Backend Fix | Withheld? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `TD-SA12-001` | `privacy-platform.repository.ts` (`listEscalations`, `listTenantPostureSummaries`) | `GET /privacy/escalations` runs `syncEscalationsFromTenantIncidentsTx()` inserting up to 100 rows on GET; `GET /privacy/tenants/posture` & `GET /oversight/*` insert audit rows on GET. | Medium | Violates HTTP idempotency/read-safety; repeated refreshes mutate DB and generate audit noise. | Escalations tab lazy-loads only when opened; explicit UI notice; no auto-polling. | Move escalation sync into event/worker pipeline; review GET audit write volume. | No (lazy-loaded with notice) |
| `TD-SA12-002` | `privacy-platform.repository.ts` (`updateEscalation`), `privacy.schemas.ts:723` | `containmentActions` is accepted in Zod schema but silently ignored in `.set()`; no status transition state machine; no `If-Match`; `resolvedAt` not cleared if reopened. | Medium/High | Operators may believe containment actions saved when dropped; invalid lifecycle jumps possible. | Omit `containmentActions` input; guide allowed transitions; require confirmation on close/remediate. | Persist `containmentActions`, enforce `INCIDENT_ALLOWED_TRANSITIONS`, add `If-Match`, clear `resolvedAt` on reopen. | Field withheld |
| `TD-SA12-003` | `privacy-platform.repository.ts:496-497, 899-903` | Missing tenant `privacy_settings` silently defaults to `"NDPA_NG"` / `30` days / `72` hours instead of `null` / `"UNCONFIGURED"`. | Medium | Presents fabricated jurisdiction defaults as configured compliance settings. | Disclose fallback explicitly on Posture tab. | Return `null` with `settingsConfigured: boolean`. | No (disclosed) |
| `TD-SA12-004` | `privacy-platform.repository.ts` (`upsertJurisdiction`, `upsertPlatformProcessor`) | Upsert by `ilike(code)` silently overwrites existing records with no optimistic concurrency (`If-Match` / `version` check); `jurisdiction.configJson` lacks per-key validation/secret rejection. | Medium | Silent concurrent overwrite risk and potential secret entry in `configJson`. | Confirmation warning on overwrite; client secret-key/URI rejection on `configJson`. | Require explicit `POST` vs `PATCH` with `If-Match`; validate `configJson` schema & block secret keys. | No (guarded) |
| `TD-SA12-005` | `platform-oversight-monitoring-audit.repository.ts:307-357` | `GET /monitoring/health` runs blocking Redis `KEYS ${prefix}:worker:heartbeat:*`; `notificationsSummary` samples 25 active tenants (`sampledTenantsCount`) yet sums `platform_tenant_usage_snapshots` globally with zero `tenantId` filter; DB failure throws 500 rather than `{ postgresql: { status: "down" } }`. | Medium/High | Redis blocking risk at scale; `sampledTenantsCount` misrepresents notification sum scope. | Label notification totals as global snapshot sum with explicit scope-mismatch caveat; disable auto-polling. | Replace `KEYS` with `SCAN` or Redis hash/set; filter snapshots by sampled tenant IDs or return total count; catch PG ping error safely. | No (disclosed) |
| `TD-SA12-006` | `platform-oversight-monitoring-audit.repository.ts:401-543` | `GET /monitoring/incidents` is unpaginated; `PATCH /monitoring/incidents/:id` lacks transition state machine, `If-Match`, idempotency, and leaves stale `resolvedAt` when reopened; no incident notes/timeline or acknowledge endpoint. | Medium | Potential stale overwrites, unbounded list, inconsistent `resolvedAt`. | Show loaded count; guide transitions client-side; confirm resolution; `retries: 0`. | Add pagination, state machine, `If-Match`, clear `resolvedAt` on reopen, add notes/timeline API. | No (guarded) |
| `TD-SA12-007` | `platform.service.ts:989-1399`, `platform.routes.ts:1241` | `POST /monitoring/sweep` sits under `/monitoring/` gated at route level by `system.workers.manage`, yet executes financial billing/dunning/checkout/refund recovery, emails, and owner invitation dispatches (enforcing 3 additional billing perms inside service layer). | Medium | Route-layer permission misleading; accidental monitoring click could trigger financial & email side effects. | **Withhold execution button**; disclose exact 4 permissions and side effects under `Monitoring Controls`. | Split operational housekeeping from financial/email recovery sweeps or document under dedicated route. | **Yes (withheld)** |
| `TD-SA12-008` | `platform-oversight-monitoring-audit.repository.ts:656-733` | `refreshTenantUsageSnapshot()` has zero runtime callers in `backend/src/`. | Medium | Oversight counts (`students`, `admissions`, `sessions`, `classes`, `assessments`, `notifications_*`) stay `0` unless refreshed externally. | Display `"Snapshot not auto-refreshed"` notice beside all snapshot-derived totals. | Wire scheduled worker job to refresh tenant usage snapshots and expose `capturedAt`. | No (disclosed) |

---

## 8. Planned Frontend Scope & Acceptance Criteria

- **Files to create:**
  - `dashboard/lib/data-governance/dataGovernanceManagement.ts`
  - `dashboard/lib/api/platformDataGovernanceApi.ts`
  - `dashboard/lib/system-health/systemHealthManagement.ts`
  - `dashboard/lib/api/platformSystemHealthApi.ts`
  - `dashboard/components/data-governance/DataGovernanceLiveView.tsx`
  - `dashboard/components/system-health/SystemHealthLiveView.tsx`
  - `dashboard/tests/platform-sa12-data-governance-system-health.test.ts`
  - `dashboard/docs/PHASE_SA_12_COMPLETION_REPORT.md`
- **Files to modify:**
  - `dashboard/lib/iam/rbac.ts` (narrow `/data-governance` policy fix to `['privacy.platform.view']`)
  - `dashboard/app/data-governance/page.tsx` (hard-gate mock workspace; render `<DataGovernanceLiveView />` in API/production mode)
  - `dashboard/app/system-health/page.tsx` (hard-gate mock workspace; render `<SystemHealthLiveView />` in API/production mode)
- **Risks:** Live PostgreSQL RLS verification needed for `GET /privacy/tenants/posture` & `GET /privacy/escalations` under `sms_platform_role` (cross-table reads of tenant privacy tables); verify zero unintended fixture leakage in production build; keep `npm run lint` warning count `<= 450`.
- **Acceptance criteria:** Zero fixture fallback in API/production mode; honest source classification badges; Zero-PII & secret protection; CSRF + `retries: 0` on all mutations; fail-closed RBAC; TypeScript, tests, lint, and build passing; isolated live API + Chrome verification; `backend/` and `frontend/` untouched.
