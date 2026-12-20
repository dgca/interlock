import { z } from 'zod';
import {
  boardMembershipSchema,
  boardQuerySchema,
  columnBoardSchema,
  saveBoardSchema,
  saveBoardTypeSchema,
} from '@interlock/core';
import type { createMcpClient } from '../client.js';
import type { createProfileServer } from './register.js';
import { sharedBoardTypeSchema } from './schemas.js';

function withoutAction<T extends { action: string }>(
  request: T,
): Omit<T, 'action'> {
  const { action, ...rest } = request;
  void action;
  return rest;
}

const page = boardQuerySchema.pick({ offset: true, limit: true });
const byId = boardQuerySchema.pick({ id: true });
const typeReads = [
  page.extend({ action: z.literal('types') }),
  byId.extend({ action: z.literal('type') }),
];

// Keep the original column save's required arrays. Omitting either on an
// update must never clear columns or unassign workflows through API defaults.
const typedBoard = saveBoardSchema
  .innerType()
  .omit({ columns: true, workflowIds: true, expectedBoards: true })
  .required({ typeId: true });

function summaries<T, U>(
  items: T[],
  { offset, limit }: { offset: number; limit: number },
  summarize: (item: T) => U,
) {
  return {
    items: items.slice(offset, offset + limit).map(summarize),
    total: items.length,
    nextOffset: offset + limit < items.length ? offset + limit : null,
  };
}

export function registerBoardTools(
  tool: ReturnType<typeof createProfileServer>['tool'],
  client: ReturnType<typeof createMcpClient>,
  boardTypes: boolean,
) {
  tool(
    'read_workflow_boards',
    'list pages board summaries. Typed workflowCount counts explicit IDs only. Check settings for scope and revision even when zero. get pages a column (including queued or unstaged). view shows lanes for a board id or a workflowId alone. Pass card.request to workflow_requests get.' +
      (boardTypes
        ? ' types pages saved types and presets. type reads one by id.'
        : ''),
    {
      request: z.discriminatedUnion('action', [
        page.extend({ action: z.literal('list') }),
        byId.extend({ action: z.literal('settings') }),
        boardQuerySchema.extend({
          action: z.literal('get'),
          column: boardQuerySchema.shape.id,
        }),
        z
          .object({
            action: z.literal('view'),
            id: z.string().optional(),
            workflowId: z.string().optional(),
            lane: z.string().optional(),
            offset: z.number().int().min(0).default(0),
            limit: z.number().int().min(1).max(100).default(10),
          })
          .strict(),
        ...(boardTypes ? typeReads : []),
      ]),
    },
    async ({ request }) => {
      if (request.action === 'types') {
        const types = await client.boardTypes.list({ builtIn: true });
        return summaries(
          types,
          request,
          ({ id, name, revision, boardCount }) => ({
            id,
            name,
            revision,
            boardCount,
          }),
        );
      }
      if (request.action === 'type')
        return client.boardTypes.get({ id: request.id });
      if (request.action === 'list') {
        const boards = await client.boards.list();
        return summaries(
          boards,
          request,
          ({ id, name, typeId, workflowIds, attentionCount }) => ({
            id,
            name,
            ...(typeId && { typeId }),
            workflowCount: workflowIds.length,
            attentionCount,
          }),
        );
      }
      if (request.action === 'settings')
        return client.boards.settings({ id: request.id });
      if (request.action === 'view')
        return client.boards.view(withoutAction(request));
      return client.boards.get(withoutAction(request));
    },
  );
  tool(
    'manage_workflow_boards',
    'save replaces columns and workflowIds (keep column IDs, guard moves with expectedBoards) or typeId and optional scope, stageMap and fieldPaths. Omitted scope includes all workflows. assign moves a workflow between column boards (null unassigns), clearing imported mappings. save_type replaces rules for all boards using the type. For updates use id and expectedRevision from settings or type (preset revision 0). Omit both to create and check the list before retrying. delete_type removes an unused saved type.',
    {
      request: z.union([
        columnBoardSchema.extend({ action: z.literal('save') }),
        typedBoard.extend({ action: z.literal('save') }),
        boardMembershipSchema.extend({ action: z.literal('assign') }),
        saveBoardTypeSchema.extend({
          action: z.literal('save_type'),
          type: sharedBoardTypeSchema,
        }),
        byId.extend({
          action: z.literal('delete_type'),
          expectedRevision: z.number().int().positive(),
        }),
      ]),
    },
    async ({ request }) => {
      if (request.action === 'save')
        return client.boards.save(withoutAction(request));
      if (request.action === 'save_type') {
        const { id, name, revision } = await client.boardTypes.save(
          withoutAction(request),
        );
        return { id, name, revision };
      }
      if (request.action === 'delete_type')
        return client.boardTypes.delete(withoutAction(request));
      const workflow = await client.boards.assign(withoutAction(request));
      return { workflowId: workflow.id, boardId: workflow.boardId ?? null };
    },
  );
}
