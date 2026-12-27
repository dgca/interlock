import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import type { CliManager } from '../packages/desktop/src/cliInstall.js';
import { CliWindow } from '../packages/desktop/src/cliWindow.js';

const create = vi.fn();

it('keeps one app-owned dialog across hidden windows, rejects other senders and blocks close during writes', async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const frame = { url: 'file:///fixture/cli.html' };
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: frame,
    setWindowOpenHandler: vi.fn(),
    ipc: {
      handle: handlers.set.bind(handlers),
      on: handlers.set.bind(handlers),
    },
  });
  const win = Object.assign(new EventEmitter(), {
    webContents: contents,
    loadFile: vi.fn().mockResolvedValue(undefined),
    focus: vi.fn(),
    close: vi.fn(),
    destroy: vi.fn(),
  });
  win.destroy.mockImplementation(() => win.emit('closed'));
  create.mockImplementation(function () {
    return win;
  });
  const parent = {
    isMinimized: () => true,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    isDestroyed: () => false,
    webContents: { send: vi.fn() },
  };
  const manager = {
    busy: false,
    inspect: vi.fn(),
    apply: vi.fn().mockResolvedValue('installed'),
    invalidate: vi.fn(),
  };
  let blocked = false;
  const dialog = new CliWindow(
    manager as unknown as CliManager,
    '/fixture/cli.html',
    () => blocked,
    create as unknown as ConstructorParameters<typeof CliWindow>[3],
    vi.fn(),
  );
  const open = () =>
    dialog.show(parent as unknown as Parameters<CliWindow['show']>[0]);
  open();
  open();
  expect(create).toHaveBeenCalledOnce();
  expect(parent.restore).toHaveBeenCalled();
  expect(win.focus).toHaveBeenCalled();
  const inspect = handlers.get('cli:inspect')!;
  const apply = handlers.get('cli:apply')!;
  const sender = { senderFrame: frame };
  expect(() => inspect({ senderFrame: { ...frame } })).toThrow();
  frame.url = 'https://example.invalid';
  expect(() => apply(sender, 'id', 'install')).toThrow();
  frame.url = 'file:///fixture/cli.html';
  expect(() => apply(sender, 'id', 'overwrite')).toThrow();
  const event = { preventDefault: vi.fn() };
  contents.emit('will-navigate', event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  blocked = true;
  expect(() => inspect(sender)).toThrow();
  blocked = false;
  expect(manager.apply).not.toHaveBeenCalled();
  inspect(sender);
  expect(manager.inspect).toHaveBeenLastCalledWith(false);
  await apply(sender, 'id', 'install');
  expect(parent.webContents.send).toHaveBeenCalledWith('cli:changed');
  manager.busy = true;
  win.emit('close', event);
  expect(event.preventDefault).toHaveBeenCalledTimes(2);
  handlers.get('cli:close')!(sender);
  expect(win.close).not.toHaveBeenCalled();
  expect(dialog.dismiss()).toBe(false);
  manager.busy = false;
  const pending = Promise.resolve().then(() => {
    expect(manager.invalidate).toHaveBeenCalledOnce();
    throw new Error('superseded');
  });
  manager.inspect.mockReturnValueOnce(pending);
  const refresh = inspect(sender, true);
  expect(manager.inspect).toHaveBeenLastCalledWith(true);
  expect(dialog.dismiss()).toBe(true);
  await expect(refresh).rejects.toThrow('superseded');
  expect(manager.invalidate).toHaveBeenCalledOnce();
  expect(() => apply(sender, 'id', 'install')).toThrow();
  expect(parent.focus).toHaveBeenCalled();
});
