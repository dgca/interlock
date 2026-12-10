---
'@type_of/interlock': patch
---

Add the **Tokens** management screen (`/settings/tokens`) for admin sessions in hosted and `requireToken` modes to create scoped access tokens (with one-time copy of the `ilk_...` secret), inspect active or revoked tokens, and revoke tokens inline. Display the signed-in token name and scope in the sidebar for hosted sessions, gate scope-restricted background reads so non-admin personal token sessions avoid `403` errors, and record and display acting token attribution (`publishedBy` / `startedBy`) on workflow publications and started runs.
