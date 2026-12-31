import { beforeEach, describe, expect, test } from 'bun:test';
import { Scheduler } from '../src/scheduler';
import { Store } from '../src/store';

let store: Store;

beforeEach(() => {
  store = new Store(':memory:');
});

describe('automations store', () => {
  test('marks one default agent and falls back to the first agent', () => {
    expect(store.getDefaultAgent()).toBeNull();
    const first = store.createAgent({ name: 'First', provider: 'claude' });
    const second = store.createAgent({ name: 'Second', provider: 'codex' });
    expect(store.getDefaultAgent()!.id).toBe(first.id);

    store.updateAgent(second.id, { is_default: true });
    expect(store.getDefaultAgent()!.id).toBe(second.id);
    expect(store.getAgent(first.id)!.is_default).toBe(false);

    store.updateAgent(second.id, { is_default: false });
    expect(store.getDefaultAgent()!.id).toBe(first.id);

    const third = store.createAgent({ name: 'Third', provider: 'claude', is_default: true });
    expect(store.getDefaultAgent()!.id).toBe(third.id);
    expect(store.getAgent(first.id)!.is_default).toBe(false);

    store.deleteAgent(third.id);
    expect(store.getDefaultAgent()!.id).toBe(first.id);
  });

  test('creates, updates, pauses, and deletes automations', () => {
    const project = store.createProject({ name: 'Blog', key: 'BLOG' });
    const agent = store.createAgent({ name: 'Writer', provider: 'claude' });
    const automation = store.createAutomation({
      name: 'Daily article',
      prompt: 'Write today article',
      schedule_type: 'interval',
      schedule_value: '3600000',
      project_id: project.id,
      agent_id: agent.id,
    });
    expect(automation.project_id).toBe(project.id);
    expect(automation.agent_id).toBe(agent.id);
    expect(automation.enabled).toBe(true);
    expect(automation.next_run_at).toBeNumber();
    expect(automation.project?.name).toBe('Blog');
    expect(automation.agent?.name).toBe('Writer');

    const paused = store.updateAutomation(automation.id, { enabled: false });
    expect(paused.enabled).toBe(false);
    expect(paused.next_run_at).toBeNull();

    const resumed = store.updateAutomation(automation.id, { enabled: true });
    expect(resumed.enabled).toBe(true);
    expect(resumed.next_run_at).toBeNumber();

    const updated = store.updateAutomation(automation.id, {
      name: 'Hourly article',
      schedule_type: 'cron',
      schedule_value: '0 * * * *',
    });
    expect(updated.name).toBe('Hourly article');
    expect(updated.schedule_type).toBe('cron');
    expect(updated.schedule_value).toBe('0 * * * *');
    expect(updated.next_run_at).toBeNumber();

    const issue = store.createIssue({
      project_id: project.id,
      title: 'Run',
      automation_id: automation.id,
    });
    expect(store.listIssues({ automation_id: automation.id }).map((item) => item.id)).toEqual([issue.id]);
    expect(store.deleteAutomation(automation.id)).toBe(true);
    expect(store.getIssue(issue.id)!.automation_id).toBeNull();
    expect(store.getAutomation(automation.id)).toBeNull();
  });

  test('defaults automations to the Inbox project and validates fields', () => {
    const automation = store.createAutomation({
      name: 'Inbox job',
      prompt: 'Do something',
      schedule_type: 'interval',
      schedule_value: '60000',
    });
    expect(automation.project_id).toBe('inbox');
    expect(store.getProject('inbox')).not.toBeNull();
    expect(() =>
      store.createAutomation({ name: '', prompt: 'x', schedule_type: 'interval', schedule_value: '60000' }),
    ).toThrow(/name/);
    expect(() =>
      store.createAutomation({ name: 'x', prompt: '', schedule_type: 'interval', schedule_value: '60000' }),
    ).toThrow(/prompt/);
    expect(() =>
      store.createAutomation({ name: 'x', prompt: 'p', schedule_type: 'cron', schedule_value: 'bad' }),
    ).toThrow();
  });

  test('deletes automations with their project', () => {
    const project = store.createProject({ name: 'Temp', key: 'TMP' });
    const automation = store.createAutomation({
      name: 'Temp job',
      prompt: 'p',
      schedule_type: 'interval',
      schedule_value: '60000',
      project_id: project.id,
    });
    store.deleteProject(project.id);
    expect(store.getAutomation(automation.id)).toBeNull();
  });
});

describe('assistant store', () => {
  test('stores settings, resolves the assistant agent, and validates overrides', () => {
    const settings = store.getAssistantSettings();
    expect(settings.soul.length).toBeGreaterThan(0);
    expect(settings.memory).toBe('');
    expect(settings.agent_id).toBeNull();

    const first = store.createAgent({ name: 'First', provider: 'claude' });
    const second = store.createAgent({ name: 'Second', provider: 'codex' });
    expect(store.resolveAssistantAgent()!.id).toBe(first.id);

    const updated = store.updateAssistantSettings({
      soul: 'Be brief',
      memory: 'Likes tea',
      agent_id: second.id,
      model: 'gpt-test',
    });
    expect(updated.soul).toBe('Be brief');
    expect(updated.memory).toBe('Likes tea');
    expect(updated.agent_id).toBe(second.id);
    expect(updated.model).toBe('gpt-test');
    expect(store.resolveAssistantAgent()!.id).toBe(second.id);
    expect(() => store.updateAssistantSettings({ agent_id: 'missing' })).toThrow(/Agent not found/);

    store.updateAssistantSettings({ agent_id: null });
    expect(store.resolveAssistantAgent()!.id).toBe(first.id);
  });

  test('stores conversations and messages with cascade delete', () => {
    const conversation = store.createAssistantConversation();
    expect(conversation.title).toBe('New chat');
    const user = store.addAssistantMessage(conversation.id, { role: 'user', content: 'Hello' });
    const assistant = store.addAssistantMessage(conversation.id, {
      role: 'assistant',
      content: '',
      status: 'streaming',
    });
    expect(user.status).toBe('done');
    expect(assistant.status).toBe('streaming');
    const updated = store.updateAssistantMessage(assistant.id, { content: 'Hi there', status: 'done' });
    expect(updated.content).toBe('Hi there');
    expect(updated.status).toBe('done');

    store.updateAssistantConversationTitle(conversation.id, 'Greeting');
    store.setAssistantConversationSession(conversation.id, 'session-1');
    expect(store.getAssistantConversationSession(conversation.id)).toBe('session-1');

    const detail = store.getAssistantConversation(conversation.id)!;
    expect(detail.title).toBe('Greeting');
    expect(detail.messages.map((message) => message.content)).toEqual(['Hello', 'Hi there']);
    expect(store.listAssistantConversations()).toHaveLength(1);
    expect(store.deleteAssistantConversation(conversation.id)).toBe(true);
    expect(store.getAssistantConversation(conversation.id)).toBeNull();
  });
});

describe('Scheduler', () => {
  test('creates and starts a task when an automation is due, then advances the schedule', async () => {
    const project = store.createProject({ name: 'Blog', key: 'BLOG' });
    const agent = store.createAgent({ name: 'Writer', provider: 'claude' });
    const automation = store.createAutomation({
      name: 'Morning article',
      prompt: 'Write and publish an article',
      schedule_type: 'cron',
      schedule_value: '0 9 * * *',
      project_id: project.id,
      agent_id: agent.id,
    });
    const dueAt = automation.next_run_at!;
    let clock = dueAt - 1;
    const started: string[] = [];
    const scheduler = new Scheduler({
      store,
      runner: {
        async start(issueId: string) {
          started.push(issueId);
          return { id: 'run' };
        },
      },
      now: () => clock,
    });

    await scheduler.tick();
    expect(started).toHaveLength(0);

    clock = dueAt;
    await scheduler.tick();
    expect(started).toHaveLength(1);
    const issues = store.listIssues({ project_id: project.id });
    expect(issues).toHaveLength(1);
    expect(issues[0].title).toBe('Morning article');
    expect(issues[0].description).toBe('Write and publish an article');
    expect(issues[0].assignee_agent_id).toBe(agent.id);
    expect(issues[0].auto_run).toBe(true);
    expect(issues[0].automation_id).toBe(automation.id);
    expect(started[0]).toBe(issues[0].id);

    const updated = store.getAutomation(automation.id)!;
    expect(updated.last_run_at).toBe(clock);
    expect(updated.next_run_at).toBeGreaterThan(dueAt);

    await scheduler.tick();
    expect(started).toHaveLength(1);
  });

  test('pauses one-time automations after running and falls back to the default agent', async () => {
    const agent = store.createAgent({ name: 'Default writer', provider: 'claude' });
    const future = Date.now() + 60_000;
    const automation = store.createAutomation({
      name: 'One shot',
      prompt: 'Do it once',
      schedule_type: 'once',
      schedule_value: new Date(future).toISOString(),
    });
    const started: string[] = [];
    const scheduler = new Scheduler({
      store,
      runner: {
        async start(issueId: string) {
          started.push(issueId);
          return {};
        },
      },
      now: () => future,
    });
    await scheduler.tick();
    expect(started).toHaveLength(1);
    const issue = store.listIssues({ automation_id: automation.id })[0];
    expect(issue.assignee_agent_id).toBe(agent.id);
    const updated = store.getAutomation(automation.id)!;
    expect(updated.enabled).toBe(false);
    expect(updated.next_run_at).toBeNull();
  });

  test('creates a task with a system comment when no agent is available', async () => {
    store.ensureInboxProject();
    const automation = store.createAutomation({
      name: 'Unassigned job',
      prompt: 'Do it',
      schedule_type: 'interval',
      schedule_value: '60000',
    });
    const scheduler = new Scheduler({
      store,
      runner: {
        async start() {
          throw new Error('should not start');
        },
      },
      now: () => Date.now() + 61_000,
    });
    await scheduler.tick();
    const issues = store.listIssues({ automation_id: automation.id });
    expect(issues).toHaveLength(1);
    expect(issues[0].assignee_agent_id).toBeNull();
    expect(issues[0].auto_run).toBe(false);
    const detail = store.getIssue(issues[0].id)!;
    expect(detail.comments[0].body).toContain('No default Agent');
  });

  test('run now creates a task without consuming the schedule', async () => {
    const project = store.createProject({ name: 'Blog', key: 'BLOG' });
    const agent = store.createAgent({ name: 'Writer', provider: 'claude' });
    const automation = store.createAutomation({
      name: 'Manual trigger',
      prompt: 'Write',
      schedule_type: 'interval',
      schedule_value: '3600000',
      project_id: project.id,
      agent_id: agent.id,
    });
    const started: string[] = [];
    const scheduler = new Scheduler({
      store,
      runner: {
        async start(issueId: string) {
          started.push(issueId);
          return {};
        },
      },
    });
    const issue = await scheduler.triggerNow(automation.id);
    expect(started).toEqual([issue.id]);
    const after = store.getAutomation(automation.id)!;
    expect(after.enabled).toBe(true);
    expect(after.next_run_at).toBe(automation.next_run_at);
    expect(after.last_run_at).toBeNumber();
  });
});
