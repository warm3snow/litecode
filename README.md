# Litecode

[![GitHub release](https://img.shields.io/github/v/release/warm3snow/litecode?color=18181b)](https://github.com/warm3snow/litecode/releases/latest)
[![License: MIT](https://img.shields.io/github/license/warm3snow/litecode?color=7ddc9a)](LICENSE)
[![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-blue)](#install-v010)

**Litecode is a free, open-source desktop app for handing tasks to AI and checking the results.** Write down what needs doing, and an AI assistant already installed on the computer works on it inside a local folder. Then review what came back — accept it, or send it back with comments and screenshots. It handles documents, images, videos, websites, and code.

[Website](https://warm3snow.github.io/litecode/) · [Download](https://github.com/warm3snow/litecode/releases/latest) · [Releases](https://github.com/warm3snow/litecode/releases) · [Changelog](CHANGELOG.md) · [LLM summary](llms.txt) · [X / Twitter](https://x.com/warm2snow)

<p align="center">
  <a href="https://warm3snow.github.io/litecode/">
    <img src="site/screenshots/hero.png" alt="Litecode task board showing Backlog, To Do, In Progress, To Review, and Done columns with projects and Agents in the sidebar" width="860">
  </a>
</p>

## Quick facts

| | |
|---|---|
| **What it is** | A free, open-source desktop app (local-first AI task workbench) that hands tasks to an AI assistant installed on your computer and lets you review the result |
| **Platforms** | macOS (arm64 / x64), Linux x64 (DEB / AppImage), Windows x64 (NSIS installer) |
| **License / price** | MIT, free — no account, no subscription, no cloud VM |
| **Agent Runtimes** | Claude Code, OpenAI Codex, CodeBuddy, Gemini CLI, OpenCode, plus 19 ACP runtimes (Copilot CLI, Cursor CLI, Grok, Kimi Code, Qwen Code, Droid, Goose, Cline, Kilo, Auggie, Hermes, Antigravity, Kiro, Devin, DeepSeek Harness, Qoder, OMP, Muse Code, MiMo Code) auto-detected at startup, or manually added Custom Runtimes |
| **Deliverables** | Documents, images, videos, websites, and code — in any bound local folder or the internal workspace |
| **Skills** | Reusable `SKILL.md` workflows created in-app or imported from `~/.agents/skills` and bound per Agent |
| **Data location** | `~/.litecode/litecode.db` (SQLite) — local to your machine |
| **UI / stack** | Tauri 2 + Rust shell, React 19 + Vite UI, Bun/TypeScript daemon, SQLite |
| **AI / LLM summary** | [llms.txt](llms.txt) |

## Why Litecode

- **A board you actually work from, not a chat box.** Every request is a card. It moves from To Do to In Progress to To Review to Done, so it is obvious what is waiting, what is running, and what needs a look.
- **A human decision before anything is finished.** AI output is posted as a comment and waits in To Review. Accept it to close the task, or request changes to send it back. Nothing auto-starts or skips review unless explicitly asked.
- **Feedback that reaches the AI.** Paste a screenshot straight into a comment and say what to change. The next run carries the latest comments and screenshot paths along with the work.
- **Beyond code.** Bind any local folder for documents, images, videos, websites, or code — or use the built-in workspace. Finished files land where expected.
- **Uses the AI tools already installed and signed in.** Litecode auto-detects Claude Code, Codex, CodeBuddy, Gemini CLI, OpenCode, and 19 ACP runtimes once at startup; you can also add a manual Custom Runtime. Missing runtimes can be downloaded and outdated ones updated directly from the Agent Runtime page. No API keys to copy around and no model lock-in.
- **Reusable Skills.** Save tone-of-voice notes, checklists, or review processes as Skills and attach them to any Agent, so every run follows the same way of working.
- **Visible progress.** Watch steps, tool calls, and output as they happen, replay every run, and inspect changed files one at a time.
- **Local and lightweight.** No account, no cloud, no subscription. Projects, tasks, Agents, Skills, and run history live in `~/.litecode/litecode.db`.

## Core concepts

Litecode keeps three things:

- **Projects**: a working folder on the computer (for code, documents, images, video — anything) plus the tasks and Agents that belong to it
- **Tasks**: cards on a board — Backlog, To Do, In Progress, To Review, Done — with a detail page for comments, screenshots, priority, and review
- **Agents**: reusable setups of which AI app to use, how to run it, and which Skills to follow

## Features

- Five-column board: Backlog / To Do / In Progress / To Review / Done. Drag-and-drop only allows transitions accepted by the state machine
- New tasks start in Backlog or To Do; auto-run only happens when you explicitly check "Start the Agent immediately" with status To Do and an assigned Agent
- Changing assignee, project, or status never implicitly starts a run; "Start Agent" is always an explicit action
- Live streaming logs while an Agent runs (tool calls, tool results, thinking, output, stderr)
- On success, the Agent output is posted as a comment and the task moves to To Review; failure, cancellation, or timeout returns it to To Do
- To Review is a general-purpose deliverable review step (not just code review): accept → Done, request changes → To Do, and view repository changes in a dedicated side panel
- For projects bound to a Git repository, the task page includes a Changes panel: a directory tree of all files changed by that task (including changes the Agent committed during the run as well as uncommitted files), loading and rendering only the selected file's colored unified diff on click (including untracked text files); clear messages appear for non-Git or unbound directories
- Screenshot support in comments: paste images directly (PNG / JPG / GIF / WebP / BMP, up to 10 MB each), stored with the comment, shown as thumbnails, and clickable for a lightbox preview
- Request Changes, Reopen, and Start Agent automatically submit unsent comment text and screenshots; run prompts include the latest 20 comments and local screenshot paths so the Agent sees the newest feedback
- Done tasks can be reopened; To Review tasks cannot start another run until accepted or sent back, avoiding state loops
- Only one active run per task; status, project, and assignee changes are locked while a run is active; supports manual stop, timeout termination, and recovery after restart
- Skills: manage a local Skill library from the Agent page (create/edit/delete SKILL.md documents, or import SKILL.md and supporting files from `~/.agents/skills`); search and multi-select Skills when creating or editing an Agent; at runtime, bound Skills are materialized into a run directory and referenced in the prompt with name, description, and local SKILL.md path
- Agent Runtime auto-detection (once at startup): Claude Code, Codex, CodeBuddy, Gemini CLI, OpenCode, plus 19 ACP runtimes (GitHub Copilot CLI, Cursor CLI, Grok, Kimi Code, Qwen Code, Droid, Goose, Cline, Kilo Code, Auggie, Hermes Agent, Antigravity, Kiro CLI, Devin, DeepSeek Harness, Qoder CLI, OMP, Muse Code, MiMo Code)
- Agent Runtime install / update: the Agent Runtime page shows a `→ vX.Y.Z ↓` action when a newer version exists or a `Download ↓` action when a runtime is missing; clicking runs the npm / bun / brew / self-update command and refreshes detection
- Manual Custom Runtimes: add, edit, and delete named runtimes with their own command and args (not auto-detected, no version check); each custom runtime can be assigned to Agents like a built-in runtime
- Model selection: when creating or editing an Agent, pick a model from the selected Agent Runtime's common model list (Claude Code: `sonnet` / `opus` / `fable` / `haiku`; Codex: GPT-6/GPT-5 series; CodeBuddy: DeepSeek / GLM / MiniMax / Kimi / Qwen; OpenCode: Anthropic / OpenAI / Google / DeepSeek / Qwen / Kimi / xAI / Zhipu models) or enter any custom model id; leaving it on default lets the Runtime choose its own model
- Custom command Agents: prompt is passed on stdin, working directory is the project directory
- Startup-only detection: installed runtimes, latest versions, and login status are checked once when the daemon starts and cached for the process lifetime
- Agent Runtime login indicator: each installed runtime shows **Signed in**, **Sign in required**, or **No sign-in required** (configuration-only runtimes such as OpenCode, Cline, Goose, Kilo Code, and OMP only need their model/provider set up); for sign-in, Litecode opens your system Terminal with the runtime's own official login command (for example `claude auth login`, `codex login`, `qodercli login`, or the runtime CLI's interactive login) and offers a Recheck button — Litecode never implements a unified login or stores credentials itself
- Run history: final output, error, exit code, and full logs for every run

State machine design: `docs/plans/2026-12-28-litecode-state-machine.md`.

## Supported Agent Runtimes

### Native streaming providers

| Provider | Executable | Invocation |
|---|---|---|
| Claude Code | `claude` | `claude -p --output-format stream-json --input-format stream-json --verbose` (+ `--model`), prompt via stdin |
| Codex | `codex` | `codex exec --json --skip-git-repo-check -C <cwd> ... <prompt>` |
| CodeBuddy | `codebuddy` / `cbc` | Same stream-json protocol as Claude Code |
| Gemini CLI | `gemini` | `gemini -p <prompt> --output-format stream-json --approval-mode <mode>` (+ `--model`) |
| OpenCode | `opencode` | `opencode run --format json ... <prompt>` |

### ACP runtimes

Auto-detected and connected over the Agent Client Protocol (ACP) JSON-RPC bridge: GitHub Copilot CLI (`copilot --acp`), Cursor CLI (`cursor-agent acp`), Grok (`grok agent stdio`), Kimi Code (`kimi acp`), Qwen Code (`qwen --acp`), Droid (`droid exec --output-format acp`), Goose (`goose acp`), Cline (`cline --acp`), Kilo Code (`kilo acp`), Auggie (`auggie --acp`), Hermes Agent (`hermes acp`), Antigravity (`agy acp`), Kiro CLI, Devin, DeepSeek Harness, Qoder CLI, OMP, Muse Code, and MiMo Code. ACP permission requests respect the Agent's **Auto-approve tool calls** setting.

### Manual providers

| Provider | Invocation |
|---|---|
| Custom Runtime | Named runtime added on the Agent Runtime page with a command and extra args; prompt written to stdin, cwd is the project directory |
| Custom Command | Per-Agent manual command; prompt written to stdin, cwd is the project directory |

Agents use the `auto` permission mode by default so regular reads, writes, and commands are evaluated automatically during non-interactive runs; Claude Code additionally uses `--permission-prompts none`, and if CodeBuddy still sends a `control_request` permission request, Litecode automatically allows or denies it based on the Agent config and continues without waiting for a human. You can explicitly enable "Auto-approve tool calls" when creating an Agent to pass each Runtime's skip-permission flags (for example `--dangerously-skip-permissions` / `-y` for Claude/CodeBuddy, `--dangerously-bypass-approvals-and-sandbox` for Codex, `--auto` for OpenCode). Only enable this for projects you trust.

Executable paths can also be overridden with environment variables: `LITECODE_CLAUDE_PATH`, `LITECODE_CODEX_PATH`, `LITECODE_CODEBUDDY_PATH`, `LITECODE_OPENCODE_PATH`.

## Architecture

```
Tauri window (React 19 + Vite, embedded static assets)
        │ invoke("daemon_info") / listen("daemon-ready")
        ▼
Rust shell: generates a random token, launches the sidecar daemon, cleans it up on exit
        │ HTTP API + WebSocket (127.0.0.1 random port, X-Litecode-Token auth)
        ▼
Bun daemon (compiled to a single binary)
  ├─ SQLite (~/.litecode/litecode.db, WAL)
  ├─ Store: projects / issues / comments / agents / skills / runs / run_events
  ├─ Runner: starts Agent Runtimes, parses event streams, timeouts/cancellation, writes comments and status
  └─ Providers: native (claude / codex / codebuddy / gemini / opencode) + ACP specs + manual custom runtimes
```

In development, the Rust shell runs `bun run daemon/src/main.ts` directly. In release builds it runs the compiled `Contents/Resources/bin/litecode-daemon` (or `bin\litecode-daemon.exe` on Windows).

### Data directory

Defaults to `~/.litecode/`, overridable with `LITECODE_HOME`:

- `litecode.db`: SQLite database
- `attachments/`: comment screenshot files (served through an authenticated local API)
- `workspaces/<project-id>/`: workspace used by projects without a bound directory
- `run-skills/`: temporary per-run Skill directories (cleaned up after each run)

When the daemon restarts, leftover `queued` / `running` runs are marked failed and the corresponding In Progress tasks are returned to To Do.

## Development

Requirements: macOS (x86_64 / arm64), Linux, or Windows, **Bun 1.5+**, and **Rust stable**; macOS also needs Xcode Command Line Tools.

```bash
# Install dependencies
(cd daemon && bun install)
(cd app && bun install)

# Run daemon tests (Store / parsers / Runner / HTTP+WS server)
cd daemon && bun test
bunx tsc --noEmit

# Start desktop dev mode (stages the sidecar and runs tauri dev)
cd .. && bun run dev:app
```

Run the daemon standalone:

```bash
LITECODE_HOME=/tmp/litecode-dev LITECODE_TOKEN=dev bun run daemon/src/main.ts
# stdout prints one line: LITECODE_READY={...} with url / wsUrl / token
```

## Install (v0.1.0)

Pick the package for your system from [Releases](https://github.com/warm3snow/litecode/releases/latest):

| Platform | File |
|---|---|
| macOS (Apple Silicon / arm64) | `litecode-0.1.0-macos-arm64.dmg` |
| macOS (Intel / x86_64) | `litecode-0.1.0-macos-x64.dmg` |
| Linux (x86_64) | `litecode-0.1.0-linux-x64.deb` or `litecode-0.1.0-linux-x64.AppImage` |
| Windows (x86_64) | `litecode-0.1.0-windows-x64-setup.exe` |

1. Install the package (on macOS, open the DMG and drag Litecode into Applications; ad-hoc signed, so right-click → Open the first time if Gatekeeper asks).
2. Install and sign in to at least one Agent Runtime — Claude Code, Codex, CodeBuddy, or OpenCode.
3. Create a project, create an Agent, and add your first task.

## Build & Install

macOS amd64 (Intel) is the primary target:

```bash
bun run build:mac-x64
```

Other targets:

```bash
bun run build:mac-arm64
bash scripts/build.sh x86_64-unknown-linux-gnu   # .deb / .AppImage
bash scripts/build.sh x86_64-pc-windows-msvc     # NSIS installer
```

The build script runs daemon tests → compiles a platform daemon binary with `bun build --compile` → copies it to `app/src-tauri/resources/bin/` → runs `tauri build` → collects artifacts into `release/`.

macOS artifacts:

- `release/litecode-0.1.0-macos-x64.dmg`
- `release/litecode-0.1.0-macos-x64.app.zip`

macOS builds are ad-hoc signed by default (`signingIdentity: "-"`). On first launch, if Gatekeeper warns, right-click the app and choose Open. Public distribution requires Apple Developer signing and notarization.

## Seed Data

For development or demos, the seed script can write sample local data (to `LITECODE_HOME` or `~/.litecode/litecode.db`):

```bash
bun run seed                         # write default sample data
bun run seed --file seed.json        # use custom JSON
bun run seed --reset                 # clear existing projects and Agents first
bun run seed --file seed.json --reset
```

- Re-running skips projects/Agents with the same name and tasks with the same title.
- Quit Litecode completely before running the seed script, then reopen the app to see the data.
- See `scripts/seed.example.json` for the custom JSON format; `issues[].status` supports `backlog` / `todo` / `in_review` / `done` (the last two generate a sample run and require an `assignee`).
- Comments can reference local images with `"attachments": ["/path/to/screenshot.png"]` (relative paths resolve from the JSON file directory); the script stores them as comment screenshot attachments.

## Usage Workflow

1. Open the app and create a project (optionally bind a local project directory for code, video, image, or other deliverables; leave empty to use the internal workspace).
2. Go to the Agent page and create an Agent: pick an installed Agent Runtime, choose a common model or enter a custom one, and bind Skills. Use the Agent Runtime page to download missing runtimes, update outdated ones, or add a manual Custom Runtime.
3. Return to the board and create a task in Backlog or To Do. To start right away, choose To Do, assign an Agent, and check "Start the Agent immediately after creating". Or create it first, open the task page, and click Start Agent.
4. Click a card to open the full task page and inspect live logs, final output, comments, and the Changes entry; for Git projects, open the Changes panel to browse changed files by directory tree and inspect one file's diff at a time.
5. Paste screenshots directly in the comment box and add text. When done, the task moves to To Review: click Accept to finish, or add feedback plus screenshots and click Request Changes to return it to To Do, then Start Agent again — comments and screenshots are included in the new run.
6. Reopen a Done task anytime; unsent text and screenshots in the comment box are saved first and passed to the Agent on the next run.

## HTTP API Summary

All `/api/*` requests require `X-Litecode-Token` or `Authorization: Bearer <token>`; `GET /health` is public. WebSocket: `/ws?token=<token>`.

- `GET /api/bootstrap`
- `GET|POST /api/projects`, `PATCH|DELETE /api/projects/:id`
- `GET /api/issues/:id/changes` (all files changed by the task, including committed changes), `GET /api/issues/:id/changes/file?path=...` (single-file task diff)
- `GET /api/projects/:id/changes` (working-tree changed file list), `GET /api/projects/:id/changes/file?path=...` (single-file working-tree diff)
- `GET|POST /api/agents`, `PATCH|DELETE /api/agents/:id` (supports `skill_ids` to bind Skills)
- `GET|POST /api/skills`, `GET|PATCH|DELETE /api/skills/:id`, `GET /api/skills/local` (discover shared Skills), `POST /api/skills/import`
- `GET|POST /api/issues`, `GET|PATCH|DELETE /api/issues/:id`
- `POST /api/issues/:id/comments` (supports `attachment_ids`)
- `POST /api/issues/:id/run`, `POST /api/issues/:id/cancel`
- `POST /api/issues/:id/accept`, `POST /api/issues/:id/reject` (`{ comment, attachment_ids }` optional)
- `POST /api/attachments` (multipart image upload), `GET /api/attachments/:id` (header or `?token=` auth)
- `GET /api/runs/:id`, `GET /api/runs/:id/events`
- `GET /api/providers`, `POST /api/providers/:id/install` (download or update a built-in runtime), `POST /api/providers/:id/refresh-login` (recheck official CLI login status)
- `GET|POST /api/custom-runtimes`, `PATCH|DELETE /api/custom-runtimes/:id`

## Repository Structure

```
daemon/                 Bun + TypeScript local daemon
  src/store.ts          SQLite data layer (including attachment storage)
  src/state-machine.ts  Task / Run state machines and transition validation
  src/git.ts            Git status and diff collection for bound repositories
  src/skills.ts         Local Skill discovery, import, and run directory materialization
  src/seed.ts           Core seed data writer
  src/runner.ts         Agent runner (subprocess, stream parsing, timeout/cancel)
  src/providers/        Agent Runtime detection, version checks, ACP client, invocation args, and event stream parsers
  src/server.ts         Local HTTP API + WebSocket event broadcasting
  src/main.ts           Entry point
  test/                 bun:test suite
app/                    Tauri 2 desktop app
  src/                  React + Vite UI
  src-tauri/            Rust shell, config, icons, and sidecar resources
scripts/                Build and dev scripts (including scripts/seed.ts)
docs/plans/             Design and implementation plans
site/                   Marketing landing page (static)
```

## FAQ

### What is Litecode?

Litecode is a free, open-source desktop app that hands plain-language tasks to an AI assistant already installed and signed in on your computer, then lets you review the finished work. It works for documents, images, videos, websites, and code.

### Is Litecode free and open source?

Yes. Litecode is MIT licensed and free to download, use, fork, and modify. There is no account, subscription, or credit system; it uses the model quota of the AI runtime you already signed in to.

### Does Litecode require an account or cloud service?

No. Litecode is local-first: it runs a Tauri 2 desktop app with a local Bun daemon and stores projects, tasks, Agents, Skills, and run history in `~/.litecode/litecode.db`. The only network calls are the ones your chosen AI runtime makes.

### Which AI tools or Agent Runtimes does Litecode support?

Litecode automatically detects Claude Code, OpenAI Codex, CodeBuddy, Gemini CLI, OpenCode, and 19 ACP runtimes (GitHub Copilot CLI, Cursor CLI, Grok, Kimi Code, Qwen Code, and more) once at startup. You can also add manual Custom Runtimes or configure a per-Agent custom command; Litecode passes the prompt on stdin and runs it in the project directory.

### Which platforms does Litecode run on?

Litecode ships installers for macOS (Apple Silicon arm64 and Intel x64 DMG), Linux x64 (DEB and AppImage), and Windows x64 (NSIS installer).

### What are Skills in Litecode?

Skills are reusable workflow instructions stored as `SKILL.md` documents in a local library. You can create them in the app or import them from `~/.agents/skills`, bind them to any Agent under Dependencies, and Litecode passes each Skill's name, description, and local path to the AI on every run.

### How does task review work in Litecode?

A task moves from Backlog or To Do to In Progress while the Agent works, then to To Review when it finishes. You can Accept the result or Request Changes with a comment and screenshots, which are carried into the next run. Nothing starts automatically unless you explicitly ask.

## Acknowledgements & License

- Architecture inspired by the MIT-licensed [litebuddy](https://github.com/warm3snow/litebuddy). See `THIRD_PARTY_NOTICES.md`.
- Litecode is released under the MIT License. See `LICENSE`.
