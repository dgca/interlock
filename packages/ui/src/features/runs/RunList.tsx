import {
  Anchor,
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

import { ListTable, ListTableRow } from '../../components/ListTable/ListTable';
import stretched from '../../components/StretchedLink.module.css';
import {
  WorkspaceReadWarning,
  workspaceRead,
} from '../../components/WorkspaceReads';
import { runMode, runTable, runViews, type RunMode } from './runListConfig';
import { BoardLanes } from '../boards/BoardLanes';
import { AutomationAlerts } from '../automations/AutomationAlerts';
import { MemoryReviewList, useMemoryReviews } from '../memory/MemoryReviews';
import {
  WorkflowSyncAlertList,
  useWorkflowSyncAlerts,
} from '../workflows/WorkflowSyncAlerts';

import { RunBoardSkeleton, RunRowsSkeleton } from './RunListSkeleton';
import classes from './RunList.module.css';
import {
  attentionText,
  attentionWait,
  waitReasonText,
  runReviewLink,
  type RunTab,
} from './runAttention';
import { runDisplayStatus, runProjectionText } from './runProjectionText';

import { useId, useRef, useState, type MouseEventHandler } from 'react';
import { Link } from 'react-router';
import { paths } from '../../routes/paths';
import { useHostedPrincipal } from '../../lib/auth';
import { trpc, useQuery } from '../../lib/query';
import { HistoryCleanupDialog } from './HistoryCleanupDialog';
import { RetentionSettingsDialog } from './RetentionSettings';
import type { Action } from '../../lib/useActionFeedback';
import { ChevronDown } from 'lucide-react';
import { ComparisonContext } from './ComparisonContext';
import { RunListBoard, type BoardPreview } from './RunListBoard';
import { RunTags } from './RunTags';
import { RunTagFilter, AppliedRunTagFilters } from './RunTagFilter';
import { runDisplayTitle } from '@interlock/core';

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
  const completed = useQuery(
    trpc.runs.summaries.queryOptions(
      {
        tab: 'history',
        status: 'completed',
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
    completed: completed.data,
    attentionRead: workspaceRead(
      'attention preview',
      attention,
      tagFilterTrigger,
    ),
    completedRead: workspaceRead(
      'completed preview',
      completed,
      tagFilterTrigger,
    ),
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
          rightSection={<ChevronDown size={16} aria-hidden="true" />}
        >
          History settings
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
  const tabItems = runViews.map((view) => ({
    ...view,
    count: counts
      ? counts[view.value] +
        (view.value === 'attention'
          ? (page?.scheduleAttentionCount ?? 0) +
            sync.items.length +
            memory.total
          : 0)
      : undefined,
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
        <ListTable {...runTable} label="Runs">
          {page.items.map((r) => {
            const started = new Date(r.createdAt);
            const review = runReviewLink(r, runHref, returnTo);
            const status = runDisplayStatus(r);
            return (
              <ListTableRow
                className={`run-row ${classes.runRow} ${stretched.container}`}
                key={r.id}
              >
                <span className={classes.identity}>
                  <strong>
                    <Link className={stretched.link} to={runHref(r.id)}>
                      {runDisplayTitle(r)}
                    </Link>
                  </strong>
                  {(r.title || r.externalTask?.title) && (
                    <small>{r.workflowName}</small>
                  )}
                  <small>
                    v{r.version} · {r.id.slice(0, 8)}
                    {r.routine ? ' · routine' : ''}
                  </small>
                  <ComparisonContext comparison={r.comparison} />
                  <RunTags tags={r.tags} compact />
                  {r.parentMode === 'detached' && (
                    <small>
                      Started independently · from{' '}
                      {r.parentWorkflowName ?? r.parentRunId?.slice(0, 8)}
                    </small>
                  )}
                </span>
                <span className={classes.status}>
                  <span className={classes.state} data-status={status}>
                    {status}
                  </span>
                  {r.actor ? (
                    <small className={classes.reason}>
                      {runProjectionText(
                        r,
                        attentionWait(r) && r.attention
                          ? attentionText(r.attention)
                          : undefined,
                      )}
                    </small>
                  ) : r.waitReason && !r.attention ? (
                    <small className={classes.reason}>
                      {waitReasonText[r.waitReason]}
                    </small>
                  ) : null}
                  {r.attention && (!r.actor || !attentionWait(r)) && (
                    <small className={classes.attention}>
                      {attentionText(r.attention)}
                    </small>
                  )}
                  {review && (
                    <Anchor
                      component={Link}
                      to={review.href}
                      size="sm"
                      className={stretched.action}
                    >
                      {review.label}
                    </Anchor>
                  )}
                </span>
                <span className={classes.started}>
                  <time dateTime={r.createdAt}>
                    {started.toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </time>
                  <small>
                    {started.toLocaleTimeString(undefined, {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                      timeZoneName: 'short',
                    })}
                  </small>
                  {r.startedBy && <small>by {r.startedBy}</small>}
                </span>
                <span className={classes.steps}>{r.executionCount}</span>
              </ListTableRow>
            );
          })}
        </ListTable>
      ) : offset > 0 ? (
        <Text role="status">No runs on this page.</Text>
      ) : tab === 'attention' &&
        page.scheduleAttentionCount + sync.items.length + memory.total >
          0 ? null : (
        <EmptyState
          title={
            filtered
              ? tab === 'history' && hiddenRoutine > 0
                ? 'Only routine runs match these tags.'
                : 'No runs match these tags.'
              : tab === 'active'
                ? 'No active runs.'
                : tab === 'attention'
                  ? 'No runs need your attention.'
                  : hiddenRoutine > 0
                    ? 'Only routine runs in history.'
                    : 'No history yet.'
          }
          description={
            filtered
              ? tab === 'history' && hiddenRoutine > 0
                ? `${hiddenRoutine} completed routine ${hiddenRoutine === 1 ? 'run is' : 'runs are'} hidden from the main Runs view.`
                : undefined
              : tab === 'active'
                ? workflowId
                  ? 'Choose Run above to start a published version of this workflow.'
                  : 'Open a published workflow and choose Run to start.'
                : tab === 'attention'
                  ? 'Approval requests, questions, and recovery checks appear here.'
                  : hiddenRoutine > 0
                    ? `${hiddenRoutine} completed routine ${hiddenRoutine === 1 ? 'run is' : 'runs are'} hidden from the main Runs view.`
                    : 'Completed, failed, and cancelled runs appear here.'
          }
        >
          {(filtered || (tab === 'history' && hiddenRoutine > 0)) && (
            <Group gap="xs">
              {filtered && (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              )}
              {tab === 'history' && hiddenRoutine > 0 && (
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
        <PageHeader title="Runs" controls={controls} actions={historyActions} />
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
