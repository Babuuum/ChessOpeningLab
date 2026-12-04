import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildIndex, positionKey, startTraining, trainingHint, trainingPlan } from '../src/openings/model.ts';
import { position, navigate } from '../src/chess/core.ts';
import { createTrainingRun, submitTrainingAttempt, trainingOutcome } from '../src/openings/training.ts';
import { TrainingPanel } from '../src/openings/TrainingPanel.tsx';

const source = JSON.parse(readFileSync(new URL('../src/openings/data.json', import.meta.url), 'utf8'));
const selected = ['Ruy Lopez', 'Caro-Kann Defense', "King's Indian Defense", 'English Opening']
  .map(name => source.openings.find(opening => opening.name === name));
const index = buildIndex(selected);

it('FUNC01/T1,T4 real DATA-01 lines integrate hints, replies and run counts for both colors', () => {
  for (const opening of selected) for (const side of ['w', 'b']) {
    const plan = trainingPlan(index, opening);
    let state = startTraining(plan, side), run = createTrainingRun('test', opening.id), serial = 0;
    for (; serial <= opening.moves.length && !trainingOutcome(plan, state, run).complete; serial++) {
      const hint = trainingHint(plan, state);
      expect(hint.available, opening.name).toBe(true);
      if (!hint.available) throw Error('Missing graph hint');
      const uci = hint.edge.uci;
      const result = submitTrainingAttempt(plan, state, run, { runId: 'test', id: String(serial) }, uci.slice(0,2), uci.slice(2,4), uci[4]);
      expect(result.accepted, opening.name).toBe(true); state = result.state; run = result.run;
    }
    expect(positionKey(position(state))).toBe(plan.target);
    expect(trainingOutcome(plan, state, run)).toMatchObject({ complete: true, clean: true, errors: 0 });
    expect(run.counts.correct).toBe(side === 'w' ? Math.ceil(opening.moves.length/2) : Math.floor(opening.moves.length/2));
    expect(run.counts.hints).toBe(0); // Computing an oracle does not expose a user hint.
    expect(trainingOutcome(plan, navigate(state, 0), run).complete).toBe(false);
  }
});

it('FUNC01/T5 result UI labels, side, counters and native keyboard controls are explicit', () => {
  const props = { opening: selected[0], side: 'b', counts: { correct: 2, wrong: 0, illegal: 0, hints: 0 },
    history: false, complete: true, clean: true, hintMessage: '', hintDisabledReason: 'Линия завершена.',
    onHint() {}, onRepeat() {}, onNext() {} };
  const render = changes => renderToStaticMarkup(createElement(TrainingPanel, { ...props, ...changes }));
  const completed = render({});
  expect(completed).toContain('C60'); expect(completed).toContain('Ruy Lopez');
  expect(completed).toContain('чёрных'); expect(completed).toContain('Без ошибок и подсказок');
  expect(completed).toContain('Повторить'); expect(completed).toContain('Выбрать следующую линию');
  expect(completed).toMatch(/<button disabled=""[^>]*>Подсказка<\/button>/);
  const assisted = render({ clean: false, counts: { correct: 2, wrong: 1, illegal: 1, hints: 1 } });
  expect(assisted).not.toContain('Без ошибок и подсказок'); expect(assisted).toContain('Ошибок: 2');
  const history = render({ history: true, complete: false, hintDisabledReason: 'Просмотр истории.' });
  expect(history).not.toContain('Результат тренировки'); expect(history).toContain('Просмотр истории');
  expect(history).toContain('aria-live="polite"');
});

it('FUNC01/T1 full DATA-01 accepts c4/d4 transposition and hints Nc3 to real D35', () => {
  const target = source.openings.find(opening => opening.eco === 'D35' && opening.name === "Queen's Gambit Declined: Normal Defense");
  const fullIndex = buildIndex(source.openings);
  const plan = trainingPlan(fullIndex, target);
  let state = startTraining(plan, 'w'), run = createTrainingRun('transposed', target.id);
  for (const [id, uci] of ['c2c4', 'd2d4'].entries()) {
    const result = submitTrainingAttempt(plan, state, run, { runId: run.id, id: String(id) }, uci.slice(0,2), uci.slice(2,4));
    expect(result.accepted).toBe(true); state = result.state; run = result.run;
  }
  const hint = trainingHint(plan, state);
  expect(hint.available && hint.edge.uci).toBe('b1c3');
  const result = submitTrainingAttempt(plan, state, run, { runId: run.id, id: 'finish' }, 'b1', 'c3');
  expect(trainingOutcome(plan, result.state, result.run)).toMatchObject({ complete: true, clean: true });
});
