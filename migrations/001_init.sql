-- An accepted event is stored once and never updated or deleted.
-- Everything the club sees (results, audit, season) is derived from these tables on read.

CREATE TABLE races (
  race_id      text        PRIMARY KEY,
  release_at   timestamptz NOT NULL,
  entries      jsonb       NOT NULL,   -- [{ "ring": "...", "loftId": "..." }]
  distances_m  jsonb       NOT NULL,   -- { "<loft_id>": metres }
  received_at  timestamptz NOT NULL DEFAULT now()
);

-- arrival, power_on and clock_check share one seq counter per timer,
-- so they live in one table with (timer_id, seq) as the natural key.
CREATE TABLE timer_events (
  timer_id     text        NOT NULL,
  seq          bigint      NOT NULL,
  kind         text        NOT NULL CHECK (kind IN ('arrival', 'power_on', 'clock_check')),
  clock        timestamptz NOT NULL,   -- time on the timer's own clock
  race_id      text,                   -- arrival (may be absent: an entry outside any race)
  ring         text,                   -- arrival
  true_time    timestamptz,            -- clock_check
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (timer_id, seq),
  CHECK (kind <> 'arrival' OR ring IS NOT NULL),
  CHECK (kind <> 'clock_check' OR true_time IS NOT NULL)
);

CREATE TABLE ring_replacements (
  old_ring     text        NOT NULL,
  new_ring     text        NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (old_ring, new_ring)
);

-- The same key received again with different content. The first version stays in force;
-- the other one is kept here as evidence for the audit.
CREATE TABLE ingest_conflicts (
  id           bigserial   PRIMARY KEY,
  kind         text        NOT NULL CHECK (kind IN ('timer_event', 'race')),
  timer_id     text,
  seq          bigint,
  race_id      text,
  incoming     jsonb       NOT NULL,
  fingerprint  text        NOT NULL,   -- hash of "incoming": a retried conflict is stored once
  received_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (kind, timer_id, seq, race_id, fingerprint)
);

-- Repeats and contradictory resends leave no row of their own, so they are counted here.
-- Accepted events need no counter: they are the rows of the tables above.
CREATE TABLE ingest_stats (
  outcome      text        PRIMARY KEY CHECK (outcome IN ('duplicate', 'conflict')),
  count        bigint      NOT NULL DEFAULT 0
);
