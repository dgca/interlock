import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { lockDatabase } from '../packages/server/src/startup.ts';
import { buildLocal } from './desktop-local/build.mjs';
import { localSuffix } from '../packages/desktop/src/localVersion.ts';
import { runningPid } from './desktop-local/mac.ts';
import { verifyApp } from './desktop-local/signature.mjs';
import { savedApp, switchApp } from './desktop-local/switch.ts';

const installed = '/Applications/Interlock.app';
const root = join(homedir(), 'Library/Application Support/Interlock Local');
const repo = resolve(import.meta.dirname, '..');
const help = `pnpm desktop:local <command>

  status              Show installed, staged, previous and saved release versions
  build [--ref REF]   Stage a signed build from origin/main or a trusted local commit
  update              Fetch and build origin/main, then switch when safe
  activate            Switch to the last staged build
  rollback            Switch to the previous app, keeping the current library
  stable              Return to the last saved official release

Use --allow-migration with update or activate only after reviewing a schema upgrade.
See docs/development.md for prerequisites and recovery.`;

function latestBuild() {
  for (const entry of readdirSync(root).sort().reverse()) {
    if (!entry.startsWith('build-')) continue;
    const dir = join(root, entry);
    if (existsSync(join(dir, 'ready.json'))) return join(dir, 'Interlock.app');
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      ref: { type: 'string' },
      'allow-migration': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  });
  if (values.help || process.argv.length === 2) return console.log(help);
  const [command] = positionals;
  const allowMigration = values['allow-migration'] ?? false;
  if (
    positionals.length !== 1 ||
    !['status', 'build', 'update', 'activate', 'rollback', 'stable'].includes(
      command,
    ) ||
    (values.ref !== undefined && (command !== 'build' || !values.ref.trim())) ||
    (allowMigration && !['update', 'activate'].includes(command))
  )
    throw new Error(help);
  if (
    process.platform !== 'darwin' ||
    process.arch !== 'arm64' ||
    process.getuid() === 0
  )
    throw new Error('Run as your normal user on an Apple Silicon Mac.');
  if (command === 'status') {
    console.log(
      'Installed',
      verifyApp(installed).version,
      runningPid(installed) ? '(running)' : '(stopped)',
    );
    if (!existsSync(root)) return;
  } else mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = lstatSync(root);
  if (!dir.isDirectory() || dir.uid !== process.getuid() || dir.mode & 0o077)
    throw new Error(`Expected a private local build folder at ${root}`);
  if (command === 'status') {
    for (const [what, app] of [
      ['Staged', latestBuild()],
      ['Previous', savedApp(root, 'rollback')],
      ['Official', savedApp(root, 'stable')],
    ]) {
      if (app) console.log(what, verifyApp(app).version, app);
    }
    return;
  }
  const release = lockDatabase(join(root, 'update'));
  try {
    let source;
    if (command === 'build' || command === 'update') {
      const start = Date.now();
      const folder = mkdtempSync(join(root, `build-${start}-`));
      source = join(folder, 'Interlock.app');
      const result = await buildLocal({
        repo,
        output: source,
        ref: values.ref,
      });
      writeFileSync(join(folder, 'ready.json'), JSON.stringify(result));
      console.log(
        `Staged ${result.version} in ${Math.round((Date.now() - start) / 1000)}s at ${source}`,
      );
      if (command === 'build') return;
    } else if (command === 'activate') {
      source = latestBuild();
      if (!source)
        throw new Error('No staged build. Run pnpm desktop:local build first.');
    } else {
      if (
        command === 'stable' &&
        !localSuffix.test(verifyApp(installed).version)
      ) {
        console.log('An official release is already installed.');
        return;
      }
      source = savedApp(root, command);
      if (!source) throw new Error('No saved app available for this switch.');
    }
    if (process.env.INTERLOCK_PORT && process.env.INTERLOCK_PORT !== '4310')
      throw new Error('Local switching requires the default desktop port.');
    await switchApp({
      installed,
      source,
      root,
      verify: verifyApp,
      allowMigration,
    });
  } finally {
    release();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
