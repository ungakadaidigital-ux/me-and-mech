import type { JobCard } from '@me-and-mech/shared';

/** Mirrors the backend's PaginatedResult shape (apps/backend/src/db/repositories/base.repository.ts) — not exported from @me-and-mech/shared since it's a repository-layer concern, not a domain type, so duplicated here at the API boundary. */
export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

/**
 * A row of GET /jobs. customerName / vehicleNumber / totalAmount are display labels added by the backend list();
 * they are null (or absent on an older backend) when the lookup failed, and absent on locally saved offline rows.
 * totalAmount is a money string such as "850.00".
 */
export type JobCardListItem = JobCard & {
  customerName?: string | null;
  vehicleNumber?: string | null;
  totalAmount?: string | null;
};
