// Pokes a running application the way an outsider would and checks that every answer is the safe one.
//
//   node scripts/review/security-probes.mjs [app url]        default: http://localhost:8080
//
// It sends raw requests (forged Host and Origin headers, broken and oversized bodies, path
// tricks), which fetch() does not allow. It stores a handful of events under ids starting with
// "probe-", so point it at a throwaway stack. The same cases are pinned by
// test/server/security.test.ts; this script shows them on the real thing, behind Docker's network.
import http from 'node:http';

const app = new URL(process.argv[2] ?? process.env.APP_URL ?? 'http://localhost:8080');
const token = process.env.INGEST_TOKEN;
const run = `probe-${Date.now().toString(36)}`;

function request(method, path, { headers = {}, body } = {}) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: app.hostname,
        port: app.port || 80,
        method,
        path,
        headers: { ...headers, ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }) },
        setHost: !('host' in headers),
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }),
        );
      },
    );
    req.on('error', (error) => resolve({ status: 0, headers: {}, text: String(error.code ?? error.message) }));
    req.end(body);
  });
}

const json = { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) };
const post = (event, headers = {}) =>
  request('POST', '/events', {
    headers: { ...json, ...headers },
    body: typeof event === 'string' ? event : JSON.stringify(event),
  });
const replacement = (n) => ({ type: 'ring_replaced', old_ring: `${run}-a${n}`, new_ring: `${run}-b${n}` });

let failed = 0;
function check(what, ok, got) {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}${ok ? '' : `   → got ${got}`}`);
}
const expectStatus = (what, response, ...allowed) =>
  check(what, allowed.includes(response.status), `${response.status} ${response.text.slice(0, 120)}`);

// ── who may write ──
expectStatus('a script without browser headers can post', await post(replacement(1)), 200);
expectStatus(
  'a page on another site cannot',
  await post(replacement(2), { origin: 'http://evil.example', 'content-type': 'text/plain' }),
  403,
);
expectStatus(
  'nor a page from another port of this machine',
  await post(replacement(3), { origin: `http://${app.hostname}:1` }),
  403,
);
expectStatus('nor a sandboxed frame (Origin: null)', await post(replacement(4), { origin: 'null' }), 403);
expectStatus(
  'nor a request the browser labels cross-site',
  await post(replacement(5), { 'sec-fetch-site': 'cross-site' }),
  403,
);
expectStatus(
  'nor a page on its own domain pointed at this machine (DNS rebinding)',
  await post(replacement(6), { host: 'pigeons.evil.example:8080', origin: 'http://pigeons.evil.example:8080' }),
  403,
);
if (token) {
  expectStatus(
    'without the token nothing is accepted',
    await request('POST', '/events', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(replacement(7)),
    }),
    401,
  );
}

// ── other sites cannot read through a browser ──
const withOrigin = await request('GET', '/api/races', { headers: { origin: 'http://evil.example' } });
check(
  'no CORS headers on reads',
  withOrigin.headers['access-control-allow-origin'] === undefined,
  withOrigin.headers['access-control-allow-origin'],
);
const preflight = await request('OPTIONS', '/events', {
  headers: { origin: 'http://evil.example', 'access-control-request-method': 'POST' },
});
check(
  'no CORS headers on a preflight',
  preflight.headers['access-control-allow-origin'] === undefined,
  preflight.headers['access-control-allow-origin'],
);

// ── headers on every kind of answer ──
for (const path of ['/', '/api/races', `/races/${run}/results`, '/no-such-page']) {
  const response = await request('GET', path);
  const h = response.headers;
  check(
    `security headers on ${path}`,
    /default-src 'self'/.test(h['content-security-policy'] ?? '') &&
      h['x-content-type-options'] === 'nosniff' &&
      h['x-frame-options'] === 'DENY',
    JSON.stringify({
      csp: h['content-security-policy'],
      nosniff: h['x-content-type-options'],
      frame: h['x-frame-options'],
    }),
  );
}

// ── files outside the web folder ──
for (const path of [
  '/../package.json',
  '/assets/../../package.json',
  '/%2e%2e/%2e%2e/package.json',
  '/assets/..%2f..%2fpackage.json',
  '/..%5c..%5cpackage.json',
  '/.env',
  '/.git/config',
  '/assets/',
]) {
  const response = await request('GET', path);
  check(
    `no file for ${path}`,
    response.status >= 400 && !response.text.includes('"dependencies"'),
    `${response.status} ${response.text.slice(0, 80)}`,
  );
}

// ── methods nobody defined ──
for (const [method, path] of [
  ['PUT', '/events'],
  ['DELETE', '/events'],
  ['PATCH', '/api/races'],
  ['DELETE', `/races/${run}/results`],
]) {
  expectStatus(`${method} ${path} does nothing`, await request(method, path, { headers: json, body: '{}' }), 404, 405);
}

// ── bodies meant to break the parser ──
expectStatus('broken JSON', await post('{"type": "race", '), 400);
expectStatus('an empty body', await post(''), 400);
expectStatus('JSON nested 200 000 levels deep', await post('['.repeat(200_000)), 400);
expectStatus(
  'a body over the size limit',
  await post(JSON.stringify({ type: 'race', pad: 'x'.repeat(3 * 1024 * 1024) })),
  413,
);
expectStatus(
  'a number too large to be a number',
  await post('{"type":"arrival","timer_id":"t","seq":1e999,"ring":"r","clock":"2026-06-01T08:00:00Z"}'),
  400,
);
expectStatus(
  'a "__proto__" key',
  await post(
    `{"type":"race","race_id":"${run}-proto","release_at":"2026-06-01T06:00:00Z","entries":[],"distances_m":{"__proto__":{"polluted":1},"constructor":5}}`,
  ),
  200,
);
expectStatus(
  'a header block of 100 kB',
  await request('GET', '/health', { headers: { 'x-padding': 'x'.repeat(100_000) } }),
  431,
);

// ── ids that could hurt the database, the log or the screen ──
const arrival = (ring) => ({
  type: 'arrival',
  timer_id: `${run}-timer`,
  seq: 1,
  race_id: `${run}-race`,
  ring,
  clock: '2026-06-01T08:00:00Z',
});
expectStatus('a NUL byte in an id', await post(arrival('A\u0000B')), 400);
expectStatus('a line break in an id', await post(arrival('A\nB')), 400);
expectStatus('a direction override in an id', await post(arrival('UA‮1000-62-AU')), 400);
expectStatus('an id of 201 characters', await post(arrival('x'.repeat(201))), 400);
expectStatus('an impossible date', await post({ ...arrival('r'), clock: '2026-02-30T08:00:00Z' }), 400);

const sql = `${run}'; DROP TABLE races; --`;
const script = `${run}<script>alert(1)</script>`;
expectStatus(
  'SQL and HTML in ids are stored as plain text',
  await post({
    type: 'race',
    race_id: sql,
    release_at: '2026-06-01T06:00:00Z',
    entries: [{ ring: script, loft_id: 'L' }],
    distances_m: { L: 100000 },
  }),
  200,
);
await post({
  type: 'arrival',
  timer_id: `${run}-timer`,
  seq: 2,
  race_id: sql,
  ring: script,
  clock: '2026-06-01T08:00:00Z',
});
const results = await request('GET', `/races/${encodeURIComponent(sql)}/results`);
check(
  'and come back as JSON, never as a page',
  results.status === 200 &&
    /^application\/json/.test(results.headers['content-type'] ?? '') &&
    JSON.parse(results.text)[0]?.ring === script,
  `${results.status} ${results.headers['content-type']} ${results.text.slice(0, 80)}`,
);

// ── errors say nothing about the inside ──
const rejected = await post({ type: 'nonsense' });
check(
  'a rejected event is answered without internals',
  rejected.status === 400 && !/at .*\.(js|ts):\d+|node_modules|postgres/i.test(rejected.text),
  rejected.text.slice(0, 160),
);

expectStatus('and after all of this the application is still healthy', await request('GET', '/health'), 200);
console.log(failed === 0 ? 'Every probe got the safe answer.' : `${failed} probe(s) got an unsafe answer.`);
process.exit(failed === 0 ? 0 : 1);
