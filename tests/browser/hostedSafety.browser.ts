import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankDefinition, nodeSchema } from '@interlock/core';
import { resolveDataPaths } from '@interlock/core/dataPaths';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { developmentConnection } from '../../packages/server/src/connection';
import { startServer } from '../../packages/server/src/start';
import { paths } from '../../packages/ui/src/routes/paths';

const publicUrl = 'https://interlock-safety-e2e.example.test';
let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
});

async function startFixture(options: { publicUrl?: string } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'interlock-safety-e2e-'));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const handle = await startServer({
    ...options,
    paths: resolveDataPaths({ env: { INTERLOCK_DATA_DIR: directory } }),
    workdir: directory,
    ui: 'packages/ui/dist',
    port: 0,
    connection: developmentConnection(),
    handleSignals: false,
  }).finally(() => log.mockRestore());
  const internalUrl = handle.connection.env?.INTERLOCK_URL;
  if (!internalUrl) throw new Error('Missing fixture connection URL');
  const definition = blankDefinition();
  definition.nodes[1] = nodeSchema.parse({
    id: 'agent',
    label: 'Hosted script step',
    kind: 'script',
    language: 'javascript',
    command: 'return { ok: true };',
    timeoutMs: 5000,
  });
  const workflow = handle.engine.create(
    'Hosted safety workflow',
    '',
    definition,
  );
  return {
    internalUrl,
    workflowId: workflow.id,
    token: handle.connection.token,
    async close() {
      await handle.stop();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

it.each([1440, 390])(
  'applies hosted UI gating across Sidebar, Harnesses, IntegrationEditor, Execution settings, and Script inspector at %dpx',
  async (width) => {
    const app = await startFixture({ publicUrl });
    if (!app.token) throw new Error('Missing hosted API token');
    const context = await browser.newContext({
      viewport: { width, height: 950 },
    });
    const evidence = process.env.INTERLOCK_UI_EVIDENCE_DIR;
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);

      await page.goto(app.internalUrl);
      await page.getByLabel('API token').fill(app.token);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByText('Hosted safety workflow', { exact: true }).waitFor();

      // Sidebar footer shows "Engine connected" (not "Local engine connected").
      if (width === 390)
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
      const footer = page.locator('aside footer');
      await footer.getByText('Engine connected').waitFor();
      expect(await footer.textContent()).not.toContain(
        'Local engine connected',
      );

      // AI Settings -> Harnesses hides built-in local CLI harnesses and Check installations.
      await page.getByRole('link', { name: 'AI Settings' }).click();
      await page
        .getByText('No integrations configured', { exact: true })
        .waitFor();
      expect(
        await page.getByRole('button', { name: 'Check installations' }).count(),
      ).toBe(0);
      expect(await page.getByText('Claude Code', { exact: true }).count()).toBe(
        0,
      );
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `harnesses-hosted-${width}.png`),
          animations: 'disabled',
        });
      }

      // Add integration defaults to Delegated launcher + Pull and omits Subprocess.
      await page.getByRole('link', { name: 'Add integration' }).first().click();
      await page.getByLabel('Execution mode').waitFor();
      expect(await page.getByLabel('Execution mode').inputValue()).toBe(
        'launcher',
      );
      expect(await page.getByLabel('Transport').inputValue()).toBe('pull');
      const transportOptionValues = await page
        .getByLabel('Transport')
        .locator('option')
        .evaluateAll((options) =>
          options.map((option) => (option as HTMLOptionElement).value),
        );
      expect(transportOptionValues).toEqual(['http', 'pull']);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `integration-hosted-${width}.png`),
          animations: 'disabled',
        });
      }

      // AI Settings -> Execution settings shows Script approval as read-only / operator-enforced.
      await page.goto(`${app.internalUrl}${paths.harnesses}?tab=execution`);
      const approvalSelect = page.getByLabel('Scripts that need approval');
      await approvalSelect.waitFor();
      expect(await approvalSelect.inputValue()).toBe('imports_and_agents');
      expect(await approvalSelect.isDisabled()).toBe(true);
      await page
        .getByText(/Enforced by operator config \(hosted default\)/)
        .waitFor();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page
          .getByText('Script approval', { exact: true })
          .evaluate((heading) => heading.scrollIntoView({ block: 'center' }));
        await page.screenshot({
          path: join(evidence, `script-approval-hosted-${width}.png`),
          animations: 'disabled',
        });
      }

      // Script node inspector notes that minimal environment is enforced by operator config.
      await page.goto(`${app.internalUrl}${paths.workflow(app.workflowId)}`);
      await page
        .getByText('Hosted script step', { exact: true })
        .first()
        .dblclick();
      await page
        .getByText(
          "Minimal environment is enforced by this server's operator config. Inherit all is overridden to Minimal at runtime.",
          { exact: true },
        )
        .waitFor();
      if (evidence) {
        await page
          .getByText('Server environment', { exact: true })
          .evaluate((label) => label.scrollIntoView({ block: 'center' }));
        await page.screenshot({
          path: join(evidence, `script-env-hosted-${width}.png`),
          animations: 'disabled',
        });
      }
    } finally {
      await context.close();
      await app.close();
    }
  },
);

it('preserves local-mode Sidebar, Harnesses, and editable Script approval', async () => {
  const app = await startFixture();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);

    await page.goto(app.internalUrl);
    await page
      .locator('aside footer')
      .getByText('Local engine connected')
      .waitFor();

    await page.getByRole('link', { name: 'AI Settings' }).click();
    await page.getByRole('button', { name: 'Check installations' }).waitFor();
    await page.getByText('Claude Code', { exact: true }).waitFor();

    await page.goto(`${app.internalUrl}${paths.harnesses}?tab=execution`);
    const approvalSelect = page.getByLabel('Scripts that need approval');
    await approvalSelect.waitFor();
    expect(await approvalSelect.isDisabled()).toBe(false);
    expect(await approvalSelect.inputValue()).toBe('imports');
  } finally {
    await context.close();
    await app.close();
  }
});
