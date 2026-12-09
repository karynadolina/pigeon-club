import type { ClockCheckEvent, Ms, PowerOnEvent, TimerEvent } from './types';

/**
 * Turning a timer's clock readings into real time.
 *
 * Facts from the protocol this module relies on:
 *  - seq grows within one timer, so sorting by seq gives the order things really happened in,
 *    no matter in which order the events reached us;
 *  - the clock runs at the right speed, so inside one stretch without a power loss
 *    the difference "true time − clock" is a constant (the offset);
 *  - before the first power loss the clock is right (offset 0);
 *  - a power loss resets the clock, the timer then sends power_on;
 *  - a clock_check gives the offset for the stretch it belongs to.
 *
 * A stretch between two power losses is called an epoch here. Epoch 0 is the time before
 * the first power_on. An epoch after a power_on has a known offset only if a clock_check
 * with a seq inside that epoch exists; otherwise its events cannot be placed in real time.
 */

/** Two clock checks that differ by more than this are reported as inconsistent. */
export const CHECK_TOLERANCE_MS = 1_000;

export type OffsetBasis = 'initial' | 'clock_check';

export type ResolvedTime =
  | { kind: 'exact'; at: Ms; epoch: number; offsetMs: number; basis: OffsetBasis }
  | {
      kind: 'unverified';
      epoch: number;
      /** The event cannot have happened before this moment (null = no lower bound known). */
      notBefore: Ms | null;
      /** The event cannot have happened after this moment (null = no upper bound known). */
      notAfter: Ms | null;
    };

export interface Epoch {
  index: number;
  /** The power_on that started the epoch; null for epoch 0. */
  powerOn: PowerOnEvent | null;
  /** Every event of the epoch in seq order, power_on and clock checks included. */
  events: TimerEvent[];
  checks: ClockCheckEvent[];
  /** true time = clock + offsetMs. null when the epoch was never checked. */
  offsetMs: number | null;
  basis: OffsetBasis | null;
}

export type ClockAnomaly =
  /** A check before any reported power loss shows the clock was wrong. */
  | { type: 'initial_clock_mismatch'; epoch: number; seq: number; deviationMs: number }
  /** Two checks inside one epoch disagree: the clock was moved between them. */
  | { type: 'inconsistent_checks'; epoch: number; seq: number; referenceSeq: number; deviationMs: number }
  /** Inside one epoch a later event shows an earlier clock time. */
  | { type: 'clock_went_backwards'; epoch: number; seq: number; previousSeq: number; byMs: number }
  /** Arrivals were recorded in an epoch that has no clock check. */
  | { type: 'unverified_epoch'; epoch: number; arrivals: number };

export interface TimerTimeline {
  timerId: string;
  epochs: Epoch[];
  anomalies: ClockAnomaly[];
  /** Real time of the event with this seq, or undefined if the timer has no such event. */
  resolve(seq: number): ResolvedTime | undefined;
}

export function buildTimeline(timerId: string, events: readonly TimerEvent[]): TimerTimeline {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  const epochs = splitIntoEpochs(sorted);
  const resolved = new Map<number, ResolvedTime>();

  const bounds = neighbourBounds(epochs);
  epochs.forEach((epoch, i) => {
    if (epoch.offsetMs !== null && epoch.basis !== null) {
      for (const e of epoch.events) {
        resolved.set(e.seq, {
          kind: 'exact',
          at: e.clock + epoch.offsetMs,
          epoch: epoch.index,
          offsetMs: epoch.offsetMs,
          basis: epoch.basis,
        });
      }
      return;
    }
    const { lower, upper } = bounds[i]!;
    const first = epoch.events[0];
    const last = epoch.events[epoch.events.length - 1];
    for (const e of epoch.events) {
      // The clock runs at the right speed, so distances between events of one epoch are real.
      const sinceEpochStart = first ? Math.max(0, e.clock - first.clock) : 0;
      const untilEpochEnd = last ? Math.max(0, last.clock - e.clock) : 0;
      resolved.set(e.seq, {
        kind: 'unverified',
        epoch: epoch.index,
        notBefore: lower === null ? null : lower + sinceEpochStart,
        notAfter: upper === null ? null : upper - untilEpochEnd,
      });
    }
  });

  return {
    timerId,
    epochs,
    anomalies: findAnomalies(epochs),
    resolve: (seq) => resolved.get(seq),
  };
}

function splitIntoEpochs(sorted: readonly TimerEvent[]): Epoch[] {
  const epochs: Epoch[] = [{ index: 0, powerOn: null, events: [], checks: [], offsetMs: 0, basis: 'initial' }];
  for (const e of sorted) {
    if (e.kind === 'power_on') {
      epochs.push({ index: epochs.length, powerOn: e, events: [], checks: [], offsetMs: null, basis: null });
    }
    const current = epochs[epochs.length - 1]!;
    current.events.push(e);
    if (e.kind === 'clock_check') current.checks.push(e);
  }
  for (const epoch of epochs) {
    if (epoch.index === 0) continue; // the protocol says the clock is right before the first power loss
    const check = epoch.checks[0];
    if (check) {
      // First check wins; later checks that disagree are reported as anomalies.
      epoch.offsetMs = check.trueTime - check.clock;
      epoch.basis = 'clock_check';
    }
  }
  return epochs;
}

/**
 * For every epoch: the real time of the closest event with a known time before it and after it.
 * Events are ordered in real time by seq, so these two moments bound everything in between.
 * One pass in each direction, so a timer with thousands of unchecked epochs costs no more
 * than a timer with one.
 */
function neighbourBounds(epochs: readonly Epoch[]): { lower: Ms | null; upper: Ms | null }[] {
  const bounds = epochs.map(() => ({ lower: null as Ms | null, upper: null as Ms | null }));
  let lastKnown: Ms | null = null;
  for (let i = 0; i < epochs.length; i++) {
    bounds[i]!.lower = lastKnown;
    const epoch = epochs[i]!;
    const last = epoch.events[epoch.events.length - 1];
    if (epoch.offsetMs !== null && last) lastKnown = last.clock + epoch.offsetMs;
  }
  let nextKnown: Ms | null = null;
  for (let i = epochs.length - 1; i >= 0; i--) {
    bounds[i]!.upper = nextKnown;
    const epoch = epochs[i]!;
    const first = epoch.events[0];
    if (epoch.offsetMs !== null && first) nextKnown = first.clock + epoch.offsetMs;
  }
  return bounds;
}

function findAnomalies(epochs: readonly Epoch[]): ClockAnomaly[] {
  const anomalies: ClockAnomaly[] = [];
  for (const epoch of epochs) {
    if (epoch.index === 0) {
      for (const check of epoch.checks) {
        const deviationMs = check.trueTime - check.clock;
        if (Math.abs(deviationMs) > CHECK_TOLERANCE_MS) {
          anomalies.push({ type: 'initial_clock_mismatch', epoch: 0, seq: check.seq, deviationMs });
        }
      }
    } else if (epoch.offsetMs !== null) {
      const reference = epoch.checks[0]!;
      for (const check of epoch.checks.slice(1)) {
        const deviationMs = check.trueTime - check.clock - epoch.offsetMs;
        if (Math.abs(deviationMs) > CHECK_TOLERANCE_MS) {
          anomalies.push({
            type: 'inconsistent_checks',
            epoch: epoch.index,
            seq: check.seq,
            referenceSeq: reference.seq,
            deviationMs,
          });
        }
      }
    } else {
      const arrivals = epoch.events.filter((e) => e.kind === 'arrival').length;
      if (arrivals > 0) anomalies.push({ type: 'unverified_epoch', epoch: epoch.index, arrivals });
    }

    for (let i = 1; i < epoch.events.length; i++) {
      const previous = epoch.events[i - 1]!;
      const current = epoch.events[i]!;
      if (current.clock < previous.clock) {
        anomalies.push({
          type: 'clock_went_backwards',
          epoch: epoch.index,
          seq: current.seq,
          previousSeq: previous.seq,
          byMs: previous.clock - current.clock,
        });
      }
    }
  }
  return anomalies;
}
