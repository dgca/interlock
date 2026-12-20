import table from './WorkflowTable.module.css';
import type {
  Workflow,
  WorkflowCatalogEntry,
  WorkflowDefinition,
  WorkflowNode,
} from '@interlock/core';
import { GitBranch, Pencil } from 'lucide-react';
import { Link, type LinkProps } from 'react-router';
import { ListTable, ListTableRow } from '../../components/ListTable/ListTable';
import {
  WorkspaceReads,
  workspaceRead,
  type WorkspaceRead,
} from '../../components/WorkspaceReads';
import { Skeleton } from '../../design-system';
import { trpc, useQuery } from '../../lib/query';
import { paths } from '../../routes/paths';
import { WorkflowVersionHint } from './WorkflowVersionHint';
import { WorkflowLocation } from './WorkflowLocation';
import styles from './WorkflowDependencies.module.css';

export function WorkflowDependencies({
  workflow,
  workflows,
  workflowsRead,
  draft,
  onEdit,
  linkProps = (id) => ({ to: paths.workflow(id) }),
}: {
  workflow: Workflow;
  workflows: WorkflowCatalogEntry[];
  workflowsRead?: WorkspaceRead;
  draft: WorkflowDefinition;
  onEdit?: (node: WorkflowNode, focusVersion?: boolean) => void;
  linkProps?: (id: string) => LinkProps;
}) {
  const dependencies = useQuery(
    trpc.workflows.dependencies.queryOptions({ id: workflow.id }),
  );
  const folders = useQuery(trpc.workflows.folders.queryOptions());
  const byId = new Map(workflows.map((w) => [w.id, w]));
  const data = dependencies.data;
  return (
    <div className={`${styles.dependencies} ${table.stacked}`}>
      <WorkspaceReads
        reads={[
          workspaceRead('dependencies', dependencies),
          workspaceRead('workflow folders', folders),
          ...(workflowsRead ? [workflowsRead] : []),
        ]}
        subject="workflow dependencies"
        loading={<Skeleton height={180} />}
      >
        {data &&
          (['uses', 'usedBy'] as const).map((direction) => {
            const incoming = direction === 'usedBy';
            const title = incoming ? 'Used by' : 'Uses';
            const rows = data[direction];
            const source = incoming
              ? 'Latest published version of each caller'
              : data.version
                ? `${workflow.name} v${data.version}`
                : 'Saved draft';
            const empty = incoming
              ? 'No published workflows call this workflow.'
              : `${source} calls no other workflows.`;
            return (
              <section key={direction}>
                <h2>
                  {title} <span>{rows.length}</span>
                </h2>
                <p>{rows.length ? source : empty}</p>
                {rows.length > 0 && (
                  <ListTable
                    label={title}
                    minWidth={0}
                    columns={[
                      { label: 'Workflow', width: '30%' },
                      { label: 'Location', width: '25%' },
                      { label: 'Step' },
                      {
                        label: incoming
                          ? `${workflow.name} version`
                          : 'Pinned version',
                        width: '20%',
                      },
                    ]}
                  >
                    {rows.map((row) => {
                      const target = byId.get(row.workflowId);
                      // Open only a matching step in the working draft. The table may describe a different version.
                      const step =
                        !incoming &&
                        draft.nodes.find(
                          (
                            n,
                          ): n is Extract<WorkflowNode, { kind: 'workflow' }> =>
                            n.id === row.stepId &&
                            n.kind === 'workflow' &&
                            n.workflowId === row.workflowId,
                        );
                      return (
                        <ListTableRow
                          key={JSON.stringify([row.workflowId, row.stepId])}
                        >
                          <Link
                            className={styles.link}
                            {...linkProps(row.workflowId)}
                          >
                            <GitBranch aria-hidden="true" size={16} />
                            <strong>{row.name}</strong>
                            {incoming && row.version ? (
                              <small>v{row.version}</small>
                            ) : null}
                          </Link>
                          {target ? (
                            <WorkflowLocation
                              workflow={target}
                              navigation={{ linkProps }}
                              byId={byId}
                              folders={folders.data ?? []}
                            />
                          ) : (
                            'Unavailable'
                          )}
                          {step && onEdit ? (
                            <button
                              className={styles.step}
                              type="button"
                              aria-label={`Edit ${row.stepName} in draft`}
                              onClick={() => onEdit(step)}
                            >
                              {row.stepName}
                              <Pencil size={14} aria-hidden="true" />
                            </button>
                          ) : (
                            row.stepName
                          )}
                          <div className={styles.version}>
                            {row.pinnedVersion ? (
                              <span className={styles.pinned}>
                                v{row.pinnedVersion}
                              </span>
                            ) : (
                              'Not pinned'
                            )}
                            {step && step.version !== row.pinnedVersion && (
                              <small>
                                Draft ·{' '}
                                {step.version
                                  ? `v${step.version}`
                                  : 'Not pinned'}
                              </small>
                            )}
                            {step && target && onEdit && (
                              <WorkflowVersionHint
                                pinned={step.version}
                                latest={target.latestVersion}
                                step={step.label}
                                onReview={() => onEdit(step, true)}
                              />
                            )}
                          </div>
                        </ListTableRow>
                      );
                    })}
                  </ListTable>
                )}
              </section>
            );
          })}
      </WorkspaceReads>
    </div>
  );
}
