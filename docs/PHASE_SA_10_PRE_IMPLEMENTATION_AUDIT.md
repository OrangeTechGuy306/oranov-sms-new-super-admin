# Phase SA-10 — Pre-Implementation Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-10 — Audit Logs Integration  
**Priority:** P1  
**Execution Mode:** Controlled Super Admin Frontend Integration  
**Date:** 2026-12-30  
**Primary (Modifiable) Repository:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Read-Only Repositories:** `backend/`, `frontend/`  
**Target Route:** `/audit-logs`  

---

## 1. Baseline Git HEADs & Working-Tree Status

Captured prior to any application code modifications:

| Repository | Branch | HEAD Commit | Modified Tracked | Untracked (`-uall`) | Untracked (Collapsed) | Policy |
| --- | --- | --- | ---: | ---: | ---: | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `75` | `71` | `62` | Authorised |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `19` | `35` | `35` | **READ-ONLY** |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `0` | `0` | `0` | **READ-ONLY** |

Existing pre-running services preserved untouched:
- Backend listener: `node` PID `40469` on `*:4000`
- Dashboard dev server: `node` PID `49254` on `*:3001`
- Frontend dev server: `node` PID `95555` on `*:3000`
- PostgreSQL listeners: `127.0.0.1:5434` (local), `127.0.0.1:55432` (docker)
- Redis listeners: `127.0.0.1:6379` (local), `127.0.0.1:6380` (docker)

---

## 2. Existing `/audit-logs` UI & Fixture Dependencies

[app/audit-logs/page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/audit-logs/page.tsx) currently renders a 100% client-store / fixture-driven workspace in ALL modes (including `api` and `production`):

- Reads `auditEvents`, `securityEvents`, `complianceControls`, `governanceEvidence`, `retentionPolicies`, `organizations`, `campuses`, and `platformUsers` exclusively from `usePlatformStore()`.
- Calls client-side mutation helpers (`updateSecurityEventTriage`, `updateComplianceControlRemediation`, `updateGovernanceEvidenceStatus`, `updateRetentionPolicy`, `logAuditEvent`).
- Renders 6 tabs:
  1. `explorer` (`AuditExplorerTable`) — client-side filtering over fixture `auditEvents` using `filterAuditEvents()` (`lib/compliance/evaluator.ts`).
  2. `activity` (`AdminActivityTimeline`) — fixture timeline.
  3. `security` (`SecurityEventsWorkspace`) — synthetic triage mutations (no backend API).
  4. `compliance` (`ComplianceControlInventory`) — fixture control inventory & remediation writes (no backend API).
  5. `evidence` (`EvidenceRemediationWorkspace`) — fixture evidence records & status writes (no backend API).
  6. `retention` (`DataRetentionPolicyWorkspace`) — fixture retention policies & edit writes (no backend API).
- `AuditExportModal` performs client-only CSV/JSON exports with hardcoded sandbox disclaimers and calls `logAuditEvent()` into local store. It also labels `"all"` as `"Entire Historical Audit Log"` (unsafe for paginated live APIs).
- `AuditGovernanceNotice` unconditionally shows `"Frontend Development Sandbox"`.
- `AuditLogSummaryCards` shows fixture metrics (`totalAuditEvents`, `securityEventsCount`, `totalControls`, `totalEvidenceRecords`, `activePolicies`).
- Deep-link query params currently read by `/audit-logs`: `category`, `searchQuery`, `organizationId`, `tab`.
- Existing inbound links across `dashboard/`:
  - `app/page.tsx` → `/audit-logs`
  - `app/settings/page.tsx` → `/audit-logs`
  - `app/system-health/page.tsx` → `/audit-logs?category=system_configuration`
  - `components/system-health/IncidentManagementWorkspace.tsx` → `/audit-logs?searchQuery=<id>`
  - `components/system-health/ComponentDetailModal.tsx` → `/audit-logs?searchQuery=<name>`
  - `components/analytics/PlatformAnalyticsLiveView.tsx` → `/audit-logs`
  - `components/layout/Sidebar.tsx` & `TopBar.tsx` → `/audit-logs`

**Critical defect in current `AuditExportModal.tsx`:** Security events CSV branch builds cells manually without formula-injection sanitization, and JSON branch dumps unfiltered records (unsafe for live records).

---

## 3. Existing Reusable Infrastructure (SA-01 through SA-09)

- **Shared HTTP client:** [lib/api/platformApiClient.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platformApiClient.ts) — `platformApiClient.get()`, `platformApiClient.download()` (already extracts `x-audit-export-id` and `x-audit-export-sha256` headers into `auditExportId` and `auditExportSha256`!). Includes cookie auth, CSRF cookie handling, single-flight 401 refresh, timeout, `AbortSignal`, normalized `PlatformApiError`, and zero forbidden tenant headers.
- **Shared audit service methods:** [lib/api/platformService.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platformService.ts):
  - `platformService.listAuditLogs(query, options)` → `GET /audit/logs` (validates with `platformAuditLogItemSchema`, note: `.passthrough()` — SA-10 must project/strip strictly before rendering/exporting!).
  - `platformService.exportAuditLogsCsv(query, options)` → `GET /audit/export` (`responseType: "text"`, returns receipt headers, invalidates `platformQueryKeys.audit.exports()`).
  - `platformService.listAuditExports(options)` → `GET /audit/exports` (validates with `platformAuditExportReceiptSchema`, note: `.passthrough()`).
- **Shared RBAC audit client:** [lib/api/platformIamApi.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platformIamApi.ts) — `platformIamApi.listRbacAuditLogs(params)` → `GET /rbac/audit-logs` (uses `.strip()` schema `rbacAuditLogRowSchema`). Note: `platformSupportApi.ts` also calls `/rbac/audit-logs` for `SUPPORT_ACCESS_*`.
- **Shared CSV utilities:** [lib/utils/csv-export.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/utils/csv-export.ts) — `sanitizeCsvCell`, `generateCsvContent`, `downloadCsvFile` (formula-injection neutralization for `=`, `+`, `-`, `@`, `\t`, `\r`).
- **Shared formatters & UI primitives:** `formatDate`, `PageHeader`, `Tabs`, `Badge`, `AlertBanner`, `EmptyState`, `LoadingSkeleton`, `Modal`.
- **Canonical IAM catalogue:** [lib/iam/canonicalCatalog.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/iam/canonicalCatalog.ts) (SA-05 single source of truth — MUST NOT be modified).
- **Route policy:** [lib/iam/rbac.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/iam/rbac.ts#L324-L327) already gates `/audit-logs` on `anyPermissions: ['audit.logs.read']`.

### Existing Module-Level Audit-History Panels Audited

| Module | File | Current Source | Existing Deep Link to `/audit-logs` |
| --- | --- | --- | --- |
| Platform Users / RBAC / Break-Glass | `components/iam/PlatformUsersLiveView.tsx`, `OperatorDetailLiveModal.tsx` | `GET /rbac/audit-logs`, `GET /iam/break-glass`, `GET /users/:userId/security-history` | None |
| Billing & Financial Operations | `components/billing/actions/BillingOutboxAndAuditPanels.tsx` (`FinancialAuditTrailPanel`) | `GET /audit/logs` filtered by `resourceType` (+ optional `tenantId`) | None |
| Approvals | `components/operations/ApprovalsLiveView.tsx` | No embedded `audit_events` panel (workflow state & decision display) | None |
| Operational Exceptions | `components/operations/ExceptionsLiveView.tsx` | No embedded `audit_events` panel (triage note & timestamps) | None |
| Support Tickets & Access Grants | `components/support/SupportDeskLiveView.tsx` | `GET /rbac/audit-logs` scoped client-side to `SUPPORT_ACCESS_*` (+ optional grant ID client filter — `TD-SA09-007`) | None |
| Organization Lifecycle & Provisioning | `components/organizations/OrganizationDetailsLiveView.tsx` | `GET /audit/logs` filtered by `tenantId` (mapped via `mapAuditActivityDto`, redacted) | None |
| Features / Entitlements | `components/catalog/FeaturesCatalogLiveView.tsx`, `TenantEntitlementsLivePanel.tsx` | `GET /entitlements/audit` (dedicated table `platform_entitlement_audit_logs` with `meta.total`) | None |

---

## 4. Verified Backend Audit Endpoints (Source of Truth)

All endpoints live under `/api/platform/v1` and require authenticated platform operator session (`platform_cookie` or `platform_bearer`).

### 4.1 Primary Unified Platform Audit Endpoints (`audit_events` & `platform_audit_exports`)

| Method & Path | Route / Handler | Permission | Exact Query Params | Response Schema & Pagination |
| --- | --- | --- | --- | --- |
| `GET /audit/logs` | `platform.routes.ts:1221` → `controller.queryAuditLogs` → `oversightAudit.queryAuditLogs` | `audit.logs.read` | **`queryAuditLogsQuerySchema` (`.strict()`):** `page` (int 1..10000, default 1), `limit` (int 1..200, default 25), `tenantId` (uuid), `action` (string max 120, **exact `eq` match**), `resourceType` (string max 120, **exact `eq` match**), `actorType` (`PLATFORM_USER` \| `TENANT_USER` \| `SYSTEM` \| `API_CLIENT` \| `WEBHOOK`), `outcome` (`SUCCESS` \| `FAILURE` \| `DENIED`), `from` (ISO datetime, `gte`), `to` (ISO datetime, `lte`, refined `from <= to`). **Rejects `search`, `status`, `category`, `severity`, `actorId`, `resourceId`, `campusId`, `scope`, `visibility`, `correlationId`, `sortBy` with `422`.** | `{ items: AuditEvent[] }`. **No `meta` / `total` / `totalPages` / `hasNext` envelope** (intentionally omitted to avoid full-partition scans). Ordered strictly `occurredAt DESC, id DESC` (no sorting parameter). Each row includes: `id`, `occurredAt`, `scope`, `visibility`, `tenantId`, `campusId`, `actorType`, `actorId`, `action`, `outcome`, `resourceType`, `resourceId`, `requestId`, `correlationId`, `ipAddress`, `userAgent`, `metadata` (via `redactSensitiveValue`), `createdAt`. No actor/tenant display names joined. |
| `GET /audit/export` | `platform.routes.ts:1226` → `controller.exportAuditLogs` → `oversightAudit.exportAuditLogsCsv` | `audit.logs.export` | **`listAuditLogsQuerySchema` (non-strict):** extends `paginationQuerySchema` (`page`, `limit`, `search`, `status`, `tenantId`) + `action`, `resourceType`, `actorType`, `outcome`, `from`, `to` (no `from <= to` refinement!). **CRITICAL:** `exportAuditLogsCsv` SQL `WHERE` clause applies **only** `tenantId`, `action`, `resourceType`, `from`, `to` — **`actorType` and `outcome` are silently ignored** while still being written to `platform_audit_exports.filters`! | `200 text/csv; charset=utf-8` (`Content-Disposition: attachment; filename="audit-logs-export.csv"`). Headers: `X-Audit-Export-Id` (UUID), `X-Audit-Export-Sha256` (hex SHA-256). Both headers exposed in `cors.middleware.ts:61-62`. **Hard `.limit(200)` rows** (no truncation header, no streaming/cursor). Columns: `id`, `occurredAt`, `actorType`, `actorId`, `action`, `outcome`, `resourceType`, `resourceId`, `tenantId`, `requestId` (via formula-safe `buildCsvDocument`). **Side effect on GET:** inserts immutable receipt in `platform_audit_exports` and emits `platform.audit.exported` in `audit_events`. |
| `GET /audit/exports` | `platform.routes.ts:1231` → `controller.listAuditExports` → `oversightAudit.listAuditExports` | `audit.logs.read` | **None** (any params ignored). | `{ items: PlatformAuditExport[] }` ordered `createdAt DESC`, **hard `.limit(50)`**, no `meta` / pagination. Row fields: `id`, `exportedBy` (UUID only), `format`, `filters` (jsonb), `rowCount`, `sha256Digest`, `createdAt`. |

**Single-event detail endpoint:** `GET /audit/logs/:id` **does NOT exist** in the backend.

### 4.2 Separate Module-Scoped Audit & Security Endpoints

| Method & Path | Permission | Backing Table | Filters & Pagination | Important Constraints |
| --- | --- | --- | --- | --- |
| `GET /rbac/audit-logs` | `audit.logs.read` | `permission_audit_logs` | `targetUserId` (uuid), `targetRoleId` (uuid), `action` (enum `RBAC_AUDIT_ACTIONS`), `limit` (1..200, default 50). No `page`, no `offset`, no `tenantId`, no `targetSupportGrantId`. | Returns `{ logs, total: logs.length }` (where `total` is only the returned slice length, NOT platform-wide total). Houses `SUPPORT_ACCESS_*` events. Returns raw rows (`previousState`, `newState`, `ipAddress`, `userAgent`) without explicit `redactSensitiveValue()` or explicit `eq(pool, "PLATFORM")` SQL predicate (relies on DB RLS). |
| `GET /entitlements/audit` | `audit.logs.read` | `platform_entitlement_audit_logs` | `.strict()`: `page` (1..10000), `limit` (1..200), `tenantId` (uuid). | Returns `{ items, meta }` with full pagination total count. Already integrated on `/features` (SA-06). |
| `GET /users/:userId/security-history` | `audit.logs.read` | `login_attempts`, `security_events`, `audit_events` | Path `:userId` only. | Capped at 50 per sub-list. Already integrated in `OperatorDetailLiveModal` (SA-05). |

### 4.3 Missing / Unsupported Backend Capabilities

- No single-event detail endpoint (`GET /audit/logs/:id`).
- No platform-wide Security Events & Triage endpoint.
- No Compliance Controls inventory endpoint.
- No Governance Evidence & Verification endpoint.
- No Data Retention Policies or Legal Holds endpoint.
- No server-side `search` (substring), `category`, `severity`, `actorId`, `resourceId`, `campusId`, `scope`, `visibility`, `correlationId`, `requestId`, or `sortBy` on `GET /audit/logs`.
- No total count (`meta.total`) on `GET /audit/logs`, `GET /audit/exports`, or `GET /rbac/audit-logs`.
- No audit mutation endpoints (correctly immutable — `audit_events`, `permission_audit_logs`, and `platform_audit_exports` are all in `IMMUTABLE_APPEND_ONLY_TABLES` in `backend/src/infrastructure/database/rls/policies.ts`).

---

## 5. Exact Permission Requirements (Canonical IAM Verification)

All required audit permissions exist in BOTH `dashboard/lib/iam/canonicalCatalog.ts` and `backend/src/modules/rbac/permission-registry.ts` / `role-templates.ts`. Zero drift detected; `canonicalCatalog.ts` requires **no changes**.

| Role Key | `audit.logs.read` | `audit.logs.export` | `audit.governance.manage` |
| --- | :---: | :---: | :---: |
| `platform_owner` | Yes | Yes | Yes |
| `super_admin` | Yes | Yes | Yes |
| `compliance_auditor` | Yes | Yes | Yes |
| `billing_admin` | Yes | Yes | No |
| `platform_operator` | Yes | No | No |
| `operations_manager` | Yes | No | No |
| `technical_operator` | Yes | No | No |
| `readonly_auditor` | Yes | No | No |
| `support_lead` | **No** | **No** | **No** |

*(Backend `platform_owner` & `super_admin` receive `ALL_PLATFORM_KEYS`; `readonly_auditor` receives `READONLY_PLATFORM_KEYS` = all non-deprecated `read`/`view` keys, matching `canonicalCatalog.ts`.)*

---

## 6. Event Taxonomy & Metadata Inventory

### 6.1 `audit_events` Enums
- `scope`: `PLATFORM` | `TENANT`
- `visibility`: `PLATFORM_ONLY` | `TENANT_VISIBLE`
- `actorType`: `PLATFORM_USER` | `TENANT_USER` | `SYSTEM` | `API_CLIENT` | `WEBHOOK`
- `outcome`: `SUCCESS` | `FAILURE` | `DENIED`

### 6.2 Observed Platform `action` Families (non-exhaustive, from `backend/src/modules/platform/`)
- `platform.audit.exported` (note: `platform.audit.export_denied` also emitted on authz failure)
- `platform.organization.*`, `platform.provisioning.*`, `platform.tenant.*`
- `platform.operator.*`, `platform.break_glass.*`, `rbac.role.*`
- `platform.catalog.*`, `platform.feature.*`, `platform.plan.*`, `platform.entitlement_override.*`
- `platform.subscription.*`, `platform.addon.*`, `platform.discount_code.*`, `platform.tax_config.*`, `platform.invoice.*`, `platform.payment.*`, `platform.billing_adjustment.*`, `platform.refund.*`, `platform.credit_note.*`, `platform.dunning.*`, `platform.billing_webhook.*`, `platform.billing_notification.*`, `platform.billing.*`
- `platform.approval.*`, `platform.exception.*`
- `platform.support_ticket.*`, `platform.support_sla_policy.*`, `platform.support_access.*` *(only denial events like `platform.support_access.approve_denied` are emitted to `audit_events`!)*
- `platform.incident.*`, `platform.setting.*`, `platform.monitoring.*`, `platform.notice.*`, `platform.api_client.*`, `platform.webhook.*`, `platform.tenant_integration.*`, `platform.analytics.*`, `platform.oversight.*`, `platform.governance.*`

### 6.3 Observed `resourceType` Values
`campus`, `organization`, `platform_addon`, `platform_analytics`, `platform_api_client`, `platform_approval`, `platform_audit_export`, `platform_billing_adjustment`, `platform_billing_notification`, `platform_billing_webhook_event`, `platform_break_glass`, `platform_catalog`, `platform_control_plane_sweep`, `platform_credit_note`, `platform_discount_code`, `platform_dunning_attempt`, `platform_external_refund`, `platform_feature`, `platform_governance`, `platform_incident`, `platform_invoice`, `platform_module`, `platform_notice`, `platform_operational_exception`, `platform_operator_invitation`, `platform_oversight`, `platform_payment`, `platform_plan`, `platform_provisioning_job`, `platform_refund`, `platform_role`, `platform_setting`, `platform_subscription`, `platform_subscription_addon`, `platform_support_access_grant`, `platform_support_sla_policy`, `platform_support_ticket`, `platform_tax_config`, `platform_tenant_integration`, `platform_user`, `platform_webhook`, `tenant_entitlement_override`, `tenant_registration_review`, `tenant_role`, `tenant_subscription`.

### 6.4 `permission_audit_logs` (`RBAC_AUDIT_ACTIONS`)
`PERMISSION_SYNCED`, `ROLE_CREATED`, `ROLE_UPDATED`, `ROLE_DUPLICATED`, `ROLE_ACTIVATED`, `ROLE_DEACTIVATED`, `ROLE_DELETED`, `ROLE_PERMISSIONS_UPDATED`, `ROLE_SCOPE_UPDATED`, `ROLE_ASSIGNED`, `ROLE_ASSIGNMENT_UPDATED`, `ROLE_REVOKED`, `ROLE_ASSIGNMENT_EXPIRED`, `OVERRIDE_GRANTED`, `OVERRIDE_DENIED_CREATED`, `OVERRIDE_REVOKED`, `OVERRIDE_EXPIRED`, `SUPPORT_ACCESS_REQUESTED`, `SUPPORT_ACCESS_APPROVED`, `SUPPORT_ACCESS_REJECTED`, `SUPPORT_ACCESS_REVOKED`, `SUPPORT_ACCESS_EXPIRED`, `SUPPORT_ACCESS_USED`, `ENTITLEMENT_UPDATED`, `ACCESS_DENIED`.

### 6.5 Support-Access Audit Coverage & Critical Security Debt
- `SUPPORT_ACCESS_*` lifecycle events reside exclusively in `permission_audit_logs` (`GET /rbac/audit-logs`), **not** in `audit_events` (`GET /audit/logs`).
- `GET /rbac/audit-logs` lacks `tenantId`, `targetSupportGrantId`, and pagination support (`TD-SA09-007`), so filtering by grant ID remains client-side on the loaded slice (max 200 per action).
- **`TD-SA09-002` (High — Open):** `inspectTenantUnderTicketGrant` (`platform-support.repository.ts:624`) does not independently enforce binding between the inspected ticket and the active support access grant. SA-10 must surface this explicitly and must not claim complete support-access audit binding or coverage.

---

## 7. Redaction & Data-Exposure Constraints

Inspecting `backend/src/common/utils/redaction.ts` revealed an important gap:
- `BASE_PINO_REDACT_FIELDS` (used for HTTP Pino logging) includes `email`, `phone`, `phoneNumber`, `mobile`, `address`, `homeAddress`, `streetAddress`, `dateOfBirth`, `dob`.
- **`SENSITIVE_KEY_PATTERNS` (used by `redactSensitiveValue()` for `audit_events.metadata`) does NOT include `email`, `phone`, `mobile`, `address`, `homeAddress`, `streetAddress`, `dateOfBirth`, `dob`, `ipAddress`, `userAgent`, `requestBody`, `responseBody`, `body`, `payload`, `headers`, `sessionId`, `session_id`, `credential`, `hash`.**
- Additionally, `GET /audit/logs` returns raw `ipAddress` and `userAgent` columns directly from `audit_events`.
- `GET /rbac/audit-logs` returns raw `previousState`, `newState`, `ipAddress`, and `userAgent` without calling `redactSensitiveValue()`.

**Mandatory SA-10 Frontend Safeguards:**
1. Strict explicit-allowlist projection (`.strip()`) for every `audit_events` row, every `permission_audit_logs` row, and every `platform_audit_exports` receipt before storing in React state.
2. **Never display or export** `ipAddress`, `userAgent`, raw request/response bodies, credentials, tokens, session IDs, passwords, recovery codes, API keys, secrets, or personal contact/identity PII (`email`, `phone`, `address`, `dob`, `nin`, `bvn`, `ssn`, etc.).
3. Flatten only approved safe scalar `metadata` entries with recursive key-pattern + value redaction (`[REDACTED]` or omission for blocked container keys like `requestBody`, `responseBody`, `headers`, `body`, `payload`, `raw`).
4. Strip unsafe control characters (`<= 0x1F`, `0x7F`) on displayed text; render strictly as escaped React text (zero HTML injection).
5. Enforce formula-injection neutralization (`sanitizeCsvCell`) on all client-generated CSV exports.
6. Zero mutation controls (read-only immutable viewer; zero edit/delete/replay/restore/triage actions).

---

## 8. Newly Identified Backend Limitations (SA-10 — Read-Only Backend Not Modified)

| ID | Backend Location | Finding | Severity | SA-10 Handling |
| --- | --- | --- | --- | --- |
| `TD-SA10-001` | `platform.controller.ts:1700-1709`, `platform-oversight-monitoring-audit.repository.ts:102-151` | `GET /audit/export` uses non-strict `listAuditLogsQuerySchema`, silently ignores `actorType` and `outcome` in the SQL `WHERE` clause (while persisting them in `platform_audit_exports.filters`!), enforces a hard `.limit(200)` with no truncation header or streaming, and performs DB inserts on `GET` (`platform_audit_exports` + `audit_events`). | Medium/High | Exclude `actorType`/`outcome` from server export query, warn operator when those filters are active, explicitly disclose 200-row cap, require confirmation before GET export, disable retries (`retries: 0`, `retryOnAuthRefresh: false`). |
| `TD-SA10-002` | `platform.schemas.ts:3637`, `platform-oversight-monitoring-audit.repository.ts:57-99` | `GET /audit/logs` omits `meta.total`, supports only exact `eq` match for `action`/`resourceType`, rejects `search`/`status`/`category`/`severity`/`actorId`/`resourceId`/`campusId`/`scope`/`visibility`/`correlationId`/`sortBy` (`422`), fixes order `occurredAt DESC, id DESC`, and omits display names. | Medium | Separate Server Filters vs Loaded-Page-Only Client Filters; zero fabricated totals; optional name lookup only when caller holds `iam.users.read` / `organizations.read`. |
| `TD-SA10-003` | `platform.routes.ts` | No `GET /audit/logs/:id` detail endpoint exists. | Low/Medium | Detail modal displays strictly safe projected fields from the loaded row and discloses endpoint absence. |
| `TD-SA10-004` | `backend/src/common/utils/redaction.ts`, `platform-oversight-monitoring-audit.repository.ts:94` | `redactSensitiveValue()` omits PII/session/raw-body keys (`email`, `phone`, `address`, `dob`, `sessionId`, `requestBody`, `responseBody`, `headers`, `credential`), and `/audit/logs` exposes raw `ipAddress` and `userAgent`. | Medium | Frontend applies strict allowlist projection, omits `ipAddress`/`userAgent`, redacts sensitive/PII metadata keys, and drops unsafe nested payloads. |
| `TD-SA10-005` | `rbac.repository.ts:4369-4393`, `platform-oversight-monitoring-audit.repository.ts:224-232` | Disjoint audit tables (`audit_events` vs `permission_audit_logs` vs `platform_entitlement_audit_logs` vs `platform_audit_exports`). `GET /audit/exports` caps at 50 without pagination or filters. `GET /rbac/audit-logs` caps at 200 without pagination, omits `tenantId`/`targetSupportGrantId` filters (`TD-SA09-007`), omits explicit `redactSensitiveValue()`, and omits explicit `eq(pool, "PLATFORM")` predicate (relying on DB RLS). | Medium | Present `RBAC & Support Access Logs` and `Export Receipts` in separate honestly labeled tabs; apply strict safe projection & redaction client-side; never mix totals or imply cross-table completeness. |
| `TD-SA10-006` | Upstream repos (SA-03..SA-09) | Audit coverage gaps (`TD-SA03-002`, `TD-SA03-003`, `TD-SA04-002`, `TD-SA04-004`, `TD-SA05-002`) and critical support-grant ticket-binding defect (`TD-SA09-002`) remain open. | High (`TD-SA09-002`) | Carry forward unchanged; display explicit notice regarding `TD-SA09-002` on the RBAC/Support Access tab. |
| `TD-SA10-007` | `platform.openapi.ts:439-470, 1745` | OpenAPI spec for `GET /audit/export` does not disclose `.limit(200)` or ignored `actorType`/`outcome`; no backend APIs exist for platform-wide Security Events triage, Compliance Controls, Governance Evidence, or Data Retention/Legal Holds. | Low/Medium | Disclose unsupported governance modules honestly in a dedicated tab with zero fixture fallback. |

Carried-forward technical debt (all remain open in read-only `backend/`):
- **SA-03:** `TD-SA03-001` – `TD-SA03-003`
- **SA-04:** `TD-SA04-001` – `TD-SA04-007`
- **SA-05:** `TD-SA05-001` – `TD-SA05-008`
- **SA-06:** `TD-SA06-001` – `TD-SA06-005`
- **SA-07:** `TD-SA07-001` – `TD-SA07-006`
- **SA-08:** `TD-SA08-001` – `TD-SA08-005`
- **SA-09:** `TD-SA09-001` – `TD-SA09-008` *(incl. high-priority `TD-SA09-002`)*

---

## 9. Proposed SA-10 Implementation Scope (`dashboard/` Only)

1. **Pure audit domain helpers & safe projection:** `dashboard/lib/audit/auditManagement.ts`
   - Backend enums/presets, strict query validation (`queryAuditLogs` vs `exportAuditLogsCsv` excluding ignored `actorType`/`outcome`), safe `.strip()` DTO projection, recursive PII/secret redaction, loaded-page client filters/sorting, loaded-page formula-safe CSV export, sanitized error classifier, safe deep-link parser/builder.
2. **UI components (reusing `platformService`, `platformIamApi`, `lib/utils/csv-export.ts`, and existing UI primitives):**
   - `dashboard/components/audit/AuditErrorBanner.tsx`
   - `dashboard/components/audit/AuditEventDetailLiveModal.tsx`
   - `dashboard/components/audit/AuditLogsLiveView.tsx`
3. **Route gating:** `dashboard/app/audit-logs/page.tsx`
   - API/production mode renders `<Suspense><AuditLogsLiveView /></Suspense>`; legacy mock workspace hard-gated behind `process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`.
4. **Cross-module grounded deep links (additive links only, zero regressions):**
   - `components/billing/actions/BillingOutboxAndAuditPanels.tsx`
   - `components/iam/PlatformUsersLiveView.tsx`
   - `components/operations/ApprovalsLiveView.tsx`
   - `components/operations/ExceptionsLiveView.tsx`
   - `components/support/SupportDeskLiveView.tsx`
   - `components/organizations/OrganizationDetailsLiveView.tsx`
   - `components/catalog/FeaturesCatalogLiveView.tsx` & `TenantEntitlementsLivePanel.tsx`
5. **Focused test suite:** `dashboard/tests/platform-sa10-audit.test.ts`
6. **Verification:** Typecheck, targeted + full ESLint, full `npm test`, production `npm run build`, live isolated backend + headless Chrome verification, and `dashboard/docs/PHASE_SA_10_COMPLETION_REPORT.md`.

**Pre-implementation audit complete. Proceeding to implementation strictly within `dashboard/`.**
