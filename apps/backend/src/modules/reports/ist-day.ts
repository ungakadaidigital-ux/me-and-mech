const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** The instant the current calendar day (Asia/Kolkata) began, e.g. 2026-12-27T18:30:00.000Z for 28 Dec IST. */
export function istDayStart(now: Date = new Date()): Date {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const istMidnightAsUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return new Date(istMidnightAsUtc - IST_OFFSET_MS);
}
