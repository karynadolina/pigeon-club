import { describe, expect, it } from 'vitest';
import { buildClubView, type ClubSnapshot } from '../../src/domain/club';
import type { Race, TimerEvent } from '../../src/domain/types';

/**
 * Anyone who can send events chooses the shape of the data. Every new event makes the next
 * read recompute the whole view, so no shape may make that computation explode.
 * Before the security review the first case took 13 seconds and the third 160 seconds.
 */
const RELEASE = Date.UTC(2026, 5, 1, 6);
const RESET = Date.UTC(2000, 0, 1);
const LIMIT_MS = 5_000;

const entries = Array.from({ length: 20_000 }, (_, i) => ({ ring: `R${i}`, loftId: 'L' }));
const bigRace: Race = { raceId: 'R', releaseAt: RELEASE, entries, distancesM: { L: 100_000 } };

function snapshot(partial: Partial<ClubSnapshot>): ClubSnapshot {
  return { races: [], timerEvents: [], replacements: [], seqConflicts: [], ...partial };
}

function timed(build: () => ClubSnapshot) {
  const data = build();
  const started = performance.now();
  const view = buildClubView(data);
  return { view, ms: performance.now() - started };
}

describe('hostile data shapes stay cheap to compute', () => {
  it('a timer that reports 30 000 power losses nobody checked', () => {
    const { view, ms } = timed(() =>
      snapshot({
        timerEvents: Array.from({ length: 30_000 }, (_, i) => ({
          timerId: 'T',
          seq: i + 1,
          kind: 'power_on',
          clock: RESET,
        })),
      }),
    );
    expect(view.timers[0]!.epochs).toHaveLength(30_001);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it('20 000 birds of one loft, all home on a corrected clock', () => {
    const { view, ms } = timed(() => {
      const events: TimerEvent[] = [
        { timerId: 'T', seq: 1, kind: 'power_on', clock: RESET },
        { timerId: 'T', seq: 2, kind: 'clock_check', clock: RESET + 60_000, trueTime: RELEASE + 60_000 },
      ];
      entries.forEach((e, i) =>
        events.push({
          timerId: 'T',
          seq: i + 3,
          kind: 'arrival',
          raceId: 'R',
          ring: e.ring,
          clock: RESET + 7_200_000 + i,
        }),
      );
      return snapshot({ races: [bigRace], timerEvents: events });
    });
    expect(view.races[0]!.counts.ranked).toBe(20_000);
    expect(view.timers[0]!.results).toHaveLength(20_000);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it('200 000 birds of one loft and one bird with 200 000 races, all home', () => {
    // Above roughly 125 000 values, Math.max(...values) overflows the stack. One sender with
    // enough events must not be able to take the season page (and the results) down that way.
    const { view, ms } = timed(() => {
      const crowd = Array.from({ length: 200_000 }, (_, i) => ({ ring: `C${i}`, loftId: 'L' }));
      const races: Race[] = [{ raceId: 'CROWD', releaseAt: RELEASE, entries: crowd, distancesM: { L: 100_000 } }];
      const events: TimerEvent[] = crowd.map((e, i) => ({
        timerId: 'T',
        seq: i + 1,
        kind: 'arrival',
        raceId: 'CROWD',
        ring: e.ring,
        clock: RELEASE + 3_600_000 + i,
      }));
      for (let i = 0; i < 200_000; i++) {
        const releaseAt = RELEASE + (i + 1) * 86_400_000;
        races.push({
          raceId: `S${i}`,
          releaseAt,
          entries: [{ ring: 'SOLO', loftId: 'M' }],
          distancesM: { M: 100_000 },
        });
        events.push({
          timerId: 'U',
          seq: i + 1,
          kind: 'arrival',
          raceId: `S${i}`,
          ring: 'SOLO',
          clock: releaseAt + 3_600_000,
        });
      }
      return snapshot({ races, timerEvents: events });
    });
    expect(view.lofts.find((l) => l.loftId === 'L')).toMatchObject({ birds: 200_000, returned: 200_000 });
    expect(view.birds.find((b) => b.ring === 'SOLO')).toMatchObject({
      entered: 200_000,
      returned: 200_000,
      wins: 200_000,
    });
    expect(ms).toBeLessThan(4 * LIMIT_MS);
  });

  it('20 000 missing birds and 30 000 unknown rings at their loft', () => {
    const { view, ms } = timed(() => {
      const events: TimerEvent[] = [
        { timerId: 'T', seq: 1, kind: 'arrival', raceId: 'R', ring: 'R0', clock: RELEASE + 3_600_000 },
      ];
      for (let i = 0; i < 30_000; i++) {
        events.push({
          timerId: 'T',
          seq: i + 2,
          kind: 'arrival',
          raceId: 'R',
          ring: `X${i}`,
          clock: RELEASE + 3_600_000 + i,
        });
      }
      return snapshot({ races: [bigRace], timerEvents: events });
    });
    expect(view.races[0]!.counts).toMatchObject({ ranked: 1, notArrived: 19_999, unknownArrivals: 30_000 });
    // a crowd of unknown rings is not a hint about anyone
    expect(view.birds.every((b) => b.possibleNewRings.length === 0)).toBe(true);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it('every entered ring linked into one bird by a chain of 20 000 replacements', () => {
    const { view, ms } = timed(() =>
      snapshot({
        races: [bigRace],
        timerEvents: [{ timerId: 'T', seq: 1, kind: 'arrival', raceId: 'R', ring: 'ZZ', clock: RELEASE + 60_000 }],
        replacements: [
          ...entries.slice(1).map((e, i) => ({ oldRing: entries[i]!.ring, newRing: e.ring })),
          { oldRing: 'R0', newRing: 'ZZ' },
        ],
      }),
    );
    // the arrival fits 20 000 entered "birds" at once: nobody is credited
    expect(view.races[0]!.counts.ranked).toBe(0);
    expect(view.races[0]!.unknownArrivals).toMatchObject([{ ring: 'ZZ', reason: 'ambiguous_ring' }]);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it('50 000 entries of a single bird, on a clock that jumps back every time', () => {
    const { view, ms } = timed(() =>
      snapshot({
        races: [bigRace],
        timerEvents: Array.from({ length: 50_000 }, (_, i) => ({
          timerId: 'T',
          seq: i + 1,
          kind: 'arrival' as const,
          raceId: 'R',
          ring: 'R0',
          clock: RELEASE + 90_000_000 - i * 1000,
        })),
      }),
    );
    expect(view.races[0]!.counts.ranked).toBe(1);
    expect(view.timers[0]!.anomalies).toHaveLength(49_999);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it('20 000 races, lofts and timers with one event each', () => {
    const { view, ms } = timed(() => {
      const races = Array.from({ length: 20_000 }, (_, i) => ({
        raceId: `r${i}`,
        releaseAt: RELEASE + i * 1000,
        entries: [{ ring: `b${i}`, loftId: `l${i}` }],
        distancesM: { [`l${i}`]: 1000 },
      }));
      return snapshot({
        races,
        timerEvents: races.map((r, i) => ({
          timerId: `t${i}`,
          seq: 1,
          kind: 'arrival' as const,
          raceId: r.raceId,
          ring: `b${i}`,
          clock: r.releaseAt + 60_000,
        })),
      });
    });
    expect(view.lofts).toHaveLength(20_000);
    expect(ms).toBeLessThan(LIMIT_MS);
  });
});
