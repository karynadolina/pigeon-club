import type { ResolvedTime, TimerTimeline } from './clock';
import type { RingRegistry } from './rings';
import { compareFasterFirst, isValidDistance, speedMPerMin } from './speed';
import type { ProtocolResult } from '../shared/protocol';
import type { ArrivalEvent, Ms, Race } from './types';

/**
 * Race results.
 *
 * Flight time runs from the release to the bird's FIRST entry into a loft after the release.
 * The timer records every entry, so for each entered bird we have to pick that one entry
 * and be honest when we cannot.
 *
 *  ranked       – the first entry after the release has an exact real time → speed is known
 *  unverified   – an entry that may be the first one after the release was recorded in a
 *                 stretch of timer clock nobody checked; the bird is left out of the official
 *                 results instead of being given a time we cannot prove
 *  not_arrived  – no entry after the release (so far)
 *  no_distance  – the race has no usable distance for the bird's loft
 */
export type EntryStatus = 'ranked' | 'unverified' | 'not_arrived' | 'no_distance';

export interface RecordedArrival {
  timerId: string;
  seq: number;
  /** Ring number the timer read; may differ from the entered one after a ring replacement. */
  ring: string;
  clock: Ms;
  time: ResolvedTime;
}

export type EntryNote = 'ring_replaced' | 'clock_corrected';

export interface EntryResult {
  ring: string;
  loftId: string;
  distanceM: number | null;
  status: EntryStatus;
  rank: number | null;
  speedMPerMin: number | null;
  flightMs: number | null;
  /** The entry that counts as the arrival. */
  arrival: RecordedArrival | null;
  /** Entries that could be the first one after the release but cannot be timed. */
  unverifiedArrivals: RecordedArrival[];
  /** entries that were recorded but do not count, and why */
  ignored: { beforeRelease: number; repeats: number; otherLoft: number };
  notes: EntryNote[];
}

export interface UnknownArrival extends RecordedArrival {
  /** not_entered: the ring is not in the race. ambiguous_ring: it matches several entered birds. */
  reason: 'not_entered' | 'ambiguous_ring';
}

export interface RaceResult {
  raceId: string;
  releaseAt: Ms;
  /** Ranked birds first (fastest first), then unverified, not arrived, no distance. */
  entries: EntryResult[];
  unknownArrivals: UnknownArrival[];
  /** Rings listed more than once in the race; only the first listing is used. */
  duplicateEntryRings: string[];
}

interface WorkingEntry {
  ring: string;
  loftId: string;
  arrivals: RecordedArrival[];
  /** entries recorded by a timer that is known to stand in another loft */
  otherLoft: number;
}

export function computeRaceResult(
  race: Race,
  /** arrivals from any timer, in any order; those of other races are skipped */
  arrivals: readonly ArrivalEvent[],
  timelines: ReadonlyMap<string, TimerTimeline>,
  rings: RingRegistry,
): RaceResult {
  const byRing = new Map<string, WorkingEntry>();
  const byBird = new Map<string, WorkingEntry[]>();
  const duplicateEntryRings: string[] = [];
  for (const entry of race.entries) {
    if (byRing.has(entry.ring)) {
      duplicateEntryRings.push(entry.ring);
      continue;
    }
    const working: WorkingEntry = { ring: entry.ring, loftId: entry.loftId, arrivals: [], otherLoft: 0 };
    byRing.set(entry.ring, working);
    const birdId = rings.birdId(entry.ring);
    const sameBird = byBird.get(birdId);
    if (sameBird) sameBird.push(working);
    else byBird.set(birdId, [working]);
  }

  // A bird flies home, so an entry into somebody else's loft is not an arrival. The protocol
  // does not say which timer stands where; the only case in which it is known is a timer that
  // carries the id of one of the race's lofts. Any other timer could be in the bird's own loft.
  const raceLofts = new Set([...Object.keys(race.distancesM), ...race.entries.map((e) => e.loftId)]);

  const unknownArrivals: UnknownArrival[] = [];
  for (const event of arrivals) {
    if (event.raceId !== race.raceId) continue;
    const time = timelines.get(event.timerId)?.resolve(event.seq);
    if (!time) continue;
    const recorded: RecordedArrival = {
      timerId: event.timerId,
      seq: event.seq,
      ring: event.ring,
      clock: event.clock,
      time,
    };
    // The exact ring wins; otherwise look for the one entered bird that wore this ring.
    const exact = byRing.get(event.ring);
    const candidates = exact ? [exact] : (byBird.get(rings.birdId(event.ring)) ?? []);
    const entry = candidates.length === 1 ? candidates[0]! : null;
    if (!entry) {
      unknownArrivals.push({ ...recorded, reason: candidates.length === 0 ? 'not_entered' : 'ambiguous_ring' });
    } else if (raceLofts.has(event.timerId) && event.timerId !== entry.loftId) {
      entry.otherLoft++;
    } else {
      entry.arrivals.push(recorded);
    }
  }

  const entries = [...byRing.values()].map((entry) => judgeEntry(entry, race));
  return {
    raceId: race.raceId,
    releaseAt: race.releaseAt,
    entries: rankEntries(entries),
    unknownArrivals: unknownArrivals.sort(byTimerAndSeq),
    duplicateEntryRings,
  };
}

/** The exact shape GET /races/{race_id}/results has to return. */
export function toProtocolResults(result: Pick<RaceResult, 'entries'>): ProtocolResult[] {
  return result.entries
    .filter((e) => e.status === 'ranked')
    .map((e) => ({ ring: e.ring, speed_m_per_min: e.speedMPerMin! }));
}

function judgeEntry(entry: WorkingEntry, race: Race): EntryResult {
  const releaseAt = race.releaseAt;
  const afterRelease: RecordedArrival[] = [];
  const maybeAfterRelease: RecordedArrival[] = [];
  let beforeRelease = 0;

  for (const arrival of entry.arrivals) {
    const t = arrival.time;
    if (t.kind === 'exact') {
      if (t.at > releaseAt) afterRelease.push(arrival);
      else beforeRelease++;
    } else if (t.notAfter !== null && t.notAfter <= releaseAt) {
      beforeRelease++; // provably before the release even without an exact time
    } else {
      maybeAfterRelease.push(arrival);
    }
  }

  afterRelease.sort((a, b) => exactAt(a) - exactAt(b) || byTimerAndSeq(a, b));
  const first = afterRelease[0] ?? null;

  // An untimed entry stands in the way unless it provably happened after the first timed one.
  const blocking = maybeAfterRelease
    .filter((u) => {
      if (!first) return true;
      const notBefore = u.time.kind === 'unverified' ? u.time.notBefore : null;
      return notBefore === null || notBefore < exactAt(first);
    })
    .sort(byTimerAndSeq);

  // hasOwn: a loft called "constructor" must not find Object.prototype.constructor
  const rawDistance = Object.hasOwn(race.distancesM, entry.loftId) ? race.distancesM[entry.loftId] : undefined;
  const distanceM = isValidDistance(rawDistance) ? rawDistance : null;
  const base: EntryResult = {
    ring: entry.ring,
    loftId: entry.loftId,
    distanceM,
    status: 'not_arrived',
    rank: null,
    speedMPerMin: null,
    flightMs: null,
    arrival: null,
    unverifiedArrivals: blocking,
    ignored: { beforeRelease, repeats: 0, otherLoft: entry.otherLoft },
    notes: [],
  };

  if (blocking.length > 0) return { ...base, status: 'unverified' };
  if (!first) return base;

  const flightMs = exactAt(first) - releaseAt;
  const notes: EntryNote[] = [];
  if (first.ring !== entry.ring) notes.push('ring_replaced');
  if (first.time.kind === 'exact' && first.time.basis === 'clock_check') notes.push('clock_corrected');
  const arrived: EntryResult = {
    ...base,
    flightMs,
    arrival: first,
    ignored: { beforeRelease, repeats: afterRelease.length - 1 + maybeAfterRelease.length, otherLoft: entry.otherLoft },
    notes,
  };
  if (distanceM === null) return { ...arrived, status: 'no_distance' };
  return { ...arrived, status: 'ranked', speedMPerMin: speedMPerMin(distanceM, flightMs) };
}

const STATUS_ORDER: Record<EntryStatus, number> = { ranked: 0, unverified: 1, not_arrived: 2, no_distance: 3 };

function rankEntries(entries: EntryResult[]): EntryResult[] {
  const sorted = [...entries].sort((a, b) => {
    if (a.status !== b.status) return STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    if (a.status === 'ranked') {
      const bySpeed = compareFasterFirst(
        { distanceM: a.distanceM!, flightMs: a.flightMs! },
        { distanceM: b.distanceM!, flightMs: b.flightMs! },
      );
      if (bySpeed !== 0) return bySpeed;
    }
    return a.ring < b.ring ? -1 : a.ring > b.ring ? 1 : 0;
  });
  let rank = 0;
  return sorted.map((e) => (e.status === 'ranked' ? { ...e, rank: ++rank } : e));
}

function exactAt(arrival: RecordedArrival): Ms {
  if (arrival.time.kind !== 'exact') throw new Error('arrival has no exact time');
  return arrival.time.at;
}

function byTimerAndSeq(a: { timerId: string; seq: number }, b: { timerId: string; seq: number }): number {
  return a.timerId === b.timerId ? a.seq - b.seq : a.timerId < b.timerId ? -1 : 1;
}
