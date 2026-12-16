import { Hono, type Context } from 'hono';
import { TRPCError } from '@trpc/server';
import { ZodError, z } from 'zod';
import {
  AccessTokenRevokedError,
  InterlockError,
  RunStartConflict,
  boardFieldPathsSchema,
  boardScopeSchema,
  boardStageMapSchema,
  runStartSchema,
} from '@interlock/core';
import { LauncherClientError } from '@interlock/core/launcherClient';
import type { Engine } from '@interlock/runtime';
import { appRouter } from './router.js';
import type { ConnectionConfig } from './connection.js';
import { getRequestPrincipal, getRequestSignal } from './apiToken.js';
import { scopeAllowsProcedure } from './scopes.js';

/** The supported start fields; other start options stay with MCP, tRPC and the CLI. */
const startBody = runStartSchema
  .pick({
    workflowId: true,
    version: true,
    input: true,
    requestId: true,
    title: true,
    tags: true,
    hold: true,
    budget: true,
  })
  .strict();
/** Creates a typed board; column boards and updates stay with the UI, CLI and MCP. */
const boardBody = z
  .object({
    name: z.string(),
    typeId: z.string().min(1),
    scope: boardScopeSchema.optional(),
    stageMap: boardStageMapSchema.optional(),
    fieldPaths: boardFieldPathsSchema.optional(),
  })
  .strict();
const resultQuery = z.object({
  path: z.string().optional(),
  maxBytes: z.coerce.number().optional(),
});

type Status = 400 | 401 | 403 | 404 | 409 | 429;
const launcherStatus: Record<LauncherClientError['code'], Status> = {
  launcher_credential_invalid: 403,
  launcher_client_conflict: 409,
  launcher_lease_invalid: 409,
  launcher_operation_not_found: 404,
  launcher_poll_busy: 429,
  launcher_profile_disabled: 409,
};
const failure = (
  c: Context,
  status: Status,
  code: string,
  error: string,
  extra: Record<string, unknown> = {},
) => c.json({ error, code, ...extra }, status);
const issues = (error: ZodError) =>
  error.issues.map(({ path, message }) => ({ path: path.join('.'), message }));

/** Maps shared-operation errors onto HTTP statuses; anything else is a 500. */
function rejection(c: Context, error: unknown) {
  if (error instanceof TRPCError && error.code === 'UNAUTHORIZED')
    return failure(c, 401, 'unauthorized', error.message);
  if (error instanceof TRPCError && error.code === 'FORBIDDEN')
    return failure(c, 403, 'forbidden', error.message);
  const cause = error instanceof TRPCError ? error.cause : error;
  if (cause instanceof AccessTokenRevokedError)
    return failure(c, 401, 'unauthorized', cause.message);
  if (cause instanceof ZodError)
    return failure(c, 400, 'invalid_request', 'Invalid request', {
      issues: issues(cause),
    });
  if (cause instanceof LauncherClientError)
    return failure(c, launcherStatus[cause.code], cause.code, cause.message);
  if (cause instanceof RunStartConflict)
    return failure(c, 409, 'conflict', cause.message);
  if (cause instanceof InterlockError)
    return failure(c, 400, 'invalid_request', cause.message);
  throw error;
}

/**
 * Plain JSON routes for scripts and ordinary HTTP clients. Every route calls
 * the same router procedures as the UI, CLI and MCP, so validation and
 * execution rules are shared; this module only maps shapes and statuses.
 */
export function createHttpApi(
  engine: Engine,
  connection: ConnectionConfig | undefined,
) {
  const api = new Hono();
  const caller = (c: Context) => {
    const principal = getRequestPrincipal(c.req.raw);
    const signal = getRequestSignal(c.req.raw) ?? c.req.raw.signal;
    return appRouter.createCaller({
      engine,
      connection,
      signal,
      ...(principal ? { principal } : {}),
    });
  };
  const denyScope = (c: Context, path: string) => {
    const principal = getRequestPrincipal(c.req.raw);
    return principal && !scopeAllowsProcedure(principal.scope, path)
      ? failure(
          c,
          403,
          'forbidden',
          `Access token scope "${principal.scope}" cannot call ${path}.`,
        )
      : undefined;
  };
  const missingRun = (c: Context, path: string) =>
    denyScope(c, path) ??
    (engine.store.currentRun(c.req.param('id')!)
      ? undefined
      : failure(c, 404, 'not_found', 'Run not found'));
  const status = async (c: Context, id: string) => {
    const { run } = await caller(c).runs.briefing({ id, limit: 1 });
    return {
      runId: run.id,
      workflowId: run.workflowId,
      version: run.version,
      status: run.status,
      stage: run.stage,
      waiting: run.waiting,
      actor: run.actor,
      ...(run.title !== undefined ? { title: run.title } : {}),
      ...(run.tags !== undefined ? { tags: run.tags } : {}),
      ...(run.startRequestId !== undefined
        ? { requestId: run.startRequestId }
        : {}),
      ...(run.error !== undefined ? { error: run.error } : {}),
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
    };
  };

  api.get('/workflows', async (c) => {
    try {
      const catalog = await caller(c).workflows.catalog();
      const archived = new Set(
        catalog.filter((w) => w.archived).map((w) => w.id),
      );
      const items = catalog
        .filter(
          (w) =>
            w.latestVersion > 0 &&
            !archived.has(w.id) &&
            !(w.ownerWorkflowId && archived.has(w.ownerWorkflowId)),
        )
        .map((w) => ({
          id: w.id,
          name: w.name,
          description: w.description,
          ownerWorkflowId: w.ownerWorkflowId,
          latestVersion: w.latestVersion,
          // A deleted latest version has no retained contract to report.
          inputSchema:
            engine.store.getVersion(w.id, w.latestVersion)?.definition
              .inputSchema ?? null,
        }));
      return c.json({ items });
    } catch (error) {
      return rejection(c, error);
    }
  });

  api.get('/boards/view', async (c) => {
    try {
      const { id, workflowId, lane, offset, limit } = c.req.query();
      return c.json(
        await caller(c).boards.view({
          id,
          workflowId,
          lane,
          offset: offset === undefined ? undefined : Number(offset),
          limit: limit === undefined ? undefined : Number(limit),
        }),
      );
    } catch (error) {
      return rejection(c, error);
    }
  });

  api.get('/board-types', async (c) => {
    try {
      return c.json({
        items: await caller(c).boardTypes.list({ builtIn: true }),
      });
    } catch (error) {
      return rejection(c, error);
    }
  });

  api.post('/boards', async (c) => {
    const denied = denyScope(c, 'boards.save');
    if (denied) return denied;
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return failure(c, 400, 'invalid_request', 'Body must be JSON');
    }
    const parsed = boardBody.safeParse(body);
    if (!parsed.success)
      return failure(c, 400, 'invalid_request', 'Invalid request', {
        issues: issues(parsed.error),
      });
    try {
      return c.json(await caller(c).boards.save(parsed.data), 201);
    } catch (error) {
      return rejection(c, error);
    }
  });

  api.post('/runs', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return failure(c, 400, 'invalid_request', 'Body must be JSON');
    }
    const parsed = startBody.safeParse(body);
    if (!parsed.success)
      return failure(c, 400, 'invalid_request', 'Invalid request', {
        issues: issues(parsed.error),
      });
    const key = c.req.header('idempotency-key');
    if (
      key !== undefined &&
      parsed.data.requestId !== undefined &&
      key !== parsed.data.requestId
    )
      return failure(
        c,
        400,
        'invalid_request',
        'Idempotency-Key and requestId differ; send one of them',
      );
    const denied = denyScope(c, 'runs.startSummary');
    if (denied) return denied;
    if (!engine.store.get('workflows', parsed.data.workflowId))
      return failure(c, 404, 'not_found', 'Workflow not found');
    try {
      const started = await caller(c).runs.startSummary({
        ...parsed.data,
        ...(key !== undefined ? { requestId: key } : {}),
        limit: 1,
      });
      c.header('Location', `/api/runs/${started.runId}`);
      const cost =
        'costProjection' in started
          ? { costProjection: started.costProjection }
          : {};
      return c.json({ ...(await status(c, started.runId)), ...cost }, 202);
    } catch (error) {
      return rejection(c, error);
    }
  });

  api.get('/runs/:id', async (c) => {
    try {
      return (
        missingRun(c, 'runs.briefing') ??
        c.json(await status(c, c.req.param('id')))
      );
    } catch (error) {
      return rejection(c, error);
    }
  });

  api.get('/runs/:id/result', async (c) => {
    const missing = missingRun(c, 'runs.result');
    if (missing) return missing;
    const id = c.req.param('id');
    const query = resultQuery.safeParse(c.req.query());
    if (!query.success)
      return failure(c, 400, 'invalid_request', 'Invalid request', {
        issues: issues(query.error),
      });
    try {
      const run = await status(c, id);
      if (run.status !== 'completed')
        return failure(
          c,
          409,
          'run_not_completed',
          `Run is ${run.status}; a result exists only after it completes`,
          { run },
        );
      const { value, path, bytes } = await caller(c).runs.result({
        id,
        ...query.data,
      });
      return c.json({ runId: id, path, bytes, value });
    } catch (error) {
      return rejection(c, error);
    }
  });

  api.post('/runs/:id/cancel', async (c) => {
    const missing = missingRun(c, 'runs.cancel');
    if (missing) return missing;
    const id = c.req.param('id');
    try {
      await caller(c).runs.cancel({ id });
      return c.json(await status(c, id));
    } catch (error) {
      return rejection(c, error);
    }
  });

  // The evaluation starter's Scripts: the server selects samples and records
  // a grader step's accepted output, so scripts never copy grades.
  const missingComparison = (c: Context, path: string) =>
    denyScope(c, path) ??
    (engine.store.get('comparisons', c.req.param('id')!)
      ? undefined
      : failure(c, 404, 'not_found', 'Comparison not found'));
  api.get('/comparisons/:id/evaluation-plan', async (c) => {
    try {
      return (
        missingComparison(c, 'testbench.evaluationPlan') ??
        c.json(
          await caller(c).testbench.evaluationPlan({
            id: c.req.param('id'),
            evaluationRunId: c.req.query('evaluationRunId')!,
          }),
        )
      );
    } catch (error) {
      return rejection(c, error);
    }
  });
  api.post('/comparisons/:id/judgments', async (c) => {
    const missing = missingComparison(c, 'testbench.recordEvaluation');
    if (missing) return missing;
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return failure(c, 400, 'invalid_request', 'Body must be JSON');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return failure(c, 400, 'invalid_request', 'Body must be a JSON object');
    try {
      const judgment = await caller(c).testbench.recordEvaluation({
        ...body,
        id: c.req.param('id'),
      } as never);
      return c.json(judgment);
    } catch (error) {
      return rejection(c, error);
    }
  });

  // Pull launcher clients: custom launchers send X-Interlock-Launcher-Credential;
  // paired runners authenticate with their bound execute access token in Authorization.
  const launcherCall = async (
    c: Context,
    call: (
      launcher: ReturnType<typeof caller>['launcher'],
      input: Record<string, unknown>,
    ) => Promise<unknown>,
  ) => {
    let body: unknown = {};
    try {
      const raw = await c.req.text();
      if (raw.trim()) body = JSON.parse(raw);
    } catch {
      return failure(c, 400, 'invalid_request', 'Body must be JSON');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return failure(c, 400, 'invalid_request', 'Body must be a JSON object');
    const credential = c.req.header('x-interlock-launcher-credential');
    let principal = getRequestPrincipal(c.req.raw);
    let tracked: { signal: AbortSignal; release: () => void } | undefined;
    if (!principal) {
      const bearer = /^Bearer\s+(\S+)\s*$/i.exec(
        c.req.header('authorization') ?? '',
      )?.[1];
      if (bearer) {
        principal = engine.tokens.verify(bearer);
        if (!principal && !credential) {
          return failure(c, 401, 'unauthorized', 'Invalid API token.');
        }
        if (principal) {
          tracked = engine.tokens.trackRequest(
            principal.tokenId,
            c.req.raw.signal,
          );
        }
      }
    }
    const hasRunnerToken = Boolean(
      principal && principal.tokenId !== 'bootstrap',
    );
    if (!credential && !hasRunnerToken)
      return failure(
        c,
        401,
        'launcher_credential_missing',
        'Send the launcher credential in the X-Interlock-Launcher-Credential header or authenticate with a runner access token',
      );
    try {
      const signal =
        tracked?.signal ?? getRequestSignal(c.req.raw) ?? c.req.raw.signal;
      const trpcCaller = appRouter.createCaller({
        engine,
        connection,
        signal,
        ...(principal ? { principal } : {}),
      });
      const { credential: _ignoredBodyCredential, ...bodyWithoutCredential } =
        body as Record<string, unknown>;
      void _ignoredBodyCredential;
      const input = {
        ...bodyWithoutCredential,
        profileId: c.req.param('profileId'),
        ...(credential ? { credential } : {}),
        ...(c.req.param('operationId')
          ? { operationId: c.req.param('operationId') }
          : {}),
      };
      return c.json(await call(trpcCaller.launcher, input));
    } catch (error) {
      return rejection(c, error);
    } finally {
      tracked?.release();
    }
  };
  api.post('/launchers/:profileId/poll', (c) =>
    launcherCall(c, (launcher, input) => launcher.poll(input as never)),
  );
  api.post('/launchers/:profileId/operations/:operationId/complete', (c) =>
    launcherCall(c, (launcher, input) => launcher.complete(input as never)),
  );
  api.post('/launchers/:profileId/operations/:operationId/fail', (c) =>
    launcherCall(c, (launcher, input) => launcher.fail(input as never)),
  );
  api.post('/launchers/:profileId/transcript', (c) =>
    launcherCall(c, (launcher, input) =>
      launcher.appendTranscript(input as never),
    ),
  );

  // Workflow change proposals. Decisions here are a person's, as in the UI and CLI.
  const jsonBody = async (c: Context) => {
    try {
      const body: unknown = await c.req.json();
      return body && typeof body === 'object' && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : undefined;
    } catch {
      return undefined;
    }
  };
  const proposalCall = async (c: Context, call: () => Promise<unknown>) => {
    try {
      return c.json(await call());
    } catch (error) {
      return rejection(c, error);
    }
  };
  api.get('/workflows/:id/proposals', (c) =>
    proposalCall(c, () => {
      const { status, offset, limit } = c.req.query();
      return caller(c).proposals.list({
        workflowId: c.req.param('id'),
        status: status as 'open' | undefined,
        offset: offset === undefined ? undefined : Number(offset),
        limit: limit === undefined ? undefined : Number(limit),
      });
    }),
  );
  api.get('/proposals/:id', (c) =>
    proposalCall(c, () => caller(c).proposals.get({ id: c.req.param('id') })),
  );
  for (const [path, call] of [
    [
      '/proposals',
      (c: Context, body: object) => caller(c).proposals.create(body as never),
    ],
    [
      '/proposals/:id/decision',
      (c: Context, body: object) =>
        caller(c).proposals.decide({ ...body, id: c.req.param('id') } as never),
    ],
  ] as const)
    api.post(path, async (c) => {
      const body = await jsonBody(c);
      if (!body)
        return failure(c, 400, 'invalid_request', 'Body must be a JSON object');
      return proposalCall(c, () => call(c, body));
    });

  // Keep unknown API paths out of the UI's fallback page.
  api.all('*', (c) => failure(c, 404, 'not_found', 'Unknown API route'));
  return api;
}
