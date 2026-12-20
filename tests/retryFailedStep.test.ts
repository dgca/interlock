// @vitest-environment jsdom
import { act, createElement as h, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  blankDefinition,
  nodeSchema,
  type Run,
  type NodeExecution,
} from '@interlock/core';
import { RetryFailedStep } from '../packages/ui/src/features/runs/RetryFailedStep';
import { UiTestProvider } from './uiTestProvider';

let root: Root;
let container: HTMLElement;
const retry = vi.fn<ComponentProps<typeof RetryFailedStep>['retry']>();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  retry.mockReset();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function failed(kind: NodeExecution['kind'], id = '54fc0801-abcd'): Run {
  const time = new Date().toISOString();
  return {
    id,
    workflowId: 'w',
    workflowName: 'Publish',
    version: 4,
    cursor: 'post',
    status: 'failed',
    createdAt: time,
    updatedAt: time,
    input: null,
    value: null,
    executions: [
      {
        id: 'visit',
        nodeId: 'post',
        label: 'Post release notes',
        kind,
        status: 'failed',
        input: null,
        startedAt: time,
        childRunIds: [],
        nextItem: 0,
      },
    ],
  };
}

function render(run: Run, method?: string, child?: Run) {
  const definition = blankDefinition();
  if (method)
    definition.nodes[1] = nodeSchema.parse({
      id: 'post',
      label: 'Post release notes',
      kind: 'fetch',
      method,
      url: 'https://example.com/?token=secret',
    });
  act(() =>
    root.render(
      h(
        UiTestProvider,
        { env: 'test' },
        h(RetryFailedStep, {
          run,
          definition,
          runIndex: new Map(child ? [[child.id, child]] : []),
          busy: false,
          retry,
        }),
      ),
    ),
  );
}

const dialog = () => document.querySelector('[role="dialog"]');
function click(label: string) {
  const button = [...document.querySelectorAll('button')].find(
    (button) => button.textContent === label,
  );
  expect(button).toBeDefined();
  act(() => button!.click());
}

it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
  'confirms %s on the cursor even if the last completed visit differs',
  (method) => {
    const run = failed('agent');
    Object.assign(run.executions[0], {
      nodeId: 'previous',
      label: 'Draft',
      status: 'completed',
    });
    render(run, method);
    click('Retry failed step…');
    const text = dialog()?.textContent;
    expect(text).toContain('Retry “Post release notes”?');
    expect(text).toContain(method);
    expect(text).toContain('Publish · v4 · 54fc0801');
    expect(text).not.toContain('secret');
    click('Cancel');
    expect(dialog()).toBeNull();
    expect(retry).not.toHaveBeenCalled();
  },
);

it.each(['GET', 'HEAD', 'OPTIONS'])('retries %s directly', (method) => {
  render(failed('fetch'), method);
  click('Retry failed step');
  expect(retry).toHaveBeenCalledOnce();
  expect(dialog()).toBeNull();
});

it('keeps a Script reconciliation error in the dialog until retry succeeds', () => {
  render(failed('script'));
  click('Retry failed step…');
  expect(dialog()?.textContent).toContain('previous process stopped');
  expect(retry).not.toHaveBeenCalled();
  retry.mockImplementationOnce((_, reject) => {
    reject?.('Reconcile the uncertain background Script');
    return Promise.resolve();
  });
  click('Retry step');
  expect(dialog()?.textContent).toContain(
    'Reconcile the uncertain background Script',
  );
  retry.mockImplementationOnce((success) => {
    success?.();
    return Promise.resolve();
  });
  click('Retry step');
  expect(dialog()).toBeNull();
});

it('checks only attached children whose steps resume with the parent', () => {
  const parent = failed('workflow');
  const child = failed('script', 'child');
  parent.executions[0].childRunIds = [child.id];
  render(parent, undefined, child);
  click('Retry failed step…');
  expect(dialog()?.textContent).toContain('child run');
  click('Cancel');
  render(parent, undefined, { ...child, parentMode: 'detached' });
  click('Retry failed step');
  render(parent, undefined, { ...child, status: 'completed' });
  click('Retry failed step');
  expect(retry).toHaveBeenCalledTimes(2);
});

it('warns when an automatic version move could turn a read into a write', () => {
  const run = failed('fetch');
  run.versionPolicy = 'latest-compatible';
  render(run, 'GET');
  click('Retry failed step…');
  expect(dialog()?.textContent).toContain('newer workflow version');
  expect(dialog()?.textContent).not.toContain('GET');
  expect(retry).not.toHaveBeenCalled();
});

it('checks attached reads for automatic and explicit version moves', () => {
  const parent = failed('batch');
  const child = failed('fetch', 'child');
  child.executions[0].request = {
    method: 'GET',
    url: 'https://example.com',
    headers: {},
  };
  child.executions[0].version = child.version;
  parent.executions[0].childRunIds = [child.id];
  render(parent, undefined, child);
  click('Retry failed step');
  render(parent, undefined, {
    ...child,
    versionPolicy: 'latest-compatible',
  });
  click('Retry failed step…');
  expect(dialog()?.textContent).toContain('newer version');
  click('Cancel');
  render(parent, undefined, { ...child, version: 5 });
  click('Retry failed step…');
  expect(dialog()?.textContent).toContain('newer version');
  expect(retry).toHaveBeenCalledOnce();
});
