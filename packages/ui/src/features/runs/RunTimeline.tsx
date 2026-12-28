import { useState } from 'react';
import type { NodeExecution, Run, WorkflowDefinition } from '@interlock/core';
import {
  ChevronDown,
  ChevronRight,
  Play,
  GitBranch,
  Terminal,
  UserRound,
  Bot,
  Layers,
  Check,
} from 'lucide-react';
import { StatusBadge } from '../../components/StatusBadge/StatusBadge';
import { nodeTypeLabel } from '../workflows/nodePresentation';
import type { NodeProgress } from './runProgress';
import styles from './RunInspector.module.css';
function TimelineStep({
  step,
  owner,
  index,
  expanded,
  selected,
  running,
  onSelect,
}: {
  step: NodeExecution;
  owner: Run;
  index?: number;
  expanded?: boolean;
  selected: boolean;
  running: boolean;
  onSelect: () => void;
}) {
  const Icon =
    step.kind === 'entry'
      ? Play
      : step.kind === 'script'
        ? Terminal
        : step.kind === 'agent'
          ? Bot
          : step.kind === 'input'
            ? UserRound
            : step.kind === 'batch'
              ? Layers
              : step.kind === 'exit'
                ? Check
                : GitBranch;
  return (
    <button
      type="button"
      data-visit={step.id}
      data-owner={owner.id}
      onClick={onSelect}
      aria-pressed={selected}
      aria-expanded={expanded}
      aria-controls={expanded ? `paths-${step.id}` : undefined}
      className={`${styles.step} ${index === undefined ? styles.pathStep : ''} ${selected ? styles.selected : ''}`}
    >
      <Icon aria-hidden size={17} className={styles.index} />
      {expanded === true && <ChevronDown size={14} aria-hidden="true" />}
      {expanded === false && <ChevronRight size={14} aria-hidden="true" />}
      <div className={styles.stepContent}>
        <strong>{step.label}</strong>
        <small>
          {index !== undefined && <>{index + 1} · </>}
          {nodeTypeLabel(step.kind, Boolean(step.humanInput))} · v
          {step.version ?? owner.version} ·{' '}
          {new Date(step.startedAt).toLocaleTimeString()}
        </small>
      </div>
      <StatusBadge
        status={step.status === 'waiting' && running ? 'running' : step.status}
      />
    </button>
  );
}

type PathRow = { id: string; key: string; run?: Run; status?: string };

export function rowsFor(
  parallelVisit: NodeExecution | undefined,
  runIndex: Map<string, Run>,
  run: Run,
  definition: WorkflowDefinition | null,
): PathRow[] {
  const group = definition?.nodes.find(
    (candidate) =>
      candidate.kind === 'parallel' && candidate.id === parallelVisit?.nodeId,
  );
  if (parallelVisit && parallelVisit.kind !== 'parallel') {
    return parallelVisit.childRunIds.flatMap((id, index) => {
      const child = runIndex.get(id);
      if (
        !child ||
        child.parentMode === 'detached' ||
        child.parentRunId !== run.id
      )
        return [];
      const key = child.batchNodeId
        ? 'Item ' + ((child.batchItemIndex ?? index) + 1)
        : child.toolCall
          ? child.toolCall.name + ' · Attempt ' + child.toolCall.attempt
          : child.workflowName;
      return [{ id: child.id, key, run: child }];
    });
  }
  const output = parallelVisit?.output;
  const outcomes =
    output && typeof output === 'object' && !Array.isArray(output)
      ? output.branches
      : undefined;
  const pathRows = parallelVisit
    ? [
        ...parallelVisit.childRunIds.flatMap((id) => {
          const child = runIndex.get(id);
          return child?.parallelBranch
            ? [
                {
                  id: child.parallelBranch.id,
                  key: child.parallelBranch.key,
                  run: child,
                },
              ]
            : [];
        }),
        ...(group?.kind === 'parallel' &&
        (parallelVisit.version ?? run.version) === run.version
          ? group.branches.slice(parallelVisit.nextItem).flatMap((branch) => {
              if (parallelVisit.status !== 'completed')
                return [
                  {
                    ...branch,
                    status: undispatchedPathStatus(parallelVisit.status),
                  },
                ];
              return outcomes &&
                typeof outcomes === 'object' &&
                !Array.isArray(outcomes) &&
                outcomes[branch.key] === 'cancelled'
                ? [{ ...branch, status: 'cancelled' }]
                : [];
            })
          : []),
      ]
    : [];

  return pathRows;
}

function undispatchedPathStatus(status: NodeExecution['status']) {
  return status === 'failed' || status === 'cancelled'
    ? 'not started'
    : 'queued';
}
export function RunTimeline({
  run,
  selected,
  graphProgress,
  runIndex,
  selectExecution,
  states,
  definition,
}: {
  run: Run;
  selected?: string;
  graphProgress: Record<string, NodeProgress>;
  runIndex: Map<string, Run>;
  selectExecution: (e: NodeExecution, owner?: Run) => void;
  states: Record<string, string>;
  definition: WorkflowDefinition | null;
}) {
  const [expandedVisits, setExpanded] = useState<Record<string, boolean>>({});
  const ancestors = new Set<string>();
  let current = [...runIndex.values()].find((owner) =>
    owner.executions.some((step) => step.id === selected),
  );
  while (current?.parentRunId && current.id !== run.id) {
    const child: Run = current;
    const parent = runIndex.get(current.parentRunId);
    const caller = parent?.executions.find((step) =>
      step.childRunIds.includes(child.id),
    );
    if (!caller || ancestors.has(caller.id)) break;
    ancestors.add(caller.id);
    current = parent;
  }
  const render = (owner: Run, seen: Set<string>): React.ReactNode => {
    if (seen.has(owner.id)) return null;
    const visited = new Set(seen).add(owner.id);
    return owner.executions.map((step, i) => {
      const rows = rowsFor(step, runIndex, owner, definition);
      const expanded =
        rows.length > 0 &&
        (ancestors.has(step.id) ||
          (expandedVisits[step.id] ??
            (selected === step.id && step.kind === 'parallel')));
      const progress = graphProgress[step.nodeId];
      return (
        <div key={step.id}>
          <TimelineStep
            step={step}
            owner={owner}
            index={owner.id === run.id ? i : undefined}
            expanded={rows.length ? expanded : undefined}
            selected={selected === step.id}
            running={
              progress?.items.some(
                (item) =>
                  item.execution?.id === step.id && item.state === 'running',
              ) ?? false
            }
            onSelect={() => {
              selectExecution(step, owner);
              if (rows.length)
                setExpanded((old) => ({
                  ...old,
                  [step.id]: !expanded || selected !== step.id,
                }));
            }}
          />
          {expanded && (
            <div className={styles.parallelHistory} id={'paths-' + step.id}>
              {rows.map(({ id, key, run: child, status }) => (
                <section
                  key={id}
                  aria-label={key}
                  className={styles.pathHistory}
                >
                  <div className={styles.pathHeading}>
                    <h4>{key}</h4>
                    <StatusBadge
                      status={
                        child
                          ? (states[child.id] ?? child.status)
                          : (status ?? 'queued')
                      }
                    />
                  </div>
                  {child && render(child, visited)}
                </section>
              ))}
            </div>
          )}
        </div>
      );
    });
  };
  return <div className={styles.rows}>{render(run, new Set())}</div>;
}
