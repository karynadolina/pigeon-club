import { describe, expect, it } from 'vitest';
import { parseEvent, parseInstant } from '../../src/server/validation';

const EXAMPLE = Date.UTC(2026, 5, 1, 7, 12, 30); // the protocol's own example: 2026-06-01T07:12:30Z

describe('reading times from events', () => {
  it('reads the protocol example and its common spellings as the same moment', () => {
    for (const text of [
      '2026-06-01T07:12:30Z',
      '2026-06-01T07:12:30.000Z',
      '2026-06-01T07:12:30+00:00',
      '2026-06-01T07:12:30+0000',
      '2026-06-01T07:12:30+00',
      '2026-06-01T07:12:30-00:00',
      '2026-06-01T09:12:30+02:00',
      '2026-06-01T02:42:30-04:30',
      '2026-06-01t07:12:30z',
      '2026-06-01 07:12:30Z',
      '2026-06-01T07:12:30', // no zone: the protocol says all times are UTC
    ]) {
      expect(parseInstant(text), text).toBe(EXAMPLE);
    }
  });

  it('keeps milliseconds and cuts off anything finer', () => {
    expect(parseInstant('2026-06-01T07:12:30.5Z')).toBe(EXAMPLE + 500);
    expect(parseInstant('2026-06-01T07:12:30,25Z')).toBe(EXAMPLE + 250);
    expect(parseInstant('2026-06-01T07:12:30.123456789Z')).toBe(EXAMPLE + 123);
    expect(parseInstant('2026-06-01T07:12Z')).toBe(EXAMPLE - 30_000);
  });

  it('accepts whatever a reset clock may show, down to the year 0001', () => {
    expect(parseInstant('1970-01-01T00:00:00Z')).toBe(0);
    expect(parseInstant('1900-01-01T00:00:00Z')).toBe(-2_208_988_800_000);
    expect(parseInstant('0001-01-01T00:00:00Z')).toBe(-62_135_596_800_000); // the "zero time" of several languages
    expect(parseInstant('0099-12-31T23:59:59Z')).toBe(-59_011_459_201_000); // not 1999
    expect(parseInstant('9999-12-31T23:59:59Z')).toBe(253_402_300_799_000);
  });

  it('rejects impossible dates instead of rolling them over into another day', () => {
    for (const text of [
      '2026-02-30T07:12:30Z', // Date.parse would say 2 March
      '2026-13-01T07:12:30Z',
      '2026-06-31T07:12:30Z',
      '2025-02-29T07:12:30Z', // not a leap year
      '2026-06-01T24:00:00Z',
      '2026-06-01T07:60:00Z',
      '2026-06-01T07:12:60Z',
      '0000-01-01T00:00:00Z', // there is no year zero in the database
      '0001-01-01T00:00:00+01:00', // would fall before year 1
      '2026-06-01T07:12:30+24:00',
    ]) {
      expect(parseInstant(text), text).toBeNull();
    }
    expect(parseInstant('2024-02-29T07:12:30Z')).not.toBeNull(); // a real leap day
  });

  it('rejects what is not a date and time', () => {
    for (const text of [
      '',
      'yesterday',
      '2026-06-01',
      '20260601T071230Z',
      '1780297950',
      '2026-06-01T07:12:30 UTC',
      ' 2026-06-01T07:12:30Z',
    ]) {
      expect(parseInstant(text), JSON.stringify(text)).toBeNull();
    }
  });
});

describe('reading events', () => {
  it('turns a protocol event into the internal form', () => {
    expect(
      parseEvent({
        type: 'clock_check',
        timer_id: 'T1',
        seq: 7,
        clock: '2000-01-01T02:00:00Z',
        true_time: '2026-06-01T10:00:00Z',
      }),
    ).toEqual({
      ok: true,
      event: {
        type: 'timer',
        event: {
          kind: 'clock_check',
          timerId: 'T1',
          seq: 7,
          clock: Date.UTC(2000, 0, 1, 2),
          trueTime: Date.UTC(2026, 5, 1, 10),
        },
      },
    });
  });

  it('reports at most ten problems, each of bounded length', () => {
    const entries = Array.from({ length: 500 }, () => ({ ring: '', loft_id: 'x'.repeat(5000) }));
    const result = parseEvent({
      type: 'race',
      race_id: 'R',
      release_at: '2026-06-01T06:00:00Z',
      entries,
      distances_m: {},
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.length).toBeLessThanOrEqual(10);
      expect(Math.max(...result.errors.map((e) => e.length))).toBeLessThanOrEqual(300);
    }
  });
});
