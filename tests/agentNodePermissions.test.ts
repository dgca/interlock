// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blankDefinition,
  executorProfileSchema,
  importReview,
  nodeSchema,
} from '@interlock/core';
import { wideningChanges } from '@interlock/core/proposals';
import { Engine } from '@interlock/runtime';
import { continuityProblem } from '../packages/runtime/src/executors/continuity';
import { Store } from '@interlock/storage';
import { UiTestProvider } from './uiTestProvider';
import { NodeExecutorSelect } from '../packages/ui/src/features/executors/NodeExecutorSelect';
import { Details } from '../packages/ui/src/features/workflows/ImportDetails';

const rpc = vi.hoisted(() => ({
  profiles: vi.fn(),
  settings: vi.fn(),
  aliases: vi.fn(),
  inspectReference: vi.fn(),
}));

vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    api: mockRpcClient({
      executors: {
        profiles: { query: rpc.profiles },
        settings: { query: rpc.settings },
        models: {
          query: () =>
            Promise.resolve({ status: 'ready', models: [], truncated: false }),
        },
      },
      modelAliases: {
        read: { query: rpc.aliases },
        inspectReference: { query: rpc.inspectReference },
      },
    }),
    errorMessage: (error: Error) => error.message,
  };
});

const engines: Engine[] = [];
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function setup() {
  const engine = new Engine(new Store(':memory:'), process.cwd());
  engines.push(engine);
  return engine;
}

function addProfile(
  engine: Engine,
  id: string,
  overrides: Partial<Parameters<typeof executorProfileSchema.parse>[0]> = {},
) {
  const profile = executorProfileSchema.parse({
    id,
    harness: id === 'integration' ? 'custom' : 'codex',
    name: id,
    enabled: true,
    command: process.execPath,
    ...overrides,
  });
  engine.store.put('executorProfiles', profile);
  return profile;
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
  rpc.profiles.mockReset();
  rpc.settings.mockReset();
  rpc.aliases.mockReset();
  rpc.inspectReference.mockReset();
  rpc.profiles.mockResolvedValue([
    {
      ...executorProfileSchema.parse({
        id: 'codex',
        harness: 'codex',
        name: 'Codex',
        enabled: true,
        command: process.execPath,
      }),
      detection: { status: 'detected' },
    },
  ]);
  rpc.settings.mockResolvedValue({
    revision: 0,
    concurrency: 3,
    defaultPermissions: 'standard',
  });
  rpc.aliases.mockResolvedValue({ items: [], truncated: false });
  rpc.inspectReference.mockResolvedValue({ missing: false });
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
  for (const engine of engines.splice(0)) {
    engine.stop();
    engine.store.close();
  }
});

describe('Agent permissions per step (#563)', () => {
  it('runs a read-only Agent step and a full-access Agent step in one workflow with correct precedence', () => {
    const engine = setup();
    addProfile(engine, 'codex', { permissions: 'standard' });

    const def = blankDefinition();
    def.executor = 'codex';
    def.agentPermissions = 'standard';
    const review = def.nodes.find((n) => n.kind === 'agent')!;
    review.label = 'Review';
    review.permissions = 'read-only';
    const implement = nodeSchema.parse({
      id: 'implement',
      kind: 'agent',
      label: 'Implement',
      prompt: 'Apply edits',
      permissions: 'full-access',
    });
    const inherit = nodeSchema.parse({
      id: 'inherit',
      kind: 'agent',
      label: 'Inherit workflow',
      prompt: 'Use workflow setting',
    });
    def.nodes.push(implement, inherit);
    def.edges = [
      { id: 'e1', source: 'entry', target: 'agent', port: 'default' },
      { id: 'e2', source: 'agent', target: 'implement', port: 'default' },
      { id: 'e3', source: 'implement', target: 'inherit', port: 'default' },
      { id: 'e4', source: 'inherit', target: 'exit', port: 'default' },
    ];

    const wf = engine.create('Mixed permissions', '', def);
    engine.publish(wf.id);
    const { run } = engine.start(wf.id, {});

    const worker = {
      workerId: 'w-perm',
      freshContext: false,
      tools: [],
      skills: [],
    };

    // Step 1: read-only step override
    const [w1] = engine.available(run.id);
    expect(w1.nodeId).toBe('agent');
    expect(w1.executorPermissions).toBe('read-only');
    expect(w1.executorPermissionsSource).toBe('node');
    const c1 = engine.claim(w1.id, worker);
    engine.submit(w1.id, c1.token!, { reviewed: true });

    // Step 2: full-access step override (overrides workflow 'standard')
    const [w2] = engine.available(run.id);
    expect(w2.nodeId).toBe('implement');
    expect(w2.executorPermissions).toBe('full-access');
    expect(w2.executorPermissionsSource).toBe('node');
    const c2 = engine.claim(w2.id, worker);
    engine.submit(w2.id, c2.token!, { edited: true });

    // Step 3: inherits workflow 'standard' with explicit source 'workflow'
    const [w3] = engine.available(run.id);
    expect(w3.nodeId).toBe('inherit');
    expect(w3.executorPermissions).toBe('standard');
    expect(w3.executorPermissionsSource).toBe('workflow');
  });

  it('respects agent preset precedence and eligibility with per-step permissions', () => {
    const engine = setup();
    addProfile(engine, 'integration');
    addProfile(engine, 'codex');

    const preset = engine.modelAliases.mutate({
      action: 'create',
      name: 'Guarded preset',
      permissions: 'standard',
      candidates: [
        { profileId: 'integration', model: 'custom-model' },
        { profileId: 'codex', model: 'codex-model' },
      ],
    });

    // Case 1: preset 'standard' caps step 'full-access' -> 'standard' from 'preset'
    const def1 = blankDefinition();
    const step1 = def1.nodes.find((n) => n.kind === 'agent')!;
    step1.executorMode = 'preset';
    step1.model = preset.id;
    step1.permissions = 'full-access';
    const wf1 = engine.create('Preset caps step', '', def1);
    engine.publish(wf1.id);
    const { run: r1 } = engine.start(wf1.id, {});
    const [w1] = engine.available(r1.id);
    expect(w1.executor).toBe('codex');
    expect(w1.executorPermissions).toBe('standard');
    expect(w1.executorPermissionsSource).toBe('preset');

    // Case 2: step 'read-only' narrows preset 'standard' -> 'read-only' from 'node'
    const def2 = blankDefinition();
    const step2 = def2.nodes.find((n) => n.kind === 'agent')!;
    step2.executorMode = 'preset';
    step2.model = preset.id;
    step2.permissions = 'read-only';
    const wf2 = engine.create('Step narrows preset', '', def2);
    engine.publish(wf2.id);
    const { run: r2 } = engine.start(wf2.id, {});
    const [w2] = engine.available(r2.id);
    expect(w2.executor).toBe('codex');
    expect(w2.executorPermissions).toBe('read-only');
    expect(w2.executorPermissionsSource).toBe('node');

    // Case 3: un-capped preset with only custom integration rejects step 'read-only'
    const customOnly = engine.modelAliases.mutate({
      action: 'create',
      name: 'Custom only',
      candidates: [{ profileId: 'integration', model: 'custom-model' }],
    });
    const def3 = blankDefinition();
    const step3 = def3.nodes.find((n) => n.kind === 'agent')!;
    step3.executorMode = 'preset';
    step3.model = customOnly.id;
    step3.permissions = 'read-only';
    const wf3 = engine.create('Custom blocked by step', '', def3);
    engine.publish(wf3.id);
    expect(() => engine.start(wf3.id, {})).toThrow(/no eligible harness/i);
  });

  it('flags step permission mismatches in continuity groups, proposal risks, and import review', async () => {
    // Continuity group rejects mismatched node permission override
    const problem = continuityProblem(
      {
        id: 'w1',
        runId: 'r1',
        status: 'available',
        attempt: 1,
        executor: 'codex',
        executorPermissions: 'full-access',
        executorPermissionsSource: 'node',
      } as Parameters<typeof continuityProblem>[0],
      {
        profile: executorProfileSchema.parse({
          id: 'codex',
          harness: 'codex',
          name: 'Codex',
          permissions: 'read-only',
        }),
      } as Parameters<typeof continuityProblem>[1],
    );
    expect(problem).toMatch(/different permissions/i);

    // Continuity group also rejects persisted assignments with workflow permissions and omitted source
    const legacyProblem = continuityProblem(
      {
        id: 'w2',
        runId: 'r1',
        status: 'available',
        attempt: 1,
        executor: 'codex',
        executorPermissions: 'read-only',
      } as Parameters<typeof continuityProblem>[0],
      {
        profile: executorProfileSchema.parse({
          id: 'codex',
          harness: 'codex',
          name: 'Codex',
          permissions: 'full-access',
        }),
      } as Parameters<typeof continuityProblem>[1],
    );
    expect(legacyProblem).toMatch(/different permissions/i);

    // Proposal risk highlights node permissions change
    const before = blankDefinition();
    const after = structuredClone(before);
    const agent = after.nodes.find((n) => n.kind === 'agent')!;
    agent.permissions = 'full-access';
    expect(
      wideningChanges(before, after).some(
        (c) =>
          c.field === 'permissions' &&
          c.reason === 'Agent permission mode' &&
          c.after === 'full-access',
      ),
    ).toBe(true);

    // Import review surfaces step-level permission overrides
    const mixed = blankDefinition();
    mixed.executor = 'codex';
    mixed.agentPermissions = 'read-only';
    mixed.nodes[1].label = 'Reviewer';
    mixed.nodes.push(
      nodeSchema.parse({
        id: 'writer',
        kind: 'agent',
        label: 'Implementer',
        prompt: 'Edit code',
        permissions: 'full-access',
      }),
    );
    const review = importReview([{ name: 'Mixed', draft: mixed }]);
    expect(review.agentPermissions).toEqual([
      {
        workflowName: 'Mixed',
        agentPermissions: 'read-only',
        harness: 'codex',
      },
      {
        workflowName: 'Mixed',
        nodeLabel: 'Implementer',
        agentPermissions: 'full-access',
        harness: 'codex',
      },
    ]);

    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        h(
          UiTestProvider,
          {},
          h(Details, { item: { workflows: [], prompts: [], ...review } }),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve));
    });
    const text = container.textContent ?? '';
    expect(text).toContain(
      'Agent permissions · Mixed: Read only · set in this workflow',
    );
    expect(text).toContain(
      'Agent permissions · Mixed · Implementer: Full access · set on this step',
    );

    // Connected step + managed step override does not emit a bogus workflow-level managed entry
    const connectedAndManaged = blankDefinition();
    connectedAndManaged.nodes[1] = nodeSchema.parse({
      id: 'agent',
      kind: 'agent',
      label: 'Connected step',
      prompt: 'Manual',
      executor: null,
    });
    connectedAndManaged.nodes.push(
      nodeSchema.parse({
        id: 'review',
        kind: 'agent',
        label: 'Managed review',
        prompt: 'Review',
        executor: 'codex',
        permissions: 'read-only',
      }),
    );
    expect(
      importReview([{ name: 'Split', draft: connectedAndManaged }])
        .agentPermissions,
    ).toEqual([
      {
        workflowName: 'Split',
        nodeLabel: 'Managed review',
        agentPermissions: 'read-only',
        harness: 'codex',
      },
    ]);
  });

  it('edits per-step permissions in NodeExecutorSelect and shows step override source', async () => {
    const def = blankDefinition();
    def.executor = 'codex';
    def.agentPermissions = 'standard';
    const node = def.nodes.find((n) => n.kind === 'agent')!;
    const onChange = vi.fn();

    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    const renderSelect = async (
      permissions?: 'read-only' | 'standard' | 'full-access',
    ) => {
      await act(async () => {
        root!.render(
          h(
            UiTestProvider,
            {},
            h(NodeExecutorSelect, {
              node: { ...node, permissions },
              definition: def,
              enabled: true,
              onChange,
              connectedSettings: null,
            }),
          ),
        );
        await new Promise((resolve) => setTimeout(resolve));
      });
    };

    await renderSelect(undefined);
    const permSelect = [
      ...container.querySelectorAll<HTMLSelectElement>('select'),
    ].find((el) =>
      [...el.options].some((o) =>
        o.textContent?.includes('Use workflow setting · Standard'),
      ),
    )!;
    expect(permSelect).toBeDefined();
    expect(permSelect.value).toBe('');

    act(() => {
      permSelect.value = 'read-only';
      permSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith({ permissions: 'read-only' });

    await renderSelect('read-only');
    expect(container.textContent).toMatch(
      /Read only\s+permissions · step override/,
    );
  });

  it('labels inherited preset permissions accurately when preset is stricter than workflow permissions', async () => {
    const preset = {
      id: 'ro-preset',
      name: 'Read-only preset',
      description: '',
      revision: 1,
      permissions: 'read-only' as const,
      candidates: [{ profileId: 'codex', model: 'gpt-5' }],
    };
    rpc.aliases.mockImplementation((q?: { action?: string }) =>
      Promise.resolve(
        q?.action === 'inspect'
          ? preset
          : { items: [preset], truncated: false },
      ),
    );

    const def = blankDefinition();
    def.executor = 'codex';
    def.agentPermissions = 'full-access';
    const node = {
      ...def.nodes.find((n) => n.kind === 'agent')!,
      executorMode: 'preset' as const,
      model: preset.id,
    };

    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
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

    const permSelect = [
      ...container.querySelectorAll<HTMLSelectElement>('select'),
    ].find((el) =>
      [...el.options].some((o) =>
        o.textContent?.includes('Use preset · Read only'),
      ),
    );
    expect(permSelect).toBeDefined();
    expect(container.textContent).not.toContain(
      'Use workflow setting · Full access',
    );
  });
});
