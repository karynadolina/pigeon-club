import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app';
import type { EventStore } from '../../src/server/store';
import type {
  BirdsResponse,
  LoftsResponse,
  OverviewResponse,
  RaceDetailResponse,
  RaceListItem,
  TimersResponse,
} from '../../src/shared/api';
import { freshApp, type TestApp } from './helpers';

const RACE = {
  type: 'race',
  race_id: 'R1',
  release_at: '2026-06-01T06:00:00Z',
  entries: [
    { ring: 'UA-26-0001', loft_id: 'L1' },
    { ring: 'UA-26-0002', loft_id: 'L1' },
  ],
  distances_m: { L1: 120000 },
};
const ARRIVAL = {
  type: 'arrival',
  timer_id: 'T1',
  seq: 1,
  race_id: 'R1',
  ring: 'UA-26-0001',
  clock: '2026-06-01T08:00:00Z',
};

describe('protocol over HTTP', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await freshApp();
  });
  afterEach(async () => {
    await t.close();
  });

  const api = async <T>(url: string) => (await t.app.inject({ method: 'GET', url })).json() as T;

  it('accepts events with 200 and returns results in the protocol shape', async () => {
    expect(await t.postEvent(RACE)).toEqual({ status: 200, body: { status: 'accepted' } });
    expect(await t.postEvent(ARRIVAL)).toEqual({ status: 200, body: { status: 'accepted' } });
    expect(await t.getResults('R1')).toEqual({
      status: 200,
      body: [{ ring: 'UA-26-0001', speed_m_per_min: 1000 }],
    });
  });

  it('returns an empty list while nobody has arrived, and 404 for a race it has never heard of', async () => {
    await t.postEvent(RACE);
    expect(await t.getResults('R1')).toEqual({ status: 200, body: [] });
    expect(await t.getResults('nope')).toEqual({ status: 404, body: { error: 'race_not_found' } });
  });

  it('treats a repeated event as already done', async () => {
    await t.postEvent(RACE);
    await t.postEvent(ARRIVAL);
    expect(await t.postEvent(ARRIVAL)).toEqual({ status: 200, body: { status: 'duplicate' } });
    expect(await t.postEvent(RACE)).toEqual({ status: 200, body: { status: 'duplicate' } });
    // same race again with keys in another order is still the same race
    const reordered = {
      distances_m: RACE.distances_m,
      entries: RACE.entries,
      release_at: RACE.release_at,
      race_id: 'R1',
      type: 'race',
    };
    expect((await t.postEvent(reordered)).body).toEqual({ status: 'duplicate' });
    expect((await t.getResults('R1')).body).toEqual([{ ring: 'UA-26-0001', speed_m_per_min: 1000 }]);
    expect((await api<OverviewResponse>('/api/overview')).ingest).toEqual({ accepted: 2, duplicate: 3, conflict: 0 });
  });

  it('keeps the first version when the same timer seq comes with different content, and reports it', async () => {
    await t.postEvent(RACE);
    await t.postEvent(ARRIVAL);
    const forged = { ...ARRIVAL, clock: '2026-06-01T07:30:00Z' };
    expect(await t.postEvent(forged)).toEqual({ status: 200, body: { status: 'conflict' } });
    expect(await t.postEvent(forged)).toEqual({ status: 200, body: { status: 'conflict' } });
    expect((await t.getResults('R1')).body).toEqual([{ ring: 'UA-26-0001', speed_m_per_min: 1000 }]);

    const [timer] = await api<TimersResponse>('/api/timers');
    expect(timer).toMatchObject({ timerId: 'T1', status: 'alert', anomalies: [{ type: 'seq_conflict', seq: 1 }] });
    const race = await api<RaceDetailResponse>('/api/races/R1');
    expect(race.entries[0]).toMatchObject({ ring: 'UA-26-0001', flags: ['timer_disputed'] });
    expect((await t.db.query('SELECT count(*)::int AS n FROM ingest_conflicts')).rows[0].n).toBe(1);
  });

  it('keeps the first version of a race that is sent again with different content', async () => {
    await t.postEvent(RACE);
    await t.postEvent(ARRIVAL);
    const changed = { ...RACE, distances_m: { L1: 240000 } };
    expect((await t.postEvent(changed)).body).toEqual({ status: 'conflict' });
    expect((await t.getResults('R1')).body).toEqual([{ ring: 'UA-26-0001', speed_m_per_min: 1000 }]);
  });

  it('accepts an arrival before its race is known and uses it once the race arrives', async () => {
    expect((await t.postEvent(ARRIVAL)).status).toBe(200);
    expect((await t.getResults('R1')).status).toBe(404);
    await t.postEvent(RACE);
    expect((await t.getResults('R1')).body).toEqual([{ ring: 'UA-26-0001', speed_m_per_min: 1000 }]);
  });

  it('rejects what it cannot interpret with 400 and a reason', async () => {
    const bad: unknown[] = [
      { type: 'arrival', timer_id: 'T1', seq: 1, race_id: 'R1', ring: 'X' }, // no clock
      { ...ARRIVAL, clock: 'yesterday at noon' },
      { ...ARRIVAL, seq: 1.5 },
      { ...ARRIVAL, ring: '' },
      { type: 'clock_check', timer_id: 'T1', seq: 2, clock: '2026-06-01T08:00:00Z' }, // no true_time
      { type: 'race', race_id: 'R9', release_at: '2026-06-01T06:00:00Z', entries: 'all of them', distances_m: {} },
      { type: 'coffee_break' },
      {},
      [ARRIVAL],
    ];
    for (const event of bad) {
      const response = await t.postEvent(event);
      expect(response.status, JSON.stringify(event)).toBe(400);
      expect(response.body).toMatchObject({ error: 'invalid_event' });
    }
    const notJson = await t.app.inject({
      method: 'POST',
      url: '/events',
      payload: '{"type": ',
      headers: { 'content-type': 'application/json' },
    });
    expect(notJson.statusCode).toBe(400);
    expect((await t.db.query('SELECT count(*)::int AS n FROM timer_events')).rows[0].n).toBe(0);
  });

  it('is forgiving about form: numeric ids, extra fields, time without "Z", missing content type', async () => {
    await t.postEvent({ ...RACE, race_id: 7, comment: 'weather: fine' });
    const arrival = JSON.stringify({ ...ARRIVAL, race_id: 7, seq: '1', clock: '2026-06-01T08:00:00', battery: 0.93 });
    const response = await t.app.inject({
      method: 'POST',
      url: '/events/',
      payload: arrival,
      headers: { 'content-type': 'text/plain' },
    });
    expect(response.statusCode).toBe(200);
    expect((await t.getResults('7')).body).toEqual([{ ring: 'UA-26-0001', speed_m_per_min: 1000 }]);
  });

  it('accepts an entry that names no race: it counts for no race but stays in the timer history', async () => {
    await t.postEvent(RACE);
    const { race_id: _none, ...withoutRace } = ARRIVAL;
    expect(await t.postEvent(withoutRace)).toEqual({ status: 200, body: { status: 'accepted' } });
    expect(await t.postEvent({ ...ARRIVAL, seq: 2, race_id: null })).toEqual({
      status: 200,
      body: { status: 'accepted' },
    });
    expect((await t.getResults('R1')).body).toEqual([]);
    expect(await api<TimersResponse>('/api/timers')).toMatchObject([{ timerId: 'T1', arrivalCount: 2 }]);
  });

  it('keeps everything across a restart', async () => {
    await t.postEvent(RACE);
    await t.postEvent(ARRIVAL);
    t = await t.restart();
    expect((await t.getResults('R1')).body).toEqual([{ ring: 'UA-26-0001', speed_m_per_min: 1000 }]);
    expect((await t.postEvent(ARRIVAL)).body).toEqual({ status: 'duplicate' });
  });

  it('does not count an entry into another loft when timers are named after lofts', async () => {
    const race = {
      type: 'race',
      race_id: 'HOME',
      release_at: '2026-06-01T06:00:00Z',
      entries: [
        { ring: 'A1', loft_id: 'loft-a' },
        { ring: 'B1', loft_id: 'loft-b' },
      ],
      distances_m: { 'loft-a': 120000, 'loft-b': 90000 },
    };
    await t.postEvent(race);
    const seen = (timer_id: string, seq: number, ring: string, clock: string) =>
      t.postEvent({ type: 'arrival', timer_id, seq, race_id: 'HOME', ring, clock });
    await seen('loft-b', 1, 'A1', '2026-06-01T07:00:00Z'); // A1 drops into loft B first
    await seen('loft-a', 1, 'A1', '2026-06-01T08:00:00Z'); // and is home an hour later
    await seen('loft-a', 2, 'B1', '2026-06-01T07:15:00Z'); // B1 was only ever seen in loft A
    expect((await t.getResults('HOME')).body).toEqual([{ ring: 'A1', speed_m_per_min: 1000 }]);
  });

  it('handles a reset clock that shows the year 0001', async () => {
    await t.postEvent(RACE);
    await t.postEvent({ type: 'power_on', timer_id: 'T1', seq: 1, clock: '0001-01-01T00:00:00Z' });
    await t.postEvent({ ...ARRIVAL, seq: 2, clock: '0001-01-01T00:30:00Z' });
    await t.postEvent({
      type: 'clock_check',
      timer_id: 'T1',
      seq: 3,
      clock: '0001-01-01T01:00:00Z',
      true_time: '2026-06-01T08:30:00Z',
    });
    expect((await t.getResults('R1')).body).toEqual([{ ring: 'UA-26-0001', speed_m_per_min: 1000 }]);
    t = await t.restart(); // the value read back from the database is the same
    expect((await t.getResults('R1')).body).toEqual([{ ring: 'UA-26-0001', speed_m_per_min: 1000 }]);
    expect((await t.postEvent({ ...ARRIVAL, seq: 2, clock: '0001-01-01T00:30:00Z' })).body).toEqual({
      status: 'duplicate',
    });
  });

  it('stores clock values far in the past exactly (a reset clock may show anything)', async () => {
    await t.postEvent(RACE);
    await t.postEvent({ type: 'power_on', timer_id: 'T1', seq: 1, clock: '1970-01-01T00:00:00Z' });
    await t.postEvent({ ...ARRIVAL, seq: 2, clock: '1970-01-01T00:30:00.250Z' });
    await t.postEvent({
      type: 'clock_check',
      timer_id: 'T1',
      seq: 3,
      clock: '1970-01-01T01:00:00Z',
      true_time: '2026-06-01T08:30:00Z',
    });
    // 00:30:00.250 on the clock was 08:00:00.250 → 120 000 m / 120.00417 min
    expect((await t.getResults('R1')).body).toEqual([{ ring: 'UA-26-0001', speed_m_per_min: 999.97 }]);
  });
});

describe('read API for the web UI', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await freshApp();
    await t.postEvent(RACE);
    await t.postEvent(ARRIVAL);
    await t.postEvent({ ...ARRIVAL, seq: 2, ring: 'UA-26-0777', clock: '2026-06-01T08:05:00Z' });
  });
  afterEach(async () => {
    await t.close();
  });

  const api = async <T>(url: string) => (await t.app.inject({ method: 'GET', url })).json() as T;

  it('lists races with counts and the winner', async () => {
    expect(await api<RaceListItem[]>('/api/races')).toMatchObject([
      {
        raceId: 'R1',
        settled: false,
        winner: { ring: 'UA-26-0001', speedMPerMin: 1000 },
        counts: { entered: 2, ranked: 1, notArrived: 1, unverified: 0, unknownArrivals: 1 },
      },
    ]);
  });

  it('explains every entry of a race', async () => {
    const race = await api<RaceDetailResponse>('/api/races/R1');
    expect(race.entries).toMatchObject([
      { ring: 'UA-26-0001', status: 'ranked', rank: 1, flightMs: 7_200_000, arrival: { timerId: 'T1', seq: 1 } },
      { ring: 'UA-26-0002', status: 'not_arrived', rank: null },
    ]);
    expect(race.unknownArrivals).toMatchObject([{ ring: 'UA-26-0777', reason: 'not_entered' }]);
    expect((await t.app.inject({ method: 'GET', url: '/api/races/nope' })).statusCode).toBe(404);
  });

  it('serves timers, birds and lofts as collections and as single resources', async () => {
    expect(await api<TimersResponse>('/api/timers')).toMatchObject([{ timerId: 'T1', status: 'ok', arrivalCount: 2 }]);
    expect(await api('/api/timers/T1')).toMatchObject({ timerId: 'T1', epochs: [{ index: 0, basis: 'initial' }] });

    expect((await api<BirdsResponse>('/api/birds')).map((b) => b.ring)).toEqual(['UA-26-0001', 'UA-26-0002']);
    expect(await api('/api/birds/UA-26-0001')).toMatchObject({
      ring: 'UA-26-0001',
      entered: 1,
      history: [{ raceId: 'R1', rank: 1 }],
    });

    expect(await api<LoftsResponse>('/api/lofts')).toMatchObject([{ loftId: 'L1', birds: 2 }]);

    for (const url of ['/api/timers/nope', '/api/birds/nope', '/api/nope']) {
      expect((await t.app.inject({ method: 'GET', url })).statusCode, url).toBe(404);
    }
  });

  it('finds a bird by a ring it used to wear', async () => {
    await t.postEvent({ type: 'ring_replaced', old_ring: 'UA-26-0001', new_ring: 'UA-26-0901' });
    expect(await api('/api/birds/UA-26-0901')).toMatchObject({
      ring: 'UA-26-0001',
      rings: ['UA-26-0001', 'UA-26-0901'],
    });
  });

  it('serves the overview and the health check', async () => {
    expect(await api<OverviewResponse>('/api/overview')).toMatchObject({
      races: 1,
      birds: 2,
      timers: 1,
      timersWithAlerts: 0,
    });
    expect((await t.app.inject({ method: 'GET', url: '/health' })).json()).toEqual({ status: 'ok' });
  });
});

describe('when the database has a bad moment', () => {
  it('tries again on the next request instead of remembering a failed read', async () => {
    let reads = 0;
    const flakyStore = {
      loadSnapshot: () =>
        ++reads === 1
          ? Promise.reject(new Error('the database is restarting'))
          : Promise.resolve({
              races: [{ raceId: 'R1', releaseAt: Date.UTC(2026, 5, 1, 6), entries: [], distancesM: {} }],
              timerEvents: [],
              replacements: [],
              seqConflicts: [],
            }),
    } as unknown as EventStore;
    const app = buildApp({ store: flakyStore });
    const results = () => app.inject({ method: 'GET', url: '/races/R1/results' });

    expect((await results()).statusCode).toBe(500);
    const second = await results(); // nothing new was stored in between
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual([]);
    expect((await results()).statusCode).toBe(200);
    expect(reads).toBe(2); // and a good read is kept
    await app.close();
  });
});
