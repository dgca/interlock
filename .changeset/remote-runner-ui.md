---
'@type_of/interlock': patch
---

Add remote runner pairing approval and runner profile management to **AI Settings → Harnesses** (`/settings/ai`). Admin sessions see incoming `interlock runner pair` requests with runner name, approval code, detected harnesses, working-directory root, optional default harness selection, and **Approve** / **Deny** controls. Paired runners display **Online** / **Offline** status, reported harnesses, working-directory root, an enable/disable switch even while offline, and a **Default harness** selector and **Manage access tokens** link under **Edit defaults**; enabled offline runners stay selectable in workflow and Agent node executor pickers. Update `interlock runner pair` to print the `/settings/ai` approval URL.
