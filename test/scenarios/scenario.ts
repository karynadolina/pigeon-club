import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProtocolEvent, ProtocolResult } from '../../src/shared/protocol';

/**
 * A scenario is what an external checker would do: send protocol events, then compare
 * GET /races/{id}/results with known answers. The same files are used by the automated
 * tests (in-process) and by scripts/run-scenario.ts (against a running app over HTTP).
 */
export interface ScenarioStep {
  note?: string;
  events: ProtocolEvent[];
  /** race_id → exact expected response body */
  expected: Record<string, ProtocolResult[]>;
}

export interface Scenario {
  name: string;
  description: string;
  steps: ScenarioStep[];
}

export interface Transport {
  postEvent(event: ProtocolEvent): Promise<{ status: number; body: unknown }>;
  getResults(raceId: string): Promise<{ status: number; body: unknown }>;
}

export interface Mismatch {
  scenario: string;
  step: number;
  message: string;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function loadScenarios(dir = HERE): Scenario[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as Scenario);
}

/** Sends the events of every step and compares the results. Returns what did not match. */
export async function runScenario(scenario: Scenario, transport: Transport): Promise<Mismatch[]> {
  const mismatches: Mismatch[] = [];
  for (const [index, step] of scenario.steps.entries()) {
    const fail = (message: string) => mismatches.push({ scenario: scenario.name, step: index + 1, message });
    for (const event of step.events) {
      const response = await transport.postEvent(event);
      if (response.status < 200 || response.status >= 300) {
        fail(`POST /events answered ${response.status} for ${JSON.stringify(event)}: ${JSON.stringify(response.body)}`);
      }
    }
    for (const [raceId, expected] of Object.entries(step.expected)) {
      const response = await transport.getResults(raceId);
      if (response.status !== 200) {
        fail(`GET /races/${raceId}/results answered ${response.status}`);
      } else if (JSON.stringify(response.body) !== JSON.stringify(expected)) {
        fail(
          `results of ${raceId} differ\n  expected: ${JSON.stringify(expected)}\n  received: ${JSON.stringify(response.body)}`,
        );
      }
    }
  }
  return mismatches;
}

/**
 * Renames every id in a scenario, so it can be sent to an app that already holds data
 * (for example the same scenario from an earlier run) without touching that data.
 */
export function withPrefix(scenario: Scenario, prefix: string): Scenario {
  const p = (id: string) => `${prefix}${id}`;
  const renameEvent = (event: ProtocolEvent): ProtocolEvent => {
    switch (event.type) {
      case 'race':
        return {
          ...event,
          race_id: p(event.race_id),
          entries: event.entries.map((e) => ({ ring: p(e.ring), loft_id: p(e.loft_id) })),
          distances_m: Object.fromEntries(Object.entries(event.distances_m).map(([loft, m]) => [p(loft), m])),
        };
      case 'arrival':
        return { ...event, timer_id: p(event.timer_id), race_id: p(event.race_id), ring: p(event.ring) };
      case 'power_on':
      case 'clock_check':
        return { ...event, timer_id: p(event.timer_id) };
      case 'ring_replaced':
        return { ...event, old_ring: p(event.old_ring), new_ring: p(event.new_ring) };
    }
  };
  return {
    ...scenario,
    steps: scenario.steps.map((step) => ({
      ...step,
      events: step.events.map(renameEvent),
      expected: Object.fromEntries(
        Object.entries(step.expected).map(([raceId, rows]) => [
          p(raceId),
          rows.map((row) => ({ ...row, ring: p(row.ring) })),
        ]),
      ),
    })),
  };
}
