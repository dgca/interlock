import { useLayoutEffect, useRef, useState } from 'react';
import { Check, CornerDownRight, Folder, House, Search } from 'lucide-react';
import type { WorkflowCatalogEntry } from '@interlock/core';
import { TextInput } from '../../design-system';
import { trpc, useQuery } from '../../lib/query';
import { workflowTargets } from './workflowTargets';
import styles from './WorkflowTarget.module.css';

export function WorkflowTargetPicker({
  workflows,
  workflowId,
  selectedId,
  disabled,
  onSelect,
}: {
  workflows: WorkflowCatalogEntry[];
  workflowId?: string;
  selectedId: string;
  disabled?: boolean;
  onSelect: (target: WorkflowCatalogEntry) => void;
}) {
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const targets = workflowTargets(workflows, workflowId, selectedId);
  const parent = workflows.find((w) => w.id === workflowId);
  const folders = useQuery(
    trpc.workflows.folders.queryOptions(undefined, {
      enabled: targets.some((w) => w.folderId),
    }),
  );
  const locations = new Map(folders.data?.map((f) => [f.id, f.name]));
  const location = (w: WorkflowCatalogEntry) =>
    w.ownerWorkflowId
      ? `Child of ${parent?.name ?? 'this workflow'}`
      : w.folderId
        ? (locations.get(w.folderId) ?? 'In a folder')
        : 'Workflows';
  const matches = targets.filter((w) =>
    `${w.name} ${location(w)}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const selected = targets.find((w) => w.id === selectedId);
  useLayoutEffect(() => {
    const container = list.current;
    if (!container) return;
    const row = container.querySelector<HTMLElement>('[aria-pressed="true"]');
    container.scrollTop = query || !row ? 0 : row.offsetTop;
  }, [query, targets.length]);
  return (
    <>
      <TextInput
        aria-label="Search workflows"
        placeholder="Search workflows"
        type="search"
        leftSection={<Search size={16} />}
        disabled={disabled}
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
      />
      <div
        className={styles.options}
        role="group"
        aria-label="Workflow choices"
        ref={list}
      >
        {matches.map((w) => {
          const Icon = w.ownerWorkflowId
            ? CornerDownRight
            : w.folderId
              ? Folder
              : House;
          return (
            <button
              key={w.id}
              type="button"
              aria-pressed={w.id === selectedId}
              disabled={disabled}
              onClick={() => {
                if (w.id !== selectedId) onSelect(w);
              }}
            >
              <span>
                {w.name}
                {!w.latestVersion ? ' · Not published' : ''}
              </span>
              <small>
                <Icon aria-hidden="true" size={15} />
                {location(w)}
              </small>
              {w.id === selectedId && <Check aria-hidden="true" size={16} />}
            </button>
          );
        })}
        {!matches.length && !disabled && (
          <p className="hint">
            {targets.length
              ? 'No matching workflows'
              : 'No other workflows available.'}
          </p>
        )}
      </div>
      {selected && !matches.includes(selected) && (
        <p className="hint">Selected workflow · {selected.name}</p>
      )}
    </>
  );
}
