// Keeps test/scenarios/*.json readable: one event per line, a race spread over a few lines.
// Prettier would put every field on its own line and turn a 30-line scenario into 300, so these
// files are in .prettierignore and formatted by this script instead.
//
//   node scripts/review/format-scenarios.mjs            rewrites the files
//   node scripts/review/format-scenarios.mjs --check    only reports files that would change
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '../../test/scenarios');
const checkOnly = process.argv.includes('--check');

/** JSON on one line, with a space after every comma and colon that is not inside a string. */
const compact = (value) =>
  Array.isArray(value)
    ? `[${value.map(compact).join(', ')}]`
    : value && typeof value === 'object'
      ? `{${Object.entries(value)
          .map(([k, v]) => `${JSON.stringify(k)}: ${compact(v)}`)
          .join(', ')}}`
      : JSON.stringify(value);
const inner = (object) => compact(object).slice(1, -1);
const list = (items) => items.map((item, i) => item + (i < items.length - 1 ? ',' : ''));

function event(e, indent) {
  if (e.type !== 'race') return `${indent}{ ${inner(e)} }`;
  return [
    `${indent}{`,
    `${indent}  "type": "race", "race_id": ${compact(e.race_id)}, "release_at": ${compact(e.release_at)},`,
    `${indent}  "entries": [`,
    ...list(e.entries.map((entry) => `${indent}    { ${inner(entry)} }`)),
    `${indent}  ],`,
    `${indent}  "distances_m": { ${inner(e.distances_m)} }`,
    `${indent}}`,
  ].join('\n');
}

function format(scenario) {
  const steps = scenario.steps.map((step) =>
    [
      '    {',
      ...('note' in step ? [`      "note": ${compact(step.note)},`] : []),
      '      "events": [',
      step.events.map((e) => event(e, '        ')).join(',\n'),
      '      ],',
      '      "expected": {',
      ...list(
        Object.entries(step.expected).map(([race, rows]) =>
          rows.length === 0
            ? `        ${compact(race)}: []`
            : [
                `        ${compact(race)}: [`,
                rows.map((row) => `          { ${inner(row)} }`).join(',\n'),
                '        ]',
              ].join('\n'),
        ),
      ),
      '      }',
      '    }',
    ].join('\n'),
  );
  const why =
    'why' in scenario
      ? ['  "why": {', ...list(Object.entries(scenario.why).map(([k, v]) => `    ${compact(k)}: ${compact(v)}`)), '  }']
      : [];
  return (
    [
      '{',
      `  "name": ${compact(scenario.name)},`,
      `  "description": ${compact(scenario.description)},`,
      '  "steps": [',
      steps.join(',\n'),
      `  ]${why.length > 0 ? ',' : ''}`,
      ...why,
      '}',
    ].join('\n') + '\n'
  );
}

let changed = 0;
for (const name of readdirSync(dir)
  .filter((file) => file.endsWith('.json'))
  .sort()) {
  const file = path.join(dir, name);
  const before = readFileSync(file, 'utf8');
  const after = format(JSON.parse(before));
  if (JSON.stringify(JSON.parse(after)) !== JSON.stringify(JSON.parse(before)))
    throw new Error(`formatting would change the content of ${name}`);
  if (after === before) continue;
  changed++;
  console.log(`${checkOnly ? 'would reformat' : 'reformatted'} ${name}`);
  if (!checkOnly) writeFileSync(file, after);
}
if (changed === 0) console.log('all scenarios are formatted');
process.exit(checkOnly && changed > 0 ? 1 : 0);
