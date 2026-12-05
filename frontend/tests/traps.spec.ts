import { test, expect, type Page } from '@playwright/test';

async function square(page: Page, name: string, mobile: boolean) {
  const cell = page.locator(`[data-square="${name}"]`).first();
  if (mobile) await cell.tap(); else await cell.click();
}
async function move(page: Page, from: string, to: string, mobile: boolean) {
  await square(page, from, mobile); await square(page, to, mobile);
}
async function begin(page: Page, name = 'Мат Легаля') {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto('/');
  await page.getByRole('button', { name: /Дебютные ловушки/ }).click();
  await page.getByRole('button', { name: `Изучать: ${name}`, exact: true }).click();
  return errors;
}
async function noSpoilers(page: Page) {
  await expect(page.getByTestId('trap-explanation')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Результат ловушки' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Дебютная позиция' })).toHaveCount(0);
  await expect(page.getByTestId('opening-next')).toHaveCount(0);
  await expect(page.getByTestId('continuation-row')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Opening Puzzles/ })).toHaveCount(0);
  await expect(page.getByTestId('trap-hint')).toBeEmpty();
}

test('FUNC02/T2,T4,T5 errors, hint without move, assisted result, repeat and catalog', async ({ page, isMobile }) => {
  const errors = await begin(page);
  await noSpoilers(page);
  await page.getByText('Ход с клавиатуры', { exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Ход UCI' });
  await input.fill('c4c5'); await input.press('Enter');
  await expect(page.getByTestId('trap-feedback')).toContainText('Нелегальный');
  await expect(page.getByTestId('trap-errors')).toHaveText('1');
  await expect(page.locator('[data-square="c4"] [data-piece]')).toHaveCount(1);
  await input.fill('a2a3'); await input.press('Enter');
  await expect(page.getByTestId('trap-feedback')).toContainText('Ход легален');
  await expect(page.getByTestId('trap-errors')).toHaveText('2');
  await expect(page.locator('[data-square="a2"] [data-piece]')).toHaveCount(1);
  const hint = page.getByRole('button', { name: 'Подсказка', exact: true });
  await hint.focus(); await page.keyboard.press('Space'); await hint.click();
  await expect(page.getByTestId('trap-hint')).toContainText('Bxf7+');
  await expect(page.getByTestId('trap-hints')).toHaveText('1');
  await expect(page.getByTestId('trap-explanation')).toHaveCount(0);
  await expect(page.locator('[data-square="c4"] [data-piece]')).toHaveCount(1);
  await move(page, 'c4', 'f7', isMobile);
  await expect(page.locator('[data-square="e7"] [data-piece="bK"]')).toHaveCount(1);
  await noSpoilers(page); // No future Nd5 through general opening panels.
  await move(page, 'c3', 'd5', isMobile);
  await expect(page.getByRole('region', { name: 'Результат ловушки' })).toContainText('Ошибок: 2. Подсказок: 1.');
  await expect(page.getByTestId('trap-explanation')).toContainText('Шах слоном на f7');
  await expect(page.getByTestId('trap-clean')).toHaveCount(0);
  await expect(hint).toBeDisabled();
  await page.getByRole('button', { name: 'Повторить', exact: true }).click();
  await expect(page.getByTestId('trap-errors')).toHaveText('0');
  await expect(page.getByTestId('trap-hints')).toHaveText('0');
  await noSpoilers(page);
  await page.getByRole('button', { name: 'Каталог ловушек', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Изучать:/ })).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('FUNC02/T3 clean black exercise, orientation, checkmate halo and normal training regression', async ({ page, isMobile }) => {
  const errors = await begin(page, 'Ловушка Кинингера');
  await noSpoilers(page);
  const e5 = await page.locator('[data-square="e5"]').boundingBox();
  const e4 = await page.locator('[data-square="e4"]').boundingBox();
  expect(e5!.y).toBeGreaterThan(e4!.y); // Black orientation.
  await move(page, 'e5', 'd3', isMobile);
  await expect(page.getByTestId('trap-clean')).toBeVisible();
  await expect(page.getByTestId('trap-game-status')).toContainText('Мат');
  await expect(page.getByTestId('trap-explanation')).toContainText('пешка e2 связана');
  await expect(page.locator('[data-square="e1"]').first().locator(':scope > div')).toHaveCSS('box-shadow', /220, 38, 38/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Каталог ловушек', exact: true }).click();
  await page.getByRole('button', { name: 'На главный экран', exact: true }).click();
  await page.getByRole('button', { name: /Тренировать/ }).click();
  await page.getByRole('searchbox').fill('C60 Ruy Lopez');
  await page.getByRole('button', { name: 'Тренировать C60 Ruy Lopez', exact: true }).click();
  await expect(page.getByTestId('training-correct')).toHaveText('0');
  await page.getByRole('button', { name: 'Подсказка', exact: true }).click();
  await expect(page.getByTestId('training-hint-message')).toContainText('e4');
  await move(page, 'e2', 'e4', isMobile);
  await expect(page.getByTestId('training-correct')).toHaveText('1');
  await expect(page.getByRole('button', { name: /^Позиция после/ })).toHaveCount(2);
  await expect(page.getByTestId('trap-explanation')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('FUNC02/T3 black multi-step scenario has automatic replies and a correct material ending', async ({ page, isMobile }) => {
  const errors = await begin(page, 'Ловушка «Слон» (Elephant Trap)');
  for (const [from, to] of [['f6','d5'], ['f8','b4'], ['b4','d2'], ['e8','d8']]) {
    await move(page, from, to, isMobile);
  }
  await expect(page.getByRole('region', { name: 'Результат ловушки' })).toContainText('материальный выигрыш, не мат');
  await expect(page.getByTestId('trap-explanation')).toContainText('лишний конь за пешку');
  await expect(page.getByTestId('trap-clean')).toBeVisible();
  await expect(page.getByTestId('trap-game-status')).not.toContainText('Мат');
  expect(errors).toEqual([]);
});

for (const scenario of [
  { name: 'Ловушка Блэкберна — шиллинговый гамбит', moves: ['d8g5', 'g5g2', 'g2e4', 'd4f3'] },
  { name: 'Ловушка в гамбите Энглунда', moves: ['f8b4', 'b4c3', 'b2c1'] },
]) test(`FUNC02/T3,T5 keyboard completion: ${scenario.name}`, async ({ page }) => {
  const errors = await begin(page, scenario.name);
  await noSpoilers(page);
  await page.getByText('Ход с клавиатуры', { exact: true }).click();
  for (const move of scenario.moves) {
    const input = page.getByRole('textbox', { name: 'Ход UCI' });
    await input.fill(move); await input.press('Enter');
  }
  await expect(page.getByTestId('trap-clean')).toBeVisible();
  await expect(page.getByTestId('trap-game-status')).toContainText('Мат');
  await expect(page.getByTestId('trap-explanation')).toBeVisible();
  await page.getByRole('button', { name: 'Повторить', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: scenario.name })).toBeFocused();
  await noSpoilers(page);
  expect(errors).toEqual([]);
});
