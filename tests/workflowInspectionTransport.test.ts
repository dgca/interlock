import { blankDefinition, nodeSchema } from '@interlock/core';
import { expect, it } from 'vitest';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { createApp } from '../packages/server/src/app';
let discovery: unknown;

it.each(['http', 'stdio'])(
  'inspects published inputs and step pins via the operate profile over MCP %s',
  async (mode) => {
    const e = new Engine(new Store(':memory:'), process.cwd()),
      server = serve({
        fetch: createApp(e).fetch,
        hostname: '127.0.0.1',
        port: 0,
      });
    await new Promise<void>((r) =>
      server.listening ? r() : server.once('listening', r),
    );
    const a = server.address();
    if (!a || typeof a === 'string') throw Error('No listener');
    const url = `http://127.0.0.1:${a.port}`;
    const client = new Client({ name: 'inspection-test', version: '1' }),
      transport =
        mode === 'http'
          ? new StreamableHTTPClientTransport(new URL(url + '/mcp/operate'))
          : new StdioClientTransport({
              command: process.execPath,
              args: ['--import', 'tsx', 'packages/mcp/src/index.ts'],
              cwd: process.cwd(),
              env: {
                ...process.env,
                INTERLOCK_URL: url,
                INTERLOCK_MCP_PROFILE: 'operate',
              },
              stderr: 'pipe',
            });

    const get = (args: Record<string, unknown>) =>
      client.callTool({ name: 'get_workflow', arguments: args });
    try {
      await client.connect(transport);
      const tool = (await client.listTools()).tools.find(
        (t) => t.name === 'get_workflow',
      );
      expect(tool?.inputSchema.properties).toMatchObject({
        view: { enum: ['draft', 'contract', 'dependencies'], default: 'draft' },
      });
      if (discovery) expect(tool).toEqual(discovery);
      else discovery = tool;

      const draft = (key: string) => ({
        ...blankDefinition(),
        inputSchema: {
          type: 'object',
          properties: { [key]: { type: 'string' } },
          required: [key],
        },
      });
      const { id, draftRevision } = e.create(
        'Check ticket',
        '',
        draft('ticket'),
      );
      const contract = { id, view: 'contract' };
      expect((await get(contract)).isError).toBe(true);
      e.publish(id);
      e.update(id, { draft: draft('other'), draftRevision });
      expect((await get({ id })).structuredContent).toMatchObject({
        draft: { inputSchema: draft('other').inputSchema },
      });
      const first = {
        workflowId: id,
        version: 1,
        inputSchema: draft('ticket').inputSchema,
      };
      expect((await get(contract)).structuredContent).toEqual(first);
      e.publish(id);
      expect((await get(contract)).structuredContent).toEqual({
        ...first,
        version: 2,
        inputSchema: draft('other').inputSchema,
      });
      expect(
        (await get({ ...contract, version: 1 })).structuredContent,
      ).toEqual(first);
      const started = await client.callTool({
        name: 'start_run',
        arguments: { workflowId: id, version: 1, input: { ticket: 'abc' } },
      });
      expect(started.isError).not.toBe(true);
      for (const args of [
        { id, version: 1 },
        { ...contract, version: 3 },
        { ...contract, offset: 1 },
        { id, view: 'dependencies', limit: 101 },
      ])
        expect((await get(args)).isError).toBe(true);
      e.update(id, { archived: true });
      expect((await get(contract)).isError).toBe(true);

      const target = e.create('Reusable');
      e.publish(target.id);
      e.publish(target.id);
      for (const version of [1, 2]) {
        const def = blankDefinition();
        def.nodes[1] = nodeSchema.parse({
          kind: 'workflow',
          id: 'agent',
          label: 'Review',
          workflowId: target.id,
          version,
        });
        const parent = e.create('Caller ' + version, '', def);
        const query = { id: parent.id, view: 'dependencies' };
        const uses = [
          {
            workflowId: target.id,
            name: 'Reusable',
            stepId: 'agent',
            stepName: 'Review',
            version: 2,
            pinnedVersion: version,
          },
        ];
        expect((await get(query)).structuredContent).toEqual({
          source: 'draft',
          version: null,
          uses,
          usedBy: [],
          nextOffset: null,
        });
        e.publish(parent.id);
        e.update(parent.id, {
          draft: blankDefinition(),
          draftRevision: parent.draftRevision,
        });
        expect((await get(query)).structuredContent).toEqual({
          source: 'published',
          version: 1,
          uses,
          usedBy: [],
          nextOffset: null,
        });
      }
      const query = { id: target.id, view: 'dependencies', limit: 1 };
      const page = (await get(query)).structuredContent;
      expect(page).toMatchObject({
        version: 2,
        nextOffset: 1,
        usedBy: [{ version: 1, pinnedVersion: 1 }],
      });
      expect(
        (await get({ ...query, offset: 1 })).structuredContent,
      ).toMatchObject({
        nextOffset: null,
        usedBy: [{ version: 1, pinnedVersion: 2 }],
      });
    } finally {
      await client.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        if ('closeAllConnections' in server) server.closeAllConnections();
      });
      e.stop();
      e.store.close();
    }
  },
);
