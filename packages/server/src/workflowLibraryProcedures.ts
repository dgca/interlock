import { z } from 'zod';
import { id, p } from './trpc.js';

const folderName = z.string().trim().min(1).max(60);
const destination = id.extend({ folderId: z.string().min(1).nullable() });

export const workflowLibraryProcedures = {
  folders: p.query(({ ctx }) => ctx.engine.library.folders()),
  createFolder: p
    .input(z.object({ name: folderName }))
    .mutation(({ ctx, input }) => ctx.engine.library.createFolder(input.name)),
  renameFolder: p
    .input(id.extend({ name: folderName }))
    .mutation(({ ctx, input }) =>
      ctx.engine.library.renameFolder(input.id, input.name),
    ),
  removeFolder: p
    .input(id)
    .mutation(({ ctx, input }) => ctx.engine.library.removeFolder(input.id)),
  moveToFolder: p
    .input(destination)
    .mutation(({ ctx, input }) =>
      ctx.engine.library.moveToFolder(input.id, input.folderId),
    ),
  dependencies: p
    .input(id)
    .query(({ ctx, input }) => ctx.engine.library.dependencies(input.id)),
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
