import {
  boardImportSetupSchema,
  definitionSchema,
  InterlockError,
  type WorkflowDefinition,
  type Workflow,
  type BoardImportSetup,
  type BoardImportResult,
  type BoardSuggestion,
  type VariableRequirement,
} from '@interlock/core';
import type { Engine } from '@interlock/runtime';
import { fingerprint } from '@interlock/runtime/versionIdentity';
import {
  applyBoardImport,
  previewBoardImport,
} from '@interlock/runtime/boardImport';
import sdlcV2 from '../../../workflows/sdlc-v2.json';
import prWatcher from '../../../workflows/pr-watcher.json';
import evaluate from '../../../workflows/evaluate.json';
import issueIntake from '../../../workflows/github-issue-intake.json';
import { provisionStarterVariables } from './starterVariables.js';
import { z } from 'zod';
import { p } from './trpc.js';

const sdlcColumns = [
  { id: 'planning', name: 'Planning' },
  { id: 'implementation', name: 'Implementation' },
  { id: 'review', name: 'Review' },
  { id: 'delivery', name: 'Delivery' },
];
const sdlcBoard: BoardSuggestion = {
  id: 'sdlc-board',
  name: 'Software development',
  columns: sdlcColumns,
  stages: sdlcColumns.map((column) => ({ ...column, columnId: column.id })),
};
/** A portable bundle: a root workflow and the helpers it owns and calls. */
interface StarterBundle {
  rootId: string;
  variables?: VariableRequirement[];
  workflows: {
    id: string;
    name: string;
    description: string;
    draft: unknown;
    versions: { definition: unknown }[];
  }[];
}
const bundleRoot = (bundle: StarterBundle) => {
  const root = bundle.workflows.find((w) => w.id === bundle.rootId)!;
  return {
    name: root.name,
    description: root.description,
    definition: root.draft,
  };
};
const sdlcV2Bundle = sdlcV2 as StarterBundle;
const prWatcherBundle = prWatcher as StarterBundle;
const intakeBundle = issueIntake as StarterBundle;
const softwareDeliveryGuidance = {
  id: 'ea139c6a-6c01-46e7-97b0-ef89e508ea53',
  name: 'Software delivery guidance',
  description: 'Shared guidance for coding and review assignments.',
  content: [
    '- Make routine, reversible decisions yourself. Use the original request and repo conventions to resolve ambiguity. Record assumptions that materially affect the result.',
    '- Use the artifact locations specified by the assignment for plans, review findings, and verification evidence. Keep the handoff focused on the result, what you verified, and any open issues.',
    '- Escalate when progress requires missing access, required approval, or a decision that would materially change the requested outcome. Explain what is blocked, what you tried, and what you need. Respect the workflow’s explicit approval gates.',
  ].join('\n'),
};
const catalog = [
  {
    id: 'sdlc',
    // Tracked as `sdlc-v2`, its catalog identity before it replaced the first
    // SDLC starter: earlier copies stay recognized, copies of the first don't.
    trackedAs: 'sdlc-v2',
    template: bundleRoot(sdlcV2Bundle),
    bundle: sdlcV2Bundle,
    sharedPrompt: softwareDeliveryGuidance,
    boardSuggestion: sdlcBoard,
    summary:
      'Plan, build, and review a change, with its own Plan and Change review.',
    requirements:
      'The coding agent inherits your permissions (Full access by default). Fresh reviewers use Standard with Git inspection in a managed worktree. Checks run without prompting. Pin them with checkCommands.',
  },
  {
    id: 'pr-watcher',
    template: bundleRoot(prWatcherBundle),
    bundle: prWatcherBundle,
    sharedPrompt: softwareDeliveryGuidance,
    boardSuggestion: undefined,
    summary:
      'Experimental. Fix failing checks and trusted review comments on a pull request.',
    requirements:
      'gh signed in, coding agent and fresh reviewer. Pushes reviewed fixes to the pull request branch: never forced, never the default branch.',
  },
  {
    id: 'evaluate-comparison',
    template: evaluate,
    boardSuggestion: undefined,
    summary: 'Evaluate retained comparison results against a fixed rubric.',
    requirements:
      'Needs a completed workflow comparison. Review mode requires a fresh reviewer.',
  },
  {
    id: 'github-issue-intake',
    template: bundleRoot(intakeBundle),
    bundle: intakeBundle,
    boardSuggestion: undefined,
    summary:
      'Experimental, not yet run against live GitHub. Start one run of your workflow per open GitHub issue with your label, on a schedule you create.',
    requirements:
      'On each issue it starts, removes your label and adds a picked-up label. Set the github_token Secret.',
  },
] as const;
type Starter = (typeof catalog)[number];
const bundleOf = (s: Starter) => ('bundle' in s ? s.bundle : undefined);
const sharedPromptOf = (s: Starter) =>
  'sharedPrompt' in s ? s.sharedPrompt : undefined;
/** The identity copies are tracked under, and helper identities start with. */
const trackedId = (s: Starter) => ('trackedAs' in s ? s.trackedAs : s.id);
/** Earlier catalog identities that still select a starter. */
const aliases: Record<string, string> = { 'sdlc-v2': 'sdlc' };
const findStarter = (id: string) =>
  catalog.find((s) => s.id === (aliases[id] ?? id));
interface Copy {
  id: string;
  starterId: string;
}
interface Receipt {
  id: string;
  requestHash: string;
  workflowId: string;
  created: boolean;
  boardSetup?: BoardImportResult;
}
function contentHash(definition: WorkflowDefinition) {
  const order = (a: { id: string }, b: { id: string }) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  return fingerprint({
    ...definition,
    nodes: definition.nodes
      .map(({ position: _position, ...n }) => n)
      .sort(order),
    edges: [...definition.edges].sort(order),
  });
}
function existing(engine: Engine, starter: Starter) {
  const workflows = engine.store.workflows();
  const starterId = trackedId(starter),
    bundleId = bundleOf(starter)?.rootId;
  const known = new Set(
    engine.store
      .list<Copy>('starterCopies')
      .filter((c) => c.starterId === starterId)
      .map((c) => c.id),
  );
  const tracked = workflows.find((w) => known.has(w.id) || w.id === bundleId);
  if (tracked) return tracked;
  const hash = contentHash(definitionSchema.parse(starter.template.definition));
  const retained = engine.store.listVersions();
  return workflows.find((w) =>
    [
      w.draft,
      ...retained.filter((v) => v.workflowId === w.id).map((v) => v.definition),
    ].some((d) => {
      // Historical definitions may use node kinds the current schema no longer supports.
      const parsed = definitionSchema.safeParse(d);
      return parsed.success && hash === contentHash(parsed.data);
    }),
  );
}
const reference = (w: Workflow) => ({
  id: w.id,
  name: w.name,
  archived: w.archived,
  latestVersion: w.latestVersion,
});
function starterBoardPreview(
  engine: Engine,
  workflow: {
    id: string;
    name: string;
    draft: WorkflowDefinition;
    boardSuggestion: BoardSuggestion;
  },
  includeBoardCatalog = true,
) {
  const preview = previewBoardImport(
    engine.store,
    {
      format: 'interlock-workflows',
      formatVersion: 11,
      rootId: workflow.id,
      workflows: [
        {
          ...workflow,
          description: '',
          ownerWorkflowId: null,
          draftRevision: 1,
          versions: [],
        },
      ],
    },
    includeBoardCatalog,
  );
  // The catalog ID identifies a template. Board setup always applies to a new copy.
  for (const suggestion of preview.suggestions)
    for (const member of suggestion.workflows) member.currentBoardId = null;
  return preview;
}

function setupForCopy(
  setup: BoardImportSetup,
  starterIds: string[],
  workflowId: string,
): BoardImportSetup {
  const replaceId = <T>(record: Record<string, T>) =>
    Object.fromEntries(
      Object.entries(record).map(([key, value]) => [
        starterIds.includes(key) ? workflowId : key,
        value,
      ]),
    );
  return {
    requestId: setup.requestId,
    choices: setup.choices.map((choice) => ({
      ...choice,
      expectedBoards: replaceId(choice.expectedBoards),
      ...(choice.action === 'existing'
        ? { stageColumns: replaceId(choice.stageColumns) }
        : {}),
    })),
  };
}

function starterDefinition(source: unknown, promptId?: string) {
  const definition = definitionSchema.parse(source);
  if (!promptId) return definition;
  return {
    ...definition,
    nodes: definition.nodes.map((node) =>
      node.kind === 'agent'
        ? {
            ...node,
            promptIds: [...new Set([promptId, ...(node.promptIds ?? [])])],
          }
        : node,
    ),
  };
}

/**
 * Give a new root copy its own published copies of the bundle's helpers, owned
 * by it, and point the root's Workflow steps at them. Each helper keeps a
 * permanent identity of its own: `<starter id>/<bundle helper id>`.
 */
function addHelpers(
  engine: Engine,
  starterId: string,
  bundle: StarterBundle,
  rootId: string,
  publishedBy?: string,
  promptId?: string,
) {
  const ids = new Map<string, { id: string; version: number }>();
  for (const helper of bundle.workflows) {
    if (helper.id === bundle.rootId) continue;
    const copy = engine.create(
      helper.name,
      helper.description,
      starterDefinition(helper.versions.at(-1)!.definition, promptId),
      rootId,
    );
    engine.publish(copy.id, false, publishedBy);
    const version = engine.workflow(copy.id).latestVersion;
    ids.set(helper.id, { id: copy.id, version });
    engine.store.put<Copy>('starterCopies', {
      id: copy.id,
      starterId: `${starterId}/${helper.id}`,
    });
  }
  const root = engine.workflow(rootId);
  engine.update(rootId, {
    draftRevision: root.draftRevision,
    draft: {
      ...root.draft,
      nodes: root.draft.nodes.map((node) => {
        const target = node.kind === 'workflow' && ids.get(node.workflowId);
        return target
          ? { ...node, workflowId: target.id, version: target.version }
          : node;
      }),
    },
  });
}

/**
 * Compact choices name their suggested board; `boardSetup: true` or one
 * `starterId` adds the full board setup preview.
 */
export function listStarters(
  engine: Engine,
  q: { starterId?: string; boardSetup?: boolean } = {},
) {
  const detail = q.boardSetup || q.starterId !== undefined;
  const one = q.starterId === undefined ? undefined : findStarter(q.starterId);
  if (q.starterId !== undefined && !one)
    throw new InterlockError('Starter not found');
  const chosen = one ? [one] : catalog;
  return chosen.map((s) => {
    const definition = definitionSchema.parse(s.template.definition),
      copy = existing(engine, s);
    const sharedPrompt = sharedPromptOf(s);
    const hasSharedPrompt =
      sharedPrompt && engine.store.get('prompts', sharedPrompt.id);
    const promptPreview = sharedPrompt
      ? hasSharedPrompt
        ? ' New copies reuse your shared software delivery prompt.'
        : ` Adding a copy creates the shared prompt “${sharedPrompt.name}”.`
      : '';
    const boardSetup =
      detail &&
      s.boardSuggestion &&
      starterBoardPreview(engine, {
        id: s.id,
        name: s.template.name,
        draft: definition,
        boardSuggestion: s.boardSuggestion,
      });
    return {
      id: s.id,
      name: s.template.name,
      description: s.summary,
      requirements: s.requirements + promptPreview,
      nodeCount: definition.nodes.length,
      ...(s.boardSuggestion ? { board: s.boardSuggestion.id } : {}),
      ...(boardSetup ? { boardSetup } : {}),
      ...(copy ? { existing: reference(copy) } : {}),
    };
  });
}
export const starterImportSchema = z
  .object({
    starterId: z.string().min(1).max(64),
    requestId: z
      .string()
      .min(1)
      .max(120)
      .refine((v) => /\S/.test(v), 'Use a nonblank request key'),
    copy: z.boolean().default(false),
    boardSetup: boardImportSetupSchema.optional(),
  })
  .strict();
export function importStarter(
  engine: Engine,
  q: {
    starterId: string;
    requestId: string;
    copy?: boolean;
    boardSetup?: BoardImportSetup;
  },
  publishedBy?: string,
) {
  if (!q.requestId || q.requestId.length > 120 || !/\S/.test(q.requestId))
    throw new InterlockError(
      'Use a nonblank request key of at most 120 characters',
    );
  if (q.boardSetup && q.boardSetup.requestId !== q.requestId)
    throw new InterlockError(
      'Use the same requestId for the starter and board setup.',
    );
  const starter = findStarter(q.starterId);
  if (!starter) throw new InterlockError('Starter not found');
  return engine.store.transaction(() => {
    const id = fingerprint(q.requestId),
      requestHash = fingerprint({
        starterId: q.starterId,
        copy: q.copy ?? false,
        boardSetup: q.boardSetup,
      });
    const prior = engine.store.get<Receipt>('starterImports', id);
    if (prior) {
      if (prior.requestHash !== requestHash)
        throw new InterlockError(
          'Starter requestId was already used with different arguments',
        );
      const workflow = engine.store.get<Workflow>(
        'workflows',
        prior.workflowId,
      );
      if (!workflow)
        throw new InterlockError(
          'The imported workflow was deleted. Inspect the library before intentionally adding a new copy.',
        );
      return {
        workflow: reference(workflow),
        created: prior.created,
        ...(prior.boardSetup ? { boardSetup: prior.boardSetup } : {}),
      };
    }
    const found = q.copy ? undefined : existing(engine, starter);
    if (q.boardSetup && !starter.boardSuggestion)
      throw new InterlockError('This starter has no suggested board.');
    if (q.boardSetup && found)
      throw new InterlockError(
        'Choose another copy to set up a board for this starter.',
      );
    const bundle = bundleOf(starter);
    const sharedPrompt = sharedPromptOf(starter);
    if (!found) {
      provisionStarterVariables(engine, bundle?.variables);
      if (sharedPrompt) engine.prompts.provision(sharedPrompt.id, sharedPrompt);
    }
    const workflow =
      found ??
      engine.create(
        starter.template.name,
        starter.template.description,
        starterDefinition(starter.template.definition, sharedPrompt?.id),
      );
    let boardSetup: BoardImportResult | undefined;
    if (!found) {
      const boardSuggestion = starter.boardSuggestion;
      if (boardSuggestion) {
        engine.store.put<Workflow>('workflows', {
          ...workflow,
          boardSuggestion,
        });
        if (q.boardSetup) {
          const preview = starterBoardPreview(
            engine,
            { ...workflow, boardSuggestion },
            false,
          );
          boardSetup = applyBoardImport(
            engine.store,
            preview.suggestions,
            setupForCopy(q.boardSetup, [starter.id, q.starterId], workflow.id),
          );
        }
      }
      if (bundle)
        addHelpers(
          engine,
          trackedId(starter),
          bundle,
          workflow.id,
          publishedBy,
          sharedPrompt?.id,
        );
      engine.publish(workflow.id, false, publishedBy);
    }
    engine.store.put<Copy>('starterCopies', {
      id: workflow.id,
      starterId: trackedId(starter),
    });
    engine.store.put<Receipt>('starterImports', {
      id,
      requestHash,
      workflowId: workflow.id,
      created: !found,
      ...(boardSetup ? { boardSetup } : {}),
    });
    return {
      workflow: reference(engine.workflow(workflow.id)),
      created: !found,
      ...(boardSetup ? { boardSetup } : {}),
    };
  });
}
/** `workflows.starters`: compact choices, or full board setup on request. */
export const startersQuery = p
  .input(
    z
      .object({
        starterId: z.string().min(1).max(64).optional(),
        boardSetup: z.boolean().optional(),
      })
      .strict()
      .optional(),
  )
  .query(({ ctx, input }) => listStarters(ctx.engine, input));
