import { reportFilterSchema } from '@interlock/core';
import { useLocation, useSearchParams } from 'react-router';
import { paths, runTagFilter } from '../../routes/paths';

export function useReportScope(workflowId?: string) {
  const location = useLocation();
  const state: unknown = location.state;
  const [search, setSearch] = useSearchParams();
  const period = search.get('period');
  const basis = search.get('basis');
  const selectedWorkflowId =
    workflowId ??
    reportFilterSchema.shape.workflowId.safeParse(search.get('workflow')).data;
  const update = (key: string, value?: string | null) => {
    const next = new URLSearchParams(search);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === 'tags') next.delete('offset');
    setSearch(next, { state });
  };

  return {
    selectedWorkflowId,
    showRoutine: search.get('routine') === '1',
    setShowRoutine: (show: boolean) => update('routine', show ? '1' : null),
    timePreset:
      period === '24h' || period === '30d' || period === 'all' ? period : '7d',
    timeBasis: basis === 'activeMs' || basis === 'pausedMs' ? basis : 'wall',
    tags: runTagFilter(search.get('tags')),
    returnTo:
      (workflowId ? paths.workflow(workflowId) : paths.report) +
      location.search,
    setSelectedWorkflowId: (value: string | null) => update('workflow', value),
    setTimePreset: (value: string | null) =>
      update('period', value === '7d' ? null : value),
    setTimeBasis: (value: string | null) =>
      update('basis', value === 'wall' ? null : value),
    setTags: (value?: Record<string, string>) =>
      update(
        'tags',
        value && Object.keys(value).length ? JSON.stringify(value) : null,
      ),
  } as const;
}
