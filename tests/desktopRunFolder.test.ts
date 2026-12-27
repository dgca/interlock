import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { bindSettings } from '../packages/desktop/src/settingsBridge';

const verify = vi.hoisted(() =>
  vi.fn<(file: string, args: string[]) => { status: number }>(),
);
vi.mock('electron', () => ({}));
vi.mock('node:fs', () => ({
  accessSync: vi.fn(),
  constants: { X_OK: 1 },
  lstatSync: () => ({ isFile: () => true }),
}));
vi.mock('node:child_process', () => ({ spawnSync: verify }));

it('rechecks the main frame, owned engine, switch state and helper at open', () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const origin = 'http://127.0.0.1:4310';
  const frame = { origin };
  const contents = {
    mainFrame: frame,
    ipc: { handle: handlers.set.bind(handlers) },
  };
  const event = { senderFrame: frame };
  const open = vi.fn();
  const mode = { value: 'local' };
  let engine = { startupSettings: { mode }, folders: { open } };
  let connection = 'owned';
  const lifecycle = {
    getMode: () => connection,
    getEngineUrl: () => origin,
    getOwnedEngine: () => engine,
  };
  const change = { busy: false };
  const id = randomUUID();
  const descriptor = Object.getOwnPropertyDescriptors(process);
  try {
    Object.defineProperty(process, 'platform', {
      value: 'darwin',
      configurable: true,
    });
    Object.defineProperty(process, 'resourcesPath', {
      value: '/fixture',
      configurable: true,
    });
    vi.stubGlobal('INTERLOCK_SIGNING_TEAM', 'EXAMPLE');
    bindSettings(
      ...([
        { webContents: contents },
        lifecycle,
        change,
        { blocked: () => false },
      ] as unknown as Parameters<typeof bindSettings>),
    );
    const can = handlers.get('settings:canOpenRunFolder')!;
    const invoke = handlers.get('settings:openRunFolder')!;
    verify.mockReturnValue({ status: 0 });
    expect(can(event)).toBe(true);
    expect(verify.mock.calls[0][1].join(' ')).toContain(
      'certificate leaf[subject.OU] = "EXAMPLE"',
    );
    const denied = (sender: unknown = event) => {
      expect(can(sender)).toBe(false);
      expect(() => invoke(sender, id)).toThrow();
    };
    denied({ senderFrame: { origin } });
    denied({ senderFrame: null });
    frame.origin = 'https://example.invalid';
    denied();
    frame.origin = origin;
    connection = 'attached';
    denied();
    connection = 'owned';
    mode.value = 'hosted';
    denied();
    mode.value = 'local';
    change.busy = true;
    denied();
    change.busy = false;
    verify.mockReturnValue({ status: 1 });
    denied();
    verify.mockReturnValue({ status: 0 });
    expect(() => invoke(event, '/other/path')).toThrow();
    engine = { ...engine };
    expect(() => invoke(event, id)).toThrow();
    expect(open).not.toHaveBeenCalled();
    expect(can(event)).toBe(true);
    invoke(event, id);
    expect(open).toHaveBeenCalledWith(id, '/fixture/bin/interlock-open-run');
  } finally {
    vi.unstubAllGlobals();
    Object.defineProperty(process, 'platform', descriptor.platform);
    if (descriptor.resourcesPath)
      Object.defineProperty(process, 'resourcesPath', descriptor.resourcesPath);
    else Reflect.deleteProperty(process, 'resourcesPath');
  }
});
