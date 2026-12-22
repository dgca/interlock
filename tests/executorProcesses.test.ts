import { expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { JsonLinesProcess } from '../packages/runtime/src/executors/process';
import { HarnessLines } from '../packages/runtime/src/executors/harnessLines';
import { executeSubprocessTurn } from '../packages/runtime/src/executors/custom';

it('counts UTF-8 bytes per line, including split characters and adjacent messages', () => {
  const lines = new HarnessLines();
  const max = 16 * 1024 * 1024;
  const first = Buffer.alloc(max - 4, 'a');
  const emoji = Buffer.from('🌱');
  expect([...lines.read(first)]).toEqual([]);
  expect([...lines.read(emoji.subarray(0, 2))]).toEqual([]);
  const result = [
    ...lines.read(
      Buffer.concat([emoji.subarray(2), Buffer.from('\n{}\n[]\n')]),
    ),
  ];
  expect(result[0]).toHaveLength(max - 2);
  expect(result[0].endsWith('🌱')).toBe(true);
  expect(result.slice(1)).toEqual(['{}', '[]']);
});

it.each(['', '\n'])(
  'rejects one byte over before parsing or delivering later lines (%j)',
  (suffix) => {
    const lines = new HarnessLines();
    expect([...lines.read(Buffer.alloc(16 * 1024 * 1024 - 1, 'a'))]).toEqual(
      [],
    );
    expect(() => lines.read(Buffer.from('é' + suffix)).next()).toThrow(
      'exceeded 16 MiB',
    );
  },
);

it('preserves UTF-8 split across writes in a custom turn envelope', async () => {
  const result = await executeSubprocessTurn({
    command: String.raw`printf '{"output":"\360\237'; sleep 0.1; printf '\214\261"}'`,
    tokens: {},
    cwd: process.cwd(),
    payload: {},
    signal: new AbortController().signal,
  });
  expect(result.output).toBe('🌱');
});

it('accepts a large harness reply and continues processing responses', async () => {
  const rpc = new JsonLinesProcess(
    process.execPath,
    [
      '-e',
      `
      require('node:readline').createInterface({input: process.stdin}).on('line', line => {
        const {id, method} = JSON.parse(line);
        const result = method === 'thread/resume' ? { turns: ['x'.repeat(8 * 1024 * 1024)] } : 'ok';
        process.stdout.write(JSON.stringify({id, result}) + '\\n');
      });
    `,
    ],
    process.cwd(),
  );
  try {
    const reply = (await rpc.request('thread/resume', {})) as {
      turns: string[];
    };
    expect(reply.turns[0]).toHaveLength(8 * 1024 * 1024);
    expect(await rpc.request('ping', {})).toBe('ok');
  } finally {
    await rpc.close();
  }
});

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
it.each(['stay', 'exit'])(
  'stops descendants even when the harness leader can %s',
  async (mode) => {
    const rpc = new JsonLinesProcess(
      process.execPath,
      [
        fileURLToPath(
          new URL('./fixtures/managed-descendants.mjs', import.meta.url),
        ),
        mode,
      ],
      process.cwd(),
    );
    const ended = rpc.ended().catch(() => {});
    let child!: number, leader!: number;
    const ready = new Promise<void>((resolve) => {
      rpc.onMessage = (m) => {
        child = m.params.pid;
        leader = m.params.leader;
        resolve();
      };
    });
    try {
      await ready;
      if (mode === 'exit') await ended;
      await rpc.close();
      await vi.waitFor(() => expect(alive(child)).toBe(false), {
        timeout: 1000,
      });
    } finally {
      try {
        process.kill(-leader, 'SIGKILL');
      } catch {}
      try {
        process.kill(child, 'SIGKILL');
      } catch {}
    }
  },
  10000,
);
