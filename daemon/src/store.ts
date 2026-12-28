import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  ACTIVE_RUN_STATUSES,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  PROVIDER_IDS,
  type Agent,
  type Comment,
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
} from './types';

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

type Row = Record<string, unknown>;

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
}

export interface UpdateProjectInput {
  name?: string;
  key?: string;
  description?: string;
  repo_path?: string;
}

export interface CreateAgentInput {
  name: string;
  provider: string;
  model?: string;
  command?: string;
  args?: string[];
  description?: string;
  auto_approve?: boolean;
}

export interface UpdateAgentInput {
  name?: string;
  provider?: string;
  model?: string;
  command?: string;
  args?: string[];
  description?: string;
  auto_approve?: boolean;
}

export interface CreateIssueInput {
  project_id: string;
  title: string;
  description?: string;
  status?: string;
  priority?: string;
  assignee_agent_id?: string | null;
}

export interface UpdateIssueInput {
  project_id?: string;
  title?: string;
  description?: string;
  status?: string;
  priority?: string;
  assignee_agent_id?: string | null;
}

export interface IssueFilter {
  project_id?: string;
  status?: string;
  assignee_agent_id?: string;
}

export interface AddCommentInput {
  author_type?: 'user' | 'agent' | 'system';
  author_id?: string | null;
  author_name?: string;
  body: string;
}

const ISSUE_SELECT = `
  SELECT i.*, p.key AS project_key, p.name AS project_name
  FROM issues i JOIN projects p ON p.id = i.project_id
`;

export class Store {
  private db: Database;

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new Database(file, { create: true });
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (file !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL;');
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        key TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        repo_path TEXT NOT NULL DEFAULT '',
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
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS issues (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        number INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'backlog',
        priority TEXT NOT NULL DEFAULT 'medium',
        assignee_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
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
        created_at INTEGER NOT NULL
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
      CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(project_id);
      CREATE INDEX IF NOT EXISTS idx_issues_status ON issues(status);
      CREATE INDEX IF NOT EXISTS idx_comments_issue ON comments(issue_id);
      CREATE INDEX IF NOT EXISTS idx_runs_issue ON runs(issue_id);
      CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, seq);
    `);
  }

  /* ---------------- projects ---------------- */

  private projectRow(row: Row): Project {
    return {
      id: asString(row.id),
      name: asString(row.name),
      key: asString(row.key),
      description: asString(row.description),
      repo_path: asString(row.repo_path),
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
      throw new ValidationError('项目标识需为 2-6 位大写字母或数字，且以字母开头');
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
    throw new ValidationError('无法生成唯一项目标识');
  }

  private keyTaken(key: string, excludeId?: string): boolean {
    const row = excludeId
      ? this.db.query('SELECT id FROM projects WHERE key = ? AND id != ?').get(key, excludeId)
      : this.db.query('SELECT id FROM projects WHERE key = ?').get(key);
    return Boolean(row);
  }

  listProjects(): Project[] {
    const rows = this.db.query(`${this.projectSelect()} ORDER BY p.created_at ASC, p.rowid ASC`).all() as Row[];
    return rows.map((row) => this.projectRow(row));
  }

  getProject(id: string): Project | null {
    const row = this.db.query(this.projectSelect('WHERE p.id = ?')).get(id) as Row | null;
    return row ? this.projectRow(row) : null;
  }

  createProject(input: CreateProjectInput): Project {
    const name = (input.name ?? '').trim();
    if (!name) throw new ValidationError('项目名称不能为空');
    const key = input.key ? this.validateKey(input.key) : this.uniqueKey(name);
    if (this.keyTaken(key)) throw new ValidationError(`项目标识 ${key} 已存在`);
    const id = crypto.randomUUID();
    const ts = now();
    this.db
      .query('INSERT INTO projects (id, name, key, description, repo_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, name, key, (input.description ?? '').trim(), (input.repo_path ?? '').trim(), ts, ts);
    return this.getProject(id)!;
  }

  updateProject(id: string, patch: UpdateProjectInput): Project {
    const existing = this.getProject(id);
    if (!existing) throw new NotFoundError('项目不存在');
    const sets: string[] = [];
    const values: (string | number)[] = [];
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new ValidationError('项目名称不能为空');
      sets.push('name = ?');
      values.push(name);
    }
    if (patch.key !== undefined) {
      const key = this.validateKey(patch.key);
      if (this.keyTaken(key, id)) throw new ValidationError(`项目标识 ${key} 已存在`);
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
    if (!sets.length) return existing;
    sets.push('updated_at = ?');
    values.push(now(), id);
    this.db.query(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getProject(id)!;
  }

  deleteProject(id: string): boolean {
    const result = this.db.query('DELETE FROM projects WHERE id = ?').run(id);
    return result.changes > 0;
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
      created_at: asNumber(row.created_at),
      updated_at: asNumber(row.updated_at),
      status: currentIssue ? 'working' : 'idle',
      current_issue_id: currentIssue,
    };
  }

  private agentSelect(where = ''): string {
    return `
      SELECT a.*,
        (SELECT r.issue_id FROM runs r WHERE r.agent_id = a.id AND r.status IN ('queued', 'running')
         ORDER BY r.created_at DESC LIMIT 1) AS current_issue_id
      FROM agents a ${where}
    `;
  }

  private validateAgentFields(input: CreateAgentInput | UpdateAgentInput, partial: boolean): void {
    if (!partial || input.name !== undefined) {
      if (!(input.name ?? '').trim()) throw new ValidationError('Agent 名称不能为空');
    }
    if (!partial || input.provider !== undefined) {
      const provider = (input.provider ?? '').trim();
      if (!(PROVIDER_IDS as readonly string[]).includes(provider)) {
        throw new ValidationError(`不支持的 Provider: ${provider || '(空)'}`);
      }
      if (provider === 'custom' && partial && input.command !== undefined && !input.command.trim()) {
        throw new ValidationError('自定义 Provider 需要填写命令');
      }
    }
    if (input.args !== undefined && (!Array.isArray(input.args) || input.args.some((x) => typeof x !== 'string'))) {
      throw new ValidationError('Agent 参数必须是字符串数组');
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
    if (provider === 'custom' && !command) throw new ValidationError('自定义 Provider 需要填写命令');
    const id = crypto.randomUUID();
    const ts = now();
    this.db
      .query(
        `INSERT INTO agents (id, name, provider, model, command, args, description, auto_approve, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        ts,
        ts,
      );
    return this.getAgent(id)!;
  }

  updateAgent(id: string, patch: UpdateAgentInput): Agent {
    const existing = this.getAgent(id);
    if (!existing) throw new NotFoundError('Agent 不存在');
    this.validateAgentFields(patch, true);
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
    if (!sets.length) return existing;
    const nextProvider = (patch.provider ?? existing.provider) as ProviderId;
    const nextCommand = (patch.command ?? existing.command).trim();
    if (nextProvider === 'custom' && !nextCommand) throw new ValidationError('自定义 Provider 需要填写命令');
    sets.push('updated_at = ?');
    values.push(now(), id);
    this.db.query(`UPDATE agents SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getAgent(id)!;
  }

  deleteAgent(id: string): boolean {
    const result = this.db.query('DELETE FROM agents WHERE id = ?').run(id);
    return result.changes > 0;
  }

  /* ---------------- issues ---------------- */

  private validateIssueStatus(status: string): IssueStatus {
    if (!(ISSUE_STATUSES as readonly string[]).includes(status)) {
      throw new ValidationError(`无效的 Issue 状态: ${status}`);
    }
    return status as IssueStatus;
  }

  private validateIssuePriority(priority: string): IssuePriority {
    if (!(ISSUE_PRIORITIES as readonly string[]).includes(priority)) {
      throw new ValidationError(`无效的优先级: ${priority}`);
    }
    return priority as IssuePriority;
  }

  private nextIssueNumber(projectId: string): number {
    const row = this.db.query('SELECT COALESCE(MAX(number), 0) + 1 AS next FROM issues WHERE project_id = ?').get(projectId) as {
      next: number;
    };
    return row.next;
  }

  private hydrateIssue(row: Row): Issue {
    const id = asString(row.id);
    const projectId = asString(row.project_id);
    const project = this.getProject(projectId);
    const assigneeId = asNullableString(row.assignee_agent_id);
    const assignee = assigneeId ? this.getAgent(assigneeId) : null;
    const number = asNumber(row.number);
    return {
      id,
      project_id: projectId,
      number,
      identifier: `${project?.key ?? asString(row.project_key, 'ISS')}-${number}`,
      title: asString(row.title),
      description: asString(row.description),
      status: asString(row.status, 'backlog') as IssueStatus,
      priority: asString(row.priority, 'medium') as IssuePriority,
      assignee_agent_id: assigneeId,
      created_at: asNumber(row.created_at),
      updated_at: asNumber(row.updated_at),
      project: project ?? undefined,
      assignee,
      active_run: this.getActiveRun(id),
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
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db.query(`${ISSUE_SELECT} ${clause} ORDER BY i.updated_at DESC, i.rowid DESC`).all(...params) as Row[];
    return rows.map((row) => this.hydrateIssue(row));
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
    if (!title) throw new ValidationError('Issue 标题不能为空');
    const project = this.getProject(input.project_id);
    if (!project) throw new ValidationError('项目不存在');
    const status = input.status ? this.validateIssueStatus(input.status) : 'backlog';
    const priority = input.priority ? this.validateIssuePriority(input.priority) : 'medium';
    const assigneeId = input.assignee_agent_id ?? null;
    if (assigneeId && !this.getAgent(assigneeId)) throw new ValidationError('Agent 不存在');
    const id = crypto.randomUUID();
    const ts = now();
    const number = this.nextIssueNumber(project.id);
    this.db
      .query(
        `INSERT INTO issues (id, project_id, number, title, description, status, priority, assignee_agent_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, project.id, number, title, (input.description ?? '').trim(), status, priority, assigneeId, ts, ts);
    return this.hydrateIssue(this.db.query(`${ISSUE_SELECT} WHERE i.id = ?`).get(id) as Row);
  }

  updateIssue(id: string, patch: UpdateIssueInput): Issue {
    const existing = this.getIssue(id);
    if (!existing) throw new NotFoundError('Issue 不存在');
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    let nextProjectId = existing.project_id;
    if (patch.project_id !== undefined && patch.project_id !== existing.project_id) {
      const target = this.getProject(patch.project_id);
      if (!target) throw new ValidationError('项目不存在');
      nextProjectId = target.id;
      sets.push('project_id = ?', 'number = ?');
      values.push(target.id, this.nextIssueNumber(target.id));
    }
    if (patch.title !== undefined) {
      const title = patch.title.trim();
      if (!title) throw new ValidationError('Issue 标题不能为空');
      sets.push('title = ?');
      values.push(title);
    }
    if (patch.description !== undefined) {
      sets.push('description = ?');
      values.push(patch.description.trim());
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      values.push(this.validateIssueStatus(patch.status));
    }
    if (patch.priority !== undefined) {
      sets.push('priority = ?');
      values.push(this.validateIssuePriority(patch.priority));
    }
    if (patch.assignee_agent_id !== undefined) {
      if (patch.assignee_agent_id && !this.getAgent(patch.assignee_agent_id)) {
        throw new ValidationError('Agent 不存在');
      }
      sets.push('assignee_agent_id = ?');
      values.push(patch.assignee_agent_id);
    }
    if (!sets.length) return existing;
    sets.push('updated_at = ?');
    values.push(now(), id);
    this.db.query(`UPDATE issues SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getIssue(id)!;
  }

  deleteIssue(id: string): boolean {
    const result = this.db.query('DELETE FROM issues WHERE id = ?').run(id);
    return result.changes > 0;
  }

  /* ---------------- comments ---------------- */

  private commentRow(row: Row): Comment {
    return {
      id: asString(row.id),
      issue_id: asString(row.issue_id),
      author_type: asString(row.author_type, 'user') as Comment['author_type'],
      author_id: asNullableString(row.author_id),
      author_name: asString(row.author_name, 'You'),
      body: asString(row.body),
      created_at: asNumber(row.created_at),
    };
  }

  listComments(issueId: string): Comment[] {
    const rows = this.db
      .query('SELECT * FROM comments WHERE issue_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(issueId) as Row[];
    return rows.map((row) => this.commentRow(row));
  }

  addComment(issueId: string, input: AddCommentInput): Comment {
    if (!this.db.query('SELECT id FROM issues WHERE id = ?').get(issueId)) {
      throw new NotFoundError('Issue 不存在');
    }
    const body = (input.body ?? '').trim();
    if (!body) throw new ValidationError('评论内容不能为空');
    const authorType = input.author_type ?? 'user';
    const authorName = (input.author_name ?? (authorType === 'user' ? 'You' : authorType)).trim() || authorType;
    const id = crypto.randomUUID();
    const ts = now();
    this.db
      .query('INSERT INTO comments (id, issue_id, author_type, author_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, issueId, authorType, input.author_id ?? null, authorName, body, ts);
    this.db.query('UPDATE issues SET updated_at = ? WHERE id = ?').run(ts, issueId);
    return this.commentRow(this.db.query('SELECT * FROM comments WHERE id = ?').get(id) as Row);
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

  createRun(input: { issue_id: string; agent_id: string; prompt: string }): Run {
    if (!this.getIssue(input.issue_id)) throw new NotFoundError('Issue 不存在');
    if (!this.getAgent(input.agent_id)) throw new NotFoundError('Agent 不存在');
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
    if (!existing) throw new NotFoundError('Run 不存在');
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    for (const key of ['status', 'output', 'error', 'exit_code', 'started_at', 'finished_at'] as const) {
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

  addRunEvent(runId: string, type: string, content: string): RunEvent {
    if (!this.getRun(runId)) throw new NotFoundError('Run 不存在');
    const ts = now();
    const next = this.db.query('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM run_events WHERE run_id = ?').get(runId) as {
      next: number;
    };
    const result = this.db
      .query('INSERT INTO run_events (run_id, seq, type, content, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(runId, next.next, type, content, ts);
    return this.eventRow(this.db.query('SELECT * FROM run_events WHERE id = ?').get(result.lastInsertRowid) as Row);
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
        error: 'daemon 重启，运行已中断',
        finished_at: ts,
      });
      this.addRunEvent(run.id, 'error', 'daemon 重启，运行已中断');
      const issue = this.getIssue(run.issue_id);
      if (issue && issue.status === 'in_progress') {
        this.updateIssue(issue.id, { status: 'todo' });
        this.addComment(issue.id, {
          author_type: 'system',
          author_name: 'Litecode',
          body: '上一次运行因 daemon 重启中断，Issue 已退回待办，可重新运行。',
        });
      }
      recovered.push(this.getRun(run.id)!);
    }
    return recovered;
  }
}
