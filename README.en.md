# Homing pigeon club

[Українська](README.md) · **English**

An application for a homing pigeon club. It receives events from loft timers, computes race
results and helps settle two disputes: **whose loft cheats with time**, and **who is fastest,
who is most reliable and who keeps getting lost**.

![Race page with the explanation of a result](docs/img/race.png)

## Run

Only Docker is needed.

```sh
docker compose up
```

Open <http://localhost:8080>. If the port is taken: `APP_PORT=9090 docker compose up`.

Three services start: the database (PostgreSQL), the application and the timer simulator. The
simulator sends four races at once, then plays one race per minute for as long as the
application runs. Those first four races already contain everything described below: a loft
caught moving its clock, results waiting for a clock check, replaced rings and a bird that
"gets lost".

Data lives in a Docker volume and survives `docker compose down` and the next `up`;
`docker compose down -v` starts the season over. After a change to the code the images have to
be rebuilt: `docker compose up --build`.

## What to look at in ten minutes

1. **Races** → any race → click a result row. The application explains which entry counted,
   what the timer's clock showed and why the result is what it is. Below are the birds without
   a result, with the reason.
2. **Clocks** — the clock history of every timer: power losses, judge's checks, contradictions.
   One loft in the simulator cheats; the page shows which one and on what evidence.
3. **Season** → "sort by losses". A bird that "keeps getting lost" may simply be flying with a
   new ring whose replacement the owner forgot to report: the application hints at it.
4. `docker compose logs -f simulator` — the simulator logs what really happened (power went
   off, a timer was offline, a clock was moved) and after every race compares the application's
   results with its own ground truth.

![Clocks page: remarks on the timer that cheats](docs/img/clocks.png)

![Season page: the hint about an unreported ring replacement](docs/img/season.png)

## Protocol

| Request | What it does |
| --- | --- |
| `POST /events` | accepts one JSON event; 2xx means "accepted, do not retry" |
| `GET /races/{race_id}/results` | entered birds that arrived, fastest first: `[{"ring": "…", "speed_m_per_min": 1234.56}]` |

```sh
curl -X POST localhost:8080/events -H 'content-type: application/json' -d '{
  "type": "race", "race_id": "demo", "release_at": "2026-06-01T06:00:00Z",
  "entries": [{"ring": "UA-26-9001", "loft_id": "demo-loft"}],
  "distances_m": {"demo-loft": 120000}}'

curl -X POST localhost:8080/events -H 'content-type: application/json' -d '{
  "type": "arrival", "timer_id": "demo-timer", "seq": 1, "race_id": "demo",
  "ring": "UA-26-9001", "clock": "2026-06-01T08:00:00Z"}'

curl localhost:8080/races/demo/results
# [{"ring":"UA-26-9001","speed_m_per_min":1000}]
```

Your own scenario can be sent straight to the running application: every id the simulator uses
starts with `sim-` / `SIM-` and cannot clash with yours. If the simulator is in the way, run
without it: `docker compose up db app`.

A short protocol reference, with the rule that follows from each fact: [docs/protocol.md](docs/protocol.md).

## Checks

```sh
./scripts/test.sh    # type check, formatting check and all tests in Docker, with their own throwaway Postgres
./scripts/smoke.sh   # clean build, scenarios over HTTP, down/up, a simulated season
```

Neither script touches a running `docker compose up`: the tests have their own database, and the
smoke test has its own compose project and port 18080. The same without the script:
`docker compose --profile test run --rm tests`.

| What is checked | Where |
| --- | --- |
| Every protocol rule on its own, no database | `test/domain/` |
| Failure scenarios, the way an external checker works: events in, known answers out; in any order, with duplicates and after a restart | `test/scenarios/*.json`, `test/server/scenarios.test.ts` |
| HTTP: status codes, duplicates, contradictory repeats, malformed events, time formats | `test/server/http.test.ts`, `test/server/validation.test.ts` |
| Security: requests from other sites and DNS rebinding, hostile input, headers, errors without detail, the token; cheap reads | `test/server/security.test.ts`, `test/server/cache.test.ts` |
| Whole simulated seasons against the domain logic: results must agree with what the simulator knows for certain | `test/simulator/world.test.ts` |
| The running stack: image build, scenarios, data kept across `down`/`up` | `scripts/smoke.sh` |

[`scripts/review/`](scripts/review/README.md) holds the scripts that checked the checks
themselves: deliberate bugs in the rules (do the tests notice?), thousands of simultaneous
requests, security probes, a look at the UI in a browser, the choice of the simulator seed. They are not needed
to run the project.

## Main decisions

The full list with reasons: [docs/decisions.en.md](docs/decisions.en.md).

- **Results are derived on read.** Events are stored as facts and never changed, so a late
  clock check or a late ring report corrects old results by itself.
- **A timer's events are ordered by `seq`,** not by arrival order or clock value.
- **After a power loss a time can be trusted only if a judge checked the clock within the same
  stretch.** Otherwise the bird has no official result; the application does not put a later
  entry in place of the first one.
- **A bird flies home.** If a timer's id shows that it stands in another loft, that entry does
  not count; if it does not show, the entry counts.
- **The audit does not change results.** It shows evidence and marks what is disputed; the club decides.
- **The official results stand on their own.** `GET /races/{race_id}/results` is computed from a
  minimal core (clocks, rings, entries) and does not depend on the audit or season code.
- **Weather is not done:** the protocol has no such data, and data invented by the simulator would prove nothing.

## Layout

```
src/domain/      rules, no I/O: clock (timer clock → real time), rings, speed, results, audit, season; club puts them together
src/server/      Fastify: validation, Postgres store, routes
src/simulator/   timer simulator (talks to the app only through the protocol)
src/shared/      protocol and API types, reading settings
web/             React UI (Ukrainian and English)
migrations/      SQL migrations
test/            tests and scenarios
scripts/         build, scenario player, test and smoke-test runners for Docker; review/: checks of the checks
docs/            decisions, protocol, security, working with AI agents, review workflow
AGENTS.md        instructions for AI agents
```

Stack: TypeScript, Node.js 24, Fastify, PostgreSQL 17, React, Vite. The reasons are in the
[decisions](docs/decisions.en.md#5-technology).

The API for the UI is REST, read-only: `/api/races`, `/api/races/{id}`, `/api/timers`,
`/api/timers/{id}`, `/api/birds`, `/api/birds/{ring}`, `/api/lofts`, `/api/overview`.

## Development without Docker

Node.js 22 or newer and PostgreSQL are needed.

```sh
npm ci
export DATABASE_URL=postgres://user:password@localhost:5432/pigeons
npm run dev:server      # the app on :8080, restarts on change
npm run dev:web         # the UI on :5173 with hot reload
npm run dev:simulator   # the simulator against the local app
npm run test:unit       # everything that needs no database: rules, simulator, time parsing
npm test                # everything; needs DATABASE_URL pointing at an empty test database
```

## Simulator

Deterministic (same seed, same season); after a restart it continues where it stopped. The
season ends after 30 races; after that a judge checks a random timer now and then.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SIM_SEED` | `48` | season seed; the default was picked so that every kind of trouble shows up in the first four races |
| `SIM_SEASON_RACES` | `30` | races in the season |
| `SIM_BACKLOG_RACES` | `4` | how many of the first races are sent at once |
| `SIM_RACE_SECONDS` | `60` | real seconds one race day takes |

Changing `SIM_SEED` or `SIM_SEASON_RACES` needs a fresh database: `docker compose down -v`.

## Both platforms

Only official multi-arch images are used (`node:24-slim`, `postgres:17-alpine`). The runtime
dependencies are plain JavaScript and compile nothing, and the prebuilt binaries of the build
tools are recorded in `package-lock.json` for both `linux/amd64` and `linux/arm64`.

## Security

The application went through a security review twice: right after it was built and again after
all the changes. Findings, fixes and what is still open are in
[docs/security.en.md](docs/security.en.md). In short: events from browsers on other sites are
refused, input is bounded in size and character set, reading cannot be turned into load, errors
reveal no internals, the containers run without privileges. To accept events only with a secret:
`INGEST_TOKEN=choose-a-long-secret docker compose up`.

## What is missing

A key per timer (there is only one optional shared token), correcting a race after it was sent,
running several instances, weather.
Reasons and what each would take: [decisions](docs/decisions.en.md#7-not-done-and-why).

## Working with AI agents

| Document | What it is about |
| --- | --- |
| [AGENTS.md](AGENTS.md) | the instructions the agent built under: invariants, the cycle of work, the checks before "done" |
| [docs/review-workflow.md](docs/review-workflow.md) | how the agent checks what was built: five passes, each with its own question |
| [docs/ai-workflow.en.md](docs/ai-workflow.en.md) | how it actually went: six passes, who decided what, fifteen mistakes of the agent and how they were found |
