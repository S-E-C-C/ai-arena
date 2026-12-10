// Browser smoke for the coverage/cost overview page (overview.html + assets/overview.js).
// Like smoke.spec.mjs, expected counts are DERIVED from the committed manifest (tasks.json) so they
// track the data (adding submissions never silently breaks them) while still catching a real
// render/shape regression — e.g. overview.js failing to build the matrix or the cost bars.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const OV = '/overview.html';
const CAMPAIGN = ['savannah-ecosystem', 'tokyo-island', 'london-island'];

const _manifest = JSON.parse(readFileSync(new URL('../../tasks.json', import.meta.url)));
const _tasks = _manifest.tasks || _manifest;
const _campaign = _tasks.filter((t) => CAMPAIGN.includes(t.id || t.slug));
// one ✅ matrix cell per distinct (model, effort, task) across the three campaign tasks
const _triples = new Set();
let _costable = 0;
for (const t of _campaign) {
  for (const s of t.submissions || []) {
    _triples.add(`${s.model || s.modelId}|${s.effort}|${t.id || t.slug}`);
    if (typeof s.costUsd === 'number') _costable += 1;
  }
}
const EXPECT_YES = _triples.size;   // ticked cells in the coverage matrix
const EXPECT_BARS = _costable;      // cost bars across the three per-task charts

// console errors that are not the page's own fault (the browser auto-requests /favicon.ico; the
// page itself links the real assets/favicon.svg) are filtered — a JS exception (pageerror) is not.
function errorSink(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(`console: ${m.text()}`); });
  return errors;
}

test('overview: matrix + cost charts render from tasks.json with no JS errors', async ({ page }) => {
  const errors = errorSink(page);
  await page.goto(OV);

  // coverage matrix populates from the fetched manifest
  await page.locator('.ov-cov td.yes').first().waitFor();
  expect(await page.locator('.ov-cov td.yes').count()).toBe(EXPECT_YES);
  // a provider with no submissions (e.g. Gemini) is shown as an explicit gap, not dropped
  await expect(page.locator('.ov-cov tr.ov-empty').first()).toContainText('尚無提交');

  // cost view: one horizontal bar per costable config across the three task charts
  await page.locator('#ov-t2').click();
  await page.locator('.ov-bar').first().waitFor();
  expect(await page.locator('.ov-bar').count()).toBe(EXPECT_BARS);
  expect(await page.locator('.ov-chart').count()).toBe(CAMPAIGN.length);

  expect(errors).toEqual([]);
});

test('overview: return link goes to the gallery; table view is available (chart relief)', async ({ page }) => {
  await page.goto(OV);

  // the only header affordance is a same-tab return link to the gallery root
  const link = page.locator('.site-header .portfolio-link');
  await expect(link).toHaveAttribute('href', './');
  const href = await link.evaluate((a) => a.href);
  expect(new URL(href).pathname).toBe('/');

  // the cost view offers a table rendering (the dataviz relief rule + an accessible fallback)
  await page.locator('#ov-t2').click();
  await page.locator('.ov-bar').first().waitFor();
  await page.locator('#ov-mtable').click();
  await expect(page.locator('#ov-tables')).toBeVisible();
  await expect(page.locator('#ov-charts')).toBeHidden();
  expect(await page.locator('#ov-tables table.ov-ct').count()).toBe(CAMPAIGN.length);
});

test('overview: hovering a cost bar shows the token-breakdown hover card (input/output/cached/total)', async ({ page }) => {
  const errors = errorSink(page);
  await page.goto(OV);
  await page.locator('#ov-t2').click();
  const bar = page.locator('.ov-bar').first();
  await bar.waitFor();
  const label = await bar.getAttribute('data-label');

  await bar.hover();
  const tip = page.locator('#ov-tip');
  await expect(tip).toBeVisible();
  await expect(tip.locator('.tip-title')).toHaveText(label);        // card names the hovered config
  await expect(tip).toContainText('Tokens used');
  for (const row of ['Input', 'Output', 'Cached', 'Total']) await expect(tip).toContainText(row);
  // every campaign bar carries metrics, so the values are real numbers, not the em-dash fallback
  const firstVal = (await tip.locator('.tip-tokens dd').first().innerText()).trim();
  expect(firstVal).toMatch(/\d/);
  expect(firstVal).not.toBe('—');

  // leaving the bars hides the card again
  await page.mouse.move(2, 2);
  await expect(tip).toBeHidden();

  expect(errors).toEqual([]);
});
