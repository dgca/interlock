---
title: Automate workflows
description: Start published workflows on a schedule or after an Interlock event.
---

# Automate workflows

Automations start published workflows without a manual request. Keep the Interlock process running for them to execute.

Use a **schedule** for recurring work, such as a weekday repository review. Choose an interval or cron schedule, a timezone, and the workflow input. Decide whether overlapping runs should skip, queue, or run together. New UI schedules skip missed occurrences by default, including while Interlock is closed.

Use an **Interlock event** to respond to run transitions, such as completion, failure, or a need for attention. The target workflow receives event data and can perform follow-up work.

Manage both kinds in **Automations**. New automations can be saved disabled or enabled when created. Inspect **Activity** for occurrence and delivery outcomes, then open the linked run to see its progress and result. A started or queued run has not necessarily completed.

To start runs from GitHub issues, begin with the [GitHub issue intake starter](https://github.com/dgca/interlock/blob/main/docs/integration-starters.md).

Build and test the target [workflow](build-workflow.md) before enabling recurring starts. If an automation pauses or work waits, inspect its warning and the run's [waiting reason](troubleshooting.md).

## Mark runs as routine

For a frequent poll, select **Mark runs as routine** to hide completed runs without pending attention from the main **Runs** view and library [Report](reports.md) by default. Choose **Show routine** to include them.

Waited workflows, Batch items and Parallel branches inherit the setting recorded on the parent run, even after you edit the automation. **Start and continue** breaks that inheritance. Work started separately through the runs API stays independent, and an event handler uses its own trigger setting.

## Review access before enabling

When a workflow or one of its children uses Full access, a permission policy or workspace hooks, Interlock saves the automation disabled until you approve. Check the inputs, agent permissions and hooks, then select the trust checkbox and choose **Approve and enable**. Full access lets an agent run commands outside the worktree with your user privileges.

Interlock checks access before each new start. Existing automations that need review pause before starting more work. Open **Automations → Needs attention**, choose **Resume automation** and review the changes. Queued and running work continues. See [automation access and approval scope](https://github.com/dgca/interlock/blob/main/docs/automations.md#review-access-before-enabling).
