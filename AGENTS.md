# AGENTS.md

Instructions for coding agents working on Litecode.

## Product constraints

- Litecode is a free, local-first, single-user desktop Agent workbench: **Project / Issue / Agent** only.
- Keep it domain-agnostic (code, documents, images, video, websites). Do not assume the user only writes code.
- No login, cloud service, team features, chat integrations, or scheduled automation unless explicitly requested.
- Desktop form factor is **Tauri 2 + local Bun/TypeScript daemon**. Do not turn it into a browser web workbench.
- Visual style follows a light, clean workspace: white cards, thin borders, black primary buttons, narrow icon rail.
- Do not hardcode a Demo/mock Agent as a verification substitute. End-to-end checks must use a real installed CLI (e.g. `codebuddy`).
- Review is generic deliverable acceptance: To Review → Accept, or comment feedback (with screenshots) that moves the task to To Do and can auto-run again in the same Agent session.
- The workspace folder is called **workspace** everywhere; Git is optional via the `Enable Git` toggle, and existing Git repos keep working.

## Layout

- `app/` — React + Vite frontend and Tauri shell.
  - `app/src/App.tsx` — app state, views, modals, websocket refresh, daemon wiring.
  - `app/src/components/` — views/pages (`Board`, `IssuePage`, `ProjectsView`, `AgentsView`, `Sidebar`, modals).
  - `app/src/lib/` — daemon HTTP/WS/SSE client, shared types, formatting/state-machine mirrors.
  - `app/src/styles.css` — all app styles (no CSS framework).
  - `app/src-tauri/` — Rust shell, tray/window commands, daemon sidecar extraction, Tauri configs.
- `daemon/` — local HTTP/WebSocket/SSE server, SQLite store, runner, provider adapters.
  - `src/server.ts` — API routes, auth token, SSE streaming, websocket broadcast.
  - `src/store.ts` — SQLite schema/migrations and CRUD.
  - `src/runner.ts` — run lifecycle, queued comments, session reuse, timeout/cancel recovery.
  - `src/providers/` — Claude Code, Codex, CodeBuddy, Gemini, OpenCode, ACP, custom runtime adapters.
  - `test/` — Bun tests (`bun:test`).
- `scripts/` — `build.sh` (tests + sidecar + Tauri bundles), `dev.sh`, `seed.ts`, `compress-sidecar.ts`.
- `site/` — static marketing site + `llms.txt` + screenshots (deployed by GitHub Pages workflow).
- `docs/` — current architecture, API, state machine, database, development, release, and troubleshooting docs; `docs/archive/` holds historical design snapshots.
- Root docs: `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CITATION.cff`, `llms.txt` (keep `site/llms.txt` in sync; `check:versions` verifies).

## Commands (run from repo root)

- `bun run test` — daemon tests and app unit tests.
- `bun run typecheck` — typecheck daemon and app.
- `bun run check:versions` — verify version strings and `llms.txt` sync.
- `bun run bump:version <x.y.z>` — bump version references and add a CHANGELOG template.
- `cd app && bun run typecheck` — app typecheck only.
- `bun run dev:daemon` — run daemon from TypeScript source.
- `bun run dev:app` — stage a daemon sidecar and start `tauri dev` (debug shell runs daemon source).
- `bun run build:mac-x64` / `bun run build:mac-arm64` / `bun run build:app` — full release build; artifacts land in `release/` (ignored).
- `bun run seed` — seed local data into `~/.litecode/litecode.db` (supports `--reset`; check `scripts/seed.ts` for file options).

## Implementation rules

- Engine changes belong in `daemon/`; keep UI state-machine mirrors (`app/src/lib/format.ts`) aligned when server transitions change.
- When changing SQLite schema, include idempotent `ALTER TABLE` migrations for existing databases in `store.ts`.
- Task statuses: `todo` → `in_progress` → `in_review` → `done`; run statuses are validated in `daemon/src/state-machine.ts`. Server is authoritative.
- `todo`/`in_progress`/`in_review`/`done` filters and transitions must match server rules; don't loosen auth, path confinement, origin allowlist, or body-size limits.
- The updater requires the GitHub asset SHA-256 digest for HTTP(S) packages; keep digest verification intact and `LITECODE_UPDATE_ENDPOINT` debug-only.
- The daemon starts listening immediately; Agent Runtime detection and npm version checks run in the background. Do not move blocking probes before `LITECODE_READY`.
- The desktop shell is single-instance and passes `LITECODE_PARENT_PID` so the daemon stops if the shell exits.
- Comments: only the latest manual comment is editable/deletable. Feedback comments in `in_review` move the task to `todo`; comments during an active run are queued.
- Provider/session behavior: Claude Code, CodeBuddy, and ACP runtimes resume sessions (`--resume` / `session/load`); others fall back to full prompts with all comments.
- The daemon sidecar is gzip-compressed inside the app bundle and extracted by `app/src-tauri/src/main.rs` into the app cache directory. Keep `scripts/compress-sidecar.ts`, Tauri resource mappings, and `.github/workflows/release.yml` in sync if you change resource paths.
- Do not commit generated/ignored output: `app/dist/`, `daemon/dist/`, `app/src-tauri/target/`, `app/src-tauri/gen/`, `app/src-tauri/resources/bin/*`, `release/`, `node_modules/`.
- Keep code comments sparse and useful; prefer existing patterns over new abstractions. No unused helpers/imports.

## Verification before claiming done

1. Run `bun run check:versions`, `bun run typecheck`, and `bun run test`; run `cargo fmt --check` and `cargo clippy -- -D warnings` in `app/src-tauri` when Rust changed.
2. For UI/daemon behavior changes, build (`bun run build:app` or platform build) and check the real app window; for end-to-end flows use a real CLI runtime, not mocks.
3. Verify the packaged sidecar still starts (release build launches the extracted daemon; check `~/Library/Caches/dev.litecode.desktop/` on macOS).
4. Check `git status` and `git diff --check` before committing.

## Release checklist (SemVer)

- Run `bun run bump:version x.y.z` (updates package/Tauri/Cargo/version.ts/CITATION, artifact names in README/workflow/site, version text in site/llms, sitemap lastmod, and adds a CHANGELOG template).
- Replace the CHANGELOG template with real release notes under `## [x.y.z] - YYYY-MM-DD`, including release artifact names; CI builds release notes from it.
- Run `bun run check:versions` to confirm all version strings and `llms.txt` copies match.
- Update behavior docs (`README.md`, `llms.txt`/`site/llms.txt`, `docs/`, `site/index.html`) when user-facing behavior changes.
- Commit, tag `vX.Y.Z`, and push `master` plus the tag. The Release workflow builds macOS x64/arm64, Linux deb/AppImage, Windows NSIS and publishes the GitHub Release. Pushing site changes also deploys Pages.
- Never edit `release/` artifacts into git; they are local build output only.
- CI (`.github/workflows/ci.yml`) runs version checks, typecheck, tests, frontend build, and Rust fmt/clippy; fix red CI before tagging.

## Known CI gotchas

- macOS DMG creation uses `hdiutil create ... -size 400m`; without an explicit size, hdiutil can fail copying the compressed sidecar with a misleading "No space left on device". The workflow retries `hdiutil create` up to three times for transient "Resource busy" failures.
- macOS arm64 runners may queue or fail to be acquired; rerun failed jobs. Linux/Windows jobs finish faster. Publish runs only after all platforms succeed.
