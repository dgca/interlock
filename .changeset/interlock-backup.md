---
'@type_of/interlock': patch
---

Add `interlock backup <destination> [--db PATH] [--json]` to create an atomic, online `INTERLOCK_DATA_DIR`-compatible snapshot of the SQLite database (via `VACUUM INTO` + `PRAGMA quick_check`), encryption keys and `api-token`, background script spool, and `config.json` while the engine is running, and document restoring onto a fresh data directory volume.
