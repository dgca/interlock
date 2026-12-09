---
'@type_of/interlock': patch
---

Add three operator safety settings (`enforceMinimalScriptEnv`, `requireAgentScriptApproval`, and `blockPrivateFetch`, plus matching `INTERLOCK_*` environment variables) that default to `true` in hosted mode and `false` in local mode, are individually overridable in `config.json`, are read-only to UI, API, and MCP callers, and appear in `doctor` / Diagnostics under `Operator config`. In hosted mode, hide unenabled local CLI harnesses and **Check installations** in AI Settings → Harnesses, default new integrations to `Delegated launcher` + `Pull`, show `Engine connected` in the Sidebar footer, render enforced **Script approval** read-only, and note enforced minimal Script environment in the node editor.
