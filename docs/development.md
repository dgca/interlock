# Develop Interlock

This page is for contributors working from a source checkout. Repository rules, package boundaries and the full set of static checks are in [AGENTS.md](../AGENTS.md).

## Run from source

You need Node.js 24.13 or later and pnpm 11.7. Building or testing native run folder operations also requires a C compiler. Use the Xcode command line tools on macOS, or `cc` with static libc and kernel headers on Linux. Cross-platform package validation uses `file` to inspect each binary. Installed packages include the helpers.

```sh
pnpm install
pnpm dev
```

- The development UI runs on [port 5173](http://127.0.0.1:5173), with the engine on port 4310.
- `pnpm dev` waits for the engine's `/health` endpoint before starting Vite. If the engine is not healthy within 30 seconds, startup stops; check the server output for the cause.
- Stop any installed Interlock server on port 4310 first.
- The engine accepts browser requests from the Vite origin only in development. An installed copy rejects them.

The development database defaults to `.interlock/interlock.db` inside the checkout. Set `INTERLOCK_DATA_DIR` to specify a directory for engine state. Installed copies default to a separate database. See [engine state locations](architecture.md#engine-state-locations).

To serve the built UI on port 4310 with the development database:

```sh
pnpm build
pnpm start
```

## Test run folder opening on macOS

Use a development build with no release signing credentials. From the repository root, run

```sh
pnpm build
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm --filter @interlock/desktop dist:dir
pnpm exec tsx scripts/smoke-run-folder.ts
```

The smoke test copies the packaged app into a temporary directory under `.tasks/open-run` and uses a private home, database and loopback port. It checks both helper signatures and architectures, exercises the native bridge and verifies that invalid helpers and stale targets fail. A test build of the opener swaps fixture directories before file reference creation, before handoff and at the open call. It checks the reference against a sentinel. The test restores the packaged helper and opens the fixture in Finder after a cold start. It closes the app and removes the test directory on exit.

## Use a local Mac build

Use this on an Apple Silicon development Mac with Xcode command line tools, write access to `/Applications`, an official `/Applications/Interlock.app` at version 0.3.8 or newer, and its team's Developer ID Application identity in the login keychain. Install dependencies with `pnpm install --frozen-lockfile`. Use your normal account and the default desktop engine port (4310). The script supports the default library and a folder selected in Settings. Remove environment overrides for the database, data directory, config and key file first.

```sh
pnpm desktop:local status
pnpm desktop:local build
pnpm desktop:local activate
```

**First switch.** Keep the official app open while building. Once the build finishes, save edits, let work finish and quit Interlock normally before activating. Never choose **Quit Anyway** to make an update proceed. If you have already quit, `pnpm desktop:local update` combines build and activation.

**Subsequent updates.** Run `pnpm desktop:local update`. A disposable Git worktree builds the fetched `origin/main` commit regardless of your current branch. Local versions end in `-local.g<commit>` and use a light grayscale icon in the Dock and Finder. The build signs the app and CLI helper, skips notarization and distribution, and disables release updates in this app. Only build trusted code. To test a specific reviewed commit, use `pnpm desktop:local build --ref <commit>` followed by `activate`. Build requires a revision with local update support.

Activation checks the signed app's own CLI and storage schema on a temporary database. It requests a guarded quit from a running local build. If blocked, finish active runs, save edits and close dialogs, then retry `pnpm desktop:local activate` without rebuilding. Stop a separately running engine yourself. The command creates and checks a library backup, exchanges bundles at the same path and checks the listener and database lock against the new app process. An existing app CLI link follows the switch. Separate npm installs and shell PATH precedence stay unchanged.

**Recovery.** Run `pnpm desktop:local rollback` to switch to the preceding app or `pnpm desktop:local stable` to return to the last saved official release and resume its normal updates. Both keep current data. Check the change history for workflow or settings format changes before switching back. Equal database schema versions alone cannot guarantee older software understands new records. A schema downgrade is refused. Only pass `--allow-migration` to `update` or `activate` after reviewing a requested upgrade and accepting that older apps may no longer open the library. Update the tooling checkout first if it predates the target schema.

If health verification fails, inspect the app and run `status` before attempting rollback. The new app may already have started work. The script never forces it to quit or restores a backup automatically. Keep `~/Library/Application Support/Interlock Local` private. Each `switch-*` folder can contain the previous app and a sensitive `library/` snapshot with keys, token, spool, config and saved desktop preferences. Worktrees and external files stay in place. See [backup recovery](upgrading.md) before manual restoration. Retention is manual. Keep the paths shown by `status` and any backups you need when removing older `build-*` and `switch-*` folders.

## Check a change

```sh
pnpm test
pnpm build
pnpm format:check
pnpm test:package
pnpm test:kill
```

| Command             | What it checks                                                                                                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`         | Workflow contracts, runtime behavior, and MCP over HTTP and stdio.                                                                                                                              |
| `pnpm build`        | The build, including TypeScript checks.                                                                                                                                                         |
| `pnpm test:package` | Installs a local tarball into a temporary prefix and checks global and npx startup, the CLI, the UI, both MCP transports, JavaScript execution, and claims across a restart. Publishes nothing. |
| `pnpm test:kill`    | Installs the tarball the same way, stops the server with SIGKILL while a foreground Script, a background Script and a managed Agent attempt run, and checks their recovery after restart.       |

After building, run the browser journeys against an isolated SQLite store:

```sh
pnpm exec playwright install --only-shell chromium
pnpm test:browser
```

CI runs on Linux for pull requests, pushes to `main`, and manual dispatches. Four jobs run independently:

- `checks` runs `pnpm format:check`, `pnpm lint`, `pnpm lint:deps`, and `pnpm lint:unused`.
- `unit` runs `pnpm test` without sharding.
- `browser` builds the package and UI, installs Chromium, and runs `pnpm test:browser`. On failure, it uploads available screenshot diffs.
- `package` builds the package and UI, then runs `pnpm site:build`, `pnpm test:package`, and `pnpm test:kill`.

The unit job exercises CLI link decisions with temporary directories and simulated permission and filesystem failures. On macOS, `pnpm test tests/desktopCliHelper.test.ts` also compiles the native helper against temporary paths and exercises exclusive moves, rollback and redirected parents without administrator access. The Mac release job runs this test before signing.

Each job installs its own dependencies. The browser and package jobs build separately because their tests need build output. Pull requests that change desktop code, native run folder code, packaging, or the Mac smoke job itself run one additional macOS job. It builds the universal helper, verifies its signature, and tests the locally packed CLI and desktop helpers. The Linux checks job lints workflow definitions. The manual CI dispatch also runs it. The `validate (linux)` check requires the four Linux jobs and requires macOS to pass whenever selected. The [release workflow](releases.md#validate-native-release-artifacts) tests the assembled package on all supported architectures before publishing.

See [Release Interlock](releases.md) for versioning and publication.

### File size budgets

`pnpm lint` limits each TypeScript source file to 800 lines of code. Blank lines and comments do not count. Files that were already larger have their own ceiling in `eslint-size-budgets.json`; a ceiling must be above 800, and a file at or under 800 loses its entry.

- Never remove blank lines or comments, shorten strings, or join statements to fit a size limit. They are not counted, and squeezing code makes it worse.
- When a file outgrows its budget, prefer extracting a coherent module.
- A pull request may raise a file's ceiling when the change belongs in that file and it has no natural module boundary. Give a one-line reason in the PR description for the reviewer to judge.
- A ceiling may sit above the file's count; do not lower it for small reductions. Lower it to the current count, or delete the entry, once the file is more than 50 lines or 5% below it, whichever is larger.

## Add a database migration

The schema version is independent of the npm package version. `packages/storage/src/migrations.ts` owns the ordered migration list, and the `migrations` table records completed versions.

Rules:

- Append the next consecutive version when a persisted format needs conversion. Never edit a migration that has shipped.
- Keep migration functions synchronous and limited to database changes. The runner owns the transaction and version records: do not commit transactions or cause external side effects.
- Preserve immutable published definitions, version pins and run history. Prefer compatible readers for optional fields when no rewrite is needed.
- A schema migration does not make an incompatible API or execution change backward compatible.

### Test a migration

Add a fixture from the preceding release and test the conversion, rollback and execution of its published workflows.

- `tests/migrations.test.ts` covers the runner with test-only future migrations, including a failed later migration and committed WAL data.
- The schema-v1 fixture was generated by the tagged 0.1.3 runtime.
- The schema-v2 fixture was generated by the published 0.1.13 CLI in a temporary database. It includes JavaScript and legacy Bash workflow pins, completed runs, events and a claimed Agent assignment, with its test claim token and deadline normalized. Tests check that records stay unchanged, that revisions persist across reopen, that claimed work continues, and that earlier script pins execute.
- The published 0.1.18 fixture in `tests/fixtures/testbench-previous-release.json` keeps the original schema SQL, JavaScript and omitted-language Bash versions, completed runs and an active claim. Testbench compatibility checks open it unchanged, resume its claim and run both script paths before comparing a previous pin. Workflow test suites and comparisons use new document collections and optional run context without converting existing schema-3 records.

### How the runner protects an upgrade

The runner uses SQLite's [VACUUM INTO](https://www.sqlite.org/lang_vacuum.html#vacuum_with_an_into_clause) to make a consistent snapshot, including committed WAL data. After it takes the migration write lock, it checks `PRAGMA data_version` and refuses to continue if another connection committed during the backup. This protects the upgrade; it does not add support for several running servers.

Users follow [Upgrading](upgrading.md) to install updates and restore backups.
