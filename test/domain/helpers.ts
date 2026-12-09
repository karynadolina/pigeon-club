import { buildTimeline, type TimerTimeline } from '../../src/domain/clock';
import { computeRaceResult, toProtocolResults } from '../../src/domain/results';
import { RingRegistry } from '../../src/domain/rings';
import type { ArrivalEvent, Race, RingReplacement, TimerEvent } from '../../src/domain/types';

/** "06:00" → that time on the race day; a full ISO string is taken as is. */
export function at(time: string): number {
  return Date.parse(time.includes('T') ? time : `2026-06-01T${time.length === 5 ? `${time}:00` : time}Z`);
}

/** Clock value of a timer that was reset by a power loss: counts from 2000-01-01. */
export function reset(time: string): number {
  return Date.parse(`2000-01-01T${time.length === 5 ? `${time}:00` : time}Z`);
}

export const arrival = (timerId: string, seq: number, ring: string, clock: number, raceId = 'R1'): TimerEvent => ({
  timerId,
  seq,
  kind: 'arrival',
  ring,
  clock,
  raceId,
});

export const powerOn = (timerId: string, seq: number, clock: number): TimerEvent => ({
  timerId,
  seq,
  kind: 'power_on',
  clock,
});

export const clockCheck = (timerId: string, seq: number, clock: number, trueTime: number): TimerEvent => ({
  timerId,
  seq,
  kind: 'clock_check',
  clock,
  trueTime,
});

/** Race R1: released at 06:00, loft A is 120 km away, loft B 90 km. */
export function race(overrides: Partial<Race> = {}): Race {
  return {
    raceId: 'R1',
    releaseAt: at('06:00'),
    entries: [
      { ring: 'A1', loftId: 'A' },
      { ring: 'B1', loftId: 'B' },
    ],
    distancesM: { A: 120_000, B: 90_000 },
    ...overrides,
  };
}

export function timelinesOf(events: readonly TimerEvent[]): Map<string, TimerTimeline> {
  const byTimer = new Map<string, TimerEvent[]>();
  for (const e of events) byTimer.set(e.timerId, [...(byTimer.get(e.timerId) ?? []), e]);
  return new Map([...byTimer].map(([id, list]) => [id, buildTimeline(id, list)]));
}

export function resultOf(theRace: Race, events: readonly TimerEvent[], replacements: RingReplacement[] = []) {
  const arrivals = events.filter((e): e is ArrivalEvent => e.kind === 'arrival');
  const result = computeRaceResult(theRace, arrivals, timelinesOf(events), new RingRegistry(replacements));
  return {
    result,
    rows: toProtocolResults(result),
    entry: (ring: string) => result.entries.find((e) => e.ring === ring)!,
  };
}

/** Deterministic shuffle, so an order-related failure can be reproduced. */
export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const copy = [...items];
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return state / 2 ** 32;
  };
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}
