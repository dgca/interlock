---
title: Installation
description: Install and start Interlock on macOS or Linux, from npm or as a macOS app.
---

# Installation

Interlock requires **Node.js 24.13 or later** on **macOS or Linux**. Bash Script nodes also require `/bin/bash`. You do not need a model account to run code-only workflows.

## Install and start

Install the package and start the local engine:

```sh
npm install -g @type_of/interlock
interlock
```

Open [http://127.0.0.1:4310](http://127.0.0.1:4310) in your browser. The package includes the engine, editor, CLI, and MCP tools. Keep the terminal running while you use Interlock. Closing the browser does not stop the engine; Ctrl+C in the terminal does.

To run without a global installation, use:

```sh
npx -y @type_of/interlock@latest
```

Installed copies store workflows and run history in `~/.interlock/interlock.db` by default. Set `INTERLOCK_DATA_DIR` to keep engine state in an absolute directory you choose. Scripts use the directory where you started Interlock as their default working directory. See [engine state locations](https://github.com/dgca/interlock/blob/main/docs/architecture.md#engine-state-locations).

## macOS desktop app

On macOS you can run Interlock as an app instead of from a terminal. It includes the engine, so it does not need Node.js.

1. Open the latest release on [GitHub Releases](https://github.com/dgca/interlock/releases).
2. Download `Interlock-<version>-arm64.dmg` for a Mac with Apple silicon, or `Interlock-<version>.dmg` for an Intel Mac.
3. Open the file and drag **Interlock** to **Applications**.

The app and CLI use `~/.interlock/interlock.db` and `http://127.0.0.1:4310` by default. The Mac app remembers a different folder when you [change the data location](#change-the-mac-data-location).

- **Closing the window does not stop Interlock.** It keeps running in the Dock and the menu bar, and notifies you when a run fails or needs you. Choose **Quit Interlock** to stop it. If you have unsaved Settings changes, choose **Keep editing** to cancel or **Discard and quit** to continue. If the app owns the engine and runs are still active, Interlock asks before ending them.
- **If `interlock` is already running in a terminal,** the app connects when it can verify the engine uses the same database and token path. When the terminal process stops, the app starts its own engine.
- **Workflows without their own directory run in your home folder,** not the folder where you started the CLI. Pick another folder with **Change Default Working Directory…** in the menu, and set a directory on workflows that depend on one.
- **Tools on your `PATH` are available.** The app reads the `PATH` from your login shell, so Scripts and agents find tools installed with Homebrew, mise, nvm or asdf.
- **The `interlock` command is optional.** Open **Command Line…** in the app or menu bar to [manage the link](#manage-the-mac-cli-link).

### Manage the Mac CLI link

Choose **Command Line…** from either Mac menu. When the app runs its own engine, you can also open **Settings → Desktop → Command line**. Opening the dialog only checks the link. macOS may ask for administrator approval when you make a change.

- **Install CLI…** links `/usr/local/bin/interlock` to the launcher inside this app. It uses the bundled runtime and follows updates at the same location. **Install alongside** keeps another CLI, including one installed with npm.
- **Manage…** shows the link, launcher and bundled version. Reopening it leaves the link intact.
- **Repair…** compares the missing launcher with the app's new location. Confirm the new path to repair the link after a move.
- **Review…** means something else occupies the path or Interlock cannot identify the link. This can happen with an older broken link. Identify who installed it before moving it or using its package manager to remove it. Choose **Check again** after resolving the conflict.
- **Remove link…** asks you to confirm the exact path. This removes only the recognized link, including a broken one. The app, library and other CLI installations stay in place.

In a fresh Terminal window, run `type -a interlock` to see which command comes first. Compare `interlock --version` with the app version. If they differ, [check the order of your PATH](troubleshooting.md#the-mac-cli-runs-a-different-version).

### Change the Mac data location

Open **Settings → Desktop** when the Mac app runs its own engine. Browser, hosted and CLI-connected sessions have no Desktop tab. **Settings → Diagnostics** lists the active paths and their sources. The default database is `~/.interlock/interlock.db`. Its Script spool sits beside it in `interlock.db.scripts`. The default vault keys and API token live in `~/Library/Application Support/Interlock/keys/`. The parent directory holds `config.json` and the separate `desktop-settings.json` preferences.

Choose **Change…** beside **Data location**. Pick a writable folder you own, separate from the current library and app preferences. Use a new subfolder if a previous move left files there. Review the two paths before choosing **Apply and restart**.

- **Copy my library** keeps both copies. They share the initial credentials and do not synchronize subsequent library changes.
- **Move my library** verifies and opens the new copy before removing the unchanged original database and verified Script receipts. Keys, API token, operator config, backups, logs, locks, unrelated files, Git worktrees and trial artifacts stay where they were. This includes the shared files in Application Support. New worktrees use the new location. Start a new run if an older checkout is needed.
- **Start empty** leaves the original intact. Workflows, history, named tokens and saved secrets stay behind. The new library keeps operator protections and allowed roots, omits workflow sync and gets a new API token. Resolve any forced sync conflict first.
- To **switch back**, select a complete library, including the original after Copy or Start empty. Review changes to access and Script policies, roots and sync before reopening it with its own credentials. Interlock never combines libraries. [Reconnect clients](https://github.com/dgca/interlock/blob/main/docs/connect-harness.md#api-token) when paths or credentials change.

Save edits and let runs, Scripts, worktree preparation and cleanup, and trials finish first. A blocked switch schedules nothing. **Default working directory** separately controls the fallback for steps without a directory or checkout. A pending working directory change shows the current path until work and edits allow a restart.

The Dock uses the saved preference without shell setup. `INTERLOCK_DATA_DIR` overrides the preference. `INTERLOCK_DB` overrides the database path. Unset either before switching. `INTERLOCK_SECRET_KEY_FILE`, `INTERLOCK_CONFIG` and `INTERLOCK_WORKDIR` still override their respective settings. A separately launched CLI needs its own matching configuration.

### Recover a Mac library

- If startup cannot read a library or preferences, restore access or reconnect the drive and choose **Try again**. You can confirm another existing library or quit. If an engine occupies the port and its identity cannot be verified, stop the CLI engine and retry. A token requirement can prevent identification even for a matching library. Keep authentication enabled.
- A failed or interrupted switch before confirmation keeps the original active. Retry takes a fresh snapshot. If the destination changed or disconnected, inspect it for remaining private files, including credentials. Choose another folder if necessary. **Dismiss** leaves unverified files in place and schedules nothing.
- If Move finished but cleanup failed, the new library stays active. **Open old folder** to inspect the originals. **Retry cleanup** only retries verified removals. **Dismiss** keeps the remaining files.

## Install an update

The Mac app checks GitHub Releases at launch and once an hour while it runs, even with the window closed. After sleep, it makes at most one overdue check. If a check fails, Interlock retries in an hour or waits longer if the provider requests it.

To check manually, choose **Interlock → Check for Updates…** or click the menu bar icon and choose **Check for Updates…**. Interlock downloads available updates in the background without restarting. Select **Update ready** above the engine status in the sidebar to see the version and any release notes.

- Choose **Restart now** to install the update. Save or discard unsaved edits first.
- If the app is running workflows, choose **Restart after runs** to wait until they finish. To change your mind, open **Restart queued** and choose **Cancel restart**. Unsaved edits in the main window cancel a queued restart. Interlock checks other open windows for unsaved work before restarting. Runs on a separate CLI engine continue independently.
- Choose **Later** to close the prompt. The update stays available in the sidebar and installs when you quit Interlock.

For the CLI, stop the running server with Ctrl+C, then install the latest version:

```sh
npm install -g @type_of/interlock@latest
interlock
```

Restart with the same database and working-directory options if you customized them. Interlock creates a database backup before applying a required schema upgrade. Refresh the browser and reconnect your agent after restarting.

Schema upgrades are one-way; see [Upgrading](upgrading.md) for backups, schema changes and how to restore an earlier version.

Continue with [Workflows and runs](quickstart.md), or [connect an agent](agents.md) if you already have a procedure to run.

Published macOS and Linux packages include the cleanup helper for x64 and arm64. If the helper or filesystem cannot support safe removal, timed cleanup is unavailable. Run folders still work. [Check folder retention](https://github.com/dgca/interlock/blob/main/docs/history-cleanup.md#run-folder-retention) before enabling it.
