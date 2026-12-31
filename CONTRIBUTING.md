# Contributing to Litecode

Thanks for helping improve Litecode. Please keep changes focused on the product scope: a free, local-first, single-user desktop Agent workbench for **Projects / Tasks / Agents** that works for documents, media, websites, and code.

## Terminology

- **Task** — the user-facing name in the UI and documentation for a unit of work.
- **Issue** — the HTTP API, SQLite schema, and source code identifier for the same entity (`/api/issues`, `issues` table, `Issue` type). Use "task" in user-facing copy and `issue` in API/code.
- **Agent Runtime** — a local CLI that runs tasks (Claude Code, Codex, CodeBuddy, Gemini CLI, OpenCode, ACP runtimes, custom commands).
- **Workspace** — a project's local folder. Git is optional via the `Enable Git` toggle.

## Development workflow

1. Read [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for setup and commands.
2. Write or update tests for behavior changes (daemon tests in `daemon/test/`, app unit tests in `app/test/`).
3. Run `bun run typecheck`, `bun run test`, and `bun run check:versions`.
4. For UI or shell changes, build and verify the real app with a real installed CLI runtime; do not substitute mock/demo agents for end-to-end verification.
5. Keep docs in sync: update `README.md`, `llms.txt` and `site/llms.txt` (identical copies), `site/index.html`, and `docs/` when behavior or claims change.
6. For UI or site text changes, update the English source and the Chinese translations (`app/src/lib/locales/zh.ts`, `site/locales.js`) and keep `README.md` / `README.zh-CN.md` in sync.
7. Do not commit generated output (`release/`, `app/dist/`, `daemon/dist/`, `app/src-tauri/target/`, `node_modules/`).

## Code style

- TypeScript: match existing patterns, keep functions focused, avoid unused helpers/imports, prefer existing abstractions over new ones.
- Rust: run `cargo fmt` and keep `cargo clippy` warning-free.
- CSS: all app styles live in `app/src/styles.css`; reuse existing tokens/variables and class patterns.
- Keep comments sparse and useful; explain non-obvious constraints rather than restating code.

## Pull requests

- Describe the user-visible change and verification performed.
- Link related issues.
- Include tests for daemon logic and version/doc sync checks where applicable.
- Security-sensitive changes (auth, path confinement, updater, shell commands) should explain the threat model in the PR description.

For security reports, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
