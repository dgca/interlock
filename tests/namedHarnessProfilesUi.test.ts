// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blankDefinition,
  executorProfileSchema,
  type ExecutorProfile,
} from '@interlock/core';
import { UiTestProvider } from './uiTestProvider';
import { Harnesses } from '../packages/ui/src/features/executors/Harnesses';
import { ExecutorSelect } from '../packages/ui/src/features/executors/ExecutorSelect';
import { NodeExecutorSelect } from '../packages/ui/src/features/executors/NodeExecutorSelect';

const rpc = vi.hoisted(() => ({
  profiles: vi.fn(),
  settings: vi.fn(),
  manage: vi.fn(),
  models: vi.fn(),
  aliases: vi.fn(),
  pendingRunners: vi.fn(),
}));

vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    api: mockRpcClient({
      executors: {
        profiles: { query: rpc.profiles },
        settings: { query: rpc.settings },
        manage: { mutate: rpc.manage },
        models: { query: rpc.models },
        pendingRunners: { query: rpc.pendingRunners },
      },
      modelAliases: {
        read: { query: rpc.aliases },
      },
    }),
    errorMessage: (error: Error) => error.message,
  };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeProfile(
  overrides: Partial<ExecutorProfile> & {
    detection?: {
      status: 'detected' | 'missing' | 'unavailable';
      command?: string;
      message?: string;
    };
  },
) {
  const { detection = { status: 'detected' }, ...fields } = overrides;
  return {
    ...executorProfileSchema.parse({
      id: 'codex',
      harness: 'codex',
      name: 'Codex',
      ...fields,
    }),
    detection,
  };
}

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  for (const fn of Object.values(rpc)) fn.mockReset();
  rpc.settings.mockResolvedValue({
    revision: 1,
    concurrency: 3,
    defaultPermissions: 'standard',
  });
  rpc.models.mockResolvedValue({
    status: 'ready',
    models: [],
    truncated: false,
  });
  rpc.aliases.mockResolvedValue({ items: [], truncated: false });
  rpc.pendingRunners.mockResolvedValue([]);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe('Named harness profiles on Harnesses screen (#556)', () => {
  it('shows named profiles with backing harness, ID, model, toggle, and editable defaults', async () => {
    const builtIn = makeProfile({ id: 'codex', name: 'Codex', enabled: false });
    const named = makeProfile({
      id: 'sdlc-codex',
      harness: 'codex',
      name: 'SDLC Codex',
      enabled: true,
      model: 'gpt-5.3-codex',
      permissions: 'standard',
    });
    rpc.profiles.mockResolvedValue([builtIn, named]);
    const { detection, ...profile } = named;
    const disabled = { ...profile, enabled: false, revision: 1 };
    rpc.manage.mockResolvedValue(disabled);

    await act(async () => {
      root!.render(
        h(
          UiTestProvider,
          { env: 'test' },
          h(
            MemoryRouter,
            { initialEntries: ['/settings/ai'] },
            h(Harnesses, { hosted: false }),
          ),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve));
    });

    const rows = [
      ...container!.querySelectorAll('#harnesses tbody th[scope="row"]'),
    ];
    expect(rows.map((r) => r.querySelector('strong')?.textContent)).toEqual([
      'SDLC Codex',
    ]);
    expect(rows[0].textContent).toContain('Codex profile · sdlc-codex');
    expect(
      container!.querySelector('[aria-label^="Model for SDLC Codex"]')
        ?.textContent,
    ).toContain('gpt-5.3-codex');
    expect(
      container!.querySelector('li [aria-label="Enable Codex"]'),
    ).toBeTruthy();
    // Can toggle a named profile directly on the Harnesses screen
    const toggle = container!.querySelector<HTMLInputElement>(
      'input[aria-label="Enable SDLC Codex"]',
    )!;
    expect(toggle.checked).toBe(true);
    rpc.profiles.mockResolvedValue([builtIn, { ...disabled, detection }]);
    await act(async () => {
      toggle.click();
      await new Promise((resolve) => setTimeout(resolve));
    });
    expect(rpc.manage).toHaveBeenCalledTimes(1);
    const saveArg = rpc.manage.mock.calls[0]?.[0] as {
      action: string;
      profile: { id: string; enabled: boolean };
    };
    expect(saveArg.action).toBe('save');
    expect(saveArg.profile.id).toBe('sdlc-codex');
    expect(saveArg.profile.enabled).toBe(false);

    // Can open Advanced settings for the named profile
    const editBtn = container!.querySelector<HTMLButtonElement>(
      'button[aria-label="Advanced settings for SDLC Codex"]',
    )!;
    act(() => {
      editBtn.click();
    });
    const form = document.querySelector<HTMLFormElement>(
      'form[aria-label="Advanced settings for SDLC Codex"]',
    );
    expect(form).not.toBeNull();
  });

  it('surfaces enabled named local profiles in hosted mode while keeping disabled local harnesses hidden', async () => {
    const disabledBuiltIn = makeProfile({
      id: 'codex',
      name: 'Codex',
      enabled: false,
    });
    const disabledNamed = makeProfile({
      id: 'unused-codex',
      name: 'Unused Codex',
      enabled: false,
    });
    const enabledNamed = makeProfile({
      id: 'active-codex',
      name: 'Active Codex',
      enabled: true,
      detection: { status: 'missing', message: 'Not installed' },
    });
    rpc.profiles.mockResolvedValue([
      disabledBuiltIn,
      disabledNamed,
      enabledNamed,
    ]);

    await act(async () => {
      root!.render(
        h(
          UiTestProvider,
          {},
          h(
            MemoryRouter,
            { initialEntries: ['/settings/ai'] },
            h(Harnesses, { hosted: true }),
          ),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve));
    });

    const headings = [
      ...container!.querySelectorAll('#harnesses tbody th[scope="row"] strong'),
    ].map((el) => el.textContent);
    expect(headings).toEqual(['Active Codex']);
    // Operator can still disable an enabled unavailable profile
    const toggle = container!.querySelector<HTMLInputElement>(
      'input[aria-label="Enable Active Codex"]',
    );
    expect(toggle?.checked).toBe(true);
  });

  it('shows a selected named profile in ExecutorSelect and NodeExecutorSelect', async () => {
    const builtIn = makeProfile({ id: 'codex', name: 'Codex', enabled: true });
    const named = makeProfile({
      id: 'sdlc-codex',
      harness: 'codex',
      name: 'SDLC Codex',
      enabled: true,
    });
    rpc.profiles.mockResolvedValue([builtIn, named]);

    await act(async () => {
      root!.render(
        h(
          UiTestProvider,
          {},
          h(ExecutorSelect, {
            value: 'sdlc-codex',
            onChange: vi.fn(),
          }),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve));
    });
    const wfSelect = container!.querySelector<HTMLSelectElement>('select')!;
    expect(wfSelect.value).toBe('sdlc-codex');
    expect(
      [...wfSelect.options].some((o) => o.textContent === 'SDLC Codex'),
    ).toBe(true);

    const def = blankDefinition();
    const node = {
      ...def.nodes.find((n) => n.kind === 'agent')!,
      executor: 'sdlc-codex',
      executorMode: 'harness' as const,
    };
    await act(async () => {
      root!.render(
        h(
          UiTestProvider,
          {},
          h(NodeExecutorSelect, {
            node,
            definition: def,
            enabled: true,
            onChange: vi.fn(),
            connectedSettings: null,
          }),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve));
    });
    const input = container!.querySelector<HTMLInputElement>('input')!;
    expect(input.value).toBe('SDLC Codex');
  });
});
