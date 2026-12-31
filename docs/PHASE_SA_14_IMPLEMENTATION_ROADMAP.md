# Phase SA-14 — Prioritized Super Admin Completion & Remediation Roadmap

**Project:** Joey SaaS School Management System  
**Phase:** SA-14 — Super Admin Orphaned Pages, API Endpoint Coverage & 100% Integration Gap Audit  
**Execution Mode:** Planning Output Only — Do **NOT** Start SA-15 Until Approved  
**Audit Date:** 2026-12-31

---

## 1. Guiding Principles

1. **Zero duplication** of completed SA-00 through SA-13 frontend integration work.
2. **Security & production blockers first** (`backend/` remediation before any unrestricted staging/production exposure or Tenant Dashboard rollout).
3. **Small, independently verifiable phases** separated cleanly by repository ownership (`backend/` only vs `dashboard/` only vs coordinated).
4. **Gate Tenant Dashboard integration** until SA-15 (P0/P1 backend security blockers) and the cross-app blockers (`SA-GAP-014`/`015`) are explicitly scheduled/completed.

---

## 2. Roadmap Overview

```mermaid
flowchart LR
    SA14["SA-14 Audit (Current / Complete)"] --> SA15["SA-15 Backend Security & Ops Blockers"]
    SA15 --> SA16["SA-16 Dashboard Quick Fixes & Hydration"]
    SA15 --> SA18["SA-18 Unwrapped Auth & Deep-Link Pages"]
    SA16 --> SA17["SA-17 Legacy Mock & API Consolidation"]
    SA15 --> SA19["SA-19 Providers, Snapshots & Policy Decisions"]
    SA18 --> SA20["SA-20 Backend Contract, State-Machine & Missing APIs"]
    SA19 --> SA20
    SA17 --> SA21["SA-21 Final E2E, Playwright & Acceptance Gate"]
    SA20 --> SA21
    SA21 --> TENANT["Tenant Dashboard Integration (TD-00+)"]
```

---

## 3. Phase-by-Phase Plan

### Phase SA-15 — Backend Security, Privacy & Production-Blocker Remediation (**FIRST RECOMMENDED PHASE**)
- **Repository Scope:** **`backend/` ONLY** (zero dashboard UI changes required except confirming withheld controls remain safe).
- **Priority:** **P0 / P1 — MANDATORY before production or unrestricted staging.**
- **Deliverables:**
  1. **`TD-SA09-002` (P0):** Enforce ticket-to-grant binding inside `inspectTenantUnderTicketGrant()` (`grant.ticketReference === ticket.ticketNumber` OR `grant.id === ticket.supportAccessGrantId`) with negative integration tests.
  2. **`TD-SA09-001` (P1):** Fix default omitted `?permission=` from `"organizations.view"` → `"organization.view"` and validate `campusId` UUID (`TD-SA09-008`).
  3. **`TD-SA05-008` / `SA-GAP-017` (P1):** Add Redis-backed rate limiting middleware across non-auth `/api/platform/v1/*` routes (stricter tiers for exports, mutations, and support inspection).
  4. **`TD-SA11-005` (P1):** Guard/disable `POST /integrations/tenants/:id/reconnect` until real OAuth exists; reject forging `CONNECTED`/`AUTHORIZED`/`HEALTHY` in `upsertTenantIntegration()`; call or remove dead `publishSafeTenantProviderStates()`.
  5. **`TD-SA11-003` (P1):** Enforce strict per-key Zod schemas on `PUT /settings/:key`, lock internal migration markers (`0162`), add `If-Match` concurrency check, and record config diffs safely.
  6. **`TD-SA10-004` (P1):** Expand `SENSITIVE_KEY_PATTERNS` in `redaction.ts` (`email`, `phone`, `address`, `dob`, `sessionid`, `requestbody`, `responsebody`, `headers`, `credential`) and minimize/mask raw `ipAddress`/`userAgent` returned on `GET /audit/logs`.
  7. **`TD-SA10-001` (P1):** Fix `GET /audit/export` to apply `actorType`/`outcome` in SQL, add `X-Export-Truncated` header (or streaming/cursor export), validate `from <= to`, and move DB receipt insert to `POST /audit/export` (keeping `GET` alias deprecated if needed).
  8. **`TD-SA12-005` (P1):** Replace blocking Redis `KEYS` scan with `SCAN` or active heartbeat sorted-set/hash; fix `notificationsSummary` 25-tenant-sample vs global-sum mismatch; return degraded health payload instead of throwing `500` on PG error.
  9. **`TD-SA12-007` (P1):** Decouple `POST /monitoring/sweep` into domain-scoped endpoints (or separate worker command) with transparent route-level RBAC declarations.
  10. **`SA14-SEC-001` & `SA14-SEC-002` (P3):** Review `POST /notices/:id/acknowledge` permission key and add/confirm explicit policy on unauthenticated `GET /api/platform/v1/system/status`.
  11. **Bonus zero-risk quick fixes bundled if convenient:** `SA-GAP-005`/`SA14-CONTRACT-001` (`mapOversightResponseWithCompat` field names) and `SA-GAP-006` (remove `"plan_starter"` fallback in `getTenantOversightSummary` and `TD-SA03-001`).

### Phase SA-16 — Dashboard Navigation, Hydration & Policy Alignment
- **Repository Scope:** **`dashboard/` ONLY**.
- **Priority:** **P2**.
- **Deliverables:**
  1. **`SA14-NAV-001`:** Add the 7 missing live billing routes to `TopBar.tsx` `PLATFORM_MODULES` Quick Find (and decide whether to add `/subscriptions/plans/new`).
  2. **`SA13-HYG-001` / `SA14-HYG-004`:** Fix React `#418` hydration warning on `/organizations/[organizationId]` (explicit locale formatting instead of browser-dependent `.toLocaleString()` in `OrganizationDetailsLiveView.tsx`).
  3. **`SA-GAP-011`:** Product decision + alignment on the 4 stricter route policies (`/subscriptions/payments`, `/subscriptions/discounts`, `/analytics`, `/subscriptions/analytics`).
  4. **`SA14-DOC-001` / `SA-GAP-020`:** Update stale `rbac.ts:172` comment (`28` → `38`) and add `"typecheck": "tsc --noEmit"` to `dashboard/package.json`.

### Phase SA-17 — Legacy Mock-Mode Cleanup & API Wrapper Consolidation
- **Repository Scope:** **`dashboard/` ONLY**.
- **Priority:** **P2 / P3** *(optional before launch, high maintainability gain)*.
- **Deliverables:**
  1. **`SA14-HYG-002` / `SA14-HYG-003`:** Stakeholder sign-off to archive/remove the `152`–`157` unreachable legacy mock components (incl. `IntegrationConfigModal.tsx`), remove mock branches from the `21` dual-mode `page.tsx` + `4` `*Client.tsx` wrappers, and decouple `PlatformStoreProvider` / `INITIAL_*` fixtures from production bundles.
  2. **`SA14-API-001`:** Remove `2` dead methods (`getAcademicsOversightAggregate`, `getExaminationsGovernanceAggregate`), clean up `4` test-only and `3` mock-only `platformService` methods, and consolidate the `20` duplicate endpoint-wrapper overlaps onto domain clients (`billingApi`, `platformCatalogApi`, `platformIamApi`, `platformSupportApi`, `platformDataGovernanceApi`, `platformSystemHealthApi`).

### Phase SA-18 — Unexposed Auth Endpoints & Deep-Linkable Detail Pages
- **Repository Scope:** **Coordinated `dashboard/` (+ backend policy decision)**.
- **Priority:** **P2**.
- **Deliverables:**
  1. **`SA14-AUTH-002`:** Add `/verify-email` page + `platformAuthApi` wrappers for `GET/POST /auth/verify-email` and `POST /auth/resend-verification`; add self-service MFA disable control on `/security/sessions` strictly for the 3 optional-MFA roles.
  2. **`SA14-AUTH-001`:** Product/security decision on whether Super Admin should expose `pool=tenant` account lifecycle actions (`activate`/`suspend`/`reactivate`/`disable`/`unlock`).
  3. **`SA14-ROUTE-001`:** Add recommended deep-linkable detail pages: `/approvals/[approvalId]`, `/support/tickets/[ticketId]` (post-`TD-SA09-002`), `/subscriptions/invoices/[invoiceId]` (and optional P3 `/subscriptions/payments/[paymentId]`, `/platform-users/[userId]`).

### Phase SA-19 — Commercial Providers, Runtime Telemetry & Governance Decisions
- **Repository Scope:** **`backend/` + Environment/Infra (+ minor `dashboard/` disclosure updates)**.
- **Priority:** **P1 (for live commercial launch)**.
- **Deliverables:**
  1. Configure real transactional email provider (`TD-SA07-005`) and switch `dispatchNoticeDeliveries()` to receipt-aware email dispatch + email masking (`TD-SA11-001`).
  2. Configure online payment gateways & webhook verification/replay (`PAYSTACK`/`FLUTTERWAVE`/`STRIPE`) if online SaaS collection is in launch scope, and wire `POST /billing/payments/:id/verify`.
  3. Schedule `refreshTenantUsageSnapshot()` via `RecurringSchedulerManager` (`TD-SA12-008`) so oversight & notification telemetry stay live.
  4. Resolve architectural decisions on break-glass runtime elevation (`TD-SA05-003`), admin MFA/password reset (`TD-SA05-007`), and `platform_api_clients` auth middleware (`TD-SA11-006`).
  5. Configure production error tracking & observability (`SENTRY_DSN`, OTel dashboards, alerts).

### Phase SA-20 — Backend Contract, State-Machine, Idempotency & Missing Feature APIs
- **Repository Scope:** **Backend-led, then `dashboard/` wiring**.
- **Priority:** **P2**.
- **Deliverables (batched by domain):**
  1. **IAM / Orgs / Provisioning:** `TD-SA03-002`/`003`, `TD-SA04-001`/`002`/`004`/`005`/`006`, `TD-SA05-001`/`002`/`004`/`005`/`006`.
  2. **Catalog & Billing:** `TD-SA06-001`–`005`, `TD-SA07-001`–`004`/`006` (bulk entitlements GET, plan `is_system`, `addons` delete PK fix, idempotency keys, missing renewals/edit/apply/reverse/trial endpoints).
  3. **Ops, Support & Audit:** `TD-SA08-001`–`005`, `TD-SA09-003`–`008`, `TD-SA10-002`/`003`/`005`/`007` (server pagination `meta.total`, `GET /audit/logs/:id`, state machines, `If-Match`, ticket reply email, OpenAPI sync).
  4. **Comms, Integrations, Privacy & Health:** `TD-SA11-002`/`004`/`007`–`009`, `TD-SA12-001`–`004`/`006` (remove GET write side effects, persist `containmentActions`, fix webhook HMAC double-hash, incident state machine/notes).
  5. *(Optional enterprise expansion, only if on product roadmap)*: CS/KB/CSAT, retention/legal-hold/deletion engine, comms templates/campaigns, config history/feature flags, observability/backups APIs.

### Phase SA-21 — Final Acceptance, Playwright E2E & Pre-Tenant Handoff
- **Repository Scope:** **`dashboard/` + `backend/` tests (plus `SA-GAP-014`/`015` prep)**.
- **Priority:** **P1 (exit gate before Tenant Dashboard rollout)**.
- **Deliverables:**
  1. Replace or restore the external control-server fixture for the `11` skipped `dashboard/e2e/` Playwright specs (`SA-GAP-016`).
  2. Re-run isolated full-stack verification including negative security tests for `TD-SA09-002`, rate limits, audit redaction, settings schema validation, and zero React `#418` warnings.
  3. **Tenant-Scope Gate (`SA-GAP-014`/`015`):** Add CSRF middleware + staging cookie review for `/api/v1/*` and fix the 3 tenant OpenAPI mismatches before starting Tenant Dashboard integration (`frontend/`).
