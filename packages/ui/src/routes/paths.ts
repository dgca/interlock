import { runMode, type RunMode } from '../features/runs/runListConfig';
import {
  runTab as parseRunTab,
  type RunTab,
} from '../features/runs/runAttention';
import { runTagsSchema, type RequestTarget } from '@interlock/core';
function runListSearch(
  tab: RunTab,
  offset: number,
  tags?: Record<string, string>,
  mode?: RunMode,
  routine?: boolean,
) {
  const query = new URLSearchParams();
  if (mode === 'overview' || mode === 'stages') query.set('mode', mode);
  if (tab !== 'active') query.set('tab', tab);
  if (offset > 0) query.set('offset', String(offset));
  if (tags && Object.keys(tags).length) query.set('tags', JSON.stringify(tags));
  if (routine) query.set('routine', '1');
  return query;
}

export function runTagFilter(value: string | null) {
  if (!value) return undefined;
  try {
    const parsed = runTagsSchema.safeParse(JSON.parse(value));
    return parsed.success && Object.keys(parsed.data).length
      ? parsed.data
      : undefined;
  } catch {
    return undefined;
  }
}

export function runOffset(value: string | null) {
  const offset = Number(value);
  return Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
}

export function automationDraftKey(search: URLSearchParams) {
  return JSON.stringify([search.get('type'), search.get('workflow') || null]);
}

// Only return to in-app run, request, Board, or report views. Parse before navigation
// because the destination can be supplied by a copied or edited URL.
export function runReturnLocation(value: string | null | undefined) {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//')
  )
    return;
  try {
    const origin = 'https://interlock.invalid';
    const url = new URL(value, origin);
    if (url.origin !== origin) return;
    const { pathname, search, searchParams, hash } = url;
    const path = pathname + search + hash;
    const view = /^\/workflows\/[^/]+$/.test(pathname)
      ? searchParams.get('view')
      : null;
    if (pathname === '/runs' || view === 'runs')
      return {
        path,
        label: 'Back to runs',
        attentionTab: searchParams.get('tab') === 'attention',
      };
    if (pathname === '/runs/request') return { path, label: 'Back to request' };
    if (/^\/runs\/[^/]+$/.test(pathname)) return { path, label: 'Back to run' };
    if (
      !['/boards/new', '/boards/types'].includes(pathname) &&
      /^\/boards\/[^/]+$/.test(pathname)
    )
      return {
        path,
        label: searchParams.has('request')
          ? 'Back to request'
          : 'Back to board',
      };
    if (pathname === '/report' || view === 'report')
      return { path, label: 'Back to report' };
  } catch {
    return;
  }
}

// Resource URLs use stable IDs, independent of names or future folder membership.
export const paths = {
  boards: '/boards',
  boardNew: '/boards/new',
  board: (id: string) => `/boards/${encodeURIComponent(id)}`,
  boardSettings: (id: string) => `/boards/${encodeURIComponent(id)}/settings`,
  boardTypes: '/boards/types',
  boardTypeNew: '/boards/types/new',
  boardType: (id: string) => `/boards/types/${encodeURIComponent(id)}`,
  request: (target: RequestTarget, returnTo?: string) => {
    const query = new URLSearchParams({ request: JSON.stringify(target) });
    if (returnTo) query.set('returnTo', returnTo);
    return `/runs/request?${query}`;
  },
  automations: '/automations',
  automationNew: '/automations/new',
  automation: (id: string) => `/automations/${encodeURIComponent(id)}`,
  automationEdit: (id: string) => `/automations/${encodeURIComponent(id)}/edit`,
  report: '/report',
  workflowReport: (id: string, filters?: URLSearchParams) => {
    const query = new URLSearchParams({ view: 'report' });
    for (const key of ['period', 'basis', 'tags']) {
      const value = filters?.get(key);
      if (value) query.set(key, value);
    }
    return `/workflows/${encodeURIComponent(id)}?${query}`;
  },
  settings: '/settings',
  diagnostics: '/settings/diagnostics',
  tokens: '/settings/tokens',
  harnesses: '/settings/ai',
  integrationNew: '/settings/ai/integrations/-/new',
  integration: (id: string) =>
    `/settings/ai/integrations/${encodeURIComponent(id)}`,
  prompts: '/prompts',
  promptNew: '/prompts/-/new',
  variables: '/variables',
  variable: (id: string) => `/variables/${encodeURIComponent(id)}`,
  prompt: (id: string) => `/prompts/${encodeURIComponent(id)}`,
  workflows: '/workflows',
  workflowSchedule: (id: string, triggerId?: string) =>
    triggerId
      ? `/automations/${encodeURIComponent(triggerId)}?from=${encodeURIComponent(new URLSearchParams({ workflow: id }).toString())}`
      : `/automations?workflow=${encodeURIComponent(id)}`,
  workflow: (id: string) => `/workflows/${encodeURIComponent(id)}`,
  workflowProposals: (id: string, proposalId?: string) =>
    `/workflows/${encodeURIComponent(id)}?view=proposals${proposalId ? `&proposal=${encodeURIComponent(proposalId)}` : ''}`,
  workflowTests: (id: string) =>
    `/workflows/${encodeURIComponent(id)}?view=tests`,
  testSuiteNew: (id: string) =>
    `/workflows/${encodeURIComponent(id)}/tests/new`,
  testSuite: (id: string, suiteId: string) =>
    `/workflows/${encodeURIComponent(id)}/tests/${encodeURIComponent(suiteId)}`,
  testSuiteEdit: (id: string, suiteId: string) =>
    `/workflows/${encodeURIComponent(id)}/tests/${encodeURIComponent(suiteId)}/edit`,
  comparison: (id: string, comparisonId: string) =>
    `/workflows/${encodeURIComponent(id)}/comparisons/${encodeURIComponent(comparisonId)}`,
  runs: (
    tab: RunTab = 'active',
    offset = 0,
    tags?: Record<string, string>,
    mode?: RunMode,
    routine?: boolean,
  ) => {
    const query = runListSearch(tab, offset, tags, mode, routine);
    return `/runs${query.size ? `?${query}` : ''}`;
  },
  workflowRuns: (
    id: string,
    tab: RunTab = 'active',
    offset = 0,
    tags?: Record<string, string>,
    mode?: RunMode,
  ) => {
    const query = runListSearch(tab, offset, tags, mode);
    return `/workflows/${encodeURIComponent(id)}?view=runs${query.size ? `&${query}` : ''}`;
  },
  run: (
    id: string,
    {
      workflowId,
      tab,
      executionId,
      inspector,
      offset = 0,
      tags,
      mode,
      routine,
      returnTo,
    }: {
      workflowId?: string;
      tab?: RunTab;
      executionId?: string;
      inspector?: 'graph' | 'details';
      offset?: number;
      tags?: Record<string, string>;
      mode?: RunMode;
      routine?: boolean;
      returnTo?: string;
    } = {},
  ) => {
    const query = new URLSearchParams();
    if (mode) query.set('mode', mode);
    if (workflowId) query.set('workflow', workflowId);
    if (workflowId || tab) query.set('tab', tab ?? 'active');
    if (inspector) query.set('inspector', inspector);
    if (executionId) query.set('execution', executionId);
    if (returnTo) query.set('returnTo', returnTo);
    if (offset > 0) query.set('offset', String(offset));
    if (tags && Object.keys(tags).length)
      query.set('tags', JSON.stringify(tags));
    if (routine && !workflowId) query.set('routine', '1');
    return `/runs/${encodeURIComponent(id)}${query.size ? `?${query}` : ''}`;
  },
};

export function runReturnParams(search: URLSearchParams) {
  return {
    workflowId: search.get('workflow') || undefined,
    tab: search.has('tab') ? parseRunTab(search.get('tab')) : undefined,
    mode: search.has('mode') ? runMode(search.get('mode')) : undefined,
    offset: runOffset(search.get('offset')),
    tags: runTagFilter(search.get('tags')),
    routine: search.get('routine') === '1' || undefined,
  };
}

export function runsReturnPath(
  {
    workflowId,
    tab,
    mode,
    offset,
    tags,
    routine,
  }: ReturnType<typeof runReturnParams>,
  fallbackTab: RunTab = 'active',
) {
  const scopedTab = tab ?? 'active';
  if (workflowId)
    return paths.workflowRuns(workflowId, scopedTab, offset, tags, mode);
  const globalTab = tab ?? (mode ? 'active' : fallbackTab);
  return paths.runs(
    globalTab,
    globalTab === scopedTab ? offset : 0,
    tags,
    mode,
    routine,
  );
}
