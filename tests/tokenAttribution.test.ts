import { describe, expect, it } from 'vitest';
import {
  blankDefinition,
  nodeSchema,
  workflowCatalogEntry,
} from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { createApp } from '../packages/server/src/app';
import {
  developmentConnection,
  type ConnectionConfig,
} from '../packages/server/src/connection';
import {
  SessionStore,
  SignInRateLimiter,
} from '../packages/server/src/sessions';

const BOOTSTRAP_TOKEN = 'bootstrap-attribution-token-1234567890';
const PUBLIC_ORIGIN = 'https://interlock.example.test';

function createFixture(options?: {
  hosted?: boolean;
  connection?: Partial<ConnectionConfig>;
}) {
  const store = new Store(':memory:');
  const engine = new Engine(store, process.cwd());
  const hosted = options?.hosted ?? true;
  const connection: ConnectionConfig = hosted
    ? {
        ...developmentConnection(),
        engineUrl: PUBLIC_ORIGIN,
        publicUrlConfigured: true,
        hosted: true,
        requireToken: true,
        token: BOOTSTRAP_TOKEN,
        ...options?.connection,
      }
    : {
        ...developmentConnection(),
        requireToken: false,
        ...options?.connection,
      };
  const origin = hosted ? connection.engineUrl : 'http://127.0.0.1:4310';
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
    hosted
      ? {
          sessions: new SessionStore(),
          rateLimiter: new SignInRateLimiter(),
        }
      : undefined,
  );
  const close = () => {
    engine.stop();
    store.close();
  };
  const query = async <T = unknown>(
    path: string,
    input?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> => {
    const qs =
      input === undefined
        ? ''
        : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const res = await app.request(`${origin}/trpc/${path}${qs}`, { headers });
    expect(res.status, `query ${path}`).toBe(200);
    return ((await res.json()) as { result: { data: T } }).result.data;
  };
  const mutate = async <T = unknown>(
    path: string,
    input?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> => {
    const res = await app.request(`${origin}/trpc/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(input ?? {}),
    });
    expect(res.status, `mutate ${path}`).toBe(200);
    return ((await res.json()) as { result: { data: T } }).result.data;
  };
  const api = (
    path: string,
    init: {
      method?: string;
      headers?: Record<string, string>;
      body?: unknown;
    } = {},
  ) =>
    app.request(`${origin}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.body !== undefined
          ? { 'content-type': 'application/json' }
          : {}),
        ...init.headers,
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  return { store, engine, app, close, query, mutate, api };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

function createDependentWorkflow(
  engine: Engine,
  name: string,
  targetIds: string[],
) {
  const draft = blankDefinition();
  draft.nodes.splice(
    1,
    1,
    ...targetIds.map((workflowId, index) =>
      nodeSchema.parse({
        id: `call-${index}`,
        kind: 'workflow',
        label: 'Call',
        workflowId,
        version: 1,
      }),
    ),
  );
  draft.edges = draft.nodes.slice(1).map((node, index) => ({
    id: `edge-${index}`,
    port: 'default' as const,
    source: draft.nodes[index].id,
    target: node.id,
  }));
  return engine.create(name, '', draft);
}

describe('access token mutation attribution', () => {
  it('records publishedBy on versions and latestPublishedBy on catalog and list for a named author token', async () => {
    const fixture = createFixture();
    try {
      const author = fixture.engine.tokens.create({
        name: 'author-bot',
        scope: 'author',
      });
      const wf = fixture.engine.create('Author WF', '', blankDefinition());

      const published = await fixture.mutate<{
        id: string;
        latestVersion: number;
        latestPublishedBy?: string;
      }>('workflows.publish', { id: wf.id }, bearer(author.secret));
      expect(published.latestVersion).toBe(1);
      expect(published.latestPublishedBy).toBe('author-bot');

      const summary = await fixture.mutate<{
        ok: true;
        latestVersion: number;
      }>('workflows.publishSummary', { id: wf.id }, bearer(author.secret));
      expect(summary.latestVersion).toBe(2);

      const versions = await fixture.query<
        Array<{ version: number; publishedBy?: string }>
      >('workflows.versions', { id: wf.id }, bearer(author.secret));
      expect(
        versions.map((v) => ({ v: v.version, by: v.publishedBy })),
      ).toEqual([
        { v: 1, by: 'author-bot' },
        { v: 2, by: 'author-bot' },
      ]);

      const catalog = await fixture.query<
        Array<{ id: string; latestPublishedBy?: string }>
      >('workflows.catalog', undefined, bearer(author.secret));
      expect(
        catalog.find((entry) => entry.id === wf.id)?.latestPublishedBy,
      ).toBe('author-bot');
      expect(
        workflowCatalogEntry(fixture.engine.workflow(wf.id)).latestPublishedBy,
      ).toBe('author-bot');

      const listed = await fixture.query<
        Array<{ id: string; latestPublishedBy?: string }>
      >('workflows.list', undefined, bearer(author.secret));
      expect(
        listed.find((entry) => entry.id === wf.id)?.latestPublishedBy,
      ).toBe('author-bot');

      // Callers cannot spoof publishedBy in mutation input.
      await fixture.mutate(
        'workflows.publish',
        { id: wf.id, publishedBy: 'spoofed-actor' },
        bearer(author.secret),
      );
      const afterSpoof = await fixture.query<
        Array<{ version: number; publishedBy?: string }>
      >('workflows.versions', { id: wf.id }, bearer(author.secret));
      expect(afterSpoof.at(-1)?.publishedBy).toBe('author-bot');
    } finally {
      fixture.close();
    }
  });

  it('records publishedBy on all versions during cascading publish', async () => {
    const fixture = createFixture();
    try {
      const author = fixture.engine.tokens.create({
        name: 'author-bot',
        scope: 'author',
      });
      const child = fixture.engine.create('Child WF', '', blankDefinition());
      fixture.engine.publish(child.id);
      const parent = createDependentWorkflow(fixture.engine, 'Parent WF', [
        child.id,
      ]);
      fixture.engine.publish(parent.id);

      await fixture.mutate(
        'workflows.publish',
        { id: child.id, cascade: true },
        bearer(author.secret),
      );

      for (const wf of [child, parent]) {
        const versions = await fixture.query<
          Array<{ version: number; publishedBy?: string }>
        >('workflows.versions', { id: wf.id }, bearer(author.secret));
        expect(
          versions.find((v) => v.version === 1)?.publishedBy,
        ).toBeUndefined();
        expect(versions.find((v) => v.version === 2)?.publishedBy).toBe(
          'author-bot',
        );

        const catalog = await fixture.query<
          Array<{ id: string; latestPublishedBy?: string }>
        >('workflows.catalog', { id: wf.id }, bearer(author.secret));
        expect(catalog[0]?.latestPublishedBy).toBe('author-bot');
      }
    } finally {
      fixture.close();
    }
  });

  it('records startedBy on runs.get, runs.summaries, runs.list, and runs.briefing via runs.start, runs.startSummary, and POST /api/runs', async () => {
    const fixture = createFixture();
    try {
      const wf = fixture.engine.create('Ops WF', '', blankDefinition());
      fixture.engine.publish(wf.id);
      const operate = fixture.engine.tokens.create({
        name: 'ops-bot',
        scope: 'operate',
      });

      const fromStart = await fixture.mutate<{
        run: { id: string; startedBy?: string };
      }>(
        'runs.start',
        { workflowId: wf.id, input: { source: 'start' }, startedBy: 'spoofed' },
        bearer(operate.secret),
      );
      expect(fromStart.run.startedBy).toBe('ops-bot');

      const fromStartSummary = await fixture.mutate<{ runId: string }>(
        'runs.startSummary',
        {
          workflowId: wf.id,
          input: { source: 'startSummary' },
          limit: 5,
          startedBy: 'spoofed',
        },
        bearer(operate.secret),
      );

      const apiRes = await fixture.api('/api/runs', {
        method: 'POST',
        headers: bearer(operate.secret),
        body: { workflowId: wf.id, input: { source: 'http-api' } },
      });
      expect(apiRes.status).toBe(202);
      const fromHttpApi = (await apiRes.json()) as { runId: string };

      // POST /api/runs uses strict body validation and rejects spoofed startedBy.
      const spoofedApiRes = await fixture.api('/api/runs', {
        method: 'POST',
        headers: bearer(operate.secret),
        body: {
          workflowId: wf.id,
          input: { source: 'spoof' },
          startedBy: 'spoofed',
        },
      });
      expect(spoofedApiRes.status).toBe(400);

      const runIds = [
        fromStart.run.id,
        fromStartSummary.runId,
        fromHttpApi.runId,
      ];

      const summaries = await fixture.query<{
        items: Array<{ id: string; startedBy?: string }>;
      }>('runs.summaries', {}, bearer(operate.secret));
      const listed = await fixture.query<
        Array<{ id: string; startedBy?: string }>
      >('runs.list', {}, bearer(operate.secret));
      const found = await fixture.query<
        Array<{ id: string; startedBy?: string }>
      >('runs.find', { workflowId: wf.id }, bearer(operate.secret));

      for (const runId of runIds) {
        const inspected = await fixture.query<{
          run: { id: string; startedBy?: string };
        }>('runs.get', { id: runId }, bearer(operate.secret));
        expect(inspected.run.startedBy).toBe('ops-bot');

        expect(
          summaries.items.find((item) => item.id === runId)?.startedBy,
        ).toBe('ops-bot');
        expect(listed.find((item) => item.id === runId)?.startedBy).toBe(
          'ops-bot',
        );
        expect(found.find((item) => item.id === runId)?.startedBy).toBe(
          'ops-bot',
        );

        const briefing = await fixture.query<{
          run: { id: string; startedBy?: string };
        }>('runs.briefing', { id: runId }, bearer(operate.secret));
        expect(briefing.run.startedBy).toBe('ops-bot');
      }
    } finally {
      fixture.close();
    }
  });

  it('records publishedBy when workflows.import publishes a bundle', async () => {
    const fixture = createFixture();
    try {
      const wf = fixture.engine.create('Import WF', '', blankDefinition());
      fixture.engine.publish(wf.id);
      const author = fixture.engine.tokens.create({
        name: 'import-author',
        scope: 'author',
      });
      const bundle = await fixture.query<unknown>(
        'workflows.export',
        { id: wf.id },
        bearer(author.secret),
      );
      await fixture.mutate(
        'workflows.import',
        { bundle, force: true, publish: true },
        bearer(author.secret),
      );
      const versions = await fixture.query<
        Array<{ version: number; publishedBy?: string }>
      >('workflows.versions', { id: wf.id }, bearer(author.secret));
      expect(versions.at(-1)?.publishedBy).toBe('import-author');
      const catalog = await fixture.query<
        Array<{ id: string; latestPublishedBy?: string }>
      >('workflows.catalog', { id: wf.id }, bearer(author.secret));
      expect(catalog[0]?.latestPublishedBy).toBe('import-author');
    } finally {
      fixture.close();
    }
  });

  it('records api-token attribution for the bootstrap API token', async () => {
    const fixture = createFixture();
    try {
      const wf = fixture.engine.create('Bootstrap WF', '', blankDefinition());

      const published = await fixture.mutate<{
        id: string;
        latestPublishedBy?: string;
      }>('workflows.publish', { id: wf.id }, bearer(BOOTSTRAP_TOKEN));
      expect(published.latestPublishedBy).toBe('api-token');

      const versions = await fixture.query<
        Array<{ version: number; publishedBy?: string }>
      >('workflows.versions', { id: wf.id }, bearer(BOOTSTRAP_TOKEN));
      expect(versions[0]?.publishedBy).toBe('api-token');

      const started = await fixture.mutate<{
        run: { id: string; startedBy?: string };
      }>(
        'runs.start',
        { workflowId: wf.id, input: {} },
        bearer(BOOTSTRAP_TOKEN),
      );
      expect(started.run.startedBy).toBe('api-token');

      const briefing = await fixture.query<{
        run: { id: string; startedBy?: string };
      }>('runs.briefing', { id: started.run.id }, bearer(BOOTSTRAP_TOKEN));
      expect(briefing.run.startedBy).toBe('api-token');
    } finally {
      fixture.close();
    }
  });

  it('omits publishedBy, latestPublishedBy, and startedBy in unauthenticated local loopback mode', async () => {
    const fixture = createFixture({ hosted: false });
    try {
      const wf = fixture.engine.create('Local WF', '', blankDefinition());

      // Seed an attributed version first, then republish unauthenticated to verify latestPublishedBy is cleared.
      fixture.engine.publish(wf.id, false, 'previous-author');
      expect(fixture.engine.workflow(wf.id).latestPublishedBy).toBe(
        'previous-author',
      );

      const published = await fixture.mutate<Record<string, unknown>>(
        'workflows.publish',
        { id: wf.id },
      );
      expect(published.latestPublishedBy).toBeUndefined();
      expect('latestPublishedBy' in published).toBe(false);

      const versions = await fixture.query<Array<Record<string, unknown>>>(
        'workflows.versions',
        { id: wf.id },
      );
      expect(versions[0]?.publishedBy).toBe('previous-author');
      expect(versions[1]?.publishedBy).toBeUndefined();
      expect('publishedBy' in versions[1]).toBe(false);

      const catalog =
        await fixture.query<Array<Record<string, unknown>>>(
          'workflows.catalog',
        );
      const catalogEntry = catalog.find((entry) => entry.id === wf.id)!;
      expect(catalogEntry.latestPublishedBy).toBeUndefined();
      expect('latestPublishedBy' in catalogEntry).toBe(false);

      const coreEntry = workflowCatalogEntry(fixture.engine.workflow(wf.id));
      expect(coreEntry.latestPublishedBy).toBeUndefined();
      expect('latestPublishedBy' in coreEntry).toBe(false);

      const listedWorkflows =
        await fixture.query<Array<Record<string, unknown>>>('workflows.list');
      const listedWf = listedWorkflows.find((entry) => entry.id === wf.id)!;
      expect(listedWf.latestPublishedBy).toBeUndefined();
      expect('latestPublishedBy' in listedWf).toBe(false);

      const started = await fixture.mutate<{ run: Record<string, unknown> }>(
        'runs.start',
        { workflowId: wf.id, input: {} },
      );
      const runId = started.run.id as string;
      expect(started.run.startedBy).toBeUndefined();
      expect('startedBy' in started.run).toBe(false);

      const inspected = await fixture.query<{ run: Record<string, unknown> }>(
        'runs.get',
        { id: runId },
      );
      expect(inspected.run.startedBy).toBeUndefined();
      expect('startedBy' in inspected.run).toBe(false);

      const summaries = await fixture.query<{
        items: Array<Record<string, unknown>>;
      }>('runs.summaries', {});
      const summaryEntry = summaries.items.find((item) => item.id === runId)!;
      expect(summaryEntry.startedBy).toBeUndefined();
      expect('startedBy' in summaryEntry).toBe(false);

      const listedRuns = await fixture.query<Array<Record<string, unknown>>>(
        'runs.list',
        {},
      );
      const listedRun = listedRuns.find((item) => item.id === runId)!;
      expect(listedRun.startedBy).toBeUndefined();
      expect('startedBy' in listedRun).toBe(false);

      const briefing = await fixture.query<{ run: Record<string, unknown> }>(
        'runs.briefing',
        { id: runId },
      );
      expect(briefing.run.startedBy).toBeUndefined();
      expect('startedBy' in briefing.run).toBe(false);
    } finally {
      fixture.close();
    }
  });
});
