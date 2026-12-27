---
title: Troubleshooting
description: Check startup, waiting Agent steps, and failed executions.
---

# Troubleshooting

## Interlock does not open

Check that the terminal running `interlock` is still open. Read its startup error if the process stopped. The default browser address is `http://127.0.0.1:4310`.

With the engine running, use another terminal to check it:

```sh
interlock doctor
```

Doctor reports readiness problems without repairing or deleting data. **Diagnostics** in the sidebar shows the same checks. If you selected another port, set `INTERLOCK_URL` to that engine address for CLI commands.

## The desktop app behaves differently from the CLI

- **A Script runs in the wrong folder.** In the macOS app, a workflow without its own directory runs in your home folder or the folder set with **Change Default Working Directory…**. Set a directory on the workflow.
- **A Script that starts another Node process opens the app instead.** Inside the app, `process.execPath` is the app itself. Run `node` from your `PATH` instead of `fork()` or `process.execPath`.
- **`interlock` in a terminal says a newer database schema is not supported.** The app updated itself and upgraded the shared database. Update the CLI with `npm install -g @type_of/interlock@latest`, or use the app's own command from **Command Line…**.

## The Mac CLI runs a different version

Open **Command Line…** in the Mac app. **Check again** and **Retry** reread the login shell's PATH. Closing the dialog during a check discards the pending result.

If the shell fails or takes longer than five seconds, Interlock treats PATH as unknown. Even when the check succeeds, your interactive shell, aliases or a Node version manager such as fnm can select a different command.

Open a fresh Terminal and run `type -a interlock`, then `interlock --version`. If you want the app version, include `/usr/local/bin` in your shell's PATH before the folder containing the other CLI. You can also run `/usr/local/bin/interlock --version` directly after confirming the link in **Manage…**. Interlock never edits shell profiles.

If the path is occupied, [review the existing entry](installation.md#manage-the-mac-cli-link) before changing it. After cancelled authorization or a failed change, choose **Retry** to inspect the current state. If Interlock reports a staging folder, preserve its contents and compare the saved link with the current entry before resolving the interruption. Never replace a command you cannot identify.

## An agent cannot connect

Confirm Interlock is running, then copy the endpoint from **Connect with MCP**. Restart or reconnect your client after changing its configuration. See [Connect with MCP](connect-mcp.md) for setup and clients that require stdio.

## A run waits at an Agent step

Read the waiting reason in the run inspector. Connected assignments need your agent to claim and complete them. Ask it to continue the existing run by its run ID.

For automatic execution, check the selected harness is enabled in **Settings → Harnesses** and selected by the published workflow. See [Connect your harness](harness-setup.md) for setup. Open **Runs → Needs attention** for permission requests, questions, or recovery checks. Resolve the displayed blocker before retrying.

## A harness fails in the background

The engine writes JSON lines to `logs/interlock.log` in `INTERLOCK_DATA_DIR`, or beside its database when that setting is unset. The file rotates at 5 MiB and keeps three older files. Set `logLevel` in the [operator config](cli.md#operator-config-file) or set `INTERLOCK_LOG_LEVEL` before startup. The levels are `debug`, `info` (default), `warn`, and `error`. Doctor's **Scheduler errors** check shows the most recent background failure, such as a failing launcher status command, with its time. Error text has claim tickets and tokens masked.

## A step fails

Select the failed execution and compare its input, error, and recorded result with its contracts. A command can succeed while its returned data fails validation.

For Scripts, check the selected language and output format. JavaScript returns a JSON value; Bash writes one JSON value to stdout.

Inspect external effects before retrying work that changes files or calls a service. Follow any stop-reconciliation instructions first, since an external process may still be running.

If the problem persists, [open an issue](https://github.com/dgca/interlock/issues/new) with reproduction steps and `interlock --version`. Remove credentials and private task data before sharing examples.
