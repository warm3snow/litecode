# Troubleshooting

## App stays on "Waking up your workspace"

- Check the daemon log printed by the app (terminal output) for `[litecode-daemon]` lines.
- If bootstrap fails after the daemon starts, the boot screen now shows the error with a **Retry** button.
- Confirm the data directory (`~/.litecode`, or `LITECODE_HOME`) is writable and `litecode.db` is not locked by another Litecode instance.
- On macOS, verify the extracted sidecar exists in `~/Library/Caches/dev.litecode.desktop/<version>-litecode-daemon`. Removing that cache directory forces re-extraction on next launch.

## First launch after an update is slow once

A newly extracted sidecar binary may take a couple of seconds on first launch while macOS validates the executable; subsequent launches are fast. The daemon itself starts listening immediately and runs Agent Runtime detection in the background.

## Agent Runtime shows "Not installed" or missing login status

- Detection runs in the background at startup; the UI refreshes automatically when detection completes. Wait a moment, or click **Re-detect** on the Agent Runtime page (equivalent to `POST /api/providers/refresh`) after installing a new CLI or changing `PATH`.
- GUI apps inherit a minimal `PATH`; Litecode augments common install locations (`/usr/local/bin`, `/opt/homebrew/bin`, `~/.local/bin`, `~/.bun/bin`, `~/.codebuddy/bin`, nvm/fnm/mise/asdf/pnpm directories, etc.). You can also set `LITECODE_<RUNTIME>_PATH` (for example `LITECODE_CLAUDE_PATH`) to point at an executable.
- Use **Recheck** after signing in from a terminal.
- Disable network version checks with `LITECODE_VERSION_CHECK=0` if offline; runtime install/update arrows will not appear.

## App update fails

- Update checks require network access to `github.com` and the GitHub release asset host; the API fallback additionally needs `api.github.com`.
- If the API fallback is rate limited, the error shows the retry time; wait until then or click the update icon again later. Successful checks are cached for 10 minutes.
- HTTP(S) update packages must include a SHA-256 digest from GitHub; a missing or mismatched checksum aborts installation.
- On macOS, if Litecode.app is in a read-only location, move it to a writable location (for example `/Applications` owned by your user) before updating.
- Linux `.deb` updates are downloaded but must be installed with your package manager; AppImage installs replace the running AppImage.

## Gatekeeper blocks the app on macOS

Release builds are ad-hoc signed and not notarized. Right-click **Litecode.app → Open** the first time, or allow it in System Settings → Privacy & Security.

## Git Changes panel is empty or unavailable

- Git is optional per project. Enable `Enable Git` in the project dialog for new workspaces, or ensure the bound folder is already a Git repository.
- Task-scoped diffs use a baseline captured when a run starts; projects without Git still have the workspace Explorer.

## Database or attachments

- Data: `~/.litecode/litecode.db`; attachments: `~/.litecode/attachments/`; built-in workspaces: `~/.litecode/workspaces/`.
- Back up `~/.litecode/` before manual maintenance. Deleting comments/tasks/projects prunes orphaned attachments automatically.
- `runs` and `run_events` are not automatically pruned; large databases can be inspected or compacted with SQLite tooling while the app is closed.

## Useful environment variables

| Variable | Purpose |
|---|---|
| `LITECODE_HOME` | Data directory (default `~/.litecode`) |
| `LITECODE_TOKEN` / `LITECODE_PORT` | Daemon auth token / port (set by the app) |
| `LITECODE_RUN_TIMEOUT_MS` | Agent run timeout (default 30 minutes) |
| `LITECODE_VERSION_CHECK=0` | Disable npm latest-version checks |
| `LITECODE_NPM_REGISTRY` | npm registry base URL for version checks |
| `LITECODE_<RUNTIME>_PATH` | Override a runtime executable path |
| `LITECODE_UPDATE_ENDPOINT` | Debug-build-only update endpoint override for local testing |
