import type { Engine } from '@interlock/runtime';
import {
  blankDefinition,
  nodeSchema,
  type WorkflowDefinition,
} from '@interlock/core';

export function workflowCall(
  workflowId: string,
  mode?: 'wait' | 'detached',
  after = false,
): WorkflowDefinition {
  const definition = blankDefinition();
  definition.nodes[1] = nodeSchema.parse({
    id: 'agent',
    kind: 'workflow',
    label: 'Start investigation',
    workflowId,
    version: 1,
    ...(mode ? { mode } : {}),
  });
  if (after) {
    definition.nodes.splice(
      2,
      0,
      nodeSchema.parse({
        id: 'after',
        kind: 'agent',
        label: 'Continue supervisor',
        prompt: 'Continue',
        maxAttempts: 1,
      }),
    );
    definition.edges[1].target = 'after';
    definition.edges.push({
      id: 'after-exit',
      source: 'after',
      target: 'exit',
      port: 'default',
    });
  }
  return definition;
}

export function independentSuccessorWork(engine: Engine) {
  const publish = (d = blankDefinition()) => {
    const w = engine.create('Continuation scope', '', d);
    engine.publish(w.id);
    return w.id;
  };
  const finish = (id: string) => {
    const work = engine.available(id).find((w) => w.runId === id)!;
    const claimed = engine.claim(work.id, {
      workerId: 'regression',
      freshContext: false,
      tools: [],
      skills: [],
    });
    engine.submit(claimed.id, claimed.token!, null);
  };
  const leaf = publish();
  const d = workflowCall(leaf, 'detached', true);
  d.nodes[d.nodes.length - 1] = nodeSchema.parse({
    ...d.nodes.at(-1)!,
    continueAsNew: { maxRuns: 2 },
  });
  const first = engine.start(publish(d), null).run;
  finish(engine.store.runs().find((r) => r.parentRunId === first.id)!.id);
  finish(first.id);
  engine.pump();
  const successor = engine.run(first.id).chain!.nextRunId!;
  finish(successor);
  engine.pump();
  const child = engine.store.runs().find((r) => r.parentRunId === successor)!;
  return { first, successor, child, finish };
}
