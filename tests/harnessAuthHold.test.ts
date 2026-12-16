import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  blankDefinition,
  type ManagedExecution,
  type WorkRequest,
} from '@interlock/core';
import { Store } from '@interlock/storage';
import { Engine } from '@interlock/runtime';
import { claudeAdapter } from '../packages/runtime/src/executors/claude.js';
import { codexAdapter } from '../packages/runtime/src/executors/codex.js';
import { piAdapter } from '../packages/runtime/src/executors/pi.js';
import {
  HarnessAuthError,
  classifyHarnessError,
} from '../packages/runtime/src/executors/contracts.js';

const managedFixture = resolve('tests/fixtures/managed-harness.mjs');
const piFixture = resolve('tests/fixtures/pi-harness.mjs');
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'interlock-auth-hold-'));
  dirs.push(dir);
  return dir;
}

async function waitFor(check: () => boolean, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting for condition');
}

function makeWork(overrides: Partial<WorkRequest> = {}): WorkRequest {
  return {
    id: 'work-1',
    runId: 'run-1',
    executionId: 'exec-1',
    nodeId: 'agent',
    label: 'Review',
    prompt: 'Do the review',
    input: {},
    outputSchema: {
      type: 'object',
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
    },
    context: { mode: 'current', tools: [], skills: [], instructions: '' },
    status: 'claimed',
    attempt: 1,
    maxAttempts: 1,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('signed-out harness authentication holds (#583)', () => {
  it('recognizes signed-out authentication failures from Claude Code, Codex, and Pi', async () => {
    const cwd = tempDir();
    const baseProfile = {
      id: 'test',
      name: 'Test',
      enabled: true,
      permissions: 'standard' as const,
      tools: [] as string[],
      skills: [] as string[],
      revision: 1,
    };
    const common = {
      cwd,
      signal: new AbortController().signal,
      onSession: () => {},
      onProgress: () => {},
      request: () => Promise.resolve({ allow: true }),
    };

    // Claude Code: assistant authentication_failed + is_error result without structured_output.
    await expect(
      claudeAdapter.run({
        ...common,
        command: managedFixture,
        profile: {
          ...baseProfile,
          harness: 'claude-code',
          model: 'auth-failed',
        },
        work: makeWork(),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HarnessAuthError &&
        err.message.includes('Invalid API key') &&
        !err.message.includes(
          'completed without a structured assignment result',
        ),
    );

    // Claude Code: HTTP 401 result without assistant.error.
    await expect(
      claudeAdapter.run({
        ...common,
        command: managedFixture,
        profile: {
          ...baseProfile,
          harness: 'claude-code',
          model: 'auth-401-result',
        },
        work: makeWork(),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HarnessAuthError &&
        err.message.includes('Not logged in'),
    );

    // Codex: failed turn with 401 Unauthorized.
    await expect(
      codexAdapter.run({
        ...common,
        command: managedFixture,
        profile: {
          ...baseProfile,
          harness: 'codex',
          model: 'auth-failed',
        },
        work: makeWork(),
      }),
    ).rejects.toBeInstanceOf(HarnessAuthError);

    // Pi: assistant error stopReason with 401 / missing API key.
    await expect(
      piAdapter.run({
        ...common,
        command: piFixture,
        profile: {
          ...baseProfile,
          harness: 'pi',
          model: 'fixture/model',
        },
        work: makeWork({ prompt: 'AUTH_FAILED' }),
      }),
    ).rejects.toBeInstanceOf(HarnessAuthError);

    // HarnessAuthError never classifies as missing_result or transient.
    expect(
      classifyHarnessError(new HarnessAuthError('Invalid API key')),
    ).toEqual({
      errorClass: 'permanent',
      retryable: false,
      reason: 'Invalid API key',
    });
  });

  it.each(['reconcile', 'resume'] as const)(
    'pauses a signed-out Claude Code step for a person without spending an attempt and continues via %s after sign-in',
    async (resumeMode) => {
      const cwd = tempDir();
      const store = new Store(':memory:');
      const engine = new Engine(store, cwd);
      try {
        await engine.executors.manage({
          action: 'save',
          profile: {
            id: 'claude-code',
            name: 'Claude Code',
            harness: 'claude-code',
            enabled: true,
            command: managedFixture,
            cwd,
            model: 'auth-until-signed-in',
            permissions: 'standard',
            expectedRevision: 0,
          },
        });
        const def = blankDefinition();
        const agent = def.nodes.find((n) => n.kind === 'agent');
        if (agent?.kind === 'agent') {
          agent.executor = 'claude-code';
          agent.maxAttempts = 1;
          agent.outputSchema = {
            type: 'object',
            properties: { ok: { type: 'boolean' } },
            required: ['ok'],
          };
        }
        const wf = engine.create('Auth hold workflow', '', def);
        engine.publish(wf.id);
        engine.executors.start([claudeAdapter]);

        const started = engine.start(wf.id, {});
        const runId = started.run.id;

        // Wait until the signed-out harness puts the assignment into a credentials hold.
        await waitFor(() => {
          const work = store.work(undefined, runId)[0];
          const exec = store.list<ManagedExecution>('managedExecutions')[0];
          return (
            work?.status === 'held' &&
            exec?.state === 'needs_human' &&
            Boolean(exec.endedAt)
          );
        });

        // The run did NOT fail and spent ZERO failure attempts.
        expect(engine.run(runId).status).toBe('waiting');
        const work = store.work(undefined, runId)[0];
        expect(work.status).toBe('held');
        expect(work.failureCount ?? 0).toBe(0);
        expect(work.heldClaimCount).toBe(1);
        expect(work.hold?.category).toBe('credentials');
        expect(work.hold?.reason).toContain('Sign in to Claude Code');
        expect(work.hold?.reason).toContain('Invalid API key');
        expect(work.hold?.reason).not.toContain(
          'completed without a structured assignment result',
        );

        // Run projection shows person attention with sign-in message.
        const projection = engine.projectRun(runId);
        expect(projection.actor).toBe('person');
        expect(projection.waiting?.kind).toBe('human_request');
        expect(projection.waiting?.detail.message).toContain(
          'Sign in to Claude Code',
        );

        // Person request screen surfaces "Sign in to Claude Code".
        const requests = engine.requests.current();
        expect(requests).toHaveLength(1);
        expect(requests[0].label).toBe('Sign in to Claude Code');
        const detail = engine.requests.get(requests[0].target);
        expect(detail).toMatchObject({
          kind: 'recovery',
          recoveryKind: 'auth',
          question: 'Sign in to Claude Code',
          state: 'open',
        });

        // doctor flags the auth-held execution.
        const report = await engine.doctor();
        const authCheck = report.checks.find(
          (c) => c.name === 'Executions waiting for harness sign-in',
        );
        expect(authCheck).toMatchObject({
          category: 'blockers',
          status: 'warn',
        });
        expect(authCheck?.remediation).toContain('Sign in to Claude Code');

        // Simulate signing in, then resume via reconcile or manageWorkHold.
        writeFileSync(join(cwd, '.signed-in'), 'ok');
        const exec = store.list<ManagedExecution>('managedExecutions')[0];
        if (resumeMode === 'reconcile') {
          await engine.executors.manage({
            action: 'reconcile',
            executionId: exec.id,
            confirmStopped: true,
          });
        } else {
          engine.manageWorkHold({
            action: 'resume',
            workId: work.id,
            expectedAttempt: work.attempt,
            expectedRevision: work.holdRevision ?? 0,
            actor: 'person',
          });
        }

        // The step runs again and completes the workflow with no work lost.
        await waitFor(() => engine.run(runId).status === 'completed');
        expect(engine.run(runId).output).toMatchObject({ ok: true });
        expect(store.work(undefined, runId)[0].failureCount ?? 0).toBe(0);
      } finally {
        await engine.executors.stop();
        engine.stop();
        store.close();
      }
    },
  );
});
