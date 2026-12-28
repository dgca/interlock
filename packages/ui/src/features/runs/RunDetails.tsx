import { CapturedMemory } from '../memory/CapturedMemory';
import { RunFolderRow } from './RunFolderRow';
import { ExternalTaskLink } from '../../components/ExternalTaskLink';
import { RunWorkspace } from './RunWorkspace';
import { ComparisonContext } from './ComparisonContext';
import { RunUsage } from './RunUsage';
import { RunTags } from './RunTags';
import { Tabs } from '../../design-system';
import type { useRunSnapshot } from './useRunSnapshot';
import styles from './RunInspector.module.css';
export function RunDetails({
  data,
}: {
  data: NonNullable<ReturnType<typeof useRunSnapshot>['data']>;
}) {
  const { run } = data;
  const id = run.id;
  return (
    <Tabs.Panel value="details" className={styles.info}>
      {(data.runFolder || data.workspace) && (
        <>
          <h2>Files</h2>
          {data.runFolder && <RunFolderRow id={id} folder={data.runFolder} />}
          <RunWorkspace workspace={data.workspace} />
        </>
      )}
      <h2>Run information</h2>
      <div className={styles.metadata}>
        {(run.title || run.externalTask?.title) && (
          <span>{run.workflowName}</span>
        )}
        <span>Version {run.version}</span>

        {run.startedBy && <span>Started by {run.startedBy}</span>}
        <ExternalTaskLink task={run.externalTask} />

        <ComparisonContext comparison={run.comparison} />
        <code>{run.id}</code>
        <span>Created {new Date(run.createdAt).toLocaleString()}</span>
        <span>Updated {new Date(run.updatedAt).toLocaleString()}</span>
      </div>
      {Object.keys(run.tags ?? {}).length > 0 && (
        <details className={styles.tags}>
          <summary>Tags ({Object.keys(run.tags!).length})</summary>
          <RunTags tags={run.tags} />
        </details>
      )}
      <RunUsage id={id} />
      {(!!run.variableCaptures?.length ||
        !!run.promptSnapshots?.length ||
        !!run.memoryCapture) && <h2>Captured context</h2>}
      {!!run.variableCaptures?.length && (
        <details className={styles.independent}>
          <summary>Captured variables</summary>
          {run.variableCaptures.map((v) => (
            <p key={v.referenceId}>
              {v.name} · {v.kind === 'secret' ? 'Secret' : 'Config'} · value
              revision {v.valueRevision}
            </p>
          ))}
        </details>
      )}
      {!!run.promptSnapshots?.length && (
        <details className={styles.independent}>
          <summary>Captured prompts</summary>
          {run.promptSnapshots.map((prompt) => (
            <details key={prompt.id}>
              <summary>
                {prompt.name} · revision {prompt.revision}
              </summary>
              <p className="assignment-prompt">{prompt.content}</p>
            </details>
          ))}
        </details>
      )}
      <CapturedMemory run={run} className={styles.independent} />
    </Tabs.Panel>
  );
}
