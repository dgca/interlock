import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankDefinition } from '@interlock/core';
import { resolveDataPaths } from '@interlock/core/dataPaths';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { developmentConnection } from '../../packages/server/src/connection';
import { startServer } from '../../packages/server/src/start';

const publicUrl = 'https://interlock-hosted-e2e.example.test';
let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
});

async function startFixture(options: { publicUrl?: string } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'interlock-hosted-e2e-'));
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
    'Hosted SSE fixture',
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
  'signs in, receives live SSE updates, shows hosted Connect dialog, and signs out at %dpx',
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

      // Seed a legacy localStorage token and pass ?token= in the URL to verify hosted hygiene.
      await page.addInitScript(() => {
        localStorage.setItem('interlock-api-token', 'stale-local-token');
      });
      await page.goto(`${app.internalUrl}/?token=${app.token}`);

      // Hosted mode shows the sign-in screen, strips ?token=, and clears localStorage.
      await page.getByRole('heading', { name: 'Interlock' }).waitFor();
      await page.getByLabel('API token').waitFor();
      expect(page.url()).not.toContain('token=');
      expect(
        await page.evaluate(() => localStorage.getItem('interlock-api-token')),
      ).toBeNull();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `sign-in-${width}.png`),
          animations: 'disabled',
        });
      }

      // Invalid token shows an inline error and stays on the sign-in screen.
      await page.getByLabel('API token').fill('wrong-token');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page
        .getByRole('alert')
        .filter({ hasText: 'Invalid API token.' })
        .waitFor();
      expect(await page.getByLabel('API token').inputValue()).toBe(
        'wrong-token',
      );
      if (evidence) {
        await page.screenshot({
          path: join(evidence, `sign-in-error-${width}.png`),
          animations: 'disabled',
        });
      }

      // Valid token signs in via HttpOnly session cookie and loads the workspace.
      const eventsStream = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/events',
      );
      await page.getByLabel('API token').fill(app.token);
      await page.getByRole('button', { name: 'Sign in' }).click();
      const eventsResponse = await eventsStream;
      expect(eventsResponse.status()).toBe(200);
      expect(new URL(eventsResponse.url()).search).toBe('');
      await page.getByText('Hosted SSE fixture', { exact: true }).waitFor();
      const signOutButton = page.getByRole('button', { name: 'Sign out' });
      if (width === 390)
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await signOutButton.waitFor();
      expect(
        await page.evaluate(() => localStorage.getItem('interlock-api-token')),
      ).toBeNull();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `signed-in-${width}.png`),
          animations: 'disabled',
        });
      }

      // Live updates arrive over the cookie-authenticated /events SSE stream without reload.
      await page.getByRole('link', { name: /^Runs\b/ }).click();
      await page.getByRole('heading', { name: 'Runs' }).waitFor();
      app.engine.startSummary(app.workflowId, {}, undefined, 1, undefined, {
        title: 'Live SSE run',
      });
      await page
        .getByText('Live SSE run', { exact: true })
        .waitFor({ timeout: 5000 });

      // Hosted Connect dialog shows placeholder token and hides local stdio options.
      if (width === 390)
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await page.getByRole('button', { name: 'Connect with MCP' }).click();
      const dialog = page.getByRole('dialog', { name: 'Connect with MCP' });
      await dialog.getByText(`${publicUrl}/mcp`, { exact: true }).waitFor();
      const dialogText = (await dialog.textContent()) ?? '';
      expect(dialogText).toContain('Bearer <YOUR_INTERLOCK_API_TOKEN>');
      expect(dialogText).not.toContain(app.token);
      expect(
        await dialog.getByText('Legacy stdio', { exact: true }).count(),
      ).toBe(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `connect-hosted-${width}.png`),
          animations: 'disabled',
        });
      }

      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });

      // Sign out returns to the sign-in screen and stays signed out across reload.
      if (width === 390)
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await signOutButton.click();
      await page.getByLabel('API token').waitFor();
      await page.reload();
      await page.getByLabel('API token').waitFor();
    } finally {
      await context.close();
      await app.close();
    }
  },
);

it('opens local mode directly without sign-in or a Sign out button', async () => {
  const app = await startFixture();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(app.internalUrl);
    await page.getByText('Hosted SSE fixture', { exact: true }).waitFor();
    expect(await page.getByRole('button', { name: 'Sign out' }).count()).toBe(
      0,
    );
    expect(await page.getByLabel('API token').count()).toBe(0);
  } finally {
    await context.close();
    await app.close();
  }
});
