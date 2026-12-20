import { z } from 'zod';
import { ownershipPreviewSchema } from '@interlock/core';
import { id, p } from './trpc.js';

const folderName = z.string().trim().min(1).max(60);
const destination = id.extend({ folderId: z.string().min(1).nullable() });

export const workflowLibraryProcedures = {
  list: p
    .input(
      z
        .object({
          ownerWorkflowId: z.string().nullable().optional(),
          folderId: z.string().min(1).nullable().optional(),
          includeArchived: z.boolean().optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) =>
      ctx.engine.store
        .workflows(input?.folderId)
        .filter(
          (w) =>
            (input?.ownerWorkflowId === undefined ||
              (w.ownerWorkflowId ?? null) === input.ownerWorkflowId) &&
            (input?.includeArchived !== false ||
              (!w.archived &&
                (!w.ownerWorkflowId ||
                  !ctx.engine.workflow(w.ownerWorkflowId).archived))),
        )
        .map((workflow) => ctx.engine.describeWorkflow(workflow)),
    ),
  previewOwnership: p.input(ownershipPreviewSchema).query(({ ctx, input }) => {
    const preview = ctx.engine.ownership.preview(input);
    if (input.ownerWorkflowId === null && preview.currentOwnerWorkflowId)
      return { ...preview, release: ctx.engine.library.reusePreview(input.id) };
    return preview;
  }),
  folders: p.query(({ ctx }) => ctx.engine.library.folders()),
  createFolder: p
    .input(z.object({ name: folderName }))
    .mutation(({ ctx, input }) => ctx.engine.library.createFolder(input.name)),
  renameFolder: p
    .input(id.extend({ name: folderName }))
    .mutation(({ ctx, input }) =>
      ctx.engine.library.renameFolder(input.id, input.name),
    ),
  removeFolder: p.input(id).mutation(({ ctx, input }) => {
    ctx.engine.library.removeFolder(input.id);
    return { removed: true, folderId: input.id };
  }),
  moveToFolder: p.input(destination).mutation(({ ctx, input }) => {
    ctx.engine.library.moveToFolder(input.id, input.folderId);
    return { workflowId: input.id, folderId: input.folderId };
  }),
  contract: p
    .input(id.extend({ version: z.number().int().positive().optional() }))
    .query(({ ctx, input }) =>
      ctx.engine.library.contract(input.id, input.version),
    ),
  dependencies: p
    .input(
      id.extend({
        page: z
          .object({
            offset: z.number().int().nonnegative(),
            limit: z.number().int().min(1).max(100),
          })
          .optional(),
      }),
    )
    .query(({ ctx, input }) =>
      ctx.engine.library.dependencies(input.id, input.page),
    ),
  reusePreview: p
    .input(id)
    .query(({ ctx, input }) => ctx.engine.library.reusePreview(input.id)),
  makeReusable: p
    .input(destination.extend({ expectedOwnerWorkflowId: z.string().min(1) }))
    .mutation(({ ctx, input }) =>
      ctx.engine.library.makeReusable(
        input.id,
        input.expectedOwnerWorkflowId,
        input.folderId,
      ),
    ),
};
