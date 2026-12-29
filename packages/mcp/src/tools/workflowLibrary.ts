import { z } from 'zod';
import type { createMcpClient } from '../client.js';
import type { createProfileServer } from './register.js';

const name = z.string().trim().min(1).max(60);
const id = z.string().min(1);

export function registerWorkflowLibraryTools(
  tool: ReturnType<typeof createProfileServer>['tool'],
  client: ReturnType<typeof createMcpClient>,
) {
  tool(
    'list_workflows',
    'Compact summaries include folderId when filed. includeDraft:true returns full records. ownerWorkflowId:null selects library workflows, an ID selects children, omission selects all. source:folders lists folder IDs and names. source:starters lists bundled choices and previews shared prompt reuse or creation. starterId includes board setup. Versions may have gaps.',
    {
      source: z.enum(['library', 'starters', 'folders']).default('library'),
      starterId: z.string().min(1).max(64).optional(),
      includeDraft: z.boolean().default(false),
      ownerWorkflowId: z.string().nullable().optional(),
      folderId: z
        .string()
        .min(1)
        .nullable()
        .optional()
        .describe(
          'Library only. An ID lists that folder, null lists the root. Both exclude children.',
        ),
      includeArchived: z.boolean().default(true),
    },
    async ({ includeDraft, source, starterId, ...input }) => {
      if (source !== 'library' && input.folderId !== undefined)
        throw new Error('folderId only filters library workflows.');
      if (source === 'folders') return client.workflows.folders();
      if (source === 'starters')
        return client.workflows.starters({ starterId });
      const workflows = await client.workflows.list(input);
      return includeDraft
        ? workflows
        : workflows.map(
            ({
              id,
              name,
              description,
              ownerWorkflowId,
              folderId,
              archived,
              latestVersion,
              draftRevision,
              createdAt,
              updatedAt,
              draftMatchesLatest,
            }) => ({
              id,
              name,
              description,
              ownerWorkflowId,
              folderId,
              archived,
              latestVersion,
              draftRevision,
              createdAt,
              updatedAt,
              draftMatchesLatest,
            }),
          );
    },
  );
  tool(
    'get_workflow',
    'draft returns saved content and draftRevision for edits. contract returns workflowId, version and inputSchema for a retained publication (latest by default). Pass its version to start_run. dependencies pages uses (latest publication or draft if unpublished) and usedBy (latest publications) with step pins. Follow nextOffset for both lists, 20 per direction by default.',
    z.strictObject({
      id,
      view: z.enum(['draft', 'contract', 'dependencies']).default('draft'),
      version: z.number().int().positive().optional(),
      offset: z.number().int().nonnegative().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    async ({ id, view, version, offset, limit }) => {
      if (view !== 'contract' && version !== undefined)
        throw new Error('version requires view:"contract".');
      if (view === 'dependencies') {
        const result = await client.workflows.dependencies({
          id,
          page: { offset: offset ?? 0, limit: limit ?? 20 },
        });
        return {
          source: result.version === null ? 'draft' : 'published',
          ...result,
        };
      }
      if (offset !== undefined || limit !== undefined)
        throw new Error('offset and limit require view:"dependencies".');
      if (view === 'contract')
        return client.workflows.contract({ id, version });
      return client.workflows.get({ id });
    },
  );
  tool(
    'manage_workflow_folders',
    'Use list_workflows source:folders for IDs. Names are unique ignoring case. Remove returns workflows to root. Move to folderId:null for root. Release children via set_workflow_owner.',
    {
      request: z.discriminatedUnion('action', [
        z.strictObject({ action: z.literal('create'), name }),
        z.strictObject({ action: z.literal('rename'), folderId: id, name }),
        z.strictObject({ action: z.literal('remove'), folderId: id }),
        z.strictObject({
          action: z.literal('move'),
          workflowId: id,
          folderId: id.nullable(),
        }),
      ]),
    },
    ({ request }) => {
      const workflows = client.workflows;
      switch (request.action) {
        case 'create':
          return workflows.createFolder({ name: request.name });
        case 'rename':
          return workflows.renameFolder({
            id: request.folderId,
            name: request.name,
          });
        case 'remove':
          return workflows.removeFolder({ id: request.folderId });
        case 'move':
          return workflows.moveToFolder({
            id: request.workflowId,
            folderId: request.folderId,
          });
      }
    },
  );
  const source = z.strictObject({
    id,
    draftRevision: z.number().int().positive(),
  });
  tool(
    'manage_workflow_draft',
    'Use current draftRevision. clone creates an independent unpublished copy unless the source owns children. Check before retrying. restore_published discards draft edits for the latest published version, keeping layout.',
    {
      request: z.discriminatedUnion('action', [
        source.extend({ action: z.literal('clone') }),
        source.extend({
          action: z.literal('restore_published'),
          version: z.number().int().positive(),
        }),
      ]),
    },
    async ({ request }) => {
      const { id, draftRevision } = request;
      const workflow =
        request.action === 'clone'
          ? await client.workflows.clone({ id, draftRevision })
          : await client.workflows.restorePublished({
              id,
              draftRevision,
              version: request.version,
            });
      return {
        id: workflow.id,
        name: workflow.name,
        ownerWorkflowId: workflow.ownerWorkflowId,
        folderId: workflow.folderId,
        draftRevision: workflow.draftRevision,
        latestVersion: workflow.latestVersion,
        draftMatchesLatest: workflow.draftMatchesLatest,
      };
    },
  );
}
