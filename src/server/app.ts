import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, LogController } from 'fastify';
import {
  buildClubCore,
  type ClubCore,
  type ClubOptions,
  type ClubView,
  clubViewOf,
  DEFAULT_OPTIONS,
  officialResult,
} from '../domain/club';
import { toProtocolResults } from '../domain/results';
import type { OverviewResponse, RaceListItem } from '../shared/api';
import type { ProtocolResult } from '../shared/protocol';
import { hardenApp, parseJsonBody } from './security';
import type { EventStore, IngestOutcome } from './store';
import { parseEvent } from './validation';

export interface AppConfig {
  store: EventStore;
  options?: ClubOptions;
  /** Folder with the built web UI; the API works without it. */
  webDir?: string;
  /** When set, POST /events requires `Authorization: Bearer <token>`. */
  ingestToken?: string;
  /** Public DNS names under which a browser may change data (see security.ts). */
  allowedHosts?: readonly string[];
  logger?: boolean;
}

export function buildApp({
  store,
  options = DEFAULT_OPTIONS,
  webDir,
  ingestToken,
  allowedHosts,
  logger = false,
}: AppConfig): FastifyInstance {
  const app = Fastify({
    logger,
    // one log line per request would drown everything: timers send a lot of small events
    logController: new LogController({ disableRequestLogging: true }),
    // A race with 20 000 entries is about 1 MB; nothing legitimate is bigger.
    bodyLimit: 2 * 1024 * 1024,
    // A client that opens a request and never finishes it is cut off.
    requestTimeout: 30_000,
    onProtoPoisoning: 'remove',
    onConstructorPoisoning: 'remove',
    // Ids may be up to 200 characters and appear percent-encoded in URLs; the router default is 100.
    routerOptions: { ignoreTrailingSlash: true, maxParamLength: 2000 },
  });
  hardenApp(app, { ingestToken, allowedHosts });
  const club = new ClubCache(store, options);

  // Timers are simple devices: accept JSON even when the Content-Type header is missing or wrong.
  app.removeContentTypeParser('text/plain');
  app.addContentTypeParser('*', { parseAs: 'string' }, (_request, body, done) => {
    try {
      done(null, parseJsonBody(body as string));
    } catch {
      done(Object.assign(new Error('body is not valid JSON'), { statusCode: 400 }));
    }
  });

  // ── protocol ──────────────────────────────────────────────────────────────

  app.post('/events', async (request, reply) => {
    const parsed = parseEvent(request.body);
    if (!parsed.ok) {
      request.log.warn({ errors: parsed.errors }, 'event rejected');
      return reply.code(400).send({ error: 'invalid_event', details: parsed.errors });
    }
    let outcome: IngestOutcome;
    switch (parsed.event.type) {
      case 'race':
        outcome = await store.saveRace(parsed.event.race);
        break;
      case 'timer':
        outcome = await store.saveTimerEvent(parsed.event.event);
        break;
      case 'ring_replaced':
        outcome = await store.saveRingReplacement(parsed.event.replacement);
        break;
    }
    if (outcome === 'conflict') {
      // The conflicting version itself is stored as evidence; the log only says where to look.
      request.log.warn({ type: parsed.event.type }, 'same key, different content: first version kept');
    }
    if (outcome !== 'duplicate') club.invalidate();
    // 2xx in every case: for the sender the event is dealt with and must not be retried.
    return reply.code(200).send({ status: outcome });
  });

  app.get<{ Params: { raceId: string } }>('/races/:raceId/results', async (request, reply) => {
    const results = await club.results(request.params.raceId);
    if (!results) return reply.code(404).send({ error: 'race_not_found' });
    return results;
  });

  // ── read API for the web UI: plain REST resources, GET only ───────────────

  app.get('/health', async () => {
    await store.ping();
    return { status: 'ok' };
  });

  app.get('/api/overview', async (): Promise<OverviewResponse> => {
    const [view, repeats] = await Promise.all([club.view(), store.repeatCounters()]);
    return {
      now: view.now,
      races: view.races.length,
      birds: view.birds.length,
      timers: view.timers.length,
      timersWithAlerts: view.timers.filter((t) => t.status === 'alert').length,
      timersWithWarnings: view.timers.filter((t) => t.status === 'warning').length,
      ingest: { accepted: view.storedEvents, ...repeats },
    };
  });

  app.get('/api/races', async (): Promise<RaceListItem[]> => {
    const view = await club.view();
    return view.races.map((race) => {
      const winner = race.entries.find((e) => e.rank === 1);
      return {
        raceId: race.raceId,
        releaseAt: race.releaseAt,
        settled: race.settled,
        counts: race.counts,
        winner: winner ? { ring: winner.ring, speedMPerMin: winner.speedMPerMin! } : null,
      };
    });
  });

  app.get<{ Params: { raceId: string } }>('/api/races/:raceId', async (request, reply) => {
    const race = (await club.view()).races.find((r) => r.raceId === request.params.raceId);
    if (!race) return reply.code(404).send({ error: 'race_not_found' });
    return race;
  });

  app.get('/api/timers', async () => (await club.view()).timers);

  app.get<{ Params: { timerId: string } }>('/api/timers/:timerId', async (request, reply) => {
    const timer = (await club.view()).timers.find((t) => t.timerId === request.params.timerId);
    if (!timer) return reply.code(404).send({ error: 'timer_not_found' });
    return timer;
  });

  app.get('/api/birds', async () => (await club.view()).birds);

  // A bird is found by any ring it has ever worn.
  app.get<{ Params: { ring: string } }>('/api/birds/:ring', async (request, reply) => {
    const bird = (await club.view()).birds.find((b) => b.rings.includes(request.params.ring));
    if (!bird) return reply.code(404).send({ error: 'bird_not_found' });
    return bird;
  });

  app.get('/api/lofts', async () => (await club.view()).lofts);

  // ── web UI ────────────────────────────────────────────────────────────────

  if (webDir && existsSync(webDir)) {
    app.register(fastifyStatic, { root: webDir });
    // The UI's own addresses all load the same page. Any other unknown address is a plain 404,
    // so a mistyped API path gets an error instead of a web page with status 200.
    for (const page of ['/races/:raceId', '/timers', '/season']) {
      app.get(page, (_request, reply) => reply.sendFile('index.html'));
    }
  }
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found' }));

  return app;
}

/**
 * What is derived from the events is rebuilt only after something new was stored.
 * One app instance serves the club, so an in-process version counter is enough;
 * with several instances this would become a version column or NOTIFY.
 *
 * Kept per load: the core, the official results of the races somebody asked for (computed from
 * the core alone, so they do not depend on the audit or the season table) and, built on demand,
 * the view for the web UI.
 *
 * At most one load runs and at most one waits for its turn, however many requests arrive while
 * events keep coming in. The waiting one starts when the running one is done and then reads
 * everything stored by that moment, so it serves every request that was waiting for it.
 */
interface Loaded {
  /** the version counter when the read of the database began: the read contains all of it */
  version: number;
  core: ClubCore;
  results: Map<string, ProtocolResult[]>;
  view?: { value: ClubView } | { failure: unknown };
}

class ClubCache {
  private version = 0;
  private latest: Loaded | null = null;
  private running: { version: number; load: Promise<Loaded> } | null = null;
  private waiting: Promise<Loaded> | null = null;

  constructor(
    private readonly store: EventStore,
    private readonly options: ClubOptions,
  ) {}

  invalidate(): void {
    this.version++;
  }

  /** The official results of one race, or null when the club has not heard of it. */
  async results(raceId: string): Promise<ProtocolResult[] | null> {
    const loaded = await this.upToDate();
    let rows = loaded.results.get(raceId);
    if (!rows) {
      const result = officialResult(loaded.core, raceId);
      // An unknown id is not remembered: a reader could invent millions of them.
      if (!result) return null;
      // A known one is: asking again must not cost a recomputation, or cheap requests
      // could keep the app busy.
      rows = toProtocolResults(result);
      loaded.results.set(raceId, rows);
    }
    return rows;
  }

  /** Everything the web UI shows. A fault in it stays here and does not reach results(). */
  async view(): Promise<ClubView> {
    const loaded = await this.upToDate();
    if (!loaded.view) {
      try {
        loaded.view = { value: clubViewOf(loaded.core, this.options) };
      } catch (failure) {
        loaded.view = { failure };
      }
    }
    if ('failure' in loaded.view) throw loaded.view.failure;
    return loaded.view.value;
  }

  /** A load that began after everything stored so far: what a request made now has to see. */
  private upToDate(): Promise<Loaded> {
    if (this.latest?.version === this.version) return Promise.resolve(this.latest);
    if (this.running?.version === this.version) return this.running.load;
    // Something was stored after the running load began (or nothing is loaded yet).
    // One more load is needed, and one is enough for everybody who is waiting.
    this.waiting ??= (this.running?.load ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => {
        this.waiting = null;
        return this.start();
      });
    return this.waiting;
  }

  private start(): Promise<Loaded> {
    const version = this.version;
    const load = this.store.loadSnapshot().then((snapshot): Loaded => {
      const loaded = { version, core: buildClubCore(snapshot), results: new Map<string, ProtocolResult[]>() };
      this.latest = loaded;
      return loaded;
    });
    const running = { version, load };
    this.running = running;
    // A failed read is not remembered: the next request starts a new one.
    const done = () => {
      if (this.running === running) this.running = null;
    };
    load.then(done, done);
    return load;
  }
}
