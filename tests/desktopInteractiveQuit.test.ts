import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { InteractiveQuit } from '../packages/desktop/src/interactiveQuit';
import {
  bindQuitBridge,
  type QuitBridge,
} from '../packages/desktop/src/quitBridge';
import { createMainWindow } from '../packages/desktop/src/window';

type BrowserWindow = Parameters<typeof bindQuitBridge>[0];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

class TestWindow extends EventEmitter {
  readonly webContents = Object.assign(new EventEmitter(), {
    mainFrame: { origin: 'http://localhost' },
    isLoadingMainFrame: () => false,
    executeJavaScript: vi.fn(() => Promise.resolve(true)),
  });
  destroyed = false;
  isDestroyed = () => this.destroyed;
  isMinimized = () => false;
  focus = vi.fn();
  show = vi.fn();
  close = vi.fn();
  asWindow = () => this as unknown as BrowserWindow;

  finishClose() {
    this.destroyed = true;
    this.emit('closed');
  }

  vetoClose() {
    this.webContents.emit('will-prevent-unload');
  }
}

function fixture() {
  const main = new TestWindow();
  const secondary = new TestWindow();
  const open = [main, secondary];
  const bridge = {
    ask: vi.fn<QuitBridge['ask']>(() => Promise.resolve('clean')),
    allowClose: vi.fn(),
    clear: vi.fn(),
  } satisfies QuitBridge;
  const event = () => ({ preventDefault: vi.fn() });
  const opts = {
    windows: () =>
      open
        .filter((window) => !window.destroyed)
        .map((window) => window.asWindow()),
    mainWindow: main.asWindow,
    bridge: (window: BrowserWindow) =>
      window === main.asWindow() ? bridge : undefined,
    origin: () => 'http://localhost',
    blocked: vi.fn(() => false),
    dismissCommandLine: vi.fn(() => true),
    confirmActiveRuns: vi.fn(() => true),
    explainRefusal: vi.fn(),
    quiesce: vi.fn(),
    stop: vi.fn(() => Promise.resolve()),
    reportStopError: vi.fn(),
    quit: vi.fn(),
    exit: vi.fn(),
  };
  const quit = new InteractiveQuit(opts);
  const request = () => {
    const before = event();
    quit.beforeQuit(before);
    expect(before.preventDefault).toHaveBeenCalledOnce();
  };
  return { main, secondary, open, bridge, opts, quit, request, event };
}

it('keeps the engine running while Settings decides, when either prompt cancels, and when a window vetoes', async () => {
  const { main, secondary, bridge, opts, quit, request } = fixture();
  const choice = deferred<'cancel'>();
  bridge.ask.mockResolvedValueOnce('dirty').mockReturnValueOnce(choice.promise);
  request();
  await vi.waitFor(() => expect(bridge.ask).toHaveBeenCalledTimes(2));
  request();
  expect(bridge.ask).toHaveBeenCalledTimes(2);
  expect(opts.confirmActiveRuns).not.toHaveBeenCalled();
  expect(opts.stop).not.toHaveBeenCalled();
  choice.resolve('cancel');
  await vi.waitFor(() => expect(quit.active).toBe(false));

  bridge.ask.mockResolvedValueOnce('dirty').mockResolvedValueOnce('discard');
  opts.confirmActiveRuns.mockReturnValueOnce(false);
  request();
  await vi.waitFor(() => expect(quit.active).toBe(false));
  expect(bridge.allowClose).not.toHaveBeenCalled();

  bridge.ask.mockResolvedValueOnce('dirty').mockResolvedValueOnce('discard');
  request();
  await vi.waitFor(() => expect(secondary.close).toHaveBeenCalledOnce());
  secondary.vetoClose();
  await vi.waitFor(() => expect(quit.active).toBe(false));
  expect(opts.explainRefusal).toHaveBeenCalledWith(secondary);
  expect(main.close).not.toHaveBeenCalled();
  expect(opts.stop).not.toHaveBeenCalled();
  expect(opts.quit).not.toHaveBeenCalled();
});

it('dismisses the idle command line window before probing and stops once after every window closes', async () => {
  const { main, secondary, bridge, opts, quit, request, event } = fixture();
  opts.blocked.mockReturnValueOnce(true);
  request();
  await vi.waitFor(() => expect(quit.active).toBe(false));
  expect(opts.dismissCommandLine).not.toHaveBeenCalled();
  expect(opts.stop).not.toHaveBeenCalled();

  opts.dismissCommandLine.mockImplementation(() => {
    secondary.finishClose();
    return true;
  });
  const stopping = deferred<void>();
  opts.stop.mockReturnValueOnce(stopping.promise);
  bridge.ask.mockResolvedValueOnce('dirty').mockResolvedValueOnce('discard');
  request();
  await vi.waitFor(() => expect(main.close).toHaveBeenCalledOnce());
  expect(secondary.webContents.executeJavaScript).not.toHaveBeenCalled();
  expect(bridge.allowClose).toHaveBeenCalledOnce();
  expect(opts.stop).not.toHaveBeenCalled();
  main.finishClose();
  await vi.waitFor(() => expect(opts.quit).toHaveBeenCalledOnce());
  const willQuit = event();
  quit.willQuit(willQuit);
  expect(willQuit.preventDefault).toHaveBeenCalledOnce();
  expect(quit.finishing).toBe(true);
  expect(opts.quiesce).toHaveBeenCalledBefore(opts.stop);
  quit.willQuit(event());
  expect(opts.stop).toHaveBeenCalledOnce();
  expect(opts.quit).toHaveBeenCalledOnce();
  stopping.resolve();
  await vi.waitFor(() => expect(opts.quit).toHaveBeenCalledTimes(2));
  expect(opts.exit).not.toHaveBeenCalled();
});

it('refuses a save or unavailable renderer and reports a failed stop once after closure', async () => {
  const { main, secondary, bridge, opts, quit, request, event } = fixture();
  bridge.ask.mockResolvedValueOnce('blocked');
  request();
  await vi.waitFor(() => expect(quit.active).toBe(false));
  expect(opts.stop).not.toHaveBeenCalled();
  expect(main.close).not.toHaveBeenCalled();

  secondary.finishClose();
  main.close.mockImplementation(() => main.finishClose());
  const failure = new Error('stop failed');
  opts.stop.mockRejectedValueOnce(failure);
  request();
  await vi.waitFor(() => expect(opts.quit).toHaveBeenCalledOnce());
  quit.willQuit(event());
  await vi.waitFor(() => expect(opts.exit).toHaveBeenCalledWith(1));
  expect(opts.reportStopError).toHaveBeenCalledExactlyOnceWith(failure);
  expect(opts.reportStopError).toHaveBeenCalledBefore(opts.exit);
  expect(opts.quit).toHaveBeenCalledOnce();
});

it('releases a timed-out window check so a later quit can start', async () => {
  vi.useFakeTimers();
  try {
    const { main, secondary, opts, quit, request } = fixture();
    const stalled = deferred<boolean>();
    secondary.webContents.executeJavaScript.mockReturnValueOnce(
      stalled.promise,
    );
    request();
    await vi.advanceTimersByTimeAsync(0);
    expect(secondary.webContents.executeJavaScript).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(3000);
    expect(quit.active).toBe(false);
    expect(opts.explainRefusal).toHaveBeenCalledWith(secondary);
    expect(opts.stop).not.toHaveBeenCalled();
    stalled.resolve(true);

    secondary.close.mockImplementation(() => secondary.finishClose());
    main.close.mockImplementation(() => main.finishClose());
    request();
    await vi.advanceTimersByTimeAsync(0);
    expect(opts.quit).toHaveBeenCalledOnce();
    expect(opts.stop).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('accepts answers and close permission only for the expected renderer and attempt', async () => {
  const window = new TestWindow();
  const ipc = new EventEmitter();
  const frame = {
    origin: 'http://localhost',
    send: vi.fn(),
  };
  const contents = Object.assign(window.webContents, {
    ipc,
    mainFrame: frame,
    isDestroyed: () => false,
  });
  const bridge = bindQuitBridge(window.asWindow(), frame.origin);
  const event = () => ({ senderFrame: frame, returnValue: undefined });
  const foreign = {
    senderFrame: { origin: frame.origin },
    returnValue: undefined,
  };
  ipc.emit('quit:ready', foreign);
  expect(await bridge.ask('first', 'inspect')).toBe('clean');
  ipc.emit('quit:ready', event());
  const inspection = bridge.ask('second', 'inspect');
  expect(frame.send).toHaveBeenCalledWith('quit:request', 'second', 'inspect');
  ipc.emit('quit:answer', event(), 'first', 'inspect', 'clean');
  ipc.emit('quit:answer', foreign, 'second', 'inspect', 'clean');
  ipc.emit('quit:answer', event(), 'second', 'inspect', 'dirty');
  expect(await inspection).toBe('dirty');

  const confirmation = bridge.ask('second', 'confirm');
  ipc.emit('quit:answer', event(), 'second', 'confirm', 'discard');
  expect(await confirmation).toBe('discard');
  const early = event();
  ipc.emit('quit:close-permitted', early, 'second');
  expect(early.returnValue).toBe(false);
  bridge.allowClose('second');
  const authorized = event();
  ipc.emit('quit:close-permitted', authorized, 'second');
  expect(authorized.returnValue).toBe(true);
  ipc.emit('quit:close-permitted', foreign, 'second');
  expect(foreign.returnValue).toBe(false);

  contents.emit('did-start-navigation', {
    isMainFrame: true,
    isSameDocument: false,
  });
  const afterNavigation = event();
  ipc.emit('quit:close-permitted', afterNavigation, 'second');
  expect(afterNavigation.returnValue).toBe(false);
  const interrupted = bridge.ask('third', 'confirm');
  contents.emit('render-process-gone');
  expect(await interrupted).toBe('blocked');
});

it('gives same-origin secondary windows only the quit preload', () => {
  const setWindowOpenHandler =
    vi.fn<(handler: (details: { url: string }) => unknown) => void>();
  const openExternal = vi.fn();
  const window = {
    on: vi.fn(),
    once: vi.fn(),
    loadURL: vi.fn(),
    webContents: { setWindowOpenHandler },
  };
  createMainWindow({
    uiUrl: 'http://127.0.0.1:4310',
    isQuitting: () => false,
    openExternal,
    BrowserWindowConstructor: vi.fn(function () {
      return window;
    }) as never,
  });
  const open = setWindowOpenHandler.mock.calls[0][0];
  expect(open({ url: 'http://127.0.0.1:4310/settings/ai' })).toMatchObject({
    action: 'allow',
    overrideBrowserWindowOptions: {
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        preload: resolve(
          import.meta.dirname,
          '../packages/desktop/src/quitPreload.cjs',
        ),
        additionalArguments: ['--interlock-ui-origin=http://127.0.0.1:4310'],
      },
    },
  });
  expect(open({ url: 'http://127.0.0.1:43100/settings/ai' })).toEqual({
    action: 'deny',
  });
  expect(openExternal).toHaveBeenCalledExactlyOnceWith(
    'http://127.0.0.1:43100/settings/ai',
  );
});
