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
});
