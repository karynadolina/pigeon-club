import { createHash } from 'node:crypto';
import type { ClubSnapshot } from '../domain/club';
import type { Race, RingReplacement, TimerEvent } from '../domain/types';
import type { Db } from './db';

/**
 * accepted  – new event, stored
 * duplicate – the same event was already stored (retry); nothing changed
 * conflict  – the key exists with different content; the first version stays, this one is kept as evidence
 */
export type IngestOutcome = 'accepted' | 'duplicate' | 'conflict';

/**
 * Evidence of contradictory resends is kept, but not without limit: a sender repeating one key
 * with ever-changing content must not be able to fill the disk through this table.
 */
const MAX_CONFLICTS_PER_KEY = 20;

const iso = (ms: number) => new Date(ms).toISOString();

export class EventStore {
  constructor(private readonly db: Db) {}

  async saveTimerEvent(event: TimerEvent): Promise<IngestOutcome> {
    const inserted = await this.db.query(
      `INSERT INTO timer_events (timer_id, seq, kind, clock, race_id, ring, true_time)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (timer_id, seq) DO NOTHING`,
      [
        event.timerId,
        event.seq,
        event.kind,
        iso(event.clock),
        event.kind === 'arrival' ? (event.raceId ?? null) : null,
        event.kind === 'arrival' ? event.ring : null,
        event.kind === 'clock_check' ? iso(event.trueTime) : null,
      ],
    );
    if (inserted.rowCount === 1) return 'accepted';

    const stored = await this.db.query<TimerEventRow>(`${SELECT_TIMER_EVENTS} WHERE timer_id = $1 AND seq = $2`, [
      event.timerId,
      event.seq,
    ]);
    const existing = stored.rows[0] && toTimerEvent(stored.rows[0]);
    if (existing && fingerprint(existing) === fingerprint(event)) return this.count('duplicate');

    await this.db.query(
      `INSERT INTO ingest_conflicts (kind, timer_id, seq, incoming, fingerprint)
       SELECT 'timer_event', $1, $2, $3, $4
       WHERE (SELECT count(*) FROM ingest_conflicts WHERE kind = 'timer_event' AND timer_id = $1 AND seq = $2) < $5
       ON CONFLICT DO NOTHING`,
      [event.timerId, event.seq, JSON.stringify(event), fingerprint(event), MAX_CONFLICTS_PER_KEY],
    );
    return this.count('conflict');
  }

  async saveRace(race: Race): Promise<IngestOutcome> {
    const inserted = await this.db.query(
      `INSERT INTO races (race_id, release_at, entries, distances_m)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (race_id) DO NOTHING`,
      [race.raceId, iso(race.releaseAt), JSON.stringify(race.entries), JSON.stringify(race.distancesM)],
    );
    if (inserted.rowCount === 1) return 'accepted';

    const stored = await this.db.query<RaceRow>(`${SELECT_RACES} WHERE race_id = $1`, [race.raceId]);
    const existing = stored.rows[0] && toRace(stored.rows[0]);
    if (existing && fingerprint(existing) === fingerprint(race)) return this.count('duplicate');

    await this.db.query(
      `INSERT INTO ingest_conflicts (kind, race_id, incoming, fingerprint)
       SELECT 'race', $1, $2, $3
       WHERE (SELECT count(*) FROM ingest_conflicts WHERE kind = 'race' AND race_id = $1) < $4
       ON CONFLICT DO NOTHING`,
      [race.raceId, JSON.stringify(race), fingerprint(race), MAX_CONFLICTS_PER_KEY],
    );
    return this.count('conflict');
  }

  async saveRingReplacement(replacement: RingReplacement): Promise<IngestOutcome> {
    const inserted = await this.db.query(
      `INSERT INTO ring_replacements (old_ring, new_ring) VALUES ($1, $2)
       ON CONFLICT (old_ring, new_ring) DO NOTHING`,
      [replacement.oldRing, replacement.newRing],
    );
    return inserted.rowCount === 1 ? 'accepted' : this.count('duplicate');
  }

  /**
   * Everything needed to derive results, audit and season, read as one consistent picture:
   * a single read-only transaction, so an event stored halfway through cannot give a race
   * without an arrival that was accepted before it.
   */
  async loadSnapshot(): Promise<ClubSnapshot> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const races = await client.query<RaceRow>(SELECT_RACES);
      const timerEvents = await client.query<TimerEventRow>(SELECT_TIMER_EVENTS);
      const replacements = await client.query<{ old_ring: string; new_ring: string }>(
        'SELECT old_ring, new_ring FROM ring_replacements',
      );
      const conflicts = await client.query<{ timer_id: string; seq: string; received_ms: string }>(
        `SELECT timer_id, seq, ${epochMs('min(received_at)')} AS received_ms
         FROM ingest_conflicts WHERE kind = 'timer_event' GROUP BY timer_id, seq`,
      );
      await client.query('COMMIT');
      return {
        races: races.rows.map(toRace),
        timerEvents: timerEvents.rows.map(toTimerEvent),
        replacements: replacements.rows.map((r) => ({ oldRing: r.old_ring, newRing: r.new_ring })),
        seqConflicts: conflicts.rows.map((r) => ({
          timerId: r.timer_id,
          seq: Number(r.seq),
          receivedAt: Number(r.received_ms),
        })),
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * How often a repeat and a contradictory resend were received. They leave no row of their
   * own, so they are counted as they happen. Accepted events need no counter: they are the
   * rows themselves, and their number comes with every loaded snapshot.
   */
  async repeatCounters(): Promise<{ duplicate: number; conflict: number }> {
    const stored = await this.db.query<{ outcome: 'duplicate' | 'conflict'; count: string }>(
      'SELECT outcome, count FROM ingest_stats',
    );
    const counters = { duplicate: 0, conflict: 0 };
    for (const row of stored.rows) counters[row.outcome] = Number(row.count);
    return counters;
  }

  async ping(): Promise<void> {
    await this.db.query('SELECT 1');
  }

  private async count<T extends 'duplicate' | 'conflict'>(outcome: T): Promise<T> {
    await this.db.query(
      `INSERT INTO ingest_stats (outcome, count) VALUES ($1, 1)
       ON CONFLICT (outcome) DO UPDATE SET count = ingest_stats.count + 1`,
      [outcome],
    );
    return outcome;
  }
}

// Times leave the database as exact epoch milliseconds, so no driver date parsing is involved.
function epochMs(column: string): string {
  return `(extract(epoch FROM ${column}) * 1000)::bigint`;
}

const SELECT_RACES = `SELECT race_id, ${epochMs('release_at')} AS release_ms, entries, distances_m FROM races`;

const SELECT_TIMER_EVENTS = `SELECT timer_id, seq, kind, ${epochMs('clock')} AS clock_ms, race_id, ring,
  ${epochMs('true_time')} AS true_ms FROM timer_events`;

interface RaceRow {
  race_id: string;
  release_ms: string;
  entries: Race['entries'];
  distances_m: Race['distancesM'];
}

interface TimerEventRow {
  timer_id: string;
  seq: string;
  kind: TimerEvent['kind'];
  clock_ms: string;
  race_id: string | null;
  ring: string | null;
  true_ms: string | null;
}

function toRace(row: RaceRow): Race {
  return {
    raceId: row.race_id,
    releaseAt: Number(row.release_ms),
    entries: row.entries,
    distancesM: row.distances_m,
  };
}

function toTimerEvent(row: TimerEventRow): TimerEvent {
  const base = { timerId: row.timer_id, seq: Number(row.seq), clock: Number(row.clock_ms) };
  switch (row.kind) {
    case 'arrival': {
      const arrival: TimerEvent = { ...base, kind: 'arrival', ring: required(row.ring, 'ring') };
      if (row.race_id !== null) arrival.raceId = row.race_id;
      return arrival;
    }
    case 'power_on':
      return { ...base, kind: 'power_on' };
    case 'clock_check':
      return { ...base, kind: 'clock_check', trueTime: Number(required(row.true_ms, 'true_time')) };
  }
}

/** The table's CHECK constraints guarantee these columns for their kind of event. */
function required<T>(value: T | null, column: string): T {
  if (value === null) throw new Error(`timer_events.${column} is NULL where the schema forbids it`);
  return value;
}

/** Content hash that ignores key order, to tell a retry from a different event under the same key. */
function fingerprint(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
