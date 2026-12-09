// How the simulator's default seed was chosen.
//
//   npx tsx scripts/review/pick-seed.ts [first seed] [last seed]      default: 1 to 200
//
// The README promises that everything worth looking at is on screen right after
// `docker compose up`, that is, within the races the simulator sends at once. Most seeds do not
// give that: the loft that cheats may first be caught in race 12. This script plays the first
// races of every seed through the domain logic and prints the seeds where every kind of finding
// is already there. The chosen one is pinned by test/simulator/world.test.ts.
import { buildClubView, type ClubSnapshot } from '../../src/domain/club';
import { parseEvent } from '../../src/server/validation';
import { DEFAULT_BACKLOG_RACES, DEFAULT_WORLD, World } from '../../src/simulator/world';

const first = Number(process.argv[2] ?? 1);
const last = Number(process.argv[3] ?? 200);

function findingsOf(seed: number): Record<string, boolean> {
  const world = new World({ ...DEFAULT_WORLD, seed });
  const snapshot: ClubSnapshot = { races: [], timerEvents: [], replacements: [], seqConflicts: [] };
  const seen = new Set<string>();
  for (let i = 0; i < DEFAULT_BACKLOG_RACES; i++) {
    for (const { body } of world.nextRace().deliveries) {
      const text = JSON.stringify(body);
      if (seen.has(text)) continue; // a resend
      seen.add(text);
      const parsed = parseEvent(body);
      if (!parsed.ok) throw new Error(parsed.errors.join('; '));
      if (parsed.event.type === 'race') snapshot.races.push(parsed.event.race);
      else if (parsed.event.type === 'timer') snapshot.timerEvents.push(parsed.event.event);
      else snapshot.replacements.push(parsed.event.replacement);
    }
  }
  const view = buildClubView(snapshot);
  const entries = view.races.flatMap((race) => race.entries);
  return {
    'exactly one timer caught': view.timers.filter((t) => t.status === 'alert').length === 1,
    'a disputed result': entries.some((e) => e.flags.includes('timer_disputed')),
    'a result waiting for a clock check': entries.some((e) => e.status === 'unverified'),
    'a corrected clock': entries.some((e) => e.notes.includes('clock_corrected')),
    'a replaced ring': entries.some((e) => e.notes.includes('ring_replaced')),
    'a "lost" bird with a new ring': view.birds.some((b) => b.possibleNewRings.length > 0),
  };
}

const good: number[] = [];
for (let seed = first; seed <= last; seed++) {
  const findings = findingsOf(seed);
  if (Object.values(findings).every(Boolean)) good.push(seed);
  else if (seed === DEFAULT_WORLD.seed) console.log(`the default seed ${seed} lacks:`, findings);
}
console.log(
  `seeds ${first}..${last} that show everything within the first ${DEFAULT_BACKLOG_RACES} races: ${good.join(', ') || 'none'}`,
);
console.log(
  `default seed: ${DEFAULT_WORLD.seed} (${good.includes(DEFAULT_WORLD.seed) ? 'in the list' : 'NOT in the list'})`,
);
