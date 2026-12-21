// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executorProfileSchema } from '@interlock/core';
import { Sidebar } from '../packages/ui/src/components/Sidebar/Sidebar';
import { Harnesses } from '../packages/ui/src/features/executors/Harnesses';
import { IntegrationEditorRoute } from '../packages/ui/src/features/executors/IntegrationEditor';
import { ScriptApprovalSettings } from '../packages/ui/src/features/executors/ScriptApprovalSettings';
import { EnvironmentModeField } from '../packages/ui/src/features/variables/EnvironmentEditor';
import { createQueryClient, trpc } from '../packages/ui/src/lib/query';
import { UiTestProvider } from './uiTestProvider';

const rpc = vi.hoisted(() => ({
  connection: vi.fn(),
  profiles: vi.fn(),
  executorSettings: vi.fn(),
  manageExecutor: vi.fn(),
  scriptSettings: vi.fn(),
  saveScriptSettings: vi.fn(),
}));

vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    api: mockRpcClient({
      connection: { query: rpc.connection },
      executors: {
        profiles: { query: rpc.profiles },
        settings: { query: rpc.executorSettings },
        manage: { mutate: rpc.manageExecutor },
        models: { query: vi.fn() },
      },
      scripts: {
        settings: { query: rpc.scriptSettings },
        saveSettings: { mutate: rpc.saveScriptSettings },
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
  });
}

function builtInProfile(
  harness: 'claude-code' | 'codex' | 'pi',
  enabled = false,
) {
  const names = {
    'claude-code': 'Claude Code',
    codex: 'Codex',
    pi: 'Pi',
  };
  return {
    ...executorProfileSchema.parse({
      id: harness,
      harness,
      name: names[harness],
      enabled,
    }),
    detection: {
      status: enabled ? 'detected' : 'missing',
      message: `${names[harness]} CLI not found on PATH.`,
    },
  };
}

function customProfile(overrides: {
  id?: string;
  name?: string;
  enabled?: boolean;
  mode?: 'direct' | 'launcher';
  transport?: 'subprocess' | 'http' | 'pull';
  turnCommand?: string;
  launchUrl?: string;
}) {
  return {
    ...executorProfileSchema.parse({
      id: overrides.id ?? 'custom-remote',
      harness: 'custom',
      name: overrides.name ?? 'Remote pull worker',
      enabled: overrides.enabled ?? false,
      mode: overrides.mode ?? 'launcher',
      transport: overrides.transport ?? 'pull',
      ...(overrides.turnCommand ? { turnCommand: overrides.turnCommand } : {}),
      ...(overrides.launchUrl ? { launchUrl: overrides.launchUrl } : {}),
    }),
    detection: { status: 'detected' },
  };
}

function selectByLabel(label: string) {
  return [...container.querySelectorAll<HTMLSelectElement>('select')].find(
    (el) =>
      el.getAttribute('aria-label') === label ||
      container
        .querySelector(`label[for="${el.id}"]`)
        ?.textContent?.replace(/\s*\*$/, '') === label,
  )!;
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
  rpc.connection.mockReset();
  rpc.profiles.mockReset().mockResolvedValue([]);
  rpc.executorSettings.mockReset().mockResolvedValue({
    revision: 0,
    concurrency: 3,
  });
  rpc.manageExecutor.mockReset();
  rpc.scriptSettings.mockReset().mockResolvedValue({
    id: 'default',
    mode: 'imports',
  });
  rpc.saveScriptSettings.mockReset();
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

describe('Sidebar connection status label', () => {
  const baseProps = {
    page: 'workflows' as const,
    attentionFailures: [],
    connected: true,
    connectionError: false,
    engineHost: 'interlock.example.test',
  };

  it('renders Engine connected in hosted mode', async () => {
    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(MemoryRouter, {}, h(Sidebar, { ...baseProps, hosted: true })),
        ),
      );
    });

    const status = container.querySelector('footer[role="status"]');
    expect(status?.textContent).toContain('Engine connected');
    expect(status?.textContent).not.toContain('Local engine connected');
  });

  it('renders Local engine connected in local mode', async () => {
    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(MemoryRouter, {}, h(Sidebar, { ...baseProps, hosted: false })),
        ),
      );
    });

    const status = container.querySelector('footer[role="status"]');
    expect(status?.textContent).toContain('Local engine connected');
  });
});

describe('Harnesses hosted vs local mode', () => {
  it('hides disabled built-in harnesses and Check installations in hosted mode, showing hosted empty state', async () => {
    rpc.profiles.mockResolvedValue([
      builtInProfile('claude-code', false),
      builtInProfile('codex', false),
      builtInProfile('pi', false),
    ]);

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(MemoryRouter, {}, h(Harnesses, { hosted: true })),
        ),
      );
    });

    expect(container.textContent).not.toContain('Claude Code');
    expect(container.textContent).not.toContain('Codex');
    expect(container.textContent).not.toContain('Check installations');
    expect(container.textContent).not.toContain(
      'Installation checks make no model calls',
    );
    expect(container.textContent).toContain('No integrations configured');
    expect(container.textContent).toContain(
      'Hosted instances run agents through MCP connections or custom pull and HTTP integrations.',
    );
    expect(
      container.querySelector('a[aria-label="Add integration"]'),
    ).toBeTruthy();
  });

  it('shows custom integrations and enabled built-in profiles in hosted mode', async () => {
    rpc.profiles.mockResolvedValue([
      builtInProfile('claude-code', false),
      builtInProfile('codex', true),
      builtInProfile('pi', false),
      customProfile({
        id: 'custom-pull',
        name: 'Team pull runner',
        enabled: false,
      }),
    ]);

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(MemoryRouter, {}, h(Harnesses, { hosted: true })),
        ),
      );
    });

    expect(container.textContent).not.toContain('Claude Code');
    expect(container.textContent).toContain('Codex');
    expect(container.textContent).toContain('Team pull runner');
    expect(container.textContent).not.toContain('Check installations');
    expect(container.textContent).not.toContain('No integrations configured');
  });

  it('shows built-in harnesses and Check installations in local mode', async () => {
    rpc.profiles.mockResolvedValue([
      builtInProfile('claude-code', false),
      builtInProfile('codex', false),
      builtInProfile('pi', false),
    ]);

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(MemoryRouter, {}, h(Harnesses, { hosted: false })),
        ),
      );
    });

    expect(container.textContent).toContain('Claude Code');
    expect(container.textContent).toContain('Codex');
    expect(container.textContent).toContain('Pi');
    expect(container.textContent).toContain('Check installations');
    expect(container.textContent).toContain(
      'Installation checks make no model calls',
    );
  });
});

describe('IntegrationEditor hosted vs local mode', () => {
  it('defaults to launcher + pull, omits Subprocess, and switches pull to http on direct mode when hosted', async () => {
    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(
            MemoryRouter,
            { initialEntries: ['/settings/ai/integrations/new'] },
            h(IntegrationEditorRoute, { hosted: true }),
          ),
        ),
      );
    });

    const modeSelect = selectByLabel('Execution mode');
    const transportSelect = selectByLabel('Transport');
    expect(modeSelect.value).toBe('launcher');
    expect(transportSelect.value).toBe('pull');
    expect([...transportSelect.options].map((option) => option.value)).toEqual([
      'http',
      'pull',
    ]);

    await flush(() => {
      modeSelect.value = 'direct';
      modeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(modeSelect.value).toBe('direct');
    expect(transportSelect.value).toBe('http');
    expect([...transportSelect.options].map((option) => option.value)).toEqual([
      'http',
    ]);
    expect(container.textContent).toContain('Turn URL');
  });

  it('keeps Subprocess option when editing an existing subprocess profile in hosted mode', async () => {
    rpc.profiles.mockResolvedValue([
      customProfile({
        id: 'custom-sub',
        name: 'Legacy subprocess runner',
        mode: 'direct',
        transport: 'subprocess',
        turnCommand: 'python -m agent.turn',
      }),
    ]);

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(
            MemoryRouter,
            { initialEntries: ['/settings/ai/integrations/custom-sub'] },
            h(
              Routes,
              {},
              h(Route, {
                path: '/settings/ai/integrations/:integrationId',
                element: h(IntegrationEditorRoute, { hosted: true }),
              }),
            ),
          ),
        ),
      );
    });

    const transportSelect = selectByLabel('Transport');
    expect(transportSelect.value).toBe('subprocess');
    expect([...transportSelect.options].map((option) => option.value)).toEqual([
      'subprocess',
      'http',
    ]);
  });

  it('keeps direct + subprocess defaults in local mode', async () => {
    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(
            MemoryRouter,
            { initialEntries: ['/settings/ai/integrations/new'] },
            h(IntegrationEditorRoute, { hosted: false }),
          ),
        ),
      );
    });

    const modeSelect = selectByLabel('Execution mode');
    const transportSelect = selectByLabel('Transport');
    expect(modeSelect.value).toBe('direct');
    expect(transportSelect.value).toBe('subprocess');
    expect([...transportSelect.options].map((option) => option.value)).toEqual([
      'subprocess',
      'http',
    ]);
  });
});

describe('ScriptApprovalSettings operator enforcement', () => {
  it('disables controls and displays operator-config note when controlledByConfig is true', async () => {
    rpc.scriptSettings.mockResolvedValue({
      id: 'default',
      mode: 'imports_and_agents',
      controlledByConfig: true,
      source: 'hosted default',
    });

    await flush(() => {
      root.render(h(UiTestProvider, {}, h(ScriptApprovalSettings)));
    });

    const select = selectByLabel('Scripts that need approval');
    const saveButton = container.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    )!;
    expect(select.value).toBe('imports_and_agents');
    expect(select.disabled).toBe(true);
    expect(saveButton.disabled).toBe(true);
    expect(container.textContent).toContain(
      'Enforced by operator config (hosted default). Set requireAgentScriptApproval to false in the config file and restart to relax it.',
    );
  });

  it('omits source parenthetical when controlledByConfig is true without source', async () => {
    rpc.scriptSettings.mockResolvedValue({
      id: 'default',
      mode: 'imports_and_agents',
      controlledByConfig: true,
    });

    await flush(() => {
      root.render(h(UiTestProvider, {}, h(ScriptApprovalSettings)));
    });

    expect(container.textContent).toContain(
      'Enforced by operator config. Set requireAgentScriptApproval to false in the config file and restart to relax it.',
    );
  });

  it('stays editable when controlledByConfig is false or absent', async () => {
    rpc.scriptSettings.mockResolvedValue({
      id: 'default',
      mode: 'imports',
      controlledByConfig: false,
    });

    await flush(() => {
      root.render(h(UiTestProvider, {}, h(ScriptApprovalSettings)));
    });

    const select = selectByLabel('Scripts that need approval');
    const saveButton = container.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    )!;
    expect(select.disabled).toBe(false);
    expect(saveButton.disabled).toBe(true);
    expect(container.textContent).not.toContain('Enforced by operator config');

    await flush(() => {
      select.value = 'imports_and_agents';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(saveButton.disabled).toBe(false);
  });
});

describe('EnvironmentModeField minimal environment enforcement', () => {
  it('shows enforced note and passthrough input when enforcedMinimal is true even for inherit drafts', async () => {
    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(EnvironmentModeField, {
            value: { environmentMode: 'inherit' },
            onChange: vi.fn(),
            enforcedMinimal: true,
          }),
        ),
      );
    });

    expect(container.textContent).toContain(
      "Minimal environment is enforced by this server's operator config. Inherit all is overridden to Minimal at runtime.",
    );
    expect(container.textContent).toContain('Pass through from server');
    expect(rpc.connection).not.toHaveBeenCalled();
  });

  it('reads cached trpc.connection safety flag reactively without triggering a fetch', async () => {
    const client = createQueryClient();
    client.setQueryData(trpc.connection.queryKey(), {
      command: 'interlock',
      args: ['mcp'],
      engineUrl: 'https://interlock.example.com',
      mcpUrl: 'https://interlock.example.com/mcp',
      development: false,
      hosted: true,
      safety: {
        enforceMinimalScriptEnv: true,
        requireAgentScriptApproval: true,
        blockPrivateFetch: true,
      },
    });

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          { client },
          h(EnvironmentModeField, {
            value: { environmentMode: 'inherit' },
            onChange: vi.fn(),
          }),
        ),
      );
    });

    expect(rpc.connection).not.toHaveBeenCalled();
    expect(container.textContent).toContain(
      "Minimal environment is enforced by this server's operator config. Inherit all is overridden to Minimal at runtime.",
    );
    expect(container.textContent).toContain('Pass through from server');
  });

  it('stays unchanged when enforcedMinimal is false', async () => {
    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          {},
          h(EnvironmentModeField, {
            value: { environmentMode: 'inherit' },
            onChange: vi.fn(),
            enforcedMinimal: false,
          }),
        ),
      );
    });

    expect(rpc.connection).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain(
      'Minimal environment is enforced',
    );
    expect(container.textContent).not.toContain('Pass through from server');
  });
});
