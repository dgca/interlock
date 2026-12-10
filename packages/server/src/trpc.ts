import { initTRPC, TRPCError } from '@trpc/server';
import { z } from 'zod';
import {
  AccessTokenRevokedError,
  ExternalInputConflict,
  InterlockError,
  ResultRejection,
  type AuthPrincipal,
} from '@interlock/core';
import type { Engine } from '@interlock/runtime';
import type { ConnectionConfig } from './connection.js';
import { assertExecutorManageScope, scopeAllowsProcedure } from './scopes.js';

export type Context = {
  engine: Engine;
  connection?: ConnectionConfig;
  signal?: AbortSignal;
  /** Verified credential principal when token authentication is active. */
  principal?: AuthPrincipal;
  /** Set for MCP callers so the library can gate agent-authored Scripts. */
  author?: 'agent';
};
export const t = initTRPC.context<Context>().create({
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        ...(error.cause instanceof InterlockError
          ? { domainRejection: true as const }
          : {}),
        ...(error.cause instanceof ResultRejection
          ? { resultCheck: error.cause.resultCheck }
          : {}),
      },
    };
  },
});
export const p = t.procedure.use(async ({ ctx, path, getRawInput, next }) => {
  if (ctx.principal) {
    if (!scopeAllowsProcedure(ctx.principal.scope, path)) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: `Access token scope "${ctx.principal.scope}" cannot call ${path}.`,
      });
    }
    if (path === 'executors.manage' && ctx.principal.scope !== 'admin') {
      assertExecutorManageScope(ctx.principal, await getRawInput());
    }
  }
  try {
    const result = await next();
    if (!result.ok && result.error.cause instanceof AccessTokenRevokedError) {
      throw new TRPCError({
        code: 'UNAUTHORIZED',
        message: result.error.cause.message,
        cause: result.error.cause,
      });
    }
    return result;
  } catch (error) {
    if (error instanceof AccessTokenRevokedError)
      throw new TRPCError({
        code: 'UNAUTHORIZED',
        message: error.message,
        cause: error,
      });
    if (error instanceof InterlockError)
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: error.message,
        cause: error,
      });
    throw error;
  }
});
export const id = z.object({ id: z.string() });
export function inputMutation<T>(action: () => T) {
  try {
    return action();
  } catch (error) {
    if (error instanceof InterlockError)
      throw new TRPCError({
        code:
          error instanceof ExternalInputConflict ? 'CONFLICT' : 'BAD_REQUEST',
        message: error.message,
        cause: error,
      });
    throw error;
  }
}
