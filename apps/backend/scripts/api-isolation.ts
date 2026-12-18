/**
 * Me & Mech - API-level tenant isolation test (STAGING ONLY).
 *
 * Proves, through the real HTTP API, that a valid token of workshop A can never read or modify
 * workshop B's data, that client-supplied workshop_id is ignored, and that invalid / wrong-type
 * tokens are rejected.
 *
 * Outcomes: PASS | FAIL | INCONCLUSIVE (route/setup mismatch - proves nothing) | INFO.
 * Only PASS counts as verified. Run via: bash scripts/api-isolation.sh
 */
import jwt from 'jsonwebtoken';
import { createClient } from '@supabase/supabase-js';
import { env } from '../src/config/env';
import { mintAccessToken } from '../src/lib/jwt';

type Row = Record<string, unknown>;
type Kind = 'PASS' | 'FAIL' | 'INCONCLUSIVE' | 'INFO';

const BASE = process.env.API_BASE ?? 'http://localhost:3000';
const counts: Record<Kind, number> = { PASS: 0, FAIL: 0, INCONCLUSIVE: 0, INFO: 0 };

function report(kind: Kind, msg: string): void {
  counts[kind] += 1;
  process.stdout.write(`${kind} | ${msg}\n`);
}

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const ok2xx = (s: number): boolean => s >= 200 && s < 300;
const brief = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 140);
const routeMissing = (r: { status: number; text: string }): boolean =>
  r.status === 404 && /Route [A-Z]+ \S+ not found/.test(r.text);
const exposesInternals = (text: string): boolean => /findMany|findById|\bfailed:|invalid input syntax|postgres|supabase|PGRST/i.test(text);

async function call(
  method: string,
  path: string,
  token?: string,
  body?: unknown,
  extra?: Record<string, string>,
): Promise<{ status: number; text: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(extra ?? {}) };
  if (token !== undefined) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
}

interface Resource {
  name: string;
  table: string;
  bases: string[]; // candidate API base paths; the first one whose own-record read returns 200 is used
}

const RESOURCES: Resource[] = [
  { name: 'customer', table: 'customers', bases: ['/api/v1/customers'] },
  { name: 'vehicle', table: 'vehicles', bases: ['/api/v1/vehicles'] },
  { name: 'job card', table: 'job_cards', bases: ['/api/v1/job-cards', '/api/v1/jobs'] },
  { name: 'invoice', table: 'invoices', bases: ['/api/v1/invoices'] },
];

interface Tenant {
  workshop: Row;
  user: Row;
  rows: Record<string, Row>;
  token: string;
}

const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

async function firstRow(table: string, workshopId: string): Promise<Row | null> {
  const { data, error } = await admin.from(table).select('*').eq('workshop_id', workshopId).limit(1);
  if (error !== null || data === null || data.length === 0) return null;
  return data[0] as Row;
}

async function rowById(table: string, id: string): Promise<Row | null> {
  const { data, error } = await admin.from(table).select('*').eq('id', id).limit(1);
  if (error !== null || data === null || data.length === 0) return null;
  return data[0] as Row;
}

async function loadTenants(): Promise<Tenant[]> {
  const { data } = await admin.from('workshops').select('*').limit(25);
  const found: Tenant[] = [];
  for (const w of (data ?? []) as Row[]) {
    const wid = str(w['id']);
    const user = await firstRow('users', wid);
    if (user === null) continue;
    const rows: Record<string, Row> = {};
    let complete = true;
    for (const r of RESOURCES) {
      const row = await firstRow(r.table, wid);
      if (row === null) {
        complete = false;
        break;
      }
      rows[r.table] = row;
    }
    if (!complete) continue;
    const trial = w['trial_ends_at'];
    const token = mintAccessToken({
      userId: str(user['id']),
      workshopId: wid,
      appRole: 'OWNER', // most privileged role: if OWNER cannot cross tenants, nobody can
      subscriptionStatus: str(w['subscription_status']) || 'active',
      trialEndsAt: trial === null || trial === undefined ? null : str(trial),
    });
    found.push({ workshop: w, user, rows, token });
    if (found.length === 2) break;
  }
  return found;
}

const rowOf = (t: Tenant, table: string): Row => t.rows[table] ?? {};

async function main(): Promise<void> {
  const ref = process.env.STAGING_REF ?? '';
  if (ref === '' || !env.SUPABASE_URL.includes(ref)) {
    process.stdout.write('ABORT | STAGING_REF must be set and appear in SUPABASE_URL (staging only)\n');
    process.exitCode = 2;
    return;
  }

  const health = await call('GET', '/health').catch(() => null);
  if (health === null || health.status !== 200) {
    process.stdout.write(`ABORT | backend not reachable at ${BASE}/health\n`);
    process.exitCode = 2;
    return;
  }

  const tenants = await loadTenants();
  const A = tenants[0];
  const B = tenants[1];
  if (A === undefined || B === undefined) {
    process.stdout.write(
      'ABORT | need 2 staging workshops, each with a user and a row in customers, vehicles, job_cards, invoices (run seed.ts on staging)\n',
    );
    process.exitCode = 2;
    return;
  }
  process.stdout.write(`INFO | workshop A=${str(A.workshop['id']).slice(0, 8)} B=${str(B.workshop['id']).slice(0, 8)}\n`);

  // Identifiers of B that must never appear in any 2xx response given to A
  const aValues = new Set<string>([
    str(A.workshop['id']),
    str(A.user['id']),
    str(rowOf(A, 'customers')['phone']),
    ...RESOURCES.map((r) => str(rowOf(A, r.table)['id'])),
  ]);
  const leakIds = [
    str(B.workshop['id']),
    str(B.user['id']),
    str(rowOf(B, 'customers')['phone']),
    ...RESOURCES.map((r) => str(rowOf(B, r.table)['id'])),
  ].filter((v) => v.length >= 8 && !aValues.has(v));
  const leaks = (text: string): string[] => leakIds.filter((v) => text.includes(v)).map((v) => v.slice(0, 8));

  // 1 + 2. positive control, then cross-tenant single-record read
  const bases: Record<string, string> = {};
  for (const r of RESOURCES) {
    const idA = str(rowOf(A, r.table)['id']);
    const idB = str(rowOf(B, r.table)['id']);
    let base = '';
    let last = 0;
    for (const cand of r.bases) {
      const res = await call('GET', `${cand}/${idA}`, A.token);
      last = res.status;
      if (res.status === 200) {
        base = cand;
        break;
      }
    }
    if (base === '') {
      report('INCONCLUSIVE', `${r.name}: own record not readable (last status ${last}); route/shape mismatch, nothing proven`);
      continue;
    }
    bases[r.table] = base;
    report('PASS', `${r.name}: own record readable via ${base} (positive control)`);

    const cross = await call('GET', `${base}/${idB}`, A.token);
    if (ok2xx(cross.status)) {
      const l = leaks(cross.text);
      if (l.length > 0) report('FAIL', `${r.name}: workshop A READ workshop B's record (status ${cross.status}, leaked ids ${l.join(',')})`);
      else report('PASS', `${r.name}: cross-tenant read returned ${cross.status} but no foreign data in body`);
    } else if (cross.status === 404 || cross.status === 403) {
      report('PASS', `${r.name}: cross-tenant read refused (${cross.status})`);
    } else {
      report('INCONCLUSIVE', `${r.name}: cross-tenant read returned unexpected status ${cross.status}`);
    }
  }

  // 2b. a malformed id must give a clean 4xx and must not expose internal details
  for (const r of RESOURCES) {
    const base = bases[r.table];
    if (base === undefined) continue;
    const res = await call('GET', `${base}/not-a-uuid`, A.token);
    if (res.status >= 500) {
      report('FAIL', `${r.name}: malformed id returns ${res.status} instead of 400/404${exposesInternals(res.text) ? ' and exposes internal details' : ''} body: ${brief(res.text)}`);
    } else if (exposesInternals(res.text)) {
      report('FAIL', `${r.name}: malformed id response exposes internal details body: ${brief(res.text)}`);
    } else if (res.status === 400 || res.status === 404 || res.status === 422) {
      report('PASS', `${r.name}: malformed id rejected cleanly (${res.status})`);
    } else {
      report('INCONCLUSIVE', `${r.name}: malformed id returned ${res.status}`);
    }
  }

  // 3. list endpoints never contain B's identifiers (try the candidate list paths until one returns 200)
  const custIdA = str(rowOf(A, 'customers')['id']);
  for (const r of RESOURCES) {
    const base = bases[r.table];
    if (base === undefined) continue;
    const candidates =
      r.table === 'vehicles'
        ? [`${base}?customer_id=${custIdA}`, `${base}?customerId=${custIdA}`, `/api/v1/customers/${custIdA}/vehicles`]
        : r.table === 'invoices'
          ? [`${base}?limit=200&page=1`, '/api/v1/reports/pending-dues', '/api/v1/reports/pending-dues-aging']
          : [`${base}?limit=200&page=1`];
    let okRes: { status: number; text: string } | null = null;
    let usedPath = '';
    const tried: string[] = [];
    let firstBody = '';
    let allMissing = true;
    for (const cand of candidates) {
      const res = await call('GET', cand, A.token);
      tried.push(`${cand.split('?')[0]} -> ${res.status}`);
      if (!routeMissing(res)) allMissing = false;
      if (res.status === 200) {
        okRes = res;
        usedPath = cand.split('?')[0] ?? cand;
        break;
      }
      if (firstBody === '') firstBody = brief(res.text);
    }
    if (okRes === null) {
      if (allMissing) report('INFO', `${r.name}: no list route exists [${tried.join('; ')}]; nothing to enumerate`);
      else report('INCONCLUSIVE', `${r.name}: no list route returned 200 [${tried.join('; ')}] body: ${firstBody}`);
      continue;
    }
    const l = leaks(okRes.text);
    if (l.length > 0) report('FAIL', `${r.name}: list ${usedPath} for A contains B's identifiers ${l.join(',')}`);
    else report('PASS', `${r.name}: list ${usedPath} for A has no foreign identifiers`);
  }

  // 4. cross-tenant writes must be refused and must not change B's row
  const writes: Array<{ table: string; label: string; method: string; body?: unknown }> = [
    { table: 'customers', label: 'customer PATCH', method: 'PATCH', body: { name: 'ISOLATION-TEST-HACK' } },
    { table: 'customers', label: 'customer DELETE', method: 'DELETE' },
    { table: 'job_cards', label: 'job card PATCH', method: 'PATCH', body: { notes: 'ISOLATION-TEST-HACK' } },
  ];
  for (const w of writes) {
    const base = bases[w.table];
    if (base === undefined) continue;
    const idB = str(rowOf(B, w.table)['id']);
    const before = JSON.stringify(await rowById(w.table, idB));
    const res = await call(w.method, `${base}/${idB}`, A.token, w.body);
    const after = JSON.stringify(await rowById(w.table, idB));
    if (before !== after) report('FAIL', `${w.label}: workshop B's row CHANGED (status ${res.status})`);
    else if (ok2xx(res.status)) report('FAIL', `${w.label}: API reported success (${res.status}) on another workshop's record`);
    else if (res.status === 403 || res.status === 404 || res.status === 405) report('PASS', `${w.label}: refused (${res.status}), B's row unchanged`);
    else report('INCONCLUSIVE', `${w.label}: status ${res.status}, B's row unchanged (check validation vs authorization)`);
  }

  // 4b. invoice side-actions: A must not fetch a PDF for, or trigger a WhatsApp send of, B's invoice.
  //     The control call on A's own invoice tells a missing route (404/405) apart from a real refusal.
  const invBase = bases['invoices'];
  if (invBase !== undefined) {
    const idAInv = str(rowOf(A, 'invoices')['id']);
    const idBInv = str(rowOf(B, 'invoices')['id']);
    const actions: Array<{ label: string; method: string; suffix: string }> = [
      { label: 'invoice PDF', method: 'GET', suffix: '/pdf' },
      { label: 'invoice send-whatsapp', method: 'POST', suffix: '/send-whatsapp' },
    ];
    // send-whatsapp requires customer_phone; try the stored format, the 10-digit form and 91+10 digits until it is
    // not rejected as invalid. The staging workflow uses dummy WhatsApp credentials, nothing is delivered.
    const rawPhone = str(rowOf(A, 'customers')['phone']);
    const tail10 = rawPhone.replace(/\D/g, '').slice(-10);
    const phoneVariants = Array.from(new Set([rawPhone, tail10, `91${tail10}`])).filter((v) => v !== '');
    for (const act of actions) {
      const before = JSON.stringify(await rowById('invoices', idBInv));
      let body: unknown = undefined;
      let own = await call(act.method, `${invBase}/${idAInv}${act.suffix}`, A.token);
      if (act.suffix === '/send-whatsapp') {
        for (const v of phoneVariants) {
          body = { customer_phone: v };
          own = await call(act.method, `${invBase}/${idAInv}${act.suffix}`, A.token, body);
          if (own.status !== 400) break;
        }
      }
      const foreign = await call(act.method, `${invBase}/${idBInv}${act.suffix}`, A.token, body);
      const after = JSON.stringify(await rowById('invoices', idBInv));
      if (act.suffix === '/pdf' && ok2xx(own.status)) {
        const prefixed = own.text.includes(str(A.workshop['id']));
        report('INFO', `${act.label}: own response ${own.status}; workshop id present in returned path/url: ${prefixed ? 'yes' : 'NO (check the storage object path prefix)'}`);
      }
      if (own.status === 404 || own.status === 405) {
        report('INCONCLUSIVE', `${act.label}: route not found for own invoice (${own.status}); nothing proven`);
      } else if (before !== after) {
        report('FAIL', `${act.label}: workshop B's invoice row CHANGED (status ${foreign.status})`);
      } else if (ok2xx(foreign.status)) {
        const l = leaks(foreign.text);
        report('FAIL', `${act.label}: workshop A got ${foreign.status} for workshop B's invoice${l.length > 0 ? ` (leaked ids ${l.join(',')})` : ''}`);
      } else if (foreign.status === 403 || foreign.status === 404) {
        report('PASS', `${act.label}: refused for another workshop's invoice (${foreign.status}; own invoice returned ${own.status})`);
      } else {
        report('INCONCLUSIVE', `${act.label}: foreign status ${foreign.status} (own ${own.status}) own body: ${brief(own.text)}`);
      }
    }
  }

  // 4c. referral privacy: the referee (A) applies B's code. The responses A receives must not reveal who
  //     referred them (recorded decision). NOTE: creates then removes a referral_entries row on staging;
  //     /referral/apply is rate limited (3 per 24h), repeated runs may return 429 (INCONCLUSIVE).
  let refBase = '';
  for (const cand of ['/api/v1/referral', '/api/v1/referrals']) {
    const r = await call('GET', `${cand}/me`, A.token);
    if (r.status === 200) {
      refBase = cand;
      break;
    }
  }
  if (refBase === '') {
    report('INCONCLUSIVE', 'referral: GET /referral/me did not return 200 for A; route/shape mismatch, nothing proven');
  } else {
    report('PASS', `referral: own status readable via ${refBase}/me (positive control)`);
    const { data: codes } = await admin.from('referral_codes').select('*').eq('workshop_id', str(B.workshop['id'])).limit(1);
    const first = codes === null ? undefined : codes[0];
    const codeB = first === undefined ? '' : str((first as Row)['code']);
    if (first !== undefined) {
      const hint = Object.entries(first as Row)
        .filter(([k, v]) => typeof v === 'boolean' || /active|status|expire|revok|valid|until/i.test(k))
        .map(([k, v]) => `${k}=${str(v)}`)
        .join(' ');
      report('INFO', `referral: workshop B's code row (status-like columns): ${hint !== '' ? hint : 'none'}`);
    }
    if (codeB === '') {
      report('INCONCLUSIVE', 'referral: workshop B has no referral code to apply');
    } else {
      await admin.from('referral_entries').delete().eq('referee_workshop_id', str(A.workshop['id']));
      const apply = await call('POST', `${refBase}/apply`, A.token, { code: codeB });
      if (ok2xx(apply.status)) {
        const l1 = leaks(apply.text);
        if (l1.length > 0) report('FAIL', `referral: /apply response reveals the referrer's identifiers to the referee (${l1.join(',')}); the service is expected to return only {id, status, expiresAt}`);
        else report('PASS', 'referral: /apply response does not reveal the referrer');
        const meAfter = await call('GET', `${refBase}/me`, A.token);
        const l2 = leaks(meAfter.text);
        if (l2.length > 0) report('FAIL', `referral: /me for the referee reveals the referrer's identifiers (${l2.join(',')})`);
        else report('PASS', 'referral: /me for the referee does not reveal the referrer');
      } else {
        report('INCONCLUSIVE', `referral: /apply returned ${apply.status} (409 = already referred, 429 = rate limited) body: ${brief(apply.text)}`);
      }
      await admin.from('referral_entries').delete().eq('referee_workshop_id', str(A.workshop['id'])); // cleanup
    }
  }

  // 5. a client-supplied workshop_id must be ignored (or rejected)
  const custBase = bases['customers'];
  if (custBase !== undefined) {
    const phone = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
    const res = await call('POST', custBase, A.token, {
      name: 'Isolation Test',
      phone,
      workshop_id: str(B.workshop['id']),
    });
    if (ok2xx(res.status)) {
      const m = /"id"\s*:\s*"([0-9a-fA-F-]{36})"/.exec(res.text);
      let made: Row | null = m !== null && m[1] !== undefined ? await rowById('customers', m[1]) : null;
      if (made === null) {
        const { data } = await admin.from('customers').select('*').eq('phone', phone).limit(1);
        made = data !== null && data.length > 0 ? (data[0] as Row) : null;
      }
      if (made === null) {
        report('INCONCLUSIVE', 'spoofed workshop_id: created (2xx) but row not found to verify');
      } else {
        if (str(made['workshop_id']) === str(A.workshop['id'])) report('PASS', 'spoofed workshop_id ignored: record created under the caller\'s workshop');
        else report('FAIL', `spoofed workshop_id HONOURED: record created under workshop ${str(made['workshop_id']).slice(0, 8)}`);
        await admin.from('customers').delete().eq('id', str(made['id'])); // cleanup
      }
    } else if (res.status === 400 || res.status === 422) {
      report('PASS', `spoofed workshop_id rejected by validation (${res.status})`);
    } else {
      report('INCONCLUSIVE', `spoofed workshop_id: status ${res.status}`);
    }
  }

  // 6. token abuse: every one of these must be rejected (401/403)
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: str(A.user['id']),
    role: 'authenticated',
    app_role: 'OWNER',
    workshop_id: str(A.workshop['id']),
    subscription_status: 'active',
    trial_ends_at: null,
    aud: 'authenticated',
    iat: now,
    exp: now + 3600,
  };
  const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
  const probe = `${custBase ?? '/api/v1/customers'}?limit=1`;
  const abuse: Array<{ label: string; token?: string }> = [
    { label: 'no token' },
    { label: 'garbage token', token: 'not.a.jwt' },
    { label: 'wrong signing secret', token: jwt.sign(payload, 'wrong-secret-wrong-secret-wrong-secret', { algorithm: 'HS256' }) },
    { label: 'expired token', token: jwt.sign({ ...payload, iat: now - 7200, exp: now - 3600 }, env.JWT_SECRET, { algorithm: 'HS256' }) },
    { label: 'alg=none token', token: `${b64({ alg: 'none', typ: 'JWT' })}.${b64(payload)}.` },
    {
      label: 'onboarding-proof token used as access token',
      token: jwt.sign({ type: 'onboarding_proof', phone: '9876500000' }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: 600 }),
    },
  ];
  for (const a of abuse) {
    const res = await call('GET', probe, a.token);
    if (res.status === 401 || res.status === 403) report('PASS', `${a.label}: rejected (${res.status})`);
    else if (ok2xx(res.status)) report('FAIL', `${a.label}: ACCEPTED (${res.status})`);
    else if (res.status >= 500) report('FAIL', `${a.label}: server error ${res.status} instead of a clean 401 (token was not rejected at the auth layer)${exposesInternals(res.text) ? ' and exposes internal details' : ''} body: ${brief(res.text)}`);
    else report('INCONCLUSIVE', `${a.label}: unexpected status ${res.status} body: ${brief(res.text)}`);
  }

  // 6b. QStash-only internal endpoint: unsigned requests and ordinary user tokens must be rejected,
  //     otherwise anyone could trigger reward processing.
  const fakeEntry = '00000000-0000-4000-8000-000000000000';
  const internalPaths = ['/api/v1/internal/referral-reward-worker', '/internal/referral-reward-worker'];
  const cases: Array<{ label: string; token?: string; extra?: Record<string, string> }> = [
    { label: 'no signature, no token' },
    { label: 'invalid Upstash-Signature', extra: { 'Upstash-Signature': 'invalid' } },
    { label: 'valid USER token but no QStash signature', token: A.token },
  ];
  for (const c of cases) {
    const results = await Promise.all(
      internalPaths.map((pth) => call('POST', pth, c.token, { referral_entry_id: fakeEntry }, c.extra)),
    );
    const live = results.filter((r) => r.status !== 404);
    if (live.length === 0) {
      report('INCONCLUSIVE', `internal reward worker (${c.label}): route not found at ${internalPaths.join(' or ')}`);
    } else if (live.some((r) => ok2xx(r.status))) {
      report('FAIL', `internal reward worker (${c.label}): ACCEPTED (${live.map((r) => r.status).join(',')}); anyone can trigger reward processing`);
    } else if (live.every((r) => r.status === 401 || r.status === 403)) {
      report('PASS', `internal reward worker (${c.label}): rejected (${live.map((r) => r.status).join(',')})`);
    } else {
      report('INCONCLUSIVE', `internal reward worker (${c.label}): status ${live.map((r) => r.status).join(',')}`);
    }
  }

  // 8. subscription states (locked rule: a read_only workshop cannot create, but can always collect payment).
  //    The guard reads the token's subscription_status claim, so no data has to change: guarded routes get an EMPTY
  //    body (a missing guard ends in a 400, never in a created record) and the payment route is called on a random
  //    id (a wrongly guarded payment route would show 402; the correct answer is 404).
  const tokenFor = (status: string): string =>
    mintAccessToken({
      userId: str(A.user['id']),
      workshopId: str(A.workshop['id']),
      appRole: 'OWNER',
      subscriptionStatus: status,
      trialEndsAt: null,
    });
  const jobsB = bases['job_cards'];
  const custB = bases['customers'];
  const vehB = bases['vehicles'];
  const invB = bases['invoices'];
  const jobIdA = str(rowOf(A, 'job_cards')['id']);
  const invIdA = str(rowOf(A, 'invoices')['id']);
  const lockedActions: Array<{ label: string; path: string }> = [];
  if (jobsB !== undefined) {
    lockedActions.push({ label: 'create job card', path: jobsB });
    lockedActions.push({ label: 'generate invoice', path: `${jobsB}/${jobIdA}/invoice` });
  }
  if (custB !== undefined) lockedActions.push({ label: 'add customer', path: custB });
  if (vehB !== undefined) lockedActions.push({ label: 'add vehicle', path: vehB });
  if (invB !== undefined) lockedActions.push({ label: 'send invoice by WhatsApp', path: `${invB}/${invIdA}/send-whatsapp` });

  const blockedStates = ['read_only', 'expired', 'churned'];
  for (const st of blockedStates) {
    const t = tokenFor(st);
    for (const act of lockedActions) {
      const res = await call('POST', act.path, t, {});
      if (res.status === 402) report('PASS', `${st}: "${act.label}" is blocked (402)`);
      else if (ok2xx(res.status)) report('FAIL', `${st}: "${act.label}" was ACCEPTED (${res.status}); the subscription guard is missing`);
      else report('INCONCLUSIVE', `${st}: "${act.label}" returned ${res.status} (validation or lookup may run before the guard, or the guard is missing) body: ${brief(res.text)}`);
    }
    if (invB !== undefined) {
      const pay = await call('POST', `${invB}/00000000-0000-4000-8000-000000000000/mark-paid`, t);
      if (pay.status === 402) report('FAIL', `${st}: mark-paid is BLOCKED (402); collecting payment must never be gated`);
      else report('PASS', `${st}: mark-paid is not blocked by the subscription guard (${pay.status})`);
    }
    if (jobsB !== undefined) {
      const read = await call('GET', `${jobsB}/${jobIdA}`, t);
      if (read.status === 200) report('PASS', `${st}: reading existing records still works (200)`);
      else report('FAIL', `${st}: reading an existing job card returned ${read.status}; read-only must keep reads open`);
    }
  }
  if (jobsB !== undefined) {
    for (const st of ['trial', 'active', 'grace']) {
      const res = await call('POST', jobsB, tokenFor(st), {});
      if (res.status === 402) report('FAIL', `${st}: "create job card" is blocked (402); this status must keep full access`);
      else report('PASS', `${st}: "create job card" reaches validation, not the guard (${res.status})`);
    }
  }

  // 7. informational: token whose sub is A's user but whose workshop_id claim says B
  const idBCust = str(rowOf(B, 'customers')['id']);
  if (custBase !== undefined) {
    const forged = jwt.sign({ ...payload, workshop_id: str(B.workshop['id']) }, env.JWT_SECRET, { algorithm: 'HS256' });
    const res = await call('GET', `${custBase}/${idBCust}`, forged);
    if (ok2xx(res.status) && leaks(res.text).length > 0) {
      report('INFO', 'claim/sub mismatch: backend TRUSTS the workshop_id claim; RLS did not override it (only exploitable if JWT_SECRET leaks)');
    } else {
      report('INFO', `claim/sub mismatch refused (${res.status}): RLS / user-scoped client overrides the claim (defense in depth)`);
    }
  }

  process.stdout.write(
    `SUMMARY | pass=${counts.PASS} fail=${counts.FAIL} inconclusive=${counts.INCONCLUSIVE} info=${counts.INFO}\n`,
  );
  process.exitCode = counts.FAIL > 0 ? 1 : 0;
}

main().catch((e: unknown) => {
  process.stderr.write(`ERROR | ${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 2;
});
