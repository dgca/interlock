// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { definitionSchema, type Run } from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { UiTestProvider } from './uiTestProvider';
import { RunList } from '../packages/ui/src/features/runs/RunList';

let activeEngine: Engine | null = null;
const roots: Root[] = [];

vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    api: mockRpcClient({
      runs: {
        summaries: {
          query: (input: Parameters<Engine['store']['runSummaries']>[0]) => {
            const page = activeEngine!.store.runSummaries(input, []);
            return Promise.resolve({
              ...page,
              items: page.items.map((item) => ({
                ...item,
                attention: undefined,
                actor: 'engine',
                waiting: undefined,
              })),
              scheduleAttentionCount: 0,
            });
          },
        },
        tags: {
          query: () => Promise.resolve({ keys: [], values: [] }),
        },
      },
      workflows: {
        syncAlerts: {
          query: () => Promise.resolve({ items: [] }),
        },
      },
      memory: {
        reviews: {
          query: () => Promise.resolve({ items: [], total: 0 }),
        },
      },
      triggers: {
        attention: {
          query: () => Promise.resolve({ items: [], total: 0 }),
        },
      },
    }),
  };
});

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = '';
  if (activeEngine) {
    activeEngine.stop();
    activeEngine.store.close();
    activeEngine = null;
  }
});

const simpleDef = () =>
  definitionSchema.parse({
    inputSchema: {},
    outputSchema: {},
    maxSteps: 10,
    nodes: [
      { id: 'entry', kind: 'entry', label: 'Start', position: { x: 0, y: 0 } },
      { id: 'exit', kind: 'exit', label: 'Done', position: { x: 200, y: 0 } },
    ],
    edges: [{ id: 'e1', source: 'entry', target: 'exit', port: 'default' }],
  });

async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }
}

function mount(element: ReturnType<typeof h>) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(h(UiTestProvider, null, h(MemoryRouter, null, element)));
  });
  return container;
}

it('hides completed routine runs in global Runs with a Show routine toggle, and always shows them on workflow Runs', async () => {
  activeEngine = new Engine(new Store(':memory:'), process.cwd());
  const intakeWf = activeEngine.create('GitHub issue intake', '', simpleDef());
  activeEngine.publish(intakeWf.id);

  const seed = (id: string, routine?: boolean) => {
    const run: Run = {
      id,
      workflowId: intakeWf.id,
      workflowName: intakeWf.name,
      version: 1,
      status: 'completed',
      input: {},
      value: {},
      cursor: 'exit',
      executions: [],
      createdAt: '2026-06-01T12:00:00.000Z',
      updatedAt: '2026-06-01T12:00:00.000Z',
      ...(routine ? { routine: true } : {}),
    };
    activeEngine!.store.put('runs', run);
  };

  seed('routine-1', true);
  seed('routine-2', true);

  // Global Runs -> History shows empty state noting hidden routine runs + Show routine toggle
  const globalContainer = mount(
    h(RunList, {
      tab: 'history',
      offset: 0,
      onTabChange: () => {},
      onOffsetChange: () => {},
    }),
  );
  await flush();

  expect(globalContainer.textContent).toContain(
    'Only routine runs in history.',
  );
  expect(globalContainer.textContent).toContain('Show routine (2)');

  const toggle = [...globalContainer.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Show routine (2)'),
  );
  expect(toggle).toBeTruthy();

  act(() => {
    toggle!.click();
  });
  await flush();

  expect(globalContainer.textContent).toContain('Hide routine');
  expect(globalContainer.textContent).toContain('GitHub issue intake');
  expect(globalContainer.textContent).toContain('routine');

  // Workflow-scoped Runs always shows routine runs and omits the toggle
  const scopedContainer = mount(
    h(RunList, {
      tab: 'history',
      offset: 0,
      workflowId: intakeWf.id,
      workflowName: intakeWf.name,
      onTabChange: () => {},
      onOffsetChange: () => {},
    }),
  );
  await flush();

  expect(scopedContainer.textContent).toContain('GitHub issue intake');
  expect(scopedContainer.textContent).not.toContain('Show routine');
  expect(scopedContainer.textContent).not.toContain('Hide routine');

  // Empty active view with no filters omits empty actions container
  const activeContainer = mount(
    h(RunList, {
      tab: 'active',
      offset: 0,
      onTabChange: () => {},
      onOffsetChange: () => {},
    }),
  );
  await flush();
  expect(activeContainer.textContent).toContain('No active runs.');
  expect(activeContainer.querySelector('[class*="actions"]')).toBeNull();

  // Overview mode with tag filter matching only hidden routine runs reports them cleanly
  const taggedRun: Run = {
    id: 'routine-tagged',
    workflowId: intakeWf.id,
    workflowName: intakeWf.name,
    version: 1,
    status: 'completed',
    input: {},
    value: {},
    cursor: 'exit',
    executions: [],
    createdAt: '2026-06-01T13:00:00.000Z',
    updatedAt: '2026-06-01T13:00:00.000Z',
    routine: true,
    tags: { source: 'poll' },
  };
  activeEngine.store.put('runs', taggedRun);

  const overviewContainer = mount(
    h(RunList, {
      tab: 'active',
      mode: 'overview',
      tags: { source: 'poll' },
      offset: 0,
      onTabChange: () => {},
      onOffsetChange: () => {},
    }),
  );
  await flush();
  expect(overviewContainer.textContent).toContain(
    '1 matching completed routine run is hidden.',
  );

  for (let i = 0; i < 42; i++) {
    activeEngine.store.put('runs', {
      ...taggedRun,
      id: `poll-${i}`,
      status: i % 2 === 0 ? 'failed' : 'cancelled',
    });
  }
  const mixed = mount(
    h(RunList, {
      tab: 'history',
      mode: 'overview',
      tags: { source: 'poll' },
      offset: 0,
      onTabChange: () => {},
      onOffsetChange: () => {},
    }),
  );
  await flush();
  expect(mixed.textContent).toContain('6 of 42');
  expect(mixed.textContent).not.toContain('Engine');
  expect(mixed.textContent).toContain('failed');
  expect(mixed.textContent).toContain('cancelled');
  expect(mixed.querySelectorAll('.run-row')).toHaveLength(6);
  act(() =>
    [...mixed.querySelectorAll('button')]
      .find((button) => button.textContent === 'Show routine (1)')!
      .click(),
  );
  await flush();
  expect(mixed.textContent).toContain('6 of 43');
});
