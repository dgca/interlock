# Connect a harness

## Start Interlock

```sh
npm install -g @type_of/interlock
interlock
```

Or run without a global installation:

```sh
npx -y @type_of/interlock@latest
```

Keep this process running and open [Interlock](http://127.0.0.1:4310). **Connect with MCP**, also available through **Connect an agent** in a run, provides the endpoint URL and client configuration.

An embedded host can hide these connection controls through [UI configuration](embedded-ui.md). Copyable run instructions remain available. If the engine has a configured `publicUrl` and the connection details are available, the run instructions include its MCP endpoint.

Use Streamable HTTP at `http://127.0.0.1:4310/mcp`. The UI, engine, and MCP tools run in the same process and package version. After upgrading, restart Interlock at the same address and reconnect your client if needed. Keep the existing URL configuration; no separate bridge installation is needed.

For a custom address or port, copy the URL from the connection dialog. HTTP snippets use the configured `publicUrl` when set; in hosted mode, **Connect with MCP** displays a token placeholder instead of embedding the secret in the page and omits local stdio configuration. Legacy stdio uses the internal URL in local mode. See [Self-hosting](hosting.md) for container and TLS reverse proxy setup.

## API token

After a [Mac library change](installation.md#change-the-mac-data-location), check **Settings → Diagnostics** for the running engine's token path. A separate CLI or stdio process does not read Mac preferences. Set its `INTERLOCK_DATA_DIR` to the selected directory to read `keys/api-token`, or remove that setting to return to the split default layout. Check for a stale `INTERLOCK_API_TOKEN`, which overrides file lookup. Refresh saved harness connections after starting empty or opening another library. MCP can report paths with `doctor`. Choosing a folder, restarting and cleaning originals require the local operator.

Interlock creates a per-install API token on startup with mode `0600`. With `INTERLOCK_DATA_DIR` set, the token lives at `<data-dir>/keys/api-token`, even if you override the encryption key path. Otherwise the token lives in `~/Library/Application Support/Interlock/keys/` on macOS or `$XDG_CONFIG_HOME/interlock/keys/` on Linux. The Linux fallback is `~/.config/interlock/keys/`. If you set `INTERLOCK_SECRET_KEY_FILE` without a data directory, the token lives beside that key. Run `interlock doctor` to see the path used by the running engine.

First-party clients send the token as `Authorization: Bearer <token>`. In local mode, the UI receives it with the page, and HTTP configuration copied from **Connect with MCP** includes the header. In hosted mode, the browser signs in at `/auth/sign-in` using an `HttpOnly` session cookie (never embedding the token in HTML, URLs, `localStorage`, or startup links), and **Connect with MCP** renders HTTP snippets with `publicUrl` and a `<token>` placeholder that you replace with your API token.

The `interlock` CLI and `interlock mcp` stdio bridge read `INTERLOCK_API_TOKEN` when set—pair it with `INTERLOCK_URL` to connect to a remote engine without a local `api-token` file (empty values are rejected rather than falling back). When `INTERLOCK_API_TOKEN` is unset, they read the local `api-token` file, so local stdio configuration carries no token. Custom harness launchers inherit the server environment, so an `interlock mcp` bridge they start reads the same file.

The token is optional by default for a loopback listener with no non-loopback public hostname. Set `requireToken` in the [operator config](cli.md#operator-config-file) or start with `INTERLOCK_REQUIRE_TOKEN=1` to reject requests without it on `/api`, `/trpc`, `/mcp` and `/events` with HTTP 401. A non-loopback listener or public hostname always requires the token. When the token is required:

- In local mode, startup prints a UI link that carries the token. Open it once per browser; the page keeps the token for later visits at that address. In hosted mode, open the advertised URL and sign in with the token from `api-token`.
- Copy HTTP configuration again from **Connect with MCP** for clients configured without the header (and fill in your token when using a hosted engine's placeholder snippet).
- For local CLI and stdio bridge use, give them the engine's `INTERLOCK_DATA_DIR` (or `INTERLOCK_SECRET_KEY_FILE` / `XDG_CONFIG_HOME` for legacy locations; **Connect with MCP** includes the configured location in copied stdio snippets). For remote CLI and stdio bridge use, set `INTERLOCK_URL` and `INTERLOCK_API_TOKEN`.

To replace the token, stop Interlock, delete `api-token`, start Interlock again, and copy client configuration again.

## Codex

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.interlock]
url = "http://127.0.0.1:4310/mcp"
http_headers = { Authorization = "Bearer <token>" }
```

If replacing a stdio entry, remove its `command`, `args`, and bridge environment settings. See the [Codex MCP guide](https://developers.openai.com/codex/mcp).

## Claude Code

Run:

```sh
claude mcp add --transport http --scope user interlock http://127.0.0.1:4310/mcp --header 'Authorization: Bearer <token>'
```

Keep `--header` after the URL; it accepts several values.

If an `interlock` entry already exists, remove it with `claude mcp remove --scope user interlock` before adding the HTTP entry. See the [Claude Code MCP guide](https://code.claude.com/docs/en/mcp).

For Claude Desktop, use the [stdio fallback](#stdio-fallback).

## OpenCode

Merge this into `opencode.json`, replacing any existing local Interlock entry:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "interlock": {
      "type": "remote",
      "url": "http://127.0.0.1:4310/mcp",
      "enabled": true,
      "oauth": false,
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

See the [OpenCode MCP guide](https://opencode.ai/docs/mcp-servers/).

## Other clients

Choose **Streamable HTTP**, enter `http://127.0.0.1:4310/mcp`, and send the `Authorization: Bearer <token>` header. No command or arguments are required. The endpoint returns JSON responses; it does not provide a standalone SSE notification stream or retain transport sessions.

Restart or reconnect your harness after changing configuration. Enable Interlock's tools in its approval settings. Interlock does not modify harness configuration for you.

## Choose a tool profile

Choose the smallest profile that covers the task. It limits both the tool definitions and the server instructions a client may send to the model. HTTP and stdio expose the same instructions, tools and resources for a given profile.

| Profile   | Tools                                                                                                                                               | Endpoint             |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `all`     | Every tool. The default, so existing configurations keep the same tools.                                                                            | `/mcp` or `/mcp/all` |
| `execute` | Assignment execution: list, claim, renew, preflight, submit, fail and hold work, tool calls, usage, resources, memory, run reads, change proposals. | `/mcp/execute`       |
| `author`  | Workflows, versions, ownership, change proposals, prompts, variables, presets, triggers, boards and the testbench.                                  | `/mcp/author`        |
| `operate` | Workflow inspection, starting, inspecting, waiting on, pausing, holding, retrying and cancelling runs, resource release, executors and budgets.     | `/mcp/operate`       |

Select a profile with the URL path, such as `http://127.0.0.1:4310/mcp/execute`, or send the header `X-Interlock-Mcp-Profile: execute` to `/mcp`. Unknown profiles are rejected; a path and header that disagree are rejected. For the stdio bridge, use `interlock mcp --profile execute` or set `INTERLOCK_MCP_PROFILE`. Connect more than one profile under different names when an agent needs tools from several. A tool outside the connected profile is not found, and the profile's server instructions, tool descriptions and schemas omit guidance and values that name one. When a compact mutation would suggest a `nextCall` tool outside the profile, it suggests `get_run_briefing` for the same run instead. A profile without `claim_work` reports `next: wait_for_worker` with a `wait_for_run_change` call where other profiles report `claim_work`.

Sessions launched by a custom harness in launcher mode receive the `execute` endpoint as `$INTERLOCK_MCP_URL` and the launch payload's `mcpUrl`. When the server requires the [API token](#api-token), they also receive it as `$INTERLOCK_API_TOKEN`. See [custom harnesses](managed-executors.md#custom-harnesses).

## Install workflow skills

Run this from the project where your agent works.

```sh
npx skills add dgca/interlock \
  --skill interlock-migrate-workflows \
  --skill interlock-compare-workflows
```

The command installs for the current project. Add `-g` to install for all your projects. To select a harness, pass `--agent` with its name, such as `--agent claude-code`.

- [`interlock-migrate-workflows`](../skill/interlock-migrate-workflows/) audits older workflows and guides draft changes with regression checks.
- [`interlock-compare-workflows`](../skill/interlock-compare-workflows/) compares published versions or saved prompt revisions on the same cases and can guide artifact evaluation.

With Interlock connected, ask the agent to use the skill by name. Your harness loads the skill. An Interlock Agent node's `skills` field declares a required executor capability.

### Install manually

Copy each skill folder into a skill directory your harness scans. Keep the `references/` directory with `SKILL.md`. To match an installed Interlock release, copy from `skill/` in that release's npm package.

## Stdio fallback

Existing stdio configurations remain supported. Select **Legacy stdio** under **Transport** in the connection dialog for client-specific snippets. For globally installed copies, the command is `interlock` with arguments `["mcp"]`. The harness launches this bridge, which connects to the running engine.

For Claude Desktop, merge this into its MCP configuration:

```json
{
  "mcpServers": {
    "interlock": { "command": "interlock", "args": ["mcp"] }
  }
}
```

If your client cannot find the global command, select **Use absolute paths** in the dialog. For a server launched through npx, this fallback points to its cached installation. Regenerate stdio configuration when those paths change. Prefer HTTP for clients that support it.

Add `--profile` and a [profile name](#choose-a-tool-profile) to the arguments, such as `["mcp", "--profile", "execute"]`, to serve fewer tools. Set the bridge environment variable `INTERLOCK_URL` when using another port or remote engine. This value is the engine address, such as `http://127.0.0.1:4400`, without `/mcp`. The connection dialog includes the correct environment settings. The bridge reads `INTERLOCK_API_TOKEN` when set (for remote engines without a local token file) and otherwise reads the [API token](#api-token) from disk.

## Development configuration

A server started with `pnpm dev` or `pnpm start` exposes the same `/mcp` endpoint. Use its engine port, normally 4310, rather than the Vite UI port 5173. HTTP configuration has no checkout or Node paths.

The development stdio fallback uses absolute paths to the current Node installation, TypeScript loader, and checkout. Regenerate that fallback if you move the checkout or change Node installations.

## Automatic execution

To have Interlock launch installed Claude Code, Codex, or Pi itself, set its defaults in **Settings → Harnesses**, enable it, then select the harness or an Agent preset in **Execution → Executor**. This is separate from connecting your existing chat through MCP. Recognized early model refusals wait for a human replacement through `manage_executors` action `retry_model`; they do not automatically select another model. See [managed Agent execution](managed-executors.md).

## Complete a run

Ask the harness to find a workflow by name or description with `list_workflows`. If several workflows match, identify the intended one. Call `get_workflow` with `{"id":"WORKFLOW_ID","view":"contract"}` for the [published input contract](agent-workflows.md#inspect-a-workflow-with-mcp). Pass the returned `workflowId` and `version` to `start_run` with input matching `inputSchema`.

Fresh libraries start empty. Explicitly add [SDLC workflow](sdlc-workflow-v2.md) through the starter picker, CLI or MCP before using it. It requires a coding agent with Git and repository access, plus a fresh session or isolated subagent for final review. Connected-agent execution requires the caller to provide the fresh reviewer. A configured managed profile can launch it. Existing libraries retain their workflows when upgraded.

With the workflow selected, ask it to complete the run through Interlock:

```text
Start Interlock workflow WORKFLOW_ID with the supplied input. The response defaults to summary.
Use nextWork for available assignments, or list_work with fields: "summary" for the root run and its descendants.
Claim assignments with your actual capabilities. For context.continuityGroup, resume continuity.session and declare session:{executorId,sessionId}. Choose a session if unbound; replace an unavailable session through handoff_context_group with a reason and checkpoint reference after its active claim ends. Groups are local to each assignment run.
Perform each assignment using its composed prompt, input, and context policy. Saved prompts are captured for the run; do not reload newer library content to replace assignment instructions. Submit results and use the returned runId and cursor for continuation. nextCall suggests a read-only call; null means choose work and claim with your actual identity and capabilities.
Submit JSON matching its output schema.
Use get_run_briefing to resume and distinguish blockers when no work is available.
Use get_run_result for selected data and final outputs (`field:"result"` with executionId reads a raw node result before output mapping), and wait_for_run_change with the briefing cursor. The final output can differ from your last submission.
Use get_run for full inspection of the existing run. Do not start another run to inspect it.
For a long timer wait, report the deadline and resume this same run later.
Do not poll continuously or submit a made-up result to end a wait.
If next is continue_as_new, follow nextCall into the successor and continue the same chain. Otherwise continue until the root run completes, fails, or is cancelled.
```

Starting a run with connected-agent execution does not launch an agent. When assignments are available, the run inspector shows **Waiting for an agent**, including work inside Batches and nested workflows. Use **Copy instructions for agent** and paste the instructions into your connected agent conversation. The instructions use the existing run ID and stay available as you inspect other steps. **Copy assignment JSON** in **Step data** copies only the selected assignment, without a claim token. **Connect an agent** opens the connection configuration; connecting alone does not pick up assignments.

For large results, send `preflight_result` and `submit_result` individually. Each request can use up to 16 MiB including its envelope. Keep larger artifacts outside the response when the output contract permits a reference.

`start_run`, `submit_result`, `retry_run`, `cancel_run`, and `fail_work` return compact summaries by default, including a suggested read-only `nextCall`. `list_work` defaults to summaries, and `claim_work` supplies the complete assignment. Request `detail: "full"` on those mutations or `fields: "full"` on work discovery for full payloads. See [MCP response defaults in 0.2](upgrading.md#mcp-response-defaults-in-02) when upgrading from 0.1. Submission and failure return the owning lifecycle as `runId` and the assignment's immediate run as `workRunId`; ordinary child completion can unlock parent or sibling work. Pair the returned `runId` with its `cursor` for waits. See [compact mutation fields and limits](agent-workflows.md#continue-with-compact-mutation-responses). `list_work` includes descendants of the requested run, including Agent assignments in Batch item paths and Parallel branches. Inspect a Batch item through `batchNodeId` or a Parallel branch through `parallelBranch` and `parentExecutionId`. A claim returns its token and expiry. Keep the token for `submit_result`, `renew_claim`, or `fail_work`. Use `get_run_briefing` to distinguish completion, claimed work, scripts, Fetch requests, timers, and independent detached lifecycles. Read one input/output path with `get_run_result`; retain `get_run` for full inspection.

If execution will exceed the lease, call `renew_claim` before it expires. Claims accept integer `leaseSeconds` from 10 through 3600. An explicit override wins, otherwise the published Agent node setting applies, otherwise the duration is 300 seconds. An omitted renewal duration reuses `claimLeaseSeconds`, or 300 seconds when that field is absent. An explicit override affects only that renewal and can shorten the lease. See [claim renewal](agent-workflows.md#renew-claims) for CLI examples. If a submission loses its response, submit the identical result again using the same token. Expiry records `work.lease_expired` and consumes the separate `maxLeaseExpiries` budget when configured, otherwise the combined `maxAttempts` budget. If a claim has expired, inspect the run and discover available work again. Recognized expired-token errors explain whether the assignment is available, reclaimed, terminal, or exhausted. Reclaim available work with a new token; preserve saved work and check external side effects before repeating it. Do not submit through another worker's claim.

A fresh-context assignment includes `executionInstructions` for a fresh session or an isolated subagent without inherited conversation history. If the caller cannot provide isolation, these instructions require it to leave the assignment unclaimed and give the user a ready-to-paste prompt containing the existing run and assignment IDs. The prompt resumes the existing run instead of starting another one. For connected-agent claims, Interlock does not create sessions or verify isolation. Managed execution creates independent sessions for fresh assignments. Do not declare `freshContext: true` merely because the assignment has a focused prompt. Declare required tools and skills only when the executor can actually use them.

Detached Workflow nodes can leave independent work active after the requested parent finishes. Inspect and report those run IDs; continue their assignments by their own run IDs. Global discovery still returns their work. Fresh-session instructions target the nearest detached run, while root identity fields retain the original ancestry. Ordinary `cancel_run` leaves detached work running. To stop the selected tree, preview with `preview_run_cancellation`, then use `cancel_run_tree` with an explicit reason and `includeDetached: true` when independent descendants must stop. Cancellation invalidates claims but preserves uncertain ownership until actual stop confirmation. See [tree cancellation](workflow-execution.md#cancel-a-run-tree).

## Redeliver task starts safely

Use optional `start_run.requestId` for a stable task-attempt delivery key. Identical redelivery returns the original run read-only across restart or later publication; conflicting reuse and removed history reject. Optional `externalTask:{system,id,url?}` supplies bounded non-secret correlation for `list_runs`, inspection and briefings. It does not reserve the task or update its board. A deliberate new attempt uses a new key. Follow [idempotent run starts](idempotent-run-starts.md) for equality, retention and CLI behavior.

## Coordinate shared resources

Agent `resources` declare exclusive names resolved from value bindings. Claiming reserves all names atomically; conflicting work is excluded from discovery and shown in briefing `resourceBlocked`. Stop using resources and stop subprocesses before success or cooperative failure. Expiry, cancellation and holds can retain uncertain ownership; follow `next:inspect_resources`, stop the exact old attempt, and use `manage_work_resources` for explicit release. Renewal alone never releases ownership. See [scope and recovery](work-resources.md).

## Manage run budgets

Optional [run budgets](run-budgets.md) stop new Agent claims when limits are reached. Use `get_run_budget` to inspect policy and usage, and `set_run_budget` for an authorized adjustment. `next:adjust_budget` and budget blockers identify recoverable gates; already claimed work can finish. Keep detached scope and incomplete-report policy explicit.

## Arrange authored drafts

When authoring a new workflow or changing its graph, you can request `layout: "tidy"` on create/update/edit to save an arranged draft. It uses the editor's Dagre layout. Omit it to retain positions on text-only edits; update/edit still require the current draft revision. See [authoring layout](authoring-layout.md).

## Report usage

Agent assignments may include an advisory `context.tier`: `max`, `balanced`, or `fast`. Discovery exposes it before claiming. Map it to your available models while preserving required continuity and fresh isolation. Optional claim `modelSelection` records your declared tier, provider, and model independently of measured usage. See [model tiers](model-tiers.md) for the contract and current-conversation behavior.

Executors that have measured usage can call `report_usage` with the claim's work ID, attempt number, token, and a cumulative snapshot. A measuring orchestrator can instead set `source:"observer"` and omit the token after the specific attempt has a recorded end. Observer snapshots take precedence in totals and budgets; each source has independent cumulative sequences. Attribute usage to the attempt, rather than reusing shared session totals. Reporting is optional and does not renew the lease. `get_run_usage` reads bounded totals and attribution. Keep missing figures unknown; do not estimate account usage from workflow outputs. See [usage reporting](usage-reporting.md) for reporting after an attempt ends and for CLI examples.

## Author definitions through MCP

Use `create_workflow` with a definition containing flat `nodes` and `edges` arrays. `update_workflow` accepts that definition as `draft`, together with the current `draftRevision` from `get_workflow`. Pass the definition itself, not an exported workflow record. Incomplete drafts can be saved; `publish_workflow` validates the complete graph. Set `cascade: true` to advance and republish transitive dependents, including archived workflows. Unpublished dependent definition edits, dependency cycles, or validation failures reject the entire cascade. Existing runs retain their published pins. See [cascade publication](reuse-work.md#publish-a-shared-workflow-and-its-dependents) for scope and draft behavior.

Use `kind: "batch"` for repeated work. Give each direct child a `batchId` matching its owner. The Batch has an `item` source port into the group and a `complete` source port into the continuation. Return every item branch to its owner with `targetHandle: "end"`. There is no nested body definition. Set `maxItems` on the Batch to accept larger lists: it is an integer from 1 through 10,000, defaulting to 200 when absent. For 207 items, `maxItems: 250` and `concurrency: 3` allow the backlog while running three items at once. Oversized input fails before any item dispatch. The item limit is independent of `maxSteps`, and each item has its own step budget. Update the draft and publish a new version to change the limit; older versions and existing runs retain theirs. Set `language: "javascript"` explicitly for JavaScript scripts; omitting it selects Bash. See [workflow definitions and graph scopes](architecture.md#workflow-definitions) and [Fetch configuration](fetch.md).

Use [Parallel](parallel.md#author-through-cli-or-mcp) for different named paths that join together. Author `kind: "parallel"`, ordered `branches: [{id, key}]`, and optional `concurrency`. Add members with `parallelId` and `parallelBranchId`, connect `branch:<id>` starts, and return each path with `targetHandle: "join"`. Continue from `complete`. Optional `joinAfter` and `onBranchFailure` continue after enough branches succeed and cancel the rest. Use `get_run_briefing` to see group counts and branch run references. Retry failed Parallel work through the parent run.

### Author timers

Script, Fetch and waited Workflow nodes can also opt into [failure routing](failure-routes.md) with `onFailure: "route"` and both `default` and `failed` edges. Existing authoring tools expose the same configuration. Recovery receives `{input,error,output}`; failed operations remain visible in a run that may complete successfully. Workflow recovery includes retained child references; cancellation never routes, and handled children cannot be retried independently. A foreground Script can opt into `transientRetry` separately; Fetch and Workflow calls never retry automatically.

Use a `wait` node for a durable pause, or set `unclaimedTimeoutMs` on an Agent and connect both its `default` and `timeout` routes. Both create and update tools describe the same timer fields on their definition parameters. See [timer configuration](timers.md) for bounds, defaults, and examples.

For a person, configure `kind: "input"` with `humanInput` and its `answer` contract. Discover individual requests through `workflow_requests` and use the returned target for reads and answers. See [Answer a workflow request](agent-workflows.md#answer-a-workflow-request).

Use `kind: "input"` when a workflow waits for JSON from an external caller. Its output contract validates the answer. The integration submits and explicitly accepts a revision through `external_input`. See [Wait for an external answer](external-input.md).

Read `get_workflow` before editing. Pass the entire updated definition as `draft` with the current `draftRevision`. Removing `unclaimedTimeoutMs` in JSON does not remove edges automatically; remove its `timeout` edge too. Incomplete routes can be saved, but they block publication. Publish a new version to apply changes to future runs; existing runs keep their original configuration and deadlines.

### Resume a run that is waiting

When `list_work` is empty, use `get_run_briefing` for current blockers, claimed work, active deadlines, and detached lifecycle counts. Use `wait_for_run_change` with its cursor for finite waits, defaulting to 30 seconds and capped at 60 seconds. Restart resets the cursor explicitly and does not mean completion. Read selected values with `get_run_result`, and use `get_run` when full history or execution details are needed. See [continuation fields, bounds, and cancellation](agent-workflows.md#resume-a-run-with-a-briefing).

The server advances timers without a connected agent. For a long delay, report the pending deadline and keep the run ID for later continuation. Avoid continuous polling or a new run. Do not fabricate an agent result to bypass a wait.

Claim an assignment only when ready to perform it. Claiming stops its unclaimed timer, including for manual completion. If the deadline passes before the claim, inspect the existing run and rediscover work. The old assignment may be `timed_out` and its Timeout branch may already be running. Optional Agent `maxExecutionMs` bounds active execution independently of renewal; an unclaimed timeout does not enforce a deadline for a person's answer after claiming.

## Saved prompts

Use `list_prompts` for IDs, names, descriptions, and revisions, then `get_prompt` for content and workflow usage. Optional `history:{offset,limit}` lists retained revision/name metadata, default ten and maximum 25; optional `revision` reads one exact retained revision. These reads do not restore prompts or change the current edit revision. `create_prompt` saves named Markdown instructions. Retry a lost response with the same optional `requestId` and content to recover the saved prompt. `update_prompt` requires the current revision and updates guidance for all future runs, including published workflows. Stale saves fail; active runs and retries retain captured content. `delete_prompt` rejects any draft or published-version reference.

Set Agent `promptIds` to distinct IDs in the desired order, alongside the node `prompt` task text. Each invoked workflow captures independently at startup; Batch items and Parallel branches inherit capture. Full `list_work` and `claim_work` return the composed `prompt` and exact `savedPrompts`. `get_run` includes `promptSnapshots`; compact discovery and briefings omit these bodies. Saved prompts do not grant tools or skills or change the harness system prompt. See [Prompts](prompts.md).

## Workflow memory

When a workflow has [memory](memory.md) turned on, claimed prompts include a Memory section with its live notes. Use `work_memory` with the claim's `workId` and `token` to save a lasting fact (`action:"write"`, `scope` `node` or `workflow`) or to read note history (`action:"read"`, optional `noteId`). Notes usually wait for a person's review before later runs see them.

## MCP tools

| Tools                                                                           | Purpose                                                                                           |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Test-suite and workflow-comparison tools                                        | Save cases and run bounded paired comparisons through the connected executor.                     |
| `list_prompts`, `get_prompt`, `create_prompt`, `update_prompt`, `delete_prompt` | Discover and maintain shared instructions with revision and reference protection.                 |
| `manage_workflow_folders`                                                       | Create, rename or remove local folders and move library workflows.                                |
| `list_workflows`, `get_workflow`                                                | Find workflows and inspect drafts, published input contracts and dependency pins.                 |
| `create_workflow`, `update_workflow`, `publish_workflow`                        | Author a draft and publish an immutable version.                                                  |
| `manage_workflow_draft`                                                         | Clone a workflow or discard saved draft edits by restoring the latest publication.                |
| `start_run`, `get_run`                                                          | Start a published version and inspect its execution and descendants.                              |
| `get_run_briefing`, `get_run_result`, `wait_for_run_change`                     | Resume with bounded snapshots, selected values, and finite scoped change waits.                   |
| `list_work`, `claim_work`                                                       | Discover available assignments and reserve one with declared capabilities.                        |
| `submit_result`, `fail_work`, `renew_claim`                                     | Complete or fail claimed work, or extend its lease.                                               |
| `call_work_tool`                                                                | Run a Script or Fetch step offered in a claimed assignment's `tools`.                             |
| `manage_work_hold`                                                              | Hold/resume one assignment or read its bounded external-blocker history.                          |
| `cancel_run`, `retry_run`                                                       | Cancel unfinished work or explicitly retry a failed run.                                          |
| `preview_run_cancellation`, `cancel_run_tree`                                   | Preview active descendants, then atomically cancel with a reason and explicit detached inclusion. |
| `list_runs`                                                                     | Find bounded run summaries by workflow, status, ancestry, and input.                              |
| `export_workflow`, `import_workflows`                                           | Transfer workflow drafts, dependencies, and published pins in portable bundles.                   |
| `preview_workflow_ownership`, `set_workflow_owner`                              | Preview and move existing workflows while preserving identity and history.                        |
| `delete_workflow`                                                               | Permanently remove an unreferenced workflow and its inactive history.                             |

Use `propose_workflow_change` to suggest a draft edit for a person to review, during a claim with its `workId` and `token` or with a `workflowId`. It is in the `execute` and `author` profiles, and refuses unless the workflow allows agent proposals. Use `read_workflow_proposals` in `author` or `operate` to check the returned `proposalId` or list proposals by workflow, run, or status. People review and decide outside MCP. See [proposed workflow changes](workflow-proposals.md).

Use `read_workflow_boards` and `manage_workflow_boards` to inspect run cards, manage shared board types, scope typed boards and assign workflows to column boards. See [Manage boards through MCP](workflow-boards.md#manage-boards-through-mcp).

`list_work` returns available assignments, excluding claimed, held, resource-blocked and budget-blocked work. An empty list does not mean the execution has completed. A queued start has no assignment until admission; inspect its admission_queue waiting projection and dependency/capacity blockers. Use `get_run_briefing` for its status, claimed assignments, blockers, and detached progress. When given an existing run ID, resume it rather than calling `start_run` again.

`retry_run` retries the failed step of a failed run. Inspect its error first, since Script and Fetch retries can repeat external side effects. Failed Batch retries preserve successful items. Retry a failed parent when an ordinary child belongs to a terminal parent. Failed detached children can be retried directly after their parent ends. A child already handled through a Workflow Failed route cannot be retried independently; inspect the current parent recovery. Completed and cancelled runs cannot be retried. The CLI equivalent is `interlock retry RUN_ID`.

For compact authoring, pass `detail: "summary"` to create/update/publish and `diagnostics: "summary"` to edit. These are explicit options; authoring defaults remain full. For authoring, `get_workflow` supplies the current draftRevision, `edit_workflow` applies small ordered edits atomically, and `validate_workflow` reports read-only save, publication, and contract diagnostics. Full-draft replacement remains available. See [editing policies and diagnostic limits](agent-workflows.md#edit-a-draft-atomically).

Use `list_workflows` with `source:"folders"` for folder IDs and names. Pass `folderId` to list or create workflows in a folder. See [Organize workflows with MCP](agent-workflows.md#organize-workflows-with-mcp) for moves and child release.

Use `preview_workflow_ownership` and `set_workflow_owner` for adoption, reparenting or release with expected-owner protection. Only the proposed owner may reference a child; retained historical foreign callers require explicit version cleanup. Generic updates and forced imports cannot change ownership. MCP `update_workflow` accepts `archived` for archive and restore. `delete_workflow` performs guarded permanent deletion. `list_runs` returns bounded, filtered run summaries, including waiting runs. `list_work` defaults to `fields: "summary"` for compact discovery, including `workflowId`, optional `parentRunId`, `rootRunId`, and `rootWorkflowId` for executor routing. `claim_work` returns full execution details. `export_workflow` and `import_workflows` transfer portable dependency bundles. See [agent workflow operations](agent-workflows.md) for filters, schema guidance, input bindings, import conflicts, and CLI examples.

For bounded recurring Agent work, [continue as new](continue-as-new.md) passes checkpoints through standalone successor runs. Follow `next:continue_as_new` and its suggested successor briefing even when the predecessor completed. Chain budgets and prompt captures persist. `cancel_run` with `scope:"chain"` stops the latest successor from any member; per-run cancellation remains the default.

## Manual claims in the UI

The run view can claim unrestricted current-context assignments for manual completion. Grouped assignments require an external executor session declaration and cannot be claimed manually. Claim credentials stay in page memory, with only the work ID, token, worker ID, attempt, and lease deadline retained. Assignment bodies and credentials are not written to web storage. Startup removes recognizable Interlock claim records left in session storage by earlier versions.

Navigation within Interlock preserves an active claim. Reloading or closing the page loses the token, including when upgrading from a version that saved claims in session storage. Continue in the original page if it is still open. Otherwise, wait until the lease expires and reclaim only if the assignment becomes available. Expiry consumes the separate lease-expiry budget when configured, otherwise the combined attempt budget; exhausting either applicable budget fails the run. Inspect a failed run before explicitly retrying it.

Renew before the lease ends. The UI removes credentials at expiry, after successful submission, or when it observes that the assignment ended or changed owners or attempts. Expiry cleanup also runs while another view is open. Invalid results and transient request failures retain an unexpired claim for correction or retry. This page-memory behavior applies to the manual UI; MCP and CLI executors continue to manage their own tokens.

## Diagnose a connection

Check the service first:

```sh
curl http://127.0.0.1:4310/health
interlock workflows
```

If both succeed but the harness cannot execute Interlock tools, check its endpoint URL, transport, and tool approval settings. HTTP clients must use `/mcp` with Streamable HTTP. Opening that URL in a browser sends GET and returns 405; use an MCP client to initialize and call tools.

For stdio, inspect the bridge startup settings. The adapter prints protocol messages to stdout and diagnostics to stderr. Do not wrap its command in a script that prints startup banners to stdout.

From a source checkout, the automated MCP transport test runs without a model:

```sh
pnpm test
```

Transport tests cover HTTP and stdio initialization, tool discovery, work discovery, claims, results, Batch retries, continuation snapshots, targeted reads, and finite waits. They verify cleanup on actual HTTP abort/disconnect and stdio request cancellation. HTTP checks also cover malformed requests, protocol headers, concurrent clients, and local-access restrictions. The package check, `pnpm build && pnpm test:package`, exercises global and npx startup from a local tarball, then submits a persisted claim after a restart using the same HTTP endpoint.

The optional `scripts/codex-smoke.ts` check invokes the installed Codex CLI with a real account and a local text task. It creates a workflow in the running engine and consumes model usage. Its result depends on the client's authentication and tool approval settings; it is separate from the automated transport tests.

Use the [workflow testbench](workflow-testbench.md) for MCP-first saved cases and paired live comparisons. The existing claim/submit loop performs Agent work, optionally driven by an enabled managed profile selected in the published workflow. The testbench does not choose an executor override. Optional side configurations select complete transitive prompt revisions and record non-secret executor/environment requests. Read those requests before choosing an external executor; Interlock does not enforce them. Reports distinguish requests, claim declarations, reported models, and unknown or mismatched conditions. Reports preserve execution/check/quality distinctions and identify independent detached work. They also provide [comparison measurements](workflow-testbench.md#compare-measurements) for both sides and paired cases, with frozen timing/cohorts, late-receipt usage and explicit evaluation gaps.

## Resume grouped Agent sessions

When an assignment declares `context.continuityGroup`, use its `continuity.session` to route it to the expected harness session. Include `{executorId, sessionId}` as `session` in the claim. The first claim binds an unbound group. Later claims reject another identity until an explicit handoff records a reason and checkpoint reference. Use `get_context_group` to inspect history and `handoff_context_group` to replace an unavailable session after its active claim ends. The harness must restore the checkpoint; Interlock does not read it.

Groups are local to the assignment's run, including when work is discovered from a parent briefing. Child workflows, Batch items, and Parallel branches have independent bindings. Fresh reviewers stay outside the author group. These checks enforce declarations, not actual session creation or isolation. See [context continuity](context-continuity.md) for examples and recovery rules.

## Custom harness launchers and claim tickets

When an assignment is dispatched through a managed custom harness in Delegated Launcher mode (`mode: "launcher"`), Interlock executes the configured launch command or HTTP endpoint, or queues the launch for a [pull client](managed-executors.md#pull-transport-for-launchers-interlock-cannot-call), and generates an ephemeral `claimTicket`. The launched external agent session must present this one-time ticket in `claimTicket` when calling `claim_work(workId, claimTicket, ...)`. Any claimant without the ticket is rejected, preventing race conditions or unauthorized external workers from taking the delegated assignment. See [custom harnesses](managed-executors.md#custom-harnesses).

Agent executors can [check candidate results before submission](result-preflight.md) without renewing claims or advancing runs. Submission rechecks live state and returns bounded correction diagnostics when a result is rejected.

[Assignment size diagnostics](assignment-size.md) show UTF-8 byte contributions and advisory warnings before claims. Agent previews accept sample inputs and upstream outputs, with unresolved values marked unknown. Payload values are omitted from reports.

Use `workflow_simulation` for [fixture-only contract and route checks](workflow-simulation.md). Save ordered fixtures with `save_test_suite`, start one pinned version and case revision, then poll its report. No executor is launched or required. Live comparisons ignore fixtures and still execute real work.

Full assignments may include resultRules. Satisfy these checks against captured input; preflight and submission return bounded rule diagnostics without accepting invalid results. See [result checks](result-preflight.md#check-results-against-assignment-input).

Use [external holds](work-holds.md) for a recoverable provider or infrastructure blocker. Stop external activity cooperatively, declare the checkpoint, and resume with a fresh claim. Interlock does not suspend the executor process.

## Execute managed local Git trials

Optional comparison `trialSetup` gates work on an independent checkout. Compact assignments identify `trialEnvironmentId`; full assignments and claims supply `trialEnvironment` separately from unchanged task input. Claim only with actual `interlock-local-trials` capability: scoped local tools and prevention of external writes. Generic unrestricted coding tools do not satisfy this policy. Native Scripts use the prepared cwd and clean environment; Fetch rejects. Lease expiry cancels the sample rather than redispatching into uncertain state. Stop uncertain workers before confirming `quiescent:true` cleanup. Follow the [local Git trial recipe](local-git-trials.md) for limits, retained artifacts, restart and cancellation recovery. No sandbox or executor is launched by this setting.

## Run a bounded improvement experiment

The optional [improvement starter](workflow-improvement.md) uses a separate experimental workflow, captured tuning and acceptance cases, one fresh prompt proposer and a pinned owned evaluator. Configure the external worker to use the captured provider/model for trial and grading assignments, preserve fresh-context requirements, declare actual model selections and report measured usage. Missing or mismatched model/cost evidence prevents a promotion proposal. Coordinator tree budgets do not cover independent comparison roots; captured per-sample tree budgets install before those Agent claims. Resume existing IDs after interruption and keep external task status/decisions in your existing channels. The starter returns a proposal and never changes production automatically.

## Choose a bundled starter

Use `list_workflows` with `source:"starters"` for bounded names, purposes, requirements and known existing copies. It creates nothing and returns no definitions. Import a choice with `import_workflows`, supplying `starterId` and a stable `requestId`. New copies are published without running; existing known copies are returned unchanged. `copy:true` deliberately adds another copy. Reuse the same key after an uncertain response; conflicting reuse or deleted results reject. Bundle replacement flags apply only to portable bundles. See [starter workflows](starter-workflows.md).

Direct managed selections resolve model and effort from the Agent override, applicable workflow defaults, then the local harness. Omission inherits; effort null explicitly uses native defaults. Discover supported effort levels with `manage_executors` action `models`. Unsupported explicit effort leaves work unclaimed. Connected-agent claims retain advisory tiers and native model settings; managed overrides do not control them. See [managed model selection](managed-executors.md#choose-a-model).

## Reference workflow variables

Use `read_variables` to discover safe metadata and `manage_variables` for explicit
revision-protected management. Prefer browser entry or `interlock variables manage
... --value-stdin` for credentials. Sending a value through an agent exposes it to
that agent and transport. Secret values cannot be read back.

Only Fetch headers and Script environment entries, including polling checks,
receive selected values. They are never implicit Agent context or harness profile
configuration. Runs retain protected revision references; Batch and chains inherit,
children capture independently, and comparisons pin before queueing. Missing or
unavailable values fail safely. See [workflow variables](variables.md).

## Locate run files

Use `get_run` or full `list_work` results to read `runFolder`. Check the assignment’s own run ID, including for child work. Claim and renewal also report availability. A missing field can indicate an older run. An `engine-host` path describes the server filesystem. Discovery neither claims the work nor grants filesystem access. See [Shared run folders](hosting.md#shared-run-folders) for runner-local translation.
