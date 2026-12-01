import { Chess } from 'chess.js';

export interface Opening { id: string; eco: string; name: string; moves: string[] }
export const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** Fail closed: headers, custom starting positions, empty and illegal lines are rejected. */
export function parseTsv(text: string, file = 'input.tsv') {
  const rows = text.replace(/\r\n/g, '\n').trimEnd().split('\n');
  if (rows.shift() !== 'eco\tname\tpgn') throw new Error(`${file}: invalid TSV header`);
  const openings: Omit<Opening, 'id'>[] = [];
  const rejected: { file: string; row: number; reason: string }[] = [];
  const seen = new Set<string>();
  let duplicates = 0, validRows = 0;
  rows.forEach((row, index) => {
    try {
      const cells = row.split('\t');
      const [eco, name, pgn] = cells;
      if (cells.length !== 3 || !/^[A-E]\d{2}$/.test(eco) || !name?.trim() || !pgn?.trim() || /[[\]{}();]/.test(pgn)) {
        throw new Error('invalid row or non-mainline PGN');
      }
      const game = new Chess();
      game.loadPgn(pgn, { strict: true });
      const moves = game.history({ verbose: true }).map(m => m.from + m.to + (m.promotion ?? ''));
      if (!moves.length) throw new Error('empty line');
      validRows++;
      const key = JSON.stringify([eco, name, moves]);
      if (seen.has(key)) { duplicates++; return; }
      seen.add(key);
      openings.push({ eco, name, moves });
    } catch (error) {
      rejected.push({ file, row: index + 2, reason: error instanceof Error ? error.message : 'invalid PGN' });
    }
  });
  return { openings, rejected, duplicates, validRows, rows: rows.length };
}

/** Full canonical records: exact global deduplication, stable content-derived IDs. */
export async function selectAll(rows: Omit<Opening, 'id'>[]): Promise<Opening[]> {
  const canonical = (row: Omit<Opening, 'id'>) => JSON.stringify([row.eco, row.name, row.moves]);
  const unique = [...new Map(rows.map(row => [canonical(row), row])).values()].sort((a, b) =>
    compare(a.eco, b.eco) || compare(a.name, b.name) || compare(a.moves.join(' '), b.moves.join(' ')));
  const ids = new Set<string>();
  return Promise.all(unique.map(async row => {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(row)));
    const id = 'opening-' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    if (ids.has(id)) throw new Error(`Opening ID collision: ${id}`);
    ids.add(id);
    return { id, eco: row.eco, name: row.name, moves: row.moves };
  }));
}
