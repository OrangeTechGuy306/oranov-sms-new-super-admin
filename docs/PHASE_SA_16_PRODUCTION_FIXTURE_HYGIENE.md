# Phase SA-16 — Production Fixture & Mock Dependency Hygiene

**Project:** Joey SaaS School Management System  
**Phase:** SA-16 — Super Admin Dashboard Contract Alignment, Remaining Integration Gaps & Production-Bundle Hygiene  
**Finding:** `SA14-HYG-002`  
**Date:** 2026-12-31  
**Primary Repository:** `dashboard/` (`backend/` and `frontend/` strictly read-only)

---

## 1. Pre-SA-16 Dependency Audit Findings

Static import-graph analysis across `dashboard/{app,components,lib,hooks}` identified the exact root chains pulling `INITIAL_*` fixtures and `platform-store.ts` into production routes:

1. **`app/layout.tsx` → `AppShell.tsx` → `Sidebar.tsx` → `hooks/usePlatformChromeMetrics.ts` → `lib/api/platformService.ts` → `platform-store.ts` + `lib/data/{student,academic}-oversight-fixtures.ts` + `lib/data/examination-governance-fixtures.ts`:** Pulled all **16** fixture/store modules into the root layout and every LiveView.
2. **`app/layout.tsx` → `AppShell.tsx` → `PlatformStoreContext.tsx` → `platform-store.ts`:** Mounted the full fixture store unconditionally even in production API mode.
3. **`PlatformAuthContext` → `lib/auth/platformAuthService.ts` & `lib/auth/platformAuthFlowService.ts` → `lib/auth/platformDemoAccounts.ts` → `lib/iam/fixtures.ts` (`ENHANCED_PLATFORM_USERS`):** Pulled mock operator records into **34 / 39** `*LiveView.tsx` components.
4. **25 dual-mode `app/**` files and 37 mock-only `components/` files** imported `usePlatformStore` directly from `PlatformStoreContext.tsx`, chaining `platform-store.ts` into those pages.
5. **No `index.ts` barrel exports** were found re-exporting fixture or store modules.

*(Consistent with SA-16 policy, none of the 157 legacy/mock-only component files were deleted — the objective is production-bundle isolation while preserving explicit development/demo mode and existing tests.)*

---

## 2. Production Isolation Changes Applied

| File / Area | Change | Effect |
| --- | --- | --- |
| `components/providers/platformStoreCore.tsx` *(new)* | Created production-safe, zero-fixture core holding `ToastMessage`, `PlatformStoreContext`, `usePlatformStore`, and `PlatformProdStoreProvider` (real toast state + empty read-only arrays + fail-closed mutation stubs returning `{ success: false, error: 'Mock store is disabled in production/API mode.' }`). | Zero imports of `platform-store.ts` or any fixture module. |
| `components/providers/PlatformStoreContext.tsx` | Preserved verbatim `guardPerm` / actor precedence / dev store actions (`p09HardeningReadiness.test.ts` intact); imports `PlatformStoreContext` from `platformStoreCore` and re-exports `usePlatformStore` & `ToastMessage`. | Full dev/test compatibility preserved. |
| `components/layout/AppShell.tsx` | Renders `PlatformProdStoreProvider` in production (`NODE_ENV === 'production'`) and API mode; lazily loads `PlatformStoreProvider` via `next/dynamic` ONLY when `NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`. | Severs `platform-store.ts` from production root layout. |
| `components/layout/Sidebar.tsx`, `TopBar.tsx`, **25** `app/**` files, **37** `components/` files | Switched `usePlatformStore` import path from `PlatformStoreContext` to `platformStoreCore`. | Removes static `platform-store.ts` edge from all 47 pages. |
| `lib/api/platformService.ts` | Removed all 4 top-level fixture/store imports; moved `platformStore` and `INITIAL_*_OVERSIGHT_DATA` into `process.env.NODE_ENV === 'production'`-guarded lazy `await import(...)` inside dev-only `mock:` callbacks. | Severs all 16 fixture modules from `platformService.ts` static graph while preserving dev/test mock mode. |
| `lib/auth/platformAuthFlowService.ts` | Switched role lookup to `CANONICAL_PLATFORM_ROLES` / `toUiPlatformRole` from `@/lib/iam/canonicalCatalog`; lazy-imports `platformDemoAccounts` only inside non-production `verifyInvitation`. | Removes static `lib/iam/fixtures.ts` import from auth flow service. |
| `lib/auth/platformAuthService.ts` | Moved `platformDemoAccounts` imports into `NODE_ENV !== 'production'`-guarded dynamic `import('./platformDemoAccounts')` inside async mock branches (`restoreSession`, `initiateLogin`, `completeTwoFactor`). | Removes `ENHANCED_PLATFORM_USERS` from all LiveViews. |
| `app/login/page.tsx` | Lazy-loads `getPlatformDemoAccounts()` inside `useEffect` only when `NODE_ENV !== 'production' && devControlsEnabled`. | Removes static `lib/iam/fixtures.ts` edge from `/login`. |

---

## 3. Before vs After Static Dependency Graph

| Scope | Before SA-16 | After SA-16 |
| --- | :---: | :---: |
| `app/layout.tsx` static fixture/store modules | `16` | **`0`** |
| `*LiveView.tsx` files statically reaching fixtures/store | `34 / 39` | **`0 / 39`** |
| `app/**/page.tsx` reaching `platform-store.ts` statically | `26+` (all routes via `layout`) | **`0 / 47`** |
| `app/**/page.tsx` completely free of ALL static fixture/store imports | `0 / 47` (via `layout`) | **`41 / 47`** |

---

## 4. Remaining Legitimate Development / Dual-Mode Static Imports (Documented Honestly)

Six `app/**/page.tsx` files still statically reference domain-specific non-store fixture modules solely inside their gated non-production mock view components:

1. `app/academic-oversight/page.tsx` → `lib/academic-oversight/evaluator.ts` → `lib/data/initial-data.ts`, `lib/monetization/fixtures.ts`
2. `app/examination-governance/page.tsx` → `lib/examination-governance/evaluator.ts` → `lib/data/initial-data.ts`, `lib/monetization/fixtures.ts`
3. `app/communications/page.tsx` → `TemplateEditorModal.tsx`, `TemplatePreviewModal.tsx` → `lib/communications/fixtures.ts` (`TEMPLATE_VARIABLE_REGISTRY`)
4. `app/integrations/page.tsx` → `CreateApiClientModal.tsx`, `TestDeliveryModal.tsx`, `CreateWebhookEndpointModal.tsx`, `IntegrationDocsTab.tsx` → `lib/integrations/fixtures.ts` (`API_SCOPES_CATALOGUE`, `WEBHOOK_EVENT_CATALOGUE`)
5. `app/support/page.tsx` → `CreateTicketModal.tsx`, `TicketRegistryPanel.tsx`, etc. → `lib/support/fixtures.ts` (`SUPPORT_CATEGORIES`)
6. `app/system-health/page.tsx` → `AlertRulesWorkspace.tsx`, `MetricExplorerWorkspace.tsx` → `lib/system-health/fixtures.ts` (`METRIC_DEFINITIONS`)

Additionally, **`platform-store.ts`** and **`lib/data/*-fixtures.ts`** remain intentionally in the repository to support explicit non-production development demo mode (`NEXT_PUBLIC_PLATFORM_DATA_SOURCE=mock`) and the existing unit test suites (`p03`, `p04`, `p05`, `p06`, `p08`, `p09`, `platform-store*`, `academic-oversight`, `student-oversight`, `examination-governance`).

---

## 5. Production Build & Runtime Bundle Verification (Honest Assessment)

Because Next.js 16 Turbopack still emits separate async `.next/static/chunks/*.js` files for dynamic `import(...)` expressions even inside `NODE_ENV === 'production'` early-return branches, disk-level scanning of `dashboard/.next/static/chunks/` (7.2 MB total) still found unreferenced async chunk files and two dual-mode static chunks:

- **Static HTML `<script>` verification:**
  - `/`, `/audit-logs`, `/login`, `/organizations`, `/support`, `/student-oversight`, `/academic-oversight` HTML files reference **`0`** of `platform-store.ts` (`1x_t_gz20hnw9.js`), `student-oversight-fixtures.ts` (`1xoqzob6es-4r.js`), `integrations/fixtures.ts` (`1hug6vmrparud.js`), `system-health/fixtures.ts` (`387xcrmh8tzt3.js`), or `support/fixtures.ts` (`0eyb6n9mrdz-l.js`).
  - `/integrations` HTML references `1hug6vmrparud.js` (`integrations/fixtures.ts`) and `/system-health` HTML references `387xcrmh8tzt3.js` (`system-health/fixtures.ts`) because their mock sub-views are still statically imported in those two `page.tsx` files.
- **Runtime chunk loader thunk note:** `3wquyusluua6a.js` contains Turbopack's lazy `import()` chunk-loader thunks pointing to `1x_t_gz20hnw9.js` and `1xoqzob6es-4r.js`. Because every branch guarding those imports is hard-gated on `process.env.NODE_ENV !== 'production'`, headless Chrome confirmed **`downloadedFixtureChunks: []`** (zero fixture chunks downloaded at runtime across all 7 production scenarios on `/organizations/<uuid>` and `/login`).
- **Complete disk-level elimination note:** Complete removal of those async chunk files from `.next/static/chunks/` on disk would require a dedicated follow-up phase (e.g., splitting mock `app/**/page.tsx` branches into `next/dynamic` client sub-modules and/or Webpack/Turbopack production `resolveAlias` stubs pointing to empty modules). No speculative build-alias hack was introduced in SA-16.

---

## 6. Runtime & API-Mode Safety Guarantees

Verified in `tests/platform-sa16-alignment.test.ts` and existing `tests/platform-sa02-overview-analytics-chrome.test.ts`:

- `getPlatformDataSourceMode()` hard-returns `"api"` whenever `process.env.NODE_ENV === "production"`.
- `setPlatformDataSourceOverride()` and `setPlatformMockFaultInjector()` are no-ops in production.
- `platformService.listOrganizations()` rejects with the real HTTP `500` error in API mode (zero fixture fallback).
- `PlatformProdStoreProvider` returns empty read-only collections and fail-closed mutation stubs (`{ success: false, error: 'Mock store is disabled in production/API mode.' }`).
