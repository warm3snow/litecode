import { Database } from 'bun:sqlite';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { advanceNextRun, initialNextRun, normalizeSchedule } from './automation-schedule';
import { NotFoundError, ValidationError } from './errors';
import {
  assertInitialIssueStatus,
  assertIssueTransition,
  assertRunTransition,
  type IssueTransitionSource,
} from './state-machine';
import {
  ACTIVE_RUN_STATUSES,
  DEFAULT_ASSISTANT_SOUL,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  PROVIDER_IDS,
  RUN_STATUSES,
  type Agent,
  type AssistantConversation,
  type AssistantConversationDetail,
  type AssistantMessage,
  type AssistantSettings,
  type Attachment,
  type Automation,
  type AutomationScheduleType,
  type Comment,
  type CustomRuntime,
  type Issue,
  type IssueDetail,
  type IssuePriority,
  type IssueStatus,
  type Project,
  type ProviderId,
  type Run,
  type RunDetail,
  type RunEvent,
  type RunStatus,
  type Skill,
  type SkillDetail,
  type SkillFile,
} from './types';

export { NotFoundError, ValidationError } from './errors';

type Row = Record<string, unknown>;

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/bmp']);

export interface StoreOptions {
  attachmentsDir?: string;
}

function now(): number {
  return Date.now();
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : fallback;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

function parseArgs(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export interface CreateProjectInput {
  name: string;
  key?: string;
  description?: string;
  repo_path?: string;
  git_enabled?: boolean;
}

export interface UpdateProjectInput {
  name?: string;
  key?: string;
  description?: string;
  repo_path?: string;
  git_enabled?: boolean;
}

export interface CreateAgentInput {
  name: string;
  provider: string;
  model?: string;
  command?: string;
  args?: string[];
  description?: string;
  auto_approve?: boolean;
  is_default?: boolean;
  skill_ids?: string[];
}

export interface UpdateAgentInput {
  name?: string;
  provider?: string;
  model?: string;
  command?: string;
  args?: string[];
  description?: string;
  auto_approve?: boolean;
  is_default?: boolean;
  skill_ids?: string[];
}

export interface CreateCustomRuntimeInput {
  name: string;
  command: string;
  args?: string[];
  description?: string;
}

export interface UpdateCustomRuntimeInput {
  name?: string;
  command?: string;
  args?: string[];
  description?: string;
}

export interface CreateSkillInput {
  name: string;
  description?: string;
  content?: string;
  files?: SkillFile[];
}

export interface UpdateSkillInput {
  name?: string;
  description?: string;
  content?: string;
}

export interface CreateIssueInput {
  project_id: string;
  title: string;
  description?: string;
  status?: string;
  priority?: string;
  assignee_agent_id?: string | null;
  auto_run?: boolean;
  automation_id?: string | null;
}

export interface UpdateIssueInput {
  project_id?: string;
  title?: string;
  description?: string;
  status?: string;
  priority?: string;
  assignee_agent_id?: string | null;
  auto_run?: boolean;
}

export interface IssueFilter {
  project_id?: string;
  status?: string;
  assignee_agent_id?: string;
  automation_id?: string;
}

export interface CreateAutomationInput {
  name: string;
  prompt: string;
  schedule_type: string;
  schedule_value: string;
  project_id?: string;
  agent_id?: string | null;
  enabled?: boolean;
}

export interface UpdateAutomationInput {
  name?: string;
  prompt?: string;
  schedule_type?: string;
  schedule_value?: string;
  project_id?: string;
  agent_id?: string | null;
  enabled?: boolean;
}

export interface UpdateAssistantSettingsInput {
  soul?: string;
  memory?: string;
  agent_id?: string | null;
  model?: string;
}

export interface AddCommentInput {
  author_type?: 'user' | 'agent' | 'system';
  author_id?: string | null;
  author_name?: string;
  body: string;
  attachment_ids?: string[];
  run_id?: string | null;
}

export const INBOX_PROJECT_ID = 'inbox';

const ISSUE_SELECT = `
  SELECT i.*, p.key AS project_key, p.name AS project_name
  FROM issues i JOIN projects p ON p.id = i.project_id
`;

export class Store {
  private db: Database;
  private attachmentsDir: string;

  constructor(file: string, options: StoreOptions = {}) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new Database(file, { create: true });
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (file !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL;');
    this.attachmentsDir =
      options.attachmentsDir ??
      (file === ':memory:' ? join(tmpdir(), `litecode-attachments-${crypto.randomUUID()}`) : join(dirname(file), 'attachments'));
    this.initSchema();
  }

  close(): void {
    this.db.close();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        key TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        repo_path TEXT NOT NULL DEFAULT '',
        git_enabled INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT '',
        command TEXT NOT NULL DEFAULT '',
        args TEXT NOT NULL DEFAULT '[]',
        description TEXT NOT NULL DEFAULT '',
        auto_approve INTEGER NOT NULL DEFAULT 0,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS custom_runtimes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        command TEXT NOT NULL,
        args TEXT NOT NULL DEFAULT '[]',
        description TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS skill_files (
        skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        content TEXT NOT NULL,
        PRIMARY KEY (skill_id, path)
      );
      CREATE TABLE IF NOT EXISTS agent_skills (
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
        position INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (agent_id, skill_id)
      );
      CREATE TABLE IF NOT EXISTS issues (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        number INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'todo',
        priority TEXT NOT NULL DEFAULT 'medium',
        assignee_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        auto_run INTEGER NOT NULL DEFAULT 0,
        automation_id TEXT,
        canceled_at INTEGER,
        base_commit TEXT,
        base_untracked TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(project_id, number)
      );
      CREATE TABLE IF NOT EXISTS comments (
        id TEXT PRIMARY KEY,
        issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
        author_type TEXT NOT NULL DEFAULT 'user',
        author_id TEXT,
        author_name TEXT NOT NULL DEFAULT 'You',
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        run_id TEXT,
        queued_for_run INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS attachments (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS comment_attachments (
        comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
        attachment_id TEXT NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (comment_id, attachment_id)
      );
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
        agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        prompt TEXT NOT NULL,
        output TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        exit_code INTEGER,
        session_id TEXT,
        created_at INTEGER NOT NULL,
        started_at INTEGER,
        finished_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS run_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS automations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        prompt TEXT NOT NULL DEFAULT '',
        schedule_type TEXT NOT NULL,
        schedule_value TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        next_run_at INTEGER,
        last_run_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS assistant_settings (
        id TEXT PRIMARY KEY,
        soul TEXT NOT NULL DEFAULT '',
        memory TEXT NOT NULL DEFAULT '',
        agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        model TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS assistant_conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT 'New chat',
        session_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS assistant_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'done',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_skills_agent ON agent_skills(agent_id);
      CREATE INDEX IF NOT EXISTS idx_agent_skills_skill ON agent_skills(skill_id);
      CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(project_id);
      CREATE INDEX IF NOT EXISTS idx_issues_status ON issues(status);
      CREATE INDEX IF NOT EXISTS idx_comments_issue ON comments(issue_id);
      CREATE INDEX IF NOT EXISTS idx_comment_attachments_comment ON comment_attachments(comment_id);
      CREATE INDEX IF NOT EXISTS idx_comment_attachments_attachment ON comment_attachments(attachment_id);
      CREATE INDEX IF NOT EXISTS idx_runs_issue ON runs(issue_id);
      CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, seq);
      CREATE INDEX IF NOT EXISTS idx_automations_next ON automations(enabled, next_run_at);
      CREATE INDEX IF NOT EXISTS idx_assistant_messages_conversation ON assistant_messages(conversation_id, created_at);
    `);
    const issueColumns = this.db.query('PRAGMA table_info(issues)').all() as Row[];
    if (!issueColumns.some((column) => column.name === 'base_commit')) {
      this.db.exec('ALTER TABLE issues ADD COLUMN base_commit TEXT');
    }
    if (!issueColumns.some((column) => column.name === 'base_untracked')) {
      this.db.exec('ALTER TABLE issues ADD COLUMN base_untracked TEXT');
    }
    if (!issueColumns.some((column) => column.name === 'auto_run')) {
      this.db.exec('ALTER TABLE issues ADD COLUMN auto_run INTEGER NOT NULL DEFAULT 0');
    }
    if (!issueColumns.some((column) => column.name === 'canceled_at')) {
      this.db.exec('ALTER TABLE issues ADD COLUMN canceled_at INTEGER');
    }
    if (!issueColumns.some((column) => column.name === 'automation_id')) {
      this.db.exec('ALTER TABLE issues ADD COLUMN automation_id TEXT');
    }
    const agentColumns = this.db.query('PRAGMA table_info(agents)').all() as Row[];
    if (!agentColumns.some((column) => column.name === 'is_default')) {
      this.db.exec('ALTER TABLE agents ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0');
    }
    const projectColumns = this.db.query('PRAGMA table_info(projects)').all() as Row[];
    if (!projectColumns.some((column) => column.name === 'git_enabled')) {
      this.db.exec('ALTER TABLE projects ADD COLUMN git_enabled INTEGER NOT NULL DEFAULT 0');
    }
    const commentColumns = this.db.query('PRAGMA table_info(comments)').all() as Row[];
    if (!commentColumns.some((column) => column.name === 'run_id')) {
      this.db.exec('ALTER TABLE comments ADD COLUMN run_id TEXT');
    }
    if (!commentColumns.some((column) => column.name === 'queued_for_run')) {
      this.db.exec('ALTER TABLE comments ADD COLUMN queued_for_run INTEGER NOT NULL DEFAULT 0');
    }
    const runColumns = this.db.query('PRAGMA table_info(runs)').all() as Row[];
    if (!runColumns.some((column) => column.name === 'session_id')) {
      this.db.exec('ALTER TABLE runs ADD COLUMN session_id TEXT');
    }
    const schemaVersion = asNumber(
      (this.db.query('PRAGMA user_version').get() as { user_version?: number } | null)?.user_version,
    );
    if (schemaVersion < 1) {
      this.backfillCommentRunIds();
    }
    if (schemaVersion < 2) {
      this.db.exec("UPDATE issues SET status = 'todo' WHERE status = 'backlog'");
    }
    if (schemaVersion < 2) {
      this.db.exec('PRAGMA user_version = 2');
    }
  }

  private backfillCommentRunIds(): void {
    const comments = this.db
      .query(
        "SELECT id, issue_id, author_type, created_at FROM comments WHERE run_id IS NULL AND author_type IN ('agent', 'system') ORDER BY created_at ASC",
      )
      .all() as Row[];
    if (comments.length === 0) return;
    const runs = this.db
      .query('SELECT id, issue_id, status, finished_at FROM runs WHERE finished_at IS NOT NULL ORDER BY created_at ASC')
      .all() as Row[];
    if (runs.length === 0) return;
    const used = new Set<string>();
    const update = this.db.query('UPDATE comments SET run_id = ? WHERE id = ?');
    for (const comment of comments) {
      const createdAt = asNumber(comment.created_at);
      const expectedType = asString(comment.author_type) === 'agent' ? 'succeeded' : 'failed';
      let best: Row | null = null;
      let bestDiff = 15000;
      for (const run of runs) {
        if (used.has(asString(run.id))) continue;
        if (asString(run.issue_id) !== asString(comment.issue_id)) continue;
        const status = asString(run.status);
        const matchesType = expectedType === 'succeeded' ? status === 'succeeded' : status === 'failed' || status === 'canceled';
        if (!matchesType) continue;
        const diff = Math.abs(createdAt - asNumber(run.finished_at));
        if (diff <= bestDiff) {
          best = run;
          bestDiff = diff;
        }
      }
      if (best) {
        const runId = asString(best.id);
        used.add(runId);
        update.run(runId, asString(comment.id));
      }
    }
  }

  /* ---------------- projects ---------------- */

  private projectRow(row: Row): Project {
    return {
      id: asString(row.id),
      name: asString(row.name),
      key: asString(row.key),
      description: asString(row.description),
      repo_path: asString(row.repo_path),
      git_enabled: asNumber(row.git_enabled) === 1,
      created_at: asNumber(row.created_at),
      updated_at: asNumber(row.updated_at),
      issue_count: asNumber(row.issue_count),
      open_count: asNumber(row.open_count),
    };
  }

  private projectSelect(where = ''): string {
    return `
      SELECT p.*,
        (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id) AS issue_count,
        (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id AND i.status != 'done') AS open_count
      FROM projects p ${where}
    `;
  }

  private validateKey(key: string): string {
    const clean = key.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9]{1,5}$/.test(clean)) {
      throw new ValidationError('Project key must be 2–6 uppercase letters or digits and start with a letter');
    }
    return clean;
  }

  private uniqueKey(base: string, excludeId?: string): string {
    const root = (base.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'PRJ').slice(0, 4);
    const start = root.length >= 2 ? root : `${root}X`;
    for (let i = 0; i < 1000; i++) {
      const candidate = i === 0 ? start : `${start}${i + 1}`;
      if (candidate.length > 6) {
        // Trim root so suffix fits the 6-char limit.
        const suffix = String(i + 1);
        const trimmed = `${root.slice(0, Math.max(2, 6 - suffix.length))}${suffix}`;
        if (this.keyTaken(trimmed, excludeId)) continue;
        return trimmed;
      }
      if (!this.keyTaken(candidate, excludeId)) return candidate;
    }
    throw new ValidationError('Unable to generate a unique project key');
  }

  private keyTaken(key: string, excludeId?: string): boolean {
    const row = excludeId
      ? this.db.query('SELECT id FROM projects WHERE key = ? AND id != ?').get(key, excludeId)
      : this.db.query('SELECT id FROM projects WHERE key = ?').get(key);
    return Boolean(row);
  }

  listProjects(): Project[] {
    const rows = this.db
      .query(`${this.projectSelect()} ORDER BY CASE WHEN p.id = ? THEN 0 ELSE 1 END, p.created_at ASC, p.rowid ASC`)
      .all(INBOX_PROJECT_ID) as Row[];
    return rows.map((row) => this.projectRow(row));
  }

  getProject(id: string): Project | null {
    const row = this.db.query(this.projectSelect('WHERE p.id = ?')).get(id) as Row | null;
    return row ? this.projectRow(row) : null;
  }

  createProject(input: CreateProjectInput): Project {
    const name = (input.name ?? '').trim();
    if (!name) throw new ValidationError('Project name cannot be empty');
    const key = input.key ? this.validateKey(input.key) : this.uniqueKey(name);
    if (this.keyTaken(key)) throw new ValidationError(`Project key ${key} already exists`);
    const id = crypto.randomUUID();
    const ts = now();
    this.db
      .query('INSERT INTO projects (id, name, key, description, repo_path, git_enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, name, key, (input.description ?? '').trim(), (input.repo_path ?? '').trim(), input.git_enabled ? 1 : 0, ts, ts);
    return this.getProject(id)!;
  }

  /** Ensure the built-in Inbox project exists for quick, one-off tasks. */
  ensureInboxProject(): Project {
    const existing = this.getProject(INBOX_PROJECT_ID);
    if (existing) return existing;
    const key = this.keyTaken('INBOX') ? this.uniqueKey('Inbox') : 'INBOX';
    const ts = now();
    this.db
      .query('INSERT INTO projects (id, name, key, description, repo_path, git_enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(INBOX_PROJECT_ID, 'Inbox', key, 'Quick tasks and one-off requests.', '', 0, ts, ts);
    return this.getProject(INBOX_PROJECT_ID)!;
  }

  updateProject(id: string, patch: UpdateProjectInput): Project {
    const existing = this.getProject(id);
    if (!existing) throw new NotFoundError('Project not found');
    const sets: string[] = [];
    const values: (string | number)[] = [];
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new ValidationError('Project name cannot be empty');
      sets.push('name = ?');
      values.push(name);
    }
    if (patch.key !== undefined) {
      const key = this.validateKey(patch.key);
      if (this.keyTaken(key, id)) throw new ValidationError(`Project key ${key} already exists`);
      sets.push('key = ?');
      values.push(key);
    }
    if (patch.description !== undefined) {
      sets.push('description = ?');
      values.push(patch.description.trim());
    }
    if (patch.repo_path !== undefined) {
      sets.push('repo_path = ?');
      values.push(patch.repo_path.trim());
    }
    if (patch.git_enabled !== undefined) {
      sets.push('git_enabled = ?');
      values.push(patch.git_enabled ? 1 : 0);
    }
    if (!sets.length) return existing;
    sets.push('updated_at = ?');
    values.push(now(), id);
    this.db.query(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getProject(id)!;
  }

  deleteProject(id: string): boolean {
    return this.db.transaction(() => {
      const attachmentIds = this.attachmentIdsForProject(id);
      const result = this.db.query('DELETE FROM projects WHERE id = ?').run(id);
      if (result.changes > 0) this.pruneOrphanAttachments(attachmentIds);
      return result.changes > 0;
    })();
  }

  /* ---------------- agents ---------------- */

  private agentRow(row: Row): Agent {
    const currentIssue = asNullableString(row.current_issue_id);
    return {
      id: asString(row.id),
      name: asString(row.name),
      provider: asString(row.provider, 'custom') as ProviderId,
      model: asString(row.model),
      command: asString(row.command),
      args: parseArgs(row.args),
      description: asString(row.description),
      auto_approve: asNumber(row.auto_approve) === 1,
      is_default: asNumber(row.is_default) === 1,
      created_at: asNumber(row.created_at),
      updated_at: asNumber(row.updated_at),
      status: currentIssue ? 'working' : 'idle',
      current_issue_id: currentIssue,
      skills: this.agentSkills(asString(row.id)),
    };
  }

  private agentSkills(agentId: string): Agent['skills'] {
    const rows = this.db
      .query(
        `SELECT s.id, s.name, s.description
         FROM agent_skills a JOIN skills s ON s.id = a.skill_id
         WHERE a.agent_id = ?
         ORDER BY a.position ASC, a.created_at ASC`,
      )
      .all(agentId) as Row[];
    return rows.map((row) => ({
      id: asString(row.id),
      name: asString(row.name),
      description: asString(row.description),
    }));
  }

  private validateSkillIds(ids: string[]): string[] {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
      throw new ValidationError('skill_ids must be an array of strings');
    }
    const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    for (const id of unique) {
      if (!this.getSkill(id)) throw new ValidationError(`Skill not found: ${id}`);
    }
    return unique;
  }

  private replaceAgentSkills(agentId: string, skillIds: string[]): void {
    this.db.query('DELETE FROM agent_skills WHERE agent_id = ?').run(agentId);
    const ts = now();
    const insert = this.db.query(
      'INSERT INTO agent_skills (agent_id, skill_id, position, created_at) VALUES (?, ?, ?, ?)',
    );
    skillIds.forEach((skillId, index) => insert.run(agentId, skillId, index, ts));
  }

  private agentSelect(where = ''): string {
    return `
      SELECT a.*,
        (SELECT r.issue_id FROM runs r WHERE r.agent_id = a.id AND r.status IN ('queued', 'running')
         ORDER BY r.created_at DESC LIMIT 1) AS current_issue_id
      FROM agents a ${where}
    `;
  }

  private providerExists(provider: string): boolean {
    if ((PROVIDER_IDS as readonly string[]).includes(provider)) return true;
    if (provider.startsWith('custom:')) return Boolean(this.getCustomRuntime(provider.slice('custom:'.length)));
    return false;
  }

  private validateAgentFields(input: CreateAgentInput | UpdateAgentInput, partial: boolean): void {
    if (!partial || input.name !== undefined) {
      if (!(input.name ?? '').trim()) throw new ValidationError('Agent name cannot be empty');
    }
    if (!partial || input.provider !== undefined) {
      const provider = (input.provider ?? '').trim();
      if (!this.providerExists(provider)) {
        throw new ValidationError(`Unsupported Provider: ${provider || '(empty)'}`);
      }
      if (provider === 'custom' && partial && input.command !== undefined && !input.command.trim()) {
        throw new ValidationError('Custom Provider requires a command');
      }
    }
    if (input.args !== undefined && (!Array.isArray(input.args) || input.args.some((x) => typeof x !== 'string'))) {
      throw new ValidationError('Agent args must be an array of strings');
    }
    if (input.skill_ids !== undefined && (!Array.isArray(input.skill_ids) || input.skill_ids.some((x) => typeof x !== 'string'))) {
      throw new ValidationError('skill_ids must be an array of strings');
    }
  }

  listAgents(): Agent[] {
    const rows = this.db.query(`${this.agentSelect()} ORDER BY a.created_at ASC, a.rowid ASC`).all() as Row[];
    return rows.map((row) => this.agentRow(row));
  }

  getAgent(id: string): Agent | null {
    const row = this.db.query(this.agentSelect('WHERE a.id = ?')).get(id) as Row | null;
    return row ? this.agentRow(row) : null;
  }

  createAgent(input: CreateAgentInput): Agent {
    this.validateAgentFields(input, false);
    const provider = input.provider.trim() as ProviderId;
    const command = (input.command ?? '').trim();
    if (provider === 'custom' && !command) throw new ValidationError('Custom Provider requires a command');
    const skillIds = input.skill_ids !== undefined ? this.validateSkillIds(input.skill_ids) : [];
    const id = crypto.randomUUID();
    const ts = now();
    if (input.is_default) this.db.query('UPDATE agents SET is_default = 0').run();
    this.db
      .query(
        `INSERT INTO agents (id, name, provider, model, command, args, description, auto_approve, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name.trim(),
        provider,
        (input.model ?? '').trim(),
        command,
        JSON.stringify(input.args ?? []),
        (input.description ?? '').trim(),
        input.auto_approve ? 1 : 0,
        input.is_default ? 1 : 0,
        ts,
        ts,
      );
    if (skillIds.length > 0) this.replaceAgentSkills(id, skillIds);
    return this.getAgent(id)!;
  }

  getDefaultAgent(): Agent | null {
    const marked = this.db
      .query('SELECT id FROM agents WHERE is_default = 1 ORDER BY created_at ASC, rowid ASC LIMIT 1')
      .get() as Row | null;
    if (marked) {
      const agent = this.getAgent(asString(marked.id));
      if (agent) return agent;
    }
    const first = this.db
      .query('SELECT id FROM agents ORDER BY created_at ASC, rowid ASC LIMIT 1')
      .get() as Row | null;
    return first ? this.getAgent(asString(first.id)) : null;
  }

  updateAgent(id: string, patch: UpdateAgentInput): Agent {
    const existing = this.getAgent(id);
    if (!existing) throw new NotFoundError('Agent not found');
    this.validateAgentFields(patch, true);
    const skillIds = patch.skill_ids !== undefined ? this.validateSkillIds(patch.skill_ids) : undefined;
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    if (patch.name !== undefined) {
      sets.push('name = ?');
      values.push(patch.name.trim());
    }
    if (patch.provider !== undefined) {
      sets.push('provider = ?');
      values.push(patch.provider.trim());
    }
    if (patch.model !== undefined) {
      sets.push('model = ?');
      values.push(patch.model.trim());
    }
    if (patch.command !== undefined) {
      sets.push('command = ?');
      values.push(patch.command.trim());
    }
    if (patch.args !== undefined) {
      sets.push('args = ?');
      values.push(JSON.stringify(patch.args));
    }
    if (patch.description !== undefined) {
      sets.push('description = ?');
      values.push(patch.description.trim());
    }
    if (patch.auto_approve !== undefined) {
      sets.push('auto_approve = ?');
      values.push(patch.auto_approve ? 1 : 0);
    }
    if (patch.is_default !== undefined) {
      if (patch.is_default) this.db.query('UPDATE agents SET is_default = 0 WHERE id != ?').run(id);
      sets.push('is_default = ?');
      values.push(patch.is_default ? 1 : 0);
    }
    const nextProvider = (patch.provider ?? existing.provider) as ProviderId;
    const nextCommand = (patch.command ?? existing.command).trim();
    if (nextProvider === 'custom' && !nextCommand) throw new ValidationError('Custom Provider requires a command');
    if (sets.length > 0) {
      sets.push('updated_at = ?');
      values.push(now(), id);
      this.db.query(`UPDATE agents SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    }
    if (skillIds !== undefined) this.replaceAgentSkills(id, skillIds);
    return this.getAgent(id)!;
  }

  deleteAgent(id: string): boolean {
    const result = this.db.query('DELETE FROM agents WHERE id = ?').run(id);
    return result.changes > 0;
  }

  /* ---------------- skills ---------------- */

  private skillRow(row: Row): Skill {
    return {
      id: asString(row.id),
      name: asString(row.name),
      description: asString(row.description),
      content: asString(row.content),
      file_count: asNumber(row.file_count),
      agent_count: asNumber(row.agent_count),
      created_at: asNumber(row.created_at),
      updated_at: asNumber(row.updated_at),
    };
  }

  private skillSelect(where = ''): string {
    return `
      SELECT s.*,
        (SELECT COUNT(*) FROM skill_files f WHERE f.skill_id = s.id) AS file_count,
        (SELECT COUNT(*) FROM agent_skills a WHERE a.skill_id = s.id) AS agent_count
      FROM skills s ${where}
    `;
  }

  private validateSkillName(name: string, excludeId?: string): string {
    const trimmed = name.trim();
    if (!trimmed) throw new ValidationError('Skill name cannot be empty');
    if (trimmed.length > 120) throw new ValidationError('Skill name cannot exceed 120 characters');
    const duplicate = this.db
      .query('SELECT id FROM skills WHERE lower(name) = lower(?) AND id != ?')
      .get(trimmed, excludeId ?? '') as Row | null;
    if (duplicate) throw new ValidationError(`A Skill with this name already exists: ${trimmed}`);
    return trimmed;
  }

  listSkills(): Skill[] {
    const rows = this.db.query(`${this.skillSelect()} ORDER BY s.created_at ASC, s.rowid ASC`).all() as Row[];
    return rows.map((row) => this.skillRow(row));
  }

  getSkill(id: string): SkillDetail | null {
    const row = this.db.query(this.skillSelect('WHERE s.id = ?')).get(id) as Row | null;
    if (!row) return null;
    const files = this.db
      .query('SELECT path, content FROM skill_files WHERE skill_id = ? ORDER BY path ASC')
      .all(id) as Row[];
    return {
      ...this.skillRow(row),
      files: files.map((file) => ({ path: asString(file.path), content: asString(file.content) })),
    };
  }

  createSkill(input: CreateSkillInput): SkillDetail {
    const name = this.validateSkillName(input.name);
    const id = crypto.randomUUID();
    const ts = now();
    this.db
      .query('INSERT INTO skills (id, name, description, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, name, (input.description ?? '').trim(), input.content ?? '', ts, ts);
    if (input.files && input.files.length > 0) {
      const insertFile = this.db.query('INSERT OR REPLACE INTO skill_files (skill_id, path, content) VALUES (?, ?, ?)');
      for (const file of input.files) {
        if (!file.path.trim()) continue;
        insertFile.run(id, file.path, file.content);
      }
    }
    return this.getSkill(id)!;
  }

  updateSkill(id: string, patch: UpdateSkillInput): SkillDetail {
    const existing = this.getSkill(id);
    if (!existing) throw new NotFoundError('Skill not found');
    const sets: string[] = [];
    const values: (string | number)[] = [];
    if (patch.name !== undefined) {
      sets.push('name = ?');
      values.push(this.validateSkillName(patch.name, id));
    }
    if (patch.description !== undefined) {
      sets.push('description = ?');
      values.push(patch.description.trim());
    }
    if (patch.content !== undefined) {
      sets.push('content = ?');
      values.push(patch.content);
    }
    if (!sets.length) return existing;
    sets.push('updated_at = ?');
    values.push(now(), id);
    this.db.query(`UPDATE skills SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getSkill(id)!;
  }

  deleteSkill(id: string): boolean {
    const result = this.db.query('DELETE FROM skills WHERE id = ?').run(id);
    return result.changes > 0;
  }

  /* ---------------- custom runtimes ---------------- */

  private customRuntimeRow(row: Row): CustomRuntime {
    return {
      id: asString(row.id),
      name: asString(row.name),
      command: asString(row.command),
      args: parseArgs(row.args),
      description: asString(row.description),
      created_at: asNumber(row.created_at),
      updated_at: asNumber(row.updated_at),
    };
  }

  private validateCustomRuntimeName(name: string, excludeId?: string): string {
    const trimmed = name.trim();
    if (!trimmed) throw new ValidationError('Runtime name cannot be empty');
    if (trimmed.length > 120) throw new ValidationError('Runtime name cannot exceed 120 characters');
    const duplicate = this.db
      .query('SELECT id FROM custom_runtimes WHERE lower(name) = lower(?) AND id != ?')
      .get(trimmed, excludeId ?? '') as Row | null;
    if (duplicate) throw new ValidationError(`A custom runtime with this name already exists: ${trimmed}`);
    return trimmed;
  }

  listCustomRuntimes(): CustomRuntime[] {
    const rows = this.db
      .query('SELECT * FROM custom_runtimes ORDER BY created_at ASC, rowid ASC')
      .all() as Row[];
    return rows.map((row) => this.customRuntimeRow(row));
  }

  getCustomRuntime(id: string): CustomRuntime | null {
    const row = this.db.query('SELECT * FROM custom_runtimes WHERE id = ?').get(id) as Row | null;
    return row ? this.customRuntimeRow(row) : null;
  }

  createCustomRuntime(input: CreateCustomRuntimeInput): CustomRuntime {
    const name = this.validateCustomRuntimeName(input.name);
    const command = (input.command ?? '').trim();
    if (!command) throw new ValidationError('Custom runtime requires a command');
    if (input.args !== undefined && (!Array.isArray(input.args) || input.args.some((x) => typeof x !== 'string'))) {
      throw new ValidationError('Runtime args must be an array of strings');
    }
    const id = crypto.randomUUID();
    const ts = now();
    this.db
      .query(
        'INSERT INTO custom_runtimes (id, name, command, args, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(id, name, command, JSON.stringify(input.args ?? []), (input.description ?? '').trim(), ts, ts);
    return this.getCustomRuntime(id)!;
  }

  updateCustomRuntime(id: string, patch: UpdateCustomRuntimeInput): CustomRuntime {
    const existing = this.getCustomRuntime(id);
    if (!existing) throw new NotFoundError('Custom runtime not found');
    const sets: string[] = [];
    const values: (string | number)[] = [];
    if (patch.name !== undefined) {
      sets.push('name = ?');
      values.push(this.validateCustomRuntimeName(patch.name, id));
    }
    if (patch.command !== undefined) {
      const command = patch.command.trim();
      if (!command) throw new ValidationError('Custom runtime requires a command');
      sets.push('command = ?');
      values.push(command);
    }
    if (patch.args !== undefined) {
      if (!Array.isArray(patch.args) || patch.args.some((x) => typeof x !== 'string')) {
        throw new ValidationError('Runtime args must be an array of strings');
      }
      sets.push('args = ?');
      values.push(JSON.stringify(patch.args));
    }
    if (patch.description !== undefined) {
      sets.push('description = ?');
      values.push(patch.description.trim());
    }
    if (!sets.length) return existing;
    sets.push('updated_at = ?');
    values.push(now(), id);
    this.db.query(`UPDATE custom_runtimes SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getCustomRuntime(id)!;
  }

  deleteCustomRuntime(id: string): boolean {
    const existing = this.getCustomRuntime(id);
    if (!existing) return false;
    const used = this.db
      .query('SELECT COUNT(*) AS count FROM agents WHERE provider = ?')
      .get(`custom:${id}`) as Row;
    if (asNumber(used.count) > 0) {
      throw new ValidationError('This custom runtime is used by an Agent; reassign or delete that Agent first');
    }
    const result = this.db.query('DELETE FROM custom_runtimes WHERE id = ?').run(id);
    return result.changes > 0;
  }

  /* ---------------- issues ---------------- */

  private validateIssueStatus(status: string): IssueStatus {
    if (!(ISSUE_STATUSES as readonly string[]).includes(status)) {
      throw new ValidationError(`Invalid task status: ${status}`);
    }
    return status as IssueStatus;
  }

  private validateIssuePriority(priority: string): IssuePriority {
    if (!(ISSUE_PRIORITIES as readonly string[]).includes(priority)) {
      throw new ValidationError(`Invalid priority: ${priority}`);
    }
    return priority as IssuePriority;
  }

  private validateRunStatus(status: string): RunStatus {
    if (!(RUN_STATUSES as readonly string[]).includes(status)) {
      throw new ValidationError(`Invalid Run status: ${status}`);
    }
    return status as RunStatus;
  }

  private nextIssueNumber(projectId: string): number {
    const row = this.db.query('SELECT COALESCE(MAX(number), 0) + 1 AS next FROM issues WHERE project_id = ?').get(projectId) as {
      next: number;
    };
    return row.next;
  }

  private hydrateIssue(
    row: Row,
    context?: {
      projects?: Map<string, Project>;
      agents?: Map<string, Agent>;
      activeRuns?: Map<string, Run>;
    },
  ): Issue {
    const id = asString(row.id);
    const projectId = asString(row.project_id);
    const project = context?.projects ? context.projects.get(projectId) ?? null : this.getProject(projectId);
    const assigneeId = asNullableString(row.assignee_agent_id);
    const assignee = assigneeId
      ? context?.agents
        ? context.agents.get(assigneeId) ?? null
        : this.getAgent(assigneeId)
      : null;
    const number = asNumber(row.number);
    return {
      id,
      project_id: projectId,
      number,
      identifier: `${project?.key ?? asString(row.project_key, 'ISS')}-${number}`,
      title: asString(row.title),
      description: asString(row.description),
      status: asString(row.status, 'todo') as IssueStatus,
      priority: asString(row.priority, 'medium') as IssuePriority,
      assignee_agent_id: assigneeId,
      auto_run: asNumber(row.auto_run) === 1,
      automation_id: asNullableString(row.automation_id),
      canceled_at:
        row.canceled_at === null || row.canceled_at === undefined ? null : asNumber(row.canceled_at),
      created_at: asNumber(row.created_at),
      updated_at: asNumber(row.updated_at),
      project: project ?? undefined,
      assignee,
      active_run: context?.activeRuns ? context.activeRuns.get(id) ?? null : this.getActiveRun(id),
    };
  }

  listIssues(filter: IssueFilter = {}): Issue[] {
    const where: string[] = [];
    const params: string[] = [];
    if (filter.project_id) {
      where.push('i.project_id = ?');
      params.push(filter.project_id);
    }
    if (filter.status) {
      where.push('i.status = ?');
      params.push(this.validateIssueStatus(filter.status));
    }
    if (filter.assignee_agent_id) {
      where.push('i.assignee_agent_id = ?');
      params.push(filter.assignee_agent_id);
    }
    if (filter.automation_id) {
      where.push('i.automation_id = ?');
      params.push(filter.automation_id);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db.query(`${ISSUE_SELECT} ${clause} ORDER BY i.updated_at DESC, i.rowid DESC`).all(...params) as Row[];
    const projects = new Map(this.listProjects().map((project) => [project.id, project]));
    const agents = new Map(this.listAgents().map((agent) => [agent.id, agent]));
    const placeholders = ACTIVE_RUN_STATUSES.map(() => '?').join(', ');
    const activeRows = this.db
      .query(`SELECT * FROM runs WHERE status IN (${placeholders}) ORDER BY created_at DESC, rowid DESC`)
      .all(...ACTIVE_RUN_STATUSES) as Row[];
    const activeRuns = new Map<string, Run>();
    for (const row of activeRows) {
      const run = this.runRow(row);
      if (!activeRuns.has(run.issue_id)) activeRuns.set(run.issue_id, run);
    }
    return rows.map((row) => this.hydrateIssue(row, { projects, agents, activeRuns }));
  }

  getIssueGitBaseline(id: string): { captured: boolean; baseCommit: string | null; untracked: string[] } | null {
    const row = this.db
      .query('SELECT base_commit, base_untracked FROM issues WHERE id = ?')
      .get(id) as Row | null;
    if (!row) return null;
    const captured = row.base_commit !== null && row.base_commit !== undefined;
    let untracked: string[] = [];
    if (typeof row.base_untracked === 'string' && row.base_untracked.trim()) {
      try {
        const parsed = JSON.parse(row.base_untracked);
        if (Array.isArray(parsed)) untracked = parsed.filter((item): item is string => typeof item === 'string');
      } catch {
        untracked = [];
      }
    }
    return {
      captured,
      baseCommit: typeof row.base_commit === 'string' ? row.base_commit : null,
      untracked,
    };
  }

  setIssueGitBaseline(id: string, baseCommit: string, untracked: string[]): void {
    this.db
      .query('UPDATE issues SET base_commit = ?, base_untracked = ? WHERE id = ? AND base_commit IS NULL')
      .run(baseCommit, JSON.stringify(untracked), id);
  }

  getIssue(id: string): IssueDetail | null {
    const row = this.db.query(`${ISSUE_SELECT} WHERE i.id = ?`).get(id) as Row | null;
    if (!row) return null;
    const issue = this.hydrateIssue(row);
    return {
      ...issue,
      project: issue.project!,
      assignee: issue.assignee ?? null,
      comments: this.listComments(id),
      runs: this.listRuns(id),
      active_run: issue.active_run ?? null,
    };
  }

  createIssue(input: CreateIssueInput): Issue {
    const title = (input.title ?? '').trim();
    if (!title) throw new ValidationError('Task title cannot be empty');
    const project = this.getProject(input.project_id);
    if (!project) throw new ValidationError('Project not found');
    const status = input.status ? this.validateIssueStatus(input.status) : 'todo';
    assertInitialIssueStatus(status);
    const priority = input.priority ? this.validateIssuePriority(input.priority) : 'medium';
    const assigneeId = input.assignee_agent_id ?? null;
    if (assigneeId && !this.getAgent(assigneeId)) throw new ValidationError('Agent not found');
    const id = crypto.randomUUID();
    const ts = now();
    const number = this.nextIssueNumber(project.id);
    this.db
      .query(
        `INSERT INTO issues (id, project_id, number, title, description, status, priority, assignee_agent_id, auto_run, automation_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        project.id,
        number,
        title,
        (input.description ?? '').trim(),
        status,
        priority,
        assigneeId,
        input.auto_run ? 1 : 0,
        input.automation_id ?? null,
        ts,
        ts,
      );
    return this.hydrateIssue(this.db.query(`${ISSUE_SELECT} WHERE i.id = ?`).get(id) as Row);
  }

  updateIssue(id: string, patch: UpdateIssueInput, source: IssueTransitionSource = 'manual'): Issue {
    const existing = this.getIssue(id);
    if (!existing) throw new NotFoundError('Task not found');
    if (source === 'manual' && existing.active_run) {
      const changesStatus = patch.status !== undefined && patch.status !== existing.status;
      const changesAssignee =
        patch.assignee_agent_id !== undefined && patch.assignee_agent_id !== existing.assignee_agent_id;
      const changesProject = patch.project_id !== undefined && patch.project_id !== existing.project_id;
      if (changesStatus || changesAssignee || changesProject) {
        throw new ValidationError('An Agent is running; wait for it to finish or stop it before changing status, project, or assignee');
      }
    }
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    if (patch.project_id !== undefined && patch.project_id !== existing.project_id) {
      const target = this.getProject(patch.project_id);
      if (!target) throw new ValidationError('Project not found');
      sets.push('project_id = ?', 'number = ?');
      values.push(target.id, this.nextIssueNumber(target.id));
    }
    if (patch.title !== undefined) {
      const title = patch.title.trim();
      if (!title) throw new ValidationError('Task title cannot be empty');
      sets.push('title = ?');
      values.push(title);
    }
    if (patch.description !== undefined) {
      sets.push('description = ?');
      values.push(patch.description.trim());
    }
    if (patch.status !== undefined) {
      const nextStatus = this.validateIssueStatus(patch.status);
      if (nextStatus !== existing.status) {
        assertIssueTransition(existing.status, nextStatus, source);
        sets.push('status = ?');
        values.push(nextStatus);
      }
    }
    if (patch.priority !== undefined) {
      sets.push('priority = ?');
      values.push(this.validateIssuePriority(patch.priority));
    }
    if (patch.assignee_agent_id !== undefined) {
      if (patch.assignee_agent_id && !this.getAgent(patch.assignee_agent_id)) {
        throw new ValidationError('Agent not found');
      }
      sets.push('assignee_agent_id = ?');
      values.push(patch.assignee_agent_id);
    }
    if (patch.auto_run !== undefined) {
      sets.push('auto_run = ?');
      values.push(patch.auto_run ? 1 : 0);
    }
    if (!sets.length) return existing;
    sets.push('updated_at = ?');
    values.push(now(), id);
    this.db.query(`UPDATE issues SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getIssue(id)!;
  }

  /** Mark a task as canceled without touching its workflow status. */
  cancelIssue(id: string): IssueDetail {
    const issue = this.getIssue(id);
    if (!issue) throw new NotFoundError('Task not found');
    if (issue.canceled_at === null) {
      const ts = now();
      this.db.query('UPDATE issues SET canceled_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
    }
    return this.getIssue(id)!;
  }

  /** Clear the cancel mark so the task looks normal again. */
  uncancelIssue(id: string): IssueDetail {
    const issue = this.getIssue(id);
    if (!issue) throw new NotFoundError('Task not found');
    if (issue.canceled_at !== null) {
      this.db.query('UPDATE issues SET canceled_at = NULL, updated_at = ? WHERE id = ?').run(now(), id);
    }
    return this.getIssue(id)!;
  }

  /** Starting a new run implicitly resumes a canceled task. */
  clearIssueCanceled(id: string): void {
    this.db.query('UPDATE issues SET canceled_at = NULL WHERE id = ? AND canceled_at IS NOT NULL').run(id);
  }

  deleteIssue(id: string): boolean {
    return this.db.transaction(() => {
      const attachmentIds = this.attachmentIdsForIssue(id);
      const result = this.db.query('DELETE FROM issues WHERE id = ?').run(id);
      if (result.changes > 0) this.pruneOrphanAttachments(attachmentIds);
      return result.changes > 0;
    })();
  }

  acceptIssue(id: string): IssueDetail {
    const issue = this.getIssue(id);
    if (!issue) throw new NotFoundError('Task not found');
    if (issue.status !== 'in_review') throw new ValidationError('Only tasks in To Review can be accepted');
    this.updateIssue(id, { status: 'done' });
    return this.getIssue(id)!;
  }

  rejectIssue(id: string, comment?: string, attachmentIds: string[] = []): IssueDetail {
    const issue = this.getIssue(id);
    if (!issue) throw new NotFoundError('Task not found');
    if (issue.status !== 'in_review') throw new ValidationError('Only tasks in To Review can be sent back for changes');
    this.updateIssue(id, { status: 'todo' });
    const body = (comment ?? '').trim();
    const ids = attachmentIds.map((item) => item.trim()).filter(Boolean);
    this.addComment(id, body || ids.length
      ? { author_type: 'user', author_name: 'You', body, attachment_ids: ids }
      : { author_type: 'system', author_name: 'Litecode', body: 'Changes requested; task returned to To Do and waiting for another run.' });
    return this.getIssue(id)!;
  }

  /* ---------------- attachments ---------------- */

  private attachmentRow(row: Row): Attachment {
    return {
      id: asString(row.id),
      name: asString(row.name, 'image'),
      mime: asString(row.mime, 'application/octet-stream'),
      size: asNumber(row.size),
      created_at: asNumber(row.created_at),
    };
  }

  saveAttachment(input: { name: string; mime: string; data: Uint8Array }): Attachment {
    const mime = (input.mime || '').trim().toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(mime)) {
      throw new ValidationError('Only PNG, JPG, GIF, WebP, and BMP image screenshots are supported');
    }
    if (!input.data.length) throw new ValidationError('Image file is empty');
    if (input.data.length > MAX_ATTACHMENT_BYTES) throw new ValidationError('Image cannot exceed 10 MB');
    const name = (input.name || 'screenshot').trim().slice(0, 200) || 'screenshot';
    mkdirSync(this.attachmentsDir, { recursive: true });
    const id = crypto.randomUUID();
    const ts = now();
    writeFileSync(join(this.attachmentsDir, id), input.data);
    this.db
      .query('INSERT INTO attachments (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, name, mime, input.data.length, ts);
    return this.getAttachment(id)!;
  }

  getAttachment(id: string): Attachment | null {
    const row = this.db.query('SELECT * FROM attachments WHERE id = ?').get(id) as Row | null;
    return row ? this.attachmentRow(row) : null;
  }

  getAttachmentFile(id: string): { attachment: Attachment; data: Uint8Array } | null {
    const attachment = this.getAttachment(id);
    if (!attachment) return null;
    try {
      const data = readFileSync(join(this.attachmentsDir, id));
      return { attachment, data: new Uint8Array(data) };
    } catch {
      return null;
    }
  }

  attachmentPath(id: string): string | null {
    if (!this.getAttachment(id)) return null;
    return join(this.attachmentsDir, id);
  }

  private attachmentIdsForIssue(issueId: string): string[] {
    const rows = this.db
      .query(
        `SELECT DISTINCT ca.attachment_id AS id FROM comment_attachments ca
         JOIN comments c ON c.id = ca.comment_id WHERE c.issue_id = ?`,
      )
      .all(issueId) as Row[];
    return rows.map((row) => asString(row.id)).filter(Boolean);
  }

  private attachmentIdsForProject(projectId: string): string[] {
    const rows = this.db
      .query(
        `SELECT DISTINCT ca.attachment_id AS id FROM comment_attachments ca
         JOIN comments c ON c.id = ca.comment_id
         JOIN issues i ON i.id = c.issue_id WHERE i.project_id = ?`,
      )
      .all(projectId) as Row[];
    return rows.map((row) => asString(row.id)).filter(Boolean);
  }

  private pruneOrphanAttachments(ids: string[]): void {
    for (const id of new Set(ids)) {
      const used = this.db.query('SELECT 1 FROM comment_attachments WHERE attachment_id = ? LIMIT 1').get(id);
      if (used) continue;
      this.db.query('DELETE FROM attachments WHERE id = ?').run(id);
      try {
        unlinkSync(join(this.attachmentsDir, id));
      } catch {
        /* file already missing */
      }
    }
  }

  /* ---------------- comments ---------------- */

  private listCommentAttachments(commentId: string): Attachment[] {
    const rows = this.db
      .query(
        `SELECT a.* FROM comment_attachments ca
         JOIN attachments a ON a.id = ca.attachment_id
         WHERE ca.comment_id = ? ORDER BY ca.position ASC, a.created_at ASC`,
      )
      .all(commentId) as Row[];
    return rows.map((row) => this.attachmentRow(row));
  }

  private commentRow(row: Row, attachments?: Attachment[]): Comment {
    const id = asString(row.id);
    return {
      id,
      issue_id: asString(row.issue_id),
      author_type: asString(row.author_type, 'user') as Comment['author_type'],
      author_id: asNullableString(row.author_id),
      author_name: asString(row.author_name, 'You'),
      body: asString(row.body),
      created_at: asNumber(row.created_at),
      run_id: asNullableString(row.run_id),
      attachments: attachments ?? this.listCommentAttachments(id),
    };
  }

  private listAttachmentsForIssue(issueId: string): Map<string, Attachment[]> {
    const rows = this.db
      .query(
        `SELECT ca.comment_id AS comment_id, a.* FROM comment_attachments ca
         JOIN attachments a ON a.id = ca.attachment_id
         JOIN comments c ON c.id = ca.comment_id
         WHERE c.issue_id = ? ORDER BY ca.comment_id ASC, ca.position ASC, a.created_at ASC`,
      )
      .all(issueId) as Row[];
    const byComment = new Map<string, Attachment[]>();
    for (const row of rows) {
      const commentId = asString(row.comment_id);
      const list = byComment.get(commentId);
      const attachment = this.attachmentRow(row);
      if (list) list.push(attachment);
      else byComment.set(commentId, [attachment]);
    }
    return byComment;
  }

  listComments(issueId: string): Comment[] {
    const rows = this.db
      .query('SELECT * FROM comments WHERE issue_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(issueId) as Row[];
    const attachments = this.listAttachmentsForIssue(issueId);
    return rows.map((row) => this.commentRow(row, attachments.get(asString(row.id)) ?? []));
  }

  addComment(issueId: string, input: AddCommentInput): Comment {
    return this.db.transaction(() => {
      if (!this.db.query('SELECT id FROM issues WHERE id = ?').get(issueId)) {
        throw new NotFoundError('Task not found');
      }
      const body = (input.body ?? '').trim();
      const attachmentIds = [...new Set((input.attachment_ids ?? []).map((id) => id.trim()).filter(Boolean))];
      if (!body && attachmentIds.length === 0) throw new ValidationError('Comment text or screenshot cannot be empty');
      for (const attachmentId of attachmentIds) {
        if (!this.getAttachment(attachmentId)) throw new ValidationError('Comment screenshot not found or expired');
      }
      const authorType = input.author_type ?? 'user';
      const authorName = (input.author_name ?? (authorType === 'user' ? 'You' : authorType)).trim() || authorType;
      const id = crypto.randomUUID();
      const ts = now();
      this.db
        .query(
          'INSERT INTO comments (id, issue_id, author_type, author_id, author_name, body, created_at, run_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(id, issueId, authorType, input.author_id ?? null, authorName, body, ts, input.run_id ?? null);
      attachmentIds.forEach((attachmentId, index) => {
        this.db
          .query('INSERT INTO comment_attachments (comment_id, attachment_id, position) VALUES (?, ?, ?)')
          .run(id, attachmentId, index);
      });
      this.db.query('UPDATE issues SET updated_at = ? WHERE id = ?').run(ts, issueId);
      return this.commentRow(this.db.query('SELECT * FROM comments WHERE id = ?').get(id) as Row);
    })();
  }

  private requireLatestUserComment(issueId: string, commentId: string): Row {
    if (!this.db.query('SELECT id FROM issues WHERE id = ?').get(issueId)) {
      throw new NotFoundError('Task not found');
    }
    const row = this.db.query('SELECT * FROM comments WHERE id = ? AND issue_id = ?').get(commentId, issueId) as Row | null;
    if (!row) throw new NotFoundError('Comment not found');
    if (asString(row.author_type) !== 'user') {
      throw new ValidationError('Only manual comments can be edited or deleted');
    }
    const latest = this.db
      .query("SELECT id FROM comments WHERE issue_id = ? AND author_type = 'user' ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get(issueId) as Row | null;
    if (!latest || asString(latest.id) !== commentId) {
      throw new ValidationError('Only the latest manual comment can be edited or deleted');
    }
    return row;
  }

  updateComment(issueId: string, commentId: string, body: string): Comment {
    this.requireLatestUserComment(issueId, commentId);
    const nextBody = body.trim();
    if (!nextBody && this.listCommentAttachments(commentId).length === 0) {
      throw new ValidationError('Comment text or screenshot cannot be empty');
    }
    const ts = now();
    this.db.query('UPDATE comments SET body = ? WHERE id = ?').run(nextBody, commentId);
    this.db.query('UPDATE issues SET updated_at = ? WHERE id = ?').run(ts, issueId);
    return this.commentRow(this.db.query('SELECT * FROM comments WHERE id = ?').get(commentId) as Row);
  }

  deleteComment(issueId: string, commentId: string): void {
    this.db.transaction(() => {
      this.requireLatestUserComment(issueId, commentId);
      const attachmentRows = this.db
        .query('SELECT attachment_id AS id FROM comment_attachments WHERE comment_id = ?')
        .all(commentId) as Row[];
      this.db.query('DELETE FROM comment_attachments WHERE comment_id = ?').run(commentId);
      this.db.query('DELETE FROM comments WHERE id = ?').run(commentId);
      this.pruneOrphanAttachments(attachmentRows.map((row) => asString(row.id)));
      this.db.query('UPDATE issues SET updated_at = ? WHERE id = ?').run(now(), issueId);
    })();
  }

  queueComment(issueId: string, commentId: string): void {
    const row = this.db
      .query("SELECT id FROM comments WHERE id = ? AND issue_id = ? AND author_type = 'user'")
      .get(commentId, issueId) as Row | null;
    if (!row) throw new NotFoundError('Comment not found');
    this.db.query('UPDATE comments SET queued_for_run = 1 WHERE id = ?').run(commentId);
  }

  clearQueuedComments(issueId: string): void {
    this.db.query('UPDATE comments SET queued_for_run = 0 WHERE issue_id = ? AND queued_for_run = 1').run(issueId);
  }

  dequeueComment(commentId: string): void {
    this.db.query('UPDATE comments SET queued_for_run = 0 WHERE id = ?').run(commentId);
  }

  nextQueuedComment(issueId: string): Comment | null {
    const row = this.db
      .query(
        "SELECT * FROM comments WHERE issue_id = ? AND queued_for_run = 1 AND author_type = 'user' ORDER BY created_at ASC, rowid ASC LIMIT 1",
      )
      .get(issueId) as Row | null;
    return row ? this.commentRow(row) : null;
  }

  /* ---------------- runs ---------------- */

  private runRow(row: Row): Run {
    return {
      id: asString(row.id),
      issue_id: asString(row.issue_id),
      agent_id: asNullableString(row.agent_id),
      status: asString(row.status, 'queued') as RunStatus,
      prompt: asString(row.prompt),
      output: asString(row.output),
      error: asString(row.error),
      exit_code: asNullableNumber(row.exit_code),
      created_at: asNumber(row.created_at),
      started_at: asNullableNumber(row.started_at),
      finished_at: asNullableNumber(row.finished_at),
    };
  }

  listRuns(issueId: string): Run[] {
    const rows = this.db
      .query('SELECT * FROM runs WHERE issue_id = ? ORDER BY created_at DESC, rowid DESC')
      .all(issueId) as Row[];
    return rows.map((row) => this.runRow(row));
  }

  getRun(id: string): Run | null {
    const row = this.db.query('SELECT * FROM runs WHERE id = ?').get(id) as Row | null;
    return row ? this.runRow(row) : null;
  }

  getActiveRun(issueId: string): Run | null {
    const placeholders = ACTIVE_RUN_STATUSES.map(() => '?').join(', ');
    const row = this.db
      .query(`SELECT * FROM runs WHERE issue_id = ? AND status IN (${placeholders}) ORDER BY created_at DESC, rowid DESC LIMIT 1`)
      .get(issueId, ...ACTIVE_RUN_STATUSES) as Row | null;
    return row ? this.runRow(row) : null;
  }

  setRunSession(runId: string, sessionId: string): void {
    if (!sessionId.trim()) return;
    this.db.query('UPDATE runs SET session_id = ? WHERE id = ?').run(sessionId.trim(), runId);
  }

  getLatestSessionId(issueId: string, agentId: string): string | null {
    const row = this.db
      .query(
        "SELECT session_id FROM runs WHERE issue_id = ? AND agent_id = ? AND session_id IS NOT NULL AND session_id != '' ORDER BY created_at DESC, rowid DESC LIMIT 1",
      )
      .get(issueId, agentId) as Row | null;
    return row ? asNullableString(row.session_id) : null;
  }

  createRun(input: { issue_id: string; agent_id: string; prompt: string }): Run {
    if (!this.getIssue(input.issue_id)) throw new NotFoundError('Task not found');
    if (!this.getAgent(input.agent_id)) throw new NotFoundError('Agent not found');
    const id = crypto.randomUUID();
    const ts = now();
    this.db
      .query('INSERT INTO runs (id, issue_id, agent_id, status, prompt, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, input.issue_id, input.agent_id, 'queued', input.prompt, ts);
    return this.getRun(id)!;
  }

  updateRun(
    id: string,
    patch: Partial<Pick<Run, 'status' | 'output' | 'error' | 'exit_code' | 'started_at' | 'finished_at'>>,
  ): Run {
    const existing = this.getRun(id);
    if (!existing) throw new NotFoundError('Run not found');
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    if (patch.status !== undefined) {
      const nextStatus = this.validateRunStatus(patch.status);
      if (nextStatus !== existing.status) {
        assertRunTransition(existing.status, nextStatus);
        sets.push('status = ?');
        values.push(nextStatus);
      }
    }
    for (const key of ['output', 'error', 'exit_code', 'started_at', 'finished_at'] as const) {
      if (patch[key] !== undefined) {
        sets.push(`${key} = ?`);
        values.push(patch[key] as string | number | null);
      }
    }
    if (!sets.length) return existing;
    values.push(id);
    this.db.query(`UPDATE runs SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getRun(id)!;
  }

  getRunDetail(id: string): RunDetail | null {
    const run = this.getRun(id);
    if (!run) return null;
    return {
      run,
      events: this.listRunEvents(id),
      issue: this.getIssue(run.issue_id),
      agent: run.agent_id ? this.getAgent(run.agent_id) : null,
    };
  }

  /* ---------------- run events ---------------- */

  private eventRow(row: Row): RunEvent {
    return {
      id: asNumber(row.id),
      run_id: asString(row.run_id),
      seq: asNumber(row.seq),
      type: asString(row.type),
      content: asString(row.content),
      created_at: asNumber(row.created_at),
    };
  }

  listRunEvents(runId: string, afterSeq = 0): RunEvent[] {
    const rows = this.db
      .query('SELECT * FROM run_events WHERE run_id = ? AND seq > ? ORDER BY seq ASC')
      .all(runId, afterSeq) as Row[];
    return rows.map((row) => this.eventRow(row));
  }

  updateRunEventContent(eventId: number, content: string): RunEvent {
    this.db.query('UPDATE run_events SET content = ? WHERE id = ?').run(content, eventId);
    return this.eventRow(this.db.query('SELECT * FROM run_events WHERE id = ?').get(eventId) as Row);
  }

  addRunEvent(runId: string, type: string, content: string): RunEvent {
    if (!this.getRun(runId)) throw new NotFoundError('Run not found');
    const ts = now();
    const next = this.db.query('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM run_events WHERE run_id = ?').get(runId) as {
      next: number;
    };
    const result = this.db
      .query('INSERT INTO run_events (run_id, seq, type, content, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(runId, next.next, type, content, ts);
    return this.eventRow(this.db.query('SELECT * FROM run_events WHERE id = ?').get(result.lastInsertRowid) as Row);
  }

  /* ---------------- automations ---------------- */

  private automationRow(row: Row): Automation {
    const projectId = asString(row.project_id);
    const agentId = asNullableString(row.agent_id);
    return {
      id: asString(row.id),
      name: asString(row.name),
      prompt: asString(row.prompt),
      schedule_type: asString(row.schedule_type, 'cron') as AutomationScheduleType,
      schedule_value: asString(row.schedule_value),
      enabled: asNumber(row.enabled) === 1,
      project_id: projectId,
      agent_id: agentId,
      next_run_at: asNullableNumber(row.next_run_at),
      last_run_at: asNullableNumber(row.last_run_at),
      created_at: asNumber(row.created_at),
      updated_at: asNumber(row.updated_at),
      project: this.getProject(projectId),
      agent: agentId ? this.getAgent(agentId) : null,
    };
  }

  private validateAutomationTarget(projectId: string, agentId: string | null): void {
    if (!this.getProject(projectId)) throw new ValidationError('Project not found');
    if (agentId && !this.getAgent(agentId)) throw new ValidationError('Agent not found');
  }

  listAutomations(): Automation[] {
    const rows = this.db
      .query('SELECT * FROM automations ORDER BY created_at ASC, rowid ASC')
      .all() as Row[];
    return rows.map((row) => this.automationRow(row));
  }

  getAutomation(id: string): Automation | null {
    const row = this.db.query('SELECT * FROM automations WHERE id = ?').get(id) as Row | null;
    return row ? this.automationRow(row) : null;
  }

  createAutomation(input: CreateAutomationInput): Automation {
    const name = (input.name ?? '').trim();
    if (!name) throw new ValidationError('Automation name cannot be empty');
    const prompt = (input.prompt ?? '').trim();
    if (!prompt) throw new ValidationError('Automation prompt cannot be empty');
    const schedule = normalizeSchedule(input.schedule_type ?? '', input.schedule_value ?? '');
    const projectId = (input.project_id ?? '').trim() || this.ensureInboxProject().id;
    const agentId = input.agent_id ?? null;
    this.validateAutomationTarget(projectId, agentId);
    const enabled = input.enabled !== false;
    const ts = now();
    const nextRunAt = enabled ? initialNextRun(schedule.type, schedule.value, ts) : null;
    const id = crypto.randomUUID();
    this.db
      .query(
        `INSERT INTO automations (id, name, prompt, schedule_type, schedule_value, enabled, project_id, agent_id, next_run_at, last_run_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, name, prompt, schedule.type, schedule.value, enabled ? 1 : 0, projectId, agentId, nextRunAt, null, ts, ts);
    return this.getAutomation(id)!;
  }

  updateAutomation(id: string, patch: UpdateAutomationInput): Automation {
    const existing = this.getAutomation(id);
    if (!existing) throw new NotFoundError('Automation not found');
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new ValidationError('Automation name cannot be empty');
      sets.push('name = ?');
      values.push(name);
    }
    if (patch.prompt !== undefined) {
      const prompt = patch.prompt.trim();
      if (!prompt) throw new ValidationError('Automation prompt cannot be empty');
      sets.push('prompt = ?');
      values.push(prompt);
    }
    if (patch.project_id !== undefined) {
      const projectId = patch.project_id.trim();
      if (!this.getProject(projectId)) throw new ValidationError('Project not found');
      sets.push('project_id = ?');
      values.push(projectId);
    }
    if (patch.agent_id !== undefined) {
      if (patch.agent_id && !this.getAgent(patch.agent_id)) throw new ValidationError('Agent not found');
      sets.push('agent_id = ?');
      values.push(patch.agent_id);
    }
    let nextType = existing.schedule_type;
    let nextValue = existing.schedule_value;
    let scheduleChanged = false;
    if (patch.schedule_type !== undefined || patch.schedule_value !== undefined) {
      const schedule = normalizeSchedule(
        patch.schedule_type ?? existing.schedule_type,
        patch.schedule_value ?? existing.schedule_value,
      );
      nextType = schedule.type;
      nextValue = schedule.value;
      scheduleChanged = nextType !== existing.schedule_type || nextValue !== existing.schedule_value;
      sets.push('schedule_type = ?', 'schedule_value = ?');
      values.push(nextType, nextValue);
    }
    let nextEnabled = existing.enabled;
    if (patch.enabled !== undefined) {
      nextEnabled = patch.enabled;
      sets.push('enabled = ?');
      values.push(nextEnabled ? 1 : 0);
    }
    const ts = now();
    if (!nextEnabled) {
      sets.push('next_run_at = ?');
      values.push(null);
    } else if (scheduleChanged || !existing.enabled || existing.next_run_at === null) {
      const next = initialNextRun(nextType, nextValue, ts);
      sets.push('next_run_at = ?');
      values.push(next);
    }
    if (!sets.length) return existing;
    sets.push('updated_at = ?');
    values.push(ts, id);
    this.db.query(`UPDATE automations SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getAutomation(id)!;
  }

  deleteAutomation(id: string): boolean {
    return this.db.transaction(() => {
      this.db.query('UPDATE issues SET automation_id = NULL WHERE automation_id = ?').run(id);
      const result = this.db.query('DELETE FROM automations WHERE id = ?').run(id);
      return result.changes > 0;
    })();
  }

  listDueAutomations(nowMs: number): Automation[] {
    const rows = this.db
      .query('SELECT * FROM automations WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at ASC')
      .all(nowMs) as Row[];
    return rows.map((row) => this.automationRow(row));
  }

  recordAutomationRun(
    id: string,
    patch: { last_run_at?: number; next_run_at?: number | null; enabled?: boolean },
  ): Automation {
    const existing = this.getAutomation(id);
    if (!existing) throw new NotFoundError('Automation not found');
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    if (patch.last_run_at !== undefined) {
      sets.push('last_run_at = ?');
      values.push(patch.last_run_at);
    }
    if (patch.next_run_at !== undefined) {
      sets.push('next_run_at = ?');
      values.push(patch.next_run_at);
    }
    if (patch.enabled !== undefined) {
      sets.push('enabled = ?');
      values.push(patch.enabled ? 1 : 0);
    }
    if (!sets.length) return existing;
    sets.push('updated_at = ?');
    values.push(now(), id);
    this.db.query(`UPDATE automations SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getAutomation(id)!;
  }

  advanceAutomationAfterRun(automation: Automation, nowMs: number): Automation {
    const nextRunAt = advanceNextRun(automation.schedule_type, automation.schedule_value, nowMs);
    return this.recordAutomationRun(automation.id, {
      last_run_at: nowMs,
      next_run_at: nextRunAt,
      enabled: automation.schedule_type === 'once' ? false : automation.enabled,
    });
  }

  /* ---------------- assistant ---------------- */

  getAssistantSettings(): AssistantSettings {
    const row = this.db.query("SELECT * FROM assistant_settings WHERE id = 'default'").get() as Row | null;
    if (!row) {
      const ts = now();
      this.db
        .query("INSERT INTO assistant_settings (id, soul, memory, agent_id, model, updated_at) VALUES ('default', ?, '', NULL, '', ?)")
        .run(DEFAULT_ASSISTANT_SOUL, ts);
      return { soul: DEFAULT_ASSISTANT_SOUL, memory: '', agent_id: null, model: '', updated_at: ts };
    }
    return {
      soul: asString(row.soul),
      memory: asString(row.memory),
      agent_id: asNullableString(row.agent_id),
      model: asString(row.model),
      updated_at: asNumber(row.updated_at),
    };
  }

  updateAssistantSettings(patch: UpdateAssistantSettingsInput): AssistantSettings {
    const existing = this.getAssistantSettings();
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    if (patch.soul !== undefined) {
      sets.push('soul = ?');
      values.push(patch.soul);
    }
    if (patch.memory !== undefined) {
      sets.push('memory = ?');
      values.push(patch.memory);
    }
    if (patch.agent_id !== undefined) {
      if (patch.agent_id && !this.getAgent(patch.agent_id)) throw new ValidationError('Agent not found');
      sets.push('agent_id = ?');
      values.push(patch.agent_id);
    }
    if (patch.model !== undefined) {
      sets.push('model = ?');
      values.push(patch.model.trim());
    }
    if (!sets.length) return existing;
    sets.push('updated_at = ?');
    values.push(now());
    this.db.query(`UPDATE assistant_settings SET ${sets.join(', ')} WHERE id = 'default'`).run(...values);
    return this.getAssistantSettings();
  }

  resolveAssistantAgent(): Agent | null {
    const settings = this.getAssistantSettings();
    if (settings.agent_id) {
      const agent = this.getAgent(settings.agent_id);
      if (agent) return agent;
    }
    return this.getDefaultAgent();
  }

  private conversationRow(row: Row): AssistantConversation {
    return {
      id: asString(row.id),
      title: asString(row.title, 'New chat'),
      created_at: asNumber(row.created_at),
      updated_at: asNumber(row.updated_at),
    };
  }

  private assistantMessageRow(row: Row): AssistantMessage {
    return {
      id: asString(row.id),
      conversation_id: asString(row.conversation_id),
      role: asString(row.role, 'assistant') as AssistantMessage['role'],
      content: asString(row.content),
      status: asString(row.status, 'done') as AssistantMessage['status'],
      created_at: asNumber(row.created_at),
      updated_at: asNumber(row.updated_at),
    };
  }

  listAssistantConversations(): AssistantConversation[] {
    const rows = this.db
      .query('SELECT * FROM assistant_conversations ORDER BY updated_at DESC, rowid DESC')
      .all() as Row[];
    return rows.map((row) => this.conversationRow(row));
  }

  createAssistantConversation(title = 'New chat'): AssistantConversation {
    const id = crypto.randomUUID();
    const ts = now();
    const clean = title.trim() || 'New chat';
    this.db
      .query('INSERT INTO assistant_conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(id, clean, ts, ts);
    return this.conversationRow(
      this.db.query('SELECT * FROM assistant_conversations WHERE id = ?').get(id) as Row,
    );
  }

  getAssistantConversation(id: string): AssistantConversationDetail | null {
    const row = this.db.query('SELECT * FROM assistant_conversations WHERE id = ?').get(id) as Row | null;
    if (!row) return null;
    const messages = this.db
      .query('SELECT * FROM assistant_messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(id) as Row[];
    return {
      ...this.conversationRow(row),
      messages: messages.map((message) => this.assistantMessageRow(message)),
    };
  }

  getAssistantConversationSession(id: string): string | null {
    const row = this.db.query('SELECT session_id FROM assistant_conversations WHERE id = ?').get(id) as Row | null;
    return row ? asNullableString(row.session_id) : null;
  }

  setAssistantConversationSession(id: string, sessionId: string): void {
    if (!sessionId.trim()) return;
    this.db.query('UPDATE assistant_conversations SET session_id = ? WHERE id = ?').run(sessionId.trim(), id);
  }

  updateAssistantConversationTitle(id: string, title: string): void {
    const clean = title.trim();
    if (!clean) return;
    this.db.query('UPDATE assistant_conversations SET title = ? WHERE id = ?').run(clean.slice(0, 120), id);
  }

  /** Remove the given user message and everything after it, and detach the provider-native session. */
  rewindAssistantConversation(conversationId: string, messageId: string): boolean {
    const target = this.db
      .query('SELECT rowid AS rid, role FROM assistant_messages WHERE id = ? AND conversation_id = ?')
      .get(messageId, conversationId) as { rid: number; role: string } | null;
    if (!target || target.role !== 'user') return false;
    const ts = now();
    this.db.transaction(() => {
      this.db
        .query('DELETE FROM assistant_messages WHERE conversation_id = ? AND rowid >= ?')
        .run(conversationId, target.rid);
      this.db
        .query('UPDATE assistant_conversations SET session_id = NULL, updated_at = ? WHERE id = ?')
        .run(ts, conversationId);
    })();
    return true;
  }

  /** Clear the conversation context: drop all messages and detach the provider-native session. */
  clearAssistantConversation(conversationId: string): boolean {
    if (!this.db.query('SELECT id FROM assistant_conversations WHERE id = ?').get(conversationId)) return false;
    const ts = now();
    this.db.transaction(() => {
      this.db.query('DELETE FROM assistant_messages WHERE conversation_id = ?').run(conversationId);
      this.db
        .query('UPDATE assistant_conversations SET session_id = NULL, updated_at = ? WHERE id = ?')
        .run(ts, conversationId);
    })();
    return true;
  }

  deleteAssistantConversation(id: string): boolean {
    const result = this.db.query('DELETE FROM assistant_conversations WHERE id = ?').run(id);
    return result.changes > 0;
  }

  addAssistantMessage(
    conversationId: string,
    input: { role: AssistantMessage['role']; content?: string; status?: AssistantMessage['status'] },
  ): AssistantMessage {
    if (!this.db.query('SELECT id FROM assistant_conversations WHERE id = ?').get(conversationId)) {
      throw new NotFoundError('Conversation not found');
    }
    const id = crypto.randomUUID();
    const ts = now();
    const status = input.status ?? 'done';
    this.db
      .query(
        'INSERT INTO assistant_messages (id, conversation_id, role, content, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(id, conversationId, input.role, input.content ?? '', status, ts, ts);
    this.db.query('UPDATE assistant_conversations SET updated_at = ? WHERE id = ?').run(ts, conversationId);
    return this.assistantMessageRow(
      this.db.query('SELECT * FROM assistant_messages WHERE id = ?').get(id) as Row,
    );
  }

  updateAssistantMessage(
    id: string,
    patch: { content?: string; status?: AssistantMessage['status'] },
  ): AssistantMessage {
    const existing = this.db.query('SELECT * FROM assistant_messages WHERE id = ?').get(id) as Row | null;
    if (!existing) throw new NotFoundError('Message not found');
    const sets: string[] = [];
    const values: (string | number)[] = [];
    if (patch.content !== undefined) {
      sets.push('content = ?');
      values.push(patch.content);
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      values.push(patch.status);
    }
    if (!sets.length) return this.assistantMessageRow(existing);
    sets.push('updated_at = ?');
    const ts = now();
    values.push(ts, id);
    this.db.query(`UPDATE assistant_messages SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    this.db
      .query('UPDATE assistant_conversations SET updated_at = ? WHERE id = ?')
      .run(ts, asString(existing.conversation_id));
    return this.assistantMessageRow(
      this.db.query('SELECT * FROM assistant_messages WHERE id = ?').get(id) as Row,
    );
  }

  /** Mark stale streaming Assistant replies after a restart as interrupted. */
  recoverInterruptedAssistantMessages(): number {
    const rows = this.db
      .query("SELECT id, content FROM assistant_messages WHERE status = 'streaming'")
      .all() as Row[];
    if (!rows.length) return 0;
    const ts = now();
    for (const row of rows) {
      const content = asString(row.content).trim();
      const next = content
        ? `${content}\n\n(Interrupted when the app closed.)`
        : 'Interrupted when the app closed.';
      this.db
        .query("UPDATE assistant_messages SET content = ?, status = 'error', updated_at = ? WHERE id = ?")
        .run(next, ts, asString(row.id));
    }
    return rows.length;
  }

  /** Fail any streaming Assistant replies for a conversation that has no active turn in memory. */
  failStreamingAssistantMessages(conversationId: string, content: string): AssistantMessage[] {
    const rows = this.db
      .query("SELECT id FROM assistant_messages WHERE conversation_id = ? AND status = 'streaming' ORDER BY created_at ASC, rowid ASC")
      .all(conversationId) as Row[];
    if (!rows.length) return [];
    const ids = rows.map((row) => asString(row.id));
    const ts = now();
    this.db.transaction(() => {
      this.db
        .query("UPDATE assistant_messages SET content = ?, status = 'error', updated_at = ? WHERE conversation_id = ? AND status = 'streaming'")
        .run(content, ts, conversationId);
      this.db.query('UPDATE assistant_conversations SET updated_at = ? WHERE id = ?').run(ts, conversationId);
    })();
    return ids.map((id) =>
      this.assistantMessageRow(this.db.query('SELECT * FROM assistant_messages WHERE id = ?').get(id) as Row),
    );
  }

  /* ---------------- recovery ---------------- */

  recoverStaleRuns(): Run[] {
    const placeholders = ACTIVE_RUN_STATUSES.map(() => '?').join(', ');
    const rows = this.db
      .query(`SELECT * FROM runs WHERE status IN (${placeholders}) ORDER BY created_at ASC`)
      .all(...ACTIVE_RUN_STATUSES) as Row[];
    const recovered: Run[] = [];
    for (const row of rows) {
      const run = this.runRow(row);
      const ts = now();
      this.updateRun(run.id, {
        status: 'failed',
        error: 'Daemon restarted; the run was interrupted',
        finished_at: ts,
      });
      this.addRunEvent(run.id, 'error', 'Daemon restarted; the run was interrupted');
      const issue = this.getIssue(run.issue_id);
      if (issue && issue.status === 'in_progress') {
        this.updateIssue(issue.id, { status: 'todo' }, 'recovery');
        this.clearQueuedComments(issue.id);
        this.addComment(issue.id, {
          author_type: 'system',
          author_name: 'Litecode',
          body: 'The previous run was interrupted by a daemon restart; the task returned to To Do and can be run again.',
          run_id: run.id,
        });
      }
      recovered.push(this.getRun(run.id)!);
    }
    return recovered;
  }
}
