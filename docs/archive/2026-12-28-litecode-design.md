# Litecode Implementation Plan

> **Historical design snapshot (2026-12-28).** This document describes an earlier iteration and is kept for context. Current documentation lives in [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md), [`docs/STATE_MACHINE.md`](../STATE_MACHINE.md), and [`docs/API.md`](../API.md).

> Date: 2026-12-28
> Form factor: Tauri 2 desktop app + local Bun/TypeScript daemon (sidecar), not a browser web app.

## Goals

Build a no-login, local-first personal workbench with three core capabilities:

- **Projects**: projects and local working directories.
- **Tasks**: kanban board, task detail page, comments, Agent assignment, status transitions.
- **Agents**: configure local Agent Runtimes; when assigned a task, run it in the working directory, stream logs, and write results back as task comments.

## Architecture

```
Tauri window (React + Vite, embedded static assets)
        │ invoke("daemon_info") / listen("daemon-ready")
        ▼
Rust shell: generates a random token, launches the sidecar daemon, cleans up child processes on exit
        │ HTTP API + WebSocket (127.0.0.1 random port)
        ▼
Bun daemon (compiled to a single binary)
  ├─ SQLite (~/.litecode/litecode.db)
  ├─ Store: projects / issues / comments / agents / skills / runs / run_events
  ├─ Runner: launches Agent Runtimes, parses event streams, handles timeout/cancel, writes comments and status
  └─ Providers: claude / codex / codebuddy / opencode / custom
```

## Data Model

- `projects(id, name, key, description, repo_path, created_at, updated_at)`
- `issues(id, project_id, number, title, description, status, priority, assignee_agent_id, created_at, updated_at)`
- `comments(id, issue_id, author_type, author_id, author_name, body, created_at)`
- `attachments(id, name, mime, size, created_at)` (files stored under `~/.litecode/attachments/`)
- `comment_attachments(comment_id, attachment_id, position)`
- `agents(id, name, provider, model, command, args, description, auto_approve, created_at, updated_at)`
- `skills(id, name, description, content, created_at, updated_at)`
- `skill_files(skill_id, path, content)`
- `agent_skills(agent_id, skill_id, position, created_at)`
- `runs(id, issue_id, agent_id, status, prompt, output, error, exit_code, created_at, started_at, finished_at)`
- `run_events(id, run_id, seq, type, content, created_at)`

Task statuses: `backlog` / `todo` / `in_progress` / `in_review` / `done`.
Run statuses: `queued` / `running` / `succeeded` / `failed` / `canceled`.

## Key Behaviors

See `docs/plans/2026-12-28-litecode-state-machine.md` for the full state machine. Core constraints:

1. New tasks may only start in `backlog` or `todo`; a run starts on creation only with explicit `auto_start: true`, status `todo`, and an assigned Agent.
2. `PATCH /api/issues/:id` never implicitly starts a run; manual transitions allow only `backlog ↔ todo`, `in_review → done / todo`, `done → todo`, and `in_progress → todo` when no run is active. Manual changes to `in_progress` / `in_review` are forbidden.
3. While a run is active, manual changes to status, project, assignee, and rejection are forbidden; runs may only start from `backlog` / `todo` into `in_progress`; success moves to `in_review`; failure/cancel/timeout returns to `todo`.
4. `in_review` can only move to `done` via Accept or to `todo` via Request Changes (with optional feedback comment); a new run cannot start directly from `in_review`; `done` must be reopened before rerunning. Review is a generic deliverable confirmation, not tied to a code review view.
5. Only one active run per task; run status outside `queued` / `running` is terminal and immutable.
6. When a project has no `repo_path`, use `~/.litecode/workspaces/<project-id>`; if a configured path does not exist, refuse to run.
7. On daemon restart, leftover `queued` / `running` runs are marked failed and their `in_progress` tasks return to `todo`.
8. Every HTTP `/api/*` and WebSocket connection requires the random token generated at startup; the server only listens on `127.0.0.1`.
9. Agents do not skip permission checks by default; "Auto-approve tool calls" can be enabled explicitly when creating an Agent.

## API

- `GET /health`
- `GET /api/providers`, `GET /api/agents`, `POST /api/agents`, `PATCH /api/agents/:id`, `DELETE /api/agents/:id`
- `GET|POST /api/skills`, `GET|PATCH|DELETE /api/skills/:id`, `GET /api/skills/local`, `POST /api/skills/import`
- `GET /api/projects`, `POST /api/projects`, `PATCH /api/projects/:id`, `DELETE /api/projects/:id`
- `GET /api/issues?project_id=&status=`, `POST /api/issues`, `GET /api/issues/:id`, `PATCH /api/issues/:id`, `DELETE /api/issues/:id`
- `POST /api/issues/:id/comments` (supports `attachment_ids`)
- `POST /api/issues/:id/run`, `POST /api/issues/:id/cancel`
- `POST /api/issues/:id/accept`, `POST /api/issues/:id/reject` (supports `comment` / `attachment_ids`)
- `POST /api/attachments`, `GET /api/attachments/:id`
- `GET /api/projects/:id/changes`, `GET /api/projects/:id/changes/file?path=...`
- `GET /api/runs/:id`
- `WS /ws?token=`: broadcasts `issue.updated`, `run.updated`, `run.event`, `agent.updated`, `project.updated`

## Work Breakdown

1. Initialize repository, scripts, and design docs.
2. Store tests first: projects, tasks, comments, Agents, Skills, run events, cascade deletes, restart recovery.
3. Provider parser tests first: Claude/CodeBuddy streams, Codex JSONL, OpenCode JSONL, plain text.
4. Runner tests first: real subprocess success/failure/cancel, stream event parsing, automatic comments and status transitions; E2E verified with the real CodeBuddy CLI.
5. Server tests first: auth, CRUD, starting runs, WebSocket broadcasts.
6. Tauri shell and frontend: Rust launches the sidecar; React views (Board / Projects / Agents) + full task detail page + log stream.
7. Build macOS amd64 `.app` / `.dmg`, run all tests, and perform end-to-end verification.

## Tech Stack

- Daemon: Bun 1.5+, TypeScript, `bun:sqlite`, `zod`
- Desktop shell: Tauri 2, Rust stable
- Frontend: React 19, TypeScript, Vite, lucide-react, embedded fonts
- Platforms: macOS x86_64 first, with build scripts for macOS arm64, Linux, and Windows
