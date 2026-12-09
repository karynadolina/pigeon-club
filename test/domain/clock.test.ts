import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/domain/clock';
import type { ClockCheckEvent, TimerEvent } from '../../src/domain/types';
import { arrival, at, clockCheck, powerOn, reset, shuffled } from './helpers';

describe('timer clock → real time', () => {
  it('trusts the clock before the first power loss', () => {
    const timeline = buildTimeline('T', [arrival('T', 1, 'A1', at('08:00'))]);
    expect(timeline.resolve(1)).toEqual({ kind: 'exact', at: at('08:00'), epoch: 0, offsetMs: 0, basis: 'initial' });
  });

  it('corrects readings after a power loss with the clock check of the same epoch', () => {
    const timeline = buildTimeline('T', [
      powerOn('T', 10, reset('00:00')),
      arrival('T', 11, 'A1', reset('00:30')),
      clockCheck('T', 12, reset('01:00'), at('08:30')),
    ]);
    const resolved = timeline.resolve(11);
    expect(resolved).toMatchObject({ kind: 'exact', at: at('08:00'), epoch: 1, basis: 'clock_check' });
    // the power_on itself is placed in real time too
    expect(timeline.resolve(10)).toMatchObject({ kind: 'exact', at: at('07:30') });
  });

  it('does not let a clock check reach across a power loss', () => {
    const timeline = buildTimeline('T', [
      powerOn('T', 10, reset('00:00')),
      arrival('T', 11, 'A1', reset('00:30')),
      powerOn('T', 12, reset('00:00')),
      clockCheck('T', 13, reset('00:10'), at('10:10')),
      arrival('T', 14, 'A1', reset('00:20')),
    ]);
    expect(timeline.resolve(11)).toMatchObject({ kind: 'unverified', epoch: 1 });
    expect(timeline.resolve(14)).toMatchObject({ kind: 'exact', at: at('10:20'), epoch: 2 });
  });

  it('bounds an unverified reading by its neighbours with known time', () => {
    const timeline = buildTimeline('T', [
      arrival('T', 1, 'X', at('05:00')), // last exact moment before the loss
      powerOn('T', 10, reset('00:00')),
      arrival('T', 11, 'A1', reset('00:10')),
      arrival('T', 12, 'A2', reset('00:40')),
      powerOn('T', 13, reset('00:00')),
      clockCheck('T', 14, reset('00:05'), at('09:05')), // so the second power_on was at 09:00
    ]);
    // at least 10 min after 05:00; and 30 min of clock still had to pass before 09:00
    expect(timeline.resolve(11)).toEqual({
      kind: 'unverified',
      epoch: 1,
      notBefore: at('05:10'),
      notAfter: at('08:30'),
    });
    expect(timeline.resolve(12)).toEqual({
      kind: 'unverified',
      epoch: 1,
      notBefore: at('05:40'),
      notAfter: at('09:00'),
    });
  });

  it('does not take an unchecked epoch as a known moment for its neighbour', () => {
    const timeline = buildTimeline('T', [
      arrival('T', 1, 'X', at('05:00')),
      powerOn('T', 10, reset('00:00')), // epoch 1: never checked
      arrival('T', 11, 'A1', reset('03:00')),
      powerOn('T', 12, reset('00:00')), // epoch 2: never checked either
      arrival('T', 13, 'A2', reset('00:20')),
      powerOn('T', 14, reset('00:00')),
      clockCheck('T', 15, reset('00:05'), at('12:05')), // epoch 3 started at 12:00
    ]);
    // The bounds of epoch 2 come from 05:00 and 12:00, the nearest moments that are really known,
    // not from the meaningless clock readings of epoch 1.
    expect(timeline.resolve(13)).toEqual({
      kind: 'unverified',
      epoch: 2,
      notBefore: at('05:20'),
      notAfter: at('12:00'),
    });
    expect(timeline.resolve(11)).toEqual({
      kind: 'unverified',
      epoch: 1,
      notBefore: at('08:00'),
      notAfter: at('12:00'),
    });
  });

  it('has no bounds when nothing around the epoch is known', () => {
    const timeline = buildTimeline('T', [powerOn('T', 1, reset('00:00')), arrival('T', 2, 'A1', reset('00:10'))]);
    expect(timeline.resolve(2)).toEqual({ kind: 'unverified', epoch: 1, notBefore: null, notAfter: null });
  });

  it('gives the same answer whatever order the events were delivered in', () => {
    const events = [
      arrival('T', 1, 'X', at('05:00')),
      powerOn('T', 10, reset('00:00')),
      arrival('T', 11, 'A1', reset('00:30')),
      clockCheck('T', 12, reset('01:00'), at('08:30')),
      powerOn('T', 13, reset('00:00')),
      arrival('T', 14, 'A1', reset('00:07')),
    ];
    const expected = events.map((e) => buildTimeline('T', events).resolve(e.seq));
    for (let seed = 1; seed <= 20; seed++) {
      const timeline = buildTimeline('T', shuffled(events, seed));
      expect(events.map((e) => timeline.resolve(e.seq))).toEqual(expected);
    }
  });
});

describe('timer clock → real time, checked against a slow but obvious implementation', () => {
  /** Walks outwards from the event for every single lookup: quadratic, but hard to get wrong. */
  function obviousResolve(events: TimerEvent[], seq: number) {
    const sorted = [...events].sort((a, b) => a.seq - b.seq);
    const epochOf = (e: TimerEvent) => sorted.filter((x) => x.kind === 'power_on' && x.seq <= e.seq).length;
    const offsetOf = (epoch: number) => {
      if (epoch === 0) return 0;
      const check = sorted.find((x): x is ClockCheckEvent => x.kind === 'clock_check' && epochOf(x) === epoch);
      return check ? check.trueTime - check.clock : null;
    };
    const exact = (e: TimerEvent) => (offsetOf(epochOf(e)) === null ? null : e.clock + offsetOf(epochOf(e))!);
    const event = sorted.find((e) => e.seq === seq)!;
    const epoch = epochOf(event);
    const own = exact(event);
    if (own !== null) return { kind: 'exact', at: own, epoch };
    const sameEpoch = sorted.filter((e) => epochOf(e) === epoch);
    const before = sorted.filter((e) => epochOf(e) < epoch && exact(e) !== null).at(-1);
    const after = sorted.find((e) => epochOf(e) > epoch && exact(e) !== null);
    return {
      kind: 'unverified',
      epoch,
      notBefore: before ? exact(before)! + Math.max(0, event.clock - sameEpoch[0]!.clock) : null,
      notAfter: after ? exact(after)! - Math.max(0, sameEpoch.at(-1)!.clock - event.clock) : null,
    };
  }

  it('agrees on two hundred random timer histories', () => {
    let state = 12345;
    const random = (n: number) => {
      state = (state * 1664525 + 1013904223) % 2 ** 32;
      return Math.floor((state / 2 ** 32) * n);
    };
    for (let round = 0; round < 200; round++) {
      const events: TimerEvent[] = [];
      let clock = at('05:00');
      for (let seq = 1; seq <= 5 + random(25); seq++) {
        clock += random(40) * 60_000;
        const roll = random(10);
        if (roll === 0) {
          clock = reset('00:00') + random(5) * 60_000;
          events.push(powerOn('T', seq, clock));
        } else if (roll === 1) {
          events.push(clockCheck('T', seq, clock, at('04:00') + seq * 3_600_000));
        } else {
          events.push(arrival('T', seq, `R${random(4)}`, clock));
        }
      }
      const timeline = buildTimeline('T', shuffled(events, round + 1));
      for (const e of events) {
        expect(timeline.resolve(e.seq), `round ${round}, seq ${e.seq}`).toMatchObject(obviousResolve(events, e.seq));
      }
    }
  });
});

describe('clock anomalies', () => {
  it('reports nothing for a clean timer', () => {
    const timeline = buildTimeline('T', [
      arrival('T', 1, 'A1', at('08:00')),
      clockCheck('T', 2, at('09:00'), at('09:00')),
      powerOn('T', 3, reset('00:00')),
      clockCheck('T', 4, reset('00:10'), at('12:10')),
      clockCheck('T', 5, reset('01:10'), at('13:10')),
      arrival('T', 6, 'A1', reset('01:20')),
    ]);
    expect(timeline.anomalies).toEqual([]);
  });

  it('flags a clock that is wrong although no power loss was reported', () => {
    const timeline = buildTimeline('T', [
      arrival('T', 1, 'A1', at('07:56')),
      clockCheck('T', 2, at('08:26'), at('08:30')), // clock is 4 minutes behind
    ]);
    expect(timeline.anomalies).toEqual([{ type: 'initial_clock_mismatch', epoch: 0, seq: 2, deviationMs: 4 * 60_000 }]);
    // the result is still computed the way the protocol says; the anomaly is for people to judge
    expect(timeline.resolve(1)).toMatchObject({ kind: 'exact', at: at('07:56') });
  });

  it('flags two checks of one epoch that disagree', () => {
    const timeline = buildTimeline('T', [
      powerOn('T', 1, reset('00:00')),
      clockCheck('T', 2, reset('00:10'), at('07:10')),
      arrival('T', 3, 'A1', reset('00:50')),
      clockCheck('T', 4, reset('02:00'), at('09:05')), // 5 minutes were taken off in between
    ]);
    expect(timeline.anomalies).toEqual([
      { type: 'inconsistent_checks', epoch: 1, seq: 4, referenceSeq: 2, deviationMs: 5 * 60_000 },
    ]);
  });

  it('tolerates a judge who is a second off', () => {
    const timeline = buildTimeline('T', [
      powerOn('T', 1, reset('00:00')),
      clockCheck('T', 2, reset('00:10'), at('07:10')),
      clockCheck('T', 3, reset('02:00'), at('09:00:01')),
    ]);
    expect(timeline.anomalies).toEqual([]);
  });

  it('flags a clock that jumps back without a power_on', () => {
    const timeline = buildTimeline('T', [
      arrival('T', 1, 'X', at('07:58')),
      arrival('T', 2, 'A1', at('07:55')),
      arrival('T', 3, 'A2', at('07:59')),
    ]);
    expect(timeline.anomalies).toEqual([
      { type: 'clock_went_backwards', epoch: 0, seq: 2, previousSeq: 1, byMs: 3 * 60_000 },
    ]);
  });

  it('reports arrivals recorded in an epoch nobody checked', () => {
    const timeline = buildTimeline('T', [
      powerOn('T', 1, reset('00:00')),
      arrival('T', 2, 'A1', reset('00:10')),
      arrival('T', 3, 'A2', reset('00:20')),
    ]);
    expect(timeline.anomalies).toEqual([{ type: 'unverified_epoch', epoch: 1, arrivals: 2 }]);
  });
});
