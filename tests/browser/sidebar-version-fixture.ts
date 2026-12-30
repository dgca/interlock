import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Page } from 'playwright';

export const releaseVersion = '0.3.10';
export const localVersion = `${releaseVersion}-local.g037cda0e4f5a`;

export async function buildSidebarVersionUi(directory: string) {
  const replacement = join(directory, 'version.mjs');
  const ui = join(directory, 'ui');
  await writeFile(
    replacement,
    'export const VERSION = window.fixtureVersion;\n',
  );
  // Resolve Vite from the UI package, which owns the build configuration.
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `import { build } from 'vite';
await build({
  logLevel: 'error',
  resolve: { alias: { '@interlock/core/version': process.argv[1] } },
  build: { outDir: process.argv[2], emptyOutDir: true },
});`,
      replacement,
      ui,
    ],
    { cwd: resolve('packages/ui'), stdio: 'inherit' },
  );
  return ui;
}

export function installSidebarVersion(page: Page, version: string) {
  return page.addInitScript((value) => {
    Object.assign(window, { fixtureVersion: value });
  }, version);
}
