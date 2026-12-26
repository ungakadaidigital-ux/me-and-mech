import { getDb } from './db';

export interface CachedCustomer {
  id: string;
  name: string;
  phone: string;
  city: string | null;
}

export interface CachedVehicle {
  id: string;
  customerId: string;
  vehicleNumber: string;
  make: string | null;
  model: string | null;
}

/**
 * Read-through cache for customers and vehicles (SQLite tables created in offline/db.ts).
 * Filled by every successful fetch/create and read only when the device is offline, so a mechanic
 * can still start a job card for customers and vehicles seen earlier. A cache problem must never
 * break the online flow, so every function swallows its own errors.
 */

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export function cacheCustomers(rows: unknown[]): void {
  try {
    const db = getDb();
    const stamp = new Date().toISOString();
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const id = str(r.id);
      const name = str(r.name);
      const phone = str(r.phone);
      if (!id || !name || !phone) continue;
      db.runSync(
        `INSERT OR REPLACE INTO cache_customers (id, name, phone, city, updated_at) VALUES (?, ?, ?, ?, ?)`,
        [id, name, phone, str(r.city), stamp],
      );
    }
  } catch {
    /* cache is best-effort */
  }
}

export function readCachedCustomers(search?: string): CachedCustomer[] {
  try {
    const db = getDb();
    const term = (search ?? '').trim().replace(/[%_]/g, '');
    if (term) {
      const like = `%${term}%`;
      return db.getAllSync<CachedCustomer>(
        `SELECT id, name, phone, city FROM cache_customers WHERE name LIKE ? OR phone LIKE ? ORDER BY name LIMIT 50`,
        [like, like],
      );
    }
    return db.getAllSync<CachedCustomer>(
      `SELECT id, name, phone, city FROM cache_customers ORDER BY updated_at DESC LIMIT 100`,
    );
  } catch {
    return [];
  }
}

export function readCachedCustomer(id: string): CachedCustomer | null {
  try {
    const db = getDb();
    return db.getFirstSync<CachedCustomer>(`SELECT id, name, phone, city FROM cache_customers WHERE id = ?`, [id]) ?? null;
  } catch {
    return null;
  }
}

export function cacheVehicles(customerId: string, rows: unknown[]): void {
  try {
    const db = getDb();
    const stamp = new Date().toISOString();
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const id = str(r.id);
      const vehicleNumber = str(r.vehicleNumber) ?? str(r.vehicle_number);
      if (!id || !vehicleNumber) continue;
      db.runSync(
        `INSERT OR REPLACE INTO cache_vehicles (id, customer_id, vehicle_number, make, model, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, str(r.customerId) ?? str(r.customer_id) ?? customerId, vehicleNumber, str(r.make), str(r.model), stamp],
      );
    }
  } catch {
    /* cache is best-effort */
  }
}

export function readCachedVehicles(customerId: string): CachedVehicle[] {
  try {
    const db = getDb();
    return db.getAllSync<CachedVehicle>(
      `SELECT id, customer_id AS customerId, vehicle_number AS vehicleNumber, make, model FROM cache_vehicles WHERE customer_id = ? ORDER BY updated_at DESC`,
      [customerId],
    );
  } catch {
    return [];
  }
}
