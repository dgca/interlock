import { expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { chmodSync } from 'node:fs';
import {
  composePrompt,
  executorProfileSchema,
  type WorkRequest,
} from '@interlock/core';
import { claudeAdapter } from '../packages/runtime/src/executors/claude';
import { codexAdapter } from '../packages/runtime/src/executors/codex';
import {
  HarnessModelError,
  HarnessResultError,
} from '../packages/runtime/src/executors/contracts';
import { codexResult } from '../packages/runtime/src/executors/codexResult';
import { assertOwnPropertyContract } from '@interlock/core';
import { interlockTools } from '../packages/runtime/src/executors/interlockTools';
import { toolCallToken } from '../packages/runtime/src/toolCalls';

const command = fileURLToPath(
  new URL('./fixtures/managed-harness.mjs', import.meta.url),
);
chmodSync(command, 0o755);
const work: WorkRequest = {
  executionId: 'execution',
  label: 'Test',
  status: 'claimed',
  attempt: 1,
  maxAttempts: 1,
  createdAt: new Date().toISOString(),
  id: 'work',
  runId: 'run',
  nodeId: 'agent',
  prompt: composePrompt('Return whether the test action was allowed', []),
  input: { test: true },
  context: { mode: 'fresh', instructions: '', tools: [], skills: [] },
  outputSchema: {
    type: 'object',
    properties: { ok: { type: 'boolean' } },
    required: ['ok'],
  },
};

it('keeps the Claude SDK session and result after a large assistant event', async () => {
  const ids: string[] = [];
  const userMessages: string[] = [];
  const result = await claudeAdapter.run({
    command,
    cwd: process.cwd(),
    work: {
      ...work,
      context: { ...work.context, mode: 'current', continuityGroup: 'author' },
    },
    sessionId: 'existing-native-session',
    profile: executorProfileSchema.parse({
      id: 'claude-code',
      harness: 'claude-code',
      name: 'Claude',
      model: 'large-assistant-event',
    }),
    signal: new AbortController().signal,
    onSession: (id) => ids.push(id),
    onTranscript: ({ kind, text }) => {
      if (kind === 'user' && text) userMessages.push(text);
    },
    onProgress() {},
    request: () => Promise.resolve({ allow: false }),
  });
  expect(ids).toEqual(['existing-native-session']);
  expect(userMessages[0]).toContain(work.prompt);
  expect(result.output).toEqual({ ok: true });
});

it('recovers a Codex result with trailing prose without changing the contract', async () => {
  const contract = {
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      path: { type: 'string', pattern: '^(?!/).+' },
    },
    required: ['ok'],
    additionalProperties: false,
    allOf: [{ properties: { ok: { const: false } } }],
  };
  const assignment = { ...work, outputSchema: contract };
  const userMessages: string[] = [];
  const result = await codexAdapter.run({
    command,
    cwd: process.cwd(),
    work: assignment,
    profile: executorProfileSchema.parse({
      id: 'codex',
      harness: 'codex',
      name: 'Codex',
      model: 'schema-fallback',
    }),
    signal: new AbortController().signal,
    onSession() {},
    onTranscript: ({ kind, text }) => {
      if (kind === 'user' && text) userMessages.push(text);
    },
    onProgress() {},
    request: async () => ({ allow: true }),
  });
  expect(result.output).toEqual({ ok: true });
  expect(userMessages[0]).toContain(work.prompt);
  // Transport must not weaken runtime acceptance or require the optional path.
  expect(() =>
    assertOwnPropertyContract(contract, result.output, 'Result'),
  ).toThrow();
  expect(() =>
    assertOwnPropertyContract(contract, { ok: false }, 'Result'),
  ).not.toThrow();
  expect(assignment.outputSchema).toBe(contract);
});

it('uses native schemas for strict contracts and preserves arbitrary JSON through fallback', () => {
  const strict = {
    type: 'object',
    properties: { ok: { type: 'boolean' } },
    required: ['ok'],
    additionalProperties: false,
  };
  expect(
    codexResult({ ...work, outputSchema: strict }).schema.properties.result,
  ).toBe(strict);
  const fallback = codexResult({ ...work, outputSchema: {} });
  for (const value of [null, false, 12, 'text', { extra: 1 }, [1, 2]])
    expect(fallback.decode(JSON.stringify(value))).toEqual(value);
  expect(fallback.decode('[1,2] stray prose')).toEqual([1, 2]);
  expect(fallback.decode('{"ok":true} take')).toEqual({ ok: true });
  for (const malformed of [
    '{bad',
    '{"ok":} take',
    '{"ok":true} {"ok":false}',
    '{"ok":true} true',
    '42 extra',
  ])
    expect(() => fallback.decode(malformed)).toThrow(/invalid encoded/);
  expect(() => fallback.decode({ ok: true })).toThrow(/JSON string/);
});
it.each([claudeAdapter, codexAdapter])(
  'classifies an early $id model refusal but preserves ordinary failure after task actions',
  async (adapter) => {
    for (const model of ['model-refusal', 'late-model-refusal']) {
      const result = adapter.run({
        command,
        cwd: process.cwd(),
        work,
        profile: executorProfileSchema.parse({
          id: adapter.id,
          harness: adapter.id,
          name: adapter.id,
          model,
        }),
        signal: new AbortController().signal,
        onSession() {},
        onProgress() {},
        request: async () => ({ allow: true }),
      });
      await expect(result).rejects.toBeInstanceOf(
        model === 'model-refusal' ? HarnessModelError : HarnessResultError,
      );
    }
  },
);
it.each([claudeAdapter, codexAdapter])(
  'discovers $id models without starting a task',
  async (adapter) => {
    const catalog = await adapter.models!({
      command,
      cwd: process.cwd(),
      signal: new AbortController().signal,
    });
    expect(catalog.models[0]).toMatchObject({
      id: 'fixture-model',
      name: 'Fixture Model',
      effortLevels: ['low', 'high'],
    });
    expect(catalog.models).toHaveLength(adapter.id === 'codex' ? 2 : 1);
  },
);
it.each([claudeAdapter, codexAdapter])(
  'bridges $id native protocol, explicit permissions and structured results without a provider',
  async (adapter) => {
    const sessions: string[] = [],
      requests: string[] = [];
    const detection = await adapter.detect(command);
    expect(detection.status).toBe('detected');
    const result = await adapter.run({
      command,
      cwd: process.cwd(),
      work,
      profile: executorProfileSchema.parse({
        id: adapter.id,
        harness: adapter.id,
        name: adapter.id,
      }),
      signal: new AbortController().signal,
      onSession: (id) => sessions.push(id),
      onProgress: () => {},
      request: async (q) => {
        if (adapter.id === 'codex') {
          expect(q.commandLength).toBe('test command'.length);
          expect(q.detail.slice(-q.commandLength!)).toBe('test command');
        }
        requests.push(q.detail);
        return { allow: true };
      },
    });
    expect(sessions).toHaveLength(1);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain('test command');
    expect(result.output).toEqual({ ok: true });
    expect(result.usage?.[0]).toMatchObject({
      inputTokens: 13,
      outputTokens: 4,
      cachedInputTokens: 2,
      reasoningOutputTokens: 1,
    });
  },
  15000,
);
it.each([claudeAdapter, codexAdapter])(
  'preserves explicit denial through $id',
  async (adapter) => {
    const result = await adapter.run({
      command,
      cwd: process.cwd(),
      work,
      profile: executorProfileSchema.parse({
        id: adapter.id,
        harness: adapter.id,
        name: adapter.id,
      }),
      signal: new AbortController().signal,
      onSession: () => {},
      onProgress: () => {},
      request: async () => ({ allow: false }),
    });
    expect(result.output).toEqual({ ok: false });
  },
  15000,
);
it.each([claudeAdapter, codexAdapter])(
  'cancels $id while waiting for the model',
  async (adapter) => {
    const abort = new AbortController();
    let entered!: () => void;
    const ready = new Promise<void>((r) => {
      entered = r;
    });
    const result = adapter.run({
      command,
      cwd: process.cwd(),
      work,
      profile: executorProfileSchema.parse({
        id: adapter.id,
        harness: adapter.id,
        name: adapter.id,
        model: 'wait',
      }),
      signal: abort.signal,
      onSession: () => {},
      onProgress: () => {},
      request: async () => {
        entered();
        return { allow: true };
      },
    });
    const rejected = expect(result).rejects.toThrow();
    await ready;
    abort.abort();
    await rejected;
  },
  15000,
);

it.each([
  'file-approval',
  'file-missing',
  'file-grant',
  'secret-question',
  'foreign-event',
])(
  'handles Codex %s with complete, scoped approval details',
  async (model) => {
    const requests: Array<{ detail?: string }> = [];
    const result = await codexAdapter.run({
      command,
      cwd: process.cwd(),
      work,
      profile: executorProfileSchema.parse({
        id: 'codex',
        harness: 'codex',
        name: 'Codex',
        model,
      }),
      signal: new AbortController().signal,
      onSession: () => {},
      onProgress: () => {},
      request: async (request) => {
        requests.push(request);
        return { allow: true };
      },
    });
    if (model === 'file-approval') {
      expect(requests).toHaveLength(1);
      expect(requests[0].detail).toContain('example.txt');
      expect(requests[0].detail).toContain('old');
      expect(result.output).toEqual({ ok: true });
    } else if (model === 'foreign-event') {
      expect(result.output).toEqual({ ok: true });
    } else {
      expect(requests).toHaveLength(0);
      expect(result.output).toEqual({ ok: false });
    }
  },
  15000,
);

it.each([claudeAdapter, codexAdapter])(
  'drains diagnostic floods from $id without stalling',
  async (adapter) => {
    const abort = new AbortController(),
      timer = setTimeout(() => abort.abort(), 4000);
    try {
      const result = await adapter.run({
        command,
        cwd: process.cwd(),
        work,
        profile: executorProfileSchema.parse({
          id: adapter.id,
          harness: adapter.id,
          name: adapter.id,
          model: 'diagnostic-flood',
        }),
        signal: abort.signal,
        onSession: () => {},
        onProgress: () => {},
        request: async () => ({ allow: false }),
      });
      expect(result.output).toEqual({ ok: false });
    } finally {
      clearTimeout(timer);
      abort.abort();
    }
  },
  15000,
);
it.each([claudeAdapter, codexAdapter])(
  'resumes the exact owned native session through $id',
  async (adapter) => {
    const ids: string[] = [];
    const result = await adapter.run({
      command,
      cwd: process.cwd(),
      work: {
        ...work,
        context: {
          ...work.context,
          mode: 'current',
          continuityGroup: 'author',
        },
      },
      sessionId: 'existing-native-session',
      profile: executorProfileSchema.parse({
        id: adapter.id,
        harness: adapter.id,
        name: adapter.id,
      }),
      signal: new AbortController().signal,
      onSession: (id) => ids.push(id),
      onProgress: () => {},
      request: async () => ({ allow: false }),
    });
    expect(ids).toEqual(['existing-native-session']);
    expect(result.output).toEqual({ ok: false });
  },
  15000,
);

it.each(
  [claudeAdapter, codexAdapter].flatMap((adapter) =>
    // An unresolved level must fail narrow: adapters treat it as Standard.
    (['read-only', 'standard', 'full-access', undefined] as const).flatMap(
      (permissions) =>
        [false, true].map((folder) => ({ adapter, permissions, folder })),
    ),
  ),
)(
  'maps $adapter.id $permissions into native controls (run folder: $folder)',
  async ({ adapter, permissions, folder }) => {
    const mode = permissions ?? 'standard';
    const requests: unknown[] = [];
    const result = await adapter.run({
      command,
      cwd: process.cwd(),
      work: folder
        ? {
            ...work,
            runFolder: {
              state: 'available',
              path: '/library/runs/run',
              scope: 'engine-host',
              runId: work.runId,
              generation: 'fixture',
              library: 'fixture',
            },
          }
        : work,
      profile: executorProfileSchema.parse({
        id: adapter.id,
        harness: adapter.id,
        name: adapter.id,
        permissions,
        model: 'permissions-' + mode,
      }),
      signal: new AbortController().signal,
      onSession: () => {},
      onProgress: () => {},
      request: async (request) => {
        requests.push(request);
        return { allow: false };
      },
    });
    expect(result.output).toEqual({ ok: mode === 'full-access' });
    expect(requests).toHaveLength(mode === 'standard' ? 1 : 0);
    // The policy judges the same action each harness asks about.
    if (mode === 'standard')
      expect(requests[0]).toHaveProperty('action', {
        kind: 'command',
        command: 'test command',
        cwd: process.cwd(),
      });
  },
  15000,
);

it('allows Claude Code StructuredOutput while denying Bash in read-only mode', async () => {
  const requests: unknown[] = [];
  const result = await claudeAdapter.run({
    command,
    cwd: process.cwd(),
    work: {
      ...work,
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          bashHookDenied: { type: 'boolean' },
          bashCanUseDenied: { type: 'boolean' },
          structuredHookAllowed: { type: 'boolean' },
          structuredCanUseAllowed: { type: 'boolean' },
        },
        required: ['ok'],
      },
    },
    profile: executorProfileSchema.parse({
      id: 'claude-code',
      harness: 'claude-code',
      name: 'Claude Code',
      permissions: 'read-only',
      model: 'read-only-structured-output',
    }),
    signal: new AbortController().signal,
    onSession: () => {},
    onProgress: () => {},
    request: (request) => {
      requests.push(request);
      return Promise.resolve({ allow: true });
    },
  });
  expect(requests).toHaveLength(0);
  expect(result.output).toEqual({
    ok: true,
    bashHookDenied: true,
    bashCanUseDenied: true,
    structuredHookAllowed: true,
    structuredCanUseAllowed: true,
  });
}, 15000);

it.each([claudeAdapter, codexAdapter])(
  'passes explicit effort through $id native protocol',
  async (adapter) => {
    const result = await adapter.run({
      command,
      cwd: process.cwd(),
      work,
      profile: executorProfileSchema.parse({
        id: adapter.id,
        harness: adapter.id,
        name: adapter.id,
        model: 'effort-check',
        effort: 'high',
      }),
      signal: new AbortController().signal,
      onSession: () => {},
      onProgress: () => {},
      request: async () => ({ allow: true }),
    });
    expect(result.output).toEqual({ ok: true });
  },
);

/** Interlock's tools over a fake engine that records what reached it. */
function ownTools() {
  const writes: unknown[] = [];
  const tools = interlockTools(
    {
      run: () => ({ memoryCapture: {} }) as never,
      memory: {
        work: (q) => {
          writes.push(q);
          return { status: 'pending', message: 'Saved for review.' };
        },
      },
      callTool: () => Promise.resolve({}),
    },
    { ...work, token: 'claim-token-534' },
    'standard',
  )!;
  return { tools, writes };
}

it.each([claudeAdapter, codexAdapter])(
  'saves a note through Interlock tools attached to $id without exposing a credential',
  async (adapter) => {
    const { tools, writes } = ownTools();
    const transcript: string[] = [];
    const states: unknown[] = [];
    const result = await adapter.run({
      command,
      cwd: process.cwd(),
      work: { ...work, token: 'claim-token-534' },
      profile: executorProfileSchema.parse({
        id: adapter.id,
        harness: adapter.id,
        name: adapter.id,
        model: 'interlock-tools',
        permissions: 'standard',
      }),
      signal: new AbortController().signal,
      onSession: () => {},
      onProgress: () => {},
      onTranscript: (event) => transcript.push(event.text ?? ''),
      // Interlock's own tools never wait for a person.
      request: () =>
        Promise.reject(new Error('Interlock tools must not ask for approval')),
      interlockTools: tools,
      onInterlockTools: (state) => states.push(state),
    });
    expect(writes).toEqual([
      {
        action: 'write',
        workId: 'work',
        token: 'claim-token-534',
        content: 'Fixture note',
      },
    ]);
    expect(result.output).toMatchObject({
      ok: true,
      tool: JSON.stringify({ status: 'pending', message: 'Saved for review.' }),
      leak: false,
    });
    // Codex refused a call that did not name this session's thread.
    if (adapter === codexAdapter)
      expect(result.output).toMatchObject({ strayRefused: true });
    expect(states).toEqual([
      { state: 'attached', tools: ['save_memory_note'] },
    ]);
    const recorded = transcript.join('\n');
    expect(recorded).toContain(
      adapter === codexAdapter
        ? 'your interlock_save_memory_note tool'
        : 'your mcp__interlock_assignment__save_memory_note tool',
    );
    expect(recorded).not.toContain('claim-token');
    expect(recorded).not.toContain(toolCallToken('claim-token-534'));
  },
);

it('runs Codex as before when it rejects dynamic tools', async () => {
  const { tools, writes } = ownTools();
  const states: unknown[] = [];
  const result = await codexAdapter.run({
    command,
    cwd: process.cwd(),
    work: { ...work, token: 'claim-token-534' },
    profile: executorProfileSchema.parse({
      id: 'codex',
      harness: 'codex',
      name: 'Codex',
      model: 'no-dynamic-tools',
    }),
    signal: new AbortController().signal,
    onSession: () => {},
    onProgress: () => {},
    request: () => Promise.resolve({ allow: true }),
    interlockTools: tools,
    onInterlockTools: (state) => states.push(state),
  });
  // The prompt says nothing about tools the session does not have.
  expect(result.output).toEqual({ ok: true, prompt: false });
  expect(writes).toEqual([]);
  expect(states).toEqual([
    {
      state: 'unavailable',
      tools: ['save_memory_note'],
      reason: 'Codex rejected dynamic tools: dynamicTools is not supported',
    },
  ]);
});

it('leaves Interlock tools out when Claude Code reports their server failed', async () => {
  const { tools, writes } = ownTools();
  const transcript: string[] = [];
  const states: unknown[] = [];
  const result = await claudeAdapter.run({
    command,
    cwd: process.cwd(),
    work: { ...work, token: 'claim-token-534' },
    profile: executorProfileSchema.parse({
      id: 'claude-code',
      harness: 'claude-code',
      name: 'Claude Code',
      model: 'interlock-tools-failed',
      permissions: 'standard',
    }),
    signal: new AbortController().signal,
    onSession: () => {},
    onProgress: () => {},
    onTranscript: (event) => transcript.push(event.text ?? ''),
    request: () => Promise.reject(new Error('Must not ask for approval')),
    interlockTools: tools,
    onInterlockTools: (state) => states.push(state),
  });
  // The fixture's call to the unconfirmed tool was refused, not approved.
  expect(result.output).toMatchObject({ ok: true });
  expect(writes).toEqual([]);
  expect(states).toEqual([
    {
      state: 'unavailable',
      tools: ['save_memory_note'],
      reason: 'interlock_assignment is failed: fixture failure',
    },
  ]);
  expect(transcript.join('\n')).not.toContain('save_memory_note');
});

/** A Codex run with Interlock's note tool, recording tool state and writes. */
function codexWithTools(model: string, sessionId?: string) {
  const { tools, writes } = ownTools();
  const states: unknown[] = [];
  const result = codexAdapter.run({
    command,
    cwd: process.cwd(),
    work: { ...work, token: 'claim-token-534' },
    ...(sessionId ? { sessionId } : {}),
    profile: executorProfileSchema.parse({
      id: 'codex',
      harness: 'codex',
      name: 'Codex',
      model,
    }),
    signal: new AbortController().signal,
    onSession: () => {},
    onProgress: () => {},
    request: () => Promise.resolve({ allow: true }),
    interlockTools: tools,
    onInterlockTools: (state) => states.push(state),
  });
  return { result, states, writes };
}

it('surfaces an unrelated Codex thread error instead of blaming dynamic tools', async () => {
  const { result, states } = codexWithTools('unknown-model');
  await expect(result).rejects.toThrow('model unknown-model not found');
  expect(states).toEqual([]);
});

it('keeps answering Interlock tools on a resumed Codex thread without describing them', async () => {
  const { result, states, writes } = codexWithTools(
    'interlock-tools-resume',
    'existing-thread',
  );
  expect(await result).toMatchObject({ output: { ok: true, prompt: false } });
  expect(writes).toHaveLength(1);
  expect(states).toEqual([
    {
      state: 'unavailable',
      tools: ['save_memory_note'],
      reason:
        'Codex attaches dynamic tools only when a thread starts; calls from the resumed thread are still answered',
    },
  ]);
});
