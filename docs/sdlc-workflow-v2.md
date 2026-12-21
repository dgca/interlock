# Use the SDLC workflow

The **SDLC workflow** starter takes a software change from a request to a reviewed commit, and optionally a pull request. It is three workflows: **SDLC workflow** plans, builds and delivers; **Plan review** reviews a plan with fresh context; **Change review** runs the check commands and then reviews the change with fresh context. It replaced the [original SDLC workflow](sdlc-workflow.md) in the starter picker; your copies of the original are unchanged.

## Add it

Open **Workflows → Import → Starters**, select **SDLC workflow**, choose whether to set up the suggested board, and choose **Add to library**. From the CLI: `interlock import-starter sdlc`. The earlier ID `sdlc-v2` still works. Nothing runs.

Each import publishes a new SDLC copy and its own copies of Plan review and Change review, owned by it and pinned to their version 1. Edit a helper and publish it, then update the SDLC step's pinned version to use your change. **Add another copy** creates another set of three. Each workflow keeps a permanent starter identity, so the picker finds your copy later; shipped template changes never overwrite it.

The steps need a coding agent with file access, Git and the repository's tools: a [managed executor](managed-executors.md) or a [connected agent](connect-harness.md). The plan and change reviewers need fresh context: a new session or an isolated subagent. Pull requests need the [GitHub CLI](https://cli.github.com/) signed in, or an agent with the repository's own tooling and credentials. See [Open the pull request](#open-the-pull-request).

To run it unattended, open the SDLC workflow's **Workflow settings**, choose a harness as **Default Agent executor**, and publish. Plan review and Change review set no executor of their own, so they use the SDLC workflow's harness; you do not need to set it on them or re-pin them.

## Start a change

```json
{
  "request": "Fix the importer dropping board membership on reimport (issue #403).",
  "repoPath": "/Users/me/code/app"
}
```

| Input             | Behavior                                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `request`         | Required. What to change and why. Paste the issue text when there is one.                                                                      |
| `repoPath`        | Absolute path of the Git checkout. Required unless the workflow gives each run its own Git worktree, which then takes precedence.              |
| `size`            | `small` (default): plan, build, review. `standard`: adds a spec and an independent plan review before any code.                                |
| `issue`           | Optional issue URL or identifier, used for naming and in the pull request.                                                                     |
| `baseRef`         | Commit or branch to start from. Defaults to the checkout's `HEAD`.                                                                             |
| `taskDir`         | Directory for the spec and plan, relative to the checkout. Defaults to `.tasks/<slug>`.                                                        |
| `reviewPolicy`    | `auto` (default) asks a person only when the plan has open decisions or review cannot settle it. `always` asks a person to approve every plan. |
| `createPr`        | `false` by default. `true` pushes the branch and opens a pull request after the change passes review.                                          |
| `checkCommands`   | Up to six commands Interlock runs before each Change review. Omit this input to use the plan's commands. Pass `[]` to skip those checks.       |
| `commitArtifacts` | `false` by default. `true` commits the spec and plan with the change.                                                                          |

## How a change moves

1. **Setup.** A Script resolves the checkout, the base commit and the task folder. No agent is needed.
2. **Spec and plan.** One author session (`author` continuity group) writes the acceptance criteria in the plan for small changes and in the spec for standard changes. The plan links each task and its verification to those criteria by ID. The author proposes checks if you omitted `checkCommands`. Open decisions go to a person.
3. **Plan approval.** A plan without open decisions goes to the build (small, `auto`) or to **Plan review** (standard). A request for changes goes back to planning even if the reviewer lists no major findings. At the review limit a person decides. Approval covers only the plan text shown.
4. **Build.** The author session implements and commits. It runs only focused tests, because Change review runs the full checks. If it needs a decision on scope, public behavior, compatibility or authorization, it returns its questions and a person answers in a text field.
5. **Change review.** The `checks` Script runs the selected commands at the built commit and retries each failure once. A fresh reviewer checks the diff and the evidence for each criterion, flags passes on retry as flaky, and reports concrete defects. On later rounds the reviewer verifies earlier fixes by finding ID and can focus on the changed areas when fixes are local. A Script applies the verdict rules. Each finding has an owner:
   - `implementation` findings go back to the build, which reports a resolution for each.
   - `plan` findings go back to planning.
   - `environment` findings, for checks that fail for reasons the change did not cause, need proof and never hold the change.

   Delivery requires an explicit `pass`. A review must list at least one criterion and verify every listed criterion. Each round carries omitted criteria forward as unverified and keeps prior findings open until the reviewer resolves them by ID. A `revise` verdict holds delivery even when the reviewer lists no major findings.

   Notes that only apply after delivery, such as the pull request description, are limitations starting with "For delivery:", not findings.

6. **Delivery.** A Script confirms the checkout is still at the reviewed commit. With `createPr`, an agent writes the pull request's title and description, and a Script pushes the branch and opens it with `gh`. If the Script cannot, the agent opens it instead. Nothing waits for CI; the [pull request watcher](pr-watcher.md) can take over from there.

### Limits

Every loop has a limit, and a person decides what happens next:

| Loop                  | Limit | Then                                                                     |
| --------------------- | ----- | ------------------------------------------------------------------------ |
| Plan reviews          | 2     | Plan approval: approve as it stands, request changes or stop.            |
| Build question rounds | 3     | The limit checkpoint: continue with the build's recommendations or stop. |
| Review rounds         | 3     | The limit checkpoint: allow three more rounds or stop.                   |
| Failed check commands | 1     | Retry per command; the reviewer then judges the failure.                 |

Review rounds and question rounds share one checkpoint, **Continue past the limit?**, which shows why it was reached. Agent results that break their contract are rejected with diagnostics and corrected under the same claim; contracts avoid `allOf`, conditionals and lookaround so every harness can satisfy them.

## Read the result

`outcome` says what was delivered and `verification` what was proven:

| Field                      | Values                                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `outcome`                  | `local_complete`, `pr_created`, `delivery_blocked` (ends the run as `failed` when a pull request was requested but not opened) or `stopped`. |
| `verification`             | `passed` when the reviewed commit passed review, `incomplete` when the change stopped first.                                                 |
| `branch`, `reviewedCommit` | Where the reviewed change is.                                                                                                                |
| `prUrl`                    | The pull request, or `null`.                                                                                                                 |
| `limitations`              | Minor findings left open, missing checks, "The pull request's own CI had not finished when this workflow ended.", and the reviewer's notes.  |

## Open the pull request

With `createPr: true`, delivery takes three steps after the reviewed commit is confirmed:

1. **Write the pull request.** An agent reads the repository's pull request template and returns a title and description, and optionally draft, labels, reviewers and a base branch. It is told not to push, run `gh` or use the network.
2. **Push and open the pull request.** A Script checks again that the checkout is at the reviewed commit with no uncommitted changes to tracked files. It pushes the branch and runs `gh pr create` in the checkout, so `gh` finds the repository from its Git remote, on github.com or a GitHub Enterprise host. If the branch already has an open pull request, the Script pushes to it and returns that one, leaving its title and description as they were.
3. **Fallback.** When the Script cannot deliver, the agent opens the pull request as earlier versions did, and the result's `limitations` say why. The agent is told never to force-push and never to push to the base or default branch.

Nothing waits for CI. The task folder is removed with the run's worktree, so the description does not point reviewers at files in it.

### When the agent takes over

The Script hands delivery to the agent in these cases:

| Reason                           | How the Script tells                                                                                                                   |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `gh` is missing                  | `gh` is not on the `PATH` Interlock runs Scripts with.                                                                                 |
| `gh` is not signed in            | `gh auth status --hostname HOST` fails for github.com or a `*.ghe.com` host.                                                           |
| The remote is not GitHub         | No remote, several remotes and none is `origin`, or a local path.                                                                      |
| The host is unknown              | `gh` is not signed in to the remote's host. It may not be GitHub, or it may be an ssh host alias such as `git@github-work:owner/repo`. |
| The target repository is unclear | Another remote is on the same host, as with a fork, or `branch.<name>.pushRemote` or `remote.pushDefault` names another remote.        |
| The push is rejected             | `git push` fails or times out, for example a protected branch, a hook or missing push credentials.                                     |

### When delivery is blocked

These route to the **Delivery blocked** Exit (`outcome: "failed"`), so the run ends as `failed` in **Runs**, keeps its structured output (`outcome: "delivery_blocked"` and the reason in `limitations`), and keeps its worktree when worktree retention is set to keep on failure. Nothing is pushed, and the agent does not take over:

- The branch is the pull request's base branch, the remote's default branch, or, without a worktree of its own or its caller's, the branch the run started on.
- The remote's URL or push URL changed after the run started. Setup records them before any agent runs.
- The checkout moved or changed while the description was written.
- `gh pr list` or `gh pr create` fails, or times out, for another reason.

A checkout with uncommitted changes to tracked files at **Confirm the reviewed commit** fails that step, and the run fails there, as it does when the checkout is not at the reviewed commit.

### What the result notes

`limitations` also lists:

- untracked files outside the task folder, with the first five paths, because they are not in the pull request;
- a reused pull request whose base branch or draft state differs from what the description asked for;
- an error `gh` reported after it opened the pull request, for example an unknown label.

### Reference

The Script pushes `refs/heads/BRANCH:refs/heads/BRANCH` to the remote setup recorded: the branch's own remote, else `origin`, else the only remote. The explicit refspec keeps a `remote.<name>.push` mapping from redirecting or forcing it.

The Script has 240 seconds for all its commands, at most 45 seconds each, inside the step's 300-second timeout. A command that runs out of time ends in a fallback or a block, never a killed step.

Git, ssh and `gh` never prompt. Without your own `GIT_SSH_COMMAND` or `GIT_SSH`, ssh runs with `BatchMode=yes`. A step that needs a password fails instead.

It runs in the minimal [server environment](architecture.md#scripts-and-interruptions), plus the names Git and `gh` need:

- `USER`, `TMPDIR`, `XDG_CONFIG_HOME`
- SSH: `SSH_AUTH_SOCK`, `GIT_SSH`, `GIT_SSH_COMMAND`
- Certificates: `GIT_SSL_CAINFO`, `SSL_CERT_FILE`, `SSL_CERT_DIR`
- `gh`: `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN`, `GH_CONFIG_DIR`
- Proxies: `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY`, `NO_PROXY` and their lowercase forms

Change the list in the Script's **Server environment** control.

The Script is part of the starter, so like the starter's other Scripts it runs on its first run without approval. A copy imported from `workflows/sdlc-v2.json` as a file waits for [Script approval](reuse-work.md#approve-imported-scripts) first.

## Test your edits

Each workflow can be checked with [fixture simulation](workflow-simulation.md), including the Human input steps: a `kind: "input"` fixture supplies the person's answer. Interlock's own saved cases, in `tests/fixtures/sdlc-v2-suites.json` in the repository, traverse every edge of all three workflows; each entry is keyed by the bundle ID of the workflow it tests. Save an entry with `save_test_suite` against your copy of that workflow and run it after an edit.

## Run with few approvals

The quickest way is **Full access**. It is the level when no default agent permissions are chosen; you can also choose it in **AI Settings → Execution settings → Default agent permissions**, or when you first enable a harness. SDLC, **Plan review** and **Change review** set no level of their own, so they follow it and run without asking. Full access removes the harness sandbox and approval prompts, so use it only on a repository you trust. Copies imported before this change set **Standard** on the workflow; switch their **Agent permissions** to **Use default** to follow the default.

To keep approvals but skip routine ones, choose **Standard** as the default (or on the workflow) and use the permission policy below.

Under **Standard**, every Agent action asks a person, but the check commands Interlock runs before each review do not: they run as a Script with your permissions, not as an Agent action. When the plan chooses them and `reviewPolicy` is `auto` on a small change, nobody sees them before they run. Pin them with the `checkCommands` input, or use `reviewPolicy: "always"` to approve each plan first; plan approval lists the commands.

A managed Agent session with **Standard** permissions asks a person before it edits a file or runs a command. The starter ships a conservative [permission policy](permission-policy.md) on **SDLC workflow** and a narrower, read-only one on **Plan review** and **Change review**. SDLC's allows routine reading, editing and Git bookkeeping without asking; the reviewers' allow reading and read-only Git commands (`git status`, `git diff *`, `git log *`) under **Standard** so a reviewer still asks before it edits anything. Setting **Agent permissions: Read only** forbids shell commands on Claude Code and Pi (even commands in the workflow's permission policy), so keep **Standard** when you want the reviewers' policy to run Git inspection commands. A policy applies only inside a run's own [Git worktree](managed-workspaces.md), so turn that on first:

1. Open **SDLC workflow**, then **Workflow settings**.
2. Turn on **Give each run its own Git worktree** and enter the absolute path of your repository. Keep the branch template's `{runId}`.
3. Publish.

Each run then works on its own `interlock/<run id>` branch in a worktree under the Interlock data folder, and the builder commits on that branch. Plan review and Change review run in the same worktree, because invoked workflows share their caller's. `repoPath` is not needed while the setting is on. Without it, supply `repoPath`; every Agent action then asks, as before.

When the run finishes, Interlock removes the worktree and keeps the branch. Planning notes in the task folder are untracked unless `commitArtifacts` is on; if the repository does not ignore that folder, Interlock keeps the worktree instead of deleting them. Ignore the folder (for example `.tasks/`) or remove the kept worktree yourself.

### First run

The bundled starter's policies apply on its first run without an approval step. Approval is needed when a policy arrives another way: a run of a copy imported from `workflows/sdlc-v2.json`, or a run after an agent changed a policy or the worktree setting over MCP, waits at its entry with an **Approve permission policy** request in **Review**. Your own edit in **Workflow settings** applies without approval.

### What the policies allow

| Rule                                                                                                                                                                               | SDLC | Plan review and Change review | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `read`                                                                                                                                                                             | Yes  | Yes                           | Agents read files only inside the worktree.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `edit`                                                                                                                                                                             | Yes  | No                            | The author writes the spec, plan and code. A reviewer must not change what it reviews. Interlock always asks before anything under `.git` is edited.                                                                                                                                                                                                                                                                                                                     |
| `git status`, `git diff`, `git log` (with or without arguments), `git show *`, `git blame *`, `git rev-parse *`, `git ls-files *`, `git merge-base *`, `git branch --show-current` | Yes  | Yes                           | Read-only Git. They run a program only if your own Git configuration names one (an external diff or text conversion), which an agent cannot edit under this policy. Interlock asks for `--ext-diff`, `-c` and `-C`.                                                                                                                                                                                                                                                      |
| `git add *`, `git commit *`                                                                                                                                                        | Yes  | No                            | The builder commits its work for review. Reviewers do not commit. `git commit` runs the repository's commit hooks. If your hooks live in the tree (for example `core.hooksPath` set to `.husky`), an agent can edit them and they run on its next commit: that is code execution. Remove `git commit *` for such repositories, or accept it. The delivery Script's `git push` runs pre-push hooks the same way, with your Git and GitHub credentials in its environment. |
| `ls`, `pwd`, `cat *`, `head *`, `tail *`, `wc *`, `rg *`, `grep *`, `find *`                                                                                                       | Yes  | Yes                           | Reading and searching. Every path argument must stay inside the worktree. Interlock asks for `find -exec`, `-delete` and `-fprint`, and `rg --pre`.                                                                                                                                                                                                                                                                                                                      |

None of the policies has a rule for package managers, test runners, `node`, `sed`, `awk` or `git push`: each can run arbitrary code (`pnpm test` runs whatever the repository's test script does, `sed` has an `e` command). `git grep` is also left out, because its `-O` option opens files with a program you name. When an agent runs a focused test, it asks. No agent needs to push: a Script opens the pull request, and an agent pushes only when that Script falls back to it.

The workflows avoid most of those requests by design:

- Change review's `checks` Script runs your supplied commands or, if omitted, the plan's commands. Scripts run with Interlock's permissions without asking for approval. The builder runs focused tests. The reviewer needs a concrete reason to rerun a passing check.
- Every agent is told to run plain commands: no heredocs, `$` variables or command substitution, `cd`, `bash -c` or background jobs, and no files outside the repository such as `/tmp`. Interlock asks for all of those. Agents read with `cat`, `head`, `tail`, `rg` or `git show` rather than `sed` or `awk`.
- Every file the workflow writes stays in the worktree: notes and scratch files go in the task folder.

To allow your repository's own commands, add rules such as `{ "kind": "command", "pattern": "pnpm test *" }` in **Workflow settings → Permission policy**. Treat each as code execution: an agent that can edit files can change what the command runs. See [the policy's limits](permission-policy.md#limits).

Without the worktree setting, a run must start from a checkout with no uncommitted changes to tracked files, so the checks test what was committed; the setup step refuses otherwise. A review round whose check commands were skipped cannot pass, and the result never reports `verification: "passed"` for it.

## Compare v2 with the original

A paired live run on the same brief shows whether v2 earns its place. Interlock has not made one yet. To run one:

1. **Repositories.** Make two clones of the target repository at the same commit, one per arm, so the arms never share a checkout.
2. **Workflows.** Add the SDLC starter, which is v2, and import the original from `workflows/sdlc.json` and publish it. In the v1 copy, change nothing. In the v2 SDLC copy, turn on **Give each run its own Git worktree** with the v2 clone as the repository and the shared commit as the start ref, and publish. Leave the shipped policies as they are.
3. **Executor.** Use one managed profile for both arms, for example Codex with model `gpt-6.1-sol`, effort `medium` and **Standard** permissions, and select it as the executor of v1, v2 SDLC, Plan review and Change review.
4. **Start** each arm with MCP `start_run` (or `interlock start`) and the same brief:

   v1:

   ```json
   {
     "workflowId": "V1_WORKFLOW_ID",
     "requestId": "sdlc-compare-v1-1",
     "tags": { "experiment": "sdlc-v2", "arm": "v1" },
     "input": {
       "request": "BRIEF",
       "repoPath": "/path/to/clone-v1",
       "taskDir": ".tasks/compare",
       "reviewPolicy": "auto",
       "createPr": false
     },
     "budget": {
       "scope": "tree",
       "limits": {
         "claims": { "max": 30, "warnAt": 24 },
         "cost": {
           "currency": "USD",
           "threshold": { "max": 5000000, "warnAt": 4000000 }
         }
       }
     }
   }
   ```

   v2: the same, with `"workflowId": "V2_SDLC_WORKFLOW_ID"`, `"requestId": "sdlc-compare-v2-1"`, `"arm": "v2"`, no `repoPath` (the worktree setting supplies the checkout) and `"size": "small"` or `"standard"` to match the brief.

   `scope: "tree"` counts Plan review and Change review runs too. The cost maximum is in millionths of the currency: `5000000` is USD 5. `unknownUsage` defaults to `allow`. Claude Code and Codex costs are derived from token counts with the run's price table; see [run budgets](run-budgets.md).

5. **Answer requests** in **Runs → Needs attention** as a person would. Approve routine permission requests only after reading them; answer workflow questions the same way in both arms.
6. **Freeze and probe.** When both runs end, check each arm's final commit with the same independent probe: a test or script written for the brief that neither workflow saw.

Compare, per arm:

| Measure                           | Where                                                                                   |
| --------------------------------- | --------------------------------------------------------------------------------------- |
| Accepted by the independent probe | Your probe, run at each arm's final commit.                                             |
| Approvals asked and auto-allowed  | `workflow_report` `approvals` (the report's **Permission approvals** section), per run. |
| Tokens and cost                   | `get_run_usage`: input, cached input and output tokens, and reported or derived cost.   |
| Review rounds                     | The number of `review` (v1) or `changeReview` (v2) executions in `get_run` `full:true`. |
| Assignments                       | `get_run_budget`: the claim count against the 30-claim limit.                           |
| Wall time                         | The run's start and end times in `get_run`; note separately how long it waited for you. |

A long run's `get_run` response can drop older executions above 64 KiB; pass `full: true` to count every round.

A run that reaches its budget waits and appears in **Runs → Needs attention** as **Run budget reached**. Record that as the arm's outcome rather than raising the limit.

## Existing libraries

Existing copies keep their prompts and delivery steps when you upgrade Interlock. In copies added before Script delivery, an agent pushes and opens the pull request, and its description may still point reviewers at the task folder. To use the shorter agent instructions and current delivery steps, choose **Add another copy** and move your edits to it.

Adding this starter never changes copies of the original SDLC workflow. The picker does not count an original copy as a copy of this starter, so it offers **Add to library**; a copy added earlier as SDLC workflow v2 shows **Open workflow**. See [starter workflows](starter-workflows.md).
