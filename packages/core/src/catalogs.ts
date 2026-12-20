import { z } from 'zod';
import type { Workflow } from './index.js';
import type { SavedPrompt } from './prompts.js';

export const workflowCatalogQuerySchema = z
  .object({
    id: z.string().min(1).optional(),
    boardId: z.string().min(1).optional(),
    ownerWorkflowId: z.string().min(1).optional(),
    includeDraftState: z.boolean().optional(),
  })
  .strict();

export type WorkflowCatalogQuery = z.infer<typeof workflowCatalogQuerySchema>;

export type WorkflowCatalogEntry = Pick<
  Workflow,
  | 'id'
  | 'name'
  | 'description'
  | 'archived'
  | 'folderId'
  | 'boardId'
  | 'ownerWorkflowId'
  | 'latestVersion'
  | 'latestPublishedBy'
> & {
  nodeCount: number;
  stepCount: number;
  /** Omitted for selectors. Null when no latest definition is retained. */
  draftMatchesLatest?: boolean | null;
};

export function workflowCatalogEntry(
  workflow: Workflow & { draftMatchesLatest?: boolean | null },
): WorkflowCatalogEntry {
  const {
    id,
    name,
    description,
    archived,
    folderId,
    boardId,
    ownerWorkflowId,
    latestVersion,
    latestPublishedBy,
    draftMatchesLatest,
    draft,
  } = workflow;
  return {
    id,
    name,
    description,
    archived,
    ...(folderId ? { folderId } : {}),
    boardId,
    ownerWorkflowId: ownerWorkflowId ?? null,
    latestVersion,
    ...(latestPublishedBy ? { latestPublishedBy } : {}),
    ...(draftMatchesLatest !== undefined ? { draftMatchesLatest } : {}),
    nodeCount: draft.nodes.length,
    stepCount: draft.nodes.filter(
      ({ kind }) => kind !== 'entry' && kind !== 'exit',
    ).length,
  };
}

export type PromptCatalogEntry = Omit<SavedPrompt, 'content'>;

export function promptCatalogEntry({
  id,
  name,
  description,
  revision,
  createdAt,
  updatedAt,
}: SavedPrompt): PromptCatalogEntry {
  return { id, name, description, revision, createdAt, updatedAt };
}
