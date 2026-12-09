import { z } from 'zod';
import type { ArrivalEvent, Race, RingReplacement, TimerEvent } from '../domain/types';

/**
 * Validation of incoming events. Strict about meaning, forgiving about form:
 * ids may come as numbers, unknown fields are ignored. Anything we cannot interpret
 * safely is rejected with 400, so a broken sender is noticed instead of silently skewing results.
 *
 * Everything accepted here is stored and later shown to people, so this is also where
 * hostile input is stopped: sizes are bounded and ids cannot carry invisible characters.
 */

/** Longest id (race, timer, loft, ring) that is accepted. Real ones are a dozen characters. */
export const MAX_ID_LENGTH = 200;
export const MAX_ENTRIES = 20_000;
export const MAX_LOFTS = 5_000;
const MAX_REPORTED_PROBLEMS = 10;
const MAX_PROBLEM_LENGTH = 300;

/**
 * Characters an id must not contain:
 *  - control characters, NUL among them: PostgreSQL cannot store NUL in text at all;
 *  - format characters such as right-to-left overrides and zero-width joiners, which make one
 *    ring number look like another on screen;
 *  - lone surrogates (broken UTF-16), which change when stored, so a retry would no longer match;
 *  - line and paragraph separators.
 */
const UNSAFE_IN_ID = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

const ISO_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/i;

/**
 * ISO 8601 → epoch ms. A value without a zone is read as UTC, as the protocol promises.
 *
 * Parsed by hand instead of Date.parse, for two reasons:
 *  - Date.parse quietly turns 30 February into 2 March; an impossible date must be an error;
 *  - a reset clock can show anything, 0001-01-01 included, and years below 100 are where
 *    JavaScript's date helpers start guessing a century.
 * Fractions beyond milliseconds are cut off. Years 0001 to 9999 are accepted, which is also
 * the range PostgreSQL and toISOString agree on.
 */
export function parseInstant(text: string): number | null {
  const match = ISO_INSTANT.exec(text);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = [1, 2, 3, 4, 5, 6].map((i) => Number(match[i] ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const millisecond = Number((match[7] ?? '').slice(0, 3).padEnd(3, '0'));
  if (year < 1 || hour > 23 || minute > 59 || second > 59) return null;

  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day); // takes the year literally, also below 100
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  date.setUTCHours(hour, minute, second, millisecond);

  const zone = match[8]?.toUpperCase() ?? 'Z';
  if (zone === 'Z') return date.getTime();
  const digits = zone.slice(1).replace(':', '').padEnd(4, '0');
  const offsetMinutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2));
  if (Number(digits.slice(0, 2)) > 23 || Number(digits.slice(2)) > 59) return null;
  const ms = date.getTime() - (zone.startsWith('-') ? -1 : 1) * offsetMinutes * 60_000;
  return new Date(ms).getUTCFullYear() < 1 || new Date(ms).getUTCFullYear() > 9999 ? null : ms;
}

const idText = z
  .string()
  .min(1)
  .max(MAX_ID_LENGTH)
  .refine((text) => !UNSAFE_IN_ID.test(text), 'must not contain control or invisible characters');

const id = z.union([idText, z.number()]).transform(String);

const instant = z
  .string()
  .max(40)
  .transform((text, ctx) => {
    const ms = parseInstant(text);
    if (ms === null) {
      ctx.addIssue({ code: 'custom', message: 'expected an ISO 8601 UTC time like 2026-06-01T07:12:30Z' });
      return z.NEVER;
    }
    return ms;
  });

const seq = z
  .union([
    z.number(),
    z
      .string()
      .max(20)
      .regex(/^-?\d+$/)
      .transform(Number),
  ])
  .refine(Number.isSafeInteger, 'expected an integer');

const metres = z
  .union([
    z.number(),
    z
      .string()
      .max(40)
      .regex(/^-?\d+(\.\d+)?$/)
      .transform(Number),
  ])
  .refine(Number.isFinite, 'expected a number of metres');

const raceEvent = z.object({
  type: z.literal('race'),
  race_id: id,
  release_at: instant,
  entries: z.array(z.object({ ring: id, loft_id: id })).max(MAX_ENTRIES),
  distances_m: z
    .record(idText, metres)
    .refine((distances) => Object.keys(distances).length <= MAX_LOFTS, `at most ${MAX_LOFTS} lofts`),
});

const arrivalEvent = z.object({
  type: z.literal('arrival'),
  timer_id: id,
  seq,
  // The timer records every entry, also outside any race. An entry without a race id counts for
  // no race, but it is still part of the timer's clock history, so it is accepted, not rejected.
  race_id: id.nullish(),
  ring: id,
  clock: instant,
});

const powerOnEvent = z.object({
  type: z.literal('power_on'),
  timer_id: id,
  seq,
  clock: instant,
});

const clockCheckEvent = z.object({
  type: z.literal('clock_check'),
  timer_id: id,
  seq,
  clock: instant,
  true_time: instant,
});

const ringReplacedEvent = z.object({
  type: z.literal('ring_replaced'),
  old_ring: id,
  new_ring: id,
});

const anyEvent = z.discriminatedUnion('type', [
  raceEvent,
  arrivalEvent,
  powerOnEvent,
  clockCheckEvent,
  ringReplacedEvent,
]);

export type IncomingEvent =
  | { type: 'race'; race: Race }
  | { type: 'timer'; event: TimerEvent }
  | { type: 'ring_replaced'; replacement: RingReplacement };

export type ParseResult = { ok: true; event: IncomingEvent } | { ok: false; errors: string[] };

export function parseEvent(body: unknown): ParseResult {
  const parsed = anyEvent.safeParse(body);
  if (!parsed.success) {
    // Field names can come from the request (loft ids are keys), so what is echoed back and
    // logged is bounded: the first few problems, each cut to a readable length.
    return {
      ok: false,
      errors: parsed.error.issues
        .slice(0, MAX_REPORTED_PROBLEMS)
        .map((issue) => `${issue.path.join('.') || 'event'}: ${issue.message}`.slice(0, MAX_PROBLEM_LENGTH)),
    };
  }
  const e = parsed.data;
  switch (e.type) {
    case 'race':
      return {
        ok: true,
        event: {
          type: 'race',
          race: {
            raceId: e.race_id,
            releaseAt: e.release_at,
            entries: e.entries.map((entry) => ({ ring: entry.ring, loftId: entry.loft_id })),
            distancesM: e.distances_m,
          },
        },
      };
    case 'arrival': {
      const event: ArrivalEvent = { kind: 'arrival', timerId: e.timer_id, seq: e.seq, clock: e.clock, ring: e.ring };
      if (e.race_id != null) event.raceId = e.race_id;
      return { ok: true, event: { type: 'timer', event } };
    }
    case 'power_on':
      return {
        ok: true,
        event: { type: 'timer', event: { kind: 'power_on', timerId: e.timer_id, seq: e.seq, clock: e.clock } },
      };
    case 'clock_check':
      return {
        ok: true,
        event: {
          type: 'timer',
          event: { kind: 'clock_check', timerId: e.timer_id, seq: e.seq, clock: e.clock, trueTime: e.true_time },
        },
      };
    case 'ring_replaced':
      return {
        ok: true,
        event: { type: 'ring_replaced', replacement: { oldRing: e.old_ring, newRing: e.new_ring } },
      };
  }
}
