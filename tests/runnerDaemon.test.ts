import { once } from 'node:events';
import {
  realpathSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@interlock/client';
import {
  blankDefinition,
  definitionSchema,
  type Json,
  type ModelUsage,
} from '@interlock/core';
import { Engine } from '@interlock/runtime';
import {
  loadRunnerConfig,
  loadRunnerState,
  pairRunner,
  RemoteRunner,
  resolveRunnerCwd,
  RunnerCwdError,
} from '@interlock/runtime/runner';
import { Store } from '@interlock/storage';
import type {
  HarnessAdapter,
  HarnessRun,
} from '../packages/runtime/src/executors/contracts';
import { nativeAdapters } from '../packages/runtime/src/executors/native';
import { offlineLauncherWork } from '../packages/runtime/src/executors/pullLaunchers';
import {
  parseRunnerLocalArgs,
  runRunnerAdminCommand,
} from '../packages/cli/src/runner';
import { createApp } from '../packages/server/src/app';
import {
  developmentConnection,
  type ConnectionConfig,
} from '../packages/server/src/connection';

const BOOTSTRAP_TOKEN = 'bootstrap-runner-test-token-1234567890';

interface RunningServer {
  url: string;
  engine: Engine;
  store: Store;
  adminClient: ReturnType<typeof createClient>;
  close: () => Promise<void>;
}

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

async function startTestServer(options?: {
  now?: () => number;
  database?: string;
}): Promise<RunningServer> {
  const store = new Store(options?.database ?? ':memory:');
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
  runImpl: (input: HarnessRun) => Promise<{
    output: Json;
    usage?: ModelUsage[];
  }>,
  id: 'claude-code' | 'codex' | 'pi' = 'codex',
): HarnessAdapter {
  return {
    id,
    available: () => true,
    detect: () =>
      Promise.resolve({
        status: 'detected',
        command: `/fake/bin/${id}`,
        version: '1.0.0',
      }),
    run: runImpl,
  };
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function createRunnerWorkflow(
  engine: Engine,
  profileId: string,
  name = 'Runner Workflow',
) {
  const def = blankDefinition();
  def.executor = profileId;
  const workflow = engine.create(name, '', definitionSchema.parse(def));
  engine.publish(workflow.id);
  return workflow;
}

describe('resolveRunnerCwd', () => {
  it('allows the root directory and nested subdirectories', () => {
    const base = tempDir('interlock-cwd-');
    const root = join(base, 'root');
    const nested = join(root, 'repo', 'sub');
    mkdirSync(nested, { recursive: true });

    const realRoot = resolveRunnerCwd(root);
    expect(resolveRunnerCwd(root, '')).toBe(realRoot);
    expect(resolveRunnerCwd(root, 'repo/sub')).toBe(
      resolveRunnerCwd(root, nested),
    );
  });

  it('rejects parent traversal, sibling prefix tricks, symlink escapes, and files', () => {
    const base = tempDir('interlock-cwd-escape-');
    const root = join(base, 'root');
    const siblingPrefix = join(base, 'root-evil');
    const outside = join(base, 'outside');
    mkdirSync(root, { recursive: true });
    mkdirSync(siblingPrefix, { recursive: true });
    mkdirSync(outside, { recursive: true });

    const escapeLink = join(root, 'escape');
    symlinkSync(outside, escapeLink, 'dir');

    const regularFile = join(root, 'file.txt');
    writeFileSync(regularFile, 'hello', 'utf8');

    expect(() => resolveRunnerCwd(root, '..')).toThrow(RunnerCwdError);
    expect(() => resolveRunnerCwd(root, '../root-evil')).toThrow(
      RunnerCwdError,
    );
    expect(() => resolveRunnerCwd(root, siblingPrefix)).toThrow(RunnerCwdError);
    expect(() => resolveRunnerCwd(root, outside)).toThrow(RunnerCwdError);
    expect(() => resolveRunnerCwd(root, escapeLink)).toThrow(RunnerCwdError);
    expect(() => resolveRunnerCwd(root, regularFile)).toThrow(RunnerCwdError);
    expect(() => resolveRunnerCwd(root, join(root, 'missing'))).toThrow(
      RunnerCwdError,
    );
  });
});

describe('CLI runner argument parsing', () => {
  it('parses pair and start local flags cleanly', () => {
    expect(
      parseRunnerLocalArgs([
        'pair',
        'https://interlock.example.com',
        '--name',
        'workstation',
        '--root',
        '/tmp/dev',
        '--harness',
        'codex',
        '--config',
        '/tmp/runner.json',
      ]),
    ).toEqual({
      action: 'pair',
      url: 'https://interlock.example.com',
      name: 'workstation',
      root: '/tmp/dev',
      harness: 'codex',
      configPath: '/tmp/runner.json',
    });

    expect(parseRunnerLocalArgs(['start', '--config', '/tmp/r.json'])).toEqual({
      action: 'start',
      configPath: '/tmp/r.json',
    });

    expect(() =>
      parseRunnerLocalArgs(['pair', 'https://example.com', '--harness', 'bad']),
    ).toThrow(/Invalid --harness/);
  });
});

describe('RemoteRunner end-to-end', () => {
  it.each([false, true])(
    'pairs, approves, executes a workflow, and forwards transcripts and usage (shared folders %s)',
    async (shared) => {
      const workDir = realpathSync(tempDir('interlock-runner-e2e-'));
      const srv = await startTestServer({
        database: join(workDir, 'engine.db'),
      });
      const rootDir = join(workDir, 'workspace');
      const configPath = join(workDir, 'config', 'runner.json');
      mkdirSync(rootDir, { recursive: true });

      const runSpy = vi.fn((input: HarnessRun) => {
        input.onTranscript?.({
          kind: 'assistant',
          text: `Working in ${input.cwd}`,
        });
        input.onTranscript?.({
          kind: 'tool_call',
          tool: 'shell',
          text: 'git status',
        });
        input.onUsage?.([
          {
            provider: 'openai',
            model: 'gpt-5',
            inputTokens: 120,
            outputTokens: 45,
          },
        ]);
        return Promise.resolve({
          output: { summary: 'remote runner succeeded' },
          usage: [
            {
              provider: 'openai',
              model: 'gpt-5',
              inputTokens: 180,
              outputTokens: 70,
            },
          ],
        });
      });
      const fakeAdapter = makeFakeAdapter(runSpy, 'codex');

      let observedCode = '';
      const paired = await pairRunner({
        url: srv.url,
        name: 'Laptop Runner',
        root: rootDir,
        configPath,
        pollIntervalMs: 25,
        adapters: [fakeAdapter],
        onCode: ({ code }) => {
          observedCode = code;
          void (async () => {
            const pending = (await runRunnerAdminCommand(srv.adminClient, [
              'pending',
            ])) as Array<{ code: string }>;
            expect(pending.some((p) => p.code === code)).toBe(true);
            await runRunnerAdminCommand(srv.adminClient, [
              'approve',
              code,
              '--profile',
              'laptop-runner',
            ]);
          })();
        },
      });

      expect(observedCode).toBeTruthy();
      expect(paired.profileId).toBe('laptop-runner');
      expect(paired.configPath).toBe(configPath);

      const saved = loadRunnerConfig(configPath);
      expect(saved.profileId).toBe('laptop-runner');
      expect(saved.token.startsWith('ilk_')).toBe(true);
      if (process.platform !== 'win32') {
        expect(statSync(configPath).mode & 0o777).toBe(0o600);
      }

      if (shared) {
        writeFileSync(
          configPath,
          JSON.stringify({
            ...saved,
            sharedRunFolders: { enabled: true, root: join(workDir, 'runs') },
          }),
        );
      }
      const runner = new RemoteRunner({
        configPath,
        adapters: [fakeAdapter],
        pollWaitMs: 1000,
        transcriptFlushMs: 20,
      });
      const runnerPromise = runner.start();
      cleanups.push(() => runner.stop());

      const workflow = createRunnerWorkflow(srv.engine, paired.profileId);
      const { run } = srv.engine.start(workflow.id, { task: 'hello remote' });

      await vi.waitFor(
        () => {
          expect(srv.engine.run(run.id).status).toBe('completed');
        },
        { timeout: 10_000 },
      );

      const completed = srv.engine.run(run.id);
      expect(completed.output).toEqual({ summary: 'remote runner succeeded' });
      expect(runSpy).toHaveBeenCalledTimes(1);

      expect(runSpy.mock.calls[0][0].work.runFolder).toMatchObject({
        runId: run.id,
        path: join(workDir, 'runs', run.id),
        scope: shared ? 'runner-local' : 'engine-host',
      });
      expect(srv.engine.inspect(run.id).runFolder).toMatchObject({
        scope: 'engine-host',
      });
      // Verify transcripts were forwarded to the engine.
      const inspected = srv.engine.inspect(run.id);
      const workId = inspected.work[0].id;
      const executions = srv.engine.executors.inspect(workId).items;
      expect(executions.length).toBeGreaterThan(0);
      const transcript = srv.engine.executors.transcript({
        executionId: executions[0].id,
        limit: 50,
      });
      expect(
        transcript.items.some((entry) => entry.text.includes('Working in')),
      ).toBe(true);
      expect(
        transcript.items.some(
          (entry) => entry.kind === 'tool_call' && entry.tool === 'shell',
        ),
      ).toBe(true);

      // Verify usage was reported to the engine.
      const usage = srv.engine.usage.read({ runId: run.id });
      expect(usage.totals.tokens.inputTokens.value).toBe(180);
      expect(usage.totals.tokens.outputTokens.value).toBe(70);

      await runner.stop();
      await runnerPromise;
    },
  );

  it('prevents duplicate launch on restart via persisted idempotencyKey and completes cleanly', async () => {
    const srv = await startTestServer();
    const workDir = tempDir('interlock-runner-restart-');
    const rootDir = join(workDir, 'workspace');
    const configPath = join(workDir, 'runner.json');
    mkdirSync(rootDir, { recursive: true });

    let firstRunStarted!: () => void;
    const firstRunStartedPromise = new Promise<void>((resolve) => {
      firstRunStarted = resolve;
    });
    let callCount = 0;

    const adapter = makeFakeAdapter(async (input: HarnessRun) => {
      callCount++;
      if (callCount === 1) {
        firstRunStarted();
        // Wait until runner 1 is stopped mid-run.
        await new Promise<void>((_resolve, reject) => {
          input.signal.addEventListener(
            'abort',
            () => reject(new Error('Aborted on shutdown')),
            { once: true },
          );
        });
      }
      return { output: { summary: `completed on call ${callCount}` } };
    }, 'codex');

    const paired = await pairRunner({
      url: srv.url,
      name: 'Restart Runner',
      root: rootDir,
      configPath,
      pollIntervalMs: 20,
      adapters: [adapter],
      onCode: ({ code }) => {
        void srv.adminClient.runners.approve.mutate({
          code,
          profileId: 'restart-runner',
        });
      },
    });

    const runner1 = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 50,
    });
    const runner1Promise = runner1.start();

    const workflow = createRunnerWorkflow(srv.engine, paired.profileId);
    const { run } = srv.engine.start(workflow.id, { task: 'survive restart' });

    await firstRunStartedPromise;
    // Stop runner 1 mid-run before the adapter finishes, and let its aborted
    // HTTP long-poll socket finish closing on the server.
    await runner1.stop();
    await runner1Promise;
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Shutdown must NOT fail the run or the work item.
    expect(srv.engine.run(run.id).status).toBe('waiting');
    const work = srv.engine.inspect(run.id).work[0];
    expect(work.status).toBe('claimed');

    // Persisted state contains the original idempotencyKey -> sessionId.
    const persisted = loadRunnerState(configPath);
    const persistedEntries = Object.values(persisted.sessions);
    expect(persistedEntries).toHaveLength(1);
    const originalSession = persistedEntries[0];

    // If a duplicate launch with the SAME idempotencyKey is delivered after
    // restart, the restarted runner returns the existing sessionId without
    // launching a second adapter.
    let duplicateCompletedResult: Record<string, unknown> | undefined;
    let pollDeliveredDuplicate = false;
    const duplicateCheckRunner = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 100,
      fetchImpl: (inputUrl, init) => {
        const target = requestUrl(inputUrl);
        if (target.endsWith('/poll')) {
          if (!pollDeliveredDuplicate) {
            pollDeliveredDuplicate = true;
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  operations: [
                    {
                      operationId: 'dup-op-1',
                      kind: 'launch',
                      leaseToken: 'dup-lease',
                      leaseExpiresAt: new Date(
                        Date.now() + 30_000,
                      ).toISOString(),
                      payload: {
                        idempotencyKey: originalSession.idempotencyKey,
                        workId: originalSession.workId,
                        runId: originalSession.runId,
                        attempt: 0,
                        cwd: '',
                      },
                    },
                  ],
                  leaseMs: 30_000,
                }),
                {
                  status: 200,
                  headers: { 'content-type': 'application/json' },
                },
              ),
            );
          }
          void duplicateCheckRunner.stop();
          return Promise.resolve(
            new Response(JSON.stringify({ operations: [], leaseMs: 30_000 }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        if (target.includes('/operations/dup-op-1/complete')) {
          const parsed = JSON.parse(
            typeof init?.body === 'string' ? init.body : '{}',
          ) as {
            result: Record<string, unknown>;
          };
          duplicateCompletedResult = parsed.result;
          return Promise.resolve(
            new Response(
              JSON.stringify({ operationId: 'dup-op-1', accepted: true }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          );
        }
        return Promise.reject(new Error(`Unexpected request: ${target}`));
      },
    });
    await duplicateCheckRunner.start();
    expect(duplicateCompletedResult).toMatchObject({
      sessionId: originalSession.sessionId,
    });
    expect(callCount).toBe(1);

    // Restart runner 2, stop/reconcile the interrupted execution from runner 1,
    // and verify the restarted runner completes the recovered assignment cleanly.
    let runner2Ready!: () => void;
    const runner2ReadyPromise = new Promise<void>((resolve) => {
      runner2Ready = resolve;
    });
    const runner2 = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 500,
      onReady: () => runner2Ready(),
    });
    const runner2Promise = runner2.start();
    cleanups.push(() => runner2.stop());
    await runner2ReadyPromise;

    const priorExecution = srv.engine.executors.inspect(work.id).items[0];
    srv.engine.executors.stopExecution(priorExecution.id);
    await vi.waitFor(
      () => {
        const reconciled = srv.engine.executors.confirmStopped(
          priorExecution.id,
          true,
        );
        expect(reconciled.applied).toBe(true);
      },
      { timeout: 10_000 },
    );

    await vi.waitFor(
      () => {
        expect(srv.engine.run(run.id).status).toBe('completed');
      },
      { timeout: 10_000 },
    );

    expect(srv.engine.run(run.id).output).toEqual({
      summary: 'completed on call 2',
    });
    expect(callCount).toBe(2);

    await runner2.stop();
    await runner2Promise;
  });

  it('queues work while runner is offline and completes it once runner starts', async () => {
    const srv = await startTestServer();
    const workDir = tempDir('interlock-runner-offline-');
    const rootDir = join(workDir, 'workspace');
    const configPath = join(workDir, 'runner.json');
    mkdirSync(rootDir, { recursive: true });

    const adapter = makeFakeAdapter(() =>
      Promise.resolve({
        output: { summary: 'picked up after coming online' },
      }),
    );

    const paired = await pairRunner({
      url: srv.url,
      name: 'Offline Runner',
      root: rootDir,
      configPath,
      pollIntervalMs: 20,
      adapters: [adapter],
      onCode: ({ code }) => {
        void srv.adminClient.runners.approve.mutate({
          code,
          profileId: 'offline-runner',
        });
      },
    });

    const workflow = createRunnerWorkflow(srv.engine, paired.profileId);
    const { run } = srv.engine.start(workflow.id, { task: 'wait for runner' });

    // Let dispatch scan run while runner has not polled yet.
    await new Promise((resolve) => setImmediate(resolve));
    const available = srv.engine.available(run.id);
    expect(available).toHaveLength(1);
    expect(available[0].status).toBe('available');
    const offline = offlineLauncherWork(srv.store);
    expect(offline.some((item) => item.workId === available[0].id)).toBe(true);

    // Start the runner; it picks up and finishes the queued assignment.
    const runner = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 500,
    });
    const runnerPromise = runner.start();
    cleanups.push(() => runner.stop());

    await vi.waitFor(
      () => {
        expect(srv.engine.run(run.id).status).toBe('completed');
      },
      { timeout: 10_000 },
    );
    expect(srv.engine.run(run.id).output).toEqual({
      summary: 'picked up after coming online',
    });
    expect(offlineLauncherWork(srv.store)).toEqual([]);

    await runner.stop();
    await runnerPromise;
  });

  it('refuses launches requesting a path outside --root or a symlink escaping --root', async () => {
    const srv = await startTestServer();
    const workDir = tempDir('interlock-runner-root-');
    const rootDir = join(workDir, 'root');
    const outsideDir = join(workDir, 'outside');
    const configPath = join(workDir, 'runner.json');
    mkdirSync(rootDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    const symlinkEscape = join(rootDir, 'symlink-escape');
    symlinkSync(outsideDir, symlinkEscape, 'dir');

    const runSpy = vi.fn(() =>
      Promise.resolve({ output: { summary: 'should not run' } }),
    );
    const adapter = makeFakeAdapter(runSpy, 'codex');

    const paired = await pairRunner({
      url: srv.url,
      name: 'Contained Runner',
      root: rootDir,
      configPath,
      pollIntervalMs: 20,
      adapters: [adapter],
      onCode: ({ code }) => {
        void srv.adminClient.runners.approve.mutate({
          code,
          profileId: 'contained-runner',
        });
      },
    });

    const failedLaunches: Array<{ error: string; retryable: boolean }> = [];
    const runner = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 500,
      fetchImpl: (inputUrl, init) => {
        const target = requestUrl(inputUrl);
        if (target.endsWith('/fail') && typeof init?.body === 'string') {
          const parsed = JSON.parse(init.body) as {
            error: string;
            retryable: boolean;
          };
          failedLaunches.push(parsed);
        }
        return fetch(inputUrl, init);
      },
    });
    const runnerPromise = runner.start();
    cleanups.push(() => runner.stop());

    // Helper to update the runner profile's cwd to a disallowed path and start a run.
    const setProfileCwd = (cwd: string) => {
      const current = srv.engine.executors
        .profiles()
        .find((p) => p.id === paired.profileId)!;
      const { revision, ...rest } = current;
      srv.engine.executors.saveProfile({
        ...rest,
        cwd,
        expectedRevision: revision,
      });
    };

    const workflow = createRunnerWorkflow(srv.engine, paired.profileId);

    // 1. Direct path outside --root
    setProfileCwd(outsideDir);
    const runOutside = srv.engine.start(workflow.id, { task: 'outside' }).run;
    await vi.waitFor(
      () => {
        expect(
          failedLaunches.some(
            (entry) =>
              entry.retryable === false &&
              /outside runner root/i.test(entry.error),
          ),
        ).toBe(true);
      },
      { timeout: 10_000 },
    );
    srv.engine.cancel(runOutside.id);
    expect(runSpy).not.toHaveBeenCalled();

    // 2. Symlink inside --root pointing outside --root
    failedLaunches.length = 0;
    setProfileCwd(symlinkEscape);
    const runSymlink = srv.engine.start(workflow.id, { task: 'symlink' }).run;
    await vi.waitFor(
      () => {
        expect(
          failedLaunches.some(
            (entry) =>
              entry.retryable === false &&
              /outside runner root/i.test(entry.error),
          ),
        ).toBe(true);
      },
      { timeout: 10_000 },
    );
    srv.engine.cancel(runSymlink.id);
    expect(runSpy).not.toHaveBeenCalled();

    await runner.stop();
    await runnerPromise;
  });

  it('stops cleanly on 401 when the runner execute token is revoked mid-poll', async () => {
    const srv = await startTestServer();
    const workDir = tempDir('interlock-runner-revoke-');
    const rootDir = join(workDir, 'workspace');
    const configPath = join(workDir, 'runner.json');
    mkdirSync(rootDir, { recursive: true });

    const adapter = makeFakeAdapter(() =>
      Promise.resolve({ output: { ok: true } }),
    );

    let approvedTokenId = '';
    await pairRunner({
      url: srv.url,
      name: 'Revocable Runner',
      root: rootDir,
      configPath,
      pollIntervalMs: 20,
      adapters: [adapter],
      onCode: ({ code }) => {
        void (async () => {
          await srv.adminClient.runners.approve.mutate({
            code,
            profileId: 'revocable-runner',
          });
          const tokens = srv.engine.tokens.list();
          const runnerToken = tokens.find((t) =>
            t.name.includes('Revocable Runner'),
          );
          if (runnerToken) approvedTokenId = runnerToken.id;
        })();
      },
    });
    expect(approvedTokenId).toBeTruthy();

    let runnerReady!: () => void;
    const readyPromise = new Promise<void>((resolve) => {
      runnerReady = resolve;
    });

    const runner = new RemoteRunner({
      configPath,
      adapters: [adapter],
      pollWaitMs: 20_000,
      onReady: () => runnerReady(),
    });
    const stopReasonPromise = runner.start();
    cleanups.push(() => runner.stop());

    await readyPromise;
    // Wait briefly so the runner is actively inside the long-poll request.
    await new Promise((resolve) => setTimeout(resolve, 60));

    const revokedAt = Date.now();
    srv.engine.tokens.revoke(approvedTokenId);

    const stopReason = await stopReasonPromise;
    expect(Date.now() - revokedAt).toBeLessThan(3000);
    expect(stopReason).toBe('unauthorized');
    expect(runner.authError?.status).toBe(401);
  });
});
