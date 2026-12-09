# Security

[Українська](security.uk.md) · **English**

The application decides who won, so the thing to protect is the **integrity of results**; then
availability on a race day, then the club's data. This page says who could attack, what the
application does about it, what a security review of the finished code found, and what is still
open.

## Who could attack

| Who | What they can do |
| --- | --- |
| A stranger on the same network | send requests to the port |
| A web page a club member opens while the app runs nearby | make that member's browser send requests |
| A club member who wants a better result | control their own timer and send any request |
| A faulty sender | send garbage, huge or endlessly repeated requests |

## What the application does

| Threat | Protection | Where |
| --- | --- | --- |
| Another site posts events through a visitor's browser | a state-changing request with a foreign `Origin` or `Sec-Fetch-Site: cross-site` gets 403. Timers, scripts and curl send neither header and are not affected | `src/server/security.ts` |
| A page on a domain of its own that is pointed at this machine after it has loaded (DNS rebinding): to the browser, the page and the app are one site now | a state-changing request from a browser is accepted only under a name that cannot be re-pointed (an IP address, `localhost`, a name of the local network) or one listed in `ALLOWED_HOSTS`. Timers and scripts are not affected | `src/server/security.ts` |
| Another site reads the data or frames the UI | no CORS headers; `frame-ancestors 'none'` | `src/server/security.ts` |
| Script injection through a ring, timer or race id | React renders every value as text and the code has no HTML sink; the Content-Security-Policy allows scripts and styles only from the app itself, nothing inline | `web/src`, `src/server/security.ts` |
| SQL injection | every value reaches PostgreSQL as a query parameter; no SQL is assembled from input | `src/server/store.ts` |
| A ring made to look like another one (right-to-left override, zero-width characters) | ids cannot contain control or invisible characters | `src/server/validation.ts` |
| Oversized input, filling the disk | body ≤ 2 MB, id ≤ 200 characters, ≤ 20 000 entries and ≤ 5 000 lofts per race, ≤ 20 stored contradictory versions per key, request timeout 30 s, statement timeout 15 s | `src/server/validation.ts`, `app.ts`, `db.ts`, `store.ts` |
| Data shaped to make the computation slow | the derived view is computed in linear time for every shape tried: thousands of power losses, unknown rings, chained ring replacements, repeated entries | `src/domain`, `test/domain/hostile-data.test.ts` |
| An event the database cannot store, retried forever | such characters are refused with 400 at validation, before the database sees them | `src/server/validation.ts` |
| Internal details in error answers | a failure is answered with `{"error":"internal_error"}`; the detail goes to the log only | `src/server/security.ts` |
| A forged resend of an event under an existing `seq` | the first version stays in force, the other is kept as evidence, the timer gets an alert | `src/server/store.ts`, audit |
| Strangers sending events | optional shared secret: with `INGEST_TOKEN` set, `POST /events` needs `Authorization: Bearer <token>` | `src/server/security.ts` |
| A compromised app container | runs as a non-root user on a read-only filesystem with all capabilities dropped; the database publishes no port | `docker-compose.yml`, `Dockerfile` |
| Vulnerable dependencies | four runtime dependencies, exact versions in the lockfile, installed with `npm ci`; `npm audit` reports nothing | `package-lock.json` |

To require the token:

```sh
INGEST_TOKEN=choose-a-long-secret docker compose up
```

## What the review found

The review was done on the finished application: reading the code along each path a request
takes, probing a running instance, and feeding the computation deliberately awkward data.
Everything in this table is fixed and has a test in `test/server/security.test.ts` or
`test/domain/hostile-data.test.ts`. Findings 11–15 were made later, when the code was reread
line by line, and 16–20 in a second security review after all the changes; their tests are in the same files and in `test/server/http.test.ts` and
`test/server/validation.test.ts`.

| # | Severity | Finding | Fix |
| --- | --- | --- | --- |
| 1 | High | Any web page could inject events through a visitor's browser. The app accepts JSON with any `Content-Type` (useful for simple devices), and a `text/plain` POST is something a browser sends to another site without asking | cross-site browser requests are refused |
| 2 | High | Three computations grew with the square of the data when the data was shaped on purpose. 50 000 crafted events (a few megabytes of requests) made every read take 160 seconds; 30 000 fake power losses on one timer made it take 13 seconds | the computations are linear now: the same data takes under half a second (`test/domain/hostile-data.test.ts`) |
| 3 | Medium | An internal error was answered with the raw database message, and was not written to the log at all | generic answer, full detail in the log |
| 4 | Medium | A NUL byte or broken UTF-16 in an id made the database fail with 500. By the protocol the sender then retries forever. A lone surrogate was stored altered, so the honest retry looked like a contradictory event | such ids are refused with 400 |
| 5 | Medium | No limit on the length of an id or the size of lists | limits listed above |
| 6 | Low | Invisible and direction-changing characters were accepted in ids | refused |
| 7 | Low | No security headers and no Content-Security-Policy | added |
| 8 | Low | A race id longer than 100 characters was stored, but its results could not be requested (router limit) | router limit raised to match the id limit |
| 9 | Low | Every contradictory version of an event was stored, without limit | at most 20 per key |
| 10 | Info | The log line about a contradictory event contained the whole event, and a rejected event could echo back field names of any length | the log says only what kind of event; at most ten problems are reported, each cut to 300 characters |
| 11 | Medium | More than about 125 000 birds in one loft (or as many races of one bird) overflowed the stack in `Math.max(...values)`. After that every read, the official results included, answered 500 for as long as the data stayed in the database; a sender needs a few minutes of posting for it | the maximum is computed in a loop; test with 200 000 |
| 12 | Low | A failed database read was remembered: after one failure every read answered 500 until a new event came in | a failed read is not kept, the next request tries again |
| 13 | Low | An impossible date (30 February) quietly became another date, so a corrupted event produced a wrong time and speed instead of a refusal | own time parser; 400 for impossible values |
| 14 | Info | Any unknown address, a typo in an API path included, returned the UI page with status 200 | only the UI's own addresses serve the page; everything else is a JSON 404 |
| 15 | Low | The official results were built in the same pass as the audit and the season table, so any fault there (like finding 11) took the mandatory endpoint down as well | results are computed from a separate minimal core; test `test/server/isolation.test.ts` |
| 16 | High | The protection against requests from other sites (finding 1) could be bypassed with DNS rebinding: a page on the attacker's domain, re-pointed at the app's address, has the same origin as far as the browser can tell, so its POST was accepted. Without the token (the default run) any open web page could send events | a state-changing request from a browser is accepted only under a name that cannot be re-pointed, or one listed in `ALLOWED_HOSTS` |
| 17 | Medium | After the official results were separated (finding 15) they were recomputed for every request: 77 ms for a race of 20 000 birds, and 200 simultaneous reads stalled the app for 12 s. Reading needs no rights at all | the result of a race is remembered until the next new event: 6 ms and 0.8 s; unknown ids are not remembered |
| 18 | Low | Every request that came after a new event started its own read of the whole database (up to ten at once). A sender that alternates an event and a read multiplied the load by the number of requests | one read runs and one more waits; it serves everybody who was waiting for it |
| 19 | Low | `/api/overview` counted three event tables in full on every request | the number of events is taken from the data already loaded |
| 20 | Info | A timer id ended up in the `id` attribute of a page element nothing used; a host name from the request was echoed back without a length limit | the attribute is gone; the name is cut |

Checked and found in order: SQL injection, path traversal out of the web folder, prototype
pollution through `__proto__` and `constructor` keys, HTML sinks in the UI, backtracking in the
validation patterns, `npm audit`.

## What is still open

These are limits of the design or of the protocol, not bugs. Each says what it would take.

1. **Senders are not told apart.** Without the token anyone on the network can send events.
   With it, every holder can still send events for any timer: a member can post under a rival's
   `timer_id`, even take a `seq` before the real event arrives. The audit then shows a
   contradictory event, but cannot say which version is the real one. *Needs a key per timer,
   sent as an HTTP header; the protocol's JSON has no place for it.*
2. **A clock check is the timer's own word.** The judge's check reaches the app as an event from
   the timer. An owner who can send events can forge a check and shift a whole stretch of their
   clock. A later genuine check exposes it (the audit reports checks that disagree); if none
   follows, nothing does. *Needs checks submitted or signed by the judge.*
3. **No TLS.** Events, results and the token travel in clear text. *Put a TLS-terminating
   reverse proxy in front.*
4. **No rate limiting.** A sender can flood the app, and every new event makes the next read
   recompute everything. It was left out on purpose: an honest timer that was offline for hours
   sends a burst of thousands of events, and throttling it would delay results. There is no
   limit on the number of connections or on the volume of simultaneous answers either. *Do it
   at the proxy, per sender, once senders are identified.*
5. **Reading is open.** Anyone who can reach the port sees results and the audit; a hostile page
   using DNS rebinding could read them too (it cannot write: finding 16). Reading was left open
   on purpose: otherwise the UI would stop opening under any public name without configuration.
   *Proxy with a fixed host name, or authentication for people.*
6. **The port is published on all network interfaces,** so timers in the club's network can
   reach it. *For use on one machine, change the mapping in `docker-compose.yml` to
   `'127.0.0.1:8080:8080'`.*
7. **Database account.** The password is a fixed local one and the app's account owns the schema
   because it runs the migrations. The database is reachable only inside the compose network.
   *For production: a secret from the environment and a separate account for migrations.*
8. **Images are pinned by tag, not by digest.** *Pin digests for a reproducible supply chain.*
9. **Registry signatures were not verified.** `npm audit signatures` needs network access the
   review environment did not have. *Run it once on a development machine.*
10. **Ids that look alike.** Invisible characters are refused, but a Latin `A` and a Cyrillic
    `А` are different rings that cannot be told apart on screen; the same goes for the
    different ways Unicode can write one letter. Results are not affected (exact strings are
    compared), but a ring typed in the other keyboard layout will look like "the bird did not
    arrive" plus an unknown ring. *Needs a club rule for the format of rings; validation can
    then be narrowed to it.*
11. **The database container is not restricted the way the application container is,** and no
    container has a memory limit. The official PostgreSQL image needs rights at start that the
    application does not. *For production: a dedicated user, resource limits.*

## How to repeat the check

```sh
docker compose --profile test run --rm tests   # includes test/server/security.test.ts
npm audit && npm audit signatures
curl -si -X POST localhost:8080/events -H 'content-type: text/plain' -H 'Origin: http://evil.example' \
  -d '{"type":"ring_replaced","old_ring":"A","new_ring":"B"}'    # expect 403
curl -sI localhost:8080/ | grep -i content-security-policy
node scripts/review/security-probes.mjs   # forged Origin and Host, broken bodies, path tricks: every probe must get the safe answer
node scripts/review/load.mjs 5000         # 5001 simultaneous requests: each must get 200 (both scripts write into the running app)
```
