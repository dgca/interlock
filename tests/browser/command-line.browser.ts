import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import type { CliReview } from '@interlock/core/desktop';
import { openBrowserApp } from './app';

it.each([1360, 800, 390])(
  'reviews the desktop CLI through Settings at %dpx',
  async (width) => {
    const app = await openBrowserApp();
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({
        viewport: { width, height: 820 },
        colorScheme: width === 800 ? 'light' : 'dark',
      });
      await context.addInitScript(() => {
        const state = () =>
          (localStorage.getItem('state') || 'absent') as CliReview['state'];
        const target = '/usr/local/bin/interlock';
        const launcher =
          '/Applications/Interlock.app/Contents/Resources/bin/interlock';
        const alt =
          '/Users/example/.local/share/fnm/node-versions/v24.10.0/installation/bin/interlock';
        const review = (): CliReview => ({
          id: 'review',
          target,
          launcher,
          state: state(),
          entry: 'symbolic link',
          destination:
            state() === 'broken'
              ? '/Volumes/Development Applications/Interlock.app/Contents/Resources/bin/interlock'
              : state() === 'conflict'
                ? alt
                : undefined,
          path: {
            missing: localStorage.missing === 'yes',
            first: alt,
            predicted: alt,
          },
        });
        const status = () =>
          Promise.resolve({
            path: '~/.interlock',
            workdir: '/Users/example/dev',
            defaultLocation: true,
          });
        window.interlockSettings = {
          status,
          cliStatus: () => Promise.resolve(review()),
          action: (name) => {
            if (name === 'cli') window.open('/desktop/cli.html');
            return status();
          },
          choose: () => Promise.resolve(null),
          apply: () => Promise.reject(new Error('unavailable')),
        };
        window.interlockCli = {
          inspect: async () => {
            if (localStorage.failRead) {
              delete localStorage.failRead;
              throw new Error('Permission denied.');
            }
            if (localStorage.waitRead)
              await new Promise((resolve) =>
                window.addEventListener('finish-read', resolve, { once: true }),
              );
            return review();
          },
          apply: async (_, action) => {
            if (localStorage.waitWrite) {
              localStorage.calls = String(Number(localStorage.calls || 0) + 1);
              await new Promise((resolve) =>
                window.addEventListener('finish-write', resolve, {
                  once: true,
                }),
              );
            }
            if (localStorage.fail) {
              const message = localStorage.getItem('fail')!;
              delete localStorage.fail;
              return Promise.reject(new Error(message));
            }
            localStorage.state = action === 'remove' ? 'absent' : 'installed';
            return Promise.resolve(
              action === 'remove'
                ? 'Removed the app link.'
                : action === 'repair'
                  ? 'Repaired the app link.'
                  : 'Installed the app link.',
            );
          },
          close: () => setTimeout(() => window.close(), 60),
        };
      });
      const page = await context.newPage();
      page.setDefaultTimeout(3000);
      await page.goto(app.url + '/workflows');
      if (width <= 600)
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await page.getByRole('link', { name: 'Settings', exact: true }).click();
      const open = page.getByRole('button', { name: 'Install CLI…' });
      await open.waitFor();
      await open.scrollIntoViewIfNeeded();
      const evidence = process.env.INTERLOCK_SETTINGS_EVIDENCE;
      if (evidence)
        await page.screenshot({ path: evidence + '/row-' + width + '.png' });
      const child = page.waitForEvent('popup');
      await open.click();
      const dialog = await child;
      dialog.setDefaultTimeout(3000);
      await dialog.setViewportSize({
        width: Math.min(width, 660),
        height: width === 390 ? 740 : 680,
      });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const shot = async (name: string) => {
        await dialog.evaluate(() => document.fonts.ready);
        await dialog.waitForTimeout(160);
        expect(
          await dialog.evaluate(() =>
            [
              document.documentElement,
              ...document.querySelectorAll(
                '[data-modal-body], [data-modal-footer]',
              ),
            ].every((el) => el.scrollWidth <= el.clientWidth + 1),
          ),
        ).toBe(true);
        if (evidence)
          await dialog.screenshot({
            path: evidence + '/' + name + '-' + width + '.png',
            animations: 'disabled',
          });
      };
      await button('Install alongside').waitFor();
      await shot('absent');
      await dialog.keyboard.press('Tab');
      await dialog.keyboard.press('Shift+Tab');
      expect(
        await dialog.evaluate(
          () => !!document.activeElement?.closest('[role=dialog]'),
        ),
      ).toBe(true);
      for (const feedback of [
        'Authorization cancelled.',
        'Authorization denied.',
      ]) {
        await dialog.evaluate((value) => {
          localStorage.fail = value;
        }, feedback);
        await button('Install alongside').click();
        await dialog
          .getByRole('alert')
          .getByText(feedback, { exact: false })
          .first()
          .waitFor();
        await shot(feedback.includes('denied') ? 'denied' : 'cancelled');
        await button('Retry').click();
      }
      await dialog.evaluate(() => {
        localStorage.failRead = '1';
        localStorage.waitWrite = '1';
      });
      await button('Install alongside').click();
      await dialog.getByText('Updating the link…').waitFor();
      for (const label of ['Cancel', 'Close dialog', 'Install alongside'])
        expect(await button(label).isDisabled()).toBe(true);
      await dialog.keyboard.press('Escape');
      await dialog.keyboard.press('Enter');
      await shot('busy');
      expect(
        await dialog.evaluate(() => {
          delete localStorage.waitWrite;
          window.dispatchEvent(new Event('finish-write'));
          return localStorage.getItem('calls');
        }),
      ).toBe('1');
      await dialog.getByText('Installed the app link.').waitFor();
      expect(await dialog.getByText(/Create a link/).count()).toBe(0);
      await shot('stale');
      await button('Retry').click();
      await button('Remove link…').waitFor();
      await shot('installed');
      await dialog.evaluate(() => {
        localStorage.missing = 'yes';
        localStorage.waitRead = '1';
      });
      await button('Check again').click();
      await dialog
        .getByRole('status', { name: 'Checking command line' })
        .waitFor();
      await shot('loading');
      await dialog.evaluate(() => {
        delete localStorage.waitRead;
        window.dispatchEvent(new Event('finish-read'));
      });
      await dialog.getByText(/login PATH is missing/).waitFor();
      await shot('missing');
      await dialog.evaluate(() => {
        localStorage.state = 'broken';
      });
      await button('Check again').click();
      await button('Repair').waitFor();
      await shot('broken');
      await button('Repair').press('Enter');
      await button('Remove link…').press('Space');
      await button('Remove link').waitFor();
      await shot('confirm');
      expect(
        await button('Cancel').evaluate((el) => document.activeElement === el),
      ).toBe(true);
      await dialog.keyboard.press('Escape');
      await button('Remove link…').waitFor();
      expect(
        await button('Remove link…').evaluate(
          (el) => document.activeElement === el,
        ),
      ).toBe(true);
      await button('Remove link…').click();
      await button('Remove link').click();
      await button('Install alongside').waitFor();
      await Promise.all([
        dialog.waitForEvent('close'),
        dialog.keyboard.press('Escape'),
      ]);
      await page.bringToFront();
      await page.evaluate(() => {
        localStorage.state = 'broken';
        window.dispatchEvent(new Event('focus'));
      });
      const reopen = page.waitForEvent('popup');
      await page.getByRole('button', { name: 'Repair…' }).click();
      const repair = await reopen;
      await repair.getByRole('button', { name: 'Remove link…' }).click();
      await repair
        .getByRole('button', { name: 'Remove link', exact: true })
        .click();
      await repair.getByText('Removed the app link.').waitFor();
      await repair.close();
      await page.evaluate(() => {
        localStorage.state = 'conflict';
        window.dispatchEvent(new Event('focus'));
      });
      const conflict = page.waitForEvent('popup');
      await page.getByRole('button', { name: 'Review…' }).click();
      const other = await conflict;
      await other.setViewportSize({ width: Math.min(width, 660), height: 580 });
      await other.getByRole('button', { name: 'Check again' }).waitFor();
      expect(
        await other
          .getByRole('button', { name: /Remove|Repair|Install/ })
          .count(),
      ).toBe(0);
      if (evidence)
        await other.screenshot({
          path: evidence + '/conflict-' + width + '.png',
          animations: 'disabled',
        });
      await other.evaluate(() => {
        localStorage.state = 'absent';
      });
      await other.getByRole('button', { name: 'Check again' }).click();
      await other.getByRole('button', { name: 'Install alongside' }).waitFor();
    } finally {
      await browser.close();
      await app.close();
    }
  },
);
