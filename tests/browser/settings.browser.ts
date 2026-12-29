import { chromium, type Locator } from 'playwright';
import { expect, it } from 'vitest';
import { openBrowserApp } from './app';
import { parallelDefinition } from '../fixtures/parallel';
import type { DesktopStatus, LibraryMode } from '@interlock/core/desktop';

it('keeps Execution settings drafts independent across a shared revision conflict', async () => {
  const app = await openBrowserApp();
  const browser = await chromium.launch();
  let finishSave!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1360, height: 900 },
    });
    page.setDefaultTimeout(5000);
    await page.goto(app.url + '/workflows');
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByRole('link', { name: 'Execution', exact: true }).click();
    const permissions = page.locator('#default-permissions');
    const concurrency = page.locator('#concurrency');
    const mode = concurrency.getByLabel('Assignment limit mode');
    const limit = concurrency.getByLabel('Concurrent assignments', {
      exact: true,
    });
    const level = permissions.getByLabel('Default agent permissions');
    const savePermissions = permissions.getByRole('button', {
      name: 'Save',
      exact: true,
    });
    const saveLimit = concurrency.getByRole('button', {
      name: 'Save',
      exact: true,
    });
    const keepEditing = async () => {
      await page.getByRole('link', { name: 'Harnesses', exact: true }).click();
      await page.getByRole('button', { name: 'Keep editing' }).click();
    };
    await limit.waitFor();
    expect(await limit.inputValue()).toBe('3');
    expect(await level.inputValue()).toBe('');
    expect(await saveLimit.isDisabled()).toBe(true);
    expect(await savePermissions.isDisabled()).toBe(true);
    await limit.clear();
    expect(await saveLimit.isDisabled()).toBe(true);
    await level.selectOption('standard');
    await mode.selectOption('unlimited');
    expect(await limit.count()).toBe(0);

    const manage = '**/trpc/executors.manage*';
    let saves = 0;
    await page.route(manage, async (route) => {
      saves++;
      await pending;
      await route.continue();
    });
    await saveLimit.click();
    expect(
      await concurrency.getByRole('button', { name: 'Saving…' }).isDisabled(),
    ).toBe(true);
    expect(await mode.isDisabled()).toBe(true);
    await keepEditing();
    finishSave();
    await concurrency.getByText('Concurrent assignment limit saved.').waitFor();
    expect(saves).toBe(1);
    await page.unroute(manage);
    expect(app.engine.executors.settings()).toMatchObject({
      concurrency: null,
    });
    expect(app.engine.executors.settings().defaultPermissions).toBeUndefined();
    expect(await level.inputValue()).toBe('standard');
    await keepEditing();
    await savePermissions.click();
    await permissions.getByText('Default agent permissions saved.').waitFor();

    await page.reload();
    await level.waitFor();
    expect(await level.inputValue()).toBe('standard');
    expect(await mode.inputValue()).toBe('unlimited');
    await mode.selectOption('limited');
    await limit.fill('5');
    await level.selectOption('read-only');
    await savePermissions.click();
    await permissions.getByText('Default agent permissions saved.').waitFor();
    await saveLimit.click();
    await concurrency
      .getByRole('alert')
      .filter({ hasText: 'Reload before saving' })
      .waitFor();
    expect(await limit.inputValue()).toBe('5');
    expect(app.engine.executors.settings()).toMatchObject({
      concurrency: null,
      defaultPermissions: 'read-only',
    });
    await concurrency.getByRole('button', { name: 'Reload settings' }).click();
    await limit.waitFor({ state: 'hidden' });
    await mode.selectOption('limited');
    await limit.fill('5');
    await limit.press('Tab');
    expect(
      await saveLimit.evaluate((button) => document.activeElement === button),
    ).toBe(true);
    await page.keyboard.press('Enter');
    await concurrency.getByText('Concurrent assignment limit saved.').waitFor();
    expect(app.engine.executors.settings()).toMatchObject({
      concurrency: 5,
      defaultPermissions: 'read-only',
    });

    const stall = page.locator('#stall-settings');
    await stall.getByRole('switch', { name: 'Unclaimed stall' }).check();
    await stall
      .getByRole('spinbutton', { name: /^Unclaimed threshold/ })
      .fill('8');
    await stall.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
      .poll(() => app.engine.stalls.settings().policy)
      .toMatchObject({
        unclaimedStallMs: 480000,
      });
    const approval = page.locator('#script-approval');
    await approval
      .getByLabel('Scripts that need approval')
      .selectOption('imports_and_agents');
    await approval.getByRole('button', { name: 'Save', exact: true }).click();
    await approval.getByText('Script approval saved.').waitFor();
    expect(app.engine.scriptApprovals.settings().mode).toBe(
      'imports_and_agents',
    );
  } finally {
    finishSave();
    await browser.close();
    await app.close();
  }
});

it('keeps history retention Save and status refresh separate', async () => {
  const app = await openBrowserApp();
  const browser = await chromium.launch();
  try {
    const workflow = app.engine.create(
      'Review fixture',
      '',
      parallelDefinition(),
    );
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    page.setDefaultTimeout(5000);
    await page.goto(app.url + '/settings/ai?tab=execution');
    const history = page.locator('#history-retention');
    const cleanupMode = history.getByLabel('Automatic cleanup');
    const age = history.getByLabel('Maximum age in days');
    const save = history.getByRole('button', { name: 'Save', exact: true });
    const refresh = history.getByRole('button', { name: 'Refresh status' });
    await cleanupMode.selectOption('enabled');
    expect(await save.isDisabled()).toBe(true);
    await age.fill('90');
    const statusRead = page.waitForResponse('**/trpc/runs.retentionStatus*');
    await save.click();
    await statusRead;
    await history.getByText('Retention settings saved.').waitFor();
    expect(app.engine.retention.settings({}).policy).toEqual({
      maxAgeDays: 90,
    });

    await age.fill('120');
    const statusRoute = '**/trpc/runs.retentionStatus*';
    await page.route(statusRoute, (route) => route.abort());
    await refresh.click();
    const retry = history.getByRole('button', { name: 'Retry status' });
    await retry.waitFor();
    await page.unroute(statusRoute);
    await retry.click();
    await retry.waitFor({ state: 'hidden' });
    expect(await age.inputValue()).toBe('120');
    expect(app.engine.retention.settings({}).policy).toEqual({
      maxAgeDays: 90,
    });

    for (const [path, scope, mode] of [
      ['/runs', 'Library', 'enabled'],
      [`/workflows/${workflow.id}?view=runs`, 'Workflow', 'inherit'],
    ]) {
      await page.goto(app.url + path);
      const settings = page.getByRole('button', { name: 'History settings' });
      await settings.click();
      await page.getByRole('menuitem', { name: 'Retention settings' }).click();
      const dialog = page.getByRole('dialog', {
        name: `${scope} history retention`,
      });
      expect(await dialog.getByLabel('Automatic cleanup').inputValue()).toBe(
        mode,
      );
      expect(
        await dialog
          .getByRole('button', { name: 'Save retention settings' })
          .isDisabled(),
      ).toBe(true);
      await dialog
        .getByRole('button', { name: 'Close', exact: true })
        .last()
        .click();
      await dialog.waitFor({ state: 'hidden' });
      await expect
        .poll(() =>
          settings.evaluate((button) => document.activeElement === button),
        )
        .toBe(true);
    }
  } finally {
    await browser.close();
    await app.close();
  }
});

it.each([1200, 390])(
  'keeps the Settings header in place past the end of Execution at %dpx',
  async (width) => {
    const app = await openBrowserApp();
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height: 640 } });
      page.setDefaultTimeout(4000);
      await page.goto(app.url + '/settings/ai?tab=execution');
      const title = page.getByRole('heading', {
        name: 'Settings',
        exact: true,
      });
      const tabs = page.getByRole('navigation', { name: 'Settings sections' });
      const scriptApproval = page.getByLabel('Scripts that need approval');
      await scriptApproval.waitFor();
      for (const [id, field] of [
        ['default-permissions', page.getByLabel('Default agent permissions')],
        [
          'concurrency',
          page.getByLabel('Concurrent assignments', { exact: true }),
        ],
        [
          'stall-settings',
          page.getByText('Managed idle recovery', { exact: true }),
        ],
        ['history-retention', page.getByText(/^Cleanup permanently deletes/)],
        ['folder-retention', page.getByLabel('Run folders', { exact: true })],
        ['script-approval', scriptApproval],
      ] as const) {
        const card = page.locator('#' + id);
        const save = card.getByRole('button', { name: 'Save', exact: true });
        const insets = await card.evaluate((node) => ({
          right: node.getBoundingClientRect().right,
          padding: parseFloat(getComputedStyle(node).paddingRight),
        }));
        const button = (await save.boundingBox())!;
        const control = (await field.boundingBox())!;
        expect(button.x + button.width).toBeCloseTo(
          insets.right - insets.padding,
        );
        expect(button.y).toBeGreaterThan(control.y + control.height);
      }
      const top = async (element: typeof title) =>
        element.evaluate((node) => node.getBoundingClientRect().top);
      const titleTop = await top(title);
      const tabsTop = await top(tabs);
      expect(await top(scriptApproval)).toBeGreaterThan(640);

      await page.mouse.move(width - 45, 340);
      await page.mouse.wheel(0, 4000);
      await expect
        .poll(() =>
          scriptApproval.evaluate(
            (node) => node.getBoundingClientRect().bottom,
          ),
        )
        .toBeLessThanOrEqual(640);
      await page.mouse.wheel(0, 800);
      // Wheel scroll is dispatched separately from its layout update.
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      if (process.env.INTERLOCK_SETTINGS_EVIDENCE)
        await page.screenshot({
          path: `${process.env.INTERLOCK_SETTINGS_EVIDENCE}/execution-scroll-${width}.png`,
          animations: 'disabled',
        });
      expect(await top(title)).toBe(titleTop);
      expect(await top(tabs)).toBe(tabsTop);
      expect(await top(scriptApproval)).toBeGreaterThan(tabsTop);
    } finally {
      await browser.close();
      await app.close();
    }
  },
);

it.each([1360, 800, 390])(
  'unifies Settings and guards an owned switch at %dpx',
  async (width) => {
    const app = await openBrowserApp();
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height: 860 } });
      page.setDefaultTimeout(4500);
      const button = (name: string) =>
        page.getByRole('button', { name, exact: true });
      const link = (name: string) =>
        page.getByRole('link', { name, exact: true });
      const shot = async (name: string) => {
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(130);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        if (process.env.INTERLOCK_SETTINGS_EVIDENCE)
          await page.screenshot({
            path:
              process.env.INTERLOCK_SETTINGS_EVIDENCE +
              '/' +
              name +
              '-' +
              width +
              '.png',
            animations: 'disabled',
          });
      };
      const settings = async () => {
        if (width <= 600) await button('Menu').click();
        await link('Settings').click();
      };
      await page.goto(app.url + '/workflows');
      await settings();
      await link('Harnesses').waitFor();
      expect(await link('Desktop').count()).toBe(0);
      await shot('web');
      await link('Diagnostics').click();
      await button('Run checks').waitFor();
      await shot('diagnostics');
      await page.addInitScript(() => {
        const status: DesktopStatus = {
          path: '~/.interlock',
          workdir: '/Users/example/dev',
          defaultLocation: true,
        };
        let count = 0,
          picks = 0;
        window.interlockUpdates = {
          getStatus: () =>
            Promise.resolve({
              state: 'idle',
              restartDeferred: false,
              activeRuns: 0,
            }),
          subscribe: () => () => {},
          setUnsaved: () => {},
          restart: async () => {},
          cancelRestart: async () => {},
        };
        let loading = true;
        const firstRead = new Promise<DesktopStatus>((_, reject) => {
          window.addEventListener(
            'fail-settings-read',
            () => {
              loading = false;
              reject(new Error('Preferences unavailable.'));
            },
            { once: true },
          );
        });
        window.interlockSettings = {
          status: () => (loading ? firstRead : Promise.resolve({ ...status })),
          choose: () => {
            picks++;
            if (picks === 1 || picks === 3) return Promise.resolve(null);
            if (count >= 4)
              return Promise.resolve({
                path: '~/.interlock',
                existing: true,
                notice: 'requireToken → off',
              });
            return Promise.resolve({
              path:
                count === 3
                  ? '/Volumes/Archive/Interlock'
                  : '/Volumes/Work/Interlock',
              existing: false,
            });
          },
          action: (name) => {
            if (name === 'dismiss' || name === 'cleanup') delete status.outcome;
            return Promise.resolve({ ...status });
          },
          apply: async (mode: LibraryMode, id: string) => {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            const edit = document.createElement('div');
            edit.setAttribute('aria-modal', 'true');
            edit.append(document.createElement('textarea'));
            document.body.append(edit);
            const unsafe = window.dispatchEvent(
              new CustomEvent('beforeunload', { cancelable: true, detail: id }),
            );
            edit.remove();
            if (unsafe) throw new Error('Unsaved edits were ignored');
            const allowed = window.dispatchEvent(
              new CustomEvent('beforeunload', { cancelable: true, detail: id }),
            );
            if (
              !allowed ||
              (document.querySelector('[aria-modal=true] input') &&
                window.dispatchEvent(
                  new Event('beforeunload', { cancelable: true }),
                ))
            )
              throw new Error('Unexpected restart guard result');
            const path = '/Volumes/Work/Interlock';
            count++;
            if (count === 1)
              status.outcome = {
                kind: 'blocked',
                mode,
                path,
                runs: 2,
                message:
                  'Restarting would interrupt them. Wait for both runs to finish or manage them in Runs.',
              };
            else if (count === 2)
              status.outcome = {
                kind: 'failure',
                mode,
                path,
                message: 'The drive disconnected. Reconnect it and try again.',
              };
            else if (count === 3) {
              status.outcome = {
                kind: 'cleanup',
                mode,
                path: status.path,
                message:
                  'The new library is active. Some original files could not be removed.',
              };
              status.path = path;
              status.defaultLocation = false;
            } else {
              status.path = '/Volumes/Archive/Interlock';
              status.outcome = {
                kind: 'success',
                mode,
                path,
                message: 'Library copied. The original is unchanged.',
              };
            }
            return { ...status };
          },
        };
      });
      await page.goto(app.url + '/workflows');
      await settings();
      const change = button('Change data location');
      await page
        .getByRole('status', { name: 'Loading desktop settings' })
        .waitFor();
      await link('Desktop').waitFor();
      expect(await change.count()).toBe(0);
      await shot('loading');
      await page.evaluate(() =>
        window.dispatchEvent(new Event('fail-settings-read')),
      );
      const error = page
        .getByRole('alert')
        .filter({ hasText: 'Preferences unavailable.' });
      await error.waitFor();
      expect(await error.innerText()).toContain(
        'data location and default working directory',
      );
      expect(await change.count()).toBe(0);
      await link('Desktop').waitFor();
      await shot('read-error');
      await button('Retry').click();
      await change.waitFor();
      await shot('desktop');
      await change.click();
      await change.waitFor();
      expect(await page.getByRole('dialog').count()).toBe(0);
      await change.click();
      const radio = (name: string) => page.getByRole('radio', { name });
      await radio('Copy my library').waitFor();
      expect(await radio('Copy my library').isChecked()).toBe(true);
      await shot('copy');
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Change…' })
        .click();
      expect(await radio('Copy my library').isChecked()).toBe(true);
      await radio('Copy my library').focus();
      await page.keyboard.press('ArrowDown');
      expect(await radio('Move my library').isChecked()).toBe(true);
      await shot('move');
      await page.keyboard.press('ArrowDown');
      expect(await radio('Start empty').isChecked()).toBe(true);
      await shot('empty');
      await page.keyboard.press('Escape');
      await page
        .locator('button[aria-label="Change data location"]:focus')
        .waitFor();
      await change.click();
      await button('Apply and restart').click();
      await button('View active runs').waitFor();
      await shot('active');
      await button('Cancel').click();
      await change.click();
      await radio('Move my library').check();
      await button('Apply and restart').click();
      await button('Retry and restart').waitFor();
      await shot('failed');
      await button('Retry and restart').click();
      await button('Retry cleanup').waitFor();
      await shot('cleanup');
      await button('Dismiss').click();
      await change.click();
      await button('Apply and restart').click();
      await button('Dismiss notification').waitFor();
      await shot('success');
      await button('Dismiss notification').click();
      await change.click();
      await page.getByText(/requireToken → off/).waitFor();
      expect(await page.getByRole('radio').count()).toBe(0);
      await shot('reopen');
      await button('Cancel').click();
    } finally {
      await browser.close();
      await app.close();
    }
  },
);

it('replaces a navigation discard with the desktop quit choice and preserves the draft', async () => {
  const app = await openBrowserApp();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 820 },
    });
    await page.addInitScript(() => {
      window.interlockUpdates = {
        getStatus: () => Promise.resolve({ state: 'idle', activeRuns: 0 }),
        subscribe: () => () => {},
        restart: async () => {},
        cancelRestart: async () => {},
        setUnsaved: () => {},
      };
      window.interlockQuit = {
        subscribe(request, reset) {
          const onRequest = (event: Event) => {
            const phase: unknown =
              event instanceof CustomEvent ? event.detail : undefined;
            if (phase === 'inspect' || phase === 'confirm')
              request('attempt', phase);
          };
          const onReset = () => reset('attempt');
          window.addEventListener('fixture-quit', onRequest);
          window.addEventListener('fixture-quit-reset', onReset);
          return () => {
            window.removeEventListener('fixture-quit', onRequest);
            window.removeEventListener('fixture-quit-reset', onReset);
          };
        },
        answer(_id, phase, decision) {
          document.documentElement.dataset.quitAnswer = phase + ':' + decision;
        },
        closePermitted: () => false,
      };
    });
    const request = (phase: 'inspect' | 'confirm') =>
      page.evaluate((detail) => {
        window.dispatchEvent(new CustomEvent('fixture-quit', { detail }));
      }, phase);
    const answer = (value: string) =>
      expect
        .poll(() => page.locator('html').getAttribute('data-quit-answer'))
        .toBe(value);
    const focused = (control: Locator) =>
      expect
        .poll(() =>
          control.evaluate((element) => element === document.activeElement),
        )
        .toBe(true);
    const quitDialog = page.getByRole('dialog', {
      name: 'Discard unsaved changes?',
    });
    const link = (name: string) =>
      page.getByRole('link', { name, exact: true });
    await page.goto(app.url + '/workflows');
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await link('Settings').click();
    await link('Execution').click();
    const limit = page.getByLabel('Concurrent assignments', { exact: true });
    const save = page
      .locator('#concurrency')
      .getByRole('button', { name: 'Save', exact: true });
    await limit.waitFor();
    const baseline = await limit.inputValue();
    await request('inspect');
    await answer('inspect:clean');

    await limit.fill('5');
    await link('Harnesses').click();
    await quitDialog.getByRole('button', { name: 'Discard changes' }).waitFor();
    await request('inspect');
    await answer('inspect:dirty');
    await request('confirm');
    await quitDialog
      .getByRole('button', { name: 'Discard and quit' })
      .waitFor();
    expect(await quitDialog.count()).toBe(1);
    await focused(quitDialog.getByRole('button', { name: 'Keep editing' }));
    await page.keyboard.press('Tab');
    await focused(quitDialog.getByRole('button', { name: 'Discard and quit' }));
    await page.mouse.click(2, 2);
    await quitDialog.waitFor();
    await page.keyboard.press('Escape');
    await answer('confirm:cancel');
    expect(await limit.inputValue()).toBe('5');
    await focused(limit);
    await link('Harnesses').click();
    await quitDialog.getByRole('button', { name: 'Discard changes' }).waitFor();
    await quitDialog.getByRole('button', { name: 'Keep editing' }).click();

    await page.route(
      '**/trpc/executors.manage*',
      async (route) => {
        await request('inspect');
        await answer('inspect:blocked');
        await route.abort();
      },
      { times: 1 },
    );
    await save.click();
    await expect.poll(() => save.isEnabled()).toBe(true);
    await request('inspect');
    await answer('inspect:dirty');
    await request('confirm');
    await quitDialog.getByRole('button', { name: 'Close dialog' }).click();
    await answer('confirm:cancel');
    expect(await limit.inputValue()).toBe('5');
    await limit.fill(baseline);
    await expect.poll(() => save.isDisabled()).toBe(true);
    await expect
      .poll(async () => {
        await request('inspect');
        return page.locator('html').getAttribute('data-quit-answer');
      })
      .toBe('inspect:clean');
    await limit.fill('6');
    await save.click();
    await page.getByText('Concurrent assignment limit saved.').waitFor();
    await request('inspect');
    await answer('inspect:clean');

    await link('Agent presets').click();
    await page.getByRole('button', { name: 'New preset' }).click();
    const preset = page.getByRole('dialog', { name: 'New preset' });
    const name = preset.getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('Fixture preset');
    await preset.getByRole('button', { name: 'Close dialog' }).click();
    await quitDialog.getByRole('button', { name: 'Discard changes' }).waitFor();
    await request('inspect');
    await answer('inspect:dirty');
    await request('confirm');
    await quitDialog
      .getByRole('button', { name: 'Discard and quit' })
      .waitFor();
    expect(await quitDialog.count()).toBe(1);
    await quitDialog.getByRole('button', { name: 'Discard and quit' }).click();
    await answer('confirm:discard');
    expect(
      await page.evaluate(() =>
        window.dispatchEvent(
          new CustomEvent('beforeunload', {
            cancelable: true,
            detail: 'quit:attempt',
          }),
        ),
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() =>
        window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      ),
    ).toBe(false);
    await page.evaluate(() =>
      window.dispatchEvent(new Event('fixture-quit-reset')),
    );
    await quitDialog.waitFor({ state: 'hidden' });
    expect(await name.inputValue()).toBe('Fixture preset');
    await preset.getByRole('button', { name: 'Close dialog' }).click();
    await quitDialog.getByRole('button', { name: 'Discard changes' }).waitFor();
  } finally {
    await browser.close();
    await app.close();
  }
});
