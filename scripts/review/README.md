# Review scripts

Scripts that checked the checks while this project was built. None of them is needed to run or
test the project: the regular checks are `./scripts/test.sh` and `./scripts/smoke.sh`.
They are kept because they are part of how the result was verified, and because the
[review workflow](../../docs/review-workflow.md) tells an agent when to run each of them.

| Script | The question it answers | Needs |
| --- | --- | --- |
| `mutants.mjs` | Do the tests really pin the rules? Plants deliberate bugs one at a time ("the last entry counts instead of the first", "the clock correction has the wrong sign", …); after each one some test must fail. | Node, `npm ci`, an empty PostgreSQL in `DATABASE_URL` (or `--unit` for the part without a database) |
| `load.mjs` | Is anything lost when a checker sends its whole scenario at once? One race and N arrivals as N + 1 simultaneous requests; every answer must be 200 and every bird in the results. | Node, a running application |
| `security-probes.mjs` | Does a running application give the safe answer to an outsider? Forged `Origin` and `Host` headers, broken and oversized bodies, path tricks, ids meant to hurt the database or the screen. | Node, a running application |
| `ui-check.py` | Does the UI work in a real browser? Console errors (a script or style blocked by the Content-Security-Policy shows up there) and sideways scrolling at desktop, tablet and phone width. Also retakes the README screenshots. | Python with Playwright, Chrome, `docker compose up` with the default season |
| `pick-seed.ts` | Which simulator seeds show every kind of finding within the races sent right after start? This is how the default `SIM_SEED` was chosen. | Node, `npm ci` |
| `format-scenarios.mjs` | Not a check: keeps `test/scenarios/*.json` at one event per line, which Prettier cannot do. | Node |

```sh
DATABASE_URL=postgres://user:password@localhost:5432/empty_db node scripts/review/mutants.mjs
node scripts/review/load.mjs 5000 http://localhost:8080
node scripts/review/security-probes.mjs http://localhost:8080
python3 scripts/review/ui-check.py http://localhost:8080 --screenshots docs/img
npx tsx scripts/review/pick-seed.ts 1 200
```

`mutants.mjs` and `pick-seed.ts` change nothing. `load.mjs` and `security-probes.mjs` write a
few events into the application they are pointed at, so point them at a throwaway stack.

## What they found

- **`mutants.mjs`.** The first run planted 30 bugs and 3 went unnoticed. Two were real gaps in
  the tests: the bounds of an unknown time when two unchecked stretches of clock follow each
  other, and the new-ring hint for a bird that did come home. The third changed nothing that can
  be observed, so it was dropped from the list. Tests were added, and every rule written since
  got its own deliberate bug; all of them are caught now.
- **`load.mjs`.** A limit on how long a request may wait for a free database connection would
  have answered part of a large burst with 500. The limit was removed: requests queue up and
  are all stored. 15 001 simultaneous requests were all answered 200, with every bird in the
  results.
- **`security-probes.mjs`.** Written for the second security review. Together with two
  measurements made next to it (the cost of one read of a large race, and writes interleaved
  with reads) it led to findings 16 to 19 in `docs/security.en.md`: a way around the
  cross-site protection through DNS rebinding, and reads that cost a recomputation each.
- **`ui-check.py`.** On a phone the sort buttons of the season page pushed the whole page
  sideways, and flight times wrapped onto two lines. It also confirms that the strict
  Content-Security-Policy blocks nothing the UI needs.
- **`pick-seed.ts`.** The seed used at first showed the loft that cheats only in race twelve,
  while the README promised it right after start. Of the seeds 1 to 120, five show everything
  within the first four races; the default is one of them and is pinned by
  `test/simulator/world.test.ts`.
