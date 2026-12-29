# Author and operate workflows

## Project run stages and waiting

Nodes can set optional `stage` text, trimmed to 1–200 characters. Use the node editor's Stage field or the same field in definitions and `edit_workflow` node updates. This changes reporting, not routing.

All run summaries, full run/descendant inspection, briefings, compact start/submission responses, and new event snapshots expose `stage`, `waiting`, and `actor`. Stage is the deepest active label across waited children, Batch items, and Parallel branches; detached children stay independent. Equal depths use latest execution start, then ascending run/node IDs. An unlabeled child falls back to its labeled active ancestor. Terminal runs return null stage and waiting, and engine actor.

`waiting` is null during execution, or `{kind, detail, since}`. Detail identifies the run, node, execution, and assignment when present. `since` uses a persisted execution, assignment, hold or budget timestamp; reads and restart do not reset it. Resource waits use assignment creation as their available persisted anchor.

| Kind             | Current meaning                                                       | Actor                                     |
| ---------------- | --------------------------------------------------------------------- | ----------------------------------------- |
| `claim_queue`    | Connected Agent available                                             | agent                                     |
| `managed_launch` | Managed assignment awaiting dispatch                                  | engine                                    |
| `human_request`  | Managed permission, question, configuration, model choice or recovery | person                                    |
| `input_node`     | External submission or acceptance required                            | agent                                     |
| `hold`           | Assignment or external-input acceptance held                          | person                                    |
| `budget`         | New claim blocked by budget                                           | person                                    |
| `resource`       | Shared resource occupied                                              | engine, or person for uncertain ownership |
| `timer`          | Wait deadline pending                                                 | engine                                    |
| `poll`           | Polling Wait pending                                                  | engine                                    |

Person applies only when every active waited leaf requires intervention. In-flight work with no waiting reason takes precedence. The remaining order is agent, engine, then person, with the same tiebreakers as stage. External input uses agent because an integration can submit and accept automatically. Read briefing blocker lists to see branches omitted by the single waiting choice. Claimed connected work uses agent with null waiting; native execution uses engine.

Polling detail includes deadlines and `lastCheck` with count, at, optional error capped at 500 characters, and optional JSON output text capped at 512 characters. `truncated` indicates an incomplete preview; use full inspection for the original output. `pause` reports applicable named holds and `admission_queue` reports queued start blockers. Existing `waitReason` stays compatible. Historical events can omit projection fields; new events capture them when recorded.

## Manage run budgets

Optional [run budgets](run-budgets.md) stop new Agent claims when limits are reached. Use `get_run_budget` to inspect policy and usage, and `set_run_budget` for an authorized adjustment. `next:adjust_budget` and budget blockers identify recoverable gates; already claimed work can finish. Keep detached scope and incomplete-report policy explicit.

Blocked assignments are left out of discovery and continuation next-work lists; full inspection keeps them with a `budgetBlocked` marker. Briefings expose `budgetBlocked` and `budget_blocked` blockers, and mutation summaries include bounded `budgetBlocked` references with `next:adjust_budget`, for which MCP suggests a read-only briefing. Reported usage that changes admission updates assignment markers and continuation cursors; usage-only updates without an admission change do not. Budget adjustments also wake continuation readers.

## Report usage

For executor-supplied or observer-supplied token counts and costs, use `report_usage` and `get_run_usage`. [Usage reporting](usage-reporting.md) defines cumulative snapshots, attempt identity, delayed reports, descendant scope, and coverage. A successful assignment does not imply complete usage data.

## Compare published workflow behavior

Use the [workflow testbench](workflow-testbench.md) to save representative cases, preview exact run counts/pins/current prompt revisions, and execute paired published versions. Resume a comparison through its ID and existing work claims; reuse the same start request ID after uncertain delivery. Keep execution errors, pass/fail/unknown checks and declared quality judgments distinct. Reports are bounded and link ordinary run inspection. Report metrics summarize both sides and paged paired cases with timing, reported cost and quality coverage. Follow `metrics.cases.nextOffset` for case pages; cost details support a `currency` filter. Timing/cohorts stay frozen after retries, while original late receipts can improve usage. Availability is descriptive and never selects a winner. Comparison cancellation preserves detached independence unless explicitly selected otherwise. In-flight comparison pins block cleanup/deletion; portable bundles exclude local cases and comparison records.

## Claim duration and expiry

Agent nodes can set `leaseSeconds` to a whole number from 10 through 3600. A claim uses the caller's explicit `leaseSeconds`, otherwise the node setting from the run's published version, otherwise 300 seconds. For example, an Agent with `"leaseSeconds": 1800` gives workers a 30-minute claim when they omit an override. Longer leases delay recovery when a worker disappears.

`list_work` and continuation summaries include the optional configured `leaseSeconds`. `claim_work` returns the effective `claimLeaseSeconds` and ISO `leaseUntil`. Renew before that deadline. Omitting `leaseSeconds` from `renew_claim` reuses the original effective duration; an explicit renewal override applies only once. Claims without `claimLeaseSeconds` use 300 seconds for omitted renewals. Renewal does not extend optional Agent `maxExecutionMs`; see [active attempt deadlines](timers.md#stall-detection-and-active-attempt-deadlines).

Each expired claim records `work.lease_expired` with its assignment ID, deadline, counts, and recovery guidance. By default, reported failures and expiries share `maxAttempts`. To separate them, set Agent `maxLeaseExpiries` to an integer from 1 through 10, or enable **Separate lease expiry budget** in Agent settings. With that setting, `maxAttempts` limits explicit failures and `maxLeaseExpiries` limits expiries. Reaching either count fails the run. For example, `maxAttempts: 2, maxLeaseExpiries: 3` permits recovery after two expiries but fails on the third, or on the second explicit failure.

`attempt` counts successful claims and never decreases. Claims released by an external hold increment optional `heldClaimCount`; subtract that count when interpreting the legacy combined failure/expiry allowance. Run claim budgets still count every successful claim. Separate-policy assignments expose `failureCount`, `leaseExpiryCount`, and `maxLeaseExpiries` in claims, discovery, and continuation summaries. Policy and counters persist across restarts. Policy comes from the run's published definition; editing a draft does not change active work. An unclaimed timeout remains a separate deadline to pick up work.

Expired tokens cannot renew or submit results. Recognized expired-token errors distinguish an available assignment, a later claim, terminal work, and exhausted budgets. When the assignment is available, call `claim_work` with your actual context and capabilities, then use its new token. Availability can change before that call. Preserve code and evidence saved outside Interlock, and check whether the assignment and result are still applicable before resubmitting. Reclaiming does not make repeated external side effects safe. Inspect the run before explicitly retrying an exhausted failed step. Unknown tokens and tokens whose expiry history was not recorded return an invalid-token error.

## Request compact authoring responses

Pass `detail: "summary"` to `create_workflow`, `update_workflow`, and `publish_workflow` to receive `ok`, `id`, `draftRevision`, `latestVersion`, `draftMatchesLatest`, and `archived` without the definition. Use the returned revision for the next edit. `draftMatchesLatest` is null before first publication. Publication returns the committed version number; cascade summaries describe the requested workflow. Archive and restore use `update_workflow.archived` with the same detail option.

Omitting `detail`, or passing `full`, returns the full workflow record and draft. Use `get_workflow` when you need the current definition. Imports already return compact IDs, revisions, and change lists. The shared API exposes `workflows.createSummary`, `updateSummary`, and `publishSummary`; the full operations keep their response shapes.

HTTP and stdio tool discovery includes object-root output schemas for these authoring mutations, `edit_workflow`, `claim_work`, `start_run`, `submit_result`, and `list_work`. A client may omit schemas in its own display; inspect raw `tools/list` when diagnosing discovery.

## Respond to an external-input wait

An `external_input` blocker identifies the exact run and execution waiting for an external answer. When `externalInput.humanRequest` is true, use `workflow_requests` for the person's question and answer. Use MCP `external_input` for status, submission, and explicit revision acceptance. Use the receipt to recover after an uncertain response. See [Wait for an external answer](external-input.md).

## Answer a workflow request

1. Call `workflow_requests` with `request.action: "list"`. Scope the search with `runId` or `boardId` when you have one. Discover board IDs with `read_workflow_boards` action `list`. The response from `workflow_requests` gives the exact unresolved count and a `nextOffset` for another page. The default page has 25 items and the maximum is 100.
2. Call `workflow_requests` with `action: "get"` and the item's `target`. Present the question, relevant evidence, and supported actions to the person.
3. For Human input, call `workflow_requests` with `action: "answer"`, the same `target`, the current `expectedRevision`, and a caller-generated `submissionId`. Send a string for a text answer. For single choice, send `{"choice":"approve"}` using the configured value and include `comment` if the choice requires it.
4. Read the receipt. If delivery is uncertain, read the request again or replay the same submission ID and value. If a hold saved the answer without accepting it, wait for release and call `action: "accept"` with the saved revision.

For managed-agent questions or permissions, use `manage_executors` with the request ID and managed execution ID returned by discovery. The detail shows whether to respond, select a model, or reconcile a stopped attempt. For a resource or Script recovery, use `manage_work_resources` or `manage_script` with the exact target. Use the run and execution IDs to inspect a stall. See [Use Workflow Boards](workflow-boards.md).

For a failed Fetch, `workflow_requests` get can include `fetchRecovery`. Match its method, endpoint and start time against the remote service’s logs. A lost connection alone cannot tell you whether processing stopped. Verify the stop before [releasing the exact attempt](work-resources.md#reconcile-an-uncertain-stop), even when the resources list is empty. Releasing a reservation can let a queued retry send a new request immediately.

## Discover schemas and assignments

For manual history removal, use `manage_run_history` with `request.action:"preview"` before `"delete"`. Preview accepts root workflow and age filters, exact root IDs, and bounded pagination. Show the selected trees, sizes, blockers and irreversible loss, then obtain explicit user agreement. Delete accepts exact per-root confirmations and `acknowledgeHistoryLoss:true`; it rechecks the entire selection atomically. Active trees, unresolved resources and retained comparison/evaluation dependencies remain protected. Start-request tombstones, workflows and published versions survive. Removed JSON bytes do not imply a smaller database file. For opt-in scheduled cleanup, use the same tool with `settings`, `configure` and `status`. Configure requires the current scope revision and authorization for permanent age/count deletion. A workflow whole-policy override replaces library inheritance; null disables and `"inherit"` removes the override. See [history cleanup](history-cleanup.md) for bounds, count pools, scheduling, fields and recovery.

MCP `create_workflow.definition`, `update_workflow.draft` and `validate_workflow.definition` accept the workflow object schema published once as the MCP resource `interlock://schemas/workflow-definition`, including node fields and edge handles. Read it with your client's resource tool before writing a definition from scratch; `get_workflow` and `export_workflow` output already follow it. `import_workflows.bundle` references `interlock://schemas/workflow-bundle`. Argument validation still applies the complete schema. Incomplete routes remain saveable drafts. Publication validates graph routes and pinned dependencies. For small changes, `edit_workflow` avoids resending the full graph. `validate_workflow` reports read-only diagnostics for the stored draft or a candidate.

For node configuration and examples, see [author definitions through MCP](connect-harness.md#author-definitions-through-mcp), [workflow definitions and Batch scopes](architecture.md#workflow-definitions), [branch routing](switch.md), and [input and output bindings](node-data.md).

To let an Agent call a Script or Fetch step during its turn, add an edge with `"kind": "tool"` from the Agent to that step through `edit_workflow` `add_edge` or a full update. The step must have no routes of its own. Claimed assignments list the tools in `tools`; call them with `call_work_tool`. See [Agent tool calls](agent-tools.md).

Set `timeoutMs` on a Script node to allow 100 to 3,600,000 milliseconds. Omission uses 60,000. Polling checks use a separate timeout with a 30,000-millisecond default and a 120,000-millisecond maximum. See [polling Waits](timers.md#polling-waits).

Scripts and polling Script checks can read `INTERLOCK_RUN_ID` directly from
their environment to inspect the current run. See [Script execution context](architecture.md#script-execution-context).

Set `environmentMode: "minimal"` on new Script nodes and Script checks so they
do not receive credentials from the server's environment. Bind saved variables
through `environment` or list required server names in `environmentPassthrough`.
Omitted mode keeps `inherit`. See [Scripts and interruptions](architecture.md#scripts-and-interruptions).

Imported Script content waits for a person's approval before its first run. The run waits with `waiting.kind: "human_request"` and `workflow_requests` lists an `Approve imported Script` request whose detail shows the code. Agents cannot approve it. Scripts you create or edit over MCP run without approval unless the person extends approval to agent-authored Scripts. See [approve imported Scripts](reuse-work.md#approve-imported-scripts).

Script, Fetch and waited Workflow calls support `onFailure: "route"` with `default` and `failed` edges through these same tools. Failed receives the fixed `{input,error,output}` contract described in [failure routes](failure-routes.md). The operation stays failed while its run continues. Workflow failures add `error.child` run/version/execution references. Cancelled children and caller input/dispatch errors remain terminal; a handled child cannot be retried independently. Earlier-node bindings select completed outputs only; read the incoming envelope for recovery. Removing the policy through MCP requires explicitly removing its edge. A foreground Script may also opt into node-level `transientRetry`; Fetch and Workflow calls never retry automatically. Completed recovery runs cannot be retried.

`start_run.input` and `submit_result.output` accept any JSON value matching the workflow or assignment contract, including objects, arrays, scalars, and null. Pass structured values directly. JSON-looking strings remain strings and are never implicitly parsed.

Agent `context.mode` accepts `current` or `fresh`. An executor satisfies `fresh` with a new session or an isolated subagent without inherited conversation history. `isolated` is not a mode value. Declare only tools, skills, and isolation that the executor provides.

`list_work` defaults to `fields: "summary"` for discovery. Summaries include assignment ID, run ID, node ID, label, status, context requirements, attempt counts, optional configured `leaseSeconds`, and any unclaimed deadline.

Work summaries also include `workflowId`, optional `parentRunId`, optional `parentMode: "detached"`, `rootRunId`, and `rootWorkflowId`. `workflowId` identifies the immediate run's workflow. `rootWorkflowId` identifies the outermost workflow so a dispatcher can select an executor without fetching run history. Root runs omit `parentRunId` and use their own run and workflow IDs as root IDs. Ancestry follows execution, independently of workflow ownership.

Work summaries omit prompts, inputs, output schemas, and execution instructions. `claim_work` returns the complete assignment. Use `fields: "full"` to inspect complete assignments before claiming. CLI callers can use `interlock work RUN_ID --summary`. The shared API exposes `work.summaries` and `work.list`.

Built-in, connected, and custom executors receive the same captured Agent prompt. For a new assignment, its `prompt` begins with the Interlock assignment brief, followed by any saved guidance, workflow memory, and the task instructions. Use the composed prompt with the supplied `input`, `outputSchema`, and any `executionInstructions`. Existing assignments retain their captured text.

For managed Agent nodes, use `executorMode: "harness"` with an enabled local profile ID in `executor`. An optional `model` is literal. To select an Agent preset, use `executorMode: "preset"` and its ID from `manage_model_aliases` in `model`; omit `executor`. Set workflow `agentModelMode: "preset"` to use its `agentModel` as a preset reference for inheriting nodes, or `literal` for a concrete model ID. For a focused workflow edit, set both fields with `update_settings`. Unsetting `agentModel` also clears its mode. Leave the mode omitted on existing settings to preserve legacy alias routing. See [managed execution](managed-executors.md#model-aliases).

## Manage an existing run's version

By default a run stays on its starting version. `start_run.versionPolicy: "latest-compatible"` opts into compatibility checks before each new execution, including when retrying a failed step. Use `manage_run_version` with `request.action: "read"` for the current version, policy revision, blocker, and bounded change history, or `"preview"` and `"apply"` on an active or failed run to move it to a fixed published version before `retry_run`. Use `"policy"` with `expectedRevision` to change that run's policy. Policy updates do not replace available or claimed assignments.

For an explicit move, use `request.action: "preview"` with `runId` and an exact newer `version`, then `"apply"` with the same request, returned `confirmation`, and a reason. Preview is read-only; apply rejects stale state or blockers atomically. Available assignments, timers, input waits, active Batches, and waited calls are active executions rather than safe boundaries. Enable policy while they finish, or use a named pause to retain the next boundary for explicit apply.

Saved prompts stay captured unless preview and apply both explicitly set `recapturePrompts: true`. Recapture follows the target publication's prompt pins. Variables and model aliases retain captured revisions. Inspect [run version behavior](workflow-execution.md#move-a-run-to-a-newer-version) for Batch, child, chain, and cleanup rules. Execute the assignment you actually claimed, including its captured prompt and contracts.

## Continue with compact mutation responses

`start_run`, `submit_result`, `retry_run`, `cancel_run`, and `fail_work` default to `detail: "summary"`. They return run status and continuation guidance without workflow definitions or accumulated execution payloads. Explicit `detail: "full"` includes the definition, execution history, input/output payloads, and assignments. `list_work` defaults to summaries; `claim_work` returns the complete assignment.

For example, start with `{"workflowId":"WORKFLOW_ID","input":{}}` using input that matches the workflow contract. After claiming an assignment, submit `{"workId":"WORK_ID","token":"CLAIM_TOKEN","output":{}}` using output that matches that assignment's contract.

Summary responses contain:

| Field                  | Meaning                                                                                                                                                                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ok`                   | The operation was accepted. Subsequent workflow execution can still fail.                                                                                                                                                              |
| `runId`, `runStatus`   | Continuation lifecycle and its current status.                                                                                                                                                                                         |
| `workId`, `workRunId`  | Submission and failure (`submit_result`, `fail_work`): assignment and its immediate owning run.                                                                                                                                        |
| `retriedStep`          | Retry only (`retry_run`): `{runId, nodeId, label?, kind?, previousExecutionId?}` for the step that was retried.                                                                                                                        |
| `scope`, `chainState`  | Cancellation only (`cancel_run`): requested `scope` (`run` or `chain`) and chain state (`id`, `latestRunId`, `latestStatus`, `runCount`, `maxRuns`, `cancelledAt`) when the run belongs to a chain.                                    |
| `cursor`               | Opaque continuation cursor for the returned `runId`.                                                                                                                                                                                   |
| `nextWork`             | `{items, total, truncated}` for available work in the continuation run and all descendants, including detached work. Items include ancestry, `lifecycleRunId`, context mode, required tools/skills, attempts and applicable deadlines. |
| `next`, `nextDeadline` | Suggested action and earliest active deadline, or null. Use a briefing for blockers and failure details.                                                                                                                               |
| `nextCall`             | Suggested read-only MCP call as `{tool, arguments}`, or null when `next` is `claim_work`.                                                                                                                                              |

At startup, `runId` is the new run. After submission, failure (`fail_work`), or retry (`retry_run`), `runId` is the outermost ordinary ancestor of the affected run, stopping at the nearest detached boundary. Completing, failing, or retrying a waited child, Batch item, or Parallel branch can therefore report work unlocked or still running in its parent or siblings, while `workRunId` or `retriedStep.runId` retains the immediate run. After cancellation (`cancel_run`), `runId` is the requested run for `scope: "run"` and the cancelled latest successor for `scope: "chain"`, so any uncertain claims or resources on the cancelled run stay visible. Detached work continues its independent lifecycle. `rootRunId` in work items describes ancestry, not a cancellation boundary.

Use `wait_for_run_change` with `id` equal to the returned `runId` and the returned `cursor`. Status, available work, guidance and cursor come from one post-mutation snapshot. Empty `nextWork.items` does not prove completion. A completed parent may still have detached work; inspect `runStatus` and each item's `lifecycleRunId` before continuing independent work.

`limit` defaults to 20 and accepts integers 1 through 100. It bounds `nextWork.items` in summary mode; full mode ignores a valid limit. Totals remain exact. When `truncated` is true, call `list_work` with the continuation run ID and `fields: "summary"` for all available work. This bounds record counts, not arbitrary label or capability-name lengths. Definitions, execution history, prompts, context instructions, input/output values and claim tokens are absent from summary responses.

An identical submission can be retried with the same token. It does not repeat the transition, but returns current progress in the selected mode. Later work or a server restart can change the response and cursor. Different output under an accepted submission still rejects. Validation errors retain the existing MCP error shape.

Script nodes may opt into `executionMode: "background"`. `get_run` exposes `execution.background`; use MCP `manage_script` with `{request:{action:"inspect",runId,executionId}}` for bounded progress/state, or `action:"stop"` to cancel that run and request process-group termination. CLI `interlock script` accepts the inner request JSON, and the shared API uses `runs.script`. Inspect after cancellation to verify cleanup. Background work survives server shutdown and recovers its original result without replay. An `uncertain` outcome requires `action:"reconcile", stopped:true, reason:"..."` after inspecting original processes and effects. This permits a separate explicit `retry_run`; it never supplies success. Parent Workflow and Batch retries require reconciliation of every uncertain attached descendant they would resume. See [Script recovery boundaries](architecture.md#scripts-and-interruptions).

`get_run` provides full inspection of an existing run. Use read tools for inspection. An unkeyed repeated `start_run` creates another run; an identical keyed redelivery reads its original run without advancing it. See [safe start retries](idempotent-run-starts.md). `get_run_result` reads selected values. The shared API exposes `runs.startSummary`, `runs.retrySummary`, `runs.cancelSummary`, `work.submitSummary`, and `work.failSummary`, accepting the corresponding mutation arguments and optional `limit`. These return runtime summaries; MCP adds `nextCall`. `runs.start`, `runs.retry`, `runs.cancel`, `work.submit`, `work.fail`, UI, and CLI return full responses. `start_run`, `submit_result`, and `list_work` advertise output field schemas over both MCP transports; `retry_run`, `cancel_run`, and `fail_work` return the same compact summary shape by default without repeating the output schema in tool discovery.

`nextCall` suggests `get_run_result` for a completed result, `get_run_briefing` for failure, cancellation, or an external hold, or `wait_for_run_change` for claimed work and pending execution. Wait suggestions pair the snapshot's run ID and cursor and use the tool's finite wait default. Suggestions are read-only and do not execute automatically. The field is present on compact mutation responses, not on briefing or wait responses.

When `nextCall` is null, choose an assignment from `nextWork` and call `claim_work` with your worker ID and actual capabilities. Fulfill fresh-context requirements in the executor that claims the work. If discovery is truncated, use `list_work` for the remaining assignments. A completed parent can still suggest continuing independent detached work; inspect each assignment's lifecycle before acting.

After completion, read the persisted output with `get_run_result` before reporting the workflow's answer. Downstream steps can transform the last submitted value. Result reads default to 64 KiB; if the value exceeds that limit, select a narrower `path` or an explicit `maxBytes` up to 256 KiB. Use the briefing's `next` field after a wait to choose between claiming work, waiting, inspecting failures, and reading results.

For consumers upgrading from 0.1, see [MCP response defaults in 0.2](upgrading.md#mcp-response-defaults-in-02).

## Discover workflows and read results

MCP `list_workflows` returns compact summaries by default, with `id`, `name`, `description`, `ownerWorkflowId`, `archived`, `latestVersion`, `draftRevision`, `createdAt`, `updatedAt`, and `draftMatchesLatest`. Node definitions, prompts, and contracts are omitted. Use `get_workflow` to read one complete draft or `list_workflows` with `includeDraft: true` for the previous full listing. Owner, archive and folder filters apply to both shapes. Shared HTTP API `workflows.list` and CLI `interlock workflows` retain full drafts. Both compact and full records include a local `folderId` for workflows in folders. The browser editor loads the selected draft by ID.

Successful MCP tools return `structuredContent` alongside the existing JSON text. Object results such as `get_workflow`, `export_workflow`, and `get_run` appear directly in `structuredContent`. Array results such as `list_workflows`, `list_prompts`, and `list_work` use `structuredContent.items`; scalar or null results use `structuredContent.value`. These values match the parsed JSON text. Error responses retain `isError` and their text message without success data. No output wrapper changes the JSON text payload.

## Inspect a workflow with MCP

In the author and operate profiles, call `get_workflow` with `{"id":"<id>"}` for the saved draft and its `draftRevision`. The draft can differ from what runs.

- Before starting a run, use `{"id":"<id>","view":"contract"}`. This returns only `workflowId`, `version` and `inputSchema` for the latest publication. Add `"version":2` for a specific retained version. Pass the returned version to `start_run` so a later publication cannot change which inputs the run expects. An archived workflow or owner, missing publication or unavailable version returns an error.
- To trace references, use `{"id":"<id>","view":"dependencies"}`. The response identifies the `source` and `version` for `uses`, from the latest publication or the draft if unpublished. `usedBy` lists steps in callers’ latest publications. Each row shows the workflow, its latest version, the step and its `pinnedVersion`. Both lists share a zero-based `offset` and a `limit` per list (default 20, maximum 100). Pass `nextOffset` as `offset` until it is null.

## Organize workflows with MCP

Call `list_workflows` with `{"source":"folders"}` to find folder IDs and names, including empty folders. Use `{"folderId":"<id>"}` to list one folder or `{"folderId":null}` to list the library root. Both exclude children. Omit the filter for the entire library. Set `includeArchived:false` to hide archived workflows.

The `author` and `all` profiles provide `manage_workflow_folders`. The `operate` profile can list folders and filter workflows.

| Operation    | Arguments to `manage_workflow_folders`                                      |
| ------------ | --------------------------------------------------------------------------- |
| Create       | `{"request":{"action":"create","name":"Shared steps"}}`                     |
| Rename       | `{"request":{"action":"rename","folderId":"<id>","name":"Reviews"}}`        |
| Move         | `{"request":{"action":"move","workflowId":"<workflow>","folderId":"<id>"}}` |
| Move to root | `{"request":{"action":"move","workflowId":"<workflow>","folderId":null}}`   |
| Remove       | `{"request":{"action":"remove","folderId":"<id>"}}`                         |

Create and rename return `id` and `name`. Names must be unique ignoring case and have 1–60 characters after trimming. Moving returns the workflow and destination IDs. Removing a folder returns its ID and `removed:true`, and moves its contents to the root, including archived workflows.

Pass `folderId` to `create_workflow` to create a library workflow directly in a folder. A child belongs to its owner. To release it, call `preview_workflow_ownership` with `ownerWorkflowId:null` and inspect `release` for pinned versions, inherited executor and affected automation count. Use `set_workflow_owner` with the same workflow ID, `ownerWorkflowId:null`, the expected current owner in `expectedOwnerWorkflowId`, and an optional destination `folderId`. A missing folder or changed owner leaves the child untouched.

## Inspect draft publication state

`list_workflows` and the default draft view of `get_workflow`, through shared API `workflows.list` and `workflows.get`, include `draftMatchesLatest`. It is `true` when the draft structurally equals the latest published definition, `false` when it differs, and `null` when there is no published version. Object key order does not affect equality; array order does. A manually reverted draft can match again. Metadata edits such as renaming do not change definition equality.

`draftRevision` counts draft saves and `latestVersion` counts publications. Comparing these numbers does not indicate unpublished changes. The field is derived on read without changing stored records, versions, or exports. The editor's publication comparison remains available; a persistent draft-state marker in the editor is a follow-up.

## Edit a draft atomically

Read `get_workflow` for the current `draftRevision`, then call `edit_workflow` with at most 100 ordered edits. The shared API is `workflows.edit`. All edits apply to a copy before the final draft is validated and saved in one transaction. Stale revisions and save errors reject the whole list. Neither editing nor validation publishes or starts a run.

```json
{
  "id": "WORKFLOW_ID",
  "draftRevision": 3,
  "edits": [
    {
      "op": "update_node",
      "id": "research",
      "set": { "prompt": "Research the protocol and cite primary sources." }
    },
    {
      "op": "add_node",
      "node": {
        "id": "check",
        "kind": "agent",
        "label": "Check research",
        "prompt": "Check the research against the requested contract.",
        "inputBindings": {
          "research": { "source": "node", "nodeId": "research", "path": "" }
        }
      }
    },
    {
      "op": "update_edge",
      "id": "research-next",
      "set": { "target": "check" }
    },
    {
      "op": "add_edge",
      "edge": { "id": "check-next", "source": "check", "target": "finish" }
    }
  ]
}
```

This example assumes an existing `research` node, `research-next` edge, and `finish` node. IDs identify stored objects, independently of labels and array positions.

For new graphs or structural changes, add top-level `layout: "tidy"` to `create_workflow`, `update_workflow`, or `edit_workflow`. It applies the editor's Dagre layout in the same save. Use `layout: "preserve"` for content-only replacements that must retain saved positions; omit it to accept supplied positions. Updates require the current `draftRevision`, including layout-only updates without a replacement draft. Edit responses include moved nodes in `changes`; layout-only changes preserve the content revision and workflow timestamp. See [authoring layout](authoring-layout.md) for shared API and CLI examples.

| Operation         | Fields                                 | Behavior                                                                                                                                                                                                              |
| ----------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `add_node`        | `node`                                 | Add a definition-format node with a new ID. Added scripts default to `language: "javascript"`.                                                                                                                        |
| `update_node`     | `id`, optional `set`, optional `unset` | Shallowly replace named fields and remove named fields. ID and kind cannot change.                                                                                                                                    |
| `remove_node`     | `id`                                   | Remove the node, all nested Batch members, and incident edges.                                                                                                                                                        |
| `add_edge`        | `edge`                                 | Add a definition-format edge with a new ID. Omitted port defaults to `default`.                                                                                                                                       |
| `update_edge`     | `id`, optional `set`, optional `unset` | Replace or remove named edge fields. ID cannot change.                                                                                                                                                                |
| `remove_edge`     | `id`                                   | Remove one edge.                                                                                                                                                                                                      |
| `update_settings` | optional `set`, optional `unset`       | Edit workflow contracts, limits, stall policies, Agent defaults, recovery policies, `sessionNameTemplate`, `cwd`, [`workspace`](managed-workspaces.md), `pinPromptsAtPublish`, and [`defaultBudget`](run-budgets.md). |

`set` replaces the entire named field, including nested objects such as `context` or `inputBindings`. `unset` is an array of field names. A field cannot appear in both. Unsetting a required field fails unless the definition schema supplies a default. Unsetting an absent field also fails. Unknown operation, node, edge, or settings fields fail instead of disappearing. JSON Schema contract contents remain unrestricted. Existing scripts with omitted language retain Bash; explicitly unsetting language restores legacy Bash behavior. Defaulted fields, such as maxSteps, reset to their schema default when unset.

Removing a node preserves bindings in surviving nodes. Those bindings become publication blockers until explicitly repaired. Removing or renaming a source port preserves its edges, so reconnect or remove them in the same edit list, or save and repair the incomplete draft later. Batch membership uses `batchId`. Parallel membership uses `parallelId` and `parallelBranchId`. Publication checks each scope. Workflow ownership is not editable through draft edits; use the [dedicated ownership operation](#change-workflow-ownership). Saved references still obey owned-child rules.

The result contains `applied`, `draftRevision`, `changes`, and `diagnostics`. `changes.nodes` and `changes.edges` each contain added, updated, and removed IDs; `changes.settings` lists changed fields. Content changes increment the draft revision once. Position-only changes save layout separately. Empty or equivalent edits preserve both revision and timestamp. Equality ignores object key order. Rejected edits return `applied: false`, the current revision, empty changes, and diagnostics. Invalid edits identify their zero-based `operationIndex`. A stale revision has code `stale_revision`; reload before retrying.

## Validate without saving

Pass `diagnostics: "summary"` to `edit_workflow` to return every error and every new or changed warning across the graph, plus up to five samples of unchanged warnings. `diagnosticSummary` reports `total`, `returned`, `omitted`, `unchangedWarnings`, and `counts` grouped by severity and code. Counts include every error and deduplicate only exact warnings. Distinct node, edge, and field locations remain distinct. Stable node/edge identity prevents index shifts from making warnings appear new. Whole-graph validation still runs. Omitting the option, or passing `all`, returns the full diagnostic list. The sample limit does not cap arbitrary message lengths or the number of new warnings and errors.

Call `validate_workflow` with an `id` to inspect its stored draft, or include a candidate `definition`. The shared API is `workflows.validate`. The result contains the stored `draftRevision`, `saveable`, `publishable`, and diagnostics. Candidate validation never saves the candidate. These calls do not create a version or a run. Full replacement remains available through `update_workflow`.

Validation requests have a 2 MiB UTF-8 body limit, including the transport envelope. The shared client sends validation queries in POST bodies so large candidates do not exceed HTTP URL limits. Existing GET callers remain supported. Oversized requests report the body limit without saving anything. Reduce the request size, or omit `definition` to validate an already saved draft.

Each diagnostic has `severity`, `category`, stable `code`, property `path`, and `message`, plus relevant `nodeId`, `edgeId`, or `operationIndex`. Paths use definition array positions and field names, while IDs locate the graph object. Contract-warning paths describe the expected value beneath its contract field; literal property names with dots, empty strings, or other special characters use brackets and JSON quotes. Binding source paths retain their documented dot-separated syntax. Categories have separate consequences:

- `save` errors reject edits, including invalid structure, unknown fields, and child ownership conflicts.
- `publication` errors permit saving, but block publication. Examples include missing routes, invalid contracts, scopes or bindings, and unavailable workflow pins.
- `contract` warnings describe a conservative preflight subset. They do not block saving or publication.

Common codes include `invalid_edit`, `invalid_edit_list`, `invalid_definition`, `unknown_field`, `workflow_ownership`, `duplicate_id`, `incomplete_routes`, `invalid_port`, `invalid_binding_source`, `binding_scope`, `batch_scope`, `invalid_contract`, `unresolved_version`, and `missing_workflow_version`. `publication_invalid` reports remaining rules from the authoritative publication validator. The collector reports independent problems where practical; some graph scope checks retain their first-error behavior.

Contract warnings identify ordinary primitive type conflicts through `contract_type_conflict`, required fields excluded by closed object schemas through `contract_missing_path`, and excluded binding paths through `binding_missing_path`. Checks follow declared object properties, array items, binding projections, pass-through steps, Batch item inputs, and Agent timeout inputs. Explicit input contracts do not hide upstream conflicts.

`contract_unknown` and `binding_unknown` report unsupported schemas, unknown source contracts, ambiguous merges, or bounded recursive inference. Complex keywords such as `anyOf`, references, enums, and numeric constraints are outside the compatibility subset, as are type unions and schemas containing only annotations. Selecting an entire object or array with unknown nested shapes reports uncertainty; selecting a separately known field still supports type and missing-path diagnostics. Root input contracts are unknown because a workflow can be invoked as a child. Preflight does not prove complete JSON Schema compatibility, field presence in open objects, array-index existence, or availability of an earlier node's completed output. Runtime value validation remains authoritative. `publishable: true` means publication checks pass, not that every possible run succeeds.

## Resume a run with a briefing

Call `get_run_briefing` with `{id: RUN_ID}` when resuming an existing run. The shared API is `runs.briefing`. This read does not pump the engine, claim work, or change timers.

The response contains these fields:

| Field                       | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run`                       | Requested identity, workflow/version, status, ancestry, current execution ID, and result reference. No input, output, or definition.                                                                                                                                                                                                                                                                                                                        |
| `progress.requested`        | Run status counts for the requested run and ordinary descendants, excluding detached trees.                                                                                                                                                                                                                                                                                                                                                                 |
| `progress.independent`      | Run status counts across detached trees within the requested ancestry.                                                                                                                                                                                                                                                                                                                                                                                      |
| `progress.executions`       | Execution-visit status counts in the requested lifecycle, including earlier attempts and loop visits.                                                                                                                                                                                                                                                                                                                                                       |
| `descendants`, `detached`   | Run summaries and detached boundary references. `lifecycleRunId` is the requested ID for ordinary descendants, and the nearest detached ancestor's ID for independent trees. A directly detached run identifies itself.                                                                                                                                                                                                                                     |
| `available`, `claimed`      | Assignment identity, execution reference, ancestry, lifecycle, context mode, tool/skill requirements, attempts, worker, and applicable deadline. Prompts, instructions, schemas, inputs, outputs, and tokens are omitted.                                                                                                                                                                                                                                   |
| `held`                      | Compact work/run/lifecycle references, category, heldAt, attempt and holdRevision for externally held assignments; reasons and checkpoint contents are omitted.                                                                                                                                                                                                                                                                                             |
| `blockers`                  | `external_hold`, `budget_blocked`, `available_work`, `claimed_work`, `wait`, `external_input`, `children`, `executing`, or `failure`, with run/execution/work references. Wait blockers include `resumeAt`; polling also includes `nextCheckAt`, optional `timeoutAt`, and `check` metadata (`count`, `at`, optional `error`) without output. External input blockers include `waitingSince`, `revision`, and optional `heldByRunId` under `externalInput`. |
| `failures`                  | Currently failed run references and errors. Collected Batch item failures and handled Workflow child failures can appear while their parent remains waiting or completes.                                                                                                                                                                                                                                                                                   |
| `batches`                   | Per-execution total, dispatched and queued item counts, plus dispatched item status counts. Terminal status distinguishes undispatched items from work still pending.                                                                                                                                                                                                                                                                                       |
| `parallels`                 | Per-execution total, dispatched and queued branch counts, plus status counts. Descendant run references identify `parallelBranch` and `parentExecutionId`.                                                                                                                                                                                                                                                                                                  |
| `deadlines`, `nextDeadline` | Sorted active deadlines: `wait` for duration/timestamp Waits, `poll_check` for the next probe, `poll_timeout` for the polling deadline, `unclaimed`, and `claim_lease`. Earliest deadline or null.                                                                                                                                                                                                                                                          |
| `recentResults`             | Recent completed execution references, labels, kinds, selected ports, timestamps, and output availability. No result values.                                                                                                                                                                                                                                                                                                                                |
| `next`                      | Suggested action: `claim_work`, `adjust_budget`, `inspect_hold`, `wait_for_worker`, `wait_for_change`, `inspect_failure`, or `inspect_result`. Inspect requested status and lifecycle IDs before acting on independent work.                                                                                                                                                                                                                                |
| `cursor`, `revision`        | Continuation cursor and monotonically increasing scoped revision. These differ from the graph-node `cursor` inside `run`.                                                                                                                                                                                                                                                                                                                                   |

Each list has `{items, total, truncated}`. `limit` defaults to 20, accepts 1 through 100, and applies independently to every list. Totals, status counts, and the earliest deadline remain complete. Limits bound record counts, not the size of stored labels, capability names, or error text. Large trees still require metadata aggregation. Use `list_work` for all available assignments or `list_runs` to find individual descendants when a list truncates.

Briefing scope includes all descendants. Requested completion is independent of detached progress. Operate a detached lifecycle with its own run ID. `rootRunId` and `rootWorkflowId` continue to describe ancestry and do not define cancellation or waiting boundaries. A completed parent never establishes that a dispatched child completed.

Call `claim_work` for the full assignment. For one persisted value, call `get_run_result`, shared API `runs.result`:

```json
{
  "id": "RUN_ID",
  "executionId": "EXECUTION_ID",
  "field": "output",
  "path": "recommendation.title"
}
```

Omit `executionId` for run data. `field` is `input` or `output`, defaulting to `output`. Blank `path` selects the whole field; dot-separated paths select object keys or array indices. JSON null is a value. Missing runs, foreign execution IDs, unavailable outputs, missing paths, and unsafe property paths return errors. `maxBytes` limits the selected value's UTF-8 JSON encoding, defaults to 65536, and accepts 1 through 262144. Oversized values return an error with their size; select a narrower path. It limits the value, not the complete response envelope.

### Inspect a run

`get_run` (shared API `runs.get`, CLI `interlock run RUN_ID`) returns full inspection, including execution errors and resolved Fetch requests, when its compact JSON is at most 64 KiB (65536 bytes); the CLI prints it indented, so its output can be larger. Above that, the response is compacted and gets `compacted: {limitBytes, fullBytes, read}`:

- The workflow `definition` and other fields over 1 KiB on the run, its descendants, their executions and assignments are dropped. IDs (including `childRunIds`), status, stage, waiting, port, labels and timestamps always stay.
- An `error` over 1 KiB is truncated and states its full size.
- `children` lists only `{id, status}`; `descendants` carries the details.
- If the response is still over 64 KiB, only the most recent items of `events`, `descendants`, `children`, `work`, `descendantWork` and each run's `executions` are kept.

Each object that lost something gets `omitted`, mapping the field to `{bytes, via}` or `{count, via}`. `via: "get_run_result"` means read it with `get_run_result`, passing the run that owns the execution and `field` `input`, `output` or `result`. `via: "full"` means pass `full: true` (CLI `--full`) for the complete response. A compacted response is never larger than the full one, but a run with very large ID lists can still exceed 64 KiB. The UI requests the full response.

## Wait for a scoped change

Call `wait_for_run_change`, shared API `runs.wait`, with `{id, cursor}` from the last briefing or wait. `limit` has the same bounds as briefing. `timeoutMs` defaults to 30000, accepts 0 through 60000, and zero checks immediately. Configure the client request timeout above the selected duration.

Each response is a fresh bounded briefing plus `changed`, `timedOut`, and `reset`. Current cursors wait until a relevant change or timeout. On timeout, `changed:false`, `timedOut:true`, and `reset:false` accompany the current snapshot. No historical prompts, results, or events are replayed. Save the returned cursor for the next call.

Run and assignment changes throughout the requested ancestry wake the wait, including claims, lease renewal, completion, retries, cancellation, timer advancement, and detached descendants. Timestamp-only run writes, unrelated runs, and workflow edits do not wake it. The timer pump continues independently; the read does not advance timers. Writes rolled back in a transaction do not advance the visible cursor.

SQLite stores one latest revision per retained run and one global sequence. Revisions advance transactionally and do not depend on timestamp uniqueness or event retention. Run deletion removes its revision record; events remain governed by existing history/deletion behavior. The opaque cursor includes the server incarnation and requested ID. Do not construct or compare cursor strings for ordering. Compare numeric revisions within an incarnation.

Restart, malformed, foreign-run, and future cursors return a fresh snapshot immediately with `changed:true`, `reset:true`, and `timedOut:false`. Continue with that cursor. Reset does not mean completion. A valid older cursor in the same incarnation returns a changed snapshot without reset. Missing or deleted runs error.

Concurrent waiters are independent. Subscription precedes snapshot generation, so an intervening change cannot be lost. No database transaction stays open while waiting. Request cancellation, disconnect, and engine shutdown release listeners and timers. Shared API clients can pass an AbortSignal; Stdio MCP request cancellation releases the proxied wait. HTTP MCP releases waits when the actual HTTP request is aborted or disconnected. Some MCP clients cancel only their local promise and send a separate notification while leaving the POST active. The stateless endpoint cannot safely correlate that notification across clients; such waits end at their finite deadline. The stdio bridge gives each wait its own HTTP request, so another operation can complete or be cancelled independently. HTTP MCP remains stateless JSON request/response, with no transport session or standalone notification stream.

## Drive a run from the CLI

The CLI uses the same running server as MCP. Set `INTERLOCK_URL` when the server is not at `http://127.0.0.1:4310`. Start once, retain its `runId`, and continue that run:

```sh
interlock start WORKFLOW_ID @input.json --summary
interlock work RUN_ID --summary
interlock claim WORK_ID worker-name --lease 1800
# Execute the returned prompt and input; save the JSON result in result.json.
interlock renew WORK_ID TOKEN
interlock submit WORK_ID TOKEN @result.json --summary
```

Repeat discovery, claim, execution, and submission for subsequent assignments. Renew before the claim deadline during long work. Inspect each summary's `runStatus` and `nextWork`; an empty list alone does not mean completion. For pending work, rediscover the existing run later. Use `interlock run RUN_ID` when full inspection or final output is needed. Detached descendants can remain active after the requested lifecycle finishes; inspect their own run IDs.

Start accepts an optional positional version before or after `--summary`. Submit and start omit definitions and historical payloads only when `--summary` is present. Their summaries include the same `nextCall` suggestions as MCP; these are MCP tool names and arguments, not executed shell commands.

Use `claim WORK_ID worker-name --fresh` only from a fresh session or isolated executor. The flag attests isolation; it does not create it. Claim also accepts an options JSON object or `@file` after the worker ID, including `tools`, `skills`, `freshContext`, and `leaseSeconds`. Explicit `--fresh` and `--lease` flags override the corresponding JSON values. Lease seconds must be an integer from 10 through 3600.

## Model tier preference

Optional Agent `context.tier` is visible before claims in work discovery, briefings, and compact continuation. It applies to current and fresh context without changing admission or session rules. Claim options also accept `modelSelection` with optional `tier`, `provider`, and `model` fields. Declare at least one known value when supplying the object. Inspect declarations separately from measured models with `get_run_usage` and `groupBy:"attempt"`. See [model tiers](model-tiers.md).

## Renew claims

Claims follow the [duration precedence](#claim-duration-and-expiry). Renew before `leaseUntil` expires. Renewal sets the deadline to the current time plus the requested duration.

Omitting `leaseSeconds` reuses the duration established by the current claim, persisted as `claimLeaseSeconds`. Claims without that field use 300 seconds. An explicit override applies only to that renewal and can shorten the remaining lease. A new claim establishes a new duration. Expired, cancelled, or completed claims cannot be renewed.

```sh
interlock claim WORK_ID executor '{"leaseSeconds":3600}'
interlock renew WORK_ID TOKEN
interlock renew WORK_ID TOKEN '{"leaseSeconds":600}'
```

The CLI accepts options JSON or `@filename` as the third `renew` argument. MCP `renew_claim` and the shared API `work.renew` use the same optional `leaseSeconds` field.

Pass `leaseSeconds: 300` explicitly when a renewal should grant five minutes regardless of the original claim duration. An abandoned long claim takes longer to become available again.

## Find runs

MCP `list_runs` and the shared API `runs.find` return summaries in descending creation order. The default limit is 50, with a maximum of 1000. Equal timestamps use descending insertion order. To read the next page, repeat the query with `afterRunId` set to the last summary's `id`; an empty page means there are no more. `afterRunId` must name a retained run.

Available filters include `requestId`, `externalTask:{system,id}`, `workflowId`, `status`, `rootOnly`, `chainRootRunId`, `tags`, and `inputMatch: {path, equals}`. Optional `startRequestId`, `externalTask`, and `tags` appear in summaries and inspection. Status accepts `queued`, `running`, `waiting`, `completed`, `failed`, or `cancelled`. `rootOnly` defaults to false, which includes nested Workflow, Batch item, and Parallel branch runs. A summary includes IDs, workflow name, version, status, timestamps, cursor, input, `parentRunId`, optional `parentMode: "detached"`, `rootRunId`, `rootWorkflowId`, and the owning group reference for a Batch item (`batchNodeId`) or Parallel branch (`parallelBranch`). Root IDs follow the same rules as work summaries. Use `get_run` for execution details.

Paths use dot-separated object keys or array indices. A blank path selects the complete input. Equality compares JSON structure, including object values independently of key order. Missing paths do not match, even when `equals` is null. Workflow, status, and creation ordering have database indexes. Tag filters use indexed exact key/value pairs and require every supplied pair. See [tag bounds and inheritance](idempotent-run-starts.md#tag-and-filter-runs). Arbitrary input-path matching scans the selected candidates until the limit is reached.

```sh
interlock runs --workflow WORKFLOW_ID --status waiting --root-only --limit 20
interlock runs --tag repo=dgca/interlock --tag batch=factory-7
interlock runs --input-path thread_ts --equals '"1787334538.500319"' --limit 10
interlock runs --workflow WORKFLOW_ID --limit 50 --after-run LAST_RUN_ID
```

Without flags, `interlock runs` prints full run records, newest first, through the shared `runs.list` endpoint. `runs.list` accepts optional `limit` (1 to 1000, default 1000) and `afterRunId` (the last run ID read), so stores with up to 1000 runs return whole as before.

Use `start_run.requestId` for atomic redelivery safety. External-task lookup does not reserve a task: distinct keys can create concurrent attempts. Use an atomic `onActiveExternalTask` start policy when one active task owner is required. See [start identity and retention](idempotent-run-starts.md).

## Coordinate shared Agent resources

Set Agent `resources` to up to eight existing value bindings, each resolving to a distinct bounded non-secret name. Claims reserve the complete set atomically; conflicts spend no attempt or budget and appear in `resourceBlocked` rather than available work. Resource blocking pauses the unclaimed deadline alongside budget gates and holds. Stop resource use and subprocesses before submitting success or reporting failure. Expiry, cancellation and claimed holds require explicit reconciliation if the old worker might still be active. Inspect `resourceReservations` and `next:inspect_resources`, then use `manage_work_resources` or CLI `work-resources` after confirming the exact old attempt stopped. Script, Fetch, and polling Wait nodes also accept declarations. Deterministic blockers identify executionId; inspect or release their exact owner through manage_work_resources with runId plus executionId. Resource queueing excludes operation timeout and polling deadline time. These declarations cover cooperating operations in one library. See [authoring, lifecycle and recovery](work-resources.md).

## Bind original input into later steps

Optional `inputBindings` constructs a replacement input object before the node's input contract is checked. Each output field selects a `source` and a dot-separated `path`. Omitted or blank paths select the entire source. A missing path fails unless the binding supplies a path default. Omitting `inputBindings` retains the previous node's complete output as input. An explicit empty binding object produces an empty object.

| Source      | Value                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `input`     | Previous node output before these bindings                                                              |
| `runInput`  | Original input of the enclosing workflow invocation, skipping Batch item and Parallel branch containers |
| `rootInput` | Original input of the outermost run                                                                     |
| `itemInput` | Original input of the current Batch item run, available only inside a Batch                             |
| `node`      | Latest completed output of `nodeId` in the current run                                                  |
| `execution` | Engine-verified execution provenance of `nodeId` in the current run                                     |

For example, an Agent may return a proposed action while the following Script reads `dryRun` from the original workflow input:

```json
{
  "inputBindings": {
    "proposal": { "source": "input", "path": "" },
    "dryRun": { "source": "runInput", "path": "dryRun" },
    "item": { "source": "itemInput", "path": "" }
  }
}
```

The Agent's result cannot replace `runInput`, `rootInput`, or `itemInput`. Those values come from persisted run records. A referenced Workflow creates a new `runInput` scope; Batch items and Parallel branches retain their enclosing workflow scope. Resolved node inputs are persisted for inspection. Retries resolve bindings from the same original run inputs and the failed step's incoming value. Entry and Exit cannot use bindings.

Use `source: "node"` to retain an earlier result across intervening steps, such as a child workflow that returns only a posting receipt:

```json
{
  "inputBindings": {
    "decision": { "source": "node", "nodeId": "triage", "path": "" },
    "posted": { "source": "input", "path": "posted" },
    "dryRun": { "source": "runInput", "path": "dryRun" }
  }
}
```

Node bindings read persisted executions of the current run. Inside a Batch, they read only the current item's executions, including inside nested Batches. Unlike `runInput`, they do not walk up to the enclosing workflow. A parent cannot address nodes inside a referenced workflow, and sibling items or Parallel branches cannot read each other's results. Branches read earlier outputs within their own invocation. Pass earlier parent values through the group's input. Publication requires an existing node in the same Batch group, Parallel branch, or main workflow scope, excluding Entry and Exit. Drafts may retain unresolved references.

In a workflow loop, the latest completed visit wins. Failed, cancelled, waiting, and running executions are ignored. Retries resolve from the same persisted execution history and incoming value. Resolved inputs remain visible in execution history.

To initialize a loop counter, bind the `count` input of a step with ID `count` to its own previous output. Have the step return the incremented count in its `count` output field.

```json
{
  "inputBindings": {
    "count": {
      "source": "node",
      "nodeId": "count",
      "path": "count",
      "sourceDefault": 0
    }
  }
}
```

The first visit receives `{"count": 0}`. Later visits read `count` from the last completed output. The same setting covers a source skipped by a branch. To supply a fallback for a missing field in a completed output, set `default` separately.

### Execution provenance and loop visitCount

Workflows implementing review gates, model verification, or repair loops can count loop visits directly and inspect execution metadata without relying on agent-reported outputs:

- **Direct loop counting**: Use `source: "execution"` with `path: "visitCount"` to obtain the 1-based completed execution count of `nodeId` in the current run and Batch scope. Alternatively, configure a Branch condition or Switch path directly as `execution.<nodeId>.visitCount` (evaluating to `0` before the node completes its first execution).
- **Model verification gates**: Inspect `execution.<nodeId>.actualModel` or `execution.<nodeId>.provider` to ensure high-assurance tasks were executed by an authorized model before allowing downstream deployment branches.
- **Anti-spoofing**: Provenance is recorded directly by the engine and executor manager upon node completion. Fields like `profileId`, `harness`, `sessionId`, `requestedModel`, `actualModel`, `provider`, `effort`, `attempt`, `visitCount`, and `usage` cannot be spoofed or overwritten by worker outputs.
- **Script provenance file**: Script steps have access to prior node execution records through `INTERLOCK_EXECUTION_PROVENANCE_FILE`, containing `{ [nodeId]: { visitCount, latest, history } }`.

In node settings, the **Input** section groups data selection and validation. **Source** defaults to **Previous step output**. Select **Choose fields** to reveal the field editor. Opening settings or choosing this mode alone leaves input unchanged. **Expected format** edits the input contract, which validates the selected data before execution. **Add input field** adds a named field with **Previous step output** selected by default. Choose **Node output** to select a node by its label and ID in the same execution scope. **Default if no completed output** sets `sourceDefault` for the selected node. **Original Batch item** is available inside Batch item paths. Paths select nested fields or array indices. A blank path selects the whole value.

When a node has no explicit input contract, the editor suggests a shape from its incoming output contract. It can also describe the object built by input bindings. The suggestion supplies field paths in Condition, Switch, Wait, Batch, Fetch, and binding settings, and guides new Switch case values. You can still type any path. **Use as expected format** copies the suggested shape into the node's input contract if you want runtime validation. The editor does not save inferred contracts automatically. If incoming routes disagree or an incoming source has no declared shape, it does not guess a single incoming shape. Binding fields with unknown sources remain `any`. A timeout route from an Agent carries that Agent's input, not its normal output.

Nodes with node-output bindings show a **Reads from [label]** indicator for each distinct source. In the workflow editor, clicking an indicator selects and focuses that source. Unavailable references remain visible in drafts and block publication until fixed. Renaming a node updates the indicator without changing its stored ID.

**Advanced JSON**, Raw, CLI import, and MCP accept the same bindings. An explicit `{}` supplies an empty input object. Remove the last field or set **Source** to **Previous step output** to remove bindings and restore normal input flow. Scripts still have the service's OS permissions; input bindings are a data-flow contract, not script sandboxing.

## Export and import portable bundles

Use `read_variables` for bounded metadata and dependencies and `manage_variables`
for revision-protected management. Fetch header references and Script environment
entries, including polling checks, pin protected revisions at run startup. Values
are never added implicitly to Agent assignments. Secret read-back is unavailable;
prefer the local UI or CLI stdin for entry. See [workflow variables](variables.md).

For format 4 and later, supply a `variableBindings` entry for every required ID, with
`{action:"bind",variableId:"LOCAL_ID"}` or `{action:"provision",name:"local_name"}`.
Bindings are instance-wide and same-kind; name matching never attaches credentials.
Provisioning creates an unset value. Missing values block runs. Imports cannot
redirect existing bindings or rewrite published definitions. After provisioning
and setting a value, a later import must explicitly select that existing local
value. CLI import accepts the same choices through `--variable-bindings json|@file`.

`interlock export WORKFLOW_ID`, MCP `export_workflow`, and the library and Workflow settings export the same `interlock-workflows` bundle. The highest required format wins: portable stages or board suggestions use format 11, authored alias identities use format 10, exact published prompt snapshots use format 9, lifecycle-event configuration uses format 8, model-alias requirements use format 6, schedule configuration uses format 5, variable requirements use format 4, deleted-version identities use format 3, saved prompts use format 2, and other bundles use format 1. Older readers reject unsupported newer formats. Workflow settings includes local draft edits without saving them.

A bundle contains the root workflow, its owned children, owners, and transitive dependencies from drafts and retained published versions. Event triggers with workflow scope also include their referenced source workflows. Each record includes stable identity, metadata, ownership, draft, source draft revision and retained published definitions with their original numbers. Format 3 and later can include `deletedVersions` identity hashes. Format 2 and later can include current saved prompt records. Format 4 and later carry safe required-variable metadata, never Config or Secret values, and require deliberate `variableBindings` on import. Format 5 and later can include schedule configuration with `enabled:false`, without fire history or activation/failure state. Format 6 and later can include model-alias requirements without local candidate overrides. Format 8 adds `eventTriggers` configuration with `enabled:false` and source workflow dependencies, without event payloads, delivery logs, dedupe receipts or causal chains. Missing referenced workflows or prompts block export. Format 10 adds an optional alias `reference` for authored identities that differ from the portable name. Imports retain requirements; configure a matching local alias name before starting. Format 9 adds `promptRevisions`, a deduplicated pool of exact snapshots required by retained published pins. Runs, claim tokens, archive flags, unrelated prompt history and historical run captures are excluded. Exporting an owned child includes its owner and siblings to preserve ownership.

```sh
interlock export WORKFLOW_ID > workflow.json
interlock import @workflow.json
```

Import creates missing workflows with their bundle IDs and imports their exact published pins in one transaction. Identical workflow definitions remain unchanged. Imports preserve the destination workflow's board membership and stage mapping by default. New workflows start without a board unless you choose board setup. Every included schedule or event trigger is disabled, including identical or forced reimports. Its revision advances, and automatic pause and consecutive failures clear. Schedules also reset their next slot, interval anchor, and last measured lag at import time. Event imports reset visible delivery history, pending events and last-dispatch links while retaining durable event dedupe receipts. Schedule history, schedule prior-run links, existing runs, archive flags, and published versions remain intact. Triggers absent from the bundle remain unchanged. Inspect with `read_workflow_triggers` before explicitly enabling an imported trigger. See [event trigger selection and teardown](events.md). Legacy single-definition import documents still create a new workflow each time. MCP `create_workflow` also retains creation semantics; use `import_workflows` for bundles.

To replace an existing draft, inspect the target with `get_workflow`, then pass `draftRevisions` keyed by target workflow ID to `import_workflows`. CLI `--revisions` accepts that JSON map. Source draft revisions in the bundle are informational; each engine has its own revision sequence.

```sh
interlock import @workflow.json --revisions '{"WORKFLOW_ID":3}'
interlock import @workflow.json --force
```

`force` allows draft and metadata replacement. It cannot change ownership, overwrite an existing published version with different content, or replace divergent shared prompt content. If the two engines independently published different definitions under the same ID and version, import rejects the entire bundle. Resolve that divergence explicitly before deploying. Any invalid graph, missing workflow or prompt dependency, stale draft, prompt conflict, or version conflict rolls back all bundle changes. Existing identical current prompt content reuses the local ID and revision; different current content under that ID rejects import, even with `force`. Pinned snapshots retain their exact historical IDs and revisions independently of the current prompt. Conflicting historical content or unavailable pins roll back the import. Older bundle formats remain accepted when their pins are supplied by current snapshots or retained local history. Resolve it through an explicit prompt edit before importing. Names are never used to match or merge prompt identities. Imported drafts can remain incomplete; imported published versions must pass publication validation.

UI import accepts local bundles and legacy files, or direct JSON files discovered from a public GitHub folder URL. GitHub discovery pins the branch or commit to a commit SHA and displays one choice per bundle root with its dependencies. `workflows.discoverGithub` reads and validates files without changing library data. `workflows.importGithub` re-fetches the selected direct files at that SHA and imports the entire selection atomically with no draft replacement options. A late conflict rejects all selected workflows and prompts. GitHub import never starts runs. For CLI or MCP, obtain the bundle JSON and use the bundle import operation. Replacements that need a revision map or `force` use CLI or MCP. The shared API exposes `workflows.export`, `workflows.exportDraft` for unsaved editor content, and `workflows.import`.

GitHub metadata uses the public API; file contents use raw GitHub URLs at the pinned commit. A `workflows.importGithub` server rejection starts with `Nothing imported:` and confirms that the selected set made no changes. If board setup was included, retry with the same request and key. For other uncertain imports, inspect the library before retrying, especially when legacy files create new workflows. A UI refresh error after a successful import does not roll back the operation. These GitHub operations are separate from CLI and MCP bundle import; their existing revision and force controls are unchanged.

### Choose board setup on import

Format 11 can carry named workflow stages and a board suggestion with ordered columns. Workflow definitions retain their original identities and versions. The chosen membership and stage-to-column mapping apply in the destination library.

For a bundle, call `import_workflows` with `dryRun:true` or use `interlock import @workflow.json --dry-run`. For a starter, use `list_workflows` with `source:"starters"` and its `starterId`; the plain listing names only the suggested `board`. Read `boardSetup.suggestions` for IDs, current membership, and stages. Read `boardSetup.boards` for destination IDs, revisions, and columns. The shared API includes this preview in `workflows.previewImport`. The `workflows.discoverGithub` response puts suggestions on each file and shares one `boards` list for the whole folder.

To create the suggested board, send a choice with `suggestionId`, `action:"create"`, and `expectedBoards` keyed by workflow ID. Use the preview's `currentBoardId` for each expected membership, including `null` for an unassigned workflow. To use an existing board, set `action:"existing"` and add `boardId`, `expectedRevision`, and `stageColumns`. The mapping is keyed by workflow ID and then by stage ID. A null or omitted column leaves that stage unmapped.

```json
{
  "boardSetup": {
    "requestId": "import-release-board",
    "choices": [
      {
        "suggestionId": "SUGGESTION_ID",
        "action": "create",
        "expectedBoards": { "WORKFLOW_ID": null }
      }
    ]
  }
}
```

Supply `boardSetup` beside the bundle or starter arguments in MCP. Pass the nested object to the CLI with `--board-setup`. For a starter, use the same key for both request IDs and the catalog's workflow ID in `expectedBoards` and `stageColumns`. Use a new starter copy to apply setup.

Skip a suggestion by omitting its choice. Skip all suggestions by omitting `boardSetup`. A workflow with unresolved stages can still run. Matching column names alone do not attach a workflow. Board setup and import commit together, and a retry with the same key and arguments recovers the prior result. After a stale board revision or membership error, preview again before submitting a new choice.

## Change workflow ownership

Use `preview_workflow_ownership` with an existing `id` and proposed `ownerWorkflowId`. Set the proposed owner to a library workflow ID for adoption or reparenting, or explicit `null` to release a child to the library. The shared API operations are `workflows.previewOwnership` and `workflows.setOwner`. The UI also offers **Make reusable** to release a child into a selected folder or directly into Workflows. The CLI has no ownership commands.

Preview returns `id`, `name`, `currentOwnerWorkflowId`, proposed `ownerWorkflowId`, `unchanged`, `canSetOwner`, and `blockers`. Each blocker includes `kind`, `workflowId`, `name` and `reason`; references also include `nodeId`, `nodeLabel`, and either `draft: true` or `version` with `latest`. All drafts and retained published versions are checked, including archived callers, unresolved draft pins, self-references and Workflow nodes inside Batch. Only the proposed owner may reference an owned child.

A new owner must be an unarchived library workflow different from the target. A workflow with children cannot itself become a child. Archived targets retain their archive flag. Setting the existing owner is a no-op, including an archived existing parent. Release to the library permits future reuse by other callers.

If the preview permits the move, call `set_workflow_owner` with the same target/proposed owner and `expectedOwnerWorkflowId` from that preview. Explicit null is required when the current workflow is in the library. For example:

```json
{
  "id": "CHILD_ID",
  "ownerWorkflowId": "PARENT_ID",
  "expectedOwnerWorkflowId": null
}
```

The mutation rechecks the expected owner and current reference rules inside one transaction. Stale ownership or new blockers reject without changes; preview again before retrying. The response contains `applied` and the workflow record. Effective moves update `ownerWorkflowId` and `updatedAt`. Adoption removes any folder assignment. Release defaults to the library root. Only release accepts a destination `folderId`. A no-op preserves the timestamp and folder. IDs, drafts, revisions, version numbers, cleanup identities, run history, work, events, and execution ancestry are preserved. Ownership changes do not publish or execute workflows. Releasing a child ends caller harness inheritance and removes it from the old owner’s child-scoped event triggers.

Remove foreign current references through draft editing and publication. Historical references remain blockers until the person explicitly selects obsolete caller versions for [version cleanup](version-cleanup.md), including its history-loss acknowledgment. Ownership changes never delete or rewrite those callers. Restoring a deleted foreign caller after adoption fails the usual ownership checks, even when its definition is original.

Export carries the resulting ownership and includes owners/children as usual. Fresh import preserves it. Generic updates, Raw definitions, and imports cannot change an existing workflow's ownership; `force` does not bypass that restriction. Use the dedicated move operation on the destination library when needed.

## Clone a workflow or discard draft edits

In the `author` profile, call `manage_workflow_draft` with the current `id` and `draftRevision` from `list_workflows`.

- `{"request":{"action":"clone","id":"WORKFLOW_ID","draftRevision":3}}` creates an independent, unpublished copy in the same folder. A child copies to the library root. Workflows that own children cannot be cloned. Pending Script approvals carry over, and the library’s agent approval policy applies to the copy. If a call times out, check for the copy before retrying.
- `{"request":{"action":"restore_published","id":"WORKFLOW_ID","draftRevision":3,"version":2}}` **discards saved draft edits** and restores the latest published definition, preserving the editor layout. Pass the current `latestVersion` as `version`. If the draft or publication has changed, inspect it again before deciding whether to discard it.

Both return the workflow ID, name, ownership, folder when filed, draft revision and publication state. Neither publishes a version.

## Archive, restore, or delete

MCP `update_workflow` accepts `archived: true` or `false`. CLI provides `archive ID` and `restore ID`. Archive retains history and does not cancel active runs. New direct starts require an active workflow and owner; accepted keyed replays can inspect retained runs after archive. Minimal start receipts remain after deletion to prevent old requests from recreating work; existing published invocations retain their pins.

`list_workflows` includes archived workflows by default. Pass `includeArchived: false` to hide archived workflows and children of archived owners. The owner filter remains independent.

MCP `delete_workflow` and `interlock delete ID --yes` permanently remove the workflow and its published versions, every run of that workflow, and all descendants of those runs. Descendants include Batch items, Parallel branches, and waited or detached Workflow runs, even when they execute another workflow. Their assignments and events are removed too; other workflow records and published versions remain.

If a run of the workflow has a parent run from another workflow, deletion is blocked. This includes invocation directly, inside a Batch, or in detached mode. Nothing is removed: ancestor runs, child runs, assignments, and events remain intact. External draft or published references, owned children, and active affected runs also block deletion, including active detached descendants of completed parents. Unverified Background Scripts and incomplete run history also block deletion. Resolve interrupted Scripts before trying again. Archive preserves history when deletion is blocked.

Reference errors identify every blocking workflow by name and ID, list the referencing draft and published version numbers, and state when the latest version does not reference the target. Retained historical versions still block deletion after the draft and latest stop using the target. [Explicit version cleanup](version-cleanup.md) can remove obsolete caller versions after informed agreement. Published references cannot be edited; archive the target when you want to preserve definitions and history. Owned children follow the same reference rules.

## Dispatch independent workflows

Set a Workflow node to `mode: "detached"` to start its pinned workflow and continue with `{runId, workflowId, version}`. Omit mode or use `wait` to await its result. Input validation precedes dispatch; later child failure does not change the launching step. See [Workflow execution](workflow-execution.md) for the fixed output contract and lifecycle.

`list_work` includes detached descendants, even when their parent is terminal. Root IDs describe ancestry. To operate independent work, use its own run ID. `list_runs` with `rootOnly: true` excludes detached runs, so omit that filter when finding active independent work. Ordinary `cancel_run` stops at detached relationships. Use the read-only `preview_run_cancellation` and then `cancel_run_tree` with `includeDetached: true` and a reason to cancel the selected tree, including independent descendants. See [tree cancellation and stop reconciliation](workflow-execution.md#cancel-a-run-tree). Retry failed detached runs directly; retrying a later parent step does not duplicate dispatches.

## Context continuity

Agent definitions can set `context.continuityGroup` with current context. Grouped assignment summaries, full assignments, briefings, and compact mutation `nextWork` items expose `continuity`: the run-local group, revision, expected executor/session identity (or null before first claim), and optional checkpoint reference. `claim_work` accepts `session: {executorId, sessionId}`; grouped claims require it. `renew_claim`, `submit_result`, and `fail_work` retain their token-based contracts. Failure, expiry, and `retry_run` preserve the group binding.

Use `get_context_group` for bounded claim/handoff history and `handoff_context_group` for revision-checked replacement. CLI equivalents are `context-group` and `handoff-context`; shared API operations are `runs.contextGroup` and `runs.handoffContext`. Workflow authoring, edits, and imports preserve the optional field; publication rejects fresh context combined with a group. Ungrouped definitions and responses retain their existing behavior. See [context continuity](context-continuity.md) for complete scope, bounds, and examples.

Agent executors can [check candidate results before submission](result-preflight.md) without renewing claims or advancing runs. Submission rechecks live state and returns bounded correction diagnostics when a result is rejected.

[Assignment size diagnostics](assignment-size.md) show UTF-8 byte contributions and advisory warnings before claims. Agent previews accept sample inputs and upstream outputs, with unresolved values marked unknown. Payload values are omitted from reports.

Use [fixture simulation](workflow-simulation.md) to check contracts and routes before spending model tokens on supported graphs. `workflow_simulation` groups run/get/list/capture/cancel actions. Simulation results are separate evidence from live runs and do not assess prompt or implementation quality.

## Resume externally blocked assignments

[External holds](work-holds.md) suspend one Agent assignment without consuming its failure or expiry allowance. Held work is absent from `list_work`. Briefings expose a bounded `held` list with work/run/lifecycle IDs, category, server timestamp, attempt and hold revision; `blockers` use `external_hold`. Reasons, checkpoints, payloads and claim tokens are omitted. When holds need attention, `next` is `inspect_hold`. Available work, budget gates and active claims can take precedence.

Compact mutation responses add `heldWork` only when needed. Their existing `nextCall` suggests a briefing for `inspect_hold`. Full inspection includes current blocker details and up to twenty recent historical intervals per affected assignment. Use `manage_work_hold` with `action:history` for older intervals, default twenty and maximum one hundred per page. Holds on detached runs retain their independent lifecycle IDs.

## Continue recurring work as new

A standalone workflow can opt into [continue as new](continue-as-new.md) on Exit with `continueAsNew:{maxRuns:100}`. The Exit checkpoint must match workflow inputSchema. Successors inherit the predecessor's current version, policy, and prompt capture, with fresh step history and run-local input/session scopes. Pinned chains retain their original version by default. All budget scopes count the chain; a later policy cannot reset earlier consumption.

Briefings and compact mutations include chain links. On `next:continue_as_new`, follow `nextCall` to `chain.nextRunId` instead of treating the completed predecessor as a final result. Its Exit execution stores the checkpoint; final run output is available only from a normal Exit. Existing briefings and finite waits remain scoped to one run and its children.

Use `list_runs` with `chainRootRunId` for bounded discovery, `get_run` for latest chain state, `get_run_usage` with `includeChain:true` for chain usage, and `cancel_run` with `scope:"chain"` to stop it from any member. Default `cancel_run` cancellation remains per run. Detached descendants keep running independently. For explicit whole-tree cancellation, `preview_run_cancellation` and `cancel_run_tree` follow forward chain links and can include detached descendants.

## Manage local executors

Optional workflow `executor` selects a local profile reference. Agent `executor` overrides it, `null` keeps connected-agent execution, and omission inherits the workflow. A child owned by its caller and invoked through a Workflow node, with no workflow `executor` of its own, uses the caller's effective workflow `executor` for that run, captured on the child run as `callerExecutor`; work then reports `executorSource: "caller"`. Only the harness is inherited. Optional Agent `permissions` overrides workflow `agentPermissions`, which overrides managed harness defaults with `read-only`, `standard` or `full-access`; omission inherits the next level down through the selected profile and shared default agent permissions. The captured override is exposed as `executorPermissions` on managed work. Existing definitions remain connected by default. Use `manage_executors` for bounded discovery, revision-checked saves and exact execution inspection. Pending native permission/questions and interruption recovery appear as `next:inspect_executor`, with a read-only `nextCall`. Human answers and stop confirmations must be explicit. See [operations and limits](managed-executors.md).

Library/workflow pauses use `manage_pause` for bounded discovery, independent creation and exact-ID release. Paused assignments are excluded from work lists and compact next work. Inspect `waiting.kind:pause` and use `workflowId` with the pause list to see all applicable records. Already claimed work can renew and submit; subsequent boundaries stay paused. Input submissions/revisions remain accepted, while acceptance waits. See [pause operations](work-holds.md).

## Inspect queued starts

Workflow `maxActiveRuns` and `excludeStages` control admission. `start_run` also accepts `priority`, `after`, and `onActiveExternalTask`. A successful response can have `runStatus:"queued"`, no assignments, and `waiting.kind:"admission_queue"` with position, priority, and blockers. Resume that run with a briefing or change wait. Failed or cancelled dependencies keep it queued until you cancel it and choose a new attempt. `list_runs` accepts `status:"queued"`; `cancel_run` stops waiting starts. See [start admission and task policy](idempotent-run-starts.md).

## Share files between steps

In local JavaScript Scripts, read `process.env.INTERLOCK_RUN_DIR`. In Bash use `"$INTERLOCK_RUN_DIR"`. Check that the value exists before writing. It is reserved even in minimal environments, background jobs and polling checks. A saved binding or inherited value cannot override it. Keep secrets and file contents out of step output and history. Each child or Batch item has its own folder. Repeated steps in one run share the folder.

For example, this JavaScript Script saves a note without changing the working directory.

```js
const { writeFile } = await import('node:fs/promises');
const { join } = await import('node:path');
const folder = process.env.INTERLOCK_RUN_DIR;
if (!folder) throw new Error('No run folder available');
await writeFile(join(folder, 'note.txt'), 'Review complete');
return { saved: true };
```
