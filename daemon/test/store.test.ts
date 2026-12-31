import { beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

  test('ensures a single built-in inbox project', () => {
    const first = store.ensureInboxProject();
    expect(first.id).toBe('inbox');
    expect(first.key).toBe('INBOX');
    expect(first.repo_path).toBe('');
    expect(store.ensureInboxProject().id).toBe('inbox');
    expect(store.listProjects().filter((p) => p.id === 'inbox')).toHaveLength(1);

    const other = new Store(':memory:');
    other.createProject({ name: 'Mine', key: 'INBOX' });
    const inbox = other.ensureInboxProject();
    expect(inbox.id).toBe('inbox');
    expect(inbox.key).not.toBe('INBOX');
    expect(other.listProjects()[0].id).toBe('inbox');
    other.close();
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
    expect(() => store.createProject({ name: '   ' })).toThrow(/Project name/);
    expect(() => store.createProject({ name: 'A', key: 'bad key' })).toThrow(/Project key/);
    store.createProject({ name: 'Alpha', key: 'ALP' });
    expect(() => store.createProject({ name: 'Beta', key: 'ALP' })).toThrow(/already exists/);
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
    expect(() => store.createAgent({ name: '', provider: 'claude' })).toThrow(/Agent name/);
    expect(() => store.createAgent({ name: 'X', provider: 'nope' })).toThrow(/Provider/);
  });
});

describe('custom runtimes', () => {
  test('creates, updates, validates and deletes custom runtimes', () => {
    const runtime = store.createCustomRuntime({
      name: 'My Agent',
      command: '/usr/local/bin/my-agent',
      args: ['--fast'],
      description: 'local wrapper',
    });
    expect(runtime.name).toBe('My Agent');
    expect(runtime.args).toEqual(['--fast']);
    expect(store.listCustomRuntimes()).toHaveLength(1);
    expect(() => store.createCustomRuntime({ name: 'my agent', command: 'x' })).toThrow(/already exists/);
    expect(() => store.createCustomRuntime({ name: '  ', command: 'x' })).toThrow(/name/);
    expect(() => store.createCustomRuntime({ name: 'No Command', command: '  ' })).toThrow(/command/);

    const updated = store.updateCustomRuntime(runtime.id, { name: 'My Agent 2', args: ['--slow'] });
    expect(updated.name).toBe('My Agent 2');
    expect(updated.args).toEqual(['--slow']);

    const agent = store.createAgent({ name: 'Builder', provider: `custom:${runtime.id}` });
    expect(agent.provider).toBe(`custom:${runtime.id}`);
    expect(() => store.deleteCustomRuntime(runtime.id)).toThrow(/used by an Agent/);
    store.deleteAgent(agent.id);
    expect(store.deleteCustomRuntime(runtime.id)).toBe(true);
    expect(store.getCustomRuntime(runtime.id)).toBeNull();
  });
});

describe('skills', () => {
  test('creates, updates, deduplicates and deletes skills with files', () => {
    const skill = store.createSkill({
      name: 'review-helper',
      description: 'reviews code',
      content: '# Review',
      files: [{ path: 'reference.md', content: 'details' }],
    });
    expect(skill.name).toBe('review-helper');
    expect(skill.file_count).toBe(1);
    expect(skill.agent_count).toBe(0);
    expect(skill.files[0].path).toBe('reference.md');
    expect(store.listSkills().map((item) => item.name)).toEqual(['review-helper']);
    expect(() => store.createSkill({ name: 'Review-Helper' })).toThrow(/already exists/);
    expect(() => store.createSkill({ name: '   ' })).toThrow(/name/);

    const updated = store.updateSkill(skill.id, { name: 'review-helper-2', description: 'changed', content: '# New' });
    expect(updated.name).toBe('review-helper-2');
    expect(updated.content).toBe('# New');
    expect(updated.file_count).toBe(1);
    expect(store.deleteSkill(skill.id)).toBe(true);
    expect(store.getSkill(skill.id)).toBeNull();
  });

  test('binds skills to agents and removes them on unbind or delete', () => {
    const first = store.createSkill({ name: 'first' });
    const second = store.createSkill({ name: 'second' });
    const agent = store.createAgent({ name: 'Builder', provider: 'claude', skill_ids: [first.id, second.id] });
    expect(agent.skills.map((skill) => skill.name)).toEqual(['first', 'second']);
    expect(store.listSkills().find((item) => item.id === first.id)?.agent_count).toBe(1);

    const updated = store.updateAgent(agent.id, { skill_ids: [second.id] });
    expect(updated.skills.map((skill) => skill.name)).toEqual(['second']);
    expect(() => store.updateAgent(agent.id, { skill_ids: ['missing'] })).toThrow(/Skill not found/);
    expect(store.getAgent(agent.id)!.skills.map((skill) => skill.name)).toEqual(['second']);

    store.deleteSkill(second.id);
    expect(store.getAgent(agent.id)!.skills).toEqual([]);
    expect(store.listAgents()[0].skills).toEqual([]);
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
    expect(a.status).toBe('todo');
    expect(a.priority).toBe('medium');
  });

  test('round-trips the auto_run flag', () => {
    const p = store.createProject({ name: 'Auto', key: 'AUTO' });
    const issue = store.createIssue({ project_id: p.id, title: 'Auto task', auto_run: true });
    expect(issue.auto_run).toBe(true);
    expect(store.getIssue(issue.id)!.auto_run).toBe(true);
    const updated = store.updateIssue(issue.id, { auto_run: false });
    expect(updated.auto_run).toBe(false);
  });

  test('marks an issue as canceled without changing its status and can clear the mark', () => {
    const p = store.createProject({ name: 'Cancel', key: 'CNL' });
    const issue = store.createIssue({ project_id: p.id, title: 'Not needed' });
    expect(issue.canceled_at).toBeNull();

    const canceled = store.cancelIssue(issue.id);
    expect(canceled.canceled_at).not.toBeNull();
    expect(canceled.status).toBe('todo');
    expect(store.listIssues({ project_id: p.id })[0].canceled_at).toBe(canceled.canceled_at);

    const edited = store.updateIssue(issue.id, { title: 'Still editable' });
    expect(edited.title).toBe('Still editable');
    expect(edited.canceled_at).toBe(canceled.canceled_at);

    const cleared = store.uncancelIssue(issue.id);
    expect(cleared.canceled_at).toBeNull();
    expect(cleared.status).toBe('todo');
    expect(() => store.cancelIssue('missing')).toThrow(/not found/i);
    expect(() => store.uncancelIssue('missing')).toThrow(/not found/i);
  });

  test('validates issue relations and fields', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    expect(() => store.createIssue({ project_id: 'missing', title: 'x' })).toThrow(/Project not found/);
    expect(() => store.createIssue({ project_id: p.id, title: '  ' })).toThrow(/title/);
    expect(() => store.createIssue({ project_id: p.id, title: 'x', status: 'weird' as never })).toThrow(/status/);
    expect(() => store.createIssue({ project_id: p.id, title: 'x', priority: 'weird' as never })).toThrow(/priority/);
    expect(() => store.createIssue({ project_id: p.id, title: 'x', assignee_agent_id: 'missing' })).toThrow(/Agent not found/);
  });

  test('filters issues and hydrates project, assignee and active run', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'codebuddy' });
    const issue = store.createIssue({ project_id: p.id, title: 'Build it', assignee_agent_id: agent.id, status: 'todo' });
    const later = store.createIssue({ project_id: p.id, title: 'Later' });
    store.updateIssue(later.id, { status: 'in_progress' }, 'run');
    store.updateIssue(later.id, { status: 'in_review' }, 'run');

    expect(store.listIssues({ project_id: p.id })).toHaveLength(2);
    expect(store.listIssues({ status: 'todo' })).toHaveLength(1);
    expect(store.listIssues({ project_id: p.id, status: 'in_review' })).toHaveLength(1);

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
    const updated = store.updateIssue(issue.id, { project_id: b.id, status: 'todo', priority: 'high' });
    expect(updated.project_id).toBe(b.id);
    expect(updated.number).toBe(2);
    expect(updated.identifier).toBe('BET-2');
    expect(updated.status).toBe('todo');
    expect(updated.priority).toBe('high');
  });

  test('enforces issue transitions and the active-run lock', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'codebuddy' });
    const issue = store.createIssue({ project_id: p.id, title: 'State', status: 'todo', assignee_agent_id: agent.id });
    expect(() => store.updateIssue(issue.id, { status: 'in_review' })).toThrow(/To Review/);
    expect(() => store.updateIssue(issue.id, { status: 'in_progress' })).toThrow(/Start an Agent run/);
    expect(() => store.updateIssue(issue.id, { status: 'done' })).toThrow(/Cannot move task/);
    expect(() => store.updateIssue(issue.id, { status: 'backlog' as never })).toThrow(/Invalid task status/);
    expect(store.updateIssue(issue.id, { status: 'todo' }).status).toBe('todo');

    const run = store.createRun({ issue_id: issue.id, agent_id: agent.id, prompt: 'p' });
    store.updateRun(run.id, { status: 'running', started_at: 1 });
    store.updateIssue(issue.id, { status: 'in_progress' }, 'run');
    expect(() => store.updateIssue(issue.id, { status: 'todo' })).toThrow(/running/);
    expect(() => store.updateIssue(issue.id, { assignee_agent_id: null })).toThrow(/running/);
    expect(store.updateIssue(issue.id, { title: 'Renamed' }).title).toBe('Renamed');
    store.updateRun(run.id, { status: 'succeeded', finished_at: 2 });
    expect(() => store.updateIssue(issue.id, { status: 'in_review' })).toThrow();
    expect(store.updateIssue(issue.id, { status: 'in_review' }, 'run').status).toBe('in_review');
  });

  test('accepts or rejects delivered issues and records feedback', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const issue = store.createIssue({ project_id: p.id, title: 'Delivered', status: 'todo' });
    store.updateIssue(issue.id, { status: 'in_progress' }, 'run');
    store.updateIssue(issue.id, { status: 'in_review' }, 'run');

    const rejected = store.rejectIssue(issue.id, 'Please add tests');
    expect(rejected.status).toBe('todo');
    expect(rejected.comments[rejected.comments.length - 1]).toMatchObject({
      author_type: 'user',
      body: 'Please add tests',
    });

    store.updateIssue(issue.id, { status: 'in_progress' }, 'run');
    store.updateIssue(issue.id, { status: 'in_review' }, 'run');
    const accepted = store.acceptIssue(issue.id);
    expect(accepted.status).toBe('done');
    expect(() => store.acceptIssue(issue.id)).toThrow(/To Review/);
    expect(store.updateIssue(issue.id, { status: 'todo' }).status).toBe('todo');
  });

  test('rejects creating an issue directly in a system state', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    expect(() => store.createIssue({ project_id: p.id, title: 'Bad', status: 'in_progress' })).toThrow(/To Do/);
    expect(() => store.createIssue({ project_id: p.id, title: 'Bad', status: 'in_review' })).toThrow(/To Do/);
    expect(() => store.createIssue({ project_id: p.id, title: 'Bad', status: 'done' })).toThrow(/To Do/);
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
    expect(() => store.addComment(issue.id, { body: '   ' })).toThrow(/Comment/);
  });

  test('deleting a project cascades issues, comments, runs and events', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'codebuddy' });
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
    const agent = store.createAgent({ name: 'Builder', provider: 'codebuddy' });
    const issue = store.createIssue({ project_id: p.id, title: 'Work', assignee_agent_id: agent.id });
    store.deleteAgent(agent.id);
    expect(store.getIssue(issue.id)!.assignee_agent_id).toBeNull();
    expect(store.getIssue(issue.id)!.assignee).toBeNull();
  });

  test('stores image attachments with comments and supports attachment-only comments', () => {
    const dir = mkdtempSync(join(tmpdir(), 'litecode-store-att-'));
    const attachedStore = new Store(':memory:', { attachmentsDir: dir });
    try {
      const p = attachedStore.createProject({ name: 'Alpha', key: 'ALP' });
      const issue = attachedStore.createIssue({ project_id: p.id, title: 'Screenshots' });
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const attachment = attachedStore.saveAttachment({ name: 'screen.png', mime: 'image/png', data: png });
      expect(attachment.name).toBe('screen.png');
      expect(attachment.size).toBe(png.length);
      expect(Array.from(attachedStore.getAttachmentFile(attachment.id)!.data)).toEqual(Array.from(png));
      expect(attachedStore.attachmentPath(attachment.id)).toBe(join(dir, attachment.id));

      const comment = attachedStore.addComment(issue.id, { body: '', attachment_ids: [attachment.id] });
      expect(comment.body).toBe('');
      expect(comment.attachments.map((item) => item.id)).toEqual([attachment.id]);
      expect(attachedStore.getIssue(issue.id)!.comments[0].attachments[0].name).toBe('screen.png');

      expect(() => attachedStore.addComment(issue.id, { body: 'x', attachment_ids: ['missing'] })).toThrow(/screenshot/);
      expect(() => attachedStore.addComment(issue.id, { body: '   ' })).toThrow(/Comment/);
      expect(() => attachedStore.saveAttachment({ name: 'a.txt', mime: 'text/plain', data: png })).toThrow(/Only PNG/);

      attachedStore.deleteIssue(issue.id);
      expect(attachedStore.getAttachment(attachment.id)).toBeNull();
      expect(existsSync(join(dir, attachment.id))).toBe(false);
    } finally {
      attachedStore.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('keeps attachments when rejecting with feedback', () => {
    const dir = mkdtempSync(join(tmpdir(), 'litecode-store-att-'));
    const attachedStore = new Store(':memory:', { attachmentsDir: dir });
    try {
      const p = attachedStore.createProject({ name: 'Alpha', key: 'ALP' });
      const issue = attachedStore.createIssue({ project_id: p.id, title: 'Delivered', status: 'todo' });
      attachedStore.updateIssue(issue.id, { status: 'in_progress' }, 'run');
      attachedStore.updateIssue(issue.id, { status: 'in_review' }, 'run');
      const attachment = attachedStore.saveAttachment({
        name: 'feedback.png',
        mime: 'image/png',
        data: new Uint8Array([1, 2, 3]),
      });
      const rejected = attachedStore.rejectIssue(issue.id, 'Please check the screenshot', [attachment.id]);
      expect(rejected.status).toBe('todo');
      const feedback = rejected.comments[rejected.comments.length - 1];
      expect(feedback.author_type).toBe('user');
      expect(feedback.body).toBe('Please check the screenshot');
      expect(feedback.attachments.map((item) => item.id)).toEqual([attachment.id]);
    } finally {
      attachedStore.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('runs and recovery', () => {
  test('appends run events with monotonic sequence numbers', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'codebuddy' });
    const issue = store.createIssue({ project_id: p.id, title: 'Work' });
    const run = store.createRun({ issue_id: issue.id, agent_id: agent.id, prompt: 'p' });
    const e1 = store.addRunEvent(run.id, 'status', 'one');
    const e2 = store.addRunEvent(run.id, 'text', 'two');
    const e3 = store.addRunEvent(run.id, 'text', 'three');
    expect([e1.seq, e2.seq, e3.seq]).toEqual([1, 2, 3]);
    expect(store.listRunEvents(run.id, 1).map((e) => e.content)).toEqual(['two', 'three']);
    expect(() => store.addRunEvent('missing', 'log', 'x')).toThrow(/Run not found/);
  });

  test('recovers stale queued/running runs as failed', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'codebuddy' });
    const issue = store.createIssue({ project_id: p.id, title: 'Interrupted', status: 'todo', assignee_agent_id: agent.id });
    store.updateIssue(issue.id, { status: 'in_progress' }, 'run');
    const run = store.createRun({ issue_id: issue.id, agent_id: agent.id, prompt: 'p' });
    store.updateRun(run.id, { status: 'running', started_at: 10 });
    const recovered = store.recoverStaleRuns();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].status).toBe('failed');
    expect(recovered[0].error).toMatch(/Daemon restarted/);
    expect(store.getIssue(issue.id)!.status).toBe('todo');
    expect(store.getAgent(agent.id)!.status).toBe('idle');
    const events = store.listRunEvents(run.id);
    expect(events.some((e) => e.type === 'error')).toBe(true);
  });

  test('rejects illegal run state transitions', () => {
    const p = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'codebuddy' });
    const issue = store.createIssue({ project_id: p.id, title: 'Run state', status: 'todo' });
    const run = store.createRun({ issue_id: issue.id, agent_id: agent.id, prompt: 'p' });
    expect(() => store.updateRun(run.id, { status: 'succeeded' })).toThrow(/Run status/);
    store.updateRun(run.id, { status: 'running', started_at: 1 });
    store.updateRun(run.id, { status: 'succeeded', finished_at: 2 });
    expect(() => store.updateRun(run.id, { status: 'running' })).toThrow(/Run status/);
  });
});


describe('task git baselines', () => {
  test('stores a baseline once per issue', () => {
    const project = store.createProject({ name: 'Repo', key: 'REPO' });
    const issue = store.createIssue({ project_id: project.id, title: 'Track changes' });
    expect(store.getIssueGitBaseline(issue.id)?.captured).toBe(false);
    store.setIssueGitBaseline(issue.id, 'abc123', ['leftover.txt']);
    store.setIssueGitBaseline(issue.id, 'later', []);
    const baseline = store.getIssueGitBaseline(issue.id)!;
    expect(baseline.captured).toBe(true);
    expect(baseline.baseCommit).toBe('abc123');
    expect(baseline.untracked).toEqual(['leftover.txt']);
  });
});
