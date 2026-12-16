import {
  TextInput,
  TagsInput,
  Switch,
  Textarea,
  NativeSelect,
  Input,
  SegmentedControl,
  Radio,
  Stack,
  NumberInput,
  Button,
} from '../../design-system';
import { NodeStallOverrides } from './NodeStallOverrides';
import { NodeExecutorSelect } from '../executors/NodeExecutorSelect';
import { ResourceBindingsEditor } from './ResourceBindingsEditor';
import { AgentToolsEditor } from './AgentToolsEditor';
import { useRef, useState } from 'react';
import {
  NodeSettingsSections,
  NodeSection,
  type NodeSectionName,
} from './NodeSettingsSections';
import { BranchEditor } from './BranchEditor';
import { ParallelBranchesEditor } from './ParallelBranchesEditor';
import { NodeResultEditor } from './NodeResultEditor';
import { StageInput } from './StageInput';
import { HumanInputEditor } from './HumanInputEditor';

import {
  DEFAULT_BATCH_MAX_ITEMS,
  MAX_BATCH_ITEMS,
  MAX_SCRIPT_TIMEOUT_MS,
  nodeInputHint,
  humanAnswerContract,
  isPollWait,
  type WorkflowDefinition,
  type WorkflowCatalogEntry,
  type WorkflowBoard,
  type WorkflowNode,
  type FetchNode,
  type PollCheck,
} from '@interlock/core';
import { workflowTargets } from './workflowTargets';
import { DurationInput } from './DurationInput';
import { InputBindingsEditor } from './InputBindingsEditor';
import { InputPathInput } from './InputPathInput';
import { TypedValueEditor } from './TypedValueEditor';
import { FetchEditor } from './FetchEditor';
import { EnvironmentEditor } from '../variables/EnvironmentEditor';
import { WorkflowModeEditor } from './WorkflowModeEditor';

import { ContractEditor } from '../../components/ContractEditor/ContractEditor';
import { ScriptCode } from './ScriptCode';
import { ScriptRetrySettings } from './ScriptRetrySettings';
import {
  WorkspaceReadWarning,
  type WorkspaceRead,
} from '../../components/WorkspaceReads';
import { PromptPicker } from '../prompts/PromptPicker';
import styles from './NodeInspector.module.css';

export function NodeInspector({
  node,
  workflows,
  workflowsRead,
  workflowId,
  hideWorkflowTarget = false,
  creating = false,
  onOpenWorkflow,
  onChange,
  definition,
  onBoundaryChange,
  section,
  onSectionChange,
  board,
  previousBoard,
  boardStageColumns,
}: {
  board?: WorkflowBoard;
  previousBoard?: WorkflowBoard;
  boardStageColumns?: Record<string, string | null>;
  section?: NodeSectionName;
  onSectionChange?: (section: NodeSectionName) => void;
  node: WorkflowNode;
  workflows: WorkflowCatalogEntry[];
  workflowsRead?: WorkspaceRead;
  workflowId?: string;
  hideWorkflowTarget?: boolean;
  creating?: boolean;
  onOpenWorkflow?: (id: string) => void;
  onChange: (node: WorkflowNode) => void;
  definition?: WorkflowDefinition;
  onBoundaryChange?: (schema: WorkflowDefinition['inputSchema']) => void;
}) {
  const [localSection, setLocalSection] = useState<NodeSectionName>('work');
  const active = section ?? localSection;
  const waitModes = useRef<Partial<Record<WaitTiming['kind'], WaitTiming>>>({});
  const pollResources = useRef(
    node.kind === 'wait' ? node.resources : undefined,
  );
  const resourceStep =
    node.kind === 'agent' ||
    node.kind === 'script' ||
    node.kind === 'fetch' ||
    isPollWait(node);
  const executionSettings =
    resourceStep || (node.kind === 'workflow' && node.mode !== 'detached');
  const workLabel = (
    {
      agent: 'Assignment',
      script: 'Code',
      fetch: 'Request',
      condition: 'Branches',
      switch: 'Branches',
      workflow: 'Workflow',
      wait: 'Wait',
      input:
        node.kind === 'input' && node.humanInput ? 'Request' : 'External input',
      batch: 'Batch',
      parallel: 'Parallel',
      entry: 'Entry',
      exit: 'Exit',
    } as const
  )[node.kind];
  const patch = (value: Record<string, unknown>) =>
    onChange({ ...node, ...value } as WorkflowNode);
  const hint = definition
    ? nodeInputHint(definition, node)
    : { schema: node.inputSchema, source: '', inferred: false };
  const inputShape = hint.schema;
  const incomingShape = definition
    ? nodeInputHint(definition, {
        ...node,
        inputSchema: {},
        inputBindings: undefined,
      }).schema
    : {};
  return (
    <NodeSettingsSections
      active={active}
      onChange={onSectionChange ?? setLocalSection}
      workLabel={workLabel}
      execution={executionSettings}
      boundary={node.kind === 'entry' || node.kind === 'exit'}
    >
      <div className="inspector-fields">
        <NodeSection name="work">
          <TextInput
            mb="md"
            label="Name"
            value={node.label}
            onChange={(e) => patch({ label: e.target.value })}
          />
          <StageInput
            node={node}
            board={board}
            previousBoard={previousBoard}
            boardStageColumns={boardStageColumns}
            onChange={(stage, boardColumnId) =>
              patch({ stage, boardColumnId, stageId: undefined })
            }
          />
        </NodeSection>
        {node.kind === 'fetch' && (
          <NodeSection name="work">
            <FetchEditor
              node={node}
              onChange={onChange}
              inputSchema={inputShape}
              inputSource={hint.source}
            />
          </NodeSection>
        )}
        {node.kind === 'input' && (
          <NodeSection name="work">
            {node.humanInput ? (
              <HumanInputEditor
                value={node.humanInput}
                input={inputShape}
                onChange={(humanInput) => patch({ humanInput })}
              />
            ) : (
              <p className="hint">
                The run pauses here. After a caller accepts a submission, its
                value passes to the next step.
              </p>
            )}
          </NodeSection>
        )}
        {node.kind === 'wait' && (
          <NodeSection name="work">
            <Input.Wrapper label="Resume" mb="md">
              <SegmentedControl
                mt={4}
                className={styles.resume}
                aria-label="Resume"
                value={node.timing.kind}
                data={[
                  { value: 'duration', label: 'After a delay' },
                  { value: 'until', label: 'At a time from input' },
                  { value: 'poll', label: 'When a check passes' },
                ]}
                onChange={(value) => {
                  const kind = value as WaitTiming['kind'];
                  waitModes.current[node.timing.kind] = node.timing;
                  if (node.timing.kind === 'poll')
                    pollResources.current = node.resources;
                  patch({
                    resources:
                      kind === 'poll' ? pollResources.current : undefined,
                    timing:
                      waitModes.current[kind] ??
                      (kind === 'duration'
                        ? { kind, ms: 60_000 }
                        : kind === 'until'
                          ? { kind, path: '' }
                          : {
                              kind,
                              everyMs: 60_000,
                              check: defaultScriptCheck,
                              path: 'ready',
                              equals: true,
                            }),
                  });
                }}
              />
            </Input.Wrapper>
            {node.timing.kind === 'duration' ? (
              <DurationInput
                label="Wait for"
                value={node.timing.ms}
                onChange={(ms) => patch({ timing: { kind: 'duration', ms } })}
              />
            ) : node.timing.kind === 'until' ? (
              <InputPathInput
                mb="md"
                label="Timestamp input path"
                value={node.timing.path}
                schema={inputShape}
                suggestionSource={hint.source}
                stringsOnly
                placeholder="dueAt, or blank for the whole input"
                description="ISO timestamp with a timezone, such as 2026-09-10T12:00:00Z. Past times resume immediately."
                onChange={(path) => patch({ timing: { kind: 'until', path } })}
              />
            ) : (
              <PollEditor
                node={node}
                timing={node.timing}
                inputSchema={inputShape}
                inputSource={hint.source}
                onChange={(timing) => patch({ timing })}
              />
            )}
            {node.timing.kind !== 'poll' && (
              <p className="hint">
                Passes input through unchanged. The deadline survives a server
                restart.
              </p>
            )}
          </NodeSection>
        )}
        {node.kind === 'agent' && (
          <>
            <NodeSection name="work">
              <PromptPicker
                node={node}
                onChange={(promptIds) =>
                  patch({ promptIds: promptIds.length ? promptIds : undefined })
                }
              />
              <Textarea
                mb="md"
                label="Task instructions"
                rows={8}
                value={node.prompt}
                onChange={(e) => patch({ prompt: e.target.value })}
              />
              <AgentToolsEditor node={node} definition={definition} />
            </NodeSection>
            <NodeSection name="execution">
              <NodeExecutorSelect
                node={node}
                workflowId={workflowId}
                definition={definition}
                enabled={active === 'execution'}
                onChange={patch}
                connectedSettings={
                  <NativeSelect
                    mb="md"
                    label="Model tier"
                    description="Advisory preference for the connected agent. Its harness chooses the actual model."
                    value={node.context.tier ?? ''}
                    data={[
                      { value: '', label: 'No preference' },
                      { value: 'max', label: 'Max' },
                      { value: 'balanced', label: 'Balanced' },
                      { value: 'fast', label: 'Fast' },
                    ]}
                    onChange={(event) => {
                      const { tier: _tier, ...context } = node.context;
                      patch({
                        context: event.currentTarget.value
                          ? { ...context, tier: event.currentTarget.value }
                          : context,
                      });
                    }}
                  />
                }
              />
              <Radio.Group
                mb="md"
                label="Context"
                value={node.context.mode}
                onChange={(mode) =>
                  patch({ context: { ...node.context, mode } })
                }
              >
                <Stack gap="xs" mt="xs">
                  <Radio value="current" label="Existing context allowed" />
                  <Radio value="fresh" label="Fresh agent session required" />
                </Stack>
              </Radio.Group>

              <p className="hint">
                Managed executors start a new session unless a continuity group
                reuses one. Fresh context requires an independent session.
              </p>

              <TextInput
                mb="md"
                label="Continuity group"
                description="Optional session binding within this run. Requires current context; child runs have separate groups."
                maxLength={128}
                value={node.context.continuityGroup ?? ''}
                onChange={(e) =>
                  patch({
                    context: {
                      ...node.context,
                      continuityGroup: e.target.value || undefined,
                    },
                  })
                }
              />

              <Textarea
                mb="md"
                label="Context instructions"
                rows={4}
                value={node.context.instructions}
                onChange={(e) =>
                  patch({
                    context: { ...node.context, instructions: e.target.value },
                  })
                }
              />

              <TagsInput
                mb="md"
                label="Required tools"
                description="Enter a name and press Enter. These must match the executor's declared tools."
                placeholder="Add a tool"
                value={node.context.tools}
                acceptValueOnBlur
                allowDuplicates
                onChange={(tools) =>
                  patch({
                    context: {
                      ...node.context,
                      tools: tools.map((name) => name.trim()).filter(Boolean),
                    },
                  })
                }
              />

              <TagsInput
                mb="md"
                label="Required skills"
                description="Enter a name and press Enter. These must match the executor's declared skills."
                placeholder="Add a skill"
                value={node.context.skills}
                acceptValueOnBlur
                allowDuplicates
                onChange={(skills) =>
                  patch({
                    context: {
                      ...node.context,
                      skills: skills.map((name) => name.trim()).filter(Boolean),
                    },
                  })
                }
              />

              <Switch
                mb="md"
                label="Limit active execution per attempt"
                checked={node.maxExecutionMs !== undefined}
                onChange={(e) =>
                  patch({
                    maxExecutionMs: e.currentTarget.checked
                      ? 3600000
                      : undefined,
                  })
                }
              />
              {node.maxExecutionMs !== undefined && (
                <DurationInput
                  label="Maximum active execution"
                  min={1}
                  max={2592000000}
                  value={node.maxExecutionMs}
                  onChange={(maxExecutionMs) => patch({ maxExecutionMs })}
                />
              )}
              <Switch
                mb="md"
                label="Route on unclaimed timeout"
                checked={node.unclaimedTimeoutMs !== undefined}
                onChange={(e) =>
                  patch({
                    unclaimedTimeoutMs: e.currentTarget.checked
                      ? 86_400_000
                      : undefined,
                  })
                }
              />
              {node.unclaimedTimeoutMs !== undefined && (
                <>
                  <DurationInput
                    label="If unclaimed for"
                    min={1}
                    value={node.unclaimedTimeoutMs}
                    onChange={(unclaimedTimeoutMs) =>
                      patch({ unclaimedTimeoutMs })
                    }
                  />
                  <p className="hint">
                    Connect Timeout to the next step for unanswered work. It
                    receives the original input. Claiming stops this timer; a
                    failed or expired claim starts a new timer when work becomes
                    available again.
                  </p>
                </>
              )}
              <DurationInput
                label="Claim lease"
                value={(node.leaseSeconds ?? 300) * 1000}
                min={10_000}
                max={3_600_000}
                step={1000}
                onChange={(ms) => patch({ leaseSeconds: ms / 1000 })}
              />
              <p className="hint">
                Workers can override this duration and must renew before it
                expires.{' '}
                {node.maxLeaseExpiries === undefined
                  ? 'Expiry consumes an attempt.'
                  : 'Expiry consumes the separate expiry budget.'}
              </p>
              <TextInput
                mb="md"
                label={
                  node.maxLeaseExpiries === undefined
                    ? 'Maximum attempts'
                    : 'Maximum failures'
                }
                className={styles.number}
                type="number"
                min={1}
                max={10}
                value={node.maxAttempts}
                onChange={(e) => patch({ maxAttempts: Number(e.target.value) })}
              />
              <Switch
                mb="md"
                label="Separate lease expiry budget"
                checked={node.maxLeaseExpiries !== undefined}
                onChange={(e) =>
                  patch({
                    maxLeaseExpiries: e.currentTarget.checked ? 3 : undefined,
                  })
                }
              />
              {node.maxLeaseExpiries !== undefined && (
                <>
                  <TextInput
                    mb="md"
                    label="Maximum lease expiries"
                    className={styles.number}
                    type="number"
                    min={1}
                    max={10}
                    step={1}
                    value={node.maxLeaseExpiries}
                    onChange={(e) =>
                      patch({ maxLeaseExpiries: Number(e.target.value) })
                    }
                  />
                  <p className="hint">
                    Reaching either budget fails the run. After an expiry,
                    reclaim available work with a new token before submitting.
                  </p>
                </>
              )}
            </NodeSection>
          </>
        )}
        {node.kind === 'script' && (
          <>
            <NodeSection name="work">
              <ScriptCode value={node} onChange={patch} />
              <EnvironmentEditor
                language={node.language}
                value={node}
                onChange={patch}
              />

              <p className="hint">
                {node.language === 'javascript'
                  ? 'Read the input variable and return a JSON value. Supports await and require. Console logs go to stderr.'
                  : 'Reads JSON from stdin. Write one JSON value to stdout.'}{' '}
                Runs locally with your OS permissions.
              </p>
            </NodeSection>
            <NodeSection name="execution">
              <DurationInput
                key={`script-timeout-${node.id}`}
                label="Timeout"
                min={100}
                max={MAX_SCRIPT_TIMEOUT_MS}
                value={node.timeoutMs}
                onChange={(timeoutMs) => patch({ timeoutMs })}
              />
              <Switch
                mt="md"
                mb="md"
                label="Background execution"
                description="Keeps running across server restarts and recovers its result. Uncertain outcomes require explicit recovery."
                checked={node.executionMode === 'background'}
                onChange={(event) =>
                  patch({
                    executionMode: event.currentTarget.checked
                      ? 'background'
                      : 'foreground',
                    // Background Scripts cannot publish with retry enabled.
                    ...(event.currentTarget.checked
                      ? { transientRetry: undefined }
                      : {}),
                  })
                }
              />
              <ScriptRetrySettings key={node.id} node={node} onChange={patch} />
            </NodeSection>
          </>
        )}
        {resourceStep && (
          <NodeSection name="execution">
            <ResourceBindingsEditor
              key={`${node.id}:${node.kind}`}
              value={node.resources}
              onChange={(resources) => patch({ resources })}
            />
          </NodeSection>
        )}
        {(node.kind === 'script' ||
          node.kind === 'fetch' ||
          (node.kind === 'workflow' && node.mode !== 'detached')) && (
          <NodeSection name="execution">
            <Switch
              mb="md"
              label="Route on failure"
              aria-label="Route on failure"
              description={
                node.kind === 'workflow'
                  ? 'Failed receives input, error and child references. Cancellation stays terminal. Disabling removes its connection when applied.'
                  : 'Failed receives the input, error, and any returned output. Disabling removes its connection when changes are applied.'
              }
              checked={node.onFailure === 'route'}
              onChange={(e) =>
                patch({
                  onFailure: e.currentTarget.checked ? 'route' : undefined,
                })
              }
            />
          </NodeSection>
        )}
        {node.kind === 'workflow' && !hideWorkflowTarget && (
          <NodeSection name="work">
            <NativeSelect
              mb="md"
              label="Referenced workflow"
              disabled={workflowsRead && !workflowsRead.ready}
              value={node.workflowId}
              onChange={(e) =>
                patch({
                  workflowId: e.target.value,
                  version:
                    workflows.find((w) => w.id === e.target.value)
                      ?.latestVersion || null,
                })
              }
            >
              {!workflows.some((w) => w.id === node.workflowId) && (
                <option value={node.workflowId} disabled>
                  Choose a workflow
                </option>
              )}
              {[true, false].map((owned) => (
                <optgroup
                  key={String(owned)}
                  label={
                    owned ? 'Children of this workflow' : 'Library workflows'
                  }
                >
                  {workflowTargets(workflows, workflowId, node.workflowId)
                    .filter((w) => Boolean(w.ownerWorkflowId) === owned)
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                        {!w.latestVersion ? ' · Not published' : ''}
                      </option>
                    ))}
                </optgroup>
              ))}
            </NativeSelect>

            {workflowsRead && (
              <WorkspaceReadWarning reads={[workflowsRead]} inline />
            )}
            <TextInput
              mb="md"
              label="Pinned version"
              className={styles.number}
              type="number"
              min={1}
              value={node.version ?? ''}
              placeholder="Not published"
              onChange={(e) =>
                patch({
                  version: e.target.value ? Number(e.target.value) : null,
                })
              }
            />
            {(() => {
              const target = workflows.find((w) => w.id === node.workflowId);
              if (!target) return null;
              return (
                <>
                  <p className="hint">
                    {target.ownerWorkflowId
                      ? `Child of ${workflows.find((w) => w.id === target.ownerWorkflowId)?.name ?? 'this workflow'}`
                      : 'Library workflow'}
                  </p>
                  {target.latestVersion > (node.version ?? 0) && (
                    <Button
                      onClick={() => patch({ version: target.latestVersion })}
                    >
                      Use v{target.latestVersion}
                    </Button>
                  )}
                  {onOpenWorkflow && (
                    <Button onClick={() => onOpenWorkflow(target.id)}>
                      {target.ownerWorkflowId ? 'Open child' : 'Open workflow'}
                    </Button>
                  )}
                </>
              );
            })()}
          </NodeSection>
        )}
        {node.kind === 'workflow' && (
          <NodeSection name="work">
            <WorkflowModeEditor
              key={`${node.id}:${node.workflowId}:${node.version}`}
              node={node}
              onChange={onChange}
            />
          </NodeSection>
        )}
        {node.kind === 'parallel' && (
          <NodeSection name="work">
            <ParallelBranchesEditor
              node={node}
              definition={definition}
              onChange={onChange}
            />
          </NodeSection>
        )}
        {node.kind === 'batch' && (
          <p className="hint">
            Connect Start to the first step and every branch to End. Output
            receives the ordered collection after all items finish. Input and
            output contracts apply to the whole Batch; use step contracts for
            individual items.
          </p>
        )}
        {node.kind === 'batch' && (
          <NodeSection name="work">
            <InputPathInput
              mb="md"
              label="List to process"
              description="Use dots for nested fields, or leave blank when the whole input is a list."
              value={node.itemsPath}
              schema={inputShape}
              suggestionSource={hint.source}
              arraysOnly
              placeholder="e.g. guests or response.items"
              onChange={(itemsPath) => patch({ itemsPath })}
            />

            <div className={styles.limits}>
              <TextInput
                mb="md"
                label="Maximum items"
                inputWrapperOrder={['label', 'input', 'description', 'error']}
                description="Reject larger lists before starting any items. Each item has its own step budget."
                type="number"
                required
                min={1}
                max={MAX_BATCH_ITEMS}
                value={node.maxItems ?? DEFAULT_BATCH_MAX_ITEMS}
                onChange={(e) => patch({ maxItems: Number(e.target.value) })}
              />
              <TextInput
                mb="md"
                label="Items at a time"
                inputWrapperOrder={['label', 'input', 'description', 'error']}
                description="How many item paths can run at once."
                type="number"
                min={1}
                max={50}
                value={node.concurrency}
                onChange={(e) => patch({ concurrency: Number(e.target.value) })}
              />
            </div>
            <Radio.Group
              mb="md"
              label="When an item fails"
              value={node.failurePolicy}
              onChange={(failurePolicy) => patch({ failurePolicy })}
            >
              <Stack gap="xs" mt="xs">
                <Radio value="all" label="Fail and stop other items" />
                <Radio value="collect" label="Collect successes and failures" />
              </Stack>
            </Radio.Group>
          </NodeSection>
        )}
        {(node.kind === 'condition' || node.kind === 'switch') && (
          <NodeSection name="work">
            <BranchEditor
              key={node.id}
              node={node}
              onChange={onChange}
              connectedBranches={definition?.edges
                .filter((edge) => edge.source === node.id)
                .map((edge) => edge.port)}
              inputSchema={inputShape}
              inputSource={hint.source}
              showConnectionWarning={false}
            />
          </NodeSection>
        )}
        {node.kind === 'exit' && (
          <NodeSection name="work">
            <NativeSelect
              mb="md"
              label="Outcome"
              value={node.outcome ?? 'completed'}
              disabled={!!node.continueAsNew}
              data={[
                { value: 'completed', label: 'Completed' },
                { value: 'failed', label: 'Failed' },
              ]}
              onChange={(e) => {
                const failed = e.currentTarget.value === 'failed';
                patch({
                  outcome: failed ? 'failed' : undefined,
                  error: failed ? node.error : undefined,
                  continueAsNew: failed ? undefined : node.continueAsNew,
                });
              }}
            />
            {node.outcome === 'failed' && (
              <TextInput
                mb="md"
                label="Failure message"
                maxLength={500}
                placeholder={node.label || 'Workflow failed'}
                description="Shown in Runs and alerts; keeps the workflow result and failed-run worktree."
                value={node.error ?? ''}
                onChange={(e) =>
                  patch({
                    error: e.currentTarget.value.trim()
                      ? e.currentTarget.value
                      : undefined,
                  })
                }
              />
            )}
            <Switch
              mb="md"
              label="Continue as new"
              checked={!!node.continueAsNew}
              disabled={node.outcome === 'failed'}
              description="Start a standalone successor with this checkpoint, the same version and captured prompts. Budgets count the whole chain."
              onChange={(e) =>
                patch({
                  continueAsNew: e.currentTarget.checked
                    ? { maxRuns: 100 }
                    : undefined,
                  outcome: e.currentTarget.checked ? undefined : node.outcome,
                  error: e.currentTarget.checked ? undefined : node.error,
                })
              }
            />
            {node.continueAsNew && (
              <NumberInput
                mb="md"
                label="Maximum runs in chain"
                min={2}
                max={10000}
                allowDecimal={false}
                value={node.continueAsNew.maxRuns}
                onChange={(value) => {
                  if (typeof value === 'number')
                    patch({ continueAsNew: { maxRuns: value } });
                }}
              />
            )}
          </NodeSection>
        )}
        <NodeSection name={executionSettings ? 'execution' : 'work'}>
          <NodeStallOverrides
            key={`${node.id}:${node.kind}`}
            node={node}
            onChange={patch}
          />
        </NodeSection>
        {(node.kind === 'entry' || node.kind === 'exit') &&
        definition &&
        onBoundaryChange ? (
          <NodeSection name="input">
            <p className="hint">
              {node.kind === 'entry'
                ? 'Entry passes the workflow input through unchanged. This contract is shared with Workflow settings.'
                : node.continueAsNew
                  ? 'This checkpoint must match the workflow input contract. A continuing Exit does not produce a final workflow result.'
                  : node.outcome === 'failed'
                    ? 'This Exit ends the run as failed while returning the workflow output unchanged. This contract is shared with Workflow settings.'
                    : 'Exit returns the workflow output unchanged. This contract is shared with Workflow settings.'}
            </p>
            <ContractEditor
              label={
                node.kind === 'exit' && node.continueAsNew
                  ? 'Successor input'
                  : 'Input / Output'
              }
              value={
                node.kind === 'entry'
                  ? definition.inputSchema
                  : node.continueAsNew
                    ? definition.inputSchema
                    : definition.outputSchema
              }
              readOnly={node.kind === 'exit' && !!node.continueAsNew}
              onChange={
                node.kind === 'exit' && node.continueAsNew
                  ? undefined
                  : onBoundaryChange
              }
            />
            {Object.keys(node.inputSchema).length > 0 && (
              <ContractEditor
                label="Additional node input constraint"
                value={node.inputSchema}
                onChange={(inputSchema) => patch({ inputSchema })}
              />
            )}
            {Object.keys(node.outputSchema).length > 0 && (
              <ContractEditor
                label="Additional node output constraint"
                value={node.outputSchema}
                onChange={(outputSchema) => patch({ outputSchema })}
              />
            )}
          </NodeSection>
        ) : (
          <>
            <NodeSection name="input">
              {node.kind !== 'entry' && node.kind !== 'exit' && (
                <InputBindingsEditor
                  key={node.id}
                  node={node}
                  definition={definition}
                  nodes={
                    definition?.nodes.map((candidate) =>
                      candidate.id === node.id ? node : candidate,
                    ) ?? [node]
                  }
                  incomingSchema={incomingShape}
                  workflowInputSchema={definition?.inputSchema ?? {}}
                  onChange={(inputBindings) => patch({ inputBindings })}
                />
              )}
              {node.kind === 'batch' && (
                <p className="hint">
                  {node.itemsPath
                    ? `The value at "${node.itemsPath}" must be an array. Expected format describes the enclosing value.`
                    : 'Input must be an array because List to process is blank.'}
                </p>
              )}
              {hint.inferred && Object.keys(inputShape).length > 0 && (
                <div className="hint" role="status">
                  Input shape from {hint.source.toLowerCase()}.
                  {(node.kind !== 'batch' ||
                    node.itemsPath ||
                    inputShape.type === 'array') && (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        patch({ inputSchema: structuredClone(inputShape) })
                      }
                    >
                      Use as expected format
                    </Button>
                  )}
                </div>
              )}
              <ContractEditor
                label="Expected format"
                value={
                  node.kind === 'batch' &&
                  !node.itemsPath &&
                  Object.keys(node.inputSchema).length === 0
                    ? { type: 'array' }
                    : node.inputSchema
                }
                onChange={(inputSchema) => patch({ inputSchema })}
              />
            </NodeSection>
            <NodeSection name="result">
              {node.kind === 'input' && node.humanInput ? (
                <ContractEditor
                  label="Answer output"
                  value={humanAnswerContract(node.humanInput.answer)}
                  readOnly
                />
              ) : (
                <NodeResultEditor
                  key={node.kind}
                  node={node}
                  definition={definition}
                  onChange={onChange}
                />
              )}
            </NodeSection>
          </>
        )}
      </div>
    </NodeSettingsSections>
  );
}

type WaitTiming = Extract<WorkflowNode, { kind: 'wait' }>['timing'];
type PollTiming = Extract<WaitTiming, { kind: 'poll' }>;
const defaultScriptCheck = {
  kind: 'script',
  language: 'javascript',
  environmentMode: 'minimal',
  command: 'return { ready: true };',
  timeoutMs: 30_000,
} as const;
const blankFetchCheck: PollCheck = {
  kind: 'fetch',
  url: '',
  method: 'GET',
  query: [],
  headers: [],
  body: { kind: 'none' },
  timeoutMs: 30_000,
  failOnHttpError: true,
};
function PollEditor({
  node,
  timing,
  inputSchema,
  inputSource,
  onChange,
}: {
  node: WorkflowNode;
  timing: PollTiming;
  inputSchema: Record<string, unknown>;
  inputSource?: string;
  onChange: (timing: PollTiming) => void;
}) {
  const patch = (value: Partial<PollTiming>) =>
    onChange({ ...timing, ...value });
  const check = timing.check;
  const checks = useRef<Partial<Record<PollCheck['kind'], PollCheck>>>({});
  return (
    <>
      <Input.Wrapper label="Check" mb="md">
        <SegmentedControl
          mt={4}
          style={{ display: 'flex', width: 'fit-content' }}
          aria-label="Check"
          value={check.kind}
          data={[
            { value: 'script', label: 'Script' },
            { value: 'fetch', label: 'Fetch' },
          ]}
          onChange={(value) => {
            const kind = value as PollCheck['kind'];
            checks.current[check.kind] = check;
            patch({
              check:
                checks.current[kind] ??
                (kind === 'fetch' ? blankFetchCheck : defaultScriptCheck),
            });
          }}
        />
      </Input.Wrapper>
      {check.kind === 'script' ? (
        <>
          <ScriptCode
            polling
            value={check}
            onChange={(value) => patch({ check: { ...check, ...value } })}
          />
          <EnvironmentEditor
            language={check.language}
            polling
            value={check}
            onChange={(value) => patch({ check: { ...check, ...value } })}
          />
          <p className="hint">
            {check.language === 'javascript'
              ? 'Reads the input variable and returns a JSON value.'
              : 'Reads the step input as JSON on stdin and writes one JSON value to stdout.'}{' '}
            Runs on the server with your OS permissions each time the check is
            due. A failing check is recorded and tried again.
          </p>
          <DurationInput
            key={`check-timeout-${node.id}`}
            label="Check timeout"
            min={100}
            max={120_000}
            value={check.timeoutMs}
            onChange={(timeoutMs) => patch({ check: { ...check, timeoutMs } })}
          />
        </>
      ) : (
        <FetchEditor
          node={{ ...node, outputSchema: {}, ...check } as FetchNode}
          inputSchema={inputSchema}
          inputSource={inputSource}
          onChange={(fetch) =>
            patch({
              check: {
                kind: 'fetch',
                url: fetch.url,
                method: fetch.method,
                query: fetch.query,
                headers: fetch.headers,
                body: fetch.body,
                timeoutMs: fetch.timeoutMs,
                failOnHttpError: fetch.failOnHttpError,
              },
            })
          }
        />
      )}
      <DurationInput
        key={`poll-every-${node.id}`}
        label="Check every"
        min={1000}
        value={timing.everyMs}
        onChange={(everyMs) => patch({ everyMs })}
      />
      <TextInput
        mb="md"
        label="Check output field"
        description="Dot-separated path in the check's output. A missing field fails the step."
        placeholder="e.g. ready or body.state"
        value={timing.path}
        onChange={(e) => patch({ path: e.target.value })}
      />
      <TypedValueEditor
        key={`poll-equals-${node.id}`}
        label="Continue when it equals"
        value={timing.equals}
        onChange={(equals) => patch({ equals })}
      />
      <Switch
        mt="xs"
        mb="md"
        label="Give up after a deadline"
        description="Disabling removes the Timeout connection when changes are applied."
        checked={timing.timeoutMs !== undefined}
        onChange={(e) =>
          patch({
            timeoutMs: e.currentTarget.checked ? 3_600_000 : undefined,
          })
        }
      />
      {timing.timeoutMs !== undefined && (
        <DurationInput
          key={`poll-timeout-${node.id}`}
          label="Deadline"
          min={1}
          value={timing.timeoutMs}
          onChange={(timeoutMs) => patch({ timeoutMs })}
        />
      )}
      <p className="hint">
        Continues with the input merged with the passing check's output. The
        schedule survives a server restart; an interrupted check runs again.
        {timing.timeoutMs !== undefined &&
          ' At the deadline, Timeout receives the original input.'}
      </p>
    </>
  );
}
