---
'@type_of/interlock': patch
---

Pause managed Claude Code, Codex, and Pi steps in a person-facing `credentials` hold (`"Sign in to <harness>"`) without spending a failure attempt when a native harness reports an authentication or sign-in failure, and report auth-held steps and sign-in probe failures in `doctor`.
