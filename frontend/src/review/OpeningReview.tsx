import { useRef, useState } from 'react';
import { Chess, type Color, type Square } from 'chess.js';
import { Chessboard } from 'react-chessboard';
import { review, type Episode } from './report';
import './openingReview.css';

type Report = ReturnType<typeof review>;
const color = (side:Color) => side === 'w' ? 'Белые' : 'Чёрные';

function Replay({ report,side }:{ report:Report; side:Color }) {
  const [ply,setPly] = useState(0);
  const [episode,setEpisode] = useState<Episode>();
  const [selected,select] = useState<Square>();
  const [message,setMessage] = useState('');
  const [view,setView] = useState<'game'|'exercise'>('game');
  const board = new Chess();
  for (const move of report.moves.slice(0,ply)) board.move(move);

  function jump(next:number,target?:Episode) {
    setPly(next);
    setEpisode(target);
    select(undefined);
    setMessage('');
    setView(target ? 'exercise' : 'game');
  }

  function attempt(from:string,to:string) {
    if (!episode) return false;
    select(undefined);
    try {
      const move = new Chess(episode.fenBefore).move({from,to});
      if (episode.kind === 'error') setMessage(move.lan === episode.uci
        ? 'Этот ход повторяет ошибку. Найдите другой вариант.'
        : 'Известная ловушка обойдена. Сила выбранного хода не проверялась.');
      else setMessage(move.san === episode.reference
        ? 'Верно! Найдена учебная линия.'
        : 'В базе разобран другой ход. Попробуйте ещё раз.');
    } catch { setMessage('Так ходить нельзя. Выберите другой ход.'); }
    return false;
  }

  return <section className="card pg-review-board" aria-label="Повтор партии">
    <h2>{view==='game' ? 'Повтор партии' : 'Попробуйте ещё раз'}</h2>
    <p>Полуход {ply} из {report.moves.length} · {ply ? report.moves[ply-1] : 'Начальная позиция'}</p>
    <div className="pg-board">
      <Chessboard options={{id:'opening-review',position:board.fen(),boardOrientation:side==='w'?'white':'black',
        darkSquareStyle:{backgroundColor:'#6b8b7f'},lightSquareStyle:{backgroundColor:'#ebeee3'},
        squareStyles:selected?{[selected]:{backgroundColor:'#e4c669'}}:{},allowDragging:!!episode,
        onPieceDrop:({sourceSquare,targetSquare})=>targetSquare ? attempt(sourceSquare,targetSquare) : false,
        onSquareClick:({square})=>{
          if (!episode) return;
          const sq = square as Square;
          if (board.get(sq)?.color===side) select(sq===selected?undefined:sq);
          else if (selected) attempt(selected,sq);
        }
      }}/>
    </div>
    <div className="pg-actions">
      <button disabled={!ply} onClick={()=>jump(0)}>В начало</button>
      <button disabled={!ply} onClick={()=>jump(ply-1)}>Назад</button>
      <button disabled={ply===report.moves.length} onClick={()=>jump(ply+1)}>Вперёд</button>
      <button disabled={ply===report.moves.length} onClick={()=>jump(report.moves.length)}>В конец</button>
    </div>
    {episode && <div>
      <h3>{episode.name}</h3>
      <p>{episode.kind==='error'?'Избегите известной ошибки.':'Найдите учебное опровержение.'} Выберите фигуру и поле назначения.</p>
      <p role="status">{message}</p>
      <details key={episode.ply}><summary>Показать разбор</summary>
        <p>Сыграно {episode.played}. {episode.reference && 'В базе — '+episode.reference+'. '}{episode.explanation}</p>
        <a href={episode.source} rel="noreferrer" target="_blank">Источник позиции</a>
      </details>
    </div>}
    <h3>Ошибки по базе · {report.errors.length}</h3>
    <p>Упущенные учебные линии · {report.missed.length}</p>
    {report.episodes.map(e=><button key={e.ply} onClick={()=>jump(e.ply-1,e)}>
      Повторить · {e.ply} · {e.kind==='error'?'Ошибка':'Учебная линия'} · {e.name}
    </button>)}
    <small>Проверено ловушек — {report.coverage}. Другой ответ может быть равноценным. Отсутствие совпадений не гарантирует безошибочной игры.</small>
  </section>;
}

export function OpeningReview({home}:{home:()=>void}) {
  const [side,setSide] = useState<Color|''>('');
  const [pgn,setPgn] = useState('');
  const [report,setReport] = useState<Report>();
  const [error,setError] = useState('');
  const revision = useRef(0);
  function reset(){
    revision.current++;
    setReport(undefined);
    setError('');
  }
  async function load(file:File){
    reset(); setSide(''); setPgn('');
    const token=revision.current;
    if(file.size>32768){ setError('Файл превышает 32 КиБ. Выберите одну партию.');return; }
    try {
      const content=await file.text();
      if(token===revision.current) setPgn(content);
    } catch {if(token===revision.current) setError('Не удалось прочитать файл. Вставьте запись вручную.');}
  }
  return <main className="pg-review">
    <button onClick={home}>← На главную</button>
    <h1>Разбор дебюта</h1>
    <div className="pg-columns">
      <div>
        <form className="card" onSubmit={event=>{
          event.preventDefault(); reset();
          if(!side){setError('Выберите свой цвет.');return;}
          try {setReport(review(pgn,side));}
          catch {setError('Проверьте ходы и результат. Нужна одна завершённая стандартная партия без боковых линий, до 32 КиБ и 512 полуходов.');}
        }}>
          <h2>Завершённая партия</h2>
          <p>Выберите экспорт Lichess или Chess.com. Разбор выполняется в браузере. Запись не отправляется на сервер и очищается при выходе из раздела.</p>
          <label>Файл PGN<input type="file" accept=".pgn,.txt,application/x-chess-pgn"
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void load(file);}}/></label>
          <label>Или вставьте PGN<textarea rows={5} value={pgn} spellCheck={false} autoComplete="off"
            placeholder="1. e4 e5 2. Nf3 Nc6 3. Bc4 1-0" onChange={e=>{reset();setPgn(e.target.value);}}/></label>
          <div className="pg-actions">
            <label>Мой цвет <select value={side} onChange={e=>{reset();setSide(e.target.value as Color|'');}}>
              <option value="">Выберите</option><option value="w">Белые</option><option value="b">Чёрные</option>
            </select></label>
            <button type="submit" className="primary">Разобрать партию</button>
          </div>
          {error && <p role="alert">{error}</p>}
        </form>
        {report && side && <section className="card" aria-live="polite">
          <small>{color(side)} · {report.result} · результат из файла без проверки площадкой</small>
          <h2>{report.opening || 'Дебют не определён'}</h2>
          <p>{report.exit && report.exitSide ? 'Первый выход из дерева — полуход '+report.exit+' ('+color(report.exitSide)+'). Это само по себе не ошибка.' : 'Все ходы есть в дереве.'}</p>
          {!!report.returns.length && <p>Возвраты в дерево · {report.returns.join(', ')}</p>}
          {[...report.errors,...report.missed].map(s=><p key={s}>{s}</p>)}
        </section>}
      </div>
      {report && side ? <Replay report={report} side={side}/> : <section className="card pg-guide">
        <h2>Что можно проверить</h2>
        <p>Какая линия встретилась в партии и кто первым вышел из дерева дебютов.</p>
        <p>Где вы попали в известную ловушку или упустили её опровержение.</p>
        <p>Как сыграть иначе. Откройте найденный эпизод и повторите ход на доске.</p>
      </section>}
    </div>
  </main>;
}
