// Offline full-graph replay and sealed manifests. Never calls Explorer.
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile, rename, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { Chess } = require('chess.js');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => JSON.stringify(value) + '\n';
const key = game => game.fen().split(' ').slice(0, 4).join(' ');

export function planFromData(bytes) {
  const data = JSON.parse(bytes);
  const graph = new Map();
  function node(k) { if (!graph.has(k)) graph.set(k, new Map()); return graph.get(k); }
  const initial = key(new Chess()); node(initial);
  for (const opening of data.openings) {
    let from = initial;
    for (const uci of opening.moves) {
      const edges = node(from);
      if (!edges.has(uci)) {
        const game = new Chess(from + ' 0 1');
        game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        edges.set(uci, key(game)); node(key(game));
      }
      from = edges.get(uci);
    }
  }
  const catalog = { sourceCommit: data.source.commit, dataSha256: sha(bytes), positions: graph.size,
    transitions: [...graph.values()].reduce((sum, edges) => sum + edges.size, 0) };
  const graphRows = [...graph.keys()].sort().map(positionKey => ({ positionKey, catalogMoves: [...graph.get(positionKey).keys()].sort() }));
  const positions = graphRows.filter(row => row.catalogMoves.length).map(row => {
    const game = new Chess(row.positionKey + ' 0 1'), legalMoves = {};
    for (const move of game.moves({ verbose: true })) {
      const uci = move.from + move.to + (move.promotion || ''), apiUcis = [uci];
      if (move.isKingsideCastle()) apiUcis.push(move.from + 'h' + move.from[1]);
      if (move.isQueensideCastle()) apiUcis.push(move.from + 'a' + move.from[1]);
      legalMoves[uci] = { san: move.san, apiUcis };
    }
    if (row.catalogMoves.some(uci => !legalMoves[uci])) throw Error('Illegal catalog edge');
    return { id: 'position-' + sha(row.positionKey), ...row, fen: row.positionKey + ' 0 1', legalMoves };
  });
  const files = new Map([['graph.json', encode(graphRows)]]), batches = [];
  for (let offset = 0; offset < positions.length; offset += 20) {
    const file = `batch-${String(batches.length).padStart(4, '0')}.json`;
    const rows = positions.slice(offset, offset + 20);
    const content = encode({ schemaVersion: 1, catalog, positions: rows });
    files.set(file, content); batches.push({ file, sha256: sha(content), positions: rows.length });
  }
  const metadata = { schemaVersion: 1, catalog, graphSha256: sha(files.get('graph.json')),
    requiredPositions: positions.length, terminalPositions: graph.size - positions.length, batches };
  const index = { ...metadata, planId: 'plan-' + sha(encode(metadata)) };
  files.set('plan.json', encode(index));
  return { files, index };
}

async function main() {
  const args = process.argv.slice(2), check = args[0] === '--check';
  const target = resolve(args[check ? 1 : 0] || resolve(root, '.local-data/stats-batch-plan'));
  if (!target.startsWith(resolve(root, '.local-data') + '/') && !target.startsWith('/tmp/')) throw Error('Keep plan outside tracked sources');
  const { files, index } = planFromData(await readFile(resolve(root, 'frontend/src/openings/data.json')));
  if (check) {
    for (const [file, content] of files) if ((await readFile(resolve(target, file), 'utf8')) !== content) throw Error('Plan integrity mismatch');
  } else {
    // Publish a complete new directory only. Never overwrite an existing plan.
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    const temporary = target + `.pending-${process.pid}`;
    await mkdir(temporary, { mode: 0o700 });
    try {
      for (const [file, content] of files) await writeFile(resolve(temporary, file), content, { mode: 0o600, flag: 'wx' });
      await rename(temporary, target);
    } finally { await rm(temporary, { recursive: true, force: true }); }
  }
  process.stdout.write(JSON.stringify({ result: check ? 'VERIFIED_OFFLINE' : 'PLANNED_OFFLINE', planId: index.planId,
    positions: index.catalog.positions, requiredPositions: index.requiredPositions, terminalPositions: index.terminalPositions,
    batches: index.batches.length, catalogMoves: index.catalog.transitions,
    bytes: [...files.values()].reduce((sum, content) => sum + Buffer.byteLength(content), 0) }) + '\n');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
