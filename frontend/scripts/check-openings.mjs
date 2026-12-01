// One exhaustive process: source integrity, every line/edge, every training target/color.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import { Chess } from 'chess.js';
import { build } from 'vite';
import { parseTsv, selectAll } from '../src/openings/import.ts';
import { verifySource } from './opening-integrity.mjs';

const started = performance.now();
const lock = JSON.parse(await readFile('data/chess-openings/source.lock.json', 'utf8'));
const data = JSON.parse(await readFile('src/openings/data.json', 'utf8'));
const report = JSON.parse(await readFile('data/chess-openings/import-report.json', 'utf8'));
assert.equal(lock.commit, '3ba6b20d31b2e6125cb0e6a2e792f400717d9d39');
assert.equal(lock.license, 'CC0-1.0');
assert.equal(data.version, 2);
assert.equal(data.source.commit, lock.commit);
let sourceRows = 0, validRows = 0, rejectedRows = 0;
const rows = [];
for (const name of ['a.tsv', 'b.tsv', 'c.tsv', 'd.tsv', 'e.tsv', 'COPYING.txt']) {
  const bytes = await readFile(`data/chess-openings/${name}`);
  verifySource(bytes, lock.files[name], name);
  if (!name.endsWith('.tsv')) continue;
  const parsed = parseTsv(bytes.toString('utf8'), name);
  rows.push(...parsed.openings); sourceRows += parsed.rows; validRows += parsed.validRows; rejectedRows += parsed.rejected.length;
}
assert.deepEqual(data.openings, await selectAll(rows), 'Generated dataset differs from all unique source records');
assert.deepEqual([report.sourceRows, report.validRows, report.uniqueRows, report.duplicates, report.rejectedRows],
  [sourceRows, validRows, data.openings.length, validRows - data.openings.length, rejectedRows]);
const compiled = await build({ configFile: false, logLevel: 'silent', build: {
  write: false, minify: false, target: 'es2022', lib: { entry: 'src/openings/model.ts', formats: ['es'] },
} });
const output = Array.isArray(compiled) ? compiled[0] : compiled;
const { buildIndex, groupOpenings, positionKey, trainingPlan, startTraining, trainingComplete, trainMove } = await import(
  `data:text/javascript;base64,${Buffer.from(output.output[0].code).toString('base64')}`);
const index = buildIndex(data.openings);
assert.equal(index.paths.size, data.openings.length);
const groups = groupOpenings(data.openings);
assert.equal(groups.length, report.familyCount);
assert.deepEqual(Object.fromEntries(groups.map(group => [group.family, group.variants.length])), report.families);
assert.deepEqual(groups.flatMap(group => group.variants.map(line => line.id)).sort(), data.openings.map(line => line.id).sort());
const covered = new Set();
let cyclicLines = 0, maxTrainingPlies = 0;
for (const opening of data.openings) {
  try {
    const game = new Chess();
    const keys = [positionKey(game)];
    for (const uci of opening.moves) {
      const from = positionKey(game);
      const move = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      const edge = index.nodes.get(from).next.get(uci);
      assert.equal(edge.san, move.san); assert.equal(edge.to, positionKey(game));
      covered.add(JSON.stringify([from, uci])); keys.push(positionKey(game));
    }
    assert.deepEqual(index.paths.get(opening.id), keys);
    assert(index.nodes.get(positionKey(game)).names.some(alias => alias.id === opening.id), 'Missing terminal alias');
    if (new Set(keys).size < keys.length) cyclicLines++;
  } catch (error) { throw new Error(`Replay ${opening.id} ${opening.eco} ${opening.name}: ${error.message}`); }
}
const transitions = [...index.nodes.values()].reduce((sum, node) => sum + node.next.size, 0);
assert.equal(covered.size, transitions);
const reached = new Set([positionKey(new Chess())]);
for (const key of reached) for (const edge of index.nodes.get(key).next.values()) reached.add(edge.to);
assert.equal(reached.size, index.nodes.size, 'Unreachable graph node');
process.stdout.write(`PASS source/replay: ${data.openings.length} lines, ${index.nodes.size} positions, ${transitions} edges\n`);
for (let i = 0; i < data.openings.length; i++) {
  const opening = data.openings[i];
  try {
    const plan = trainingPlan(index, opening);
    assert.equal(plan.target, index.paths.get(opening.id).at(-1));
    for (const side of ['w', 'b']) {
      let state = startTraining(plan, side);
      const observed = new Chess(); const visited = new Set([positionKey(observed)]);
      let cursor = 0;
      function observe() {
        for (const san of state.moves.slice(cursor)) {
          observed.move(san);
          const key = positionKey(observed);
          assert(!visited.has(key), 'Training revisited a position'); visited.add(key);
        }
        cursor = state.moves.length;
      }
      observe();
      // Acyclic training must finish within the finite number of graph positions.
      while (!trainingComplete(plan, state)) {
        assert(visited.size <= index.nodes.size, 'Unbounded training');
        assert.equal(observed.turn(), side);
        const key = positionKey(observed);
        const edge = [...index.nodes.get(key).next.values()].find(candidate =>
          !visited.has(candidate.to) && (plan.distance.get(candidate.to) ?? Infinity) < plan.distance.get(key));
        assert(edge, 'No path towards chosen target');
        const result = trainMove(plan, state, edge.uci.slice(0, 2), edge.uci.slice(2, 4), edge.uci[4]);
        assert(result.accepted, result.message);
        assert(result.state.cursor > state.cursor, 'No progress');
        state = result.state; observe();
      }
      assert.equal(positionKey(observed), plan.target, 'Wrong training target');
      maxTrainingPlies = Math.max(maxTrainingPlies, cursor);
    }
  } catch (error) { throw new Error(`Training ${opening.id} ${opening.eco} ${opening.name}: ${error.message}`); }
  if ((i + 1) % 500 === 0) process.stdout.write(`Training progress: ${i + 1}/${data.openings.length}\n`);
}
process.stdout.write(JSON.stringify({ result: 'PASS', lines: data.openings.length, families: groups.length,
  positions: index.nodes.size, transitions, terminalAliasNodes: [...index.nodes.values()].filter(node => node.names.length > 1).length,
  cyclicSourceLines: cyclicLines, trainingCases: data.openings.length * 2, maxTrainingPlies,
  totalMs: performance.now() - started }, null, 2) + '\n');
