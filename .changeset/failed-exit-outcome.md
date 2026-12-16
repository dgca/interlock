---
'@type_of/interlock': patch
---

Add an optional `outcome: "failed"` mode (and optional `error` message) on Exit nodes so workflows can end a run as failed while keeping its validated output and failed-run worktree, and route blocked deliveries in the SDLC starter to a failing **Delivery blocked** Exit.
