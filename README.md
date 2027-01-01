# Litecode

[English](README.md) | [简体中文](README.zh-CN.md)

[![GitHub release](https://img.shields.io/github/v/release/warm3snow/litecode?color=18181b)](https://github.com/warm3snow/litecode/releases/latest)
[![License: MIT](https://img.shields.io/github/license/warm3snow/litecode?color=7ddc9a)](LICENSE)
[![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-blue)](#install)

**Hand a task to AI. Review the result. Keep the files.**

Litecode is a free desktop app that gives an AI assistant a proper place to work. Write down what needs doing in plain language, and the AI tool already installed on the computer works on it in a local folder. When it finishes, the result waits for you: accept it, or leave a comment with what to change. It handles documents, images, videos, websites, and code — not just programming.

[Website](https://warm3snow.github.io/litecode/) · [Download](https://github.com/warm3snow/litecode/releases/latest) · [Releases](https://github.com/warm3snow/litecode/releases) · [Changelog](CHANGELOG.md) · [LLM summary](llms.txt) · [X / Twitter](https://x.com/warm2snow)

<p align="center">
  <a href="https://warm3snow.github.io/litecode/">
    <img src="site/screenshots/hero.png" alt="Litecode task board showing To Do, In Progress, To Review, and Done columns" width="860">
  </a>
</p>

## Why Litecode

- **A board instead of a chat window.** Every request is a card that moves through To Do → In Progress → To Review → Done. At a glance you can see what is waiting, what is running, and what needs a look.
- **Nothing is "done" without you.** AI output is posted as a comment and waits in To Review. Accept it to finish, or comment with what to change and it returns to To Do for another pass. Runs start only when you press Start, or automatically when Auto-run is on.
- **Feedback the AI can actually see.** Paste a screenshot into a comment and say what to change. Sending a comment from review returns the task to To Do, and the next run resumes the same Agent session with the comment and screenshot files. Comments sent while the Agent is working queue up and run in order.
- **Hands-off when you want it.** Turn on Auto-run for a task and the assigned Agent starts on creation — then starts again automatically after feedback comments in review, Reopen, or moving the task to To Do. You only step in to review.
- **Assistant and scheduled automations.** The Assistant chat uses the default Agent (mark one in Agents, or the first Agent is used), keeps an editable Soul and Memory, and can create scheduled or periodic automations from plain language. Follow up while it is working to steer or queue messages, rewind any user message, and use slash commands such as `/clear`, `/undo`, `/stop`, `/agent`, and `/help`. Each automation run creates a task in its project and starts the Agent automatically.
- **Any kind of deliverable.** Point a project at any local Workspace folder — documents, images, videos, websites, or code — or use the built-in workspace. Git is optional: turn on Enable Git when you want diffs, and existing Git repositories keep working as-is. Finished files land right where expected.
- **Uses the AI already on your computer.** Claude Code, Codex, CodeBuddy, Gemini CLI, OpenCode, and 19 ACP runtimes are detected automatically, and custom commands work too. Missing ones can be installed or updated from inside the app, and each Agent can pick its own model. No API keys to paste, no model lock-in.
- **Ways of working you save once.** Skills are short instruction sets — a tone of voice, a design checklist, a review process — that can be attached to any Agent so every run follows them.
- **Watch it work, inspect the result.** Follow steps and output live as they stream, and reopen any past run from the thread or the run list. Every task page has two review views: a task-scoped **Changes** diff for Git workspaces, and a read-only **Explorer** for every workspace. Explorer searches files, marks changed files, previews text, Markdown tables, images, video, audio, and PDF, and offers right-click actions for Finder, Terminal, and paths. The panel can be maximized when you need more room. Projects can be shown as compact cards or as a list.
- **English or 简体中文.** Switch the app and website between English and Simplified Chinese at any time; the choice is remembered.
- **Stays out of the way.** Runs keep going when you close the window — Litecode minimizes to the menu bar/tray, where a click shows or hides the window and the tray menu quits completely. Local and lightweight: no account, no cloud, no subscription. Projects, tasks, Agents, Skills, and run history live in `~/.litecode/litecode.db`.

## How it works

1. **Start a project.** Pick a folder on the computer, or use the built-in workspace.
2. **Set up an Agent.** Choose which AI app does the work and attach any Skills it should follow.
3. **Describe the task.** Say what needs doing and what a good result looks like, then assign an Agent and press Start.
4. **Review and refine.** Check the reply, review changes or browse deliverables in the workspace Explorer, then accept to finish — or leave a comment with screenshots and the task returns to To Do for another pass, reusing the same Agent session.

## Works with

Claude Code, OpenAI Codex, CodeBuddy, Gemini CLI, OpenCode, and 19 ACP runtimes such as GitHub Copilot CLI, Cursor CLI, Grok, Kimi Code, Qwen Code, Goose, Cline, Kilo Code, and Kiro CLI. Custom commands are supported too — any executable that reads the prompt from stdin.

## Litecode vs Multica

[Multica](https://github.com/multica-ai/multica) is the closest project to Litecode — both put AI agent work on a board and wait for a human to approve the result. The difference is scope: Multica is a team workspace for coding agents, while Litecode is a lightweight local app for one person working on any kind of deliverable.

| | Litecode | Multica |
|---|---|---|
| Best for | One person who wants a lightweight, zero-setup AI task board for any kind of work | Teams sharing agent pools, roles, schedules, and chat triggers |
| Setup | Install the desktop app and pick a folder. No server, no sign-up. | Multica Cloud sign-up, desktop sign-in, or self-host the full stack (Docker Compose / Helm) |
| Account & data | No account, no cloud. Everything stays in `~/.litecode/litecode.db` (SQLite) | Account required. Data lives in Multica Cloud or your own PostgreSQL 17 server |
| Stack | Tauri 2 + local Bun/TypeScript daemon | Next.js web + Go backend + Electron desktop + Expo mobile |
| Work types | Documents, images, videos, websites, and code — any local folder | Focused on coding agents, issues, and diffs |
| AI tools | Claude Code, Codex, CodeBuddy, Gemini CLI, OpenCode, 19 ACP runtimes, custom commands | 31 coding agent CLIs such as Claude Code, Codex, Cursor, Copilot, OpenCode, CodeBuddy |
| Review flow | Explicit Start (or optional Auto-run), To Review gate, screenshot feedback with queued session-reusing runs, task-scoped Git diff and workspace Explorer with previews | Agents pick up assigned issues, post results in comments, and review diffs together |
| Team & automation | Single-user and local; scheduled automations run locally without a server | Workspaces, roles, squads, shared agent pools, scheduled and webhook runs, Slack / Feishu / DingTalk / Telegram integrations, mobile apps |
| License | MIT | Multica License (Apache 2.0 plus additional conditions) |

Both support a task board, multiple agent CLIs, Skills, run history, and human review. Choose Multica when several people share agents and need shared permissions, team scheduling, or chat triggers. Choose Litecode when you want a small, fast, local tool that handles documents and media as well as code, with nothing to host or sign up for.

## Install

Pick the package for the system from [Releases](https://github.com/warm3snow/litecode/releases/latest):

| Platform | File |
|---|---|
| macOS (Apple Silicon) | `litecode-1.1.1-macos-arm64.dmg` |
| macOS (Intel) | `litecode-1.1.1-macos-x64.dmg` |
| Windows (x64) | `litecode-1.1.1-windows-x64-setup.exe` |
| Linux (x64) | `litecode-1.1.1-linux-x64.deb` or `litecode-1.1.1-linux-x64.AppImage` |

1. Install the package. On macOS, if Gatekeeper complains on first launch, right-click the app and choose Open.
2. Make sure at least one AI app above is installed and signed in.
3. Open Litecode, create a project, create an Agent, and add the first task.

## Architecture

```
Tauri 2 desktop window (React + Vite)
        │ local HTTP API + WebSocket (127.0.0.1, token-authenticated)
        ▼
Rust shell: starts and stops the sidecar daemon
        │
        ▼
Bun / TypeScript daemon (single binary)
  ├─ SQLite store — projects, tasks, comments, Agents, Skills, runs (~/.litecode/litecode.db)
  ├─ Runner — starts the chosen AI app, streams events live, resumes sessions, handles timeouts and cancellation
  ├─ Adapters — Claude Code, Codex, CodeBuddy, Gemini CLI, OpenCode, ACP runtimes, custom commands
```

## Network & privacy

Litecode is local-first and has no account, telemetry, analytics, or cloud backend. The desktop app itself only initiates two kinds of outbound requests:

- **npm registry** — at daemon startup, Litecode checks the latest published versions of Agent Runtime packages so the Agent Runtime page can show update hints. Set `LITECODE_VERSION_CHECK=0` to disable this check; set `LITECODE_NPM_REGISTRY` to point at a mirror.
- **GitHub Releases** — only when you click the update icon beside the version in the sidebar, Litecode checks the latest release via GitHub release redirects and asset listings (cached for 10 minutes; the API is only a fallback) and, if newer, downloads and installs the platform package (verifying its SHA-256 digest).

Everything else runs on your machine; network requests made by Claude Code, Codex, CodeBuddy, Gemini CLI, OpenCode, ACP runtimes, or custom runtimes are controlled by those tools and your sign-in.

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — components, startup sequence, auth, run lifecycle, update flow.
- [HTTP API](docs/API.md) — routes, authentication, events, and error behavior.
- [State machine](docs/STATE_MACHINE.md) — task and run transitions, auto-run, queueing, recovery.
- [Database](docs/DATABASE.md) — schema, migrations, and retention notes.
- [Development](docs/DEVELOPMENT.md) — local setup, commands, tests, and code layout.
- [Release guide](docs/RELEASE.md) — version bumping, CI, packaging, and update trust model.
- [Security policy](SECURITY.md) — local threat model and reporting.
- [Troubleshooting](docs/TROUBLESHOOTING.md) — common startup and runtime issues.
- [Contributing](CONTRIBUTING.md) — workflow, terminology, and review expectations.

## FAQ

**Is Litecode free and open source?**
Yes. Litecode is MIT licensed and free to download, use, fork, and modify. There is no account, subscription, or credit system; it uses the model quota of the AI runtime you already signed in to.

**Does Litecode require an account or cloud service?**
No. Litecode is local-first: a Tauri 2 desktop app with a local Bun/TypeScript daemon. Projects, tasks, Agents, Skills, and run history live in `~/.litecode/litecode.db`. Litecode itself makes no account, analytics, or telemetry calls; the only outbound requests it initiates are npm registry version checks for installed Agent Runtime packages (disable with `LITECODE_VERSION_CHECK=0`) and GitHub Releases requests when you check for or install an app update. Other network calls are made by your chosen AI runtime.

**Does Litecode require Git?**
No. Git is optional. Projects use a single Workspace folder, with an `Enable Git` toggle in the project dialog for code or docs projects; existing Git repositories keep working regardless of the toggle. When a workspace is a Git repository, the Changes view shows task-scoped diffs. The Explorer works in any workspace, Git or not.

**Which AI tools does Litecode work with?**
Claude Code, OpenAI Codex, CodeBuddy, Gemini CLI, OpenCode, and 19 ACP runtimes such as GitHub Copilot CLI, Cursor CLI, Grok, Kimi Code, Qwen Code, Goose, Cline, Kilo Code, and Kiro CLI. Custom commands are supported too — any executable that reads the prompt from stdin.

**How do I inspect task outputs?**
Open any task and use the Changes / Explorer panel. Explorer is a read-only file browser with search, changed-file markers, and previews for text/code, Markdown tables, images, video, audio, and PDF; other binary files can be opened in the system app. Right-click a file or folder for Finder, Terminal, and path actions. The panel can be maximized. Final answers and past runs are in the task thread and Properties panel, and all deliverables stay in the project's Workspace folder.

**Why do the UI and docs use both "Task" and "Issue"?**
The interface and user-facing docs call them tasks. The HTTP API, SQLite schema, and source code use `issue` / `issues` for the same entity; see the terminology note in `CONTRIBUTING.md`.

**How does review work?**
An Agent's result is posted as a comment and waits in To Review. Accept it to finish, or comment with what to change and pasted screenshots: sending a comment from review returns the task to To Do, and with Auto-run on the assigned Agent starts again in the same session. Comments sent while the Agent is running queue up and run in order. Runs start when you press Start, or automatically when Auto-run is enabled for a task.

## License & acknowledgements

- Architecture inspired by the MIT-licensed [litebuddy](https://github.com/warm3snow/litebuddy). See `THIRD_PARTY_NOTICES.md`.
- Litecode is released under the MIT License. See `LICENSE`.
