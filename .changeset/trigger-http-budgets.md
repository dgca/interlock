---
'@type_of/interlock': patch
---

Support run budgets for unattended starts: accept `budget` on `POST /api/runs`, allow schedule and event triggers to set `config.budget`, allow workflows to declare `defaultBudget`, and allow the GitHub issue intake starter to forward optional `targetBudget`.
