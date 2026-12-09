# Decisions and assumptions

[Українська](decisions.uk.md) · **English**

The task answers no questions, so everything it leaves open is decided here. Each item says
what was decided, why, and where the test is. Protocol facts and the rules that follow from them
directly are in [protocol.md](protocol.md).

## 1. What the application is for

**The mandatory part** is the protocol: accept events, return race results.

**The dispute closed properly: "whose loft cheats with time".** It was chosen because it is the
only dispute that decides whether the results themselves can be trusted, and because the protocol
already carries the evidence (`power_on`, `clock_check`, `seq`). It has three parts:

- every result can be opened to see which timer entry counted, what the clock showed and how it
  was converted to real time;
- a page per timer shows its clock history: stretches between power losses, judge's checks,
  and contradictions between them;
- results that lean on a contested stretch of clock are marked as disputed.

**The second dispute, taken because it is almost free once results exist: "who is fastest,
who is reliable, who keeps getting lost".** A season table per bird and per loft.

**Not done: weather.** The protocol has no weather data. To show an effect of weather the
simulator would have to invent the data and the application would then "discover" what the
simulator put in. That proves nothing, so it was left out.

## 2. Reading the protocol

### 2.1 Results are derived on read, events are never changed

Events arrive late, twice and out of order, so any result computed at ingest time can become
wrong a minute later. The application stores events as facts and derives everything else from
them on every read (cached until the next new event). A late clock check or ring replacement
therefore corrects old results by itself.
*Tests: `test/scenarios/02-late-events-change-results.json`, shuffle tests in `test/server/scenarios.test.ts`.*

The derivation has two steps. The first is the core: timer clocks turned into real time, rings
linked, entries grouped by race. `GET /races/{race_id}/results` is computed from it alone. The
second is everything for the UI: flags on results, the audit, the season table. The steps are
separate on purpose: a fault in the audit or the season cannot break the mandatory endpoint.
*Test: `test/server/isolation.test.ts`.*

### 2.2 The same key with different content

A repeated identical event is a duplicate: 200, nothing changes. If the same `(timer_id, seq)`
or `race_id` arrives with **different** content, the first version stays in force and the second
is stored as evidence (`ingest_conflicts`); the timer gets an alert in the audit. The answer is
still 200, because a non-2xx would make an honest sender retry forever.
Why first wins: events have no version or send time, so "the newer one" cannot be told apart from
a delayed retry of the older one. A person has to look.
*Tests: `test/server/http.test.ts`.*

### 2.3 Clock after a power loss

- Events of a timer are ordered by `seq`. Each `power_on` starts a new stretch ("epoch").
- Epoch 0 (before the first `power_on`): clock value = real time.
- Later epochs: real time = clock + offset, where the offset comes from the **first**
  `clock_check` inside the same epoch. The check may come long after the arrival; it still
  applies to the whole epoch, because the clock runs at the right speed.
- A check never reaches across a power loss.
- No check in the epoch → the real time of its events is unknown.

*Tests: `test/domain/clock.test.ts`.*

### 2.4 An entry whose time cannot be proven

If a bird's entry sits in an epoch nobody checked, the bird has **no official result**: it is
not in `GET /races/{id}/results`, and the UI shows it as "time not confirmed" with the reason.

The hard case: the first entry is untimed, a later entry of the same bird is timed. The
application does **not** use the later entry. Flight time is defined as "until the first entry
after the release"; publishing the later one would be a number the application knows may be
wrong, and nobody could tell from the results list.

To keep this rule from discarding too much, the application bounds every untimed entry by its
neighbours with known time (events are ordered by `seq`, and distances inside one epoch are
real). An untimed entry is ignored when it provably happened before the release or provably
after the entry that counts.
*Tests: "race results after a power loss" in `test/domain/results.test.ts`,
`test/scenarios/03-two-races-one-timer.json`.*

### 2.5 Which arrivals belong to a race

An `arrival` carries `race_id`; a race uses the arrivals that carry its id. An entry counts only
if its real time is strictly after `release_at`. Earlier entries and repeated entries are
ignored. Rings that are not in `entries` are listed separately and never ranked.

### 2.6 Timers and lofts: a bird flies home

The task says every loft has a timer and a bird flies "home, to its own loft". The protocol,
however, does not say which timer stands where: `timer_id` and `loft_id` are never linked.

- If a `timer_id` equals the `loft_id` of one of the race's lofts, it is that loft's timer. An
  entry into **another** loft is not coming home and does not count. The explanation of a
  result shows how many such entries were ignored.
- If a `timer_id` equals no `loft_id` (say `T-07` and `L-07`), nobody knows where the timer
  stands, and the entry counts. If several such timers recorded the bird, the earliest entry
  counts.
- The distance is always taken from the bird's `loft_id` in `entries`.

Why not stricter: requiring `timer_id == loft_id` would silently produce empty results if the
ids are simply named differently, which is the worse failure. Why not simpler ("any timer
counts"): a bird that dropped into another loft on its way would get a time it never showed at
home. The weak spot: if timers and lofts share ids by coincidence (both numbered 1, 2, 3
independently), the rule gets it wrong. Only a "timer → loft" register settles this, and the
protocol has none (section 7).

Lofts are taken from the race's own event only: a later race with a loft named like somebody's
timer cannot change other results after the fact.
*Tests: "a bird flies to its own loft" in `test/domain/results.test.ts`; `test/server/http.test.ts`.*

### 2.7 Rings

- `ring_replaced` events link rings into groups; a group is one bird. Order of reports does
  not matter, chains work.
- An arrival is credited to the entry with exactly that ring; otherwise to the single entered
  bird linked to it. If it links to several entered birds, nobody is credited (no guessing).
- The result is always reported under the ring from `entries`.
- No report → no link. The bird is "not home" and its new ring appears among unknown entries.
  The season page adds a hint when the same unknown ring keeps entering the loft of a bird that
  keeps "not coming home". The hint never changes a result.

*Tests: "race results and replaced rings" in `test/domain/results.test.ts`, the hint in `test/domain/club.test.ts`.*

### 2.8 Speed

`distance_m / flight minutes`, computed on exact integers and rounded half up to two decimals.
Floating point alone would round a value like 1.005 down. Results are sorted by the unrounded
speed; exact ties are ordered by ring so the output is stable.
*Tests: `test/domain/speed.test.ts`.*

### 2.9 Smaller points

| Situation | Decision |
| --- | --- |
| Results of a race the app has never heard of | 404 `{ "error": "race_not_found" }` |
| Race known, nobody home yet | 200 `[]` |
| Arrival before its `race` event | stored; used as soon as the race arrives |
| Arrival without `race_id` | accepted and kept in the timer's clock history; counts for no race |
| Malformed event | 400 with the reason; nothing stored |
| Time without `Z`, with an offset (`+02:00`) or with fractions of a second | accepted; without a zone it is read as UTC, as the protocol promises; anything finer than a millisecond is cut off |
| Impossible date or time (30 February, 24:00, second 60) | 400. The standard date parser would quietly turn 30 February into 2 March, and a wrong time is a wrong speed |
| A reset clock shows the year 1970, 1900 or 0001 | accepted and stored exactly (years 0001–9999) |
| An address that does not exist (a typo in the path) | 404 `{ "error": "not_found" }`, not the UI page with status 200 |
| Ids sent as numbers, unknown extra fields, wrong `Content-Type` | accepted |
| Id longer than 200 characters or with control or invisible characters | 400; such an id cannot be stored or shown safely |
| Loft without a usable distance | the bird cannot be ranked ("no distance") |
| Ring listed twice in `entries` | first listing is used, the other is reported |
| Entry at exactly `release_at` | not "after the release", ignored |

## 3. Audit rules

The audit explains and warns. It never removes or re-times a result on its own: the club
decides what to do with a disputed result.

| Finding | Meaning | Level |
| --- | --- | --- |
| A check before any power loss shows a wrong clock | the clock was moved; by the protocol it should still be right | alert |
| Two checks in one epoch disagree by more than 1 s | the clock was moved between them | alert |
| A later event shows an earlier clock time, no `power_on` in between | the clock was moved back (or the `power_on` has not arrived yet) | alert |
| Same `(timer_id, seq)` with different content | a forged or faulty resend | alert |
| An epoch with arrivals and no check | nobody can vouch for these times yet | warning |
| Speed above 2200 m/min | implausible for a pigeon; configurable (`SUSPICIOUS_SPEED_M_PER_MIN`) | flag on the result |

Known limit: a clock that was moved and moved back between two judge's checks, with no event
recorded in between that exposes it, cannot be detected from the protocol.

## 4. Season rules

- A bird is identified by its group of rings, so a replaced ring does not split its history.
- "Fastest" uses the average share of the winner's speed in the same race, not metres per
  minute: races differ in distance and wind.
- "Lost" is counted only for races that are over. The application has no trustworthy clock of
  its own (event times are simulated or historical), so "now" is the latest moment known from
  the data, and a race is over 24 hours after its release (`SETTLE_AFTER_HOURS`).
- Unconfirmed results count neither as "came home" nor as "lost".

A known limit: "now" depends on the timers' clocks. A timer whose clock shows the future before
its first power loss moves "now" forward, and races count as over sooner. This does not affect
results, only whether a bird in the season table is "on its way" or already "lost".

## 5. Technology

| Choice | Why |
| --- | --- |
| **TypeScript everywhere** (server, simulator, UI) | one language and one set of types from the protocol to the screen. With AI agents writing most of the code, a person has to review all of it, so the stack is the one the reviewer knows best |
| **Node.js + Fastify** | a route is a plain function; no framework structure to learn before reading the logic. NestJS would add modules and decorators around about ten routes; Next.js would tie an ingest API to a UI framework's release cycle |
| **PostgreSQL** | the task asks for a database as a separate service; Postgres is the default choice with exact timestamps, `jsonb` and `ON CONFLICT` for idempotent inserts |
| **Hand-written SQL, no ORM** | five small tables and a handful of queries; an ORM would be more code to read than the SQL it hides |
| **Pure domain module** (`src/domain`) | all rules are functions of events; they are tested without HTTP or a database and can be reasoned about one rule at a time |
| **React + Vite + TanStack Query** | the UI only reads `/api/*` and polls; no state management beyond the query cache |
| **zod** | validation and types from one definition |
| **Vitest** | same toolchain as Vite; runs TypeScript directly |
| **esbuild bundles** | the simulator image is one file with no dependencies |

The read API for the UI is plain REST: `GET /api/races`, `/api/races/{id}`, `/api/timers`,
`/api/timers/{id}`, `/api/birds`, `/api/birds/{ring}`, `/api/lofts`, `/api/overview`.

## 6. Simulator

- Talks to the app only through the public protocol, exactly like real senders.
- Deterministic: the same seed gives the same season. After a restart it asks the app for race
  results until it gets a 404, replays the last known race (duplicates are harmless) and continues.
  Changing `SIM_SEED` or `SIM_SEASON_RACES` therefore needs a fresh database.
- Produces every kind of trouble from the protocol: duplicates, reordering, timers that are
  offline and then send a burst, entries before the release, repeated entries, birds that were
  not entered, power losses with and without a later check, ring replacements reported on time,
  late and never, an entry list that arrives after the first arrivals.
- One loft cheats: its owner moves the clock back on some race days. Which one is for the
  audit page to show.
- Knows what really happened and compares the app's results with it after every race
  (`docker compose logs simulator`). Birds whose result depends on an unchecked or moved clock
  are not asserted, because there the correct answer is "unknown".
- All its ids start with `sim-` / `SIM-`, so it cannot clash with real senders or an external
  test scenario using the same database.

## 7. Not done, and why

| Missing | Why it is acceptable here, what it would take |
| --- | --- |
| A key per timer | the protocol has no sender identity. There is an optional shared token (`INGEST_TOKEN`), which keeps strangers out but does not tell members apart; see [security.en.md](security.en.md) |
| A register of which timer stands in which loft | the protocol has none, so rule 2.6 relies on matching ids. Needs a `loft_id` field in timer events or a timer registration event |
| Correcting a race after it was sent | first version wins (2.2); needs versioned race events |
| Several app instances | the derived view is cached per process; needs a shared version (column or `NOTIFY`) |
| Very large history | everything is recomputed from all events after each new event. Measured: 28 000 timer events, 120 races, 240 birds → about 0.25 s per recomputation. Fine for a club season, not for millions of events; that needs per-race incremental computation |
| UI component tests | the UI holds no logic: it renders what `/api/*` returns, and the API is tested |
| Weather | see section 1 |
| Running tests without Docker | integration tests need a Postgres; `npm run test:unit` covers the domain and the simulator without it |
