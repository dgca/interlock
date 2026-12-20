import { useLocation, useSearchParams } from 'react-router';
import { BoardStages, useBoardDepth, useRestorePages } from './BoardStages';
import { Fragment, type ReactNode } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Badge, Button, Group, Loader, Stack, Text } from '../../design-system';
import {
  WorkspaceReadWarning,
  workspaceRead,
} from '../../components/WorkspaceReads';
import type { api } from '../../lib/api';
import { trpc, useQuery } from '../../lib/query';
import { paths } from '../../routes/paths';
import { BoardCard } from './BoardCard';
import { BoardCardActions } from './BoardCardActions';
import { runDisplayTitle } from '@interlock/core';
import { BoardColumnsSkeleton } from './BoardSkeleton';
import classes from './Boards.module.css';

type BoardView = Awaited<ReturnType<typeof api.boards.view.query>>;
type Lane = BoardView['lanes'][number];
type ViewCard = Lane['cards'][number];
const pageSize = 30;
// Views rebuild every card, so poll instead of refetching on every engine event.
const viewRefresh = {
  meta: { engineRefresh: false },
  refetchInterval: 5_000,
} as const;

/**
 * Lanes computed from run state for a typed board or a workflow's own stage
 * board. Cards and placement come from `boards.view`; nothing here moves them.
 */
export function BoardLanes({
  scope,
  returnTo: source,
  empty,
}: {
  scope: { id: string } | { workflowId: string };
  returnTo: string;
  empty?: ReactNode;
}) {
  const location = useLocation();
  const [search] = useSearchParams();
  const returnTo =
    search.has('stage') ||
    [...search.keys()].some((key) => key.startsWith('page:'))
      ? location.pathname + location.search
      : source;
  const query = useQuery(
    trpc.boards.view.queryOptions({ ...scope, limit: pageSize }, viewRefresh),
  );
  const read = workspaceRead('board', query);
  if (read.error)
    return (
      <div className={classes.content}>
        <WorkspaceReadWarning reads={[read]} inline showDetails />
      </div>
    );
  if (!query.data) return <BoardColumnsSkeleton />;
  const view = query.data;
  return (
    <>
      {view.lanes.every((lane) => lane.total === 0) && (
        <Group className={classes.empty} gap="md">
          {empty ?? (
            <Text size="sm" c="dimmed">
              No runs on this board.
            </Text>
          )}
        </Group>
      )}
      {view.finished.total > view.finished.shown && (
        <Text size="sm" c="dimmed" className={classes.empty}>
          Showing the newest {view.finished.shown} of {view.finished.total} runs
          finished in the last 24 hours.
        </Text>
      )}
      <div
        className={classes.scroller}
        tabIndex={0}
        role="region"
        aria-label="Board lanes"
      >
        <BoardStages<Lane> stages={view.lanes}>
          {(lane, hidden) => (
            <LaneColumn
              key={lane.id}
              lane={lane}
              hidden={hidden}
              scope={scope}
              render={(card) => (
                <BoardCard
                  key={card.id}
                  card={card}
                  fields={view.fields}
                  runLink={paths.run(card.runId, { returnTo })}
                  requestLink={
                    card.request &&
                    (!('actions' in card) || card.actions.includes('answer'))
                      ? paths.request(card.request, returnTo)
                      : undefined
                  }
                  actions={
                    'actions' in card && (
                      // A grouped card can switch runs. Never carry a confirmation to the next run.
                      <BoardCardActions
                        key={card.runId}
                        card={card}
                        title={runDisplayTitle(card)}
                        runLink={paths.run(card.runId, { returnTo })}
                        returnTo={returnTo}
                      />
                    )
                  }
                />
              )}
            />
          )}
        </BoardStages>
      </div>
    </>
  );
}

function LaneColumn({
  hidden,
  lane,
  scope,
  render,
}: {
  hidden: boolean;
  lane: Lane;
  scope: { id: string } | { workflowId: string };
  render: (card: ViewCard) => ReactNode;
}) {
  const [search, setSearch] = useSearchParams();
  const location = useLocation();
  const restore = useBoardDepth(lane, pageSize, search);
  const { pages, depth, visiblePages } = restore;
  function loadMore() {
    const next = new URLSearchParams(search);
    next.set(`page:${lane.id}`, String(pages + 1));
    void setSearch(next, {
      replace: true,
      preventScrollReset: true,
      state: location.state as unknown,
    });
  }
  const extra = useQueries({
    queries: Array.from({ length: depth - 1 }, (_, page) =>
      trpc.boards.view.queryOptions(
        {
          ...scope,
          lane: lane.id,
          offset: (page + 1) * pageSize,
          limit: pageSize,
        },
        viewRefresh,
      ),
    ),
  });
  const ready = extra.every((page) => page.data && !page.isFetching);
  useRestorePages(restore, ready);
  const cardPages = [
    lane.cards,
    ...extra.map(
      (page) =>
        page.data?.lanes.find((item) => item.id === lane.id)?.cards ?? [],
    ),
  ];
  return (
    <section hidden={hidden} className={classes.column} aria-label={lane.name}>
      <Group gap="xs" className={classes.columnHeading}>
        <h2>{lane.name}</h2>
        <Badge color="gray" variant="light" size="sm">
          {lane.total}
        </Badge>
      </Group>
      <Stack gap="xs">
        {cardPages.some((page) => page.length) && (
          <ul className={classes.cards} role="list">
            {cardPages.map((page, index) => (
              <Fragment key={index}>{page.map(render)}</Fragment>
            ))}
          </ul>
        )}
        {extra.map((page, index) =>
          page.error ? (
            <WorkspaceReadWarning
              key={index}
              reads={[workspaceRead(`page ${index + 2} in ${lane.name}`, page)]}
              inline
              showDetails
            />
          ) : (
            !page.data && (
              <Loader key={index} size="xs" aria-label="Loading more cards" />
            )
          ),
        )}
        {pages * pageSize < lane.total && (
          <Button
            variant="ghost"
            aria-label={`Load more in ${lane.name}`}
            disabled={!ready || depth < visiblePages}
            onClick={loadMore}
          >
            Load more
          </Button>
        )}
      </Stack>
    </section>
  );
}
