import {
  buildTimerViews,
  collectAnomalies,
  collectDisputedEpochs,
  type EntryView,
  flagEntry,
  type TimerView,
} from './audit';
import { buildTimeline, type TimerTimeline } from './clock';
import { computeRaceResult, type EntryStatus, type RaceResult, type UnknownArrival } from './results';
import { RingRegistry } from './rings';
import { type BirdSeason, buildSeason, type LoftSeason } from './season';
import type { ArrivalEvent, Ms, Race, RingReplacement, SeqConflict, TimerEvent } from './types';

/**
 * From stored events to what the club sees, in two steps:
 *
 *  1. buildClubCore   clocks resolved, rings linked, arrivals grouped by race. This is all the
 *                     official results need (officialResult), and nothing more.
 *  2. clubViewOf      the web UI on top of it: flags on results, the clock audit, the season.
 *
 * The steps are separate on purpose: a fault in the audit or the season table must not be able
 * to reach GET /races/{race_id}/results.
 *
 * Nothing here is stored; it is recomputed from events, so late, duplicated or out-of-order
 * events can never leave stale results behind.
 */
export interface ClubSnapshot {
  races: Race[];
  timerEvents: TimerEvent[];
  replacements: RingReplacement[];
  seqConflicts: SeqConflict[];
}

export interface ClubOptions {
  /** A ranked speed above this is flagged for a human to look at. It stays in the results. */
  suspiciousSpeedMPerMin: number;
  /** A bird that has not arrived counts as lost only when the race is this old. */
  settleAfterMs: number;
}

export const DEFAULT_OPTIONS: ClubOptions = {
  suspiciousSpeedMPerMin: 2_200,
  settleAfterMs: 24 * 60 * 60 * 1000,
};

/** Step 1: the events, indexed and with every timer's clock resolved. */
export interface ClubCore {
  races: ReadonlyMap<string, Race>;
  arrivalsByRace: ReadonlyMap<string, ArrivalEvent[]>;
  timelines: ReadonlyMap<string, TimerTimeline>;
  rings: RingRegistry;
  seqConflicts: readonly SeqConflict[];
  /** how many stored events all of this was derived from */
  storedEvents: number;
}

export interface RaceCounts {
  entered: number;
  ranked: number;
  unverified: number;
  notArrived: number;
  noDistance: number;
  flagged: number;
  unknownArrivals: number;
}

export interface RaceView {
  raceId: string;
  releaseAt: Ms;
  /** false while birds that have not arrived may still be on their way */
  settled: boolean;
  entries: EntryView[];
  unknownArrivals: UnknownArrival[];
  duplicateEntryRings: string[];
  counts: RaceCounts;
}

export interface ClubView {
  /** latest moment known from the data: the app has no other clock to trust */
  now: Ms | null;
  /** how many stored events the view was derived from */
  storedEvents: number;
  races: RaceView[];
  timers: TimerView[];
  birds: BirdSeason[];
  lofts: LoftSeason[];
}

export function buildClubCore(snapshot: ClubSnapshot): ClubCore {
  const arrivalsByRace = new Map<string, ArrivalEvent[]>();
  for (const event of snapshot.timerEvents) {
    if (event.kind !== 'arrival' || event.raceId === undefined) continue;
    const list = arrivalsByRace.get(event.raceId);
    if (list) list.push(event);
    else arrivalsByRace.set(event.raceId, [event]);
  }
  return {
    races: new Map(snapshot.races.map((race) => [race.raceId, race])),
    arrivalsByRace,
    timelines: buildTimelines(snapshot.timerEvents),
    rings: new RingRegistry(snapshot.replacements),
    seqConflicts: snapshot.seqConflicts,
    storedEvents: snapshot.races.length + snapshot.timerEvents.length + snapshot.replacements.length,
  };
}

/** The official result of one race, or null when the club has not heard of the race. */
export function officialResult(core: ClubCore, raceId: string): RaceResult | null {
  const race = core.races.get(raceId);
  return race ? resultOf(core, race) : null;
}

function resultOf(core: ClubCore, race: Race): RaceResult {
  return computeRaceResult(race, core.arrivalsByRace.get(race.raceId) ?? [], core.timelines, core.rings);
}

/** Step 2: everything the web UI shows. */
export function clubViewOf(core: ClubCore, options: ClubOptions = DEFAULT_OPTIONS): ClubView {
  const anomaliesByTimer = collectAnomalies(core.timelines, core.seqConflicts);
  const disputedEpochs = collectDisputedEpochs(anomaliesByTimer);
  const now = latestKnownMoment(core.races.values(), core.timelines);

  const races = [...core.races.values()]
    .map((race): RaceView => {
      const result = resultOf(core, race);
      const entries = result.entries.map((entry) => ({
        ...entry,
        flags: flagEntry(entry, disputedEpochs, options.suspiciousSpeedMPerMin),
      }));
      return {
        ...result,
        entries,
        settled: now !== null && now - race.releaseAt >= options.settleAfterMs,
        counts: countEntries(entries, result.unknownArrivals.length),
      };
    })
    .sort((a, b) => b.releaseAt - a.releaseAt || (a.raceId < b.raceId ? -1 : 1));

  const { birds, lofts } = buildSeason(races, core.rings);
  return {
    now,
    storedEvents: core.storedEvents,
    races,
    timers: buildTimerViews(core.timelines, anomaliesByTimer, races),
    birds,
    lofts,
  };
}

/** Both steps at once. */
export function buildClubView(snapshot: ClubSnapshot, options: ClubOptions = DEFAULT_OPTIONS): ClubView {
  return clubViewOf(buildClubCore(snapshot), options);
}

function buildTimelines(events: readonly TimerEvent[]): Map<string, TimerTimeline> {
  const byTimer = new Map<string, TimerEvent[]>();
  for (const event of events) {
    const list = byTimer.get(event.timerId) ?? [];
    list.push(event);
    byTimer.set(event.timerId, list);
  }
  const timelines = new Map<string, TimerTimeline>();
  for (const [timerId, list] of byTimer) timelines.set(timerId, buildTimeline(timerId, list));
  return timelines;
}

function latestKnownMoment(races: Iterable<Race>, timelines: ReadonlyMap<string, TimerTimeline>): Ms | null {
  let latest: Ms | null = null;
  const consider = (at: Ms) => {
    if (latest === null || at > latest) latest = at;
  };
  for (const race of races) consider(race.releaseAt);
  for (const timeline of timelines.values()) {
    for (const epoch of timeline.epochs) {
      const last = epoch.events[epoch.events.length - 1];
      if (epoch.offsetMs !== null && last) consider(last.clock + epoch.offsetMs);
    }
  }
  return latest;
}

function countEntries(entries: readonly EntryView[], unknownArrivals: number): RaceCounts {
  const count = (status: EntryStatus) => entries.filter((e) => e.status === status).length;
  return {
    entered: entries.length,
    ranked: count('ranked'),
    unverified: count('unverified'),
    notArrived: count('not_arrived'),
    noDistance: count('no_distance'),
    flagged: entries.filter((e) => e.flags.length > 0).length,
    unknownArrivals,
  };
}
