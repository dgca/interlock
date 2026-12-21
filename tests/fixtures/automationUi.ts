import { expect } from 'vitest';
import {
  blankDefinition,
  eventConfigSchema,
  scheduleConfigSchema,
  SCHEDULE_LAG_THRESHOLD_MS,
  type Workflow,
} from '@interlock/core';
export const definition = {
  ...blankDefinition(),
  inputSchema: {
    type: 'object',
    properties: {
      repository: {
        type: 'string',
        title: 'Repository',
        default: 'dgca/interlock',
      },
      attempts: { type: 'integer', title: 'Attempts', default: 2 },
      options: { type: 'object', default: {} },
    },
    required: ['repository', 'attempts'],
  },
};
export const workflow: Workflow = {
  id: 'w',
  name: 'Repository review',
  description: '',
  draft: definition,
  draftRevision: 1,
  latestVersion: 1,
  archived: false,
  ownerWorkflowId: null,
  createdAt: '2026-11-08T12:00:00Z',
  updatedAt: '2026-11-08T12:00:00Z',
};
export const trigger = () => ({
  ...scheduleConfigSchema.parse({
    name: 'Daily review',
    timing: { type: 'interval', intervalMs: 300000 },
    input: { repository: 'dgca/interlock', attempts: 2, options: {} },
  }),
  id: 't',
  workflowId: 'w',
  revision: 4,
  enabled: false,
  anchorAt: workflow.createdAt,
  nextFireAt: '2026-11-09T12:00:00Z',
  createdAt: workflow.createdAt,
  updatedAt: workflow.createdAt,
  consecutiveFailures: 0,
  lagMs: 0,
  lagThresholdMs: SCHEDULE_LAG_THRESHOLD_MS,
  excessiveLag: false,
  workflowName: workflow.name,
  canEnable: true,
  holds: [],
  holdCount: 0,
  publishedVersion: 1,
});
export const inspection = (t = trigger()) => ({
  trigger: t,
  upcoming: [],
  fires: { items: [], total: 0, nextOffset: null },
  deliveries: { items: [], total: 0, nextOffset: null },
});

export const fullAccess = {
  required: true,
  workflowId: 'w',
  hasFullAccess: true,
  fingerprint: 'reviewed-hash',
  workflows: [
    {
      workflowId: 'w',
      name: workflow.name,
      version: 1,
      agents: [
        {
          nodeId: 'agent',
          label: 'Author',
          profileName: 'Codex',
          permissions: 'full-access',
          source: 'global',
          rules: [],
        },
      ],
      rules: [],
      warnings: [],
    },
  ],
  pending: [],
};

export function button(label: string) {
  const b = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === label,
  );
  expect(b, label).toBeTruthy();
  return b!;
}
export function field(label: string) {
  const l = [...document.querySelectorAll<HTMLLabelElement>('label')].find(
    (l) => l.textContent?.replace(/\s*\*$/, '').trim() === label,
  );
  expect(l, label).toBeTruthy();
  return document.getElementById(l!.htmlFor) as HTMLInputElement;
}

export const eventPreview = {
  ...fullAccess,
  trigger: {
    ...trigger(),
    ...eventConfigSchema.parse({
      kind: 'event',
      name: 'Watch source',
      events: ['completed'],
      scope: { type: 'workflow', workflowId: 'source', includeChildren: true },
      exitNodeId: 'published',
    }),
  },
};

export const cleanupEvent = {
  ...trigger(),
  ...eventConfigSchema.parse({
    kind: 'event',
    name: 'Cleanup',
    events: ['completed'],
    scope: { type: 'workflow', workflowId: 'w' },
    exitNodeId: 'exit',
    waitForQuiescence: true,
  }),
};
