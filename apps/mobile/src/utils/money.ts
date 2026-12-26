const RATE_PATTERN = /^\d+(\.\d{1,2})?$/;

/** A price: digits with up to 2 decimals, strictly above zero. */
export function isValidRate(raw: string): boolean {
  const value = raw.trim();
  return RATE_PATTERN.test(value) && Number(value) > 0;
}

export function isValidQuantity(raw: string): boolean {
  return Number(raw) > 0;
}
