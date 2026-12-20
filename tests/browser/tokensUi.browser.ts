import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankDefinition } from '@interlock/core';
import { resolveDataPaths } from '@interlock/core/dataPaths';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { developmentConnection } from '../../packages/server/src/connection';
import { startServer } from '../../packages/server/src/start';

const publicUrl = 'https://interlock-tokens-e2e.example.test';
let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
});

async function startFixture(options: { publicUrl?: string } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'interlock-tokens-e2e-'));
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
  const workflow = handle.engine.create(
    'Tokens E2E workflow',
    '',
    blankDefinition(),
  );
  handle.engine.publish(workflow.id);
  return {
    internalUrl,
    engine: handle.engine,
    workflowId: workflow.id,
    token: handle.connection.token,
    async close() {
      await handle.stop();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

it.each([1440, 390])(
  'hosted admin creates, copies once, revokes, and inspects revoked tokens at %dpx',
  async (width) => {
    const app = await startFixture({ publicUrl });
    if (!app.token) throw new Error('Missing hosted API token');
    const context = await browser.newContext({
      viewport: { width, height: 950 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const evidence = process.env.INTERLOCK_UI_EVIDENCE_DIR;
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);

      await page.goto(app.internalUrl);
      await page.getByLabel('API token').fill(app.token);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByText('Tokens E2E workflow', { exact: true }).waitFor();

      // Sidebar shows principal identity and Tokens link for hosted admin.
      if (width === 390)
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await page.getByLabel('Signed in as api-token (admin)').waitFor();
      await page.getByRole('link', { name: 'Tokens', exact: true }).click();
      await page
        .getByRole('heading', { name: 'Access tokens', exact: true })
        .waitFor();
      await page.getByText('No active access tokens').waitFor();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `tokens-empty-${width}.png`),
          animations: 'disabled',
        });
      }

      // Create a named operate token and verify one-time ilk_ secret.
      await page.getByRole('button', { name: 'Create token' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Create access token' });
      await dialog.getByLabel('Token name').fill('ops-teammate');
      await dialog.getByRole('radio', { name: /operate/ }).click();
      await dialog.getByRole('button', { name: 'Create token' }).click();

      const createdDialog = page.getByRole('dialog', { name: 'Token created' });
      const secretField = createdDialog.getByLabel('Generated token secret');
      await secretField.waitFor();
      const secret = await secretField.inputValue();
      expect(secret).toMatch(/^ilk_/);
      await createdDialog
        .getByText("Copy this token now — it won't be shown again.")
        .waitFor();

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `tokens-created-${width}.png`),
          animations: 'disabled',
        });
      }

      await createdDialog.getByRole('button', { name: 'Copy' }).click();
      await createdDialog.getByRole('button', { name: 'Copied' }).waitFor();
      await createdDialog.getByRole('button', { name: 'Done' }).click();
      await createdDialog.waitFor({ state: 'hidden' });

      // Token appears in table; secret is no longer present.
      const row = page.getByRole('row', { name: /ops-teammate/ });
      await row.waitFor();
      expect(await page.textContent('body')).not.toContain(secret);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `tokens-list-${width}.png`),
          animations: 'disabled',
        });
      }

      // Revoke token via inline confirmation.
      await row.getByRole('button', { name: 'Revoke ops-teammate' }).click();
      await row.getByRole('button', { name: 'Revoke', exact: true }).click();
      await row.waitFor({ state: 'hidden' });
      await page.getByText('No active access tokens').waitFor();

      // Toggling Show revoked reveals the revoked token with a Revoked badge.
      await page.getByRole('switch', { name: 'Show revoked' }).click();
      const revokedRow = page.getByRole('row', { name: /ops-teammate/ });
      await revokedRow.waitFor();
      await revokedRow.getByText('Revoked', { exact: true }).waitFor();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `tokens-revoked-${width}.png`),
          animations: 'disabled',
        });
      }
    } finally {
      await context.close();
      await app.close();
    }
  },
);

it.each([1440, 390])(
  'hosted non-admin operate token shows identity, hides Tokens link, and produces zero 403 errors at %dpx',
  async (width) => {
    const app = await startFixture({ publicUrl });
    const { secret } = app.engine.tokens.create({
      name: 'alice-ops',
      scope: 'operate',
    });
    const context = await browser.newContext({
      viewport: { width, height: 950 },
    });
    const evidence = process.env.INTERLOCK_UI_EVIDENCE_DIR;
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      const forbidden: string[] = [];
      page.on('response', (response) => {
        if (response.status() === 403) forbidden.push(response.url());
      });

      await page.goto(app.internalUrl);
      await page.getByLabel('API token').fill(secret);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByText('Tokens E2E workflow', { exact: true }).waitFor();

      if (width === 390)
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await page.getByLabel('Signed in as alice-ops (operate)').waitFor();
      expect(
        await page.getByRole('link', { name: 'Tokens', exact: true }).count(),
      ).toBe(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      // Navigate to Runs and directly to /settings/tokens; neither produces 403s.
      await page.getByRole('link', { name: /^Runs\b/ }).click();
      await page.getByRole('heading', { name: 'Runs' }).waitFor();

      await page.goto(`${app.internalUrl}/settings/tokens`);
      await page.getByText('Admin access required').waitFor();

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `tokens-non-admin-${width}.png`),
          animations: 'disabled',
        });
      }

      expect(forbidden).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    } finally {
      await context.close();
      await app.close();
    }
  },
);

it('opens local mode directly without Tokens link or principal badge', async () => {
  const app = await startFixture();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(app.internalUrl);
    await page.getByText('Tokens E2E workflow', { exact: true }).waitFor();
    expect(
      await page.getByRole('link', { name: 'Tokens', exact: true }).count(),
    ).toBe(0);
    expect(await page.getByLabel(/^Signed in as/).count()).toBe(0);
    expect(await page.getByRole('button', { name: 'Sign out' }).count()).toBe(
      0,
    );
    await page.goto(`${app.internalUrl}/settings/tokens`);
    await page.getByText('Token auth is off').waitFor();
  } finally {
    await context.close();
    await app.close();
  }
});

it('hosted author token opens workflow editor with zero 403 errors', async () => {
  const app = await startFixture({ publicUrl });
  const { secret } = app.engine.tokens.create({
    name: 'bob-author',
    scope: 'author',
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const forbidden: string[] = [];
    page.on('response', (response) => {
      if (response.status() === 403) forbidden.push(response.url());
    });
    await page.goto(app.internalUrl);
    await page.getByLabel('API token').fill(secret);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByText('Tokens E2E workflow', { exact: true }).click();
    await page.getByRole('button', { name: /Publish/i }).waitFor();
    expect(
      await page.getByRole('button', { name: /Pause workflow/i }).count(),
    ).toBe(0);
    expect(forbidden).toEqual([]);
  } finally {
    await context.close();
    await app.close();
  }
});
