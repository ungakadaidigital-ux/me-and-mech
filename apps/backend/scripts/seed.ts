import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getAdminClient } from '../src/db/admin-client';
import { generateReferralCodeCandidate } from '@me-and-mech/shared';
import { env } from '../src/config/env';

/**
 * PKG-014 - Seed Data & Fixtures (v2: staging-safe, idempotent, fail-loud).
 *
 * SAFETY: refuses to run unless ALL of these hold
 *   - NODE_ENV is not "production"
 *   - SEED_TARGET_REF is a project ref and SEED_CONFIRM has the same value
 *   - the host of SUPABASE_URL is exactly <SEED_TARGET_REF>.supabase.co
 *   - the service-role key (if it is a JWT) belongs to that same project
 *   - SEED_TARGET_REF is not PRODUCTION_REF (optional extra block-list)
 * It never updates or deletes anything: it only creates rows that do not exist yet,
 * found by natural keys (workshop phone, customer phone, vehicle number, ...), so a second
 * run creates nothing new. Add --dry-run to check the guard + schema and print what WOULD be
 * created, without writing.
 *
 * Schema drift: when the REST schema (PostgREST OpenAPI) is readable, columns that do not exist are
 * skipped with a note, enum values are validated, and required columns the seed does not set are
 * auto-filled (the same rules the local RLS fixtures use).
 *
 * Note: customer phones are stored in plain text, matching the repositories today. Revisit if
 * field-level phone encryption is switched on.
 */

type Row = Record<string, unknown>;
interface Prop {
  type?: string;
  format?: string;
  enum?: unknown[];
  maxLength?: number;
  description?: string;
}
interface Def {
  required?: string[];
  properties?: Record<string, Prop>;
}

const DRY_RUN = process.argv.includes('--dry-run');
const stats: Record<string, { created: number; existing: number }> = {};
const notes: string[] = [];
let defs: Record<string, Def> | null = null;

class SeedError extends Error {}

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

function fail(step: string, err: { message: string; code?: string; details?: string; hint?: string }): never {
  const extra = [err.code ? `code=${err.code}` : '', err.details ?? '', err.hint ?? ''].filter((s) => s !== '').join(' | ');
  throw new SeedError(`${step}: ${err.message}${extra !== '' ? ` (${extra})` : ''}`);
}

// ---------------------------------------------------------------- safety guard
function jwtRef(key: string): string | null {
  const parts = key.split('.');
  const payload = parts[1];
  if (parts.length !== 3 || payload === undefined) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { ref?: unknown };
    return typeof parsed.ref === 'string' ? parsed.ref : null;
  } catch {
    return null;
  }
}

function guardTarget(): string {
  if (env.NODE_ENV === 'production') throw new SeedError('refusing to seed: NODE_ENV=production');
  const ref = process.env['SEED_TARGET_REF'] ?? '';
  if (!/^[a-z0-9]{10,30}$/.test(ref)) throw new SeedError('SEED_TARGET_REF must be the staging Supabase project ref');
  if (process.env['SEED_CONFIRM'] !== ref) throw new SeedError('SEED_CONFIRM must equal SEED_TARGET_REF');
  const prod = process.env['PRODUCTION_REF'] ?? '';
  if (prod !== '' && prod === ref) throw new SeedError('SEED_TARGET_REF equals PRODUCTION_REF');
  let host = '';
  try {
    host = new URL(env.SUPABASE_URL).hostname;
  } catch {
    throw new SeedError('SUPABASE_URL is not a valid URL');
  }
  if (host !== `${ref}.supabase.co`) throw new SeedError(`SUPABASE_URL host does not match SEED_TARGET_REF (host: ${host})`);
  const keyRef = jwtRef(env.SUPABASE_SERVICE_ROLE_KEY);
  if (keyRef !== null && keyRef !== ref) throw new SeedError('the service-role key belongs to a different Supabase project');
  return ref;
}

// ---------------------------------------------------------------- schema introspection
async function loadSchema(): Promise<void> {
  try {
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/openapi+json' },
    });
    if (!res.ok) {
      console.log(`  ! schema introspection unavailable (HTTP ${res.status}); seeding with the explicit columns only`);
      return;
    }
    const json = (await res.json()) as { definitions?: Record<string, Def> };
    defs = json.definitions ?? null;
    console.log(`  schema introspection OK (${Object.keys(defs ?? {}).length} tables)`);
  } catch {
    console.log('  ! schema introspection failed; seeding with the explicit columns only');
  }
}

function autoValue(table: string, col: string, p: Prop): unknown {
  if (p.description?.includes('<fk ')) {
    throw new SeedError(`${table}.${col} is a required foreign key that the seed does not supply`);
  }
  if (p.enum !== undefined && p.enum.length > 0) return p.enum[0];
  const f = p.format ?? '';
  if (p.type === 'integer' || p.type === 'number') return 100;
  if (p.type === 'boolean') return /active|enabled|valid/i.test(col);
  if (p.type === 'object' || f.includes('json')) return {};
  if (p.type === 'array') return [];
  if (f.startsWith('timestamp')) return new Date().toISOString();
  if (f === 'date') return new Date().toISOString().slice(0, 10);
  if (f === 'uuid') return randomUUID();
  const rand = randomUUID().replace(/-/g, '').toUpperCase();
  const max = p.maxLength ?? 64;
  return max < 16 ? rand.slice(0, max) : `seed_${col}_${rand.slice(0, 8)}`.slice(0, max);
}

function completeRow(table: string, explicit: Row, onlyIfRequired: string[] = []): Row {
  const def = defs?.[table];
  const props = def?.properties;
  if (def === undefined || props === undefined) return explicit;
  const required = def.required ?? [];
  const row: Row = {};
  for (const [col, value] of Object.entries(explicit)) {
    const p = props[col];
    if (p === undefined) {
      notes.push(`${table}.${col}: column does not exist, skipped`);
      continue;
    }
    if (onlyIfRequired.includes(col) && !required.includes(col)) continue; // let the DB generate it
    if (p.enum !== undefined && p.enum.length > 0 && !p.enum.includes(value)) {
      notes.push(`${table}.${col}: '${str(value)}' is not an allowed value, using '${str(p.enum[0])}'`);
      row[col] = p.enum[0];
    } else {
      row[col] = value;
    }
  }
  for (const col of required) {
    if (col in row) continue;
    const p = props[col];
    if (p === undefined) continue;
    row[col] = autoValue(table, col, p);
    notes.push(`${table}.${col}: required, auto-filled`);
  }
  return row;
}

// ---------------------------------------------------------------- idempotent helpers
async function findOne(sb: SupabaseClient, table: string, key: Row): Promise<Row | null> {
  if (Object.values(key).some((v) => typeof v === 'string' && v.startsWith('dry-'))) return null;
  let q = sb.from(table).select('*');
  for (const [col, value] of Object.entries(key)) q = q.eq(col, value as string);
  const { data, error } = await q.limit(1);
  if (error !== null) fail(`select ${table}`, error);
  const first = (data as Row[] | null)?.[0];
  return first ?? null;
}

async function ensure(
  sb: SupabaseClient,
  table: string,
  key: Row,
  extra: Row,
  onlyIfRequired: string[] = [],
): Promise<Row> {
  const bucket = (stats[table] ??= { created: 0, existing: 0 });
  const found = await findOne(sb, table, key);
  if (found !== null) {
    bucket.existing += 1;
    return found;
  }
  bucket.created += 1;
  const row = completeRow(table, { ...key, ...extra }, onlyIfRequired);
  if (DRY_RUN) return { ...row, id: row['id'] ?? `dry-${table}-${bucket.created}` };
  const { data, error } = await sb.from(table).insert(row).select().single();
  if (error !== null) fail(`insert ${table}`, error);
  return data as Row;
}

async function ensureReferralCode(sb: SupabaseClient, workshopId: string): Promise<void> {
  const bucket = (stats['referral_codes'] ??= { created: 0, existing: 0 });
  if ((await findOne(sb, 'referral_codes', { workshop_id: workshopId })) !== null) {
    bucket.existing += 1;
    return;
  }
  bucket.created += 1;
  if (DRY_RUN) return;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const row = completeRow('referral_codes', { workshop_id: workshopId, code: generateReferralCodeCandidate(), is_active: true });
    const { error } = await sb.from('referral_codes').insert(row);
    if (error === null) return;
    if (error.code !== '23505') fail('insert referral_codes', error); // only a duplicate code is retried
  }
  throw new SeedError('insert referral_codes: no free code found after 5 attempts');
}

// ---------------------------------------------------------------- data
const WORKSHOPS = [
  {
    phone: '+919840012345',
    shop_name: 'முருகன் ஆட்டோ வொர்க்ஸ்',
    owner_name: 'முருகன்',
    city: 'Coimbatore',
    address: '12, Trichy Road, Coimbatore',
    invoice_prefix: 'MG',
    workshop_size: 'solo',
  },
  {
    phone: '+919840054321',
    shop_name: 'செல்வம் பைக் சர்வீஸ்',
    owner_name: 'செல்வம்',
    city: 'Chennai',
    address: '45, Anna Salai, Chennai',
    invoice_prefix: 'SBS',
    workshop_size: 'small',
  },
];

const CUSTOMERS = [
  { name: 'ராஜேஷ் குமார்', phone: '+919000000001', vehicle: 'TN37AB1234', make: 'Hero', model: 'Splendor' },
  { name: 'பிரியா', phone: '+919000000002', vehicle: 'TN37CD5678', make: 'Bajaj', model: 'Pulsar' },
  { name: 'கார்த்திக்', phone: '+919000000003', vehicle: 'TN37EF9012', make: 'TVS', model: 'Apache' },
  { name: 'லக்ஷ்மி', phone: '+919000000004', vehicle: 'TN37GH3456', make: 'Honda', model: 'Activa' },
  { name: 'சுரேஷ்', phone: '+919000000005', vehicle: 'TN37IJ7890', make: 'Yamaha', model: 'FZ' },
];

// ---------------------------------------------------------------- main
async function main(): Promise<void> {
  const ref = guardTarget();
  console.log(`Seeding STAGING project ${ref}${DRY_RUN ? ' (DRY RUN: nothing is written)' : ''}`);
  const sb = getAdminClient();
  await loadSchema();

  for (const w of WORKSHOPS) {
    const workshop = await ensure(sb, 'workshops', { phone: w.phone }, {
      shop_name: w.shop_name,
      owner_name: w.owner_name,
      city: w.city,
      address: w.address,
      invoice_prefix: w.invoice_prefix,
      workshop_size: w.workshop_size,
    });
    const wid = str(workshop['id']);

    await ensure(sb, 'users', { workshop_id: wid, phone: w.phone }, { id: randomUUID(), name: w.owner_name });
    await ensureReferralCode(sb, wid);

    let n = 0;
    for (const c of CUSTOMERS) {
      n += 1;
      const customer = await ensure(sb, 'customers', { workshop_id: wid, phone: c.phone }, { name: c.name, city: w.city });
      const vehicle = await ensure(sb, 'vehicles', { workshop_id: wid, vehicle_number: c.vehicle }, {
        customer_id: str(customer['id']),
        make: c.make,
        model: c.model,
        year: 2020,
        fuel_type: 'petrol',
      });
      const job = await ensure(sb, 'job_cards', { workshop_id: wid, vehicle_id: str(vehicle['id']) }, {
        customer_id: str(customer['id']),
        job_type: 'general_service',
        status: 'invoiced',
      });
      await ensure(sb, 'job_card_items', { job_card_id: str(job['id']) }, {
        item_type: 'labour',
        description: 'Engine oil change',
        quantity: 1,
        rate: 500,
      });
      const invoice = await ensure(
        sb,
        'invoices',
        { job_card_id: str(job['id']) },
        {
          workshop_id: wid,
          invoice_number: `SEED-${w.invoice_prefix}-${String(n).padStart(3, '0')}`, // used only if the DB does not generate it
          payment_status: 'PENDING',
        },
        ['invoice_number'],
      );
      await ensure(sb, 'invoice_line_items', { invoice_id: str(invoice['id']) }, {
        description: 'Engine oil change',
        quantity: 1,
        rate: 500,
      });
    }
    console.log(`  ok: ${w.shop_name}`);
  }

  console.log('--- created / already existing ---');
  for (const [table, s] of Object.entries(stats)) console.log(`  ${table}: created ${s.created}, existing ${s.existing}`);

  if (!DRY_RUN) {
    const tables = ['workshops', 'users', 'customers', 'vehicles', 'job_cards', 'job_card_items', 'invoices', 'invoice_line_items', 'referral_codes'];
    const parts: string[] = [];
    for (const t of tables) {
      const { count, error } = await sb.from(t).select('*', { count: 'exact', head: true });
      if (error !== null) fail(`count ${t}`, error);
      parts.push(`${t}=${count ?? '?'}`);
    }
    console.log(`--- row counts: ${parts.join(' ')}`);
  }
  if (notes.length > 0) {
    console.log('--- notes (schema differences handled automatically) ---');
    for (const note of Array.from(new Set(notes))) console.log(`  ${note}`);
  }
  console.log(DRY_RUN ? 'Dry run complete.' : 'Seed complete.');
}

main().catch((e: unknown) => {
  console.error(`SEED FAILED | ${e instanceof Error ? e.message : String(e)}`);
  if (notes.length > 0) console.error(`notes so far: ${Array.from(new Set(notes)).join(' ; ')}`);
  process.exitCode = 1;
});
