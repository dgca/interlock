---
'@type_of/interlock': patch
---

Allow failed runs to move to a fixed published workflow version before retrying:

- `manage_run_version` (`preview`, `apply`, and `policy`), `interlock run-version`, and the **Run version** dialog now support failed runs (including failed child runs before retrying their parent), validating the failed step's original input against the target version and preserving earlier execution versions.
- Retrying a failed run with `versionPolicy: "latest-compatible"` also automatically upgrades to the latest compatible version before re-running the failed step.
- Failed runs whose failure was already handled by a parent's Failed route, or whose failed Batch/Parallel/Workflow step already dispatched children, remain blocked from moving versions; completed and cancelled runs stay read-only.
