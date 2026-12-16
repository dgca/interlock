---
'@type_of/interlock': patch
---

Improve approval and plan gate request screens and SDLC plan gate wording:

- Label Runs and Board links for script, workspace hook, and permission policy approvals as **Review request** instead of **Review recovery**.
- Title and subtitle the Request page with the actual run requesting attention (noting the parent run when it belongs to a child workflow).
- Show permission policy approvals as structured sections listing allowed actions, managed worktree settings, and each workspace hook's exact command, with a title that names what is being approved.
- Render human-input Markdown evidence and context cleanly, preserve line breaks in multi-line questions, shorten 64-character SHA-256 revision hashes to `Rev <8 chars>` with a copy control, and place the answer controls beside the evidence on desktop (and before it on narrow screens).
- Update the SDLC v2 starter's plan gate to emit a concise question with structured Markdown open decisions and avoid repeating open decisions in `plan.md`.
- Display sign-in recovery copy (`Sign in to continue` / `Continue step`) and hide **Stop agent** for ended harness sign-in holds.
