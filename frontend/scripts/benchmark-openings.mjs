// Run npm run build first to pair bundle sizes with the dataset.
// Node timings of the actual model; browser timings/DOM require the E2E benchmark.
import { readFile, readdir, stat } from 'node:fs/promises';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import { build } from 'vite';

const path = process.argv[2] || 'src/openings/data.json';
const bytes = await readFile(path);
const { openings } = JSON.parse(bytes);
const compiled = await build({ configFile: false, logLevel: 'silent', build: {
  write: false, minify: false, target: 'es2022', lib: { entry: 'src/openings/model.ts', formats: ['es'] },
} });
const output = Array.isArray(compiled) ? compiled[0] : compiled;
const { buildIndex, searchOpenings, trainingPlan, startTraining, groupOpenings } = await import(
  `data:text/javascript;base64,${Buffer.from(output.output[0].code).toString('base64')}`);
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
let index;
const indexMs = [];
for (let run = 0; run < 3; run++) {
  const start = performance.now(); index = buildIndex(openings); indexMs.push(performance.now() - start);
}
const groupStart = performance.now();
const groups = groupOpenings(openings);
const groupingMs = performance.now() - groupStart;
const queries = ['C60 Ruy Lopez', 'caro kann', "queen's gambit", 'not a real opening', ''];
const searchMs = [];
for (let run = 0; run < 100; run++) {
  const start = performance.now(); searchOpenings(openings, queries[run % queries.length]); searchMs.push(performance.now() - start);
}
const planMs = [], selectionMs = [];
for (let i = 0; i < Math.min(30, openings.length); i++) {
  const opening = openings[Math.floor(i * openings.length / Math.min(30, openings.length))];
  const start = performance.now(); const plan = trainingPlan(index, opening); const planned = performance.now();
  startTraining(plan, 'w'); startTraining(plan, 'b');
  planMs.push(planned - start); selectionMs.push(performance.now() - start);
}
const bundle = [];
try {
  for (const name of await readdir('dist/assets')) if (name.endsWith('.js')) bundle.push({ name, bytes: (await stat(`dist/assets/${name}`)).size });
} catch { /* Build is an explicit separate gate. */ }
process.stdout.write(JSON.stringify({ dataset: path, lines: openings.length, positions: index.nodes.size,
  transitions: [...index.nodes.values()].reduce((sum, node) => sum + node.next.size, 0), jsonBytes: bytes.length, families: groups.length, groupingMs,
  indexMs, searchMedianMs: median(searchMs), searchMaxMs: Math.max(...searchMs),
  planMedianMs: median(planMs), planMaxMs: Math.max(...planMs),
  planAndBothStartsMedianMs: median(selectionMs), planAndBothStartsMaxMs: Math.max(...selectionMs),
  bundle, browserOpenMs: 'NOT_MEASURED', browserDom: 'NOT_MEASURED',
}, null, 2) + '\n');
