import { beforeEach, describe, expect, test } from 'bun:test';
import { Store } from '../src/store';

let store: Store;

beforeEach(() => {
  store = new Store(':memory:');
});

describe('projects', () => {
  test('creates a project with a derived key and counts', () => {
    const project = store.createProject({ name: 'Lite Code', description: 'desk' });
    expect(project.key).toBe('LITE');
    expect(project.name).toBe('Lite Code');
    const other = store.createProject({ name: 'Lite Tools' });
    expect(other.key).toBe('LITE2');
    expect(store.listProjects().map((p) => p.key).sort()).toEqual(['LITE', 'LITE2']);
  });

  test('updates and deletes a project', () => {
    const project = store.createProject({ name: 'Alpha', key: 'ALP' });
    const updated = store.updateProject(project.id, { name: 'Alpha Two', repo_path: '/tmp/alpha' });
    expect(updated.name).toBe('Alpha Two');
    expect(updated.repo_path).toBe('/tmp/alpha');
    expect(store.deleteProject(project.id)).toBe(true);
    expect(store.getProject(project.id)).toBeNull();
  });

  test('rejects invalid project input', () => {
    expect(() => store.createProject({ name: '   ' })).toThrow(/项目名称/);
    expect(() => store.createProject({ name: 'A', key: 'bad key' })).toThrow(/项目标识/);
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    expect(() => store.createProject({ name: 'Beta', key: 'ALP' })).toThrow(/已存在/);
  });
});

describe('agents', () => {
  test('creates, updates and round-trips args', () => {
    const agent = store.createAgent({
      name: 'Builder',
      provider: 'claude',
      model: 'sonnet',
      args: ['--max-turns', '8'],
      description: 'writes code',
      auto_approve: true,
    });
    expect(agent.args).toEqual(['--max-turns', '8']);
    expect(agent.auto_approve).toBe(true);
    expect(agent.status).toBe('idle');

    const updated = store.updateAgent(agent.id, { name: 'Builder 2', auto_approve: false });
    expect(updated.name).toBe('Builder 2');
    expect(updated.auto_approve).toBe(false);
    expect(store.listAgents()).toHaveLength(1);
    expect(store.deleteAgent(agent.id)).toBe(true);
    expect(store.listAgents()).toHaveLength(0);
  });

  test('rejects empty name and unknown provider', () => {
    expect(() => store.createAgent({ name: '', provider: 'claude' })).toThrow(/Agent 名称/);
    expect(() => store.createAgent({ name: 'X', provider: 'nope' })).toThrow(/Provider/);
  });
});

describe('issues', () => {
  test('numbers issues per project and exposes identifier', () => {
    const p = store.createProject({ name: 'Lite Code', key: 'LITE' });
    const a = store.createIssue({ project_id: p.id, title: 'First' });
    const b = store.createIssue({ project_id: p.id, title: 'Second' });
    expect(a.number).toBe(1);
    expect(a.identifier).toBe('LITE-1');
    expect(b.identifier).toBe('LITE-2');
    expect(a.status).toBe('backlog');
    expect(a.priority).toBe('medium');
  });

  test('validates issue relations and fields', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    expect(() => store.createIssue({ project_id: 'missing', title: 'x' })).toThrow(/项目不存在/);
    expect(() => store.createIssue({ project_id: p.id, title: '  ' })).toThrow(/标题/);
    expect(() => store.createIssue({ project_id: p.id, title: 'x', status: 'weird' as never })).toThrow(/状态/);
    expect(() => store.createIssue({ project_id: p.id, title: 'x', priority: 'weird' as never })).toThrow(/优先级/);
    expect(() => store.createIssue({ project_id: p.id, title: 'x', assignee_agent_id: 'missing' })).toThrow(/Agent 不存在/);
  });

  test('filters issues and hydrates project, assignee and active run', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'demo' });
    const issue = store.createIssue({ project_id: p.id, title: 'Build it', assignee_agent_id: agent.id, status: 'todo' });
    store.createIssue({ project_id: p.id, title: 'Later' });

    expect(store.listIssues({ project_id: p.id })).toHaveLength(2);
    expect(store.listIssues({ status: 'todo' })).toHaveLength(1);
    expect(store.listIssues({ project_id: p.id, status: 'backlog' })).toHaveLength(1);

    const run = store.createRun({ issue_id: issue.id, agent_id: agent.id, prompt: 'do it' });
    store.updateRun(run.id, { status: 'running', started_at: 123 });
    const detail = store.getIssue(issue.id)!;
    expect(detail.project.key).toBe('ALP');
    expect(detail.assignee?.id).toBe(agent.id);
    expect(detail.active_run?.id).toBe(run.id);
    expect(detail.runs).toHaveLength(1);
    expect(store.getAgent(agent.id)!.status).toBe('working');
    expect(store.getAgent(agent.id)!.current_issue_id).toBe(issue.id);
  });

  test('updates issue and renumbers when moving projects', () => {
    const a = store.createProject({ name: 'Alpha', key: 'ALP' });
    const b = store.createProject({ name: 'Beta', key: 'BET' });
    store.createIssue({ project_id: b.id, title: 'existing' });
    const issue = store.createIssue({ project_id: a.id, title: 'Move me' });
    const updated = store.updateIssue(issue.id, { project_id: b.id, status: 'in_review', priority: 'high' });
    expect(updated.project_id).toBe(b.id);
    expect(updated.number).toBe(2);
    expect(updated.identifier).toBe('BET-2');
    expect(updated.status).toBe('in_review');
    expect(updated.priority).toBe('high');
  });

  test('adds comments and lists them in chronological order', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const issue = store.createIssue({ project_id: p.id, title: 'Discuss' });
    const c1 = store.addComment(issue.id, { body: 'hello' });
    const c2 = store.addComment(issue.id, { author_type: 'agent', author_id: 'a1', author_name: 'Builder', body: 'done' });
    expect(c1.author_type).toBe('user');
    expect(c1.author_name).toBe('You');
    expect(c2.author_type).toBe('agent');
    expect(store.getIssue(issue.id)!.comments.map((c) => c.body)).toEqual(['hello', 'done']);
    expect(() => store.addComment(issue.id, { body: '   ' })).toThrow(/评论/);
  });

  test('deleting a project cascades issues, comments, runs and events', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'demo' });
    const issue = store.createIssue({ project_id: p.id, title: 'Doomed', assignee_agent_id: agent.id });
    store.addComment(issue.id, { body: 'comment' });
    const run = store.createRun({ issue_id: issue.id, agent_id: agent.id, prompt: 'p' });
    store.addRunEvent(run.id, 'status', 'starting');
    store.deleteProject(p.id);
    expect(store.getIssue(issue.id)).toBeNull();
    expect(store.getRun(run.id)).toBeNull();
    expect(store.listRunEvents(run.id)).toHaveLength(0);
  });

  test('deleting an agent clears issue assignment', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'demo' });
    const issue = store.createIssue({ project_id: p.id, title: 'Work', assignee_agent_id: agent.id });
    store.deleteAgent(agent.id);
    expect(store.getIssue(issue.id)!.assignee_agent_id).toBeNull();
    expect(store.getIssue(issue.id)!.assignee).toBeNull();
  });
});

describe('runs and recovery', () => {
  test('appends run events with monotonic sequence numbers', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'demo' });
    const issue = store.createIssue({ project_id: p.id, title: 'Work' });
    const run = store.createRun({ issue_id: issue.id, agent_id: agent.id, prompt: 'p' });
    const e1 = store.addRunEvent(run.id, 'status', 'one');
    const e2 = store.addRunEvent(run.id, 'text', 'two');
    const e3 = store.addRunEvent(run.id, 'text', 'three');
    expect([e1.seq, e2.seq, e3.seq]).toEqual([1, 2, 3]);
    expect(store.listRunEvents(run.id, 1).map((e) => e.content)).toEqual(['two', 'three']);
    expect(() => store.addRunEvent('missing', 'log', 'x')).toThrow(/Run 不存在/);
  });

  test('recovers stale queued/running runs as failed', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'demo' });
    const issue = store.createIssue({ project_id: p.id, title: 'Interrupted', status: 'in_progress', assignee_agent_id: agent.id });
    const run = store.createRun({ issue_id: issue.id, agent_id: agent.id, prompt: 'p' });
    store.updateRun(run.id, { status: 'running', started_at: 10 });
    const recovered = store.recoverStaleRuns();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].status).toBe('failed');
    expect(recovered[0].error).toMatch(/重启/);
    expect(store.getIssue(issue.id)!.status).toBe('todo');
    expect(store.getAgent(agent.id)!.status).toBe('idle');
    const events = store.listRunEvents(run.id);
    expect(events.some((e) => e.type === 'error')).toBe(true);
  });
});
