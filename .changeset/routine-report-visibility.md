---
'@type_of/interlock': patch
---

Library reports now hide completed routine runs without pending attention by default. Use **Show routine**, `interlock report --include-routine` or `includeRoutine: true` in the API or MCP to include their usage and spend. Workflow reports still include them.
