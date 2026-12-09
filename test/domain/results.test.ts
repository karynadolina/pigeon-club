import { describe, expect, it } from 'vitest';
import { arrival, at, clockCheck, powerOn, race, reset, resultOf, shuffled } from './helpers';

/**
 * Race R1 from helpers: released 06:00, loft A at 120 km, loft B at 90 km,
 * birds A1 (loft A) and B1 (loft B). 120 km in 120 min = 1000 m/min.
 */
describe('race results', () => {
  it('ranks by speed, not by who came home first', () => {
    const { rows } = resultOf(race(), [
      arrival('TA', 1, 'A1', at('07:40')), // 120 km in 100 min → 1200
      arrival('TB', 1, 'B1', at('07:30')), // home earlier, but 90 km in 90 min is only 1000
    ]);
    expect(rows).toEqual([
      { ring: 'A1', speed_m_per_min: 1200 },
      { ring: 'B1', speed_m_per_min: 1000 },
    ]);
  });

  it('returns only birds that arrived', () => {
    const { rows, entry } = resultOf(race(), [arrival('TA', 1, 'A1', at('08:00'))]);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect(entry('B1').status).toBe('not_arrived');
  });

  it('counts the first entry after the release and ignores earlier and repeated ones', () => {
    const { rows, entry } = resultOf(race(), [
      arrival('TA', 1, 'A1', at('2026-05-31T19:00:00Z')), // evening before the race
      arrival('TA', 2, 'A1', at('05:10')), // morning, still before the release
      arrival('TA', 3, 'A1', at('08:00')), // home
      arrival('TA', 4, 'A1', at('08:20')), // went out and came back in
      arrival('TA', 5, 'A1', at('09:45')),
    ]);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect(entry('A1').arrival?.seq).toBe(3);
    expect(entry('A1').ignored).toEqual({ beforeRelease: 2, repeats: 2, otherLoft: 0 });
  });

  it('does not count an entry at the very moment of the release', () => {
    const { rows } = resultOf(race(), [arrival('TA', 1, 'A1', at('06:00'))]);
    expect(rows).toEqual([]);
  });

  it('leaves out birds that were not entered and lists them separately', () => {
    const { rows, result } = resultOf(race(), [
      arrival('TA', 1, 'ZZ-9', at('07:00')),
      arrival('TA', 2, 'A1', at('08:00')),
    ]);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect(result.unknownArrivals).toMatchObject([{ ring: 'ZZ-9', reason: 'not_entered' }]);
  });

  it('ignores arrivals that belong to another race', () => {
    const { rows } = resultOf(race(), [arrival('TA', 1, 'A1', at('08:00'), 'R2')]);
    expect(rows).toEqual([]);
  });

  it('takes the earliest entry when a bird was recorded by more than one timer', () => {
    const { entry } = resultOf(race(), [arrival('TA', 1, 'A1', at('08:00')), arrival('TB', 7, 'A1', at('07:40'))]);
    expect(entry('A1')).toMatchObject({ speedMPerMin: 1200, arrival: { timerId: 'TB', seq: 7 } });
  });

  it('breaks exact ties by ring number so the order is stable', () => {
    const tied = race({
      entries: [
        { ring: 'A2', loftId: 'A' },
        { ring: 'A1', loftId: 'A' },
      ],
    });
    const { rows } = resultOf(tied, [arrival('TA', 1, 'A2', at('08:00')), arrival('TA', 2, 'A1', at('08:00'))]);
    expect(rows.map((r) => r.ring)).toEqual(['A1', 'A2']);
  });

  it('uses only the first listing when a ring is entered twice', () => {
    const doubled = race({
      entries: [
        { ring: 'A1', loftId: 'A' },
        { ring: 'A1', loftId: 'B' },
      ],
    });
    const { rows, result } = resultOf(doubled, [arrival('TA', 1, 'A1', at('08:00'))]);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect(result.duplicateEntryRings).toEqual(['A1']);
  });

  it('cannot rank a bird whose loft has no distance', () => {
    const { rows, entry } = resultOf(race({ distancesM: { B: 90_000 } }), [arrival('TA', 1, 'A1', at('08:00'))]);
    expect(rows).toEqual([]);
    expect(entry('A1')).toMatchObject({ status: 'no_distance', flightMs: 120 * 60_000, speedMPerMin: null });
  });
});

describe('race results: a bird flies to its own loft', () => {
  // Here the timers carry the ids of the lofts they stand in ("A", "B"), so it is known whose they are.
  it('ignores an entry into another loft when the timers are named after the lofts', () => {
    const { rows, entry } = resultOf(race(), [
      arrival('B', 1, 'A1', at('07:30')), // A1 drops into loft B on the way
      arrival('A', 1, 'A1', at('08:00')), // and comes home half an hour later
    ]);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect(entry('A1')).toMatchObject({ arrival: { timerId: 'A' }, ignored: { otherLoft: 1 } });
  });

  it('does not count a bird that was only ever seen in another loft', () => {
    const { rows, entry } = resultOf(race(), [arrival('B', 1, 'A1', at('07:30'))]);
    expect(rows).toEqual([]);
    expect(entry('A1')).toMatchObject({ status: 'not_arrived', ignored: { otherLoft: 1 } });
  });

  it('does not let an untimed entry in another loft block the result at home', () => {
    const { rows } = resultOf(race(), [
      powerOn('B', 1, reset('00:00')),
      arrival('B', 2, 'A1', reset('00:10')), // loft B's clock was never checked
      arrival('A', 1, 'A1', at('08:00')),
    ]);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
  });

  it('judges every race by its own lofts: a loft of another race does not claim a timer', () => {
    // Loft "T" exists in some other race. In this race nothing says that timer "T" stands there,
    // and a later race must not be able to change the results of an earlier one.
    const { entry } = resultOf(race(), [arrival('T', 1, 'A1', at('08:00'))]);
    expect(entry('A1')).toMatchObject({ speedMPerMin: 1000, ignored: { otherLoft: 0 } });
  });

  it('counts any timer when timer ids say nothing about lofts', () => {
    const { entry } = resultOf(race(), [
      arrival('timer-7', 1, 'A1', at('07:40')),
      arrival('timer-9', 1, 'A1', at('08:00')),
    ]);
    expect(entry('A1')).toMatchObject({
      speedMPerMin: 1200,
      arrival: { timerId: 'timer-7' },
      ignored: { otherLoft: 0 },
    });
  });
});

describe('race results after a power loss', () => {
  it('converts a reset clock to real time with the clock check', () => {
    const { rows, entry } = resultOf(race(), [
      powerOn('TA', 10, reset('00:00')),
      arrival('TA', 11, 'A1', reset('00:30')),
      clockCheck('TA', 12, reset('01:00'), at('08:30')), // so 00:30 on the clock was 08:00
    ]);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect(entry('A1').notes).toEqual(['clock_corrected']);
  });

  it('applies a clock check that was made long after the arrival', () => {
    const { rows } = resultOf(race(), [
      powerOn('TA', 10, reset('00:00')),
      arrival('TA', 11, 'A1', reset('00:30')),
      arrival('TA', 12, 'ZZ-9', reset('05:00')),
      // the judge came the next day, 30 hours of clock time after the reset
      clockCheck('TA', 13, Date.parse('2000-01-02T06:00:00Z'), at('2026-06-02T13:30:00Z')),
    ]);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
  });

  it('leaves out a bird whose only entry sits in an epoch nobody checked', () => {
    const { rows, entry } = resultOf(race(), [
      powerOn('TA', 10, reset('00:00')),
      arrival('TA', 11, 'A1', reset('00:30')),
    ]);
    expect(rows).toEqual([]);
    expect(entry('A1').status).toBe('unverified');
    expect(entry('A1').unverifiedArrivals.map((a) => a.seq)).toEqual([11]);
  });

  it('does not borrow a clock check from the other side of a second power loss', () => {
    const { rows, entry } = resultOf(race(), [
      powerOn('TA', 10, reset('00:00')),
      arrival('TA', 11, 'A1', reset('00:30')),
      powerOn('TA', 12, reset('00:00')),
      clockCheck('TA', 13, reset('00:10'), at('11:10')),
    ]);
    expect(rows).toEqual([]);
    expect(entry('A1').status).toBe('unverified');
  });

  it('does not replace an untimed first entry with a later timed one', () => {
    // The entry in the unchecked epoch may well be the real arrival. Publishing the later,
    // timed entry would give the bird a slower result than it earned, so nothing is published.
    const { rows, entry } = resultOf(race(), [
      arrival('TA', 1, 'ZZ-9', at('05:00')),
      powerOn('TA', 10, reset('00:00')),
      arrival('TA', 11, 'A1', reset('00:10')), // some time between 05:10 and 09:00
      powerOn('TA', 12, reset('00:00')),
      clockCheck('TA', 13, reset('00:05'), at('09:05')),
      arrival('TA', 14, 'A1', reset('00:30')), // 09:30, timed
    ]);
    expect(rows).toEqual([]);
    expect(entry('A1')).toMatchObject({ status: 'unverified', arrival: null });
  });

  it('ignores an untimed entry that provably happened before the release', () => {
    const { rows, entry } = resultOf(race(), [
      arrival('TA', 1, 'ZZ-9', at('04:00')),
      powerOn('TA', 10, reset('00:00')),
      arrival('TA', 11, 'A1', reset('00:10')), // before 05:50, see below
      powerOn('TA', 12, reset('00:00')),
      clockCheck('TA', 13, reset('00:05'), at('05:55')), // second power_on was at 05:50
      arrival('TA', 14, 'A1', reset('02:10')), // 08:00
    ]);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect(entry('A1').ignored.beforeRelease).toBe(1);
  });

  it('ignores an untimed entry that provably happened after the counted one', () => {
    const { rows, entry } = resultOf(race(), [
      arrival('TA', 5, 'A1', at('08:00')),
      powerOn('TA', 10, reset('00:00')),
      arrival('TA', 11, 'A1', reset('00:10')),
    ]);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect(entry('A1').ignored.repeats).toBe(1);
  });
});

describe('race results and replaced rings', () => {
  const replaced = [{ oldRing: 'A1', newRing: 'A1-NEW' }];

  it('reports a bird under its entered ring when it arrives with a new one', () => {
    const { rows, entry } = resultOf(race(), [arrival('TA', 1, 'A1-NEW', at('08:00'))], replaced);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect(entry('A1').notes).toEqual(['ring_replaced']);
  });

  it('follows a chain of replacements', () => {
    const chain = [
      { oldRing: 'A1-NEW', newRing: 'A1-NEWER' },
      { oldRing: 'A1', newRing: 'A1-NEW' },
    ];
    const { rows } = resultOf(race(), [arrival('TA', 1, 'A1-NEWER', at('08:00'))], chain);
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
  });

  it('works when the bird was entered with the new ring and an old entry carries the old one', () => {
    const enteredNew = race({ entries: [{ ring: 'A1-NEW', loftId: 'A' }] });
    const { rows } = resultOf(enteredNew, [arrival('TA', 1, 'A1', at('08:00'))], replaced);
    expect(rows).toEqual([{ ring: 'A1-NEW', speed_m_per_min: 1000 }]);
  });

  it('cannot link the bird while the owner has not reported the replacement', () => {
    const { rows, entry, result } = resultOf(race(), [arrival('TA', 1, 'A1-NEW', at('08:00'))]);
    expect(rows).toEqual([]);
    expect(entry('A1').status).toBe('not_arrived');
    expect(result.unknownArrivals).toMatchObject([{ ring: 'A1-NEW', reason: 'not_entered' }]);
  });

  it('prefers the exact ring and refuses to guess between two entered birds', () => {
    const both = race({
      entries: [
        { ring: 'A1', loftId: 'A' },
        { ring: 'A2', loftId: 'A' },
      ],
    });
    const tangled = [
      { oldRing: 'A1', newRing: 'A9' },
      { oldRing: 'A2', newRing: 'A9' },
    ];
    const { rows, result } = resultOf(
      both,
      [arrival('TA', 1, 'A9', at('07:00')), arrival('TA', 2, 'A1', at('08:00'))],
      tangled,
    );
    expect(rows).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect(result.unknownArrivals).toMatchObject([{ ring: 'A9', reason: 'ambiguous_ring' }]);
  });
});

describe('race results do not depend on delivery order', () => {
  it('gives identical results for any shuffle of the same events', () => {
    const events = [
      arrival('TA', 1, 'A1', at('05:10')),
      arrival('TA', 2, 'A1', at('07:40')),
      arrival('TA', 3, 'A1', at('09:00')),
      powerOn('TB', 4, reset('00:00')),
      arrival('TB', 5, 'B1-NEW', reset('00:20')),
      clockCheck('TB', 6, reset('01:00'), at('08:10')),
      arrival('TB', 7, 'ZZ-9', reset('01:30')),
    ];
    const replacements = [{ oldRing: 'B1', newRing: 'B1-NEW' }];
    const expected = [
      { ring: 'A1', speed_m_per_min: 1200 },
      { ring: 'B1', speed_m_per_min: 1000 }, // 00:20 on the clock was 07:30 → 90 km in 90 min
    ];
    for (let seed = 1; seed <= 25; seed++) {
      expect(resultOf(race(), shuffled(events, seed), replacements).rows).toEqual(expected);
    }
  });
});
