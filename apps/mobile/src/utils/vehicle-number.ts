export type VehicleNumberStatus = 'empty' | 'invalid' | 'unusual' | 'standard';

/** Uppercase, letters and digits only (spaces, hyphens, dots removed), at most 12 characters. */
export function canonicalVehicleNumber(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

// State code, RTO code (1-2 digits), series (0-3 letters), number (1-4 digits), e.g. TN09AB1234, TN5G4567.
const STANDARD = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/;
// Bharat series, e.g. 22BH1234AA.
const BH_SERIES = /^\d{2}BH\d{4}[A-Z]{1,2}$/;

/**
 * invalid  -> cannot be saved (not letters+digits, or outside 5-12 characters)
 * unusual  -> saveable after a warning (valid characters but not a usual plate layout)
 * standard -> usual layout
 * Mirrors packages/shared/src/utils/vehicle-number.ts (used by the backend).
 */
export function vehicleNumberStatus(canonical: string): VehicleNumberStatus {
  if (!canonical) return 'empty';
  if (canonical.length < 5 || canonical.length > 12 || !/[A-Z]/.test(canonical) || !/\d/.test(canonical)) {
    return 'invalid';
  }
  return STANDARD.test(canonical) || BH_SERIES.test(canonical) ? 'standard' : 'unusual';
}
