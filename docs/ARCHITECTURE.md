# Architecture

Litecode is a local-first desktop workbench built from three layers:

```
Tauri 2 desktop shell (Rust)  ── starts sidecar, tray/window, app updates
        │  local HTTP + WebSocket + SSE on 127.0.0.1 with a per-launch random token
        ▼
Bun / TypeScript daemon (compiled single binary)
  ├─ server.ts       HTTP API, SSE run streaming, WebSocket broadcasts
  ├─ store.ts        SQLite schema/migrations + CRUD
  ├─ runner.ts       agent process lifecycle, streaming, queue, sessions
  └─ providers/      Claude Code, Codex, CodeBuddy, Gemini, OpenCode, ACP, custom
        │
        ▼
~/.litecode/litecode.db, ~/.litecode/attachments/, ~/.litecode/workspaces/
```

## Desktop shell (`app/src-tauri/src/main.rs`)

- Generates a random token and spawns the daemon sidecar with `LITECODE_TOKEN`, `LITECODE_PORT=0`, and `LITECODE_PARENT_PID`.
- Extracts the gzip-compressed sidecar from app resources into the app cache directory, keyed by app version, and reuses it while the packed resource is unchanged.
- Reads `LITECODE_READY=<json>` from the daemon stdout, stores the daemon URL/token, and emits `daemon-ready` to the webview.
- Provides tray/window behavior, system commands (`open_path`, `open_url`, `run_in_terminal`), and the in-app updater.
- Registers the single-instance plugin: a second launch focuses the existing window instead of spawning another daemon.
- Stops the daemon child on exit; the daemon also watches `LITECODE_PARENT_PID` and shuts itself down if the shell disappears.

## Startup sequence

1. Rust spawns/extracts the daemon and waits for its first stdout line.
2. Daemon opens SQLite (`~/.litecode/litecode.db`), runs idempotent schema migrations, and recovers interrupted runs.
3. Daemon starts `Bun.serve` on a random `127.0.0.1` port and prints `LITECODE_READY`.
4. Daemon warms Agent Runtime status in the background: asynchronous, concurrent CLI probes, then npm latest-version checks. Results update the cache and broadcast `providers.updated`.
5. Webview calls `daemon_info`, listens for `daemon-ready`, connects WebSocket, and requests `/api/bootstrap`.
6. Before background detection finishes, `/api/bootstrap` returns a fast filesystem-based provider snapshot; the UI refreshes automatically when `providers.updated` arrives.

## HTTP service (`daemon/src/server.ts`)

- Listens only on `127.0.0.1`, random port by default.
- Every `/api/*` request requires the token in `X-Litecode-Token` (or `Authorization: Bearer`). Read-only media/event endpoints also accept `?token=` for browser `EventSource`/`<img>` usage.
- CORS is restricted to the Tauri webview origins and local Vite dev origins; other browser origins receive `403`.
- JSON bodies are capped at 1 MB; multipart attachment uploads are capped at 10 MB per image (12 MB request ceiling).
- Run output streams over SSE; state changes broadcast over WebSocket (`issue.updated`, `run.updated`, `agent.updated`, `project.updated`, `providers.updated`).

See [API.md](API.md) for routes and events.

## Runner (`daemon/src/runner.ts`)

- One active run per task; global concurrency is currently unbounded (each task can run one Agent process).
- Builds a provider-specific invocation, passes the task prompt on stdin or as an argument depending on the runtime, and streams parsed events to `run_events` and the bus.
- Streaming text is emitted immediately over SSE, while SQLite writes are coalesced (about 250 ms) and flushed at stream end to avoid write amplification.
- Resumes the latest session for Claude Code, CodeBuddy, and ACP runtimes; other runtimes receive a full prompt containing the comments.
- Supports timeout, cancellation, queued follow-up comments, skill materialization, and crash recovery on next startup.

See [STATE_MACHINE.md](STATE_MACHINE.md) for transitions and queue behavior.

## Storage (`daemon/src/store.ts`)

- SQLite in WAL mode with foreign keys enabled.
- Schema changes are additive and idempotent (`ALTER TABLE` checks + `PRAGMA user_version` for one-time data migrations).
- Attachments are stored as files under `~/.litecode/attachments/<id>` and pruned when no longer referenced.
- Lists batch project/agent/active-run and comment-attachment lookups to avoid per-row queries.

See [DATABASE.md](DATABASE.md) for tables and indexes.

## Frontend (`app/src`)

- React 19 + Vite, embedded into the Tauri binary; no browser web workbench.
- `App.tsx` owns daemon discovery, bootstrap state, WebSocket refresh, modals, and toasts.
- `lib/daemon.ts` wraps HTTP requests with token auth and timeouts, plus SSE subscription helpers.
- Views: project board, task page with comments/Changes/Explorer, Projects, Agents, Agent Runtime, Skills.

## Update flow (`app/src-tauri/src/main.rs`)

1. User clicks the refresh icon beside the version in the sidebar. Results are cached for 10 minutes to avoid repeat requests.
2. Shell reads the latest release tag from the `github.com/.../releases/latest` redirect (no API quota), compares SemVer, and only fetches the platform asset list when an update exists. Asset names, sizes, and SHA-256 digests come from the release asset listing page; the GitHub Releases API is only a fallback, and a rate-limited API response surfaces a retry time instead of a raw error. `LITECODE_UPDATE_ENDPOINT` (debug-build only) bypasses this flow for local testing.
3. If newer, the frontend starts the download automatically; the shell streams to the app cache, emits `app-update-progress` events, and verifies the SHA-256 digest for HTTP(S) packages.
4. macOS mounts the DMG (or unzips `.app.zip`), stages a copy, swaps the current `.app`, detaches, and relaunches after stopping the daemon. Windows runs the NSIS installer silently and relaunches; Linux replaces the AppImage.

## Packaging

- `scripts/build.sh` runs daemon tests, compiles the sidecar for the target, compresses it, typechecks, builds Tauri bundles, and copies artifacts into `release/` (ignored).
- `.github/workflows/release.yml` builds macOS x64/arm64 DMG, Linux deb/AppImage, Windows NSIS installer, and publishes a GitHub Release from `CHANGELOG.md`.
- `.github/workflows/ci.yml` runs version checks, typecheck, daemon + app tests, frontend build, and Rust format/clippy on pushes and PRs.
