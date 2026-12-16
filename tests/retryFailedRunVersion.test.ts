// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blankDefinition,
  nodeSchema,
  type WorkflowDefinition,
} from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { UiTestProvider } from './uiTestProvider';
import { RunVersionDialog } from '../packages/ui/src/features/runs/RunVersionDialog';

let activeEngine: Engine | null = null;

vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    errorMessage: (error: Error) => error.message,
    api: mockRpcClient({
      runs: {
        versionPolicy: {
          query: (input: { runId: string; offset?: number; limit?: number }) =>
            Promise.resolve(activeEngine!.runVersions.read(input)),
        },
        setVersionPolicy: {
          mutate: (input: {
            runId: string;
            expectedRevision: number;
            policy: 'pinned' | 'latest-compatible';
          }) => Promise.resolve(activeEngine!.runVersions.setPolicy(input)),
        },
        previewVersionMove: {
          query: (input: {
            runId: string;
            version: number;
            recapturePrompts?: boolean;
          }) => Promise.resolve(activeEngine!.runVersions.preview(input)),
        },
        applyVersionMove: {
          mutate: (input: {
            runId: string;
            version: number;
            recapturePrompts?: boolean;
            confirmation: string;
            reason: string;
          }) => Promise.resolve(activeEngine!.runVersions.apply(input)),
        },
      },
      workflows: {
        versions: {
          query: (input: { id: string }) =>
            Promise.resolve(
              activeEngine!.store
                .listVersions()
                .filter((item) => item.workflowId === input.id),
            ),
        },
      },
    }),
  };
});

const engines: Engine[] = [];
let root: Root | null = null;
let container: HTMLDivElement | null = null;

const worker = {
  workerId: 'w-version-retry',
  freshContext: false,
  tools: [],
  skills: [],
};

function setup() {
  const engine = new Engine(new Store(':memory:'), process.cwd());
  engines.push(engine);
  return engine;
}

function republish(
  engine: Engine,
  workflowId: string,
  mutate: (draft: WorkflowDefinition) => void,
) {
  const wf = engine.workflow(workflowId);
  const next = structuredClone(wf.draft);
  mutate(next);
  engine.update(workflowId, { draft: next, draftRevision: wf.draftRevision });
  return engine.publish(workflowId).latestVersion;
}

async function settle(engine: Engine, runId: string) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    engine.pump();
    const run = engine.run(runId);
    if (['completed', 'failed', 'cancelled'].includes(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Run ${runId} did not settle`);
}

function failAgentRun(engine: Engine, runId: string, error: string) {
  for (let i = 0; i < 10; i++) {
    const [work] = engine.available(runId);
    if (!work) break;
    const claim = engine.claim(work.id, worker);
    engine.reportFailure(work.id, claim.token!, error);
    if (engine.run(runId).status === 'failed') return;
  }
  throw new Error(
    `Expected run ${runId} to fail, got ${engine.run(runId).status}`,
  );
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
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  activeEngine = null;
  for (const engine of engines.splice(0)) {
    engine.stop();
    engine.store.close();
  }
});

describe('Retry a failed step on a fixed workflow version (#584)', () => {
  it('moves a failed run to a fixed version and retries the failed step with the new permissions and prompt', () => {
    const engine = setup();
    const def = blankDefinition();
    def.executor = 'codex';
    def.agentPermissions = 'read-only';
    const agent = def.nodes.find((n) => n.id === 'agent')!;
    if (agent.kind === 'agent') agent.prompt = 'Broken v1 instructions';
    const wf = engine.create('Review step', '', def);
    engine.publish(wf.id);

    const { run } = engine.start(wf.id, { topic: 'audit' });
    const [w1] = engine.available(run.id);
    expect(w1.executorPermissions).toBe('read-only');
    failAgentRun(engine, run.id, 'Blocked by read-only permission');
    expect(engine.run(run.id).status).toBe('failed');

    // Fix permissions and prompt in v2.
    republish(engine, wf.id, (draft) => {
      draft.agentPermissions = 'standard';
      const step = draft.nodes.find((n) => n.id === 'agent')!;
      if (step.kind === 'agent') step.prompt = 'Fixed v2 instructions';
    });

    // Preview and apply move on the failed run.
    const preview = engine.runVersions.preview({ runId: run.id, version: 2 });
    expect(preview.canApply).toBe(true);
    expect(preview.blockers).toEqual([]);
    expect(preview.nodeId).toBe('agent');

    engine.runVersions.apply({
      runId: run.id,
      version: 2,
      confirmation: preview.confirmation,
      reason: 'Fix permission setting',
    });
    expect(engine.run(run.id).version).toBe(2);
    expect(engine.run(run.id).status).toBe('failed');

    // Retry executes the failed step on v2 while preserving v1 on the failed execution.
    engine.retry(run.id);
    const [w2] = engine.available(run.id);
    expect(w2.prompt).toBe('Fixed v2 instructions');
    expect(w2.executorPermissions).toBe('standard');
    const c2 = engine.claim(w2.id, worker);
    engine.submit(w2.id, c2.token!, { ok: true });

    const completed = engine.run(run.id);
    expect(completed.status).toBe('completed');
    expect(
      completed.executions.map((e) => [e.nodeId, e.version, e.status]),
    ).toEqual([
      ['entry', 1, 'completed'],
      ['agent', 1, 'failed'],
      ['agent', 2, 'completed'],
      ['exit', 2, 'completed'],
    ]);
  });

  it('moves a failed child workflow to its fixed version and retries through the failed parent run', () => {
    const engine = setup();
    const childDef = blankDefinition();
    childDef.executor = 'codex';
    childDef.agentPermissions = 'read-only';
    const childWf = engine.create('Child review', '', childDef);
    engine.publish(childWf.id);

    const parentDef = blankDefinition();
    parentDef.nodes[1] = nodeSchema.parse({
      id: 'agent',
      kind: 'workflow',
      label: 'Run child review',
      workflowId: childWf.id,
      version: 1,
      mode: 'wait',
    });
    const parentWf = engine.create('SDLC parent', '', parentDef);
    engine.publish(parentWf.id);

    const { run: parent } = engine.start(parentWf.id, {});
    const child = engine.store.runs().find((r) => r.parentRunId === parent.id)!;
    failAgentRun(engine, child.id, 'Permission failure in child');

    expect(engine.run(child.id).status).toBe('failed');
    expect(engine.run(parent.id).status).toBe('failed');

    // Parent cannot move versions while its workflow call already dispatched children.
    republish(engine, parentWf.id, () => {});
    const parentPreview = engine.runVersions.preview({
      runId: parent.id,
      version: 2,
    });
    expect(parentPreview.canApply).toBe(false);
    expect(parentPreview.blockers.join(' ')).toMatch(
      /already dispatched children/i,
    );

    // Fix child workflow and move the failed child run to v2.
    republish(engine, childWf.id, (draft) => {
      draft.agentPermissions = 'standard';
      const step = draft.nodes.find((n) => n.id === 'agent')!;
      if (step.kind === 'agent') step.prompt = 'Child v2 fix';
    });
    const childPreview = engine.runVersions.preview({
      runId: child.id,
      version: 2,
    });
    expect(childPreview.canApply).toBe(true);
    engine.runVersions.apply({
      runId: child.id,
      version: 2,
      confirmation: childPreview.confirmation,
      reason: 'Apply child permission fix',
    });

    // Retry parent -> resumes child on child v2!
    engine.retry(parent.id);
    const [w2] = engine.available(child.id);
    expect(w2.prompt).toBe('Child v2 fix');
    expect(w2.executorPermissions).toBe('standard');
    const c2 = engine.claim(w2.id, worker);
    engine.submit(w2.id, c2.token!, { passed: true });

    expect(engine.run(child.id).status).toBe('completed');
    expect(engine.run(parent.id).status).toBe('completed');
  });

  it('validates originalInput bindings on failed runs and supports latest-compatible auto-upgrade on retry', async () => {
    const engine = setup();
    const def = blankDefinition();
    def.nodes[1] = nodeSchema.parse({
      id: 'agent',
      kind: 'script',
      label: 'Bound script',
      language: 'javascript',
      command: 'throw new Error("v1 bug");',
      inputBindings: {
        value: { source: 'input', path: 'count' },
      },
      inputSchema: {
        type: 'object',
        properties: { value: { type: 'number' } },
        required: ['value'],
      },
    });
    const wf = engine.create('Bound script wf', '', def);
    engine.publish(wf.id);

    const { run } = engine.start(wf.id, { count: 42 });
    const failed = await settle(engine, run.id);
    expect(failed.status).toBe('failed');

    // v2 requires string instead of number -> preview rejects with contract blocker.
    republish(engine, wf.id, (draft) => {
      const node = draft.nodes.find((n) => n.id === 'agent')!;
      node.inputSchema = {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value'],
      };
    });
    const badPreview = engine.runVersions.preview({
      runId: run.id,
      version: 2,
    });
    expect(badPreview.canApply).toBe(false);
    expect(badPreview.blockers.join(' ')).toMatch(/Target node input/i);

    // v3 fixes the script and keeps number schema -> latest-compatible upgrades on retry!
    republish(engine, wf.id, (draft) => {
      const node = draft.nodes.find((n) => n.id === 'agent')!;
      node.inputSchema = {
        type: 'object',
        properties: { value: { type: 'number' } },
        required: ['value'],
      };
      if (node.kind === 'script')
        node.command = 'return { doubled: input.value * 2 };';
    });

    engine.runVersions.setPolicy({
      runId: run.id,
      expectedRevision: 0,
      policy: 'latest-compatible',
    });
    engine.retry(run.id);
    const done = await settle(engine, run.id);
    expect(done.status).toBe('completed');
    expect(done.version).toBe(3);
    expect(done.output).toEqual({ doubled: 84 });
  });

  it('blocks version moves on completed, cancelled, and handled-failure runs', () => {
    const engine = setup();
    const childDef = blankDefinition();
    const childWf = engine.create('Handled child', '', childDef);
    engine.publish(childWf.id);

    const parentDef = blankDefinition();
    parentDef.nodes[1] = nodeSchema.parse({
      id: 'agent',
      kind: 'workflow',
      label: 'Call child',
      workflowId: childWf.id,
      version: 1,
      mode: 'wait',
      onFailure: 'route',
    });
    parentDef.edges.push({
      id: 'failed-exit',
      source: 'agent',
      target: 'exit',
      port: 'failed',
    });
    const parentWf = engine.create('Routing parent', '', parentDef);
    engine.publish(parentWf.id);

    const { run: parent } = engine.start(parentWf.id, {});
    const child = engine.store.runs().find((r) => r.parentRunId === parent.id)!;
    failAgentRun(engine, child.id, 'Handled child error');
    expect(engine.run(parent.id).status).toBe('completed');
    expect(engine.run(child.id).status).toBe('failed');

    republish(engine, childWf.id, () => {});
    republish(engine, parentWf.id, () => {});

    // Completed parent cannot move.
    const completedPreview = engine.runVersions.preview({
      runId: parent.id,
      version: 2,
    });
    expect(completedPreview.canApply).toBe(false);
    expect(
      completedPreview.blockers.some((b) => /active or failed/i.test(b)),
    ).toBe(true);

    // Handled failed child cannot move or change policy.
    const handledPreview = engine.runVersions.preview({
      runId: child.id,
      version: 2,
    });
    expect(handledPreview.canApply).toBe(false);
    expect(handledPreview.blockers.some((b) => /Failed route/i.test(b))).toBe(
      true,
    );
    expect(() =>
      engine.runVersions.setPolicy({
        runId: child.id,
        expectedRevision: 0,
        policy: 'latest-compatible',
      }),
    ).toThrow(/Failed route/i);

    // Cancelled run cannot move.
    const { run: toCancel } = engine.start(childWf.id, {}, 1);
    engine.cancel(toCancel.id);
    const cancelledPreview = engine.runVersions.preview({
      runId: toCancel.id,
      version: 2,
    });
    expect(cancelledPreview.canApply).toBe(false);
    expect(
      cancelledPreview.blockers.some((b) => /active or failed/i.test(b)),
    ).toBe(true);
  });

  it('enables Move to a published version in RunVersionDialog for failed runs', async () => {
    const engine = setup();
    activeEngine = engine;
    const wf = engine.create('Dialog failed run', '', blankDefinition());
    engine.publish(wf.id);
    const { run } = engine.start(wf.id, {});
    failAgentRun(engine, run.id, 'v1 failure');
    republish(engine, wf.id, () => {});

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const onChanged = vi.fn();
    await act(async () => {
      root!.render(
        h(
          UiTestProvider,
          null,
          h(RunVersionDialog, {
            runId: run.id,
            workflowId: wf.id,
            status: 'failed',
            onClose: vi.fn(),
            onChanged,
          }),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const dialogEl =
      document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialogEl.textContent).toContain(
      'Moving a failed run updates the version used when you retry the failed step.',
    );
    const selects = [...dialogEl.querySelectorAll<HTMLSelectElement>('select')];
    expect(selects).toHaveLength(2);
    expect(selects[1].disabled).toBe(false);
  });
});
