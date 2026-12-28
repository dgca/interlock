# Release Interlock

Interlock publishes one npm package, `@type_of/interlock`, from the repository root. The private packages under `packages/` are bundled into it and are not released separately.

Changesets manages the root version and `CHANGELOG.md`. The CLI, UI, and MCP server read their version from the root `package.json`.

## One-time setup

1. In the repository's **Settings → Actions → General → Workflow permissions**, enable **Allow GitHub Actions to create and approve pull requests**. The workflow declares its own write permissions, so the default can stay read-only.
2. Merge the PR that adds `.github/workflows/release.yml` to `main`.
3. In npm's settings for `@type_of/interlock`, add a **GitHub Actions** trusted publisher with these values:

   | Field                | Value         |
   | -------------------- | ------------- |
   | Organization or user | `dgca`        |
   | Repository           | `interlock`   |
   | Workflow filename    | `release.yml` |
   | Environment          | Leave blank   |

   Allow direct publishing when choosing the publisher's allowed actions. The GitHub owner is `dgca`; `type_of` is the npm organization.

4. Finish this setup before merging the generated release PR.

The release job uses npm trusted publishing through GitHub's OIDC identity. No `NPM_TOKEN` secret is needed. The pinned pnpm version supports OIDC publishing, and the job grants `id-token: write`. Public releases include provenance linked to this repository. See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for the npm settings.

## Describe a change

For a change that needs a release, run:

```sh
pnpm changeset
```

Select `@type_of/interlock`, choose the version bump, and write a summary for users. Include the generated `.changeset/*.md` file in the feature PR. Leave the package version and changelog for the release PR.

While the package is on `0.x`, follow the [versioning policy in AGENTS.md](../AGENTS.md#preserve-these-boundaries): use patch bumps for non-breaking fixes and additions. Minor or major bumps require an explicit user request. Flag breaking changes before choosing a release bump.

Internal development changes that do not affect the published package do not need a changeset.

Inspect the pending release locally with `pnpm release:status`. Multiple patch changesets combine into one patch bump, so three patches on `0.0.1` produce `0.0.2`.

## Release a version

1. Merge the feature PR after CI passes.
2. The **Release** workflow creates or updates a **Release Interlock** PR on Linux. It runs `pnpm release:version` to update the root version, changelog, and lockfile, and remove consumed changesets. Native builds and install checks run when publishing the version.
3. Review the generated diff. GitHub does not automatically trigger PR workflows for PRs created with `GITHUB_TOKEN`. To check the release branch before merging, run **Actions → CI → Run workflow** and select `changeset-release/main`.
4. Merge the release PR. The next **Release** run executes `pnpm release`, which tests, builds, checks a packed install, and publishes unpublished versions. Changesets then pushes the release tag and creates a GitHub release.
5. Verify the version:

```sh
npm view @type_of/interlock version
npm install -g @type_of/interlock
interlock --version
```

The `prepack` hook rebuilds the package when it is packed. Local `.interlock` data, source files, and development dependencies are excluded from the tarball.

## Check database upgrades

Before releasing a persistence change, follow [Add a database migration](development.md#add-a-database-migration). Test the previous release's database fixture and include any upgrade steps in the changeset. Users can follow [Upgrade Interlock](upgrading.md) to install updates and restore backups.

## Retry a failed release

Inspect the failed **Release** run and check the version in npm first. For a transient failure, re-run failed jobs on the original release run. This retries the version at the commit that removed its changesets, even if `main` now has changesets for the next release. A fix merged to `main` triggers a new run there.

Keep the existing version when retrying a failed publish. Changesets skips versions already in npm. A published version cannot be reused. If npm publication succeeded but GitHub release creation failed, check the tag and GitHub release separately, since a retry may skip the already-published package.

To roll an unpublished version into the next patch, verify that npm has no such version and GitHub has no matching tag or release. Restore the changesets consumed by the abandoned release and remove its unpublished changelog entry. Keep the root version as the base for the next bump.

## Ship a bundled starter

Keep the curated set small and self-contained. Add its template and a permanent identity in `packages/server/src/starters.ts`. Catalog additions make a choice available; they never install or execute it. Keep specialized examples in optional workflow files. Preserve catalog identities when a template changes so existing copies retain their provenance.

Test catalog discovery, explicit imports, existing/customized copies, another-copy intent, keyed retries, failure rollback and the packed installation. Update the picker copy, [starter guide](starter-workflows.md) and affected examples. Shipped template changes never overwrite user copies.

## Package the macOS desktop app

The macOS desktop application (`packages/desktop`) packages the engine and UI into `Interlock.app` using Electron and electron-builder.

For a signed daily build from merged changes, see [Use a local Mac build](development.md#use-a-local-mac-build). The commands below produce packaging artifacts without switching the installed app.

### Build and package locally

From the repository root, build the workspace dependencies (`pnpm build`), then run:

```sh
# Unpacked application bundle for local testing (packages/desktop/release/mac*):
pnpm --filter @interlock/desktop dist:dir

# Packaged distribution artifacts (.dmg, .zip, latest-mac.yml):
pnpm --filter @interlock/desktop dist:mac
```

For both architectures, run `pnpm --filter @interlock/desktop build` after the root build. Then run `pnpm --filter @interlock/desktop exec electron-builder --mac --dir --arm64 --x64 -c electron-builder.mjs --publish never` and `node packages/desktop/scripts/check-helpers.mjs`. Each app must contain an executable, signed `Contents/Resources/bin/interlock-link` with both arm64 and x86_64 slices. The release job checks both apps before upload.

The desktop compile step signs the helper ad hoc. Administrator operations require the app and helper to be signed with the pinned Developer ID team, as they are in a release or a signed local daily build. The desktop build pins the signing team from `APPLE_TEAM_ID`. Before upload, the release job checks the app and helper identifiers and verifies both signatures against that team. Use a disposable Mac for authorization checks.

### Code signing and notarization

Production macOS builds require Apple Developer ID code signing and notarization so Gatekeeper allows the app to open without security prompts. Set the following environment variables:

| Variable                      | Description                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| `CSC_LINK`                    | Path, HTTPS URL, or base64-encoded string of the Apple Developer ID Application certificate (`.p12`) |
| `CSC_KEY_PASSWORD`            | Passphrase for the `.p12` certificate                                                                |
| `APPLE_ID`                    | Apple Developer account email address for notarization                                               |
| `APPLE_APP_SPECIFIC_PASSWORD` | App-specific password generated on appleid.apple.com                                                 |
| `APPLE_TEAM_ID`               | 10-character Apple Developer Team ID                                                                 |

Electron-builder signs the `.app` bundle, creates the `.dmg` and `.zip` distribution packages, submits the build to Apple's notarization service via `notarytool`, and staples the notarization ticket to the application and disk image.

The `release-macos` job in `.github/workflows/release.yml` runs on `macos-latest` when a release publishes on `main` (or via manual `workflow_dispatch` with **build_macos** enabled for a version already published to npm). It imports Apple's Developer ID G2 intermediate certificate, builds and notarizes the application, and attaches the distribution artifacts to the GitHub release.

### Auto-update artifacts

The `dist:mac` target produces release artifacts in `packages/desktop/release/` uploaded to GitHub Releases:

- `Interlock-<version>-<arch>.dmg`: User-facing disk image installer.
- `Interlock-<version>-<arch>-mac.zip`: Signed zip archive consumed by `electron-updater` for Squirrel.Mac in-app updates.
- `latest-mac.yml`: Release manifest containing version metadata, file paths, and SHA-512 hashes used by `electron-updater` to discover and verify new releases.

## Bundled third-party code

`scripts/build-package.mjs` bundles runtime dependencies into `dist/cli.js`, so the published package declares no `dependencies`. esbuild writes their license comments to `dist/cli.js.LEGAL.txt`.

The bundle includes the `/core` entry of `@anthropic-ai/claude-agent-sdk`, which the Claude Code executor uses. It does not include the Claude Code CLI: the native binary ships in the SDK's optional platform packages, and Interlock runs the user's own `claude` command instead. The SDK is not MIT licensed. Its `LICENSE.md` reserves all rights and makes use subject to Anthropic's [legal agreements](https://code.claude.com/docs/en/legal-and-compliance). Its README documents the `/core` entry as the one "for apps that bundle the SDK".

Decision: keep bundling `/core` and ship the SDK's license text unchanged in `dist/licenses/claude-agent-sdk.md`, which the build writes from the installed SDK version. Declaring the SDK as a dependency instead would make every install download its native Claude Code binary (about 300 MB) that Interlock never runs. Loading the user's own SDK install would add an installation step. Revisit this if Anthropic publishes different redistribution terms for the SDK, and check the generated notice when upgrading the SDK.

## Validate native release artifacts

When there are no pending changesets and the root package version is absent from npm, the release workflow builds static Linux x64 and arm64 helpers and a universal signed Mac helper. It installs one assembled tarball on Linux x64, Linux arm64, Apple Silicon, and Intel Mac before allowing publication. Release and prepack reuse the verified staging manifest. The Mac app also signs the separate native folder opener.
