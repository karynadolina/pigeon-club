import type { ClockAnomaly, OffsetBasis, TimerTimeline } from './clock';
import type { EntryResult, EntryStatus } from './results';
import type { Ms, SeqConflict } from './types';

/**
 * The clock audit: which timers can be trusted, and which results lean on a clock that cannot.
 *
 * The audit explains and warns. It never removes a result or changes its time: what to do with
 * a disputed result is for the club to decide.
 */

/** timer_disputed: the clock of the counted entry is contested. suspicious_speed: too fast for a pigeon. */
export type EntryFlag = 'timer_disputed' | 'suspicious_speed';

/** A race entry with the audit's remarks on it. */
export interface EntryView extends EntryResult {
  flags: EntryFlag[];
}

export type Severity = 'alert' | 'warning';

export type TimerAnomaly = (
  ClockAnomaly | { type: 'seq_conflict'; epoch: number | null; seq: number; receivedAt: Ms }
) & { severity: Severity };

export interface EpochView {
  index: number;
  powerOnSeq: number | null;
  powerOnClock: Ms | null;
  firstSeq: number | null;
  lastSeq: number | null;
  eventCount: number;
  arrivalCount: number;
  checks: { seq: number; clock: Ms; trueTime: Ms; offsetMs: number }[];
  offsetMs: number | null;
  basis: OffsetBasis | null;
}

/** A race result that leans on this timer's clock in a way worth knowing about. */
export interface TimerResultRef {
  raceId: string;
  ring: string;
  status: EntryStatus;
  epoch: number;
  seq: number;
  reason: 'disputed' | 'unverified' | 'corrected';
}

export interface TimerView {
  timerId: string;
  status: 'ok' | Severity;
  eventCount: number;
  arrivalCount: number;
  lastSeq: number | null;
  epochs: EpochView[];
  anomalies: TimerAnomaly[];
  results: TimerResultRef[];
}

/** What the audit needs to know about a race. */
export interface AuditedRace {
  raceId: string;
  entries: readonly EntryView[];
}

/** Every finding per timer: what its own clock history shows, plus contradictory resends. */
export function collectAnomalies(
  timelines: ReadonlyMap<string, TimerTimeline>,
  conflicts: readonly SeqConflict[],
): Map<string, TimerAnomaly[]> {
  const result = new Map<string, TimerAnomaly[]>();
  for (const [timerId, timeline] of timelines) {
    result.set(
      timerId,
      timeline.anomalies.map((a) => ({ ...a, severity: a.type === 'unverified_epoch' ? 'warning' : 'alert' })),
    );
  }
  for (const conflict of conflicts) {
    const list = result.get(conflict.timerId) ?? [];
    list.push({
      type: 'seq_conflict',
      severity: 'alert',
      epoch: timelines.get(conflict.timerId)?.resolve(conflict.seq)?.epoch ?? null,
      seq: conflict.seq,
      receivedAt: conflict.receivedAt,
    });
    result.set(conflict.timerId, list);
  }
  return result;
}

/** "timerId#epoch" keys whose clock readings are contested by an alert. */
export function collectDisputedEpochs(anomaliesByTimer: ReadonlyMap<string, TimerAnomaly[]>): Set<string> {
  const disputed = new Set<string>();
  for (const [timerId, anomalies] of anomaliesByTimer) {
    for (const anomaly of anomalies) {
      if (anomaly.severity === 'alert' && anomaly.epoch !== null) disputed.add(`${timerId}#${anomaly.epoch}`);
    }
  }
  return disputed;
}

/** One view per timer: its stretches of clock, the findings, and the results that lean on it. */
export function buildTimerViews(
  timelines: ReadonlyMap<string, TimerTimeline>,
  anomaliesByTimer: ReadonlyMap<string, TimerAnomaly[]>,
  races: readonly AuditedRace[],
): TimerView[] {
  const resultsByTimer = new Map<string, TimerResultRef[]>();
  const add = (timerId: string, ref: TimerResultRef) => {
    const refs = resultsByTimer.get(timerId);
    if (refs) refs.push(ref);
    else resultsByTimer.set(timerId, [ref]);
  };
  for (const race of races) {
    for (const entry of race.entries) {
      const base = { raceId: race.raceId, ring: entry.ring, status: entry.status };
      if (entry.arrival && entry.flags.includes('timer_disputed')) {
        add(entry.arrival.timerId, {
          ...base,
          epoch: entry.arrival.time.epoch,
          seq: entry.arrival.seq,
          reason: 'disputed',
        });
      } else if (entry.arrival && entry.notes.includes('clock_corrected')) {
        add(entry.arrival.timerId, {
          ...base,
          epoch: entry.arrival.time.epoch,
          seq: entry.arrival.seq,
          reason: 'corrected',
        });
      }
      for (const arrival of entry.unverifiedArrivals) {
        add(arrival.timerId, { ...base, epoch: arrival.time.epoch, seq: arrival.seq, reason: 'unverified' });
      }
    }
  }

  const timerIds = new Set([...timelines.keys(), ...anomaliesByTimer.keys()]);
  return [...timerIds].sort().map((timerId): TimerView => {
    const timeline = timelines.get(timerId);
    const anomalies = anomaliesByTimer.get(timerId) ?? [];
    const epochs = (timeline?.epochs ?? []).map(toEpochView);
    return {
      timerId,
      status: anomalies.some((a) => a.severity === 'alert')
        ? 'alert'
        : anomalies.some((a) => a.severity === 'warning')
          ? 'warning'
          : 'ok',
      eventCount: epochs.reduce((sum, e) => sum + e.eventCount, 0),
      arrivalCount: epochs.reduce((sum, e) => sum + e.arrivalCount, 0),
      lastSeq: epochs.reduce<number | null>(
        (max, e) => (e.lastSeq === null ? max : Math.max(max ?? e.lastSeq, e.lastSeq)),
        null,
      ),
      epochs,
      anomalies,
      results: resultsByTimer.get(timerId) ?? [],
    };
  });
}

function toEpochView(epoch: TimerTimeline['epochs'][number]): EpochView {
  return {
    index: epoch.index,
    powerOnSeq: epoch.powerOn?.seq ?? null,
    powerOnClock: epoch.powerOn?.clock ?? null,
    firstSeq: epoch.events[0]?.seq ?? null,
    lastSeq: epoch.events[epoch.events.length - 1]?.seq ?? null,
    eventCount: epoch.events.length,
    arrivalCount: epoch.events.filter((e) => e.kind === 'arrival').length,
    checks: epoch.checks.map((c) => ({
      seq: c.seq,
      clock: c.clock,
      trueTime: c.trueTime,
      offsetMs: c.trueTime - c.clock,
    })),
    offsetMs: epoch.offsetMs,
    basis: epoch.basis,
  };
}

/** The audit's remarks on one result. They are shown next to it and never change it. */
export function flagEntry(
  entry: EntryResult,
  disputedEpochs: ReadonlySet<string>,
  suspiciousSpeedMPerMin: number,
): EntryFlag[] {
  const flags: EntryFlag[] = [];
  if (entry.arrival && disputedEpochs.has(`${entry.arrival.timerId}#${entry.arrival.time.epoch}`)) {
    flags.push('timer_disputed');
  }
  if (entry.speedMPerMin !== null && entry.speedMPerMin > suspiciousSpeedMPerMin) {
    flags.push('suspicious_speed');
  }
  return flags;
}
