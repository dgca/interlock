import { blankDefinition } from '@interlock/core';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { openBrowserApp } from './app';

it('keeps desktop updates available until restart and protects unsaved edits', async () => {
  const app = await openBrowserApp();
  const browser = await chromium.launch();
  try {
    const { id } = app.engine.create('Review plan', '', blankDefinition());
    const page = await browser.newPage({
      viewport: { width: 800, height: 600 },
    });
    page.setDefaultTimeout(4000);
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const ready = button('Update ready');
    const panel = page.getByRole('dialog', {
      name: 'Interlock 0.4.0 is ready',
    });
    const go = () => page.goto(app.url + '/workflows/' + id);

    await go();
    await button('Save draft').waitFor();
    expect(await ready.count()).toBe(0);

    await page.addInitScript(() => {
      const status: DesktopUpdateStatus = {
        state: 'downloaded',
        version: '0.4.0',
        activeRuns: 2,
        releaseNotes: '<strong>Plain text only</strong>',
      };
      let push: (next: DesktopUpdateStatus) => void;
      window.interlockUpdates = {
        getStatus: () => Promise.resolve({ ...status }),
        subscribe(listener) {
          push = listener;
          return () => {};
        },
        setUnsaved(value) {
          document.body.dataset.unsaved = String(value);
        },
        restart() {
          if (!status.activeRuns) status.state = 'idle';
          else status.restartDeferred = true;
          push({ ...status });
          return Promise.resolve();
        },
        cancelRestart() {
          status.restartDeferred = false;
          status.activeRuns = 0;
          push({ ...status });
          return Promise.resolve();
        },
      };
    });
    await go();
    await ready.waitFor();
    expect(
      await ready.evaluate((el) => el.getBoundingClientRect().bottom),
    ).toBeLessThanOrEqual(600);
    await ready.click();
    await button('Later').click();
    await panel.waitFor({ state: 'hidden' });
    await ready.focus();
    await page.keyboard.press('Enter');
    await panel.getByText('What’s new').click();
    await panel.getByText('<strong>Plain text only</strong>').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('button[aria-label="Update ready"]:focus').waitFor();
    await ready.click();
    await button('Restart after runs').click();
    await button('Restart queued').click();
    await button('Cancel restart').click();
    await ready.waitFor();

    await page.locator('.react-flow__node[data-id="agent"]').dblclick();
    await page
      .getByRole('textbox', { name: 'Name', exact: true })
      .fill('New step');
    const canRestart = () =>
      page.evaluate(() =>
        window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      );
    expect(await canRestart()).toBe(false);
    // Closing the narrow menu must never release the desktop restart guard.
    await page.setViewportSize({ width: 390, height: 844 });
    await button('Apply changes').click();
    await page.locator('body[data-unsaved="true"]').waitFor();
    await button('Workflow actions').click();
    await page.getByRole('menuitem', { name: 'Menu', exact: true }).click();
    await ready.click();
    await panel
      .getByText('Save or discard your edits before restarting.')
      .waitFor();
    expect(await button('Restart now').count()).toBe(0);
    await button('Close').focus();
    await page.keyboard.press('Escape');
    await ready.waitFor();
    await page.keyboard.press('Escape');
    await ready.waitFor({ state: 'hidden' });
    await button('Save draft').click();
    await page.locator('body[data-unsaved="false"]').waitFor();
    await page.setViewportSize({ width: 800, height: 600 });
    expect(await canRestart()).toBe(true);
    await ready.click();
    await button('Restart now').click();
    await ready.waitFor({ state: 'hidden' });
  } finally {
    await browser.close();
    await app.close();
  }
});
