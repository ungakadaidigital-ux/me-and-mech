/** Accepts a bare array or a paginated envelope ({ items } | { data } | { results }). */
export function toList<T = Record<string, unknown>>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  const d = data as { items?: unknown; data?: unknown; results?: unknown } | null | undefined;
  const candidate = d?.items ?? d?.data ?? d?.results;
  return Array.isArray(candidate) ? (candidate as T[]) : [];
}
