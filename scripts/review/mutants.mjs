// "Test the tests": break one rule at a time and make sure some test notices.
//
//   DATABASE_URL=postgres://… node scripts/review/mutants.mjs        (all tests)
//   node scripts/review/mutants.mjs --unit                           (everything that needs no database)
//   … --only security.ts                                             (only bugs whose file or description contains the text)
//
// Each mutant below is a deliberate bug. The script applies it to a temporary copy of the
// sources, runs the test suite there and reports whether the suite failed (the mutant was
// "killed") or passed (it "survived", which means a rule is not pinned by any test).
// It never touches the working tree.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const unitOnly = process.argv.includes('--unit');
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;

// One line per deliberate bug reads better than the eight lines Prettier would make of each.
// prettier-ignore
const mutants = [
  // ── which entry counts ──
  { file: 'src/domain/results.ts', find: 'if (t.at > releaseAt) afterRelease.push(arrival);', replace: 'if (t.at >= releaseAt) afterRelease.push(arrival);', why: 'an entry at the very moment of the release counts' },
  { file: 'src/domain/results.ts', find: 'afterRelease.sort((a, b) => exactAt(a) - exactAt(b) || byTimerAndSeq(a, b));', replace: 'afterRelease.sort((a, b) => exactAt(b) - exactAt(a) || byTimerAndSeq(a, b));', why: 'the last entry after the release counts instead of the first' },
  { file: 'src/domain/results.ts', find: 'if (event.raceId !== race.raceId) continue;', replace: '', why: 'arrivals of other races count' },
  { file: 'src/domain/results.ts', find: 'return notBefore === null || notBefore < exactAt(first);', replace: 'return false;', why: 'an untimed first entry is silently replaced by a later timed one' },
  { file: 'src/domain/results.ts', find: "if (blocking.length > 0) return { ...base, status: 'unverified' };", replace: '', why: 'a bird with only an untimed entry is reported as not arrived' },
  { file: 'src/domain/results.ts', find: '} else if (t.notAfter !== null && t.notAfter <= releaseAt) {', replace: '} else if (false) {', why: 'an untimed entry that provably precedes the release still blocks the result' },
  { file: 'src/domain/results.ts', find: 'const candidates = exact ? [exact] : (byBird.get(rings.birdId(event.ring)) ?? []);', replace: 'const candidates = byBird.get(rings.birdId(event.ring)) ?? [];', why: 'the exact ring no longer wins over linked rings' },
  { file: 'src/domain/results.ts', find: 'const entry = candidates.length === 1 ? candidates[0]! : null;', replace: 'const entry = candidates.length >= 1 ? candidates[0]! : null;', why: 'an ambiguous ring is credited to the first candidate (a guess)' },
  { file: 'src/domain/results.ts', find: '} else if (raceLofts.has(event.timerId) && event.timerId !== entry.loftId) {', replace: '} else if (false) {', why: 'an entry into another loft counts as coming home' },
  { file: 'src/domain/results.ts', find: '} else if (raceLofts.has(event.timerId) && event.timerId !== entry.loftId) {', replace: '} else if (event.timerId !== entry.loftId) {', why: 'only a timer named after the loft counts, all other timers are ignored' },
  { file: 'src/domain/results.ts', find: "return a.ring < b.ring ? -1 : a.ring > b.ring ? 1 : 0;", replace: 'return 0;', why: 'exact ties are left in input order' },
  { file: 'src/domain/results.ts', find: "if (first.ring !== entry.ring) notes.push('ring_replaced');", replace: '', why: 'a replaced ring is not noted' },
  // ── clock ──
  { file: 'src/domain/clock.ts', find: 'if (epoch.index === 0) continue; // the protocol says the clock is right before the first power loss', replace: '', why: 'a check before any power loss shifts the clock' },
  { file: 'src/domain/clock.ts', find: 'const check = epoch.checks[0];', replace: 'const check = epoch.checks[epoch.checks.length - 1];', why: 'the last clock check wins instead of the first' },
  { file: 'src/domain/clock.ts', find: 'epoch.offsetMs = check.trueTime - check.clock;', replace: 'epoch.offsetMs = check.clock - check.trueTime;', why: 'the clock correction has the wrong sign' },
  { file: 'src/domain/clock.ts', find: "if (e.kind === 'power_on') {", replace: 'if (false) {', why: 'a power loss does not start a new stretch of clock' },
  { file: 'src/domain/clock.ts', find: 'notBefore: lower === null ? null : lower + sinceEpochStart,', replace: 'notBefore: lower,', why: 'the lower bound ignores time elapsed since the power-on' },
  { file: 'src/domain/clock.ts', find: 'notAfter: upper === null ? null : upper - untilEpochEnd,', replace: 'notAfter: upper,', why: 'the upper bound ignores time still to elapse before the next power loss' },
  { file: 'src/domain/clock.ts', find: 'if (epoch.offsetMs !== null && last) lastKnown = last.clock + epoch.offsetMs;', replace: 'if (last) lastKnown = last.clock + (epoch.offsetMs ?? 0);', why: 'an unchecked stretch is used as a known moment for its neighbours' },
  { file: 'src/domain/clock.ts', find: 'if (Math.abs(deviationMs) > CHECK_TOLERANCE_MS) {\n          anomalies.push({ type: \'initial_clock_mismatch\'', replace: 'if (false) {\n          anomalies.push({ type: \'initial_clock_mismatch\'', why: 'a wrong clock before any power loss is not reported' },
  { file: 'src/domain/clock.ts', find: 'if (current.clock < previous.clock) {', replace: 'if (false) {', why: 'a clock that jumps back is not reported' },
  // ── speed ──
  { file: 'src/domain/speed.ts', find: 'const hundredths = (2n * numerator + denominator) / (2n * denominator);', replace: 'const hundredths = numerator / denominator;', why: 'speed is truncated instead of rounded' },
  { file: 'src/domain/speed.ts', find: 'return lhs === rhs ? 0 : lhs > rhs ? -1 : 1;', replace: 'return lhs === rhs ? 0 : lhs > rhs ? 1 : -1;', why: 'slowest first' },
  // ── rings ──
  { file: 'src/domain/rings.ts', find: 'if (rootA !== rootB) this.parent.set(rootA, rootB);', replace: '', why: 'ring replacements link nothing' },
  // ── audit and season ──
  { file: 'src/domain/club.ts', find: 'settled: now !== null && now - race.releaseAt >= options.settleAfterMs,', replace: 'settled: true,', why: 'a bird is "lost" while the race is still going on' },
  { file: 'src/domain/season.ts', find: '.filter(([ring, races]) => races >= 2 && !seenWhenHome.has(ring))', replace: '.filter(([, races]) => races >= 2)', why: 'the new-ring hint ignores that the bird came home while the other ring was seen' },
  { file: 'src/domain/season.ts', find: 'values.reduce((max, v) => (v > max ? v : max), -Infinity);', replace: 'Math.max(...values);', why: 'a loft with 200 000 birds overflows the stack and takes every page down' },
  // ── reading events ──
  { file: 'src/server/validation.ts', find: 'if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;', replace: '', why: '30 February is quietly read as 2 March' },
  { file: 'src/server/validation.ts', find: 'date.setUTCFullYear(year, month - 1, day);', replace: 'date.setTime(Date.UTC(year, month - 1, day));', why: 'a reset clock showing the year 0099 is read as 1999' },
  { file: 'src/server/validation.ts', find: "const ms = date.getTime() - (zone.startsWith('-') ? -1 : 1) * offsetMinutes * 60_000;", replace: "const ms = date.getTime() + (zone.startsWith('-') ? -1 : 1) * offsetMinutes * 60_000;", why: 'a time zone offset is applied in the wrong direction' },
  { file: 'src/server/app.ts', find: 'loaded.results.set(raceId, rows);', replace: '', why: 'asking for the same results again recomputes them every time, so cheap requests can keep the app busy' },
  { file: 'src/server/app.ts', find: 'if (!result) return null;', replace: 'if (!result) { loaded.results.set(raceId, []); return null; }', why: 'every invented race id is remembered, so a reader can fill the memory' },
  // ── server (need the database) ──
  { file: 'src/server/app.ts', find: 'const results = await club.results(request.params.raceId);', replace: 'const results = (await club.view()).races.length >= 0 ? await club.results(request.params.raceId) : null;', why: 'a fault in the audit or the season table takes the official results down with it' },
  { file: 'src/server/app.ts', find: "if (outcome !== 'duplicate') club.invalidate();", replace: '', why: 'results are served from a stale cache after new events', db: true },
  { file: 'src/server/app.ts', find: 'if (this.running === running) this.running = null;', replace: '', why: 'one failed read of the database is remembered and every later request fails too', db: true },
  { file: 'src/server/app.ts', find: 'this.waiting ??= (this.running?.load ?? Promise.resolve())', replace: 'this.waiting = (this.running?.load ?? Promise.resolve())', why: 'every request that arrives during a load starts a load of its own' },
  { file: 'src/server/app.ts', find: 'if (this.running?.version === this.version) return this.running.load;', replace: 'if (this.running) return this.running.load;', why: 'a read that began before an event was stored answers a request made after it' },
  { file: 'src/server/store.ts', find: 'if (existing && fingerprint(existing) === fingerprint(event)) return this.count(\'duplicate\');', replace: "if (existing) return this.count('duplicate');", why: 'a contradictory resend is treated as a harmless duplicate', db: true },
  { file: 'src/server/validation.ts', find: ".refine((text) => !UNSAFE_IN_ID.test(text), 'must not contain control or invisible characters');", replace: ';', why: 'ids may contain control and invisible characters', db: true },
  { file: 'src/server/security.ts', find: 'if (from.host.toLowerCase() !== host.host.toLowerCase()) return crossSite;', replace: '', why: 'another site can post events through a browser', db: true },
  { file: 'src/server/app.ts', find: "app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found' }));", replace: "app.setNotFoundHandler((_request, reply) => reply.sendFile('index.html'));", why: 'a mistyped address gets a web page with status 200', db: true },
  { file: 'src/server/security.ts', find: 'if (cannotBeRebound(host.hostname) || trustedHosts.has(bareName(host.hostname))) return null;', replace: 'return null;', why: 'a page on a domain pointed at this machine (DNS rebinding) can post events through a browser', db: true },
  { file: 'src/server/security.ts', find: "return reply.code(500).send({ error: 'internal_error' });", replace: 'return reply.code(500).send({ error: error.message });', why: 'internal error text reaches the client', db: true },
];

const work = mkdtempSync(path.join(tmpdir(), 'pigeon-mutants-'));
for (const item of ['src', 'test', 'migrations', 'package.json', 'tsconfig.json', 'vitest.config.ts']) {
  cpSync(path.join(root, item), path.join(work, item), { recursive: true });
}
symlinkSync(path.join(root, 'node_modules'), path.join(work, 'node_modules'));

// The three test files that need PostgreSQL; everything else runs without a database.
const databaseTests = ['http', 'scenarios', 'security'].flatMap((name) => ['--exclude', `test/server/${name}.test.ts`]);
const runTests = () =>
  spawnSync('npx', ['vitest', 'run', ...(unitOnly ? databaseTests : [])], { cwd: work, encoding: 'utf8' });

let survived = 0;
try {
  if (runTests().status !== 0) throw new Error('the unmodified sources do not pass; fix that first');
  for (const mutant of mutants) {
    if (unitOnly && mutant.db) continue;
    if (only && !mutant.file.includes(only) && !mutant.why.includes(only)) continue;
    const file = path.join(work, mutant.file);
    const original = readFileSync(file, 'utf8');
    if (original.split(mutant.find).length !== 2)
      throw new Error(`mutant no longer matches ${mutant.file}: ${mutant.find}`);
    writeFileSync(file, original.replace(mutant.find, mutant.replace));
    const killed = runTests().status !== 0;
    writeFileSync(file, original);
    if (!killed) survived++;
    console.log(`${killed ? 'killed  ' : 'SURVIVED'}  ${mutant.why}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(
  survived === 0 ? 'Every deliberate bug was caught by a test.' : `${survived} deliberate bug(s) went unnoticed.`,
);
process.exit(survived === 0 ? 0 : 1);
