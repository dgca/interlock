import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  blankDefinition,
  definitionSchema,
  runnerConfigSchema,
} from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { nativeAdapters } from '../packages/runtime/src/executors/native';
import { RunnerPairing } from '../packages/runtime/src/executors/runnerPairing';
import { createApp } from '../packages/server/src/app';
import {
  developmentConnection,
  type ConnectionConfig,
} from '../packages/server/src/connection';
import {
  SessionStore,
  SignInRateLimiter,
  SlidingWindowRateLimiter,
} from '../packages/server/src/sessions';

const BOOTSTRAP_TOKEN = 'bootstrap-runner-test-token-1234567890';
const PUBLIC_ORIGIN = 'https://interlock.example.test';

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const close of closers.splice(0)) {
    await close();
  }
});

function makeHostedConnection(
  overrides: Partial<ConnectionConfig> = {},
): ConnectionConfig {
  return {
    ...developmentConnection(),
    engineUrl: PUBLIC_ORIGIN,
    publicUrlConfigured: true,
    hosted: true,
    requireToken: true,
    token: BOOTSTRAP_TOKEN,
    ...overrides,
  };
}

function createFixture(options?: {
  hosted?: boolean;
  startExecutors?: boolean;
  now?: () => number;
}) {
  const store = new Store(':memory:');
  const engine = new Engine(store, process.cwd(), {
    clock: options?.now ? { now: options.now } : undefined,
  });
  if (options?.startExecutors) {
    engine.executors.start(nativeAdapters);
  }
  const hosted = options?.hosted ?? true;
  const connection = hosted
    ? makeHostedConnection()
    : { ...developmentConnection(), requireToken: false };
  const origin = hosted ? connection.engineUrl : 'http://127.0.0.1:4310';
  const sessions = hosted ? new SessionStore(options?.now) : undefined;
  const rateLimiter = hosted ? new SignInRateLimiter(options?.now) : undefined;
  const pairRateLimiter = new SlidingWindowRateLimiter(5, 60_000, options?.now);
  const app = createApp(
    engine,
    connection,
    hosted
      ? {
          host: '127.0.0.1',
          internalOrigin: 'http://127.0.0.1:4310',
          publicUrl: connection.engineUrl,
        }
      : undefined,
    { sessions, rateLimiter, pairRateLimiter },
  );
  const close = async () => {
    await engine.executors.stop();
    engine.stop();
    store.close();
  };
  closers.push(close);

  const query = (
    path: string,
    input?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const qs =
      input === undefined
        ? ''
        : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    return app.request(`${origin}/trpc/${path}${qs}`, { headers });
  };

  const mutate = (
    path: string,
    input?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request(`${origin}/trpc/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(input ?? {}),
    });

  const http = (
    path: string,
    init: {
      method?: string;
      headers?: Record<string, string>;
      body?: unknown;
      rawBody?: string;
    } = {},
  ) =>
    app.request(`${origin}${path}`, {
      method: init.method ?? 'POST',
      headers: {
        ...(init.body !== undefined || init.rawBody !== undefined
          ? { 'content-type': 'application/json' }
          : {}),
        ...init.headers,
      },
      ...(init.rawBody !== undefined
        ? { body: init.rawBody }
        : init.body !== undefined
          ? { body: JSON.stringify(init.body) }
          : {}),
    });

  return { engine, origin, app, query, mutate, http };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function pairAndApprove(
  fixture: ReturnType<typeof createFixture>,
  requestBody: Record<string, unknown> = {
    name: 'Dev Laptop',
    clientId: 'runner-laptop-1',
    root: '/remote-machine/repos',
    harnesses: ['claude-code', 'codex'],
    defaultHarness: 'claude-code',
  },
  approveOverrides: Record<string, unknown> = {},
) {
  const pairRes = await fixture.http('/runners/pair', { body: requestBody });
  expect(pairRes.status).toBe(201);
  expect(pairRes.headers.get('cache-control')).toBe('no-store');
  const pair = (await pairRes.json()) as {
    pairId: string;
    pairSecret: string;
    code: string;
    expiresAt: string;
  };
  const approveRes = await fixture.mutate(
    'runners.approve',
    { code: pair.code, ...approveOverrides },
    bearer(BOOTSTRAP_TOKEN),
  );
  expect(approveRes.status).toBe(200);
  const approved = (
    (await approveRes.json()) as {
      result: {
        data: {
          profile: { id: string; runner?: boolean; runnerHarness?: string };
          token: { id: string; name: string; scope: string };
        };
      };
    }
  ).result.data;
  const pollRes = await fixture.http(`/runners/pair/${pair.pairId}/poll`, {
    body: { pairSecret: pair.pairSecret },
  });
  expect(pollRes.status).toBe(200);
  const collected = (await pollRes.json()) as {
    status: string;
    profileId: string;
    token: string;
  };
  return { pair, approved, collected };
}

describe('runner pairing flow and rate limiting', () => {
  it('pairs, approves by normalized code, delivers token once, and hides secrets', async () => {
    const fixture = createFixture();
    const pairRes = await fixture.http('/runners/pair', {
      body: {
        name: 'MacBook Pro',
        clientId: 'mbp-client-1',
        root: '/Users/dev/work',
        harnesses: ['claude-code', 'pi'],
        defaultHarness: 'claude-code',
      },
    });
    expect(pairRes.status).toBe(201);
    expect(pairRes.headers.get('cache-control')).toBe('no-store');
    const pair = (await pairRes.json()) as {
      pairId: string;
      pairSecret: string;
      code: string;
      expiresAt: string;
    };
    expect(pair.code).toMatch(
      /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/,
    );

    // Unknown pairId and wrong pairSecret both return 404.
    expect(
      (
        await fixture.http('/runners/pair/unknown-id/poll', {
          body: { pairSecret: pair.pairSecret },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await fixture.http(`/runners/pair/${pair.pairId}/poll`, {
          body: { pairSecret: 'wrong-secret' },
        })
      ).status,
    ).toBe(404);

    // Poll while pending returns pending + expiresAt.
    const pendingPoll = await fixture.http(
      `/runners/pair/${pair.pairId}/poll`,
      {
        body: { pairSecret: pair.pairSecret },
      },
    );
    expect(pendingPoll.status).toBe(200);
    expect(pendingPoll.headers.get('cache-control')).toBe('no-store');
    expect(await pendingPoll.json()).toEqual({
      status: 'pending',
      expiresAt: pair.expiresAt,
    });

    // Admin sees pending request without pairSecret or token.
    const pendingRes = await fixture.query(
      'runners.pending',
      undefined,
      bearer(BOOTSTRAP_TOKEN),
    );
    expect(pendingRes.status).toBe(200);
    const pendingText = await pendingRes.text();
    expect(pendingText).not.toContain(pair.pairSecret);
    const pendingList = (
      JSON.parse(pendingText) as {
        result: { data: Array<{ pairId: string; code: string; name: string }> };
      }
    ).result.data;
    expect(pendingList).toHaveLength(1);
    expect(pendingList[0]).toMatchObject({
      pairId: pair.pairId,
      code: pair.code,
      name: 'MacBook Pro',
    });

    // Approve using lowercase code without hyphen.
    const normalizedCode = pair.code.replace('-', '').toLowerCase();
    const approveRes = await fixture.mutate(
      'runners.approve',
      { code: normalizedCode },
      bearer(BOOTSTRAP_TOKEN),
    );
    expect(approveRes.status).toBe(200);
    const approveData = (
      (await approveRes.json()) as {
        result: {
          data: {
            profile: {
              id: string;
              harness: string;
              mode: string;
              transport: string;
              runner: boolean;
              runnerHarness: string;
            };
            token: { id: string; scope: string; name: string };
          };
        };
      }
    ).result.data;
    expect(approveData.profile).toMatchObject({
      id: 'macbook-pro',
      harness: 'custom',
      mode: 'launcher',
      transport: 'pull',
      runner: true,
      runnerHarness: 'claude-code',
    });
    expect(approveData.token).toMatchObject({
      scope: 'execute',
      name: 'runner: MacBook Pro',
    });
    expect('secret' in approveData.token).toBe(false);

    // First poll receives approved + profileId + ilk_ token.
    const firstPoll = await fixture.http(`/runners/pair/${pair.pairId}/poll`, {
      body: { pairSecret: pair.pairSecret },
    });
    expect(firstPoll.status).toBe(200);
    const delivered = (await firstPoll.json()) as {
      status: string;
      profileId: string;
      token: string;
    };
    expect(delivered.status).toBe('approved');
    expect(delivered.profileId).toBe('macbook-pro');
    expect(delivered.token.startsWith('ilk_')).toBe(true);

    // Runner config schema accepts the paired config cleanly.
    expect(
      runnerConfigSchema.parse({
        url: fixture.origin,
        profileId: delivered.profileId,
        clientId: 'mbp-client-1',
        token: delivered.token,
        root: '/Users/dev/work',
        harness: 'claude-code',
      }).profileId,
    ).toBe('macbook-pro');

    // Second poll must NOT re-leak the token.
    const secondPoll = await fixture.http(`/runners/pair/${pair.pairId}/poll`, {
      body: { pairSecret: pair.pairSecret },
    });
    expect(secondPoll.status).toBe(404);
    expect(await secondPoll.text()).not.toContain(delivered.token);
  });

  it('denies pairing requests, validates bad payloads, and rate-limits /runners/pair', async () => {
    const fixture = createFixture();

    // Invalid JSON and schema errors return 400.
    expect(
      (await fixture.http('/runners/pair', { rawBody: '{bad-json' })).status,
    ).toBe(400);
    expect(
      (await fixture.http('/runners/pair', { body: { name: '' } })).status,
    ).toBe(400);

    const pairRes = await fixture.http('/runners/pair', {
      body: {
        name: 'Untrusted Box',
        clientId: 'untrusted-1',
        root: '/tmp',
        harnesses: ['codex'],
      },
    });
    expect(pairRes.status).toBe(201);
    const pair = (await pairRes.json()) as {
      pairId: string;
      pairSecret: string;
      code: string;
    };

    const denyRes = await fixture.mutate(
      'runners.deny',
      { pairId: pair.pairId },
      bearer(BOOTSTRAP_TOKEN),
    );
    expect(denyRes.status).toBe(200);
    expect(
      ((await denyRes.json()) as { result: { data: { denied: boolean } } })
        .result.data,
    ).toEqual({ denied: true });

    const deniedPoll = await fixture.http(`/runners/pair/${pair.pairId}/poll`, {
      body: { pairSecret: pair.pairSecret },
    });
    expect(deniedPoll.status).toBe(200);
    expect(await deniedPoll.json()).toEqual({ status: 'denied' });

    // Exhaust the 5-attempt burst budget on /runners/pair (3 requests already sent above).
    expect(
      (
        await fixture.http('/runners/pair', {
          body: {
            name: 'Burst 4',
            clientId: 'b4',
            root: '/tmp',
            harnesses: [],
          },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await fixture.http('/runners/pair', {
          body: {
            name: 'Burst 5',
            clientId: 'b5',
            root: '/tmp',
            harnesses: [],
          },
        })
      ).status,
    ).toBe(201);
    const throttled = await fixture.http('/runners/pair', {
      body: {
        name: 'Burst 6',
        clientId: 'b6',
        root: '/tmp',
        harnesses: [],
      },
    });
    expect(throttled.status).toBe(429);
    expect(Number(throttled.headers.get('retry-after'))).toBeGreaterThanOrEqual(
      1,
    );
  });

  it('expires pending pairings after TTL, caps at 50 active, and deduplicates built-in profile IDs', () => {
    let now = 1_700_000_000_000;
    const fixture = createFixture({ now: () => now });
    const pairing = new RunnerPairing(
      fixture.engine,
      fixture.engine.executors.pull,
      () => now,
    );

    const first = pairing.request({
      name: 'Claude Code',
      clientId: 'c1',
      root: '/work',
      harnesses: ['claude-code'],
    });
    // Built-in 'claude-code' is not a runner profile, so auto-slug deduplicates.
    const approved = pairing.approve({ pairId: first.pairId });
    expect(approved.profile.id).toBe('claude-code-2');

    // Fill 50 pending entries; the 51st is rejected.
    const items = [];
    for (let i = 0; i < 50; i++) {
      items.push(
        pairing.request({
          name: `Box ${i}`,
          clientId: `client-${i}`,
          root: '/work',
          harnesses: ['codex'],
        }),
      );
    }
    expect(() =>
      pairing.request({
        name: 'Overflow',
        clientId: 'client-51',
        root: '/work',
        harnesses: [],
      }),
    ).toThrow(/Too many pending runner pairing requests/);

    // Advance past 10-minute TTL -> poll returns expired and list is empty.
    now += 600_000;
    expect(pairing.list()).toEqual([]);
    expect(
      pairing.poll(items[0].pairId, { pairSecret: items[0].pairSecret }),
    ).toEqual({ status: 'expired' });
  });
});

describe('runner scopes, token binding, legacy pull credentials, and live revocation', () => {
  it('enforces admin scope on runners.* and profile-bound execute tokens on launcher endpoints', async () => {
    const fixture = createFixture({ startExecutors: true });
    const { approved, collected } = await pairAndApprove(fixture);

    const otherExecute = fixture.engine.tokens.create({
      name: 'Other Execute',
      scope: 'execute',
    });
    const author = fixture.engine.tokens.create({
      name: 'Author',
      scope: 'author',
    });
    const operate = fixture.engine.tokens.create({
      name: 'Operate',
      scope: 'operate',
    });

    // Non-admin scopes get 403 on runners.{pending,approve,deny}.
    for (const secret of [
      collected.token,
      otherExecute.secret,
      author.secret,
      operate.secret,
    ]) {
      expect(
        (await fixture.query('runners.pending', undefined, bearer(secret)))
          .status,
      ).toBe(403);
      expect(
        (
          await fixture.mutate(
            'runners.approve',
            { code: 'ABCD-EFGH' },
            bearer(secret),
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await fixture.mutate(
            'runners.deny',
            { code: 'ABCD-EFGH' },
            bearer(secret),
          )
        ).status,
      ).toBe(403);
    }

    // Unauthenticated request to /api/launchers/* is rejected with 401 in hosted mode.
    expect(
      (
        await fixture.http(`/api/launchers/${approved.profile.id}/poll`, {
          body: { clientId: 'runner-laptop-1', waitMs: 0 },
        })
      ).status,
    ).toBe(401);

    // Bound execute token succeeds on its profile and updates capabilities.
    const boundPoll = await fixture.http(
      `/api/launchers/${approved.profile.id}/poll`,
      {
        headers: bearer(collected.token),
        body: {
          clientId: 'runner-laptop-1',
          waitMs: 0,
          capabilities: {
            harnesses: ['claude-code', 'codex', 'pi'],
            root: '/remote-machine/updated-root',
          },
        },
      },
    );
    expect(boundPoll.status).toBe(200);
    expect(await boundPoll.json()).toMatchObject({ operations: [] });

    const profiles = await fixture.engine.executors.listProfiles();
    const runnerProfile = profiles.find((p) => p.id === approved.profile.id);
    expect(runnerProfile?.detection).toMatchObject({
      status: 'detected',
      client: {
        credential: false,
        paired: true,
        tokenId: approved.token.id,
        clientId: 'runner-laptop-1',
        harnesses: ['claude-code', 'codex', 'pi'],
        root: '/remote-machine/updated-root',
      },
    });
    expect(JSON.stringify(profiles)).not.toContain(collected.token);

    // Another execute token gets 403 launcher_credential_invalid on the bound profile.
    const wrongExecPoll = await fixture.http(
      `/api/launchers/${approved.profile.id}/poll`,
      {
        headers: bearer(otherExecute.secret),
        body: { clientId: 'runner-laptop-1', waitMs: 0 },
      },
    );
    expect(wrongExecPoll.status).toBe(403);
    expect(await wrongExecPoll.json()).toMatchObject({
      code: 'launcher_credential_invalid',
    });

    const wrongExecTranscript = await fixture.http(
      `/api/launchers/${approved.profile.id}/transcript`,
      {
        headers: bearer(otherExecute.secret),
        body: {
          workId: 'work-1',
          events: [{ kind: 'status', text: 'nope' }],
        },
      },
    );
    expect(wrongExecTranscript.status).toBe(403);
    expect(await wrongExecTranscript.json()).toMatchObject({
      code: 'launcher_credential_invalid',
    });

    // Author/operate tokens get 403 forbidden by scope.
    expect(
      (
        await fixture.http(`/api/launchers/${approved.profile.id}/poll`, {
          headers: bearer(operate.secret),
          body: { clientId: 'runner-laptop-1', waitMs: 0 },
        })
      ).status,
    ).toBe(403);
  });

  it('keeps legacy X-Interlock-Launcher-Credential custom pull launchers working', async () => {
    const fixture = createFixture({ hosted: false, startExecutors: true });
    fixture.engine.executors.saveProfile({
      id: 'legacy-pull',
      harness: 'custom',
      name: 'Legacy Pull',
      enabled: true,
      expectedRevision: 0,
      mode: 'launcher',
      transport: 'pull',
    });
    const { credential } = fixture.engine.executors.pull.rotateCredential({
      profileId: 'legacy-pull',
    });

    // Missing both credential and bearer returns 401 launcher_credential_missing.
    const missing = await fixture.http('/api/launchers/legacy-pull/poll', {
      body: { clientId: 'legacy-1', waitMs: 0 },
    });
    expect(missing.status).toBe(401);
    expect(await missing.json()).toMatchObject({
      code: 'launcher_credential_missing',
    });

    // Valid X-Interlock-Launcher-Credential succeeds.
    const ok = await fixture.http('/api/launchers/legacy-pull/poll', {
      headers: { 'x-interlock-launcher-credential': credential },
      body: { clientId: 'legacy-1', waitMs: 0 },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ operations: [] });
  });

  it('immediately aborts an active runner poll on token revocation and rejects subsequent polls', async () => {
    const fixture = createFixture({ startExecutors: true });
    const { approved, collected } = await pairAndApprove(fixture);

    const activePoll = fixture.http(
      `/api/launchers/${approved.profile.id}/poll`,
      {
        headers: bearer(collected.token),
        body: { clientId: 'runner-laptop-1', waitMs: 25_000 },
      },
    );

    await new Promise((resolve) => setTimeout(resolve, 30));
    const startedAt = Date.now();
    fixture.engine.tokens.revoke(approved.token.id);

    const abortedRes = await activePoll;
    expect(Date.now() - startedAt).toBeLessThan(2000);
    expect(abortedRes.status).toBe(401);

    const nextRes = await fixture.http(
      `/api/launchers/${approved.profile.id}/poll`,
      {
        headers: bearer(collected.token),
        body: { clientId: 'runner-laptop-1', waitMs: 0 },
      },
    );
    expect(nextRes.status).toBe(401);
  });
});

describe('remote runner dispatch, cwd bypass, launch payload, and transcript forwarding', () => {
  it('skips server-side cwd validation for runners, delivers work + runnerHarness, and records redacted transcripts', async () => {
    const fixture = createFixture({ startExecutors: true });
    fixture.engine.executors.mcpUrl = 'http://127.0.0.1:4310/mcp/execute';

    const { approved, collected } = await pairAndApprove(fixture, {
      name: 'Remote Mac',
      clientId: 'remote-mac-1',
      root: '/remote-machine/repos',
      harnesses: ['claude-code'],
      defaultHarness: 'claude-code',
    });

    // Configure a nonexistent remote cwd on the runner profile; saveProfile allows any absolute path.
    const saved = fixture.engine.executors.saveProfile({
      id: approved.profile.id,
      harness: 'custom',
      name: 'Remote Mac',
      enabled: true,
      mode: 'launcher',
      transport: 'pull',
      runner: true,
      runnerHarness: 'claude-code',
      cwd: '/remote-machine/nonexistent-repo',
      expectedRevision: 1,
    });
    expect(saved.cwd).toBe('/remote-machine/nonexistent-repo');

    // Also create a second paired runner to test wrong-profile transcript rejection.
    const secondRunner = await pairAndApprove(fixture, {
      name: 'Other Runner',
      clientId: 'other-mac-1',
      root: '/other/repos',
      harnesses: ['codex'],
      defaultHarness: 'codex',
    });

    // Start a workflow targeting the first runner.
    const def = blankDefinition();
    def.executor = approved.profile.id;
    const wf = fixture.engine.create(
      'Remote Runner WF',
      '',
      definitionSchema.parse(def),
    );
    fixture.engine.publish(wf.id);
    const run = fixture.engine.start(wf.id, { task: 'ship it' }).run;

    // Poll as the first runner -> receives launch operation with work, executionId, runnerHarness, and remote cwd.
    const pollRes = await fixture.http(
      `/api/launchers/${approved.profile.id}/poll`,
      {
        headers: bearer(collected.token),
        body: { clientId: 'remote-mac-1', waitMs: 5000 },
      },
    );
    expect(pollRes.status).toBe(200);
    const { operations } = (await pollRes.json()) as {
      operations: Array<{
        operationId: string;
        kind: string;
        leaseToken: string;
        payload: Record<string, unknown>;
      }>;
    };
    expect(operations).toHaveLength(1);
    const [launch] = operations;
    expect(launch.kind).toBe('launch');
    expect(launch.payload.cwd).toBe('/remote-machine/nonexistent-repo');
    expect(launch.payload.runnerHarness).toBe('claude-code');
    expect(typeof launch.payload.executionId).toBe('string');
    const claimTicket = launch.payload.claimTicket as string;
    expect(typeof claimTicket).toBe('string');
    expect(launch.payload.work).toMatchObject({
      runId: run.id,
      input: { task: 'ship it' },
    });

    // Complete launch and claim work using the claimTicket.
    const completeRes = await fixture.http(
      `/api/launchers/${approved.profile.id}/operations/${launch.operationId}/complete`,
      {
        headers: bearer(collected.token),
        body: {
          leaseToken: launch.leaseToken,
          result: { sessionHandle: 'remote-session-1' },
        },
      },
    );
    expect(completeRes.status).toBe(200);

    const [work] = fixture.engine.available(run.id);
    expect(work).toBeTruthy();
    expect(work.cwdBlocked).toBeUndefined();

    await vi.waitFor(() =>
      expect(fixture.engine.executors.inspect(work.id).items[0]).toMatchObject({
        state: 'running',
        sessionId: 'remote-session-1',
      }),
    );

    const claimed = fixture.engine.claim(work.id, {
      workerId: `runner:${approved.profile.id}`,
      freshContext: true,
      tools: [],
      skills: [],
      claimTicket,
    });
    const executionId = `${work.id}:${claimed.attempt}`;

    // Forward transcript events containing sensitive tokens; verify redaction.
    const txRes = await fixture.http(
      `/api/launchers/${approved.profile.id}/transcript`,
      {
        headers: bearer(collected.token),
        body: {
          workId: work.id,
          events: [
            {
              kind: 'assistant',
              text: `Running with Bearer secret-bearer-xyz and ticket ${claimTicket} and claim ${claimed.token}`,
            },
            {
              kind: 'tool_call',
              tool: 'bash',
              callId: 'call-1',
              text: 'pnpm test',
            },
          ],
        },
      },
    );
    expect(txRes.status).toBe(200);
    expect(await txRes.json()).toEqual({ accepted: 2 });

    // Read transcript via executors.transcript and confirm entries are recorded and redacted.
    const transcriptRes = await fixture.query(
      'executors.transcript',
      { executionId },
      bearer(BOOTSTRAP_TOKEN),
    );
    expect(transcriptRes.status).toBe(200);
    const page = (
      (await transcriptRes.json()) as {
        result: {
          data: { items: Array<{ kind: string; text: string; tool?: string }> };
        };
      }
    ).result.data;
    const assistantEntry = page.items.find((i) => i.kind === 'assistant');
    expect(assistantEntry).toBeTruthy();
    expect(assistantEntry!.text).not.toContain('secret-bearer-xyz');
    expect(assistantEntry!.text).not.toContain(claimTicket);
    expect(assistantEntry!.text).not.toContain(claimed.token!);
    expect(assistantEntry!.text).toContain('[REDACTED]');
    expect(
      page.items.some((i) => i.kind === 'tool_call' && i.tool === 'bash'),
    ).toBe(true);

    // Wrong-profile runner cannot append transcript events to another profile's workId.
    const wrongProfileTx = await fixture.http(
      `/api/launchers/${secondRunner.approved.profile.id}/transcript`,
      {
        headers: bearer(secondRunner.collected.token),
        body: {
          workId: work.id,
          events: [{ kind: 'status', text: 'cross-profile injection' }],
        },
      },
    );
    expect(wrongProfileTx.status).toBe(404);
    expect(await wrongProfileTx.json()).toMatchObject({
      code: 'launcher_operation_not_found',
    });

    // Non-runner pull launchers still enforce server-side validateCwd and block nonexistent paths.
    fixture.engine.executors.saveProfile({
      id: 'non-runner-pull',
      harness: 'custom',
      name: 'Non Runner Pull',
      enabled: true,
      expectedRevision: 0,
      mode: 'launcher',
      transport: 'pull',
      cwd: '/nonexistent-local-only-dir',
    });
    const { credential } = fixture.engine.executors.pull.rotateCredential({
      profileId: 'non-runner-pull',
    });
    await fixture.engine.executors.pull.poll({
      profileId: 'non-runner-pull',
      credential,
      clientId: 'nr-1',
      waitMs: 0,
    });
    const nonRunnerDef = blankDefinition();
    nonRunnerDef.executor = 'non-runner-pull';
    const nrWf = fixture.engine.create(
      'Non Runner WF',
      '',
      definitionSchema.parse(nonRunnerDef),
    );
    fixture.engine.publish(nrWf.id);
    const nrRun = fixture.engine.start(nrWf.id, { task: 'blocked' }).run;
    await vi.waitFor(() => {
      const nrWork = fixture.engine.store
        .list<{ runId: string; cwdBlocked?: { path?: string } }>('work')
        .find((w) => w.runId === nrRun.id);
      expect(nrWork?.cwdBlocked?.path).toBe('/nonexistent-local-only-dir');
    });
  });
});
