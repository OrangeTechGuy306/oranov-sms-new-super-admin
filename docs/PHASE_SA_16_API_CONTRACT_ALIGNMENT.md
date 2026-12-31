# Phase SA-16 — API Contract Alignment

**Project:** Joey SaaS School Management System  
**Phase:** SA-16 — Super Admin Dashboard Contract Alignment, Remaining Integration Gaps & Production-Bundle Hygiene  
**Date:** 2026-12-31  
**Primary Repository:** `dashboard/` (`backend/` and `frontend/` strictly read-only)  
**Authoritative Backend Baseline:** SA-15 (`backend/docs/PHASE_SA_15_API_CONTRACT_CHANGES.md`)

---

## 1. Old vs New Contract Summary

| Endpoint / Surface | Pre-SA-16 Dashboard Behavior | SA-15 Backend Contract | SA-16 Dashboard Alignment |
| --- | --- | --- | --- |
| `POST /api/platform/v1/audit/exports` | Unused for export creation | New canonical receipt-creation endpoint; `audit.logs.export`; `Idempotency-Key` dedup (`201` create / `200` replay); all filters honored incl. `actorType`/`outcome`; `limit` `1..5000` (default `200`); synchronous `{ exportReceipt, csv, truncation, idempotentReplay }` + `x-audit-export-*` headers | Wired via `platformService.createAuditExport()`; strict request/response schemas (`createAuditExportRequestSchema`, `createAuditExportResponseSchema`); modal-scoped `Idempotency-Key`, UI submission lock, explicit truncation display, uncertain-outcome receipt inspection (`GET /audit/exports`); zero auto-retries |
| `GET /api/platform/v1/audit/export` | Used as receipt-creating export; dropped `actorType`/`outcome`; hardcoded `200` cap; invalidated `audit.exports()` | Strictly read-only (zero DB mutations); enforces `actorType`/`outcome` & `limit` `1..5000`; returns `x-audit-export-receipt-created: "false"`, `x-audit-export-limit`, `x-audit-export-row-count`, `x-audit-export-total-matched`, `x-audit-export-truncated`, and `deprecation` | Retained as optional explicitly labeled "Read-Only Download (GET — No Receipt)"; forwards all filters incl. `actorType`/`outcome`/`limit`; parses all `x-audit-export-*` headers in `platformApiClient.download()`; no longer invalidates `audit.exports()` |
| `GET /api/platform/v1/audit/exports` | `platformAuditExportReceiptSchema` used `.passthrough()` | Returns redacted receipts (no IP/UA) | Tightened to `.strip()`; reused to inspect receipts after uncertain creation outcomes |
| `POST /api/platform/v1/notices/:id/acknowledge` | Gated on `communications.notices.read` | Requires `communications.notices.manage` (read-only → `403`) | Added `canAcknowledgeNotice(can)` requiring `communications.notices.manage`; button disabled with clear tooltip/label when absent; direct `403` handled safely; CSRF preserved |
| `429 Too Many Requests` & `503 Service Unavailable` | `platformApiClient` retried `429` on opted-in reads and `503` on idempotent mutations; `parseRetryAfterSeconds` rounded `0`→`1` and accepted loose floats | Tiered Redis-backed rate limits (`429` + `Retry-After` + `RateLimit-*`); fail-closed `503` (`reasonCode: "RATE_LIMITER_UNAVAILABLE"`, `Retry-After: 30`) on Redis outage for privileged routes | Disabled automatic retries on `429` for ALL methods and on ALL non-safe mutations (even with `Idempotency-Key`); strict integer/HTTP-date `Retry-After` parsing (`0`/malformed → `undefined`, no fabricated countdown); added `isServiceUnavailable` / `isProtectionUnavailable` across `PlatformApiError`, `getUserFriendlyPlatformError`, `auditManagement`, `communicationsManagement`, `billingManagement`, `iamManagement`, and `AuditErrorBanner` |
| `GET /api/platform/v1/monitoring/health` | Schema stripped `overallStatus`, `workerHeartbeatsScanTruncated`, and coverage fields; UI showed `"sampledTenantsCount (limit 25)"` and stale `KEYS`/PG-500 notes | Degraded HTTP `200` on PG failure (`overallStatus: "unhealthy"`); bounded cursor `SCAN` (`workerHeartbeatsScanTruncated`); global SQL snapshot aggregates (`tenantsWithSnapshotsCount`, `totalActiveTenantsCount`, `aggregationScope: "GLOBAL_SNAPSHOTS"`, `isSampled: false`, `coverageComplete`) | Schemas updated (`.strip()` with optional SA-15 fields for backward compat); added `computeSnapshotCoverage()` handling partial/complete/zero-active/missing-metadata/PG-down states without division-by-zero or fabricated counts; UI updated with honest coverage description & stale-snapshot caveat (`TD-SA12-008`) |
| `GET /api/platform/v1/oversight/{students,academics,examinations}` | Coerced missing `isReporting` to `false`; displayed `false (unreliable)` | **Backend bug `SA14-CONTRACT-001` remains OPEN** (`mapOversightResponseWithCompat` still checks `totalStudents`/`totalClasses`/`examPeriodsCount` vs repo output `studentsCount`/`academicClassesCount`/`assessmentsCount`) | Added single shared `deriveOversightReportingStatus()` consumed by `OversightDomainLiveView` & `DataGovernanceLiveView`; derives reporting honestly from canonical repo fields, distinguishes positive / zero / missing / null / degraded, preserves raw `backendIsReporting`, preserves `zeroPii: true` & `.strip()` |
| `GET /api/platform/v1/oversight/tenants` & plan fallbacks | `tenantContractAdapter.ts` defaulted to `"starter"`; `organizationCreationMapper.ts` defaulted to `'plan_starter'` | **Backend bug `SA-GAP-006` remains OPEN** (`platform-oversight-monitoring-audit.repository.ts:1271` falls back to `"plan_starter"`) | Removed dashboard-side starter fallbacks (`"UNASSIGNED"` / `"Unassigned (plan metadata missing)"`); added `classifyOversightPlanDisplay()` flagging `plan_starter` from `/oversight/tenants` as potentially backend-defaulted (`Verify (SA-GAP-006)`) |

---

## 2. Additional SA-15 Contracts Reviewed (No Code Change Needed or Copy-Only)

| SA-15 Contract | Review Outcome |
| --- | --- |
| `GET /api/platform/v1/system/status` (`security: []`, 6 static keys) | Compatible — `platformSystemStatusDtoSchema` expects exact 6 static keys. |
| `PUT /api/platform/v1/settings/:key` (4 strict schemas, protected-key `403`, unknown `400`, redacted responses) | Compatible — `settingsManagement.ts` already restricts editing to the exact 4 seeded keys, locks internal markers read-only, and redacts rendered values. |
| `POST /api/platform/v1/integrations/tenants/:id/reconnect` (`503` fail-closed) | Compatible — intentionally withheld in `platformIntegrationsApi.ts`; payment gateways (`paystack`, `flutterwave`, `stripe`) remain disabled. |
| `POST /api/platform/v1/integrations/tenants/:id/health-check` (`latencyMs: null`, `UNKNOWN`) | Compatible — schema permits nullable `latencyMs` and `UNKNOWN`. |
| `POST /api/platform/v1/monitoring/sweep` (disabled manual HTTP `503`) | Compatible — withheld in `platformSystemHealthApi.ts`. Updated stale copy in `CommunicationsLiveView.tsx` noting manual HTTP sweep is disabled. |
| Audit allowlist redaction (`ipAddress` / `userAgent` omitted from standard audit responses) | Compatible — `AuditLogsLiveView`, `auditManagement`, and `platformIamApi` strip or optionalize IP/UA; `PlatformActiveSessionsPanel` and `OperatorDetailLiveModal` read live auth session endpoints (not audit events). |
| `GET /api/platform/v1/support/tickets/:id/inspect` (`TD-SA09-002` / `TD-SA09-001`) | Compatible — dashboard sends explicit canonical `?permission=organization.view` and surfaces `403` denials cleanly. |

---

## 3. Canonical Permission Alignment

- Verified `communications.notices.read` and `communications.notices.manage` exist verbatim in `dashboard/lib/iam/canonicalCatalog.ts`.
- Zero new permissions invented; zero role template modifications performed.
- `dashboard/lib/iam/rbac.ts` JSDoc updated from `"all 28 Super Admin Console routes"` to `"all 38 Super Admin Console route policies"` (`SA14-DOC-001`).

---

## 4. Audit Export State Fidelity Note

The synchronous SA-15 `POST /api/platform/v1/audit/exports` contract commits the receipt and returns `{ exportReceipt, csv, truncation, idempotentReplay }` immediately (or fails with HTTP error). It does **not** return async job states such as `queued` or `processing`. Accordingly, SA-16 represents only truthful supported states:

- `request_accepted_submitting` (in-flight lock; awaiting server confirmation)
- `completed` (HTTP `201`, durable receipt saved)
- `replayed` (HTTP `200` / `Idempotency-Replayed: true`, existing receipt returned)
- `failed` (explicit error incl. `403`, `422`, `429`, or fail-closed `503 RATE_LIMITER_UNAVAILABLE`)
- `uncertain` (network drop, timeout, `retrySkipped`, or `5xx` where commit status is unknown — links directly to `GET /audit/exports` receipt inspection and preserves the same `Idempotency-Key` for safe manual retry)
- Truncation flagged independently via backend `truncation.truncated` / `x-audit-export-truncated` with exact `exportedCount` of `totalMatched`.
