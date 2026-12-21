import { useState } from 'react';
import { Link } from 'react-router';
import {
  requestKey,
  type ExecutorRequest,
  type RequestTarget,
  type WorkRequest,
} from '@interlock/core';
import { Button, Menu, ScrollArea } from '../../design-system';
import { requestActionLabel } from './runAttention';
import styles from './RunInspector.module.css';

export type InspectorTarget = Exclude<RequestTarget, { kind: 'stalled' }>;
type ReviewItem = {
  key: string;
  label: string;
  context: string;
  command?: { agent: string; context: string };
} & (
  | { target: InspectorTarget; work?: never }
  | { work: WorkRequest; target?: never }
);

export function agentReviews(
  work: WorkRequest & {
    pendingAgentRequests?: Pick<ExecutorRequest, 'id' | 'kind' | 'title'>[];
  },
  scope?: string,
): ReviewItem[] {
  const { runId, executionId, managedExecution: managed } = work;
  const managedExecutionId = managed?.executionId;
  const context = [work.label, scope].filter(Boolean).join(' · ');
  if (managedExecutionId && work.pendingAgentRequests?.length) {
    return work.pendingAgentRequests.map(({ id, kind, title }) => {
      const target = {
        kind,
        runId,
        executionId,
        managedExecutionId,
        requestId: id,
      };
      const agent =
        kind === 'permission' && title.match(/^(.+) requests a command$/)?.[1];
      return {
        key: requestKey(target),
        label: requestActionLabel(kind, undefined, title),
        command: agent ? { agent, context } : undefined,
        context: [title, context].join(' · '),
        target,
      };
    });
  }
  const kind =
    managed?.state === 'needs_model'
      ? 'model'
      : managed?.state === 'interrupted' ||
          (managed?.state === 'needs_human' &&
            work.status === 'held' &&
            !managed.pendingRequests)
        ? 'recovery'
        : undefined;
  // Keep older engines and credential holds accessible when no native request ID is available.
  return [
    {
      key: work.id,
      label: requestActionLabel(kind),
      context,
      ...(kind && managedExecutionId
        ? { target: { kind, runId, executionId, managedExecutionId } }
        : { work }),
    },
  ];
}

export function InspectorReviews({
  items,
  href,
  onSelect,
}: {
  items: ReviewItem[];
  href: (target: InspectorTarget) => string;
  onSelect: (work: WorkRequest) => void;
}) {
  const [returnFocus, setReturnFocus] = useState(true);
  const select = (work: WorkRequest) => {
    setReturnFocus(false);
    onSelect(work);
  };
  const [first] = items;
  if (!first) return null;
  const counts = new Map<string, number>();
  const labels = items.map(({ label, context }) =>
    [label, context].filter(Boolean).join(' · '),
  );
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return (
    <div className={styles.attentionActions}>
      {items.length === 1 ? (
        first.target ? (
          <Button variant="primary" component={Link} to={href(first.target)}>
            {first.label}
          </Button>
        ) : (
          <Button variant="primary" onClick={() => select(first.work)}>
            {first.label}
          </Button>
        )
      ) : (
        <Menu
          position="bottom-end"
          withinPortal
          returnFocus={returnFocus}
          onOpen={() => setReturnFocus(true)}
        >
          <Menu.Target>
            <Button variant="primary">Review {items.length} items</Button>
          </Menu.Target>
          <Menu.Dropdown className={styles.reviewMenu}>
            <ScrollArea.Autosize mah={280}>
              {items.map(({ key, target, work }, index) => {
                const label = labels[index];
                const id =
                  target && 'requestId' in target
                    ? target.requestId
                    : (target?.executionId ?? key);
                const text =
                  (counts.get(label) ?? 0) > 1 ? label + ' · ' + id : label;
                return target ? (
                  <Menu.Item key={key} component={Link} to={href(target)}>
                    {text}
                  </Menu.Item>
                ) : (
                  <Menu.Item key={key} onClick={() => select(work)}>
                    {text}
                  </Menu.Item>
                );
              })}
            </ScrollArea.Autosize>
          </Menu.Dropdown>
        </Menu>
      )}
    </div>
  );
}
