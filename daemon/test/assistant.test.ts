import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AssistantService, parseAssistantDirectives } from '../src/assistant';
import { Store } from '../src/store';

let store: Store;
let tmp: string;
let services: AssistantService[];

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'litecode-assistant-'));
  store = new Store(':memory:', { attachmentsDir: join(tmp, 'attachments') });
  services = [];
});

afterEach(() => {
  for (const service of services) service.cancelAll();
  store.close();
  rmSync(tmp, { recursive: true, force: true });
});

function makeScript(name: string, body: string): string {
  const path = join(tmp, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  chmodSync(path, 0o755);
  return path;
}

function makeService(script: string, env: Record<string, string> = {}): AssistantService {
  const service = new AssistantService({
    store,
    workspaceRoot: join(tmp, 'assistant'),
    timeoutMs: 10_000,
    env,
  });
  services.push(service);
  return service;
}

describe('parseAssistantDirectives', () => {
  test('extracts automation and memory blocks and strips them from display text', () => {
    const raw = [
      'Sure, I will set that up.',
      '```litecode-automation',
      '{"action":"create","name":"Daily","schedule":{"type":"cron","value":"0 9 * * *"},"prompt":"Write"}',
      '```',
      '```litecode-memory',
      '{"content":"Prefers morning posts"}',
      '```',
    ].join('\n');
    const parsed = parseAssistantDirectives(raw);
    expect(parsed.cleanedContent).toBe('Sure, I will set that up.');
    expect(parsed.automations).toHaveLength(1);
    expect(parsed.memories).toEqual(['Prefers morning posts']);
    expect(parsed.errors).toEqual([]);
  });

  test('reports invalid JSON directives without throwing', () => {
    const parsed = parseAssistantDirectives('Hello\n```litecode-automation\nnot-json\n```');
    expect(parsed.cleanedContent).toBe('Hello');
    expect(parsed.automations).toHaveLength(0);
    expect(parsed.errors[0]).toContain('Invalid automation directive');
  });
});

describe('AssistantService', () => {
  test('injects soul and memory, streams a reply, and creates automations from directives', async () => {
    const project = store.createProject({ name: 'Blog', key: 'BLOG' });
    const promptFile = join(tmp, 'prompt.txt');
    const script = makeScript(
      'assistant.sh',
      `cat > "${promptFile}"
cat <<'EOF'
Sure, I created the automation and remembered your preference.
\`\`\`litecode-automation
{"action":"create","name":"Daily article","schedule":{"type":"cron","value":"0 9 * * *"},"prompt":"Write and publish today's article","project":"Blog"}
\`\`\`
\`\`\`litecode-memory
{"content":"Prefers concise replies"}
\`\`\`
EOF`,
    );
    const agent = store.createAgent({ name: 'Writer', provider: 'custom', command: script });
    store.updateAssistantSettings({ soul: 'You are a calm editor.', memory: 'User writes about AI.' });
    const service = makeService(script);
    const conversation = store.createAssistantConversation();
    await service.sendMessage(conversation.id, 'Every morning at 9 write and publish an article');
    await service.waitForIdle();

    const detail = store.getAssistantConversation(conversation.id)!;
    expect(detail.title).toContain('Every morning');
    const assistant = detail.messages.find((message) => message.role === 'assistant')!;
    expect(assistant.status).toBe('done');
    expect(assistant.content).toContain('Sure, I created the automation');
    expect(assistant.content).not.toContain('litecode-automation');
    const system = detail.messages.find((message) => message.role === 'system')!;
    expect(system.content).toContain('Created automation "Daily article"');
    expect(system.content).toContain('Saved to memory');

    const automations = store.listAutomations();
    expect(automations).toHaveLength(1);
    expect(automations[0].name).toBe('Daily article');
    expect(automations[0].project_id).toBe(project.id);
    expect(automations[0].agent_id).toBeNull();
    expect(automations[0].schedule_type).toBe('cron');
    expect(automations[0].schedule_value).toBe('0 9 * * *');
    expect(store.getAssistantSettings().memory).toContain('User writes about AI.');
    expect(store.getAssistantSettings().memory).toContain('Prefers concise replies');

    const prompt = readFileSync(promptFile, 'utf8');
    expect(prompt).toContain('You are a calm editor.');
    expect(prompt).toContain('User writes about AI.');
    expect(prompt).toContain('Daily article');
    expect(prompt).toContain('## Projects');
    expect(prompt).toContain(agent.name);
    expect(prompt).toContain('litecode-automation');
  });

  test('updates and deletes automations from directives and uses the assistant model override', async () => {
    const project = store.createProject({ name: 'Blog', key: 'BLOG' });
    const agent = store.createAgent({ name: 'Writer', provider: 'custom', command: '/bin/sh', model: 'base-model' });
    const promptFile = join(tmp, 'prompt2.txt');
    const script = makeScript(
      'assistant2.sh',
      `cat > "${promptFile}"
echo 'Updated.'
echo '\`\`\`litecode-automation'
echo '{"action":"update","name":"Daily","prompt":"New prompt","enabled":false}'
echo '\`\`\`'
echo '\`\`\`litecode-automation'
echo '{"action":"delete","name":"Old"}'
echo '\`\`\`'`,
    );
    store.updateAgent(agent.id, { command: script });
    const keep = store.createAutomation({
      name: 'Daily',
      prompt: 'Old prompt',
      schedule_type: 'interval',
      schedule_value: '60000',
      project_id: project.id,
    });
    store.createAutomation({
      name: 'Old',
      prompt: 'Remove me',
      schedule_type: 'interval',
      schedule_value: '60000',
      project_id: project.id,
    });
    store.updateAssistantSettings({ agent_id: agent.id, model: 'override-model' });
    const service = makeService(script);
    const conversation = store.createAssistantConversation();
    await service.sendMessage(conversation.id, 'Pause Daily and delete Old');
    await service.waitForIdle();

    const updated = store.getAutomation(keep.id)!;
    expect(updated.prompt).toBe('New prompt');
    expect(updated.enabled).toBe(false);
    expect(store.listAutomations().map((item) => item.name)).toEqual(['Daily']);
    expect(readFileSync(promptFile, 'utf8')).toContain('## Soul');
  });

  test('reports a clear error when no agent exists', async () => {
    const service = makeService('/bin/sh');
    const conversation = store.createAssistantConversation();
    await service.sendMessage(conversation.id, 'Hello');
    await service.waitForIdle();
    const detail = store.getAssistantConversation(conversation.id)!;
    const assistant = detail.messages.find((message) => message.role === 'assistant')!;
    expect(assistant.status).toBe('error');
    expect(assistant.content).toContain('No Agent is available');
  });

  test('queues messages while busy, prioritizes steer, and removes queued items', async () => {
    const script = makeScript('assistant-queue.sh', 'cat > /dev/null\nsleep 0.25\necho "Done."');
    store.createAgent({ name: 'Worker', provider: 'custom', command: script, is_default: true });
    const service = makeService(script);
    const conversation = store.createAssistantConversation();

    const first = await service.sendMessage(conversation.id, 'first');
    expect('queued' in first).toBe(false);
    const queued = await service.sendMessage(conversation.id, 'steer later', 'queue');
    expect('queued' in queued && queued.queued).toBe(true);
    const steer = await service.sendMessage(conversation.id, 'steer now', 'steer');
    expect('queued' in steer && steer.queued).toBe(true);
    expect(service.queueItems(conversation.id).map((item) => item.text)).toEqual(['steer later', 'steer now']);
    await expect(service.sendMessage(conversation.id, 'no mode')).rejects.toThrow('still responding');

    await service.waitForIdle();
    const detail = store.getAssistantConversation(conversation.id)!;
    expect(detail.messages.filter((message) => message.role === 'user').map((message) => message.content)).toEqual([
      'first',
      'steer now',
      'steer later',
    ]);
    expect(detail.messages.filter((message) => message.role === 'assistant').every((message) => message.status === 'done')).toBe(true);
    expect(service.queueItems(conversation.id)).toEqual([]);

    await service.sendMessage(conversation.id, 'fourth');
    const removable = await service.sendMessage(conversation.id, 'remove me', 'queue');
    expect('queued' in removable && removable.queued).toBe(true);
    const itemId = 'queued' in removable && removable.queued ? removable.item.id : '';
    expect(service.removeQueued(conversation.id, itemId)).toBe(true);
    expect(service.queueItems(conversation.id)).toEqual([]);
    await service.waitForIdle();
    const after = store.getAssistantConversation(conversation.id)!;
    expect(after.messages.some((message) => message.content === 'remove me')).toBe(false);
  });

  test('rewinds to before a user message, detaches the session, and replays retained history', async () => {
    const promptLog = join(tmp, 'prompt-log.txt');
    const script = makeScript(
      'assistant-rewind.sh',
      `cat >> "${promptLog}"
printf '\\n---\\n' >> "${promptLog}"
echo "Reply"`,
    );
    store.createAgent({ name: 'Worker', provider: 'custom', command: script, is_default: true });
    const service = makeService(script);
    const conversation = store.createAssistantConversation();

    await service.sendMessage(conversation.id, 'First question');
    await service.waitForIdle();
    await service.sendMessage(conversation.id, 'Second question');
    await service.waitForIdle();
    store.setAssistantConversationSession(conversation.id, 'native-session-1');
    const before = store.getAssistantConversation(conversation.id)!;
    const secondUser = before.messages.filter((message) => message.role === 'user')[1];
    expect(store.getAssistantConversationSession(conversation.id)).toBe('native-session-1');

    const rewound = service.rewind(conversation.id, secondUser.id);
    expect(rewound.messages.map((message) => message.content)).not.toContain('Second question');
    expect(rewound.messages.filter((message) => message.role === 'user').map((message) => message.content)).toEqual([
      'First question',
    ]);
    expect(store.getAssistantConversationSession(conversation.id)).toBeNull();

    await service.sendMessage(conversation.id, 'After rewind');
    await service.waitForIdle();
    const sections = readFileSync(promptLog, 'utf8').split('\n---\n');
    const lastPrompt = sections[sections.length - 2] ?? sections[sections.length - 1];
    expect(lastPrompt).toContain('First question');
    expect(lastPrompt).toContain('After rewind');
    expect(lastPrompt).not.toContain('Second question');
  });

  test('clears the conversation context and starts a fresh session', async () => {
    const promptLog = join(tmp, 'prompt-clear-log.txt');
    const script = makeScript(
      'assistant-clear.sh',
      `cat >> "${promptLog}"
printf '\\n---\\n' >> "${promptLog}"
echo "Reply"`,
    );
    store.createAgent({ name: 'Worker', provider: 'custom', command: script, is_default: true });
    const service = makeService(script);
    const conversation = store.createAssistantConversation();

    await service.sendMessage(conversation.id, 'Old topic');
    await service.waitForIdle();
    store.setAssistantConversationSession(conversation.id, 'native-session-2');
    const cleared = service.clear(conversation.id);
    expect(cleared.messages).toEqual([]);
    expect(store.getAssistantConversationSession(conversation.id)).toBeNull();

    await service.sendMessage(conversation.id, 'Fresh topic');
    await service.waitForIdle();
    const sections = readFileSync(promptLog, 'utf8').split('\n---\n');
    const lastPrompt = sections[sections.length - 2] ?? sections[sections.length - 1];
    expect(lastPrompt).toContain('Fresh topic');
    expect(lastPrompt).not.toContain('Old topic');
  });

  test('refuses rewind and clear while a turn is running', async () => {
    const script = makeScript('assistant-busy.sh', 'cat > /dev/null\nsleep 0.25\necho "Done."');
    store.createAgent({ name: 'Worker', provider: 'custom', command: script, is_default: true });
    const service = makeService(script);
    const conversation = store.createAssistantConversation();
    await service.sendMessage(conversation.id, 'Busy');
    const user = store.getAssistantConversation(conversation.id)!.messages.find((message) => message.role === 'user')!;
    expect(() => service.rewind(conversation.id, user.id)).toThrow('Stop the running task before rewinding');
    expect(() => service.clear(conversation.id)).toThrow('Stop the running task before clearing');
    await service.waitForIdle();
  });

  test('stops an active turn and clears its queue', async () => {
    const script = makeScript('assistant-stop.sh', 'cat > /dev/null\nsleep 5\necho "Done."');
    store.createAgent({ name: 'Worker', provider: 'custom', command: script, is_default: true });
    const service = makeService(script);
    const conversation = store.createAssistantConversation();
    await service.sendMessage(conversation.id, 'Stop me');
    const queued = await service.sendMessage(conversation.id, 'Queued', 'queue');
    expect('queued' in queued && queued.queued).toBe(true);
    expect(service.cancel(conversation.id)).toBe(true);
    expect(service.queueItems(conversation.id)).toEqual([]);
    await service.waitForIdle();
    const detail = store.getAssistantConversation(conversation.id)!;
    const assistant = detail.messages.find((message) => message.role === 'assistant')!;
    expect(assistant.status).toBe('error');
    expect(assistant.content).toBe('Canceled');
  });

  test('cancels a stale streaming reply and recovers interrupted replies on restart', async () => {
    const service = makeService('/bin/sh');
    const conversation = store.createAssistantConversation();
    const stale = store.addAssistantMessage(conversation.id, {
      role: 'assistant',
      content: 'Partial answer',
      status: 'streaming',
    });
    expect(service.cancel(conversation.id)).toBe(true);
    const canceled = store.getAssistantConversation(conversation.id)!.messages.find((message) => message.id === stale.id)!;
    expect(canceled.status).toBe('error');
    expect(canceled.content).toBe('Canceled');
    expect(service.cancel(conversation.id)).toBe(false);

    const other = store.createAssistantConversation();
    const interrupted = store.addAssistantMessage(other.id, {
      role: 'assistant',
      content: 'Partial answer',
      status: 'streaming',
    });
    expect(store.recoverInterruptedAssistantMessages()).toBe(1);
    const recovered = store.getAssistantConversation(other.id)!.messages.find((message) => message.id === interrupted.id)!;
    expect(recovered.status).toBe('error');
    expect(recovered.content).toContain('Partial answer');
    expect(recovered.content).toContain('Interrupted when the app closed.');
  });
});
