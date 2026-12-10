---
'@type_of/interlock': patch
---

Add named scoped access tokens (`execute`, `author`, `operate`, and `admin`) stored as SHA-256 digests alongside the `admin` bootstrap `api-token`. Enforce token scopes on shared server procedures across `/trpc`, `/api`, `/mcp`, and browser sign-in sessions, immediately revoke browser sessions, active polls, and `/events` streams on revocation, and add `interlock tokens [list [--all] | create <name> <scope> | revoke <id>]`.
