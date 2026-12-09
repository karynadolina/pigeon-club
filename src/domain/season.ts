import type { EntryView } from './audit';
import type { EntryStatus, UnknownArrival } from './results';
import type { RingRegistry } from './rings';
import type { Ms } from './types';

/**
 * The season table: for every bird and loft, how fast, how reliable, how often lost.
 * A bird is its group of linked rings, so a ring replacement does not split its history.
 */

/** More unknown rings than this in one race: no "possibly a new ring" hints are derived from it. */
const MAX_HINT_CANDIDATES_PER_RACE = 100;

export type SeasonStatus = EntryStatus | 'pending';

export interface BirdRaceRecord {
  raceId: string;
  releaseAt: Ms;
  status: SeasonStatus;
  rank: number | null;
  speedMPerMin: number | null;
  /** speed as a share of the winner's speed in that race, 0..1 */
  relativeSpeed: number | null;
  flagged: boolean;
}

export interface BirdSeason {
  birdId: string;
  /** ring from the bird's most recent race entry */
  ring: string;
  rings: string[];
  loftId: string;
  entered: number;
  returned: number;
  lost: number;
  pending: number;
  unverified: number;
  /** returned / (returned + lost); null until at least one race is decided */
  reliability: number | null;
  wins: number;
  bestSpeedMPerMin: number | null;
  avgSpeedMPerMin: number | null;
  avgRelativeSpeed: number | null;
  flaggedResults: number;
  /**
   * A hint for people, never used in results: rings nobody entered that keep turning up at the
   * bird's loft exactly in the races this bird "did not come home" from. Usually that is the
   * same bird with a new ring whose replacement was never reported.
   */
  possibleNewRings: { ring: string; races: number }[];
  history: BirdRaceRecord[];
}

export interface LoftSeason {
  loftId: string;
  birds: number;
  entered: number;
  returned: number;
  lost: number;
  reliability: number | null;
  wins: number;
  bestSpeedMPerMin: number | null;
  avgRelativeSpeed: number | null;
  /** timers that recorded this loft's birds (observed, the protocol does not link them) */
  timers: string[];
}

/** What the season needs to know about a race. */
export interface SeasonRace {
  raceId: string;
  releaseAt: Ms;
  /** false while birds that have not arrived may still be on their way */
  settled: boolean;
  entries: readonly EntryView[];
  unknownArrivals: readonly UnknownArrival[];
}

export function buildSeason(
  races: readonly SeasonRace[],
  rings: RingRegistry,
): { birds: BirdSeason[]; lofts: LoftSeason[] } {
  interface Acc {
    birdId: string;
    ring: string;
    loftId: string;
    latestRelease: Ms;
    history: BirdRaceRecord[];
    timers: Set<string>;
  }
  const byBird = new Map<string, Acc>();
  const enteredRings = new Set(races.flatMap((race) => race.entries.map((e) => e.ring)));
  /** per race: rings nobody entered that a timer recorded after the release, with the timers that saw them */
  const strangersByRace = new Map<string, Map<string, Set<string>>>();
  for (const race of races) {
    const strangers = new Map<string, Set<string>>();
    for (const arrival of race.unknownArrivals) {
      const afterRelease = arrival.time.kind === 'exact' && arrival.time.at > race.releaseAt;
      if (arrival.reason !== 'not_entered' || !afterRelease || enteredRings.has(arrival.ring)) continue;
      strangers.set(arrival.ring, (strangers.get(arrival.ring) ?? new Set()).add(arrival.timerId));
    }
    // A race with a crowd of unknown rings has no useful hint to give, and comparing every
    // missing bird with every unknown ring would let a flood of fake arrivals stall the app.
    strangersByRace.set(race.raceId, strangers.size <= MAX_HINT_CANDIDATES_PER_RACE ? strangers : new Map());
  }

  for (const race of races) {
    const winnerSpeed = race.entries.find((e) => e.rank === 1)?.speedMPerMin ?? null;
    for (const entry of race.entries) {
      const birdId = rings.birdId(entry.ring);
      const acc = byBird.get(birdId) ?? {
        birdId,
        ring: entry.ring,
        loftId: entry.loftId,
        latestRelease: -Infinity,
        history: [],
        timers: new Set<string>(),
      };
      if (race.releaseAt > acc.latestRelease) {
        acc.latestRelease = race.releaseAt;
        acc.ring = entry.ring;
        acc.loftId = entry.loftId;
      }
      if (entry.arrival) acc.timers.add(entry.arrival.timerId);
      const arrived = entry.arrival !== null;
      const status: SeasonStatus =
        entry.status === 'ranked' || entry.status === 'unverified' || arrived
          ? entry.status
          : race.settled
            ? 'not_arrived'
            : 'pending';
      acc.history.push({
        raceId: race.raceId,
        releaseAt: race.releaseAt,
        status,
        rank: entry.rank,
        speedMPerMin: entry.speedMPerMin,
        relativeSpeed:
          entry.speedMPerMin !== null && winnerSpeed !== null && winnerSpeed > 0
            ? entry.speedMPerMin / winnerSpeed
            : null,
        flagged: entry.flags.length > 0,
      });
      byBird.set(birdId, acc);
    }
  }

  const timersByLoft = new Map<string, Set<string>>();
  for (const acc of byBird.values()) {
    const timers = timersByLoft.get(acc.loftId) ?? new Set<string>();
    for (const timerId of acc.timers) timers.add(timerId);
    timersByLoft.set(acc.loftId, timers);
  }

  const birds = [...byBird.values()].map((acc): BirdSeason & { timers: Set<string> } => {
    const history = acc.history.sort((a, b) => b.releaseAt - a.releaseAt);
    const speeds = history.flatMap((h) => (h.speedMPerMin === null ? [] : [h.speedMPerMin]));
    const relative = history.flatMap((h) => (h.relativeSpeed === null ? [] : [h.relativeSpeed]));
    const returned = history.filter((h) => h.status === 'ranked' || h.status === 'no_distance').length;
    const lost = history.filter((h) => h.status === 'not_arrived').length;
    return {
      birdId: acc.birdId,
      ring: acc.ring,
      rings: rings.rings(acc.ring),
      loftId: acc.loftId,
      entered: history.length,
      returned,
      lost,
      pending: history.filter((h) => h.status === 'pending').length,
      unverified: history.filter((h) => h.status === 'unverified').length,
      reliability: returned + lost > 0 ? returned / (returned + lost) : null,
      wins: history.filter((h) => h.rank === 1).length,
      bestSpeedMPerMin: speeds.length > 0 ? maxOf(speeds) : null,
      avgSpeedMPerMin: speeds.length > 0 ? round2(mean(speeds)) : null,
      avgRelativeSpeed: relative.length > 0 ? mean(relative) : null,
      flaggedResults: history.filter((h) => h.flagged).length,
      possibleNewRings: possibleNewRings(history, timersByLoft.get(acc.loftId) ?? new Set(), strangersByRace),
      history,
      timers: acc.timers,
    };
  });

  const birdsByLoft = new Map<string, typeof birds>();
  for (const bird of birds) {
    const own = birdsByLoft.get(bird.loftId);
    if (own) own.push(bird);
    else birdsByLoft.set(bird.loftId, [bird]);
  }
  const lofts = [...birdsByLoft.keys()].sort().map((loftId): LoftSeason => {
    const own = birdsByLoft.get(loftId)!;
    const returned = sum(own.map((b) => b.returned));
    const lost = sum(own.map((b) => b.lost));
    const best = own.flatMap((b) => (b.bestSpeedMPerMin === null ? [] : [b.bestSpeedMPerMin]));
    const relative = own.flatMap((b) => b.history.flatMap((h) => (h.relativeSpeed === null ? [] : [h.relativeSpeed])));
    return {
      loftId,
      birds: own.length,
      entered: sum(own.map((b) => b.entered)),
      returned,
      lost,
      reliability: returned + lost > 0 ? returned / (returned + lost) : null,
      wins: sum(own.map((b) => b.wins)),
      bestSpeedMPerMin: best.length > 0 ? maxOf(best) : null,
      avgRelativeSpeed: relative.length > 0 ? mean(relative) : null,
      timers: [...new Set(own.flatMap((b) => [...b.timers]))].sort(),
    };
  });

  return {
    birds: birds
      .map(({ timers: _timers, ...bird }) => bird)
      .sort((a, b) => (b.avgRelativeSpeed ?? -1) - (a.avgRelativeSpeed ?? -1) || (a.ring < b.ring ? -1 : 1)),
    lofts,
  };
}

/**
 * Rings seen at the bird's own loft in at least two races the bird did not come home from,
 * and in none of the races it did come home from (then it is clearly another bird).
 * Of those, the one seen in the most such races.
 */
function possibleNewRings(
  history: readonly BirdRaceRecord[],
  loftTimers: ReadonlySet<string>,
  strangersByRace: ReadonlyMap<string, Map<string, Set<string>>>,
): { ring: string; races: number }[] {
  const seenWhenMissing = new Map<string, number>();
  const seenWhenHome = new Set<string>();
  for (const record of history) {
    for (const [ring, timers] of strangersByRace.get(record.raceId) ?? []) {
      if (![...timers].some((timerId) => loftTimers.has(timerId))) continue;
      if (record.status === 'not_arrived' || record.status === 'pending') {
        seenWhenMissing.set(ring, (seenWhenMissing.get(ring) ?? 0) + 1);
      } else {
        seenWhenHome.add(ring);
      }
    }
  }
  const candidates = [...seenWhenMissing]
    .filter(([ring, races]) => races >= 2 && !seenWhenHome.has(ring))
    .map(([ring, races]) => ({ ring, races }));
  // Several birds of one loft can be "missing" at once; only the ring that fits best is worth showing.
  const best = maxOf(candidates.map((c) => c.races));
  return candidates.filter((c) => c.races === best).sort((a, b) => (a.ring < b.ring ? -1 : 1));
}

const sum = (values: readonly number[]) => values.reduce((total, v) => total + v, 0);
/** Not Math.max(...values): spreading more than about 125 000 values into one call overflows the stack. */
const maxOf = (values: readonly number[]) => values.reduce((max, v) => (v > max ? v : max), -Infinity);
const mean = (values: readonly number[]) => sum(values) / values.length;
const round2 = (value: number) => Math.round(value * 100) / 100;
