import { test, expect, type Page } from '@playwright/test';

const overlay = (page: Page, square: string) => page.locator(`[data-square="${square}"]`).first().locator(':scope > div');
async function tap(page: Page, square: string, mobile: boolean) {
  const cell = page.locator(`[data-square="${square}"]`).first();
  if (mobile) await cell.tap(); else await cell.click();
}
async function move(page: Page, from: string, to: string, mobile: boolean) {
  await tap(page, from, mobile); await tap(page, to, mobile);
}
async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto('/');
  await page.getByRole('button', { name: /Исследовать/ }).click();
  return errors;
}

for (const side of ['w', 'b']) test(`UX01 check, defense, history and mate with orientation ${side}`, async ({ page, isMobile }) => {
  const errors = await open(page);
  await page.getByRole('combobox', { name: 'Ваша сторона' }).selectOption(side);
  await page.getByRole('button', { name: 'Показать все ходы', exact: true }).click();
  for (const [from, to] of [['e2','e4'], ['f7','f6'], ['d1','h5']]) await move(page, from, to, isMobile);
  await expect(page.getByTestId('game-status')).toContainText('шах');
  await expect(overlay(page, 'e8')).toHaveCSS('box-shadow', /rgb\(220, 38, 38\)|rgba\(220, 38, 38/);
  await tap(page, 'e8', isMobile);
  await expect(overlay(page, 'e8')).toHaveCSS('outline-style', 'solid');
  await expect(overlay(page, 'e8')).toHaveCSS('box-shadow', /220, 38, 38/);
  await expect(page.getByText(/условный preview другой стороны скрыт/)).toBeVisible();
  await move(page, 'g7', 'g6', isMobile);
  await expect(overlay(page, 'e8')).toHaveCSS('box-shadow', 'none');
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(overlay(page, 'e8')).toHaveCSS('box-shadow', /220, 38, 38/);
  await page.getByRole('button', { name: 'Вперёд', exact: true }).click();
  await expect(overlay(page, 'e8')).toHaveCSS('box-shadow', 'none');
  await page.getByRole('button', { name: /Начать заново/ }).click();
  for (const [from, to] of [['f2','f3'], ['e7','e5'], ['g2','g4'], ['d8','h4']]) await move(page, from, to, isMobile);
  await expect(page.getByTestId('game-status')).toContainText('Мат');
  await expect(overlay(page, 'e1')).toHaveCSS('box-shadow', /220, 38, 38/);
  await page.getByRole('button', { name: 'Скрыть все ходы', exact: true }).click();
  await expect(overlay(page, 'e1')).toHaveCSS('box-shadow', /220, 38, 38/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('UX02 toggle by keyboard, e4/e5, history, restart and side colors', async ({ page, isMobile }) => {
  const errors = await open(page);
  const initial = await page.getByTestId('fen').textContent();
  const toggle = page.getByRole('button', { name: 'Показать все ходы', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(overlay(page, 'e4')).toHaveCSS('background-image', 'none');
  await toggle.focus(); await page.keyboard.press('Space');
  const enabled = page.getByRole('button', { name: 'Скрыть все ходы', exact: true });
  await expect(enabled).toHaveAttribute('aria-pressed', 'true');
  await expect(overlay(page, 'e4')).toHaveCSS('background-image', /data:image\/svg\+xml/);
  const conditional = decodeURIComponent(await overlay(page, 'e5').evaluate(element => getComputedStyle(element).backgroundImage));
  expect(conditional).toContain('stroke-dasharray');
  await expect(page.getByTestId('fen')).toHaveText(initial!);
  await move(page, 'e2', 'e4', isMobile);
  const e5Markers = await overlay(page, 'e5').evaluate(element => {
    const image = decodeURIComponent(getComputedStyle(element).backgroundImage);
    const xml = image.slice(image.indexOf('<svg'), image.lastIndexOf('</svg>') + 6);
    return [...new DOMParser().parseFromString(xml, 'image/svg+xml').querySelectorAll('circle')]
      .map(circle => ({ x: circle.getAttribute('cx'), radius: circle.getAttribute('r'),
        fill: circle.getAttribute('fill'), stroke: circle.getAttribute('stroke'), dash: circle.getAttribute('stroke-dasharray') }));
  });
  // Black e7-e5 is real; white e4-e5 is only conditional. Both target e5.
  await expect(page.getByTestId('game-status')).toHaveText('Ход чёрных');
  expect(e5Markers).toContainEqual({ x: '72', radius: '6', fill: '#d52d46', stroke: null, dash: null });
  expect(e5Markers.filter(marker => marker.x === '72').every(marker => marker.dash === null)).toBe(true);
  expect(e5Markers).toContainEqual({ x: '28', radius: '6', fill: '#1971d9', stroke: null, dash: null });
  expect(e5Markers).toContainEqual({ x: '28', radius: '19', fill: 'none', stroke: '#1971d9', dash: '4 4' });
  await expect(page.getByText(/Внешний пунктир — условный preview: сейчас этот ход недоступен/)).toBeVisible();
  await move(page, 'e7', 'e5', isMobile);
  await expect(overlay(page, 'e5')).toHaveCSS('background-image', 'none');
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(overlay(page, 'e5')).toHaveCSS('background-image', /data:image\/svg\+xml/);
  await page.getByRole('button', { name: /Начать заново/ }).click();
  await expect(page.getByTestId('fen')).toHaveText(initial!);
  await expect(enabled).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('combobox', { name: 'Ваша сторона' }).selectOption('b');
  expect(decodeURIComponent(await overlay(page, 'e4').evaluate(element => getComputedStyle(element).backgroundImage))).toContain('#d52d46');
  await enabled.click();
  await expect(overlay(page, 'e4')).toHaveCSS('background-image', 'none');
  await tap(page, 'e2', isMobile);
  await expect(overlay(page, 'e4')).toHaveCSS('background-image', /linear-gradient/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
