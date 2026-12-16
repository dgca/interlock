---
'@type_of/interlock': patch
---

Warn when a run's cost budget does not cover unpriced usage or configured unpriced models (across budget reads/writes, MCP, CLI, and the Run Inspector UI), add a price-independent `totalTokens` budget limit, and add `interlock prices set-model` / `remove-model` CLI commands for updating individual model prices.
