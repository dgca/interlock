import { randomUUID } from 'node:crypto';
import { InterlockError, selectsPreset, type Workflow } from '@interlock/core';
import type { Store } from '@interlock/storage';
import type { Ownership } from './ownership.js';

type Folder = { id: string; name: string };
function requireFolder(store: Store, id: string) {
  const folder = store.get<Folder>('workflowFolders', id);
  if (!folder)
    throw new InterlockError(
      'Folder not found. Refresh the library and try again.',
    );
  return folder;
}

// Caller holds the write transaction so the folder cannot disappear mid-move.
export function assignFolder(
  store: Store,
  workflow: Workflow,
  folderId: string | null,
) {
  if (workflow.ownerWorkflowId)
    throw new InterlockError('Make this child reusable before moving it.');
  if (folderId !== null) workflow.folderId = requireFolder(store, folderId).id;
  else delete workflow.folderId;
  store.put('workflows', workflow);
}

export class WorkflowLibrary {
  constructor(
    private store: Store,
    private ownership: Ownership,
    private executorName: (id: string) => string,
  ) {}

  private workflow(id: string) {
    const workflow = this.store.get<Workflow>('workflows', id);
    if (!workflow) throw new InterlockError('Workflow not found');
    return workflow;
  }

  folders() {
    return this.store.list<Folder>('workflowFolders');
  }

  private writeFolder(name: string, id?: string) {
    return this.store.transaction(() => {
      if (id !== undefined) requireFolder(this.store, id);
      name = name.trim();
      if (!name || name.length > 60)
        throw new InterlockError(
          'Use a folder name between 1 and 60 characters.',
        );
      if (
        this.folders().some(
          (f) => f.id !== id && f.name.toLowerCase() === name.toLowerCase(),
        )
      )
        throw new InterlockError('A folder with this name already exists.');
      const folder = { id: id ?? randomUUID(), name };
      this.store.put('workflowFolders', folder);
      return folder;
    });
  }

  createFolder(name: string) {
    return this.writeFolder(name);
  }
  renameFolder(id: string, name: string) {
    return this.writeFolder(name, id);
  }

  removeFolder(id: string) {
    this.store.transaction(() => {
      requireFolder(this.store, id);
      for (const workflow of this.store.workflowCatalog()) {
        if (workflow.folderId === id)
          assignFolder(this.store, this.workflow(workflow.id), null);
      }
      this.store.remove('workflowFolders', id);
    });
  }

  moveToFolder(id: string, folderId: string | null) {
    this.store.transaction(() =>
      assignFolder(this.store, this.workflow(id), folderId),
    );
  }

  makeReusable(
    id: string,
    expectedOwnerWorkflowId: string,
    folderId: string | null,
  ) {
    this.store.transaction(() => {
      const { workflow } = this.ownership.set({
        id,
        expectedOwnerWorkflowId,
        ownerWorkflowId: null,
      });
      if (folderId !== null) assignFolder(this.store, workflow, folderId);
    });
  }

  reusePreview(id: string) {
    const { ownerWorkflowId } = this.workflow(id);
    if (!ownerWorkflowId)
      throw new InterlockError('This workflow is already reusable.');
    const owner = this.workflow(ownerWorkflowId);
    const parent = this.store.getVersion(
      owner.id,
      owner.latestVersion,
    )?.definition;
    const pinned = new Set<number>();
    let inheritedExecutor: string | null = null;
    for (const node of parent?.nodes ?? []) {
      if (
        node.kind !== 'workflow' ||
        node.workflowId !== id ||
        node.version === null
      )
        continue;
      pinned.add(node.version);
      if (!parent?.executor || node.mode === 'detached' || inheritedExecutor)
        continue;
      const child = this.store.getVersion(id, node.version)?.definition;
      if (
        child &&
        !child.executor &&
        child.nodes.some(
          (step) =>
            step.kind === 'agent' &&
            step.executor === undefined &&
            !selectsPreset(step, child),
        )
      )
        inheritedExecutor = this.executorName(parent.executor);
    }
    const affectedAutomationCount = this.store
      .workflowTriggers()
      .filter(
        (t) =>
          t.kind === 'event' &&
          t.scope.type === 'workflow' &&
          t.scope.workflowId === owner.id &&
          t.scope.includeChildren,
      ).length;
    return {
      ownerWorkflowId,
      pinnedVersions: [...pinned],
      inheritedExecutor,
      affectedAutomationCount,
    };
  }

  dependencies(id: string) {
    const workflow = this.workflow(id);
    const version = workflow.latestVersion || null;
    const source = version
      ? this.store.getVersion(id, version)?.definition
      : workflow.draft;
    if (!source)
      throw new InterlockError('Published workflow version not found');
    const uses = source.nodes.flatMap((step) => {
      if (step.kind !== 'workflow') return [];
      const [target] = this.store.workflowCatalog({ id: step.workflowId });
      return [
        {
          workflowId: step.workflowId,
          name: target?.name ?? step.workflowId,
          version: target?.latestVersion || null,
          stepId: step.id,
          stepName: step.label,
          pinnedVersion: step.version,
        },
      ];
    });
    return { version, uses, usedBy: this.store.workflowCallers(id) };
  }
}
