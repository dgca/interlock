import {
  blankDefinition,
  boardTypePresets,
  saveBoardSchema,
} from '@interlock/core';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { paths } from '../../packages/ui/src/routes/paths';
import { workflowCall } from '../fixtures/detached';
import { openBrowserApp } from './app';

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
});

function createBoard(
  { engine }: Awaited<ReturnType<typeof openBrowserApp>>,
  workflowId: string,
) {
  const type = engine.boards.types.save({ type: boardTypePresets.coding });
  return engine.boards.save(
    saveBoardSchema.parse({
      name: 'Delivery',
      typeId: type.id,
      scope: { workflowIds: [workflowId] },
    }),
  );
}

it('previews cancellation in the inspector and on a board before stopping attached runs', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  try {
    const { engine } = app;
    const publish = (name: string, definition = blankDefinition()) => {
      const workflow = engine.create(name, '', definition);
      engine.publish(workflow.id);
      return workflow.id;
    };
    const independent = publish('Notify reviewers');
    const child = publish(
      'Run checks',
      workflowCall(independent, 'detached', true),
    );
    const parent = publish('Release candidate', workflowCall(child, 'wait'));
    const board = createBoard(app, parent);
    const { id } = engine.start(parent, {}).run;
    const dialog = page.getByRole('dialog', { name: 'Cancel run' });
    const include = dialog.getByRole('checkbox', {
      name: 'Include detached descendants',
    });
    const confirm = dialog.getByRole('button', {
      name: 'Confirm cancellation',
    });
    const preview = dialog.getByRole('region', {
      name: 'Affected active runs',
    });
    await page.goto(app.url + paths.run(id));
    await page.getByRole('button', { name: 'Run actions' }).press('Enter');
    await page.getByRole('menuitem', { name: 'Cancel run…' }).press('Enter');
    await preview.getByText(/2 active runs/).waitFor();
    expect(await confirm.isDisabled()).toBe(true);
    await include.check();
    await preview.getByText(/Notify reviewers/).waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    expect(
      engine.previewRunCancellation({ id, includeDetached: true }).total,
    ).toBe(3);

    await page.goto(app.url + paths.board(board.id));
    await page
      .getByRole('button', { name: 'Actions for Release candidate' })
      .click();
    await page.getByRole('menuitem', { name: 'Cancel run…' }).click();
    await preview.getByText(/2 active runs/).waitFor();
    expect(await include.isChecked()).toBe(false);
    expect(await preview.innerText()).not.toContain('Notify reviewers');
    await dialog.getByLabel('Cancellation reason').fill('Release postponed');
    await page.setViewportSize({ width: 844, height: 390 });
    await page
      .getByRole('combobox', { name: 'Stage' })
      .waitFor({ state: 'hidden' });
    expect(await dialog.getByLabel('Cancellation reason').inputValue()).toBe(
      'Release postponed',
    );
    await confirm.click();
    await dialog.waitFor({ state: 'detached' });
    expect(engine.run(id)).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'Release postponed',
    });
    expect(
      engine.previewRunCancellation({ id, includeDetached: true }).items,
    ).toMatchObject([{ workflowName: 'Notify reviewers', status: 'waiting' }]);
  } finally {
    await page.close();
    await app.close();
  }
});

it('closes the cancellation preview when a grouped board card switches runs', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    const { engine } = app;
    const workflow = engine.create('Build', '', blankDefinition());
    engine.publish(workflow.id);
    const board = createBoard(app, workflow.id);
    const start = (title: string) =>
      engine.start(workflow.id, {}, undefined, undefined, {
        title,
        externalTask: { system: 'tracker', id: '7' },
      });
    start('First build');
    await page.clock.install();
    await page.goto(app.url + paths.board(board.id));
    await page.getByRole('button', { name: 'Actions for First build' }).click();
    await page.getByRole('menuitem', { name: 'Cancel run…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cancel run' });
    await dialog.getByLabel('Cancellation reason').fill('Stop first build');
    start('Second build');
    await page.clock.fastForward(6000);
    await page
      .getByRole('button', {
        name: 'Actions for Second build',
        includeHidden: true,
      })
      .waitFor();
    await dialog.waitFor({ state: 'detached' });
  } finally {
    await page.close();
    await app.close();
  }
});
