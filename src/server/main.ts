import path from 'node:path';
import { DEFAULT_OPTIONS } from '../domain/club';
import { numberFromEnv } from '../shared/env';
import { buildApp } from './app';
import { createDb, migrate, waitForDb } from './db';
import { EventStore } from './store';

const port = numberFromEnv('PORT', 8080, { min: 1 });
const host = process.env.HOST ?? '0.0.0.0';
const databaseUrl = process.env.DATABASE_URL ?? 'postgres://pigeons:pigeons@localhost:5432/pigeons';
const webDir = process.env.WEB_DIR ?? path.resolve(process.cwd(), 'web/dist');

const db = createDb(databaseUrl);
await waitForDb(db);
const applied = await migrate(db);

const ingestToken = process.env.INGEST_TOKEN || undefined;
const allowedHosts = (process.env.ALLOWED_HOSTS ?? '').split(',');

const app = buildApp({
  store: new EventStore(db),
  webDir,
  ingestToken,
  allowedHosts,
  logger: true,
  options: {
    suspiciousSpeedMPerMin: numberFromEnv('SUSPICIOUS_SPEED_M_PER_MIN', DEFAULT_OPTIONS.suspiciousSpeedMPerMin),
    settleAfterMs: numberFromEnv('SETTLE_AFTER_HOURS', 24) * 60 * 60 * 1000,
  },
});
if (applied.length > 0) app.log.info({ applied }, 'migrations applied');
if (!ingestToken) {
  app.log.warn('INGEST_TOKEN is not set: anyone who can reach this port can send events (see docs/security.en.md)');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    await db.end();
    process.exit(0);
  });
}

await app.listen({ port, host });
