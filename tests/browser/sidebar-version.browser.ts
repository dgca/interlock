import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankDefinition, nodeSchema } from '@interlock/core';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { paths } from '../../packages/ui/src/routes/paths';
import { openBrowserApp } from './app';
import {
  buildSidebarVersionUi,
  installSidebarVersion,
  localVersion,
  releaseVersion,
} from './sidebar-version-fixture';

const overflowVersion = `${localVersion}.${'abcdef0123456789'.repeat(12)}`;
let directory: string;
let browser: Browser;
let app: Awaited<ReturnType<typeof openBrowserApp>>;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'interlock-sidebar-version-'));
  app = await openBrowserApp({ ui: await buildSidebarVersionUi(directory) });
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await app?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

const mainNav = (page: Page) =>
  page.getByRole('navigation', { name: 'Main navigation' });
const sidebar = (page: Page) =>
  page.locator('aside').filter({ has: mainNav(page) });

it.each([
  { kind: 'release', version: releaseVersion, clips: false },
  { kind: 'local', version: localVersion, clips: false },
  { kind: 'overflowing', version: overflowVersion, clips: true },
])(
  'contains the $kind version and reveals the full value',
  async ({ version, clips }) => {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    page.setDefaultTimeout(5000);
    try {
      await installSidebarVersion(page, version);
      await page.goto(app.url + paths.workflows);
      const heading = page.getByRole('heading', {
        name: 'Workflows',
        exact: true,
      });
      await heading.waitFor();
      await page.evaluate(() => document.fonts.ready);

      const wordmark = page.getByText('Interlock', { exact: true });
      const brand = sidebar(page)
        .locator(':scope > div')
        .filter({ has: wordmark });
      const label = brand.getByText(`v${version}`, { exact: true });
      await label.waitFor();
      const layout = await brand.evaluate((element) => {
        const row = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          height: row.height,
          bottom: row.bottom,
          contentRight: row.right - parseFloat(style.paddingRight),
        };
      });
      const [nameBox, labelBox, logoBox] = await Promise.all([
        brand.getByText('Interlock', { exact: true }).boundingBox(),
        label.boundingBox(),
        brand.locator('img').boundingBox(),
      ]);
      expect(nameBox).not.toBeNull();
      expect(labelBox).not.toBeNull();
      expect(logoBox).not.toBeNull();
      const name = nameBox!;
      const box = labelBox!;
      const logo = logoBox!;
      expect(logo.width).toBe(32);
      expect(name.x).toBeGreaterThan(logo.x + logo.width);
      expect(box.x).toBeCloseTo(name.x);
      expect(box.y).toBeGreaterThanOrEqual(name.y + name.height);
      expect(box.x + box.width).toBeLessThanOrEqual(layout.contentRight);
      expect(layout.height).toBe(88);
      expect(layout.bottom).toBeCloseTo(
        await heading.evaluate(
          (el) => el.closest('header')!.getBoundingClientRect().bottom,
        ),
      );
      expect(
        await label.evaluate((el) => {
          const style = getComputedStyle(el);
          const text = new Range();
          text.selectNodeContents(el);
          return {
            lines: new Set(Array.from(text.getClientRects(), ({ top }) => top))
              .size,
            ellipsis: style.textOverflow,
            clips: el.scrollWidth > el.clientWidth,
            focusable: el.tabIndex >= 0,
          };
        }),
      ).toEqual({ lines: 1, ellipsis: 'ellipsis', clips, focusable: false });
      expect(await brand.ariaSnapshot()).toContain(`v${version}`);
      expect(await page.getByRole('tooltip').count()).toBe(0);
      await label.hover();
      const tooltip = page
        .getByRole('tooltip')
        .getByText(`v${version}`, { exact: true });
      await tooltip.waitFor();
      expect(await sidebar(page).getByRole('tooltip').count()).toBe(0);
      expect(
        await tooltip.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return (
            box.left >= 0 &&
            box.right <= innerWidth &&
            el.scrollWidth <= el.clientWidth
          );
        }),
      ).toBe(true);
    } finally {
      await page.close();
    }
  },
);

it('keeps the phone footer and hides the version at the existing sidebar breakpoints', async () => {
  const page = await browser.newPage({ viewport: { width: 901, height: 900 } });
  page.setDefaultTimeout(5000);
  try {
    const definition = blankDefinition();
    definition.nodes[1] = nodeSchema.parse({
      id: definition.nodes[1].id,
      kind: 'input',
      label: 'Review',
      humanInput: { question: 'Ship?', answer: { kind: 'text' } },
    });
    const workflow = app.engine.create('Release review', '', definition);
    app.engine.publish(workflow.id);
    app.engine.start(workflow.id, {});

    await installSidebarVersion(page, localVersion);
    await page.goto(app.url + paths.workflows);
    const label = sidebar(page).getByText(`v${localVersion}`, { exact: true });
    await label.hover();
    const tooltip = page.getByRole('tooltip');
    await tooltip.waitFor();
    await page.setViewportSize({ width: 900, height: 900 });
    await label.waitFor({ state: 'hidden' });
    await tooltip.waitFor({ state: 'hidden' });
    await sidebar(page).getByText('Boards', { exact: true }).waitFor();

    await page.setViewportSize({ width: 1100, height: 900 });
    await mainNav(page).getByRole('link', { name: 'Boards' }).click();
    await page.getByRole('heading', { name: 'Boards', exact: true }).waitFor();
    await label.waitFor({ state: 'hidden' });
    expect((await sidebar(page).boundingBox())?.width).toBe(64);
    await page.setViewportSize({ width: 1101, height: 900 });
    await label.waitFor();

    await page.setViewportSize({ width: 960, height: 900 });
    await mainNav(page)
      .getByRole('link', { name: /item needs attention/ })
      .click();
    await page.getByRole('link', { name: 'Review request' }).click();
    await page.waitForURL((url) => url.pathname === '/runs/request');
    await label.waitFor({ state: 'hidden' });
    expect((await sidebar(page).boundingBox())?.width).toBe(64);

    await mainNav(page).getByRole('link', { name: 'Workflows' }).click();
    await page.setViewportSize({ width: 601, height: 900 });
    await sidebar(page).getByText('Workflows', { exact: true }).waitFor();
    await label.waitFor({ state: 'hidden' });

    await page.setViewportSize({ width: 600, height: 900 });
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await menu.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Interlock' });
    await dialog
      .locator('footer')
      .getByText(`v${localVersion}`, { exact: true })
      .waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await expect
      .poll(() => menu.evaluate((el) => el === document.activeElement))
      .toBe(true);
  } finally {
    await page.close();
  }
});
