# Working with AI agents

[Українська](ai-workflow.uk.md) · **English**

Most of the code in this repository was written by an AI coding agent (an LLM with access to
files and a terminal). The human directed the work: set the constraints, chose among the options
offered, ordered separate review passes and decided when to stop. This page records how that was
organised, what stood between the agent's output and the repository, and where the agent was
wrong.

## One cycle of work

```mermaid
flowchart LR
    A["The human's request"] --> B["The agent states the rule in plain words"]
    B --> C["Test"]
    C --> D["Smallest change to the code"]
    D --> E{"Checks"}
    E -- "fail" --> D
    E -- "pass" --> F["Report: done, found, not verified"]
    F --> G["The human decides"]
    G --> A
```

There are three documents, and each answers its own question:

| Document | Question |
| --- | --- |
| [AGENTS.md](../AGENTS.md) | how the agent has to build: invariants, the cycle of work, the checks before "done" |
| [review-workflow.md](review-workflow.md) | how the agent has to check what was built: five passes, each with its own question |
| this document | how it actually went: who decided what, and where the agent was wrong |

The cycle was written into `AGENTS.md` before the first line of code. The report at the end is
mandatory: the agent says not only what it did but also what it could not verify. A mistake
that can happen again becomes a rule in `AGENTS.md`: that is how the ban on
`Math.max(...array)`, the single place where text becomes a time, and the demand to rebuild
images before a check got there.

## Six passes

| Pass | What the human asked for | What the agent did | What came of it |
| --- | --- | --- | --- |
| 1. Building | constraints: Node.js, TypeScript, React; scope: clock audit and season, no weather; midway: make the read API plain REST resources | listed the traps in the protocol and asked four questions before any code; wrote the working agreement, the rules as pure functions with tests, the server, the simulator, the UI, Docker, the documents | the first complete version; five of the agent's mistakes were caught by the checks (1–5 below) |
| 2. Security | review the finished application for security | read its own code as an attacker would, probed a running instance | ten findings, all fixed ([security.en.md](security.en.md)) |
| 3. A reviewer's view | check everything once more and polish it | compared every statement in the README with the running application, ran the real `docker compose` | the default simulator seed chosen by a script; `scripts/test.sh` and `scripts/smoke.sh` in their present form |
| 4. Compliance with the task | a full analysis: find the weak spots, remove them, write them down; check against the task | reread the task sentence by sentence and the code line by line; tested the tests themselves with deliberate bugs | the rule "a bird flies to its own loft", strict time parsing, `scripts/review/` |
| 5. Code review | check against the full text of the task and review the code | read all the code as a reviewer would | the official results separated from the rest, timer events as three types, a large module split |
| 6. Security again | review security once more, after all the changes | checked the dependencies and the lockfile, probed, measured what each read costs | the way around through DNS rebinding closed, reads made cheap |

Every pass after the first started not from the code but from the question "what could be wrong
here", and each found something, although all tests were green before each of them. The passes
are written down as a procedure for an agent in [review-workflow.md](review-workflow.md); the
scripts used for it are in [`scripts/review/`](../scripts/review/README.md).

## Briefs for the passes

A pass is opened with a brief of four parts: one question, what to check, what counts as a
finding and when to stop. The briefs are written down from the passes of this project; the
agent reports in the shape given in [review-workflow.md](review-workflow.md).

**Building**

> Read the whole task before any code. The first result is a list of what is hard in the
> protocol and, for each item, the rule you propose and what that rule risks. Ask only what
> changes what gets built. Then, in this order: `AGENTS.md` with the invariants and the checks
> for "done"; rules as pure functions, a test for every rule; failure scenarios with answers
> worked out by hand before the application is run on them; then server, simulator, UI. Compute
> nothing when an event is accepted: a result is derived from all stored events when it is read.
> Report what is done, what is not, and what you could not verify.

**Security**

> Question: what works as intended and is still unsafe? Follow a request from the socket to the
> database and back to the screen. For every input: who can send it, how large can it be, where
> does it end up. For every read: what does it cost and who may ask for it. For every
> protection: how would you get around it. A finding is a probe with an unsafe answer or a
> measurement, not an impression. Each one ends in a fix, a test that fails without the fix and
> a line in `docs/security`. What cannot be closed is written down as an open risk, with what it
> would take.

**A reviewer on a clean machine**

> Question: does the repository keep every promise its README makes? Take a clean copy: no
> `node_modules`, no build output, no images built earlier. Follow the README literally, command
> by command, and compare each of its statements with the running application. Stop the stack,
> start it again and check that the data is still there. Done when a person with thirty minutes
> and nothing but Docker can run the application and its tests from the README alone.

**Compliance with the task**

> Question: does every sentence of the task have a place in the code and a test that holds it
> there? Reread the task sentence by sentence and name, for each, the file and the test that
> would fail without it. A sentence with no place is a finding. Test the tests: put deliberate
> bugs into the rules; a bug no test catches is a rule no test pins. Do not make a change that
> alters the answer of `GET /races/{race_id}/results` on your own: describe the case and the
> options, and ask.

**Code review**

> Question: what would a reviewer object to although every test is green? Does the mandatory
> path (accepting events, official results) depend on optional code? Do the types allow states
> that cannot exist? Is anything computed per request that could be computed once? Is every
> statement in the documents still true? Each objection is either fixed or answered in
> `docs/decisions`.

**Security again**

> Repeat the security pass on the code as it is after the earlier passes. Start from what
> changed: request handling, caching, module structure. A fix can become a weakness, so measure
> what a read and a write cost before and after. Tell me when another pass is expected to find
> less than its own changes would put at risk.

## Who decided what

| The human | The agent |
| --- | --- |
| set the constraints: Node.js, TypeScript, React; "do the task as completely as possible" | read the task and listed the traps in the protocol before writing any code |
| chose the scope from the options offered: clock audit and season statistics, no weather | proposed Fastify, PostgreSQL and Vite within those constraints and explained why |
| set the rules: the agent creates no repository and no commits; documentation in two languages | wrote the working agreement (`AGENTS.md`), the code, the tests and the drafts of these documents |
| overruled the agent midway through building: the read API has to be plain REST resources | reworked the API |
| decided after each report what to check next, and ordered five separate review passes | reported in every pass what was found, what was fixed and what it could not verify |
| decided when to stop and what goes into the repository | |

## How the building went

1. **Reading before coding.** The first output was not code but a list of what the protocol
   makes hard: duplicates and arbitrary order, clocks reset by power loss, every loft entry being
   recorded, rings replaced without a report, and the missing link between timers and lofts.
2. **Questions before building.** The agent asked four questions whose answers change what gets
   built (scope, backend, commit author, documentation language) and nothing it could decide itself.
3. **The working agreement first.** `AGENTS.md` was written before the code: seven invariants
   (an eighth was added after the code review) and the list of checks to run before reporting
   anything as done. It was extended after every pass.
4. **Rules as pure functions, one test per rule.** Everything in `src/domain` takes events and
   returns results, so each rule could be tested the moment it was written.
5. **Scenarios with answers worked out by hand.** `test/scenarios/*.json` are events plus the
   expected results and a note on why each bird gets what it gets. The arithmetic was done
   before the application was run against them.
6. **A second, independent model.** The simulator invents a season and therefore knows what
   really happened. Whole seasons are played through the domain logic and the two must agree.
7. **UI last, looked at as pictures.** The agent took screenshots of every page and fixed what
   they showed.

## What stood between the agent and the result

| Check | What it is there to catch |
| --- | --- |
| Strict type check of server, simulator and UI (unused code is an error too) and a formatting check | shapes that drift apart between the protocol, the API and the screen |
| Unit tests of the domain, one per protocol rule | a rule that is wrong on its own |
| Scenario files with hand-computed answers | rules that are right on their own and wrong together |
| The same scenarios shuffled, duplicated and after a restart | dependence on delivery order; lost data |
| Simulated seasons compared with the simulator's ground truth (seven seeds, thirty races each) | cases nobody thought of writing a test for |
| HTTP tests against a real PostgreSQL | everything a mock would hide: keys, conflicts, timestamp precision |
| Deliberate bugs in the rules, one at a time (`scripts/review/mutants.mjs`): after each one the tests must fail | a test that is green and pins nothing |
| `docker compose up`, `./scripts/test.sh` and `./scripts/smoke.sh` on a real Docker engine with local stand-ins for the base images | a Dockerfile, compose file or script that only works on paper |
| All events of a scenario at once, by the thousand (`scripts/review/load.mjs`) | lost events and 500 answers under load |
| Screenshots of the UI and a look at it in a real browser at three widths (`scripts/review/ui-check.py`) | layout and wording problems no test sees; errors in the browser console |
| A separate security pass over the finished code, twice; probes against a running instance (`scripts/review/security-probes.mjs`) | what works as intended and is still unsafe |
| The agent's report after every pass: what was found, what was fixed, what was not verified | the human's decision whether the checks are enough and where to look next |
| `./scripts/smoke.sh` on a machine with Docker | the real images, health checks and the volume surviving `down`/`up` |

## Where the agent was wrong

These are the mistakes the checks caught. They are listed because they show what the checks are for.

| # | What happened | How it was found | What changed |
| --- | --- | --- | --- |
| 1 | Out-of-date knowledge of a library: request logging in Fastify was configured with an option the installed version has deprecated | a warning in the test run | the agent read the documentation shipped in `node_modules` and used the current API |
| 2 | A wrong assumption about defaults: Fastify's built-in `text/plain` parser took precedence over the agent's catch-all parser | the test "is forgiving about form" failed | the built-in parser was removed |
| 3 | The simulator was not restart-safe: checks after the season were stamped from the wall clock, so the same `seq` numbers came with different content | running the simulator twice in a row | off-season events are as deterministic as the season |
| 4 | The simulator's ids could collide with an external scenario in the same database | the agent noticed while writing the README section about sending your own scenario | the `sim-` prefix; a test plays the scenarios on top of a simulated season |
| 5 | The "possibly a new ring" hint listed every candidate, three per bird | the first screenshot of the season page | only the best match |
| 6 | Security gaps in its own code: events from other sites through a visitor's browser, database errors in answers, ids without limits, computations that grew with the square of the data (160 s on 50 000 crafted events) | the first security review; functional tests do not see this, because nothing is functionally wrong | [security.en.md](security.en.md), findings 1–10 |
| 7 | The README promised that the loft that cheats is visible right away; with the seed of that time it was first caught in race twelve | comparing every statement in the README with the running application | the seed is chosen by a script (`scripts/review/pick-seed.ts`), the promise is pinned by a test |
| 8 | Green tests that pinned nothing: of thirty deliberate bugs three went unnoticed, two of them real gaps | `scripts/review/mutants.mjs` | tests added; every new rule gets its own deliberate bug |
| 9 | A rule from the task was not in the code: a bird flies "to its own loft", and an entry into any loft counted | rereading the task sentence by sentence and looking for the place in the code for each | decision 2.6 in [decisions.en.md](decisions.en.md) |
| 10 | What a test written in advance would not have caught: the simulator ignored the stop signal (ten seconds for `down`); 30 February was read as 2 March; `Math.max(...array)` failed on 150 000 values; a failed database read was remembered | measuring, probing, reading its own code line by line | fixed, each with a test |
| 11 | The mandatory endpoint depended on optional code: the official results came out of the same computation as the audit and the season | the code review; every test was green, because this is a flaw of structure, not of behaviour | results are computed from a separate core (`test/server/isolation.test.ts`) |
| 12 | A model in which impossible states were possible: a timer event was one type with optional fields, and "an arrival without a ring" compiled | the code review | three separate types; a 540-line module split into core, audit and season |
| 13 | A fix became a weakness itself: after item 11 the results were computed for every request, and 200 simultaneous reads stalled the application for 12 seconds | the second security review, which measured what each request costs | a result is remembered until the next new event |
| 14 | A protection did not close every door: DNS rebinding got around the protection against requests from other sites, and the first review had called it a risk for reading only | the second review started from the question "how do I get around what is already there" | a browser may change data only under a name that cannot be re-pointed |
| 15 | Checking the wrong image: `docker compose up` does not rebuild existing images, and one check passed on an old one | a new security probe failed in Docker although it passed without it | every check rebuilds the images first; the README mentions `--build` |

## How the history in git was recorded

<!-- history:start -->
By the rule set at the start, the agent created no repository and no commits, so no history was
kept while the work went on. The finished project was recorded in git at the end, in several
commits by part: working agreement, rules, server, simulator, UI, Docker, review scripts,
documents. The commits show the structure of the project, not the sequence of changes; how the
work went is described above, under "Six passes".

The first commit holds `AGENTS.md` as it is at the end of the work, not as it was at the start.
Its first version, with seven invariants and the list of checks, was written before the code;
it grew after every pass and was put into its present order at the end. The words "written
before the code" in that commit's message are about the first version. Commits after these
are single corrections made once the project had been recorded, each with its real time.
<!-- history:end -->

## How long it took

The task allows up to four hours. The six passes were one session on the same day, about
3 h 20 min of agent time in total:

| Pass | Agent time |
| --- | --- |
| building: reading the protocol, rules, server, simulator, UI, documents | ≈ 55 min |
| security review | ≈ 20 min |
| a reviewer's view, running it in a real Docker | ≈ 25 min |
| compliance with the task, testing the tests with deliberate bugs | ≈ 45 min |
| code review and a check against the full text of the task | ≈ 25 min |
| second security review, after all the changes | ≈ 30 min |

What is missing at the point of stopping is listed in [decisions](decisions.en.md), section 7.

## What to do differently next time

- **Record the state in git after every pass,** not at the end. The history would then show
  every pass, not only the finished project.
- **Test the tests with deliberate bugs from the first day.** Here it was done only in the
  fourth pass, and two gaps in the tests lived until then.
- **Run the review passes in a separate session** that has not seen the building. Here the same
  agent built and reviewed, which is why every pass started from a written question and from
  the running application, not from what the agent remembered.
- **After a change of structure, measure at once what a request costs.** The weakness in item 13
  lived for a whole pass.

## What the agent could and could not verify about Docker

The agent's environment had a Docker engine but no access to Docker Hub, so the real base
images could not be pulled. To still run the real thing, the agent built two local stand-in
images under the same names (`node:24-slim` from a Node binary, `postgres:17-alpine` from a
local PostgreSQL with the same environment variables and paths) and then ran the project's own
files as they are (plus one sandbox-only compose override that lets image builds reach the npm
registry): `docker compose up`, `docker compose down` followed by `up`, `./scripts/smoke.sh` and
`./scripts/test.sh`. That exercised the Dockerfile's four stages, the health checks, the
start-up order, the named volume, the read-only and unprivileged containers and both scripts.
The test suite, the build and a full simulated season were also run under Node 24 itself.

Not verified by the agent: the official images themselves (Debian's Node 24 image, PostgreSQL 17
on Alpine) and anything on arm64. That is what `./scripts/smoke.sh` on the developer's machine
is for.

### The run on the developer's machine

On 9 December 2026, before the history was recorded in git, `./scripts/smoke.sh` was run on a
MacBook Pro with Apple silicon (arm64) and the official images from Docker Hub. All five steps
passed: image build and start-up, the failure scenarios with their known answers, `down` and
`up` with the data kept, and a simulated season. The last lines of the output:

```text
19:16:35 season finished: 493 events delivered, 0 retries, 0 race(s) differ from ground truth
── smoke test passed
```

The simulator logs time in UTC. This covers what the agent could not check: the official
images and arm64. With the official images on amd64 the project has not been run.

## What made the agent's output checkable

- **Nothing is trusted because the agent says so.** Every claim about behaviour has a test,
  a scenario file or a screenshot behind it, and the agent reports which checks it ran.
- **Two independent sources of truth.** Hand-computed scenarios and the simulator's ground
  truth were written separately from the logic they check.
- **Small, pure rules.** A reviewer can read one function and its test without holding the
  rest of the system in mind.
- **Assumptions are written down where they are made.** A new assumption goes into
  `docs/decisions.*.md` in the same change as the code.
