/** Read-only procedures that accept individual POST requests for large inputs. */
export const largeQueryProcedures: readonly string[] = [
  'workflows.validate',
  'workflows.previewImport',
  'work.preflight',
  'work.size',
  'testbench.preview',
];

/** Send each result in its own envelope so adjacent calls don't share a limit. */
export const agentResultProcedures: readonly string[] = [
  'work.preflight',
  'work.submit',
  'work.submitSummary',
];
