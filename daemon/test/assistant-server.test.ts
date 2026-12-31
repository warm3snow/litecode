import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AssistantService } from '../src/assistant';
import { EventBus } from '../src/bus';
import { Runner, type RunnerEvent } from '../src/runner';
import { Scheduler } from '../src/scheduler';
import { startServer, type ServerHandle } from '../src/server';
import { Store } from '../src/store';

const TOKEN = 'assistant-token';

let store: Store;
let runner: Runner;
let assistant: AssistantService;
let server: ServerHandle;
let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'litecode-assistant-server-'));
  store = new Store(':memory:', { attachmentsDir: join(tmp, 'attachments') });
  const bus = new EventBus<RunnerEvent>();
  runner = new Runner({
    store,
    workspaceRoot: join(tmp, 'workspaces'),
    timeoutMs: 10_000,
    onEvent: (event) => bus.emit(event),
  });
  assistant = new AssistantService({
    store,
    workspaceRoot: join(tmp, 'assistant'),
    timeoutMs: 10_000,
    onEvent: (event) => bus.emit(event),
  });
  const scheduler = new Scheduler({ store, runner, onEvent: (event) => bus.emit(event) });
  server = startServer({ store, runner, bus, token: TOKEN, port: 0, version: '0.1.0-test', assistant, scheduler });
});

afterEach(async () => {
  runner.cancelAll();
  assistant.cancelAll();
  await Promise.all([runner.waitForIdle(), assistant.waitForIdle()]);
  server.stop();
  store.close();
  rmSync(tmp, { recursive: true, force: true });
});

async function api<T = any>(path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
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

async function waitUntil(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil timed out');
    await Bun.sleep(20);
  }
}

function makeScript(name: string, body: string): string {
  const path = join(tmp, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  chmodSync(path, 0o755);
  return path;
}

describe('assistant and automation API', () => {
  test('bootstrap includes assistant and automation state and agents expose the default flag', async () => {
    const bootstrap = await api('/api/bootstrap');
    expect(bootstrap.status).toBe(200);
    expect(bootstrap.data.automations).toEqual([]);
    expect(bootstrap.data.assistant_settings).toBeTruthy();
    expect(bootstrap.data.assistant_conversations).toEqual([]);

    const first = await api('/api/agents', {
      method: 'POST',
      body: JSON.stringify({ name: 'First', provider: 'claude' }),
    });
    expect(first.data.is_default).toBe(false);
    const second = await api('/api/agents', {
      method: 'POST',
      body: JSON.stringify({ name: 'Second', provider: 'codex', is_default: true }),
    });
    expect(second.data.is_default).toBe(true);
    const agents = await api('/api/agents');
    expect(agents.data.filter((agent: any) => agent.is_default).map((agent: any) => agent.name)).toEqual(['Second']);
    expect(store.getDefaultAgent()!.id).toBe(second.data.id);
  });

  test('automation CRUD and run now create an auto-running task', async () => {
    const script = makeScript('agent.sh', 'cat > /dev/null\necho "published"');
    const project = store.createProject({ name: 'Blog', key: 'BLOG' });
    const agent = store.createAgent({ name: 'Writer', provider: 'custom', command: script });
    store.updateAgent(agent.id, { is_default: true });

    const created = await api('/api/automations', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Daily article',
        prompt: 'Write and publish today article',
        schedule_type: 'interval',
        schedule_value: '3600000',
        project_id: project.id,
      }),
    });
    expect(created.status).toBe(201);
    expect(created.data.enabled).toBe(true);
    expect(created.data.next_run_at).toBeNumber();

    const paused = await api(`/api/automations/${created.data.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: false }),
    });
    expect(paused.data.enabled).toBe(false);
    expect(paused.data.next_run_at).toBeNull();

    const resumed = await api(`/api/automations/${created.data.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: true, name: 'Hourly article' }),
    });
    expect(resumed.data.name).toBe('Hourly article');
    expect(resumed.data.enabled).toBe(true);

    const run = await api(`/api/automations/${created.data.id}/run`, { method: 'POST', body: '{}' });
    expect(run.status).toBe(201);
    expect(run.data.title).toBe('Hourly article');
    expect(run.data.assignee_agent_id).toBe(agent.id);
    expect(run.data.auto_run).toBe(true);
    expect(run.data.automation_id).toBe(created.data.id);
    await waitUntil(() => store.getIssue(run.data.id)?.status === 'in_review');
    expect(store.getIssue(run.data.id)!.comments.some((comment) => comment.body.includes('published'))).toBe(true);

    const deleted = await api(`/api/automations/${created.data.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    expect(store.listAutomations()).toHaveLength(0);
  });

  test('assistant settings, conversations, streaming replies, and natural-language automation creation', async () => {
    const project = store.createProject({ name: 'Blog', key: 'BLOG' });
    const script = makeScript(
      'assistant.sh',
      `cat > /dev/null
echo 'Setting that up now.'
echo '\`\`\`litecode-automation'
echo '{"action":"create","name":"Daily article","schedule":{"type":"cron","value":"0 9 * * *"},"prompt":"Write today article","project":"Blog"}'
echo '\`\`\`'`,
    );
    const agent = store.createAgent({ name: 'Writer', provider: 'custom', command: script, is_default: true });

    const settings = await api('/api/assistant/settings', {
      method: 'PATCH',
      body: JSON.stringify({ soul: 'Be helpful.', memory: 'User runs a blog.', model: 'test-model' }),
    });
    expect(settings.status).toBe(200);
    expect(settings.data.memory).toBe('User runs a blog.');
    expect(settings.data.agent_id).toBeNull();

    const conversation = await api('/api/assistant/conversations', { method: 'POST', body: '{}' });
    expect(conversation.status).toBe(201);
    const conversationId = conversation.data.id;

    const sent = await api(`/api/assistant/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content: 'Create a daily article automation at 9am' }),
    });
    expect(sent.status).toBe(201);
    expect(sent.data.userMessage.role).toBe('user');
    expect(sent.data.assistantMessage.status).toBe('streaming');

    await waitUntil(() => {
      const detail = store.getAssistantConversation(conversationId);
      const assistantMessage = detail?.messages.find((message) => message.role === 'assistant');
      return assistantMessage?.status === 'done';
    });

    const detail = await api(`/api/assistant/conversations/${conversationId}`);
    expect(detail.data.messages.some((message: any) => message.role === 'system' && message.content.includes('Created automation "Daily article"'))).toBe(true);
    expect(detail.data.messages.find((message: any) => message.role === 'assistant').content).toContain('Setting that up now.');
    const automations = await api('/api/automations');
    expect(automations.data).toHaveLength(1);
    expect(automations.data[0].name).toBe('Daily article');
    expect(automations.data[0].project_id).toBe(project.id);
    expect(automations.data[0].agent_id).toBeNull();
    expect(automations.data[0].project?.name).toBe('Blog');
    expect(store.getDefaultAgent()!.id).toBe(agent.id);

    const list = await api('/api/assistant/conversations');
    expect(list.data.map((item: any) => item.id)).toContain(conversationId);
    const removed = await api(`/api/assistant/conversations/${conversationId}`, { method: 'DELETE' });
    expect(removed.status).toBe(200);
    expect(store.getAssistantConversation(conversationId)).toBeNull();
  });

  test('assistant API queues messages, removes queued items, rewinds, and clears context', async () => {
    const script = makeScript('assistant-session.sh', 'cat > /dev/null\nsleep 0.2\necho "Done."');
    store.createAgent({ name: 'Worker', provider: 'custom', command: script, is_default: true });
    const conversation = await api('/api/assistant/conversations', { method: 'POST', body: '{}' });
    const id = conversation.data.id;

    const first = await api(`/api/assistant/conversations/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content: 'First' }),
    });
    expect(first.status).toBe(201);
    expect(first.data.userMessage.role).toBe('user');

    const queued = await api(`/api/assistant/conversations/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content: 'Queued follow-up', mode: 'queue' }),
    });
    expect(queued.status).toBe(201);
    expect(queued.data.queued).toBe(true);
    expect(queued.data.queue).toHaveLength(1);
    const itemId = queued.data.item.id;

    const detailWithQueue = await api(`/api/assistant/conversations/${id}`);
    expect(detailWithQueue.data.queue).toHaveLength(1);

    const removed = await api(`/api/assistant/conversations/${id}/queue/${itemId}`, { method: 'DELETE' });
    expect(removed.status).toBe(200);
    expect(removed.data.removed).toBe(true);
    expect(removed.data.queue).toEqual([]);

    const steer = await api(`/api/assistant/conversations/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content: 'Steer follow-up', mode: 'steer' }),
    });
    expect(steer.status).toBe(201);
    expect(steer.data.queued).toBe(true);

    await waitUntil(() => {
      const detail = store.getAssistantConversation(id);
      const users = detail?.messages.filter((message) => message.role === 'user') ?? [];
      const assistants = detail?.messages.filter((message) => message.role === 'assistant') ?? [];
      return users.length === 2 && assistants.length === 2 && assistants.every((message) => message.status === 'done');
    });

    const busy = await api(`/api/assistant/conversations/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content: 'Blocked', mode: 'invalid' }),
    });
    expect(busy.status).toBe(400);

    const detail = await api(`/api/assistant/conversations/${id}`);
    const steerUser = detail.data.messages.filter((message: any) => message.role === 'user')[1];
    const rewound = await api(`/api/assistant/conversations/${id}/rewind`, {
      method: 'POST',
      body: JSON.stringify({ messageId: steerUser.id }),
    });
    expect(rewound.status).toBe(200);
    expect(rewound.data.messages.filter((message: any) => message.role === 'user').map((message: any) => message.content)).toEqual([
      'First',
    ]);
    expect(store.getAssistantConversationSession(id)).toBeNull();

    const cleared = await api(`/api/assistant/conversations/${id}/clear`, { method: 'POST', body: '{}' });
    expect(cleared.status).toBe(200);
    expect(cleared.data.messages).toEqual([]);
    expect(cleared.data.queue).toEqual([]);
    expect(store.getAssistantConversationSession(id)).toBeNull();
  });

  test('cancel endpoint clears stale streaming replies', async () => {
    const conversation = store.createAssistantConversation();
    store.addAssistantMessage(conversation.id, { role: 'assistant', content: 'Partial', status: 'streaming' });
    const canceled = await api(`/api/assistant/conversations/${conversation.id}/cancel`, {
      method: 'POST',
      body: '{}',
    });
    expect(canceled.status).toBe(200);
    expect(canceled.data.canceled).toBe(true);
    const detail = store.getAssistantConversation(conversation.id)!;
    expect(detail.messages[0].status).toBe('error');
    expect(detail.messages[0].content).toBe('Canceled');
  });
});
