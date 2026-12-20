import { useState } from 'react';
import { Copy } from 'lucide-react';
import type { NodeExecution, Run } from '@interlock/core';
import { ActionError, Button, JsonEditor } from '../../design-system';
import { errorMessage } from '../../lib/api';
import type { VisibleWork } from './runProgress';
import styles from './RunInspector.module.css';

function AssignmentCopy({
  work,
  multiple,
}: {
  work: VisibleWork;
  multiple: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const copy = async () => {
    setError('');
    setCopied(false);
    try {
      await navigator.clipboard.writeText(JSON.stringify(work, null, 2));
      setCopied(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div>
      <Button
        variant="ghost"
        onClick={() => void copy()}
        leftSection={<Copy size={16} />}
      >
        {copied ? 'Assignment JSON copied' : 'Copy assignment JSON'}
        {multiple && ` · ${work.id.slice(0, 8)}`}
      </Button>
      <ActionError message={error} />
    </div>
  );
}

export function StepData({
  execution,
  input,
  assignments,
}: {
  execution?: NodeExecution;
  input: Run['input'];
  assignments: VisibleWork[];
}) {
  return (
    <details
      className={styles.stepData}
      open={assignments.some((w) => w.executor) ? undefined : true}
    >
      <summary>Step data</summary>
      <div className={styles.dataContainer}>
        <JsonEditor
          label="Input"
          rows={5}
          value={execution ? execution.input : input}
        />
        {assignments.map((work) => (
          <AssignmentCopy
            key={`${work.id}:${work.attempt}:${work.status}`}
            work={work}
            multiple={assignments.length > 1}
          />
        ))}
        {execution?.result !== undefined && (
          <JsonEditor
            rows={5}
            label="Accepted result"
            value={execution.result}
          />
        )}
        {execution?.output !== undefined && (
          <JsonEditor
            label={
              execution.result !== undefined ? 'Forwarded output' : 'Output'
            }
            rows={5}
            value={execution.output}
          />
        )}
      </div>
    </details>
  );
}
