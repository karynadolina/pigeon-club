import { numberFromEnv } from '../shared/env';
import type { ProtocolEvent, ProtocolResult } from '../shared/protocol';
import { Rng, seedFrom } from './rng';
import { DEFAULT_BACKLOG_RACES, DEFAULT_WORLD, type RacePlan, raceIdOf, World } from './world';

/**
 * Timer simulator. Plays a season of the club against the app, using nothing but the
 * public protocol (POST /events, GET /races/{id}/results):
 *
 *  1. waits for the app, then finds out how much of the season the app already knows
 *     (asks for race results until it gets a 404) and continues from there;
 *  2. sends the first races at once (a backlog, like timers that were offline),
 *     the following ones paced so a race day takes about a minute;
 *  3. after every race compares the app's results with what really happened and logs it;
 *  4. when the season is over, a judge keeps checking a random timer now and then.
 */

const appUrl = (process.env.APP_URL ?? 'http://localhost:8080').replace(/\/$/, '');
/** Needed only when the app was started with INGEST_TOKEN. */
const ingestToken = process.env.INGEST_TOKEN;
const postHeaders: Record<string, string> = {
  'content-type': 'application/json',
  ...(ingestToken ? { authorization: `Bearer ${ingestToken}` } : {}),
};
const seed = numberFromEnv('SIM_SEED', DEFAULT_WORLD.seed);
const raceSeconds = numberFromEnv('SIM_RACE_SECONDS', 60);
const backlogRaces = numberFromEnv('SIM_BACKLOG_RACES', DEFAULT_BACKLOG_RACES);
const seasonRaces = numberFromEnv('SIM_SEASON_RACES', 30);
const offSeasonCheckSeconds = numberFromEnv('SIM_OFFSEASON_CHECK_SECONDS', 30, { min: 1 });
/** For automated checks: stop after the season, exit code 1 if any race differed from ground truth. */
const exitAfterSeason = process.env.SIM_EXIT_AFTER_SEASON === '1';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${message}`);

let sent = 0;
let retried = 0;
let racesWithDifferences = 0;

/** The protocol says: after an error or a timeout the sender repeats the request. */
async function send(event: ProtocolEvent): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(`${appUrl}/events`, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(5_000),
      });
      if (response.ok) {
        sent++;
        return;
      }
      if (response.status >= 400 && response.status < 500 && attempt >= 3) {
        log(`! app keeps rejecting an event (${response.status}), dropping it: ${JSON.stringify(event)}`);
        return;
      }
    } catch {
      // network error or timeout: fall through to the retry
    }
    retried++;
    await sleep(Math.min(500 * attempt, 5_000));
  }
}

async function getResults(raceId: string): Promise<{ status: number; rows: ProtocolResult[] }> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(`${appUrl}/races/${raceId}/results`, { signal: AbortSignal.timeout(5_000) });
      if (response.status === 404) return { status: 404, rows: [] };
      if (response.ok) return { status: 200, rows: (await response.json()) as ProtocolResult[] };
    } catch {
      // retry below
    }
    await sleep(Math.min(500 * attempt, 5_000));
  }
}

async function waitForApp(): Promise<void> {
  for (;;) {
    try {
      if ((await fetch(`${appUrl}/health`, { signal: AbortSignal.timeout(2_000) })).ok) return;
    } catch {
      // not up yet
    }
    await sleep(1_000);
  }
}

/** Index of the first race the app has never heard of. */
async function firstUnknownRace(): Promise<number> {
  for (let index = 1; ; index++) {
    if ((await getResults(raceIdOf(index))).status === 404) return index;
  }
}

async function play(plan: RacePlan, paced: boolean): Promise<void> {
  const startedAt = Date.now();
  const scale = (raceSeconds * 1_000) / (plan.windowEnd - plan.windowStart);
  for (const delivery of plan.deliveries) {
    if (paced) {
      const due = startedAt + (delivery.sendAt - plan.windowStart) * scale;
      if (due > Date.now()) await sleep(due - Date.now());
    }
    await send(delivery.body);
  }
}

async function compareWithTruth(plan: RacePlan): Promise<void> {
  const { rows } = await getResults(plan.raceId);
  const bySpeed = new Map(rows.map((row) => [row.ring, row.speed_m_per_min]));
  const problems: string[] = [];
  let matched = 0;
  let absent = 0;
  let open = 0;
  for (const truth of plan.truth) {
    const reported = bySpeed.get(truth.ring);
    if (truth.outcome === 'open') {
      open++;
    } else if (truth.outcome === 'absent') {
      if (reported === undefined) absent++;
      else problems.push(`${truth.ring} is listed with ${reported} but should be absent (${truth.reason})`);
    } else if (reported === undefined) {
      problems.push(`${truth.ring} is missing, expected ${truth.speedMPerMin} (${truth.reason})`);
    } else if (Math.abs(reported - truth.speedMPerMin!) > 0.011) {
      problems.push(`${truth.ring} has ${reported}, expected ${truth.speedMPerMin} (${truth.reason})`);
    } else {
      matched++;
    }
  }
  const sorted = rows.every((row, i) => i === 0 || rows[i - 1]!.speed_m_per_min >= row.speed_m_per_min);
  if (!sorted) problems.push('results are not sorted from the fastest');

  const summary = `${matched} speeds match what really happened, ${absent} birds correctly absent, ${open} depend on an unchecked or tampered clock`;
  if (problems.length === 0) log(`✓ ${plan.raceId}: ${summary}`);
  else {
    racesWithDifferences++;
    log(`✗ ${plan.raceId}: ${problems.length} difference(s) from ground truth; ${summary}`);
    for (const problem of problems) log(`    ${problem}`);
  }
}

async function main(): Promise<void> {
  log(`simulator: app ${appUrl}, seed ${seed}, ${seasonRaces} races, ${raceSeconds}s per race day`);
  await waitForApp();

  const world = new World({ ...DEFAULT_WORLD, seed });
  // Replay the last known race too: it may have been cut off by a shutdown, and repeating is harmless.
  const resumeFrom = Math.max(1, (await firstUnknownRace()) - 1);
  if (resumeFrom > 1) log(`app already knows ${resumeFrom} race(s); replaying race ${resumeFrom} and continuing`);

  let seasonEnd = DEFAULT_WORLD.seasonStart;
  for (let index = 1; index <= seasonRaces; index++) {
    const plan = world.nextRace();
    seasonEnd = plan.windowEnd;
    if (index < resumeFrom) continue; // rebuilds timer and bird state without sending anything

    const paced = index > Math.max(backlogRaces, resumeFrom);
    log(
      `▶ ${plan.raceId}: release ${new Date(plan.releaseAt).toISOString()}, ${plan.truth.length} birds, ${plan.deliveries.length} events${paced ? '' : ' (sent as a backlog)'}`,
    );
    for (const line of plan.story) log(`    ${line}`);
    await play(plan, paced);
    await compareWithTruth(plan);
  }

  log(
    `season finished: ${sent} events delivered, ${retried} retries, ${racesWithDifferences} race(s) differ from ground truth`,
  );
  if (exitAfterSeason) process.exit(racesWithDifferences === 0 ? 0 : 1);
  log(`off-season: a judge checks a random timer every ${offSeasonCheckSeconds}s`);
  // Deterministic like the season itself: after a restart the same checks are repeated (and ignored as duplicates).
  const rng = new Rng(seedFrom(seed, 'off-season'));
  for (let visit = 1; ; visit++) {
    await sleep(offSeasonCheckSeconds * 1_000);
    await send(world.clockCheck(rng.pick(world.timerIds), seasonEnd + visit * 12 * 3_600_000));
  }
}

// As the only process in its container the simulator would otherwise ignore the stop signal,
// and `docker compose down` would wait ten seconds before killing it.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(0));

await main();
