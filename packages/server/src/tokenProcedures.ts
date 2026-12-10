import {
  accessTokenCreateSchema,
  accessTokenListSchema,
  accessTokenRevokeSchema,
} from '@interlock/core';
import { p, t } from './trpc.js';

/** Admin-managed named access tokens for scoped API, MCP, and browser access. */
export const tokensRouter = t.router({
  list: p
    .input(accessTokenListSchema)
    .query(({ ctx, input }) => ctx.engine.tokens.list(input?.includeRevoked)),
  create: p
    .input(accessTokenCreateSchema)
    .mutation(({ ctx, input }) => ctx.engine.tokens.create(input)),
  revoke: p
    .input(accessTokenRevokeSchema)
    .mutation(({ ctx, input }) => ctx.engine.tokens.revoke(input.id)),
});
