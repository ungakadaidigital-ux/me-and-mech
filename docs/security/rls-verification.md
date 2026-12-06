# Me & Mech — RLS Verification Record (PKG-010)

**Status: DB-level verification IN PROGRESS** (see "Open items" before marking closed)
**Environment:** GitHub Codespaces, local Postgres (`supabase/postgres:15.1.1.78` via docker compose), 33 migrations applied, seeded test data. **Not staging, not production.**
**Scripts:** `scripts/rls-seed.sh`, `scripts/rls-check.sh`, `scripts/schema-probe.sh`
**Date of final clean run (fresh DB, all parts, 0 INCONCLUSIVE):** `____` (fill after that run)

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
| Child-table writes (C2) | UPDATE/DELETE: 4 pass. INSERT: **2 INCONCLUSIVE** — test harness copied a GENERATED column (`amount`); harness fixed, re-run pending |

Latest local run: **2026-12-05 10:29 IST** (non-fresh DB; see open item 3).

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

## 4A. RLS-bypass inventory (observed 2026-12-06, grep of `apps/backend/src`; code review pending)

Modules importing the **service-key** client (`db/admin-client.ts`) bypass RLS; each must scope by workshop in code:

| Module | Nature | Review priority |
|---|---|---|
| `invoice/invoice.service.ts` | user-facing, money | **High** — covered by API isolation test |
| `subscription/subscription.service.ts` | billing state per workshop | High |
| `notification/notification.repository.ts` | per-workshop notifications | High |
| `pdf/pdf-storage.ts` | invoice PDFs in Storage (path/signed URL) | High — verify path prefixed by workshopId |
| `engagement/engagement.service.ts` | per-workshop engagement data | Medium |
| `lib/audio-storage.ts` | voice recordings in Storage | Medium — verify path prefix |
| `db/repository-factory.ts` | builds repositories | Medium — confirm which client customer/vehicle/job-card repositories get |
| `auth/auth.routes.ts`, `auth/otp.service.ts`, `auth/session.service.ts`, `onboarding/*` | system-level, pre-workshop | Low (no tenant yet) |
| `referral/reward-worker.service.ts`, `lib/security-audit.ts` | system workers / audit | Low |

Modules importing the **user-scoped** client (`db/user-client.ts`, anon key + caller's JWT, RLS applies): only `middleware/attach-repositories.ts`. So RLS protects whatever the per-request repositories handle; everything above relies on application-level `workshop_id` scoping.
Tool: `scripts/admin-client-audit.sh` (heuristic review aid, not proof).

## 5. Open items before closing PKG-010 (DB level)
1. ~~`reward_transactions` vacuous~~ — closed (seed now supplies a valid `reward_type` and `idempotency_key`).
2. ~~`job_card_items` / `invoice_line_items` uncovered~~ — read isolation closed (B3). Child-table INSERT test (C2) is INCONCLUSIVE until the harness fix is re-run.
3. Final clean run on a **fresh DB** (`docker compose down -v && docker compose up -d db`): migrations -> `rls-seed.sh` -> `rls-check.sh`, all parts 0 FAIL / 0 INCONCLUSIVE / 0 VACUOUS.
4. Repeat A-C2 on the **staging Supabase project** (exists; 33 migrations applied per project owner — to be confirmed by the run). Use the Session pooler URL and the `STAGING_REF` guard; checks are read-only and writes are rolled back; never run `rls-seed.sh` on staging.
5. API-level cross-tenant test (Workshop A JWT must get 404/empty for Workshop B data).

## 6. Reproduce
```bash
export TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/postgres"
bash scripts/verify-static.sh | tee apps/backend/verify-report.txt   # migrations
bash scripts/rls-seed.sh
bash scripts/rls-check.sh | grep -v '^PASS' | tee apps/backend/rls-report.txt

# tables outside Part B:
psql "$TEST_DATABASE_URL" -Atc "select tablename from pg_tables where schemaname='public' and tablename<>'workshops' and tablename not in (select table_name from information_schema.columns where table_schema='public' and column_name='workshop_id') order by 1"
```
Outcome labels: PASS / FAIL / VACUOUS (nothing proven) / INCONCLUSIVE / NOT VERIFIED. Only PASS counts as verified.

## 7. Operational notes
- Test scripts refuse to run unless `TEST_DATABASE_URL` points to localhost/db/127.0.0.1.
- Do not run `GRANT` statements on the local `supabase/postgres` image: they crashed the server (segfault) during testing. Use a fresh DB so Supabase default grants are intact.
- `*-report.txt` outputs are gitignored; this file is the permanent record.
