# Litecode State Machine Design

> **Historical design snapshot (2026-12-28).** This document describes an earlier iteration and is kept for context. Current documentation lives in [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md), [`docs/STATE_MACHINE.md`](../STATE_MACHINE.md), and [`docs/API.md`](../API.md).

> Date: 2026-12-28
> Goal: separate the task lifecycle from the Agent run lifecycle, validate every transition centrally, and eliminate implicit transitions and the confusing "To Review → run → To Review" loop.

## Background & Problems

1. **Implicit start**: `PATCH /api/issues/:id` changing the assignee or setting status to `todo` / `in_progress` could start an Agent; merely picking an Agent or dragging a card triggered a run.
2. **Status could be overwritten arbitrarily**: `Store.updateIssue` had no transition validation; board drags, the status dropdown, and the API could set any task status, including while a run was active.
3. **Status could change during a run**: the UI only disabled the dropdown; board drags and the API could still change status, causing mismatches after the run finished.
4. **No review action in To Review**: `in_review` still showed "Start Agent"; clicking produced `in_review → in_progress → in_review`, looking like a loop, with no way to express accept or request changes.
5. **No Run state guards**: `Store.updateRun` allowed arbitrary status overwrites, including terminal states going back to running.
6. **Code-only assumptions**: prompts and copy assumed coding tasks; video, image, and other deliverables also need a generic "run → deliver → human review" flow.

## Design Principles

- **Two state machines**: the task expresses "where this piece of work stands"; the Run expresses "how this Agent execution went".
- **Single write path**: task transitions must pass `daemon/src/state-machine.ts`; run transitions are validated centrally too.
- **Explicit actions**: only an explicit run-start API creates a Run; changing assignee, project, title, or priority never triggers a run.
- **Review is a generic human checkpoint, not code review**: `To Review` means "the Agent delivered, waiting for human confirmation". Litecode does not tie review to a Git diff or code review view; the task page itself is the generic review surface (output summary, comments, run logs, project directory). Code tasks can inspect changes by opening the directory or the Changes panel; future video/image tasks can add artifact previews without touching the state machine.

## Task State Machine

| Status | Meaning |
|---|---|
| `backlog` Backlog | Captured, not ready to start yet |
| `todo` To Do | Ready, waiting to start an Agent |
| `in_progress` In Progress | Active run; the Agent is working |
| `in_review` To Review | Latest run succeeded; deliverable awaits human review |
| `done` Done | Reviewed and accepted |

### Creation

- New tasks may only start in `backlog` or `todo`.
- `auto_start: true` is allowed only when status is `todo` and an Agent is assigned: after creation, a Run starts immediately and status transitions to `in_progress`.
- `auto_start` defaults to off; omitting it or passing `false` creates without running.

### Transition Table

Transitions are grouped by source: `manual` (user/API), `run` (runner), `recovery` (restart recovery).

| Source | From | To | Trigger |
|---|---|---|---|
| manual | `backlog` | `todo` | Ready to start |
| manual | `todo` | `backlog` | Pause / defer |
| manual | `in_review` | `done` | Accept |
| manual | `in_review` | `todo` | Request changes (with optional comment) |
| manual | `done` | `todo` | Reopen |
| run | `backlog` / `todo` | `in_progress` | Start run |
| run | `in_progress` | `in_review` | Run succeeded |
| run | `in_progress` | `todo` | Run failed / canceled / timed out |
| recovery | `in_progress` | `todo` | On daemon restart after marking the leftover active run failed |

Forbidden manual transitions (server returns 400):

- Setting `in_progress` manually: must start an Agent run.
- Setting `in_review` manually: only a successful run can move there.
- Modifying `in_progress` manually: maintained only by the runner.
- Moving `todo` / `backlog` directly to `done`: must be delivered by an Agent and reviewed first.
- Starting a run directly from `in_review`: must accept or request changes first to avoid a loop; after requesting changes, the task returns to `todo` for a new run.
- Starting a run directly from `done`: must reopen first.

### Invariants

1. At most one active Run (`queued` / `running`) per task at any time.
2. While a Run is active, manual changes to `status`, `project_id`, and `assignee_agent_id` are rejected; title, description, and priority remain editable.
3. `in_review` is entered only by a successful Run; `done` is entered only by accepting from `in_review`.
4. Failed manual status changes write nothing and have no side effects.
5. On daemon startup, leftover active Runs are marked `failed`, their `in_progress` tasks return to `todo`, and a system comment is added.

## Run State Machine

| Status | Meaning |
|---|---|
| `queued` Queued | Created, waiting to execute |
| `running` Running | Subprocess started |
| `succeeded` Succeeded | Process exited cleanly and the parsed result is successful |
| `failed` Failed | Non-zero exit, parse failure, timeout, start failure, or restart interruption |
| `canceled` Canceled | Canceled by the user |

Transition table:

| From | Allowed to |
|---|---|
| `queued` | `running`, `failed`, `canceled` |
| `running` | `succeeded`, `failed`, `canceled` |
| `succeeded` | none (terminal) |
| `failed` | none (terminal) |
| `canceled` | none (terminal) |

Terminal states are immutable.

## Review Interaction

- In `in_review`, the primary action bar becomes the review bar:
  - **Accept**: `in_review → done`.
  - **Request Changes**: `in_review → todo`; text and screenshots in the comment box are saved as user feedback and carried into the next run; otherwise a system note is written.
  - **View Changes**: opens the task's Changes panel (changed file tree, per-file colored diff, untracked text preview); Open Folder remains available.
- In `done`: show **Reopen**, returning to `todo`; unsent comment text and screenshots are saved as a comment before reopening.
- In `backlog` / `todo`: show **Start Agent**; unsent comments and screenshots are submitted automatically before creating the Run.
- The status dropdown only lists the current status and valid manual targets; status, project, and assignee dropdowns are disabled during a run.
- Board drag-and-drop only allows manual transitions; cards with active runs are not draggable; only `backlog` / `todo` columns allow creation.

## Review Artifact Inspection

This version does not add a separate code review view or Git hosting integrations. The generic review area of the task page provides:

- Agent delivery notes (comments), comment screenshots (thumbnails with lightbox preview), and final output;
- Live logs and run history;
- For projects bound to a Git repository: changed files relative to `HEAD`, unified diffs, and untracked text previews;
- An entry point to open the project working directory.

Run prompts include the text of the latest 20 comments and local paths for comment screenshots, so Agents see the newest feedback after request changes, reopening, or reruns. Future artifact adapters (e.g. enhanced code diff, video player, image gallery) are presentation extensions only and do not enter the state machine.

## API Changes

- `POST /api/issues`: initial status only `backlog` / `todo`; starts a Run only with explicit `auto_start: true`, status `todo`, and an assigned Agent.
- `PATCH /api/issues/:id`: no implicit Run start; status changes validated by manual rules; status, project, and assignee changes rejected during active runs.
- New `POST /api/issues/:id/accept`: accept (`in_review → done`).
- New `POST /api/issues/:id/reject`: request changes (`in_review → todo`), supports `{ comment?: string, attachment_ids?: string[] }`.
- `POST /api/issues/:id/comments`: supports `attachment_ids` linking uploaded screenshots.
- New `POST /api/attachments` (multipart image upload), `GET /api/attachments/:id` (supports `?token=` for `<img>` display).
- New `GET /api/projects/:id/changes`: Git status, diff, and untracked file previews for a bound repository; plus `GET /api/projects/:id/changes/file?path=...` for a single file diff.
- New Skills API: `GET|POST /api/skills`, `GET|PATCH|DELETE /api/skills/:id`, `GET /api/skills/local`, `POST /api/skills/import`; Agents accept `skill_ids`.
- `POST /api/issues/:id/run`: only allowed from `backlog` / `todo`; other statuses return 400 with a reason.
- `POST /api/issues/:id/cancel`: cancels the active Run.
- WebSocket event types are unchanged.

## Test Plan

- Pure state machine unit tests: manual/run/recovery transition tables, initial statuses, Run transition table.
- Store: reject illegal manual transitions; reject manual status/project/assignee changes during active runs; allow run-source transitions; terminal Run states are immutable; restart recovery handles leftover Runs and their tasks.
- Runner: refuse to start from `in_review` / `done`; move to `in_review` on success; return to `todo` on failure/cancel/timeout.
- Server: assigning or changing status via PATCH no longer auto-starts; only explicit `auto_start` starts; accept/reject endpoints and comment write-back; illegal transitions return 400.
- Frontend: typecheck, build, and interaction checks for board drag-and-drop and the review bar.
