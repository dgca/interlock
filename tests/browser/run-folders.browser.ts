import { renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { nodeSchema } from '@interlock/core';
import { chromium } from 'playwright';
import { expect, it, vi } from 'vitest';
import { preview } from './inspectorPreview';
import { parallelDefinition } from '../fixtures/parallel';
import { workflowCall } from '../fixtures/detached';

it('follows the exact visit, preserves deliberate selections and restores narrow keyboard focus', async () => {
  const app = await preview();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1360, height: 900 },
    });
    page.setDefaultTimeout(4000);
    const runId = new URL(app.routes.long).pathname.split('/').at(-1)!;
    const { run, currentVisit } = app.engine.inspect(runId);
    const ancestor = run.executions.at(-1)!;
    expect(ancestor.childRunIds).toContain(currentVisit!.runId);
    await page.goto(app.routes.long);
    const selected = page.locator('[data-visit][aria-pressed=true]');
    await selected.waitFor();
    expect(await selected.getAttribute('data-visit')).toBe(
      currentVisit!.executionId,
    );
    expect(await selected.getAttribute('data-owner')).toBe(currentVisit!.runId);
    expect(
      await page
        .locator('[data-visit="' + ancestor.id + '"]')
        .getAttribute('aria-expanded'),
    ).toBe('true');
    const old = page.getByRole('button', { name: /Validate example 14 / });
    await old.click();
    const oldId = await old.getAttribute('data-visit');
    await page.getByRole('tab', { name: 'Graph' }).click();
    await page.getByRole('tab', { name: 'Activity' }).click();
    expect(await selected.getAttribute('data-visit')).toBe(oldId);
    await page.getByRole('button', { name: 'Jump to current' }).click();
    expect(await selected.getAttribute('data-visit')).toBe(
      currentVisit!.executionId,
    );
    // Hold back the inspector observer to exercise activation before its
    // first notification, even on a fast browser.
    await page.addInitScript(() => {
      window.ResizeObserver = class extends ResizeObserver {
        override observe(element: Element, options?: ResizeObserverOptions) {
          if (!element.hasAttribute('data-narrow'))
            super.observe(element, options);
        }
      };
    });
    for (const width of [1024, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(app.routes.normal);
      const row = page
        .locator('[data-visit]')
        .filter({ hasText: 'Review release notes' });
      await row.press('Enter');
      const detail = page.getByRole('complementary', { name: 'Selected step' });
      await vi.waitFor(async () =>
        expect(
          await detail.evaluate((el) => document.activeElement === el),
        ).toBe(true),
      );
      const back = page.getByRole('button', { name: 'Back to activity' });
      await back.press('Enter');
      await vi.waitFor(async () =>
        expect(await row.evaluate((el) => document.activeElement === el)).toBe(
          true,
        ),
      );
      expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width);
    }
    const link = new URL(app.routes.normal);
    const { run: linkedRun } = app.engine.inspect(
      link.pathname.split('/').at(-1)!,
    );
    const visit = linkedRun.executions.at(-1)!.id;
    link.searchParams.set('execution', visit);
    await page.goto(link.href);
    await page.getByRole('button', { name: 'Back to activity' }).press('Enter');
    await vi.waitFor(async () =>
      expect(await page.locator(':focus').getAttribute('data-visit')).toBe(
        visit,
      ),
    );

    const definition = parallelDefinition({
      keys: ['Dispatched', 'Undispatched'],
      concurrency: 1,
    });
    const workflow = app.engine.create('Cancelled parallel', '', definition);
    app.engine.publish(workflow.id);
    const { run: cancelled } = app.engine.start(workflow.id, null);
    app.engine.cancel(cancelled.id);
    await page.setViewportSize({ width: 1360, height: 900 });
    await page.goto(new URL('/runs/' + cancelled.id, app.routes.normal).href);
    const parallel = page.getByRole('button', { name: /Reviews/ });
    await parallel.waitFor();
    if ((await parallel.getAttribute('aria-expanded')) !== 'true')
      await parallel.click();
    await page
      .getByRole('region', { name: 'Undispatched' })
      .getByText('not started', { exact: true })
      .waitFor();

    const early = app.engine.create(
      'Early join',
      '',
      parallelDefinition({
        keys: ['First', 'Skipped'],
        concurrency: 1,
        join: { joinAfter: 1, onBranchFailure: 'continue' },
      }),
    );
    app.engine.publish(early.id);
    const { run: joined } = app.engine.start(early.id, null);
    const work = app.engine.claim(app.engine.available(joined.id)[0].id, {
      workerId: 'fixture',
      tools: [],
      skills: [],
      freshContext: true,
    });
    app.engine.submit(work.id, work.token!, null);
    await page.goto(new URL('/runs/' + joined.id, app.routes.normal).href);
    await page.getByRole('button', { name: /Reviews/ }).click();
    await page
      .getByRole('region', { name: 'Skipped' })
      .getByText('cancelled', { exact: true })
      .waitFor();
  } finally {
    await browser.close();
    await app.close();
  }
});

it('shows the owning visit’s path names and reports a failed path without a step', async () => {
  const app = await preview();
  const browser = await chromium.launch();
  try {
    const { engine } = app;
    const child = engine.create(
      'Attached reviews',
      '',
      parallelDefinition({
        keys: ['Child first', 'Child second'],
        concurrency: 1,
      }),
    );
    engine.publish(child.id);
    const outer = parallelDefinition({
      keys: ['Parent first', 'Parent second'],
      concurrency: 1,
    });
    outer.nodes[2] = nodeSchema.parse({
      ...workflowCall(child.id).nodes[1],
      id: 'r0',
      parallelId: 'parallel',
      parallelBranchId: 'r0',
    });
    const parent = engine.create('Parent reviews', '', outer);
    engine.publish(parent.id);
    const { run } = engine.start(parent.id, null);
    const childRun = engine
      .inspect(run.id)
      .descendants.find((descendant) => descendant.workflowId === child.id)!;
    const page = await browser.newPage({
      viewport: { width: 1360, height: 900 },
    });
    page.setDefaultTimeout(4000);
    await page.goto(app.url + '/runs/' + run.id);
    const visit = page
      .locator('[data-owner="' + childRun.id + '"]')
      .filter({ hasText: 'Reviews' });
    await visit.click();
    const path = page.getByRole('region', {
      name: 'Child second',
      exact: true,
    });
    await path.getByText('queued', { exact: true }).waitFor();
    const details = page.getByRole('region', { name: 'Parallel paths' });
    await details.getByText('Child second', { exact: true }).waitFor();
    expect(await details.getByText('Parent second').count()).toBe(0);

    const assignment = engine.claim(engine.available(run.id)[0].id, {
      workerId: 'fixture',
      tools: [],
      skills: [],
      freshContext: true,
    });
    const root = engine.store.paths.runs.path;
    renameSync(root, root + '-held');
    try {
      writeFileSync(root, 'Conflicting file in temporary run root');
      engine.submit(assignment.id, assignment.token!, null);
    } finally {
      unlinkSync(root);
      renameSync(root + '-held', root);
    }
    const branch = engine
      .inspect(childRun.id)
      .children.find(
        (descendant) => descendant.parallelBranch?.key === 'Child second',
      );
    expect(branch).toMatchObject({ status: 'failed', executions: [] });
    const exact = new URL('/runs/' + run.id, app.url);
    exact.searchParams.set('execution', childRun.executions.at(-1)!.id);
    await page.goto(exact.href);
    await path.getByText('failed', { exact: true }).waitFor();
    await details.getByText('failed', { exact: true }).waitFor();
    expect(await details.getByText('queued', { exact: true }).count()).toBe(0);
  } finally {
    await browser.close();
    await app.close();
  }
});

it('copies the registered host path and keeps manual work and retention edits scoped', async () => {
  const app = await preview();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1360, height: 900 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    page.setDefaultTimeout(4500);
    await page.goto(app.routes.agent);
    await page
      .getByRole('button', { name: 'Copy instructions for agent' })
      .click();
    await page.getByRole('button', { name: 'Instructions copied' }).waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      new URL(app.routes.agent).pathname.split('/').at(-1)!,
    );
    await page
      .getByRole('button', { name: 'Claim for manual completion' })
      .click();
    const draft = page.getByLabel('Result JSON');
    await draft.fill('"draft"');
    await page.getByRole('tab', { name: 'Run details' }).click();
    expect(
      await page.getByRole('button', { name: 'Open folder' }).count(),
    ).toBe(0);
    await page.getByRole('button', { name: 'Copy path' }).click();
    await page.getByText('Path copied.').waitFor();
    const id = new URL(app.routes.agent).pathname.split('/').at(-1)!;
    expect(app.engine.inspect(id).runFolder).toMatchObject({
      scope: 'engine-host',
      path: await page.evaluate(() => navigator.clipboard.readText()),
    });
    await page.getByRole('tab', { name: 'Activity' }).click();
    expect(await draft.inputValue()).toBe('"draft"');
    let renewals = 0;
    page.on('request', (req) => {
      if (req.url().includes('work.renew')) renewals++;
    });
    await page.route('**/*runs.get*', (route) => route.abort());
    await page.getByRole('button', { name: 'Renew claim' }).click();
    await page.getByText(/Showing the last update/).waitFor();
    expect(await draft.inputValue()).toBe('"draft"');
    await page.unroute('**/*runs.get*');
    await page.getByRole('button', { name: 'Retry run details' }).click();
    await page
      .getByText(/Showing the last update/)
      .waitFor({ state: 'hidden' });
    expect(await draft.inputValue()).toBe('"draft"');
    expect(renewals).toBe(1);
    await page.goto(app.url + '/settings/ai');
    await page.getByText('Execution', { exact: true }).first().click();
    const card = page.locator('#folder-retention');
    const select = card.locator('select');
    const save = card.getByRole('button', { name: 'Save', exact: true });
    expect(await select.inputValue()).toBe('keep');
    expect(await save.isDisabled()).toBe(true);
    await select.selectOption('timed');
    await card.getByText(/permanently delete/).waitFor();
    const days = card.getByLabel('Days after a run finishes');
    await days.fill('0');
    expect(await save.isDisabled()).toBe(true);
    await days.fill('12');
    app.engine.folders.configure({ days: null, expectedRevision: 0 });
    await save.click();
    await card.getByText(/Reload before saving/).waitFor();
    expect(await days.inputValue()).toBe('12');
    await card.getByRole('button', { name: 'Reload' }).click();
    await vi.waitFor(async () =>
      expect(await select.inputValue()).toBe('keep'),
    );
    expect(app.engine.folders.settings().days).toBe(null);
    await select.selectOption('timed');
    await days.fill('12');
    await save.click();
    await card.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
    expect(app.engine.folders.settings().days).toBe(12);
    await select.selectOption('keep');
    await save.click();
    await card.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
    expect(app.engine.folders.settings().days).toBe(null);
    const runId = new URL(app.routes.terminal).pathname.split('/').at(-1)!;
    app.seedPendingCleanup();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const recover = card.getByRole('button', { name: 'Keep remaining files' });
    await recover.waitFor();
    expect(await card.innerText()).toContain(runId);
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(390);
    const label = card.getByText('Run ' + runId, { exact: true });
    expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    await select.focus();
    await page.keyboard.press('Tab');
    expect(await recover.evaluate((el) => document.activeElement === el)).toBe(
      true,
    );
    await page.keyboard.press('Enter');
    await recover.waitFor({ state: 'hidden' });
    expect(app.engine.folders.settings().pending).toBeNull();
    expect(app.engine.inspect(runId).runFolder).toEqual({
      state: 'unavailable',
    });
  } finally {
    await browser.close();
    await app.close();
  }
});

it('retains the graph viewport and the last recorded Activity selection through a pending node', async () => {
  const app = await preview();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1360, height: 900 },
    });
    page.setDefaultTimeout(4000);
    await page.goto(app.routes.normal);
    await page
      .getByRole('button', { name: /Workflow input/ })
      .first()
      .click();
    const selected = page.locator('[data-visit][aria-pressed=true]');
    const initial = await selected.getAttribute('data-visit');
    await page.getByRole('tab', { name: 'Graph' }).click();
    const viewport = page.locator('.react-flow__viewport');
    await page.locator('.react-flow__controls-zoomin').click();
    const transform = await viewport.evaluate(
      (el) => (el as HTMLElement).style.transform,
    );
    const pending = page.locator('.react-flow__node[data-id="exit"]');
    await pending.press('Enter');
    await page.getByRole('tab', { name: 'Activity' }).click();
    expect(await selected.getAttribute('data-visit')).toBe(initial);
    await page.getByRole('tab', { name: 'Graph' }).click();
    expect(await pending.getAttribute('aria-pressed')).toBe('true');
    expect(
      await viewport.evaluate((el) => (el as HTMLElement).style.transform),
    ).toBe(transform);
    await page.goto(app.routes.deleted);
    await page.getByRole('tab', { name: 'Graph' }).click();
    await page.getByRole('button', { name: 'View activity' }).click();
    await page.getByRole('heading', { name: 'Workflow result' }).waitFor();
    await page.goto(app.routes.queued);
    await page.getByText('No steps recorded yet.').waitFor();
    await page.goto(app.routes.missing);
    await page.getByRole('tab', { name: 'Run details' }).click();
    await page.getByText(/Run folder unavailable/).waitFor();
    expect(await page.getByRole('button', { name: 'Copy path' }).count()).toBe(
      0,
    );
  } finally {
    await browser.close();
    await app.close();
  }
});
