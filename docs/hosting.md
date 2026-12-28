---
title: Self-hosting
description: Run Interlock in a container behind a TLS reverse proxy, sign in from any browser, connect remote agents, and back up your volume.
---

# Self-hosting Interlock

Run Interlock in a container behind a TLS-terminating reverse proxy so schedules, timers, triggers, Scripts, and Fetch steps keep running while your laptop is closed, and connect your browser, CLI, and MCP harnesses from elsewhere.

Interlock is a single-user, single-engine service backed by SQLite on one persistent volume. See [Security](https://github.com/dgca/interlock/blob/main/docs/security.md) for the exact boundaries of local mode and hosted mode.

## Quick start with Docker Compose

The repository includes a multi-arch (`amd64` and `arm64`) `Dockerfile` and a local `compose.yaml` + `deploy/Caddyfile` stack that runs Interlock behind Caddy with HTTPS on port `8443` and keeps the engine's plain HTTP port (`4310`) off the host network.

```sh
docker compose up -d --build
```

1. **Read the generated API token** from the persistent volume (never commit or share it):

   ```sh
   docker compose exec interlock cat /data/keys/api-token
   ```

2. **Open Interlock in your browser** at `https://interlock.localhost:8443` and sign in with the API token.
   - `compose.yaml` uses Caddy's internal CA (`tls internal`) for local testing. Accept the self-signed certificate in your browser, or export Caddy's root certificate with `docker compose exec caddy cat /data/caddy/pki/authorities/local/root.crt`.
   - For a real server with a public domain, point your own TLS-terminating reverse proxy (Caddy with public ACME, Nginx, Traefik, or a tunnel) at `interlock:4310`, set `INTERLOCK_PUBLIC_URL=https://interlock.example.com`, and ensure your proxy does not buffer Server-Sent Events on `/events`.

3. **Check instance health** inside the container:

   ```sh
   docker compose exec interlock interlock doctor
   ```

## Connect remote agents and the CLI

### Remote MCP clients (Codex, Claude Code, OpenCode)

After signing in, open **Connect with MCP** in the sidebar. In hosted mode, the dialog shows Streamable HTTP configuration using your `publicUrl` (for example `https://interlock.localhost:8443/mcp`) and a `<YOUR_INTERLOCK_API_TOKEN>` placeholder. Replace the placeholder with your API token.

Agents connect outbound over HTTPS to `/mcp` (or `/mcp/execute`, `/mcp/author`, `/mcp/operate`) and work against repositories on your own machine—no inbound ports are needed on your laptop.

### Remote CLI and `interlock mcp`

Set `INTERLOCK_URL` and `INTERLOCK_API_TOKEN` on your workstation:

```sh
export INTERLOCK_URL=https://interlock.example.com
export INTERLOCK_API_TOKEN="<your-api-token>"
interlock workflows
```

Use the same two variables if a harness connects through the stdio bridge (`interlock mcp`).

## Scoped access tokens

Rather than handing the bootstrap `api-token` (which has full `admin` scope) to every remote harness, script, or browser session, mint a named token scoped to `execute`, `author`, `operate`, or `admin`.

### Manage tokens in the UI

When signed in with an `admin` token in hosted mode (or when `requireToken` is enabled), open **Tokens** (`/settings/tokens`) in the sidebar:

- **Create token** chooses a name and scope (`execute`, `author`, `operate`, or `admin`), displays the generated `ilk_...` secret once with one-click copy, and clears it from browser memory when dismissed.
- **Show revoked** toggles revoked tokens into the list alongside active tokens' scope, last-used time, and creation date.
- **Revoke** confirms inline and immediately invalidates the token's browser sessions, active polls, and `/events` streams.

Signing in with a named personal token displays that token's name and scope in the sidebar, hides admin-only token management and scope-restricted background reads, and records the token name as `publishedBy` on published workflow versions and `startedBy` on started runs.

### Manage tokens from the CLI

```sh
# Mint a token for a remote agent harness that only claims and submits work
interlock tokens create laptop-codex execute

# Mint a token for authoring workflows, operating runs, or full administration
interlock tokens create workflow-editor author
interlock tokens create ops-scripts operate
interlock tokens create personal-browser admin
```

`interlock tokens create` prints the token secret once; pass it in `INTERLOCK_API_TOKEN`, `Authorization: Bearer`, or browser sign-in. List active tokens with `interlock tokens list` (or `--all` to include revoked tokens) and revoke a token immediately—dropping its browser sessions, active polls, and event streams—with:

```sh
interlock tokens revoke <token-id>
```

See [Access tokens](cli.md#access-tokens) for the full scope breakdown.

## Remote runner daemon

To execute scheduled or remote workflow assignments on a local workstation (using your local Claude Code, Codex, or Pi CLI and local repositories) without opening inbound ports, pair and run the outbound remote runner daemon:

1. **Start pairing from your workstation**, pinning the allowed working-directory root:

   ```sh
   interlock runner pair https://interlock.example.com --name laptop --root ~/dev
   ```

   The command detects installed harnesses (`claude-code`, `codex`, `pi`), prints a short-lived approval code, and waits for approval.

2. **Approve the pairing from an admin session**, either in the UI under **Settings → Harnesses** (`/settings/ai`, where pending requests show the runner name, approval code, detected harnesses, working-directory root, and **Approve** / **Deny** controls) or from an admin CLI / container:

   ```sh
   interlock runner pending
   interlock runner approve <CODE>
   ```

   Approval creates an enabled pull-launcher profile and issues a dedicated `execute`-scoped access token for the runner. The waiting `runner pair` process saves the paired configuration with owner-only `0600` permissions at `~/.config/interlock/runner.json` (or `INTERLOCK_RUNNER_CONFIG` / `--config`).

3. **Start the runner daemon:**

   ```sh
   interlock runner start
   ```

   The daemon long-polls outbound over HTTPS, validates every requested working directory against `--root` (blocking path traversal and symlink escapes), claims and renews assignments, streams transcripts and usage back to the engine, and persists bounded idempotency state (`<config>.state.json`) across restarts.

   Paired runners appear in **Settings → Harnesses** with live **Online** / **Offline** status, reported harnesses, working-directory root, an enable/disable switch, and a **Default harness** selector under **Advanced settings**. Enabled runners stay selectable in workflow and Agent node executor pickers even while offline (marked `offline`), queueing work until the runner reconnects.

4. **Revoke a runner immediately** at any time by revoking its `execute` token in **Tokens** (`/settings/tokens`, also linked from the runner's **Advanced settings** panel) or via:

   ```sh
   interlock tokens list
   interlock tokens revoke <token-id>
   ```

   Active polls abort immediately with `401`, and the running daemon exits cleanly.

## Operator configuration and safety defaults

In hosted mode (any non-loopback `host` or non-loopback `publicUrl`), Interlock automatically enables three safety defaults:

| Setting                      | Env var                                   | Hosted default | Effect                                                                                                                                                                                |
| ---------------------------- | ----------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enforceMinimalScriptEnv`    | `INTERLOCK_ENFORCE_MINIMAL_SCRIPT_ENV`    | `true`         | Forces `minimal` server environment on every Script node, polling Wait Script check, and workspace hook.                                                                              |
| `requireAgentScriptApproval` | `INTERLOCK_REQUIRE_AGENT_SCRIPT_APPROVAL` | `true`         | Enforces `imports_and_agents` Script approval (read-only to UI, API, MCP, and CLI).                                                                                                   |
| `blockPrivateFetch`          | `INTERLOCK_BLOCK_PRIVATE_FETCH`           | `true`         | Blocks loopback, private, and link-local (`169.254.0.0/16`, `fe80::/10`, plus IPv4-mapped IPv6) targets and disables HTTP redirects on every Fetch step and polling Wait Fetch check. |

To relax one individually, add a `/data/config.json` file on the volume (or set its `INTERLOCK_*` environment variable to `false`) and restart the container:

```json
{
  "blockPrivateFetch": false
}
```

```sh
docker compose restart interlock
```

No UI, API, or MCP call can change operator config settings. See [Operator config file](cli.md#operator-config-file) for every supported key.

## Back up and restore

Create a consistent online snapshot while the container is running (includes `interlock.db` via `VACUUM INTO`, `keys/`, `script-spool/`, and `config.json`):

```sh
docker compose exec interlock interlock backup /tmp/interlock-snapshot
docker compose cp interlock:/tmp/interlock-snapshot ./interlock-snapshot
docker compose exec interlock rm -rf /tmp/interlock-snapshot
```

To restore onto a fresh volume, stop `interlock`, copy the snapshot contents into the empty `/data` volume preserving `0700`/`0600` permissions, and start `interlock` again. See [Restore an instance backup](upgrading.md#restore-an-instance-backup).

## Container details

- **State location:** All state lives under `INTERLOCK_DATA_DIR=/data` (`interlock.db`, `keys/`, `script-spool/`, `workspaces/`, `logs/`, and optional `config.json`).
- **Shutdown & recovery:** `SIGTERM` triggers clean shutdown; active runs resume from SQLite on restart.
- **Health check:** `GET /health` returns `{"ok":true}` without authentication and is wired into the image's `HEALTHCHECK`.
- **Event stream:** `/events` sends 15-second keep-alive heartbeats; configure proxies with unbuffered streaming (`flush_interval -1` in Caddy, `proxy_buffering off` in Nginx).
- **Private networks without HTTPS:** If a VPN provides transport encryption and you intentionally use an `http://` non-loopback `publicUrl`, set `INTERLOCK_ALLOW_INSECURE_PUBLIC_URL=true` (`doctor` will show a warning; the API token remains required).

## Shared run folders

By default a runner sees an engine-host path, which may be inaccessible from its machine. For a paired runner only, mount the library’s existing `runs` directory separately. In the owner-only configuration selected by `interlock runner start --config PATH`, add `"sharedRunFolders": {"enabled": true, "root": "/mnt/interlock/runs"}`. Use an absolute, canonical path. Restart the runner. Omit this field to disable mapping. Pairing again requires a fresh opt-in.

Check the runner in **Settings → Harnesses**, `interlock executors` or MCP `manage_executors`. The capability describes the current connection. A runner translates a path only when both the lease and claim match the mounted library and run generation. A missing or changed mount leaves the engine-host scope in place. Interlock never mounts or copies files. Profiles cannot enable this device setting.
