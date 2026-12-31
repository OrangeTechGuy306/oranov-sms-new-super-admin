# Phase SA-11 — Pre-Implementation Audit

**Project:** Joey SaaS School Management System  
**Phase:** SA-11 — Communications, Platform Settings & Integrations Integration  
**Priority:** P1  
**Execution Mode:** Controlled Super Admin Frontend Integration  
**Audit Date:** 2026-12-31  
**Primary (Permitted) Repository:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Strictly Read-Only Repositories:** `backend/`, `frontend/`  
**Target Routes:** `/communications`, `/settings`, `/integrations`  
**Explicitly Out of Scope (Deferred to SA-12):** `/data-governance`, `/system-health`, privacy operations, retention/legal holds, platform monitoring, Zero-PII oversight compliance monitoring.

---

## 1. Repository Boundaries & Baseline Git State

Recorded prior to any application code edits:

| Repository | Branch | HEAD Commit | Modified Tracked | Staged | Untracked (`-uall`) | Collapsed (`status --short`) | Policy |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| `dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `76` | `0` | `78` | `145` | Authorised (SA-11 edits only) |
| `backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `19` | `0` | `35` | `54` | **READ-ONLY** |
| `frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `0` | `0` | `0` | `0` | **READ-ONLY** |

Existing `dashboard/` environment flags and backend `.env` safe presence check (no secret values read or recorded):
- `NODE_ENV=development`, `APP_ENV=development`, `PORT=4000`, `CORS_PLATFORM_ORIGINS=http://localhost:3001`
- `EMAIL_PROVIDER=dev` (`SMTP_HOST=<EMPTY>`, `SMTP_USER=<EMPTY>`, `SMTP_PASS=<EMPTY>`)
- `PAYSTACK_SECRET_KEY=<EMPTY>`, `PAYSTACK_WEBHOOK_SECRET=<EMPTY>`
- `FLUTTERWAVE_SECRET_KEY=<EMPTY>`, `FLUTTERWAVE_WEBHOOK_HASH=<EMPTY>`
- `STRIPE_SECRET_KEY=<EMPTY>`, `STRIPE_WEBHOOK_SECRET=<EMPTY>`
- `ZOOM_CLIENT_ID=<EMPTY>`, `ZOOM_CLIENT_SECRET=<EMPTY>`
- `GOOGLE_MEET_CLIENT_ID=<EMPTY>`, `GOOGLE_MEET_CLIENT_SECRET=<EMPTY>`
- `MICROSOFT_TEAMS_CLIENT_ID=<EMPTY>`, `MICROSOFT_TEAMS_CLIENT_SECRET=<EMPTY>`

---

## 2. Current Page Functionality & Fixture Dependencies

All three target pages currently mount `usePlatformStore()` unconditionally with zero live backend API calls (part of `SA-GAP-009` and `SA-GAP-010`):

### 2.1 `/communications` (`dashboard/app/communications/page.tsx`)
- Uses `usePlatformStore()` across 9 tabs:
  1. `Platform Notices (Tenant Broadcasts)` — reads/writes local `platformNotices` fixtures (`PlatformNoticesPanel.tsx`).
  2. `Operations Overview` — fixture metrics (`OperationsOverviewPanel.tsx`).
  3. `Template Registry` — fixture templates with local CRUD/versioning (`TemplateRegistryPanel.tsx`).
  4. `Notification Policies` — fixture policies (`NotificationPoliciesPanel.tsx`).
  5. `Channel & Provider Readiness` — fixture providers (`ChannelProvidersPanel.tsx`).
  6. `Delivery History & Lifecycle` — fixture notification delivery records (`DeliveryHistoryPanel.tsx`).
  7. `Campaign & Broadcast Planning` — fixture campaigns (`CampaignPlannerPanel.tsx`).
  8. `Tenant Settings Visibility` — fixture tenant comm configs (`TenantCommunicationConfigPanel.tsx`).
  9. `Preferences & Suppression` — fixture preferences (`NotificationPreferencesPanel.tsx`).
- Includes JSON export/import modal (`CommunicationExportModal.tsx`) acting strictly on client fixtures.
- Existing backend support exists **only** for Platform Notices (`/notices*`) and the already-integrated Billing Notification Outbox (`/billing/notifications/outbox*` from SA-07). There are **no** platform-level endpoints for communication templates, email/SMS templates, notification policies, channel provider configuration, generic outbound message queues, campaign planning, or recipient suppression.

### 2.2 `/settings` (`dashboard/app/settings/page.tsx`)
- Uses `usePlatformStore()` across 7 tabs:
  1. `Global Settings & Policies` (`GlobalSettingsPanel.tsx`) — edits client-side `branding`, `regional`, `onboardingPolicy`, `academicDefaults`, `securityPolicy`, `notificationDefaults`, `maintenance` fixtures; contains `resetToDefaults` gated behind `isPlatformDevControlsEnabled()` (checked by `tests/p09HardeningReadiness.test.ts`).
  2. `Feature Flags Registry` (`FeatureFlagsRegistry.tsx`) — local fixtures (real platform modules/features live at `/features`, integrated in SA-06).
  3. `Tenant Overrides & Scopes` (`TenantOverridesPanel.tsx`) — local fixtures (real tenant entitlement overrides live at `/features`, integrated in SA-06).
  4. `Environments & Zero-Secret Safety` (`EnvironmentConfigPanel.tsx`) — local fixtures (`lib/platform-config/fixtures.ts:348` mentions `localStorage` persistence).
  5. `Rollout Planning` (`RolloutPlannerPanel.tsx`) — local fixtures.
  6. `Change Governance` (`ChangeGovernancePanel.tsx`) — local fixtures (real dual-approval queue lives at `/approvals`, integrated in SA-08).
  7. `Version History & Portability` (`ConfigVersionHistoryPanel.tsx`) — local fixtures.
- **Note:** Only `GET /api/platform/v1/settings` and `PUT /api/platform/v1/settings/:key` exist on the backend (plus `GET/PUT /support/sla-policies`, already integrated in SA-09 at `/support`).

### 2.3 `/integrations` (`dashboard/app/integrations/page.tsx`)
- Uses `usePlatformStore()` across 8 tabs:
  1. `Overview`, `Integration Registry`, `API Clients`, `Webhook Endpoints`, `Delivery Logs`, `Health & Diagnostics`, `Integration Audit`, `Architecture & Catalogue`.
- **Prototype risk (`SA-GAP-013`):** `components/integrations/IntegrationConfigModal.tsx:85` explicitly displays copy stating API keys are stored in memory / `localStorage` and fabricates `sk_demo_...` masked strings locally.
- Fabricates connection states (`verified_demo`), simulated webhook deliveries, retry simulations, and API client credentials locally.

---

## 3. Existing Reusable Infrastructure in `dashboard/`

- **HTTP client:** `lib/api/platformApiClient.ts` (`get`, `post`, `put`, `patch`, `delete`, double-submit `X-CSRF-Token` from `sms_platform_csrf`, `credentials: "include"`, `retries: 0` / `retryOnAuthRefresh: false` support, `suppressForbiddenHandler`, `AbortSignal`).
- **Errors & mode:** `lib/api/dataSource.ts` (`PlatformApiError`, `getPlatformDataSourceMode`, `extractPlatformCsrfReasonCode`, `isPlatformCsrfErrorCode`).
- **Existing settings methods:** `lib/api/platformService.ts` (`listSettings`, `updateSetting`, `listOrganizationsPaginated`, `listPlatformUsers`) and `lib/api/contracts.ts` (`platformSettingSchema`).
- **Existing billing outbox & webhook monitoring (SA-07 / Phase 87U-W):**
  - `lib/api/platformBillingApi.ts` (`listBillingNotificationOutbox`, `requeueBillingNotification`).
  - `components/billing/actions/BillingOutboxAndAuditPanels.tsx` (`BillingNotificationOutboxPanel`).
  - `lib/api/billingApi.ts` (`listWebhooks` → `GET /billing/webhooks`).
- **Existing support SLA policies (SA-09):** `lib/api/platformSupportApi.ts` (`listSlaPolicies`, `upsertSlaPolicy`).
- **Existing audit & redaction helpers (SA-10):** `lib/audit/auditManagement.ts` (`buildAuditLogsHref`, `sanitizeAuditText`, `redactInlineSensitiveText`, `sanitizeAuditMetadata`, `shortAuditId`, `isValidAuditUuid`).
- **Existing canonical IAM catalog (SA-05):** `lib/iam/canonicalCatalog.ts` and `lib/iam/rbac.ts`. **Do not modify `canonicalCatalog.ts`** — verified exact parity below.
- **Shared UI primitives:** `PageHeader`, `Tabs`, `AlertBanner`, `Badge`, `EmptyState`, `LoadingSkeleton`, `Modal`, `ConfirmDialog`.
- **CSV export (formula-safe):** `lib/utils/csv-export.ts`.
- **Existing mock-mode gating pattern:** `app/audit-logs/page.tsx:346-359` and `app/support/page.tsx`:
  `const showMockWorkspace = process.env.NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api';`
- **Existing test assertions to preserve:**
  - `tests/p09HardeningReadiness.test.ts`: asserts `GlobalSettingsPanel.tsx` retains `isPlatformDevControlsEnabled()` and no hardcoded actor names (`Alexander Sterling`, `Elena Rostova`, `Super-Admin Lead (Current)`).
  - `tests/platformRbacMatrix.test.ts:173`: asserts `billing_admin` is denied `/integrations` (preserved under both current policy and `integrations.hub.read`).
  - `tests/platform-sa02-overview-analytics-chrome.test.ts`: asserts sidebar badge contract (`integrations: undefined` in API mode).
  - `tests/navigation.test.ts`: asserts labels/breadcrumbs for `/communications`, `/settings`, `/integrations`.

---

## 4. Actual Backend Endpoints Available (`/api/platform/v1`)

All endpoints verified directly in `backend/src/modules/platform/platform.routes.ts`, `platform.controller.ts`, `platform.schemas.ts`, `platform-notices-integrations.repository.ts`, and `platform-oversight-monitoring-audit.repository.ts`.

### 4.1 Communications Workspace (`/communications`)

#### Platform Notices (5 endpoints)
| Method | Route | Backend Permission | Query / Body Schema | Actual Response Contract |
| --- | --- | --- | --- | --- |
| `GET` | `/notices` | `communications.notices.read` | `paginationQuerySchema` parsed, **only `status` forwarded** (`page`, `limit`, `search`, `tenantId` ignored!) | `{ items: PlatformNotice[] }` (unpaginated, ordered `createdAt DESC`, NO `meta`) |
| `POST` | `/notices` | `communications.notices.manage` | `createNoticeSchema` (`title`, `body`, `category`, `severity`, `targetType`, `targetPlanIds`, `targetTenantIds`, `requiresAcknowledgement`, `deliverViaEmail`, `deliverInApp`, `publishImmediately`, `scheduledPublishAt?`, `expiresAt?`) | `201` created `PlatformNotice` row |
| `POST` | `/notices/:id/publish` | `communications.notices.manage` | `:id` UUID, no body | `200` updated `PlatformNotice` row (blocks `ARCHIVED`, **does NOT block already `PUBLISHED`**) |
| `GET` | `/notices/:id/deliveries` | `communications.notices.read` | `:id` UUID | `{ notice, deliveries[], acknowledgements[] }` |
| `POST` | `/notices/:id/acknowledge` | `communications.notices.read` | `:id` UUID, no body | `200` inserted ack row or `{ noticeId, acknowledged: true }` |

Enum values verified in `platform-control.enums.ts`:
- `PLATFORM_NOTICE_CATEGORIES`: `MAINTENANCE`, `SECURITY`, `BILLING`, `PRODUCT_UPDATE`, `POLICY`, `INCIDENT`, `GENERAL`.
- `PLATFORM_NOTICE_STATUSES`: `DRAFT`, `SCHEDULED`, `PUBLISHED`, `EXPIRED`, `ARCHIVED`.
- `PLATFORM_NOTICE_TARGET_TYPES`: `GLOBAL`, `TENANTS`, `PLANS`, `PLATFORM_OPERATORS`.
- `PLATFORM_EXCEPTION_SEVERITIES`: `LOW`, `MEDIUM`, `HIGH`, `CRITICAL` (let's verify exact enum in schemas during build).

#### Related Existing Billing Notification Outbox (SA-07 — Reused Read/Action Integration)
| Method | Route | Backend Permission | Notes |
| --- | --- | --- | --- |
| `GET` | `/billing/notifications/outbox` | `billing.subscriptions.read` | Paginated `{ items, meta }`, `channel: "EMAIL"` only, masked recipient (`recipientMasked`), preserves `EMAIL_PROVIDER=dev` caveat (`TD-SA07-005`). |
| `POST` | `/billing/notifications/outbox/:id/requeue` | `billing.payments.manage` | Requires `Idempotency-Key` header; requeues `QUARANTINED`/`PERMANENT_FAILED`/`AMBIGUOUS_OUTCOME` to `PENDING` (not proof of delivery). |

#### Tenant-Only Communication Module (NOT Accessible to Platform Operators)
- `backend/src/modules/communication/` mounts strictly under `/api/v1/*` tenant context (`mod_communication` / `mod_notifications`). Platform operators cannot manage tenant email/SMS templates, provider credentials, or campaigns via `/api/platform/v1/*`.

### 4.2 Platform Settings Workspace (`/settings`)

| Method | Route | Backend Permission | Query / Body Schema | Actual Response Contract |
| --- | --- | --- | --- | --- |
| `GET` | `/settings` | `platform.settings.read` | None | `{ items: Array<{ key, value: Record<string, unknown>, description, updatedBy, updatedAt }> }` |
| `PUT` | `/settings/:key` | `platform.settings.update` | `:key` (`min 2, max 120`), body `{ value: Record<string, unknown>, description?: string }` | `200` upserted `platform_settings` row |

Related read/cross-link endpoints (already integrated in dedicated workspaces):
- `GET/PUT /support/sla-policies` (`/support`, SA-09) — note `PUT` requires `platform.settings.update`.
- `GET /modules`, `GET /features` (`/features`, SA-06).
- `GET /audit/logs?resourceType=platform_setting` (`/audit-logs`, SA-10).

Seeded/known `platform_settings` keys verified across migrations and seeds:
1. `maintenance_mode` (`0081`): `{ enabled: boolean, readOnlyTenants: boolean, message: string | null }`
2. `registration_policy` (`0081`): `{ autoApproveTrial: boolean, requireEmailVerification: boolean, defaultTrialDays: number }`
3. `billing_dunning_policy` (`0081`): `{ graceDays: number, maxRetryAttempts: number, suspendAfterExhausted: boolean }`
4. `security_session_policy` (`0081`, `0147`, `bootstrap-platform-admin.ts`, `sync-platform-catalog.ts`): `{ requireMfaForPlatformAdmins: boolean, maxBreakGlassMinutes: number, maxSupportGrantMinutes: number }`
5. Migration idempotency markers (`0162`): e.g. keys tracking schema migrations written by SQL migrations — **must be treated as read-only internal system rows in the UI** so operators cannot accidentally overwrite migration markers!

**CRITICAL:** `platformSettings` has **zero** secret-management endpoints, **zero** email/SMS provider credential endpoints, **zero** authentication/session TTL/cookie/CSRF/rate-limit override endpoints (all enforced by backend env vars and middleware), and **zero** per-key server-side value schema validation. Also, note `security_session_policy.requireMfaForPlatformAdmins` is stored in DB, while the backend enforces mandatory MFA for the 6 canonical roles via `PLATFORM_MFA_REQUIRED_ROLES` in `role-templates.ts` (`platform_owner`, `super_admin`, `operations_manager`, `platform_operator`, `technical_operator`, `billing_admin`).

### 4.3 Integrations Workspace (`/integrations`)

| Method | Route | Backend Permission | Query / Body Schema | Actual Response Contract |
| --- | --- | --- | --- | --- |
| `GET` | `/integrations/catalog` | `integrations.hub.read` | None | `{ items: PlatformIntegrationCatalogRow[] }` (`12` seeded keys from `0081`) |
| `GET` | `/integrations/tenants` | `integrations.hub.read` | `paginationQuerySchema` parsed, **only `tenantId`, `catalogKey` forwarded** (`healthStatus`, `page`, `limit`, `search` ignored!) | `{ items: Array<TenantIntegration & { organizationName }> }` (`metadata` masked via `maskSecretFields`) |
| `PUT` | `/integrations/tenants` | `integrations.hub.manage` | `upsertTenantIntegrationSchema` (`tenantId`, `catalogKey`, `displayName`, `isEnabled`, `connectionStatus`, `oauthStatus`, `credentialRef?`, `scopes`, `metadata`) | `200` upserted row (`metadata` masked) |
| `POST` | `/integrations/tenants/:id/health-check` | `integrations.hub.manage` | `:id` UUID | `200` updated `platform_tenant_integrations` row (**NOTE: does NOT probe external provider; derives status from local DB fields and hardcodes `latencyMs: 5`**) |
| `POST` | `/integrations/tenants/:id/reconnect` | `integrations.hub.manage` | `:id` UUID | `200` updated row (**NOTE: does NOT execute OAuth or external reconnect; directly sets `CONNECTED`/`AUTHORIZED`/`HEALTHY` in DB!**) |
| `GET` | `/integrations/logs` | `integrations.hub.read` | `paginationQuerySchema` parsed (`tenantId`, `catalogKey`, `limit` forwarded; default `25`, max `200`, no `page`) | `{ items: PlatformIntegrationLogRow[] }` (`details` masked via `maskSecretFields`) |
| `GET` | `/integrations/api-clients` | `integrations.hub.read` | `paginationQuerySchema` parsed, **only `tenantId` forwarded** | `{ items: ApiClientSummary[] }` (`keyHash` omitted; `keyPrefix` only) |
| `POST` | `/integrations/api-clients` | `integrations.hub.manage` | `createApiClientSchema` (`name`, `tenantId?`, `scopes` min 1, `expiresAt?`) | `201` `{ client, plaintextSecretKey }` (shown **strictly once** at creation!) |
| `POST` | `/integrations/api-clients/:id/revoke` | `integrations.hub.manage` | `:id` UUID | `200` `{ id, isActive, revokedAt }` |
| `GET` | `/integrations/webhooks` | `integrations.hub.read` | `paginationQuerySchema` parsed, **only `tenantId` forwarded** | `{ items: MaskedWebhookView[] }` (`hasSecret: boolean`; no secret returned) |
| `POST` | `/integrations/webhooks` | `integrations.hub.manage` | `createWebhookSchema` (`name`, `tenantId?`, `targetUrl` valid URL, `events` min 1) | `201` `{ webhook, initialSigningSecret }` (SSRF validated; secret shown **strictly once**!) |
| `PATCH` | `/integrations/webhooks/:id` | `integrations.hub.manage` | `updateWebhookSchema` (`name?`, `targetUrl?`, `events?`, `isActive?`) | `200` `MaskedWebhookView` |
| `POST` | `/integrations/webhooks/:id/test` | `integrations.hub.manage` | `:id` UUID | `200` `platform_webhook_deliveries` row (**fires real outbound HTTPS POST via `ssrfSafeFetch`!**) |
| `GET` | `/integrations/webhooks/:id/deliveries` | `integrations.hub.read` | `:id` UUID | `{ items: PlatformWebhookDeliveryRow[] }` (hardcoded `.limit(50)`) |

Related read-only endpoint:
- `GET /billing/webhooks` (`billing.subscriptions.read`) — inbound SaaS payment-gateway webhook events (already live at `/subscriptions/webhooks`).

Seeded `platform_integration_catalog` keys (`0081_phase43_platform_control_plane.sql:1330-1343`):
- **Payment (MUST remain disabled/not activated in SA-11):** `paystack`, `flutterwave`, `stripe` (`supportsOAuth: false`)
- **SMS:** `twilio`, `termii`
- **Email:** `sendgrid`, `smtp`
- **Video (OAuth 2.0 metadata only; no platform OAuth flow endpoint):** `zoom`, `google_meet`, `microsoft_teams` (`supportsOAuth: true`)
- **Storage:** `s3_storage`
- **Webhook:** `webhook_outbound`

---

## 5. Exact Canonical IAM Role Grants (Verified via `lib/iam/canonicalCatalog.ts`)

`dashboard/lib/iam/canonicalCatalog.ts` matches the backend registry verbatim and will **NOT** be modified.

| Permission | Roles Holding Permission |
| --- | --- |
| `communications.notices.read` | `platform_owner`, `super_admin`, `platform_operator`, `operations_manager`, `support_lead`, `readonly_auditor` |
| `communications.notices.manage` | `platform_owner`, `super_admin`, `platform_operator` |
| `platform.settings.read` | `platform_owner`, `super_admin`, `platform_operator`, `operations_manager`, `compliance_auditor`, `readonly_auditor` |
| `platform.settings.update` | `platform_owner`, `super_admin` |
| `integrations.hub.read` | `platform_owner`, `super_admin`, `platform_operator`, `operations_manager`, `technical_operator`, `compliance_auditor`, `readonly_auditor` |
| `integrations.hub.manage` | `platform_owner`, `super_admin`, `technical_operator` |
| `billing.subscriptions.read` | `platform_owner`, `super_admin`, `platform_operator`, `operations_manager`, `support_lead`, `billing_admin`, `readonly_auditor` |
| `billing.payments.manage` | `platform_owner`, `super_admin`, `billing_admin` |
| `audit.logs.read` | `platform_owner`, `super_admin`, `platform_operator`, `operations_manager`, `billing_admin`, `technical_operator`, `compliance_auditor`, `readonly_auditor` |
| `organizations.read` | All 9 canonical roles |

**Route policy mismatch identified (`SA-GAP-011`):**
- In `dashboard/lib/iam/rbac.ts`:
  - `/communications` allows `communications.notices.read`, `communications.notices.manage`, `system.maintenance.manage`, `platform.settings.update`, `organizations.update` (extra legacy keys not accepted by backend `GET /notices`).
  - `/integrations` requires `system.operations.read` AND `modules.registry.read` instead of backend's `integrations.hub.read` (meaning `support_lead` was erroneously denied correctly? Wait: `support_lead` holds both `system.operations.read` AND `modules.registry.read` so `support_lead` could open `/integrations` despite lacking `integrations.hub.read`, while `compliance_auditor` holds `integrations.hub.read` but lacks `modules.registry.read` and was blocked!).
  - Updating `/integrations` route policy to `anyPermissions: ['integrations.hub.read']` and `/communications` to `anyPermissions: ['communications.notices.read', 'communications.notices.manage']` aligns frontend route access strictly with backend enforcement while keeping `billing_admin` denied `/integrations` (preserving `tests/platformRbacMatrix.test.ts:173`). Note: let's double-check `tests/platformRbacMatrix.test.ts` before changing `/communications` or `/integrations` route policies!

---

## 6. Available Communication Channels & Delivery Telemetry Reality

| Channel | Backend Support on `/api/platform/v1` | Actual Operational Status |
| --- | --- | --- |
| In-App Platform Notices | `platform_notices` + `platform_notice_deliveries` + `platform_notice_acknowledgements` | Persisted in PostgreSQL; visible to tenants via `/api/v1/platform-notices`. **Caveat:** `dispatchNoticeDeliveries` marks `IN_APP` rows `status: "DELIVERED"` immediately upon insert (before tenant reads). |
| Email (Notices) | Optional `deliverViaEmail` calls `emailAdapter.sendGenericNotificationEmail()` | **`EMAIL_PROVIDER=dev` locally (`SMTP_HOST` empty).** Dev adapter logs metadata only and resolves cleanly, yet backend writes `status: "DELIVERED"` (`TD-SA11-001`)! Also stores raw `recipient: t.contactEmail`! |
| Email (Billing Notification Outbox) | `GET /billing/notifications/outbox` + `POST .../requeue` | Durable PostgreSQL outbox (`PENDING`, `PROCESSING`, `SENT`, `RETRYABLE_FAILED`, `PERMANENT_FAILED`, `AMBIGUOUS_OUTCOME`, `QUARANTINED`, `CANCELLED`). Under `EMAIL_PROVIDER=dev`, no real external email delivery occurs (`TD-SA07-005`). |
| Scheduled Notices Sweep | `processScheduledNoticesSweep()` invoked by `worker-runtime.ts` and `POST /monitoring/sweep` | Transitions due `SCHEDULED` → `PUBLISHED` and `PUBLISHED` past `expiresAt` → `EXPIRED`. |
| SMS / Push / WhatsApp | None on `/api/platform/v1` | **Unsupported** (tenant-only module `/api/v1/*`; no platform templates/dispatch). |
| Communication Templates / Policies / Campaigns / Suppression | None on `/api/platform/v1` | **Unsupported.** |

---

## 7. Secret-Handling, Credential Rotation & OAuth Capabilities

- **Platform Settings:** No write-only secret storage endpoint exists. Never send secret values (API keys, SMTP/SMS passwords, signing secrets, OAuth secrets, DB URLs, encryption keys) into `PUT /settings/:key`. UI must block/reject sensitive keys in custom JSON editors and mask any unexpected sensitive field names returned by `GET /settings`.
- **API Clients (`platform_api_clients`):** Backend generates `pk_...`, stores SHA-256 hash (`keyHash`), displays `plaintextSecretKey` strictly once in `POST /integrations/api-clients` response, and thereafter exposes only `keyPrefix`. **No rotation endpoint exists.** No backend runtime auth middleware currently validates `platform_api_clients` tokens (`TD-SA11-006`).
- **Outbound Webhooks (`platform_webhooks`):** Backend generates `whsec_...`, stores hash + AES-256-GCM encrypted secret (`secretEncrypted`), displays `initialSigningSecret` strictly once in `POST /integrations/webhooks` response, and thereafter returns `hasSecret: true` only. **No secret rotation or deletion endpoint exists.**
- **Tenant Integrations (`platform_tenant_integrations`):** Never stores raw secrets in `metadata` (masked by `maskSecretFields`); `credentialRef` is a string vault pointer (`vault://...`), NOT a secret input. **Never put plaintext keys into `credentialRef` or `metadata`.**
- **OAuth Connections:** `supportsOAuth: true` exists as catalog metadata on `zoom`, `google_meet`, `microsoft_teams`, **but zero platform OAuth authorize/callback endpoints exist** (all `ZOOM_*`, `GOOGLE_MEET_*`, `MICROSOFT_TEAMS_*` env vars are empty). `POST /integrations/tenants/:id/reconnect` does **not** perform OAuth — it mutates local DB status directly (`TD-SA11-005`).
- **Payment Gateways (`paystack`, `flutterwave`, `stripe`):** All env keys empty. Must remain **strictly disabled / read-only status only** in SA-11. UI must block enabling, reconnecting, or configuring credentials for `PAYMENT` category integrations.

---

## 8. Unsupported Functionality (Must Be Disclosed, Never Simulated)

1. **`/communications`:** Notification/email/SMS template registry & versioning, notification policies & quiet hours, channel provider vault configuration, SMS/Push/WhatsApp dispatch, campaign planning & audience drafts, tenant communication config visibility, recipient preferences & suppression lists, notice editing (`updateNoticeSchema` exists but no route), notice archiving/cancelling/deletion, and notice export/import package.
2. **`/settings`:** Platform branding/identity, localization/regional settings, academic defaults, notification sender defaults, authentication/password/session-TTL/cookie/CSRF/rate-limit policy endpoints, feature flags registry (use `/features`), tenant overrides (use `/features`), environment config matrix, rollout planner, change governance proposals (use `/approvals`), config version history & diff/rollback, and secret/credential management.
3. **`/integrations`:** Real external provider health probing, real OAuth authorization/callback/token refresh flows, payment gateway activation/configuration/transactions, API client secret rotation, API client IP allowlists/rate-limit enforcement/runtime key authentication, webhook secret rotation, webhook deletion, manual webhook delivery retry, webhook event fan-out workers, automated tenant provider state sync (`publishSafeTenantProviderStates`), and JSON governance package import.

---

## 9. New Backend Findings Discovered in SA-11 (`TD-SA11-001` – `TD-SA11-009`)

| ID | Backend Location | Finding | Severity | Mitigation in SA-11 UI |
| --- | --- | --- | --- | --- |
| `TD-SA11-001` | `platform-notices-integrations.repository.ts:282-320` | `dispatchNoticeDeliveries()` calls `sendGenericNotificationEmail()` instead of `sendGenericNotificationEmailWithReceipt()`, falsely recording `status: "DELIVERED"` under `EMAIL_PROVIDER=dev` and upon immediate `IN_APP` insert. Also stores raw `recipient: t.contactEmail` in `platform_notice_deliveries`. | **High** | Never display `"DELIVERED"` as verified external delivery; relabel `IN_APP` as `"Recorded (In-App Row)"` and `EMAIL` as `"Dispatch Attempted — Unconfirmed External Delivery (EMAIL_PROVIDER=dev)"`; mask email addresses before display; disclose raw email storage caveat. |
| `TD-SA11-002` | `platform-notices-integrations.repository.ts:212-264`, `platform.schemas.ts:3331`, `platform.routes.ts:1122-1143` | `publishNotice()` does not guard against republishing an already-`PUBLISHED` notice (duplicate deliveries/emails possible!). `PLATFORM_OPERATORS` target produces 0 delivery rows. `updateNoticeSchema` exists with zero edit/archive/delete routes. `listNotices` ignores `page`/`limit`/`search`/`tenantId` and omits `meta`. No idempotency keys on `POST /notices` or `/publish`. | Medium | Block UI publish button for non-`DRAFT`/non-`SCHEDULED` notices; require explicit confirmation & synchronous submit lock; warn that `PLATFORM_OPERATORS` emits 0 delivery rows; disclose unpaginated `status`-only server filtering and missing edit/archive routes. |
| `TD-SA11-003` | `platform-oversight-monitoring-audit.repository.ts:545-620`, `platform.schemas.ts:85,3375`, `0162` | `PUT /settings/:key` accepts arbitrary keys (`min 2, max 120`) and arbitrary JSON `value` with no per-key schema validation, no protection for internal migration markers (`0162`), no optimistic concurrency (`If-Match`), and no previous/new audit diff. `security_session_policy.requireMfaForPlatformAdmins` is stored in DB while mandatory MFA is enforced statically for 6 roles in `role-templates.ts`. | Medium/High | Render typed forms strictly for the 4 known platform keys with client-side Zod validation; mark migration markers/unknown keys read-only; block secret-like keys in values; display clear warning that changing `security_session_policy` does NOT alter env-controlled session TTL/cookies/CSRF/rate limits or static mandatory MFA enforcement; link to `/audit-logs?resourceType=platform_setting`. |
| `TD-SA11-004` | `platform-notices-integrations.repository.ts:854-926` | `runIntegrationHealthCheck()` does **not** contact the external provider; derives `HEALTHY`/`DISABLED`/`UNHEALTHY` solely from local PostgreSQL columns and hardcodes `latencyMs: 5`. | Medium | Label action `"Evaluate Stored Status (Local Only)"` and explicitly disclose no external network health probe is performed. |
| `TD-SA11-005` | `platform-notices-integrations.repository.ts:942-1020`, `723-851` | `reconnectIntegration()` does **not** execute OAuth or contact any external provider; unconditionally writes `isEnabled: true`, `connectionStatus: "CONNECTED"`, `oauthStatus: "AUTHORIZED"` (from `EXPIRED`/`REVOKED`), and `healthStatus: "HEALTHY"` in DB. `upsertTenantIntegration()` also allows setting `CONNECTED`/`AUTHORIZED` without provider verification. `publishSafeTenantProviderStates()` is never called by any route or worker. | **High** | **Do not expose fake `Reconnect` or `AUTHORIZED` state-forging controls** for OAuth/payment providers! Keep `PAYMENT` category strictly disabled/read-only. Warn clearly that `platform_tenant_integrations` records reflect operator-managed/stored metadata rather than verified live OAuth handshakes. |
| `TD-SA11-006` | `platform-notices-integrations.repository.ts:1091-1255` | `platform_api_clients` has zero runtime auth middleware consumers in `backend/src/` (keys are issued/revoked in the registry only). No secret rotation or pagination exists. | Medium | Explicitly disclose registry-only status, one-time secret display (never persisted in browser storage), and missing rotation endpoint. |
| `TD-SA11-007` | `platform-notices-integrations.repository.ts:1544-1645` | `testDispatchWebhook()` double-hashes the HMAC signature (`sha256(hmac_sha256(secret, rawPayload).hex)`), omits timestamp/replay-protection header, falls back to `""` if `decryptWebhookSecret` returns `null`, triggers a real outbound HTTPS POST synchronously via `ssrfSafeFetch`, and no domain event fan-out worker calls `platform_webhooks`. No secret rotation, delete, or manual retry endpoints exist. | Medium/High | Disclose exact signature caveat, synthetic ping-only behavior, no fan-out worker, no rotation/retry/delete; require explicit confirmation before triggering outbound `POST /webhooks/:id/test` with warning that it makes a real SSRF-checked HTTPS request; sanitize `payload`/`errorMessage` before rendering. |
| `TD-SA11-008` | `platform.openapi.ts:1214-1735` | OpenAPI response DTOs drift from actual repository shapes on `platformListIntegrationLogs`, `platformRunTenantIntegrationHealthCheck`, and `platformTestDispatchWebhook`. `listTenantIntegrations` ignores `healthStatus`, `page`, `limit`, `search`. `listApiClients` / `listWebhooks` ignore `page`, `limit`, `search`, `status`. `listWebhookDeliveries` hardcodes `.limit(50)`. | Low/Medium | Validate against actual verified runtime repository shapes (`.strip()`), avoid sending ignored params, and clearly label client-side loaded-record refinements. |
| `TD-SA11-009` | `platform-notices-integrations.repository.ts` (`maskSecretFields`) | `maskSecretFields()` masks `secret`, `token`, `password`, `apikey`, etc., but relies on `isSensitiveRedactionKey` — UI still applies strict SA-10-style client-side redaction across `metadata`, `details`, `payload`, `errorMessage`, and `settings.value`, plus masks emails in `platform_notice_deliveries`. | Low/Medium | Reuse `sanitizeAuditMetadata()` / `redactInlineSensitiveText()` / `sanitizeAuditText()` from `lib/audit/auditManagement.ts`. |

---

## 10. Proposed Controlled Implementation Scope (SA-11)

All changes strictly inside `dashboard/`. Zero edits to `backend/`, `frontend/`, or `lib/iam/canonicalCatalog.ts`.

1. **API & Pure Domain Modules (reusing `platformApiClient` + `lib/audit/auditManagement.ts`):**
   - `lib/communications/communicationsManagement.ts` — strict Zod schemas, notice status/target/severity/category enums, honest delivery-state mapper (never claiming external delivery without evidence), email masking, notice validation, sanitized error classifier.
   - `lib/api/platformCommunicationsApi.ts` — wrappers for all 5 `/notices*` endpoints (`retries: 0`, `retryOnAuthRefresh: false`, `suppressForbiddenHandler: true`).
   - `lib/platform-config/settingsManagement.ts` — strict Zod schemas for the 4 known `platform_settings` keys, internal/migration marker detection (read-only lock), secret-key rejection guard, safe value sanitizer, diff builder, honest scope/security disclosures. *(Reuse existing `platformService.listSettings` / `updateSetting` — no duplicate settings HTTP wrapper!)*
   - `lib/integrations/integrationsManagement.ts` — strict Zod schemas, payment-gateway disabled enforcement (`paystack`, `flutterwave`, `stripe`), one-time secret lifecycle helpers (memory-only, zero browser storage), `metadata`/`details`/`payload` redaction reusing SA-10 helpers, webhook HTTPS URL validation & SSRF client warning, sanitized error classifier.
   - `lib/api/platformIntegrationsApi.ts` — wrappers for all 14 `/integrations/*` endpoints (`retries: 0`, `retryOnAuthRefresh: false`, `suppressForbiddenHandler: true`).
2. **Route Policy Alignment (`lib/iam/rbac.ts`):**
   - Align `/communications` to `anyPermissions: ['communications.notices.read', 'communications.notices.manage']`.
   - Align `/integrations` to `anyPermissions: ['integrations.hub.read']`.
   - Keep `/settings` at `anyPermissions: ['platform.settings.read', 'platform.settings.update']`.
   - Double-check all existing RBAC tests (`platformRbacMatrix.test.ts`, `p06PlatformOperationsSupportAudit.test.ts`).
3. **Live Workspace Components (hard-gated in API/production mode; legacy mock workspaces kept strictly behind `NODE_ENV !== 'production' && getPlatformDataSourceMode() !== 'api'`):**
   - `components/communications/CommunicationsLiveView.tsx` + `app/communications/page.tsx`:
     - Tab 1: **Platform Notices** (list with server `status` filter + loaded-page search/category/target, create `DRAFT`/`SCHEDULED`/`PUBLISHED` with confirm & warning, inspect deliveries & acknowledgements with honest unconfirmed delivery semantics & masked emails, publish `DRAFT`/`SCHEDULED` only with confirm, acknowledge platform notice, grounded `/audit-logs?resourceType=platform_notice` link).
     - Tab 2: **Billing Notification Outbox** (reuses SA-07 `BillingNotificationOutboxPanel`, gated on `billing.subscriptions.read`, with `EMAIL_PROVIDER=dev` caveat).
     - Tab 3: **Channels & Delivery Reality** (honest channel availability table — in-app notices, email `EMAIL_PROVIDER=dev`, billing email outbox, SMS/Push/WhatsApp unavailable).
     - Tab 4: **Unavailable Modules** (templates, policies, campaigns, tenant configs, suppression, notice edit/archive).
   - `components/platform-config/PlatformSettingsLiveView.tsx` + `app/settings/page.tsx`:
     - Tab 1: **Backend Settings** (typed validated editors strictly for `maintenance_mode`, `registration_policy`, `billing_dunning_policy`, `security_session_policy`, gated on `platform.settings.update`, with preview diff + confirmation + secret-key rejection + read-only display for internal migration markers & unknown keys + grounded `/audit-logs?resourceType=platform_setting` link).
     - Tab 2: **Security & Runtime Boundaries** (honest disclosure of env-enforced controls: MFA static roles, session TTL, cookies, CSRF, rate limits — zero fake toggles!).
     - Tab 3: **Related Live Workspaces** (deep links to `/features`, `/approvals`, `/support?tab=sla`, `/audit-logs`).
     - Tab 4: **Unavailable Modules** (branding, localization, academic defaults, notification sender/provider secrets, environment config matrix, rollout planner, config version history).
   - `components/integrations/IntegrationsLiveView.tsx` + `app/integrations/page.tsx`:
     - Tab 1: **Integration Catalog** (12 DB catalog entries with `PAYMENT` strictly flagged `Disabled by Policy`, `VIDEO` OAuth flagged `No Platform OAuth Flow`).
     - Tab 2: **Tenant Integration Records** (server `tenantId`/`catalogKey` filters + loaded-page filter, register/update metadata ONLY for non-payment integrations with warning against secrets & fake `AUTHORIZED` states, `Evaluate Stored Status` local-only health check clearly labeled, NO fake OAuth reconnect button for OAuth/payment providers!).
     - Tab 3: **API Clients** (list, create with one-time memory-only secret display modal + explicit copy/dismiss wiping state, zero `localStorage`/`sessionStorage`, revoke with confirm, registry-only disclosure).
     - Tab 4: **Outbound Webhooks** (list, register HTTPS URL with SSRF notice & one-time signing secret display wiped on close, edit/activate/deactivate, delivery history `.limit(50)` with redacted payloads, test ping strictly behind confirmation modal explaining real outbound HTTPS POST + `TD-SA11-007`).
     - Tab 5: **Integration Logs** (server `tenantId`/`catalogKey`/`limit` + redacted `details`).
     - Tab 6: **Inbound Billing Webhooks & Unavailable Modules** (link to `/subscriptions/webhooks`, honest disclosure of disabled payment gateways, missing OAuth/rotation/retry/fan-out).
   - **Legacy `IntegrationConfigModal.tsx`:** Keep strictly inside dev mock mode; verify API mode never imports or renders it.
4. **Tests & Verification:**
   - Add focused `tests/platform-sa11-comms-settings-integrations.test.ts` covering all required unit, contract, security, redaction, secret-handling, payment-disabled, delivery-semantics, cancellation, CSRF, 401/403, duplicate-submit, and static-hygiene checks.
   - Run `npx tsc --noEmit`, targeted ESLint, full `npm run lint`, full `npm test`, `npm run build`.
   - Execute isolated live backend + headless Chrome verification (ephemeral PG DB, Redis DB 12, separate ports, `EMAIL_PROVIDER=dev`, payment gateways blank, zero external webhook calls!).
   - Write `dashboard/docs/PHASE_SA_11_COMPLETION_REPORT.md`.

---

*Pre-implementation audit complete. Proceeding to controlled implementation within `dashboard/` only.*
