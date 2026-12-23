import { describe, expect, it, vi } from 'vitest';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fallbackMacPath,
  hydrateProcessEnv,
  parseDelimitedEnv,
  resolveLoginShellEnv,
} from '../packages/desktop/src/shellEnv.js';
import {
  desktopSettingsPath,
  readDesktopSettings,
  resolveDesktopWorkdir,
  writeDesktopSettings,
} from '../packages/desktop/src/settings.js';
import {
  DesktopEngineLifecycle,
  defaultDesktopConnection,
  defaultIsDatabaseLocked,
  defaultProbeHealthyServer,
  type ConnectionConfig,
  type ServerHandle,
  type StartServerFunction,
} from '../packages/desktop/src/lifecycle.js';
import {
  AttentionNotificationTracker,
  createAttachedSnapshotProvider,
  createOwnedSnapshot,
  type AttentionSnapshot,
  type NotificationItem,
} from '../packages/desktop/src/notifications.js';
import {
  installCliCommandInPath,
  resolveBundledCliWrapper,
} from '../packages/desktop/src/cliInstall.js';
import { createDesktopBuilderConfig } from '../packages/desktop/src/builderConfig.js';
import {
  DESKTOP_VERSION,
  TRAY_ICON_1X_DATA_URL,
  TRAY_ICON_2X_DATA_URL,
  buildAppMenuTemplate,
  buildTrayMenuTemplate,
} from '../packages/desktop/src/menu.js';
import { paths } from '../packages/ui/src/routes/paths';
import { VERSION } from '@interlock/core/version';
import {
  DESKTOP_TITLEBAR_CSS,
  createMainWindow,
  navigateToRun,
  shouldConfirmQuit,
} from '../packages/desktop/src/window.js';

describe('shellEnv', () => {
  it('parses null-delimited environment output and handles equals in values', () => {
    const raw =
      'noise\n__INTERLOCK_ENV_START__FOO=bar\0MULTI=a=b=c\0EMPTY=\0__INTERLOCK_ENV_END__tail';
    const parsed = parseDelimitedEnv(raw);
    expect(parsed).toEqual({
      FOO: 'bar',
      MULTI: 'a=b=c',
      EMPTY: '',
    });
  });

  it('falls back to newline delimiters and handles missing markers', () => {
    const rawNewline =
      '__INTERLOCK_ENV_START__\nA=1\nB=2\n__INTERLOCK_ENV_END__';
    expect(parseDelimitedEnv(rawNewline)).toEqual({ A: '1', B: '2' });
    expect(parseDelimitedEnv('No markers here')).toEqual({});
  });

  it('ensures standard macOS directories exist in PATH without duplicates', () => {
    const home = '/Users/testuser';
    const current = '/usr/bin:/bin:/opt/homebrew/bin:/usr/bin';
    const result = fallbackMacPath(current, home);
    const parts = result.split(':');

    expect(parts).toContain('/opt/homebrew/bin');
    expect(parts).toContain('/opt/homebrew/sbin');
    expect(parts).toContain('/usr/local/bin');
    expect(parts).toContain(`${home}/.local/bin`);
    expect(parts.filter((p) => p === '/opt/homebrew/bin')).toHaveLength(1);
    expect(parts.filter((p) => p === '/usr/bin')).toHaveLength(1);
  });

  it('resolves login shell env on darwin, preserves INTERLOCK_* and falls back on error', () => {
    const runShell = vi
      .fn()
      .mockReturnValue(
        '__INTERLOCK_ENV_START__PATH=/usr/bin\0SHELL_VAR=yes\0INTERLOCK_DB=/from/shell\0__INTERLOCK_ENV_END__',
      );

    const resolved = resolveLoginShellEnv({
      platform: 'darwin',
      env: {
        PATH: '/bin',
        INTERLOCK_PORT: '9999',
        INTERLOCK_DB: '/explicit/db',
      },
      home: '/Users/testuser',
      runShell,
    });

    expect(runShell).toHaveBeenCalledTimes(1);
    expect(resolved.SHELL_VAR).toBe('yes');
    expect(resolved.INTERLOCK_PORT).toBe('9999');
    expect(resolved.INTERLOCK_DB).toBe('/explicit/db');
    expect(resolved.PATH).toContain('/opt/homebrew/bin');

    const nonDarwin = resolveLoginShellEnv({
      platform: 'linux',
      env: { CUSTOM: 'linux_value' },
    });
    expect(nonDarwin.CUSTOM).toBe('linux_value');

    const failingRun = vi.fn().mockImplementation(() => {
      throw new Error('timeout');
    });
    const fallback = resolveLoginShellEnv({
      platform: 'darwin',
      env: { PATH: '/usr/bin', INTERLOCK_VAR: 'stay' },
      home: '/Users/testuser',
      runShell: failingRun,
    });
    expect(fallback.INTERLOCK_VAR).toBe('stay');
    expect(fallback.PATH).toContain('/opt/homebrew/bin');
  });

  it('hydrates process.env with resolved login shell variables', () => {
    const originalFoo = process.env.INTERLOCK_TEST_HYDRATE;
    try {
      hydrateProcessEnv({
        platform: 'darwin',
        env: { PATH: '/bin' },
        runShell: () =>
          '__INTERLOCK_ENV_START__INTERLOCK_TEST_HYDRATE=hydrated\0__INTERLOCK_ENV_END__',
      });
      expect(process.env.INTERLOCK_TEST_HYDRATE).toBe('hydrated');
    } finally {
      if (originalFoo === undefined) {
        delete process.env.INTERLOCK_TEST_HYDRATE;
      } else {
        process.env.INTERLOCK_TEST_HYDRATE = originalFoo;
      }
    }
  });
});

describe('settings & workdir', () => {
  it('reads and writes desktop settings file', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'desktop-settings-test-'));
    try {
      expect(readDesktopSettings(tempDir)).toEqual({});
      const written = writeDesktopSettings(
        { workdir: '/test/workdir' },
        tempDir,
      );
      expect(written.workdir).toBe('/test/workdir');
      expect(readDesktopSettings(tempDir)).toEqual({
        workdir: '/test/workdir',
      });
      expect(desktopSettingsPath(tempDir)).toBe(
        join(tempDir, 'desktop-settings.json'),
      );

      writeFileSync(join(tempDir, 'desktop-settings.json'), '{ invalid json');
      expect(() => readDesktopSettings(tempDir)).toThrow('Cannot read');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('resolves desktop workdir in precedence order without defaulting to /', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'desktop-workdir-test-'));
    const envDir = join(tempDir, 'env-dir');
    const settingsDir = join(tempDir, 'settings-dir');
    const homeDir = join(tempDir, 'home-dir');

    mkdirSync(envDir, { recursive: true });
    mkdirSync(settingsDir, { recursive: true });
    mkdirSync(homeDir, { recursive: true });

    try {
      writeDesktopSettings({ workdir: settingsDir }, tempDir);

      const withEnv = resolveDesktopWorkdir({
        envWorkdir: envDir,
        configDir: tempDir,
        home: homeDir,
        cwd: '/',
      });
      expect(withEnv).toBe(envDir);

      const withSettings = resolveDesktopWorkdir({
        envWorkdir: '/non/existent/path',
        configDir: tempDir,
        home: homeDir,
        cwd: '/',
      });
      expect(withSettings).toBe(settingsDir);

      const withHome = resolveDesktopWorkdir({
        envWorkdir: '/non/existent',
        configDir: join(tempDir, 'empty-config'),
        home: homeDir,
        cwd: '/',
      });
      expect(withHome).toBe(homeDir);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe('lifecycle', () => {
  function makeMockServer(activeRuns = 0): ServerHandle {
    return {
      engine: {
        restartBlockers: () => ({ runs: activeRuns, busy: false }),
      } as never,
      store: {
        activeRuns: () =>
          Array.from({ length: activeRuns }, (_, i) => ({ id: `run-${i}` })),
      } as never,
      server: { close: vi.fn() },
      connection: defaultDesktopConnection('http://127.0.0.1:4310'),
      stop: vi.fn().mockResolvedValue(undefined),
    };
  }

  it('starts in owned mode when engine is unhealthy', async () => {
    const mockServer = makeMockServer(1);
    const startServerFn = vi.fn().mockResolvedValue(mockServer);

    const lifecycle = new DesktopEngineLifecycle({
      port: 4310,
      database: ':memory:',
      workdir: '/tmp',
      ui: '/tmp/ui',
      probeHealth: vi.fn().mockResolvedValue(false),
      startServer: startServerFn,
    });

    const state = await lifecycle.start();
    expect(state.mode).toBe('owned');
    expect(startServerFn).toHaveBeenCalledTimes(1);
    expect(startServerFn).toHaveBeenCalledWith(
      expect.objectContaining({ hostname: '127.0.0.1', publicUrl: null }),
    );
    expect(lifecycle.activeRunCount()).toBe(1);

    await lifecycle.stop();
    expect(mockServer.stop).toHaveBeenCalledTimes(1);
  });

  it('starts in attached mode when engine is healthy and does not stop external server', async () => {
    const startServerFn = vi.fn();
    const lifecycle = new DesktopEngineLifecycle({
      port: 4310,
      database: ':memory:',
      workdir: '/tmp',
      ui: '/tmp/ui',
      probeHealth: vi.fn().mockResolvedValue(true),
      readToken: () => 'test-token',
      startServer: startServerFn,
    });

    const state = await lifecycle.start();
    expect(state.mode).toBe('attached');
    expect(state.uiUrl).toContain('token=test-token');
    expect(startServerFn).not.toHaveBeenCalled();
    expect(lifecycle.activeRunCount()).toBe(0);

    await lifecycle.stop();
    expect(startServerFn).not.toHaveBeenCalled();
  });

  it('takes over from attached to owned mode when external server stops', async () => {
    let healthy = true;
    const mockServer = makeMockServer(0);
    const startServerFn = vi.fn().mockResolvedValue(mockServer);
    const stateChanges: string[] = [];

    const lifecycle = new DesktopEngineLifecycle({
      port: 4310,
      database: ':memory:',
      workdir: '/tmp',
      ui: '/tmp/ui',
      probeHealth: vi.fn().mockImplementation(() => Promise.resolve(healthy)),
      isLocked: vi.fn().mockReturnValue(false),
      startServer: startServerFn,
      onStateChange: (s) => stateChanges.push(s.mode),
    });

    const initial = await lifecycle.start();
    expect(initial.mode).toBe('attached');

    healthy = false;
    await lifecycle.poll();

    expect(lifecycle.getMode()).toBe('owned');
    expect(startServerFn).toHaveBeenCalledTimes(1);
    expect(stateChanges).toContain('owned');

    await lifecycle.stop();
  });

  it('uses the configured token and database through attach and takeover', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'interlock-desktop-data-'));
    const dataDir = join(directory, 'state');
    vi.stubEnv('INTERLOCK_DATA_DIR', dataDir);
    vi.stubEnv('INTERLOCK_DB', undefined);
    let healthy = true;
    const readToken = vi.fn(() => 'fixture-token');
    const startServer = vi
      .fn<StartServerFunction>()
      .mockResolvedValue(makeMockServer());
    const lifecycle = new DesktopEngineLifecycle({
      workdir: directory,
      ui: directory,
      probeHealth: () => Promise.resolve(healthy),
      isLocked: () => healthy,
      startServer,
      readToken,
    });
    try {
      const database = join(dataDir, 'interlock.db');
      expect((await lifecycle.start()).mode).toBe('attached');
      expect(lifecycle.getDatabase()).toBe(database);
      expect(readToken).toHaveBeenCalledWith(join(dataDir, 'keys/api-token'));
      healthy = false;
      await lifecycle.poll();
      expect(lifecycle.getMode()).toBe('owned');
      expect(startServer.mock.calls[0]?.[0].paths.dataDir).toBe(dataDir);
      expect(startServer.mock.calls[0]?.[0].paths.database).toEqual({
        path: database,
        source: 'INTERLOCK_DATA_DIR',
      });
    } finally {
      await lifecycle.stop();
      vi.unstubAllEnvs();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('restarts owned server on workdir update when idle, or defers when runs active', async () => {
    const guardWorkdir = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    const server1 = makeMockServer(2);
    const server2 = makeMockServer(0);
    const startServerFn = vi
      .fn()
      .mockResolvedValueOnce(server1)
      .mockResolvedValueOnce(server2);

    const lifecycle = new DesktopEngineLifecycle({
      port: 4310,
      database: ':memory:',
      workdir: '/initial',
      guardWorkdir,
      ui: '/tmp/ui',
      probeHealth: vi.fn().mockResolvedValue(false),
      startServer: startServerFn,
    });

    await lifecycle.start();
    const deferredRes = await lifecycle.updateWorkdir('/deferred-dir');
    expect(deferredRes).toEqual({ restarted: false, deferred: true });
    expect(lifecycle.getPendingWorkdir()).toBe('/deferred-dir');

    server1.store.activeRuns = () => [];
    await lifecycle.poll();
    expect(lifecycle.getWorkdir()).toBe('/initial');
    expect(lifecycle.getPendingWorkdir()).toBe('/deferred-dir');
    expect(server1.stop).not.toHaveBeenCalled();
    await lifecycle.poll();

    expect(lifecycle.getWorkdir()).toBe('/deferred-dir');
    expect(lifecycle.getPendingWorkdir()).toBeUndefined();
    expect(server1.stop).toHaveBeenCalled();
    expect(startServerFn).toHaveBeenCalledTimes(2);

    await lifecycle.stop();
  });

  it('evaluates shouldConfirmQuit correctly for owned vs attached modes', () => {
    expect(shouldConfirmQuit('owned', 3)).toBe(true);
    expect(shouldConfirmQuit('owned', 0)).toBe(false);
    expect(shouldConfirmQuit('attached', 3)).toBe(false);
    expect(shouldConfirmQuit('stopped', 3)).toBe(false);
  });

  it('default probe and lock helpers work correctly', async () => {
    expect(defaultIsDatabaseLocked(':memory:')).toBe(false);
    const healthy = await defaultProbeHealthyServer(
      'http://127.0.0.1:99999',
      50,
    );
    expect(healthy).toBe(false);
    const conn: ConnectionConfig = defaultDesktopConnection(
      'http://127.0.0.1:4310',
    );
    expect(conn.engineUrl).toBe('http://127.0.0.1:4310');
    expect(conn.command).toBe('interlock');
    expect(conn.args).toEqual(['mcp']);
    expect(conn.fallback?.args).toEqual(['mcp']);
  });
});

describe('notifications & dock badge', () => {
  const request = {
    cardId: 'parent',
    label: 'Codex requests a command',
    since: '2026-01-01T00:00:00Z',
    target: {
      kind: 'permission',
      runId: 'child',
      executionId: 'exec-1',
      managedExecutionId: 'attempt-1',
      requestId: 'req-1?foo&bar',
    },
  } as const;
  it('sets initial baseline on first evaluation without firing notifications', async () => {
    const setDockBadge = vi.fn();
    const notify = vi.fn();

    const snapshot: AttentionSnapshot = {
      attentionRequests: [request],
      failedRuns: [{ id: 'run-fail-1', error: 'boom' }],
    };

    const tracker = new AttentionNotificationTracker({
      snapshotProvider: () => snapshot,
      setDockBadge,
      isWindowFocused: () => false,
      notify,
    });

    await tracker.evaluate();
    expect(setDockBadge).toHaveBeenCalledWith('1');
    expect(notify).not.toHaveBeenCalled();
    expect(tracker.isInitialized()).toBe(true);
  });

  it('emits notifications for new attention items or failed runs when window is unfocused', async () => {
    const notify = vi.fn();
    const setDockBadge = vi.fn();
    let focused = false;

    const snapshot: AttentionSnapshot = {
      attentionRequests: [],
      failedRuns: [],
    };

    const tracker = new AttentionNotificationTracker({
      snapshotProvider: () => snapshot,
      setDockBadge,
      isWindowFocused: () => focused,
      notify,
    });

    await tracker.evaluate();
    expect(setDockBadge).toHaveBeenCalledWith('');

    snapshot.attentionRequests.push(request);
    snapshot.failedRuns.push({ id: 'run-3', error: 'Process exited 1' });

    await tracker.evaluate();
    expect(setDockBadge).toHaveBeenCalledWith('1');
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ target: request.target, kind: 'attention' }),
    );
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'run-3', kind: 'failed' }),
    );

    focused = true;
    snapshot.failedRuns.push({ id: 'run-4', error: 'Process exited 2' });
    await tracker.evaluate();
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('opens the exact child request even when the same step has a newer attempt', async () => {
    const notifications: NotificationItem[] = [];
    const setDockBadge = vi.fn();
    const tracker = new AttentionNotificationTracker({
      snapshotProvider: () => ({ attentionRequests: [], failedRuns: [] }),
      setDockBadge,
      isWindowFocused: () => false,
      notify: (item) => notifications.push(item),
    });
    await tracker.evaluate();
    const newer = {
      ...request,
      target: { ...request.target, managedExecutionId: 'attempt-2' },
    };
    const runs = [
      ...Array.from({ length: 1000 }, (_, i) => ({
        id: `unrelated-${i}`,
        status: 'completed',
        get executions() {
          throw new Error('Unrelated history accessed');
        },
      })),
      { id: 'parent', title: 'org/app#42', workflowName: 'Intake' },
      {
        id: 'child',
        workflowName: 'SDLC',
        executions: [
          { id: 'exec-1', label: 'Write the spec', input: 'do not include' },
        ],
      },
    ];
    const owned = createOwnedSnapshot(
      { requests: { current: () => [request, newer] } } as never,
      { runs: () => runs } as never,
    );
    await tracker.evaluate(owned);
    await tracker.evaluate(owned);
    expect(setDockBadge).toHaveBeenLastCalledWith('1');
    expect(notifications).toEqual(
      [request, newer].map(({ target }) => ({
        kind: 'attention',
        target,
        title: request.label,
        body: 'org/app#42 · SDLC · Write the spec',
      })),
    );
    const win = {
      isVisible: () => false,
      show: vi.fn(),
      hide: vi.fn(),
      focus: vi.fn(),
      loadURL: vi.fn().mockResolvedValue(undefined),
      webContents: {
        getURL: () => 'http://127.0.0.1:4310/runs',
        executeJavaScript: vi.fn().mockResolvedValue(undefined),
      },
      on: vi.fn(),
    };
    const origin = 'http://127.0.0.1:4310';
    const first = notifications[0];
    if (first.kind !== 'attention')
      throw new Error('Missing attention notification');
    await navigateToRun(win, origin, first.target);
    const path = paths.request(request.target, paths.runs('attention'));
    expect(win.show).toHaveBeenCalled();
    expect(win.webContents.executeJavaScript).toHaveBeenCalledWith(
      expect.stringContaining(path),
    );
    win.webContents.getURL = () => origin + '0/';
    await navigateToRun(win, origin, first.target);
    expect(win.webContents.executeJavaScript).toHaveBeenCalledTimes(1);
    expect(win.loadURL).toHaveBeenCalledWith(origin + path);
  });

  it('retains full resource targets even outside the attached engine’s recent runs page', async () => {
    const resource = {
      ...request,
      target: {
        kind: 'resource',
        runId: 'child',
        executionId: 'exec-1',
        workId: 'work-1',
        attempt: 3,
      },
    };
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json([
          { result: { data: { items: [resource], total: 1 } } },
          { result: { data: [] } },
        ]),
      );
    try {
      const attached = await createAttachedSnapshotProvider(
        'http://127.0.0.1:4310',
      )();
      expect(attached.attentionRequests[0].target).toEqual(resource.target);
    } finally {
      fetch.mockRestore();
    }
  });

  it('retains failed runs in owned mode and tolerates an unreachable attached engine', async () => {
    const provider = createAttachedSnapshotProvider('http://127.0.0.1:99999');
    const snapshot = await provider();
    expect(snapshot.failedRuns).toEqual([]);

    const ownedSnap = createOwnedSnapshot(
      {
        requests: {
          current: () => [request],
        },
      } as never,
      {
        runs: () => [
          {
            id: 'run-fail-1',
            status: 'failed',
            title: 'My Run',
            error: 'Failed step',
          },
        ],
      } as never,
    );
    expect(ownedSnap.attentionRequests[0].label).toBe(request.label);
    expect(ownedSnap.failedRuns[0].id).toBe('run-fail-1');
  });
});

describe('window & navigation', () => {
  it('creates main window with prevention of quit on close', () => {
    let isQuitting = false;
    const listeners: Record<
      string,
      ((event?: { preventDefault: () => void }) => void)[]
    > = {};
    const webContentsListeners: Record<string, (() => void)[]> = {};
    const insertCSS = vi.fn().mockResolvedValue('');
    const winMock = {
      show: vi.fn(),
      hide: vi.fn(),
      once: (event: string, fn: () => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      },
      on: (event: string, fn: (e?: { preventDefault: () => void }) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      },
      webContents: {
        setWindowOpenHandler: vi.fn(),
        insertCSS,
        on: (event: string, fn: () => void) => {
          webContentsListeners[event] = webContentsListeners[event] || [];
          webContentsListeners[event].push(fn);
        },
      },
      loadURL: vi.fn().mockResolvedValue(undefined),
    };

    const ctor = vi.fn().mockImplementation(() => winMock);

    const win = createMainWindow({
      uiUrl: 'http://127.0.0.1:4310',
      isQuitting: () => isQuitting,
      BrowserWindowConstructor: ctor as never,
    });

    expect(win).toBe(winMock);
    expect(ctor).toHaveBeenCalledWith({
      width: 1280,
      height: 840,
      minWidth: 800,
      minHeight: 600,
      title: '',
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 14, y: 10 },
      backgroundColor: '#1a1a1a',
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: join(
          import.meta.dirname,
          '../packages/desktop/src/preload.cjs',
        ),
        additionalArguments: ['--interlock-ui-origin=http://127.0.0.1:4310'],
      },
    });
    expect(winMock.loadURL).toHaveBeenCalledWith('http://127.0.0.1:4310');

    const preventTitleDefault = vi.fn();
    listeners['page-title-updated']?.[0]?.({
      preventDefault: preventTitleDefault,
    });
    expect(preventTitleDefault).toHaveBeenCalled();

    webContentsListeners['dom-ready']?.[0]?.();
    expect(insertCSS).toHaveBeenCalledWith(DESKTOP_TITLEBAR_CSS);

    const preventDefault = vi.fn();
    listeners.close?.[0]?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(winMock.hide).toHaveBeenCalled();

    isQuitting = true;
    const preventDefault2 = vi.fn();
    listeners.close?.[0]?.({ preventDefault: preventDefault2 });
    expect(preventDefault2).not.toHaveBeenCalled();
  });

  it('navigates to run using SPA history pushState when on matching origin', async () => {
    const executedScripts: string[] = [];
    const winMock = {
      isVisible: () => true,
      show: vi.fn(),
      hide: vi.fn(),
      focus: vi.fn(),
      loadURL: vi.fn().mockResolvedValue(undefined),
      webContents: {
        getURL: () => 'http://127.0.0.1:4310/',
        executeJavaScript: vi.fn().mockImplementation((script: string) => {
          executedScripts.push(script);
          return Promise.resolve();
        }),
      },
      on: vi.fn(),
    };

    await navigateToRun(winMock, 'http://127.0.0.1:4310', 'test-run-id');
    expect(winMock.focus).toHaveBeenCalled();
    expect(executedScripts).toHaveLength(1);
    expect(executedScripts[0]).toContain('/runs/test-run-id');
    expect(winMock.loadURL).not.toHaveBeenCalled();

    const winOther = {
      ...winMock,
      webContents: {
        ...winMock.webContents,
        getURL: () => 'about:blank',
      },
    };
    await navigateToRun(winOther, 'http://127.0.0.1:4310', 'run-external');
    expect(winOther.loadURL).toHaveBeenCalledWith(
      'http://127.0.0.1:4310/runs/run-external',
    );
  });
});

describe('cliInstall & bin wrapper', () => {
  it('has executable bin/interlock shell wrapper', () => {
    const binPath = resolveBundledCliWrapper({ isPackaged: false });
    const stat = statSync(binPath);
    expect(stat.isFile()).toBe(true);
    expect(stat.mode & 0o111).not.toBe(0);
  });

  it('configures electron-builder with appId and mac targets', () => {
    const electronBuilderConfig = createDesktopBuilderConfig();
    expect(electronBuilderConfig.appId).toBe('com.typeof.interlock');
    expect(electronBuilderConfig.productName).toBe('Interlock');
    expect(electronBuilderConfig.buildVersion).toBe(VERSION);
    expect(electronBuilderConfig.directories.output).toBe('release');
    expect(electronBuilderConfig.directories.buildResources).toBe('build');
    expect(electronBuilderConfig.mac.icon).toBe('build/icon.icns');
    expect(electronBuilderConfig.mac.notarize).toBe(true);
    expect(electronBuilderConfig.mac.target).toEqual([
      { target: 'dmg', arch: ['arm64', 'x64'] },
      { target: 'zip', arch: ['arm64', 'x64'] },
    ]);
  });

  it('installs symlink in target directory and supports administrator fallback', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'cli-install-test-'));
    const sourcePath = join(tempDir, 'source-interlock');
    const targetPath = join(tempDir, 'bin', 'interlock');
    writeFileSync(sourcePath, '#!/bin/sh\n');

    try {
      const res = installCliCommandInPath({ sourcePath, targetPath });
      expect(res.installedPath).toBe(targetPath);
      expect(statSync(targetPath).isFile()).toBe(true);

      const readOnlyDir = join(tempDir, 'readonly');
      mkdirSync(readOnlyDir, { recursive: true });
      chmodSync(readOnlyDir, 0o555);

      const execAdmin = vi.fn();
      const errorRes = installCliCommandInPath({
        sourcePath,
        targetPath: join(readOnlyDir, 'sub', 'interlock'),
        execAdmin,
      });
      expect(execAdmin).toHaveBeenCalled();
      expect(errorRes.installedPath).toBe(
        join(readOnlyDir, 'sub', 'interlock'),
      );
      chmodSync(readOnlyDir, 0o755);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe('menus', () => {
  it('builds tray and app menu templates displaying engine status and attention count', () => {
    const trayMenu = buildTrayMenuTemplate({
      mode: 'owned',
      port: 4310,
      workdir: '/Users/test/workspace',
      attentionCount: 3,
      activeRunCount: 1,
      updaterStatus: { state: 'downloaded', version: '1.0.1' },
      onOpenWindow: vi.fn(),
      onChangeWorkdir: vi.fn(),
      onInstallCli: vi.fn(),
      onCheckUpdates: vi.fn(),
      onApplyUpdate: vi.fn(),
      onCancelRestart: vi.fn(),
      onQuit: vi.fn(),
    });

    const labels = trayMenu.map((item) => item.label);
    expect(labels).toContain('Interlock Engine: Owned (:4310)');
    expect(labels).toContain('Runs Needing Attention: 3');
    expect(labels).toContain('Working Directory: /Users/test/workspace');
    expect(labels).toContain('Update Ready — Restart After Runs');

    const menuOptions = {
      mode: 'attached' as const,
      port: 4310,
      workdir: '/Users/test/workspace',
      onOpenWindow: vi.fn(),
      onChangeWorkdir: vi.fn(),
      onInstallCli: vi.fn(),
      onCheckUpdates: vi.fn(),
      onApplyUpdate: vi.fn(),
      onCancelRestart: vi.fn(),
      onQuit: vi.fn(),
    };
    const appMenu = buildAppMenuTemplate(menuOptions);
    for (const items of [
      appMenu[0].submenu,
      buildTrayMenuTemplate(menuOptions),
    ]) {
      const action = items?.find((item) => item.label === 'Check for Updates…');
      expect(action).toEqual({
        label: 'Check for Updates…',
        click: menuOptions.onCheckUpdates,
      });
      action?.click?.();
    }
    expect(menuOptions.onCheckUpdates).toHaveBeenCalledTimes(2);
    for (const [state, label] of [
      ['checking', 'Checking for Updates…'],
      ['available', 'Downloading Update…'],
    ]) {
      const options = { ...menuOptions, updaterStatus: { state } };
      const item = { label, enabled: false };
      expect(buildTrayMenuTemplate(options)).toContainEqual(item);
      expect(buildAppMenuTemplate(options)[0].submenu).toContainEqual(item);
    }
    const queued = buildTrayMenuTemplate({
      ...menuOptions,
      updaterStatus: { state: 'downloaded', restartDeferred: true },
    });
    queued.find((item) => item.label === 'Cancel Scheduled Restart')?.click?.();
    expect(menuOptions.onCancelRestart).toHaveBeenCalledOnce();

    expect(DESKTOP_VERSION).toBe(VERSION);
    expect(TRAY_ICON_1X_DATA_URL).toMatch(/^data:image\/png;base64,/);
    expect(TRAY_ICON_2X_DATA_URL).toMatch(/^data:image\/png;base64,/);
    expect(appMenu.find((item) => item.label === 'Interlock')).toBeDefined();
    expect(appMenu.find((item) => item.label === 'Edit')).toBeDefined();
  });
});
