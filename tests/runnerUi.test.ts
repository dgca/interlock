// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  executorProfileSchema,
  type PendingRunnerPairing,
  type RunnerHarness,
} from '@interlock/core';
import {
  HostedAuthContext,
  type SessionPrincipal,
} from '../packages/ui/src/lib/auth';
import { ExecutorSelect } from '../packages/ui/src/features/executors/ExecutorSelect';
import { Harnesses } from '../packages/ui/src/features/executors/Harnesses';
import { NodeExecutorSelect } from '../packages/ui/src/features/executors/NodeExecutorSelect';
import { PendingRunnerPairings } from '../packages/ui/src/features/executors/PendingRunnerPairings';
import {
  harnessAvailability,
  isAvailableHarness,
  isRunnerProfile,
  runnerHarnessLabel,
  type HarnessProfile,
} from '../packages/ui/src/features/executors/harnessProfiles';
import { createQueryClient, trpc } from '../packages/ui/src/lib/query';
import { UiTestProvider } from './uiTestProvider';

const rpc = vi.hoisted(() => ({
  pendingRunners: vi.fn(),
  approveRunner: vi.fn(),
  denyRunner: vi.fn(),
  profiles: vi.fn(),
  executorSettings: vi.fn(),
  manageExecutor: vi.fn(),
  models: vi.fn(),
  modelAliasesRead: vi.fn(),
  connection: vi.fn(),
}));

vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    api: mockRpcClient({
      connection: { query: rpc.connection },
      runners: {
        pending: { query: rpc.pendingRunners },
        approve: { mutate: rpc.approveRunner },
        deny: { mutate: rpc.denyRunner },
      },
      executors: {
        profiles: { query: rpc.profiles },
        settings: { query: rpc.executorSettings },
        manage: { mutate: rpc.manageExecutor },
        models: { query: rpc.models },
      },
      modelAliases: {
        read: { query: rpc.modelAliasesRead },
      },
    }),
    errorMessage: (error: unknown) =>
      error instanceof Error ? error.message : String(error),
  };
});

let root: Root;
let container: HTMLDivElement;

async function flush(fn: () => void = () => {}) {
  await act(async () => {
    fn();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function findButton(label: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === label,
  );
}

function selectByLabel(label: string): HTMLSelectElement {
  return [...document.querySelectorAll<HTMLSelectElement>('select')].find(
    (el) =>
      el.getAttribute('aria-label') === label ||
      document
        .querySelector(`label[for="${el.id}"]`)
        ?.textContent?.replace(/\s*\*$/, '') === label,
  )!;
}

function makePending(
  overrides: Partial<PendingRunnerPairing> = {},
): PendingRunnerPairing {
  return {
    pairId: 'pair-1',
    code: 'ABCD-1234',
    name: 'Studio MacBook',
    clientId: 'client-macbook',
    root: '/Users/dev/workspace',
    harnesses: ['claude-code', 'codex'],
    defaultHarness: 'claude-code',
    createdAt: '2026-12-10T10:00:00.000Z',
    expiresAt: '2026-12-10T10:15:00.000Z',
    ...overrides,
  };
}

function makeRunnerProfile(
  overrides: {
    id?: string;
    name?: string;
    enabled?: boolean;
    online?: boolean;
    runnerHarness?: RunnerHarness;
    harnesses?: RunnerHarness[];
    root?: string;
  } = {},
): HarnessProfile {
  const online = overrides.online ?? true;
  return {
    ...executorProfileSchema.parse({
      id: overrides.id ?? 'studio-macbook',
      harness: 'custom',
      name: overrides.name ?? 'Studio MacBook',
      enabled: overrides.enabled ?? true,
      mode: 'launcher',
      transport: 'pull',
      runner: true,
      ...(overrides.runnerHarness
        ? { runnerHarness: overrides.runnerHarness }
        : {}),
    }),
    detection: {
      status: online ? 'detected' : 'unavailable',
      ...(online
        ? { command: 'pull' as const }
        : {
            message:
              'launcher_client_offline: no launcher client has polled in the last 60 seconds',
          }),
      client: {
        credential: false,
        paired: true,
        tokenId: 'tok-runner-1',
        clientId: 'client-macbook',
        ...(overrides.harnesses !== undefined
          ? { harnesses: overrides.harnesses }
          : { harnesses: ['claude-code', 'codex'] }),
        ...(overrides.root !== undefined
          ? { root: overrides.root }
          : { root: '/Users/dev/workspace' }),
      },
    },
  } as unknown as HarnessProfile;
}

function withPrincipal(
  node: ReturnType<typeof h>,
  principal?: SessionPrincipal,
) {
  return principal
    ? h(
        HostedAuthContext.Provider,
        { value: { signOut: async () => {}, principal } },
        node,
      )
    : node;
}

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  rpc.pendingRunners.mockReset().mockResolvedValue([]);
  rpc.approveRunner.mockReset();
  rpc.denyRunner.mockReset();
  rpc.profiles.mockReset().mockResolvedValue([]);
  rpc.executorSettings.mockReset().mockResolvedValue({
    revision: 0,
    concurrency: 3,
    defaultPermissions: 'standard',
  });
  rpc.manageExecutor.mockReset();
  rpc.models.mockReset().mockResolvedValue({
    status: 'unavailable',
    models: [],
    truncated: false,
  });
  rpc.modelAliasesRead.mockReset().mockResolvedValue({
    items: [],
    truncated: false,
  });
  rpc.connection.mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await flush(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('harnessProfiles runner helpers', () => {
  it('identifies runner profiles and formats harness labels', () => {
    const runner = makeRunnerProfile();
    const customPull = {
      ...executorProfileSchema.parse({
        id: 'custom-pull',
        harness: 'custom',
        name: 'Custom pull',
        enabled: true,
        mode: 'launcher',
        transport: 'pull',
      }),
      detection: { status: 'unavailable' as const, message: 'offline' },
    } as HarnessProfile;

    expect(isRunnerProfile(runner)).toBe(true);
    expect(isRunnerProfile(customPull)).toBe(false);
    expect(runnerHarnessLabel('claude-code')).toBe('Claude Code');
    expect(runnerHarnessLabel('codex')).toBe('Codex');
    expect(runnerHarnessLabel('pi')).toBe('Pi');
  });

  it('keeps enabled offline runner profiles available with offline label, and marks disabled ones disabled', () => {
    const onlineEnabled = makeRunnerProfile({ enabled: true, online: true });
    const offlineEnabled = makeRunnerProfile({ enabled: true, online: false });
    const offlineDisabled = makeRunnerProfile({
      enabled: false,
      online: false,
    });
    const nonRunnerOffline = {
      ...executorProfileSchema.parse({
        id: 'custom-pull',
        harness: 'custom',
        name: 'Custom pull',
        enabled: true,
        mode: 'launcher',
        transport: 'pull',
      }),
      detection: { status: 'unavailable' as const, message: 'offline' },
    } as HarnessProfile;

    expect(harnessAvailability(onlineEnabled)).toBeUndefined();
    expect(isAvailableHarness(onlineEnabled)).toBe(true);

    expect(harnessAvailability(offlineEnabled)).toBe('offline');
    expect(isAvailableHarness(offlineEnabled)).toBe(true);

    expect(harnessAvailability(offlineDisabled)).toBe('disabled');
    expect(isAvailableHarness(offlineDisabled)).toBe(false);

    expect(harnessAvailability(nonRunnerOffline)).toBe('unavailable');
    expect(isAvailableHarness(nonRunnerOffline)).toBe(false);
  });
});

describe('PendingRunnerPairings', () => {
  it('renders nothing when there are no pending pairings', async () => {
    rpc.pendingRunners.mockResolvedValueOnce([]);

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          withPrincipal(h(PendingRunnerPairings), {
            name: 'bootstrap',
            scope: 'admin',
          }),
        ),
      );
    });

    expect(rpc.pendingRunners).toHaveBeenCalledTimes(1);
    expect(container.querySelector('section')).toBeNull();
    expect(container.textContent).not.toContain('Pending runner pairings');
  });

  it('renders pending details, allows choosing a default harness, approves, and invalidates queries', async () => {
    const client = createQueryClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const pending = makePending();
    rpc.pendingRunners.mockResolvedValueOnce([pending]).mockResolvedValue([]);
    rpc.approveRunner.mockResolvedValueOnce({
      profile: makeRunnerProfile({ runnerHarness: 'codex', online: false }),
      token: {
        id: 'tok-1',
        name: 'runner: Studio MacBook',
        scope: 'execute',
        createdAt: '2026-12-10T10:01:00.000Z',
        lastUsedAt: null,
        revokedAt: null,
      },
    });

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          { client },
          withPrincipal(h(PendingRunnerPairings), {
            name: 'bootstrap',
            scope: 'admin',
          }),
        ),
      );
    });

    expect(container.textContent).toContain('Pending runner pairings');
    expect(container.textContent).toContain('Studio MacBook');
    expect(container.textContent).toContain('ABCD-1234');
    expect(container.textContent).toContain('Claude Code');
    expect(container.textContent).toContain('Codex');
    expect(container.textContent).toContain('/Users/dev/workspace');

    const harnessSelect = selectByLabel('Default harness for Studio MacBook');
    expect(harnessSelect.value).toBe('claude-code');

    await flush(() => {
      harnessSelect.value = 'codex';
      harnessSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(harnessSelect.value).toBe('codex');

    await flush(() => findButton('Approve')!.click());

    expect(rpc.approveRunner).toHaveBeenCalledWith({
      pairId: 'pair-1',
      runnerHarness: 'codex',
    });
    expect(invalidateSpy).toHaveBeenCalledWith(
      trpc.runners.pending.queryFilter(),
    );
    expect(invalidateSpy).toHaveBeenCalledWith(
      trpc.executors.profiles.queryFilter(),
    );
  });

  it('denies a pending pairing and shows empty-harness hint when harnesses is empty', async () => {
    const client = createQueryClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    rpc.pendingRunners
      .mockResolvedValueOnce([
        makePending({
          pairId: 'pair-empty',
          code: 'WXYZ-9876',
          name: 'Minimal Box',
          harnesses: [],
          defaultHarness: undefined,
        }),
      ])
      .mockResolvedValue([]);
    rpc.denyRunner.mockResolvedValueOnce({ denied: true });

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          { client },
          withPrincipal(h(PendingRunnerPairings), {
            name: 'bootstrap',
            scope: 'admin',
          }),
        ),
      );
    });

    expect(container.textContent).toContain('No harnesses detected');
    expect(container.querySelector('select')).toBeNull();

    await flush(() => findButton('Deny')!.click());

    expect(rpc.denyRunner).toHaveBeenCalledWith({ pairId: 'pair-empty' });
    expect(invalidateSpy).toHaveBeenCalledWith(
      trpc.runners.pending.queryFilter(),
    );
  });

  it('displays an inline ActionError when approval fails', async () => {
    rpc.pendingRunners.mockResolvedValue([makePending()]);
    rpc.approveRunner.mockRejectedValueOnce(
      new Error('Pairing request has expired'),
    );

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          withPrincipal(h(PendingRunnerPairings), {
            name: 'bootstrap',
            scope: 'admin',
          }),
        ),
      );
    });

    await flush(() => findButton('Approve')!.click());

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Pairing request has expired');
  });

  it('does not query runners.pending or render for non-admin operate principals', async () => {
    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          withPrincipal(h(PendingRunnerPairings), {
            name: 'alice-ops',
            scope: 'operate',
          }),
        ),
      );
    });

    expect(rpc.pendingRunners).not.toHaveBeenCalled();
    expect(container.querySelector('section')).toBeNull();
    expect(container.textContent).not.toContain('Pending runner pairings');
  });
});

describe('Harnesses with paired runner profiles', () => {
  it('renders Online and Offline runner profiles, enables toggling while offline, and shows RunnerProfileDetails', async () => {
    const onlineRunner = makeRunnerProfile({
      id: 'online-mac',
      name: 'Online Mac',
      enabled: true,
      online: true,
      runnerHarness: 'codex',
      harnesses: ['claude-code', 'codex'],
      root: '/Users/dev/online',
    });
    const offlineRunner = makeRunnerProfile({
      id: 'offline-linux',
      name: 'Offline Linux',
      enabled: true,
      online: false,
      runnerHarness: 'claude-code',
      harnesses: ['claude-code', 'pi'],
      root: '/home/dev/offline',
    });

    rpc.profiles.mockResolvedValue([onlineRunner, offlineRunner]);
    rpc.manageExecutor.mockImplementation(
      ({ profile }: { profile: Record<string, unknown> }) =>
        Promise.resolve({
          ...profile,
          revision: Number(profile.expectedRevision ?? 0) + 1,
        }),
    );

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          { env: 'test' },
          h(
            MemoryRouter,
            { initialEntries: ['/settings/ai'] },
            withPrincipal(h(Harnesses, { hosted: true }), {
              name: 'bootstrap',
              scope: 'admin',
            }),
          ),
        ),
      );
    });

    expect(container.textContent).toContain('Online Mac');
    expect(container.textContent).toContain('Offline Linux');
    expect(container.textContent).toContain('Remote runner');
    expect(container.textContent).toContain('Online');
    expect(container.textContent).toContain('Offline');
    expect(container.textContent).toContain('/Users/dev/online');
    expect(container.textContent).toContain('/home/dev/offline');
    expect(container.textContent).toContain('Claude Code');
    expect(container.textContent).toContain('Codex');
    expect(container.textContent).toContain('Pi');
    expect(container.textContent).toContain(
      'Runner is offline. Start it with interlock runner start on the runner machine.',
    );
    expect(container.textContent).not.toContain('Setup instructions');

    // Toggle Switch on the Offline runner profile.
    const offlineSwitch = container.querySelector<HTMLInputElement>(
      'input[aria-label="Enable Offline Linux"]',
    )!;
    expect(offlineSwitch).not.toBeNull();
    expect(offlineSwitch.checked).toBe(true);
    await flush(() => offlineSwitch.click());
    expect(rpc.manageExecutor).toHaveBeenCalledTimes(1);
    const toggleCall = rpc.manageExecutor.mock.calls[0]?.[0] as {
      action: string;
      profile: { id: string; enabled: boolean };
    };
    expect(toggleCall.action).toBe('save');
    expect(toggleCall.profile.id).toBe('offline-linux');
    expect(toggleCall.profile.enabled).toBe(false);

    // Open Advanced settings on the Online runner and inspect RunnerProfileDetails.
    const editBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Advanced settings for Online Mac"]',
    )!;
    await flush(() => editBtn.click());

    expect(document.body.textContent).not.toContain('Edit integration');
    const tokensLink = document.querySelector<HTMLAnchorElement>(
      'a[href="/settings/tokens"]',
    );
    expect(tokensLink?.textContent).toBe('Manage access tokens');

    const defaultHarnessSelect = selectByLabel('Default harness');
    expect(defaultHarnessSelect.value).toBe('codex');
    await flush(() => {
      defaultHarnessSelect.value = 'claude-code';
      defaultHarnessSelect.dispatchEvent(
        new Event('change', { bubbles: true }),
      );
    });
    await flush(() => findButton('Save')!.click());

    const saveCall = rpc.manageExecutor.mock.calls.at(-1)?.[0] as {
      action: string;
      profile: { id: string; runnerHarness?: string };
    };
    expect(saveCall.action).toBe('save');
    expect(saveCall.profile.id).toBe('online-mac');
    expect(saveCall.profile.runnerHarness).toBe('claude-code');
  });

  it('mentions remote runner pairing in the hosted empty state while keeping expected title and button', async () => {
    rpc.profiles.mockResolvedValue([]);

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(
            MemoryRouter,
            { initialEntries: ['/settings/ai'] },
            withPrincipal(h(Harnesses, { hosted: true }), {
              name: 'bootstrap',
              scope: 'admin',
            }),
          ),
        ),
      );
    });

    expect(container.textContent).toContain('No integrations configured');
    expect(container.textContent).toContain('interlock runner pair <url>');
    expect(
      container.querySelector('a[aria-label="Add integration"]'),
    ).toBeTruthy();
  });

  it('falls back to the first reported harness when defaultHarness is not reported and links buttons to the runner name', async () => {
    rpc.pendingRunners.mockResolvedValue([
      makePending({
        pairId: 'pair-mismatch',
        name: 'Build Box',
        harnesses: ['claude-code', 'codex'],
        defaultHarness: 'pi',
      }),
    ]);
    rpc.approveRunner.mockResolvedValue({
      profileId: 'build-box',
      clientId: 'client-macbook',
      tokenId: 'tok-3',
      harnesses: ['claude-code', 'codex'],
      runnerHarness: 'claude-code',
    });

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          withPrincipal(h(PendingRunnerPairings), {
            name: 'bootstrap',
            scope: 'admin',
          }),
        ),
      );
    });

    const select = selectByLabel('Default harness for Build Box');
    expect(select.value).toBe('claude-code');

    const approveBtn = findButton('Approve')!;
    const denyBtn = findButton('Deny')!;
    const describedById = approveBtn.getAttribute('aria-describedby');
    expect(describedById).toBeTruthy();
    expect(denyBtn.getAttribute('aria-describedby')).toBe(describedById);
    expect(
      container.querySelector(`#${CSS.escape(describedById!)}`)?.textContent,
    ).toBe('Build Box');

    await flush(() => approveBtn.click());
    expect(rpc.approveRunner).toHaveBeenCalledWith({
      pairId: 'pair-mismatch',
      runnerHarness: 'claude-code',
    });
  });

  it('shows disabled runner guidance when a runner is offline and disabled', async () => {
    rpc.profiles.mockResolvedValue([
      makeRunnerProfile({
        id: 'disabled-runner',
        name: 'Paused Runner',
        enabled: false,
        online: false,
      }),
    ]);

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(
            MemoryRouter,
            { initialEntries: ['/settings/ai'] },
            withPrincipal(h(Harnesses, { hosted: true }), {
              name: 'bootstrap',
              scope: 'admin',
            }),
          ),
        ),
      );
    });

    expect(container.textContent).toContain(
      'Runner is disabled. Enable it before starting interlock runner start.',
    );
    expect(container.textContent).not.toContain('Runner is offline.');
  });
});

describe('offline runner selection in workflow and node pickers', () => {
  it('labels enabled offline runners as offline and excludes disabled runners in both ExecutorSelect and NodeExecutorSelect', async () => {
    const profiles = [
      makeRunnerProfile({
        id: 'online-mac',
        name: 'Online Mac',
        enabled: true,
        online: true,
      }),
      makeRunnerProfile({
        id: 'offline-mac',
        name: 'Offline Mac',
        enabled: true,
        online: false,
      }),
      makeRunnerProfile({
        id: 'disabled-mac',
        name: 'Disabled Mac',
        enabled: false,
        online: false,
      }),
    ];
    rpc.profiles.mockResolvedValue(profiles);

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(
            MemoryRouter,
            {},
            h(ExecutorSelect, {
              value: null,
              onChange: () => {},
            }),
          ),
        ),
      );
    });

    const workflowOptions = [
      ...container.querySelectorAll<HTMLOptionElement>('option'),
    ].map((option) => option.textContent?.trim());
    expect(workflowOptions).toContain('Online Mac');
    expect(workflowOptions).toContain('Offline Mac · offline');
    expect(
      workflowOptions.some((label) => label?.includes('Disabled Mac')),
    ).toBe(false);

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(
            MemoryRouter,
            {},
            h(NodeExecutorSelect, {
              node: {
                id: 'step-1',
                kind: 'agent',
                label: 'Review',
                position: { x: 0, y: 0 },
                inputSchema: {},
                outputSchema: {},
                prompt: 'Review changes',
                context: {
                  mode: 'current',
                  tools: [],
                  skills: [],
                  instructions: '',
                },
                maxAttempts: 2,
              },
              enabled: true,
              onChange: () => {},
              connectedSettings: null,
            }),
          ),
        ),
      );
    });

    const input = container.querySelector<HTMLInputElement>(
      'input[aria-haspopup="listbox"]',
    )!;
    expect(input).not.toBeNull();
    await flush(() => {
      input.focus();
      input.click();
    });

    const nodeOptions = [
      ...document.body.querySelectorAll<HTMLElement>('[role="option"]'),
    ].map((option) => option.textContent?.trim());
    expect(nodeOptions).toContain('Online Mac');
    expect(nodeOptions).toContain('Offline Mac · offline');
    expect(nodeOptions.some((label) => label?.includes('Disabled Mac'))).toBe(
      false,
    );
  });
});
