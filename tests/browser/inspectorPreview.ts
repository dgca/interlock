import { renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  blankDefinition,
  nodeSchema,
  type WorkflowDefinition,
} from '@interlock/core';
import { RunnerPairing } from '../../packages/runtime/src/executors/runnerPairing';
import { parallelDefinition } from '../fixtures/parallel';
import { batchDefinition } from '../fixtures/batch';
import { workflowCall } from '../fixtures/detached';
import { openBrowserApp } from './app';
import { paths } from '../../packages/ui/src/routes/paths';

export async function preview(ui?: string) {
  const app = await openBrowserApp({ ui, fileBacked: true });
  const { engine } = app;
  try {
    const start = (
      name: string,
      definition: WorkflowDefinition,
      input: string[] | null = null,
    ) => {
      const workflow = engine.create(name, '', definition);
      engine.publish(workflow.id);
      return engine.start(workflow.id, input).run;
    };
    const simple = blankDefinition();
    simple.nodes[1] = nodeSchema.parse({
      id: 'agent',
      kind: 'input',
      label: 'Review release notes',
      position: simple.nodes[1].position,
      humanInput: {
        question: 'Are the release notes ready?',
        answer: { kind: 'text' },
      },
    });
    const normal = start('Prepare release', simple);
    const agent = start('Check documentation', blankDefinition());
    const batch = start('Check examples', batchDefinition(), [
      'Setup',
      'Examples',
      'Reference',
    ]);
    const attached = start(
      'Documentation review',
      workflowCall(agent.workflowId),
    );
    const detached = start(
      'Start follow-up',
      workflowCall(agent.workflowId, 'detached'),
    );
    const group = parallelDefinition({ keys: ['Documentation', 'Tests'] });
    for (let i = 0; i < 2; i++)
      group.nodes[2 + i] = nodeSchema.parse({
        id: 'r' + i,
        parallelId: 'parallel',
        parallelBranchId: 'r' + i,
        kind: 'input',
        label: 'Review details',
        humanInput: {
          question: 'Approve this section?',
          answer: { kind: 'text' },
        },
      });
    const requests = start('Review changes', group);
    const long = start('Validate release', group);
    const prior = start('Previous checks', group);
    const earlier = prior.executions.at(-1)!;
    for (const child of engine.inspect(prior.id).children) {
      child.parentRunId = long.id;
      child.status = 'completed';
      for (const step of child.executions) step.status = 'completed';
      engine.store.put('runs', child);
    }
    const latest = long.executions.pop()!;
    long.executions.push({ ...earlier, status: 'completed' });
    for (let i = 0; i < 22; i++)
      long.executions.push({
        ...long.executions[0],
        id: randomUUID(),
        kind: 'script',
        label: 'Validate example ' + (i + 1),
        output: { valid: true },
      });
    long.executions.push(latest);
    engine.store.put('runs', long);
    const queued = start('Pending release', blankDefinition());
    engine.store.put('runs', {
      ...queued,
      executions: [],
      admission: {
        queuedAt: queued.createdAt,
        priority: 0,
        position: 1,
        after: [],
        blockers: [],
        hold: { reason: 'Scheduled', at: queued.createdAt },
      },
      status: 'queued',
    });
    const finish = (title: string) => {
      const run = start(title, blankDefinition());
      const work = engine.available(run.id)[0];
      const claim = engine.claim(work.id, {
        workerId: 'fixture',
        tools: [],
        skills: [],
        freshContext: true,
      });
      engine.submit(work.id, claim.token!, { review: 'Ready for publication' });
      return engine.run(run.id);
    };
    const terminal = finish('Release summary');
    const deleted = finish('Archived version');
    engine.store.remove('versions', deleted.workflowId + ':' + deleted.version);
    const missing = finish('Unavailable files');
    const tracked = engine.inspect(missing.id).runFolder;
    if (tracked?.state === 'available')
      renameSync(tracked.path, tracked.path + '-offline');
    // Show a recorded Script without running a shell or leaving a timer behind.
    const script = finish('Generate release notes');
    const scriptStep = script.executions[1];
    const recorded = engine.store.get<{
      id: string;
      definition: WorkflowDefinition;
    }>('versions', script.workflowId + ':' + script.version)!;
    recorded.definition.nodes[1] = nodeSchema.parse({
      kind: 'script',
      id: 'agent',
      label: 'Generate notes',
      position: simple.nodes[1].position,
      command: 'return input',
      language: 'javascript',
    });
    engine.store.put('versions', recorded);
    engine.store.put('runs', {
      ...script,
      status: 'running',
      cursor: 'agent',
      output: undefined,
      executions: [
        script.executions[0],
        {
          ...scriptStep,
          kind: 'script',
          label: 'Generate notes',
          status: 'running',
          output: undefined,
          completedAt: undefined,
        },
      ],
    });
    const pairing = new RunnerPairing(engine, engine.executors.pull, Date.now);
    const pair = pairing.request({
      name: 'Build runner',
      clientId: 'build',
      root: '/work',
      harnesses: ['codex'],
    });
    pairing.approve({ pairId: pair.pairId });
    return {
      ...app,
      seedPendingCleanup() {
        // Simulate a stop after reservation, before touching any files.
        const id = terminal.id;
        const folder = engine.store.get<{ id: string }>('runFolders', id)!;
        engine.store.transaction(() => {
          engine.store.put('runFolders', { ...folder, state: 'removing' });
          engine.store.put('removingRunFolders', { id });
        });
      },
      routes: Object.fromEntries(
        Object.entries({
          normal,
          requests,
          long,
          agent,
          batch,
          attached,
          detached,
          queued,
          terminal,
          deleted,
          missing,
          script,
        }).map(([key, run]) => [key, app.url + paths.run(run.id)]),
      ),
    };
  } catch (e) {
    await app.close();
    throw e;
  }
}
if (process.argv[1]?.endsWith('inspectorPreview.ts')) {
  const app = await preview();
  if (process.argv.includes('--pending-cleanup')) app.seedPendingCleanup();
  console.log(app.routes);
  process.once('SIGINT', () => void app.close());
  process.once('SIGTERM', () => void app.close());
}
