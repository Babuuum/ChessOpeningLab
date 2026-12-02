import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { buildIndex, positionKey } from '../openings/model';
import { createGame, navigate, play, position, restart } from '../chess/core';
import { parseStatistics, resultPercentages, statisticsFor, type Statistics } from './model';

const index = buildIndex([{ id: 'e4', eco: 'B00', name: 'King Pawn', moves: ['e2e4'] },
  { id: 'd4', eco: 'A40', name: 'Queen Pawn', moves: ['d2d4'] }]);
const key = positionKey(new Chess());
function fixture(): Statistics {
  // Synthetic unit fixture only: never imported by the application.
  return { schemaVersion: 1, datasetId: 'stats-' + 'a'.repeat(64),
    dataset: { source: 'lichess', variant: 'standard', since: '2025-01', until: '2025-12',
      speeds: ['rapid'], ratings: [1600], movesLimit: 12, catalogDataSha256: 'b'.repeat(64) },
    coverage: { positions: 1, returnedMoves: 1, catalogMoves: 2, coveredCatalogMoves: 1, missingCatalogMoves: 1 },
    positions: [{ positionKey: key, fetchedAt: '2026-12-01T10:00:00+00:00',
      positionCounts: { white: 1000, draws: 1000, black: 1000, total: 3000 },
      moves: [{ uci: 'e2e4', white: 60, draws: 20, black: 20, total: 100 }] }] };
}

describe('DATA02B/S2 static statistics contract', () => {
  it('uses the move denominator and absolute color perspective', () => {
    const data = parseStatistics(fixture(), index);
    expect(resultPercentages(statisticsFor(data, key, 'e2e4')!)).toEqual([60, 20, 20]);
    expect(statisticsFor(data, key, 'e2e4')!.total).toBe(100);
    expect(statisticsFor(data, key, 'd2d4')).toBeNull();
    expect(statisticsFor(null, key, 'e2e4')).toBeNull();
  });
  it('distinguishes known zero counts from unknown', () => {
    const value = fixture();
    value.positions[0].moves[0] = { uci: 'e2e4', white: 0, draws: 0, black: 0, total: 0 };
    const move = statisticsFor(parseStatistics(value, index), key, 'e2e4');
    expect(move).not.toBeNull();
    expect(resultPercentages(move!)).toBeNull();
  });
  it('rejects invalid counts, identity, duplicates and incompatible filters', () => {
    const changes: ((v: Statistics) => void)[] = [
      v => { v.schemaVersion = 2 as 1; },
      v => { v.positions[0].moves[0].white = -1; },
      v => { v.positions[0].moves[0].draws = 0.5; },
      v => { v.positions[0].moves[0].total = 0; },
      v => { v.positions[0].moves[0].uci = 'e2e5'; },
      v => { v.positions.push(v.positions[0]); },
      v => { v.positions[0].moves.push(v.positions[0].moves[0]); },
      v => { v.positions[0].positionKey += ' 0 1'; },
      v => { v.dataset.ratings = [1700]; },
      v => { v.dataset.speeds = ['unknown']; },
      v => { v.dataset.source = 'masters'; },
      v => { v.coverage.missingCatalogMoves = 0; },
    ];
    for (const change of changes) { const data = fixture(); change(data); expect(() => parseStatistics(data, index)).toThrow(); }
  });
  it('does not mutate chess state; history, restart and orientation restore the same row', () => {
    const data = parseStatistics(fixture(), index);
    const state = createGame();
    const before = JSON.stringify(state);
    const row = statisticsFor(data, positionKey(position(state)), 'e2e4');
    expect(JSON.stringify(state)).toBe(before);
    const moved = play(state, 'e2', 'e4');
    expect(statisticsFor(data, positionKey(position(moved)), 'e2e4')).toBeNull();
    for (const restored of [navigate(moved, 0), restart(moved), restart(moved, 'b')]) {
      expect(statisticsFor(data, positionKey(position(restored)), 'e2e4')).toEqual(row);
    }
  });
  it('transpositions join on the existing four-field key', () => {
    const orders = [['d4', 'd5', 'c4', 'e6'], ['c4', 'e6', 'd4', 'd5']];
    const games = orders.map(moves => { const game = new Chess(); moves.forEach(move => game.move(move)); return game; });
    expect(positionKey(games[0])).toBe(positionKey(games[1]));
    const qgdIndex = buildIndex([{ id: 'qgd', eco: 'D31', name: 'QGD', moves: ['d2d4', 'd7d5', 'c2c4', 'e7e6', 'b1c3'] }]);
    const data = fixture();
    data.positions[0].positionKey = positionKey(games[0]);
    data.positions[0].moves[0].uci = 'b1c3';
    data.coverage.catalogMoves = 1; data.coverage.missingCatalogMoves = 0;
    const parsed = parseStatistics(data, qgdIndex);
    expect(statisticsFor(parsed, positionKey(games[0]), 'b1c3')).toEqual(statisticsFor(parsed, positionKey(games[1]), 'b1c3'));
  });
});
