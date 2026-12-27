import '@interlock/server/sqliteWarning';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  shell,
  Tray,
} from 'electron';
import { VERSION } from '@interlock/core/version';
import { hydrateProcessEnv, probeLoginPath } from './shellEnv.js';
import { readDesktopSettings, writeDesktopSettings } from './settings.js';
import { launch } from './launch.js';
import { localSuffix } from './localVersion.js';
import { claimInstance, isLocalQuit, quitForLocalUpdate } from './localQuit.js';
import { readTransfer } from './libraryTransfer.js';
import { LocationChange } from './locationChange.js';
import { bindSettings } from './settingsBridge.js';
import { type DesktopEngineLifecycle } from './lifecycle.js';
import {
  AttentionNotificationTracker,
  createAttachedSnapshotProvider,
  createOwnedSnapshot,
} from './notifications.js';
import {
  CliManager,
  cliPaths,
  resolveBundledCliWrapper,
} from './cliInstall.js';
import { nativeOperation } from './cliOperation.js';
import { CliWindow } from './cliWindow.js';
import { bindUpdateBridge, blockingUpdateWindow } from './updateBridge.js';
import { DesktopUpdater, type UpdaterLike } from './updater.js';
import {
  buildAppMenuTemplate,
  buildTrayMenuTemplate,
  TRAY_ICON_1X_DATA_URL,
  TRAY_ICON_2X_DATA_URL,
  type MenuContextOptions,
} from './menu.js';
import {
  createMainWindow,
  navigateToRun,
  shouldConfirmQuit,
} from './window.js';

declare const INTERLOCK_SIGNING_TEAM: string;

const localBuild = app.isPackaged && localSuffix.test(VERSION);
const gotTheLock = claimInstance(app, localBuild, process.argv);
if (!gotTheLock) {
  app.quit();
}

let mainWindow: BrowserWindow | undefined;
let tray: Tray | undefined;
let lifecycle: DesktopEngineLifecycle;
let notificationTracker: AttentionNotificationTracker;
let updater: DesktopUpdater;
let unsubscribeEngine: (() => void) | undefined;
let change: LocationChange | undefined;
let pickingWorkdir = false;
let commandLine: CliWindow | undefined;
let isQuitting = false;
let lastAttentionCount = 0;

function bindOwnedEngineSubscription(): void {
  unsubscribeEngine?.();
  unsubscribeEngine = undefined;
  const ownedEngine = lifecycle?.getOwnedEngine();
  if (ownedEngine) {
    unsubscribeEngine = ownedEngine.subscribe(() => {
      void notificationTracker?.evaluate();
      void updater?.onRunsChanged();
    });
  }
}

function resolveUiPath(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'dist', 'ui');
  }
  const devUi = resolve(import.meta.dirname, '../../ui/dist');
  if (existsSync(devUi)) return devUi;
  return resolve(import.meta.dirname, '../../../dist/ui');
}

function explainBlockedRestart(win?: BrowserWindow) {
  if (!win || win.isDestroyed()) return;
  win.show();
  win.focus();
  dialog.showMessageBoxSync(win, {
    type: 'info',
    message: 'Interlock couldn’t restart',
    detail:
      'Finish loading this window and save or discard any unsaved edits, then try the update again.',
  });
}

async function checkForUpdates() {
  if (!localBuild) return updater.checkForUpdates();
  dialog.showMessageBoxSync({
    type: 'info',
    message: 'Interlock is running a local build',
    detail:
      'Run pnpm desktop:local update in the Interlock repository to update this build.',
  });
}

function updateMenus(updaterStatus = updater.getStatus()): void {
  const menuContext: MenuContextOptions = {
    mode: lifecycle.getMode() === 'owned' ? 'owned' : 'attached',
    port: lifecycle.getPort(),
    workdir: lifecycle.getWorkdir(),
    attentionCount: lastAttentionCount,
    activeRunCount: updaterStatus.activeRuns,
    updaterStatus,
    onOpenWindow: () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      }
    },
    onChangeWorkdir: () => {
      void handleChangeWorkdir().catch((error) =>
        dialog.showErrorBox(
          'Cannot change the working directory',
          String(error),
        ),
      );
    },
    onInstallCli: () => {
      if (!change?.busy) handleInstallCli();
    },
    onCheckUpdates: () => {
      if (!change?.busy) void checkForUpdates();
    },
    onApplyUpdate: () => {
      if (updater.hasUnsavedEdits) explainBlockedRestart(mainWindow);
      else void updater.requestRestartToApply();
    },
    onCancelRestart: () => updater.cancelRestart(),
    onQuit: () => {
      app.quit();
    },
  };

  const appMenu = Menu.buildFromTemplate(
    buildAppMenuTemplate(
      menuContext,
    ) as unknown as Electron.MenuItemConstructorOptions[],
  );
  Menu.setApplicationMenu(appMenu);

  if (tray) {
    const trayMenu = Menu.buildFromTemplate(
      buildTrayMenuTemplate(
        menuContext,
      ) as unknown as Electron.MenuItemConstructorOptions[],
    );
    tray.setContextMenu(trayMenu);
  }
}

async function handleChangeWorkdir(fromSettings = false): Promise<void> {
  if (
    pickingWorkdir ||
    commandLine?.open ||
    change?.busy ||
    lifecycle.getPendingWorkdir() ||
    lifecycle.getMode() !== 'owned'
  )
    return;
  pickingWorkdir = true;
  try {
    await chooseWorkdir(fromSettings);
  } finally {
    pickingWorkdir = false;
  }
}
async function chooseWorkdir(fromSettings: boolean) {
  if (process.env.INTERLOCK_WORKDIR) {
    const detail = 'Unset INTERLOCK_WORKDIR to change the working directory.';
    if (fromSettings) throw new Error(detail);
    dialog.showErrorBox('Working directory override', detail);
    return;
  }
  const dialogOptions = {
    title: 'Select Default Working Directory',
    defaultPath: lifecycle.getWorkdir(),
    properties: ['openDirectory', 'createDirectory'] as Array<
      'openDirectory' | 'createDirectory'
    >,
  };
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);
  if (
    change?.busy ||
    lifecycle.getMode() !== 'owned' ||
    result.canceled ||
    result.filePaths.length === 0
  )
    return;
  const newWorkdir = result.filePaths[0];

  const currentSettings = readDesktopSettings();
  writeDesktopSettings({ ...currentSettings, workdir: newWorkdir });

  const updateResult = await lifecycle.updateWorkdir(newWorkdir);
  if (updateResult.restarted) {
    bindOwnedEngineSubscription();
  }
  if (!fromSettings && updateResult.deferred && mainWindow) {
    dialog.showMessageBoxSync(mainWindow, {
      type: 'info',
      title: 'Working Directory Change Deferred',
      message:
        'The new working directory will take effect once active workflow runs finish.',
    });
  }
  updateMenus();
}

function handleInstallCli() {
  if (mainWindow) commandLine?.show(mainWindow);
}

app.on('second-instance', (_event, argv, _cwd, data) => {
  if (isLocalQuit(localBuild, argv, data)) {
    if (!mainWindow || !change) return;
    void quitForLocalUpdate(
      lifecycle,
      change,
      () => BrowserWindow.getAllWindows(),
      () =>
        isQuitting ||
        pickingWorkdir ||
        !!commandLine?.open ||
        updater.hasUnsavedEdits ||
        !!readTransfer(),
      () => {
        isQuitting = true;
        notificationTracker.stop();
        unsubscribeEngine?.();
        app.quit();
      },
    ).catch((error) => console.error('Local update blocked:', error));
    return;
  }
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on('activate', () => {
  if (mainWindow) {
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on('before-quit', (event) => {
  if (isQuitting || !lifecycle) return;
  if (change?.busy || commandLine?.busy) {
    event.preventDefault();
    return;
  }

  const activeRuns = lifecycle.activeRunCount();
  if (shouldConfirmQuit(lifecycle.getMode(), activeRuns)) {
    event.preventDefault();
    const boxOptions = {
      type: 'warning' as const,
      buttons: ['Quit Anyway', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Active Runs in Progress',
      message: `There are ${activeRuns} active workflow runs. Quitting now will terminate them. Are you sure you want to quit?`,
    };
    const choice = mainWindow
      ? dialog.showMessageBoxSync(mainWindow, boxOptions)
      : dialog.showMessageBoxSync(boxOptions);
    if (choice === 0) {
      isQuitting = true;
      void (async () => {
        await lifecycle.stop();
        app.quit();
      })();
    }
    return;
  }

  isQuitting = true;
  void lifecycle.stop();
});

const startup = app.whenReady().then(async () => {
  if (!gotTheLock) return;
  const initialEnv = { ...process.env };
  let loginPath: string | undefined;
  hydrateProcessEnv({
    observePath: (path) => {
      loginPath = path;
    },
  });

  if (process.platform === 'darwin' && !app.isPackaged && app.dock) {
    const devIconPath = resolve(import.meta.dirname, '../build/icon.png');
    if (existsSync(devIconPath)) {
      app.dock.setIcon(devIconPath);
    }
  }
  if (typeof app.setAboutPanelOptions === 'function') {
    app.setAboutPanelOptions({
      applicationName: 'Interlock',
      applicationVersion: VERSION,
    });
  }

  const port = Number(process.env.INTERLOCK_PORT ?? 4310);
  const ui = resolveUiPath();

  const paths = cliPaths(
    resolveBundledCliWrapper({ isPackaged: app.isPackaged }),
  );
  const helper = app.isPackaged
    ? join(process.resourcesPath, 'bin/interlock-link')
    : join(import.meta.dirname, 'interlock-link');
  const cli = new CliManager(
    paths,
    nativeOperation(paths, helper, undefined, INTERLOCK_SIGNING_TEAM),
    loginPath,
    () => probeLoginPath({ env: initialEnv }),
  );
  commandLine = new CliWindow(
    cli,
    join(ui, 'desktop/cli.html'),
    () => !!change?.busy || isQuitting || pickingWorkdir,
    BrowserWindow,
    (title, body) => dialog.showErrorBox(title, body),
  );
  const libraryFlag = '--interlock-local-library=';
  const expectedDatabase = localBuild
    ? process.argv
        .find((arg) => arg.startsWith(libraryFlag))
        ?.slice(libraryFlag.length)
    : undefined;
  const started = await launch(dialog, {
    port,
    expectedDatabase,
    guardWorkdir: async () =>
      !commandLine?.open &&
      !change?.busy &&
      !updater.hasUnsavedEdits &&
      !(await blockingUpdateWindow(
        BrowserWindow.getAllWindows(),
        lifecycle.getEngineUrl(),
      )) &&
      !commandLine?.open &&
      !change?.busy,
    ui,
    onStateChange: (newState) => {
      bindOwnedEngineSubscription();
      if (mainWindow) {
        void mainWindow.loadURL(newState.uiUrl);
      }
      updateMenus();
    },
    onError: (err) => {
      console.error('Lifecycle error:', err);
    },
  });

  if (!started) {
    app.exit(0);
    return;
  }
  lifecycle = started.lifecycle;
  const state = started.state;
  const settingsChange = new LocationChange(lifecycle);
  change = settingsChange;
  if (state.mode === 'owned') settingsChange.recover();
  const attachedSnapshotProvider = createAttachedSnapshotProvider(
    lifecycle.getEngineUrl(),
    lifecycle.readApiToken(),
  );

  let autoUpdater: UpdaterLike | undefined;
  try {
    if (!localBuild)
      autoUpdater = (await import('electron-updater'))
        .autoUpdater as unknown as UpdaterLike;
  } catch {
    // The desktop shell also works without a packaged updater.
  }

  updater = new DesktopUpdater({
    updater: autoUpdater,
    getActiveRunCount: () => lifecycle.activeRunCount(),
    canRestart: async () => {
      if (!commandLine?.dismiss()) return false;
      const blocked = await blockingUpdateWindow(
        BrowserWindow.getAllWindows(),
        lifecycle.getEngineUrl(),
      );
      if (blocked) explainBlockedRestart(blocked);
      return (
        !blocked && !isQuitting && !settingsChange.busy && !commandLine?.open
      );
    },
    beforeRestart: async () => {
      // Electron closes windows before before-quit during quitAndInstall.
      isQuitting = true;
      for (const win of BrowserWindow.getAllWindows()) win.setEnabled(false);
      notificationTracker.stop();
      unsubscribeEngine?.();
      await lifecycle.stop();
    },
    onRestartError: () => {
      if (isQuitting && mainWindow && !mainWindow.isDestroyed()) {
        isQuitting = false;
        for (const win of BrowserWindow.getAllWindows()) win.setEnabled(true);
        dialog.showErrorBox(
          'Interlock couldn’t restart',
          'Quit and reopen Interlock to reconnect to the engine.',
        );
      }
    },
    onStatusChange: (status) => {
      if (isQuitting) return;
      bridge.publish(status);
      updateMenus(status);
    },
  });

  mainWindow = createMainWindow({
    uiUrl: settingsChange.status().outcome
      ? new URL('/settings' + new URL(state.uiUrl).search, state.uiUrl).href
      : state.uiUrl,
    isQuitting: () => isQuitting,
    BrowserWindowConstructor: BrowserWindow,
    openExternal: (url) => shell.openExternal(url),
  });

  const bridge = bindUpdateBridge(
    mainWindow.webContents,
    lifecycle.getEngineUrl(),
    updater,
  );

  bindSettings(mainWindow, lifecycle, settingsChange, {
    recover: (error) => {
      const choice = dialog.showMessageBoxSync({
        type: 'warning',
        buttons: ['Reopen Interlock', 'Quit'],
        cancelId: 1,
        message: 'Interlock could not reopen the library',
        detail:
          lifecycle.getDatabase() +
          '\n' +
          String(error) +
          '\nRestore access and reopen Interlock to recover your library.',
      });
      if (choice === 0) app.relaunch();
      app.quit();
    },
    workdir: () => handleChangeWorkdir(true),
    updates: checkForUpdates,
    cli: handleInstallCli,
    cliStatus: () => cli.status(),
    cliOpen: () => !!commandLine?.open,
    blocked: () =>
      pickingWorkdir ||
      isQuitting ||
      updater.hasUnsavedEdits ||
      Boolean(updater.getStatus().restartDeferred),
    refresh: () => {
      bindOwnedEngineSubscription();
      notificationTracker.reset();
      updateMenus();
    },
  });
  const icon = nativeImage.createFromDataURL(TRAY_ICON_1X_DATA_URL);
  if (typeof icon.addRepresentation === 'function') {
    icon.addRepresentation({
      scaleFactor: 2.0,
      width: 36,
      height: 36,
      dataURL: TRAY_ICON_2X_DATA_URL,
    });
  }
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip('Interlock');
  tray.on('click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  notificationTracker = new AttentionNotificationTracker({
    snapshotProvider: () => {
      if (lifecycle.getMode() === 'attached') {
        return attachedSnapshotProvider();
      }
      return createOwnedSnapshot(
        lifecycle.getOwnedEngine(),
        lifecycle.getOwnedStore(),
      );
    },
    setDockBadge: (badge) => {
      if (process.platform === 'darwin' && app.dock) {
        app.dock.setBadge(badge);
      }
      lastAttentionCount = badge ? Number(badge) || 0 : 0;
      void updater?.onRunsChanged();
      updateMenus();
    },
    isWindowFocused: () => {
      return mainWindow
        ? mainWindow.isVisible() && mainWindow.isFocused()
        : false;
    },
    notify: (item) => {
      const { title, body } = item;
      if (Notification.isSupported()) {
        const notif = new Notification({ title, body });
        notif.on('click', () => {
          if (mainWindow) {
            void navigateToRun(
              mainWindow,
              lifecycle.getEngineUrl(),
              item.kind === 'attention' ? item.target : item.runId,
            );
          }
        });
        notif.show();
      }
    },
  });
  bindOwnedEngineSubscription();
  notificationTracker.start();

  updateMenus();
  if (gotTheLock) {
    updater.startAutomaticChecks({
      packaged: app.isPackaged,
      platform: process.platform,
      powerMonitor,
      blocked: () => isQuitting || settingsChange.busy,
    });
    app.once('will-quit', () => updater.stopAutomaticChecks());
  }
});
void startup.catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  dialog.showErrorBox('Interlock could not start', message);
  app.exit(1);
});
