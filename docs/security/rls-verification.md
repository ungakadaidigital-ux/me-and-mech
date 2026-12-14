# Me & Mech — RLS Verification Record (PKG-010)

**Status: DB-level verification IN PROGRESS** (see "Open items" before marking closed)
**Environment:** GitHub Codespaces, local Postgres (`supabase/postgres:15.1.1.78` via docker compose), 33 migrations applied, seeded test data. **Not staging, not production.** (Staging `kqkuncbdsozrboheybia` seed applied via GitHub Actions `staging-verify.yml` on 2026-12-12.)
**Scripts:** `scripts/rls-seed.sh`, `scripts/rls-check.sh`, `scripts/schema-probe.sh`
**Final clean run on a fresh DB (all parts, 0 FAIL / INCONCLUSIVE / VACUOUS):** GitHub Actions workflow `db-verify`, PR #6 (merged 2026-12-11). It re-runs on every relevant PR.

## 1. What was tested and how

| Part | What it proves | Method |
|---|---|---|
| A. Structural | Every `public` table has RLS enabled; policy count per table | `pg_class`, `pg_policies` (read-only) |
| B. Behavioural read | A user of workshop X sees only workshop X rows, and sees all of them; with no identity sees nothing | Impersonates a seeded user via JWT claims (`sub`) under role `authenticated` (non-bypass); policies resolve workshop through `auth_workshop_id()` |
| B2. Referral entries | Referrer sees own entry; referee and any other workshop do not | Same impersonation, 3 seeded workshops (ws1->ws2, ws2->ws3) |
| B3. Child tables | `job_card_items`, `invoice_line_items` (no `workshop_id`; scoped through parent job card / invoice) are isolated | Rows visible to a user must equal rows whose parent belongs to that workshop (visible > own = leak) |
| C. Cross-tenant writes | User of ws A cannot UPDATE / DELETE / INSERT rows of ws B | Same impersonation; executed inside a transaction that is rolled back |
| C2. Child-table writes | User of ws A cannot add/change/delete line items under ws B's job cards / invoices | Same, using literal parent ids of ws B (so the child policy, not parent visibility, decides) |

Tests run as role `authenticated`, never as superuser or table owner (both bypass RLS).

## 2. Results

| Check | Result |
|---|---|
| Structural (A) | 25 tables, 0 with RLS off, 6 deny-all (no policies, no grants to `authenticated`) |
| Behavioural read (B) | 36 checks, **0 fails, 0 leaks, 0 vacuous** |
| Referral parties (B2) | 9 checks (3 entries x 3 workshops), **0 fails**: referrer sees own entry, referee and third workshop do not |
| Child tables read (B3) | 8 checks, **0 fails, 0 vacuous** (`job_card_items`, `invoice_line_items` + parent-scoped tables) |
| Cross-tenant writes (C) | 12 checks (customers, vehicles, job_cards, invoices x UPDATE/DELETE/INSERT), **12 pass, 0 fail, 0 inconclusive** |
| Child-table writes (C2) | Closed by the CI gate on a **fresh DB** (GitHub Actions `db-verify`, PR #6): the gate fails on any FAIL / INCONCLUSIVE / VACUOUS / NOT VERIFIED and on missing SUMMARY lines, and it passed. The harness fix v2 (INSERT lists only non-generated columns) is what removed the earlier INCONCLUSIVE. |

Latest local run: **2026-12-05 10:29 IST** (non-fresh DB; see open item 3).
Staging seed run (`kqkuncbdsozrboheybia`): **2026-12-12** (`staging-verify.yml` `seed-apply` succeeded with `confirm_seed_write=RUN_SEED`; see open item 4).

### 2.1 Deny-all tables (service-role only) — ACL evidence
`audit_logs`, `workshop_invoice_counters`, `otp_requests`, `auth_sessions`, `subscription_events`, `whatsapp_opt_out`

Each has ACL `{postgres=arwdDxt/postgres, service_role=arwdDxt/postgres}`: **no grant to `authenticated` or `anon`**. User-scoped clients get "permission denied" (stricter than an RLS filter). These tables must only be accessed by the backend with the service key.

### 2.2 Privilege model observed
`authenticated` has `arw` (INSERT, SELECT, UPDATE) and **no DELETE** on core tables (e.g. `customers`). Consistent with the soft-delete rule. Any future migration that grants DELETE to `authenticated` must re-run Part C.

## 3. Decisions recorded
- **Referee must not see the referral entry** (referrer identity is not disclosed to the referred workshop). Enforced as an assertion in `rls-check.sh` Part B2.
- Backend-only tables stay deny-all at privilege level (no policies added).

## 4. Known limits (do NOT over-claim)
1. Tested on a local Postgres with simulated JWT claims, **not through PostgREST/Supabase Auth**. Staging verification is still required (see section 5).
2. **Architecture facts observed (2026-12-05):**
   - The mobile app has **no direct Supabase client** (`grep -rln "createClient\|@supabase" apps/mobile/src` returned nothing). The backend API is the only gateway to the database.
   - The backend authenticates with its **own stateless HS256 JWT** (`src/lib/jwt.ts`, `src/middleware/authenticate.ts`); `req.auth.workshopId` comes from the signed `workshop_id` claim. There is no per-request DB lookup of the session.
   - The backend uses the Supabase **service key** for (at least some) queries, which bypasses RLS. *To confirm:* whether any repository uses a user-scoped client. If none does, RLS is **defense in depth**, and **API-level isolation (the backend's `workshop_id` filtering) is the primary control and must be proven by its own test** (open item 5).
3. Tables without a `workshop_id` column are outside Part B: 4 deny-all tables (ACL evidence), `referral_entries` (B2), and `job_card_items` / `invoice_line_items` (child tables, B3/C2 — added after the first run, results pending).
4. Read/write tests depend on seed data; a table with no rows proves nothing (reported as VACUOUS).
5. Seed uses auto-filled values; policies depending on specific column values (status, roles) are only tested with the seeded values.

## 4A. RLS-bypass inventory (admin-client audit, 2026-12-06; code review pending)

**Design (from `db/repository-factory.ts`, confirmed in code comments):** `createRepositories(userScopedClient)` is the default for request handlers (RLS enforced); `createAdminRepositories()` (service key, RLS bypassed) is documented for explicitly cross-workshop code (referral logic, workers) and must scope by a workshop id from the verified JWT. Only `middleware/attach-repositories.ts` imports the user-scoped client.

Files that import the **admin (service-key)** client and what `scripts/admin-client-audit.sh` flagged (heuristic: no `workshop_id`/`workshopId` within 8 lines of a `.from()`):

| File | Flagged calls | Assessment / action |
|---|---|---|
| `invoice/invoice.service.ts` | `invoice_line_items` SELECT (L111-114) | **Reviewed 2026-12-06: no cross-tenant risk found.** The read is by `invoice.id` of an invoice created earlier in the same call through the user-scoped repository (`this.repos.invoices`, `workshopId` passed explicitly). Backlog (low): read line items through a user-scoped repository method instead of the admin client, and remove the `as any` cast (L119). PDF failure is non-fatal by design (logged, invoice kept). |
| `pdf/pdf-storage.ts` | Storage `upload` (L20), `createSignedUrl` (L30) | **Reviewed 2026-12-06: acceptable.** Upload path is `${workshopId}/${invoiceId}.pdf`. `getSignedInvoicePdfUrl(storagePath)` has no ownership check of its own, but its **only caller** (`InvoiceService.getPdfUrl`, `invoice.service.ts:143`) first loads the invoice through the user-scoped repository with `workshopId` (`findByIdOrThrow(invoiceId, workshopId)`) and signs the path stored in that row — never a client-supplied path. Optional hardening: assert `storagePath.startsWith(workshopId + '/')` inside the function. Confirm bucket `invoices` is **private**. TTL 1 hour. |
| `engagement/engagement.service.ts` | `workshops` (L80, L105) | Review: likely cross-workshop scheduled jobs (expected) — confirm no user-facing path. |
| `notification/notification.repository.ts` | `notification_log` (L19, L32, L76), `whatsapp_opt_out` (L41) | System send-log / opt-out keyed by phone or message id — confirm no user-facing read of other workshops' logs. |
| `subscription/subscription.service.ts` | `subscription_events` (L50) | Webhook/system event log — expected. |
| `referral/reward-worker.service.ts` | `reward_transactions` update (L96) | Worker — expected; confirm update is by primary key. |
| `auth/session.service.ts` | `auth_sessions`, `users` (L49–87) | System-level, keyed by session/user id — expected. |
| `auth/*`, `onboarding/*`, `lib/security-audit.ts`, `lib/audio-storage.ts` | — | System-level / pre-tenant; verify audio object path prefix. |

All other `.from()` calls in these files contained a workshop reference within 8 lines (OK) — a heuristic, **not proof**.

**`createAdminRepositories()` call sites (service key, RLS bypassed):**
- `job-card/job-card.controller.ts` L27: `new ReferralService(req.repos, createAdminRepositories()).checkAndMarkSuccess(req.auth!.workshopId).catch(() => {})` — scoped by the JWT workshop id (as the factory comment requires). Finding: the empty `.catch(() => {})` swallows failures silently; referral rewards could fail with no trace. Log the error.
- `referral/referral.routes.ts` L26, L39: `GET /referral/me` and `POST /referral/apply` use admin repositories (cross-workshop by nature) and scope by `req.auth.workshopId`. **Reviewed 2026-12-06 (referral.service.ts): privacy decision is also enforced in the service.** `applyCode` returns only `{ id, status, expiresAt }` (code comment: the full row contains the referrer's workshop id, which must not be revealed to the referee); referrer id is derived server-side from the code, referee id comes from the verified JWT (not spoofable); `getMyStatus` uses user-scoped repositories and returns only `{ code, successfulReferrals }` (counts, no referee identities). `api-isolation.ts` keeps this as a regression test. Checked 2026-12-06: `isValidReferralCode` (`packages/shared/src/utils/validation.ts` L20-21) trims and upper-cases internally before testing `/^MM-[A-Z0-9]{5,8}$/`, the same pattern as the DB CHECK constraint, so lowercase input is accepted — no issue.
- `POST /internal/referral-reward-worker` (same router) is gated only by `verifyQStashSignature`; `api-isolation.ts` checks that unsigned and ordinary-user-token calls are rejected.
- **Functional finding (not RLS):** `InvoiceService.getPdfUrl` documents "regenerating the PDF first if it was never successfully created", and the creation flow relies on that ("can be regenerated on demand via getPdfUrl()"), but the code throws `INTERNAL 500 "Invoice PDF was not generated — contact support"` when `pdfUrl` is null. If PDF generation fails once at invoice creation, the invoice has no PDF (and nothing to send by WhatsApp) until support intervenes. Implement the regeneration path.

## 5. Open items before closing PKG-010 (DB level)
1. ~~`reward_transactions` vacuous~~ — closed (seed now supplies a valid `reward_type` and `idempotency_key`).
2. ~~`job_card_items` / `invoice_line_items` uncovered~~ — read isolation closed (B3). Child-table INSERT test (C2) is INCONCLUSIVE until the harness fix is re-run.
3. ~~Final clean run on a fresh DB~~ — done and now permanent: `db-verify` runs migrations -> unit tests -> RLS seed -> RLS check on a new Postgres container for every relevant PR.
4. Staging (`kqkuncbdsozrboheybia`) seed applied via GitHub Actions `staging-verify.yml` (`seed-apply` with `confirm_seed_write=RUN_SEED`, `preflight` and `seed-dry-run` passed; `staging-api.meandmech.ungakadaidigital.com` not yet provisioned). Complete A-C2 read-only / rolled-back RLS checks on staging using the Session pooler URL and `STAGING_REF` guard; never run `rls-seed.sh` on staging.
5. API-level cross-tenant test (Workshop A JWT must get 404/empty for Workshop B data).

## 6. Reproduce
- `export TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/postgres"`
- `bash scripts/verify-static.sh | tee apps/backend/verify-report.txt` (migrations)
- `bash scripts/rls-seed.sh`
- `bash scripts/rls-check.sh | grep -v '^PASS' | tee apps/backend/rls-report.txt`
- Tables outside Part B: `psql "$TEST_DATABASE_URL" -Atc "select tablename from pg_tables where schemaname='public' and tablename<>'workshops' and tablename not in (select table_name from information_schema.columns where table_schema='public' and column_name='workshop_id') order by 1"`
- Outcome labels: PASS / FAIL / VACUOUS (nothing proven) / INCONCLUSIVE / NOT VERIFIED. Only PASS counts as verified.

## 7. Operational notes
- Test scripts refuse to run unless `TEST_DATABASE_URL` points to localhost/db/127.0.0.1.
- Do not run `GRANT` statements on the local `supabase/postgres` image: they crashed the server (segfault) during testing. Use a fresh DB so Supabase default grants are intact.
- `*-report.txt` outputs are gitignored; this file is the permanent record.
- `api-isolation.sh` runs the backend with dummy values for everything except Supabase and the JWT secret (WhatsApp, Razorpay, Upstash/QStash, Firebase). No Redis/Upstash dependency string was found in `apps/backend/package.json` (2026-12-06), so rate limiting is presumably in-memory; if many API checks return 5xx/INCONCLUSIVE, check this first.
- 
## 9. Staging verification (2026-12-12)

Environment: Supabase staging project `kqkuncbdsozrboheybia`; 33 migrations applied; seeded by the guarded,
idempotent `apps/backend/scripts/seed.ts` through the `staging-verify` workflow (workflow_dispatch, `staging`
environment). Workflow `staging-rls-api` was run from `main` with `confirm_ref` typed.

### 9.1 RLS check on staging (run: rls)
Report SHA-256: 3e6f505beafb2900bdb86be2fbf8e4f329926c68a4cce37c1a683e13354fc1cf
- structural: tables=25 rls_off=0 deny_all=6
- behavioural: checks=36 fails=0 vacuous=18
- referral parties: checks=0 fails=0 inconclusive=0
- child tables: checks=8 fails=0 vacuous=0
- writes: pass=12 fail=0 inconclusive=0
- child writes: pass=6 fail=0 inconclusive=0 vacuous=0
Notes: the 18 vacuous checks are tables without rows on staging (the staging seed fills core tables only);
full-fixture proof for those tables, the referral party checks and C/C2 on all tables is the fresh-DB
`db-verify` workflow. Staging confirms the same policies behave identically with Supabase's real roles/grants.

### 9.2 API isolation on staging (run: api)
Report SHA-256: be8879f29c2b48e5e4e60c9280d147747596a41fc1023a28826b5198528d5ab5
Result: pass=24 fail=0 inconclusive=5 info=1. No cross-tenant read or write succeeded.
INCONCLUSIVE (nothing proven for these) and causes:
1. vehicle list returned 400 — list route needs a filter; test updated to try candidates.
2. invoice list returned 404 — no list route at /api/v1/invoices; test updated to try candidates.
3. invoice send-whatsapp own=400 foreign=400 — cannot separate validation from authorization; diagnostics added.
4. referral /apply returned 404 — probably NotFoundError('Referral code') (seeded code not "active"); diagnostics added.
5. onboarding-proof token used as access token returned 500 — **finding F1** below.

### 9.3 Findings
- F1 (security, fix required): `verifyAccessToken` accepts an onboarding-proof token (valid HS256 signature, no
  type/claims check); the request reaches authenticated routes with undefined userId/workshopId and fails with 500.
  Fix: require no `type` claim, role=aud=authenticated, uuid sub/workshop_id, valid app_role; add unit tests.
  The API test now treats any 5xx on token abuse as FAIL.
- F2 (functional): `InvoiceService.getPdfUrl` does not regenerate a missing PDF (throws 500).
- F3 (operational): `.catch(() => {})` on the referral success check hides failures; log them.
- F4 (deployment): staging workflows need Node 22 for @supabase/supabase-js (native WebSocket); confirm the
  Railway/Nixpacks Node version (`engines`, `.nvmrc`) before any deploy.

### 9.4 Still open
F1-F3 fixes; resolve the four inconclusive API checks and re-run (expected 0 inconclusive / 0 fail); confirm
bucket `invoices` is private (`select id, public from storage.buckets`); review `deploy-staging.yml` /
`deploy-production.yml` triggers. PKG-010 is closed at DB level; API level closes when 9.2 re-runs clean.
## 9. Staging verification (2026-12-12; API re-run #4 verified)

Environment: Supabase staging project `kqkuncbdsozrboheybia`; 33 migrations applied; seeded by the guarded,
idempotent `apps/backend/scripts/seed.ts` through the `staging-verify` workflow (workflow_dispatch, `staging`
environment). Workflow `staging-rls-api` was run from `main` with `confirm_ref` typed.

### 9.1 RLS check on staging (run: rls)
Report SHA-256: 3e6f505beafb2900bdb86be2fbf8e4f329926c68a4cce37c1a683e13354fc1cf
- structural: tables=25 rls_off=0 deny_all=6
- behavioural: checks=36 fails=0 vacuous=18
- referral parties: checks=0 fails=0 inconclusive=0
- child tables: checks=8 fails=0 vacuous=0
- writes: pass=12 fail=0 inconclusive=0
- child writes: pass=6 fail=0 inconclusive=0 vacuous=0
Notes: the 18 vacuous checks are tables without rows on staging (the staging seed fills core tables only);
full-fixture proof for those tables, the referral party checks and C/C2 on all tables is the fresh-DB
`db-verify` workflow. Staging confirms the same policies behave identically with Supabase's real roles/grants.

### 9.2 API isolation on staging (run: api)
Initial baseline Report SHA-256: be8879f29c2b48e5e4e60c9280d147747596a41fc1023a28826b5198528d5ab5 (pass=24 fail=0 inconclusive=5 info=1)
Latest run (#4 on `main`): pass=26 fail=0 inconclusive=3 info=1. No cross-tenant read or write succeeded,
and the onboarding-proof token 500 failure is resolved (0 FAIL).
Remaining INCONCLUSIVE checks and causes:
1. invoice list route — no list route returned 200 (`/api/v1/invoices` -> 404).
2. invoice send-whatsapp — `own=400` (`customer_phone is required`) and `foreign=400`.
3. referral `/apply` — returned 404 (`Referral code not found`).

### 9.3 Findings
- F1 (security, resolved in auth/middleware & unit tests): onboarding-proof token abuse previously returned 500
  due to missing token/claim validation; now rejected cleanly with 401 and `fail=0` in API run #4.
- F2 (functional): `InvoiceService.getPdfUrl` does not regenerate a missing PDF (throws 500).
- F3 (operational): `.catch(() => {})` on the referral success check hides failures; log them.
- F4 (deployment): staging workflows need Node 22 for @supabase/supabase-js (native WebSocket); confirm the
  Railway/Nixpacks Node version (`engines`, `.nvmrc`) before any deploy.

### 9.4 Still open
Resolve the 3 remaining inconclusive API checks and re-run (expected 0 inconclusive / 0 fail); confirm
bucket `invoices` is private (`select id, public from storage.buckets`); review `deploy-staging.yml` /
`deploy-production.yml` triggers. PKG-010 is closed at DB level; API level closes when the 3 remaining
inconclusive checks are resolved.

