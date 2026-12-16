import { expect, it } from 'vitest';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Store } from '@interlock/storage';
import { Engine } from '@interlock/runtime';
import {
  assertContract,
  cancelSummarySchema,
  failureSummarySchema,
  nextCallSchema,
  retrySummarySchema,
  type Json,
} from '@interlock/core';
import { createApp } from '../packages/server/src/app';
import { batchDefinition } from './fixtures/batch';
import { listToolsWithSharedSchemas } from './fixtures/mcpDiscovery';

interface WorkItem {
  id: string;
  runId: string;
}

interface SummaryPayload {
  ok: true;
  runId: string;
  runStatus: string;
  cursor: string;
  next: string;
  nextCall: { tool: string; arguments: Record<string, unknown> } | null;
  nextWork: { items: WorkItem[]; total: number; truncated: boolean };
  retriedStep?: {
    runId: string;
    nodeId: string;
    label?: string;
    kind?: string;
    previousExecutionId?: string;
  };
  workId?: string;
  workRunId?: string;
  scope?: 'run' | 'chain';
}

interface FullInspection {
  run: { id: string; status: string };
  descendants: unknown[];
  definition: Record<string, unknown> | null;
}

let discoveredContracts: unknown;

it.each(['http', 'stdio'])(
  'bounds retry_run, cancel_run, and fail_work over MCP %s on multi-descendant run trees',
  async (mode) => {
    const store = new Store(':memory:');
    const engine = new Engine(store, process.cwd());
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
    const client = new Client({ name: 'bounded-mutations', version: '1' });
    const transport =
      mode === 'http'
        ? new StreamableHTTPClientTransport(new URL(`${url}/mcp`))
        : new StdioClientTransport({
            command: process.execPath,
            args: ['--import', 'tsx', 'packages/mcp/src/index.ts'],
            cwd: process.cwd(),
            env: {
              ...Object.fromEntries(
                Object.entries(process.env).filter(
                  (entry): entry is [string, string] =>
                    typeof entry[1] === 'string',
                ),
              ),
              INTERLOCK_URL: url,
            },
            stderr: 'pipe',
          });
    try {
      await client.connect(transport);
      const tools = (await listToolsWithSharedSchemas(client)).tools;
      const contracts = tools.filter((t) =>
        ['retry_run', 'cancel_run', 'fail_work'].includes(t.name),
      );
      expect(contracts).toHaveLength(3);
      for (const tool of contracts) {
        expect(tool.inputSchema.properties).toMatchObject({
          detail: { default: 'summary', enum: ['full', 'summary'] },
          limit: { default: 20, minimum: 1, maximum: 100 },
        });
      }
      if (discoveredContracts) expect(contracts).toEqual(discoveredContracts);
      discoveredContracts = contracts;

      const call = async <T>(name: string, args: Record<string, unknown>) => {
        const response = await client.callTool({ name, arguments: args });
        expect(response.isError).not.toBe(true);
        const text = (response.content as { text: string }[])[0].text;
        const parsed: unknown = JSON.parse(text);
        expect(response.structuredContent).toEqual(
          Array.isArray(parsed) ? { items: parsed } : parsed,
        );
        const schema = tools.find((t) => t.name === name)?.outputSchema;
        if (schema) {
          assertContract(
            schema,
            response.structuredContent as Json,
            `${name} result`,
          );
        }
        return { data: response.structuredContent as T, text };
      };

      const reject = async (name: string, args: Record<string, unknown>) => {
        const response = await client.callTool({ name, arguments: args });
        expect(response.isError).toBe(true);
        expect(response.structuredContent).toBeUndefined();
      };

      const assertCompact = (response: { data: unknown; text: string }) => {
        expect(Buffer.byteLength(response.text)).toBeLessThan(4096);
        expect(response.text).not.toContain('prompt-payload-marker');
        expect(response.text).not.toContain('context-payload-marker');
        expect(response.text).not.toContain('value-payload-marker');
      };

      const largeBatch = batchDefinition(undefined, {
        maxItems: 50,
        concurrency: 24,
      });
      const batchAgent = largeBatch.nodes.find((n) => n.kind === 'agent');
      if (batchAgent?.kind === 'agent') {
        batchAgent.prompt = 'prompt-payload-marker'.repeat(1000);
        batchAgent.context = {
          ...batchAgent.context,
          instructions: 'context-payload-marker'.repeat(500),
        };
      }
      const workflow = engine.create('Large batch tree', '', largeBatch);
      engine.publish(workflow.id);
      const batchInputs = Array.from({ length: 24 }, (_, i) => ({
        index: i,
        body: 'value-payload-marker'.repeat(400),
      }));
      const started = await call<SummaryPayload>('start_run', {
        workflowId: workflow.id,
        input: batchInputs,
      });
      expect(started.data.nextWork.total).toBe(24);
      expect(started.data.nextWork.truncated).toBe(true);

      const listed = await call<{ items: WorkItem[] }>('list_work', {
        runId: started.data.runId,
      });
      expect(listed.data.items).toHaveLength(24);

      for (const item of listed.data.items.slice(0, 23)) {
        const claimed = await call<{ token: string }>('claim_work', {
          workId: item.id,
          workerId: 'batch-worker',
        });
        await call<SummaryPayload>('submit_result', {
          workId: item.id,
          token: claimed.data.token,
          output: { body: 'value-payload-marker'.repeat(400) },
        });
      }

      const lastItem = listed.data.items[23];
      const failClaim = await call<{ token: string }>('claim_work', {
        workId: lastItem.id,
        workerId: 'batch-worker',
      });
      const failedSummary = await call<SummaryPayload>('fail_work', {
        workId: lastItem.id,
        token: failClaim.data.token,
        error: 'Last batch item failed',
      });
      assertCompact(failedSummary);
      failureSummarySchema
        .extend({ nextCall: nextCallSchema })
        .parse(failedSummary.data);
      expect(failedSummary.data).toMatchObject({
        ok: true,
        workId: lastItem.id,
        workRunId: lastItem.runId,
        runId: started.data.runId,
        runStatus: 'failed',
        next: 'inspect_failure',
        nextCall: {
          tool: 'get_run_briefing',
          arguments: { id: started.data.runId },
        },
      });

      // Invalid detail/limit rejects without mutating the failed run.
      for (const options of [
        { detail: 'tiny' },
        { detail: 'summary', limit: 0 },
        { detail: 'summary', limit: 101 },
      ]) {
        await reject('retry_run', { id: started.data.runId, ...options });
        expect(engine.run(started.data.runId).status).toBe('failed');
      }

      // Default retry_run summary stays small and identifies the retried step and available work.
      const retried = await call<SummaryPayload>('retry_run', {
        id: started.data.runId,
        limit: 5,
      });
      assertCompact(retried);
      retrySummarySchema
        .extend({ nextCall: nextCallSchema })
        .parse(retried.data);
      expect(retried.data).toMatchObject({
        ok: true,
        runId: started.data.runId,
        runStatus: 'waiting',
        retriedStep: {
          runId: started.data.runId,
          nodeId: 'batch',
          kind: 'batch',
          previousExecutionId: expect.any(String) as string,
        },
        next: 'claim_work',
        nextCall: null,
      });
      expect(retried.data.nextWork.items).toHaveLength(1);
      expect(retried.data.nextWork.items[0].runId).toBe(lastItem.runId);

      // Explicit detail:"full" returns full inspection for fail_work and retry_run.
      const retryWork = retried.data.nextWork.items[0];
      const retryClaim = await call<{ token: string }>('claim_work', {
        workId: retryWork.id,
        workerId: 'batch-worker',
      });
      const failFull = await call<FullInspection>('fail_work', {
        workId: retryWork.id,
        token: retryClaim.data.token,
        error: 'Failed again',
        detail: 'full',
      });
      expect(failFull.data.run.id).toBe(lastItem.runId);
      expect(failFull.data.run.status).toBe('failed');
      expect(failFull.data.definition).toBeTruthy();

      const retryFull = await call<FullInspection>('retry_run', {
        id: started.data.runId,
        detail: 'full',
      });
      expect(retryFull.data.run.id).toBe(started.data.runId);
      expect(retryFull.data.descendants).toHaveLength(24);
      expect(retryFull.text.length).toBeGreaterThan(50000);

      // Default cancel_run summary stays small on the same 24-descendant tree.
      const cancelledSummary = await call<SummaryPayload>('cancel_run', {
        id: started.data.runId,
      });
      assertCompact(cancelledSummary);
      cancelSummarySchema
        .extend({ nextCall: nextCallSchema })
        .parse(cancelledSummary.data);
      expect(cancelledSummary.data).toMatchObject({
        ok: true,
        runId: started.data.runId,
        runStatus: 'cancelled',
        scope: 'run',
        next: 'inspect_result',
        nextCall: {
          tool: 'get_run_briefing',
          arguments: { id: started.data.runId },
        },
      });
      const cancelledFull = await call<FullInspection>('cancel_run', {
        id: started.data.runId,
        detail: 'full',
      });
      expect(cancelledFull.data.run.status).toBe('cancelled');
      expect(cancelledFull.data.descendants).toHaveLength(24);

      // Queued retry on a collect-policy Batch item summarizes the parent lifecycle,
      // and retryable fail_work exposes the new attempt in nextWork.
      const collectDef = batchDefinition(undefined, {
        concurrency: 1,
        failurePolicy: 'collect',
      });
      const collectAgent = collectDef.nodes.find((n) => n.kind === 'agent');
      if (collectAgent?.kind === 'agent') collectAgent.maxAttempts = 2;
      const collectWorkflow = engine.create('Collect batch', '', collectDef);
      engine.publish(collectWorkflow.id);
      const collectRun = await call<SummaryPayload>('start_run', {
        workflowId: collectWorkflow.id,
        input: ['first', 'second'],
      });
      const firstWork = collectRun.data.nextWork.items[0];
      const firstClaim1 = await call<{ token: string }>('claim_work', {
        workId: firstWork.id,
        workerId: 'collect-worker',
      });
      // First failure still has an attempt remaining: work becomes available again.
      const retryableFail = await call<SummaryPayload>('fail_work', {
        workId: firstWork.id,
        token: firstClaim1.data.token,
        error: 'Transient attempt 1 failure',
      });
      assertCompact(retryableFail);
      expect(retryableFail.data).toMatchObject({
        ok: true,
        workId: firstWork.id,
        workRunId: firstWork.runId,
        runId: collectRun.data.runId,
        runStatus: 'waiting',
        next: 'claim_work',
        nextCall: null,
      });
      expect(retryableFail.data.nextWork.items[0].id).toBe(firstWork.id);

      // Exhaust the first item so concurrency slot moves to the second item.
      const firstClaim2 = await call<{ token: string }>('claim_work', {
        workId: firstWork.id,
        workerId: 'collect-worker',
      });
      await call<SummaryPayload>('fail_work', {
        workId: firstWork.id,
        token: firstClaim2.data.token,
        error: 'Exhausted item 1',
      });
      // Now item 2 holds the sole concurrency slot; retrying item 1 queues it in parent.
      const queuedRetry = await call<SummaryPayload>('retry_run', {
        id: firstWork.runId,
      });
      assertCompact(queuedRetry);
      retrySummarySchema
        .extend({ nextCall: nextCallSchema })
        .parse(queuedRetry.data);
      expect(queuedRetry.data).toMatchObject({
        ok: true,
        runId: collectRun.data.runId,
        runStatus: 'waiting',
        retriedStep: {
          runId: firstWork.runId,
          nodeId: 'work',
          kind: 'agent',
          previousExecutionId: expect.any(String) as string,
        },
        next: 'claim_work',
        nextCall: null,
      });
      expect(queuedRetry.data.nextWork.items[0].runId).not.toBe(
        firstWork.runId,
      );
    } finally {
      await client.close();
      engine.stop();
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
      store.close();
    }
  },
);
