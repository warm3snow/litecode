# Database

SQLite file: `~/.litecode/litecode.db` (override with `LITECODE_HOME`). WAL mode and foreign keys are enabled. Attachments live in `~/.litecode/attachments/<attachment-id>`; built-in workspaces live in `~/.litecode/workspaces/`.

## Tables

| Table | Purpose |
|---|---|
| `projects` | Workspace name/key/description, optional `repo_path`, `git_enabled` |
| `agents` | Name, provider, model, custom command/args, auto-approve, `is_default` |
| `custom_runtimes` | User-defined runtimes (unique name, command, args) |
| `skills`, `skill_files` | Skill metadata/content and bundled files |
| `agent_skills` | Agent-to-skill bindings with ordering |
| `issues` | Tasks: status, priority, assignee, `auto_run`, `automation_id`, `canceled_at`, Git baseline (`base_commit`, `base_untracked`) |
| `comments` | Thread entries with author type, optional `run_id`, `queued_for_run` |
| `attachments`, `comment_attachments` | Uploaded image metadata/files and comment links |
| `runs` | Run lifecycle, prompt/output/error, exit code, `session_id` |
| `run_events` | Ordered per-run events (`seq`, type, content) |
| `automations` | Scheduled tasks: prompt, schedule type/value, enabled, project, optional agent, next/last run |
| `assistant_settings` | Singleton row with Soul, persistent memory, agent override, model override |
| `assistant_conversations`, `assistant_messages` | Assistant chat history, session id, streaming message content/status |

## Indexes

Indexes exist on `agent_skills(agent_id)`, `agent_skills(skill_id)`, `issues(project_id)`, `issues(status)`, `comments(issue_id)`, `comment_attachments(comment_id)`, `comment_attachments(attachment_id)`, `runs(issue_id)`, `run_events(run_id, seq)`, `automations(enabled, next_run_at)`, and `assistant_messages(conversation_id, created_at)`.

## Migrations

`Store.initSchema()` creates tables/indexes with `IF NOT EXISTS`, then checks `PRAGMA table_info(...)` and adds missing columns idempotently. One-time data migrations are tracked with `PRAGMA user_version` (currently `2`):

- version 1: backfill `comments.run_id` for legacy agent/system comments.
- version 2: migrate legacy `backlog` task status to `todo`.

When adding a schema change:

1. Add the column/table in the `CREATE TABLE IF NOT EXISTS` block for new databases.
2. Add an idempotent `ALTER TABLE` guard for existing databases.
3. If data needs rewriting, bump `user_version` and guard the migration with `< newVersion`.
4. Add or extend store tests.

## Notes and retention

- Deleting a project, task, or comment prunes orphaned attachments and their files.
- `runs` and `run_events` currently have no automatic retention limit; long-running usage can grow the database. Back up `~/.litecode/` before maintenance, and consider periodic cleanup if the file grows large.
- `assistant_settings`, `assistant_conversations`, and `assistant_messages` store Assistant Soul/Memory, chat history, and streaming reply state; deleting a conversation cascades its messages.
- `automations` reference their project with cascade delete and optional agent with `SET NULL`; `issues.automation_id` links generated tasks (cleared when the automation is deleted).
- Comment text and final run output are capped in length when stored as comments; raw `run_events` may still contain large tool outputs.
