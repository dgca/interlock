import {
  cancelRunSchema,
  cancelRunTreeSchema,
  continuationLimitSchema,
  previewRunCancellationSchema,
} from '@interlock/core';
import { id, p } from './trpc.js';

/** Run cancellation and retry procedures shared by UI, CLI, HTTP API, and MCP. */
export const runControlProcedures = {
  previewCancellation: p
    .input(previewRunCancellationSchema)
    .query(({ ctx, input }) => ctx.engine.previewRunCancellation(input)),
  cancelTree: p
    .input(cancelRunTreeSchema)
    .mutation(({ ctx, input }) => ctx.engine.cancelRunTree(input)),
  cancel: p
    .input(cancelRunSchema)
    .mutation(({ ctx, input }) => ctx.engine.cancel(input.id, input.scope)),
  cancelSummary: p
    .input(cancelRunSchema.extend({ limit: continuationLimitSchema }))
    .mutation(({ ctx, input }) =>
      ctx.engine.cancellation.cancelSummary(input.id, input.scope, input.limit),
    ),
  retry: p.input(id).mutation(({ ctx, input }) => ctx.engine.retry(input.id)),
  retrySummary: p
    .input(id.extend({ limit: continuationLimitSchema }))
    .mutation(({ ctx, input }) =>
      ctx.engine.retries.retrySummary(input.id, input.limit),
    ),
};
