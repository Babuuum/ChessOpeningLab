import { Chess, type Color } from 'chess.js';
import { openingIndex } from '../openings/catalog';
import { positionKey } from '../openings/model';
import { traps } from '../traps/model';

const triggers = traps.map(trap => {
  const board = new Chess();
  for (const san of trap.setup) board.move(san);
  const before = positionKey(board);
  const mistake = board.move(trap.mistake).lan;
  return { before, mistake, after: positionKey(new Chess(trap.initialFen)), trap };
});

export interface Episode {
  kind: 'error' | 'missed';
  ply: number;
  trapId: string;
  name: string;
  fenBefore: string;
  played: string;
  uci: string;
  reference?: string;
  explanation: string;
  source: string;
}

export function review(pgn: string, side: Color) {
  const invalid = () => new Error('Вставьте одну завершённую стандартную партию PGN с результатом.');
  if (side !== 'w' && side !== 'b') throw invalid();
  if (pgn.length > 32768 || new TextEncoder().encode(pgn).length > 32768) throw invalid();
  const text = pgn.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const headers = new Map<string,string>();
  const lines = text.split('\n');
  let i = 0;
  while (lines[i]?.startsWith('[')) {
    const tag = /^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/.exec(lines[i++]);
    if (!tag || headers.has(tag[1].toLowerCase())) throw invalid();
    headers.set(tag[1].toLowerCase(), tag[2]);
  }
  if (headers.has('fen') || (headers.get('setup') ?? '0') !== '0' ||
      (headers.get('variant') ?? 'Standard').toLowerCase() !== 'standard') throw invalid();
  // Clock/evaluation comments and metadata never supply moves or the result.
  const body = lines.slice(i).join('\n').replace(/\{[^{}]*\}|;[^\n]*/g,' ').trim();
  const result = /(?:^|\s)(1-0|0-1|1\/2-1\/2)$/.exec(body)?.[1];
  if (!result || /[[\](){}*]/.test(body) ||
      (body.match(/1-0|0-1|1\/2-1\/2/g) ?? []).length !== 1 ||
      (body.match(/\S+/g) ?? []).length > 1200 ||
      (headers.has('result') && headers.get('result') !== result)) throw invalid();
  const game = new Chess();
  try { game.loadPgn(body, {strict:true}); } catch { throw invalid(); }
  const moves = game.history({verbose:true});
  if (!moves.length || moves.length > 512 || game.getHeaders().Result !== result) throw invalid();
  if ((game.isCheckmate() && result !== (game.turn() === 'w' ? '0-1' : '1-0')) ||
      ((game.isStalemate() || game.isInsufficientMaterial()) && result !== '1/2-1/2')) throw invalid();

  const errors: string[] = [], missed: string[] = [], returns: number[] = [];
  const episodes: Episode[] = [];
  let opening = '', exit: number | undefined, outside = false;
  const board = new Chess();
  for (const [j, move] of moves.entries()) {
    if (board.isCheckmate() || board.isStalemate()) throw invalid();
    const before = positionKey(board);
    board.move(move.san);
    const after = positionKey(board);
    const node = openingIndex.nodes.get(after);
    if (!openingIndex.nodes.get(before)?.next.has(move.lan)) {
      exit ??= j + 1;
      outside = true;
    }
    if (node && outside) { returns.push(j + 1); outside = false; }
    if (node?.names.length) opening = node.names.map(n => n.eco + ' · ' + n.name).join(' / ');
    for (const t of triggers) {
      if (before !== t.before || move.lan !== t.mistake || after !== t.after) continue;
      const mistake = move.color === side;
      const played = mistake ? move : moves[j+1];
      if (!played || (!mistake && played.lan === t.trap.steps[0].uci)) continue;
      const ply = j + (mistake ? 1 : 2);
      const reference = mistake ? undefined : t.trap.steps[0].san;
      const label = t.trap.name + ' · ' + t.trap.eco;
      episodes.push({ kind: mistake ? 'error' : 'missed', ply, trapId:t.trap.id, name:t.trap.name,
        fenBefore:played.before, played:played.san, uci:played.lan, reference,
        explanation:t.trap.explanation, source:t.trap.sources[0].url });
      if (mistake) errors.push('Полуход ' + ply + ' · ' + played.san + ' — ' + label + '. ' + t.trap.explanation);
      else missed.push('Полуход ' + ply + ' · ' + label + '. Сыграно ' + played.san + ', учебная линия — ' + reference + '. Альтернатива может быть равноценной.');
    }
  }
  return {opening, exit, exitSide:exit ? moves[exit-1].color : undefined, returns, errors, missed,
    coverage: traps.length, result, episodes, moves:moves.map(m=>m.san)};
}
