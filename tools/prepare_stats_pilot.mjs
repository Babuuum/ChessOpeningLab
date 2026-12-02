// Offline manifest only. Uses the existing chess.js, never starts frontend/network.
import { createRequire } from 'node:module';
import { readFile, mkdir, open, link, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { Chess } = require('chess.js');
const bytes = await readFile(resolve(root, 'frontend/src/openings/data.json'));
const data = JSON.parse(bytes);
const key = game => game.fen().split(' ').slice(0, 4).join(' ');
const sha = value => createHash('sha256').update(value).digest('hex');
const graph = new Map();
function remember(game) { const k = key(game); if (!graph.has(k)) graph.set(k, new Set()); return graph.get(k); }
for (const opening of data.openings) {
  const game = new Chess(); remember(game);
  for (const uci of opening.moves) {
    remember(game).add(uci);
    game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); remember(game);
  }
}
const positions = new Map();
function add(label, moves) {
  const game = new Chess();
  for (const uci of moves) game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  const k = key(game);
  if (!graph.has(k)) throw Error('Pilot position not in DATA-01');
  if (positions.has(k)) { positions.get(k).labels.push(label); return; }
  const legalMoves = {};
  for (const move of game.moves({ verbose: true })) {
    const uci = move.from + move.to + (move.promotion || '');
    const apiUcis = [uci];
    // Explorer/Rust UCI may encode castling as king-to-rook; preserve both forms.
    if (move.isKingsideCastle()) apiUcis.push(move.from + 'h' + move.from[1]);
    if (move.isQueensideCastle()) apiUcis.push(move.from + 'a' + move.from[1]);
    legalMoves[uci] = { san: move.san, apiUcis };
  }
  positions.set(k, { id: 'position-' + sha(k), positionKey: k, fen: k + ' 0 1', labels: [label],
    legalMoves, catalogMoves: [...graph.get(k)].sort() });
}
add('Initial position', []); add('After e4', ['e2e4']);
for (const name of ['Sicilian Defense', 'French Defense', 'Caro-Kann Defense', "Queen's Gambit Declined",
  "King's Indian Defense", 'Ruy Lopez', 'English Opening', "King's Gambit"]) {
  const opening = data.openings.filter(o => o.name === name).sort((a, b) => a.moves.length - b.moves.length || a.id.localeCompare(b.id))[0];
  if (!opening) throw Error(`Missing confirmed family: ${name}`);
  add(name, opening.moves);
}
add('QGD transposed: c4 e6 d4 d5', ['c2c4', 'e7e6', 'd2d4', 'd7d5']);
const manifest = { schemaVersion: 1, catalog: { sourceCommit: data.source.commit,
  dataSha256: sha(bytes), positions: graph.size, transitions: [...graph.values()].reduce((sum, moves) => sum + moves.size, 0) },
  positions: [...positions.values()] };
if (manifest.positions.length !== 10) throw Error('Pilot must contain exactly 10 unique positions');
const target = resolve(process.argv[2] || resolve(root, '.local-data/stats-pilot.json'));
if (target.startsWith(resolve(root, 'frontend') + '/') || target.startsWith(resolve(root, '.git') + '/')) throw Error('Keep manifests outside frontend/Git internals');
await mkdir(dirname(target), { recursive: true, mode: 0o700 });
const temporary = target + `.pending-${process.pid}`;
try {
  const file = await open(temporary, 'wx', 0o600);
  try {
    await file.writeFile(JSON.stringify(manifest, null, 2) + '\n');
    await file.sync();
  } finally { await file.close(); }
  // Atomic publish with no replacement of an existing manifest.
  await link(temporary, target);
} finally { await unlink(temporary); }
process.stdout.write(JSON.stringify({ result: 'PREPARED_OFFLINE', positions: positions.size, catalogPositions: graph.size, catalogEdges: manifest.catalog.transitions, bytes: (await readFile(target)).length }) + '\n');
