import { resultPercentages, statisticsFor, type Statistics } from './model';

const number = new Intl.NumberFormat('ru-RU');
const percent = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function StatisticsSource({ data }: { data: Statistics }) {
  const config = data.dataset;
  return <p className="muted statistics-source" data-testid="statistics-source">
    {config.source === 'lichess' ? 'Lichess' : 'Masters'} · {config.since} — {config.until}
    {config.source === 'lichess' && <> · Контроль: {config.speeds.join(', ')} · Рейтинговые группы: {config.ratings.join(', ')}</>}
    {' '}· Результат с точки зрения белых/чёрных, независимо от вашей стороны. Показаны не все ходы источника.
  </p>;
}

export function MoveStatistics({ data, positionKey, uci }: { data: Statistics | null; positionKey: string; uci: string }) {
  const move = statisticsFor(data, positionKey, uci);
  if (!move) return <div className="move-statistics" data-testid="move-statistics" data-uci={uci}>Нет данных</div>;
  const values = resultPercentages(move);
  return <div className="move-statistics" data-testid="move-statistics" data-uci={uci} data-total={move.total}>
    {values ? <>
      <div className="result-bar" role="img" aria-label={`Победы белых ${percent.format(values[0])}%, ничьи ${percent.format(values[1])}%, победы чёрных ${percent.format(values[2])}%`}>
        {values.map((value, i) => <span key={i} className={['result-white', 'result-draw', 'result-black'][i]} style={{ width: `${value}%` }} />)}
      </div>
      <span className="result-labels">Белые {percent.format(values[0])}% · Ничьи {percent.format(values[1])}% · Чёрные {percent.format(values[2])}%</span>
    </> : <span>Проценты не определены: партий нет.</span>}
    <span>Партий: {number.format(move.total)}</span>
    <small>Получено: {move.fetchedAt.slice(0, 10)} (UTC)</small>
  </div>;
}
