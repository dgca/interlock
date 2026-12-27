import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankDefinition } from '@interlock/core';
import { resolveDataPaths } from '@interlock/core/dataPaths';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { developmentConnection } from '../../packages/server/src/connection';
import { startServer } from '../../packages/server/src/start';
import { paths } from '../../packages/ui/src/routes/paths';

const publicUrl = 'https://interlock-runner-e2e.example.test';
let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
});

async function startFixture(options: { publicUrl?: string } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'interlock-runner-ui-e2e-'));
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
    'Runner UI E2E workflow',
    '',
    blankDefinition(),
  );
  handle.engine.publish(workflow.id);
  return {
    internalUrl,
    engine: handle.engine,
    token: handle.connection.token,
    async close() {
      await handle.stop();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

async function requestPair(
  baseUrl: string,
  body: {
    name: string;
    clientId: string;
    root: string;
    harnesses: Array<'claude-code' | 'codex' | 'pi'>;
    defaultHarness?: 'claude-code' | 'codex' | 'pi';
  },
) {
  const response = await fetch(`${baseUrl}/runners/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(201);
  return (await response.json()) as {
    pairId: string;
    pairSecret: string;
    code: string;
    expiresAt: string;
  };
}

it.each([1440, 390])(
  'hosted admin approves pending runner, sees Offline profile, brings it Online, and edits defaults at %dpx',
  async (width) => {
    const app = await startFixture({ publicUrl });
    if (!app.token) throw new Error('Missing hosted API token');
    const context = await browser.newContext({
      viewport: { width, height: 950 },
    });
    const evidence = process.env.INTERLOCK_UI_EVIDENCE_DIR;
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(8000);

      await page.goto(app.internalUrl);
      await page.getByLabel('API token').fill(app.token);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByText('Runner UI E2E workflow', { exact: true }).waitFor();

      await page.goto(`${app.internalUrl}${paths.harnesses}`);
      await page
        .getByText('No integrations configured', { exact: true })
        .waitFor();

      // Remote runner requests pairing while the admin is on AI Settings -> Harnesses.
      const pair = await requestPair(app.internalUrl, {
        name: 'Studio Laptop',
        clientId: 'runner-e2e-laptop',
        root: '/Users/dev/repos',
        harnesses: ['claude-code', 'codex'],
        defaultHarness: 'claude-code',
      });

      await page
        .getByRole('heading', { name: 'Pending runner pairings', exact: true })
        .waitFor();
      await page.getByText('Studio Laptop', { exact: true }).waitFor();
      await page.getByText(pair.code, { exact: true }).waitFor();
      await page.getByText('/Users/dev/repos', { exact: true }).waitFor();
      await page.getByText('Claude Code', { exact: true }).first().waitFor();
      await page.getByText('Codex', { exact: true }).first().waitFor();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `runner-pending-${width}.png`),
          animations: 'disabled',
        });
      }

      // Admin selects Codex and approves the pending pairing request.
      await page
        .getByLabel('Default harness for Studio Laptop')
        .selectOption('codex');
      await page.getByRole('button', { name: 'Approve', exact: true }).click();

      await page
        .getByRole('heading', { name: 'Pending runner pairings', exact: true })
        .waitFor({ state: 'hidden' });

      const row = page.getByRole('row', { name: /Studio Laptop/ });
      await row.waitFor();
      await row.getByText('Offline', { exact: true }).waitFor();
      await row.getByText('Run folders on engine host only').waitFor();
      await row.getByText('Claude Code', { exact: true }).waitFor();
      await row.getByText('Codex', { exact: true }).waitFor();
      await row.getByText('/Users/dev/repos', { exact: true }).waitFor();
      await page.getByText(/Runner is offline\. Start it with/).waitFor();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `runner-offline-${width}.png`),
          animations: 'disabled',
        });
      }

      // Runner collects its paired H3 execute token and polls the pull-launcher endpoint.
      const pollPairResponse = await fetch(
        `${app.internalUrl}/runners/pair/${encodeURIComponent(pair.pairId)}/poll`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pairSecret: pair.pairSecret }),
        },
      );
      expect(pollPairResponse.status).toBe(200);
      const paired = (await pollPairResponse.json()) as {
        status: string;
        profileId: string;
        token: string;
      };
      expect(paired.status).toBe('approved');
      expect(paired.token).toMatch(/^ilk_/);

      const launcherPoll = await fetch(
        `${app.internalUrl}/api/launchers/${encodeURIComponent(paired.profileId)}/poll`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${paired.token}`,
          },
          body: JSON.stringify({
            clientId: 'runner-e2e-laptop',
            waitMs: 50,
            limit: 1,
            capabilities: {
              runFolders: 1,
              harnesses: ['claude-code', 'codex'],
              root: '/Users/dev/repos',
            },
          }),
        },
      );
      expect(launcherPoll.status).toBe(200);

      // Refresh to observe the Online badge and inspect Advanced settings.
      await page.reload();
      const onlineRow = page.getByRole('row', { name: /Studio Laptop/ });
      await onlineRow.waitFor();
      await onlineRow.getByText('Online', { exact: true }).waitFor();
      await onlineRow.getByText('Shared run folders supported').waitFor();

      await page
        .getByRole('button', { name: 'Advanced settings for Studio Laptop' })
        .click();
      const defaultHarness = page.getByLabel('Default harness');
      await defaultHarness.waitFor();
      expect(await defaultHarness.inputValue()).toBe('codex');
      await page
        .getByRole('link', { name: 'Manage access tokens', exact: true })
        .waitFor();
      expect(
        await page
          .getByRole('link', { name: 'Edit integration', exact: true })
          .count(),
      ).toBe(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (evidence) {
        await page.screenshot({
          path: join(evidence, `runner-online-${width}.png`),
          animations: 'disabled',
        });
      }
    } finally {
      await context.close();
      await app.close();
    }
  },
);

it('hosted non-admin operate session visits AI Settings -> Harnesses with zero 403 errors', async () => {
  const app = await startFixture({ publicUrl });
  const { secret } = app.engine.tokens.create({
    name: 'ops-viewer',
    scope: 'operate',
  });
  // Create a pending runner pairing on the server to ensure operate sessions never fetch or display it.
  await requestPair(app.internalUrl, {
    name: 'Pending Workstation',
    clientId: 'runner-e2e-nonadmin',
    root: '/Users/dev/repos',
    harnesses: ['codex'],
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
    await page.getByText('Runner UI E2E workflow', { exact: true }).waitFor();

    await page.goto(`${app.internalUrl}${paths.harnesses}`);
    await page
      .getByText('No integrations configured', { exact: true })
      .waitFor();
    expect(
      await page
        .getByRole('heading', { name: 'Pending runner pairings' })
        .count(),
    ).toBe(0);
    expect(forbidden).toEqual([]);
  } finally {
    await context.close();
    await app.close();
  }
});

it('local mode with no pending runners opens AI Settings -> Harnesses without pending pairing UI', async () => {
  const app = await startFixture();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);

    await page.goto(`${app.internalUrl}${paths.harnesses}`);
    await page.getByRole('button', { name: 'Check installations' }).waitFor();
    await page.getByText('Claude Code', { exact: true }).waitFor();
    expect(
      await page
        .getByRole('heading', { name: 'Pending runner pairings' })
        .count(),
    ).toBe(0);
  } finally {
    await context.close();
    await app.close();
  }
});
