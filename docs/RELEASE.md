# Release guide

## Versioning

Litecode uses Semantic Versioning (`MAJOR.MINOR.PATCH`). The source of truth for the current version is `app/src-tauri/tauri.conf.json`.

Use the version script instead of editing files by hand:

```bash
bun run bump:version 0.1.10
bun run check:versions
```

`bump:version` updates:

- `package.json`, `daemon/package.json`, `app/package.json`
- `app/src-tauri/tauri.conf.json`, `app/src-tauri/Cargo.toml`, `app/src-tauri/Cargo.lock`
- `daemon/src/version.ts`
- `CITATION.cff` (version + release date)
- artifact names in `README.md`, `.github/workflows/release.yml`, `site/index.html`
- version text in `site/index.html`, `llms.txt`, `site/llms.txt`
- `site/sitemap.xml` lastmod
- adds a `CHANGELOG.md` template section when missing

After running it, write real release notes in `CHANGELOG.md` (Keep a Changelog format; CI builds GitHub release notes from the `## [x.y.z]` section). `check:versions` fails if any version string or `llms.txt` copy is out of sync.

## Verification before tagging

```bash
bun run check:versions
bun run typecheck
bun run test
(cd app && bun run build)
(cd app/src-tauri && cargo fmt --check && cargo clippy -- -D warnings)
```

For release builds, run the platform build (for example `bun run build:mac-x64`) and verify the packaged app launches, the sidecar starts from the cache directory, and the update check reports the expected version. Do not commit `release/` artifacts.

## Publishing

1. Commit the version bump, changelog, and documentation changes.
2. Tag and push:

   ```bash
   git tag vX.Y.Z
   git push origin master
   git push origin vX.Y.Z
   ```

3. The `Release` workflow builds:
   - macOS arm64: `litecode-X.Y.Z-macos-arm64.dmg`
   - macOS x64: `litecode-X.Y.Z-macos-x64.dmg`
   - Linux x64: `litecode-X.Y.Z-linux-x64.deb`, `litecode-X.Y.Z-linux-x64.AppImage`
   - Windows x64: `litecode-X.Y.Z-windows-x64-setup.exe`

   and publishes the GitHub Release after all platform jobs succeed. Pushing site changes also deploys GitHub Pages.

## CI and flaky runners

- `.github/workflows/ci.yml` runs version checks, typecheck, tests, frontend build, and Rust fmt/clippy on pushes and pull requests.
- macOS arm64 runners can queue or fail to be acquired; rerun failed jobs if a job was cancelled before starting.
- DMG creation retries `hdiutil create` up to three times. If it still fails, check for mounted volumes or insufficient free space; the explicit `-size 400m` is required for the compressed sidecar.
- Release jobs do not currently run daemon tests; CI on `master` covers that. Do not tag if CI is red.

## Update trust model

- The in-app updater resolves the latest version from the GitHub `releases/latest` redirect, matches the platform asset from the release asset listing (cached for 10 minutes), and downloads over HTTPS. The GitHub Releases API is used only as a fallback; a rate-limited API response reports when the check can be retried.
- For HTTP(S) downloads, the updater requires the GitHub-reported asset `digest` (`sha256:...`, from the release API or the release asset listing) and verifies the downloaded file's SHA-256 before installing; a missing or mismatched digest aborts the update.
- `LITECODE_UPDATE_ENDPOINT` overrides the release endpoint only in debug builds for local testing.
- Builds are currently ad-hoc signed on macOS (no Developer ID notarization); Gatekeeper may require right-click → Open on first launch. Add signing/notarization secrets to CI before distributing to non-technical users.
- Updating an app installed in a non-writable location requires manual installation; the updater reports a permission error instead of escalating.
