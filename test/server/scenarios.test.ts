import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORLD, World } from '../../src/simulator/world';
import { shuffled } from '../domain/helpers';
import { loadScenarios, runScenario } from '../scenarios/scenario';
import { freshApp, type TestApp } from './helpers';

/**
 * The scenarios in test/scenarios play the role of an external checker:
 * protocol events in, GET /races/{id}/results compared with known answers.
 */
describe('failure scenarios over HTTP and Postgres', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await freshApp();
  });
  afterEach(async () => {
    await t.close();
  });

  const scenarios = loadScenarios();

  it('finds the scenario files', () => {
    expect(scenarios.length).toBeGreaterThanOrEqual(3);
  });

  for (const scenario of scenarios) {
    it(`${scenario.name}: results match the known answers at every step`, async () => {
      expect(await runScenario(scenario, t)).toEqual([]);
    });

    it(`${scenario.name}: final results survive any delivery order, duplicates and a restart`, async () => {
      const events = scenario.steps.flatMap((step) => step.events);
      const finalExpected = Object.assign({}, ...scenario.steps.map((step) => step.expected));
      for (const seed of [1, 2, 3]) {
        await t.close();
        t = await freshApp(); // empty database for every order
        for (const event of shuffled([...events, ...events], seed)) {
          expect((await t.postEvent(event)).status).toBe(200);
        }
        t = await t.restart();
        for (const [raceId, expected] of Object.entries(finalExpected)) {
          expect((await t.getResults(raceId)).body).toEqual(expected);
        }
      }
    });
  }

  it('gives the known answers on top of a simulated season: simulator ids never clash with real ones', async () => {
    // This is the situation of an external check against `docker compose up`: the simulator is feeding
    // the same database. Its ids all start with "sim-", so rings like UA-26-0001 stay untouched.
    const world = new World(DEFAULT_WORLD);
    for (let race = 0; race < 6; race++) {
      for (const delivery of world.nextRace().deliveries) {
        expect((await t.postEvent(delivery.body)).status).toBe(200);
      }
    }
    for (const scenario of scenarios) expect(await runScenario(scenario, t)).toEqual([]);
  });

  it('all scenarios can live in one database without disturbing each other', async () => {
    for (const scenario of scenarios) expect(await runScenario(scenario, t)).toEqual([]);
    // and the earlier ones still hold after the later ones were sent
    for (const scenario of scenarios) {
      const last = scenario.steps[scenario.steps.length - 1]!;
      for (const [raceId, expected] of Object.entries(last.expected)) {
        expect((await t.getResults(raceId)).body).toEqual(expected);
      }
    }
  });
});
