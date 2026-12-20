import { z } from 'zod';
import { expect, it } from 'vitest';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { blankDefinition, nodeSchema } from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { createApp } from '../packages/server/src/app';
import { appRouter } from '../packages/server/src/router';
let discovery: unknown;

it.each(['http', 'stdio'])(
  'reads proposal outcomes and safely clones or restores drafts over MCP %s',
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
    const client = new Client({ name: 'draft-test', version: '1' }),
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

      const draft = 'manage_workflow_draft',
        status = 'read_workflow_proposals';
      const contract = tools.filter((t) => [draft, status].includes(t.name));
      expect(contract).toHaveLength(2);
      if (discovery) expect(contract).toEqual(discovery);
      else discovery = contract;
      const reject = async (name: string, request: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: { request } });
        expect(result.isError).toBe(true);
      };
      const person = appRouter.createCaller({ engine: e });
      const { id, draftRevision } = e.create('Review', '', blankDefinition());
      e.publish(id);
      await person.proposals.saveSettings({
        workflowId: id,
        settings: { agents: true, otherWorkflows: true },
      });
      const edits = (prompt: string) => [
        { op: 'update_node', id: 'agent', set: { prompt } },
      ];
      const propose = async (title: string) =>
        z.object({ proposalId: z.string() }).parse(
          await call('propose_workflow_change', {
            workflowId: id,
            title,
            rationale: 'Sensitive context',
            edits: edits(title),
          }),
        ).proposalId;
      const proposalId = await propose('First');
      const second = await propose('Second');
      const get = { action: 'get', proposalId };
      expect(await call(status, { request: get })).toMatchObject({
        proposalId,
        status: 'open',
        baseDraftRevision: draftRevision,
      });
      await reject(status, { action: 'approve', proposalId });
      await reject(status, { action: 'list', limit: 51 });
      await person.proposals.decide({
        action: 'approve',
        id: proposalId,
        edits: edits('Edited prompt'),
      });
      const approval = await call(status, { request: get });
      expect(approval).toMatchObject({
        status: 'approved',
        decision: { edited: true, draftRevision: draftRevision + 1 },
      });
      expect(JSON.stringify(approval)).not.toMatch(
        /edits|rationale|simulation|fingerprint|Edited prompt/,
      );
      await person.proposals.decide({
        action: 'reject',
        id: second,
        reason: 'Already addressed',
      });
      expect(
        await call(status, { request: { action: 'get', proposalId: second } }),
      ).toMatchObject({
        status: 'rejected',
        decision: { reason: 'Already addressed' },
      });
      const list = { action: 'list', workflowId: id, limit: 1 };
      expect(await call(status, { request: list })).toMatchObject({
        total: 2,
        nextOffset: 1,
      });
      expect(
        await call(status, { request: { ...list, offset: 1 } }),
      ).toMatchObject({ total: 2, nextOffset: null });
      expect(
        await call(status, { request: { ...list, status: 'approved' } }),
      ).toMatchObject({ total: 1, items: [{ proposalId }] });
      expect(
        await call(status, { request: { ...list, runId: 'unrelated' } }),
      ).toMatchObject({ total: 0, items: [] });

      const restore = {
        action: 'restore_published',
        id,
        draftRevision,
        version: 1,
      };
      await reject(draft, restore);
      await reject(draft, {
        ...restore,
        draftRevision: draftRevision + 1,
        version: 2,
      });
      await reject(draft, { action: 'clone', id });
      await reject(draft, { action: 'clone', id, draftRevision });
      expect(e.store.workflows()).toHaveLength(1);
      const restored = await call(draft, {
        request: { ...restore, draftRevision: draftRevision + 1 },
      });
      expect(restored).toMatchObject({
        id,
        draftMatchesLatest: true,
        latestVersion: 1,
        draftRevision: draftRevision + 2,
      });
      expect(restored).not.toHaveProperty('draft');

      const script = { language: 'javascript' as const, command: 'return 42' };
      const definition = blankDefinition();
      definition.nodes.push(
        nodeSchema.parse({
          id: 'check',
          label: 'Check',
          kind: 'script',
          ...script,
        }),
      );
      const child = e.create('Child', '', definition, id);
      await reject(draft, {
        action: 'clone',
        id,
        draftRevision: e.workflow(id).draftRevision,
      });
      await person.scripts.saveSettings({ mode: 'imports_and_agents' });
      const copy = await call(draft, {
        request: {
          action: 'clone',
          id: child.id,
          draftRevision: child.draftRevision,
        },
      });
      expect(copy).toMatchObject({
        name: 'Child copy',
        ownerWorkflowId: null,
        latestVersion: 0,
      });
      expect(copy).not.toHaveProperty('draft');
      const copyId = z.object({ id: z.string() }).parse(copy).id;
      expect(e.workflow(child.id).ownerWorkflowId).toBe(id);
      expect(e.scriptApprovals.required(child.id, script)).toBeUndefined();
      expect(e.scriptApprovals.required(copyId, script)).toBeDefined();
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
