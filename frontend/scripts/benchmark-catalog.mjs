// Run against an explicitly started local Vite server; no production/network changes.
import assert from 'node:assert/strict';
import process from 'node:process';
import { URL } from 'node:url';
import { chromium } from '@playwright/test';

const base = new URL(process.env.BENCH_BASE_URL || 'http://127.0.0.1:5173');
assert(base.hostname === '127.0.0.1' && base.protocol === 'http:' && !base.username && !base.password);
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const mobile of [false, true]) {
    const context = await browser.newContext({ viewport: mobile ? { width: 375, height: 812 } : { width: 1280, height: 900 }, isMobile: mobile, hasTouch: mobile });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base.origin);
    await page.getByRole('button', { name: /Исследовать/ }).click();
    const time = () => page.evaluate(() => globalThis.performance.now());
    const dom = () => page.evaluate(() => ({
      elements: globalThis.document.querySelectorAll('.catalog *').length,
      families: globalThis.document.querySelectorAll('[data-testid="catalog-entry"]').length,
      variants: globalThis.document.querySelectorAll('[data-testid="catalog-variant"]').length,
    }));
    const start = await time();
    await page.getByRole('button', { name: 'Каталог', exact: true }).click();
    await page.getByRole('region', { name: 'Каталог дебютов' }).waitFor();
    const openMs = await time() - start;
    const closed = await dom(); assert.equal(closed.variants, 0); assert(closed.families <= 10);
    const expandLabels = await page.getByRole('button', { name: /^Раскрыть варианты/ }).allTextContents();
    for (const label of expandLabels) await page.getByRole('button', { name: label, exact: true }).click();
    const expanded = await dom(); assert(expanded.variants <= 100);
    const searchStart = await time();
    await page.getByRole('searchbox').fill('C60 Ruy Lopez');
    await page.getByRole('button', { name: 'Тренировать C60 Ruy Lopez', exact: true }).waitFor();
    const searchMs = await time() - searchStart;
    const searched = await dom();
    const selectStart = await time();
    await page.getByRole('button', { name: 'Тренировать C60 Ruy Lopez', exact: true }).click();
    await page.getByTestId('training-status').waitFor();
    const selectMs = await time() - selectStart;
    assert.deepEqual(errors, []);
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth));
    process.stdout.write(JSON.stringify({ mobile, measurement: 'browser action wall time incl. Playwright overhead', openMs, searchMs, selectMs, closed, expanded, searched }) + '\n');
    await context.close();
  }
} finally { await browser.close(); }
