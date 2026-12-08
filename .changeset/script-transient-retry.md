---
'@type_of/interlock': patch
---

Add opt-in `transientRetry` to foreground Script nodes. `retryOn` selects which non-zero exits retry: `signal` for exit code 75 or a `retryable`/`transient` JSON marker, `recognized` (the default) to add recognized transient error text in the last lines of error output, or `any` to add one probe of an unrecognized failure that stops when the same failure repeats. `maxRetries` bounds one visit and the delay doubles from `initialBackoffMs` up to 5 minutes. Each retry stays in one execution, keeps `INTERLOCK_EXECUTION_ID`, and increments `INTERLOCK_ATTEMPT`. Backoff releases declared resources, survives a restart between attempts, and pauses with its run. Engine timeouts, signals, cancellation, spawn errors, output limits, invalid JSON, and output-contract failures are never retried. Background Scripts reject the setting.
