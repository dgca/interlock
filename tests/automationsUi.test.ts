// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router';
import { UiTestProvider as DesignSystemProvider } from './uiTestProvider';
import { TRPCClientError } from '@interlock/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { triggerRevisionConflict } from '@interlock/core';
import {
  definition,
  workflow,
  trigger,
  inspection,
  fullAccess,
  button,
  field,
  eventPreview,
  cleanupEvent,
} from './fixtures/automationUi';
import { Automations } from '../packages/ui/src/features/automations/Automations';
import {
  refreshQueries,
  trpc,
  useQueryClient,
} from '../packages/ui/src/lib/query';
const rpc = vi.hoisted(() => ({
  list: vi.fn(),
  inspect: vi.fn(),
  preview: vi.fn(),
  manage: vi.fn(),
  access: vi.fn(),
  approve: vi.fn(),
  versions: vi.fn(),
  catalog: vi.fn(),
  workflow: vi.fn(),
}));
vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    api: mockRpcClient({
      triggers: {
        access: { query: rpc.access },
        approveAndEnable: { mutate: rpc.approve },
        list: { query: rpc.list },
        inspect: { query: rpc.inspect },
        preview: { query: rpc.preview },
        manage: { mutate: rpc.manage },
      },
      workflows: {
        catalog: { query: rpc.catalog },
        versions: { query: rpc.versions },
        get: { query: rpc.workflow },
      },
    }),
    errorMessage: (e: Error) => e.message,
  };
});
let root: Root, container: HTMLDivElement;
let queryClient: ReturnType<typeof useQueryClient>;
function Layout() {
  queryClient = useQueryClient();
  const location = useLocation();
  return h(
    'div',
    {},
    h('output', { 'data-location': true }, location.pathname + location.search),
    h(Outlet, {}),
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  rpc.catalog.mockReset().mockResolvedValue([workflow]);
  rpc.workflow.mockReset().mockResolvedValue(workflow);
  rpc.versions.mockResolvedValue([{ workflowId: 'w', version: 1, definition }]);
  rpc.preview.mockResolvedValue({ upcoming: [] });
  rpc.inspect.mockResolvedValue(inspection());
  rpc.manage.mockResolvedValue({ applied: true, trigger: trigger() });
  rpc.access.mockResolvedValue({ required: false });
  rpc.list.mockResolvedValue({
    items: [{ ...trigger(), lastActivity: null, actionType: 'workflow' }],
    total: 1,
    nextOffset: null,
    counts: { all: 1, enabled: 0, disabled: 1, attention: 0 },
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function render(path = '/automations/new?type=schedule&workflow=w') {
  await act(async () =>
    root.render(
      h(
        DesignSystemProvider,
        { env: 'test' },
        h(
          MemoryRouter,
          { initialEntries: [path] },
          h(
            Routes,
            {},
            h(
              Route,
              { element: h(Layout) },
              ...[
                '/automations',
                '/automations/new',
                '/automations/:automationId',
                '/automations/:automationId/edit',
              ].map((path) =>
                h(Route, { key: path, path, element: h(Automations) }),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
async function fill(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      'value',
    )!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit() {
  await act(async () =>
    document
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  );
}

it('saves exact input keys and typed values, defaults disabled, and opens ordinary detail', async () => {
  await render();
  await fill(field('Name'), 'Morning review');
  await fill(field('Attempts'), '3');
  expect(field('Enable when created').checked).toBe(false);
  await submit();
  expect(rpc.manage).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'create',
      workflowId: 'w',
      enabled: false,
      config: expect.objectContaining({
        input: { repository: 'dgca/interlock', attempts: 3, options: {} },
        missedFirePolicy: 'skip',
      }),
    }),
  );
  expect(document.querySelector('[data-location]')?.textContent).toBe(
    '/automations/t',
  );
  expect(document.body.textContent).not.toContain('Review before enabling');
});
it('waits for and retries the exact unpublished Schedule contract', async () => {
  const draft = { ...workflow, latestVersion: 0 };
  rpc.catalog.mockResolvedValue([draft]);
  rpc.versions.mockResolvedValueOnce([]);
  let fail!: (error: Error) => void;
  rpc.workflow
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    )
    .mockResolvedValueOnce(draft);
  await render();
  await fill(field('Name'), 'Morning review');
  expect(button('Create').disabled).toBe(true);
  await submit();
  expect(rpc.manage).not.toHaveBeenCalled();
  await act(async () => fail(new Error('Draft contract unavailable')));
  expect(document.body.textContent).toContain('Draft contract unavailable');
  expect(button('Create').disabled).toBe(true);
  await submit();
  expect(rpc.manage).not.toHaveBeenCalled();
  await act(async () => button('Retry contract').click());
  expect(rpc.workflow).toHaveBeenCalledTimes(2);
  expect(rpc.versions).toHaveBeenCalledTimes(1);
  expect(field('Name').value).toBe('Morning review');
  await submit();
  expect(rpc.manage).not.toHaveBeenCalled();
  await fill(field('Repository'), 'dgca/interlock');
  await fill(field('Attempts'), '3');
  await submit();
  expect(rpc.manage).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      workflowId: draft.id,
      config: expect.objectContaining({
        input: expect.objectContaining({
          repository: 'dgca/interlock',
          attempts: 3,
        }),
      }),
    }),
  );
});

it('keeps malformed nested input focused while a published Schedule contract refreshes', async () => {
  await render('/automations/t/edit');
  await fill(field('Repository'), 'my local repository');
  const options = document.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="options"]',
  )!;
  await act(async () => options.focus());
  await fill(options, '{"local":');
  const expectLocalInput = () => {
    expect(options.isConnected).toBe(true);
    expect(options.value).toBe('{"local":');
    expect(document.activeElement).toBe(options);
    expect(field('Repository').value).toBe('my local repository');
  };

  let fail!: (error: Error) => void;
  rpc.versions.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  rpc.catalog.mockResolvedValue([{ ...workflow, latestVersion: 2 }]);
  await act(async () =>
    refreshQueries(queryClient, trpc.workflows.catalog.queryFilter()),
  );
  expect(button('Save changes').disabled).toBe(true);
  expectLocalInput();
  await submit();
  expect(rpc.manage).not.toHaveBeenCalled();

  await act(async () => fail(new Error('Published contract unavailable')));
  expect(document.body.textContent).toContain('Published contract unavailable');
  expect(button('Save changes').disabled).toBe(true);
  expectLocalInput();

  await act(async () => button('Retry contract').click());
  expect(document.body.textContent).toContain(
    'Could not read the latest workflow contract',
  );
  expect(button('Save changes').disabled).toBe(true);
  expectLocalInput();

  rpc.versions.mockResolvedValueOnce([
    {
      workflowId: workflow.id,
      version: 2,
      definition: {
        ...definition,
        inputSchema: {
          ...definition.inputSchema,
          properties: {
            ...definition.inputSchema.properties,
            options: {
              type: 'string',
              title: 'Release token',
              pattern: '^release-',
            },
          },
        },
      },
    },
  ]);
  await act(async () => button('Retry contract').click());
  expectLocalInput();
  await fill(options, '"other"');
  expect(field('Release token').value).toBe('other');
  await submit();
  expect(rpc.manage).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Workflow inputs');
  await fill(field('Release token'), 'release-2');
  await submit();
  expect(rpc.manage).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      config: expect.objectContaining({
        input: {
          repository: 'my local repository',
          attempts: 2,
          options: 'release-2',
        },
      }),
    }),
  );
});

it('keeps malformed whole input through first publication of a Schedule target', async () => {
  const draft = {
    ...workflow,
    latestVersion: 0,
    draft: { ...definition, inputSchema: { type: 'string' } },
  };
  rpc.catalog.mockResolvedValue([draft]);
  rpc.versions.mockResolvedValueOnce([]);
  rpc.workflow.mockResolvedValue(draft);
  await render();
  await fill(field('Name'), 'Morning review');
  const input = document.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Workflow input"]',
  )!;
  await act(async () => input.focus());
  await fill(input, '{"repository":');

  let publish!: (versions: unknown[]) => void;
  rpc.versions.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        publish = resolve;
      }),
  );
  // The exact draft read can observe publication before the catalog does.
  rpc.workflow.mockResolvedValue({ ...draft, latestVersion: 1 });
  await act(async () =>
    refreshQueries(
      queryClient,
      trpc.workflows.get.queryFilter({ id: workflow.id }),
    ),
  );
  expect(button('Create').disabled).toBe(true);
  expect(input.isConnected).toBe(true);
  expect(input.value).toBe('{"repository":');
  expect(document.activeElement).toBe(input);

  await act(async () =>
    publish([{ workflowId: workflow.id, version: 1, definition }]),
  );
  expect(input.isConnected).toBe(true);
  expect(input.value).toBe('{"repository":');
  expect(document.activeElement).toBe(input);
  await submit();
  expect(rpc.manage).not.toHaveBeenCalled();
  await fill(input, '{"repository":"local","attempts":5}');
  expect(field('Repository').value).toBe('local');
  expect(field('Name').value).toBe('Morning review');
  await submit();
  expect(rpc.manage).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      config: expect.objectContaining({
        input: { repository: 'local', attempts: 5 },
      }),
    }),
  );
});

it('keeps the Create label when enabling and prevents duplicate pending submissions', async () => {
  await render();
  expect(
    window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
  ).toBe(true);
  await fill(field('Name'), 'Morning review');
  expect(button('Create')).toBeTruthy();
  await act(async () => field('Enable when created').click());
  expect(button('Create')).toBeTruthy();
  let finish!: (value: any) => void;
  rpc.manage.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await submit();
  await submit();
  expect(rpc.manage).toHaveBeenCalledTimes(1);
  expect(rpc.manage.mock.calls[0][0].enabled).toBe(true);
  expect(button('Cancel').disabled).toBe(true);
  await act(async () =>
    finish({ applied: true, trigger: { ...trigger(), enabled: true } }),
  );
  expect(document.querySelector('[data-location]')?.textContent).toBe(
    '/automations/t',
  );
});
it('retains edits and activation after failed immediate enablement', async () => {
  const message = 'Publish this workflow before enabling its trigger';
  rpc.manage.mockRejectedValueOnce(
    new TRPCClientError(message, {
      result: {
        error: { code: -32600, message, data: { code: 'BAD_REQUEST' } },
      },
    }),
  );
  await render();
  await fill(field('Name'), 'Keep this name');
  await act(async () => field('Enable when created').click());
  await submit();
  expect(field('Name').value).toBe('Keep this name');
  expect(field('Enable when created').checked).toBe(true);
  expect(document.body.textContent).toContain('Publish this workflow');
  expect(button('Create').disabled).toBe(false);
  expect(document.querySelector('[data-location]')?.textContent).toContain(
    '/automations/new',
  );
});

it('keeps an unacknowledged automation creation draft available and offers a catalog check', async () => {
  rpc.manage.mockRejectedValueOnce(new TRPCClientError('Failed to fetch'));
  await render();
  await fill(field('Name'), 'Keep this automation');
  await submit();
  await submit();
  expect(rpc.manage).toHaveBeenCalledTimes(1);
  expect(field('Name').value).toBe('Keep this automation');
  expect(document.body.textContent).toContain(
    'could not confirm whether the automation was created',
  );
  expect(document.querySelector('a[target="_blank"]')?.textContent).toContain(
    'Check Automations',
  );
});
it('does not submit stale JSON when a complex input is invalid', async () => {
  await render();
  await fill(field('Name'), 'Invalid JSON');
  await fill(
    document.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label=options]',
    )!,
    '{invalid',
  );
  await submit();
  expect(rpc.manage).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Enter valid workflow inputs.');
});
it('keeps interval and cron drafts when switching timing modes', async () => {
  await render();
  await fill(field('Run every'), '17');
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[value=cron]')!.click(),
  );
  await fill(field('Cron expression'), '0 6 * * *');
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[value=interval]')!.click(),
  );
  expect(field('Run every').value).toBe('17');
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[value=cron]')!.click(),
  );
  expect(field('Cron expression').value).toBe('0 6 * * *');
});
it('applies URL filters and preserves the list destination through detail navigation', async () => {
  await render('/automations?workflow=w&status=disabled&search=review');
  expect(
    container.querySelector('header input[aria-label="Filter by workflow"]'),
  ).not.toBeNull();
  expect(
    container.querySelector('header input[aria-label="Search automations"]'),
  ).not.toBeNull();
  expect(container.querySelector('header a')?.textContent).toBe(
    'New automation',
  );
  expect(rpc.list).toHaveBeenCalledWith({
    workflowId: 'w',
    status: 'disabled',
    search: 'review',
    offset: 0,
    limit: 20,
  });
  const link = [...document.querySelectorAll<HTMLAnchorElement>('a')].find(
    (a) => a.textContent?.includes('Daily review'),
  )!;
  await act(async () => link.click());
  const back = document.querySelector<HTMLButtonElement>(
    'button[aria-label="Back to automations"]',
  )!;
  await act(async () => back.click());
  expect(document.querySelector('[data-location]')?.textContent).toBe(
    '/automations?workflow=w&status=disabled&search=review',
  );
});
it('preserves advanced configuration and rejects revision conflicts without discarding edits', async () => {
  const saved = {
    ...trigger(),
    missedFirePolicy: 'run_once',
    pauseAfterConsecutiveFailures: 3,
    tags: { repo: 'dgca/interlock' },
    bindings: { triggerId: 'options.triggerId' },
  };
  rpc.inspect.mockResolvedValue(inspection(saved as any));
  rpc.manage.mockRejectedValueOnce(new Error(triggerRevisionConflict));
  await render('/automations/t/edit');
  await fill(field('Name'), 'Local edit');
  await submit();
  expect(rpc.manage).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'update',
      id: 't',
      expectedRevision: 4,
      config: expect.objectContaining({
        name: 'Local edit',
        missedFirePolicy: 'run_once',
        pauseAfterConsecutiveFailures: 3,
        tags: { repo: 'dgca/interlock' },
        bindings: { triggerId: 'options.triggerId' },
      }),
    }),
  );
  expect(field('Name').value).toBe('Local edit');
  expect(document.body.textContent).toContain(
    'This automation changed elsewhere',
  );
  await act(async () => button('Load latest').click());
  await act(async () => button('Keep editing').click());
  expect(field('Name').value).toBe('Local edit');
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[value=cron]')!.click(),
  );
  await fill(field('Cron expression'), '0 6 * * *');
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[value=interval]')!.click(),
  );
  await act(async () => {
    const unit = field('Unit');
    unit.value = '3600000';
    unit.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const options = () =>
    document.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label=options]',
    )!;
  await fill(options(), '{invalid');
  rpc.inspect.mockResolvedValue(
    inspection({
      ...saved,
      revision: 5,
      name: 'Remote edit',
      timing: { type: 'interval', intervalMs: 30000 },
    } as any),
  );
  await act(async () => button('Load latest').click());
  await act(async () => button('Discard changes').click());
  expect(field('Name').value).toBe('Remote edit');
  expect(field('Run every').value).toBe('30');
  expect(field('Unit').value).toBe('1000');
  expect(options().value).toBe('{}');
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[value=cron]')!.click(),
  );
  expect(field('Cron expression').value).toBe('0 9 * * 1-5');
});

it('checks the saved revision before retrying an uncertain automation update', async () => {
  rpc.manage.mockRejectedValueOnce(new TRPCClientError('Failed to fetch'));
  await render('/automations/t/edit');
  await fill(field('Name'), 'Retained edit');
  await submit();
  await submit();
  expect(rpc.manage).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain(
    'could not confirm whether the automation was saved',
  );
  await act(async () => button('Load latest').click());
  await act(async () => button('Discard changes').click());
  expect(field('Name').value).toBe('Retained edit');
  expect(button('Save changes').disabled).toBe(false);
});
it('shows load failure with retry rather than an editable blank configuration', async () => {
  rpc.inspect.mockRejectedValueOnce(new Error('Connection lost'));
  await render('/automations/t/edit');
  expect(document.body.textContent).toContain('Connection lost');
  expect(document.querySelector('form')).toBeNull();
  expect(button('Save changes').disabled).toBe(true);
  await act(async () => button('Retry loading').click());
  expect(field('Name').value).toBe('Daily review');
});

it('keeps the editor usable when an incomplete timezone has existing preview times', async () => {
  rpc.preview.mockResolvedValue({ upcoming: ['2026-11-09T16:00:00Z'] });
  await render();
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[value=cron]')!.click(),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 275));
  });
  await fill(field('Timezone'), 'Mars/Olympus');
  await fill(field('Name'), 'Invalid zone');
  await submit();
  expect(rpc.manage).not.toHaveBeenCalled();
  expect(field('Timezone').getAttribute('aria-invalid')).toBe('true');
  expect(field('Cron expression').getAttribute('aria-invalid')).not.toBe(
    'true',
  );
});
it('retains the saved enabled state and refresh error without an enable-success banner', async () => {
  await render('/automations/t');
  rpc.manage.mockResolvedValueOnce({
    applied: true,
    trigger: { ...trigger(), enabled: true, revision: 5 },
  });
  rpc.inspect.mockRejectedValueOnce(new Error('Read failed after write'));
  await act(async () => field('Enabled').click());
  expect(document.body.textContent).not.toContain('Automation enabled.');
  expect(document.body.textContent).toContain('Read failed after write');
  expect(field('Enabled').checked).toBe(true);
  expect(field('Enabled').disabled).toBe(true);
  expect(rpc.manage).toHaveBeenCalledTimes(1);
  await act(async () => button('Reload automation').click());
  expect(rpc.manage).toHaveBeenCalledTimes(1);
});

it('creates an event handler with a watched source distinct from the target', async () => {
  await render('/automations/new?type=event&workflow=w');
  await fill(field('Name'), 'Build failure handler');
  await act(async () => field('Watch runs from').click());
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role=option]')]
      .find((el) => el.textContent === 'Any workflow')!
      .click(),
  );
  await submit();
  expect(rpc.manage).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'create',
      workflowId: 'w',
      enabled: false,
      config: expect.objectContaining({
        kind: 'event',
        events: ['failed'],
        scope: { type: 'library' },
        action: { type: 'workflow' },
      }),
    }),
  );
});
it('clears an incompatible Exit filter when switching to a library event source', async () => {
  rpc.inspect.mockResolvedValue(inspection(cleanupEvent as any));
  await render('/automations/t/edit');
  await act(async () => field('Watch runs from').click());
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role=option]')]
      .find((el) => el.textContent === 'Any workflow')!
      .click(),
  );
  await submit();
  expect(rpc.manage).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'update',
      config: expect.objectContaining({
        scope: { type: 'library' },
        waitForQuiescence: true,
      }),
    }),
  );
  expect(rpc.manage.mock.calls[0][0].config.exitNodeId).toBeUndefined();
});
it('validates unbound input fields even when other fields use schedule metadata', async () => {
  rpc.inspect.mockResolvedValue(
    inspection({
      ...trigger(),
      bindings: { triggerId: 'options.triggerId' },
    } as any),
  );
  await render('/automations/t/edit');
  await fill(field('Attempts'), '');
  await submit();
  expect(rpc.manage).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Workflow inputs');
});

it('accepts an empty required string when the workflow contract allows it', async () => {
  await render();
  await fill(field('Name'), 'Empty string is a value');
  await fill(field('Repository'), '');
  expect(document.querySelector('form')!.checkValidity()).toBe(true);
  await submit();
  expect(rpc.manage).toHaveBeenCalledWith(
    expect.objectContaining({
      config: expect.objectContaining({
        input: expect.objectContaining({ repository: '' }),
      }),
    }),
  );
});

it('keeps list context visible while loading without showing a false empty state', async () => {
  let finish!: (value: unknown) => void;
  rpc.list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await render('/automations?status=disabled&search=review');
  expect(document.querySelector('h1')?.textContent).toBe('Automations');
  expect(
    document.querySelector(
      'nav[aria-label="Automation views"] a[aria-current=page]',
    )?.textContent,
  ).toBe('Disabled');
  expect(document.querySelector('[role=status]')?.textContent).toBe(
    'Loading automations…',
  );
  expect(document.body.textContent).not.toContain('No automations yet');
  expect(document.body.textContent).not.toContain('No matching automations');
  await act(async () =>
    finish({
      items: [],
      total: 0,
      nextOffset: null,
      counts: { all: 0, enabled: 0, disabled: 0, attention: 0 },
    }),
  );
  expect(document.body.textContent).toContain('No matching automations');
  expect(document.body.textContent).not.toContain('Loading automations…');
});

it("does not show another query's rows when a filter request fails and retries the selected query", async () => {
  await render('/automations');
  expect(document.body.textContent).toContain('Daily review');
  let reject!: (reason: Error) => void;
  rpc.list.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const enabled = document.querySelector<HTMLAnchorElement>(
    'nav[aria-label="Automation views"] a[href="/automations?status=enabled"]',
  )!;
  await act(async () => enabled.click());
  expect(document.body.textContent).not.toContain('Daily review');
  expect(document.body.textContent).toContain('Loading automations');
  await act(async () => reject(new Error('Filter request failed')));
  expect(document.body.textContent).toContain('Filter request failed');
  expect(document.body.textContent).not.toContain('Daily review');
  expect(document.body.textContent).not.toContain('No matching automations');
  rpc.list.mockResolvedValueOnce({
    items: [{ ...trigger(), enabled: true, name: 'Enabled review' }],
    total: 1,
    nextOffset: null,
    counts: { all: 2, enabled: 1, disabled: 1, attention: 0 },
  });
  await act(async () => button('Retry automations').click());
  expect(rpc.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: 'enabled' }),
  );
  expect(document.body.textContent).toContain('Enabled review');
});

it('retains rows on a failed refresh of the same query', async () => {
  await render('/automations');
  rpc.list.mockRejectedValueOnce(new Error('Refresh failed'));
  await act(async () => refreshQueries(queryClient));
  expect(document.body.textContent).toContain(
    'Could not refresh automations. Showing the last loaded data.',
  );
  expect(document.body.textContent).toContain('Refresh failed');
  expect(document.body.textContent).toContain('Daily review');
});

it('edits and validates literal siblings of a nested schedule binding', async () => {
  rpc.versions.mockResolvedValue([
    {
      workflowId: 'w',
      version: 1,
      definition: {
        ...definition,
        inputSchema: {
          ...definition.inputSchema,
          properties: {
            ...definition.inputSchema.properties,
            options: {
              type: 'object',
              properties: {
                repository: { type: 'string' },
                triggerId: { type: 'string' },
              },
              required: ['repository', 'triggerId'],
              additionalProperties: false,
            },
          },
        },
      },
    },
  ]);
  rpc.inspect.mockResolvedValue(
    inspection({
      ...trigger(),
      bindings: { triggerId: 'options.triggerId' },
      input: {
        repository: 'dgca/interlock',
        attempts: 2,
        options: { repository: 'before' },
      },
    } as any),
  );
  await render('/automations/t/edit');
  const options = document.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label=options]',
  )!;
  expect(options.readOnly).toBe(false);
  await fill(options, '{"repository":7}');
  await submit();
  expect(rpc.manage).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Workflow inputs');
  await fill(options, '{"repository":"after"}');
  await submit();
  expect(rpc.manage).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'update',
      config: expect.objectContaining({
        bindings: { triggerId: 'options.triggerId' },
        input: expect.objectContaining({ options: { repository: 'after' } }),
      }),
    }),
  );
});

it('shows an automatically paused schedule without claiming it listens for events', async () => {
  rpc.list.mockResolvedValue({
    items: [
      {
        ...trigger(),
        enabled: true,
        autoPaused: { at: workflow.createdAt, reason: 'Failures' },
        consecutiveFailures: 3,
      },
    ],
    total: 1,
    nextOffset: null,
    counts: { all: 1, enabled: 0, disabled: 0, attention: 1 },
  });
  await render('/automations');
  expect(document.body.textContent).toContain('Automatically paused');
  expect(document.body.textContent).not.toContain('Listening for events');
});

it('keeps the Enabled switch at the saved value while enabling and after rejection', async () => {
  let reject!: (error: Error) => void;
  rpc.manage.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  await render('/automations/t');
  expect(field('Enabled').checked).toBe(false);
  expect(document.querySelector('header [role=status]')?.textContent).toBe(
    'Every 5 minutes · Repository review',
  );
  await act(async () => field('Enabled').click());
  expect(field('Enabled').checked).toBe(false);
  expect(field('Enabled').disabled).toBe(true);
  await act(async () => field('Enabled').click());
  expect(rpc.manage).toHaveBeenCalledTimes(1);
  expect(rpc.manage).toHaveBeenCalledWith({
    action: 'enable',
    id: 't',
    expectedRevision: 4,
  });
  await act(async () => reject(new Error('Revision changed')));
  expect(field('Enabled').checked).toBe(false);
  expect(field('Enabled').disabled).toBe(false);
  expect(document.body.textContent).toContain('Revision changed');
  const saved = { ...trigger(), enabled: true, revision: 5 };
  rpc.manage.mockResolvedValueOnce({ applied: true, trigger: saved });
  rpc.inspect.mockResolvedValueOnce(inspection(saved));
  await act(async () => field('Enabled').click());
  expect(field('Enabled').checked).toBe(true);
  expect(document.body.textContent).not.toContain('Automation enabled.');
  expect(document.body.textContent).not.toContain('Revision changed');
});

it('confirms switch-off even when the workflow cannot be enabled, and preserves state on cancel or failure', async () => {
  rpc.inspect.mockResolvedValue(
    inspection({ ...trigger(), enabled: true, canEnable: false }),
  );
  await render('/automations/t');
  const toggle = field('Enabled');
  expect(toggle.disabled).toBe(false);
  await act(async () => {
    toggle.focus();
    toggle.click();
  });
  expect(toggle.checked).toBe(true);
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(
    'Existing active and queued runs continue.',
  );
  expect(rpc.manage).not.toHaveBeenCalled();
  await act(async () => {
    button('Cancel').focus();
    button('Cancel').click();
    await new Promise(requestAnimationFrame);
  });
  await act(async () => new Promise(requestAnimationFrame));
  expect(document.activeElement).toBe(toggle);
  expect(toggle.checked).toBe(true);
  await act(async () => toggle.click());
  rpc.manage.mockRejectedValueOnce(new Error('Could not disable'));
  await act(async () => button('Disable automation').click());
  expect(toggle.checked).toBe(true);
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(
    'Could not disable',
  );
  rpc.manage.mockResolvedValueOnce({
    applied: true,
    trigger: { ...trigger(), canEnable: false, revision: 5 },
  });
  rpc.inspect.mockResolvedValue(
    inspection({ ...trigger(), canEnable: false, revision: 5 }),
  );
  await act(async () => button('Disable automation').click());
  expect(field('Enabled').checked).toBe(false);
  expect(field('Enabled').disabled).toBe(true);
  expect(document.querySelector('[role=dialog]')).toBeNull();
  expect(document.body.textContent).toContain(
    'Automation disabled. Existing runs continue.',
  );
});

it('keeps an auto-paused automation enabled and resumes through its warning action', async () => {
  rpc.inspect.mockResolvedValue(
    inspection({
      ...trigger(),
      enabled: true,
      autoPaused: { at: workflow.createdAt, reason: 'Failures' },
    } as any),
  );
  await render('/automations/t');
  expect(field('Enabled').checked).toBe(true);
  expect(document.querySelector('header [role=status]')?.textContent).toBe(
    'Auto-paused · Every 5 minutes · Repository review',
  );
  const saved = { ...trigger(), enabled: true, revision: 5 };
  rpc.manage.mockResolvedValueOnce({
    applied: true,
    trigger: { ...saved, autoPaused: null },
  });
  rpc.inspect.mockResolvedValue(inspection(saved));
  await act(async () => {
    const resume = button('Resume automation');
    resume.focus();
    resume.click();
  });
  expect(rpc.manage).toHaveBeenCalledWith({
    action: 'enable',
    id: 't',
    expectedRevision: 4,
  });
  expect(field('Enabled').checked).toBe(true);
  expect(document.body.textContent).not.toContain('Resume automation');
  expect(document.body.textContent).not.toContain('Automation enabled.');
  expect(document.activeElement).toBe(field('Enabled'));
});

it('opens deletion directly and returns focus to Delete on cancel', async () => {
  await render('/automations/t');
  const remove = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Delete automation"]',
  )!;
  expect(remove.textContent).toBe('Delete');
  expect(remove.hasAttribute('aria-haspopup')).toBe(false);
  await act(async () => {
    remove.focus();
    remove.click();
  });
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(
    'Delete automation?',
  );
  await act(async () => {
    button('Cancel').focus();
    button('Cancel').click();
    await new Promise(requestAnimationFrame);
  });
  await act(async () => new Promise(requestAnimationFrame));
  expect(document.activeElement).toBe(remove);
  expect(rpc.manage).not.toHaveBeenCalled();
});

it('does not label disabled automation as auto-paused when old pause metadata remains', async () => {
  rpc.inspect.mockResolvedValue(
    inspection({
      ...trigger(),
      autoPaused: { at: workflow.createdAt, reason: 'Failures' },
    } as any),
  );
  await render('/automations/t');
  expect(field('Enabled').checked).toBe(false);
  expect(document.querySelector('header [role=status]')?.textContent).toBe(
    'Every 5 minutes · Repository review',
  );
});

it('does not replace a newer cached revision with an older mutation acknowledgment', async () => {
  await render('/automations/t');
  let acknowledge!: (result: unknown) => void;
  rpc.manage.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        acknowledge = resolve;
      }),
  );
  await act(async () => field('Enabled').click());
  const newer = inspection({ ...trigger(), revision: 6, enabled: false });
  await act(async () => {
    queryClient.setQueryData(
      trpc.triggers.inspect.queryKey({ id: 't', offset: 0, limit: 20 }),
      newer,
    );
  });
  rpc.inspect.mockImplementationOnce(() => new Promise(() => {}));
  await act(async () =>
    acknowledge({
      applied: true,
      trigger: { ...trigger(), revision: 5, enabled: true },
    }),
  );
  expect(field('Enabled').checked).toBe(false);
  expect(
    queryClient.getQueryData(
      trpc.triggers.inspect.queryKey({ id: 't', offset: 0, limit: 20 }),
    ),
  ).toMatchObject({ trigger: { revision: 6, enabled: false } });
});

async function clickReview(control: HTMLElement) {
  await act(async () => {
    control.click();
    await Promise.resolve();
  });
}

it('creates an automation disabled and opens a separate access review before enabling', async () => {
  rpc.access.mockResolvedValue(fullAccess);
  await render();
  await fill(field('Name'), 'Daily review');
  await clickReview(field('Enable when created'));
  await submit();
  expect(rpc.manage).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'create', enabled: false }),
  );
  expect(button('Approve and enable').disabled).toBe(true);
  expect(document.activeElement?.textContent).toBe(
    'Review access before enabling',
  );
  expect(document.body.textContent).toContain('outside the worktree');
  await clickReview(button('Keep disabled'));
  expect(field('Enabled').checked).toBe(false);
  expect(rpc.approve).not.toHaveBeenCalled();
});
it('pins resume to the reviewed revision and access, and blocks stale retries', async () => {
  rpc.inspect.mockResolvedValue({
    ...inspection(),
    trigger: {
      ...trigger(),
      enabled: true,
      autoPaused: { at: workflow.createdAt, reason: 'Access changed' },
    },
  });
  rpc.access.mockResolvedValue(fullAccess);
  rpc.approve.mockRejectedValue(new Error('Access changed'));
  await render('/automations/t');
  await clickReview(button('Resume automation'));
  expect(rpc.access).toHaveBeenCalledWith({
    workflowId: 'w',
    triggerId: 't',
    expectedRevision: 4,
  });
  expect(document.body.textContent).toContain('dgca/interlock');
  expect(button('Approve and resume').disabled).toBe(true);
  await clickReview(
    field('I trust this workflow to run unattended with Full access.'),
  );
  await clickReview(button('Approve and resume'));
  expect(rpc.approve).toHaveBeenCalledWith({
    id: 't',
    expectedRevision: 4,
    expectedFingerprint: fullAccess.fingerprint,
  });
  expect(rpc.manage).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Access changed');
  expect(button('Approve and resume').disabled).toBe(true);
});

it('reviews the authoritative event source and filters from the preview', async () => {
  rpc.access.mockResolvedValue(eventPreview);
  await render('/automations/t');
  await clickReview(field('Enabled'));
  expect(document.body.textContent).toContain(
    'source and its owned child workflows',
  );
  expect(document.body.textContent).toContain('Exit node published');
  expect(rpc.manage).not.toHaveBeenCalled();
});
