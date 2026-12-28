import { useEffect, useState } from 'react';
import { errorMessage } from '../../lib/api';
import {
  refreshQueries,
  trpc,
  useQuery,
  useQueryClient,
} from '../../lib/query';

export function useRunSnapshot(id: string) {
  const client = useQueryClient();
  const detailOptions = trpc.runs.get.queryOptions({ id, full: true });
  const workOptions = trpc.work.list.queryOptions({ runId: id });
  const cancellationOptions = trpc.runs.previewCancellation.queryOptions({
    id,
    includeDetached: true,
    limit: 1,
  });
  const detail = useQuery(detailOptions);
  const workQuery = useQuery(workOptions);
  const cancellation = useQuery(cancellationOptions);
  const refresh = () => {
    for (const { queryKey } of [
      detailOptions,
      workOptions,
      cancellationOptions,
    ])
      void refreshQueries(client, { queryKey, exact: true });
  };
  const fresh =
    detail.data && workQuery.data && cancellation.data
      ? {
          ...detail.data,
          availableWork: workQuery.data,
          cancellableRunCount: cancellation.data.total,
        }
      : undefined;
  const failure = detail.error ?? workQuery.error ?? cancellation.error;
  const error = failure ? errorMessage(failure) : '';
  const [snapshot, setSnapshot] = useState<{
    value: NonNullable<typeof fresh>;
    at: number;
  }>();
  const ready =
    !!fresh &&
    !error &&
    ![detail, workQuery, cancellation].some((q) => q.isFetching);
  useEffect(() => {
    if (ready && fresh) setSnapshot({ value: fresh, at: Date.now() });
  }, [
    ready,
    detail.dataUpdatedAt,
    workQuery.dataUpdatedAt,
    cancellation.dataUpdatedAt,
  ]);
  const data = !ready && snapshot?.value.run.id === id ? snapshot.value : fresh;
  const retryReads = () => {
    for (const read of [detail, workQuery, cancellation])
      if (read.error) void read.refetch({ cancelRefetch: false });
  };
  return { data, detail, error, refresh, retryReads, snapshot };
}
