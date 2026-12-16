import { isDeepStrictEqual } from 'node:util';
import {
  InterlockError,
  evaluateBudget,
  hasModelPrice,
  setBudgetSchema,
  type BudgetPolicy,
  type BudgetRecord,
  type ExecutorProfile,
  type SetBudgetInput,
  type Run,
  type WorkRequest,
} from '@interlock/core';
import type { Store } from '@interlock/storage';
import type { Usage } from './usage.js';

const collection = 'runBudgets';

export class Budgets {
  constructor(
    private store: Store,
    private usage: Usage,
    private notify: (runId: string, blocked: boolean) => void,
  ) {}

  private scope(id: string, policy: BudgetPolicy, runs: Run[]) {
    const anchor = runs.find((run) => run.id === id);
    // A rollover renews step history, never a budget allowance. Even a policy
    // installed on a later member counts the chain's retained earlier claims.
    const scope = new Set(
      anchor?.chain
        ? runs
            .filter((run) => run.chain?.rootRunId === anchor.chain!.rootRunId)
            .map((run) => run.id)
        : [id],
    );
    if (policy.scope === 'run') return scope;
    let changed = true;
    while (changed) {
      changed = false;
      for (const run of runs)
        if (
          run.parentRunId &&
          scope.has(run.parentRunId) &&
          !scope.has(run.id) &&
          (policy.scope === 'tree' || run.parentMode !== 'detached')
        ) {
          scope.add(run.id);
          changed = true;
        }
    }
    return scope;
  }
  private evaluations(targets: Set<string>) {
    const ancestors = this.store.runAncestors(targets);
    const family = [
      ...ancestors,
      ...this.store.chainRuns(
        new Set(
          ancestors.flatMap((run) => (run.chain ? [run.chain.rootRunId] : [])),
        ),
      ),
    ];
    const records = [...new Set(family.map((run) => run.id))]
      .map((id) => this.store.get<BudgetRecord>(collection, id))
      .filter((record): record is BudgetRecord => Boolean(record?.budget));
    if (!records.length) return [];
    const runs = this.store.runTrees(new Set(family.map((run) => run.id)));
    return records.map((record) => {
      const scope = this.scope(record.id, record.budget!, runs);
      // Tokens without a reported cost count at the run's captured prices, and
      // active managed attempts count their streamed figures.
      const { attempts, runReports } = this.usage.prices.price(
        this.usage.withStreamed(this.usage.attemptsForRuns(scope)),
        this.usage.runReportsForRuns(scope),
      );
      return {
        record,
        scope,
        result: evaluateBudget(record.budget!, attempts, runReports),
      };
    });
  }
  private unpricedWarnings(
    run: Run,
    governing: {
      budget: BudgetPolicy;
      checks: ReturnType<typeof evaluateBudget>['checks'];
    }[],
  ): string[] {
    const costGates = governing.filter((gate) => gate.budget.limits.cost);
    if (!costGates.length) return [];
    const warnings: string[] = [];
    const recordedUnpriced = new Set<string>();
    const recordedModels = new Set<string>();
    for (const gate of costGates) {
      for (const check of gate.checks) {
        if (check.metric !== 'cost' || !check.pricing?.unpriced.length)
          continue;
        for (const gap of check.pricing.unpriced) {
          if (gap.reason === 'no_price' || gap.reason === 'no_table') {
            recordedUnpriced.add(`${gap.provider}/${gap.model}`);
            recordedModels.add(gap.model.toLowerCase());
          }
        }
      }
    }
    if (recordedUnpriced.size) {
      warnings.push(
        `Cost limit does not cover unpriced usage from ${[...recordedUnpriced].sort().join(', ')}. Set a price with "interlock prices set-model", add a totalTokens/inputTokens/outputTokens limit, or set unknownUsage to "block".`,
      );
    }
    const table = this.usage.prices.tableForRun(run.id);
    const currencies = new Set(
      costGates.map((gate) => gate.budget.limits.cost!.currency),
    );
    if (table) {
      for (const currency of currencies) {
        if (currency !== table.currency)
          warnings.push(
            `Captured price table uses ${table.currency}, so derived prices do not apply to ${currency} cost limits.`,
          );
      }
    }
    const definition = this.store.getVersion(
      run.workflowId,
      run.version,
    )?.definition;
    if (table && definition && currencies.has(table.currency)) {
      const harnessProvider = (harness?: ExecutorProfile['harness']) =>
        harness === 'claude-code'
          ? 'anthropic'
          : harness === 'codex'
            ? 'openai'
            : undefined;
      const profileById = (id?: string | null) =>
        id
          ? this.store.get<ExecutorProfile>('executorProfiles', id)
          : undefined;
      const captures = run.modelAliasCaptures ?? [];
      const aliasNames = new Set(
        captures.flatMap((c) =>
          [c.aliasId, c.name, c.reference]
            .filter((v): v is string => Boolean(v))
            .map((v) => v.toLowerCase()),
        ),
      );
      const configuredUnpriced = new Set<string>();
      const checkModel = (model?: string, provider?: string) => {
        if (!model || aliasNames.has(model.toLowerCase())) return;
        if (recordedModels.has(model.toLowerCase())) return;
        if (!hasModelPrice(table, model, provider))
          configuredUnpriced.add(provider ? `${provider}/${model}` : model);
      };
      const workflowProfile = profileById(definition.executor);
      checkModel(
        definition.agentModel,
        harnessProvider(workflowProfile?.harness),
      );
      if (workflowProfile?.model)
        checkModel(
          workflowProfile.model,
          harnessProvider(workflowProfile.harness),
        );
      for (const node of definition.nodes) {
        if (node.kind !== 'agent' || node.executor === null) continue;
        const profile = profileById(node.executor ?? definition.executor);
        const provider = harnessProvider(profile?.harness);
        if (node.executorMode !== 'preset') checkModel(node.model, provider);
        if (profile?.model) checkModel(profile.model, provider);
      }
      for (const capture of captures) {
        for (const candidate of capture.candidates) {
          const profile = profileById(candidate.profileId);
          checkModel(candidate.model, harnessProvider(profile?.harness));
        }
      }
      if (configuredUnpriced.size) {
        warnings.push(
          `Cost limit may not cover configured model without a price: ${[...configuredUnpriced].sort().join(', ')}. Set a price with "interlock prices set-model", or add a totalTokens/inputTokens/outputTokens limit.`,
        );
      }
    }
    return warnings;
  }

  read(runId: string) {
    const run = this.store.get<Run>('runs', runId);
    if (!run) throw new InterlockError('Run not found');
    const local = this.store.get<BudgetRecord>(collection, runId);
    const governing = this.evaluations(new Set([runId]))
      .filter((evaluation) => evaluation.scope.has(runId))
      .map(({ record, scope, result }) => ({
        runId: record.id,
        revision: record.revision,
        budget: record.budget!,
        includedRuns: scope.size,
        ...result,
      }));
    const warnings = this.unpricedWarnings(run, governing);
    return {
      runId,
      revision: local?.revision ?? 0,
      budget: local?.budget ?? null,
      governing,
      ...(warnings.length ? { warnings } : {}),
    };
  }
  set(input: SetBudgetInput) {
    const { runId, expectedRevision, budget } = setBudgetSchema.parse(input);
    return this.store.transaction(() => {
      const run = this.store.get<Run>('runs', runId);
      if (!run) throw new InterlockError('Run not found');
      const current = this.store.get<BudgetRecord>(collection, runId);
      if ((current?.revision ?? 0) !== expectedRevision)
        throw new InterlockError(
          'Budget revision conflict; read the current budget before adjusting it',
        );
      this.store.put<BudgetRecord>(collection, {
        id: runId,
        revision: expectedRevision + 1,
        budget,
        updatedAt: new Date().toISOString(),
      });
      // Policy changes wake continuation readers even if admission does not change.
      run.budgetRevision = expectedRevision + 1;
      run.updatedAt = new Date().toISOString();
      this.store.put('runs', run);
      this.refresh();
      const result = this.read(runId);
      this.notify(
        runId,
        result.governing.some((gate) => gate.state === 'blocked'),
      );
      return result;
    });
  }
  assertClaim(runId: string) {
    const blocked = this.read(runId).governing.filter(
      (gate) => gate.state === 'blocked',
    );
    if (blocked.length)
      throw new InterlockError(
        `Budget blocked: inspect and adjust the budget for run ${blocked.map((gate) => gate.runId).join(', ')}. No claim was granted.`,
      );
  }
  refresh() {
    const available = this.store.workState('available');
    if (!available.length) return;
    const evaluations = this.evaluations(
      new Set(available.map((work) => work.runId)),
    );
    for (const state of available) {
      const blocking = evaluations.filter(
        ({ scope, result }) =>
          scope.has(state.runId) && result.state === 'blocked',
      );
      const runIds = blocking.map(({ record }) => record.id).sort();
      const reasons = (['limit_reached', 'usage_incomplete'] as const).filter(
        (reason) =>
          blocking.some(({ result }) =>
            result.checks.some((check) => check.reasons.includes(reason)),
          ),
      );
      if (
        runIds.length
          ? isDeepStrictEqual(state.budgetBlocked?.runIds, runIds) &&
            isDeepStrictEqual(state.budgetBlocked?.reasons, reasons)
          : !state.budgetBlocked
      )
        continue;
      const work = this.store.get<WorkRequest>('work', state.id)!;
      if (runIds.length) {
        work.budgetBlocked = {
          ...work.budgetBlocked,
          runIds,
          reasons,
          since: work.budgetBlocked?.since ?? new Date().toISOString(),
          remainingMs:
            work.budgetBlocked?.remainingMs ??
            work.pauseBlocked?.remainingMs ??
            work.resourceBlocked?.remainingMs ??
            (work.availableUntil
              ? Math.max(0, Date.parse(work.availableUntil) - Date.now())
              : undefined),
        };
        work.availableUntil = undefined;
      } else {
        if (
          !work.resourceBlocked &&
          !work.pauseBlocked &&
          work.budgetBlocked?.remainingMs !== undefined
        )
          work.availableUntil = new Date(
            Date.now() + work.budgetBlocked.remainingMs,
          ).toISOString();
        work.budgetBlocked = undefined;
      }
      this.store.put('work', work);
      this.notify(work.runId, runIds.length > 0);
    }
  }
  removeRuns(ids: Set<string>) {
    for (const id of ids) this.store.remove(collection, id);
  }
}
