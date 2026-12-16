---
'@type_of/interlock': patch
---

Fix `"Script approval request not found"` shown after approving a permission policy or workspace hook on a run's entry step by preserving the approved content hash on the entry execution for request readback, and advance multi-hook entry holds cleanly after approving the first hook.
