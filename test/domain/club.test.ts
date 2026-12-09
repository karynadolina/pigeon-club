import { describe, expect, it } from 'vitest';
import { buildClubView, type ClubSnapshot } from '../../src/domain/club';
import type { Race } from '../../src/domain/types';
import { arrival, at, clockCheck, powerOn, race, reset } from './helpers';

const DAY = 24 * 60 * 60 * 1000;

function snapshot(partial: Partial<ClubSnapshot>): ClubSnapshot {
  return { races: [], timerEvents: [], replacements: [], seqConflicts: [], ...partial };
}

/** Second race, a week later, same lofts and distances. */
function raceTwo(overrides: Partial<Race> = {}): Race {
  return race({ raceId: 'R2', releaseAt: at('06:00') + 7 * DAY, ...overrides });
}

describe('clock audit', () => {
  it('marks results as disputed when a check shows the clock was wrong without a power loss', () => {
    const view = buildClubView(
      snapshot({
        races: [race()],
        timerEvents: [
          arrival('TA', 1, 'A1', at('07:56')),
          clockCheck('TA', 2, at('08:26'), at('08:30')),
          arrival('TB', 1, 'B1', at('07:30')),
        ],
      }),
    );
    const [r1] = view.races;
    expect(r1!.entries.find((e) => e.ring === 'A1')!.flags).toEqual(['timer_disputed']);
    expect(r1!.entries.find((e) => e.ring === 'B1')!.flags).toEqual([]);
    expect(r1!.counts.flagged).toBe(1);

    const ta = view.timers.find((t) => t.timerId === 'TA')!;
    expect(ta.status).toBe('alert');
    expect(ta.anomalies).toMatchObject([{ type: 'initial_clock_mismatch', severity: 'alert', deviationMs: 240_000 }]);
    expect(ta.results).toEqual([{ raceId: 'R1', ring: 'A1', status: 'ranked', epoch: 0, seq: 1, reason: 'disputed' }]);
    expect(view.timers.find((t) => t.timerId === 'TB')!.status).toBe('ok');
  });

  it('disputes only the epoch the anomaly belongs to', () => {
    const view = buildClubView(
      snapshot({
        races: [race()],
        timerEvents: [
          arrival('TA', 1, 'A1', at('08:00')), // epoch 0, clean
          powerOn('TA', 2, reset('00:00')),
          clockCheck('TA', 3, reset('00:10'), at('10:10')),
          clockCheck('TA', 4, reset('00:20'), at('10:25')), // epoch 1 is inconsistent
        ],
      }),
    );
    expect(view.races[0]!.entries.find((e) => e.ring === 'A1')!.flags).toEqual([]);
    expect(view.timers[0]!.status).toBe('alert');
  });

  it('shows which results wait for a clock check and which were corrected by one', () => {
    const view = buildClubView(
      snapshot({
        races: [race()],
        timerEvents: [
          powerOn('TA', 1, reset('00:00')),
          arrival('TA', 2, 'A1', reset('00:30')),
          powerOn('TB', 1, reset('00:00')),
          arrival('TB', 2, 'B1', reset('00:30')),
          clockCheck('TB', 3, reset('01:00'), at('08:00')),
        ],
      }),
    );
    const ta = view.timers.find((t) => t.timerId === 'TA')!;
    expect(ta.status).toBe('warning');
    expect(ta.results).toMatchObject([{ ring: 'A1', reason: 'unverified', epoch: 1 }]);
    expect(ta.epochs.map((e) => e.offsetMs)).toEqual([0, null]);

    const tb = view.timers.find((t) => t.timerId === 'TB')!;
    expect(tb.status).toBe('ok');
    expect(tb.results).toMatchObject([{ ring: 'B1', reason: 'corrected', epoch: 1 }]);
    expect(tb.epochs[1]).toMatchObject({ basis: 'clock_check', arrivalCount: 1, powerOnSeq: 1 });
  });

  it('treats the same seq sent with different content as an alert on that timer', () => {
    const view = buildClubView(
      snapshot({
        races: [race()],
        timerEvents: [arrival('TA', 1, 'A1', at('08:00'))],
        seqConflicts: [{ timerId: 'TA', seq: 1, receivedAt: at('09:00') }],
      }),
    );
    expect(view.timers[0]).toMatchObject({ status: 'alert', anomalies: [{ type: 'seq_conflict', seq: 1, epoch: 0 }] });
    expect(view.races[0]!.entries.find((e) => e.ring === 'A1')!.flags).toEqual(['timer_disputed']);
  });

  it('flags a speed no pigeon flies, without removing it from the results', () => {
    const view = buildClubView(
      snapshot({ races: [race()], timerEvents: [arrival('TA', 1, 'A1', at('06:40'))] }), // 3000 m/min
    );
    expect(view.races[0]!.entries[0]).toMatchObject({ ring: 'A1', status: 'ranked', flags: ['suspicious_speed'] });
  });
});

describe('season', () => {
  const twoRaces = snapshot({
    races: [race(), raceTwo()],
    timerEvents: [
      arrival('TA', 1, 'A1', at('07:40')), // R1: 1200, wins
      arrival('TB', 1, 'B1', at('07:30')), // R1: 1000
      arrival('TA', 2, 'A1', at('08:00') + 7 * DAY, 'R2'), // R2: 1000, wins alone
    ],
  });

  it('keeps a bird "pending" while the latest race may still be going on', () => {
    const view = buildClubView(twoRaces);
    const b1 = view.birds.find((b) => b.ring === 'B1')!;
    expect(view.races.find((r) => r.raceId === 'R2')!.settled).toBe(false);
    expect(b1).toMatchObject({ entered: 2, returned: 1, lost: 0, pending: 1, reliability: 1 });
  });

  it('counts the bird as lost once the race is over', () => {
    const later = snapshot({
      ...twoRaces,
      timerEvents: [...twoRaces.timerEvents, arrival('TB', 2, 'ZZ-9', at('09:00') + 9 * DAY, 'R3')],
    });
    const view = buildClubView(later);
    const b1 = view.birds.find((b) => b.ring === 'B1')!;
    expect(view.races.find((r) => r.raceId === 'R2')!.settled).toBe(true);
    expect(b1).toMatchObject({ returned: 1, lost: 1, pending: 0, reliability: 0.5 });
  });

  it('summarises speed, wins and speed relative to each race winner', () => {
    const view = buildClubView(twoRaces);
    const a1 = view.birds.find((b) => b.ring === 'A1')!;
    const b1 = view.birds.find((b) => b.ring === 'B1')!;
    expect(a1).toMatchObject({ wins: 2, bestSpeedMPerMin: 1200, avgSpeedMPerMin: 1100, avgRelativeSpeed: 1 });
    expect(b1.avgRelativeSpeed).toBeCloseTo(1000 / 1200, 10);
    expect(view.birds.map((b) => b.ring)).toEqual(['A1', 'B1']); // fastest first
    expect(a1.history.map((h) => h.raceId)).toEqual(['R2', 'R1']);
  });

  it('follows a bird through a ring replacement', () => {
    const view = buildClubView(
      snapshot({
        races: [race(), raceTwo({ entries: [{ ring: 'A1-NEW', loftId: 'A' }] })],
        timerEvents: [arrival('TA', 1, 'A1', at('08:00')), arrival('TA', 2, 'A1-NEW', at('08:00') + 7 * DAY, 'R2')],
        replacements: [{ oldRing: 'A1', newRing: 'A1-NEW' }],
      }),
    );
    const birdsOfLoftA = view.birds.filter((b) => b.loftId === 'A');
    expect(birdsOfLoftA).toHaveLength(1);
    expect(birdsOfLoftA[0]).toMatchObject({ ring: 'A1-NEW', rings: ['A1', 'A1-NEW'], entered: 2, returned: 2 });
  });

  it('does not count an unverified result as returned or as lost', () => {
    const view = buildClubView(
      snapshot({
        races: [race({ entries: [{ ring: 'A1', loftId: 'A' }] })],
        timerEvents: [powerOn('TA', 1, reset('00:00')), arrival('TA', 2, 'A1', reset('00:30'))],
      }),
    );
    expect(view.birds[0]).toMatchObject({ unverified: 1, returned: 0, lost: 0, reliability: null });
  });

  it('hints at an unreported ring replacement when a "lost" bird\'s loft keeps seeing a ring nobody entered', () => {
    // A1 is entered in three races and never clocked; its loft timer sees A1-NEW each time.
    // A2 comes home normally, so the timer TA is known to belong to loft A.
    const entries = [
      { ring: 'A1', loftId: 'A' },
      { ring: 'A2', loftId: 'A' },
    ];
    const week = (n: number) => at('06:00') + n * 7 * DAY;
    const view = buildClubView(
      snapshot({
        races: [0, 1, 2].map((n) => race({ raceId: `R${n}`, releaseAt: week(n), entries })),
        timerEvents: [0, 1, 2].flatMap((n) => [
          arrival('TA', n * 10 + 1, 'A2', week(n) + 2 * 3_600_000, `R${n}`),
          arrival('TA', n * 10 + 2, 'A1-NEW', week(n) + 2 * 3_600_000 + 60_000, `R${n}`),
          arrival('TA', n * 10 + 3, `GUEST-${n}`, week(n) + 3 * 3_600_000, `R${n}`), // a different stray each week
        ]),
      }),
    );
    const a1 = view.birds.find((b) => b.ring === 'A1')!;
    expect(a1.possibleNewRings).toEqual([{ ring: 'A1-NEW', races: 3 }]);
    expect(a1).toMatchObject({ returned: 0, lost: 2, pending: 1 }); // the hint changes no result
    expect(view.birds.find((b) => b.ring === 'A2')!.possibleNewRings).toEqual([]);
  });

  it('gives no hint when the unknown ring was also seen in a race the bird came home from', () => {
    // If A1 itself was clocked while A1-NEW was around, they are clearly two different birds.
    const entries = [
      { ring: 'A1', loftId: 'A' },
      { ring: 'A2', loftId: 'A' },
    ];
    const week = (n: number) => at('06:00') + n * 7 * DAY;
    const home = (n: number, seq: number, ring: string) =>
      arrival('TA', n * 10 + seq, ring, week(n) + 7_200_000, `R${n}`);
    const view = buildClubView(
      snapshot({
        races: [0, 1, 2, 3].map((n) => race({ raceId: `R${n}`, releaseAt: week(n), entries })),
        timerEvents: [
          ...[0, 1, 2, 3].flatMap((n) => [home(n, 1, 'A2'), home(n, 2, 'A1-NEW')]),
          home(3, 3, 'A1'), // A1 comes home in the last race, next to "A1-NEW"
        ],
      }),
    );
    expect(view.birds.find((b) => b.ring === 'A1')!).toMatchObject({ returned: 1, possibleNewRings: [] });
  });

  it('sums up lofts and shows which timers recorded their birds', () => {
    const view = buildClubView(twoRaces);
    expect(view.lofts).toMatchObject([
      { loftId: 'A', birds: 1, entered: 2, returned: 2, lost: 0, wins: 2, timers: ['TA'] },
      { loftId: 'B', birds: 1, entered: 2, returned: 1, lost: 0, wins: 0, timers: ['TB'] },
    ]);
  });

  it('lists races newest first and takes "now" from the data', () => {
    const view = buildClubView(twoRaces);
    expect(view.races.map((r) => r.raceId)).toEqual(['R2', 'R1']);
    expect(view.now).toBe(at('08:00') + 7 * DAY);
  });
});
