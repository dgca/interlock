import { continuationLimitSchema, jsonSchema } from '@interlock/core';
import { z } from 'zod';
import { p } from './trpc.js';

const claim = z.object({ workId: z.string(), token: z.string() });

/** Agent work submission and failure procedures shared across transports. */
export const workMutationProcedures = {
  submitSummary: p
    .input(claim.extend({ output: jsonSchema, limit: continuationLimitSchema }))
    .mutation(({ ctx, input }) =>
      ctx.engine.submitSummary(
        input.workId,
        input.token,
        input.output,
        input.limit,
      ),
    ),
  submit: p
    .input(claim.extend({ output: jsonSchema }))
    .mutation(({ ctx, input }) =>
      ctx.engine.submit(input.workId, input.token, input.output),
    ),
  fail: p
    .input(claim.extend({ error: z.string().min(1) }))
    .mutation(({ ctx, input }) =>
      ctx.engine.reportFailure(input.workId, input.token, input.error),
    ),
  failSummary: p
    .input(
      claim.extend({
        error: z.string().min(1),
        limit: continuationLimitSchema,
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.engine.claims.reportFailureSummary(
        input.workId,
        input.token,
        input.error,
        input.limit,
      ),
    ),
};
