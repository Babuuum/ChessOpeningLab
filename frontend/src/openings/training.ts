import type { Square } from 'chess.js';
import type { GameState, Promotion } from '../chess/core';
import { position } from '../chess/core';
import { positionKey, trainingComplete, trainingHint, trainMove, type TrainingPlan } from './model';

export interface TrainingCounts { correct: number; wrong: number; illegal: number; hints: number }
export interface TrainingAction { runId: string; id: string }
interface Receipt { id: string; accepted: boolean }
export interface TrainingRun {
  id: string;
  openingId: string | null;
  counts: TrainingCounts;
  receipts: Receipt[];
  revealed: string[];
}
export function createTrainingRun(id: string, openingId: string | null): TrainingRun {
  return { id, openingId, counts: { correct: 0, wrong: 0, illegal: 0, hints: 0 }, receipts: [], revealed: [] };
}

/** One submitted gesture is consumed once, including rejected/gated submissions. */
export function submitTrainingAttempt(plan: TrainingPlan, state: GameState, run: TrainingRun,
  action: TrainingAction, from: Square, to: Square, promotion?: Promotion) {
  if (action.runId !== run.id || run.openingId !== plan.opening.id) return { state, run, accepted: false, ignored: true, message: '' };
  const receipt = run.receipts.find(row => row.id === action.id);
  if (receipt) return { state, run, accepted: receipt.accepted, ignored: true, message: '' };
  const result = trainMove(plan, state, from, to, promotion);
  const counts = { ...run.counts };
  if (result.kind === 'accepted') counts.correct++;
  else if (result.kind === 'off-target') counts.wrong++;
  else if (result.kind === 'illegal') counts.illegal++;
  return { state: result.state, run: { ...run, counts, receipts: [...run.receipts, { id: action.id, accepted: result.accepted }] },
    accepted: result.accepted, ignored: false, message: result.message };
}

/** Re-reading the same position's hint cannot inflate usage. No game mutation. */
export function revealTrainingHint(plan: TrainingPlan, state: GameState, run: TrainingRun) {
  if (run.openingId !== plan.opening.id) return { run, message: 'Начните новое прохождение выбранной линии.' };
  const hint = trainingHint(plan, state);
  if (!hint.available) return { run, message: hint.message };
  const key = positionKey(position(state));
  if (run.revealed.includes(key)) return { run, message: hint.message };
  return { run: { ...run, counts: { ...run.counts, hints: run.counts.hints + 1 }, revealed: [...run.revealed, key] }, message: hint.message };
}

export function trainingOutcome(plan: TrainingPlan, state: GameState, run: TrainingRun) {
  const complete = run.openingId === plan.opening.id && state.cursor === state.moves.length && trainingComplete(plan, state);
  return { complete, errors: run.counts.wrong + run.counts.illegal,
    clean: complete && run.counts.wrong === 0 && run.counts.illegal === 0 && run.counts.hints === 0 };
}
