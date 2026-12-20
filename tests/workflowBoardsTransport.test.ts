import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { blankDefinition, nodeSchema } from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../packages/server/src/app';

let discovery: unknown;
const revisioned = z.object({ id: z.string(), revision: z.number() });
const pageOfItems = z.object({ items: z.array(z.unknown()) });

it.each(['http', 'stdio'])(
  'discovers and manages workflow boards through MCP %s',
  async (mode) => {
    const engine = new Engine(new Store(':memory:'), process.cwd());
    const server = serve({
      fetch: createApp(engine).fetch,
      hostname: '127.0.0.1',
      port: 0,
    });
    await new Promise<void>((resolve) =>
      server.listening ? resolve() : server.once('listening', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No listener');
    const url = `http://127.0.0.1:${address.port}`;
    const client = new Client({ name: 'workflow-boards-test', version: '1' });
    const readTool = 'read_workflow_boards';
    const manageTool = 'manage_workflow_boards';
    try {
      await client.connect(
        mode === 'http'
          ? new StreamableHTTPClientTransport(new URL(`${url}/mcp`))
          : new StdioClientTransport({
              command: process.execPath,
              args: ['--import', 'tsx', 'packages/mcp/src/index.ts'],
              cwd: process.cwd(),
              env: { ...process.env, INTERLOCK_URL: url } as Record<
                string,
                string
              >,
              stderr: 'pipe',
            }),
      );

      const { tools } = await client.listTools();
      const contract = tools.filter(
        ({ name }) => name === readTool || name === manageTool,
      );
      if (discovery) expect(contract).toEqual(discovery);
      else discovery = contract;
      const readSchema = JSON.stringify(
        tools.find((tool) => tool.name === readTool)?.inputSchema,
      );
      const manageSchema = JSON.stringify(
        tools.find((tool) => tool.name === manageTool)?.inputSchema,
      );
      for (const field of [
        'list',
        'types',
        'type',
        'settings',
        'get',
        'column',
        'workflowId',
        'status',
        'offset',
        'limit',
      ])
        expect(readSchema).toContain(`"${field}"`);
      for (const field of [
        'save',
        'save_type',
        'delete_type',
        'typeId',
        'scope',
        'stageMap',
        'fieldPaths',
        'assign',
        'expectedRevision',
        'expectedBoards',
        'expectedBoardId',
      ])
        expect(manageSchema).toContain(`"${field}"`);
      const typeUri = 'interlock://schemas/board-type';
      expect(manageSchema).toContain(typeUri);
      expect(manageSchema).not.toContain('"lanes"');
      const resource = await client.readResource({ uri: typeUri });
      expect((resource.contents[0] as { text: string }).text).toContain(
        '"lanes"',
      );
      expect(
        tools.find((tool) => tool.name === 'workflow_requests')?.description,
      ).toContain(readTool);

      const call = async (
        name: string,
        request: Record<string, unknown>,
        error?: string,
      ) => {
        const result = await client.callTool({
          name,
          arguments: { request },
        });
        const [{ text }] = result.content as { text: string }[];
        if (error) {
          expect(result.isError).toBe(true);
          expect(text).toContain(error);
          return;
        }
        expect(result.isError).not.toBe(true);
        const data = JSON.parse(text);
        expect(result.structuredContent).toEqual(
          Array.isArray(data) ? { items: data } : data,
        );
        return data;
      };

      expect(await call(readTool, { action: 'list' })).toEqual({
        items: [],
        total: 0,
        nextOffset: null,
      });
      const board = await call(manageTool, {
        action: 'save',
        name: 'Delivery',
        columns: [{ name: 'Review' }, { name: 'Build' }],
        workflowIds: [],
      });
      const [review, build] = board.columns;
      const other = await call(manageTool, {
        action: 'save',
        name: 'Other',
        columns: [],
        workflowIds: [],
      });
      expect(await call(readTool, { action: 'list', limit: 1 })).toMatchObject({
        total: 2,
        nextOffset: 1,
        items: [{ id: board.id }],
      });
      expect(await call(readTool, { action: 'list', offset: 1 })).toEqual({
        total: 2,
        nextOffset: null,
        items: [
          { id: other.id, name: 'Other', workflowCount: 0, attentionCount: 0 },
        ],
      });

      const definition = blankDefinition();
      definition.nodes[1] = nodeSchema.parse({
        id: 'agent',
        kind: 'input',
        label: 'Review plan',
        boardColumnId: review.id,
        humanInput: {
          question: 'Can work begin?',
          answer: { kind: 'text' },
        },
      });
      const workflow = engine.create('Delivery workflow', '', definition);
      engine.publish(workflow.id);
      expect(
        await call(manageTool, {
          action: 'assign',
          workflowId: workflow.id,
          boardId: other.id,
          expectedBoardId: null,
        }),
      ).toEqual({ workflowId: workflow.id, boardId: other.id });
      await call(
        manageTool,
        {
          action: 'assign',
          workflowId: workflow.id,
          boardId: board.id,
          expectedBoardId: null,
        },
        'Workflow board changed',
      );

      const settings = await call(readTool, {
        action: 'settings',
        id: board.id,
      });
      expect(settings).toMatchObject({
        ...board,
        workflowIds: [],
        protectedColumnIds: [review.id],
      });
      const update = {
        action: 'save',
        id: board.id,
        expectedRevision: settings.revision,
        name: 'Delivery',
        columns: [build, { ...review, name: 'Plan review' }],
        workflowIds: [workflow.id],
        expectedBoards: { [workflow.id]: other.id },
      };
      await call(
        manageTool,
        { ...update, expectedBoards: { [workflow.id]: null } },
        'changed',
      );
      const saved = await call(manageTool, update);
      expect(saved).toMatchObject({
        id: board.id,
        revision: board.revision + 1,
        columns: update.columns,
      });
      await call(manageTool, update, 'Board settings changed');
      await call(
        manageTool,
        {
          action: 'save',
          id: revisioned.parse(saved).id,
          expectedRevision: revisioned.parse(saved).revision,
          name: 'Delivery',
        },
        'Invalid',
      );
      await call(
        manageTool,
        { ...update, expectedRevision: saved.revision, columns: [build] },
        'Columns still used',
      );
      expect(
        await call(readTool, { action: 'settings', id: other.id }),
      ).toMatchObject({ revision: other.revision + 2, workflowIds: [] });

      const unrelatedDefinition = blankDefinition();
      unrelatedDefinition.nodes.splice(1, 1);
      unrelatedDefinition.edges = [
        { id: 'finish', source: 'entry', target: 'exit', port: 'default' },
      ];
      const unrelated = engine.create('Unrelated', '', unrelatedDefinition);
      engine.publish(unrelated.id);
      for (let index = 0; index < 100; index++) engine.start(unrelated.id, {});
      engine.start(workflow.id, {});
      const run = engine.start(workflow.id, {});
      const cardQuery = {
        action: 'get',
        id: board.id,
        column: review.id,
        status: 'attention',
        limit: 1,
      };
      const page = await call(readTool, cardQuery);
      expect(page).toMatchObject({
        attentionCount: 2,
        columns: [
          { id: build.id, total: 0, cards: [] },
          { id: review.id, total: 2, cards: [{ attentionCount: 1 }] },
        ],
      });
      const nextPage = await call(readTool, { ...cardQuery, offset: 1 });
      expect(nextPage.columns[1].cards).toHaveLength(1);
      const cards = [page.columns[1].cards[0], nextPage.columns[1].cards[0]];
      const target = cards.find((card) => card.runId === run.run.id).request;
      expect(
        await call('workflow_requests', { action: 'list', boardId: board.id }),
      ).toMatchObject({ total: 2 });
      expect(
        JSON.stringify(
          await call('workflow_requests', { action: 'get', target }),
        ),
      ).toContain('Can work begin?');
      expect(
        await call(readTool, { ...cardQuery, workflowId: unrelated.id }),
      ).toMatchObject({ attentionCount: 0 });

      expect(
        await call(manageTool, {
          action: 'assign',
          workflowId: workflow.id,
          boardId: null,
          expectedBoardId: board.id,
        }),
      ).toEqual({ workflowId: workflow.id, boardId: null });
      expect(await call(readTool, cardQuery)).toMatchObject({
        attentionCount: 0,
      });

      const presets: unknown = await call(readTool, {
        action: 'types',
        limit: 1,
      });
      expect(presets).toMatchObject({
        nextOffset: 1,
        total: 3,
        items: [{ revision: 0, boardCount: 0 }],
      });
      expect(pageOfItems.parse(presets).items[0]).not.toHaveProperty('lanes');
      expect(
        await call(readTool, { action: 'type', id: 'coding' }),
      ).toMatchObject({ revision: 0 });

      const lane = { id: 'review', name: 'Review' };
      const type = {
        name: 'Review',
        lanes: [lane],
        fields: [{ id: 'result', label: 'Result', source: 'workflow' }],
      };
      await call(
        manageTool,
        { action: 'save_type', type: { ...type, lanes: [lane, lane] } },
        'Lane IDs must be unique',
      );
      const created = revisioned.parse(
        await call(manageTool, { action: 'save_type', type }),
      );
      const id = created.id;
      const editType = {
        action: 'save_type',
        id,
        expectedRevision: created.revision,
        type: { ...type, name: 'Plan review' },
      };
      const edited = revisioned.parse(await call(manageTool, editType));
      await call(manageTool, editType, 'Board type changed');
      expect(await call(readTool, { action: 'type', id })).toMatchObject({
        ...editType.type,
        revision: edited.revision,
      });

      const typedSettings = {
        name: 'Reviews',
        typeId: id,
        scope: { workflowIds: [workflow.id] },
        fieldPaths: { [workflow.id]: { result: 'node.agent.result' } },
        stageMap: { [workflow.id]: { plan: 'review' } },
      };
      const typed = revisioned.parse(
        await call(manageTool, {
          action: 'save',
          ...typedSettings,
        }),
      );
      expect(
        await call(readTool, { action: 'settings', id: typed.id }),
      ).toMatchObject(typedSettings);
      expect(
        await call(readTool, { action: 'types', offset: 3 }),
      ).toMatchObject({ items: [{ id, boardCount: 1 }] });
      expect(
        pageOfItems.parse(await call(readTool, { action: 'list' })).items,
      ).toContainEqual(expect.objectContaining({ id: typed.id, typeId: id }));
      const removeType = {
        action: 'delete_type',
        id,
        expectedRevision: edited.revision,
      };
      await call(manageTool, removeType, 'Boards still use');
      const switchType = {
        action: 'save',
        id: typed.id,
        expectedRevision: typed.revision,
        name: typedSettings.name,
        typeId: 'coding',
      };
      await call(manageTool, switchType);
      await call(manageTool, switchType, 'Board settings changed');
      await call(
        manageTool,
        { ...removeType, expectedRevision: created.revision },
        'Board type changed',
      );
      expect(await call(manageTool, removeType)).toEqual({ id, deleted: true });
      await call(readTool, { action: 'type', id }, 'Board type not found');
    } finally {
      await client.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      engine.stop();
      engine.store.close();
    }
  },
);
