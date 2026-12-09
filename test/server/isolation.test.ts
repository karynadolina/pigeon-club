import { describe, expect, it, vi } from 'vitest';
import type { ClubSnapshot } from '../../src/domain/club';
import { buildApp } from '../../src/server/app';
import type { EventStore } from '../../src/server/store';

// clubViewOf builds what the web UI shows: flags, the clock audit, the season table.
// Here it always fails, the way a bug in any of them would.
vi.mock('../../src/domain/club', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/domain/club')>()),
  clubViewOf: () => {
    throw new Error('a bug in the season table');
  },
}));

const snapshot: ClubSnapshot = {
  races: [
    {
      raceId: 'R1',
      releaseAt: Date.UTC(2026, 5, 1, 6),
      entries: [{ ring: 'A1', loftId: 'A' }],
      distancesM: { A: 120_000 },
    },
  ],
  timerEvents: [{ kind: 'arrival', timerId: 'T1', seq: 1, raceId: 'R1', ring: 'A1', clock: Date.UTC(2026, 5, 1, 8) }],
  replacements: [],
  seqConflicts: [],
};

describe('the official results stand on their own', () => {
  it('keeps answering GET /races/{id}/results when the view for the web UI cannot be built', async () => {
    const store = { loadSnapshot: () => Promise.resolve(snapshot) } as unknown as EventStore;
    const app = buildApp({ store });

    expect((await app.inject({ method: 'GET', url: '/api/races' })).statusCode).toBe(500);
    expect((await app.inject({ method: 'GET', url: '/api/birds' })).statusCode).toBe(500);

    const results = await app.inject({ method: 'GET', url: '/races/R1/results' });
    expect(results.statusCode).toBe(200);
    expect(results.json()).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect((await app.inject({ method: 'GET', url: '/races/nope/results' })).statusCode).toBe(404);
    await app.close();
  });
});
