import { readFile, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { compare, parseTsv, selectAll } from '../src/openings/import.ts';
import { verifySource } from './opening-integrity.mjs';

const root = new URL('../data/chess-openings/', import.meta.url);
const lock = JSON.parse(await readFile(new URL('source.lock.json', root), 'utf8'));
if (!/^[a-f0-9]{40}$/.test(lock.commit) || lock.repository !== 'https://github.com/lichess-org/chess-openings' || lock.license !== 'CC0-1.0') {
  throw new Error('Invalid source lock');
}
const download = process.argv.includes('--download');
const check = process.argv.includes('--check');
if (download && check) throw new Error('Use --download or --check, not both');
const rows = [], rejected = [];
let validRows = 0, total = 0;
// All files are verified before writing any downloaded source or generated output.
const sources = [];
for (const name of ['a.tsv', 'b.tsv', 'c.tsv', 'd.tsv', 'e.tsv', 'COPYING.txt']) {
  const expected = lock.files[name];
  const data = download
    ? await (async () => {
      const response = await globalThis.fetch(`https://raw.githubusercontent.com/lichess-org/chess-openings/${lock.commit}/${name}`, { signal: globalThis.AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    })()
    : await readFile(new URL(name, root));
  verifySource(data, expected, name);
  sources.push([name, data]);
  if (!name.endsWith('.tsv')) continue;
  const parsed = parseTsv(new globalThis.TextDecoder().decode(data), name);
  rows.push(...parsed.openings); rejected.push(...parsed.rejected);
  validRows += parsed.validRows; total += parsed.rows;
}
const openings = await selectAll(rows);
const dataset = { version: 2, source: { repository: lock.repository, commit: lock.commit, license: lock.license }, openings };
const familyCounts = new Map();
for (const opening of openings) {
  const family = opening.name.split(':')[0];
  familyCounts.set(family, (familyCounts.get(family) ?? 0) + 1);
}
const summary = { sourceCommit: lock.commit, familyCount: familyCounts.size,
  families: Object.fromEntries([...familyCounts].sort(([a], [b]) => compare(a, b))), sourceRows: total, validRows, uniqueRows: openings.length,
  duplicates: validRows - openings.length, rejectedRows: rejected.length, rejected,
  imported: openings.length, idPolicy: 'opening- + SHA-256(JSON.stringify([eco,name,UCI[]]))',
  selection: 'all valid unique named rows; ECO/name/UCI lexical order; not popularity' };
const outputs = [[new URL('../src/openings/data.json', import.meta.url), JSON.stringify(dataset) + '\n'],
  [new URL('import-report.json', root), JSON.stringify(summary, null, 2) + '\n']];
for (const [url, text] of outputs) {
  if (check) {
    if (await readFile(url, 'utf8') !== text) throw new Error(`Stale generated file: ${fileURLToPath(url)}`);
  } else await writeFile(url, text);
}
if (download) for (const [name, data] of sources) await writeFile(new URL(name, root), data);
process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
