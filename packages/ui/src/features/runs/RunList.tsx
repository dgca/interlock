import { RequestQueueSkeleton } from './RequestQueue';
import {
  Button,
  EmptyState,
  Group,
  Menu,
  SegmentedControl,
  Tabs,
  Text,
  PageHeader,
  PageTabList,
  PageToolbar,
  workspacePage,
} from '../../design-system';

import { RunRows } from './RunRows';
import {
  WorkspaceReadWarning,
  workspaceRead,
} from '../../components/WorkspaceReads';
import { runMode, runViews, type RunMode } from './runListConfig';
import { BoardLanes } from '../boards/BoardLanes';
import { AutomationAlerts } from '../automations/AutomationAlerts';
import { MemoryReviewList, useMemoryReviews } from '../memory/MemoryReviews';
import {
  WorkflowSyncAlertList,
  useWorkflowSyncAlerts,
} from '../workflows/WorkflowSyncAlerts';

import { RunBoardSkeleton, RunRowsSkeleton } from './RunListSkeleton';
import classes from './RunList.module.css';
import type { RunTab } from './runAttention';

import { useId, useRef, useState, type MouseEventHandler } from 'react';
import { paths } from '../../routes/paths';
import { useHostedPrincipal } from '../../lib/auth';
import { trpc, useQuery } from '../../lib/query';
import { HistoryCleanupDialog } from './HistoryCleanupDialog';
import { RetentionSettingsDialog } from './RetentionSettings';
import type { Action } from '../../lib/useActionFeedback';
import { useMediaQuery } from '@mantine/hooks';
import { ArrowRight, ChevronDown, MoreHorizontal } from 'lucide-react';
import { RunListBoard, type BoardPreview } from './RunListBoard';
import { RunTagFilter, AppliedRunTagFilters } from './RunTagFilter';

const pageSize = 100;

export function RunList({
  offset,
  onOffsetChange,
  tab,
  onTabChange,
  workflowId,
  act,
  workflowName,
  tags,
  onTagsChange,
  showRoutine,
  onShowRoutineChange,
  mode,
  onModeChange,
}: {
  mode?: RunMode;
  onModeChange?: (mode: RunMode) => void;
  offset: number;
  onOffsetChange: (offset: number) => void;
  tab: RunTab;
  onTabChange: (tab: RunTab) => void;
  workflowId?: string;
  act?: Action;
  workflowName?: string;
  tags?: Record<string, string>;
  onTagsChange?: (tags?: Record<string, string>) => void;
  showRoutine?: boolean;
  onShowRoutineChange?: (show: boolean) => void;
}) {
  const small = useMediaQuery('(max-width: 600px)', undefined, {
    getInitialValueInEffect: false,
  });
  const compact = small && !workflowId;
  const attentionTab = useRef<HTMLButtonElement>(null);
  const tagFilterId = useId();
  const tagFilterTrigger = useRef<HTMLButtonElement>(null);
  const historyTrigger = useRef<HTMLButtonElement>(null);
  const [localTags, setLocalTags] = useState(tags);
  const selectedTags = onTagsChange ? tags : localTags;
  const changeTags = (next?: Record<string, string>) => {
    if (onTagsChange) onTagsChange(next);
    else {
      setLocalTags(next);
      onOffsetChange(0);
    }
  };
  const [localShowRoutine, setLocalShowRoutine] = useState(
    Boolean(showRoutine),
  );
  const selectedShowRoutine = onShowRoutineChange
    ? Boolean(showRoutine)
    : localShowRoutine;
  const changeShowRoutine = (next: boolean) => {
    if (onShowRoutineChange) onShowRoutineChange(next);
    else {
      setLocalShowRoutine(next);
      onOffsetChange(0);
    }
  };
  const includeRoutine =
    workflowId !== undefined ? undefined : selectedShowRoutine;
  const clearFilters: MouseEventHandler<HTMLButtonElement> = ({
    currentTarget,
  }) => {
    if (document.activeElement === currentTarget)
      tagFilterTrigger.current?.focus({ preventScroll: true });
    changeTags(undefined);
  };
  const [localMode, setLocalMode] = useState<RunMode>('list');
  const requestedMode = mode ?? localMode;
  const selectedMode =
    requestedMode === 'stages' && !workflowId ? 'list' : requestedMode;
  const changeMode = (next: RunMode) => {
    if (onModeChange) onModeChange(next);
    else setLocalMode(next);
  };
  const showListTab = (next: RunTab) => {
    // Route callbacks update mode, tab and offset together in one history entry.
    setLocalMode('list');
    onTabChange(next);
  };
  const returnTo = workflowId
    ? paths.workflowRuns(workflowId, tab, offset, selectedTags, selectedMode)
    : paths.runs(
        tab,
        offset,
        selectedTags,
        selectedMode,
        selectedShowRoutine || undefined,
      );
  const runHref = (id: string, executionId?: string) =>
    paths.run(id, {
      workflowId,
      tab,
      executionId,
      offset,
      tags: selectedTags,
      mode: selectedMode,
      routine: !workflowId && selectedShowRoutine ? true : undefined,
    });
  const queryTab = selectedMode === 'overview' ? 'active' : tab;
  const queryOffset = selectedMode === 'overview' ? 0 : offset;
  const [cleanup, setCleanup] = useState(false);
  const [retention, setRetention] = useState(false);
  const runs = useQuery(
    trpc.runs.summaries.queryOptions({
      tab: queryTab,
      workflowId,
      tags: selectedTags,
      includeRoutine,
      offset: queryOffset,
      limit: pageSize,
    }),
  );
  const attention = useQuery(
    trpc.runs.summaries.queryOptions(
      {
        tab: 'attention',
        workflowId,
        tags: selectedTags,
        includeRoutine,
        offset: 0,
        limit: 6,
      },
      { enabled: selectedMode === 'overview' },
    ),
  );
  const history = useQuery(
    trpc.runs.summaries.queryOptions(
      {
        tab: 'history',
        workflowId,
        tags: selectedTags,
        includeRoutine,
        offset: 0,
        limit: 6,
      },
      { enabled: selectedMode === 'overview' },
    ),
  );
  const page = runs.data;
  const principal = useHostedPrincipal();
  const sync = useWorkflowSyncAlerts(workflowId, {
    enabled: !principal || principal.scope === 'admin',
  });
  const memory = useMemoryReviews(workflowId, {
    enabled:
      !principal ||
      principal.scope === 'author' ||
      principal.scope === 'operate' ||
      principal.scope === 'admin',
  });
  const read = workspaceRead('runs', runs, tagFilterTrigger);
  const counts = page?.counts;
  const hiddenRoutine =
    workflowId === undefined ? (page?.hiddenRoutineCount ?? 0) : 0;
  const filtered = Object.keys(selectedTags ?? {}).length > 0;
  const preview: BoardPreview = {
    attention: attention.data,
    history: history.data,
    attentionRead: workspaceRead(
      'attention preview',
      attention,
      tagFilterTrigger,
    ),
    historyRead: workspaceRead('history preview', history, tagFilterTrigger),
  };
  const historyActions = act ? (
    <Menu
      position="bottom-end"
      withinPortal
      returnFocus={!retention && !cleanup}
    >
      <Menu.Target>
        <Button
          ref={historyTrigger}
          variant="secondary"
          aria-label="History settings"
          title="History settings"
          className={compact ? classes.history : undefined}
          rightSection={
            compact ? undefined : <ChevronDown size={16} aria-hidden="true" />
          }
        >
          {compact ? <MoreHorizontal size={18} /> : 'History settings'}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item onClick={() => setRetention(true)}>
          Retention settings
        </Menu.Item>
        <Menu.Item onClick={() => setCleanup(true)}>Clean up history</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  ) : null;
  const controls = (
    <>
      <SegmentedControl
        aria-label="Run presentation"
        value={selectedMode}
        onChange={(value) => changeMode(runMode(value))}
        data={[
          { value: 'list', label: 'List' },
          { value: 'overview', label: 'Overview' },
          ...(workflowId ? [{ value: 'stages', label: 'Stages' }] : []),
        ]}
      />
      {selectedMode !== 'stages' && (
        <RunTagFilter
          key={workflowId ?? 'library'}
          filterId={tagFilterId}
          triggerRef={tagFilterTrigger}
          value={selectedTags}
          onChange={changeTags}
        />
      )}
      {!workflowId &&
        selectedMode !== 'stages' &&
        (selectedShowRoutine || hiddenRoutine > 0) && (
          <Button
            variant="secondary"
            aria-pressed={selectedShowRoutine}
            onClick={() => changeShowRoutine(!selectedShowRoutine)}
          >
            {selectedShowRoutine
              ? 'Hide routine'
              : `Show routine (${hiddenRoutine})`}
          </Button>
        )}
    </>
  );
  const attentionCount =
    (counts?.attention ?? 0) +
    (page?.scheduleAttentionCount ?? 0) +
    sync.items.length +
    memory.total;
  const showAttentionShortcut = tab === 'active' && attentionCount > 0;
  const hasHiddenHistory = tab === 'history' && hiddenRoutine > 0;
  const tabItems = runViews.map((view) => ({
    ...view,
    ref: view.value === 'attention' ? attentionTab : undefined,
    count:
      counts && view.value === 'attention'
        ? attentionCount
        : counts?.[view.value],
  }));
  const content = (
    <>
      {selectedMode === 'list' && tab === 'attention' && (
        <AutomationAlerts
          key={workflowId === undefined ? 'library' : `workflow:${workflowId}`}
          workflowId={workflowId}
        />
      )}
      {selectedMode === 'list' && tab === 'attention' && (
        <WorkflowSyncAlertList {...sync} />
      )}
      {selectedMode === 'list' && tab === 'attention' && (
        <MemoryReviewList items={memory.items} />
      )}
      <WorkspaceReadWarning reads={[read]} inline showDetails />
      {!page ? (
        !read.error &&
        (selectedMode === 'overview' ? (
          <RunBoardSkeleton />
        ) : tab === 'attention' ? (
          <RequestQueueSkeleton />
        ) : (
          <RunRowsSkeleton />
        ))
      ) : selectedMode === 'overview' ? (
        <RunListBoard
          page={page}
          preview={preview}
          runHref={runHref}
          returnTo={returnTo}
          onTabChange={showListTab}
          onClearFilters={filtered ? clearFilters : undefined}
          syncAlertCount={sync.items.length}
        />
      ) : page.items.length ? (
        <RunRows
          items={page.items}
          attention={tab === 'attention'}
          runHref={runHref}
          returnTo={returnTo}
        />
      ) : offset > 0 ? (
        <Text role="status">No runs on this page.</Text>
      ) : tab === 'attention' && attentionCount > 0 ? null : (
        <EmptyState
          title={
            filtered
              ? hasHiddenHistory
                ? 'Only routine runs match these tags.'
                : 'No runs match these tags.'
              : tab === 'active'
                ? 'No active runs.'
                : tab === 'attention'
                  ? 'No requests waiting.'
                  : hiddenRoutine > 0
                    ? 'Only routine runs in history.'
                    : 'No history yet.'
          }
          description={
            filtered
              ? hasHiddenHistory
                ? `${hiddenRoutine} completed routine ${hiddenRoutine === 1 ? 'run is' : 'runs are'} hidden from the main Runs view.`
                : undefined
              : tab === 'active'
                ? workflowId
                  ? 'Choose Run above to start a published version of this workflow.'
                  : 'Open a published workflow and choose Run to start.'
                : tab === 'attention'
                  ? 'New requests will appear here when a run needs your input.'
                  : hiddenRoutine > 0
                    ? `${hiddenRoutine} completed routine ${hiddenRoutine === 1 ? 'run is' : 'runs are'} hidden from the main Runs view.`
                    : 'Completed, failed, and cancelled runs appear here.'
          }
        >
          {(showAttentionShortcut || filtered || hasHiddenHistory) && (
            <Group gap="xs">
              {showAttentionShortcut && (
                <Button
                  variant="secondary"
                  rightSection={<ArrowRight size={16} aria-hidden="true" />}
                  onClick={() => {
                    attentionTab.current?.focus();
                    showListTab('attention');
                  }}
                >
                  View {attentionCount}{' '}
                  {attentionCount === 1 ? 'item' : 'items'} needing attention
                </Button>
              )}
              {filtered && (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              )}
              {hasHiddenHistory && (
                <Button
                  variant="secondary"
                  onClick={() => changeShowRoutine(true)}
                >
                  Show routine runs
                </Button>
              )}
            </Group>
          )}
        </EmptyState>
      )}
      {selectedMode === 'list' &&
        (offset > 0 || (counts?.[tab] ?? 0) > pageSize) && (
          <Group
            justify="space-between"
            mt="md"
            role="navigation"
            aria-label="Run pages"
          >
            <Text size="sm" c="dimmed" aria-live="polite">
              {page &&
                page.items.length > 0 &&
                `${offset + 1} to ${offset + page.items.length} of ${page.total}`}
            </Text>
            <Group gap="xs">
              <Button
                variant="ghost"
                aria-disabled={offset === 0}
                data-disabled={offset === 0 || undefined}
                onClick={() => {
                  if (offset === 0) return;
                  onOffsetChange(
                    page?.items.length === 0
                      ? 0
                      : Math.max(0, offset - pageSize),
                  );
                }}
              >
                Previous
              </Button>
              <Button
                variant="ghost"
                aria-disabled={page?.nextOffset == null}
                data-disabled={page?.nextOffset == null || undefined}
                onClick={() => {
                  if (page?.nextOffset != null) onOffsetChange(page.nextOffset);
                }}
              >
                Next
              </Button>
            </Group>
          </Group>
        )}
    </>
  );
  return (
    <section className={workspacePage.page}>
      {!workflowId && (
        <PageHeader
          title="Runs"
          controls={controls}
          titleAction={compact ? historyActions : undefined}
          actions={compact ? undefined : historyActions}
        />
      )}
      {selectedMode === 'list' ? (
        <Tabs
          unstyled
          className={classes.sections}
          value={tab}
          onChange={(value) =>
            onTabChange(
              value === 'history' || value === 'attention' ? value : 'active',
            )
          }
        >
          <PageTabList
            label="Run views"
            items={tabItems}
            toolbar={
              workflowId ? (
                <>
                  {controls}
                  {historyActions}
                </>
              ) : undefined
            }
          />
          <AppliedRunTagFilters
            filterId={tagFilterId}
            value={selectedTags}
            onChange={changeTags}
          />
          <Tabs.Panel value={tab} className={workspacePage.content}>
            {content}
          </Tabs.Panel>
        </Tabs>
      ) : (
        <div className={classes.sections}>
          {workflowId && (
            <PageToolbar>
              {controls}
              {historyActions}
            </PageToolbar>
          )}
          {selectedMode === 'stages' && workflowId ? (
            <BoardLanes
              scope={{ workflowId }}
              returnTo={returnTo}
              empty={
                <Text size="sm" c="dimmed">
                  No active runs or runs finished today.
                </Text>
              }
            />
          ) : (
            <>
              <AppliedRunTagFilters
                filterId={tagFilterId}
                value={selectedTags}
                onChange={changeTags}
              />
              <div className={workspacePage.content}>{content}</div>
            </>
          )}
        </div>
      )}
      {retention && (
        <RetentionSettingsDialog
          key={workflowId ?? 'library'}
          workflowId={workflowId}
          returnFocusTo={() => historyTrigger.current}
          onClose={() => setRetention(false)}
        />
      )}
      {cleanup && act && (
        <HistoryCleanupDialog
          workflowId={workflowId}
          workflowName={workflowName}
          act={act}
          returnFocusTo={() => historyTrigger.current}
          onClose={() => setCleanup(false)}
        />
      )}
    </section>
  );
}
