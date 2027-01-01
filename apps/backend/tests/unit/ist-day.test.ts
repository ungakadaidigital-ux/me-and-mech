import { describe, it, expect } from 'vitest';
import { istDayStart } from '../../src/modules/reports/ist-day';

describe('istDayStart', () => {
  it('is the previous UTC evening 18:30 for an afternoon in IST', () => {
    expect(istDayStart(new Date('2026-12-27T10:00:00Z')).toISOString()).toBe('2026-12-26T18:30:00.000Z');
  });

  it('rolls over at IST midnight, not UTC midnight', () => {
    // 20:00Z on 27 Dec is 01:30 IST on 28 Dec
    expect(istDayStart(new Date('2026-12-27T20:00:00Z')).toISOString()).toBe('2026-12-27T18:30:00.000Z');
    // 18:29Z is still 27 Dec 23:59 IST
    expect(istDayStart(new Date('2026-12-27T18:29:59Z')).toISOString()).toBe('2026-12-26T18:30:00.000Z');
    expect(istDayStart(new Date('2026-12-27T18:30:00Z')).toISOString()).toBe('2026-12-27T18:30:00.000Z');
  });
});
