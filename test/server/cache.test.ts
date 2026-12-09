import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClubSnapshot } from '../../src/domain/club';
import { buildApp } from '../../src/server/app';
import type { EventStore } from '../../src/server/store';

// Counts how often a race result is really computed.
const computed = vi.hoisted(() => ({ times: 0 }));
vi.mock('../../src/domain/club', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/domain/club')>();
  return {
    ...original,
    officialResult: (...args: Parameters<typeof original.officialResult>) => {
      computed.times++;
      return original.officialResult(...args);
    },
  };
});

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

describe('reading the official results is cheap', () => {
  let reads: number;
  const store = {
    loadSnapshot: () => {
      reads++;
      return Promise.resolve(snapshot);
    },
    saveRingReplacement: () => Promise.resolve('accepted'),
  } as unknown as EventStore;

  beforeEach(() => {
    reads = 0;
    computed.times = 0;
  });

  it('computes a race once and answers repeated requests from memory until something new is stored', async () => {
    const app = buildApp({ store });
    const results = (raceId = 'R1') => app.inject({ method: 'GET', url: `/races/${raceId}/results` });

    for (let i = 0; i < 5; i++) expect((await results()).json()).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
    expect({ reads, computed: computed.times }).toEqual({ reads: 1, computed: 1 });

    await app.inject({
      method: 'POST',
      url: '/events',
      payload: { type: 'ring_replaced', old_ring: 'X', new_ring: 'Y' },
    });
    expect((await results()).statusCode).toBe(200);
    expect({ reads, computed: computed.times }).toEqual({ reads: 2, computed: 2 });
    await app.close();
  });

  it('does not remember race ids nobody has heard of: a reader could invent millions', async () => {
    const app = buildApp({ store });
    for (let i = 0; i < 3; i++) {
      expect((await app.inject({ method: 'GET', url: `/races/invented-${i}/results` })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: '/races/invented/results' })).statusCode).toBe(404);
    }
    // looked up each time, kept nowhere
    expect({ reads, computed: computed.times }).toEqual({ reads: 1, computed: 6 });
    await app.close();
  });

  it('reads the database once more, not once per request, when requests pile up behind new events', async () => {
    let stored = 0;
    let databaseReads = 0;
    const slowStore = {
      saveRingReplacement: () => {
        stored++;
        return Promise.resolve('accepted');
      },
      // every stored event shows up as one more race, so a read tells how much it has seen
      loadSnapshot: async () => {
        databaseReads++;
        const races = Array.from({ length: stored }, (_, i) => ({
          raceId: `R${i + 1}`,
          releaseAt: Date.UTC(2026, 5, 1, 6),
          entries: [],
          distancesM: {},
        }));
        await new Promise((resolve) => setTimeout(resolve, 30)); // a slow database
        return { races, timerEvents: [], replacements: [], seqConflicts: [] };
      },
    } as unknown as EventStore;
    const app = buildApp({ store: slowStore });

    // 40 senders at once: each stores an event and then asks for results that exist only
    // if the read it is answered from began after its own event was stored.
    const answers = await Promise.all(
      Array.from({ length: 40 }, async (_, i) => {
        const payload = { type: 'ring_replaced', old_ring: `a${i}`, new_ring: `b${i}` };
        await app.inject({ method: 'POST', url: '/events', payload });
        return (await app.inject({ method: 'GET', url: `/races/R${stored}/results` })).statusCode;
      }),
    );
    expect(answers.filter((status) => status !== 200)).toEqual([]);
    expect(databaseReads).toBeLessThanOrEqual(3);
    await app.close();
  });
});
