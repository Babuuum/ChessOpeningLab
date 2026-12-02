import { Chess } from 'chess.js';
import { positionKey, type OpeningIndex } from '../openings/model';

export interface Counts { white: number; draws: number; black: number; total: number }
export interface MoveCounts extends Counts { uci: string }
export interface Statistics {
  schemaVersion: 1;
  datasetId: string;
  dataset: { source: 'lichess' | 'masters'; variant: 'standard'; since: string; until: string;
    speeds: string[]; ratings: number[]; movesLimit: number; catalogDataSha256: string };
  coverage: { positions: number; returnedMoves: number; catalogMoves: number; coveredCatalogMoves: number; missingCatalogMoves: number };
  positions: { positionKey: string; fetchedAt: string; positionCounts: Counts; moves: MoveCounts[] }[];
}

const invalid = () => { throw new Error('Invalid statistics dataset'); };
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid();
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
function checkCounts(value: unknown): Counts {
  const row = object(value);
  if (!['white', 'draws', 'black', 'total'].every(key => integer(row[key]))) return invalid();
  if (row.total !== (row.white as number) + (row.draws as number) + (row.black as number)) return invalid();
  return row as unknown as Counts;
}
const month = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/** Validate the static artifact against the actual opening graph before displaying it. */
export function parseStatistics(value: unknown, index: OpeningIndex): Statistics {
  const root = object(value), config = object(root.dataset);
  if (root.schemaVersion !== 1 || typeof root.datasetId !== 'string' || !/^stats-[a-f0-9]{64}$/.test(root.datasetId)) return invalid();
  if (!['lichess', 'masters'].includes(config.source as string) || config.variant !== 'standard' ||
    !month(config.since) || !month(config.until) || config.since > config.until ||
    typeof config.catalogDataSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(config.catalogDataSha256) ||
    !integer(config.movesLimit) || config.movesLimit < 1 || config.movesLimit > 64 ||
    !Array.isArray(config.speeds) || !Array.isArray(config.ratings)) return invalid();
  const speeds = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];
  const ratings = [0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500];
  if (config.speeds.some(speed => !speeds.includes(speed)) || config.ratings.some(rating => !ratings.includes(rating)) ||
    new Set(config.speeds).size !== config.speeds.length || new Set(config.ratings).size !== config.ratings.length ||
    (config.source === 'masters' ? config.speeds.length || config.ratings.length : !config.speeds.length || !config.ratings.length)) return invalid();
  if (!Array.isArray(root.positions) || !root.positions.length || root.positions.length > 20) return invalid();
  const seen = new Set<string>();
  const coverage = { positions: root.positions.length, returnedMoves: 0, catalogMoves: 0, coveredCatalogMoves: 0, missingCatalogMoves: 0 };
  for (const raw of root.positions) {
    const row = object(raw);
    if (typeof row.positionKey !== 'string' || seen.has(row.positionKey) || !index.nodes.has(row.positionKey) ||
      typeof row.fetchedAt !== 'string' || !/(Z|\+00:00)$/.test(row.fetchedAt) || !Number.isFinite(Date.parse(row.fetchedAt)) ||
      !Array.isArray(row.moves) || row.moves.length > config.movesLimit) return invalid();
    const game = new Chess(row.positionKey + ' 0 1');
    if (positionKey(game) !== row.positionKey) return invalid();
    seen.add(row.positionKey);
    checkCounts(row.positionCounts);
    const legal = new Set(game.moves({ verbose: true }).map(move => move.from + move.to + (move.promotion || '')));
    const moves = new Set<string>();
    for (const rawMove of row.moves) {
      const move = object(rawMove);
      checkCounts(move);
      if (typeof move.uci !== 'string' || !legal.has(move.uci) || moves.has(move.uci)) return invalid();
      moves.add(move.uci);
    }
    const next = index.nodes.get(row.positionKey)!.next;
    const covered = [...next.keys()].filter(uci => moves.has(uci)).length;
    coverage.returnedMoves += moves.size;
    coverage.catalogMoves += next.size;
    coverage.coveredCatalogMoves += covered;
    coverage.missingCatalogMoves += next.size - covered;
  }
  const declared = object(root.coverage);
  if (Object.entries(coverage).some(([key, count]) => declared[key] !== count)) return invalid();
  return value as Statistics;
}

export function resultPercentages(counts: Counts): [number, number, number] | null {
  return counts.total ? [counts.white, counts.draws, counts.black].map(count => count / counts.total * 100) as [number, number, number] : null;
}

export function statisticsFor(data: Statistics | null, key: string, uci: string) {
  const position = data?.positions.find(row => row.positionKey === key);
  const move = position?.moves.find(row => row.uci === uci);
  return position && move ? { ...move, fetchedAt: position.fetchedAt } : null;
}
