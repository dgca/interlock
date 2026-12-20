import {
  Handle,
  Position,
  useUpdateNodeInternals,
  type NodeProps,
  type Node,
} from '@xyflow/react';
import { createContext, useContext, useEffect, useMemo } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bot,
  Pencil,
  Terminal,
  Split,
  Layers,
  Globe,
  Workflow,
  CheckCircle2,
  LoaderCircle,
  CircleAlert,
  Clock,
  Inbox,
  CircleMinus,
  Plus,
} from 'lucide-react';
import {
  outgoingPorts,
  parallelBranchPort,
  hasFailureRoute,
  hasTimeoutRoute,
  STARTED_RUN_SCHEMA,
  humanAnswerContract,
  type WorkflowCatalogEntry,
  type WorkflowNode,
} from '@interlock/core';
import { WorkflowVersionHint } from './WorkflowVersionHint';
import { nodeTypeLabel } from './nodePresentation';
import styles from './WorkflowEditor.module.css';
import { formatDuration } from './DurationInput';
import { conditionColors } from './conditionColors';
import { outputPortTop, type ParallelLane } from '@interlock/core/layout';
import { parallelEndHandle } from './parallelReturns';
import { TOOL_SOURCE_HANDLE, TOOL_TARGET_HANDLE } from './editorConnections';
export type CanvasWorkflow = Pick<
  WorkflowCatalogEntry,
  'id' | 'name' | 'ownerWorkflowId' | 'latestVersion'
>;
export type CanvasNode = Node<{
  node: WorkflowNode;
  status?: string;
  bindingSources?: {
    id: string;
    label: string;
    missing: boolean;
    onFocus?: () => void;
  }[];
  progress?: {
    state:
      'pending' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
    label: string;
  };
  boundarySchema?: WorkflowNode['inputSchema'];
  onEdit?: (focusVersion?: boolean) => void;
  onOpen?: () => void;
  target?: CanvasWorkflow;
  onAdd?: () => void;
  onAddBranch?: (branchId: string) => void;
  onToggle?: () => void;
  collapsed?: boolean;
  /** `source:<port>` / `target:<handle>` keys of ports whose edge is selected or highlighted. */
  activePorts?: string[];
  connectionPorts?: string[];
  parallelLanes?: (ParallelLane & { startTop: number; endTop: number })[];
  /** The step runs only through tool calls, so its route ports are hidden. */
  toolTarget?: boolean;
}>;
export const nodeIcons = {
  entry: ArrowUpFromLine,
  exit: ArrowDownToLine,
  agent: Bot,
  wait: Clock,
  input: Inbox,
  script: Terminal,
  fetch: Globe,
  condition: Split,
  switch: Split,
  batch: Layers,
  parallel: Split,
  workflow: Workflow,
};
function contractLabel(schema: WorkflowNode['inputSchema']): string {
  const labels: Record<string, string> = {
    string: 'Text',
    object: 'Object',
    array: 'List',
    number: 'Number',
    integer: 'Number',
    boolean: 'Boolean',
    null: 'Null',
  };
  return typeof schema.type === 'string'
    ? (labels[schema.type] ?? 'Any')
    : 'Any';
}

const ActivePorts = createContext<ReadonlySet<string>>(new Set());
const ConnectionPorts = createContext<ReadonlySet<string>>(new Set());
function Port({
  id,
  type,
  label,
  top = '50%',
  color,
}: {
  id: string;
  type: 'source' | 'target';
  label: string;
  top?: number | string;
  color?: string;
}) {
  // The port whose edge is selected or highlighted lights up with it.
  const active = useContext(ActivePorts).has(`${type}:${id}`);
  const connectable = useContext(ConnectionPorts).has(`${type}:${id}`);
  return (
    <>
      <Handle
        type={type}
        position={type === 'target' ? Position.Left : Position.Right}
        id={id}
        aria-label={label}
        data-connect-target={connectable || undefined}
        style={{
          top,
          backgroundColor: color,
          borderColor: active ? 'var(--accent)' : undefined,
        }}
      />
      <span
        className={[
          type === 'target' ? styles.portInput : styles.portOutput,
          active ? styles.portActive : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{ top, color: active ? undefined : color }}
      >
        {label}
      </span>
    </>
  );
}

/** Tool edges leave an Agent at the bottom and enter a Script or Fetch at the top. */
function ToolPort({ type }: { type: 'source' | 'target' }) {
  const id = type === 'source' ? TOOL_SOURCE_HANDLE : TOOL_TARGET_HANDLE;
  const active = useContext(ActivePorts).has(`${type}:${id}`);
  const label = type === 'source' ? 'Tools' : 'Tool';
  return (
    <>
      <Handle
        type={type}
        position={type === 'source' ? Position.Bottom : Position.Top}
        id={id}
        className={[styles.toolHandle, active ? styles.toolHandleActive : '']
          .filter(Boolean)
          .join(' ')}
      />
      <span
        className={[
          type === 'source' ? styles.toolPortBelow : styles.toolPortAbove,
          active ? styles.portActive : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {label}
      </span>
    </>
  );
}

export function FlowNode(props: NodeProps<CanvasNode>) {
  const active = useMemo(
    () => new Set(props.data.activePorts ?? []),
    [props.data.activePorts],
  );
  const targets = useMemo(
    () => new Set(props.data.connectionPorts ?? []),
    [props.data.connectionPorts],
  );
  return (
    <ActivePorts.Provider value={active}>
      <ConnectionPorts.Provider value={targets}>
        <FlowNodeBody {...props} />
      </ConnectionPorts.Provider>
    </ActivePorts.Provider>
  );
}
function routedPort(node: WorkflowNode, port: string) {
  if (
    (port === 'failed' && hasFailureRoute(node)) ||
    (port === 'timeout' && hasTimeoutRoute(node))
  )
    return {
      label: port === 'failed' ? 'Failed' : 'Timeout',
      color: 'var(--edge-exception)',
    };
  const routing = node.kind === 'switch' ? node : node.routing;
  const binary =
    routing?.cases.length === 1 &&
    routing.cases[0].port === 'true' &&
    routing.default === 'false';
  if (binary && (port === 'true' || port === 'false'))
    return {
      label: port === 'true' ? 'True' : 'False',
      color: conditionColors[port],
    };
  return { label: port === routing?.default ? `${port} (fallback)` : port };
}
function FlowNodeBody({ data, selected }: NodeProps<CanvasNode>) {
  const n = data.node,
    Icon = nodeIcons[n.kind];
  const updateNodeInternals = useUpdateNodeInternals();
  const targets = useContext(ConnectionPorts);
  const lanes = data.parallelLanes ?? [];
  const portsKey = JSON.stringify([
    outgoingPorts(n),
    lanes.map(({ startTop, endTop }) => [startTop, endTop]),
  ]);
  useEffect(() => {
    updateNodeInternals(n.id);
  }, [n.id, portsKey, data.collapsed, updateNodeInternals]);
  const boundary = data.boundarySchema ?? {};
  const inputSchema = n.inputSchema.type
    ? n.inputSchema
    : n.kind === 'entry' || n.kind === 'exit'
      ? boundary
      : n.kind === 'batch' && !n.itemsPath
        ? { type: 'array' }
        : n.inputSchema;
  const outputSchema =
    n.kind === 'input' && n.humanInput
      ? humanAnswerContract(n.humanInput.answer)
      : n.outputBindings
        ? { type: 'object' }
        : n.kind === 'workflow' && n.mode === 'detached'
          ? STARTED_RUN_SCHEMA
          : n.outputSchema.type
            ? n.outputSchema
            : n.kind === 'entry' || n.kind === 'exit'
              ? boundary
              : n.kind === 'batch'
                ? { type: 'array' }
                : n.kind === 'fetch' || n.kind === 'parallel'
                  ? { type: 'object' }
                  : n.kind === 'condition' ||
                      n.kind === 'switch' ||
                      n.kind === 'wait'
                    ? inputSchema
                    : n.outputSchema;
  const contracts = `${contractLabel(inputSchema)} → ${contractLabel(outputSchema)}`;
  const detail =
    n.kind === 'wait'
      ? n.timing.kind === 'duration'
        ? `Wait ${formatDuration(n.timing.ms)}`
        : n.timing.kind === 'until'
          ? `Until ${n.timing.path || 'input'}`
          : `Check every ${formatDuration(n.timing.everyMs)}${n.timing.timeoutMs === undefined ? '' : ` · up to ${formatDuration(n.timing.timeoutMs)}`}`
      : n.kind === 'agent'
        ? n.unclaimedTimeoutMs !== undefined
          ? `Unclaimed timeout · ${formatDuration(n.unclaimedTimeoutMs)}`
          : `${n.context.mode === 'fresh' ? 'Fresh' : 'Current'} context · ${n.maxAttempts} ${n.maxLeaseExpiries === undefined ? 'attempts' : `failures · ${n.maxLeaseExpiries} expiries`}`
        : n.kind === 'workflow'
          ? `${data.target?.name ?? 'Workflow'} · ${n.version === null ? 'Not pinned' : `v${n.version}`}`
          : n.kind === 'fetch'
            ? `Method: ${n.method}`
            : n.kind === 'condition'
              ? `${n.path} equals ${JSON.stringify(n.equals)}`
              : n.kind === 'switch'
                ? `Compare ${n.path || 'whole input'}`
                : n.kind === 'entry'
                  ? 'Workflow input'
                  : n.kind === 'exit'
                    ? n.continueAsNew
                      ? `Continue as new · ${n.continueAsNew.maxRuns} run limit`
                      : n.outcome === 'failed'
                        ? 'End run as failed'
                        : 'Return workflow result'
                    : undefined;
  const progressClass = data.progress
    ? styles[`run_${data.progress.state}`]
    : '';
  const StatusIcon =
    data.progress?.state === 'completed'
      ? CheckCircle2
      : data.progress?.state === 'running'
        ? LoaderCircle
        : data.progress?.state === 'failed'
          ? CircleAlert
          : data.progress?.state === 'cancelled'
            ? CircleMinus
            : Clock;
  const progress = data.progress && (
    <span
      className={styles.runProgress}
      title={data.progress.label}
      aria-label={data.progress.label}
    >
      <StatusIcon
        size={12}
        className={
          data.progress.state === 'running' ? styles.spinning : undefined
        }
      />
      <span>{data.progress.label}</span>
    </span>
  );
  const bindings = Boolean(data.bindingSources?.length) && (
    <div className={styles.bindingSources}>
      {data.bindingSources?.map((source) =>
        source.onFocus ? (
          <button
            key={source.id}
            type="button"
            className="nodrag nopan"
            title={`Show ${source.label} · ${source.id}`}
            aria-label={`Reads from ${source.label} · ${source.id}`}
            onDoubleClick={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              source.onFocus?.();
            }}
          >
            Reads from {source.label}
          </button>
        ) : (
          <span key={source.id} title={source.id}>
            {source.missing ? 'Unavailable source: ' : 'Reads from '}
            {source.label}
          </span>
        ),
      )}
    </div>
  );
  if (n.kind === 'batch' || n.kind === 'parallel')
    return (
      <div
        className={`${styles.batchGroup} ${n.kind === 'parallel' ? styles.parallelGroup : ''} ${progressClass} ${selected ? styles.nodeSelected : ''}`}
      >
        <div
          className={`${styles.batchHeader} ${n.kind === 'parallel' ? styles.parallelHeader : ''} batch-drag`}
        >
          <Icon size={17} />
          {n.kind === 'parallel' ? (
            <div className={styles.parallelTitle}>
              <strong>{n.label}</strong>
              <div className={styles.parallelSummary}>
                {progress}
                <small>
                  {n.branches.length} branches
                  {n.joinAfter !== undefined && n.joinAfter < n.branches.length
                    ? ` · Continues after ${n.joinAfter}`
                    : ''}
                  {n.concurrency < n.branches.length
                    ? ` · Up to ${n.concurrency} at once`
                    : ''}
                </small>
                <small>{contracts}</small>
              </div>
            </div>
          ) : (
            <strong>{n.label}</strong>
          )}
          {data.status && <span>{data.status}</span>}
          {data.onEdit && (
            <button className="nodrag nopan" onClick={() => data.onEdit?.()}>
              Settings
            </button>
          )}
          {data.onToggle && (
            <button className="nodrag nopan" onClick={data.onToggle}>
              {data.collapsed ? 'Expand' : 'Collapse'}
            </button>
          )}
        </div>
        {n.kind === 'batch' && (
          <div className={styles.batchSummary}>
            <div className={styles.nodeMetadata}>
              {progress}
              <small>
                Each item runs independently · Up to {n.concurrency} at once
              </small>
              <small>{contracts}</small>
            </div>
            {n.kind === 'batch' && data.onAdd && !data.collapsed && (
              <button className="nodrag nopan" onClick={data.onAdd}>
                Add step
              </button>
            )}
          </div>
        )}
        {bindings}
        <Port type="target" id="default" label="In" top={32} />
        <Port type="source" id="complete" label="Out" top={32} />
        {n.kind === 'parallel' ? (
          <>
            {n.branches.map(({ id, key }, index) => {
              const label = key.trim() || `Branch ${index + 1}`;
              const lane = lanes[index];
              if (!lane || data.collapsed) return null;
              const port = parallelBranchPort(id);
              return (
                <div key={id}>
                  <div
                    className={styles.parallelLane}
                    style={{ top: lane.top, height: lane.bottom - lane.top }}
                    data-parallel-lane={id}
                  >
                    <div className={styles.parallelLaneHeader}>
                      <strong title={label}>{label}</strong>
                      {data.onAddBranch && (
                        <button
                          type="button"
                          className="nodrag nopan"
                          aria-label={`Add node to ${label}`}
                          onDoubleClick={(event) => event.stopPropagation()}
                          onClick={() => data.onAddBranch?.(id)}
                        >
                          <Plus size={12} aria-hidden="true" />
                          Add node
                        </button>
                      )}
                    </div>
                  </div>
                  <span
                    className={styles.batchStart}
                    style={{ top: lane.startTop - 36 }}
                  >
                    Start
                  </span>
                  <Handle
                    type="source"
                    position={Position.Right}
                    id={port}
                    aria-label={`Start ${label}`}
                    data-connect-target={
                      targets.has(`source:${port}`) || undefined
                    }
                    style={{
                      left: 32,
                      right: 'auto',
                      top: lane.startTop,
                    }}
                  />
                  <span
                    className={styles.batchEnd}
                    style={{ top: lane.endTop - 36 }}
                  >
                    End
                  </span>
                  <Handle
                    type="target"
                    position={Position.Left}
                    id={parallelEndHandle(id)}
                    aria-label={`End ${label}`}
                    isConnectable={false}
                    style={{ left: 'auto', right: 32, top: lane.endTop }}
                  />
                </div>
              );
            })}
          </>
        ) : (
          <>
            {!data.collapsed && (
              <span className={styles.batchStart}>Start</span>
            )}
            <Handle
              type="source"
              position={Position.Right}
              id="item"
              style={{
                left: 32,
                right: 'auto',
                top: 218,
                visibility: data.collapsed ? 'hidden' : 'visible',
              }}
              aria-label="Start"
            />
            {!data.collapsed && <span className={styles.batchEnd}>End</span>}
            <Handle
              type="target"
              position={Position.Left}
              id="end"
              aria-label="End"
              style={{
                left: 'auto',
                right: 32,
                top: 218,
                visibility: data.collapsed ? 'hidden' : 'visible',
              }}
            />
          </>
        )}
      </div>
    );
  return (
    <div
      className={`${styles.node} ${progressClass} ${selected ? styles.nodeSelected : ''}`}
    >
      {data.progress && (
        <span className={styles.runNodeStatus}>{progress}</span>
      )}
      <div className={styles.nodeHeading}>
        <span className={`${styles.nodeIcon} ${styles[n.kind]}`}>
          <Icon size={16} />
        </span>
        <span>
          {n.kind === 'agent'
            ? 'Agent assignment'
            : nodeTypeLabel(
                n.kind,
                n.kind === 'input' && Boolean(n.humanInput),
              )}
        </span>
        {n.kind === 'workflow' && data.target && data.onEdit && (
          <WorkflowVersionHint
            pinned={n.version}
            latest={data.target.latestVersion}
            step={n.label}
            onReview={() => data.onEdit?.(true)}
          />
        )}
        {data.status && (
          <i title={data.status} className={styles[data.status]} />
        )}
      </div>
      {selected && data.onEdit && (
        <button
          type="button"
          className={`${styles.editNode} nodrag nopan`}
          aria-label={`Edit ${n.label}`}
          title="Edit node"
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            data.onEdit?.();
          }}
        >
          <Pencil size={13} />
        </button>
      )}
      <strong>{n.label}</strong>
      <div className={styles.nodeMetadata}>
        {detail && <small title={detail}>{detail}</small>}
        {n.kind === 'workflow' && n.mode === 'detached' && (
          <small>Start and continue</small>
        )}
        <div className={styles.nodeContractRow}>
          <small>{contracts}</small>
          {data.onOpen && (
            <button
              className={`${styles.openWorkflow} nodrag nopan`}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                data.onOpen?.();
              }}
            >
              {data.target?.ownerWorkflowId ? 'Open child' : 'Open workflow'}
            </button>
          )}
        </div>
      </div>
      {bindings}
      {n.kind === 'agent' && <ToolPort type="source" />}
      {(n.kind === 'script' || n.kind === 'fetch') && (
        <ToolPort type="target" />
      )}
      {n.kind !== 'entry' && !data.toolTarget && (
        <Port type="target" id="default" label="In" />
      )}
      {n.kind !== 'exit' &&
        !data.toolTarget &&
        (n.kind === 'condition' ? (
          <>
            <Port
              type="source"
              id="true"
              label="True"
              top={outputPortTop(n, 'true')}
              color={conditionColors.true}
            />
            <Port
              type="source"
              id="false"
              label="False"
              top={outputPortTop(n, 'false')}
              color={conditionColors.false}
            />
          </>
        ) : n.kind === 'switch' || n.routing ? (
          [...new Set(outgoingPorts(n))]
            .filter((port) => port.trim())
            .map((port) => (
              <Port
                key={port}
                type="source"
                id={port}
                {...routedPort(n, port)}
                top={outputPortTop(n, port)}
              />
            ))
        ) : hasFailureRoute(n) ? (
          <>
            <Port
              type="source"
              id="default"
              label="Out"
              top={outputPortTop(n, 'default')}
            />
            <Port
              type="source"
              id="failed"
              label="Failed"
              top={outputPortTop(n, 'failed')}
              color="var(--edge-exception)"
            />
          </>
        ) : hasTimeoutRoute(n) ? (
          <>
            <Port
              type="source"
              id="default"
              label={n.kind === 'agent' ? 'Result' : 'Out'}
              top={outputPortTop(n, 'default')}
            />
            <Port
              type="source"
              id="timeout"
              label="Timeout"
              top={outputPortTop(n, 'timeout')}
              color="var(--edge-exception)"
            />
          </>
        ) : (
          <Port type="source" id="default" label="Out" />
        ))}
    </div>
  );
}
