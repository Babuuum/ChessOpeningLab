import { Chess, type Square } from 'chess.js';
import { createGame, play, position, type GameState, type Promotion } from '../chess/core';
import { trapDefinitions, type TrapDefinition } from './data';

export interface TrapStep { uci: string; san: string; fen: string }
export interface Trap extends TrapDefinition { initialFen: string; steps: readonly TrapStep[] }

/** Fail closed for a broken authored scenario; SAN, turn, target and mate are checked. */
export function prepareTrap(definition: TrapDefinition): Trap {
  if (!definition.id || !/^[A-E]\d{2}$/.test(definition.eco) || !definition.setup.length || !definition.line.length
    || !definition.sources.length || definition.sources.some(source => !source.url.startsWith('https://')))
    throw Error(`Invalid trap metadata: ${definition.id}`);
  const game = new Chess();
  function move(san: string) {
    if (game.isGameOver()) throw Error(`Premature end: ${definition.id}`);
    const played = game.move(san, { strict: true });
    if (played.san !== san) throw Error(`Noncanonical SAN: ${definition.id} ${san}`);
    return played;
  }
  definition.setup.forEach(move);
  if (game.turn() === definition.side) throw Error(`Mistake must be opponent's move: ${definition.id}`);
  move(definition.mistake);
  const initialFen = game.fen();
  const steps = definition.line.map(san => {
    const played = move(san);
    return { san, uci: played.from + played.to + (played.promotion || ''), fen: game.fen() };
  });
  if (game.fen() !== definition.targetFen || steps[0].fen === initialFen
    || (definition.outcome === 'mate' && (!game.isCheckmate() || game.turn() === definition.side))
    || (definition.outcome === 'material' && game.isGameOver())) throw Error(`Invalid target: ${definition.id}`);
  return { ...definition, initialFen, steps };
}
export const traps = trapDefinitions.map(prepareTrap);
if (new Set(traps.map(trap => trap.id)).size !== traps.length) throw Error('Duplicate trap IDs');

export interface TrapRun {
  id: string; trapId: string; game: GameState; errors: number; hints: number;
  revealed: readonly number[]; receipts: readonly { id: string; accepted: boolean }[];
  message: string; kind: 'ready' | 'illegal' | 'wrong' | 'accepted';
}
export function startTrap(trap: Trap, id: string): TrapRun {
  return { id, trapId: trap.id, game: createGame(trap.side, trap.initialFen), errors: 0, hints: 0,
    revealed: [], receipts: [], message: '', kind: 'ready' };
}
export function trapComplete(trap: Trap, run: TrapRun) {
  return run.trapId === trap.id && run.game.initialFen === trap.initialFen
    && run.game.cursor === trap.steps.length && run.game.moves.length === trap.steps.length
    && position(run.game).fen() === trap.targetFen;
}
export function trapHint(trap: Trap, run: TrapRun) {
  if (run.trapId !== trap.id || run.game.initialFen !== trap.initialFen) return { run, message: 'Выберите ловушку заново.' };
  if (run.game.cursor !== run.game.moves.length) return { run, message: 'Подсказка недоступна при просмотре истории.' };
  if (trapComplete(trap, run)) return { run, message: 'Упражнение завершено.' };
  const step = trap.steps[run.game.cursor];
  if (!step || position(run.game).turn() !== trap.side) return { run, message: 'Сейчас нет хода игрока.' };
  const revealed = run.revealed.includes(run.game.cursor);
  return { run: revealed ? run : { ...run, hints: run.hints + 1, revealed: [...run.revealed, run.game.cursor] },
    message: `Подсказка: ${step.san} (${step.uci.slice(0, 2)} → ${step.uci.slice(2, 4)}). Ход не выполнен.` };
}

/** A completed user submission is counted once; automatic replies never add errors/hints. */
export function submitTrapMove(trap: Trap, run: TrapRun, action: { runId: string; id: string },
  from: Square, to: Square, promotion?: Promotion) {
  if (action.runId !== run.id || run.trapId !== trap.id || run.game.initialFen !== trap.initialFen)
    return { run, accepted: false };
  const receipt = run.receipts.find(row => row.id === action.id);
  if (receipt) return { run, accepted: receipt.accepted };
  if (trapComplete(trap, run) || run.game.cursor !== run.game.moves.length || position(run.game).turn() !== trap.side)
    return { run, accepted: false };
  const next = play(run.game, from, to, promotion);
  const legal = next !== run.game;
  const step = trap.steps[run.game.cursor];
  const accepted = legal && !!step && step.uci === from + to + (promotion || '') && position(next).fen() === step.fen;
  const receipts = [...run.receipts, { id: action.id, accepted }];
  if (!accepted) return { accepted, run: { ...run, receipts, errors: run.errors + 1,
    kind: legal ? 'wrong' as const : 'illegal' as const,
    message: legal ? 'Ход легален, но не входит в проверенную комбинацию этого упражнения. Попробуйте ещё.'
      : 'Нелегальный ход. Позиция сохранена; попробуйте ещё.' } };
  let game = next;
  while (game.moves.length < trap.steps.length && position(game).turn() !== trap.side) {
    const before = game.moves.length;
    const reply = trap.steps[game.moves.length];
    game = play(game, reply.uci.slice(0, 2) as Square, reply.uci.slice(2, 4) as Square, reply.uci[4] as Promotion | undefined);
    if (game.moves.length <= before || position(game).fen() !== reply.fen) throw Error('Invalid automatic trap reply');
  }
  const result: TrapRun = { ...run, game, receipts, kind: 'accepted', message: 'Верно. Продолжайте проверенную комбинацию.' };
  if (trapComplete(trap, result)) result.message = 'Верно. Упражнение завершено!';
  return { run: result, accepted: true };
}
