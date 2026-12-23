import {
  blankDefinition,
  nodeSchema,
  scheduleConfigSchema,
} from '@interlock/core';
import { chromium, type Browser, type Locator } from 'playwright';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { openBrowserApp } from './app';

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
});

async function checkJoin(list: Locator) {
  const tab = list.getByRole('tab', { selected: true });
  const box = await tab.boundingBox();
  if (!box) throw new Error('Selected tab is not visible');
  // Sample the solid fill, the covered divider and the first panel pixels.
  const { data } = PNG.sync.read(
    await list.page().screenshot({
      scale: 'css',
      clip: {
        x: Math.floor(box.x + box.width / 2),
        y: Math.round(box.y + box.height) - 6,
        width: 1,
        height: 9,
      },
    }),
  );
  const colors = new Set<string>();
  for (let i = 0; i < data.length; i += 4)
    colors.add(data.subarray(i, i + 3).toString('hex'));
  expect(colors, await tab.innerText()).toHaveLength(1);
}

it('joins the selected workflow tab to its panel without recoloring nested tabs', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 960, height: 840 } });
  page.setDefaultTimeout(5000);
  const sections = page.getByRole('tablist', { name: 'Workflow sections' });
  try {
    const workflow = app.engine.create('Plan review');
    app.engine.publish(workflow.id);
    await page.goto(app.url + '/workflows/' + workflow.id);
    await page.getByText('Raw', { exact: true }).click();
    await page.evaluate(() => document.fonts.ready);
    await checkJoin(sections);
    await sections.getByRole('tab', { name: 'Runs' }).click();
    const views = page.getByRole('tablist', { name: 'Run views' });
    await views.waitFor();
    await checkJoin(sections);
    await checkJoin(views);
    await sections.getByRole('tab', { name: 'Runs' }).press('ArrowRight');
    await page.getByText('New test suite', { exact: true }).waitFor();
    const tests = sections.getByRole('tab', { name: 'Tests', selected: true });
    expect(await tests.evaluate((tab) => tab.matches(':focus-visible'))).toBe(
      true,
    );
    // Move the keyboard outline off the edge before sampling the fill.
    await page.keyboard.press('Tab');
    await checkJoin(sections);
    for (const [name, control] of [
      ['Report', 'Refresh'],
      ['Proposals', 'New proposal'],
      ['Memory', 'Add note'],
    ]) {
      await sections.getByRole('tab', { name }).click();
      await page.getByRole('button', { name: control, exact: true }).waitFor();
      await checkJoin(sections);
    }
    await sections.getByRole('tab', { name: /Child workflows/ }).click();
    const status = page.getByRole('tablist', { name: 'Child workflow status' });
    await status.waitFor();
    await checkJoin(sections);
    await checkJoin(status);
    await sections.getByRole('tab', { name: 'Dependencies' }).click();
    await page.getByRole('heading', { name: /^Uses/ }).waitFor();
    await checkJoin(sections);
  } finally {
    await page.close();
    await app.close();
  }
});

it('joins workflow tabs through catalog loading, failure and retry', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 960, height: 840 } });
  page.setDefaultTimeout(5000);
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    const parent = app.engine.create('Plan review');
    app.engine.create('Check plan', '', blankDefinition(), parent.id);
    app.engine.publish(parent.id);
    await page.goto(app.url + '/workflows/' + parent.id);
    const sections = page.getByRole('tablist', { name: 'Workflow sections' });
    const children = sections.getByRole('tab', { name: /Child workflows/ });
    await sections.getByRole('tab', { name: /Child workflows 1/ }).waitFor();
    let fail = true;
    await page.route(
      (url) => url.pathname.includes('workflows.catalog'),
      async (route) => {
        await hold;
        return fail ? route.abort('failed') : route.continue();
      },
    );
    await children.click();
    await page
      .getByRole('status')
      .filter({ hasText: 'Loading workflows' })
      .waitFor();
    await checkJoin(sections);
    release();
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await retry.waitFor();
    await checkJoin(sections);
    fail = false;
    await retry.click();
    const child = page.getByRole('button', { name: 'Open Check plan' });
    await child.waitFor();
    await checkJoin(sections);

    // Returning to a cached catalog keeps the content below a refresh warning.
    for (const tab of [
      children,
      sections.getByRole('tab', { name: 'Editor' }),
    ]) {
      await sections.getByRole('tab', { name: 'Runs' }).click();
      await page.getByRole('tablist', { name: 'Run views' }).waitFor();
      fail = true;
      await tab.click();
      const refresh = page.getByRole('button', {
        name: 'Retry workflow choices',
      });
      await refresh.waitFor();
      if (tab === children) await child.waitFor();
      await checkJoin(sections);
      fail = false;
      await refresh.click();
      await refresh.waitFor({ state: 'hidden' });
      await checkJoin(sections);
    }
  } finally {
    release();
    await page.close();
    await app.close();
  }
});

it('opens children from a global search and restores the result on either way back', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  try {
    const { engine } = app;
    const parent = engine.create('Release review');
    for (let i = 1; i <= 16; i++)
      engine.create(`Check ${i}`, '', blankDefinition(), parent.id);
    const child = engine.create(
      'Gather notes',
      '',
      blankDefinition(),
      parent.id,
    );
    const link = page.getByRole('link', { name: child.name, exact: true });
    const search = page.getByRole('textbox', { name: 'Search all workflows' });
    const back = page.getByRole('button', { name: 'Back to search results' });
    await page.goto(app.url + '/workflows');
    await page.getByRole('link', { name: parent.name, exact: true }).waitFor();
    expect(await link.count()).toBe(0);

    await search.pressSequentially('review');
    await search.press('Home');
    await search.pressSequentially('release ');
    await link.waitFor();
    await link.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const results = page.url();
    const top = () => link.evaluate((el) => el.getBoundingClientRect().top);
    const position = await top();
    for (const browserBack of [false, true]) {
      await link.click();
      await back.waitFor();
      expect(new URL(page.url()).pathname).toBe('/workflows/' + child.id);
      if (browserBack) await page.goBack();
      else await back.click();
      await link.waitFor();
      expect(page.url()).toBe(results);
      expect(await search.inputValue()).toBe('release review');
      await expect
        .poll(() => link.evaluate((el) => el === document.activeElement))
        .toBe(true);
      expect(Math.abs((await top()) - position)).toBeLessThan(2);
    }
  } finally {
    await page.close();
    await app.close();
  }
});

it('distinguishes local edits from a saved draft and updates the library after publication', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  try {
    const workflow = app.engine.create('Release review', '', blankDefinition());
    app.engine.publish(workflow.id);
    const card = page
      .getByRole('listitem')
      .filter({ hasText: 'Release review' });
    const open = card.getByRole('link', { name: 'Release review' });
    const header = page.locator('header').filter({ hasText: 'Release review' });
    const action = (name: string) =>
      header.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog');

    await page.goto(app.url + '/workflows');
    await card.getByText('Published', { exact: true }).waitFor();
    await open.click();
    await page.locator('.react-flow__node[data-id="agent"]').dblclick();
    await dialog
      .getByRole('textbox', { name: 'Name', exact: true })
      .fill('Draft release notes');
    await dialog.getByRole('button', { name: 'Apply changes' }).click();
    await header.getByText('Unsaved changes', { exact: true }).waitFor();
    expect(app.engine.workflow(workflow.id).draft).toEqual(workflow.draft);

    await action('Save draft').click();
    await header.getByText('Unpublished changes', { exact: true }).waitFor();
    expect(await action('Save draft').isDisabled()).toBe(true);
    expect(await action('Run v1').isEnabled()).toBe(true);
    await action('Back to workflows').click();
    await card.getByText('Unpublished changes', { exact: true }).waitFor();

    await open.click();
    await action('Review & publish').click();
    await dialog.getByRole('button', { name: 'Publish version' }).click();
    await header.getByText('Published', { exact: true }).waitFor();
    expect(await action('Run v2').isEnabled()).toBe(true);
    await action('Back to workflows').click();
    await card.getByText('Published', { exact: true }).waitFor();
  } finally {
    await page.close();
    await app.close();
  }
});

it('discards local edits separately from restoring the published definition', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  try {
    const { engine } = app;
    const original = blankDefinition();
    original.nodes[1].label = 'Published step';
    const { id, draftRevision } = engine.create('Release review', '', original);
    engine.publish(id);
    const draft = structuredClone(original);
    draft.nodes[1].label = 'Saved step';
    const saved = engine.update(id, { draft, draftRevision });
    const actions = page.getByRole('button', { name: 'Workflow actions' });
    const dialog = page.getByRole('dialog');
    const choose = async (name: RegExp) => {
      await actions.click();
      await page.getByRole('menuitem', { name }).click();
      await dialog.waitFor();
    };
    const node = page.locator('.react-flow__node[data-id="agent"]');
    await page.goto(app.url + '/workflows/' + id);
    await node.dblclick();
    await dialog
      .getByRole('textbox', { name: 'Name', exact: true })
      .fill('Local step');
    await dialog.getByRole('button', { name: 'Apply changes' }).click();
    await dialog.waitFor({ state: 'detached' });

    await node.click();
    await choose(/Restore published/);
    expect(await dialog.innerText()).toContain('Restore v1?');
    await dialog.locator(':focus').waitFor();
    await page.keyboard.press('Delete');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await node.getByText('Local step', { exact: true }).waitFor();

    await choose(/Discard changes/);
    await dialog.getByRole('button', { name: /Discard/ }).click();
    await node.getByText('Saved step', { exact: true }).waitFor();
    expect(engine.workflow(id)).toEqual(saved);

    await choose(/Restore published/);
    await dialog.getByRole('button', { name: /Restore/ }).click();
    await dialog.waitFor({ state: 'detached' });
    await node.getByText('Published step', { exact: true }).waitFor();
    await page.getByText('Published', { exact: true }).waitFor();
    expect(engine.workflow(id)).toMatchObject({
      draft: original,
      latestVersion: 1,
      draftRevision: saved.draftRevision + 1,
    });
    await actions.click();
    await page.getByRole('menu').waitFor();
    expect(
      await page.getByRole('menuitem', { name: /Discard|Restore/ }).count(),
    ).toBe(0);
  } finally {
    await page.close();
    await app.close();
  }
});

it.each([
  [1440, 'settled metadata'],
  [900, 'pending metadata'],
  [390, 'a newer version'],
] as const)(
  'guards and reconciles a clean workflow publication at %dpx with %s',
  async (width, scenario) => {
    const app = await openBrowserApp();
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(5000);
    let releasePublish!: () => void;
    const hold = new Promise<void>((resolve) => {
      releasePublish = resolve;
    });
    let releaseCheck!: () => void;
    const holdCheck = new Promise<void>((resolve) => {
      releaseCheck = resolve;
    });
    let capturedCheck!: () => void;
    const staleCheck = new Promise<void>((resolve) => {
      capturedCheck = resolve;
    });
    let releaseObservedRead!: () => void;
    const holdObservedRead = new Promise<void>((resolve) => {
      releaseObservedRead = resolve;
    });
    let capturedObservedRead!: (ordinal: number) => void;
    const pendingObservedRead = new Promise<number>((resolve) => {
      capturedObservedRead = resolve;
    });
    try {
      const workflow = app.engine.create(
        'Draft for review',
        '',
        blankDefinition(),
      );
      const path = `/workflows/${workflow.id}`;
      let publications = 0;
      let workflowReads = 0;
      let nextRead: 'pass' | 'fail-check' | 'hold-check' | 'hold-observed' =
        'pass';
      // This test drives background refresh explicitly to separate it from the publication check.
      await page.route('**/events', (route) => route.abort());
      await page.route(
        (url) =>
          url.pathname.startsWith('/trpc/') &&
          url.pathname
            .slice('/trpc/'.length)
            .split(',')
            .includes('workflows.get'),
        async (route) => {
          const ordinal = ++workflowReads;
          const behavior = nextRead;
          nextRead = 'pass';
          if (behavior === 'pass') return route.continue();
          if (behavior === 'fail-check') return route.abort('failed');
          const response = await route.fetch();
          try {
            if (behavior === 'hold-observed') {
              capturedObservedRead(ordinal);
              await holdObservedRead;
            } else {
              capturedCheck();
              await holdCheck;
            }
            await route.fulfill({ response });
          } finally {
            await response.dispose();
          }
        },
      );
      await page.route(
        (url) => url.pathname === '/trpc/workflows.publish',
        async (route) => {
          publications++;
          await hold;
          const response = await route.fetch();
          await response.dispose();
          await route.abort('failed');
        },
      );
      await page.goto(`${app.url}/workflows`);
      await page.locator(`a[href="${path}"]`).click();
      await page.getByRole('button', { name: 'Review & publish' }).click();
      await page.getByRole('button', { name: 'Publish version' }).click();
      await page.getByRole('button', { name: 'Publishing…' }).waitFor();

      const beforeUnload = page.waitForEvent('dialog');
      await page.evaluate(() => window.setTimeout(() => location.reload(), 0));
      const unload = await beforeUnload;
      expect(unload.type()).toBe('beforeunload');
      await unload.dismiss();

      await page.goBack();
      await page.getByRole('dialog', { name: 'Review publication' }).waitFor();
      expect(
        await page
          .getByRole('dialog', { name: 'Discard unsaved changes?' })
          .isVisible(),
      ).toBe(false);
      releasePublish();
      const review = page.getByRole('dialog', { name: 'Review publication' });
      const check = review.getByRole('button', {
        name: 'Check published version',
      });
      await check.waitFor();
      expect(app.engine.workflow(workflow.id).latestVersion).toBe(1);
      nextRead = 'fail-check';
      await check.click();
      await review.getByRole('alert').waitFor();
      expect(publications).toBe(1);
      nextRead = 'hold-check';
      await check.click();
      await staleCheck;
      const renamed = app.engine.update(workflow.id, {
        name: 'Newer workflow',
      });
      expect(renamed.draftRevision).toBe(workflow.draftRevision);
      expect(renamed.latestVersion).toBe(1);
      if (scenario === 'a newer version') app.engine.publish(workflow.id);
      nextRead = scenario === 'pending metadata' ? 'hold-observed' : 'pass';
      await page.evaluate(() =>
        document.dispatchEvent(new Event('visibilitychange')),
      );
      const newerWorkflow = page.getByText('Newer workflow', { exact: true });
      const heldRead =
        scenario === 'pending metadata' ? await pendingObservedRead : undefined;
      if (heldRead === undefined) await newerWorkflow.waitFor();
      releaseCheck();
      const observedVersion = scenario === 'a newer version' ? 2 : 1;
      await page
        .getByText(`Published version v${observedVersion} is available.`)
        .waitFor();
      releaseObservedRead();
      await newerWorkflow.waitFor();
      if (heldRead !== undefined)
        await expect.poll(() => workflowReads).toBeGreaterThan(heldRead);
      expect(publications).toBe(1);
      expect(new URL(page.url()).pathname).toBe(path);
    } finally {
      releasePublish();
      releaseCheck();
      releaseObservedRead();
      await page.close();
      await app.close();
    }
  },
);

it('opens the owner from a direct child link without changing the unresolved step', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(5000);
  try {
    const parent = app.engine.create('Parent', '', blankDefinition());
    const child = app.engine.create(
      'Owned child',
      '',
      blankDefinition(),
      parent.id,
    );
    app.engine.publish(child.id);
    const childNode = nodeSchema.parse({
      id: 'agent',
      kind: 'workflow',
      label: 'Run child',
      workflowId: child.id,
      version: null,
    });
    const parentDraft = {
      ...parent.draft,
      nodes: parent.draft.nodes.map((node) =>
        node.id === childNode.id ? childNode : node,
      ),
    };
    app.engine.update(parent.id, {
      draft: parentDraft,
      draftRevision: parent.draftRevision,
    });
    await page.goto(`${app.url}/workflows/${child.id}`);
    const owner = page
      .locator('header')
      .getByRole('link', { name: parent.name, exact: true });
    await owner.waitFor();
    expect(
      await page
        .getByRole('button', {
          name: /Use v1 in|Return to .* and use v1|Open parent/i,
        })
        .count(),
    ).toBe(0);
    await owner.click();
    await page.waitForURL(`${app.url}/workflows/${parent.id}`);
    const selected = app.engine
      .workflow(parent.id)
      .draft.nodes.find((node) => node.id === childNode.id);
    expect(selected).toMatchObject({ version: null, workflowId: child.id });
    await page
      .getByRole('button', { name: 'Choose version for Run child' })
      .click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Use v1', exact: true })
      .waitFor();
  } finally {
    await page.close();
    await app.close();
  }
});

it('keeps manual notes available and opens the memory switch without changing it', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  try {
    const workflow = app.engine.create('Release review', '', blankDefinition());
    await page.goto(app.url + '/workflows/' + workflow.id + '?view=memory');
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    await page.getByRole('heading', { name: 'Memory is off' }).waitFor();
    expect(await page.getByText('Workflow notes').count()).toBe(0);
    await button('Add note').click();
    const dialog = page.getByRole('dialog');
    await dialog
      .getByRole('textbox', { name: 'Note' })
      .fill('Check the changelog.');
    await dialog.getByRole('button', { name: 'Add note' }).click();
    const note = page.getByText('Check the changelog.');
    await note.waitFor();
    const settings = button('Memory settings');
    await settings.press('Enter');
    const toggle = dialog.getByRole('switch', { name: 'Use memory' });
    await expect
      .poll(() =>
        toggle.evaluate((el) => {
          const { top, bottom } = el.getBoundingClientRect();
          return (
            document.activeElement === el &&
            top > 0 &&
            bottom < window.innerHeight
          );
        }),
      )
      .toBe(true);
    expect(await toggle.isChecked()).toBe(false);
    await page.keyboard.press('Escape');
    await expect
      .poll(() => settings.evaluate((el) => document.activeElement === el))
      .toBe(true);
    expect(app.engine.memory.list(workflow.id).settings.enabled).toBe(false);
    await settings.click();
    await toggle.press('Space');
    await button('Apply changes').click();
    await page.getByText(/Agent notes wait for review/).waitFor();
    expect(app.engine.memory.list(workflow.id).settings.enabled).toBe(true);
    expect(await note.isVisible()).toBe(true);
  } finally {
    await page.close();
    await app.close();
  }
});

it('offers manual proposals when agents are off and scopes the guidance to the open queue', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    const workflow = app.engine.create('Release review', '', blankDefinition());
    await page.goto(app.url + '/workflows/' + workflow.id + '?view=proposals');
    const guidance = page.getByText(/You can propose a change yourself/);
    await guidance.waitFor();
    await page.getByRole('button', { name: 'New proposal' }).click();
    await page.getByRole('dialog', { name: 'New proposal' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByText('Approved', { exact: true }).click();
    await page
      .getByRole('heading', { name: 'No approved proposals' })
      .waitFor();
    expect(await guidance.count()).toBe(0);
  } finally {
    await page.close();
    await app.close();
  }
});

it('explains a disabled schedule only until there is activity to inspect', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    const engine = app.engine;
    const workflow = engine.create('Repository review', '', blankDefinition());
    engine.publish(workflow.id);
    const schedule = engine.triggers.mutate({
      action: 'create',
      workflowId: workflow.id,
      config: scheduleConfigSchema.parse({
        name: 'Review',
        timing: { type: 'interval', intervalMs: 300000 },
      }),
    }).trigger!;
    await page.goto(app.url + '/automations/' + schedule.id);
    const message = page.getByText(
      /Enable it to start Repository review every 5 minutes/,
    );
    await message.waitFor();
    await page.getByRole('switch', { name: 'Enabled' }).press('Space');
    await page.getByText('Next scheduled run').waitFor();
    expect(await message.count()).toBe(0);
    vi.setSystemTime(Date.now() + 300000);
    engine.pump();
    const { trigger } = engine.triggers.inspect(schedule.id);
    engine.triggers.mutate({
      action: 'disable',
      id: schedule.id,
      expectedRevision: trigger.revision,
    });
    await page.reload();
    await page.getByRole('link', { name: 'View run' }).waitFor();
    expect(await message.count()).toBe(0);
  } finally {
    vi.useRealTimers();
    await page.close();
    await app.close();
  }
});
