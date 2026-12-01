import { describe, expect, it } from 'vitest';
import type { Square } from 'chess.js';
import { createGame, navigate, play, position, restart, type GameState } from './core';
import { boardHighlights } from './highlights';

function line(moves: string[], start = createGame()) {
  return moves.reduce((state, move) => play(state, move.slice(0, 2) as Square, move.slice(2, 4) as Square), start);
}
function snapshot(state: GameState) { return { state: JSON.stringify(state), fen: position(state).fen(), history: position(state).history() }; }

describe('UX01 king in check', () => {
  it.each(['w', 'b'] as const)('shows the attacked king in either orientation %s, regardless of selection/toggle', side => {
    for (const [fen, king] of [
      ['4k3/8/8/8/8/8/4r3/4K3 w - - 0 1', 'e1'],
      ['4k3/4R3/8/8/8/8/8/4K3 b - - 0 1', 'e8'],
    ] as const) {
      const state = createGame(side, fen);
      for (const all of [false, true]) for (const selected of [null, king] as const) {
        const result = boardHighlights(state, selected, all);
        expect(result.checkedKing).toBe(king);
        expect(result.styles[king].boxShadow).toContain('rgba(220, 38, 38');
        if (selected) expect(result.styles[king].outline).toContain('#f4bf57');
      }
    }
  });
  it('retains the halo at mate and updates after defense, history and restart', () => {
    const check = line(['e2e4', 'f7f6', 'd1h5']);
    expect(boardHighlights(check, null, false).checkedKing).toBe('e8');
    const defended = play(check, 'g7', 'g6');
    expect(boardHighlights(defended, null, true).checkedKing).toBeNull();
    expect(boardHighlights(navigate(defended, 3), null, true).checkedKing).toBe('e8');
    expect(boardHighlights(restart(check), null, true).checkedKing).toBeNull();
    const mate = line(['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    expect(position(mate).isCheckmate()).toBe(true);
    const result = boardHighlights(mate, 'e1', true);
    expect(result.checkedKing).toBe('e1');
    expect(result.styles.e1.boxShadow).toBeTruthy();
    expect(result.markers).toEqual({});
  });
});

describe('UX02 all moves', () => {
  it('off shows only selection; on includes both colors; disabling restores selection', () => {
    const state = createGame();
    expect(boardHighlights(state, null, false).markers).toEqual({});
    const selected = boardHighlights(state, 'e2', false);
    expect(Object.keys(selected.markers).sort()).toEqual(['e3', 'e4']);
    const all = boardHighlights(state, 'e2', true);
    expect(all.markers.e4).toContainEqual({ color: 'blue', hypothetical: false, capture: false });
    expect(all.markers.e5).toContainEqual({ color: 'red', hypothetical: true, capture: false });
    expect(all.styles.e4.backgroundImage).toContain('data:image/svg+xml');
    expect(decodeURIComponent(all.styles.e5.backgroundImage as string)).toContain('stroke-dasharray');
    expect(boardHighlights(state, 'e2', false)).toEqual(selected);
  });
  it('updates move/turn, viewed history, restart and relative side without mutation', () => {
    const initial = createGame();
    const afterE4 = play(initial, 'e2', 'e4');
    const afterE5 = play(afterE4, 'e7', 'e5');
    const before = snapshot(afterE5);
    expect(boardHighlights(afterE4, null, true).markers.e5).toContainEqual({ color: 'red', hypothetical: false, capture: false });
    expect(boardHighlights(afterE4, null, true).markers.e5).toHaveLength(2);
    expect(boardHighlights(afterE4, null, true).markers.e5).toContainEqual({ color: 'blue', hypothetical: true, capture: false });
    expect(play(afterE4, 'e4', 'e5')).toBe(afterE4);
    expect(boardHighlights(afterE5, null, true).markers.e5).toBeUndefined();
    expect(boardHighlights(navigate(afterE5, 1), null, true).markers).toEqual(boardHighlights(afterE4, null, true).markers);
    expect(boardHighlights(restart(afterE5), null, true).markers).toEqual(boardHighlights(initial, null, true).markers);
    expect(boardHighlights(restart(afterE5, 'b'), null, true).markers.e4).toContainEqual({ color: 'red', hypothetical: false, capture: false });
    for (const all of [true, false]) boardHighlights(afterE5, 'e4', all);
    expect(snapshot(afterE5)).toEqual(before);
  });
  it('keeps overlapping colors and captures distinct, with real conditional safety', () => {
    const state = createGame('w', '4k3/8/8/2np4/8/2NP4/8/4K3 w - - 0 1');
    const before = snapshot(state);
    const result = boardHighlights(state, null, true);
    expect(result.markers.e4).toEqual(expect.arrayContaining([
      { color: 'blue', hypothetical: false, capture: false },
      { color: 'red', hypothetical: true, capture: false },
    ]));
    const svg = decodeURIComponent(result.styles.e4.backgroundImage as string);
    expect(svg).toContain('cx="28"'); expect(svg).toContain('cx="72"');
    expect(svg).toContain('#1971d9'); expect(svg).toContain('#d52d46');
    expect(result.markers.d5).toContainEqual({ color: 'blue', hypothetical: false, capture: true });
    expect(result.markers.d3).toContainEqual({ color: 'red', hypothetical: true, capture: true });
    expect(decodeURIComponent(result.styles.d5.backgroundImage as string)).toContain('r="12" fill="none"');
    expect(snapshot(state)).toEqual(before);
    const check = line(['e2e4', 'f7f6', 'd1h5']);
    const safe = boardHighlights(check, null, true);
    expect(safe.conditionalSuppressed).toBe(true);
    expect(Object.values(safe.markers).flat().every(marker => !marker!.hypothetical && marker!.color === 'red')).toBe(true);
    expect(safe.styles.e8.boxShadow).toBeTruthy();
    expect(play(check, 'h5', 'e8')).toBe(check);
  });
  it('keeps quiet moves and en-passant captures on the same destination in separate lanes', () => {
    const state = createGame('w', '4k3/1n6/8/3pPN2/8/8/8/4K3 w - d6 0 1');
    const result = boardHighlights(state, null, true);
    expect(result.markers.d6).toEqual(expect.arrayContaining([
      { color: 'blue', hypothetical: false, capture: true },
      { color: 'blue', hypothetical: false, capture: false },
      { color: 'red', hypothetical: true, capture: false },
    ]));
    const svg = decodeURIComponent(result.styles.d6.backgroundImage as string);
    expect(svg).toContain('cx="28" cy="28"');
    expect(svg).toContain('cx="28" cy="72"');
    expect(svg).toContain('cx="72" cy="50"');
  });
  it('retains actual en passant and excludes fictitious conditional EP', () => {
    const state = line(['e2e4', 'a7a6', 'e4e5', 'd7d5']);
    const before = snapshot(state);
    const result = boardHighlights(state, null, true);
    expect(result.markers.d6).toContainEqual({ color: 'blue', hypothetical: false, capture: true });
    expect(result.markers.d6).not.toContainEqual({ color: 'red', hypothetical: true, capture: true });
    expect(snapshot(state)).toEqual(before);
  });
});
