import { afterEach, describe, expect, it } from 'vitest';
import {
  blankDefinition,
  nodeSchema,
  scriptRetrySchema,
  type Run,
  type WorkflowDefinition,
} from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { decideScriptRetry } from '../packages/runtime/src/scriptRetry';
import { classifyHarnessError } from '../packages/runtime/src/executors/contracts';

const engines: Engine[] = [];

afterEach(() => {
  for (const engine of engines.splice(0)) {
    engine.stop();
    engine.store.close();
  }
});

function setup() {
  const engine = new Engine(new Store(':memory:'), process.cwd());
  engines.push(engine);
  return engine;
}

function scriptDef(
  command: string,
  transientRetry: Record<string, unknown>,
): WorkflowDefinition {
  const def = blankDefinition();
  def.nodes[1] = nodeSchema.parse({
    id: 'agent',
    label: 'Work',
    kind: 'script',
    language: 'javascript',
    command,
    transientRetry,
  });
  return def;
}

async function settle(
  engine: Engine,
  runId: string,
  expected: Run['status'] = 'completed',
) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    engine.pump();
    const run = engine.run(runId);
    if (['completed', 'failed', 'cancelled'].includes(run.status)) {
      expect(run.status, run.error).toBe(expected);
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Run ${runId} did not settle`);
}

describe('Script retryExitCodes and Script-specific failure classification (#590)', () => {
  it('validates retryExitCodes bounds in scriptRetrySchema', () => {
    expect(
      scriptRetrySchema.parse({
        maxRetries: 2,
        retryExitCodes: [28, 56],
      }).retryExitCodes,
    ).toEqual([28, 56]);
    expect(
      scriptRetrySchema.safeParse({ maxRetries: 1, retryExitCodes: [0] })
        .success,
    ).toBe(false);
    expect(
      scriptRetrySchema.safeParse({ maxRetries: 1, retryExitCodes: [256] })
        .success,
    ).toBe(false);
    expect(
      scriptRetrySchema.safeParse({
        maxRetries: 1,
        retryExitCodes: Array.from({ length: 33 }, (_, i) => i + 1),
      }).success,
    ).toBe(false);
  });

  it('retries listed retryExitCodes in every retryOn mode, ignoring stderr wording and duplicate detection', async () => {
    for (const retryOn of ['signal', 'recognized', 'any'] as const) {
      const engine = setup();
      const wf = engine.create(
        `Retry codes (${retryOn})`,
        '',
        scriptDef(
          `
            const attempt = Number(process.env.INTERLOCK_ATTEMPT);
            if (attempt <= 2) {
              console.error('HTTP 401 unauthorized');
              process.exit(28);
            }
            return { attempt };
          `,
          {
            maxRetries: 3,
            initialBackoffMs: 0,
            retryOn,
            retryExitCodes: [28, 56],
          },
        ),
      );
      engine.publish(wf.id);
      const { run } = engine.start(wf.id, null);
      const completed = await settle(engine, run.id, 'completed');
      expect(completed.output).toEqual({ attempt: 3 });
      const exec = completed.executions.find((e) => e.nodeId === 'agent')!;
      expect(exec.scriptRetry?.retries).toBe(2);
      expect(exec.scriptRetry?.receipts).toEqual([
        expect.objectContaining({
          attempt: 1,
          decision: 'retry',
          layer: 'signal',
          reason: 'Exit 28 is listed in retryExitCodes',
        }),
        expect.objectContaining({
          attempt: 2,
          decision: 'retry',
          layer: 'signal',
          reason: 'Exit 28 is listed in retryExitCodes',
        }),
      ]);
    }
  });

  it('does not retry bare-word false transients or model-provider-only errors for Scripts', () => {
    const policy = {
      maxRetries: 3,
      initialBackoffMs: 1000,
      retryOn: 'recognized' as const,
    };
    for (const stderr of [
      'Error: invalid config: timeout must be a number',
      'Error: rate limit must be a positive integer',
      'Info: connection closed cleanly after reading 0 bytes',
      'Error: timed out waiting for user confirmation',
      'Error: context length exceeded for summary field',
      'Error: content policy check disabled in config',
      'Error: insufficient_quota flag is deprecated',
    ]) {
      const decision = decideScriptRetry({
        policy,
        outcome: { kind: 'exit', exitCode: 1, stdout: '', stderr },
        errorText: stderr,
      });
      expect(decision.retry, stderr).toBe(false);
      expect(decision.layer, stderr).toBe('unrequested');
    }
  });

  it('retries concrete Script network, HTTP, and lock failures even after earlier cleanup/permission warnings', () => {
    const policy = {
      maxRetries: 3,
      initialBackoffMs: 1000,
      retryOn: 'recognized' as const,
    };
    for (const stderr of [
      'cleanup: rm: permission denied\nfatal: ECONNRESET',
      'warning: HTTP 403 on optional cache\nfatal: ECONNRESET',
      'curl: (28) connect timed out after 5000ms',
      'Error: read timed out while streaming response',
      'Error: socket hang up',
      'fetch failed: EAI_AGAIN api.example.com',
      'HTTP/1.1 429 Too Many Requests',
      'upstream returned status code: 503',
      'SQLITE_BUSY: database is locked',
      'lock wait timeout exceeded',
    ]) {
      const decision = decideScriptRetry({
        policy,
        outcome: { kind: 'exit', exitCode: 1, stdout: '', stderr },
        errorText: stderr,
      });
      expect(decision.retry, stderr).toBe(true);
      expect(decision.layer, stderr).toBe('classifier');
    }
  });

  it('stops on concrete HTTP 400/401/403 when it is the most recent matching line', () => {
    const policy = {
      maxRetries: 3,
      initialBackoffMs: 1000,
      retryOn: 'any' as const,
    };
    for (const stderr of [
      'HTTP 400 Bad Request',
      'HTTP/2 401 Unauthorized',
      'status: 403',
      'warning: ECONNRESET, retrying\nHTTP 401 Unauthorized',
      'HTTP 401 while handling ECONNRESET',
    ]) {
      const decision = decideScriptRetry({
        policy,
        outcome: { kind: 'exit', exitCode: 1, stdout: '', stderr },
        errorText: stderr,
      });
      expect(decision.retry, stderr).toBe(false);
      expect(decision.layer, stderr).toBe('permanent');
    }
    const stalePermanent = [
      'HTTP 401 Unauthorized',
      ...Array.from({ length: 11 }, (_, i) => `step ${i}`),
    ].join('\n');
    const outsideWindow = decideScriptRetry({
      policy: { maxRetries: 2, initialBackoffMs: 0, retryOn: 'recognized' },
      outcome: {
        kind: 'exit',
        exitCode: 1,
        stdout: '',
        stderr: stalePermanent,
      },
      errorText: stalePermanent,
    });
    expect(outsideWindow.retry).toBe(false);
    expect(outsideWindow.layer).toBe('unrequested');
  });

  it('leaves Agent harness error classification unchanged', () => {
    expect(
      classifyHarnessError(new Error('request timeout while calling API')),
    ).toMatchObject({ errorClass: 'transient', retryable: true });
    expect(classifyHarnessError(new Error('rate limit reached'))).toMatchObject(
      { errorClass: 'transient', retryable: true },
    );
    expect(
      classifyHarnessError(new Error('context length exceeded')),
    ).toMatchObject({ errorClass: 'permanent', retryable: false });
    expect(
      classifyHarnessError(new Error('permission denied on resource')),
    ).toMatchObject({ errorClass: 'permanent', retryable: false });
  });
});
