---
'@type_of/interlock': patch
---

Add an optional read-only operator JSON config file (`INTERLOCK_CONFIG` or `<data-dir>/config.json`) and startup settings for listen address (`host` / `--host` / `INTERLOCK_HOST`), advertised origin (`publicUrl` / `INTERLOCK_PUBLIC_URL`), and `allowInsecurePublicUrl` (`INTERLOCK_ALLOW_INSECURE_PUBLIC_URL`). Derive `local` vs `hosted` mode at startup, require the API token and HTTPS for non-loopback advertised URLs unless `allowInsecurePublicUrl` is enabled, keep the desktop app strictly in local mode, and summarize storage paths and operator settings cleanly in `doctor` and Diagnostics.
