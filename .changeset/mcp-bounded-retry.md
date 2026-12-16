---
'@type_of/interlock': patch
---

Return bounded continuation summaries by default from MCP `retry_run`, `cancel_run`, and `fail_work` (`detail: "summary"`, with `detail: "full"` available for full run inspection), including `retriedStep` on retries and `chainState` on chain cancellations.
