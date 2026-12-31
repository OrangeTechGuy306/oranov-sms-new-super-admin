# Phase SA-14 — Super Admin Missing Features Register (Checklist A–O + Beyond)

**Project:** Joey SaaS School Management System  
**Phase:** SA-14 — Super Admin Orphaned Pages, API Endpoint Coverage & 100% Integration Gap Audit  
**Execution Mode:** Audit Only — Zero Application Code Changes  
**Audit Date:** 2026-12-31

---

## 1. Classification Key

- **Integrated** — Implemented in both backend and Super Admin UI and verified live.
- **Partial** — Core workflow live; specific sub-features, filters, mutations, or external providers missing.
- **Missing UI** — Backend endpoint exists, but dashboard lacks UI or wrapper.
- **Missing Backend** — Required platform-management capability lacks backend API/engine (UI honestly shows `Unavailable` or omits).
- **Withheld** — Backend endpoint exists but is intentionally withheld from UI for security/side-effect risk.
- **External / Env** — Implemented conceptually or gated behind external providers disabled in local dev.
- **Out of Scope** — Outside the Super Admin control-plane boundary (belongs in Tenant Dashboard `frontend/` or infrastructure).

---

## 2. Domain-by-Domain Checklist (Areas A–O)

### A. Platform Overview
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Executive overview & KPIs | Integrated | `/` uses `/overview`, `/analytics`, `/monitoring/health`, queues. |
| Organization & revenue statistics | Partial | Period collections & institution counts live; ARPU, churn, NRR, trial conversion **Missing Backend**. |
| Platform usage analytics | Partial | `refreshTenantUsageSnapshot()` has **0 runtime callers** (`TD-SA12-008`). |
| System status indicator | Integrated | Sidebar dot & overview probe; `GET /monitoring/health` suffers `TD-SA12-005` / `TD-SA08-002`. |
| Global Quick Find search | Partial | Live org search + module filter; **`7` billing routes missing from `TopBar.tsx` (`SA14-NAV-001`)**. |

### B. Organization Management
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Directory, registration, reviews | Integrated | `/organizations`, `/organizations/new` (`Idempotency-Key`), review modal. `TD-SA03-003` missing audit event on upsert. |
| Organization details & updates | Integrated | `/organizations/[organizationId]`; `PATCH /tenants/:id`. React `#418` warning (`SA13-HYG-001`). |
| Campus & branch creation | Integrated | `POST /tenants/:tenantId/campuses`; `TD-SA03-001` `plan_starter` quota fallback. No campus edit/archive/delete API (**Missing Backend**). |
| Lifecycle (suspend/reactivate/archive/close) | Integrated | `POST /organizations/:id/lifecycle/transition`; `TD-SA03-002` missing `platform_tenant_lifecycle_events` row. |
| Owner invitation management | Partial | List/resend/revoke live; `TD-SA04-001` (`REVOKED` reissue), `TD-SA04-002` (no email dispatch status), `TD-SA04-006` (no idempotency). |

### C. Tenant Lifecycle & Provisioning
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Onboarding & readiness dry-run | Integrated | `POST /tenants/:id/provisioning/dry-run` (replaces defective legacy `GET /readiness`). Stale warning copy (`TD-SA04-003`). |
| Local DB provisioning & history | Integrated | Transactional 8-stage PG provisioning (`Idempotency-Key`); `TD-SA04-004`/`005`. |
| Cloud infra provisioning (K8s, DBs, DNS, TLS, buckets) | **Missing Backend** *(architectural boundary)* | Local single-DB multi-tenant architecture (`TD-SA04-007`). |
| Tenant data migration tooling | **Missing Backend** | No migration/import/cutover endpoints. |

### D. Platform Users & RBAC
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Operators CRUD, roles, perms, overrides, invites | Integrated | `/platform-users`; 69/69 perm, 9/9 role, 6/6 MFA parity. `TD-SA05-001`/`004`/`005`/`006`. |
| MFA governance & self-service sessions | Partial | Enroll/verify/recovery regen/session revoke live; **`/auth/mfa/disable` Missing UI** for 3 optional roles (`SA14-AUTH-002`); **admin MFA/password reset Missing Backend (`TD-SA05-007`)**. |
| Self-service email verification | **Missing UI** | Backend exposes `GET/POST /auth/verify-email` + `POST /auth/resend-verification`; no `/verify-email` page (`SA14-AUTH-002`). |
| Break-glass emergency elevation | **Missing Backend (runtime)** | Governance records only — **0 auth middleware consumers** (`TD-SA05-003`). |
| Tenant-pool account lifecycle intervention | **Missing UI (policy decision)** | Backend `POST /auth/accounts/:pool/:userId/*` supports `pool=tenant`, but UI hardcodes `platform` (`SA14-AUTH-001`). |

### E. Plans, Modules & Entitlements
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Plans CRUD, versions, compare, add-ons | Integrated | `/subscriptions/plans*`; `TD-SA06-002`/`003`/`004`/`005`. |
| Module (398) & feature (19) registry + sync | Integrated | `/features`; `GET /features` ignores `status` query (`TD-SA06-004`). |
| Tenant overrides (dual-approval) & audit | Partial | Single-target `evaluate` + override/revoke live; **bulk `GET /tenants/:tenantId/entitlements` Missing Backend (`TD-SA06-001`)**. |
| Usage limits enforcement visibility | Partial | Read via subscription detail + manual `PATCH /usage`; automated usage metering unscheduled (`TD-SA12-008`). |

### F. Billing & Financial Operations
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Subscriptions, invoices, taxes, adjustments | Integrated | Full non-gateway CRUD + SoD approvals. Missing invoice/tax edit/deactivate & trial extend/end (`TD-SA07-004`). |
| Manual payments, reconciliation, credit notes, refunds | Partial | Non-gateway live; credit-note apply/reverse & multi-invoice allocation **Missing Backend (`TD-SA07-004`)**. |
| Discounts | Partial | List + create live; edit/deactivate **Missing Backend (`TD-SA07-004`)**. |
| Online payment gateways (`PAYSTACK`/`FLUTTERWAVE`/`STRIPE`) | **External / Env** | Disabled locally; `POST /billing/payments/:id/verify` unwrapped; webhook replay absent. |
| Dunning & billing notifications | Partial | Outbox list + requeue live; manual dunning trigger **Missing Backend**; `EMAIL_PROVIDER=dev` (`TD-SA07-005`). |
| Dedicated renewals queue | **Missing Backend** | Derived from `/subscriptions`; no `/billing/renewals` (`TD-SA07-004`). |

### G. Approvals & Exceptions
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Approval queue, submit, 7 decisions, retry | Partial | Live on `/approvals`; no `meta.total`, `category`/`search` rejected (`TD-SA08-001`); **no `/approvals/[approvalId]` page**. |
| Exception queue, create, triage/patch | Partial | Live on `/exceptions`; no retry/remediation, `If-Match`, or transition matrix (`TD-SA08-003`/`004`). |
| Operational / Customer Success follow-up tasks | **Missing Backend** | `csTasks` unavailable (`TD-SA08-005`). |

### H. Support Management
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Tickets, replies, internal notes, SLA policies | Partial | Live on `/support`; missing search/sort/`meta.total`, email reply dispatch, SLA business hours/pause (`TD-SA09-003`/`005`/`006`/`007`); **no `/support/tickets/[ticketId]` page**. |
| Support access grants & inspection | Partial / **BLOCKED** | Grants CRUD + inspection wired, **but backend `TD-SA09-002` (HARD BLOCKER) and `TD-SA09-001` remain open**. |
| CS accounts, CS tasks, Knowledge Base, admin CSAT | **Missing Backend** | Honestly shown under `Unavailable Modules` tab (`TD-SA09-007`). |

### I. Audit & Compliance
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Platform audit logs, RBAC audit logs, export receipts | Partial | Live on `/audit-logs`; `TD-SA10-001` (GET write, ignored filters, 200 cap), `TD-SA10-002`, `TD-SA10-004` (redaction), `TD-SA10-005` (disjoint tables). |
| Single audit event lookup (`GET /audit/logs/:id`) | **Missing Backend** | `TD-SA10-003`. |
| Security events triage, compliance controls, evidence remediation, retention workspace | **Missing Backend** | Shown in `Unavailable Modules` (`TD-SA10-007`). |

### J. Communications
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Platform notices & deliveries + billing outbox | Partial | 5 notice endpoints live; `EMAIL_PROVIDER=dev` + false `DELIVERED` (`TD-SA11-001`), republish bug & no update/archive/pagination (`TD-SA11-002`). |
| Templates, campaigns, SMS/push, preferences, provider health | **Missing Backend** | Shown in `Unavailable Modules`. |

### K. Platform Settings
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| General/security/operational settings (4 known keys) | Partial | Typed forms for 4 keys; backend lacks per-key validation & migration-marker lock (`TD-SA11-003`). |
| Config history, rollout planner, feature-flag registry, environments, secrets vault | **Missing Backend** | Shown in `Unavailable Modules`. |

### L. Integrations
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Catalog, tenant metadata, API clients, webhooks | Partial | Live; `health-check` local-only (`TD-SA11-004`); API clients have 0 auth consumers (`TD-SA11-006`); webhook HMAC double-hash, no delete/rotate/fan-out (`TD-SA11-007`). |
| OAuth / reconnect flows | **Withheld / Missing Backend** | `POST /reconnect` withheld (`TD-SA11-005`); zero OAuth provider flows. |

### M. Data Governance & Privacy
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Jurisdictions, policy templates, processors, posture, reviews, escalations, privacy audit | Partial | 12/13 endpoints live; `support-inspect` withheld; `TD-SA12-001`–`004`. |
| Data inventory, retention execution engine, legal holds, automated deletion, portability bundles | **Missing Backend** | Honestly shown as `Unavailable`. |

### N. System Health & Operations
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Health probe, incidents, static status | Partial | Blocking Redis `KEYS` + scope mismatch (`TD-SA12-005`); unpaginated incidents (`TD-SA12-006`). |
| Manual control-plane sweep | **Withheld** | `POST /monitoring/sweep` hides 3 billing perms + side effects (`TD-SA12-007`). |
| Queue contents/retry/purge, metrics explorer, alert rules, backups UI, deployments, maintenance windows | **Missing Backend** | Ops scripts exist offline (`backend/scripts/ops/`); zero control-plane APIs. |

### O. Education Platform Oversight
| Capability | Status | Details / Debt / Gap |
| --- | --- | --- |
| Zero-PII student, academic & exam aggregates | Partial | All 3 standalone routes migrated (SA-13) + `/data-governance` tab; `SA-GAP-005` (`isReporting` field mismatch), `SA-GAP-006` (`plan_starter`), `TD-SA12-008` (unscheduled snapshots). |
| Funnels, campus capacity, transfers, calendars, curriculum, CBT ops, grading | **Missing Backend / Out of Scope** | Tenant-level PII/operational details intentionally belong in `frontend/`; only aggregate KPIs are missing in backend oversight. |

---

## 3. Additional Platform-Management Gaps Identified Outside A–O

1. **Production Client Bundle Hygiene (`SA14-HYG-002` — P2):** Remove `PlatformStoreProvider` static fixture imports from API/production bundle and archive/delete `152`–`157` unreachable legacy mock components after stakeholder sign-off.
2. **Legacy API Wrapper Consolidation (`SA14-API-001` — P3):** Delete `2` dead methods, migrate/remove `4` test-only and `3` mock-only methods, and consolidate `20` duplicate endpoint-wrapper overlaps.
3. **E2E Verification Coverage (`SA-GAP-016` — P2):** `11` Playwright specs in `dashboard/e2e/` remain skipped due to missing Phase 85F/86 control server.
4. **Cross-App Tenant Prep (`SA-GAP-014`, `SA-GAP-015` — Out of SA Scope, P1 for Tenant Integration):** Add CSRF middleware + staging cookie audit for `/api/v1/*`, and resolve 3 tenant OpenAPI mismatches before Tenant Dashboard integration.
5. **Observability & Env Tooling (`SA-GAP-020` — P3):** Add `typecheck` script to `dashboard/package.json`, configure `SENTRY_DSN` / OTel dashboards in production.
6. **Deep-Linkable Detail Routes (`SA14-ROUTE-001` — P2/P3):** See §6 of [PHASE_SA_14_SUPER_ADMIN_ORPHANED_PAGES_AUDIT.md](file:///Users/mac/Documents/projects/react/sms/dashboard/docs/PHASE_SA_14_SUPER_ADMIN_ORPHANED_PAGES_AUDIT.md).
