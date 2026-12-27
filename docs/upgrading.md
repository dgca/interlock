---
title: Upgrading
description: Install a new Interlock version, understand database upgrades, and restore a backup.
---

# Upgrade Interlock

Upgrading keeps the existing Mac library and split credential paths. To relocate data separately, see [Change the Mac data location](installation.md#change-the-mac-data-location).

Upgrading installs a new package and lets Interlock upgrade its database on the next start. This page covers the install, what the database upgrade does, how to go back, and release changes that need action from you.

## Install an update

The Mac app checks at launch and hourly while it runs, even with the window closed. To check sooner, choose **Interlock → Check for Updates…** or click the menu bar icon and choose **Check for Updates…**.

After the background download, open **Update ready** in the sidebar. Save your edits, then choose **Restart now**. If the app is running workflows, choose **Restart after runs**. Choose **Later** to install on quit. See [desktop restart options](installation.md#install-an-update) for how to cancel a queued restart.

For the CLI, follow these steps.

1. Stop the running Interlock server with Ctrl+C.
2. Record the installed version:

   ```sh
   interlock --version
   ```

3. Install the update:

   ```sh
   npm install -g @type_of/interlock@latest
   ```

4. Start `interlock` with the same data directory, `--db`, and `--workdir` settings as before.

The macOS desktop app shares the database with the CLI. After the app applies a schema upgrade, an older `interlock` from npm will not open the database until you update it too.

Only one server can use a database at a time. A second server started on the same database exits with an error naming it.

### What happens on the first start

Interlock checks the database before it seeds a starter, resumes runs or accepts requests. If the schema needs an upgrade:

1. It writes a SQLite backup beside the database.
2. It applies all pending migrations in one transaction.
3. It prints the backup path.

If the backup or a migration fails, startup stops with an error. A failed migration rolls back its changes, and the error includes the backup path.

Schema upgrades are one-way. Interlock does not run reverse migrations, and a version that predates your schema refuses to open the database:

```text
Cannot open Interlock database /path/to/interlock.db. Database schema 22 is newer than this Interlock supports (20). Install a newer Interlock version or restore a backup with its matching version.
```

Older releases without this guard may still open a newer database, so always revert with a matching backup.

### Where the database and backups live

| Copy        | Default database                          |
| ----------- | ----------------------------------------- |
| Installed   | `~/.interlock/interlock.db`               |
| Development | `.interlock/interlock.db` in the checkout |

With `INTERLOCK_DATA_DIR` set, both copies default to `<data-dir>/interlock.db`. `--db` or `INTERLOCK_DB` overrides that path. Backups go in `<database-path>.backups/<timestamp>-v<old>-to-v<new>-<unique>/interlock.db`.

- Backups are made only when an existing database needs a migration. Fresh databases and ordinary restarts make none.
- Backups stay until you remove them. Keep the backup and the previous package version until you have checked the upgrade.
- A backup covers database state only, not files written by scripts or changes to external services.

### Move an install into a data directory

Setting `INTERLOCK_DATA_DIR` uses the files already in that directory. Interlock leaves the previous files in place. To bring them across, use an empty destination and copy the state while the engine is stopped.

1. Finish active runs and wait for background Scripts and local Git trials to stop. Use `interlock doctor` to record the current paths if your version reports them. For older versions, see the defaults in [engine state locations](https://github.com/dgca/interlock/blob/main/docs/architecture.md#engine-state-locations) and [protected-value keys](https://github.com/dgca/interlock/blob/main/docs/variables.md#back-up-or-restore-protected-values).
2. Stop every engine using the database, including the desktop app. Create the destination at an absolute path with mode `0700`.
3. Copy the database to `<data-dir>/interlock.db`. If SQLite left `-wal` or `-shm` files, copy them with the matching new base name. Keep your old copy and any schema backups until you verify the move.
4. Copy the original vault key with its filename to `<data-dir>/keys/`, and copy the original `api-token` to the same folder. Use mode `0700` for the key directory and `0600` for both files. If you use `INTERLOCK_SECRET_KEY_FILE`, keep pointing it at the original key or update it to the copied key's absolute path. In legacy mode a key override also moved the token beside the key.
5. If the original spool exists, copy its contents into `<data-dir>/script-spool/` and preserve owner-only permissions. Keep retained Git worktrees and trial artifacts at their original paths if you need to access them from past runs. Use Git to preserve local work on their branches before removing retained worktrees. New runs use the new `workspaces/` folder.
6. If you use the default [operator config file](cli.md#operator-config-file), copy it to `<data-dir>/config.json`. If you use `INTERLOCK_CONFIG`, keep pointing it at the absolute path you want the engine to use.
7. Set `INTERLOCK_DATA_DIR` for the engine, CLI, and stdio bridge. Clear database overrides if you want to use the database you copied to `interlock.db`. Start Interlock, run `interlock doctor`, and check that an existing workflow and its protected values are available.

Git records each worktree's absolute path. Before you move or rename a data directory that holds retained or active worktrees, preserve their work on branches and remove them, or run `git worktree repair` in each repository afterwards. If you open a different database with the same data directory, startup leaves the worktrees the earlier database made in `workspaces/`. Remove them yourself once you no longer need them.

### If the server will not start

- If the error names an operator config file, correct the reported problem and restart. Existing flags and environment variables still work without a config file. An explicit `INTERLOCK_CONFIG` path must point to a readable file.
- Startup checks whether the port is taken before it opens the database. Find the listener with `lsof -nP -iTCP:4310 -sTCP:LISTEN`, changing the port if needed.
- A locked-database error names the path and suggests stopping other instances.
- If a process was suspended with Ctrl+Z, `kill -CONT <pid>` lets it handle a pending termination signal.
- A separate engine needs both a different port and a different database.

## Restore an instance backup

Snapshots created with `interlock backup <destination>` use the `INTERLOCK_DATA_DIR` directory layout (`interlock.db`, `keys/`, optional `script-spool/`, and optional `config.json`). To restore one onto a fresh volume or machine:

1. Stop any running Interlock engine that uses the target data directory.
2. Prepare a fresh, empty target directory with mode `0700` (for example `/var/lib/interlock`). Do not unpack a backup over an existing `interlock.db` that still has `-wal` or `-shm` sidecar files.
3. Copy the backup contents into the target directory while preserving permissions (`0700` for directories and `0600` for `interlock.db`, `keys/*`, `config.json`, and `script-spool/*`), for example:

   ```sh
   cp -a /path/to/backup/. /var/lib/interlock/
   ```

4. Start Interlock with `INTERLOCK_DATA_DIR=/var/lib/interlock` (clearing `INTERLOCK_DB` or `INTERLOCK_SECRET_KEY_FILE` if you previously used legacy overrides, since the backup places the database at `interlock.db` and the vault key at `keys/<vault-id>.key`).
5. Run `interlock doctor` and verify workflows, runs, and protected variables are accessible.

## Restore a pre-upgrade backup

Restoring replaces the database with the snapshot. Changes made after the snapshot are lost. Stop every server using the database first.

1. Find the backup's `interlock.db` path in the startup output or the database's `.backups` directory. Ignore any `.partial` file left by an interrupted backup.
2. Move the current database and any matching `-wal` and `-shm` files together into a separate directory. Do not copy a backup over a database that still has old sidecar files beside it.
3. Copy the backup to the original database path. Leave the backup itself in place.
4. Install the package version you recorded before upgrading, for example:

   ```sh
   npm install -g @type_of/interlock@0.1.3
   ```

5. Start Interlock with the same database path and working directory.

## Changes that need action

### Disabled variables are deleted in 0.3.0

Workflow variables no longer have an enabled or disabled state. Upgrading to 0.3.0 deletes every variable that is disabled at that moment, together with its stored values and portable bindings.

Before upgrading, find the disabled variables. The `doctor` warning exists only in 0.2.18 and later, so upgrade to the latest 0.2.x first:

1. Install the latest 0.2.x and start it:

   ```sh
   npm install -g @type_of/interlock@0.2
   ```

2. Run:

   ```sh
   interlock doctor
   ```

3. Read each `0.3.0 upgrade: disabled variable` warning. It names the variable and the workflow drafts and versions that reference it.
4. To keep a variable, enable it. **Variables** has no enable control in 0.2.x, so use its ID and current revision from `interlock variables read '{"action":"inspect","id":"VARIABLE_ID"}'`:

   ```sh
   interlock variables manage '{"action":"update","id":"VARIABLE_ID","expectedRevision":1,"enabled":true}'
   ```

5. Run `interlock doctor` again until it reports no disabled variables, or only ones you want deleted.

On any 0.2.x release with variables (0.2.12 and later), you can list them instead and look for `"enabled": false`:

```sh
interlock variables read '{"action":"list","limit":100}'
```

The list returns at most 100 variables. If `truncated` is `true`, repeat with `"offset":100`, then 200, and so on. Releases before 0.2.12 have no variables.

After the upgrade:

- Workflows that referenced a deleted variable report it as missing. Create or bind a variable and select it in the step.
- A run that captured a deleted variable fails at the step that uses it. Retrying keeps failing, even if you create a variable with the same identity. Start a new run instead.
- API, CLI and MCP variable updates that send `enabled` are rejected. Delete a variable to stop its use. Variable metadata no longer includes `enabled`, and its `availability` is never `disabled`.
- `interlock doctor` no longer checks for disabled variables.
- Exporting a workflow fails with `Variable … is missing` while its draft or retained versions reference a deleted variable. Sync folder write-back fails the same way. Both work again once the variable is provisioned or bound.
- With `INTERLOCK_SYNC_DIR` set, the next file import provisions an unset variable with the deleted variable's identity. `doctor` then reports it as unset rather than missing. No value comes back.
- The pre-upgrade backup still holds the deleted values. To recover a variable you forgot, restore the backup on 0.2.x, enable the variable, and upgrade again.

The upgrade is schema 23. See [the schema table](#database-schema-changes).

### Managed agents default to Full access

After upgrading, managed Agents whose harness and workflow set no permission level run with **Full access** until you choose a default. Full access runs commands and edits files without asking; the harness sandbox and approval prompts are off. This includes harnesses saved with the original **Standard** value, which every harness started with, and harnesses stored with the older `ask` value, which is read the same way.

Custom integrations whose profile sets no level now receive `full-access` where they received `standard`. An integration that asks for approval only under Standard stops asking until you set a level on it.

To keep approvals, do one of these:

- Select **Standard** in **Settings → Execution → Default agent permissions** and save. **Not set (Full access)** there means no default is chosen yet.
- Set **Standard** on a harness in **Settings → Harnesses → Permissions**.
- Set **Standard** in a workflow's **Agent permissions**.

Explicit levels keep winning: a workflow's or harness's **Standard** or **Read only**, and Agent preset permissions. Work that already captured a level keeps it.

### MCP response defaults in 0.2

Interlock 0.2 changed the default responses of three MCP tools. In 0.1, omitted options return full inspection or assignments. In 0.2, they return summaries. Execution rules, stored workflows, UI responses and CLI responses are unchanged.

| Tool            | Keep full responses  | Summary response                                                                                  |
| --------------- | -------------------- | ------------------------------------------------------------------------------------------------- |
| `start_run`     | Add `detail: "full"` | `runId`, `runStatus`, cursor, bounded next work, and suggested next call                          |
| `submit_result` | Add `detail: "full"` | Continuation fields plus `workId` and `workRunId`                                                 |
| `list_work`     | Add `fields: "full"` | Assignment identity, labels, ancestry, context requirements, attempts, and any unclaimed deadline |

To move to the summary defaults:

1. Replace reads of `response.run.id` and `response.run.status` with `response.runId` and `response.runStatus`.
2. Read final output with `get_run_result`, failure details with `get_run_briefing`, and full inspection with `get_run`.
3. Update saved scripts and agent instructions.
4. Restart the upgraded server, and refresh the client's discovered tools if it caches descriptions or schemas.

Details:

- Explicit full options work in 0.1.20 and 0.2, so consumers can add them before upgrading. `claim_work` returns the complete assignment in both versions.
- In a submission, `runId` identifies the continuation lifecycle and `workRunId` the immediate assignment run. Ordinary children continue at their outermost ordinary ancestor; detached work stops at its nearest detached ancestor.
- `nextCall` suggests a read-only call, or is null when claiming needs your own identity and capabilities.
- Do not repeat `start_run` to get more detail: it creates another run.
- This change needs no database migration. See the [summary execution flow](https://github.com/dgca/interlock/blob/main/docs/agent-workflows.md#continue-with-compact-mutation-responses).

### Script node timeouts

New Script nodes that omit `timeoutMs` use 60 seconds. Saved drafts and published versions keep their stored timeouts, including the earlier 30-second default.

Set `timeoutMs: 30000` explicitly when importing or submitting an older raw definition that needs the earlier timing. A timeout above 120 seconds needs a release that supports the one-hour ceiling.

### Script execution context

Scripts and Script checks receive execution context in `INTERLOCK_` environment variables. If a script reads a service-supplied variable that now has a [context name](https://github.com/dgca/interlock/blob/main/docs/architecture.md#script-execution-context), move that value to a name outside `INTERLOCK_` and update the script. Explicit saved variable bindings take precedence.

### Bundled starters

Upgrades no longer add workflows automatically. Existing workflows, versions and runs stay, including earlier seeded SDLC copies.

Find bundled procedures in **Workflows → Import → Starters**, or with `interlock starters`. Deleting a copy leaves it absent until you import it again. Copy tracking and import receipts need no schema conversion, and portable bundles leave them out. See [starter workflows](starter-workflows.md).

### Workflow variables

Existing workflows and history need no value or key migration, and variable-free workflows behave as before.

- Startup creates no encryption key until the first variable value is stored.
- Values are stored as encrypted revisions, with a separate owner-only key file. Back up that key separately from database backups.
- Portable format 4 contains references and safe requirements, never values or keys. Earlier readers cannot use variable references.

See [workflow variables](https://github.com/dgca/interlock/blob/main/docs/variables.md) for provisioning, capture and restore.

### Claim leases

- New claims store an optional `claimLeaseSeconds` and reuse it when a renewal omits its duration.
- Existing claims need no conversion. A renewal without a duration uses 300 seconds. To keep that behavior for new claims, pass `leaseSeconds: 300` explicitly.
- Summary ancestry is derived from existing runs without a database rewrite.

### Agent expiry budgets

Optional Agent `maxLeaseExpiries` separates the lease-expiry budget from the explicit-failure budget, for work created with that published setting. Leaving it out keeps the combined attempt budget.

Counters and hashed expiry receipts need no database rewrite. Existing assignments without receipts cannot identify an old token as expired. Restart after upgrading, and refresh cached MCP tool definitions to discover the compact authoring options.

### Continuity groups and model tiers

- Optional Agent continuity groups add bindings and claim and handoff history without converting existing workflows or active ungrouped claims. Export and import carry the declarations without run session identities.
- Optional Agent model tiers and claim selections add compatible fields without a database rewrite. Existing attempts keep unknown attribution. Portable exports include tiers but not attempt declarations or usage.
- Restart Interlock and refresh MCP discovery to use the group operations, `context.tier` and claim `modelSelection`.

## Database schema changes

Every upgrade below takes the normal pre-upgrade backup first. Definitions, version pins, run history and ownership are kept unless the row says otherwise.

| Schema | Change                                                                                                                                                                                                                                                                                                                                                          |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2      | Indexes for finding runs by workflow, status and creation time.                                                                                                                                                                                                                                                                                                 |
| 3      | Continuation revisions and a parent-run index. Existing runs start at revision zero and get a revision when their state or assignments change. Restarting resets continuation cursors: fetch the returned snapshot and continue with its new cursor.                                                                                                            |
| 4      | Indexes for assignment status, owning run, resource admission, run chains and run-scoped documents. Needs extra disk space and takes longer on large databases. No manual steps or new retention limits.                                                                                                                                                        |
| 5      | Scheduling metadata for pending comparisons and active runs, kept in the same transaction as comparison and run writes, including retries and trial cleanup. Backfills existing state. [Manual history cleanup](https://github.com/dgca/interlock/blob/main/docs/history-cleanup.md) becomes available after restart; the upgrade itself never deletes history. |
| 6      | Index for managed Agent attention.                                                                                                                                                                                                                                                                                                                              |
| 7      | Index for the Runs list. Run records and execution history keep their format. Needs extra disk space and may take longer on large histories.                                                                                                                                                                                                                    |
| 8–11   | Indexes for pause holds, the admission queue, schedules and trigger fires, and unresolved stalls.                                                                                                                                                                                                                                                               |
| 12–13  | Indexes for webhook and event deliveries, and tracking of active background steps.                                                                                                                                                                                                                                                                              |
| 14     | Table of run tags for tag filters.                                                                                                                                                                                                                                                                                                                              |
| 15, 16 | Remove features that only existed in development builds. See [Development databases](#upgrading-unreleased-development-databases).                                                                                                                                                                                                                              |
| 17     | Tables for managed Agent transcripts.                                                                                                                                                                                                                                                                                                                           |
| 18     | Indexes for open Human input requests, uncertain background steps and board stage entries. Integration-owned External input waits are kept.                                                                                                                                                                                                                     |
| 19     | Tables for current run and assignment state, backfilled from existing records. Execution history, assignments and published definitions are kept.                                                                                                                                                                                                               |
| 20     | Index for Script approvals. Scripts already in drafts and published versions are recorded as approved.                                                                                                                                                                                                                                                          |
| 21     | Moves each run's step executions out of the run record into their own table. See below.                                                                                                                                                                                                                                                                         |
| 22     | Index of finished runs by finish time, which boards use to show the most recently finished runs. No stored data changes.                                                                                                                                                                                                                                        |
| 23     | One-way. Deletes variables that are disabled, with their stored values and bindings, and removes the enabled flag from the rest. See [Disabled variables are deleted in 0.3.0](#disabled-variables-are-deleted-in-030).                                                                                                                                         |

### Schema 21: executions in their own table

Schema 21 stores each step execution as its own row, keyed by run and position, instead of inside the run record. Run content does not change, and continuation cursors stay valid.

- Startup takes the usual backup before moving anything.
- The change is one-way. A build that predates schema 21 cannot read the upgraded database, and builds with the migration guard refuse to open it.
- To go back to an earlier version, [restore the backup](#restore-a-pre-upgrade-backup) made before the upgrade.

## Upgrading unreleased development databases

These migrations only affect databases created by development builds, not any published release.

- **Schema 15** removes inbound webhook triggers, outbound webhook event actions and their delivery records. Bundles containing webhook configuration are rejected on import; bundle format 7 is reserved and no longer emitted.
- **Schema 16** removes the provider-diversity fields `distinctProviderFrom` and `candidateModels`. Remove them from development definitions before saving or importing again.

Existing runs do not gain folders retroactively. New run folders are retained by default. As with retained worktrees, desktop Copy and Move leave files at the old location. Save any files you need before retiring a library.
