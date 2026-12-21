import { test, expect, type Page } from '@playwright/test';

async function tap(page: Page, square: string, mobile: boolean) {
  const cell = page.locator(`[data-square="${square}"]`).first();
  if (mobile) await cell.tap(); else await cell.click();
}
async function move(page: Page, from: string, to: string, mobile: boolean) {
  await tap(page, from, mobile); await tap(page, to, mobile);
}
async function start(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto('/');
  await page.getByRole('button', { name: /Тренировать/ }).click();
  await page.getByRole('searchbox').fill('C60 Ruy Lopez');
  await page.getByRole('button', { name: 'Тренировать C60 Ruy Lopez', exact: true }).click();
  return errors;
}

test('FUNC01/T2,T3 preview, errors, duplicate input, hints, history and assisted result', async ({ page, isMobile }) => {
  const errors = await start(page);
  const initial = await page.getByTestId('fen').textContent();
  await expect(page.getByRole('region', { name: 'Текущая тренировка' })).toBeVisible();
  await tap(page, 'e7', isMobile); // Only a conditional preview, not a bad move.
  await tap(page, 'e2', isMobile); // Choosing one's piece must not count an attempt.
  await expect(page.getByTestId('training-illegal')).toHaveText('0');
  await expect(page.getByTestId('training-wrong')).toHaveText('0');
  // The selected e2 pawn cannot advance three squares. A double click is one submission.
  await page.locator('[data-square="e5"]').first().dblclick();
  await expect(page.getByTestId('training-illegal')).toHaveText('1');
  await expect(page.getByTestId('move-feedback')).toContainText('Нелегальный');
  await expect(page.getByTestId('fen')).toHaveText(initial!);
  await move(page, 'd2', 'd4', isMobile);
  await expect(page.getByTestId('training-wrong')).toHaveText('1');
  await expect(page.getByTestId('move-feedback')).toContainText('легален');
  await expect(page.getByTestId('move-feedback')).toContainText('Позиция не изменилась.');
  await expect(page.getByTestId('move-feedback')).toContainText('Нажмите «Подсказка»');
  await expect(page.getByTestId('training-hints')).toHaveText('0');
  await expect(page.getByTestId('training-correct')).toHaveText('0');
  await expect(page.getByTestId('fen')).toHaveText(initial!);
  const hint = page.getByRole('button', { name: 'Подсказка', exact: true });
  await hint.focus(); await page.keyboard.press('Space');
  await expect(page.getByTestId('training-hint-message')).toContainText('e4 (e2 → e4)');
  await hint.click();
  await expect(page.getByTestId('training-hints')).toHaveText('1');
  await expect(page.getByTestId('fen')).toHaveText(initial!);
  await move(page, 'e2', 'e4', isMobile);
  await expect(page.getByTestId('training-correct')).toHaveText('1');
  await expect(page.getByRole('button', { name: /^Позиция после/ })).toHaveCount(2);
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(hint).toBeDisabled();
  await expect(page.getByTestId('training-hint-message')).toContainText('истории');
  await expect(page.getByTestId('training-hint-message')).not.toContainText('e2 → e4');
  await expect(page.getByTestId('training-correct')).toHaveText('1');
  await page.getByRole('button', { name: 'В конец', exact: true }).click();
  await expect(hint).toBeEnabled();
  await move(page, 'g1', 'f3', isMobile); await move(page, 'f1', 'b5', isMobile);
  const result = page.getByRole('region', { name: 'Результат тренировки' });
  await expect(result).toBeVisible(); await expect(result).toContainText('Ошибок: 2. Подсказок: 1.');
  await expect(page.getByTestId('move-feedback')).toHaveText('Верно. Линия завершена.');
  await expect(page.getByTestId('training-correct')).toHaveText('3');
  await expect(page.getByTestId('training-clean')).toHaveCount(0);
  await expect(hint).toBeDisabled();
  await page.getByRole('button', { name: 'Повторить', exact: true }).click();
  for (const id of ['correct', 'wrong', 'illegal', 'hints']) await expect(page.getByTestId('training-' + id)).toHaveText('0');
  await expect(result).toHaveCount(0);
  await expect(page.getByTestId('fen')).toHaveText(initial!);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('FUNC01/T4 clean runs for both sides, restart, next target and target retention', async ({ page, isMobile }) => {
  const errors = await start(page);
  for (const side of ['w', 'b']) {
    await page.getByRole('combobox', { name: 'Ваша сторона' }).selectOption(side);
    await expect(page.getByTestId('training-correct')).toHaveText('0');
    const moves = side === 'w' ? [['e2','e4'],['g1','f3'],['f1','b5']] : [['e7','e5'],['b8','c6']];
    for (const [from, to] of moves) await move(page, from, to, isMobile);
    await expect(page.getByTestId('training-status')).toHaveText('Линия завершена!');
    await expect(page.getByTestId('training-clean')).toHaveText('Без ошибок и подсказок');
    await expect(page.getByTestId('training-correct')).toHaveText(String(moves.length));
    await expect(page.getByRole('region', { name: 'Результат тренировки' })).toContainText(side === 'w' ? 'белых' : 'чёрных');
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Результат тренировки' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Подсказка', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'В конец', exact: true }).click();
    await expect(page.getByTestId('training-clean')).toBeVisible();
    if (side === 'w') {
      await page.getByRole('button', { name: /Начать заново/ }).click();
      await expect(page.getByTestId('training-correct')).toHaveText('0');
    }
  }
  const next = page.getByRole('button', { name: 'Выбрать следующую линию', exact: true });
  await next.focus(); await page.keyboard.press('Enter');
  await page.getByRole('searchbox').fill('B20 Sicilian Defense');
  await page.getByRole('button', { name: 'Тренировать B20 Sicilian Defense', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Текущая тренировка' })).toContainText('B20 Sicilian Defense');
  for (const id of ['correct', 'wrong', 'illegal', 'hints']) await expect(page.getByTestId('training-' + id)).toHaveText('0');
  await page.getByRole('button', { name: 'Подсказка', exact: true }).click();
  // Side stays black when choosing the next line: initial e4 was automatic.
  await expect(page.getByTestId('training-hint-message')).toContainText('c5');
  await expect(page.getByTestId('training-hints')).toHaveText('1');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('FUNC01/T3 desktop drag counts one user action and one automatic reply', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Drag uses mouse; mobile tap paths are covered above');
  await start(page);
  const from = await page.locator('[data-square="e2"]').first().boundingBox();
  const to = await page.locator('[data-square="e4"]').first().boundingBox();
  await page.mouse.move(from!.x + from!.width/2, from!.y + from!.height/2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width/2, to!.y + to!.height/2, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('training-correct')).toHaveText('1');
  await expect(page.getByRole('button', { name: /^Позиция после/ })).toHaveCount(2);
  await page.getByRole('button', { name: 'Подсказка', exact: true }).click();
  await expect(page.getByTestId('training-hint-message')).toContainText('Nf3');
});


test('FUNC01/T1 real transposed training branch gets a valid continuation and finishes', async ({ page, isMobile }) => {
  await start(page);
  await page.getByRole('button', { name: 'Тренировка ↗', exact: true }).click();
  const target = "D35 Queen's Gambit Declined: Normal Defense";
  await page.getByRole('searchbox').fill(target);
  await page.getByRole('button', { name: `Тренировать ${target}`, exact: true }).click();
  // Play c4 before d4; the existing graph replies rejoin the QGD position.
  await move(page, 'c2', 'c4', isMobile);
  await move(page, 'd2', 'd4', isMobile);
  await expect(page.getByTestId('training-correct')).toHaveText('2');
  const before = await page.getByTestId('fen').textContent();
  await page.getByRole('button', { name: 'Подсказка', exact: true }).click();
  await expect(page.getByTestId('training-hint-message')).toContainText('Nc3');
  await expect(page.getByTestId('fen')).toHaveText(before!);
  await move(page, 'b1', 'c3', isMobile);
  await expect(page.getByTestId('training-status')).toHaveText('Линия завершена!');
  await expect(page.getByTestId('training-correct')).toHaveText('3');
  await expect(page.getByTestId('training-hints')).toHaveText('1');
  await expect(page.getByTestId('training-clean')).toHaveCount(0);
});
