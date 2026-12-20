import { useMediaQuery } from '@mantine/hooks';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { Button, Select, Text } from '../../design-system';
import { runOffset } from '../../routes/paths';
import classes from './Boards.module.css';

type Stage = { id: string; name: string; total: number };

export function useCompactBoard() {
  return useMediaQuery('(max-width: 600px)', undefined, {
    getInitialValueInEffect: false,
  });
}

/** Both stored columns and computed lanes have a stable ID and a server count. */
export function BoardStages<T extends Stage>({
  stages,
  children,
}: {
  stages: T[];
  children: (stage: T, hidden: boolean) => ReactNode;
}) {
  const compact = useCompactBoard();
  const picker = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useSearchParams();
  const location = useLocation();
  const selected =
    stages.find((stage) => stage.id === search.get('stage')) ??
    stages.find((stage) => stage.total > 0) ??
    stages[0];
  const index = stages.indexOf(selected);
  const choose = (id: string) => {
    picker.current?.focus();
    const next = new URLSearchParams(search);
    next.set('stage', id);
    void setSearch(next, {
      replace: true,
      preventScrollReset: true,
      state: location.state as unknown,
    });
  };
  const previous = stages[index - 1],
    next = stages[index + 1];
  return (
    <>
      {compact && selected && (
        <>
          <Select
            ref={picker}
            label="Stage"
            allowDeselect={false}
            value={selected.id}
            onChange={(id) => {
              if (id) choose(id);
            }}
            data={stages.map((stage) => ({
              value: stage.id,
              label: `${stage.name} · ${stage.total}`,
            }))}
          />
          {stages.length > 1 && (
            <div className={classes.stageButtons}>
              {previous && (
                <Button
                  variant="ghost"
                  aria-label={`Previous stage: ${previous.name}, ${previous.total}`}
                  onClick={() => choose(previous.id)}
                  leftSection={<ChevronLeft size={16} />}
                >
                  {previous.name} · {previous.total}
                </Button>
              )}
              {next && (
                <Button
                  variant="ghost"
                  className={classes.nextStage}
                  aria-label={`Next stage: ${next.name}, ${next.total}`}
                  onClick={() => choose(next.id)}
                  rightSection={<ChevronRight size={16} />}
                >
                  {next.name} · {next.total}
                </Button>
              )}
            </div>
          )}
          {!selected.total && stages.some((stage) => stage.total > 0) && (
            <Text size="sm" c="dimmed">
              No cards in this stage.
            </Text>
          )}
        </>
      )}
      {/* Preserve pending card dialogs and their drafts through rotation. */}
      <div className={compact ? classes.stage : classes.columns}>
        {stages.map((stage) => children(stage, compact && stage !== selected))}
      </div>
    </>
  );
}

/** A copied URL can request any depth. Restore only existing pages and mount
 * one additional query after each successful read. */
export function useBoardDepth(
  stage: Stage,
  size: number,
  search: URLSearchParams,
) {
  const pages = Math.max(1, runOffset(search.get(`page:${stage.id}`)));
  const visiblePages = Math.min(
    pages,
    Math.max(1, Math.ceil(stage.total / size)),
  );
  const [mounted, setMounted] = useState(2);
  const depth = Math.min(visiblePages, mounted);
  return { pages, depth, visiblePages, mounted, setMounted };
}

export function useRestorePages(
  {
    mounted,
    setMounted,
    depth,
    visiblePages,
  }: ReturnType<typeof useBoardDepth>,
  ready: boolean,
) {
  useEffect(() => {
    if (mounted > Math.max(2, visiblePages))
      setMounted(Math.max(2, visiblePages));
    else if (ready && depth < visiblePages) setMounted(depth + 1);
  }, [depth, mounted, ready, visiblePages, setMounted]);
}
