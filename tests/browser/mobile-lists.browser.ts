import {
  blankDefinition,
  boardTypePresets,
  saveBoardSchema,
} from '@interlock/core';
import { chromium, type Browser, type Locator } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { paths } from '../../packages/ui/src/routes/paths';
import { expectAccessible } from './accessibility';
import { openBrowserApp } from './app';
import { seedScreens } from './seed';

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
});

async function expectFits(table: Locator) {
  await expect
    .poll(() =>
      table.evaluate(
        (el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth,
      ),
    )
    .toBe(0);
}

it('stacks active and completed run details and keeps distinct harness actions reachable at 320px', async () => {
  const app = await openBrowserApp();
  const context = await browser.newContext({
    viewport: { width: 320, height: 667 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    const { run } = seedScreens(app.engine);
    app.engine.cancel(run.runId);
    const table = page.getByRole('table', { name: 'Runs', exact: true });
    await page.goto(app.url + paths.runs());
    await table.getByText('Release 0.3.1').waitFor();
    await expectFits(table);
    await table.getByText(/Waiting for an agent/).waitFor();
    await page.getByRole('tab', { name: /History/ }).click();
    const row = table.getByRole('row').filter({ hasText: 'Release 0.3.0' });
    await row.getByText('cancelled', { exact: true }).waitFor();
    await expectFits(table);
    expect(await row.innerText()).toContain(run.runId.slice(0, 8));
    expect(await row.locator('time').getAttribute('datetime')).toBeTruthy();
    expect(await row.innerText()).toMatch(/\d+ steps?/);
    await expectAccessible(page, 'mobile-runs@320', {
      include: 'table[aria-label="Runs"]',
    });
    for (const harness of ['codex', 'claude-code', 'pi'] as const) {
      app.engine.executors.saveProfile({
        id: harness,
        harness,
        name: harness,
        enabled: true,
        expectedRevision: 0,
      });
    }
    await page.goto(app.url + '/settings/ai');
    const harnesses = page.getByRole('table', {
      name: 'Harnesses',
      exact: true,
    });
    await harnesses.waitFor();
    await expectFits(harnesses);
    expect(
      await page
        .getByText('Harness execution is not attached to this server')
        .count(),
    ).toBe(1);
    expect(
      await harnesses.getByRole('link', { name: 'Setup instructions' }).count(),
    ).toBe(3);
    await expectAccessible(page, 'mobile-harnesses@320', {
      include: 'table[aria-label="Harnesses"]',
    });
    const defaults = harnesses.getByRole('button', {
      name: 'Advanced settings for Codex',
    });
    await defaults.press('Enter');
    await page
      .getByRole('form', { name: 'Advanced settings for Codex' })
      .waitFor();
    await expectFits(harnesses);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect
      .poll(() => defaults.evaluate((el) => el === document.activeElement))
      .toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(() => harnesses.getAttribute('data-stacked')).toBe(null);
  } finally {
    await context.close();
    await app.close();
  }
});

it('selects a populated stage and preserves explicit stage choice, counts and filters on return', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 320, height: 667 } });
  page.setDefaultTimeout(5000);
  try {
    const { board, release } = seedScreens(app.engine);
    const path =
      paths.board(board.id) + '?status=waiting&workflow=' + release.id;
    await page.goto(app.url + path);
    const stage = page.getByRole('combobox', { name: 'Stage', exact: true });
    await expect.poll(() => stage.inputValue()).toBe('Review · 2');
    const columns = page.getByRole('region', { name: 'Board columns' });
    expect(
      await columns.evaluate((el) => el.clientWidth === el.scrollWidth),
    ).toBe(true);
    await page
      .getByRole('button', { name: /Previous stage: Draft/ })
      .press('Enter');
    await page.getByText('No cards in this stage.').waitFor();
    await expect
      .poll(() => stage.evaluate((el) => el === document.activeElement))
      .toBe(true);
    await page.reload();
    await expect.poll(() => stage.inputValue()).toBe('Draft · 0');
    await stage.click();
    await page.getByRole('option', { name: 'Review · 2' }).click();
    const source = page.url();
    expect(new URL(source).searchParams.get('stage')).toBe(board.columns[1].id);
    await columns.getByRole('link', { name: 'Release 0.3.1' }).click();
    await page.getByRole('button', { name: 'Back to board' }).click();
    await expect.poll(() => page.url()).toBe(source);
    await expect.poll(() => stage.inputValue()).toBe('Review · 2');
    await page.getByRole('combobox', { name: 'Status', exact: true }).click();
    await page.getByRole('option', { name: 'Completed' }).click();
    await page.getByText('No runs match these filters.').waitFor();
    expect(new URL(page.url()).searchParams.has('stage')).toBe(false);
  } finally {
    await page.close();
    await app.close();
  }
});

it('remembers a typed board page and stage across an inspector visit', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 375, height: 760 } });
  page.setDefaultTimeout(5000);
  try {
    const { engine } = app;
    const definition = blankDefinition();
    definition.nodes[1].stage = 'Build';
    const workflow = engine.create('Build', '', definition);
    engine.publish(workflow.id);
    const type = engine.boards.types.save({ type: boardTypePresets.coding });
    const board = engine.boards.save(
      saveBoardSchema.parse({
        name: 'Delivery',
        typeId: type.id,
        scope: { workflowIds: [workflow.id] },
      }),
    );
    for (let i = 0; i < 31; i++)
      engine.startSummary(workflow.id, {}, undefined, 1, undefined, {
        title: 'Build ' + i,
      });
    await page.goto(app.url + paths.board(board.id));
    const stage = page.getByRole('combobox', { name: 'Stage', exact: true });
    await expect.poll(() => stage.inputValue()).toBe('Build · 31');
    await page.getByRole('button', { name: /Next stage/ }).click();
    await stage.click();
    await page.getByRole('option', { name: 'Build · 31' }).click();
    await page.getByRole('button', { name: 'Load more in Build' }).click();
    const cards = page
      .getByRole('region', { name: 'Board lanes' })
      .getByRole('link', { name: /^Build \d+$/ });
    await expect.poll(() => cards.count()).toBe(31);
    const source = page.url();
    await cards.last().click();
    await page.getByRole('button', { name: 'Back to board' }).click();
    await expect.poll(() => page.url()).toBe(source);
    await expect.poll(() => cards.count()).toBe(31);
  } finally {
    await page.close();
    await app.close();
  }
});
