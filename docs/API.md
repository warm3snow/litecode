# HTTP API

Base URL: `http://127.0.0.1:<port>` (random port; printed in `LITECODE_READY`). All requests and WebSocket connections require the per-launch token.

## Authentication

- Header: `X-Litecode-Token: <token>`
- Alternative header: `Authorization: Bearer <token>`
- Query token `?token=<token>` is accepted only for read-only browser resources:
  - `GET /api/attachments/:id`
  - `GET /api/issues/:id/files/raw`
  - `GET /api/runs/:id/events`
  - `WS /ws?token=<token>`

Requests from browser origins other than the Tauri webview (`tauri://localhost`, `http(s)://tauri.localhost`) and local Vite dev servers (`http://127.0.0.1:1420`, `http://localhost:1420`) are rejected with `403`. JSON request bodies are limited to 1 MB; attachment uploads to 10 MB per image (12 MB multipart ceiling).

## Errors

Errors use JSON `{ "error": "..." }`:

| Status | Meaning |
|---|---|
| 400 | Validation error / invalid JSON / body too large |
| 401 | Missing or invalid token |
| 403 | Disallowed browser origin |
| 404 | Resource not found |
| 405 | Method not allowed |
| 413 | Attachment too large |
| 500 | Unexpected server error |

## Endpoints

### Health and bootstrap

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | Public `{ status: "ok", version }` |
| GET | `/api/bootstrap` | Returns `{ version, providers, projects, agents, issues, skills, custom_runtimes, automations, assistant_settings, assistant_conversations }`; providers may be a fast snapshot until background detection completes |
| GET | `/api/providers` | Current provider snapshot |

### Providers and custom runtimes

| Method | Path | Notes |
|---|---|---|
| POST | `/api/providers/refresh` | Re-run local runtime detection and version/login checks; returns the refreshed list and broadcasts `providers.updated` |
| POST | `/api/providers/:id/install` | Install/update a built-in runtime; broadcasts `providers.updated` |
| POST | `/api/providers/:id/refresh-login` | Re-check login status asynchronously; broadcasts `providers.updated` |
| GET | `/api/custom-runtimes` | List custom runtimes |
| POST | `/api/custom-runtimes` | Create `{ name, command, args?, description? }` |
| PATCH | `/api/custom-runtimes/:id` | Update fields |
| DELETE | `/api/custom-runtimes/:id` | Delete when unused by agents |

### Projects

| Method | Path | Notes |
|---|---|---|
| GET | `/api/projects` | List with issue/open counts |
| POST | `/api/projects` | Create `{ name, key?, description?, repo_path?, git_enabled? }` |
| GET | `/api/projects/:id` | Get one |
| PATCH | `/api/projects/:id` | Update fields |
| DELETE | `/api/projects/:id` | Cascade deletes tasks/comments/runs and prunes attachments |
| GET | `/api/projects/:id/changes` | Git changes for the bound repository |
| GET | `/api/projects/:id/changes/file?path=...` | Single-file diff |

### Agents and skills

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/api/agents` | List / create `{ name, provider, model?, command?, args?, description?, auto_approve?, is_default?, skill_ids? }` |
| GET/PATCH/DELETE | `/api/agents/:id` | Manage one agent (`is_default` marks the default Assistant Agent) |
| GET/POST | `/api/skills` | List / create skills |
| GET/PATCH/DELETE | `/api/skills/:id` | Manage one skill (including files) |
| GET | `/api/skills/local` | Discover local skills under `~/.agents/skills` |
| POST | `/api/skills/import` | Import a discovered local skill bundle |

### Tasks (API name: issues)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/issues?project_id=&status=&assignee_agent_id=` | List tasks |
| POST | `/api/issues` | Create `{ project_id, title, description?, priority?, assignee_agent_id?, auto_run?, auto_start? }` |
| GET/PATCH/DELETE | `/api/issues/:id` | Get detail / update / delete (cancels active run) |
| GET | `/api/issues/:id/changes` | Task-scoped Git changes since baseline |
| GET | `/api/issues/:id/changes/file?path=...` | Task-scoped file diff |
| GET | `/api/issues/:id/files?path=` | Workspace directory listing (confined to workspace) |
| GET | `/api/issues/:id/files/search?q=` | Workspace file search |
| GET | `/api/issues/:id/files/content?path=` | Text/Markdown preview (bounded size) |
| GET | `/api/issues/:id/files/raw?path=` | Raw file response with detected MIME |
| POST | `/api/issues/:id/comments` | Add comment `{ body, attachment_ids? }`; feedback in review moves task to `todo`, queues during active run |
| PATCH/DELETE | `/api/issues/:id/comments/:commentId` | Edit/delete the latest manual comment only |
| POST | `/api/issues/:id/run` | Start run `{ agent_id? }` (only from `todo`) |
| POST | `/api/issues/:id/cancel` | Cancel active run |
| POST | `/api/issues/:id/cancel-task` | Set/clear? (set) cancel mark without changing status |
| POST | `/api/issues/:id/uncancel` | Clear cancel mark |
| POST | `/api/issues/:id/accept` | `in_review -> done` |
| POST | `/api/issues/:id/reject` | `in_review -> todo`, optional `{ comment?, attachment_ids? }` |

### Automations

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/api/automations` | List / create `{ name, prompt, schedule_type, schedule_value, project_id?, agent_id?, enabled? }`; `schedule_type` is `once`, `interval` (ms or `30m`/`2h`/`1d`), or `cron` (5 fields, local time) |
| GET/PATCH/DELETE | `/api/automations/:id` | Manage one automation; due automations create a task in the project and auto-run the chosen or default Agent |
| POST | `/api/automations/:id/run` | Run now: create a task and start its Agent without consuming the schedule |

### Assistant

| Method | Path | Notes |
|---|---|---|
| GET/PATCH | `/api/assistant/settings` | Soul, persistent memory, `agent_id` override, and `model` override |
| GET/POST | `/api/assistant/conversations` | List / create conversations |
| GET/DELETE | `/api/assistant/conversations/:id` | Conversation detail with messages and pending `queue` / delete (cancels active response and clears its queue) |
| POST | `/api/assistant/conversations/:id/messages` | Send `{ content, mode? }`; starts a streaming Assistant turn, or queues the message when a turn is active (`mode`: `steer` or `queue`, max 5 pending) |
| POST | `/api/assistant/conversations/:id/cancel` | Cancel the active Assistant response and clear its pending queue |
| POST | `/api/assistant/conversations/:id/rewind` | Rewind to before a user message (`{ messageId }`); removes it and later messages and detaches the provider session |
| POST | `/api/assistant/conversations/:id/clear` | Clear all messages and detach the provider session |
| DELETE | `/api/assistant/conversations/:id/queue/:itemId` | Remove one pending queued message |

### Attachments and runs

| Method | Path | Notes |
|---|---|---|
| POST | `/api/attachments` | Multipart `file` (PNG/JPEG/GIF/WebP/BMP, max 10 MB) |
| GET | `/api/attachments/:id` | Image bytes (cacheable, supports `?token=`) |
| GET | `/api/runs/:id` | Run detail with events, issue, agent |
| GET | `/api/runs/:id/events` | JSON event list; with `Accept: text/event-stream` or `?stream=1` streams SSE |

## SSE run events

- Events: `run-event` with `data: <RunEvent JSON>`; streamed text/thinking deltas reuse the same `seq` and update in place.
- Terminal frame: `event: done` with `{ run_id, status }`.
- Supports `Last-Event-ID` (or `?after=<seq>`) for reconnect replay; the last frame is re-sent on reconnect.
- Heartbeat comment every 15 seconds.

## WebSocket

`WS /ws?token=<token>` broadcasts JSON messages:

| Type | Payload |
|---|---|
| `hello` | `{ version }` |
| `issue.updated` | `{ issueId }` |
| `run.updated` | `{ runId, issueId, run }` |
| `agent.updated` / `project.updated` / `providers.updated` | `{}` |
| `automation.updated` | `{ automationId? }` |
| `assistant.message` | `{ conversationId, message }` (streaming content updates in place) |
| `assistant.queue` | `{ conversationId, items, max }` (pending messages, max 5) |
| `assistant.updated` | `{ conversationId }` |
| `assistant.settings.updated` | `{}` |
| `run.event` | Not broadcast over WebSocket; use SSE `/api/runs/:id/events` |

Client may send `ping` (or `{"type":"ping"}`) and receives `{ "type": "pong" }`.
