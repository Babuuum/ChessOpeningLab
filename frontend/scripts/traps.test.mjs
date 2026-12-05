import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TrapMode, TrapResult } from '../src/traps/TrapMode.tsx';
import { startTrap, submitTrapMove, traps } from '../src/traps/model.ts';
import { buildIndex, startTraining, trainingPlan } from '../src/openings/model.ts';
import { createTrainingRun } from '../src/openings/training.ts';

it('FUNC02/T5 catalog does not mount explanations, future moves, sources or opening continuations', () => {
  const html = renderToStaticMarkup(createElement(TrapMode, { onHome() {} }));
  for (const trap of traps) {
    expect(html).toContain(trap.name);
    expect(html).not.toContain(trap.explanation);
    expect(html).not.toContain(trap.sources[0].url);
    expect(renderToStaticMarkup(createElement(TrapResult, { trap, run: startTrap(trap, 'test') }))).toBe('');
  }
  expect(html).not.toContain('Другие продолжения');
});

it('FUNC02/T3,T4,T5 full session reveals an explanation only at the target, independent of FUNC01', () => {
  const trap = traps[0];
  const opening = { id: 'ruy', eco: 'C60', name: 'Ruy Lopez', moves: ['e2e4','e7e5','g1f3','b8c6','f1b5'] };
  const plan = trainingPlan(buildIndex([opening]), opening);
  const normalGame = startTraining(plan, 'w'), normalRun = createTrainingRun('normal', opening.id);
  const before = JSON.stringify({ normalGame, normalRun });
  let run = startTrap(trap, 'test');
  run = submitTrapMove(trap, run, { runId: run.id, id: '1' }, 'c4', 'f7').run;
  expect(renderToStaticMarkup(createElement(TrapResult, { trap, run }))).toBe('');
  run = submitTrapMove(trap, run, { runId: run.id, id: '2' }, 'c3', 'd5').run;
  const html = renderToStaticMarkup(createElement(TrapResult, { trap, run }));
  expect(html).toContain(trap.explanation); expect(html).toContain('Без ошибок и подсказок');
  expect(html).toContain(trap.sources[0].url); expect(html).toContain('noopener noreferrer');
  expect(renderToStaticMarkup(createElement(TrapResult, { trap, run: { ...run, hints: 1 } }))).not.toContain('Без ошибок и подсказок');
  expect(renderToStaticMarkup(createElement(TrapResult, { trap, run: { ...run, errors: 1 } }))).not.toContain('Без ошибок и подсказок');
  expect(JSON.stringify({ normalGame, normalRun })).toBe(before);
});
