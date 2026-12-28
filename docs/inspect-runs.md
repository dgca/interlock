---
title: Inspect and manage runs
description: Follow progress, inspect step data, and resolve waiting or failed work.
---

# Inspect and manage runs

The run inspector shows what a run did, what it is waiting for, and what each step received and returned. Use it to follow progress and to decide what to do when a run stops.

Open **Runs** and select a run. **Active** lists unfinished runs. **History** lists completed, failed and cancelled runs. A workflow's **Runs** tab shows only that workflow's runs.

Select the count beside **Runs** to open **Needs attention** directly. On small screens, select the count in the header or open **Menu** to find **Runs**. The count includes individual requests, so a run with several requests can count more than once in the sidebar. If **Active** is empty and something needs review, you can also open **Needs attention** from there.

In the list view, **Open requests** shows each decision separately. Select the review action to open the exact step, or the run title to inspect the parent. Use **Next** within a run to see additional requests. Tab counts and list pages count runs.

When several failed runs of the same workflow version need recovery on a page, expand or collapse them together. Use the start time and run ID to choose **Review recovery** for a specific run. Automation alerts have their own **Inspect automation** link.

On desktop, select a request notification to open the specific request, even if it belongs to a child run. Failure notifications open the failed run. The Dock badge counts distinct runs needing attention.

## Verify a failed Fetch

A timeout or lost connection can leave the server processing a request after the run fails. In **Review recovery**, use the Fetch node, attempt, start time, HTTP method and path to identify the request. Check the remote service’s logs or ask its owner. Leave recovery open if you can’t verify that processing ended.

Once you’ve verified the stop, select the checkbox. **Release reservation** frees the listed resource for waiting work. If the step held no resources, **Confirm request stopped** clears the recovery request.

Confirmation does not schedule a retry. **An already queued retry can start immediately when you release its reservation.** Use **Open run** to check for a pending retry and verify whether the service already made the requested change.

## Follow the work

The inspector shows the path the run took and its current status. Select a step execution to see its input, output and any error. A step that repeats has several executions, so check which visit you are reading.

Read the waiting reason before you act. A run may be waiting for an agent, an external answer, a timer, or a resource another step holds. Waiting does not always mean something is wrong.

For agents that Interlock launches, **Runs → Needs attention** collects the requests that need a person:

- permission requests and questions
- model selection
- recovery checks
- runs blocked by their [budget](run-budgets.md)

Open a request to review what the agent wants to do. **Allow once** covers only that request. **Approve and run** for a permission policy covers future runs of the same workflow with the same configuration. Expand **Show all commands** to inspect every pattern before deciding.

After a decision, check the receipt or open the next request for that run. Reopening an answered request shows the recorded decision. Use **Open run** for the execution timeline. See [Run agents](agents.md).

**Activity** opens at the current execution. Expand a Parallel visit to inspect its paths, including queued paths in attached workflows. A path can fail before its first step starts. Selecting an earlier visit or scrolling back pauses following. Use **Jump to current** to resume. On smaller screens select a row to open its details, then use **Back to activity** to return. A finished run can show its result first.

**Graph** keeps your viewport when you change tabs. Selecting a pending node leaves your last recorded Activity selection intact. If a published version was removed, use **View activity** to read stored executions.

Review requests above the tabs. When several steps need an answer, check the owner and step in the menu before opening a request. For connected work, **Copy instructions for agent** shares directions without taking a claim. Open the step for assignment JSON and any available manual claim controls.

## Find run files

Open **Run details → Files**. **Copy path** copies a path on the engine host. In a connected local Mac app, **Open folder** opens that registered folder in Finder. The Git worktree has its own location and lifecycle. Below Files, inspect run information, tags, reported usage and captured context. Include child runs in usage when you need their contributions.

Older runs may have no folder. An unavailable folder can mean the library moved or the directory changed. Check the original location and permissions. Interlock only reports cleanup after confirmed removal. A retry after cleanup starts with an empty folder. See [Run folder retention](https://github.com/dgca/interlock/blob/main/docs/history-cleanup.md#run-folder-retention).

## Inspect a connected Agent

When an external agent claims the assignment, open the step to see who claimed it, the lease end time, and the assignment. Send guidance in the conversation where the agent claimed the work. Messaging depends on how the step runs, regardless of who started the workflow.

## Inspect a managed Agent

Select the Agent step and open **Conversation** to read the captured messages and tool activity. History controls appear when there are more messages. Use the attempt selector to read earlier attempts. Open **Agent actions** to stop the current agent.

**Details** shows the session, the prompt and context, execution data, and transcript storage limits.

To guide a supported active session, type in **Message agent**:

- Accepted delivery means the harness received the message.
- Unknown delivery needs a status check. Interlock never resends it automatically.
- Guidance does not approve a pending permission request or answer a question.

Transcripts have their own capacity and age limits, separate from run-history retention. See [transcripts and operator messages](https://github.com/dgca/interlock/blob/main/docs/managed-executors.md#transcripts-and-operator-messages) for supported harnesses, storage safeguards, and CLI and MCP operations.

## Pause, cancel, or retry

- Pause a workflow to stop new work at execution boundaries. Work already running can finish. Resuming the workflow clears its workflow-scoped pauses; library-wide pauses can still block it.
- **Run actions → Cancel run…** previews the active runs that will stop. Independent runs keep going unless you select **Include detached descendants**. Affected chains cannot continue or retry. Enter a reason, then choose **Confirm cancellation**. Close the preview to leave everything running.
- **Retry failed step** resumes the failed step even when you’re inspecting a different step. Inspect the error first and confirm that any uncertain external process has stopped.

For a Script or a Fetch that sends POST, PUT, PATCH or DELETE, the inspector asks you to confirm the retry. Check the step name, workflow version and run ID, then verify what changed in the files or service. Select **Retry step** only if it’s safe to repeat the operation.

The inspector also asks when a retry can switch to a newer compatible version, since the operation may change. These checks include attached child runs that resume with their parent. You still need to resolve any [Fetch recovery](#verify-a-failed-fetch) or Script reconciliation request.

If the retry response is lost, the inspector refreshes the run. If that refresh fails, select **Retry run details** to check the latest attempt before requesting another retry.

## Read a large run from the CLI or MCP

`interlock run RUN_ID` and MCP `get_run` return the full inspection while it is under 64 KiB. Above that, the response is shortened:

- The workflow definition and large fields are left out. IDs, status and timestamps always stay.
- Long errors are cut short, and child runs are listed as references.
- If it is still too large, only the most recent executions, events and descendants are kept.

`omitted` lists what was left out and how to read it, and `compacted` gives the full size. Read one step's input, output or result with MCP `get_run_result`. For the complete response, add `--full` to the CLI command or `full: true` to `get_run`:

```sh
interlock run RUN_ID --full
```

The run page in the browser always loads everything.

## Next

- [Troubleshooting](troubleshooting.md) for recovery guidance.
- [Reports](reports.md) to compare behavior across runs.
