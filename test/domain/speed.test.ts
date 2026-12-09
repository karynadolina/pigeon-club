import { describe, expect, it } from 'vitest';
import { compareFasterFirst, speedMPerMin } from '../../src/domain/speed';

const MIN = 60_000;

describe('speedMPerMin', () => {
  it('divides distance by flight time in minutes', () => {
    expect(speedMPerMin(120_000, 120 * MIN)).toBe(1000);
    expect(speedMPerMin(90_000, 80 * MIN)).toBe(1125);
  });

  it('rounds to two decimals', () => {
    expect(speedMPerMin(100_000, 81 * MIN)).toBe(1234.57); // 1234.5679…
    expect(speedMPerMin(100_000, 83 * MIN)).toBe(1204.82); // 1204.8192…
  });

  it('rounds an exact half up, which floating point does not guarantee', () => {
    expect(speedMPerMin(1.005, MIN)).toBe(1.01); // (1.005).toFixed(2) gives "1.00"
    expect(speedMPerMin(1, 8 * MIN)).toBe(0.13); // 0.125
  });

  it('accepts distances with a fractional part', () => {
    expect(speedMPerMin(150_000.5, 100 * MIN)).toBe(1500.01); // 1500.005
  });

  it('uses sub-minute precision of the flight time', () => {
    expect(speedMPerMin(100_000, 80 * MIN + 30_000)).toBe(1242.24); // 80.5 min
  });

  it('refuses zero or negative flight time and unusable distances', () => {
    expect(() => speedMPerMin(1000, 0)).toThrow(RangeError);
    expect(() => speedMPerMin(1000, -5)).toThrow(RangeError);
    expect(() => speedMPerMin(0, MIN)).toThrow(RangeError);
    expect(() => speedMPerMin(Number.NaN, MIN)).toThrow(RangeError);
  });
});

describe('compareFasterFirst', () => {
  it('orders by exact speed even when rounded speeds are equal', () => {
    const a = { distanceM: 100_000, flightMs: 80 * MIN };
    const b = { distanceM: 100_000, flightMs: 80 * MIN + 1 };
    expect(speedMPerMin(a.distanceM, a.flightMs)).toBe(speedMPerMin(b.distanceM, b.flightMs));
    expect(compareFasterFirst(a, b)).toBeLessThan(0);
    expect(compareFasterFirst(b, a)).toBeGreaterThan(0);
    expect(compareFasterFirst(a, a)).toBe(0);
  });
});
