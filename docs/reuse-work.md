---
title: Reuse work
description: Start from existing procedures and share workflows, prompts, and configuration.
---

# Reuse work

Keep repeated procedures, instructions and settings in one place so every workflow can use them. This page covers starters, Workflow steps and child workflows, importing workflows, imported Scripts, syncing with a repository folder, board setup on import, saved prompts and variables.

## Start from a workflow

The starter picker offers ready-made procedures, such as the **SDLC workflow**, which plans, builds and reviews a software change. An added starter becomes your own copy. Adding one does not start a run or replace an existing workflow. See [Starter workflows](starter-workflows.md).

To reuse a procedure inside another workflow, add a **Workflow** step that invokes it. For example, several procedures can share one review workflow instead of each keeping a copy of its steps. Choose whether the caller waits for its result or starts it independently.

## Find a workflow

**Workflows** opens in **Browse**. Open a folder to see its workflows, or choose **All workflows** for a single list that includes children. The **Location** column links to the folder or parent. Choose the workflow name to edit it.

**Search all workflows** searches across folders. Try a workflow name, description, folder name or parent's name. For example, searching for `Release review` also finds its children. Switch to **Archived** to see archived matches. Clear the search to return to your previous view.

The back arrow retraces how you opened a workflow. For example, open a workflow in a folder, then follow a step to a shared workflow. Back returns to the first workflow, and Back again returns to the folder. If you followed a link from **Dependencies**, Back returns to that tab. Hover over the arrow to see the destination.

If you opened a direct link, Back takes you to **Workflows**. Choose **Workflows** in the sidebar at any time to start again with an empty search.

## Organize workflows in folders

Choose **New folder** beside **Browse**. Open it and choose **New workflow** to create a workflow there. To file an existing workflow, open its actions, choose **Move to** and select a folder. Select **Workflows** to move it out of a folder.

Use the folder menu to rename or remove a folder. Removing a folder returns its workflows to **Workflows**. Moving a workflow leaves its children, version pins and run history intact. Folders have one level and are local to the library. Agents can also [manage folders through MCP](https://github.com/dgca/interlock/blob/main/docs/agent-workflows.md#organize-workflows-with-mcp).

## Check dependencies

Open **Dependencies** to see which workflows a workflow **Uses** and which workflows it is **Used by**. **Uses** shows the latest published version, or the saved draft if you haven't published yet. **Used by** shows calls from the latest published version of each caller, including archived workflows. Check the step and pinned version before updating a shared workflow. Two callers can use different versions of the same workflow. **Child workflows** lists everything the parent owns, including unused drafts.

### Update a step to a newer version

For example, the **Review plan** step in SDLC uses Plan review v1. Publishing Plan review v2 leaves that step on v1. You can keep using v1 for as long as you need.

1. In SDLC, select **v2 available** on the step or in **Dependencies → Uses**. This opens the step settings.
2. Check **Pinned version**. Choose **Use v2**, then **Apply changes** to update that step in the editor.
3. Choose **Save draft** to keep the edit. Publish SDLC when you want the new version to take effect for runs of the latest SDLC version.

## Create a child workflow

A child workflow is a helper that belongs to one parent. Open the parent's **Child workflows** tab to browse just its children.

1. In the parent, open **Add node**, choose **Workflow**, select **Create new** and enter a workflow name. Under **Which workflows can call it?**, choose the current workflow only.
2. Choose **Save and create child**. Interlock saves the parent draft with the new node and opens the child editor.
3. Edit and publish the child.
4. Choose **Return to [parent name] and use v1**. Interlock saves the first version on that step in the parent draft and takes you back to the parent.
5. Connect the node and publish the parent.

You can also create a child from the **Child workflows** tab with **New child**, without adding a node. Save or discard Raw edits before creating a child.

- A draft can reference an unpublished child, but publication is blocked until the reference has a version.
- Later child publications do not change existing pins. Choose a newer version in the [calling workflow](#update-a-step-to-a-newer-version).
- Only the owner can reference a child. A child can invoke library workflows but cannot own or reference other children.
- A child without its own **Default Agent executor** runs on its owner's harness when the owner invokes it. Its own permissions, model and effort still apply. See [Managed Agent execution](https://github.com/dgca/interlock/blob/main/docs/managed-executors.md).
- The **Child of** link in the editor header opens the owner. The back arrow returns to the view you came from. Each child has its own URL and **Runs** tab.

The UI cannot yet move a workflow between parents or clone a parent with its children. Parent clone is disabled, and a parent with children cannot be deleted: delete unreferenced children first. Agents can adopt, reparent or release workflows over MCP while keeping their IDs and history; see [ownership changes](https://github.com/dgca/interlock/blob/main/docs/agent-workflows.md#change-workflow-ownership).

## Share a workflow

When adding a **Workflow** step, choose **Use existing** to select a workflow and version. To create a shared workflow from the step, choose **Create new** → **Any workflow**, pick a location and choose **Save and create**. After the first publication, choose **Return to [caller name] and use v1** to save the version on the calling step. If you leave without choosing it, open the step in the caller and choose a version before publishing.

To share an existing child, open its actions and choose **Make reusable**. Choose a destination and review the effects before confirming. For example, if SDLC uses Plan review v1 and v2 is available, SDLC still calls v1 after the move. The workflow keeps its identity, published versions and history. It leaves **Child workflows** and other workflows can now call it.

A released child stops inheriting its parent's Agent executor. If it relies on that executor, check the workflow's **Default Agent executor** and the version the parent calls. [Automations that include a parent's children](https://github.com/dgca/interlock/blob/main/docs/events.md#configuration) also stop matching this workflow through that parent. Existing children stay with their parents until you explicitly change ownership.

## Publish a shared workflow and its dependents

Ordinary publication, including **Review & publish**, keeps the version pins of every workflow that calls the published one. To advance the callers too, publish with cascade:

```sh
interlock publish CHILD_ID --cascade
```

MCP `publish_workflow` accepts `{"id": "CHILD_ID", "cascade": true}`, and the shared API accepts the same option.

- The cascade follows references in each workflow's latest published definition, including archived workflows and Workflow steps inside Batches.
- It republishes each dependent once, children before parents, and leaves unrelated pins alone. Draft-only workflows and references found only in older versions are not included.
- Every dependent draft must match its latest published definition. Publish or discard definition edits first.
- A dependency cycle or any validation failure rejects the whole operation, including the requested publication.
- Dependent drafts get new revisions, so an editor holding an older draft must reload before saving.

Existing versions keep their exact pins, and existing runs stay pinned unless their [run version policy](https://github.com/dgca/interlock/blob/main/docs/workflow-execution.md#move-a-run-to-a-newer-version) accepts the new version at a safe boundary. New runs use the new versions; starting an explicit older version still uses its original dependencies. Contracts are checked during execution, so test changed child behavior before cascading it.

To preview and apply a whole bundle from a repository, use `interlock import bundle.json --dry-run`, then `interlock import bundle.json --publish --cascade`; see the [workflow commands](cli.md#workflows).

## Import workflows

Open **Workflows → Import**. The dialog opens on bundled **Starters** and also accepts a public GitHub folder, a local file, or pasted JSON. Every source shows a preview first, and importing never starts a run.

1. Choose **GitHub folder**, paste an HTTPS `github.com/OWNER/REPO/tree/REF/FOLDER` link and choose **Find workflows**. Branch names with slashes and commit links work.
2. Review each workflow's description, source file and dependencies. Included dependencies are listed under a disclosure. For each workflow with Agent steps, the review also shows the agent permission level they would run with here and where it comes from, for example **Full access · from AI Settings**.
3. Select the workflows and choose **Import workflow**, or **Import N workflows** for several.

For **Paste JSON**, paste a legacy workflow or portable bundle and choose **Preview workflow**. Invalid JSON and validation errors keep your text so you can correct it. **Local file** uses the same import rules unless the host disables it.

Importing one workflow opens it. Importing several returns to the library with the new workflows highlighted.

### What import keeps and rejects

- Selections import together. An invalid selection, or an existing workflow with different draft content, metadata, ownership, published version or saved prompt, rejects the whole selection and changes nothing.
- Portable bundles keep their IDs and pins. Legacy files create a new workflow each time.
- Identical definitions are unchanged, and draft position-only differences update only the saved layout.
- Reimport keeps the workflow's board membership.
- Every included schedule is disabled and its revision advances, even on an identical reimport. Schedules left out of the bundle are unchanged. See [workflow schedules](https://github.com/dgca/interlock/blob/main/docs/schedules.md).
- Variable-bearing bundles need a local binding, or explicit unset provisioning, in the preview. Config and Secret values are never exported. See [workflow variables](https://github.com/dgca/interlock/blob/main/docs/variables.md).

### GitHub folder limits

| Limit        | Value                                                                           |
| ------------ | ------------------------------------------------------------------------------- |
| Repositories | Public only. Private access, recursion and automatic updates are not supported. |
| Files        | Direct JSON files in the folder, at most 50                                     |
| Size         | 2 MiB per response or file                                                      |
| Timeout      | 60 seconds per request                                                          |

Discovery pins the preview to a commit. Invalid files cannot be selected but do not hide valid ones. Rate-limit messages include retry timing when GitHub provides it.

If an import response is lost, check the library before retrying, especially for legacy files: the import may have completed. A confirmed rejection says **Nothing imported**.

## Approve imported Scripts

Script steps and polling Script checks run as your user. Interlock asks a person before an imported Script runs for the first time.

1. Before you import, read every Script in the import preview.
2. When a run reaches an imported Script, it waits on a **Needs attention** request that shows the code.
3. Choose **Approve and run**, or run `interlock approve-script RUN_ID EXECUTION_ID`.

Approval covers that exact code in that workflow. Later runs, and edits you make, do not ask again. Workflows and Scripts that existed before this check was added stay approved.

### Choose which Scripts need approval

Open **AI Settings → Execution settings → Script approval**, or run `interlock script-approval` to read the setting and `interlock script-approval MODE` to change it.

| Option                         | CLI mode             | Which Scripts wait                                                                            |
| ------------------------------ | -------------------- | --------------------------------------------------------------------------------------------- |
| **Imported Scripts**           | `imports`            | Scripts from imported workflows. Scripts you or a connected agent write run without approval. |
| **Imported and agent Scripts** | `imports_and_agents` | Also Script content an agent adds or changes over MCP.                                        |
| **Off**                        | `off`                | None. Every Script runs without approval.                                                     |

Only a person can approve Scripts or change this setting; MCP callers are refused.

### Permission policies

A workflow [permission policy](permission-policy.md) from an import, or one an agent writes over MCP, waits the same way under any setting except **Off**. A new run holds at its entry with an **Approve permission policy** request. `interlock approve-script` approves it too.

To review a published policy or workspace hooks **before enabling automation**, use the CLI with administrator access to the engine that will run it. MCP callers cannot perform this approval.

1. Run `interlock policy inspect WORKFLOW_ID` for the workflow that owns the policy. Check the latest published version, permission level, rules, repository, base ref, branch template, and hook code and environment in `scope`. Review each helper separately. Its rules can apply in a caller’s managed worktree. Allow rules apply only under Standard permissions. Hooks can require approval at any permission level. Check inherited settings and Agent overrides too.
2. If the state is `pending` and you accept that scope, run `interlock policy approve WORKFLOW_ID VERSION HASH` with the exact version and hash you reviewed. If either changed, inspect again. The command never publishes a draft.
3. Inspect again to confirm `approved`. A policy that needs no approval shows `not_required`. With approval switched off, the state is `disabled`.

Approval covers the policy and included hooks in this workflow. Identical Script content shares the same approval within a workflow. Other Scripts keep their own approval state. Matching holds in existing runs can resume on the next engine tick. No new run starts.

### Workspace hooks

An agent-written hook on its own requires approval under **Imported and agent Scripts**. A review of a pending policy also covers its included hooks.

Hooks of a [managed Git workspace](https://github.com/dgca/interlock/blob/main/docs/managed-workspaces.md#hooks) are Scripts for approval too. An imported hook that is not yet approved holds the run at its entry with an **Approve workspace hook** request, and no worktree is created until a person approves it.

## Sync workflows with a repository folder

Sync keeps workflow files in a folder of your repository, so you can review workflow changes in pull requests. Publishing writes a file; a changed file, for example after `git pull`, updates the draft.

1. Pick or create a folder in your repository, for example `workflows`. Interlock does not create it.
2. Set `syncDir` in the [operator config](cli.md#operator-config-file) to the folder's absolute path, or start Interlock with `INTERLOCK_SYNC_DIR` set to the folder:

   ```sh
   INTERLOCK_SYNC_DIR=./workflows interlock
   ```

3. Publish a workflow. Interlock writes it to `<workflow ID>.json`.
4. Commit the file and open a pull request as usual.

Sync is off when neither setting selects a folder.

### What publishing writes

- Each publish writes the workflow as a portable bundle to `<workflow ID>.json`, or to the file that already holds it.
- Keys are sorted and indented, so Git diffs show only what changed.
- A file holds the draft and what it references: names of required variables (never values, so Secrets stay local), saved prompts and Agent presets.
- Versions, triggers and run history stay local.
- Publishing replaces a file only when it holds exactly what Interlock last wrote or loaded. Any other edit to the file is kept and reported.
- The sync folder cannot be the folder that holds the [operator config file](cli.md#operator-config-file). Interlock refuses to start when the file is found there.

### What a changed file does

When a file changes, Interlock imports it into the draft with the same rules as any import:

- ownership is checked;
- saved prompts are not overwritten;
- changed Scripts wait for [approval](#approve-imported-scripts);
- a variable it does not know is added without a value.

It never publishes, starts runs or enables triggers. Writing a file does not import it again.

### Problems and conflicts

A problem never changes the draft. Interlock keeps the last good draft and reports the file name and reason under **Runs → Needs attention**. Fixing the file clears the report.

| Situation                                                                     | What happens                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File is not valid JSON, not a valid bundle, or cannot be imported             | Reported; the draft is unchanged.                                                                                                                                                                                           |
| File is a symbolic link, or larger than 5 MiB                                 | Not read; reported.                                                                                                                                                                                                         |
| The draft has unpublished edits (including a rename) and the file changed too | The file is not imported. Publish the draft or undo its edits to load the file, or restore the file. Publishing keeps your edits as a version, does not overwrite the changed file, and then loads the file into the draft. |
| Two files hold the same workflow                                              | Neither is imported until one is removed.                                                                                                                                                                                   |
| A file is deleted                                                             | The workflow stays. The next publish writes the file again.                                                                                                                                                                 |
| The folder does not exist                                                     | Reported. Interlock checks again every few seconds.                                                                                                                                                                         |

When sync is first turned on, a name or description that differs from the file counts as an unpublished edit.

## Set up a board during import

An import can suggest a board for its workflows. In the browser, use **Board setup** in the import preview; see [Boards](workflow-boards.md#set-up-a-board-during-import) for the choices.

From the CLI, preview suggestions with `interlock import @workflow.json --dry-run` (or `interlock starters`), then pass a setup file with `--board-setup`. See the [workflow commands](cli.md#workflows).

```json
{
  "requestId": "import-board-1",
  "choices": [
    {
      "suggestionId": "SUGGESTION_ID",
      "action": "create",
      "expectedBoards": { "WORKFLOW_ID": null }
    }
  ]
}
```

- Each choice names a `suggestionId` and `expectedBoards`: the current board ID, or `null`, keyed by workflow ID.
- `action: "create"` creates the suggested board. An optional `name` renames it.
- `action: "existing"` also needs `boardId`, `expectedRevision` and `stageColumns`, keyed by workflow ID and then stage ID.

## Share instructions

Saved **Prompts** hold instructions that Agent steps can reuse. Keep shared review criteria in a saved prompt, and describe the specific assignment on each step.

Runs capture the prompt revisions they use. Editing a prompt can update future runs without changing what active runs already captured. Published workflows can also pin prompt revisions.

## Reuse configuration and secrets

**Variables** hold reusable configuration values and credentials. Reference them explicitly in Script environments or Fetch headers. Agents do not receive saved variables automatically.

Use a **Secret** for credentials. Secret values cannot be read back, so rotate one by replacing its value. Keep credentials out of prompts, workflow inputs and returned results.

Continue with [Build workflows](build-workflow.md) or [Run agents](agents.md).
