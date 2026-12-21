import { chromium, type Browser, type Locator } from 'playwright';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { openBrowserApp } from './app';
import { paths } from '../../packages/ui/src/routes/paths';

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
});

async function fixture(width: number) {
  const app = await openBrowserApp();
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(3500);
  const executors = app.engine.executors;
  executors.saveSettings({
    expectedRevision: 0,
    defaultPermissions: 'full-access',
    concurrency: 3,
  });
  for (const harness of ['codex', 'claude-code'] as const) {
    executors.saveProfile({
      id: harness,
      harness,
      name: harness,
      enabled: true,
      expectedRevision: 0,
    });
  }
  const id = 'sdlc-trial-codex';
  executors.saveProfile({
    id,
    harness: 'codex',
    name: 'SDLC trial · GPT-6.1 Sol',
    enabled: true,
    expectedRevision: 0,
    model: 'gpt-6.1-sol',
    effort: 'medium',
  });
  const list = executors.listProfiles.bind(executors);
  vi.spyOn(executors, 'listProfiles').mockImplementation(async () =>
    (await list()).map((p) => ({
      ...p,
      detection: { status: 'detected' as const, command: '/test/' + p.harness },
    })),
  );
  const discovery = vi.spyOn(executors, 'models').mockResolvedValue({
    status: 'ready',
    truncated: false,
    models: [
      {
        id: 'gpt-6.1-sol',
        name: 'GPT-6.1 Sol',
        effortLevels: ['low', 'medium', 'high'],
      },
      {
        id: 'compatible',
        name: 'Compatible',
        effortLevels: ['medium', 'high'],
      },
      { id: 'limited', name: 'Limited', effortLevels: ['low'] },
      { id: 'plain', name: 'Basic' },
    ],
  });
  const saved = () => executors.profiles().find((p) => p.id === id)!;
  const close = async () => {
    await page.close();
    await app.close();
  };
  const control = (field: string) =>
    page.getByRole('button', {
      name: new RegExp('^' + field + ' for SDLC trial'),
    });
  const item = (name: string) =>
    page.getByRole('menuitem', { name: new RegExp('^' + name) });
  const ready = async () => {
    await page.goto(app.url + paths.harnesses);
    await control('Model').waitFor();
  };
  return { page, control, item, discovery, ready, close, saved };
}

const focused = (locator: Locator) =>
  locator.evaluate((el) => el === document.activeElement);

it('saves quick choices independently, keeping only compatible effort and explicit permission overrides', async () => {
  const { page, control, item, ready, saved, close } = await fixture(1440);
  try {
    await ready();
    const effort = control('Effort'),
      model = control('Model'),
      permissions = control('Permissions');
    await effort.focus();
    const start = saved().revision;
    const menu = page.getByRole('menu');
    const openEffort = async () => {
      await effort.press('Enter');
      await page.locator('[role=menu]:focus-within').waitFor();
      await page.keyboard.press('ArrowDown');
      await expect.poll(() => focused(item('Default'))).toBe(true);
    };
    await openEffort();
    expect(
      await page.locator('[role=menuitem][aria-current=true]').innerText(),
    ).toContain('Medium');
    expect(saved().revision).toBe(start);
    await page.keyboard.press('Escape');
    await expect.poll(() => focused(effort)).toBe(true);
    await menu.waitFor({ state: 'hidden' });
    await openEffort();
    for (const level of ['Low', 'Medium', 'High']) {
      await page.keyboard.press('ArrowDown');
      await expect.poll(() => focused(item(level))).toBe(true);
    }
    expect(saved().revision).toBe(start);
    await page.keyboard.press('Enter');
    await expect.poll(() => saved().effort).toBe('high');
    expect(saved().model).toBe('gpt-6.1-sol');
    await model.click();
    await item('Compatible').click();
    await expect.poll(() => saved().model).toBe('compatible');
    expect(saved().effort).toBe('high');
    await model.click();
    await item('Limited').click();
    await expect.poll(() => saved().model).toBe('limited');
    expect(saved().effort).toBeUndefined();
    expect(saved().revision).toBe(start + 3);
    await effort.click();
    expect(await item('High').count()).toBe(0);
    await item('Low').click();
    await expect.poll(() => saved().effort).toBe('low');
    await model.click();
    await item('Use CLI default').click();
    await expect.poll(() => effort.count()).toBe(0);
    expect(saved().model).toBeUndefined();
    expect(saved().effort).toBeUndefined();
    await permissions.click();
    await item('Full access').click();
    await expect.poll(() => permissions.innerText()).toContain('Override');
    expect(saved().permissions).toBe('full-access');
    await permissions.click();
    await item('Use default').click();
    await expect.poll(() => permissions.innerText()).toContain('Inherited');
    expect(saved().permissions).toBeUndefined();
  } finally {
    await close();
  }
});

it('reaches manual entry after failed discovery and discards dismissed drafts on a phone', async () => {
  const { page, control, item, discovery, ready, saved, close } =
    await fixture(390);
  try {
    discovery.mockResolvedValue({
      status: 'unavailable',
      truncated: false,
      message: 'Offline',
      models: [],
    });
    await ready();
    const model = control('Model'),
      gear = control('Advanced settings');
    await model.click();
    await item('Refresh').click();
    await expect.poll(() => discovery.mock.calls.length).toBe(2);
    await item('Enter model ID').click();
    const input = page.getByLabel('Custom model ID');
    await expect.poll(() => focused(input)).toBe(true);
    expect(await input.inputValue()).toBe(saved().model);
    await input.fill('discard');
    await input.press('Escape');
    await expect.poll(() => focused(model)).toBe(true);
    await gear.click();
    expect(await input.inputValue()).toBe(saved().model);
    await input.fill('discard-outside');
    await page.mouse.click(2, 2);
    await input.waitFor({ state: 'hidden' });
    await gear.click();
    expect(await input.inputValue()).toBe(saved().model);
    await input.fill('manual-model');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => saved().model).toBe('manual-model');
    expect(saved().effort).toBeUndefined();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  } finally {
    await close();
  }
});

it('blocks further edits until an unconfirmed write has been checked', async () => {
  const { page, control, item, ready, saved, close } = await fixture(320);
  try {
    await ready();
    const previous = saved();
    const permission = control('Permissions');
    await page.route(
      (url) => url.pathname === '/trpc/executors.manage',
      (route) => route.abort(),
      {
        times: 1,
      },
    );
    await permission.click();
    await item('Standard').click();
    const check = page.getByRole('button', {
      name: 'Check saved configuration',
    });
    await check.waitFor();
    expect(await permission.isDisabled()).toBe(true);
    expect(await control('Model').isDisabled()).toBe(true);
    expect(saved()).toEqual(previous);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await check.click();
    await check.waitFor({ state: 'hidden' });
    await permission.click();
    await item('Standard').click();
    await expect.poll(() => saved().permissions).toBe('standard');
    expect(saved().revision).toBe(previous.revision + 1);
  } finally {
    await close();
  }
});

it('offers manual entry for a truncated catalog and refreshes without saving', async () => {
  const { page, control, item, discovery, ready, saved, close } =
    await fixture(390);
  try {
    discovery.mockResolvedValueOnce({
      status: 'ready',
      truncated: true,
      models: [{ id: 'partial', name: 'Partial' }],
    });
    await ready();
    const previous = saved();
    await control('Model').click();
    await item('Partial').waitFor();
    await item('Enter model ID').waitFor();
    await item('Refresh').click();
    await item('Compatible').waitFor();
    expect(await item('Enter model ID').count()).toBe(0);
    await page.keyboard.press('Escape');
    expect(saved()).toEqual(previous);
  } finally {
    await close();
  }
});

it('keeps the last choice reachable in a long catalog on a short screen', async () => {
  const { page, control, discovery, ready, saved, close } = await fixture(320);
  try {
    await page.setViewportSize({ width: 320, height: 480 });
    discovery.mockResolvedValue({
      status: 'ready',
      truncated: false,
      models: Array.from({ length: 100 }, (_, i) => ({
        id: 'model-' + i,
        name: 'Model ' + i,
      })),
    });
    await ready();
    await control('Model').evaluate((el) =>
      el.scrollIntoView({ block: 'center' }),
    );
    await control('Model').click();
    const last = page.getByRole('menuitem', { name: 'Model 99', exact: true });
    await last.waitFor();
    await expect
      .poll(async () => {
        const popup = await page.getByRole('menu').boundingBox();
        return !!popup && popup.y >= 0 && popup.y + popup.height <= 480;
      })
      .toBe(true);
    await last.scrollIntoViewIfNeeded();
    const box = (await last.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(480);
    await last.click();
    await expect.poll(() => saved().model).toBe('model-99');
  } finally {
    await close();
  }
});
