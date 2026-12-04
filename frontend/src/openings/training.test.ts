import { describe, expect, it } from 'vitest';
import { Chess, type Square } from 'chess.js';
import { createGame, navigate, play, position, type Promotion } from '../chess/core';
import { buildIndex, loadOpening, positionKey, startTraining, trainingHint, trainingPlan, trainMove } from './model';
import type { Opening } from './import';
import { createTrainingRun, revealTrainingHint, submitTrainingAttempt, trainingOutcome } from './training';

function opening(name: string, pgn: string): Opening {
  const game = new Chess(); game.loadPgn(pgn);
  return { id: name, eco: 'C60', name, moves: game.history({ verbose: true }).map(m => m.from + m.to + (m.promotion || '')) };
}
const ruy = opening('Ruy Lopez fixture', '1. e4 e5 2. Nf3 Nc6 3. Bb5');
const index = buildIndex([ruy]);
const plan = trainingPlan(index, ruy);
const action = (id: string, runId = 'run') => ({ id, runId });

function attempt(state: ReturnType<typeof createGame>, run: ReturnType<typeof createTrainingRun>, uci: string, id = uci) {
  return submitTrainingAttempt(plan, state, run, action(id), uci.slice(0, 2) as Square, uci.slice(2, 4) as Square, uci[4] as Promotion | undefined);
}

describe('FUNC01/T1 graph hint contract', () => {
  it.each(['w', 'b'] as const)('is legal, preferred, pure and does not auto-play for %s', side => {
    const state = startTraining(plan, side), before = JSON.stringify(state);
    const hint = trainingHint(plan, state);
    expect(hint.available).toBe(true);
    if (!hint.available) throw Error('Expected a hint');
    expect(hint.edge.uci).toBe(side === 'w' ? 'e2e4' : 'e7e5');
    expect(JSON.stringify(state)).toBe(before);
    expect(trainMove(plan, state, hint.edge.uci.slice(0, 2) as Square, hint.edge.uci.slice(2, 4) as Square).accepted).toBe(true);
  });
  it('handles transposition and favors the chosen line over another shortest route', () => {
    const target = opening('Target', '1. d4 d5 2. c4 e6 3. Nf3 Nf6');
    const alternate = opening('Alternative', '1. Nf3 d5 2. d4 Nf6 3. c4 e6');
    const p = trainingPlan(buildIndex([target, alternate]), target);
    let state = startTraining(p, 'w');
    const first = trainingHint(p, state);
    expect(first.available && first.edge.uci).toBe('d2d4');
    for (const [from, to] of [['g1','f3'], ['d2','d4']] as const) {
      const result = trainMove(p, state, from, to); expect(result.accepted).toBe(true); state = result.state;
    }
    const hint = trainingHint(p, state);
    expect(hint.available && hint.edge.uci).toBe('c2c4');
    const finished = trainMove(p, state, 'c2', 'c4');
    expect(finished.accepted).toBe(true);
    expect(positionKey(position(finished.state))).toBe(p.target);
  });
  it('never suggests a branch that requires a visited position/cycle', () => {
    const target = opening('Short target', '1. e4 e5');
    const cycle = opening('Cycle', '1. Nf3 Nf6 2. Ng1 Ng8 3. e4 e5');
    const p = trainingPlan(buildIndex([target, cycle]), target);
    const hint = trainingHint(p, startTraining(p, 'w'));
    expect(hint.available && hint.edge.uci).toBe('e2e4');
  });
  it('gates history, completed lines, wrong turn, game-over and no reachable path', () => {
    const moved = trainMove(plan, startTraining(plan, 'w'), 'e2', 'e4').state;
    expect(trainingHint(plan, navigate(moved, 0))).toMatchObject({ available: false, reason: 'history' });
    expect(trainingHint(plan, loadOpening(ruy, 'w'))).toMatchObject({ available: false, reason: 'complete' });
    expect(trainingHint(plan, createGame('b'))).toMatchObject({ available: false, reason: 'turn' });
    let outside = createGame(); outside = play(play(outside, 'd2', 'd4'), 'd7', 'd5');
    expect(trainingHint(plan, outside)).toMatchObject({ available: false, reason: 'no-path' });
    const mate = createGame('w', 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
    expect(trainingHint(plan, mate)).toMatchObject({ available: false, reason: 'game-over' });
  });
});

describe('FUNC01/T2,T3 run attempts and idempotency', () => {
  it('distinguishes illegal, legal off-target and accepted without counting auto replies', () => {
    const state = startTraining(plan, 'w'), run = createTrainingRun('run', ruy.id);
    const illegal = attempt(state, run, 'e2e5', 'illegal');
    expect(illegal.run.counts).toEqual({ correct: 0, wrong: 0, illegal: 1, hints: 0 });
    expect(illegal.state).toBe(state); expect(illegal.message).toContain('Нелегальный');
    const wrong = attempt(state, illegal.run, 'd2d4', 'wrong');
    expect(wrong.state).toBe(state); expect(wrong.message).toContain('легален');
    expect(wrong.run.counts.wrong).toBe(1);
    const before = JSON.stringify({ state, run: wrong.run });
    const right = attempt(state, wrong.run, 'e2e4', 'right');
    expect(right.accepted).toBe(true); expect(right.state.moves).toEqual(['e4', 'e5']);
    expect(right.run.counts).toEqual({ correct: 1, wrong: 1, illegal: 1, hints: 0 });
    expect(JSON.stringify({ state, run: wrong.run })).toBe(before);
  });
  it('consumes one gesture once; retries require a fresh action; rerender/replay cannot add events', () => {
    const state = startTraining(plan, 'w'), run = createTrainingRun('run', ruy.id);
    const first = attempt(state, run, 'e2e5', 'gesture-1');
    const duplicate = attempt(first.state, first.run, 'e2e5', 'gesture-1');
    expect(duplicate.ignored).toBe(true); expect(duplicate.run).toBe(first.run);
    expect(duplicate.run.counts.illegal).toBe(1);
    const retry = attempt(state, duplicate.run, 'e2e5', 'gesture-2');
    expect(retry.run.counts.illegal).toBe(2);
    const right = attempt(state, retry.run, 'e2e4', 'gesture-3');
    const ghostDrop = attempt(right.state, right.run, 'e2e4', 'gesture-3');
    expect(ghostDrop.accepted).toBe(true); expect(ghostDrop.run).toBe(right.run); expect(ghostDrop.state).toBe(right.state);
    expect(ghostDrop.state.moves).toEqual(['e4', 'e5']);
    const old = attempt(right.state, right.run, 'e2e5', 'gesture-1');
    expect(old.run).toBe(right.run);
  });
  it('history, finished, wrong-turn and stale-session actions never count', () => {
    const state = startTraining(plan, 'w'), run = createTrainingRun('run', ruy.id);
    const right = attempt(state, run, 'e2e4');
    const reviewed = attempt(navigate(right.state, 0), right.run, 'e2e4', 'history');
    expect(reviewed.run.counts).toEqual(right.run.counts);
    const finished = attempt(loadOpening(ruy, 'w'), right.run, 'a2a3', 'end');
    expect(finished.run.counts).toEqual(right.run.counts);
    const opponent = attempt(createGame('b'), run, 'e2e4', 'opponent');
    expect(opponent.run.counts).toEqual(run.counts);
    const reset = createTrainingRun('new-run', ruy.id);
    const stale = submitTrainingAttempt(plan, state, reset, action('stale'), 'e2', 'e4');
    expect(stale.ignored).toBe(true); expect(stale.run).toBe(reset); expect(stale.state).toBe(state);
  });
  it('counts hint disclosure once per live position, without modifying FEN/history', () => {
    const state = startTraining(plan, 'w'), run = createTrainingRun('run', ruy.id), before = JSON.stringify(state);
    const hint = revealTrainingHint(plan, state, run);
    expect(hint.run.counts.hints).toBe(1); expect(hint.message).toContain('e4');
    expect(revealTrainingHint(plan, state, hint.run).run).toBe(hint.run);
    expect(JSON.stringify(state)).toBe(before);
    const moved = attempt(state, hint.run, 'e2e4');
    expect(revealTrainingHint(plan, moved.state, moved.run).run.counts.hints).toBe(2);
    const history = revealTrainingHint(plan, navigate(moved.state, 0), moved.run);
    expect(history.run).toBe(moved.run); expect(history.message).toContain('истории');
    const end = revealTrainingHint(plan, loadOpening(ruy, 'w'), moved.run);
    expect(end.run).toBe(moved.run);
  });
  it('only a finalized promotion is one user attempt', () => {
    const target = opening('Promotion', '1. a4 h5 2. a5 h4 3. a6 h3 4. axb7 hxg2 5. bxa8=Q');
    const p = trainingPlan(buildIndex([target]), target);
    let state = startTraining(p, 'w'), run = createTrainingRun('run', target.id);
    for (const [i, uci] of ['a2a4', 'a4a5', 'a5a6', 'a6b7'].entries()) {
      const result = submitTrainingAttempt(p, state, run, action(String(i)), uci.slice(0,2) as Square, uci.slice(2,4) as Square);
      expect(result.accepted).toBe(true); state = result.state; run = result.run;
    }
    expect(run.counts.correct).toBe(4);
    const result = submitTrainingAttempt(p, state, run, action('promotion'), 'b7', 'a8', 'q');
    expect(result.accepted).toBe(true); expect(result.run.counts.correct).toBe(5);
    expect(trainingOutcome(p, result.state, result.run)).toMatchObject({ complete: true, clean: true });
    expect(submitTrainingAttempt(p, result.state, result.run, action('promotion'), 'b7', 'a8', 'q').run).toBe(result.run);
  });
});

describe('FUNC01/T4 completion, reset and both colors', () => {
  it.each(['w','b'] as const)('reaches the target with only user attempts counted for %s', side => {
    let state = startTraining(plan, side), run = createTrainingRun('run', ruy.id), serial = 0;
    while (!trainingOutcome(plan, state, run).complete) {
      const hint = trainingHint(plan, state);
      if (!hint.available) throw Error('No path');
      const uci = hint.edge.uci;
      const result = attempt(state, run, uci, String(++serial));
      expect(result.accepted).toBe(true); state = result.state; run = result.run;
    }
    expect(run.counts.correct).toBe(side === 'w' ? 3 : 2);
    expect(trainingOutcome(plan, state, run)).toEqual({ complete: true, clean: true, errors: 0 });
    expect(state.moves).toEqual(['e4','e5','Nf3','Nc6','Bb5']);
    expect(trainingOutcome(plan, navigate(state, 0), run).complete).toBe(false);
    expect(trainingOutcome(plan, state, run).complete).toBe(true);
    const fresh = createTrainingRun('repeat', ruy.id);
    expect(fresh.counts).toEqual({ correct: 0, wrong: 0, illegal: 0, hints: 0 });
    expect(trainingOutcome(plan, startTraining(plan, side), fresh).complete).toBe(false);
  });
  it('marks a completed assisted/error run honestly and rejects a different target context', () => {
    const state = loadOpening(ruy, 'w');
    let run = createTrainingRun('run', ruy.id);
    run = { ...run, counts: { correct: 3, illegal: 1, wrong: 1, hints: 1 } };
    expect(trainingOutcome(plan, state, run)).toEqual({ complete: true, clean: false, errors: 2 });
    const other = createTrainingRun('run', 'another-opening');
    expect(trainingOutcome(plan, state, other).complete).toBe(false);
    expect(submitTrainingAttempt(plan, startTraining(plan, 'w'), other, action('wrong-target'), 'e2', 'e4').ignored).toBe(true);
  });
});
