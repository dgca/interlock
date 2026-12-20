import { Input, Radio, SegmentedControl, TextInput } from '../../design-system';
import { WorkflowFolderSelect } from './WorkflowFolderSelect';
import styles from './WorkflowTarget.module.css';

export type SourceChoice = {
  create: boolean;
  name: string;
  shared: boolean;
  folderId: string | null;
};

export function WorkflowSource({
  source,
  parent,
  canOwnChildren,
  onChange,
}: {
  source: SourceChoice;
  parent: string;
  canOwnChildren: boolean;
  onChange: (choice: SourceChoice) => void;
}) {
  return (
    <>
      <Input.Wrapper label="Referenced workflow" mb="md">
        <SegmentedControl
          aria-label="Workflow source"
          className={styles.mode}
          mt={4}
          value={source.create ? 'new' : 'existing'}
          data={[
            { value: 'existing', label: 'Use existing' },
            { value: 'new', label: 'Create new' },
          ]}
          onChange={(value) => onChange({ ...source, create: value === 'new' })}
        />
      </Input.Wrapper>
      {source.create && (
        <>
          <TextInput
            label="Workflow name"
            required
            maxLength={120}
            value={source.name}
            onChange={(e) =>
              onChange({ ...source, name: e.currentTarget.value })
            }
            mb="md"
          />
          {canOwnChildren && (
            <Radio.Group
              label="Which workflows can call it?"
              value={source.shared ? 'shared' : 'child'}
              onChange={(value) =>
                onChange({ ...source, shared: value === 'shared' })
              }
              mb="md"
            >
              <div className={styles.audience}>
                <Radio
                  value="child"
                  label={`Only ${parent}`}
                  description="Creates a child workflow"
                />
                <Radio
                  value="shared"
                  label="Any workflow"
                  description="Creates a reusable workflow"
                />
              </div>
            </Radio.Group>
          )}
          {source.shared && (
            <WorkflowFolderSelect
              value={source.folderId}
              onChange={(folderId) => onChange({ ...source, folderId })}
            />
          )}
          <p className="hint">
            This saves the current draft and opens the new workflow. Publish it
            to pin a version to this step.
          </p>
        </>
      )}
    </>
  );
}
