import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { openBrowserApp } from './app';
import type { DesktopStatus, LibraryMode } from '@interlock/core/desktop';

it.each([1200, 390])(
  'keeps the Settings header in place past the end of Execution at %dpx',
  async (width) => {
    const app = await openBrowserApp();
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height: 640 } });
      await page.goto(app.url + '/settings/ai?tab=execution');
      const title = page.getByRole('heading', {
        name: 'Settings',
        exact: true,
      });
      const tabs = page.getByRole('navigation', { name: 'Settings sections' });
      const scriptApproval = page.getByLabel('Scripts that need approval');
      await scriptApproval.waitFor();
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
