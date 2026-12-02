import { expect, it } from 'vitest';
import { URL } from 'node:url';
import { Chess } from 'chess.js';
import { buildIndex, positionKey } from '../src/openings/model.ts';
import { parseStatistics, statisticsFor } from '../src/statistics/model.ts';
const index = buildIndex([{ id: 'e4', eco: 'B00', name: 'King Pawn', moves: ['e2e4'] },
  { id: 'd4', eco: 'A40', name: 'Queen Pawn', moves: ['d2d4'] }]);
const key = positionKey(new Chess());
function fixture() {
  // Synthetic unit fixture only: never imported by the application.
  return { schemaVersion: 1, datasetId: 'stats-' + 'a'.repeat(64),
    dataset: { source: 'lichess', variant: 'standard', since: '2025-01', until: '2025-12',
      speeds: ['rapid'], ratings: [1600], movesLimit: 12, catalogDataSha256: 'b'.repeat(64) },
    coverage: { positions: 1, returnedMoves: 1, catalogMoves: 2, coveredCatalogMoves: 1, missingCatalogMoves: 1 },
    positions: [{ positionKey: key, fetchedAt: '2026-12-01T10:00:00+00:00',
      positionCounts: { white: 1000, draws: 1000, black: 1000, total: 3000 },
      moves: [{ uci: 'e2e4', white: 60, draws: 20, black: 20, total: 100 }] }] };
}

// Cross-language integration: actual owner-exported data, never a production fixture.
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { openingIndex } from '../src/openings/catalog.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MoveStatistics, StatisticsSource } from '../src/statistics/MoveStatistics.tsx';
const artifact = new URL('../src/statistics/pilot.generated.json', import.meta.url);
it.skipIf(!existsSync(artifact))('DATA02B/S1 real Python export matches full graph and current catalog', () => {
  const data = parseStatistics(JSON.parse(readFileSync(artifact, 'utf8')), openingIndex);
  expect(data.coverage).toEqual({ positions: 10, returnedMoves: 120, catalogMoves: 123, coveredCatalogMoves: 84, missingCatalogMoves: 39 });
  const hash = createHash('sha256').update(readFileSync(new URL('../src/openings/data.json', import.meta.url))).digest('hex');
  expect(data.dataset.catalogDataSha256).toBe(hash);
  let covered = 0, missing = 0;
  for (const row of data.positions) for (const uci of openingIndex.nodes.get(row.positionKey).next.keys()) {
    if (statisticsFor(data, row.positionKey, uci)) covered++; else missing++;
  }
  expect([covered, missing]).toEqual([84, 39]);
});
it('DATA02B/S4 accessible labels, bar and known zero/unknown rendering', () => {
  const data = parseStatistics(fixture(), index);
  const render = (uci) => renderToStaticMarkup(createElement(MoveStatistics, { data, positionKey: key, uci }));
  const known = render('e2e4');
  expect(known).toContain('Белые 60,0%');
  expect(known).toContain('Ничьи 20,0%');
  expect(known).toContain('Чёрные 20,0%');
  expect(known).toContain('role="img"');
  expect(known).toContain('width:60%');
  expect(known).toContain('Партий: 100');
  const unknown = render('d2d4');
  expect(unknown).toContain('Нет данных'); expect(unknown).not.toContain('result-bar'); expect(unknown).not.toContain('0%');
  data.positions[0].moves[0] = { uci: 'e2e4', white: 0, draws: 0, black: 0, total: 0 };
  expect(render('e2e4')).toContain('Проценты не определены');
  const source = renderToStaticMarkup(createElement(StatisticsSource, { data }));
  expect(source).toContain('Lichess'); expect(source).toContain('1600'); expect(source).not.toContain('<select');
});
