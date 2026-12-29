# Create and reuse saved prompts

## Create instructions

1. Open **Prompts** in the sidebar and select **New prompt**.
2. Enter a name and Markdown instructions. Add a description if it helps you find the prompt.
3. Select **Create prompt**. The page opens the saved prompt. Use **Save changes** for later edits, or **Discard changes** to return to saved content.

If Interlock cannot confirm creation, the editor keeps your submitted text. Select **Retry creation** to recover the saved prompt or complete the original request. If you leave the page, check the Prompts library before creating it again.

The editor lists workflows that reference the prompt, including drafts and published versions. It asks before you leave with unsaved edits. If Interlock cannot confirm an update, select **Check saved prompt** to compare the stored revision with what you submitted. If someone changes the prompt while you edit, select **Load latest** and confirm before replacing your text with the latest revision. If a saved prompt's details fail to refresh, **Retry prompt details** repeats the read.

## Attach prompts to an Agent node

1. Open the Agent node's settings.
2. Use **Saved prompts** to select one or more prompts. Move them up or down to set their order.
3. Open **View instructions** to inspect a selection. Add this step's specific work in **Task instructions**.
4. Select **Apply changes**, then save and publish the workflow.

Each new Agent assignment starts its composed prompt with an Interlock brief that identifies the work as a workflow step and explains how to finish or report a blocker. Saved prompt sections follow the brief and precede the node's task instructions. The existing Context controls still govern session isolation and required capabilities. Saved instructions do not provide tools or skills, change input or output contracts, or control the external agent's system prompt. Check the selected prompts for contradictory instructions before running.

## Apply improvements centrally

Editing a saved prompt changes the guidance used by future runs of workflows that capture current revisions. Publish-pinned versions keep their selected revisions. Published definitions keep the same prompt IDs.

Each workflow invocation captures current content when it starts, or the selected published revisions when prompt pinning is enabled. Later Agent steps, loops, claim recovery, retries, and server restart keep that content. Batch items and Parallel branches inherit it. A Workflow node starts a separate run that captures current instructions at its own startup, subject to its published prompt pins. A parent and child can use different revisions if a prompt changes between their start times. Detached workflows follow the same rule.

### Opt-in prompt pinning at publish

In workflow settings, turn on **Pin saved prompts when publishing**, then apply the change and publish a new version. CLI, MCP, and Raw JSON authoring use `pinPromptsAtPublish: true` in the workflow definition:

- When publishing a workflow version with `pinPromptsAtPublish: true`, Interlock captures the exact current `revision` of every referenced saved prompt into the immutable `WorkflowVersion.pinnedPromptRevisions`.
- Runs of that published workflow version capture those exact pinned prompt revisions and content at run startup, instead of floating to newer saved prompt revisions.
- If a pinned prompt revision is missing, starting a run fails with a descriptive error.
- Workflows that omit or set `pinPromptsAtPublish: false` continue to float to the latest saved revisions when runs start.

A [run version move](workflow-execution.md#move-a-run-to-a-newer-version) preserves its existing capture unless the operator explicitly requests `recapturePrompts: true`. Recapture follows the target version's publish pins, so it can select an older retained revision even when newer saved content exists. A target requiring an uncaptured prompt blocks the move until explicit recapture.

Open **Captured prompts** in run inspection to see the actual content and revisions. Agent assignments show the composed instructions and their saved prompt revisions. MCP `get_prompt` supports bounded revision history and exact revision reads. History restoration UI and prompt pinning in individual nodes are outside the current scope.

## Remove an unused prompt

Open the prompt, choose **Delete** in its header, and confirm. Any draft or published workflow version reference blocks deletion and identifies the dependent workflows. Removing a reference from the latest draft does not remove it from historical published versions. Deleting an unused prompt keeps historical captured run instructions available.

## Transfer workflows and prompts

Workflow exports include current content for every referenced saved prompt across drafts, published versions, dependencies, and owned children. Schedule-bearing bundles use format version 5 with disabled schedule configuration and any prompt or variable dependencies. Other variable-bearing bundles use format version 4 with safe requirements and deliberate local binding. Other prompt-bearing bundles use format version 2 and require a version of Interlock that supports Prompts. Bundles with deleted workflow version identities use format 3, with prompts when needed. Other prompt-free bundles keep format 1.

Import preserves shared IDs. Identical content reuses the local prompt and revision. Different current content under the same ID rejects the entire import, even with the workflow `force` option. Resolve the shared content deliberately through a prompt edit before importing. Format 9 bundles include the exact historical prompt snapshots required by retained published pins. Other prompt history and historical run captures stay local. Import retains those exact identities without changing an identical current prompt. Missing pinned snapshots or different content at the same historical revision reject the whole import. Later edits allocate above all retained revisions. See [portable bundles](agent-workflows.md#export-and-import-portable-bundles).

Importing a previously deleted prompt creates a revision newer than its retained local history. A genuinely new ID keeps the bundle's revision. Historical content remains unchanged, and subsequent edits continue from the imported current revision.

## Use prompts through MCP

Discover IDs with `list_prompts` and inspect content and usage with `get_prompt`. Use `create_prompt`, revision-protected `update_prompt`, and guarded `delete_prompt` for management.

Give `create_prompt` a nonblank `requestId` of up to 120 characters to make creation retryable. After losing a response, send the same key and content to recover the current saved prompt. The same key with changed content or a missing prompt returns an error. Omit the key for an independent creation.

An Agent definition can include:

```json
{
  "id": "research",
  "kind": "agent",
  "label": "Research",
  "promptIds": ["saved-prompt-id"],
  "prompt": "Research the supplied topic and return your findings."
}
```

Use a real ID returned by the prompt library. Missing IDs block publication and startup, while incomplete drafts remain saveable. Full work discovery and claims include the composed assignment `prompt` and captured `savedPrompts`; `get_run` includes `promptSnapshots`. Summary discovery and run briefings omit instruction bodies. Execute the assignment's captured guidance instead of reloading newer content.

Workflow comparisons capture current saved prompts once by default. Optional per-side complete revision manifests select retained historical content instead. Queued samples, Batch items and invoked workflows use their side's retained capture. This differs from ordinary runs capturing at each workflow invocation. Reports identify both sides and their differences without instruction bodies. See [exact comparison configurations](workflow-testbench.md#select-exact-side-configurations).
