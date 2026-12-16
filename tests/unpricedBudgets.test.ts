import { serve } from '@hono/node-server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  blankDefinition,
  executorProfileSchema,
  nodeSchema,
} from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { createApp } from '../packages/server/src/app';
import { runPricesCommand } from '../packages/cli/src/prices';

const engines: Engine[] = [];
const closers: (() => Promise<void>)[] = [];
const worker = {
  workerId: 'w-budget-test',
  freshContext: false,
  tools: [],
  skills: [],
};

function setup() {
  const engine = new Engine(new Store(':memory:'), process.cwd());
  engines.push(engine);
  return engine;
}

afterEach(async () => {
  delete process.env.INTERLOCK_URL;
  for (const close of closers.splice(0)) await close();
  for (const engine of engines.splice(0)) {
    engine.stop();
    engine.store.close();
  }
});

describe('Unpriced model budgets, totalTokens cap, and per-model pricing CLI (#586)', () => {
  it('enforces totalTokens as a price-independent limit on unpriced models', () => {
    const engine = setup();
    const def = blankDefinition();
    const second = nodeSchema.parse({
      id: 'agent2',
      kind: 'agent',
      label: 'Second step',
      prompt: 'Next step',
    });
    def.nodes.push(second);
    def.edges = [
      { id: 'e1', source: 'entry', target: 'agent', port: 'default' },
      { id: 'e2', source: 'agent', target: 'agent2', port: 'default' },
      { id: 'e3', source: 'agent2', target: 'exit', port: 'default' },
    ];
    const wf = engine.create('Token-capped', '', def);
    engine.publish(wf.id);
    const { run } = engine.start(wf.id, {});
    const setRes = engine.budgets.set({
      runId: run.id,
      expectedRevision: 0,
      budget: {
        scope: 'lifecycle',
        limits: {
          totalTokens: { max: 100_000, warnAt: 50_000 },
        },
      },
    });
    expect(setRes.warnings).toBeUndefined();

    const [w1] = engine.available(run.id);
    const c1 = engine.claim(w1.id, worker);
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
            model: 'gpt-unpriced-preview',
            inputTokens: 85_000,
            outputTokens: 20_000,
          },
        ],
      },
    });
    engine.submit(w1.id, c1.token!, { ok: true });

    const budget = engine.budgets.read(run.id);
    expect(budget.governing[0].state).toBe('blocked');
    expect(budget.governing[0].checks[0]).toMatchObject({
      metric: 'totalTokens',
      value: 105_000,
      max: 100_000,
      coverage: 'complete',
      reasons: ['limit_reached'],
      warnings: ['warning_threshold'],
    });
    expect(engine.available(run.id)).toEqual([]);
    const [w2] = engine.store.work('available', run.id);
    expect(w2.budgetBlocked?.reasons).toContain('limit_reached');
    expect(() => engine.claim(w2.id, worker)).toThrow(/Budget blocked/i);
  });

  it('warns when setting a cost limit on a workflow with an unpriced configured model and on unpriced usage', () => {
    const engine = setup();
    engine.store.put(
      'executorProfiles',
      executorProfileSchema.parse({
        id: 'codex',
        harness: 'codex',
        name: 'Codex',
        enabled: true,
        model: 'gpt-5.4-codex',
      }),
    );
    const def = blankDefinition();
    def.executor = 'codex';
    const wf = engine.create('Unpriced codex', '', def);
    engine.publish(wf.id);
    const { run } = engine.start(wf.id, {});

    // Setting a USD cost limit warns immediately about the unpriced configured model.
    const setRes = engine.budgets.set({
      runId: run.id,
      expectedRevision: 0,
      budget: {
        scope: 'lifecycle',
        limits: {
          cost: { currency: 'USD', threshold: { max: 5_000_000 } },
        },
      },
    });
    expect(setRes.warnings?.some((w) => /gpt-5\.4-codex/.test(w))).toBe(true);

    // After unpriced usage is reported, check carries unpriced_usage and top-level warning names the model.
    const [w1] = engine.available(run.id);
    const c1 = engine.claim(w1.id, worker);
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
            inputTokens: 100_000,
            outputTokens: 10_000,
          },
        ],
      },
    });
    const after = engine.budgets.read(run.id);
    expect(after.governing[0].state).toBe('warning');
    expect(after.governing[0].checks[0].warnings).toContain('unpriced_usage');
    expect(
      after.warnings?.some((w) =>
        /does not cover unpriced usage from openai\/gpt-5\.4-codex/i.test(w),
      ),
    ).toBe(true);

    // Currency mismatch also warns clearly.
    const eur = engine.budgets.set({
      runId: run.id,
      expectedRevision: 1,
      budget: {
        scope: 'lifecycle',
        limits: {
          cost: { currency: 'EUR', threshold: { max: 5_000_000 } },
        },
      },
    });
    expect(
      eur.warnings?.some((w) => /uses USD.*EUR cost limits/i.test(w)),
    ).toBe(true);
  });

  it('adds and removes individual model prices via CLI `prices set-model` and `remove-model`', async () => {
    const engine = setup();
    const server = serve({
      fetch: createApp(engine).fetch,
      hostname: '127.0.0.1',
      port: 0,
    });
    await new Promise<void>((resolve) => server.once('listening', resolve));
    closers.push(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected TCP port');
    process.env.INTERLOCK_URL = `http://127.0.0.1:${address.port}`;

    // Add price for gpt-5.4-codex ($2/MTok input, $12/MTok output, $0.20 cached)
    const updated = (await runPricesCommand([
      'set-model',
      'openai',
      'gpt-5.4-codex',
      '--input',
      '2',
      '--output',
      '12',
      '--cached-input',
      '0.2',
    ])) as {
      custom: boolean;
      table: {
        models: {
          model: string;
          inputMicros: number;
          outputMicros: number;
          cachedInputMicros?: number;
        }[];
      };
    };
    expect(updated.custom).toBe(true);
    const added = updated.table.models.find((m) => m.model === 'gpt-5.4-codex');
    expect(added).toMatchObject({
      inputMicros: 2_000_000,
      outputMicros: 12_000_000,
      cachedInputMicros: 200_000,
    });

    // A new run using gpt-5.4-codex now prices usage cleanly with NO unpriced warning!
    const wf = engine.create('Priced codex', '', blankDefinition());
    engine.publish(wf.id);
    const { run } = engine.start(wf.id, {});
    engine.budgets.set({
      runId: run.id,
      expectedRevision: 0,
      budget: {
        scope: 'lifecycle',
        limits: {
          cost: { currency: 'USD', threshold: { max: 500_000 } },
        },
      },
    });
    const [w1] = engine.available(run.id);
    const c1 = engine.claim(w1.id, worker);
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
            inputTokens: 100_000,
            outputTokens: 50_000,
          },
        ],
      },
    });
    const budget = engine.budgets.read(run.id);
    expect(budget.warnings).toBeUndefined();
    expect(budget.governing[0].state).toBe('blocked');
    expect(budget.governing[0].checks[0].value).toBe(800_000);

    // Remove the custom model entry.
    const removed = (await runPricesCommand([
      'remove-model',
      'openai',
      'gpt-5.4-codex',
    ])) as { table: { models: { model: string }[] } };
    expect(removed.table.models.some((m) => m.model === 'gpt-5.4-codex')).toBe(
      false,
    );
  });
});
