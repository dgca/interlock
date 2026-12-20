// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';
import { UiTestProvider as DesignSystemProvider } from './uiTestProvider';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  blankDefinition,
  nodeSchema,
  workflowCatalogEntry,
  type Workflow,
} from '@interlock/core';
import { WorkflowLibrary } from '../packages/ui/src/features/workflows/WorkflowLibrary';
import { MoveWorkflowDialog } from '../packages/ui/src/features/workflows/MoveWorkflowDialog';
import { useWorkflowEditorNavigation } from '../packages/ui/src/features/workflows/workflowLibraryNavigation';
import { WorkflowChildren } from '../packages/ui/src/features/workflows/WorkflowChildren';
import { WorkflowDependencies } from '../packages/ui/src/features/workflows/WorkflowDependencies';
const rpc = vi.hoisted(() => ({
  create: vi.fn(),
  delete: vi.fn(),
  makeReusable: vi.fn(),
  dependencies: vi.fn(),
}));
vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    api: mockRpcClient({
      workflows: {
        catalog: { query: async () => [] },
        folders: { query: () => Promise.resolve([folder]) },
        dependencies: { query: rpc.dependencies },
        reusePreview: {
          query: () =>
            Promise.resolve({
              ownerWorkflowId: 'parent',
              pinnedVersions: [1],
              inheritedExecutor: 'Codex',
              affectedAutomationCount: 1,
            }),
        },
        makeReusable: { mutate: rpc.makeReusable },
        create: { mutate: rpc.create },
        delete: { mutate: rpc.delete },
      },
    }),
    download: vi.fn(),
    errorMessage: (e: Error) => e.message,
  };
});
function workflow(
  id: string,
  name: string,
  ownerWorkflowId: string | null = null,
  archived = false,
): Workflow {
  return {
    id,
    name,
    ownerWorkflowId,
    archived,
    description: '',
    draft: blankDefinition(),
    draftRevision: 1,
    latestVersion: 0,
    createdAt: '2026-11-08T12:00:00Z',
    updatedAt: '2026-11-08T12:00:00Z',
  };
}
const folder = { id: 'f', name: 'Shared steps' };
const parent = workflow('parent', 'Parent workflow');
const workflows = [
  parent,
  workflow('archived', 'Archived parent', null, true),
  workflow('child', 'Active helper', 'parent'),
  workflow('old', 'Archived helper', 'parent', true),
  workflow('other', 'Other helper', 'archived'),
];
const perform = async (fn: () => Promise<unknown>) => {
  await fn();
};
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function render(element: ReturnType<typeof h>) {
  await act(async () =>
    root.render(
      h(DesignSystemProvider, { env: 'test' }, h(MemoryRouter, {}, element)),
    ),
  );
}
function button(text: string) {
  const element = [
    ...container.querySelectorAll<HTMLButtonElement>('button'),
  ].find((el) => el.textContent?.trim() === text);
  expect(element, text).toBeTruthy();
  return element!;
}
async function search(label: string, text: string) {
  const input = container.querySelector<HTMLInputElement>(
    `input[aria-label="${label}"]`,
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return input;
}
it('shows only top-level cards by default and finds children across archive tabs', async () => {
  await render(
    h(WorkflowLibrary, {
      folders: [],
      workflows: workflows.map(workflowCatalogEntry),
      onSaved: vi.fn(),
      onOpen: vi.fn(),
      act: perform,
    }),
  );
  expect(
    container.querySelector('header input[aria-label="Search all workflows"]'),
  ).not.toBeNull();
  expect(
    [...container.querySelectorAll('header button')].at(-1)?.textContent,
  ).toContain('New workflow');
  expect(container.querySelectorAll('ul[role=list] > li')).toHaveLength(1);
  expect(container.textContent).toContain('Parent workflow');
  expect(container.textContent).not.toContain('Active helper');
  await search('Search all workflows', '  archived  ');
  const results = () =>
    container.querySelector('table[aria-label="All workflows"]')!;
  expect(results().querySelector('th a')?.textContent).toBe('Other helper');
  expect(results().querySelector('td a')?.textContent).toBe(
    'Child of Archived parent',
  );
  expect(results().querySelector('td a')?.getAttribute('href')).toBe(
    '/workflows/archived',
  );
  expect(results().querySelector('th a')?.getAttribute('href')).toBe(
    '/workflows/other',
  );
  expect(
    results().querySelector('button[aria-label="Actions for Other helper"]'),
  ).not.toBeNull();
  await act(async () => button('Archived 2').click());
  expect(results().textContent).toContain('Archived parent');
  expect(results().textContent).toContain('Archived helper');
  expect(
    results().querySelector('button[aria-label="Actions for Archived parent"]'),
  ).not.toBeNull();
  const input = await search('Search all workflows', 'not-found');
  await act(async () => button('Clear search').click());
  expect(input.value).toBe('');
  expect(document.activeElement).toBe(input);
  expect(container.querySelector('ul[role=list] > li')?.textContent).toContain(
    'Archived parent',
  );
});
it('browses all workflows without a query and returns to the previous scope on clear', async () => {
  await render(
    h(WorkflowLibrary, {
      folders: [],
      workflows: workflows.map(workflowCatalogEntry),
      onSaved: vi.fn(),
      onOpen: vi.fn(),
      act: perform,
    }),
  );
  function choose(value: string) {
    return act(() =>
      container
        .querySelector<HTMLInputElement>(
          'input[type=radio][value="' + value + '"]',
        )!
        .click(),
    );
  }
  choose('all');
  expect(button('Active 3')).toBeTruthy();
  expect(button('Archived 2')).toBeTruthy();
  const names = () =>
    [...container.querySelectorAll('tbody th a')].map((a) => a.textContent);
  expect(names()).toEqual(['Active helper', 'Other helper', 'Parent workflow']);
  const input = await search('Search all workflows', 'parent workflow');
  expect(names()).toEqual(['Active helper', 'Parent workflow']);
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="Clear workflow search"]')!
      .click(),
  );
  expect(document.activeElement).toBe(input);
  expect(names()).toHaveLength(3);
  await search('Search all workflows', 'helper');
  choose('browse');
  expect(input.value).toBe('');
  expect(container.querySelector('table')).toBeNull();
  expect(container.querySelectorAll('ul[role=list] > li')).toHaveLength(1);
});
it('keeps New workflow stable and prevents repeated pending creation', async () => {
  const onOpen = vi.fn();
  let resolve!: (value: unknown) => void;
  rpc.create.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await render(
    h(WorkflowLibrary, {
      folders: [],
      workflows: workflows.map(workflowCatalogEntry),
      onSaved: vi.fn(),
      onOpen,
      act: perform,
    }),
  );
  const create = button('New workflow');
  await act(async () => {
    create.click();
    create.click();
  });
  expect(rpc.create).toHaveBeenCalledTimes(1);
  expect(create.disabled).toBe(true);
  expect(create.textContent).toBe('New workflow');
  await act(async () => resolve({ id: 'new' }));
  expect(onOpen).toHaveBeenCalledWith('new');
});
it('returns from an archived child to the same filtered list', async () => {
  function Editor() {
    const { id = parent.id } = useParams();
    const workflow = workflows.find((w) => w.id === id)!;
    const { openWorkflow, goBack, label, childProps } =
      useWorkflowEditorNavigation(id, workflow.name, workflow.ownerWorkflowId);
    return id === parent.id
      ? h(WorkflowChildren, {
          ...childProps,
          workflow,
          workflows: workflows.map(workflowCatalogEntry),
          onOpen: openWorkflow,
          onCreate: vi.fn(),
          act: perform,
          disabled: false,
        })
      : h('button', { onClick: goBack }, label);
  }
  await render(
    h(
      Routes,
      {},
      h(Route, { path: '/', element: h(Editor) }),
      h(Route, { path: '/workflows/:id', element: h(Editor) }),
    ),
  );
  act(() => button('Archived 1').click());
  await search('Search child workflows', 'Archived');
  const archived = () =>
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Open Archived helper"]',
    );
  act(() => archived()!.click());
  act(() => button('Back to Parent workflow').click());
  expect(archived()).not.toBeNull();
  expect(
    container.querySelector<HTMLInputElement>(
      '[aria-label="Search child workflows"]',
    )?.value,
  ).toBe('Archived');
});
it('scopes child cards to their owner and preserves disabled navigation', async () => {
  const onOpen = vi.fn();
  const props = {
    workflow: parent,
    workflows: [
      ...workflows,
      workflow('second', 'Second helper', 'parent'),
    ].map(workflowCatalogEntry),
    onOpen,
    onCreate: vi.fn(),
    act: perform,
    disabled: false,
  };
  await render(h(WorkflowChildren, props));
  expect(container.querySelectorAll('ul[role=list] > li')).toHaveLength(2);
  expect(container.textContent).not.toContain('Other helper');
  const trigger = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Actions for Active helper"]',
  )!;
  async function remove() {
    act(() => {
      trigger.focus();
      trigger.click();
    });
    const item = document.querySelector<HTMLButtonElement>(
      '[aria-label="Delete Active helper"]',
    )!;
    expect(item.textContent).toContain('Delete');
    act(() => {
      item.focus();
      item.click();
    });
    await act(async () => new Promise(requestAnimationFrame));
  }
  await remove();
  expect(onOpen).not.toHaveBeenCalled();
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(
    'Active helper',
  );
  await act(async () => {
    const cancelButton = [
      ...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button'),
    ].find((button) => button.textContent === 'Cancel')!;
    cancelButton.focus();
    cancelButton.click();
    await new Promise(requestAnimationFrame);
  });
  await act(async () => new Promise(requestAnimationFrame));
  expect(document.activeElement).toBe(trigger);
  await remove();
  await act(async () => {
    const confirm = [
      ...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button'),
    ].find((button) => button.textContent === 'Delete')!;
    confirm.focus();
    confirm.click();
    await new Promise(requestAnimationFrame);
  });
  await act(async () => new Promise(requestAnimationFrame));
  expect(rpc.delete).toHaveBeenCalledWith({ id: 'child' });
  expect(document.activeElement).toBe(
    container.querySelector('input[aria-label="Search child workflows"]'),
  );
  expect(onOpen).not.toHaveBeenCalled();

  await act(async () => button('Archived 1').click());
  const open = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Open Archived helper"]',
  )!;
  await act(async () => open.click());
  expect(onOpen).toHaveBeenCalledWith('old');
  await render(h(WorkflowChildren, { ...props, disabled: true }));
  const disabled = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Open Archived helper"]',
  )!;
  expect(disabled.disabled).toBe(true);
  expect(button('New child').disabled).toBe(true);
  expect(
    container.querySelector<HTMLButtonElement>(
      'button[aria-label="Actions for Archived helper"]',
    )!.disabled,
  ).toBe(true);
  onOpen.mockClear();
  await act(async () => disabled.click());
  expect(onOpen).not.toHaveBeenCalled();
});

it('browses folders and restores the folder after global search before creating in it', async () => {
  rpc.create.mockResolvedValueOnce({ id: 'new' });
  const items = [
    ...workflows,
    {
      ...workflow('w', 'Summarize'),
      folderId: folder.id,
      description: 'Collect relevant news',
    },
  ];
  await render(
    h(WorkflowLibrary, {
      folders: [folder],
      workflows: items.map(workflowCatalogEntry),
      onSaved: vi.fn(),
      onOpen: vi.fn(),
      act: perform,
    }),
  );
  expect(button('Active 2')).toBeTruthy();
  expect(button('Archived 1')).toBeTruthy();
  expect(container.textContent).not.toContain('Summarize');
  const folderLink = container.querySelector<HTMLAnchorElement>(
    'a[aria-label="Shared steps"]',
  )!;
  act(() => folderLink.click());
  expect(container.querySelector('h1')?.textContent).toBe(folder.name);
  expect(button('Active 1')).toBeTruthy();
  expect(button('Archived 0')).toBeTruthy();
  expect(container.textContent).toContain('Summarize');
  expect(container.textContent).not.toContain('Parent workflow');
  await search('Search all workflows', 'Parent workflow');
  expect(container.textContent).toContain('Active helper');
  await search('Search all workflows', 'relevant');
  expect(container.querySelector('mark')?.textContent).toBe('relevant');
  expect(container.querySelector('td a')?.textContent).toBe(folder.name);
  await search('Search all workflows', '');
  expect(container.querySelector('h1')?.textContent).toBe(folder.name);
  await act(async () => {
    button('New workflow').click();
    await Promise.resolve();
  });
  expect(rpc.create).toHaveBeenCalledWith({
    name: 'Untitled workflow',
    folderId: folder.id,
  });
});

it('offers version choices only on matching steps still needing them in the working draft', async () => {
  const uses = ['Current', 'Older', 'Unpinned', 'Replaced'].map((stepName) => ({
    stepName,
    stepId: stepName,
    name: 'Active helper',
    workflowId: 'child',
    pinnedVersion: 1,
    version: 2,
  }));
  rpc.dependencies.mockResolvedValue({ version: 1, uses, usedBy: [] });
  const draft = blankDefinition();
  draft.nodes = uses.map(({ stepId }, i) =>
    nodeSchema.parse({
      kind: 'workflow',
      id: stepId,
      label: stepId,
      workflowId: i === 3 ? 'other' : 'child',
      version: [2, 1, null, 1][i],
    }),
  );
  const onEdit = vi.fn();
  await render(
    h(WorkflowDependencies, {
      workflow: parent,
      workflows: [
        workflowCatalogEntry(parent),
        workflowCatalogEntry({ ...workflows[2], latestVersion: 2 }),
      ],
      draft,
      onEdit,
    }),
  );
  const rows = container.querySelectorAll('tbody tr');
  const pin = rows[0].lastElementChild!;
  expect(pin.querySelector('span')?.textContent).toBe('v1');
  expect(pin.querySelector('small')?.textContent).toBe('Draft · v2');
  expect(pin.querySelector('button')).toBeNull();
  expect(rows[3].querySelector('button')).toBeNull();
  act(() => button('v2 available').click());
  expect(onEdit).toHaveBeenCalledWith(draft.nodes[1], true);
  act(() => button('Choose version').click());
  expect(onEdit).toHaveBeenCalledWith(draft.nodes[2], true);
});

it('previews the pin, executor and automation consequences before releasing a child', async () => {
  const close = vi.fn();
  await render(
    h(MoveWorkflowDialog, {
      workflow: workflows[2],
      act: perform,
      onClose: close,
    }),
  );
  await act(async () => new Promise(requestAnimationFrame));
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain('Codex');
  expect(dialog.textContent).toContain('v1');
  expect(dialog.textContent).toContain('1 automation');
  const click = async (label: string) =>
    act(async () =>
      [...dialog.querySelectorAll('button')]
        .find((b) => b.textContent === label)!
        .click(),
    );
  await click('Shared steps');
  expect(rpc.makeReusable).not.toHaveBeenCalled();
  await click('Make reusable');
  expect(rpc.makeReusable).toHaveBeenCalledWith({
    id: 'child',
    expectedOwnerWorkflowId: 'parent',
    folderId: 'f',
  });
  expect(close).toHaveBeenCalledTimes(1);
});
