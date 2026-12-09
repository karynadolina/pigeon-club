/**
 * Plays the failure scenarios from test/scenarios against a running app over HTTP,
 * the way an external checker would, and compares the results with the known answers.
 *
 *   npm run scenario -- --url http://localhost:8080
 *   npm run scenario -- --url http://localhost:8080 --prefix demo-      # ids get a prefix
 *   npm run scenario -- --url http://localhost:8080 --prefix demo- --verify-only
 *
 * Without --prefix every run uses a fresh random prefix, so the scenarios can be sent to an
 * app that already holds data. --verify-only sends nothing and checks only the final results:
 * that is how the smoke test proves data survives `docker compose down` and `up`.
 */
import type { ProtocolEvent } from '../src/shared/protocol';
import { loadScenarios, runScenario, type Scenario, type Transport, withPrefix } from '../test/scenarios/scenario';

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};
const baseUrl = (option('url') ?? process.env.APP_URL ?? 'http://localhost:8080').replace(/\/$/, '');
const prefix = option('prefix') ?? `check-${Date.now().toString(36)}-`;
const verifyOnly = args.includes('--verify-only');
/** Needed only when the app was started with INGEST_TOKEN. */
const ingestToken = process.env.INGEST_TOKEN;

const transport: Transport = {
  async postEvent(event: ProtocolEvent) {
    const response = await fetch(`${baseUrl}/events`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(ingestToken ? { authorization: `Bearer ${ingestToken}` } : {}),
      },
      body: JSON.stringify(event),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  },
  async getResults(raceId: string) {
    const response = await fetch(`${baseUrl}/races/${encodeURIComponent(raceId)}/results`);
    return { status: response.status, body: await response.json().catch(() => null) };
  },
};

/** Only the last step's expectations and no events. */
function finalStateOnly(scenario: Scenario): Scenario {
  const expected = Object.assign({}, ...scenario.steps.map((step) => step.expected));
  return { ...scenario, steps: [{ events: [], expected }] };
}

let failed = 0;
console.log(`${verifyOnly ? 'Verifying' : 'Playing'} scenarios against ${baseUrl} (id prefix "${prefix}")`);
for (const original of loadScenarios()) {
  const scenario = withPrefix(verifyOnly ? finalStateOnly(original) : original, prefix);
  const mismatches = await runScenario(scenario, transport);
  const events = scenario.steps.reduce((total, step) => total + step.events.length, 0);
  if (mismatches.length === 0) {
    console.log(`  ✓ ${original.name} (${events} events, ${scenario.steps.length} step(s))`);
  } else {
    failed++;
    console.log(`  ✗ ${original.name}`);
    for (const m of mismatches) console.log(`      step ${m.step}: ${m.message}`);
  }
}
console.log(failed === 0 ? 'All scenarios match the known answers.' : `${failed} scenario(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
