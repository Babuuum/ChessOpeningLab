import { expect, it } from 'vitest';
import { review } from './report';
import { traps } from '../traps/model';
const legal = '1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 ';
it('recognizes the Italian without assigning blame', () => {
  const r = review('[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 1-0', 'w');
  expect(r.opening).toContain('Italian');
  expect(r.errors).toEqual([]);
});
it('matches every annotated mistake for the correct side', () => {
  for (const t of traps) {
    const pgn = [...t.setup,t.mistake,'1-0'].join(' ');
    expect(review(pgn,t.side === 'w'?'b':'w').errors[0]).toContain(t.name);
    expect(review(pgn,t.side).missed).toEqual([]);
  }
});
it('separates missed responses, transpositions and deviations', () => {
  expect(review(legal+'6. Nxd1 1-0','w').missed).toHaveLength(1);
  expect(review(legal+'6. Bxf7+ 1-0','w').missed).toHaveLength(0);
  expect(review(legal.replace('e4 e5 2. Nf3','Nf3 e5 2. e4')+'1-0','b').errors[0]).toContain('10');
  expect(review('1. a4 a5 2. Ra3 1-0','w').errors).toEqual([]);
});
it('rejects broken, unfinished, multiple, contradictory and oversized games', () => {
  for(const s of ['', '1. e4 *','1. e5 1-0','1. e4 1-0\n1. d4 0-1','[Result "0-1"]\n\n1. e4 1-0',
    '[FEN "broken"]\n\n1. e4 1-0',' '.repeat(32768)+'e4 1-0','1. f3 e5 2. g4 Qh4# 1-0'])
    expect(()=>review(s,'w')).toThrow();
});
it('accepts standard Lichess and Chess.com style clocks, BOM and Windows line endings',()=>{
  const lichess='\uFEFF[Event "Rated"]\r\n[Variant "Standard"]\r\n[Result "1-0"]\r\n\r\n1. e4 { [%clk 0:05:00] } 1... e5 2. Nf3 1-0';
  const chess='[Site "Chess.com"]\n[Result "1-0"]\n[Link "https://www.chess.com/game/live/1"]\n\n1. e4 {[%clk 0:01:00.0]} e5 2. Nf3 1-0';
  expect(review(lichess,'b').moves).toEqual(['e4','e5','Nf3']);
  expect(review(chess,'b').moves).toEqual(['e4','e5','Nf3']);
  for (const bad of [lichess.replace('Standard','Chess960'),chess.replace('1. e4','1. (d4) e4'),
    '[Result "1-0"]\n'+chess, '[SetUp "1"]\n'+chess]) expect(()=>review(bad,'b')).toThrow();
});
it('bounds byte size and ply count inclusively',()=>{
  const pgn='1. e4 1-0';
  expect(review(pgn.padEnd(32768),'w').result).toBe('1-0');
  expect(()=>review(pgn.padEnd(32769),'w')).toThrow();
  const loop='Nf3 Nf6 Ng1 Ng8 '.repeat(128);
  expect(review(loop+'1/2-1/2','w').moves.length).toBe(512);
  expect(()=>review(loop+'e4 1/2-1/2','w')).toThrow();
});
