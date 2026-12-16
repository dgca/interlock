import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@interlock/client';
import {
  blankDefinition,
  definitionSchema,
  type Json,
  type WorkRequest,
} from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { pairRunner, RemoteRunner } from '@interlock/runtime/runner';
import { Store } from '@interlock/storage';
import type {
  HarnessAdapter,
  HarnessRun,
} from '../packages/runtime/src/executors/contracts';
import { nativeAdapters } from '../packages/runtime/src/executors/native';
import { sleepAbortable } from '../packages/runtime/src/runner/session';
import { createApp } from '../packages/server/src/app';
import {
  developmentConnection,
  type ConnectionConfig,
} from '../packages/server/src/connection';

const BOOTSTRAP_TOKEN = 'bootstrap-runner-recovery-token-1234567890';
const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function startServer(options?: { now?: () => number }) {
  const store = new Store(':memory:');
  const engine = new Engine(store, process.cwd(), {
    clock: options?.now ? { now: options.now } : undefined,
  });
  engine.executors.start(nativeAdapters);
  const connection: ConnectionConfig = {
    ...developmentConnection(),
    engineUrl: 'http://127.0.0.1:4310',
    publicUrlConfigured: true,
    hosted: true,
    requireToken: true,
    token: BOOTSTRAP_TOKEN,
  };
  const app = createApp(engine, connection, {
    host: '127.0.0.1',
    internalOrigin: 'http://127.0.0.1:4310',
    publicUrl: connection.engineUrl,
  });
  const server = serve({
    fetch: app.fetch,
    hostname: '127.0.0.1',
    port: 0,
  });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Could not bind test HTTP server');
  }
  const url = `http://127.0.0.1:${address.port}`;
  connection.engineUrl = url;
  const adminClient = createClient(url, { token: BOOTSTRAP_TOKEN });

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await engine.executors.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    engine.stop();
    store.close();
  };
  cleanups.push(close);
  return { url, engine, store, adminClient, close };
}

function makeFakeAdapter(
  runImpl: (input: HarnessRun) => Promise<{ output: Json }>,
): HarnessAdapter {
  return {
    id: 'codex',
    available: () => true,
    detect: () =>
      Promise.resolve({
        status: 'detected',
        command: '/usr/local/bin/codex',
        version: 'codex 1.0.0-test',
      }),
    async run(input) {
      const result = await runImpl(input);
      return { output: result.output };
    },
  };
}

function createRunnerWorkflow(
  engine: Engine,
  profileId: string,
  options: { cwd?: string; leaseSeconds?: number; maxAttempts?: number } = {},
) {
  const base = blankDefinition();
  const entry = base.nodes.find((n) => n.kind === 'entry')!;
  const exit = base.nodes.find((n) => n.kind === 'exit')!;
  const definition = definitionSchema.parse({
    ...base,
    executor: profileId,
    ...(options.cwd ? { cwd: options.cwd } : {}),
    nodes: [
      entry,
      {
        id: 'agent-1',
        kind: 'agent',
        label: 'Remote Step',
        position: { x: 240, y: 0 },
        prompt: 'Complete the task.',
        executor: profileId,
        executorMode: 'harness',
        leaseSeconds: options.leaseSeconds ?? 10,
        maxAttempts: options.maxAttempts ?? 2,
        outputSchema: {
          type: 'object',
          properties: { ok: { type: 'boolean' } },
          required: ['ok'],
        },
        context: { mode: 'fresh', tools: [], skills: [] },
      },
      exit,
    ],
    edges: [
      { id: 'e1', source: entry.id, target: 'agent-1' },
      { id: 'e2', source: 'agent-1', target: exit.id },
    ],
  });
  const wf = engine.create('Runner recovery test', '', definition);
  engine.publish(wf.id);
  return wf;
}

async function pairTestRunner(
  srv: Awaited<ReturnType<typeof startServer>>,
  rootDir: string,
  configPath: string,
  adapter: HarnessAdapter,
) {
  let approvalPromise: Promise<unknown> | undefined;
  const paired = await pairRunner({
    url: srv.url,
    name: 'Recovery Runner',
    root: rootDir,
    harness: 'codex',
    configPath,
    adapters: [adapter],
    pollIntervalMs: 25,
    onCode: ({ code }) => {
      approvalPromise = srv.adminClient.runners.approve.mutate({ code });
    },
  });
  await approvalPromise;
  return paired;
}

describe('sleepAbortable keepalive', () => {
  it('keeps a standalone Node process alive across the sleep interval instead of exiting early', () => {
    const out = execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        `
        import { sleepAbortable } from './packages/runtime/src/runner/session.ts';
        const started = Date.now();
        await sleepAbortable(120);
        console.log(JSON.stringify({ elapsed: Date.now() - started, completed: true }));
        `,
      ],
      { cwd: process.cwd(), encoding: 'utf8', timeout: 10_000 },
    );
    const parsed = JSON.parse(out.trim()) as {
      elapsed: number;
      completed: boolean;
    };
    expect(parsed.completed).toBe(true);
    expect(parsed.elapsed).toBeGreaterThanOrEqual(100);
  });

  it('resolves immediately when aborted', async () => {
    const abort = new AbortController();
    const started = Date.now();
    const promise = sleepAbortable(60_000, abort.signal);
    abort.abort();
    await promise;
    expect(Date.now() - started).toBeLessThan(200);
  });
});

describe('remote runner recovery and containment', () => {
  it('releases a confirmed-ended launcher session after mid-run runner stop and lease expiry, then completes the retry', async () => {
    let clockMs = Date.now();
    const srv = await startServer({ now: () => clockMs });
    const workDir = tempDir('interlock-runner-recover-');
    const rootDir = join(workDir, 'root');
    const configPath = join(workDir, 'runner.json');
    mkdirSync(rootDir, { recursive: true });

    let attemptCalls = 0;
    let releaseFirstAttempt!: () => void;
    const firstAttemptStarted = new Promise<void>((resolve) => {
      releaseFirstAttempt = resolve;
    });
    const adapter = makeFakeAdapter(async (input) => {
      attemptCalls += 1;
      if (attemptCalls === 1) {
        releaseFirstAttempt();
        await new Promise<void>((resolve) => {
          input.signal.addEventListener('abort', () => resolve(), {
            once: true,
          });
        });
        throw new Error('Runner stopped');
      }
      return { output: { ok: true } };
    });

    const paired = await pairTestRunner(srv, rootDir, configPath, adapter);
    const wf = createRunnerWorkflow(srv.engine, paired.profileId, {
      cwd: rootDir,
      leaseSeconds: 10,
      maxAttempts: 2,
    });

    const runner1 = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 250,
      retryDelayMs: 50,
    });
    const runner1Done = runner1.start();
    cleanups.push(async () => {
      await runner1.stop();
      await runner1Done;
    });
    const run = srv.engine.start(wf.id, {}).run;

    await firstAttemptStarted;
    await vi.waitFor(() => {
      const work = srv.engine.inspect(run.id).work[0];
      expect(work?.status).toBe('claimed');
      expect(work?.attempt).toBe(1);
    });

    // Stop runner 1 mid-run (leaves claim open so lease expiry + restart recovers).
    await runner1.stop();
    await runner1Done;

    // Expire the 10-second lease so the assignment returns to available.
    clockMs += 15_000;
    srv.engine.pump();
    const workAfterExpiry = srv.engine.inspect(run.id).work[0];
    expect(workAfterExpiry.status).toBe('available');
    expect(workAfterExpiry.attempt).toBe(1);

    // Restart runner 2 and wait until it has established a fresh poll before
    // forcing the status check (ensures runner 1's aborted socket has closed).
    let runner2Polled!: () => void;
    const runner2Ready = new Promise<void>((resolve) => {
      runner2Polled = resolve;
    });
    const runner2 = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 250,
      retryDelayMs: 50,
      fetchImpl: (inputUrl, init) => {
        const target =
          typeof inputUrl === 'string'
            ? inputUrl
            : inputUrl instanceof URL
              ? inputUrl.toString()
              : inputUrl.url;
        if (target.endsWith('/poll')) runner2Polled();
        return fetch(inputUrl, init);
      },
    });
    const runner2Done = runner2.start();
    cleanups.push(async () => {
      await runner2.stop();
      await runner2Done;
    });
    await runner2Ready;
    await new Promise((resolve) => setTimeout(resolve, 25));
    const executorsInternal = srv.engine.executors as unknown as {
      launchedWork: Map<string, { lastStatusAt: number }>;
      checkJobs(): void;
    };
    const oldSession = executorsInternal.launchedWork.get(workAfterExpiry.id);
    expect(oldSession).toBeDefined();
    oldSession!.lastStatusAt = 0;
    executorsInternal.checkJobs();

    await vi.waitFor(
      () => {
        expect(srv.engine.run(run.id).status).toBe('completed');
      },
      { timeout: 10_000 },
    );

    expect(srv.engine.run(run.id).output).toEqual({ ok: true });
    expect(attemptCalls).toBe(2);
    const history = srv.engine.executors.inspect(workAfterExpiry.id).history;
    expect(history).toContainEqual(
      expect.objectContaining({
        id: `${workAfterExpiry.id}:1`,
        state: 'failed',
      }),
    );

    await runner2.stop();
    await runner2Done;
  });

  it('releases an ended launcher session when status=ended arrives before lease expiry', async () => {
    let clockMs = Date.now();
    const srv = await startServer({ now: () => clockMs });
    const workDir = tempDir('interlock-runner-ended-first-');
    const rootDir = join(workDir, 'root');
    const configPath = join(workDir, 'runner.json');
    mkdirSync(rootDir, { recursive: true });

    let attemptCalls = 0;
    let onFirstStart!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      onFirstStart = resolve;
    });
    const adapter = makeFakeAdapter(async (input) => {
      attemptCalls += 1;
      if (attemptCalls === 1) {
        onFirstStart();
        await new Promise<void>((resolve) => {
          input.signal.addEventListener('abort', () => resolve(), {
            once: true,
          });
        });
        throw new Error('Runner stopped');
      }
      return { output: { ok: true } };
    });

    const paired = await pairTestRunner(srv, rootDir, configPath, adapter);
    const wf = createRunnerWorkflow(srv.engine, paired.profileId, {
      cwd: rootDir,
      leaseSeconds: 10,
      maxAttempts: 2,
    });

    const runner1 = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 250,
      retryDelayMs: 50,
    });
    const runner1Done = runner1.start();
    cleanups.push(async () => {
      await runner1.stop();
      await runner1Done;
    });
    const run = srv.engine.start(wf.id, {}).run;

    await firstStarted;
    await runner1.stop();
    await runner1Done;

    // Restart runner 2 BEFORE lease expires, and confirm status=ended while still claimed.
    let runner2Polled!: () => void;
    const runner2Ready = new Promise<void>((resolve) => {
      runner2Polled = resolve;
    });
    const runner2 = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 250,
      retryDelayMs: 50,
      fetchImpl: (inputUrl, init) => {
        const target =
          typeof inputUrl === 'string'
            ? inputUrl
            : inputUrl instanceof URL
              ? inputUrl.toString()
              : inputUrl.url;
        if (target.endsWith('/poll')) runner2Polled();
        return fetch(inputUrl, init);
      },
    });
    const runner2Done = runner2.start();
    cleanups.push(async () => {
      await runner2.stop();
      await runner2Done;
    });
    await runner2Ready;
    await new Promise((resolve) => setTimeout(resolve, 25));
    const workId = srv.engine.inspect(run.id).work[0].id;
    const executorsInternal = srv.engine.executors as unknown as {
      launchedWork: Map<string, { lastStatusAt: number; status: string }>;
      checkJobs(): void;
    };
    const oldSession = executorsInternal.launchedWork.get(workId)!;
    oldSession.lastStatusAt = 0;
    executorsInternal.checkJobs();

    await vi.waitFor(() => {
      expect(oldSession.status).toBe('ended');
    });
    // Still claimed -> must NOT duplicate-launch while lease is active.
    expect(attemptCalls).toBe(1);

    // Now expire the lease -> checkJobs releases the already-ended session and relaunches attempt 2.
    clockMs += 15_000;
    srv.engine.pump();
    executorsInternal.checkJobs();

    await vi.waitFor(
      () => {
        expect(srv.engine.run(run.id).status).toBe('completed');
      },
      { timeout: 10_000 },
    );
    expect(attemptCalls).toBe(2);
    const history = srv.engine.executors.inspect(workId).history;
    expect(history).toContainEqual(
      expect.objectContaining({
        id: `${workId}:1`,
        state: 'failed',
      }),
    );

    await runner2.stop();
    await runner2Done;
  });

  it('marks work.cwdBlocked and stops relaunching when a runner refuses a cwd outside --root', async () => {
    const srv = await startServer();
    const workDir = tempDir('interlock-runner-cwdblock-');
    const rootDir = join(workDir, 'root');
    const outsideDir = join(workDir, 'outside');
    const configPath = join(workDir, 'runner.json');
    mkdirSync(rootDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    const runSpy = vi.fn(() => Promise.resolve({ output: { ok: true } }));
    const adapter = makeFakeAdapter(runSpy);
    const paired = await pairTestRunner(srv, rootDir, configPath, adapter);
    const wf = createRunnerWorkflow(srv.engine, paired.profileId, {
      cwd: outsideDir,
      maxAttempts: 1,
    });

    let launchFailCount = 0;
    const runner = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 250,
      retryDelayMs: 50,
      fetchImpl: (inputUrl, init) => {
        const target =
          typeof inputUrl === 'string'
            ? inputUrl
            : inputUrl instanceof URL
              ? inputUrl.toString()
              : inputUrl.url;
        if (target.endsWith('/fail')) launchFailCount += 1;
        return fetch(inputUrl, init);
      },
    });
    const runnerDone = runner.start();
    cleanups.push(async () => {
      await runner.stop();
      await runnerDone;
    });

    const run = srv.engine.start(wf.id, {}).run;
    await vi.waitFor(
      () => {
        const work = srv.store.get<WorkRequest>(
          'work',
          srv.engine.inspect(run.id).work[0].id,
        );
        expect(work?.cwdBlocked?.reason).toMatch(/outside runner root/i);
      },
      { timeout: 10_000 },
    );

    // Confirm scan does not enter a tight relaunch loop once cwdBlocked is recorded.
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(launchFailCount).toBe(1);
    expect(runSpy).not.toHaveBeenCalled();

    await runner.stop();
    await runnerDone;
  });

  it('marks work.cwdBlocked and stops relaunching for nonexistent and non-directory paths inside --root', async () => {
    const srv = await startServer();
    const workDir = tempDir('interlock-runner-cwdinvalid-');
    const rootDir = join(workDir, 'root');
    const regularFile = join(rootDir, 'README.md');
    const missingDir = join(rootDir, 'does-not-exist');
    const configPath = join(workDir, 'runner.json');
    mkdirSync(rootDir, { recursive: true });
    writeFileSync(regularFile, '# test\n', 'utf8');

    const runSpy = vi.fn(() => Promise.resolve({ output: { ok: true } }));
    const adapter = makeFakeAdapter(runSpy);
    const paired = await pairTestRunner(srv, rootDir, configPath, adapter);

    let launchFailCount = 0;
    const runner = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 250,
      retryDelayMs: 50,
      fetchImpl: (inputUrl, init) => {
        const target =
          typeof inputUrl === 'string'
            ? inputUrl
            : inputUrl instanceof URL
              ? inputUrl.toString()
              : inputUrl.url;
        if (target.endsWith('/fail')) launchFailCount += 1;
        return fetch(inputUrl, init);
      },
    });
    const runnerDone = runner.start();
    cleanups.push(async () => {
      await runner.stop();
      await runnerDone;
    });

    const wfMissing = createRunnerWorkflow(srv.engine, paired.profileId, {
      cwd: missingDir,
      maxAttempts: 1,
    });
    const runMissing = srv.engine.start(wfMissing.id, {}).run;
    await vi.waitFor(
      () => {
        const work = srv.store.get<WorkRequest>(
          'work',
          srv.engine.inspect(runMissing.id).work[0].id,
        );
        expect(work?.cwdBlocked?.reason).toMatch(/does not exist/i);
      },
      { timeout: 10_000 },
    );

    const wfFile = createRunnerWorkflow(srv.engine, paired.profileId, {
      cwd: regularFile,
      maxAttempts: 1,
    });
    const runFile = srv.engine.start(wfFile.id, {}).run;
    await vi.waitFor(
      () => {
        const work = srv.store.get<WorkRequest>(
          'work',
          srv.engine.inspect(runFile.id).work[0].id,
        );
        expect(work?.cwdBlocked?.reason).toMatch(/is not a directory/i);
      },
      { timeout: 10_000 },
    );

    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(launchFailCount).toBe(2);
    expect(runSpy).not.toHaveBeenCalled();

    await runner.stop();
    await runnerDone;
  });
});
