# Phase 87B Dashboard Report — Super Admin Platform Overview Integration

**Date:** 2026-12-26  
**Final Status:** **`PHASE_87B_PARTIAL`**  
**Canonical Backend Report:** [`../../backend/docs/PHASE_87B_PLATFORM_OVERVIEW_INTEGRATION_REPORT.md`](../../backend/docs/PHASE_87B_PLATFORM_OVERVIEW_INTEGRATION_REPORT.md)

---

## Summary of Dashboard Changes

- **`dashboard/lib/api/contracts.ts`** — Added Zod schemas for `/analytics`, `/monitoring/health`, `/audit/logs`, `/approvals`, `/exceptions`, and `/support/tickets`, including strict numeric-or-decimal-string validation for PostgreSQL `bigint` fields (`numericOrNumericStringSchema`).
- **`dashboard/lib/api/platformService.ts`** — Added typed methods reusing `platformApiClient` and `validateApiResponse`: `getPlatformAnalytics`, `getSystemMonitoring`, `listAuditLogs`, `listApprovals`, `listExceptions`, and `listSupportTickets`.
- **`dashboard/lib/overview/platformOverviewMapper.ts`** *(new)* — Pure mapping layer for KPIs (with `null` → `—` honesty), minor-unit currency formatting, 12-state lifecycle distribution, plan distribution, 4 infrastructure readiness rows, PII/secret-stripped audit preview, 10 operational queues, and defensive error sanitization.
- **`dashboard/hooks/usePlatformOverview.ts`** *(new)* — Auth-aware, abort-safe React hook coordinating parallel fetches gated by effective permissions (`suppressForbiddenHandler: true` on secondary endpoints), `scopeKey` isolation on account/permission changes, `platformQueryInvalidator` subscription, and safe manual refresh/retry.
- **`dashboard/components/operations/PlatformOperationsQueues.tsx`** — Added optional `mode="live"` and `queueStatusMap` props providing per-queue loading, `403` restricted, error/retry, truncation, source-note, and `"Live Backend Queues"` badge states while keeping mock-mode callers backwards compatible.
- **`dashboard/app/page.tsx`** — Renders `PlatformOverviewLiveView` in API mode (and unconditionally in production) with zero dependency on `PlatformStoreContext`. Keeps `PlatformOverviewMockView` strictly gated to non-production explicit mock/fixture mode.
- **`dashboard/tests/platform-overview-integration.test.ts`** *(new)* — Added 9 tests covering live API requests, response-to-widget mapping, empty/null states, error sanitization & retry, single-flight session refresh/expiry, `403` handling, `502 INVALID_RESPONSE` schema rejections, live-vs-mock isolation, and auth-readiness / partial-permission guards.

## Verification

| Check | Exit Code | Result |
|---|---:|---|
| `npm test` | `0` | **`629/629` PASS** (`191` suites) |
| `npx tsc --noEmit` | `0` | **`0` errors** |
| `npm run lint` | `0` | **`0` errors** (`458` pre-existing warnings) |
| `npm run build` | `0` | **PASS** (`98/98` pages, Next.js 16.4.6 Turbopack) |
| Live unauth endpoint probes (`127.0.0.1:4000`) | `0` | **`10/10` → `401`; spoofed `X-Tenant-ID` → `403`** |

## Running Live Locally Against Persistent Backend

Set `PLATFORM_API_PROXY_TARGET=http://127.0.0.1:4000` (with `NEXT_PUBLIC_DATA_SOURCE=api` and `NEXT_PUBLIC_USE_MOCK_AUTH=false`, the defaults) when running `dashboard/` so requests to `/api/platform/v1/*` proxy same-origin with HttpOnly cookies intact. Note that `AppShell.tsx` retains its global simulation banner because other Super Admin modules remain in mock mode until subsequent phases.

## Outstanding Items

See Sections 4, 6, and 7 of [`../../backend/docs/PHASE_87B_PLATFORM_OVERVIEW_INTEGRATION_REPORT.md`](../../backend/docs/PHASE_87B_PLATFORM_OVERVIEW_INTEGRATION_REPORT.md) for the full endpoint-to-widget mapping, omitted legacy sub-metrics without backend endpoints, backend currency/exception-count caveats, and pending operator-authenticated browser E2E verification.
