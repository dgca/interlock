// @vitest-environment jsdom
import { TRPCClientError } from '@interlock/client';
import { blankDefinition } from '@interlock/core';
import { act, createElement as h, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkflowEditor } from '../packages/ui/src/features/workflows/WorkflowEditor';
import { UiTestProvider } from './uiTestProvider';

const restore = vi.hoisted(() => vi.fn());
vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    api: mockRpcClient({
      workflows: { restorePublished: { mutate: restore } },
    }),
    errorMessage: (error: Error) => error.message,
  };
});
vi.mock(
  '../packages/ui/node_modules/@xyflow/react',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    ReactFlow: () => null,
  }),
);
vi.mock('../packages/ui/src/design-system/CodeEditor/CodeEditor', () => ({
  CodeEditor: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (text: string) => void;
  }) =>
    h(
      'button',
      { 'aria-label': 'Break JSON', onClick: () => onChange('{') },
      value,
    ),
}));

const workflow = {
  id: 'release',
  name: 'Release',
  description: '',
  draft: blankDefinition(),
  draftRevision: 4,
  latestVersion: 2,
  draftMatchesLatest: false,
  archived: false,
  createdAt: '',
  updatedAt: '',
};
let root: Root;
const saved = vi.fn();
const dirty = vi.fn();
const interact = (action: () => void) =>
  act(() => Promise.resolve().then(action));
const render = async (
  current: ComponentProps<typeof WorkflowEditor>['workflow'] = workflow,
) => {
  await interact(() =>
    root.render(
      h(
        UiTestProvider,
        { env: 'test' },
        h(WorkflowEditor, {
          workflow: current,
          workflows: [],
          onSaved: saved,
          onDirty: dirty,
          onRun: vi.fn(),
          onBack: vi.fn(),
          onPublicationChecked: vi.fn(),
          act: vi.fn(),
        }),
      ),
    ),
  );
};
const button = (name: string) =>
  Array.from(document.querySelectorAll('button')).find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent) === name,
  )!;
const click = async (name: string) => {
  expect(button(name), name).toBeTruthy();
  await interact(() => button(name).click());
};
const editRaw = async () => {
  await render();
  await interact(() =>
    document.querySelector<HTMLInputElement>('input[value="raw"]')!.click(),
  );
  await click('Break JSON');
  await click('Workflow actions');
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await interact(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('discards malformed Raw edits locally and resets the Raw baseline', async () => {
  await editRaw();
  await click('Discard changes…');
  await click('Discard changes');
  expect(JSON.parse(button('Break JSON').textContent)).toEqual(workflow.draft);
  expect(button('Discard').disabled).toBe(true);
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(saved).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
});

it.each([{ draftRevision: 5 }, { latestVersion: 3 }])(
  'blocks a stale restore after %o',
  async (change) => {
    await editRaw();
    await click('Restore published version…');
    await render({ ...workflow, ...change });
    expect(button('Restore v2').disabled).toBe(true);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      'changed elsewhere',
    );
    await click('Cancel');
    expect(button('Break JSON').textContent).toBe('{');
    expect(restore).not.toHaveBeenCalled();
  },
);

it('holds the dialog while restoring and preserves local edits on failure', async () => {
  let rejectRestore!: (error: Error) => void;
  restore.mockReturnValueOnce(
    new Promise((_, reject) => {
      rejectRestore = reject;
    }),
  );
  await editRaw();
  await click('Restore published version…');
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    'unsaved changes',
  );
  await click('Restore v2');
  expect(restore).toHaveBeenCalledWith({
    id: 'release',
    draftRevision: 4,
    version: 2,
  });
  expect(button('Restore v2').disabled).toBe(true);
  expect(button('Cancel').disabled).toBe(true);
  expect(button('Close dialog').disabled).toBe(true);
  await interact(() =>
    rejectRestore(
      new TRPCClientError('Unable to restore', {
        result: {
          error: {
            code: -32600,
            message: 'Unable to restore',
            data: { code: 'BAD_REQUEST' },
          },
        },
      }),
    ),
  );
  expect(
    document.querySelector('[role="dialog"] [role="alert"]')?.textContent,
  ).toContain('Unable to restore');
  await click('Cancel');
  expect(button('Break JSON').textContent).toBe('{');
  expect(dirty).toHaveBeenLastCalledWith(true);
  expect(saved).not.toHaveBeenCalled();
});

it('keeps a lost response distinct from a remote edit after the draft refreshes', async () => {
  restore.mockRejectedValueOnce(new TRPCClientError('Failed to fetch'));
  await editRaw();
  await click('Restore published version…');
  await click('Restore v2');
  await render({ ...workflow, draftRevision: 5, draftMatchesLatest: true });
  expect(
    document.querySelector('[role="dialog"] [role="alert"]')?.textContent,
  ).toContain('could not confirm the restore');
  expect(button('Restore v2').disabled).toBe(true);
  await click('Cancel');
  expect(button('Break JSON').textContent).toBe('{');
});
