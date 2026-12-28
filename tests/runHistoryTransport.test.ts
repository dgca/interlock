import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile, execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { promisify } from 'node:util';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Store } from '@interlock/storage';
import { Engine } from '@interlock/runtime';
import { blankDefinition } from '@interlock/core';
import { createApp } from '../packages/server/src/app';
import { runCommand } from '../packages/cli/src/commands';

it.each(['http', 'stdio'])(
  'previews and removes reviewed history through MCP %s, CLI and shared API without changing tool defaults',
  async (mode) => {
    const directory = realpathSync(
      mkdtempSync(join(tmpdir(), 'interlock-history-mcp-')),
    );
    const helper = join(directory, 'helper');
    const store = new Store(join(directory, 'engine.db')),
      engine = new Engine(store, process.cwd());
    vi.spyOn(engine.folders, 'executable').mockReturnValue(helper);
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
    const client = new Client({ name: 'history-test', version: '1' });
    const transport =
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
          });
    const prior = process.env.INTERLOCK_URL;
    try {
      await client.connect(transport);
      const tools = (await client.listTools()).tools;
      const tool = tools.find((entry) => entry.name === 'manage_run_history')!;
      const discovered = JSON.stringify(tool);
      console.log(
        `${mode}: manage_run_history definition ${Buffer.byteLength(discovered)} B, ${tools.length} tools total`,
      );
      for (const field of [
        'folder_settings',
        'configure_folders',
        'acknowledgeDeletion',
        'folder_status',
        'preserve',
        'settings',
        'configure',
        'status',
        'expectedRevision',
        'maxAgeDays',
        'maxCompletedRuns',
        'preview',
        'delete',
        'rootRunIds',
        'before',
        'workflowId',
        'offset',
        'limit',
        'confirmation',
        'acknowledgeHistoryLoss',
      ])
        expect(discovered).toContain(field);
      for (const name of ['list_work', 'claim_work', 'renew_claim']) {
        const entry = tools.find((candidate) => candidate.name === name);
        expect(entry?.description).toContain('engine host');
        expect(JSON.stringify(entry?.outputSchema)).toContain('"runFolder"');
        expect(JSON.stringify(entry?.outputSchema)).toContain('"engine-host"');
      }
      type Preview = ReturnType<typeof engine.history.preview>;
      type Removal = ReturnType<typeof engine.history.delete>;
      type Assignment = ReturnType<typeof engine.claim>;
      const call = async <T = unknown>(
        name: string,
        input: Record<string, unknown>,
      ): Promise<T> => {
        const result = await client.callTool({ name, arguments: input });
        expect(result.isError).not.toBe(true);
        const data: unknown = JSON.parse(
          (result.content as { text: string }[])[0].text,
        );
        expect(result.structuredContent).toEqual(
          Array.isArray(data) ? { items: data } : data,
        );
        return data as T;
      };
      const folders: unknown = await call('manage_run_history', {
        request: { action: 'folder_settings' },
      });
      expect(folders).toMatchObject({
        days: null,
        revision: 0,
        available: false,
      });
      expect(
        (
          await client.callTool({
            name: 'manage_run_history',
            arguments: {
              request: {
                action: 'configure_folders',
                expectedRevision: 0,
                days: 7,
                acknowledgeDeletion: true,
              },
            },
          })
        ).isError,
      ).toBe(true);
      expect(
        await call('manage_run_history', {
          request: { action: 'folder_status' },
        }),
      ).toEqual(folders);
      execFileSync('cc', [
        '-O2',
        'packages/runtime/native/run-fs.c',
        '-o',
        helper,
      ]);
      const folderPolicy = await call('manage_run_history', {
        request: {
          action: 'configure_folders',
          days: 7,
          acknowledgeDeletion: true,
          expectedRevision: 0,
        },
      });
      expect(folderPolicy).toMatchObject({
        days: 7,
        revision: 1,
        available: true,
        suspended: false,
      });
      expect(
        await call('manage_run_history', {
          request: { action: 'folder_status' },
        }),
      ).toEqual(folderPolicy);
      const settings = await call('manage_run_history', {
        request: { action: 'settings' },
      });
      expect(settings).toMatchObject({
        revision: 0,
        policy: null,
        effectivePolicy: null,
      });
      const configured = await call('manage_run_history', {
        request: {
          action: 'configure',
          expectedRevision: 0,
          policy: { maxAgeDays: 30 },
        },
      });
      expect(configured).toMatchObject({
        revision: 1,
        policy: { maxAgeDays: 30 },
      });
      const stale = await client.callTool({
        name: 'manage_run_history',
        arguments: {
          request: { action: 'configure', expectedRevision: 0, policy: null },
        },
      });
      expect(stale.isError).toBe(true);
      const status = await call('manage_run_history', {
        request: { action: 'status' },
      });
      expect(status).toMatchObject({
        batchLimit: 100,
        intervalMs: 3600000,
        lastError: null,
      });
      expect(Buffer.byteLength(JSON.stringify(status))).toBeLessThan(1500);
      const workflow = engine.create(
        'History transport',
        '',
        blankDefinition(),
      );
      engine.publish(workflow.id);
      const started = await call<{
        runId: string;
        nextWork: { items: { id: string }[] };
      }>('start_run', {
        workflowId: workflow.id,
        input: { private: 'PRIVATE_VALUE' },
        requestId: `history-${mode}`,
      });
      expect(started).toHaveProperty('runId');
      const expected = {
        state: 'available',
        scope: 'engine-host',
        runId: started.runId,
        path: join(directory, 'runs', started.runId),
      };
      const details = await call<ReturnType<typeof engine.inspect>>('get_run', {
        id: started.runId,
      });
      expect(details.runFolder).toMatchObject(expected);
      const full = await call<Assignment[]>('list_work', {
        runId: started.runId,
        fields: 'full',
      });
      expect(full[0].runFolder).toEqual(details.runFolder);
      expect(
        JSON.stringify(await call('list_work', { runId: started.runId })),
      ).not.toContain(directory);
      console.log(
        mode,
        'runFolder bytes',
        Buffer.byteLength(JSON.stringify(details.runFolder)),
      );
      const claimed = await call<Assignment>('claim_work', {
        workId: started.nextWork.items[0].id,
        workerId: 'history',
      });
      expect(claimed.runFolder).toEqual(details.runFolder);
      const legacy = engine.store.get<Assignment>('work', claimed.id)!;
      Reflect.deleteProperty(legacy, 'claimLeaseSeconds');
      engine.store.put('work', legacy);
      expect(
        (
          await call<Assignment>('renew_claim', {
            workId: claimed.id,
            token: claimed.token,
          })
        ).runFolder,
      ).toEqual(details.runFolder);
      expect(
        JSON.stringify(await call('get_run', { id: started.runId })),
      ).not.toContain(claimed.token);
      const submission = {
        workId: claimed.id,
        token: claimed.token,
        output: null,
      };
      const summary = await call('submit_result', submission);
      expect(summary).not.toHaveProperty('runFolder');
      const submissionReplay = await call('submit_result', {
        ...submission,
        detail: 'full',
      });
      expect(submissionReplay).toMatchObject({
        run: { id: started.runId, status: 'completed' },
        runFolder: details.runFolder,
      });
      expect(JSON.stringify(submissionReplay)).not.toContain(claimed.token);
      const preview = await call<Preview>('manage_run_history', {
        request: { action: 'preview', workflowId: workflow.id },
      });
      expect(preview).toMatchObject({ total: 1, offset: 0, nextOffset: null });
      expect(preview.items[0]).toMatchObject({
        rootRunId: started.runId,
        canDelete: true,
        runCount: 1,
      });
      expect(JSON.stringify(preview)).not.toContain('PRIVATE_VALUE');
      expect(JSON.stringify(preview)).not.toContain(claimed.token);
      const deletion = {
        action: 'delete',
        roots: [
          { runId: started.runId, confirmation: preview.items[0].confirmation },
        ],
        acknowledgeHistoryLoss: true,
      };
      const invalid = await client.callTool({
        name: 'manage_run_history',
        arguments: { request: { ...deletion, acknowledgeHistoryLoss: false } },
      });
      expect(invalid.isError).toBe(true);
      expect(engine.run(started.runId).status).toBe('completed');
      process.env.INTERLOCK_URL = url;
      expect(
        await runCommand([
          'run-history',
          JSON.stringify({ action: 'settings' }),
        ]),
      ).toMatchObject({ revision: 1 });
      expect(
        await runCommand([
          'run-history',
          JSON.stringify({
            action: 'configure',
            workflowId: workflow.id,
            expectedRevision: 0,
            policy: null,
          }),
        ]),
      ).toMatchObject({ inherited: false, effectivePolicy: null });
      expect(
        await runCommand(['run-history', JSON.stringify({ action: 'status' })]),
      ).toMatchObject({ batchLimit: 100 });
      const viaCli = (await runCommand([
        'run-history',
        JSON.stringify({ action: 'preview', rootRunIds: [started.runId] }),
      ])) as typeof preview;
      expect(viaCli.items[0].confirmation).toBe(preview.items[0].confirmation);
      const cliProcess = await promisify(execFile)(
        process.execPath,
        [
          '--import',
          'tsx',
          'packages/cli/src/bin.ts',
          'run-history',
          JSON.stringify({ action: 'preview', rootRunIds: [started.runId] }),
        ],
        { cwd: process.cwd(), env: { ...process.env, INTERLOCK_URL: url } },
      );
      expect(
        (JSON.parse(cliProcess.stdout) as Preview).items[0].confirmation,
      ).toBe(preview.items[0].confirmation);
      const removed =
        mode === 'http'
          ? await call<Removal>('manage_run_history', { request: deletion })
          : ((await runCommand([
              'run-history',
              JSON.stringify(deletion),
            ])) as Removal);
      expect(removed).toMatchObject({
        deletedRoots: 1,
        deletedRuns: 1,
        retainedStartReceipts: 1,
      });
      expect(removed.removedDocumentBytes).toBe(preview.items[0].documentBytes);
      expect(store.work()).toEqual([]);
      const missing = await client.callTool({
        name: 'get_run_briefing',
        arguments: { id: started.runId },
      });
      expect(missing.isError).toBe(true);
      const replay = await client.callTool({
        name: 'start_run',
        arguments: {
          workflowId: workflow.id,
          input: { private: 'PRIVATE_VALUE' },
          requestId: `history-${mode}`,
        },
      });
      expect(replay.isError).toBe(true);
      expect(engine.workflow(workflow.id).latestVersion).toBe(1);
      expect(
        (
          await call<Preview>('manage_run_history', {
            request: { action: 'preview' },
          })
        ).items,
      ).toEqual([]);
      // A crash left an intent even though the history was already pruned.
      const record = store.get<{ id: string; generation: string }>(
        'runFolders',
        started.runId,
      )!;
      store.put('runFolders', { ...record, state: 'removing' });
      store.put('removingRunFolders', { id: started.runId });
      const paused = await runCommand([
        'run-history',
        JSON.stringify({
          action: 'configure_folders',
          days: null,
          expectedRevision: 1,
        }),
      ]);
      const preserve = { runId: started.runId, generation: record.generation };
      expect(paused).toMatchObject({ pending: preserve });
      expect(
        await call('manage_run_history', {
          request: {
            action: 'configure_folders',
            days: null,
            expectedRevision: 2,
            preserve,
          },
        }),
      ).toMatchObject({ pending: null, revision: 3 });
      expect(store.get('runFolders', started.runId)).toBeUndefined();
    } finally {
      if (prior === undefined) delete process.env.INTERLOCK_URL;
      else process.env.INTERLOCK_URL = prior;
      await client.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      engine.stop();
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
