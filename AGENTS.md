# AGENTS.md

The working agreement for coding agents in this repository. Read all of it before the first
change; it is short on purpose. Reviewing finished work has its own guide,
[docs/review-workflow.md](docs/review-workflow.md).

## What you are working on

A club of pigeon fanciers runs races. Every loft has an electronic timer that records each time
a bird walks in and sends events over HTTP. This application stores those events and answers
one question officially, who flew how fast in a race (`GET /races/{race_id}/results`), and two
questions for people: which timers can be trusted, and how birds and lofts did over the season.

What matters, in this order:

1. **The official results are right**, whatever order, duplication or delay the events arrive with.
2. **What cannot be proven is not reported as a number.** The application says "unverified" instead.
3. **A club member can see why** a result is what it is.

Everything else comes after these. An external checker sends its own scenario to `POST /events`
and compares the results with known answers, so the protocol is a contract you cannot renegotiate.

## Where the difficulty is

The code is small. The protocol is what is hard, and these are the places where the obvious
implementation is the wrong one:

- **Events are not an ordered stream.** They arrive late, twice and shuffled, and a timer can be
  silent for hours. Nothing may be computed when an event arrives; everything is derived from
  all stored events when it is read.
- **A timer's clock is not the time.** It is right until the first power loss. After that it
  restarts from an arbitrary value, and only a judge's `clock_check` between the same two power
  losses tells the offset. A timer's events are ordered by `seq`, never by clock value or by
  arrival.
- **"Arrived" means the first entry after the release.** Timers also record entries before the
  release, repeated entries and birds that are not in the race. If the entry that could be the
  first one has no provable time, the bird has no official result. Do not substitute a later
  entry that happens to have one: that reports a time known to be possibly wrong.
- **A ring is not a bird.** Rings are replaced, and the replacement is reported late or never.
  Reported replacements link rings into one bird; without a report there is no link and no guess.
- **Nothing in the protocol links a timer to a loft.** Read decision 2.6 before touching this.
- **Rounding decides places.** Speeds are computed on exact integers and rounded half up;
  floating point moves results across the second decimal.

The reasoning is in `docs/protocol.md` (each fact of the task and the rule it leads to) and
`docs/decisions.en.md` (what the task leaves open and what was decided). If a change touches one
of the points above and you have not read the matching decision, read it first.

## Invariants

Each of these exists because breaking it produced, or would produce, a wrong result.

1. **The protocol is fixed.** `POST /events` and `GET /races/{race_id}/results` keep their
   paths, field names and response shape. The results response contains exactly `ring` and
   `speed_m_per_min`.
2. **Events are facts.** An accepted event is stored once and never updated or deleted. Results
   are derived when they are read, never computed or stored at ingest.
3. **Ingest is idempotent.** Keys: `(timer_id, seq)`, `race_id`, `(old_ring, new_ring)`. A repeat
   answers 2xx and changes nothing, because by the protocol a sender retries until it gets 2xx.
4. **The domain is pure.** Nothing in `src/domain` touches the network, the database, the
   environment or the wall clock. That is what lets every rule be tested on its own.
5. **Never guess a time.** If the real time of an entry cannot be proven from clock checks, the
   bird is `unverified` and stays out of the official results.
6. **Order by `seq`.** Not by arrival order, not by clock value.
7. **Flags do not change results.** The audit explains and warns; it never removes or re-times
   a result. What to do with a disputed result is for the club to decide.
8. **The official results stand on their own.** `GET /races/{race_id}/results` uses only
   `buildClubCore` and `officialResult` (`src/domain/club.ts`). A fault in the audit, the season
   table or anything else the web UI needs must not be able to reach it.

## Map

| Path | What lives there |
| --- | --- |
| `src/domain/` | Pure logic. `clock.ts` timer clock → real time; `rings.ts`; `speed.ts`; `results.ts` the result of one race; `club.ts` events → core → view; `audit.ts` clock audit; `season.ts` season table. |
| `src/server/` | Fastify app: validation, ingest, Postgres store, HTTP routes, security hooks. |
| `src/simulator/` | Timer simulator. Talks to the app only through the public protocol and knows the ground truth. |
| `src/shared/` | Protocol and API types shared by server, simulator and web; reading numeric settings. |
| `web/` | React UI (Vite). Reads `/api/*`, never computes results itself. |
| `migrations/` | SQL migrations, applied in file-name order at start. |
| `test/domain/` | Unit tests, one per protocol rule. No database. |
| `test/scenarios/` | Failure scenarios: events in, hand-computed results out. |
| `test/server/` | HTTP tests. `http`, `scenarios` and `security` need PostgreSQL; the others do not. |
| `test/simulator/` | Whole simulated seasons against the simulator's ground truth. |
| `scripts/` | Build, scenario player, Docker test and smoke scripts. |
| `scripts/review/` | Checks of the checks: deliberate bugs for the tests to catch, load, security probes, the UI in a browser. |

## How to work

One change, one cycle:

1. **Say the rule.** Restate the change as a rule in plain words before writing code. If it is a
   new assumption about the protocol, it goes into `docs/decisions.en.md` and
   `docs/decisions.uk.md` in the same change.
2. **Test first.** Domain rules go to `test/domain`; protocol behaviour goes to
   `test/scenarios/*.json`, with the expected results worked out by hand before the code runs.
3. **Smallest change.** Make the test pass with the least code. Functions stay small and are
   named after the rule they implement.
4. **Test the test.** A new or changed rule in `src/domain` gets a deliberate bug in
   `scripts/review/mutants.mjs`. Run it and watch a test catch the bug. A test that stays green
   with the rule broken pins nothing.
5. **Run the checks** below. All of them, not the ones that seem relevant.
6. **Report** as described under "Report".

### Decide yourself, or ask

Decide yourself, and write the decision where the next reader will look for it: naming,
structure inside a module, how to test something, anything the invariants and the decisions
file already settle.

Stop and ask the human before:

- **changing what `GET /races/{race_id}/results` returns for any input.** A new reading of the
  protocol is the human's call. Describe the case, the options, and what each would return.
- **adding a dependency, a service, or anything that needs the network at run time.** The
  project has to run offline in Docker on amd64 and arm64.
- **weakening a check to make it pass.** A failing test is information: fix the cause, or say
  why the test is wrong.
- **deleting stored events, editing a migration that has been applied, or removing files you
  did not create.**

When the task and the code disagree, the task wins. When the task is silent, decide, and write
the decision down.

## Done means

```sh
npm run typecheck
npm run format:check
npm run test:unit      # everything that needs no database
./scripts/test.sh      # all of the above and every test, in Docker, with a throwaway Postgres
./scripts/smoke.sh     # clean build, up, scenarios, down/up persistence, a simulated season
```

All five are green, and anything checked in Docker was checked after a rebuild
(`docker compose up --build`): an image built earlier passes the checks of earlier code.

## Report

At the end of a piece of work say, in this order:

1. **What changed**, as behaviour, not as a list of files.
2. **How you know it works:** which checks ran and what they showed.
3. **What you did not verify**, and why not.
4. **What you decided on the way** that the human might decide differently.

State uncertainty plainly. "Not run on arm64" is useful. "Should work" is not. A check that was
not run is reported as not run.

## Security rules

- A value from a request reaches SQL only as a query parameter.
- Every new input field goes through `src/server/validation.ts` and gets a size bound, because
  anything unbounded is a way to fill the disk or stall a computation.
- The UI renders values as text. No `dangerouslySetInnerHTML`, no inline scripts or styles: the
  Content-Security-Policy would block them, and it stays strict.
- Routes that change state do not use GET. A browser may change data only from the app's own
  origin and only under a name that cannot be re-pointed (`refuseBrowserRequest` in
  `src/server/security.ts`). The UI itself never writes.
- Reading needs no rights, so a read must stay cheap. Whatever is derived from the events is
  computed once per stored state and remembered (`ClubCache` in `src/server/app.ts`), never per
  request, and never under a key a reader can invent.
- Internal error text goes to the log, never to the client.
- Unknown paths answer a JSON 404. A new page of the UI gets its own route in `src/server/app.ts`.
- A security-relevant change gets a test in `test/server/security.test.ts` and a line in
  `docs/security.en.md` and `docs/security.uk.md`.

## Conventions

- TypeScript strict, ES modules, no default exports. Times are epoch milliseconds (`Ms`) inside
  the code and ISO 8601 UTC on the wire.
- Formatting is Prettier's (`npm run format`); do not hand-format.
- Text becomes a time only in `parseInstant` (`src/server/validation.ts`). `Date.parse` and
  `new Date(text)` accept dates that do not exist.
- A numeric setting is read with `numberFromEnv` (`src/shared/env.ts`), so a typo stops the
  start instead of becoming `NaN`.
- Do not spread a collection into call arguments (`Math.max(...values)`, `list.push(...items)`).
  With event-sized data it overflows the stack.
- SQL is written by hand in `src/server/store.ts`; no ORM. One migration file per change.
- Documents exist in Ukrainian and English (`*.uk.md`, `*.en.md`); a change goes into both.

## Mistakes agents have made here

Each of these happened in this repository and is the reason for a rule above. The full list,
with how each was found, is in [docs/ai-workflow.en.md](docs/ai-workflow.en.md).

- Trusted its memory of a library over the installed version. Read the documentation in
  `node_modules` when a warning or a default surprises you.
- Wrote tests that stayed green with the rule broken. Hence step 4.
- Promised in the README what the default run did not show. Compare every statement you write
  with the running application.
- Fixed a structural problem and made every read cost a recomputation. After a structural
  change, measure what one request costs.
- Checked a Docker image that was built before the change. Rebuild first.
