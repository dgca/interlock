import { blankDefinition } from '@interlock/core';
import { chromium } from 'playwright';
import { expect, it, vi } from 'vitest';
import { paths } from '../../packages/ui/src/routes/paths';
import { workflowCall } from '../fixtures/detached';
import { openBrowserApp } from './app';

it('opens the exact managed command from either inspector and leaves the conversation usable', async () => {
  const browser = await chromium.launch();
  const app = await openBrowserApp();
  const { engine } = app;
  try {
    engine.executors.saveProfile({
      id: 'codex',
      harness: 'codex',
      name: 'Codex',
      enabled: true,
      expectedRevision: 0,
    });
    engine.executors.start([
      {
        id: 'codex',
        detect: () =>
          Promise.resolve({ command: '/fake/codex', status: 'detected' }),
        run: async (input) => {
          input.onSession('session');
          input.onMessageChannel?.(async () => {});
          input.onTranscript?.({
            kind: 'assistant',
            text: 'Checking the current revision.',
          });
          await input.request({
            kind: 'permission',
            title: 'Codex requests a command',
            detail: 'git log -1',
          });
          const result = await input.request({
            kind: 'permission',
            title: 'Codex requests a command',
            detail: 'git status',
          });
          return { output: result.allow ?? false };
        },
      },
    ]);
    const definition = blankDefinition();
    definition.executor = 'codex';
    const child = engine.create('Check revision', '', definition);
    engine.publish(child.id);
    const parent = engine.create('Verify', '', workflowCall(child.id));
    engine.publish(parent.id);
    const { run } = engine.start(parent.id, {});
    await vi.waitFor(() =>
      expect(engine.store.work()[0].managedExecution?.state).toBe(
        'needs_human',
      ),
    );
    const [work] = engine.store.work();
    const [first] = engine.executors.inspect(work.id).items;
    engine.executors.respond({
      executionId: first.id,
      requestId: first.requests[0].id,
      answer: { allow: true },
    });
    await vi.waitFor(() =>
      expect(engine.executors.inspect(work.id).items[0].requests).toHaveLength(
        2,
      ),
    );
    const [record] = engine.executors.inspect(work.id).items;
    const [request] = record.requests;
    expect(
      engine.inspect(run.id, true).descendantWork[0].pendingAgentRequests,
    ).toEqual([
      { id: request.id, kind: 'permission', title: 'Codex requests a command' },
    ]);
    expect(engine.inspect(run.id).descendantWork[0]).not.toHaveProperty(
      'pendingAgentRequests',
    );
    const page = await browser.newPage({ colorScheme: 'dark' });
    page.setDefaultTimeout(5000);
    for (const id of [work.runId, run.id]) {
      await page.goto(app.url + paths.run(id));
      const review = page.getByRole('link', { name: 'Review command' });
      await review.waitFor();
      if (id === work.runId) {
        const region = page.getByRole('region', {
          name: 'Conversation messages',
        });
        await page.getByRole('textbox', { name: 'Message agent' }).waitFor();
        await region.getByText('Waiting for command approval').waitFor();
        expect(await region.getByText('Command allowed once').count()).toBe(0);
        expect(
          await page.getByRole('button', { name: 'Allow once' }).count(),
        ).toBe(0);
        expect(
          await page
            .getByRole('navigation', { name: 'Transcript history' })
            .count(),
        ).toBe(0);
        expect(
          await region.evaluate((el) => el.clientHeight),
        ).toBeGreaterThanOrEqual(180);
        await page.setViewportSize({ width: 390, height: 844 });
        const timeline = page.getByRole('button', {
          name: 'Execution timeline',
        });
        await timeline.waitFor();
        expect(await timeline.getAttribute('aria-expanded')).toBe('false');
        await timeline.click();
        await page
          .getByRole('heading', { name: 'Execution timeline' })
          .waitFor();
        expect(
          await region.evaluate((el) => getComputedStyle(el).overflowY),
        ).toBe('visible');
      }
      await review.click();
      await page.waitForURL('**/runs/request?**');
      expect(
        JSON.parse(new URL(page.url()).searchParams.get('request')!),
      ).toEqual({
        kind: 'permission',
        runId: work.runId,
        executionId: work.executionId,
        managedExecutionId: record.id,
        requestId: request.id,
      });
    }
  } finally {
    await browser.close();
    await engine.executors.stop();
    await app.close();
  }
});
