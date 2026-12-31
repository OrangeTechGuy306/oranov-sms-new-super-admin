# Phase SA-01 — Completion Report

**Project:** Joey SaaS School Management System  
**Phase:** SA-01 — Authentication, MFA, Sessions, Refresh Rotation & CSRF Integration  
**Programme:** Super Admin Dashboard Backend Integration (SA-00 to SA-13)  
**Baseline Date:** 2026-12-30  
**Repository Modified:** `dashboard/` (`/Users/mac/Documents/projects/react/sms/dashboard`)  
**Read-Only Repositories:** `backend/`, `frontend/`  

---

## A. Final Status

```text
PHASE_SA_01_COMPLETE_WITH_DOCUMENTED_LIMITATIONS
```

**Rationale (strict honesty):**
- All core SA-01 implementation requirements—CSRF double-submit cookie attachment (`sms_platform_csrf` → `X-CSRF-Token`), CSRF error normalization and recovery UX, Next.js same-origin proxy validation and documentation (`PLATFORM_API_PROXY_TARGET`), `logout-all` and MFA recovery-code regeneration API helpers and UI flows, the `rememberMe=true` `/2fa` carry-over fix, comprehensive unit tests, TypeScript checking, ESLint, production build, read-only proxy verification against `sms_dev`, and full live Chrome Playwright verification against an isolated PostgreSQL 17.12 + Redis 7.4.12 backend—passed.
- Marked `WITH_DOCUMENTED_LIMITATIONS` because:
  1. The two pre-existing Playwright specs (`e2e/platform-auth.spec.ts` and `e2e/platform-api-client.spec.ts`, 11 tests) require an external Phase 85F/86 control server (`E2E_CONTROL_URL` / `E2E_CONTROL_TOKEN`) not present in the repository and were not executed directly; an equivalent dedicated Chrome Playwright live verification script was executed instead.
  2. Email-token flows (`forgot-password`, `reset-password`, `accept-invitation`) were verified via existing unit test suites (`platform-password-recovery.test.ts`, `platform-invitation-acceptance.test.ts`) rather than live email-capture E2E in this phase.
  3. Account lifecycle endpoints (`/auth/accounts/:pool/:userId/*`) remain intentionally out of scope (deferred to SA-05).

---

## B. Repository Preservation

### Git Roots, Branches, and Commits

| Repository | Git Root | Branch | Starting HEAD | Ending HEAD |
| --- | --- | --- | --- | --- |
| `dashboard` | `/Users/mac/Documents/projects/react/sms/dashboard` | `main` | `4b1c514610864b18339d40f3fc77a8db91c92633` | `4b1c514610864b18339d40f3fc77a8db91c92633` |
| `backend` | `/Users/mac/Documents/projects/react/sms/backend` | `main` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` | `6d9a12481bb0726f15ccf8a2af2531c0ad3133df` |
| `frontend` | `/Users/mac/Documents/projects/react/sms/frontend` | `main` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` | `6b49e341582f0e877db0b8bcc57ea1c8201de8e7` |

### Starting Working Tree Status
- `dashboard/`: **0** modified tracked, **0** untracked (clean baseline).
- `backend/`: **19** modified tracked, **35** untracked (pre-existing W13–W18 and SA-00 artifacts; preserved intact).
- `frontend/`: **0** modified tracked, **0** untracked (clean baseline).

### Ending Working Tree Status
- `dashboard/`: **13** modified tracked, **3** untracked (including this report), plus **2** gitignored env files updated/created (`.env*` is ignored by `dashboard/.gitignore`).
- `backend/`: **19** modified tracked, **35** untracked (byte-for-byte unchanged status; zero files modified or deleted).
- `frontend/`: **0** modified tracked, **0** untracked (strictly untouched).

### Files Changed in `dashboard/` (Tracked)
- `lib/api/dataSource.ts`
- `lib/api/platformApiClient.ts`
- `lib/api/platform-auth-api.ts`
- `lib/auth/platformAuthService.ts`
- `lib/types/auth.ts`
- `next.config.ts`
- `components/providers/PlatformAuthContext.tsx`
- `components/auth/PlatformTwoFactorForm.tsx`
- `components/auth/PlatformChangePasswordForm.tsx`
- `components/auth/PlatformMfaEnrollmentForm.tsx`
- `components/auth/PlatformSessionExpiredModal.tsx`
- `components/security/PlatformActiveSessionsPanel.tsx`
- `app/login/page.tsx`

### Files Updated/Created in `dashboard/` (Gitignored via `.env*`)
- `.env.example` (updated to document server-side `PLATFORM_API_PROXY_TARGET=http://127.0.0.1:4000`)
- `.env.local` (created locally with `PLATFORM_API_PROXY_TARGET=http://127.0.0.1:4000`; tracked `.env` left untouched)

### Files Created in `dashboard/` (Untracked)
- `lib/config/proxy.ts`
- `tests/platform-csrf-and-auth-sa01.test.ts`
- `docs/PHASE_SA_01_COMPLETION_REPORT.md`

### Files Deleted
- None (`0` files deleted in any repository).

### Unrelated Changes Confirmation
- No reset, clean, stash, checkout, or overwrite was performed on any repository.
- Existing `backend/` modifications and untracked files were preserved verbatim.
- `frontend/` was never modified.
- `sms_dev` PostgreSQL 17 database (`platform_users_count=1`) and Redis DB `0` were never mutated; live write tests ran strictly against an isolated ephemeral database (`sms_sa01_e2e_tmp`) and Redis DB `15`, both cleaned up in `finally`.

---

## C. Implementation Summary

### 1. CSRF Cookie Reader & Header Attachment (`SA-GAP-001`)
- Added `PLATFORM_CSRF_COOKIE_NAME` (`"sms_platform_csrf"`), `PLATFORM_CSRF_HEADER_NAME` (`"X-CSRF-Token"`), and `readPlatformCsrfCookie()` in [platformApiClient.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platformApiClient.ts).
- Handles SSR/non-DOM environments (`document` undefined), missing cookies, empty/whitespace values, quoted cookie values, valid URL-encoded values, malformed percent-encoding, and control characters (`\r`, `\n`, `\0`) safely without throwing or logging.
- Updated `buildHeaders()` to accept HTTP `method` and attach `X-CSRF-Token` strictly on non-safe methods (`POST`, `PUT`, `PATCH`, `DELETE`) when not already provided by the caller.
- Safe methods (`GET`, `HEAD`, `OPTIONS`) never attach `X-CSRF-Token`.
- Re-reads `document.cookie` on every mutation (never cached in memory), ensuring rotated cookies after login or `/auth/refresh` apply immediately—including on idempotent 401 refresh retries.
- Missing/malformed cookies never fabricate a fallback token; the backend remains authoritative.
- Preserved `Accept`, `Content-Type`, `Authorization`, `Idempotency-Key`, `If-Match`, `X-Request-Id`, `X-Correlation-Id`, and caller-provided `X-CSRF-Token` headers.
- Excluded `/auth/mfa/recovery-codes/regenerate` from automatic 401 refresh so wrong-password or invalid-TOTP responses never trigger bogus refresh attempts.
- Added `redactTokenFromMessage()` defense-in-depth in `buildApiErrorFromResponse()` so if a server error ever echoes the current CSRF token (`length >= 8`), it is replaced with `[REDACTED]`.

### 2. CSRF Error Normalization & Recovery UX (`SA-GAP-012` subset)
- Aligned error parsing with the actual backend contract (`backend/src/common/middleware/platform-csrf.middleware.ts`): HTTP `403` with `details.reasonCode` (`CSRF_TOKEN_MISSING`, `CSRF_TOKEN_EXPIRED`, `CSRF_TOKEN_INVALID`, `CSRF_TOKEN_MISMATCH`, `CSRF_CROSS_SITE_REJECTED`, `CSRF_REFERER_REJECTED`) as well as direct top-level `code` matching.
- Added `PLATFORM_CSRF_REASON_CODES`, `extractPlatformCsrfReasonCode()`, `isPlatformCsrfErrorCode()`, `PlatformApiError.getCsrfReasonCode()`, and `PlatformApiError.isCsrfError()` in [dataSource.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/dataSource.ts).
- Updated `getUserFriendlyPlatformError()` to detect CSRF errors before generic `403` RBAC denials and return non-retryable, secret-free recovery guidance.
- Extended `PlatformAuthErrorCode`, `PlatformAuthErrorDetails`, `normalizeAuthErrorCode()`, and `formatSafeAuthErrorMessage()` in [platform-auth-api.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platform-auth-api.ts) to normalize CSRF codes and display actionable recovery copy.
- Added CSRF recovery actions ("Refresh Page" / "Sign In Again") in `<AlertBanner action={...}>` across [app/login/page.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/app/login/page.tsx), [PlatformTwoFactorForm.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/auth/PlatformTwoFactorForm.tsx), [PlatformChangePasswordForm.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/auth/PlatformChangePasswordForm.tsx), [PlatformMfaEnrollmentForm.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/auth/PlatformMfaEnrollmentForm.tsx), [PlatformSessionExpiredModal.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/auth/PlatformSessionExpiredModal.tsx), and [PlatformActiveSessionsPanel.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/security/PlatformActiveSessionsPanel.tsx).
- Verified zero blind replay occurs on CSRF `403` failures across all unsafe mutations.

### 3. Next.js Same-Origin Proxy Configuration (`SA-GAP-002`)
- Created [proxy.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/config/proxy.ts) exporting `PLATFORM_API_PROXY_SOURCE`, `resolvePlatformApiProxyTarget()`, and `buildPlatformApiRewrites()` to validate server-side `PLATFORM_API_PROXY_TARGET` (accepting only valid `http:`/`https:` URLs without query strings or fragments, stripping trailing slashes, failing safely to `[]` on unset/invalid values).
- Updated [next.config.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/next.config.ts) to delegate `rewrites()` to `buildPlatformApiRewrites()` while keeping all existing Next.js config (`experimental`, `cacheComponents`, `partialPrefetching`, `turbopack`) intact.
- Documented `PLATFORM_API_PROXY_TARGET=http://127.0.0.1:4000` (server-side only, not `NEXT_PUBLIC_*`) in `.env.example` and configured it locally in gitignored `.env.local` without overwriting tracked `.env`.

### 4. Authentication API Helpers (`SA-GAP-012` subset)
- Extended [platform-auth-api.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/api/platform-auth-api.ts) (no duplicate API client or service):
  - `POST /api/platform/v1/auth/logout-all` → `platformAuthApi.logoutAll()` validating `{ loggedOutAll: true, revokedSessionCount: number }`.
  - `POST /api/platform/v1/auth/mfa/recovery-codes/regenerate` → `platformAuthApi.regenerateMfaRecoveryCodes({ currentPassword, code })` matching `backend/src/modules/auth/auth.schemas.ts` (`mfaRegenerateCodesRequestSchema`) and returning `{ recoveryCodes: string[] }` without caching, logging, or persisting codes.
  - Added error contexts `logout_all` and `mfa_recovery_regenerate`, plus `MFA_NOT_ENABLED` error code.
- Confirmed all existing auth endpoints (`login`, `login/2fa`, `login/2fa/resend`, `forgot-password`, `reset-password`, `invitations/accept`, `change-password`, `mfa/enroll`, `mfa/verify`, `refresh`, `logout`, `sessions`, `sessions/:id`, `sessions/revoke-others`, `me`, `session`, `rbac/me`) route through the shared `platformApiClient`.

### 5. Auth State, `rememberMe=true` Bug Fix & Session Management UI
- Added `PlatformAuthLogoutAllResult`, `PlatformMfaRegenerateCodesResult`, and optional `rememberMe?: boolean` on `PlatformTwoFactorChallengeState` in [auth.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/types/auth.ts).
- Fixed a pre-existing bug where checking `rememberMe=true` on `/login` for MFA-enabled accounts was silently overwritten to `false` by `/2fa` (because backend uses `input.rememberMe ?? challenge.rememberMe`): [platformAuthService.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/auth/platformAuthService.ts) now carries `rememberMe` on the pending challenge state and [PlatformTwoFactorForm.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/auth/PlatformTwoFactorForm.tsx) initializes `rememberDevice` from `Boolean(pendingTwoFactor?.rememberMe)`.
- Added `logoutAll()` and `regenerateMfaRecoveryCodes()` to [platformAuthService.ts](file:///Users/mac/Documents/projects/react/sms/dashboard/lib/auth/platformAuthService.ts) and [PlatformAuthContext.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/providers/PlatformAuthContext.tsx):
  - `logoutAll()` clears client authentication state only when the backend confirms `loggedOutAll: true` (or returns `401` indicating the session is already gone). On `403` CSRF or transient failures, it surfaces the error honestly without clearing authenticated state or pretending other devices were signed out.
  - `regenerateMfaRecoveryCodes()` returns codes strictly to ephemeral caller state and never caches them on the service or context.
- Extended [PlatformActiveSessionsPanel.tsx](file:///Users/mac/Documents/projects/react/sms/dashboard/components/security/PlatformActiveSessionsPanel.tsx) with:
  - "Sign Out All Devices" button protected by `ConfirmDialog` and `actionLockRef`.
  - Collapsed-by-default "MFA Recovery Codes" regeneration card (visible only when `user?.twoFactorEnabled && !isSimulatedAuth`), requiring current password + 6-digit TOTP, clearly warning that previous codes are permanently invalidated, providing Copy All / Download `.txt` / save acknowledgment checkbox, and wiping sensitive values on close, dismiss, and unmount.

---

## D. API Verification

No passwords, session tokens, CSRF token values, MFA secrets, or recovery codes are included below.

| Method | Endpoint | Test Scenario | Expected | Actual | Path Tested |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/platform/v1/system/status` | Direct backend health baseline (`sms_dev`) | `200`, `namespace: "platform"` | `200`, `namespace: "platform"` | Direct (`127.0.0.1:4000`) |
| `GET` | `/api/platform/v1/system/status` | Same-origin rewrite parity (`sms_dev`) | `200`, matches backend JSON | `200`, `basePath: "/api/platform/v1"` | Next.js proxy (`localhost:3001`) |
| `GET` | `/api/platform/v1/auth/session` | Unauthenticated check (`sms_dev`) | `401`, `AUTHENTICATION_REQUIRED` | `401`, `AUTHENTICATION_REQUIRED` | Next.js proxy (`localhost:3001`) |
| `POST` | `/api/platform/v1/auth/login` | Allowed `Origin: http://localhost:3001` (invalid creds) | `401` (passes CORS/Origin) | `401`, `AUTHENTICATION_REQUIRED` | Next.js proxy (isolated DB) |
| `POST` | `/api/platform/v1/auth/login` | Disallowed `Origin: https://evil.example` | `403`, `CORS_ORIGIN_REJECTED` | `403`, `CORS_ORIGIN_REJECTED` | Next.js proxy (isolated DB) |
| `POST` | `/api/platform/v1/auth/login` | Disallowed `Referer: https://evil.example/phish` | `403`, `CSRF_REFERER_REJECTED` | `403`, `CSRF_REFERER_REJECTED` | Next.js proxy (isolated DB) |
| `POST` | `/api/platform/v1/auth/login` | `Sec-Fetch-Site: cross-site` | `403`, `CSRF_CROSS_SITE_REJECTED` | `403`, `CSRF_CROSS_SITE_REJECTED` | Next.js proxy (isolated DB) |
| `POST` | `/api/platform/v1/auth/login` | Temp-password login (no pre-existing CSRF cookie) | `200`, `mustChangePassword=true`, v2 CSRF cookie, no fabricated `X-CSRF-Token` | `200`, redirected to `/change-password`, `hasCsrf: false`, HttpOnly auth + non-HttpOnly v2 `sms_platform_csrf` | Next.js proxy + Chrome |
| `POST` | `/api/platform/v1/auth/change-password` | Forced password change while restricted | `200`, `X-CSRF-Token` attached, unlocks `/mfa-enroll` | `200`, `hasCsrf: true`, redirected to `/mfa-enroll` | Next.js proxy + Chrome |
| `POST` | `/api/platform/v1/auth/mfa/enroll` | Initiate mandatory TOTP enrollment | `200`, `X-CSRF-Token` attached, QR + Base32 key | `200`, `hasCsrf: true`, QR + manual key rendered | Next.js proxy + Chrome |
| `POST` | `/api/platform/v1/auth/mfa/verify` | Invalid then valid TOTP (`delta=-1`) | `401` `MFA_INVALID`, then `200` + 8 recovery codes | `401` `MFA_INVALID`, then `200`, 8 codes, `hasCsrf: true` | Next.js proxy + Chrome |
| `POST` | `/api/platform/v1/auth/logout` | Normal logout via TopBar UI | `200`, `X-CSRF-Token` attached, cookies cleared | `200`, `hasCsrf: true`, session/refresh/CSRF cookies cleared | Next.js proxy + Chrome |
| `POST` | `/api/platform/v1/auth/login` + `/auth/login/2fa` | `rememberMe=true` login + `/2fa` TOTP (`delta=0`) | Checkbox stays checked on `/2fa`; v2 CSRF TTL ~7d (168h) | Checkbox checked, `200`, CSRF TTL ~168h (v2 format) | Next.js proxy + Chrome |
| `POST` | `/api/platform/v1/auth/refresh` | Cleared access cookie + reload `/security/sessions` | `200`, `X-CSRF-Token` attached, rotates access/refresh/CSRF, keeps ~168h TTL | `200`, `hasCsrf: true`, all 3 rotated, TTL ~168h | Next.js proxy + Chrome |
| `POST` | `/api/platform/v1/auth/sessions/revoke-others` | Negative CSRF checks (missing / mismatch / expired / invalid) | `403` with exact `details.reasonCode` | `403` `CSRF_TOKEN_MISSING`, `CSRF_TOKEN_MISMATCH`, `CSRF_TOKEN_EXPIRED`, `CSRF_TOKEN_INVALID` | Next.js proxy + Chrome |
| `GET` | `/api/platform/v1/auth/sessions` | List sessions across 2 active contexts | `200`, shows current + remote session | `200`, current & remote displayed | Next.js proxy + Chrome |
| `DELETE` | `/api/platform/v1/auth/sessions/:sessionId` | Revoke remote session via ConfirmDialog | `200`, `X-CSRF-Token` attached, remote gets `401` | `200`, `hasCsrf: true`, Context B `/auth/me` returned `401` | Next.js proxy + Chrome |
| `POST` | `/api/platform/v1/auth/mfa/recovery-codes/regenerate` | Wrong password, then valid password + TOTP (`delta=+1`) | `401`, then `200` + 8 new codes; old code rejected; new code accepted | `401`, then `200`, `hasCsrf: true`, 8 new codes, old code failed, new code succeeded | Next.js proxy + Chrome |
| `POST` | `/api/platform/v1/auth/logout-all` | "Sign Out All Devices" across 2 active contexts | `200`, `X-CSRF-Token` attached, both contexts revoked, cookies cleared | `200`, `hasCsrf: true`, Context C `/auth/me` returned `401`, all cookies cleared | Next.js proxy + Chrome |

---

## E. Test Results

| Test category | Executed | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| API client unit tests (`platform-api-client.test.ts` + SA-01 client cases) | 22 | 22 | 0 | 0 |
| Authentication unit tests (`platform-auth-api`, `platform-auth`, `platform-active-sessions`, `platform-onboarding`, `platform-password-recovery`, `platform-invitation-acceptance`, SA-01 auth helper cases) | 77 | 77 | 0 | 0 |
| CSRF tests (cookie reader + normalization/recovery cases in `platform-csrf-and-auth-sa01.test.ts`) | 5 | 5 | 0 | 0 |
| Proxy tests (`platform-csrf-and-auth-sa01.test.ts` proxy/env suite) | 2 | 2 | 0 | 0 |
| Full `npm test` suite (49 files, `tests/**/*.test.ts`, includes all rows above) | 780 | 780 | 0 | 0 |
| Pre-existing Playwright specs (`e2e/platform-auth.spec.ts`, `e2e/platform-api-client.spec.ts`) | 0 | 0 | 0 | 11 |
| Live Chrome Playwright SA-01 verification script (isolated PG 17 + Redis 7 + proxy) | 1 (14 workflow assertions) | 1 | 0 | 0 |
| TypeScript (`npx tsc --noEmit`) | 1 | 1 | 0 | 0 |
| ESLint (15 modified/new files) | 1 | 1 | 0 | 0 |
| Production build (`npm run build`) | 1 | 1 | 0 | 0 |

*Note on existing suite count:* The SA-01 prompt referenced approximately 807 tests across 48 test files; running the actual `package.json` script `npm test` (`tsx --test tests/**/*.test.ts`) discovered 49 test files (48 pre-existing + 1 new `platform-csrf-and-auth-sa01.test.ts`) and executed **780** tests with **780 passed, 0 failed, 0 skipped**.

### Exact Commands Executed
1. `cd /Users/mac/Documents/projects/react/sms/dashboard && npx tsc --noEmit` → Exit `0`
2. `cd /Users/mac/Documents/projects/react/sms/dashboard && npm test` → Exit `0` (`780/780` passed)
3. `cd /Users/mac/Documents/projects/react/sms/dashboard && npx tsx --test tests/platform-csrf-and-auth-sa01.test.ts` → Exit `0` (`16/16` passed)
4. `cd /Users/mac/Documents/projects/react/sms/dashboard && npx eslint lib/api/dataSource.ts lib/api/platformApiClient.ts lib/api/platform-auth-api.ts lib/auth/platformAuthService.ts lib/types/auth.ts lib/config/proxy.ts next.config.ts components/providers/PlatformAuthContext.tsx components/auth/PlatformTwoFactorForm.tsx components/auth/PlatformChangePasswordForm.tsx components/auth/PlatformMfaEnrollmentForm.tsx components/auth/PlatformSessionExpiredModal.tsx components/security/PlatformActiveSessionsPanel.tsx app/login/page.tsx tests/platform-csrf-and-auth-sa01.test.ts` → Exit `0`
5. `cd /Users/mac/Documents/projects/react/sms/dashboard && npm run build` → Exit `0` (`105/105` static pages generated)
6. `cd /Users/mac/Documents/projects/react/sms/backend && npx tsx <artifact-scratch>/run-sa01-live-verification.ts` → Exit `0` (read-only `sms_dev` proxy parity + isolated `sms_sa01_e2e_tmp` / Redis DB `15` live Chrome Playwright suite + clean teardown; `sms_dev` `platform_users_count=1` confirmed)

---

## F. Security Verification

- **Token protection:** Confirmed zero access tokens, refresh tokens, CSRF tokens, MFA secrets, or recovery codes written to `localStorage`, `sessionStorage`, console logs, or URLs. Confirmed empty `localStorage` and `sessionStorage` in real Chrome across unauthenticated redirect, recovery-code display, recovery-code regeneration, and post-logout-all states.
- **Cookie protection:** Verified `sms_platform_session` (`HttpOnly=true`, `path=/`), `sms_platform_refresh` (`HttpOnly=true`, `path=/api/platform/v1/auth`), `sms_platform_session_active` (`HttpOnly=false`), and `sms_platform_csrf` (`HttpOnly=false`, `path=/`, v2 format with ~168h TTL on `rememberMe=true`). No backend cookie setting was weakened.
- **CSRF protection:** Verified `X-CSRF-Token` attached on `POST`, `PUT`, `PATCH`, and `DELETE`, omitted on `GET`/`HEAD`/`OPTIONS`, never fabricated when missing, rotated cookies re-read on every mutation, backend `Origin`/`Referer`/`Sec-Fetch-Site` enforcement intact, all four negative reason codes (`CSRF_TOKEN_MISSING`, `CSRF_TOKEN_MISMATCH`, `CSRF_TOKEN_EXPIRED`, `CSRF_TOKEN_INVALID`) rejected with `403`, and zero blind replay on CSRF `403`.
- **MFA protection:** All mandatory-MFA roles remain untouched on backend; no MFA disable UI or bypass added; TOTP verification, anti-replay, and single-use recovery-code invalidation verified live.
- **Authentication & fail-closed behavior:** Protected routes (`/security/sessions`, `/organizations`) remained blocked while unauthenticated or `mustChangePassword=true`; `logout` and `logout-all` cleared cookies and client state with zero stale authenticated UI; single-flight 401 refresh preserved with no infinite loops; no mock auth fallback in API mode.
- **Token redaction:** Verified `PlatformApiError.message` redacts any echoed CSRF token (`[REDACTED]`) and `PlatformAuthApiError` never surfaces token values.

---

## G. Remaining Limitations

| Limitation | Reason | Impact | Risk | Recommended Follow-Up | Blocks SA-02? |
| --- | --- | --- | --- | --- | --- |
| Pre-existing Playwright specs (`e2e/platform-auth.spec.ts`, `e2e/platform-api-client.spec.ts`, 11 tests) not executed directly | Require external Phase 85F/86 control server (`E2E_CONTROL_URL` / `E2E_CONTROL_TOKEN`) not checked into the repo | Low — core SA-01 flows were executed via dedicated real-Chrome Playwright verification against isolated PG17 + Redis 7 | Low | Optional: wire reusable local E2E harness script if desired in CI | No |
| Email-token flows (`forgot-password`, `reset-password`, `accept-invitation`) not re-run live in Chrome during SA-01 | Out of scope for setting up email capture; existing unit suites (`20/20` tests) passed | Low — flows already use `platformApiClient` and passed unit tests | Low | Re-verify live when operator invitation workflows are exercised in SA-05 | No |
| Account lifecycle endpoints (`/auth/accounts/:pool/:userId/*`) not implemented in UI | Explicitly out of scope per SA-01 §7.4 | None for SA-01 | Low | Implement in SA-05 | No |
| `dashboard/.env.local` is gitignored | Required by Next.js conventions and `.gitignore` (`.env*`) | Developers cloning fresh must copy `PLATFORM_API_PROXY_TARGET` from `.env.example` into `.env.local` | Low | Documented clearly in `.env.example` | No |

---

## H. SA-01 Gap Closure

| Gap ID | SA-01 Scope | Status | Evidence |
| --- | --- | --- | --- |
| `SA-GAP-001` | CSRF double-submit header (`sms_platform_csrf` → `X-CSRF-Token`) in `platformApiClient.ts` | **CLOSED** | Unit tests (22 API/CSRF cases) + live Chrome Playwright mutation header checks & 403 negative matrix (`MISSING`, `MISMATCH`, `EXPIRED`, `INVALID`) |
| `SA-GAP-002` | Next.js same-origin proxy configuration & `PLATFORM_API_PROXY_TARGET` documentation | **CLOSED** | `lib/config/proxy.ts`, `next.config.ts`, `.env.example`, `.env.local`, proxy unit tests, and live parity check (`localhost:3001/api/platform/v1/system/status` → `200`) |
| `SA-GAP-012` | SA-01 subset: CSRF expiry/error recovery UX, `logout-all`, `mfa/recovery-codes/regenerate`, `rememberMe=true` `/2fa` carry-over | **PARTIALLY CLOSED** *(SA-01 subset complete)* | Unit + live Chrome verification complete; `/auth/accounts/:pool/:userId/*` remains deferred to SA-05 |
| `SA-GAP-016` | SA-01 subset: CSRF, proxy, logout-all, recovery-code regeneration unit & live auth Playwright tests | **PARTIALLY CLOSED** *(SA-01 subset complete)* | `tests/platform-csrf-and-auth-sa01.test.ts` (16/16) + live Chrome Playwright suite passed; remaining modules' test coverage stays open for SA-02–SA-13 |

---

## I. Next Phase Recommendation

All SA-01 acceptance criteria for CSRF, same-origin proxying, authentication, MFA, `rememberMe=true` refresh rotation, session management, `logout-all`, recovery-code regeneration, security hygiene, typecheck, ESLint, unit tests, and production build are verified.

**Recommendation:** Proceed to **Phase SA-02** (as defined in `backend/docs/PHASE_SA_00_SUPER_ADMIN_INTEGRATION_ROADMAP.md`) when ready. Implementation has stopped at SA-01 per instruction.
