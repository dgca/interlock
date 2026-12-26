import { afterEach, expect, it, vi } from 'vitest';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import {
  blankDefinition,
  reportFilterSchema,
  type Run,
  type RunTags,
  type UsageAttempt,
} from '@interlock/core';
import { parseReportArgs } from '../packages/cli/src/commands';
import { appRouter } from '../packages/server/src/router';

const stores: Store[] = [];
const engines: Engine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.stop();
  for (const s of stores.splice(0)) s.close();
  vi.restoreAllMocks();
});
function setup() {
  const store = new Store(':memory:');
  const engine = new Engine(store, process.cwd());
  stores.push(store);
  engines.push(engine);
  const workflow = engine.create('Reports', '', blankDefinition());
  engine.publish(workflow.id);
  return { store, engine, workflowId: workflow.id };
}
const tags = Object.assign(
  JSON.parse('{"__proto__":"literal","constructor":"metadata"}'),
  { repo: 'dgca/interlock', batch: 'factory=7', 'a.b["x"]': '' },
) as RunTags;
function seed(
  store: Store,
  workflowId: string,
  id: string,
  day: number,
  runTags: RunTags | null = tags,
) {
  const at = `2026-11-${String(day).padStart(2, '0')}T00:00:00.000Z`;
  const end = `2026-11-${String(day).padStart(2, '0')}T00:00:10.000Z`;
  const run: Run = {
    id,
    workflowId,
    workflowName: 'Reports',
    version: 1,
    status: 'completed',
    createdAt: at,
    updatedAt: end,
    cursor: 'exit',
    input: {},
    value: {},
    ...(runTags === null ? {} : { tags: runTags }),
    executions: [
      {
        id: id + '-execution',
        nodeId: 'agent',
        kind: 'agent',
        label: id,
        status: 'completed',
        startedAt: at,
        completedAt: end,
        childRunIds: [],
        nextItem: 0,
        input: {},
      },
    ],
  };
  store.put('runs', run);
  const receipt: UsageAttempt = {
    id: id + ':1',
    workId: id + '-work',
    runId: id,
    nodeId: id,
    label: id,
    attempt: 1,
    outcome: 'failed',
    workerId: null,
    claimedAt: at,
    endedAt: end,
    observerReport: {
      reportedAt: end,
      snapshot: {
        sequence: 1,
        final: true,
        models: [
          {
            provider: id,
            model: id,
            inputTokens: day,
            outputTokens: day,
            cost: { amountMicros: day, currency: 'USD', source: 'test' },
          },
        ],
      },
    },
  };
  store.put('usageAttempts', receipt);
  store.put('work', {
    id: id + '-work',
    runId: id,
    nodeId: id,
    context: { continuityGroup: 'report-test' },
    createdAt: at,
    attempt: 1,
    leaseExpiryCount: 1,
  });
  store.put('workHolds', {
    id: id + '-hold',
    runId: id,
    workId: id + '-work',
    heldAt: at,
    endedAt: end,
  });
  store.put('contextEvents', {
    id: id + '-context',
    runId: id,
    workId: id + '-work',
    kind: 'claim',
    attempt: 1,
    revision: 2,
  });
  store.put('events', {
    id: id + '-expiry',
    runId: id,
    type: 'work.lease_expired',
    at: end,
  });

  store.put('runUsage', {
    id: id + '-stream',
    runId: id,
    streamId: 'test',
    source: 'observer',
    reportedAt: end,
    snapshot: {
      sequence: 1,
      final: true,
      models: [
        {
          provider: id,
          model: 'overhead',
          inputTokens: day,
          cost: { amountMicros: day, currency: 'USD', source: 'test' },
        },
      ],
    },
  });
  store.put('stalls', { id: id + '-stall', runId: id });
  store.put('managedExecutions', {
    id: id + '-managed',
    runId: id,
    recoveryEvents: [{ action: 'retry', at: end }],
  });
  return run;
}
function content(report: ReturnType<Engine['report']>) {
  const { generatedAt, filter, ...rest } = report;
  return rest;
}

it('validates report tags with the existing bounded literal-pair contract', () => {
  expect(
    Object.entries(reportFilterSchema.parse({ tags }).tags!).sort(),
  ).toEqual(Object.entries(tags).sort());
  expect(reportFilterSchema.parse({})).toEqual({ limit: 500 });
  for (const bad of [
    { '': 'v' },
    { ['k'.repeat(65)]: 'v' },
    { k: 'v'.repeat(65) },
    { k: 1 },
    JSON.parse('{"__proto__":42}'),
    Object.fromEntries(Array.from({ length: 17 }, (_, i) => ['k' + i, 'v'])),
  ])
    expect(reportFilterSchema.safeParse({ tags: bad }).success).toBe(false);
  expect(reportFilterSchema.safeParse({ limit: 5001 }).success).toBe(false);
  expect(
    reportFilterSchema.parse({
      tags: Object.fromEntries(
        Array.from({ length: 16 }, (_, i) => ['k' + i, 'v']),
      ),
    }).tags,
  ).toHaveProperty('k15');
});

it('filters all report queries and attribution before sampling, with exact all-pairs semantics', () => {
  const { store, engine, workflowId } = setup();
  seed(store, workflowId, 'selected', 3);
  const filter = {
    workflowId,
    since: '2026-11-02T00:00:00.000Z',
    until: '2026-11-08T00:00:00.000Z',
    limit: 1,
    tags,
  };
  const expected = engine.report(filter);
  seed(store, workflowId, 'missing-pair', 7, { repo: tags.repo });
  seed(store, workflowId, 'wrong-case', 6, { ...tags, repo: 'DGCA/interlock' });
  seed(store, workflowId, 'untagged', 5, null);
  seed(store, 'other-workflow', 'other-workflow-run', 4);
  seed(store, workflowId, 'before-window', 1);
  seed(store, workflowId, 'after-window', 9);
  const report = engine.report(filter);
  expect(content(report)).toEqual(content(expected));
  expect(report.summary.totalRuns).toBe(1);
  expect(report.summary.humanWaitMs.median).toBe(10_000);
  expect(report.claims).toMatchObject({
    totalAttempts: 1,
    failures: 1,
    leaseExpiries: 1,
    transientRecoveries: 1,
    stalls: 1,
    continuingSession: { count: 1 },
  });
  expect(report.usage.tokens.inputTokens).toBe(6);
  expect(report.usage.costs).toMatchObject([
    { currency: 'USD', amountMicros: 6 },
  ]);
  expect(report.usage.byRun.map((r) => r.runId)).toEqual(['selected']);
  expect(report.usage.byNode.map((n) => n.nodeId)).toEqual(['selected']);
  expect(report.usage.byModel.map((m) => m.model).sort()).toEqual([
    'overhead',
    'selected',
  ]);
  expect(report.usage.byProvider.map((p) => p.provider)).toEqual(['selected']);
  expect(
    engine.report({ tags: { repo: tags.repo }, limit: 1 }).usage.byRun[0].runId,
  ).toBe('after-window');
  expect(engine.report({ tags: { batch: 'absent' } }).summary.totalRuns).toBe(
    0,
  );
  const omitted = engine.report({});
  expect(content(engine.report({ tags: {} }))).toEqual(content(omitted));
  expect(omitted.filter).toEqual({ limit: 500 });
});

it('uses the covering tag index in the actual report selection query', () => {
  const { store, workflowId } = setup();
  seed(store, workflowId, 'indexed', 3);
  const db = (store as unknown as { db: import('node:sqlite').DatabaseSync })
    .db;
  const prepare = db.prepare.bind(db);
  let reportSql = '';
  vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
    if (sql.includes('SELECT d.value FROM page CROSS JOIN documents'))
      reportSql = sql;
    return prepare(sql);
  });
  expect(
    store
      .runsForReport(
        { tags: { repo: tags.repo, batch: tags.batch }, limit: 1 },
        [],
      )
      .map((r) => r.id),
  ).toEqual(['indexed']);
  expect(reportSql).toContain('run_tags');
  const plan = prepare('EXPLAIN QUERY PLAN ' + reportSql).all(
    '[]',
    'repo',
    tags.repo,
    'batch',
    tags.batch,
    1,
  );
  expect(JSON.stringify(plan)).toContain('COVERING INDEX run_tags_match');
});

it('shares repeatable report CLI tag parsing and rejects ambiguous keys', () => {
  expect(
    parseReportArgs([
      '--tag',
      'repo=dgca/interlock',
      '--tag=batch=factory=7',
      '--tag',
      'empty=',
      '--json',
    ]),
  ).toMatchObject({
    filter: { tags: { repo: 'dgca/interlock', batch: 'factory=7', empty: '' } },
    json: true,
  });
  for (const args of [
    ['--tag', 'bad'],
    ['--tag', 'repo=a', '--tag', 'repo=b'],
    ['--tag', 'x=' + 'v'.repeat(65)],
  ])
    expect(() => parseReportArgs(args)).toThrow();
});

it('compares inclusive report bounds by instant across offsets and timestamp precision', () => {
  const { store, engine, workflowId } = setup();
  const boundary = seed(store, workflowId, 'at-boundary', 3);
  for (const [id, createdAt] of [
    ['before-boundary', '2026-11-02T23:59:59.999Z'],
    ['after-boundary', '2026-11-03T00:00:00.001Z'],
  ]) {
    store.put('runs', { ...boundary, id, createdAt });
  }
  for (const value of [
    '2026-11-03T00:00:00.000Z',
    '2026-11-03T00:00:00Z',
    '2026-11-03T01:00:00+01:00',
    '2026-11-02T17:00:00-07:00',
    '2026-11-03T00:00:00.0000Z',
  ]) {
    const report = engine.report({
      workflowId,
      tags,
      since: value,
      until: value,
    });
    expect(report.summary.totalRuns, value).toBe(1);
    expect(
      report.usage.byRun.map((r) => r.runId),
      value,
    ).toEqual(['at-boundary']);
    expect(report.window).toEqual({ since: value, until: value });
    expect(
      engine.report({ workflowId, tags, since: value }).summary.totalRuns,
      value,
    ).toBe(2);
    expect(
      engine.report({ workflowId, tags, until: value }).summary.totalRuns,
      value,
    ).toBe(2);
  }
  expect(
    engine
      .report({ workflowId, tags, since: '2026-11-03T00:00:00.0001Z' })
      .usage.byRun.map((r) => r.runId),
  ).toEqual(['after-boundary']);
  expect(
    engine
      .report({ workflowId, tags, until: '2026-11-02T23:59:59.9999Z' })
      .usage.byRun.map((r) => r.runId),
  ).toEqual(['before-boundary']);
});

it('rejects malformed or out-of-range date bounds in the actual core schema before execution', () => {
  const { engine } = setup();
  const malformed = [
    '2026-11-03T00:00:00+24:00',
    '2026-11-03T00:00:00+01:99',
    '2026-11-03T00:00:00+99:99',
    '2026-02-30T00:00:00Z',
    '2025-02-29T00:00:00Z',
    '2026-11-03T24:00:00Z',
  ];
  for (const key of ['since', 'until'] as const) {
    for (const value of [
      ...malformed,
      '9999-12-31T23:59:59-01:00',
      '0000-01-01T00:00:00+01:00',
    ]) {
      expect(
        reportFilterSchema.safeParse({ [key]: value }).success,
        key + ' ' + value,
      ).toBe(false);
      expect(() => engine.report({ [key]: value })).toThrow();
    }
  }
  expect(
    reportFilterSchema.safeParse({ since: '9999-12-31T23:59:59.9999Z' })
      .success,
  ).toBe(false);
  expect(
    reportFilterSchema.safeParse({ until: '9999-12-31T23:59:59.9999Z' })
      .success,
  ).toBe(true);
  expect(
    engine.report({
      since: '0000-01-01T00:00:00Z',
      until: '9999-12-31T23:59:59.9999Z',
    }).summary.totalRuns,
  ).toBe(0);
});

it('keeps supported year limits inclusive after offset and fraction normalization', () => {
  const { store, engine, workflowId } = setup();
  const run = seed(store, workflowId, 'current', 3);
  for (const [id, createdAt] of [
    ['first', '0000-01-01T00:00:00.000Z'],
    ['last', '9999-12-31T23:59:59.999Z'],
  ])
    store.put('runs', {
      ...run,
      id,
      createdAt,
      updatedAt: createdAt,
      executions: [],
    });
  expect(
    engine.report({
      since: '0000-01-01T01:00:00+01:00',
      until: '9999-12-31T23:59:59.9999Z',
    }).summary.totalRuns,
  ).toBe(3);
  expect(
    engine
      .report({
        since: '9999-12-31T23:59:59.999Z',
        until: '9999-12-31T23:59:59.9999Z',
      })
      .usage.byRun.map((r) => r.runId),
  ).toEqual(['last']);
  expect(
    engine
      .report({ since: '0000-01-01T00:00:00.0001Z' })
      .usage.byRun.map((r) => r.runId),
  ).not.toContain('first');
});

it('builds the dashboard from the same report, with exact counts, the previous window, trend and stage spend', async () => {
  const { store, engine } = setup();
  const def = blankDefinition();
  const agent = def.nodes.find((node) => node.kind === 'agent')!;
  agent.stage = 'review';
  const wf = engine.create('Dashboard', '', def);
  const { latestVersion } = engine.publish(wf.id);
  const putRun = (id: string, createdAt: string, status: Run['status']) =>
    store.put('runs', {
      id,
      workflowId: wf.id,
      workflowName: 'Dashboard',
      version: latestVersion,
      status,
      createdAt,
      updatedAt: createdAt,
      cursor: agent.id,
      input: {},
      value: {},
      executions: [
        {
          id: `${id}-e`,
          nodeId: agent.id,
          kind: 'agent',
          label: agent.label,
          status,
          startedAt: createdAt,
          completedAt: new Date(Date.parse(createdAt) + 60_000).toISOString(),
          childRunIds: [],
          nextItem: 0,
          input: {},
        },
      ],
    } satisfies Run);
  putRun('previous-1', '2026-11-03T10:00:00.000Z', 'completed');
  putRun('current-1', '2026-11-09T10:00:00.000Z', 'completed');
  putRun('current-2', '2026-11-12T10:00:00.000Z', 'completed');
  putRun('current-3', '2026-11-14T10:00:00.000Z', 'failed');
  const attempt = (workId: string, cost?: number): UsageAttempt => ({
    id: `${workId}:1`,
    workId,
    runId: 'current-1',
    attempt: 1,
    nodeId: agent.id,
    label: agent.label,
    workerId: 'worker',
    claimedAt: '2026-11-09T10:00:01.000Z',
    endedAt: '2026-11-09T10:00:59.000Z',
    outcome: 'completed',
    ...(cost === undefined
      ? {}
      : {
          snapshot: {
            sequence: 1,
            final: true,
            models: [
              {
                provider: 'anthropic',
                model: 'model-a',
                inputTokens: 10,
                outputTokens: 5,
                cost: {
                  amountMicros: cost,
                  currency: 'USD',
                  source: 'provider',
                },
              },
            ],
          },
        }),
  });
  store.put('usageAttempts', attempt('work-a', 30_000));
  store.put('usageAttempts', attempt('work-b'));
  const caller = appRouter.createCaller({ engine });
  const filter = {
    workflowId: wf.id,
    since: '2026-11-08T00:00:00.000Z',
    until: '2026-11-15T00:00:00.000Z',
    limit: 1000,
  };
  const dashboard = await caller.report.dashboard(filter);
  const report = await caller.report.summary(filter);
  expect({ ...dashboard.report, generatedAt: '' }).toEqual({
    ...report,
    generatedAt: '',
  });
  expect(dashboard.report.summary.totalRuns).toBe(3);
  expect(dashboard.previous?.summary.totalRuns).toBe(1);
  expect(dashboard.previous?.window.since).toBe('2026-11-01T00:00:00.000Z');
  expect(dashboard.trend).toHaveLength(7);
  expect(dashboard.trend.map((bucket) => bucket.runs)).toEqual([
    0, 1, 0, 0, 1, 0, 1,
  ]);
  expect(dashboard.trend[6].failed).toBe(1);
  expect(dashboard.trend[1].durationMs.median).toBe(60_000);
  expect(dashboard.spendByStage).toEqual([
    {
      stage: 'review',
      costMicros: 30_000,
      currency: 'USD',
      attempts: 2,
      measuredAttempts: 1,
    },
  ]);
  expect(dashboard.limited).toBe(false);
  expect(dashboard.counts).toEqual({
    current: {
      runs: 3,
      completed: 2,
      failed: 1,
      cancelled: 0,
      hiddenRoutineCount: 0,
    },
    previous: {
      runs: 1,
      completed: 1,
      failed: 0,
      cancelled: 0,
      hiddenRoutineCount: 0,
    },
  });
  // A limit below the window's runs samples the report but keeps exact counts.
  const limited = await caller.report.dashboard({ ...filter, limit: 2 });
  expect(limited.limited).toBe(true);
  expect(limited.report.summary.totalRuns).toBe(2);
  expect(limited.counts.current.runs).toBe(3);
  expect(limited.counts.previous?.runs).toBe(1);
  const allTime = await caller.report.dashboard({ workflowId: wf.id });
  expect(allTime.previous).toBeNull();
  expect(allTime.trend).toEqual([]);
});

it('excludes routine completions before sampling and counting either report window', async () => {
  const { store, engine, workflowId } = setup();
  const caller = appRouter.createCaller({ engine });
  const filter = {
    tags,
    since: '2026-11-08T00:00:00Z',
    until: '2026-11-15T00:00:00Z',
    limit: 2,
  };
  for (const day of [1, 8]) {
    seed(store, workflowId, 'success-' + day, day);
    const failure = seed(store, workflowId, 'failure-' + day, day + 1);
    failure.updatedAt = failure.executions[0].completedAt = new Date(
      Date.parse(failure.createdAt) + 30000,
    ).toISOString();
    store.put('runs', { ...failure, status: 'failed', routine: true });
  }
  const baseline = await caller.report.dashboard(filter);
  for (const day of [3, 4, 5, 10, 11, 12]) {
    const run = seed(store, workflowId, 'poll-' + day, day);
    store.put('runs', { ...run, routine: true });
  }
  const extra = seed(store, workflowId, 'wrong-tag', 14, { repo: tags.repo });
  store.put('runs', { ...extra, routine: true });
  const dashboard = await caller.report.dashboard(filter);
  const visible = {
    runs: 2,
    completed: 1,
    failed: 1,
    cancelled: 0,
    hiddenRoutineCount: 3,
  };
  expect(dashboard.counts).toEqual({ current: visible, previous: visible });
  expect(dashboard.limited).toBe(false);
  expect(content(dashboard.report)).toEqual(content(baseline.report));
  expect(dashboard.previous).toEqual(baseline.previous);
  expect(dashboard.trend).toEqual(baseline.trend);
  expect(dashboard.spendByStage).toEqual(baseline.spendByStage);
  for (const window of [dashboard.report, dashboard.previous!])
    expect(window.summary.durationMs.median).toBe(20000);
  const limited = await caller.report.dashboard({
    ...filter,
    includeRoutine: true,
  });
  expect(limited.limited).toBe(true);
  expect(limited.report.summary.totalRuns).toBe(2);
  expect(limited.previous?.summary.totalRuns).toBe(2);
  const full = await caller.report.dashboard({
    ...filter,
    includeRoutine: true,
    limit: 5,
  });
  expect(full.limited).toBe(false);
  expect(full.counts).toEqual(limited.counts);
  for (const counts of [full.counts.current, full.counts.previous])
    expect(counts).toEqual({
      ...visible,
      runs: 5,
      completed: 4,
      hiddenRoutineCount: 0,
    });
  expect(full.report.usage.tokens.inputTokens).toBe(100);
  expect(full.report.usage.costs[0].amountMicros).toBe(100);
  expect(full.previous?.usage.costs[0].amountMicros).toBe(30);
});

it('counts hidden matches at adjacent window boundaries without hydrating unrelated payloads', async () => {
  const { store, engine, workflowId } = setup();
  const caller = appRouter.createCaller({ engine });
  const selected = seed(store, workflowId, 'start', 8);
  const prior = seed(store, workflowId, 'prior', 7);
  store.put('runs', {
    ...prior,
    routine: true,
    createdAt: '2026-11-07T23:59:59.999Z',
  });
  const unrelated = seed(store, workflowId, 'unrelated', 9, { repo: 'other' });
  store.transaction(() => {
    for (let i = 0; i < 250; i++)
      store.put('runs', { ...unrelated, id: 'other-' + i });
  });
  const parse = vi.spyOn(JSON, 'parse');
  const dashboard = await caller.report.dashboard({
    tags,
    since: selected.createdAt,
    until: '2026-11-10T00:00:00Z',
  });
  const payloads = parse.mock.calls
    .map(([value]) => value)
    .filter((value) => typeof value === 'string' && value.includes('"input":'));
  parse.mockRestore();
  expect(payloads.some((value) => value.includes('"id":"start"'))).toBe(true);
  expect(
    payloads.some((value) => value.includes('"id":"start-execution"')),
  ).toBe(true);
  expect(payloads.join('')).not.toMatch(/prior|other-|unrelated/);
  expect(dashboard.counts.current).toMatchObject({
    runs: 1,
    hiddenRoutineCount: 0,
  });
  expect(dashboard.counts.previous).toMatchObject({
    runs: 0,
    hiddenRoutineCount: 1,
  });
  const all = await caller.report.dashboard({ tags });
  expect(all.counts.previous).toBeNull();
  expect(all.counts.current.hiddenRoutineCount).toBe(1);
  expect(all.trend).toEqual([]);
});

it('preserves insertion order at the sample boundary for equal creation times', () => {
  const { store, engine, workflowId } = setup();
  const first = seed(store, workflowId, 'first', 3);
  store.put('runs', { ...first, routine: true });
  seed(store, workflowId, 'second', 3);
  seed(store, workflowId, 'third', 3);
  for (const [filter, expected] of [
    [{}, 'second'],
    [{ includeRoutine: true }, 'first'],
    [{ workflowId }, 'first'],
  ] as const)
    expect(
      engine
        .report({ ...filter, limit: 1 })
        .usage.byRun.map((run) => run.runId),
    ).toEqual([expected]);
});
