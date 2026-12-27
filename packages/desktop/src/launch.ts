import { execFileSync } from 'node:child_process';
import { copyFileSync, constants, existsSync } from 'node:fs';

import { createClient } from '@interlock/client';
import { isDatabaseLocked } from '@interlock/server/start';
import type { DataPaths } from '@interlock/core/dataPaths';
import { readApiToken } from '@interlock/core/apiToken';
import {
  DesktopEngineLifecycle,
  type DesktopLifecycleOptions,
} from './lifecycle.js';
import {
  desktopSettingsPath,
  readDesktopSettings,
  writeDesktopSettings,
  resolveDesktopWorkdir,
  type DesktopSettings,
} from './settings.js';
import {
  identity,
  savedPaths,
  selectFolder,
  validateSaved,
  location,
  override,
} from './libraryFolders.js';
import { readTransfer } from './libraryTransfer.js';

class PortConflict extends Error {}
async function confirmAttachment(url: string, paths: DataPaths) {
  const port = new URL(url).port;
  let other = '';
  try {
    const report = await createClient(url).system.doctor.query(
      { live: false },
      { signal: AbortSignal.timeout(4000) },
    );
    const storage = report.checks.find(
      (check) => check.name === 'Storage paths',
    )?.details as
      { database?: { path?: string }; token?: { path?: string } } | undefined;
    other = storage?.database?.path ?? '';
    if (
      !isDatabaseLocked(paths.database.path) ||
      other !== paths.database.path ||
      storage?.token?.path !== paths.token.path
    )
      throw new Error();
    // The listener must hold this lock. A port probe and a self-reported path alone are insufficient.
    const ids = (...args: string[]) =>
      execFileSync('/usr/sbin/lsof', ['-nP', '-t', ...args], {
        encoding: 'utf8',
        timeout: 2500,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .trim()
        .split('\n');
    const listener = ids('-a', '-iTCP:' + port, '-sTCP:LISTEN');
    if (
      listener.length !== 1 ||
      !ids(paths.database.path + '.lock').includes(listener[0])
    )
      throw new Error();
  } catch {
    throw new PortConflict(
      'Port ' +
        port +
        ' is in use. ' +
        (other
          ? 'The running engine reports ' + other + '. '
          : 'Interlock cannot identify the running library. A token requirement can prevent verification. ') +
        'Stop the CLI engine and try again. No credentials were sent.',
    );
  }
}

export async function launch(
  dialog: {
    showMessageBoxSync(
      options: Electron.MessageBoxSyncOptions & {
        cancelId: number;
        detail: string;
      },
    ): number;
    showOpenDialog(
      options: Electron.OpenDialogOptions,
    ): Promise<{ canceled: boolean; filePaths: string[] }>;
    showErrorBox(title: string, content: string): void;
  },
  options: Omit<DesktopLifecycleOptions, 'workdir'> & {
    expectedDatabase?: string;
  },
) {
  const { expectedDatabase, ...engineOptions } = options;
  let replacement: DesktopSettings | undefined;
  let damaged = false;
  let path = desktopSettingsPath();
  for (;;) {
    let lifecycle: DesktopEngineLifecycle | undefined;
    try {
      let settings: DesktopSettings;
      if (replacement) settings = replacement;
      else {
        path = desktopSettingsPath();
        damaged = true;
        settings = readDesktopSettings();
        damaged = false;
      }
      const paths = savedPaths(settings);
      path = location(paths);
      const pending = readTransfer();
      // A local switch backs up one library before launching. Login shell
      // overrides or edited settings must not redirect that guarded launch.
      if (
        expectedDatabase !== undefined &&
        (paths.database.path !== expectedDatabase ||
          !existsSync(expectedDatabase) ||
          pending ||
          override() ||
          process.env.INTERLOCK_SECRET_KEY_FILE !== undefined ||
          process.env.INTERLOCK_CONFIG !== undefined ||
          options.port !== 4310)
      )
        throw new Error(
          'Local update stopped. The selected library or engine settings changed.',
        );
      if (
        pending &&
        settings.committedSwitch !== pending.id &&
        pending.to === path &&
        pending.mode !== 'open'
      )
        throw new Error('This location contains an incomplete transfer.');
      if (
        pending &&
        !override() &&
        !replacement &&
        settings.committedSwitch !== pending.id &&
        (path !== pending.from ||
          identity(paths.database.path) !== pending.sourceDatabaseId)
      )
        throw new Error(
          'Reconnect the original library at ' +
            pending.from +
            ' before retrying.',
        );
      lifecycle = new DesktopEngineLifecycle({
        ...engineOptions,
        paths,
        workdir: damaged
          ? process.env.INTERLOCK_WORKDIR || process.env.HOME || '/'
          : resolveDesktopWorkdir(),
        readToken: (file) => readApiToken(file, {}),
        confirmAttachment,
        validateOwned: (active) =>
          validateSaved(active, replacement ?? readDesktopSettings()),
      });
      const state = await lifecycle.start();
      if (replacement) {
        if (damaged)
          copyFileSync(
            desktopSettingsPath(),
            desktopSettingsPath() + '.damaged-' + crypto.randomUUID(),
            constants.COPYFILE_EXCL,
          );
        writeDesktopSettings(replacement);
        replacement = undefined;
      }
      return { lifecycle, state };
    } catch (error) {
      await lifecycle?.stop();
      if (expectedDatabase !== undefined) throw error;
      replacement = undefined;
      const canChoose = !(error instanceof PortConflict) && !override();
      const buttons = canChoose
        ? ['Try again', 'Choose another folder…', 'Quit']
        : ['Try again', 'Quit'];
      const selected = dialog.showMessageBoxSync({
        type: 'warning',
        buttons,
        defaultId: 0,
        cancelId: buttons.length - 1,
        message: 'Interlock could not open the library',
        detail:
          path +
          '\n' +
          String(error) +
          (override() ? '\nCheck ' + override() + ' before retrying.' : ''),
      });
      if (buttons[selected] === 'Quit') return;
      if (selected === 0) continue;
      const result = await dialog.showOpenDialog({
        title: 'Open an existing Interlock library',
        properties: ['openDirectory'],
      });
      if (result.canceled || !result.filePaths.length) continue;
      try {
        const choice = selectFolder(result.filePaths[0]);
        if (
          dialog.showMessageBoxSync({
            buttons: ['Cancel', 'Open library'],
            defaultId: 0,
            cancelId: 0,
            message: 'Open ' + choice.path + '?',
            detail:
              'This uses the selected library’s credentials and operator settings. Reconnect clients if needed. ' +
              (choice.notice ?? ''),
          }) === 1
        )
          replacement = {
            ...(damaged ? {} : readDesktopSettings()),
            dataDirectory: choice.paths.dataDir,
            libraryIdentity: choice.databaseId,
          };
      } catch (reason) {
        dialog.showErrorBox('Cannot open this folder', String(reason));
      }
    }
  }
}
