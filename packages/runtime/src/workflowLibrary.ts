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
    this.ownership.set({
      id,
      expectedOwnerWorkflowId,
      ownerWorkflowId: null,
      folderId: folderId ?? undefined,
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

  publishedContract(id: string, version: number) {
    const published = this.store.getVersion(id, version);
    if (published)
      return {
        workflowId: id,
        version,
        inputSchema: published.definition.inputSchema ?? null,
      };
  }

  contract(id: string, version?: number) {
    const workflow = this.workflow(id);
    if (
      workflow.archived ||
      (workflow.ownerWorkflowId &&
        this.workflow(workflow.ownerWorkflowId).archived)
    )
      throw new InterlockError('Restore this workflow before starting it');
    const selected = version ?? workflow.latestVersion;
    if (!selected)
      throw new InterlockError('Workflow has no published version');
    const contract = this.publishedContract(id, selected);
    if (!contract)
      throw new InterlockError(
        `Published workflow version ${selected} is unavailable`,
      );
    return contract;
  }

  dependencies(id: string, page?: { offset: number; limit: number }) {
    const workflow = this.workflow(id);
    const version = workflow.latestVersion || null;
    const source = version
      ? this.store.getVersion(id, version)?.definition
      : workflow.draft;
    if (!source)
      throw new InterlockError('Published workflow version not found');
    const steps = source.nodes.filter((step) => step.kind === 'workflow');
    const end = page && page.offset + page.limit;
    const uses = steps.slice(page?.offset, end).map((step) => {
      const [target] = this.store.workflowCatalog({ id: step.workflowId });
      return {
        workflowId: step.workflowId,
        name: target?.name ?? step.workflowId,
        version: target?.latestVersion || null,
        stepId: step.id,
        stepName: step.label,
        pinnedVersion: step.version,
      };
    });
    // The UI reads both lists in full. Paged callers share an offset across
    // directions and need just one extra reverse reference to detect more.
    const usedBy = this.store.workflowCallers(
      id,
      page?.offset,
      page && page.limit + 1,
    );
    if (!page) return { version, uses, usedBy };
    const next = page.offset + page.limit;
    return {
      version,
      uses,
      usedBy: usedBy.slice(0, page.limit),
      nextOffset:
        steps.length > next || usedBy.length > page.limit ? next : null,
    };
  }
}
