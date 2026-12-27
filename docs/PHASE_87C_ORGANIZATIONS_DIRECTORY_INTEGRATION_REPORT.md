# Phase 87C Dashboard Report — Super Admin Organizations Directory Integration

**Date:** 2026-12-26  
**Final Status:** **`PHASE_87C_PARTIAL`**  
**Canonical Backend Report:** [`../../backend/docs/PHASE_87C_ORGANIZATIONS_DIRECTORY_INTEGRATION_REPORT.md`](../../backend/docs/PHASE_87C_ORGANIZATIONS_DIRECTORY_INTEGRATION_REPORT.md)  
**Prior Phase:** Phase 87B remains **`PHASE_87B_PARTIAL`**.

---

## Summary of Dashboard Changes

- **`dashboard/lib/api/contracts.ts`** — Added optional nullable fields (`legalName`, `customDomain`, `ownershipType`, `institutionCategories`, `contactEmail`, `city`, `stateOrProvince`, `maxCampuses`) to `platformOrganizationSummarySchema` matching real `organizations` columns returned by `GET /api/platform/v1/organizations`.
- **`dashboard/lib/organizations/organizationsDirectoryMapper.ts`** *(new)* — Pure query builder (allowlisting the 12 canonical `lifecycleStatus` values, 8 backend `INSTITUTION_TYPES`, valid 2-letter ISO country codes, `120`-char search cap, and `1–100` limit), honest DTO-to-row mapper (preferring `institutionType` so `NURSERY_PRIMARY` is not collapsed to `"combined"`), empty-state classifier, and error sanitizer reusing `sanitizeOverviewError`.
- **`dashboard/hooks/usePlatformOrganizationsDirectory.ts`** *(new)* — Auth-gated, abort-safe React hook with `300ms` search debounce, instant clear/reset, synchronous page reset on filter changes, `scopeKey` isolation across operator/permission changes, `page > totalPages` clamping, row clearing on `401`/`403`/`502`, optional `billing.subscriptions.read`-gated `GET /api/platform/v1/plans` name lookup, and `platformQueryInvalidator` subscription.
- **`dashboard/components/ui/DataTable.tsx`** — Added optional backwards-compatible `pagination` (`DataTableServerPagination`) prop for server-side pagination and transition disabling while preserving client-side mode and WCAG attributes.
- **`dashboard/components/ui/SearchFilterBar.tsx`** — Added optional backwards-compatible `searchMaxLength` and `hasActiveFilters` props.
- **`dashboard/app/organizations/page.tsx`** — Renders `OrganizationsDirectoryLiveView` in API mode (and unconditionally in production) with zero `usePlatformStore()` calls, zero mock lifecycle buttons, zero mock CSV export, and zero fabricated domains/columns. Preserves `OrganizationsDirectoryMockView` solely for explicit non-production mock/fixture mode.
- **`dashboard/tests/organizations-directory-integration.test.ts`** *(new)* — 14 tests covering retrieval, DTO mapping, search, supported filters, pagination, empty directory, empty search/filter results, error sanitization, retry, session refresh/expiry, `401`/`403`, `502 INVALID_RESPONSE`, production mock isolation, and permission enforcement.

## Verification

| Check | Exit Code | Result |
|---|---:|---|
| `npm test` | `0` | **`644/644` PASS** (`192` suites; includes `14/14` Phase 87C tests) |
| `npx tsc --noEmit` | `0` | **`0` errors** |
| `npm run lint` | `0` | **`0` errors** (`458` pre-existing warnings; **`0` warnings** across all 7 created/modified files) |
| `npm run build` | `0` | **PASS** (`98/98` pages, Next.js 16.4.6 Turbopack) |
| Live unauth / spoofed-header probes (`127.0.0.1:4000`) | `0` | **`/organizations` & `/plans` → `401`; spoofed `X-Tenant-ID` / `X-Organization-ID` → `403`** |

## Outstanding Items

See Sections 8 and 9 of [`../../backend/docs/PHASE_87C_ORGANIZATIONS_DIRECTORY_INTEGRATION_REPORT.md`](../../backend/docs/PHASE_87C_ORGANIZATIONS_DIRECTORY_INTEGRATION_REPORT.md) for the backend `lifecycleStatus` schema validation note, `search` scope (`name`, `code`, `slug` only), unsupported legacy filters/columns, remaining mock dependencies outside Phase 87C scope (`Sidebar.tsx`, `TopBar.tsx`, `AppShell.tsx`, `/organizations/[organizationId]`, `/organizations/new`), and pending operator-authenticated live browser verification against `sms_dev`.
