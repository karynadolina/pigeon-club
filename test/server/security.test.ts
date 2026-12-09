import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app';
import type { EventStore } from '../../src/server/store';
import { MAX_ENTRIES, MAX_ID_LENGTH } from '../../src/server/validation';
import { freshApp, type TestApp } from './helpers';

/** One test per finding of the security review (docs/security.en.md). */

const RACE = {
  type: 'race',
  race_id: 'R1',
  release_at: '2026-06-01T06:00:00Z',
  entries: [{ ring: 'UA-26-0001', loft_id: 'L1' }],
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
const REPLACEMENT = { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' };

describe('security: requests from browsers on other sites', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await freshApp();
  });
  afterEach(async () => {
    await t.close();
  });

  const post = (headers: Record<string, string>) =>
    t.app.inject({ method: 'POST', url: '/events', payload: JSON.stringify(REPLACEMENT), headers });

  it('refuses a POST another site makes through a visitor’s browser', async () => {
    // "text/plain" is what makes this a request the browser sends without asking (no CORS preflight)
    const crossSite: Record<string, string>[] = [
      { 'content-type': 'text/plain', host: 'localhost:8080', origin: 'http://evil.example' },
      { 'content-type': 'text/plain', host: 'localhost:8080', 'sec-fetch-site': 'cross-site' },
      { 'content-type': 'text/plain', host: 'localhost:8080', origin: 'null' },
      { 'content-type': 'application/json', host: 'localhost:8080', origin: 'http://localhost:3000' },
    ];
    for (const headers of crossSite) {
      const response = await post(headers);
      expect(response.statusCode, JSON.stringify(headers)).toBe(403);
      expect(response.json()).toEqual({ error: 'cross_site_request_refused' });
    }
    expect((await t.db.query('SELECT count(*)::int AS n FROM ring_replacements')).rows[0].n).toBe(0);
  });

  it('still accepts devices and scripts, which send no Origin, and the app’s own origin', async () => {
    expect((await post({ 'content-type': 'application/json', host: 'localhost:8080' })).statusCode).toBe(200);
    // what Node's fetch sends: a fetch mode but no Origin and no Sec-Fetch-Site
    expect((await post({ 'content-type': 'application/json', 'sec-fetch-mode': 'cors' })).statusCode).toBe(200);
    const sameOrigin = {
      'content-type': 'application/json',
      host: 'club.local:8080',
      origin: 'http://club.local:8080',
    };
    expect((await post(sameOrigin)).statusCode).toBe(200);
    // a REST client installed as a browser extension is operated by the user, not by a web page
    const extension = { 'content-type': 'application/json', origin: 'chrome-extension://abcdefghijklmnop' };
    expect((await post(extension)).statusCode).toBe(200);
  });

  it('refuses a page on a domain of its own that was pointed at this machine (DNS rebinding)', async () => {
    // To the browser the attacker's page and the app are one site now: Origin and Host agree.
    const rebound = {
      'content-type': 'text/plain',
      host: 'pigeons.evil.example:8080',
      origin: 'http://pigeons.evil.example:8080',
    };
    const response = await post(rebound);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: 'host_not_allowed' });
    // old browsers send no Origin on a same-origin POST; the fetch metadata is enough to tell
    const withoutOrigin = {
      'content-type': 'text/plain',
      host: 'pigeons.evil.example',
      'sec-fetch-site': 'same-origin',
    };
    expect((await post(withoutOrigin)).statusCode).toBe(403);
    expect(
      (await post({ 'content-type': 'text/plain', host: 'localhost:8080', 'sec-fetch-site': 'same-site' })).statusCode,
    ).toBe(403);
    expect((await t.db.query('SELECT count(*)::int AS n FROM ring_replacements')).rows[0].n).toBe(0);
  });

  it('lets a browser change data through addresses that cannot be rebound, and through a name the club trusts', async () => {
    const sameOrigin = (host: string) => post({ 'content-type': 'application/json', host, origin: `http://${host}` });
    for (const host of [
      'localhost:8080',
      'LOCALHOST:8080',
      '127.0.0.1:8080',
      '[::1]:8080',
      '192.168.1.20:8080',
      'clubserver:8080', // a machine in the local network
      'pigeons.local',
      'host.docker.internal:8080',
    ]) {
      expect((await sameOrigin(host)).statusCode, host).toBe(200);
    }
    await t.close();
    t = await freshApp({ allowedHosts: [' Pigeons.Example.org ', ''] });
    expect((await sameOrigin('pigeons.example.org')).statusCode).toBe(200);
    expect((await sameOrigin('pigeons.example.org.')).statusCode).toBe(200);
    expect((await sameOrigin('other.example.org')).statusCode).toBe(403);
  });

  it('never applies the host rule to timers and scripts, whatever name they use', async () => {
    const script = { 'content-type': 'application/json', host: 'pigeons.example.org:8080' };
    expect((await post(script)).statusCode).toBe(200);
  });

  it('sends no CORS headers, so other sites cannot read the data either', async () => {
    const response = await t.app.inject({
      method: 'GET',
      url: '/api/races',
      headers: { origin: 'http://evil.example' },
    });
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('security: hostile input', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await freshApp();
  });
  afterEach(async () => {
    await t.close();
  });

  const storedEvents = async () =>
    (
      await t.db.query(
        'SELECT (SELECT count(*) FROM timer_events) + (SELECT count(*) FROM races) + (SELECT count(*) FROM ring_replacements) AS n',
      )
    ).rows[0].n;

  it('rejects ids with characters that cannot be stored or cannot be seen', async () => {
    const hostile: Record<string, string> = {
      'NUL byte (PostgreSQL cannot store it)': 'A\u0000B',
      'line break': 'A\nB',
      bell: 'x\u0007y',
      'right-to-left override (makes one ring look like another)': 'UA‮1000-62-AU',
      'zero-width space': 'UA-26​-0001',
      'lone surrogate (changes when stored)': 'A\ud800B',
      'line separator': 'A B',
    };
    for (const [what, ring] of Object.entries(hostile)) {
      for (const event of [
        { ...ARRIVAL, ring },
        { ...ARRIVAL, timer_id: ring },
        { ...RACE, entries: [{ ring, loft_id: 'L1' }] },
        { ...RACE, distances_m: { [ring]: 1 } },
        { type: 'ring_replaced', old_ring: 'A', new_ring: ring },
      ]) {
        const response = await t.postEvent(event);
        expect(response.status, `${what} in ${event.type}`).toBe(400);
      }
    }
    expect(await storedEvents()).toBe('0');
  });

  it('accepts ordinary ids in any script', async () => {
    for (const ring of ['UA-26-0001', 'ЗП 26/0001', 'Голуб №7', 'München_12', '鳩-001', 'A B']) {
      expect((await t.postEvent({ ...REPLACEMENT, new_ring: ring })).status, ring).toBe(200);
    }
  });

  it('bounds the size of everything it stores', async () => {
    const longId = 'r'.repeat(MAX_ID_LENGTH + 1);
    expect((await t.postEvent({ ...REPLACEMENT, new_ring: longId })).status).toBe(400);
    expect((await t.postEvent({ ...ARRIVAL, clock: `2026-06-01T08:00:00.${'0'.repeat(100)}Z` })).status).toBe(400);
    const tooMany = Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => ({ ring: `R${i}`, loft_id: 'L1' }));
    expect((await t.postEvent({ ...RACE, entries: tooMany })).status).toBe(400);

    const oversized = await t.app.inject({
      method: 'POST',
      url: '/events',
      payload: JSON.stringify({ ...REPLACEMENT, comment: 'x'.repeat(3 * 1024 * 1024) }),
      headers: { 'content-type': 'application/json' },
    });
    expect(oversized.statusCode).toBe(413);
    expect(await storedEvents()).toBe('0');
  });

  it('serves results for a race whose id is as long as allowed', async () => {
    const longest = 'я'.repeat(MAX_ID_LENGTH); // non-ASCII: nine characters each once percent-encoded
    await t.postEvent({ ...RACE, race_id: longest });
    await t.postEvent({ ...ARRIVAL, race_id: longest });
    expect(await t.getResults(longest)).toEqual({ status: 200, body: [{ ring: 'UA-26-0001', speed_m_per_min: 1000 }] });
  });

  it('is not disturbed by "__proto__" and "constructor" keys, whatever the content type', async () => {
    const poisoned = {
      ...RACE,
      entries: [
        { ring: 'UA-26-0001', loft_id: '__proto__' },
        { ring: 'UA-26-0002', loft_id: 'constructor' },
        { ring: 'UA-26-0003', loft_id: 'toString' },
      ],
    };
    // written as text, because a JavaScript object literal would not carry a real "__proto__" key
    const body = (raceId: string) =>
      JSON.stringify({ ...poisoned, race_id: raceId }).replace(
        '"distances_m":{"L1":120000}',
        '"distances_m":{"__proto__":5,"constructor":7},"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}',
      );
    for (const [raceId, contentType] of [
      ['P1', 'application/json'],
      ['P2', 'text/plain'],
    ] as const) {
      const response = await t.app.inject({
        method: 'POST',
        url: '/events',
        payload: body(raceId),
        headers: { 'content-type': contentType },
      });
      expect(response.statusCode, contentType).toBe(200);
      await t.postEvent({ ...ARRIVAL, race_id: raceId, seq: raceId === 'P1' ? 1 : 2 });
      // no loft has a usable distance, so nobody is ranked; the point is that nothing breaks
      expect(await t.getResults(raceId)).toEqual({ status: 200, body: [] });
      expect((await t.app.inject({ method: 'GET', url: `/api/races/${raceId}` })).statusCode).toBe(200);
    }
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('keeps only a bounded number of contradictory versions of one event', async () => {
    await t.postEvent(RACE);
    await t.postEvent(ARRIVAL);
    for (let minute = 10; minute < 40; minute++) {
      const response = await t.postEvent({ ...ARRIVAL, clock: `2026-06-01T09:${minute}:00Z` });
      expect(response.body).toEqual({ status: 'conflict' });
    }
    expect((await t.db.query('SELECT count(*)::int AS n FROM ingest_conflicts')).rows[0].n).toBe(20);
    expect((await t.getResults('R1')).body).toEqual([{ ring: 'UA-26-0001', speed_m_per_min: 1000 }]);
  });

  it('does not serve files from outside the web folder', async () => {
    for (const url of [
      '/..%2f..%2f..%2fetc/passwd',
      '/%2e%2e/%2e%2e/etc/passwd',
      '/assets/../../package.json',
      '/.env',
    ]) {
      const response = await t.app.inject({ method: 'GET', url });
      expect(response.body, url).not.toMatch(/root:|"dependencies"/);
    }
  });
});

describe('security: what the app says about itself', () => {
  it('sets security headers on pages and on API answers', async () => {
    const webDir = mkdtempSync(path.join(tmpdir(), 'pigeon-web-'));
    writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>test</title>');
    const t = await freshApp({ webDir });
    try {
      for (const url of ['/', '/season', '/api/races', '/races/nope/results', '/health']) {
        const { headers } = await t.app.inject({ method: 'GET', url });
        expect(headers['content-security-policy'], url).toBe(
          "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
            "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        );
        expect(headers['x-content-type-options'], url).toBe('nosniff');
        expect(headers['x-frame-options'], url).toBe('DENY');
        expect(headers['referrer-policy'], url).toBe('no-referrer');
      }
      expect((await t.app.inject({ method: 'GET', url: '/api/races' })).headers['cache-control']).toBe('no-store');
      expect((await t.app.inject({ method: 'GET', url: '/' })).headers['content-type']).toMatch(/^text\/html/);
    } finally {
      await t.close();
    }
  });

  it('serves the page only at the UI’s own addresses; any other unknown address is a 404, not a page', async () => {
    const webDir = mkdtempSync(path.join(tmpdir(), 'pigeon-web-'));
    writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>test</title>');
    const t = await freshApp({ webDir });
    try {
      for (const url of ['/', '/timers', '/season', '/races/R1']) {
        const response = await t.app.inject({ method: 'GET', url });
        expect(response.statusCode, url).toBe(200);
        expect(response.headers['content-type'], url).toMatch(/^text\/html/);
      }
      for (const url of [
        '/api',
        '/api/nope',
        '/events',
        '/race/R1/results',
        '/races',
        '/nope',
        '/races/R1/results/extra',
      ]) {
        const response = await t.app.inject({ method: 'GET', url });
        expect(response.statusCode, url).toBe(404);
        expect(response.json(), url).toEqual({ error: 'not_found' });
      }
    } finally {
      await t.close();
    }
  });

  it('answers an internal failure without detail and writes the detail to the log', async () => {
    const logged: string[] = [];
    const failingStore = {
      saveTimerEvent: () => Promise.reject(new Error('connection to 10.0.0.5:5432 refused, password "hunter2"')),
      loadSnapshot: () => Promise.reject(new Error('relation "races" does not exist')),
    } as unknown as EventStore;
    const app = buildApp({ store: failingStore, logger: true });
    app.log.error = ((details: { err?: Error }) =>
      void logged.push(details.err?.message ?? '')) as typeof app.log.error;
    // child loggers are created per request; route them to the same collector
    app.addHook('onRequest', async (request) => {
      request.log.error = app.log.error;
    });

    for (const request of [
      { method: 'POST' as const, url: '/events', payload: ARRIVAL },
      { method: 'GET' as const, url: '/races/R1/results' },
    ]) {
      const response = await app.inject(request);
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ error: 'internal_error' });
      expect(response.body).not.toMatch(/hunter2|10\.0\.0\.5|relation/);
    }
    expect(logged.join('\n')).toMatch(/hunter2/);
    expect(logged.join('\n')).toMatch(/relation "races"/);
    await app.close();
  });

  it('describes a malformed request without echoing internals', async () => {
    const t = await freshApp();
    try {
      const response = await t.app.inject({
        method: 'POST',
        url: '/events',
        payload: '{"type": ',
        headers: { 'content-type': 'application/json' },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: 'bad_request' });
      expect(response.body).not.toMatch(/at \w+ \(|node_modules/);
    } finally {
      await t.close();
    }
  });
});

describe('security: optional token for senders', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await freshApp({ ingestToken: 'club-secret' });
  });
  afterEach(async () => {
    await t.close();
  });

  const post = (authorization?: string) =>
    t.app.inject({
      method: 'POST',
      url: '/events',
      payload: REPLACEMENT,
      headers: authorization === undefined ? {} : { authorization },
    });

  it('refuses events without the token and accepts them with it', async () => {
    for (const wrong of [
      undefined,
      '',
      'Bearer',
      'Bearer wrong',
      'Basic club-secret',
      'club-secret',
      'Bearer club-secret ',
    ]) {
      const response = await post(wrong);
      expect(response.statusCode, String(wrong)).toBe(401);
      expect(response.headers['www-authenticate']).toBe('Bearer');
    }
    expect((await t.db.query('SELECT count(*)::int AS n FROM ring_replacements')).rows[0].n).toBe(0);
    expect((await post('Bearer club-secret')).statusCode).toBe(200);
  });

  it('leaves reading open: results are public in the protocol', async () => {
    await t.postEvent(RACE);
    await t.postEvent(ARRIVAL);
    expect(await t.getResults('R1')).toEqual({ status: 200, body: [{ ring: 'UA-26-0001', speed_m_per_min: 1000 }] });
    expect((await t.app.inject({ method: 'GET', url: '/api/races' })).statusCode).toBe(200);
  });
});
