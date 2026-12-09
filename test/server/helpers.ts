import type { FastifyInstance } from 'fastify';
import { type AppConfig, buildApp } from '../../src/server/app';
import { createDb, type Db, migrate } from '../../src/server/db';
import { EventStore } from '../../src/server/store';
import type { Transport } from '../scenarios/scenario';

const DATABASE_URL = process.env.DATABASE_URL;

export interface TestApp extends Transport {
  /** Unlike the Transport it also takes malformed events, to test rejection. */
  postEvent(event: unknown): Promise<{ status: number; body: unknown }>;
  app: FastifyInstance;
  db: Db;
  /** A second app instance on the same database: what a restart looks like. */
  restart(): Promise<TestApp>;
  close(): Promise<void>;
}

/** An app on an empty database. Needs a real Postgres: see README, "Checks". */
export async function freshApp(config: Partial<AppConfig> = {}): Promise<TestApp> {
  if (!DATABASE_URL) {
    throw new Error('DATABASE_URL is not set. Run the full suite with: docker compose --profile test run --rm tests');
  }
  const db = createDb(DATABASE_URL);
  await db.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public');
  await migrate(db);
  return wrap(db, config);
}

function wrap(db: Db, config: Partial<AppConfig>): TestApp {
  const app = buildApp({ store: new EventStore(db), ...config });
  // Tests act as an authorised sender unless they set their own headers.
  const headers = config.ingestToken ? { authorization: `Bearer ${config.ingestToken}` } : {};
  return {
    app,
    db,
    async postEvent(event: unknown) {
      const response = await app.inject({ method: 'POST', url: '/events', payload: event as object, headers });
      return { status: response.statusCode, body: safeJson(response.body) };
    },
    async getResults(raceId: string) {
      const response = await app.inject({ method: 'GET', url: `/races/${encodeURIComponent(raceId)}/results` });
      return { status: response.statusCode, body: safeJson(response.body) };
    },
    async restart() {
      await app.close();
      return wrap(db, config);
    },
    async close() {
      await app.close();
      await db.end();
    },
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
