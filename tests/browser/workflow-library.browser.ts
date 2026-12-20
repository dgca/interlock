import { blankDefinition, nodeSchema } from '@interlock/core';
import type { Engine } from '@interlock/runtime';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { paths } from '../../packages/ui/src/routes/paths';
import { openBrowserApp } from './app';

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

function seedCaller(engine: Engine) {
  const parent = engine.create('SDLC workflow');
  const child = engine.create('Plan review', '', blankDefinition(), parent.id);
  engine.publish(child.id);
  engine.publish(child.id);
  const draft = blankDefinition();
  draft.executor = 'codex';
  draft.nodes[1] = nodeSchema.parse({
    id: 'agent',
    kind: 'workflow',
    label: 'Review plan',
    workflowId: child.id,
    version: 1,
  });
  engine.update(parent.id, { draft, draftRevision: parent.draftRevision });
  engine.publish(parent.id);
  return { parent, child };
}

it('releases a child into a folder and keeps its caller pinned to the original version', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(5000);
  try {
    const { engine } = app;
    const { parent, child } = seedCaller(engine);
    const folder = engine.library.createFolder('Shared steps');
    const open = page.getByRole('button', { name: 'Actions for Plan review' });
    const dependencies = page.getByRole('tab', { name: 'Dependencies' });
    const uses = page.getByRole('table', { name: 'Uses', exact: true });
    const dialog = page.getByRole('dialog');
    await page.goto(app.url + paths.workflow(parent.id) + '?view=children');
    await open.click();
    await page.getByRole('menuitem', { name: /Make reusable/ }).click();
    await dialog.getByText('Agent executor will change').waitFor();
    expect(await dialog.innerText()).toContain('v1');
    await dialog.getByRole('button', { name: folder.name }).click();
    await dialog
      .getByRole('button', { name: 'Make reusable', exact: true })
      .click();
    await dialog.waitFor({ state: 'detached' });
    await open.waitFor({ state: 'detached' });
    expect(engine.workflow(child.id)).toMatchObject({
      folderId: folder.id,
      ownerWorkflowId: null,
      latestVersion: 2,
    });
    await dependencies.click();
    await uses.getByText(folder.name).waitFor();
    expect(await uses.getByText('v1', { exact: true }).count()).toBe(1);
    await uses.getByRole('link', { name: child.name }).click();
    await dependencies.click();
    const callers = page.getByRole('table', { name: 'Used by' });
    await callers.getByText(parent.name).waitFor();
    expect(
      await callers.getByRole('cell', { name: 'v1', exact: true }).count(),
    ).toBe(1);
    await page.getByRole('button', { name: 'Back to ' + parent.name }).click();
    await uses.getByText(folder.name).waitFor();
    expect(new URL(page.url()).searchParams.get('view')).toBe('dependencies');
  } finally {
    await page.close();
    await app.close();
  }
});

it('returns from an existing shared workflow to the calling canvas and then its folder', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(5000);
  try {
    const { engine } = app;
    const { parent, child } = seedCaller(engine);
    engine.library.makeReusable(child.id, parent.id, null);
    const folder = engine.library.createFolder('Engineering');
    engine.library.moveToFolder(parent.id, folder.id);
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const card = page.getByRole('link', { name: parent.name, exact: true });
    const viewport = () =>
      page
        .locator('.react-flow__viewport')
        .evaluate((el) => getComputedStyle(el).transform);
    await page.goto(app.url + paths.workflows);
    await page.getByRole('link', { name: /Engineering/ }).click();
    await card.click();
    const open = button('Open workflow');
    await open.waitFor();
    const fitted = await viewport();
    await button('Zoom Out').click();
    await expect.poll(viewport).not.toBe(fitted);
    const adjusted = await viewport();
    await open.click();
    await page
      .getByRole('heading', { name: child.name, exact: true })
      .waitFor();
    await button('Back to ' + parent.name).click();
    await open.waitFor();
    await expect.poll(viewport).toBe(adjusted);
    await button('Back to Engineering').click();
    await card.waitFor();
    expect(new URL(page.url()).searchParams.get('folder')).toBe(folder.id);
  } finally {
    await page.close();
    await app.close();
  }
});

it('creates a folder, moves a workflow, and restores the folder before returning home on mobile', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  try {
    const workflow = app.engine.create('Check test results');
    const folder = page.getByRole('link', { name: /Engineering/ });
    const card = page.getByRole('link', { name: workflow.name, exact: true });
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    await page.goto(app.url + paths.workflows);
    await button('New folder').waitFor();
    for (const label of ['Active', 'Archived']) {
      const tab = page.getByRole('tab', { name: new RegExp('^' + label) });
      expect(await tab.innerText()).toContain(label);
    }
    await button('New folder').click();
    await page
      .getByRole('textbox', { name: 'Folder name' })
      .fill('Engineering');
    await button('Create folder').click();
    await folder.waitFor();
    await button('Actions for ' + workflow.name).click();
    await page.getByRole('menuitem', { name: /Move to/ }).click();
    await button('Engineering').click();
    await button('Move').click();
    await card.waitFor({ state: 'detached' });
    await folder.click();
    const folderUrl = page.url();
    await card.click();
    await button('Back to Engineering').click();
    await card.waitFor();
    expect(page.url()).toBe(folderUrl);
    await button('Back to workflows').click();
    await folder.waitFor();
    expect(await card.count()).toBe(0);
    await folder.click();
    await card.click();
    await button('Workflow actions').click();
    await page.getByRole('menuitem', { name: 'Menu', exact: true }).click();
    await page.getByRole('link', { name: 'Workflows', exact: true }).click();
    await folder.waitFor();
    expect(new URL(page.url()).search).toBe('');
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  } finally {
    await page.close();
    await app.close();
  }
});

it.each(['child', 'reusable'])(
  'creates a %s workflow from a step and offers to pin v1 after publishing',
  async (kind) => {
    const shared = kind === 'reusable';
    const app = await openBrowserApp();
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    page.setDefaultTimeout(5000);
    try {
      const { engine } = app;
      const { parent, child } = seedCaller(engine);
      const folder = engine.library.createFolder('Shared steps');
      const source = engine.library.createFolder('Engineering');
      engine.library.moveToFolder(parent.id, source.id);
      const button = (name: string) =>
        page.getByRole('button', { name, exact: true });
      const folderUrl = app.url + paths.workflows + '?folder=' + source.id;
      await page.goto(folderUrl);
      await page.getByRole('link', { name: parent.name, exact: true }).click();
      await page.getByRole('button', { name: /Workflow sections/ }).click();
      await page.getByRole('menuitem', { name: 'Dependencies' }).click();
      const table = page.getByRole('table', { name: 'Uses', exact: true });
      const pin = table.getByText('v1', { exact: true });
      await pin.waitFor();
      expect(
        await pin.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return rect.left >= 0 && rect.right <= innerWidth;
        }),
      ).toBe(true);
      await button('Edit Review plan in draft').click();
      const dialog = page.getByRole('dialog');
      await dialog.getByText('Create new', { exact: true }).click();
      await dialog.getByLabel('Workflow name').fill('Security review');
      if (shared) {
        await dialog.getByText('Any workflow', { exact: true }).click();
        await dialog.getByLabel('Location', { exact: true }).click();
        await page.getByRole('option', { name: folder.name }).click();
      }
      await button(
        shared ? 'Save and create' : 'Save and create child',
      ).click();
      await page
        .getByRole('heading', { name: 'Security review', exact: true })
        .waitFor();
      const created = engine.workflow(
        new URL(page.url()).pathname.split('/').at(-1)!,
      );
      expect(created.folderId).toBe(shared ? folder.id : undefined);
      expect(created.ownerWorkflowId).toBe(shared ? null : parent.id);
      expect(engine.workflow(parent.id).draft.nodes[1]).toMatchObject({
        workflowId: created.id,
        version: null,
      });
      expect(engine.workflow(child.id).ownerWorkflowId).toBe(parent.id);
      await button('Review & publish').click();
      await button('Publish version').click();
      const useFirstVersion = button('Return to SDLC workflow and use v1');
      await useFirstVersion.waitFor();
      expect(engine.workflow(parent.id).draft.nodes[1]).toMatchObject({
        version: null,
      });
      await useFirstVersion.click();
      await page.waitForURL(app.url + paths.workflow(parent.id));
      expect(engine.workflow(parent.id).draft.nodes[1]).toMatchObject({
        workflowId: created.id,
        version: 1,
      });
      expect(engine.workflow(parent.id).latestVersion).toBe(1);
      await button('Back to Engineering').click();
      await page.waitForURL(folderUrl);
    } finally {
      await page.close();
      await app.close();
    }
  },
);

it.each(['canvas', 'Dependencies'])(
  'reviews an available version from %s before saving the caller draft',
  async (source) => {
    const app = await openBrowserApp();
    const dependencies = source === 'Dependencies';
    const page = await browser.newPage({
      viewport: { width: dependencies ? 390 : 1440, height: 844 },
    });
    page.setDefaultTimeout(5000);
    try {
      const { engine } = app;
      const { parent, child } = seedCaller(engine);
      // A full picker can push the pin below the visible area of the dialog.
      for (let i = 1; i <= 6; i++) engine.create(`Other workflow ${i}`);
      if (dependencies) engine.library.makeReusable(child.id, parent.id, null);
      const original = engine.workflow(parent.id);
      await page.goto(
        app.url +
          paths.workflow(parent.id) +
          (dependencies ? '?view=dependencies' : ''),
      );
      const update = page.getByRole('button', {
        name: 'v2 available for Review plan',
      });
      await update.click();
      const dialog = page.getByRole('dialog');
      const version = dialog.getByLabel('Pinned version', { exact: true });
      expect(await version.inputValue()).toBe('1');
      await expect
        .poll(() =>
          version.evaluate((el) => {
            const { left, top, width, height } = el.getBoundingClientRect();
            return (
              document.activeElement === el &&
              document.elementFromPoint(left + width / 2, top + height / 2) ===
                el
            );
          }),
        )
        .toBe(true);
      await dialog.getByRole('button', { name: 'Use v2', exact: true }).click();
      expect(await version.inputValue()).toBe('2');
      await dialog.getByRole('button', { name: 'Apply changes' }).click();
      const header = page.locator('header');
      await header.getByText('Unsaved changes', { exact: true }).waitFor();
      expect(engine.workflow(parent.id)).toEqual(original);
      expect(await update.count()).toBe(0);
      await header.getByRole('button', { name: 'Save draft' }).click();
      await header.getByText('Unpublished changes', { exact: true }).waitFor();
      expect(engine.workflow(parent.id).draft.nodes[1]).toMatchObject({
        workflowId: child.id,
        version: 2,
      });
      expect(engine.library.dependencies(parent.id).uses[0].pinnedVersion).toBe(
        1,
      );
    } finally {
      await page.close();
      await app.close();
    }
  },
);
