import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { URL } from 'node:url';

const path = new URL('../src/statistics/pilot.generated.json', import.meta.url);
const pilot = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
const initialKey = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
const row = (page, uci) => page.locator(`[data-testid="continuation-row"][data-uci="${uci}"]`);
async function move(page, from, to, mobile) {
  for (const square of [from, to]) {
    const cell = page.locator(`[data-square="${square}"]`).first();
    if (mobile) await cell.tap(); else await cell.click();
  }
}

test('DATA02B/S4 real pilot distribution, unknown moves, history, restart and side', async ({ page, isMobile }) => {
  test.skip(!pilot, 'Private real pilot export absent: run tools/export_stats.py on Fedora');
  const errors = [], external = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (new URL(request.url()).origin !== 'http://127.0.0.1:5173') external.push(request.url()); });
  await page.goto('/');
  await page.getByRole('button', { name: /Исследовать/ }).click();
  const data = pilot.positions.find(position => position.positionKey === initialKey);
  const e4 = data.moves.find(move => move.uci === 'e2e4');
  const stats = row(page, 'e2e4').getByTestId('move-statistics');
  await expect(stats).toHaveAttribute('data-total', String(e4.total));
  const percentages = [e4.white, e4.draws, e4.black].map(count => new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(count / e4.total * 100));
  for (const [i, label] of ['Белые', 'Ничьи', 'Чёрные'].entries()) await expect(stats).toContainText(`${label} ${percentages[i]}%`);
  await expect(stats).toContainText(`Партий: ${new Intl.NumberFormat('ru-RU').format(e4.total)}`);
  const bar = stats.getByRole('img');
  await expect(bar).toBeVisible();
  const widths = await bar.locator('span').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().width));
  expect(Math.abs(widths[0] / widths.reduce((a, b) => a + b, 0) - e4.white / e4.total)).toBeLessThan(0.02);
  await expect(page.getByTestId('statistics-source')).toContainText('Lichess');
  await expect(page.getByTestId('statistics-source')).toContainText('2025-01 — 2025-12');
  await expect(page.getByTestId('statistics-source')).toContainText('1600, 1800, 2000');
  const missing = page.getByTestId('move-statistics').filter({ hasText: /^Нет данных$/ });
  await expect(missing).toHaveCount(20 - data.moves.length);
  await expect(missing.first().getByRole('img')).toHaveCount(0);
  await move(page, 'e2', 'e4', isMobile);
  const afterE4 = pilot.positions.find(position => position.positionKey.startsWith('rnbqkbnr/pppppppp/8/8/4P3/'));
  const e5 = afterE4.moves.find(move => move.uci === 'e7e5');
  await expect(row(page, 'e7e5').getByTestId('move-statistics')).toHaveAttribute('data-total', String(e5.total));
  await move(page, 'e7', 'e5', isMobile);
  await expect(page.getByTestId('move-statistics').filter({ hasText: /^Нет данных$/ })).toHaveCount(await page.getByTestId('continuation-row').count());
  await page.getByRole('button', { name: 'В начало', exact: true }).click();
  await expect(stats).toHaveAttribute('data-total', String(e4.total));
  await page.getByRole('button', { name: /Начать заново/ }).click();
  await page.getByRole('combobox', { name: 'Ваша сторона' }).selectOption('b');
  await expect(stats).toContainText(`Белые ${percentages[0]}%`);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth)).toBe(true);
  expect(errors).toEqual([]); expect(external).toEqual([]);
});

test('DATA02B/S3 transposed QGD statistics match canonical order', async ({ page, isMobile }) => {
  test.skip(!pilot, 'Private real pilot export absent: run tools/export_stats.py on Fedora');
  await page.goto('/'); await page.getByRole('button', { name: /Исследовать/ }).click();
  for (const [from, to] of [['d2','d4'], ['d7','d5'], ['c2','c4'], ['e7','e6']]) await move(page, from, to, isMobile);
  const key = (await page.getByTestId('fen').textContent()).split(' ').slice(0, 4).join(' ');
  const qgd = pilot.positions.find(position => position.positionKey === key);
  const known = qgd.moves.find(move => move.uci === 'b1c3');
  await expect(row(page, 'b1c3').getByTestId('move-statistics')).toHaveAttribute('data-total', String(known.total));
  const text = await row(page, 'b1c3').getByTestId('move-statistics').textContent();
  await page.getByRole('button', { name: /Начать заново/ }).click();
  for (const [from, to] of [['c2','c4'], ['e7','e6'], ['d2','d4'], ['d7','d5']]) await move(page, from, to, isMobile);
  expect((await page.getByTestId('fen').textContent()).split(' ').slice(0, 4).join(' ')).toBe(key);
  await expect(row(page, 'b1c3').getByTestId('move-statistics')).toHaveText(text);
});
