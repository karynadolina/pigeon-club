/**
 * The wire protocol, exactly as the task defines it. One JSON event per POST /events.
 * All times are ISO 8601 UTC strings, e.g. "2026-06-01T07:12:30Z".
 */

/** Sent by the club before the start. */
export interface RaceEventBody {
  type: 'race';
  race_id: string;
  release_at: string;
  entries: { ring: string; loft_id: string }[];
  /** loft_id → metres */
  distances_m: Record<string, number>;
}

/** Sent by a timer for every entry of a bird into the loft. */
export interface ArrivalEventBody {
  type: 'arrival';
  timer_id: string;
  seq: number;
  race_id: string;
  ring: string;
  /** time on the timer's clock */
  clock: string;
}

/** Sent by a timer after a power loss; its clock has been reset. */
export interface PowerOnEventBody {
  type: 'power_on';
  timer_id: string;
  seq: number;
  clock: string;
}

/** Sent by a timer when a judge compares its clock with the real time. */
export interface ClockCheckEventBody {
  type: 'clock_check';
  timer_id: string;
  seq: number;
  clock: string;
  true_time: string;
}

/** Sent by a bird's owner after a lost ring was replaced. */
export interface RingReplacedEventBody {
  type: 'ring_replaced';
  old_ring: string;
  new_ring: string;
}

export type ProtocolEvent =
  RaceEventBody | ArrivalEventBody | PowerOnEventBody | ClockCheckEventBody | RingReplacedEventBody;

/** One row of GET /races/{race_id}/results. */
export interface ProtocolResult {
  ring: string;
  speed_m_per_min: number;
}
