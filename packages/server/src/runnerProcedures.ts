import { runnerApproveSchema, runnerDenySchema } from '@interlock/core';
import { p, t } from './trpc.js';

/** Admin-managed remote runner pairing approval and inspection. */
export const runnersRouter = t.router({
  pending: p.query(({ ctx }) => ctx.engine.executors.runners.list()),
  approve: p
    .input(runnerApproveSchema)
    .mutation(({ ctx, input }) => ctx.engine.executors.runners.approve(input)),
  deny: p
    .input(runnerDenySchema)
    .mutation(({ ctx, input }) => ctx.engine.executors.runners.deny(input)),
});
