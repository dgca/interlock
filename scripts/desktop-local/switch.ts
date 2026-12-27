import { execFileSync } from 'node:child_process';
import {
  accessSync,
  constants,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { currentSchema, preflightLibrary, prepareLibrary } from './library.js';
import {
  launchApp,
  prepareSwap,
  probeBundle,
  requireStopped,
  stopLocal,
} from './mac.js';

type Bundle = { version: string; team: string };
type Verify = (app: string) => Bundle;
const local = (version: string) => /-local\.g[0-9a-f]{12}$/.test(version);
const identity = (app: string) => {
  const st = lstatSync(app, { bigint: true });
  if (!st.isDirectory()) throw new Error(`Expected an app directory at ${app}`);
  return `${st.ino}-${st.birthtimeNs}`;
};

// The swap itself commits the history entry. Even a crash between exchanging
// the bundles and starting the new app leaves an identifiable previous app.
export function savedApp(root: string, kind: 'rollback' | 'stable') {
  for (const entry of readdirSync(root).sort().reverse()) {
    if (!entry.startsWith('switch-')) continue;
    const dir = join(root, entry);
    const record = join(dir, 'previous.json');
    if (!lstatSync(record, { throwIfNoEntry: false })?.isFile()) continue;
    const app = join(dir, 'Interlock.app');
    const previous = JSON.parse(readFileSync(record, 'utf8')) as {
      id: string;
      version: string;
    };
    if (kind === 'stable' && local(previous.version)) continue;
    if (
      lstatSync(app, { throwIfNoEntry: false }) &&
      previous.id === identity(app)
    )
      return app;
  }
  return undefined;
}

export async function switchApp({
  installed,
  source,
  root,
  verify,
  allowMigration = false,
}: {
  installed: string;
  source: string;
  root: string;
  verify: Verify;
  allowMigration?: boolean;
}) {
  const port = 4310;
  const original = verify(installed);
  const originalId = identity(installed);
  const target = verify(source);
  if (target.team !== original.team) throw new Error('Signing teams differ.');
  if (target.version === original.version) {
    console.log(`Already installed ${target.version}.`);
    return;
  }
  accessSync(dirname(installed), constants.W_OK);
  if (lstatSync(root).dev !== lstatSync(installed).dev)
    throw new Error(
      'The local build folder must be on the same volume as the app.',
    );
  const schema = await probeBundle(source, target.version);
  if (schema > currentSchema())
    throw new Error(
      'Update this checkout before switching to a newer library format.',
    );
  const { database } = preflightLibrary(schema, allowMigration);
  const dir = mkdtempSync(join(root, `switch-${Date.now()}-`));
  const replacement = join(dir, 'Interlock.app');
  const backupDir = join(dir, 'library');
  const exchange = prepareSwap(dir);
  execFileSync('/usr/bin/ditto', [source, replacement]);
  const copy = verify(replacement);
  if (copy.team !== target.team || copy.version !== target.version)
    throw new Error('Staged app changed during preparation.');
  writeFileSync(
    join(dir, 'previous.json'),
    JSON.stringify({ id: originalId, version: original.version }),
  );
  const stopped = await stopLocal(
    installed,
    port,
    database,
    local(original.version),
  );
  try {
    prepareLibrary({
      backupDir,
      targetSchema: schema,
      allowMigration,
      activate(library) {
        if (library.database !== database || identity(installed) !== originalId)
          throw new Error('App or library changed while preparing the switch.');
        requireStopped(installed, port);
        exchange(installed, replacement);
      },
    });
  } catch (error) {
    // Only restart a build we stopped and know has not been exchanged.
    if (stopped && identity(installed) === originalId) {
      requireStopped(installed, port);
      await launchApp(installed, port, database);
    }
    throw error;
  }
  console.log(
    `Saved ${original.version} and a pre-switch library snapshot in ${dir}`,
  );
  // A new engine can already have accepted work. Never kill it or overwrite
  // a live database if the launch or ownership check fails.
  await launchApp(installed, port, database);
  console.log(`Running Interlock ${target.version} with ${database}`);
}
