import type { Color } from 'chess.js';
import type { Opening } from './import';
import type { TrainingCounts } from './training';

export function TrainingPanel({ opening, side, counts, history, complete, clean, hintMessage, hintDisabledReason,
  onHint, onRepeat, onNext }: { opening: Opening; side: Color; counts: TrainingCounts; history: boolean;
  complete: boolean; clean: boolean; hintMessage: string; hintDisabledReason: string;
  onHint: () => void; onRepeat: () => void; onNext: () => void }) {
  return <section className="card training-info" aria-label="Текущая тренировка">
    <h2>{opening.eco} {opening.name}</h2>
    <p role="status" data-testid="training-status">{history ? 'Просмотр истории — вернитесь в конец для продолжения.' : complete ? 'Линия завершена!' : `Ваш ход: ${side === 'w' ? 'белые' : 'чёрные'}.`}</p>
    <dl className="training-metrics" aria-label="Показатели прохождения">
      <div><dt>Правильные попытки</dt><dd data-testid="training-correct">{counts.correct}</dd></div>
      <div><dt>Неверные легальные ходы</dt><dd data-testid="training-wrong">{counts.wrong}</dd></div>
      <div><dt>Нелегальные попытки</dt><dd data-testid="training-illegal">{counts.illegal}</dd></div>
      <div><dt>Использовано подсказок</dt><dd data-testid="training-hints">{counts.hints}</dd></div>
    </dl>
    <button disabled={!!hintDisabledReason} aria-describedby="training-hint-message" onClick={onHint}>Подсказка</button>
    <p id="training-hint-message" data-testid="training-hint-message" role="status" aria-live="polite">{hintDisabledReason || hintMessage}</p>
    {complete && !history && <div role="region" aria-label="Результат тренировки" className="training-result">
      <h3>Успешное завершение</h3>
      <p>Вы играли за {side === 'w' ? 'белых' : 'чёрных'}. Ошибок: {counts.wrong + counts.illegal}. Подсказок: {counts.hints}.</p>
      {clean && <p data-testid="training-clean">Без ошибок и подсказок</p>}
      <div className="training-actions"><button onClick={onRepeat}>Повторить</button><button onClick={onNext}>Выбрать следующую линию</button></div>
    </div>}
    <p className="muted">Подсказка — путь к цели из дерева, не оценка силы хода. Автоответы не входят в показатели. Принимаются транспозиции без повторения позиций.</p>
  </section>;
}
