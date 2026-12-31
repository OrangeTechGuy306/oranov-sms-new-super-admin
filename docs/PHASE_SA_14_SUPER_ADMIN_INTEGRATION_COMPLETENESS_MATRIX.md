# Phase SA-14 — Super Admin Integration Completeness Matrix

**Project:** Joey SaaS School Management System  
**Phase:** SA-14 — Super Admin Orphaned Pages, API Endpoint Coverage & 100% Integration Gap Audit  
**Execution Mode:** Audit Only — Zero Application Code Changes  
**Audit Date:** 2026-12-31

---

## 1. Transparent Counting Methodology & Formulas

Every percentage below shows its exact numerator and denominator. Zero missing or partially integrated features are silently excluded to inflate percentages.

| Metric # | Metric | Value | Formula / Source |
| ---: | --- | ---: | --- |
| 1 | Total Super Admin routes (`app/**/page.tsx`) | **47** | Filesystem scan of `dashboard/app/**/page.tsx` |
| 2 | Total accessible routes | **47** | `33` Sidebar + `9` auth/error guards + `5` dynamic/nested links |
| 3 | Total orphaned routes | **0** | `47 - 47` |
| 4 | Total page modules (functional groups) | **15** | Auth, Overview/BI, Orgs, Provisioning, IAM, Catalog, Billing, Ops, Support, Audit, Comms, Settings, Integrations, Privacy/Oversight, Health |
| 5 | Total API-mode tabs / sub-tabs & filter-tab options | **83** tab/option defs *(~`58` primary workspace tabs across 13 tabbed `*LiveView`s)* | Regex scan of `{ id, label }` defs in API-mode reachable components |
| 6 | Total interactive elements in API-mode components | **582** buttons, **78** forms, **103** `<Link>`s | Static scan of `109` API-mode reachable component files |
| 7 | Total backend endpoints relevant to Super Admin | **208** | `207` `/api/platform/v1/*` + `1` `/api/v1/public/platform-billing/webhooks/:provider` (excl. `2` health + `11` tenant-facing) |
| 8 | Backend endpoints connected & fully used | **189** | `189 / 208` (**90.9%**); excl. 3 deprecated/410 + 1 S2S = `189 / 204` (**92.6%**) |
| 9 | Backend endpoints connected but partially used | **6** | `5` `/auth/accounts/:pool/*` (`platform` only) + `1` `/billing/payments/checkout` (non-gateway only) |
| 10 | Backend endpoints not connected | **13** | `4` unwrapped auth + `1` gateway-only verify + `3` withheld + `1` superseded `/readiness` + `3` deprecated/410 + `1` S2S webhook |
| 11 | Total dashboard callable API wrapper methods | **222** | Across 12 API modules in `dashboard/lib/api/` |
| 12 | API wrapper methods with no API-mode UI consumer | **9** | `2` dead + `4` test-only + `3` mock-only legacy (all in `platformService.ts`) |
| 13 | Visible UI actions without backend support | **0** live fake buttons *(~`18` explicit `Unavailable`/`Withheld` panels)* | Zero placeholder `onClick={() => {}}`; unsupported actions are honestly omitted/labeled |
| 14 | Backend-supported features missing from UI | **10** | `3` `/auth/verify-email`+`resend`, `1` `/auth/mfa/disable` (3 optional roles), `5` `/auth/accounts/tenant/*`, `1` gateway `payments/:id/verify` (plus `3` withheld & `1` superseded) |
| 15 | Fixture/mock-dependent production paths (API/prod mode) | **0 / 47 routes** | Hard-gated behind `NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'` (`157` mock-only component files remain in repo, `SA14-HYG-002`) |
| 16 | Missing pages / sub-pages | **4 recommended P2** (+ 5 optional P3) | `/verify-email`, `/approvals/[approvalId]`, `/support/tickets/[ticketId]`, `/subscriptions/invoices/[invoiceId]` |
| 17 | Permission-mapping / RBAC gaps | **6** | `4` stricter route policies (`SA-GAP-011`), `1` read-perm on `POST /notices/:id/acknowledge` (`SA14-SEC-001`), `1` unauth `GET /system/status` (`SA14-SEC-002`) *(+ `3` hidden billing perms on withheld `sweep`, `TD-SA12-007`; 69/69 catalog parity exact)* |
| 18 | Unresolved production / security blockers | **11** (consolidated debt) + **2** external launch deps | Led by **`TD-SA09-002`**, `TD-SA09-001`, `TD-SA05-008`, `TD-SA10-001`, `TD-SA10-004`, `TD-SA11-001`, `TD-SA11-003`, `TD-SA11-005`, `TD-SA12-005`, `TD-SA12-007`, `TD-SA05-003` (conditional), plus `TD-SA07-005` / payment gateways |

---

## 2. Coverage Dimensions (Never Inflated)

| Dimension | Numerator / Denominator | Percentage | Formula & Caveat |
| --- | :---: | :---: | --- |
| **Routes — Reachability** | `47 / 47` | **100.0%** | Zero orphaned routes (`0` broken links). Quick Find covers `26 / 33` Sidebar routes (**78.8%** — `SA14-NAV-001`). |
| **Routes — Live API Integration (Strict Complete)** | `24 / 45` *(excl. 2 static)* | **53.3%** | `24 / 47 = 51.1%` including static `/403` & `/access-denied`. Remaining `21` routes are backend-limited partial views. |
| **Routes — Zero Fixture Fallback (API/Prod)** | `47 / 47` | **100.0%** | Verified zero fixture-only routes in API/prod mode (`0` silent mock fallbacks). |
| **Backend Endpoints — Applicable SA Surface** | `189 / 204` *(fully)*; `195 / 204` *(incl. 6 partial)* | **92.6%** *(fully)* / **95.6%** *(incl. partial)* | Excludes `3` deprecated/410 + `1` S2S webhook. Strict `189 / 208 = 90.9%` over all 208 endpoints. |
| **Backend Endpoints — Safe Unblocked (Excl. Withheld)** | `189 / 200` | **94.5%** | Excludes `3` deprecated/410 + `1` S2S + `3` withheld + `1` superseded `/readiness`. Remaining gaps: `4` auth self-service, `1` gateway verify, `6` partial (`5` tenant-pool, `1` gateway checkout). |
| **UI Actions — Live Backend-Backed (Existing Controls)** | `100%` of live buttons wired *(no fake buttons)* | **N/A** *(backend-limited)* | Live controls call real endpoints; `~18` unsupported domains/actions render `Unavailable` / `Withheld` instead of fake controls. |
| **Business Workflows — End-to-End SaaS Product** | Partial (Core local control plane works; external/enterprise engines absent) | **~68–72% est.** *(qualitative)* | Missing real email, online payment gateways, OAuth, cloud provisioning, runtime break-glass, admin MFA reset, retention/deletion engine, observability metrics/alerts, scheduled usage snapshots, CS/KB/CSAT. |
| **RBAC — Catalog Parity** | `69/69` perms, `9/9` roles, `6/6` MFA roles | **100.0%** | Exact parity with backend `permission-registry.ts` & `role-templates.ts`. |
| **RBAC — Route Policy Alignment** | `34 / 38` aligned | **89.5%** | `4` deliberately stricter policies remain (`SA-GAP-011`). |
| **Code Hygiene — Component Live Ratio** | `104 / 261` | **39.8%** | `157 / 261` (**60.2%**) components are unreachable legacy mock-only files (`SA14-HYG-002`). |
| **Overall Super Admin Integration Readiness** | **NOT 100% Production-Ready** | **Frontend Baseline Complete; Backend/Prod Blocked** | **Why NOT 100%:** `TD-SA09-002` + 10 other blockers, 4 unwrapped auth endpoints, 6 partial endpoints, 21 backend-limited routes, 7 missing Quick Find entries, and 157 legacy mock components. |

---

## 3. Module-by-Module Completeness Matrix (All 15 Modules)

| # | Module | Routes | Complete | Partial | Static | Backend Endpoints | Fully Connected | Partially Connected | Not Connected / Withheld / Dep. | RBAC Parity | Prod Blocker? |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 1 | Auth / MFA / Sessions / CSRF | 10 | 8 | 0 | 2 | 29 | 20 | 5 (`pool=tenant`) | 4 (`verify-email`×2, `resend`, `mfa/disable`) | Self-auth / exact | No *(external email for reset)* |
| 2 | Overview & Analytics | 2 | 1 | 1 | 0 | 2 | 2 | 0 | 0 | `SA-GAP-011` (`2` stricter) | No |
| 3 | Organizations & Registration | 3 | 2 | 1 | 0 | 10 | 10 | 0 | 0 | Exact | No |
| 4 | Tenant Lifecycle & Provisioning | *(in #3)* | — | — | — | 7 | 6 | 0 | 1 (superseded `/readiness`) | Exact | No *(local PG only)* |
| 5 | Platform Users, IAM & RBAC | 1 | 0 | 1 | 0 | 35 | 32 | 0 | 3 (1 dep. + 2 `410`) | Exact 69/9/6 | **YES (`TD-SA05-003`, `TD-SA05-008`)** |
| 6 | Plans, Modules & Entitlements | 4 | 3 | 1 | 0 | 21 | 21 | 0 | 0 | Exact | No |
| 7 | Subscriptions & Billing | 15 | 8 | 7 | 0 | 41 | 38 | 1 (`checkout`) | 2 (`verify`, S2S webhook) | `SA-GAP-011` (`2` stricter) | **YES (`TD-SA07-005` + gateways)** |
| 8 | Approvals & Exceptions | 2 | 0 | 2 | 0 | 8 | 8 | 0 | 0 | Exact | No |
| 9 | Support & Access Grants | 1 | 0 | 1 | 0 | 8 | 8 *(unsafe!)* | 0 | 0 | Exact (SA-13) | **YES — HARD (`TD-SA09-002`)** |
| 10 | Audit Logs & Receipts | 1 | 0 | 1 | 0 | 3 | 3 | 0 | 0 | Exact | **YES (`TD-SA10-001`, `TD-SA10-004`)** |
| 11 | Communications & Notices | 1 | 0 | 1 | 0 | 5 | 5 | 0 | 0 | `SA14-SEC-001` | **YES (`TD-SA11-001`)** |
| 12 | Platform Settings | 1 | 0 | 1 | 0 | 2 | 2 | 0 | 0 | Exact | **YES (`TD-SA11-003`)** |
| 13 | Integrations Hub | 1 | 0 | 1 | 0 | 14 | 13 | 0 | 1 (`reconnect` withheld) | Exact | **YES (`TD-SA11-005`)** |
| 14 | Data Gov, Privacy & Zero-PII Oversight | 4 | 0 | 4 | 0 | 17 | 16 | 0 | 1 (`support-inspect` withheld) | Exact | No *(privacy caveats)* |
| 15 | System Health & Monitoring | 1 | 0 | 1 | 0 | 6 *(incl. `system/status`)* | 5 | 0 | 1 (`sweep` withheld) | `SA14-SEC-002` | **YES (`TD-SA12-005`, `TD-SA12-007`)** |
| **Total** | **15 Modules** | **47** | **24** | **21** | **2** | **208** | **189** | **6** | **13** | **69/9/6 exact** | **11 debt blockers** |

*(Note: Row #14 combines 1 `/data-governance` + 3 standalone oversight pages; Row #5 counts 14 IAM/users + 21 RBAC endpoints = 35; Row #15 counts 5 `/monitoring/*` + 1 `/system/status` = 6; Row #6 counts `/features` + `/subscriptions/plans*` (`3`) = 4 routes, and includes `/subscriptions/:tenantId/addons` (`2`) inside its 21 endpoints; Row #7 holds the remaining 40 subscription/billing endpoints + 1 public billing webhook = 41.)*
