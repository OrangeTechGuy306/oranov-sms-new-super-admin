# Phase SA-14 — Super Admin Orphaned Pages, Routes & UI Controls Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-14 — Super Admin Orphaned Pages, API Endpoint Coverage & 100% Integration Gap Audit  
**Execution Mode:** Audit Only — Zero Application Code Changes  
**Audit Date:** 2026-12-31  
**Primary Inspected Repositories:** `dashboard/` (`main` @ `4b1c514610864b18339d40f3fc77a8db91c92633`), `backend/` (`main` @ `6d9a12481bb0726f15ccf8a2af2531c0ad3133df`)  
**Read-Only Baseline Verified:** `frontend/` (`main` @ `6b49e341582f0e877db0b8bcc57ea1c8201de8e7`, clean)

---

## 1. Executive Summary

An independent recursive filesystem and AST/import scan of `dashboard/app/`, `dashboard/components/`, `dashboard/hooks/`, and `dashboard/lib/` confirmed:

- **Total Next.js App Router pages (`app/**/page.tsx`):** **`47`** (plus `4` special files: `app/layout.tsx`, `app/loading.tsx`, `app/error.tsx`, `app/not-found.tsx`).
- **Orphaned page routes:** **`0 / 47`** — every page route is reachable via `Sidebar.tsx` (`33`), auth/error guard flows (`9`), or parent-list/action links (`5`).
- **Broken internal links / missing target routes:** **`0`** — zero `href`, `router.push`, `router.replace`, or `redirect` targets point to nonexistent routes.
- **Navigation gap found (`SA14-NAV-001`):** `TopBar.tsx` Quick Find (`PLATFORM_MODULES`) indexes only **`26`** of the **`33`** Sidebar routes, omitting **`7` live billing routes**.
- **Orphaned / legacy mock-only UI components found (`SA14-HYG-002`):** While `0 / 261` component files have zero importers overall, **`152 / 261` (`58.2%`)** component files are **strictly unreachable in API/production mode**, plus **`5`** additional `usePlatformStore` components imported solely inside mock-mode branches of dual-mode `*Client.tsx` wrappers (**`157 / 261` = `60.2%`** legacy mock-only components).
- **Zero fixture-only page routes in API/production mode:** `24` **FULLY_INTEGRATED**, `21` **PARTIALLY_INTEGRATED** (backend-limited with explicit `Unavailable` disclosures), `2` **STATIC_AUTH_ERROR**, `0` **FIXTURE_OR_SIMULATED**.
- **Missing dedicated sub-pages identified:** **`4` recommended P2 deep-linkable routes** (`/verify-email`, `/approvals/[approvalId]`, `/support/tickets/[ticketId]`, `/subscriptions/invoices/[invoiceId]`) plus optional P2/P3 candidates (`/subscriptions/payments/[paymentId]`, `/platform-users/[userId]`, `/exceptions/[exceptionId]`, `/system-health/incidents/[incidentId]`, and `/audit-logs/[eventId]` blocked on `TD-SA10-003`).

---

## 2. Complete 47-Route Inventory

Status legend:
- **Complete** — All supported backend reads and writes wired in API/production mode with zero fixture fallback.
- **Partial** — Backend-supported reads/writes are live, while unsupported sub-tabs, external providers, or backend-omitted features are explicitly disclosed as `Unavailable` / `Withheld` / `Read-Only`.
- **Static** — Intentionally static authorization-error page.
- **Orphaned** — Unreachable by navigation, redirect, or parent link (`0` routes).

| # | Route | Page Component | Navigation | Parent Module | RBAC (`lib/iam/rbac.ts`) | API Integration | Read Operations | Write Operations | Sub-pages | Status | Gap / Notes |
| ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `/login` | `app/login/page.tsx` | Guard redirect / auth link | Auth/MFA/CSRF | Public (`PLATFORM_PUBLIC_AUTH_PATHS`) | Fully live | Session init | `POST /auth/login` | `/2fa`, `/forgot-password` | **Complete** | — |
| 2 | `/2fa` | `app/2fa/page.tsx` | Login challenge redirect | Auth/MFA/CSRF | Public | Fully live | — | `POST /auth/login/2fa`, `/resend` | — | **Complete** | `rememberMe` carried over (SA-01). |
| 3 | `/forgot-password` | `app/forgot-password/page.tsx` | Direct link from `/login` | Auth/MFA/CSRF | Public | Fully live | — | `POST /auth/forgot-password` | `/reset-password` | **Complete** | Local email delivery dev-only (`TD-SA07-005`/`SA-GAP-019`). |
| 4 | `/reset-password` | `app/reset-password/page.tsx` | Email token link / `/forgot-password` | Auth/MFA/CSRF | Public | Fully live | `GET /auth/reset-password/verify` | `POST /auth/reset-password` | — | **Complete** | — |
| 5 | `/accept-invitation` | `app/accept-invitation/page.tsx` | Email invite link | Auth/MFA/CSRF | Public | Fully live | `GET /auth/invitations/verify` | `POST /auth/invitations/accept` | — | **Complete** | — |
| 6 | `/change-password` | `app/change-password/page.tsx` | Restricted-account guard redirect | Auth/MFA/CSRF | Authenticated (allowlisted) | Fully live | Session check | `POST /auth/change-password` | `/mfa-enroll` | **Complete** | — |
| 7 | `/mfa-enroll` | `app/mfa-enroll/page.tsx` | Restricted-account guard redirect | Auth/MFA/CSRF | Authenticated (allowlisted) | Fully live | Session check | `POST /auth/mfa/enroll`, `/verify` | — | **Complete** | No self-service `/auth/mfa/disable` UI for 3 optional-MFA roles (`SA14-AUTH-002`). |
| 8 | `/security/sessions` | `app/security/sessions/page.tsx` | Sidebar + TopBar + User Menu | Auth/MFA/CSRF | Authenticated (self-scope) | Fully live | `GET /auth/sessions` | `DELETE /auth/sessions/:id`, `POST /revoke-others`, `POST /logout-all`, `POST /mfa/recovery-codes/regenerate` | — | **Complete** | Optional MFA disable for non-mandatory roles absent (`SA14-AUTH-002`). |
| 9 | `/403` | `app/403/page.tsx` | Guard / login denial link | Auth/MFA/CSRF | Public | None (static) | Auth context only | Sign-out button | — | **Static** | Intentionally static denial screen. |
| 10 | `/access-denied` | `app/access-denied/page.tsx` | `getSafePlatformHomeRoute()` fallback | Auth/MFA/CSRF | Public | None (static) | Re-export of `/403` | — | — | **Static** | 1-line alias of `/403`; redundant but referenced (`rbac.ts:559`). |
| 11 | `/` | `app/page.tsx` (`PlatformOverviewLiveView`) | Sidebar + TopBar + Brand | Platform Core | `platform.overview.read` | Fully live | `/overview`, `/analytics`, `/monitoring/health`, queues (`approvals`, `exceptions`, `support`, `subscriptions`, `plans`, `audit`) | — (read-only hub) | Quick links | **Complete** | Dual-mode file retains legacy mock view (`usePlatformStore`) behind `!isApiMode` gate. |
| 12 | `/analytics` | `app/analytics/page.tsx` (`PlatformAnalyticsLiveView`) | Sidebar + TopBar | Platform Core | `platform.overview.export` \| `oversight.academics.read` \| `billing.subscriptions.read` *(stricter than backend `platform.overview.read`)* | Partially live | `GET /analytics` | — | — | **Partial** | 10 tabs present; ARPU, churn, trial conversion, payment success rate, SLA/CSAT, communications, audit/governance analytics, campus distributions, and saved report presets are **Unavailable** in backend. Stricter route policy (`SA-GAP-011`). |
| 13 | `/organizations` | `app/organizations/page.tsx` (`OrganizationsDirectoryLiveView`) | Sidebar + TopBar | Orgs & Registration | `organizations.read` | Fully live | `GET /organizations`, `GET /registrations`, `GET /plans` | Registration review modal (`POST /registrations`, `/decide`) | `new`, `[organizationId]` | **Complete** | Dual-mode file retains legacy mock code behind `!isApiMode` gate. |
| 14 | `/organizations/new` | `app/organizations/new/page.tsx` (`OrganizationCreationLiveView`) | Sidebar + TopBar | Orgs & Registration | `organizations.create` | Fully live | `GET /plans` | `POST /organizations` (`Idempotency-Key`) | — | **Complete** | Mock branch retains `localStorage` draft key (`app/organizations/new/page.tsx:144-328`, unreachable in API mode). |
| 15 | `/organizations/[organizationId]` | `app/organizations/[organizationId]/page.tsx` → `OrganizationDetailsClient` → `OrganizationDetailsLiveView` | Direct link (`55` hits) | Orgs & Lifecycle | `organizations.read` | Partially live | `/organizations/:id`, `/owner-invitations`, `/provisioning`, `/lifecycle-events`, `/registrations`, `/subscriptions/:id`, `/billing/invoices`, `/approvals`, `/exceptions`, `/support/tickets`, `/audit/logs`, `/plans` | `PATCH /tenants/:id`, lifecycle transition, create campus, resend/revoke invite, register/decide review, `POST /provisioning/dry-run`, `POST /provisioning` (`Idempotency-Key`), entitlements evaluate/override | `subscription` | **Partial** | 11 tabs; CS tasks unavailable; `GET /tenants/:id/readiness` intentionally superseded by `dry-run`; pre-existing React `#418` hydration warning (`SA13-HYG-001`; check `.toLocaleString()` at lines `396, 2413, 2422, 2431`). |
| 16 | `/organizations/[organizationId]/subscription` | `.../subscription/page.tsx` → `OrganizationSubscriptionClient` → `OrganizationSubscriptionLiveView` | Direct link from Org Details (`6` hits) | Billing & Subscriptions | `billing.subscriptions.read` | Fully live | `/subscriptions/:id`, `/history`, `/billing/invoices`, `/plans`, `/addons` | Full subscription lifecycle, change-plan, renew, cancel, suspend, reactivate, grace, add-ons, usage | — | **Complete** | Dual-mode client retains mock fallback branch behind `!isApiMode`. |
| 17 | `/student-oversight` | `app/student-oversight/page.tsx` → `OversightDomainLiveView("students")` | Sidebar + TopBar | Education Oversight | `oversight.students.read` | Partially live | `GET /oversight/students` | CSV export (client-side formula-safe) | — | **Partial** | SA-13 closed `SA-GAP-003`. Funnels, campus capacity, transfers/clearance unavailable. `isReporting` mismatch (`SA-GAP-005`/`SA14-CONTRACT-001`) and unscheduled snapshots (`TD-SA12-008`). |
| 18 | `/academic-oversight` | `app/academic-oversight/page.tsx` → `OversightDomainLiveView("academics")` | Sidebar + TopBar | Education Oversight | `oversight.academics.read` | Partially live | `GET /oversight/academics` | CSV export (client-side formula-safe) | — | **Partial** | Calendars, curriculum structures, timetables, academic workflows unavailable; `SA-GAP-005` & `TD-SA12-008`. |
| 19 | `/examination-governance` | `app/examination-governance/page.tsx` → `OversightDomainLiveView("examinations")` | Sidebar + TopBar | Education Oversight | `governance.examinations.read` | Partially live | `GET /oversight/examinations` | CSV export (client-side formula-safe) | — | **Partial** | CBT ops, question bank, exam timetables, grading workflows unavailable; `SA-GAP-005` & `TD-SA12-008`. |
| 20 | `/subscriptions` | `app/subscriptions/page.tsx` (`SubscriptionsHubLiveView`) | Sidebar + TopBar | Billing & Subscriptions | `billing.subscriptions.read` | Fully live | `GET /subscriptions`, `/overview`, `/plans`, `/audit/logs` | Create subscription (`POST /subscriptions`) | `[subscriptionId]`, 13 sub-routes | **Complete** | Dual-mode wrapper retains mock branch. |
| 21 | `/subscriptions/[subscriptionId]` | `.../page.tsx` → `SubscriptionDetailClient` → `SubscriptionDetailLiveView` | Direct link (`19` hits) | Billing & Subscriptions | `billing.subscriptions.read` | Fully live | `GET /subscriptions/:id`, `/history`, `/billing/invoices` | Plan change, renew, cancel, suspend, reactivate, grace, add-ons, usage | — | **Complete** | Trial extend/end mutations absent on backend (`TD-SA07-004`). |
| 22 | `/subscriptions/plans` | `app/subscriptions/plans/page.tsx` (`PlanCatalogueLiveView`) | Sidebar + TopBar | Plans & Entitlements | `billing.subscriptions.read` | Fully live | `GET /plans`, `/plans/compare`, `/addons` | Create/edit add-on modal | `new`, `[planId]` | **Complete** | `compare` omits non-`ACTIVE` plans (`TD-SA06-003`) & maps `feature_id` (`TD-SA06-002`). |
| 23 | `/subscriptions/plans/new` | `app/subscriptions/plans/new/page.tsx` (`PlanCreateLiveView`) | Direct link from `/subscriptions` & `/plans` (`4` hits) | Plans & Entitlements | `billing.subscriptions.manage` | Fully live | `GET /features`, `/modules` | `POST /plans` | — | **Complete** | Not in Sidebar or TopBar Quick Find (reachable via CTA buttons). |
| 24 | `/subscriptions/plans/[planId]` | `.../page.tsx` → `PlanDetailClient` → `PlanDetailLiveView` | Direct link (`5` hits) | Plans & Entitlements | `billing.subscriptions.read` | Fully live | `GET /plans`, `/plans/:id/versions`, `/features` | `PATCH /plans/:id`, `PUT /plans/:id/features` | — | **Complete** | No DB `is_system` guard (`TD-SA06-005`). |
| 25 | `/subscriptions/invoices` | `app/subscriptions/invoices/page.tsx` (`InvoicesLedgerLiveView`) | Sidebar + TopBar | Billing & Subscriptions | `billing.subscriptions.read` | Fully live | `GET /billing/invoices`, `/:id`, `/billing/taxes` | Generate invoice, void invoice, create tax config | Missing `/invoices/[id]` deep link | **Complete** | No invoice edit / tax edit / deactivate / multi-invoice allocation (`TD-SA07-004`). |
| 26 | `/subscriptions/payments` | `app/subscriptions/payments/page.tsx` (`PaymentsMonitoringLiveView`) | Sidebar + TopBar | Billing & Subscriptions | `billing.subscriptions.read` **+** `billing.payments.manage` *(stricter than backend)* | Partially live | `GET /billing/payments`, `/:id` | Non-gateway checkout, manual reconcile, record failed | Missing `/payments/[id]` deep link | **Partial** | Online gateways disabled (`PAYSTACK`/`FLUTTERWAVE`/`STRIPE`); `POST /billing/payments/:id/verify` not connected. Stricter route policy (`SA-GAP-011`). |
| 27 | `/subscriptions/webhooks` | `app/subscriptions/webhooks/page.tsx` (`BillingWebhooksLiveView`) | Sidebar *(missing from TopBar Quick Find)* | Billing & Subscriptions | `billing.subscriptions.read` | Partially live | `GET /billing/webhooks` | — (read-only) | — | **Partial** | No replay/retry endpoint while gateways disabled. **Missing from Quick Find (`SA14-NAV-001`).** |
| 28 | `/subscriptions/reconciliation` | `app/subscriptions/reconciliation/page.tsx` (`BillingReconciliationLiveView`) | Sidebar *(missing from TopBar Quick Find)* | Billing & Subscriptions | `billing.subscriptions.read` | Fully live | `GET /billing/reconciliation` | — (read-only report) | — | **Complete** | **Missing from Quick Find (`SA14-NAV-001`).** |
| 29 | `/subscriptions/refunds` | `app/subscriptions/refunds/page.tsx` (`BillingRefundsLiveView`) | Sidebar *(missing from TopBar Quick Find)* | Billing & Subscriptions | `billing.subscriptions.read` | Partially live | `GET /billing/refunds` | Request/decide refund, manual resolution/decide (dual-approval) | — | **Partial** | Online gateway refunds disabled. **Missing from Quick Find (`SA14-NAV-001`).** |
| 30 | `/subscriptions/adjustments` | `app/subscriptions/adjustments/page.tsx` (`BillingAdjustmentsLiveView`) | Sidebar *(missing from TopBar Quick Find)* | Billing & Subscriptions | `billing.subscriptions.read` | Fully live | `GET /billing/adjustments` | Create adjustment (`autoRequestApproval: true`), SoD decide | — | **Complete** | **Missing from Quick Find (`SA14-NAV-001`).** |
| 31 | `/subscriptions/credit-notes` | `app/subscriptions/credit-notes/page.tsx` (`BillingCreditNotesLiveView`) | Sidebar *(missing from TopBar Quick Find)* | Billing & Subscriptions | `billing.subscriptions.read` | Partially live | `GET /billing/credit-notes` | Create credit note (`Idempotency-Key`) | — | **Partial** | No apply/reverse endpoints (`TD-SA07-004`). **Missing from Quick Find (`SA14-NAV-001`).** |
| 32 | `/subscriptions/dunning` | `app/subscriptions/dunning/page.tsx` (`BillingDunningLiveView`) | Sidebar *(missing from TopBar Quick Find)* | Billing & Subscriptions | `billing.subscriptions.read` | Partially live | `GET /billing/dunning`, `/billing/notifications/outbox` | Requeue notification outbox row | — | **Partial** | No manual dunning trigger; `EMAIL_PROVIDER=dev` (`TD-SA07-005`). **Missing from Quick Find (`SA14-NAV-001`).** |
| 33 | `/subscriptions/exceptions` | `app/subscriptions/exceptions/page.tsx` (`BillingExceptionsLiveView`) | Sidebar *(missing from TopBar Quick Find)* | Billing & Subscriptions | `operations.exceptions.read` | Fully live | `GET /exceptions` (billing-filtered) | — (read-only view; actions live in `/exceptions`) | — | **Complete** | **Missing from Quick Find (`SA14-NAV-001`).** |
| 34 | `/subscriptions/renewals` | `app/subscriptions/renewals/page.tsx` (`RenewalsMonitoringLiveView`) | Sidebar + TopBar | Billing & Subscriptions | `billing.subscriptions.read` | Partially live | `GET /subscriptions` | Quick renew links | — | **Partial** | No dedicated `/billing/renewals` endpoint (`TD-SA07-004`). |
| 35 | `/subscriptions/analytics` | `app/subscriptions/analytics/page.tsx` (`BillingAnalyticsLiveView`) | Sidebar + TopBar | Billing & Subscriptions | `billing.subscriptions.manage` \| `platform.overview.export` *(stricter than backend)* | Partially live | `GET /analytics`, `/overview` | — | — | **Partial** | Limited BI metrics; stricter route policy (`SA-GAP-011`). |
| 36 | `/subscriptions/discounts` | `app/subscriptions/discounts/page.tsx` (`DiscountsLiveView`) | Sidebar + TopBar | Billing & Subscriptions | `billing.discounts.manage` *(stricter than backend)* | Partially live | `GET /billing/discounts` | `POST /billing/discounts` | — | **Partial** | No edit/deactivate endpoints (`TD-SA07-004`). Stricter route policy (`SA-GAP-011`). |
| 37 | `/platform-users` | `app/platform-users/page.tsx` (`PlatformUsersLiveView`) | Sidebar + TopBar + User Menu | IAM & RBAC | `iam.users.read` \| `iam.roles.read` \| `iam.permissions.view` \| `iam.invitations.read` \| `iam.break_glass.*` | Partially live | `/users`, `/users/:id`, `/security-history`, `/iam/invitations`, `/iam/break-glass`, `/rbac/roles`, `/permissions`, `/audit-logs` | Create/edit/suspend/reactivate operator, revoke sessions, `/auth/accounts/platform/*`, invite resend/revoke, break-glass request/decide, role create/update/delete, assign/revoke roles & overrides, sync permissions | Missing optional `/platform-users/[userId]` | **Partial** | 8 tabs; break-glass is **governance-only** (`TD-SA05-003`); no admin MFA reset (`TD-SA05-007`); `pool=tenant` lifecycle unexposed (`SA14-AUTH-001`). |
| 38 | `/audit-logs` | `app/audit-logs/page.tsx` (`AuditLogsLiveView`) | Sidebar + TopBar | Audit & Compliance | `audit.logs.read` | Partially live | `GET /audit/logs`, `/rbac/audit-logs`, `/audit/exports` | `GET /audit/export` (CSV receipt, writes on GET!) | Missing `/audit-logs/[eventId]` (blocked by `TD-SA10-003`) | **Partial** | 4 tabs; `Unavailable Modules`: security events triage, compliance controls, evidence remediation, retention workspace. `TD-SA10-001`–`007` open. |
| 39 | `/data-governance` | `app/data-governance/page.tsx` (`DataGovernanceLiveView`) | Sidebar + TopBar | Data Governance & Privacy | `privacy.platform.view` | Partially live | 11 `/privacy/*` GETs + 4 `/oversight/*` GETs | Upsert jurisdiction/processor, create policy template, record compliance review, update escalation | — | **Partial** | 7 tabs; `GET /privacy/tenants/:id/support-inspect` withheld; retention execution, legal holds, data inventory, automated deletion, portability bundles unavailable (`TD-SA12-001`–`004`). |
| 40 | `/system-health` | `app/system-health/page.tsx` (`SystemHealthLiveView`) | Sidebar + TopBar | System Health & Ops | `system.operations.read` | Partially live | `/system/status`, `/monitoring/health`, `/monitoring/incidents` | Create/update incident | Missing optional `/incidents/[id]` | **Partial** | 5 tabs; `POST /monitoring/sweep` **withheld** (`TD-SA12-007`); metrics, alert rules, backups, deployments, maintenance windows, queue item inspection/purge unavailable; `TD-SA12-005`/`006`/`008` open. |
| 41 | `/communications` | `app/communications/page.tsx` (`CommunicationsLiveView`) | Sidebar + TopBar | Communications | `communications.notices.read` \| `manage` | Partially live | `GET /notices`, `/:id/deliveries`, `/billing/notifications/outbox` | Create/publish/ack notice, requeue billing outbox | — | **Partial** | 4 tabs; templates, campaigns, SMS/push, delivery preferences, provider health unavailable; `EMAIL_PROVIDER=dev` & false `DELIVERED` status (`TD-SA11-001`/`002`). |
| 42 | `/support` | `app/support/page.tsx` (`SupportDeskLiveView`) | Sidebar + TopBar | Support Management | `support.tickets.read` \| `manage` | Partially live | `/support/tickets`, `/:id`, `/sla-policies`, `/rbac/support-access`, `/rbac/audit-logs`, `/rbac/permissions?pool=TENANT` | Create/update/reply ticket, upsert SLA, request/approve/reject/revoke grant, inspect tenant via ticket/grant | Missing `/support/tickets/[ticketId]` | **Partial** | 4 tabs; CS accounts/tasks, KB, CSAT unavailable. **CRITICAL `TD-SA09-002` OPEN (hard prod blocker).** |
| 43 | `/approvals` | `app/approvals/page.tsx` (`ApprovalsLiveView`) | Sidebar + TopBar | Approvals & Exceptions | `operations.approvals.*` \| `operations.tasks.manage` | Partially live | `GET /approvals`, `/:id`, `/registrations` | `POST /approvals`, `/:id/decide`, `/:id/retry-execution`, registration decide | Missing `/approvals/[approvalId]` | **Partial** | 3 tabs; `csTasks` unavailable; `category`/`search` rejected server-side (`TD-SA08-001`); no `meta.total`. |
| 44 | `/exceptions` | `app/exceptions/page.tsx` (`ExceptionsLiveView`) | Sidebar + TopBar | Approvals & Exceptions | `operations.exceptions.read` \| `manage` | Partially live | `GET /exceptions` | `POST /exceptions`, `PATCH /exceptions/:id` | Missing optional `/exceptions/[id]` | **Partial** | No retry/remediation endpoint, no server transition matrix or `If-Match` (`TD-SA08-003`/`004`). |
| 45 | `/integrations` | `app/integrations/page.tsx` (`IntegrationsLiveView`) | Sidebar + TopBar | Integrations | `integrations.hub.read` | Partially live | `/integrations/catalog`, `/tenants`, `/logs`, `/api-clients`, `/webhooks`, `/webhooks/:id/deliveries` | Upsert tenant integration, local status check, create/revoke API client, create/update/test webhook | — | **Partial** | 6 tabs; `reconnect` **withheld** (`TD-SA11-005`); gateways disabled, OAuth absent, API clients have 0 runtime auth consumers (`TD-SA11-006`), webhook HMAC double-hash (`TD-SA11-007`). |
| 46 | `/features` | `app/features/page.tsx` (`FeaturesCatalogLiveView`) | Sidebar + TopBar | Plans & Entitlements | `modules.registry.*` \| `system.features.toggle` | Partially live | `GET /modules`, `/features`, `/plans`, `/entitlements/audit`, `/approvals/:id` | Sync canonical, toggle module, create/update feature, evaluate/override/revoke tenant override | — | **Partial** | 3 tabs; no bulk `GET /tenants/:tenantId/entitlements` or active-override UUID listing (`TD-SA06-001`). |
| 47 | `/settings` | `app/settings/page.tsx` (`PlatformSettingsLiveView`) | Sidebar + TopBar + User Menu | Platform Settings | `platform.settings.read` \| `update` | Partially live | `GET /settings` | Typed `PUT /settings/:key` (4 known keys only) | — | **Partial** | 4 tabs; migration markers locked read-only; no config history, rollout planner, secrets vault, feature-flag registry, or per-key backend validation (`TD-SA11-003`). |

---

## 3. Navigation & Reachability Findings

### 3.1 Sidebar (`components/layout/Sidebar.tsx`)
- **`33` unique links**, **`33/33`** resolve to existing `app/**/page.tsx` routes.
- Zero dead links, zero unreachable sidebar items (RBAC-filtered dynamically by `getAccessiblePlatformNavigation`).

### 3.2 TopBar Quick Find (`components/layout/TopBar.tsx` — **`SA14-NAV-001` — P2**)
`PLATFORM_MODULES` lists only **`26`** entries (`7` fewer than `Sidebar.tsx`). Missing routes from Quick Find:
1. `/subscriptions/webhooks` — Billing Webhooks
2. `/subscriptions/reconciliation` — Payment Reconciliation
3. `/subscriptions/refunds` — Refunds
4. `/subscriptions/adjustments` — Adjustments
5. `/subscriptions/credit-notes` — Credit Notes
6. `/subscriptions/dunning` — Dunning
7. `/subscriptions/exceptions` — Billing Exceptions

*(Also `/subscriptions/plans/new` is absent from both Sidebar and Quick Find, reachable only via button links on `/subscriptions` and `/subscriptions/plans`.)*

### 3.3 Dynamic & Auth Route Reachability
- **5 nested/dynamic routes:** All linked directly from list/parent views (`/organizations/[organizationId]`: `55` hits; `/organizations/[organizationId]/subscription`: `6`; `/subscriptions/[subscriptionId]`: `19`; `/subscriptions/plans/[planId]`: `5`; `/subscriptions/plans/new`: `4`).
- **9 auth/error routes:** All referenced via `platformAuthConfig.ts`, redirects, or auth forms (`/login`: `12+`, `/2fa`: `8`, `/forgot-password`: `7`, `/reset-password`: `7`, `/accept-invitation`: `4`, `/change-password`: `6`, `/mfa-enroll`: `4`, `/403`: `3`, `/access-denied`: `2`).
- **Special Next.js files (`4`):** `app/layout.tsx`, `app/loading.tsx`, `app/error.tsx`, `app/not-found.tsx`.

---

## 4. Orphaned & Legacy Mock-Only Components Audit (`SA14-HYG-002`)

While **`0 / 261`** component files lack any static importer (because dual-mode `page.tsx` files retain mock branches behind `NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`), **transitive API-mode reachability analysis** proves:

| Component Category | Count | Share of `261` | Details |
| --- | ---: | ---: | --- |
| Live / API-mode reachable components | **104** | **39.8%** | `39` `*Live*.tsx` components (`0` use `usePlatformStore`) + layout, auth, providers, billing action panels, UI primitives |
| Strictly mock-only (unreachable in API/prod mode) | **152** | **58.2%** | Legacy prototype workspaces, modals, and panels kept inside `!isApiMode` branches of `21` `page.tsx` files |
| Mock-branch `usePlatformStore` components in dual-mode `*Client.tsx` | **5** | **1.9%** | `CampusManagementPanel.tsx`, `ModuleDetailModal.tsx`, `OrganizationEntitlementsPanel.tsx`, `PlanComparisonMatrix.tsx`, `ReadinessAndProvisioningPanel.tsx` |
| **Total legacy mock-only components** | **157** | **60.2%** | Zero execution in API/production mode, but increase maintenance burden and risk confusion |

Breakdown of the **`152`** strictly mock-only components by directory:
- `components/data-governance/` (`24`), `components/integrations/` (`16`, incl. `IntegrationConfigModal.tsx:85` legacy `localStorage` copy — `SA14-HYG-003`), `components/communications/` (`14`), `components/support/` (`14`), `components/examination-governance/` (`13`), `components/system-health/` (`13`), `components/academic-oversight/` (`12`), `components/analytics/` (`11`), `components/audit/` (`10`), `components/student-oversight/` (`10`), `components/platform-config/` (`8`), `components/iam/` (`5`), `components/operations/` (`2`: `ApprovalsWorkspace.tsx`, `ExceptionsWorkspace.tsx`).

**Additional bundle/hygiene finding:** `AppShell.tsx` mounts `<PlatformStoreProvider>` unconditionally, which statically imports `lib/data/platform-store.ts` and all mock `INITIAL_*` fixture arrays into the production bundle even though `loadFromStorage()` and `subscribe()` exit early when `getPlatformDataSourceMode() === 'api'`.

**Non-API `lib/` files (`14 / 142`):** `lib/config/proxy.ts` *(used by `next.config.ts` — valid)*, `lib/modules/index.ts` *(unused barrel export)*, plus `12` mock/legacy evaluators/exporters/fixtures (`lib/analytics/metric-catalog.ts`, `lib/communications/validator.ts`, `lib/data-governance/exporter.ts`, `lib/integrations/exporter.ts`, `lib/monetization/fixtures.ts`, `lib/student-oversight/evaluator.ts`, `lib/support/exporter.ts`, `lib/types/system-health.ts`, `lib/utils/{academic-oversight,examination-governance,student-oversight}-export.ts`, `lib/validations/organizationRegistration.ts`).

---

## 5. Incomplete Tabs, Controls & Disabled / Withheld Actions

Across the **`39` `*Live*.tsx` components** (`582` `<button>`/`<Button>`, `78` `<form>`, `103` `<Link>`, `83` tab/filter option definitions in API-mode components):
- **`0`** empty placeholder `onClick={() => {}}` handlers.
- **`0`** `TODO`/`FIXME`/`HACK`/`XXX` markers in production source (`app/`, `components/`, `hooks/`, `lib/`).
- **`0`** silent fixture fallbacks on API errors (`catch` blocks render error banners / empty safe state).

### Explicit `Unavailable`, `Withheld`, and Backend-Limited Live Tabs / Actions

| Workspace / Route | Tab / Action | Current State | Reason / Linked ID |
| --- | --- | --- | --- |
| `/analytics` | `monetization`, `support_cs`, `operations`, `communications`, `audit_governance`, `reports_exports` sub-metrics | **Unavailable card** | `GET /analytics` lacks ARPU, churn, trial conversion, payment success rate, SLA/CSAT, comms, audit, campus dist., saved presets |
| `/student-oversight` | Admissions funnel, campus capacity, transfers/clearance | **Unavailable card** | Backend provides aggregate snapshot counts only; `SA-GAP-005`, `TD-SA12-008` |
| `/academic-oversight` | Calendars, curriculum, timetables, workflows | **Unavailable card** | Backend provides aggregate snapshot counts only; `SA-GAP-005`, `TD-SA12-008` |
| `/examination-governance` | CBT ops, question bank, timetables, grading | **Unavailable card** | Backend provides aggregate snapshot counts only; `SA-GAP-005`, `TD-SA12-008` |
| `/organizations/[organizationId]` | `support_ops` CS tasks; `readiness` legacy probe | **Unavailable / Superseded** | No CS tasks API (`TD-SA08-005`); `/readiness` superseded by `dry-run` |
| `/platform-users` | Break-glass privilege elevation; admin MFA reset; tenant-pool account lifecycle | **Governance-only / Missing** | `TD-SA05-003`, `TD-SA05-007`, `SA14-AUTH-001` |
| `/features` | Bulk tenant entitlements table & override UUID lookup | **Partial** | Missing `GET /tenants/:tenantId/entitlements` (`TD-SA06-001`) |
| `/subscriptions/payments` | Online gateway checkout/verify (`PAYSTACK`, `FLUTTERWAVE`, `STRIPE`) | **Disabled / Unwrapped** | Gateways disabled in backend env; `POST /billing/payments/:id/verify` not connected |
| `/subscriptions/webhooks` | Replay/retry gateway webhook | **Read-only** | Gateways disabled |
| `/subscriptions/discounts` | Edit / deactivate discount code | **Unavailable** | Missing `PATCH` / deactivate endpoints (`TD-SA07-004`) |
| `/subscriptions/credit-notes` | Apply / reverse credit note | **Unavailable** | Missing backend endpoints (`TD-SA07-004`) |
| `/subscriptions/dunning` | Manual dunning retry; confirmed email delivery | **Unavailable / Unconfirmed** | Missing manual trigger; `EMAIL_PROVIDER=dev` (`TD-SA07-005`) |
| `/subscriptions/renewals` | Dedicated renewals queue | **Derived from `/subscriptions`** | Missing `/billing/renewals` (`TD-SA07-004`) |
| `/approvals` | `tasks` tab (`Operational Follow-Up Tasks`); server-side `category`/`search` | **Unavailable / Loaded-page-only** | No CS tasks API (`TD-SA08-005`); `TD-SA08-001` |
| `/exceptions` | Retry / automated remediation action | **Omitted (no fake button)** | No backend retry/remediation endpoint (`TD-SA08-004`) |
| `/support` | `unavailable` tab (CS accounts/tasks, KB, admin CSAT); ticket search/sort | **Unavailable / Loaded-page-only** | `TD-SA09-003`, `TD-SA09-007`; **critical `TD-SA09-002` open** |
| `/audit-logs` | `unavailable` tab (Security events, Compliance controls, Evidence, Retention); single-event `GET`; full CSV export filters | **Unavailable / Capped** | `TD-SA10-001`–`007` |
| `/communications` | `unavailable` tab (Templates, Campaigns, SMS/Push, Preferences, Provider health); confirmed notice email | **Unavailable / Unconfirmed** | `TD-SA11-001` (`EMAIL_PROVIDER=dev`), `TD-SA11-002` |
| `/settings` | `unavailable` tab (Config history, Rollout planner, Feature flags, Secrets vault, Environments); migration markers | **Unavailable / Read-only locked** | Only 4 known keys editable (`TD-SA11-003`) |
| `/integrations` | `boundaries` tab (Payment gateways, OAuth); `POST /reconnect`; live network probe | **Withheld / Local-only** | `reconnect` withheld (`TD-SA11-005`); `health-check` checks stored DB only (`TD-SA11-004`) |
| `/data-governance` | `GET /privacy/tenants/:id/support-inspect`; retention engine, legal holds, data inventory, automated deletion, portability | **Withheld / Unavailable** | Withheld from Privacy tab; `TD-SA12-001`–`004` |
| `/system-health` | `POST /monitoring/sweep`; metrics explorer, alert rules, backups, deployments, maintenance windows, queue item drill-down/purge | **Withheld / Unavailable** | `sweep` withheld (`TD-SA12-007`); `TD-SA12-005`, `006`, `008` |
| `/security/sessions` | Self-service MFA disable | **Unavailable** | Blocked for 6 mandatory roles; no UI for 3 optional roles (`SA14-AUTH-002`) |

---

## 6. Recommended Missing Pages & Sub-Pages (Non-Duplicative)

| Suggested Route | Parent Module | Purpose | Backend Endpoints (Existing / Missing) | Permission | Priority |
| --- | --- | --- | --- | --- | --- |
| `/verify-email` | Auth/MFA/CSRF | Connect unexposed self-service platform operator email verification flow | Existing: `GET/POST /auth/verify-email`, `POST /auth/resend-verification` | Public (token-bound) | **P2** |
| `/approvals/[approvalId]` | Approvals & Workflows | Deep-linkable maker-checker / escalation detail page (reusable from alerts, emails, audit logs) | Existing: `GET /approvals/:id`, `POST /decide`, `POST /retry-execution` | `operations.approvals.read` | **P2** |
| `/support/tickets/[ticketId]` | Support Management | Deep-linkable ticket detail URL for handoffs and notifications | Existing: `GET/PATCH /support/tickets/:id`, `POST /messages`, `GET /inspect` *(blocked by `TD-SA09-002`)* | `support.tickets.read` | **P2** |
| `/subscriptions/invoices/[invoiceId]` | Billing & Subscriptions | Deep-linkable invoice detail & void page | Existing: `GET /billing/invoices/:id`, `POST /void` | `billing.subscriptions.read` | **P2** |
| `/subscriptions/payments/[paymentId]` | Billing & Subscriptions | Deep-linkable payment detail & manual reconciliation view | Existing: `GET /billing/payments/:id`, `POST /reconcile` | `billing.subscriptions.read` | **P3** |
| `/platform-users/[userId]` | IAM & RBAC | Optional full-page operator profile/security view (currently `OperatorDetailLiveModal`) | Existing: `GET/PATCH /users/:userId`, `/security-history`, lifecycle actions | `iam.users.read` | **P3** |
| `/exceptions/[exceptionId]` | Approvals & Exceptions | Optional deep-linkable exception detail page (currently drawer) | Existing list/patch; **Missing:** `GET /exceptions/:id`, retry endpoint (`TD-SA08-004`) | `operations.exceptions.read` | **P3** |
| `/audit-logs/[eventId]` | Audit & Compliance | Single audit event permalink | **Missing:** `GET /audit/logs/:id` (`TD-SA10-003`) | `audit.logs.read` | **P3** |
| `/system-health/incidents/[incidentId]` | System Health | Dedicated incident timeline & post-mortem page | Existing list/patch; **Missing:** `GET /incidents/:id`, notes/ack API (`TD-SA12-006`) | `system.operations.read` | **P3** |

*(Existing dedicated pages `/organizations/new`, `/organizations/[organizationId]`, `/organizations/[organizationId]/subscription`, `/subscriptions/plans/new`, `/subscriptions/plans/[planId]`, and `/subscriptions/[subscriptionId]` are NOT duplicated.)*
