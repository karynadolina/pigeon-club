# Protocol reference

A working summary of the wire protocol from the task, with the rule this project derives from
each fact. The types are in `src/shared/protocol.ts`; ready-made examples are the JSON files in
`test/scenarios/`.

## Endpoints

| Request | Meaning |
| --- | --- |
| `POST /events` | One JSON event per request. A 2xx answer means the sender must not retry. |
| `GET /races/{race_id}/results` | Entered birds that arrived, fastest first: `[{ "ring": "UA-26-0001", "speed_m_per_min": 1234.56 }]` |

## Events

| `type` | Sender | Fields |
| --- | --- | --- |
| `race` | the club, before the start | `race_id`, `release_at`, `entries` (list of `{ ring, loft_id }`), `distances_m` (`loft_id` → metres) |
| `arrival` | a timer, for every entry of a bird into the loft | `timer_id`, `seq`, `race_id`, `ring`, `clock` |
| `power_on` | a timer, after a power loss | `timer_id`, `seq`, `clock` |
| `clock_check` | a timer, when a judge compares its clock with the real time | `timer_id`, `seq`, `clock`, `true_time` |
| `ring_replaced` | the bird's owner | `old_ring`, `new_ring` |

Times are ISO 8601 UTC, for example `2026-06-01T07:12:30Z`. `clock` is the time on the timer's
own clock. Offsets, fractions of a second and a missing `Z` are accepted; a date that does not
exist (30 February) is rejected with 400.

## Facts and the rules they lead to

| Fact from the task | Rule in this project | Where |
| --- | --- | --- |
| A sender repeats a request after an error or timeout, so the same event can come several times. | Ingest is idempotent: keys are `(timer_id, seq)`, `race_id`, `(old_ring, new_ring)`. A repeat answers 200 and changes nothing. | `src/server/store.ts` |
| Events come in any order; a timer can be silent for hours and then send everything. | Nothing is computed at ingest. Results are derived from all stored events when they are read. | `src/domain/club.ts` |
| `seq` grows within one timer; `(timer_id, seq)` is unique. | `seq` is the real order of a timer's events. It decides which stretch of clock an event belongs to. | `src/domain/clock.ts` |
| The timer records every entry: before the release, after it, repeated ones, birds that were not entered. | Per entered bird only the first entry strictly after the release counts. Everything else is listed as ignored or unknown. | `src/domain/results.ts` |
| The clock runs at the right speed and is right until the first power loss. | Before the first `power_on` the clock value is the real time. | `src/domain/clock.ts` |
| A power loss resets the clock; the timer sends `power_on`; later a judge's check produces `clock_check`. | Events between two power losses share one offset. It is known only if a `clock_check` exists between the same two power losses. | `src/domain/clock.ts` |
| A bird can lose its ring and get a new one; the owner may report it late or never. No ring changes during a race. | Reported replacements link rings into one bird. An arrival is credited to the entered bird it links to; the result is reported under the entered ring. Without a report there is no link and no guess. | `src/domain/rings.ts`, `src/domain/results.ts` |
| Every loft has a timer; each bird flies home, to its own loft. | The protocol does not link `timer_id` to `loft_id`. A timer that carries the id of one of the race's lofts is that loft's timer, and an entry into another loft does not count. A timer whose id is no loft's id counts for any bird. | `src/domain/results.ts` |
| `entries` holds the ring the bird was entered with. | `ring` in the results is exactly that value. | `src/domain/results.ts` |
| Speed is distance divided by flight time; `speed_m_per_min` has two decimals. | Exact decimal arithmetic, rounding half up; sorting uses the unrounded speed. | `src/domain/speed.ts` |

What the task leaves open, and what was decided, is in [decisions.en.md](decisions.en.md)
([українською](decisions.uk.md)).
