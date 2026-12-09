/**
 * Domain model. Everything in src/domain is pure: no I/O, no clock, no database.
 * Times are milliseconds since the Unix epoch (UTC).
 */
export type Ms = number;

export interface RaceEntry {
  /** Ring number the bird was entered with. Results are reported under this number. */
  ring: string;
  loftId: string;
}

export interface Race {
  raceId: string;
  releaseAt: Ms;
  entries: RaceEntry[];
  /** loft_id → distance in metres from the release point. */
  distancesM: Record<string, number>;
}

interface TimerEventBase {
  timerId: string;
  /** Grows within one timer; (timerId, seq) identifies the event. */
  seq: number;
  /** Time shown by the timer's own clock when the event happened. */
  clock: Ms;
}

/** A bird walked into the loft. */
export interface ArrivalEvent extends TimerEventBase {
  kind: 'arrival';
  /** Ring number the timer read. */
  ring: string;
  /** Absent when the timer recorded an entry outside any race. */
  raceId?: string;
}

/** The power came back; the clock has been reset. */
export interface PowerOnEvent extends TimerEventBase {
  kind: 'power_on';
}

/** A judge compared the timer's clock with the real time. */
export interface ClockCheckEvent extends TimerEventBase {
  kind: 'clock_check';
  /** The time the judge says it really was. */
  trueTime: Ms;
}

export type TimerEvent = ArrivalEvent | PowerOnEvent | ClockCheckEvent;

export interface RingReplacement {
  oldRing: string;
  newRing: string;
}

/** The same (timer_id, seq) was received twice with different content. */
export interface SeqConflict {
  timerId: string;
  seq: number;
  receivedAt: Ms;
}
