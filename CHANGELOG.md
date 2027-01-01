# Changelog

All notable changes to Litecode are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.1] - 2027-01-01

### Fixed

- **Agent Runtime auto-detection on fresh installs** — local CLI lookup now covers nvm, fnm, mise, asdf, pnpm, cargo, and `~/bin` install locations in addition to the standard system and home directories, and PATH handling uses the platform delimiter. Runtimes installed outside `/usr/local/bin` and `~/.local/bin` are detected instead of only Claude Code showing as installed.

### Added

- **Manual Agent Runtime re-detect** — the Agent Runtime page has a **Re-detect** button backed by `POST /api/providers/refresh`, which re-runs runtime discovery, version checks, and login status without restarting Litecode.

### Release artifacts

- macOS arm64: `litecode-1.1.1-macos-arm64.dmg`
- macOS x64: `litecode-1.1.1-macos-x64.dmg`
- Linux x64: `litecode-1.1.1-linux-x64.deb`, `litecode-1.1.1-linux-x64.AppImage`
- Windows x64: `litecode-1.1.1-windows-x64-setup.exe`

## [1.1.0] - 2026-12-31

### Added

- **Assistant chat** — a dedicated conversation view that talks to the default Agent (or a chosen Agent from `/agent`), keeps an editable Soul and persistent Memory, and supports multiple saved conversations.
- **Session controls** — follow up while the Assistant is working with steer/queue messages (up to 5 pending), remove queued items, rewind to before any user message, and run slash commands (`/help`, `/agent`, `/stop`, `/undo`, `/clear`) with keyboard completion. Rewind and clear detach the provider session so the next turn starts fresh from retained history.
- **Scheduled automations** — create once, interval, or cron automations from the Automations sidebar or by asking the Assistant in natural language; each run creates a task in the project and starts its Agent automatically.
- **Built-in Inbox project** — a default project for tasks and automations when no project is selected.

### Changed

- **Assistant dialog redesign** — litebuddy-inspired centered transcript, muted user bubbles, borderless Assistant answers, composer card with auto-growing input and icon send/stop button, compact pending-queue panel, and a slash-command menu anchored above the input.
- **Navigation and onboarding** — the Assistant entry now sits before Agents in the sidebar, and the onboarding tour opens with creating an Agent.

### Fixed

- **Stop and interrupted replies** — cancelling always clears queued follow-ups and stops the active turn, stale `streaming` replies are marked as interrupted on restart or cancel, and the UI refreshes conversation state after Stop.
- **Chinese localization** — Assistant, Automations, onboarding, and slash-command UI strings are translated.

### Release artifacts

- macOS arm64: `litecode-1.1.0-macos-arm64.dmg`
- macOS x64: `litecode-1.1.0-macos-x64.dmg`
- Linux x64: `litecode-1.1.0-linux-x64.deb`, `litecode-1.1.0-linux-x64.AppImage`
- Windows x64: `litecode-1.1.0-windows-x64-setup.exe`

## [1.0.1] - 2026-12-31

### Fixed

- **Update checks no longer hit GitHub API rate limits** — the updater resolves the latest version from the `releases/latest` redirect and reads platform asset names, sizes, and SHA-256 digests from the release asset page; the GitHub API is only a fallback, successful checks are cached for 10 minutes, and a rate-limited fallback reports the retry time (`HH:mm`).
- **Chinese “智能体” terminology** — the Simplified Chinese UI now translates Agent as “智能体” throughout (for example Agent Runtime → 智能体 Runtime, All Agents → 全部智能体).

### Changed

- **Extensible language selector** — the sidebar language switcher is now a dropdown driven by the locale registry, so adding a language only requires a dictionary and a registry entry.

### Release artifacts

- macOS arm64: `litecode-1.0.1-macos-arm64.dmg`
- macOS x64: `litecode-1.0.1-macos-x64.dmg`
- Linux x64: `litecode-1.0.1-linux-x64.deb`, `litecode-1.0.1-linux-x64.AppImage`
- Windows x64: `litecode-1.0.1-windows-x64-setup.exe`

## [1.0.0] - 2026-12-31

### Added

- **English / 简体中文 UI** — the desktop app now supports English (default) and Simplified Chinese with a language switcher in the sidebar footer; the choice is persisted. Translations use a generic locale registry (`app/src/lib/locales/`) keyed by English source templates so additional languages are easy to add.
- **Bilingual README** — `README.md` remains the default English documentation and `README.zh-CN.md` provides the Simplified Chinese version, both with language links at the top.
- **Internationalized website** — the static site supports English (default) and Simplified Chinese via a generic runtime i18n layer (`site/i18n.js` + `site/locales.js`) with an auto-generated language selector, persisted choice, and translated meta tags/title.

### Changed

- **Storage and runner performance** — schema migrations are tracked with `PRAGMA user_version` (one-time backfill), issue/comment list queries batch project/agent/active-run and attachment lookups, multi-step mutations use transactions, streaming text persistence is coalesced, and event content is bounded.
- **HTTP hardening** — CORS origin allowlist for the Tauri webview, JSON/multipart body limits, early attachment size checks.
- **Desktop shell hardening** — update packages require and verify the GitHub SHA-256 digest, debug-only update endpoint override, CSP configured, single-instance protection, daemon parent-process watchdog, safer Windows installer launch.
- **Frontend reliability** — request/upload timeouts, boot error display with retry, app unit tests.
- **CI and release** — new CI workflow (version checks, typecheck, tests, frontend build, Rust fmt/clippy), version bump/check scripts, DMG creation retries.
- **Documentation** — accurate network/privacy statements, archived outdated design plans, new architecture/API/state machine/database/development/release/security/troubleshooting/contributing docs.

### Release artifacts

- macOS arm64: `litecode-1.0.0-macos-arm64.dmg`
- macOS x64: `litecode-1.0.0-macos-x64.dmg`
- Linux x64: `litecode-1.0.0-linux-x64.deb`, `litecode-1.0.0-linux-x64.AppImage`
- Windows x64: `litecode-1.0.0-windows-x64-setup.exe`

## [0.1.9] - 2026-12-30

### Fixed

- **Slow startup and brief daemon unavailability** — the daemon now starts its HTTP server and reports ready immediately, then performs Agent Runtime detection and npm version checks in the background. Runtime version and login probes run asynchronously and concurrently instead of blocking the event loop, bootstrap requests return a fast local snapshot, and the UI refreshes automatically when detection completes.

### Release artifacts

- macOS arm64: `litecode-0.1.9-macos-arm64.dmg`
- macOS x64: `litecode-0.1.9-macos-x64.dmg`
- Linux x64: `litecode-0.1.9-linux-x64.deb`, `litecode-0.1.9-linux-x64.AppImage`
- Windows x64: `litecode-0.1.9-windows-x64-setup.exe`

## [0.1.8] - 2026-12-30

### Fixed

- **Sidebar footer overlap** — shortened daemon status labels (`Daemon online` / `Reconnecting…`), constrained the title area, kept the version number and update icon from colliding, and cleaned up progress bar spacing inside the daemon card.

### Release artifacts

- macOS arm64: `litecode-0.1.8-macos-arm64.dmg`
- macOS x64: `litecode-0.1.8-macos-x64.dmg`
- Linux x64: `litecode-0.1.8-linux-x64.deb`, `litecode-0.1.8-linux-x64.AppImage`
- Windows x64: `litecode-0.1.8-windows-x64-setup.exe`

## [0.1.7] - 2026-12-30

### Added

- **In-app updates** — a refresh icon beside the version number in the bottom-left card checks GitHub Releases on click. If Litecode is up to date it shows a notice; otherwise it downloads the new release with a compact progress bar, installs it automatically, and restarts the app. Supports macOS DMG/ZIP, Windows NSIS installer, and Linux AppImage packages.

### Release artifacts

- macOS arm64: `litecode-0.1.7-macos-arm64.dmg`
- macOS x64: `litecode-0.1.7-macos-x64.dmg`
- Linux x64: `litecode-0.1.7-linux-x64.deb`, `litecode-0.1.7-linux-x64.AppImage`
- Windows x64: `litecode-0.1.7-windows-x64-setup.exe`

## [0.1.6] - 2026-12-30

### Added

- **System tray icon** — Litecode stays available from the menu bar/tray: left-click the icon to show or hide the main window, use the tray menu to show the app or quit completely, closing the window minimizes it instead of stopping background runs, and clicking the Dock icon restores the window.
- **Workspace Explorer restored** — every task page again offers the read-only Explorer beside Changes: lazy directory tree, file search, changed-file markers, previews for text/code, Markdown, images, video, audio, and PDF, right-click Finder / Terminal / path actions, and a maximize button. The local daemon serves the `/api/issues/:id/files` endpoints again, confined to the project workspace.
- **Developer guide** — added `AGENTS.md` with architecture, commands, implementation rules, verification, and release steps.

### Changed

- **Task review shortcuts** — the task thread header again provides `Explore Files` and `View Changes` buttons (for Git workspaces); the To Review action row shows `Accept`, while sending a feedback comment still moves the task to To Do and can auto-run in the same Agent session.
- **Daemon cache refresh** — the extracted sidecar in the app cache is refreshed when the bundled compressed sidecar is newer, so updates do not reuse an older daemon binary.

### Release artifacts

- macOS arm64: `litecode-0.1.6-macos-arm64.dmg`
- macOS x64: `litecode-0.1.6-macos-x64.dmg`
- Linux x64: `litecode-0.1.6-linux-x64.deb`, `litecode-0.1.6-linux-x64.AppImage`
- Windows x64: `litecode-0.1.6-windows-x64-setup.exe`

## [0.1.5] - 2026-12-30

### Added

- **Review feedback in comments** — task review now centers on the `Review` button beside `Accept`. Sending a comment while a task is in To Review moves it back to To Do, and with Auto-run enabled starts the assigned Agent automatically. Comments sent while the Agent is still working are queued and each runs in order after the current run finishes.
- **Session reuse across runs** — Claude Code, CodeBuddy, and ACP runtimes resume the previous Agent session for follow-up runs, carrying feedback comments and screenshot paths forward without re-explaining the original task; other runtimes fall back to a full prompt that includes every comment.
- **Comment editing and deletion** — edit or delete the latest manual comment directly in the task thread.
- **Run history list** — the task Properties panel lists every run with its time range, status, and duration; click a run to inspect it.
- **Live streaming output** — run output streams incrementally over SSE while the Agent works, and past runs can be reopened from the thread or properties.
- **Project list controls** — Projects can be shown as compact cards (default) or as a list; both the All Tasks board and each project board have a `← Projects` button to return to the project list.

### Changed

- **Simpler task thread** — the active run's live output stays inline, the review header shows `Review` and `Accept`, and the task's run list replaces the old footer summary.
- **Smaller app package** — the daemon sidecar is now gzip-compressed inside the app bundle and extracted to the cache directory on launch, cutting the installed app footprint by about half.
- **Cleanup** — removed the unused workspace Explorer UI, its daemon file-browsing endpoints, and dead styles and imports.

### Removed

- **Workspace Explorer** — the read-only Explorer tab and `/api/issues/:id/files` endpoints are gone; review files through the task-scoped Changes panel instead.

### Release artifacts

- macOS arm64: `litecode-0.1.5-macos-arm64.dmg`
- macOS x64: `litecode-0.1.5-macos-x64.dmg`
- Linux x64: `litecode-0.1.5-linux-x64.deb`, `litecode-0.1.5-linux-x64.AppImage`
- Windows x64: `litecode-0.1.5-windows-x64-setup.exe`

## [0.1.4] - 2026-12-29

### Added

- **Cancel task mark** — tasks can be marked as canceled without changing their board status. Marked tasks show a `Canceled` pill, dimmed card styling, and a banner in the task view; the mark is cleared automatically when a new run starts. Backed by new `cancel-task` and `uncancel` endpoints.
- **Board card context menu** — right-click any task card for Open task, Run task, Stop run, Cancel task / Clear cancel mark, and Delete task. Cards also show quick Stop Run and Delete buttons.
- **Cancel controls in task detail** — cancel a task or clear its cancel mark directly from the task page header and banner.

### Fixed

- **Streamed ACP output** — streamed ACP message and thought chunks are now merged into single text and thinking blocks with throttled live updates, instead of one log entry per chunk, and the final output and agent comment keep the full merged text.

### Release artifacts

- macOS arm64: `litecode-0.1.4-macos-arm64.dmg`
- macOS x64: `litecode-0.1.4-macos-x64.dmg`
- Linux x64: `litecode-0.1.4-linux-x64.deb`, `litecode-0.1.4-linux-x64.AppImage`
- Windows x64: `litecode-0.1.4-windows-x64-setup.exe`

## [0.1.3] - 2026-12-29

### Added

- **Workspace Explorer** — every task page now has an Explorer tab beside Changes for read-only browsing of the project workspace. It loads folders on demand, searches files, marks files changed by the task, and previews text/code, Markdown (including GitHub-style tables), images, video, audio, and PDF; other binary files can be opened in the system app. Right-click menus provide Preview, Open in Default App/Finder, Open in Terminal, Copy Path, Copy Relative Path, and Expand/Collapse Folder actions.
- **Maximize changes panel** — the Changes / Explorer panel opens wider by default (960px) and can be maximized to fill the task view and restored again.
- **Collapsible sidebar** — collapse the middle navigation column to a slim rail; the choice is remembered across restarts.
- **Richer Markdown preview** — GitHub-style tables with column alignment, zebra striping, inline formatting, and horizontal scrolling for wide tables.

### Changed

- **Simpler board** — the Backlog column is removed; new tasks start in To Do and move through To Do → In Progress → To Review → Done.
- **Cleaner Changes actions** — removed the redundant Refresh and Open Folder buttons from the Changes area; file and folder actions now live in the Explorer right-click menu instead.
- **Context menus open at the pointer** — Explorer right-click menus now render above the panel at the click position, open to the right of the pointer, and stay inside the viewport.
- **Read-only workspace file API** — the local daemon serves directory listing, search, file preview, and raw media endpoints confined to the project workspace, blocking path traversal and symlink escapes.

### Release artifacts

- macOS arm64: `litecode-0.1.3-macos-arm64.dmg`
- macOS x64: `litecode-0.1.3-macos-x64.dmg`
- Linux x64: `litecode-0.1.3-linux-x64.deb`, `litecode-0.1.3-linux-x64.AppImage`
- Windows x64: `litecode-0.1.3-windows-x64-setup.exe`

## [0.1.2] - 2026-12-29

### Changed

- **Project-centric navigation** — Projects is now the top-level work view; each project opens its own task board, and `All Tasks` remains available as a secondary view in the sidebar. Litecode opens on the Projects list, and deleting the active project returns to it.
- **Unified workspace naming** — the project form and project views consistently call the working folder `Workspace` and no longer split projects into Bound directories and Internal workspace.
- **Optional Git** — projects now have an `Enable Git` toggle in the project dialog (off by default, best suited to code and docs rather than images or videos). Enabling it initializes Git in the workspace when needed, while existing Git repositories keep working regardless of the toggle.
- **Wrapped diff lines** — long lines in the Changes panel wrap instead of forcing horizontal scrolling.

### Release artifacts

- macOS arm64: `litecode-0.1.2-macos-arm64.dmg`
- macOS x64: `litecode-0.1.2-macos-x64.dmg`
- Linux x64: `litecode-0.1.2-linux-x64.deb`, `litecode-0.1.2-linux-x64.AppImage`
- Windows x64: `litecode-0.1.2-windows-x64-setup.exe`

## [0.1.1] - 2026-12-29

### Added

- **Per-runtime model selection** — creating or editing an Agent now offers a model picker populated from the selected Agent Runtime's common models (Claude Code, OpenAI Codex, CodeBuddy, Gemini CLI, OpenCode, and more), plus a custom model input and a default option.
- **Expanded Agent Runtime support** — added native Gemini CLI support and 19 ACP runtimes (GitHub Copilot CLI, Cursor CLI, Grok, Kimi Code, Qwen Code, Droid, Goose, Cline, Kilo Code, Auggie, Hermes Agent, Antigravity, Kiro CLI, Devin, DeepSeek Harness, Qoder CLI, OMP, Muse Code, MiMo Code).
- **Manual Custom Runtimes** — add, edit, and delete named custom runtimes with a command, extra args, and description; assign them to Agents like built-in runtimes.
- **Agent Runtime install / update** — startup version checks show an update arrow (`→ vX.Y.Z ↓`) for outdated runtimes and a download arrow for missing runtimes, with one-click npm / bun / brew / self-update execution.
- **Agent Runtime login indicators** — installed runtimes show `Signed in`, `Sign in required`, or `No sign-in required`; sign-in opens the system Terminal with each runtime's own official CLI command (for example `claude auth login`, `codex login`, `qodercli login`, `opencode auth login`) and offers a Recheck button. Litecode never provides a unified login or stores credentials.
- **Task-scoped Changes panel** — the Changes panel now shows every file changed by the task, including changes the Agent committed during the run as well as uncommitted files, organized in a directory tree; pre-existing unrelated untracked files are excluded.
- **Task Auto-run** — tasks now have a persistent Auto-run option (checked by default when creating a task); when enabled, the assigned Agent starts automatically on creation and again after Request Changes, Reopen, or moving the task to To Do, instead of requiring Start Agent at each stage. Auto-run can also be toggled in the task Properties panel; failed runs still wait for an explicit retry.

### Changed

- Agent Runtime detection, version checks, and login status are cached after startup; manual Recheck refreshes login state on demand.
- OpenCode, Cline, Goose, Kilo Code, and OMP are marked as configuration-only (`No sign-in required`).

### Fixed

- Qoder login status now reads the official `~/.qoder/.auth/user` session file so a successful `qodercli login` is recognized.
- The task Changes panel no longer misses files that were committed by the Agent or shows unrelated working-tree leftovers.

### Release artifacts

- macOS arm64: `litecode-0.1.1-macos-arm64.dmg`
- macOS x64: `litecode-0.1.1-macos-x64.dmg`
- Linux x64: `litecode-0.1.1-linux-x64.deb`, `litecode-0.1.1-linux-x64.AppImage`
- Windows x64: `litecode-0.1.1-windows-x64-setup.exe`

## [0.1.0] - 2026-12-28

### Added

- **Local-first desktop workbench** — Tauri 2 app + compiled Bun/TypeScript daemon sidecar, with SQLite data under `~/.litecode/` and no accounts or cloud dependencies.
- **Projects** — bind a local working directory or use the auto-created internal workspace at `~/.litecode/workspaces/<project-id>`; sidebar Views filter by All projects, Bound directories, and Internal workspace.
- **Tasks** — five-column kanban board (Backlog / To Do / In Progress / To Review / Done), full task detail page, strict task/run state machines, assignment, priority, run history, and restart recovery.
- **Task changes panel** — for Git-bound projects, browse a changed-file directory tree and load one file's colored unified diff on click.
- **Comments and review** — paste screenshots directly into comments, accept deliverables, request changes, and reopen tasks with unsent feedback carried into the next run prompt.
- **Agents and dependencies** — create Agents with an Agent Runtime and Skills grouped under Dependencies; Agent Runtime page lists detected runtimes, versions, paths, and models; Skills Library page supports create/edit/delete plus import from `~/.agents/skills`.
- **Skills bound at runtime** — selected Skills are materialized into a temporary run directory and referenced in the prompt with name, description, and local `SKILL.md` path.
- **English UI and docs** — all interface copy, errors, logs, README, design docs, and seed data are in English.
- **Landing site** — static site at https://warm3snow.github.io/litecode/ with download links, GitHub and X links, and SEO metadata.

### Release artifacts

- macOS arm64: `litecode-0.1.0-macos-arm64.dmg`
- macOS x64: `litecode-0.1.0-macos-x64.dmg`
- Linux x64: `litecode-0.1.0-linux-x64.deb`, `litecode-0.1.0-linux-x64.AppImage`
- Windows x64: `litecode-0.1.0-windows-x64-setup.exe`
