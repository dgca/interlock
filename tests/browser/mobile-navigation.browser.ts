import { blankDefinition, nodeSchema } from '@interlock/core';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { paths } from '../../packages/ui/src/routes/paths';
import { expectAccessible } from './accessibility';
import { openBrowserApp } from './app';

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

it('shares the title row, opens the attention queue directly, and keeps navigation keyboard accessible', async () => {
  const app = await openBrowserApp();
  const context = await browser.newContext({
    viewport: { width: 375, height: 667 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    const definition = blankDefinition();
    definition.nodes[1] = nodeSchema.parse({
      id: definition.nodes[1].id,
      kind: 'input',
      label: 'Review',
      humanInput: { question: 'Ship?', answer: { kind: 'text' } },
    });
    const workflow = app.engine.create('Release review', '', definition);
    app.engine.publish(workflow.id);
    app.engine.start(workflow.id, {});
    await page.goto(app.url + paths.workflows);
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    const shortcut = page.getByRole('link', { name: '1 item needs attention' });
    await shortcut.waitFor();
    const heading = page.getByRole('heading', { name: 'Workflows' });
    const titleRow = page
      .locator('div')
      .filter({ has: heading })
      .filter({ has: menu })
      .last();
    await expect
      .poll(() => titleRow.evaluate((el) => el.getBoundingClientRect().bottom))
      .toBe(56);
    await shortcut.click();
    await page.getByRole('link', { name: 'Review request' }).waitFor();
    expect(new URL(page.url()).search).toBe('?tab=attention');

    await menu.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Interlock' });
    const main = dialog.getByRole('navigation', { name: 'Main navigation' });
    await dialog
      .getByRole('link', { name: '1 item needs attention' })
      .waitFor();
    expect(await main.locator('[aria-current="page"]').innerText()).toBe(
      'Runs',
    );
    expect(
      await main
        .getByRole('link')
        .evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
    ).toEqual([
      paths.workflows,
      paths.runs(),
      paths.runs('attention'),
      paths.boards,
      paths.automations,
      paths.report,
      paths.prompts,
      paths.variables,
    ]);
    const utilities = dialog.getByRole('navigation', { name: 'Utilities' });
    expect(
      await utilities
        .getByRole('link', { name: 'Settings', exact: true })
        .getAttribute('href'),
    ).toBe(paths.settings);
    await expectAccessible(page, 'mobile-navigation@375', {
      include: '[role="dialog"]',
    });
    await page.keyboard.press('Shift+Tab');
    expect(
      await dialog.evaluate((el) => el.contains(document.activeElement)),
    ).toBe(true);
    await page.keyboard.press('Escape');
    await expect
      .poll(() => menu.evaluate((el) => el === document.activeElement))
      .toBe(true);

    await menu.click();
    await dialog.getByRole('link', { name: 'Runs', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await expect.poll(() => new URL(page.url()).search).toBe('');
    await menu.click();
    await dialog.waitFor();
    await page.setViewportSize({ width: 601, height: 760 });
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('navigation', { name: 'Main navigation' }).waitFor();
    await page.setViewportSize({ width: 600, height: 760 });
    await menu.waitFor();
    expect(await dialog.count()).toBe(0);
  } finally {
    await context.close();
    await app.close();
  }
});

it('omits a zero count and respects the workspace discard guard', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  try {
    await page.goto(app.url + paths.promptNew);
    const name = page.getByRole('textbox', { name: /^Name/ });
    await name.fill('Keep me');
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await menu.click();
    const dialog = page.getByRole('dialog', { name: 'Interlock' });
    await dialog.getByRole('link', { name: 'Runs', exact: true }).waitFor();
    expect(await page.getByRole('link', { name: /attention/ }).count()).toBe(0);
    await dialog.getByRole('link', { name: 'Workflows' }).click();
    await page.getByRole('button', { name: 'Keep editing' }).click();
    expect(await dialog.count()).toBe(0);
    expect(await name.inputValue()).toBe('Keep me');
    await menu.click();
    await dialog.getByRole('link', { name: 'Workflows' }).click();
    await page.getByRole('button', { name: 'Discard changes' }).click();
    await page.getByRole('heading', { name: 'Workflows' }).waitFor();
  } finally {
    await page.close();
    await app.close();
  }
});

it('protects the selected step while Menu is open and restores focus after Connect', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  try {
    const workflow = app.engine.create('Release review', '', blankDefinition());
    await page.goto(app.url + paths.workflow(workflow.id));
    const step = page.locator('.react-flow__node[data-id="agent"]');
    await step.click();
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await page.getByRole('button', { name: 'Workflow actions' }).click();
    await page.getByRole('menuitem', { name: 'Menu', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Interlock' });
    await dialog.waitFor();
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    expect(await step.isVisible()).toBe(true);
    await page.getByRole('button', { name: 'Back to workflows' }).click();
    await page.getByRole('heading', { name: 'Workflows' }).waitFor();
    await menu.focus();
    await page.keyboard.press('Enter');
    await dialog.getByRole('button', { name: 'Connect with MCP' }).click();
    const connect = page.getByRole('dialog', { name: 'Connect with MCP' });
    await connect.waitFor();
    await page.keyboard.press('Escape');
    await connect.waitFor({ state: 'hidden' });
    await expect
      .poll(() => menu.evaluate((el) => document.activeElement === el))
      .toBe(true);
  } finally {
    await page.close();
    await app.close();
  }
});
