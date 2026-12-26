# Automations

Open **Automations** in the sidebar to see triggers across workflows. Search by automation or workflow name, filter by workflow, or choose **All**, **Enabled**, **Disabled**, and **Needs attention**. Status counts follow the workflow and search filters. **Needs attention** includes enabled automations with an automatic failure pause or excessive schedule lag.

## Create an automation

1. Choose **New automation**.
2. Choose **Schedule** or **Interlock event**.
3. Name the automation and set its timing or source events.
4. Choose the workflow to start.
5. For schedules, enter workflow inputs using the selected workflow's contract.
6. Leave **Enable when created** off to save disabled. Turn it on to enable immediately when no access review is needed. If a review is required, Interlock saves the automation disabled and opens the review.
7. Choose **Create**.

Creation opens the saved automation. Enablement requires a published, unarchived target workflow. Failed immediate enablement creates no automation and keeps your form values.

If Interlock cannot confirm creation, check **Automations** for the saved automation before starting another draft.

Schedules offer intervals and five-field cron with an IANA timezone. Preview shows upcoming times. Choose whether overlapping runs skip the occurrence, queue one run, or overlap. New UI schedules skip missed occurrences, including while Interlock is closed. Existing missed-fire policies remain unchanged when edited. See [schedule behavior](schedules.md).

Schedule inputs use exact contract property keys even when the form displays a friendly title. A field titled Repository with key `repository` saves `{ "repository": "dgca/interlock" }`. Numbers and booleans retain their JSON types. Complex fields use JSON entry. Existing schedule metadata bindings remain intact. Top-level bound fields are read-only; nested bindings leave their containing JSON editable. Schedule metadata replaces only the bound paths at runtime, preserving literal sibling values.

Interlock events watch one workflow, optionally its owned children, or any workflow. Choose completed, failed, cancelled, needs-attention, or stalled transitions. Terminal events can wait until source work has stopped. The target receives a compact event object rather than manually entered schedule inputs. See [event input](events.md#event-input-and-causal-chains) for fields and exclusions.

Set **Run title** to give each run started by the automation a title in Boards and Runs. The shared API and MCP trigger config use `runTitle`.

## Mark runs as routine

For frequent checks such as a sync every five minutes, select **Mark runs as routine** (`config.routine: true`). The main **Runs** view and library [Report](reports.md) hide completed routine runs by default unless they need attention. Choose **Show routine** to include them. Failed, cancelled and active runs remain eligible.

Interlock records the setting when it creates a run. Waited workflows, Batch items, Parallel branches, Agent tool calls and continue-as-new successors inherit it, even if you edit the trigger before they start. Retries keep the original routine flag. Editing the trigger leaves history unchanged.

Inheritance stops at **Start and continue**. The detached workflow and its descendants run independently. A poll that starts work through the runs API also leaves that work independent. An event handler uses its own trigger setting.

## Review access before enabling

A schedule or event handler needs review when its published workflow or a pinned child can use Full access, a permission policy or workspace hooks. This includes inherited permissions and eligible fallback harnesses. A Full access agent can run commands with your user privileges outside the worktree. Check which inputs and event sources you trust before opting in.

1. Open the saved automation and turn on **Enabled**, or choose **Resume automation** for a paused trigger.
2. Check each workflow version, agent permission, command rule and workspace hook. Pending policy and hook approvals also apply to other runs of the same workflow with the same content. Ordinary Scripts and polling checks retain their own approval checks.
3. Select the trust checkbox and choose **Approve and enable** or **Approve and resume**. Leaving the review without approving keeps the trigger disabled or paused. If the configuration changes while you review it, reopen the review.

Existing automations without a required approval pause before their next unattended start. Editing an approved automation or changing its published target or effective access can also pause future starts. Open **Automations → Needs attention** to review it again. Resuming keeps named holds in place. A missed schedule using `run_once` can fire immediately.

Review applies at admission. It does not stop or change already queued or running work. Managed steps in those runs can still pick up current harness settings when they start. Live variable values, unpinned prompt text and future event data are outside the access snapshot.

For a trigger that requires review, create it disabled through the CLI or MCP and have a person enable it in the UI. With access tokens, approval requires admin scope. Neither an agent nor an ordinary enable request can grant this approval.

## Inspect and change

**Activity** shows scheduled occurrences or deliveries and their admission outcomes. Started or queued does not mean a run completed successfully. Open the linked run for its result. **Settings** shows saved configuration. **Edit** changes a schedule or workflow-handler event, preserving advanced settings not exposed by the form.

If another client saves first, choose **Load latest** and confirm before replacing your edits. To leave the editor, select **Back to automation** and confirm that you want to discard your draft.

If Interlock cannot confirm an update, use **Load latest** to check the saved automation revision.

Use the **Enabled** switch in the detail header to change the saved setting. Turning it off opens a confirmation; cancelling or a rejected save preserves the previous setting. Disabling stops future starts and preserves active and queued runs. The switch is unavailable while saving. An enabled automation can still be automatically paused. Its pause warning offers **Resume automation**, which clears its automatic pause and failure count. Named library or workflow pause holds remain in force. Choose **Delete** in the detail header to remove the automation and its visible activity history while preserving existing runs and durable start/event receipts.

Use **Automations** in the sidebar and filter by workflow when needed. Old workflow trigger links redirect to the global list or the exact saved automation.
