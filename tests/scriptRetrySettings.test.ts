// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nodeSchema, type WorkflowNode } from '@interlock/core';
import { UiTestProvider } from './uiTestProvider';
import { ScriptRetrySettings } from '../packages/ui/src/features/workflows/ScriptRetrySettings';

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
});

function renderSettings(
  node: Extract<WorkflowNode, { kind: 'script' }>,
  onChange: (patch: Record<string, unknown>) => void,
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      h(UiTestProvider, null, h(ScriptRetrySettings, { node, onChange })),
    );
  });
  return container;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  );
  act(() => {
    descriptor?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

it('parses, deduplicates, validates, and clears retryExitCodes in ScriptRetrySettings', () => {
  const node = nodeSchema.parse({
    id: 'script-1',
    kind: 'script',
    label: 'Fetch',
    language: 'bash',
    command: 'curl -fsS https://example.com',
    transientRetry: {
      maxRetries: 2,
      initialBackoffMs: 1000,
      retryOn: 'recognized',
      retryExitCodes: [28],
    },
  }) as Extract<WorkflowNode, { kind: 'script' }>;
  const onChange = vi.fn();
  const el = renderSettings(node, onChange);

  const input = el.querySelector<HTMLInputElement>(
    'input[placeholder="e.g. 28, 56"]',
  );
  expect(input).not.toBeNull();
  expect(input!.value).toBe('28');

  // Valid comma-separated list deduplicates and saves.
  setInputValue(input!, '28, 56, 28');
  expect(onChange).toHaveBeenLastCalledWith({
    transientRetry: {
      maxRetries: 2,
      initialBackoffMs: 1000,
      retryOn: 'recognized',
      retryExitCodes: [28, 56],
    },
  });

  // Invalid exit code shows inline error, marks native validity invalid (blocking
  // SettingsDialog Apply), and does not emit a broken patch.
  const callsBeforeInvalid = onChange.mock.calls.length;
  setInputValue(input!, '0, 999');
  expect(onChange.mock.calls.length).toBe(callsBeforeInvalid);
  expect(input!.validity.valid).toBe(false);
  expect(input!.validationMessage).toBe(
    'Exit codes must be whole numbers from 1 to 255.',
  );
  expect(el.textContent).toContain(
    'Exit codes must be whole numbers from 1 to 255.',
  );

  // Clearing removes retryExitCodes cleanly and restores native validity.
  setInputValue(input!, '');
  expect(input!.validity.valid).toBe(true);
  expect(onChange).toHaveBeenLastCalledWith({
    transientRetry: {
      maxRetries: 2,
      initialBackoffMs: 1000,
      retryOn: 'recognized',
    },
  });
});

it('resets stale invalid retryExitCodes when toggling Automatic retry or switching nodes', () => {
  const makeNode = (id: string, enabled = true) =>
    nodeSchema.parse({
      id,
      kind: 'script',
      label: 'Fetch',
      language: 'bash',
      command: 'curl -fsS https://example.com',
      ...(enabled
        ? {
            transientRetry: {
              maxRetries: 2,
              initialBackoffMs: 1000,
              retryOn: 'recognized',
            },
          }
        : {}),
    }) as Extract<WorkflowNode, { kind: 'script' }>;

  const onChange = vi.fn();
  const el = renderSettings(makeNode('script-1', true), onChange);
  const getInput = () =>
    el.querySelector<HTMLInputElement>('input[placeholder="e.g. 28, 56"]');

  // Enter invalid input on script-1, then toggle Automatic retry off and back on.
  setInputValue(getInput()!, 'bad');
  expect(getInput()!.validity.valid).toBe(false);

  act(() => {
    root!.render(
      h(
        UiTestProvider,
        null,
        h(ScriptRetrySettings, { node: makeNode('script-1', false), onChange }),
      ),
    );
  });
  expect(getInput()).toBeNull();

  act(() => {
    root!.render(
      h(
        UiTestProvider,
        null,
        h(ScriptRetrySettings, { node: makeNode('script-1', true), onChange }),
      ),
    );
  });
  expect(getInput()!.value).toBe('');
  expect(getInput()!.validity.valid).toBe(true);

  // Enter invalid input on script-1, then switch to script-2 (same empty retryExitCodes).
  setInputValue(getInput()!, '999');
  expect(getInput()!.validity.valid).toBe(false);

  act(() => {
    root!.render(
      h(
        UiTestProvider,
        null,
        h(ScriptRetrySettings, { node: makeNode('script-2', true), onChange }),
      ),
    );
  });
  expect(getInput()!.value).toBe('');
  expect(getInput()!.validity.valid).toBe(true);
});
