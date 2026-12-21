import { Chess, type Color, type Square } from 'chess.js';
import { createGame, play, position, type GameState, type Promotion } from '../chess/core';
import type { Opening } from './import';
import { compare } from './import';

export interface Edge { uci: string; san: string; to: string }
export interface OpeningNode { names: Opening[]; next: Map<string, Edge> }
export interface OpeningIndex { nodes: Map<string, OpeningNode>; paths: Map<string, string[]>; reverse: Map<string, string[]> }
/** chess.js emits an en-passant square only if a legal capture exists. */
export function positionKey(game: Chess): string { return game.fen().split(' ').slice(0, 4).join(' '); }

export function buildIndex(openings: Opening[]): OpeningIndex {
  const nodes = new Map<string, OpeningNode>();
  const paths = new Map<string, string[]>();
  const reverse = new Map<string, string[]>();
  const initial = positionKey(new Chess());
  function node(key: string) {
    if (!nodes.has(key)) nodes.set(key, { names: [], next: new Map() });
    return nodes.get(key)!;
  }
  for (const opening of openings) {
    if (paths.has(opening.id) || !opening.moves.length) throw new Error(`Invalid opening id/line: ${opening.id}`);
    let key = initial;
    const keys = [key];
    for (const uci of opening.moves) {
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw new Error(`Invalid UCI: ${uci}`);
      let edge = node(key).next.get(uci);
      if (!edge) {
        // Move legality/SAN depend on this position key, not move counters/history.
        // Reuse already validated graph edges across prefixes and transpositions.
        const game = new Chess(`${key} 0 1`);
        const move = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        const to = positionKey(game);
        edge = { uci, san: move.san, to };
        node(key).next.set(uci, edge);
        if (!reverse.has(to)) reverse.set(to, []);
        reverse.get(to)!.push(key);
      }
      key = edge.to;
      node(key);
      keys.push(key);
    }
    // Keep distinct line IDs, even when ECO/name aliases share a terminal node.
    node(key).names.push(opening);
    paths.set(opening.id, keys);
  }
  return { nodes, paths, reverse };
}

export function resolvePosition(index: OpeningIndex, game: Chess) {
  return index.nodes.get(positionKey(game)) ?? { names: [], next: new Map<string, Edge>() };
}
export function searchOpenings(openings: Opening[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return openings.filter(o => words.every(word => `${o.eco} ${o.name}`.toLowerCase().includes(word)));
}
export function groupOpenings(openings: Opening[]) {
  const groups = new Map<string, Opening[]>();
  for (const opening of openings) {
    const family = opening.name.split(':')[0];
    if (!groups.has(family)) groups.set(family, []);
    groups.get(family)!.push(opening);
  }
  return [...groups].sort(([a], [b]) => compare(a, b)).map(([family, variants]) => ({
    family, name: family,
    eco: [...new Set(variants.map(opening => opening.eco))].sort(compare).join(', '),
    variants: variants.sort((a, b) => a.moves.length - b.moves.length || compare(a.eco, b.eco) || compare(a.name, b.name) || compare(a.id, b.id)),
  }));
}

/** Selected-line guidance follows the viewed position, including transpositions/history. */
export function openingProgress(index: OpeningIndex, opening: Opening, game: Chess) {
  const path = index.paths.get(opening.id);
  if (!path) throw new Error(`Opening not indexed: ${opening.id}`);
  const ply = path.lastIndexOf(positionKey(game));
  if (ply < 0) return { status: 'outside' as const };
  if (ply === opening.moves.length) return { status: 'complete' as const };
  const next = index.nodes.get(path[ply])!.next.get(opening.moves[ply])!;
  return { status: 'next' as const, next };
}

/** Replay utility for inspecting the terminal position, not for starting exploration. */
export function loadOpening(opening: Opening, side: Color): GameState {
  return opening.moves.reduce((state, uci) => play(state, uci.slice(0, 2) as Square, uci.slice(2, 4) as Square, uci[4] as Promotion | undefined), createGame(side));
}

export interface TrainingPlan { index: OpeningIndex; opening: Opening; target: string; distance: Map<string, number>; reverse: Map<string, string[]> }
export function trainingPlan(index: OpeningIndex, opening: Opening): TrainingPlan {
  const path = index.paths.get(opening.id);
  if (!path) throw new Error(`Opening not indexed: ${opening.id}`);
  const target = path[path.length - 1];
  const reverse = index.reverse;
  const distance = new Map([[target, 0]]);
  const queue = [target];
  for (let i = 0; i < queue.length; i++) for (const from of reverse.get(queue[i]) ?? []) {
    if (distance.has(from)) continue;
    distance.set(from, distance.get(queue[i])! + 1); queue.push(from);
  }
  return { index, opening, target, distance, reverse };
}
export function trainingComplete(plan: TrainingPlan, state: GameState) {
  return positionKey(position(state)) === plan.target;
}
function trainingEdges(plan: TrainingPlan, state: GameState) {
  const game = new Chess(state.initialFen);
  const visited = new Set([positionKey(game)]);
  for (const san of state.moves.slice(0, state.cursor)) { game.move(san); visited.add(positionKey(game)); }
  // Permit indexed alternate move orders, including longer paths, but no cycles.
  // Recompute reachability without visited positions so an accepted deviation
  // cannot strand the learner behind a previously visited node.
  const reachable = new Set([plan.target]);
  const queue = [plan.target];
  for (let i = 0; i < queue.length; i++) for (const from of plan.reverse.get(queue[i]) ?? []) {
    if (visited.has(from) || reachable.has(from)) continue;
    reachable.add(from); queue.push(from);
  }
  return [...resolvePosition(plan.index, game).next.values()].filter(edge => !visited.has(edge.to) && reachable.has(edge.to));
}
function preferredTrainingEdge(plan: TrainingPlan, state: GameState) {
  const key = positionKey(position(state));
  const path = plan.index.paths.get(plan.opening.id)!;
  const preferred = plan.opening.moves[path.indexOf(key)];
  return trainingEdges(plan, state).sort((a, b) =>
    Number(b.uci === preferred) - Number(a.uci === preferred) ||
    plan.distance.get(a.to)! - plan.distance.get(b.to)! || compare(a.uci, b.uci))[0];
}

/** A graph continuation, never an engine evaluation and never a move execution. */
export function trainingHint(plan: TrainingPlan, state: GameState) {
  if (state.cursor !== state.moves.length) return { available: false as const, reason: 'history', message: 'Подсказка недоступна при просмотре истории. Вернитесь в конец.' };
  if (trainingComplete(plan, state)) return { available: false as const, reason: 'complete', message: 'Подсказка недоступна: линия завершена.' };
  const game = position(state);
  if (game.turn() !== state.side) return { available: false as const, reason: 'turn', message: 'Подсказка недоступна: сейчас ход соперника.' };
  if (game.isGameOver()) return { available: false as const, reason: 'game-over', message: 'Подсказка недоступна: партия завершена.' };
  const edge = preferredTrainingEdge(plan, state);
  if (!edge) return { available: false as const, reason: 'no-path', message: 'В этой позиции нет доступного пути к выбранной цели без повторения позиций.' };
  return { available: true as const, edge, message: `Подсказка: ${edge.san} (${edge.uci.slice(0, 2)} → ${edge.uci.slice(2, 4)}). Допустимый путь к выбранной позиции, не оценка силы хода.` };
}

function opponentReply(plan: TrainingPlan, state: GameState): GameState {
  if (trainingComplete(plan, state) || position(state).turn() === state.side) return state;
  const edge = preferredTrainingEdge(plan, state);
  if (!edge) return state;
  return play(state, edge.uci.slice(0, 2) as Square, edge.uci.slice(2, 4) as Square, edge.uci[4] as Promotion | undefined);
}
export function startTraining(plan: TrainingPlan, side: Color): GameState { return opponentReply(plan, createGame(side)); }
export type TrainingMoveKind = 'history' | 'complete' | 'turn' | 'illegal' | 'off-target' | 'accepted';
export interface TrainingMoveResult { state: GameState; message: string; accepted: boolean; kind: TrainingMoveKind }
export function trainMove(plan: TrainingPlan, state: GameState, from: Square, to: Square, promotion?: Promotion): TrainingMoveResult {
  if (state.cursor !== state.moves.length) return { state, message: 'Вы просматриваете историю. Перейдите в конец или начните заново.', accepted: false, kind: 'history' };
  if (trainingComplete(plan, state)) return { state, message: 'Линия завершена. Выберите другую или начните заново.', accepted: false, kind: 'complete' };
  if (position(state).turn() !== state.side) return { state, message: 'Сейчас ход соперника.', accepted: false, kind: 'turn' };
  const next = play(state, from, to, promotion);
  if (next === state) return { state, message: 'Нелегальный ход. Соблюдайте очередь и правила.', accepted: false, kind: 'illegal' };
  const edge = trainingEdges(plan, state).find(edge => edge.to === positionKey(position(next)));
  if (!edge) {
    const nextStep = trainingHint(plan, state).available
      ? 'Нажмите «Подсказка», чтобы увидеть ход к цели.'
      : 'Начните линию заново или выберите другую.';
    return { state, message: `Ход легален, но не подходит для выбранной линии. Позиция не изменилась. ${nextStep}`, accepted: false, kind: 'off-target' };
  }
  const replied = opponentReply(plan, next);
  return { state: replied, message: trainingComplete(plan, replied)
    ? 'Верно. Линия завершена.' : 'Верно. Ответ соперника взят из дебютного дерева.', accepted: true, kind: 'accepted' };
}
