import { createServer } from 'node:http';
import {
  blankDefinition,
  nodeSchema,
  requestListSchema,
} from '@interlock/core';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { paths } from '../../packages/ui/src/routes/paths';
import { parallelDefinition } from '../fixtures/parallel';
import { openBrowserApp } from './app';

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
});

async function openInNewTab(page: Page, link: Locator) {
  const [tab] = await Promise.all([
    page.context().waitForEvent('page'),
    link.click({ modifiers: ['ControlOrMeta'] }),
  ]);
  tab.setDefaultTimeout(5000);
  return tab;
}

const address = (page: Page) => {
  const { pathname, search } = new URL(page.url());
  return pathname + search;
};

const tags = { purpose: 'navigation' };
const branches = ['Plan', 'Rollout'];

function seedBoard(
  app: Awaited<ReturnType<typeof openBrowserApp>>,
  count: number,
  columnName = 'Review',
  taskUrl?: string,
  keys = branches,
) {
  const board = app.engine.boards.save({
    name: 'Fixture board',
    columns: [{ name: columnName }],
    workflowIds: [],
  });
  const definition = parallelDefinition({ keys, concurrency: keys.length });
  for (const [index, branch] of keys.entries()) {
    definition.nodes[2 + index] = nodeSchema.parse({
      id: `r${index}`,
      parallelId: 'parallel',
      parallelBranchId: `r${index}`,
      kind: 'input',
      label: 'Review details',
      boardColumnId: board.columns[0].id,
      humanInput: {
        question: `Review ${branch}?`,
        answer: { kind: 'text' },
      },
    });
  }
  const workflow = app.engine.create('Fixture workflow', '', definition);
  app.engine.publish(workflow.id);
  app.engine.boards.assign({
    workflowId: workflow.id,
    boardId: board.id,
    expectedBoardId: null,
  });
  for (let index = 0; index < count; index++) {
    app.engine.startSummary(workflow.id, {}, undefined, 1, undefined, {
      title: `Fixture run ${index + 1}`,
      tags,
      externalTask: taskUrl
        ? { system: 'tracker', id: String(index + 1), url: taskUrl }
        : undefined,
    });
  }
  return { board, workflow };
}

const requestAt = (url: URL) => JSON.parse(url.searchParams.get('request')!);

async function reviewRequestAgain(page: Page) {
  await page.getByRole('link', { name: 'Open run' }).click();
  await page
    .getByRole('link', { name: 'Review request', exact: true })
    .first()
    .click();
  return address(page);
}

it.each([1440, 390])(
  'opens runs from their full row or card and preserves separate links at %dpx',
  async (width) => {
    const app = await openBrowserApp();
    const context = await browser.newContext({
      viewport: { width, height: 900 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    try {
      const taskUrl = app.url + '/fixture-external-task';
      await context.route(taskUrl, (route) =>
        route.fulfill({ body: 'Tracker task' }),
      );
      const { board } = seedBoard(app, 1, 'Review', taskUrl);
      const sources = [
        { path: paths.runs('active'), item: 'tr' },
        { path: paths.runs('active', 0, undefined, 'overview'), item: 'li' },
        { path: paths.board(board.id), item: 'li' },
      ];
      const title = page.getByRole('link', {
        name: 'Fixture run 1',
        exact: true,
      });
      for (const { path, item } of sources) {
        await page.goto(app.url + path);
        const row = page.locator(item).filter({ has: title });
        const status = row.getByText('waiting', { exact: true });
        await status.scrollIntoViewIfNeeded();
        const point = await status.evaluate((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x: x + width / 2, y: y + height / 2 };
        });
        const target = await title.getAttribute('href');
        expect(
          await page.evaluate(
            ({ x, y }) =>
              document
                .elementFromPoint(x, y)
                ?.closest('a')
                ?.getAttribute('href'),
            point,
          ),
        ).toBe(target);

        if (width === 1440) {
          const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
          await page.keyboard.down(modifier);
          try {
            const [tab] = await Promise.all([
              context.waitForEvent('page'),
              page.mouse.click(point.x, point.y),
            ]);
            await tab.waitForURL(app.url + target);
            await tab.close();
          } finally {
            await page.keyboard.up(modifier);
          }
          expect(address(page)).toBe(path);
        }

        await page.mouse.click(point.x, point.y);
        await expect.poll(() => address(page)).toBe(target);
        await page.goBack();
        await expect.poll(() => address(page)).toBe(path);

        await title.press('Enter');
        await expect.poll(() => address(page)).toBe(target);
        await page.goBack();

        const review = row.getByRole('link', {
          name: 'Review request',
          exact: true,
        });
        if (path === paths.board(board.id)) {
          const [external] = await Promise.all([
            context.waitForEvent('page'),
            row.getByRole('link', { name: 'tracker 1', exact: true }).click(),
          ]);
          await external.getByText('Tracker task', { exact: true }).waitFor();
          expect(external.url()).toBe(taskUrl);
          expect(address(page)).toBe(path);
          await external.close();
        }
        await review.click();
        await expect
          .poll(() => new URL(page.url()).searchParams.has('request'))
          .toBe(true);
      }
    } finally {
      await context.close();
      await app.close();
    }
  },
);

it.each([1440, 900, 390])(
  'opens exact run and request destinations and returns to their source at %dpx',
  async (width) => {
    const app = await openBrowserApp();
    const context = await browser.newContext({
      viewport: { width, height: 900 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    try {
      const columnName =
        'Review and approve changes before the scheduled release';
      const { board, workflow } = seedBoard(app, 31, columnName);

      await page.goto(
        `${app.url}${paths.board(board.id)}?workflow=${workflow.id}&status=attention`,
      );
      const columns = page.getByRole('region', { name: 'Board columns' });
      const titles = columns.getByRole('link', { name: /^Fixture run / });
      const column = columns.getByRole('region', { name: columnName });
      const loadMore = column.getByRole('button', {
        name: `Load more in ${columnName}`,
      });
      expect(await loadMore.textContent()).toBe('Load more');
      expect(
        await loadMore.evaluate((button) => {
          const control = button.getBoundingClientRect();
          const column = button.closest('section')!.getBoundingClientRect();
          return Math.min(
            control.left - column.left,
            column.right - control.right,
          );
        }),
      ).toBeGreaterThanOrEqual(4);
      await loadMore.click();
      await expect.poll(() => titles.count()).toBe(31);
      const sourceBoard = address(page);
      const title = titles.last();
      expect(await columns.getByRole('listitem').count()).toBe(31);
      const runTitle = (await title.textContent())!.trim();
      const href = new URL((await title.getAttribute('href'))!, app.url);
      expect(href.searchParams.get('returnTo')).toBe(sourceBoard);
      const runId = href.pathname.split('/').at(-1)!;
      const requests = app.engine.requests.list(
        requestListSchema.parse({ runId }),
      ).items;
      expect(requests).toHaveLength(2);

      const inspector = await openInNewTab(page, title);
      await inspector
        .getByRole('heading', { name: runTitle, exact: true })
        .waitFor();
      expect(new URL(inspector.url()).pathname).toBe(`/runs/${runId}`);
      await inspector.getByRole('button', { name: 'Review 2 items' }).click();
      const targetByBranch = new Map(
        requests.map(({ target }) => [
          app.engine.run(target.runId).parallelBranch!.key,
          target,
        ]),
      );
      for (const branch of branches) {
        const item = inspector.getByRole('menuitem', {
          name: `Review request · Review details · ${branch}`,
          exact: true,
        });
        expect(
          requestAt(new URL((await item.getAttribute('href'))!, app.url)),
        ).toEqual(targetByBranch.get(branch));
      }
      const selected = targetByBranch.get(branches[0])!;
      await inspector
        .getByRole('menuitem', {
          name: `Review request · Review details · ${branches[0]}`,
        })
        .click();
      const repeatUrl = await reviewRequestAgain(inspector);
      expect(requestAt(new URL(inspector.url()))).toEqual(selected);
      expect(await reviewRequestAgain(inspector)).toBe(repeatUrl);
      await inspector.getByRole('button', { name: 'Back to run' }).click();
      await inspector.getByRole('button', { name: 'Back to board' }).click();
      expect(address(inspector)).toBe(sourceBoard);
      await expect
        .poll(() =>
          inspector
            .getByRole('region', { name: 'Board columns' })
            .getByRole('link', { name: /^Fixture run / })
            .count(),
        )
        .toBe(31);
      await inspector.close();

      const review = title
        .locator('xpath=ancestor::li')
        .getByRole('link', { name: 'Review request' });
      const request = await openInNewTab(page, review);
      await request.getByRole('button', { name: 'Switch request' }).click();
      expect(requestAt(new URL(request.url()))).toEqual(requests[0].target);
      const next = await openInNewTab(
        request,
        request.getByRole('menuitem', {
          name: `${requests[1].label} · ${requests[1].target.executionId!.slice(0, 8)}`,
          exact: true,
        }),
      );
      const requestUrl = address(next);
      await next
        .getByRole('heading', {
          name: `Review ${app.engine.run(requests[1].target.runId).parallelBranch!.key}?`,
        })
        .waitFor();
      expect(requestAt(new URL(next.url()))).toEqual(requests[1].target);
      await next.getByRole('link', { name: 'Open run' }).click();
      await next
        .getByRole('region', { name: 'Human input', exact: true })
        .waitFor();
      expect(new URL(next.url()).pathname).toBe(
        `/runs/${requests[1].target.runId}`,
      );
      expect(new URL(next.url()).searchParams.get('execution')).toBe(
        requests[1].target.executionId,
      );
      expect(
        await next
          .getByRole('complementary', { name: 'Selected step' })
          .textContent(),
      ).toContain('Human input');
      await next.getByRole('button', { name: 'Back to request' }).click();
      expect(address(next)).toBe(requestUrl);
      await next.getByRole('button', { name: 'Back to Fixture board' }).click();
      expect(address(next)).toBe(sourceBoard);
      await expect
        .poll(() =>
          next
            .getByRole('region', { name: 'Board columns' })
            .getByRole('link', { name: /^Fixture run / })
            .count(),
        )
        .toBe(31);

      const sourceRuns =
        width === 900
          ? paths.runs('attention', 0, tags, 'overview')
          : paths.workflowRuns(workflow.id, 'attention', 0, tags);
      await page.goto(app.url + sourceRuns);
      const runLink = page.getByRole('link', { name: runTitle, exact: true });
      if (width === 900) {
        const attention = page.getByRole('region', {
          name: 'Needs attention',
          exact: true,
        });
        await attention
          .getByRole('list')
          .getByRole('listitem')
          .filter({ has: runLink })
          .waitFor();
      } else {
        const queue = page.getByRole('region', { name: 'Open requests' });
        await queue
          .getByRole('link', { name: runTitle, exact: true })
          .waitFor();
        await runLink.focus();
        for (const branch of branches) {
          const review = queue.getByRole('link', {
            name: `Review request · Review details · ${runTitle} · Fixture workflow · ${branch}`,
            exact: true,
          });
          const url = new URL((await review.getAttribute('href'))!, app.url);
          expect(requestAt(url)).toEqual(targetByBranch.get(branch));
          expect(url.searchParams.get('returnTo')).toBe(sourceRuns);
        }
        await page.keyboard.press('Tab');
        expect(await page.locator(':focus').textContent()).toBe(
          'Review request',
        );
      }
      const runTab = await openInNewTab(page, runLink);
      await runTab
        .getByRole('heading', { name: runTitle, exact: true })
        .waitFor();
      expect(new URL(runTab.url()).pathname).toBe(`/runs/${runId}`);
      await runTab.getByRole('button', { name: 'Back to runs' }).click();
      expect(address(runTab)).toBe(sourceRuns);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    } finally {
      await context.close();
      await app.close();
    }
  },
);

it('returns to the filtered second page of workflow Runs after repeated request visits', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    const { workflow } = seedBoard(app, 101);
    const source = paths.workflowRuns(workflow.id, 'attention', 100, tags);
    await page.goto(app.url + source);

    const title = page.getByRole('link', { name: /^Fixture run / });
    const runTitle = (await title.textContent())!.trim();
    const inspector = await openInNewTab(page, title);
    await inspector.getByRole('button', { name: 'Review 2 items' }).click();
    const request = inspector.getByRole('menuitem', {
      name: `Review request · Review details · ${branches[0]}`,
    });
    const target = requestAt(
      new URL((await request.getAttribute('href'))!, app.url),
    );
    await request.click();
    const repeatUrl = await reviewRequestAgain(inspector);
    expect(requestAt(new URL(inspector.url()))).toEqual(target);
    expect(await reviewRequestAgain(inspector)).toBe(repeatUrl);

    await inspector.getByRole('button', { name: 'Back to run' }).click();
    await inspector.getByRole('button', { name: 'Back to runs' }).click();
    expect(address(inspector)).toBe(source);
    await inspector
      .getByRole('link', { name: runTitle, exact: true })
      .waitFor();
  } finally {
    await page.context().close();
    await app.close();
  }
});

it('restores large Board depths sequentially and stops at a failed page', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  let releaseFirstPage!: () => void;
  const firstPageHeld = new Promise<void>((resolve) => {
    releaseFirstPage = resolve;
  });
  try {
    const { board } = seedBoard(app, 61);
    const offsets: number[] = [];
    await page.route(
      (url) =>
        url.pathname.slice('/trpc/'.length).split(',').includes('boards.get'),
      async (route) => {
        const url = new URL(route.request().url());
        const procedures = url.pathname.slice('/trpc/'.length).split(',');
        const input = JSON.parse(url.searchParams.get('input')!) as Record<
          string,
          { column?: string; offset?: number; limit: number }
        >;
        const previousCount = offsets.length;
        procedures.forEach((procedure, index) => {
          const args = input[index];
          if (procedure !== 'boards.get' || args.column !== board.columns[0].id)
            return;
          expect(args.limit).toBe(30);
          offsets.push(args.offset!);
        });
        if (!previousCount && offsets.length) {
          await firstPageHeld;
          await route.abort('failed');
        } else await route.continue();
      },
    );
    const depth = new URLSearchParams({
      [`page:${board.columns[0].id}`]: String(Number.MAX_SAFE_INTEGER),
    });
    const source = `${paths.board(board.id)}?${depth}`;
    await page.goto(app.url + source);
    const cards = page.getByRole('link', { name: /^Fixture run / });
    await expect.poll(() => offsets).toEqual([30]);
    expect(await cards.count()).toBe(30);
    releaseFirstPage();
    const retry = page.getByRole('button', { name: 'Retry page 2 in Review' });
    await retry.waitFor();
    expect(offsets).toEqual([30]);
    await retry.click();
    await expect.poll(() => cards.count()).toBe(61);
    expect(offsets).toEqual([30, 30, 60]);
    expect(address(page)).toBe(source);
  } finally {
    releaseFirstPage();
    await page.close();
    await app.close();
  }
});

it('groups failed recoveries by workflow version and keeps each request reachable from empty Active', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
  page.setDefaultTimeout(5000);
  try {
    const definition = blankDefinition();
    definition.nodes[1] = nodeSchema.parse({
      id: definition.nodes[1].id,
      label: 'Read issues',
      kind: 'script',
      language: 'javascript',
      command: 'throw new Error("fetch failed")',
    });
    const { engine } = app;
    const workflow = engine.create('Issue intake', '', definition);
    engine.publish(workflow.id);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      if (i === 2) engine.publish(workflow.id);
      const id = engine.start(workflow.id, {}).run.id;
      await expect.poll(() => engine.run(id).status).toBe('failed');
      const run = engine.run(id);
      run.executions.at(-1)!.background = {
        state: 'uncertain',
        deadline: run.updatedAt,
      };
      engine.store.put('runs', run);
      ids.push(id);
    }
    await page.goto(app.url + paths.runs());
    await page
      .getByRole('button', { name: 'View 3 items needing attention' })
      .press('Enter');
    await page
      .getByRole('tab', { name: 'Needs attention', selected: true })
      .and(page.locator(':focus'))
      .waitFor();
    const summary = page.locator('summary').filter({ hasText: 'Issue intake' });
    await summary.waitFor();
    expect(await summary.textContent()).toContain('2 runs');
    await summary.press('Enter');
    expect(
      await page.getByRole('link', { name: 'Review recovery' }).count(),
    ).toBe(1);
    await summary.press('Enter');
    for (const id of ids.slice(0, 2)) {
      const link = page.getByRole('link', {
        name: 'Review recovery for run ' + id.slice(0, 8),
      });
      const url = new URL((await link.getAttribute('href'))!, app.url);
      expect(requestAt(url)).toMatchObject({ runId: id });
      expect(url.searchParams.get('returnTo')).toContain('tab=attention');
    }
  } finally {
    await page.close();
    await app.close();
  }
});

it.each([
  { reserved: false, queuedRetry: false },
  { reserved: true, queuedRetry: false },
  { reserved: true, queuedRetry: true },
])(
  'verifies a dropped Fetch (reservation: $reserved, queued retry: $queuedRetry)',
  async ({ reserved, queuedRetry }) => {
    const app = await openBrowserApp();
    const { engine } = app;
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    page.setDefaultTimeout(5000);
    let received = 0;
    const service = createServer((_, response) => {
      received++;
      if (received === 1) response.destroy();
      else response.end('{}');
    });
    try {
      await new Promise<void>((resolve) =>
        service.listen(0, '127.0.0.1', resolve),
      );
      const addr = service.address();
      if (!addr || typeof addr === 'string') throw Error('No listener');
      const definition = blankDefinition();
      definition.nodes[1] = nodeSchema.parse({
        id: definition.nodes[1].id,
        label: 'Send issue',
        kind: 'fetch',
        method: 'POST',
        url: `http://127.0.0.1:${addr.port}/issues?token=private-value`,
        resources: reserved ? [{ source: 'literal', value: 'intake' }] : [],
      });
      const workflow = engine.create('File issue', '', definition);
      engine.publish(workflow.id);
      const id = engine.start(workflow.id, {}).run.id;
      await expect.poll(() => engine.run(id).status).toBe('failed');
      if (queuedRetry) engine.retry(id);
      const source = paths.runs('attention');
      await page.goto(app.url + source);
      await page.getByRole('link', { name: /Review recovery/ }).click();
      const confirm = page.getByRole('checkbox', {
        name: /server is no longer processing/,
      });
      await confirm.waitFor();
      const content = await page.locator('body').innerText();
      expect(content).toContain('Send issue');
      expect(content).toContain('POST');
      expect(content).toContain('/issues');
      expect(content).not.toContain('private-value');
      expect(content).toContain(reserved ? 'intake' : 'None');
      if (queuedRetry) expect(content).toContain('queued retry');
      expect(received).toBe(1);
      const action = page.getByRole('button', {
        name: reserved ? 'Release reservation' : 'Confirm request stopped',
      });
      expect(await action.isDisabled()).toBe(true);
      await confirm.press('Space');
      await action.press('Enter');
      await page
        .getByText(
          reserved ? 'Reservation released' : 'Request confirmed stopped',
          { exact: true },
        )
        .waitFor();
      await page
        .getByRole('button', { name: 'Back to Needs attention' })
        .click();
      await page.waitForURL(app.url + source);
      expect(engine.runAttention()).toEqual([]);
      await expect
        .poll(() => engine.run(id).status)
        .toBe(queuedRetry ? 'completed' : 'failed');
      expect(received).toBe(queuedRetry ? 2 : 1);
    } finally {
      service.close();
      await page.close();
      await app.close();
    }
  },
);

it('pages through requests for a single root without requiring a decision', async () => {
  const app = await openBrowserApp();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    seedBoard(
      app,
      1,
      'Review',
      undefined,
      Array.from({ length: 7 }, (_, i) => 'Branch ' + i),
    );
    const requests = app.engine.requests.list(
      requestListSchema.parse({}),
    ).items;
    expect(requests).toHaveLength(7);
    await page.goto(app.url + paths.runs('attention'));
    const queue = page.getByRole('region', { name: 'Open requests' });
    await queue
      .getByRole('button', { name: 'Next requests for Fixture run 1' })
      .click();
    const link = queue.getByRole('link', {
      name: /Review request .*Request 6$/,
    });
    expect(
      requestAt(new URL((await link.getAttribute('href'))!, app.url)),
    ).toEqual(requests[5].target);
    await queue
      .getByRole('button', { name: 'Previous requests for Fixture run 1' })
      .click();
    await queue
      .getByRole('button', { name: 'Next requests for Fixture run 1' })
      .waitFor();
    expect(
      await queue.getByRole('link', { name: /^Review request/ }).count(),
    ).toBe(5);
  } finally {
    await page.close();
    await app.close();
  }
});
