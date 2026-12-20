// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UiTestProvider as DesignSystemProvider } from './uiTestProvider';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { blankDefinition, nodeSchema } from '@interlock/core';
import { SettingsDialog } from '../packages/ui/src/features/workflows/SettingsDialog';
import { FlowNode } from '../packages/ui/src/features/workflows/FlowNode';
import { switchDefinition } from './fixtures/switch';
import { canvasGraph } from '../packages/ui/src/features/workflows/canvasGraph';
import { parseRawDefinition } from '../packages/ui/src/features/workflows/rawDefinition';

vi.mock('../packages/ui/src/design-system/Modal/Modal', () => ({
  Modal: ({ children }: any) => h('div', {}, children),
}));
vi.mock(
  '../packages/ui/node_modules/@xyflow/react',
  async (importOriginal) => ({
    ...(await importOriginal<any>()),
    useUpdateNodeInternals: () => vi.fn(),
    Handle: ({ id, type, ...props }: any) =>
      h('span', {
        'data-handle': id,
        'data-type': type,
        'aria-label': props['aria-label'],
      }),
  }),
);
vi.mock(
  '../packages/ui/src/components/ContractEditor/ContractEditor',
  async (importOriginal) => ({
    ...(await importOriginal<any>()),
    ContractEditor: ({ label, value, onChange }: any) =>
      h(
        'section',
        { 'data-contract': label },
        h('span', {}, JSON.stringify(value)),
        h(
          'button',
          {
            onClick: () =>
              onChange({ type: 'array', items: { type: 'number' } }),
          },
          `Change ${label}`,
        ),
      ),
  }),
);
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
it('renders named Switch handles, expands for cases, and preserves ports through raw and canvas views', async () => {
  const definition = switchDefinition();
  const node = definition.nodes[1];
  const parsed = parseRawDefinition(JSON.stringify(definition)).definition!;
  expect(parsed).toEqual(definition);
  const graph = canvasGraph(parsed);
  expect(
    graph.nodes.find((item) => item.id === node.id)!.height,
  ).toBeGreaterThan(116);
  expect(
    graph.edges
      .filter((edge) => edge.source === node.id)
      .map((edge) => edge.sourceHandle),
  ).toEqual(['investigate', 'ticket', 'assets', 'none']);
  await act(async () => root.render(h(FlowNode, { data: { node } } as any)));
  expect(
    Array.from(container.querySelectorAll('[data-type="source"]')).map((el) => [
      el.getAttribute('data-handle'),
      el.getAttribute('aria-label'),
    ]),
  ).toEqual([
    ['investigate', 'investigate'],
    ['ticket', 'ticket'],
    ['assets', 'assets'],
    ['none', 'none (fallback)'],
  ]);
});

it('creates a Branch with editable Boolean routes', async () => {
  const onApply = vi.fn();
  await act(async () =>
    root.render(
      h(
        DesignSystemProvider,
        {},
        h(SettingsDialog, {
          name: 'Test',
          description: '',
          definition: blankDefinition(),
          workflows: [],
          creating: true,
          onClose: vi.fn(),
          onApply,
        }),
      ),
    ),
  );
  const select = container.querySelector('select')!;
  await act(async () => {
    select.value = 'switch';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const button = (text: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (element) => element.textContent === text,
    )!;
  await act(async () => button('Add case').click());
  expect(
    container.querySelector('[aria-label="Case 2 branch name"]'),
  ).not.toBeNull();
  expect(container.textContent).toContain('When no case matches');
  expect(
    container.querySelector<HTMLSelectElement>(
      'select[aria-label="When no case matches"]',
    )!.value,
  ).toBe('fallback');
  await act(async () => button('Add node').click());
  expect(onApply.mock.calls[0][0].definition.nodes.at(-1)).toMatchObject({
    kind: 'switch',
    path: '',
    cases: [
      { port: 'true', equals: true },
      { port: 'case-1', equals: '' },
    ],
  });
  expect(onApply.mock.calls[0][0].definition.nodes.at(-1).default).toBe(
    'false',
  );
});

it('removes deleted and renamed Switch connections only when settings are applied', async () => {
  const definition = switchDefinition();
  const onApply = vi.fn();
  await act(async () =>
    root.render(
      h(
        DesignSystemProvider,
        {},
        h(SettingsDialog, {
          name: 'Test',
          description: '',
          definition,
          node: definition.nodes[1],
          workflows: [],
          onClose: vi.fn(),
          onApply,
        }),
      ),
    ),
  );
  const button = (text: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (element) => element.textContent === text,
    )!;
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="Remove case 1"]')!
      .click(),
  );
  const label = Array.from(container.querySelectorAll('label')).find(
    (element) => element.textContent?.startsWith('Fallback branch name'),
  )!;
  const input = container.querySelector<HTMLInputElement>(
    `[id="${label.htmlFor}"]`,
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, 'fallback');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(definition.edges).toHaveLength(5);
  expect(onApply).not.toHaveBeenCalled();
  await act(async () => button('Apply changes').click());
  const edited = onApply.mock.calls[0][0].definition;
  expect(
    edited.edges
      .filter((edge: any) => edge.source === 'route')
      .map((edge: any) => edge.port),
  ).toEqual(['ticket', 'assets']);
  expect(parseRawDefinition(JSON.stringify(edited)).publishError).toContain(
    'fallback',
  );
});
it('renders four labeled Batch handles with internal Start and End', async () => {
  await act(async () =>
    root.render(
      h(FlowNode, {
        data: {
          node: nodeSchema.parse({
            id: 'batch',
            label: 'Batch',
            kind: 'batch',
          }),
        },
      } as any),
    ),
  );
  expect(
    Array.from(container.querySelectorAll('[data-handle]')).map((el) => [
      el.getAttribute('data-handle'),
      el.getAttribute('data-type'),
    ]),
  ).toEqual([
    ['default', 'target'],
    ['complete', 'source'],
    ['item', 'source'],
    ['end', 'target'],
  ]);
  expect(container.textContent).toContain('Start');
  expect(container.textContent).not.toContain('Item result');
  expect(container.textContent).toContain('Out');
});
it('creates a Batch from the ordinary add dialog without a nested definition or workflow reference', async () => {
  const onApply = vi.fn();
  await act(async () =>
    root.render(
      h(
        DesignSystemProvider,
        {},
        h(SettingsDialog, {
          name: 'Test',
          description: '',
          definition: blankDefinition(),
          workflows: [],
          creating: true,
          onClose: vi.fn(),
          onApply,
        }),
      ),
    ),
  );
  const select = container.querySelector('select')!;
  expect(Array.from(select.options).map((o) => o.value)).toEqual([
    'agent',
    'script',
    'fetch',
    'wait',
    'input',
    'human',
    'switch',
    'workflow',
    'batch',
    'parallel',
  ]);
  await act(async () => {
    select.value = 'batch';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.textContent).toContain('List to process');
  expect(container.textContent).not.toContain('Child workflow');
  const limitLabel = Array.from(container.querySelectorAll('label')).find(
    (label) => label.textContent?.startsWith('Maximum items'),
  )!;
  const limitInput = container.querySelector<HTMLInputElement>(
    `[id="${limitLabel.htmlFor}"]`,
  )!;
  expect(limitInput.value).toBe('200');
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(limitInput, '250');
    limitInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const add = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent === 'Add node',
  )!;
  await act(async () => add.click());
  const node = onApply.mock.calls[0][0].definition.nodes.at(-1);
  expect(node).toMatchObject({
    kind: 'batch',
    itemsPath: '',
    maxItems: 250,
    concurrency: 5,
    failurePolicy: 'all',
  });
  expect(Object.keys(node).sort()).toEqual(
    [
      'id',
      'kind',
      'label',
      'position',
      'batchId',
      'inputSchema',
      'outputSchema',
      'itemsPath',
      'maxItems',
      'concurrency',
      'failurePolicy',
    ].sort(),
  );
});

it('adds an Agent directly inside a Batch and connects its first item route', async () => {
  const onApply = vi.fn();
  const definition = blankDefinition();
  definition.nodes.push(
    nodeSchema.parse({ id: 'batch', kind: 'batch', label: 'Batch' }),
  );
  await act(async () =>
    root.render(
      h(
        DesignSystemProvider,
        {},
        h(SettingsDialog, {
          name: 'Test',
          description: '',
          definition,
          workflows: [],
          creating: true,
          parentBatchId: 'batch',
          onClose: vi.fn(),
          onApply,
        }),
      ),
    ),
  );
  const select = container.querySelector('select')!;
  await act(async () => {
    select.value = 'agent';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const add = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent === 'Add node',
  )!;
  await act(async () => add.click());
  const updated = onApply.mock.calls[0][0].definition;
  const member = updated.nodes.at(-1);
  expect(member).toMatchObject({
    kind: 'agent',
    batchId: 'batch',
    position: { x: 130, y: 160 },
  });
  expect(updated.edges.at(-1)).toMatchObject({
    source: 'batch',
    port: 'item',
    target: member.id,
  });
  await act(async () =>
    root.render(h(FlowNode, { data: { node: member } } as any)),
  );
  expect(container.textContent).not.toContain('Item output');
  expect(container.textContent).toContain('Out');
});

it.each(['entry', 'exit'] as const)(
  'shares the %s contract with workflow settings without rewriting legacy constraints',
  async (kind) => {
    const definition = blankDefinition(),
      onApply = vi.fn();
    const shared = { type: 'array', items: { type: 'string' } };
    definition[kind === 'entry' ? 'inputSchema' : 'outputSchema'] = shared;
    const node = definition.nodes.find((n) => n.kind === kind)!;
    node.inputSchema = { minItems: 1 };
    await act(async () =>
      root.render(
        h(
          DesignSystemProvider,
          {},
          h(SettingsDialog, {
            name: 'Test',
            description: '',
            definition,
            node,
            workflows: [],
            onClose: vi.fn(),
            onApply,
          }),
        ),
      ),
    );
    expect(
      container.querySelector('[data-contract="Input / Output"]')!.textContent,
    ).toContain(JSON.stringify(shared));
    expect(
      container.querySelector(
        '[data-contract="Additional node input constraint"]',
      ),
    ).not.toBeNull();
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent === 'Change Input / Output')!
        .click(),
    );
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent === 'Apply changes')!
        .click(),
    );
    const result = onApply.mock.calls[0][0].definition;
    expect(result[kind === 'entry' ? 'inputSchema' : 'outputSchema']).toEqual({
      type: 'array',
      items: { type: 'number' },
    });
    expect(result.nodes.find((n: any) => n.kind === kind).inputSchema).toEqual({
      minItems: 1,
    });
  },
);
it('shows intrinsic Batch array contracts and explains selection by Items path', async () => {
  const definition = blankDefinition(),
    node = nodeSchema.parse({ id: 'batch', label: 'Batch', kind: 'batch' });
  await act(async () =>
    root.render(
      h(
        DesignSystemProvider,
        {},
        h(SettingsDialog, {
          name: 'Test',
          description: '',
          definition,
          node,
          workflows: [],
          onClose: vi.fn(),
          onApply: vi.fn(),
        }),
      ),
    ),
  );
  expect(
    container.querySelector('[data-contract="Expected format"]')!.textContent,
  ).toContain('{"type":"array"}');
  const inputSection = container.querySelector('[data-node-section="input"]')!;
  expect(
    inputSection.querySelector('select[aria-label="Source"]'),
  ).not.toBeNull();
  expect(
    inputSection.querySelector('[data-contract="Expected format"]'),
  ).not.toBeNull();
  expect(container.textContent).not.toContain('Input bindings');
  expect(
    container.querySelector('[data-contract="Result format"]')!.textContent,
  ).toContain('{"type":"array"}');
  expect(container.textContent).toContain('Input must be an array');
});

it.each([
  'entry',
  'exit',
  'agent',
  'script',
  'fetch',
  'condition',
  'workflow',
  'batch',
])('keeps the contract summary last in %s metadata', async (kind) => {
  const node = nodeSchema.parse({
    id: 'node',
    label: 'Example',
    kind,
    inputSchema: { type: 'object' },
    outputSchema: { type: 'string' },
    prompt: 'Write a greeting',
    command: 'return "hello";',
    url: 'https://example.com',
    path: 'ready',
    equals: true,
    workflowId: 'child',
    version: 1,
  });
  await act(async () => root.render(h(FlowNode, { data: { node } } as any)));
  const lines = Array.from(container.querySelectorAll('small'));
  expect(lines.at(-1)?.textContent).toBe('Object → Text');
  if (kind === 'fetch') expect(lines[0].textContent).toBe('Method: GET');
});

it.each([undefined, 'parent'])(
  'places a new Script clear of an existing Batch in scope %s',
  async (parentBatchId) => {
    let definition = blankDefinition();
    if (parentBatchId)
      definition.nodes.push(
        nodeSchema.parse({ id: parentBatchId, kind: 'batch', label: 'Parent' }),
      );
    const add = async (kind: string) => {
      const onApply = vi.fn();
      await act(async () =>
        root.render(
          h(
            DesignSystemProvider,
            {},
            h(SettingsDialog, {
              key: kind,
              name: 'Test',
              description: '',
              definition,
              workflows: [],
              creating: true,
              parentBatchId,
              onClose: vi.fn(),
              onApply,
            }),
          ),
        ),
      );
      await act(async () => {
        const select = container.querySelector('select')!;
        select.value = kind;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () =>
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent === 'Add node')!
          .click(),
      );
      definition = onApply.mock.calls[0][0].definition;
      return definition.nodes.at(-1)!;
    };
    const batch = await add('batch');
    const script = await add('script');
    const { canvasGraph } =
      await import('../packages/ui/src/features/workflows/canvasGraph');
    const rendered = canvasGraph(definition).nodes.find(
      (n) => n.id === batch.id,
    )!;
    const overlapX =
      Math.min(batch.position.x + rendered.width!, script.position.x + 220) -
      Math.max(batch.position.x, script.position.x);
    const overlapY =
      Math.min(batch.position.y + rendered.height!, script.position.y + 116) -
      Math.max(batch.position.y, script.position.y);
    expect(
      overlapX <= 0 || overlapY <= 0,
      `Batch and Script overlap by ${overlapX} × ${overlapY}`,
    ).toBe(true);
  },
);
it('creates a named unpublished child from Add node and keeps the dialog after a failed save', async () => {
  const onCreateChild = vi
    .fn()
    .mockRejectedValue(new Error('Draft changed elsewhere'));
  const onApply = vi.fn();
  await act(async () =>
    root.render(
      h(
        DesignSystemProvider,
        {},
        h(SettingsDialog, {
          name: 'Parent',
          description: 'Unsaved',
          definition: blankDefinition(),
          workflows: [],
          creating: true,
          onClose: vi.fn(),
          onApply,
          onCreateChild,
        }),
      ),
    ),
  );
  await act(async () => {
    const select = container.querySelector('select')!;
    select.value = 'workflow';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(
    container.querySelector<HTMLInputElement>('input[value="existing"]')!
      .checked,
  ).toBe(true);
  const add = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent === 'Add node',
  )!;
  expect(add.disabled).toBe(true);
  await act(async () =>
    container.querySelector<HTMLInputElement>('input[value="new"]')!.click(),
  );
  expect(container.textContent).not.toContain('Pinned version');
  const label = Array.from(container.querySelectorAll('label')).find((el) =>
    el.textContent?.startsWith('Workflow name'),
  )!;
  const input = document.getElementById(label.htmlFor) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, 'Gather evidence');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () =>
    Array.from(container.querySelectorAll('button'))
      .find((b) => b.textContent === 'Save and create child')!
      .click(),
  );
  expect(onCreateChild).toHaveBeenCalledTimes(1);
  const [name, settings, nodeId] = onCreateChild.mock.calls[0];
  expect(name).toBe('Gather evidence');
  expect(settings.description).toBe('Unsaved');
  expect(
    settings.definition.nodes.find((n: any) => n.id === nodeId),
  ).toMatchObject({
    kind: 'workflow',
    label: 'Gather evidence',
    version: null,
  });
  expect(onApply).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Draft changed elsewhere');
});
it('offers only library workflows and the current parents children as targets', async () => {
  const workflows = [
    { id: 'library', name: 'Library', latestVersion: 1 },
    {
      id: 'owned',
      name: 'My child',
      ownerWorkflowId: 'parent',
      latestVersion: 0,
    },
    {
      id: 'other',
      name: 'Other child',
      ownerWorkflowId: 'other-parent',
      latestVersion: 1,
    },
  ] as any;
  const node = nodeSchema.parse({
    id: 'ref',
    kind: 'workflow',
    label: 'Ref',
    workflowId: 'owned',
    version: null,
  });
  await act(async () =>
    root.render(
      h(
        DesignSystemProvider,
        {},
        h(SettingsDialog, {
          name: 'Parent',
          description: '',
          definition: blankDefinition(),
          workflows,
          workflowId: 'parent',
          node,
          onClose: vi.fn(),
          onApply: vi.fn(),
        }),
      ),
    ),
  );
  const options = Array.from(
    container.querySelectorAll('[aria-label="Workflow choices"] button span'),
  ).map((o) => o.textContent);
  expect(options).toContain('My child · Not published');
  expect(options).toContain('Library');
  expect(options).not.toContain('Other child');
});

it('creates a Wait with a duration expressed in days', async () => {
  const onApply = vi.fn();
  await act(async () =>
    root.render(
      h(
        DesignSystemProvider,
        {},
        h(SettingsDialog, {
          name: 'Test',
          description: '',
          definition: blankDefinition(),
          workflows: [],
          creating: true,
          onClose: vi.fn(),
          onApply,
        }),
      ),
    ),
  );
  const type = container.querySelector('select')!;
  await act(async () => {
    type.value = 'wait';
    type.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const unit = container.querySelector<HTMLSelectElement>(
    '[aria-label="Wait for unit"]',
  )!;
  await act(async () => {
    unit.value = '86400000';
    unit.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () =>
    Array.from(container.querySelectorAll('button'))
      .find((b) => b.textContent === 'Add node')!
      .click(),
  );
  expect(onApply.mock.calls[0][0].definition.nodes.at(-1)).toMatchObject({
    kind: 'wait',
    timing: { kind: 'duration', ms: 86_400_000 },
  });
});
it('removes the Timeout edge when disabling the deadline, preserving the Result route', async () => {
  const definition = blankDefinition();
  const agent = definition.nodes[1];
  if (agent.kind !== 'agent') throw new Error('Expected agent');
  agent.unclaimedTimeoutMs = 86_400_000;
  definition.edges.push({
    id: 'timeout',
    source: agent.id,
    port: 'timeout',
    target: 'exit',
  });
  const onApply = vi.fn();
  await act(async () =>
    root.render(
      h(
        DesignSystemProvider,
        {},
        h(SettingsDialog, {
          name: 'Test',
          description: '',
          definition,
          node: agent,
          workflows: [],
          onClose: vi.fn(),
          onApply,
        }),
      ),
    ),
  );
  await act(async () =>
    Array.from(container.querySelectorAll<HTMLLabelElement>('label'))
      .find((label) => label.textContent === 'Route on unclaimed timeout')!
      .click(),
  );
  await act(async () =>
    Array.from(container.querySelectorAll('button'))
      .find((b) => b.textContent === 'Apply changes')!
      .click(),
  );
  const saved = onApply.mock.calls[0][0].definition;
  expect(saved.nodes[1].unclaimedTimeoutMs).toBeUndefined();
  expect(saved.edges).toEqual(
    definition.edges.filter((e) => e.port !== 'timeout'),
  );
});
it('renders distinct Result and Timeout handles for an agent with a deadline', async () => {
  await act(async () =>
    root.render(
      h(FlowNode, {
        data: {
          node: nodeSchema.parse({
            id: 'a',
            kind: 'agent',
            label: 'Answer',
            prompt: 'Answer',
            unclaimedTimeoutMs: 259_200_000,
          }),
        },
      } as any),
    ),
  );
  expect(
    container
      .querySelector('[data-handle="timeout"]')
      ?.getAttribute('aria-label'),
  ).toBe('Timeout');
  expect(
    container
      .querySelector('[data-type="source"][data-handle="default"]')
      ?.getAttribute('aria-label'),
  ).toBe('Result');
  expect(container.textContent).toContain('3 days');
});
