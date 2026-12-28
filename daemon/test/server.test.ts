import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { EventBus } from '../src/bus';
import { Runner, type RunnerEvent } from '../src/runner';
import { startServer, type ServerHandle } from '../src/server';
import { Store } from '../src/store';

const TOKEN = 'test-token-123';

let store: Store;
let bus: EventBus<RunnerEvent>;
let runner: Runner;
let server: ServerHandle;

beforeEach(() => {
  store = new Store(':memory:');
  bus = new EventBus<RunnerEvent>();
  runner = new Runner({
    store,
    workspaceRoot: '/tmp/litecode-server-test-workspaces',
    demoDelayMs: 0,
    timeoutMs: 10_000,
    onEvent: (event) => bus.emit(event),
  });
  server = startServer({ store, runner, bus, token: TOKEN, port: 0, version: '0.1.0-test' });
});

afterEach(async () => {
  runner.cancelAll();
  await runner.waitForIdle();
  server.stop();
  store.close();
});

interface ApiResult<T = any> {
  status: number;
  data: T;
}

async function api<T = any>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  const headers = new Headers(init.headers);
  if (!headers.has('x-litecode-token')) headers.set('x-litecode-token', TOKEN);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const res = await fetch(`${server.url}${path}`, { ...init, headers });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

const post = (path: string, body: unknown) => api(path, { method: 'POST', body: JSON.stringify(body) });
const patch = (path: string, body: unknown) => api(path, { method: 'PATCH', body: JSON.stringify(body) });
const del = (path: string) => api(path, { method: 'DELETE' });

async function waitUntil(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil timed out');
    await Bun.sleep(10);
  }
}

async function createProjectAgentIssue(overrides: Record<string, unknown> = {}) {
  const project = (await post('/api/projects', { name: 'Alpha', key: 'ALP' })).data;
  const agent = (await post('/api/agents', { name: 'Demo', provider: 'demo' })).data;
  const issue = (
    await post('/api/issues', {
      project_id: project.id,
      title: 'Demo issue',
      status: 'todo',
      assignee_agent_id: agent.id,
      ...overrides,
    })
  ).data;
  return { project, agent, issue };
}

describe('server auth and basics', () => {
  test('health is public and API requires the local token', async () => {
    const health = await fetch(`${server.url}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok', version: '0.1.0-test' });

    const noToken = await fetch(`${server.url}/api/projects`);
    expect(noToken.status).toBe(401);
    const wrong = await fetch(`${server.url}/api/projects`, { headers: { 'x-litecode-token': 'nope' } });
    expect(wrong.status).toBe(401);
    const ok = await api('/api/projects');
    expect(ok.status).toBe(200);
    expect(ok.data).toEqual([]);
  });

  test('accepts a bearer token as well as the header', async () => {
    const res = await fetch(`${server.url}/api/projects`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(res.status).toBe(200);
  });

  test('returns JSON 404 for unknown API routes and 400 for invalid JSON', async () => {
    const missing = await api('/api/does-not-exist');
    expect(missing.status).toBe(404);
    const bad = await api('/api/projects', { method: 'POST', body: '{not json' });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toContain('JSON');
  });
});

describe('server CRUD and bootstrap', () => {
  test('bootstrap returns providers, projects, agents and issues', async () => {
    await createProjectAgentIssue({ status: 'backlog' });
    const res = await api('/api/bootstrap');
    expect(res.status).toBe(200);
    expect(res.data.providers.some((p: any) => p.id === 'demo' && p.installed)).toBe(true);
    expect(res.data.projects).toHaveLength(1);
    expect(res.data.agents).toHaveLength(1);
    expect(res.data.issues).toHaveLength(1);
    expect(res.data.issues[0].identifier).toBe('ALP-1');
    expect(res.data.version).toBe('0.1.0-test');
  });

  test('project, agent, issue and comment endpoints work and validate errors', async () => {
    const project = (await post('/api/projects', { name: 'Beta', key: 'BET' })).data;
    expect(project.key).toBe('BET');
    expect((await post('/api/projects', { name: 'Beta', key: 'BET' })).status).toBe(400);

    const agent = (await post('/api/agents', { name: 'Builder', provider: 'demo', args: ['--x'], auto_approve: true })).data;
    expect(agent.args).toEqual(['--x']);
    expect((await post('/api/agents', { name: 'Bad', provider: 'nope' })).status).toBe(400);

    const created = await post('/api/issues', { project_id: project.id, title: 'First', description: 'hello' });
    expect(created.status).toBe(201);
    const issue = created.data;
    expect(issue.identifier).toBe('BET-1');

    const patched = await patch(`/api/issues/${issue.id}`, { title: 'Renamed', priority: 'urgent' });
    expect(patched.status).toBe(200);
    expect(patched.data.title).toBe('Renamed');
    expect(patched.data.priority).toBe('urgent');

    const comment = await post(`/api/issues/${issue.id}/comments`, { body: 'looks good' });
    expect(comment.status).toBe(201);
    expect(comment.data.author_type).toBe('user');

    const detail = await api(`/api/issues/${issue.id}`);
    expect(detail.data.comments).toHaveLength(1);
    expect(detail.data.project.key).toBe('BET');

    expect((await api('/api/issues/missing')).status).toBe(404);
    expect((await post('/api/issues', { project_id: 'missing', title: 'x' })).status).toBe(400);

    const listed = await api(`/api/issues?project_id=${project.id}&status=backlog`);
    expect(listed.data).toHaveLength(1);

    expect((await del(`/api/agents/${agent.id}`)).status).toBe(200);
    expect((await del(`/api/projects/${project.id}`)).status).toBe(200);
    expect((await api(`/api/issues/${issue.id}`)).status).toBe(404);
  });
});

describe('server runs and websocket events', () => {
  test('auto-starts assigned todo issues, broadcasts events over websocket and lands in review', async () => {
    const ws = new WebSocket(server.wsUrl);
    const received: any[] = [];
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('ws failed to open'));
    });
    ws.onmessage = (event) => {
      try {
        received.push(JSON.parse(String(event.data)));
      } catch {
        /* ignore */
      }
    };

    const { issue, agent } = await createProjectAgentIssue();
    await waitUntil(() => received.some((m) => m.type === 'hello'));
    expect(received.find((m) => m.type === 'hello').version).toBe('0.1.0-test');

    await waitUntil(() => store.getRunDetail(store.getIssue(issue.id)!.runs[0]?.id ?? '')?.run.status === 'succeeded');
    await waitUntil(() => received.some((m) => m.type === 'run.event'));
    await waitUntil(() => received.some((m) => m.type === 'issue.updated' && m.issueId === issue.id));

    const detail = (await api(`/api/issues/${issue.id}`)).data;
    expect(detail.status).toBe('in_review');
    expect(detail.assignee_agent_id).toBe(agent.id);
    expect(detail.comments.some((c: any) => c.author_type === 'agent' && c.body.includes('完成摘要'))).toBe(true);
    expect(detail.runs).toHaveLength(1);
    expect(detail.active_run).toBeNull();

    const runDetail = (await api(`/api/runs/${detail.runs[0].id}`)).data;
    expect(runDetail.run.status).toBe('succeeded');
    expect(runDetail.events.length).toBeGreaterThan(3);
    expect(runDetail.agent.id).toBe(agent.id);
    expect(received.some((m) => m.type === 'run.updated' && m.run.status === 'succeeded')).toBe(true);
    expect(received.some((m) => m.type === 'run.event' && m.event.type === 'text')).toBe(true);
    expect(received.some((m) => m.type === 'agent.updated')).toBe(true);

    ws.close();
    await Bun.sleep(20);
  });

  test('auto-starts when moving an assigned backlog issue to todo, but not on plain edits', async () => {
    const { issue } = await createProjectAgentIssue({ status: 'backlog' });
    await Bun.sleep(30);
    expect(store.listRuns(issue.id)).toHaveLength(0);

    const edited = await patch(`/api/issues/${issue.id}`, { title: 'Edited title' });
    expect(edited.status).toBe(200);
    await Bun.sleep(30);
    expect(store.listRuns(issue.id)).toHaveLength(0);

    const moved = await patch(`/api/issues/${issue.id}`, { status: 'todo' });
    expect(moved.status).toBe(200);
    await waitUntil(() => store.getIssue(issue.id)!.runs.length === 1 && store.getRun(store.getIssue(issue.id)!.runs[0].id)!.status === 'succeeded');
    expect(store.getIssue(issue.id)!.status).toBe('in_review');
  });

  test('auto_start=false suppresses automatic execution', async () => {
    const { issue } = await createProjectAgentIssue({ auto_start: false });
    await Bun.sleep(40);
    expect(store.listRuns(issue.id)).toHaveLength(0);
    expect(store.getIssue(issue.id)!.status).toBe('todo');
  });

  test('manual run and cancel endpoints control an active run', async () => {
    const slowRunner = new Runner({
      store,
      workspaceRoot: '/tmp/litecode-server-test-workspaces',
      demoDelayMs: 80,
      timeoutMs: 10_000,
      onEvent: (event) => bus.emit(event),
    });
    const slowServer = startServer({ store, runner: slowRunner, bus, token: TOKEN, port: 0, version: '0.1.0-test' });
    try {
      const project = (await post('/api/projects', { name: 'Slow', key: 'SLOW' })).data;
      const agent = (await post('/api/agents', { name: 'Demo', provider: 'demo' })).data;
      const issue = (await post('/api/issues', { project_id: project.id, title: 'Manual', status: 'backlog', assignee_agent_id: agent.id })).data;

      const started = await fetch(`${slowServer.url}/api/issues/${issue.id}/run`, {
        method: 'POST',
        headers: { 'x-litecode-token': TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(started.status).toBe(201);
      const run = (await started.json()) as any;
      expect(['queued', 'running']).toContain(run.status);

      const conflict = await fetch(`${slowServer.url}/api/issues/${issue.id}/run`, {
        method: 'POST',
        headers: { 'x-litecode-token': TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(conflict.status).toBe(400);

      const cancel = await fetch(`${slowServer.url}/api/issues/${issue.id}/cancel`, {
        method: 'POST',
        headers: { 'x-litecode-token': TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(cancel.status).toBe(200);
      await slowRunner.waitForIdle();
      const detail = store.getIssue(issue.id)!;
      expect(detail.runs[0].status).toBe('canceled');
      expect(detail.status).toBe('todo');

      const cancelAgain = await fetch(`${slowServer.url}/api/issues/${issue.id}/cancel`, {
        method: 'POST',
        headers: { 'x-litecode-token': TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(cancelAgain.status).toBe(400);
    } finally {
      slowRunner.cancelAll();
      await slowRunner.waitForIdle();
      slowServer.stop();
    }
  });

  test('records a system comment when auto-start cannot begin', async () => {
    const project = (await post('/api/projects', { name: 'BadRepo', key: 'BAD', repo_path: '/definitely/missing/repo' })).data;
    const agent = (await post('/api/agents', { name: 'Demo', provider: 'demo' })).data;
    const created = await post('/api/issues', {
      project_id: project.id,
      title: 'Bad repo issue',
      status: 'todo',
      assignee_agent_id: agent.id,
    });
    expect(created.status).toBe(201);
    expect(created.data.status).toBe('todo');
    expect(created.data.runs).toHaveLength(0);
    expect(created.data.comments.some((c: any) => c.author_type === 'system' && c.body.includes('自动运行未能启动'))).toBe(true);
  });
});
