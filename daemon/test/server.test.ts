import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../src/bus';
import { Runner, type RunnerEvent } from '../src/runner';
import { startServer, type ServerHandle } from '../src/server';
import { Store } from '../src/store';

const TOKEN = 'test-token-123';

let store: Store;
let bus: EventBus<RunnerEvent>;
let runner: Runner;
let server: ServerHandle;
let tmp: string;
let script: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'litecode-server-'));
  script = join(tmp, 'agent.sh');
  writeFileSync(script, '#!/bin/sh\ncat > /dev/null\necho "done"\n', { mode: 0o755 });
  chmodSync(script, 0o755);
  store = new Store(':memory:', { attachmentsDir: join(tmp, 'attachments') });
  bus = new EventBus<RunnerEvent>();
  runner = new Runner({
    store,
    workspaceRoot: join(tmp, 'workspaces'),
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
  rmSync(tmp, { recursive: true, force: true });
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

function parseSseFrames(text: string): Array<{ id?: string; event?: string; data: string }> {
  return text
    .split('\n\n')
    .map((block) => {
      const frame: { id?: string; event?: string; data: string } = { data: '' };
      for (const line of block.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const index = line.indexOf(':');
        const field = index >= 0 ? line.slice(0, index) : line;
        const value = index >= 0 ? line.slice(index + 1).replace(/^ /, '') : '';
        if (field === 'id') frame.id = value;
        else if (field === 'event') frame.event = value;
        else if (field === 'data') frame.data += value;
      }
      return frame;
    })
    .filter((frame) => frame.data.length > 0);
}

async function createProjectAgentIssue(overrides: Record<string, unknown> = {}) {
  const project = (await post('/api/projects', { name: 'Alpha', key: 'ALP' })).data;
  const agent = (await post('/api/agents', { name: 'Builder', provider: 'custom', command: script })).data;
  const issue = (
    await post('/api/issues', {
      project_id: project.id,
      title: 'Test issue',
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

  test('restricts browser origins and large JSON bodies', async () => {
    const disallowed = await fetch(`${server.url}/api/projects`, {
      headers: { 'x-litecode-token': TOKEN, origin: 'https://evil.example' },
    });
    expect(disallowed.status).toBe(403);

    const preflight = await fetch(`${server.url}/api/projects`, {
      method: 'OPTIONS',
      headers: { origin: 'tauri://localhost' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('tauri://localhost');

    const allowed = await fetch(`${server.url}/api/projects`, {
      headers: { 'x-litecode-token': TOKEN, origin: 'tauri://localhost' },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe('tauri://localhost');

    const huge = JSON.stringify({ name: 'x'.repeat(1_100_000) });
    const tooLarge = await fetch(`${server.url}/api/projects`, {
      method: 'POST',
      headers: { 'x-litecode-token': TOKEN, 'content-type': 'application/json' },
      body: huge,
    });
    expect(tooLarge.status).toBe(400);
    expect(((await tooLarge.json()) as { error?: string }).error).toContain('too large');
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
    await createProjectAgentIssue();
    const res = await api('/api/bootstrap');
    expect(res.status).toBe(200);
    expect(res.data.providers.some((p: any) => p.id === 'custom' && p.installed)).toBe(true);
    expect(res.data.providers.some((p: any) => p.id === 'demo')).toBe(false);
    expect(res.data.projects).toHaveLength(1);
    expect(res.data.agents).toHaveLength(1);
    expect(res.data.issues).toHaveLength(1);
    expect(res.data.issues[0].identifier).toBe('ALP-1');
    expect(res.data.version).toBe('0.1.0-test');
  });

  test('edits and deletes only the latest manual comment', async () => {
    const project = (await post('/api/projects', { name: 'Comments', key: 'CMT' })).data;
    const issue = (await post('/api/issues', { project_id: project.id, title: 'Fix typo' })).data;
    const issueId = issue.id;
    const first = await post(`/api/issues/${issueId}/comments`, { body: 'first' });
    const second = await post(`/api/issues/${issueId}/comments`, { body: 'secnod' });
    const systemComment = store.addComment(issueId, {
      author_type: 'system',
      author_name: 'Litecode',
      body: 'note',
    });

    expect((await patch(`/api/issues/${issueId}/comments/${first.data.id}`, { body: 'edited' })).status).toBe(400);
    const edited = await patch(`/api/issues/${issueId}/comments/${second.data.id}`, { body: 'second' });
    expect(edited.status).toBe(200);
    expect(edited.data.body).toBe('second');
    expect((await patch(`/api/issues/${issueId}/comments/${systemComment.id}`, { body: 'nope' })).status).toBe(400);
    expect((await patch(`/api/issues/${issueId}/comments/missing`, { body: 'x' })).status).toBe(404);

    expect((await del(`/api/issues/${issueId}/comments/${second.data.id}`)).status).toBe(200);
    let detail = (await api(`/api/issues/${issueId}`)).data;
    expect(detail.comments.map((item: any) => item.body)).toEqual(['first', 'note']);

    // The remaining manual comment becomes the latest one and can now be edited.
    expect((await patch(`/api/issues/${issueId}/comments/${first.data.id}`, { body: 'first edited' })).status).toBe(200);
    expect((await patch(`/api/issues/${issueId}/comments/${first.data.id}`, { body: '   ' })).status).toBe(400);
    detail = (await api(`/api/issues/${issueId}`)).data;
    expect(detail.comments[0].body).toBe('first edited');
    expect((await del(`/api/issues/${issueId}/comments/${first.data.id}`)).status).toBe(200);
    detail = (await api(`/api/issues/${issueId}`)).data;
    expect(detail.comments.map((item: any) => item.body)).toEqual(['note']);
  });

  test('project, agent, issue and comment endpoints work and validate errors', async () => {
    const project = (await post('/api/projects', { name: 'Beta', key: 'BET' })).data;
    expect(project.key).toBe('BET');
    expect((await post('/api/projects', { name: 'Beta', key: 'BET' })).status).toBe(400);

    const agent = (await post('/api/agents', { name: 'Builder', provider: 'claude', args: ['--x'], auto_approve: true })).data;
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

    const listed = await api(`/api/issues?project_id=${project.id}&status=todo`);
    expect(listed.data).toHaveLength(1);

    expect((await del(`/api/agents/${agent.id}`)).status).toBe(200);
    expect((await del(`/api/projects/${project.id}`)).status).toBe(200);
    expect((await api(`/api/issues/${issue.id}`)).status).toBe(404);
  });
});

describe('server runs and websocket events', () => {
  test('auto-starts assigned todo issues, broadcasts lifecycle events over websocket and streams run events over SSE', async () => {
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

    const { issue, agent } = await createProjectAgentIssue({ auto_start: true });
    await waitUntil(() => received.some((m) => m.type === 'hello'));
    expect(received.find((m) => m.type === 'hello').version).toBe('0.1.0-test');

    await waitUntil(() => store.getRunDetail(store.getIssue(issue.id)!.runs[0]?.id ?? '')?.run.status === 'succeeded');
    await waitUntil(() => received.some((m) => m.type === 'issue.updated' && m.issueId === issue.id));

    const detail = (await api(`/api/issues/${issue.id}`)).data;
    expect(detail.status).toBe('in_review');
    expect(detail.assignee_agent_id).toBe(agent.id);
    expect(detail.comments.some((c: any) => c.author_type === 'agent' && c.body.includes('done'))).toBe(true);
    expect(detail.runs).toHaveLength(1);
    expect(detail.active_run).toBeNull();

    const runDetail = (await api(`/api/runs/${detail.runs[0].id}`)).data;
    expect(runDetail.run.status).toBe('succeeded');
    expect(runDetail.events.length).toBeGreaterThanOrEqual(3);
    expect(runDetail.agent.id).toBe(agent.id);
    expect(received.some((m) => m.type === 'run.updated' && m.run.status === 'succeeded')).toBe(true);
    expect(received.some((m) => m.type === 'run.event')).toBe(false);
    expect(received.some((m) => m.type === 'agent.updated')).toBe(true);

    // Finished run events replay over standard SSE frames and close with a done event.
    const sseRes = await fetch(`${server.url}/api/runs/${detail.runs[0].id}/events?token=${TOKEN}`, {
      headers: { Accept: 'text/event-stream' },
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    const frames = parseSseFrames(await sseRes.text());
    const runFrames = frames.filter((frame) => frame.event === 'run-event');
    expect(runFrames.length).toBeGreaterThanOrEqual(3);
    expect(runFrames.every((frame) => Boolean(frame.id))).toBe(true);
    expect(runFrames.some((frame) => JSON.parse(frame.data).type === 'log')).toBe(true);
    expect(frames.some((frame) => frame.event === 'done')).toBe(true);

    ws.close();
    await Bun.sleep(20);
  });

  test('streams run events over SSE immediately without waiting for the run to finish', async () => {
    const slow = join(tmp, 'slow-agent.sh');
    writeFileSync(slow, '#!/bin/sh\ncat > /dev/null\necho "first chunk"\nsleep 0.6\necho "second chunk"\n', {
      mode: 0o755,
    });
    chmodSync(slow, 0o755);
    const project = (await post('/api/projects', { name: 'Stream', key: 'STRM' })).data;
    const agent = (await post('/api/agents', { name: 'Slow', provider: 'custom', command: slow })).data;
    const issue = (
      await post('/api/issues', {
        project_id: project.id,
        title: 'Streaming test',
        status: 'todo',
        assignee_agent_id: agent.id,
      })
    ).data;
    const started = await post(`/api/issues/${issue.id}/run`, {});
    expect(started.status).toBe(201);
    const runId = started.data.id;

    const res = await fetch(`${server.url}/api/runs/${runId}/events?token=${TOKEN}`, {
      headers: { Accept: 'text/event-stream' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let firstWhileRunning = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (!firstWhileRunning && text.includes('first chunk')) {
        firstWhileRunning = store.getRun(runId)?.status === 'running';
      }
    }
    // The first log event must reach the client before the 600ms later second line finishes the run.
    expect(firstWhileRunning).toBe(true);
    expect(text).toContain('second chunk');
    expect(text).toContain('event: done');

    const sseFrames = parseSseFrames(text);
    const runFrames = sseFrames.filter((frame) => frame.event === 'run-event');
    expect(runFrames.length).toBeGreaterThanOrEqual(4);
    const seqs = runFrames.map((frame) => Number(frame.id));
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(runFrames.every((frame) => typeof JSON.parse(frame.data).content === 'string')).toBe(true);
  });

  test('forwards same-seq incremental stream updates over SSE without buffering', async () => {
    const partial = join(tmp, 'partial-claude.sh');
    writeFileSync(
      partial,
      `#!/bin/sh
printf '%s\\n' '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}}'
sleep 0.12
printf '%s\\n' '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo"}}}'
sleep 0.12
printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"Hello"}'`,
      { mode: 0o755 },
    );
    chmodSync(partial, 0o755);
    process.env.LITECODE_CLAUDE_PATH = partial;
    try {
      const project = (await post('/api/projects', { name: 'Partial', key: 'PRTL' })).data;
      const agent = (await post('/api/agents', { name: 'PartialClaude', provider: 'claude' })).data;
      const issue = (
        await post('/api/issues', {
          project_id: project.id,
          title: 'Partial updates',
          status: 'todo',
          assignee_agent_id: agent.id,
        })
      ).data;
      const started = await post(`/api/issues/${issue.id}/run`, {});
      expect(started.status).toBe(201);
      const res = await fetch(`${server.url}/api/runs/${started.data.id}/events?token=${TOKEN}`, {
        headers: { Accept: 'text/event-stream' },
      });
      const text = await res.text();
      const textFrames = parseSseFrames(text)
        .filter((frame) => frame.event === 'run-event')
        .map((frame) => ({ id: frame.id, event: JSON.parse(frame.data) }))
        .filter((item) => item.event.type === 'text');
      expect(textFrames.length).toBe(2);
      expect(new Set(textFrames.map((item) => item.id)).size).toBe(1);
      expect(textFrames.map((item) => item.event.content)).toEqual(['Hel', 'Hello']);
    } finally {
      delete process.env.LITECODE_CLAUDE_PATH;
    }
  });

  test('assigning an agent or changing status does not implicitly start a run', async () => {
    const project = (await post('/api/projects', { name: 'Explicit', key: 'EXPL' })).data;
    const agent = (await post('/api/agents', { name: 'Builder', provider: 'custom', command: script })).data;
    const created = await post('/api/issues', {
      project_id: project.id,
      title: 'Explicit start',
      status: 'todo',
    });
    expect(created.status).toBe(201);
    const issueId = created.data.id;

    const assigned = await patch(`/api/issues/${issueId}`, { assignee_agent_id: agent.id });
    expect(assigned.status).toBe(200);
    await Bun.sleep(40);
    expect(store.listRuns(issueId)).toHaveLength(0);
    expect(store.getIssue(issueId)!.status).toBe('todo');

    const started = await post(`/api/issues/${issueId}/run`, {});
    expect(started.status).toBe(201);
    await waitUntil(() => {
      const runs = store.listRuns(issueId);
      return runs.length === 1 && store.getRun(runs[0].id)!.status === 'succeeded';
    });
    expect(store.getIssue(issueId)!.status).toBe('in_review');
  });

  test('auto_run starts the Agent on creation, Request Changes, and Reopen', async () => {
    const project = (await post('/api/projects', { name: 'AutoRun', key: 'AUTO' })).data;
    const agent = (await post('/api/agents', { name: 'Runner', provider: 'custom', command: script })).data;
    const created = await post('/api/issues', {
      project_id: project.id,
      title: 'Auto task',
      status: 'todo',
      assignee_agent_id: agent.id,
      auto_run: true,
    });
    expect(created.status).toBe(201);
    expect(created.data.auto_run).toBe(true);
    const issueId = created.data.id;
    await waitUntil(() => {
      const runs = store.listRuns(issueId);
      return runs.length === 1 && store.getRun(runs[0].id)!.status === 'succeeded';
    });
    expect(store.getIssue(issueId)!.status).toBe('in_review');

    const rejected = await post(`/api/issues/${issueId}/reject`, { comment: 'Please revise' });
    expect(rejected.status).toBe(200);
    await waitUntil(() => {
      const runs = store.listRuns(issueId);
      return runs.length === 2 && store.getRun(runs[0].id)!.status === 'succeeded';
    });
    expect(store.getIssue(issueId)!.status).toBe('in_review');

    expect((await post(`/api/issues/${issueId}/accept`, {})).status).toBe(200);
    expect(store.getIssue(issueId)!.status).toBe('done');
    const reopened = await patch(`/api/issues/${issueId}`, { status: 'todo' });
    expect(reopened.status).toBe(200);
    await waitUntil(() => {
      const runs = store.listRuns(issueId);
      return runs.length === 3 && store.getRun(runs[0].id)!.status === 'succeeded';
    });
    expect(store.getIssue(issueId)!.status).toBe('in_review');
  });

  test('review comments return to todo, queue follow-up runs and reuse the session', async () => {
    const argsFile = join(tmp, 'claude-args.txt');
    const slowClaude = join(tmp, 'slow-claude.sh');
    writeFileSync(
      slowClaude,
      `#!/bin/sh
printf '%s\\n' "$@" >> "$LITECODE_TEST_ARGS"
echo '---' >> "$LITECODE_TEST_ARGS"
sleep 0.25
printf '%s\\n' '{"type":"system","subtype":"init","session_id":"sess-1"}'
printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"done","session_id":"sess-1"}'`,
      { mode: 0o755 },
    );
    chmodSync(slowClaude, 0o755);
    const previousArgs = process.env.LITECODE_TEST_ARGS;
    process.env.LITECODE_CLAUDE_PATH = slowClaude;
    process.env.LITECODE_TEST_ARGS = argsFile;
    try {
      const project = (await post('/api/projects', { name: 'Review', key: 'REV' })).data;
      const agent = (await post('/api/agents', { name: 'ClaudeFake', provider: 'claude' })).data;
      const issue = (
        await post('/api/issues', {
          project_id: project.id,
          title: 'Review comments',
          status: 'todo',
          assignee_agent_id: agent.id,
        })
      ).data;
      const issueId = issue.id;
      expect((await post(`/api/issues/${issueId}/run`, {})).status).toBe(201);
      await waitUntil(() => {
        const runs = store.listRuns(issueId);
        return runs.length === 1 && runs[0].status === 'succeeded';
      });
      expect(store.getIssue(issueId)!.status).toBe('in_review');
      expect((await patch(`/api/issues/${issueId}`, { auto_run: true })).status).toBe(200);
      expect(store.getIssue(issueId)!.status).toBe('in_review');

      // Commenting in review moves the task back to To Do and auto-runs.
      expect((await post(`/api/issues/${issueId}/comments`, { body: 'Comment A feedback' })).status).toBe(201);
      expect(store.getIssue(issueId)!.status).toBe('in_progress');
      await waitUntil(() => store.getActiveRun(issueId) !== null);
      // Comments sent while the Agent is running are queued in order.
      expect((await post(`/api/issues/${issueId}/comments`, { body: 'Comment B feedback' })).status).toBe(201);
      expect((await post(`/api/issues/${issueId}/comments`, { body: 'Comment C feedback' })).status).toBe(201);
      await waitUntil(() => {
        const runs = store.listRuns(issueId);
        return (
          runs.length === 4 &&
          runs.every((run) => run.status === 'succeeded') &&
          store.getIssue(issueId)!.status === 'in_review'
        );
      }, 8000);

      const runs = store.listRuns(issueId);
      expect(runs.map((run) => run.prompt.includes('Comment A feedback'))).toEqual([false, false, true, false]);
      expect(runs[1].prompt).toContain('Comment B feedback');
      expect(runs[1].prompt).not.toContain('Comment C feedback');
      expect(runs[0].prompt).toContain('Comment C feedback');
      expect(runs[0].prompt).toContain('New feedback from the user');
      expect(store.getLatestSessionId(issueId, agent.id)).toBe('sess-1');

      const argBlocks = (await Bun.file(argsFile).text())
        .split('---\n')
        .map((block) => block.trim().split('\n').filter(Boolean))
        .filter((block) => block.length > 0);
      expect(argBlocks).toHaveLength(4);
      expect(argBlocks[0]).not.toContain('--resume');
      expect(argBlocks[1]).toContain('--resume');
      expect(argBlocks[1]).toContain('sess-1');
      expect(argBlocks[2]).toContain('--resume');
      expect(argBlocks[3]).toContain('--resume');
    } finally {
      delete process.env.LITECODE_CLAUDE_PATH;
      if (previousArgs === undefined) delete process.env.LITECODE_TEST_ARGS;
      else process.env.LITECODE_TEST_ARGS = previousArgs;
    }
  });

  test('a comment in review moves to todo without auto-running when auto_run is off', async () => {
    const project = (await post('/api/projects', { name: 'Manual review', key: 'MREV' })).data;
    const agent = (await post('/api/agents', { name: 'Runner', provider: 'custom', command: script })).data;
    const issue = (
      await post('/api/issues', {
        project_id: project.id,
        title: 'Manual review comments',
        status: 'todo',
        assignee_agent_id: agent.id,
      })
    ).data;
    const issueId = issue.id;
    await post(`/api/issues/${issueId}/run`, {});
    await waitUntil(() => {
      const runs = store.listRuns(issueId);
      return runs.length === 1 && runs[0].status === 'succeeded';
    });
    expect(store.getIssue(issueId)!.status).toBe('in_review');

    const comment = await post(`/api/issues/${issueId}/comments`, { body: 'Please adjust this' });
    expect(comment.status).toBe(201);
    await Bun.sleep(40);
    const detail = store.getIssue(issueId)!;
    expect(detail.status).toBe('todo');
    expect(detail.runs).toHaveLength(1);
    expect(detail.active_run).toBeNull();
    expect(detail.comments.some((item) => item.author_type === 'user' && item.body === 'Please adjust this')).toBe(true);
  });

  test('auto_run starts when an Agent is assigned to a To Do task', async () => {
    const project = (await post('/api/projects', { name: 'AutoMove', key: 'AMOV' })).data;
    const agent = (await post('/api/agents', { name: 'Runner', provider: 'custom', command: script })).data;
    const created = await post('/api/issues', {
      project_id: project.id,
      title: 'Todo auto task',
      status: 'todo',
      auto_run: true,
    });
    expect(created.status).toBe(201);
    expect(created.data.auto_run).toBe(true);
    await Bun.sleep(40);
    expect(store.listRuns(created.data.id)).toHaveLength(0);
    const assigned = await patch(`/api/issues/${created.data.id}`, { assignee_agent_id: agent.id });
    expect(assigned.status).toBe(200);
    await waitUntil(() => {
      const runs = store.listRuns(created.data.id);
      return runs.length === 1 && store.getRun(runs[0].id)!.status === 'succeeded';
    });
    expect(store.getIssue(created.data.id)!.status).toBe('in_review');
  });

  test('auto_run off waits for an explicit Start Agent click', async () => {
    const project = (await post('/api/projects', { name: 'Manual', key: 'MAN' })).data;
    const agent = (await post('/api/agents', { name: 'Runner', provider: 'custom', command: script })).data;
    const created = await post('/api/issues', {
      project_id: project.id,
      title: 'Manual task',
      status: 'todo',
      assignee_agent_id: agent.id,
      auto_run: false,
    });
    await Bun.sleep(60);
    expect(store.getIssue(created.data.id)!.auto_run).toBe(false);
    expect(store.listRuns(created.data.id)).toHaveLength(0);
  });

  test('auto_start requires an assigned todo issue and is opt-in', async () => {
    const appendOnly = await createProjectAgentIssue({ auto_start: false });
    await Bun.sleep(40);
    expect(store.listRuns(appendOnly.issue.id)).toHaveLength(0);
    expect(store.getIssue(appendOnly.issue.id)!.status).toBe('todo');

    const project = (await post('/api/projects', { name: 'Gate', key: 'GATE' })).data;
    const removedBacklog = await post('/api/issues', {
      project_id: project.id,
      title: 'Removed backlog status',
      status: 'backlog',
    });
    expect(removedBacklog.status).toBe(400);
    expect(removedBacklog.data.error).toContain('Invalid task status');

    const unassignedStart = await post('/api/issues', {
      project_id: project.id,
      title: 'Unassigned auto start',
      status: 'todo',
      auto_start: true,
    });
    expect(unassignedStart.status).toBe(400);
    expect(unassignedStart.data.error).toContain('Assign');
  });

  test('rejects illegal manual status transitions and active-run edits', async () => {
    const { issue } = await createProjectAgentIssue({ status: 'todo', auto_start: false });
    const toReview = await patch(`/api/issues/${issue.id}`, { status: 'in_review' });
    expect(toReview.status).toBe(400);
    expect(toReview.data.error).toContain('To Review');
    const toProgress = await patch(`/api/issues/${issue.id}`, { status: 'in_progress' });
    expect(toProgress.status).toBe(400);
    expect(toProgress.data.error).toContain('Start an Agent run');
    const toDone = await patch(`/api/issues/${issue.id}`, { status: 'done' });
    expect(toDone.status).toBe(400);
  });

  test('accept and reject endpoints close the review loop', async () => {    const { issue } = await createProjectAgentIssue({ auto_start: true });
    await waitUntil(() => {
      const runs = store.listRuns(issue.id);
      return runs.length === 1 && store.getRun(runs[0].id)!.status === 'succeeded';
    });
    expect(store.getIssue(issue.id)!.status).toBe('in_review');

    const rejected = await post(`/api/issues/${issue.id}/reject`, { comment: 'Please add unit tests' });
    expect(rejected.status).toBe(200);
    expect(rejected.data.status).toBe('todo');
    expect(rejected.data.comments.some((c: any) => c.author_type === 'user' && c.body.includes('Please add unit tests'))).toBe(true);

    const rerun = await post(`/api/issues/${issue.id}/run`, {});
    expect(rerun.status).toBe(201);
    await waitUntil(() => {
      const runs = store.listRuns(issue.id);
      return runs.length === 2 && store.getRun(runs[0].id)!.status === 'succeeded';
    });
    expect(store.getIssue(issue.id)!.status).toBe('in_review');

    const accepted = await post(`/api/issues/${issue.id}/accept`, {});
    expect(accepted.status).toBe(200);
    expect(accepted.data.status).toBe('done');
    expect((await post(`/api/issues/${issue.id}/accept`, {})).status).toBe(400);
    expect((await post(`/api/issues/${issue.id}/run`, {})).status).toBe(400);
  });

  test('manual run and cancel endpoints control an active run', async () => {
    const slowScript = join(tmp, 'slow.sh');
    writeFileSync(slowScript, '#!/bin/sh\necho started\nexec sleep 5\n', { mode: 0o755 });
    chmodSync(slowScript, 0o755);
    const slowRunner = new Runner({
      store,
      workspaceRoot: join(tmp, 'slow-workspaces'),
      timeoutMs: 10_000,
      onEvent: (event) => bus.emit(event),
    });
    const slowServer = startServer({ store, runner: slowRunner, bus, token: TOKEN, port: 0, version: '0.1.0-test' });
    try {
      const project = (await post('/api/projects', { name: 'Slow', key: 'SLOW' })).data;
      const agent = (await post('/api/agents', { name: 'Slow', provider: 'custom', command: slowScript })).data;
      const issue = (await post('/api/issues', { project_id: project.id, title: 'Manual', status: 'todo', assignee_agent_id: agent.id })).data;

      const started = await fetch(`${slowServer.url}/api/issues/${issue.id}/run`, {
        method: 'POST',
        headers: { 'x-litecode-token': TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(started.status).toBe(201);
      const run = (await started.json()) as any;
      expect(['queued', 'running']).toContain(run.status);
      await waitUntil(() => store.getRun(run.id)?.status === 'running');
      const locked = await patch(`/api/issues/${issue.id}`, { status: 'todo' });
      expect(locked.status).toBe(400);
      expect(locked.data.error).toContain('running');
      const titleEdit = await patch(`/api/issues/${issue.id}`, { title: 'Still editable' });
      expect(titleEdit.status).toBe(200);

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

  test('cancel-task marks the task without changing status and uncancel clears it', async () => {
    const { issue } = await createProjectAgentIssue();
    expect(issue.canceled_at).toBeNull();

    const canceled = await post(`/api/issues/${issue.id}/cancel-task`, {});
    expect(canceled.status).toBe(200);
    expect(canceled.data.canceled_at).toBeTruthy();
    expect(canceled.data.status).toBe('todo');

    const edited = await patch(`/api/issues/${issue.id}`, { title: 'Edited while canceled' });
    expect(edited.status).toBe(200);
    expect(edited.data.canceled_at).toBe(canceled.data.canceled_at);
    expect(edited.data.status).toBe('todo');

    const cleared = await post(`/api/issues/${issue.id}/uncancel`, {});
    expect(cleared.status).toBe(200);
    expect(cleared.data.canceled_at).toBeNull();

    expect((await post('/api/issues/missing/cancel-task', {})).status).toBe(404);
    expect((await post('/api/issues/missing/uncancel', {})).status).toBe(404);
  });

  test('cancel-task stops an active run and starting a new run clears the mark', async () => {
    const slowScript = join(tmp, 'slow-cancel-task.sh');
    writeFileSync(slowScript, '#!/bin/sh\necho started\nexec sleep 5\n', { mode: 0o755 });
    chmodSync(slowScript, 0o755);
    const slowRunner = new Runner({
      store,
      workspaceRoot: join(tmp, 'slow-cancel-task-workspaces'),
      timeoutMs: 10_000,
      onEvent: (event) => bus.emit(event),
    });
    const slowServer = startServer({ store, runner: slowRunner, bus, token: TOKEN, port: 0, version: '0.1.0-test' });
    try {
      const project = (await post('/api/projects', { name: 'CancelTask', key: 'CTK' })).data;
      const agent = (await post('/api/agents', { name: 'Slow', provider: 'custom', command: slowScript })).data;
      const issue = (await post('/api/issues', { project_id: project.id, title: 'Cancel me', status: 'todo', assignee_agent_id: agent.id })).data;

      const started = await fetch(`${slowServer.url}/api/issues/${issue.id}/run`, {
        method: 'POST',
        headers: { 'x-litecode-token': TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(started.status).toBe(201);
      const run = (await started.json()) as any;
      await waitUntil(() => store.getRun(run.id)?.status === 'running');

      const canceled = await fetch(`${slowServer.url}/api/issues/${issue.id}/cancel-task`, {
        method: 'POST',
        headers: { 'x-litecode-token': TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(canceled.status).toBe(200);
      await slowRunner.waitForIdle();
      const detail = store.getIssue(issue.id)!;
      expect(detail.runs[0].status).toBe('canceled');
      expect(detail.status).toBe('todo');
      expect(detail.canceled_at).not.toBeNull();

      const rerun = await fetch(`${slowServer.url}/api/issues/${issue.id}/run`, {
        method: 'POST',
        headers: { 'x-litecode-token': TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(rerun.status).toBe(201);
      expect(store.getIssue(issue.id)!.canceled_at).toBeNull();
    } finally {
      slowRunner.cancelAll();
      await slowRunner.waitForIdle();
      slowServer.stop();
    }
  });

  test('records a system comment when auto-start cannot begin', async () => {
    const project = (await post('/api/projects', { name: 'BadRepo', key: 'BAD', repo_path: '/definitely/missing/repo' })).data;
    const agent = (await post('/api/agents', { name: 'Builder', provider: 'claude' })).data;
    const created = await post('/api/issues', {
      project_id: project.id,
      title: 'Bad repo issue',
      status: 'todo',
      assignee_agent_id: agent.id,
      auto_start: true,
    });
    expect(created.status).toBe(201);
    expect(created.data.status).toBe('todo');
    expect(created.data.runs).toHaveLength(0);
    expect(created.data.comments.some((c: any) => c.author_type === 'system' && c.body.includes('Auto-run could not start'))).toBe(true);
  });

  test('uploads screenshot attachments, serves them with auth, and links them in comments and reject feedback', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const form = new FormData();
    form.append('file', new File([png], 'shot.png', { type: 'image/png' }));
    const upload = await fetch(`${server.url}/api/attachments`, {
      method: 'POST',
      headers: { 'x-litecode-token': TOKEN },
      body: form,
    });
    expect(upload.status).toBe(201);
    const attachment = (await upload.json()) as any;
    expect(attachment.name).toBe('shot.png');
    expect(attachment.mime).toBe('image/png');

    expect((await fetch(`${server.url}/api/attachments/${attachment.id}`)).status).toBe(401);
    const viaHeader = await fetch(`${server.url}/api/attachments/${attachment.id}`, {
      headers: { 'x-litecode-token': TOKEN },
    });
    expect(viaHeader.status).toBe(200);
    expect(viaHeader.headers.get('content-type')).toBe('image/png');
    expect(Array.from(new Uint8Array(await viaHeader.arrayBuffer()))).toEqual(Array.from(png));
    const viaQuery = await fetch(`${server.url}/api/attachments/${attachment.id}?token=${TOKEN}`);
    expect(viaQuery.status).toBe(200);

    const { issue } = await createProjectAgentIssue({ auto_start: true });
    await waitUntil(() => {
      const runs = store.listRuns(issue.id);
      return runs.length === 1 && store.getRun(runs[0].id)!.status === 'succeeded';
    });
    expect(store.getIssue(issue.id)!.status).toBe('in_review');

    const rejected = await post(`/api/issues/${issue.id}/reject`, {
      comment: 'Adjust as shown in the screenshot',
      attachment_ids: [attachment.id],
    });
    expect(rejected.status).toBe(200);
    expect(rejected.data.status).toBe('todo');
    const feedback = rejected.data.comments.filter((c: any) => c.author_type === 'user').pop();
    expect(feedback.body).toContain('Adjust as shown in the screenshot');
    expect(feedback.attachments.map((item: any) => item.id)).toEqual([attachment.id]);

    const detail = await api(`/api/issues/${issue.id}`);
    const stored = detail.data.comments.find((c: any) => c.id === feedback.id);
    expect(stored.attachments[0].name).toBe('shot.png');
  });

  test('manages custom runtimes and exposes them as assignable providers', async () => {
    const created = await post('/api/custom-runtimes', {
      name: 'Manual Agent',
      command: script,
      args: ['--flag'],
      description: 'my wrapper',
    });
    expect(created.status).toBe(201);
    const runtime = created.data;
    const providerId = `custom:${runtime.id}`;
    const bootstrap = await api('/api/bootstrap');
    expect(bootstrap.data.custom_runtimes.some((item: any) => item.id === runtime.id)).toBe(true);
    const detected = bootstrap.data.providers.find((item: any) => item.id === providerId);
    expect(detected).toBeTruthy();
    expect(detected.installed).toBe(true);
    expect(detected.manual).toBe(true);

    const agent = await post('/api/agents', { name: 'Manual', provider: providerId });
    expect(agent.status).toBe(201);
    expect((await del(`/api/custom-runtimes/${runtime.id}`)).status).toBe(400);
    await del(`/api/agents/${agent.data.id}`);

    const patched = await patch(`/api/custom-runtimes/${runtime.id}`, { name: 'Manual Agent 2' });
    expect(patched.status).toBe(200);
    expect(patched.data.name).toBe('Manual Agent 2');
    expect((await del(`/api/custom-runtimes/${runtime.id}`)).status).toBe(200);
    expect((await api('/api/custom-runtimes')).data).toEqual([]);

    expect((await post('/api/providers/custom/install', {})).status).toBe(400);
    expect((await post('/api/providers/not-a-runtime/install', {})).status).toBe(404);
    expect((await post('/api/providers/not-a-runtime/refresh-login', {})).status).toBe(404);
    expect((await post('/api/providers/custom/refresh-login', {})).status).toBe(404);
    const refreshed = await post('/api/providers/gemini/refresh-login', {});
    expect(refreshed.status).toBe(200);
    expect(refreshed.data.id).toBe('gemini');
    const rechecked = await post('/api/providers/refresh', {});
    expect(rechecked.status).toBe(200);
    expect(Array.isArray(rechecked.data)).toBe(true);
    expect(rechecked.data.some((provider: any) => provider.id === 'custom' && provider.installed)).toBe(true);
  });

  test('manages skills, imports local skills and binds them to agents', async () => {
    const skill = await post('/api/skills', { name: 'helper', description: 'helps', content: '# Helper' });
    expect(skill.status).toBe(201);
    expect(skill.data.name).toBe('helper');
    const duplicate = await post('/api/skills', { name: 'Helper' });
    expect(duplicate.status).toBe(400);

    const patched = await api(`/api/skills/${skill.data.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'updated' }),
    });
    expect(patched.status).toBe(200);
    expect(patched.data.description).toBe('updated');

    const agent = (await post('/api/agents', { name: 'Skillful', provider: 'codebuddy', skill_ids: [skill.data.id] })).data;
    expect(agent.skills.map((item: any) => item.name)).toEqual(['helper']);
    const updated = await api(`/api/agents/${agent.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skill_ids: [] }),
    });
    expect(updated.data.skills).toEqual([]);

    const home = join(tmp, 'skill-home');
    const skillDir = join(home, '.agents', 'skills', 'local-helper');
    mkdirSync(join(skillDir, 'scripts'), { recursive: true });
    writeFileSync(join(skillDir, 'SKILL.md'), '---\nname: local-helper\ndescription: from disk\n---\n# Local\n');
    writeFileSync(join(skillDir, 'scripts', 'run.sh'), 'echo ok\n');
    const previousSkillsHome = process.env.LITECODE_SKILLS_HOME;
    process.env.LITECODE_SKILLS_HOME = home;
    try {
      const local = await api('/api/skills/local');
      expect(local.status).toBe(200);
      const found = local.data.find((item: any) => item.name === 'local-helper');
      expect(found).toBeTruthy();
      expect(found.file_count).toBe(2);
      const imported = await post('/api/skills/import', { source_path: found.source_path });
      expect(imported.status).toBe(201);
      expect(imported.data.name).toBe('local-helper');
      expect(imported.data.file_count).toBe(1);
    } finally {
      if (previousSkillsHome === undefined) delete process.env.LITECODE_SKILLS_HOME;
      else process.env.LITECODE_SKILLS_HOME = previousSkillsHome;
    }

    const deleted = await api(`/api/skills/${skill.data.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    const missing = await api(`/api/skills/${skill.data.id}`);
    expect(missing.status).toBe(404);
  });

  test('returns task-scoped git changes including committed files', async () => {
    const repo = join(tmp, 'task-git');
    mkdirSync(repo, { recursive: true });
    const runGit = async (args: string[]) => {
      const proc = Bun.spawn({ cmd: ['git', '-C', repo, ...args], stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
      const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
      if (code !== 0) throw new Error(stderr);
    };
    await runGit(['init']);
    await runGit(['config', 'user.email', 'test@example.com']);
    await runGit(['config', 'user.name', 'Test']);
    writeFileSync(join(repo, 'base.txt'), 'base\n');
    await runGit(['add', 'base.txt']);
    await runGit(['commit', '-m', 'init']);
    const head = Bun.spawnSync({ cmd: ['git', '-C', repo, 'rev-parse', 'HEAD'], stdout: 'pipe' });
    const baseCommit = head.stdout.toString().trim();

    const project = (await post('/api/projects', { name: 'Repo', key: 'REPO', repo_path: repo })).data;
    const issue = (await post('/api/issues', { project_id: project.id, title: 'Change files' })).data;
    store.setIssueGitBaseline(issue.id, baseCommit, []);
    mkdirSync(join(repo, 'drafts'), { recursive: true });
    writeFileSync(join(repo, 'drafts', 'post.md'), 'hello\n');
    await runGit(['add', '-A']);
    await runGit(['commit', '-m', 'task']);

    const changes = await api(`/api/issues/${issue.id}/changes`);
    expect(changes.status).toBe(200);
    expect(changes.data.files.map((file: any) => file.path)).toEqual(['drafts/post.md']);
    const diff = await api(`/api/issues/${issue.id}/changes/file?path=${encodeURIComponent('drafts/post.md')}`);
    expect(diff.status).toBe(200);
    expect(diff.data.diff).toContain('+hello');
  });

  test('browses and previews workspace files for a task', async () => {
    const workspace = join(tmp, 'artifact-workspace');
    mkdirSync(join(workspace, 'deliverables'), { recursive: true });
    writeFileSync(join(workspace, 'deliverables', 'report.md'), '# Report\n\nAll good.\n');
    writeFileSync(join(workspace, 'deliverables', 'hero.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));

    const project = (await post('/api/projects', { name: 'Artifacts', key: 'ART', repo_path: workspace })).data;
    const issue = (await post('/api/issues', { project_id: project.id, title: 'Produce deliverables' })).data;

    const listing = await api(`/api/issues/${issue.id}/files`);
    expect(listing.status).toBe(200);
    expect(listing.data.available).toBe(true);
    expect(listing.data.entries.map((entry: any) => entry.path)).toEqual(['deliverables']);

    const nested = await api(`/api/issues/${issue.id}/files?path=deliverables`);
    expect(nested.data.entries.map((entry: any) => entry.path)).toEqual(['deliverables/hero.png', 'deliverables/report.md']);

    const content = await api(`/api/issues/${issue.id}/files/content?path=${encodeURIComponent('deliverables/report.md')}`);
    expect(content.status).toBe(200);
    expect(content.data.kind).toBe('markdown');
    expect(content.data.content).toContain('All good.');

    const image = await api(`/api/issues/${issue.id}/files/content?path=${encodeURIComponent('deliverables/hero.png')}`);
    expect(image.data.kind).toBe('image');
    expect(image.data.mime).toBe('image/png');

    const search = await api(`/api/issues/${issue.id}/files/search?q=report`);
    expect(search.status).toBe(200);
    expect(search.data.results.map((entry: any) => entry.path)).toEqual(['deliverables/report.md']);

    const rawUrl = `${server.url}/api/issues/${issue.id}/files/raw?path=${encodeURIComponent('deliverables/hero.png')}&token=${TOKEN}`;
    expect((await fetch(`${server.url}/api/issues/${issue.id}/files/raw?path=deliverables/hero.png`)).status).toBe(401);
    const raw = await fetch(rawUrl);
    expect(raw.status).toBe(200);
    expect(raw.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await raw.arrayBuffer())[0]).toBe(0x89);

    const traversal = await api(`/api/issues/${issue.id}/files/content?path=${encodeURIComponent('../escape.txt')}`);
    expect(traversal.status).toBe(200);
    expect(traversal.data.available).toBe(false);
    const rawTraversal = await fetch(
      `${server.url}/api/issues/${issue.id}/files/raw?path=${encodeURIComponent('../escape.txt')}&token=${TOKEN}`,
    );
    expect(rawTraversal.status).toBe(400);
  });

  test('returns git changes for projects bound to a repository', async () => {
    const repo = join(tmp, 'repo');
    mkdirSync(repo, { recursive: true });
    const git = async (args: string[]) => {
      const proc = Bun.spawn({ cmd: ['git', '-C', repo, ...args], stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
      const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
      if (code !== 0) throw new Error(stderr);
    };
    await git(['init']);
    await git(['config', 'user.email', 'test@example.com']);
    await git(['config', 'user.name', 'Litecode Test']);
    writeFileSync(join(repo, 'main.txt'), 'before\n');
    await git(['add', 'main.txt']);
    await git(['commit', '-m', 'init']);
    writeFileSync(join(repo, 'main.txt'), 'after\n');
    writeFileSync(join(repo, 'fresh.txt'), 'hello fresh\n');

    const project = (await post('/api/projects', { name: 'Git Project', key: 'GIT', repo_path: repo })).data;
    const changes = await api(`/api/projects/${project.id}/changes`);
    expect(changes.status).toBe(200);
    expect(changes.data.available).toBe(true);
    expect(changes.data.files.some((file: any) => file.path === 'main.txt' && file.status === 'M')).toBe(true);
    expect(changes.data.files.some((file: any) => file.path === 'fresh.txt' && file.untracked)).toBe(true);
    const fileDiff = await api(`/api/projects/${project.id}/changes/file?path=${encodeURIComponent('main.txt')}`);
    expect(fileDiff.status).toBe(200);
    expect(fileDiff.data.available).toBe(true);
    expect(fileDiff.data.diff).toContain('-before');
    expect(fileDiff.data.diff).toContain('+after');
    const untrackedDiff = await api(
      `/api/projects/${project.id}/changes/file?path=${encodeURIComponent('fresh.txt')}`,
    );
    expect(untrackedDiff.status).toBe(200);
    expect(untrackedDiff.data.diff).toContain('+hello fresh');

    const plain = (await post('/api/projects', { name: 'Plain', key: 'PLAIN' })).data;
    const workspaceDir = join(tmp, 'workspaces', plain.id);
    writeFileSync(join(workspaceDir, 'note.txt'), 'workspace file\n');
    const unavailable = await api(`/api/projects/${plain.id}/changes`);
    expect(unavailable.status).toBe(200);
    expect(unavailable.data.available).toBe(false);
    expect(unavailable.data.reason).toBe('not_git_repo');
    expect(existsSync(join(workspaceDir, '.git'))).toBe(false);

    const plainDir = join(tmp, 'plain-folder');
    mkdirSync(plainDir, { recursive: true });
    writeFileSync(join(plainDir, 'draft.md'), 'draft\n');
    const noGit = (await post('/api/projects', { name: 'No Git', key: 'NOGIT', repo_path: plainDir })).data;
    expect(existsSync(join(plainDir, '.git'))).toBe(false);
    expect((await api(`/api/projects/${noGit.id}/changes`)).data.reason).toBe('not_git_repo');

    const gitProject = (
      await post('/api/projects', { name: 'Git Enabled', key: 'GITON', repo_path: plainDir, git_enabled: true })
    ).data;
    expect(gitProject.git_enabled).toBe(true);
    expect(existsSync(join(plainDir, '.git'))).toBe(true);
    const gitChanges = await api(`/api/projects/${gitProject.id}/changes`);
    expect(gitChanges.status).toBe(200);
    expect(gitChanges.data.available).toBe(true);
    expect(gitChanges.data.files.some((file: any) => file.path === 'draft.md' && file.untracked)).toBe(true);
  });
});
