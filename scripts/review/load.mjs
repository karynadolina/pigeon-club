// Everything at once: what a checker looks like if it sends its whole scenario without waiting
// for answers. Sends one race and N arrivals as N + 1 simultaneous requests, then asks for the
// results. Every request must answer 200 and every bird must be in the results.
//
//   node scripts/review/load.mjs [N] [app url]      defaults: 5000, http://localhost:8080
//
// Writes into the application it is pointed at (race "load-<time>"), so use a throwaway stack.
const count = Number(process.argv[2] ?? 5000);
const appUrl = process.argv[3] ?? process.env.APP_URL ?? 'http://localhost:8080';
const headers = { 'content-type': 'application/json' };
if (process.env.INGEST_TOKEN) headers.authorization = `Bearer ${process.env.INGEST_TOKEN}`;

const raceId = `load-${Date.now()}`;
const events = [
  {
    type: 'race',
    race_id: raceId,
    release_at: '2026-06-01T06:00:00Z',
    entries: Array.from({ length: count }, (_, i) => ({ ring: `${raceId}-${i}`, loft_id: `${raceId}-loft` })),
    distances_m: { [`${raceId}-loft`]: 100_000 },
  },
];
for (let i = 0; i < count; i++) {
  events.push({
    type: 'arrival',
    timer_id: `${raceId}-timer-${i % 20}`,
    seq: i + 1,
    race_id: raceId,
    ring: `${raceId}-${i}`,
    clock: new Date(Date.UTC(2026, 5, 1, 8) + i * 1000).toISOString(),
  });
}

const answers = {};
const started = Date.now();
await Promise.all(
  events.map(async (event) => {
    let answer;
    try {
      const response = await fetch(`${appUrl}/events`, { method: 'POST', headers, body: JSON.stringify(event) });
      await response.arrayBuffer();
      answer = response.status;
    } catch (error) {
      answer = error.cause?.code ?? error.message;
    }
    answers[answer] = (answers[answer] ?? 0) + 1;
  }),
);
const sendMs = Date.now() - started;

// Right after such a burst a new connection can be refused for a moment (the operating system's
// queue of pending connections is full), so the read is tried a few times.
const readStarted = Date.now();
let results = [];
for (let attempt = 1; attempt <= 10; attempt++) {
  try {
    results = await (await fetch(`${appUrl}/races/${raceId}/results`)).json();
    break;
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
const ok = answers[200] === events.length && results.length === count;
console.log(
  `${events.length} simultaneous POSTs: ${JSON.stringify(answers)} in ${sendMs} ms ` +
    `(${Math.round((events.length / sendMs) * 1000)}/s); results: ${results.length} of ${count} birds ` +
    `in ${Date.now() - readStarted} ms — ${ok ? 'OK' : 'FAILED'}`,
);
process.exit(ok ? 0 : 1);
