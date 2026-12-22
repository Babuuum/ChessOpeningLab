import { useEffect, useMemo, useRef, useState } from 'react';
import { Chessboard } from 'react-chessboard';
import type { Square } from 'chess.js';
import { candidates, createGame, navigate, play, position, preview, restart, status, type Promotion, type GameState } from './chess/core';

import { boardHighlights } from './chess/highlights';

import { localStatistics } from './statistics/local';
import { MoveStatistics, StatisticsSource } from './statistics/MoveStatistics';
import { positionKey } from './openings/model';

import type { Opening } from './openings/import';
import { openingIndex } from './openings/catalog';
import { OpeningCatalog } from './openings/OpeningCatalog';
import { openingProgress, resolvePosition, startTraining, trainingComplete, trainingPlan, type TrainingPlan } from './openings/model';

import { createTrainingRun, revealTrainingHint, submitTrainingAttempt, trainingOutcome, type TrainingRun, type TrainingAction } from './openings/training';
import { TrainingPanel } from './openings/TrainingPanel';
import { OpeningReview } from './review/OpeningReview';
import { TrapMode } from './traps/TrapMode';

export default function App() {
  const [mode, setMode] = useState<'home' | 'explore' | 'training' | 'traps' | 'review'>('home');
  const [state, setState] = useState(() => createGame());
  const [explorationLine, setExplorationLine] = useState<Opening | null>(null);
  const [trainingLine, setTrainingLine] = useState<Opening | null>(null);
  const [run, setRun] = useState(() => createTrainingRun('run-0', null));
  const runRef = useRef(run);
  const stateRef = useRef(state);
  const selectedRef = useRef<Square | null>(null);
  const activePlanRef = useRef<TrainingPlan | null>(null);
  const sequenceRef = useRef(0);
  const actionRef = useRef<TrainingAction>({ runId: 'run-0', id: 'initial' });
  const [hintMessage, setHintMessage] = useState('');
  const [noticeRole, setNoticeRole] = useState<'status' | 'alert'>('alert');
  const [catalogOpen, setCatalogOpen] = useState(false);
  const plan = useMemo(() => trainingLine ? trainingPlan(openingIndex, trainingLine) : null, [trainingLine]);
  const [allMoves, setAllMoves] = useState(false);
  const [selected, setSelected] = useState<Square | null>(null);
  const [promotion, setPromotion] = useState<{ from: Square; to: Square; action: TrainingAction } | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const promotionDialogRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const game = position(state);
  const resolved = resolvePosition(openingIndex, game);
  const training = mode === 'training' && !!plan;
  const progress = mode === 'explore' && explorationLine ? openingProgress(openingIndex, explorationLine, game) : null;
  const complete = training && trainingComplete(plan!, state);
  const outcome = training ? trainingOutcome(plan!, state, run) : null;
  const hintDisabledReason = state.cursor !== state.moves.length ? 'Подсказка недоступна при просмотре истории. Вернитесь в конец.'
    : complete ? 'Подсказка недоступна: линия завершена.' : game.turn() !== state.side ? 'Подсказка недоступна: сейчас ход соперника.'
    : game.isGameOver() ? 'Подсказка недоступна: партия завершена.' : promotion ? 'Сначала выберите фигуру превращения.' : '';
  const hints = selected ? preview(state, selected) : null;
  const highlights = useMemo(() => boardHighlights(state, selected, allMoves), [state, selected, allMoves]);
  const [notice, setNotice] = useState('');
  function updateGame(next: GameState) { stateRef.current = next; setState(next); }
  function updateRun(next: TrainingRun) { runRef.current = next; setRun(next); }
  function updateSelected(square: Square | null) { selectedRef.current = square; setSelected(square); }
  function newRun(openingId: string | null) {
    updateRun(createTrainingRun(`run-${++sequenceRef.current}`, openingId)); setHintMessage('');
  }
  function newGesture() {
    actionRef.current = { runId: runRef.current.id, id: `gesture-${++sequenceRef.current}` };
  }
  function showTrainingHint() {
    const active = activePlanRef.current;
    if (!active || promotion) return;
    const result = revealTrainingHint(active, stateRef.current, runRef.current);
    updateRun(result.run); setHintMessage(result.message);
  }
  const clear = () => { updateSelected(null); setPromotion(null); setNotice(''); setHintMessage(''); };
  useEffect(() => {
    if (!promotion) return;
    const dialog = promotionDialogRef.current;
    if (!dialog) return;
    const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button'));
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    const returnFocus = returnFocusRef.current;
    const board = boardRef.current;
    first.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        updateSelected(null);
        setPromotion(null);
        setNotice('');
      } else if (event.key === 'Tab') {
        const active = document.activeElement;
        if (!dialog!.contains(active) || (event.shiftKey ? active === first : active === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    }
    function keepFocusInside(event: FocusEvent) {
      if (!dialog!.contains(event.target as Node)) first.focus();
    }
    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('focusin', keepFocusInside);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('focusin', keepFocusInside);
      (returnFocus?.isConnected ? returnFocus : board)?.focus();
    };
  }, [promotion]);
  function begin(opening: Opening, train: boolean) {
    clear(); newRun(train ? opening.id : null); setCatalogOpen(false); setExplorationLine(train ? null : opening);
    if (train) {
      const nextPlan = trainingPlan(openingIndex, opening); activePlanRef.current = nextPlan;
      setTrainingLine(opening); setMode('training');
      updateGame(startTraining(nextPlan, state.side));
    } else {
      activePlanRef.current = null; setTrainingLine(null); setMode('explore'); updateGame(createGame(state.side));
    }
  }
  function freeExplore(fresh = false) {
    activePlanRef.current = null; newRun(null);
    clear(); setCatalogOpen(false); setExplorationLine(null); setTrainingLine(null); setMode('explore');
    if (fresh) updateGame(createGame(state.side));
  }
  function chooseTraining() {
    activePlanRef.current = null; newRun(null);
    clear(); setCatalogOpen(false); setExplorationLine(null); setTrainingLine(null); setMode('training');
  }
  function reset(side = state.side) {
    newRun(training ? plan!.opening.id : null);
    updateGame(training ? startTraining(plan!, side) : restart(state, side)); clear();
  }
  function commitMove(from: Square, to: Square, piece?: Promotion, action = actionRef.current) {
    const active = activePlanRef.current;
    if (active) {
      const result = submitTrainingAttempt(active, stateRef.current, runRef.current, action, from, to, piece);
      if (result.ignored) return result.accepted;
      updateRun(result.run); setNotice(result.message); setNoticeRole(result.accepted ? 'status' : 'alert');
      updateSelected(null); setHintMessage('');
      if (!result.accepted) return false;
      updateGame(result.state); setPromotion(null); return true;
    }
    const current = stateRef.current;
    const next = play(current, from, to, piece);
    if (next === current) { setNoticeRole('alert'); setNotice('Ход недоступен. Соблюдайте очередь и правила.'); return false; }
    updateGame(next); clear(); return true;
  }
  function attempt(from: Square, to: Square) {
    if (promotion || game.isGameOver()) return false;
    if (training && (complete || state.cursor !== state.moves.length)) return commitMove(from, to);
    const options = candidates(state, from, to);
    if (options.some(m => m.promotion)) {
      // Real board pointer input focuses the board first; DOM/assistive clicks
      // can still preserve an explicitly focused external control.
      // Capture before the background becomes inert. A piece node may be
      // replaced/reused on promotion, so board interactions return to the board.
      const active = document.activeElement;
      returnFocusRef.current = active instanceof HTMLElement && active !== document.body && !boardRef.current?.contains(active) ? active : boardRef.current;
      setPromotion({ from, to, action: actionRef.current });
      return false;
    }
    return commitMove(from, to);
  }
  function select(square: Square) {
    if (promotion) return;
    const selected = selectedRef.current;
    // Conditional opponent preview and changing one's selected piece are not attempts.
    if (training && (game.get(square)?.color === state.side || !selected || game.get(selected)?.color !== state.side)) {
      updateSelected(selected === square ? null : game.get(square) ? square : null);
      return;
    }
    if (selected && selected !== square && game.get(selected)?.color !== game.get(square)?.color) {
      const accepted = attempt(selected, square);
      if (!training && !accepted && game.get(square)) updateSelected(square);
      return;
    }
    updateSelected(selected === square ? null : game.get(square) ? square : null);
    if (!training) setNotice('');
  }
  return <div className="shell">
    <div inert={!!promotion}>
    <header><a href="#" onClick={e => { e.preventDefault(); clear(); setMode('home'); }} className="brand"><span className="brand-icon">♞</span><span>ChessOpening <b>Lab</b><small>Лаборатория дебютов</small></span></a><span className="badge">CHESS CORE · MVP</span></header>
    <div className="banner">Место для будущего баннера</div>
    {mode === 'home' ? <main className="home"><div className="eyebrow">ОТ ПЕРВОГО ХОДА К ПОНИМАНИЮ</div><h1>Каждый ход —<br/><em>новая возможность.</em></h1><p>Исследуйте позиции и проверяйте идеи на интерактивной доске.</p><div className="mode-grid"><button className="mode-card" onClick={() => freeExplore(true)}><span>01 / СВОБОДНАЯ ДОСКА</span><h2>Исследовать ↗</h2><p>Легальные ходы, варианты и история партии.</p></button><button className="mode-card secondary" onClick={chooseTraining}><span>02 / ДЕБЮТНОЕ ДЕРЕВО</span><h2>Тренировать ↗</h2><p>Выберите реальную линию и отработайте её за обе стороны.</p></button><button className="mode-card secondary" onClick={() => setMode('traps')}><span>03 / ТАКТИКА В ДЕБЮТЕ</span><h2>Дебютные ловушки ↗</h2><p>Найдите проверенную комбинацию и изучите её идею.</p></button></div>
      <button className="review-link" onClick={()=>setMode('review')}>Разбор своей партии · PGN ↗</button></main>
    : mode === 'review' ? <OpeningReview home={()=>setMode('home')} />
    : mode === 'traps' ? <TrapMode onHome={() => setMode('home')} />
    : mode === 'training' && !trainingLine ? <main className="training-picker"><h1>Тренировка дебютов</h1><p>Выберите линию. Соперник отвечает только ходами из дерева; цель — её конечная позиция.</p><label className="side-label">Ваша сторона<select aria-label="Ваша сторона" value={state.side} onChange={e => { updateGame(createGame(e.target.value as 'w'|'b')); clear(); }}><option value="w">Белые</option><option value="b">Чёрные</option></select></label><OpeningCatalog onSelect={begin} /><button onClick={() => freeExplore(true)}>Перейти к исследованию</button></main>
    : <main><div className="page-title"><div><div className="eyebrow">СВОБОДНАЯ ДОСКА</div><h1>{training ? 'Тренировка' : 'Исследование'}</h1></div><div className="page-actions"><button onClick={() => setCatalogOpen(!catalogOpen)}>Каталог</button><button onClick={chooseTraining}>Тренировка ↗</button>{training && <button onClick={() => freeExplore()}>Исследовать позицию</button>}{explorationLine && <button onClick={() => freeExplore()}>Свободная доска</button>}</div></div><div className="workspace"><section className="board-panel" aria-label="Шахматная доска"><div className="board-top"><span>◉ {state.side === 'w' ? 'Чёрные' : 'Белые'}</span><span>{training ? 'Ответы из дерева' : 'Исследуйте обе стороны'}</span></div><button className="all-moves-toggle" aria-pressed={allMoves} onClick={() => setAllMoves(value => !value)}>{allMoves ? 'Скрыть все ходы' : 'Показать все ходы'}</button><div className="board" data-testid="board" ref={boardRef} tabIndex={-1}
      onPointerDownCapture={() => { newGesture(); boardRef.current?.focus({ preventScroll: true }); }}
      onClickCapture={event => {
        if (training && event.detail > 1) { event.preventDefault(); event.stopPropagation(); return; }
        if (event.detail === 0) newGesture();
      }}><Chessboard options={{id:'explore-board', position:game.fen(), boardOrientation:state.side === 'w' ? 'white' : 'black', squareStyles:highlights.styles,
      darkSquareStyle:{backgroundColor:'#6b8b7f'}, lightSquareStyle:{backgroundColor:'#ebeee3'},
      onSquareClick:({square}) => select(square as Square),
      canDragPiece:({square}) => !promotion && !game.isGameOver() && !complete && (!training || (state.cursor === state.moves.length && game.turn() === state.side)) && game.get(square as Square)?.color === game.turn(),
      onPieceDrag:({square}) => { newGesture(); updateSelected(square as Square); setNotice(''); },
      onPieceDrop:({sourceSquare,targetSquare}) => targetSquare ? attempt(sourceSquare as Square,targetSquare as Square) : false,
    }}/></div><div className="board-top"><span>◉ {state.side === 'w' ? 'Белые' : 'Чёрные'}</span><span>Ваша сторона</span></div><div className="legend"><span>🔵 ● Союзные</span><span>{allMoves ? '🔴 ● Соперник' : '🔴 × Соперник'}</span><span>◯ Взятие</span></div><p className="muted board-guide" aria-live="polite">{allMoves ? 'Все ходы: слева синие — союзные, справа красные — соперника. Точка — перемещение, кольцо — взятие. Внешний пунктир — условный preview: сейчас этот ход недоступен.' : 'Подсказки ходов показываются для выбранной фигуры.'} {highlights.conditionalSuppressed && 'Шах: доступны только легальные ответы стороны под шахом; условный preview другой стороны скрыт.'} {training && 'Подсветка показывает шахматные ходы; тренировка принимает только пути к выбранной линии.'} Красный ореол — король под шахом или матом.</p></section>
    <aside><section className="card"><div className="eyebrow">ПОЗИЦИЯ</div><h2 role="status" aria-label="Статус партии" data-testid="game-status">{status(game)}</h2><label className="side-label">Ваша сторона<select aria-label="Ваша сторона" value={state.side} onChange={e => { reset(e.target.value as 'w'|'b'); }}><option value="w">Белые</option><option value="b">Чёрные</option></select></label><p className="muted">Смена стороны начинает новую партию.</p><div className="hint" data-testid="preview-info" data-preview-kind={hints ? hints.hypothetical ? 'conditional' : 'legal' : 'none'}>{hints ? `${hints.color === 'blue' ? 'Синие ● — союзная фигура.' : 'Красные × — фигура соперника.'} ${hints.hypothetical ? 'Предварительный просмотр при условной передаче хода. Эти ходы сейчас недоступны; пунктир — условный просмотр, не рекомендация линии и не карта атак.' : 'Легальные ходы текущей стороны.'}` : training ? 'Выберите свою фигуру. За соперника отвечает дебютное дерево.' : 'Выберите фигуру, чтобы увидеть доступные ходы. Играйте за обе стороны по очереди.'}</div>{notice && <p key={training ? run.receipts.length : 0} role={noticeRole} aria-live="polite" data-testid="move-feedback">{notice}</p>}</section>
    {progress && explorationLine && <section className="card" aria-label="Выбранная линия" data-testid="selected-opening">
      <h2>{explorationLine.eco} {explorationLine.name}</h2>
      <p role="status" data-testid="opening-progress">{progress.status === 'complete' ? 'Выбранная линия пройдена.' : progress.status === 'outside' ? 'Позиция вне выбранной линии. Вернитесь по истории или начните заново.' : 'Следующий ход выбранной линии:'}</p>
      {progress.status === 'next' && <button data-testid="opening-next" onClick={() => commitMove(progress.next.uci.slice(0,2) as Square, progress.next.uci.slice(2,4) as Square, progress.next.uci[4] as Promotion | undefined)}>{progress.next.san}</button>}
      <p className="muted">Вы играете обе стороны. Начать заново — вернуться к первому ходу этой линии.</p>
    </section>}
    {training && <TrainingPanel opening={trainingLine!} side={state.side} counts={run.counts}
      history={state.cursor !== state.moves.length} complete={outcome!.complete} clean={outcome!.clean}
      hintMessage={hintMessage} hintDisabledReason={hintDisabledReason}
      onHint={showTrainingHint} onRepeat={() => reset()} onNext={chooseTraining} />}
    <section className="card history"><div className="card-heading"><h2>История ходов</h2><span>{state.cursor} / {state.moves.length}</span></div><div className="nav"><button aria-label="В начало" disabled={!state.cursor} onClick={() => { updateGame(navigate(state,0)); clear(); }}>⏮</button><button aria-label="Назад" disabled={!state.cursor} onClick={() => { updateGame(navigate(state,state.cursor-1)); clear(); }}>←</button><button aria-label="Вперёд" disabled={state.cursor===state.moves.length} onClick={() => { updateGame(navigate(state,state.cursor+1)); clear(); }}>→</button><button aria-label="В конец" disabled={state.cursor===state.moves.length} onClick={() => { updateGame(navigate(state,state.moves.length)); clear(); }}>⏭</button></div><div className="moves">{state.moves.length ? state.moves.map((san,i) => <button key={i} className={state.cursor===i+1?'active':''} aria-label={`Позиция после ${i+1}: ${san}`} onClick={() => { updateGame(navigate(state,i+1)); clear(); }}><small>{i%2===0?`${i/2+1}.`:'…'}</small> {san}</button>) : <p className="muted">Первый ход — за вами.</p>}</div><button className="restart" onClick={() => { reset(); }}>↻ Начать заново</button></section>
    <section className="card analysis" aria-label="Дебютная позиция"><div className="eyebrow">ДЕБЮТНАЯ ВЫБОРКА</div><div data-testid="opening-names">{resolved.names.length ? resolved.names.map(o => <div key={o.id}><h3>{o.eco} {o.name}</h3>{!training && <button onClick={() => begin(o, true)}>Тренировать эту линию</button>}</div>) : <p>{resolved.next.size ? 'Позиция есть в выборке; точное именованное совпадение не достигнуто.' : 'Позиция вне тестовой выборки.'}</p>}</div><h3>Другие продолжения из общей выборки</h3>{localStatistics.data ? <StatisticsSource data={localStatistics.data} /> : <p className="muted">{localStatistics.invalid ? 'Набор статистики недоступен: ошибка проверки данных.' : 'Пилотный набор статистики не подключён.'}</p>}<div className="continuations">{[...resolved.next.values()].map(edge => <div className="continuation-row" data-testid="continuation-row" data-uci={edge.uci} key={edge.uci}><button disabled={training} onClick={() => commitMove(edge.uci.slice(0,2) as Square, edge.uci.slice(2,4) as Square, edge.uci[4] as Promotion | undefined)}>{edge.san}</button><MoveStatistics data={localStatistics.data} positionKey={positionKey(game)} uci={edge.uci} /></div>)}</div>{!resolved.next.size && <p className="muted">Известных продолжений нет. В исследовании можно играть дальше.</p>}<p className="muted">Продолжения — из именованных линий CC0. Статистика — ограниченный пилот отдельного источника. «Нет данных» не означает 0%. Оценка движка не рассчитана.</p><details><summary>Текущий FEN</summary><output data-testid="fen">{game.fen()}</output></details></section></aside></div>{catalogOpen && <OpeningCatalog onSelect={begin} />}</main>}
    <footer>CHESSOPENING LAB <span>Изучайте. Проверяйте. Играйте.</span></footer>
    </div>
    {promotion && <div className="modal-backdrop"><section ref={promotionDialogRef} role="dialog" aria-modal="true" aria-labelledby="promotion-title" className="modal"><h2 id="promotion-title">Превращение пешки</h2><p>Выберите фигуру</p><div className="promotion-options">{([['q','Ферзь'],['r','Ладья'],['b','Слон'],['n','Конь']] as const).map(([value,label]) => <button key={value} onClick={() => { commitMove(promotion.from,promotion.to,value as Promotion,promotion.action); setPromotion(null); }}>{label}</button>)}</div><button onClick={clear}>Отмена</button></section></div>}
  </div>;
}
