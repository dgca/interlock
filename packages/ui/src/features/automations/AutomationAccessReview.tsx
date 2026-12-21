import { Fragment, useEffect, useRef, useState } from 'react';
import { GitBranch, ShieldCheck, Workflow } from 'lucide-react';
import {
  ActionError,
  Badge,
  Button,
  Checkbox,
  Group,
  PageHeader,
  workspacePage,
} from '../../design-system';
import type { api } from '../../lib/api';
import { RequestRules } from '../boards/RequestRules';
import { permissionLabels } from '../executors/permissions';
import { automationStatus, eventLabels, timingLabel } from './model';
import styles from './AutomationAccessReview.module.css';

type Access = Awaited<ReturnType<typeof api.triggers.access.query>>;
type WorkflowAccess = Access['workflows'][number];
type Agent = WorkflowAccess['agents'][number];
type ReviewTrigger = NonNullable<Access['trigger']>;
export type AccessReview = { trigger: ReviewTrigger; access: Access };

function Rules({ rules }: { rules: string[] }) {
  if (!rules.length) return null;
  return (
    <details className={styles.rules}>
      <summary>
        View {rules.length}{' '}
        {rules.length === 1 ? 'permission rule' : 'permission rules'}
      </summary>
      <RequestRules rules={rules} />
    </details>
  );
}

function TriggerContext({
  trigger,
  workflow,
}: {
  trigger: ReviewTrigger;
  workflow: WorkflowAccess;
}) {
  const timing =
    trigger.kind === 'schedule'
      ? timingLabel(trigger)
      : [
          trigger.scope.type === 'library'
            ? 'Any workflow'
            : trigger.scope.workflowId +
              (trigger.scope.includeChildren
                ? ' and its owned child workflows'
                : ' only'),
          trigger.events.map((event) => eventLabels[event]).join(', '),
          trigger.exitNodeId ? 'Exit node ' + trigger.exitNodeId : undefined,
          trigger.waitForQuiescence ? 'After source work stops' : undefined,
        ]
          .filter(Boolean)
          .join(' · ');
  return (
    <div className={styles.context}>
      <Workflow size={16} aria-hidden />
      <div>
        {workflow.name} · v{workflow.version} · {timing}
        {trigger.kind === 'schedule' && (
          <>
            {JSON.stringify(trigger.input) !== '{}' && (
              <details className={styles.rules}>
                <summary>View workflow inputs</summary>
                <pre>{JSON.stringify(trigger.input, null, 2)}</pre>
              </details>
            )}
            {Object.values(trigger.bindings).some(Boolean) && (
              <details className={styles.rules}>
                <summary>View schedule metadata bindings</summary>
                <pre>{JSON.stringify(trigger.bindings, null, 2)}</pre>
              </details>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const permissionSource = {
  global: 'your defaults',
  workflow: 'the workflow settings',
  preset: 'the agent preset',
  harness: 'the harness settings',
};

function AgentAccess({ agent }: { agent: Agent }) {
  const { permissions, source, rules } = agent;
  const name =
    agent.profileName ??
    agent.executor ??
    (agent.issue ? 'Unavailable preset' : 'Connected agent');
  return (
    <div className={styles.agent}>
      <Group gap="sm">
        <strong>
          {agent.label} · {name}
        </strong>
        {permissions && (
          <Badge
            tt="none"
            color={permissions === 'full-access' ? 'yellow' : 'gray'}
            variant="light"
          >
            {permissionLabels[permissions]}
          </Badge>
        )}
      </Group>
      {agent.issue && <p>{agent.issue}</p>}
      {permissions && (
        <p>
          {source === 'node'
            ? 'This step sets its own permission level. '
            : source &&
              'Inherits ' +
                permissionLabels[permissions] +
                ' from ' +
                permissionSource[source] +
                '. '}
          {permissions === 'full-access'
            ? name +
              ' can run commands with your user privileges, including outside the worktree. Only automate inputs you trust.'
            : permissions === 'read-only'
              ? name + ' can inspect files without changing them.'
              : rules.length
                ? 'The rules below allow actions inside the managed worktree. Other actions may require approval.'
                : 'The harness may ask for approval before acting.'}
        </p>
      )}
      <Rules rules={rules} />
    </div>
  );
}

function WorkflowReview({
  workflow,
  multiple,
  pending,
}: {
  workflow: WorkflowAccess;
  multiple: boolean;
  pending: Access['pending'];
}) {
  const { workspace, agents, rules, warnings } = workflow;
  const showPolicy =
    rules.length > 0 &&
    !agents.some(
      (agent) =>
        agent.rules.length === rules.length &&
        agent.rules.every((rule, i) => rule === rules[i]),
    );
  return (
    <>
      {multiple && (
        <h3 className={styles.workflow}>
          {workflow.name} · v{workflow.version}
        </h3>
      )}
      {(agents.length > 0 || showPolicy) && (
        <section className={styles.panel}>
          <h3>
            <ShieldCheck size={18} aria-hidden /> Agent permissions
          </h3>
          {agents.map((agent) => (
            <AgentAccess
              key={agent.nodeId + '-' + agent.executor}
              agent={agent}
            />
          ))}
          {showPolicy && (
            <div className={styles.agent}>
              <strong>Workflow permission policy</strong>
              <Rules rules={rules} />
            </div>
          )}
        </section>
      )}
      {workspace && (
        <section className={styles.panel}>
          <h3>
            <GitBranch size={18} aria-hidden /> Managed worktree
          </h3>
          <dl>
            <dt>Repository</dt>
            <dd>
              <code>{workspace.repository}</code>
            </dd>
            <dt>Base ref</dt>
            <dd>
              <code>{workspace.baseRef}</code>
            </dd>
            <dt>Branch</dt>
            <dd>
              <code>{workspace.branch}</code>
            </dd>
            {workspace.hooks.map((hook) => (
              <Fragment key={hook.name}>
                <dt>
                  {hook.label} ({hook.language})
                </dt>
                <dd>
                  <code>{hook.command}</code>
                </dd>
              </Fragment>
            ))}
          </dl>
        </section>
      )}
      {workflow.workspaceFrom && (
        <p>Uses the managed worktree from {workflow.workspaceFrom}.</p>
      )}
      {(workspace?.hooks.length || rules.length) &&
      !warnings.length &&
      !pending.length ? (
        <p className={styles.scope}>
          Other runs of <strong>{workflow.name}</strong> can also use{' '}
          {rules.length && workspace?.hooks.length
            ? 'this permission policy and these hooks'
            : rules.length
              ? 'this permission policy'
              : 'these hooks'}
          .
        </p>
      ) : null}
      {pending.length > 0 && (
        <div className={styles.scope}>
          This also approves the following for other runs of{' '}
          <strong>{workflow.name}</strong> with this exact configuration.
          <ul>
            {pending.map((request) => (
              <li key={request.hash}>{request.label}</li>
            ))}
          </ul>
        </div>
      )}
      {warnings.map((warning) => (
        <p className={styles.warning} key={warning}>
          {warning}
        </p>
      ))}
    </>
  );
}

export function AutomationAccessReview({
  review,
  busy,
  stale,
  error,
  onDismiss,
  onApprove,
}: {
  review: AccessReview;
  busy: boolean;
  stale: boolean;
  error: string;
  onDismiss: () => void;
  onApprove: () => void;
}) {
  const { trigger, access } = review;
  const [trusted, setTrusted] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);
  const resume = trigger.enabled && trigger.autoPaused;
  return (
    <section className={workspacePage.page}>
      <PageHeader
        title={trigger.name}
        actions={
          <Badge tt="none" color="gray" variant="light">
            {automationStatus(trigger)}
          </Badge>
        }
      />
      <div className={workspacePage.content}>
        <div className={styles.review}>
          <h2 tabIndex={-1} ref={title}>
            Review access before {resume ? 'resuming' : 'enabling'}
          </h2>
          <TriggerContext trigger={trigger} workflow={access.workflows[0]} />
          {access.workflows.map((workflow, index) => (
            <WorkflowReview
              key={workflow.workflowId + ':' + workflow.version + ':' + index}
              workflow={workflow}
              multiple={access.workflows.length > 1}
              pending={access.pending.filter(
                (item) => item.workflowId === workflow.workflowId,
              )}
            />
          ))}
          <div className={styles.confirm}>
            <Checkbox
              label={
                access.hasFullAccess
                  ? 'I trust this workflow to run unattended with Full access.'
                  : 'I trust this workflow to run unattended with the access shown.'
              }
              checked={trusted}
              onChange={(event) => setTrusted(event.currentTarget.checked)}
              disabled={busy || stale || !!error}
            />
          </div>
          <ActionError
            message={
              error ||
              (stale
                ? 'The automation changed. Return to the automation to review its current access.'
                : '')
            }
          />
          <div className={styles.footer}>
            <span>
              Interlock checks access before each new start. Changes require
              another review. Queued and running work continues.
            </span>
            <Group gap="sm">
              <Button disabled={busy} onClick={onDismiss}>
                {stale || error
                  ? 'Back to automation'
                  : resume
                    ? 'Keep paused'
                    : 'Keep disabled'}
              </Button>
              <Button
                variant="primary"
                loading={busy}
                disabled={busy || !trusted || stale || !!error}
                onClick={onApprove}
              >
                {resume ? 'Approve and resume' : 'Approve and enable'}
              </Button>
            </Group>
          </div>
        </div>
      </div>
    </section>
  );
}
