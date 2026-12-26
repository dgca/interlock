// @vitest-environment jsdom
import { transferableAbortController } from 'node:util';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { UiTestProvider as DesignSystemProvider } from './uiTestProvider';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  blankDefinition,
  calculateDistribution,
  reportFilterSchema,
  type WorkflowReport,
} from '@interlock/core';
import {
  report,
  activeRun,
  wait,
  dashboard,
  pendingReport,
} from './fixtures/reportUi';
import { routes } from '../packages/ui/src/routes';
import { paths, runReturnLocation } from '../packages/ui/src/routes/paths';

const query = vi.hoisted(() => vi.fn());
const summaries = vi.hoisted(() => vi.fn());
let dashboardOverrides: Record<string, unknown> = {};
vi.mock('../packages/ui/src/lib/engineEvents', () => ({
  subscribeToEngineEvents: () => () => {},
}));
vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    api: mockRpcClient({
      connection: {
        query: async () => ({ engineUrl: 'http://127.0.0.1:4310' }),
      },
      workflows: {
        catalog: { query: async () => [{ id: 'w1', name: 'Tagged work' }] },
        get: {
          query: async () => ({
            id: 'w1',
            name: 'Tagged work',
            draft: blankDefinition(),
          }),
        },
      },
      requests: { list: { query: async () => ({ items: [], total: 0 }) } },
      triggers: { attention: { query: async () => ({ items: [], total: 0 }) } },
      pauses: { list: { query: async () => ({ items: [], total: 0 }) } },
      runs: {
        summaries: { query: summaries },
      },
      // The dashboard wraps the same report; tests drive that report.
      report: {
        dashboard: {
          query: async (input: unknown) => {
            const report = (await query(input)) as WorkflowReport;
            return { ...dashboard(report), ...dashboardOverrides };
          },
        },
      },
    }),
    errorMessage: (error: Error) => error.message,
  };
});
vi.mock('../packages/ui/src/features/workflows/WorkflowEditor', () => ({
  WorkflowEditor: ({
    section,
    sectionView,
  }: {
    section: string;
    sectionView: () => unknown;
  }) =>
    section === 'report' ? sectionView() : h('p', null, 'Workflow editor'),
}));
vi.mock('../packages/ui/src/features/runs/RunList', () => ({
  RunList: () => h('div', null, 'Runs route'),
}));
vi.mock('../packages/ui/src/components/ConnectDialog/ConnectDialog', () => ({
  ConnectDialog: () => null,
}));

let activeRuns: object[] = [];
let attentionRuns: object[] = [];
let root: Root;
let container: HTMLDivElement;
let router: ReturnType<typeof createMemoryRouter>;
beforeAll(async () => {
  await import('../packages/ui/src/features/report/WorkflowReportView');
});
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'AbortController',
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
  summaries.mockReset().mockImplementation(({ tab }) => {
    const items =
      tab === 'active' ? activeRuns : tab === 'attention' ? attentionRuns : [];
    return Promise.resolve({
      items,
      counts: {
        active: activeRuns.length,
        attention: attentionRuns.length,
        history: 0,
      },
      total: items.length,
      offset: 0,
      nextOffset: null,
    });
  });
  attentionRuns = [];
  activeRuns = [];
  dashboardOverrides = {};
  query
    .mockReset()
    .mockImplementation(async ({ tags }) => report(tags ? 1 : 4));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  container.remove();
  vi.unstubAllGlobals();
});
async function mount(path = '/report') {
  router = createMemoryRouter(routes, { initialEntries: [path] });
  await act(async () =>
    root.render(
      h(DesignSystemProvider, { env: 'test' }, h(RouterProvider, { router })),
    ),
  );
}
async function click(label: string) {
  const control = [
    ...document.querySelectorAll<HTMLElement>('button, nav a'),
  ].find(
    (element) =>
      (element.getAttribute('aria-label') ?? element.textContent) === label,
  );
  expect(control, label).toBeTruthy();
  await act(async () => control!.click());
}
async function input(label: string, value: string) {
  const field = document.querySelector<HTMLInputElement>(
    `input[aria-label="${label}"]`,
  )!;
  expect(field, label).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function openTags() {
  await click('Filter by tags');
}
const runCountLabel = () =>
  [...container.querySelectorAll('p')].find(
    (element) => element.textContent === 'Runs',
  );
const runCount = () =>
  [...container.querySelectorAll('p')].find(
    (element) => element.textContent === 'Runs',
  )!.parentElement!.parentElement!.textContent;

it('navigates the actual App from Runs to global and workflow Reports without changing hook order', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await mount('/runs');
    expect(container.textContent).toContain('Runs route');
    await click('Report');
    expect(router.state.location.pathname).toBe('/report');
    expect(container.textContent).toContain('Performance & cost report');
    expect(query).toHaveBeenLastCalledWith(
      expect.objectContaining({ workflowId: undefined, limit: 1000 }),
    );
    expect(
      container.querySelector('nav a[aria-current="page"]')?.textContent,
    ).toBe('Report');
    await act(async () => {
      await router.navigate('/workflows/w1/report');
    });
    expect(router.state.location.search).toBe('?view=report');
    expect(query).toHaveBeenLastCalledWith(
      expect.objectContaining({ workflowId: 'w1' }),
    );
    await click('Runs');
    await click('Report');
    expect(query).toHaveBeenLastCalledWith(
      expect.objectContaining({ workflowId: undefined }),
    );
    expect(container.textContent).not.toContain('Unexpected Application Error');
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(
      /change in the order of Hooks|Should have a queue|Rendered fewer hooks/,
    );
  } finally {
    errors.mockRestore();
  }
});

it('applies every literal tag only on Apply and clears back to the unfiltered report', async () => {
  await mount();
  expect(query.mock.calls[0][0]).not.toHaveProperty('tags');
  expect(runCount()).toContain('4');
  await openTags();
  await click('Add condition');
  await input('Matching tags key 1', 'repo.name');
  await input('Matching tags value 1', 'org/repo');
  await click('Add condition');
  await input('Matching tags key 2', '__proto__');
  await input('Matching tags value 2', 'batch=1');
  expect(query).toHaveBeenCalledTimes(1);
  await click('Apply filters');
  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      tags: JSON.parse('{"repo.name":"org/repo","__proto__":"batch=1"}'),
    }),
  );
  expect(runCount()).toContain('1');
  expect(
    container.querySelector('button[aria-haspopup="dialog"]')!.textContent,
  ).toContain('(2)');
  expect(new URLSearchParams(router.state.location.search).get('tags')).toBe(
    '{"repo.name":"org/repo","__proto__":"batch=1"}',
  );
  await click('Clear all');
  expect(router.state.location.search).toBe('');
  expect(query.mock.lastCall![0]).not.toHaveProperty('tags');
  expect(runCount()).toContain('4');
  expect(
    container.querySelector('input[aria-label="Matching tags key 1"]'),
  ).toBeNull();
});

it('focuses duplicate-tag feedback and retains edits across a server error before clearing', async () => {
  await mount();
  await openTags();
  await click('Add condition');
  await input('Matching tags key 1', 'batch');
  await click('Add condition');
  await input('Matching tags key 2', 'batch');
  await click('Apply filters');
  expect(query).toHaveBeenCalledTimes(1);
  const error = document.querySelector('[role="alert"]')!;
  expect(error.textContent).toBe('Each tag key must be unique.');
  expect(document.activeElement).toBe(error);
  await input('Matching tags key 2', 'repo');
  expect(document.querySelector('[role="alert"]')).toBeNull();
  query.mockRejectedValueOnce(new Error('Report unavailable'));
  await click('Apply filters');
  expect(container.textContent).toContain('Report unavailable');
  await click('Filter by tags (2)');
  expect(
    document.querySelector<HTMLInputElement>(
      'input[aria-label="Matching tags key 2"]',
    )!.value,
  ).toBe('repo');
  await click('Cancel');
  await click('Clear all');
  expect(container.textContent).not.toContain('Report unavailable');
  expect(runCount()).toContain('4');
});

it('keeps the current filtered report when an earlier request finishes later', async () => {
  let resolve!: (result: WorkflowReport) => void;
  query.mockReturnValueOnce(
    new Promise<WorkflowReport>((done) => {
      resolve = done;
    }),
  );
  await mount();
  await openTags();
  await click('Add condition');
  await input('Matching tags key 1', 'batch');
  await click('Apply filters');
  expect(runCount()).toContain('1');
  await act(async () => resolve(report(4)));
  expect(runCount()).toContain('1');
});

function expectNoMetrics() {
  expect(runCountLabel()).toBeUndefined();
  expect(container.textContent).not.toContain('Attributed Spend');
  expect(container.textContent).not.toMatch(/[14]\.0000 USD/);
}
async function addRepoFilter() {
  await openTags();
  await click('Add condition');
  await input('Matching tags key 1', 'repo');
  await input('Matching tags value 1', 'private/repo');
}
it('hides earlier totals and spend while Apply loads or fails, then retries the current tags', async () => {
  await mount();
  expect(runCount()).toContain('4');
  expect(container.textContent).toContain('4.0000 USD');
  await addRepoFilter();
  const pending = pendingReport();
  query.mockReturnValueOnce(pending.promise);
  await click('Apply filters');
  expect(
    container.querySelector('button[aria-haspopup="dialog"]')!.textContent,
  ).toContain('(1)');
  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({ tags: { repo: 'private/repo' } }),
  );
  expect(container.textContent).toContain('Loading report');
  expectNoMetrics();
  await act(async () =>
    pending.reject(new Error('Filtered report unavailable')),
  );
  expect(container.textContent).toContain('Filtered report unavailable');
  expectNoMetrics();
  await click('Refresh');
  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({ tags: { repo: 'private/repo' } }),
  );
  expect(container.textContent).not.toContain('Filtered report unavailable');
  expect(runCount()).toContain('1');
  expect(container.textContent).toContain('1.0000 USD');
});
it('restores the cached unfiltered report when Clear refresh fails, then retries that scope', async () => {
  await mount();
  await addRepoFilter();
  await click('Apply filters');
  expect(runCount()).toContain('1');
  expect(container.textContent).toContain('1.0000 USD');
  const pending = pendingReport();
  query.mockReturnValueOnce(pending.promise);
  await click('Clear all');
  expect(query.mock.lastCall![0]).not.toHaveProperty('tags');
  expect(
    container.querySelector('button[aria-haspopup="dialog"]')!.textContent,
  ).not.toContain('(1)');
  expect(runCount()).toContain('4');
  expect(spend()).toContain('4.0000 USD');
  await act(async () =>
    pending.reject(new Error('Unfiltered report unavailable')),
  );
  expect(container.textContent).toContain('Unfiltered report unavailable');
  expect(runCount()).toContain('4');
  expect(spend()).toContain('4.0000 USD');
  await click('Refresh');
  expect(query.mock.lastCall![0]).not.toHaveProperty('tags');
  expect(runCount()).toContain('4');
  expect(container.textContent).toContain('4.0000 USD');
});
it.each(['resolve', 'reject'] as const)(
  'ignores an older request that later %ss after the current scope fails',
  async (outcome) => {
    const earlier = pendingReport();
    query.mockReturnValueOnce(earlier.promise);
    await mount();
    await addRepoFilter();
    query.mockRejectedValueOnce(new Error('Current tagged request failed'));
    await click('Apply filters');
    expectNoMetrics();
    await act(async () => {
      if (outcome === 'resolve') earlier.resolve(report(4));
      else earlier.reject(new Error('Obsolete request failed'));
    });
    expect(container.textContent).toContain('Current tagged request failed');
    expect(container.textContent).not.toContain('Obsolete request failed');
    expectNoMetrics();
  },
);
it('ignores an obsolete request error after a newer tagged result succeeds', async () => {
  const earlier = pendingReport();
  query.mockReturnValueOnce(earlier.promise);
  await mount();
  await addRepoFilter();
  await click('Apply filters');
  expect(runCount()).toContain('1');
  await act(async () => earlier.reject(new Error('Obsolete failure')));
  expect(container.textContent).not.toContain('Obsolete failure');
  expect(runCount()).toContain('1');
  expect(container.textContent).toContain('1.0000 USD');
});

function spend() {
  return container.querySelector('[aria-label="Attributed spend"]')!
    .textContent;
}
it.each([false, true])(
  'shows unmeasured spend with a zero total present: %s',
  async (hasTotal) => {
    const data = report();
    data.usage.costs = hasTotal
      ? [{ currency: 'USD', amountMicros: 0, formatted: '0 USD' }]
      : [];
    Object.assign(data.usage.coverage, {
      measuredPercentage: 0,
      unknownPercentage: 100,
      measuredAttempts: 0,
      unknownAttempts: 4,
    });
    query.mockResolvedValue(data);
    await mount();
    expect(spend()).toContain('Unmeasured');
    expect(spend()).not.toContain('0 USD');
    expect(spend()).toContain('0% of attempts measured');
  },
);
it('shows an explicitly measured zero cost and retains partial coverage', async () => {
  const data = report();
  data.usage.costs = [
    { currency: 'USD', amountMicros: 0, formatted: '0.0000 USD' },
  ];
  Object.assign(data.usage.coverage, {
    measuredPercentage: 50,
    unknownPercentage: 50,
    measuredAttempts: 2,
    unknownAttempts: 2,
  });
  query.mockResolvedValue(data);
  await mount();
  expect(spend()).toContain('0.0000 USD');
  expect(spend()).not.toContain('Unmeasured');
  expect(spend()).toContain('50% of attempts measured');
});
it('does not invent a currency total when measured usage omitted cost', async () => {
  const data = report();
  data.usage.costs = [];
  query.mockResolvedValue(data);
  await mount();
  expect(spend()).toContain('Unmeasured');
  expect(spend()).not.toContain('USD');
});
it('opens earlier workflow report links in the workflow Report tab, scoped to that workflow', async () => {
  await mount('/workflows/w1/report');
  expect(router.state.location.pathname).toBe('/workflows/w1');
  expect(router.state.location.search).toBe('?view=report');
  expect(
    container.querySelector('input[aria-label="Filter by workflow"]'),
  ).toBeNull();
  expect(runCount()).toContain('4');
  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({ workflowId: 'w1' }),
  );
});

it('labels mixed provider costs without presenting an invalid currency total', async () => {
  const mixed = report();
  mixed.usage.byProvider = [
    {
      provider: 'provider',
      inputTokens: 10,
      outputTokens: 20,
      count: 2,
      costMicros: null,
      currency: 'mixed',
    },
  ];
  query.mockResolvedValue(mixed);
  await mount();
  expect(container.textContent).toContain('Mixed currencies');
});

it('returns to the cached report without a skeleton and retains it when background refresh fails', async () => {
  await mount();
  expect(runCount()).toContain('4');
  const firstSince = query.mock.lastCall![0].since;
  await act(async () => router.navigate('/runs'));
  const pending = pendingReport();
  query.mockReturnValueOnce(pending.promise);
  await act(async () => router.navigate('/report'));
  expect(runCount()).toContain('4');
  expect(container.textContent).not.toContain('Loading report');
  expect(query.mock.lastCall![0].since >= firstSince).toBe(true);
  await act(async () =>
    pending.reject(new Error('Background report unavailable')),
  );
  expect(container.textContent).toContain('Background report unavailable');
  expect(runCount()).toContain('4');
  expect(spend()).toContain('4.0000 USD');
});

it('lists attention requests, held and queued runs, longest wait first, and leaves other waits out', async () => {
  const approval = activeRun('Needs approval', 3, {
    actor: 'person',
    waiting: wait('human_request', 3),
    attention: {
      runId: 'Needs approval',
      reasons: ['approval'],
      target: { runId: 'Needs approval', executionId: 'e1' },
    },
  });
  attentionRuns = [approval];
  activeRuns = [
    activeRun('Agent working', 9, { status: 'running' }),
    activeRun('At input node', 5, {
      actor: 'person',
      waiting: wait('input_node', 5),
    }),
    approval,
    activeRun('On hold', 26, { waiting: wait('hold', 26) }),
    activeRun('In queue', 1, {
      status: 'queued',
      waiting: wait('admission_queue', 1),
    }),
  ];
  await mount();
  const panel = container.querySelector('[aria-labelledby="attention-title"]')!;
  expect(panel.textContent).toContain('1 need attention · 1 held · 1 queued');
  expect(
    [...panel.querySelectorAll('li a')].map(
      (link) => link.textContent?.split(' · ')[0],
    ),
  ).toEqual(['On hold', 'Needs approval', 'In queue']);
  expect(panel.textContent).toContain('Approval requested');
  expect(panel.textContent).toContain('1 d');
  expect(panel.textContent).toContain('3 h');
});

const card = (label: string) =>
  [...container.querySelectorAll('section')].find(
    (section) => section.querySelector('p')?.textContent === label,
  )!.textContent;
it('states changes from the previous period, and hides sampled changes when a period is limited', async () => {
  const previous = report(2);
  previous.usage.coverage.measuredPercentage = 100;
  const counts = (runs: number) => ({
    runs,
    completed: runs,
    failed: 0,
    cancelled: 0,
  });
  const trend = [1, 3].map((runs, index) => ({
    start: `2026-11-0${index + 1}T00:00:00.000Z`,
    end: `2026-11-0${index + 2}T00:00:00.000Z`,
    runs,
    completed: runs,
    failed: 0,
    cancelled: 0,
    durationMs: calculateDistribution([60_000]),
  }));
  dashboardOverrides = {
    previous,
    trend,
    counts: { current: counts(4), previous: counts(2) },
  };
  await mount();
  expect(card('Runs')).toContain('↑ 100% vs previous 7 days');
  expect(card('Attributed spend')).toContain('↑ 100% vs previous 7 days');
  expect(container.textContent).toContain('Runs over time');

  dashboardOverrides = {
    previous,
    trend,
    counts: { current: counts(4000), previous: counts(2) },
    limited: true,
  };
  await click('Refresh');
  expect(card('Runs')).toContain('4000');
  expect(card('Runs')).toContain('vs previous 7 days');
  expect(card('Attributed spend')).not.toContain('vs previous');
  expect(container.textContent).toContain(
    'This period has more runs than the report reads',
  );
  expect(container.textContent).toContain('1,000 read');
  expect(container.textContent).not.toContain('Runs over time');
  expect(container.querySelector('svg[role="img"]')).toBeNull();

  dashboardOverrides = {
    previous: {
      ...previous,
      usage: {
        ...previous.usage,
        coverage: { ...previous.usage.coverage, measuredPercentage: 10 },
      },
    },
    counts: { current: counts(4), previous: { ...counts(0) } },
  };
  await click('Refresh');
  expect(card('Runs')).toContain('↑ from 0');
  expect(card('Attributed spend')).not.toContain('vs previous');
  expect(card('Attributed spend')).toContain('10% in the previous 7 days');
});

it.each(['/report?workflow=w1', '/workflows/w1?view=report&workflow=other'])(
  'keeps the report scope on run links from %s',
  async (source) => {
    const tags = { channel: 'stable', 'repo.name': 'org/repo' };
    const path =
      source +
      '&period=24h&basis=pausedMs&tags=' +
      encodeURIComponent(JSON.stringify(tags));
    activeRuns = ['abcdefgh-1', '87654321-2'].map((id, index) =>
      activeRun('Release', index + 1, { id, waiting: wait('hold', index + 1) }),
    );
    const data = report(2);
    data.approvals = {
      prompted: 1,
      autoAllowed: 0,
      byRun: [
        { runId: 'abcdefgh-1', workflowId: 'w1', prompted: 1, autoAllowed: 0 },
      ],
    };
    query.mockResolvedValue(data);
    await mount(path.replace('?', '/?'));
    const input = reportFilterSchema.parse(query.mock.lastCall![0]);
    expect(input).toMatchObject({ workflowId: 'w1', tags });
    expect(Date.parse(input.until!) - Date.parse(input.since!)).toBe(86400000);
    expect(
      container.querySelector<HTMLInputElement>('[aria-label="Duration basis"]')
        ?.value,
    ).toBe('Paused time');
    const recent = container.querySelectorAll(
      'section[aria-labelledby="recent-title"] a',
    );
    expect([...recent].map((link) => link.textContent)).toEqual([
      'Release · abcdefgh',
      'Release · 87654321',
    ]);
    const links =
      container.querySelectorAll<HTMLAnchorElement>('a[href^="/runs/"]');
    const pending = container.querySelectorAll(
      'section[aria-labelledby="attention-title"] li a',
    );
    expect([...pending].map((link) => link.textContent)).toEqual(
      [...recent].reverse().map((link) => link.textContent),
    );
    expect(links).toHaveLength(5);
    for (const link of links) {
      const back = new URL(link.href).searchParams.get('returnTo');
      expect(runReturnLocation(back)).toMatchObject({
        path,
        label: 'Back to report',
      });
    }
    const active = [...container.querySelectorAll('a')].find(
      (link) => link.textContent === 'Active runs',
    );
    expect(active?.getAttribute('href')).toBe(
      paths.workflowRuns('w1', 'active', 0, tags),
    );
  },
);

it('falls back to report defaults on malformed filters and counts active runs outside the sample', async () => {
  dashboardOverrides = {
    limited: true,
    counts: {
      current: { runs: 1200, completed: 0, failed: 0, cancelled: 0 },
      previous: null,
    },
  };
  await mount(
    '/report?workflow=%20&period=constructor&basis=invalid&tags=invalid',
  );
  const input = reportFilterSchema.parse(query.mock.lastCall![0]);
  expect(input.workflowId).toBeUndefined();
  expect(input.tags).toBeUndefined();
  expect(Date.parse(input.until!) - Date.parse(input.since!)).toBe(
    7 * 86400000,
  );
  expect(
    container.querySelector<HTMLInputElement>('[aria-label="Duration basis"]')
      ?.value,
  ).toBe('Wall time');
  expect(card('Runs')).toContain('1200 active · 0 finished');
  expect(card('Success rate')).toContain('No completed or failed runs');
});

it('reveals prior-only routine matches and preserves filters across scope changes', async () => {
  const empty = {
    runs: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    hiddenRoutineCount: 0,
  };
  dashboardOverrides = {
    counts: { current: empty, previous: { ...empty, hiddenRoutineCount: 3 } },
  };
  query.mockImplementation(({ includeRoutine, workflowId }) =>
    Promise.resolve(report(includeRoutine || workflowId ? 1 : 0)),
  );
  const filters =
    'period=24h&basis=activeMs&tags=' +
    encodeURIComponent(JSON.stringify({ type: 'poll' }));
  await mount('/report?' + filters);
  expect(container.textContent).toContain('Routine runs are hidden');
  const toggle = container.querySelector<HTMLButtonElement>(
    'button[aria-pressed="false"][title]',
  )!;
  expect(toggle.title).toContain('3 in the previous period');
  act(() => toggle.focus());
  await click('Show routine (3)');
  expect(document.activeElement).toBe(toggle);
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  const shown = '/report?' + filters + '&routine=1';
  expect(router.state.location.search).toBe(shown.slice('/report'.length));
  expect(summaries).toHaveBeenCalledWith(
    expect.objectContaining({ tab: 'history', includeRoutine: true }),
  );
  await act(async () => router.navigate(shown + '&workflow=w1'));
  expect(container.textContent).not.toContain('Hide routine');
  expect(reportFilterSchema.parse(query.mock.lastCall![0]).workflowId).toBe(
    'w1',
  );
  await act(async () => router.navigate(-1));
  await click('Hide routine');
  expect(router.state.location.search).toBe('?' + filters);
  expect(container.textContent).toContain('Routine runs are hidden');
});

it('ignores older history for the period toggle and handles an invalid URL choice', async () => {
  query.mockResolvedValue(report(0));
  summaries.mockImplementation(({ tab, includeRoutine }) =>
    Promise.resolve({
      items:
        tab === 'history' && includeRoutine
          ? [activeRun('Old poll', 72, {})]
          : [],
      hiddenRoutineCount: 9,
      counts: { active: 0, attention: 0, history: 0 },
      total: 0,
    }),
  );
  await mount('/report?period=24h&routine=true');
  expect(container.textContent).toContain('No runs in this period');
  expect(container.textContent).not.toMatch(
    /Show routine|Hide routine|Old poll/,
  );
  expect(
    reportFilterSchema.parse(query.mock.lastCall![0]).includeRoutine,
  ).toBeUndefined();
  await act(async () => router.navigate('/report?period=24h&routine=1'));
  expect(container.textContent).toContain('Old poll');
  const toggle = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Hide routine',
  )!;
  act(() => toggle.focus());
  await click('Hide routine');
  expect(document.activeElement).toBe(
    container.querySelector('button[aria-haspopup="dialog"]'),
  );
  expect(container.textContent).not.toContain('Old poll');
});

it('isolates pending and failed routine requests and refreshes only the selected population', async () => {
  const old = pendingReport();
  query
    .mockReturnValueOnce(old.promise)
    .mockRejectedValueOnce(new Error('Poll query failed'));
  await mount();
  await act(async () => router.navigate('/report?routine=1'));
  expect(container.textContent).toContain('Poll query failed');
  expect(container.textContent).not.toContain('No runs in this period');
  await act(async () => {
    old.resolve(report(1));
    await old.promise;
  });
  expectNoMetrics();
  await click('Refresh');
  expect(reportFilterSchema.parse(query.mock.lastCall![0]).includeRoutine).toBe(
    true,
  );
  expect(runCount()).toContain('4');
  query.mockRejectedValueOnce(new Error('Poll refresh failed'));
  await click('Refresh');
  expect(container.textContent).toContain('Figures may be out of date');
  expect(runCount()).toContain('4');
  await click('Refresh');
  expect(container.textContent).not.toContain('Figures may be out of date');
});

it('keeps keyboard focus when hiding routine runs needs an uncached read', async () => {
  await mount('/report?routine=1');
  const next = pendingReport();
  query.mockReturnValueOnce(next.promise);
  const toggle = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Hide routine',
  )!;
  act(() => toggle.focus());
  await click('Hide routine');
  expect(document.activeElement).toBe(toggle);
  expectNoMetrics();
  dashboardOverrides = {
    counts: { current: { hiddenRoutineCount: 4 }, previous: null },
  };
  await act(async () => {
    next.resolve(report(0));
    await next.promise;
  });
  expect(toggle.textContent).toBe('Show routine (4)');
  expect(document.activeElement).toBe(toggle);
});
