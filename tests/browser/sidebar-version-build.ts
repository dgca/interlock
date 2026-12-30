import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    sidebarVersionUi: string;
  }
}

/** Builds the version fixture before the browser test hooks start. */
export default async function setup(project: TestProject) {
  const directory = await mkdtemp(join(tmpdir(), 'interlock-sidebar-version-'));
  const replacement = join(directory, 'version.mjs');
  const ui = join(directory, 'ui');
  const cleanup = () => rm(directory, { recursive: true, force: true });
  try {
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
    project.provide('sidebarVersionUi', ui);
    return cleanup;
  } catch (error) {
    await cleanup();
    throw error;
  }
}
