import { z } from 'zod';
import { expect, it } from 'vitest';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { createApp } from '../packages/server/src/app';
const identified = z.object({ id: z.string() });
let discovery: unknown;

it.each(['http', 'stdio'])(
  'manages folders and releases children directly into folders over MCP %s',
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
    const client = new Client({ name: 'folder-test', version: '1' }),
      transport =
        mode === 'http'
          ? new StreamableHTTPClientTransport(new URL(url + '/mcp'))
          : new StdioClientTransport({
              command: process.execPath,
              args: ['--import', 'tsx', 'packages/mcp/src/index.ts'],
              cwd: process.cwd(),
              env: { ...process.env, INTERLOCK_URL: url },
              stderr: 'pipe',
            });
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args });
      expect(r.isError).not.toBe(true);
      const result: unknown = JSON.parse(
        (r.content as { text: string }[])[0].text,
      );
      expect(r.structuredContent).toEqual(
        Array.isArray(result) ? { items: result } : result,
      );
      return result;
    };
    try {
      await client.connect(transport);
      const tools = (await client.listTools()).tools;
      const management = 'manage_workflow_folders';
      const contract = tools.filter((t) =>
        [
          management,
          'list_workflows',
          'create_workflow',
          'preview_workflow_ownership',
          'set_workflow_owner',
        ].includes(t.name),
      );
      expect(contract).toHaveLength(5);
      if (discovery) expect(contract).toEqual(discovery);
      else discovery = contract;
      const manage = (request: Record<string, unknown>) =>
        call(management, { request });
      const list = (args: Record<string, unknown> = {}) =>
        call('list_workflows', args);
      const reject = async (name: string, args: Record<string, unknown>) => {
        expect((await client.callTool({ name, arguments: args })).isError).toBe(
          true,
        );
      };
      const { id: folderId } = identified.parse(
        await manage({
          action: 'create',
          name: 'Reviews',
        }),
      );
      expect(
        await manage({ action: 'rename', folderId, name: 'Shared' }),
      ).toEqual({ id: folderId, name: 'Shared' });
      expect(await list({ source: 'folders' })).toEqual([
        { id: folderId, name: 'Shared' },
      ]);
      await reject(management, {
        request: { action: 'create', name: 'shared' },
      });
      const parent = await call('create_workflow', {
        name: 'Parent',
        folderId,
      });
      const parentId = identified.parse(parent).id;
      const child = await call('create_workflow', {
        name: 'Child',
        ownerWorkflowId: parentId,
      });
      const childId = identified.parse(child).id;
      expect(await list({ folderId })).toEqual([
        expect.objectContaining({ id: parentId, folderId }),
      ]);
      expect(await list({ folderId: null })).toEqual([]);
      expect(await list()).toHaveLength(2);
      expect(await list({ folderId, includeDraft: true })).toEqual([parent]);
      await reject(management, {
        request: { action: 'move', workflowId: childId, folderId },
      });
      await reject('create_workflow', {
        name: 'Invalid',
        ownerWorkflowId: parentId,
        folderId,
      });
      const release = { id: childId, ownerWorkflowId: null };
      expect(await call('preview_workflow_ownership', release)).toMatchObject({
        currentOwnerWorkflowId: parentId,
        canSetOwner: true,
        release: { pinnedVersions: [], affectedAutomationCount: 0 },
      });
      const change = {
        ...release,
        expectedOwnerWorkflowId: parentId,
        folderId,
      };
      await reject('set_workflow_owner', { ...change, folderId: 'missing' });
      await reject('set_workflow_owner', {
        ...change,
        expectedOwnerWorkflowId: 'stale',
      });
      expect(await call('get_workflow', { id: childId })).toEqual(child);
      expect(await call('set_workflow_owner', change)).toMatchObject({
        applied: true,
        workflow: { id: childId, ownerWorkflowId: null, folderId },
      });
      const move = { action: 'move', workflowId: parentId };
      expect(await manage({ ...move, folderId: null })).toEqual({
        workflowId: parentId,
        folderId: null,
      });
      expect(await list({ folderId: null })).toEqual([
        expect.objectContaining({ id: parentId }),
      ]);
      await manage({ ...move, folderId });
      expect(await list({ folderId })).toHaveLength(2);
      expect(await manage({ action: 'remove', folderId })).toEqual({
        removed: true,
        folderId,
      });
      expect(await list({ source: 'folders' })).toEqual([]);
      expect(await list({ folderId: null })).toHaveLength(2);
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
