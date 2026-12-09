---
'@type_of/interlock': patch
---

Add hosted browser sign-in with `HttpOnly` session cookies (`GET /auth/session`, `POST /auth/sign-in`, `POST /auth/sign-out`) and a Sidebar Sign out control so hosted instances never embed the API token in HTML, URLs, or `localStorage`. Support `INTERLOCK_API_TOKEN` for remote CLI and `interlock mcp` clients, omit the raw token from hosted startup output and `connection` responses, and update the hosted Connect with MCP dialog to show HTTP snippets with a `<YOUR_INTERLOCK_API_TOKEN>` placeholder.
