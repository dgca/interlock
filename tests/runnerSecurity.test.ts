import { afterEach, describe, expect, it } from 'vitest';
import { blankDefinition, definitionSchema } from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { nativeAdapters } from '../packages/runtime/src/executors/native';
import { createApp } from '../packages/server/src/app';
import {
  developmentConnection,
  type ConnectionConfig,
} from '../packages/server/src/connection';
import { SlidingWindowRateLimiter } from '../packages/server/src/sessions';

const BOOTSTRAP_TOKEN = 'bootstrap-runner-security-token-1234567890';
const PUBLIC_ORIGIN = 'https://interlock-runner-sec.example.test';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn();
});

function createFixture(now?: () => number) {
  const store = new Store(':memory:');
  const engine = new Engine(store, process.cwd(), {
    clock: now ? { now } : undefined,
  });
  engine.executors.start(nativeAdapters);
  const connection: ConnectionConfig = {
    ...developmentConnection(),
    engineUrl: PUBLIC_ORIGIN,
    publicUrlConfigured: true,
    hosted: true,
    requireToken: true,
    token: BOOTSTRAP_TOKEN,
  };
  const pairRateLimiter = new SlidingWindowRateLimiter(5, 60_000, now);
  const app = createApp(
    engine,
    connection,
    {
      host: '127.0.0.1',
      internalOrigin: 'http://127.0.0.1:4310',
      publicUrl: PUBLIC_ORIGIN,
    },
    { pairRateLimiter },
  );
  cleanups.push(async () => {
    await engine.executors.stop();
    engine.stop();
    store.close();
  });
  return { store, engine, app };
}

describe('remote runner security & lifecycle regressions', () => {
  it('revokes displaced execute token on re-pairing and deduplicates distinct machines with the same name', async () => {
    const { engine, app } = createFixture();
    const p1 = engine.executors.runners.request({
      name: 'Build Box',
      clientId: 'machine-a',
      root: '/remote/a',
      harnesses: ['codex'],
    });
    const a1 = engine.executors.runners.approve({ pairId: p1.pairId });
    expect(a1.profile.id).toBe('build-box');
    const polled1 = engine.executors.runners.poll(p1.pairId, {
      pairSecret: p1.pairSecret,
    });
    expect(polled1?.status).toBe('approved');
    const token1 = polled1?.status === 'approved' ? polled1.token : '';

    // Distinct machine with the same name gets a deduplicated profile ID rather than hijacking build-box.
    const p2 = engine.executors.runners.request({
      name: 'Build Box',
      clientId: 'machine-b',
      root: '/remote/b',
      harnesses: ['codex'],
    });
    const a2 = engine.executors.runners.approve({ pairId: p2.pairId });
    expect(a2.profile.id).toBe('build-box-2');

    // Re-pairing the original machine reuses build-box and immediately revokes token1.
    const p3 = engine.executors.runners.request({
      name: 'Build Box',
      clientId: 'machine-a',
      root: '/remote/a',
      harnesses: ['codex'],
    });
    const a3 = engine.executors.runners.approve({ pairId: p3.pairId });
    expect(a3.profile.id).toBe('build-box');
    expect(a3.token.id).not.toBe(a1.token.id);

    // Displaced token1 must be revoked and rejected on general execute endpoints too.
    const workListRes = await app.request(`${PUBLIC_ORIGIN}/trpc/work.list`, {
      headers: { authorization: `Bearer ${token1}` },
    });
    expect(workListRes.status).toBe(401);
  });

  it('recovers from /runners/pair rate limit once the sliding window passes', async () => {
    let now = 1_700_000_000_000;
    const { app } = createFixture(() => now);
    for (let i = 0; i < 5; i++) {
      const res = await app.request(`${PUBLIC_ORIGIN}/runners/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: `Box ${i}`,
          clientId: `c-${i}`,
          root: '/tmp',
          harnesses: [],
        }),
      });
      expect(res.status).toBe(201);
    }
    const limited = await app.request(`${PUBLIC_ORIGIN}/runners/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Box 5',
        clientId: 'c-5',
        root: '/tmp',
        harnesses: [],
      }),
    });
    expect(limited.status).toBe(429);

    now += 61_000;
    const recovered = await app.request(`${PUBLIC_ORIGIN}/runners/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Box 6',
        clientId: 'c-6',
        root: '/tmp',
        harnesses: [],
      }),
    });
    expect(recovered.status).toBe(201);
  });

  it('forwards workflow-level remote cwd and profile tools/skills without server-side cwdBlocked', async () => {
    const { engine, app } = createFixture();
    const pair = engine.executors.runners.request({
      name: 'Remote CWD Box',
      clientId: 'cwd-client',
      root: '/remote/root',
      harnesses: ['codex'],
    });
    const approved = engine.executors.runners.approve({ pairId: pair.pairId });
    const polled = engine.executors.runners.poll(pair.pairId, {
      pairSecret: pair.pairSecret,
    });
    const token = polled?.status === 'approved' ? polled.token : '';

    // Configure tools/skills on the runner profile.
    const { revision, ...profileRest } = approved.profile;
    engine.executors.saveProfile({
      ...profileRest,
      tools: ['git'],
      skills: ['review'],
      expectedRevision: revision,
    });

    const def = blankDefinition();
    def.executor = approved.profile.id;
    def.cwd = '/remote/root/project-not-on-server';
    const agentNode = def.nodes.find((n) => n.kind === 'agent')!;
    if (agentNode.kind === 'agent') {
      agentNode.context = {
        ...agentNode.context,
        continuityGroup: 'group-1',
        tools: ['git'],
        skills: ['review'],
      };
    }
    const wf = engine.create(
      'Remote CWD Workflow',
      '',
      definitionSchema.parse(def),
    );
    engine.publish(wf.id);
    const started = engine.start(wf.id, { task: 'check' });

    const [work] = engine.available(started.run.id);
    expect(work.cwdBlocked).toBeUndefined();
    expect(work.resolvedCwd).toBe('/remote/root/project-not-on-server');

    // Poll receives the launch with remote cwd, profileTools/profileSkills, and continuity.
    const pollRes = await app.request(
      `${PUBLIC_ORIGIN}/api/launchers/${approved.profile.id}/poll`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ clientId: 'cwd-client', waitMs: 5000 }),
      },
    );
    expect(pollRes.status).toBe(200);
    const pollBody = (await pollRes.json()) as {
      operations: Array<{
        kind: string;
        payload: {
          cwd: string;
          profileTools: string[];
          profileSkills: string[];
          work: { context: { continuityGroup?: string } };
        };
      }>;
    };
    const launch = pollBody.operations.find((op) => op.kind === 'launch');
    expect(launch?.payload.cwd).toBe('/remote/root/project-not-on-server');
    expect(launch?.payload.profileTools).toEqual(['git']);
    expect(launch?.payload.profileSkills).toEqual(['review']);
    expect(launch?.payload.work.context.continuityGroup).toBe('group-1');
  });
});
