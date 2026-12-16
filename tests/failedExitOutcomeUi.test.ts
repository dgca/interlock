// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { TestSuite, WorkflowDefinition } from '@interlock/core';
import { UiTestProvider } from './uiTestProvider';
import { NodeInspector } from '../packages/ui/src/features/workflows/NodeInspector';
import {
  suiteContent,
  suiteDraft,
} from '../packages/ui/src/features/testing/suiteDraft';

const roots: Root[] = [];

beforeAll(() => {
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
});

function mount(element: ReturnType<typeof createElement>) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(createElement(UiTestProvider, null, element));
  });
  return {
    container,
    rerender: (next: ReturnType<typeof createElement>) =>
      act(() => {
        root.render(createElement(UiTestProvider, null, next));
      }),
  };
}

function controlByLabel<T extends HTMLElement>(
  container: HTMLElement,
  text: string,
): T {
  const label = [...container.querySelectorAll('label')].find((el) =>
    el.textContent?.trim().startsWith(text),
  );
  if (!label) throw new Error(`Label not found: ${text}`);
  const id = label.getAttribute('for');
  const control = id
    ? container.querySelector<T>(`#${CSS.escape(id)}`)
    : label.querySelector<T>('input,select,textarea');
  if (!control) throw new Error(`Control not found for label: ${text}`);
  return control;
}

function setControlValue(
  control: HTMLInputElement | HTMLSelectElement,
  value: string,
  eventName: 'input' | 'change',
) {
  const proto =
    control instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(control, value);
  control.dispatchEvent(new Event(eventName, { bubbles: true }));
}

const baseDefinition: WorkflowDefinition = {
  inputSchema: {},
  outputSchema: {},
  maxSteps: 10,
  nodes: [
    {
      id: 'entry',
      kind: 'entry',
      label: 'Start',
      inputSchema: {},
      outputSchema: {},
      position: { x: 0, y: 0 },
    },
    {
      id: 'exit',
      kind: 'exit',
      label: 'Delivery blocked',
      inputSchema: {},
      outputSchema: {},
      position: { x: 200, y: 0 },
    },
  ],
  edges: [{ id: 'e1', source: 'entry', target: 'exit', port: 'default' }],
};

it('edits Exit outcome and failure message while disabling Continue as new', () => {
  const onChange = vi.fn();
  const exitNode = baseDefinition.nodes[1] as Extract<
    WorkflowDefinition['nodes'][number],
    { kind: 'exit' }
  >;

  const { container, rerender } = mount(
    createElement(NodeInspector, {
      node: exitNode,
      definition: baseDefinition,
      workflows: [],
      onChange,
    }),
  );

  const outcomeSelect = controlByLabel<HTMLSelectElement>(container, 'Outcome');
  expect(outcomeSelect.value).toBe('completed');
  expect(
    [...container.querySelectorAll('label')].some(
      (el) => el.textContent?.trim() === 'Failure message',
    ),
  ).toBe(false);

  act(() => {
    setControlValue(outcomeSelect, 'failed', 'change');
  });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      id: 'exit',
      outcome: 'failed',
      continueAsNew: undefined,
    }),
  );

  const failedNode = { ...exitNode, outcome: 'failed' as const };
  rerender(
    createElement(NodeInspector, {
      node: failedNode,
      definition: {
        ...baseDefinition,
        nodes: [baseDefinition.nodes[0], failedNode],
      },
      workflows: [],
      onChange,
    }),
  );

  const continueSwitch = controlByLabel<HTMLInputElement>(
    container,
    'Continue as new',
  );
  expect(continueSwitch.disabled).toBe(true);

  const messageInput = controlByLabel<HTMLInputElement>(
    container,
    'Failure message',
  );
  act(() => {
    setControlValue(messageInput, 'Could not open PR', 'input');
  });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      id: 'exit',
      outcome: 'failed',
      error: 'Could not open PR',
    }),
  );

  const selectAfter = controlByLabel<HTMLSelectElement>(container, 'Outcome');
  act(() => {
    setControlValue(selectAfter, 'completed', 'change');
  });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      id: 'exit',
      outcome: undefined,
      error: undefined,
    }),
  );
});

it('preserves expectedStatus when round-tripping a saved test suite draft', () => {
  const saved: TestSuite = {
    id: 'suite-1',
    workflowId: 'wf-1',
    name: 'Delivery checks',
    description: '',
    revision: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    cases: [
      {
        id: 'blocked',
        name: 'Blocked delivery',
        input: { blocked: true },
        expectedStatus: 'failed',
        assertions: [],
        qualityGuidance: '',
      },
    ],
  };

  const draft = suiteDraft(saved);
  expect(draft.cases[0].expectedStatus).toBe('failed');
  const next = suiteContent(draft);
  expect(next.cases[0].expectedStatus).toBe('failed');
});
