# State machine

This document mirrors `daemon/src/state-machine.ts` and the server routes in `daemon/src/server.ts`. The server is authoritative; `app/src/lib/format.ts` mirrors the manual transitions for UI guards.

## Task statuses

| Status | Meaning |
|---|---|
| `todo` | Ready and waiting for an Agent run |
| `in_progress` | An Agent run is active |
| `in_review` | Latest run succeeded; waiting for human acceptance |
| `done` | Reviewed and accepted |

New tasks must start in `todo`. The legacy `backlog` status is migrated to `todo` once on startup.

A separate **cancel mark** (`canceled_at`) can be set without changing the workflow status; starting a new run clears it.

## Task transitions

Transitions are grouped by source: `manual` (UI/API), `run` (runner), and `recovery` (startup recovery).

| Source | From | To | Trigger |
|---|---|---|---|
| manual | `in_review` | `done` | Accept (`POST /api/issues/:id/accept`) |
| manual | `in_review` | `todo` | Request changes / reject endpoint or feedback comment |
| manual | `done` | `todo` | Reopen |
| run | `todo` | `in_progress` | Start run |
| run | `in_progress` | `in_review` | Run succeeded and no queued follow-up |
| run | `in_progress` | `todo` | Run failed / canceled / timed out |
| recovery | `in_progress` | `todo` | Daemon restart marks leftover active run failed |

Forbidden manual changes (return `400`):

- Setting `in_progress` or `in_review` directly.
- Moving `todo` directly to `done`.
- Starting a run from `in_progress`, `in_review`, or `done`.
- Changing status, project, or assignee while a run is active (title, description, priority, auto-run remain editable).

## Run statuses

| Status | Meaning |
|---|---|
| `queued` | Created, not started yet |
| `running` | Agent subprocess active |
| `succeeded` | Process exited cleanly and result parsed successfully |
| `failed` | Non-zero exit, parse failure, timeout, spawn failure, or interrupted by restart |
| `canceled` | Canceled by the user |

Allowed transitions: `queued -> running | failed | canceled`; `running -> succeeded | failed | canceled`. Terminal states are immutable. At most one active run (`queued` / `running`) per task.

## Auto-run and comments

- Creating a task with `auto_run: true`, `status: "todo"`, and an assigned Agent starts a run immediately. `auto_start: true` is an explicit one-shot alternative and requires an assigned Agent.
- `PATCH /api/issues/:id` starts a run when `auto_run` is on and the task is `todo` with an assignee, and the patch enters `todo`, assigns an agent, or newly enables auto-run.
- A comment in `in_review` moves the task to `todo`. If auto-run is enabled and an Agent is assigned, a new run starts (or the comment is queued if a run is already active).
- Comments sent while a run is active are queued (`queued_for_run`) and run in order after a successful run, reusing the same Agent session where supported.
- A failed/canceled run clears queued comments and returns the task to `todo` with a system comment.
- `POST /api/issues/:id/reject` moves `in_review -> todo`, writes a feedback comment (or system note), and starts an auto-run when enabled.

## Sessions

Claude Code, CodeBuddy, and ACP runtimes resume the latest session for the task/agent (`--resume` / `session/load`); follow-up runs send only the new comment plus paths to its attachments. Other runtimes receive a full prompt with all comments.

## Assistant sessions

Assistant conversations are independent of task runs and may have one active turn at a time.

- Messages sent while a turn is active are queued in memory with mode `steer` or `queue` (max 5 pending). After the active turn finishes, the first `steer` item runs next, otherwise the first queued item; queued turns reuse the conversation session when the provider supports resume.
- Stopping (`POST /cancel`) cancels the active turn and clears its pending queue. Cancelling a conversation with no active turn marks any stale `streaming` reply as `error` (`Canceled`).
- Rewind (`POST /rewind`) deletes the target user message and everything after it, detaches the provider session, and replays the retained transcript on the next turn. Clearing (`POST /clear`) deletes all messages and detaches the session; the next turn starts fresh.
- On daemon startup, leftover `streaming` Assistant messages are marked `error` with an interruption note so the UI never sticks on Stop.

## Recovery

On daemon startup, leftover `queued`/`running` runs are marked `failed` with an interruption event, their `in_progress` tasks return to `todo`, queued comments are cleared, and a system comment is added so the task can be rerun. Assistant replies left `streaming` are marked `error` with an interruption note.
