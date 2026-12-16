---
'@type_of/interlock': patch
---

Allow Claude Code's internal `StructuredOutput` tool in Read only mode so Read only sessions with a result schema return their structured assignment result instead of failing. Report workflow permission policies as `unavailable` under Read only permissions to make explicit that a permission policy never widens Read only.
