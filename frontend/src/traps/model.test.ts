import { describe, expect, it } from 'vitest';
import { Chess, type Square } from 'chess.js';
import { createGame, navigate, position, type Promotion } from '../chess/core';
import { trapDefinitions } from './data';
import { prepareTrap, startTrap, submitTrapMove, trapComplete, trapHint, traps } from './model';

const legal = traps.find(trap => trap.id === 'legal')!;
const action = (id = '1', runId = 'run') => ({ id, runId });

describe('FUNC02/T1 independent scenario integrity', () => {
  it('has five unique, sourced scenarios, both colors and no engine claims', () => {
    expect(traps).toHaveLength(5); expect(new Set(traps.map(trap => trap.id)).size).toBe(5);
    expect(new Set(traps.map(trap => trap.side))).toEqual(new Set(['w', 'b']));
    for (const trap of traps) {
      expect(trap.eco).toMatch(/^[A-E]\d{2}$/);
      expect(trap.sources.length).toBeGreaterThan(0); expect(trap.explanation.length).toBeGreaterThan(30);
    }
  });
  it.each(trapDefinitions)('replays $id from the standard start to its fixed target', definition => {
    const trap = prepareTrap(definition), game = new Chess();
    for (const san of definition.setup) game.move(san, { strict: true });
    expect(game.turn()).not.toBe(definition.side);
    expect(game.move(definition.mistake, { strict: true }).san).toBe(definition.mistake);
    expect(game.turn()).toBe(definition.side); expect(game.fen()).toBe(trap.initialFen);
    for (const [i, san] of definition.line.entries()) {
      const move = game.move(san, { strict: true });
      expect(move.san).toBe(san);
      expect(move.from + move.to + (move.promotion || '')).toBe(trap.steps[i].uci);
      expect(game.fen()).toBe(trap.steps[i].fen);
      if (i < definition.line.length - 1) expect(game.isGameOver()).toBe(false);
    }
    expect(game.fen()).toBe(definition.targetFen);
    expect(game.isCheckmate()).toBe(definition.outcome === 'mate');
    if (definition.outcome === 'mate') expect(game.turn()).not.toBe(definition.side);
    if (definition.id === 'elephant') {
      const pieces = game.board().flat().filter(piece => piece !== null);
      const count = (color: string, type: string) => pieces.filter(piece => piece.color === color && piece.type === type).length;
      expect(count('b', 'n') - count('w', 'n')).toBe(1);
      expect(count('w', 'p') - count('b', 'p')).toBe(1);
    }
  });
  it('fails closed on illegal moves, wrong side, SAN, target, missing source and false mate', () => {
    for (const patch of [{ line: ['e5'] }, { side: 'b' as const }, { line: ['Bxf7'] },
      { targetFen: legal.initialFen }, { sources: [] }, { line: [] }]) expect(() => prepareTrap({ ...legal, ...patch })).toThrow();
    const elephant = traps.find(trap => trap.id === 'elephant')!;
    expect(() => prepareTrap({ ...elephant, outcome: 'mate' })).toThrow();
  });
});

describe('FUNC02/T2,T3 pure execution', () => {
  it('rejects illegal and legal off-script moves without changing FEN, turn or history', () => {
    const run = startTrap(legal, 'run'), before = JSON.stringify(run);
    const illegal = submitTrapMove(legal, run, action(), 'c4', 'c5');
    expect(illegal.accepted).toBe(false); expect(illegal.run.kind).toBe('illegal');
    expect(illegal.run.errors).toBe(1); expect(illegal.run.game).toBe(run.game);
    const wrong = submitTrapMove(legal, illegal.run, action('2'), 'a2', 'a3');
    expect(wrong.accepted).toBe(false); expect(wrong.run.kind).toBe('wrong');
    expect(wrong.run.errors).toBe(2); expect(wrong.run.game).toBe(run.game);
    expect(wrong.run.message).not.toContain('Bxf7'); expect(JSON.stringify(run)).toBe(before);
  });
  it.each(traps)('executes only the scenario for $id, including automatic replies', trap => {
    let run = startTrap(trap, 'run'), serial = 0;
    while (!trapComplete(trap, run)) {
      const ply = run.game.cursor, step = trap.steps[ply];
      expect(position(run.game).turn()).toBe(trap.side);
      const result = submitTrapMove(trap, run, action(String(++serial)), step.uci.slice(0, 2) as Square,
        step.uci.slice(2, 4) as Square, step.uci[4] as Promotion | undefined);
      expect(result.accepted).toBe(true);
      expect(result.run.game.cursor).toBe(Math.min(ply + 2, trap.steps.length));
      expect(result.run.errors).toBe(0); expect(result.run.hints).toBe(0);
      run = result.run;
      expect(serial).toBeLessThanOrEqual(trap.steps.length);
    }
    expect(position(run.game).fen()).toBe(trap.targetFen);
    expect(run.game.moves).toEqual(trap.line);
    expect(submitTrapMove(trap, run, action('after'), 'a2', 'a3').run).toBe(run);
  });
  it('does not complete from ply count alone, an early target, history or another trap', () => {
    const run = startTrap(legal, 'run');
    expect(trapComplete(legal, run)).toBe(false);
    expect(trapComplete(legal, { ...run, game: createGame(legal.side, legal.targetFen) })).toBe(false);
    expect(trapComplete(legal, { ...run, game: { ...run.game, moves: ['Bxf7+', 'Ke7', 'Nb5'], cursor: legal.line.length } })).toBe(false);
    const accepted = submitTrapMove(legal, run, action(), 'c4', 'f7').run;
    const history = { ...accepted, game: navigate(accepted.game, 0) };
    expect(submitTrapMove(legal, history, action('history'), 'c4', 'f7').run).toBe(history);
    expect(trapComplete(traps[1], run)).toBe(false);
    expect(submitTrapMove(traps[1], run, action('other'), 'c4', 'f7').run).toBe(run);
  });
});

describe('FUNC02/T4 hint, receipt and fresh run contracts', () => {
  it.each([traps[0], traps[1]])('shows one hint per position, without playing for $side', trap => {
    const run = startTrap(trap, 'run'), before = JSON.stringify(run);
    const hint = trapHint(trap, run);
    expect(hint.message).toContain(trap.steps[0].san); expect(hint.run.hints).toBe(1);
    expect(hint.run.game).toBe(run.game); expect(JSON.stringify(run)).toBe(before);
    expect(trapHint(trap, hint.run).run).toBe(hint.run);
    const step = trap.steps[0];
    const accepted = submitTrapMove(trap, hint.run, action(), step.uci.slice(0, 2) as Square, step.uci.slice(2, 4) as Square).run;
    expect(trapHint(trap, accepted).run.hints).toBe(2);
    const history = { ...accepted, game: navigate(accepted.game, 0) };
    expect(trapHint(trap, history).run).toBe(history);
  });
  it('deduplicates rejected and accepted submissions, rejects stale callbacks and resets on repeat', () => {
    const run = startTrap(legal, 'run');
    const bad = submitTrapMove(legal, run, action(), 'a2', 'a3').run;
    expect(submitTrapMove(legal, bad, action(), 'a2', 'a3').run).toBe(bad);
    const hinted = trapHint(legal, bad).run;
    const good = submitTrapMove(legal, hinted, action('good'), 'c4', 'f7').run;
    const duplicate = submitTrapMove(legal, good, action('good'), 'c4', 'f7');
    expect(duplicate.run).toBe(good); expect(duplicate.accepted).toBe(true);
    const fresh = startTrap(legal, 'new');
    expect(fresh.errors).toBe(0); expect(fresh.hints).toBe(0); expect(fresh.game.moves).toEqual([]);
    expect(submitTrapMove(legal, fresh, action('old'), 'c4', 'f7').run).toBe(fresh);
    expect(startTrap(traps[1], 'next').trapId).toBe('blackburne');
    const final = submitTrapMove(legal, good, action('final'), 'c3', 'd5').run;
    expect(trapComplete(legal, final)).toBe(true); expect(trapHint(legal, final).run).toBe(final);
    expect(final.errors).toBe(1); expect(final.hints).toBe(1);
  });
});
