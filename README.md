# Litecode

[![GitHub release](https://img.shields.io/github/v/release/warm3snow/litecode?color=18181b)](https://github.com/warm3snow/litecode/releases/latest)
[![License: MIT](https://img.shields.io/github/license/warm3snow/litecode?color=7ddc9a)](LICENSE)
[![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-blue)](#install)

**Hand a task to AI. Review the result. Keep the files.**

Litecode is a free desktop app that gives an AI assistant a proper place to work. Write down what needs doing in plain language, and the AI tool already installed on the computer works on it in a local folder. When it finishes, the result waits for you: accept it, or explain what to change and send it back. It handles documents, images, videos, websites, and code — not just programming.

[Website](https://warm3snow.github.io/litecode/) · [Download](https://github.com/warm3snow/litecode/releases/latest) · [Releases](https://github.com/warm3snow/litecode/releases) · [Changelog](CHANGELOG.md) · [LLM summary](llms.txt) · [X / Twitter](https://x.com/warm2snow)

<p align="center">
  <a href="https://warm3snow.github.io/litecode/">
    <img src="site/screenshots/hero.png" alt="Litecode task board showing Backlog, To Do, In Progress, To Review, and Done columns" width="860">
  </a>
</p>

## Why Litecode

- **A board instead of a chat window.** Every request is a card that moves through Backlog → To Do → In Progress → To Review → Done. At a glance you can see what is waiting, what is running, and what needs a look.
- **Nothing is "done" without you.** AI output is posted as a comment and waits in To Review. Accept it to finish, or send it back with feedback. Runs only start when you press the button.
- **Feedback the AI can actually see.** Paste a screenshot into a comment and say what to change. The next run carries the latest comments and screenshot files with it.
- **Hands-off when you want it.** Turn on Auto-run for a task and the assigned Agent starts on creation — then starts again automatically after Request Changes, Reopen, or moving the task to To Do. You only step in to review.
- **Any kind of deliverable.** Point a project at any local folder — documents, images, videos, websites, or code — or use the built-in workspace. Finished files land right where expected.
- **Uses the AI already on your computer.** Claude Code, Codex, CodeBuddy, Gemini CLI, OpenCode, and many more runtimes are detected automatically, and custom commands work too. Missing ones can be installed or updated from inside the app. No API keys to paste, no model lock-in.
- **Ways of working you save once.** Skills are short instruction sets — a tone of voice, a design checklist, a review process — that can be attached to any Agent so every run follows them.
- **Watch it work, check what changed.** Follow steps and output live, open any past run, and for Git project folders browse changed files in a tree and inspect one file at a time.
- **Local and lightweight.** No account, no cloud, no subscription. Projects, tasks, Agents, Skills, and run history live in `~/.litecode/litecode.db`.

## How it works

1. **Start a project.** Pick a folder on the computer, or use the built-in workspace.
2. **Set up an Agent.** Choose which AI app does the work and attach any Skills it should follow.
3. **Describe the task.** Say what needs doing and what a good result looks like, then assign an Agent and press Start.
4. **Review and refine.** Check the result, the reply, and any changed files. Accept it to finish, or comment with screenshots and send it back for another pass.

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
| Review flow | Explicit Start, To Review gate, screenshot feedback, per-file Git diff panel | Agents pick up assigned issues, post results in comments, and review diffs together |
| Team & automation | None by design — single-user and local | Workspaces, roles, squads, shared agent pools, scheduled and webhook runs, Slack / Feishu / DingTalk / Telegram integrations, mobile apps |
| License | MIT | Multica License (Apache 2.0 plus additional conditions) |

Both support a task board, multiple agent CLIs, Skills, run history, and human review. Choose Multica when several people share agents and need permissions, scheduling, or chat triggers. Choose Litecode when you want a small, fast, local tool that handles documents and media as well as code, with nothing to host or sign up for.

## Install

Pick the package for the system from [Releases](https://github.com/warm3snow/litecode/releases/latest):

| Platform | File |
|---|---|
| macOS (Apple Silicon) | `litecode-0.1.2-macos-arm64.dmg` |
| macOS (Intel) | `litecode-0.1.2-macos-x64.dmg` |
| Windows (x64) | `litecode-0.1.2-windows-x64-setup.exe` |
| Linux (x64) | `litecode-0.1.2-linux-x64.deb` or `litecode-0.1.2-linux-x64.AppImage` |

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
  ├─ Runner — starts the chosen AI app, streams events, handles timeouts and cancellation
  └─ Adapters — Claude Code, Codex, CodeBuddy, Gemini CLI, OpenCode, ACP runtimes, custom commands
```

## License & acknowledgements

- Architecture inspired by the MIT-licensed [litebuddy](https://github.com/warm3snow/litebuddy). See `THIRD_PARTY_NOTICES.md`.
- Litecode is released under the MIT License. See `LICENSE`.
