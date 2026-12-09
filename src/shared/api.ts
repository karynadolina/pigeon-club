/**
 * JSON shapes of the read API the web UI uses: REST resources under /api, GET only.
 *
 *   /api/overview            counts and ingest statistics
 *   /api/races               /api/races/{raceId}
 *   /api/timers              /api/timers/{timerId}
 *   /api/birds               /api/birds/{ring}
 *   /api/lofts
 *
 * They are the domain views as they are: times are epoch milliseconds, durations are milliseconds.
 * The protocol endpoints (POST /events, GET /races/{id}/results) are described in protocol.ts.
 */
import type { TimerView } from '../domain/audit';
import type { RaceCounts, RaceView } from '../domain/club';
import type { BirdSeason, LoftSeason } from '../domain/season';

export type { EntryFlag, EntryView, EpochView, TimerAnomaly, TimerResultRef, TimerView } from '../domain/audit';
export type { RaceCounts, RaceView } from '../domain/club';
export type { BirdRaceRecord, BirdSeason, LoftSeason, SeasonStatus } from '../domain/season';
export type { ResolvedTime } from '../domain/clock';
export type { EntryStatus, RecordedArrival, UnknownArrival } from '../domain/results';

/** GET /api/overview */
export interface OverviewResponse {
  /** latest moment known from the data */
  now: number | null;
  races: number;
  birds: number;
  timers: number;
  timersWithAlerts: number;
  timersWithWarnings: number;
  ingest: { accepted: number; duplicate: number; conflict: number };
}

/** one item of GET /api/races */
export interface RaceListItem {
  raceId: string;
  releaseAt: number;
  settled: boolean;
  counts: RaceCounts;
  winner: { ring: string; speedMPerMin: number } | null;
}

/** GET /api/races/{raceId} */
export type RaceDetailResponse = RaceView;
/** GET /api/timers; GET /api/timers/{timerId} returns one TimerView */
export type TimersResponse = TimerView[];
/** GET /api/birds; GET /api/birds/{ring} returns one BirdSeason (any ring the bird has worn works) */
export type BirdsResponse = BirdSeason[];
/** GET /api/lofts */
export type LoftsResponse = LoftSeason[];
