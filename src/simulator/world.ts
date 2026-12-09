import type { ProtocolEvent } from '../shared/protocol';
import { Rng, seedFrom } from './rng';

/**
 * A deterministic model of the club: lofts, birds, timers, judges and owners.
 * It produces, race by race, the protocol events the app would receive, with every kind of
 * trouble the protocol allows, plus the ground truth to check the app against.
 *
 * No I/O and no wall clock in here: the same seed always produces the same season,
 * so the simulator can resume after a restart by replaying history in memory.
 */

const SECOND = 1_000;
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
/** What a timer's clock shows right after a power loss. */
const RESET_CLOCK = Date.UTC(2000, 0, 1);

/**
 * Every id the simulator invents starts with "sim-" / "SIM-". Real senders (or somebody's test
 * scenario) share the database with the simulator, and a clash of timer, race or ring ids
 * would make their events look like duplicates or link their birds to simulated ones.
 */
export const raceIdOf = (index: number) => `sim-race-${String(index).padStart(2, '0')}`;

export interface WorldConfig {
  seed: number;
  lofts: number;
  birdsPerLoft: number;
  /** midnight (UTC) of the first race day; races are a week apart */
  seasonStart: number;
}

/**
 * How many races are sent at once on a fresh start. The default seed below was picked against
 * this number: after these races the season already contains a loft caught moving its clock,
 * a result waiting for a clock check, a replaced ring and a bird "lost" to an unreported
 * replacement, so there is something to look at in the first minute
 * (pinned by test/simulator/world.test.ts).
 */
export const DEFAULT_BACKLOG_RACES = 4;

export const DEFAULT_WORLD: WorldConfig = {
  seed: 48,
  lofts: 5,
  birdsPerLoft: 7,
  seasonStart: Date.UTC(2026, 3, 4),
};

export interface Delivery {
  /** simulated moment the sender puts the event on the wire */
  sendAt: number;
  sender: string;
  body: ProtocolEvent;
}

/**
 * expected – a correct app must list the bird with this speed
 * absent   – a correct app must not list the bird
 * open     – depends on a clock nobody has checked or somebody moved; not asserted
 */
export type TruthOutcome = 'expected' | 'absent' | 'open';

export interface Truth {
  ring: string;
  loftId: string;
  outcome: TruthOutcome;
  speedMPerMin?: number;
  reason: string;
}

export interface RacePlan {
  index: number;
  raceId: string;
  releaseAt: number;
  windowStart: number;
  windowEnd: number;
  /** sorted by sendAt: the order the app receives them in */
  deliveries: Delivery[];
  truth: Truth[];
  /** what went wrong on this race day, for the log */
  story: string[];
}

interface Bird {
  /** ring the bird wears now */
  ring: string;
  /** ring the club has on file and enters the bird with */
  clubRing: string;
  speed: number;
  reliability: number;
  restless: number;
  gone: boolean;
  /** a replacement the owner has not reported: 'late' = will report before the next race */
  unreported: { oldRing: string; newRing: string; mode: 'late' | 'never' } | null;
}

interface Timer {
  timerId: string;
  seq: number;
  /** clock = real time + offsetMs */
  offsetMs: number;
  epoch: number;
  /** per epoch: did a judge check it, and was the clock tampered with at that check */
  epochs: Map<number, { checked: boolean; biased: boolean }>;
  /** how far the owner has moved the clock right now (0 = honest) */
  tamperMs: number;
}

interface Loft {
  loftId: string;
  offsetM: number;
  timer: Timer;
  birds: Bird[];
  cheats: boolean;
}

type Happening =
  | { at: number; kind: 'entry'; ring: string }
  | { at: number; kind: 'power_off' }
  | { at: number; kind: 'power_on' }
  | { at: number; kind: 'check' }
  | { at: number; kind: 'tamper'; shiftMs: number }
  | { at: number; kind: 'restore' };

interface RecordedEntry {
  ring: string;
  at: number;
  epoch: number;
  tampered: boolean;
}

export class World {
  private readonly lofts: Loft[] = [];
  private raceIndex = 0;
  private ringCounter = 0;

  constructor(private readonly config: WorldConfig = DEFAULT_WORLD) {
    const rng = new Rng(seedFrom(config.seed, 'world'));
    const cheater = rng.int(0, config.lofts - 1);
    for (let l = 0; l < config.lofts; l++) {
      const number = String(l + 1).padStart(2, '0');
      const loftQuality = rng.normal(0, 30);
      const birds: Bird[] = [];
      for (let b = 0; b < config.birdsPerLoft; b++) {
        const ring = this.newRing();
        birds.push({
          ring,
          clubRing: ring,
          speed: clamp(rng.normal(1250 + loftQuality, 70), 1000, 1500),
          reliability: rng.chance(0.15) ? 0.75 : 0.97,
          restless: rng.between(0.1, 0.5),
          gone: false,
          unreported: null,
        });
      }
      this.lofts.push({
        loftId: `sim-loft-${number}`,
        offsetM: Math.round(rng.between(-6_000, 6_000)),
        timer: {
          timerId: `sim-timer-${number}`,
          seq: 0,
          offsetMs: 0,
          epoch: 0,
          epochs: new Map([[0, { checked: true, biased: false }]]),
          tamperMs: 0,
        },
        birds,
        cheats: l === cheater,
      });
    }
  }

  get timerIds(): string[] {
    return this.lofts.map((l) => l.timer.timerId);
  }

  /** A judge's check of one timer outside any race (used in the off-season). */
  clockCheck(timerId: string, at: number): ProtocolEvent {
    const timer = this.lofts.find((l) => l.timer.timerId === timerId)!.timer;
    const info = timer.epochs.get(timer.epoch)!;
    if (!info.checked) Object.assign(info, { checked: true, biased: timer.tamperMs !== 0 });
    return {
      type: 'clock_check',
      timer_id: timerId,
      seq: ++timer.seq,
      clock: iso(at + timer.offsetMs),
      true_time: iso(at),
    };
  }

  nextRace(): RacePlan {
    const index = ++this.raceIndex;
    const rng = new Rng(seedFrom(this.config.seed, 'race', index));
    const raceId = raceIdOf(index);
    const releaseAt = this.config.seasonStart + (index - 1) * 7 * DAY + 6 * HOUR + rng.int(0, 90) * MIN;
    const windowStart = releaseAt - 12 * HOUR;
    const windowEnd = releaseAt + 14 * HOUR;
    const deliveries: Delivery[] = [];
    const story: string[] = [];

    this.reportAndReplaceRings(rng, windowStart, deliveries, story);

    // ── the race itself ──
    const baseM = rng.between(110_000, 320_000);
    const dayFactor = clamp(rng.normal(1, 0.06), 0.85, 1.15); // wind
    const distances: Record<string, number> = {};
    const entries: { ring: string; loft_id: string }[] = [];
    const entered = new Map<Bird, string>();
    for (const loft of this.lofts) {
      distances[loft.loftId] = Math.round(baseM + loft.offsetM);
      for (const bird of loft.birds) {
        if (bird.gone || !rng.chance(0.85)) continue;
        entries.push({ ring: bird.clubRing, loft_id: loft.loftId });
        entered.set(bird, bird.clubRing);
      }
    }
    const raceIsLate = rng.chance(0.1);
    if (raceIsLate) story.push('the race event was held up and reaches the app after the first birds are home');
    deliveries.push({
      sendAt: raceIsLate ? releaseAt + rng.between(80, 200) * MIN : releaseAt - rng.between(1, 10) * HOUR,
      sender: 'club',
      body: { type: 'race', race_id: raceId, release_at: iso(releaseAt), entries, distances_m: distances },
    });

    // ── what happens at each loft ──
    const truth: Truth[] = [];
    for (const loft of this.lofts) {
      const recorded = this.simulateLoft(loft, {
        rng,
        raceId,
        releaseAt,
        windowStart,
        windowEnd,
        distanceM: distances[loft.loftId]!,
        dayFactor,
        entered,
        deliveries,
        story,
      });
      for (const bird of loft.birds) {
        const entryRing = entered.get(bird);
        if (entryRing === undefined) continue;
        truth.push(this.truthFor(bird, entryRing, loft, recorded, releaseAt, distances[loft.loftId]!));
      }
    }

    deliveries.sort((a, b) => a.sendAt - b.sendAt);
    return { index, raceId, releaseAt, windowStart, windowEnd, deliveries, truth, story };
  }

  /** Owners report late replacements from last week; some birds lose a ring before this race. */
  private reportAndReplaceRings(rng: Rng, windowStart: number, deliveries: Delivery[], story: string[]): void {
    for (const loft of this.lofts) {
      for (const bird of loft.birds) {
        if (bird.gone) continue;
        if (bird.unreported?.mode === 'late') {
          const { oldRing, newRing } = bird.unreported;
          deliveries.push({
            sendAt: windowStart + rng.between(1, 30) * MIN,
            sender: `owner of ${loft.loftId}`,
            body: { type: 'ring_replaced', old_ring: oldRing, new_ring: newRing },
          });
          bird.unreported = null;
          story.push(`${loft.loftId}: owner reports last week's ring replacement ${oldRing} → ${newRing}`);
          continue;
        }
        if (bird.unreported !== null || !rng.chance(0.025)) continue;

        const oldRing = bird.ring;
        const newRing = this.newRing();
        bird.ring = newRing;
        const roll = rng.next();
        if (roll < 0.55) {
          deliveries.push({
            sendAt: windowStart + rng.between(1, 30) * MIN,
            sender: `owner of ${loft.loftId}`,
            body: { type: 'ring_replaced', old_ring: oldRing, new_ring: newRing },
          });
          if (rng.chance(0.5)) bird.clubRing = newRing; // the club updates its list only sometimes
          story.push(`${loft.loftId}: ring ${oldRing} replaced by ${newRing}, reported`);
        } else {
          const mode = roll < 0.85 ? 'late' : 'never';
          bird.unreported = { oldRing, newRing, mode };
          story.push(
            `${loft.loftId}: ring ${oldRing} replaced by ${newRing}, ${mode === 'late' ? 'owner will report next week' : 'owner forgot to report'}`,
          );
        }
      }
    }
  }

  private simulateLoft(
    loft: Loft,
    race: {
      rng: Rng;
      raceId: string;
      releaseAt: number;
      windowStart: number;
      windowEnd: number;
      distanceM: number;
      dayFactor: number;
      entered: ReadonlyMap<Bird, string>;
      deliveries: Delivery[];
      story: string[];
    },
  ): RecordedEntry[] {
    const { rng, releaseAt, windowStart, windowEnd, story } = race;
    const timer = loft.timer;
    const happenings: Happening[] = [];
    const anyTime = () => rng.between(windowStart, windowEnd - 10 * MIN);

    for (const bird of loft.birds) {
      if (bird.gone) continue;
      if (race.entered.has(bird)) {
        // sometimes a bird is clocked the evening before it is put in the basket
        if (rng.chance(0.2))
          happenings.push({ at: releaseAt - rng.between(2, 11) * HOUR, kind: 'entry', ring: bird.ring });
        if (!rng.chance(bird.reliability)) {
          bird.gone = rng.chance(0.25);
          story.push(`${loft.loftId}: ${bird.clubRing} did not come home${bird.gone ? ' and is lost for good' : ''}`);
          continue;
        }
        const speed = bird.speed * race.dayFactor * clamp(rng.normal(1, 0.03), 0.9, 1.1);
        let at = releaseAt + (race.distanceM / speed) * MIN;
        happenings.push({ at, kind: 'entry', ring: bird.ring });
        if (rng.chance(bird.restless)) {
          for (let repeat = rng.int(1, 2); repeat > 0; repeat--) {
            at += rng.between(4, 80) * MIN;
            happenings.push({ at, kind: 'entry', ring: bird.ring });
          }
        }
      } else if (rng.chance(0.5)) {
        // birds that stayed home walk in and out too
        for (let visit = rng.int(1, 2); visit > 0; visit--)
          happenings.push({ at: anyTime(), kind: 'entry', ring: bird.ring });
      }
    }
    if (rng.chance(0.15)) {
      happenings.push({ at: anyTime(), kind: 'entry', ring: `SIM-PL-25-${rng.int(1000, 9999)}` }); // a stray guest
    }

    if (rng.chance(0.2)) {
      const off = releaseAt + rng.between(-3, 6) * HOUR;
      const on = off + rng.between(2, 45) * MIN;
      happenings.push({ at: off, kind: 'power_off' }, { at: on, kind: 'power_on' });
      if (rng.chance(0.75)) {
        happenings.push({ at: Math.min(on + rng.between(40 * MIN, 9 * HOUR), windowEnd - 5 * MIN), kind: 'check' });
      } else {
        story.push(`${loft.loftId}: power loss and no judge came to check the clock`);
      }
    }
    const waitsForJudge = timer.epoch > 0 && !timer.epochs.get(timer.epoch)!.checked;
    if (waitsForJudge && rng.chance(0.6)) happenings.push({ at: anyTime(), kind: 'check' });
    if (rng.chance(0.12)) happenings.push({ at: anyTime(), kind: 'check' }); // spot check

    if (loft.cheats && rng.chance(0.6)) {
      const tamperAt = releaseAt + rng.between(15, 50) * MIN;
      happenings.push({ at: tamperAt, kind: 'tamper', shiftMs: -rng.int(3, 6) * MIN });
      happenings.push({ at: windowEnd - MIN, kind: 'restore' });
      if (rng.chance(0.5)) happenings.push({ at: tamperAt + rng.between(1.5, 5) * HOUR, kind: 'check' });
    }

    // ── play the day in real-time order; this is where seq numbers and clock values come from ──
    const recorded: RecordedEntry[] = [];
    const emitted: { at: number; body: ProtocolEvent }[] = [];
    let powered = true;
    for (const h of happenings.map((h) => ({ ...h, at: toSecond(h.at) })).sort((a, b) => a.at - b.at)) {
      switch (h.kind) {
        case 'power_off':
          powered = false;
          story.push(`${loft.loftId}: power went off at ${hhmm(h.at)}`);
          break;
        case 'power_on':
          powered = true;
          timer.epoch++;
          timer.epochs.set(timer.epoch, { checked: false, biased: false });
          timer.offsetMs = RESET_CLOCK - h.at;
          timer.tamperMs = 0;
          emitted.push({
            at: h.at,
            body: { type: 'power_on', timer_id: timer.timerId, seq: ++timer.seq, clock: iso(RESET_CLOCK) },
          });
          break;
        case 'tamper':
          if (!powered) break;
          timer.offsetMs += h.shiftMs;
          timer.tamperMs = h.shiftMs;
          story.push(`${loft.loftId}: the owner quietly set the clock back ${-h.shiftMs / MIN} min at ${hhmm(h.at)}`);
          break;
        case 'restore':
          timer.offsetMs -= timer.tamperMs;
          timer.tamperMs = 0;
          break;
        case 'check': {
          if (!powered) break;
          const info = timer.epochs.get(timer.epoch)!;
          if (!info.checked) Object.assign(info, { checked: true, biased: timer.tamperMs !== 0 });
          emitted.push({
            at: h.at,
            body: {
              type: 'clock_check',
              timer_id: timer.timerId,
              seq: ++timer.seq,
              clock: iso(h.at + timer.offsetMs),
              true_time: iso(h.at),
            },
          });
          break;
        }
        case 'entry':
          if (!powered) {
            story.push(`${loft.loftId}: ${h.ring} walked in at ${hhmm(h.at)} while the timer had no power`);
            break;
          }
          recorded.push({ ring: h.ring, at: h.at, epoch: timer.epoch, tampered: timer.tamperMs !== 0 });
          emitted.push({
            at: h.at,
            body: {
              type: 'arrival',
              timer_id: timer.timerId,
              seq: ++timer.seq,
              race_id: race.raceId,
              ring: h.ring,
              clock: iso(h.at + timer.offsetMs),
            },
          });
          break;
      }
    }

    // ── the network: delays reorder events, an offline timer sends a burst later, retries duplicate ──
    let offline: { from: number; to: number } | null = null;
    if (rng.chance(0.25)) {
      const from = rng.between(windowStart, windowEnd - 2 * HOUR);
      offline = { from, to: Math.min(from + rng.between(1, 5) * HOUR, windowEnd - MIN) };
      story.push(
        `${loft.loftId}: timer was offline ${hhmm(offline.from)}–${hhmm(offline.to)} and sent everything at once afterwards`,
      );
    }
    for (const event of emitted) {
      const held = offline !== null && event.at >= offline.from && event.at <= offline.to;
      const sendAt = Math.min(
        held ? offline!.to + rng.between(0, 20) * SECOND : event.at + rng.between(SECOND, 8 * MIN),
        windowEnd,
      );
      race.deliveries.push({ sendAt, sender: timer.timerId, body: event.body });
      if (rng.chance(0.1)) {
        race.deliveries.push({
          sendAt: Math.min(sendAt + rng.between(SECOND, 40 * MIN), windowEnd),
          sender: timer.timerId,
          body: event.body,
        });
      }
    }
    return recorded;
  }

  private truthFor(
    bird: Bird,
    entryRing: string,
    loft: Loft,
    recorded: readonly RecordedEntry[],
    releaseAt: number,
    distanceM: number,
  ): Truth {
    const base = { ring: entryRing, loftId: loft.loftId };
    if (bird.ring !== entryRing && bird.unreported !== null) {
      return { ...base, outcome: 'absent', reason: `wears ${bird.ring} now and the replacement is not reported` };
    }
    const own = recorded.filter((r) => r.ring === bird.ring).sort((a, b) => a.at - b.at);
    if (own.some((r) => !loft.timer.epochs.get(r.epoch)!.checked)) {
      return { ...base, outcome: 'open', reason: 'recorded on a clock no judge has checked since the power loss' };
    }
    if (own.some((r) => r.tampered || loft.timer.epochs.get(r.epoch)!.biased)) {
      return { ...base, outcome: 'open', reason: 'recorded on a clock the owner had moved' };
    }
    const first = own.find((r) => r.at > releaseAt);
    if (!first) return { ...base, outcome: 'absent', reason: 'no entry recorded after the release' };
    const minutes = (first.at - releaseAt) / MIN;
    return {
      ...base,
      outcome: 'expected',
      speedMPerMin: Math.round((distanceM / minutes) * 100) / 100,
      reason: `home at ${hhmm(first.at)}`,
    };
  }

  private newRing(): string {
    return `SIM-26-${String(++this.ringCounter).padStart(4, '0')}`;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function toSecond(ms: number): number {
  return Math.round(ms / SECOND) * SECOND;
}

function iso(ms: number): string {
  return new Date(toSecond(ms)).toISOString().replace('.000Z', 'Z');
}

function hhmm(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16);
}
