// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankDefinition } from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { UiTestProvider } from './uiTestProvider';
import { RunUsage } from '../packages/ui/src/features/runs/RunUsage';

let activeEngine: Engine | null = null;

vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    api: mockRpcClient({
      runs: {
        usage: {
          query: (input: Parameters<Engine['usage']['read']>[0]) =>
            Promise.resolve(activeEngine!.usage.read(input)),
        },
        budget: {
          query: (input: { runId: string }) =>
            Promise.resolve(activeEngine!.budgets.read(input.runId)),
        },
      },
    }),
    errorMessage: (error: Error) => error.message,
  };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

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
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  if (activeEngine) {
    activeEngine.stop();
    activeEngine.store.close();
    activeEngine = null;
  }
});

describe('RunUsage unpriced budget warning UI (#586)', () => {
  it('displays unpriced budget warnings and highlights unpriced models in RunUsage', async () => {
    const engine = new Engine(new Store(':memory:'), process.cwd());
    activeEngine = engine;
    const wf = engine.create('UI warning run', '', blankDefinition());
    engine.publish(wf.id);
    const { run } = engine.start(wf.id, {});
    engine.budgets.set({
      runId: run.id,
      expectedRevision: 0,
      budget: {
        scope: 'lifecycle',
        limits: {
          cost: { currency: 'USD', threshold: { max: 5_000_000 } },
        },
      },
    });
    const [w1] = engine.available(run.id);
    const c1 = engine.claim(w1.id, {
      workerId: 'w-ui',
      freshContext: false,
      tools: [],
      skills: [],
    });
    engine.usage.report({
      workId: w1.id,
      attempt: c1.attempt,
      token: c1.token!,
      snapshot: {
        sequence: 1,
        final: true,
        models: [
          {
            provider: 'openai',
            model: 'gpt-5.4-codex',
            inputTokens: 50_000,
            outputTokens: 10_000,
          },
        ],
      },
    });

    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(h(UiTestProvider, {}, h(RunUsage, { id: run.id })));
      await new Promise((resolve) => setTimeout(resolve));
    });

    const status = container.querySelector('[aria-label="Budget warnings"]');
    expect(status?.textContent).toMatch(
      /Cost limit does not cover unpriced usage from openai\/gpt-5\.4-codex/i,
    );
    expect(container.textContent).toContain(
      'No price for 1 model reports: openai/gpt-5.4-codex',
    );
  });
});
