import { useEffect, useRef, useState } from 'react';
import { Chessboard } from 'react-chessboard';
import type { Square } from 'chess.js';
import { candidates, position, status, type Promotion } from '../chess/core';
import { boardHighlights } from '../chess/highlights';
import { startTrap, submitTrapMove, trapComplete, trapHint, traps, type Trap, type TrapRun } from './model';

export function TrapResult({ trap, run }: { trap: Trap; run: TrapRun }) {
  if (!trapComplete(trap, run)) return null;
  return <section className="card" aria-label="Результат ловушки">
    <h2>Упражнение завершено!</h2><p>{trap.eco} · {trap.name} · Вы играли за {trap.side === 'w' ? 'белых' : 'чёрных'}.</p>
    <p>{trap.outcome === 'mate' ? 'Комбинация закончилась матом.' : 'Целевая позиция достигнута. Это материальный выигрыш, не мат.'}</p>
    <p>Ошибок: {run.errors}. Подсказок: {run.hints}.</p>
    {run.errors === 0 && run.hints === 0 && <p data-testid="trap-clean">Без ошибок и подсказок</p>}
    <h3>Идея комбинации</h3><p data-testid="trap-explanation">{trap.explanation}</p>
    <details><summary>Пройденная комбинация и источники</summary><p>{trap.steps.map(step => step.san).join(' ')}</p>
      <ul>{trap.sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul>
    </details>
  </section>;
}

function TrapExercise({ trap, runId, onRepeat, onCatalog }: { trap: Trap; runId: string; onRepeat: () => void; onCatalog: () => void }) {
  const [run, setRun] = useState(() => startTrap(trap, runId));
  const runRef = useRef(run);
  const [selected, setSelected] = useState<Square | null>(null);
  const selectedRef = useRef<Square | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { headingRef.current?.focus(); }, []);
  const sequence = useRef(0);
  const action = useRef({ runId, id: 'initial' });
  const [hint, setHint] = useState('');
  const [uci, setUci] = useState('');
  const [inputError, setInputError] = useState('');
  const [promotion, setPromotion] = useState<{ from: Square; to: Square; action: { runId: string; id: string } } | null>(null);
  const game = position(run.game);
  const complete = trapComplete(trap, run);
  const highlights = boardHighlights(run.game, selected, false);
  function update(next: TrapRun) { runRef.current = next; setRun(next); }
  function select(square: Square | null) { selectedRef.current = square; setSelected(square); }
  function gesture() { action.current = { runId, id: `gesture-${++sequence.current}` }; }
  function submit(from: Square, to: Square, piece?: Promotion, receipt = action.current) {
    const result = submitTrapMove(trap, runRef.current, receipt, from, to, piece);
    if (result.run !== runRef.current) {
      update(result.run); select(null); setHint(''); setInputError(''); setUci('');
    }
    return result.accepted;
  }
  function attempt(from: Square, to: Square) {
    if (promotion || trapComplete(trap, runRef.current)) return false;
    if (candidates(runRef.current.game, from, to).some(move => move.promotion)) {
      setPromotion({ from, to, action: action.current }); return false;
    }
    return submit(from, to);
  }
  function squareClick(square: Square) {
    if (promotion || trapComplete(trap, runRef.current)) return;
    const live = position(runRef.current.game), from = selectedRef.current;
    if (live.get(square)?.color === trap.side) { select(from === square ? null : square); return; }
    if (from) attempt(from, square);
  }
  return <main className="trap-mode">
    <div className="page-title"><h1 ref={headingRef} tabIndex={-1}>{trap.name}</h1><div className="page-actions"><button onClick={onRepeat}>Повторить</button><button onClick={onCatalog}>Каталог ловушек</button></div></div>
    <div className="workspace">
      <section className="board-panel" aria-label="Доска ловушки">
        <p>{trap.eco} · {trap.opening}. Вы играете за {trap.side === 'w' ? 'белых' : 'чёрных'}.</p>
        <div className="board" ref={boardRef} tabIndex={-1} data-testid="trap-board"
          onPointerDownCapture={() => { gesture(); boardRef.current?.focus({ preventScroll: true }); }}
          onClickCapture={event => {
            if (event.detail > 1) { event.preventDefault(); event.stopPropagation(); return; }
            if (event.detail === 0) gesture();
          }}>
          <Chessboard options={{ id: 'trap-board', position: game.fen(), boardOrientation: trap.side === 'w' ? 'white' : 'black',
            squareStyles: highlights.styles, darkSquareStyle: { backgroundColor: '#6b8b7f' }, lightSquareStyle: { backgroundColor: '#ebeee3' },
            onSquareClick: ({ square }) => squareClick(square as Square),
            canDragPiece: ({ square }) => !promotion && !complete && game.get(square as Square)?.color === trap.side,
            onPieceDrag: ({ square }) => { gesture(); select(square as Square); },
            onPieceDrop: ({ sourceSquare, targetSquare }) => targetSquare ? attempt(sourceSquare as Square, targetSquare as Square) : false,
          }} />
        </div>
        <p className="muted">Выберите свою фигуру и клетку назначения или перетащите её. Подсветка показывает легальные ходы, а не решение.</p>
        {promotion && <div role="group" aria-label="Выбор фигуры превращения" className="training-actions">
          {([['q', 'Ферзь'], ['r', 'Ладья'], ['b', 'Слон'], ['n', 'Конь']] as const).map(([piece, label]) =>
            <button key={piece} onClick={() => { submit(promotion.from, promotion.to, piece, promotion.action); setPromotion(null); boardRef.current?.focus(); }}>{label}</button>)}
          <button onClick={() => { setPromotion(null); select(null); boardRef.current?.focus(); }}>Отмена</button>
        </div>}
        <details className="card trap-input"><summary>Ход с клавиатуры</summary>
          <form onSubmit={event => {
            event.preventDefault(); if (complete || promotion) return;
            const value = uci.trim().toLowerCase();
            if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(value)) { setInputError('Введите две клетки, например e2e4; при превращении добавьте q, r, b или n.'); return; }
            gesture(); submit(value.slice(0, 2) as Square, value.slice(2, 4) as Square, value[4] as Promotion | undefined);
          }}>
            <label htmlFor="trap-uci">Ход UCI</label><input id="trap-uci" value={uci} onChange={event => setUci(event.target.value)} maxLength={5} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="trap-uci-help" disabled={complete || !!promotion} />
            <p id="trap-uci-help" className="muted">Откуда и куда: e2e4. Превращение: e7e8q. Можно отправить клавишей Enter.</p>
            <button disabled={complete || !!promotion}>Сделать ход</button>
            {inputError && <p role="alert">{inputError}</p>}
          </form>
        </details>
      </section>
      <aside>
        <section className="card" aria-label="Задача ловушки">
          <h2>{complete ? 'Комбинация пройдена' : 'Найдите продолжение'}</h2>
          <p>Ошибка соперника перед началом задачи: <b>{trap.mistake}</b>. Найдите ход проверенной комбинации и продолжайте до её окончания.</p>
          <p className="muted">Ответы соперника заданы сценарием. Другие легальные ходы не принимаются; это не оценка их силы.</p>
          <p data-testid="trap-game-status">{status(game)}</p>
          <dl className="training-metrics"><div><dt>Ошибочные попытки</dt><dd data-testid="trap-errors">{run.errors}</dd></div><div><dt>Использовано подсказок</dt><dd data-testid="trap-hints">{run.hints}</dd></div></dl>
          <p key={run.receipts.length} role={run.kind === 'wrong' || run.kind === 'illegal' ? 'alert' : 'status'} aria-live="polite" data-testid="trap-feedback">{run.message}</p>
          <button disabled={complete || !!promotion} onClick={() => { const result = trapHint(trap, runRef.current); update(result.run); setHint(result.message); }}>Подсказка</button>
          <p role="status" aria-live="polite" data-testid="trap-hint">{hint}</p>
        </section>
        <TrapResult trap={trap} run={run} />
      </aside>
    </div>
  </main>;
}

export function TrapMode({ onHome }: { onHome: () => void }) {
  const [chosen, setChosen] = useState<Trap | null>(null);
  const [serial, setSerial] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (!chosen) headingRef.current?.focus(); }, [chosen]);
  function launch(trap: Trap) { setChosen(trap); setSerial(value => value + 1); }
  if (chosen) return <TrapExercise key={serial} trap={chosen} runId={`trap-${serial}`} onRepeat={() => launch(chosen)} onCatalog={() => setChosen(null)} />;
  return <main className="training-picker trap-mode"><h1 ref={headingRef} tabIndex={-1}>Дебютные ловушки</h1>
    <p>Пять проверенных сценариев. Найдите комбинацию за указанную сторону. Объяснение появится после прохождения.</p>
    <div className="trap-catalog">{traps.map(trap => <article className="card" key={trap.id}>
      <h2>{trap.name}</h2><p>{trap.eco} · {trap.opening} · {trap.side === 'w' ? 'Белые' : 'Чёрные'}</p>
      <button onClick={() => launch(trap)} aria-label={`Изучать: ${trap.name}`}>Изучать</button>
    </article>)}</div><button onClick={onHome}>На главный экран</button>
  </main>;
}
