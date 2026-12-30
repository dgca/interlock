# @type_of/interlock

## 0.3.11

### Patch Changes

- 908d816: Give built-in, connected, and custom agents a shared assignment brief that identifies Interlock as the source of each workflow step and explains how to finish or report a blocker.
- bf6ff96: Ask before discarding unsaved Settings when quitting the Mac app. Canceling keeps the draft and the engine running.
- 45f7ada: Align the Save buttons below the fields and warnings in each Execution settings section.
- 037cda0: New copies of the SDLC and Pull request watcher starters share one editable Software delivery guidance prompt.
- b423b58: Show the version below the Interlock name in the desktop sidebar. Long versions stay on one line, and hovering reveals the full version.

## 0.3.10

### Patch Changes

- 243242e: Contributors on Apple Silicon can build and switch to a signed local Mac app, verify the active library, and return to a saved release. Local builds show the Git revision and skip automatic release updates.
- 24ddb15: Keep files in a separate folder for each run, with optional cleanup after the run finishes. Follow the current step in Activity, switch to Graph, and find files, usage and captured context in Run details.
- 4aa2590: Keep the Settings title and tabs visible when scrolling to the end of Execution settings.

## 0.3.9

### Patch Changes

- 6efb774: Keep the Mac app responsive while Command Line checks the login shell's PATH. You can close the dialog during a check without a late result changing the next review.
- b9c99b5: Manage the Mac app's CLI link from Settings or either Mac menu. Interlock preserves conflicting commands, explains PATH precedence and lets you repair or remove recognized links.

## 0.3.8

### Patch Changes

- 76ff896: Waited workflows, Batch items and Parallel branches now inherit routine status from their caller. Library Report hides their completed runs without pending attention by default. Detached workflows and work started separately by a poll stay independent.
- 1406147: The Mac app now checks for updates at launch and hourly while it runs, even with the window closed. Updates download in the background. Choose when to restart from **Update ready** in the sidebar or install on quit.
- 17571bb: Manage harnesses, agent presets, execution and diagnostics in Settings. In the Mac app, choose where to keep your library, copy or move it, start empty or return to an existing library.
- a9fc0ba: Library reports now hide completed routine runs without pending attention by default. Use **Show routine**, `interlock report --include-routine` or `includeRoutine: true` in the API or MCP to include their usage and spend. Workflow reports still include them.
- 1daedd7: Match selected workflow tabs to the panel below them so Runs and other sections open without a visible seam.

## 0.3.7

### Patch Changes

- 0877fdb: Resume long Codex sessions without replaying prior turns. Codex and Pi can receive larger messages, custom commands preserve split UTF-8 characters, and connected agents can check and submit individual results up to 16 MiB including the request envelope.

## 0.3.6

### Patch Changes

- 8e04694: Open individual requests from Needs attention, including parallel steps in the same run, and return to the filtered list after review.
- 484889e: Review Full access, permission policies and workspace hooks before enabling unattended runs. Existing automations that need review pause before their next start. Open Automations to approve and resume them.
- e3ff5a4: Open the exact request from a desktop notification, including requests in child runs. Failure notifications still open the failed run.
- a60b894: New SDLC and Pull request watcher copies preserve requests for changes even when a reviewer lists no major finding. Change review also holds delivery for missing verification or unresolved findings.
- 9c446ac: Compare and change model, effort and permission defaults directly in AI Settings → Harnesses. Use the gear for custom model IDs and advanced settings.
- 72d8fe9: Review commands, worktree permissions, hooks, and plans on a focused page. Check the recorded decision, see the next open request, and keep feedback when a submission fails. An outdated hook review can no longer approve a different hook.
- 152cb0a: Open the exact agent request from a parent or child run. Managed sessions have more room for conversation. Connected agents show who claimed the work, when the lease ends and where to send guidance.
- 830fdc5: New SDLC starter copies let the author use your default permissions without a bundled command list. Fresh reviewers use Standard permissions for Git inspection. Plan approval shows the exact check commands, and new pull requests default to ready for review.

## 0.3.5

### Patch Changes

- c2659d5: The run inspector keeps agent instructions beside the run status and puts Copy assignment JSON in Step data. Pending steps now use dashed borders and clearer labels.
- f0dd30c: On phones, choose workflow sections from one menu and tap the step count to focus and edit a step by name. Canvas tools stay clear of the saved graph in portrait and landscape.
- 7c4d8ab: New copies of the SDLC workflow use shorter instructions for planning, implementation, review and delivery. The SDLC and Pull request watcher starters ask reviewers to focus on concrete defects and verify earlier fixes by finding ID.
- 5567a35: On small screens, open **Menu** for workspace links and connection details. Select the count in the header to go straight to **Runs → Needs attention**.
- 7ffa6fe: Read run details and manage harnesses without scrolling sideways on phones. Boards open on a populated stage when available and remember the selected stage and loaded pages when you return from a run.
- fee0ea2: Open Memory settings directly from the Memory tab. Empty views now explain when you can still save notes or propose changes, and how to start a disabled automation.
- e7138dc: Report links now preserve workflow, time window, duration basis and tag filters. Active runs keeps the workflow and tags. Recent runs and the inspector share a short run ID, and the report counts runs still active.
- 50ce386: The run inspector asks for confirmation before retrying Scripts and Fetch writes that could repeat changes. The dialog identifies the failed step, workflow version and run ID.
- 64fc20c: Runs Overview now shows failed and cancelled runs alongside completed runs in Recent history, with the number shown and the filtered total when they differ.

## 0.3.4

### Patch Changes

- 642e2b4: See downloaded macOS updates in the sidebar, review release notes, and restart now or after active runs finish. You can cancel a queued restart, and unsaved edits block restarting for an update.
- 22a65c0: Use MCP `get_workflow` to inspect a published version’s input schema before starting a run and trace which steps call other workflows and which versions they pin. Both views are available in the author and operate profiles.
- 3c3d8bf: Let MCP clients track workflow proposal decisions, clone workflows, and restore the latest published definition with draft revision checks.
- 540b61d: Create and edit typed boards through MCP, scope their runs and customize field and stage mappings. Discover presets and manage shared board types with the existing board tools.
- b7f72bc: Reduce the context Interlock sends to MCP clients by tailoring server instructions to the selected tool profile.
- 294e465: Organize workflows in folders from the Workflows page or through MCP. Search across the library, including child workflows. Review available versions from the calling step or Dependencies, make a child reusable, or create a shared workflow directly from a Workflow step. Use Back to return to the workflow and tab you came from.

## 0.3.3

### Patch Changes

- 1dcb263: Preview affected runs before cancelling from Boards or the run inspector. Independent runs stay out of the selection unless you include them. Enter a reason to confirm cancellation.
- 13831fe: Open Needs attention directly from the count beside Runs or from an empty Active tab. Repeated failures that need recovery are grouped by workflow and version, with a separate review link for each run.
- 1b55af7: Review a failed Fetch request and its held resources in Needs attention. See how to verify that remote processing stopped and when releasing a reservation could let a queued retry start.
- 85015fc: Discard unsaved edits to return to the saved draft, or restore the latest published definition from the workflow editor without changing existing runs.
- 7c1dbe7: See which workflows have unpublished changes in the library, child workflow list and editor. The editor distinguishes unsaved edits from saved drafts and shows which version will run.

## 0.3.2

### Patch Changes

- 1c35bf3: Allow setting `permissions` (`read-only`, `standard`, or `full-access`) on individual Agent steps so a single workflow can mix read-only and write-capable managed steps without splitting into separate child workflows.
- 2821916: Improve approval and plan gate request screens and SDLC plan gate wording:

  - Label Runs and Board links for script, workspace hook, and permission policy approvals as **Review request** instead of **Review recovery**.
  - Title and subtitle the Request page with the actual run requesting attention (noting the parent run when it belongs to a child workflow).
  - Show permission policy approvals as structured sections listing allowed actions, managed worktree settings, and each workspace hook's exact command, with a title that names what is being approved.
  - Render human-input Markdown evidence and context cleanly, preserve line breaks in multi-line questions, shorten 64-character SHA-256 revision hashes to `Rev <8 chars>` with a copy control, and place the answer controls beside the evidence on desktop (and before it on narrow screens).
  - Update the SDLC v2 starter's plan gate to emit a concise question with structured Markdown open decisions and avoid repeating open decisions in `plan.md`.
  - Display sign-in recovery copy (`Sign in to continue` / `Continue step`) and hide **Stop agent** for ended harness sign-in holds.

- 4c90670: Fix `"Script approval request not found"` shown after approving a permission policy or workspace hook on a run's entry step by preserving the approved content hash on the entry execution for request readback, and advance multi-hook entry holds cleanly after approving the first hook.
- 2fdadf8: Add an optional `outcome: "failed"` mode (and optional `error` message) on Exit nodes so workflows can end a run as failed while keeping its validated output and failed-run worktree, and route blocked deliveries in the SDLC starter to a failing **Delivery blocked** Exit.
- 508def2: Pause managed Claude Code, Codex, and Pi steps in a person-facing `credentials` hold (`"Sign in to <harness>"`) without spending a failure attempt when a native harness reports an authentication or sign-in failure, and report auth-held steps and sign-in probe failures in `doctor`.
- 8ea158e: Return bounded continuation summaries by default from MCP `retry_run`, `cancel_run`, and `fail_work` (`detail: "summary"`, with `detail: "full"` available for full run inspection), including `retriedStep` on retries and `chainState` on chain cancellations.
- 6948080: Allow Claude Code's internal `StructuredOutput` tool in Read only mode so Read only sessions with a result schema return their structured assignment result instead of failing. Report workflow permission policies as `unavailable` under Read only permissions to make explicit that a permission policy never widens Read only.
- b858006: Allow failed runs to move to a fixed published workflow version before retrying:

  - `manage_run_version` (`preview`, `apply`, and `policy`), `interlock run-version`, and the **Run version** dialog now support failed runs (including failed child runs before retrying their parent), validating the failed step's original input against the target version and preserving earlier execution versions.
  - Retrying a failed run with `versionPolicy: "latest-compatible"` also automatically upgrades to the latest compatible version before re-running the failed step.
  - Failed runs whose failure was already handled by a parent's Failed route, or whose failed Batch/Parallel/Workflow step already dispatched children, remain blocked from moving versions; completed and cancelled runs stay read-only.

- d760520: Add a `routine` setting (**Mark runs as routine**) on schedule and event triggers so completed runs from polling or routine automations are hidden from the main **Runs** view by default (with a **Show routine** toggle), while failed runs, runs needing attention, and the workflow's own **Runs** tab always stay visible.
- 444efb6: Fit Script automatic retry classification to script output and add `retryExitCodes`:

  - Added optional `retryExitCodes` (1–255, up to 32 entries) on Script `transientRetry` so authors can explicitly retry specific tool exit codes (such as `curl` exit 28) in every `retryOn` mode, along with a **Retry exit codes** field in the Script editor's Execution settings.
  - Replaced the shared model-provider failure pattern list for Script nodes with a Script-specific bottom-up line classifier that matches concrete network, HTTP 408/429/5xx, and lock contention errors as transient and HTTP 400/401/403 as permanent, dropping bare-word and model-provider-only matches while leaving Agent retry classification unchanged.

- 7704709: Show named harness profiles created over the CLI or MCP on **AI Settings → Harnesses** with their backing harness, configuration ID, default model, enabled toggle, and editable defaults.
- ff7064a: Support run budgets for unattended starts: accept `budget` on `POST /api/runs`, allow schedule and event triggers to set `config.budget`, allow workflows to declare `defaultBudget`, and allow the GitHub issue intake starter to forward optional `targetBudget`.
- 3c2bd32: Warn when a run's cost budget does not cover unpriced usage or configured unpriced models (across budget reads/writes, MCP, CLI, and the Run Inspector UI), add a price-independent `totalTokens` budget limit, and add `interlock prices set-model` / `remove-model` CLI commands for updating individual model prices.

## 0.3.1

### Patch Changes

- beab084: Add the **Tokens** management screen (`/settings/tokens`) for admin sessions in hosted and `requireToken` modes to create scoped access tokens (with one-time copy of the `ilk_...` secret), inspect active or revoked tokens, and revoke tokens inline. Display the signed-in token name and scope in the sidebar for hosted sessions, gate scope-restricted background reads so non-admin personal token sessions avoid `403` errors, and record and display acting token attribution (`publishedBy` / `startedBy`) on workflow publications and started runs.
- a681433: Fix the SDLC and Pull request watcher starters so they work in their own worktree when another workflow calls them. Scripts that run in a managed worktree now receive `INTERLOCK_WORKSPACE_BRANCH`.

  A library copy keeps its old Script. To update an SDLC copy, open its setup Script, set `dedicatedBranch` to `process.env.INTERLOCK_WORKSPACE_BRANCH === branch`, and publish. Adding the starter again creates a separate copy without your settings.

- 4d60389: Add `INTERLOCK_DATA_DIR` to keep the engine's database, keys, API token, background Script spool, and managed worktrees in one directory. `interlock doctor` reports the effective paths and their sources.

  Startup cleanup no longer removes managed worktrees that the open database has no record of, so two databases that share a folder leave each other's worktrees alone. After you delete or replace a database, remove its old worktrees yourself.

- dd0f764: Add hosted browser sign-in with `HttpOnly` session cookies (`GET /auth/session`, `POST /auth/sign-in`, `POST /auth/sign-out`) and a Sidebar Sign out control so hosted instances never embed the API token in HTML, URLs, or `localStorage`. Support `INTERLOCK_API_TOKEN` for remote CLI and `interlock mcp` clients, omit the raw token from hosted startup output and `connection` responses, and update the hosted Connect with MCP dialog to show HTTP snippets with a `<YOUR_INTERLOCK_API_TOKEN>` placeholder.
- ec0267a: Add a multi-arch (`amd64`/`arm64`) `Dockerfile`, a TLS-proxied Docker Compose stack (`compose.yaml` + `deploy/Caddyfile`), a self-hosting guide (`docs/hosting.md`), and a two-mode local/hosted rewrite of `docs/security.md`.
- 279934b: Add three operator safety settings (`enforceMinimalScriptEnv`, `requireAgentScriptApproval`, and `blockPrivateFetch`, plus matching `INTERLOCK_*` environment variables) that default to `true` in hosted mode and `false` in local mode, are individually overridable in `config.json`, are read-only to UI, API, and MCP callers, and appear in `doctor` / Diagnostics under `Operator config`. In hosted mode, hide unenabled local CLI harnesses and **Check installations** in AI Settings → Harnesses, default new integrations to `Delegated launcher` + `Pull`, show `Engine connected` in the Sidebar footer, render enforced **Script approval** read-only, and note enforced minimal Script environment in the node editor.
- d15e83e: Add `interlock backup <destination> [--db PATH] [--json]` to create an atomic, online `INTERLOCK_DATA_DIR`-compatible snapshot of the SQLite database (via `VACUUM INTO` + `PRAGMA quick_check`), encryption keys and `api-token`, background script spool, and `config.json` while the engine is running, and document restoring onto a fresh data directory volume.
- f054052: Add an optional read-only operator JSON config file (`INTERLOCK_CONFIG` or `<data-dir>/config.json`) and startup settings for listen address (`host` / `--host` / `INTERLOCK_HOST`), advertised origin (`publicUrl` / `INTERLOCK_PUBLIC_URL`), and `allowInsecurePublicUrl` (`INTERLOCK_ALLOW_INSECURE_PUBLIC_URL`). Derive `local` vs `hosted` mode at startup, require the API token and HTTPS for non-loopback advertised URLs unless `allowInsecurePublicUrl` is enabled, keep the desktop app strictly in local mode, and summarize storage paths and operator settings cleanly in `doctor` and Diagnostics.
- 05deeda: Add remote runner pairing approval and runner profile management to **AI Settings → Harnesses** (`/settings/ai`). Admin sessions see incoming `interlock runner pair` requests with runner name, approval code, detected harnesses, working-directory root, optional default harness selection, and **Approve** / **Deny** controls. Paired runners display **Online** / **Offline** status, reported harnesses, working-directory root, an enable/disable switch even while offline, and a **Default harness** selector and **Manage access tokens** link under **Edit defaults**; enabled offline runners stay selectable in workflow and Agent node executor pickers. Update `interlock runner pair` to print the `/settings/ai` approval URL.
- 7703fd8: Add the outbound remote runner daemon (`interlock runner pair`, `start`, `pending`, `approve`, and `deny`) with root working-directory containment, persisted launch idempotency, transcript and usage forwarding, and immediate stop on access-token revocation.
- 96b6b84: Fix standalone remote-runner polling keepalive, mid-run runner restart recovery after lease expiry, and outside-root working directory containment blocking.
- 1da8fb0: Add named scoped access tokens (`execute`, `author`, `operate`, and `admin`) stored as SHA-256 digests alongside the `admin` bootstrap `api-token`. Enforce token scopes on shared server procedures across `/trpc`, `/api`, `/mcp`, and browser sign-in sessions, immediately revoke browser sessions, active polls, and `/events` streams on revocation, and add `interlock tokens [list [--all] | create <name> <scope> | revoke <id>]`.
- 93702dd: Add opt-in `transientRetry` to foreground Script nodes. `retryOn` selects which non-zero exits retry: `signal` for exit code 75 or a `retryable`/`transient` JSON marker, `recognized` (the default) to add recognized transient error text in the last lines of error output, or `any` to add one probe of an unrecognized failure that stops when the same failure repeats. `maxRetries` bounds one visit and the delay doubles from `initialBackoffMs` up to 5 minutes. Each retry stays in one execution, keeps `INTERLOCK_EXECUTION_ID`, and increments `INTERLOCK_ATTEMPT`. Backoff releases declared resources, survives a restart between attempts, and pauses with its run. Engine timeouts, signals, cancellation, spawn errors, output limits, invalid JSON, and output-contract failures are never retried. Background Scripts reject the setting.

## 0.3.0

### Minor Changes

- 8e3caa8: Breaking: workflow variables no longer have an enabled or disabled state, and upgrading deletes every variable that is disabled. Run `interlock doctor` with your current version before upgrading to list them; enable any you want to keep.

  The upgrade (database schema 23) takes a backup first and is one-way. Deleted variables lose their protected values and portable bindings. Runs that captured one fail at the step that uses it, and retries keep failing even if a variable with the same identity is provisioned again. Workflows that reference one report the variable as missing.

  Variable changes that send `enabled` through the API, CLI or MCP are rejected with an explanation instead of being ignored, and variable metadata no longer returns `enabled` or the `disabled` availability. To stop a variable from being used, delete it. The doctor check for disabled variables is removed.

### Patch Changes

- 34d3289: Interlock is now packaged as a native macOS desktop application (`Interlock.app`) alongside the existing CLI and browser interface.

  - **macOS desktop app (`packages/desktop`)**: Native desktop interface with Dock and Menu Bar integration that keeps Interlock running in the background when the main window is closed. Features a seamless, text-free macOS title bar styled to match the page, custom application icons (`icon.icns`), high-resolution Retina Menu Bar template icons, Dock badge counts, and native system notifications when runs fail or need human attention.
  - **"Attach, then Take Over" coexistence**: Shares the local database (`~/.interlock/interlock.db`) and port `4310` with the `interlock` CLI. The desktop app seamlessly attaches to an already-running CLI engine if present and takes over hosting the engine if the CLI process exits. Running bare `interlock` in a terminal while an engine is already healthy on the target port detects the existing server and reports its status instead of failing.
  - **Login shell PATH hydration**: Automatically imports the user's macOS login shell `PATH` at launch so tools and agent harnesses installed via Homebrew, mise, nvm, or asdf resolve inside Script and Agent executions without special wrapper scripts.
  - **Configurable working directory**: Workflows default their working directory to `~`, with a folder picker in settings to configure the default directory.
  - **CLI helper**: Includes an **Interlock → Install "interlock" Command in PATH…** menu item to symlink the CLI command into `/usr/local/bin` or `~/.local/bin`.
  - **Safe auto-updates & notarization**: Automatically checks for updates and downloads new releases via GitHub Releases in the background, safely deferring application restart while any workflow runs remain active. CI release automation builds, signs, notarizes with Apple, and attaches macOS release artifacts to GitHub Releases.
  - **Child process execution**: Configures `ELECTRON_RUN_AS_NODE=1` when spawning child processes from `process.execPath` for JavaScript Script nodes, background script supervisors, and MCP fallback bridges.

- 75cfb8e: Claude Code, Codex and Pi sessions that Interlock launches can save workflow memory notes and call workflow tools. Interlock attaches two tools of its own, `save_memory_note` and `call_workflow_tool`, and handles each call against the claim it holds, so the session never receives a claim token or other credential. Saving is write-only and keeps the usual review, pending limits, prompt budget and escaping. The tools are off at Read only and need no approval at Standard or Full access. That means a managed session at Standard whose step has tool edges now runs those Script and Fetch steps, in its checkout and with arguments it chooses, without a prompt per call: attaching a tool is the workflow author's grant, as it already is for connected agents. Imported Scripts still need their one-time approval. The prompt mentions the tools only when they are attached. Built-in harnesses no longer receive the tool-only credential in their prompt or environment. Codex needs its experimental dynamic tools; when they are missing or rejected the session runs as before. Execution details record whether the tools were attached, and why not, and log failed tool calls.
- 3f3a465: **Review & publish** now lists a change to the workflow's per-run Git worktree setting (**Give each run its own Git worktree**). Before, turning the setting on, off or editing it showed no workflow change, and the dialog could say there were no definition changes although the setting was published.
- fa39ff2: The SDLC starter now opens pull requests with a Script. With `createPr: true`, an agent writes the title and description (and optional draft, labels, reviewers and base branch) without using the network, and a Script pushes the run's branch and runs `gh pr create` in the checkout, so `gh` finds github.com or a GitHub Enterprise host from the Git remote. An open pull request for the branch is reused. When `gh` is missing or not signed in, the remote is not GitHub, or the push is rejected, the agent opens the pull request as before and the result says why. With a fork-style setup (another remote on the same host, or a push remote other than the recorded one) the agent takes over too. The Script never pushes the base branch, the remote's default branch or the branch a run without a worktree started on, and refuses a remote whose URL changed after the run started; these and other failures end with `delivery_blocked`. The result notes untracked files left out of the pull request and a reused pull request whose base or draft state differs. Delivery never waits for CI, and the description no longer points reviewers at the task folder, which is removed with the worktree. Before pushing, delivery also refuses uncommitted changes to tracked files. Copies added earlier keep their agent-driven delivery; add another copy to use the new one.
- 1dcf63c: Fixes from release testing:

  - JavaScript Scripts no longer receive `ELECTRON_RUN_AS_NODE`, so programs they start behave normally. The desktop app still uses it to start Scripts, then removes it before Script code runs. In the desktop app, a Script that needs another Node process should run `node` from `PATH` instead of `fork()` or `process.execPath`.
  - When Interlock is already running, `interlock` no longer names a database it has not checked. It says when the running server may be using a different database.
  - Setting `enabled` on a variable now returns only the explanation, in MCP and in the CLI. The CLI prints other rejections that Interlock explains itself as plain messages with the field they apply to.
  - `interlock doctor` names a missing variable by the environment variable or header that uses it and its step, with the variable ID after.
  - The installation guide and README explain that the desktop app's default working directory differs from the CLI's.

## 0.2.19

### Patch Changes

- 729261c: Add tool edges: an Agent node can call a connected Script or Fetch step as a tool during its turn. Each call runs as a recorded child run linked to the calling execution and claim attempt, with per-edge call limits and the step's own resources, holds, approval and timeout. Assignments list their tools, connected agents call them with the MCP tool `call_work_tool`, and managed sessions use the same tool. The editor draws tool edges from an Agent's Tools handle, Agent settings edit call limits, the run inspector lists tool calls under the Agent step, and simulations accept `toolCalls` on Agent fixtures.
- ee6800f: Add held starts and board card actions. A start with `hold: { reason }` stays queued in the Backlog until released. Cards on typed and stage boards offer Open run, Cancel run, Move to backlog and Release when the run allows them. Hold and release through `interlock board hold|release` and MCP `manage_pause`.
- 80db145: Add board types: reusable lanes, lane rules and card fields that place runs from several workflows on one board, computed from run state. Each workflow also gets a Stages board in its Runs. Read any board's lanes and cards with `interlock board view`, `GET /api/boards/view` or MCP `read_workflow_boards` action `view`. The Coding, Design and Research presets are built-in types with IDs `coding`, `design` and `research`: list them with `interlock board types` or `GET /api/board-types`, and create a board from one with `interlock board save` or `POST /api/boards`.
- 9b83ef5: `get_run`, `runs.get` and `interlock run` now keep responses under 64 KiB for long runs. When the full inspection would be larger, the response drops the workflow definition and large run, execution and assignment fields (IDs, status and timestamps always stay), truncates long errors, lists children as references, and if still too large keeps only the most recent executions, events and descendants. `omitted` records what is missing and whether to read it with `get_run_result` or `full: true`, and `compacted` gives the full size. Read one step with `get_run_result`, or pass `full: true` (CLI `--full`) for the complete response. Runs under 64 KiB return exactly what they did before, and the run page still loads everything.
- 7d96179: A run blocked by its budget, whether stopped mid-attempt or refused at a claim, now appears in Runs → Needs attention and in `workflow_requests` until the budget allows the claim or the run is cancelled. The budget reason shows costs to four decimal places and names the governing run by title, and the executor inspect view shows a budget-stopped attempt as held. `unknownUsage` is now optional when setting a budget and defaults to `allow`. A disabled pull launcher profile refuses polls, completions and failures and ends waiting polls, and a poll without a credential header returns 401 `launcher_credential_missing`. Runs waiting for approval of a permission policy or workspace hook now say so in their waiting message and in the requests list.
- 6a52d8d: Run budgets now stop managed Claude Code, Codex and Pi sessions within one model turn of a token or cost limit, using usage streamed during the attempt. The stop is a recoverable block: the run waits with the reached limit as its budget reason, and raising the budget resumes the same session without losing completed work or spending a failure. Budget cost checks now include costs derived from the run's price table when an executor reports tokens without cost, and name models with no price. Invoked child workflows now use their caller's price table, so one table prices a whole run tree.
- 7056d17: `interlock commands` now lists the `reviews` action of `memory read` and the `workflowSettings` field of `proposals settings`. `interlock --help` now says the `api-token` file is in the key folder.
- 0890582: List a workflow's recent comparisons in its Tests tab and open a read-only report view with per-side runs, checks, timing, reported cost and quality coverage, per-case and per-sample results with links to each run, and recorded quality judgments.
- 1462370: Add **Default agent permissions** in AI Settings → Execution settings. Managed Agents whose harness and workflow set no level of their own use it, so choosing Full access once covers them all. The first time you enable a harness in the app, Interlock asks how managed agents should run. Harness defaults gain **Use default**, workflow **Agent permissions** shows the resolved level and where it comes from, and execution details report a new `global` permission source. Harnesses saved with the original Standard value follow the default; an explicit Standard chosen now stays Standard. The SDLC and pull request watcher starters no longer set a level on any workflow, so new imports follow the default. `executors` settings and `save_settings`, and MCP `manage_executors`, read and write `defaultPermissions`. While no default is chosen, that level is Full access. A profile save over the API, CLI or MCP that omits `permissions` now means "use default" where it used to store Standard, so a full-replace save of a Read only or Full access harness that leaves the field out follows the default.
- 234e7a9: Managed Agents whose harness and workflow set no permission level now run with **Full access** when no default agent permissions are chosen; before, they ran with Standard. This includes harnesses saved with the original Standard value, so after upgrading those Agents run commands and edit files without asking. To keep approvals, choose **Standard** in AI Settings → Execution settings → **Default agent permissions**, or set Standard on a harness or workflow. Explicit levels still win: a workflow's or harness's Standard or Read only, and Agent preset permissions, and work that already captured a level keeps it. The first-enable question still preselects Full access, and enabling a harness over the CLI or MCP without a stored default now yields Full access. Execution settings shows **Not set (Full access)** until a default is saved.
- 87661aa: Usage reported with tokens but no cost now gets a cost derived from a local, versioned price table of Claude and OpenAI list prices. Run usage, the run inspector and workflow reports include it, mark it as derived, and list the prices assumed and the models with no price. A run keeps the table it first used, so editing the table with `interlock prices` affects later runs only. Usage reports accept an optional `cacheWriteInputTokens`, which the Claude Code executor now fills.
- b26533e: The **Evaluate workflow comparison** starter now selects samples and records grades with Scripts instead of agents, so a review-mode evaluation of N samples needs N agent assignments instead of 2N + 1, and `checks_only` needs none. The Scripts call two new HTTP routes, `GET /api/comparisons/{id}/evaluation-plan` and `POST /api/comparisons/{id}/judgments`; the server selects samples and records a grader step's accepted output with the same request key and provenance checks as MCP `record_quality`, which is unchanged. The review prompt is rewritten as a numbered list with the same rules. Copies imported earlier keep working unchanged and are not replaced; choose **Add another copy** to get the new version. The improvement starter's embedded evaluator is updated to match.
- 1a9278e: An owned helper workflow without its own agent now runs on its caller's managed harness instead of waiting for a connected agent. When a workflow invokes a child workflow it owns through a Workflow step, and the child sets no Default Agent executor, the child's Agent steps use the caller's published harness for that run, so selecting a harness once on the SDLC workflow is enough for Plan review and Change review. Only the harness is inherited: the child's own permissions, model, effort, permission policy and Agent presets still apply, and node executors, including explicit connected-agent choices, still win. The child captures the harness when it starts, so retries and restarts keep it after later edits; a caller run already in flight creates its new children on its pinned harness after the upgrade, and only children that already existed keep waiting for a connected agent. Library workflows, Start and continue children and comparison trials are unchanged. Workflow settings of an owned helper show the owner's agent, execution details show the harness as from the calling workflow, and assignment data reports `executorSource: "caller"`.
- 4e8bbf3: Add a small plain-JSON HTTP API under `/api` for scripts and integrations: list published workflows with their input contracts, start a run with an `Idempotency-Key`, read its compact status and result, and cancel it. The routes share validation and execution rules with the UI, CLI and MCP, and `INTERLOCK_REQUIRE_TOKEN=1` now also protects `/api`. See `docs/http-api.md`.
- cb3a362: Import review now shows, for each imported workflow with Agent steps, the agent permission level its managed Agents would run with here and where it comes from, for example "Full access · from AI Settings" or "Read only · set in this workflow". This is display only: nothing new is asked and import stores the same data.
- 3e06a37: An experimental bundled starter connects Interlock to GitHub. **GitHub issue intake** runs on a schedule you create: it lists open issues with your label, starts one run of your workflow per issue with a request key, so an issue never starts twice, and replaces the label with a picked-up label. Issue text reaches the target as `untrustedIssueText`. Adding the starter creates its Secret, `github_token`, without a value; set it in Variables before the first run. Scripts now receive `INTERLOCK_URL`, the server's own address, and `INTERLOCK_API_TOKEN` when the server requires the token. The MCP and CLI starter listing names a suggested board instead of its full setup; `list_workflows` with `source: "starters"` and a `starterId` returns one choice with its board setup.
- 7222a03: Custom launcher profiles can use `transport: "pull"` for hosts Interlock cannot call, such as app plugins, browser extensions and runners behind NAT. Interlock queues `launch`, `status`, `message`, `stop` and `archive` operations, and one client per profile polls for them, holds each on a short lease, and reports the result. Clients authenticate with a rotatable launcher credential. The launch keeps its idempotency key and single-use claim ticket. An operation whose lease expires returns to the queue, and a launch result that arrives after Interlock stopped waiting queues a stop. While no client has polled recently, work for the profile stays unclaimed and is reported as `launcher_client_offline`.
- 2322608: Workflows can set `workspace` (repository, base ref and branch template) to give each run its own Git worktree on a new branch, inside the Interlock data folder. Agent and Script nodes without their own `cwd` work there. The worktree is removed when the run tree is quiescent unless `retention` keeps it; the branch is kept. Optional hooks run in the checkout after it is created and before it is removed, and imported hooks wait for Script approval.
- 021dad3: Add opt-in OpenTelemetry trace export. Set `INTERLOCK_OTEL_TRACES=1` and the standard `OTEL_EXPORTER_OTLP_*` variables to send one trace per run tree over OTLP/HTTP JSON, with spans for runs, steps and Agent attempts and GenAI model, token and cost attributes. Inputs, outputs, prompts, errors and secrets are never exported. Export is off by default and never blocks a run.
- bda8659: Run lists page by the last run ID read. `runs.list` (and `interlock runs` without flags) accepts optional `limit` (default and maximum 1000) and `afterRunId`, so stores with up to 1000 runs return whole as before and larger stores no longer load every run at once. `runs.find`, MCP `list_runs` and `interlock runs --after-run RUN_ID` accept `afterRunId` for the next page.
- ed375ba: Parallel groups can continue after any branch or a chosen number of branches succeed, and can keep going past failed branches while enough can still succeed. Branches still running when the join is satisfied are cancelled with a reason naming the group, and the group output reports each branch as completed, failed or cancelled. Groups without these settings behave as before.
- 6c315c6: A permission policy without an `edit` rule no longer auto-allows a command that writes a file through a redirection (`>`, `>>`) or an output option (`git --output`, `git format-patch -o`, `sort -o`); such commands now ask. Output to `/dev/null` is still allowed.
- b2937a6: Workflows can set a permission policy: allow rules for file reads and edits, command patterns and named tools that managed Claude Code, Codex and Pi sessions with standard permissions apply inside the run workspace only. Actions outside the policy still ask in Review. A policy from an import or written by an agent waits for a person's approval before it applies, and import review lists it. The workflow report shows permission approvals per run, split into asked and allowed by policy. Workspace hooks accept `environmentMode` and `environmentPassthrough` like Scripts; hooks added in the editor start in minimal mode, and existing hooks keep the full environment.
- fe021b1: The SDLC starter's **Plan review** no longer sets Read only; like every other starter workflow it follows the default agent permissions. It now ships with the same read-only permission policy as **Change review**, so under Standard it reads and runs read-only Git and search commands without asking, and still asks before any edit. Copies you already imported are unchanged.
- e194a28: Add the experimental **Pull request watcher** starter. It watches a GitHub pull request's checks and review comments through the `gh` CLI. A failing check, or a comment from the account `gh` is signed in as or an account you list, starts a fix: an agent commits a repair, the SDLC starter's Change review checks it, and the watcher pushes the reviewed commit to the pull request's branch as a plain push, never forced and never to the default branch. Comments from other accounts are never passed to an agent. A repair limit, a polling floor and a watch window bound every loop, and each stop asks a person in **Needs attention**. Start it by hand with a pull request URL, or from an SDLC run's completed event.
- 09065a5: Run steps are now stored as their own database rows instead of inside each run record, so writing a step no longer rewrites the run's whole history. **This upgrade is one-way: back up `~/.interlock/interlock.db` (with the server stopped) before installing.** Interlock still writes its automatic pre-upgrade copy to `interlock.db.backups/`, and an earlier version cannot open the upgraded database; restore the backup to downgrade. API, CLI and MCP responses are unchanged.
- 7f80b22: Engine startup, run cancellation, continuity handoffs, run usage reads, comparison progress and reports, and Git trial recovery no longer load every retained run. With 10,000 retained runs, startup takes under 1 ms instead of about 560 ms, and cancelling a run takes about 2 ms instead of 445 ms.
- 0b073a3: The starter picker offers one **SDLC workflow**: the newer workflow with its own Plan review and Change review. The original SDLC workflow is no longer offered, and stays importable from `workflows/sdlc.json`. `sdlc-v2` still works as an ID for the SDLC starter in the CLI, MCP and HTTP API. Existing copies of either workflow, their versions and runs are untouched; a copy added as `sdlc-v2` is recognized as the SDLC starter, and a copy of the original is not, so adding SDLC creates a new copy beside it.
- d09b879: Add a new **SDLC workflow** starter, which replaces the original in the starter picker. It adds three workflows: SDLC, which plans, builds and reviews a change in a small or a standard lane, and the **Plan review** and **Change review** workflows it owns and calls. Interlock runs the plan's check commands before each review, retrying a failure once; one fresh reviewer checks every round, and findings return to the build or to planning. A person approves plans, answers the build's questions and decides at every loop limit through Human input. With its Git worktree setting turned on, conservative permission policies let managed sessions read, search and commit without asking, and the prompts steer agents to plain commands those policies can allow. Existing SDLC copies are unchanged.

  Fixture simulation now supports Human input nodes: a `kind: "input"` fixture supplies the person's answer.

- f8cd6a1: Fixture simulation now runs workflows with Batch and Parallel nodes and detached Workflow calls instead of rejecting them. Batch items and Parallel branches run one at a time in input and branch order. A step inside an item or branch, including inside a called workflow, takes the next unused fixture for its node, so a case may list those fixtures item by item or step by step. The Batch failure policy applies to item failures. A detached call takes a `workflow` fixture with the started run reference when the case has one for that node; otherwise its child runs inside the simulation as before. Traces mark item and branch steps, and route coverage reports each Parallel branch and the Batch item and complete routes.
- bc80a37: An optional start warning projects a workflow's cost from the median of its recent completed runs. Set a threshold with `interlock prices start-warning`; the Start run dialog then warns and asks to start anyway when the median exceeds it. CLI, MCP `start_run` and HTTP `/api` start responses include the projection as information and never refuse a start. Schedules and event triggers start without asking and record a `run.cost_warning` event. Without a threshold nothing changes.
- 64129e1: `interlock <command> --help` prints that command's usage instead of failing with "Unknown option '--help'".
- a120666: Add a Tests tab to workflows: create and edit saved test suites (cases, checks, fixtures and quality guidance) and run every case as a fixture simulation, with per-case and per-check results and route coverage, without an agent.
- 4975d83: The Report page and a new **Report** tab on each workflow compare the selected period with the previous one: runs, success rate, median duration and spend, with per-interval bars and a table. They break reported spend down by node, model and stage, show stage and node duration changes, list runs waiting on a person, held, stalled or queued with how long, and show recent runs linking to the inspector. The workflow actions menu no longer has a report entry; `/workflows/:id/report` opens the tab.
- e9ea3d5: Add opt-in workflow sync with a repository folder. Start Interlock with `INTERLOCK_SYNC_DIR` set to a folder: publishing writes each workflow there as a portable bundle with stable formatting, and a changed file updates the draft through the normal import checks without publishing. Invalid or conflicting files change nothing and show under Runs → Needs attention until fixed.
- 4a8c740: Add opt-in workflow memory. Turn it on in a workflow's settings to keep revisioned Markdown notes for the workflow and each Agent step. Agents save notes during a claim with MCP `work_memory`; notes wait for review by default. Live notes join Agent prompts in a marked Memory section within a size budget, and each run captures them at startup. Manage notes with `interlock memory`.
- f1de5b9: Let agents propose workflow changes for review. With a workflow's opt-in, agents call MCP `propose_workflow_change` during a claim or as a connected client; the proposal stores `edit_workflow` operations with a title, rationale, source runs and author, within the workflow's allowed node kinds and fields and its open-proposal limits. People review proposals in the workflow's new Proposals tab, with the diff against the current draft, the simulation result, edit-before-approve, approve, reject with a reason and re-apply, or with `interlock proposals` and the HTTP API. The run inspector lists proposals beside the step that made them. Approval applies the edits as a new draft revision and never publishes. Each proposal carries a fixture simulation of the workflow's saved cases with and without the change.

## 0.2.18

### Patch Changes

- 3f1ab53: Ship the Claude Agent SDK's license in `dist/licenses/claude-agent-sdk.md`, since `dist/cli.js` bundles part of the SDK and that code is not covered by Interlock's MIT license.
- 55fd0f4: Inspect workflow boards and run cards, save board settings, and assign workflows through MCP.
- d1bd43e: Bounded MCP tool profiles now omit server instructions and tool guidance that name tools outside the profile. The `execute` profile adds `manage_work_hold`, and `operate` adds `manage_work_resources`, so the hold and resource-release steps their tools describe are available. Custom launcher sessions receive `$INTERLOCK_API_TOKEN` when the server requires the API token. A failure while recording a background scheduler error no longer stops the server.
- f999e13: `interlock doctor`, MCP `doctor` and Diagnostics now list each disabled variable with the workflows that reference it. Upgrading to 0.3.0 deletes disabled variables, so enable any you want to keep first.
- b71a0c6: Protect harness defaults while saves are pending and confirm before discarding edits. Show consistent run status across Runs, Boards, and the inspector. Open the inspector from anywhere on a run row or card, with separate links for requests and external tasks. Automatically arrange run graphs whose nodes have only default positions.
- a627518: Require one-time approval before imported Script code runs. Import previews list each Script, and a run that reaches an unapproved imported Script waits on a Needs attention request that shows the code. Approve it in the UI or with `interlock approve-script`. Existing workflows stay approved after upgrading, and Scripts you or an agent write run without approval. Execution settings can extend approval to agent-authored Scripts or turn it off.
- 03c1da4: Add an opt-in local API token. Interlock creates an owner-only `api-token` file in its key folder; the UI, the `interlock` CLI and the stdio bridge send it automatically, and **Connect with MCP** includes it as an `Authorization` header in HTTP client configuration. Set `INTERLOCK_REQUIRE_TOKEN=1` to reject `/trpc`, `/mcp` and `/events` requests without it. The token is not required by default, so existing client configurations keep working.
- eba2195: Refuse to start a second server on a database that another server is using. Write Script provenance files with owner-only permissions and remove them when background Scripts end. Accept the Vite development origins only in development. Record Fetch requests to loopback, private and link-local addresses in the run and in `interlock doctor`, with an optional per-step `blockPrivateNetwork` setting.
- c18cc1f: Bounded MCP profiles no longer name out-of-profile tools in tool input or output schemas, and the `operate` profile reports `wait_for_worker` instead of `claim_work`.
- 658f95f: Document which MCP protocol revisions Interlock serves and the remaining gaps against the `2026-07-28` revision.
- 34ffa73: Serve smaller MCP tool profiles. Connect to `/mcp/execute`, `/mcp/author` or `/mcp/operate`, send `X-Interlock-Mcp-Profile`, or run `interlock mcp --profile <name>`; `/mcp` keeps every tool. Workflow definition and bundle schemas are published once as MCP resources instead of being repeated in tool definitions, reducing the full tool list from about 300 KB to about 185 KB. Custom launcher sessions receive the execute endpoint as `$INTERLOCK_MCP_URL` and `mcpUrl`.
- 2ff7933: Add a minimal server environment mode for Script nodes, polling Script checks and custom executor subprocesses. Minimal mode passes only `PATH`, `HOME`, locale and `INTERLOCK_*` variables, bound variables and declared passthrough names, and failures name a withheld variable with its fix. Existing workflows and profiles keep inheriting the full environment; Scripts added in the editor start in minimal mode.
- f23bdd3: Use a charcoal hover fill for ghost buttons, including destructive actions. Keep AI Settings row actions inset from the table edge and Board pagination labels short enough for narrow columns.
- 9eaf5a7: Carry workflow stages and board suggestions in portable bundles. During import, create a suggested board or map stages to an existing board. Reimport keeps local board configuration by default.
- 25f45e6: Keep a workflow on its assigned board when reimporting a portable bundle.
- 55fd0f4: Bound repeated SDLC planning revisions with a human checkpoint and clarify how writers and reviewers record decisions. Support Codex assignments with output contracts outside its native structured-output subset while retaining full Interlock validation. Recover complete encoded Codex results followed by short stray prose without repeating the assignment.
- ba805ba: Rewrite compressed MCP tool descriptions as readable sentences.
- 9ad4d76: Rewrite the README opening around what Interlock is for, a demo run that needs no agent, the SDLC workflow and a short security section. Split the scope document into a feature index grouped by area (`docs/features.md`) and a one-page list of current limits (`docs/v1.md`).
- 37529b8: Record background scheduler failures, such as a failing launcher status command, instead of discarding them. The engine writes leveled JSON lines to a rotating `logs/interlock.log` beside its database, `INTERLOCK_LOG_LEVEL` selects the minimum level, and `interlock doctor` reports the last scheduler error with its time.

## 0.2.17

### Patch Changes

- f279bfc: Open Boards from their names and clear searches from the empty results view. Keep the last loaded collection results during a refresh, show when they may be stale, and retry the failed read.
- 3ad482a: Open the run inspector from any run title and use separate links to review exact requests. Returning from inspection restores the source Runs view or Board, including filters and loaded pages.
- e5e87e3: Use a full-page editor for custom integration configuration and protect Agent preset drafts during pending saves, conflict recovery, and navigation.
- 0fc8750: Align Board, Automation, and Variable editor actions and conflict recovery. Guard navigation during pending Variable and Workflow writes, and keep acknowledged saves visible when related reads fail.
- b1b2cfc: Refresh run details, automation lists, variable editors, and workflow pause status through the same query cache. Refresh again when an engine event arrives during a pending read, and keep the last loaded data available when a refresh fails. Config value reads include the saved value revision, so the editor can verify it before displaying the value.
- a4c3d3d: Load Board pages through indexed run and event lookups. Select the requested cards before loading their details while preserving column totals, placement, and attention counts.
- 9918bae: Keep Schedule input edits in place when the target workflow's input contract refreshes or needs a retry.
- e7c6759: Reduce idle CPU and speed up run discovery when long-lived runs have large execution histories. Startup backs up existing databases before indexing current run and assignment state.
- 4202a8d: Reduce background loading in Runs, Boards, Automations, and workspace editors. Workflow and prompt selectors load metadata, and variable searches keep results tied to the current search.
- 67e688d: Give collection tables accessible column and row headers, with named links and independent row actions. Keep all columns available at narrow widths and expose workflow and run cards as lists.
- f86a4c0: Keep large validation and preview requests on a shared transport policy across the client and server.
- b8f1e11: Use the same long-form editor to create and edit saved prompts. Protect pending saves during navigation and offer to load the latest revision when another client changes the prompt.

## 0.2.16

### Patch Changes

- c514d9a: Open Workflows, Prompts, and Automations when a sidebar attention count is unavailable. Retry failed counts from the sidebar and failed page reads from the affected page.
- 9f75261: Protect unsaved Board settings, new prompts, and custom integrations from accidental dismissal or navigation. Failed saves keep your edits available for retry.
- 527cad7: Preserve your Board settings draft when a concurrent save conflicts. Choose **Load latest** to review the current settings after confirming that you want to replace your edits.
- 378e2e8: Retry prompt creation safely after a lost response. The new prompt dialog reuses its request ID, and MCP clients can supply one to recover the saved prompt.
- 6e02710: Open run inspection without reading unrelated retained runs, assignments, or events. Full inspection still includes descendant runs and token-free assignments.
- d74a9f3: Add Workflow Boards with shared stage columns, run titles, and individual attention requests. Author durable Human input steps, review captured evidence, and answer through the browser or MCP.
- 9bd092a: Set defaults once per harness, choose a harness directly in Agent nodes, and create optional Agent presets with ordered fallbacks. Existing named configurations and model alias references remain usable.

## 0.2.15

### Patch Changes

- 23af254: Add a documentation site with local search and concise guides to installation, workflows, agent connections, automation, run inspection, reports, testing, and troubleshooting. Include MCP and harness setup guides and a CLI reference. Keep detailed technical references in the repository.
- 14e1f6f: Inspect durable managed session transcripts and send guidance to supported active harnesses from the run inspector, CLI, or MCP. Keep transcript history navigation visible while scrolling. Switch between Conversation and Details to read messages or inspect session information, prompts, and execution data. Align other node inspectors with consistent headers, contained data and activity, and child-run navigation. Bound transcript storage with per-entry and execution limits, a 256 MiB library budget, automatic pruning and expiry, and visible capture gaps. Record message delivery receipts to prevent duplicate sends after lost responses or restarts.
- 2445032: Remove the marketing hero caption and link the closing copy to GitHub issue reporting.
- 9ff0a16: Update the marketing homepage for managed agents, automations, and run reports, with a textured hero, responsive workflow figures, and a pausable Build → Review animation.
- 02a370c: Add Parallel groups for running different workflow paths together and joining their named results. Edit each path in its own named lane and inspect it in the parent run. Retry failed groups without repeating successful work.

## 0.2.14

### Patch Changes

- fa37d48: Refresh Interlock's dark workspace and expand workflow automation, execution control, harness configuration, and reporting.

  #### Workflow execution and reliability
  - Queue workflow starts durably with priorities, dependencies, stage exclusions, and policies for active work on the same external task. Apply per-profile concurrency limits alongside the shared limit.
  - Pause and resume workflows at execution boundaries. Preview and cancel run trees, optionally including detached descendants, while retaining recovery controls for uncertain external work.
  - Run opted-in background Scripts across server restarts without replay. Extend exclusive resources to Script, Fetch, and polling Wait steps.
  - Configure stall attention, pause-aware Agent deadlines, and managed recovery for transient failures or missing structured results. Bind working directories from run data within allowed roots.
  - Opt active runs into compatible published updates at step boundaries, or preview explicit version moves while preserving captured work and execution history. Extend fixture simulation to waited children, virtual-time waits, timeouts, failure routes, and edge coverage.

  #### Automations
  - Schedule workflows with interval or cron timing, overlap and missed-fire policies, input bindings, and failure pauses.
  - Start handler workflows from lifecycle, attention, and stall events, with durable deduplication. Terminal-event handlers can optionally wait for the source run tree to stop. Manage configurations, search, status, and activity in Automations. Updates and replacement imports clear omitted event filters. Imported schedules and event handlers remain disabled until explicitly enabled.

  #### Harnesses and models
  - Configure custom subprocess or HTTP harnesses and delegated launchers. Interlock passes command tokens as data, handles early exits without crashing, and stops owned process groups before retrying timed-out turns. Unconfirmed cleanup requires reconciliation. Inspect managed session names, resume commands, links, and live progress.
  - Manage revisioned model aliases with ordered candidates in AI Settings. Runs capture alias revisions at startup; unavailable known aliases block new starts. Portable bundles retain alias requirements for explicit local configuration.
  - Pin exact prompt revisions at publication and preserve them in portable bundles. Preview semantic bundle changes with CLI `--dry-run`, then import and publish atomically with optional dependent republishing through `--publish --cascade`.

  #### Observability and diagnostics
  - Inspect shared run stages, waiting reasons, and responsible actors. Bind engine-verified execution provenance and loop visit counts, and report observer usage outside claim attempts.
  - Tag runs with exact key/value metadata and filter Runs and performance reports by matching pairs. Report workflow timing, queue and human wait, pause-adjusted durations, reliability, outcomes, and model spend with alias attribution and measurement coverage. Stage durations and Exit outcomes use each execution's recorded workflow version.
  - Run read-only readiness checks through Diagnostics, `interlock doctor`, or MCP, with optional live harness verification.
  - Configure opt-in automatic history retention by age and count, with workflow overrides. Cleanup skips protected run trees and preserves durable receipts. Automatic retention is off by default.

  #### UI and editor
  - Refresh workspaces with the Grid dark theme, IBM Plex fonts, consistent controls, responsive headers, and clearer forms and dialogs. AI Settings groups Harnesses, Model aliases, and Execution settings into task tabs.
  - Default Runs to List and provide a separate Overview with Active runs first. Preserve filters and navigation context, keep history controls available in both views, and use anchored tag-filter popovers with removable conditions.
  - Keep visited pages visible during background refresh, reuse cached harness settings, and load feature views and editors on demand. Open created and cloned workflows without false not-found screens, and refresh run and work views after cancellation. Expand long workflow descriptions in place and keep detail actions consistent.
  - Save node positions automatically when dragging, tidying, or undoing layout changes. Retain arrangements across visits and content discard without changing the content revision or publishing. Raw edits, including positions, remain local until Save and can be discarded. Existing export formats carry the saved positions; published snapshots stay unchanged.
  - Restore the pinned workflow version's output contract when switching a saved call from Start and continue to Wait for result.
  - Remove variable enable/disable controls from the editor. Existing disabled variables remain disabled and can be restored through the CLI.

  Installed packages exclude internal research documents. Upgrades back up existing databases before applying required migrations. Existing runs retain their version unless you opt into or explicitly apply a version update. See the [upgrade instructions](https://github.com/dgca/interlock/blob/main/docs/upgrading.md).

## 0.2.13

### Patch Changes

- 2a7b35b: Reduce MCP discovery size by replacing repeated workflow authoring guidance with concise tool descriptions and a link to the authoring guide.
- e6e6262: Add External input nodes that wait for an integration to submit and explicitly accept a JSON answer. Submissions are revisioned, acceptance can be held for a run and its attached children, and receipts survive restart.

  Move **Delete node** to the left of the shared node settings footer.

- 650558e: Bundle the `interlock-migrate-workflows` agent skill for auditing older workflows, moving eligible Condition and Switch routes onto their producing steps, and verifying draft changes before publication.

  Bundle the `interlock-compare-workflows` agent skill for comparing exact published versions or saved prompt revisions on the same cases, interpreting results, and evaluating artifacts.

- 5f66397: Show skeletons while browser views, previews, and pickers load.
- 5f66397: Give Interlock dialogs a consistent header and action bar. Keep actions visible while long forms scroll, simplify the contract editor header, and make the next step clear when child workflows block deletion.
- 5f66397: Preserve manual run results and workflow editor drafts during common navigation. Improve run status, keyboard and dialog recovery, and narrow-screen authoring and inspection.
- b02e1f7: Load run summaries in pages and reserve full execution records for inspection. Visible tabs back off polling while live updates are healthy, and hidden tabs refresh when you return.

  Startup backs up existing databases before building the run metadata index.

- 1f7dc8a: Add optional node-output defaults for skipped steps and the first visit of a loop. Set `sourceDefault` in a binding or use **Default if no completed output** in the field editor.
- 9cbd658: Keep connections visible in the run inspector when the graph refreshes.
- 6b81315: Expose run, workflow, step, and retry identity to JavaScript and Bash scripts, including polling Wait checks and Batch items.
- df51cda: New Script nodes default to a 60-second timeout and support an explicit timeout of up to one hour. Existing workflows retain their saved timeouts.
- 3f7a4e9: Speed up SQLite commits for local workflows by syncing the write-ahead log less often. Committed changes survive an Interlock process crash, but a system crash or power loss may roll back recent commits.

## 0.2.12

### Patch Changes

- 82a3e75: Add centrally managed Config and Secret variables with protected storage, explicit Fetch header and Script environment references, safe run captures, deliberate portable bindings, and UI, CLI, and MCP management. The variable editor accepts multiline values for both kinds.
- 82a3e75: Keep saves responsive with several Interlock tabs open by sharing one browser event connection across them.
- 82a3e75: Show saved prompts in a list with their revisions and update dates. Group prompt editing fields and workflow references on one card, and align the New prompt dialog with the editor.

## 0.2.11

### Patch Changes

- 5de0cd8: Add automatic Agent execution through an installed Pi harness, with model and thinking-effort discovery, session continuity, permission and question dialogs, usage reporting, and stop/recovery support.

  Known model refusals before task actions now wait for an explicit replacement model instead of repeatedly failing the run or requiring uncertain-process recovery. Retry the assignment in the same run without editing published workflows or harness defaults.

- bc551c0: Make Agent approvals and recovery easier to review, with clearer run status, visible action feedback, guided retry confirmation, a responsive run inspector, and a Runs badge and Needs attention filter for outstanding human decisions.
- eaa9407: Fix starter discovery and imports failing when the library contains older workflow definitions with unsupported node kinds.
- 10cf015: Add manual run-history cleanup through Runs history, the CLI, and MCP. Preview selected whole trees and chains by root workflow or age, review protection reasons and data sizes, and explicitly delete history while retaining workflows, published versions, and start-request tombstones. Active descendants, unresolved resources, and retained comparison evidence remain protected. Report removed JSON data separately from reusable database space.

  Keep idle scheduling from parsing completed comparison captures or uncertain resource history. Existing databases receive a backed-up scheduling-index migration on startup; the upgrade preserves stored history.

- 10cf015: Reduce idle CPU use as run history grows by indexing scheduler and continuation queries, scoping budget and comparison maintenance, and avoiding repeated saves and notifications for unchanged waiting steps. Existing databases automatically receive a backed-up index migration on startup; stored history is preserved.
- 6a0ac9f: Add opt-in automatic Agent execution through local Claude Code and Codex profiles, with workflow defaults, node overrides, native model and thinking-effort pickers with node/workflow/harness inheritance, harness permission defaults with workflow overrides, shared Limited/Unlimited assignment settings, native permission requests and explicit interruption recovery.

## 0.2.10

### Patch Changes

- 531abac: Add an optional workflow improvement starter that tests one prompt candidate on tuning and separate acceptance cases, grades captured evidence, and proposes adoption without changing production. Comparison samples can now receive independent tree budgets before Agent work is eligible.
- 01e4567: Select exact saved-prompt revisions independently for each side of a workflow comparison, including child workflows. Retain captures across queued work and restart, expose configuration differences and executor-attribution gaps, and support bounded prompt revision history reads.
- 975eca4: Add optional idempotent run starts across MCP, HTTP and CLI, preserving the original attempt after redelivery or restart and preventing old keys from recreating deleted history. Add bounded external-task correlation and lookup through existing run tools.
- fe71668: Add opt-in local Git workspaces for live comparison samples, with prepared Script and Agent context, retained patch/file evidence, and recoverable cleanup. Include a local-only example and explicit external-executor requirements.
- d7b57c0: Organize node settings into work, input, result and execution sections with persistent navigation and actions. Unify Condition/Switch authoring under Branch while preserving existing definitions.

  Add optional result branches and forwarded output fields to Agent, Script, Fetch and waited Workflow steps. Data bindings support fixed values, missing-field defaults and nested objects. Keep raw results available for bounded inspection and evaluation when output fields reshape data.

  Show the connected engine's address when running on a custom port.

- a4dadf0: Add an importable workflow comparison evaluator with fixed rubrics, fresh artifact review or frozen structural checks, resumable idempotent judgments, artifact digests and separate evaluation usage. Keep incomplete assessments explicit and preserve independent reviews.
- 12a190d: Add opt-in bundled starter workflows and a unified import dialog for starters, GitHub folders, local files and pasted JSON. Preview imports before changing the library, open known copies, and explicitly add another copy when wanted. New libraries start empty and upgrades preserve existing workflows. Add CLI and existing-MCP-tool access to bundled choices with safe keyed retries.

  Fix packaged CLI access to assignment size inspection, work holds and resource reservations.

- baf5bb9: Allow waited Workflow calls to route failed children or rejected successful outputs to recovery steps. Preserve child history and include child references in the failure value. Cancellation remains terminal, and handled child failures cannot be retried independently.
- d8fb43b: Add optional exclusive resource requirements to Agent assignments, reserving all names atomically with a claim and exposing resource blockers through existing run tools. Retain uncertain reservations after expiry, cancellation or holds, with explicit stop confirmation before reuse. Add resource settings and recovery controls to the editor and run view, plus a grouped MCP/CLI recovery operation.
- fb63184: Report timing, reported usage and cost, and quality coverage for both sides of workflow comparisons and paired cases. Preserve original trial timing and attempt membership across retries while incorporating late usage receipts. Keep missing data explicit and provide bounded case and currency detail without selecting a winner.

## 0.2.9

### Patch Changes

- 3177323: Add opt-in continue-as-new Exits for bounded chains of standalone runs. Pass checkpoints atomically to the same published version with captured prompts and fresh step budgets, retain usage and budget consumption across the chain, inspect lineage, and stop a chain from any member. Make the installed CLI budget and set-budget commands available.

## 0.2.8

### Patch Changes

- 0ca29f3: Allow observers to report measured usage for ended claim attempts without claim tokens. Retain both report sources, count observer usage once in totals and budgets, and show its source in run inspection. Make the installed CLI's usage and report-usage commands available.

## 0.2.7

### Patch Changes

- a376a67: Hold Agent assignments for external blockers and explicitly resume with a fresh claim, preserving recovery allowances and durable blocked intervals.
- 5ec38b8: Check Agent results against required output paths and captured input values before accepting them, with correction diagnostics and editor controls.

## 0.2.6

### Patch Changes

- a071f17: Match run graph navigation to the workflow editor, including scroll panning, modifier-scroll zoom, Space-drag panning, and Z area zoom. Run graphs remain read-only.

## 0.2.5

### Patch Changes

- 7a19872: Fix Dagre Tidy failures on workflows with parallel routes, including loops. Preserve all workflow edges and ports when arranging drafts in the editor or through authoring calls.

## 0.2.4

### Patch Changes

- a4e2300: Let workflow authoring request the editor's Dagre Tidy layout during create, update, and stable-ID edits. Add CLI update and edit commands with revision-protected layout support, while preserving supplied positions when no layout is requested.

## 0.2.3

### Patch Changes

- 9df15fd: Add optional Agent model tiers for current and fresh context, expose preferences before claims, and show per-attempt requested tiers and declared model selections separately from usage-reported models.

## 0.2.2

### Patch Changes

- 7bde566: Add assignment size previews and diagnostics for large prompts, inputs, and contracts.
- fa8aa84: Add declared Agent context continuity groups and auditable session handoffs.
- 9504b28: Add executor-reported model usage, per-attempt attribution, and run summaries across the UI, CLI, and MCP.
- 5293df6: Fix validation of large workflow candidates without requiring a draft save, and explain the 2 MiB request limit when validation requests are too large.
- 393a7f3: Add Agent result preflight and structured diagnostics for correcting rejected submissions.
- 11e4556: Add opt-in run budgets that gate new Agent claims and preserve completed work.
- eb774ab: Add fixture-based testbench simulations for workflow contracts and routes without model calls.

## 0.2.1

### Patch Changes

- 5d68a6e: Add opt-in compact workflow authoring responses and edit diagnostics that retain errors and new warnings while summarizing unchanged warnings. Expose authoring and claim output schemas over HTTP and stdio. Add CLI start/submit `--summary` and claim `--fresh`/`--lease` options.

  Add an optional per-Agent lease-expiry budget, separate from reported failures, with persisted counters and recovery guidance for expired claims. Configure it in Agent settings or definitions. Existing response defaults and combined attempt budgets remain unchanged; expired tokens still require reclaiming available work before submission.

- 1cbd968: Keep workflow editor controls visible in narrow windows and embedded panels. Shorten action labels as space decreases, move Undo and Redo into the actions menu, and use named icon buttons at the smallest widths.
- 2856126: Add startup host and URL settings to hide local-file import and agent connection controls in embedded UIs. Add Paste JSON import for legacy workflows and portable bundles.
- 4cde6e0: Keep manual claim tokens in page memory instead of session storage, and remove legacy stored claims. Preserve claims across navigation, clear expired credentials, and explain recovery when reloading loses an active claim.

## 0.2.0

### Minor Changes

- d3ca30b: Default MCP start_run and submit_result to summary responses and list_work to summary assignments. This is a breaking response-shape change: consumers that need workflow definitions, execution history, or complete unclaimed assignments must pass detail: "full" or fields: "full". Explicit full responses and complete claim_work assignments remain supported. UI, CLI, and shared full API responses are unchanged.

  Compact mutation responses include a suggested read-only nextCall for result retrieval, failure inspection, or waiting. Tool guidance describes current response contents and directs agents to read persisted final results. See docs/upgrading.md for the 0.2 migration steps.

### Patch Changes

- 4a812e0: Configure Agent claim durations per node in workflow definitions and the editor. Explicit worker overrides take precedence, and omitted renewals retain the effective claim duration. Claims without a configured duration use five minutes.

  Report expired claims with a distinct event containing the deadline, attempt count, and recovery guidance. Expiry continues to consume an attempt and reject late tokens.

## 0.1.20

### Patch Changes

- f19a8dc: Add opt-in compact responses to MCP start_run and submit_result with detail: "summary". Responses include lifecycle-scoped next work and wait cursors without repeating workflow definitions or execution payloads. Keep existing full defaults and document compact agent execution, including child and detached runs.

## 0.1.19

### Patch Changes

- 59c573e: Clarify which run trees workflow deletion removes and when child-run ancestry blocks deletion.
- ec72962: Return compact workflow summaries by default from MCP list_workflows, with includeDraft:true retaining the previous full listing. Add structuredContent alongside existing JSON text for successful MCP tool results.
- bfcd3d3: Add MCP previews and explicit cleanup of obsolete published workflow versions with protected dependencies, atomic deletion, and informed history loss. Preserve run records after cleanup, support version gaps in export/import, and allow explicit restoration of original definitions from backups.
- ca6b963: Add optional Failed routes to Script and Fetch nodes in the editor and existing MCP authoring tools. Recovery steps receive structured error data while history retains the original failure. Existing workflows still stop on failure by default; cancellation and interrupted operations never recover or retry automatically.
- 8093ce4: Clean up node settings with compact Fetch field controls, aligned Wait options, smaller duration and version inputs, grouped Batch limits, and inline contract edit actions. Script settings now place failure routing after the code and timeout.
- 4f7e0da: Explain blocked workflow deletion with every referencing workflow and its exact draft or published versions, including historical-only references, and recommend archiving to preserve history.
- 2e8124f: Expose whether workflow drafts match their latest published definitions in API, CLI, and MCP reads.
- 7802666: Add MCP and shared API operations to adopt, reparent and release existing workflows while preserving IDs, versions and run history. Report foreign draft and retained-version references, and reject stale ownership changes.
- 5442d1e: Add MCP and shared API workflow test suites and paired live version comparisons with captured prompts, bounded execution, structural checks and separate quality judgments. Show comparison context and counterpart navigation in existing Runs views.

## 0.1.18

### Patch Changes

- 659adb6: Provide the default SDLC starter in workflows/sdlc.json for existing libraries to import through GitHub, a local file, or the CLI. Fresh installs use the same source, and imports preserve existing workflows.

## 0.1.17

### Patch Changes

- dff3944: Update the SDLC starter with brief UI planning, focused checks for consequential failures, and clear verification ownership that reuses trustworthy evidence within the existing review steps. Existing libraries keep their workflows.
- fa59855: Import selected workflows from public GitHub folders with dependency previews, commit-pinned sources, and atomic conflict rejection. Keep local JSON import available and provide recovery guidance for download failures and uncertain import results.
- d60b70b: New libraries start with a published SDLC workflow for planning, implementing, and reviewing software changes. Onboarding explains its executor requirements. Existing libraries remain unchanged.

## 0.1.16

### Patch Changes

- 3a3cabe: Use a compact transport selector in the MCP connection dialog, with HTTP selected by default and legacy stdio available as an alternative.
- 4b43394: Add a Prompts library for reusable Markdown instructions and ordered prompt selection on Agent nodes. Shared edits apply to future runs of published workflows, while each run retains its captured instructions through later steps and retries. Include prompt management through MCP, captured content in run inspection, and prompt dependencies in portable workflow bundles.

## 0.1.15

### Patch Changes

- 77cd6f1: Add atomic node, route, and settings edits through MCP and the shared API, with stale-draft protection and rollback. Add read-only draft preflight with structured save errors, publication blockers, and conservative contract and binding diagnostics.
- 92f6b29: Route forward edges between top-level workflow cards through column gaps, with separate channels and detours around obstructing rows. Preserve usable gaps when wide cards on other rows overlap the route's horizontal range. Loops choose the side of the graph with less loop traffic. Routing applies in the editor and run inspection and follows Tidy or manual drags without changing the definition.
- 57121de: Add polling Waits: a Wait node can run a Script or Fetch check on an interval until the check output at a path equals a value, then continue with the check output merged into its input. The slow work stays outside the node, so a restart only repeats the check. An optional deadline routes the original input through a Timeout branch. Run inspection shows the next check time and the latest check result; one execution counts once against the step limit.
- 63fcf08: Add compact run briefings, targeted input/output reads, and cancellable change waits through MCP and the shared API. Briefings distinguish claimed work, timers, Batch progress, and independent detached runs. Sequence cursors recover explicitly after restart. Database schema 3 adds transactional revision tracking with a pre-upgrade backup while preserving existing workflow and run records.
- 4ca6bfc: Add ELK as an alternative layout for Tidy, with ordered branch handles and nested Batch layouts. The Tidy button runs the last chosen layout in one click; a gear beneath it selects and remembers the mode across workflows and browser sessions. ELK loads on first use, changes only node positions, and supports one-step undo. Pending layouts are discarded when the draft changes or the editor switches away from the canvas.

## 0.1.14

### Patch Changes

- 4c8f6bd: Hovering a node or selecting exactly one highlights its connected edges, neighboring nodes, and port labels and handles while dimming the rest of the canvas. Run inspection highlights on hover, and a selected edge takes priority. Condition True and False edges now use the neutral color; Agent Timeout edges remain amber until selected.
- 9e3a73d: Bring a selected edge to the front of the workflow editor. The selected edge draws above nodes with a thicker accent stroke, its source and target nodes are outlined, and the rest of the graph dims until the selection clears.
- 5ff40d8: Route backward edges through separate lanes below the cards between their endpoints. Vertical segments use the available space beside the endpoint cards, and corners are rounded. Forward edges keep their curves. The editor and run inspector use the same routes.
- f5246e3: Pan the workflow editor by dragging with the middle mouse button. Left-button drag still selects nodes, and Space + drag still pans. The run inspector accepts the middle button too.
- efa6dfb: Show a review of draft changes against the latest published workflow version before publishing in the editor.

## 0.1.13

### Patch Changes

- f3954b6: Suggest input fields while editing Fetch URL templates.

## 0.1.12

### Patch Changes

- 243be39: Suggest input fields and match-value types in node settings from declared and upstream contracts, with an explicit action to use an inferred shape for validation. Switch and Condition match values use type-specific controls and offer free-text suggestions for declared choices. Fetch fixed body fields gain typed value controls, and Wait timestamp suggestions favor text fields.

## 0.1.11

### Patch Changes

- db21e81: Make Condition comparisons editable as typed values, Agent tool and skill requirements editable as tags, and Script and Fetch timeouts editable with time units. Clarify Batch list selection and concurrency controls without changing workflow definitions.

## 0.1.10

### Patch Changes

- d9f851a: Add Start and continue to Workflow nodes. Dispatch a pinned workflow and immediately return its run ID, workflow ID, and version, while preserving Wait for result as the default. Independent runs survive parent completion or cancellation, can be retried directly, and remain visible in Runs with links to their launching execution. Include durable dispatch, Batch support, and CLI and MCP lifecycle guidance.

## 0.1.9

### Patch Changes

- e8d817a: Add Switch nodes with ordered JSON equality cases and named output ports. Configure cases with typed match values and named branches in the visual editor or through CLI and MCP workflow definitions, use input bindings and Batch item paths, and inspect the selected route in run history.

  Tidy accounts for output handle positions to reduce avoidable crossings between branches, including Switch, Condition, and timed Agent routes.

  Add brief node descriptions to creation and settings dialogs.

- 72d0545: Let Switch nodes fail on unmatched values without requiring a fallback branch. New nodes default to failing with an error that identifies the unmatched value and input field. Settings offer an optional fallback branch and preserve existing fallback behavior, with a connection-removal warning before disabling it.

## 0.1.8

### Patch Changes

- 9ed89b0: Document Batch output shapes for both failure policies, including failed and cancelled item records.
- 57f05c6: Add node input bindings that read an earlier node's latest completed output in the same run, including workflow loops and isolated Batch items.
- 63a75d3: Group input source selection and expected format in one Input section. Default to Previous step output, with Choose fields for named input fields, scoped node selection, and Advanced JSON. Canvas source labels select and focus referenced nodes.
- 79db9ba: Clarify that workflow-level loops are supported within the step limit, while Batch item paths must be acyclic.

## 0.1.7

### Patch Changes

- dab9cf9: Fix claim renewal shortening long leases when the duration is omitted. CLI `renew` now accepts options JSON with `leaseSeconds`. Omitted renewals across CLI, HTTP, and MCP reuse the original claim duration, including after restart. Older stored claims without a saved duration fall back to 300 seconds. Compatibility: callers that relied on every omitted renewal resetting to 300 seconds must now request that duration explicitly. Explicit overrides apply only to that renewal.

  Add `workflowId`, optional `parentRunId`, `rootRunId`, and `rootWorkflowId` to compact work discovery, and root IDs to run summaries. Dispatchers can route nested assignments by their outermost workflow without fetching execution history. Existing databases need no rewrite.

## 0.1.6

### Patch Changes

- 20dd543: Expose workflow schemas and JSON value types through MCP, add compact assignment discovery and filtered run summaries, and provide original-input bindings for later steps. Add portable workflow bundles with transactional import, preserved IDs and version pins, and explicit draft-conflict handling. Expose archive, restore, and guarded deletion through CLI and MCP, clarify context policies, and improve startup conflict diagnostics. Database schema 2 adds run lookup indexes with a pre-upgrade backup.
- 7fbba4b: Add a menu to each child workflow card so you can delete the child without opening its editor. The existing confirmation and reference checks still apply.

## 0.1.5

### Patch Changes

- be64799: Allow each Batch to configure Maximum items from 1 through 10,000, retaining 200 when unset. Larger backlogs can run with the existing concurrency and independent step budgets. Oversized-input errors report the actual count and configured limit before any item work starts.
- 803917a: Add Wait nodes with durable duration or timestamp deadlines and optional unclaimed Agent timeouts that route original input through a Timeout branch. Configure durations in the editor and inspect deadlines and timeout outcomes in runs. Clarify independent Batch step budgets and report completed item counts when a Batch fails.

## 0.1.4

### Patch Changes

- d64f7a8: Add automatic database migrations with SQLite backups before schema upgrades. Stop startup on backup or migration failures and reject unsupported newer database schemas. Document upgrades and restoring backups. Existing child workflow records need no conversion.
- 7cc28fc: Add `interlock publish <id> --cascade` and the MCP `publish_workflow` cascade option to advance shared workflow references and republish transitive dependents atomically. Existing runs and published versions keep their pins. Unpublished dependent definition edits and dependency cycles block the cascade.
- bccf4a8: Add owned child workflows that stay out of the main library. Create and browse helpers in the Child workflows tab, open them from Workflow nodes, and explicitly select published child versions in the parent. Support owner-scoped creation and listing through MCP and the CLI. Parent cloning, export, and deletion with children remain unavailable pending lifecycle support.

  Align editor defaults with option order, show short choices as segmented controls and longer choices as radio groups, and list published versions newest-first. Give workflow section tabs more space above their hover backgrounds.

## 0.1.3

### Patch Changes

- b3e1bcd: Make the entire workflow card a link to its editor, except for the actions menu. Support keyboard navigation and opening workflows in a new tab.
- b3e1bcd: Add Editor and Runs navigation within each workflow, with filtered run history and links back from run inspection. Move workflow settings and deletion into the menu beside Run. Add Save and Discard actions beneath the raw editor and retain raw edits across section changes and failed saves.

## 0.1.2

### Patch Changes

- 587408c: Hold Z and drag from empty workflow canvas space to zoom to a rectangular area. Show a zoom cursor, rectangle, and footer hint. Escape or releasing Z cancels the gesture; text editing and Undo shortcuts keep their existing behavior.
- 587408c: Use design tool controls in the workflow editor: scroll to pan and drag the canvas to select multiple nodes.

  Show the regular arrow cursor over empty canvas when selecting nodes.

  Hold Command or Control to zoom by scrolling while keeping the arrow cursor.

  Hide node pencil buttons while multiple nodes are selected. Batch settings remain available.

- 587408c: Add Undo and Redo buttons and Ctrl/Command+Z and Ctrl/Command+Shift+Z shortcuts to the workflow editor. Keep up to 50 actions per editing session, including group moves, Batch deletion, settings changes, and applied raw edits. Saving preserves history; leaving the editor or loading an external draft clears it.
- 587408c: Distinguish node roles with teal Agent icons and Workflow icons matching Exit. Keep Script, Fetch, Condition, and Batch icons blue, card headings gray, and preserve card backgrounds and execution status colors.

  Color Condition output handles and edges green for True and red for False. Keep the handle labels and remove redundant edge labels.

- ee2f5c1: Add bookmarkable workflow and run URLs that restore the selected page on reload, preserve the selected Runs tab, and support browser Back and Forward with unsaved-edit protection.

  Rename Activity to Runs throughout the UI to match the run URLs and domain terminology.

- 587408c: Remove the Delete button from the workflow editor. Workflows can still be deleted from the workflow list.
- 587408c: Fix overlapping new nodes by using their rendered dimensions for placement and making room when Batch contents grow. Add an undoable Tidy action that arranges the workflow and nested Batch contents from left to right, then fits the result into view. Place Tidy below Fit View in the canvas controls.

## 0.1.1

### Patch Changes

- 15eff04: Replace the seeded crypto example workflows with two lighthearted ones that showcase every node type: **Size up a Pokémon** fetches live data from PokéAPI, computes a stat sheet with a JavaScript script, and branches on a condition into an agent-written mascot pitch; **Build a team roster** batches that workflow across candidate Pokémon and synthesizes a picked team.
- 24f10e9: Seed the example workflows only once per database. Previously the examples were re-seeded on every start whenever the library was empty, so permanently deleting them brought them back on the next start.

## 0.1.0

### Minor Changes

- 9f800af: Serve MCP over HTTP from the running Interlock server. Connect agents using a stable local URL that survives upgrades with global or npx startup. Keep stdio available as a fallback.

## 0.0.3

### Patch Changes

- 52f345e: Replace Map with Batch, keeping repeated steps visible together on the workflow canvas. Batch supports concurrent item execution, ordered results, failure policies, and retries that preserve successful items. **Breaking change:** Map definitions are no longer supported. Recreate repeated steps with Batch; use a Workflow child to repeat an existing workflow.

  - Add Fetch nodes for HTTP requests, with input bindings, JSON bodies, request previews, and response inspection.
  - Add Activity with Active and History tabs. Show live step states, distinguish waiting Agent assignments from claimed work, and inspect individual Batch items without losing the selected step or canvas position.
  - Expose explicit failed-run retry through MCP.
  - Add copyable agent handoff instructions for existing executions, including fresh-session or isolated-subagent guidance and a fallback prompt for the user.
  - Show concise input and output types on node cards and shared workflow contracts on Entry and Exit.
  - Add confirmed permanent workflow deletion, including versions and run history. Active executions and references from other workflows block deletion.

## 0.0.2

### Patch Changes

- dd29120: Refresh clean workflow editors after external edits, preserve unsaved changes with an explicit reload action, and prevent duplicate save or publish requests. Publishing an unchanged draft no longer attempts a stale save.
- dd29120: Show dismissible success notifications for saving and publishing workflows, library changes, and run actions. Publish feedback includes the workflow name and actual version. Errors remain visible until dismissed.
- 570a0ad: Keep the CLI, UI, and MCP server versions synchronized with the published package version.

  Update the documentation for JavaScript scripts, development MCP configuration, and the Changesets release process.
