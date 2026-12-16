---
'@type_of/interlock': patch
---

Fit Script automatic retry classification to script output and add `retryExitCodes`:

- Added optional `retryExitCodes` (1–255, up to 32 entries) on Script `transientRetry` so authors can explicitly retry specific tool exit codes (such as `curl` exit 28) in every `retryOn` mode, along with a **Retry exit codes** field in the Script editor's Execution settings.
- Replaced the shared model-provider failure pattern list for Script nodes with a Script-specific bottom-up line classifier that matches concrete network, HTTP 408/429/5xx, and lock contention errors as transient and HTTP 400/401/403 as permanent, dropping bare-word and model-provider-only matches while leaving Agent retry classification unchanged.
