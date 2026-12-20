/** Canonical form for Indian mobiles: +91XXXXXXXXXX. Anything else is returned trimmed, unchanged. */
export function canonicalPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`;
  return raw.trim();
}

/** Every stored spelling of the same Indian mobile (legacy rows may use any of these). */
export function phoneVariants(raw: string): string[] {
  const canonical = canonicalPhone(raw);
  const m = /^\+91([6-9]\d{9})$/.exec(canonical);
  return m ? [canonical, `91${m[1]}`, m[1]] : [canonical];
}
