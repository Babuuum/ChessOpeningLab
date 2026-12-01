import type { CSSProperties } from 'react';
import type { Square } from 'chess.js';
import { position, preview, type GameState } from './core';

export interface MoveMarker { color: 'blue' | 'red'; hypothetical: boolean; capture: boolean }
const colors = { blue: '#1971d9', red: '#d52d46' };

// Separate left/right lanes retain both colors on shared destinations. A dashed
// outer ring marks conditional previews; the inner hollow ring denotes captures.
function allMovesBackground(markers: MoveMarker[]) {
  const shapes = markers.map(marker => {
    const color = colors[marker.color];
    const sameColorKinds = markers.filter(other => other.color === marker.color);
    const x = marker.color === 'blue' ? 28 : 72;
    const y = sameColorKinds.length > 1 ? marker.capture ? 28 : 72 : 50;
    const symbol = marker.capture
      ? `<circle cx="${x}" cy="${y}" r="12" fill="none" stroke="${color}" stroke-width="4"/>`
      : `<circle cx="${x}" cy="${y}" r="6" fill="${color}"/>`;
    return symbol + (marker.hypothetical
      ? `<circle cx="${x}" cy="${y}" r="19" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="4 4"/>` : '');
  }).join('');
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${shapes}</svg>`)}")`;
}

/** Presentation only: delegates move generation and conditional safety to preview. */
export function boardHighlights(state: GameState, selected: Square | null, allMoves: boolean) {
  const game = position(state);
  const markers: Partial<Record<Square, MoveMarker[]>> = {};
  const styles: Record<string, CSSProperties> = {};
  const squares = allMoves ? game.board().flat().filter(piece => piece !== null).map(piece => piece.square)
    : selected ? [selected] : [];
  for (const square of squares) {
    const hints = preview(state, square);
    if (!hints) continue;
    for (const move of hints.moves) {
      const marker = { color: hints.color, hypothetical: hints.hypothetical,
        capture: move.isCapture() || move.isEnPassant() };
      const existing = markers[move.to] ?? [];
      if (!existing.some(other => other.color === marker.color && other.hypothetical === marker.hypothetical && other.capture === marker.capture)) {
        markers[move.to] = [...existing, marker];
      }
    }
  }
  for (const [square, entries] of Object.entries(markers)) {
    if (allMoves) {
      styles[square] = { backgroundImage: allMovesBackground(entries), backgroundSize: '100% 100%', backgroundRepeat: 'no-repeat' };
    } else {
      // Preserve the established selected-piece markers when the toggle is off.
      const marker = entries[0];
      const color = colors[marker.color];
      styles[square] = {
        background: marker.capture ? `radial-gradient(circle, transparent 53%, ${color} 55%, ${color} 68%, transparent 70%)`
          : marker.color === 'red' ? 'linear-gradient(45deg, transparent 36%, #d52d46cc 37%, #d52d46cc 63%, transparent 64%), linear-gradient(-45deg, transparent 36%, #d52d46cc 37%, #d52d46cc 63%, transparent 64%)'
          : 'radial-gradient(circle, #1971d9d9 22%, transparent 24%)',
        ...(marker.hypothetical ? { outline: '3px dotted #8a691f', outlineOffset: '-4px' } : {}),
        ...(marker.capture ? { outline: `3px ${marker.color === 'red' ? 'dashed' : 'solid'} ${color}`, outlineOffset: '-4px' } : {}),
      };
    }
  }
  if (selected) styles[selected] = { ...styles[selected], outline: '3px solid #f4bf57', outlineOffset: '-3px' };
  const checkedKing = game.isCheck()
    ? game.board().flat().find(piece => piece?.type === 'k' && piece.color === game.turn())?.square ?? null : null;
  // Separate property, composed last: backgrounds and selection cannot erase it.
  if (checkedKing) styles[checkedKing] = { ...styles[checkedKing], boxShadow: 'inset 0 0 18px 8px rgba(220, 38, 38, 0.9)' };
  return { styles, markers, checkedKing, conditionalSuppressed: game.isCheck() };
}
