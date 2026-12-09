import { describe, expect, it } from 'vitest';
import { buildClubView, type ClubSnapshot } from '../../src/domain/club';
import { toProtocolResults } from '../../src/domain/results';
import { parseEvent } from '../../src/server/validation';
import type { ProtocolEvent } from '../../src/shared/protocol';
import { DEFAULT_BACKLOG_RACES, DEFAULT_WORLD, type RacePlan, World } from '../../src/simulator/world';

/**
 * The simulator knows what really happened (it invented it); the domain only sees events.
 * Playing whole seasons through the domain and comparing with the simulator's ground truth
 * checks both against each other, with no HTTP and no database involved.
 */
function playSeason(seed: number, races: number) {
  const world = new World({ ...DEFAULT_WORLD, seed });
  const snapshot: ClubSnapshot = { races: [], timerEvents: [], replacements: [], seqConflicts: [] };
  const stored = new Map<string, string>(); // idempotency key → content, as the event store does it
  const plans: RacePlan[] = [];
  const problems: string[] = [];
  const outcomes = { expected: 0, absent: 0, open: 0 };
  let duplicates = 0;

  const ingest = (body: ProtocolEvent) => {
    const key =
      body.type === 'race'
        ? `race:${body.race_id}`
        : body.type === 'ring_replaced'
          ? `ring:${body.old_ring}>${body.new_ring}`
          : `timer:${body.timer_id}#${body.seq}`;
    const content = JSON.stringify(body);
    if (stored.has(key)) {
      if (stored.get(key) !== content) problems.push(`simulator sent two different events under ${key}`);
      duplicates++;
      return;
    }
    stored.set(key, content);
    const parsed = parseEvent(body);
    if (!parsed.ok) throw new Error(`simulator produced an invalid event: ${parsed.errors.join('; ')}`);
    if (parsed.event.type === 'race') snapshot.races.push(parsed.event.race);
    else if (parsed.event.type === 'timer') snapshot.timerEvents.push(parsed.event.event);
    else snapshot.replacements.push(parsed.event.replacement);
  };

  for (let i = 0; i < races; i++) {
    const plan = world.nextRace();
    plans.push(plan);
    for (const delivery of plan.deliveries) ingest(delivery.body);

    const race = buildClubView(snapshot).races.find((r) => r.raceId === plan.raceId)!;
    const speeds = new Map(toProtocolResults(race).map((row) => [row.ring, row.speed_m_per_min]));
    for (const truth of plan.truth) {
      outcomes[truth.outcome]++;
      const reported = speeds.get(truth.ring);
      if (truth.outcome === 'absent' && reported !== undefined) {
        problems.push(`${plan.raceId} ${truth.ring}: listed with ${reported}, should be absent (${truth.reason})`);
      }
      if (
        truth.outcome === 'expected' &&
        (reported === undefined || Math.abs(reported - truth.speedMPerMin!) > 0.011)
      ) {
        problems.push(
          `${plan.raceId} ${truth.ring}: got ${reported}, expected ${truth.speedMPerMin} (${truth.reason})`,
        );
      }
    }
  }
  return { plans, problems, outcomes, duplicates, snapshot, view: buildClubView(snapshot) };
}

describe('simulated seasons against the domain logic', () => {
  for (const seed of [DEFAULT_WORLD.seed, 2026, 1, 2, 3, 77, 4242]) {
    it(`seed ${seed}: after every race the results agree with what really happened`, () => {
      const { problems, outcomes } = playSeason(seed, 30);
      expect(problems).toEqual([]);
      expect(outcomes.expected).toBeGreaterThan(300);
    });
  }
});

describe('the default season', () => {
  it('has every kind of finding on screen right after the first races, as the README promises', () => {
    const { view } = playSeason(DEFAULT_WORLD.seed, DEFAULT_BACKLOG_RACES);
    const entries = view.races.flatMap((race) => race.entries);

    expect(view.timers.filter((t) => t.status === 'alert')).toHaveLength(1); // the loft that moves its clock
    expect(entries.some((e) => e.flags.includes('timer_disputed'))).toBe(true);
    expect(entries.some((e) => e.status === 'unverified')).toBe(true); // waits for a clock check
    expect(entries.some((e) => e.notes.includes('clock_corrected'))).toBe(true);
    expect(entries.some((e) => e.notes.includes('ring_replaced'))).toBe(true);
    expect(view.birds.some((b) => b.possibleNewRings.length > 0)).toBe(true); // "lost", really a new ring
  });
});

describe('the simulator itself', () => {
  it('produces the same season for the same seed, and a different one for another seed', () => {
    const deliveries = (seed: number) => {
      const world = new World({ ...DEFAULT_WORLD, seed });
      return JSON.stringify([1, 2, 3, 4, 5].map(() => world.nextRace().deliveries));
    };
    expect(deliveries(7)).toBe(deliveries(7));
    expect(deliveries(7)).not.toBe(deliveries(8));
  });

  it('exercises every kind of trouble the protocol allows', () => {
    const { plans, duplicates, outcomes, snapshot, view } = playSeason(DEFAULT_WORLD.seed, 30);
    const all = plans.flatMap((p) => p.deliveries);
    const count = (type: ProtocolEvent['type']) => all.filter((d) => d.body.type === type).length;

    expect(count('race')).toBe(30);
    expect(count('power_on')).toBeGreaterThan(5);
    expect(count('clock_check')).toBeGreaterThan(5);
    expect(count('ring_replaced')).toBeGreaterThan(2);
    expect(duplicates).toBeGreaterThan(30);
    expect(outcomes.absent).toBeGreaterThan(10);
    expect(outcomes.open).toBeGreaterThan(10);

    // events of one timer reach the app out of seq order
    const outOfOrder = plans.some((plan) => {
      const lastSeq = new Map<string, number>();
      return plan.deliveries.some((d) => {
        if (d.body.type === 'race' || d.body.type === 'ring_replaced') return false;
        const previous = lastSeq.get(d.body.timer_id) ?? -1;
        lastSeq.set(d.body.timer_id, Math.max(previous, d.body.seq));
        return d.body.seq < previous;
      });
    });
    expect(outOfOrder).toBe(true);

    // arrivals before the release, repeated entries, birds that were not entered
    const ignored = view.races.flatMap((r) => r.entries.map((e) => e.ignored));
    expect(ignored.some((i) => i.beforeRelease > 0)).toBe(true);
    expect(ignored.some((i) => i.repeats > 0)).toBe(true);
    expect(view.races.some((r) => r.unknownArrivals.length > 0)).toBe(true);
    // some race entry list arrives after arrivals of that race
    expect(plans.some((p) => p.deliveries.findIndex((d) => d.body.type === 'race') > 5)).toBe(true);
    // the loft that moves its clock gets caught by the audit
    expect(view.timers.filter((t) => t.status === 'alert')).toHaveLength(1);
    // seq grows by one per timer event: nothing skipped, nothing reused
    for (const timer of view.timers) expect(timer.lastSeq).toBe(timer.eventCount);
    expect(snapshot.races).toHaveLength(30);
  });
});
