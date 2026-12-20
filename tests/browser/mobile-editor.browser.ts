import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { paths } from '../../packages/ui/src/routes/paths';
import { openBrowserApp } from './app';
import { seedScreens } from './seed';

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
});

async function checkSteps(page: Page) {
  await page.getByRole('button', { name: '3 steps' }).waitFor();
  expect(await page.locator('.react-flow__minimap').count()).toBe(0);
  await expect
    .poll(() =>
      page.locator('.react-flow__node').evaluateAll(
        (nodes) =>
          nodes.filter((node) => {
            const box = node.getBoundingClientRect();
            const canvas = node.closest('.react-flow')!.getBoundingClientRect();
            const hit = document.elementFromPoint(
              box.x + box.width / 2,
              box.y + box.height / 2,
            );
            return (
              box.width > 0 &&
              box.left >= canvas.left &&
              box.right <= canvas.right &&
              box.top >= canvas.top &&
              box.bottom <= canvas.bottom &&
              node.contains(hit)
            );
          }).length,
      ),
    )
    .toBe(3);
}

it('fits all step targets through a resize, rotation and landscape selection without changing positions', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    hasTouch: true,
  });
  page.setDefaultTimeout(5000);
  try {
    const { release } = seedScreens(app.engine);
    const path = app.url + paths.workflow(release.id);
    await page.goto(path);
    await page.locator('.react-flow__minimap').waitFor();
    const step = page.locator('.react-flow__node[data-id="agent"]');
    for (const viewport of [
      { width: 375, height: 667 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(viewport);
      await checkSteps(page);
    }
    await step.tap();
    await page.getByRole('button', { name: 'Edit step' }).waitFor();
    await checkSteps(page);
    expect(app.engine.workflow(release.id).draft).toEqual(release.draft);
    await step.click();
    await page.keyboard.press('Delete');
    await step.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Workflow actions' }).click();
    await page.getByRole('menuitem', { name: 'Undo' }).click();
    await step.waitFor();
  } finally {
    await page.close();
    await app.close();
  }
});

it('focuses a chosen step and protects local edits while menus or other sections have focus', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({
    viewport: { width: 375, height: 667 },
    hasTouch: true,
  });
  page.setDefaultTimeout(5000);
  try {
    const { release } = seedScreens(app.engine);
    await page.goto(app.url + paths.workflow(release.id));
    await checkSteps(page);
    const step = page.locator('.react-flow__node[data-id="agent"]');
    const original = (await step.boundingBox())!;
    await page.getByRole('button', { name: '3 steps' }).tap();
    await page
      .getByRole('dialog', { name: 'Steps' })
      .getByRole('button', { name: /Draft release notes/ })
      .tap();
    const edit = page.getByRole('button', { name: 'Edit step' });
    await expect
      .poll(() => edit.evaluate((el) => document.activeElement === el))
      .toBe(true);
    await expect
      .poll(async () => (await step.boundingBox())!.width)
      .toBeGreaterThan(original.width);
    await edit.tap();
    const dialog = page.getByRole('dialog');
    await dialog
      .getByRole('textbox', { name: 'Name', exact: true })
      .fill('Edited on mobile');
    await dialog.getByRole('button', { name: 'Apply changes' }).tap();
    const sections = page.getByRole('button', { name: /Workflow sections/ });
    await sections.press('Enter');
    const runs = page.getByRole('menuitem', { name: 'Runs', exact: true });
    await runs.waitFor();
    await page.keyboard.press('Delete');
    await runs.click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get('view'))
      .toBe('runs');
    await sections.press('Backspace');
    await sections.click();
    await page.getByRole('menuitem', { name: 'Editor', exact: true }).click();
    await step.getByText('Edited on mobile').waitFor();
    expect(app.engine.workflow(release.id).draft).toEqual(release.draft);
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect
      .poll(
        () =>
          app.engine
            .workflow(release.id)
            .draft.nodes.find((node) => node.id === 'agent')?.label,
      )
      .toBe('Edited on mobile');
  } finally {
    await page.close();
    await app.close();
  }
});

it('keeps invalid Raw JSON editable on a short screen', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 667, height: 375 } });
  page.setDefaultTimeout(5000);
  try {
    const { release } = seedScreens(app.engine);
    await page.goto(app.url + paths.workflow(release.id));
    await page.getByText('Raw', { exact: true }).click();
    const field = page.getByLabel('Workflow JSON');
    await field.fill('{');
    await page.getByText(/Fix these errors before saving/).waitFor();
    expect(
      await field.evaluate(
        (input) =>
          input.parentElement!.parentElement!.parentElement!.clientHeight,
      ),
    ).toBeGreaterThan(80);
    await field.press('End');
    await field.press('}');
    expect(await field.inputValue()).toBe('{}');
    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    await page.getByText('Visual', { exact: true }).click();
    await checkSteps(page);
  } finally {
    await page.close();
    await app.close();
  }
});
